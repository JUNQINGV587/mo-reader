// #198 控件画廊的最小验收场景(测试专用入口:经 build:controls 独立打包为
// dist/client/controls-smoke.js,不进产品包;产品侧只复用 src/web/render 渲染底座)。
// 由 test/e2e/run.mjs 的 controls-* 用例经 window.__CONTROLS__ 测试 API 驱动。
// 可见控件只有 WebGL2 图元/文字 quad/图片纹理 quad(Canvas2D 仅离屏测量/光栅化),
// 无 WebGL2 时渲染器出自支持面错误页,与 #196/#197 同口径。

import { createRenderer } from './index'
import { FontManager } from './text-fonts'
import { SemanticDomLayer } from './semantic-dom'
import { UiLayer } from './ui-controls'
import { NativeInputLayer, type NativeFieldEventRecord, type NativeFieldSpec } from './native-input'
import type {
  UiButtonSpec,
  UiGridSpec,
  UiIconName,
  UiIconSpec,
  UiImageSpec,
  UiListSpec,
  UiStatusSpec,
  UiTablistSpec,
} from './ui-controls'
import type { RenderInputEvent, RenderScene, SceneEnv } from './types'
import type { UiThemeName } from './ui-tokens'

// ---------- 场景包装(UiLayer → RenderScene) ----------
// UiLayer 是控件层(挂载/绘制/输入/动画判定);RenderScene 是渲染器的场景契约。
// 这里做一层薄包装,并记录每帧时间戳供滚动性能采样(剔除预热后算帧间隔)。
class ControlsScene implements RenderScene {
  readonly id = 'controls-smoke'
  readonly frameRecorder: Array<{ t: number; d: number }> = []
  private readonly layer: UiLayer
  /** #199a 不可见 DOM 语义层:随场景 mount 创建/unmount 销毁;无 WebGL2 错误页路径不创建。 */
  private semantic: SemanticDomLayer | null = null

  constructor(layer: UiLayer) {
    this.layer = layer
  }

  mount(env: SceneEnv): void {
    this.layer.mount(env)
    if (!this.semantic) {
      this.semantic = new SemanticDomLayer(this.layer.registry, { container: host, canvasLabel: '控件画廊' })
    }
  }

  unmount(): void {
    this.semantic?.destroy()
    this.semantic = null
  }

  /** 语义层是否已创建(测试查询:无 WebGL2 错误页应为 false)。 */
  hasSemantic(): boolean {
    return this.semantic !== null
  }

  draw(env: SceneEnv, dtMs: number): void {
    const t0 = performance.now()
    this.layer.draw(env, dtMs)
    this.frameRecorder.push({ t: t0, d: performance.now() - t0 })
    if (this.frameRecorder.length > 6000) this.frameRecorder.splice(0, this.frameRecorder.length - 6000)
  }

  isAnimating(): boolean {
    return this.layer.isAnimating()
  }

  onInput(ev: RenderInputEvent): void {
    this.layer.onInput(ev)
  }

  onInputPrevent(ev: RenderInputEvent): boolean {
    return this.layer.onInputPrevent(ev)
  }
}

// ---------- 画廊内容 ----------
// 视口 1280×800;所有坐标为逻辑 CSS px。列表/网格各 240 项(≥200)供滚动窗口化与性能采样;
// 网格图片在 3 张封面间循环(同一 key 复用 → 纹理缓存只加载/上传一次,验证复用)。
const COVERS = ['/media/comic-1.png', '/media/comic-2.png', '/media/comic-3.png'] as const
const LARGE = '/media/cover-large.png'
const BROKEN = '/media/broken.png'

const LIST_X = 24
const LIST_Y = 248
const LIST_W = 588
const LIST_H = 300
const LIST_ITEMS = 240
const LIST_ITEM_H = 40

const GRID_X = 640
const GRID_Y = 248
const GRID_W = 616
const GRID_H = 300
const GRID_COLS = 3
const GRID_ITEMS = 240
const GRID_ROW_H = 140

function galleryImageUrls(): string[] {
  return [...COVERS, LARGE, BROKEN]
}

