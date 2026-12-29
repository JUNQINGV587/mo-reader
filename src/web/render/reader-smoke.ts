// #200a 阅读场景验收夹具:静态页 reader-smoke.html 加载本文件,暴露 window.__READER__ 测试接口。
// 只承担 DOM/装配:建 host、开 renderer、把 E2E 的章节数据喂给 ReaderScene;
// 所有阅读逻辑都在 ReaderScene 内(本文件不排版、不绘制文字)。

import { createRenderer } from './index'
import type { SharedRenderer } from './index'
import { ReaderScene } from './reader-scene'
import type {
  ReaderSceneOptions,
  ReaderReadingProgress,
  ReaderLoadRowView,
  ReaderSettings,
  ReaderSelectionView,
  ReaderTextPoint,
  ReaderSelectionRect,
  ReaderAnnotationInput,
  ReaderAnnotationRectView,
} from './reader-scene'
import type { RGBA } from './types'
import type { ParagraphAnchor, ScrollChapter } from '../../core/reader/scroll-session'
import type { AutoScrollPauseReason } from '../../core/reader/auto-scroll'

export interface ReaderOpenOptions {
  order: number[]
  startChapter: number
  chapters: Array<{ index: number; title: string; text: string }>
  anchor?: ParagraphAnchor | null
  maxChapters?: number
  maxChars?: number
  pinyinMap?: Record<string, string> | null
  settings?: Partial<ReaderSettings>
  /** E2E 用:loadChapter 对存在章节延迟该毫秒数后返回(默认 0);用于观察 loading 暂停原因。 */
  loadDelayMs?: number
  /** #200b4 E2E 测试缝:每章索引的剩余失败预算;预算>0 时 loadChapter 对该章返回 null(消耗 1 次),触发加载失败行。 */
  loadFailures?: Record<number, number>
  /** #200b2 九宫格点按动作码(0..13 或 -1);缺省由 ReaderScene 用 DEFAULT_TAP_ZONES。 */
  tapZones?: number[]
  /** #t202c 批注初值(note 高亮/underline 多段 ranges);缺省空数组(旧调用行为不变)。 */
  annotations?: ReaderAnnotationInput[]
}

interface ReaderStateView {
  renderer: string
  ready: boolean
  webgl2: boolean
  status: string
  chapterIndexes: number[]
  start: number
  end: number
  anchor: ParagraphAnchor | null
  anchorViewportY: number | null
  scrollTop: number
  viewportHeight: number
  contentHeight: number
  maxScrollTop: number
  paragraphWindow: { start: number; end: number } | null
  chapterGeometry: Array<{ index: number; title: string; titleTop: number; contentBottom: number }>
  pinyinVisible: boolean
  autoScroll: ReaderScene['autoScrollState'] extends () => infer T ? T : never
  /** #200b2 当前净化后的九宫格副本。 */
  tapZones: number[]
  /** #200b2 最近一次点按动作码;从未点按为 null。 */
  lastTapAction: number | null
  /** #200b2 累计点按次数(open 重置)。 */
  tapActionCount: number
  /** #200b3 最近一次阅读进度回调载荷;从未回调为 null。 */
  lastProgress: ReaderReadingProgress | null
  /** #200b3 累计阅读进度回调次数(open 重置)。 */
  progressCount: number
  /** #200b4 加载中/失败加载行(无行为空数组)。 */
  loadRows: ReaderLoadRowView[]
  /** #202a 当前选区(无选区为 null)。 */
  selection: ReaderSelectionView | null
  /** #200b5 renderer 累计绘制帧数(无 renderer/无 WebGL2 为 0);停帧断言用。 */
  frameCount: number
}

const hostNode = document.getElementById('reader-host')
if (!hostNode) throw new Error('reader-smoke: 缺少 #reader-host')
const host: HTMLElement = hostNode

let scene: ReaderScene | null = null
let renderer: SharedRenderer | null = null
let openError: string | null = null
/** #200b2 点按测试缝状态:最近动作码与累计次数;每次 open 重置。 */
let lastTapAction: number | null = null
let tapActionCount = 0
/** #200b3 阅读进度测试缝状态:最近载荷与累计次数;每次 open 重置(去重在 ReaderScene 内)。 */
let lastProgress: ReaderReadingProgress | null = null
let progressCount = 0

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

