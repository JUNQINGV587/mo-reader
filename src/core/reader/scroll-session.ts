/**
 * 章滚动窗（#178）：把相邻章节接成一条连续滚动流时，窗口本身的状态。
 *
 * 这个模块只管「窗口里装了哪些章、该不该再要下一章、请求处于什么状态」，
 * 不碰 DOM、不排版、不发请求；宿主（阅读页）负责按它给出的章序号取内容，
 * 取到后再 appendChapter 回来。
 *
 * 扩展位（#179 / #180，本票不实现）：
 * - 段落锚点与进度换算会用到 streamOffsetOf 提供的章界字符偏移；
 * - 向上回补与裁剪会在此增加向后插章与窗口上限，当前只有向前追加。
 */

export interface ScrollChapter {
  /** 全书目录里的章序号（chapters 数组下标）。 */
  index: number
  /** 章标题原文；显示规则（标题替换规则）由宿主应用。 */
  title: string
  /** 章正文原文；替换规则/简繁转换由宿主在渲染前应用。 */
  text: string
}

export interface ScrollMetrics {
  /** 滚动容器的 scrollTop。 */
  scrollTop: number
  /** 可视区高度（px）。 */
  viewportHeight: number
  /** 滚动内容总高度（px）。 */
  contentHeight: number
}

export type ScrollAppendPhase = 'idle' | 'loading' | 'failed'

export interface ScrollSessionSnapshot {
  /** 窗口内已装的章，按阅读顺序。 */
  chapters: readonly ScrollChapter[]
  /** 窗口首章序号。 */
  start: number
  /** 窗口末章序号。 */
  end: number
  /** 追加请求状态。 */
  phase: ScrollAppendPhase
  /** 正在加载或上次失败的章序号；idle 时为 null。 */
  pending: number | null
  /** 还能否向后追加；末章为 false。 */
  canAppend: boolean
  /** 下一章序号；没有下一章为 null。 */
  next: number | null
  /** 距底部几屏触发追加（宿主透传给阅读页做同一判断）。 */
  screensBeforeRequest: number
}

export interface ScrollSessionOptions {
  /** 全书可读章序号，按阅读顺序；允许不连续（跳过卷标题等不可读项）。 */
  order: readonly number[]
  /** 打开时定位的章序号。 */
  startChapter: number
  /** 起始章内容；缺省时窗口为空，等 appendChapter 装入。 */
  chapter?: ScrollChapter
  /** 距底部几屏触发追加，默认 2。 */
  screensBeforeRequest?: number
}

export interface ScrollSession {
  snapshot(): ScrollSessionSnapshot
  /**
   * 把取到的章追加到窗口末尾。只接受紧接末章的下一章，重复或乱序返回 false。
   */
  appendChapter(chapter: ScrollChapter): boolean
  /** 滚动位置是否已进入距底触发区（只在 idle 时为 true）。 */
  shouldRequestNext(metrics: ScrollMetrics): boolean
  /** 登记一次「在飞」请求并返回要请求的章序号；在飞/失败/末章时返回 null。 */
  requestNext(): number | null
  /** 把在飞请求标记为失败；没有在飞请求时返回 false。 */
  failNext(): boolean
  /** 失败后重试，重新标记 loading 并返回章序号；非失败态返回 null。 */
  retryNext(): number | null
  /** 章界在窗口正文流里的字符偏移（前面各章正文长度之和）；不在窗口内返回 null。 */
  streamOffsetOf(index: number): number | null
}

function normalizeIndex(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null
}

function normalizeChapter(chapter: ScrollChapter): ScrollChapter {
  const index = normalizeIndex(chapter?.index)
  if (index === null) throw new TypeError('scroll-session: chapter.index 必须是有限数字')
  return {
    index,
    title: typeof chapter.title === 'string' ? chapter.title : '',
    text: typeof chapter.text === 'string' ? chapter.text : '',
  }
}

