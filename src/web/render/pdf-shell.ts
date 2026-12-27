/**
 * #194 t214b:PDF 壳层(规格 #214 第二张卡):包裹 PdfScene 的 RenderScene(仿 comic-shell)。
 *
 * 职责:在场景画面之上绘制顶条(返回/标题/副标题/文本模式)、工具栏(上一页/跳页分母/
 * 下一页/缩放三件/适应宽度)、提示条、错误条与按钮,并把同一套控件同步为语义节点
 * (registry → SemanticDomLayer);指针命中控件即执行并吞掉输入,未命中原样透传场景;
 * 键盘 Tab/Shift+Tab/方向键在壳层控件间循环焦点,Enter/Space 激活,Escape → onBack。
 * 跳页是原生输入字段(NativeFieldSpec,不走语义节点):壳层只产字段规格与提交解析,
 * 挂载层(reader)负责 NativeInputLayer 接线 change/Enter 提交与聚焦时 Escape 先 blur。
 *
 * 口径(与单测 test/gpu-pdf-shell.test.js 一致):
 * - 禁用按钮命中返回 null(不返回 id);错误态只命中错误态按钮(retry/errorSwitch)。
 * - 两行阈值:vw ≤ 560 折行(rows=2)。单行右组左缘 vw-276 须 ≥ 左组右缘 226+8,
 *   即 vw ≥ 510 才不重叠,取 560 留余量(卡片建议 ≤480,几何约束不容,以本口径为准)。
 * - 加载/错误消息文字由场景画(pdf-scene 居中画 PDF_LOADING_TEXT / pdfErrorText),
 *   壳层不重复画消息文字,只画错误条与按钮;语义节点仍逐字给出 pdf-loading/pdf-load-error。
 * - 本文件进 esbuild dist/test 单测构建:不得引入 PDF 解析库或 Vite 专有内联入口语法;
 *   不建 DOM 文本节点(文本全走 UiTextRenderer 图元,节点全为语义数据)。
 */

import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
import { PDF_LOADING_TEXT, PDF_ZOOM_MAX, PDF_ZOOM_MIN, PDF_ZOOM_STEP, pdfZoomLabel } from './pdf-scene'
import type { PdfScene, PdfSceneState } from './pdf-scene'
import type { RenderInputEvent, RenderScene, SceneEnv } from './types'
import type { SemanticNode, SemanticRegistry, SemanticRect, SemanticStates } from './ui-semantic'
import type { NativeFieldSpec } from './native-input'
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

// ---------------------------------------------------------------- 常量(绘制口径,与 comic-shell 同风格)

/** 顶条高度(44 控件 + 上下 2 留白)。 */
const TOPBAR_H = 48
/** 顶条渐变带数。 */
const TOPBAR_BANDS = 12
/** 控件触控高度。 */
const BTN_H = 44
const BTN_Y = 2
/** 工具栏带起点(顶条下方)。 */
const TOOLBAR_Y = TOPBAR_H
/** 单行工具栏带高 / 两行工具栏带高。 */
const TOOLBAR_H1 = 60
const TOOLBAR_H2 = 116
/** 两行阈值:vw ≤ 560 折行(见头注释口径)。 */
const NARROW_MAX_VW = 560
/** 提示条高度(视口底部)。 */
const HINT_H = 44
/** 错误条尺寸。 */
const ERROR_BAR_H = 120
const ERROR_BAR_W_MAX = 400
const ERROR_BTN_Y_OFFSET = 60
/** 场景消息文字(加载/错误)的语义节点边界(场景居中绘制,壳层只给节点边界)。 */
const MESSAGE_BOX_W_MAX = 520
/** 配色(RGBA 图元;文字色取前三通道)。 */
type RGBA = [number, number, number, number]
const TITLE_COLOR: RGBA = [242, 239, 232, 255]
const SECONDARY_COLOR: RGBA = [156, 163, 175, 255]
const BUTTON_BG: RGBA = [255, 255, 255, 255]
const ACCENT: RGBA = [96, 165, 250, 255]
const ERROR_BAR_BG: RGBA = [64, 32, 34, 255]
const FOCUS_RING: RGBA = [96, 165, 250, 255]
const TITLE_TEXT = `rgb(${TITLE_COLOR[0]}, ${TITLE_COLOR[1]}, ${TITLE_COLOR[2]})`
const SECONDARY_TEXT = `rgb(${SECONDARY_COLOR[0]}, ${SECONDARY_COLOR[1]}, ${SECONDARY_COLOR[2]})`
const LINK_TEXT = `rgb(${ACCENT[0]}, ${ACCENT[1]}, ${ACCENT[2]})`

/** 提示条文案(旧 DOM 逐字:正文 + 链接钮;节点名 = 两段拼接)。 */
const PDF_HINT_MAIN = '原版页面按原样显示，不支持选词与搜索；需要时'
const PDF_HINT_LINK = '切到文本模式'
const PDF_HINT_TEXT = PDF_HINT_MAIN + PDF_HINT_LINK

