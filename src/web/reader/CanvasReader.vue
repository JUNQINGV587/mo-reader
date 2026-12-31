<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { BUILTIN_THEMES, isDarkColor, type ThemeColors } from '../../core/reader/theme'
import { withAlpha } from '../../core/reader/reader-details'
import { DEFAULT_TAP_ZONES } from '../../core/reader/reader-config'
import type { ReaderPageAnimation } from '../../core/reader/settings'
import type { ParagraphAnchor, ScrollChapter, ScrollMetrics, ScrollWindowNotice } from '../../core/reader/scroll-session'
import ScrollReader from './ScrollReader.vue'

interface ReaderAnnotation {
  paragraphIndex: number
  start: number
  end: number
  kind: 'note' | 'underline'
}

interface SelectionRange {
  text: string
  chapterIndex: number
  line: string
  rect: { x: number; y: number; width: number; height: number }
  ranges: Array<{ paragraphIndex: number; start: number; end: number }>
}

type Theme = 'light' | 'sepia' | 'dark'
type TextAlign = 'left' | 'justify'

/**
 * 文字阅读宿主（#184）：分页 canvas 路径已删除，统一交给 ScrollReader。
 * 这里只保留宿主职责：主题/字体栈计算、键盘翻屏、事件与 API 转发。
 */
const props = withDefaults(
  defineProps<{
    text: string
    title?: string
    bookName?: string
    fontSize?: number
    fontFamily?: string
    lineHeight?: number
    paragraphSpacing?: number
    indent?: number
    padding?: { left: number; top: number; right: number; bottom: number }
    initialPage?: number
    /** 滚动模式的段落锚点；有它时恢复位置优先于 initialPage。 */
    initialAnchor?: ParagraphAnchor | null
    theme?: Theme
    themeColors?: ThemeColors | null
    /** 旧设置仍可能是翻页形态；文字阅读一律按滚动渲染。 */
    animation?: ReaderPageAnimation
    headerSlots?: number[]
    footerSlots?: number[]
    headerMode?: number
    footerMode?: number
    /** 标题字体；空则跟随正文字体 */
    titleFontFamily?: string
    showHeaderLine?: boolean
    showFooterLine?: boolean
    tapZones?: number[]
    bookPercent?: number
    /** 本章内百分比，只做提示；滑杆/进度文案用 bookPercent。 */
    chapterPercent?: number
    batteryPercent?: number | null
    /** 朗读/搜索高亮：原文绝对字符范围（#127 起不再用子串匹配） */
    highlight?: { start: number; end: number } | null
    underlines?: string[]
    underlineStyle?: import('../../core/reader/reader-details.js').UnderlineStyleId
    underlineWidth?: number
    underlineOffset?: number
    annotations?: readonly ReaderAnnotation[]
    accent?: string
    showPinyin?: boolean
    pinyinMap?: Record<string, string>
    textShadow?: boolean
    progressMode?: import('../../core/reader/reader-details.js').ProgressMode
    translucentBg?: boolean
    /** 字距（px），加在相邻两个字之间 */
    letterSpacing?: number
    bold?: boolean
    /** 0 左对齐、1 居中、2 隐藏、3 右对齐 */
    titleMode?: number
    /** 标题字号增量（px）：标题字号 = fontSize + titleSize */
    titleSize?: number
    align?: TextAlign
    compressPunctuation?: boolean
    kinsoku?: boolean
    dualColumn?: boolean
    inkMode?: boolean
    /** 设置/目录等面板打开时由宿主关掉键盘翻屏，避免按键穿透 */
    keysEnabled?: boolean
    /** 章滚动窗：已装的章；空时由 ScrollReader 只渲染当前章。 */
    chapters?: ScrollChapter[]
    /** 宿主正在读的章序号；高亮/下划线归属它。 */
    currentChapter?: number | null
    /** 章滚动窗追加状态。 */
    appendState?: 'idle' | 'loading' | 'failed'
    /** 还能否向后追加。 */
    canAppend?: boolean
    /** 还能否向上回补。 */
    canPrepend?: boolean
    /** 向上回补请求状态。 */
    prependState?: 'idle' | 'loading' | 'failed'
    /** 距底部几屏触发追加。 */
    requestScreens?: number
    /** 宿主插入/裁剪窗口后的变化通知。 */
    windowNotice?: ScrollWindowNotice | null
  }>(),
  {
    title: '',
    bookName: '',
    fontSize: 22,
    fontFamily: '',
    lineHeight: 1.9,
    paragraphSpacing: 6,
    indent: 2,
    padding: () => ({ left: 22, top: 5, right: 22, bottom: 4 }),
    initialPage: 0,
    theme: 'light',
    themeColors: null,
    animation: 'scroll',
    headerSlots: () => [1, 0, 0],
    footerSlots: () => [0, 0, 0],
    headerMode: 1,
    footerMode: 0,
    titleFontFamily: '',
    showHeaderLine: true,
    showFooterLine: true,
    tapZones: () => DEFAULT_TAP_ZONES,
    bookPercent: 0,
    chapterPercent: 0,
    batteryPercent: null,
    highlight: null,
    underlines: () => [],
    underlineStyle: 'solid',
    underlineWidth: 2,
    underlineOffset: 3,
    accent: '',
    showPinyin: false,
    pinyinMap: () => ({}),
    textShadow: false,
    progressMode: 'footer',
    translucentBg: false,
    letterSpacing: 0,
    bold: false,
    titleMode: 0,
    titleSize: 0,
    align: 'left',
    compressPunctuation: false,
    kinsoku: false,
    dualColumn: false,
    inkMode: false,
    keysEnabled: true,
    chapters: () => [],
    currentChapter: null,
    appendState: 'idle',
    canAppend: false,
    canPrepend: false,
    prependState: 'idle',
    requestScreens: 2,
    windowNotice: null,
  },
)

