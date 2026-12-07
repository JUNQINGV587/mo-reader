<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { wordAt } from '../../core/reader/hit-test'
import { createLayoutJob, LayoutCache, layoutCacheKey, type LayoutJob } from '../../core/reader/layout-cache'
import {
  PARAGRAPH_BUDGET,
  clampParagraphWindow,
  ensureParagraphVisible,
  expandParagraphWindow,
  initialParagraphWindow,
  nearParagraphEdge,
  windowIsComplete,
  type ParagraphWindow,
} from '../../core/reader/scroll-batch'
import { INSTANT_SCROLL_MS, SMOOTH_SCROLL_MS, createScrollActivityGate } from '../../core/reader/scroll-activity'
import {
  columnWidthOf,
  paginate,
  pageIndexForOffset,
  titleFontSizeOf,
  titleLineHeightOf,
  type PaginatePage,
  type PaginateResult,
} from '../../core/reader/paginate'
import { DEFAULT_TAP_ZONES, tapZoneIndex, tipText } from '../../core/reader/reader-config'
import { scrollTopForPage, smallScrollStep } from '../../core/reader/scroll-progress'
import { underlineCss, withAlpha } from '../../core/reader/reader-details'
import {
  buildScrollParagraphs,
  normalizeScrollText,
  showScrollTitle,
  type ScrollParagraph,
  type ScrollSegment,
} from '../../core/reader/scroll-text'
import type { ParagraphAnchor, ScrollChapter, ScrollMetrics, ScrollWindowNotice } from '../../core/reader/scroll-session'
import { LONG_PRESS_MS, LONG_PRESS_TOLERANCE, resolveReaderGesture } from '../../core/reader/swipe-gesture'
import type { ThemeColors } from '../../core/reader/theme'

type TextAlign = 'left' | 'justify'

const props = withDefaults(
  defineProps<{
    text: string
    title?: string
    bookName?: string
    fontSize?: number
    fontFamily?: string
    /** 标题字体；空则跟随正文字体 */
    titleFontFamily?: string
    lineHeight?: number
    paragraphSpacing?: number
    indent?: number
    padding?: { left: number; top: number; right: number; bottom: number }
    initialPage?: number
    /** 恢复位置用的段落锚点；有它时优先于 initialPage（旧页码迁移由宿主完成）。 */
    initialAnchor?: ParagraphAnchor | null
    palette: ThemeColors
    darkTheme?: boolean
    headerSlots?: number[]
    footerSlots?: number[]
    headerMode?: number
    footerMode?: number
    showHeaderLine?: boolean
    showFooterLine?: boolean
    underlineStyle?: import('../../core/reader/reader-details.js').UnderlineStyleId
    underlineWidth?: number
    underlineOffset?: number
    accent?: string
    showPinyin?: boolean
    pinyinMap?: Record<string, string>
    textShadow?: boolean
    progressMode?: import('../../core/reader/reader-details.js').ProgressMode
    translucentBg?: boolean
    tapZones?: number[]
    bookPercent?: number
    /** 本章内百分比，只做提示；滑杆/百分比文案用 bookPercent。 */
    chapterPercent?: number
    batteryPercent?: number | null
    highlight?: { start: number; end: number } | null
    underlines?: string[]
    letterSpacing?: number
    bold?: boolean
    titleMode?: number
    titleSize?: number
    align?: TextAlign
    compressPunctuation?: boolean
    kinsoku?: boolean
    dualColumn?: boolean
    inkMode?: boolean
    /** 段落模式：连续滚动排版，段间距略大 */
    paragraphMode?: boolean
    /** 章滚动窗里已装的章；空时退回只渲染当前章（text/title）。 */
    chapters?: ScrollChapter[]
    /** 宿主正在读的章序号；回补后它可能不在窗口首位，高亮/下划线据此归属。 */
    currentChapter?: number | null
    /** 章滚动窗的追加状态。 */
    appendState?: 'idle' | 'loading' | 'failed'
    /** 还能否向后追加；末章为 false，不显示加载行。 */
    canAppend?: boolean
    /** 还能否向上回补；首章为 false，不显示顶部加载行。 */
    canPrepend?: boolean
    /** 向上回补的请求状态。 */
    prependState?: 'idle' | 'loading' | 'failed'
    /** 距底部几屏触发追加。 */
    requestScreens?: number
    /** 宿主插入/裁剪窗口后的变化通知；阅读页据此补偿滚动位置（#180）。 */
    windowNotice?: ScrollWindowNotice | null
    /** 宿主给的段落批注：段落序号 + 段内字符区间，kind 决定底色还是下划线。 */
    annotations?: readonly ReaderAnnotation[]
  }>(),
  {
    title: '',
    bookName: '',
    fontSize: 22,
    fontFamily: '',
    titleFontFamily: '',
    lineHeight: 1.9,
    paragraphSpacing: 6,
    indent: 2,
    padding: () => ({ left: 22, top: 5, right: 22, bottom: 4 }),
    initialPage: 0,
    darkTheme: false,
    headerSlots: () => [1, 0, 0],
    footerSlots: () => [0, 0, 0],
    headerMode: 1,
    footerMode: 0,
    showHeaderLine: true,
    showFooterLine: true,
    underlineStyle: 'solid',
    underlineWidth: 2,
    underlineOffset: 3,
    accent: '',
    showPinyin: false,
    pinyinMap: () => ({}),
    textShadow: false,
    progressMode: 'footer',
    translucentBg: false,
    tapZones: () => DEFAULT_TAP_ZONES,
    bookPercent: 0,
    chapterPercent: 0,
    batteryPercent: null,
    highlight: null,
    underlines: () => [],
    letterSpacing: 0,
    bold: false,
    titleMode: 0,
    titleSize: 0,
    align: 'left',
    compressPunctuation: false,
    kinsoku: false,
    dualColumn: false,
    inkMode: false,
    paragraphMode: false,
    chapters: () => [],
    currentChapter: null,
    appendState: 'idle',
    canAppend: false,
    canPrepend: false,
    prependState: 'idle',
    requestScreens: 2,
    windowNotice: null,
    annotations: () => [],
  },
)

interface ReaderAnnotation {
  paragraphIndex: number
  start: number
  end: number
  kind: 'note' | 'underline'
}

interface ReaderSelection {
  text: string
  line: string
  fallback: boolean
  lineIndex: number
  charIndex: number
  x: number
  y: number
  clientX: number
  clientY: number
}

const emit = defineEmits<{
  tapAction: [code: number]
  select: [selection: ReaderSelection]
  /** 滚到距底触发区：宿主去取下一章，取到后通过 chapters 追加。 */
  appendRequest: [metrics: ScrollMetrics]
  /** 加载失败后点「加载失败，点重试」。 */
  appendRetry: []
  /** 滚到距顶触发区：宿主去取上一章，取到后通过 chapters 插入。 */
  prependRequest: [metrics: ScrollMetrics]
  /** 向上回补失败后点「加载失败，点重试」。 */
  prependRetry: []
  /** 视口顶部段落变化：宿主防抖落盘，用于「存哪读哪」。 */
  anchor: [anchor: ParagraphAnchor]
  /** 非程序性滚动（手动滚轮/触摸/键盘或平滑下滚）：宿主据此重置自动滚动计时。 */
  scrollActivity: []
  /** 原生拖选结束后的选区；同一段/跨段都会拆成若干段落区间。 */
  selection: [payload: ReaderSelectionRange | null]
}>()

interface ReaderSelectionRange {
  text: string
  chapterIndex: number
  line: string
  rect: { x: number; y: number; width: number; height: number }
  ranges: Array<{ paragraphIndex: number; start: number; end: number }>
}

const SERIF = "'Noto Serif SC', 'Songti SC', 'Noto Sans SC', serif"
const ACCENT = '#3d6b53'
const SETTINGS_DEBOUNCE_MS = 120

const wrapperRef = ref<HTMLDivElement | null>(null)
const scrollerRef = ref<HTMLDivElement | null>(null)
const contentRef = ref<HTMLDivElement | null>(null)

const result = ref<PaginateResult | null>(null)
const page = ref(0)
const total = computed(() => Math.max(1, result.value?.layout.length ?? 1))
const width = ref(0)
const height = ref(0)

const layoutCache = new LayoutCache<PaginateResult>(4)
let layoutJob: LayoutJob<PaginateResult> | null = null
let layoutToken = 0
let settingsTimer = 0
let scrollFrame = 0
let pendingMode: 'page' | 'offset' | 'anchor' = 'page'
let pendingOffset = 0
let pendingAnchor: ParagraphAnchor | null = null
let measureCtx: CanvasRenderingContext2D | null = null
let observer: ResizeObserver | null = null
let motionQuery: MediaQueryList | null = null
const reducedMotion = ref(false)

const activityGate = createScrollActivityGate()
let lastEmittedAnchor = ''
/**
 * 章节文本是异步到的：首帧排版时那一章的段落可能还没解析出来，
 * 直接按锚点找段会落空、退回窗口顶端，然后把这个「顶端」当成阅读位置回报上去。
 * 恢复落地前先别回报，等章段齐了再补一次定位（#188：回来不是原来的位置）。
 */
let anchorRestorePending = false
let anchorRestoreTimer = 0

