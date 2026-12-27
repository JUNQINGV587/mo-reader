/**
 * #t213b 漫画壳层(#194 规格 #213 第二张卡):包裹 ComicScene 的 RenderScene。
 *
 * 职责:在场景画面之上绘制顶条(返回/标题/本地在线徽标/画质钮)、画质面板
 * (亮度/对比度滑条、灰度/墨水屏开关、复位)、图片失败错误条与整页重试、
 * 空章态,并把同一套控件同步为语义节点(registry → SemanticDomLayer);
 * 指针命中控件即执行并吞掉输入,未命中原样透传场景;键盘 Tab/方向键/Enter/
 * Space/Escape 在壳层控件间循环焦点(口径见 ComicReader.vue 只读参照)。
 *
 * 约束:不改 comic-scene.ts/types.ts/input.ts/ui-text.ts;不建 DOM 文本、不插 img
 * (文本全走 UiTextRenderer 图元);页几何只读场景私有 pages(见 scenePageRects);
 * 纯函数(布局/命中/焦点/节点)可脱离 DOM 单测(test/gpu-comic-shell.test.js)。
 */

import { normalizeComicQuality, type ComicQuality } from '../../core/reader/comic-zoom'
import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
import type { ComicPageRect, ComicScene } from './comic-scene'
import type { RenderInputEvent, RenderScene, SceneEnv } from './types'
import type { SemanticNode, SemanticRegistry, SemanticRect } from './ui-semantic'
import {
  ReaderStatusStack,
  readerStatusRows,
  readerStatusHit,
  readerStatusNodes,
  readerStatusFocusIds,
  readerStatusFocusRect,
  readerStatusActionRowId,
  readerStatusNodeIds,
  drawReaderStatusRows,
  makeReaderStatusMeasure,
  STATUS_FONT,
  type ReaderStatusRow,
  type ReaderStatusSpec,
} from './ui-reader-status'

// ---------------------------------------------------------------- 常量(绘制口径)

/** 顶条高度(返回/画质钮 44 高 + 上下 2 留白)。 */
const TOPBAR_H = 48
/** 顶条渐变带数(与场景旧标题渐变同风格:黑自上而下淡出)。 */
const TOPBAR_BANDS = 12
/** 画质面板宽度上限与纵向起点(顶条下方 8px)。 */
const PANEL_W_MAX = 360
const PANEL_Y = TOPBAR_H + 8
/** 面板内边距。 */
const PANEL_PAD = 16
/** 滑条行标签槽宽(标签左、轨道右)。 */
const SLIDER_LABEL_SLOT = 100
/** 滑条取值范围(与 normalizeComicQuality 一致)。 */
const SLIDER_MIN = 50
const SLIDER_MAX = 150
/** 键盘步进。 */
const SLIDER_STEP = 5
/** 失败页重试按钮尺寸(画在页可见区中心)。 */
const PAGE_RETRY_W = 240
const PAGE_RETRY_H = 44
/** 错误条尺寸。 */
const ERROR_BAR_H = 48
const ERROR_BAR_W_MAX = 560
/** 空态文案(与 ComicReader.vue 全角口径一致)。 */
const EMPTY_TEXT = '（本章没有图片）'
/** 顶条渐变/面板/按钮配色(RGBA 图元)。 */
const TITLE_COLOR: RGBA = [242, 239, 232, 255]
const SECONDARY_COLOR: RGBA = [156, 163, 175, 255]
const PANEL_BG: RGBA = [30, 32, 37, 255]
const BUTTON_BG: RGBA = [255, 255, 255, 255]
const ACCENT: RGBA = [96, 165, 250, 255]
const TRACK_BG: RGBA = [255, 255, 255, 255]
const KNOB_COLOR: RGBA = [242, 239, 232, 255]
const ERROR_BAR_BG: RGBA = [64, 32, 34, 255]
const ERROR_TEXT_COLOR: RGBA = [252, 165, 165, 255]
const PAGE_RETRY_BG: RGBA = [27, 29, 34, 255]
const BACKDROP: RGBA = [0, 0, 0, 255]
const FOCUS_RING: RGBA = [96, 165, 250, 255]
/** 文本颜色(drawText 收 'rgb(r, g, b)' 字符串,与场景 TITLE_TEXT_COLOR 同口径)。 */
const TITLE_TEXT = `rgb(${TITLE_COLOR[0]}, ${TITLE_COLOR[1]}, ${TITLE_COLOR[2]})`
const SECONDARY_TEXT = `rgb(${SECONDARY_COLOR[0]}, ${SECONDARY_COLOR[1]}, ${SECONDARY_COLOR[2]})`
const ERROR_TEXT = `rgb(${ERROR_TEXT_COLOR[0]}, ${ERROR_TEXT_COLOR[1]}, ${ERROR_TEXT_COLOR[2]})`

type RGBA = [number, number, number, number]

// ---------------------------------------------------------------- 纯函数:类型

export interface ComicShellRect extends SemanticRect {}

export interface ComicShellSliderRow extends ComicShellRect {
  /** 行标签(含实时值,如「亮度 105%」)。 */
  label: string
  /** 轨道矩形(命中=整行,取值按轨道映射)。 */
  track: ComicShellRect
}

export interface ComicShellToggleRow extends ComicShellRect {
  label: string
}

