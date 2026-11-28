/**
 * 滚动阅读的进度换算（#152）。
 *
 * 滚动阅读没有真正的「页」，页码只是按滚动比例对分页排版总页数的估算：
 * 宿主仍用 page 事件保存进度，页脚仍能显示第几页；纯函数，方便单测边界。
 */

export function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

/** 可滚动距离；视口比内容高（或尺寸异常）时按 0 处理。 */
export function maxScrollTop(viewportHeight: number, contentHeight: number): number {
  if (!Number.isFinite(viewportHeight) || !Number.isFinite(contentHeight)) return 0
  return Math.max(0, contentHeight - viewportHeight)
}

/** 当前滚动比例 0~1；内容不足一屏时固定为 0。 */
export function scrollRatio(scrollTop: number, viewportHeight: number, contentHeight: number): number {
  const max = maxScrollTop(viewportHeight, contentHeight)
  if (max <= 0) return 0
  const top = Number.isFinite(scrollTop) ? Math.min(max, Math.max(0, scrollTop)) : 0
  return top / max
}

/** 滚动比例 → 估算页号（0 基）；越界夹到首/末页。 */
export function pageForScrollRatio(ratio: number, totalPages: number): number {
  const total = Number.isFinite(totalPages) ? Math.max(1, Math.trunc(totalPages)) : 1
  if (total <= 1) return 0
  // 加极小 epsilon：页边界按比例算回来时可能差一个浮点位（如 333/1000*3），避免落到上一页
  return Math.min(total - 1, Math.floor(clampRatio(ratio) * total + 1e-9))
}

/** 估算页号 → 该页起始位置对应的滚动比例；末页刚好是 1 之前的最后一屏。 */
export function scrollRatioForPage(page: number, totalPages: number): number {
  const total = Number.isFinite(totalPages) ? Math.max(1, Math.trunc(totalPages)) : 1
  if (total <= 1) return 0
  const index = Number.isFinite(page) ? Math.trunc(page) : 0
  return Math.min(total - 1, Math.max(0, index)) / total
}

/** 估算页号 → scrollTop；末页贴底，避免停在最后一点却显示不是末页。 */
export function scrollTopForPage(
  page: number,
  totalPages: number,
  viewportHeight: number,
  contentHeight: number,
): number {
  const max = maxScrollTop(viewportHeight, contentHeight)
  if (max <= 0) return 0
  const total = Number.isFinite(totalPages) ? Math.max(1, Math.trunc(totalPages)) : 1
  // 只有一页时停在顶部，不能因为“末页”就贴底
  if (total <= 1) return 0
  const index = Number.isFinite(page) ? Math.trunc(page) : 0
  if (index >= total - 1) return Math.round(max)
  // 向上取整：四舍五入可能让 scrollTop 落在页边界前一丁点，算回页码就成了上一页
  return Math.min(Math.round(max), Math.ceil(scrollRatioForPage(index, total) * max))
}

/** 内容高度 → 至少一页；尺寸缺失时按一页。 */
export function totalPagesForContent(contentHeight: number, viewportHeight: number): number {
  if (!Number.isFinite(contentHeight) || !(viewportHeight > 0)) return 1
  return Math.max(1, Math.ceil(Math.max(0, contentHeight) / viewportHeight))
}

/** 直接由 scrollTop 求估算页号。 */
export function pageForScrollTop(
  scrollTop: number,
  viewportHeight: number,
  contentHeight: number,
  totalPages: number,
): number {
  return pageForScrollRatio(scrollRatio(scrollTop, viewportHeight, contentHeight), totalPages)
}