function beginAnchorRestore() {
  anchorRestorePending = true
  window.clearTimeout(anchorRestoreTimer)
  anchorRestoreTimer = window.setTimeout(finishAnchorRestore, 2000)
}

function finishAnchorRestore() {
  window.clearTimeout(anchorRestoreTimer)
  anchorRestoreTimer = 0
  if (!anchorRestorePending) return
  anchorRestorePending = false
  lastEmittedAnchor = ''
  emitAnchor(true)
}

const fontStack = computed(() => {
  const family = props.fontFamily
  if (!family) return SERIF
  // 内置字型传入的是完整字体栈；自定义字体传入的是单个字体名。
  if (family.includes(',')) return family
  return "'" + family.replace(/'/g, '') + "', " + SERIF
})
/**
 * 章首小字：书名 · 第 N 章（#193 纸书排法）。
 * 书名优先用 props.bookName，没有就只留章序；章序取章在全书里的下标 + 1。
 */
function chapterEyebrow(chapter: { index: number; title?: string }): string {
  // 章名本身已经带「第 N 章」时，小字只留书名，别把章序写两遍。
  const titled = typeof chapter.title === 'string' && /^第\s*[0-9零一二三四五六七八九十百千]+\s*章/.test(chapter.title.trim())
  if (props.bookName) return titled ? props.bookName : `${props.bookName} · 第 ${chapter.index + 1} 章`
  return titled ? '' : `第 ${chapter.index + 1} 章`
}

const titleStack = computed(() =>
  props.titleFontFamily ? `'${props.titleFontFamily.replace(/'/g, '')}', ${fontStack.value}` : fontStack.value,
)

function lineHeightPx(): number {
  return props.fontSize * props.lineHeight
}

function titleFontSize(): number {
  return titleFontSizeOf(props.fontSize, props.titleSize)
}

function titleLineHeight(): number {
  return titleLineHeightOf(props.fontSize, lineHeightPx(), props.titleSize)
}

/** 宿主「打开侧栏」悬浮按钮让出来的高度（--mo-top-guard，#196）。 */
const topGuard = ref(0)

function syncTopGuard() {
  if (typeof document === 'undefined') return
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mo-top-guard'))
  topGuard.value = Number.isFinite(value) ? Math.max(0, value) : 0
}

function headerHeight(): number {
  const base = headerTexts.value.length === 0 && !props.showHeaderLine ? 18 : 48
  return Math.max(base, topGuard.value)
}

function footerHeight(): number {
  return footerTexts.value.length === 0 && props.progressMode === 'hidden' ? 18 : 44
}

function contentBox() {
  const pad = props.padding
  return {
    left: pad.left,
    top: headerHeight() + pad.top,
    width: Math.max(80, width.value - pad.left - pad.right),
    height: Math.max(1, height.value - headerHeight() - footerHeight() - pad.top - pad.bottom),
  }
}

const paragraphs = computed<ScrollParagraph[]>(() =>
  buildScrollParagraphs(props.text, { highlight: props.highlight, underlines: props.underlines }),
)

interface ScrollWindowChapter {
  index: number
  title: string
  paragraphs: ScrollParagraph[]
  titleVisible: boolean
}

/**
 * 章滚动窗里要连续渲染的章。宿主没给窗口时退回只渲染当前章，
 * 让段落模式 / 单章状态保持原样。
 */
function annotationsToMarks(
  paragraphs: ScrollParagraph[],
  annotations: readonly ReaderAnnotation[],
): Array<{ start: number; end: number; underline: boolean; highlight: boolean }> {
  const marks: Array<{ start: number; end: number; underline: boolean; highlight: boolean }> = []
  for (const annotation of annotations) {
    const paragraph = paragraphs[Number(annotation.paragraphIndex)]
    if (!paragraph || !paragraph.text) continue
    const length = paragraph.text.length
    const start = paragraph.start + Math.max(0, Math.min(length, Math.trunc(Number(annotation.start) || 0)))
    const end = paragraph.start + Math.max(0, Math.min(length, Math.trunc(Number(annotation.end) || 0)))
    if (end <= start) continue
    marks.push({
      start,
      end,
      underline: annotation.kind !== 'note',
      highlight: annotation.kind === 'note',
    })
  }
  return marks
}

const windowChapters = computed<ScrollWindowChapter[]>(() => {
  const list: ScrollChapter[] = props.chapters.length
    ? props.chapters
    : [{ index: 0, title: props.title, text: props.text }]
  // 高亮/下划线属于宿主正在读的那一章；向上回补后它不再排在首位，按章号认。
  const readerIndex = props.currentChapter ?? list[0].index
  return list.map((chapter, position) => {
    const title = chapter.title || (position === 0 ? props.title : '')
    const isReaderChapter = chapter.index === readerIndex
    const base = buildScrollParagraphs(chapter.text, {
      highlight: isReaderChapter ? props.highlight : null,
      underlines: isReaderChapter ? props.underlines : [],
    })
    const marks = isReaderChapter ? annotationsToMarks(base, props.annotations) : []
    return {
      index: chapter.index,
      title,
      paragraphs:
        marks.length > 0
          ? buildScrollParagraphs(chapter.text, {
              highlight: isReaderChapter ? props.highlight : null,
              underlines: isReaderChapter ? props.underlines : [],
              marks,
            })
          : base,
      titleVisible: showScrollTitle(chapter.text, title, props.titleMode),
    }
  })
})

interface ChapterView extends ScrollWindowChapter {
  /** 挂载出来的段落，index 仍是章内原始序号 */
  visible: Array<ScrollParagraph & { index: number }>
}

/**
 * 每章已挂载到哪一段（#189）。长章首屏只挂一段预算，
 * 视口碰到窗口边界再向外扩，避免十万字单章一次性建几万个 DOM 节点。
 */
const mountWindows = reactive(new Map<number, ParagraphWindow>())

function windowFor(chapterIndex: number, count: number): ParagraphWindow {
  const override = mountWindows.get(chapterIndex)
  if (override) return clampParagraphWindow(override, count)
  // 首帧就落在该恢复的段落上，别先画章首再跳（#189）。
  const anchor = props.initialAnchor
  const anchorIndex =
    anchor && Number(anchor.chapterIndex) === chapterIndex ? Number(anchor.paragraphIndex) : undefined
  return initialParagraphWindow(count, Number.isFinite(anchorIndex) ? anchorIndex : undefined)
}

const chapterViews = computed<ChapterView[]>(() =>
  windowChapters.value.map((chapter) => {
    const window = windowFor(chapter.index, chapter.paragraphs.length)
    const visible = chapter.paragraphs
      .slice(window.start, window.end)
      .map((paragraph, offset) => ({ ...paragraph, index: window.start + offset }))
    return { ...chapter, visible }
  }),
)

/**
 * 窗口里新出现的章要挂在正确的那一头（#189）：
 * 向后追加的章从章首挂起，向上回补的章从章尾挂起——回补后读者就站在它的末尾，
 * 挂章首会把这章剩下的段落整段吞掉。正在读的那章交给 windowFor 按锚点决定。
 */
function seedWindows() {
  const chapters = windowChapters.value
  if (chapters.length === 0) return
  const readerIndex = props.currentChapter ?? chapters[0].index
  const keep = new Set(chapters.map((chapter) => chapter.index))
  for (const index of Array.from(mountWindows.keys())) {
    if (!keep.has(index)) mountWindows.delete(index)
  }
  for (const chapter of chapters) {
    if (chapter.index === readerIndex || mountWindows.has(chapter.index)) continue
    const count = chapter.paragraphs.length
    if (count === 0) continue
    mountWindows.set(
      chapter.index,
      chapter.index < readerIndex
        ? { start: Math.max(0, count - PARAGRAPH_BUDGET), end: count }
        : initialParagraphWindow(count),
    )
  }
}

watch(() => windowChapters.value.map((chapter) => chapter.index).join('|'), seedWindows, { immediate: true })

// 章文本晚到：段数一变就再试一次锚点定位，别等用户滚一下才归位。
watch(
  () =>
    windowChapters.value
      .map((chapter) => `${chapter.index}:${chapter.paragraphs.length}`)
      .join('|'),
  () => {
    if (anchorRestorePending && pendingAnchor) locateAnchor(pendingAnchor)
  },
)

const tipContext = computed(() => ({
  bookName: props.bookName,
  chapterTitle: props.title,
  bookPercent: props.bookPercent,
  batteryPercent: props.batteryPercent ?? undefined,
  time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
}))

const headerTexts = computed(() =>
  (props.headerSlots ?? []).map((slot) => tipText(slot, tipContext.value)).filter(Boolean),
)
const footerTexts = computed(() =>
  (props.footerSlots ?? []).map((slot) => tipText(slot, tipContext.value)).filter(Boolean),
)
// 滚动模式进度条显示全书百分比（#179）。
const progressRatio = computed(() => {
  if (props.chapters.length > 0) return Math.min(1, Math.max(0, props.bookPercent / 100))
  return 1
})
const highlightColor = computed(() =>
  props.inkMode ? 'rgba(0,0,0,0.12)' : props.darkTheme ? 'rgba(214,193,148,0.24)' : 'rgba(61,107,83,0.18)',
)
const underlineColor = computed(() =>
  props.inkMode ? 'rgba(0,0,0,0.55)' : props.darkTheme ? 'rgba(214,193,148,0.55)' : 'rgba(61,107,83,0.45)',
)

const hostStyle = computed(() => ({
  background: props.translucentBg ? withAlpha(props.palette.bg, 0.8) : props.palette.bg,
  color: props.palette.text,
  '--mo-bg': props.palette.bg,
  '--mo-text': props.palette.text,
  '--mo-muted': props.palette.muted,
  '--mo-line': props.palette.line,
  '--mo-accent': props.inkMode ? props.palette.text : ACCENT,
  '--mo-font-family': fontStack.value,
  '--mo-font-size': props.fontSize + 'px',
  '--mo-font-weight': props.bold ? '700' : '400',
  '--mo-line-height': lineHeightPx() + 'px',
  '--mo-letter-spacing': props.letterSpacing ? props.letterSpacing + 'px' : 'normal',
  '--mo-para-gap': props.paragraphSpacing + 'px',
  '--mo-indent': props.indent !== 0 ? '2em' : '0',
  '--mo-text-align': props.align === 'justify' ? 'justify' : 'left',
  '--mo-title-size': titleFontSize() + 'px',
  '--mo-title-line-height': titleLineHeight() + 'px',
  '--mo-title-align': props.titleMode === 1 ? 'center' : props.titleMode === 3 ? 'right' : 'left',
  // 42 字单栏（#186）：宽度按字号与字距换算，排版与渲染共用同一条口径。
  '--mo-measure': columnWidthOf(props.fontSize, props.letterSpacing) + 'px',
  '--mo-pad-left': props.padding.left + 'px',
  '--mo-pad-right': props.padding.right + 'px',
  '--mo-pad-bottom': props.padding.bottom + 'px',
}))

const contentStyle = computed(() => ({
  paddingTop: headerHeight() + props.padding.top + 'px',
  // 右侧页边距由 CSS 叠加 --mo-rail-safe（电脑工具条安全区），这里不写死。
  paddingBottom: footerHeight() + props.padding.bottom + 4 + 'px',
  paddingLeft: props.padding.left + 'px',
}))

const headerStyle = computed(() => ({ height: headerHeight() + 'px' }))
const footerStyle = computed(() => ({ height: footerHeight() + 'px' }))
const progressFillStyle = computed(() => ({ width: Math.max(0, Math.min(1, progressRatio.value)) * 100 + '%' }))

function segmentStyle(segment: ScrollSegment) {
  const decoration = segment.underline
    ? underlineCss(props.underlineStyle, props.underlineWidth, props.underlineOffset, props.accent || underlineColor.value)
    : {}
  return {
    backgroundColor: segment.highlight ? highlightColor.value : undefined,
    textShadow: props.textShadow ? (props.darkTheme ? '0 1px 2px rgba(0,0,0,0.45)' : '0 1px 2px rgba(90,78,60,0.22)') : undefined,
    ...decoration,
  }
}

const charsOf = (text: string) => Array.from(text)
const pinyinOf = (char: string) => props.pinyinMap?.[char] ?? ''

function ensureMeasure() {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')
}

function bodyFont(): string {
  return (props.bold ? 'bold ' : '') + props.fontSize + 'px ' + fontStack.value
}

function measureBody(value: string): number {
  if (!measureCtx) return 0
  measureCtx.font = bodyFont()
  return measureCtx.measureText(value).width
}

function measureTitle(value: string): number {
  if (!measureCtx) return 0
  measureCtx.font = (props.bold ? 'bold ' : '') + titleFontSize() + 'px ' + fontStack.value
  return measureCtx.measureText(value).width
}

function layoutSettings() {
  return {
    fontSize: props.fontSize,
    fontFamily: props.fontFamily,
    lineHeight: props.lineHeight,
    paragraphSpacing: props.paragraphSpacing,
    indent: props.indent,
    letterSpacing: props.letterSpacing,
    titleMode: props.titleMode,
    titleSize: props.titleSize,
    align: props.align,
    compressPunctuation: props.compressPunctuation,
    kinsoku: props.kinsoku,
    dualColumn: false,
    animation: 'scroll',
  }
}

function clampPage(value: number): number {
  const last = total.value - 1
  const index = Number.isFinite(value) ? Math.trunc(value) : 0
  return Math.max(0, Math.min(last, index))
}

/**
 * 标记「这次滚动是我自己发起的」：平滑滚动盖满动画时长，即时滚动用短窗口。
 * 窗口内到达的 scroll 事件会续期（见 scroll-activity.ts），所以跑得慢的平滑滚动
 * 也不会在后半程被当成手动滚动去重置自动滚动计时（#190）。
 */
function markProgrammatic(durationMs = SMOOTH_SCROLL_MS) {
  activityGate.markProgrammatic(performance.now(), durationMs)
}

/**
 * 整屏平滑滚动：动效关掉时浏览器直接跳，窗口也只等一小会儿。
 * fromAutoScroll 只有自动滚动自己调时为 true——那次滚动不能被算成用户活动，
 * 否则自动滚动会把自己的每一次推进都当成手动滚动、把计时重置掉（#190）。
 */
function scrollOneScreen(direction: 1 | -1, fromAutoScroll = false) {
  const scroller = scrollerRef.value
  if (!scroller) return
  const instant = reducedMotion.value
  if (fromAutoScroll) markProgrammatic(instant ? INSTANT_SCROLL_MS : SMOOTH_SCROLL_MS)
  scroller.scrollBy({ top: direction * contentBox().height, behavior: instant ? 'auto' : 'smooth' })
}

/** 视口变化后刷新锚点缓存；不再从滚动位置反推页码（#184 起文字阅读无页码）。 */
function syncViewport(force: boolean) {
  if (!scrollerRef.value) return
  emitAnchor(force)
  cacheChapterTops()
}

function onScroll() {
  const now = performance.now()
  const programmatic = activityGate.isProgrammatic(now)
  // 程序化滚动也要照常刷新锚点、补挂段落，否则自动滚动时进度不更新、遇到加载行会卡住；
  // 只是不把这次滚动当成「用户在滚」报给宿主（#190）。
  if (programmatic) activityGate.noteScroll(now)
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    // 用户自己滚了：说明锚点恢复这条线已经结束，别再压着回报。
    if (!programmatic) finishAnchorRestore()
  if (!programmatic) emit('scrollActivity')
    syncViewport(false)
    // 本帧要先补挂段落的话，章节请求下一帧再判，避免内容还没长出来就误判到底。
    if (expandAtViewport()) return
    maybeRequestAppend()
    maybeRequestPrepend()
  })
}

