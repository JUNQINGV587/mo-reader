// video-shell.ts — 视频阅读壳层(语义节点 / 焦点 / 命中 / VideoShell 包装 / 原生叠层矩形)。
//
// 规格 #194 子票 #215 第二张卡 t215b。参考 AudioShell(t215a)/PdfShell:壳层持有
// VideoScene,产出语义节点(video-* id),处理键盘焦点循环与指针命中,把动作经
// onAction 交给控制器;控制器按 videoRect() 摆放原生 video 叠层(视频画面是唯一
// 不经 WebGL2 绘制的可见内容),并把节点交给 SemanticDomLayer。本卡视频无原生字段
// (旧 MediaControls 无 select),不建 NativeInputLayer。
//
// 硬约束:本文件被 esbuild 打进 dist/test(单测导入纯函数),**不得 import 流媒体
// 播放库 / DOM 专有 / Vite 专有模块**(只在 VideoShell 实例方法里经 env 间接使用绘制)。
// 不创建 video 元素。语义 role 无 link/slider:链接用 button、
// 进度条用 status(见 videoShellNodes)。

import type {
  RGBA,
  RenderInputEvent,
  RenderScene,
  SceneEnv,
} from './types'
import type { SemanticNode, SemanticRect, SemanticStates, SemanticRegistry } from './ui-semantic'
import { FontManager } from './text-fonts'
import { UiTextRenderer } from './ui-text'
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
import {
  VideoScene,
  videoLayout,
  videoStatusInset,
  videoShellHit,
  videoShellFocusOrder,
  videoShellNextFocus,
  videoSeekStep,
  videoFormatTime,
  videoSourceLabel,
  videoErrorText,
  VIDEO_OPEN_TEXT,
  VIDEO_OPEN_PAGE_TEXT,
  VIDEO_EXTERNAL_TEXT,
  VIDEO_EMPTY_TEXT,
  VIDEO_LOADING_TEXT,
  VIDEO_FULLSCREEN_TEXT,
  VIDEO_EXIT_FULLSCREEN_TEXT,
  type VideoSceneState,
  type VideoSceneLayout,
  type VideoShellHitId,
  type VideoRect,
} from './video-scene'

// ---------------------------------------------------------------------------
// 动作 + VideoShell
// ---------------------------------------------------------------------------

/** 壳层交给控制器的判别联合动作。 */
export type VideoShellAction =
  | { type: 'prev' }
  | { type: 'next' }
  | { type: 'toggle' }
  | { type: 'seek'; seconds: number }
  | { type: 'fullscreen' }
  | { type: 'open-link' }
  | { type: 'external-link' }

export interface VideoShellOptions {
  onAction?: (action: VideoShellAction) => void
  /**
   * 原生 video 叠层矩形变化回调(控制器据此重排叠层)。
   * 机制:mount/setState/draw 重算布局后比较 video 矩形签名,变化即回调一次;
   * 窗口尺寸变化由 renderer 的 ResizeObserver → requestFrame → draw 触发重算。
   * external/empty 相位回调 null(控制器隐藏叠层)。
   */
  onVideoRectChange?: (rect: VideoRect | null) => void
  /** 语义注册表:壳层在 mount/draw/setState 把节点写入(供 SemanticDomLayer 渲染)。 */
  registry?: SemanticRegistry
}

