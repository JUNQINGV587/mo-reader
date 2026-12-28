// #194 t214a:原版 PDF 阅读生产挂载控制器。
// 壳层职责:pdfjs 文档获取/worker 生命周期/栅格化(本文件)+ 渲染挂载(共享渲染层);
// 渲染逻辑全在 render/pdf-scene.ts(纯函数 + PdfScene,不 import pdfjs)。
// pdfjs-dist 以裸包名 import(已被 esbuild 验证可打包;worker 由调用方 createWorker 注入,
// 与 pdfjs-assets.ts 的 cMapUrl/useWorkerFetch:false 口径配套)。
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { pdfjsDocumentOptions } from '../../core/pdfjs-assets'
import { createRenderer, SemanticDomLayer } from '../render/index'
import { SemanticRegistry } from '../render/ui-semantic'
import type { SharedRenderer } from '../render/index'
import { PdfShell } from '../render/pdf-shell'
import type { ReaderStatusSpec } from '../render/ui-reader-status'
import { NativeInputLayer } from '../render/native-input'
import {
  PdfScene,
  pdfCauseText,
  pdfErrorText,
  pdfIsCancelError,
  pdfUnavailableMessage,
  PDF_FALLBACK_PAGE_HEIGHT,
  PDF_FALLBACK_PAGE_WIDTH,
} from '../render/pdf-scene'
import type { PdfDocumentSource, PdfSceneState } from '../render/pdf-scene'
import type { GpuTextCall } from './gpu-text-reader-adapter'

export type GpuPdfCall = GpuTextCall
export type GpuPdfWorkerFactory = () => Worker

const SAVE_DEBOUNCE_MS = 300
const FIRST_FRAME_TIMEOUT_MS = 15000

export interface GpuPdfReaderMountOptions {
  /** PDF 地址(空串 → scene error「没有可用的原版 PDF 地址」)。 */
  src: string
  /**
   * #t214c:不可用态消息(App 透传,如「这本书没有 PDF 原文件，只能阅读文本模式」/
   * 「原文件缺失，重新导入同一个 PDF 即可恢复原版阅读」/「原版 PDF 不可用」)。
   * src 为空时壳错误态逐字显示;未给回默认 no-src 文案。
   */
  unavailableMessage?: string
  title?: string
  /** 书籍身份:进度落盘 bookId 必填。 */
  book: { id: string; name?: string; origin?: string }
  /** 文本层 RPC(本卡不消费内容,沿用旧 reader 口径传入)。 */
  call: GpuPdfCall
  /** PDF worker 工厂:必填;E2E/生产各自注入(测试 /pdf.worker.min.mjs)。 */
  createWorker: GpuPdfWorkerFactory
  initialPage?: number
  initialZoom?: number
  initialFitWidth?: boolean
  pointerCoarse?: boolean
  onBack?: () => void
  onSwitchText?: () => void
  onPage?: (progress: { page: number; total: number; zoom: number; fitWidth: boolean }) => void
  onError?: (message: string) => void
}

export interface GpuPdfReaderStateView extends PdfSceneState {
  rendererStatus: string
  pendingSave: boolean
  /** t214b 壳层:当前焦点环节点 id(null = 无焦点)。 */
  focus: string | null
  /** t214b 壳层:缩放标签文本('N%' / '适应宽度')。 */
  zoomLabel: string
  /** t214b 壳层:工具栏行数(1 单行 / 2 窄屏折行)。 */
  rows: number
  /** t214b 原生跳页字段当前值(无字段时为 String(page+1))。 */
  pageInput: string
}

export interface GpuPdfReaderHandle {
  readonly scene: PdfScene
  /** t214b 壳层(控件绘制/语义节点/输入路由;跳页字段由挂载层接线)。 */
  readonly shell: PdfShell
  readonly root: HTMLElement
  rendererState(): { webgl2: boolean; status: string } | null
  statePublic(): GpuPdfReaderStateView
  /** #t216c 状态条:常驻状态(null = 清空;多条同显用 setStatuses)。 */
  setStatus(status: ReaderStatusSpec | null): void
  /** #t216c 常驻状态整批替换。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void
  /** #t216c 瞬时提示 toast(showReaderHint;autoDismissMs 到期自动消失)。 */
  showToast(status: ReaderStatusSpec): void
  /** #t216c 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null }
  /** 立即落盘待存进度(若有)。 */
  flush(): void
  destroy(): void
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })

// ---------- 文档源:pdfjs 获取/worker/栅格化(壳层注入 scene) ----------

class GpuPdfDocumentSource implements PdfDocumentSource {
  private readonly src: string
  private readonly createWorker: GpuPdfWorkerFactory
  /** #t214c:不可用态消息(空 src 时壳错误态逐字显示;未给回默认 no-src 文案)。 */
  private readonly unavailableMessage?: string
  /** 文档身份:每次 openDocument 自增;参与纹理 key,重试后旧纹理不复用。 */
  private generation = 0
  private worker: Worker | null = null
  private doc: PDFDocumentProxy | null = null
  private loadingTask: PDFDocumentLoadingTask | null = null
  private loadPromise: Promise<void> | null = null
  private pages: Array<PDFPageProxy | null> = []
  private sizes: Array<{ width: number; height: number } | null> = []
  private renderTasks: Array<RenderTask | null> = []
  private destroyed = false

  constructor(options: { src: string; createWorker: GpuPdfWorkerFactory; unavailableMessage?: string }) {
    this.src = options.src
    this.createWorker = options.createWorker
    this.unavailableMessage = options.unavailableMessage
  }

  get docKey(): string {
    return `g${this.generation}`
  }

  get pageCount(): number {
    return this.doc?.numPages ?? 0
  }

  /** 幂等:成功结果缓存;失败清缓存,再调即重试(卡片 retry 口径)。 */
  load(): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error(pdfErrorText('load', '文档源已销毁')))
    if (!this.loadPromise) {
      this.loadPromise = this.openDocument().catch((err: unknown) => {
        this.loadPromise = null
        throw err instanceof Error ? err : new Error(String(err))
      })
    }
    return this.loadPromise
  }

  private async openDocument(): Promise<void> {
    this.generation += 1
    const seq = this.generation
    const src = this.src.trim()
    if (!src) throw new Error(pdfUnavailableMessage(this.unavailableMessage))
    // worker 懒创建(旧口径:首次打开才建);重试时先终止旧 worker 再新建。
    this.worker?.terminate()
    this.worker = this.createWorker()
    pdfjsLib.GlobalWorkerOptions.workerPort = this.worker
    const task = pdfjsLib.getDocument(pdfjsDocumentOptions(src))
    this.loadingTask = task
    let doc: PDFDocumentProxy
    try {
      doc = await task.promise
    } catch (err) {
      this.loadingTask = null
      throw new Error(pdfErrorText('load', pdfCauseText(err)))
    }
    if (this.destroyed || seq !== this.generation) {
      // 过期/已销毁:直接释放这份文档(销毁入口在 loadingTask 上)。
      void Promise.resolve(task.destroy()).catch(() => undefined)
      return
    }
    this.doc = doc
    // 预取页代理与 CSS 尺寸:scene 的 pageSize 是同步口径,必须预缓存。
    // 本卡夹具页数少可全量预取;生产大文档的按需扩展归 t214c(gap 记录)。
    const total = doc.numPages
    this.pages = new Array(total).fill(null)
    this.sizes = new Array(total).fill(null)
    for (let i = 0; i < total; i += 1) {
      try {
        const page = await doc.getPage(i + 1)
        if (this.destroyed || seq !== this.generation) break
        this.pages[i] = page
        const viewport = page.getViewport({ scale: 1 })
        if (viewport.width > 0 && viewport.height > 0) this.sizes[i] = { width: viewport.width, height: viewport.height }
      } catch {
        this.pages[i] = null
        this.sizes[i] = null
      }
    }
  }

  pageSize(index: number): { width: number; height: number } {
    const size = this.sizes[index]
    if (size) return { width: size.width, height: size.height }
    return { width: PDF_FALLBACK_PAGE_WIDTH, height: PDF_FALLBACK_PAGE_HEIGHT }
  }

  async rasterize(index: number, scale: number, pixelRatio: number): Promise<HTMLCanvasElement | null> {
    await this.load()
    const page = this.pages[index]
    if (!page) throw new Error(pdfErrorText('render', '页不可用', index))
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
    const safeRatio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1
    // 同页上一任务先取消(幂等);跨页任务互不影响。
    const prev = this.renderTasks[index]
    if (prev) {
      try {
        prev.cancel()
      } catch {
        /* 取消幂等 */
      }
    }
    const canvas = document.createElement('canvas')
    const viewport = page.getViewport({ scale: safeScale * safeRatio })
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    const task = page.render({ canvas, viewport })
    this.renderTasks[index] = task
    try {
      await task.promise
    } catch (err) {
      this.renderTasks[index] = null
      if (pdfIsCancelError(err)) throw err // 取消:原样抛,scene 过滤
      throw new Error(pdfErrorText('render', pdfCauseText(err), index))
    }
    this.renderTasks[index] = null
    return canvas
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.generation += 1 // 作废在途加载
    for (const task of this.renderTasks) {
      if (task) {
        try {
          task.cancel()
        } catch {
          /* 取消幂等 */
        }
      }
    }
    this.renderTasks = []
    this.pages = []
    this.sizes = []
    if (this.loadingTask) {
      void Promise.resolve(this.loadingTask.destroy()).catch(() => undefined)
      this.loadingTask = null
    }
    this.doc = null
    this.loadPromise = null
    this.worker?.terminate()
    this.worker = null
  }
}

