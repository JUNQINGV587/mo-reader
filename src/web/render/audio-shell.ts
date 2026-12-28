// audio-shell.ts — 音频阅读壳层(语义节点 / 原生字段规格 / 焦点 / 命中 / AudioShell 包装)。
//
// 规格 #194 子票 #215 第一张卡 t215a。参考 PdfShell(t214b):壳层持有 AudioScene,
// 产出语义节点(audio-* id)与原生 select 字段规格(audio-stop / audio-rate),
// 处理键盘焦点循环与指针命中,把动作经 onAction 交给控制器;控制器把节点交给
// SemanticDomLayer、字段交给 NativeInputLayer、audio 元素/流媒体引擎自管。
//
// 硬约束:本文件被 esbuild 打进 dist/test(单测导入纯函数),**不得 import 流媒体播放库 /
// DOM 专有 / Vite 专有模块**(只在 AudioShell 实例方法里经 env 间接使用绘制)。
// 语义 role 无 link/slider:链接用 button、进度条用 status(见 audioShellNodes)。

import type {
  RGBA,
  RenderInputEvent,
  RenderScene,
  SceneEnv,
} from './types'
import type { SemanticNode, SemanticRect, SemanticStates, SemanticRegistry } from './ui-semantic'
import type { NativeFieldSpec } from './native-input'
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
import { AUDIO_STOP_CHOICES, type AudioStopChoice } from '../../core/reader/audio-timer'
import {
  AudioScene,
  audioLayout,
  audioShellHit,
  audioShellFocusOrder,
  audioShellNextFocus,
  audioSeekStep,
  audioFormatTime,
  audioSourceLabel,
  AUDIO_OPEN_LINK,
  AUDIO_OPEN_EXTERNAL_LINK,
  AUDIO_EXTERNAL_TEXT,
  AUDIO_EMPTY_TEXT,
  AUDIO_LOADING_TEXT,
  type AudioSceneState,
  type AudioSceneLayout,
  type AudioShellHitId,
} from './audio-scene'

// ---------------------------------------------------------------------------
// 倍速档位(对齐旧 AudioReader.vue AUDIO_RATES;字段选项 value/label)
// ---------------------------------------------------------------------------

export const AUDIO_RATE_VALUES: readonly string[] = ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2']

// ---------------------------------------------------------------------------
// 原生字段规格(纯函数,单测导入)
// ---------------------------------------------------------------------------

/**
 * 原生 select 字段规格:定时(audio-stop)+ 倍速(audio-rate)。
 * error/external/empty 不供给(返回空数组);loading 仍供给(进度不可拖由场景处理)。
 * 字段 id 与语义节点 id 不重复(audio-stop/audio-rate 不出现在 audioShellNodes)。
 */
export function audioFieldSpecs(layout: AudioSceneLayout, state: AudioSceneState): NativeFieldSpec[] {
  if (state.phase === 'error' || state.phase === 'external' || state.phase === 'empty') return []
  const specs: NativeFieldSpec[] = []
  if (layout.stopField) {
    specs.push({
      id: 'audio-stop',
      name: '定时',
      kind: 'select',
      x: layout.stopField.x,
      y: layout.stopField.y,
      width: layout.stopField.width,
      height: layout.stopField.height,
      value: state.stopChoice,
      options: AUDIO_STOP_CHOICES.map((c) => ({ value: c.value, label: c.label })),
    })
  }
  if (layout.rateField) {
    specs.push({
      id: 'audio-rate',
      name: '倍速',
      kind: 'select',
      x: layout.rateField.x,
      y: layout.rateField.y,
      width: layout.rateField.width,
      height: layout.rateField.height,
      value: String(state.rate),
      options: AUDIO_RATE_VALUES.map((v) => ({ value: v, label: `${v}×` })),
    })
  }
  return specs
}

// ---------------------------------------------------------------------------
// 语义节点(纯函数,单测导入)
// ---------------------------------------------------------------------------

function semRect(r: AudioSceneLayout['card'] | null): SemanticRect | undefined {
  if (!r) return undefined
  return { x: r.x, y: r.y, width: r.width, height: r.height }
}

