/**
 * GPU 应用壳与首页场景(卡 t205a,规格 #194)。
 *
 * 纯 TS:不 import Vue/React;可见文字/图形全部由共享 WebGL2 渲染层绘制
 * (createRenderer/Primitives/UiTextRenderer/FontManager),DOM 只保留
 * SemanticDomLayer 的透明语义节点与原生输入。生产接入(App.vue 切换入口)
 * 由 t205b 负责,本文件不碰 App.vue。
 *
 * 结构:
 * - 纯函数(homeGreeting/homeReadPrompt/homeTodayLabel/homeShortDuration/
 *   homeUpdateLabel/computeGpuAppShellLayout)供单测与 t205b 复用;
 * - GpuAppShellScene:单场景即绘模式,顶栏/导航/首页/提示/弹窗全在 canvas;
 * - mountGpuAppShell:创建渲染器、挂载场景与语义层,返回句柄。
 */

import {
  createRenderer,
  FontManager,
  SemanticDomLayer,
  type RenderInputEvent,
  type RenderScene,
  type RendererState,
  type RendererStatus,
  type RGBA,
  type SceneEnv,
  type SharedRenderer,
} from '../render/index'
import { UiTextRenderer } from '../render/ui-text'
import { UI_THEMES, type UiRgb, type UiTokens } from '../render/ui-tokens'
import {
  SemanticRegistry,
  type SemanticNode,
  type SemanticRect,
  type SemanticRole,
  type SemanticStates,
} from '../render/ui-semantic'
import { coverCrop } from '../render/ui-image'

// ---------------------------------------------------------------------------
// 契约类型(卡 §2)
// ---------------------------------------------------------------------------

export type GpuAppView = 'home' | 'shelf' | 'explore' | 'rss' | 'profile' | 'search' | 'sources'
export type GpuHomePhase = 'loading' | 'ready' | 'empty' | 'error'
export type GpuHomeAction =
  | 'continue' | 'book' | 'stats' | 'all-books' | 'rss' | 'notes' | 'sources'
  | 'empty-sources' | 'retry'

export interface GpuHomeBook {
  id: string
  name: string
  coverUrl?: string
  /** 当前章索引(0 基,非总章数);继续卡显示「第 N+1 章」,更新副标无 chapterLabel 时回退「更新 N 章」(N=round)。 */
  chapterIndex?: number
  chapterLabel?: string
  timeLabel?: string
  percent?: number
  updateLabel?: string
}

export interface GpuHomeStats {
  today: string
  todayDelta: string
  streak: string
  streakFootnote: string
  total: string
  totalFootnote: string
}

export interface GpuHomeLinks {
  rssUnread: number
  notesCount: number
  sourcesCount: number
}

export interface GpuHomeView {
  phase: GpuHomePhase
  error?: string
  todayLabel: string
  greeting: string
  readPrompt: string
  continueBook: GpuHomeBook | null
  updates: GpuHomeBook[]
  shelfCount: number
  stats: GpuHomeStats | null
  links: GpuHomeLinks
}

export interface GpuAppShellOptions {
  home: GpuHomeView
  initialScrollOffset?: number
  onNavigate(view: GpuAppView): void
  onHomeAction(action: GpuHomeAction, bookId?: string): void
  onRefresh?(): void
  /** 顶栏版本胶囊文本(冒烟 fixture 用;缺省不画胶囊)。 */
  version?: string
}

export interface GpuAppDialog {
  id: string
  name: string
  body: string
  confirmLabel?: string
  cancelLabel?: string
  onConfirm?(): void
}

export interface GpuAppShellLayoutRect {
  x: number
  y: number
  width: number
  height: number
}

export interface GpuAppShellLayout {
  width: number
  height: number
  /** 'side'=桌面左栏(>900);'bottom'=移动底部栏(≤900)。 */
  navMode: 'side' | 'bottom'
  /** ≤720 紧凑档。 */
  compact: boolean
  topbarHeight: number
  bottomNavHeight: number
  sideNavWidth: number
  topbar: GpuAppShellLayoutRect
  nav: GpuAppShellLayoutRect
  /** 主页区(仅这里滚动)。 */
  main: GpuAppShellLayoutRect
  /** 首页内容区(居中,max-width 780)。 */
  homeContent: { left: number; width: number }
  /** 主区列:桌面 1.55fr/1fr;≤900 单列。 */
  homeColumns: { single: boolean; gap: number; leftWidth: number; rightWidth: number }
  hero: { titleFont: number; titleLineHeight: number; searchHeight: number; searchWidth: number }
  continueCover: { width: number; height: number }
  updates: { columns: number; gap: number; stretch: boolean }
  statsLayout: 'stack' | 'row3'
  /** 交互命中最小边长(≥44 口径)。 */
  hitMin: number
  /** 内容高 → 可滚动范围(≥0)。 */
  maxScrollFor(contentHeight: number): number
}

export interface GpuAppShellStateView {
  route: GpuAppView
  home: GpuHomeView
  phase: GpuHomePhase
  focusId: string | null
  focusRing: { id: string; x: number; y: number; width: number; height: number } | null
  scrollOffset: number
  maxScroll: number
  layout: GpuAppShellLayout
  dialog: { open: boolean; id: string | null }
  toast: { visible: boolean; text: string | null }
  status: { text: string; alert: boolean }
  rendererState: RendererState | null
  webgl2: boolean
  rendererStatus: RendererStatus
  error: string | null
  rootExists: boolean
  version: string
  navMode: 'side' | 'bottom'
  homeGeom: GpuHomeGeomView | null
}

/** 统计卡文本适配诊断(t205a-fix 阻断 3):自适应字号 + 是否仍截断。 */
export interface GpuHomeStatFit {
  label: number
  value: number
  note: number
  truncated: boolean
}

/** 统计卡几何视图项:SemanticRect + id + fit 诊断。 */
export interface GpuHomeGeomStatView extends SemanticRect {
  id: string
  fit: GpuHomeStatFit | null
}

/** 视口坐标几何(scrollOffset 已减),供 E2E 滚动回归断言(t205a 修订 1)。 */
export interface GpuHomeGeomView {
  updateCovers: SemanticRect[]
  stats: GpuHomeGeomStatView[]
  links: SemanticRect[]
  continueCover: SemanticRect | null
}

export interface GpuAppShellHandle {
  readonly root: HTMLElement
  statePublic(): GpuAppShellStateView
  /** 数据/阶段变化后重绘;保留滚动位置(内容变短时 clamp)。 */
  updateHome(view: GpuHomeView): void
  setStatus(text: string, alert?: boolean): void
  /** 底部居中提示,约 1600ms 自动消失。 */
  showToast(text: string): void
  openDialog(spec: GpuAppDialog): void
  closeDialog(): void
  scrollOffset(): number
  /** 设置滚动偏移(clamp 到 [0,maxScroll])。 */
  scrollTo(offset: number): void
  flush(): Promise<void>
  /** 幂等。 */
  destroy(): void
}

// ---------------------------------------------------------------------------
// 纯函数(旧 App 口径,对照 App.vue 的 greeting/readPrompt/todayLabel/
// shortDuration/shelfUpdateLabel;单测断言具体数值)
// ---------------------------------------------------------------------------

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const