// ---------- #199b 原生输入演示(默认关闭;开启才创建真实 DOM 字段) ----------
// 画廊底部空区(y≈688–788)三个字段:书名输入 / 备注输入 / 主题选择。
// 字段不进 SemanticRegistry;关闭演示或场景销毁时全部移除。
const NATIVE_DEMO_FIELDS: NativeFieldSpec[] = [
  {
    id: 'field-input',
    name: '书名输入',
    kind: 'input',
    x: 24,
    y: 700,
    width: 360,
    height: 44,
    value: '',
    placeholder: '输入书名',
  },
  {
    id: 'field-textarea',
    name: '备注输入',
    kind: 'textarea',
    x: 400,
    y: 688,
    width: 360,
    height: 88,
    value: '',
    placeholder: '输入备注(可多行)',
  },
  {
    id: 'field-select',
    name: '主题选择',
    kind: 'select',
    x: 780,
    y: 700,
    width: 220,
    height: 44,
    value: 'light',
    options: [
      { value: 'light', label: '浅色' },
      { value: 'sepia', label: '纸张' },
      { value: 'dark', label: '深色' },
    ],
  },
]

function setupGallery(layer: UiLayer): void {
  layer.setTitle('控件画廊')

  const tablist: UiTablistSpec = {
    id: 'tabs',
    name: '主导航',
    x: 24,
    y: 56,
    tabs: [
      { id: 'tab-home', name: '首页' },
      { id: 'tab-disc', name: '发现' },
      { id: 'tab-me', name: '我的' },
    ],
    selectedId: 'tab-home',
  }
  layer.setTablist(tablist)

  const buttons: UiButtonSpec[] = [
    { id: 'btn-primary', name: '主要', x: 24, y: 124, width: 120, height: 44, variant: 'primary', onTap: () => layer.showToast('主要操作') },
    { id: 'btn-secondary', name: '次要', x: 160, y: 124, width: 112, height: 44, variant: 'secondary', onTap: () => layer.showToast('次要操作') },
    { id: 'btn-ghost', name: '幽灵', x: 288, y: 124, width: 112, height: 44, variant: 'ghost', onTap: () => layer.showToast('幽灵操作') },
    { id: 'btn-disabled', name: '禁用', x: 416, y: 124, width: 112, height: 44, variant: 'secondary', disabled: true },
    {
      id: 'btn-dialog',
      name: '弹窗',
      x: 544,
      y: 124,
      width: 112,
      height: 44,
      variant: 'primary',
      onTap: () =>
        layer.openDialog({
          id: 'dlg',
          name: '示例弹窗',
          body: '这是弹窗内容。按 Escape 或点击关闭按钮收起;焦点被限制在弹窗内。',
          width: 440,
          height: 250,
        }),
    },
    { id: 'btn-toast', name: '提示', x: 672, y: 124, width: 112, height: 44, variant: 'secondary', onTap: () => layer.showToast('操作成功') },
  ]
  for (const b of buttons) layer.addButton(b)

  const iconNames: UiIconName[] = ['check', 'close', 'menu', 'plus', 'search', 'chevron-left', 'chevron-right', 'info']
  const icons: UiIconSpec[] = iconNames.map((n, i) => ({ id: `icon-${n}`, name: `图标 ${n}`, icon: n, x: 24 + i * 44, y: 196, size: 28 }))
  layer.setIcons(icons)

  const list: UiListSpec = {
    id: 'list',
    name: '控件列表',
    x: LIST_X,
    y: LIST_Y,
    width: LIST_W,
    height: LIST_H,
    itemCount: LIST_ITEMS,
    itemHeight: LIST_ITEM_H,
    overscan: 3,
    labelOf: (i) => `列表项 ${i + 1}`,
  }
  layer.setList(list)

  const grid: UiGridSpec = {
    id: 'grid',
    name: '图片网格',
    x: GRID_X,
    y: GRID_Y,
    width: GRID_W,
    height: GRID_H,
    columns: GRID_COLS,
    itemCount: GRID_ITEMS,
    rowHeight: GRID_ROW_H,
    gap: 12,
    overscanRows: 2,
    labelOf: (i) => `图 ${i + 1}`,
    imageKeyOf: (i) => ({ key: `cover-${i % COVERS.length}`, url: COVERS[i % COVERS.length] }),
  }
  layer.setGrid(grid)

  const statuses: UiStatusSpec[] = [
    { id: 'st-loading', name: '加载状态', kind: 'loading', x: 24, y: 568, width: 180, height: 110, message: '加载中…' },
    { id: 'st-empty', name: '空状态', kind: 'empty', x: 220, y: 568, width: 180, height: 110, message: '暂无内容' },
    { id: 'st-error', name: '错误状态', kind: 'error', x: 416, y: 568, width: 180, height: 110, message: '加载失败' },
  ]
  layer.setStatuses(statuses)

  const images: UiImageSpec[] = [
    { id: 'img-cover', name: '封面图', url: COVERS[0], x: 640, y: 568, width: 150, height: 120 },
    { id: 'img-large', name: '大图', url: LARGE, x: 806, y: 568, width: 150, height: 120 },
    { id: 'img-bad', name: '坏地址图', url: BROKEN, x: 972, y: 568, width: 150, height: 120 },
  ]
  layer.setImages(images)
}