let appendLatch = false
let prependLatch = false

function bottomMetrics(): ScrollMetrics | null {
  const scroller = scrollerRef.value
  if (!scroller) return null
  return {
    scrollTop: scroller.scrollTop,
    viewportHeight: scroller.clientHeight,
    contentHeight: scroller.scrollHeight,
  }
}

/**
 * 距底两屏内只发一次追加请求；失败态必须等用户点重试，
 * 窗口追加成功后再由 chapters 侦听器解锁下一次。
 */
function maybeRequestAppend(force = false) {
  if (!props.canAppend) {
    appendLatch = false
    return
  }
  if (props.appendState !== 'idle') return
  if (!force && expandAtViewport()) return
  const metrics = bottomMetrics()
  if (!metrics || metrics.viewportHeight <= 0) return
  const distanceToBottom = metrics.contentHeight - metrics.scrollTop - metrics.viewportHeight
  const threshold = Math.max(0, props.requestScreens) * metrics.viewportHeight
  if (distanceToBottom > threshold) {
    if (distanceToBottom > threshold * 1.5) appendLatch = false
    return
  }
  // 末章还有没挂出来的段落时，先补挂，别急着拉下一章（#189）。
  if (growEdgeChapter('bottom')) return
  if (appendLatch && !force) return
  appendLatch = true
  emit('appendRequest', metrics)
}

function onAppendRowClick() {
  if (props.appendState === 'failed') emit('appendRetry')
  // 行写着「继续滑动加载本章」时，点它是把本章剩下的段落挂出来（#189），不是要下一章。
  else if (props.appendState === 'idle') maybeRequestAppend(true)
}

/**
 * 距顶两屏内只发一次回补请求；失败态等用户点重试。
 * 视口离开触发区（超过 1.5 倍阈值）后解锁下一次。
 */
function maybeRequestPrepend(force = false) {
  if (!props.canPrepend) {
    prependLatch = false
    return
  }
  if (props.prependState !== 'idle') return
  if (!force && expandAtViewport()) return
  const metrics = bottomMetrics()
  if (!metrics || metrics.viewportHeight <= 0) return
  const threshold = Math.max(0, props.requestScreens) * metrics.viewportHeight
  if (metrics.scrollTop > threshold) {
    if (metrics.scrollTop > threshold * 1.5) prependLatch = false
    return
  }
  // 窗首章还有没挂出来的段落时，先向上补挂，别急着回补上一章（#189）。
  if (growEdgeChapter('top')) return
  if (prependLatch && !force) return
  prependLatch = true
  emit('prependRequest', metrics)
}

