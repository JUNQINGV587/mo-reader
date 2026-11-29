/**
 * 阅读页手势判定（#152）：滑动翻页 / 快速轻扫 / 长按选词。
 *
 * 纯函数：只看按下到抬起的位移、时长和翻页形态，输出 none | prev | next | longpress；
 * 计时、选词与翻页动画由 CanvasReader 负责（翻页一律复用现有 turn(±1)）。
 * 滚动阅读由 ScrollReader 的原生滚动承载，纵向手势不翻页，因此 scroll 模式只留长按。
 */
import type { ReaderPageAnimation } from './settings.js'

export type ReaderGesture = 'none' | 'prev' | 'next' | 'longpress'

/** 手势物理模式：page 为分页阅读，scroll 为原生滚动阅读（纵向手势交给浏览器滚动）。 */
export type ReaderGestureMode = 'page' | 'scroll'

export interface ReaderGestureInput {
  /** 水平位移（px），向右为正 */
  dx: number
  /** 垂直位移（px），向下为正 */
  dy: number
  /** 按下到抬起的时长（ms） */
  durationMs: number
  /** 当前翻页形态归一化后的手势模式 */
  mode: ReaderGestureMode
  /** 用户可调的翻页距离阈值（px），缺省 60 */
  threshold?: number
}

/** 长按判定：按住 ≥500ms 且位移 <10px 进入选词/查字典。 */
export const LONG_PRESS_MS = 500
export const LONG_PRESS_TOLERANCE = 10

/** 滑动判定：主轴位移 ≥60px，或速度 ≥0.5px/ms 且主轴位移 ≥20px。 */
export const SWIPE_DISTANCE = 60
export const SWIPE_MIN_DISTANCE = 20
export const SWIPE_SPEED = 0.5

/**
 * 是否渲染原生滚动阅读视图。滚动是阅读形态而不是翻页动画：
 * 减少动效/墨水屏只关平滑滚动，不把连续阅读退回分页。
 */
export function isScrollReading(animation: ReaderPageAnimation): boolean {
  return animation === 'scroll' || animation === 'paragraph'
}

/** 翻页形态 → 手势模式；滚动/段落走原生滚动，其余形态按分页处理。 */
export function gestureModeFor(animation: ReaderPageAnimation): ReaderGestureMode {
  return isScrollReading(animation) ? 'scroll' : 'page'
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0
}

/** 按下到抬起的整体速度（px/ms）；时长为 0 且有位移按无穷快处理。 */
function speedOf(distance: number, durationMs: number): number {
  if (durationMs > 0) return distance / durationMs
  return distance > 0 ? Number.POSITIVE_INFINITY : 0
}

export function resolveReaderGesture(input: ReaderGestureInput): ReaderGesture {
  const dx = finite(input.dx)
  const dy = finite(input.dy)
  const durationMs = Math.max(0, finite(input.durationMs))
  const distance = Math.hypot(dx, dy)

  // 长按优先：按住够久且几乎没动，进入选词而不是翻页
  if (durationMs >= LONG_PRESS_MS && distance < LONG_PRESS_TOLERANCE) return 'longpress'

  const horizontal = Math.abs(dx) > Math.abs(dy)
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  const fast = speedOf(distance, durationMs) >= SWIPE_SPEED

  if (input.mode === 'scroll') {
    // 滚动模式：纵向拖动由 ScrollReader 的原生 overflow 滚动接管，
    // 这里任何方向都不输出翻页，避免一次拖动同时滚动内容又切页。
    return 'none'
  }

  // 分页形态只认水平：纵向与对角线不误翻页
  if (!horizontal) return 'none'
  const threshold = finite(input.threshold ?? 0) > 0 ? finite(input.threshold ?? 0) : SWIPE_DISTANCE
  const minimum = Math.min(SWIPE_MIN_DISTANCE, threshold)
  if (ax >= threshold || (fast && ax >= minimum)) return dx < 0 ? 'next' : 'prev'
  return 'none'
}
