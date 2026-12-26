/**
 * #t213a 漫画渲染场景(#194/#213):整章图片纵向滚动 + 捏合缩放 + 双击放大 + 长按 + 相邻翻页。
 *
 * 与 ReaderScene(reader-scene.ts)同级的 RenderScene:背景/页/标题全走 WebGL 图元,
 * 不建 DOM 文本节点、不插 <img>(验收④:comic-scene.ts 内不得出现 img/textContent/innerText/appendChild)。
 * 图像经共享 TextureCache 加载(key=`comic:<index>:<retryNonce>`,重试换 nonce 绕开缓存去重)。
 *
 * 纯函数(布局/进度/像素滤镜/手势判定)从 swipe-gesture.ts / comic-zoom.ts 的既有口径派生,
 * 供 test/gpu-comic-reader.test.js 节点单测;ComicScene 类依赖 DOM,不在节点单测范围。
 */

import {
  clampComicPan,
  doubleTapComicZoom,
  normalizeComicQuality,
  pinchComicZoom,
  touchCenter,
  touchDistance,
  type ComicPoint,
  type ComicQuality,
  type ComicViewport,
} from '../../core/reader/comic-zoom'
import { LONG_PRESS_MS, LONG_PRESS_TOLERANCE } from '../../core/reader/swipe-gesture'
import { mat3Multiply, mat3Scale, mat3Translate, type Mat3 } from './mat3'
import { SCROLL, clampOffset, dragVelocity, stepInertia, wheelImpulse, type ScrollState } from './ui-scroll'
import { imagePhase } from './ui-image'
import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
import type { RGBA, RenderInputEvent, RenderScene, SceneEnv } from './types'
import type { TextureEntry } from './texture-cache'

// #213a 修复:reader 层(gpu-comic-reader.ts / gpu-comic-reader-smoke.ts)从本模块导入 ComicQuality,
// 此前只 import 未 re-export(TS2459);type-only 导出,编译期擦除,不产生运行时引用。
export type { ComicQuality }

/**
 * #213a 修复:指针事件成员别名。types.ts 的 pointer 成员 type 是三字面量联合
 * ('pointerdown'|'pointermove'|'pointerup'),Extract<RenderInputEvent,{type:'pointerdown'}> 得 never;
 * RenderInputEvent 四个成员中只有 pointer 成员带 pointerId,按它收窄(不改 types.ts)。
 */
type ComicPointerEvent = Extract<RenderInputEvent, { pointerId: number }>

// ---------- 常量(与旧 ComicReader.vue / swipe-gesture.ts 对齐) ----------

/** 内容宽上限:视口再宽,漫画内容也不超过 900px(旧 .comic-content max-width)。 */
export const COMIC_MAX_CONTENT_WIDTH = 900
/** 未加载页的占位高度(旧 800px 占位)。 */
export const COMIC_PAGE_PLACEHOLDER_HEIGHT = 800
/** 页间距。 */
export const COMIC_PAGE_GAP = 2
/** tap 判定:位移 <12px 且按住 <320ms(旧 moved<12 && held<320)。 */
export const TAP_MAX_DISTANCE = 12
export const TAP_MAX_DURATION_MS = 320
/** 双击窗口:与上次 tap 结束间隔 <320ms(旧 now-lastTapAt<320)。 */
export const DOUBLE_TAP_WINDOW_MS = 320
/** 相邻翻页滑动:|dx|>70px 且 |dx|>|dy|*1.6(旧 Math.abs(dx)>70 && >|dy|*1.6)。 */
export const ADJACENT_MIN_DX = 70
export const ADJACENT_RATIO = 1.6
export { LONG_PRESS_MS, LONG_PRESS_TOLERANCE }

// ---------- 纯函数 ----------

/** 内容宽:min(900, 视口宽);非正/非法回 0。 */
export function comicContentWidth(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0
  return Math.min(COMIC_MAX_CONTENT_WIDTH, viewportWidth)
}

export interface ComicImageSize {
  naturalWidth: number
  naturalHeight: number
}

/**
 * 单页高度:未加载按 800 占位;加载后 pageWidth * nh / nw(等比)。
 * 尺寸非法(0/负/NaN)回占位高;pageWidth 非法回 0。
 */
