/**
 * 滚动容器物理(纯函数,无 DOM/计时器)。
 *
 * 滚轮冲量 → 惯性衰减(指数摩擦)→ 越界弹性钳制(橡皮筋)→ 弹簧回位。
 * 拖动为 1:1 跟随 + 速度估计(由容器侧喂样本,这里只给平滑与钳制)。
 * 全部以 dt 秒为输入,便于单测与确定性重放。
 */

export interface ScrollState {
  /** 内容滚动偏移(逻辑 px,0 = 顶部)。 */
  offset: number
  /** 速度(逻辑 px/s,正 = 向下滚动)。 */
  velocity: number
}

export const SCROLL = {
  /** 惯性摩擦系数(指数衰减 /s)。 */
  FRICTION: 3.2,
  /** 滚轮 deltaY → 速度冲量增益(px/s per px)。 */
  WHEEL_GAIN: 9,
  MAX_VELOCITY: 4200,
  /** 回位弹簧刚度/阻尼(临界阻尼附近)。 */
  SPRING_K: 170,
  SPRING_C: 26,
  /** 橡皮筋最大视觉越界(px)。 */
  ELASTIC_MAX: 72,
  /** 橡皮筋阻力(越界部分乘以此系数)。 */
  RUBBER: 0.35,
  /** 低于此速度视为停稳。 */
  MIN_FLING: 14,
  SETTLE_DIST: 0.5,
  SETTLE_VEL: 5,
} as const

/** 合法偏移范围 [0, max];max ≤ 0 时钳到 0。 */
export function clampOffset(offset: number, max: number): number {
  if (max <= 0) return 0
  return Math.max(0, Math.min(max, offset))
}

/** 越界橡皮筋:超出 [0,max] 的部分按 RUBBER 压缩,封顶 ELASTIC_MAX。 */
export function rubberOffset(offset: number, max: number): number {
  if (max <= 0) return 0
  if (offset < 0) return -Math.min(SCROLL.ELASTIC_MAX, -offset * SCROLL.RUBBER)
  if (offset > max) return max + Math.min(SCROLL.ELASTIC_MAX, (offset - max) * SCROLL.RUBBER)
  return offset
}

/** 滚轮 deltaY → 速度冲量(向下滚 delta>0 → 正速度)。 */
export function wheelImpulse(deltaY: number): number {
  return deltaY * SCROLL.WHEEL_GAIN
}

export function clampVelocity(v: number): number {
  return Math.max(-SCROLL.MAX_VELOCITY, Math.min(SCROLL.MAX_VELOCITY, v))
}

/** 惯性一步:指数摩擦;越界时切换到弹簧回位。返回 settled 表示停稳。 */
export function stepInertia(s: ScrollState, max: number, dtMs: number): { state: ScrollState; settled: boolean } {
  const dt = Math.min(dtMs, 64) / 1000
  if (s.offset < 0 || s.offset > max) {
    return stepSpring(s, clampOffset(s.offset, max), dtMs)
  }
  const decay = Math.exp(-SCROLL.FRICTION * dt)
  const velocity = s.velocity * decay
  const offset = s.offset + s.velocity * dt * 0.5 + velocity * dt * 0.5
  if (Math.abs(velocity) < SCROLL.MIN_FLING) {
    return { state: { offset: clampOffset(offset, max), velocity: 0 }, settled: true }
  }
  if (offset >= max) return { state: { offset: max, velocity: 0 }, settled: true }
  if (offset <= 0) return { state: { offset: 0, velocity: 0 }, settled: true }
  return { state: { offset, velocity }, settled: false }
}

/** 弹簧回位一步(半隐式欧拉);settled 表示收敛。 */
export function stepSpring(
  s: ScrollState,
  target: number,
  dtMs: number,
): { state: ScrollState; settled: boolean } {
  const dt = Math.min(dtMs, 64) / 1000
  const a = -SCROLL.SPRING_K * (s.offset - target) - SCROLL.SPRING_C * s.velocity
  const velocity = s.velocity + a * dt
  const offset = s.offset + velocity * dt
  if (Math.abs(offset - target) < SCROLL.SETTLE_DIST && Math.abs(velocity) < SCROLL.SETTLE_VEL) {
    return { state: { offset: target, velocity: 0 }, settled: true }
  }
  return { state: { offset, velocity }, settled: false }
}

export function isSettled(s: ScrollState, target: number): boolean {
  return Math.abs(s.offset - target) < SCROLL.SETTLE_DIST && Math.abs(s.velocity) < SCROLL.SETTLE_VEL
}

/** 拖动态:偏移 1:1 跟随(越界走橡皮筋),速度取样本平滑值。 */
export function dragOffset(rawOffset: number, max: number): number {
  return rubberOffset(rawOffset, max)
}

/** 由最近位移样本(时间升序)估计拖动速度 px/s:取时间窗内最旧样本。 */
export function dragVelocity(samples: ReadonlyArray<{ t: number; y: number }>, windowMs = 90): number {
  if (samples.length < 2) return 0
  const last = samples[samples.length - 1]
  let first = samples[0]
  for (let i = samples.length - 1; i >= 0; i--) {
    first = samples[i]
    if (last.t - samples[i].t > windowMs) break
  }
  const dt = (last.t - first.t) / 1000
  if (dt <= 0) return 0
  return clampVelocity((last.y - first.y) / dt)
}

/** 窗口化可见范围:[first, last] 含端点;overscan 行上下各多渲染。 */
export function visibleRange(
  offset: number,
  viewportHeight: number,
  itemHeight: number,
  overscan: number,
  itemCount: number,
): { first: number; last: number } {
  if (itemHeight <= 0 || itemCount <= 0) return { first: 0, last: -1 }
  const firstRaw = Math.floor(offset / itemHeight) - overscan
  const lastRaw = Math.ceil((offset + viewportHeight) / itemHeight) - 1 + overscan
  const first = Math.max(0, Math.min(itemCount - 1, firstRaw))
  const last = Math.max(0, Math.min(itemCount - 1, lastRaw))
  if (itemCount === 0) return { first: 0, last: -1 }
  return { first, last: Math.max(first, last) }
}

/** 网格窗口化:按行计算可见行范围。 */
export function gridVisibleRange(
  offset: number,
  viewportHeight: number,
  rowHeight: number,
  overscan: number,
  rowCount: number,
): { firstRow: number; lastRow: number } {
  if (rowHeight <= 0 || rowCount <= 0) return { firstRow: 0, lastRow: -1 }
  const firstRaw = Math.floor(offset / rowHeight) - overscan
  const lastRaw = Math.ceil((offset + viewportHeight) / rowHeight) - 1 + overscan
  return {
    firstRow: Math.max(0, Math.min(rowCount - 1, firstRaw)),
    lastRow: Math.max(0, Math.min(rowCount - 1, lastRaw)),
  }
}