export interface ComicShellPanel {
  x: number
  y: number
  width: number
  height: number
  brightness: ComicShellSliderRow
  contrast: ComicShellSliderRow
  grayscale: ComicShellToggleRow
  ink: ComicShellToggleRow
  reset: ComicShellRect
  /** 面板外遮罩(点击关闭面板)。 */
  backdrop: ComicShellRect
}

export interface ComicShellLayoutState {
  /** 顶条标题;空串不出标题节点。 */
  title: string
  /** 本地文件标记(徽标 本地/在线)。 */
  local: boolean
  qualityOpen: boolean
  /** 失败页数(场景 broken)。 */
  broken: number
  total: number
  failed: readonly number[]
  quality: ComicQuality
  scrollTop: number
  zoom: number
  panX: number
  panY: number
  /** 页几何(内容坐标);null/空 → 无页重试。 */
  pages: readonly ComicPageRect[] | null
}

export interface ComicShellLabeledRect extends ComicShellRect {
  text: string
}

export interface ComicShellLayout {
  vw: number
  vh: number
  topbar: ComicShellRect
  back: ComicShellRect
  title: ComicShellLabeledRect | null
  badge: ComicShellLabeledRect | null
  qualityToggle: ComicShellRect
  panel: ComicShellPanel | null
  errorBar: (ComicShellLabeledRect & { retry: ComicShellRect }) | null
  pageRetries: ReadonlyArray<{ index: number; rect: ComicShellRect }>
  empty: ComicShellLabeledRect | null
}

// ---------------------------------------------------------------- 纯函数:页几何

/**
 * 只读读取场景私有页几何(TS private 仅编译期;运行时 pages 是普通数组字段)。
 * comic-scene.ts 不在本卡白名单、不可改,且 pages/sizes/entries 均无公开枚举通道,
 * TextureCache.entries 亦私有——故以带注释的只读助手访问;只读不写,非数组一律回 []。
 */
export function scenePageRects(scene: ComicScene | null | undefined): ComicPageRect[] {
  if (!scene) return []
  const pages = (scene as unknown as { pages?: unknown }).pages
  if (!Array.isArray(pages)) return []
  return pages.map((p: ComicPageRect) => ({ index: p.index, top: p.top, height: p.height }))
}

// ---------------------------------------------------------------- 纯函数:布局

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** 与场景 comicContentWidth 同口径:min(900, vw)。 */
const shellContentWidth = (vw: number): number => Math.min(900, vw)

/**
 * 壳层全部控件的纯布局:输入视口尺寸与状态,输出 JSON 可序列化矩形集合。
 * 失败页重试按钮 = 240×44 居中于「页屏幕矩形 ∩ 视口」;不相交则不出。
 */
