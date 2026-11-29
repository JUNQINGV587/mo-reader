/**
 * 自动滚动（#181）——纯逻辑，时钟由外部注入。
 *
 * 只回答「什么时候该向下滚一屏、什么时候暂停、什么时候到书末停下」，
 * 真正的滚动、章节加载、常亮与提示都由宿主执行，因此这里没有 DOM、rAF 或定时器。
 *
 * 暂停模型：任一暂停原因存在即暂停；全部清空后自动恢复并重新计时（不追赶快滚）。
 * 用户主动停止会回到 idle，之后原因增减都不会再启动。
 */

export type AutoScrollStatus = 'idle' | 'running' | 'paused'

/** 自动滚动暂停原因：任一存在即暂停，全部清空才恢复。 */
export type AutoScrollPauseReason =
  | 'chrome'
  | 'toc'
  | 'settings'
  | 'hidden'
  | 'tts'
  | 'loading'
  | 'load-failed'

export type AutoScrollTick =
  | { kind: 'idle' }
  | { kind: 'wait' }
  | { kind: 'scroll' }

export const AUTO_SCROLL_MIN_SECONDS = 1
export const AUTO_SCROLL_MAX_SECONDS = 60
export const AUTO_SCROLL_DEFAULT_SECONDS = 10
export const AUTO_SCROLL_BOOK_END_MESSAGE = '已到全书末尾'

/** 暂停原因的中文说明，给状态条显示「为什么停住」。 */
export const AUTO_SCROLL_PAUSE_LABELS: Record<AutoScrollPauseReason, string> = {
  chrome: '菜单展开',
  toc: '目录打开',
  settings: '设置打开',
  hidden: '页面不可见',
  tts: '正在朗读',
  loading: '正在加载章节',
  'load-failed': '章节加载失败',
}

export interface AutoScrollOptions {
  /** 注入时钟，测试用假时钟；默认 Date.now */
  now?: () => number
}

const clampSeconds = (value: number): number => {
  const rounded = Math.round(value)
  return Math.min(AUTO_SCROLL_MAX_SECONDS, Math.max(AUTO_SCROLL_MIN_SECONDS, rounded))
}

export class AutoScrollController {
  private readonly now: () => number
  private active = false
  private userPaused = false
  private secondsValue = AUTO_SCROLL_DEFAULT_SECONDS
  private reasons = new Set<AutoScrollPauseReason>()
  private dueAt = 0
  private noticeValue = ''

  constructor(options: AutoScrollOptions = {}) {
    this.now = options.now ?? (() => Date.now())
  }

  get status(): AutoScrollStatus {
    if (!this.active) return 'idle'
    return this.userPaused || this.reasons.size > 0 ? 'paused' : 'running'
  }

  get seconds(): number {
    return this.secondsValue
  }

  get notice(): string {
    return this.noticeValue
  }

  /** 状态条文案；未开始时为空字符串。 */
  get label(): string {
    return this.active ? `自动滚动 · ${this.secondsValue} 秒` : ''
  }

  /** 当前暂停原因的中文说明；运行中或未开始为空字符串。 */
  get pauseLabel(): string {
    if (this.status !== 'paused') return ''
    if (this.userPaused) return '已暂停'
    const [first] = this.reasons
    return first ? AUTO_SCROLL_PAUSE_LABELS[first] : ''
  }

  get pausedReasons(): AutoScrollPauseReason[] {
    return [...this.reasons]
  }

  /** 改间隔：运行中立即按新间隔重新计时；暂停/未开始只记录新值。 */
  setSeconds(value: number): void {
    if (!Number.isFinite(value)) return
    this.secondsValue = clampSeconds(value)
    if (this.status === 'running') this.resetTimer()
  }

  start(): void {
    this.active = true
    this.userPaused = false
    this.reasons.clear()
    this.noticeValue = ''
    this.resetTimer()
  }

  /** 用户主动停止：回到 idle；之后暂停原因增减都不会自动恢复。 */
  stop(): void {
    this.active = false
    this.userPaused = false
    this.reasons.clear()
    this.noticeValue = ''
  }

  /** 界面上的「暂停」按钮：用户暂停，原因清空也不自动恢复，需 resume。 */
  pause(): void {
    if (!this.active) return
    this.userPaused = true
  }

  /** 界面上的「继续」：清掉用户暂停；还有自动原因时保持暂停。 */
  resume(): void {
    if (!this.active) return
    this.userPaused = false
    this.noticeValue = ''
    if (this.reasons.size === 0) this.resetTimer()
  }

  addPauseReason(reason: AutoScrollPauseReason): void {
    if (!this.active) return
    if (this.reasons.has(reason)) return
    this.reasons.add(reason)
  }

  /** 原因清空即恢复，并从当前时刻重新计时，避免后台回来追赶式猛滚。 */
  removePauseReason(reason: AutoScrollPauseReason): void {
    if (!this.active) return
    if (!this.reasons.delete(reason)) return
    if (this.status === 'running') this.resetTimer()
  }

  /** 手动滚动（滚轮、触摸、键盘、点击）后重置计时；暂停中不改变状态。 */
  notifyManualScroll(): void {
    if (this.status === 'running') this.resetTimer()
  }

  /** 全书末尾：立即停止并留下提示；未在运行时返回 false。 */
  end(): boolean {
    if (!this.active) return false
    this.active = false
    this.userPaused = false
    this.reasons.clear()
    this.noticeValue = AUTO_SCROLL_BOOK_END_MESSAGE
    return true
  }

  /** 宿主循环调用；到点返回该滚一屏。 */
  tick(): AutoScrollTick {
    if (this.status !== 'running') return { kind: 'idle' }
    if (this.now() < this.dueAt) return { kind: 'wait' }
    this.resetTimer()
    return { kind: 'scroll' }
  }

  private resetTimer(): void {
    this.dueAt = this.now() + this.secondsValue * 1000
  }
}