function emptyState(rs: { webgl2: boolean; status: string } | null): ReaderStateView {
  return {
    renderer: rs?.webgl2 ? 'webgl2' : 'none',
    ready: false,
    webgl2: rs?.webgl2 ?? false,
    status: rs?.status ?? 'idle',
    chapterIndexes: [],
    start: -1,
    end: -1,
    anchor: null,
    anchorViewportY: null,
    scrollTop: 0,
    viewportHeight: 0,
    contentHeight: 0,
    maxScrollTop: 0,
    paragraphWindow: null,
    chapterGeometry: [],
    pinyinVisible: false,
    autoScroll: {
      status: 'idle',
      seconds: 10,
      label: '',
      pauseLabel: '',
      notice: '',
      pausedReasons: [],
    },
    tapZones: [],
    lastTapAction: null,
    tapActionCount: 0,
    lastProgress: null,
    progressCount: 0,
    loadRows: [],
    selection: null,
    frameCount: 0,
  }
}

async function open(options: ReaderOpenOptions): Promise<void> {
  // 重开前先彻底销毁旧实例(画布、纹理缓存、场景),保证宿主内永远只有一张画布。
  if (renderer) {
    renderer.destroy()
    renderer = null
    scene = null
  }
  host.innerHTML = ''
  openError = null
  lastTapAction = null
  tapActionCount = 0
  lastProgress = null
  progressCount = 0

  const chapterMap = new Map<number, ScrollChapter>(options.chapters.map((c) => [c.index, c]))
  const initialChapter = chapterMap.get(options.startChapter) ?? null
  const loadDelayMs = Number.isFinite(options.loadDelayMs) ? (options.loadDelayMs as number) : 0
  // #200b4 加载失败测试缝:每章剩余失败预算(正整数);预算>0 时该章 loadChapter 返回 null 并消耗 1 次。
  const loadFailBudget = new Map<number, number>()
  for (const [key, value] of Object.entries(options.loadFailures ?? {})) {
    const budget = Number(value)
    if (Number.isFinite(budget) && budget > 0) loadFailBudget.set(Number(key), Math.trunc(budget))
  }
  const sceneOptions: ReaderSceneOptions = {
    order: options.order,
    startChapter: options.startChapter,
    initialChapter,
    loadChapter: async (index: number) => {
      const ch = chapterMap.get(index) ?? null
      if (ch && loadDelayMs > 0) await new Promise((r) => setTimeout(r, loadDelayMs))
      if (ch) {
        const budget = loadFailBudget.get(index) ?? 0
        if (budget > 0) {
          loadFailBudget.set(index, budget - 1)
          return null
        }
      }
      return ch
    },
    maxChapters: options.maxChapters,
    maxChars: options.maxChars,
    anchor: options.anchor ?? null,
    pinyinMap: options.pinyinMap ?? null,
    settings: options.settings,
    tapZones: options.tapZones,
    // #200b2 点按动作分发:1/2 转调整屏翻页;3/4 按阅读顺序切上/下一章(无则只记录);其余(含 -1)只记录。
    // 闭包引用模块级 scene 变量,用户点按必然发生在 scene 赋值之后。
    onTapAction: (code: number) => {
      lastTapAction = code
      tapActionCount++
      if (code === 1) scene?.nextScreen()
      else if (code === 2) scene?.previousScreen()
      else if (code === 3 || code === 4) {
        // #200b3:按当前锚点所在章在 order 里的位置取上/下一章;无下一/上一章时不动。
        const s = scene
        if (!s) return
        const anchor = s.currentAnchor()
        const cur = anchor ? anchor.chapterIndex : options.startChapter
        const pos = options.order.indexOf(cur)
        const target = code === 3 ? options.order[pos + 1] : options.order[pos - 1]
        if (target !== undefined) void s.openChapter(target).then(() => s.flush())
      }
    },
    // #200b3 阅读进度回调:记录最近载荷与累计次数(去重由 ReaderScene 完成)。
    onReadingProgress: (progress: ReaderReadingProgress) => {
      lastProgress = progress
      progressCount++
    },
  }
  scene = new ReaderScene(sceneOptions)
  // #t202c 批注初值:open 时即生效(缺省空数组 = 无批注,旧调用行为不变)。
  scene.setAnnotations(options.annotations ?? [])

  let firstFrameResolve: () => void = () => {}
  const firstFrame = new Promise<void>((resolve) => {
    firstFrameResolve = resolve
  })
  renderer = createRenderer({
    clearColor: [15, 18, 23, 255],
    preserveDrawingBuffer: true,
    onFirstFrame: () => firstFrameResolve(),
  })
  renderer.setScene(scene)
  renderer.mount(host)
  await Promise.race([firstFrame, new Promise((_, reject) => setTimeout(() => reject(new Error('首帧超时')), 15000))])
  await nextFrame()
  await nextFrame()
  await scene.flush()
}

