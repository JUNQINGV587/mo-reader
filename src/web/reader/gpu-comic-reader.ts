// #t213a 生产漫画阅读挂载控制器:纯 TS 模块(卡片 /tmp/cards/t213a.md §2)。
// #t213b:ComicScene 外包 ComicShell(顶条/画质面板/失败重试/空态/语义节点),
// 语义层从空壳升级为壳层节点填充;场景自绘顶条关闭(title:'')避免双份。
// 职责:ComicScene + ComicShell + 语义层 + 阅读进度 600ms 防抖落盘 +
// 首帧/无 WebGL2 不挂起 + 外部回调异常隔离。
// 约束:不写死任何 window 全局挂载(mountGpuComicReader 是纯函数式入口);
// 不改 Render 层既有模块;不新增全局键盘/输入监听(输入全由场景 onInput 处理)。

import { createRenderer, SemanticDomLayer } from '../render/index'
import type { SharedRenderer } from '../render/index'
import { ComicScene } from '../render/comic-scene'
import type { ComicGestureName, ComicQuality, ComicSceneState } from '../render/comic-scene'
import { ComicShell } from '../render/comic-shell'
import { SemanticRegistry } from '../render/ui-semantic'
import type { ReaderStatusSpec } from '../render/ui-reader-status'
import type { GpuTextCall } from './gpu-text-reader-adapter'

/** 注入的 RPC 通道类型:复用文字阅读同款 call(method, params) 契约。 */
export type GpuComicCall = GpuTextCall

/** 进度落盘防抖窗口(与 gpu-text-reader.ts 同口径:600ms)。 */
const SAVE_DEBOUNCE_MS = 600
/** 首帧等待上限(≤15s;超时清理并 reject)。 */
const FIRST_FRAME_TIMEOUT_MS = 15000

/** 漫画阅读设置(画质四件套;非法值由场景 normalizeComicQuality 归一)。 */
export interface GpuComicReaderSettings {
  comicBrightness?: number
  comicContrast?: number
  comicGrayscale?: boolean
  comicInkMode?: boolean
}

/** 挂载选项:书籍/章/图片列表/RPC 通道 + 外部回调(全部异常隔离)。 */
export interface GpuComicReaderMountOptions {
  /** 注入的 RPC 通道(与宿主 call(method, params) 同形);进度落盘走它。 */
  call: GpuComicCall
  /** 书籍摘要;必须含 id 与 origin,否则挂载 reject。 */
  book: { id: string; name?: string; origin: string }
  /** 当前章序号(saveProgress 的 chapterIndex)。 */
  chapterIndex: number
  /** 当前章标题(saveProgress 的 chapterTitle)。 */
  chapterTitle: string
  /** 当前章 URL(saveProgress 的 chapterUrl)。 */
  chapterUrl: string
  /** 章内图片 URL 列表(纵向滚动顺序);允许空数组(空态归壳层 t213b)。 */
  images: readonly string[]
  /** 顶条标题;缺省用章标题。 */
  title?: string
  /** 本地文件标记(只透传场景,本卡不消费)。 */
  local?: boolean
  /** 起始页(缺省 0;场景内夹紧)。 */
  initialPage?: number
  /** 画质设置(缺省全默认:亮度 100/对比 100/关灰度/关墨水屏)。 */
  settings?: GpuComicReaderSettings
  /** 粗指针(触屏)判定;缺省 false。 */
  pointerCoarse?: boolean
  /** 顶条返回。 */
  onBack?: () => void
  /** 页码变化(先于防抖落盘转发;异常隔离)。 */
  onPage?: (progress: { page: number; total: number }) => void
  /** 图片加载失败(每页首次失败报一次;异常隔离)。 */
  onMediaError?: (info: { reason: string; permanent?: boolean }) => void
  /** 相邻翻页(左滑 +1/右滑 -1;异常隔离)。 */
  onAdjacent?: (delta: number) => void
  /** 画质变化上报(壳层画质面板/滑条/开关/复位触发,携带原始 patch)。 */
  onQuality?: (patch: Partial<ComicQuality>) => void
  /** 手势观测(只上报,不影响判定;异常隔离)。 */
  onGesture?: (name: ComicGestureName) => void
}