export function comicPageHeight(
  pageWidth: number,
  loaded: boolean,
  naturalWidth: number,
  naturalHeight: number,
): number {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0) return 0
  if (
    !loaded ||
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return COMIC_PAGE_PLACEHOLDER_HEIGHT
  }
  return (pageWidth * naturalHeight) / naturalWidth
}

export interface ComicPageRect {
  index: number
  top: number
  height: number
}

export interface ComicPageLayout {
  pages: ComicPageRect[]
  totalHeight: number
}

/**
 * 纵向布局:top_0=0;top_i=top_{i-1}+h_{i-1}+gap;totalHeight=各页高之和+gap*(n-1)。
 * sizes[i] 为 null 表示该页未加载(占位高)。
 */
export function comicPageLayout(
  sizes: ReadonlyArray<ComicImageSize | null>,
  contentWidth: number,
  gap: number = COMIC_PAGE_GAP,
): ComicPageLayout {
  const pages: ComicPageRect[] = []
  let top = 0
  for (let i = 0; i < sizes.length; i++) {
    const size = sizes[i]
    const height = size
      ? comicPageHeight(contentWidth, true, size.naturalWidth, size.naturalHeight)
      : COMIC_PAGE_PLACEHOLDER_HEIGHT
    pages.push({ index: i, top, height })
    top += height + gap
  }
  const totalHeight = pages.length === 0 ? 0 : top - gap
  return { pages, totalHeight }
}

/** 进度页:视口中心口径(middle = scrollTop + vh/2),取最后一个 top<=middle 的页。 */
export function comicProgressPage(
  pages: ReadonlyArray<ComicPageRect>,
  scrollTop: number,
  viewportHeight: number,
): number {
  if (pages.length === 0) return 0
  const middle = scrollTop + viewportHeight / 2
  let index = 0
  for (let i = 0; i < pages.length; i++) {
    if (pages[i].top <= middle) index = i
    else break
  }
  return index
}

/**
 * 像素滤镜(与 CSS filter: brightness() contrast() grayscale() 同语义):
 * v *= brightness/100 → v=(v-128)*contrast/100+128 → 灰度(luma 0.2126/0.7152/0.0722)。
 * inkMode(墨水屏)在灰度后追加对比 1.12 / 亮度 0.96(电子纸高对比低饱和)。
 * alpha 通道一律不变;非法 quality 经 normalizeComicQuality 归一。
 */
export function comicFilterPixels(
  rgba: Uint8ClampedArray,
  quality: Partial<ComicQuality>,
  // #213a 修复:返回 ArrayBuffer 背书的字节数组,满足 ImageData 构造(ImageDataArray =
  // Uint8ClampedArray<ArrayBuffer>);体内 new Uint8ClampedArray(number) 即 ArrayBuffer 背书。
): Uint8ClampedArray<ArrayBuffer> {
  const q = normalizeComicQuality(quality)
  const out = new Uint8ClampedArray(rgba.length)
  const brightness = q.brightness / 100
  const contrast = q.contrast / 100
  const mainLen = rgba.length - (rgba.length % 4)
  for (let i = 0; i < mainLen; i += 4) {
    let r = rgba[i] * brightness
    let g = rgba[i + 1] * brightness
    let b = rgba[i + 2] * brightness
    r = (r - 128) * contrast + 128
    g = (g - 128) * contrast + 128
    b = (b - 128) * contrast + 128
    if (q.inkMode) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      r = (luma - 128) * 1.12 + 128
      g = (luma - 128) * 1.12 + 128
      b = (luma - 128) * 1.12 + 128
      r *= 0.96
      g *= 0.96
      b *= 0.96
    } else if (q.grayscale) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      r = luma
      g = luma
      b = luma
    }
    out[i] = r
    out[i + 1] = g
    out[i + 2] = b
    out[i + 3] = rgba[i + 3]
  }
  for (let i = mainLen; i < rgba.length; i++) out[i] = rgba[i]
  return out
}

function isDefaultQuality(q: ComicQuality): boolean {
  return q.brightness === 100 && q.contrast === 100 && !q.grayscale && !q.inkMode
}

// ---------- 手势判定纯函数 ----------