// ---------- 场景与渲染器 ----------
const hostOrNull = document.getElementById('controls-host')
if (!hostOrNull) throw new Error('#controls-host 缺失:controls-smoke.html 结构不对')
const host: HTMLElement = hostOrNull

let ready = false
const fonts = new FontManager()
const renderer = createRenderer({
  clearColor: [15, 18, 23, 255],
  preserveDrawingBuffer: true, // 验收任意时刻 readPixels
  onFirstFrame: () => {
    ready = true
  },
})
const layer = new UiLayer(fonts, renderer.textureCache, 'light')
const scene = new ControlsScene(layer)
setupGallery(layer)
renderer.setScene(scene)
renderer.mount(host)

// ---------- #199b 原生输入叠层状态 ----------
// 默认关闭(保旧基线):setNativeDemo(true) 且场景已挂载(WebGL2 路径)才创建;
// 无 WebGL2 错误页/场景未挂载/已销毁时开启为 no-op。事件日志由叠层自持。
let nativeLayer: NativeInputLayer | null = null

function nativeSceneMounted(): boolean {
  // ControlsScene.mount 只在 WebGL2 路径被渲染器调用(语义层随之创建);
  // 错误页路径与 unmount 后 hasSemantic() 均为 false。
  return scene.hasSemantic()
}

// ---------- 性能采样(longtask + 渲染帧间隔) ----------
let perfT0 = 0
const longtasks: Array<{ startTime: number; duration: number }> = []
if (typeof PerformanceObserver !== 'undefined') {
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) longtasks.push({ startTime: e.startTime, duration: e.duration })
    })
    po.observe({ entryTypes: ['longtask'] })
  } catch {
    /* 引擎不支持 longtask:采样退化为仅帧间隔 */
  }
}

function perfRead(warmupMs: number): {
  frames: number
  durationMs: number
  p50: number
  p95: number
  max: number
  maxDrawMs: number
  p95DrawMs: number
  longtasks: number
  maxLongtask: number
  longtaskStarts: number[]
} {
  const rec = scene.frameRecorder
  const from = perfT0 + warmupMs
  const now = performance.now()
  const intervals: number[] = []
  const draws: number[] = []
  for (let i = 1; i < rec.length; i++) {
    if (rec[i].t < from || rec[i - 1].t < perfT0) continue
    intervals.push(rec[i].t - rec[i - 1].t)
    if (typeof rec[i].d === 'number') draws.push(rec[i].d)
  }
  intervals.sort((a, b) => a - b)
  draws.sort((a, b) => a - b)
  const q = (arr: number[], p: number): number =>
    arr.length === 0 ? 0 : arr[Math.min(arr.length - 1, Math.floor(p * arr.length))]
  const lt = longtasks.filter((e) => e.startTime >= from && e.startTime <= now)
  return {
    frames: intervals.length,
    durationMs: now - from,
    p50: q(intervals, 0.5),
    p95: q(intervals, 0.95),
    max: intervals.length === 0 ? 0 : intervals[intervals.length - 1],
    maxDrawMs: draws.length === 0 ? 0 : draws[draws.length - 1],
    p95DrawMs: q(draws, 0.95),
    longtasks: lt.length,
    maxLongtask: lt.reduce((m, e) => Math.max(m, e.duration), 0),
    longtaskStarts: lt.map((e) => Math.round(e.startTime - perfT0)),
  }
}

