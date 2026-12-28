// audio-scene.ts — 音频阅读 GPU 渲染层(纯逻辑 + AudioScene 场景)。
//
// 规格 #194 子票 #215 第一张卡 t215a。把旧 AudioReader.vue + MediaControls.vue 的
// 控件画到 GPU(Primitives/UiTextRenderer),语义节点与原生字段规格由 audio-shell.ts
// 产出、AudioShell 交给 SemanticDomLayer / NativeInputLayer。
//
// 硬约束(卡片「起点/教训」):
// - 本文件会被 esbuild 打进 dist/test(单测导入纯函数),**不得 import 流媒体播放库 / Vite 专有 API、
//   不得在模块顶层碰 DOM**(document/window 只在 AudioScene 实例方法里、且仅经 env 间接使用)。
// - 语义 role 无 link/slider:链接用 button、进度条用 status(见 audio-shell.ts 的节点 role)。
// - 文案逐字对齐旧 AudioReader(全角括号冒号),常量集中在本文件导出。
// - 时间格式与 MediaControls 一致:m:ss / h:mm:ss,非有限或负 → '0:00',floor 夹整秒。
// - 媒体判定正则与旧 AudioReader.vue 逐字一致。

import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
import type { RGBA, RenderInputEvent, RenderScene, SceneEnv } from './types'
import {
  AUDIO_STOP_CHOICES,
  audioRemainingLabel,
  type AudioStopChoice,
} from '../../core/reader/audio-timer'

// ---------------------------------------------------------------------------
// 文案常量(逐字对齐旧 AudioReader.vue / MediaControls.vue)
// ---------------------------------------------------------------------------

/** 加载失败前缀;错误节点 name = 此前缀 + 源地址。 */
export const AUDIO_ERROR_PREFIX = '音频加载失败（代理播放失败或网络异常）：'
/** 外部播放器(网页)提示。 */
export const AUDIO_EXTERNAL_TEXT = '该源返回的是网页播放器，无法内嵌播放。'
/** 错误态「在浏览器打开」链接按钮文案。 */
export const AUDIO_OPEN_LINK = '在浏览器打开'
/** 外部态「在浏览器打开播放页」链接按钮文案。 */
export const AUDIO_OPEN_EXTERNAL_LINK = '在浏览器打开播放页'
/** 空态(无音频地址)文案。 */
export const AUDIO_EMPTY_TEXT = '没有可用的音频地址'
/** 加载中文案。 */
export const AUDIO_LOADING_TEXT = '加载中…'

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type AudioPhase = 'loading' | 'ready' | 'error' | 'external' | 'empty'

/** 渲染层状态(控制器每帧/事件后 setState;AudioScene/AudioShell 共读)。 */
export interface AudioSceneState {
  phase: AudioPhase
  playing: boolean
  current: number
  duration: number
  rate: number
  stopChoice: AudioStopChoice
  /** 定时停止是否激活(激活才出 remaining/stop-cancel/timer-notice)。 */
  timerActive: boolean
  /** 剩余文案(已含「剩余 」前缀,如 '剩余 00:59');非激活为空串。 */
  remaining: string
  /** 定时提示(如 '定时停止已开始');无则空串。 */
  timerNotice: string
  /** 错误文案(= AUDIO_ERROR_PREFIX + 源);非错误态为空串。 */
  errorText: string
  /** 当前源地址(语义/链接用)。 */
  sourceHref: string
  /** 是否本地源(决定「本地/在线」徽标)。 */
  local: boolean
  title: string
  bookName: string
  /** 当前焦点语义 id(壳层维护;此处透传供 statePublic)。 */
  focused: string | null
}

export interface AudioRect {
  x: number
  y: number
  width: number
  height: number
}

/** 布局矩形图:常驻项(card/cover/bookName/title/sourceBadge)非空,条件项可空。 */
export interface AudioSceneLayout {
  /** 顶条返回按钮(#t216e;常驻,所有相位都在——错误/外部/空态也要能返回)。 */
  back: AudioRect
  card: AudioRect
  cover: AudioRect
  bookName: AudioRect
  title: AudioRect
  sourceBadge: AudioRect
  controls: AudioRect | null
  prev: AudioRect | null
  toggle: AudioRect | null
  next: AudioRect | null
  timeCurrent: AudioRect | null
  timeTotal: AudioRect | null
  progress: AudioRect | null
  stopField: AudioRect | null
  rateField: AudioRect | null
  remaining: AudioRect | null
  stopCancel: AudioRect | null
  timerNotice: AudioRect | null
  errorText: AudioRect | null
  openLink: AudioRect | null
  externalText: AudioRect | null
  externalLink: AudioRect | null
  message: AudioRect | null
}