/** tap:位移 <12px 且按住 <320ms(边界排除,与旧 ComicReader 严格小于口径一致)。 */
export function comicIsTap(distance: number, durationMs: number): boolean {
  return distance < TAP_MAX_DISTANCE && durationMs < TAP_MAX_DURATION_MS
}

/** 双击:与上次 tap 结束间隔 <320ms。 */
export function comicIsDoubleTap(gapMs: number): boolean {
  return gapMs < DOUBLE_TAP_WINDOW_MS
}

/** 相邻翻页滑动:|dx|>70 且 |dx|>|dy|*1.6(边界排除)。 */
export function comicIsAdjacentSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) > ADJACENT_MIN_DX && Math.abs(dx) > Math.abs(dy) * ADJACENT_RATIO
}

/** 长按:按住 >=500ms 且位移 <10px(swipe-gesture.ts 同口径;边界 499ms/10px 不算)。 */
export function comicIsLongPress(durationMs: number, distance: number): boolean {
  return durationMs >= LONG_PRESS_MS && distance < LONG_PRESS_TOLERANCE
}

/** 相邻方向:左滑(dx<0)→ +1(下一页),右滑 → -1。 */
export function comicAdjacentDelta(dx: number): number {
  return dx < 0 ? 1 : -1
}

// ---------- ComicScene ----------

export type ComicGestureName = 'tap' | 'doubletap' | 'longpress' | 'swipe' | 'pinch' | 'pan' | 'scroll'

export interface ComicSceneCallbacks {
  onPage(page: number, total: number): void
  onMediaError(info: { reason: string; permanent?: boolean }): void
  onAdjacent(delta: number): void
  onGesture?(name: ComicGestureName): void
}

export interface ComicSceneOptions {
  images: readonly string[]
  title?: string
  local?: boolean
  initialPage?: number
  /** 画质(构造内归一;非法值按 normalizeComicQuality 口径钳制)。 */
  quality: Partial<ComicQuality>
  callbacks: ComicSceneCallbacks
  /** 粗指针(触屏)标记:保留给后续壳层;长按判定本身只认 pointerType touch/pen。 */
  pointerCoarse?: boolean
}

export interface ComicSceneState {
  page: number
  total: number
  zoom: number
  panX: number
  panY: number
  scrollTop: number
  maxTop: number
  broken: number
  failed: number[]
  loading: number[]
  quality: ComicQuality
  lastGesture: ComicGestureName | null
}

const BACKGROUND_COLOR: RGBA = [16, 17, 20, 255]
const PLACEHOLDER_COLOR: RGBA = [27, 29, 34, 255]
const TITLE_COLOR: RGBA = [242, 239, 232, 255]
/** #213a 修复:章题文字色 CSS 串(drawText 第 6 参要 string;TITLE_COLOR alpha=255 不透明,rgb 等价)。 */
const TITLE_TEXT_COLOR = `rgb(${TITLE_COLOR[0]}, ${TITLE_COLOR[1]}, ${TITLE_COLOR[2]})`
const TITLE_GRADIENT_BANDS = 10
const TITLE_GRADIENT_BAND_HEIGHT = 4
const CULL_MARGIN = 8

interface PointerRecord {
  x: number
  y: number
  startX: number
  startY: number
  startT: number
  type: 'mouse' | 'touch' | 'pen'
}

/**
 * 漫画场景:整章图片纵向滚动(惯性/滚轮/拖拽)+ 捏合缩放(视口中心,1..4)+
 * 双击放大/复位 + 放大态拖拽平移(clamp)+ 长按(不触发 tap/相邻)+ 相邻翻页滑动。
 * 加载失败的页画占位并回调 onMediaError(每页首次失败报一次);retry 换 nonce 绕开缓存。
 */
export class ComicScene implements RenderScene {
  readonly id = 'comic'

  private env: SceneEnv | null = null
  private unmounted = false
  private images: readonly string[]
  private title: string
  private initialPage: number
  private quality: ComicQuality
  private callbacks: ComicSceneCallbacks
  private pointerCoarse: boolean

  private entries: (TextureEntry | null)[] = []
  private originals: (HTMLImageElement | null)[] = []
  private sizes: (ComicImageSize | null)[] = []
  private rawCanvases: (HTMLCanvasElement | null)[] = []
  private processed = new Set<number>()
  private failed = new Set<number>()
  private errorReported: boolean[] = []
  private nonces: number[] = []
  private loading = new Set<number>()