/** 缺省标题(旧 DOM 口径:title || '原版 PDF')。 */
const PDF_DEFAULT_TITLE = '原版 PDF'

// ---------------------------------------------------------------- 纯函数:布局

/** 布局状态 = 场景状态 + 标题(标题是挂载级选项,不进场景状态)。 */
export interface PdfShellLayoutState extends PdfSceneState {
  title?: string
}

export interface PdfShellRect {
  x: number
  y: number
  width: number
  height: number
}

/** 文本槽(标题/副标题/分母/缩放标签):rect + 文案。 */
export interface PdfShellTextSlot extends PdfShellRect {
  text: string
}

export interface PdfShellDisabled {
  prev: boolean
  next: boolean
  zoomOut: boolean
  zoomIn: boolean
  fitWidth: boolean
}

export interface PdfShellLayout {
  vw: number
  vh: number
  phase: PdfSceneState['phase']
  /** 工具栏行数:1 单行(桌面)/ 2 窄屏折行。 */
  rows: 1 | 2
  topbar: PdfShellRect
  back: PdfShellRect
  switchText: PdfShellRect
  title: PdfShellTextSlot
  subtitle: PdfShellTextSlot
  toolbar: PdfShellRect
  prev: PdfShellRect
  pageField: PdfShellRect
  pageDenom: PdfShellTextSlot
  next: PdfShellRect
  zoomOut: PdfShellRect
  zoomLabel: PdfShellTextSlot
  zoomIn: PdfShellRect
  fitWidth: PdfShellRect
  /** 提示条(仅就绪态;链接区在右下角,与顶条文本模式同动作)。 */
  hint: PdfShellRect | null
  hintLink: PdfShellRect | null
  /** 错误条与两按钮(仅错误态)。 */
  error: PdfShellRect | null
  retry: PdfShellRect | null
  errorSwitch: PdfShellRect | null
  disabled: PdfShellDisabled
}

const inRect = (r: PdfShellRect | null, x: number, y: number): boolean =>
  r !== null && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height

/**
 * 壳层布局:全部逻辑 CSS px。顶条 48 高;工具栏桌面单行右锚、窄屏(vw≤560)两行;
 * 提示条贴视口底;错误条居中偏下(场景消息文字居中在 vh/2,条在其下方不遮字)。
 */
export function pdfShellLayout(vw: number, vh: number, state: PdfShellLayoutState): PdfShellLayout {
  const rows: 1 | 2 = vw <= NARROW_MAX_VW ? 2 : 1
  const topbar: PdfShellRect = { x: 0, y: 0, width: vw, height: TOPBAR_H }
  const back: PdfShellRect = { x: 8, y: BTN_Y, width: 44, height: BTN_H }
  const switchText: PdfShellRect = { x: vw - 104, y: BTN_Y, width: 96, height: BTN_H }
  const titleX = back.x + back.width + 12
  const titleWidth = Math.max(0, switchText.x - titleX - 12)
  const title: PdfShellTextSlot = { text: state.title || PDF_DEFAULT_TITLE, x: titleX, y: 7, width: titleWidth, height: 20 }
  const phase = state.phase
  const subtitleText =
    phase === 'loading' ? '加载中…' : `第 ${state.page + 1} / ${state.total || '—'} 页`
  const subtitle: PdfShellTextSlot = { text: subtitleText, x: titleX, y: 27, width: titleWidth, height: 18 }

  const toolbar: PdfShellRect = { x: 0, y: TOOLBAR_Y, width: vw, height: rows === 1 ? TOOLBAR_H1 : TOOLBAR_H2 }
  const row1Y = TOOLBAR_Y + 8
  const row2Y = row1Y + BTN_H + 12
  const prev: PdfShellRect = { x: 12, y: row1Y, width: 44, height: BTN_H }
  const pageField: PdfShellRect = { x: 64, y: row1Y, width: 64, height: BTN_H }
  const pageDenom: PdfShellTextSlot = {
    text: `/ ${state.total || '—'}`,
    x: 134,
    y: row1Y + (BTN_H - 18) / 2,
    width: 40,
    height: 18,
  }
  const next: PdfShellRect = { x: 182, y: row1Y, width: 44, height: BTN_H }
  let zoomOut: PdfShellRect
  let zoomLabel: PdfShellTextSlot
  let zoomIn: PdfShellRect
  let fitWidth: PdfShellRect
  if (rows === 1) {
    // 桌面:右锚排布(右缘距视口右 12)。
    zoomOut = { x: vw - 276, y: row1Y, width: 44, height: BTN_H }
    zoomLabel = { text: pdfZoomLabel(state.zoom, state.fitWidth), x: vw - 224, y: row1Y, width: 64, height: BTN_H }
    zoomIn = { x: vw - 152, y: row1Y, width: 44, height: BTN_H }
    fitWidth = { x: vw - 100, y: row1Y, width: 88, height: BTN_H }
  } else {
    // 窄屏折行:缩放组整体挪到第二行左起。
    zoomOut = { x: 12, y: row2Y, width: 44, height: BTN_H }
    zoomLabel = { text: pdfZoomLabel(state.zoom, state.fitWidth), x: 64, y: row2Y, width: 64, height: BTN_H }
    zoomIn = { x: 136, y: row2Y, width: 44, height: BTN_H }
    fitWidth = { x: 188, y: row2Y, width: 88, height: BTN_H }
  }

  const ready = phase === 'ready'
  const hint: PdfShellRect | null = ready ? { x: 0, y: vh - HINT_H, width: vw, height: HINT_H } : null
  const hintLink: PdfShellRect | null = ready ? { x: vw - 108, y: vh - HINT_H, width: 96, height: HINT_H } : null

  let error: PdfShellRect | null = null
  let retry: PdfShellRect | null = null
  let errorSwitch: PdfShellRect | null = null
  if (phase === 'error') {
    const barW = Math.min(vw - 32, ERROR_BAR_W_MAX)
    const barX = (vw - barW) / 2
    const barY = vh / 2 + 40
    error = { x: barX, y: barY, width: barW, height: ERROR_BAR_H }
    const btnY = barY + ERROR_BTN_Y_OFFSET
    const startX = barX + (barW - (88 + 12 + 132)) / 2
    retry = { x: startX, y: btnY, width: 88, height: BTN_H }
    errorSwitch = { x: startX + 88 + 12, y: btnY, width: 132, height: BTN_H }
  }

  // 禁用规则(旧 DOM 口径):错误态全禁;首页禁上一页、末页禁下一页;
  // 缩放到边界禁对应方向(适应宽度时豁免,缩放值由 fitZoom 接管)。
  const disabled: PdfShellDisabled =
    phase === 'error'
      ? { prev: true, next: true, zoomOut: true, zoomIn: true, fitWidth: true }
      : {
          prev: state.page <= 0,
          next: state.page >= state.total - 1,
          zoomOut: state.zoom <= PDF_ZOOM_MIN && !state.fitWidth,
          zoomIn: state.zoom >= PDF_ZOOM_MAX && !state.fitWidth,
          fitWidth: false,
        }

  return {
    vw,
    vh,
    phase,
    rows,
    topbar,
    back,
    switchText,
    title,
    subtitle,
    toolbar,
    prev,
    pageField,
    pageDenom,
    next,
    zoomOut,
    zoomLabel,
    zoomIn,
    fitWidth,
    hint,
    hintLink,
    error,
    retry,
    errorSwitch,
    disabled,
  }
}