/**
 * 语义节点集合(id 前缀 audio-;role 仅合法值;name 非空;bounds 都有)。
 * 常驻:audio-back(#t216e 顶条返回,首位)/audio-book/audio-title/audio-source-label/audio-prev/audio-toggle/audio-next/
 * audio-time/audio-progress;定时激活追加 audio-remaining/audio-stop-cancel/audio-timer-notice;
 * error→audio-error+audio-link;external→audio-external+audio-external-link;empty→audio-empty;
 * loading→audio-loading(states.busy)。error/external/empty 隐藏传输节点(布局矩形为 null)。
 * focusId(#t216e 焦点镜像,comic-shell.ts:458/pdf-shell.ts:412 同口径):仅焦点节点合并
 * states.focused=true(不破坏 disabled/busy/error 等既有 states);不可聚焦节点永不写入。
 */
export function audioShellNodes(layout: AudioSceneLayout, state: AudioSceneState, focusId?: string | null): SemanticNode[] {
  const nodes: SemanticNode[] = []
  const fmt = audioFormatTime
  // 顶条返回(#t216e;焦点序首位,与 comic-back/pdf-back 一致)
  nodes.push({ id: 'audio-back', role: 'button', name: '返回', bounds: semRect(layout.back) })
  // 信息头(常驻)
  nodes.push({ id: 'audio-book', role: 'heading', name: state.bookName || '音频', bounds: semRect(layout.bookName) })
  nodes.push({ id: 'audio-title', role: 'heading', name: state.title || '当前章节', bounds: semRect(layout.title) })
  nodes.push({ id: 'audio-source-label', role: 'status', name: audioSourceLabel(state.local), bounds: semRect(layout.sourceBadge) })
  // 传输(ready/loading)
  if (layout.prev) nodes.push({ id: 'audio-prev', role: 'button', name: '上一章', bounds: semRect(layout.prev) })
  if (layout.toggle) {
    nodes.push({ id: 'audio-toggle', role: 'button', name: state.playing ? '暂停' : '播放', bounds: semRect(layout.toggle) })
  }
  if (layout.next) nodes.push({ id: 'audio-next', role: 'button', name: '下一章', bounds: semRect(layout.next) })
  if (layout.progress) {
    nodes.push({
      id: 'audio-progress',
      role: 'status',
      name: `播放进度 ${fmt(state.current)} / ${fmt(state.duration)}`,
      bounds: semRect(layout.progress),
    })
  }
  if (layout.timeCurrent) {
    nodes.push({ id: 'audio-time', role: 'status', name: `${fmt(state.current)} / ${fmt(state.duration)}`, bounds: semRect(layout.timeCurrent) })
  }
  // 定时(timerActive)
  if (layout.remaining && state.remaining) {
    nodes.push({ id: 'audio-remaining', role: 'status', name: state.remaining, bounds: semRect(layout.remaining) })
  }
  if (layout.stopCancel) {
    nodes.push({ id: 'audio-stop-cancel', role: 'button', name: '取消', bounds: semRect(layout.stopCancel) })
  }
  if (layout.timerNotice && state.timerNotice) {
    nodes.push({ id: 'audio-timer-notice', role: 'status', name: state.timerNotice, bounds: semRect(layout.timerNotice) })
  }
  // 错误
  if (layout.errorText && state.errorText) {
    const states: SemanticStates = { error: true }
    nodes.push({ id: 'audio-error', role: 'alert', name: state.errorText, states, bounds: semRect(layout.errorText) })
  }
  if (layout.openLink) nodes.push({ id: 'audio-link', role: 'button', name: AUDIO_OPEN_LINK, bounds: semRect(layout.openLink) })
  // 外部播放器
  if (layout.externalText) nodes.push({ id: 'audio-external', role: 'status', name: AUDIO_EXTERNAL_TEXT, bounds: semRect(layout.externalText) })
  if (layout.externalLink) nodes.push({ id: 'audio-external-link', role: 'button', name: AUDIO_OPEN_EXTERNAL_LINK, bounds: semRect(layout.externalLink) })
  // 空 / 加载
  if (layout.message && state.phase === 'empty') {
    nodes.push({ id: 'audio-empty', role: 'alert', name: AUDIO_EMPTY_TEXT, bounds: semRect(layout.message) })
  }
  if (layout.message && state.phase === 'loading') {
    nodes.push({ id: 'audio-loading', role: 'status', name: AUDIO_LOADING_TEXT, states: { busy: true }, bounds: semRect(layout.message) })
  }
  // #t216e 焦点镜像:仅焦点节点写 focused(合并既有 states;audio-stop/audio-rate 等原生字段
  // id 不在节点集合里,find 落空即不写,不可聚焦节点永不被标焦点)。
  if (focusId) {
    const target = nodes.find((n) => n.id === focusId)
    if (target) target.states = { ...(target.states ?? {}), focused: true }
  }
  return nodes
}