function onPrependRowClick() {
  if (props.prependState === 'failed') emit('prependRetry')
  else if (props.prependState === 'idle') maybeRequestPrepend(true)
}

/** 窗口末尾那一行：待加载 / 在飞 / 失败三种说法，成功接上后行随新章下移。 */
const appendRowText = computed(() => {
  if (props.appendState === 'failed') return '加载失败，点重试'
  if (props.appendState === 'loading') return '正在加载下一章…'
  return '继续滑动加载本章'
})

/** 窗口顶部那一行：和末尾对称的三态。 */
const prependRowText = computed(() => {
  if (props.prependState === 'failed') return '加载失败，点重试'
  if (props.prependState === 'loading') return '正在加载上一章…'
  return '继续上滑加载上一章'
})

/**
 * 章首在滚动内容里的位置缓存：窗口插入/裁剪的 DOM 补丁发生在别处，
 * 阅读页在新窗渲染后拿同一章的旧位置对比，差值就是内容整体位移。
 */
const chapterTopCache = new Map<number, number>()

function cacheChapterTops() {
  const content = contentRef.value
  if (!content) return
  const elements = content.querySelectorAll<HTMLElement>('[data-scroll-chapter]')
  for (const element of Array.from(elements)) {
    const index = Number(element.dataset.scrollChapter)
    if (Number.isFinite(index)) chapterTopCache.set(index, element.offsetTop)
  }
}

/**
 * 插入上方章或裁掉前缀后，内容整体位移 delta。把 scrollTop 一起挪 delta，
 * 视口里的文字就停在原处。整窗换章（没有公共章）不补偿，交给锚点恢复。
 */
function compensateWindow(notice: ScrollWindowNotice): void {
  const scroller = scrollerRef.value
  const content = contentRef.value
  if (!scroller || !content) return
  const dropped = new Set([...notice.change.trim.droppedStart, ...notice.change.trim.droppedEnd])
  for (const index of dropped) chapterTopCache.delete(index)
  let delta = 0
  let measured = false
  for (const element of Array.from(content.querySelectorAll<HTMLElement>('[data-scroll-chapter]'))) {
    const index = Number(element.dataset.scrollChapter)
    const before = chapterTopCache.get(index)
    if (before === undefined) continue
    delta = element.offsetTop - before
    measured = true
    break
  }
  if (!measured || !Number.isFinite(delta) || Math.abs(delta) < 1) return
  markProgrammatic()
  scroller.scrollTop = Math.max(0, scroller.scrollTop + delta)
  syncViewport(true)
  // 补偿后若仍贴着窗口顶部（补入的是短章），继续向上回补，和向下的行为对称。
  maybeRequestPrepend()
}

function paragraphElements(): HTMLElement[] {
  const content = contentRef.value
  if (!content) return []
  return Array.from(content.querySelectorAll<HTMLElement>('[data-scroll-paragraph]'))
}

function visibleOffset(): number {
  const position = viewportParagraph()
  return position ? Number(position.element.dataset.start ?? '0') : 0
}

function scrollToOffset(offset: number) {
  const scroller = scrollerRef.value
  if (!scroller) return
  const elements = paragraphElements()
  if (elements.length === 0) return
  // 目标段还没挂进窗口（长章分块后可能超出预算）：先补挂，下一帧再滚。
  if (offsetOutsideWindow(offset) && mountForOffset(offset)) {
    nextTick(() => scrollToOffset(offset))
    return
  }
  let target = elements[0]
  for (const element of elements) {
    if (Number(element.dataset.start ?? '0') <= offset) target = element
    else break
  }
  const inset = headerHeight() + props.padding.top
  scroller.scrollTop = Math.max(0, target.offsetTop - inset)
}

/** 偏移落在已挂段落的范围之外（前面或后面都算）。 */
function offsetOutsideWindow(offset: number): boolean {
  const elements = paragraphElements()
  if (elements.length === 0) return false
  const firstStart = Number(elements[0].dataset.start ?? '0')
  const last = elements[elements.length - 1]
  const lastStart = Number(last.dataset.start ?? '0')
  const lastLength = Number(last.dataset.length ?? '0')
  if (offset < firstStart) return true
  return offset >= lastStart + Math.max(1, lastLength)
}

/** 正文字符偏移落在哪一段就挂哪一段（偏移口径与 paginate 一致，属当前章）。 */
function mountForOffset(offset: number): boolean {
  const index = props.currentChapter ?? windowChapters.value[0]?.index ?? 0
  const chapter = chapterByIndex(index)
  if (!chapter) return false
  let paragraphIndex = -1
  for (let position = 0; position < chapter.paragraphs.length; position += 1) {
    if (chapter.paragraphs[position].start <= offset) paragraphIndex = position
    else break
  }
  if (paragraphIndex < 0) return false
  return mountForAnchor({ chapterIndex: index, paragraphIndex, charOffset: 0 })
}

/** 段落正文字数（不把拼音/注音算进去）。 */
function paragraphLengthOf(element: HTMLElement): number {
  const value = Number(element.dataset.length)
  if (Number.isFinite(value) && value > 0) return value
  return (element.textContent ?? '').length
}

interface ViewportParagraph {
  element: HTMLElement
  chapterIndex: number
  paragraphIndex: number
}

/** 视口顶部（正文起点）当前落在那一段。 */
function viewportParagraph(): ViewportParagraph | null {
  const scroller = scrollerRef.value
  if (!scroller) return null
  const elements = paragraphElements()
  if (elements.length === 0) return null
  const top = scroller.getBoundingClientRect().top + headerHeight() + props.padding.top
  let element = elements[elements.length - 1]
  for (const candidate of elements) {
    if (candidate.getBoundingClientRect().bottom > top + 1) {
      element = candidate
      break
    }
  }
  const chapterElement = element.closest('[data-scroll-chapter]') as HTMLElement | null
  const chapterIndex = Number(chapterElement?.dataset.scrollChapter ?? 0)
  const paragraphIndex = Number(element.dataset.scrollParagraph ?? 0)
  return {
    element,
    chapterIndex: Number.isFinite(chapterIndex) ? chapterIndex : 0,
    paragraphIndex: Number.isFinite(paragraphIndex) ? paragraphIndex : 0,
  }
}

/** 视口顶部（正文起点）落在哪个段落的第几个字符。 */
function visibleAnchor(): ParagraphAnchor | null {
  const scroller = scrollerRef.value
  if (!scroller) return null
  const position = viewportParagraph()
  if (!position) return null
  const { element, chapterIndex, paragraphIndex } = position
  const top = scroller.getBoundingClientRect().top + headerHeight() + props.padding.top
  const length = paragraphLengthOf(element)
  const rect = element.getBoundingClientRect()
  const inside = rect.height > 0 ? Math.max(0, Math.min(1, (top - rect.top) / rect.height)) : 0
  return {
    chapterIndex,
    paragraphIndex,
    charOffset: Math.max(0, Math.min(length, Math.floor(inside * length))),
  }
}

function paragraphElementFor(anchor: ParagraphAnchor): HTMLElement | null {
  const elements = paragraphElements()
  for (const element of elements) {
    const chapterElement = element.closest('[data-scroll-chapter]') as HTMLElement | null
    const chapterIndex = Number(chapterElement?.dataset.scrollChapter ?? 0)
    const paragraphIndex = Number(element.dataset.scrollParagraph ?? 0)
    if (chapterIndex === anchor.chapterIndex && paragraphIndex === anchor.paragraphIndex) return element
  }
  return null
}

/** 滚到段落锚点：段首对齐正文起点，再按段内字符比例补一点偏移。 */
function scrollToAnchor(anchor: ParagraphAnchor): boolean {
  const scroller = scrollerRef.value
  if (!scroller) return false
  const element = paragraphElementFor(anchor)
  if (!element) return false
  const length = paragraphLengthOf(element)
  const fraction = length > 0 ? Math.max(0, Math.min(1, anchor.charOffset / length)) : 0
  const rect = element.getBoundingClientRect()
  const extra = rect.height > 0 ? rect.height * fraction : 0
  const inset = headerHeight() + props.padding.top
  scroller.scrollTop = Math.max(0, element.offsetTop - inset + extra)
  return true
}

function emitAnchor(force = false) {
  if (anchorRestorePending) return
  const anchor = visibleAnchor()
  if (!anchor) return
  const key = `${anchor.chapterIndex}:${anchor.paragraphIndex}:${anchor.charOffset}`
  if (!force && key === lastEmittedAnchor) return
  lastEmittedAnchor = key
  emit('anchor', anchor)
}

function chapterByIndex(index: number): ScrollWindowChapter | null {
  return windowChapters.value.find((chapter) => chapter.index === index) ?? null
}

/**
 * 视口贴住某章窗口的边界时把段落补挂进来（#189）。
 * 向下补挂只加 DOM，不动视口；向上补挂会顶起已有内容，
 * 量 scrollHeight 差值把 scrollTop 一起挪过去，视口里的文字不动。
 * 返回 true 表示这一帧补挂了，章节请求应该让路。
 */