// ---------------------------------------------------------------- 纯函数:命中

/**
 * 命中测试:返回控件节点 id 或 null。口径(单测覆盖):
 * - 禁用按钮命中返回 null(不返回 id,激活处不再判 disabled)。
 * - 错误态只命中错误态按钮(retry/errorSwitch),其余一律 null。
 * - 缩放标签/提示条(链接区以外)/跳页字段区/间隙都不命中;提示条链接区命中
 *   'pdf-switch-text'(与顶条文本模式同动作)。
 */
export function pdfShellHit(layout: PdfShellLayout, x: number, y: number): string | null {
  if (layout.phase === 'error') {
    if (inRect(layout.retry, x, y)) return 'pdf-retry'
    if (inRect(layout.errorSwitch, x, y)) return 'pdf-switch-text-error'
    return null
  }
  if (inRect(layout.back, x, y)) return 'pdf-back'
  if (inRect(layout.switchText, x, y)) return 'pdf-switch-text'
  if (!layout.disabled.prev && inRect(layout.prev, x, y)) return 'pdf-prev'
  if (!layout.disabled.next && inRect(layout.next, x, y)) return 'pdf-next'
  if (!layout.disabled.zoomOut && inRect(layout.zoomOut, x, y)) return 'pdf-zoom-out'
  if (!layout.disabled.zoomIn && inRect(layout.zoomIn, x, y)) return 'pdf-zoom-in'
  if (!layout.disabled.fitWidth && inRect(layout.fitWidth, x, y)) return 'pdf-fit-width'
  if (layout.phase === 'ready' && inRect(layout.hintLink, x, y)) return 'pdf-switch-text'
  return null
}

// ---------------------------------------------------------------- 纯函数:焦点

/**
 * 焦点序:非错误态=顶条(返回→文本模式)→ 工具栏(上一页→下一页→缩小→放大→适应宽度,
 * 禁用剔除)。错误态不画顶条/工具栏(口径见 pdfShellNodes 头注释):只列错误条两按钮
 * (重试→切到文本模式),「切到文本模式」在错误态只出现一次。
 * 不可聚焦节点(缩放标签/提示条/标题/页状态/跳页原生字段/加载/错误消息)永不入序。
 * state 参数为卡片签名兼容项:禁用信息已折叠进 layout,实际不消费。
 */
