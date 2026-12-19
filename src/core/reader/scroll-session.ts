/**
 * 章滚动窗（#178）：把相邻章节接成一条连续滚动流时，窗口本身的状态。
 *
 * 这个模块只管「窗口里装了哪些章、该不该再要下一章、请求处于什么状态」，
 * 不碰 DOM、不排版、不发请求；宿主（阅读页）负责按它给出的章序号取内容，
 * 取到后再 appendChapter 回来。
 *
 * 扩展位（#180）：
 * - 向上回补与裁剪会在此增加向前插章与窗口上限，当前只有向前追加；
 *   段落锚点与偏移换算按「前面各章长度 + 本章段首 + 段内偏移」的前缀式计算，
 *   前缀随窗口内容变化自动平移，插章/裁章后同一段落的锚点不变。
 */

import { buildScrollParagraphs, normalizeScrollText } from './scroll-text.js'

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

/** 一次窗口裁剪中被移出窗口的章。 */
export interface ScrollWindowTrim {
  /** 从窗口首部裁掉的章序号，按阅读顺序。 */
  droppedStart: readonly number[]
  /** 从窗口末尾裁掉的章序号，按阅读顺序。 */
  droppedEnd: readonly number[]
  /** 从首部裁掉的章的正文字符数（归一化口径）。 */
  droppedStartChars: number
  /** 从末尾裁掉的章的正文字符数（归一化口径）。 */
  droppedEndChars: number
}

/** 一次成功的窗口插入；宿主据此校正滚动位置（#180）。 */
export interface ScrollWindowChange {
  /** 新章插在窗口首部还是末尾。 */
  inserted: 'start' | 'end'
  /** 插入的章序号。 */
  chapter: number
  /** 同一次插入后的裁剪结果；没裁剪时各项为空。 */
  trim: ScrollWindowTrim
}

/** 宿主 → 阅读页的窗口变化通知：版本号用于去重，阅读页据此校正滚动位置（#180）。 */
export interface ScrollWindowNotice {
  /** 与 ScrollSessionSnapshot.version 同源。 */
  version: number
  change: ScrollWindowChange
}

/** 段落锚点：书的章序号 + 章内段落序号 + 段内字符偏移（段首起算）。 */
export interface ParagraphAnchor {
  chapterIndex: number
  paragraphIndex: number
  charOffset: number
}

/** 段落范围：章内绝对字符偏移（归一化后正文）。 */
export interface ParagraphRange {
  start: number
  end: number
}

function normalizeAnchorInt(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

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
  /** 回补请求状态；和追加状态各自独立。 */
  prependPhase: ScrollAppendPhase
  /** 正在加载或上次失败的上一章序号；idle 时为 null。 */
  prependPending: number | null
  /** 还能否向上回补；首章为 false。 */
  canPrepend: boolean
  /** 上一章序号；没有上一章为 null。 */
  previous: number | null
  /** 窗口章数上限（含当前章）。 */
  maxChapters: number
  /** 窗口正文总字符上限（归一化口径）。 */
  maxChars: number
  /** 当前窗口正文字符总数（归一化口径）。 */
  windowChars: number
  /** 窗口版本号，每成功插入一次 +1；宿主用它去重补偿。 */
  version: number
  /** 最近一次成功插入及其裁剪；还没插入过为 null。 */
  lastChange: ScrollWindowChange | null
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
  /** 窗口章数上限（含当前章），默认 7。 */
  maxChapters?: number
  /** 窗口正文总字符上限（归一化口径），默认 120000。 */
  maxChars?: number
}

