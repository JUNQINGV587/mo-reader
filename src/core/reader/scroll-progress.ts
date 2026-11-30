/**
 * 滚动阅读的定位换算（#152 / #184）。
 *
 * 文字阅读不显示页码；估算页号只作为搜索、朗读、旧进度迁移的定位单位，
 * 由「页号 → 滚动位置」映射到真实滚动，不再需要从滚动位置反推页码。
 */

/** 可滚动距离；视口比内容高（或尺寸异常）时按 0 处理。 */
export function maxScrollTop(viewportHeight: number, contentHeight: number): number {
  if (!Number.isFinite(viewportHeight) || !Number.isFinite(contentHeight)) return 0
  return Math.max(0, contentHeight - viewportHeight)
}

/** 估算页号 → 该页起始位置对应的滚动比例；末页刚好是 1 之前的最后一屏。 */
export function scrollRatioForPage(page: number, totalPages: number): number {
  const total = Number.isFinite(totalPages) ? Math.max(1, Math.trunc(totalPages)) : 1
  if (total <= 1) return 0
  const index = Number.isFinite(page) ? Math.trunc(page) : 0
  return Math.min(total - 1, Math.max(0, index)) / total
}

/** 估算页号 → 滚动位置；末页贴底，其余页落在页起点。 */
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

/**
 * 方向键单次小步滚动量：视口高度的 `fraction`（默认 1/10 屏），至少 1px。
 * 视口尺寸异常时退回 1px，保证按键始终有反馈。
 */
export function smallScrollStep(viewportHeight: number, fraction = 0.1): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 1
  const ratio = Number.isFinite(fraction) && fraction > 0 ? fraction : 0.1
  return Math.max(1, Math.round(viewportHeight * ratio))
}