export function comicShellLayout(vw: number, vh: number, state: ComicShellLayoutState): ComicShellLayout {
  const pageX = (vw - shellContentWidth(vw)) / 2
  const contentWidth = shellContentWidth(vw)
  // 场景模型矩阵同口径的坐标变换(内容坐标 → 屏幕坐标)。
  const cx = vw / 2
  const cy = vh / 2
  const toScreen = (px: number, py: number): { x: number; y: number } => ({
    x: cx + state.panX + state.zoom * (px - cx),
    y: cy + state.panY + state.zoom * (py - cy - state.scrollTop),
  })

  // ---- 顶条 ----
  const back: ComicShellRect = { x: 8, y: 2, width: 44, height: 44 }
  const qualityToggle: ComicShellRect = { x: vw - 72, y: 2, width: 64, height: 44 }
  const badgeWidth = 42
  const badge: ComicShellLabeledRect = {
    x: qualityToggle.x - 8 - badgeWidth,
    y: (TOPBAR_H - 22) / 2,
    width: badgeWidth,
    height: 22,
    text: state.local ? '本地' : '在线',
  }
  const title: ComicShellLabeledRect | null = state.title
    ? { x: 60, y: 15, width: Math.max(0, qualityToggle.x - 8 - 60 - badgeWidth - 8), height: 20, text: state.title }
    : null

  // ---- 画质面板 ----
  let panel: ComicShellPanel | null = null
  if (state.qualityOpen) {
    const panelW = Math.min(PANEL_W_MAX, Math.max(vw - 32, 200))
    const panelX = (vw - panelW) / 2
    const availH = vh - PANEL_Y - PANEL_PAD
    const panelH = Math.min(292, Math.max(availH, 220))
    const rowScale = panelH < 292 ? (panelH - PANEL_PAD * 2 - 32) / 228 : 1
    const rowHeight = (base: number): number => (rowScale >= 1 ? base : Math.max(28, Math.floor(base * rowScale)))
    const innerX = panelX + PANEL_PAD
    const innerW = panelW - PANEL_PAD * 2
    let y = PANEL_Y + PANEL_PAD
    const sliderRow = (label: string, base: number): ComicShellSliderRow => {
      const h = rowHeight(base)
      const row: ComicShellSliderRow = {
        x: innerX,
        y,
        width: innerW,
        height: h,
        label,
        track: { x: innerX + SLIDER_LABEL_SLOT, y: y + (h - 8) / 2, width: innerW - SLIDER_LABEL_SLOT - 4, height: 8 },
      }
      y += h + 8
      return row
    }
    const toggleRow = (label: string, base: number): ComicShellToggleRow => {
      const h = rowHeight(base)
      const row: ComicShellToggleRow = { x: innerX, y, width: innerW, height: h, label }
      y += h + 8
      return row
    }
    const brightness = sliderRow(`亮度 ${Math.round(state.quality.brightness)}%`, 48)
    const contrast = sliderRow(`对比度 ${Math.round(state.quality.contrast)}%`, 48)
    const grayscale = toggleRow('灰度', 44)
    const ink = toggleRow('墨水屏', 44)
    const resetH = rowHeight(44)
    const reset: ComicShellRect = { x: innerX, y, width: innerW, height: resetH }
    panel = {
      x: panelX,
      y: PANEL_Y,
      width: panelW,
      height: panelH,
      brightness,
      contrast,
      grayscale,
      ink,
      reset,
      backdrop: { x: 0, y: 0, width: vw, height: vh },
    }
  }

  // ---- 错误条 ----
  let errorBar: (ComicShellLabeledRect & { retry: ComicShellRect }) | null = null
  if (state.broken > 0) {
    const barW = Math.min(ERROR_BAR_W_MAX, Math.max(vw - 32, 200))
    const barX = (vw - barW) / 2
    const barY = vh - ERROR_BAR_H - 12
    errorBar = {
      x: barX,
      y: barY,
      width: barW,
      height: ERROR_BAR_H,
      text: `部分图片加载失败（${state.broken} / ${state.total} 页）`,
      retry: { x: barX + barW - 72, y: barY + 2, width: 64, height: 44 },
    }
  }

  // ---- 失败页重试(仅与视口相交的失败页)----
  const pageRetries: Array<{ index: number; rect: ComicShellRect }> = []
  if (state.pages && state.pages.length > 0) {
    const failedSet = new Set(state.failed)
    for (const p of state.pages) {
      if (!failedSet.has(p.index)) continue
      const origin = toScreen(pageX, p.top)
      const w = state.zoom * contentWidth
      const h = state.zoom * p.height
      const ix = Math.max(origin.x, 0)
      const iy = Math.max(origin.y, 0)
      const ix2 = Math.min(origin.x + w, vw)
      const iy2 = Math.min(origin.y + h, vh)
      if (ix2 - ix <= 0 || iy2 - iy <= 0) continue
      const centerX = (ix + ix2) / 2
      const centerY = (iy + iy2) / 2
      pageRetries.push({
        index: p.index,
        rect: { x: centerX - PAGE_RETRY_W / 2, y: centerY - PAGE_RETRY_H / 2, width: PAGE_RETRY_W, height: PAGE_RETRY_H },
      })
    }
    pageRetries.sort((a, b) => a.index - b.index)
  }

  // ---- 空态(不盖屏幕中心:t213a 步骤8 断言中心像素为纯背景)----
  const empty: ComicShellLabeledRect | null =
    state.total === 0
      ? {
          x: (vw - EMPTY_TEXT.length * 14) / 2,
          y: vh / 2 - 44,
          width: EMPTY_TEXT.length * 14,
          height: 20,
          text: EMPTY_TEXT,
        }
      : null

  return {
    vw,
    vh,
    topbar: { x: 0, y: 0, width: vw, height: TOPBAR_H },
    back,
    title,
    badge,
    qualityToggle,
    panel,
    errorBar,
    pageRetries,
    empty,
  }
}

// ---------------------------------------------------------------- 纯函数:命中

const PANEL_ROW_IDS = [
  'comic-brightness-slider',
  'comic-contrast-slider',
  'comic-grayscale-toggle',
  'comic-ink-toggle',
  'comic-quality-reset',
] as const

const inRect = (r: ComicShellRect, x: number, y: number): boolean =>
  x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height

/**
 * 命中测试(后画优先):面板开 → 面板行控件 > 面板内空白(不命中不穿透)> 面板外 backdrop;
 * 面板关 → 顶条 > 错误重试 > 失败页重试 > null(透传场景)。
 */
export function comicShellHit(layout: ComicShellLayout, x: number, y: number): string | null {
  if (layout.panel) {
    const p = layout.panel
    const rows: Array<[ComicShellRect, string]> = [
      [p.brightness, 'comic-brightness-slider'],
      [p.contrast, 'comic-contrast-slider'],
      [p.grayscale, 'comic-grayscale-toggle'],
      [p.ink, 'comic-ink-toggle'],
      [p.reset, 'comic-quality-reset'],
    ]
    for (const [rect, id] of rows) {
      if (inRect(rect, x, y)) return id
    }
    if (inRect(p, x, y)) return null // 面板内空白:吞掉,不穿透也不关闭
    return 'comic-quality-backdrop'
  }
  if (inRect(layout.back, x, y)) return 'comic-back'
  if (inRect(layout.qualityToggle, x, y)) return 'comic-quality-toggle'
  if (layout.errorBar && inRect(layout.errorBar.retry, x, y)) return 'comic-retry'
  for (let i = layout.pageRetries.length - 1; i >= 0; i--) {
    const pr = layout.pageRetries[i]
    if (inRect(pr.rect, x, y)) return `comic-page-retry-${pr.index}`
  }
  return null
}

// ---------------------------------------------------------------- 纯函数:焦点

/** 焦点序:返回 → 画质钮 → (面板开:滑条×2/开关×2/复位)→ 错误重试 → 失败页重试(页序)。 */
export function comicShellFocusOrder(layout: ComicShellLayout): string[] {
  const order = ['comic-back', 'comic-quality-toggle']
  if (layout.panel) {
    order.push(...PANEL_ROW_IDS)
  }
  if (layout.errorBar) order.push('comic-retry')
  for (const pr of layout.pageRetries) order.push(`comic-page-retry-${pr.index}`)
  return order
}