export interface ScrollSession {
  snapshot(): ScrollSessionSnapshot
  /**
   * 把取到的章追加到窗口末尾。只接受紧接末章的下一章，重复或乱序返回 false。
   */
  appendChapter(chapter: ScrollChapter): boolean
  /**
   * 把取到的章插到窗口首部（#180）。只接受紧接首章的上一章，重复或乱序返回 false。
   */
  prependChapter(chapter: ScrollChapter): boolean
  /**
   * 上报视口锚点当前所在章序号（无锚点传 null）。锚点章在窗口内时裁剪永不裁它，
   * 窗口允许暂时超过上限；锚点离开后若窗口仍超上限，立即从章数多的一侧回收裁剪
   * 并返回裁剪结果；未超限或没裁到章时返回 null。
   */
  setAnchorChapter(index: number | null): ScrollWindowTrim | null
  /** 滚动位置是否已进入距底触发区（只在 idle 时为 true）。 */
  shouldRequestNext(metrics: ScrollMetrics): boolean
  /** 滚动位置是否已进入距顶触发区（只在回补 idle 时为 true）。 */
  shouldRequestPrevious(metrics: ScrollMetrics): boolean
  /** 登记一次「在飞」请求并返回要请求的章序号；在飞/失败/末章时返回 null。 */
  requestNext(): number | null
  /** 登记一次向上回补的「在飞」请求并返回上一章序号；在飞/失败/首章时返回 null。 */
  requestPrevious(): number | null
  /** 把在飞请求标记为失败；没有在飞请求时返回 false。 */
  failNext(): boolean
  /** 把在飞的回补请求标记为失败；没有在飞请求时返回 false。 */
  failPrevious(): boolean
  /** 失败后重试，重新标记 loading 并返回章序号；非失败态返回 null。 */
  retryNext(): number | null
  /** 回补失败后重试；非失败态返回 null。 */
  retryPrevious(): number | null
  /** 章界在窗口正文流里的字符偏移（前面各章正文长度之和）；不在窗口内返回 null。 */
  streamOffsetOf(index: number): number | null
  /** 某章的段落范围（章内绝对偏移）；章不在窗口内返回 null。 */
  paragraphRangesOf(index: number): readonly ParagraphRange[] | null
  /** 锚点 → 窗口绝对偏移；章不在窗口内返回 null。段落/字符越界时钳到段尾。 */
  anchorToOffset(anchor: ParagraphAnchor): number | null
  /** 窗口绝对偏移 → 锚点；偏移落在段间空行时钳到前一段段尾。 */
  offsetToAnchor(offset: number): ParagraphAnchor | null
  /** 章首锚点；章不在窗口内返回 null。 */
  anchorOfChapterStart(index: number): ParagraphAnchor | null
  /** 锚点在章内的绝对偏移（段首 + 段内偏移）；章不在窗口内返回 null。 */
  chapterOffsetOf(anchor: ParagraphAnchor): number | null
  /** 某章正文长度（归一化口径，和锚点同一把尺）；章不在窗口内返回 null。 */
  chapterLengthOf(index: number): number | null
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

/** 加载意图方向(修复卡 spec194-t200a-fix2):当前滚动/动作朝向哪一侧。null = 尚无方向性动作。 */
export type LoadIntent = 'next' | 'prev' | null

/**
 * 方向触发互斥(修复卡 spec194-t200a-fix2 阻断 1):短章时内容不足一屏,
 * 距底与距顶同时落在 N 屏触发区,两侧阈值同时成立。若两侧同时触发,
 * append/prepend 与 trim 交替形成微任务死循环(窗口在两组相邻章间永久振荡,
 * 宿主事件循环被饿死)。这里把触发决策收敛到意图单侧:有意图只触发该侧,
 * 无意图两侧都不触发(等第一次方向性动作)。nextReady/prevReady 由宿主
 * 按「该侧相位 idle、有可加载章、距离阈值满足」传入。
 */
export function pickLoadBranches(
  intent: LoadIntent,
  nextReady: boolean,
  prevReady: boolean,
): { next: boolean; prev: boolean } {
  if (intent === 'next') return { next: nextReady, prev: false }
  if (intent === 'prev') return { next: false, prev: prevReady }
  return { next: false, prev: false }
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

  const requestedMaxChapters = Number(options.maxChapters)
  const maxChapters =
    Number.isFinite(requestedMaxChapters) && requestedMaxChapters >= 1 ? Math.trunc(requestedMaxChapters) : 7
  const requestedMaxChars = Number(options.maxChars)
  const maxChars = Number.isFinite(requestedMaxChars) && requestedMaxChars >= 1 ? Math.trunc(requestedMaxChars) : 120000

  let chapters: ScrollChapter[] = options.chapter ? [normalizeChapter(options.chapter)] : []
  let phase: ScrollAppendPhase = 'idle'
  let pending: number | null = null
  let prependPhase: ScrollAppendPhase = 'idle'
  let prependPending: number | null = null
  // 视口锚点所在章序号（宿主经 setAnchorChapter 上报）；裁剪永不裁它，窗口允许暂时超限。
  let anchorChapter: number | null = null
  let version = 0
  let lastChange: ScrollWindowChange | null = null
  // 段落范围/章长度按章缓存：一屏滚动会每帧问一次，长章不能反复重新切段。
  const paragraphCache = new Map<number, ParagraphRange[]>()
  const lengthCache = new Map<number, number>()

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

  function previousBefore(index: number): number | null {
    const position = order.indexOf(index)
    if (position > 0) return order[position - 1]
    if (position === 0) return null
    // 起始章不在 order 时按序号向前兜底：取最大的更小序号。
    let fallback: number | null = null
    for (const candidate of order) {
      if (candidate < index && (fallback === null || candidate > fallback)) fallback = candidate
    }
    return fallback
  }

  /** 窗口正文字符总数（归一化口径，和锚点同一把尺）。 */
  function windowChars(): number {
    return chapters.reduce((sum, chapter) => sum + chapterLengthOf(chapter.index), 0)
  }

  function overWindowLimit(): boolean {
    return chapters.length > maxChapters || windowChars() > maxChars
  }

  /**
   * 超上限时从「远端」裁章（#180）：向后追加时用户在下滑，首部是远端；
   * 向上回补时用户在顶部，末尾是远端。读者当时所在的章不裁；
   * 单章本身超过字符上限时保留该章、允许窗口暂时超限（至少留读者所在章）。
   * 视口锚点章（setAnchorChapter 上报的章）同样永不裁；此时窗口允许暂时超限，
   * 锚点离开后由 setAnchorChapter 的回收裁剪恢复上限（修复卡 spec194-t200a-fix 阻断 2）。
   */
  function trimFarEnd(direction: 'start' | 'end', protectedChapter: ScrollChapter): ScrollWindowTrim {
    const droppedStart: number[] = []
    const droppedEnd: number[] = []
    let droppedStartChars = 0
    let droppedEndChars = 0
    const canDrop = (chapter: ScrollChapter) =>
      chapter.index !== protectedChapter.index && chapter.index !== anchorChapter
    while (chapters.length > 1 && overWindowLimit()) {
      if (direction === 'start') {
        const first = chapters[0]
        if (!canDrop(first)) break
        chapters.shift()
        droppedStart.push(first.index)
        droppedStartChars += chapterLengthOf(first.index)
      } else {
        const last = chapters[chapters.length - 1]
        if (!canDrop(last)) break
        chapters.pop()
        droppedEnd.unshift(last.index)
        droppedEndChars += chapterLengthOf(last.index)
      }
    }
    return {
      droppedStart: Object.freeze(droppedStart),
      droppedEnd: Object.freeze(droppedEnd),
      droppedStartChars,
      droppedEndChars,
    }
  }

  function recordChange(inserted: 'start' | 'end', chapter: number, trim: ScrollWindowTrim): void {
    version += 1
    lastChange = { inserted, chapter, trim }
  }

  function snapshot(): ScrollSessionSnapshot {
    const end = endIndex()
    const next = nextAfter(end)
    const previous = chapters.length ? previousBefore(chapters[0].index) : null
    return {
      chapters: chapters.slice(),
      start: chapters.length ? chapters[0].index : startChapter,
      end,
      phase,
      pending,
      canAppend: chapters.length > 0 && next !== null,
      next,
      screensBeforeRequest,
      prependPhase,
      prependPending,
      canPrepend: chapters.length > 0 && previous !== null,
      previous,
      maxChapters,
      maxChars,
      windowChars: windowChars(),
      version,
      lastChange,
    }
  }

  function appendChapter(chapter: ScrollChapter): boolean {
    const normalized = normalizeChapter(chapter)
    if (!chapters.length) {
      if (normalized.index !== startChapter) return false
      chapters = [normalized]
      phase = 'idle'
      pending = null
      recordChange('end', normalized.index, trimFarEnd('start', normalized))
      return true
    }
    if (chapters.some((item) => item.index === normalized.index)) return false
    if (normalized.index !== nextAfter(endIndex())) return false
    const protectedChapter = chapters[chapters.length - 1]
    chapters = [...chapters, normalized]
    const trim = trimFarEnd('start', protectedChapter)
    phase = 'idle'
    pending = null
    recordChange('end', normalized.index, trim)
    return true
  }

  function prependChapter(chapter: ScrollChapter): boolean {
    const normalized = normalizeChapter(chapter)
    if (!chapters.length) return appendChapter(normalized)
    if (chapters.some((item) => item.index === normalized.index)) return false
    if (normalized.index !== previousBefore(chapters[0].index)) return false
    const protectedChapter = chapters[0]
    chapters = [normalized, ...chapters]
    const trim = trimFarEnd('end', protectedChapter)
    prependPhase = 'idle'
    prependPending = null
    recordChange('start', normalized.index, trim)
    return true
  }

  /**
   * 上报视口锚点所在章（修复卡 spec194-t200a-fix 阻断 2）：锚点章进入保护，裁剪永不裁它。
   * 锚点章变化后若窗口仍超上限，立即从「离锚点更远（章数更多）」的一侧回收裁剪并返回结果；
   * 未超限、锚点未变或锚点章不在窗口内时返回 null。回收只在锚点变化事件触发一次，
   * 不随滚动每帧重复裁，因此收敛、不振铃。
   */
  function setAnchorChapter(index: number | null): ScrollWindowTrim | null {
    const normalized = normalizeIndex(index)
    if (normalized === anchorChapter) return null
    anchorChapter = normalized
    if (!chapters.length || !overWindowLimit()) return null
    const droppedStart: number[] = []
    const droppedEnd: number[] = []
    let droppedStartChars = 0
    let droppedEndChars = 0
    while (chapters.length > 1 && overWindowLimit()) {
      const position = chapters.findIndex((chapter) => chapter.index === anchorChapter)
      if (position < 0) break
      // 从离锚点更远（章数更多）的一侧裁；两侧相当时裁末尾侧。锚点章本身永不裁。
      if (position > chapters.length - 1 - position) {
        const first = chapters[0]
        chapters.shift()
        droppedStart.push(first.index)
        droppedStartChars += chapterLengthOf(first.index)
      } else {
        const last = chapters[chapters.length - 1]
        if (last.index === anchorChapter) break
        chapters.pop()
        droppedEnd.unshift(last.index)
        droppedEndChars += chapterLengthOf(last.index)
      }
    }
    if (droppedStart.length === 0 && droppedEnd.length === 0) return null
    return {
      droppedStart: Object.freeze(droppedStart),
      droppedEnd: Object.freeze(droppedEnd),
      droppedStartChars,
      droppedEndChars,
    }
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

  function shouldRequestPrevious(metrics: ScrollMetrics): boolean {
    if (prependPhase !== 'idle' || !chapters.length) return false
    if (previousBefore(chapters[0].index) === null) return false
    const scrollTop = Number(metrics?.scrollTop)
    const viewportHeight = Number(metrics?.viewportHeight)
    if (!Number.isFinite(scrollTop) || !Number.isFinite(viewportHeight)) return false
    if (viewportHeight <= 0) return false
    // 距顶两屏（screensBeforeRequest 屏）：scrollTop <= N * viewportHeight。
    return scrollTop <= screensBeforeRequest * viewportHeight
  }

  function requestPrevious(): number | null {
    if (prependPhase !== 'idle' || !chapters.length) return null
    const previous = previousBefore(chapters[0].index)
    if (previous === null) return null
    prependPhase = 'loading'
    prependPending = previous
    return previous
  }

  function failPrevious(): boolean {
    if (prependPhase !== 'loading') return false
    prependPhase = 'failed'
    return true
  }

  function retryPrevious(): number | null {
    if (prependPhase !== 'failed') return null
    const previous = previousBefore(chapters[0].index)
    if (previous === null) {
      prependPhase = 'idle'
      prependPending = null
      return null
    }
    prependPhase = 'loading'
    prependPending = previous
    return previous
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
    // 和锚点/章长同一口径（归一化后长度），否则 CRLF 正文的章界会错位。
    for (let i = 0; i < position; i += 1) offset += chapterLengthOf(chapters[i].index)
    return offset
  }

  function chapterOf(index: number): ScrollChapter | null {
    return chapters.find((item) => item.index === index) ?? null
  }

  /** 章内正文长度（归一化后），和段落范围同一口径。 */
  function chapterLengthOf(index: number): number {
    const cached = lengthCache.get(index)
    if (cached !== undefined) return cached
    const chapter = chapterOf(index)
    if (!chapter) return 0
    const length = normalizeScrollText(chapter.text).length
    lengthCache.set(index, length)
    return length
  }

  function paragraphRangesOf(index: number): readonly ParagraphRange[] | null {
    if (!chapterOf(index)) return null
    const cached = paragraphCache.get(index)
    if (cached) return cached
    const chapter = chapterOf(index) as ScrollChapter
    const ranges = buildScrollParagraphs(chapter.text).map((paragraph) => ({
      start: paragraph.start,
      end: paragraph.end,
    }))
    paragraphCache.set(index, ranges)
    return ranges
  }

  /** 前面各章归一化正文字数之和（窗口绝对偏移的章前缀）。 */
  function chapterPrefixOf(index: number): number {
    const position = chapters.findIndex((item) => item.index === index)
    if (position < 0) return 0
    let prefix = 0
    for (let i = 0; i < position; i += 1) prefix += chapterLengthOf(chapters[i].index)
    return prefix
  }

  function anchorToOffset(anchor: ParagraphAnchor): number | null {
    const chapterIndex = normalizeAnchorInt(anchor?.chapterIndex, Number.NaN)
    if (!Number.isFinite(chapterIndex) || !chapterOf(chapterIndex)) return null
    const ranges = paragraphRangesOf(chapterIndex) ?? []
    const prefix = chapterPrefixOf(chapterIndex)
    if (ranges.length === 0) return prefix
    const paragraphIndex = clamp(normalizeAnchorInt(anchor?.paragraphIndex), 0, ranges.length - 1)
    const range = ranges[paragraphIndex]
    const charOffset = clamp(normalizeAnchorInt(anchor?.charOffset), 0, Math.max(0, range.end - range.start))
    return prefix + range.start + charOffset
  }

  function chapterOffsetOf(anchor: ParagraphAnchor): number | null {
    const chapterIndex = normalizeAnchorInt(anchor?.chapterIndex, Number.NaN)
    if (!Number.isFinite(chapterIndex) || !chapterOf(chapterIndex)) return null
    const ranges = paragraphRangesOf(chapterIndex) ?? []
    if (ranges.length === 0) return 0
    const paragraphIndex = clamp(normalizeAnchorInt(anchor?.paragraphIndex), 0, ranges.length - 1)
    const range = ranges[paragraphIndex]
    const charOffset = clamp(normalizeAnchorInt(anchor?.charOffset), 0, Math.max(0, range.end - range.start))
    return clamp(range.start + charOffset, 0, chapterLengthOf(chapterIndex))
  }

  function offsetToAnchor(offset: number): ParagraphAnchor | null {
    const raw = typeof offset === 'number' ? offset : Number(offset)
    if (!Number.isFinite(raw)) return null
    if (!chapters.length) return null
    const target = Math.max(0, raw)
    // 定位到章：选中「章首 <= target < 章首+章长」的章，超出全书则落末章末尾。
    let position = chapters.length - 1
    let prefix = 0
    let accumulated = 0
    for (let i = 0; i < chapters.length; i += 1) {
      const length = chapterLengthOf(chapters[i].index)
      if (target < accumulated + length || i === chapters.length - 1) {
        position = i
        prefix = accumulated
        break
      }
      accumulated += length
    }
    const chapterIndex = chapters[position].index
    const length = chapterLengthOf(chapterIndex)
    const ranges = paragraphRangesOf(chapterIndex) ?? []
    const local = clamp(target - prefix, 0, length)
    if (ranges.length === 0) return { chapterIndex, paragraphIndex: 0, charOffset: 0 }
    // 落在段间空行/空白里时用前一段，并把偏移钳到段尾。
    let paragraphIndex = 0
    for (let i = 0; i < ranges.length; i += 1) {
      if (ranges[i].start <= local) paragraphIndex = i
      else break
    }
    const range = ranges[paragraphIndex]
    const charOffset = clamp(local - range.start, 0, Math.max(0, range.end - range.start))
    return { chapterIndex, paragraphIndex, charOffset }
  }

  function anchorOfChapterStart(index: number): ParagraphAnchor | null {
    const chapterIndex = normalizeAnchorInt(index, Number.NaN)
    if (!Number.isFinite(chapterIndex) || !chapterOf(chapterIndex)) return null
    return { chapterIndex, paragraphIndex: 0, charOffset: 0 }
  }

  return {
    snapshot,
    appendChapter,
    prependChapter,
    setAnchorChapter,
    shouldRequestNext,
    shouldRequestPrevious,
    requestNext,
    requestPrevious,
    failNext,
    failPrevious,
    retryNext,
    retryPrevious,
    streamOffsetOf,
    paragraphRangesOf,
    anchorToOffset,
    offsetToAnchor,
    anchorOfChapterStart,
    chapterOffsetOf,
    chapterLengthOf: (index: number) => (chapterOf(index) ? chapterLengthOf(index) : null),
  }
}

/** 旧页码迁移的输入：有锚点用锚点，否则用章内页码比例折算一次。 */
export interface ReadingAnchorInput {
  chapterIndex: number
  /** 章节正文原文（内部按归一化口径切段）。 */
  chapterText: string
  /** 已存的段落锚点；缺省或不可用时回退旧页码。 */
  anchor?: ParagraphAnchor | null
  /** 旧存储里的章内页码（0 基）。 */
  legacyPosition?: number | null
  /** 当前排版下本章总页数（旧格式没有单独存总页数）。 */
  legacyTotalPages?: number | null
}

export interface ReadingAnchorResolution {
  anchor: ParagraphAnchor
  /** true 表示这次是从旧页码折算出来的，宿主应落盘新锚点。 */
  migrated: boolean
}

function chapterParagraphRanges(text: string): ParagraphRange[] {
  try {
    return buildScrollParagraphs(text).map((paragraph) => ({ start: paragraph.start, end: paragraph.end }))
  } catch {
    return []
  }
}

function anchorWithinRanges(
  chapterIndex: number,
  ranges: readonly ParagraphRange[],
  paragraphIndex: number,
  charOffset: number,
): ParagraphAnchor {
  if (ranges.length === 0) return { chapterIndex, paragraphIndex: 0, charOffset: 0 }
  const index = clamp(normalizeAnchorInt(paragraphIndex), 0, ranges.length - 1)
  const range = ranges[index]
  return {
    chapterIndex,
    paragraphIndex: index,
    charOffset: clamp(normalizeAnchorInt(charOffset), 0, Math.max(0, range.end - range.start)),
  }
}

function anchorAtChapterOffset(
  chapterIndex: number,
  ranges: readonly ParagraphRange[],
  chapterLength: number,
  offset: number,
): ParagraphAnchor {
  if (ranges.length === 0) return { chapterIndex, paragraphIndex: 0, charOffset: 0 }
  const local = clamp(Number.isFinite(offset) ? offset : 0, 0, chapterLength)
  let index = 0
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges[i].start <= local) index = i
    else break
  }
  const range = ranges[index]
  return {
    chapterIndex,
    paragraphIndex: index,
    charOffset: clamp(Math.trunc(local - range.start), 0, Math.max(0, range.end - range.start)),
  }
}