  private pages: ComicPageRect[] = []
  private totalHeight = 0
  private contentWidth = 0
  private scrollTop = 0
  private maxTop = 0
  private currentPage = 0

  private zoom = 1
  private panX = 0
  private panY = 0
  private inertia: ScrollState | null = null

  private pointers = new Map<number, PointerRecord>()
  private pinch: { base: number; startDist: number; dist: number } | null = null
  /** 参与本次捏合的 pointerId:抬指时不计 tap/相邻翻页(防捏合第二指抬起被误判为单指 tap)。 */
  private pinchPointers = new Set<number>()
  private dragPan: { pointerId: number; startX: number; startY: number; panX: number; panY: number } | null = null
  private dragScroll: { pointerId: number; lastY: number; samples: { t: number; y: number }[] } | null = null
  private longPressPointer: number | null = null
  private longPressTimer: ReturnType<typeof setTimeout> | null = null
  private longPressFired = false
  private lastTapEnd = -Infinity

  private fonts = new FontManager()
  private uiText: UiTextRenderer | null = null

  private lastGesture: ComicGestureName | null = null

  constructor(options: ComicSceneOptions) {
    this.images = options.images
    this.title = options.title ?? ''
    this.initialPage = options.initialPage ?? 0
    this.quality = normalizeComicQuality(options.quality)
    this.callbacks = options.callbacks
    this.pointerCoarse = options.pointerCoarse ?? false
  }

  mount(env: SceneEnv): void {
    this.env = env
    this.unmounted = false
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    this.nonces = this.images.map(() => 0)
    this.entries = this.images.map(() => null)
    this.originals = this.images.map(() => null)
    this.sizes = this.images.map(() => null)
    this.rawCanvases = this.images.map(() => null)
    this.errorReported = this.images.map(() => false)
    const initial =
      this.images.length === 0 ? 0 : Math.max(0, Math.min(this.initialPage, this.images.length - 1))
    this.relayout()
    this.scrollTop = 0
    const target = this.pages[initial]
    if (target) this.scrollTop = clampOffset(target.top, this.maxTop)
    this.syncPage(true)
  }

  unmount(): void {
    this.unmounted = true
    this.cancelLongPress()
    this.longPressPointer = null
    this.pointers.clear()
    this.pinch = null
    this.dragPan = null
    this.dragScroll = null
    this.inertia = null
    if (this.env) {
      for (const entry of this.entries) {
        if (entry) this.env.cache.remove(entry.key)
      }
    }
    this.entries = []
    this.originals = []
    this.sizes = []
    this.rawCanvases = []
    this.processed.clear()
    this.loading.clear()
    this.uiText = null
    this.env = null
  }

  /** 跳到第 page 页(夹紧到页表范围);清惯性。 */
  scrollToPage(page: number): void {
    if (this.pages.length === 0) return
    const clamped = Math.max(0, Math.min(Math.round(page), this.pages.length - 1))
    const target = this.pages[clamped]
    this.scrollTop = clampOffset(target.top, this.maxTop)
    this.inertia = null
    this.syncPage()
    this.env?.requestFrame()
  }

  /** 切换画质:默认 → 还原原始像素(已处理页换回 raw canvas);非默认 → 逐页处理。 */
  setQuality(next: Partial<ComicQuality>): void {
    const normalized = normalizeComicQuality(next)
    if (
      normalized.brightness === this.quality.brightness &&
      normalized.contrast === this.quality.contrast &&
      normalized.grayscale === this.quality.grayscale &&
      normalized.inkMode === this.quality.inkMode
    ) {
      return
    }
    this.quality = normalized
    for (let i = 0; i < this.images.length; i++) {
      if (this.failed.has(i) || !this.originals[i]) continue
      if (isDefaultQuality(normalized)) {
        if (this.processed.has(i)) {
          const entry = this.entries[i]
          const raw = this.ensureRawCanvas(i)
          if (entry && raw && this.env) this.entries[i] = this.env.cache.putCanvas(entry.key, raw)
          this.processed.delete(i)
        }
      } else {
        this.processPage(i)
      }
    }
    this.env?.requestFrame()
  }