// ---------- 挂载 ----------

export async function mountGpuPdfReader(host: HTMLElement, options: GpuPdfReaderMountOptions): Promise<GpuPdfReaderHandle> {
  const { call } = options
  if (!options.book || !options.book.id) throw new Error('挂载失败:书籍必须提供 id')
  if (!options.createWorker) throw new Error('挂载失败:必须提供 createWorker(PDF worker 工厂)')

  let destroyed = false
  let sceneInstance: PdfScene | null = null
  let shellInstance: PdfShell | null = null
  let sourceInstance: GpuPdfDocumentSource | null = null
  let semanticInstance: SemanticDomLayer | null = null
  let rendererInstance: SharedRenderer | null = null
  let nativeLayer: NativeInputLayer | null = null
  let nativeRoot: HTMLElement | null = null
  let onNativeKeydown: ((ev: KeyboardEvent) => void) | null = null

  const root = document.createElement('div')
  root.style.position = 'relative'
  root.style.width = '100%'
  root.style.height = '100%'
  root.style.overflow = 'hidden'
  host.appendChild(root)

  const teardown = (): void => {
    destroyed = true
    detachNative()
    try {
      // 壳层存在时由其卸载场景(壳层 unmount 内部会清原生字段并卸载场景)。
      if (shellInstance) shellInstance.unmount()
      else sceneInstance?.unmount()
    } catch {
      /* 幂等 */
    }
    try {
      sourceInstance?.destroy()
    } catch {
      /* 幂等 */
    }
    try {
      semanticInstance?.destroy()
    } catch {
      /* 幂等 */
    }
    try {
      rendererInstance?.destroy()
    } catch {
      /* 幂等 */
    }
    root.remove()
  }

  // ---- 进度:先转发外部回调(异常隔离),再入队最新参数,300ms 防抖落盘(旧 App onPdfPage 口径) ----
  let pendingSaveParams: Record<string, unknown> | null = null
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  const sendPendingSave = (): void => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    const params = pendingSaveParams
    pendingSaveParams = null
    if (params === null) return
    // RPC 失败不抛不卡;之后无未处理 rejection。
    void Promise.resolve(call('saveProgress', params)).catch(() => undefined)
  }

  const handlePage = (progress: { page: number; total: number; zoom: number; fitWidth: boolean }): void => {
    if (destroyed) return
    // #t214b:onPage 在加载完成/retry 成功等异步转换也会触发;renderer ready 后可能停止
    // 排帧,壳层若只靠 draw 同步,原生字段会晚一帧(E2E 竞态)。签名门控下重复调用无害。
    shellInstance?.onSceneSynced()
    if (options.onPage) {
      try {
        options.onPage(progress)
      } catch {
        // 异常隔离:外部回调抛错不影响进度落盘。
      }
    }
    pendingSaveParams = {
      bookId: options.book.id,
      pdfPage: progress.page,
      pdfZoom: progress.zoom,
      pdfFitWidth: progress.fitWidth,
    }
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      sendPendingSave()
    }, SAVE_DEBOUNCE_MS)
  }

  const fire = <T>(fn: ((arg: T) => void) | undefined, arg: T): void => {
    if (!fn) return
    try {
      fn(arg)
    } catch {
      // 异常隔离。
    }
  }

  const fireVoid = (fn: (() => void) | undefined): void => {
    if (!fn) return
    try {
      fn()
    } catch {
      // 异常隔离。
    }
  }

  /** 原生跳页字段提交:读字段当前值交壳层解析;非法则恢复显示(不抛)。 */
  const commitNativeField = (): void => {
    if (destroyed || !shellInstance || !nativeLayer) return
    const el = nativeLayer.fieldElement('pdf-page-input') as HTMLInputElement | null
    if (!el) return
    if (!shellInstance.commitPageInput(el.value)) {
      el.value = String(shellInstance.statePublic().page + 1)
    }
  }

  /** 拆原生输入层:摘委托监听 + 销毁层(幂等)。 */
  const detachNative = (): void => {
    if (nativeRoot && onNativeKeydown) nativeRoot.removeEventListener('keydown', onNativeKeydown)
    onNativeKeydown = null
    nativeRoot = null
    try {
      nativeLayer?.destroy()
    } catch {
      /* 幂等 */
    }
    nativeLayer = null
  }

  // ---- 场景 + 文档源 ----
  const source = new GpuPdfDocumentSource({
    src: options.src ?? '',
    createWorker: options.createWorker,
    unavailableMessage: options.unavailableMessage,
  })
  sourceInstance = source
  const scene = new PdfScene({
    document: source,
    title: options.title,
    initialPage: options.initialPage,
    initialZoom: options.initialZoom,
    initialFitWidth: options.initialFitWidth,
    pointerCoarse: options.pointerCoarse,
    callbacks: {
      onPage: handlePage,
      onError: (message) => fire(options.onError, message),
      // #t214b:首次就绪(含 0 页文档)立即同步壳层节点/原生字段,不等下一帧 draw。
      onReady: () => shellInstance?.onSceneSynced(),
    },
  })
  sceneInstance = scene

  // ---- 渲染挂载:renderer → scene → 语义层 ----
  const registry = new SemanticRegistry()

  let resolveFirstFrame: () => void = () => undefined
  const firstFrame = new Promise<void>((resolve) => {
    resolveFirstFrame = resolve
  })

  const renderer = createRenderer({
    clearColor: [38, 38, 42, 255], // #26262a 旧 reader 底色
    preserveDrawingBuffer: true,
    // onFirstFrame 在成功首帧/无 WebGL2/不可恢复三条路径都会触发(渲染器契约),
    // 因此只等它就覆盖「首帧或 no-webgl2/unrecoverable」;超时由外层 race 负责。
    onFirstFrame: () => resolveFirstFrame(),
  })
  rendererInstance = renderer

  // t214b:渲染场景换成壳层(包裹 scene);控件/语义节点/输入路由都在壳层。
  const shell = new PdfShell(scene, {
    registry,
    title: options.title,
    onBack: () => fireVoid(options.onBack),
    onSwitchText: () => fireVoid(options.onSwitchText),
    onFieldsChange: (specs) => nativeLayer?.setFields(specs),
  })
  shellInstance = shell
  renderer.setScene(shell)
  renderer.mount(root)

  const semantic = new SemanticDomLayer(registry, {
    container: root,
    canvasLabel: 'GPU PDF 阅读',
  })
  semanticInstance = semantic

  // ---- 原生输入层(t214b 跳页字段):壳层只产规格,这里接线 change/Enter 提交 ----
  nativeLayer = new NativeInputLayer({
    container: root,
    onEvent: (record) => {
      if (record.fieldId !== 'pdf-page-input') return
      if (record.type === 'change') commitNativeField()
    },
  })
  nativeRoot = nativeLayer.root
  onNativeKeydown = (ev: KeyboardEvent) => {
    const target = ev.target as HTMLElement | null
    if (!target || target.getAttribute('data-native-field') !== 'pdf-page-input') return
    if (ev.isComposing) return
    if (ev.key === 'Enter') {
      ev.preventDefault()
      ev.stopPropagation()
      commitNativeField()
    } else if (ev.key === 'Escape') {
      // 原生字段聚焦时 Escape 先 blur 不清值(仿 reader-settings 口径)。
      ev.preventDefault()
      ev.stopPropagation()
      nativeLayer?.blurField()
    }
  }
  nativeRoot.addEventListener('keydown', onNativeKeydown)

  // 等首帧或无 WebGL2 状态(≤15s;超时清理 + reject 中文错误)。
  // #t217 M2:首帧超时 timer 句柄——race settle(成功/失败)后 finally 清 pending 超时
  // (与同文件 saveTimer 清理口径一致);回调 firing 后自 null,clearTimeout 幂等。
  let firstFrameTimer: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      firstFrame,
      new Promise<never>((_resolve, reject) => {
        firstFrameTimer = setTimeout(() => {
          firstFrameTimer = null
          reject(new Error(`首帧超时:${FIRST_FRAME_TIMEOUT_MS / 1000}s 内渲染器未出帧也未报告无 WebGL2 状态`))
        }, FIRST_FRAME_TIMEOUT_MS)
      }),
    ])
  } catch (err) {
    teardown()
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    if (firstFrameTimer !== null) {
      clearTimeout(firstFrameTimer)
      firstFrameTimer = null
    }
  }

  // 挂载竞态 token:await 期间被 destroy → 自毁,不交句柄。
  if (destroyed) {
    teardown()
    throw new Error('挂载已取消')
  }

  // 首帧后两帧(场景无异步 flush 需求)。
  await nextFrame()
  await nextFrame()

  // ---- 句柄 ----
  const handle: GpuPdfReaderHandle = {
    scene,
    shell,
    root,
    rendererState: () => {
      const state = rendererInstance?.state()
      if (!state) return null
      return { webgl2: state.webgl2, status: state.status }
    },
    statePublic: () => {
      const state = rendererInstance?.state()
      const base = shell.statePublic()
      const el = nativeLayer ? (nativeLayer.fieldElement('pdf-page-input') as HTMLInputElement | null) : null
      return {
        ...base,
        rendererStatus: state?.status ?? 'destroyed',
        pendingSave: saveTimer !== null,
        pageInput: el ? el.value : String(base.page + 1),
      }
    },
    setStatus: (status) => shell.setStatus(status),
    setStatuses: (specs) => shell.setStatuses(specs),
    showToast: (status) => shell.showToast(status),
    statusView: () => shell.statusView(),
    flush: () => {
      if (destroyed) return
      // 待存进度立即落盘一次(若有);sendPendingSave 内部清防抖定时器。
      sendPendingSave()
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      // 先立即发待存进度(不等返回),再清定时器与释放各层。
      sendPendingSave()
      try {
        shell.unmount()
      } catch {
        /* 幂等 */
      }
      detachNative()
      try {
        source.destroy()
      } catch {
        /* 幂等 */
      }
      try {
        semantic.destroy()
      } catch {
        /* 幂等 */
      }
      try {
        renderer.destroy()
      } catch {
        /* 幂等 */
      }
      root.remove()
    },
  }
  return handle
}