/**
 * 恢复位置（#179）：锚点优先，锚点不可用时才读旧页码，按章内比例折到最近段落。
 * 只有返回 migrated=true 时才需要把结果落盘；此后调用一律只认锚点，保证只迁一次。
 */
export function resolveReadingAnchor(input: ReadingAnchorInput): ReadingAnchorResolution {
  const chapterIndex = normalizeAnchorInt(input?.chapterIndex)
  const ranges = chapterParagraphRanges(String(input?.chapterText ?? ''))
  const chapterLength = normalizeScrollText(String(input?.chapterText ?? '')).length
  const raw = input?.anchor
  if (raw && ranges.length > 0) {
    // 锚点存在就只认锚点：段落变少/偏移超长都被钳制，不回退旧页码（保证只迁一次）。
    return {
      anchor: anchorWithinRanges(chapterIndex, ranges, raw.paragraphIndex, raw.charOffset),
      migrated: false,
    }
  }

  const position = Number(input?.legacyPosition)
  const total = Number(input?.legacyTotalPages)
  if (Number.isFinite(position) && position >= 0 && Number.isFinite(total) && total >= 1) {
    const ratio = clamp(position / total, 0, 1)
    return {
      anchor: anchorAtChapterOffset(chapterIndex, ranges, chapterLength, ratio * chapterLength),
      migrated: true,
    }
  }

  return { anchor: anchorWithinRanges(chapterIndex, ranges, 0, 0), migrated: false }
}