function state(): ReaderStateView {
  const rs = renderer ? renderer.state() : null
  if (!rs) return emptyState(null)
  if (!rs.webgl2 || !scene) return emptyState(rs)
  return { ...scene.statePublic(), webgl2: rs.webgl2, status: rs.status, frameCount: rs.frameCount, lastTapAction, tapActionCount, lastProgress, progressCount }
}

/**
 * 墨迹统计(与文字场景同口径):非纸色像素计数。
 * 无参 = 全画布(整缓冲 readPixels,原口径不变);
 * 带 (x, y, w, h) = 只统计该 CSS 像素矩形(画布局部坐标;y 自上而下,GL 缓冲 y 自下而上,内部翻转)。
 */
function inkStats(x?: number, y?: number, w?: number, h?: number): { inkPixels: number; totalPixels: number } | null {
  const gl = renderer ? renderer.getGL() : null
  if (!gl || gl.isContextLost()) return null
  const bw = gl.drawingBufferWidth
  const bh = gl.drawingBufferHeight
  if (!bw || !bh) return null
  let rx = 0
  let ry = 0
  let rw = bw
  let rh = bh
  if (x !== undefined || y !== undefined || w !== undefined || h !== undefined) {
    const canvas = gl.canvas as HTMLCanvasElement
    const cssW = canvas.clientWidth || bw
    const cssH = canvas.clientHeight || bh
    const sx = bw / cssW
    const sy = bh / cssH
    // 矩形裁剪到画布内;GL 缓冲 y 轴向上,CSS y 轴向下:ry = 缓冲高 − 矩形底边(设备像素)。
    const dx0 = Math.max(0, Math.min(bw, Math.floor((x ?? 0) * sx)))
    const dx1 = Math.max(dx0, Math.min(bw, Math.ceil(((x ?? 0) + (w ?? cssW)) * sx)))
    const dt0 = Math.max(0, Math.min(bh, Math.floor((y ?? 0) * sy)))
    const dt1 = Math.max(dt0, Math.min(bh, Math.ceil(((y ?? 0) + (h ?? cssH)) * sy)))
    rx = dx0
    rw = dx1 - dx0
    ry = bh - dt1
    rh = dt1 - dt0
  }
  if (!rw || !rh) return { inkPixels: 0, totalPixels: 0 }
  const buf = new Uint8Array(rw * rh * 4)
  gl.readPixels(rx, ry, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf)
  const paper = [247, 241, 227]
  let ink = 0
  for (let i = 0; i < buf.length; i += 4) {
    const r = buf[i]
    const g = buf[i + 1]
    const b = buf[i + 2]
    if (Math.abs(r - paper[0]) > 12 || Math.abs(g - paper[1]) > 12 || Math.abs(b - paper[2]) > 12) ink++
  }
  return { inkPixels: ink, totalPixels: rw * rh }
}

async function setSettings(partial: Partial<ReaderSettings>): Promise<void> {
  if (!scene) return
  scene.setSettings(partial)
  await scene.flush()
}

async function setHostSize(width: number, height: number): Promise<void> {
  host.style.width = `${width}px`
  host.style.height = `${height}px`
  const t0 = performance.now()
  while (performance.now() - t0 < 5000) {
    await nextFrame()
    if (scene && scene.laidSizeMatches(width, height)) break
  }
  await nextFrame()
  await nextFrame()
}

async function scrollBy(deltaY: number): Promise<void> {
  if (!scene) return
  scene.scrollBy(deltaY)
  await scene.flush()
}

async function scrollToStart(): Promise<void> {
  if (!scene) return
  scene.scrollToStart()
  await scene.flush()
}

async function scrollToEnd(): Promise<void> {
  if (!scene) return
  scene.scrollToEnd()
  await scene.flush()
}

async function scrollToAnchor(anchor: ParagraphAnchor): Promise<void> {
  if (!scene) return
  scene.scrollToAnchor(anchor)
  await scene.flush()
}

async function setTapZones(zones: number[]): Promise<void> {
  if (!scene) return
  scene.setTapZones(zones)
  await scene.flush()
}

