/**
 * 文字阅读手势（#152 / #184）：只保留长按选词。
 *
 * 文字阅读固定为滚动形态，纵向拖动由阅读场景的惯性滚动（ui-scroll）接管，
 * 横向/斜向滑动也不再翻页，因此这里只判定长按。
 */
import type { ReaderPageAnimation } from './settings.js'

export type ReaderGesture = 'none' | 'longpress'

export interface ReaderGestureInput {
  /** 水平位移（px），向右为正 */
  dx: number
  /** 垂直位移（px），向下为正 */
  dy: number
  /** 按下到抬起的时长（ms） */
  durationMs: number
}

/** 长按判定：按住 ≥500ms 且位移 <10px 进入选词/查字典。 */
export const LONG_PRESS_MS = 500
export const LONG_PRESS_TOLERANCE = 10

/**
 * 是否渲染原生滚动阅读视图。滚动是阅读形态而不是翻页动画：
 * 减少动效/墨水屏只关平滑滚动，不把连续阅读退回分页。
 */
export function isScrollReading(animation: ReaderPageAnimation): boolean {
  return animation === 'scroll' || animation === 'paragraph'
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0
}

export function resolveReaderGesture(input: ReaderGestureInput): ReaderGesture {
  const dx = finite(input.dx)
  const dy = finite(input.dy)
  const durationMs = Math.max(0, finite(input.durationMs))
  const distance = Math.hypot(dx, dy)

  // 长按：按住够久且几乎没动，进入选词；其余手势交给原生滚动
  if (durationMs >= LONG_PRESS_MS && distance < LONG_PRESS_TOLERANCE) return 'longpress'
  return 'none'
}
