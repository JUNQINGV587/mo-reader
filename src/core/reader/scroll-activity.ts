/**
 * 程序化滚动窗口（#190）。
 *
 * 阅读器自己发起的滚动（平滑下一屏、补挂后的位置补偿）也会触发 scroll 事件。
 * 如果宿主要靠这些事件判断「用户在滚」，就会把自动滚动/阅读计时反复重置；
 * 一个固定的短窗口又盖不住浏览器平滑滚动的全部时长。
 *
 * 做法：发起滚动时开一个窗口，窗口内每来一次 scroll 事件就续一小段，
 * 最后一条事件后等 `SCROLL_SETTLE_MS` 再把控制权还给用户——
 * 平滑动画多长都能盖住，用户真正接管时窗口早已过期。
 */

/** 浏览器平滑滚动的常见时长上限（Chrome 约 300–500ms），初始窗口至少盖住它。 */
export const SMOOTH_SCROLL_MS = 480
/** 最后一条 scroll 事件之后再等这么久，才把手势还给用户。 */
export const SCROLL_SETTLE_MS = 120
/** 减少动效时的即时滚动：没有动画可等，用短窗口，别吞掉紧接着的用户滚动。 */
export const INSTANT_SCROLL_MS = 80
/** 一次程序化滚动的总窗口上限：防止连续事件把窗口一直续下去、吞掉真正的用户手势。 */
export const MAX_PROGRAMMATIC_MS = 2000

export interface ScrollActivityGate {
  /** 我自己开始滚了（平滑用 SMOOTH_SCROLL_MS，即时传 INSTANT_SCROLL_MS）。 */
  markProgrammatic(now: number, durationMs?: number): void
  /** 窗口内又来了一个 scroll 事件：续期；窗口已过期则什么都不做。 */
  noteScroll(now: number): void
  /** 此刻的滚动是不是我自己发的。 */
  isProgrammatic(now: number): boolean
}

export function createScrollActivityGate(): ScrollActivityGate {
  let until = Number.NEGATIVE_INFINITY
  let limit = Number.NEGATIVE_INFINITY

  return {
    markProgrammatic(now, durationMs = SMOOTH_SCROLL_MS) {
      until = now + Math.max(0, durationMs)
      limit = now + MAX_PROGRAMMATIC_MS
    },
    noteScroll(now) {
      if (now >= until) return
      until = Math.min(limit, Math.max(until, now + SCROLL_SETTLE_MS))
    },
    isProgrammatic(now) {
      return now < until
    },
  }
}