  /** 重试第 index 页:换 nonce 绕开缓存去重,清失败态,重新加载。 */
  retryPage(index: number): void {
    if (index < 0 || index >= this.images.length) return
    this.nonces[index] = (this.nonces[index] ?? 0) + 1
    this.failed.delete(index)
    this.errorReported[index] = false
    const entry = this.entries[index]
    if (entry && this.env) this.env.cache.remove(entry.key)
    this.entries[index] = null
    this.originals[index] = null
    this.sizes[index] = null
    this.rawCanvases[index] = null
    this.processed.delete(index)
    this.relayoutPreserving()
    this.requestPageLoad(index)
    this.env?.requestFrame()
  }

  /** 重试所有失败页。 */
  retryAllBroken(): void {
    for (const index of [...this.failed]) this.retryPage(index)
  }

  statePublic(): ComicSceneState {
    return {
      page: this.currentPage,
      total: this.pages.length,
      zoom: this.zoom,
      panX: this.panX,
      panY: this.panY,
      scrollTop: this.scrollTop,
      maxTop: this.maxTop,
      broken: this.failed.size,
      failed: [...this.failed].sort((a, b) => a - b),
      loading: [...this.loading].sort((a, b) => a - b),
      quality: { ...this.quality },
      lastGesture: this.lastGesture,
    }
  }

  isAnimating(): boolean {
    return this.inertia !== null
  }

  onInput(ev: RenderInputEvent): void {
    if (this.unmounted) return
    switch (ev.type) {
      case 'pointerdown':
        this.onPointerDown(ev)
        break
      case 'pointermove':
        this.onPointerMove(ev)
        break
      case 'pointerup':
        this.onPointerUp(ev)
        break
      case 'wheel':
        this.onWheel(ev)
        break
      default:
        // touchstart/touchmove/touchend/keydown:手势以 pointer 事件为准,这里不重复处理。
        break
    }
  }

  draw(env: SceneEnv, dtMs: number): void {
    if (this.inertia) {
      const result = stepInertia(this.inertia, this.maxTop, dtMs)
      this.inertia = result.state
      this.scrollTop = clampOffset(result.state.offset, this.maxTop)
      if (result.settled) {
        this.inertia = null
        this.syncPage()
      }
    }
    const vw = env.width
    const vh = env.height
    const cx = vw / 2
    const cy = vh / 2
    env.draw.rect(0, 0, vw, vh, BACKGROUND_COLOR)
    if (this.pages.length === 0) return // 空页表:只画背景(空态文案归壳层 t213b)
    const z = this.zoom
    // 内容变换:T(c+pan) ∘ S(z) ∘ T(-c, -scrollTop)(缩放绕视口中心,滚动在内容坐标内)
    const model: Mat3 = mat3Multiply(
      mat3Multiply(mat3Translate(cx + this.panX, cy + this.panY), mat3Scale(z, z)),
      mat3Translate(-cx, -cy - this.scrollTop),
    )
    env.draw.pushTransform(model)
    // 可见窗(内容坐标)裁剪
    const wx0 = cx + (0 - cx - this.panX) / z
    const wx1 = cx + (vw - cx - this.panX) / z
    const wy0 = this.scrollTop + cy + (0 - cy - this.panY) / z
    const wy1 = this.scrollTop + cy + (vh - cy - this.panY) / z
    const pageX = (vw - this.contentWidth) / 2
    for (const page of this.pages) {
      if (page.top + page.height < wy0 - CULL_MARGIN || page.top > wy1 + CULL_MARGIN) continue
      if (pageX + this.contentWidth < wx0 || pageX > wx1) continue
      const entry = this.entries[page.index]
      const phase = imagePhase(entry)
      if (phase === 'loaded' && entry) {
        const texture = env.cache.ensureTexture(entry)
        if (texture) {
          env.draw.texturedQuad(texture, pageX, page.top, this.contentWidth, page.height)
          continue
        }
      }
      env.draw.rect(
        pageX,
        page.top,
        this.contentWidth,
        page.height,
        PLACEHOLDER_COLOR,
        phase === 'error' ? 0.35 : 1,
      )
    }
    env.draw.popTransform()
    // 标题(sticky,屏幕空间):顶部黑色渐变 + 章题文字
    if (this.title && this.uiText) {
      for (let i = 0; i < TITLE_GRADIENT_BANDS; i++) {
        env.draw.rect(0, i * TITLE_GRADIENT_BAND_HEIGHT, vw, TITLE_GRADIENT_BAND_HEIGHT, [0, 0, 0, 255], 0.65 * (1 - i / TITLE_GRADIENT_BANDS))
      }
      this.uiText.drawText(env, this.title, 16, 10, 13, TITLE_TEXT_COLOR)
      this.uiText.flushQuads(env)
    }
  }

