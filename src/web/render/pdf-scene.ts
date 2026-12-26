// #194 t214a:原版 PDF 阅读 scene(纯渲染逻辑,零 DOM)。
// 铁律:本文件不得引入 PDF 解析库或 Vite 专有的内联工作线程脚本(会进 esbuild dist/test 构建);
// PDF 文档获取/栅格化全部经 PdfDocumentSource 接口由壳层注入(见 src/web/reader/gpu-pdf-reader.ts)。
// 旧口径沿用:底色 #26262a、错误字色 #ffb4a2、提示字色 rgba(232,228,218,0.75)、
// 缩放 50%..300% 步进 10、fit-width 边距 16、缩放上限 3、适应宽度 available=视口宽-32(下限 120)。
import type { RenderScene, SceneEnv, RenderInputEvent } from './types'
import type { TextureEntry } from './texture-cache'
import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
import { SCROLL, clampOffset, dragVelocity, stepInertia } from './ui-scroll'
import type { ScrollState } from './ui-scroll'

// ---------- 常量(旧 reader 口径) ----------

export const PDF_ZOOM_MIN = 50
export const PDF_ZOOM_MAX = 300
export const PDF_ZOOM_STEP = 10
export const PDF_LOADING_TEXT = '正在加载原版 PDF…'
/** 文档未就绪时的安全占位页尺寸(A4 pt),保证版式函数永不返回 NaN。 */
export const PDF_FALLBACK_PAGE_WIDTH = 595
export const PDF_FALLBACK_PAGE_HEIGHT = 842

const PDF_BACKGROUND: [number, number, number, number] = [38, 38, 42, 255] // #26262a
const PDF_PLACEHOLDER_COLOR: [number, number, number, number] = [45, 45, 50, 255]
const PDF_ERROR_TEXT_COLOR = 'rgb(255, 180, 162)' // 旧 #ffb4a2
const PDF_HINT_TEXT_COLOR = 'rgb(232, 228, 218)' // 旧 rgba(232,228,218,0.75)
const PDF_TEXT_FONT_SIZE = 15

// ---------- 纯函数 ----------

/** 缩放取整并夹取;非有限值回 100。 */
export function pdfClampZoom(value: number): number {
  if (!Number.isFinite(value)) return 100
  const rounded = Math.round(value)
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, rounded))
}

/** 页号取整并夹取到 [0, total-1];非有限值或空文档回 0。 */
export function pdfClampPage(value: number, total: number): number {
  if (!Number.isFinite(value)) return 0
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0
  const floored = Math.floor(value)
  return Math.min(Math.max(0, floored), Math.max(0, safeTotal - 1))
}

/** 适应宽度缩放:available = max(120, 视口宽 - 32);页宽非法回 1;结果夹取 [0.05, 3]。 */
export function pdfFitScale(pageWidthPx: number, viewportWidth: number): number {
  const vw = Number.isFinite(viewportWidth) ? viewportWidth : 640
  const available = Math.max(120, vw - 32)
  if (!Number.isFinite(pageWidthPx) || pageWidthPx <= 0) return 1
  return Math.min(3, Math.max(0.05, available / pageWidthPx))
}

export interface PdfPageLayoutInput {
  viewportW: number
  viewportH: number
  pageW: number
  pageH: number
  zoom: number
  fitWidth: boolean
  scrollY: number
}

export interface PdfPageLayoutResult {
  /** 生效缩放倍率(fitWidth 时为适应宽度倍率,否则 zoom/100)。 */
  scale: number
  drawW: number
  drawH: number
  /** 页在视口中的水平起点(居中);垂直起点见 dy。 */
  dx: number
  dy: number
  contentH: number
  maxScroll: number
  /** 夹取后的滚动偏移。 */
  scrollY: number
}

/**
 * 单页版式:页面居中绘制,内容高于视口时顶对齐可滚动,否则垂直居中。
 * 非法输入(viewport/页尺寸非有限)按 0 处理;页宽非法时绘制宽 0。
 */