function expandAtViewport(): boolean {
  const position = viewportParagraph()
  if (!position) return false
  const chapter = chapterByIndex(position.chapterIndex)
  if (!chapter) return false
  const count = chapter.paragraphs.length
  const current = windowFor(position.chapterIndex, count)
  const edge = nearParagraphEdge(current, position.paragraphIndex, count)
  if (!edge) return false
  const next = expandParagraphWindow(current, count, edge)
  if (!next) return false
  if (edge === 'bottom') {
    mountWindows.set(position.chapterIndex, next)
    nextTick(cacheChapterTops)
    return true
  }
  shiftForPrepend(position.chapterIndex, next)
  return true
}

/**
 * 向上补挂段落：新段落插在视口上方会把已有内容顶下去，
 * 量 scrollHeight 差值把 scrollTop 一起挪，视口里的文字就停在原处。
 */
function shiftForPrepend(chapterIndex: number, next: ParagraphWindow) {
  const scroller = scrollerRef.value
  const before = scroller?.scrollHeight ?? 0
  mountWindows.set(chapterIndex, next)
  nextTick(() => {
    const current = scrollerRef.value
    if (!current) return
    const delta = current.scrollHeight - before
    markProgrammatic()
    if (delta > 0) current.scrollTop += delta
    cacheChapterTops()
    syncViewport(true)
  })
}

/**
 * 窗口顶端/末尾那一章还有没挂出来的段落时，先把它们补挂，
 * 让章节请求只负责换章（#189）。返回 true 表示这一帧补挂了。
 */
function growEdgeChapter(edge: 'top' | 'bottom'): boolean {
  const chapters = windowChapters.value
  if (chapters.length === 0) return false
  const chapter = edge === 'bottom' ? chapters[chapters.length - 1] : chapters[0]
  const count = chapter.paragraphs.length
  const current = windowFor(chapter.index, count)
  const next = expandParagraphWindow(current, count, edge)
  if (!next) return false
  if (edge === 'top') {
    shiftForPrepend(chapter.index, next)
  } else {
    mountWindows.set(chapter.index, next)
    nextTick(cacheChapterTops)
  }
  return true
}

/** 定位前把目标段落纳入挂载窗口；已在窗口里则返回 false。 */
function mountForAnchor(anchor: ParagraphAnchor): boolean {
  const chapter = chapterByIndex(anchor.chapterIndex)
  if (!chapter) return false
  const count = chapter.paragraphs.length
  const current = windowFor(anchor.chapterIndex, count)
  const next = ensureParagraphVisible(current, count, anchor.paragraphIndex)
  if (next.start === current.start && next.end === current.end) return false
  mountWindows.set(anchor.chapterIndex, next)
  return true
}

/** 滚到锚点；目标段落还没挂就先补挂，下一帧再滚。 */
/**
 * 恢复位置时窗口可能还没挂满（长章分块）：一次 scrollTop 会被「内容到底」夹住，
 * 落到目标上面几段。等窗口长出来再补滚，最多四帧（#188：回来要落在原来的位置）。
 */
function settleAnchorScroll(anchor: ParagraphAnchor, attempt = 0) {
  if (!anchorRestorePending) return
  requestAnimationFrame(() => {
    if (!anchorRestorePending) return
    const scroller = scrollerRef.value
    const element = paragraphElementFor(anchor)
    if (!scroller || !element) {
      if (attempt < 4) settleAnchorScroll(anchor, attempt + 1)
      else finishAnchorRestore()
      return
    }
    const inset = headerHeight() + props.padding.top
    const target = Math.max(0, element.offsetTop - inset)
    if (Math.abs(scroller.scrollTop - target) > 8) {
      markProgrammatic()
      scroller.scrollTop = target
      cacheChapterTops()
      syncViewport(true)
      if (attempt < 4) settleAnchorScroll(anchor, attempt + 1)
      else finishAnchorRestore()
      return
    }
    finishAnchorRestore()
  })
}

function locateAnchor(anchor: ParagraphAnchor) {
  if (scrollToAnchor(anchor)) {
    settleAnchorScroll(anchor)
    return
  }
  if (!mountForAnchor(anchor)) return
  nextTick(() => {
    markProgrammatic()
    scrollToAnchor(anchor)
    cacheChapterTops()
    syncViewport(true)
    settleAnchorScroll(anchor)
  })
}

/** 末章段落是否已全部挂载；没挂满时「到底」只是挂载窗口的底。 */
function lastChapterComplete(): boolean {
  const chapters = windowChapters.value
  if (chapters.length === 0) return true
  const last = chapters[chapters.length - 1]
  return windowIsComplete(windowFor(last.index, last.paragraphs.length), last.paragraphs.length)
}

/** 重排/换字号后按当前视口锚点复位，绝不拿页码猜位置。 */
function scheduleAnchorLayout() {
  pendingAnchor = visibleAnchor() ?? props.initialAnchor ?? null
  if (!pendingAnchor) {
    scheduleLayout('offset', visibleOffset())
    return
  }
  scheduleLayout('anchor', 0)
}

function scrollToPage(target: number) {
  const scroller = scrollerRef.value
  if (!scroller) return
  const index = clampPage(target)
  if (index <= 0) {
    scroller.scrollTop = 0
    return
  }
  if (index >= total.value - 1) {
    scroller.scrollTop = scroller.scrollHeight
    return
  }
  const start = result.value?.layout[index]?.start ?? -1
  if (start >= 0) {
    scrollToOffset(start)
    return
  }
  scroller.scrollTop = scrollTopForPage(index, total.value, scroller.clientHeight, scroller.scrollHeight)
}

function applyLayout(next: PaginateResult) {
  result.value = next
  const mode = pendingMode
  const offset = pendingOffset
  const anchor = pendingAnchor
  nextTick(() => {
    if (mode === 'anchor' && anchor) {
      markProgrammatic()
      locateAnchor(anchor)
      syncViewport(true)
    } else if (mode === 'offset') {
      markProgrammatic()
      scrollToOffset(offset)
      syncViewport(true)
    } else {
      const target = clampPage(page.value)
      page.value = target
      markProgrammatic()
      scrollToPage(target)
      // 从旧页码迁入时，排版完成后把视口顶部段落作为新锚点交给宿主落盘
      emitAnchor(true)
    }
    maybeRequestAppend()
    maybeRequestPrepend()
  })
}

function runLayout() {
  const host = wrapperRef.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  width.value = rect.width
  height.value = rect.height
  const box = contentBox()
  const key = layoutCacheKey({
    text: props.text,
    settings: layoutSettings(),
    viewport: { width: box.width, height: box.height },
  })

  layoutToken += 1
  const token = layoutToken
  layoutJob?.cancel()
  layoutJob = null

  const cached = layoutCache.get(key)
  if (cached) {
    applyLayout(cached)
    return
  }

  const job = createLayoutJob(() =>
    paginate(props.text, {
      width: box.width,
      height: box.height,
      fontSize: props.fontSize,
      lineHeight: lineHeightPx(),
      padding: 0,
      headerHeight: 0,
      footerHeight: 0,
      indent: props.indent !== 0,
      paragraphSpacing: props.paragraphSpacing,
      letterSpacing: props.letterSpacing,
      title: props.title,
      titleMode: props.titleMode,
      titleSize: props.titleSize,
      align: props.align,
      compressPunctuation: props.compressPunctuation,
      kinsoku: props.kinsoku,
      dualColumn: false,
      scrollMode: true,
      measure: measureBody,
      measureTitle,
    }),
  )
  layoutJob = job
  job.promise
    .then((next) => {
      if (token !== layoutToken) return
      layoutCache.set(key, next)
      applyLayout(next)
    })
    .catch((error: unknown) => {
      if (error instanceof Error && error.name === 'LayoutCancelledError') return
      console.error('[reader] 滚动视图排版失败', error)
    })
}

function scheduleLayout(mode: 'page' | 'offset' | 'anchor', offset = 0, immediate = false) {
  pendingMode = mode
  pendingOffset = offset
  window.clearTimeout(settingsTimer)
  if (immediate) {
    runLayout()
    return
  }
  settingsTimer = window.setTimeout(runLayout, SETTINGS_DEBOUNCE_MS)
}

function goto(target: number) {
  if (!result.value) {
    page.value = Math.max(0, Number.isFinite(target) ? Math.trunc(target) : 0)
    scheduleLayout('page', 0, true)
    return
  }
  const next = clampPage(target)
  page.value = next
  markProgrammatic()
  scrollToPage(next)
  emitAnchor(true)
}

/** 恢复段落锚点：段落已在 DOM 里就直接滚，否则等下一次排版。 */
function restoreAnchor(anchor: ParagraphAnchor | null | undefined): boolean {
  if (!anchor || !Number.isFinite(anchor.chapterIndex)) return false
  beginAnchorRestore()
  pendingAnchor = {
    chapterIndex: Math.max(0, Math.trunc(anchor.chapterIndex)),
    paragraphIndex: Math.max(0, Math.trunc(Number(anchor.paragraphIndex) || 0)),
    charOffset: Math.max(0, Math.trunc(Number(anchor.charOffset) || 0)),
  }
  if (result.value && scrollToAnchor(pendingAnchor)) {
    markProgrammatic()
    syncViewport(true)
    emitAnchor(true)
    return true
  }
  scheduleLayout('anchor', 0, true)
  return false
}

