/**
 * 滚动阅读的段落切分与标记（#152）。
 *
 * 原生滚动视图按段落渲染 DOM；高亮/划线按原文绝对偏移切段，
 * 偏移口径与 paginate.ts 一致（换行归一化、段首段尾空白裁掉、空行保留占位）。
 */

export interface ScrollSegment {
  text: string
  /** 在归一化全文中的绝对起始下标（含） */
  start: number
  /** 绝对结束下标（不含） */
  end: number
  highlight: boolean
  underline: boolean
}

export interface ScrollParagraph {
  /** 段落原文中的起始下标（已裁掉段首空白；空行为原换行位置） */
  start: number
  end: number
  text: string
  segments: ScrollSegment[]
}

export interface ScrollMarkOptions {
  highlight?: { start: number; end: number } | null
  underlines?: readonly string[]
  /** 宿主额外给的绝对偏移标记：笔记用底色、划线用下划线，可同时存在多条。 */
  marks?: readonly { start: number; end: number; underline?: boolean; highlight?: boolean }[]
}

interface MarkRange {
  start: number
  end: number
  highlight: boolean
  underline: boolean
}

/** 与 paginate.ts 相同的换行归一化，保证绝对偏移一致。 */
export function normalizeScrollText(text: string): string {
  return String(text ?? '').replace(/\r\n?/g, '\n')
}

/** 标题是否需要单独渲染：正文已以标题开头时不再显示，避免重复。 */
export function showScrollTitle(text: string, title: string | undefined, titleMode: number | undefined): boolean {
  const rawTitle = String(title ?? '').trim()
  if (!rawTitle) return false
  // 2 = 隐藏标题，与 paginate 的 titleAlignOf 一致
  if (titleMode === 2) return false
  return !normalizeScrollText(text).trimStart().startsWith(rawTitle)
}

function collectMarkRanges(
  content: string,
  contentStart: number,
  contentEnd: number,
  options: ScrollMarkOptions,
): MarkRange[] {
  const marks: MarkRange[] = []
  const highlight = options.highlight
  if (highlight && Number.isFinite(highlight.start) && Number.isFinite(highlight.end)) {
    const start = Math.max(contentStart, Math.min(contentEnd, Math.trunc(highlight.start)))
    const end = Math.max(contentStart, Math.min(contentEnd, Math.trunc(highlight.end)))
    if (end > start) marks.push({ start, end, highlight: true, underline: false })
  }
  const quotes = (options.underlines ?? [])
    .map((quote) => String(quote ?? '').trim())
    .filter((quote) => quote.length > 0)
  for (const quote of quotes) {
    let from = 0
    while (from <= content.length) {
      const index = content.indexOf(quote, from)
      if (index < 0) break
      marks.push({
        start: contentStart + index,
        end: contentStart + index + quote.length,
        highlight: false,
        underline: true,
      })
      from = index + Math.max(1, quote.length)
    }
  }
  for (const mark of options.marks ?? []) {
    const start = Math.max(contentStart, Math.min(contentEnd, Math.trunc(Number(mark.start))))
    const end = Math.max(contentStart, Math.min(contentEnd, Math.trunc(Number(mark.end))))
    if (end <= start) continue
    marks.push({
      start,
      end,
      highlight: mark.highlight === true,
      underline: mark.underline !== false,
    })
  }
  return marks.sort((left, right) => left.start - right.start || left.end - right.end)
}

/** 把一段正文按标记边界切成语义相同的片段；段内没有任何标记时整段一个片段。 */
function buildSegments(
  content: string,
  contentStart: number,
  marks: readonly MarkRange[],
): ScrollSegment[] {
  if (!content) return []
  if (marks.length === 0) {
    return [{ text: content, start: contentStart, end: contentStart + content.length, highlight: false, underline: false }]
  }
  const boundaries = new Set<number>([0, content.length])
  for (const mark of marks) {
    boundaries.add(Math.max(0, Math.min(content.length, mark.start - contentStart)))
    boundaries.add(Math.max(0, Math.min(content.length, mark.end - contentStart)))
  }
  const points = [...boundaries].sort((left, right) => left - right)
  const segments: ScrollSegment[] = []
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index]
    const to = points[index + 1]
    if (to <= from) continue
    const absoluteStart = contentStart + from
    const absoluteEnd = contentStart + to
    const highlight = marks.some((mark) => mark.highlight && mark.start < absoluteEnd && mark.end > absoluteStart)
    const underline = marks.some((mark) => mark.underline && mark.start < absoluteEnd && mark.end > absoluteStart)
    const text = content.slice(from, to)
    const previous = segments[segments.length - 1]
    if (previous && previous.highlight === highlight && previous.underline === underline) {
      previous.text += text
      previous.end = absoluteEnd
    } else {
      segments.push({ text, start: absoluteStart, end: absoluteEnd, highlight, underline })
    }
  }
  return segments
}

/**
 * 按换行切段。结尾的纯空白段会被去掉（与 paginate 一致）；
 * 段中的空行保留为空段落，用来还原段间距。
 */
export function buildScrollParagraphs(text: string, options: ScrollMarkOptions = {}): ScrollParagraph[] {
  const normalized = normalizeScrollText(text)
  const rawParagraphs: Array<{ raw: string; start: number }> = []
  let position = 0
  for (const raw of normalized.split('\n')) {
    rawParagraphs.push({ raw, start: position })
    position += raw.length + 1
  }
  while (rawParagraphs.length > 1) {
    const last = rawParagraphs[rawParagraphs.length - 1]
    if (last.raw.trim() !== '') break
    rawParagraphs.pop()
  }
  return rawParagraphs.map((paragraph) => {
    const content = paragraph.raw.trim()
    if (!content) {
      return { start: paragraph.start, end: paragraph.start, text: '', segments: [] }
    }
    const leading = paragraph.raw.length - paragraph.raw.trimStart().length
    const contentStart = paragraph.start + leading
    const contentEnd = contentStart + content.length
    const marks = collectMarkRanges(content, contentStart, contentEnd, options)
    return {
      start: contentStart,
      end: contentEnd,
      text: content,
      segments: buildSegments(content, contentStart, marks),
    }
  })
}
