// video-scene.ts — 视频阅读 GPU 渲染层(纯逻辑 + VideoScene 场景)。
//
// 规格 #194 子票 #215 第二张卡 t215b。把旧 VideoReader.vue + MediaControls.vue 的
// 控件画到 GPU(Primitives/UiTextRenderer);语义节点与原生 video 叠层矩形 videoRect
// 由 video-shell.ts 产出、VideoShell 交给 SemanticDomLayer;原生 video 叠层本身
// 由控制器(reader/gpu-video-reader.ts)按 videoRect 定位——视频画面是唯一不经
// WebGL2 绘制的可见内容(ADR 0002)。
//
// 硬约束(卡片「起点/教训」):
// - 本文件会被 esbuild 打进 dist/test(单测导入纯函数),**不得 import 流媒体播放库 /
//   Vite 专有 API、不得在模块顶层碰 DOM**(document/window 只在 VideoScene 实例方法里、
//   且仅经 env 间接使用)。
// - 不创建 video 元素(视频叠层只在控制器)。
// - 语义 role 无 link/slider:链接用 button、进度条用 status(见 video-shell.ts 的节点 role)。
// - 文案逐字对齐旧 VideoReader(全角括号冒号),常量集中在本文件导出。
// - 时间格式与 MediaControls 一致:m:ss / h:mm:ss,非有限或负 → '0:00',floor 夹整秒。
// - 媒体判定正则与旧 VideoReader.vue 逐字一致。

import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
import type { RGBA, RenderInputEvent, RenderScene, SceneEnv } from './types'

// ---------------------------------------------------------------------------
// 文案常量(逐字对齐旧 VideoReader.vue / MediaControls.vue)
// ---------------------------------------------------------------------------

/** 加载失败前缀;错误节点 name = 此前缀 + 源地址(videoErrorText)。 */
export const VIDEO_ERROR_PREFIX = '视频加载失败（代理播放失败或网络异常）：'
/** 外部播放器(网页)提示。 */
export const VIDEO_EXTERNAL_TEXT = '该源返回的是网页播放器，无法内嵌播放。'
/** 错误态「在浏览器打开」链接按钮文案。 */
export const VIDEO_OPEN_TEXT = '在浏览器打开'
/** 外部态「在浏览器打开播放页」链接按钮文案。 */
export const VIDEO_OPEN_PAGE_TEXT = '在浏览器打开播放页'
/** 空态(无视频地址)文案。 */
export const VIDEO_EMPTY_TEXT = '没有可用的视频地址'
/** 加载中文案。 */
export const VIDEO_LOADING_TEXT = '加载中…'
/** 全屏按钮文案(随 fullscreen 状态切换)。 */
export const VIDEO_FULLSCREEN_TEXT = '全屏'
export const VIDEO_EXIT_FULLSCREEN_TEXT = '退出全屏'

/** 错误文案(旧 VideoReader 逐字):`视频加载失败（代理播放失败或网络异常）：<src>`。 */
export function videoErrorText(src: string | null | undefined): string {
  return `${VIDEO_ERROR_PREFIX}${src ?? ''}`
}

/** 默认宽高比(loadedmetadata 前用 16/9;卡片布局规则)。 */
export const VIDEO_DEFAULT_ASPECT = 16 / 9

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type VideoPhase = 'loading' | 'ready' | 'error' | 'external' | 'empty'

/**
 * 渲染层状态(控制器每帧/事件后 setState;VideoScene/VideoShell 共读)。
 * 卡片字段之外增 `errorText`:错误态文案覆盖位(首帧超时等用「视频加载超时」;
 * 空串 = 用 videoErrorText(src) 默认口径)。
 */
export interface VideoSceneState {
  phase: VideoPhase
  playing: boolean
  current: number
  duration: number
  /** 全屏状态(fullscreenchange 同步;按钮文案随之切换)。 */
  fullscreen: boolean
  /** 视频宽高比 videoWidth/videoHeight;未就绪用 VIDEO_DEFAULT_ASPECT(16/9)。 */
  videoAspect: number
  /** 当前源地址(语义/链接/错误文案用)。 */
  src: string
  /** 是否本地源(决定「本地/在线」徽标)。 */
  local: boolean
  bookName: string
  title: string
  /** 当前焦点语义 id(壳层维护;此处透传供 statePublic)。 */
  focused: string | null
  /** 错误文案覆盖位:空串 = videoErrorText(src);「视频加载超时」等场景由控制器写入。 */
  errorText: string
}