/** 宿主首次打开已存旧进度的输入：多一个「这次是否从已存进度打开」的开关。 */
export interface LegacyOpenAnchorInput extends ReadingAnchorInput {
  /** 宿主是否正在从已存阅读进度打开（目录、书签跳转传 false）。 */
  fromSavedProgress: boolean
}

/**
 * 旧页码迁移接线（#186）：只在「从已存进度打开、还没有锚点、旧页码有效」时折算一次。
 * 返回 null 表示不接管，宿主沿用原来的隐式迁移路径；迁过的书已有锚点，永远返回 null。
 */
export function resolveLegacyOpenAnchor(input: LegacyOpenAnchorInput): ReadingAnchorResolution | null {
  if (!input?.fromSavedProgress) return null
  if (input.anchor) return null
  const position = Number(input.legacyPosition)
  const total = Number(input.legacyTotalPages)
  if (!Number.isFinite(position) || position <= 0) return null
  if (!Number.isFinite(total) || total < 1) return null
  return resolveReadingAnchor(input)
}

/** 全书进度（#179）：前面各章字数之和 + 本章内偏移 / 全书字数。 */
export interface BookProgress {
  /** 全书百分比 0-100；章界处单调不减，末章末尾为 100。 */
  bookPercent: number
  /** 本章内百分比 0-100，只用于提示。 */
  chapterPercent: number
}