async function nextScreen(): Promise<void> {
  if (!scene) return
  scene.nextScreen()
  await scene.flush()
}

async function previousScreen(): Promise<void> {
  if (!scene) return
  scene.previousScreen()
  await scene.flush()
}

async function flush(): Promise<void> {
  if (!scene) return
  await scene.flush()
}

// ---------- #200b3 章节切换与进度测试缝 ----------

/** 按阅读顺序打开目标章;失败(章不存在/加载失败/被更新调用取代)返回 false。 */
async function openChapter(index: number, anchor?: ParagraphAnchor | null): Promise<boolean> {
  const s = scene
  if (!s) return false
  const ok = await s.openChapter(index, anchor ?? null)
  await s.flush()
  return ok
}

/** 同步取当前视口锚点(副本);无场景返回 null。 */
function currentAnchor(): ParagraphAnchor | null {
  return scene ? scene.currentAnchor() : null
}

// ---------- 自动滚动测试缝(#200b1) ----------
// 直接转调 ReaderScene 的自动滚动 API;返回 Promise 以便 E2E await。

async function startAutoScroll(seconds?: number): Promise<void> {
  if (!scene) return
  scene.startAutoScroll(seconds)
  await scene.flush()
}

async function stopAutoScroll(): Promise<void> {
  if (!scene) return
  scene.stopAutoScroll()
  await scene.flush()
}

async function pauseAutoScroll(): Promise<void> {
  if (!scene) return
  scene.pauseAutoScroll()
  await scene.flush()
}

async function resumeAutoScroll(): Promise<void> {
  if (!scene) return
  scene.resumeAutoScroll()
  await scene.flush()
}

async function setAutoScrollSeconds(seconds: number): Promise<void> {
  if (!scene) return
  scene.setAutoScrollSeconds(seconds)
  await scene.flush()
}

async function setAutoScrollPause(reason: AutoScrollPauseReason, paused: boolean): Promise<void> {
  if (!scene) return
  scene.setAutoScrollPause(reason, paused)
  await scene.flush()
}

// ---------- #200b5 性能采样测试缝(rAF 帧间隔 + longtask,供 reader-scene-perf 验收) ----------
// 采样完全由本文件承担(不依赖场景内部记录器):perfStart() 开始 rAF 帧时间戳循环与
// longtask 观察(口径同 #197 text-smoke.ts);perfRead(warmupMs) 剔除 warmup 之前的帧与
// longtask 后计算分位数,并停止采样循环(停帧断言不得被残留 rAF 干扰)。重复调用安全。

let perfT0 = 0
let perfRunning = false
let perfRafId = 0
const perfFrameTimes: number[] = []
const perfLongtasks: Array<{ startTime: number; duration: number }> = []
let perfObserver: PerformanceObserver | null = null

function perfStart(): void {
  if (perfRunning) return // 幂等:采样进行中重复调用不重启
  perfRunning = true
  perfT0 = performance.now()
  perfFrameTimes.length = 0
  perfLongtasks.length = 0
  if (!perfObserver && typeof PerformanceObserver !== 'undefined') {
    try {
      perfObserver = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          perfLongtasks.push({ startTime: e.startTime, duration: e.duration })
        }
        if (perfLongtasks.length > 500) perfLongtasks.splice(0, perfLongtasks.length - 500)
      })
      perfObserver.observe({ entryTypes: ['longtask'] })
    } catch {
      perfObserver = null // 引擎不支持 longtask:采样退化为仅帧间隔
    }
  }
  const tick = (): void => {
    if (!perfRunning) return
    // 口径同 #197 text-smoke.ts frameRecorder:记录帧回调执行时刻的墙钟时间。
    // rAF 入参时间戳在无头引擎按 vsync 网格量化,轻微超时的帧会被放大成整倍帧间隔。
    perfFrameTimes.push(performance.now())
    perfRafId = requestAnimationFrame(tick)
  }
  perfRafId = requestAnimationFrame(tick)
}