const NEXT_KEYS = new Set(['Tab', 'Shift+Tab', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'])

/**
 * 焦点移动:Tab/→/↓ 向后,Shift+Tab/←/↑ 向前,首尾循环;当前不在序中时
 * Tab 从头起、Shift+Tab 从尾起;非移焦键回 null。
 */
export function comicShellNextFocus(current: string | null, key: string, order: readonly string[]): string | null {
  if (!NEXT_KEYS.has(key) || order.length === 0) return null
  const backward = key === 'Shift+Tab' || key === 'ArrowLeft' || key === 'ArrowUp'
  const idx = current === null ? -1 : order.indexOf(current)
  if (backward) {
    const from = idx < 0 ? order.length : idx
    return order[(from - 1 + order.length) % order.length]
  }
  const from = idx < 0 ? -1 : idx
  return order[(from + 1) % order.length]
}

/** 滑条步进:±delta 并夹在 50..150。 */
export function comicShellAdjustSlider(value: number, delta: number): number {
  return clamp(Math.round(value) + delta, SLIDER_MIN, SLIDER_MAX)
}

/** Escape:面板开 → 关面板;面板关 → 返回。 */
export function comicShellEscape(qualityOpen: boolean): 'close-panel' | 'back' {
  return qualityOpen ? 'close-panel' : 'back'
}

// ---------------------------------------------------------------- 纯函数:语义节点

export interface ComicShellNodesInput {
  layout: ComicShellLayout
  quality: ComicQuality
  local: boolean
  /** 当前焦点节点 id(有则对应节点带 focused 状态)。 */
  focusId?: string | null
}

/**
 * 语义节点集合(与 comicShellFocusOrder 的可聚焦集合一致;标题/徽标/空态不可聚焦)。
 * 滑条 role 用 status(SemanticRole 无 slider);名称全角口径与 ComicReader.vue 一致。
 */
export function comicShellNodes(input: ComicShellNodesInput): SemanticNode[] {
  const { layout, quality, focusId } = input
  const nodes: SemanticNode[] = [
    { id: 'comic-back', role: 'button', name: '返回', bounds: layout.back },
  ]
  if (layout.title) nodes.push({ id: 'comic-title', role: 'heading', name: layout.title.text, bounds: layout.title })
  if (layout.badge) nodes.push({ id: 'comic-badge', role: 'status', name: input.local ? '本地' : '在线', bounds: layout.badge })
  nodes.push({
    id: 'comic-quality-toggle',
    role: 'button',
    name: '画质',
    bounds: layout.qualityToggle,
    states: { expanded: layout.panel !== null },
  })
  if (layout.panel) {
    const p = layout.panel
    nodes.push(
      { id: 'comic-brightness-slider', role: 'status', name: p.brightness.label, bounds: p.brightness },
      { id: 'comic-contrast-slider', role: 'status', name: p.contrast.label, bounds: p.contrast },
      { id: 'comic-grayscale-toggle', role: 'button', name: '灰度', bounds: p.grayscale, states: { checked: quality.grayscale } },
      { id: 'comic-ink-toggle', role: 'button', name: '墨水屏', bounds: p.ink, states: { checked: quality.inkMode } },
      { id: 'comic-quality-reset', role: 'button', name: '复位', bounds: p.reset },
    )
  }
  if (layout.errorBar) {
    const bar = layout.errorBar
    nodes.push(
      { id: 'comic-error', role: 'alert', name: bar.text, bounds: { x: bar.x, y: bar.y, width: bar.width, height: bar.height } },
      { id: 'comic-retry', role: 'button', name: '重试', bounds: bar.retry },
    )
  }
  for (const pr of layout.pageRetries) {
    nodes.push({
      id: `comic-page-retry-${pr.index}`,
      role: 'button',
      name: `第 ${pr.index + 1} 页加载失败，点重试`,
      bounds: pr.rect,
    })
  }
  if (layout.empty) nodes.push({ id: 'comic-empty', role: 'status', name: layout.empty.text, bounds: layout.empty })
  if (focusId) {
    const target = nodes.find((n) => n.id === focusId)
    if (target) target.states = { ...(target.states ?? {}), focused: true }
  }
  return nodes
}

// ---------------------------------------------------------------- ComicShell 类

/** 壳层回调(全部异常由调用方 gpu-comic-reader 的 fire 隔离;壳层内不再包)。 */
export interface ComicShellOptions {
  /** 语义注册表(gpu-comic-reader 持有,与 SemanticDomLayer 共享)。 */
  registry: SemanticRegistry
  /** 顶条标题(空串不出标题)。 */
  title?: string
  /** 本地文件标记(徽标)。 */
  local?: boolean
  /** 顶条返回。 */
  onBack?: () => void
  /** 画质变化(收到的是原始 patch,非归一合并值)。 */
  onQuality?: (patch: Partial<ComicQuality>) => void
}

/** 壳层对外状态 = 场景状态 + 面板/焦点。 */
export interface ComicShellStateView {
  qualityOpen: boolean
  focus: string | null
}

const ARROW_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'])
const ACTIVATE_KEYS = new Set(['Enter', ' ', 'Spacebar'])

/**
 * 漫画壳层:包裹 ComicScene 的 RenderScene。场景负责画面,壳层负责控件与输入路由;
 * 未命中控件的指针/滚轮/键盘输入原样透传场景(t213a 手势全链路不受影响)。
 */
export class ComicShell implements RenderScene {
  readonly id = 'comic-shell'
  private readonly scene: ComicScene
  private readonly opts: ComicShellOptions
  private fonts: FontManager | null = null
  private uiText: UiTextRenderer | null = null
  private env: SceneEnv | null = null
  private layout: ComicShellLayout | null = null
  private qualityOpen = false
  private focusId: string | null = null
  private drag: { id: string; pointerId: number } | null = null
  private lastNodeSig = ''
  // ---- #t216c 状态条/提示(共享组件;画质面板打开时模态隐藏)----
  private statusRows: ReaderStatusRow[] = []
  private readonly statusStack = new ReaderStatusStack({ onChange: () => this.env?.requestFrame() })

  constructor(scene: ComicScene, opts: ComicShellOptions) {
    this.scene = scene
    this.opts = opts
  }

  // ---- 生命周期 ----

  async mount(env: SceneEnv): Promise<void> {
    this.env = env
    await this.scene.mount?.(env)
    this.fonts = new FontManager()
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    this.layout = this.computeLayout(env.width, env.height)
    this.relayoutStatus()
    this.syncRegistry()
    env.requestFrame()
  }

  unmount(): void {
    this.uiText = null
    this.fonts = null
    this.env = null
    this.layout = null
    this.drag = null
    this.lastNodeSig = ''
    this.statusStack.dispose()
    this.statusRows = []
    try {
      this.scene.unmount?.()
    } catch {
      /* 场景卸载幂等 */
    }
    this.opts.registry.reset()
  }

  draw(env: SceneEnv, dtMs: number): void {
    this.env = env
    this.scene.draw(env, dtMs)
    const layout = this.computeLayout(env.width, env.height)
    this.layout = layout
    this.drawOverlay(env, layout)
    // #t216c 状态条:画在画面/顶条之上(顶条之下区域);画质面板打开(模态)时隐藏。
    this.relayoutStatus()
    if (this.statusRows.length > 0 && this.uiText) {
      drawReaderStatusRows(env, this.statusRows, this.uiText)
    }
    this.syncRegistry()
  }

  isAnimating(): boolean {
    return this.scene.isAnimating?.() ?? false
  }

  // ---- 对外 API(冒烟页/挂载控制器用)----

  /** 当前语义节点(与 registry 同步;未挂载回 [])。 */
  nodes(): SemanticNode[] {
    if (!this.env) return []
    const layout = this.computeLayout(this.env.width, this.env.height)
    return [...this.buildNodes(layout), ...readerStatusNodes(this.statusRows, this.focusId)]
  }

  /** 当前焦点序(可聚焦控件 id 列表;未挂载回 [])。 */
  focusOrder(): string[] {
    if (!this.env) return []
    return [...comicShellFocusOrder(this.computeLayout(this.env.width, this.env.height)), ...readerStatusFocusIds(this.statusRows)]
  }

  // ---- #t216c 状态条 API(控制器/App 接线;句柄 setStatus/showToast 委托到这里)----

  /** 常驻状态(null = 清空;多条同显用 setStatuses)。 */
  setStatus(status: ReaderStatusSpec | null): void {
    this.statusStack.setStatus(status)
    this.relayoutStatus()
    this.env?.requestFrame()
  }

  /** 常驻状态整批替换(章节错误/媒体回退/低对比可同显;顺序即布局顺序)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void {
    this.statusStack.setStatuses(specs)
    this.relayoutStatus()
    this.env?.requestFrame()
  }

  /** 瞬时提示 toast(autoDismissMs 到期自动消失;新 toast 替换旧 toast)。 */
  showToast(status: ReaderStatusSpec): void {
    this.statusStack.showToast(status)
    this.relayoutStatus()
    this.env?.requestFrame()
  }

  /** 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null } {
    return this.statusStack.view()
  }

  /** 状态行布局重算(顶条之下;画质面板打开时模态隐藏 = 空行)。 */
  private relayoutStatus(): void {
    if (!this.env || !this.layout || this.qualityOpen) {
      this.statusRows = []
      return
    }
    const topInset = this.layout.topbar.height + 8
    const measure = makeReaderStatusMeasure(this.uiText ? (s: string) => this.uiText!.measure(s, STATUS_FONT) : null)
    this.statusRows = readerStatusRows(
      this.env.width,
      this.env.height,
      { top: topInset, bottom: 0, left: 0, right: 0 },
      this.statusStack.specs(),
      measure,
    )
  }

  /** 激活动作按钮(行号 → spec.action.onActivate;禁用/忙碌不响应;异常隔离)。 */
  private activateStatusAction(rowIndex: number): void {
    const row = this.statusRows[rowIndex]
    const action = row?.spec.action
    if (!row?.action || !action || action.disabled === true || action.busy === true) return
    try {
      action.onActivate?.()
    } catch {
      /* 外部回调异常不影响壳层 */
    }
  }

  /** 场景状态 + 面板/焦点(壳层观测口径)。 */
  statePublic(): ComicScene['statePublic'] extends () => infer S ? S & ComicShellStateView : never {
    return { ...this.scene.statePublic(), qualityOpen: this.qualityOpen, focus: this.focusId }
  }

  get qualityPanelOpen(): boolean {
    return this.qualityOpen
  }

  get focus(): string | null {
    return this.focusId
  }

  /** 画质合并设置(归一口径在场景;原始 patch 转发 onQuality)。 */
  setQuality(patch: Partial<ComicQuality>): void {
    const merged = normalizeComicQuality({ ...this.currentQuality(), ...patch })
    this.scene.setQuality(merged)
    if (this.opts.onQuality) {
      try {
        this.opts.onQuality(patch)
      } catch {
        /* 外部回调异常不影响壳层 */
      }
    }
    this.requestFrame()
  }

  /** 开/关画质面板(缺省取反)。 */
  toggleQualityPanel(open?: boolean): void {
    this.qualityOpen = open ?? !this.qualityOpen
    // #t216c 画质面板模态:开/关即时重算状态条可见性(节点/命中不等下一帧)。
    this.relayoutStatus()
    this.requestFrame()
  }

  scrollToPage(page: number): void {
    this.scene.scrollToPage(page)
  }

  retryPage(index: number): void {
    this.scene.retryPage(index)
  }

  retryAllBroken(): void {
    this.scene.retryAllBroken()
  }

  // ---- 输入路由 ----

  onInput(ev: RenderInputEvent): void {
    if (ev.type === 'keydown') {
      this.handleKey(ev)
      return
    }
    const layout = this.layout
    if (!layout) {
      this.scene.onInput?.(ev)
      return
    }
    if (this.qualityOpen) {
      const hit = comicShellHit(layout, ev.x, ev.y)
      if (hit === 'comic-quality-backdrop') {
        if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
          this.qualityOpen = false
          this.requestFrame()
        }
        return // 面板打开期间:除面板控件外一律吞掉(模态)
      }
      if (hit !== null) {
        this.handleHit(hit, ev, layout)
        return
      }
      return
    }
    const hit0 = this.qualityOpen ? null : readerStatusHit(this.statusRows, ev.x, ev.y)
    if (hit0) {
      // #t216c 状态条命中(画质面板打开时不可达):动作 → 立即激活并聚焦;条背景 → 吞掉。
      if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
        if (hit0.part === 'action') {
          this.focusId = readerStatusNodeIds(hit0.rowIndex).action
          this.activateStatusAction(hit0.rowIndex)
        }
        this.requestFrame()
      }
      return
    }
    const hit = comicShellHit(layout, ev.x, ev.y)
    if (hit !== null) {
      this.handleHit(hit, ev, layout)
      return
    }
    this.scene.onInput?.(ev)
  }

  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type !== 'keydown') return false
    if (ev.key === 'Tab' || ev.key === 'Escape') return true
    const order = this.layout ? comicShellFocusOrder(this.layout) : []
    if (this.focusId !== null && order.includes(this.focusId)) {
      if (ARROW_KEYS.has(ev.key)) return true
      if (ACTIVATE_KEYS.has(ev.key)) return true
    }
    return false
  }

  // ---- 内部:键盘 ----

  private handleKey(ev: Extract<RenderInputEvent, { type: 'keydown' }>): void {
    const key = ev.key
    const layout = this.layout
    const order = layout
      ? [...comicShellFocusOrder(layout), ...readerStatusFocusIds(this.statusRows)]
      : []
    if (key === 'Escape') {
      if (comicShellEscape(this.qualityOpen) === 'close-panel') {
        this.qualityOpen = false
      } else if (this.opts.onBack) {
        try {
          this.opts.onBack()
        } catch {
          /* 外部回调异常不影响壳层 */
        }
      }
      this.requestFrame()
      return
    }
    if (key === 'Tab') {
      // 真实键盘 Shift+Tab 的 key 仍是 'Tab'(shiftKey 单独携带),这里换算成导航键名。
      const navKey = ev.shiftKey ? 'Shift+Tab' : 'Tab'
      this.focusId = comicShellNextFocus(this.focusId, navKey, order)
      this.requestFrame()
      return
    }
    if (ARROW_KEYS.has(key)) {
      // 焦点在滑条:左右键步进调值;其余情况在控件间移焦。
      if (
        (this.focusId === 'comic-brightness-slider' || this.focusId === 'comic-contrast-slider') &&
        (key === 'ArrowRight' || key === 'ArrowLeft')
      ) {
        const q = this.currentQuality()
        const isBrightness = this.focusId === 'comic-brightness-slider'
        const cur = isBrightness ? q.brightness : q.contrast
        const delta = key === 'ArrowRight' ? SLIDER_STEP : -SLIDER_STEP
        this.setQuality(isBrightness ? { brightness: comicShellAdjustSlider(cur, delta) } : { contrast: comicShellAdjustSlider(cur, delta) })
        return
      }
      if (this.focusId !== null && order.includes(this.focusId)) {
        this.focusId = comicShellNextFocus(this.focusId, key, order)
        this.requestFrame()
        return
      }
      this.scene.onInput?.(ev)
      return
    }
    if (ACTIVATE_KEYS.has(key)) {
      if (this.focusId !== null && order.includes(this.focusId)) {
        this.activate(this.focusId)
        this.requestFrame()
        return
      }
    }
    this.scene.onInput?.(ev)
  }

  // ---- 内部:指针 ----

  private handleHit(id: string, ev: RenderInputEvent, layout: ComicShellLayout): void {
    const isDown = ev.type === 'pointerdown' || ev.type === 'touchstart'
    const pid = 'pointerId' in ev ? ev.pointerId : -1
    if (id === 'comic-brightness-slider' || id === 'comic-contrast-slider') {
      if (isDown) {
        this.focusId = id
        this.drag = { id, pointerId: pid }
        this.applySlider(layout, id, ev.x)
        this.requestFrame()
      } else if (ev.type === 'pointermove' || ev.type === 'touchmove') {
        if (this.drag && this.drag.id === id && this.drag.pointerId === pid) {
          this.applySlider(layout, id, ev.x)
          this.requestFrame()
        }
      } else if (ev.type === 'pointerup' || ev.type === 'touchend') {
        if (this.drag && this.drag.id === id) {
          this.drag = null
          this.requestFrame()
        }
      }
      return
    }
    if (!isDown) return
    this.focusId = id
    this.activate(id)
    this.requestFrame()
  }

  private applySlider(layout: ComicShellLayout, id: string, x: number): void {
    const panel = layout.panel
    if (!panel) return
    const row = id === 'comic-brightness-slider' ? panel.brightness : panel.contrast
    const frac = clamp((x - row.track.x) / Math.max(row.track.width, 1), 0, 1)
    const value = SLIDER_MIN + Math.round(frac * (SLIDER_MAX - SLIDER_MIN))
    if (id === 'comic-brightness-slider') this.setQuality({ brightness: value })
    else this.setQuality({ contrast: value })
  }

  private activate(id: string): void {
    // #t216c 状态条动作按钮(reader-status-action*):激活外部回调。
    const stRow = readerStatusActionRowId(id)
    if (stRow >= 0) {
      this.activateStatusAction(stRow)
      return
    }
    switch (id) {
      case 'comic-back':
        if (this.opts.onBack) {
          try {
            this.opts.onBack()
          } catch {
            /* 外部回调异常不影响壳层 */
          }
        }
        return
      case 'comic-quality-toggle':
        this.toggleQualityPanel()
        return
      case 'comic-grayscale-toggle':
        this.setQuality({ grayscale: !this.currentQuality().grayscale })
        return
      case 'comic-ink-toggle':
        this.setQuality({ inkMode: !this.currentQuality().inkMode })
        return
      case 'comic-quality-reset':
        this.setQuality({ brightness: 100, contrast: 100, grayscale: false, inkMode: false })
        return
      case 'comic-retry':
        this.scene.retryAllBroken()
        return
      default: {
        const prefix = 'comic-page-retry-'
        if (id.startsWith(prefix)) this.scene.retryPage(Number(id.slice(prefix.length)))
      }
    }
  }

  // ---- 内部:布局/节点/注册表 ----

  private currentQuality(): ComicQuality {
    return this.scene.statePublic().quality
  }

  private computeLayout(vw: number, vh: number): ComicShellLayout {
    const st = this.scene.statePublic()
    return comicShellLayout(vw, vh, {
      title: this.opts.title ?? '',
      local: this.opts.local ?? false,
      qualityOpen: this.qualityOpen,
      broken: st.broken,
      total: st.total,
      failed: st.failed,
      quality: st.quality,
      scrollTop: st.scrollTop,
      zoom: st.zoom,
      panX: st.panX,
      panY: st.panY,
      pages: scenePageRects(this.scene),
    })
  }

  private buildNodes(layout: ComicShellLayout): SemanticNode[] {
    return comicShellNodes({ layout, quality: this.currentQuality(), local: this.opts.local ?? false, focusId: this.focusId })
  }

  /** 语义集合仅在节点签名变化时写 registry(batch 合并为一次通知)。 */
  private syncRegistry(): void {
    if (!this.layout) return
    const nodes = this.buildNodes(this.layout)
    const sig = JSON.stringify(nodes)
    if (sig === this.lastNodeSig) return
    this.lastNodeSig = sig
    this.opts.registry.batch(() => {
      this.opts.registry.reset()
      for (const n of nodes) this.opts.registry.upsert(n)
    })
  }

  private requestFrame(): void {
    this.env?.requestFrame()
  }

  // ---- 内部:绘制 ----

  private drawOverlay(env: SceneEnv, layout: ComicShellLayout): void {
    const uiText = this.uiText
    if (!uiText) return
    const { vw, vh } = layout
    // ---- 顶条渐变(黑自上而下淡出,与场景旧标题渐变同风格)----
    const bandH = Math.ceil(TOPBAR_H / TOPBAR_BANDS)
    for (let i = 0; i < TOPBAR_BANDS; i++) {
      env.draw.rect(0, i * bandH, vw, bandH, [0, 0, 0, 255], 0.65 * (1 - i / TOPBAR_BANDS))
    }
    // ---- 返回钮 ----
    env.draw.roundRect(layout.back.x, layout.back.y, layout.back.width, layout.back.height, 10, BUTTON_BG, 0.1)
    this.drawTextCentered(env, uiText, '返回', layout.back.x + layout.back.width / 2, layout.back.y + 12, 14, TITLE_TEXT)
    // ---- 标题 ----
    if (layout.title) uiText.drawText(env, layout.title.text, layout.title.x, layout.title.y, 14, TITLE_TEXT)
    // ---- 本地/在线徽标 ----
    if (layout.badge) {
      env.draw.roundRect(layout.badge.x, layout.badge.y, layout.badge.width, layout.badge.height, 11, BUTTON_BG, 0.14)
      this.drawTextCentered(env, uiText, layout.badge.text, layout.badge.x + layout.badge.width / 2, layout.badge.y + 3, 12, SECONDARY_TEXT)
    }
    // ---- 画质钮 ----
    const t = layout.qualityToggle
    env.draw.roundRect(t.x, t.y, t.width, t.height, 10, BUTTON_BG, this.qualityOpen ? 0.22 : 0.1)
    this.drawTextCentered(env, uiText, '画质', t.x + t.width / 2, t.y + 12, 14, TITLE_TEXT)
    // ---- 失败页重试(页上按钮)----
    for (const pr of layout.pageRetries) {
      env.draw.roundRect(pr.rect.x, pr.rect.y, pr.rect.width, pr.rect.height, 8, PAGE_RETRY_BG, 0.92)
      this.drawTextCentered(
        env,
        uiText,
        `第 ${pr.index + 1} 页加载失败，点重试`,
        pr.rect.x + pr.rect.width / 2,
        pr.rect.y + 12,
        14,
        ERROR_TEXT,
      )
    }
    // ---- 错误条 ----
    if (layout.errorBar) {
      const bar = layout.errorBar
      env.draw.roundRect(bar.x, bar.y, bar.width, bar.height, 10, ERROR_BAR_BG, 0.96)
      uiText.drawText(env, bar.text, bar.x + 16, bar.y + 15, 13, ERROR_TEXT)
      env.draw.roundRect(bar.retry.x, bar.retry.y, bar.retry.width, bar.retry.height, 8, BUTTON_BG, 0.16)
      this.drawTextCentered(env, uiText, '重试', bar.retry.x + bar.retry.width / 2, bar.retry.y + 13, 13, ERROR_TEXT)
    }
    // ---- 空态 ----
    if (layout.empty) {
      this.drawTextCentered(env, uiText, layout.empty.text, vw / 2, layout.empty.y, 14, SECONDARY_TEXT)
    }
    // ---- 画质面板(最上层控件)----
    if (layout.panel) this.drawPanel(env, uiText, layout.panel, layout.vw, layout.vh)
    // ---- 焦点环 ----
    if (this.focusId) {
      const node = this.buildNodes(layout).find((n) => n.id === this.focusId)
      if (node?.bounds) this.drawFocusRing(env, node.bounds)
    }
    uiText.flushQuads(env)
  }

  private drawPanel(env: SceneEnv, uiText: UiTextRenderer, panel: ComicShellPanel, vw: number, vh: number): void {
    env.draw.rect(panel.backdrop.x, panel.backdrop.y, vw, vh, BACKDROP, 0.5)
    env.draw.roundRect(panel.x, panel.y, panel.width, panel.height, 12, PANEL_BG, 0.98)
    this.drawSliderRow(env, uiText, panel.brightness, this.currentQuality().brightness)
    this.drawSliderRow(env, uiText, panel.contrast, this.currentQuality().contrast)
    this.drawToggleRow(env, uiText, panel.grayscale, this.currentQuality().grayscale)
    this.drawToggleRow(env, uiText, panel.ink, this.currentQuality().inkMode)
    env.draw.roundRect(panel.reset.x, panel.reset.y, panel.reset.width, panel.reset.height, 10, BUTTON_BG, 0.12)
    this.drawTextCentered(env, uiText, '复位', panel.reset.x + panel.reset.width / 2, panel.reset.y + (panel.reset.height - 20) / 2, 14, TITLE_TEXT)
  }

  private drawSliderRow(env: SceneEnv, uiText: UiTextRenderer, row: ComicShellSliderRow, value: number): void {
    uiText.drawText(env, row.label, row.x, row.y + (row.height - 18) / 2, 13, TITLE_TEXT)
    env.draw.roundRect(row.track.x, row.track.y, row.track.width, row.track.height, 4, TRACK_BG, 0.18)
    const frac = clamp((value - SLIDER_MIN) / (SLIDER_MAX - SLIDER_MIN), 0, 1)
    const fillW = Math.max(row.track.height, frac * row.track.width)
    env.draw.roundRect(row.track.x, row.track.y, fillW, row.track.height, 4, ACCENT, 1)
    const knobX = row.track.x + frac * row.track.width
    env.draw.roundRect(knobX - 8, row.track.y + row.track.height / 2 - 8, 16, 16, 8, KNOB_COLOR, 1)
  }

  private drawToggleRow(env: SceneEnv, uiText: UiTextRenderer, row: ComicShellToggleRow, checked: boolean): void {
    uiText.drawText(env, row.label, row.x, row.y + (row.height - 18) / 2, 13, TITLE_TEXT)
    const swX = row.x + row.width - 44
    const swY = row.y + (row.height - 24) / 2
    env.draw.roundRect(swX, swY, 44, 24, 12, checked ? ACCENT : BUTTON_BG, checked ? 1 : 0.22)
    const knobX = checked ? swX + 44 - 13 : swX + 13
    env.draw.roundRect(knobX - 9, swY + 3, 18, 18, 9, KNOB_COLOR, 1)
  }

  private drawTextCentered(env: SceneEnv, uiText: UiTextRenderer, text: string, cx: number, yTop: number, fontSize: number, color: string): void {
    const w = uiText.measure(text, fontSize)
    uiText.drawText(env, text, cx - w / 2, yTop, fontSize, color)
  }

  private drawFocusRing(env: SceneEnv, rect: ComicShellRect): void {
    const p = 3
    const t = 2
    env.draw.rect(rect.x - p, rect.y - p, rect.width + p * 2, t, FOCUS_RING, 1)
    env.draw.rect(rect.x - p, rect.y + rect.height + p - t, rect.width + p * 2, t, FOCUS_RING, 1)
    env.draw.rect(rect.x - p, rect.y - p, t, rect.height + p * 2, FOCUS_RING, 1)
    env.draw.rect(rect.x + rect.width + p - t, rect.y - p, t, rect.height + p * 2, FOCUS_RING, 1)
  }
}