export function bookProgressOf(input: {
  /** 全书各章正文字符数，按阅读顺序。 */
  chapterLengths: readonly number[]
  /** 当前章在 chapterLengths 中的下标。 */
  chapterIndex: number
  /** 章内绝对字符偏移（归一化口径）。 */
  offsetInChapter: number
}): BookProgress {
  const lengths = (input?.chapterLengths ?? []).map((value) => {
    const length = Number(value)
    return Number.isFinite(length) && length > 0 ? length : 0
  })
  const total = lengths.reduce((sum, length) => sum + length, 0)
  if (total <= 0) return { bookPercent: 0, chapterPercent: 0 }
  const index = clamp(normalizeAnchorInt(input?.chapterIndex), 0, lengths.length - 1)
  const chapterLength = lengths[index] ?? 0
  const offset = clamp(
    Number.isFinite(Number(input?.offsetInChapter)) ? Number(input.offsetInChapter) : 0,
    0,
    chapterLength,
  )
  let prefix = 0
  for (let i = 0; i < index; i += 1) prefix += lengths[i] ?? 0
  return {
    bookPercent: clamp(((prefix + offset) / total) * 100, 0, 100),
    chapterPercent: chapterLength > 0 ? clamp((offset / chapterLength) * 100, 0, 100) : 0,
  }
}