/** 长按选中的结果：正文文本 + 视口坐标，供查词面板使用。 */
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
  /** 滚动模式章界：宿主取下一章追加进窗口。 */
  appendRequest: [metrics: ScrollMetrics]
  /** 滚动模式加载失败后重试。 */
  appendRetry: []
  /** 滚动模式已滑到距顶两屏：宿主取上一章插进窗口。 */
  prependRequest: [metrics: ScrollMetrics]
  /** 向上回补失败后重试。 */
  prependRetry: []
  /** 滚动模式视口顶部段落变化，宿主防抖落盘。 */
  anchor: [anchor: ParagraphAnchor]
  /** 滚动模式发生非程序性滚动：自动滚动据此重置计时。 */
  scrollActivity: []
  /** 原生拖选得到的段落区间（转发给宿主做划线/笔记）。 */
  selection: [payload: SelectionRange | null]
}>()

interface ScrollReaderApi {
  next(fromAutoScroll?: boolean): void
  prev(fromAutoScroll?: boolean): void
  nudge(direction: 1 | -1): void
  gotoAnchor(anchor: ParagraphAnchor | null | undefined): void
  total: number
  goto(target: number): void
  findPageFor(text: string): number
  findRangeFor(text: string): { start: number; end: number } | null
  pageForOffset(offset: number): number
  currentPageRange(): { start: number; end: number } | null
  currentPageLines(): string[]
  currentAnchor(): ParagraphAnchor | null
  isAnimating(): boolean
  atBottom(): boolean
}

const scrollRef = ref<ScrollReaderApi | null>(null)

const palette = computed<ThemeColors>(() => {
  if (props.inkMode) {
    return { bg: '#ffffff', text: '#000000', muted: '#3f3f3f', line: 'rgba(0,0,0,0.45)' }
  }
  if (props.themeColors) return props.themeColors
  return BUILTIN_THEMES[props.theme]
})

const darkTheme = computed(() =>
  props.inkMode ? false : props.themeColors ? isDarkColor(props.themeColors.bg) : props.theme === 'dark',
)

const background = computed(() =>
  props.translucentBg ? withAlpha(palette.value.bg, 0.8) : palette.value.bg,
)

/**
 * 键盘滚动：空格/PageDown 下滚一屏、PageUp 上滚一屏、方向键上下各约 1/10 屏。
 * 设置/目录等面板打开时宿主会关掉，避免按键穿透。
 */