// ---------------------------------------------------------------------------
// 动作 + AudioShell
// ---------------------------------------------------------------------------

/** 壳层交给控制器的判别联合动作。 */
export type AudioShellAction =
  | { type: 'prev' }
  | { type: 'next' }
  | { type: 'toggle' }
  | { type: 'seek'; seconds: number }
  | { type: 'stop'; value: string }
  | { type: 'rate'; value: number }
  | { type: 'stop-cancel' }
  | { type: 'open-link' }
  | { type: 'external-link' }

export interface AudioShellOptions {
  onAction?: (action: AudioShellAction) => void
  onFieldsChange?: (specs: NativeFieldSpec[]) => void
  /** 语义注册表:壳层在 mount/draw/setState 把节点写入(供 SemanticDomLayer 渲染)。 */
  registry?: SemanticRegistry
  /** 顶条返回(#t216e;audio-back 命中/Enter/Space/Escape 同动作,对照 PdfShellOptions.onBack)。 */
  onBack?: () => void
}

const ACTIVATE_KEYS = new Set(['Enter', ' ', 'Spacebar'])
// #t216e Escape 入 prevent(与 pdf-shell.ts:697 同口径):音频/视频壳 Escape → onBack,不放行默认行为。
const PREVENT_KEYS = new Set(['Tab', 'Enter', ' ', 'Spacebar', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])

/** 命中 id → 焦点语义 id。 */
const HIT_TO_FOCUS: Record<AudioShellHitId, string> = {
  back: 'audio-back',
  prev: 'audio-prev',
  toggle: 'audio-toggle',
  next: 'audio-next',
  seek: 'audio-progress',
  'stop-cancel': 'audio-stop-cancel',
  'open-link': 'audio-link',
  'external-link': 'audio-external-link',
}

/** 命中 id → 动作(seek 由场景拖动经控制器 onSeek 处理,此处无动作)。 */
const HIT_TO_ACTION: Partial<Record<AudioShellHitId, AudioShellAction>> = {
  prev: { type: 'prev' },
  toggle: { type: 'toggle' },
  next: { type: 'next' },
  'stop-cancel': { type: 'stop-cancel' },
  'open-link': { type: 'open-link' },
  'external-link': { type: 'external-link' },
}

/** 焦点语义 id → 激活动作(progress/stop/rate 无激活动作)。 */
const FOCUS_TO_ACTION: Partial<Record<string, AudioShellAction>> = {
  'audio-prev': { type: 'prev' },
  'audio-toggle': { type: 'toggle' },
  'audio-next': { type: 'next' },
  'audio-stop-cancel': { type: 'stop-cancel' },
  'audio-link': { type: 'open-link' },
  'audio-external-link': { type: 'external-link' },
}

const FOCUS_RING: RGBA = [158, 199, 176, 255]

// ---- #t216e 顶条返回钮绘制常量(comic-shell.ts:67/933 同风格:白底 0.1 + 亮字)----
const BACK_BTN_BG: RGBA = [255, 255, 255, 255]
const BACK_TEXT = '返回'
const BACK_FONT = 14
const BACK_TEXT_COLOR = 'rgb(242, 239, 232)'

/**
 * 音频壳层:持有 AudioScene,产出语义节点/原生字段,处理键盘焦点与指针命中。
 * 焦点环由本壳叠加绘制(AudioScene 不画)。动作经 onAction 交控制器。
 * #t216e:顶条返回钮(audio-back)绘制/命中/键盘激活/Escape 同 onBack;焦点镜像 states.focused。
 */