/** 场景状态 + 壳层状态 + 渲染器状态 + 待存进度标记(冒烟与壳层观测用)。 */
export interface GpuComicReaderStateView extends ComicSceneState {
  rendererStatus: string
  /** 是否有已入队未落盘的进度(saveTimer 存活)。 */
  pendingSave: boolean
  /** 画质面板是否打开(#t213b 壳层)。 */
  qualityOpen: boolean
  /** 壳层当前焦点节点 id(#t213b)。 */
  focus: string | null
}

/** #t216c 状态观测视图(壳层 statusView 副本)。 */
export type GpuReaderStatusView = {
  loading: ReaderStatusSpec | null
  persistent: ReaderStatusSpec[]
  toast: ReaderStatusSpec | null
}

/** 挂载句柄:scene/shell/root 只读透出 + 渲染器状态 + flush/destroy。 */
export interface GpuComicReaderHandle {
  /** 漫画场景(冒烟页 scrollTo/setQuality/retry 与 t213b 壳层用)。 */
  readonly scene: ComicScene
  /** 漫画壳层(#t213b:控件/语义节点/面板/焦点;冒烟页新步骤用)。 */
  readonly shell: ComicShell
  /** 挂载根(渲染器画布与语义容器的宿主)。 */
  readonly root: HTMLElement
  /** 渲染器实时状态(webgl2/status);destroy 后为 null。 */
  rendererState(): { webgl2: boolean; status: string } | null
  /** 画质合并设置(壳层口径:归一合并 + onQuality 回调)#t213b。 */
  setQuality(patch: Partial<ComicQuality>): void
  /** 开/关画质面板(缺省取反)#t213b。 */
  toggleQualityPanel(open?: boolean): void
  /** #t216c 状态条:常驻状态(null = 清空;多条同显用 setStatuses)。 */
  setStatus(status: ReaderStatusSpec | null): void
  /** #t216c 常驻状态整批替换(媒体回退/低对比/hint 常驻可同显)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void
  /** #t216c 瞬时提示 toast(showReaderHint;autoDismissMs 到期自动消失)。 */
  showToast(status: ReaderStatusSpec): void
  /** #t216c 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): GpuReaderStatusView
  /** 场景状态 + 渲染器状态 + pendingSave。 */
  statePublic(): GpuComicReaderStateView
  /** 把待存进度立即落盘一次(发完清防抖定时器)。 */
  flush(): Promise<void>
  /** 幂等销毁:立即发待存进度→清定时器→scene/semantic/renderer 释放→移除 root。 */
  destroy(): void
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })

/**
 * 把生产漫画阅读挂进 host:创建子 root、装配 ComicScene/空语义层、
 * 等首帧(或无 WebGL2 状态)后 resolve;无 WebGL2 也正常 resolve(错误页由渲染器
 * 显示,statePublic 正常可读)。host 既有子节点不被覆盖(只追加);销毁时只移除自己的 root。
 */