export function pdfPageLayout(input: PdfPageLayoutInput): PdfPageLayoutResult {
  const vw = Number.isFinite(input.viewportW) ? input.viewportW : 0
  const vh = Number.isFinite(input.viewportH) ? input.viewportH : 0
  const pw = Number.isFinite(input.pageW) && input.pageW > 0 ? input.pageW : 0
  const ph = Number.isFinite(input.pageH) && input.pageH > 0 ? input.pageH : 0
  const scale = input.fitWidth ? pdfFitScale(input.pageW, input.viewportW) : pdfClampZoom(input.zoom) / 100
  const drawW = pw * scale
  const drawH = ph * scale
  const contentH = drawH
  const maxScroll = Math.max(0, contentH - vh)
  const scrollY = clampOffset(Number.isFinite(input.scrollY) ? input.scrollY : 0, maxScroll)
  const dx = (vw - drawW) / 2
  const dy = contentH > vh ? 0 - scrollY : (vh - contentH) / 2 // 0 - scrollY 避免 scrollY=0 时产生 -0
  return { scale, drawW, drawH, dx, dy, contentH, maxScroll, scrollY }
}

/** 缩放徽标文案;适应宽度时固定「适应宽度」。 */
export function pdfZoomLabel(zoom: number, fitWidth: boolean): string {
  if (fitWidth) return '适应宽度'
  return `${pdfClampZoom(zoom)}%`
}

export type PdfErrorKind = 'load' | 'render' | 'no-src'

/** 错误文案(旧 reader 口径):no-src/load/render 三类。 */
export function pdfErrorText(kind: PdfErrorKind, message: string, page = 0): string {
  const text = message.trim() || '未知错误'
  if (kind === 'no-src') return '没有可用的原版 PDF 地址'
  if (kind === 'load') return `原版 PDF 加载失败：${text}`
  return `第 ${Math.max(0, page) + 1} 页渲染失败：${text}`
}

/** 从任意 cause 提取展示文案(旧 errorMessage 口径):Error 取 message,其余 String;空白回「未知错误」。 */
export function pdfCauseText(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause ?? '')
  return raw.trim() || '未知错误'
}

/**
 * #t214c:不可用态消息解析——宿主(App)给定的消息(如「这本书没有 PDF 原文件，只能阅读文本模式」)
 * 逐字透传(仅去首尾空白);未给/空串/全空白回默认 no-src 文案。供挂载层在空 src 时抛给场景错误态。
 */
export function pdfUnavailableMessage(message?: string): string {
  const trimmed = typeof message === 'string' ? message.trim() : ''
  return trimmed || pdfErrorText('no-src', '')
}

/** 渲染取消识别(不依赖解析库异常类,按名字/消息匹配)。 */
export function pdfIsCancelError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const rec = err as { name?: unknown; message?: unknown }
  if (rec.name === 'RenderingCancelledException') return true
  const message = typeof rec.message === 'string' ? rec.message : ''
  return /cancel/i.test(message)
}

// ---------- 文档源接口(壳层注入) ----------

export interface PdfDocumentSource {
  /** 文档身份:每次重新打开自增,参与纹理 key,保证重试后旧纹理不被复用。 */
  readonly docKey: string
  /** 总页数;未加载完成前为 0。 */
  readonly pageCount: number
  /** 打开/重试文档:幂等缓存成功结果;失败后清缓存,再次调用即重试。 */
  load(): Promise<void>
  /** 页 CSS 尺寸(pt);未就绪回 A4 占位,保证版式函数稳定。 */
  pageSize(index: number): { width: number; height: number }
  /**
   * 栅格化某页:返回合成好的 canvas(尺寸已含 pixelRatio)。
   * reject 的 Error.message 已是 pdfErrorText 完整文案;渲染取消异常原样抛出(由 scene 过滤)。
   */
  rasterize(index: number, scale: number, pixelRatio: number): Promise<HTMLCanvasElement | null>
  /** 释放文档/渲染任务;幂等。 */
  destroy(): void
}

export interface PdfSceneOptions {
  document: PdfDocumentSource
  title?: string
  initialPage?: number
  initialZoom?: number
  initialFitWidth?: boolean
  pointerCoarse?: boolean
  callbacks: {
    /** 页/缩放变化(加载完成、切页、缩放、重试成功都会触发);total=0 时不触发。 */
    onPage(progress: { page: number; total: number; zoom: number; fitWidth: boolean }): void
    /** 错误文案;空串表示已恢复。 */
    onError(message: string): void
    /** 首次就绪(含 0 页文档)。 */
    onReady?(): void
  }
}

export interface PdfSceneState {
  phase: 'loading' | 'ready' | 'error'
  page: number
  total: number
  /** 生效缩放:适应宽度时为 fitZoom(百分比取整),否则用户缩放。 */
  zoom: number
  fitWidth: boolean
  message: string
  scrollY: number
  maxScroll: number
  scale: number
  /** 有文档加载/栅格化在途。 */
  drawing: boolean
}

// ---------- PdfScene ----------