/** 外部按段落锚点定位（旧页码迁移折算后对齐视口；不改变排版与锚点算法）。 */
function gotoAnchor(anchor: ParagraphAnchor | null | undefined) {
  if (!anchor) return
  restoreAnchor(anchor)
}

/** 内容滚到底（只看已挂载的部分）。 */
function contentAtBottom(): boolean {
  const scroller = scrollerRef.value
  if (!scroller) return true
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 1
}

/** 真正到底：内容到底且末章段落已全部挂载。长章分块时前者会先到。 */
function atBottom(): boolean {
  if (!contentAtBottom()) return false
  return lastChapterComplete()
}

function next(fromAutoScroll = false) {
  const scroller = scrollerRef.value
  if (!scroller) return
  if (contentAtBottom()) {
    if (expandAtViewport()) return
    maybeRequestAppend(true)
    return
  }
  scrollOneScreen(1, fromAutoScroll)
}

function prev(fromAutoScroll = false) {
  const scroller = scrollerRef.value
  if (!scroller) return
  // 到顶再往上：交给宿主回补上一章；没有上一章就停住。
  if (scroller.scrollTop <= 1) {
    maybeRequestPrepend(true)
    return
  }
  scrollOneScreen(-1, fromAutoScroll)
}

/** 方向键小步滚动：约 1/10 屏，连续按保持跟手，不做整屏动画。 */
function nudge(direction: 1 | -1) {
  const scroller = scrollerRef.value
  if (!scroller) return
  if (direction > 0 && contentAtBottom()) {
    if (expandAtViewport()) return
    maybeRequestAppend(true)
    return
  }
  if (direction < 0 && scroller.scrollTop <= 1) {
    maybeRequestPrepend(true)
    return
  }
  scroller.scrollBy({ top: smallScrollStep(contentBox().height) * direction, behavior: 'auto' })
}

function pageLinesOf(pageData: PaginatePage) {
  return [...pageData.titleLines, ...pageData.columns.flatMap((column) => column.lines)]
}

function findPageFor(text: string): number {
  if (!text) return -1
  const pages = result.value?.layout ?? []
  return pages.findIndex((pageData) =>
    pageLinesOf(pageData)
      .map((line) => line.text)
      .join('\n')
      .includes(text),
  )
}

function findRangeFor(text: string): { start: number; end: number } | null {
  const quote = text?.trim()
  if (!quote) return null
  const index = (result.value?.text ?? normalizeScrollText(props.text)).indexOf(quote)
  if (index < 0) return null
  return { start: index, end: index + quote.length }
}

function pageForOffset(offset: number): number {
  return pageIndexForOffset(result.value?.layout ?? [], offset)
}

function currentPageRange(): { start: number; end: number } | null {
  const pageData = result.value?.layout[page.value]
  if (!pageData || pageData.start < 0 || pageData.end < 0) return null
  return { start: pageData.start, end: pageData.end }
}

function currentPageLines(): string[] {
  const pageData = result.value?.layout[page.value]
  if (!pageData) return []
  return pageLinesOf(pageData)
    .map((line) => line.text)
    .filter(Boolean)
}

function offsetWithin(element: HTMLElement, node: Node, offset: number): number | null {
  const range = document.createRange()
  range.selectNodeContents(element)
  try {
    range.setEnd(node, offset)
  } catch {
    return null
  }
  return range.toString().length
}

/** 把浏览器原生选区映射成「段落序号 + 段内字符区间」；跨段时拆成多条。 */
function currentSelection(): ReaderSelectionRange | null {
  const content = contentRef.value
  const selection = window.getSelection()
  if (!content || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!content.contains(range.commonAncestorContainer)) return null
  // 拼音注音会把 rt 文本一起选进来，偏移对不上原文，先不参与范围批注。
  if (props.showPinyin) return null
  const paragraphs = Array.from(content.querySelectorAll<HTMLElement>('[data-scroll-paragraph]'))
  const ranges: ReaderSelectionRange['ranges'] = []
  let chapterIndex = Number(props.currentChapter ?? 0) || 0
  let line = ''
  for (const paragraph of paragraphs) {
    const paragraphRange = document.createRange()
    paragraphRange.selectNodeContents(paragraph)
    // 浏览器里这两个常量的方向与字面相反（实测）：START_TO_END 比的是 range.end 与段首，
    // END_TO_START 比的是 range.start 与段尾，所以「无重叠」判定要反着写。
    if (range.compareBoundaryPoints(Range.START_TO_END, paragraphRange) <= 0) continue
    if (range.compareBoundaryPoints(Range.END_TO_START, paragraphRange) >= 0) continue
    const length = paragraph.dataset.length
      ? Math.max(0, Number(paragraph.dataset.length) || 0)
      : (paragraph.textContent ?? '').length
    const startsAfter = range.compareBoundaryPoints(Range.START_TO_START, paragraphRange) > 0
    const endsBefore = range.compareBoundaryPoints(Range.END_TO_END, paragraphRange) < 0
    const start = startsAfter ? offsetWithin(paragraph, range.startContainer, range.startOffset) ?? 0 : 0
    const end = endsBefore ? offsetWithin(paragraph, range.endContainer, range.endOffset) ?? length : length
    if (end <= start) continue
    ranges.push({
      paragraphIndex: Number(paragraph.dataset.scrollParagraph ?? 0),
      start: Math.max(0, Math.min(length, start)),
      end: Math.max(0, Math.min(length, end)),
    })
    if (!line) line = paragraph.textContent ?? ''
    const chapterElement = paragraph.closest('[data-scroll-chapter]')
    if (chapterElement) chapterIndex = Number(chapterElement.getAttribute('data-scroll-chapter')) || chapterIndex
  }
  if (ranges.length === 0) return null
  const rect = range.getBoundingClientRect()
  return {
    text: range.toString().slice(0, 2000),
    chapterIndex,
    line: line.slice(0, 2000),
    rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
    ranges,
  }
}

let selectionFrame = 0

function queueSelection(): void {
  if (selectionFrame) return
  selectionFrame = window.requestAnimationFrame(() => {
    selectionFrame = 0
    emit('selection', currentSelection())
  })
}

function onDocumentSelectionChange(): void {
  queueSelection()
}

interface PressState {
  pointerId: number
  startX: number
  startY: number
  x: number
  y: number
  startedAt: number
  longPressed: boolean
  timer: number
}

let press: PressState | null = null
let swallowClick = false
let clickSuppressTimer = 0

function paragraphElementAt(clientX: number, clientY: number): HTMLElement | null {
  const content = contentRef.value
  if (!content) return null
  const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null
  const paragraph = element?.closest('[data-scroll-paragraph]') as HTMLElement | null
  if (!paragraph || !content.contains(paragraph)) return null
  return paragraph
}

function caretOffsetIn(paragraph: HTMLElement, clientX: number, clientY: number): number {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  let node: Node | null = null
  let offset = 0
  const range = doc.caretRangeFromPoint?.(clientX, clientY)
  if (range) {
    node = range.startContainer
    offset = range.startOffset
  }
  if (!node) {
    const position = doc.caretPositionFromPoint?.(clientX, clientY)
    if (position) {
      node = position.offsetNode
      offset = position.offset
    }
  }
  if (node && node.nodeType === Node.TEXT_NODE && paragraph.contains(node)) {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    let total = 0
    let current = walker.nextNode()
    while (current) {
      if (current === node) return total + offset
      total += current.textContent?.length ?? 0
      current = walker.nextNode()
    }
  }
  if (node && node.nodeType === Node.ELEMENT_NODE && paragraph.contains(node)) {
    const children = Array.from((node as Element).childNodes)
    let total = 0
    for (let index = 0; index < offset && index < children.length; index += 1) {
      total += children[index].textContent?.length ?? 0
    }
    return total
  }
  return -1
}

function estimateOffset(paragraph: HTMLElement, paragraphText: string, clientX: number, clientY: number): number {
  const rect = paragraph.getBoundingClientRect()
  if (!rect.width || !rect.height || !paragraphText) return 0
  const charsPerLine = Math.max(1, Math.floor(rect.width / Math.max(1, props.fontSize)))
  const lineIndex = Math.max(0, Math.floor((clientY - rect.top) / Math.max(1, lineHeightPx())))
  const column = Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * charsPerLine))
  return Math.max(0, Math.min(paragraphText.length - 1, lineIndex * charsPerLine + column))
}

function selectionAt(clientX: number, clientY: number): ReaderSelection | null {
  const wrapper = wrapperRef.value
  if (!wrapper) return null
  const paragraph = paragraphElementAt(clientX, clientY)
  if (!paragraph) return null
  const index = Number(paragraph.dataset.scrollParagraph ?? '-1')
  const paragraphData = paragraphs.value[index]
  if (!paragraphData || !paragraphData.text) return null
  const caret = caretOffsetIn(paragraph, clientX, clientY)
  const charIndex = caret >= 0 ? Math.min(caret, paragraphData.text.length) : estimateOffset(paragraph, paragraphData.text, clientX, clientY)
  const hit = wordAt(paragraphData.text, charIndex)
  if (!hit || !hit.word) return null
  const rect = wrapper.getBoundingClientRect()
  return {
    text: hit.word,
    line: paragraphData.text,
    fallback: hit.fallback,
    lineIndex: index,
    charIndex,
    x: clientX - rect.left,
    y: clientY - rect.top,
    clientX,
    clientY,
  }
}