export function createScrollSession(options: ScrollSessionOptions): ScrollSession {
  const order: number[] = []
  for (const value of options.order ?? []) {
    const index = normalizeIndex(value)
    if (index !== null && !order.includes(index)) order.push(index)
  }

  const normalizedStart = normalizeIndex(options.startChapter)
  if (normalizedStart === null) throw new TypeError('scroll-session: startChapter 必须是有限数字')
  const startChapter: number = normalizedStart

  const requestedScreens = options.screensBeforeRequest
  const screensBeforeRequest =
    typeof requestedScreens === 'number' && Number.isFinite(requestedScreens) && requestedScreens >= 0
      ? requestedScreens
      : 2

  let chapters: ScrollChapter[] = options.chapter ? [normalizeChapter(options.chapter)] : []
  let phase: ScrollAppendPhase = 'idle'
  let pending: number | null = null

  function endIndex(): number {
    return chapters.length ? chapters[chapters.length - 1].index : startChapter
  }

  function nextAfter(index: number): number | null {
    const position = order.indexOf(index)
    if (position >= 0) {
      return position + 1 < order.length ? order[position + 1] : null
    }
    // 起始章不在 order（目录数据不一致）时按序号向后兜底。
    const fallback = order.find((candidate) => candidate > index)
    return fallback ?? null
  }

  function snapshot(): ScrollSessionSnapshot {
    const end = endIndex()
    const next = nextAfter(end)
    return {
      chapters: chapters.slice(),
      start: chapters.length ? chapters[0].index : startChapter,
      end,
      phase,
      pending,
      canAppend: chapters.length > 0 && next !== null,
      next,
      screensBeforeRequest,
    }
  }

  function appendChapter(chapter: ScrollChapter): boolean {
    const normalized = normalizeChapter(chapter)
    if (!chapters.length) {
      if (normalized.index !== startChapter) return false
      chapters = [normalized]
      phase = 'idle'
      pending = null
      return true
    }
    if (chapters.some((item) => item.index === normalized.index)) return false
    if (normalized.index !== nextAfter(endIndex())) return false
    chapters = [...chapters, normalized]
    phase = 'idle'
    pending = null
    return true
  }

  function shouldRequestNext(metrics: ScrollMetrics): boolean {
    if (phase !== 'idle' || !chapters.length) return false
    if (nextAfter(endIndex()) === null) return false
    const scrollTop = Number(metrics?.scrollTop)
    const viewportHeight = Number(metrics?.viewportHeight)
    const contentHeight = Number(metrics?.contentHeight)
    if (!Number.isFinite(scrollTop) || !Number.isFinite(viewportHeight) || !Number.isFinite(contentHeight)) {
      return false
    }
    if (viewportHeight <= 0 || contentHeight <= 0) return false
    const distanceToBottom = contentHeight - scrollTop - viewportHeight
    return distanceToBottom <= screensBeforeRequest * viewportHeight
  }

  function requestNext(): number | null {
    if (phase !== 'idle' || !chapters.length) return null
    const next = nextAfter(endIndex())
    if (next === null) return null
    phase = 'loading'
    pending = next
    return next
  }

  function failNext(): boolean {
    if (phase !== 'loading') return false
    phase = 'failed'
    return true
  }

  function retryNext(): number | null {
    if (phase !== 'failed') return null
    const next = nextAfter(endIndex())
    if (next === null) {
      phase = 'idle'
      pending = null
      return null
    }
    phase = 'loading'
    pending = next
    return next
  }

  function streamOffsetOf(index: number): number | null {
    const position = chapters.findIndex((item) => item.index === index)
    if (position < 0) return null
    let offset = 0
    for (let i = 0; i < position; i += 1) offset += chapters[i].text.length
    return offset
  }

  return {
    snapshot,
    appendChapter,
    shouldRequestNext,
    requestNext,
    failNext,
    retryNext,
    streamOffsetOf,
  }
}