  // ---------- 输入状态机(只用 pointer 事件;触摸设备同样派发 pointer) ----------

  private onPointerDown(ev: ComicPointerEvent): void {
    const { x, y, pointerId } = ev
    const type = ev.pointerType ?? 'mouse'
    this.pointers.set(pointerId, { x, y, startX: x, startY: y, startT: performance.now(), type })
    if (this.pointers.size >= 2) {
      // 两指:进入捏合,取消单指状态与长按
      this.cancelLongPress()
      this.longPressPointer = null
      this.dragPan = null
      this.dragScroll = null
      const [a, b] = [...this.pointers.values()]
      const dist = touchDistance(a, b)
      this.pinch = { base: this.zoom, startDist: dist > 0 ? dist : 1, dist }
      this.pinchPointers = new Set(this.pointers.keys())
      this.setGesture('pinch')
      this.env?.requestFrame()
      return
    }
    if (this.pointers.size === 1) {
      if (this.zoom > 1.01) {
        this.dragPan = { pointerId, startX: x, startY: y, panX: this.panX, panY: this.panY }
      } else {
        this.dragScroll = { pointerId, lastY: y, samples: [{ t: performance.now(), y }] }
        if (type === 'touch' || type === 'pen') {
          this.longPressPointer = pointerId
          this.longPressTimer = setTimeout(() => {
            this.longPressTimer = null
            this.fireLongPress(pointerId)
          }, LONG_PRESS_MS)
        }
      }
    }
  }