function clearPress() {
  if (press) {
    window.clearTimeout(press.timer)
    press.timer = 0
  }
  press = null
}

function cancelLongPressTimer() {
  if (!press || press.timer === 0) return
  window.clearTimeout(press.timer)
  press.timer = 0
}

function finishLongPress() {
  const active = press
  if (!active || active.longPressed) return
  cancelLongPressTimer()
  active.longPressed = true
  swallowClick = true
  // 长按交给系统做文字选区；划线与笔记从 selection 事件走，查词在选区工具条里。
}

function suppressNextClick() {
  swallowClick = false
  const handler = (event: Event) => {
    window.clearTimeout(clickSuppressTimer)
    window.removeEventListener('click', handler, true)
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('click', handler, true)
  clickSuppressTimer = window.setTimeout(() => {
    window.removeEventListener('click', handler, true)
  }, 1200)
}

function onPointerDown(event: PointerEvent) {
  if (!event.isPrimary) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, a, input, textarea, select')) return
  clearPress()
  swallowClick = false
  press = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    x: event.clientX,
    y: event.clientY,
    startedAt: performance.now(),
    longPressed: false,
    timer: window.setTimeout(finishLongPress, LONG_PRESS_MS),
  }
}

function onWindowPointerMove(event: PointerEvent) {
  if (!press || event.pointerId !== press.pointerId) return
  press.x = event.clientX
  press.y = event.clientY
  if (press.longPressed || press.timer === 0) return
  if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > LONG_PRESS_TOLERANCE) {
    cancelLongPressTimer()
  }
}

function onWindowPointerEnd(event: PointerEvent) {
  const active = press
  if (!active || event.pointerId !== active.pointerId) return
  if (event.type === 'pointercancel') {
    clearPress()
    return
  }
  const durationMs = performance.now() - active.startedAt
  const dx = event.clientX - active.startX
  const dy = event.clientY - active.startY
  const moved = Math.hypot(dx, dy)

  if (active.longPressed) {
    clearPress()
    suppressNextClick()
    return
  }

  const gesture = resolveReaderGesture({ dx, dy, durationMs })
  if (gesture === 'longpress') {
    active.x = event.clientX
    active.y = event.clientY
    finishLongPress()
    clearPress()
    suppressNextClick()
    return
  }
  clearPress()
  if (moved > LONG_PRESS_TOLERANCE) swallowClick = true
}

function onClick(event: MouseEvent) {
  if (swallowClick) {
    swallowClick = false
    return
  }
  const wrapper = wrapperRef.value
  if (!wrapper) return
  const rect = wrapper.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const x = (event.clientX - rect.left) / rect.width
  const y = (event.clientY - rect.top) / rect.height
  const index = tapZoneIndex(x, y)
  const zones = props.tapZones?.length === 9 ? props.tapZones : DEFAULT_TAP_ZONES
  emit('tapAction', zones[index] ?? 0)
}

function onMotionChange(event: MediaQueryListEvent) {
  reducedMotion.value = event.matches
}

function handleResize() {
  const host = wrapperRef.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  if (!result.value) {
    scheduleLayout('page', 0, true)
    return
  }
  scheduleAnchorLayout()
}

watch(
  () => props.text,
  () => {
    appendLatch = false
    prependLatch = false
    if (props.initialAnchor) {
      restoreAnchor(props.initialAnchor)
      return
    }
    page.value = Math.max(0, Number.isFinite(props.initialPage) ? Math.trunc(props.initialPage) : 0)
    scheduleLayout('page', 0, true)
  },
)

watch(
  () => props.chapters.length,
  () => {
    appendLatch = false
    prependLatch = false
    // 追加成功后若仍在距底两屏内（短章），继续向后要；向上回补由窗口补偿后接着判断。
    nextTick(() => maybeRequestAppend())
  },
)

let lastWindowVersion = 0

watch(
  () => props.windowNotice,
  (notice) => {
    if (!notice) {
      lastWindowVersion = 0
      return
    }
    if (notice.version === lastWindowVersion) return
    lastWindowVersion = notice.version
    // 等新窗渲染完再量位置；旧位置来自滚动时缓存的章首偏移。
    nextTick(() => compensateWindow(notice))
  },
)

watch(
  () => props.initialPage,
  (value) => {
    if (props.initialAnchor) return
    const target = Math.max(0, Number.isFinite(value) ? Math.trunc(value) : 0)
    if (result.value) {
      if (clampPage(target) !== page.value) goto(target)
      return
    }
    page.value = target
  },
)

watch(
  () => props.initialAnchor,
  (value) => {
    if (!value) return
    // 自己发出的锚点会原样回传成 prop；这时不能再滚一次，否则每帧互相拉扯。
    const key = `${value.chapterIndex}:${value.paragraphIndex}:${value.charOffset}`
    if (key === lastEmittedAnchor) return
    lastEmittedAnchor = ''
    restoreAnchor(value)
  },
  { deep: true },
)

watch(
  () => [
    props.title,
    props.fontSize,
    props.fontFamily,
    props.lineHeight,
    props.paragraphSpacing,
    props.indent,
    props.letterSpacing,
    props.bold,
    props.titleMode,
    props.titleSize,
    props.align,
    props.compressPunctuation,
    props.kinsoku,
    props.dualColumn,
    props.padding,
  ],
  () => {
    if (!result.value) {
      scheduleLayout('page', 0, true)
      return
    }
    scheduleAnchorLayout()
  },
  { deep: true },
)