export class AudioShell implements RenderScene {
  readonly id = 'audio-shell'
  private scene: AudioScene
  private opts: AudioShellOptions
  private env: SceneEnv | null = null
  private layout: AudioSceneLayout | null = null
  private focusId: string | null = null
  private lastFieldSig = ''
  private lastNodeSig = ''
  // ---- #t216c 状态条/提示(共享组件;绘制用壳层自有文本渲染器,mount 建/unmount 清)----
  private fonts: FontManager | null = null
  private uiText: UiTextRenderer | null = null
  private statusRows: ReaderStatusRow[] = []
  private readonly statusStack = new ReaderStatusStack({ onChange: () => this.env?.requestFrame() })

  constructor(scene: AudioScene, opts: AudioShellOptions = {}) {
    this.scene = scene
    this.opts = opts
  }

  mount(env: SceneEnv): void {
    this.env = env
    this.scene.mount(env)
    this.layout = audioLayout(env.width, env.height, this.scene.statePublic())
    this.fonts = new FontManager()
    this.uiText = new UiTextRenderer(this.fonts, env.cache)
    this.relayoutStatus()
    this.syncFields()
    this.syncRegistry()
    env.requestFrame()
  }

  unmount(): void {
    this.scene.unmount()
    this.env = null
    this.layout = null
    this.focusId = null
    this.lastFieldSig = ''
    this.lastNodeSig = ''
    this.statusStack.dispose()
    this.statusRows = []
    this.uiText = null
    this.fonts = null
    this.opts.registry?.reset()
  }

  isAnimating(): boolean {
    return false
  }

  setState(partial: Partial<AudioSceneState>): void {
    this.scene.setState(partial)
    if (this.env) this.layout = audioLayout(this.env.width, this.env.height, this.scene.statePublic())
    this.syncFields()
    this.syncRegistry()
    this.env?.requestFrame()
  }

  statePublic(): AudioSceneState {
    return this.scene.statePublic()
  }

  getLayout(): AudioSceneLayout | null {
    return this.layout
  }