  private onPointerMove(ev: ComicPointerEvent): void {
    const { x, y, pointerId } = ev
    const rec = this.pointers.get(pointerId)
    if (!rec) return // 无 down 的 move(如鼠标悬停)忽略
    rec.x = x
    rec.y = y
    if (this.longPressTimer !== null && this.longPressPointer === pointerId) {
      const dist = Math.hypot(x - rec.startX, y - rec.startY)
      if (dist >= LONG_PRESS_TOLERANCE) this.cancelLongPress()
    }
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()]
      const dist = touchDistance(a, b)
      const center = touchCenter(a, b)
      const zoom = pinchComicZoom(this.pinch.base, this.pinch.startDist, dist)
      this.pinch.dist = dist
      this.zoom = zoom
      const viewport = this.viewport()
      if (zoom > 1.01 && viewport.width > 0 && viewport.height > 0) {
        const pan = clampComicPan(
          {
            x: this.panX + (center.x - viewport.width / 2) * 0.15,
            y: this.panY + (center.y - viewport.height / 2) * 0.15,
          },
          zoom,
          viewport,
        )
        this.panX = pan.x
        this.panY = pan.y
      } else if (zoom <= 1.01) {
        this.panX = 0
        this.panY = 0
      }
      this.setGesture('pinch')
      this.env?.requestFrame()
      return
    }
    if (this.dragPan && this.dragPan.pointerId === pointerId) {
      const viewport = this.viewport()
      const pan = clampComicPan(
        { x: this.dragPan.panX + (x - this.dragPan.startX), y: this.dragPan.panY + (y - this.dragPan.startY) },
        this.zoom,
        viewport,
      )
      this.panX = pan.x
      this.panY = pan.y
      this.setGesture('pan')
      this.env?.requestFrame()
      return
    }
    if (this.dragScroll && this.dragScroll.pointerId === pointerId) {
      const dy = y - this.dragScroll.lastY
      this.dragScroll.lastY = y
      this.scrollTop = clampOffset(this.scrollTop - dy, this.maxTop)
      const now = performance.now()
      this.dragScroll.samples.push({ t: now, y })
      const cutoff = now - 120
      while (this.dragScroll.samples.length > 2 && this.dragScroll.samples[0].t < cutoff) {
        this.dragScroll.samples.shift()
      }
      this.syncPage()
      this.setGesture('scroll')
      this.env?.requestFrame()
    }
  }

  private onPointerUp(ev: ComicPointerEvent): void {
    const { x, y, pointerId } = ev
    const rec = this.pointers.get(pointerId)
    const wasPinch = this.pinchPointers.delete(pointerId)
    this.pointers.delete(pointerId)
    if (this.longPressPointer === pointerId) {
      this.cancelLongPress()
      this.longPressPointer = null
    }
    if (this.pinch) {
      if (this.pointers.size < 2) {
        this.pinch = null
        if (this.zoom < 1.05) {
          this.zoom = 1
          this.panX = 0
          this.panY = 0
        } else {
          const viewport = this.viewport()
          const pan = clampComicPan({ x: this.panX, y: this.panY }, this.zoom, viewport)
          this.panX = pan.x
          this.panY = pan.y
        }
        this.env?.requestFrame()
      }
      return
    }
    if (wasPinch) return // 参与过捏合的手指抬起:只收尾捏合,不进 tap/相邻滑动判定
    if (!rec) return
    if (this.longPressFired) {
      // 长按已触发:不吃 tap/相邻翻页
      this.longPressFired = false
      this.dragPan = null
      this.dragScroll = null
      return
    }
    const distance = Math.hypot(x - rec.startX, y - rec.startY)
    const duration = performance.now() - rec.startT
    if (this.dragPan && this.dragPan.pointerId === pointerId) this.dragPan = null
    const drag = this.dragScroll && this.dragScroll.pointerId === pointerId ? this.dragScroll : null
    this.dragScroll = null
    if (drag) {
      const velocity = dragVelocity(drag.samples, 90)
      if (Math.abs(velocity) > SCROLL.MIN_FLING) {
        this.inertia = { offset: this.scrollTop, velocity }
      }
    }
    if (comicIsTap(distance, duration)) {
      const now = performance.now()
      if (comicIsDoubleTap(now - this.lastTapEnd)) {
        const viewport = this.viewport()
        const point: ComicPoint = { x, y }
        const next = doubleTapComicZoom(this.zoom, point, viewport)
        this.zoom = next.zoom
        this.panX = next.pan.x
        this.panY = next.pan.y
        this.lastTapEnd = -Infinity // 消费:三连击不连锁
        this.setGesture('doubletap')
        this.env?.requestFrame()
        return
      }
      this.lastTapEnd = now
      this.setGesture('tap')
      this.env?.requestFrame()
      return
    }
    // 相邻翻页滑动(仅非放大态;放大态单指是平移)
    if (this.zoom <= 1.01 && comicIsAdjacentSwipe(x - rec.startX, y - rec.startY)) {
      this.inertia = null
      this.setGesture('swipe')
      this.callbacks.onAdjacent(comicAdjacentDelta(x - rec.startX))
      this.env?.requestFrame()
    }
  }

  private onWheel(ev: Extract<RenderInputEvent, { type: 'wheel' }>): void {
    if (this.zoom > 1.01) return // 放大态滚轮不滚动
    this.inertia = null
    this.scrollTop = clampOffset(this.scrollTop + wheelImpulse(ev.deltaY), this.maxTop)
    this.syncPage()
    this.env?.requestFrame()
  }

  private fireLongPress(pointerId: number): void {
    if (this.longPressPointer !== pointerId || this.pointers.size !== 1) return
    const rec = this.pointers.get(pointerId)
    if (!rec) return
    const dist = Math.hypot(rec.x - rec.startX, rec.y - rec.startY)
    const duration = performance.now() - rec.startT
    if (!comicIsLongPress(duration, dist)) return
    this.longPressFired = true
    this.setGesture('longpress')
  }

  private cancelLongPress(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer)
      this.longPressTimer = null
    }
  }

  private setGesture(name: ComicGestureName): void {
    this.lastGesture = name
    this.callbacks.onGesture?.(name)
  }

  private viewport(): ComicViewport {
    const env = this.env
    return { width: env?.width ?? 0, height: env?.height ?? 0 }
  }

  // ---------- 布局与加载 ----------

  private relayout(): void {
    const env = this.env
    if (!env) return
    this.contentWidth = comicContentWidth(env.width)
    const layout = comicPageLayout(this.sizes, this.contentWidth, COMIC_PAGE_GAP)
    this.pages = layout.pages
    this.totalHeight = layout.totalHeight
    this.maxTop = Math.max(0, this.totalHeight - env.height)
    this.scrollTop = clampOffset(this.scrollTop, this.maxTop)
  }

  /** 上方页加载变高后保持阅读位置:锚定当前页,补偿 scrollTop 再夹紧。 */
  private relayoutPreserving(): void {
    const anchor = this.currentPage
    const oldTop = this.pages[anchor]?.top ?? 0
    const offsetInPage = this.scrollTop - oldTop
    this.relayout()
    const newTop = this.pages[anchor]?.top ?? 0
    this.scrollTop = clampOffset(newTop + offsetInPage, this.maxTop)
  }

  private syncPage(force = false): void {
    const next = comicProgressPage(this.pages, this.scrollTop, this.env?.height ?? 0)
    if (force || next !== this.currentPage) {
      this.currentPage = next
      this.callbacks.onPage(next, this.pages.length)
      this.startLoading(next)
    }
  }

  private startLoading(page: number): void {
    for (let i = page; i < page + 3; i++) this.requestPageLoad(i)
  }

  private requestPageLoad(index: number): void {
    const env = this.env
    if (!env || this.unmounted) return
    if (index < 0 || index >= this.images.length) return
    if (this.loading.has(index)) return
    const key = `comic:${index}:${this.nonces[index]}`
    const existing = this.entries[index]
    if (existing && existing.key === key) return
    this.loading.add(index)
    void env.cache
      .load(key, this.images[index])
      .then((entry) => {
        this.loading.delete(index)
        if (this.unmounted || !this.env) return
        this.entries[index] = entry
        if (entry.loadError || !entry.source) {
          this.failed.add(index)
          if (!this.errorReported[index]) {
            this.errorReported[index] = true
            this.callbacks.onMediaError({ reason: `${this.failed.size} 张图片加载失败` })
          }
        } else {
          this.failed.delete(index)
          const img = entry.source as HTMLImageElement
          this.originals[index] = img
          this.sizes[index] = { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight }
          this.relayoutPreserving()
          if (!isDefaultQuality(this.quality)) this.processPage(index)
        }
        this.env?.requestFrame()
      })
      .catch(() => {
        this.loading.delete(index)
        if (this.unmounted || !this.env) return
        this.entries[index] = null
        this.failed.add(index)
        if (!this.errorReported[index]) {
          this.errorReported[index] = true
          this.callbacks.onMediaError({ reason: `${this.failed.size} 张图片加载失败` })
        }
        this.env?.requestFrame()
      })
  }

  // ---------- 画质管线 ----------

  /** 原始像素的离屏 canvas(缓存;默认画质还原与滤镜处理的底图)。 */
  private ensureRawCanvas(index: number): HTMLCanvasElement | null {
    const original = this.originals[index]
    if (!original || original.naturalWidth <= 0 || original.naturalHeight <= 0) return null
    let canvas = this.rawCanvases[index]
    if (!canvas) {
      canvas = document.createElement('canvas')
      canvas.width = original.naturalWidth
      canvas.height = original.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(original, 0, 0)
      this.rawCanvases[index] = canvas
    }
    return canvas
  }

  /** 对第 index 页应用当前画质:原图 → 像素滤镜 → 替换纹理源(缓存 key 不变)。 */
  private processPage(index: number): void {
    const env = this.env
    const original = this.originals[index]
    const entry = this.entries[index]
    if (!env || !original || !entry) return
    if (original.naturalWidth <= 0 || original.naturalHeight <= 0) return
    const work = document.createElement('canvas')
    work.width = original.naturalWidth
    work.height = original.naturalHeight
    const ctx = work.getContext('2d')
    if (!ctx) return
    ctx.drawImage(original, 0, 0)
    const imageData = ctx.getImageData(0, 0, work.width, work.height)
    const filtered = comicFilterPixels(imageData.data, this.quality)
    ctx.putImageData(new ImageData(filtered, work.width, work.height), 0, 0)
    this.entries[index] = env.cache.putCanvas(entry.key, work)
    this.processed.add(index)
  }
}