function onKey(event: KeyboardEvent): void {
  if (!props.keysEnabled || event.defaultPrevented || event.isComposing) return
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const active = document.activeElement as HTMLElement | null
  if (
    active &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' ||
      active.tagName === 'BUTTON' ||
      active.tagName === 'A' ||
      active.isContentEditable)
  ) {
    return
  }
  if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
    event.preventDefault()
    scrollRef.value?.next()
  } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
    event.preventDefault()
    scrollRef.value?.prev()
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    scrollRef.value?.nudge(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    scrollRef.value?.nudge(-1)
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

defineExpose({
  next: (fromAutoScroll = false) => scrollRef.value?.next(fromAutoScroll),
  prev: (fromAutoScroll = false) => scrollRef.value?.prev(fromAutoScroll),
  nudge: (direction: 1 | -1) => scrollRef.value?.nudge(direction),
  gotoAnchor: (anchor: ParagraphAnchor) => scrollRef.value?.gotoAnchor(anchor),
  get total() {
    return scrollRef.value?.total ?? 1
  },
  goto: (target: number) => scrollRef.value?.goto(target),
  findPageFor: (text: string) => scrollRef.value?.findPageFor(text) ?? 0,
  findRangeFor: (text: string) => scrollRef.value?.findRangeFor(text) ?? null,
  pageForOffset: (offset: number) => scrollRef.value?.pageForOffset(offset) ?? 0,
  currentPageRange: () => scrollRef.value?.currentPageRange() ?? null,
  currentPageLines: () => scrollRef.value?.currentPageLines() ?? [],
  currentAnchor: () => scrollRef.value?.currentAnchor() ?? null,
  isAnimating: () => scrollRef.value?.isAnimating() ?? false,
  atBottom: () => scrollRef.value?.atBottom() ?? false,
})
</script>

<template>
  <div class="mo-canvas-host" data-testid="canvas-reader" :style="{ background }">
    <ScrollReader
      ref="scrollRef"
      :text="text"
      :title="title"
      :book-name="bookName"
      :font-size="fontSize"
      :font-family="fontFamily"
      :line-height="lineHeight"
      :paragraph-spacing="paragraphSpacing"
      :indent="indent"
      :padding="padding"
      :initial-page="initialPage"
      :initial-anchor="initialAnchor"
      :palette="palette"
      :dark-theme="darkTheme"
      :header-slots="headerSlots"
      :footer-slots="footerSlots"
      :title-font-family="titleFontFamily"
      :header-mode="headerMode"
      :footer-mode="footerMode"
      :show-header-line="showHeaderLine"
      :show-footer-line="showFooterLine"
      :underline-style="underlineStyle"
      :underline-width="underlineWidth"
      :underline-offset="underlineOffset"
      :accent="accent"
      :show-pinyin="showPinyin"
      :pinyin-map="pinyinMap"
      :text-shadow="textShadow"
      :progress-mode="progressMode"
      :tap-zones="tapZones"
      :book-percent="bookPercent"
      :chapter-percent="chapterPercent"
      :battery-percent="batteryPercent"
      :highlight="highlight"
      :underlines="underlines"
      :annotations="annotations"
      :letter-spacing="letterSpacing"
      :bold="bold"
      :title-mode="titleMode"
      :title-size="titleSize"
      :align="align"
      :compress-punctuation="compressPunctuation"
      :kinsoku="kinsoku"
      :dual-column="dualColumn"
      :ink-mode="inkMode"
      :paragraph-mode="animation === 'paragraph'"
      :translucent-bg="translucentBg"
      :chapters="chapters"
      :current-chapter="currentChapter"
      :append-state="appendState"
      :can-append="canAppend"
      :can-prepend="canPrepend"
      :prepend-state="prependState"
      :request-screens="requestScreens"
      :window-notice="windowNotice"
      @anchor="emit('anchor', $event)"
      @tap-action="emit('tapAction', $event)"
      @select="emit('select', $event)"
      @selection="emit('selection', $event)"
      @append-request="emit('appendRequest', $event)"
      @append-retry="emit('appendRetry')"
      @prepend-request="emit('prependRequest', $event)"
      @prepend-retry="emit('prependRetry')"
      @scroll-activity="emit('scrollActivity')"
    />
  </div>
</template>

<style>
.mo-canvas-host {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
</style>