/** 旧 App:hour<6 夜深了;<11 早上好;<14 中午好;<18 下午好;else 晚上好。 */
export function homeGreeting(date: Date): string {
  const hour = date.getHours()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

/** 旧 App:18–2 点『今晚读点什么』,其余『今天读点什么』。 */
export function homeReadPrompt(date: Date): string {
  const hour = date.getHours()
  return hour >= 18 || hour < 2 ? '今晚读点什么' : '今天读点什么'
}

/** 旧 App:`M 月 D 日 · 周X`。 */
export function homeTodayLabel(date: Date): string {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 · 周${WEEKDAYS[date.getDay()]}`
}

/**
 * 旧 App shortDuration:<=0『0 分』;<1h 取整且至少 1『N 分』;
 * <10h 一位小数『N.N 时』;否则『N 时』。
 */
export function homeShortDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分'
  if (ms < 3_600_000) return `${Math.max(1, Math.round(ms / 60_000))} 分`
  const hours = ms / 3_600_000
  if (hours < 10) return `${hours.toFixed(1)} 时`
  return `${Math.round(hours)} 时`
}

/**
 * 更新卡副标:优先『更新 最新章节名』(chapterLabel),否则回退当前章索引 chapterIndex
 * (0 基,近似显示『更新 N 章』N=round;非总章数),否则空串(渲染层再兜底宿主 updateLabel)。
 */
export function homeUpdateLabel(book: GpuHomeBook): string {
  const latest = (book.chapterLabel ?? '').trim()
  if (latest) return `更新 ${latest}`
  if (typeof book.chapterIndex === 'number' && Number.isFinite(book.chapterIndex) && book.chapterIndex > 0) {
    return `更新 ${Math.round(book.chapterIndex)} 章`
  }
  return ''
}

// ---------------------------------------------------------------------------
// 布局纯函数(卡 §3 断点;单测断言具体数值)
// ---------------------------------------------------------------------------

const TOPBAR_HEIGHT = 55
const BOTTOM_NAV_HEIGHT = 60
const SIDE_NAV_WIDTH = 208
const HOME_MAX_WIDTH = 780
const HIT_MIN = 44

export function computeGpuAppShellLayout(width: number, height: number): GpuAppShellLayout {
  const w = Math.max(0, Math.floor(width))
  const h = Math.max(0, Math.floor(height))
  const navMode: 'side' | 'bottom' = w > 900 ? 'side' : 'bottom'
  const compact = w <= 720
  const topbar: GpuAppShellLayoutRect = { x: 0, y: 0, width: w, height: TOPBAR_HEIGHT }
  const nav: GpuAppShellLayoutRect =
    navMode === 'side'
      ? { x: 0, y: TOPBAR_HEIGHT, width: SIDE_NAV_WIDTH, height: Math.max(0, h - TOPBAR_HEIGHT) }
      : { x: 0, y: Math.max(0, h - BOTTOM_NAV_HEIGHT), width: w, height: BOTTOM_NAV_HEIGHT }
  const main: GpuAppShellLayoutRect =
    navMode === 'side'
      ? {
          x: SIDE_NAV_WIDTH,
          y: TOPBAR_HEIGHT,
          width: Math.max(0, w - SIDE_NAV_WIDTH),
          height: Math.max(0, h - TOPBAR_HEIGHT),
        }
      : {
          x: 0,
          y: TOPBAR_HEIGHT,
          width: w,
          height: Math.max(0, h - TOPBAR_HEIGHT - BOTTOM_NAV_HEIGHT),
        }
  const pad = navMode === 'side' ? 28 : compact ? 14 : 18
  const avail = Math.max(0, main.width - pad * 2)
  const contentWidth = Math.min(HOME_MAX_WIDTH, avail)
  const contentLeft = main.x + Math.max(0, (main.width - contentWidth) / 2)
  const single = navMode !== 'side'
  const gap = single ? 18 : 30
  const colsTotal = Math.max(0, contentWidth - (single ? 0 : gap))
  const leftWidth = single ? contentWidth : Math.round((colsTotal * 1.55) / 2.55)
  const rightWidth = single ? contentWidth : colsTotal - leftWidth
  const titleFont = compact ? 30 : 40
  const searchHeight = compact ? 42 : 46
  const continueCover = compact
    ? { width: 54, height: 76 }
    : navMode === 'side'
      ? { width: 84, height: 116 }
      : { width: 62, height: 86 }
  return {
    width: w,
    height: h,
    navMode,
    compact,
    topbarHeight: TOPBAR_HEIGHT,
    bottomNavHeight: BOTTOM_NAV_HEIGHT,
    sideNavWidth: SIDE_NAV_WIDTH,
    topbar,
    nav,
    main,
    homeContent: { left: contentLeft, width: contentWidth },
    homeColumns: { single, gap, leftWidth, rightWidth },
    hero: {
      titleFont,
      titleLineHeight: Math.round(titleFont * 1.16),
      searchHeight,
      searchWidth: Math.min(560, contentWidth),
    },
    continueCover,
    updates: compact
      ? { columns: 3, gap: 8, stretch: true }
      : { columns: 3, gap: 14, stretch: false },
    statsLayout: single ? 'row3' : 'stack',
    hitMin: HIT_MIN,
    maxScrollFor(contentHeight: number): number {
      if (!Number.isFinite(contentHeight)) return 0
      return Math.max(0, Math.round(contentHeight - main.height))
    },
  }
}

function sameLayout(a: GpuAppShellLayout, b: GpuAppShellLayout | null): boolean {
  if (!b) return false
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.navMode === b.navMode &&
    a.topbar.width === b.topbar.width &&
    a.topbar.height === b.topbar.height &&
    a.nav.x === b.nav.x &&
    a.nav.y === b.nav.y &&
    a.nav.width === b.nav.width &&
    a.nav.height === b.nav.height &&
    a.main.x === b.main.x &&
    a.main.y === b.main.y &&
    a.main.width === b.main.width &&
    a.main.height === b.main.height
  )
}

// ---------------------------------------------------------------------------
// 颜色/小工具
// ---------------------------------------------------------------------------

const THEME: UiTokens = UI_THEMES.light

function css(rgb: UiRgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}

function rgba(rgb: UiRgb, a = 255): RGBA {
  return [rgb[0], rgb[1], rgb[2], a]
}

const C = {
  paper: css(THEME.paper),
  paper2: css(THEME.paper2),
  ink: css(THEME.ink),
  ink2: css(THEME.ink2),
  ink3: css(THEME.ink3),
  line: css(THEME.line),
  accent: css(THEME.accent),
  accentSoft: css(THEME.accentSoft),
  danger: css(THEME.danger),
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function hashString(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return h
}

/** 旧 App coverStyle:hsl(hue 24% 44%) 稳定首字封面色。 */
function hslToRgb(h: number, s: number, l: number): UiRgb {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  let r = 0
  let g = 0
  let b = 0
  if (hp < 1) [r, g, b] = [c, x, 0]
  else if (hp < 2) [r, g, b] = [x, c, 0]
  else if (hp < 3) [r, g, b] = [0, c, x]
  else if (hp < 4) [r, g, b] = [0, x, c]
  else if (hp < 5) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const m = l - c / 2
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

/** 导出:E2E 回归用,取封面回退首字底色的确定性 RGB。 */
export function coverTone(name: string): UiRgb {
  return hslToRgb(hashString(name || '?') % 360, 0.24, 0.44)
}

/** 文本装得下判据:与 drawText 截断口径一致(超宽即截断加『…』)——measure ≤ maxWidth - measure('…') 才算完整显示。 */
export function textFits(measure: (t: string, s: number) => number, text: string, fontSize: number, maxWidth: number): boolean {
  if (maxWidth <= 0) return true
  return measure(text, fontSize) <= maxWidth - measure('…', fontSize)
}

/** 超宽自适应缩排:从 baseSize 以 0.5 步进缩小到 textFits 为止,触底 minSize(仍装不下则返回 minSize)。 */
export function fitFontSize(
  measure: (t: string, s: number) => number,
  text: string,
  baseSize: number,
  maxWidth: number,
  minSize = 8.5,
): number {
  let fs = baseSize
  while (fs > minSize && !textFits(measure, text, fs, maxWidth)) fs -= 0.5
  return fs
}

/** 品牌标题布局参数:drawTopbar 的 drawSpaced 与 computeGpuTopbar 的测量共用(视觉/rect 一致,t205a-fix2)。 */
const BRAND_TITLE_TEXT = '首页'
const BRAND_TITLE_X = 60
const BRAND_TITLE_FONT = 20
const BRAND_TITLE_SPACING = BRAND_TITLE_FONT * 0.16

/** 顶栏控件布局视图(单测 seam):rebuildGeometry 与 drawTopbar 共用同一套 rect(t205a-fix2)。 */
export interface GpuTopbarLayout {
  brand: SemanticRect
  search: SemanticRect
  status: SemanticRect
  refresh: SemanticRect
  /** 版本胶囊;null = 空间不足让位(不绘制)。 */
  version: SemanticRect | null
  /** 品牌标题安全区右缘(标题视觉终点 + 12 内边距),drawSpaced 逐字符推进口径。 */
  brandEnd: number
}

/**
 * 顶栏布局纯函数(t205a-fix2 单测 seam):右侧自右向左 刷新 44 → 版本胶囊 → 状态(≤240) → 搜索 44,
 * 左侧为品牌保留 brandEnd + gap 安全区;标题终点用 measure 结果计算,不硬编码。
 * t205a-fix2 修复:搜索固定 44×44 在品牌安全区右侧;版本胶囊放不下即让位(隐藏),
 * 状态右对齐、宽 = 剩余空间(≤240)可压到 0 —— 任何宽度下顶栏控件两两不重叠、不出视口。
 */
export function computeGpuTopbar(opts: {
  width: number
  version: string | null
  measure: (t: string, s: number) => number
}): GpuTopbarLayout {
  const refresh: SemanticRect = { x: opts.width - 16 - 44, y: (TOPBAR_HEIGHT - 44) / 2, width: 44, height: 44 }
  // 品牌标题终点按 drawSpaced 逐字符推进口径算(与绘制一致),+12 内边距 = 安全区右缘。
  let brandEndX = BRAND_TITLE_X
  for (const ch of Array.from(BRAND_TITLE_TEXT)) {
    brandEndX += opts.measure(ch, BRAND_TITLE_FONT) + BRAND_TITLE_SPACING
  }
  const brandEnd = brandEndX + 12
  // 品牌命中区:不缩小旧 130 宽(命中余量),标题实测更宽时随宽。
  const brand: SemanticRect = { x: 12, y: 6, width: Math.max(130, Math.ceil(brandEnd) + 8 - 12), height: 44 }
  const searchMinX = brand.x + brand.width + 8
  const versionW = opts.version ? Math.ceil(opts.measure(opts.version, 10)) + 14 : 0
  // 版本胶囊:放得下(不挤掉搜索 44+gap)才显示,否则让位(隐藏)。
  let version: SemanticRect | null = null
  if (opts.version && refresh.x - 10 - 10 - versionW >= searchMinX + 44 + 10) {
    version = { x: refresh.x - 10 - versionW, y: (TOPBAR_HEIGHT - 18) / 2, width: versionW, height: 18 }
  }
  const statusRight = version ? version.x - 10 : refresh.x - 10
  // 状态:右对齐,宽 = 可用空间(≤240),可压到 0 让位;搜索固定 44×44 在状态左侧、品牌右侧。
  const statusAvail = statusRight - 10 - (searchMinX + 44 + 10)
  const statusW = statusAvail > 0 ? clamp(statusAvail, 0, 240) : 0
  const status: SemanticRect = { x: statusRight - statusW, y: (TOPBAR_HEIGHT - 16) / 2, width: statusW, height: 16 }
  const search: SemanticRect = { x: Math.max(searchMinX, statusRight - statusW - 10 - 44), y: (TOPBAR_HEIGHT - 44) / 2, width: 44, height: 44 }
  return { brand, search, status, refresh, version, brandEnd }
}

/** 命中测试单控件结构约束(GpuAppShell.Control 结构满足)。 */
export interface HitControl {
  id: string
  region: 'home' | 'topbar' | 'nav' | 'dialog'
  rect: SemanticRect
  focusable?: boolean
}

/**
 * 命中测试纯函数(单测 seam):弹窗最上 → 固定区(顶栏/底栏,后声明在上)→ home 区。
 * home 控件受 main 视口矩形裁剪(命中点须落在 main 内,cy=rect.y-scrollOffset),main=null 永不命中;
 * home 区内后声明者在上,命中随 scrollOffset 平移。固定区恒优先于 home(绘制/命中层级:顶栏/底栏在最上)。
 */
export function hitTestControls<T extends HitControl>(
  controls: T[],
  main: SemanticRect | null,
  scrollOffset: number,
  x: number,
  y: number,
): T | null {
  const hitIn = (c: T, cy: number): boolean =>
    x >= c.rect.x && x <= c.rect.x + c.rect.width && y >= cy && y <= cy + c.rect.height
  // 弹窗最上。
  const dialogs = controls.filter((c) => c.region === 'dialog')
  for (let i = dialogs.length - 1; i >= 0; i--) if (hitIn(dialogs[i], dialogs[i].rect.y)) return dialogs[i]
  // 固定区(顶栏/底栏):恒在最上、不受 main 裁剪;后声明在上 → 逆序。
  const fixed = controls.filter((c) => c.region === 'topbar' || c.region === 'nav')
  for (let i = fixed.length - 1; i >= 0; i--) if (hitIn(fixed[i], fixed[i].rect.y)) return fixed[i]
  // home 区:受 main 视口矩形裁剪,main 缺失或命中点在 main 外永不命中;后声明在上 → 逆序。
  if (!main) return null
  if (x < main.x || x > main.x + main.width || y < main.y || y > main.y + main.height) return null
  const home = controls.filter((c) => c.region === 'home')
  for (let i = home.length - 1; i >= 0; i--) {
    const c = home[i]
    if (hitIn(c, c.rect.y - scrollOffset)) return c
  }
  return null
}

function firstGrapheme(name: string): string {
  return Array.from(name || '书')[0] ?? '书'
}

/** 垂直居中 yTop(字号按 1.2 行高估)。 */
function centerY(boxY: number, boxH: number, fontSize: number): number {
  return boxY + (boxH - fontSize * 1.2) / 2
}

function wrapText(text: string, maxWidth: number, fontSize: number, measure: (t: string, s: number) => number): string[] {
  const lines: string[] = []
  let cur = ''
  for (const ch of Array.from(text)) {
    if (ch === '\n') {
      lines.push(cur)
      cur = ''
      continue
    }
    if (cur && measure(cur + ch, fontSize) > maxWidth) {
      lines.push(cur)
      cur = ch
    } else {
      cur += ch
    }
  }
  if (cur) lines.push(cur)
  return lines.length > 0 ? lines : ['']
}

function arc(env: SceneEnv, cx: number, cy: number, r: number, a0: number, a1: number, width: number, color: UiRgb): void {
  const d = env.draw
  const steps = Math.max(8, Math.ceil((Math.abs(a1 - a0) / (Math.PI * 2)) * 24))
  let px = cx + r * Math.cos(a0)
  let py = cy + r * Math.sin(a0)
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps
    const nx = cx + r * Math.cos(a)
    const ny = cy + r * Math.sin(a)
    d.line(px, py, nx, ny, width, rgba(color), 1)
    px = nx
    py = ny
  }
}

type IconKind = 'search' | 'refresh' | 'home' | 'book' | 'compass' | 'rss' | 'person'

// ---------------------------------------------------------------------------
// 场景
// ---------------------------------------------------------------------------

interface Control {
  id: string
  role: SemanticRole
  name: string
  focusable: boolean
  /** 视口坐标(scroll=0 时的内容坐标);home 区控件绘制/命中时减 scrollOffset。 */
  rect: SemanticRect
  /** 'home'=随主页区滚动;其余为固定区。 */
  region: 'home' | 'topbar' | 'nav' | 'dialog'
  action: (() => void) | null
  states?: SemanticStates
}

interface DesiredNode {
  role: SemanticRole
  name: string
  states: SemanticStates
  bounds?: SemanticRect
}

interface HomeGeom {
  contentHeight: number
  kicker?: SemanticRect
  title1?: SemanticRect
  title2?: SemanticRect
  search?: SemanticRect
  continueCard?: SemanticRect
  continueCover?: SemanticRect
  continueBtn?: SemanticRect
  updatesHeading?: SemanticRect
  allBooks?: SemanticRect
  updateCards: { card: SemanticRect; cover: SemanticRect; nameY: number; subY: number }[]
  stats: { id: string; label: string; value: string; note: string; rect: SemanticRect; fit: GpuHomeStatFit | null }[]
  links: { id: string; segments: { text: string; color: string }[]; rect: SemanticRect }[]
  /** loading/empty/error 状态区。 */
  stateCard?: SemanticRect
  stateTitleY?: number
  stateBodyY?: number
  stateBodyLines?: string[]
  stateAction?: SemanticRect
  skeleton?: SemanticRect[]
  loadingTextY?: number
}

const NAV_ITEMS: { id: string; view: GpuAppView; name: string; icon: IconKind }[] = [
  { id: 'nav-home', view: 'home', name: '首页', icon: 'home' },
  { id: 'nav-shelf', view: 'shelf', name: '书库', icon: 'book' },
  { id: 'nav-explore', view: 'explore', name: '发现', icon: 'compass' },
  { id: 'nav-rss', view: 'rss', name: '订阅', icon: 'rss' },
  { id: 'nav-profile', view: 'profile', name: '我的', icon: 'person' },
]

class GpuAppShellScene implements RenderScene {
  readonly id = 'gpu-app-shell'
  readonly registry = new SemanticRegistry()
  private options: GpuAppShellOptions
  private home: GpuHomeView
  private version: string
  private layout: GpuAppShellLayout | null = null
  private geom: HomeGeom | null = null
  private topbarGeom: GpuTopbarLayout | null = null
  private geomDirty = true
  private env: SceneEnv | null = null
  private fonts: FontManager | null = null
  private text: UiTextRenderer | null = null
  private controls: Control[] = []
  private focusId: string | null = null
  private pressedId: string | null = null
  private pressStart: { x: number; y: number } | null = null
  private pressLast: { x: number; y: number } | null = null
  private pressMoved = false
  private pressScrollable = false
  private shiftHeld = false
  private scrollOffset = 0
  private maxScroll = 0
  private status: { text: string; alert: boolean } = { text: '', alert: false }
  private toast: { text: string } | null = null
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  private dialog: GpuAppDialog | null = null
  private prevFocusId: string | null = null
  private destroyed = false
  private semanticSnapshot = new Map<string, DesiredNode>()

  constructor(options: GpuAppShellOptions) {
    this.options = options
    this.home = options.home
    this.version = options.version ?? ''
    this.scrollOffset = clamp(options.initialScrollOffset ?? 0, 0, Number.MAX_SAFE_INTEGER)
  }

  // -- 对外状态(句柄用) ------------------------------------------------------

  getHome(): GpuHomeView {
    return this.home
  }

  getStatus(): { text: string; alert: boolean } {
    return this.status
  }

  getToast(): { text: string } | null {
    return this.toast
  }

  getDialog(): GpuAppDialog | null {
    return this.dialog
  }

  getScrollOffset(): number {
    return this.scrollOffset
  }

  setScrollOffset(offset: number): void {
    this.scrollOffset = clamp(offset, 0, this.maxScroll)
    this.requestFrame()
  }

  getMaxScroll(): number {
    return this.maxScroll
  }

  /** 视口坐标几何(已减 scrollOffset);供 E2E 滚动回归断言(t205a 修订 1)。 */
  getHomeGeom(): GpuHomeGeomView | null {
    const g = this.geom
    if (!g) return null
    const off = this.scrollOffset
    return {
      updateCovers: g.updateCards.map((s) => ({ ...s.cover, y: s.cover.y - off })),
      stats: g.stats.map((s) => ({ ...s.rect, y: s.rect.y - off, id: s.id, fit: s.fit })),
      links: g.links.map((l) => ({ ...l.rect, y: l.rect.y - off })),
      continueCover: g.continueCover ? { ...g.continueCover, y: g.continueCover.y - off } : null,
    }
  }

  getFocusId(): string | null {
    return this.focusId
  }

  getLayout(): GpuAppShellLayout | null {
    return this.layout
  }

  getFocusRing(): { id: string; x: number; y: number; width: number; height: number } | null {
    if (!this.focusId) return null
    const c = this.controls.find((x) => x.id === this.focusId)
    if (!c) return null
    const y = c.region === 'home' ? c.rect.y - this.scrollOffset : c.rect.y
    return { id: c.id, x: c.rect.x, y, width: c.rect.width, height: c.rect.height }
  }

  setHome(view: GpuHomeView): void {
    this.home = view
    this.geomDirty = true
    this.clampScroll()
    this.requestFrame()
  }

  setStatus(text: string, alert = false): void {
    this.status = { text, alert }
    this.geomDirty = true // 语义 role/name 随状态变,必须重建节点(像素绘制本就每帧读 status)
    this.requestFrame()
  }

  showToast(text: string): void {
    this.toast = { text }
    this.geomDirty = true // toast 节点出现
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null
      if (this.destroyed) return
      this.toast = null
      this.geomDirty = true // toast 节点消失
      this.requestFrame()
    }, 1600)
    this.requestFrame()
  }

  openDialog(spec: GpuAppDialog): void {
    if (!this.dialog) this.prevFocusId = this.focusId
    this.dialog = spec
    this.focusId = 'dialog-confirm'
    this.geomDirty = true // dialog/confirm/cancel 节点出现
    this.requestFrame()
  }

  closeDialog(): void {
    if (!this.dialog) return
    this.dialog = null
    this.focusId = this.prevFocusId
    this.prevFocusId = null
    this.geomDirty = true // dialog 节点消失、焦点回原控件
    this.requestFrame()
  }

  /** 动画判定:壳层无持续动画,静止即停帧(静态不重绘)。 */
  isAnimating(): boolean {
    return false
  }

  private requestFrame(): void {
    this.env?.requestFrame()
  }

  private ensureText(env: SceneEnv): void {
    if (!this.text) {
      this.fonts = new FontManager()
      this.text = new UiTextRenderer(this.fonts, env.cache)
    }
  }

  // -- 输入 ----------------------------------------------------------------

  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type !== 'keydown') return false
    switch (ev.key) {
      case 'Tab':
      case 'Enter':
      case ' ':
      case 'Escape':
      case 'ArrowUp':
      case 'ArrowDown':
      case 'PageUp':
      case 'PageDown':
      case 'Home':
      case 'End':
        return true
      default:
        return false
    }
  }

  onInput(ev: RenderInputEvent): void {
    if (this.destroyed) return
    switch (ev.type) {
      case 'pointerdown': {
        const hit = this.hitTest(ev.x, ev.y)
        this.pressedId = hit?.id ?? null
        this.pressStart = { x: ev.x, y: ev.y }
        this.pressLast = { x: ev.x, y: ev.y }
        this.pressMoved = false
        const m0 = this.layout?.main
        this.pressScrollable =
          !this.dialog &&
          !!m0 &&
          ev.x >= m0.x && ev.x <= m0.x + m0.width &&
          ev.y >= m0.y && ev.y <= m0.y + m0.height
        if (hit?.focusable) this.setFocus(hit.id)
        else if (!this.dialog) this.setFocus(null)
        break
      }
      case 'pointermove': {
        if (!this.pressStart || !this.pressLast) break
        const dx = ev.x - this.pressStart.x
        const dy = ev.y - this.pressStart.y
        if (!this.pressMoved && Math.hypot(dx, dy) >= 8) this.pressMoved = true
        if (this.pressMoved && this.pressScrollable) {
          // 指针/触摸拖动滚动:内容跟随手指(上滑 → scrollOffset 增大)。
          const stepY = ev.y - this.pressLast.y
          this.scrollOffset = clamp(this.scrollOffset - stepY, 0, this.maxScroll)
        }
        this.pressLast = { x: ev.x, y: ev.y }
        break
      }
      case 'pointerup': {
        const pressed = this.pressedId
        const moved = this.pressMoved
        this.pressedId = null
        this.pressStart = null
        this.pressLast = null
        this.pressMoved = false
        this.pressScrollable = false
        if (pressed && !moved) {
          const hit = this.hitTest(ev.x, ev.y)
          if (hit && hit.id === pressed) this.activate(pressed)
        }
        break
      }
      case 'wheel': {
        if (this.dialog) break
        const main = this.layout?.main
        if (!main) break
        if (ev.x >= main.x && ev.x <= main.x + main.width && ev.y >= main.y && ev.y <= main.y + main.height) {
          this.scrollOffset = clamp(this.scrollOffset + ev.deltaY, 0, this.maxScroll)
          this.requestFrame()
        }
        break
      }
      case 'keydown': {
        this.shiftHeld = ev.shiftKey ?? false
        this.handleKey(ev.key)
        break
      }
      default:
        break
    }
  }

  private handleKey(key: string): void {
    if (this.dialog) {
      // 焦点陷阱:Tab/Shift+Tab 只在 confirm/cancel 之间循环。
      const order = ['dialog-confirm', 'dialog-cancel']
      if (key === 'Tab') {
        const dir = this.shiftHeld ? -1 : 1
        const idx = this.focusId ? order.indexOf(this.focusId) : -1
        const next = order[(idx + dir + order.length * 2) % order.length]
        this.setFocus(next)
      } else if (key === 'Enter') {
        this.activate('dialog-confirm')
      } else if (key === 'Escape') {
        this.closeDialog()
      }
      return
    }
    const focusables = this.controls.filter((c) => c.focusable).map((c) => c.id)
    if (focusables.length === 0) return
    if (key === 'Tab') {
      const dir = this.shiftHeld ? -1 : 1
      const idx = this.focusId ? focusables.indexOf(this.focusId) : -1
      let next: string
      if (idx === -1) next = dir === 1 ? focusables[0] : focusables[focusables.length - 1]
      else next = focusables[(idx + dir + focusables.length) % focusables.length]
      this.setFocus(next)
    } else if (key === 'Enter' || key === ' ') {
      if (this.focusId) this.activate(this.focusId)
    } else if (key === 'ArrowDown') {
      this.scrollBy(48)
    } else if (key === 'ArrowUp') {
      this.scrollBy(-48)
    } else if (key === 'PageDown') {
      this.scrollBy((this.layout?.main.height ?? 0) * 0.8)
    } else if (key === 'PageUp') {
      this.scrollBy(-(this.layout?.main.height ?? 0) * 0.8)
    } else if (key === 'Home') {
      this.scrollOffset = 0
      this.requestFrame()
    } else if (key === 'End') {
      this.scrollOffset = this.maxScroll
      this.requestFrame()
    } else if (key === 'Escape') {
      if (this.toast) {
        this.clearToast()
        this.requestFrame()
      }
    }
  }

  private clearToast(): void {
    this.toast = null
    if (this.toastTimer) {
      clearTimeout(this.toastTimer)
      this.toastTimer = null
    }
  }

  private setFocus(id: string | null): void {
    if (this.focusId === id) return
    this.focusId = id
    if (id) this.scrollFocusIntoView(id)
    this.requestFrame()
  }

  private scrollFocusIntoView(id: string): void {
    const c = this.controls.find((x) => x.id === id)
    const main = this.layout?.main
    if (!c || !main || c.region !== 'home') return
    const margin = 8
    const viewTop = this.scrollOffset
    const viewBottom = this.scrollOffset + main.height
    if (c.rect.y < viewTop + margin) this.scrollOffset = c.rect.y - margin
    else if (c.rect.y + c.rect.height > viewBottom - margin) {
      this.scrollOffset = c.rect.y + c.rect.height - main.height + margin
    }
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.requestFrame()
  }

  private scrollBy(delta: number): void {
    this.scrollOffset = clamp(this.scrollOffset + delta, 0, this.maxScroll)
    this.requestFrame()
  }

  private activate(id: string): void {
    const c = this.controls.find((x) => x.id === id)
    if (!c?.action) return
    try {
      c.action()
    } catch {
      // 回调异常隔离:不得打断壳层。
    }
  }

  private hitTest(x: number, y: number): Control | null {
    // 弹窗打开时背景控件不可点。
    const list = this.dialog ? this.controls.filter((c) => c.region === 'dialog') : this.controls
    // 命中层级与绘制层级一致:弹窗最上 → 固定区(顶栏/底栏)→ home 区(受 layout.main 视口矩形裁剪)。
    // 见 hitTestControls 纯函数(单测 seam);修正旧注释「逆序=内容→导航→顶栏」与实际(固定区恒在上)不符。
    return hitTestControls(list, this.layout?.main ?? null, this.scrollOffset, x, y)
  }

  // -- 动作绑定 -------------------------------------------------------------

  private navigate(view: GpuAppView): void {
    try {
      this.options.onNavigate(view)
    } catch {
      /* 隔离 */
    }
  }

  private homeAction(action: GpuHomeAction, bookId?: string): void {
    try {
      this.options.onHomeAction(action, bookId)
    } catch {
      /* 隔离 */
    }
  }

  // -- 绘制 ----------------------------------------------------------------

  draw(env: SceneEnv, _dtMs: number): void {
    if (this.destroyed) return
    this.ensureText(env)
    this.env = env
    const layout = computeGpuAppShellLayout(env.width, env.height)
    const layoutChanged = !sameLayout(layout, this.layout)
    this.layout = layout
    if (this.geomDirty || layoutChanged || !this.geom) {
      this.rebuildGeometry(layout)
      this.geomDirty = false
    }
    this.clampScroll()
    const d = env.draw
    d.rect(0, 0, env.width, env.height, rgba(THEME.paper), 1)
    this.drawTopbar(env, layout)
    this.drawNav(env, layout)
    this.drawHome(env, layout)
    this.drawToast(env, layout)
    this.drawDialog(env, layout)
    this.syncSemantic()
    this.text?.flushQuads(env)
  }

  private clampScroll(): void {
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
  }

  private rebuildGeometry(layout: GpuAppShellLayout): void {
    const text = this.text
    const controls: Control[] = []
    const home = this.home
    const cx = layout.homeContent.left
    const cw = layout.homeContent.width
    const g: HomeGeom = { contentHeight: 0, updateCards: [], stats: [], links: [] }
    const measure = text ? (t: string, s: number) => text.measure(t, s) : (_t: string, s: number) => s

    // -- 顶栏控件(t205a-fix2:computeGpuTopbar 纯函数 seam,drawTopbar 共用同一套 rect)----
    const topbar = computeGpuTopbar({ width: layout.width, version: this.version, measure })
    this.topbarGeom = topbar
    controls.push({
      id: 'shell-brand', role: 'button', name: '墨读 首页', focusable: true,
      rect: topbar.brand, region: 'topbar',
      action: () => this.navigate('home'),
    })
    // 右侧自右向左:刷新 44 → 版本胶囊 → 状态(≤240) → 搜索 44。
    controls.push({
      id: 'shell-refresh', role: 'button', name: '刷新', focusable: true,
      rect: topbar.refresh, region: 'topbar',
      action: () => {
        try {
          this.options.onRefresh?.()
        } catch {
          /* 隔离 */
        }
      },
    })
    controls.push({
      id: 'shell-status', role: this.status.alert ? 'alert' : 'status',
      name: this.status.text.trim() || '状态', focusable: false,
      rect: topbar.status,
      region: 'topbar', action: null,
    })
    controls.push({
      id: 'shell-search', role: 'button', name: '搜索', focusable: true,
      rect: topbar.search, region: 'topbar', action: () => this.navigate('search'),
    })

    // -- 导航控件 ------------------------------------------------------------
    if (layout.navMode === 'side') {
      NAV_ITEMS.forEach((item, i) => {
        controls.push({
          id: item.id, role: 'button', name: item.name, focusable: true,
          rect: { x: layout.nav.x + 12, y: layout.nav.y + 16 + i * 48, width: layout.nav.width - 24, height: 44 },
          region: 'nav',
          action: () => this.navigate(item.view),
          states: item.view === 'home' ? { selected: true } : undefined,
        })
      })
    } else {
      const colW = layout.nav.width / NAV_ITEMS.length
      NAV_ITEMS.forEach((item, i) => {
        controls.push({
          id: item.id, role: 'button', name: item.name, focusable: true,
          rect: { x: layout.nav.x + i * colW, y: layout.nav.y, width: colW, height: layout.nav.height },
          region: 'nav',
          action: () => this.navigate(item.view),
          states: item.view === 'home' ? { selected: true } : undefined,
        })
      })
    }

    const addHome = (c: Omit<Control, 'region'>): void => {
      controls.push({ ...c, region: 'home' })
    }

    // -- 主页区 --------------------------------------------------------------
    if (home.phase === 'ready') {
      let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)
      g.kicker = { x: cx, y, width: cw, height: 14 }
      y += 14 + 10
      const lineH = layout.hero.titleLineHeight
      g.title1 = { x: cx, y, width: cw, height: lineH }
      g.title2 = { x: cx, y: y + lineH, width: cw, height: lineH }
      y += lineH * 2 + 18
      g.search = { x: cx, y, width: layout.hero.searchWidth, height: layout.hero.searchHeight }
      addHome({
        id: 'home-search', role: 'button', name: '搜书名、作者，或一句话找书', focusable: true,
        rect: g.search, action: () => this.navigate('search'),
      })
      y += g.search.height
      // 继续卡
      const cb = home.continueBook
      if (cb) {
        y += 18
        const cover = layout.continueCover
        const textBlockH = 13 + 4 + 26 + 4 + 16 + 6 + 5
        const cardH = Math.max(cover.height, textBlockH) + 32
        g.continueCard = { x: cx, y, width: cw, height: cardH }
        g.continueCover = { x: cx + 16, y: y + 16, width: cover.width, height: cover.height }
        const btnW = 53
        g.continueBtn = { x: cx + cw - 16 - btnW, y: y + (cardH - 36) / 2, width: btnW, height: 36 }
        const n = typeof cb.chapterIndex === 'number' ? cb.chapterIndex + 1 : null
        const pct = typeof cb.percent === 'number' ? clamp(Math.round(cb.percent), 0, 100) : 0
        addHome({
          id: 'home-continue', role: 'button',
          name: `接着读 ${cb.name}${n !== null ? `，第 ${n} 章` : ''}，已读 ${pct}%`,
          focusable: true, rect: g.continueCard,
          action: () => this.homeAction('continue', cb.id),
        })
        y += cardH
      }
      // 主区
      y += 26
      const sectionTop = y
      const cols = layout.homeColumns
      const leftX = cx
      const leftW = cols.leftWidth
      const rightX = cols.single ? cx : cx + leftW + cols.gap
      const rightW = cols.rightWidth
      g.updatesHeading = { x: leftX, y: sectionTop, width: leftW, height: 44 }
      const allLabel = `全部 ${home.shelfCount} 本`
      const allW = Math.ceil(measure(allLabel, 12)) + 20
      g.allBooks = { x: leftX + leftW - allW, y: sectionTop, width: allW, height: 44 }
      addHome({
        id: 'home-all-books', role: 'button', name: allLabel, focusable: true,
        rect: g.allBooks, action: () => this.homeAction('all-books'),
      })
      // 更新卡网格(最多 3 本)
      const uGap = layout.updates.gap
      const cardW = layout.updates.stretch
        ? (leftW - uGap * (layout.updates.columns - 1)) / layout.updates.columns
        : Math.min(150, (leftW - uGap * (layout.updates.columns - 1)) / layout.updates.columns)
      const coverH = Math.round((cardW * 4.1) / 3)
      const gridY = sectionTop + 44 + 8
      const updates = home.updates.slice(0, 3)
      updates.forEach((book, i) => {
        const bx = leftX + i * (cardW + uGap)
        const nameY = gridY + coverH + 6
        const subY = nameY + 17
        g.updateCards.push({
          card: { x: bx, y: gridY, width: cardW, height: coverH + 6 + 16 + 3 + 14 },
          cover: { x: bx, y: gridY, width: cardW, height: coverH },
          nameY,
          subY,
        })
        const label = homeUpdateLabel(book) || (book.updateLabel ?? '').trim() || '本地书'
        addHome({
          id: `home-book-${i}`, role: 'button', name: `${book.name}，${label}`, focusable: true,
          rect: g.updateCards[i].card, action: () => this.homeAction('book', book.id),
        })
      })
      const updatesBottom = updates.length > 0 ? gridY + coverH + 6 + 16 + 3 + 14 : sectionTop + 44
      // 统计卡 + 快捷链接(桌面右栏竖排;移动单列三列 grid)
      const stats = home.stats
      const statDefs: { id: string; label: string; value: string; note: string }[] = [
        { id: 'home-today', label: '今天', value: stats?.today ?? '…', note: stats ? stats.todayDelta : '正在统计' },
        { id: 'home-streak', label: '连续', value: stats?.streak ?? '…', note: stats ? stats.streakFootnote : '正在统计' },
        { id: 'home-total', label: '累计', value: stats?.total ?? '…', note: stats ? stats.totalFootnote : '正在统计' },
      ]
      let statsBottom = sectionTop
      if (cols.single) {
        const sy = updatesBottom + 18
        const gapS = 10
        const statW = (leftW - gapS * 2) / 3
        statDefs.forEach((s, i) => {
          const rect: SemanticRect = { x: leftX + i * (statW + gapS), y: sy, width: statW, height: 76 }
          g.stats.push({ ...s, rect, fit: null })
          addHome({
            id: s.id, role: 'button', name: `${s.label} ${s.value}`, focusable: true,
            rect, action: () => this.homeAction('stats'),
          })
        })
        statsBottom = sy + 76
      } else {
        statDefs.forEach((s, i) => {
          const rect: SemanticRect = { x: rightX, y: sectionTop + i * 88, width: rightW, height: 76 }
          g.stats.push({ ...s, rect, fit: null })
          addHome({
            id: s.id, role: 'button', name: `${s.label} ${s.value}`, focusable: true,
            rect, action: () => this.homeAction('stats'),
          })
        })
        statsBottom = sectionTop + 3 * 88 - 12
      }
      // 链接胶囊(自动排布,不溢出)
      const links = home.links
      const linkTexts: { id: string; segs: { text: string; color: string }[]; w: number }[] = [
        {
          id: 'home-link-rss',
          segs: [
            { text: '订阅 ', color: C.ink2 },
            { text: String(links.rssUnread), color: C.accent },
            { text: ' 篇未读', color: C.ink2 },
          ],
          w: 0,
        },
        {
          id: 'home-link-notes',
          segs: [
            { text: '笔记 ', color: C.ink2 },
            { text: String(links.notesCount), color: C.accent },
            { text: ' 条', color: C.ink2 },
          ],
          w: 0,
        },
        {
          id: 'home-link-sources',
          segs: [
            { text: '书源 ', color: C.ink2 },
            { text: String(links.sourcesCount), color: C.accent },
            { text: ' 个', color: C.ink2 },
          ],
          w: 0,
        },
      ]
      for (const lt of linkTexts) {
        lt.w = Math.ceil(lt.segs.reduce((acc, s) => acc + measure(s.text, 12), 0)) + 26
      }
      const linkActions: Record<string, GpuHomeAction> = {
        'home-link-rss': 'rss',
        'home-link-notes': 'notes',
        'home-link-sources': 'sources',
      }
      const pillGap = 10
      const pillH = 44
      const rowStart = cols.single ? leftX : rightX
      const rowW = cols.single ? leftW : rightW
      let px = rowStart
      let py = statsBottom + 18
      let linkRows = 1
      for (const lt of linkTexts) {
        if (px !== rowStart && px + lt.w > rowStart + rowW) {
          py += pillH + pillGap
          px = rowStart
          linkRows++
        }
        const rect: SemanticRect = { x: px, y: py, width: lt.w, height: pillH }
        g.links.push({ id: lt.id, segments: lt.segs, rect })
        addHome({
          id: lt.id, role: 'button', name: lt.segs.map((s) => s.text).join('').trim(), focusable: true,
          rect, action: () => this.homeAction(linkActions[lt.id]),
        })
        px += lt.w + pillGap
      }
      const linksBottom = py + pillH
      const sectionBottom = Math.max(updatesBottom, statsBottom, linksBottom)
      g.contentHeight = sectionBottom - layout.main.y + 24
      this.headingNodes = [
        {
          id: 'home-title', role: 'heading', name: `${home.greeting}，${home.readPrompt}`,
          rect: { x: cx, y: g.title1?.y ?? layout.main.y, width: cw, height: lineH * 2 },
        },
        {
          id: 'home-updates-heading', role: 'heading', name: '书架有更新',
          rect: g.updatesHeading ?? { x: cx, y: layout.main.y, width: cw, height: 20 },
        },
      ]
      void linkRows
    } else if (home.phase === 'loading') {
      // 骨架 + 状态文案(不闪空白)
      let y = layout.main.y + (layout.navMode === 'side' ? 24 : 16)
      g.skeleton = [
        { x: cx, y, width: Math.min(140, cw * 0.4), height: 12 },
        { x: cx, y: y + 26, width: Math.min(300, cw * 0.8), height: 30 },
        { x: cx, y: y + 64, width: Math.min(240, cw * 0.65), height: 30 },
        { x: cx, y: y + 112, width: layout.hero.searchWidth, height: layout.hero.searchHeight },
      ]
      const ty = y + 112 + layout.hero.searchHeight + 24
      g.loadingTextY = ty
      const textW = Math.ceil(measure('正在准备首页…', 13))
      g.stateCard = { x: cx + (cw - textW) / 2 - 16, y: ty - 8, width: textW + 32, height: 32 }
      addHome({
        id: 'home-loading', role: 'status', name: '正在准备首页…', focusable: false,
        rect: g.stateCard, action: null, states: { busy: true },
      })
      g.contentHeight = ty + 32 - layout.main.y + 24
      this.headingNodes = []
    } else {
      // empty / error:居中卡片
      const cardW = Math.min(420, cw)
      const cardH = 190
      const cardX = cx + (cw - cardW) / 2
      const cardY = layout.main.y + Math.max(24, (layout.main.height - cardH) / 2 - 20)
      g.stateCard = { x: cardX, y: cardY, width: cardW, height: cardH }
      g.stateTitleY = cardY + 28
      const isError = home.phase === 'error'
      const title = isError ? '首页加载失败' : '书架还是空的'
      const body = isError
        ? home.error?.trim() || '未知错误'
        : '先在『书源』导入书源，再去『搜索』找一本想读的书。'
      const bodyLines = wrapText(body, cardW - 32, 13, measure)
      g.stateBodyLines = bodyLines.slice(0, 4)
      g.stateBodyY = cardY + 62
      const actionLabel = isError ? '重试' : '去导入书源'
      const actionW = Math.ceil(measure(actionLabel, 13)) + 32
      g.stateAction = { x: cardX + (cardW - actionW) / 2, y: cardY + cardH - 44 - 20, width: actionW, height: 44 }
      addHome({
        id: isError ? 'home-error' : 'home-empty',
        role: isError ? 'alert' : 'status',
        name: title,
        focusable: false,
        rect: g.stateCard,
        action: null,
        states: isError ? { error: true } : undefined,
      })
      addHome({
        id: isError ? 'home-retry' : 'home-empty-sources',
        role: 'button', name: actionLabel, focusable: true,
        rect: g.stateAction,
        action: () => this.homeAction(isError ? 'retry' : 'empty-sources'),
      })
      g.contentHeight = cardY + cardH - layout.main.y + 24
      this.headingNodes = []
    }

    this.geom = g
    this.maxScroll = layout.maxScrollFor(g.contentHeight)
    this.scrollOffset = clamp(this.scrollOffset, 0, this.maxScroll)
    this.controls = controls
  }

  private headingNodes: { id: string; role: SemanticRole; name: string; rect: SemanticRect }[] = []

  private drawTopbar(env: SceneEnv, layout: GpuAppShellLayout): void {
    const d = env.draw
    const text = this.text!
    d.rect(0, 0, layout.width, TOPBAR_HEIGHT, rgba(THEME.paper), 1)
    d.rect(0, TOPBAR_HEIGHT - 1, layout.width, 1, rgba(THEME.line), 1)
    // 品牌:墨 mark + 标题(t205a-fix2:常量与 computeGpuTopbar 同源,rect 与视觉一致)
    d.roundRect(16, 10, 34, 34, 8, rgba(THEME.ink), 1)
    text.drawText(env, '墨', 33, centerY(10, 34, 17), 17, C.paper, { align: 'center' })
    this.drawSpaced(env, BRAND_TITLE_TEXT, BRAND_TITLE_X, centerY(0, TOPBAR_HEIGHT, BRAND_TITLE_FONT), BRAND_TITLE_FONT, C.ink, BRAND_TITLE_SPACING)
    // 右:搜索 / 状态 / 版本 / 刷新
    const search = this.controls.find((c) => c.id === 'shell-search')!.rect
    d.roundRect(search.x, search.y, 44, 44, 10, rgba(THEME.paper2), 1)
    this.icon(env, 'search', search.x + 12, search.y + 12, 20, THEME.ink2)
    const status = this.controls.find((c) => c.id === 'shell-status')!.rect
    if (status.width > 24 && this.status.text.trim()) {
      const color = this.status.alert ? C.danger : C.ink3
      text.drawText(env, this.status.text.trim(), status.x + status.width, centerY(status.y, status.height, 11.5), 11.5, color, {
        align: 'right',
        maxWidth: status.width,
      })
    }
    // 版本胶囊(t205a-fix2:用 rebuildGeometry 存下的 rect,与命中/语义一致;让位时 null 不画)
    if (this.topbarGeom?.version) {
      const pill = this.topbarGeom.version
      d.roundRect(pill.x, pill.y, pill.width, pill.height, 9, rgba(THEME.line), 1)
      d.roundRect(pill.x + 1, pill.y + 1, pill.width - 2, pill.height - 2, 8, rgba(THEME.paper), 1)
      text.drawText(env, this.version, pill.x + pill.width / 2, centerY(pill.y, pill.height, 10), 10, C.ink3, { align: 'center' })
    }
    const refresh = this.controls.find((c) => c.id === 'shell-refresh')!.rect
    d.roundRect(refresh.x, refresh.y, 44, 44, 10, rgba(THEME.paper2), 1)
    this.icon(env, 'refresh', refresh.x + 12, refresh.y + 12, 20, THEME.ink2)
    this.drawPressedAndRing(env, 'topbar')
  }

  private drawNav(env: SceneEnv, layout: GpuAppShellLayout): void {
    const d = env.draw
    const text = this.text!
    if (layout.navMode === 'side') {
      d.rect(layout.nav.x, layout.nav.y, layout.nav.width, layout.nav.height, rgba(THEME.paper), 1)
      d.rect(layout.nav.x + layout.nav.width - 1, layout.nav.y, 1, layout.nav.height, rgba(THEME.line), 1)
      for (const item of NAV_ITEMS) {
        const c = this.controls.find((x) => x.id === item.id)!
        const selected = item.view === 'home'
        if (selected) d.roundRect(c.rect.x, c.rect.y, c.rect.width, c.rect.height, 10, rgba(THEME.accentSoft), 1)
        const color = selected ? THEME.accent : THEME.ink2
        this.icon(env, item.icon, c.rect.x + 14, c.rect.y + (44 - 20) / 2, 20, color)
        text.drawText(env, item.name, c.rect.x + 44, c.rect.y + (44 - 14 * 1.2) / 2, 14, selected ? C.accent : C.ink2)
      }
    } else {
      d.rect(layout.nav.x, layout.nav.y, layout.nav.width, layout.nav.height, rgba(THEME.paper), 1)
      d.rect(layout.nav.x, layout.nav.y, layout.nav.width, 1, rgba(THEME.line), 1)
      const colW = layout.nav.width / NAV_ITEMS.length
      for (const item of NAV_ITEMS) {
        const c = this.controls.find((x) => x.id === item.id)!
        const selected = item.view === 'home'
        const colorRgb = selected ? THEME.accent : THEME.ink2
        const cxI = c.rect.x + colW / 2
        this.icon(env, item.icon, cxI - 10, c.rect.y + 10, 20, colorRgb)
        text.drawText(env, item.name, cxI, c.rect.y + 34, 11, selected ? C.accent : C.ink2, { align: 'center' })
      }
    }
    this.drawPressedAndRing(env, 'nav')
  }

  private drawHome(env: SceneEnv, layout: GpuAppShellLayout): void {
    const d = env.draw
    const text = this.text!
    const g = this.geom!
    const home = this.home
    // 先冲掉顶栏/导航文字(裁剪外),其后主区文字在 clip 内提交(t205a 修订 1:滚动文字须严格被 layout.main 裁剪)。
    text.flushQuads(env)
    d.pushClip(layout.main.x, layout.main.y, layout.main.width, layout.main.height)
    const off = this.scrollOffset
    if (home.phase === 'ready') {
      // hero kicker(11px、字距 0.14em、大写)
      if (g.kicker) {
        this.drawSpaced(env, home.todayLabel.toUpperCase(), g.kicker.x, g.kicker.y - off, 11, C.ink3, 11 * 0.14)
      }
      if (g.title1) {
        text.drawText(env, `${home.greeting}，`, g.title1.x, g.title1.y - off, layout.hero.titleFont, C.ink, {
          maxWidth: g.title1.width,
        })
      }
      if (g.title2) {
        text.drawText(env, home.readPrompt, g.title2.x, g.title2.y - off, layout.hero.titleFont, C.ink, {
          maxWidth: g.title2.width,
        })
      }
      // 搜索按钮
      if (g.search) {
        d.rect(g.search.x + 1, g.search.y - off + 2, g.search.width, g.search.height, rgba(THEME.ink, 26))
        d.roundRect(g.search.x, g.search.y - off, g.search.width, g.search.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, g.search.x, g.search.y - off, g.search.width, g.search.height, 10, THEME.line, THEME.paper2)
        this.icon(env, 'search', g.search.x + 16, g.search.y - off + (g.search.height - 16) / 2, 16, THEME.ink3)
        text.drawText(
          env,
          '搜书名、作者，或一句话找书',
          g.search.x + 42,
          g.search.y - off + (g.search.height - 13.5 * 1.2) / 2,
          13.5,
          C.ink3,
          { maxWidth: g.search.width - 58 },
        )
      }
      // 继续卡
      const cb = home.continueBook
      if (cb && g.continueCard) {
        const r = g.continueCard
        const y = r.y - off
        d.rect(r.x + 1, y + 3, r.width, r.height, rgba(THEME.ink, 26))
        d.roundRect(r.x, y, r.width, r.height, 10, rgba(THEME.paper2), 1)
        d.rect(r.x, y + 4, 3, r.height - 8, rgba(THEME.accent), 1)
        if (g.continueCover) this.drawCover(env, cb, { ...g.continueCover, y: g.continueCover.y - off }, 22)
        const tx = r.x + 16 + layout.continueCover.width + 14
        const textMaxW = r.width - (tx - r.x) - 80
        const n = typeof cb.chapterIndex === 'number' ? cb.chapterIndex + 1 : null
        const pct = typeof cb.percent === 'number' ? clamp(Math.round(cb.percent), 0, 100) : 0
        const smallY = r.y + 16 - off
        text.drawText(env, n !== null ? `接着读 · 第 ${n} 章` : '接着读', tx, smallY, 10.5, C.accent, { maxWidth: textMaxW })
        const nameY = smallY + 13 + 4
        text.drawText(env, cb.name, tx, nameY, 22, C.ink, { maxWidth: textMaxW })
        const metaY = nameY + 26 + 4
        const meta = `${(cb.timeLabel ?? '').trim() || '刚开始读'} · 已读 ${pct}%`
        text.drawText(env, meta, tx, metaY, 12, C.ink2, { maxWidth: textMaxW })
        const barY = metaY + 16 + 6
        const barW = Math.max(0, textMaxW)
        d.roundRect(tx, barY, barW, 5, 3, rgba(THEME.accentSoft), 1)
        if (pct > 0) d.roundRect(tx, barY, Math.max(5, (barW * pct) / 100), 5, 3, rgba(THEME.accent), 1)
        if (g.continueBtn) {
          const b = g.continueBtn
          d.roundRect(b.x, b.y - off, b.width, b.height, 999, rgba(THEME.accent), 1)
          text.drawText(env, '继续', b.x + b.width / 2, centerY(b.y - off, b.height, 12.5), 12.5, C.paper, { align: 'center' })
        }
      }
      // 主区:更新标题 + 全部 N 本
      if (g.updatesHeading) {
        text.drawText(env, '书架有更新', g.updatesHeading.x, g.updatesHeading.y - off + (44 - 19) / 2, 16, C.ink)
      }
      if (g.allBooks) {
        const label = `全部 ${home.shelfCount} 本`
        text.drawText(env, label, g.allBooks.x + g.allBooks.width - 10, g.allBooks.y - off + (44 - 12 * 1.2) / 2, 12, C.accent, { align: 'right' })
      }
      // 更新卡
      for (let i = 0; i < g.updateCards.length; i++) {
        const slot = g.updateCards[i]
        const book = home.updates[i]
        if (!book) continue
        const cy = slot.cover.y - off
        d.rect(slot.cover.x + 1, cy + 2, slot.cover.width, slot.cover.height, rgba(THEME.ink, 26))
        this.drawCover(env, book, { ...slot.cover, y: cy }, Math.round(slot.cover.width * 0.42))
        text.drawText(env, book.name, slot.card.x, slot.nameY - off, 13, C.ink, { maxWidth: slot.card.width })
        const label = homeUpdateLabel(book) || (book.updateLabel ?? '').trim() || '本地书'
        text.drawText(env, label, slot.card.x, slot.subY - off, 11, C.ink3, { maxWidth: slot.card.width })
      }
      // 统计卡
      for (const s of g.stats) {
        const y = s.rect.y - off
        d.roundRect(s.rect.x, y, s.rect.width, s.rect.height, 10, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, s.rect.x, y, s.rect.width, s.rect.height, 10, THEME.line, THEME.paper2)
        const padX = 14
        const maxW = s.rect.width - padX * 2
        const m = (t: string, fs: number) => text.measure(t, fs)
        // t205a-fix 阻断 3:375 宽三列统计卡按可用宽度自适应缩排,数值/脚注完整不截断。
        const labelSize = fitFontSize(m, s.label, 11.5, maxW)
        const valueSize = fitFontSize(m, s.value, 20, maxW)
        const noteSize = fitFontSize(m, s.note, 10.5, maxW)
        s.fit = {
          label: labelSize,
          value: valueSize,
          note: noteSize,
          truncated:
            !textFits(m, s.label, labelSize, maxW) ||
            !textFits(m, s.value, valueSize, maxW) ||
            !textFits(m, s.note, noteSize, maxW),
        }
        text.drawText(env, s.label, s.rect.x + padX, y + 12, labelSize, C.ink3, { maxWidth: maxW })
        text.drawText(env, s.value, s.rect.x + padX, y + 28, valueSize, C.ink, { maxWidth: maxW })
        text.drawText(env, s.note, s.rect.x + padX, y + 56, noteSize, C.ink3, { maxWidth: maxW })
      }
      // 链接胶囊
      for (const l of g.links) {
        const y = l.rect.y - off
        d.roundRect(l.rect.x, y, l.rect.width, l.rect.height, 999, rgba(THEME.paper2), 1)
        this.strokeRoundRect(env, l.rect.x, y, l.rect.width, l.rect.height, 999, THEME.line, THEME.paper2)
        let sx = l.rect.x + 13
        for (const seg of l.segments) {
          text.drawText(env, seg.text, sx, y + (l.rect.height - 12 * 1.2) / 2, 12, seg.color)
          sx += text.measure(seg.text, 12)
        }
      }
    } else if (home.phase === 'loading') {
      for (const bar of g.skeleton ?? []) {
        d.roundRect(bar.x, bar.y - off, bar.width, bar.height, 6, rgba(THEME.accentSoft, 153))
      }
      if (g.loadingTextY !== undefined) {
        text.drawText(env, '正在准备首页…', layout.homeContent.left + layout.homeContent.width / 2, g.loadingTextY - off, 13, C.ink3, { align: 'center' })
      }
    } else {
      const r = g.stateCard!
      const y = r.y - off
      const isError = home.phase === 'error'
      d.rect(r.x + 1, y + 3, r.width, r.height, rgba(THEME.ink, 26))
      d.roundRect(r.x, y, r.width, r.height, 12, rgba(THEME.paper2), 1)
      this.strokeRoundRect(env, r.x, y, r.width, r.height, 12, isError ? THEME.danger : THEME.line, THEME.paper2)
      text.drawText(env, isError ? '首页加载失败' : '书架还是空的', r.x + r.width / 2, g.stateTitleY! - off, 18, isError ? C.danger : C.ink, { align: 'center' })
      let by = g.stateBodyY! - off
      for (const line of g.stateBodyLines ?? []) {
        text.drawText(env, line, r.x + r.width / 2, by, 13, C.ink2, { align: 'center', maxWidth: r.width - 32 })
        by += 20
      }
      if (g.stateAction) {
        const a = g.stateAction
        d.roundRect(a.x, a.y - off, a.width, a.height, 999, rgba(THEME.accent), 1)
        text.drawText(env, isError ? '重试' : '去导入书源', a.x + a.width / 2, centerY(a.y - off, a.height, 13), 13, C.paper, { align: 'center' })
      }
    }
    this.drawPressedAndRing(env, 'home')
    // 主区文字在 clip 内提交,严格被 layout.main 裁剪(t205a 修订 1)。
    text.flushQuads(env)
    d.popClip()
  }

  /** 首字/图片封面:coverUrl 非空走 TextureCache(等比裁切),加载中/失败回退首字。 */
  private drawCover(env: SceneEnv, book: GpuHomeBook, rect: SemanticRect, glyphSize: number): void {
    const d = env.draw
    const text = this.text!
    const url = (book.coverUrl ?? '').trim()
    if (url) {
      const key = `appshell-cover:${book.id}`
      let entry = env.cache.get(key)
      if (!entry) {
        void env.cache.load(key, url).catch(() => undefined)
      }
      if (entry && !entry.loadError && entry.source) {
        const src = entry.source
        const sw = src instanceof HTMLImageElement ? src.naturalWidth : src.width
        const sh = src instanceof HTMLImageElement ? src.naturalHeight : src.height
        const crop = sw > 0 && sh > 0 ? coverCrop(sw, sh, rect.width, rect.height) : null
        const tex = crop ? env.cache.ensureTexture(entry) : null
        if (tex && crop) {
          d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(coverTone(book.name)), 1)
          d.pushClip(rect.x, rect.y, rect.width, rect.height)
          d.texturedQuadUV(tex, rect.x, rect.y, rect.width, rect.height, crop.u0, crop.v0, crop.u1, crop.v1, 1)
          d.popClip()
          return
        }
      }
      // 加载中/失败:回退首字封面
    }
    d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(coverTone(book.name)), 1)
    text.drawText(env, firstGrapheme(book.name), rect.x + rect.width / 2, rect.y + (rect.height - glyphSize * 1.2) / 2, glyphSize, C.paper, { align: 'center' })
  }

  private toastRect(layout: GpuAppShellLayout): SemanticRect | null {
    if (!this.toast || !this.text) return null
    const w = Math.ceil(this.text.measure(this.toast.text, 13)) + 32
    const h = 36
    const x = (layout.width - w) / 2
    const y = layout.navMode === 'side' ? layout.height - 24 - h : layout.nav.y - 12 - h
    return { x, y, width: w, height: h }
  }

  private drawToast(env: SceneEnv, layout: GpuAppShellLayout): void {
    const r = this.toastRect(layout)
    if (!r) return
    const d = env.draw
    const text = this.text!
    d.rect(r.x + 1, r.y + 2, r.width, r.height, rgba(THEME.ink, 26))
    d.roundRect(r.x, r.y, r.width, r.height, 999, rgba(THEME.ink, 235))
    text.drawText(env, this.toast!.text, r.x + r.width / 2, centerY(r.y, r.height, 13), 13, C.paper, { align: 'center' })
  }

  private drawDialog(env: SceneEnv, layout: GpuAppShellLayout): void {
    const spec = this.dialog
    if (!spec) return
    const d = env.draw
    const text = this.text!
    d.rect(0, 0, layout.width, layout.height, rgba(THEME.ink, 115))
    const w = Math.min(400, Math.max(200, layout.width - 32))
    const bodyLines = wrapText(spec.body, w - 32, 13, (t, s) => text.measure(t, s)).slice(0, 8)
    const bodyH = bodyLines.length * 20
    const h = 16 + 22 + 10 + bodyH + 16 + 44 + 16
    const x = (layout.width - w) / 2
    const y = Math.max(16, (layout.height - h) / 2)
    d.rect(x + 2, y + 6, w, h, rgba(THEME.ink, 30))
    d.roundRect(x, y, w, h, 12, rgba(THEME.paper), 1)
    text.drawText(env, spec.name, x + 16, y + 16, 16, C.ink, { maxWidth: w - 32 })
    let by = y + 16 + 22 + 10
    for (const line of bodyLines) {
      text.drawText(env, line, x + 16, by, 13, C.ink2, { maxWidth: w - 32 })
      by += 20
    }
    const confirmLabel = spec.confirmLabel ?? '确定'
    const cancelLabel = spec.cancelLabel ?? '取消'
    const confirmW = Math.ceil(text.measure(confirmLabel, 13)) + 32
    const cancelW = Math.ceil(text.measure(cancelLabel, 13)) + 32
    const btnY = y + h - 16 - 44
    const cancelRect: SemanticRect = { x: x + w - 16 - cancelW - 10 - confirmW, y: btnY, width: cancelW, height: 44 }
    const confirmRect: SemanticRect = { x: x + w - 16 - confirmW, y: btnY, width: confirmW, height: 44 }
    d.roundRect(cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, rgba(THEME.paper2), 1)
    this.strokeRoundRect(env, cancelRect.x, cancelRect.y, cancelRect.width, cancelRect.height, 999, THEME.line, THEME.paper2)
    text.drawText(env, cancelLabel, cancelRect.x + cancelRect.width / 2, centerY(cancelRect.y, 44, 13), 13, C.ink2, { align: 'center' })
    d.roundRect(confirmRect.x, confirmRect.y, confirmRect.width, confirmRect.height, 999, rgba(THEME.accent), 1)
    text.drawText(env, confirmLabel, confirmRect.x + confirmRect.width / 2, centerY(confirmRect.y, 44, 13), 13, C.paper, { align: 'center' })
    // 弹窗控件(命中/焦点陷阱用)
    this.controls = this.controls.filter((c) => c.region !== 'dialog')
    this.controls.push({
      id: 'dialog-confirm', role: 'button', name: confirmLabel, focusable: true,
      rect: confirmRect, region: 'dialog',
      action: () => {
        const cb = this.dialog?.onConfirm
        this.closeDialog()
        if (cb) {
          try {
            cb()
          } catch {
            /* 隔离 */
          }
        }
      },
    })
    this.controls.push({
      id: 'dialog-cancel', role: 'button', name: cancelLabel, focusable: true,
      rect: cancelRect, region: 'dialog',
      action: () => this.closeDialog(),
    })
    this.drawPressedAndRing(env, 'dialog')
  }

  private drawPressedAndRing(env: SceneEnv, region: Control['region']): void {
    const d = env.draw
    const off = region === 'home' ? this.scrollOffset : 0
    for (const c of this.controls) {
      if (c.region !== region) continue
      const y = c.rect.y - off
      if (this.pressedId === c.id && !this.pressMoved) {
        d.rect(c.rect.x, y, c.rect.width, c.rect.height, rgba(THEME.ink, 20))
      }
      if (this.focusId === c.id) {
        // 焦点环:accent 2px + 2px offset
        const rx = c.rect.x - 2
        const ry = y - 2
        const rw = c.rect.width + 4
        const rh = c.rect.height + 4
        d.rect(rx, ry, rw, 2, rgba(THEME.accent), 1)
        d.rect(rx, ry + rh - 2, rw, 2, rgba(THEME.accent), 1)
        d.rect(rx, ry, 2, rh, rgba(THEME.accent), 1)
        d.rect(rx + rw - 2, ry, 2, rh, rgba(THEME.accent), 1)
      }
    }
  }

  // -- 文本/图标小件 ---------------------------------------------------------

  private drawSpaced(env: SceneEnv, textStr: string, x: number, yTop: number, fontSize: number, color: string, spacing: number): void {
    const text = this.text!
    let cx = x
    for (const ch of Array.from(textStr)) {
      text.drawText(env, ch, cx, yTop, fontSize, color)
      cx += text.measure(ch, fontSize) + spacing
    }
  }

  /** 圆角描边近似:外圈描边色 + 内圈底色(渲染层无原生 stroke)。 */
  private strokeRoundRect(env: SceneEnv, x: number, y: number, w: number, h: number, r: number, color: UiRgb, bg: UiRgb): void {
    const d = env.draw
    d.roundRect(x, y, w, h, r, rgba(color), 1)
    d.roundRect(x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1), rgba(bg), 1)
  }

  private icon(env: SceneEnv, kind: IconKind, x: number, y: number, size: number, color: UiRgb): void {
    const d = env.draw
    const lw = Math.max(1.5, size / 12)
    const c = rgba(color)
    const cx = x + size / 2
    const cy = y + size / 2
    switch (kind) {
      case 'search': {
        arc(env, x + size * 0.42, y + size * 0.42, size * 0.28, 0, Math.PI * 2, lw, color)
        d.line(x + size * 0.63, y + size * 0.63, x + size * 0.9, y + size * 0.9, lw, c, 1)
        break
      }
      case 'refresh': {
        arc(env, cx, cy, size * 0.32, -Math.PI * 0.4, Math.PI * 1.1, lw, color)
        const ax = cx + size * 0.32 * Math.cos(-Math.PI * 0.4)
        const ay = cy + size * 0.32 * Math.sin(-Math.PI * 0.4)
        d.line(ax, ay, ax - size * 0.14, ay - size * 0.02, lw, c, 1)
        d.line(ax, ay, ax + size * 0.02, ay - size * 0.15, lw, c, 1)
        break
      }
      case 'home': {
        d.line(x + size * 0.12, y + size * 0.48, cx, y + size * 0.14, lw, c, 1)
        d.line(cx, y + size * 0.14, x + size * 0.88, y + size * 0.48, lw, c, 1)
        d.line(x + size * 0.22, y + size * 0.46, x + size * 0.22, y + size * 0.86, lw, c, 1)
        d.line(x + size * 0.78, y + size * 0.46, x + size * 0.78, y + size * 0.86, lw, c, 1)
        d.line(x + size * 0.22, y + size * 0.86, x + size * 0.78, y + size * 0.86, lw, c, 1)
        d.rect(x + size * 0.42, y + size * 0.62, size * 0.16, size * 0.24, c, 1)
        break
      }
      case 'book': {
        d.line(x + size * 0.2, y + size * 0.16, x + size * 0.2, y + size * 0.84, lw, c, 1)
        d.line(x + size * 0.8, y + size * 0.16, x + size * 0.8, y + size * 0.84, lw, c, 1)
        d.line(x + size * 0.2, y + size * 0.16, x + size * 0.5, y + size * 0.24, lw, c, 1)
        d.line(x + size * 0.8, y + size * 0.16, x + size * 0.5, y + size * 0.24, lw, c, 1)
        d.line(x + size * 0.5, y + size * 0.24, x + size * 0.5, y + size * 0.84, lw, c, 1)
        d.line(x + size * 0.2, y + size * 0.84, x + size * 0.5, y + size * 0.76, lw, c, 1)
        d.line(x + size * 0.8, y + size * 0.84, x + size * 0.5, y + size * 0.76, lw, c, 1)
        break
      }
      case 'compass': {
        arc(env, cx, cy, size * 0.36, 0, Math.PI * 2, lw, color)
        d.line(cx - size * 0.14, cy + size * 0.14, cx + size * 0.05, cy - size * 0.05, lw, c, 1)
        d.line(cx + size * 0.05, cy - size * 0.05, cx + size * 0.16, cy - size * 0.16, lw * 1.4, c, 1)
        break
      }
      case 'rss': {
        d.rect(x + size * 0.2, y + size * 0.72, size * 0.12, size * 0.12, c, 1)
        arc(env, x + size * 0.26, y + size * 0.78, size * 0.28, -Math.PI / 2, 0, lw, color)
        arc(env, x + size * 0.26, y + size * 0.78, size * 0.5, -Math.PI / 2, 0, lw, color)
        break
      }
      case 'person': {
        arc(env, cx, y + size * 0.32, size * 0.16, 0, Math.PI * 2, lw, color)
        arc(env, cx, y + size * 0.86, size * 0.28, Math.PI, Math.PI * 2, lw, color)
        break
      }
    }
  }

  // -- 语义同步 -------------------------------------------------------------

  private buildDesiredNodes(): Map<string, DesiredNode> {
    const nodes = new Map<string, DesiredNode>()
    const off = this.scrollOffset
    const add = (id: string, role: SemanticRole, name: string, rect: SemanticRect | null, states?: SemanticStates): void => {
      nodes.set(id, { role, name, states: { ...(states ?? {}) }, bounds: rect ?? undefined })
    }
    for (const c of this.controls) {
      const rect = { ...c.rect }
      if (c.region === 'home') rect.y -= off
      add(c.id, c.role, c.name, rect, { ...(c.states ?? {}), focused: this.focusId === c.id })
    }
    for (const h of this.headingNodes) {
      const rect = { ...h.rect }
      rect.y -= off
      add(h.id, h.role, h.name, rect, { focused: this.focusId === h.id })
    }
    const toastRect = this.layout ? this.toastRect(this.layout) : null
    if (this.toast && toastRect) {
      add('shell-toast', 'status', this.toast.text, toastRect, {})
    }
    if (this.dialog) {
      const confirm = this.controls.find((c) => c.id === 'dialog-confirm')
      const cancel = this.controls.find((c) => c.id === 'dialog-cancel')
      if (confirm && cancel) {
        // dialog 面板近似范围(标题到按钮,语义命中足够)
        const px = cancel.rect.x - 16
        const pw = confirm.rect.x + confirm.rect.width + 16 - px
        add('shell-dialog', 'dialog', this.dialog.name, { x: px, y: confirm.rect.y - 130, width: pw, height: 190 }, {
          modal: true,
          focused: this.focusId === 'shell-dialog',
        })
        add('dialog-confirm', 'button', confirm.name, confirm.rect, { focused: this.focusId === 'dialog-confirm' })
        add('dialog-cancel', 'button', cancel.name, cancel.rect, { focused: this.focusId === 'dialog-cancel' })
      }
    }
    return nodes
  }

  private syncSemantic(): void {
    const desired = this.buildDesiredNodes()
    const prev = this.semanticSnapshot
    const changed = new Map<string, DesiredNode>()
    for (const [id, node] of desired) {
      const p = prev.get(id)
      if (!p || p.role !== node.role || p.name !== node.name || !sameRect(p.bounds, node.bounds) || !sameStates(p.states, node.states)) {
        changed.set(id, node)
      }
    }
    const removed: string[] = []
    for (const id of prev.keys()) if (!desired.has(id)) removed.push(id)
    if (changed.size > 0 || removed.length > 0) {
      this.registry.batch(() => {
        for (const [id, node] of changed) this.registry.upsert({ id, ...node })
        for (const id of removed) this.registry.remove(id)
      })
      this.semanticSnapshot = desired
    }
  }
}

function sameRect(a: SemanticRect | undefined, b: SemanticRect | undefined): boolean {
  if (!a || !b) return !a && !b
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function sameStates(a: SemanticStates, b: SemanticStates): boolean {
  const keys: (keyof SemanticStates)[] = ['disabled', 'selected', 'expanded', 'checked', 'focused', 'busy', 'error', 'modal']
  return keys.every((k) => (a[k] ?? false) === (b[k] ?? false))
}

// ---------------------------------------------------------------------------
// 挂载
// ---------------------------------------------------------------------------

function twoFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

export async function mountGpuAppShell(
  host: HTMLElement,
  options: GpuAppShellOptions,
): Promise<GpuAppShellHandle> {
  const renderer: SharedRenderer = createRenderer({
    clearColor: [THEME.paper[0], THEME.paper[1], THEME.paper[2], 255],
    preserveDrawingBuffer: true, // E2E 像素断言用 readPixels
  })
  renderer.mount(host)
  const mounted = renderer.state()
  const hasGL = mounted.status === 'ready' && mounted.webgl2

  let scene: GpuAppShellScene | null = null
  let semanticLayer: SemanticDomLayer | null = null
  if (hasGL) {
    scene = new GpuAppShellScene(options)
    renderer.setScene(scene)
    const canvas = host.querySelector('canvas')
    semanticLayer = new SemanticDomLayer(scene.registry, {
      container: host,
      canvas: canvas ?? undefined,
      canvasLabel: '墨读',
    })
  }

  await twoFrames()

  let destroyed = false
  const handle: GpuAppShellHandle = {
    root: host,
    statePublic(): GpuAppShellStateView {
      const rs = renderer.state()
      const layout =
        scene?.getLayout() ??
        computeGpuAppShellLayout(host.clientWidth || rs.canvasWidth || 0, host.clientHeight || rs.canvasHeight || 0)
      const home = scene?.getHome() ?? options.home
      return {
        route: 'home',
        home,
        phase: home.phase,
        focusId: scene?.getFocusId() ?? null,
        focusRing: scene?.getFocusRing() ?? null,
        scrollOffset: scene?.getScrollOffset() ?? 0,
        maxScroll: scene?.getMaxScroll() ?? 0,
        layout,
        dialog: { open: !!scene?.getDialog(), id: scene?.getDialog()?.id ?? null },
        toast: { visible: !!scene?.getToast(), text: scene?.getToast()?.text ?? null },
        status: scene?.getStatus() ?? { text: '', alert: false },
        rendererState: rs,
        webgl2: rs.webgl2,
        rendererStatus: rs.status,
        error: rs.errorReason ?? null,
        rootExists: host.isConnected,
        version: options.version ?? '',
        navMode: layout.navMode,
        homeGeom: scene?.getHomeGeom() ?? null,
      }
    },
    updateHome(view: GpuHomeView): void {
      if (destroyed) return
      scene?.setHome(view)
    },
    setStatus(text: string, alert = false): void {
      if (destroyed) return
      scene?.setStatus(text, alert)
    },
    showToast(text: string): void {
      if (destroyed) return
      scene?.showToast(text)
    },
    openDialog(spec: GpuAppDialog): void {
      if (destroyed) return
      scene?.openDialog(spec)
    },
    closeDialog(): void {
      if (destroyed) return
      scene?.closeDialog()
    },
    scrollOffset(): number {
      return scene?.getScrollOffset() ?? 0
    },
    scrollTo(offset: number): void {
      if (destroyed) return
      scene?.setScrollOffset(offset)
    },
    async flush(): Promise<void> {
      await twoFrames()
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true
      try {
        semanticLayer?.destroy()
      } catch {
        /* 幂等 */
      }
      try {
        renderer.destroy()
      } catch {
        /* 幂等 */
      }
    },
  }
  return handle
}