export interface VideoRect {
  x: number
  y: number
  width: number
  height: number
}

/** 布局矩形图:常驻项(head/bookName/title/sourceBadge)非空,其余按相位可空。 */
export interface VideoSceneLayout {
  /** 顶条返回按钮(#t216e;常驻,所有相位都在——错误/外部/空态也要能返回)。 */
  back: VideoRect
  head: VideoRect
  bookName: VideoRect
  title: VideoRect
  sourceBadge: VideoRect
  /** 原生 video 叠层矩形(控制器据此摆放;external/empty 为 null)。 */
  video: VideoRect | null
  controls: VideoRect | null
  prev: VideoRect | null
  toggle: VideoRect | null
  next: VideoRect | null
  timeCurrent: VideoRect | null
  timeTotal: VideoRect | null
  progress: VideoRect | null
  fullscreen: VideoRect | null
  errorText: VideoRect | null
  openLink: VideoRect | null
  externalText: VideoRect | null
  externalLink: VideoRect | null
  /** 消息区(loading 加载中 / empty 空地址;external 用 externalText)。 */
  message: VideoRect | null
  /** error 相位:控件矩形仍在(旧口径保留可见)但禁用——不在焦点/命中里。 */
  controlsDisabled: boolean
}

export interface VideoSceneCallbacks {
  /** 进度条拖动中(秒)。 */
  onSeek?: (seconds: number) => void
  /** 进度条拖动结束(秒)。 */
  onSeekEnd?: (seconds: number) => void
}

// ---------------------------------------------------------------------------
// 纯函数:格式化 / 媒体判定
// ---------------------------------------------------------------------------

