// rAF 时间差帧调度器:只在「有待决请求或场景动画中」排帧,静态即自停(静态不重绘)。
// 环境无关:requestFrame/cancelFrame 注入——test/render-core.test.js 用假时钟直接驱动,
// 因此本文件只允许可剥离语法(无 enum/参数属性/命名空间)。

export interface SchedulerHooks {
  /** 排一帧回调;返回句柄供取消。浏览器侧即 requestAnimationFrame。 */
  requestFrame(callback: (nowMs: number) => void): number
  /** 取消未执行的排帧。 */
  cancelFrame(handle: number): void
}

export interface SchedulerConfig {
  /** 场景是否处于动画期:true → 每 tick 连续排帧。 */
  isAnimating(): boolean
  /** 画一帧:dtMs 为与上一帧的时间差(启动/恢复后首帧为 0,钳制 0..250)。 */
  onFrame(dtMs: number): void
}

/** dt 上限:标签页挂起/断点恢复后的巨大间隔不放大成动画跳变。 */
const MAX_DT_MS = 250

export class FrameScheduler {
  /** 已画帧总数(测试断言「静态停帧/动画连续排帧」的观测点)。 */
  frameCount = 0

  private hooks: SchedulerHooks
  private config: SchedulerConfig | null = null
  private rafHandle = -1
  private pendingFrame = false
  private running = false
  private lastFrameTime: number | null = null

  constructor(hooks: SchedulerHooks) {
    this.hooks = hooks
  }

  configure(config: SchedulerConfig): void {
    this.config = config
  }

  /** 标记一帧待决;未运行则启动调度。同窗多次请求合并为一帧。 */
  requestFrame(): void {
    this.pendingFrame = true
    if (!this.running) {
      this.running = true
      this.schedule()
    }
  }

  /** 取消待决帧并停止调度;此后 requestFrame 可重新启动。 */
  stop(): void {
    if (this.rafHandle !== -1) {
      this.hooks.cancelFrame(this.rafHandle)
      this.rafHandle = -1
    }
    this.running = false
    this.pendingFrame = false
  }

  get isRunning(): boolean {
    return this.running
  }

  private schedule(): void {
    this.rafHandle = this.hooks.requestFrame((nowMs) => this.tick(nowMs))
  }

  private tick(nowMs: number): void {
    this.rafHandle = -1
    const config = this.config
    if (!config) {
      this.running = false
      return
    }
    const animating = config.isAnimating()
    if (!animating && !this.pendingFrame) {
      // 动画结束且无新请求:本帧不画,调度自停(静态画面不持续重绘)。
      this.running = false
      return
    }
    const dt =
      this.lastFrameTime === null
        ? 0
        : Math.min(Math.max(nowMs - this.lastFrameTime, 0), MAX_DT_MS)
    this.lastFrameTime = nowMs
    this.pendingFrame = false
    this.frameCount++
    try {
      config.onFrame(dt)
    } catch (error) {
      // 单帧绘制异常不能让调度器永久停摆(否则界面冻结、后续输入再也不重绘)。
      console.error('[render] 帧回调失败:', error)
    }
    if (config.isAnimating() || this.pendingFrame) this.schedule()
    else this.running = false
  }
}