export interface AudioSceneCallbacks {
  /** 进度条拖动中(秒)。 */
  onSeek?: (seconds: number) => void
  /** 进度条拖动结束(秒)。 */
  onSeekEnd?: (seconds: number) => void
}

// ---------------------------------------------------------------------------
// 纯函数:格式化 / 媒体判定
// ---------------------------------------------------------------------------

/** 时间格式:m:ss(<1h)/ h:mm:ss(≥1h);非有限或负 → '0:00';floor 夹整秒。 */
export function audioFormatTime(seconds: number): string {
  const n = Number(seconds)
  if (!Number.isFinite(n) || n < 0) return '0:00'
  const total = Math.floor(n)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`
  return `${m}:${ss}`
}

/** 倍速档位文案:`${r}×`(1 → '1×' 非 '1.0×')。 */
export function audioRateLabel(rate: number): string {
  return `${rate}×`
}

/** 定时停止档位文案(取 AUDIO_STOP_CHOICES label;未知档回退非空)。 */
export function audioStopLabel(choice: string): string {
  const found = AUDIO_STOP_CHOICES.find((c) => c.value === choice)
  if (found) return found.label
  return String(choice ?? '')
}

/** 源类型徽标:本地 / 在线。 */
export function audioSourceLabel(local: boolean): string {
  return local ? '本地' : '在线'
}

/** 剩余文案:`剩余 mm:ss`(复用 core audioRemainingLabel)。 */
export function audioRemainingText(ms: number): string {
  return `剩余 ${audioRemainingLabel(ms)}`
}

const MEDIA_EXT_RE = /\.(m3u8|mp3|m4a|aac|ogg|wav|flac)(\?|#|$)/i

/** 是否像媒体地址(扩展名正则逐字旧 AudioReader;大小写/query/hash 容错)。 */
export function audioLooksLikeMedia(src: string | null | undefined): boolean {
  return MEDIA_EXT_RE.test(src ?? '')
}

/** 是否 m3u8 流地址(query/hash 容错);控制器据此挂流媒体引擎。 */
export function audioIsM3u8(src: string | null | undefined): boolean {
  return /\.m3u8(\?|#|$)/i.test(src ?? '')
}

/** 仅外部播放器:非媒体且命中 /player? / jx. / vodplay。 */
export function audioExternalOnly(src: string | null | undefined): boolean {
  const s = src ?? ''
  if (!s) return false
  if (audioLooksLikeMedia(s)) return false
  return /\/player\?|jx\.|vodplay/i.test(s)
}

// ---------------------------------------------------------------------------
// 纯函数:布局
// ---------------------------------------------------------------------------

const PAD = 20
const GAP = 14
const TAP = 44
const BOOK_H = 24
const TITLE_H = 26
const BADGE_H = 24
const INFO_GAP = 6
const LABEL_H = 18
const LABEL_GAP = 4
const FIELD_GAP = 16
const TRANSPORT_GAP = 18
const TIME_W = 52
const PROGRESS_ROW_H = TAP
const PROGRESS_GAP = 12
const NOTICE_H = 22
const MSG_H = 24
const LINK_H = TAP

// #t216e 顶条返回按钮(视口左上;常驻)。44×44 命中面,与卡片信息头不重叠:
// 卡片整体让出顶部带(见 audioLayout topLimit),窄屏 320/390 不溢出。
const BACK_X = 12
const BACK_Y = 12
const BACK_SIZE = 44
const BACK_GAP = 8

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/**
 * 文本锚点(纯函数,与 ui-text.ts drawText 的 align 语义配套)。
 * drawText 的 x 参数是「对齐边」而非矩形左缘:left=左缘、center=中心、right=右缘。
 * 把矩形左缘 rect.x 传给 align:'right' 会让文本整体左移、压住进度条右缘
 * (#194 规格 #215 t215d 复核:总时长文本)。left → rect.x;
 * center → rect.x + rect.width / 2;right → rect.x + rect.width。
 */
export function audioTextAnchor(rect: AudioRect, align: 'left' | 'center' | 'right'): number {
  if (align === 'center') return rect.x + rect.width / 2
  if (align === 'right') return rect.x + rect.width
  return rect.x
}

/**
 * 计算音频卡片布局。宽屏(vw≥720)封面居左、信息右列;窄屏封面居中置顶、信息在下。
 * error/external/empty 隐藏传输/字段(对应矩形 null),只留信息头 + 消息区。
 * loading 传输在(进度不可拖由 AudioScene 处理)、字段供给、加 loading 消息。
 */
export function audioLayout(vw: number, vh: number, state: AudioSceneState): AudioSceneLayout {
  const phase = state.phase
  const wide = vw >= 720
  let cardW = wide ? Math.min(720, vw - 48) : Math.min(vw - 32, 560)
  if (!Number.isFinite(cardW) || cardW < 200) cardW = Math.max(160, Math.min(vw - 16, 200))
  const cardX = Math.round((vw - cardW) / 2)
  const innerX = cardX + PAD
  const innerW = cardW - PAD * 2

  const showTransport = phase === 'ready' || phase === 'loading'
  const showFields = phase === 'ready' || phase === 'loading'
  const showTimerUI = showTransport && state.timerActive
  const showRemaining = showTimerUI && state.remaining !== ''
  const showCancel = showTimerUI
  const showNotice = showTransport && state.timerNotice !== ''
  const isError = phase === 'error'
  const isExternal = phase === 'external'
  const isEmpty = phase === 'empty'
  const isLoading = phase === 'loading'
  const showMessage = isError || isExternal || isEmpty || isLoading

  const coverSize = wide ? 96 : 72
  const infoH = BOOK_H + INFO_GAP + TITLE_H + INFO_GAP + BADGE_H
  const headerH = wide ? Math.max(coverSize, infoH) : coverSize + 12 + infoH
  const transportH = 56
  const fieldsRowH = LABEL_H + LABEL_GAP + TAP

  // 内容总高(不含卡片 padding)
  let contentH = headerH
  if (showTransport) contentH += GAP + transportH + GAP + PROGRESS_ROW_H
  if (showFields) contentH += GAP + fieldsRowH
  if (showNotice) contentH += GAP + NOTICE_H
  if (showRemaining || showCancel) contentH += GAP + TAP
  if (showMessage && (isError || isExternal)) contentH += GAP + MSG_H + 10 + LINK_H
  if (showMessage && isEmpty) contentH += GAP + MSG_H
  if (showMessage && isLoading) contentH += GAP + MSG_H

  const marginY = 12
  // #t216e 顶条返回按钮占顶部带(视口左上);卡片在其下居中/收高,不与返回钮重叠。
  const back: AudioRect = { x: BACK_X, y: BACK_Y, width: BACK_SIZE, height: BACK_SIZE }
  const topLimit = BACK_Y + BACK_SIZE + BACK_GAP
  const availH = Math.max(40, vh - topLimit - marginY)
  let cardH = PAD * 2 + contentH
  if (cardH > availH) cardH = Math.max(120, availH)
  let cardY = topLimit + Math.round((availH - cardH) / 2)
  if (cardY < topLimit) cardY = topLimit

  const card: AudioRect = { x: cardX, y: cardY, width: cardW, height: cardH }
  let y = cardY + PAD

  // ---- 头部 ----
  let cover: AudioRect
  let bookName: AudioRect
  let title: AudioRect
  let sourceBadge: AudioRect
  if (wide) {
    const coverY = y + (headerH - coverSize) / 2
    cover = { x: innerX, y: coverY, width: coverSize, height: coverSize }
    const infoX = innerX + coverSize + 16
    const infoW = innerW - coverSize - 16
    let iy = y + (headerH - infoH) / 2
    bookName = { x: infoX, y: iy, width: infoW, height: BOOK_H }
    iy += BOOK_H + INFO_GAP
    title = { x: infoX, y: iy, width: infoW, height: TITLE_H }
    iy += TITLE_H + INFO_GAP
    sourceBadge = { x: infoX, y: iy, width: infoW, height: BADGE_H }
  } else {
    cover = { x: Math.round(innerX + (innerW - coverSize) / 2), y: y, width: coverSize, height: coverSize }
    y += coverSize + 12
    bookName = { x: innerX, y: y, width: innerW, height: BOOK_H }
    y += BOOK_H + INFO_GAP
    title = { x: innerX, y: y, width: innerW, height: TITLE_H }
    y += TITLE_H + INFO_GAP
    sourceBadge = { x: innerX, y: y, width: innerW, height: BADGE_H }
  }
  y = cardY + PAD + headerH

  // ---- 传输行 ----
  let controls: AudioRect | null = null
  let prev: AudioRect | null = null
  let toggle: AudioRect | null = null
  let next: AudioRect | null = null
  if (showTransport) {
    y += GAP
    const rowY = y
    const btnSize = TAP
    const toggleSize = 56
    const totalW = btnSize * 2 + toggleSize + TRANSPORT_GAP * 2
    let bx = Math.round(innerX + (innerW - totalW) / 2)
    prev = { x: bx, y: rowY + (transportH - btnSize) / 2, width: btnSize, height: btnSize }
    bx += btnSize + TRANSPORT_GAP
    toggle = { x: bx, y: rowY + (transportH - toggleSize) / 2, width: toggleSize, height: toggleSize }
    bx += toggleSize + TRANSPORT_GAP
    next = { x: bx, y: rowY + (transportH - btnSize) / 2, width: btnSize, height: btnSize }
    controls = { x: innerX, y: rowY, width: innerW, height: transportH }
    y = rowY + transportH
  }

  // ---- 进度行 ----
  let timeCurrent: AudioRect | null = null
  let timeTotal: AudioRect | null = null
  let progress: AudioRect | null = null
  if (showTransport) {
    y += GAP
    const rowY = y
    const timeY = rowY + (PROGRESS_ROW_H - 20) / 2
    timeCurrent = { x: innerX, y: timeY, width: TIME_W, height: 20 }
    timeTotal = { x: innerX + innerW - TIME_W, y: timeY, width: TIME_W, height: 20 }
    const trackX = innerX + TIME_W + PROGRESS_GAP
    const trackW = innerW - TIME_W * 2 - PROGRESS_GAP * 2
    progress = { x: trackX, y: rowY + (PROGRESS_ROW_H - 20) / 2, width: trackW, height: 20 }
    y = rowY + PROGRESS_ROW_H
  }

  // ---- 字段行(定时 / 倍速;原生 <select> 由 NativeInputLayer 叠加,这里画框+标签)----
  let stopField: AudioRect | null = null
  let rateField: AudioRect | null = null
  if (showFields) {
    y += GAP
    const rowY = y
    const selectY = rowY + LABEL_H + LABEL_GAP
    const fieldW = Math.floor((innerW - FIELD_GAP) / 2)
    const fieldW2 = innerW - fieldW - FIELD_GAP
    stopField = { x: innerX, y: selectY, width: fieldW, height: TAP }
    rateField = { x: innerX + fieldW + FIELD_GAP, y: selectY, width: fieldW2, height: TAP }
    y = selectY + TAP
  }

  // ---- 定时提示 ----
  let timerNotice: AudioRect | null = null
  if (showNotice) {
    y += GAP
    timerNotice = { x: innerX, y: y, width: innerW, height: NOTICE_H }
    y += NOTICE_H
  }

  // ---- 剩余 + 取消 ----
  let remaining: AudioRect | null = null
  let stopCancel: AudioRect | null = null
  if (showRemaining || showCancel) {
    y += GAP
    const rowY = y
    const cancelW = 64
    if (showRemaining && showCancel) {
      remaining = { x: innerX, y: rowY + (TAP - 22) / 2, width: innerW - cancelW - 12, height: 22 }
      stopCancel = { x: innerX + innerW - cancelW, y: rowY, width: cancelW, height: TAP }
    } else if (showRemaining) {
      remaining = { x: innerX, y: rowY + (TAP - 22) / 2, width: innerW, height: 22 }
    } else {
      stopCancel = { x: innerX + innerW - cancelW, y: rowY, width: cancelW, height: TAP }
    }
    y = rowY + TAP
  }

  // ---- 消息区(error / external / empty / loading)----
  let errorText: AudioRect | null = null
  let openLink: AudioRect | null = null
  let externalText: AudioRect | null = null
  let externalLink: AudioRect | null = null
  let message: AudioRect | null = null
  if (showMessage) {
    y += GAP
    if (isError) {
      errorText = { x: innerX, y: y, width: innerW, height: MSG_H }
      y += MSG_H + 10
      const linkW = Math.min(innerW, 168)
      openLink = { x: Math.round(innerX + (innerW - linkW) / 2), y: y, width: linkW, height: LINK_H }
      y += LINK_H
    } else if (isExternal) {
      externalText = { x: innerX, y: y, width: innerW, height: MSG_H }
      y += MSG_H + 10
      const linkW = Math.min(innerW, 216)
      externalLink = { x: Math.round(innerX + (innerW - linkW) / 2), y: y, width: linkW, height: LINK_H }
      y += LINK_H
    } else if (isEmpty || isLoading) {
      message = { x: innerX, y: y, width: innerW, height: MSG_H }
      y += MSG_H
    }
  }

  return {
    back,
    card,
    cover,
    bookName,
    title,
    sourceBadge,
    controls,
    prev,
    toggle,
    next,
    timeCurrent,
    timeTotal,
    progress,
    stopField,
    rateField,
    remaining,
    stopCancel,
    timerNotice,
    errorText,
    openLink,
    externalText,
    externalLink,
    message,
  }
}

// ---------------------------------------------------------------------------
// 纯函数:命中 / 焦点 / 步进
// ---------------------------------------------------------------------------

export type AudioShellHitId =
  | 'back'
  | 'prev'
  | 'toggle'
  | 'next'
  | 'seek'
  | 'stop-cancel'
  | 'open-link'
  | 'external-link'

function insideRect(r: AudioRect | null, x: number, y: number): boolean {
  return !!r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
}

/** 命中测试:返回优先(#t216e,顶条左上常驻);按钮/进度返回语义 id;字段区与空白返回 null(字段交给 NativeInputLayer)。 */
export function audioShellHit(layout: AudioSceneLayout, x: number, y: number): AudioShellHitId | null {
  if (insideRect(layout.back, x, y)) return 'back'
  if (insideRect(layout.prev, x, y)) return 'prev'
  if (insideRect(layout.toggle, x, y)) return 'toggle'
  if (insideRect(layout.next, x, y)) return 'next'
  if (insideRect(layout.stopCancel, x, y)) return 'stop-cancel'
  if (insideRect(layout.openLink, x, y)) return 'open-link'
  if (insideRect(layout.externalLink, x, y)) return 'external-link'
  if (insideRect(layout.progress, x, y)) return 'seek'
  return null
}

/** 进度条比例:夹 0..1。 */
export function audioSeekRatio(layout: AudioSceneLayout, x: number): number {
  const p = layout.progress
  if (!p || p.width <= 0) return 0
  return clamp((x - p.x) / p.width, 0, 1)
}

/** 键盘步进 ±5s,夹 0..duration;current 非有限 → 0+delta。 */
export function audioSeekStep(current: number, delta: number, duration: number): number {
  const cur = Number.isFinite(current) ? current : 0
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (dur <= 0) return 0
  return clamp(cur + delta, 0, dur)
}

/**
 * 焦点顺序(可见控件,语义 id;#t216e 返回节点首位,所有相位常驻)。
 * 就绪/加载:back → prev → toggle → next → progress → stop → rate;定时激活追加 stop-cancel。
 * 错误:back → audio-link;外部:back → audio-external-link;空:仅 back。
 */
export function audioShellFocusOrder(layout: AudioSceneLayout, state: AudioSceneState): string[] {
  // #t216e 返回节点焦点序首位(与 comic-back/pdf-back 一致;所有相位都在,错误/外部/空态也能返回)。
  if (state.phase === 'error') return layout.openLink ? ['audio-back', 'audio-link'] : ['audio-back']
  if (state.phase === 'external') return layout.externalLink ? ['audio-back', 'audio-external-link'] : ['audio-back']
  if (state.phase === 'empty') return ['audio-back']
  const order: string[] = ['audio-back']
  if (layout.prev) order.push('audio-prev')
  if (layout.toggle) order.push('audio-toggle')
  if (layout.next) order.push('audio-next')
  if (layout.progress) order.push('audio-progress')
  if (layout.stopField) order.push('audio-stop')
  if (layout.rateField) order.push('audio-rate')
  if (layout.stopCancel) order.push('audio-stop-cancel')
  return order
}

const NEXT_FOCUS_KEYS = new Set(['Tab', 'Shift+Tab'])

/** Tab/Shift+Tab 循环焦点;非移焦键(含方向键)返回 null;空序 null。 */
export function audioShellNextFocus(
  current: string | null,
  key: string,
  order: readonly string[],
): string | null {
  if (!NEXT_FOCUS_KEYS.has(key)) return null
  if (order.length === 0) return null
  const backward = key === 'Shift+Tab'
  const idx = current == null ? -1 : order.indexOf(current)
  if (idx === -1) return backward ? order[order.length - 1] : order[0]
  const next = backward ? (idx - 1 + order.length) % order.length : (idx + 1) % order.length
  return order[next]
}

// ---------------------------------------------------------------------------
// 配色(dark,同旧 .mo-audio 纸书色相的 GPU 暗色映射)
// ---------------------------------------------------------------------------

interface AudioPalette {
  card: RGBA
  cover: RGBA
  coverInk: RGBA
  ink: RGBA
  muted: RGBA
  accent: RGBA
  accentInk: RGBA
  track: RGBA
  fieldBg: RGBA
  danger: RGBA
}

const PALETTE: AudioPalette = {
  card: [45, 45, 51, 255],
  cover: [158, 199, 176, 255],
  coverInk: [26, 32, 28, 255],
  ink: [242, 239, 232, 255],
  muted: [154, 149, 140, 255],
  accent: [158, 199, 176, 255],
  accentInk: [26, 32, 28, 255],
  track: [62, 65, 72, 255],
  fieldBg: [33, 33, 38, 255],
  danger: [224, 122, 122, 255],
}

const CSS_INK = 'rgb(242, 239, 232)'
const CSS_MUTED = 'rgb(154, 149, 140)'
const CSS_ACCENT = 'rgb(158, 199, 176)'
const CSS_DANGER = 'rgb(224, 122, 122)'
const CSS_COVER_INK = 'rgb(26, 32, 28)'
const CSS_LINK_INK = 'rgb(26, 32, 28)'

// ---------------------------------------------------------------------------
// 绘制小工具(Primitives 无三角图元,用堆叠 rect 近似)
// ---------------------------------------------------------------------------

function triRight(env: SceneEnv, x: number, y: number, w: number, h: number, color: RGBA, rows = 16): void {
  for (let i = 0; i < rows; i++) {
    const t = (i + 0.5) / rows
    const rw = w * (1 - Math.abs(t - 0.5) * 2)
    if (rw < 0.4) continue
    env.draw.rect(x, y + (h * i) / rows, rw, h / rows + 0.6, color)
  }
}

function triLeft(env: SceneEnv, x: number, y: number, w: number, h: number, color: RGBA, rows = 16): void {
  for (let i = 0; i < rows; i++) {
    const t = (i + 0.5) / rows
    const rw = w * (1 - Math.abs(t - 0.5) * 2)
    if (rw < 0.4) continue
    env.draw.rect(x + w - rw, y + (h * i) / rows, rw, h / rows + 0.6, color)
  }
}

function drawPlayGlyph(env: SceneEnv, cx: number, cy: number, size: number, color: RGBA): void {
  const w = size * 0.62
  const h = size * 0.78
  triRight(env, cx - w / 2 + size * 0.04, cy - h / 2, w, h, color)
}

function drawPauseGlyph(env: SceneEnv, cx: number, cy: number, size: number, color: RGBA): void {
  const barW = size * 0.16
  const barH = size * 0.66
  const gap = size * 0.2
  env.draw.rect(cx - gap / 2 - barW, cy - barH / 2, barW, barH, color)
  env.draw.rect(cx + gap / 2, cy - barH / 2, barW, barH, color)
}

function drawPrevGlyph(env: SceneEnv, cx: number, cy: number, size: number, color: RGBA): void {
  const barW = size * 0.1
  const triW = size * 0.5
  const triH = size * 0.66
  const barX = cx - triW / 2 - barW - size * 0.06
  env.draw.rect(barX, cy - triH / 2, barW, triH, color)
  triLeft(env, cx - triW / 2 + size * 0.08, cy - triH / 2, triW, triH, color)
}

function drawNextGlyph(env: SceneEnv, cx: number, cy: number, size: number, color: RGBA): void {
  const barW = size * 0.1
  const triW = size * 0.5
  const triH = size * 0.66
  const barX = cx + triW / 2 + size * 0.06 - barW
  env.draw.rect(barX, cy - triH / 2, barW, triH, color)
  triRight(env, cx - triW / 2 - size * 0.08, cy - triH / 2, triW, triH, color)
}

// ---------------------------------------------------------------------------
// AudioScene 场景
// ---------------------------------------------------------------------------

/**
 * 音频卡片场景:把 audioLayout 的矩形画成控件(封面/信息/传输/进度/字段框/消息)。
 * 焦点环由 AudioShell 叠加绘制(此处不画)。进度条拖动经 onSeek/onSeekEnd 回调控制器。
 */
export class AudioScene implements RenderScene {
  readonly id = 'audio-scene'
  private state: AudioSceneState
  private cb: AudioSceneCallbacks
  private fonts: FontManager | null = null
  private uiText: UiTextRenderer | null = null
  private env: SceneEnv | null = null
  private layout: AudioSceneLayout | null = null
  private dragging = false
  private dragRatio = 0

  constructor(state: AudioSceneState, cb: AudioSceneCallbacks = {}) {
    this.state = state
    this.cb = cb
  }

  mount(env: SceneEnv): void {
    this.env = env
    this.fonts = new FontManager()
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    this.layout = audioLayout(env.width, env.height, this.state)
  }

  unmount(): void {
    this.uiText = null
    this.fonts = null
    this.env = null
    this.layout = null
    this.dragging = false
  }

  setState(partial: Partial<AudioSceneState>): void {
    this.state = { ...this.state, ...partial }
    if (this.env) this.layout = audioLayout(this.env.width, this.env.height, this.state)
  }

  statePublic(): AudioSceneState {
    return { ...this.state }
  }

  getLayout(): AudioSceneLayout | null {
    return this.layout
  }

  isAnimating(): boolean {
    return false
  }

  onInputPrevent(_ev: RenderInputEvent): boolean {
    return false
  }

  draw(env: SceneEnv, _dtMs: number): void {
    this.env = env
    if (!this.layout) this.layout = audioLayout(env.width, env.height, this.state)
    else this.layout = audioLayout(env.width, env.height, this.state)
    this.drawScene(env, this.layout)
  }

  onInput(ev: RenderInputEvent): void {
    const layout = this.layout
    if (!layout || !layout.progress) return
    const p = layout.progress
    const onTrack = ev.x >= p.x && ev.x <= p.x + p.width && ev.y >= p.y - 8 && ev.y <= p.y + p.height + 8
    if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
      if (onTrack) {
        this.dragging = true
        this.dragRatio = audioSeekRatio(layout, ev.x)
        this.cb.onSeek?.(this.dragRatio * (this.state.duration || 0))
      }
    } else if (ev.type === 'pointermove' || ev.type === 'touchmove') {
      if (this.dragging) {
        this.dragRatio = audioSeekRatio(layout, ev.x)
        this.cb.onSeek?.(this.dragRatio * (this.state.duration || 0))
      }
    } else if (ev.type === 'pointerup' || ev.type === 'touchend') {
      if (this.dragging) {
        this.dragging = false
        this.cb.onSeekEnd?.(this.dragRatio * (this.state.duration || 0))
      }
    }
  }

  private drawScene(env: SceneEnv, l: AudioSceneLayout): void {
    const st = this.state
    const P = PALETTE
    // 卡片底
    env.draw.roundRect(l.card.x, l.card.y, l.card.width, l.card.height, 14, P.card, 1)

    // 封面 + ♪
    env.draw.roundRect(l.cover.x, l.cover.y, l.cover.width, l.cover.height, 10, P.cover, 1)
    if (this.uiText) {
      const noteSize = Math.round(l.cover.height * 0.5)
      this.uiText.drawText(env, '♪', l.cover.x + l.cover.width / 2, l.cover.y + (l.cover.height - noteSize) / 2, noteSize, CSS_COVER_INK, { align: 'center' })
    }

    // 信息:书名 / 章节 / 来源徽标
    if (this.uiText) {
      this.uiText.drawText(env, st.bookName || '未命名', l.bookName.x, l.bookName.y + 2, 18, CSS_INK, { align: 'left', maxWidth: l.bookName.width })
      this.uiText.drawText(env, st.title || '未命名章节', l.title.x, l.title.y + 3, 15, CSS_MUTED, { align: 'left', maxWidth: l.title.width })
      // 来源徽标(小药丸 + 文案)
      const label = audioSourceLabel(st.local)
      const badgeW = this.uiText.measure(label, 12) + 18
      env.draw.roundRect(l.sourceBadge.x, l.sourceBadge.y + 2, badgeW, 20, 10, P.track, 1)
      this.uiText.drawText(env, label, l.sourceBadge.x + 9, l.sourceBadge.y + 5, 12, CSS_MUTED, { align: 'left' })
    }

    // 传输按钮
    if (l.prev) this.drawIconButton(env, l.prev, 'prev')
    if (l.toggle) this.drawToggle(env, l.toggle, st.playing)
    if (l.next) this.drawIconButton(env, l.next, 'next')

    // 时间 + 进度
    if (l.timeCurrent && l.timeTotal && l.progress && this.uiText) {
      this.uiText.drawText(env, audioFormatTime(st.current), l.timeCurrent.x, l.timeCurrent.y + 3, 13, CSS_MUTED, { align: 'left' })
      // #215 t215d:align:'right' 的 x 是右缘锚点,必须取 rect.x+width;传左缘 rect.x 会整体左压进度条。
      this.uiText.drawText(env, audioFormatTime(st.duration), audioTextAnchor(l.timeTotal, 'right'), l.timeTotal.y + 3, 13, CSS_MUTED, { align: 'right' })
      this.drawProgress(env, l.progress, st)
    }

    // 字段框(定时 / 倍速;实际 <select> 由 NativeInputLayer 叠加)
    if (l.stopField && this.uiText) {
      this.uiText.drawText(env, '定时', l.stopField.x, l.stopField.y - LABEL_H - LABEL_GAP + 2, 13, CSS_MUTED, { align: 'left' })
      env.draw.roundRect(l.stopField.x, l.stopField.y, l.stopField.width, l.stopField.height, 8, P.fieldBg, 1)
    }
    if (l.rateField && this.uiText) {
      this.uiText.drawText(env, '倍速', l.rateField.x, l.rateField.y - LABEL_H - LABEL_GAP + 2, 13, CSS_MUTED, { align: 'left' })
      env.draw.roundRect(l.rateField.x, l.rateField.y, l.rateField.width, l.rateField.height, 8, P.fieldBg, 1)
    }

    // 定时提示
    if (l.timerNotice && this.uiText && st.timerNotice) {
      this.uiText.drawText(env, st.timerNotice, l.timerNotice.x, l.timerNotice.y + 2, 13, CSS_ACCENT, { align: 'left' })
    }

    // 剩余 + 取消
    if (l.remaining && this.uiText && st.remaining) {
      this.uiText.drawText(env, st.remaining, l.remaining.x, l.remaining.y + 1, 14, CSS_MUTED, { align: 'left' })
    }
    if (l.stopCancel && this.uiText) {
      env.draw.roundRect(l.stopCancel.x, l.stopCancel.y, l.stopCancel.width, l.stopCancel.height, 8, P.track, 1)
      this.uiText.drawText(env, '取消', l.stopCancel.x + l.stopCancel.width / 2, l.stopCancel.y + (l.stopCancel.height - 14) / 2, 14, CSS_INK, { align: 'center' })
    }

    // 消息区
    if (this.uiText) {
      if (l.errorText && st.errorText) {
        this.uiText.drawText(env, st.errorText, l.errorText.x, l.errorText.y + 2, 15, CSS_DANGER, { align: 'left', maxWidth: l.errorText.width })
      }
      if (l.openLink) this.drawLinkButton(env, l.openLink, AUDIO_OPEN_LINK)
      if (l.externalText) {
        this.uiText.drawText(env, AUDIO_EXTERNAL_TEXT, l.externalText.x, l.externalText.y + 2, 15, CSS_MUTED, { align: 'left', maxWidth: l.externalText.width })
      }
      if (l.externalLink) this.drawLinkButton(env, l.externalLink, AUDIO_OPEN_EXTERNAL_LINK)
      if (l.message) {
        const text = st.phase === 'loading' ? AUDIO_LOADING_TEXT : AUDIO_EMPTY_TEXT
        this.uiText.drawText(env, text, l.message.x + l.message.width / 2, l.message.y + 2, 15, CSS_MUTED, { align: 'center' })
      }
    }

    this.uiText?.flushQuads(env)
  }

  private drawIconButton(env: SceneEnv, r: AudioRect, kind: 'prev' | 'next'): void {
    env.draw.roundRect(r.x, r.y, r.width, r.height, 10, [255, 255, 255, 255], 0.08)
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const size = Math.min(r.width, r.height) * 0.5
    if (kind === 'prev') drawPrevGlyph(env, cx, cy, size, PALETTE.ink)
    else drawNextGlyph(env, cx, cy, size, PALETTE.ink)
  }

  private drawToggle(env: SceneEnv, r: AudioRect, playing: boolean): void {
    env.draw.roundRect(r.x, r.y, r.width, r.height, r.height / 2, PALETTE.accent, 1)
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const size = Math.min(r.width, r.height) * 0.52
    if (playing) drawPauseGlyph(env, cx, cy, size, PALETTE.accentInk)
    else drawPlayGlyph(env, cx, cy, size, PALETTE.accentInk)
  }

  private drawLinkButton(env: SceneEnv, r: AudioRect, label: string): void {
    env.draw.roundRect(r.x, r.y, r.width, r.height, 10, PALETTE.accent, 1)
    if (this.uiText) {
      this.uiText.drawText(env, label, r.x + r.width / 2, r.y + (r.height - 14) / 2, 14, CSS_LINK_INK, { align: 'center' })
    }
  }

  private drawProgress(env: SceneEnv, p: AudioRect, st: AudioSceneState): void {
    const trackH = 6
    const trackY = p.y + (p.height - trackH) / 2
    env.draw.roundRect(p.x, trackY, p.width, trackH, trackH / 2, PALETTE.track, 1)
    const ratio = this.dragging
      ? this.dragRatio
      : st.duration > 0
        ? clamp(st.current / st.duration, 0, 1)
        : 0
    const fillW = p.width * ratio
    if (fillW > 0.5) env.draw.roundRect(p.x, trackY, fillW, trackH, trackH / 2, PALETTE.accent, 1)
    const thumbR = 7
    const thumbX = p.x + fillW
    env.draw.roundRect(thumbX - thumbR, p.y + p.height / 2 - thumbR, thumbR * 2, thumbR * 2, thumbR, PALETTE.accent, 1)
  }
}