onMounted(() => {
  syncTopGuard()
  window.addEventListener('resize', syncTopGuard)
  ensureMeasure()
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = motionQuery.matches
  motionQuery.addEventListener('change', onMotionChange)
  window.addEventListener('pointermove', onWindowPointerMove)
  window.addEventListener('pointerup', onWindowPointerEnd)
  window.addEventListener('pointercancel', onWindowPointerEnd)
  document.addEventListener('selectionchange', onDocumentSelectionChange)
  window.addEventListener('pointerup', queueSelection, true)
  page.value = Math.max(0, Number.isFinite(props.initialPage) ? Math.trunc(props.initialPage) : 0)
  if (wrapperRef.value) {
    observer = new ResizeObserver(handleResize)
    observer.observe(wrapperRef.value)
  }
  if (props.initialAnchor) {
    pendingAnchor = props.initialAnchor
    beginAnchorRestore()
    scheduleLayout('anchor', 0, true)
  } else {
    scheduleLayout('page', 0, true)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
  layoutJob?.cancel()
  layoutJob = null
  layoutToken += 1
  window.clearTimeout(settingsTimer)
  window.clearTimeout(clickSuppressTimer)
  cancelAnimationFrame(scrollFrame)
  scrollFrame = 0
  window.removeEventListener('pointermove', onWindowPointerMove)
  window.removeEventListener('pointerup', onWindowPointerEnd)
  window.removeEventListener('pointercancel', onWindowPointerEnd)
  document.removeEventListener('selectionchange', onDocumentSelectionChange)
  window.removeEventListener('pointerup', queueSelection, true)
  if (selectionFrame) window.cancelAnimationFrame(selectionFrame)
  selectionFrame = 0
  motionQuery?.removeEventListener('change', onMotionChange)
  motionQuery = null
})

defineExpose({
  next,
  prev,
  nudge,
  gotoAnchor,
  total,
  page,
  goto,
  findPageFor,
  findRangeFor,
  pageForOffset,
  currentPageRange,
  currentPageLines,
  currentAnchor: () => visibleAnchor(),
  isAnimating: () => false,
  atBottom,
})
</script>

<template>
  <div ref="wrapperRef" class="mo-scroll-host" :style="hostStyle" @pointerdown="onPointerDown" @click="onClick" @contextmenu.prevent>
    <div ref="scrollerRef" class="mo-scroll-scroller" @scroll.passive="onScroll">
      <div
        ref="contentRef"
        class="mo-scroll-content"
        :class="{ 'paragraph-mode': props.paragraphMode }"
        :data-paragraph-mode="props.paragraphMode ? 'on' : 'off'"
        :style="contentStyle"
      >
        <div
          v-if="props.canPrepend"
          class="mo-scroll-more mo-scroll-more-top"
          :class="{ 'is-failed': props.prependState === 'failed', 'is-loading': props.prependState === 'loading' }"
          :role="props.prependState === 'failed' ? 'button' : 'status'"
          :tabindex="props.prependState === 'failed' ? 0 : undefined"
          @click.stop="onPrependRowClick"
          @keydown.enter.prevent="onPrependRowClick"
          @keydown.space.prevent="onPrependRowClick"
        >{{ prependRowText }}</div>
        <div
          v-for="(chapter, chapterIndex) in chapterViews"
          :key="chapter.index"
          class="mo-scroll-chapter"
          :class="{ 'is-first': chapterIndex === 0 }"
          :data-scroll-chapter="chapter.index"
        >
          <template v-if="chapter.titleVisible">
            <p v-if="chapterEyebrow(chapter)" class="mo-scroll-eyebrow" :style="{ fontFamily: fontStack }">{{ chapterEyebrow(chapter) }}</p>
            <h2 class="mo-scroll-title" :style="{ fontFamily: titleStack }">{{ chapter.title }}</h2>
          </template>
          <template v-for="paragraph in chapter.visible" :key="paragraph.index">
            <p
              v-if="paragraph.text"
              class="mo-scroll-paragraph"
              :data-scroll-paragraph="paragraph.index"
              :data-start="paragraph.start"
              :data-length="paragraph.end - paragraph.start"
            >
              <span v-for="(segment, segmentIndex) in paragraph.segments" :key="segmentIndex" :style="segmentStyle(segment)">
                <template v-if="showPinyin">
                  <ruby v-for="(char, charIndex) in charsOf(segment.text)" :key="charIndex" class="mo-pinyin">{{ char }}<rt>{{ pinyinOf(char) }}</rt></ruby>
                </template>
                <template v-else>{{ segment.text }}</template>
              </span>
            </p>
            <div
              v-else
              class="mo-scroll-blank"
              :data-scroll-paragraph="paragraph.index"
              :data-start="paragraph.start"
              :data-length="paragraph.end - paragraph.start"
            ></div>
          </template>
        </div>
        <div
          v-if="props.canAppend"
          class="mo-scroll-more"
          :class="{ 'is-failed': props.appendState === 'failed', 'is-loading': props.appendState === 'loading' }"
          :role="props.appendState === 'failed' ? 'button' : 'status'"
          :tabindex="props.appendState === 'failed' ? 0 : undefined"
          @click.stop="onAppendRowClick"
          @keydown.enter.prevent="onAppendRowClick"
          @keydown.space.prevent="onAppendRowClick"
        >{{ appendRowText }}</div>
      </div>
    </div>
    <div class="mo-scroll-header" :style="headerStyle">
      <span
        v-for="(text, index) in headerTexts"
        :key="`h${index}`"
        class="mo-scroll-tip"
        :class="`mo-tip-slot-${headerTexts.length === 1 ? 1 : index}`"
      >{{ text }}</span>
    </div>
    <div v-if="props.showHeaderLine" class="mo-scroll-rule"></div>
    <div class="mo-scroll-footer" :style="footerStyle">
      <span
        v-for="(text, index) in footerTexts"
        :key="`f${index}`"
        class="mo-scroll-tip mo-scroll-footer-text"
        :class="`mo-tip-slot-${footerTexts.length === 1 ? 2 : index}`"
      >{{ text }}</span>
      <span
        v-if="props.progressMode !== 'hidden'"
        class="mo-scroll-progress"
        :title="props.chapters.length ? `本章 ${Math.round(props.chapterPercent)}%` : undefined"
      >
        <span class="mo-scroll-progress-fill" :style="progressFillStyle"></span>
      </span>
      <span v-if="props.progressMode !== 'hidden'" class="mo-scroll-pct" data-testid="scroll-percent">{{ Math.round(props.chapterPercent) }}%</span>
    </div>
  </div>
</template>

<style scoped>
.mo-scroll-host {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.mo-scroll-scroller {
  position: absolute;
  inset: 0;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
  overscroll-behavior: contain;
  /* 向上补挂自己补偿 scrollTop；浏览器滚动锚定再补一次会跳（#189）。 */
  overflow-anchor: none;
  scrollbar-width: none;
  -ms-overflow-style: none;
  /* 长按由系统起选区；划线与笔记按段落字符区间落库（#212）。 */
  -webkit-user-select: text;
  user-select: text;
}
.mo-scroll-scroller::-webkit-scrollbar {
  width: 0;
  height: 0;
}
.mo-scroll-content {
  position: relative;
  box-sizing: border-box;
  min-height: 100%;
  /* 规格：42 字单栏（#186）。按字号与字距换算版心宽度，窄屏自然满宽、宽屏水平居中。 */
  width: 100%;
  max-width: calc(
    var(--mo-measure, 42em) + var(--mo-pad-left, 0px) + var(--mo-pad-right, 0px) + var(--mo-rail-safe, 0px)
  );
  margin-inline: auto;
  /* 电脑右侧工具条占位（#183）：正文右边多留一段，末行不会被竖条压住。 */
  padding-right: calc(var(--mo-pad-right, 0px) + var(--mo-rail-safe, 0px));
}
.mo-scroll-eyebrow {
  margin: 0 0 10px;
  font-size: 11px;
  line-height: 1.4;
  letter-spacing: 0.18em;
  /* 字距会让最后一个字偏左，补同量缩进视觉才居中。 */
  text-align: center;
  color: var(--mo-muted);
  text-indent: 0.18em;
}
.mo-scroll-title {
  margin: 0 0 1.2em;
  font-family: var(--mo-font-family);
  font-size: var(--mo-title-size);
  font-weight: var(--mo-font-weight);
  line-height: var(--mo-title-line-height);
  letter-spacing: var(--mo-letter-spacing);
  /* 章滚动窗的章界标题统一居中；显隐仍按「标题位置」设置。 */
  text-align: center;
  text-indent: 0;
  letter-spacing: calc(var(--mo-letter-spacing) + 0.12em);
  /* 字距补回缩进，标题才真的居中。 */
  text-indent: 0.12em;
}
.mo-scroll-title::after {
  content: "";
  display: block;
  width: 28px;
  height: 1px;
  margin: 14px auto 0;
  background: var(--mo-line);
}
.mo-scroll-chapter + .mo-scroll-chapter {
  /* 章前留白：即使标题隐藏，章界也有呼吸空间。 */
  padding-top: 8vh;
}
.mo-scroll-content.paragraph-mode .mo-scroll-paragraph {
  margin-bottom: calc(var(--mo-para-gap) + 0.25em);
}
.mo-scroll-content.paragraph-mode .mo-scroll-title {
  margin-bottom: calc(var(--mo-para-gap) + 0.5em);
}
.mo-scroll-paragraph {
  margin: 0 0 var(--mo-para-gap);
  font-family: var(--mo-font-family);
  font-size: var(--mo-font-size);
  font-weight: var(--mo-font-weight);
  line-height: var(--mo-line-height);
  letter-spacing: var(--mo-letter-spacing);
  text-align: var(--mo-text-align);
  text-indent: var(--mo-indent);
  text-justify: inter-ideograph;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
}
.mo-scroll-blank {
  height: var(--mo-line-height);
}
.mo-scroll-more {
  padding: 28px 0 8px;
  text-align: center;
  font-family: var(--mo-font-family);
  font-size: calc(var(--mo-font-size) - 4px);
  color: var(--mo-muted);
  opacity: 0.7;
  /* 与设计样张一致：加载/失败提示带虚线下划线。 */
  text-decoration: underline dashed;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
}
.mo-scroll-more.is-failed {
  color: var(--mo-accent, var(--mo-muted));
  opacity: 1;
  cursor: pointer;
}
.mo-scroll-more-top {
  padding: 8px 0 20px;
}
.mo-scroll-header {
  position: absolute;
  top: 0;
  right: var(--mo-pad-right);
  left: var(--mo-pad-left);
  z-index: 2;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding-top: 10px;
  background: var(--mo-bg);
  pointer-events: none;
}
.mo-tip-slot-0 { text-align: left; }
.mo-tip-slot-1 { text-align: center; }
.mo-tip-slot-2 { text-align: right; }
.mo-scroll-header .mo-tip-slot-1 { flex: 1; }
.mo-scroll-tip {
  font-family: var(--mo-font-family);
  font-size: calc(var(--mo-font-size) - 9px);
  line-height: 1;
  color: var(--mo-muted);
}
.mo-scroll-rule {
  position: absolute;
  top: 44px;
  right: var(--mo-pad-right);
  left: var(--mo-pad-left);
  z-index: 2;
  height: 1px;
  background: var(--mo-line);
  pointer-events: none;
}
.mo-scroll-footer {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 2;
  background: var(--mo-bg);
  pointer-events: none;
}
.mo-scroll-footer-text {
  position: absolute;
  right: var(--mo-pad-right);
  bottom: calc(var(--mo-pad-bottom) + 16px);
  left: var(--mo-pad-left);
  font-size: calc(var(--mo-font-size) - 10px);
}
.mo-scroll-footer-text.mo-tip-slot-0 { left: var(--mo-pad-left); width: 33%; }
.mo-scroll-footer-text.mo-tip-slot-1 { text-align: center; }
.mo-scroll-footer-text.mo-tip-slot-2 { left: auto; width: 33%; }
.mo-scroll-progress {
  position: absolute;
  right: var(--mo-pad-right);
  bottom: calc(var(--mo-pad-bottom) + 12px);
  left: var(--mo-pad-left);
  display: block;
  height: 1px;
  background: var(--mo-line);
}
.mo-scroll-progress-fill {
  display: block;
  height: 1px;
  background: var(--mo-accent);
}
/* 进度线右端带一个百分比，扫一眼就知道读到本章哪儿了。 */
.mo-scroll-pct {
  position: absolute;
  right: var(--mo-pad-right);
  bottom: calc(var(--mo-pad-bottom) + 15px);
  font-size: calc(var(--mo-font-size) - 13px);
  line-height: 1;
  color: var(--mo-muted);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
</style>
