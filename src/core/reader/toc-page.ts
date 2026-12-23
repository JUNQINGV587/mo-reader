/** 目录分页：200 章一页，跳到指定章节只需算页码，不逐页加载。 */
export const TOC_PAGE_SIZE = 200

/** 0 起章节下标所在页码（1 起）。非法下标回落到第 1 页。 */
export function tocPageForIndex(index: number, pageSize = TOC_PAGE_SIZE): number {
  if (!Number.isFinite(index) || index < 0) return 1
  const size = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : TOC_PAGE_SIZE
  return Math.floor(Math.floor(index) / size) + 1
}

export type ChapterJumpResult =
  | { ok: true; index: number; page: number }
  | { ok: false; message: string }

/** 校验用户输入的章节号；index 为 0 起下标，page 为 1 起页码。 */
export function parseChapterJump(raw: unknown, total: number, pageSize = TOC_PAGE_SIZE): ChapterJumpResult {
  const count = Number.isFinite(total) ? Math.floor(total) : 0
  if (count <= 0) return { ok: false, message: '目录还没有加载完成' }
  const text = String(raw ?? '').trim()
  if (!text) return { ok: false, message: '请输入章节号' }
  if (!/^\d+$/.test(text)) return { ok: false, message: '请输入整数章节号' }
  const number = Number(text)
  if (!Number.isSafeInteger(number) || number < 1 || number > count) {
    return { ok: false, message: `章节号需在 1–${count} 之间` }
  }
  const index = number - 1
  return { ok: true, index, page: tocPageForIndex(index, pageSize) }
}

/** 目录倒序时，自然下标与显示位置互换；越界原样返回。 */
export function tocDisplayIndex(index: number, total: number, reversed: boolean): number {
  const count = Math.max(0, Math.floor(total))
  const safe = Math.floor(index)
  if (!reversed || safe < 0 || safe >= count) return safe
  return count - 1 - safe
}

/* ---------- #t204c1 目录面板纯逻辑(过滤/显示序/窗口;供 reader-toc 与单测复用) ---------- */

/** 目录来源条目(最小面):index 与 chapters 下标一致;卷分隔/无 url 条目可含。 */
export interface TocChapterSource {
  index: number
  title?: string
  isVolume?: boolean
  url?: string
}

/** 目录列表行(显示序;卷行 isVolume=true,不可点、不计入可导航章数)。 */
export interface TocRow {
  chapterIndex: number
  title: string
  isVolume: boolean
}

/** 行是否可导航(非卷分隔且标题非空白)。 */
export function tocIsNavigable(row: TocRow): boolean {
  return !row.isVolume && row.title.trim().length > 0
}

/**
 * 过滤:按原始标题 includes(query.trim()) 子串匹配;query 空/全空白返回全部。
 * 卷条目同样参与过滤(其标题可命中),但是否可导航由 tocIsNavigable 决定。
 */
export function tocFilterRows(chapters: readonly TocChapterSource[], query: string): TocRow[] {
  const rows: TocRow[] = (chapters ?? []).map((c) => ({
    chapterIndex: Number.isFinite(c?.index) ? Math.floor(c.index) : 0,
    title: c?.title ?? '',
    isVolume: c?.isVolume === true,
  }))
  const q = String(query ?? '').trim()
  if (!q) return rows
  return rows.filter((r) => r.title.includes(q))
}

/** 显示序:正序保持原顺序;倒序整体反转(卷条目一起反转,但仍不可点、不计入 total)。 */
export function tocDisplayRows(rows: readonly TocRow[], reversed: boolean): TocRow[] {
  return reversed ? [...rows].reverse() : [...rows]
}

/** 过滤后列表的可导航章数(排除卷分隔与无 title 空项)。 */
export function tocNavTotal(rows: readonly TocRow[]): number {
  let n = 0
  for (const r of rows ?? []) if (tocIsNavigable(r)) n++
  return n
}

/**
 * 章节号(1 起,可导航章自然顺序)→ 显示序行位置;越界返回 null。
 * number 先映射为自然序可导航下标 p=number-1,经 tocDisplayIndex 得显示序可导航位 d,
 * 再在显示序行中定位第 d 个可导航行的位置。倒序与正序映射一致。
 */
export function tocRowPosForNumber(
  rows: readonly TocRow[],
  number: number,
  total: number,
  reversed: boolean,
): number | null {
  const count = Math.max(0, Math.floor(total))
  if (count <= 0) return null
  const n = Number(number)
  if (!Number.isFinite(n)) return null
  const p = Math.trunc(n) - 1
  if (p < 0 || p >= count) return null
  const d = tocDisplayIndex(p, count, reversed)
  let seen = 0
  for (let i = 0; i < rows.length; i++) {
    if (tocIsNavigable(rows[i])) {
      if (seen === d) return i
      seen++
    }
  }
  return null
}

/** 当前章自然下标 → 显示序行位置(不分可导航性,用于页定位);不在列表返回 null。 */
export function tocRowPosForChapter(rows: readonly TocRow[], chapterIndex: number): number | null {
  const target = Number.isFinite(chapterIndex) ? Math.floor(chapterIndex) : NaN
  if (Number.isNaN(target)) return null
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].chapterIndex === target) return i
  }
  return null
}

/**
 * 分页窗口:第 page 页(1 起)起 loadedPages 页共 loadedPages*TOC_PAGE_SIZE 行。
 * hasMore=窗口未覆盖全部行;loadedEnd=窗口内可导航行数(加载更多按钮的已加载计数)。
 */
export function tocWindowRows(
  rows: readonly TocRow[],
  page: number,
  loadedPages: number,
): { rows: TocRow[]; hasMore: boolean; loadedEnd: number } {
  const size = TOC_PAGE_SIZE
  const p = Math.max(1, Math.floor(page))
  const lp = Math.max(1, Math.floor(loadedPages))
  const start = (p - 1) * size
  const end = start + lp * size
  const windowRows = rows.slice(start, end)
  const hasMore = end < rows.length
  let loadedEnd = 0
  for (const r of windowRows) if (tocIsNavigable(r)) loadedEnd++
  return { rows: windowRows, hasMore, loadedEnd }
}