function perfRead(warmupMs: number): {
  frames: number
  durationMs: number
  p50: number
  p95: number
  max: number
  slowOver15Pct: number
  longtasks: number
  maxLongtask: number
} {
  // 先停采样循环:perfRead 是采样的终态,之后的 frameCount 断言不受残留 rAF 影响。
  perfRunning = false
  if (perfRafId) {
    cancelAnimationFrame(perfRafId)
    perfRafId = 0
  }
  const from = perfT0 + warmupMs
  const now = performance.now()
  const intervals: number[] = []
  for (let i = 1; i < perfFrameTimes.length; i++) {
    if (perfFrameTimes[i] < from || perfFrameTimes[i - 1] < perfT0) continue
    intervals.push(perfFrameTimes[i] - perfFrameTimes[i - 1])
  }
  intervals.sort((a, b) => a - b)
  const q = (p: number): number =>
    intervals.length === 0 ? 0 : intervals[Math.min(intervals.length - 1, Math.floor(p * intervals.length))]
  const lt = perfLongtasks.filter((e) => e.startTime >= from && e.startTime <= now)
  // 规格 #194 帧率判据的慢帧口径:帧间隔超过 1.5× 60Hz 刷新周期(25ms)的占比。
  // 分母为剔除预热后的全部帧间隔;无帧时为 0。
  const slowCount = intervals.filter((iv) => iv > 25).length
  return {
    frames: intervals.length,
    durationMs: now - from,
    p50: q(0.5),
    p95: q(0.95),
    max: intervals.length === 0 ? 0 : intervals[intervals.length - 1],
    slowOver15Pct: intervals.length === 0 ? 0 : (slowCount / intervals.length) * 100,
    longtasks: lt.length,
    maxLongtask: lt.reduce((m, e) => Math.max(m, e.duration), 0),
  }
}

function destroy(): void {
  if (renderer) {
    renderer.destroy()
    renderer = null
  }
  scene = null
}

// ---------- #202a 选区测试缝 ----------

/** 编程式设置选区:任一点非法或空选区返回 false(空选区会清空旧选区);有效返回 true。 */
function setSelection(anchor: ReaderTextPoint, focus?: ReaderTextPoint): boolean {
  return scene ? scene.setSelection(anchor, focus) : false
}

/** 清除选区(无选区 no-op)。 */
function clearSelection(): void {
  scene?.clearSelection()
}

/** 选区文本点的视口矩形(覆盖 offset 的簇);非法/不在窗口/无场景返回 null。 */
function selectionPoint(point: ReaderTextPoint): ReaderSelectionRect | null {
  return scene ? scene.selectionPoint(point) : null
}

/**
 * #t202h 选区手柄命中盒:有非空选区 → { start, end } 两个 44×44 矩形
 * (坐标与 selectionView().rects 同域,角点锚居中);无选区/选区全不可见/无场景 → null。
 */
function selectionHandles(): { start: ReaderSelectionRect; end: ReaderSelectionRect } | null {
  return scene ? scene.selectionHandles() : null
}

// ---------- #t202c 批注测试缝 ----------

/** 设置批注(空数组 = 清空);设置后 flush,确保绘制完成再采样。 */
async function setAnnotations(annotations: ReaderAnnotationInput[]): Promise<void> {
  if (!scene) return
  scene.setAnnotations(annotations)
  await scene.flush()
}

/** 当前可见批注的几何视图(坐标空间同 selectionView().rects);无场景返回空数组。 */
function annotationRects(): ReaderAnnotationRectView[] {
  return scene ? scene.annotationRects() : []
}

/** 主题切换(paper/text RGBA):走场景 setReaderTheme 保锚重排路径,设置后 flush。 */
async function setReaderTheme(theme: { paper: RGBA; text: RGBA }): Promise<void> {
  if (!scene) return
  scene.setReaderTheme(theme)
  await scene.flush()
}

const api = {
  get openError() {
    return openError
  },
  open,
  state,
  inkStats,
  setSettings,
  setHostSize,
  scrollBy,
  scrollToStart,
  scrollToEnd,
  scrollToAnchor,
  setTapZones,
  nextScreen,
  previousScreen,
  flush,
  startAutoScroll,
  stopAutoScroll,
  pauseAutoScroll,
  resumeAutoScroll,
  setAutoScrollSeconds,
  setAutoScrollPause,
  openChapter,
  currentAnchor,
  destroy,
  setSelection,
  clearSelection,
  selectionPoint,
  selectionHandles,
  setAnnotations,
  annotationRects,
  setReaderTheme,
  perfStart,
  perfRead,
}

;(window as unknown as { __READER__: typeof api }).__READER__ = api

// 页面级未捕获错误如实暴露给 E2E(不静默)。
window.addEventListener('error', (e) => {
  openError = e.message
})