export function pdfShellFocusOrder(layout: PdfShellLayout, _state?: PdfShellLayoutState): string[] {
  if (layout.phase === 'error') {
    const order: string[] = []
    if (layout.retry) order.push('pdf-retry')
    if (layout.errorSwitch) order.push('pdf-switch-text-error')
    return order
  }
  const order: string[] = ['pdf-back', 'pdf-switch-text']
  if (!layout.disabled.prev) order.push('pdf-prev')
  if (!layout.disabled.next) order.push('pdf-next')
  if (!layout.disabled.zoomOut) order.push('pdf-zoom-out')
  if (!layout.disabled.zoomIn) order.push('pdf-zoom-in')
  if (!layout.disabled.fitWidth) order.push('pdf-fit-width')
  return order
}

const NEXT_FOCUS_KEYS = new Set(['Tab', 'Shift+Tab', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'])

/**
 * 焦点移动(与 comicShellNextFocus 同口径):Tab/→/↓ 向后,Shift+Tab/←/↑ 向前,
 * 首尾循环;current 为 null 或不在序中时 Tab 从头起、Shift+Tab 从尾起;
 * 非移焦键或空序回 null。
 */
export function pdfShellNextFocus(current: string | null, key: string, order: readonly string[]): string | null {
  if (!NEXT_FOCUS_KEYS.has(key) || order.length === 0) return null
  const backward = key === 'Shift+Tab' || key === 'ArrowLeft' || key === 'ArrowUp'
  const idx = current === null ? -1 : order.indexOf(current)
  if (backward) {
    const from = idx < 0 ? order.length : idx
    return order[(from - 1 + order.length) % order.length]
  }
  const from = idx < 0 ? -1 : idx
  return order[(from + 1) % order.length]
}

// ---------------------------------------------------------------- 纯函数:页码解析

/**
 * 跳页输入解析:去首尾空白后须为纯数字且落在 1..total,返回 0 基页码索引;
 * 否则 null('0'、越界、非数字、小数、空串、total≤0 皆 null;前导零宽容)。
 */
export function pdfParsePageInput(value: string, total: number): number | null {
  if (!Number.isFinite(total) || total <= 0) return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  if (!Number.isSafeInteger(n) || n < 1 || n > total) return null
  return n - 1
}

// ---------------------------------------------------------------- 纯函数:语义节点

const slotRect = (s: PdfShellTextSlot): SemanticRect => ({ x: s.x, y: s.y, width: s.width, height: s.height })

const messageBounds = (layout: PdfShellLayout): SemanticRect => {
  const w = Math.min(layout.vw - 32, MESSAGE_BOX_W_MAX)
  return { x: (layout.vw - w) / 2, y: layout.vh / 2 - 28, width: w, height: 56 }
}

export interface PdfShellNodesInput {
  layout: PdfShellLayout
  state: PdfShellLayoutState
  /** 标题覆盖(缺省取 layout.title.text,其已含 state.title || '原版 PDF')。 */
  title?: string
  /** 当前焦点环节点 id(命中节点 states.focused=true)。 */
  focusId?: string | null
}

/**
 * 语义节点(id 与旧 data-testid 同名,t214c 测试会用):
 * 顶条 返回详情/文本模式/标题(heading)/页状态(ready);工具栏 上一页/下一页/
 * −/＋/适应宽度(checked=fitWidth)/缩放标签(status);提示条(ready,status,
 * 文案含「切到文本模式」);加载态 pdf-loading;错误态 pdf-load-error(alert,
 * 文案=消息)+ pdf-retry + pdf-switch-text-error(独立 id,不复用 pdf-switch-text,
 * 保证「只出现一次」)。跳页原生字段不走语义节点(见 pdfPageFieldSpec)。
 */
export function pdfShellNodes(input: PdfShellNodesInput): SemanticNode[] {
  const { layout, state, focusId } = input
  const title = input.title ?? layout.title.text
  const d = layout.disabled
  const button = (id: string, name: string, rect: PdfShellRect, disabled: boolean, extra?: SemanticStates): SemanticNode => ({
    id,
    role: 'button',
    name,
    bounds: rect,
    states: { disabled, ...extra },
  })
  const nodes: SemanticNode[] = []
  if (layout.phase !== 'error') {
    // 错误态不画顶条/工具栏(卡片 t214b.md L26「切到文本模式在语义节点里只出现
    // 一次」+ L37「焦点序只列可聚焦且可见的 id」):错误态 UI=场景消息+错误条,
    // 顶条/工具栏按钮不画、不可聚焦、不可命中,也不出节点。
    nodes.push(
      button('pdf-back', '返回详情', layout.back, false),
      button('pdf-switch-text', '文本模式', layout.switchText, false),
      { id: 'pdf-title', role: 'heading', name: title, bounds: slotRect(layout.title) },
    )
    if (layout.phase === 'ready') {
      nodes.push({ id: 'pdf-page-status', role: 'status', name: layout.subtitle.text, bounds: slotRect(layout.subtitle) })
    }
    nodes.push(
      button('pdf-prev', '上一页', layout.prev, d.prev),
      button('pdf-next', '下一页', layout.next, d.next),
      button('pdf-zoom-out', '−', layout.zoomOut, d.zoomOut),
      button('pdf-zoom-in', '＋', layout.zoomIn, d.zoomIn),
      button('pdf-fit-width', '适应宽度', layout.fitWidth, d.fitWidth, { checked: state.fitWidth }),
      { id: 'pdf-zoom-label', role: 'status', name: pdfZoomLabel(state.zoom, state.fitWidth), bounds: slotRect(layout.zoomLabel) },
    )
    if (layout.phase === 'ready' && layout.hint) {
      nodes.push({ id: 'pdf-original-hint', role: 'status', name: PDF_HINT_TEXT, bounds: layout.hint })
    }
    if (layout.phase === 'loading') {
      nodes.push({ id: 'pdf-loading', role: 'status', name: PDF_LOADING_TEXT, bounds: messageBounds(layout) })
    }
  }
  if (layout.phase === 'error') {
    nodes.push({ id: 'pdf-load-error', role: 'alert', name: state.message, bounds: messageBounds(layout), states: { error: true } })
    if (layout.retry) nodes.push(button('pdf-retry', '重试', layout.retry, false))
    if (layout.errorSwitch) nodes.push(button('pdf-switch-text-error', '切到文本模式', layout.errorSwitch, false))
  }
  if (focusId) {
    const target = nodes.find((n) => n.id === focusId)
    if (target) target.states = { ...(target.states ?? {}), focused: true }
  }
  return nodes
}

// ---------------------------------------------------------------- 纯函数:原生跳页字段

/**
 * 跳页原生字段规格:就绪态 {id 'pdf-page-input', name '跳到页码', kind 'input',
 * rect=layout.pageField, value=String(page+1)};加载/错误态回 null(reader 据此
 * setFields([]) 清空字段)。
 */
export function pdfPageFieldSpec(layout: PdfShellLayout, state: PdfShellLayoutState): NativeFieldSpec | null {
  if (layout.phase !== 'ready') return null
  return {
    id: 'pdf-page-input',
    name: '跳到页码',
    kind: 'input',
    x: layout.pageField.x,
    y: layout.pageField.y,
    width: layout.pageField.width,
    height: layout.pageField.height,
    value: String(state.page + 1),
  }
}

// ---------------------------------------------------------------- PdfShell 类

export interface PdfShellOptions {
  /** 语义注册表(挂载控制器持有,与 SemanticDomLayer 共享)。 */
  registry: SemanticRegistry
  /** 顶条标题(缺省「原版 PDF」)。 */
  title?: string
  /** 顶条返回(Escape 同动作)。 */
  onBack?: () => void
  /** 文本模式(顶条钮与提示条链接同动作)。 */
  onSwitchText?: () => void
  /** 错误态重试(缺省 scene.retry())。 */
  onRetry?: () => void
  /** 跳页提交回调(0 基页码;缺省 scene.setPage)。 */
  onPageInput?: (page: number) => void
  /** 原生字段规格变化(reader 接线 NativeInputLayer.setFields)。 */
  onFieldsChange?: (specs: NativeFieldSpec[]) => void
}

/** 壳层对外状态 = 场景状态 + 焦点/缩放标签/行数。 */
export interface PdfShellStateView extends PdfSceneState {
  focus: string | null
  zoomLabel: string
  rows: 1 | 2
}

const ARROW_KEYS = new Set(['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'])
const ACTIVATE_KEYS = new Set(['Enter', ' ', 'Spacebar'])

/**
 * PDF 壳层:包裹 PdfScene 的 RenderScene。场景负责页面画面与加载/错误消息文字,
 * 壳层负责控件绘制、语义节点与输入路由;未命中控件的指针/滚轮输入原样透传场景。
 * 原生输入字段不由壳层持有:壳层产规格(pdfPageFieldSpec)与提交解析(commitPageInput),
 * reader 负责 NativeInputLayer 生命周期与 change/Enter 委托。
 */
export class PdfShell implements RenderScene {
  readonly id = 'pdf-shell'
  private readonly scene: PdfScene
  private readonly opts: PdfShellOptions
  private fonts: FontManager | null = null
  private uiText: UiTextRenderer | null = null
  private env: SceneEnv | null = null
  private layout: PdfShellLayout | null = null
  private focusId: string | null = null
  private lastNodeSig = ''
  private lastFieldSig = ''
  // ---- #t216c 状态条/提示(共享组件;工具栏之下、底部提示条之上)----
  private statusRows: ReaderStatusRow[] = []
  private readonly statusStack = new ReaderStatusStack({ onChange: () => this.requestFrame() })

  constructor(scene: PdfScene, opts: PdfShellOptions) {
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
    this.syncFields()
    env.requestFrame()
  }

  unmount(): void {
    // 先清原生字段(字段 DOM 由 reader 的层持有,壳层只发空规格)。
    this.fireFieldsChange([])
    this.uiText = null
    this.fonts = null
    this.env = null
    this.layout = null
    this.focusId = null
    this.lastNodeSig = ''
    this.lastFieldSig = ''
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
    // #t216c 状态条:画在页面/顶条/工具栏之上(工具栏之下区域)。
    this.relayoutStatus()
    if (this.statusRows.length > 0 && this.uiText) {
      drawReaderStatusRows(env, this.statusRows, this.uiText)
    }
    this.syncRegistry()
    this.syncFields()
  }

  /** #t214b:场景状态异步转换(首次就绪/切页/缩放/retry 成功)时立即同步节点与字段规格。
   *  renderer 在 ready 后可能停止排帧(按需渲染),不等下一帧 draw 的话原生字段与语义
   *  DOM 会晚一帧——E2E 在 waitScene(ready) 后立即读字段会竞态。签名门控下重复调用无害。 */
  onSceneSynced(): void {
    if (!this.env) return
    this.layout = this.computeLayout(this.env.width, this.env.height)
    this.syncRegistry()
    this.syncFields()
    this.requestFrame()
  }

  isAnimating(): boolean {
    return this.scene.isAnimating?.() ?? false
  }

  // ---- 对外 API(冒烟页/挂载控制器用)----

  /** 当前语义节点(与 registry 同步;未挂载回 [])。 */
  nodes(): SemanticNode[] {
    if (!this.env) return []
    const state = this.layoutState()
    const layout = pdfShellLayout(this.env.width, this.env.height, state)
    return [...pdfShellNodes({ layout, state, focusId: this.focusId }), ...readerStatusNodes(this.statusRows, this.focusId)]
  }

  /** 当前焦点序(可聚焦控件 id 列表;未挂载回 [])。 */
  focusOrder(): string[] {
    if (!this.env) return []
    const state = this.layoutState()
    return [...pdfShellFocusOrder(pdfShellLayout(this.env.width, this.env.height, state), state), ...readerStatusFocusIds(this.statusRows)]
  }

  // ---- #t216c 状态条 API(控制器/App 接线;句柄 setStatus/showToast 委托到这里)----

  /** 常驻状态(null = 清空;多条同显用 setStatuses)。 */
  setStatus(status: ReaderStatusSpec | null): void {
    this.statusStack.setStatus(status)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 常驻状态整批替换(章节错误/媒体回退/低对比可同显;顺序即布局顺序)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void {
    this.statusStack.setStatuses(specs)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 瞬时提示 toast(autoDismissMs 到期自动消失;新 toast 替换旧 toast)。 */
  showToast(status: ReaderStatusSpec): void {
    this.statusStack.showToast(status)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null } {
    return this.statusStack.view()
  }

  /** 状态行布局重算(工具栏之下;底部提示条让位)。 */
  private relayoutStatus(): void {
    if (!this.env || !this.layout) {
      this.statusRows = []
      return
    }
    const topInset = this.layout.toolbar.y + this.layout.toolbar.height + 8
    const bottomInset = this.layout.hint ? this.layout.hint.height : 0
    const measure = makeReaderStatusMeasure(this.uiText ? (s: string) => this.uiText!.measure(s, STATUS_FONT) : null)
    this.statusRows = readerStatusRows(
      this.env.width,
      this.env.height,
      { top: topInset, bottom: bottomInset, left: 0, right: 0 },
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

  /** 场景状态 + 焦点/缩放标签/行数(壳层观测口径)。 */
  statePublic(): PdfShellStateView {
    const st = this.scene.statePublic()
    return { ...st, focus: this.focusId, zoomLabel: pdfZoomLabel(st.zoom, st.fitWidth), rows: this.layout?.rows ?? 1 }
  }

  get focus(): string | null {
    return this.focusId
  }

  /**
   * 原生跳页字段提交:解析整数;合法且 1..total → 跳转(onPageInput 优先,缺省
   * scene.setPage,场景 onPage 回调照旧触发);非法回 false(调用方恢复显示,不抛)。
   */
  commitPageInput(rawValue: string): boolean {
    const st = this.scene.statePublic()
    const page = pdfParsePageInput(rawValue, st.total)
    if (page === null) return false
    if (this.opts.onPageInput) {
      this.callVoid(() => this.opts.onPageInput?.(page))
    } else {
      this.scene.setPage(page)
    }
    this.requestFrame()
    return true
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
    // #t216c 状态条命中优先于壳层控件(条在内容之上):动作 → 立即激活并聚焦;条背景 → 吞掉。
    const stHit = readerStatusHit(this.statusRows, ev.x, ev.y)
    if (stHit) {
      if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
        if (stHit.part === 'action') {
          this.focusId = readerStatusNodeIds(stHit.rowIndex).action
          this.activateStatusAction(stHit.rowIndex)
        }
        this.requestFrame()
      }
      return
    }
    const hit = pdfShellHit(layout, ev.x, ev.y)
    if (hit !== null) {
      if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
        this.focusId = hit
        this.activate(hit)
        this.requestFrame()
      }
      return // 命中控件的指针事件一律吞掉(不穿透场景)
    }
    this.scene.onInput?.(ev)
  }

  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type !== 'keydown') return false
    if (ev.key === 'Tab' || ev.key === 'Escape') return true
    const order = this.layout ? pdfShellFocusOrder(this.layout) : []
    if (this.focusId !== null && order.includes(this.focusId)) {
      if (ARROW_KEYS.has(ev.key)) return true
      if (ACTIVATE_KEYS.has(ev.key)) return true
    }
    return false
  }

  // ---- 内部:状态与同步 ----

  private layoutState(): PdfShellLayoutState {
    return { ...this.scene.statePublic(), title: this.opts.title }
  }

  private computeLayout(vw: number, vh: number): PdfShellLayout {
    return pdfShellLayout(vw, vh, this.layoutState())
  }

  private buildNodes(layout: PdfShellLayout): SemanticNode[] {
    // #t216c registry.reset 全量重建口径:状态节点并入 buildNodes(否则被 reset 清掉)。
    return [...pdfShellNodes({ layout, state: this.layoutState(), focusId: this.focusId }), ...readerStatusNodes(this.statusRows, this.focusId)]
  }

  /** 语义集合仅在节点签名变化时写 registry(batch 合并为一次通知,照 comic-shell)。 */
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

  /** 原生字段规格仅在签名变化时外发(native 层自带聚焦/组合保护,不覆盖未提交文本)。 */
  private syncFields(): void {
    if (!this.layout) return
    const spec = pdfPageFieldSpec(this.layout, this.layoutState())
    const specs: NativeFieldSpec[] = spec ? [spec] : []
    const sig = JSON.stringify(specs)
    if (sig === this.lastFieldSig) return
    this.lastFieldSig = sig
    this.fireFieldsChange(specs)
  }

  private fireFieldsChange(specs: NativeFieldSpec[]): void {
    if (!this.opts.onFieldsChange) return
    try {
      this.opts.onFieldsChange(specs)
    } catch {
      /* 外部回调异常不影响壳层 */
    }
  }

  private callVoid(fn: (() => void) | undefined): void {
    if (!fn) return
    try {
      fn()
    } catch {
      /* 外部回调异常不影响壳层 */
    }
  }

  private requestFrame(): void {
    this.env?.requestFrame()
  }

  // ---- 内部:键盘 ----

  private handleKey(ev: Extract<RenderInputEvent, { type: 'keydown' }>): void {
    const key = ev.key
    const layout = this.layout
    const order = layout
      ? [...pdfShellFocusOrder(layout), ...readerStatusFocusIds(this.statusRows)]
      : []
    if (key === 'Escape') {
      this.callVoid(this.opts.onBack)
      this.requestFrame()
      return
    }
    if (key === 'Tab') {
      this.focusId = pdfShellNextFocus(this.focusId, ev.shiftKey ? 'Shift+Tab' : 'Tab', order)
      this.requestFrame()
      return
    }
    if (ARROW_KEYS.has(key)) {
      if (this.focusId !== null && order.includes(this.focusId)) {
        this.focusId = pdfShellNextFocus(this.focusId, key, order)
        this.requestFrame()
        return
      }
      this.scene.onInput?.(ev) // 焦点环未激活:方向键透传场景(场景忽略键盘,无副作用)
      return
    }
    if (ACTIVATE_KEYS.has(key)) {
      if (this.focusId !== null && order.includes(this.focusId)) {
        this.activate(this.focusId)
        this.requestFrame()
        return
      }
      this.scene.onInput?.(ev)
      return
    }
    this.scene.onInput?.(ev)
  }

  // ---- 内部:激活 ----

  private activate(id: string): void {
    const layout = this.layout
    if (!layout) return
    // #t216c 状态条动作按钮(reader-status-action*):激活外部回调。
    const stRow = readerStatusActionRowId(id)
    if (stRow >= 0) {
      this.activateStatusAction(stRow)
      return
    }
    switch (id) {
      case 'pdf-back':
        this.callVoid(this.opts.onBack)
        break
      case 'pdf-switch-text':
      case 'pdf-switch-text-error':
        this.callVoid(this.opts.onSwitchText)
        break
      case 'pdf-prev':
        if (!layout.disabled.prev) this.scene.stepPage(-1)
        break
      case 'pdf-next':
        if (!layout.disabled.next) this.scene.stepPage(1)
        break
      case 'pdf-zoom-out':
        if (!layout.disabled.zoomOut) this.scene.stepZoom(-PDF_ZOOM_STEP)
        break
      case 'pdf-zoom-in':
        if (!layout.disabled.zoomIn) this.scene.stepZoom(PDF_ZOOM_STEP)
        break
      case 'pdf-fit-width':
        if (!layout.disabled.fitWidth) this.scene.toggleFitWidth()
        break
      case 'pdf-retry':
        if (this.opts.onRetry) this.callVoid(this.opts.onRetry)
        else this.scene.retry()
        break
      default:
        break
    }
    this.requestFrame()
  }

  // ---- 内部:绘制 ----

  private drawOverlay(env: SceneEnv, layout: PdfShellLayout): void {
    const uiText = this.uiText
    if (!uiText) return
    const { vw } = layout
    const st = this.layoutState()
    if (layout.phase !== 'error') {
      // ---- 顶条渐变(黑自上而下淡出,与 comic-shell 同风格)----
      const bandH = Math.ceil(TOPBAR_H / TOPBAR_BANDS)
      for (let i = 0; i < TOPBAR_BANDS; i++) {
        env.draw.rect(0, i * bandH, vw, bandH, [0, 0, 0, 255], 0.65 * (1 - i / TOPBAR_BANDS))
      }
      // ---- 顶条控件 ----
      this.drawButton(env, uiText, layout.back, '返回', false, 14)
      this.drawButton(env, uiText, layout.switchText, '文本模式', false, 14)
      uiText.drawText(env, layout.title.text, layout.title.x, layout.title.y, 14, TITLE_TEXT)
      uiText.drawText(env, layout.subtitle.text, layout.subtitle.x, layout.subtitle.y, 12, SECONDARY_TEXT)
      // ---- 工具栏 ----
      this.drawButton(env, uiText, layout.prev, '上一页', layout.disabled.prev, 14)
      // 跳页区:原生 <input> 自身即控件(壳层不画输入框底),旁边画分母。
      uiText.drawText(env, layout.pageDenom.text, layout.pageDenom.x, layout.pageDenom.y, 12, SECONDARY_TEXT)
      this.drawButton(env, uiText, layout.next, '下一页', layout.disabled.next, 14)
      this.drawButton(env, uiText, layout.zoomOut, '−', layout.disabled.zoomOut, 16)
      this.drawTextCentered(
        env,
        uiText,
        pdfZoomLabel(st.zoom, st.fitWidth),
        layout.zoomLabel.x + layout.zoomLabel.width / 2,
        layout.zoomLabel.y + (layout.zoomLabel.height - 13) / 2,
        13,
        SECONDARY_TEXT,
      )
      this.drawButton(env, uiText, layout.zoomIn, '＋', layout.disabled.zoomIn, 16)
      this.drawButton(env, uiText, layout.fitWidth, '适应宽度', layout.disabled.fitWidth, 14)
      // ---- 提示条(仅就绪态;正文 + 链接钮)----
      if (layout.phase === 'ready' && layout.hint && layout.hintLink) {
        env.draw.rect(layout.hint.x, layout.hint.y, layout.hint.width, layout.hint.height, [0, 0, 0, 255], 0.55)
        uiText.drawText(env, PDF_HINT_MAIN, layout.hint.x + 16, layout.hint.y + (layout.hint.height - 13) / 2, 13, SECONDARY_TEXT)
        this.drawTextCentered(
          env,
          uiText,
          PDF_HINT_LINK,
          layout.hintLink.x + layout.hintLink.width / 2,
          layout.hintLink.y + (layout.hintLink.height - 13) / 2,
          13,
          LINK_TEXT,
        )
      }
    }
    // ---- 错误条与按钮(消息文字由场景居中画,壳层不重复)----
    if (layout.error && layout.retry && layout.errorSwitch) {
      env.draw.roundRect(layout.error.x, layout.error.y, layout.error.width, layout.error.height, 10, ERROR_BAR_BG, 0.96)
      this.drawButton(env, uiText, layout.retry, '重试', false, 14)
      this.drawButton(env, uiText, layout.errorSwitch, '切到文本模式', false, 14)
    }
    // ---- 焦点环 ----
    if (this.focusId) {
      const node = this.buildNodes(layout).find((n) => n.id === this.focusId)
      if (node?.bounds) this.drawFocusRing(env, node.bounds)
    }
    uiText.flushQuads(env)
  }

  private drawButton(env: SceneEnv, uiText: UiTextRenderer, rect: PdfShellRect, text: string, disabled: boolean, fontSize: number): void {
    env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, 10, BUTTON_BG, disabled ? 0.04 : 0.1)
    this.drawTextCentered(
      env,
      uiText,
      text,
      rect.x + rect.width / 2,
      rect.y + (rect.height - fontSize) / 2,
      fontSize,
      disabled ? SECONDARY_TEXT : TITLE_TEXT,
    )
  }

  private drawTextCentered(env: SceneEnv, uiText: UiTextRenderer, text: string, cx: number, yTop: number, fontSize: number, color: string): void {
    const w = uiText.measure(text, fontSize)
    uiText.drawText(env, text, cx - w / 2, yTop, fontSize, color)
  }

  private drawFocusRing(env: SceneEnv, rect: SemanticRect): void {
    const p = 3
    const t = 2
    env.draw.rect(rect.x - p, rect.y - p, rect.width + p * 2, t, FOCUS_RING, 1)
    env.draw.rect(rect.x - p, rect.y + rect.height + p - t, rect.width + p * 2, t, FOCUS_RING, 1)
    env.draw.rect(rect.x - p, rect.y - p, t, rect.height + p * 2, FOCUS_RING, 1)
    env.draw.rect(rect.x + rect.width + p - t, rect.y - p, t, rect.height + p * 2, FOCUS_RING, 1)
  }
}