  /** 当前语义节点(控制器交给 SemanticDomLayer/SemanticRegistry)。 */
  nodes(): SemanticNode[] {
    if (!this.layout) return []
    return [...audioShellNodes(this.layout, this.scene.statePublic(), this.focusId), ...readerStatusNodes(this.statusRows, this.focusId)]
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

  /** 状态行布局重算(信息头之下;绘制/命中/语义共用同一布局)。 */
  private relayoutStatus(): void {
    if (!this.env || !this.layout) {
      this.statusRows = []
      return
    }
    const head = this.layout.bookName
    const topInset = head ? head.y + head.height + 8 : 8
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

  /** 当前原生字段规格(控制器交给 NativeInputLayer)。 */
  fieldSpecs(): NativeFieldSpec[] {
    if (!this.layout) return []
    return audioFieldSpecs(this.layout, this.scene.statePublic())
  }

  draw(env: SceneEnv, dtMs: number): void {
    this.env = env
    this.layout = audioLayout(env.width, env.height, this.scene.statePublic())
    this.scene.draw(env, dtMs)
    // #t216e 顶条返回钮(视口左上,comic/pdf 返回绘制风格:圆角底 + 「返回」文字;自带 flush)。
    this.drawBack(env)
    // #t216c 状态条:画在场景内容之上(信息头之下);布局重算后绘制。
    this.relayoutStatus()
    if (this.statusRows.length > 0 && this.uiText) {
      drawReaderStatusRows(env, this.statusRows, this.uiText)
      // #t216c-fix2:提交本帧状态文字批量(与 video-shell 同形;ui-reader-status.ts:338 注明
      // 文字经 uiText.drawText 批量累积、壳层负责本帧末 flushQuads)。此前缺失 → 状态文字仅靠
      // collect() 新字形时的偶然 flush 画出首帧横幅,动作按钮标签永不可见且批量每帧泄漏增长。
      // 无状态行时不进本分支,既有绘制/布局/截图零改。
      this.uiText.flushQuads(env)
    }
    this.drawFocusRing(env)
    this.syncRegistry()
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
          this.focusId = readerStatusNodeIds(stHit.rowIndex).action
          this.activateStatusAction(stHit.rowIndex)
        }
        this.env?.requestFrame()
        return
      }
      const hit = audioShellHit(this.layout, ev.x, ev.y)
      if (hit) {
        this.focusId = HIT_TO_FOCUS[hit]
        const action = HIT_TO_ACTION[hit]
        if (action) this.opts.onAction?.(action)
        // #t216e 返回命中:立即 onBack(与 Enter/Escape 同动作;命中优先在 audioShellHit 首位)。
        if (hit === 'back') this.callVoid(this.opts.onBack)
        if (hit === 'seek') this.scene.onInput?.(ev)
        this.env?.requestFrame()
        return
      }
    }
    // 指针移动/抬起(含进度拖动)交给场景
    this.scene.onInput?.(ev)
  }

  private handleKey(key: string, shift: boolean): void {
    if (key === 'Tab') {
      const order = this.layout
        ? [...audioShellFocusOrder(this.layout, this.scene.statePublic()), ...readerStatusFocusIds(this.statusRows)]
        : []
      this.focusId = audioShellNextFocus(this.focusId, shift ? 'Shift+Tab' : 'Tab', order)
      this.env?.requestFrame()
      return
    }
    if (ACTIVATE_KEYS.has(key)) {
      if (this.focusId) {
        // #t216e 返回节点:Enter/Space → onBack(与命中同动作)。
        if (this.focusId === 'audio-back') {
          this.callVoid(this.opts.onBack)
          return
        }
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
      if (this.focusId === 'audio-progress') {
        const st = this.scene.statePublic()
        const delta = key === 'ArrowRight' ? 5 : -5
        const seconds = audioSeekStep(st.current, delta, st.duration)
        this.opts.onAction?.({ type: 'seek', seconds })
      }
      return
    }
    // #t216e Escape → onBack(对照 pdf-shell.ts:775/comic-shell.ts:746 口径);其余键:无动作。
    if (key === 'Escape') {
      this.callVoid(this.opts.onBack)
      return
    }
  }

  /** 外部回调异常隔离(对照 pdf-shell callVoid;壳层内不再包)。 */
  private callVoid(fn: (() => void) | undefined): void {
    if (!fn) return
    try {
      fn()
    } catch {
      /* 外部回调异常不影响壳层 */
    }
  }

  /**
   * 顶条返回钮绘制(#t216e;comic-shell.ts:933/pdf-shell drawButton 同风格:
   * 圆角底 + 居中「返回」文字;共享渲染层绘制,不新增 DOM)。自带 flushQuads,
   * 与状态条分支的 flush 互不影响(无新字形时 flush 为空操作)。
   */
  private drawBack(env: SceneEnv): void {
    const l = this.layout
    const uiText = this.uiText
    if (!l || !uiText) return
    env.draw.roundRect(l.back.x, l.back.y, l.back.width, l.back.height, 10, BACK_BTN_BG, 0.1)
    uiText.drawText(env, BACK_TEXT, l.back.x + l.back.width / 2, l.back.y + (l.back.height - BACK_FONT) / 2, BACK_FONT, BACK_TEXT_COLOR, { align: 'center' })
    uiText.flushQuads(env)
  }

  private syncFields(): void {
    if (!this.opts.onFieldsChange) return
    const specs = this.fieldSpecs()
    const sig = `${specs.length}|${specs.map((s) => `${s.id}=${s.value ?? ''}`).join('&')}`
    if (sig === this.lastFieldSig) return
    this.lastFieldSig = sig
    this.opts.onFieldsChange(specs)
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

  private getFocusBounds(focusId: string): SemanticRect | null {
    const l = this.layout
    if (!l) return null
    // #t216c 状态条动作按钮焦点环(与壳层按钮同环色)。
    const stRect = readerStatusFocusRect(this.statusRows, focusId)
    if (stRect) return stRect
    if (focusId === 'audio-stop' && l.stopField) return semRect(l.stopField) ?? null
    if (focusId === 'audio-rate' && l.rateField) return semRect(l.rateField) ?? null
    const node = audioShellNodes(l, this.scene.statePublic()).find((n) => n.id === focusId)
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