// ---------- 测试 API ----------
const controlsApi = {
  get ready(): boolean {
    return ready
  },
  state() {
    const rs = renderer.state()
    return {
      status: rs.status,
      webgl2: rs.webgl2,
      glLost: rs.glLost,
      contextGeneration: rs.contextGeneration,
      dpr: rs.dpr,
      frameCount: rs.frameCount,
      activeScene: rs.activeScene,
      canvasWidth: rs.canvasWidth,
      canvasHeight: rs.canvasHeight,
      errorReason: rs.errorReason,
      theme: layer.theme,
      paper: [...layer.themeTokens.paper] as [number, number, number],
      layoutCount: layer.layoutCount,
      visibleItemCount: layer.visibleItemCount(),
      selectedTabId: layer.selectedTabId(),
      dialogOpen: layer.isDialogOpen(),
      toastCount: layer.toastCount(),
      focusId: layer.getFocusId(),
      focusRing: layer.focusRingRect(),
      imageStates: layer.imageStates(),
      textureStats: renderer.textureCache.stats(),
      scrollInfo: layer.scrollInfo(),
      textStats: layer.textStats(),
      canvasCount: document.querySelectorAll('canvas').length,
    }
  },
  /** 当前活动语义集合(id/role/name/states/bounds/parent),验收逐条检查。 */
  semantic() {
    return layer.semanticAll()
  },
  /** #199a 语义 DOM 层查询口:直接读真实 DOM(容器/节点/aria/canvas),null = 层未创建。 */
  semanticDom() {
    const cont = document.getElementById('mo-semantic-dom')
    const canvas = document.querySelector('canvas')
    const readNodes = (): unknown[] => {
      if (!cont) return []
      return [...cont.querySelectorAll('[data-semantic-id]')].map((el) => {
        const e = el as HTMLElement
        const px = (v: string): number | null => (v === '' ? null : Number.parseFloat(v))
        return {
          id: e.id,
          role: e.getAttribute('role'),
          name: e.getAttribute('aria-label'),
          disabled: e.getAttribute('aria-disabled'),
          selected: e.getAttribute('aria-selected'),
          expanded: e.getAttribute('aria-expanded'),
          checked: e.getAttribute('aria-checked'),
          busy: e.getAttribute('aria-busy'),
          invalid: e.getAttribute('aria-invalid'),
          modal: e.getAttribute('aria-modal'),
          focused: e.getAttribute('data-focused'),
          left: px(e.style.left),
          top: px(e.style.top),
          width: px(e.style.width),
          height: px(e.style.height),
        }
      })
    }
    return {
      active: scene.hasSemantic(),
      container: cont
        ? {
            opacity: getComputedStyle(cont).opacity,
            pointerEvents: getComputedStyle(cont).pointerEvents,
            display: getComputedStyle(cont).display,
            visibility: getComputedStyle(cont).visibility,
            ariaHidden: cont.getAttribute('aria-hidden'),
            nodeCount: cont.querySelectorAll('[data-semantic-id]').length,
            nodes: readNodes(),
          }
        : null,
      canvas: canvas
        ? {
            role: canvas.getAttribute('role'),
            activedescendant: canvas.getAttribute('aria-activedescendant'),
          }
        : null,
    }
  },
  rects() {
    return layer.rects()
  },
  /**
   * #199b 原生输入演示开关(默认关闭)。enabled=true 且场景已挂载时创建 3 个真实
   * input/textarea/select 字段;无 WebGL2/场景未挂载/已销毁时 no-op。关闭或销毁移除全部元素。
   */
  setNativeDemo(enabled: boolean): void {
    if (enabled) {
      if (!nativeSceneMounted() || nativeLayer) return
      nativeLayer = new NativeInputLayer({
        container: host,
        tokens: layer.themeTokens,
      })
      nativeLayer.setFields(NATIVE_DEMO_FIELDS)
    } else {
      nativeLayer?.destroy()
      nativeLayer = null
    }
  },
  /**
   * #199b 原生字段查询:直接读真实 DOM(tag/id/aria-label/几何/可见性/值/选区/
   * activeElement/composing)。几何为宿主坐标系 CSS px。未开启演示返回空集。
   */
  nativeFields(): { activeFieldId: string | null; fields: Array<Record<string, unknown>> } {
    const wrap = document.querySelector('[data-native-input-layer]')
    const fields: Array<Record<string, unknown>> = []
    if (wrap) {
      const hostRect = host.getBoundingClientRect()
      for (const el of [...wrap.querySelectorAll('[data-native-field]')]) {
        const e = el as HTMLElement
        const r = e.getBoundingClientRect()
        const cs = getComputedStyle(e)
        const fieldId = e.getAttribute('data-native-field') ?? ''
        const textField = e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement
        fields.push({
          fieldId,
          tag: e.tagName.toLowerCase(),
          domId: e.id,
          ariaLabel: e.getAttribute('aria-label'),
          rect: {
            x: r.x - hostRect.x,
            y: r.y - hostRect.y,
            width: r.width,
            height: r.height,
          },
          visible:
            cs.display !== 'none' &&
            cs.visibility !== 'hidden' &&
            Number.parseFloat(cs.opacity || '1') > 0 &&
            r.width > 0 &&
            r.height > 0,
          value: (e as HTMLInputElement).value ?? null,
          selectionStart: textField ? (e as HTMLInputElement).selectionStart : null,
          selectionEnd: textField ? (e as HTMLTextAreaElement).selectionEnd : null,
          composing: fieldId ? (nativeLayer?.isComposing(fieldId) ?? false) : false,
          focused: document.activeElement === e,
        })
      }
    }
    return { activeFieldId: nativeLayer?.activeFieldId() ?? null, fields }
  },
  /** #199b 原生事件日志(输入/变更/焦点/选区/IME/剪贴板)。未开启演示返回空表。 */
  nativeEvents(): NativeFieldEventRecord[] {
    return nativeLayer?.events() ?? []
  },
  /** #199b 可编程聚焦原生字段;返回是否成功聚焦。 */
  nativeFocus(id: string): boolean {
    return nativeLayer?.focusField(id) ?? false
  },
  setTheme(name: UiThemeName): void {
    layer.setTheme(name)
    // #199b:原生字段样式随主题刷新(令牌驱动,不硬编码主题色)。
    nativeLayer?.setTokens(layer.themeTokens)
  },
  openDialog(): void {
    layer.openDialog({
      id: 'dlg',
      name: '示例弹窗',
      body: '这是弹窗内容。按 Escape 或点击关闭按钮收起;焦点被限制在弹窗内。',
      width: 440,
      height: 250,
    })
  },
  closeDialog(): void {
    layer.closeDialog()
  },
  showToast(text: string): void {
    layer.showToast(text)
  },
  selectTab(tabId: string): void {
    layer.selectTab(tabId)
  },
  /** 预加载画廊全部图片并等待完成(滚动/像素断言前调用,确保 pendingLoads 归零)。 */
  preloadImages(urls?: readonly string[]): Promise<void[]> {
    return layer.preloadImages(urls && urls.length ? urls : galleryImageUrls())
  },
  perf: {
    start(): void {
      perfT0 = performance.now()
      scene.frameRecorder.length = 0
    },
    read(warmupMs: number) {
      return perfRead(warmupMs)
    },
  },
  samplePixel(x: number, y: number): number[] | null {
    const gl = renderer.getGL()
    if (!gl || gl.isContextLost()) return null
    const dpr = window.devicePixelRatio || 1
    const px = Math.max(0, Math.min(gl.drawingBufferWidth - 1, Math.round(x * dpr)))
    const py = Math.max(0, Math.min(gl.drawingBufferHeight - 1, gl.drawingBufferHeight - 1 - Math.round(y * dpr)))
    const buf = new Uint8Array(4)
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    return Array.from(buf)
  },
  /** 全画布墨迹统计(整缓冲 readPixels):非纸色像素计数。真实可见性证据。 */
  inkStats(): { total: number; width: number; height: number; paper: [number, number, number] } | null {
    const gl = renderer.getGL()
    if (!gl || gl.isContextLost()) return null
    const w = gl.drawingBufferWidth
    const h = gl.drawingBufferHeight
    const buf = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    const paper = layer.themeTokens.paper
    let total = 0
    for (let i = 0; i < w * h; i++) {
      const r = buf[i * 4]
      const g = buf[i * 4 + 1]
      const b = buf[i * 4 + 2]
      if (Math.abs(r - paper[0]) <= 12 && Math.abs(g - paper[1]) <= 12 && Math.abs(b - paper[2]) <= 12) continue
      total++
    }
    return { total, width: w, height: h, paper: [paper[0], paper[1], paper[2]] }
  },
  requestFrame(): void {
    renderer.requestFrame()
  },
  destroy(): void {
    // #199b:先拆原生输入叠层(移除全部真实字段与监听器),再销毁渲染器。
    nativeLayer?.destroy()
    nativeLayer = null
    renderer.destroy()
  },
}

declare global {
  interface Window {
    __CONTROLS__: typeof controlsApi
  }
}

window.__CONTROLS__ = controlsApi