export async function mountGpuComicReader(
  host: HTMLElement,
  options: GpuComicReaderMountOptions,
): Promise<GpuComicReaderHandle> {
  const { call, book } = options

  // ---- 1) 参数校验:清晰中文 Error,不抛在渲染循环 ----
  if (!book || !book.id || !book.origin) {
    throw new Error('挂载失败:书籍必须同时提供 id 与 origin')
  }

  // ---- 2) 子 root:host 内只追加,不清既有子节点 ----
  const root = document.createElement('div')
  root.style.position = 'relative'
  root.style.width = '100%'
  root.style.height = '100%'
  root.style.overflow = 'hidden'
  host.appendChild(root)

  let destroyed = false
  let sceneInstance: ComicScene | null = null
  let shellInstance: ComicShell | null = null
  let semanticInstance: SemanticDomLayer | null = null
  let rendererInstance: SharedRenderer | null = null

  /** 仅首帧超时失败路径使用:释放已创建的一切并移除 root。 */
  const teardown = (): void => {
    destroyed = true
    try {
      shellInstance?.unmount()
    } catch {
      /* unmount 幂等 */
    }
    try {
      sceneInstance?.unmount()
    } catch {
      /* unmount 幂等 */
    }
    try {
      semanticInstance?.destroy()
    } catch {
      /* destroy 幂等 */
    }
    try {
      rendererInstance?.destroy()
    } catch {
      /* destroy 幂等 */
    }
    root.remove()
  }

  // ---- 3) 进度:先转发外部回调(异常隔离),再入队最新参数,600ms 防抖落盘 ----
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

  const handlePage = (page: number, total: number): void => {
    if (destroyed) return
    if (options.onPage) {
      try {
        options.onPage({ page, total })
      } catch {
        // 异常隔离:外部回调抛错不影响进度落盘。
      }
    }
    pendingSaveParams = {
      bookId: book.id,
      chapterIndex: options.chapterIndex,
      chapterTitle: options.chapterTitle,
      chapterUrl: options.chapterUrl,
      position: page,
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

  // ---- 4) 场景:图片列表原样进场景;画质四件套归一在场景构造内 ----
  // title 置空:顶条(渐变/标题/按钮)归壳层 #t213b,场景不再自绘避免双份。
  const settings = options.settings ?? {}
  const scene = new ComicScene({
    images: options.images,
    title: '',
    local: options.local,
    initialPage: options.initialPage,
    quality: {
      brightness: settings.comicBrightness,
      contrast: settings.comicContrast,
      grayscale: settings.comicGrayscale,
      inkMode: settings.comicInkMode,
    },
    pointerCoarse: options.pointerCoarse,
    callbacks: {
      onPage: handlePage,
      onMediaError: (info) => fire(options.onMediaError, info),
      onAdjacent: (delta) => fire(options.onAdjacent, delta),
      onGesture: (name) => fire(options.onGesture, name),
    },
  })
  sceneInstance = scene

  // ---- 5) 壳层 + 渲染挂载:renderer → shell(包 scene)→ 语义层(壳层填节点)----
  const registry = new SemanticRegistry()
  const shell = new ComicShell(scene, {
    registry,
    title: options.title ?? options.chapterTitle,
    local: options.local,
    onBack: () => fire(options.onBack, undefined),
    onQuality: (patch) => fire(options.onQuality, patch),
  })
  shellInstance = shell

  let resolveFirstFrame: () => void = () => undefined
  const firstFrame = new Promise<void>((resolve) => {
    resolveFirstFrame = resolve
  })

  const renderer = createRenderer({
    clearColor: [16, 17, 20, 255],
    preserveDrawingBuffer: true,
    // onFirstFrame 在成功首帧/无 WebGL2/不可恢复三条路径都会触发(渲染器契约),
    // 因此只等它就覆盖「首帧或 no-webgl2/unrecoverable」;超时由外层 race 负责。
    onFirstFrame: () => resolveFirstFrame(),
  })
  rendererInstance = renderer

  renderer.setScene(shell)
  renderer.mount(root)

  const semantic = new SemanticDomLayer(registry, {
    container: root,
    canvasLabel: 'GPU 漫画阅读',
  })
  semanticInstance = semantic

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

  // 首帧后两帧(无壳层 flush;场景无异步 flush 需求)。
  await nextFrame()
  await nextFrame()

  // ---- 6) 句柄 ----
  const handle: GpuComicReaderHandle = {
    scene,
    shell,
    root,
    rendererState: () => {
      const state = rendererInstance?.state()
      if (!state) return null
      return { webgl2: state.webgl2, status: state.status }
    },
    setQuality: (patch) => shell.setQuality(patch),
    toggleQualityPanel: (open) => shell.toggleQualityPanel(open),
    setStatus: (status) => shell.setStatus(status),
    setStatuses: (specs) => shell.setStatuses(specs),
    showToast: (status) => shell.showToast(status),
    statusView: () => shell.statusView(),
    statePublic: () => {
      const state = rendererInstance?.state()
      return {
        ...scene.statePublic(),
        rendererStatus: state?.status ?? 'destroyed',
        pendingSave: saveTimer !== null,
        qualityOpen: shell.qualityPanelOpen,
        focus: shell.focus,
      }
    },
    flush: async () => {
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
      try {
        scene.unmount()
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