const ACTIVATE_KEYS = new Set(['Enter', ' ', 'Spacebar'])
const PREVENT_KEYS = new Set(['Tab', 'Enter', ' ', 'Spacebar', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

/** 命中 id → 焦点语义 id。 */
const HIT_TO_FOCUS: Record<VideoShellHitId, string> = {
  prev: 'video-prev',
  toggle: 'video-toggle',
  next: 'video-next',
  seek: 'video-progress',
  fullscreen: 'video-fullscreen',
  'open-link': 'video-link',
  'external-link': 'video-external-link',
}

/** 命中 id → 动作(seek 由场景拖动经控制器 onSeek 处理,此处无动作)。 */
const HIT_TO_ACTION: Partial<Record<VideoShellHitId, VideoShellAction>> = {
  prev: { type: 'prev' },
  toggle: { type: 'toggle' },
  next: { type: 'next' },
  fullscreen: { type: 'fullscreen' },
  'open-link': { type: 'open-link' },
  'external-link': { type: 'external-link' },
}

/** 焦点语义 id → 激活动作(progress 无激活动作,方向键 ±5s)。 */
const FOCUS_TO_ACTION: Partial<Record<string, VideoShellAction>> = {
  'video-prev': { type: 'prev' },
  'video-toggle': { type: 'toggle' },
  'video-next': { type: 'next' },
  'video-fullscreen': { type: 'fullscreen' },
  'video-link': { type: 'open-link' },
  'video-external-link': { type: 'external-link' },
}

const FOCUS_RING: RGBA = [158, 199, 176, 255]

// ---------------------------------------------------------------------------
// 语义节点(纯函数,单测导入)
// ---------------------------------------------------------------------------

function semRect(r: VideoRect | null): SemanticRect | undefined {
  if (!r) return undefined
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}

/**
 * 语义节点集合(id 前缀 video-;role 仅合法值;name 非空;bounds 都有)。
 * 常驻:video-book/video-title/video-source-label;
 * loading/ready:video-prev/toggle/next/time/progress/fullscreen(loading 追加 video-loading busy);
 * error:video-error(alert)+video-link(button),控件节点仍在但 states.disabled=true
 *   (不在焦点/命中里);external:video-external+video-external-link,不提供播放控件节点;
 * empty:video-empty(alert),不提供控件节点。
 */
export function videoShellNodes(layout: VideoSceneLayout, state: VideoSceneState): SemanticNode[] {
  const nodes: SemanticNode[] = []
  const fmt = videoFormatTime
  // 信息头(常驻)
  nodes.push({ id: 'video-book', role: 'heading', name: state.bookName || '视频', bounds: semRect(layout.bookName) })
  nodes.push({ id: 'video-title', role: 'heading', name: state.title || '当前章节', bounds: semRect(layout.title) })
  nodes.push({ id: 'video-source-label', role: 'status', name: videoSourceLabel(state.local), bounds: semRect(layout.sourceBadge) })

  const disabled: SemanticStates | undefined = layout.controlsDisabled ? { disabled: true } : undefined
  // 传输(loading/ready;error 保留但 disabled)
  if (layout.prev) nodes.push({ id: 'video-prev', role: 'button', name: '上一章', states: disabled, bounds: semRect(layout.prev) })
  if (layout.toggle) {
    nodes.push({
      id: 'video-toggle',
      role: 'button',
      name: state.playing ? '暂停' : '播放',
      states: disabled,
      bounds: semRect(layout.toggle),
    })
  }
  if (layout.next) nodes.push({ id: 'video-next', role: 'button', name: '下一章', states: disabled, bounds: semRect(layout.next) })
  if (layout.progress) {
    nodes.push({
      id: 'video-progress',
      role: 'status',
      name: `播放进度 ${fmt(state.current)} / ${fmt(state.duration)}`,
      states: disabled,
      bounds: semRect(layout.progress),
    })
  }
  if (layout.timeCurrent) {
    nodes.push({
      id: 'video-time',
      role: 'status',
      name: `${fmt(state.current)} / ${fmt(state.duration)}`,
      states: disabled,
      bounds: semRect(layout.timeCurrent),
    })
  }
  if (layout.fullscreen) {
    nodes.push({
      id: 'video-fullscreen',
      role: 'button',
      name: state.fullscreen ? VIDEO_EXIT_FULLSCREEN_TEXT : VIDEO_FULLSCREEN_TEXT,
      states: disabled,
      bounds: semRect(layout.fullscreen),
    })
  }
  // 加载
  if (layout.message && state.phase === 'loading') {
    nodes.push({ id: 'video-loading', role: 'status', name: VIDEO_LOADING_TEXT, states: { busy: true }, bounds: semRect(layout.message) })
  }
  // 错误
  if (layout.errorText) {
    const text = state.errorText || videoErrorText(state.src)
    const states: SemanticStates = { error: true }
    nodes.push({ id: 'video-error', role: 'alert', name: text, states, bounds: semRect(layout.errorText) })
  }
  if (layout.openLink) nodes.push({ id: 'video-link', role: 'button', name: VIDEO_OPEN_TEXT, bounds: semRect(layout.openLink) })
  // 外部播放器
  if (layout.externalText) nodes.push({ id: 'video-external', role: 'status', name: VIDEO_EXTERNAL_TEXT, bounds: semRect(layout.externalText) })
  if (layout.externalLink) nodes.push({ id: 'video-external-link', role: 'button', name: VIDEO_OPEN_PAGE_TEXT, bounds: semRect(layout.externalLink) })
  // 空
  if (layout.message && state.phase === 'empty') {
    nodes.push({ id: 'video-empty', role: 'alert', name: VIDEO_EMPTY_TEXT, bounds: semRect(layout.message) })
  }
  return nodes
}

// ---------------------------------------------------------------------------
// VideoShell
// ---------------------------------------------------------------------------

function rectSig(r: VideoRect | null): string {
  if (!r) return 'null'
  return `${r.x},${r.y},${r.width},${r.height}`
}

/**
 * 视频壳层:持有 VideoScene,产出语义节点,处理键盘焦点与指针命中,
 * 并把原生 video 叠层矩形(videoRect)经 onVideoRectChange 通知控制器。
 * 焦点环由本壳叠加绘制(VideoScene 不画)。动作经 onAction 交控制器。
 */
export class VideoShell implements RenderScene {
  readonly id = 'video-shell'
  private scene: VideoScene
  private opts: VideoShellOptions
  private env: SceneEnv | null = null
  private layout: VideoSceneLayout | null = null
  private focusId: string | null = null
  private lastNodeSig = ''
  /** rectSig 只会产出 'null' 或 "x,y,w,h",空串永不相撞:初值/unmount 重置用空串,
   *  否则 external/empty 相位直接挂载时首次 syncVideoRect 被签名去重吞掉。 */
  private lastRectSig = ''
  // ---- #t216c 状态条/提示(共享组件;绘制用壳层自有文本渲染器,mount 建/unmount 清)----
  private fonts: FontManager | null = null
  private uiText: UiTextRenderer | null = null
  private statusRows: ReaderStatusRow[] = []
  private readonly statusStack = new ReaderStatusStack({ onChange: () => this.env?.requestFrame() })

  constructor(scene: VideoScene, opts: VideoShellOptions = {}) {
    this.scene = scene
    this.opts = opts
  }

  mount(env: SceneEnv): void {
    this.env = env
    this.scene.mount(env)
    this.fonts = new FontManager()
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    this.relayoutStatus()
    this.syncRegistry()
    this.syncVideoRect()
    env.requestFrame()
  }

  unmount(): void {
    this.scene.unmount()
    this.env = null
    this.layout = null
    this.focusId = null
    this.lastNodeSig = ''
    this.lastRectSig = ''
    this.statusStack.dispose()
    this.statusRows = []
    this.uiText = null
    this.fonts = null
    this.opts.registry?.reset()
  }

  isAnimating(): boolean {
    return false
  }

  setState(partial: Partial<VideoSceneState>): void {
    this.scene.setState(partial)
    this.relayoutStatus()
    this.syncRegistry()
    this.syncVideoRect()
    this.env?.requestFrame()
  }

  statePublic(): VideoSceneState {
    return this.scene.statePublic()
  }

  getLayout(): VideoSceneLayout | null {
    return this.layout
  }

  /** 当前原生 video 叠层矩形(控制器据此摆放;external/empty 返回 null)。 */
  videoRect(): VideoRect | null {
    return this.layout?.video ?? null
  }

  /** 当前语义节点(控制器交给 SemanticDomLayer/SemanticRegistry)。 */
  nodes(): SemanticNode[] {
    if (!this.layout) return []
    return [...videoShellNodes(this.layout, this.scene.statePublic()), ...readerStatusNodes(this.statusRows, this.focusId)]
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

  /**
   * 状态行 + 视频避让布局重算(#t216c-fix;绘制/命中/语义/叠层矩形共用同一布局):
   * 1. 状态行:topInset = 信息头底 + 8(信息头几何与状态区/inset 无关,恒定);
   * 2. 视频避让:状态行底缘经 videoStatusInset 算 inset → videoLayout(w,h,state,inset)
   *    重算最终布局(状态条在视频上方,视频下移/缩小,状态行矩形与 layout.video 不相交);
   * 3. 场景同步:setStatusInset 让 VideoScene 绘制的视频边框/消息区同一口径。
   * 收敛性:步骤 1 只依赖信息头(与 inset 无关)→ 步骤 2 的 inset 不影响步骤 1 的行几何,
   * 一次重排即不动点(无需迭代;单测 gpu-video.test.js 锁定「状态行与视频不相交」)。
   */
  private relayoutStatus(): void {
    if (!this.env) {
      this.statusRows = []
      return
    }
    const state = this.scene.statePublic()
    const head = (this.layout ?? videoLayout(this.env.width, this.env.height, state)).bookName
    const topInset = head ? head.y + head.height + 8 : 8
    const measure = makeReaderStatusMeasure(this.uiText ? (s: string) => this.uiText!.measure(s, STATUS_FONT) : null)
    const rows = readerStatusRows(
      this.env.width,
      this.env.height,
      { top: topInset, bottom: 0, left: 0, right: 0 },
      this.statusStack.specs(),
      measure,
    )
    this.statusRows = rows
    const statusBottom = rows.length > 0 ? Math.max(...rows.map((r) => r.banner.y + r.banner.height)) : 0
    this.layout = videoLayout(this.env.width, this.env.height, state, videoStatusInset(statusBottom))
    this.scene.setStatusInset(videoStatusInset(statusBottom))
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

  draw(env: SceneEnv, dtMs: number): void {
    this.env = env
    // #t216c-fix 状态条/视频避让先重算(场景绘制的视频边框与壳层布局同一口径),再画场景。
    this.relayoutStatus()
    this.scene.draw(env, dtMs)
    // #t216c 状态条:画在 WebGL2 画布上(原生 video 叠层之下),信息头之下;
    // 布局已经 videoStatusInset 避让,状态行矩形在视频矩形之外(不被不透明叠层遮盖)。
    if (this.statusRows.length > 0 && this.uiText) {
      drawReaderStatusRows(env, this.statusRows, this.uiText)
      // #t216c-fix:提交本帧状态文字批量(pdf/comic/文字壳 draw 末均有此步;video/audio 壳此前
      // 缺失 → 状态文字仅靠 collect() 新字形时的偶然 flush 画出首帧横幅,动作按钮标签永不可见
      // 且批量每帧泄漏增长)。无状态行时不进本分支,旧布局/旧截图零改。
      this.uiText.flushQuads(env)
    }
    this.drawFocusRing(env)
    this.syncRegistry()
    this.syncVideoRect()
  }

  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type === 'keydown') return PREVENT_KEYS.has(ev.key)
    return false
  }

  onInput(ev: RenderInputEvent): void {
    if (ev.type === 'keydown') {
      this.handleKey(ev.key, ev.shiftKey === true)
      return
    }
    if (!this.layout) return
    if (ev.type === 'pointerdown' || ev.type === 'touchstart') {
      // #t216c 状态条命中优先于场景控件(条在内容之上):动作 → 立即激活并聚焦;条背景 → 吞掉。
      const stHit = readerStatusHit(this.statusRows, ev.x, ev.y)
      if (stHit) {
        if (stHit.part === 'action') {
          this.setFocus(readerStatusNodeIds(stHit.rowIndex).action)
          this.activateStatusAction(stHit.rowIndex)
        }
        this.env?.requestFrame()
        return
      }
      const hit = videoShellHit(this.layout, ev.x, ev.y)
      if (hit) {
        this.setFocus(HIT_TO_FOCUS[hit])
        const action = HIT_TO_ACTION[hit]
        if (action) this.opts.onAction?.(action)
        if (hit === 'seek') this.scene.onInput?.(ev)
        this.env?.requestFrame()
        return
      }
    }
    // 指针移动/抬起(含进度拖动)交给场景
    this.scene.onInput?.(ev)
  }

  /**
   * 焦点移动(Tab/Shift+Tab/pointer 命中):同步写 scene state 的 focused 透传位
   * (statePublic 经控制器透出,冒烟/E2E 据此断言;drawFocusRing 仍读本字段)。
   */
  private setFocus(id: string | null): void {
    this.focusId = id
    this.scene.setState({ focused: id })
  }

  private handleKey(key: string, shift: boolean): void {
    if (key === 'Tab') {
      const order = this.layout
        ? [...videoShellFocusOrder(this.layout, this.scene.statePublic()), ...readerStatusFocusIds(this.statusRows)]
        : []
      this.setFocus(videoShellNextFocus(this.focusId, shift ? 'Shift+Tab' : 'Tab', order))
      this.env?.requestFrame()
      return
    }
    if (ACTIVATE_KEYS.has(key)) {
      if (this.focusId) {
        // #t216c 状态条动作按钮:Enter/空格激活。
        const stRow = readerStatusActionRowId(this.focusId)
        if (stRow >= 0) {
          this.activateStatusAction(stRow)
          return
        }
        const action = FOCUS_TO_ACTION[this.focusId]
        if (action) this.opts.onAction?.(action)
      }
      return
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (this.focusId === 'video-progress') {
        const st = this.scene.statePublic()
        if (this.layout?.controlsDisabled) return
        const delta = key === 'ArrowRight' ? 5 : -5
        const seconds = videoSeekStep(st.current, delta, st.duration)
        this.opts.onAction?.({ type: 'seek', seconds })
      }
      return
    }
    // Escape 及其余键:无动作(全屏退出交给浏览器)
  }

  /** 语义集合仅在节点签名变化时写 registry(batch 合并为一次通知;无 registry 时跳过)。 */
  private syncRegistry(): void {
    const reg = this.opts.registry
    if (!reg) return
    const nodes = this.nodes()
    const sig = JSON.stringify(nodes)
    if (sig === this.lastNodeSig) return
    this.lastNodeSig = sig
    reg.batch(() => {
      reg.reset()
      for (const n of nodes) reg.upsert(n)
    })
  }

  /** 叠层矩形仅在变化时回调控制器(external/empty → null)。 */
  private syncVideoRect(): void {
    if (!this.opts.onVideoRectChange) return
    const sig = rectSig(this.videoRect())
    if (sig === this.lastRectSig) return
    this.lastRectSig = sig
    this.opts.onVideoRectChange(this.videoRect())
  }

  private getFocusBounds(focusId: string): SemanticRect | null {
    const l = this.layout
    if (!l) return null
    // #t216c 状态条动作按钮焦点环(与壳层按钮同环色)。
    const stRect = readerStatusFocusRect(this.statusRows, focusId)
    if (stRect) return stRect
    const node = videoShellNodes(l, this.scene.statePublic()).find((n) => n.id === focusId)
    return node?.bounds ?? null
  }

  private drawFocusRing(env: SceneEnv): void {
    if (!this.focusId) return
    const b = this.getFocusBounds(this.focusId)
    if (!b) return
    const pad = 3
    const x = b.x - pad
    const y = b.y - pad
    const w = b.width + pad * 2
    const h = b.height + pad * 2
    const lw = 2
    env.draw.line(x, y, x + w, y, lw, FOCUS_RING)
    env.draw.line(x, y + h, x + w, y + h, lw, FOCUS_RING)
    env.draw.line(x, y, x, y + h, lw, FOCUS_RING)
    env.draw.line(x + w, y, x + w, y + h, lw, FOCUS_RING)
  }
}
