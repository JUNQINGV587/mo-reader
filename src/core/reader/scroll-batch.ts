/**
 * 长章按段分块渲染的窗口（#189）。
 *
 * 十万字级单章一次性挂 DOM 会把首屏卡住几百毫秒；切段解析本身很便宜
 * （整章一次完成），贵的是段落节点，所以这里只回答「这一章当前挂哪一段」，
 * 由阅读器按视口位置向上/向下扩窗。所有函数都是纯的，宿主负责量高度与补偿。
 */

/** 首次打开时每章最多挂多少段。 */
export const PARAGRAPH_BUDGET = 120
/** 触到窗口边界时一次多挂多少段。 */
export const PARAGRAPH_STEP = 80
/** 视口段落距离窗口边界多少段以内就扩窗。 */
export const PARAGRAPH_MARGIN = 12

export interface ParagraphWindow {
  /** 已挂载段落的起始下标（含） */
  start: number
  /** 已挂载段落的结束下标（不含） */
  end: number
}

type Edge = 'top' | 'bottom'

function countOf(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0
}

function intOf(value: number, fallback = 0): number {
  return Number.isFinite(value) ? Math.trunc(value) : fallback
}

/** 把窗口收敛到 [0, count] 内；空章恒为 {0,0}。 */
export function clampParagraphWindow(window: ParagraphWindow, count: number): ParagraphWindow {
  const total = countOf(count)
  if (total === 0) return { start: 0, end: 0 }
  const start = Math.min(total, Math.max(0, intOf(window?.start)))
  const end = Math.min(total, Math.max(start, intOf(window?.end, start)))
  return { start, end }
}

/**
 * 首次挂载的窗口：默认从章首挂起；
 * 给了锚点段（定位/恢复进度）就围绕它挂，保证锚点一定落在窗口里。
 */
export function initialParagraphWindow(
  count: number,
  anchorIndex?: number | null,
  budget = PARAGRAPH_BUDGET,
): ParagraphWindow {
  const total = countOf(count)
  if (total === 0) return { start: 0, end: 0 }
  const size = Math.max(1, Math.min(total, intOf(budget, PARAGRAPH_BUDGET)))
  if (anchorIndex === null || anchorIndex === undefined || !Number.isFinite(anchorIndex)) {
    return { start: 0, end: size }
  }
  const anchor = Math.min(total - 1, Math.max(0, Math.trunc(anchorIndex)))
  const half = Math.floor(size / 2)
  const start = Math.min(total - size, Math.max(0, anchor - half))
  return { start, end: start + size }
}

/** 向一侧扩窗；那一侧已经到头就返回 null，调用方据此改发章节请求。 */
export function expandParagraphWindow(
  window: ParagraphWindow,
  count: number,
  edge: Edge,
  step = PARAGRAPH_STEP,
): ParagraphWindow | null {
  const total = countOf(count)
  const current = clampParagraphWindow(window, total)
  const size = Math.max(1, intOf(step, PARAGRAPH_STEP))
  if (edge === 'bottom') {
    if (current.end >= total) return null
    return { start: current.start, end: Math.min(total, current.end + size) }
  }
  if (current.start <= 0) return null
  return { start: Math.max(0, current.start - size), end: current.end }
}

/** 整章是否已全部挂载（头顶到尾）；空章算已满。 */
export function windowIsComplete(window: ParagraphWindow, count: number): boolean {
  const total = countOf(count)
  if (total === 0) return true
  const current = clampParagraphWindow(window, total)
  return current.start === 0 && current.end >= total
}

/**
 * 视口段落是否贴近还能扩的那一侧。
 * 整章已挂满、或这一侧已到头时返回 null，避免无意义的扩窗。
 */
export function nearParagraphEdge(
  window: ParagraphWindow,
  index: number,
  count: number,
  margin = PARAGRAPH_MARGIN,
): Edge | null {
  const total = countOf(count)
  const current = clampParagraphWindow(window, total)
  if (total === 0) return null
  const position = intOf(index, -1)
  if (position < current.start || position >= current.end) return null
  const near = Math.max(1, intOf(margin, PARAGRAPH_MARGIN))
  if (current.end < total && current.end - 1 - position < near) return 'bottom'
  if (current.start > 0 && position - current.start < near) return 'top'
  return null
}

/** 定位到某一段之前先把窗口挪过去，保证目标段落已经挂载。 */
export function ensureParagraphVisible(
  window: ParagraphWindow,
  count: number,
  index: number,
  budget = PARAGRAPH_BUDGET,
): ParagraphWindow {
  const total = countOf(count)
  const current = clampParagraphWindow(window, total)
  if (total === 0) return { start: 0, end: 0 }
  const target = Math.min(total - 1, Math.max(0, intOf(index)))
  if (target >= current.start && target < current.end) return current
  return initialParagraphWindow(total, target, budget)
}