/** 时间格式:m:ss(<1h)/ h:mm:ss(≥1h);非有限或负 → '0:00';floor 夹整秒。 */
export function videoFormatTime(seconds: number): string {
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

/** 源类型徽标:本地 / 在线。 */
export function videoSourceLabel(local: boolean): string {
  return local ? '本地' : '在线'
}

const MEDIA_EXT_RE = /\.(m3u8|mp4|webm|ogg|flv|mkv)(\?|#|$)/i

/** 是否像媒体地址(扩展名正则逐字旧 VideoReader;大小写/query/hash 容错)。 */
export function videoLooksLikeMedia(src: string | null | undefined): boolean {
  return MEDIA_EXT_RE.test(src ?? '')
}

/** 是否 m3u8 流地址(query/hash 容错);控制器据此挂流媒体引擎。 */
export function videoIsM3u8(src: string | null | undefined): boolean {
  return /\.m3u8(\?|#|$)/i.test(src ?? '')
}

/** 仅外部播放器:非媒体且命中 /player? / jx. / vodplay(逐字旧 VideoReader externalOnly)。 */
export function videoExternalOnly(src: string | null | undefined): boolean {
  const s = src ?? ''
  if (!s) return false
  if (videoLooksLikeMedia(s)) return false
  return /\/player\?|jx\.|vodplay/i.test(s)
}

// ---------------------------------------------------------------------------
// 纯函数:布局
// ---------------------------------------------------------------------------

const PAD = 16
const HEAD_H = 32
const CONTROLS_H = 48
const GAP = 12
const MSG_H = 20
const LINK_H = 36
const BADGE_W = 52
const BADGE_H = 20
const HEAD_GAP = 10
// #t216e 顶条返回按钮(44×44 命中面;顶条左侧,书名列/标题右移避让,不重叠不溢出)。
const BACK_SIZE = 44
const MAX_VIDEO_W = 960
/** 视频可用区默认顶部(信息头下缘 + GAP;videoLayout 内部 availTop 同口径)。 */
export const VIDEO_AVAIL_TOP = PAD + HEAD_H + GAP

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/**
 * 视频区状态避让 inset(videoLayout 的 statusInset 参数用):
 * statusBottom = 状态行区域底缘 y(绝对坐标;≤0 = 无状态行)。
 * 有状态行时视频 availTop 下移到 statusBottom + GAP(状态条在视频上方、隔一个 GAP);
 * 无状态行或状态区未超过默认 availTop → 0(旧布局逐字不变)。
 * #t216c-fix:视频壳状态条与原生 <video> 叠层重叠修复——壳层据状态行底缘算 inset,
 * 再以此重算布局,视频下移/缩小,状态条落在视频矩形之外(不被不透明叠层遮盖/吞点击)。
 */
export function videoStatusInset(statusBottom: number): number {
  const b = Math.ceil(statusBottom)
  if (!(b > 0)) return 0
  return Math.max(0, b + GAP - VIDEO_AVAIL_TOP)
}

/**
 * 文本锚点(纯函数,与 ui-text.ts drawText 的 align 语义配套)。
 * drawText 的 x 参数是「对齐边」而非矩形左缘:left=左缘、center=中心、right=右缘。
 * 把矩形左缘 rect.x 传给 align:'center' 会让文本以左缘居中、左半出屏
 * (#215 t215b 复核 blocking:external 文案)。left → rect.x;
 * center → rect.x + rect.width / 2;right → rect.x + rect.width。
 */
export function videoTextAnchor(rect: VideoRect, align: 'left' | 'center' | 'right'): number {
  if (align === 'center') return rect.x + rect.width / 2
  if (align === 'right') return rect.x + rect.width
  return rect.x
}

/**
 * 计算视频阅读布局(卡片规则,可微调处已写清):
 * - padding 16;顶条高 32 在顶部;控件条高 48 在底部;
 * - 视频矩形宽 min(vw-32, 960),按 state.videoAspect(未就绪 16/9)算高,
 *   夹进可用高度(顶条下、控件/消息区上),水平居中、垂直居中于主体区;
 * - statusInset(可选,缺省 0):状态区额外顶部预留(px)——视频 availTop/availH/video.y
 *   把它算进去(状态条在视频上方,视频下移/缩小)。缺省 0 时旧调用/旧布局逐字不变;
 *   壳层经 videoStatusInset(状态行底缘)取值,external/empty 相位无视频、inset 不参与;
 * - 窄屏(vw≤600)视频占满宽(vw-32),控件单行紧凑不溢出;
 * - 视频矩形只在 loading/ready/error 存在且面积>0(error 保留黑底视频区,同旧);
 *   external/empty 时 video=null、控件不布局;
 * - error:控件矩形在但禁用(controlsDisabled=true),错误文案+链接在控件上方;
 * - loading:加载中消息在视频与控件之间(视频叠层不透明,消息不能画进视频区);
 * - 所有关键矩形夹在 [0,vw]×[0,vh] 内。
 */
export function videoLayout(vw: number, vh: number, state: VideoSceneState, statusInset = 0): VideoSceneLayout {
  const phase = state.phase
  const narrow = vw <= 600
  const innerW = Math.max(0, vw - PAD * 2)

  // ---- 顶条(常驻;#t216e 左侧返回钮,书名列/标题右移避让)----
  const back: VideoRect = { x: PAD, y: PAD, width: BACK_SIZE, height: BACK_SIZE }
  const headTextX = PAD + BACK_SIZE + HEAD_GAP
  const head: VideoRect = { x: PAD, y: PAD, width: innerW, height: HEAD_H }
  const bookW = Math.max(48, Math.floor(innerW * 0.38))
  const badgeX = Math.max(PAD, vw - PAD - BADGE_W)
  const bookName: VideoRect = { x: headTextX, y: PAD, width: bookW, height: HEAD_H }
  const title: VideoRect = {
    x: headTextX + bookW + HEAD_GAP,
    y: PAD,
    width: Math.max(0, badgeX - HEAD_GAP - (headTextX + bookW + HEAD_GAP)),
    height: HEAD_H,
  }
  const sourceBadge: VideoRect = { x: badgeX, y: PAD + (HEAD_H - BADGE_H) / 2, width: BADGE_W, height: BADGE_H }

  const layout: VideoSceneLayout = {
    back,
    head,
    bookName,
    title,
    sourceBadge,
    video: null,
    controls: null,
    prev: null,
    toggle: null,
    next: null,
    timeCurrent: null,
    timeTotal: null,
    progress: null,
    fullscreen: null,
    errorText: null,
    openLink: null,
    externalText: null,
    externalLink: null,
    message: null,
    controlsDisabled: false,
  }

  // ---- external:居中文案 + 链接,无视频/控件 ----
  if (phase === 'external') {
    const blockH = MSG_H + GAP + LINK_H
    const y0 = clamp(Math.round((vh - blockH) / 2), PAD, Math.max(PAD, vh - blockH - PAD))
    layout.externalText = { x: PAD, y: y0, width: innerW, height: MSG_H }
    const linkW = Math.min(innerW, 216)
    layout.externalLink = {
      x: Math.round(PAD + (innerW - linkW) / 2),
      y: y0 + MSG_H + GAP,
      width: linkW,
      height: LINK_H,
    }
    return layout
  }

  // ---- empty:居中消息,无视频/控件 ----
  if (phase === 'empty') {
    layout.message = { x: PAD, y: clamp(Math.round((vh - MSG_H) / 2), PAD, Math.max(PAD, vh - MSG_H - PAD)), width: innerW, height: MSG_H }
    return layout
  }

  // ---- loading / ready / error:视频区 + 控件条(+ 消息/错误区)----
  const isError = phase === 'error'
  const isLoading = phase === 'loading'
  layout.controlsDisabled = isError

  // 控件条尺寸(窄屏紧凑单行,不溢出)。
  const btn = narrow ? 36 : 44
  const toggleSize = narrow ? 44 : 56
  const fsW = narrow ? 48 : 64
  const fsH = narrow ? 32 : 36
  const timeW = narrow ? 36 : 48
  const rowGap = narrow ? 6 : 10
  const controlsW = Math.min(innerW, MAX_VIDEO_W)
  const controlsX = Math.round(PAD + (innerW - controlsW) / 2)

  // 底部预留:控件条(+ error 的消息与链接槽;loading 的消息槽)。
  let bottomReserve = CONTROLS_H
  if (isError) bottomReserve += GAP + LINK_H + GAP + MSG_H
  if (isLoading) bottomReserve += GAP + MSG_H

  const controlsY = Math.max(PAD + HEAD_H + GAP, vh - PAD - CONTROLS_H)
  const availTop = PAD + HEAD_H + GAP + Math.max(0, statusInset)
  const availH = Math.max(40, controlsY - GAP - bottomReserve - availTop)

  // 视频矩形:宽 min(vw-32,960) 按 aspect 算高,夹进可用高度,居中于主体区。
  const aspect = Number.isFinite(state.videoAspect) && state.videoAspect > 0 ? state.videoAspect : VIDEO_DEFAULT_ASPECT
  let videoW = controlsW
  let videoH = videoW / aspect
  if (videoH > availH) {
    videoH = availH
    videoW = videoH * aspect
  }
  const videoX = Math.round(PAD + (innerW - videoW) / 2)
  const videoY = Math.round(availTop + (availH - videoH) / 2)
  layout.video = {
    x: clamp(videoX, 0, Math.max(0, vw - 1)),
    y: clamp(videoY, 0, Math.max(0, vh - 1)),
    width: Math.max(1, videoW),
    height: Math.max(1, videoH),
  }

  // 控件条(底部)。
  layout.controls = { x: controlsX, y: controlsY, width: controlsW, height: CONTROLS_H }
  const rowY = controlsY + (CONTROLS_H - btn) / 2
  let bx = controlsX
  layout.prev = { x: bx, y: rowY, width: btn, height: btn }
  bx += btn + rowGap
  layout.toggle = { x: bx, y: controlsY + (CONTROLS_H - toggleSize) / 2, width: toggleSize, height: toggleSize }
  bx += toggleSize + rowGap
  layout.next = { x: bx, y: rowY, width: btn, height: btn }
  bx += btn + rowGap
  layout.timeCurrent = { x: bx, y: controlsY + (CONTROLS_H - 20) / 2, width: timeW, height: 20 }
  bx += timeW + rowGap
  layout.fullscreen = { x: controlsX + controlsW - fsW, y: controlsY + (CONTROLS_H - fsH) / 2, width: fsW, height: fsH }
  const timeTotalX = layout.fullscreen.x - rowGap - timeW
  const trackW = Math.max(40, timeTotalX - rowGap - bx)
  layout.progress = { x: bx, y: controlsY + (CONTROLS_H - 20) / 2, width: trackW, height: 20 }
  layout.timeTotal = { x: timeTotalX, y: controlsY + (CONTROLS_H - 20) / 2, width: timeW, height: 20 }

  // error:错误文案 + 打开链接在控件上方(不与控件重叠)。
  if (isError) {
    const openLinkY = controlsY - GAP - LINK_H
    const errorY = openLinkY - GAP - MSG_H
    layout.errorText = { x: controlsX, y: errorY, width: controlsW, height: MSG_H }
    const linkW = Math.min(controlsW, 168)
    layout.openLink = { x: Math.round(controlsX + (controlsW - linkW) / 2), y: openLinkY, width: linkW, height: LINK_H }
  }

  // loading:加载中消息在视频与控件之间(视频叠层不透明,消息不画进视频区)。
  if (isLoading) {
    const msgY = controlsY - GAP - MSG_H
    layout.message = { x: controlsX, y: msgY, width: controlsW, height: MSG_H }
  }

  return layout
}

// ---------------------------------------------------------------------------
// 纯函数:命中 / 焦点 / 步进
// ---------------------------------------------------------------------------

export type VideoShellHitId =
  | 'back'
  | 'prev'
  | 'toggle'
  | 'next'
  | 'seek'
  | 'fullscreen'
  | 'open-link'
  | 'external-link'

function insideRect(r: VideoRect | null, x: number, y: number): boolean {
  return !!r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
}

/**
 * 命中测试:返回优先(#t216e,顶条左上常驻——error 相位控件禁用也能返回);
 * 按钮/进度/全屏返回语义 id;空白返回 null。
 * error 相位控件禁用(controlsDisabled):控件区不命中,只有 back/open-link/external-link。
 */
export function videoShellHit(layout: VideoSceneLayout, x: number, y: number): VideoShellHitId | null {
  if (insideRect(layout.back, x, y)) return 'back'
  if (insideRect(layout.openLink, x, y)) return 'open-link'
  if (insideRect(layout.externalLink, x, y)) return 'external-link'
  if (layout.controlsDisabled) return null
  if (insideRect(layout.prev, x, y)) return 'prev'
  if (insideRect(layout.toggle, x, y)) return 'toggle'
  if (insideRect(layout.next, x, y)) return 'next'
  if (insideRect(layout.fullscreen, x, y)) return 'fullscreen'
  if (insideRect(layout.progress, x, y)) return 'seek'
  return null
}

/** 进度条比例:夹 0..1。 */
export function videoSeekRatio(layout: VideoSceneLayout, x: number): number {
  const p = layout.progress
  if (!p || p.width <= 0) return 0
  return clamp((x - p.x) / p.width, 0, 1)
}

/** 键盘步进 ±5s,夹 0..duration;current 非有限 → 0+delta。 */
export function videoSeekStep(current: number, delta: number, duration: number): number {
  const cur = Number.isFinite(current) ? current : 0
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0
  if (dur <= 0) return 0
  return clamp(cur + delta, 0, dur)
}

/**
 * 焦点顺序(可见且未禁用的控件,语义 id)。
 * #t216e 返回节点首位(与 comic-back/pdf-back 一致;所有相位都在)。
 * 就绪/加载:back → prev → toggle → next → progress → fullscreen;
 * error:back → video-link(控件禁用不在顺序);external:back → video-external-link;empty:仅 back。
 */
export function videoShellFocusOrder(layout: VideoSceneLayout, state: VideoSceneState): string[] {
  if (state.phase === 'error') return layout.openLink ? ['video-back', 'video-link'] : ['video-back']
  if (state.phase === 'external') return layout.externalLink ? ['video-back', 'video-external-link'] : ['video-back']
  if (state.phase === 'empty') return ['video-back']
  const order: string[] = ['video-back']
  if (layout.prev) order.push('video-prev')
  if (layout.toggle) order.push('video-toggle')
  if (layout.next) order.push('video-next')
  if (layout.progress) order.push('video-progress')
  if (layout.fullscreen) order.push('video-fullscreen')
  return order
}

const NEXT_FOCUS_KEYS = new Set(['Tab', 'Shift+Tab'])

/** Tab/Shift+Tab 循环焦点;非移焦键(含方向键)返回 null;空序 null。 */
export function videoShellNextFocus(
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
// 配色(dark,旧 .mo-video #101114 背景的 GPU 映射)
// ---------------------------------------------------------------------------

interface VideoPalette {
  ink: RGBA
  muted: RGBA
  accent: RGBA
  accentInk: RGBA
  track: RGBA
  fieldBg: RGBA
  danger: RGBA
  videoEdge: RGBA
}

const PALETTE: VideoPalette = {
  ink: [242, 239, 232, 255],
  muted: [154, 149, 140, 255],
  accent: [158, 199, 176, 255],
  accentInk: [26, 32, 28, 255],
  track: [62, 65, 72, 255],
  fieldBg: [33, 33, 38, 255],
  danger: [255, 138, 122, 255], // 旧 .mo-video-error #ff8a7a
  videoEdge: [58, 61, 68, 255], // 旧 .mo-video-source 边框 #3a3d44
}

const CSS_INK = 'rgb(242, 239, 232)'
const CSS_MUTED = 'rgb(154, 149, 140)'
const CSS_ACCENT = 'rgb(158, 199, 176)'
const CSS_DANGER = 'rgb(255, 138, 122)'
const CSS_LINK_INK = 'rgb(26, 32, 28)'

// ---------------------------------------------------------------------------
// 绘制小工具(Primitives 无三角图元,用堆叠 rect 近似;与 audio-scene 同口径)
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
// VideoScene 场景
// ---------------------------------------------------------------------------

/**
 * 视频阅读场景:把 videoLayout 的矩形画成控件(顶条/传输/进度/全屏/消息)。
 * 视频矩形本身留空(原生 video 叠层覆盖,只画 1px 边框占位),焦点环由
 * VideoShell 叠加绘制(此处不画)。进度条拖动经 onSeek/onSeekEnd 回调控制器。
 */
export class VideoScene implements RenderScene {
  readonly id = 'video-scene'
  private state: VideoSceneState
  private cb: VideoSceneCallbacks
  private fonts: FontManager | null = null
  private uiText: UiTextRenderer | null = null
  private env: SceneEnv | null = null
  private layout: VideoSceneLayout | null = null
  private dragging = false
  private dragRatio = 0
  /** 状态区额外顶部预留(VideoShell 经 setStatusInset 写入;绘制/布局同口径,见 videoLayout)。 */
  private statusInset = 0

  constructor(state: VideoSceneState, cb: VideoSceneCallbacks = {}) {
    this.state = state
    this.cb = cb
  }

  mount(env: SceneEnv): void {
    this.env = env
    this.fonts = new FontManager()
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    this.layout = videoLayout(env.width, env.height, this.state, this.statusInset)
  }

  unmount(): void {
    this.uiText = null
    this.fonts = null
    this.env = null
    this.layout = null
    this.dragging = false
  }

  setState(partial: Partial<VideoSceneState>): void {
    this.state = { ...this.state, ...partial }
    if (this.env) this.layout = videoLayout(this.env.width, this.env.height, this.state, this.statusInset)
  }

  /**
   * 状态区预留写入(VideoShell.relayoutStatus 调用):setInset 后重算布局(env 在时),
   * 使场景绘制的视频边框/消息区与壳层布局(原生叠层矩形来源)同一口径。
   * 缺省 0 = 无状态区(旧口径)。
   */
  setStatusInset(inset: number): void {
    const next = Math.max(0, inset)
    if (this.statusInset === next) return
    this.statusInset = next
    if (this.env) this.layout = videoLayout(this.env.width, this.env.height, this.state, this.statusInset)
  }

  statePublic(): VideoSceneState {
    return { ...this.state }
  }

  getLayout(): VideoSceneLayout | null {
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
    this.layout = videoLayout(env.width, env.height, this.state, this.statusInset)
    this.drawScene(env, this.layout)
  }

  onInput(ev: RenderInputEvent): void {
    const layout = this.layout
    if (!layout || !layout.progress || layout.controlsDisabled) return
    const p = layout.progress
    const onTrack = ev.x >= p.x && ev.x <= p.x + p.width && ev.y >= p.y - 8 && ev.y <= p.y + p.height + 8
    if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
      if (onTrack) {
        this.dragging = true
        this.dragRatio = videoSeekRatio(layout, ev.x)
        this.cb.onSeek?.(this.dragRatio * (this.state.duration || 0))
      }
    } else if (ev.type === 'pointermove' || ev.type === 'touchmove') {
      if (this.dragging) {
        this.dragRatio = videoSeekRatio(layout, ev.x)
        this.cb.onSeek?.(this.dragRatio * (this.state.duration || 0))
      }
    } else if (ev.type === 'pointerup' || ev.type === 'touchend') {
      if (this.dragging) {
        this.dragging = false
        this.cb.onSeekEnd?.(this.dragRatio * (this.state.duration || 0))
      }
    }
  }

  private drawScene(env: SceneEnv, l: VideoSceneLayout): void {
    const st = this.state
    const P = PALETTE
    // 视频区 1px 边框占位(内部留空给原生叠层,不画不透明背景)。
    if (l.video) {
      env.draw.line(l.video.x, l.video.y, l.video.x + l.video.width, l.video.y, 1, P.videoEdge)
      env.draw.line(l.video.x, l.video.y + l.video.height, l.video.x + l.video.width, l.video.y + l.video.height, 1, P.videoEdge)
      env.draw.line(l.video.x, l.video.y, l.video.x, l.video.y + l.video.height, 1, P.videoEdge)
      env.draw.line(l.video.x + l.video.width, l.video.y, l.video.x + l.video.width, l.video.y + l.video.height, 1, P.videoEdge)
    }

    // 顶条:书名 / 章节 / 来源徽标
    if (this.uiText) {
      this.uiText.drawText(env, st.bookName || '视频', l.bookName.x, l.bookName.y + 6, 18, CSS_INK, { align: 'left', maxWidth: l.bookName.width })
      this.uiText.drawText(env, st.title || '当前章节', l.title.x, l.title.y + 8, 14, CSS_MUTED, { align: 'left', maxWidth: l.title.width })
      const label = videoSourceLabel(st.local)
      const badgeW = Math.min(l.sourceBadge.width, this.uiText.measure(label, 12) + 18)
      env.draw.roundRect(l.sourceBadge.x, l.sourceBadge.y, badgeW, l.sourceBadge.height, l.sourceBadge.height / 2, P.track, 1)
      this.uiText.drawText(env, label, l.sourceBadge.x + 9, l.sourceBadge.y + 3, 12, CSS_MUTED, { align: 'left' })
    }

    // 传输按钮(error 禁用:降透明度画灰)
    const dim = l.controlsDisabled
    if (l.prev) this.drawIconButton(env, l.prev, 'prev', dim)
    if (l.toggle) this.drawToggle(env, l.toggle, st.playing, dim)
    if (l.next) this.drawIconButton(env, l.next, 'next', dim)

    // 时间 + 进度
    if (l.timeCurrent && l.timeTotal && l.progress && this.uiText) {
      const timeInk = dim ? 'rgb(110, 107, 101)' : CSS_MUTED
      this.uiText.drawText(env, videoFormatTime(st.current), l.timeCurrent.x, l.timeCurrent.y + 3, 13, timeInk, { align: 'left' })
      // #215 t215d:align:'right' 的 x 是右缘锚点,必须取 rect.x+width;传左缘 rect.x 会整体左压进度条。
      this.uiText.drawText(env, videoFormatTime(st.duration), videoTextAnchor(l.timeTotal, 'right'), l.timeTotal.y + 3, 13, timeInk, { align: 'right' })
      this.drawProgress(env, l.progress, st, dim)
    }

    // 全屏按钮
    if (l.fullscreen && this.uiText) {
      env.draw.roundRect(l.fullscreen.x, l.fullscreen.y, l.fullscreen.width, l.fullscreen.height, 8, dim ? P.fieldBg : P.track, 1)
      const fsLabel = st.fullscreen ? VIDEO_EXIT_FULLSCREEN_TEXT : VIDEO_FULLSCREEN_TEXT
      this.uiText.drawText(env, fsLabel, l.fullscreen.x + l.fullscreen.width / 2, l.fullscreen.y + (l.fullscreen.height - 13) / 2, 13, dim ? 'rgb(110, 107, 101)' : CSS_INK, { align: 'center' })
    }

    // 错误文案 + 打开链接
    if (this.uiText) {
      if (l.errorText) {
        const text = st.errorText || videoErrorText(st.src)
        this.uiText.drawText(env, text, l.errorText.x, l.errorText.y + 2, 14, CSS_DANGER, { align: 'left', maxWidth: l.errorText.width })
      }
      if (l.openLink) this.drawLinkButton(env, l.openLink, VIDEO_OPEN_TEXT)
      // 外部播放器
      if (l.externalText) {
        this.uiText.drawText(env, VIDEO_EXTERNAL_TEXT, videoTextAnchor(l.externalText, 'center'), l.externalText.y + 2, 15, CSS_MUTED, { align: 'center', maxWidth: l.externalText.width })
      }
      if (l.externalLink) this.drawLinkButton(env, l.externalLink, VIDEO_OPEN_PAGE_TEXT)
      // 加载中 / 空地址
      if (l.message) {
        const text = st.phase === 'loading' ? VIDEO_LOADING_TEXT : VIDEO_EMPTY_TEXT
        this.uiText.drawText(env, text, l.message.x + l.message.width / 2, l.message.y + 2, 14, CSS_MUTED, { align: 'center' })
      }
    }

    this.uiText?.flushQuads(env)
  }

  private drawIconButton(env: SceneEnv, r: VideoRect, kind: 'prev' | 'next', dim: boolean): void {
    env.draw.roundRect(r.x, r.y, r.width, r.height, 10, [255, 255, 255, 255], dim ? 0.04 : 0.08)
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const size = Math.min(r.width, r.height) * 0.5
    const ink: RGBA = dim ? [110, 107, 101, 255] : PALETTE.ink
    if (kind === 'prev') drawPrevGlyph(env, cx, cy, size, ink)
    else drawNextGlyph(env, cx, cy, size, ink)
  }

  private drawToggle(env: SceneEnv, r: VideoRect, playing: boolean, dim: boolean): void {
    env.draw.roundRect(r.x, r.y, r.width, r.height, r.height / 2, dim ? P_DIM_ACCENT : PALETTE.accent, 1)
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const size = Math.min(r.width, r.height) * 0.52
    const ink: RGBA = dim ? [80, 100, 90, 255] : PALETTE.accentInk
    if (playing) drawPauseGlyph(env, cx, cy, size, ink)
    else drawPlayGlyph(env, cx, cy, size, ink)
  }

  private drawLinkButton(env: SceneEnv, r: VideoRect, label: string): void {
    env.draw.roundRect(r.x, r.y, r.width, r.height, 10, PALETTE.accent, 1)
    if (this.uiText) {
      this.uiText.drawText(env, label, r.x + r.width / 2, r.y + (r.height - 14) / 2, 14, CSS_LINK_INK, { align: 'center' })
    }
  }

  private drawProgress(env: SceneEnv, p: VideoRect, st: VideoSceneState, dim: boolean): void {
    const trackH = 6
    const trackY = p.y + (p.height - trackH) / 2
    env.draw.roundRect(p.x, trackY, p.width, trackH, trackH / 2, PALETTE.track, 1)
    const ratio = this.dragging
      ? this.dragRatio
      : st.duration > 0
        ? clamp(st.current / st.duration, 0, 1)
        : 0
    const fillW = p.width * ratio
    if (fillW > 0.5) env.draw.roundRect(p.x, trackY, fillW, trackH, trackH / 2, dim ? P_DIM_ACCENT : PALETTE.accent, 1)
    const thumbR = 7
    const thumbX = p.x + fillW
    env.draw.roundRect(thumbX - thumbR, p.y + p.height / 2 - thumbR, thumbR * 2, thumbR * 2, thumbR, dim ? P_DIM_ACCENT : PALETTE.accent, 1)
  }
}

/** 禁用态的弱化 accent(error 相位的播放按钮/进度填充)。 */
const P_DIM_ACCENT: RGBA = [96, 121, 108, 255]