interface DragRecord {
  pointerId: number
  lastY: number
  samples: Array<{ t: number; y: number }>
}

export class PdfScene implements RenderScene {
  readonly id = 'pdf'

  private options: PdfSceneOptions
  private env: SceneEnv | null = null
  private unmounted = true
  private fonts = new FontManager()
  private uiText: UiTextRenderer | null = null

  private phase: PdfSceneState['phase'] = 'loading'
  private page = 0
  private total = 0
  private zoom = 100
  private fitWidth = false
  private message = ''
  private scrollY = 0
  private drawing = false
  private firstReadyFired = false

  /** 每次 openFlow 自增;栅格化/加载完成时与当前值比对,过期即丢弃。 */
  private rasterSeq = 0
  /** 纹理 key 的一部分:重试/重载后换新,避免复用旧纹理。 */
  private nonce = 0

  private entries: Array<TextureEntry | null> = []
  private currentKeys: Array<string | null> = []
  private lastLayout: PdfPageLayoutResult | null = null
  private lastEnvW = 0
  private lastEnvH = 0

  private inertia: ScrollState | null = null
  private dragScroll: DragRecord | null = null
  private fitResizeTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: PdfSceneOptions) {
    this.options = options
  }

  mount(env: SceneEnv): void {
    this.env = env
    this.unmounted = false
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    const opts = this.options
    this.total = 0
    this.page = Number.isFinite(opts.initialPage ?? 0) ? Math.floor(opts.initialPage ?? 0) : 0
    this.zoom = pdfClampZoom(opts.initialZoom ?? 100)
    this.fitWidth = opts.initialFitWidth ?? false
    this.scrollY = 0
    this.phase = 'loading'
    this.message = ''
    this.drawing = false
    this.firstReadyFired = false
    this.entries = []
    this.currentKeys = []
    this.lastLayout = null
    this.inertia = null
    this.dragScroll = null
    this.lastEnvW = env.width
    this.lastEnvH = env.height
    void this.openFlow()
  }

  unmount(): void {
    this.unmounted = true
    this.rasterSeq += 1 // 作废在途流程
    if (this.fitResizeTimer !== null) {
      clearTimeout(this.fitResizeTimer)
      this.fitResizeTimer = null
    }
    this.inertia = null
    this.dragScroll = null
    const env = this.env
    if (env) {
      for (const key of this.currentKeys) if (key) env.cache.remove(key)
    }
    this.entries = []
    this.currentKeys = []
    this.lastLayout = null
    this.uiText = null
    this.env = null
  }

  draw(env: SceneEnv, dtMs: number): void {
    // 视口尺寸变化检测(渲染器每帧更新 env.width/height;等价旧 ResizeObserver)。
    if (env.width !== this.lastEnvW || env.height !== this.lastEnvH) this.handleViewportResize(env.width, env.height)
    // 惯性滚动。
    if (this.inertia) {
      const max = this.currentMaxScroll(env)
      const result = stepInertia(this.inertia, max, dtMs)
      this.inertia = result.settled ? null : result.state
      this.scrollY = clampOffset(result.state.offset, max)
    }
    env.draw.rect(0, 0, env.width, env.height, PDF_BACKGROUND)
    const layout = this.layoutFor(env.width, env.height)
    this.lastLayout = layout
    if (this.phase === 'error') {
      this.drawCenteredText(env, this.message || pdfErrorText('load', ''), PDF_ERROR_TEXT_COLOR, 0.92)
      this.uiText?.flushQuads(env)
      return
    }
    const entry = this.entries[this.page] ?? null
    if (this.phase === 'ready' && entry && entry.source && !entry.loadError) {
      const texture = env.cache.ensureTexture(entry)
      if (texture) {
        env.draw.pushClip(0, 0, env.width, env.height)
        env.draw.texturedQuad(texture, layout.dx, layout.dy, layout.drawW, layout.drawH)
        env.draw.popClip()
        this.uiText?.flushQuads(env)
        return
      }
    }
    // 占位:页区域矩形 + 文案(加载文档 / 渲染当前页)。
    env.draw.pushClip(0, 0, env.width, env.height)
    env.draw.rect(layout.dx, layout.dy, layout.drawW, layout.drawH, PDF_PLACEHOLDER_COLOR)
    env.draw.popClip()
    const text = this.phase === 'loading' ? PDF_LOADING_TEXT : this.drawing ? '正在渲染…' : ''
    if (text) this.drawCenteredText(env, text, PDF_HINT_TEXT_COLOR, 0.75)
    this.uiText?.flushQuads(env)
  }

  isAnimating(): boolean {
    return this.inertia !== null
  }

  onInput(ev: RenderInputEvent): void {
    if (this.unmounted) return
    switch (ev.type) {
      case 'pointerdown': {
        if (this.dragScroll) return // 单指拖拽;其余指针忽略
        this.dragScroll = { pointerId: ev.pointerId, lastY: ev.y, samples: [{ t: performance.now(), y: ev.y }] }
        break
      }
      case 'pointermove': {
        const rec = this.dragScroll
        if (!rec || rec.pointerId !== ev.pointerId) return
        const dy = ev.y - rec.lastY
        rec.lastY = ev.y
        if (dy !== 0) {
          this.scrollY = clampOffset(this.scrollY - dy, this.currentMaxScroll())
          this.pushSample(rec, ev.y)
          this.env?.requestFrame()
        }
        break
      }
      case 'pointerup': {
        const rec = this.dragScroll
        if (!rec || rec.pointerId !== ev.pointerId) return
        this.dragScroll = null
        const velocity = dragVelocity(rec.samples, 90)
        if (Math.abs(velocity) > SCROLL.MIN_FLING) this.inertia = { offset: this.scrollY, velocity }
        this.env?.requestFrame()
        break
      }
      case 'wheel': {
        // 滚轮 = 原生滚动口径:deltaY 像素直接累加进 scrollY(1:1),无惯性。
        this.inertia = null
        this.scrollY = clampOffset(this.scrollY + ev.deltaY, this.currentMaxScroll())
        this.env?.requestFrame()
        break
      }
      default:
        break
    }
  }

  // ---------- 公开控制(壳层工具条接线;缩放/翻页命令不经过 scene 内部事件) ----------

  setPage(page: number): void {
    if (this.unmounted) return
    const next = Number.isFinite(page) ? Math.floor(page) : 0
    if (next === this.page) return
    this.page = next
    this.openFlow()
  }

  stepPage(delta: number): void {
    this.setPage(this.page + delta)
  }

  setZoom(zoom: number): void {
    if (this.unmounted) return
    const next = pdfClampZoom(zoom)
    const wasFit = this.fitWidth
    this.fitWidth = false // 旧口径:手动缩放退出适应宽度
    if (next === this.zoom && !wasFit) return
    this.zoom = next
    this.openFlow()
  }

  stepZoom(delta: number): void {
    this.setZoom(this.effectiveZoom() + delta)
  }

  setFitWidth(on: boolean): void {
    if (this.unmounted) return
    const next = Boolean(on)
    if (next === this.fitWidth) return
    this.fitWidth = next
    this.openFlow()
  }

  toggleFitWidth(): void {
    this.setFitWidth(!this.fitWidth)
  }

  /** 重试:重开/重栅格化当前页(source.load 失败后可重试,幂等)。 */
  retry(): void {
    if (this.unmounted) return
    this.openFlow()
  }

  resize(): void {
    if (this.unmounted || !this.env) return
    this.handleViewportResize(this.env.width, this.env.height)
  }

  statePublic(): PdfSceneState {
    const env = this.env
    const layout = this.lastLayout ?? (env ? this.layoutFor(env.width, env.height) : null)
    return {
      phase: this.phase,
      page: this.page,
      total: this.total,
      zoom: this.effectiveZoom(),
      fitWidth: this.fitWidth,
      message: this.message,
      scrollY: layout?.scrollY ?? 0,
      maxScroll: layout?.maxScroll ?? 0,
      scale: layout?.scale ?? 0,
      drawing: this.drawing,
    }
  }

  // ---------- 内部 ----------

  private openFlow(): void {
    const env = this.env
    if (!env || this.unmounted) return
    const seq = ++this.rasterSeq
    this.nonce += 1
    this.drawing = true
    if (this.phase === 'error') this.phase = 'loading'
    this.message = ''
    void this.runFlow(seq).finally(() => {
      this.env?.requestFrame()
    })
  }

  private async runFlow(seq: number): Promise<void> {
    try {
      await this.options.document.load()
      if (this.stale(seq)) return
      const total = this.options.document.pageCount
      if (!Number.isFinite(total) || total <= 0) {
        // 0 页:视为就绪但无页(旧口径:不触发 onPage)。
        this.total = 0
        this.page = 0
        this.entries = []
        this.currentKeys = []
        this.phase = 'ready'
        this.message = ''
        this.drawing = false
        this.callbacks.onError('')
        this.fireReady()
        return
      }
      this.total = total
      this.page = pdfClampPage(this.page, total)
      if (this.entries.length !== total) {
        this.entries = new Array(total).fill(null)
        this.currentKeys = new Array(total).fill(null)
      }
      const env = this.env
      if (!env) return
      const layout = this.layoutFor(env.width, env.height)
      const pixelRatio = this.pixelRatio(env)
      const canvas = await this.options.document.rasterize(this.page, layout.scale, pixelRatio)
      if (this.stale(seq)) return
      if (canvas) this.storeCanvas(env, this.page, canvas, layout.scale, pixelRatio)
      this.phase = 'ready'
      this.message = ''
      this.drawing = false
      this.callbacks.onError('')
      this.callbacks.onPage({
        page: this.page,
        total: this.total,
        zoom: this.effectiveZoom(),
        fitWidth: this.fitWidth,
      })
      this.fireReady()
    } catch (err) {
      if (this.stale(seq)) return
      this.drawing = false
      if (pdfIsCancelError(err)) return // 取消:正常并发(切页/缩放),不作错误(旧口径)
      const message = err instanceof Error ? err.message : String(err ?? '')
      this.phase = 'error'
      this.message = message
      this.callbacks.onError(message)
    }
  }

  private stale(seq: number): boolean {
    return seq !== this.rasterSeq || this.unmounted || !this.env
  }

  private fireReady(): void {
    if (this.firstReadyFired) return
    this.firstReadyFired = true
    this.callbacks.onReady?.()
  }

  private storeCanvas(env: SceneEnv, page: number, canvas: HTMLCanvasElement, scale: number, pixelRatio: number): void {
    const key = `pdf:${this.options.document.docKey}:${page}:${scale}|${pixelRatio}:${this.nonce}`
    const old = this.currentKeys[page]
    const entry = env.cache.putCanvas(key, canvas)
    if (old && old !== key) env.cache.remove(old)
    this.entries[page] = entry
    this.currentKeys[page] = key
  }

  private effectiveZoom(): number {
    if (!this.fitWidth) return this.zoom
    const size = this.options.document.pageSize(this.page)
    return pdfClampZoom(Math.round(pdfFitScale(size.width, this.env?.width ?? 0) * 100))
  }

  private layoutFor(vw: number, vh: number): PdfPageLayoutResult {
    const size = this.options.document.pageSize(this.page)
    return pdfPageLayout({
      viewportW: vw,
      viewportH: vh,
      pageW: size.width,
      pageH: size.height,
      zoom: this.zoom,
      fitWidth: this.fitWidth,
      scrollY: this.scrollY,
    })
  }

  private currentMaxScroll(env?: SceneEnv): number {
    const e = env ?? this.env
    if (!e) return 0
    return this.layoutFor(e.width, e.height).maxScroll
  }

  private pixelRatio(env: SceneEnv): number {
    return Math.min(2, Math.max(1, env.dpr > 0 ? env.dpr : 1))
  }

  private handleViewportResize(vw: number, vh: number): void {
    this.lastEnvW = vw
    this.lastEnvH = vh
    if (this.fitWidth && (this.phase === 'ready' || this.phase === 'loading')) {
      // 适应宽度需按容器宽重新栅格化;150ms 防抖(旧 ResizeObserver 口径)。
      if (this.fitResizeTimer !== null) clearTimeout(this.fitResizeTimer)
      this.fitResizeTimer = setTimeout(() => {
        this.fitResizeTimer = null
        if (!this.unmounted && this.fitWidth) this.openFlow()
      }, 150)
    }
    const layout = this.layoutFor(vw, vh)
    this.scrollY = clampOffset(this.scrollY, layout.maxScroll)
    this.env?.requestFrame()
  }

  private pushSample(rec: DragRecord, y: number): void {
    const now = performance.now()
    rec.samples.push({ t: now, y })
    while (rec.samples.length > 2 && now - rec.samples[0].t > 120) rec.samples.shift()
  }

  private drawCenteredText(env: SceneEnv, text: string, color: string, alpha: number): void {
    const fontSize = PDF_TEXT_FONT_SIZE
    const metrics = this.fonts.metrics(fontSize)
    const textH = metrics.ascent + metrics.descent
    const yTop = (env.height - textH) / 2
    this.uiText?.drawText(env, text, env.width / 2, yTop, fontSize, color, {
      align: 'center',
      alpha,
      maxWidth: Math.max(60, env.width - 64),
    })
  }

  private get callbacks(): PdfSceneOptions['callbacks'] {
    return this.options.callbacks
  }
}
