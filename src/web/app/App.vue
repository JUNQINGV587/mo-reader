<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import CanvasReader from '../reader/CanvasReader.vue'
import ComicReader from '../reader/ComicReader.vue'
import PdfReader from '../reader/PdfReader.vue'
import AudioReader from '../reader/AudioReader.vue'
import VideoReader from '../reader/VideoReader.vue'
import StatePanel from './StatePanel.vue'
import { simulatedChapterCount, simulatedProgress } from '../../core/reader/simulate'
import { testReplaceRules } from '../../core/reader/replace-rules'
import {
  bookProgressOf,
  createScrollSession,
  resolveLegacyOpenAnchor,
  type ParagraphAnchor,
  type ScrollChapter,
  type ScrollMetrics,
  type ScrollSession,
  type ScrollWindowNotice,
} from '../../core/reader/scroll-session'
import { normalizeScrollText } from '../../core/reader/scroll-text'
import { isScrollReading } from '../../core/reader/swipe-gesture'
import {
  filterRssArticles,
  normalizeRssGroup,
  rssGroups,
  type RssArticleFilter,
  type RssArticleSort,
} from '../../core/rss/library'
import {
  buildSpeechPlan,
  classifySpeechError,
  segmentIndexForOffset,
  speechErrorNotice,
  SpeechCursor,
  SpeechStopTimer,
  SPEECH_NO_VOICE_MESSAGE,
  SPEECH_NOT_ALLOWED_NOTICE,
  SPEECH_UNSUPPORTED_MESSAGE,
  type SpeechPlan,
  type SpeechStopMode,
} from '../../core/reader/speech'
import {
  TTS_CHUNK_CHARS,
  TTS_ENGINES,
  TTS_ENGINE_LABELS,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  TTS_RATE_STEP,
  TTS_TEXT_MAX,
  normalizeTtsRate,
  splitTtsText,
  resolveTtsEngine,
  ttsHttpRulePresets,
  ttsRuleProblem,
  type TtsHttpRule,
} from '../../core/reader/tts'
import { chapterForPdfPage, pdfPageOfChapterTitle } from '../../core/pdf-pages'
import {
  DEFAULT_MENU_ITEMS,
  DEFAULT_TAP_ZONES,
  MENU_ITEMS,
  TOP_MENU_ITEMS,
  READER_PRESETS,
  presetPalette,
  TIP_MODES,
  isHiddenTapAction,
  sanitizeTapZones,
} from '../../core/reader/reader-config'
import {
  chapterStartAnchor,
  clampBookPercent,
  formatBookPercent,
  fullscreenToggleState,
  isNightTheme,
  nextNightTheme,
  readerBarTitle,
  usesReaderBarChrome,
  usesReaderRailChrome,
} from '../../core/reader/reader-bar'
import {
  morePanelEntries,
  type ReaderMoreAction,
} from '../../core/reader/reader-more'
import {
  BUILTIN_THEMES,
  BUILTIN_THEME_NAMES,
  createCustomTheme,
  exportFullThemes,
  exportLegadoThemes,
  isBuiltinThemeName,
  parseThemeImport,
  resolveThemeColors,
  toHexColor,
  type CustomTheme,
  type ThemeColors,
} from '../../core/reader/theme'
import { exportFullShelf, exportLegadoShelf } from '../../core/reader/shelf-transfer'
import { shelfLoadErrorMessage, shelfShowsEmpty } from '../../core/reader/shelf-load'
import { readableNetworkError } from '../../core/net-error'
import { IMPORT_UPLOAD_CHUNK_BYTES } from '../../core/reader/backup-constants'
import { isBuiltinTxtTocLine } from '../../core/import/txt-detect'
import { previewTxtTocRules, TXT_TOC_RULE_MAX, type TxtTocRule } from '../../core/import/txt-rules'
import {
  defaultReaderSettings,
  diffReaderSettings,
  mergeReaderSettings,
  presetSettingsPatch,
  type ReaderFontMode,
  type ReaderPageAnimation,
  type ReaderSettings,
  type SettingsGroupKey,
  type ShelfSkin,
} from '../../core/reader/settings'
import { dualColumnAvailability } from '../../core/reader/paginate'
import { TOC_PAGE_SIZE, parseChapterJump, tocDisplayIndex, tocPageForIndex } from '../../core/reader/toc-page'
import { AutoScrollController, type AutoScrollPauseReason } from '../../core/reader/auto-scroll'
import {
  ReadingTimer,
  formatReadingDuration,
  localDateKey,
  shouldCountReading,
  type ReadingFlushPayload,
  type ReadingStats,
} from '../../core/reader/stats'
import { KeepAwake } from '../../core/reader/wake-lock'
import { enabledDictRules, lookupAll, type DictLookupOutcome } from '../../core/dict/lookup-all'
import { swapDictOrder } from '../../core/dict/order'
import jsQR from 'jsqr'
import { filterSources, hasExplore, needsLogin, sourceHost } from '../../core/source/filter'
import { sortSources } from '../../core/source/sort'
import { isHanChar } from '../../core/reader/chinese'
import {
  CHINESE_MODES,
  PROGRESS_MODES,
  UNDERLINE_STYLES,
  brightnessOverlay,
  lowContrastWarning,
} from '../../core/reader/reader-details'
import { parseQrSource, parseSourceJs } from '../../core/source/source-import'
import { groupExploreBySourceGroup } from '../../core/source/group'
import { dedupeSearchResults } from '../../core/source/search-results'

const props = defineProps<{ remote?: any; layout?: any }>()

type View = 'home' | 'shelf' | 'sources' | 'search' | 'explore' | 'detail' | 'reader' | 'storage' | 'profile' | 'rss'
type Theme = 'light' | 'sepia' | 'dark'
type DictResult = DictLookupOutcome

/**
 * 首屏快照：插件每次打开都要等一遍 Remote，先把上次的书架/统计画出来，
 * 真实数据回来再覆盖。只缓存首页用得到的字段，封面不缓存 data:/blob:。
 */
const HOME_SNAPSHOT_KEY = 'mo-reader-home-snapshot-v1'
type HomeSnapshot = {
  v: 1
  savedAt: number
  version: string
  books: any[]
  count: number
  sources: number
  notes: number
  rss: number
  stats: unknown
}

function readHomeSnapshot(): HomeSnapshot | null {
  try {
    const raw = localStorage.getItem(HOME_SNAPSHOT_KEY)
    if (!raw) return null
    const value = JSON.parse(raw)
    if (value?.v !== 1 || !Array.isArray(value.books)) return null
    return value as HomeSnapshot
  } catch {
    return null
  }
}

/**
 * 最近一本书的目录缓存：目录动辄上千章，首次打开要抓几秒；
 * 缓存下来后，再从首页点「继续」就能直接落到上次章节。
 */
const TOC_CACHE_KEY = 'mo-reader-toc-cache-v1'
type TocCache = { v: 1; bookId: string; bookUrl: string; at: number; chapters: any[] }

function readTocCache(book: any): any[] {
  try {
    if (!book?.id) return []
    const raw = localStorage.getItem(TOC_CACHE_KEY)
    if (!raw) return []
    const value = JSON.parse(raw) as TocCache
    if (value?.v !== 1 || value.bookId !== book.id || value.bookUrl !== book.bookUrl) return []
    if (!Array.isArray(value.chapters) || !value.chapters.length) return []
    if (Date.now() - Number(value.at) > 7 * 24 * 3600_000) return []
    return value.chapters
  } catch {
    return []
  }
}

function saveTocCache(book: any, chapters: any[]) {
  try {
    if (!book?.id || !chapters.length) return
    const value: TocCache = { v: 1, bookId: book.id, bookUrl: book.bookUrl, at: Date.now(), chapters }
    localStorage.setItem(TOC_CACHE_KEY, JSON.stringify(value))
  } catch {
    // 目录太大或存储已满时放弃缓存，不影响正常阅读。
  }
}

function slimBook(book: any): any {
  const progress = book?.progress
  const cover = typeof book?.coverUrl === 'string' && !/^(data|blob):/i.test(book.coverUrl)
    ? book.coverUrl
    : ''
  return {
    id: book?.id,
    name: book?.name,
    author: book?.author,
    coverUrl: cover,
    bookUrl: book?.bookUrl,
    tocUrl: book?.tocUrl,
    origin: book?.origin,
    originName: book?.originName,
    sourceId: book?.sourceId,
    totalChapterNum: book?.totalChapterNum,
    latestChapterTitle: book?.latestChapterTitle,
    kind: book?.kind,
    updatedAt: book?.updatedAt,
    lastReadAt: book?.lastReadAt,
    pinned: Boolean(book?.pinned),
    group: book?.group,
    localMissing: Boolean(book?.localMissing),
    metadataOnly: Boolean(book?.metadataOnly),
    progress: progress
      ? {
          chapterIndex: progress.chapterIndex,
          chapterTitle: progress.chapterTitle,
          readMs: progress.readMs,
        }
      : null,
  }
}

const initialHomeSnapshot = readHomeSnapshot()
const homeReady = ref(false)
const notesReady = ref(false)
const rssReady = ref(false)

/** 旧数据里存的是原始 HTML 简介，展示前转成纯文本。 */
function plainText(input?: string | null): string {
  if (!input) return ''
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lrm;|&rlm;/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const view = ref<View>('shelf')
// 详情页沿用进入前的导航高亮（从书架进就亮书架，从搜索进就亮搜索）
const navHome = ref<View>('shelf')
watch(view, (next) => {
  if (next !== 'detail' && next !== 'reader') navHome.value = next
})
const PAGE_TITLES: Record<View, string> = {
  home: '首页',
  shelf: '书库',
  search: '搜索',
  explore: '发现',
  sources: '书源',
  rss: '订阅',
  profile: '我的',
  storage: '存储',
  detail: '详情',
  reader: '阅读',
}
const pageTitle = computed(() => PAGE_TITLES[view.value] ?? '墨读')
const brandLabel = computed(() => pageTitle.value)
/** 详情页左上角按钮回到来源视图(搜索结果/发现/书库…),而不是固定回书库。 */
const detailBackView = ref<View>('shelf')
const brandAriaLabel = computed(() => {
  if (view.value !== 'detail') return '回到书库'
  const name = PAGE_TITLES[detailBackView.value] ?? '书库'
  return `返回${name}`
})
function onBrandClick() {
  if (view.value === 'detail') navTo(detailBackView.value)
  else navTo('shelf')
}
const greeting = computed(() => {
  const hour = new Date().getHours()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
})
const readPrompt = computed(() => {
  const hour = new Date().getHours()
  if (hour >= 18 || hour < 2) return '今晚读点什么'
  return '今天读点什么'
})
const todayLabel = computed(() => {
  const now = new Date()
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${week}`
})
function navOn(key: string) {
  const current = view.value === 'detail' ? navHome.value : view.value
  return current === key
}
function navTo(next: View) {
  openSeq += 1
  filesOpen.value = false
  view.value = next
}
const version = ref(initialHomeSnapshot?.version ?? '')
const dataDir = ref('')
const status = ref('')
/** 最近一次错误状态；非空时顶栏改用 alert 播报，普通状态仍走 polite。 */
const statusAlert = ref('')
const busy = ref(false)
/** 打开详情/阅读器是异步的；用序号取消上一次导航，避免慢请求把 view 从新页面拉回详情。 */
let openSeq = 0
/** 「继续」正在后台准备并直达阅读时的书 id，用于按钮显示「打开中…」并防重复点击。 */
const continueOpeningId = ref<string | null>(null)
/** 进入阅读页前所在的视图：阅读页返回按来源回去（从书库继续→书库，从详情→详情）。 */
const readerBackView = ref<View>('detail')
const readerBackLabel = computed(() => `返回${PAGE_TITLES[readerBackView.value] ?? '详情'}`)

function setErrorStatus(text: string) {
  const message = String(text ?? '').trim()
  if (!message) return
  status.value = message
  statusAlert.value = message
  void call('logAppError', { message, source: 'reader' }).catch(() => {})
}

let statusClearTimer: ReturnType<typeof setTimeout> | null = null
watch(status, (value) => {
  // 成功/普通状态覆盖了错误文案时，同步退回 polite；setErrorStatus 同时写两者，不会误清。
  if (value !== statusAlert.value) statusAlert.value = ''
  if (statusClearTimer) clearTimeout(statusClearTimer)
  if (value && value !== statusAlert.value) {
    statusClearTimer = setTimeout(() => {
      if (status.value === value) status.value = ''
    }, 6000)
  }
})
const cacheBusy = ref(false)
const exportBusy = ref(false)

type PendingConfirm = {
  kind: 'source' | 'books' | 'bookmark' | 'note'
  title: string
  message: string
  confirmText: string
  source?: any
  bookIds?: string[]
  bookmark?: any
  note?: any
}
const pendingConfirm = ref<PendingConfirm | null>(null)
const confirmBusy = ref(false)
const confirmError = ref('')
const confirmCancelButton = ref<HTMLButtonElement | null>(null)
let confirmReturnFocus: HTMLElement | null = null

const sources = ref<any[]>([])
const homeSourcesCount = computed(() =>
  homeReady.value ? sources.value.length : Math.max(sources.value.length, initialHomeSnapshot?.sources ?? 0),
)
const importText = ref('')
const rssSources = ref<any[]>([])
const rssImportInput = ref<HTMLTextAreaElement | null>(null)
const rssImportText = ref('')
const rssImportOpen = ref(false)
const rssMessage = ref('')
const rssBusy = ref(false)
const rssActive = ref<any>(null)
const rssFeed = ref<any>(null)
const rssArticles = ref<any[]>([])
const article = ref<any>(null)
const rssGroup = ref('')
const rssFilter = ref<RssArticleFilter>('all')
const rssSort = ref<RssArticleSort>('newest')
const rssQuery = ref('')
const rssSourceSort = ref<'updated' | 'name' | 'unread'>('updated')
const rssEdit = ref<any>(null)
const rssEditError = ref('')
const rssGroupPanel = ref(false)
const rssGroupDraft = ref<Record<string, string>>({})
const rssArticleLoading = ref(false)
const rssArticleError = ref('')
const rssGroupNames = computed(() => rssGroups(rssSources.value))
const rssVisibleSources = computed(() => {
  const query = rssQuery.value.trim().toLowerCase()
  const list = rssSources.value.filter((source) => {
    const group = normalizeRssGroup(source.sourceGroup)
    if (rssGroup.value === '未分组' ? group !== '' : rssGroup.value && group !== rssGroup.value) return false
    if (!query) return true
    return `${source.sourceName} ${group} ${source.sourceUrl}`.toLowerCase().includes(query)
  })
  return list.sort((a, b) => {
    if (rssSourceSort.value === 'name') return String(a.sourceName).localeCompare(String(b.sourceName), 'zh')
    if (rssSourceSort.value === 'unread') return rssSourceUnread(b) - rssSourceUnread(a)
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
  })
})
const rssVisibleArticles = computed(() =>
  filterRssArticles(rssArticles.value, {
    filter: rssFilter.value,
    sort: rssSort.value,
    query: rssQuery.value,
  }),
)
const rssUnreadCount = computed(() =>
  rssActive.value
    ? rssArticles.value.filter((item) => !item.read).length
    : rssSources.value.reduce((total, source) => total + rssSourceUnread(source), 0),
)
const homeRssUnread = computed(() =>
  rssReady.value ? rssUnreadCount.value : Math.max(rssUnreadCount.value, initialHomeSnapshot?.rss ?? 0),
)
const importMessage = ref('')
const sourceFilter = ref('')
const sourceGroup = ref('')
const sourceDomain = ref('')
const sourceSort = ref<'name' | 'url' | 'updated' | 'enabled' | 'group' | 'type' | 'explore'>('name')
const sourceGroupEntities = ref<any[]>([])
const sourceGroupDrafts = ref<Record<string, string>>({})
const newSourceGroupName = ref('')
const sourceGroupNotice = ref('')
const sourceJsText = ref('')
const sourceJsMessage = ref('')
const qrOpen = ref(false)
const qrStatus = ref('')
const qrVideo = ref<HTMLVideoElement | null>(null)
const qrCanvas = ref<HTMLCanvasElement | null>(null)
const qrImageInput = ref<HTMLInputElement | null>(null)
let qrStream: MediaStream | null = null
let qrTimer: ReturnType<typeof setInterval> | null = null
// 每页 20 个:书源行在窄屏约 180px 高,50 个一页仍要滚近万像素。
const SOURCE_PAGE_SIZE = 20
const sourcePage = ref(1)
const selectedSourceIds = ref<Set<string>>(new Set())
const checkReport = ref<{ total: number; ok: number; problems: Array<{ name: string; message: string }> } | null>(null)
const sourceLogin = ref<'all' | 'required' | 'none'>('all')
const sourceExploreOnly = ref(false)
/** 书源页：书源 / 字典两个分区，导入与分组管理收进弹层。 */
const sourceTab = ref<'sources' | 'dict'>('sources')
const sourceImportOpen = ref(false)
const sourceGroupOpen = ref(false)
const sourceMessage = ref('')
const onlineCheckBusy = ref(false)
const onlineCheckReport = ref<{
  scope: 'selected' | 'page'
  total: number
  ok: number
  results: Array<{ url: string; ok: boolean; status: number | null; elapsedMs: number; error: string }>
} | null>(null)
const sourceTypeNames: Record<number, string> = { 0: '文本', 1: '音频', 2: '图片', 3: '文件', 4: '视频' }

const dictRules = ref<any[]>([])
const dictEditing = ref<any>(null)
const dictImportText = ref('')
const dictMessage = ref('')
const dictQuery = ref('')
const dictTrialBusy = ref(false)
const dictResults = ref<DictResult[]>([])
const dictActiveTab = ref('')
const dictEnabledCount = computed(() => dictRules.value.filter((item) => item.enabled !== false).length)
const dictActiveResult = computed(
  () => dictResults.value.find((item) => item.id === dictActiveTab.value) ?? dictResults.value[0] ?? null,
)

// 阅读页长按选词：独立于「书源 → 字典规则」的试查，互不覆盖。
const dictCardRef = ref<HTMLElement | null>(null)
const dictPanelOpen = ref(false)
const dictPanelText = ref('')
const dictPanelLine = ref('')
const dictPanelFallback = ref(false)
const dictPanelBusy = ref(false)
const dictPanelError = ref('')
const dictPanelCopied = ref('')
const dictPanelResults = ref<DictResult[]>([])
const dictPanelActive = ref('')
const dictPanelActiveResult = computed(
  () => dictPanelResults.value.find((item) => item.id === dictPanelActive.value) ?? dictPanelResults.value[0] ?? null,
)
let dictPanelToken = 0

const shelfBooks = ref<any[]>(initialHomeSnapshot?.books ?? [])
const homeShelfCount = computed(() =>
  homeReady.value ? shelfBooks.value.length : Math.max(shelfBooks.value.length, initialHomeSnapshot?.count ?? 0),
)
/** state/listSources/listBooks 失败时的可读原因；顶栏 status 之外单独给书架区一个错误态。 */
const shelfError = ref('')
const shelfSort = ref<'recent' | 'name' | 'progress'>('recent')
const shelfGroup = ref('')
/** 书库分段：在读 / 未读 / 已读 / 全部。 */
const shelfState = ref<'all' | 'reading' | 'unread' | 'done'>('all')
const shelfGroupInput = ref('')
const shelfQuery = ref('')
const bookGroups = ref<any[]>([])
const groupDrafts = ref<Record<string, string>>({})
const newGroupName = ref('')
const groupNotice = ref('')
const remoteBookListUrl = ref('')
const remoteBookListMessage = ref('')
const remoteBookListErrors = ref<string[]>([])
const bookEditOpen = ref(false)
const bookEditDraft = ref<any>(null)
const bookEditCoverInput = ref<HTMLInputElement | null>(null)
const bookEditNotice = ref('')
const shelfSelecting = ref(false)
const shelfToolsOpen = ref(false)
const selectedBookIds = ref<Set<string>>(new Set())
const localInput = ref<HTMLInputElement | null>(null)
const localFolderInput = ref<HTMLInputElement | null>(null)
const localUrl = ref('')
const localImportMessage = ref('')
const localImportErrors = ref<string[]>([])
const txtRuleDraft = ref<TxtTocRule[]>([])
const txtRuleSample = ref('')
const txtRulePreview = ref<ReturnType<typeof previewTxtTocRules> | null>(null)
const txtRuleNotice = ref('')
const ARCHIVE_NAME_RE = /\.(?:zip|rar|7z)$/i
const shelfInput = ref<HTMLInputElement | null>(null)
const shelfMessage = ref('')
let longPressTimer: ReturnType<typeof setTimeout> | undefined
let longPressFired = false
/** 长按起点(用于滑动时取消):移动超过阈值说明是在滚动而不是长按。 */
let longPressX = 0
let longPressY = 0

const searchKey = ref('')
const searching = ref(false)
/** 当前这次搜索是否已正常结束（用于区分「还没搜」与「搜完 0 本」）。 */
const searchFinished = ref(false)
/** 搜索作业启动/轮询失败时的可读原因；失败时不能显示「没有找到」。 */
const searchFailure = ref('')
/** 当前搜索作业号：由 startSearch 返回，关页重开后从 localStorage 读回来接作业。 */
const searchJobId = ref('')
const searchJob = ref<any>(null)
let searchPollTimer: ReturnType<typeof setInterval> | null = null
const SEARCH_JOB_KEY = 'mo-reader-search-job'
const books = ref<any[]>([])
const searchErrors = ref<any[]>([])
/** 失败源清单是否展开；收起时只显示「N 个书源检索失败」。 */
const searchFailuresOpen = ref(false)
/** 重试范围内已停用/已删除、本次被跳过的书源。 */
const searchSkipped = ref<any[]>([])
/** 重试模式：新作业的书目并入已有结果，而不是覆盖列表。 */
const searchMergeMode = ref(false)
/** 重试开始前已展示的书目；合并时保留，保证已有结果不会丢。 */
const searchMergeBase = ref<any[]>([])
/** 重试开始前的失败清单；取消重试时保住还没轮到的失败源，之后仍可再重试。 */
const searchBaseFailures = ref<any[]>([])
const searchScope = ref('')
const searchExact = ref(false)
const searchHistory = ref<string[]>([])
const SEARCH_HISTORY_KEY = 'mo-reader-search-history'

/** 失败清单里还有 bookSourceUrl 的源才可重试；没有 URL 的条目只展示。 */
const retryableSourceUrls = computed<string[]>(() => {
  const urls: string[] = []
  for (const item of searchErrors.value) {
    const url = String(item?.bookSourceUrl ?? '').trim()
    if (url && !urls.includes(url)) urls.push(url)
  }
  return urls
})
const searchSkippedText = computed(() =>
  searchSkipped.value
    .map((item: any) => String(item?.sourceName || item?.bookSourceUrl || '').trim())
    .filter(Boolean)
    .join('、'),
)
/** 搜完仍是 0 本、且没有失败源：这才是真正的「没有找到」。 */
const searchEmpty = computed(
  () => searchFinished.value && !searching.value && !searchFailure.value && books.value.length === 0 && searchErrors.value.length === 0,
)
/** 搜完仍是 0 本、但有源失败：显示错误态，不能误报「没有找到」。 */
const searchAllFailed = computed(
  () => searchFinished.value && !searching.value && books.value.length === 0 && searchErrors.value.length > 0,
)
/** 页面里已经有 role=alert 的错误面板时，顶栏不再重复播报同一句话。 */
const inlineErrorVisible = computed(() => {
  if (view.value === 'shelf') return Boolean(shelfError.value)
  if (view.value === 'search') return Boolean(searchFailure.value) || searchAllFailed.value
  // 详情目录与阅读页的章节错误面板也会 role=alert，顶栏让位。
  if (view.value === 'detail') {
    return Boolean(searchFailure.value) || searchAllFailed.value || Boolean(chapterError.value) || Boolean(tocError.value)
  }
  if (view.value === 'reader') return Boolean(chapterError.value)
  if (view.value === 'explore') return Boolean(exploreError.value)
  return false
})

const exploreSources = ref<any[]>([])
const exploreGroups = ref<Array<{ source: any; categories: any[]; error: string }>>([])
const exploreSections = computed(() =>
  groupExploreBySourceGroup(exploreGroups.value, (group) => group.source?.bookSourceGroup),
)
const exploreLoading = ref(false)
const exploreActive = ref<any>(null)
const exploreBooks = ref<any[]>([])
const explorePage = ref(0)
const exploreHasMore = ref(false)
const exploreBusy = ref(false)
const exploreError = ref('')
/** 发现页按名称/分类过滤书源，避免几百个源一起铺开。 */
const exploreQuery = ref('')
/** 单个书源展开全部分类（默认只露前 8 个）。 */
const exploreExpanded = ref<Set<string>>(new Set())
const exploreFilteredSections = computed(() => {
  const query = exploreQuery.value.trim().toLowerCase()
  if (!query) return exploreSections.value
  return exploreSections.value
    .map((section) => ({
      ...section,
      items: section.items.filter((group: any) => {
        const name = String(group.source?.bookSourceName || '').toLowerCase()
        if (name.includes(query)) return true
        return (group.categories || []).some((category: any) => String(category.name || '').toLowerCase().includes(query))
      }),
    }))
    .filter((section) => section.items.length > 0)
})
/** 发现页默认只铺前 12 个源,其余点「显示更多」追加,避免几百张卡片一次拉出几万像素。 */
const EXPLORE_SOURCE_PAGE = 12
/** 发现页分组优先顺序：精选、小说、漫画、听书、影视、音乐、游戏，其余类型排后面。 */
const EXPLORE_GROUP_ORDER = [
  '🎉精选',
  '小说',
  '正版小说',
  '小说 书源',
  '正版小说 书源',
  '漫画',
  '正版漫画',
  '漫画 书源',
  '正版漫画 书源',
  '听书',
  '听书 书源',
  '影视',
  '影视 书源',
  '音乐',
  '音乐 书源',
  '游戏',
  '游戏 书源',
  '其他',
  '特殊 书源',
]
function exploreGroupRank(name: string): number {
  const index = EXPLORE_GROUP_ORDER.indexOf(name)
  return index >= 0 ? index : EXPLORE_GROUP_ORDER.length
}
const exploreVisibleCount = ref(EXPLORE_SOURCE_PAGE)
const exploreFilteredTotal = computed(() =>
  exploreFilteredSections.value.reduce((total, section) => total + section.items.length, 0),
)
const exploreDisplayedSections = computed(() => {
  const sections: Array<{ name: string; items: any[]; totalItems: number }> = []
  let budget = exploreVisibleCount.value
  for (const section of exploreFilteredSections.value) {
    if (budget <= 0) break
    const items = section.items.slice(0, budget)
    sections.push({ name: section.name, items, totalItems: section.items.length })
    budget -= items.length
  }
  return sections
})
watch(exploreQuery, () => {
  exploreVisibleCount.value = EXPLORE_SOURCE_PAGE
})
function toggleExploreExpand(url: string) {
  const next = new Set(exploreExpanded.value)
  if (next.has(url)) next.delete(url)
  else next.add(url)
  exploreExpanded.value = next
}
function closeExploreCategory() {
  exploreActive.value = null
  exploreBooks.value = []
  explorePage.value = 0
  exploreHasMore.value = false
  exploreError.value = ''
}

const currentBook = ref<any>(null)
const introOpen = ref(true)
const filesOpen = ref(false)
const introText = computed(() => plainText(currentBook.value?.intro).replace(/^\s*[\p{Extended_Pictographic}\uFE0F]+\s*/u, ''))
const chapters = ref<any[]>([])
const currentChapter = ref<any>(null)
const content = ref('')
const readerKind = ref<'text' | 'images' | 'audio' | 'video' | 'pdf'>('text')
const readerImages = ref<string[]>([])
const readerMedia = ref('')
/** 当前章节是否来自本地离线缓存；播放器据此显示「本地 / 在线」。 */
const readerLocal = ref(false)
/** 本地文件损坏/缺失时回退在线的提示，留在阅读页不解散。 */
const readerMediaNotice = ref('')
/** 本地播放失败后最多手动重下本章一次，避免「删→下→删」循环。 */
let readerMediaRetryUsed = false
const readerMediaRetryAvailable = ref(false)
const readerMediaRetryBusy = ref(false)
const readerMediaRetryChapter = ref<number | null>(null)
let mediaFallbackBusy = false
/** 替换规则按作用域应用到一段文本；标题只跑标题规则，正文只跑正文规则。 */
function applyReaderReplaceRules(text: string, kind: 'title' | 'content'): string {
  if (!effectiveSettings.value.replaceEnabled) return text
  let result = text
  for (const rule of effectiveSettings.value.replaceRules) {
    if (!rule.enabled || !rule.pattern) continue
    const scope = rule.scope ?? 'content'
    if (kind === 'title' ? scope === 'content' : scope === 'title') continue
    try {
      result = rule.regex
        ? result.replace(new RegExp(rule.pattern, 'g'), rule.replacement ?? '')
        : result.split(rule.pattern).join(rule.replacement ?? '')
    } catch {
      // 非法正则跳过
    }
  }
  return result
}
const replacedContent = computed(() => applyReaderReplaceRules(content.value, 'content'))
const readerTitle = ref('')
/** 书名/章节标题替换：只作用于标题，不动正文。 */
const readerDisplayTitle = computed(() => applyReaderReplaceRules(readerTitle.value, 'title'))
const chapterEditOpen = ref(false)
const chapterEditTitle = ref('')
const chapterEditText = ref('')
const chapterEditBusy = ref(false)
const chapterEditError = ref('')
const chapterEditIsLocal = ref(false)
const progress = ref<any>(null)
const localPdfStatus = ref<any>(null)
// PDF 原版阅读：地址、初始页/缩放与加载错误都由阅读页接管。
const pdfOriginalUrl = ref('')
const pdfInitialPage = ref(0)
const pdfInitialZoom = ref(100)
const pdfInitialFitWidth = ref(false)
const pdfError = ref('')
let pdfTimer: ReturnType<typeof setTimeout> | undefined
const isPdfBook = computed(() => Boolean(localPdfStatus.value?.isPdf))
const isPdfReadable = computed(() => Boolean(localPdfStatus.value?.isPdf && localPdfStatus.value?.hasOriginal && localPdfStatus.value?.originalUrl))
const hasPdfProgress = computed(() => progress.value?.pdfPage !== undefined || progress.value?.pdfZoom !== undefined)
const batteryPercent = ref<number | null>(null)

async function loadBattery() {
  const getBattery = (navigator as any).getBattery
  if (typeof getBattery !== 'function') return
  try {
    const battery = await getBattery.call(navigator)
    batteryPercent.value = Math.round(Number(battery.level) * 100)
    battery.addEventListener?.('levelchange', () => {
      batteryPercent.value = Math.round(Number(battery.level) * 100)
    })
  } catch {
    batteryPercent.value = null
  }
}
/** 全局设置与「本书覆盖」合并后的当前生效值；面板里的控件都绑它。 */
const settings = ref<ReaderSettings>(defaultReaderSettings())
type SettingsScope = 'global' | 'book'
/** 作用域是用户选择，记在本机，刷新后仍停在同一层。 */
const SETTINGS_SCOPE_KEY = 'mo-reader-settings-scope'
/** Chrome 的音色列表常异步到达：最多等这么久，仍为空即认定没有中文音色 */
const SPEECH_VOICE_WAIT_MS = 1200
function storedSettingsScope(): SettingsScope {
  try {
    return localStorage.getItem(SETTINGS_SCOPE_KEY) === 'book' ? 'book' : 'global'
  } catch {
    // 隐私模式下 localStorage 可能不可用
    return 'global'
  }
}
function storeSettingsScope(scope: SettingsScope): void {
  try {
    localStorage.setItem(SETTINGS_SCOPE_KEY, scope)
  } catch {
    // 存不了就不存，作用域只在本次会话有效
  }
}
const settingsScope = ref<SettingsScope>(storedSettingsScope())
/** 服务端返回的本书覆盖层：阅读页在全局作用域下也要叠加它。 */
const bookOverrides = ref<Partial<ReaderSettings>>({})
const bookOverridden = ref(false)
/** 视口宽度，随 resize 更新，用于判断双栏是否放得下。 */
const viewportWidth = ref(typeof window === 'undefined' ? 0 : window.innerWidth)
const compactChrome = computed(() => viewportWidth.value > 0 && viewportWidth.value <= 720)
const settingsError = ref('')
/** 最近一次读取/保存后的基准值，用于算出「只提交改过的字段」。 */
const settingsBaseline = ref<ReaderSettings>(defaultReaderSettings())
const settingsSheetRef = ref<HTMLElement | null>(null)
const settingsTrigger = ref<HTMLElement | null>(null)
const canUseBookScope = computed(() => Boolean(currentBook.value?.id))
/**
 * 阅读页真正生效的设置：打开一本书时，始终是服务端合并后的「全局 + 本书覆盖」；
 * 设置面板里的 settings 仍表示当前作用域那一层，用于决定改哪一层。
 */
const effectiveSettings = computed<ReaderSettings>(() => {
  if (!currentBook.value?.id || settingsScope.value === 'book') return settings.value
  return mergeReaderSettings(settings.value, bookOverrides.value)
})
const dualColumnAvailable = computed(() =>
  dualColumnAvailability(viewportWidth.value, settings.value.padding),
)
let settingsPersistTimer: ReturnType<typeof setTimeout> | null = null
let panelFocusTimer: ReturnType<typeof setTimeout> | undefined
const readerRef = ref<any>(null)
const initialPage = ref(0)
/** 滚动阅读的位置锚点：章序号 + 段序号 + 段内字符偏移（#179，存哪读哪）。 */
const readingAnchor = ref<ParagraphAnchor | null>(null)
/** 首次用旧页码打开：ScrollReader 按页码滚到对应位置后回报段落锚点，只迁一次。 */
let anchorSaveTimer: ReturnType<typeof setTimeout> | undefined
let queuedAnchor: ParagraphAnchor | null = null
/** 旧页码迁移（#186）：从已存进度打开且无锚点时，等本章排版完成再按章内比例折算一次。 */
let legacyOpenMigration: { chapterIndex: number; legacyPosition: number } | null = null
/** 音频本章播完后自动进下一章并继续播放；只在该次切换时置 true。 */
const audioAutoPlay = ref(false)
const audioPlaying = ref(false)
const tocFilter = ref('')
const tocOpen = ref(false)
/** 触屏底栏与电脑工具条共用的「更多」面板（#185）：书签、笔记、朗读、换源、上下章。 */
const morePanelOpen = ref(false)
const morePanelAnchor = ref<{ top: number; right: number; max: number } | null>(null)
const chrome = ref(true)
/** 手指指针（手机/平板）；配合视口宽度决定走底栏还是电脑工具条。 */
const coarsePointer = ref(false)
let coarsePointerQuery: MediaQueryList | null = null
function onCoarsePointerChange(event: MediaQueryListEvent) {
  coarsePointer.value = event.matches
}
/** 电脑右侧工具条的全屏状态：只认 document.fullscreenElement。 */
const isReaderFullscreen = ref(false)
/** 夜间按钮退出时回到上一个白天主题；只留在本次会话里，不新增存储字段。 */
const nightReturnTheme = ref('light')
/** 宽屏顶栏随鼠标靠近顶部出现，移开淡出；键盘焦点仍在顶栏时保持。 */

function syncReaderFullscreen() {
  isReaderFullscreen.value = document.fullscreenElement != null
}

/** 夜间按钮：复用现有主题与夜间主题设置，写入即持久化，退出阅读后仍生效。 */
async function toggleNightTheme() {
  const current = settings.value.theme
  const active = isNightTheme(readerThemeId.value, settings.value.nightThemeId)
  if (!active) nightReturnTheme.value = current
  const target = nextNightTheme(
    active ? settings.value.nightThemeId || 'dark' : current,
    settings.value.nightThemeId,
    nightReturnTheme.value,
  )
  await selectTheme(target)
}

/** 全屏可进可出：状态由 fullscreenchange 同步，按钮只发动作。 */
async function toggleReaderFullscreen() {
  const state = fullscreenToggleState(document.fullscreenElement)
  try {
    if (state.action === 'exit') {
      await document.exitFullscreen?.()
    } else {
      await document.documentElement.requestFullscreen?.()
    }
  } catch {
    showReaderHint(state.action === 'exit' ? '退出全屏失败' : '这台设备不支持全屏')
    return
  }
  syncReaderFullscreen()
}


/** 浮层触发按钮：关闭（Esc、✕ 或遮罩）后把焦点还回去，键盘用户不用重走一遍 Tab。 */
const overlayTriggers = new Map<string, HTMLElement | null>()

function rememberOverlayTrigger(name: string, event?: Event) {
  const target = (event?.currentTarget as HTMLElement | null) ?? (document.activeElement as HTMLElement | null)
  overlayTriggers.set(name, target)
}

function releaseOverlayTrigger(name: string) {
  const trigger = overlayTriggers.get(name) ?? null
  overlayTriggers.delete(name)
  // 触发按钮还在（没被切走视图）才回焦；键盘用户关闭后不用重走一遍 Tab。
  nextTick(() => {
    clearDialogInert()
    if (trigger?.isConnected) {
      trigger.focus()
      return
    }
    // 触发按钮已随视图卸载（例如切换页面）：回到当前主内容区，避免焦点落回 body。
    document.querySelector<HTMLElement>('.mo-body')?.focus()
  })
}

const tocPanelRef = ref<HTMLElement | null>(null)
const morePanelRef = ref<HTMLElement | null>(null)
const bookmarksPanelRef = ref<HTMLElement | null>(null)
const notesPanelRef = ref<HTMLElement | null>(null)
const readerSearchPanelRef = ref<HTMLElement | null>(null)
const underlinePanelRef = ref<HTMLElement | null>(null)
const confirmPanelRef = ref<HTMLElement | null>(null)
const dialogInerted = new Set<HTMLElement>()

function focusableIn(root: HTMLElement): HTMLElement[] {
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'),
  )
  return nodes.filter(
    (node) =>
      !node.hasAttribute('disabled') &&
      !node.closest('[inert]') &&
      !node.closest('details:not([open])') &&
      node.getClientRects().length > 0,
  )
}

function activeDialogPanel(): { name: string; root: HTMLElement } | null {
  const candidates: Array<[string, boolean, HTMLElement | null]> = [
    ['confirm', Boolean(pendingConfirm.value), confirmPanelRef.value],
    ['more', morePanelOpen.value, morePanelRef.value],
    ['underline', underlineOpen.value, underlinePanelRef.value],
    ['search', readerSearchOpen.value, readerSearchPanelRef.value],
    ['toc', tocOpen.value, tocPanelRef.value],
    ['bookmarks', bookmarksOpen.value, bookmarksPanelRef.value],
    ['notes', notesOpen.value, notesPanelRef.value],
  ]
  for (const [name, open, root] of candidates) {
    if (open && root) return { name, root }
  }
  return null
}

function clearDialogInert() {
  for (const node of dialogInerted) node.inert = false
  dialogInerted.clear()
}

/**
 * 把当前对话框之外的兄弟节点设为 inert：键盘 Tab 与读屏都不会再进入背景。
 * 只走对话框到 .mo 根节点的祖先链，保留路径上的容器可聚焦。
 */
function syncDialogInert() {
  clearDialogInert()
  const active = activeDialogPanel()
  if (!active) return
  const scope = active.root.closest<HTMLElement>('.mo')
  if (!scope) return
  let node: HTMLElement = active.root
  while (node !== scope) {
    const parent = node.parentElement
    if (!parent) break
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue
      if (sibling.contains(active.root)) continue
      if (sibling.tagName === 'SCRIPT' || sibling.tagName === 'STYLE') continue
      sibling.inert = true
      dialogInerted.add(sibling)
    }
    node = parent
  }
}

function focusDialogPanel(name: string) {
  nextTick(() => {
    const panel = activeDialogPanel()?.name === name ? activeDialogPanel()?.root : null
    if (!panel) return
    syncDialogInert()
    const preferred =
      name === 'search'
        ? panel.querySelector<HTMLElement>('[data-testid="reader-search-input"]')
        : name === 'notes'
          ? panel.querySelector<HTMLElement>('textarea')
          : null
    const target = preferred ?? focusableIn(panel)[0] ?? panel
    target.focus()
  })
}

function trapDialogFocus(event: KeyboardEvent, name: string) {
  const active = activeDialogPanel()
  if (!active || active.name !== name) return
  const root = active.root
  const focusable = focusableIn(root)
  if (focusable.length === 0) {
    event.preventDefault()
    root.focus()
    return
  }
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const current = document.activeElement
  if (!root.contains(current)) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
    return
  }
  if (event.shiftKey && current === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && current === last) {
    event.preventDefault()
    first.focus()
  }
}
const settingsOpen = ref(false)
const customFonts = ref<Array<{ id: string; name: string; fileName: string; size: number }>>([])
const SANS_STACK = "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif"
const activeFontFamily = ref('')
const readerFontFamily = computed(() =>
  activeFontFamily.value || (effectiveSettings.value.fontMode === 'sans' ? SANS_STACK : ''),
)
const activeTitleFontFamily = ref('')
const activeCoverFontFamily = ref('')
const fontMessage = ref('')
const themeMessage = ref('')
const themeDraft = ref<{
  id: string
  name: string
  bg: string
  text: string
  muted: string
  line: string
} | null>(null)
const loadedFonts = new Map<string, FontFace>()
const bookmarksOpen = ref(false)
const bookmarks = ref<any[]>([])
const notesOpen = ref(false)
const notes = ref<any[]>([])
const noteDraft = ref('')
const markBar = ref<{
  text: string
  chapterIndex: number
  line: string
  rect: { x: number; y: number; width: number; height: number }
  ranges: Array<{ paragraphIndex: number; start: number; end: number }>
} | null>(null)
const markNote = ref<{ quote: string; anchor: Record<string, unknown> } | null>(null)
const markNoteText = ref('')
const markNoteBusy = ref(false)
const markNotice = ref('')
const allNotes = ref<any[]>([])
const homeNotesCount = computed(() =>
  notesReady.value ? allNotes.value.length : Math.max(allNotes.value.length, initialHomeSnapshot?.notes ?? 0),
)
const allNotesBusy = ref(false)
const allNotesError = ref('')
const editingNote = ref<any | null>(null)
const editingNoteText = ref('')
const editingNoteBusy = ref(false)
const underlineOpen = ref(false)
const underlineLines = ref<string[]>([])
const selectedUnderlines = ref<string[]>([])
const speechStatus = ref<'idle' | 'speaking' | 'paused'>('idle')
const speechNotice = ref('')
const speechLoading = ref(false)
const speechHighlight = ref<{ start: number; end: number } | null>(null)
const speechSegmentIndex = ref(0)
const speechSegmentTotal = ref(0)
const speechChapterTitle = ref('')
const speechVoices = ref<SpeechSynthesisVoice[]>([])
const speechVoicesLoaded = ref(false)
/** 朗读定时：off / 15 / 30 / 60 分钟 / custom（自定义分钟）/ chapter（本章结束） */

async function openAllBookmarks() {
  allBookmarksOpen.value = true
  allBookmarksBusy.value = true
  allBookmarksError.value = ''
  try {
    const result = await call('listAllBookmarks')
    allBookmarks.value = result?.bookmarks ?? []
  } catch (error) {
    allBookmarksError.value = errorText(error)
  } finally {
    allBookmarksBusy.value = false
  }
}

async function jumpToAllBookmark(mark: any) {
  const book = shelfBooks.value.find((item: any) => item.id === mark.bookId)
  if (!book) {
    allBookmarksError.value = '这本书不在书架上，无法跳转'
    return
  }
  allBookmarksOpen.value = false
  await openShelfBook(book)
  const chapter =
    chapters.value.find((item: any) => item.url === mark.chapterUrl) ??
    chapters.value[Number(mark.chapterIndex ?? 0)]
  if (!chapter) {
    allBookmarksError.value = '章节已变化，未能定位书签'
    return
  }
  await openChapter(chapter, Number(mark.page ?? 0))
}

async function removeAllBookmark(mark: any) {
  try {
    await call('deleteBookmark', { id: mark.id })
    allBookmarks.value = allBookmarks.value.filter((item) => item.id !== mark.id)
  } catch (error) {
    allBookmarksError.value = errorText(error)
  }
}

function openReplaceSheet() {
  replaceSheetOpen.value = true
  replaceSample.value = content.value ? content.value.slice(0, 2000) : ''
  replaceResult.value = null
}

function runReplaceSample() {
  replaceResult.value = testReplaceRules(settings.value.replaceRules, replaceSample.value)
}

function moveReplaceRule(rule: { id: string }, delta: number) {
  const list = settings.value.replaceRules
  const index = list.findIndex((item) => item.id === rule.id)
  const next = index + delta
  if (index < 0 || next < 0 || next >= list.length) return
  const [item] = list.splice(index, 1)
  list.splice(next, 0, item)
  persistSettings()
}

async function loadAutoTask() {
  try {
    const result = await call('getAutoTask')
    if (result?.task) autoTask.value = result.task
  } catch {
    // 自动任务读取失败不阻塞书架
  }
}

async function saveAutoTaskConfig() {
  try {
    const result = await call('saveAutoTask', { task: autoTask.value })
    if (result?.task) autoTask.value = result.task
    autoTaskNotice.value = autoTask.value.enabled ? `已启用，每 ${autoTask.value.intervalMinutes} 分钟检查一次` : '已停用'
  } catch (error) {
    autoTaskNotice.value = errorText(error)
  }
}

async function runAutoTaskNow() {
  if (autoTaskBusy.value) return
  autoTaskBusy.value = true
  autoTaskNotice.value = '正在执行…'
  try {
    const result = await call('runAutoTask')
    autoTaskNotice.value = result?.message ?? '执行完成'
    await loadAutoTask()
  } catch (error) {
    autoTaskNotice.value = errorText(error)
  } finally {
    autoTaskBusy.value = false
  }
}

async function checkAutoTask() {
  if (!autoTask.value.enabled || autoTaskBusy.value || document.visibilityState === 'hidden') return
  const last = Date.parse(autoTask.value.lastAt)
  if (Number.isFinite(last) && Date.now() - last < autoTask.value.intervalMinutes * 60_000) return
  await runAutoTaskNow()
}

async function openAbout() {
  aboutOpen.value = true
  aboutBusy.value = true
  try {
    const [info, logs] = await Promise.all([call('getAboutInfo'), call('listAppErrors')])
    aboutInfo.value = info
    // 调试类日志（FONTDIAG 及全部前缀变体）不进主列表，收进「技术详情」；JSON / 原始 UA 等原始日志同理。
    const all = logs?.errors ?? []
    aboutTechLogs.value = all.filter((entry: any) => isTechnicalLog(entry))
    appErrors.value = all.filter((entry: any) => !isTechnicalLog(entry))
  } catch (error) {
    aboutInfo.value = { note: errorText(error) }
  } finally {
    aboutBusy.value = false
  }
}

async function clearAppLogs() {
  try {
    await call('clearAppErrors')
    appErrors.value = []
    aboutTechLogs.value = []
  } catch {
    // 清日志失败不影响查看
  }
}

const speechStopChoice = ref<'off' | '15' | '30' | '60' | 'custom' | 'chapter'>('off')
const speechStopMinutes = ref(30)
const speechStopMode = computed<SpeechStopMode>(() => {
  if (speechStopChoice.value === 'chapter') return 'chapter'
  return speechStopChoice.value === 'off' ? 'off' : 'minutes'
})
/** HTTP 朗读最近一次失败原因；空表示没有失败，可重试 */
const speechHttpFailed = ref(false)
const speechHttpBusy = ref(false)
const ttsTestNotice = ref('')
let speechVoiceWaitTimer = 0
let speechAudio: HTMLAudioElement | null = null
/** 暂停时音频是否停在半句上：继续就 play()，否则重新合成当前块 */
let speechAudioPaused = false
/** HTTP 朗读当前段的待合成块：超长段按句切开，JSON 规则一次只取一个地址 */
let speechHttpRule: TtsHttpRule | null = null
let speechHttpChunks: string[] = []
let speechHttpChunkIndex = 0
const speechStopTimer = new SpeechStopTimer(() => stopSpeech('定时停止'))
/** 搜索高亮：关键词命中的原文绝对范围（与朗读高亮分开，朗读优先） */
const highlightText = ref<{ start: number; end: number } | null>(null)
let speechPlan: SpeechPlan | null = null
let speechCursor: SpeechCursor | null = null
let speechUtterance: SpeechSynthesisUtterance | null = null
let speechToken = 0
let speechResumeTimer: ReturnType<typeof setTimeout> | undefined
let speechBusyRetried = false
let speechUserCancel = false
/** 上次失败是 not-allowed：只有用户手势里的 speak 才可能恢复 */
let speechNotAllowed = false
let pageTimer: ReturnType<typeof setTimeout> | undefined

// 阅读页「书内搜索」：跨批自动推进，令牌用于停止后丢弃在途批次。
const readerSearchOpen = ref(false)
const readerSearchKey = ref('')
const readerSearchUsedKey = ref('')
const readerSearchBusy = ref(false)
const readerSearchStarted = ref(false)
const readerSearchDone = ref(true)
const readerSearchStopped = ref(false)
const readerSearchScanned = ref(0)
const readerSearchTotal = ref(0)
const readerSearchNextIndex = ref(0)
const readerSearchResults = ref<
  Array<{ chapterIndex: number; chapterTitle: string; count: number; snippet: string; pageHint: number }>
>([])
const readerSearchErrors = ref<Array<{ chapterIndex: number; chapterTitle: string; message: string }>>([])
const readerSearchHint = ref('')
const readerHint = ref('')
/** 读屏用：视觉提示 4 秒后消失，这条保留到下一次提示，避免播报被截断。 */
const readerHintLive = ref('')
let readerSearchToken = 0
/** 书内搜索每次请求的章节数：一次 200 章要等整批返回，开场进度会长时间停在 0/484。 */
const READER_SEARCH_BATCH = 12
let readerHintTimer: ReturnType<typeof setTimeout> | undefined

// ---- 自动滚动（#181）：每 N 秒平滑下滚一屏，跨章不停 ----
/** 阅读方式只留两种：连续滚动 / 段落之间多留白（#184）。 */
const READING_MODE_OPTIONS: { value: ReaderPageAnimation; label: string }[] = [
  { value: 'scroll', label: '滚动' },
  { value: 'paragraph', label: '段落' },
]
const autoScroll = new AutoScrollController()
const autoScrollStatus = ref<'idle' | 'running' | 'paused'>('idle')
const autoScrollLabel = ref('')
const autoScrollNotice = ref('')
const autoScrollPauseLabel = ref('')
let autoScrollTimer: ReturnType<typeof setInterval> | undefined
let keepAwake: KeepAwake | null = null
let tapZonesRevertedNotified = false

function refreshAutoScrollState() {
  autoScrollStatus.value = autoScroll.status
  autoScrollLabel.value = autoScroll.label
  autoScrollNotice.value = autoScroll.notice
  autoScrollPauseLabel.value = autoScroll.pauseLabel
}

function setAutoScrollPause(reason: AutoScrollPauseReason, active: boolean) {
  if (active) autoScroll.addPauseReason(reason)
  else autoScroll.removePauseReason(reason)
  refreshAutoScrollState()
}

/** 自动滚动只服务文字滚动阅读；分页模式与 PDF 不支持。 */
function autoScrollAvailable(): boolean {
  return view.value === 'reader' && readerKind.value === 'text' && scrollReading.value
}

/** 全书末尾：已到最后一章、没有可追加的下一章，且视口就在底部。 */
function autoScrollAtBookEnd(): boolean {
  if (!autoScrollAvailable() || scrollCanAppend.value) return false
  return readerRef.value?.atBottom?.() === true
}

function ensureKeepAwake(): KeepAwake {
  if (!keepAwake) {
    keepAwake = new KeepAwake({
      request: async () => {
        const api = (navigator as Navigator & { wakeLock?: { request?: (type: 'screen') => Promise<any> } }).wakeLock
        if (!api?.request) throw new Error('wakeLock unavailable')
        return await api.request('screen')
      },
      onNotice: (message) => {
        if (view.value === 'reader') showReaderHint(message)
      },
    })
  }
  return keepAwake
}

function releaseKeepAwake() {
  if (!keepAwake) return
  void keepAwake.release()
}

async function startAutoScroll() {
  if (!autoScrollAvailable()) {
    showReaderHint('仅滚动阅读支持自动滚动')
    return
  }
  if (settingsOpen.value) closeSettings()
  chrome.value = false
  // 自动滚动与朗读互斥：暂停朗读但保留游标，之后再继续。
  if (speechStatus.value === 'speaking') pauseSpeech()
  autoScroll.setSeconds(effectiveSettings.value.autoPageSeconds)
  autoScroll.start()
  // start 会清空暂停原因；若此刻正在加载/加载失败，把原因补回来，别边加载边滚。
  setAutoScrollPause('loading', scrollAppendKind.value === 'loading' || scrollPrependKind.value === 'loading')
  setAutoScrollPause('load-failed', scrollAppendKind.value === 'failed' || scrollPrependKind.value === 'failed')
  refreshAutoScrollState()
  void ensureKeepAwake().acquire()
}

function pauseAutoScroll() {
  autoScroll.pause()
  refreshAutoScrollState()
}

async function resumeAutoScroll() {
  autoScroll.resume()
  // 加载失败时「继续」即重试当前方向；重试会先转 loading，成功后再自动恢复。
  if (autoScroll.pausedReasons.includes('load-failed')) {
    if (scrollAppendKind.value === 'failed') void retryScrollAppend()
    else if (scrollPrependKind.value === 'failed') void retryScrollPrepend()
  }
  refreshAutoScrollState()
  void ensureKeepAwake().acquire()
}

function stopAutoScroll() {
  autoScroll.stop()
  refreshAutoScrollState()
  releaseKeepAwake()
}

/** 设置面板上的开始/暂停按钮：与状态条保持一致，运行中再点即暂停。 */
function toggleAutoScroll() {
  if (autoScrollStatus.value === 'running') pauseAutoScroll()
  else if (autoScrollStatus.value === 'paused') void resumeAutoScroll()
  else void startAutoScroll()
}

/** 到点滚一屏；跨章由滚动窗口自行追加/回补，不重开会话也不换章。 */
function runAutoScrollTick() {
  if (!autoScrollAvailable() || autoScroll.status !== 'running') return
  if (autoScrollAtBookEnd()) {
    if (autoScroll.end()) {
      refreshAutoScrollState()
      showReaderHint(autoScroll.notice)
      releaseKeepAwake()
    }
    return
  }
  if (autoScroll.tick().kind === 'scroll') readerRef.value?.next?.(true)
}

/** 任何非程序性滚动（手动或平滑下滚）都重置计时，避免紧接着再滚一屏。 */
function onReaderScrollActivity() {
  // 开始滚正文就把底栏收起来，把正文还回去。
  if (showTouchReaderBar.value) chrome.value = false
  if (markBar.value) markBar.value = null
  autoScroll.notifyManualScroll()
  refreshAutoScrollState()
}

function onReaderVisibilityChange() {
  const hidden = document.hidden
  syncReadingTimer()
  setAutoScrollPause('hidden', hidden)
  if (keepAwake) void keepAwake.visibilityChanged(!hidden)
  if (hidden) {
    // 切后台前把最后读到的段落落盘，回来才能存哪读哪。
    flushReadingAnchor()
    return
  }
  // 后台朗读可能被系统打断：回前台发现已不在 speaking 就显示「朗读已暂停」，位置保留可继续。
  if (speechStatus.value === 'speaking' && !window.speechSynthesis?.speaking) {
    speechStatus.value = 'paused'
    speechNotice.value = '朗读已暂停'
    showReaderHint('朗读已暂停')
  }
  if (speechHighlight.value) alignSpeechPage(speechHighlight.value.start)
}

/** Esc：依次收起设置、目录、各类面板、朗读条与菜单。 */
function closeReaderOverlays(): boolean {
  if (settingsOpen.value) {
    closeSettings()
    return true
  }
  // 更多面板从底栏/工具条打开，先收它再收底栏。
  if (morePanelOpen.value) {
    closeReaderMore()
    return true
  }
  // 先收最上层：划线是从笔记里打开的二级面板，Esc 不能先关掉下面的笔记。
  if (underlineOpen.value) {
    underlineOpen.value = false
    return true
  }
  if (readerSearchOpen.value) {
    readerSearchOpen.value = false
    return true
  }
  if (notesOpen.value) {
    notesOpen.value = false
    return true
  }
  if (bookmarksOpen.value) {
    bookmarksOpen.value = false
    return true
  }
  if (tocOpen.value) {
    tocOpen.value = false
    return true
  }
  if (dictPanelOpen.value) {
    dictPanelOpen.value = false
    return true
  }
  if (speechStatus.value !== 'idle') {
    stopSpeech()
    return true
  }
  if (chrome.value) {
    chrome.value = false
    return true
  }
  return false
}

function onReaderEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (view.value !== 'reader') return
  if (closeReaderOverlays()) event.preventDefault()
}

watch(
  [chrome, bookmarksOpen, notesOpen, readerSearchOpen, dictPanelOpen, underlineOpen, morePanelOpen],
  ([bar, bookmarks, notes, search, dict, underline, more]) => {
    if (view.value === 'reader') setAutoScrollPause('chrome', Boolean(bar || bookmarks || notes || search || dict || underline || more))
  },
)
watch(tocOpen, (open) => {
  if (view.value === 'reader') setAutoScrollPause('toc', open)
})
watch(settingsOpen, (open) => {
  if (view.value === 'reader') setAutoScrollPause('settings', open)
})
// 关闭浮层（Esc、✕、点遮罩）时把焦点还给触发按钮。
watch(tocOpen, (open) => {
  if (!open) releaseOverlayTrigger('toc')
})
watch(bookmarksOpen, (open) => {
  if (!open) releaseOverlayTrigger('bookmarks')
})
watch(notesOpen, (open) => {
  if (!open) releaseOverlayTrigger('notes')
})
watch(readerSearchOpen, (open) => {
  if (!open) releaseOverlayTrigger('search')
})
watch(morePanelOpen, (open) => {
  if (!open) releaseOverlayTrigger('more')
})
watch(underlineOpen, (open) => {
  if (!open) releaseOverlayTrigger('underline')
})
// 面板打开/关闭时同步背景 inert；次级面板（划线）关闭后焦点回到笔记里的触发按钮。
watch([tocOpen, bookmarksOpen, notesOpen, readerSearchOpen, underlineOpen, pendingConfirm, morePanelOpen], () => {
  nextTick(syncDialogInert)
})
watch(
  () => effectiveSettings.value.autoPageSeconds,
  (value) => {
    autoScroll.setSeconds(value)
    refreshAutoScrollState()
  },
)
watch(
  () => [
    effectiveSettings.value.ttsEngine,
    effectiveSettings.value.ttsVoice,
    effectiveSettings.value.ttsHttpRuleId,
    effectiveSettings.value.ttsRate,
  ],
  () => {
    loadSpeechVoices()
    if (speechStatus.value === 'idle') return
    // 立即按新引擎/音色/语速重念当前段；暂停中只作废旧播放，继续时重念
    cancelSpeechUtterance()
    if (speechStatus.value === 'speaking') {
      speechBusyRetried = false
      speechNotAllowed = false
      speakCurrentSegment()
    }
  },
)
// 字体跟随阅读页的生效设置：切换作用域、换书或同步本书覆盖后都会重新应用。
watch(
  () => effectiveSettings.value.fontId,
  (id) => {
    void applyCustomFont(id)
  },
)
watch(
  () => effectiveSettings.value.titleFontId,
  (id) => {
    void applyTitleFont(id)
  },
)
watch(
  () => effectiveSettings.value.coverFontId,
  (id) => {
    void applyCoverFont(id)
  },
)
watch(view, (next, prev) => {
  if (prev === 'reader' && next !== 'reader') {
    stopSpeech()
    stopAutoScroll()
    flushReaderProgress()
  }
})
const editing = ref<any>(null)
const editingJson = ref('')
const debugType = ref('search')
const debugInput = ref('')
const debugBusy = ref(false)
const debugResult = ref<any>(null)

const enabledCount = computed(() => sources.value.filter((source) => source.enabled !== false).length)
/**
 * 当前章序号。后台刷新目录会整体替换 chapters 数组，currentChapter 还是旧对象时
 * 按 URL 兜底找回同章，避免章号变成 -1 让滚动锚点把进度写回第 1 章。
 */
const chapterIndex = computed(() => {
  if (!currentChapter.value) return -1
  const direct = chapters.value.indexOf(currentChapter.value)
  if (direct >= 0) return direct
  const url = String(currentChapter.value.url ?? '')
  if (!url) return -1
  return chapters.value.findIndex((chapter: any) => chapter.url === url)
})
const chapterNotes = computed(() =>
  notes.value.filter((item) => Number(item.chapterIndex) === chapterIndex.value),
)
const underlineQuotes = computed(() =>
  chapterNotes.value
    .filter((item) => item.type === 'underline')
    .map((item) => String(item.quote ?? ''))
    .filter(Boolean),
)
/** 当前章的段落批注：新锚点带 ranges，旧数据退回单段区间；没有区间的不参与渲染。 */
const readerAnnotations = computed(() => {
  const rows: Array<{ paragraphIndex: number; start: number; end: number; kind: 'note' | 'underline' }> = []
  for (const item of chapterNotes.value) {
    const anchor = item.anchor as Record<string, unknown> | undefined
    if (!anchor) continue
    const ranges = Array.isArray(anchor.ranges) && anchor.ranges.length > 0
      ? (anchor.ranges as Array<Record<string, unknown>>)
      : [anchor]
    const kind: 'note' | 'underline' = item.type === 'note' ? 'note' : 'underline'
    for (const range of ranges) {
      const paragraphIndex = Number(range.paragraphIndex)
      const start = Number(range.start)
      const end = Number(range.end)
      if (!Number.isFinite(paragraphIndex) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
      rows.push({ paragraphIndex, start, end, kind })
    }
  }
  return rows
})
const activeThemeColors = computed<ThemeColors>(() =>
  resolveThemeColors(settings.value.theme, settings.value.customThemes),
)
const activeCustomTheme = computed<CustomTheme | undefined>(() =>
  settings.value.customThemes.find((item) => item.id === settings.value.theme),
)
const systemPrefersDark = ref(false)
const readerThemeId = computed(() => {
  const current = effectiveSettings.value
  if (current.autoNightTheme && systemPrefersDark.value) return current.nightThemeId || 'dark'
  return current.theme === 'system' ? 'light' : current.theme
})
// 阅读区跟随生效设置；主题编辑仍用面板当前作用域。
const readerTheme = computed<Theme>(() => {
  const value = readerThemeId.value
  return isBuiltinThemeName(value) ? value : 'light'
})
/** 打包时写死的时间戳，用来看「现在跑的是哪一版」。 */

const readerThemeColors = computed<ThemeColors>(() => {
  const base = resolveThemeColors(readerThemeId.value, effectiveSettings.value.customThemes)
  const palette = presetPalette(effectiveSettings.value.presetPalette)
  // 预设配色只覆盖纸白主题；夜读/米黄与自定义主题优先，不被预设改写。
  if (!palette || readerThemeId.value !== 'light') return base
  const dark = palette.bg === '#1f2430'
  return {
    bg: palette.bg,
    text: palette.text,
    muted: dark ? 'rgba(216,211,200,0.62)' : 'rgba(47,42,36,0.62)',
    line: dark ? 'rgba(216,211,200,0.16)' : 'rgba(47,42,36,0.16)',
  }
})
const readerAccent = computed(() => effectiveSettings.value.themeAccent || '#c8452d')
// 简繁词典在服务端：只在开启转换时请求一次，客户端 bundle 不背词典。
const renderContent = ref('')
/** renderContent 对应的替换后原文，避免换章时把上一章的转换结果当成本章正文。 */
const renderSource = ref('')
const pinyinMap = ref<Record<string, string>>({})
let chineseToken = 0
watch(
  [replacedContent, () => effectiveSettings.value.chineseMode],
  async ([text, mode]) => {
    const token = ++chineseToken
    if (!text || mode === 'off') {
      renderContent.value = text
      renderSource.value = text
      return
    }
    try {
      const result = await call<{ text: string }>('convertChinese', { text, mode })
      if (token === chineseToken) {
        renderContent.value = result.text
        renderSource.value = text
      }
    } catch {
      if (token === chineseToken) {
        renderContent.value = text
        renderSource.value = text
      }
    }
  },
  { immediate: true },
)
watch(
  [renderContent, () => effectiveSettings.value.showPinyin],
  async ([text, enabled]) => {
    if (!enabled || !text) return
    const chars = [...new Set(Array.from(text).filter((char) => isHanChar(char) && !(char in pinyinMap.value)))]
    if (!chars.length) return
    try {
      const result = await call<{ entries: Record<string, string> }>('getPinyinMap', {
        chars: chars.slice(0, 2000),
      })
      pinyinMap.value = { ...pinyinMap.value, ...result.entries }
    } catch {
      // 取不到拼音时正文照常显示，只是不注音。
    }
  },
  { immediate: true },
)
/**
 * 滚动会话窗口：当前章 + 已追加的相邻章，宿主只负责接线与取内容。
 * 窗口的边界、去重、在飞与末章判断都在纯模块 scroll-session 里。
 */
const scrollSession = shallowRef<ScrollSession | null>(null)
const scrollAppendKind = ref<'idle' | 'loading' | 'failed'>('idle')
const scrollPrependKind = ref<'idle' | 'loading' | 'failed'>('idle')
const scrollCanAppend = ref(false)
const scrollCanPrepend = ref(false)
const scrollRequestScreens = ref(2)
const scrollWindowRevision = ref(0)
const scrollWindowNotice = ref<ScrollWindowNotice | null>(null)
const scrollDisplayTexts = ref<Record<number, string>>({})
let scrollWindowToken = 0
let scrollTextToken = 0
const scrollTextTokens = new Map<number, number>()
const scrollChapters = computed<ScrollChapter[]>(() => {
  void scrollWindowRevision.value
  const session = scrollSession.value
  if (!session) return []
  return session.snapshot().chapters.map((chapter) => {
    const replaced = applyReaderReplaceRules(chapter.text, 'content')
    // 当前章的正文来自 renderContent（已做简繁转换）；其余章等异步转换结果，
    // 未完成前先用替换规则处理过的原文，保证插入后立刻可见。
    // 回补后当前章可能不在窗口首位，所以按章号判断而不是位置。
    const text =
      chapter.index === chapterIndex.value
        ? renderSource.value === replaced
          ? renderContent.value || replaced
          : replaced
        : (scrollDisplayTexts.value[chapter.index] ?? replaced)
    return { index: chapter.index, title: applyReaderReplaceRules(chapter.title, 'title'), text }
  })
})

/** 换章时重建滚动窗口：当前章为第一章，可继续向后追加。 */
function buildScrollWindow(): void {
  scrollWindowToken += 1
  scrollTextToken += 1
  scrollTextTokens.clear()
  scrollDisplayTexts.value = {}
  const start = chapterIndex.value
  if (readerKind.value !== 'text' || !content.value || start < 0) {
    scrollSession.value = null
    scrollAppendKind.value = 'idle'
    scrollPrependKind.value = 'idle'
    scrollCanAppend.value = false
    scrollCanPrepend.value = false
    scrollWindowRevision.value += 1
    return
  }
  const readableOrder = chapters.value
    .map((chapter: any, index: number) => (!chapter.isVolume && chapter.url ? index : -1))
    .filter((index: number) => index >= 0)
  const session = createScrollSession({
    order: readableOrder,
    startChapter: start,
    chapter: { index: start, title: readerTitle.value, text: content.value },
  })
  scrollSession.value = session
  scrollAppendKind.value = session.snapshot().phase
  scrollPrependKind.value = session.snapshot().prependPhase
  scrollCanAppend.value = session.snapshot().canAppend
  scrollCanPrepend.value = session.snapshot().canPrepend
  scrollRequestScreens.value = session.snapshot().screensBeforeRequest
  scrollWindowNotice.value = null
  scrollWindowRevision.value += 1
}

/** 离开阅读页（回详情/书架）时丢弃窗口，下次进入重新建。 */
function resetScrollWindow(): void {
  scrollWindowToken += 1
  scrollTextToken += 1
  scrollTextTokens.clear()
  scrollDisplayTexts.value = {}
  scrollSession.value = null
  scrollAppendKind.value = 'idle'
  scrollPrependKind.value = 'idle'
  scrollCanAppend.value = false
  scrollCanPrepend.value = false
  scrollWindowNotice.value = null
  scrollWindowRevision.value += 1
}

watch(view, (next) => {
  if (next !== 'reader') resetScrollWindow()
})

/** 追加章节的正文显示：先替换规则，再按当前简繁设置异步转换。 */
async function buildScrollDisplayText(raw: string): Promise<string> {
  const text = applyReaderReplaceRules(raw, 'content')
  const mode = effectiveSettings.value.chineseMode
  if (!text || mode === 'off') return text
  try {
    const result = await call<{ text: string }>('convertChinese', { text, mode })
    return result.text || text
  } catch {
    return text
  }
}

/** 取相邻章并插入窗口（next 追加 / previous 回补）；失败只标失败行，不动已读内容与滚动位置。 */
async function fetchScrollChapter(
  session: ScrollSession,
  index: number,
  direction: 'next' | 'previous',
): Promise<void> {
  const token = scrollWindowToken
  const stale = () => token !== scrollWindowToken || session !== scrollSession.value
  const markFailed = () => {
    if (direction === 'next') scrollAppendKind.value = 'failed'
    else scrollPrependKind.value = 'failed'
    scrollWindowRevision.value += 1
  }
  try {
    const target = chapters.value[index]
    if (!target || target.isVolume || !target.url) throw new Error('相邻章节不可读')
    const result = await call('getContent', {
      sourceUrl: currentBook.value.origin,
      chapterUrl: target.url,
      bookId: currentBook.value?.id,
      chapterIndex: index,
      chapterTitle: target.title,
    })
    if (stale()) return
    if ((result.kind ?? 'text') !== 'text') throw new Error('相邻章节不是文本')
    const raw = String(result.content ?? '')
    const chapter = { index, title: String(target.title ?? ''), text: raw }
    const inserted = direction === 'next' ? session.appendChapter(chapter) : session.prependChapter(chapter)
    if (!inserted) {
      if (direction === 'next') session.failNext()
      else session.failPrevious()
      markFailed()
      return
    }
    const snap = session.snapshot()
    if (direction === 'next') scrollAppendKind.value = 'idle'
    else scrollPrependKind.value = 'idle'
    scrollCanAppend.value = snap.canAppend
    scrollCanPrepend.value = snap.canPrepend
    // 插入/裁剪后的窗口变化交给阅读页做滚动补偿，保证视口内文字不动。
    scrollWindowNotice.value = snap.lastChange ? { version: snap.version, change: snap.lastChange } : null
    scrollWindowRevision.value += 1
    const textToken = ++scrollTextToken
    scrollTextTokens.set(index, textToken)
    const display = await buildScrollDisplayText(raw)
    if (!stale() && scrollTextTokens.get(index) === textToken) {
      scrollDisplayTexts.value = { ...scrollDisplayTexts.value, [index]: display }
    }
  } catch {
    if (stale()) return
    if (direction === 'next') session.failNext()
    else session.failPrevious()
    markFailed()
  }
}

/** ScrollReader 已滑到距底两屏：请求并追加下一章。 */
async function requestScrollAppend(metrics?: ScrollMetrics): Promise<void> {
  const session = scrollSession.value
  if (!session) return
  // 触发区判断也走纯模块，和 ScrollReader 的入口条件保持同一份规则。
  if (metrics && !session.shouldRequestNext(metrics)) return
  const index = session.requestNext()
  if (index === null) return
  scrollAppendKind.value = 'loading'
  scrollWindowRevision.value += 1
  await fetchScrollChapter(session, index, 'next')
}

/** 加载失败后点「加载失败，点重试」：重试同一章。 */
async function retryScrollAppend(): Promise<void> {
  const session = scrollSession.value
  if (!session) return
  const index = session.retryNext()
  if (index === null) return
  scrollAppendKind.value = 'loading'
  scrollWindowRevision.value += 1
  await fetchScrollChapter(session, index, 'next')
}

/** ScrollReader 已滑到距顶两屏：请求并插入上一章。 */
async function requestScrollPrepend(metrics?: ScrollMetrics): Promise<void> {
  const session = scrollSession.value
  if (!session) return
  // 触发区判断走纯模块，和 ScrollReader 的入口条件保持同一份规则。
  if (metrics && !session.shouldRequestPrevious(metrics)) return
  const index = session.requestPrevious()
  if (index === null) return
  scrollPrependKind.value = 'loading'
  scrollWindowRevision.value += 1
  await fetchScrollChapter(session, index, 'previous')
}

/** 向上回补失败后点「加载失败，点重试」：重试同一章。 */
async function retryScrollPrepend(): Promise<void> {
  const session = scrollSession.value
  if (!session) return
  const index = session.retryPrevious()
  if (index === null) return
  scrollPrependKind.value = 'loading'
  scrollWindowRevision.value += 1
  await fetchScrollChapter(session, index, 'previous')
}

/** 滚动阅读（含段落模式）：这时位置只认段落锚点，不再写旧页码。 */
const scrollReading = computed(() => isScrollReading(effectiveSettings.value.pageAnimation))

// 滚动窗口追加/回补：加载中暂停、失败保持暂停；重试转 loading 时先摘失败，成功后再恢复计时。
watch([scrollAppendKind, scrollPrependKind], ([next, prev]) => {
  if (view.value !== 'reader') return
  setAutoScrollPause('loading', next === 'loading' || prev === 'loading')
  setAutoScrollPause('load-failed', next === 'failed' || prev === 'failed')
})

/** 全书可读章在目录里的下标，按阅读顺序。 */
const scrollReadingOrder = computed(() =>
  chapters.value.map((chapter: any, index: number) => (!chapter.isVolume && chapter.url ? index : -1)).filter((index: number) => index >= 0),
)

/** 曾经装进窗口的章的实际字数，重开后用来稳定全书百分比（避免估算值反复漂移）。 */
const scrollKnownLengths = ref<Record<number, number>>({})

watch(scrollWindowRevision, () => {
  const session = scrollSession.value
  if (!session) return
  const next = { ...scrollKnownLengths.value }
  let changed = false
  for (const chapter of session.snapshot().chapters) {
    const length = session.chapterLengthOf(chapter.index)
    if (length && length > 0 && next[chapter.index] !== length) {
      next[chapter.index] = length
      changed = true
    }
  }
  if (changed) scrollKnownLengths.value = next
})

watch(
  () => currentBook.value?.id,
  () => {
    scrollKnownLengths.value = {}
  },
)

/**
 * 全书各章字数估算（按阅读顺序）：已装进窗口的章用正文字数，
 * 还没加载的章先用已加载章的平均字数顶上，窗口长到哪算到哪。
 */
const scrollBookLengths = computed(() => {
  void scrollWindowRevision.value
  const session = scrollSession.value
  const lengths = scrollReadingOrder.value.map((index: number) => {
    const known = scrollKnownLengths.value[index]
    if (known && known > 0) return known
    if (index === chapterIndex.value && content.value) return normalizeScrollText(content.value).length
    const length = session?.chapterLengthOf(index) ?? null
    return length && length > 0 ? length : null
  })
  const known = lengths.filter((length): length is number => typeof length === 'number' && length > 0)
  const average = known.length ? Math.round(known.reduce((sum, length) => sum + length, 0) / known.length) : 1000
  return lengths.map((length) => length ?? Math.max(1, average))
})

/** 锚点 → 全书/章内百分比；章不在窗口内时返回 null。 */
function scrollProgressForAnchor(anchor: ParagraphAnchor | null | undefined) {
  if (!anchor) return null
  const position = scrollReadingOrder.value.indexOf(anchor.chapterIndex)
  if (position < 0) return null
  const lengths = scrollBookLengths.value
  if (!lengths.length) return null
  // 章不在窗口里（如详情页/书架）时交给旧的章节序号估算，避免进度显示突然回退。
  const offset = scrollSession.value ? scrollSession.value.chapterOffsetOf(anchor) : null
  if (offset === null) return null
  return bookProgressOf({ chapterLengths: lengths, chapterIndex: position, offsetInChapter: offset })
}

function currentProgressAnchor(): ParagraphAnchor | null {
  return readingAnchor.value ?? (progress.value?.anchor as ParagraphAnchor | null | undefined) ?? null
}

const bookPercent = computed(() => {
  const anchor = currentProgressAnchor()
  const progressPercent = scrollProgressForAnchor(anchor)
  if (progressPercent) return progressPercent.bookPercent
  // 兼容：还没拿到锚点的旧记录按章节序号估算。
  const total = chapters.value.length
  if (!total) return 0
  const chapter = currentChapter.value
  const index = chapter ? chapters.value.findIndex((item: any) => item.url && item.url === chapter.url) : -1
  const done = index >= 0 ? index : Number(progress.value?.chapterIndex ?? 0)
  return Math.min(100, Math.max(0, ((done + 1) / total) * 100))
})

/** 本章内百分比：只做进度提示用，滑杆与百分比文案仍用全书百分比。 */
const chapterPercent = computed(() => scrollProgressForAnchor(currentProgressAnchor())?.chapterPercent ?? 0)

/** 手机/平板阅读页：底栏路径（电脑宽屏精确指针走右侧工具条）。 */
const touchReaderChrome = computed(() =>
  usesReaderBarChrome({ coarsePointer: coarsePointer.value, viewportWidth: viewportWidth.value }),
)
/** 电脑：宽度 ≥1024 且精确指针，走右侧竖排工具条与底边进度线。 */
const desktopReaderRail = computed(() =>
  usesReaderRailChrome({ coarsePointer: coarsePointer.value, viewportWidth: viewportWidth.value }),
)
/** 只有文字滚动阅读在触屏上换新底栏；漫画/PDF/音视频保持原工具条，免得没有返回入口。 */
const showTouchReaderBar = computed(() => touchReaderChrome.value && readerKind.value === 'text')
/** 只有文字阅读在电脑上换右侧工具条；其他阅读器仍用原工具条。 */
const showDesktopRail = computed(() => desktopReaderRail.value && readerKind.value === 'text')
/** 电脑底边 2px 只读进度线：宽度就是全书百分比。 */
const readerRailProgress = computed(() => `${clampBookPercent(bookPercent.value)}%`)
const readerFullscreenState = computed(() => fullscreenToggleState(isReaderFullscreen.value))
/** 夜间按钮的按下态跟阅读页真正生效的主题走（含系统夜间）。 */
const readerNightActive = computed(() => isNightTheme(readerThemeId.value, settings.value.nightThemeId))
/** 触屏点击只认中间格，其余位置无动作，不跟随电脑的九宫格自定义。 */
const readerTapZones = computed(() =>
  showTouchReaderBar.value ? DEFAULT_TAP_ZONES : effectiveSettings.value.tapZones,
)
/** 顶栏章名取当前锚点所在章（滚动跨章后跟着变），不是窗口首章。 */
const readerBarAnchorIndex = computed(() => {
  const raw = readingAnchor.value ? Number(readingAnchor.value.chapterIndex) : chapterIndex.value
  return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : Math.max(0, chapterIndex.value)
})
const readerBarChapter = computed(() => chapters.value[readerBarAnchorIndex.value] ?? currentChapter.value)
const readerBarText = computed(() =>
  readerBarTitle(
    currentBook.value?.name ?? '',
    String(readerBarChapter.value?.title ?? readerDisplayTitle.value ?? ''),
    readerBarAnchorIndex.value,
  ),
)
/** 底栏中间只读滑杆：显示全书百分比。 */
const readerBarPercent = computed(() => formatBookPercent(bookPercent.value))
const readerBarPercentValue = computed(() => Number.parseInt(readerBarPercent.value, 10) || 0)

/** 防抖保存锚点；退出/切后台/切章时用 immediate 立刻落盘。 */
function saveReadingAnchor(anchor: ParagraphAnchor | null | undefined, immediate = false): void {
  if (!anchor || !currentBook.value?.id || !currentChapter.value) return
  queuedAnchor = {
    chapterIndex: Math.max(0, Math.trunc(Number(anchor.chapterIndex) || 0)),
    paragraphIndex: Math.max(0, Math.trunc(Number(anchor.paragraphIndex) || 0)),
    charOffset: Math.max(0, Math.trunc(Number(anchor.charOffset) || 0)),
  }
  if (anchorSaveTimer) {
    clearTimeout(anchorSaveTimer)
    anchorSaveTimer = undefined
  }
  const flush = () => {
    const value = queuedAnchor
    queuedAnchor = null
    if (!value || !currentBook.value?.id || !currentChapter.value) return
    // 锚点可能已经滚到下一章：进度记在锚点所在的章，别记成窗口起始章。
    const anchorChapter = chapters.value[Number(value.chapterIndex)]
    const targetChapterIndex = Number.isFinite(Number(value.chapterIndex)) ? Number(value.chapterIndex) : chapterIndex.value
    const targetTitle = anchorChapter?.title ?? currentChapter.value.title
    const targetUrl = anchorChapter?.url ?? currentChapter.value.url
    // 同会话内重开本章时直接读这条锚点，避免再走一次旧页码恢复。
    if (progress.value) {
      progress.value = {
        ...progress.value,
        chapterIndex: targetChapterIndex,
        chapterTitle: targetTitle,
        chapterUrl: targetUrl,
        anchor: value,
      }
    }
    call('saveProgress', {
      bookId: currentBook.value.id,
      chapterIndex: targetChapterIndex,
      chapterTitle: targetTitle,
      chapterUrl: targetUrl,
      anchor: value,
    }).catch(() => undefined)
  }
  if (immediate) {
    flush()
    return
  }
  anchorSaveTimer = setTimeout(flush, 600)
}

/** 离开阅读页/切后台/切章：把最后一次锚点立刻落盘。 */
function flushReadingAnchor(): void {
  if (!scrollReading.value || !readingAnchor.value) return
  saveReadingAnchor(readingAnchor.value, true)
}

const readerBgStyle = computed(() => {
  const image = effectiveSettings.value.themeBgImage
  if (!image) return null
  return {
    backgroundImage: `url(${JSON.stringify(image)})`,
    filter: `blur(${effectiveSettings.value.themeBgBlur}px)`,
    transform: effectiveSettings.value.themeBgBlur > 0 ? 'scale(1.04)' : 'none',
  }
})
const readerBrightnessStyle = computed(() => ({
  filter: effectiveSettings.value.readerBrightness < 100 ? `brightness(${effectiveSettings.value.readerBrightness}%)` : undefined,
}))
const readerContrastNotice = computed(() =>
  lowContrastWarning(readerThemeColors.value.text, readerThemeColors.value.bg),
)
const sourceGroups = computed(() => {
  const groups = new Set<string>()
  for (const group of sourceGroupEntities.value) {
    const name = String(group.name ?? '').trim()
    if (name) groups.add(name)
  }
  for (const source of sources.value) {
    const group = typeof source.bookSourceGroup === 'string' ? source.bookSourceGroup.trim() : ''
    if (group) groups.add(group)
  }
  return [...groups].sort((a, b) => exploreGroupRank(a) - exploreGroupRank(b))
})
const sourceDomains = computed(() => [...new Set(sources.value.map((source) => sourceHost(source.bookSourceUrl)).filter(Boolean))].sort())
const filteredSortedSources = computed(() => {
  const filtered = filterSources(sources.value, {
    key: sourceFilter.value,
    group: sourceGroup.value,
    domain: sourceDomain.value,
    login: sourceLogin.value,
    exploreOnly: sourceExploreOnly.value,
  })
  return sortSources(filtered, sourceSort.value)
})
const sourcePageCount = computed(() => Math.max(1, Math.ceil(filteredSortedSources.value.length / SOURCE_PAGE_SIZE)))
const pagedSources = computed(() =>
  filteredSortedSources.value.slice((sourcePage.value - 1) * SOURCE_PAGE_SIZE, sourcePage.value * SOURCE_PAGE_SIZE),
)
const allPageSelected = computed(
  () => pagedSources.value.length > 0 && pagedSources.value.every((source) => selectedSourceIds.value.has(source.id)),
)
const selectedCount = computed(() => selectedSourceIds.value.size)
/** 在线检查范围：已选优先，否则本页可见；空地址不检查。 */
const onlineCheckTargets = computed(() => {
  const base =
    selectedCount.value > 0
      ? sources.value.filter((source) => selectedSourceIds.value.has(source.id))
      : pagedSources.value
  return base.filter(
    (source) => typeof source.bookSourceUrl === 'string' && source.bookSourceUrl.trim().length > 0,
  )
})
const onlineCheckScope = computed(() =>
  selectedCount.value > 0 ? `已选 ${onlineCheckTargets.value.length} 个` : `本页 ${onlineCheckTargets.value.length} 个`,
)
watch([sourceFilter, sourceGroup, sourceDomain, sourceSort, sourceLogin, sourceExploreOnly], () => {
  sourcePage.value = 1
})
watch(
  () => filteredSortedSources.value.length,
  () => {
    if (sourcePage.value > sourcePageCount.value) sourcePage.value = sourcePageCount.value
  },
)
watch(view, (value) => {
  if (value !== 'reader') closeReaderDict()
})
const enabledSources = computed(() => sources.value.filter((source) => source.enabled !== false))
/** 搜索范围里的书源筛词：461 项原生下拉在手机上难找，输入名字/地址/分组即可缩小选项。 */
const searchScopeQuery = ref('')
const searchScopeSources = computed(() => {
  const query = searchScopeQuery.value.trim().toLowerCase()
  if (!query) return enabledSources.value
  const matched = enabledSources.value.filter((source) =>
    `${source.bookSourceName || ''} ${source.bookSourceUrl || ''} ${source.bookSourceGroup || ''}`
      .toLowerCase()
      .includes(query),
  )
  if (searchScope.value.startsWith('source:')) {
    const currentUrl = searchScope.value.slice(7)
    const current = enabledSources.value.find((source) => source.bookSourceUrl === currentUrl)
    if (current && !matched.includes(current)) matched.unshift(current)
  }
  return matched
})
const searchScopeGroups = computed(() => {
  const query = searchScopeQuery.value.trim().toLowerCase()
  if (!query) return sourceGroups.value
  return sourceGroups.value.filter((group) => String(group).toLowerCase().includes(query))
})
const scopedSourceUrls = computed<string[] | null>(() => {
  if (searchScope.value.startsWith('group:')) {
    const group = searchScope.value.slice(6)
    return enabledSources.value.filter((source) => source.bookSourceGroup === group).map((source) => source.bookSourceUrl)
  }
  if (searchScope.value.startsWith('source:')) return [searchScope.value.slice(7)]
  return null
})
const searchScopeLabel = computed(() => {
  if (searchScope.value.startsWith('group:')) return `分组「${searchScope.value.slice(6)}」`
  if (searchScope.value.startsWith('source:')) {
    const url = searchScope.value.slice(7)
    const source = sources.value.find((item) => item.bookSourceUrl === url)
    return source?.bookSourceName || url
  }
  return enabledSources.value.length ? `${enabledSources.value.length} 个启用书源` : '所有启用书源'
})

const TOC_REVERSED_KEY = 'mo-reader-toc-reversed'
function readTocReversed(): boolean {
  try {
    return localStorage.getItem(TOC_REVERSED_KEY) === '1'
  } catch {
    return false
  }
}
const tocReversed = ref(readTocReversed())
const tocPage = ref(1)
const tocLoadedPages = ref(1)
const tocJumpValue = ref('')
const tocJumpNotice = ref('')
const tocEditIndex = ref(-1)
const tocEditTitle = ref('')
const localBookOpen = computed(() => currentBook.value?.origin === 'local')
const tocFiltered = computed(() => {
  const key = tocFilter.value.trim()
  return key ? chapters.value.filter((chapter) => chapter.title.includes(key)) : chapters.value
})
/** 当前显示窗口从第几章开始（0 起）。跳到当前章/章节号时只渲染目标页，不把前面的页全塞进 DOM。 */
const tocWindowStart = computed(() => (tocPage.value - 1) * TOC_PAGE_SIZE)
const tocOrdered = computed(() =>
  tocReversed.value ? [...tocFiltered.value].reverse() : tocFiltered.value,
)
const filteredChapters = computed(() =>
  tocOrdered.value.slice(tocWindowStart.value, tocWindowStart.value + tocLoadedPages.value * TOC_PAGE_SIZE),
)
const tocLoadedEnd = computed(() => tocWindowStart.value + filteredChapters.value.length)
const tocHasMore = computed(() => tocLoadedEnd.value < tocOrdered.value.length)
const tocTotal = computed(() => tocFiltered.value.length)
/** 详情页的当前章：优先用已打开的 chapter，其次用阅读进度里的 chapterIndex。 */
const tocCurrentIndex = computed(() => {
  if (!chapters.value.length) return -1
  const opened = currentChapter.value ? chapters.value.indexOf(currentChapter.value) : -1
  if (opened >= 0) return tocDisplayIndex(opened, chapters.value.length, tocReversed.value)
  const bookProgress = currentBook.value?.progress
  const saved = progress.value?.chapterIndex ?? bookProgress?.chapterIndex
  if (typeof saved === 'number' && saved >= 0 && saved < chapters.value.length) {
    return tocDisplayIndex(saved, chapters.value.length, tocReversed.value)
  }
  const savedTitle = progress.value?.chapterTitle || bookProgress?.chapterTitle
  if (savedTitle) {
    const found = chapters.value.findIndex((chapter) => chapter.title === savedTitle || chapter.title.includes(savedTitle) || savedTitle.includes(chapter.title))
    if (found >= 0) return tocDisplayIndex(found, chapters.value.length, tocReversed.value)
  }
  return -1
})
const tocExpanded = ref(false)
/** A 结构：首屏只给当前章附近 9 行；点「查看全部」才展开整窗 */
const tocRows = computed(() => {
  const list = filteredChapters.value
  const limit = compactChrome.value ? 9 : 18
  if (tocExpanded.value || tocFilter.value.trim() || list.length <= limit) {
    return { list, start: tocWindowStart.value }
  }
  const cur = tocCurrentIndex.value >= 0 ? tocCurrentIndex.value - tocWindowStart.value : 0
  const start = Math.max(0, Math.min(cur - Math.floor(limit / 2), list.length - limit))
  return { list: list.slice(start, start + limit), start: tocWindowStart.value + start }
})
const tocJumpBlockedReason = computed(() => {
  if (!chapters.value.length) return '目录未加载'
  if (!tocTotal.value) return '没有匹配章节'
  return ''
})
watch(tocFilter, () => {
  tocPage.value = 1
  tocLoadedPages.value = 1
  tocJumpNotice.value = ''
})
function alignTocToCurrent() {
  if (!chapters.value.length || tocCurrentIndex.value < 0) return
  const index = tocCurrentIndex.value
  tocPage.value = tocPageForIndex(index, TOC_PAGE_SIZE)
  tocLoadedPages.value = 1
  nextTick(() => {
    requestAnimationFrame(() => {
      const list = document.querySelector('.mo-detail-pane .mo-toc') as HTMLElement | null
      const node = list?.querySelector(`[data-toc-index="${index}"]`) as HTMLElement | null
      if (!list || !node) return
      const top = node.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
      list.scrollTop = Math.max(0, top - list.clientHeight / 2 + node.clientHeight / 2)
    })
  })
}
watch(
  [view, chapters, currentChapter, tocCurrentIndex],
  () => {
    if (view.value !== 'detail') return
    alignTocToCurrent()
  },
  { immediate: true },
)

async function call<T = any>(method: string, args?: any): Promise<T> {
  const fn = props.remote?.[method]
  if (typeof fn !== 'function') throw new Error(`Remote 未就绪：${method}`)
  const result = args === undefined ? await fn.call(props.remote) : await fn.call(props.remote, args)
  // DSH Remote 成功时返回 { ok: true, value }，失败时返回 { ok: false, error }。
  if (result && result.ok === false) {
    const error = result.error
    throw new Error(typeof error === 'string' ? error : error?.message || '操作失败')
  }
  return (result && result.ok === true ? result.value : result) as T
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function refresh() {
  busy.value = true
  // 书架三件套都成功后才算数据可用；后续字典/设置失败不冒充书架错误。
  let shelfLoaded = false
  try {
    const state = await call('state')
    version.value = state?.version ?? ''
    dataDir.value = state?.dataDir ?? ''
    const [sourceResult, bookResult, groupResult, sourceGroupResult] = await Promise.all([
      call('listSources'),
      call('listBooks'),
      call('listBookGroups').catch(() => ({ groups: [] })),
      call('listSourceGroups').catch(() => ({ groups: [] })),
    ])
    sources.value = sourceResult?.sources ?? []
    shelfBooks.value = bookResult?.books ?? []
    bookGroups.value = groupResult?.groups ?? []
    groupDrafts.value = Object.fromEntries(bookGroups.value.map((group: any) => [group.id, group.name]))
    sourceGroupEntities.value = sourceGroupResult?.groups ?? []
    sourceGroupDrafts.value = Object.fromEntries(sourceGroupEntities.value.map((group: any) => [group.id, group.name]))
    shelfLoaded = true
    shelfError.value = ''
    homeReady.value = true
    saveHomeSnapshot()
    await loadDictRules()
    // 设置读取失败只在面板里提示，不阻塞书源/书架加载。
    await loadSettings()
    try {
      const fontResult = await call('listFonts')
      customFonts.value = fontResult?.fonts ?? []
      syncExportFont()
    } catch (error) {
      fontMessage.value = `字体加载失败：${errorText(error)}`
    }
    status.value = ''
  } catch (error) {
    if (!shelfLoaded) shelfError.value = shelfLoadErrorMessage(errorText(error))
    setErrorStatus(errorText(error))
  } finally {
    busy.value = false
  }
}

/** 轻量刷新书架列表(返回书架/首页时用):只重取 listBooks,拿到最新进度/阅读时长。 */
async function refreshShelfBooks(): Promise<void> {
  try {
    const result = await call('listBooks')
    // 服务端补写 totalChapterNum 的请求可能还在飞:保留本地已知的章数,别被旧值盖回 0。
    const knownTotals = new Map<string, number>()
    for (const book of shelfBooks.value) {
      const total = Number(book?.totalChapterNum) || 0
      if (book?.id && total > 0) knownTotals.set(book.id, total)
    }
    shelfBooks.value = (result?.books ?? []).map((book: any) => {
      const known = knownTotals.get(book.id) ?? 0
      const total = Number(book.totalChapterNum) || 0
      return known > total ? { ...book, totalChapterNum: known } : book
    })
    saveHomeSnapshot()
  } catch {
    /* 保留现有书架,一次刷新失败不清空 */
  }
}

function bookStatus(book: any) {
  const kind = String(book?.kind ?? '')
  if (kind.includes('完结')) return '已完结'
  if (kind.includes('连载')) return '连载中'
  return ''
}

function shelfProgress(book: any) {
  if (book?.localMissing) return { percent: 0, text: '本地文件缺失' }
  if (book?.metadataOnly) return { percent: 0, text: '仅书目' }
  const record = book?.progress
  if (!record) return null
  const total = Math.max(0, Number(book?.totalChapterNum ?? 0))
  const index = Math.max(0, Number(record.chapterIndex ?? 0))
  // 进度按全书章节算，模拟阅读只影响可读范围，不该把进度条顶满。
  const percent =
    total > 1
      ? Math.round(Math.min(1, Math.max(0, index / (total - 1))) * 100)
      : Math.round(simulatedProgress(book, index) * 100)
  const text = record.chapterTitle ? `读至 ${record.chapterTitle}` : `第 ${index + 1} 章`
  return { percent, text }
}

/** 书架/详情合并展示：时长来自 read_records.readMs，和进度是同一本书记录。 */
function bookReadMs(book: any): number {
  const value = Number(book?.progress?.readMs ?? 0)
  return Number.isFinite(value) && value > 0 ? value : 0
}

function bookTimeLabel(book: any): string {
  const ms = bookReadMs(book)
  return ms > 0 ? formatReadingDuration(ms) : ''
}

/** 书架卡上的紧凑写法：把「小时」压成「时」，给同一行的更新标记让位。 */
function bookTimeShort(book: any): string {
  return bookTimeLabel(book).replaceAll('小时', '时')
}

/** 首页统计用的紧凑写法：分钟 / 一位小数小时 / 整小时。 */
function shortDuration(ms: number): string {
  const value = Number(ms) || 0
  if (value <= 0) return '0 分'
  if (value < 60 * 60 * 1000) return `${Math.max(1, Math.round(value / 60000))} 分`
  const hours = value / 3600000
  return hours < 10 ? `${hours.toFixed(1)} 时` : `${Math.round(hours)} 时`
}

/** 更新标记（#140）：优先显示最新章节名，其次章节总数；两者都没有就不显示。 */
function shelfUpdateLabel(book: any): string {
  const latest = String(book?.latestChapterTitle ?? '').trim()
  if (latest) return `更新至 ${latest}`
  const total = Number(book?.totalChapterNum) || 0
  if (total > 0) return `共 ${total} 章`
  return ''
}

const simulateOpen = ref(false)
const simulateDraft = ref({ enabled: false, startDate: '', startChapter: 0, dailyChapters: 3 })

function openSimulate() {
  const book = currentBook.value as any
  simulateDraft.value = {
    enabled: Boolean(book?.simulateEnabled),
    startDate: typeof book?.simulateStartDate === 'string' ? book.simulateStartDate : new Date().toISOString().slice(0, 10),
    startChapter: Number(book?.simulateStartChapter ?? 0),
    dailyChapters: Number(book?.simulateDailyChapters ?? 3),
  }
  simulateOpen.value = true
}

async function saveSimulate() {
  const book = currentBook.value as any
  if (!book?.id) return
  const patch = {
    simulateEnabled: Boolean(simulateDraft.value.enabled),
    simulateStartDate: simulateDraft.value.startDate,
    simulateStartChapter: Math.max(0, Number(simulateDraft.value.startChapter) || 0),
    simulateDailyChapters: Math.max(1, Number(simulateDraft.value.dailyChapters) || 1),
    totalChapterNum: Math.max(Number(book.totalChapterNum) || 0, chapters.value.length),
  }
  try {
    const result = await call('updateBook', { id: book.id, patch })
    Object.assign(currentBook.value as any, result.book ?? patch)
    simulateOpen.value = false
    status.value = patch.simulateEnabled ? `模拟阅读已开启，当前模拟至第 ${simulatedChapterCount(currentBook.value as any)} 章` : '模拟阅读已关闭'
    await refresh()
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

async function cacheBookChapters() {
  const book = currentBook.value as any
  if (!book?.id) return
  cacheBusy.value = true
  try {
    const result: any = await call('cacheBook', { bookId: book.id, limit: 20 })
    status.value = result?.message || `已缓存 ${result?.cached ?? 0} 章，失败 ${result?.failed ?? 0} 章`
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    cacheBusy.value = false
  }
}

const exportJob = ref<any>(null)
const exportDownload = ref<{ url: string; fileName: string } | null>(null)
/** 失败章节超过界面展示上限时的完整清单（服务端生成，可下载）。 */
const exportFailedDownload = ref<{ url: string; fileName: string } | null>(null)
/** PDF 导出用的中文字体 id；空值交给服务端提示「请先上传中文字体」。 */
const exportFontId = ref('')
const exportMessage = ref('')
const exportWebdavMessage = ref('')
const allBookmarksOpen = ref(false)
const allBookmarks = ref<any[]>([])
const allBookmarksBusy = ref(false)
const allBookmarksError = ref('')
const replaceSheetOpen = ref(false)
const replaceSample = ref('')
const replaceResult = ref<{ output: string; elapsedMs: number; timedOut: boolean; error: string } | null>(null)
const autoTask = ref({ enabled: false, intervalMinutes: 60, target: 'shelf', lastAt: '', lastMessage: '' })
const autoTaskBusy = ref(false)
const autoTaskNotice = ref('')
const aboutOpen = ref(false)
const aboutBusy = ref(false)
const aboutInfo = ref<any>(null)
const appErrors = ref<any[]>([])
/** 「技术详情」里的原始/调试日志（#223）：FONTDIAG*、JSON、原始 UA 等，主列表不显示。 */
const aboutTechLogs = ref<any[]>([])
/** 判定一条日志是否技术性的：FONTDIAG 前缀（含 FONTDIAG2 等旧变体）、JSON、原始 UA、裸花括号键值。 */
function isTechnicalLog(entry: any): boolean {
  const message = String(entry?.message ?? '').trim()
  if (/^FONTDIAG/i.test(message)) return true
  if (/ua":"Mozilla/i.test(message)) return true
  if (/^\s*[{[]/.test(message)) return true
  return /^\s*\{?"?[A-Za-z0-9_]+"\s*:\s*/.test(message)
}
let autoTaskTimer: ReturnType<typeof setInterval> | undefined
let exportTimer: ReturnType<typeof setInterval> | null = null

function isExportRunning(job: any) {
  return job?.status === 'running' || job?.status === 'queued'
}

function exportStatusText(job: any) {
  if (!job) return ''
  if (job.status === 'paused') return job.error === '宿主重启' ? '已暂停（宿主重启）' : '已暂停'
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') return '导出中'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status)
}

function exportFailedChapters(job: any) {
  const list = Array.isArray(job?.failedChapters) ? job.failedChapters : []
  // 总数以 job.failed 为准：超过上限时列表被截断，但失败数量始终是真实值。
  const total = Number(job?.failed) || list.length
  if (!total) return ''
  if (!list.length) return `共 ${total} 章`
  const shown = list.slice(0, 8).join('、')
  return total > 8 ? `${shown} 等 ${total} 章` : shown
}

const storageQuotaWarning = computed(() => {
  const used = Number(storageUsage.value?.media?.bytes ?? 0)
  const quota = Number(storageUsage.value?.quota?.bytes ?? 0)
  if (!quota || used / quota < 0.8) return ''
  return `媒体缓存已用 ${Math.round((used / quota) * 100)}%，接近配额，建议按书清理`
})

// 「我的」页的存储摘要：与存储页共用同一份占用数据，不另开清理入口。
const storageProfileSummary = computed(() => {
  if (!storageUsage.value) return '存储占用统计中…'
  const total = formatBytes(Number(storageUsage.value?.total?.bytes ?? 0))
  const media = formatBytes(Number(storageUsage.value?.media?.bytes ?? 0))
  return `存储占用 ${total}（媒体缓存 ${media}）`
})

function exportPercent(job: any) {
  const total = Number(job?.total) || 0
  if (!total) return 0
  const handled = Number(job.completed) + Number(job.failed) + Number(job.skipped)
  return Math.max(0, Math.min(100, Math.round((handled / total) * 100)))
}

function stopExportTimer() {
  if (exportTimer !== null) {
    clearInterval(exportTimer)
    exportTimer = null
  }
}

function syncExportTimer() {
  if (isExportRunning(exportJob.value)) {
    if (exportTimer === null) exportTimer = setInterval(refreshExportJob, 600)
  } else {
    stopExportTimer()
  }
}

/** 导出收尾的两种终态：只有它们才有可下载的东西（产物或失败清单）。 */
function isExportFinished(job: any): boolean {
  return job?.status === 'done' || job?.status === 'failed'
}

async function uploadExportToWebdav() {
  const job = exportJob.value
  if (!job?.id || exportBusy.value) return
  exportBusy.value = true
  exportWebdavMessage.value = ''
  try {
    const result: any = await call('uploadExportToWebdav', { jobId: job.id })
    exportWebdavMessage.value = `已上传到 WebDAV：${result?.fileName ?? ''}`
  } catch (error) {
    exportWebdavMessage.value = errorText(error)
  } finally {
    exportBusy.value = false
  }
}

async function loadExportDownload() {
  const job = exportJob.value
  if (!job?.id || !isExportFinished(job)) {
    exportDownload.value = null
    exportFailedDownload.value = null
    return
  }
  if (job.status === 'done') {
    try {
      const result: any = await call('getExportDownload', { jobId: job.id })
      exportDownload.value = { url: String(result?.url ?? ''), fileName: String(result?.fileName ?? '') }
    } catch (error) {
      exportDownload.value = null
      setErrorStatus(errorText(error))
    }
  } else {
    // 整本失败没有主产物，但失败清单照样值得给：它就是定位「哪几章没导出」的材料。
    exportDownload.value = null
  }
  await loadExportFailedDownload()
}

/** 只有失败数超过展示上限时才有清单可下；取不到就当没有，不影响主产物。 */
async function loadExportFailedDownload() {
  const job = exportJob.value
  if (!job?.id || !job.failedTruncated || !job.failedListFile) {
    exportFailedDownload.value = null
    return
  }
  try {
    const result: any = await call('getExportFailedDownload', { jobId: job.id })
    exportFailedDownload.value = { url: String(result?.url ?? ''), fileName: String(result?.fileName ?? '') }
  } catch {
    exportFailedDownload.value = null
  }
}

async function refreshExportJob() {
  const job = exportJob.value
  if (!job?.id) return
  try {
    const result: any = await call('getJob', { id: job.id })
    exportJob.value = result?.job ?? exportJob.value
  } catch (error) {
    setErrorStatus(errorText(error))
  }
  if (isExportFinished(exportJob.value)) await loadExportDownload()
  syncExportTimer()
}

async function loadActiveExport() {
  exportJob.value = null
  exportDownload.value = null
  exportFailedDownload.value = null
  exportBusy.value = false
  const book = currentBook.value as any
  if (!book?.id) {
    stopExportTimer()
    return
  }
  try {
    const result: any = await call('listJobs', { bookId: book.id, kind: 'export' })
    const jobs: any[] = Array.isArray(result?.jobs) ? result.jobs : []
    const active = jobs.find((job) => ['queued', 'running', 'paused'].includes(job.status))
    exportJob.value = active ?? jobs[0] ?? null
  } catch {
    exportJob.value = null
  }
  if (isExportFinished(exportJob.value)) await loadExportDownload()
  syncExportTimer()
}

/** 导出字体默认跟随阅读字体，没设过就用列表第一个；是否可嵌入由服务端开工前校验。 */
function syncExportFont() {
  if (exportFontId.value && customFonts.value.some((font) => font.id === exportFontId.value)) return
  const preferred = effectiveSettings.value.fontId
  exportFontId.value =
    preferred && customFonts.value.some((font) => font.id === preferred)
      ? preferred
      : (customFonts.value[0]?.id ?? '')
}

async function startExport(format: 'txt' | 'epub' | 'pdf' = 'txt', fontId = '') {
  const book = currentBook.value as any
  if (!book?.id) return
  exportBusy.value = true
  exportDownload.value = null
  exportFailedDownload.value = null
  exportMessage.value = ''
  try {
    const payload: Record<string, unknown> = { bookId: book.id, format }
    if (format === 'pdf') {
      payload.fontId = fontId || exportFontId.value || effectiveSettings.value.fontId || customFonts.value[0]?.id || ''
    }
    const result: any = await call('startExport', payload)
    exportJob.value = result?.job ?? null
    status.value = result?.existing ? '已有进行中的导出' : '已开始导出'
    syncExportTimer()
  } catch (error) {
    const message = errorText(error)
    status.value = message
    // 面板里也要能看到缺字体一类的失败原因。
    if (format === 'pdf') exportMessage.value = message
  } finally {
    exportBusy.value = false
  }
}

async function cancelExport() {
  const job = exportJob.value
  if (!job?.id) return
  exportBusy.value = true
  try {
    const result: any = await call('cancelJob', { id: job.id })
    exportJob.value = result?.job ?? exportJob.value
    exportDownload.value = null
    exportFailedDownload.value = null
    status.value = '已取消导出'
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    exportBusy.value = false
    syncExportTimer()
  }
}

const backupJob = ref<any>(null)
const backupBusy = ref(false)
const backupMessage = ref('')
/** 加密备份密码：只随本次请求发给服务端，不写进设置。 */
const backupPassword = ref('')
const backupImportPassword = ref('')
const backupDownload = ref<{ url: string; fileName: string; expiresAt: number } | null>(null)
let backupTimer: ReturnType<typeof setInterval> | null = null

function isBackupRunning(job: any) {
  return job?.status === 'running' || job?.status === 'queued'
}

function backupStatusText(job: any) {
  if (!job) return ''
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') return '备份中'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status ?? '')
}

/** 阶段文案优先用服务端给的 stageText，缺了就按 stage 兜底。 */
function backupStageText(job: any) {
  if (!job) return ''
  if (job.stageText) return String(job.stageText)
  const stage = String(job.stage ?? '')
  if (stage === 'collecting') return '整理数据'
  if (stage === 'covers') return '打包封面'
  if (stage === 'manifest') return '写入清单'
  if (stage === 'packing') return '压缩文件'
  return ''
}

function backupPercent(job: any) {
  const total = Number(job?.total) || 0
  if (!total) return 0
  const done = Number(job.completed) || 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

function stopBackupTimer() {
  if (backupTimer !== null) {
    clearInterval(backupTimer)
    backupTimer = null
  }
}

function syncBackupTimer() {
  if (isBackupRunning(backupJob.value)) {
    if (backupTimer === null) backupTimer = setInterval(refreshBackupJob, 800)
  } else {
    stopBackupTimer()
  }
}

async function loadBackupDownload() {
  const job = backupJob.value
  if (!job?.id || job.status !== 'done') {
    backupDownload.value = null
    return
  }
  try {
    const result: any = await call('getBackupDownload', { jobId: job.id })
    backupDownload.value = {
      url: String(result?.url ?? ''),
      fileName: String(result?.fileName ?? ''),
      expiresAt: Number(result?.expiresAt) || 0,
    }
  } catch (error) {
    backupDownload.value = null
    backupMessage.value = errorText(error)
  }
}

async function refreshBackupJob() {
  const job = backupJob.value
  if (!job?.id) return
  try {
    const result: any = await call('getBackupJob', { jobId: job.id })
    backupJob.value = result?.job ?? backupJob.value
  } catch (error) {
    backupMessage.value = errorText(error)
  }
  if (backupJob.value?.status === 'done') {
    latestBackup.value = backupJob.value
    if (!webdavDownloadName.value && backupJob.value.fileName) {
      webdavDownloadName.value = String(backupJob.value.fileName)
    }
  }
  if (backupJob.value?.status === 'done' && !backupDownload.value) await loadBackupDownload()
  if (backupJob.value?.status === 'failed' && backupJob.value?.error) backupMessage.value = String(backupJob.value.error)
  syncBackupTimer()
}

async function loadBackupJob() {
  backupJob.value = null
  backupImportJob.value = null
  backupDownload.value = null
  backupMessage.value = ''
  latestBackup.value = null
  webdavTransferJob.value = null
  webdavTransferMessage.value = ''
  try {
    const result: any = await call('getBackupJob', {})
    latestBackup.value = result?.backup ?? null
    if (!webdavDownloadName.value && latestBackup.value?.fileName) {
      webdavDownloadName.value = String(latestBackup.value.fileName)
    }
    const transfer = result?.transfer ?? null
    if (transfer) {
      webdavTransferJob.value = transfer
      if (transfer.status === 'failed' && transfer.error) webdavTransferMessage.value = String(transfer.error)
      syncWebdavTransferTimer()
    }
    const job = result?.job ?? null
    if (job?.kind === 'backupImport') {
      // 离开「我的」页再回来时接着显示导入进度或待确认的预览。
      backupImportJob.value = job
      if (job.status === 'failed' && job.error) backupImportMessage.value = String(job.error)
      syncBackupImportTimer()
      return
    }
    if (job?.kind === 'webdavTransfer') {
      // 传输作业在跑时，备份卡仍显示它上传的那份备份。
      backupJob.value = latestBackup.value
      if (job.status === 'done' && job.importJobId) await adoptWebdavImport(String(job.importJobId))
    } else {
      backupJob.value = job
    }
  } catch (error) {
    backupMessage.value = errorText(error)
  }
  if (backupJob.value?.status === 'done') await loadBackupDownload()
  if (backupJob.value?.status === 'failed' && backupJob.value?.error) backupMessage.value = String(backupJob.value.error)
  syncBackupTimer()
}

async function startBackup(light = false) {
  if (backupBusy.value) return
  backupBusy.value = true
  backupMessage.value = ''
  backupDownload.value = null
  try {
    const result: any = await call('startBackup', { light, password: backupPassword.value })
    backupJob.value = result?.job ?? null
    latestBackup.value = backupJob.value
    backupMessage.value = result?.existing ? '已有备份在进行，完成后会给出下载链接' : '已开始备份'
    syncBackupTimer()
  } catch (error) {
    backupMessage.value = errorText(error)
  } finally {
    backupBusy.value = false
  }
}

async function cancelBackup() {
  const job = backupJob.value
  if (!job?.id) return
  backupBusy.value = true
  try {
    const result: any = await call('cancelBackupJob', { id: job.id })
    backupJob.value = result?.job ?? backupJob.value
    backupDownload.value = null
    backupMessage.value = '已取消备份，临时文件已清理'
  } catch (error) {
    backupMessage.value = errorText(error)
  } finally {
    backupBusy.value = false
    syncBackupTimer()
  }
}

// —— 备份导入（#132）：先预览，确认后才写库 ——
const backupImportInput = ref<HTMLInputElement | null>(null)
const backupImportJob = ref<any>(null)
const backupImportBusy = ref(false)
const backupImportUploading = ref(false)
const backupImportCancelRequested = ref(false)
const backupImportMessage = ref('')
const backupImportFile = ref<File | null>(null)
let backupImportTimer: ReturnType<typeof setInterval> | null = null

const BACKUP_IMPORT_SETTING_LABELS: Record<string, string> = {
  theme: '主题',
  customThemes: '自定义主题',
  fontId: '字体',
  fontFamily: '字体族',
  fontSize: '字号',
  letterSpacing: '字距',
  lineSpacing: '行距',
  paragraphSpacing: '段距',
  indent: '首行缩进',
  bold: '加粗',
  titleMode: '标题样式',
  titleSize: '标题字号',
  align: '对齐方式',
  compressPunctuation: '标点压缩',
  kinsoku: '避头尾',
  padding: '页边距',
  headerMode: '页眉',
  footerMode: '页脚',
  showHeaderLine: '页眉线',
  showFooterLine: '页脚线',
  dualColumn: '双栏',
  inkMode: '墨水屏',
  pageAnimation: '阅读方式',
  tapZones: '点击区域',
  menuItems: '菜单项',
  autoPageSeconds: '自动滚动',
  ttsVoice: '朗读音色',
  ttsRate: '朗读语速',
  ttsContinuous: '连续朗读',
  replaceRules: '替换规则',
  mediaQuotaBytes: '缓存上限',
  webdavUrl: 'WebDAV 地址',
  webdavUsername: 'WebDAV 用户',
  webdavAllowPrivate: '允许内网地址',
}

function backupImportSettingLabel(key: string) {
  return BACKUP_IMPORT_SETTING_LABELS[key] ?? key
}

function isBackupImportRunning(job: any) {
  return job?.status === 'running' || job?.status === 'queued'
}

function stopBackupImportTimer() {
  if (backupImportTimer !== null) {
    clearInterval(backupImportTimer)
    backupImportTimer = null
  }
}

function syncBackupImportTimer() {
  if (isBackupImportRunning(backupImportJob.value)) {
    if (backupImportTimer === null) backupImportTimer = setInterval(refreshBackupImportJob, 800)
  } else {
    stopBackupImportTimer()
  }
}

function backupImportStatusText(job: any) {
  if (!job) return ''
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') {
    if (job.stage === 'upload') return '上传中'
    return job.stage === 'preview' ? '校验中' : '导入中'
  }
  if (job.status === 'paused') return '待确认'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status ?? '')
}

function backupImportStageText(job: any) {
  if (!job) return ''
  if (job.stageText) return String(job.stageText)
  if (job.stage === 'preview') return '正在校验备份'
  if (job.stage === 'apply') return '正在写入数据'
  return ''
}

function backupImportPercent(job: any) {
  const total = Number(job?.total) || 0
  if (!total) return 0
  const done = Number(job.completed) || 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

function backupImportRows(job: any) {
  const preview = job?.preview
  if (!preview) return []
  const labels: Array<[string, string]> = [
    ['books', '书目'],
    ['sources', '书源'],
    ['bookmarks', '书签'],
    ['notes', '笔记'],
    ['progress', '阅读进度'],
    ['groups', '分组'],
    ['dictRules', '字典规则'],
    ['subscriptions', '订阅'],
    ['replaceRules', '替换规则'],
    ['readConfigs', '单书设置'],
  ]
  return labels
    .map(([key, label]) => ({ key, label, ...(preview[key] ?? {}) }))
    .filter((row: any) => Number(row.total) > 0)
}

function backupImportSettingLabels(job: any) {
  const keys: string[] = job?.preview?.settings?.added ?? []
  return keys.map((key) => backupImportSettingLabel(key))
}

async function previewBackupImportFile(file: File) {
  backupImportBusy.value = true
  backupImportUploading.value = false
  backupImportCancelRequested.value = false
  backupImportMessage.value = ''
  let startedJobId = ''
  try {
    if (!file.size) throw new Error('没有选择备份文件')
    const started: any = await call('beginBackupImportUpload', {
      fileName: file.name,
      size: file.size,
      password: backupImportPassword.value,
    })
    const jobId = String(started?.job?.id ?? '')
    startedJobId = jobId
    if (!jobId) throw new Error('上传没有开始，请重新选择文件')
    backupImportJob.value = started.job
    backupImportUploading.value = true
    let index = 0
    let sent = 0
    while (sent < file.size) {
      if (backupImportCancelRequested.value) throw new Error('已取消导入')
      const slice = file.slice(sent, Math.min(file.size, sent + IMPORT_UPLOAD_CHUNK_BYTES))
      const bytes = new Uint8Array(await slice.arrayBuffer())
      const result: any = await call('appendBackupImportUpload', {
        jobId,
        index,
        dataBase64: toBase64(bytes),
      })
      index += 1
      sent += bytes.length
      if (result?.job) backupImportJob.value = result.job
      backupImportMessage.value = `正在上传 ${Math.round((sent / file.size) * 100)}%`
    }
    backupImportUploading.value = false
    if (backupImportCancelRequested.value) throw new Error('已取消导入')
    const finished: any = await call('finishBackupImportUpload', { jobId })
    backupImportJob.value = finished?.job ?? backupImportJob.value
    backupImportMessage.value = '正在校验备份，完成后确认导入'
  } catch (error) {
    backupImportUploading.value = false
    const cancelled = backupImportCancelRequested.value
    if (!cancelled && startedJobId) {
      try {
        await call('cancelBackupJob', { id: startedJobId })
      } catch {
        // 服务端可能已清理，忽略。
      }
    }
    if (backupImportJob.value?.id) {
      try {
        await refreshBackupImportJob()
      } catch {
        // 刷新失败不覆盖下面的提示。
      }
    }
    if (cancelled) backupImportMessage.value = '已取消导入，本机数据没有改动'
    else backupImportMessage.value = errorText(error)
  } finally {
    backupImportUploading.value = false
    backupImportBusy.value = false
    syncBackupImportTimer()
  }
}

function startBackupImport() {
  if (backupImportBusy.value) return
  backupImportInput.value?.click()
}

async function chooseBackupImport(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  backupImportFile.value = file
  stopBackupImportTimer()
  backupImportJob.value = null
  await previewBackupImportFile(file)
}

/** 失败后重试同一文件：重新上传校验，可直接再次导入。 */
async function retryBackupImport() {
  const file = backupImportFile.value
  if (!file) {
    startBackupImport()
    return
  }
  stopBackupImportTimer()
  backupImportJob.value = null
  await previewBackupImportFile(file)
}

async function refreshBackupImportJob() {
  const job = backupImportJob.value
  if (!job?.id) return
  try {
    const result: any = await call('getBackupJob', { jobId: job.id })
    backupImportJob.value = result?.job ?? backupImportJob.value
  } catch (error) {
    backupImportMessage.value = errorText(error)
  }
  const current = backupImportJob.value
  if (current?.status === 'failed' && current?.error) backupImportMessage.value = String(current.error)
  if (current?.status === 'paused' && current?.preview && !backupImportUploading.value) {
    backupImportMessage.value = '校验完成，确认后开始导入'
  }
  if (current?.status === 'done') {
    backupImportMessage.value = backupImportResultText(current)
    backupImportJob.value = null
    await refresh()
    void loadReadingStats()
  }
  syncBackupImportTimer()
}

function backupImportResultText(job: any) {
  const preview = job?.preview
  if (!preview) return '导入完成'
  const parts = [
    `新增 ${Number(preview.books?.added) || 0} 本`,
    `更新 ${Number(preview.books?.updated) || 0} 本`,
    `跳过 ${Number(preview.books?.skipped) || 0} 本`,
  ]
  const extra = [
    Number(preview.bookmarks?.total) ? `书签 ${preview.bookmarks.total}` : '',
    Number(preview.notes?.total) ? `笔记 ${preview.notes.total}` : '',
    Number(preview.sources?.total) ? `书源 ${preview.sources.total}` : '',
    Number(preview.covers) ? `封面 ${preview.covers} 张` : '',
  ].filter(Boolean)
  return `导入完成：${parts.join('，')}` + (extra.length ? `；${extra.join('，')}` : '')
}

async function confirmBackupImport() {
  const job = backupImportJob.value
  if (!job?.id || backupImportBusy.value) return
  backupImportBusy.value = true
  backupImportMessage.value = '正在导入'
  try {
    const result: any = await call('applyBackupImport', { jobId: job.id })
    backupImportJob.value = result?.job ?? backupImportJob.value
    if (backupImportJob.value?.status === 'done') {
      backupImportMessage.value = backupImportResultText(backupImportJob.value)
      backupImportJob.value = null
      await refresh()
      void loadReadingStats()
    }
  } catch (error) {
    backupImportMessage.value = errorText(error)
  } finally {
    backupImportBusy.value = false
    syncBackupImportTimer()
  }
}

async function cancelBackupImport() {
  const job = backupImportJob.value
  if (backupImportBusy.value && !backupImportUploading.value) return
  if (!job?.id) {
    backupImportJob.value = null
    backupImportMessage.value = ''
    return
  }
  // 上传中取消：置标记让分块循环退出，同时通知服务端删除临时文件。
  if (backupImportUploading.value) {
    backupImportCancelRequested.value = true
    backupImportMessage.value = '正在取消上传'
    try {
      await call('cancelBackupJob', { id: job.id })
    } catch (error) {
      backupImportMessage.value = errorText(error)
    }
    return
  }
  backupImportBusy.value = true
  try {
    const result: any = await call('cancelBackupJob', { id: job.id })
    backupImportJob.value = result?.job ?? null
    backupImportMessage.value = '已取消导入，本机数据没有改动'
  } catch (error) {
    backupImportMessage.value = errorText(error)
  } finally {
    backupImportBusy.value = false
    stopBackupImportTimer()
  }
}


/** 重新签发一次性链接；旧链接（含已用过的）随之作废。 */
async function regenerateBackupLink() {
  backupBusy.value = true
  try {
    await loadBackupDownload()
    if (backupDownload.value) backupMessage.value = '已生成新的下载链接，10 分钟内有效'
  } finally {
    backupBusy.value = false
  }
}

async function downloadBackup() {
  const link = backupDownload.value
  if (!link?.url) return
  backupBusy.value = true
  try {
    const response = await fetch(link.url, { credentials: 'same-origin' })
    if (!response.ok) {
      let message = `下载链接不可用（${response.status}）`
      try {
        const payload: any = await response.json()
        if (payload?.error) message = String(payload.error)
      } catch {
        // 响应不是 JSON 时保留状态码文案。
      }
      backupMessage.value = message
      backupDownload.value = null
      return
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = link.fileName || 'mo-reader-backup.zip'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    backupMessage.value = '已开始下载；链接只能用一次，需要再下请重新生成'
    backupDownload.value = null
  } catch (error) {
    backupMessage.value = errorText(error)
  } finally {
    backupBusy.value = false
  }
}

function backupCoverNote(job: any) {
  const skipped = Number(job?.skippedCovers) || 0
  if (!skipped) return ''
  return `有 ${skipped} 张封面因超过 2MB 或取不到未打包`
}
/**
 * WebDAV 配置（#131）：密码只在服务端，页面只拿「是否已设置」；
 * 表单是内存草稿，切到别的页面再回来还在，离开浏览器即丢。
 */
const webdavConfig = ref<{ url: string; username: string; hasPassword: boolean; allowPrivate: boolean } | null>(null)
const webdavDraft = ref({ url: '', username: '', password: '', allowPrivate: false })
const webdavDraftTouched = ref(false)
const webdavBusy = ref(false)
const webdavSaving = ref(false)
const webdavMessage = ref('')
const webdavError = ref('')
const webdavClearOpen = ref(false)
const webdavTest = ref<{ ok: boolean; code: string; status: number | null; elapsedMs: number; message: string } | null>(null)

/** 用服务端配置重置草稿；密码框永远从空开始，留空即「不改」。 */
function resetWebdavDraft(config: any) {
  webdavDraft.value = {
    url: String(config?.url ?? ''),
    username: String(config?.username ?? ''),
    password: '',
    allowPrivate: !!config?.allowPrivate,
  }
  webdavDraftTouched.value = false
}

async function loadWebdavConfig() {
  try {
    const result: any = await call('getWebdavConfig')
    webdavConfig.value = result?.config ?? null
    // 用户改过草稿就保留，避免每次回页面把刚填的内容冲掉。
    if (!webdavDraftTouched.value) resetWebdavDraft(webdavConfig.value)
  } catch (error) {
    webdavError.value = `配置读取失败：${errorText(error)}`
  }
}

function webdavDraftArgs() {
  return {
    url: webdavDraft.value.url,
    username: webdavDraft.value.username,
    password: webdavDraft.value.password,
    allowPrivate: webdavDraft.value.allowPrivate,
  }
}

/** 输入即算改过草稿，之后回页面不再用已存配置覆盖。 */
function markWebdavTouched() {
  webdavDraftTouched.value = true
}

async function saveWebdav() {
  if (webdavSaving.value) return
  webdavSaving.value = true
  webdavError.value = ''
  webdavMessage.value = ''
  webdavTest.value = null
  try {
    const result: any = await call('saveWebdavConfig', webdavDraftArgs())
    webdavConfig.value = result?.config ?? null
    resetWebdavDraft(webdavConfig.value)
    const warning = String(result?.warning ?? '')
    webdavMessage.value = warning ? `已保存。${warning}` : '已保存'
  } catch (error) {
    webdavError.value = `保存失败：${errorText(error)}`
  } finally {
    webdavSaving.value = false
  }
}

/** 测试的是表单里的草稿，不写库；密码留空时服务端沿用已存密码。 */
async function testWebdav() {
  if (webdavBusy.value) return
  webdavBusy.value = true
  webdavError.value = ''
  webdavMessage.value = ''
  webdavTest.value = null
  try {
    const result: any = await call('testWebdav', webdavDraftArgs())
    webdavTest.value = result ?? null
  } catch (error) {
    webdavError.value = `测试失败：${errorText(error)}`
  } finally {
    webdavBusy.value = false
  }
}

/** 结果一行：原因 + 状态码 + 耗时；失败时也走 role=alert 让读屏念出来。 */
function webdavTestText(result: any) {
  if (!result) return ''
  const parts = [String(result.message ?? '')]
  if (result.status) parts.push(`HTTP ${result.status}`)
  parts.push(`${Number(result.elapsedMs) || 0} ms`)
  return parts.filter(Boolean).join(' · ')
}

// —— WebDAV 上传与下载（#133）：上传当前备份，取回后走与本地导入相同的预览 ——
const latestBackup = ref<any>(null)
const webdavTransferJob = ref<any>(null)
const webdavTransferBusy = ref(false)
const webdavTransferMessage = ref('')
const webdavDownloadName = ref('')
const webdavImportPassword = ref('')
let webdavTransferTimer: ReturnType<typeof setInterval> | null = null

function isWebdavTransferRunning(job: any) {
  return job?.status === 'running' || job?.status === 'queued'
}

function webdavTransferStatusText(job: any) {
  if (!job) return ''
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') return job.direction === 'upload' ? '上传中' : '取回中'
  if (job.status === 'paused') return '待确认'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status ?? '')
}

function webdavTransferPercent(job: any) {
  const total = Number(job?.total) || 0
  if (!total) return 0
  const done = Number(job?.completed) || 0
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

/** 字节进度：上传/取回都以「已传 / 总共」显示，取不回总大小时只显示已传。 */
function webdavTransferBytesText(job: any) {
  const done = Number(job?.completed) || 0
  if (!done) return ''
  const total = Number(job?.total) || 0
  return total ? `${formatBytes(done)} / ${formatBytes(total)}` : formatBytes(done)
}

function stopWebdavTransferTimer() {
  if (webdavTransferTimer !== null) {
    clearInterval(webdavTransferTimer)
    webdavTransferTimer = null
  }
}

function syncWebdavTransferTimer() {
  if (isWebdavTransferRunning(webdavTransferJob.value)) {
    if (webdavTransferTimer === null) webdavTransferTimer = setInterval(refreshWebdavTransferJob, 800)
  } else {
    stopWebdavTransferTimer()
  }
}

/** 取回完成后的导入作业交给导入卡与预览：校验、确认、写库全部沿用 #132 的流程。 */
async function adoptWebdavImport(importJobId: string) {
  try {
    const result: any = await call('getBackupJob', { jobId: importJobId })
    const imported = result?.job ?? null
    if (!imported) return
    backupImportJob.value = imported
    if (imported.status === 'failed') {
      backupImportMessage.value = String(imported.error || '备份无法导入')
    } else if (imported.status === 'paused') {
      backupImportMessage.value = '校验完成，确认后开始导入'
    } else {
      backupImportMessage.value = '正在校验备份'
    }
    syncBackupImportTimer()
  } catch (error) {
    webdavTransferMessage.value = errorText(error)
  }
}

async function refreshWebdavTransferJob() {
  const job = webdavTransferJob.value
  if (!job?.id) return
  try {
    const result: any = await call('getBackupJob', { jobId: job.id })
    webdavTransferJob.value = result?.job ?? webdavTransferJob.value
    latestBackup.value = result?.backup ?? latestBackup.value
  } catch (error) {
    webdavTransferMessage.value = errorText(error)
  }
  const current = webdavTransferJob.value
  if (current?.status === 'failed' && current?.error) webdavTransferMessage.value = String(current.error)
  if (current?.status === 'done') {
    webdavTransferMessage.value =
      current.direction === 'upload'
        ? `已上传：${current.fileName}`
        : `已取回：${current.fileName}，请确认导入`
    if (current.importJobId) await adoptWebdavImport(String(current.importJobId))
  }
  syncWebdavTransferTimer()
}

/** 上传前先确认当前备份可用；没备份就先提示去备份。 */
async function startWebdavUpload() {
  if (webdavTransferBusy.value) return
  webdavTransferBusy.value = true
  webdavTransferMessage.value = ''
  try {
    const result: any = await call('uploadBackupToWebdav', { backupJobId: latestBackup.value?.id || '' })
    webdavTransferJob.value = result?.job ?? null
    webdavTransferMessage.value = '正在检查远端目录'
    syncWebdavTransferTimer()
  } catch (error) {
    webdavTransferMessage.value = errorText(error)
  } finally {
    webdavTransferBusy.value = false
  }
}

async function confirmWebdavOverwrite() {
  const job = webdavTransferJob.value
  if (!job?.id || webdavTransferBusy.value) return
  webdavTransferBusy.value = true
  try {
    const result: any = await call('uploadBackupToWebdav', { id: job.id })
    webdavTransferJob.value = result?.job ?? webdavTransferJob.value
    webdavTransferMessage.value = '正在上传'
    syncWebdavTransferTimer()
  } catch (error) {
    webdavTransferMessage.value = errorText(error)
  } finally {
    webdavTransferBusy.value = false
  }
}

async function cancelWebdavTransfer() {
  const job = webdavTransferJob.value
  if (!job?.id || webdavTransferBusy.value) return
  webdavTransferBusy.value = true
  try {
    const result: any = await call('cancelBackupJob', { id: job.id })
    webdavTransferJob.value = result?.job ?? webdavTransferJob.value
    webdavTransferMessage.value = '已取消，临时文件已清理'
  } catch (error) {
    webdavTransferMessage.value = errorText(error)
  } finally {
    webdavTransferBusy.value = false
    stopWebdavTransferTimer()
  }
}

async function retryWebdavTransfer() {
  const job = webdavTransferJob.value
  if (job?.direction === 'download') {
    await startWebdavDownload()
    return
  }
  await startWebdavUpload()
}

/** 取回的远端文件名默认用当前备份名，也可以手填别的。 */
async function startWebdavDownload() {
  if (webdavTransferBusy.value) return
  const fileName = webdavDownloadName.value.trim() || latestBackup.value?.fileName || ''
  if (!fileName) {
    webdavTransferMessage.value = '请填写远端备份文件名'
    return
  }
  webdavTransferBusy.value = true
  webdavTransferMessage.value = ''
  try {
    const result: any = await call('downloadBackupFromWebdav', { fileName, password: webdavImportPassword.value })
    webdavTransferJob.value = result?.job ?? null
    webdavTransferMessage.value = '正在取回备份'
    syncWebdavTransferTimer()
  } catch (error) {
    webdavTransferMessage.value = errorText(error)
  } finally {
    webdavTransferBusy.value = false
  }
}

async function clearWebdav() {
  if (webdavSaving.value) return
  webdavSaving.value = true
  webdavError.value = ''
  webdavMessage.value = ''
  webdavTest.value = null
  try {
    const result: any = await call('saveWebdavConfig', { clear: true })
    webdavConfig.value = result?.config ?? null
    resetWebdavDraft(webdavConfig.value)
    webdavClearOpen.value = false
    webdavMessage.value = '已清空 WebDAV 配置'
  } catch (error) {
    webdavError.value = `清空失败：${errorText(error)}`
  } finally {
    webdavSaving.value = false
  }
}


type DownloadScope = 'rest' | 'all' | 'range'
const downloadScope = ref<DownloadScope>('rest')
const downloadFrom = ref(1)
const downloadTo = ref(1)
const downloadJob = ref<any>(null)
const downloadSummary = ref<any>(null)
const downloadBusy = ref(false)
const downloadDeleting = ref(false)
const deleteConfirmOpen = ref(false)
const chapterError = ref('')
/** 本次加载失败的章节与页码：重试只重跑这一章，目录与已读正文都不动。 */
const chapterRetryTarget = ref<{ chapter: any; page?: number } | null>(null)
const chapterRetrying = ref(false)

// 详情页的目录列表来自打开书籍时取回的 chapters，渲染目录本身不再发请求；
// 打开书籍时 loadToc（getToc）失败会进入详情并在目录区块显示这个错误与重试。
// 它和章节正文错误互相独立，不能顺带清空 chapters。
const tocError = ref('')
const tocRetrying = ref(false)

function clearChapterError() {
  chapterError.value = ''
  chapterRetryTarget.value = null
}
let downloadTimer: ReturnType<typeof setInterval> | null = null
let downloadSummaryAt = 0

function storagePercent(bytes?: number): number {
  const total = Number(storageUsage.value?.total?.bytes || 0)
  const value = Number(bytes || 0)
  if (!total || !value) return 0
  return Math.min(100, Math.max(2, Math.round((value / total) * 100)))
}

function compactDuration(ms: number) {
  if (!ms) return ''
  const minutes = Math.round(ms / 60000)
  if (minutes < 60) return `${minutes} 分`
  const hours = ms / 3600000
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1)} 时`
}

function formatBytes(value: number) {
  const size = Number(value) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 / 1024).toFixed(1)} MB`
  if (size < 1024 ** 4) return `${(size / 1024 ** 3).toFixed(1)} GB`
  return `${(size / 1024 ** 4).toFixed(2)} TB`
}

// 存储页：三类缓存用量、媒体配额与按书清理。
const storageUsage = ref<any>(null)
const storageBusy = ref(false)
const storageMessage = ref('')
const quotaDraft = ref(0)
const quotaSaving = ref(false)
const storageClearBook = ref('')
const storageClearing = ref('')
const storageClearAllOpen = ref(false)
const storageClearAllBusy = ref(false)
const storageClearAllCachesOpen = ref(false)
const storageClearAllCachesBusy = ref(false)
// 导出成品（#143）：存储页列出导出目录里的文件，可逐个删；进行中的不可删。
const exportFiles = ref<any[]>([])
const exportDeleteTarget = ref('')
const exportDeleting = ref('')

const exportFilesTotal = computed(() =>
  exportFiles.value.reduce((sum, file) => sum + (Number(file?.size) || 0), 0),
)

const storageBooks = computed<any[]>(() =>
  Array.isArray(storageUsage.value?.books) ? storageUsage.value.books : [],
)

const quotaSourceText = computed(() => {
  const source = storageUsage.value?.quota?.source
  if (source === 'env') return '环境变量'
  if (source === 'settings') return '设置'
  return '默认'
})

async function loadStorageUsage() {
  storageBusy.value = true
  try {
    const result = await call('getStorageUsage')
    storageUsage.value = result
    // 设置里存 0 表示跟随默认，界面也回填 0。
    const settingsBytes = Number(result?.quota?.settingsBytes ?? 0)
    quotaDraft.value = Math.round((settingsBytes / 1024 ** 3) * 10) / 10
    storageMessage.value = ''
  } catch (error) {
    storageMessage.value = `统计失败：${errorText(error)}`
  } finally {
    storageBusy.value = false
  }
  await loadExportFiles()
}

/** 导出文件的修改时间：列表里只给「月-日 时:分」，一眼看出新旧。 */
function formatExportTime(ms: number) {
  const value = Number(ms) || 0
  if (!value) return ''
  const date = new Date(value)
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

async function loadExportFiles() {
  try {
    const result = await call('listExportFiles')
    exportFiles.value = Array.isArray(result?.files) ? result.files : []
    if (exportDeleteTarget.value && !exportFiles.value.some((file) => file.name === exportDeleteTarget.value)) {
      exportDeleteTarget.value = ''
    }
  } catch (error) {
    exportFiles.value = []
    exportDeleteTarget.value = ''
    storageMessage.value = `导出文件读取失败：${errorText(error)}`
  }
}

/** 逐个删除导出成品：页内二次确认，删完重新取用量，总量与「我的」摘要一起变。 */
async function deleteExportFile(name: string) {
  exportDeleting.value = name
  try {
    await call('deleteExportFile', { name })
    exportDeleteTarget.value = ''
    await loadStorageUsage()
    storageMessage.value = '已删除导出文件'
  } catch (error) {
    storageMessage.value = `删除失败：${errorText(error)}`
  } finally {
    exportDeleting.value = ''
  }
}

async function saveMediaQuota() {
  const gb = Number(quotaDraft.value)
  if (!Number.isFinite(gb) || gb < 0) {
    storageMessage.value = '配额要填 0 或更大的数'
    return
  }
  quotaSaving.value = true
  try {
    await call('setMediaQuota', { bytes: Math.round(gb * 1024 ** 3) })
    storageMessage.value = gb > 0 ? `配额已设为 ${gb} GB` : '已改用默认配额'
    await loadStorageUsage()
  } catch (error) {
    storageMessage.value = `保存失败：${errorText(error)}`
  } finally {
    quotaSaving.value = false
  }
}

async function clearStorageForBook(bookId: string) {
  storageClearing.value = bookId
  try {
    const result = await call('clearBookStorage', { bookId })
    const textBytes = formatBytes(Number(result?.text?.bytes ?? 0))
    const mediaBytes = formatBytes(Number(result?.media?.bytes ?? 0))
    storageMessage.value = `已清理文字 ${textBytes}、媒体 ${mediaBytes}`
    await loadStorageUsage()
  } catch (error) {
    storageMessage.value = `清理失败：${errorText(error)}`
  } finally {
    storageClearing.value = ''
    storageClearBook.value = ''
  }
}

async function clearAllMediaStorage() {
  storageClearAllBusy.value = true
  try {
    const result = await call('clearAllMedia')
    const bytes = formatBytes(Number(result?.bytes ?? 0))
    storageMessage.value = `已清空媒体 ${bytes}（${Number(result?.removed ?? 0)} 章）`
    await loadStorageUsage()
  } catch (error) {
    storageMessage.value = `清理失败：${errorText(error)}`
  } finally {
    storageClearAllBusy.value = false
    storageClearAllOpen.value = false
  }
}

async function clearAllCachesStorage() {
  storageClearAllCachesBusy.value = true
  try {
    const result = await call('clearAllCaches')
    const text = formatBytes(Number(result?.text?.bytes ?? 0))
    const media = formatBytes(Number(result?.media?.bytes ?? 0))
    storageMessage.value = `已清空全部缓存（文字 ${text}、媒体 ${media}）`
    await loadStorageUsage()
  } catch (error) {
    storageMessage.value = `清理失败：${errorText(error)}`
  } finally {
    storageClearAllCachesBusy.value = false
    storageClearAllCachesOpen.value = false
  }
}

// 切到存储页或「我的」时刷新一次，配额或清理改动后也会再刷。
watch(view, (next) => {
  if (next === 'storage' || next === 'profile') void loadStorageUsage()
  if (next === 'home' || next === 'profile') {
    void loadReadingStats()
    void loadAllNotes()
  }
})
// 阅读统计与「我的」页：只在阅读页、标签页可见、窗口聚焦时计时，5 秒落盘，离开或失焦立即落盘。
const stats = ref<ReadingStats | null>((initialHomeSnapshot?.stats as ReadingStats | null) ?? null)
const heatScrollRef = ref<HTMLElement | null>(null)
/** 热力条默认停在最右侧，先看到最近的日子。 */
function scrollHeatToEnd() {
  const el = heatScrollRef.value
  if (el) el.scrollLeft = el.scrollWidth
}
watch(stats, (value) => {
  if (value) void nextTick(scrollHeatToEnd)
})
const yesterdayMs = computed(() => {
  const days = stats.value?.last7Days ?? []
  return Number(days[days.length - 2]?.ms ?? 0)
})
const todayDelta = computed(() => {
  if (!stats.value) return '正在统计'
  const yesterday = yesterdayMs.value
  if (yesterday <= 0) return '昨天没读'
  return `昨天 ${shortDuration(yesterday)}`
})
const statsBusy = ref(false)
const statsError = ref('')
const statsClearOpen = ref(false)
const statsClearBusy = ref(false)
const statsExpanded = ref(false)
const todayReadingMs = ref(0)
const PROFILE_RANK_LIMIT = 50

const statsBooks = computed(() => stats.value?.books ?? [])
const visibleStatsBooks = computed(() =>
  statsExpanded.value ? statsBooks.value : statsBooks.value.slice(0, PROFILE_RANK_LIMIT),
)
const last7MaxMs = computed(() => {
  const days = stats.value?.last7Days ?? []
  return Math.max(1, ...days.map((day) => day.ms))
})
const last7TotalMs = computed(() =>
  (stats.value?.last7Days ?? []).reduce((sum, day) => sum + day.ms, 0),
)

/** 足迹：365 天热力按周切列（周日开头），前面补空位对齐星期。 */
const heatWeeks = computed(() => {
  const days = stats.value?.heat ?? []
  if (days.length === 0) return [] as Array<Array<{ date: string; ms: number } | null>>
  const first = new Date(`${days[0].date}T00:00:00`)
  const lead = Number.isNaN(first.getTime()) ? 0 : first.getDay()
  const cells: Array<{ date: string; ms: number } | null> = []
  for (let index = 0; index < lead; index += 1) cells.push(null)
  for (const day of days) cells.push(day)
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: Array<Array<{ date: string; ms: number } | null>> = []
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7))
  return weeks
})

const statsHours = computed(() => {
  const hours = stats.value?.hours ?? []
  return Array.from({ length: 24 }, (_, index) => Math.max(0, Number(hours[index]) || 0))
})
const statsHoursMax = computed(() => Math.max(1, ...statsHours.value))
/**
 * 同一本书相邻(间隔/重叠在 5 分钟内)的会话合并成一条:反复打开同一本书不再在
 * 「最近的阅读」里刷出多条同一分钟的碎片记录。章节取结束时间最晚的一条。
 */
function mergeRecentSessions(sessions: any[]): any[] {
  const sorted = [...sessions].sort((a, b) => String(b.start).localeCompare(String(a.start)))
  const groups: any[] = []
  for (const session of sorted) {
    const start = Date.parse(session.start)
    const end = Date.parse(session.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    const last = groups[groups.length - 1]
    if (last && last.bookId === session.bookId) {
      const gap = Date.parse(last.start) - end
      // 相互重叠的会话也合并(同一本书多次打开/长会话重叠)。
      if (gap <= 5 * 60 * 1000) {
        const lastEnd = Date.parse(last.end)
        last.start = new Date(Math.min(Date.parse(last.start), start)).toISOString()
        last.end = new Date(Math.max(lastEnd, end)).toISOString()
        last.ms = Number(last.ms) + Number(session.ms || 0)
        if (end > lastEnd) last.chapterTitle = session.chapterTitle
        continue
      }
    }
    groups.push({ ...session, ms: Number(session.ms) || 0 })
  }
  return groups
}
// 最近阅读只展示有意义的会话:不足 1 分钟的碎片不铺在列表里(时长统计仍完整)。
const statsSessions = computed(() => {
  const merged = mergeRecentSessions(stats.value?.sessions ?? [])
  const meaningful = merged.filter((session: any) => Number(session.ms) >= 60_000)
  return (meaningful.length ? meaningful : merged).slice(0, 8)
})
const statsStreak = computed(() => Math.max(0, Number(stats.value?.streak) || 0))

function heatLevel(ms: number): number {
  if (!ms) return 0
  if (ms < 10 * 60 * 1000) return 1
  if (ms < 30 * 60 * 1000) return 2
  if (ms < 60 * 60 * 1000) return 3
  return 4
}

function heatTitle(day: { date: string; ms: number }) {
  return `${formatStatDate(day.date)} · ${day.ms > 0 ? formatReadingDuration(day.ms) : '没读'}`
}

function hourBarHeight(ms: number) {
  return `${Math.round((ms / statsHoursMax.value) * 100)}%`
}

function sessionRange(session: { start: string; end: string }) {
  const start = new Date(session.start)
  const end = new Date(session.end)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${formatStatDate(session.start)} ${pad(start.getHours())}:${pad(start.getMinutes())}–${pad(end.getHours())}:${pad(end.getMinutes())}`
}

function statsBarHeight(ms: number) {
  const ratio = Math.max(0, Number(ms) || 0) / last7MaxMs.value
  return `${Math.round(ratio * 100)}%`
}

function formatStatDate(value: string) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const now = new Date()
  const prefix = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日`
}

async function loadReadingStats() {
  statsBusy.value = true
  statsError.value = ''
  try {
    const result = await call('getReadingStats')
    stats.value = result as ReadingStats
    todayReadingMs.value = Number(result?.todayMs ?? 0)
    saveHomeSnapshot()
  } catch (error) {
    statsError.value = `统计读取失败：${errorText(error)}`
  } finally {
    statsBusy.value = false
  }
}

let readingTimer: ReadingTimer | null = null
let statsFlushChain: Promise<void> = Promise.resolve()

function queueReadingTime(payload: ReadingFlushPayload) {
  const { bookId, daily } = payload
  const todayKey = localDateKey(new Date())
  todayReadingMs.value += Number(daily[todayKey] ?? 0)
  const at = new Date().toISOString()
  statsFlushChain = statsFlushChain
    .then(() =>
      call('saveReadingTime', {
        bookId,
        daily,
        at,
        hour: payload.hour,
        sessionStart: payload.sessionStart,
        chapterIndex: payload.chapterIndex,
        chapterTitle: payload.chapterTitle,
      }),
    )
    .then(() => undefined)
    .catch(() => undefined)
}

function syncReadingTimer() {
  if (!readingTimer) {
    readingTimer = new ReadingTimer({
      flush: (payload) => queueReadingTime(payload),
    })
  }
  const bookId = String(currentBook.value?.id ?? '')
  if (bookId) readingTimer.setBook(bookId)
  const timing = shouldCountReading({
    readingPage: view.value === 'reader',
    bookId,
    hidden: document.hidden,
    focused: document.hasFocus(),
  })
  readingTimer.setActive(timing)
}

watch([chapterIndex, () => currentChapter.value?.title], () => {
  readingTimer?.setChapter(chapterIndex.value, currentChapter.value?.title ?? '')
})

function flushReadingTimer() {
  readingTimer?.flush()
}

async function clearReadingStats() {
  statsClearBusy.value = true
  statsError.value = ''
  try {
    await statsFlushChain
    await call('clearReadingStats')
    todayReadingMs.value = 0
    statsClearOpen.value = false
    await loadReadingStats()
  } catch (error) {
    statsError.value = `清空失败：${errorText(error)}`
  } finally {
    statsClearBusy.value = false
  }
}

watch([view, () => currentBook.value?.id, readerKind], () => syncReadingTimer())

watch(view, (next) => {
  if (next === 'profile') {
    statsClearOpen.value = false
    webdavClearOpen.value = false
    void loadReadingStats()
    void loadBackupJob()
    void loadWebdavConfig()
  } else {
    stopBackupTimer()
    stopWebdavTransferTimer()
  }
})

function isDownloadRunning(job: any) {
  return job?.status === 'running' || job?.status === 'queued'
}

function downloadStatusText(job: any) {
  if (!job) return ''
  if (job.status === 'paused') return job.error === '宿主重启' ? '已暂停（宿主重启）' : '已暂停'
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') return '下载中'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status)
}

function downloadPercent(job: any) {
  const total = Number(job?.total) || 0
  if (!total) return 0
  const handled = Number(job.completed) + Number(job.failed) + Number(job.skipped)
  return Math.max(0, Math.min(100, Math.round((handled / total) * 100)))
}

function stopDownloadTimer() {
  if (downloadTimer !== null) {
    clearInterval(downloadTimer)
    downloadTimer = null
  }
}

function syncDownloadTimer() {
  if (isDownloadRunning(downloadJob.value)) {
    if (downloadTimer === null) downloadTimer = setInterval(refreshDownloadJob, 600)
  } else {
    stopDownloadTimer()
  }
}

async function refreshDownloadJob() {
  const job = downloadJob.value
  if (!job?.id) return
  try {
    const result: any = await call('getJob', { id: job.id })
    downloadJob.value = result?.job ?? downloadJob.value
  } catch (error) {
    setErrorStatus(errorText(error))
  }
  // 下载中每 5 秒刷新一次聚合（索引随完成章增长）；结束/暂停时立即刷新。
  if (!isDownloadRunning(downloadJob.value) || Date.now() - downloadSummaryAt > 5000) {
    void refreshDownloadSummary()
  }
  syncDownloadTimer()
}

/** 详情页的下载统计：索引聚合在服务端算好，这里只负责显示。 */
async function refreshDownloadSummary() {
  const book = currentBook.value as any
  if (!book?.id) {
    downloadSummary.value = null
    return
  }
  try {
    const result: any = await call('getDownloadSummary', {
      bookId: book.id,
      total: chapters.value.length,
    })
    downloadSummary.value = result?.summary ?? null
    downloadSummaryAt = Date.now()
  } catch {
    // 统计失败不影响下载/阅读，按无索引显示。
    downloadSummary.value = null
  }
}

async function loadActiveDownload() {
  downloadJob.value = null
  downloadSummary.value = null
  deleteConfirmOpen.value = false
  const book = currentBook.value as any
  downloadFrom.value = 1
  downloadTo.value = Math.max(1, chapters.value.length)
  if (!book?.id) {
    syncDownloadTimer()
    return
  }
  void refreshDownloadSummary()
  try {
    const result: any = await call('listJobs', { bookId: book.id, kind: 'download' })
    const jobs: any[] = Array.isArray(result?.jobs) ? result.jobs : []
    const active = jobs.find((job) => ['queued', 'running', 'paused'].includes(job.status))
    downloadJob.value = active ?? jobs[0] ?? null
  } catch {
    downloadJob.value = null
  }
  syncDownloadTimer()
}

/** 按书删除已下载：只清文字缓存与索引，书、进度、书签、笔记都在。 */
async function deleteDownloaded() {
  const book = currentBook.value as any
  if (!book?.id) return
  deleteConfirmOpen.value = false
  downloadDeleting.value = true
  try {
    const result: any = await call('deleteDownloads', { bookId: book.id })
    status.value = `已删除 ${result?.removed ?? 0} 章的下载`
    await loadActiveDownload()
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    downloadDeleting.value = false
  }
}

async function startDownload() {
  const book = currentBook.value as any
  if (!book?.id) return
  const args: any = { bookId: book.id }
  if (downloadScope.value === 'all') {
    args.all = true
  } else if (downloadScope.value === 'range') {
    const last = Math.max(1, chapters.value.length)
    const from = Math.max(1, Math.min(last, Number(downloadFrom.value) || 1))
    const to = Math.max(from, Math.min(last, Number(downloadTo.value) || last))
    args.fromIndex = from - 1
    args.toIndex = to - 1
  } else {
    args.fromIndex = Math.max(0, Number(progress.value?.chapterIndex ?? 0) || 0)
  }
  downloadBusy.value = true
  try {
    const result: any = await call('startDownload', args)
    downloadJob.value = result?.job ?? null
    status.value = result?.existing ? '已有进行中的下载' : '已开始下载'
    void refreshDownloadSummary()
    syncDownloadTimer()
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    downloadBusy.value = false
  }
}

async function controlDownload(method: string, message: string) {
  const job = downloadJob.value
  if (!job?.id) return
  downloadBusy.value = true
  try {
    const result: any = await call(method, { id: job.id })
    downloadJob.value = result?.job ?? downloadJob.value
    status.value = message
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    downloadBusy.value = false
    void refreshDownloadSummary()
    syncDownloadTimer()
  }
}

function pauseDownload() {
  void controlDownload('pauseJob', '已暂停下载')
}

function resumeDownload() {
  void controlDownload('resumeJob', '继续下载')
}

function cancelDownload() {
  void controlDownload('cancelJob', '已取消下载')
}

function retryDownload() {
  void controlDownload('retryDownload', '重试失败章节')
}

type MediaScope = 'current' | 'all' | 'range'
const mediaScope = ref<MediaScope>('current')
const mediaFrom = ref(1)
const mediaTo = ref(1)
const mediaJob = ref<any>(null)
const mediaQuotaWarning = ref('')
const mediaSummary = ref<any>(null)
const mediaBusy = ref(false)
const mediaDeleting = ref(false)
const mediaDeleteConfirmOpen = ref(false)
let mediaTimer: ReturnType<typeof setInterval> | null = null
let mediaSummaryAt = 0

function mediaUnit() {
  return mediaSummary.value?.kind === 'image' ? '章' : '个'
}

function stopMediaTimer() {
  if (mediaTimer !== null) {
    clearInterval(mediaTimer)
    mediaTimer = null
  }
}

function syncMediaTimer() {
  if (isDownloadRunning(mediaJob.value)) {
    if (mediaTimer === null) mediaTimer = setInterval(refreshMediaJob, 600)
  } else {
    stopMediaTimer()
  }
}

/** 媒体作业与文字作业共用 jobs 表结构，进度文案复用同一套函数。 */
async function refreshMediaJob() {
  const job = mediaJob.value
  if (!job?.id) return
  try {
    const result: any = await call('getJob', { id: job.id })
    mediaJob.value = result?.job ?? mediaJob.value
  } catch (error) {
    setErrorStatus(errorText(error))
  }
  if (!isDownloadRunning(mediaJob.value) || Date.now() - mediaSummaryAt > 5000) {
    void refreshMediaSummary()
  }
  syncMediaTimer()
  if (!isDownloadRunning(mediaJob.value)) void reopenReaderAfterMediaRetry()
}

/** 媒体离线统计：服务端按书聚合条目，kind 为空表示不是媒体书。 */
async function refreshMediaSummary() {
  const book = currentBook.value as any
  if (!book?.id) {
    mediaSummary.value = null
    return
  }
  try {
    const result: any = await call('getMediaDownloadSummary', {
      bookId: book.id,
      total: chapters.value.length,
    })
    mediaSummary.value = result?.summary ?? null
    mediaSummaryAt = Date.now()
  } catch {
    mediaSummary.value = null
  }
}

async function loadActiveMedia() {
  mediaJob.value = null
  mediaSummary.value = null
  mediaDeleteConfirmOpen.value = false
  mediaScope.value = 'current'
  mediaFrom.value = 1
  mediaTo.value = Math.max(1, chapters.value.length)
  const book = currentBook.value as any
  if (!book?.id) {
    syncMediaTimer()
    return
  }
  void refreshMediaSummary()
  try {
    const result: any = await call('listJobs', { bookId: book.id, kind: 'media-download' })
    const jobs: any[] = Array.isArray(result?.jobs) ? result.jobs : []
    const active = jobs.find((job) => ['queued', 'running', 'paused'].includes(job.status))
    mediaJob.value = active ?? jobs[0] ?? null
  } catch {
    mediaJob.value = null
  }
  syncMediaTimer()
}

async function startMediaDownload() {
  const book = currentBook.value as any
  if (!book?.id) return
  const args: any = { bookId: book.id }
  if (mediaScope.value === 'all') {
    args.all = true
  } else if (mediaScope.value === 'range') {
    const last = Math.max(1, chapters.value.length)
    const from = Math.max(1, Math.min(last, Number(mediaFrom.value) || 1))
    const to = Math.max(from, Math.min(last, Number(mediaTo.value) || last))
    args.fromIndex = from - 1
    args.toIndex = to - 1
  } else {
    // 当前章：起止都钉在同一章，避免只给起点被当作「从这章到末尾」。
    const index = Math.max(0, Number(progress.value?.chapterIndex ?? 0) || 0)
    args.fromIndex = index
    args.toIndex = index
  }
  mediaBusy.value = true
  mediaQuotaWarning.value = ''
  try {
    const result: any = await call('startMediaDownload', args)
    mediaJob.value = result?.job ?? null
    mediaQuotaWarning.value = String(result?.warning ?? '')
    status.value = result?.existing ? '已有进行中的离线下载' : '已开始离线下载'
    void refreshMediaSummary()
    syncMediaTimer()
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    mediaBusy.value = false
  }
}

async function controlMediaDownload(method: string, message: string) {
  const job = mediaJob.value
  if (!job?.id) return
  mediaBusy.value = true
  try {
    const result: any = await call(method, { id: job.id })
    mediaJob.value = result?.job ?? mediaJob.value
    status.value = message
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    mediaBusy.value = false
    void refreshMediaSummary()
    syncMediaTimer()
  }
}

function pauseMediaDownload() {
  void controlMediaDownload('pauseJob', '已暂停离线下载')
}

function resumeMediaDownload() {
  void controlMediaDownload('resumeJob', '继续离线下载')
}

function cancelMediaDownload() {
  void controlMediaDownload('cancelJob', '已取消离线下载')
}

function retryMediaDownload() {
  void controlMediaDownload('retryDownload', '重试失败章节')
}

/** 阅读页「重新下载本章」：只重下当前章，完成后自动重开本章；不静默、不循环。 */
async function retryReaderMedia() {
  const book = currentBook.value as any
  const index = readerMediaRetryChapter.value
  const chapter = index === null ? null : chapters.value[index]
  if (!book?.id || !chapter?.url || index === null || readerMediaRetryBusy.value || readerMediaRetryUsed || !readerMediaRetryAvailable.value) return
  readerMediaRetryUsed = true
  readerMediaRetryBusy.value = true
  try {
    const result: any = await call('startMediaDownload', {
      bookId: book.id,
      fromIndex: index,
      toIndex: index,
      // 索引可能仍然自洽（同长度损坏），必须让服务端跳过续跑，真正重抓这一章。
      forceChapterIndex: index,
    })
    mediaJob.value = result?.job ?? null
    mediaQuotaWarning.value = String(result?.warning ?? '')
    if (result?.existing) {
      // 已有作业不会带上强制重下标记；不消耗这一次额度，让用户等它收尾后再点。
      readerMediaRetryUsed = false
      readerMediaRetryAvailable.value = true
      readerMediaNotice.value = `已有离线下载在进行，完成后再重下第 ${index + 1} 章。`
      status.value = '已有进行中的离线下载'
      void refreshMediaSummary()
      syncMediaTimer()
      return
    }
    readerMediaRetryAvailable.value = false
    readerMediaNotice.value = `已开始重新下载第 ${index + 1} 章，完成后会重新打开本章。`
    status.value = '已开始重新下载本章'
    void refreshMediaSummary()
    syncMediaTimer()
    if (!isDownloadRunning(mediaJob.value)) void reopenReaderAfterMediaRetry()
  } catch (error) {
    readerMediaRetryUsed = false
    readerMediaRetryAvailable.value = true
    readerMediaNotice.value = `重新下载第 ${index + 1} 章失败：${errorText(error)}`
    setErrorStatus(errorText(error))
  } finally {
    readerMediaRetryBusy.value = false
  }
}

let readerMediaReopening = false
/** 重下结束后只重开仍停留在阅读页的同一章；用户已离开就只清掉等待目标。 */
async function reopenReaderAfterMediaRetry() {
  const index = readerMediaRetryChapter.value
  if (index === null || readerMediaReopening || isDownloadRunning(mediaJob.value)) return
  const jobStatus = String(mediaJob.value?.status ?? '')
  if (jobStatus === 'failed' || jobStatus === 'cancelled') {
    readerMediaNotice.value = `重新下载第 ${index + 1} 章失败：${String(mediaJob.value?.error ?? '未知错误').slice(0, 120)}`
    readerMediaRetryChapter.value = null
    return
  }
  if (jobStatus !== 'done') return
  const chapter = chapters.value[index]
  if (!chapter || view.value !== 'reader' || currentChapter.value !== chapter) {
    readerMediaRetryChapter.value = null
    return
  }
  readerMediaReopening = true
  try {
    const page = progress.value?.chapterUrl === chapter.url ? Number(progress.value.position ?? 0) || 0 : 0
    await openChapter(chapter, page, { afterMediaRetry: true })
  } finally {
    readerMediaReopening = false
    readerMediaRetryChapter.value = null
  }
}

/** 按书删除媒体离线文件与索引；文字缓存、书与进度保留。 */
async function deleteMediaDownloaded() {
  const book = currentBook.value as any
  if (!book?.id) return
  mediaDeleteConfirmOpen.value = false
  mediaDeleting.value = true
  try {
    const result: any = await call('deleteMediaDownloads', { bookId: book.id })
    status.value = `已删除 ${result?.removed ?? 0} ${mediaUnit()}离线媒体`
    await loadActiveMedia()
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    mediaDeleting.value = false
  }
}

watch(view, (next) => {
  if (next !== 'reader') flushReadingAnchor()
  if (next !== 'reader' && isReaderFullscreen.value) {
    // 离开阅读页时收回全屏，别把剩下的界面锁在无浏览器边框里。
    void document.exitFullscreen?.().catch(() => {})
  }
  if (next === 'search') {
    if (searchJobId.value) void refreshSearchJob()
  } else {
    stopSearchTimer()
  }
  if (next === 'detail') {
    void loadActiveDownload()
    void loadActiveMedia()
    void loadActiveExport()
  } else {
    stopDownloadTimer()
    stopMediaTimer()
    stopExportTimer()
  }
})

onUnmounted(() => {
  document.documentElement.classList.remove('mo-reading')
  window.removeEventListener('resize', syncHostInset)
  if (systemDarkQuery) systemDarkQuery.removeEventListener('change', onSystemDarkChange)
  if (coarsePointerQuery) coarsePointerQuery.removeEventListener('change', onCoarsePointerChange)
  document.removeEventListener('fullscreenchange', syncReaderFullscreen)
  window.removeEventListener('focus', syncReadingTimer)
  window.removeEventListener('blur', syncReadingTimer)
  window.removeEventListener('pagehide', flushReadingTimer)
  window.removeEventListener('pagehide', flushReaderProgress)
  readingTimer?.stop()
  stopDownloadTimer()
  stopMediaTimer()
  stopExportTimer()
  stopBackupTimer()
  stopWebdavTransferTimer()
  stopSearchTimer()
  stopQrCamera()
  if (settingsPersistTimer) clearTimeout(settingsPersistTimer)
  if (autoScrollTimer) {
    clearInterval(autoScrollTimer)
    autoScrollTimer = undefined
  }
  if (autoTaskTimer) {
    clearInterval(autoTaskTimer)
    autoTaskTimer = undefined
  }
  window.removeEventListener('keydown', onReaderEscape)
  window.removeEventListener('resize', syncViewportWidth)
  document.removeEventListener('focusin', keepPanelFieldVisible)
  clearDialogInert()
  if (panelFocusTimer) clearTimeout(panelFocusTimer)
  document.removeEventListener('visibilitychange', onReaderVisibilityChange)
  document.removeEventListener('visibilitychange', onBundleVisibility)
  window.speechSynthesis?.removeEventListener?.('voiceschanged', loadSpeechVoices)
  clearSpeechVoiceWait()
  stopSpeech()
  if (readerHintTimer) clearTimeout(readerHintTimer)
  releaseKeepAwake()
})

const reviewOpen = ref(false)
const reviewBusy = ref(false)
const reviewRows = ref<Array<{ index: number; count: number; data: string }>>([])
const reviewMessage = ref('')

async function openReview() {
  const book = currentBook.value as any
  if (!book) return
  if (String(book.origin ?? '').startsWith('local')) {
    status.value = '本地书没有段评'
    return
  }
  const chapter = chapters.value[chapterIndex.value]
  if (!chapter) return
  reviewOpen.value = true
  reviewBusy.value = true
  reviewRows.value = []
  reviewMessage.value = ''
  try {
    const result = await call('getReviewSummary', {
      sourceUrl: book.origin,
      bookUrl: book.bookUrl,
      bookName: book.name,
      bookAuthor: book.author,
      chapterUrl: chapter.url,
      chapterTitle: chapter.title,
      chapterIndex: chapter.index ?? chapterIndex.value,
    })
    if (!result?.supported) {
      reviewMessage.value = result?.reason || '该源未配置段评'
    } else {
      const counts = (result.counts ?? {}) as Record<string, number>
      const keys = (result.keys ?? {}) as Record<string, string>
      reviewRows.value = Object.keys(counts)
        .map((key) => Number(key))
        .filter((index) => Number(counts[index]) > 0)
        .sort((a, b) => a - b)
        .map((index) => ({ index, count: Number(counts[index]), data: String(keys[index] ?? '') }))
      if (reviewRows.value.length === 0) reviewMessage.value = '本章没有段评'
    }
  } catch (error) {
    reviewMessage.value = errorText(error)
  } finally {
    reviewBusy.value = false
  }
}

const shelfGroups = computed(() => {
  const groups = new Set<string>()
  for (const group of bookGroups.value) {
    const name = String(group.name ?? '').trim()
    if (name) groups.add(name)
  }
  for (const book of shelfBooks.value) {
    const group = String(book.group ?? '').trim()
    if (group) groups.add(group)
  }
  return [...groups]
})
function sortTime(book: any): number {
  const raw = Number(book?.lastReadAt) || (typeof book?.updatedAt === 'string' ? Date.parse(book.updatedAt) : Number(book?.updatedAt)) || 0
  return Number.isFinite(raw) ? raw : 0
}

/** 书架皮肤（#140）：改设置里的全局字段，切换后立即重排样式。 */
const shelfSkin = computed<ShelfSkin>(() => settings.value.shelfSkin)

const shelfSortedBooks = computed(() => {
  let list = [...shelfBooks.value]
  if (shelfGroup.value) list = list.filter((book) => String(book.group ?? '') === shelfGroup.value)
  if (shelfState.value !== 'all') {
    list = list.filter((book) => {
      const percent = shelfProgress(book)?.percent ?? 0
      if (shelfState.value === 'reading') return Boolean(book.progress) && percent < 100
      if (shelfState.value === 'done') return percent >= 100
      return !book.progress
    })
  }
  const query = shelfQuery.value.trim().toLowerCase()
  if (query) {
    list = list.filter((book) =>
      [book.name, book.author, book.group, book.originName]
        .some((value) => String(value ?? '').toLowerCase().includes(query)),
    )
  }
  if (shelfSort.value === 'name') {
    list.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'zh'))
  } else if (shelfSort.value === 'progress') {
    list.sort((a, b) => Number(b.progress?.chapterIndex ?? -1) - Number(a.progress?.chapterIndex ?? -1))
  } else {
    list.sort((a, b) => sortTime(b) - sortTime(a))
  }
  list.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
  return list
})

/** 书架首屏的「接着读」：优先有进度且能直接读的书。 */
const continueBook = computed(() => {
  const readable = (book: any) => book && !book.localMissing && !book.metadataOnly
  return (
    shelfSortedBooks.value.find((book) => readable(book) && book.progress) ??
    shelfSortedBooks.value.find((book) => readable(book)) ??
    null
  )
})
/** Bento 首屏「在读」：只取有进度、未读完的书，横向露 2.5 本。 */
const bentoInProgress = computed(() =>
  [...shelfBooks.value]
    .filter((book) => book.progress && (shelfProgress(book)?.percent ?? 0) < 100)
    .sort((a, b) => sortTime(b) - sortTime(a)),
)
const shelfStateCounts = computed(() => {
  let reading = 0
  let unread = 0
  let done = 0
  for (const book of shelfBooks.value) {
    const percent = shelfProgress(book)?.percent ?? 0
    if (percent >= 100) done += 1
    else if (book.progress) reading += 1
    else unread += 1
  }
  return { all: shelfBooks.value.length, reading, unread, done }
})
const shelfStateTabs = computed(() => [
  { key: 'all', label: '全部', count: shelfStateCounts.value.all },
  { key: 'reading', label: '在读', count: shelfStateCounts.value.reading },
  { key: 'unread', label: '未读', count: shelfStateCounts.value.unread },
  { key: 'done', label: '已读', count: shelfStateCounts.value.done },
])
const selectedBookCount = computed(() => selectedBookIds.value.size)
const allShelfSelected = computed(
  () => shelfBooks.value.length > 0 && shelfBooks.value.every((book) => selectedBookIds.value.has(book.id)),
)

function coverStyle(book: any) {
  const name = String(book?.name ?? '')
  let hash = 0
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  const hue = hash % 360
  return {
    background: `linear-gradient(150deg, hsl(${hue} 24% 44%), hsl(${(hue + 46) % 360} 26% 26%))`,
  }
}

/** 加载失败的封面 URL(本次会话内记住):失败后隐藏 img,显示书名首字兜底,不再露破图图标。 */
const failedCoverUrls = ref<Set<string>>(new Set())
function coverFailed(url?: string | null): boolean {
  return Boolean(url) && failedCoverUrls.value.has(String(url))
}
function markCoverFailed(url?: string | null): void {
  if (!url) return
  const key = String(url)
  if (failedCoverUrls.value.has(key)) return
  const next = new Set(failedCoverUrls.value)
  next.add(key)
  failedCoverUrls.value = next
}

async function importSources() {
  if (!importText.value.trim()) return
  busy.value = true
  importMessage.value = ''
  try {
    const result = await call('importSources', { payload: importText.value })
    const failures = (result.errors ?? []).map((item: any) => item.message).filter(Boolean)
    importMessage.value =
      `导入 ${result.total} 条：新增 ${result.added}，更新 ${result.updated}` +
      (failures.length ? `，失败 ${failures.length} 条：${failures.join('；')}` : '')
    importText.value = ''
    await refresh()
  } catch (error) {
    importMessage.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function onImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    importText.value = await file.text()
    await importSources()
  } catch (error) {
    importMessage.value = errorText(error)
  } finally {
    input.value = ''
  }
}

async function loadDictRules() {
  try {
    const result = await call('listDictRules')
    dictRules.value = result?.rules ?? []
  } catch (error) {
    dictMessage.value = `字典加载失败：${errorText(error)}`
  }
}

function beginDictEdit(rule?: any) {
  const draft = rule
    ? JSON.parse(JSON.stringify(rule))
    : { name: '', url: '', rule: '', group: '', enabled: true, header: '' }
  if (draft.header && typeof draft.header !== 'string') draft.header = JSON.stringify(draft.header)
  dictEditing.value = draft
  dictMessage.value = ''
}

async function saveDict() {
  if (!dictEditing.value) return
  busy.value = true
  try {
    await call('saveDictRule', { rule: { ...dictEditing.value } })
    dictEditing.value = null
    await loadDictRules()
    dictMessage.value = '字典已保存'
  } catch (error) {
    dictMessage.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function toggleDictRule(rule: any) {
  try {
    await call('saveDictRule', { rule: { ...rule, enabled: rule.enabled === false } })
    await loadDictRules()
  } catch (error) {
    dictMessage.value = errorText(error)
  }
}

async function removeDictRule(rule: any) {
  try {
    await call('deleteDictRules', { ids: [rule.id] })
    dictResults.value = dictResults.value.filter((item) => item.id !== rule.id)
    if (dictActiveTab.value === rule.id) dictActiveTab.value = dictResults.value[0]?.id ?? ''
    await loadDictRules()
  } catch (error) {
    dictMessage.value = errorText(error)
  }
}

async function moveDictRule(rule: any, delta: number) {
  const list = dictRules.value
  const index = list.findIndex((item) => item.id === rule.id)
  const target = index + delta
  if (index < 0 || target < 0 || target >= list.length) return
  const current = list[index]
  const other = list[target]
  const swap = swapDictOrder(current, other, index, target)
  try {
    await call('saveDictRule', { rule: { ...current, customOrder: swap.currentOrder } })
    await call('saveDictRule', { rule: { ...other, customOrder: swap.otherOrder } })
    await loadDictRules()
  } catch (error) {
    dictMessage.value = errorText(error)
  }
}

async function importDicts() {
  if (!dictImportText.value.trim()) return
  busy.value = true
  dictMessage.value = ''
  try {
    const result = await call('importDictRules', { payload: dictImportText.value })
    dictMessage.value =
      `导入 ${result.total} 条：新增 ${result.added}，更新 ${result.updated}` +
      (result.errors?.length ? `，失败 ${result.errors.length}（${result.errors[0].message}）` : '')
    dictImportText.value = ''
    await loadDictRules()
  } catch (error) {
    dictMessage.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function onImportDictFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  try {
    dictImportText.value = await file.text()
    await importDicts()
  } catch (error) {
    dictMessage.value = errorText(error)
  } finally {
    input.value = ''
  }
}

async function exportDicts() {
  try {
    const rules = await call('exportDictRules')
    if (!Array.isArray(rules) || rules.length === 0) {
      dictMessage.value = '还没有字典，先新增或导入'
      return
    }
    const suffix = new Date().toISOString().slice(0, 10)
    downloadJson(`mo-reader-dicts-${suffix}.json`, rules)
    dictMessage.value = `已导出 ${rules.length} 条字典`
  } catch (error) {
    dictMessage.value = errorText(error)
  }
}

/** 单本字典查询：把 Remote 的错误统一成 Error，交给 lookupAll 做隔离。 */
function lookupOne(ruleId: string, key: string) {
  return call('lookupDict', { ruleId, key }).catch((error: unknown) => {
    throw new Error(errorText(error))
  })
}

async function runDictLookup() {
  const key = dictQuery.value.trim()
  if (!key) {
    dictMessage.value = '请输入要查的词'
    return
  }
  const enabled = enabledDictRules(dictRules.value)
  if (enabled.length === 0) {
    dictMessage.value = '还没有可用的字典'
    return
  }
  dictTrialBusy.value = true
  dictMessage.value = ''
  try {
    dictResults.value = await lookupAll(enabled, key, lookupOne)
    dictActiveTab.value = dictResults.value[0]?.id ?? ''
  } catch (error) {
    dictMessage.value = errorText(error)
  } finally {
    dictTrialBusy.value = false
  }
}

async function writeClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
}

async function copyDictResult(result: DictResult) {
  if (!result?.text) return
  try {
    await writeClipboard(result.text)
    dictMessage.value = `已复制「${result.name}」的释义`
  } catch (error) {
    dictMessage.value = `复制失败：${errorText(error)}`
  }
}

function openDictResult(result: DictResult) {
  if (result?.url) window.open(result.url, '_blank', 'noopener')
}

/** 阅读页长按选词：打开查词面板，有启用字典时立即并发查询。 */
function onReaderSelect(payload: any) {
  if (readerKind.value !== 'text') return
  dictPanelOpen.value = true
  dictPanelText.value = String(payload?.text || '').trim()
  dictPanelLine.value = String(payload?.line || '').trim()
  dictPanelFallback.value = Boolean(payload?.fallback)
  dictPanelError.value = ''
  dictPanelCopied.value = ''
  dictPanelResults.value = []
  dictPanelActive.value = ''
  if (!dictPanelText.value) {
    dictPanelError.value = '没有选中文字，请输入要查的词'
    return
  }
  void runReaderLookup()
}

async function runReaderLookup() {
  const key = dictPanelText.value.trim()
  dictPanelCopied.value = ''
  dictPanelError.value = ''
  if (!key) {
    dictPanelError.value = '请输入要查的词'
    return
  }
  const enabled = enabledDictRules(dictRules.value)
  if (enabled.length === 0) {
    dictPanelResults.value = []
    dictPanelActive.value = ''
    return
  }
  const token = ++dictPanelToken
  dictPanelBusy.value = true
  try {
    const results = await lookupAll(enabled, key, lookupOne)
    if (token !== dictPanelToken) return
    dictPanelResults.value = results
    dictPanelActive.value = results[0]?.id ?? ''
  } catch (error) {
    if (token === dictPanelToken) dictPanelError.value = errorText(error)
  } finally {
    if (token === dictPanelToken) dictPanelBusy.value = false
  }
}

function closeReaderDict() {
  dictPanelOpen.value = false
  dictPanelToken += 1
  dictPanelBusy.value = false
}

/** 阅读页拖选结束：把选区浮条摆到选区上方，滚出屏幕就收起来。 */
function onReaderSelection(payload: any) {
  if (!payload || !Array.isArray(payload.ranges) || payload.ranges.length === 0) {
    markBar.value = null
    return
  }
  markBar.value = payload
  markNotice.value = ''
  dictPanelOpen.value = false
}

const markBarStyle = computed(() => {
  const bar = markBar.value
  if (!bar) return {}
  const width = 316
  const left = Math.max(10, Math.min(window.innerWidth - width - 10, bar.rect.x + bar.rect.width / 2 - width / 2))
  const top = Math.max(60, bar.rect.y - 54)
  return { left: `${left}px`, top: `${top}px`, width: `${width}px` }
})

function dismissMarkBar() {
  window.getSelection()?.removeAllRanges()
  markBar.value = null
  markNotice.value = ''
}

function markAnchor(payload: NonNullable<typeof markBar.value>) {
  const ranges = payload.ranges.map((range) => ({
    paragraphIndex: Math.max(0, Math.trunc(Number(range.paragraphIndex) || 0)),
    start: Math.max(0, Math.trunc(Number(range.start) || 0)),
    end: Math.max(0, Math.trunc(Number(range.end) || 0)),
  }))
  const first = ranges[0]
  return {
    chapterIndex: Math.max(0, Math.trunc(Number(payload.chapterIndex) || 0)),
    paragraphIndex: first.paragraphIndex,
    start: first.start,
    end: first.end,
    ranges,
  }
}

async function saveSelectionMark(type: 'underline' | 'note', content = '') {
  const payload = markBar.value
  if (!payload || !currentBook.value?.id) return
  const quote = String(payload.text || '').trim().slice(0, 500)
  if (!quote) return
  try {
    await call('saveNote', {
      bookId: currentBook.value.id,
      chapterIndex: Number(payload.chapterIndex) || 0,
      chapterTitle: currentChapter.value?.title ?? '',
      chapterUrl: currentChapter.value?.url ?? '',
      page: initialPage.value,
      type,
      quote,
      content,
      anchor: markAnchor(payload),
    })
    await loadNotes()
    markBar.value = null
    markNote.value = null
    markNoteText.value = ''
    window.getSelection()?.removeAllRanges()
    status.value = type === 'underline' ? '已划线' : '笔记已保存'
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

function openMarkNote() {
  const payload = markBar.value
  if (!payload) return
  markNote.value = { quote: String(payload.text || '').trim(), anchor: markAnchor(payload) }
  markNoteText.value = ''
  markNoteBusy.value = false
}

async function saveMarkNote() {
  if (!markNote.value) return
  markNoteBusy.value = true
  try {
    await saveSelectionMark('note', markNoteText.value.trim())
  } finally {
    markNoteBusy.value = false
  }
}

function lookupMarked() {
  const payload = markBar.value
  if (!payload) return
  onReaderSelect({
    text: String(payload.text || '').trim().slice(0, 40),
    line: payload.line,
  })
  markBar.value = null
  window.getSelection()?.removeAllRanges()
}

async function copyMarked() {
  const text = String(markBar.value?.text || '')
  if (!text) return
  try {
    await writeClipboard(text)
    markNotice.value = '已复制'
    status.value = '已复制选中文字'
  } catch (error) {
    markNotice.value = `复制失败：${errorText(error)}`
  }
}

async function copyReaderDict(result: DictResult) {
  if (!result?.text) return
  try {
    await writeClipboard(result.text)
    dictPanelCopied.value = `已复制「${result.name}」`
  } catch (error) {
    dictPanelError.value = `复制失败：${errorText(error)}`
  }
}

/** 没有可用字典时，把读者带到「书源 → 字典规则」。 */
function openDictManage() {
  closeReaderDict()
  view.value = 'sources'
  nextTick(() => dictCardRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
}

async function toggleSource(source: any) {
  try {
    const result = await call('saveSource', {
      source: { ...source, enabled: source.enabled === false },
    })
    Object.assign(source, result.source)
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

function removeSource(source: any) {
  const name = source?.bookSourceName || source?.bookSourceUrl || '这个书源'
  requestConfirm({
    kind: 'source',
    title: '删除书源',
    message: `确定删除书源「${name}」吗？删除后需要重新导入才能使用。`,
    confirmText: '删除书源',
    source,
  })
}

function toggleSelectSource(source: any) {
  const next = new Set(selectedSourceIds.value)
  if (next.has(source.id)) next.delete(source.id)
  else next.add(source.id)
  selectedSourceIds.value = next
}

function toggleSelectPage() {
  const next = new Set(selectedSourceIds.value)
  if (allPageSelected.value) {
    for (const source of pagedSources.value) next.delete(source.id)
  } else {
    for (const source of pagedSources.value) next.add(source.id)
  }
  selectedSourceIds.value = next
}

async function batchSetEnabled(enabled: boolean) {
  const ids = [...selectedSourceIds.value]
  if (ids.length === 0) return
  busy.value = true
  try {
    const result = await call('setSourcesEnabled', { ids, enabled })
    selectedSourceIds.value = new Set()
    await refresh()
    status.value = `已${enabled ? '启用' : '禁用'} ${result.updated} 个书源`
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    busy.value = false
  }
}

function sourceNameOf(url: string): string {
  return sources.value.find((source) => source.bookSourceUrl === url)?.bookSourceName || url
}

function safeFileName(value: string): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned.slice(0, 40) || 'source'
}

function exportStamp(): string {
  return new Date().toISOString().slice(0, 10)
}

async function exportSource(source: any) {
  try {
    const result = await call('exportSources', { ids: [source.id] })
    downloadJson(
      `mo-reader-source-${safeFileName(source.bookSourceName || 'source')}-${exportStamp()}.json`,
      JSON.parse(result.json),
    )
    sourceMessage.value = `已导出「${source.bookSourceName || '书源'}」`
  } catch (error) {
    sourceMessage.value = errorText(error)
  }
}

async function exportSelectedSources() {
  const ids = [...selectedSourceIds.value]
  if (ids.length === 0) return
  try {
    const result = await call('exportSources', { ids })
    downloadJson(`mo-reader-sources-${exportStamp()}.json`, JSON.parse(result.json))
    sourceMessage.value = `已导出 ${result.count} 个书源`
  } catch (error) {
    sourceMessage.value = errorText(error)
  }
}

async function createSourceGroup() {
  const name = newSourceGroupName.value.trim()
  if (!name) return
  try {
    const result = await call('saveSourceGroup', { name })
    sourceGroupEntities.value = result?.groups ?? []
    sourceGroupDrafts.value = Object.fromEntries(sourceGroupEntities.value.map((group: any) => [group.id, group.name]))
    newSourceGroupName.value = ''
    sourceGroupNotice.value = `已新建分组「${name}」`
    await refresh()
  } catch (error) {
    sourceGroupNotice.value = errorText(error)
  }
}

async function saveSourceGroupRow(group: any) {
  const name = String(sourceGroupDrafts.value[group.id] ?? group.name ?? '').trim()
  try {
    const result = await call('saveSourceGroup', { id: group.id, name, order: group.order })
    sourceGroupEntities.value = result?.groups ?? []
    sourceGroupDrafts.value = Object.fromEntries(sourceGroupEntities.value.map((item: any) => [item.id, item.name]))
    sourceGroupNotice.value = `已保存分组「${name}」`
    await refresh()
  } catch (error) {
    sourceGroupNotice.value = errorText(error)
  }
}

/** 分组改名草稿是否与已存值不同:只有改过才显示「保存」,避免每行常驻四个按钮。 */
function sourceGroupDirty(group: any): boolean {
  return String(sourceGroupDrafts.value[group.id] ?? '').trim() !== String(group.name ?? '').trim()
}
const dirtySourceGroups = computed(() => sourceGroupEntities.value.filter((group) => sourceGroupDirty(group)))
async function saveAllSourceGroups() {
  const dirty = dirtySourceGroups.value
  if (!dirty.length) return
  try {
    let result: any = null
    for (const group of dirty) {
      const name = String(sourceGroupDrafts.value[group.id] ?? group.name ?? '').trim()
      result = await call('saveSourceGroup', { id: group.id, name, order: group.order })
    }
    sourceGroupEntities.value = result?.groups ?? []
    sourceGroupDrafts.value = Object.fromEntries(sourceGroupEntities.value.map((item: any) => [item.id, item.name]))
    sourceGroupNotice.value = `已保存 ${dirty.length} 个分组`
    await refresh()
  } catch (error) {
    sourceGroupNotice.value = errorText(error)
  }
}

async function removeSourceGroup(group: any) {
  try {
    const result = await call('removeSourceGroup', { id: group.id })
    sourceGroupEntities.value = result?.groups ?? []
    sourceGroupDrafts.value = Object.fromEntries(sourceGroupEntities.value.map((item: any) => [item.id, item.name]))
    sourceGroupNotice.value = `已删除分组「${group.name}」，书源回到未分组`
    await refresh()
  } catch (error) {
    sourceGroupNotice.value = errorText(error)
  }
}

async function moveSourceGroup(index: number, delta: number) {
  const target = index + delta
  if (target < 0 || target >= sourceGroupEntities.value.length) return
  const list = [...sourceGroupEntities.value]
  const [item] = list.splice(index, 1)
  list.splice(target, 0, item)
  try {
    const result = await call('reorderSourceGroups', { ids: list.map((group: any) => group.id) })
    sourceGroupEntities.value = result?.groups ?? []
    sourceGroupNotice.value = '分组顺序已保存'
  } catch (error) {
    sourceGroupNotice.value = errorText(error)
  }
}

/** 批量开启/关闭发现的入口：逐条走现有 saveSource，保留其余字段。 */
async function batchSetExplore(enabled: boolean) {
  const ids = [...selectedSourceIds.value]
  if (!ids.length) return
  busy.value = true
  let ok = 0
  try {
    for (const id of ids) {
      const source = sources.value.find((item) => item.id === id)
      if (!source) continue
      try {
        await call('saveSource', { source: { ...source, enabledExplore: enabled } })
        ok += 1
      } catch {
        // 单条失败继续，最后报成功数
      }
    }
    await refresh()
    sourceMessage.value = `已${enabled ? '开启' : '关闭'} ${ok}/${ids.length} 个书源的发现`
  } catch (error) {
    sourceMessage.value = errorText(error)
  } finally {
    busy.value = false
  }
}

/** 单条书源先进编辑器核对再保存；数组仍走批量导入并逐条报错。 */
async function openParsedSource(parsed: unknown, prefix: string) {
  if (Array.isArray(parsed)) {
    importText.value = JSON.stringify(parsed)
    await importSources()
    return importMessage.value || `${prefix}：已导入`
  }
  beginEdit(parsed)
  const name = String((parsed as Record<string, unknown>)?.bookSourceName ?? '未命名书源')
  return `${prefix}：已打开「${name}」编辑器，检查后点保存`
}

async function importSourceJs() {
  sourceJsMessage.value = ''
  try {
    const parsed = parseSourceJs(sourceJsText.value)
    sourceJsMessage.value = await openParsedSource(parsed, 'JS 导入')
    sourceJsText.value = ''
  } catch (error) {
    sourceJsMessage.value = errorText(error)
  }
}

async function importQrText(text: string) {
  try {
    const payload = parseQrSource(text)
    if (payload.kind === 'url') {
      importText.value = payload.value
      await importSources()
      qrStatus.value = importMessage.value || '导入完成'
    } else {
      qrStatus.value = await openParsedSource(payload.value, '扫码导入')
    }
    closeQrImport(false)
  } catch (error) {
    qrStatus.value = errorText(error)
  }
}

function stopQrCamera() {
  if (qrTimer) clearInterval(qrTimer)
  qrTimer = null
  for (const track of qrStream?.getTracks() ?? []) track.stop()
  qrStream = null
}

async function startQrCamera() {
  if (!navigator.mediaDevices?.getUserMedia || !qrVideo.value) {
    qrStatus.value = '当前环境没有相机，改用「选二维码图片」'
    return
  }
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    qrVideo.value.srcObject = qrStream
    await qrVideo.value.play()
    qrStatus.value = '把二维码放进取景框'
    qrTimer = setInterval(scanQrFrame, 350)
  } catch (error) {
    qrStatus.value = `相机打不开：${errorText(error)}；可以改用「选二维码图片」`
  }
}

function scanQrFrame() {
  const video = qrVideo.value
  const canvas = qrCanvas.value
  if (!video || !canvas || video.readyState < 2) return
  const width = video.videoWidth
  const height = video.videoHeight
  if (!width || !height) return
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return
  context.drawImage(video, 0, 0, width, height)
  const data = context.getImageData(0, 0, width, height)
  const code = jsQR(data.data, data.width, data.height)
  if (code?.data) void importQrText(code.data)
}

async function onQrImagePicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const bitmap = await createImageBitmap(file)
    const canvas = qrCanvas.value ?? document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法读取图片')
    context.drawImage(bitmap, 0, 0)
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height)
    const code = jsQR(data.data, data.width, data.height)
    if (!code?.data) throw new Error('图片里没有识别到二维码')
    await importQrText(code.data)
  } catch (error) {
    qrStatus.value = errorText(error)
  }
}

async function openQrImport() {
  qrOpen.value = true
  qrStatus.value = ''
  await startQrCamera()
}

function closeQrImport(reset = true) {
  stopQrCamera()
  qrOpen.value = false
  if (reset) qrStatus.value = ''
}

async function shareSource(source: any) {
  try {
    const result = await call('exportSources', { ids: [source.id] })
    const json = result.json
    if (navigator.share) {
      await navigator.share({ title: `书源 ${source.bookSourceName || ''}`, text: json })
      sourceMessage.value = '已打开系统分享'
      return
    }
    await writeClipboard(json)
    sourceMessage.value = '已复制书源 JSON'
  } catch (error) {
    if ((error as { name?: string })?.name === 'AbortError') return
    sourceMessage.value = errorText(error)
  }
}

/** 在线可达性：只查地址能不能打开，与静态结构检查（checkReport）分开显示。 */
async function runOnlineSourceCheck() {
  const list = onlineCheckTargets.value
  if (list.length === 0) {
    sourceMessage.value = '没有可检查的地址'
    return
  }
  const scope = selectedCount.value > 0 ? 'selected' : 'page'
  const urls = list.map((source) => String(source.bookSourceUrl).trim())
  onlineCheckBusy.value = true
  try {
    const result = await call('checkSources', { urls })
    const results = result.results as Array<{
      url: string
      ok: boolean
      status: number | null
      elapsedMs: number
      error: string
    }>
    const ok = results.filter((item) => item.ok).length
    onlineCheckReport.value = { scope, total: results.length, ok, results }
    sourceMessage.value = `在线可达 ${ok}/${results.length}`
  } catch (error) {
    sourceMessage.value = errorText(error)
  } finally {
    onlineCheckBusy.value = false
  }
}

function runSourceCheck() {
  const list = filteredSortedSources.value
  const problems: Array<{ name: string; message: string }> = []
  for (const source of list) {
    const messages: string[] = []
    if (!source.bookSourceUrl) messages.push('缺少地址')
    if (!source.bookSourceName) messages.push('缺少名称')
    if (!source.searchUrl && !source.ruleSearch?.bookList) messages.push('缺少搜索地址/规则')
    if (!source.ruleToc?.chapterList) messages.push('缺少目录规则')
    if (!source.ruleContent?.content) messages.push('缺少正文规则')
    if (messages.length > 0) {
      problems.push({ name: source.bookSourceName || source.bookSourceUrl, message: messages.join('、') })
    }
  }
  checkReport.value = { total: list.length, ok: list.length - problems.length, problems }
  status.value = `检查 ${list.length} 个：通过 ${list.length - problems.length}，问题 ${problems.length}`
}

function beginEdit(source: any) {
  editing.value = JSON.parse(JSON.stringify(source))
  editingJson.value = JSON.stringify(source, null, 2)
  debugResult.value = null
  debugInput.value = ''
}

async function saveEditing() {
  if (!editing.value) return
  try {
    const parsed = JSON.parse(editingJson.value)
    const merged = {
      ...parsed,
      bookSourceName: editing.value.bookSourceName,
      bookSourceUrl: editing.value.bookSourceUrl,
      bookSourceGroup: editing.value.bookSourceGroup,
      bookSourceType: editing.value.bookSourceType,
      enabled: editing.value.enabled,
      enabledExplore: editing.value.enabledExplore,
    }
    const result = await call('saveSource', { source: merged })
    editing.value = JSON.parse(JSON.stringify(result.source))
    editingJson.value = JSON.stringify(result.source, null, 2)
    await refresh()
    status.value = '书源已保存'
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

async function runDebug() {
  if (!editing.value) return
  debugBusy.value = true
  debugResult.value = null
  try {
    const args: any = { sourceUrl: editing.value.bookSourceUrl, type: debugType.value }
    const input = debugInput.value.trim()
    if (debugType.value === 'search') args.key = input || '测试'
    else if (input) args.url = input
    debugResult.value = await call('debugSource', args)
  } catch (error) {
    debugResult.value = { kind: debugType.value, error: { message: errorText(error), stack: '' } }
  } finally {
    debugBusy.value = false
  }
}

function debugText(value: unknown, limit = 20000): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  if (!text) return ''
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断）` : text
}

function debugErrorText(error: any): string {
  if (!error) return ''
  return typeof error === 'string' ? error : error.message || ''
}

function debugCountText(result: any): string {
  const kind = result?.kind || result?.type
  const count = result?.count ?? 0
  if (kind === 'search' || kind === 'explore') return `命中 ${count}`
  if (kind === 'toc') return `章节 ${count}`
  return `条目 ${count}`
}

/** 结果按「书名 + 作者」合并；服务端已合并时这里幂等兜底，老服务端也不重复。 */
function mergeSearchList(list: any[]): any[] {
  if (!Array.isArray(list) || !list.length) return []
  return dedupeSearchResults(list) as any[]
}

/** 失败项去重键：优先用书源 URL，缺 URL 时退回源名 + 错误文案。 */
function failureKey(item: any): string {
  const url = String(item?.bookSourceUrl ?? '').trim()
  if (url) return url
  return `${String(item?.sourceName ?? '').trim()}\u0000${String(item?.error ?? item?.message ?? '').trim()}`
}

/** 合并两份失败清单：按书源去重，新错误覆盖旧错误，顺序沿用原清单。 */
function mergeFailureLists(base: any[], incoming: any[]): any[] {
  const result: any[] = []
  const indexByKey = new Map<string, number>()
  for (const item of [...base, ...incoming]) {
    const key = failureKey(item)
    const index = indexByKey.get(key)
    if (index === undefined) {
      indexByKey.set(key, result.length)
      result.push(item)
    } else {
      result[index] = item
    }
  }
  return result
}

/** 轮询文案（#227）：改用户语言「正在 N 个书源里找…已找到 K 本」，失败源不打扰（细节收进 title）。 */
function searchProgressText(job: any): string {
  const done = Number(job?.doneSources) || 0
  const total = Number(job?.totalSources) || 0
  const failed = Array.isArray(job?.failures) ? job.failures.length : 0
  // 「已得」普通搜索取服务端去重后的书目数；重试作业只含失败源，取并入后展示的书目数。
  const found = Number(job?.bookCount)
  const count = searchMergeMode.value
    ? books.value.length
    : Number.isFinite(found)
      ? found
      : books.value.length
  if (done < total) return `正在 ${total} 个书源里找…已找到 ${count} 本`
  return failed > 0 ? `搜完了 · 已找到 ${count} 本（${failed} 个源没响应）` : `搜完了 · 已找到 ${count} 本`
}

function rememberSearchJob(jobId: string) {
  try {
    localStorage.setItem(SEARCH_JOB_KEY, jobId)
  } catch {
    // 隐私模式下 localStorage 可能不可用
  }
}

function forgetSearchJob() {
  try {
    localStorage.removeItem(SEARCH_JOB_KEY)
  } catch {
    // 隐私模式下 localStorage 可能不可用
  }
}

function storedSearchJobId(): string {
  try {
    return localStorage.getItem(SEARCH_JOB_KEY) || ''
  } catch {
    return ''
  }
}

function stopSearchTimer() {
  if (searchPollTimer) {
    clearInterval(searchPollTimer)
    searchPollTimer = null
  }
}

/** 作业进行中且停留在搜索页时每 500ms 拉一次快照；离开搜索页或作业结束就停。 */
function syncSearchTimer() {
  const running = searchJob.value?.status === 'running'
  if (!running || view.value !== 'search') {
    stopSearchTimer()
    return
  }
  if (!searchPollTimer) searchPollTimer = setInterval(() => void refreshSearchJob(), 500)
}

/** 用服务端快照更新界面：普通搜索覆盖书目；重试时把失败源的新结果并入已有书目。 */
function applySearchSnapshot(snapshot: any) {
  if (!snapshot) return
  searchJob.value = snapshot
  const key = String(snapshot.key ?? searchKey.value ?? '').trim()
  const incoming = mergeSearchList(snapshot.books ?? [])
  let list = searchMergeMode.value ? mergeSearchList([...searchMergeBase.value, ...incoming]) : incoming
  if (searchExact.value) list = list.filter((book: any) => String(book.name ?? '').trim() === key)
  books.value = list
  const failures = Array.isArray(snapshot.failures) ? snapshot.failures : []
  // 取消重试时还没轮到的失败源不在快照里；并入重试前的清单，之后仍可再点重试。
  searchErrors.value =
    searchMergeMode.value && snapshot.status === 'cancelled'
      ? mergeFailureLists(searchBaseFailures.value, failures)
      : failures
  searchSkipped.value = Array.isArray(snapshot.skippedSources) ? snapshot.skippedSources : []
  searching.value = snapshot.status === 'running'
  if (snapshot.status === 'running') {
    searchFinished.value = false
    status.value = searchProgressText(snapshot)
    return
  }
  stopSearchTimer()
  if (snapshot.status === 'cancelled' || snapshot.cancelled === true) {
    searchFinished.value = false
    searchFailure.value = ''
    status.value = searchMergeMode.value ? '已取消重试' : '已取消搜索'
    forgetSearchJob()
    return
  }
  if (snapshot.status === 'failed') {
    searchFinished.value = false
    searchFailure.value = snapshot.error || snapshot.stageText || '搜索已中断'
    setErrorStatus(searchFailure.value)
    forgetSearchJob()
    return
  }
  if (snapshot.status === 'done') {
    searchFinished.value = true
    searchFailure.value = ''
    status.value = `搜索到 ${books.value.length} 本，失败 ${searchErrors.value.length} 个源`
    rememberSearch(key)
    forgetSearchJob()
  }
}

async function refreshSearchJob(jobId = searchJobId.value) {
  if (!jobId) return
  try {
    const snapshot: any = await call('getSearchJob', { jobId })
    if (searchJobId.value !== jobId) return
    if (!snapshot) {
      // 下一次搜索会清掉上一份终态快照；此时安静回到空闲态。
      stopSearchTimer()
      searchJob.value = null
      searchJobId.value = ''
      searching.value = false
      forgetSearchJob()
      return
    }
    applySearchSnapshot(snapshot)
    syncSearchTimer()
  } catch (error) {
    if (searchJobId.value !== jobId) return
    stopSearchTimer()
    searching.value = false
    searchFailure.value = readableNetworkError(errorText(error))
    setErrorStatus(searchFailure.value)
  }
}

async function search() {
  const key = searchKey.value.trim()
  if (!key) return
  stopSearchTimer()
  // 上一次作业还在跑就先取消，避免新搜索开始时旧作业仍在占用书源。
  if (searchJobId.value && searchJob.value?.status === 'running') {
    try {
      await call('cancelSearchJob', { jobId: searchJobId.value })
    } catch {
      // 取消失败不阻塞新搜索
    }
  }
  searchJobId.value = ''
  searchJob.value = null
  searchFinished.value = false
  searchFailure.value = ''
  searching.value = true
  books.value = []
  searchErrors.value = []
  // 新的一次普通搜索回到覆盖模式：不保留上一次重试的合并基数与展开状态。
  searchMergeMode.value = false
  searchMergeBase.value = []
  searchBaseFailures.value = []
  searchFailuresOpen.value = false
  searchSkipped.value = []
  status.value = '搜索中…'
  try {
    const args: any = { key }
    if (scopedSourceUrls.value) args.scope = [...scopedSourceUrls.value]
    const started: any = await call('startSearch', args)
    const jobId = String(started?.jobId || '')
    if (!jobId) throw new Error('搜索作业没有返回作业号')
    searchJobId.value = jobId
    rememberSearchJob(jobId)
    await refreshSearchJob(jobId)
    syncSearchTimer()
  } catch (error) {
    searching.value = false
    searchFailure.value = readableNetworkError(errorText(error))
    setErrorStatus(searchFailure.value)
  }
}

/** 重试失败源：只把失败清单里还有 bookSourceUrl 的源重新起一个作业，结果去重并入当前列表。 */
async function retryFailedSources() {
  if (searching.value) return
  const urls = [...retryableSourceUrls.value]
  if (!urls.length) return
  const key = String(searchJob.value?.key ?? searchKey.value ?? '').trim()
  if (!key) return
  stopSearchTimer()
  // 上一次作业仍在跑就先取消，避免新旧作业同时占用书源。
  if (searchJobId.value && searchJob.value?.status === 'running') {
    try {
      await call('cancelSearchJob', { jobId: searchJobId.value })
    } catch {
      // 取消失败不阻塞重试
    }
  }
  searchMergeMode.value = true
  searchMergeBase.value = books.value.slice()
  searchBaseFailures.value = searchErrors.value.slice()
  searchFailuresOpen.value = true
  searchSkipped.value = []
  searchJobId.value = ''
  searchJob.value = null
  searchFinished.value = false
  searchFailure.value = ''
  searching.value = true
  searchErrors.value = []
  status.value = `重试 ${urls.length} 个失败源…`
  try {
    const started: any = await call('startSearch', { key, sourceUrls: urls })
    const jobId = String(started?.jobId || '')
    if (!jobId) throw new Error('搜索作业没有返回作业号')
    searchJobId.value = jobId
    rememberSearchJob(jobId)
    await refreshSearchJob(jobId)
    syncSearchTimer()
  } catch (error) {
    searching.value = false
    searchMergeMode.value = false
    searchMergeBase.value = []
    searchErrors.value = searchBaseFailures.value.slice()
    searchFailuresOpen.value = true
    searchFailure.value = readableNetworkError(errorText(error))
    setErrorStatus(searchFailure.value)
  }
}

/** 重试当前搜索：作业还在跑就只重新拉快照，否则按当前关键词与范围重搜。 */
function retrySearch() {
  if (searchJobId.value && searchJob.value?.status === 'running') {
    void refreshSearchJob()
    return
  }
  void search()
}

/** 取消搜索：中断在途请求、停掉未开始的源，并保留已得书目。 */
async function cancelSearch() {
  const jobId = searchJobId.value
  if (!jobId || !searching.value) return
  stopSearchTimer()
  searching.value = false
  searchFinished.value = false
  searchFailure.value = ''
  status.value = searchMergeMode.value ? '已取消重试' : '已取消搜索'
  try {
    const snapshot: any = await call('cancelSearchJob', { jobId })
    if (searchJobId.value !== jobId) return
    if (snapshot) applySearchSnapshot(snapshot)
    else forgetSearchJob()
  } catch {
    // 服务端不可达时也不该卡在「搜索中」，界面已经回到空闲态。
  }
}

/** 关页重开：按持久化的作业号接回，进行中继续轮询，终态直接展示。 */
async function restoreSearchJob() {
  const jobId = storedSearchJobId()
  if (!jobId) return
  searchJobId.value = jobId
  await refreshSearchJob(jobId)
  const snapshot = searchJob.value
  if (!snapshot) {
    forgetSearchJob()
    return
  }
  if (!searchKey.value) searchKey.value = String(snapshot.key || '')
  syncSearchTimer()
}

function rememberSearch(key: string) {
  const next = [key, ...searchHistory.value.filter((item) => item !== key)].slice(0, 10)
  searchHistory.value = next
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next))
  } catch {
    // 隐私模式下 localStorage 可能不可用
  }
}

function useHistory(key: string) {
  searchKey.value = key
  void search()
}

function openExplore() {
  openSeq += 1
  view.value = 'explore'
  void loadExploreGroups()
}

async function loadExploreGroups(force = false) {
  if (exploreLoading.value) return
  if (!force && exploreGroups.value.length) return
  exploreLoading.value = true
  exploreVisibleCount.value = EXPLORE_SOURCE_PAGE
  if (force) exploreGroups.value = []
  exploreActive.value = null
  exploreBooks.value = []
  explorePage.value = 0
  exploreHasMore.value = false
  exploreError.value = ''
  try {
    const result = await call('listExploreSources')
    const list: any[] = result?.sources ?? []
    exploreSources.value = list
    const settled = await Promise.allSettled(
      list.map(async (source) => {
        const res = await call('getExploreCategories', { sourceUrl: source.bookSourceUrl })
        return { source, categories: res?.categories ?? [], error: '' }
      }),
    )
    const mapped = settled.map((item, index) => {
      if (item.status === 'fulfilled') {
        const value: any = item.value
        // 旧 <js> 源按行解析时会把标签/原始地址当分类名，展示前再兜底过滤一次。
        const categories = (value.categories ?? []).filter(
          (category: any) => !/^https?:\/\//i.test(String(category?.name ?? '').trim()),
        )
        return { ...value, categories }
      }
      const source = list[index]
      return {
        source,
        categories: [],
        error: `${source?.bookSourceName || source?.bookSourceUrl || '未知书源'}：${readableNetworkError(errorText(item.reason))}`,
      }
    })
    // 同名书源只保留一个卡片（同一站点常被重复导入多次）；优先保留分类多的那个。
    const byName = new Map<string, any>()
    for (const group of mapped) {
      const key = String(group.source?.bookSourceName || group.source?.bookSourceUrl || '').trim()
      const prev = byName.get(key)
      if (!prev || (group.categories?.length ?? 0) > (prev.categories?.length ?? 0)) byName.set(key, group)
    }
    exploreGroups.value = [...byName.values()]
    exploreGroups.value.sort((a: any, b: any) => {
      const ra = exploreGroupRank(String(a.source?.bookSourceGroup ?? '').trim())
      const rb = exploreGroupRank(String(b.source?.bookSourceGroup ?? '').trim())
      return ra - rb
    })
    exploreSources.value = exploreGroups.value.map((group: any) => group.source)
    status.value = `发现 ${exploreSources.value.length} 个书源`
  } catch (error) {
    exploreGroups.value = []
    exploreError.value = readableNetworkError(errorText(error))
    setErrorStatus(exploreError.value)
  } finally {
    exploreLoading.value = false
  }
}

function isActiveCategory(group: any, category: any) {
  return (
    exploreActive.value?.sourceUrl === group.source.bookSourceUrl &&
    exploreActive.value?.url === category.url
  )
}

async function selectExploreCategory(group: any, category: any) {
  exploreActive.value = {
    sourceUrl: group.source.bookSourceUrl,
    sourceName: group.source.bookSourceName,
    name: category.name,
    url: category.url,
  }
  exploreError.value = ''
  await loadExplorePage(1, true)
}

async function loadExplorePage(page: number, replace: boolean) {
  if (!exploreActive.value) return
  exploreBusy.value = true
  exploreError.value = ''
  if (replace) {
    exploreBooks.value = []
    explorePage.value = 0
    exploreHasMore.value = false
  }
  try {
    const result = await call('exploreBooks', {
      sourceUrl: exploreActive.value.sourceUrl,
      categoryUrl: exploreActive.value.url,
      page,
    })
    const list = result?.books ?? []
    if (replace) {
      exploreBooks.value = list
    } else {
      // 有的源会忽略页码返回同一页，追加时按书目去重，避免重复行。
      const seen = new Set(exploreBooks.value.map((book: any) => `${book.origin}|${book.bookUrl}`))
      const fresh = list.filter((book: any) => {
        const key = `${book.origin}|${book.bookUrl}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      exploreBooks.value = [...exploreBooks.value, ...fresh]
    }
    explorePage.value = Number(result?.page ?? page)
    exploreHasMore.value = Boolean(result?.hasMore)
    status.value = `${exploreActive.value.name} · ${exploreBooks.value.length} 本`
  } catch (error) {
    exploreError.value = readableNetworkError(errorText(error))
    exploreHasMore.value = false
    setErrorStatus(exploreError.value)
  } finally {
    exploreBusy.value = false
  }
}

/**
 * 老书的记录可能没有 totalChapterNum(迁移/旧数据);知道章节数后补齐并回写。
 * 只补缺失/为 0 的情况,不覆盖服务端已有的真实总数(避免把长书改短)。
 */
function backfillTotalChapters(book: any, total: number): void {
  if (!book?.id || !(total > 0)) return
  const current = Number(book.totalChapterNum)
  if (Number.isFinite(current) && current > 0) return
  book.totalChapterNum = total
  const shelfBook = shelfBooks.value.find((item) => item.id === book.id)
  if (shelfBook) shelfBook.totalChapterNum = total
  void call('updateBook', { id: book.id, patch: { totalChapterNum: total } })
    .then((result: any) => {
      const saved = result && typeof result === 'object' ? (result.book ?? result) : null
      const savedTotal = Number(saved?.totalChapterNum)
      if (Number.isFinite(savedTotal) && savedTotal > 0) {
        book.totalChapterNum = savedTotal
        if (shelfBook) shelfBook.totalChapterNum = savedTotal
      }
    })
    .catch(() => undefined)
}

/** 取目录；失败会抛给调用方：打开书籍时进入详情页显示目录错误，重试时保留已有目录。 */
async function loadToc(book: any, tocUrlFallback: string) {
  const toc = await call('getToc', {
    sourceUrl: book.origin,
    tocUrl: book.tocUrl || tocUrlFallback,
  })
  chapters.value = toc.chapters ?? []
  // 目录刷新会换掉整个数组：把正在读的章节对象指回新数组里的同一章，章号与锚点才不丢。
  const currentUrl = currentChapter.value?.url
  if (currentUrl) {
    const matched = chapters.value.find((chapter: any) => chapter.url === currentUrl)
    if (matched) currentChapter.value = matched
  }
  saveTocCache(book, chapters.value)
  backfillTotalChapters(currentBook.value ?? book, chapters.value.length)
  if (currentBook.value?.id && view.value === 'detail') void refreshDownloadSummary()
}

/** 目录错误面板的「重试」：只重跑 getToc，书架数据与详情页其它内容保持不动。 */
async function retryToc() {
  const book = currentBook.value as any
  if (!book || tocRetrying.value) return
  tocRetrying.value = true
  try {
    await loadToc(book, book.bookUrl)
    tocError.value = ''
    status.value = `${book.name} · ${chapters.value.length} 章`
  } catch (error) {
    tocError.value = readableNetworkError(errorText(error))
    setErrorStatus(tocError.value)
  } finally {
    tocRetrying.value = false
  }
}

/** 本地书详情页的 PDF 状态：旧版本导入的 PDF 没有原文件，需要提示重新导入补齐。 */
async function loadLocalPdfStatus(book: any) {
  localPdfStatus.value = null
  if (!book || book.origin !== 'local' || !book.id) return
  try {
    localPdfStatus.value = await call('getLocalPdfStatus', { bookId: book.id })
  } catch {
    localPdfStatus.value = null
  }
}

async function openBook(book: any) {
  const seq = ++openSeq
  // 新书详情从顶部开始,别继承上一本书/来源页的滚动位置。
  viewScrollTops.delete('detail')
  if (view.value !== 'detail') detailBackView.value = view.value
  busy.value = true
  filesOpen.value = false
  introOpen.value = true
  clearChapterError()
  tocError.value = ''
  downloadSummary.value = null
  localPdfStatus.value = null
  try {
    const info = await call('getBookInfo', { sourceUrl: book.origin, bookUrl: book.bookUrl })
    if (seq !== openSeq) return
    currentBook.value = { ...book, ...info.info, tocUrl: info.info.tocUrl || book.bookUrl }
    // 无论面板作用域是哪层，换书都要刷新本书覆盖层。
    await loadSettings()
    // 目录抓取失败不阻塞详情页：照常进入详情，目录区块单独显示错误与重试。
    try {
      await loadToc(currentBook.value, book.bookUrl)
    } catch (error) {
      chapters.value = []
      tocError.value = readableNetworkError(errorText(error))
    }
    await loadLocalPdfStatus(currentBook.value)
    await loadBookmarks()
    await loadNotes()
    progress.value = null
    tocFilter.value = ''
    tocPage.value = 1
    tocLoadedPages.value = 1
    tocJumpValue.value = ''
    tocJumpNotice.value = ''
    if (seq !== openSeq) return
    view.value = 'detail'
    nextTick(alignTocToCurrent)
    if (tocError.value) setErrorStatus(tocError.value)
    else status.value = `${currentBook.value.name} · ${chapters.value.length} 章`
  } catch (error) {
    setErrorStatus(readableNetworkError(errorText(error)))
  } finally {
    busy.value = false
  }
}

async function openShelfBook(book: any, options: { direct?: boolean } = {}): Promise<boolean> {
  const seq = ++openSeq
  viewScrollTops.delete('detail')
  if (view.value !== 'detail') detailBackView.value = view.value
  busy.value = true
  filesOpen.value = false
  introOpen.value = true
  clearChapterError()
  tocError.value = ''
  downloadSummary.value = null
  currentBook.value = { ...book }
  const cachedToc = readTocCache(book)
  chapters.value = cachedToc
  backfillTotalChapters(currentBook.value, cachedToc.length)
  // 首页快照里带了上次进度：详情先按它显示「继续阅读」，别先闪成「开始阅读」。
  progress.value = book.progress ?? null
  // 先切详情，再等目录/进度；否则首页会停在原地几秒，看起来像没点动。
  // direct=true 时（「继续」直达阅读）不切视图，准备好后直接进阅读页，不闪一下详情。
  if (!options.direct) view.value = 'detail'
  // 无论面板作用域是哪层，换书都要刷新本书覆盖层。
  await loadSettings()
  if (seq !== openSeq) return false
  try {
    // 目录抓取失败不阻塞详情页：照常进入详情，目录区块单独显示错误与重试。
    if (cachedToc.length) {
      // 先用缓存把详情/继续阅读放出来，目录再在后台刷新。
      void loadToc(currentBook.value, book.bookUrl).catch(() => {})
    } else {
      try {
        await loadToc(currentBook.value, book.bookUrl)
      } catch (error) {
        chapters.value = []
        tocError.value = readableNetworkError(errorText(error))
      }
    }
    await loadBookmarks()
    await loadNotes()
    const result = await call('getProgress', { bookId: book.id })
    progress.value = result?.progress ?? null
    await loadLocalPdfStatus(book)
    tocFilter.value = ''
    tocPage.value = 1
    tocLoadedPages.value = 1
    tocJumpValue.value = ''
    tocJumpNotice.value = ''
    if (seq !== openSeq) return false
    if (!options.direct) {
      view.value = 'detail'
      nextTick(alignTocToCurrent)
    }
    if (tocError.value) setErrorStatus(tocError.value)
    else status.value = `${book.name} · ${chapters.value.length} 章`
    return true
  } catch (error) {
    setErrorStatus(readableNetworkError(errorText(error)))
    return false
  } finally {
    busy.value = false
  }
}

/**
 * 书库/首页「继续」：准备书与目录后直接落到上次章节，不先进详情页。
 * 任何一步失败都回退到详情页（那里有错误说明与重试），别让用户停在原地没反应。
 */
async function continueShelfBook(book: any) {
  if (!book || continueOpeningId.value !== null) return
  continueOpeningId.value = String(book.id ?? '')
  try {
    const ready = await openShelfBook(book, { direct: true })
    if (!ready) return
    if (!chapters.value.length) {
      view.value = 'detail'
      nextTick(alignTocToCurrent)
      return
    }
    const opened = await continueReading()
    if (!opened && view.value !== 'reader') {
      // 目录/正文没取到：回详情页展示错误与重试。
      view.value = 'detail'
      nextTick(alignTocToCurrent)
    }
  } finally {
    continueOpeningId.value = null
  }
}

function toggleShelfSelect(book: any) {
  const next = new Set(selectedBookIds.value)
  if (next.has(book.id)) next.delete(book.id)
  else next.add(book.id)
  selectedBookIds.value = next
}

function toggleShelfSelectAll() {
  selectedBookIds.value = allShelfSelected.value
    ? new Set()
    : new Set(shelfBooks.value.map((book) => book.id))
}

function onShelfGroupPick(event: Event) {
  shelfGroupInput.value = (event.target as HTMLSelectElement).value
}

async function applyGroupToSelected() {
  const ids = [...selectedBookIds.value]
  if (!ids.length) return
  const group = shelfGroupInput.value.trim()
  if (!group) {
    status.value = '请先选择已有分组或输入新的分组名'
    return
  }
  busy.value = true
  try {
    for (const id of ids) await call('updateBook', { id, patch: { group } })
    status.value = `已分组 ${ids.length} 本`
    exitShelfSelect()
    await refresh()
  } catch (error: any) {
    setErrorStatus(`分组失败：${error?.message ?? error}`)
  } finally {
    busy.value = false
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function fontFaceName(id: string): string {
  return `MoReaderFont_${id.replace(/[^a-zA-Z0-9]/g, '')}`
}

async function loadFontFamily(id: string): Promise<string> {
  if (!id) return ''
  const cached = loadedFonts.get(id)
  if (cached) return cached.family
  const result = await call('getFont', { id })
  const bytes = fromBase64(result.dataBase64)
  const face = new FontFace(fontFaceName(id), bytes.buffer as ArrayBuffer)
  await face.load()
  document.fonts.add(face)
  loadedFonts.set(id, face)
  return face.family
}

async function applyCustomFont(id: string) {
  try {
    activeFontFamily.value = await loadFontFamily(id)
    fontMessage.value = ''
  } catch (error) {
    activeFontFamily.value = ''
    // 只清掉仍然指向这个字体的设置，避免把用户刚换的字体清掉。
    if (settings.value.fontId === id) settings.value.fontId = ''
    fontMessage.value = `字体加载失败，已回退默认字体：${errorText(error)}`
  }
}

async function applyTitleFont(id: string) {
  try {
    activeTitleFontFamily.value = await loadFontFamily(id)
  } catch (error) {
    activeTitleFontFamily.value = ''
    if (settings.value.titleFontId === id) settings.value.titleFontId = ''
    fontMessage.value = `标题字体加载失败，已回退正文字体：${errorText(error)}`
  }
}

async function applyCoverFont(id: string) {
  try {
    activeCoverFontFamily.value = await loadFontFamily(id)
  } catch (error) {
    activeCoverFontFamily.value = ''
    if (settings.value.coverFontId === id) settings.value.coverFontId = ''
    fontMessage.value = `封面字体加载失败，已回退默认字体：${errorText(error)}`
  }
}

function setReaderFontMode(mode: ReaderFontMode) {
  settings.value.fontMode = mode
  if (settings.value.fontId) {
    settings.value.fontId = ''
    activeFontFamily.value = ''
  }
  void persistSettings()
}

async function selectFont(event: Event) {
  const id = (event.target as HTMLSelectElement).value
  settings.value.fontId = id
  await persistSettings()
}

async function uploadFontFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 20 * 1024 * 1024) {
    fontMessage.value = '字体文件不能超过 20MB'
    return
  }
  busy.value = true
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const result = await call('uploadFont', { fileName: file.name, dataBase64: toBase64(bytes) })
    const list = await call('listFonts')
    customFonts.value = list?.fonts ?? []
    exportFontId.value = result.font.id
    settings.value.fontId = result.font.id
    await persistSettings()
    fontMessage.value = result.created ? `已上传并应用「${result.font.name}」` : `字体已存在，直接应用「${result.font.name}」`
  } catch (error) {
    fontMessage.value = `字体上传失败：${errorText(error)}`
  } finally {
    busy.value = false
  }
}

async function deleteFont(font: { id: string; name: string }) {
  busy.value = true
  try {
    await call('deleteFont', { id: font.id })
    const loaded = loadedFonts.get(font.id)
    if (loaded) document.fonts.delete(loaded)
    loadedFonts.delete(font.id)
    let changed = false
    if (settings.value.fontId === font.id) {
      settings.value.fontId = ''
      activeFontFamily.value = ''
      changed = true
    }
    if (settings.value.titleFontId === font.id) {
      settings.value.titleFontId = ''
      activeTitleFontFamily.value = ''
      changed = true
    }
    if (settings.value.coverFontId === font.id) {
      settings.value.coverFontId = ''
      activeCoverFontFamily.value = ''
      changed = true
    }
    if (changed) await persistSettings()
    const list = await call('listFonts')
    customFonts.value = list?.fonts ?? []
    syncExportFont()
    fontMessage.value = `已删除「${font.name}」`
  } catch (error) {
    fontMessage.value = `字体删除失败：${errorText(error)}`
  } finally {
    busy.value = false
  }
}

async function commitThemeState(themeId: string, themes: CustomTheme[], message: string) {
  try {
    // 主题列表只存全局；选中的主题按当前作用域写入（本书可单独换主题）。
    if (!deepEqualValue(themes, settings.value.customThemes)) {
      await call('saveSettings', { settings: { customThemes: themes } })
      settings.value.customThemes = themes
      settingsBaseline.value.customThemes = themes
    }
    settings.value.theme = themeId
    await persistSettings()
    themeMessage.value = message
    return true
  } catch (error) {
    themeMessage.value = `主题保存失败：${errorText(error)}`
    return false
  }
}

async function selectTheme(themeId: string) {
  if (settings.value.theme === themeId) return
  const name = isBuiltinThemeName(themeId)
    ? BUILTIN_THEMES[themeId].name
    : settings.value.customThemes.find((item) => item.id === themeId)?.name ?? '主题'
  await commitThemeState(themeId, settings.value.customThemes, `已应用「${name}」`)
}

async function onThemeBgFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    themeMessage.value = '请选择图片文件'
    return
  }
  if (file.size > 1_500_000) {
    themeMessage.value = '背景图不能超过 1.5MB，先压缩再上传'
    return
  }
  try {
    settings.value.themeBgImage = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
      reader.readAsDataURL(file)
    })
    await persistSettings()
    themeMessage.value = '背景图已应用'
  } catch (error) {
    themeMessage.value = errorText(error)
  }
}

async function clearThemeBg() {
  settings.value.themeBgImage = ''
  settings.value.themeBgBlur = 0
  await persistSettings()
  themeMessage.value = '已移除背景图'
}

function startThemeCreate() {
  const colors = activeThemeColors.value
  themeDraft.value = {
    id: '',
    name: '我的主题',
    bg: toHexColor(colors.bg, BUILTIN_THEMES.light.bg),
    text: toHexColor(colors.text, BUILTIN_THEMES.light.text),
    muted: toHexColor(colors.muted, BUILTIN_THEMES.light.muted),
    line: toHexColor(colors.line, BUILTIN_THEMES.light.line),
  }
  themeMessage.value = ''
}

function startThemeEdit() {
  if (!activeCustomTheme.value) return
  const theme = activeCustomTheme.value
  themeDraft.value = {
    id: theme.id,
    name: theme.name,
    bg: toHexColor(theme.bg, BUILTIN_THEMES.light.bg),
    text: toHexColor(theme.text, BUILTIN_THEMES.light.text),
    muted: toHexColor(theme.muted, BUILTIN_THEMES.light.muted),
    line: toHexColor(theme.line, BUILTIN_THEMES.light.line),
  }
  themeMessage.value = ''
}

async function saveThemeDraft() {
  if (!themeDraft.value) return
  try {
    const existing = settings.value.customThemes.find((item) => item.id === themeDraft.value?.id)
    const theme = createCustomTheme(
      {
        name: themeDraft.value.name,
        bg: themeDraft.value.bg,
        text: themeDraft.value.text,
        muted: themeDraft.value.muted,
        line: themeDraft.value.line,
      },
      existing ? { id: existing.id, createdAt: existing.createdAt } : {},
    )
    const themes = existing
      ? settings.value.customThemes.map((item) => (item.id === theme.id ? theme : item))
      : [theme, ...settings.value.customThemes]
    if (await commitThemeState(theme.id, themes, `已保存并应用「${theme.name}」`)) themeDraft.value = null
  } catch (error) {
    themeMessage.value = `主题保存失败：${errorText(error)}`
  }
}

async function deleteActiveTheme() {
  if (!activeCustomTheme.value) return
  const theme = activeCustomTheme.value
  const themes = settings.value.customThemes.filter((item) => item.id !== theme.id)
  const nextTheme = settings.value.theme === theme.id ? 'light' : settings.value.theme
  if (await commitThemeState(nextTheme, themes, `已删除「${theme.name}」`)) themeDraft.value = null
}

async function importThemeFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 1024 * 1024) {
    themeMessage.value = '主题文件不能超过 1MB'
    return
  }
  try {
    const result = parseThemeImport(await file.text())
    const existingIds = new Set(settings.value.customThemes.map((item) => item.id))
    const imported = result.themes.map((theme) =>
      existingIds.has(theme.id) ? createCustomTheme(theme) : theme,
    )
    const themes = [...imported, ...settings.value.customThemes]
    if (await commitThemeState(imported[0].id, themes, `已导入并应用「${imported[0].name}」，共 ${imported.length} 个主题`)) {
      themeDraft.value = null
    }
  } catch (error) {
    themeMessage.value = errorText(error)
  }
}

function downloadJson(fileName: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}

function exportThemes(kind: 'legado' | 'full') {
  const themes = settings.value.customThemes
  if (!themes.length) {
    themeMessage.value = '还没有自定义主题，先新建或导入'
    return
  }
  const suffix = new Date().toISOString().slice(0, 10)
  if (kind === 'legado') {
    downloadJson(`mo-reader-themes-legado-${suffix}.json`, exportLegadoThemes(themes))
    themeMessage.value = `已导出 Legado 兼容版（${themes.length} 个主题）`
  } else {
    downloadJson(`mo-reader-themes-${suffix}.json`, exportFullThemes(themes))
    themeMessage.value = `已导出墨读全量版（${themes.length} 个主题）`
  }
}

async function importLocalFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length === 0) return
  await importLocalFiles(files, '')
}

/** 文件夹导入：顶层目录名作为书架分组，避免把整棵目录塞进书名。 */
async function importLocalFolder(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length === 0) return
  await importLocalFiles(files, 'relative')
}

/**
 * 批量导入：压缩包走服务端解包，单本逐个导入；任何一个失败只记一行，不阻断整批。
 * 只导入一本时保持旧行为直接打开，多本/压缩包则留在书架看汇总。
 */
async function importLocalFiles(files: File[], groupMode: '' | 'relative') {
  busy.value = true
  localImportErrors.value = []
  localImportMessage.value = ''
  let added = 0
  let skipped = 0
  let opened: any = null
  try {
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (ARCHIVE_NAME_RE.test(file.name)) {
          const result = await call('importLocalArchive', {
            fileName: file.name,
            dataBase64: toBase64(bytes),
          })
          added += result.books?.length ?? 0
          skipped += result.skipped?.length ?? 0
          for (const item of result.skipped ?? []) {
            localImportErrors.value.push(`${item.name}：${item.reason}`)
          }
          continue
        }
        const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? ''
        const group =
          groupMode === 'relative' && relative.includes('/') ? relative.slice(0, relative.indexOf('/')) : ''
        const result = await call('importLocalBook', {
          fileName: file.name,
          dataBase64: toBase64(bytes),
          group,
        })
        added += 1
        opened = result.book ?? opened
      } catch (error) {
        localImportErrors.value.push(`${file.name}：${errorText(error)}`)
      }
    }
    await refresh()
    const parts = [`导入 ${added} 本`]
    if (skipped) parts.push(`跳过 ${skipped} 个文件`)
    if (localImportErrors.value.length) parts.push(`${localImportErrors.value.length} 个失败`)
    localImportMessage.value = parts.join('，')
    status.value = localImportMessage.value
    if (added === 1 && opened && localImportErrors.value.length === 0) await openShelfBook(opened)
  } finally {
    busy.value = false
  }
}

/** 网址加书：交给服务端逐个书源解析详情页，成功后按普通书入库。 */
async function addBookByUrl() {
  const url = localUrl.value.trim()
  if (!url) {
    localImportMessage.value = '先填书籍网址'
    return
  }
  busy.value = true
  localImportErrors.value = []
  try {
    const resolved = await call('resolveBookUrl', { url })
    const added = await call('addBook', { book: resolved.book })
    localUrl.value = ''
    await refresh()
    localImportMessage.value = `已加入《${added.book?.name ?? resolved.book?.name ?? url}》`
    status.value = localImportMessage.value
  } catch (error) {
    localImportErrors.value.push(errorText(error))
  } finally {
    busy.value = false
  }
}

function onTxtRulesToggle(event: Event) {
  if ((event.target as HTMLDetailsElement).open) syncTxtRuleDraft()
}

function syncTxtRuleDraft() {
  txtRuleDraft.value = (settings.value.txtTocRules ?? []).map((rule: TxtTocRule) => ({ ...rule }))
  txtRulePreview.value = null
  txtRuleNotice.value = ''
}

function addTxtRule() {
  if (txtRuleDraft.value.length >= TXT_TOC_RULE_MAX) {
    txtRuleNotice.value = `最多 ${TXT_TOC_RULE_MAX} 条规则`
    return
  }
  txtRuleDraft.value.push({
    id: `rule-${Date.now().toString(36)}`,
    name: `规则 ${txtRuleDraft.value.length + 1}`,
    pattern: '',
    flags: '',
    enabled: true,
  })
}

function removeTxtRule(index: number) {
  txtRuleDraft.value.splice(index, 1)
}

function moveTxtRule(index: number, delta: number) {
  const target = index + delta
  if (target < 0 || target >= txtRuleDraft.value.length) return
  const [rule] = txtRuleDraft.value.splice(index, 1)
  if (rule) txtRuleDraft.value.splice(target, 0, rule)
}

function testTxtRules() {
  txtRulePreview.value = previewTxtTocRules(txtRuleDraft.value, txtRuleSample.value, isBuiltinTxtTocLine)
}

async function saveTxtRules() {
  busy.value = true
  txtRuleNotice.value = ''
  try {
    const rules = txtRuleDraft.value
    for (const [index, rule] of rules.entries()) {
      if (!rule.pattern.trim()) throw new Error(`第 ${index + 1} 条规则还没填正则`)
    }
    await call('saveSettings', { settings: { txtTocRules: rules } })
    await loadSettings()
    syncTxtRuleDraft()
    txtRuleNotice.value = `已保存 ${rules.length} 条规则，导入 TXT 时生效`
  } catch (error) {
    txtRuleNotice.value = errorText(error)
  } finally {
    busy.value = false
  }
}

async function importShelfFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  busy.value = true
  shelfMessage.value = ''
  try {
    const result = await call('importBooks', { payload: await file.text() })
    await refresh()
    const extras = [
      result.skipped ? `跳过重复 ${result.skipped} 本` : '',
      result.localMissing ? `${result.localMissing} 本本地文件缺失` : '',
    ].filter(Boolean)
    shelfMessage.value =
      `导入 ${result.total} 本：新增 ${result.added} 本` + (extras.length ? `，${extras.join('，')}` : '')
  } catch (error) {
    shelfMessage.value = errorText(error)
  } finally {
    busy.value = false
  }
}

function exportShelf(kind: 'legado' | 'full') {
  if (!shelfBooks.value.length) {
    shelfMessage.value = '书架还是空的，没有可导出的书目'
    return
  }
  const suffix = new Date().toISOString().slice(0, 10)
  if (kind === 'legado') {
    downloadJson(`mo-reader-books-legado-${suffix}.json`, exportLegadoShelf(shelfBooks.value))
    shelfMessage.value = `已导出 Legado 兼容版（${shelfBooks.value.length} 本，仅书目与进度）`
  } else {
    downloadJson(`mo-reader-books-${suffix}.json`, exportFullShelf(shelfBooks.value))
    shelfMessage.value = `已导出墨读全量版（${shelfBooks.value.length} 本，仅书目与进度）`
  }
}

function startShelfSelect() {
  shelfSelecting.value = true
  selectedBookIds.value = new Set()
}

/** 从顶栏菜单跳到底部的「书架工具」(导入导出/网址加书/TXT 规则/分组)。 */
function openShelfTools() {
  shelfToolsOpen.value = false
  nextTick(() => {
    const el = document.querySelector('[data-testid="shelf-toolbox"]') as HTMLElement | null
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

function exitShelfSelect() {
  shelfSelecting.value = false
  selectedBookIds.value = new Set()
}

function onShelfBookClick(book: any) {
  if (longPressFired) {
    longPressFired = false
    return
  }
  if (shelfSelecting.value) {
    toggleShelfSelect(book)
    return
  }
  if (book?.localMissing) {
    status.value = '本地文件缺失，仅保留书目信息'
    return
  }
  if (book?.metadataOnly) {
    status.value = '仅导入了书目信息，不能直接阅读'
    return
  }
  void openShelfBook(book)
}

function removeSelectedBooks() {
  const ids = [...selectedBookIds.value]
  if (!ids.length) return
  const names = ids
    .map((id) => shelfBooks.value.find((book) => book.id === id)?.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
  const message =
    names.length === 1
      ? `确定把《${names[0]}》移出书架吗？`
      : `确定把选中的 ${ids.length} 本书移出书架吗？`
  requestConfirm({
    kind: 'books',
    title: '移出书架',
    message,
    confirmText: '移出书架',
    bookIds: ids,
  })
}

function onShelfPointerDown(ev: PointerEvent, book: any) {
  longPressFired = false
  longPressX = ev.clientX
  longPressY = ev.clientY
  if (longPressTimer) clearTimeout(longPressTimer)
  longPressTimer = setTimeout(() => {
    longPressTimer = undefined
    longPressFired = true
    if (!shelfSelecting.value) startShelfSelect()
    toggleShelfSelect(book)
  }, 520)
}

function onShelfPointerMove(ev: PointerEvent) {
  if (!longPressTimer) return
  if (Math.abs(ev.clientX - longPressX) > 8 || Math.abs(ev.clientY - longPressY) > 8) {
    clearTimeout(longPressTimer)
    longPressTimer = undefined
  }
}

function onShelfPointerUp() {
  if (longPressTimer) clearTimeout(longPressTimer)
  longPressTimer = undefined
}

async function updateSelected(patch: (book: any) => Record<string, unknown>, message: string) {
  const ids = [...selectedBookIds.value]
  if (!ids.length) return
  busy.value = true
  try {
    for (const id of ids) {
      const book = shelfBooks.value.find((item) => item.id === id)
      if (!book) continue
      await call('updateBook', { id, patch: patch(book) })
    }
    exitShelfSelect()
    await refresh()
    status.value = message
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    busy.value = false
  }
}

function pinSelected(pinned: boolean) {
  return updateSelected(() => ({ pinned }), pinned ? `已置顶 ${selectedBookCount.value} 本` : '已取消置顶')
}

async function refreshSelectedToc() {
  const ids = [...selectedBookIds.value]
  if (!ids.length) return
  busy.value = true
  let ok = 0
  let skipped = 0
  try {
    for (const id of ids) {
      const book = shelfBooks.value.find((item) => item.id === id)
      if (!book) continue
      const group = bookGroups.value.find((item: any) => item.name === String(book.group ?? ''))
      const hasRead = Number(book.progress?.chapterIndex ?? -1) >= 0
      if (group?.noRefresh || (group?.readOnly && !hasRead)) {
        skipped += 1
        continue
      }
      try {
        const info = await call('getBookInfo', { sourceUrl: book.origin, bookUrl: book.bookUrl })
        const tocUrl = info?.tocUrl || book.tocUrl || book.bookUrl
        const toc = await call('getToc', { sourceUrl: book.origin, tocUrl })
        const list = toc?.chapters ?? []
        const last = [...list].reverse().find((chapter: any) => !chapter.isVolume)
        await call('updateBook', {
          id,
          patch: { totalChapterNum: list.length, latestChapterTitle: last?.title ?? '', tocUrl },
        })
        ok += 1
      } catch {
        // 单本失败继续
      }
    }
    exitShelfSelect()
    await refresh()
    status.value = `已更新目录 ${ok}/${ids.length} 本${skipped ? `，按分组设置跳过 ${skipped} 本` : ''}`
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    busy.value = false
  }
}

async function createBookGroup() {
  const name = newGroupName.value.trim()
  if (!name) return
  try {
    const result = await call('saveBookGroup', { name })
    bookGroups.value = result?.groups ?? []
    groupDrafts.value = Object.fromEntries(bookGroups.value.map((group: any) => [group.id, group.name]))
    newGroupName.value = ''
    groupNotice.value = `已新建分组「${name}」`
    await refresh()
  } catch (error) {
    groupNotice.value = errorText(error)
  }
}

async function saveBookGroupRow(group: any, patch: Record<string, unknown> = {}) {
  const name = String(groupDrafts.value[group.id] ?? group.name ?? '').trim()
  try {
    const result = await call('saveBookGroup', {
      id: group.id,
      name,
      order: group.order,
      noRefresh: group.noRefresh,
      readOnly: group.readOnly,
      ...patch,
    })
    bookGroups.value = result?.groups ?? []
    groupDrafts.value = Object.fromEntries(bookGroups.value.map((item: any) => [item.id, item.name]))
    groupNotice.value = `已保存分组「${name}」`
    await refresh()
  } catch (error) {
    groupNotice.value = errorText(error)
  }
}

async function toggleBookGroupFlag(group: any, key: 'noRefresh' | 'readOnly') {
  group[key] = !group[key]
  await saveBookGroupRow(group, { [key]: group[key] })
}

async function removeBookGroup(group: any) {
  try {
    const result = await call('removeBookGroup', { id: group.id })
    bookGroups.value = result?.groups ?? []
    groupDrafts.value = Object.fromEntries(bookGroups.value.map((item: any) => [item.id, item.name]))
    groupNotice.value = `已删除分组「${group.name}」，书回到未分组`
    await refresh()
  } catch (error) {
    groupNotice.value = errorText(error)
  }
}

async function moveBookGroup(index: number, delta: number) {
  const target = index + delta
  if (target < 0 || target >= bookGroups.value.length) return
  const list = [...bookGroups.value]
  const [item] = list.splice(index, 1)
  list.splice(target, 0, item)
  try {
    const result = await call('reorderBookGroups', { ids: list.map((group: any) => group.id) })
    bookGroups.value = result?.groups ?? []
    groupNotice.value = '分组顺序已保存'
  } catch (error) {
    groupNotice.value = errorText(error)
  }
}

async function importRemoteBookList() {
  const url = remoteBookListUrl.value.trim()
  if (!url) return
  remoteBookListMessage.value = '正在导入远程书单…'
  remoteBookListErrors.value = []
  try {
    const result = await call('importRemoteBookList', { url })
    remoteBookListMessage.value = `远程书单：新增 ${result.added} 本，跳过 ${result.skipped} 本，失败 ${result.failed.length} 条`
    remoteBookListErrors.value = (result.failed ?? []).map((item: any) => `${item.name}：${item.reason}`)
    await refresh()
  } catch (error) {
    remoteBookListMessage.value = errorText(error)
  }
}

function beginBookEdit() {
  const ids = [...selectedBookIds.value]
  if (ids.length !== 1) return
  const book = shelfBooks.value.find((item) => item.id === ids[0])
  if (!book) return
  bookEditDraft.value = {
    id: book.id,
    name: String(book.name ?? ''),
    author: String(book.author ?? ''),
    // 旧数据里存的是 HTML 简介:编辑框显示纯文本,保存后也存纯文本。
    intro: plainText(book.intro),
    coverUrl: String(book.coverUrl ?? ''),
  }
  bookEditNotice.value = ''
  bookEditOpen.value = true
}

function pickBookCover() {
  bookEditCoverInput.value?.click()
}

function onBookCoverPicked(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file || !bookEditDraft.value) return
  if (file.size > 1_500_000) {
    bookEditNotice.value = '封面图不能超过 1.5MB'
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    if (typeof reader.result === 'string' && bookEditDraft.value) {
      bookEditDraft.value.coverUrl = reader.result
      bookEditNotice.value = '封面已选好，保存后生效'
    }
  }
  reader.readAsDataURL(file)
  ;(event.target as HTMLInputElement).value = ''
}

async function saveBookEdit() {
  const draft = bookEditDraft.value
  if (!draft) return
  if (!String(draft.name ?? '').trim()) {
    bookEditNotice.value = '书名不能为空'
    return
  }
  try {
    await call('updateBook', {
      id: draft.id,
      patch: {
        name: String(draft.name).trim(),
        author: String(draft.author ?? '').trim(),
        intro: String(draft.intro ?? ''),
        coverUrl: String(draft.coverUrl ?? ''),
      },
    })
    bookEditOpen.value = false
    await refresh()
    status.value = '书籍信息已保存'
  } catch (error) {
    bookEditNotice.value = errorText(error)
  }
}

async function copyBookInfo(book: any) {
  const text = [
    `《${String(book?.name ?? '')}》`,
    `作者：${String(book?.author ?? '未知作者')}`,
    book?.intro ? `简介：${plainText(book.intro)}` : '',
    `来源：${String(book?.originName ?? book?.origin ?? '')}`,
    String(book?.bookUrl ?? ''),
  ].filter(Boolean).join('\n')
  try {
    await writeClipboard(text)
    status.value = '已复制书籍信息'
  } catch (error) {
    setErrorStatus(`复制失败：${errorText(error)}`)
  }
}

async function addToShelf(): Promise<boolean> {
  if (!currentBook.value) return false
  try {
    const result = await call('addBook', {
      book: {
        origin: currentBook.value.origin,
        originName: currentBook.value.originName,
        bookUrl: currentBook.value.bookUrl,
        tocUrl: currentBook.value.tocUrl,
        name: currentBook.value.name,
        author: currentBook.value.author,
        kind: currentBook.value.kind,
        coverUrl: currentBook.value.coverUrl,
        intro: currentBook.value.intro,
        type: currentBook.value.type,
      },
    })
    currentBook.value.id = result.book.id
    await refresh()
    status.value = '已加入书架'
    return true
  } catch (error) {
    setErrorStatus(errorText(error))
    return false
  }
}

async function openChapter(
  chapter: any,
  page?: number,
  options: { afterMediaRetry?: boolean; keepSpeech?: boolean; retry?: boolean; anchor?: ParagraphAnchor | null } = {},
) {
  if (!chapter || chapter.isVolume || !chapter.url) return false
  // 换章/重开时丢掉上一章没走完的旧页码迁移，只对本次打开生效。
  legacyOpenMigration = null
  // 切章前先把上一章最后读到的段落落盘，别被新章的进度覆盖。
  flushReadingAnchor()
  if (!options.afterMediaRetry) {
    // 用户重新打开章节时重置「本章只重下一次」额度；重下后的自动重开不重置。
    readerMediaRetryUsed = false
    readerMediaRetryChapter.value = null
    readerMediaRetryAvailable.value = false
  }
  readerMediaRetryBusy.value = false
  tocOpen.value = false
  bookmarksOpen.value = false
  closeReaderDict()
  // 换章、换书停止朗读；自动滚动续章（keepSpeech）不打断其状态。
  if (!options.keepSpeech) stopSpeech('')
  busy.value = true
  chrome.value = false
  // 重试同一章时保留错误面板直到有结果；普通换章立即清掉上次的章节错误。
  if (!options.retry) clearChapterError()
  pdfError.value = ''
  const index = chapters.value.indexOf(chapter)
  const sameChapter = progress.value?.chapterUrl === chapter.url
  const storedAnchor =
    sameChapter && progress.value?.anchor && Number.isFinite(Number(progress.value.anchor.chapterIndex))
      ? (progress.value.anchor as ParagraphAnchor)
      : null
  // 旧进度里的锚点可能来自换章前的旧章（换章只写 position、不清 anchor）；
  // 章号对不上就丢弃，否则继续阅读会从旧章锚点开始，滚动时还会把进度写回旧章。
  const savedAnchor =
    options.anchor ?? (storedAnchor && Math.trunc(Number(storedAnchor.chapterIndex)) === index ? storedAnchor : null)
  readingAnchor.value = savedAnchor
    ? {
        chapterIndex: Math.max(0, Math.trunc(Number(savedAnchor.chapterIndex) || 0)),
        paragraphIndex: Math.max(0, Math.trunc(Number(savedAnchor.paragraphIndex) || 0)),
        charOffset: Math.max(0, Math.trunc(Number(savedAnchor.charOffset) || 0)),
      }
    : null
  initialPage.value = typeof page === 'number' ? page : sameChapter ? Number(progress.value.position ?? 0) : 0
  try {
    const result = await call('getContent', {
      sourceUrl: currentBook.value.origin,
      chapterUrl: chapter.url,
      bookId: currentBook.value?.id,
      chapterIndex: index,
      chapterTitle: chapter.title,
    })
    const kind = (result.kind ?? 'text') as 'text' | 'images' | 'audio' | 'video'
    currentChapter.value = chapter
    readerKind.value = kind
    content.value = kind === 'text' ? (result.content ?? '') : ''
    readerImages.value = kind === 'images' ? (result.images ?? []) : []
    readerMedia.value =
      kind === 'audio' || kind === 'video' ? (result.mediaUrl ?? chapter.url) : ''
    readerLocal.value = result.local === true
    const retryable = result.localMissing === true && Number.isInteger(index) && index >= 0
    readerMediaNotice.value = retryable
      ? `第 ${index + 1} 章本地文件已失效，已改用在线内容。`
      : ''
    readerMediaRetryChapter.value = retryable ? index : null
    readerMediaRetryAvailable.value = retryable && !readerMediaRetryUsed
    readerTitle.value = chapter.title
    if (view.value !== 'reader') readerBackView.value = view.value
    view.value = 'reader'
    clearChapterError()
    // 旧页码迁移（#186）：从已存进度打开、还没有锚点但有旧页码时，等排版完成后折算一次。
    legacyOpenMigration =
      readerKind.value === 'text' &&
      !savedAnchor &&
      sameChapter &&
      typeof page !== 'number' &&
      Number.isInteger(index) &&
      index >= 0 &&
      Number(progress.value?.position) > 0
        ? { chapterIndex: index, legacyPosition: Number(progress.value?.position) }
        : null
    if (currentBook.value?.id) {
      call('saveProgress', {
        bookId: currentBook.value.id,
        chapterIndex: index,
        chapterTitle: chapter.title,
        chapterUrl: chapter.url,
        // 有锚点时只写锚点，旧页码字段保持迁移前的值不再回写；
        // 没锚点时（首次读完本章/旧记录）沿用旧页码字段。
        ...(readingAnchor.value
          ? { anchor: readingAnchor.value }
          : { position: initialPage.value === Number.MAX_SAFE_INTEGER ? 0 : initialPage.value }),
      }).catch(() => undefined)
    }
    buildScrollWindow()
    return true
  } catch (error) {
    const message = readableNetworkError(errorText(error))
    // 标题由 StatePanel 统一给出，正文只放具体原因，避免标题重复。
    chapterError.value = message
    chapterRetryTarget.value = { chapter, page }
    setErrorStatus(message)
    return false
  } finally {
    busy.value = false
  }
}

/** 正文编辑：本地书写回书档；在线书只写本地缓存，并在面板上明确标注不改源站。 */
function openChapterEdit() {
  if (readerKind.value !== 'text' || !currentChapter.value) return
  chrome.value = false
  chapterEditIsLocal.value = localBookOpen.value
  chapterEditTitle.value = readerTitle.value
  chapterEditText.value = content.value
  chapterEditError.value = ''
  chapterEditOpen.value = true
}

function closeChapterEdit() {
  chapterEditOpen.value = false
  chapterEditError.value = ''
}

async function saveChapterEdit() {
  const book = currentBook.value
  const chapter = currentChapter.value
  if (!book || !chapter || chapterEditBusy.value) return
  const text = chapterEditText.value
  if (!text.trim()) {
    chapterEditError.value = '正文不能为空'
    return
  }
  const title = chapterEditTitle.value.trim()
  if (chapterEditIsLocal.value && !title) {
    chapterEditError.value = '章节标题不能为空'
    return
  }
  // 重新排版后按当前可见段落恢复位置，不再依赖页码（#184）
  const anchor = (readerRef.value?.currentAnchor?.() as ParagraphAnchor | null | undefined) ?? readingAnchor.value
  chapterEditBusy.value = true
  chapterEditError.value = ''
  try {
    if (chapterEditIsLocal.value) {
      const index = chapters.value.indexOf(chapter)
      if (index < 0) throw new Error('当前章节不在目录里，请重新打开本章')
      await call('updateLocalChapter', { bookUrl: book.bookUrl, index, title, content: text })
      if (chapters.value[index]) chapters.value[index].title = title
      chapter.title = title
    } else {
      await call('updateCachedChapter', {
        sourceUrl: book.origin,
        chapterUrl: chapter.url,
        content: text,
      })
    }
    chapterEditOpen.value = false
    // 重新取本章：本地书从书档读回，在线书命中刚写的缓存，再按当前段落恢复位置。
    await openChapter(chapter, undefined, { anchor })
    showReaderHint(chapterEditIsLocal.value ? '已保存到本地书档' : '已保存到本地缓存，源站未改动')
  } catch (error) {
    chapterEditError.value = errorText(error)
  } finally {
    chapterEditBusy.value = false
  }
}

/** 章节错误面板的「重试」：只重跑失败的那一章，目录与已读正文保持不动。 */
async function retryChapter() {
  const target = chapterRetryTarget.value
  if (!target || chapterRetrying.value) return
  chapterRetrying.value = true
  try {
    await openChapter(target.chapter, target.page, { retry: true })
  } finally {
    chapterRetrying.value = false
  }
}

/** 本地文件被删/损坏：同一章改用在线代理重取，只回退一次，失败只提示。 */
async function onReaderMediaError(payload?: { reason?: string; permanent?: boolean }) {
  if (!readerLocal.value || mediaFallbackBusy) return
  const book = currentBook.value as any
  const chapter = currentChapter.value
  if (!book?.id || !chapter?.url) return
  mediaFallbackBusy = true
  try {
    const index = chapters.value.indexOf(chapter)
    const reason = String(payload?.reason ?? '').trim().slice(0, 60) || '播放器报错'
    const permanent = payload?.permanent === true
    const retryable = Number.isInteger(index) && index >= 0
    readerMediaRetryChapter.value = retryable ? index : null
    // 编码/格式不支持、DRM、4xx 属永久失败：提示里不给「重新下载」入口。
    readerMediaRetryAvailable.value = retryable && !readerMediaRetryUsed && !permanent
    const result: any = await call('getContent', {
      sourceUrl: book.origin,
      chapterUrl: chapter.url,
      bookId: book.id,
      chapterIndex: index,
      chapterTitle: chapter.title,
      preferOnline: true,
    })
    const kind = result?.kind ?? 'text'
    if (kind === 'images') readerImages.value = result?.images ?? []
    else if (kind === 'audio' || kind === 'video') readerMedia.value = result?.mediaUrl ?? chapter.url
    readerLocal.value = false
    readerMediaNotice.value = permanent
      ? `第 ${index + 1} 章本地文件不可用（${reason}，无法通过重新下载修复），已切换到在线播放。`
      : `第 ${index + 1} 章本地文件不可用（${reason}），已切换到在线播放。`
  } catch (error) {
    readerMediaNotice.value = `本地文件不可用，在线回退也失败了：${errorText(error)}`
  } finally {
    mediaFallbackBusy = false
  }
}

async function loadBookmarks() {
  if (!currentBook.value?.id) {
    bookmarks.value = []
    return
  }
  try {
    const result = await call('listBookmarks', { bookId: currentBook.value.id })
    bookmarks.value = result.bookmarks ?? []
  } catch {
    bookmarks.value = []
  }
}

async function loadNotes() {
  if (!currentBook.value?.id) {
    notes.value = []
    return
  }
  try {
    const result = await call('listNotes', { bookId: currentBook.value.id })
    notes.value = result.notes ?? []
  } catch {
    notes.value = []
  }
}

/** 当前阅读位置的书签：有锚点时按「同章同段」算，旧书签仍按页码算。 */
function isBookmarkAtCurrentPosition(item: any): boolean {
  if ((item.type ?? 'bookmark') !== 'bookmark') return false
  const anchor = readingAnchor.value
  if (Number(item.chapterIndex) !== (anchor ? Number(anchor.chapterIndex) : chapterIndex.value)) return false
  if (anchor && item.anchor) return Number(item.anchor.paragraphIndex) === anchor.paragraphIndex
  return Number(item.page) === initialPage.value
}

const bookmarkedHere = computed(() => bookmarks.value.some((item: any) => isBookmarkAtCurrentPosition(item)))

async function toggleBookmark() {
  if (!currentBook.value?.id || !currentChapter.value) return
  try {
    const existing = bookmarks.value.find((item: any) => isBookmarkAtCurrentPosition(item))
    if (existing) {
      askDeleteBookmark(existing)
    } else {
      const anchor = readingAnchor.value
      const bookmarkChapter = anchor ? chapters.value[Number(anchor.chapterIndex)] : currentChapter.value
      await call('saveBookmark', {
        bookId: currentBook.value.id,
        chapterIndex: anchor ? Number(anchor.chapterIndex) : chapterIndex.value,
        chapterTitle: bookmarkChapter?.title ?? currentChapter.value.title,
        chapterUrl: bookmarkChapter?.url ?? currentChapter.value.url,
        page: initialPage.value,
        ...(anchor ? { anchor } : {}),
      })
      status.value = '已加书签'
    }
    await loadBookmarks()
    await loadNotes()
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

function askDeleteBookmark(bookmark: any) {
  const chapter = bookmark?.chapterTitle || `第 ${Number(bookmark?.chapterIndex ?? 0) + 1} 章`
  const page = bookmark?.anchor
    ? `第 ${Number(bookmark.anchor.paragraphIndex ?? 0) + 1} 段`
    : `第 ${Number(bookmark?.page ?? 0) + 1} 页`
  requestConfirm({
    kind: 'bookmark',
    title: '删除书签',
    message: `确定删除「${chapter} · ${page}」这个书签吗？`,
    confirmText: '删除书签',
    bookmark,
  })
}

function removeBookmark(bookmark: any) {
  askDeleteBookmark(bookmark)
}

function askDeleteNote(note: any) {
  const label = note?.type === 'underline' ? '划线' : '笔记'
  const preview = String(
    note?.type === 'underline' ? note?.quote || note?.content : note?.content || note?.quote || '',
  ).trim()
  const short = preview.length > 30 ? `${preview.slice(0, 30)}…` : preview
  requestConfirm({
    kind: 'note',
    title: `删除${label}`,
    message: short ? `确定删除「${short}」这条${label}吗？` : `确定删除这条${label}吗？`,
    confirmText: `删除${label}`,
    note,
  })
}

async function addNote() {
  const text = noteDraft.value.trim()
  if (!text || !currentBook.value?.id) return
  try {
    await call('saveNote', {
      bookId: currentBook.value.id,
      chapterIndex: chapterIndex.value,
      chapterTitle: currentChapter.value?.title ?? '',
      chapterUrl: currentChapter.value?.url ?? '',
      page: initialPage.value,
      type: 'note',
      quote: (readerRef.value?.currentPageLines?.() ?? [])[0] ?? '',
      content: text,
    })
    noteDraft.value = ''
    await loadNotes()
    status.value = '笔记已保存'
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

function removeNote(note: any) {
  askDeleteNote(note)
}

function requestConfirm(config: PendingConfirm) {
  if (confirmBusy.value) return
  if (!pendingConfirm.value) confirmReturnFocus = document.activeElement as HTMLElement | null
  pendingConfirm.value = { ...config, bookIds: config.bookIds ? [...config.bookIds] : undefined }
  confirmError.value = ''
  void nextTick(() => confirmCancelButton.value?.focus())
}

function restoreConfirmFocus() {
  const target = confirmReturnFocus
  confirmReturnFocus = null
  void nextTick(() => {
    // 确认框可能盖在笔记/书签面板上；先解除背景 inert，再回焦到触发按钮。
    clearDialogInert()
    if (target?.isConnected) {
      target.focus()
      return
    }
    // 被删的那一行连同触发按钮一起卸载了：回到仍在打开的面板，或主内容区。
    const panel = activeDialogPanel()?.root
    const fallback = panel ? (focusableIn(panel)[0] ?? panel) : document.querySelector<HTMLElement>('.mo-body')
    fallback?.focus()
  })
}

function closeConfirm() {
  if (confirmBusy.value) return
  pendingConfirm.value = null
  confirmError.value = ''
  restoreConfirmFocus()
}

async function acceptConfirm() {
  const target = pendingConfirm.value
  if (!target || confirmBusy.value) return
  confirmBusy.value = true
  confirmError.value = ''
  try {
    if (target.kind === 'source') {
      const name = target.source?.bookSourceName || target.source?.bookSourceUrl || '书源'
      const sourceKey = target.source?.id || target.source?.bookSourceUrl
      await call('deleteSources', { urls: [sourceKey] })
      await refresh()
      status.value = `已删除书源「${name}」`
    } else if (target.kind === 'books') {
      const ids = target.bookIds ?? []
      await call('removeBooks', { ids })
      exitShelfSelect()
      await refresh()
      status.value = `移出书架 ${ids.length} 本`
    } else if (target.kind === 'bookmark') {
      await call('deleteBookmark', { id: target.bookmark.id })
      await loadBookmarks()
      await loadNotes()
      status.value = '已删除书签'
    } else if (target.kind === 'note') {
      await call('deleteNote', { id: target.note.id })
      await loadNotes()
      void loadAllNotes()
      status.value = '已删除笔记'
    }
    pendingConfirm.value = null
    restoreConfirmFocus()
  } catch (error) {
    confirmError.value = errorText(error)
  } finally {
    confirmBusy.value = false
  }
}

async function jumpNote(note: any) {
  const chapter = chapters.value[Number(note.chapterIndex)]
  if (!chapter) return
  notesOpen.value = false
  underlineOpen.value = false
  await openChapter(chapter, Number(note.page ?? 0))
}

async function loadAllNotes() {
  allNotesBusy.value = true
  allNotesError.value = ''
  try {
    const result = await call('listAllNotes')
    allNotes.value = Array.isArray(result) ? result : Array.isArray(result?.notes) ? result.notes : []
    notesReady.value = true
    saveHomeSnapshot()
  } catch (error) {
    allNotesError.value = `笔记读取失败：${errorText(error)}`
  } finally {
    allNotesBusy.value = false
  }
}

let homeSaveTimer: ReturnType<typeof setTimeout> | null = null

/** 首屏快照只写首页需要的字段；节流 400ms，避免统计/笔记连续刷新时反复写 localStorage。 */
function saveHomeSnapshot(): void {
  if (homeSaveTimer) clearTimeout(homeSaveTimer)
  homeSaveTimer = setTimeout(() => {
    try {
      const current = readHomeSnapshot()
      const books = homeReady.value ? shelfBooks.value.map(slimBook) : (current?.books ?? [])
      const next: HomeSnapshot = {
        v: 1,
        savedAt: Date.now(),
        version: version.value,
        books,
        count: homeReady.value ? shelfBooks.value.length : (current?.count ?? books.length),
        sources: homeReady.value ? sources.value.length : (current?.sources ?? 0),
        notes: notesReady.value ? allNotes.value.length : (current?.notes ?? 0),
        rss: rssReady.value ? rssUnreadCount.value : (current?.rss ?? 0),
        stats: stats.value ?? current?.stats ?? null,
      }
      localStorage.setItem(HOME_SNAPSHOT_KEY, JSON.stringify(next))
    } catch {
      // 隐私模式或配额已满：缓存失败不影响真实数据。
    }
  }, 400)
}

/** 从「我的 → 笔记」跳回原文：先按书目打开，再按段落锚点定位。 */
async function jumpAllNote(note: any) {
  const book = shelfBooks.value.find((item) => item.id === note.bookId)
  if (!book) {
    status.value = '这本书已不在书架'
    return
  }
  await openBook(book)
  const chapter = chapters.value[Number(note.chapterIndex) || 0]
  if (!chapter) {
    status.value = '找不到对应章节'
    return
  }
  const anchor = note.anchor && note.anchor.paragraphIndex !== undefined
    ? {
        chapterIndex: Number(note.chapterIndex) || 0,
        paragraphIndex: Number(note.anchor.paragraphIndex) || 0,
        charOffset: Number(note.anchor.start) || 0,
      }
    : null
  await openChapter(chapter, Number(note.page ?? 0), { anchor })
}

function openNoteEditor(note: any) {
  editingNote.value = note
  editingNoteText.value = String(note?.content ?? '')
}

async function saveNoteEdit() {
  const note = editingNote.value
  if (!note?.id) return
  editingNoteBusy.value = true
  try {
    await call('updateNote', { id: note.id, content: editingNoteText.value.trim() })
    editingNote.value = null
    await loadAllNotes()
    await loadNotes()
    status.value = '笔记已更新'
  } catch (error) {
    setErrorStatus(errorText(error))
  } finally {
    editingNoteBusy.value = false
  }
}

function openUnderlines(event?: Event) {
  rememberOverlayTrigger('underline', event)
  underlineLines.value = (readerRef.value?.currentPageLines?.() ?? []).slice(0, 40)
  selectedUnderlines.value = []
  underlineOpen.value = true
  focusDialogPanel('underline')
}

async function saveUnderlines() {
  if (!currentBook.value?.id || selectedUnderlines.value.length === 0) return
  try {
    for (const line of selectedUnderlines.value) {
      await call('saveNote', {
        bookId: currentBook.value.id,
        chapterIndex: chapterIndex.value,
        chapterTitle: currentChapter.value?.title ?? '',
        chapterUrl: currentChapter.value?.url ?? '',
        page: initialPage.value,
        type: 'underline',
        quote: line,
        content: '',
      })
    }
    selectedUnderlines.value = []
    await loadNotes()
    underlineOpen.value = false
    status.value = '已加划线'
  } catch (error) {
    setErrorStatus(errorText(error))
  }
}

async function jumpBookmark(bookmark: any) {
  const chapter = chapters.value[Number(bookmark.chapterIndex)]
  if (!chapter) return
  bookmarksOpen.value = false
  if (bookmark.anchor) {
    await openChapter(chapter, undefined, { anchor: bookmark.anchor })
    return
  }
  await openChapter(chapter, Number(bookmark.page ?? 0))
}

/** 详情页主按钮：PDF 有原文件时默认进原版，其余走文本模式。 */
async function continueReading(): Promise<boolean> {
  if (isPdfReadable.value) {
    void openPdfReader()
    return true
  }
  return continueReadingText()
}

/** 文本模式：沿用原有「继续阅读」逻辑，PDF 书也复用。 */
async function continueReadingText(): Promise<boolean> {
  if (!chapters.value.length) {
    setErrorStatus('这本书还没有可读章节')
    return false
  }
  const record = progress.value
  let target = chapters.value.find((chapter) => !chapter.isVolume && chapter.url)
  if (record) {
    target =
      chapters.value.find((chapter) => chapter.url === record.chapterUrl) ||
      chapters.value[Math.min(Number(record.chapterIndex) || 0, chapters.value.length - 1)] ||
      target
  }
  if (!target) return false
  return await openChapter(target)
}

/** 详情目录点章节：PDF 有原文件、标题又能取回页码时进原版对应页，其余仍进文本模式。 */
async function openTocChapter(chapter: any) {
  const page = pdfPageOfChapterTitle(chapter?.title)
  if (isPdfReadable.value && page !== null) {
    await openPdfReader(page)
    return
  }
  await openChapter(chapter)
}

/** 阅读页目录选章：滚动阅读用锚点落在该章第一段，openChapter 顺手收起底栏。 */
async function openChapterInReader(chapter: any) {
  if (!scrollReading.value) {
    await openChapter(chapter)
    return
  }
  const raw = typeof chapter?.index === 'number' ? chapter.index : chapters.value.indexOf(chapter)
  // 认不出章号就按原来的方式打开，别把书首章当成落点。
  if (!(raw >= 0)) {
    await openChapter(chapter)
    return
  }
  await openChapter(chapter, undefined, { anchor: chapterStartAnchor(raw) })
}

/** 打开 PDF 原版视图：指定页优先，否则从阅读进度里恢复页码与缩放。 */
async function openPdfReader(page?: number) {
  const book = currentBook.value as any
  if (!book?.id) {
    status.value = '请先把这本书加入书架'
    return
  }
  if (!localPdfStatus.value) await loadLocalPdfStatus(book)
  stopSpeech()
  closeReaderDict()
  tocOpen.value = false
  bookmarksOpen.value = false
  clearChapterError()
  pdfError.value = ''
  const info = localPdfStatus.value
  if (!info?.isPdf) pdfError.value = '这本书没有 PDF 原文件，只能阅读文本模式'
  else if (!info.hasOriginal || !info.originalUrl) pdfError.value = '原文件缺失，重新导入同一个 PDF 即可恢复原版阅读'
  const requested = typeof page === 'number' && Number.isFinite(page) ? Math.floor(page) : 0
  if (requested > 0) {
    // 立即并入本地进度：原版首帧渲染前就切回文本时，也能落到同一页对应的章节。
    progress.value = { ...(progress.value ?? {}), bookId: book.id, pdfPage: requested - 1 }
  }
  readerKind.value = 'pdf'
  readerTitle.value = '原版 PDF'
  pdfOriginalUrl.value = info?.isPdf && info?.hasOriginal ? String(info.originalUrl ?? '') : ''
  pdfInitialPage.value =
    requested > 0 ? requested - 1 : Math.max(0, Math.floor(Number(progress.value?.pdfPage ?? 0) || 0))
  pdfInitialZoom.value = Math.min(300, Math.max(50, Number(progress.value?.pdfZoom ?? 100) || 100))
  pdfInitialFitWidth.value = Boolean(progress.value?.pdfFitWidth)
  if (view.value !== 'reader') readerBackView.value = view.value
  view.value = 'reader'
  chrome.value = false
  status.value = `${book.name} · 原版 PDF`
}

/** 记录原版阅读进度：本地先合并进 progress，服务端按同一字段名保存。 */
function onPdfPage(payload: { page: number; total: number; zoom: number; fitWidth: boolean }) {
  progress.value = {
    ...(progress.value ?? {}),
    bookId: currentBook.value?.id,
    pdfPage: payload.page,
    pdfZoom: payload.zoom,
    pdfFitWidth: payload.fitWidth,
  }
  if (!currentBook.value?.id) return
  if (pdfTimer) clearTimeout(pdfTimer)
  pdfTimer = setTimeout(() => {
    if (!currentBook.value?.id) return
    call('saveProgress', {
      bookId: currentBook.value.id,
      pdfPage: payload.page,
      pdfZoom: payload.zoom,
      pdfFitWidth: payload.fitWidth,
    }).catch(() => undefined)
  }, 300)
}

function closePdfReader() {
  view.value = readerBackView.value
  chrome.value = true
}

/** 从原版切到文本：先落到当前页所在章节（空文字页落回上一页），再退回上次的文本进度。 */
async function switchToTextFromPdf() {
  const readable = chapters.value.filter((chapter: any) => !chapter.isVolume && chapter.url)
  if (!readable.length) {
    showReaderHint('没有可读文本，请先缓存或重新导入')
    return
  }
  const page = Math.max(1, Math.floor(Number(progress.value?.pdfPage ?? 0) || 0) + 1)
  const byPage = chapterForPdfPage(readable, page)
  if (byPage) {
    await openChapter(byPage)
    return
  }
  // 章节标题不是页码的旧数据：回到上次读的文本章节。
  const recorded = progress.value?.chapterUrl
    ? chapters.value.find((chapter: any) => !chapter.isVolume && chapter.url === progress.value.chapterUrl)
    : null
  if (recorded) {
    await openChapter(recorded)
    return
  }
  const index = Math.min(page - 1, readable.length - 1)
  await openChapter(readable[index])
}

/** 阅读页的原版 / 文本切换入口。 */
async function togglePdfMode() {
  if (readerKind.value === 'pdf') {
    await switchToTextFromPdf()
    return
  }
  if (!isPdfReadable.value) {
    showReaderHint('没有可用的 PDF 原文件')
    return
  }
  // 从文本进原版：先落到当前章的页，来回切换才不会互相丢位置。
  await openPdfReader(pdfPageOfChapterTitle(currentChapter.value?.title) ?? undefined)
}

const switchOpen = ref(false)
const switchLoading = ref(false)
const switchBusy = ref(false)
const switchPreviewBusy = ref(false)
const switchCandidates = ref<any[]>([])
const switchErrors = ref<Array<{ sourceUrl: string; message: string }>>([])
const switchPreview = ref<any>(null)
const switchPreviewKey = ref('')
const switchError = ref('')

const switchErrorText = computed(() =>
  switchErrors.value.map((item) => `${item.sourceUrl}：${item.message}`).join('；'),
)

function switchCandidateKey(candidate: any) {
  return `${candidate?.sourceUrl ?? ''}|${candidate?.bookUrl ?? ''}`
}

async function openSwitchPanel() {
  const book = currentBook.value as any
  if (!book || String(book.origin ?? '') === 'local') {
    status.value = '本地书不支持换源'
    return
  }
  if (!currentBook.value.id) {
    status.value = '正在加入书架…'
    const added = await addToShelf()
    if (!added) {
      switchOpen.value = false
      return
    }
    if (!currentBook.value?.id) {
      switchOpen.value = false
      setErrorStatus('加入书架失败，无法换源')
      return
    }
    status.value = '已加入书架，正在搜索候选'
  }
  switchOpen.value = true
  switchLoading.value = true
  switchBusy.value = false
  switchPreviewBusy.value = false
  switchCandidates.value = []
  switchErrors.value = []
  switchPreview.value = null
  switchPreviewKey.value = ''
  switchError.value = ''
  try {
    const result: any = await call('findSourceCandidates', { bookId: book.id })
    switchCandidates.value = result?.candidates ?? []
    switchErrors.value = result?.errors ?? []
  } catch (error) {
    switchError.value = errorText(error)
  } finally {
    switchLoading.value = false
  }
}

function closeSwitchPanel() {
  switchOpen.value = false
}

async function previewCandidate(candidate: any) {
  if (!candidate) return
  const key = switchCandidateKey(candidate)
  switchPreviewKey.value = key
  switchPreview.value = null
  switchPreviewBusy.value = true
  switchError.value = ''
  try {
    const result: any = await call('previewSourceCandidate', {
      sourceUrl: candidate.sourceUrl,
      bookUrl: candidate.bookUrl,
    })
    if (switchPreviewKey.value !== key) return
    switchPreview.value = result
    const row = switchCandidates.value.find((item) => switchCandidateKey(item) === key)
    if (row) row.chapterCount = result?.chapterCount ?? 0
  } catch (error) {
    if (switchPreviewKey.value === key) switchError.value = errorText(error)
  } finally {
    if (switchPreviewKey.value === key) switchPreviewBusy.value = false
  }
}

async function confirmSwitch() {
  const book = currentBook.value as any
  const candidate = switchCandidates.value.find(
    (item) => switchCandidateKey(item) === switchPreviewKey.value,
  )
  if (!book?.id || !candidate || !switchPreview.value) return
  const wasReader = view.value === 'reader'
  switchBusy.value = true
  switchError.value = ''
  try {
    const result: any = await call('switchBookSource', {
      bookId: book.id,
      sourceUrl: candidate.sourceUrl,
      bookUrl: candidate.bookUrl,
    })
    Object.assign(currentBook.value as any, result.book ?? {})
    chapters.value = result.chapters ?? []
    progress.value = result.progress ?? null
    switchOpen.value = false
    await loadBookmarks()
    await loadNotes()
    await refresh()
    status.value = `已换源 · ${chapters.value.length} 章`
    if (wasReader) {
      const record = result.progress
      const readable = chapters.value.filter((chapter: any) => !chapter.isVolume && chapter.url)
      const target =
        (record && readable.find((chapter: any) => chapter.url === record.chapterUrl)) ||
        (record && readable[Math.min(Number(record.chapterIndex) || 0, readable.length - 1)]) ||
        readable[0]
      if (target) await openChapter(target, Number(record?.position ?? 0))
    }
  } catch (error) {
    switchError.value = errorText(error)
  } finally {
    switchBusy.value = false
  }
}

/** 漫画翻到新页：页码是图片页的进度（文字阅读已无页码，位置由 anchor 事件保存）。 */
function onPage(payload: { page: number; total: number }) {
  initialPage.value = payload.page
  if (!currentBook.value?.id) return
  if (pageTimer) clearTimeout(pageTimer)
  pageTimer = setTimeout(() => {
    if (!currentBook.value?.id || !currentChapter.value) return
    call('saveProgress', {
      bookId: currentBook.value.id,
      chapterIndex: chapterIndex.value,
      chapterTitle: currentChapter.value.title,
      chapterUrl: currentChapter.value.url,
      position: payload.page,
    }).catch(() => undefined)
  }, 600)
}

/** ScrollReader 视口顶部段落变化：滚动阅读的唯一位置来源。 */
function onReaderAnchor(anchor: ParagraphAnchor) {
  if (!anchor) return
  // 旧页码迁移（#186）：首次从旧进度打开时，用刚排好的本章总页数把旧页码折算成段落锚点。
  // 只做一次；已有锚点的书不会再走到这里，之后一律只认锚点。
  const pending = legacyOpenMigration
  if (pending && pending.chapterIndex === anchor.chapterIndex) {
    const totalPages = Number(readerRef.value?.total) || 1
    if (totalPages > 1) {
      legacyOpenMigration = null
      const resolution = resolveLegacyOpenAnchor({
        chapterIndex: pending.chapterIndex,
        chapterText: renderContent.value,
        fromSavedProgress: true,
        legacyPosition: pending.legacyPosition,
        legacyTotalPages: totalPages,
      })
      if (resolution?.migrated) {
        readingAnchor.value = resolution.anchor
        saveReadingAnchor(resolution.anchor, true)
        // 视口也挪到折算位置：随后滚动回报的锚点与已落盘的一致，重开不会漂。
        readerRef.value?.gotoAnchor?.(resolution.anchor)
        return
      }
    }
  }
  readingAnchor.value = anchor
  saveReadingAnchor(anchor)
}

let comicQualityTimer: ReturnType<typeof setTimeout> | null = null

/** 漫画画质按书保存：滑杆连续拖动时合并成一次落库，避免每帧都写设置。 */
function onComicQuality(payload: {
  brightness: number
  contrast: number
  grayscale: boolean
  inkMode: boolean
}) {
  const patch = {
    comicBrightness: payload.brightness,
    comicContrast: payload.contrast,
    comicGrayscale: payload.grayscale,
    comicInkMode: payload.inkMode,
  }
  Object.assign(settings.value, patch)
  const bookId = currentBook.value?.id
  if (bookId) Object.assign(bookOverrides.value, patch)
  if (comicQualityTimer) clearTimeout(comicQualityTimer)
  comicQualityTimer = setTimeout(() => {
    comicQualityTimer = null
    if (!bookId) {
      void persistSettings()
      return
    }
    call('saveSettings', { bookId, settings: patch })
      .then((result: any) => {
        if (result?.bookOverrides) bookOverrides.value = result.bookOverrides
      })
      .catch((error: unknown) => {
        settingsError.value = `画质保存失败：${errorText(error)}`
      })
  }, 400)
}

const speechSupported = computed(
  () =>
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined',
)

const chineseSpeechVoices = computed(() =>
  speechVoices.value.filter((voice) => voice.lang?.toLowerCase().startsWith('zh')),
)

/** 当前生效的朗读引擎；系统默认/系统引擎/HTTP 接口三选一 */
const speechEnginePlan = computed(() =>
  resolveTtsEngine(effectiveSettings.value, {
    supported: speechSupported.value,
    loaded: speechVoicesLoaded.value,
    voiceLangs: speechVoices.value.map((voice) => voice.lang),
  }),
)

/** 入口禁用原因；HTTP 引擎不依赖系统音色，缺规则/缺密钥时同样给可读原因 */
const speechBlockedReason = computed(() => {
  const plan = speechEnginePlan.value
  return plan.kind === 'blocked' ? plan.message : ''
})

// 朗读不可用不再在进入阅读页时弹提示:入口保持禁用并带 title,用户打开「更多」时
// 在面板底部/设置朗读分组里看到具体原因;真正点朗读时 toggleSpeechPlay 会给出提示。

/** 阅读页高亮：朗读范围优先，其次搜索命中范围 */
const readerHighlight = computed(() => speechHighlight.value ?? highlightText.value)

/** 更多面板的入口：底栏/工具条只放「更多」，具体能力由纯模块列清单（#185）。 */
const readerMoreEntries = computed(() =>
  morePanelEntries({
    readerKind: readerKind.value,
    canSwitchSource: Boolean(currentBook.value) && String(currentBook.value?.origin ?? '') !== 'local',
    chapterIndex: chapterIndex.value,
    chapterCount: chapters.value.length,
    bookmarked: bookmarkedHere.value,
    speechStatus: speechStatus.value,
    speechBlocked: speechBlockedReason.value !== '',
  }),
)

/**
 * 更多面板的图标（照起点的一排四格）：线性图标 + 12px 文字，
 * 只画描边不填充，随主题取色。键与 ReaderMoreAction 对齐。
 */
const MORE_ENTRY_ICONS: Record<string, string[]> = {
  bookmark: ['M12 4.3l2.35 4.76 5.25.77-3.8 3.7.9 5.23L12 16.25 6.3 18.76l.9-5.23-3.8-3.7 5.25-.77z'],
  bookmarks: ['M7 4.5h10a1 1 0 0 1 1 1V20l-6-3.7L6 20V5.5a1 1 0 0 1 1-1z'],
  notes: ['M4.5 19.5h4L19 9l-4-4L4.5 15.5v4z', 'M13.8 6.2l4 4'],
  review: ['M5 5.5h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9.5L5 19V6.5a1 1 0 0 1 1-1z'],
  edit: ['M4.5 5.5h9M4.5 12h6M4.5 18.5h6', 'M14.5 19.5l5-5-2-2-5 5v2h2z'],
  speech: ['M4.5 10v4h3l4 3.2V6.8L7.5 10h-3z', 'M15 9.5a4 4 0 0 1 0 5', 'M17.6 7.4a7.5 7.5 0 0 1 0 9.2'],
  'speech-stop': ['M4.5 10v4h3l4 3.2V6.8L7.5 10h-3z', 'M15 9.5v5M18 9.5v5'],
  'switch-source': ['M4 8.5h11l-3-3', 'M20 15.5H9l3 3'],
  'prev-chapter': ['M6.5 14.5L12 9l5.5 5.5'],
  'next-chapter': ['M6.5 9.5L12 15l5.5-5.5'],
}

function moreEntryIcon(action: string): string[] {
  return MORE_ENTRY_ICONS[action] ?? MORE_ENTRY_ICONS.notes!
}

function clearSpeechVoiceWait() {
  if (speechVoiceWaitTimer) {
    window.clearTimeout(speechVoiceWaitTimer)
    speechVoiceWaitTimer = 0
  }
}

/**
 * 读取音色列表：一次拿不到（Chrome 常见）就等 voiceschanged；
 * 等待窗口结束仍为空即认定为「没有中文音色」，禁用朗读入口并说明原因。
 */
function loadSpeechVoices() {
  if (!speechSupported.value) return
  let voices: SpeechSynthesisVoice[] = []
  try {
    voices = window.speechSynthesis?.getVoices?.() ?? []
  } catch {
    voices = []
  }
  if (voices.length > 0) {
    speechVoices.value = voices
    speechVoicesLoaded.value = true
    clearSpeechVoiceWait()
    return
  }
  if (speechVoicesLoaded.value || speechVoiceWaitTimer) return
  speechVoiceWaitTimer = window.setTimeout(() => {
    speechVoiceWaitTimer = 0
    speechVoicesLoaded.value = true
  }, SPEECH_VOICE_WAIT_MS)
}

function pickSpeechVoice(mode: 'default' | 'voice' = 'voice'): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices?.() ?? []
  if (mode === 'voice') {
    const wanted = effectiveSettings.value.ttsVoice
    if (wanted) {
      const matched = voices.find((voice) => voice.voiceURI === wanted)
      if (matched) return matched
    }
  }
  return voices.find((voice) => voice.lang?.toLowerCase().startsWith('zh')) ?? null
}

function syncSpeechSegment() {
  speechSegmentIndex.value = speechCursor?.index ?? 0
  speechSegmentTotal.value = speechCursor?.total ?? 0
}

function currentSpeechRate(): number {
  return normalizeTtsRate(effectiveSettings.value.ttsRate)
}

/** 高亮越屏时静默切页（goto 直接复位视口），不做子串匹配 */
function alignSpeechPage(offset: number) {
  if (readerKind.value !== 'text' || document.hidden) return
  const reader = readerRef.value
  const target = reader?.pageForOffset?.(offset)
  if (typeof target !== 'number' || target < 0) return
  if (target === Number(reader?.page)) return
  reader?.goto?.(target)
}

function cancelSpeechUtterance() {
  speechToken += 1
  try {
    window.speechSynthesis?.cancel()
  } catch {
    // 取消失败不影响后续重建
  }
  speechUtterance = null
  if (speechResumeTimer) {
    clearTimeout(speechResumeTimer)
    speechResumeTimer = undefined
  }
  speechAudioPaused = false
  resetHttpSpeechQueue()
  if (speechAudio) {
    try {
      speechAudio.pause()
      speechAudio.removeAttribute('src')
      speechAudio.load()
    } catch {
      // 忽略：下一次播放会重新赋值
    }
  }
}

function speechAudioElement(): HTMLAudioElement {
  if (!speechAudio) {
    speechAudio = new Audio()
    speechAudio.preload = 'auto'
  }
  return speechAudio
}

/** 服务端返回 { kind:'audio', mime, base64 } 或 { kind:'url', url } */
function speechAudioSource(result: any, mimeFallback: string): string {
  if (result?.kind === 'audio' && result.base64) {
    return `data:${result.mime || mimeFallback || 'audio/mpeg'};base64,${result.base64}`
  }
  if (result?.kind === 'url' && result.url) return String(result.url)
  throw new Error('语音接口没有返回音频')
}

/** 按当前引擎分派：系统朗读走 speechSynthesis，HTTP 走服务端代理 */
function speakCurrentSegment() {
  const plan = speechEnginePlan.value
  if (plan.kind === 'blocked') {
    speechStatus.value = 'paused'
    speechNotice.value = plan.message
    return
  }
  if (plan.kind === 'http') {
    void speakHttpSegment(plan.rule)
    return
  }
  speakSystemSegment(plan.mode)
}

/** 系统朗读：boundary 用绝对偏移，不做子串匹配；字符级高亮只在这里出现 */
function speakSystemSegment(mode: 'default' | 'voice') {
  const cursor = speechCursor
  if (!cursor) return
  const synth = window.speechSynthesis
  if (!synth || !speechSupported.value) {
    stopSpeech(SPEECH_UNSUPPORTED_MESSAGE)
    return
  }
  const text = cursor.remainingText()
  if (!text.trim()) {
    advanceSpeechSegment()
    return
  }
  const token = ++speechToken
  speechUserCancel = false
  const utterance = new SpeechSynthesisUtterance(text)
  speechUtterance = utterance
  const voice = pickSpeechVoice(mode)
  utterance.lang = voice?.lang || 'zh-CN'
  utterance.rate = currentSpeechRate()
  if (voice) utterance.voice = voice
  const baseOffset = cursor.charOffset
  utterance.onstart = () => {
    if (token !== speechToken) return
    const range = cursor.highlightRange()
    speechHighlight.value = range
    if (range) alignSpeechPage(range.start)
  }
  utterance.onboundary = (event: SpeechSynthesisEvent) => {
    if (token !== speechToken || speechStatus.value === 'idle') return
    if (typeof event.charIndex !== 'number') return
    cursor.setBoundary(baseOffset + event.charIndex)
    const range = cursor.highlightRange()
    speechHighlight.value = range
    if (range) alignSpeechPage(range.start)
  }
  utterance.onend = () => {
    if (token !== speechToken || speechStatus.value === 'idle') return
    speechHighlight.value = null
    advanceSpeechSegment()
  }
  utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
    if (token !== speechToken || speechStatus.value === 'idle') return
    const action = classifySpeechError(event?.error, speechUserCancel)
    if (action === 'ignore') return
    if (action === 'retry' && !speechBusyRetried) {
      speechBusyRetried = true
      cancelSpeechUtterance()
      speakCurrentSegment()
      return
    }
    if (action === 'not-allowed') {
      speechNotAllowed = true
      speechStatus.value = 'paused'
      speechNotice.value = SPEECH_NOT_ALLOWED_NOTICE
      showReaderHint(SPEECH_NOT_ALLOWED_NOTICE)
      return
    }
    stopSpeech(speechErrorNotice(event?.error))
  }
  synth.speak(utterance)
}

function failHttpSpeech(message: string) {
  speechHttpBusy.value = false
  speechHttpFailed.value = true
  speechStatus.value = 'paused'
  speechNotice.value = message || 'HTTP 朗读失败'
  showReaderHint(message || 'HTTP 朗读失败')
}

function resetHttpSpeechQueue() {
  speechHttpRule = null
  speechHttpChunks = []
  speechHttpChunkIndex = 0
}

/**
 * HTTP 朗读：段级高亮（没有词级时间戳就不伪造字符级）。
 * 超长段先按句切成多次请求；音频规则的块上限是 3000 字，JSON 地址规则 280 字。
 */
function speakHttpSegment(rule: TtsHttpRule) {
  const cursor = speechCursor
  if (!cursor) return
  const text = cursor.remainingText()
  if (!text.trim()) {
    advanceSpeechSegment()
    return
  }
  const limit = rule.responseType === 'json' ? TTS_CHUNK_CHARS : TTS_TEXT_MAX
  const chunks = splitTtsText(text, limit)
  speechHttpRule = rule
  speechHttpChunks = chunks.length > 0 ? chunks : [text]
  speechHttpChunkIndex = 0
  speechUserCancel = false
  speechHttpFailed.value = false
  const range = cursor.highlightRange()
  speechHighlight.value = range
  if (range) alignSpeechPage(range.start)
  void speakHttpChunk()
}

/** 合成并播放当前块；一块放完才请求下一块，暂停时保留块位置 */
async function speakHttpChunk() {
  const rule = speechHttpRule
  const text = speechHttpChunks[speechHttpChunkIndex]
  if (!rule || !text) {
    speechHighlight.value = null
    advanceSpeechSegment()
    return
  }
  const token = ++speechToken
  speechHttpBusy.value = true
  if (speechHttpChunkIndex === 0) speechNotice.value = '正在合成语音…'
  try {
    const result: any = await call('ttsSynthesize', {
      ruleId: rule.id,
      text,
      rate: currentSpeechRate(),
    })
    if (token !== speechToken || !speechCursor || speechStatus.value === 'idle') return
    speechHttpBusy.value = false
    playHttpResult(result, rule, token, () => {
      if (token !== speechToken || speechStatus.value === 'idle') return
      speechHttpChunkIndex += 1
      if (speechHttpChunkIndex < speechHttpChunks.length) {
        void speakHttpChunk()
        return
      }
      speechHighlight.value = null
      advanceSpeechSegment()
    })
    speechNotice.value = ''
    speechStatus.value = 'speaking'
  } catch (error) {
    if (token !== speechToken) return
    speechHttpBusy.value = false
    if ((error as any)?.name === 'NotAllowedError') {
      failHttpSpeech('浏览器拦住了自动播放，点「继续」重试')
      return
    }
    failHttpSpeech(errorText(error))
  }
}

/** 把服务端结果塞进复用的 audio 元素；播放失败统一落到 failHttpSpeech */
function playHttpResult(result: any, rule: TtsHttpRule, token: number, onDone: () => void) {
  const audio = speechAudioElement()
  speechAudioPaused = false
  audio.onended = () => {
    if (token !== speechToken || speechStatus.value === 'idle') return
    speechAudioPaused = false
    onDone()
  }
  audio.onerror = () => {
    if (token !== speechToken || speechStatus.value === 'idle') return
    failHttpSpeech('音频播放失败，检查网络或接口返回格式')
  }
  audio.src = speechAudioSource(result, rule.mime)
  const playing = audio.play()
  if (playing && typeof playing.catch === 'function') {
    playing.catch((error: any) => {
      if (token !== speechToken) return
      failHttpSpeech(
        error?.name === 'NotAllowedError'
          ? '浏览器拦住了自动播放，点「继续」重试'
          : '音频播放失败，检查网络或接口返回格式',
      )
    })
  }
}

/** HTTP 失败后的「重试」：从当前段重新合成 */
function retryHttpSpeech() {
  if (speechStatus.value === 'idle') return
  speechHttpFailed.value = false
  speechBusyRetried = false
  speechNotAllowed = false
  speechStatus.value = 'speaking'
  speechNotice.value = ''
  if (speechEnginePlan.value.kind === 'http' && speechHttpRule && speechHttpChunks.length > 0) {
    void speakHttpChunk()
    return
  }
  speakCurrentSegment()
}

/**
 * HTTP 失败后的「改用系统」：直接写本书覆盖，再继续当前段。
 * 不能只改 settings.ttsEngine——全局作用域下书级 http 覆盖仍会生效。
 */
async function fallbackToSystemSpeech() {
  speechHttpFailed.value = false
  speechStatus.value = 'paused'
  speechNotice.value = '正在切换…'
  const bookId = currentBook.value?.id
  try {
    if (bookId) {
      await call('saveSettings', { bookId, settings: { ttsEngine: 'system' } })
      await loadSettings()
    } else {
      settings.value.ttsEngine = 'system'
      await persistSettings()
    }
  } catch (error) {
    failHttpSpeech(errorText(error))
    return
  }
  speechHttpFailed.value = false
  loadSpeechVoices()
  if (!pickSpeechVoice('voice')) {
    speechStatus.value = 'paused'
    speechNotice.value = SPEECH_NO_VOICE_MESSAGE
    showReaderHint(SPEECH_NO_VOICE_MESSAGE)
    return
  }
  speechStatus.value = 'speaking'
  speechNotice.value = ''
  showReaderHint('本书改用系统朗读')
  speakCurrentSegment()
}

/** 当前段念完：有下一段继续，否则走章末续章/停止 */
function advanceSpeechSegment() {
  const cursor = speechCursor
  if (!cursor) return
  if (cursor.advance() === 'next') {
    speechBusyRetried = false
    syncSpeechSegment()
    speakCurrentSegment()
    return
  }
  void finishSpeechChapter()
}

/** 章末：连续朗读开则加载下一章并从标题后第一段继续，否则停在章末 */
async function finishSpeechChapter() {
  // 「本章结束」：到章末就停，不自动进下一章（优先级高于连续朗读）
  if (speechStopMode.value === 'chapter') {
    stopSpeech('已到本章结束')
    return
  }
  const hasNext = chapterIndex.value >= 0 && chapterIndex.value < chapters.value.length - 1
  if (!effectiveSettings.value.ttsContinuous) {
    stopSpeech()
    showReaderHint('已读完本章')
    return
  }
  if (!hasNext) {
    stopSpeech('已到全书末尾')
    return
  }
  const target = chapters.value[chapterIndex.value + 1]
  if (!target) {
    stopSpeech('已到全书末尾')
    return
  }
  speechLoading.value = true
  speechNotice.value = '正在加载下一章…'
  const ok = await openChapter(target, 0, { keepSpeech: true })
  speechLoading.value = false
  if (speechStatus.value === 'idle') return
  if (!ok) {
    stopSpeech('下一章加载失败，朗读已停止')
    return
  }
  await nextTick()
  speechPlan = buildSpeechPlan(readerTitle.value, renderContent.value)
  speechCursor = new SpeechCursor(speechPlan)
  speechChapterTitle.value = readerTitle.value
  if (speechCursor.segment?.kind === 'title') speechCursor.setIndex(1)
  syncSpeechSegment()
  if (!speechCursor.segment || speechCursor.segment.kind === 'title') {
    stopSpeech('下一章没有可朗读的正文')
    return
  }
  speechNotice.value = ''
  speechNotAllowed = false
  speechBusyRetried = false
  if (speechStatus.value === 'paused') {
    speechHighlight.value = speechCursor.highlightRange()
    return
  }
  speechStatus.value = 'speaking'
  speakCurrentSegment()
}

function startSpeech() {
  if (view.value !== 'reader' || readerKind.value !== 'text') return
  loadSpeechVoices()
  const engine = speechEnginePlan.value
  if (engine.kind === 'blocked') {
    speechVoicesLoaded.value = true
    showReaderHint(engine.message)
    return
  }
  // 系统朗读需要有中文音色；HTTP 引擎不依赖系统音色。
  // 音色列表还没回来时也先提示，避免拿默认（可能是英文）音色念中文。
  if (engine.kind === 'system' && !pickSpeechVoice(engine.mode)) {
    speechVoicesLoaded.value = true
    showReaderHint(SPEECH_NO_VOICE_MESSAGE)
    return
  }
  if (!renderContent.value.trim()) {
    showReaderHint('本章没有可朗读的内容')
    return
  }
  cancelSpeechUtterance()
  speechBusyRetried = false
  speechUserCancel = false
  speechNotAllowed = false
  speechHttpFailed.value = false
  speechHttpBusy.value = false
  speechPlan = buildSpeechPlan(readerTitle.value, renderContent.value)
  speechCursor = new SpeechCursor(speechPlan)
  speechChapterTitle.value = readerTitle.value
  if (speechPlan.segments.length === 0) {
    stopSpeech('本章没有可朗读的内容')
    return
  }
  if (autoScrollStatus.value !== 'idle') {
    autoScroll.addPauseReason('tts')
    refreshAutoScrollState()
  }
  void ensureKeepAwake().acquire()
  const reader = readerRef.value
  const range = reader?.currentPageRange?.() ?? null
  const pageStart = range && range.start >= 0 ? range.start : 0
  if (pageStart <= 0) {
    speechCursor.setIndex(0)
  } else {
    const index = segmentIndexForOffset(speechPlan, pageStart)
    if (index >= 0) {
      speechCursor.setIndex(index)
      const segment = speechCursor.segment
      if (segment && segment.kind === 'paragraph' && pageStart > segment.start) {
        speechCursor.setBoundary(pageStart - segment.start)
      }
    }
  }
  syncSpeechSegment()
  speechNotice.value = ''
  speechStatus.value = 'speaking'
  speakCurrentSegment()
}

function pauseSpeech() {
  if (speechStatus.value !== 'speaking') return
  speechUserCancel = true
  speechStatus.value = 'paused'
  speechNotice.value = '已暂停'
  if (speechResumeTimer) {
    clearTimeout(speechResumeTimer)
    speechResumeTimer = undefined
  }
  if (speechEnginePlan.value.kind === 'http') {
    // 在途请求作废，避免暂停后音频突然出声；恢复时重新合成当前段
    if (speechHttpBusy.value) {
      speechHttpBusy.value = false
      speechToken += 1
    }
    speechAudioPaused = Boolean(speechAudio && !speechAudio.paused)
    speechAudio?.pause()
    return
  }
  const synth = window.speechSynthesis
  if (!synth) return
  try {
    synth.pause()
  } catch {
    // 忽略：恢复时统一兜底
  }
}

/** 继续：系统朗读 400ms 内没恢复 speaking 就重念该段；HTTP 朗读接着放或重新合成 */
function resumeSpeech() {
  if (speechStatus.value !== 'paused') return
  speechUserCancel = false
  speechNotice.value = ''
  if (autoScrollStatus.value === 'running') {
    autoScroll.addPauseReason('tts')
    refreshAutoScrollState()
  }
  if (speechEnginePlan.value.kind === 'http') {
    speechStatus.value = 'speaking'
    if (speechAudioPaused && speechAudio?.src && !speechHttpFailed.value) {
      speechAudioPaused = false
      const audio = speechAudio
      void audio.play().catch(() => {
        if (speechStatus.value === 'speaking') retryHttpSpeech()
      })
      return
    }
    speechAudioPaused = false
    speechHttpFailed.value = false
    if (speechHttpRule && speechHttpChunks.length > 0) {
      void speakHttpChunk()
      return
    }
    speakCurrentSegment()
    return
  }
  const synth = window.speechSynthesis
  if (!synth) return
  if (!speechUtterance || speechNotAllowed) {
    speechNotAllowed = false
    speechBusyRetried = false
    cancelSpeechUtterance()
    speechStatus.value = 'speaking'
    speakCurrentSegment()
    return
  }
  speechStatus.value = 'speaking'
  try {
    synth.resume()
  } catch {
    // 恢复失败走下面的兜底
  }
  if (speechResumeTimer) clearTimeout(speechResumeTimer)
  speechResumeTimer = setTimeout(() => {
    speechResumeTimer = undefined
    if (speechStatus.value !== 'speaking') return
    if (synth.speaking) return
    cancelSpeechUtterance()
    speakCurrentSegment()
  }, 400)
}

function toggleSpeechPlay() {
  if (speechStatus.value === 'idle') startSpeech()
  else if (speechStatus.value === 'speaking') pauseSpeech()
  else resumeSpeech()
}

/** 上一段/下一段：暂停中只移动位置，播放中立即从新段开头念 */
function moveSpeechSegment(direction: -1 | 1) {
  if (speechStatus.value === 'idle') {
    showReaderHint('先点「朗读」开始')
    return
  }
  const cursor = speechCursor
  if (!cursor) return
  if (direction > 0 && cursor.isLast) {
    cancelSpeechUtterance()
    void finishSpeechChapter()
    return
  }
  const wasPaused = speechStatus.value === 'paused'
  speechNotAllowed = false
  speechBusyRetried = false
  cancelSpeechUtterance()
  const moved = direction > 0 ? cursor.next() : cursor.prev()
  if (!moved) cursor.setBoundary(0)
  syncSpeechSegment()
  speechHighlight.value = cursor.highlightRange()
  if (wasPaused) {
    speechStatus.value = 'paused'
    return
  }
  speechStatus.value = 'speaking'
  speakCurrentSegment()
}

function stopSpeech(notice = '') {
  const wasActive = speechStatus.value !== 'idle' || speechLoading.value || speechCursor !== null
  speechUserCancel = true
  cancelSpeechUtterance()
  speechStatus.value = 'idle'
  speechNotAllowed = false
  speechLoading.value = false
  speechHighlight.value = null
  speechNotice.value = ''
  speechHttpBusy.value = false
  speechHttpFailed.value = false
  speechStopTimer.cancel()
  speechStopChoice.value = 'off'
  speechCursor = null
  speechPlan = null
  speechSegmentIndex.value = 0
  speechSegmentTotal.value = 0
  speechChapterTitle.value = ''
  if (!wasActive) return
  // 朗读结束只摘掉 tts 原因：自动滚动应从暂停处继续，用户自己的暂停不受影响。
  if (autoScroll.pausedReasons.includes('tts')) {
    autoScroll.removePauseReason('tts')
    refreshAutoScrollState()
  }
  if (autoScroll.status !== 'running') releaseKeepAwake()
  // 停止朗读立即落一次阅读进度，不等 600ms 防抖
  flushReaderProgress()
  if (notice) showReaderHint(notice)
}

/** 离开阅读页立即落一次进度，避免 600ms 防抖丢掉最后一次滚动 */
function flushReaderProgress() {
  flushReadingAnchor()
  if (pageTimer) {
    clearTimeout(pageTimer)
    pageTimer = undefined
  }
  if (!currentBook.value?.id || !currentChapter.value) return
  if (readerKind.value === 'pdf') return
  // 滚动阅读的位置已经由锚点落盘，旧页码字段不再回写（#179）。
  if (scrollReading.value) return
  const raw = Number(initialPage.value)
  const position = Number.isFinite(raw) && raw >= 0 && raw !== Number.MAX_SAFE_INTEGER ? raw : 0
  call('saveProgress', {
    bookId: currentBook.value.id,
    chapterIndex: chapterIndex.value,
    chapterTitle: currentChapter.value.title,
    chapterUrl: currentChapter.value.url,
    position,
  }).catch(() => undefined)
}

/** 定时停止：分钟档交给 SpeechStopTimer，「本章结束」由 finishSpeechChapter 判断 */
function applySpeechStopChoice() {
  speechStopTimer.cancel()
  const choice = speechStopChoice.value
  if (choice === 'chapter') {
    showReaderHint('本章读完后停止')
    return
  }
  if (choice === 'off') {
    showReaderHint('定时停止已关闭')
    return
  }
  const minutes = choice === 'custom'
    ? Math.min(180, Math.max(1, Math.round(Number(speechStopMinutes.value) || 30)))
    : Number(choice)
  speechStopMinutes.value = minutes
  speechStopTimer.start(minutes)
  showReaderHint(`${minutes} 分钟后停止朗读`)
}

/** 加一条内置 HTTP 规则（百度/阿里云），用户只需再填密钥 */
function addTtsPreset(presetId: 'baidu' | 'aliyun') {
  const preset = ttsHttpRulePresets().find((item) => item.id === presetId)
  if (!preset) return
  const used = new Set(settings.value.ttsHttpRules.map((item) => item.id))
  let id = preset.id
  let index = 2
  while (used.has(id)) {
    id = `${preset.id}-${index}`
    index += 1
  }
  settings.value.ttsHttpRules = [
    ...settings.value.ttsHttpRules,
    { ...preset, id, name: index > 2 ? `${preset.name} ${index - 1}` : preset.name },
  ]
  settings.value.ttsHttpRuleId = id
  settings.value.ttsEngine = 'http'
  void persistSettings()
}

function removeTtsRule(id: string) {
  settings.value.ttsHttpRules = settings.value.ttsHttpRules.filter((item) => item.id !== id)
  if (settings.value.ttsHttpRuleId === id) {
    settings.value.ttsHttpRuleId = settings.value.ttsHttpRules[0]?.id ?? ''
  }
  void persistSettings()
}

/** 请求头按「一行一个 Name: value」编辑，比手写 JSON 少出错 */
function updateTtsRuleHeaders(rule: TtsHttpRule, event: Event) {
  const text = (event.target as HTMLTextAreaElement).value
  rule.headers = text
    .split('\n')
    .map((line) => {
      const index = line.indexOf(':')
      if (index <= 0) return null
      return { name: line.slice(0, index).trim(), value: line.slice(index + 1).trim() }
    })
    .filter((item): item is { name: string; value: string } => Boolean(item?.name))
  void persistSettings()
}

/** 测试按钮：先落库（服务端读已存规则），再合成一句并试播 */
async function testTtsHttpRule(rule: TtsHttpRule) {
  if (speechStatus.value !== 'idle') {
    ttsTestNotice.value = '先停止朗读再测试'
    return
  }
  ttsTestNotice.value = '正在测试…'
  try {
    await persistSettings()
    const result: any = await call('ttsSynthesize', { ruleId: rule.id, text: '这是一段朗读测试。', rate: 1 })
    // 测试用独立 audio，避免和正文朗读共用元素互相覆盖
    const audio = new Audio()
    audio.onended = () => {
      ttsTestNotice.value = '测试成功：已听到声音'
    }
    audio.onerror = () => {
      ttsTestNotice.value = '接口返回的音频无法播放'
    }
    audio.src = speechAudioSource(result, rule.mime)
    await audio.play()
    ttsTestNotice.value = '测试成功'
  } catch (error) {
    ttsTestNotice.value = errorText(error)
  }
}

function showReaderHint(text: string) {
  readerHint.value = text
  readerHintLive.value = text
  if (readerHintTimer) clearTimeout(readerHintTimer)
  readerHintTimer = setTimeout(() => {
    readerHint.value = ''
  }, 4000)
}

function openToc(event?: Event) {
  rememberOverlayTrigger('toc', event)
  tocOpen.value = true
  focusDialogPanel('toc')
}

function openBookmarks(event?: Event) {
  rememberOverlayTrigger('bookmarks', event)
  bookmarksOpen.value = true
  focusDialogPanel('bookmarks')
}

function openNotes(event?: Event) {
  rememberOverlayTrigger('notes', event)
  notesOpen.value = true
  focusDialogPanel('notes')
}

function openReaderSearch(event?: Event) {
  if (readerKind.value !== 'text') return
  if (!currentBook.value?.id) {
    showReaderHint('加入书架后可搜索')
    return
  }
  rememberOverlayTrigger('search', event)
  readerSearchOpen.value = true
  readerSearchHint.value = ''
  focusDialogPanel('search')
}

function closeReaderSearch() {
  readerSearchOpen.value = false
}

/** 退出阅读页：先把最后读到的段落落盘，再回详情（否则抖动中的锚点会丢）。 */
function leaveReader() {
  flushReadingAnchor()
  closeReaderMore()
  view.value = readerBackView.value
}

function openReaderMore(event?: Event) {
  rememberOverlayTrigger('more', event)
  morePanelAnchor.value = readerMoreAnchor(event)
  morePanelOpen.value = true
  focusDialogPanel('more')
}

/**
 * 电脑上「更多」贴着触发按钮弹出：顶边与按钮顶边齐平，右边距工具条 12px，
 * 高度随内容；窗口不够高时由 CSS 的 max-height 兜住再滚。
 */
function readerMoreAnchor(event?: Event): { top: number; right: number; max: number } | null {
  if (!showDesktopRail.value) return null
  const trigger = (event?.currentTarget ?? null) as HTMLElement | null
  const reader = (document.querySelector('.mo-reader') as HTMLElement | null) ?? null
  if (!trigger || !reader) return null
  const rect = trigger.getBoundingClientRect()
  const area = reader.getBoundingClientRect()
  const top = Math.max(12, Math.round(rect.top - area.top))
  return {
    top,
    right: Math.max(12, Math.round(area.right - rect.left + 12)),
    // 顶边钉在按钮上，剩下的空间就是它能占的高度，超出让它自己滚。
    max: Math.max(160, Math.round(area.height - top - 16)),
  }
}

function closeReaderMore() {
  morePanelOpen.value = false
}

/** 更多面板只做入口分发，具体逻辑全部复用既有按钮的处理函数。 */
function runReaderMore(action: ReaderMoreAction) {
  morePanelOpen.value = false
  switch (action) {
    case 'bookmark':
      void toggleBookmark()
      break
    case 'bookmarks':
      openBookmarks()
      break
    case 'notes':
      openNotes()
      break
    case 'review':
      void openReview()
      break
    case 'edit':
      openChapterEdit()
      break
    case 'speech':
      toggleSpeechPlay()
      break
    case 'speech-stop':
      stopSpeech()
      break
    case 'switch-source':
      void openSwitchPanel()
      break
    case 'prev-chapter':
      openAdjacent(-1)
      break
    case 'next-chapter':
      openAdjacent(1)
      break
  }
}

async function runReaderSearch(fromIndex: number, reset: boolean) {
  const key = readerSearchKey.value.trim()
  if (!key) {
    readerSearchHint.value = '请输入关键词'
    return
  }
  const bookId = currentBook.value?.id
  if (!bookId) {
    readerSearchHint.value = '加入书架后可搜索'
    return
  }
  const token = ++readerSearchToken
  readerSearchStarted.value = true
  readerSearchBusy.value = true
  readerSearchStopped.value = false
  readerSearchHint.value = ''
  if (reset) {
    readerSearchUsedKey.value = key
    readerSearchResults.value = []
    readerSearchErrors.value = []
    readerSearchScanned.value = 0
    readerSearchDone.value = false
    readerSearchTotal.value = chapters.value.length
    readerSearchNextIndex.value = 0
  }
  let cursor = Math.max(0, fromIndex)
  try {
    // 每批只搜 12 章并自动续批：进度能持续刷新，不再长时间停在 0/484。
    while (token === readerSearchToken) {
      const result = await call('searchInBook', {
        bookId,
        key: readerSearchUsedKey.value,
        fromIndex: cursor,
        // 首批先搜 4 章，几百毫秒内就能看到进度变化；之后每批 12 章自动续。
        maxChapters: cursor === 0 ? 4 : READER_SEARCH_BATCH,
      })
      if (token !== readerSearchToken) return
      readerSearchResults.value.push(...(result?.results ?? []))
      readerSearchErrors.value.push(...(result?.errors ?? []))
      const next = Number(result?.nextIndex ?? cursor)
      cursor = next > cursor ? next : Math.min(chapters.value.length, cursor + READER_SEARCH_BATCH)
      readerSearchNextIndex.value = cursor
      readerSearchScanned.value = cursor
      readerSearchTotal.value = Math.max(readerSearchTotal.value, cursor)
      const done = Boolean(result?.done) || cursor >= chapters.value.length
      readerSearchDone.value = done
      if (done) break
      // 让出一帧，进度数字与命中先渲染出来。
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    if (token === readerSearchToken && readerSearchDone.value) {
      if (readerSearchResults.value.length) {
        readerSearchHint.value = `已搜完，共 ${readerSearchResults.value.length} 章命中`
      }
    } else if (
      token === readerSearchToken &&
      !readerSearchDone.value &&
      !readerSearchResults.value.length &&
      !readerSearchErrors.value.length
    ) {
      readerSearchHint.value = '本批没有找到，可继续'
    }
  } catch (error) {
    if (token === readerSearchToken) readerSearchHint.value = errorText(error)
  } finally {
    if (token === readerSearchToken) readerSearchBusy.value = false
  }
}

function startReaderSearch() {
  if (readerSearchBusy.value) return
  void runReaderSearch(0, true)
}

function continueReaderSearch() {
  void runReaderSearch(readerSearchNextIndex.value, false)
}

function stopReaderSearch() {
  if (!readerSearchBusy.value) return
  readerSearchToken += 1
  readerSearchBusy.value = false
  readerSearchStopped.value = true
  readerSearchHint.value = '已停止，可继续搜索'
}

const readerSearchCanContinue = computed(
  () =>
    readerSearchStarted.value &&
    !readerSearchBusy.value &&
    !readerSearchDone.value &&
    readerSearchKey.value.trim() === readerSearchUsedKey.value,
)

const readerSearchEmpty = computed(
  () =>
    readerSearchStarted.value &&
    !readerSearchBusy.value &&
    (readerSearchDone.value || readerSearchStopped.value) &&
    readerSearchResults.value.length === 0 &&
    readerSearchErrors.value.length === 0,
)

async function jumpToSearchResult(item: { chapterIndex: number }) {
  const chapter = chapters.value[item.chapterIndex]
  const key = readerSearchUsedKey.value
  if (!chapter || chapter.isVolume || !chapter.url) {
    readerSearchHint.value = '章节已变化，请重搜'
    return
  }
  readerSearchOpen.value = false
  readerSearchHint.value = ''
  highlightText.value = null
  await openChapter(chapter, 0)
  if (currentChapter.value !== chapter) {
    showReaderHint('章节打开失败')
    return
  }
  await nextTick()
  const range = readerRef.value?.findRangeFor?.(key)
  if (range) {
    const target = readerRef.value?.pageForOffset?.(range.start)
    readerRef.value?.goto?.(typeof target === 'number' ? target : 0)
    highlightText.value = { start: range.start, end: range.end }
  } else {
    readerRef.value?.goto?.(0)
    showReaderHint('未定位到关键词')
  }
}

function addReplaceRule() {
  settings.value.replaceRules.push({
    id: `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    pattern: '',
    replacement: '',
    regex: false,
    enabled: true,
  })
  persistSettings()
}

function removeReplaceRule(rule: { id: string }) {
  settings.value.replaceRules = settings.value.replaceRules.filter((item) => item.id !== rule.id)
  persistSettings()
}

function onMediaProgress(seconds: number) {
  initialPage.value = seconds
  if (!currentBook.value?.id || !currentChapter.value) return
  if (pageTimer) clearTimeout(pageTimer)
  pageTimer = setTimeout(() => {
    if (!currentBook.value?.id || !currentChapter.value) return
    call('saveProgress', {
      bookId: currentBook.value.id,
      chapterIndex: chapterIndex.value,
      chapterTitle: currentChapter.value.title,
      chapterUrl: currentChapter.value.url,
      position: seconds,
    }).catch(() => undefined)
  }, 1200)
}

function onTapAction(code: number) {
  // 触屏底栏路径：只有正文正中间开合底栏，其余位置一律无动作（不翻页、不误触）。
  if (showTouchReaderBar.value) {
    if (code === 0) chrome.value = !chrome.value
    return
  }
  // 无动作与尚未开放的隐藏动作都按「什么都不做」处理。
  if (code === -1 || isHiddenTapAction(code)) return
  if (code === 0) {
    chrome.value = !chrome.value
    return
  }
  if (code === 1) {
    readerRef.value?.next()
    return
  }
  if (code === 2) {
    readerRef.value?.prev()
    return
  }
  if (code === 3) {
    openAdjacent(1)
    return
  }
  if (code === 4) {
    openAdjacent(-1)
    return
  }
  if (code === 7) {
    void toggleBookmark()
    return
  }
  if (code === 5) {
    moveSpeechSegment(-1)
    return
  }
  if (code === 6) {
    moveSpeechSegment(1)
    return
  }
  if (code === 13) {
    toggleSpeechPlay()
    return
  }
  if (code === 8) {
    if (readerKind.value === 'text') openChapterEdit()
    return
  }
  if (code === 9) {
    settings.value.replaceEnabled = !settings.value.replaceEnabled
    void persistSettings()
    showReaderHint(settings.value.replaceEnabled ? '替换已开启' : '替换已关闭')
    return
  }
  if (code === 11) {
    openReaderSearch()
    return
  }
  if (code === 10) {
    tocOpen.value = true
  }
}

function applyPreset(preset: (typeof READER_PRESETS)[number]) {
  Object.assign(settings.value, presetSettingsPatch(preset))
  persistSettings()
}

/** 跳到当前章：按过滤后的下标算页码，只渲染目标页，不逐页加载。 */
function scrollToCurrentChapter() {
  if (!chapters.value.length) {
    tocJumpNotice.value = '目录还没有加载完成'
    return
  }
  if (!currentChapter.value) {
    tocJumpNotice.value = '还没有打开章节'
    return
  }
  const index = tocFiltered.value.indexOf(currentChapter.value)
  if (index < 0) {
    tocJumpNotice.value = '当前章不在搜索结果中'
    return
  }
  tocJumpNotice.value = ''
  tocPage.value = tocPageForIndex(tocDisplayIndex(index, tocFiltered.value.length, tocReversed.value), TOC_PAGE_SIZE)
  tocLoadedPages.value = 1
  nextTick(() => {
    const node = document.querySelector('.mo-drawer-list li.on')
    node?.scrollIntoView({ block: 'center' })
  })
}

/** 详情目录：一个输入框同时吃标题和章节号；标题走过滤，章节号回车跳页。 */
function jumpSmart() {
  const raw = tocFilter.value.trim()
  if (!raw) return
  const match = raw.match(/(\d+)/)
  if (!match) return
  const number = Number(match[1])
  if (!Number.isFinite(number) || number < 1 || number > chapters.value.length) {
    tocJumpNotice.value = '章节号超出范围'
    return
  }
  tocFilter.value = ''
  tocJumpValue.value = String(number)
  nextTick(() => jumpToChapterNumber())
}

/** 章节号跳页：按输入序号算页码并滚到该章；过滤时按过滤结果计算。 */
function jumpToChapterNumber() {
  const result = parseChapterJump(tocJumpValue.value, tocTotal.value, TOC_PAGE_SIZE)
  if (!result.ok) {
    tocJumpNotice.value = result.message
    return
  }
  tocJumpNotice.value = ''
  const displayIndex = tocDisplayIndex(result.index, tocTotal.value, tocReversed.value)
  tocPage.value = tocPageForIndex(displayIndex, TOC_PAGE_SIZE)
  tocLoadedPages.value = 1
  nextTick(() => {
    const node = document.querySelector(`[data-toc-index="${displayIndex}"]`)
    node?.scrollIntoView({ block: 'center' })
  })
}

/** 目录倒序只影响展示；章节号仍按书的自然顺序，跳转时换回显示位置。 */
function toggleTocReversed() {
  tocReversed.value = !tocReversed.value
  try {
    localStorage.setItem(TOC_REVERSED_KEY, tocReversed.value ? '1' : '0')
  } catch {
    // 隐私模式下 localStorage 不可用
  }
  tocPage.value = 1
  tocLoadedPages.value = 1
}

function beginTocEdit(chapter: any) {
  const index = typeof chapter?.index === 'number' ? chapter.index : chapters.value.indexOf(chapter)
  if (!localBookOpen.value || index < 0) return
  tocEditIndex.value = index
  tocEditTitle.value = chapter.title
}

function cancelTocEdit() {
  tocEditIndex.value = -1
  tocEditTitle.value = ''
}

async function saveTocTitle(chapter: any) {
  const book = currentBook.value
  const index = typeof chapter?.index === 'number' ? chapter.index : chapters.value.indexOf(chapter)
  const title = tocEditTitle.value.trim()
  if (!book || index < 0 || !title) {
    status.value = '章节标题不能为空'
    return
  }
  try {
    await call('updateLocalChapter', { bookUrl: book.bookUrl, index, title })
    const target = chapters.value[index]
    if (target) target.title = title
    if (currentChapter.value === target || currentChapter.value === chapter) {
      currentChapter.value = target ?? chapter
      currentChapter.value.title = title
      readerTitle.value = title
    }
    cancelTocEdit()
    status.value = '章节标题已保存'
  } catch (error) {
    status.value = errorText(error)
  }
}

function toggleMenuItem(key: string) {
  if (!key) return
  const list = settings.value.menuItems
  if (list.includes(key) && list.length <= 1) {
    status.value = '底栏至少保留一项'
    return
  }
  settings.value.menuItems = list.includes(key) ? list.filter((item) => item !== key) : [...list, key]
  persistSettings()
}

function toggleTopMenuItem(key: string) {
  if (!key) return
  const list = settings.value.topMenuItems
  settings.value.topMenuItems = list.includes(key) ? list.filter((item) => item !== key) : [...list, key]
  persistSettings()
}

/** 菜单顺序：上移/下移写回数组，模板与顶/底栏都按数组顺序渲染。 */
function moveMenuItem(key: string, direction: -1 | 1, top = false) {
  const list = top ? settings.value.topMenuItems : settings.value.menuItems
  const index = list.indexOf(key)
  const target = index + direction
  if (index < 0 || target < 0 || target >= list.length) return
  const next = [...list]
  next[index] = next[target]!
  next[target] = key
  if (top) settings.value.topMenuItems = next
  else settings.value.menuItems = next
  persistSettings()
}

const orderedBottomMenus = computed(() =>
  settings.value.menuItems
    .map((key) => MENU_ITEMS.find((item) => item.key === key))
    .filter((item): item is (typeof MENU_ITEMS)[number] => Boolean(item)),
)
const orderedTopMenus = computed(() =>
  settings.value.topMenuItems
    .map((key) => TOP_MENU_ITEMS.find((item) => item.key === key))
    .filter((item): item is (typeof TOP_MENU_ITEMS)[number] => Boolean(item)),
)

/** 滑杆连续拖动时合并保存，避免每移动一格就写一次。 */
function schedulePersistSettings() {
  if (settingsPersistTimer) clearTimeout(settingsPersistTimer)
  settingsPersistTimer = setTimeout(() => {
    settingsPersistTimer = null
    void persistSettings()
  }, 120)
}

const deepEqualValue = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)

/** 只提交与基准不同的字段；自定义主题与媒体配额属全局层，不随面板保存。 */
function settingsDiff(base: ReaderSettings, current: ReaderSettings): Record<string, unknown> {
  const patch = diffReaderSettings(base, current) as Record<string, unknown>
  delete patch.customThemes
  delete patch.mediaQuotaBytes
  delete patch.shelfSkin
  return patch
}

const cloneSettings = (value: ReaderSettings): ReaderSettings => JSON.parse(JSON.stringify(value)) as ReaderSettings

/** 读取当前作用域的设置：无书写全局，有书读合并值并带上「本书是否覆盖」。 */
async function loadSettings() {
  await settingsSaveChain
  const bookId = currentBook.value?.id ?? ''
  // 打开一本书时恢复用户上次选的作用域；没有书就只能是全局。
  if (bookId) settingsScope.value = storedSettingsScope()
  const scope: SettingsScope = bookId ? settingsScope.value : 'global'
  if (!bookId) settingsScope.value = 'global'
  try {
    // 有书时始终取一次合并值，阅读页据此显示；全局作用域另取全局层供面板编辑。
    const bookStored: any = bookId ? await call('getSettings', { bookId }) : null
    // 没有打开书时也要读一次全局层：书架皮肤等全局设置只在书架页生效（#140）。
    const stored: any = !bookId || scope === 'global' ? await call('getSettings', {}) : bookStored
    if (!stored?.settings) return
    bookOverrides.value = bookStored?.bookOverrides ?? {}
    settings.value = { ...defaultReaderSettings(), ...stored.settings } as ReaderSettings
    // 旧配置里可能存着已隐藏的点击动作（8/9/11/12）：回退为无动作并保存一次。
    const sanitizedZones = sanitizeTapZones(settings.value.tapZones)
    if (sanitizedZones.changed) {
      settings.value.tapZones = sanitizedZones.zones
      if (!tapZonesRevertedNotified) {
        tapZonesRevertedNotified = true
        const message = '部分点击区域的功能未开放，已改为无动作'
        if (view.value === 'reader') showReaderHint(message)
        else status.value = message
      }
      void persistSettings()
    }
    settingsBaseline.value = cloneSettings(settings.value)
    bookOverridden.value = bookId ? Boolean(bookStored?.bookOverridden) : false
    settingsError.value = ''
  } catch (error) {
    settingsError.value = `设置读取失败：${errorText(error)}`
  }
}

/** 串行保存队列：先发后到的响应不能把后来的改动覆盖掉。 */
let settingsSaveChain: Promise<void> = Promise.resolve()

/**
 * 保存设置：只提交本次改动字段，按当前作用域写到全局或本书。
 * 失败时保留用户当前值，在面板内提示原因，可重试。
 */
function persistSettings(): Promise<void> {
  if (settingsPersistTimer) {
    clearTimeout(settingsPersistTimer)
    settingsPersistTimer = null
  }
  const run = () => runPersistSettings()
  settingsSaveChain = settingsSaveChain.then(run, run)
  return settingsSaveChain
}

async function runPersistSettings() {
  const bookId = settingsScope.value === 'book' ? currentBook.value?.id ?? '' : ''
  const patch = settingsDiff(settingsBaseline.value, settings.value)
  if (Object.keys(patch).length === 0) return
  const sent = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>
  try {
    const args: Record<string, unknown> = { settings: patch }
    if (bookId) args.bookId = bookId
    const result = await call('saveSettings', args)
    if (result?.settings) {
      const normalized = { ...defaultReaderSettings(), ...result.settings } as ReaderSettings
      const merged = cloneSettings(normalized)
      for (const key of Object.keys(sent)) {
        const local = (settings.value as unknown as Record<string, unknown>)[key]
        // 保存途中用户又改过这个字段：保留本地新值，等下一轮再提交。
        if (!deepEqualValue(local, sent[key])) (merged as unknown as Record<string, unknown>)[key] = local
      }
      settings.value = merged
      settingsBaseline.value = cloneSettings(normalized)
    } else {
      settingsBaseline.value = cloneSettings(settings.value)
    }
    bookOverridden.value = bookId ? Boolean(result?.bookOverridden ?? true) : false
    if (bookId && result?.bookOverrides) bookOverrides.value = result.bookOverrides
    settingsError.value = ''
    status.value = bookId ? '已保存到本书' : '已保存全局设置'
  } catch (error) {
    settingsError.value = `保存失败：${errorText(error)}`
  }
}

/**
 * 切换书架皮肤：书架不分全局/本书，一律写全局设置；
 * 走保存队列，连续点两次时最后一次生效，刷新后仍保持。
 */
function setShelfSkin(skin: ShelfSkin) {
  if (skin === settings.value.shelfSkin) return
  settings.value.shelfSkin = skin
  const run = () => runSetShelfSkin(skin)
  settingsSaveChain = settingsSaveChain.then(run, run)
}

async function runSetShelfSkin(skin: ShelfSkin) {
  // 队列里已有更新的选择时跳过这一轮，避免旧选择覆盖新选择。
  if (settings.value.shelfSkin !== skin) return
  try {
    const result: any = await call('saveSettings', { settings: { shelfSkin: skin } })
    if (result?.settings) {
      const stored = { ...defaultReaderSettings(), ...result.settings } as ReaderSettings
      settings.value.shelfSkin = stored.shelfSkin
      settingsBaseline.value.shelfSkin = stored.shelfSkin
    }
    settingsError.value = ''
  } catch (error) {
    settingsError.value = `书架皮肤保存失败：${errorText(error)}`
  }
}

function openSettings(event?: Event) {
  settingsTrigger.value = (event?.currentTarget as HTMLElement | null) ?? (document.activeElement as HTMLElement | null)
  settingsOpen.value = true
  settingsError.value = ''
  void loadSettings()
  nextTick(() => {
    settingsSheetRef.value?.querySelector<HTMLElement>('button, select, input, summary')?.focus()
  })
}

function closeSettings() {
  settingsOpen.value = false
  const trigger = settingsTrigger.value
  settingsTrigger.value = null
  nextTick(() => trigger?.focus())
}

async function switchSettingsScope(scope: SettingsScope) {
  if (scope === 'book' && !canUseBookScope.value) return
  if (scope === settingsScope.value) return
  settingsScope.value = scope
  storeSettingsScope(scope)
  await loadSettings()
}

/** 恢复全局：清掉本书覆盖层，面板立即显示继承后的值。 */
async function restoreGlobalSettings() {
  const bookId = currentBook.value?.id
  if (!bookId) return
  await settingsSaveChain
  try {
    await call('resetBookSettings', { bookId })
    bookOverridden.value = false
    await loadSettings()
    status.value = '已恢复全局设置'
  } catch (error) {
    settingsError.value = `恢复失败：${errorText(error)}`
  }
}

/** 恢复本节默认：全局层回默认值，本书层删掉该分区覆盖、改为跟随全局。 */
async function resetSettingsSection(group: SettingsGroupKey) {
  const bookId = settingsScope.value === 'book' ? currentBook.value?.id ?? '' : ''
  await settingsSaveChain
  try {
    const args: Record<string, unknown> = { group }
    if (bookId) args.bookId = bookId
    await call('resetSettingsGroup', args)
    await loadSettings()
    status.value = bookId ? '已恢复本节，改为跟随全局' : '已恢复本节默认'
  } catch (error) {
    settingsError.value = `恢复失败：${errorText(error)}`
  }
}

/** 面板内 Tab 循环，焦点不跑到后面的阅读页。 */
function trapSettingsFocus(event: KeyboardEvent) {
  const root = settingsSheetRef.value
  if (!root) return
  const focusable = focusableIn(root)
  if (focusable.length === 0) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function openAdjacent(delta: number) {
  audioAutoPlay.value = readerKind.value === 'audio' && audioPlaying.value
  const next = chapters.value[chapterIndex.value + delta]
  if (next) openChapter(next)
}

/** 音频切上下章：仍要在播就续播，已暂停就保持暂停。 */
async function onAudioAdjacent(delta: number, continuePlay = false) {
  const next = chapters.value[chapterIndex.value + delta]
  if (!next) return
  audioAutoPlay.value = continuePlay
  try {
    await openChapter(next)
  } catch (error) {
    audioAutoPlay.value = false
    status.value = `自动连播失败：${errorText(error)}`
  }
}

/** 音频播完：本章结束定时已由播放器拦住；正常情况自动进下一章并续播。 */
async function onAudioEnded() {
  await onAudioAdjacent(1, true)
}

function onAudioAutoplayHandled() {
  audioAutoPlay.value = false
}

function onAudioPlayState(playing: boolean) {
  audioPlaying.value = playing
}

function backFromDetail() {
  openSeq += 1
  view.value = navHome.value === 'detail' || navHome.value === 'reader' ? 'shelf' : navHome.value
  refresh()
}

async function loadRssSources() {
  try {
    const result = await call('listRssSources')
    rssSources.value = result.rssSources ?? []
    rssReady.value = true
    saveHomeSnapshot()
  } catch {
    rssSources.value = []
  }
}

async function onRssImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  rssImportText.value = await file.text()
  input.value = ''
}

async function importRssSources() {
  if (!rssImportText.value.trim()) return
  rssBusy.value = true
  try {
    const result = await call('importRssSources', { sources: rssImportText.value })
    rssMessage.value = `导入 ${Number(result.added ?? 0) + Number(result.updated ?? 0)} 个：新增 ${result.added ?? 0}，更新 ${result.updated ?? 0}`
    rssImportText.value = ''
    await loadRssSources()
  } catch (error) {
    rssMessage.value = errorText(error)
  } finally {
    rssBusy.value = false
  }
}

/** 订阅空态里的「导入订阅源」：打开导入弹层并把焦点送到输入框。 */
function focusRssImport() {
  rssImportOpen.value = true
  void nextTick(() => {
    rssImportInput.value?.scrollIntoView({ block: 'center' })
    rssImportInput.value?.focus()
  })
}

function rssSourceUnread(source: any): number {
  if (typeof source?.unreadCount === 'number') return source.unreadCount
  const articles = Array.isArray(source?.articles) ? source.articles : []
  return articles.filter((item: any) => !item.read).length
}

function syncRssSourceCounts() {
  const entry = rssSources.value.find((item) => item.id === rssActive.value?.id)
  if (!entry) return
  entry.unreadCount = rssArticles.value.filter((item) => !item.read).length
  entry.articleCount = rssArticles.value.length
}

function selectRssGroup(name: string) {
  rssGroup.value = name
}

async function toggleRssEnabled(source: any) {
  const next = source.enabled === false
  try {
    await call('updateRssSource', { id: source.id, enabled: next })
    source.enabled = next
    rssMessage.value = next ? '已启用订阅源' : '已停用订阅源'
  } catch (error) {
    rssMessage.value = errorText(error)
  }
}

function beginRssEdit(source: any) {
  rssEditError.value = ''
  rssEdit.value = {
    id: source.id,
    sourceName: source.sourceName ?? '',
    sourceGroup: source.sourceGroup ?? '',
    sourceUrl: source.sourceUrl ?? '',
    enabled: source.enabled !== false,
  }
}

async function saveRssEdit() {
  if (!rssEdit.value) return
  const edit = rssEdit.value
  try {
    const result = await call('updateRssSource', {
      id: edit.id,
      sourceName: edit.sourceName,
      sourceGroup: edit.sourceGroup,
      sourceUrl: edit.sourceUrl,
      enabled: edit.enabled,
    })
    const index = rssSources.value.findIndex((item) => item.id === edit.id)
    if (index >= 0) {
      const prior = rssSources.value[index]
      rssSources.value[index] = {
        ...result.source,
        unreadCount: prior.unreadCount ?? 0,
        articleCount: prior.articleCount ?? 0,
      }
    }
    if (rssActive.value?.id === edit.id) rssActive.value = result.source
    rssEdit.value = null
    rssMessage.value = '订阅源已保存'
  } catch (error) {
    rssEditError.value = errorText(error)
  }
}

async function applyRssGroupRename(from: string) {
  const to = normalizeRssGroup(rssGroupDraft.value[from] ?? '')
  if (to === from) return
  try {
    const result = await call('renameRssGroup', { from, to })
    rssMessage.value = `已把 ${result.updated ?? 0} 个源移到「${to || '未分组'}」`
    for (const source of rssSources.value) {
      if (normalizeRssGroup(source.sourceGroup) === from) source.sourceGroup = to
    }
    if (rssGroup.value === from) rssGroup.value = to
    delete rssGroupDraft.value[from]
    await loadRssSources()
  } catch (error) {
    rssMessage.value = errorText(error)
  }
}

async function removeRssSource(source: any) {
  try {
    await call('deleteRssSource', { id: source.id })
    if (rssActive.value?.id === source.id) {
      rssActive.value = null
      rssArticles.value = []
    }
    await loadRssSources()
    rssMessage.value = '已删除订阅源'
  } catch (error) {
    rssMessage.value = errorText(error)
  }
}

async function openRssSource(source: any) {
  rssActive.value = source
  rssBusy.value = true
  rssMessage.value = ''
  try {
    const result = await call('getRssArticles', { id: source.id })
    rssFeed.value = result.feed ?? null
    rssArticles.value = result.articles ?? result.feed?.articles ?? []
    rssActive.value = { ...source, ...(result.source ?? {}), hasContentRule: result.hasContentRule === true }
    const entry = rssSources.value.find((item) => item.id === source.id)
    if (entry) {
      entry.unreadCount = result.unreadCount ?? rssArticles.value.filter((item) => !item.read).length
      entry.articleCount = rssArticles.value.length
      entry.lastFetchedAt = result.source?.lastFetchedAt ?? entry.lastFetchedAt
    }
    if (result.error) rssMessage.value = `刷新失败，显示上次内容：${result.error}`
  } catch (error) {
    rssFeed.value = null
    rssArticles.value = []
    rssMessage.value = errorText(error)
  } finally {
    rssBusy.value = false
  }
}

async function refreshAllRssSources() {
  const enabled = rssSources.value.filter((source) => source.enabled !== false)
  if (enabled.length === 0) {
    rssMessage.value = '没有启用的订阅源'
    return
  }
  rssBusy.value = true
  let ok = 0
  let failed = 0
  for (const source of enabled) {
    try {
      const result = await call('getRssArticles', { id: source.id })
      ok += 1
      if (rssActive.value?.id === source.id) {
        rssFeed.value = result.feed ?? null
        rssArticles.value = result.articles ?? []
        rssActive.value = { ...source, ...(result.source ?? {}), hasContentRule: result.hasContentRule === true }
      }
    } catch {
      failed += 1
    }
  }
  await loadRssSources()
  rssMessage.value = `刷新完成：${ok} 个成功${failed ? `，${failed} 个失败` : ''}`
  rssBusy.value = false
}

async function openArticle(item: any) {
  article.value = item
  rssArticleError.value = ''
  rssArticleLoading.value = false
  if (!item.read) {
    item.read = true
    syncRssSourceCounts()
    void call('markRssArticle', { id: rssActive.value?.id, articleId: item.id, read: true }).catch(() => {
      item.read = false
      syncRssSourceCounts()
    })
  }
  if (item.content) return
  if (rssActive.value?.hasContentRule !== true) return
  await fetchRssArticleContent()
}

async function fetchRssArticleContent() {
  if (!article.value || !rssActive.value || rssArticleLoading.value) return
  rssArticleError.value = ''
  rssArticleLoading.value = true
  try {
    const result = await call('getRssArticleContent', {
      id: rssActive.value.id,
      articleId: article.value.id,
    })
    article.value.content = result.content ?? ''
    rssArticles.value = rssArticles.value.map((item) =>
      item.id === article.value.id ? { ...item, content: article.value.content } : item,
    )
  } catch (error) {
    rssArticleError.value = errorText(error)
  } finally {
    rssArticleLoading.value = false
  }
}

async function toggleRssFavorite(item: any) {
  const next = !item.favorite
  item.favorite = next
  try {
    await call('markRssArticle', {
      id: rssActive.value?.id,
      articleId: item.id,
      favorite: next,
    })
  } catch (error) {
    item.favorite = !next
    rssMessage.value = errorText(error)
  }
}

async function markAllRssRead() {
  if (!rssActive.value) return
  try {
    await call('markAllRssRead', { id: rssActive.value.id })
    for (const item of rssArticles.value) item.read = true
    syncRssSourceCounts()
    rssMessage.value = '已把本订阅全部标为已读'
  } catch (error) {
    rssMessage.value = errorText(error)
  }
}

function syncViewportWidth() {
  viewportWidth.value = window.innerWidth
}

/**
 * 手机键盘弹出后，面板里的输入框可能被挡住。
 * 只处理 sheet/drawer 内的文本输入，聚焦后等键盘稳定，再把输入框滚到可视区中间。
 */
function keepPanelFieldVisible(event: FocusEvent) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (!target.matches('input, textarea, select')) return
  if (target instanceof HTMLInputElement && ['range', 'checkbox', 'radio', 'file'].includes(target.type)) return
  if (!target.closest('.mo-sheet, .mo-drawer')) return
  if (panelFocusTimer) clearTimeout(panelFocusTimer)
  panelFocusTimer = setTimeout(() => {
    if (document.activeElement !== target) return
    target.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, 260)
}

let systemDarkQuery: MediaQueryList | null = null
function onSystemDarkChange(event: MediaQueryListEvent) {
  systemPrefersDark.value = event.matches
}

/**
 * 宿主（DSH 面板）在窄屏下会给内容区留一截顶部空白（实测 48px），
 * 阅读页把它收掉，正文直接顶到屏幕最上（#194）。只在阅读模式生效。
 */
function syncHostInset() {
  if (typeof document === 'undefined') return
  const host = document.querySelector('.mo-reader-host') as HTMLElement | null
  const root = document.documentElement
  if (!host) {
    root.style.setProperty('--mo-host-inset', '0px')
    return
  }
  const hostRect = host.getBoundingClientRect()
  const inset = Math.max(0, Math.round(hostRect.top))
  root.style.setProperty('--mo-host-inset', `${inset}px`)
  // 窄屏时宿主会在面板左上角浮一个「打开侧栏」按钮，压在品牌区上：
  // 量出它占掉的多宽，顶栏左侧让出这段，桌面展开侧栏时算出来是 0。
  const seat = document.querySelector('[data-sidebar-opener]')
  const seatRect = seat?.getBoundingClientRect()
  const lead =
    seatRect && seatRect.width > 0 && seatRect.top - hostRect.top < 64
      ? Math.max(0, Math.round(seatRect.right - hostRect.left) + 10)
      : 0
  root.style.setProperty('--mo-host-lead', `${lead}px`)
  // 阅读页里宿主那个悬浮「打开侧栏」按钮会压在正文开头，
  // 阅读时用 html.mo-reading 把它收起来，退出阅读自动恢复，正文因此可以顶到最上。
  root.classList.toggle('mo-reading', view.value === 'reader')
  root.style.setProperty('--mo-top-guard', '0px')
}

// 进出阅读页都要重算：阅读时收起宿主悬浮按钮，退出时还回去。
watch(view, () => syncHostInset(), { flush: 'post' })

// 窄屏导航横向可滚：切页后把当前项滚回可见区，免得点到的标签跑到屏幕外。
function scrollActiveNav(): void {
  const active = document.querySelector('.mo-nav button.on') as HTMLElement | null
  active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/** 每个视图各自的滚动位置:切页恢复目标页自己的位置(没去过=顶部),不继承来源页。 */
const viewScrollTops = new Map<string, number>()
watch(view, (next, prev) => {
  const main = document.querySelector('main.mo-body') as HTMLElement | null
  if (main && prev) viewScrollTops.set(prev, main.scrollTop)
  nextTick(() => {
    const nextMain = document.querySelector('main.mo-body') as HTMLElement | null
    if (nextMain) nextMain.scrollTop = viewScrollTops.get(next) ?? 0
    scrollActiveNav()
    // 从阅读/详情/搜索结果回到书架时,列表里的进度与「继续阅读」可能已在别处更新。
    if ((next === 'shelf' || next === 'home') && prev !== next) void refreshShelfBooks()
  })
})

// 宿主给插件包发了 immutable 缓存头，页面本身又可能被整页缓存：
// 回到前台时比对一次线上包的 rev，发现换过就带着新参数整页刷新一次。
const BUNDLE_REV = (() => {
  try {
    const hit = performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .find((name) => name.includes('@local/mo-reader/client.js'))
    const source = hit ?? [...document.querySelectorAll('link[href], script[src]')]
      .map((el) => (el as HTMLLinkElement).href || (el as HTMLScriptElement).src || '')
      .find((name) => name.includes('@local/mo-reader'))
    return source ? (/[?&]rev=([a-f0-9]+)/.exec(source)?.[1] ?? '') : ''
  } catch {
    return ''
  }
})()
let bundleCheckAt = 0

/** 线上包换了 rev 就整页刷新；一分钟最多查一次，两分钟内最多刷一次，避免来回跳。 */
async function checkBundleFreshness(): Promise<void> {
  if (!BUNDLE_REV) return
  const now = Date.now()
  if (now - bundleCheckAt < 60_000) return
  bundleCheckAt = now
  try {
    const response = await fetch(`${location.pathname}?mo_probe=${now}`, { cache: 'no-store' })
    if (!response.ok) return
    const html = await response.text()
    const next = /@local\/mo-reader\/client\.js[^"']*?rev=([a-f0-9]+)/.exec(html)?.[1]
    if (!next || next === BUNDLE_REV) return
    const last = Number(sessionStorage.getItem('mo-reader-refreshed') || 0)
    if (now - last < 120_000) return
    sessionStorage.setItem('mo-reader-refreshed', String(now))
    location.replace(`${location.pathname}?mo_refresh=${now}`)
  } catch {
    // 断网或宿主限制 fetch 时静默跳过
  }
}

function onBundleVisibility(): void {
  if (document.visibilityState === 'visible') void checkBundleFreshness()
}

onMounted(async () => {
  if (typeof window.matchMedia === 'function') {
    systemDarkQuery = window.matchMedia('(prefers-color-scheme: dark)')
    systemPrefersDark.value = systemDarkQuery.matches
    systemDarkQuery.addEventListener('change', onSystemDarkChange)
    coarsePointerQuery = window.matchMedia('(pointer: coarse)')
    coarsePointer.value = coarsePointerQuery.matches
    coarsePointerQuery.addEventListener('change', onCoarsePointerChange)
  }
  syncHostInset()
  window.addEventListener('resize', syncHostInset)
  document.addEventListener('fullscreenchange', syncReaderFullscreen)
  syncReaderFullscreen()
  window.addEventListener('keydown', onReaderEscape)
  window.addEventListener('resize', syncViewportWidth)
  document.addEventListener('focusin', keepPanelFieldVisible)
  syncViewportWidth()
  document.addEventListener('visibilitychange', onReaderVisibilityChange)
  window.addEventListener('focus', syncReadingTimer)
  window.addEventListener('blur', syncReadingTimer)
  window.addEventListener('pagehide', flushReadingTimer)
  window.addEventListener('pagehide', flushReaderProgress)
  loadSpeechVoices()
  window.speechSynthesis?.addEventListener?.('voiceschanged', loadSpeechVoices)
  autoScroll.setSeconds(effectiveSettings.value.autoPageSeconds)
  if (!autoScrollTimer) autoScrollTimer = setInterval(runAutoScrollTick, 250)
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        searchHistory.value = parsed.filter((item): item is string => typeof item === 'string').slice(0, 10)
      }
    }
  } catch {
    // 隐私模式下 localStorage 可能不可用
  }
  void loadBattery()
  void loadAutoTask()
  if (!autoTaskTimer) autoTaskTimer = setInterval(checkAutoTask, 60_000)
  await refresh()
  void restoreSearchJob()
  void loadReadingStats()
  void loadAllNotes()
  void loadStorageUsage()
  syncReadingTimer()
  void loadRssSources()
  setTimeout(() => void checkBundleFreshness(), 4000)
  document.addEventListener('visibilitychange', onBundleVisibility)
})
</script>

<template>
  <div
    class="mo"
    :class="{ 'mo-reading-mode': view === 'reader', 'mo-selecting': shelfSelecting }"
    :style="view === 'reader' ? { background: readerThemeColors.bg } : undefined"
  >
    <svg class="mo-sprite" aria-hidden="true" focusable="false">
      <symbol id="mo-i-refresh" viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 6.3" /><path d="M20 4v7h-7" /></symbol>
      <symbol id="mo-i-close" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></symbol>
      <symbol id="mo-i-right" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" /></symbol>
      <symbol id="mo-i-left" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></symbol>
      <symbol id="mo-i-down" viewBox="0 0 24 24"><path d="M5 9l7 7 7-7" /></symbol>
      <symbol id="mo-i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" /></symbol>
      <symbol id="mo-i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></symbol>
      <symbol id="mo-i-star" viewBox="0 0 24 24"><path d="M12 4.5l2.3 4.9 5.2.7-3.8 3.7.9 5.3-4.6-2.5-4.6 2.5.9-5.3L4.5 10l5.2-.7z" /></symbol>
      <symbol id="mo-i-edit" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></symbol>
      <symbol id="mo-i-trash" viewBox="0 0 24 24"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" /></symbol>
      <symbol id="mo-i-book" viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z" /><path d="M4 17.5h16" /></symbol>
      <symbol id="mo-i-home" viewBox="0 0 24 24"><path d="M3.5 10.5L12 3.5l8.5 7" /><path d="M5.5 9.5V20h13V9.5" /></symbol>
      <symbol id="mo-i-rss" viewBox="0 0 24 24"><path d="M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8" /><circle cx="6" cy="18" r="1.6" /></symbol>
      <symbol id="mo-i-download" viewBox="0 0 24 24"><path d="M12 4v10M8 11l4 4 4-4M5 19h14" /></symbol>
      <symbol id="mo-i-upload" viewBox="0 0 24 24"><path d="M12 20V10M8 13l4-4 4 4M5 5h14" /></symbol>
      <symbol id="mo-i-gear" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2" /><path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7" /></symbol>
      <symbol id="mo-i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></symbol>
      <symbol id="mo-i-external" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></symbol>
      <symbol id="mo-i-back" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></symbol>
      <symbol id="mo-i-more" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="19" cy="12" r="1.4" /></symbol>
      <symbol id="mo-i-folder" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></symbol>
      <symbol id="mo-i-link" viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" /></symbol>
      <symbol id="mo-i-list" viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></symbol>
      <symbol id="mo-i-grid" viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></symbol>
      <symbol id="mo-i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></symbol>
      <symbol id="mo-i-person" viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.6" /><path d="M5 20c0-3.6 3.1-6.2 7-6.2s7 2.6 7 6.2" /></symbol>
      <symbol id="mo-i-compass" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.6" /><path d="M14.6 9.4l-1.5 3.5-3.7 1.5 1.5-3.6z" /></symbol>
      <symbol id="mo-i-spark" viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></symbol>
    </svg>
    <template v-if="view !== 'reader'">
      <header class="mo-head" :class="{ 'mo-head-shelf': view === 'shelf', 'mo-head-detail': view === 'detail' }">
        <button class="mo-brand" type="button" :aria-label="brandAriaLabel" :title="brandAriaLabel" @click="onBrandClick">
          <span v-if="!compactChrome" class="mo-brand-mark" aria-hidden="true">墨</span>
          <svg v-if="compactChrome" class="mo-i mo-brand-icon" aria-hidden="true"><use href="#mo-i-book" /></svg>
          <span class="mo-brand-text">
            <span class="mo-brand-cn">{{ brandLabel }}</span>
          </span>
        </button>

        <div class="mo-head-side">
          <button class="mo-head-search" type="button" data-testid="nav-search" aria-label="搜索" @click="view = 'search'"><svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg></button>
          <div
            class="mo-status"
            :class="{ 'mo-status-alert': statusAlert }"
            :role="statusAlert && !inlineErrorVisible ? 'alert' : 'status'"
            :aria-live="inlineErrorVisible ? 'off' : statusAlert ? 'assertive' : 'polite'"
            aria-atomic="true"
          >
            {{ statusAlert || status || (busy ? '加载中…' : '') }}
          </div>
          <span class="mo-version">v{{ version }}</span>
          <button class="mo-icon-btn" title="刷新" aria-label="刷新" data-testid="refresh" @click="refresh">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
          </button>
          <button
            v-if="view === 'detail' && currentBook?.origin !== 'local'"
            class="mo-icon-btn"
            type="button"
            title="文件"
            aria-label="文件"
            data-testid="detail-files"
            @click="filesOpen = true"
          >
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-more" /></svg>
          </button>
          <button
            v-if="view === 'shelf' && !shelfSelecting"
            class="mo-icon-btn mo-shelf-tool-btn"
            type="button"
            aria-label="书库操作"
            :aria-expanded="shelfToolsOpen"
            @click="shelfToolsOpen = !shelfToolsOpen"
          >
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-more" /></svg>
          </button>
          <div v-if="view === 'shelf' && shelfToolsOpen" class="mo-shelf-tool-scrim" @click="shelfToolsOpen = false"></div>
          <div v-if="view === 'shelf' && shelfToolsOpen" class="mo-shelf-tool-menu" role="menu">
            <button type="button" role="menuitem" @click="shelfToolsOpen = false; localInput?.click()">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-upload" /></svg>
              导入本地
            </button>
            <button type="button" role="menuitem" @click="shelfToolsOpen = false; startShelfSelect()">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-edit" /></svg>
              管理
            </button>
            <button type="button" role="menuitem" @click="openShelfTools">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-list" /></svg>
              书架工具
            </button>
          </div>
        </div>
      </header>
    </template>

    <div class="mo-shell" :class="{ 'mo-shell-reader': view === 'reader' }">
      <nav v-if="view !== 'reader'" class="mo-nav" aria-label="主要页面">
        <button :class="{ on: navOn('shelf') }" data-testid="nav-shelf" @click="navTo('shelf')"><svg class="mo-i mo-nav-i" aria-hidden="true"><use href="#mo-i-book" /></svg><span class="mo-nav-label">书库</span></button>
        <button :class="{ on: navOn('explore') }" data-testid="nav-explore" @click="openExplore"><svg class="mo-i mo-nav-i" aria-hidden="true"><use href="#mo-i-compass" /></svg><span class="mo-nav-label">发现</span></button>
        <button :class="{ on: navOn('rss') }" data-testid="nav-rss" @click="navTo('rss')"><svg class="mo-i mo-nav-i" aria-hidden="true"><use href="#mo-i-rss" /></svg><span class="mo-nav-label">订阅</span></button>
        <button :class="{ on: navOn('profile') }" data-testid="nav-profile" @click="navTo('profile')"><svg class="mo-i mo-nav-i" aria-hidden="true"><use href="#mo-i-person" /></svg><span class="mo-nav-label">我的</span></button>
      </nav>
    <main class="mo-body" tabindex="-1" :class="{ 'mo-body-reader': view === 'reader' }">
      <section v-if="view === 'home'" class="mo-pane mo-home" data-testid="home-pane">
        <div class="mo-home-hero">
          <p class="mo-home-kicker">{{ todayLabel }}</p>
          <h2 class="mo-home-title">{{ greeting }}，<br />{{ readPrompt }}</h2>
          <button class="mo-home-search" type="button" data-testid="home-search" @click="view = 'search'">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
            <span>搜书名、作者，或一句话找书</span>
          </button>
        </div>

        <button
          v-if="continueBook"
          class="mo-home-continue"
          type="button"
          data-testid="home-continue"
          :disabled="continueOpeningId === String(continueBook.id)"
          @click="continueShelfBook(continueBook)"
        >
          <span class="mo-home-cover" :style="coverStyle(continueBook)">
            <img v-if="continueBook.coverUrl && !coverFailed(continueBook.coverUrl)" :src="continueBook.coverUrl" alt="" loading="lazy" @error="markCoverFailed(continueBook.coverUrl)" />
            <span v-else class="mo-cover-glyph">{{ String(continueBook.name || '书').slice(0, 1) }}</span>
          </span>
          <span class="mo-home-body">
            <!-- 精简（#225）：进度与时长书卡已有，这里只留书名 + 一个「继续」行动点。 -->
            <small>接着读</small>
            <b class="mo-home-name" :title="continueBook.name">{{ continueBook.name }}</b>
            <span class="mo-home-bar"><i :style="{ width: `${shelfProgress(continueBook)?.percent ?? 0}%` }" /></span>
          </span>
          <span class="mo-home-go">{{ continueOpeningId === String(continueBook.id) ? '打开中…' : '继续' }}</span>
        </button>

        <div class="mo-home-grid">
          <div class="mo-home-main">
        <div class="mo-home-sec">
          <div class="mo-home-sec-head">
            <h3>书架有更新</h3>
            <button type="button" class="mo-link-btn" @click="view = 'shelf'">全部 {{ homeShelfCount }} 本</button>
          </div>
          <div class="mo-home-updates">
            <button
              v-for="book in shelfSortedBooks.slice(0, 3)"
              :key="book.id"
              type="button"
              class="mo-home-update"
              :data-testid="`home-book-${book.id}`"
              @click="openShelfBook(book)"
            >
              <span class="mo-home-upcover" :style="coverStyle(book)">
                <img v-if="book.coverUrl && !coverFailed(book.coverUrl)" :src="book.coverUrl" alt="" loading="lazy" @error="markCoverFailed(book.coverUrl)" />
                <span v-else class="mo-cover-glyph">{{ String(book.name || '书').slice(0, 1) }}</span>
              </span>
              <b>{{ book.name }}</b>
              <small>{{ shelfUpdateLabel(book) || '本地书' }}</small>
            </button>
          </div>
        </div>

          </div>

          <aside class="mo-home-side">
            <div class="mo-home-stats">
              <button type="button" class="mo-home-stat" data-testid="home-today" @click="view = 'profile'">
                <span>今天</span><b>{{ stats ? shortDuration(stats.todayMs) : "…" }}</b>
                <small>{{ todayDelta }}</small>
              </button>
              <button type="button" class="mo-home-stat" data-testid="home-streak" @click="view = 'profile'">
                <span>连续</span><b>{{ stats ? `${stats.streak} 天` : "…" }}</b>
                <small>累计 {{ stats?.heat?.filter((d: any) => d.ms > 0).length ?? 0 }} 天有记录</small>
              </button>
              <button type="button" class="mo-home-stat" data-testid="home-total" @click="view = 'profile'">
                <span>累计</span><b>{{ stats ? shortDuration(stats.totalMs) : "…" }}</b>
                <small>近 30 天 {{ shortDuration(stats?.last30Ms ?? 0) }}</small>
              </button>
            </div>

            <div class="mo-home-links">
              <button type="button" @click="view = 'rss'"><span>订阅</span><b>{{ homeRssUnread }} 篇未读</b></button>
              <button type="button" @click="view = 'profile'"><span>笔记</span><b>{{ homeNotesCount }} 条</b></button>
              <button type="button" @click="view = 'sources'"><span>书源</span><b>{{ homeSourcesCount }} 个</b></button>
            </div>
          </aside>
        </div>
      </section>

      <section v-if="view === 'shelf'" class="mo-pane mo-shelf-pane">
        <input
          ref="localInput"
          type="file"
          accept=".txt,.epub,.pdf,.mobi,.azw,.azw3,.zip,.rar,.7z"
          multiple
          style="display: none"
          data-testid="shelf-import-input"
          @change="importLocalFile"
        />
        <input
          ref="localFolderInput"
          type="file"
          webkitdirectory
          multiple
          style="display: none"
          data-testid="shelf-import-folder-input"
          @change="importLocalFolder"
        />

        <header v-if="shelfSelecting" class="mo-page-head">
          <div class="mo-page-title">
            <h2>{{ selectedBookCount ? `已选 ${selectedBookCount} 本` : '选择书籍' }}</h2>
            <p class="mo-page-sub">共 {{ shelfBooks.length }} 本 · 点书选中</p>
          </div>
          <div class="mo-page-actions">
            <button class="mo-btn" @click="exitShelfSelect">退出管理</button>
          </div>
        </header>

        <div v-if="shelfSelecting" class="mo-batchbar" data-testid="shelf-batchbar">
          <div class="mo-batch-top">
            <select
              v-if="shelfGroups.length"
              class="mo-group-select"
              :value="shelfGroupInput"
              aria-label="选择已有分组"
              @change="onShelfGroupPick"
            >
              <option value="">已有分组</option>
              <option v-for="name in shelfGroups" :key="name" :value="name">{{ name }}</option>
            </select>
            <input v-model="shelfGroupInput" class="mo-group-input" placeholder="或输入新分组名" aria-label="分组名" />
            <button class="mo-btn tiny" :disabled="selectedBookCount === 0 || busy" @click="applyGroupToSelected">设分组</button>
          </div>
          <div class="mo-batch-actions">
            <button class="mo-btn tiny" data-testid="shelf-select-all" :disabled="busy" @click="toggleShelfSelectAll">
              {{ allShelfSelected ? '取消全选' : '全选' }}
            </button>
            <button class="mo-btn tiny" :disabled="selectedBookCount === 0 || busy" @click="pinSelected(true)">置顶</button>
            <button class="mo-btn tiny" :disabled="selectedBookCount === 0 || busy" @click="pinSelected(false)">取消置顶</button>
            <button class="mo-btn tiny" :disabled="selectedBookCount === 0 || busy" @click="refreshSelectedToc">更新目录</button>
            <button
              class="mo-btn tiny"
              data-testid="shelf-book-edit"
              :disabled="selectedBookCount !== 1"
              @click="beginBookEdit"
            >
              书籍信息
            </button>
            <button
              v-if="selectedBookCount === 1 && !compactChrome"
              class="mo-btn tiny"
              data-testid="shelf-book-copy"
              @click="copyBookInfo(shelfBooks.find((item) => item.id === [...selectedBookIds][0]))"
            >
              复制信息
            </button>
            <button
              class="mo-btn tiny danger"
              data-testid="shelf-remove"
              :disabled="selectedBookCount === 0 || busy"
              @click="removeSelectedBooks"
            >
              移出书架
            </button>
          </div>
        </div>

        <section v-if="!shelfSelecting && shelfBooks.length" class="mo-bento" data-testid="shelf-bento">
          <div class="mo-bento-head">
            <div>
              <p class="mo-bento-kicker">{{ todayLabel }}</p>
              <h2>我的书架</h2>
              <p class="mo-bento-sub">{{ shelfBooks.length }} 本 · {{ shelfStateCounts.reading }} 本在读</p>
            </div>
          </div>

          <button
            v-if="continueBook"
            type="button"
            class="mo-home-continue mo-bento-continue"
            data-testid="bento-continue"
            :disabled="continueOpeningId === String(continueBook.id)"
            @click="continueShelfBook(continueBook)"
          >
            <span class="mo-home-cover" :style="coverStyle(continueBook)">
              <img v-if="continueBook.coverUrl && !coverFailed(continueBook.coverUrl)" :src="continueBook.coverUrl" alt="" loading="lazy" @error="markCoverFailed(continueBook.coverUrl)" />
              <span v-else class="mo-cover-glyph">{{ String(continueBook.name || '书').slice(0, 1) }}</span>
            </span>
            <span class="mo-home-body">
              <!-- 精简（#225）：进度与时长书卡已有，这里只留书名 + 一个「继续」行动点。 -->
              <small>接着读</small>
              <b class="mo-home-name" :title="continueBook.name">{{ continueBook.name }}</b>
              <span class="mo-home-bar"><i :style="{ width: `${shelfProgress(continueBook)?.percent ?? 0}%` }" /></span>
            </span>
            <span class="mo-home-go">{{ continueOpeningId === String(continueBook.id) ? '打开中…' : '继续' }}</span>
          </button>

          <div class="mo-bento-row">
            <button type="button" class="mo-bento-stat" @click="view = 'profile'">
              <span>今天</span>
              <b>{{ stats ? shortDuration(stats.todayMs) : '…' }}</b>
              <span class="mo-bento-stat-foot" v-if="stats">
                <small>{{ todayDelta }}</small>
                <small>连续 {{ statsStreak }} 天 · 累计 {{ shortDuration(stats.totalMs) }}</small>
              </span>
              <small v-else class="mo-bento-stat-foot">统计加载中…</small>
            </button>
            <div class="mo-bento-inread" data-testid="bento-inread">
              <div class="mo-bento-sh"><b>在读</b><span>{{ shelfStateCounts.reading }} 本</span></div>
              <div v-if="bentoInProgress.length" class="mo-bento-minis">
                <button
                  v-for="book in bentoInProgress"
                  :key="book.id"
                  type="button"
                  class="mo-bento-mini"
                  :title="book.name"
                  :style="coverStyle(book)"
                  @click="openShelfBook(book)"
                >
                  <img v-if="book.coverUrl && !coverFailed(book.coverUrl)" :src="book.coverUrl" alt="" loading="lazy" @error="markCoverFailed(book.coverUrl)" />
                  <span v-else class="mo-cover-glyph">{{ String(book.name || '书').slice(0, 1) }}</span>
                </button>
              </div>
              <p v-else class="mo-bento-empty">还没有在读的书</p>
            </div>
          </div>
        </section>
        <div v-if="!shelfSelecting && shelfBooks.length" class="mo-bento-allhead" data-testid="bento-allhead">
          <h3>全部书籍</h3>
          <span>{{ shelfBooks.length }} 本</span>
        </div>

        <StatePanel
          v-if="shelfError"
          kind="error"
          glyph="!"
          title="书架加载失败"
          :message="shelfError"
          data-testid="shelf-error"
        >
          <button class="mo-btn" data-testid="shelf-error-retry" :disabled="busy" @click="refresh">
            {{ busy ? '重试中…' : '重试' }}
          </button>
        </StatePanel>

        <StatePanel
          v-if="shelfShowsEmpty(shelfBooks.length, shelfError)"
          glyph="书"
          title="书架还是空的"
          message="先在「书源」导入书源，再去「搜索」找一本想读的书。"
          data-testid="shelf-empty"
        >
          <button class="mo-btn" @click="view = 'sources'">去导入书源</button>
        </StatePanel>

        <div v-else-if="shelfBooks.length" :class="shelfSkin === 'list' ? 'mo-shelf-list' : 'mo-shelf'" data-testid="shelf">
          <button
            v-for="book in shelfSortedBooks"
            :key="book.id"
            class="mo-cover-card"
            :class="{ selected: selectedBookIds.has(book.id) }"
            data-testid="shelf-book"
            @pointerdown="onShelfPointerDown($event, book)"
            @pointermove="onShelfPointerMove"
            @pointerup="onShelfPointerUp"
            @pointercancel="onShelfPointerUp"
            @pointerleave="onShelfPointerUp"
            @click="onShelfBookClick(book)"
          >
            <span class="mo-cover" :style="coverStyle(book)">
              <img v-if="book.coverUrl && !coverFailed(book.coverUrl)" :src="book.coverUrl" alt="" loading="lazy" @error="markCoverFailed(book.coverUrl)" />
              <span
                v-else
                class="mo-cover-glyph"
                :style="{ fontFamily: activeCoverFontFamily || undefined }"
              >{{ String(book.name || '书').slice(0, 1) }}</span>
              <span v-if="book.download?.downloaded" class="mo-cover-badge" data-testid="shelf-download-badge">已下 {{ book.download.downloaded }} 章</span>
              <span v-if="shelfSelecting" class="mo-cover-check" :class="{ on: selectedBookIds.has(book.id) }">
                {{ selectedBookIds.has(book.id) ? '✓' : '' }}
              </span>
            </span>
            <span class="mo-cover-name" :style="{ fontFamily: activeCoverFontFamily || undefined }" :title="book.name">{{ book.name }}</span>
            <span class="mo-cover-meta" :title="book.author || '未知作者'">{{ book.author || '未知作者' }}</span>
            <span class="mo-cover-progress">
              <i :style="{ width: `${shelfProgress(book)?.percent ?? 0}%` }" />
            </span>
            <span class="mo-cover-status">{{ shelfProgress(book)?.text ?? '未读' }}</span>
            <span class="mo-cover-tags">
              <span v-if="book.originName" class="mo-cover-origin" :title="book.originName">{{ book.originName }}</span>
              <span v-if="bookTimeLabel(book)" class="mo-cover-time" data-testid="shelf-time">读了 {{ bookTimeShort(book) }}</span>
              <span v-if="shelfUpdateLabel(book)" class="mo-cover-update" :title="shelfUpdateLabel(book)" data-testid="shelf-update">
                {{ shelfUpdateLabel(book) }}
              </span>
              <span v-if="shelfSkin === 'list' && book.download?.downloaded" class="mo-cover-download">
                已下 {{ book.download.downloaded }} 章
              </span>
            </span>
          </button>
        </div>

        <details class="mo-fold mo-shelf-toolbox" data-testid="shelf-toolbox">
          <summary>
            <span class="mo-fold-title">书架工具</span>
            <span class="muted">迁移 · 批量导入 · TXT 目录规则 · 分组</span>
          </summary>
          <div class="mo-fold-body">
            <div class="mo-shelf-transfer">
              <span class="muted">书架迁移</span>
              <input
                ref="shelfInput"
                type="file"
                accept=".json,application/json"
                style="display: none"
                data-testid="shelf-import-input"
                @change="importShelfFile"
              />
              <button class="mo-btn" :disabled="busy" data-testid="shelf-import-meta" @click="shelfInput?.click()">
                导入书目
              </button>
              <button class="mo-btn" :disabled="busy" data-testid="shelf-export-legado" @click="exportShelf('legado')">
                导出兼容版
              </button>
              <button class="mo-btn" :disabled="busy" data-testid="shelf-export-full" @click="exportShelf('full')">
                导出全量版
              </button>
              <span v-if="shelfMessage" class="muted mo-shelf-message" data-testid="shelf-transfer-status">
                {{ shelfMessage }}
              </span>
            </div>

            <div class="mo-shelf-transfer mo-import-more">
              <span class="muted">更多导入</span>
              <button class="mo-btn" :disabled="busy" data-testid="shelf-import-folder" @click="localFolderInput?.click()">
                导入文件夹
              </button>
              <input
                v-model="localUrl"
                class="mo-group-input"
                placeholder="书籍详情页网址"
                data-testid="shelf-import-url"
                @keyup.enter="addBookByUrl"
              />
              <button class="mo-btn" :disabled="busy || !localUrl.trim()" data-testid="shelf-add-url" @click="addBookByUrl">
                网址加书
              </button>
              <input
                v-model="remoteBookListUrl"
                class="mo-group-input"
                placeholder="远程 books.json 地址"
                data-testid="shelf-remote-list-url"
                @keyup.enter="importRemoteBookList"
              />
              <button class="mo-btn" :disabled="busy || !remoteBookListUrl.trim()" data-testid="shelf-remote-list" @click="importRemoteBookList">
                导入远程书单
              </button>
              <span v-if="remoteBookListMessage" class="muted" data-testid="shelf-remote-list-message">{{ remoteBookListMessage }}</span>
            </div>

            <ul v-if="remoteBookListErrors.length" class="mo-import-errors">
              <li v-for="(item, index) in remoteBookListErrors" :key="index">{{ item }}</li>
            </ul>

            <div v-if="localImportMessage || localImportErrors.length" class="mo-import-report">
              <span v-if="localImportMessage" class="muted">{{ localImportMessage }}</span>
              <ul v-if="localImportErrors.length" class="mo-import-errors">
                <li v-for="(item, index) in localImportErrors" :key="index">{{ item }}</li>
              </ul>
            </div>

            <details class="mo-import-rules" data-testid="txt-rules" @toggle="onTxtRulesToggle">
              <summary>TXT 目录规则</summary>
              <p class="muted">导入 TXT 时按顺序匹配行；内置的「第X章/卷」仍然生效。</p>
              <textarea
                v-model="txtRuleSample"
                class="mo-import-sample"
                rows="4"
                placeholder="粘贴一段示例文本，点「试切」看哪些行会被当成章节"
                data-testid="txt-rules-sample"
              ></textarea>
              <div v-if="txtRuleDraft.length" class="mo-rule-list">
                <div v-for="(rule, index) in txtRuleDraft" :key="rule.id" class="mo-rule-row">
                  <input v-model="rule.name" class="mo-group-input" aria-label="规则名" placeholder="规则名" />
                  <input
                    v-model="rule.pattern"
                    class="mo-rule-pattern"
                    aria-label="正则"
                    placeholder="正则，如 ^【.+】"
                    spellcheck="false"
                  />
                  <input v-model="rule.flags" class="mo-rule-flags" aria-label="flags" placeholder="i" maxlength="4" />
                  <label class="mo-rule-enabled">
                    <input v-model="rule.enabled" type="checkbox" />
                    启用
                  </label>
                  <button class="mo-btn tiny" :disabled="index === 0" aria-label="上移" @click="moveTxtRule(index, -1)">↑</button>
                  <button class="mo-btn tiny" :disabled="index === txtRuleDraft.length - 1" aria-label="下移" @click="moveTxtRule(index, 1)">↓</button>
                  <button class="mo-btn tiny danger" @click="removeTxtRule(index)">删除</button>
                </div>
              </div>
              <div class="mo-rule-actions">
                <button class="mo-btn" :disabled="txtRuleDraft.length >= TXT_TOC_RULE_MAX" @click="addTxtRule">加规则</button>
                <button class="mo-btn" :disabled="!txtRuleSample.trim()" data-testid="txt-rules-test" @click="testTxtRules">试切</button>
                <button class="mo-btn" :disabled="busy" data-testid="txt-rules-save" @click="saveTxtRules">保存规则</button>
                <span v-if="txtRuleNotice" class="muted">{{ txtRuleNotice }}</span>
              </div>
              <div v-if="txtRulePreview" class="mo-rule-preview">
                <p v-if="txtRulePreview.error" class="muted">{{ txtRulePreview.error }}</p>
                <template v-else>
                  <p class="muted">会切出 {{ txtRulePreview.titles.length }} 个标题：</p>
                  <ol>
                    <li v-for="(title, index) in txtRulePreview.titles" :key="index">
                      {{ title }}
                      <span class="muted">{{ txtRulePreview.matchedRules[index] === 0 ? '内置' : `规则 ${txtRulePreview.matchedRules[index]}` }}</span>
                    </li>
                  </ol>
                </template>
              </div>
            </details>

            <details class="mo-group-manager" data-testid="shelf-group-manager">
              <summary>分组管理</summary>
              <div v-for="(group, index) in bookGroups" :key="group.id" class="mo-group-manage-row">
                <input v-model="groupDrafts[group.id]" class="mo-group-input" :aria-label="`分组名 ${group.name}`" />
                <label class="mo-switch" title="整个分组跳过「更新目录」">
                  <input
                    type="checkbox"
                    :checked="group.noRefresh"
                    @change="toggleBookGroupFlag(group, 'noRefresh')"
                  />
                  禁刷
                </label>
                <label class="mo-switch" title="只更新有阅读进度的书">
                  <input
                    type="checkbox"
                    :checked="group.readOnly"
                    @change="toggleBookGroupFlag(group, 'readOnly')"
                  />
                  只更新已读
                </label>
                <button class="mo-btn tiny" data-testid="shelf-group-save" @click="saveBookGroupRow(group)">保存</button>
                <button class="mo-btn tiny" :disabled="index === 0" @click="moveBookGroup(index, -1)">↑</button>
                <button class="mo-btn tiny" :disabled="index === bookGroups.length - 1" @click="moveBookGroup(index, 1)">↓</button>
                <button class="mo-btn tiny danger" data-testid="shelf-group-remove" @click="removeBookGroup(group)">删除</button>
              </div>
              <div class="mo-group-manage-row">
                <input v-model="newGroupName" class="mo-group-input" placeholder="新分组名" data-testid="shelf-group-new" @keyup.enter="createBookGroup" />
                <button class="mo-btn" data-testid="shelf-group-create" :disabled="!newGroupName.trim()" @click="createBookGroup">新建分组</button>
              </div>
              <p v-if="groupNotice" class="muted" data-testid="shelf-group-notice">{{ groupNotice }}</p>
              <p class="muted">「只更新已读」只跳过从没打开过的书；禁刷分组整组跳过。</p>
            </details>
          </div>
        </details>

        <div v-if="bookEditOpen && bookEditDraft" class="mo-sheet-mask" data-testid="book-edit-mask" @click.self="bookEditOpen = false">
          <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="书籍信息">
            <div class="mo-sheet-head">
              <h3>书籍信息</h3>
              <button class="mo-icon-btn" data-testid="book-edit-close" @click="bookEditOpen = false">✕</button>
            </div>
            <p class="muted">只改本地书架里的这本，不改书源。</p>
            <label class="mo-form-row">
              <span>书名</span>
              <input v-model="bookEditDraft.name" data-testid="book-edit-name" />
            </label>
            <label class="mo-form-row">
              <span>作者</span>
              <input v-model="bookEditDraft.author" data-testid="book-edit-author" />
            </label>
            <label class="mo-form-row">
              <span>简介</span>
              <textarea v-model="bookEditDraft.intro" rows="4" data-testid="book-edit-intro" />
            </label>
            <label class="mo-form-row">
              <span>封面地址</span>
              <input v-model="bookEditDraft.coverUrl" data-testid="book-edit-cover" placeholder="https://… 或 data:image/…" />
            </label>
            <div class="mo-shelf-transfer">
              <input ref="bookEditCoverInput" type="file" accept="image/*" style="display: none" @change="onBookCoverPicked" />
              <button class="mo-btn" data-testid="book-edit-cover-pick" @click="pickBookCover">选封面图</button>
              <button class="mo-btn" data-testid="book-edit-save" @click="saveBookEdit">保存</button>
              <button class="mo-btn" @click="bookEditOpen = false">取消</button>
            </div>
            <p v-if="bookEditNotice" class="muted" data-testid="book-edit-notice">{{ bookEditNotice }}</p>
          </div>
        </div>
      </section>

      <section v-if="view === 'search'" class="mo-pane mo-search-pane">
        <header class="mo-page-head">
          <div class="mo-page-title">
            <h2>找一本书</h2>
            <p class="mo-page-sub">在 {{ searchScopeLabel }}中检索</p>
          </div>
        </header>

        <div class="mo-search-hero">
          <label class="mo-search-big">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
            <input
              v-model="searchKey"
              data-testid="search-key"
              placeholder="输入书名或作者"
              aria-label="搜索书名或作者"
              @keyup.enter="search"
            />
            <button v-if="searchKey" type="button" class="mo-icon-btn" aria-label="清空" @click="searchKey = ''">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-close" /></svg>
            </button>
          </label>
          <button class="mo-btn primary mo-btn-lg" :disabled="searching || !searchKey.trim()" data-testid="search" @click="search">
            {{ searching ? '搜索中…' : '搜索' }}
          </button>
        </div>

        <div class="mo-search-options">
          <label class="mo-select-wrap" aria-label="搜索范围">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-folder" /></svg>
            <select v-model="searchScope" class="mo-select">
              <option value="">全部启用源</option>
              <optgroup label="按分组">
                <option v-for="group in searchScopeGroups" :key="`g-${group}`" :value="`group:${group}`">分组：{{ group }}</option>
              </optgroup>
              <optgroup label="按书源">
                <option v-for="source in searchScopeSources" :key="`s-${source.id}`" :value="`source:${source.bookSourceUrl}`">
                  书源：{{ source.bookSourceName || source.bookSourceUrl }}
                </option>
              </optgroup>
            </select>
          </label>
          <label v-if="enabledSources.length > 12" class="mo-field mo-field-search mo-scope-filter">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
            <input v-model="searchScopeQuery" placeholder="筛选书源" aria-label="筛选搜索范围的书源" data-testid="search-scope-filter" />
          </label>
          <label class="mo-check"><input v-model="searchExact" type="checkbox" />精确书名</label>
          <button v-if="searching" class="mo-btn tiny" data-testid="search-cancel" @click="cancelSearch">取消</button>
        </div>
        <p v-if="searchJob && searching" class="mo-progress" data-testid="search-progress">{{ searchProgressText(searchJob) }}</p>

        <div v-if="searchHistory.length" class="mo-history">
          <span class="mo-kicker">最近搜索</span>
          <button v-for="item in searchHistory" :key="item" class="mo-chip" @click="useHistory(item)">{{ item }}</button>
        </div>

        <div v-if="!searching && !searchFinished && !books.length" class="mo-search-landing">
          <p class="mo-search-landing-text">输入书名或作者，一次检索全部启用书源；结果会按来源合并。</p>
          <div class="mo-search-links">
            <button class="mo-link-btn" @click="openExplore">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-spark" /></svg>
              按分类逛逛
            </button>
            <button class="mo-link-btn" @click="view = 'sources'">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-book" /></svg>
              管理书源
            </button>
          </div>
        </div>

        <div v-if="books.length" class="mo-results-block">
          <div class="mo-result-head">
            <h3>搜索结果</h3>
            <span class="muted">{{ books.length }} 本</span>
          </div>
          <div class="mo-results">
            <button v-for="book in books" :key="book.origin + book.bookUrl" class="mo-result" data-testid="book" @click="openBook(book)">
              <span class="mo-result-cover" :style="coverStyle(book)">
                <img v-if="book.coverUrl && !coverFailed(book.coverUrl)" :src="book.coverUrl" alt="" loading="lazy" @error="markCoverFailed(book.coverUrl)" />
                <span v-else>{{ String(book.name || '书').slice(0, 1) }}</span>
              </span>
              <span class="mo-result-main">
                <span class="mo-result-name">{{ book.name }}</span>
                <span class="muted">{{ book.author || '未知作者' }} · {{ book.kind || '小说' }}</span>
                <span class="muted">
                  <template v-if="(book.sourceCount || 1) > 1">{{ book.sourceCount }} 个来源 · </template>{{ book.originName || book.origin }}
                </span>
              </span>
              <svg class="mo-result-arrow mo-i" aria-hidden="true"><use href="#mo-i-right" /></svg>
            </button>
          </div>
        </div>

        <StatePanel v-if="searchFailure" kind="error" glyph="!" title="搜索中断" :message="searchFailure" data-testid="search-error">
          <button class="mo-btn" data-testid="search-error-retry" :disabled="searching" @click="retrySearch">
            {{ searching ? '重试中…' : '重试' }}
          </button>
        </StatePanel>
        <StatePanel
          v-else-if="searchAllFailed"
          kind="error"
          glyph="!"
          title="没有成功获取书目"
          :message="`${searchErrors.length} 个书源检索失败，可在下方展开查看原因，只重试失败源。`"
          data-testid="search-all-failed"
        >
          <button
            class="mo-btn"
            data-testid="search-all-failed-retry"
            :disabled="searching || retryableSourceUrls.length === 0"
            @click="retryFailedSources"
          >
            {{ searching ? '重试中…' : '重试失败源' }}
          </button>
        </StatePanel>
        <StatePanel
          v-else-if="searchEmpty"
          glyph="寻"
          title="没有找到相关书籍"
          :message="`没有在${searchScopeLabel}中找到「${searchKey.trim()}」，换个关键词或扩大范围再试。`"
          data-testid="search-no-results"
        >
          <button class="mo-btn" data-testid="search-empty-retry" :disabled="searching" @click="search">
            {{ searching ? '搜索中…' : '重试' }}
          </button>
        </StatePanel>

        <div v-if="searchErrors.length || searchSkipped.length" class="mo-errors">
          <template v-if="searchErrors.length">
            <div class="mo-failure-head">
              <p class="muted" data-testid="search-failure-count">{{ searchErrors.length }} 个书源检索失败</p>
              <button class="mo-btn tiny" data-testid="search-failures-toggle" @click="searchFailuresOpen = !searchFailuresOpen">
                {{ searchFailuresOpen ? '收起' : '展开' }}
              </button>
              <button
                v-if="!searching && !searchFailure && !searchAllFailed && retryableSourceUrls.length"
                class="mo-btn tiny"
                data-testid="search-retry"
                @click="retryFailedSources"
              >
                重试失败源
              </button>
            </div>
            <ul v-if="searchFailuresOpen" class="mo-failure-list">
              <li
                v-for="(error, index) in searchErrors"
                :key="error.bookSourceUrl || error.sourceUrl || error.sourceName || index"
                class="muted"
                data-testid="search-failure"
              >
                {{ error.sourceName || error.bookSourceUrl || error.sourceUrl }}：{{ error.error || error.message || '未知错误' }}
              </li>
            </ul>
          </template>
          <p v-if="searchSkipped.length" class="muted" data-testid="search-skipped">
            已跳过 {{ searchSkipped.length }} 个不可用书源：{{ searchSkippedText }}
          </p>
        </div>
      </section>

      <section v-if="view === 'explore'" class="mo-pane mo-explore-pane">
        <header class="mo-page-head">
          <div class="mo-page-title">
            <h2>按分类找书</h2>
            <p class="mo-page-sub">{{ exploreLoading ? '正在加载发现分类…' : exploreSources.length + ' 个书源有发现分类' }}</p>
          </div>
          <div class="mo-page-actions">
            <button class="mo-btn ghost" :disabled="exploreLoading" data-testid="explore-refresh" @click="loadExploreGroups(true)">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
              {{ exploreLoading ? '加载中…' : '刷新分类' }}
            </button>
          </div>
        </header>

        <StatePanel
          v-if="exploreError && exploreSources.length > 0 && !exploreActive"
          kind="error"
          glyph="!"
          title="发现加载失败"
          :message="exploreError"
          data-testid="explore-load-error"
        >
          <button class="mo-btn" :disabled="exploreLoading" data-testid="explore-error-retry" @click="loadExploreGroups(true)">
            {{ exploreLoading ? '重试中…' : '重试' }}
          </button>
        </StatePanel>

        <div v-if="exploreLoading && exploreGroups.length === 0" class="mo-empty small">
          <p class="muted" role="status">正在加载分类…</p>
        </div>

        <StatePanel
          v-else-if="exploreSources.length === 0 && exploreError"
          kind="error"
          glyph="!"
          title="发现加载失败"
          :message="exploreError"
          data-testid="explore-load-error-empty"
        >
          <button class="mo-btn" :disabled="exploreLoading" data-testid="explore-error-retry-empty" @click="loadExploreGroups(true)">
            {{ exploreLoading ? '重试中…' : '重试' }}
          </button>
        </StatePanel>

        <StatePanel
          v-else-if="exploreSources.length === 0"
          glyph="源"
          title="还没有可发现的源"
          message="书源开启「发现」并填写发现地址后，这里就能按分类找书。"
          data-testid="explore-empty"
        >
          <button class="mo-btn" data-testid="explore-goto-sources" @click="view = 'sources'">去书源</button>
          <button class="mo-btn" :disabled="exploreLoading" data-testid="explore-empty-retry" @click="loadExploreGroups(true)">
            {{ exploreLoading ? '重试中…' : '重新检查' }}
          </button>
        </StatePanel>

        <template v-else-if="!exploreActive">
          <div class="mo-explore-tools">
            <label class="mo-field mo-field-search">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
              <input v-model="exploreQuery" placeholder="找书源或分类" aria-label="筛选书源分类" />
            </label>
            <span class="muted">共 {{ exploreFilteredTotal }} 个源</span>
          </div>

          <div v-for="section in exploreDisplayedSections" :key="section.name" class="mo-explore-section">
            <div class="mo-explore-section-head">
              <h3>{{ section.name }}</h3>
              <span class="muted">{{ section.totalItems }} 个源</span>
            </div>
            <div class="mo-source-grid">
              <article v-for="group in section.items" :key="group.source.bookSourceUrl" class="mo-explore-card">
                <header class="mo-explore-head">
                  <div>
                    <h4>{{ group.source.bookSourceName || group.source.bookSourceUrl }}</h4>
                    <p class="muted">{{ group.source.bookSourceGroup || '未分组' }}</p>
                  </div>
                  <span class="mo-explore-count" :title="`${group.categories.length} 个分类`">{{ group.categories.length }} 类</span>
                </header>
                <p v-if="group.error" class="muted mo-explore-error">{{ group.error }}</p>
                <p v-else-if="group.categories.length === 0" class="muted">这个源没有分类</p>
                <div v-else class="mo-explore-chips">
                  <button
                    v-for="category in (exploreExpanded.has(group.source.bookSourceUrl) ? group.categories : group.categories.slice(0, 8))"
                    :key="category.url"
                    class="mo-chip"
                    :class="{ on: isActiveCategory(group, category) }"
                    @click="selectExploreCategory(group, category)"
                  >
                    {{ category.name }}
                  </button>
                  <button
                    v-if="group.categories.length > 8"
                    type="button"
                    class="mo-chip mo-chip-more"
                    @click="toggleExploreExpand(group.source.bookSourceUrl)"
                  >
                    {{ exploreExpanded.has(group.source.bookSourceUrl) ? '收起' : `更多 ${group.categories.length - 8}` }}
                  </button>
                </div>
              </article>
            </div>
          </div>
          <div v-if="exploreFilteredTotal > exploreVisibleCount" class="mo-explore-more">
            <button class="mo-btn" data-testid="explore-more" @click="exploreVisibleCount += EXPLORE_SOURCE_PAGE * 2">
              显示更多（还有 {{ exploreFilteredTotal - exploreVisibleCount }} 个）
            </button>
          </div>

          <StatePanel
            v-if="exploreFilteredSections.length === 0"
            glyph="寻"
            title="没有匹配的书源"
            message="换个关键词，或清空筛选看看全部分类。"
          >
            <button class="mo-btn" @click="exploreQuery = ''">清空筛选</button>
          </StatePanel>
        </template>

        <div v-else class="mo-explore-result">
          <header class="mo-result-head">
            <div class="mo-result-head-title">
              <p class="mo-kicker">{{ exploreActive.sourceName }}</p>
              <h3>{{ exploreActive.name }}</h3>
            </div>
            <button class="mo-btn ghost" @click="closeExploreCategory">换个分类</button>
          </header>
          <p class="mo-page-sub">
            {{ exploreBooks.length }} 本<span v-if="explorePage"> · 第 {{ explorePage }} 页</span>
          </p>

          <div v-if="exploreBusy && exploreBooks.length === 0" class="mo-empty small">
            <p class="muted" role="status">正在加载书目…</p>
          </div>
          <div v-else-if="exploreBooks.length" class="mo-results">
            <button
              v-for="book in exploreBooks"
              :key="book.origin + book.bookUrl"
              class="mo-result"
              data-testid="explore-book"
              @click="openBook(book)"
            >
              <span class="mo-result-cover" :style="coverStyle(book)">
                <img v-if="book.coverUrl && !coverFailed(book.coverUrl)" :src="book.coverUrl" alt="" loading="lazy" @error="markCoverFailed(book.coverUrl)" />
                <span v-else>{{ String(book.name || '书').slice(0, 1) }}</span>
              </span>
              <span class="mo-result-main">
                <span class="mo-result-name">{{ book.name }}</span>
                <span class="muted">{{ book.author || '未知作者' }} · {{ book.kind || '小说' }}</span>
                <span v-if="book.lastChapter" class="muted">最新：{{ book.lastChapter }}</span>
                <span class="muted">{{ book.originName || book.origin }}</span>
              </span>
              <svg class="mo-result-arrow mo-i" aria-hidden="true"><use href="#mo-i-right" /></svg>
            </button>
          </div>
          <StatePanel
            v-if="exploreError"
            kind="error"
            glyph="!"
            compact
            title="书目加载失败"
            :message="exploreError"
            data-testid="explore-books-error"
          >
            <button class="mo-btn" :disabled="exploreBusy" data-testid="explore-books-retry" @click="loadExplorePage(explorePage || 1, true)">
              {{ exploreBusy ? '重试中…' : '重试' }}
            </button>
          </StatePanel>
          <StatePanel
            v-else-if="!exploreBusy && exploreBooks.length === 0"
            compact
            glyph="空"
            title="这个分类暂时没有书"
            message="换个分类，或稍后再试。"
            data-testid="explore-books-empty"
          >
            <button class="mo-btn" :disabled="exploreBusy" data-testid="explore-books-empty-retry" @click="loadExplorePage(explorePage || 1, true)">
              重试
            </button>
          </StatePanel>

          <div v-if="exploreHasMore && !exploreError" class="mo-explore-more">
            <button class="mo-btn" :disabled="exploreBusy" data-testid="explore-more" @click="loadExplorePage(explorePage + 1, false)">
              {{ exploreBusy ? '加载中…' : '加载更多' }}
            </button>
          </div>
          <p v-else-if="!exploreError && exploreBooks.length" class="muted mo-explore-note">没有更多了</p>
        </div>
      </section>

      <section v-if="view === 'detail' && currentBook" class="mo-pane mo-detail-pane">
        <div class="mo-hero">
          <span class="mo-hero-cover" :style="coverStyle(currentBook)">
            <img v-if="currentBook.coverUrl && !coverFailed(currentBook.coverUrl)" :src="currentBook.coverUrl" alt="" @error="markCoverFailed(currentBook.coverUrl)" />
            <span v-else>{{ String(currentBook.name || '书').slice(0, 1) }}</span>
          </span>
          <div class="mo-hero-main">
            <h2>{{ currentBook.name }}</h2>
            <p class="muted">
              {{ currentBook.author || '未知作者' }} · {{ currentBook.kind || '小说' }}
              <span v-if="currentBook.rating" class="mo-score">{{ currentBook.rating }}</span>
            </p>
            <p class="muted">
              {{ currentBook.originName || currentBook.origin }} · {{ chapters.length || currentBook.totalChapterNum || '…' }} 章
              <span v-if="currentBook.wordCount"> · {{ currentBook.wordCount }}</span>
              <span
                v-if="bookStatus(currentBook) && !String(currentBook.kind || '').includes(bookStatus(currentBook))"
                class="mo-tag soft"
              >{{ bookStatus(currentBook) }}</span>
              <span v-if="currentBook.id" class="mo-tag soft" data-testid="detail-in-shelf">已在书架</span>
              <span v-if="isPdfBook" class="mo-tag soft" data-testid="pdf-tag">PDF · 原版</span>
            </p>
            <p v-if="progress?.readMs || progress?.updatedAt" class="mo-hero-record" data-testid="detail-readtime">
              <span v-if="progress?.readMs">累计 {{ formatReadingDuration(progress.readMs) }}</span>
              <span v-if="progress?.updatedAt">最后阅读 {{ formatStatDate(progress.updatedAt) }}</span>
            </p>
            <div class="mo-hero-actions">
              <button class="mo-btn primary mo-btn-lg" data-testid="read-start" @click="continueReading">
                {{ isPdfReadable ? (hasPdfProgress ? '继续原版' : '原版阅读') : progress ? '继续阅读' : '开始阅读' }}
              </button>
              <button v-if="isPdfReadable" class="mo-btn" data-testid="read-text" @click="continueReadingText">文本模式</button>
              <button v-if="!currentBook.id" class="mo-btn" data-testid="add-shelf" @click="addToShelf">加入书架</button>
              <button
                v-if="currentBook.origin !== 'local'"
                class="mo-btn"
                data-testid="switch-source"
                @click="openSwitchPanel"
              >
                换源
              </button>
              <details class="mo-more-actions">
                <summary class="mo-btn ghost">
                  更多
                  <svg class="mo-i" aria-hidden="true"><use href="#mo-i-down" /></svg>
                </summary>
                <div class="mo-more-menu" role="menu">
                  <button type="button" role="menuitem" data-testid="simulate" @click="openSimulate">
                    <svg class="mo-i" aria-hidden="true"><use href="#mo-i-clock" /></svg>
                    模拟阅读
                  </button>
                  <button type="button" role="menuitem" :disabled="cacheBusy" data-testid="cache-book" @click="cacheBookChapters">
                    <svg class="mo-i" aria-hidden="true"><use href="#mo-i-download" /></svg>
                    {{ cacheBusy ? '缓存中…' : '缓存 20 章' }}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    :disabled="exportBusy || isExportRunning(exportJob)"
                    data-testid="export-start"
                    @click="startExport('txt')"
                  >
                    {{ isExportRunning(exportJob) && exportJob?.format === 'txt' ? '导出中…' : '导出 TXT' }}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    :disabled="exportBusy || isExportRunning(exportJob)"
                    data-testid="export-epub"
                    @click="startExport('epub')"
                  >
                    {{ isExportRunning(exportJob) && exportJob?.format === 'epub' ? '导出中…' : '导出 EPUB' }}
                  </button>
                </div>
              </details>
              <span v-if="currentBook.simulateEnabled" class="mo-tag soft">模拟至 {{ simulatedChapterCount(currentBook) }} 章</span>
            </div>
          </div>
          <div v-if="shelfProgress(currentBook)" class="mo-detail-progress" data-testid="detail-progress">
            <span class="mo-detail-progress-bar"><i :style="{ width: `${shelfProgress(currentBook)?.percent ?? 0}%` }" /></span>
            <span>已读 {{ shelfProgress(currentBook)?.percent ?? 0 }}%</span>
            <span v-if="progress" class="muted mo-detail-progress-title">{{ progress.chapterTitle || `第 ${Number(progress.chapterIndex ?? 0) + 1} 章` }}</span>
          </div>
        </div>

        <div v-if="filesOpen" class="mo-files-mask" data-testid="files-mask" @click.self="filesOpen = false">
          <section class="mo-files-sheet" role="dialog" aria-modal="true" aria-label="文件">
            <header class="mo-files-head">
              <div><b>更多</b><span class="muted">书籍操作、下载与导出</span></div>
              <button class="mo-icon-btn" type="button" aria-label="关闭" @click="filesOpen = false">✕</button>
            </header>
            <div class="mo-files-actions">
              <button v-if="!currentBook.id" class="mo-btn" type="button" @click="filesOpen = false; addToShelf()">加入书架</button>
              <button v-if="currentBook.origin !== 'local'" class="mo-btn" type="button" @click="filesOpen = false; openSwitchPanel()">换源</button>
              <button class="mo-btn" type="button" @click="filesOpen = false; openSimulate()">模拟阅读</button>
              <button class="mo-btn" type="button" :disabled="cacheBusy" @click="cacheBookChapters">{{ cacheBusy ? '缓存中…' : '缓存 20 章' }}</button>
            </div>
        <details
          v-if="currentBook.origin !== 'local'"
          class="mo-download mo-fold"
          data-testid="download-panel"
          :open="isDownloadRunning(downloadJob)"
        >
          <summary class="mo-fold-summary">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-download" /></svg><span class="mo-fold-title">离线下载</span>
            <span v-if="downloadJob" class="mo-tag" data-testid="download-status">{{ downloadStatusText(downloadJob) }}</span>
            <span class="muted mo-fold-hint">已下 {{ downloadSummary?.downloaded ?? 0 }} 章 · {{ formatBytes(downloadSummary?.bytes ?? 0) }}</span>
            <svg class="mo-i mo-fold-chevron" aria-hidden="true"><use href="#mo-i-down" /></svg>
          </summary>
          <p class="mo-download-summary" data-testid="download-summary">
            已下载 {{ downloadSummary?.downloaded ?? 0 }}/{{ downloadSummary?.total || chapters.length }} 章 · 占用
            {{ formatBytes(downloadSummary?.bytes ?? 0) }}
            <template v-if="downloadSummary?.job"> · {{ downloadStatusText(downloadSummary.job) }}</template>
            <template v-if="downloadSummary?.failed"> · 失败 {{ downloadSummary.failed }}</template>
            <template v-if="downloadSummary?.skipped"> · 跳过 {{ downloadSummary.skipped }}</template>
          </p>
          <div v-if="!deleteConfirmOpen" class="mo-download-actions">
            <button
              class="mo-btn"
              data-testid="delete-downloads"
              :disabled="downloadDeleting || (!downloadSummary?.downloaded && !downloadSummary?.job)"
              @click="deleteConfirmOpen = true"
            >
              删除已下载
            </button>
          </div>
          <div v-else class="mo-download-actions">
            <span class="muted">只清文字缓存，书与进度保留</span>
            <button
              class="mo-btn danger"
              data-testid="delete-downloads-confirm"
              :disabled="downloadDeleting"
              @click="deleteDownloaded"
            >
              {{ downloadDeleting ? '删除中…' : '确认删除' }}
            </button>
            <button class="mo-btn" :disabled="downloadDeleting" @click="deleteConfirmOpen = false">取消</button>
          </div>
          <div class="mo-download-scope">
            <label><input v-model="downloadScope" type="radio" value="rest" />从当前章到末尾</label>
            <label><input v-model="downloadScope" type="radio" value="all" />整本</label>
            <label><input v-model="downloadScope" type="radio" value="range" />指定起止</label>
            <template v-if="downloadScope === 'range'">
              <input v-model.number="downloadFrom" type="number" min="1" :max="chapters.length" aria-label="起始章" />
              <span>至</span>
              <input v-model.number="downloadTo" type="number" min="1" :max="chapters.length" aria-label="结束章" />
            </template>
            <button
              class="mo-btn primary"
              data-testid="download-start"
              :disabled="downloadBusy || isDownloadRunning(downloadJob)"
              @click="startDownload"
            >
              开始下载
            </button>
          </div>
          <div v-if="downloadJob" class="mo-download-progress">
            <span class="mo-download-bar"><span :style="{ width: `${downloadPercent(downloadJob)}%` }" /></span>
            <span data-testid="download-done">已完成 {{ downloadJob.completed }} / {{ downloadJob.total }} 章</span>
            <span>失败 {{ downloadJob.failed }}</span>
            <span>跳过 {{ downloadJob.skipped }}</span>
            <span>{{ formatBytes(downloadJob.bytes) }}</span>
          </div>
          <p v-if="downloadJob?.error && downloadJob.status !== 'paused'" class="muted">{{ downloadJob.error }}</p>
          <div v-if="downloadJob" class="mo-download-actions">
            <button
              v-if="isDownloadRunning(downloadJob)"
              class="mo-btn"
              data-testid="download-pause"
              :disabled="downloadBusy"
              @click="pauseDownload"
            >
              暂停
            </button>
            <button
              v-if="downloadJob.status === 'paused'"
              class="mo-btn primary"
              data-testid="download-resume"
              :disabled="downloadBusy"
              @click="resumeDownload"
            >
              继续
            </button>
            <button
              v-if="['queued', 'running', 'paused'].includes(downloadJob.status)"
              class="mo-btn danger"
              data-testid="download-cancel"
              :disabled="downloadBusy"
              @click="cancelDownload"
            >
              取消
            </button>
            <button
              v-if="downloadJob.failed > 0 && !isDownloadRunning(downloadJob)"
              class="mo-btn"
              data-testid="download-retry"
              :disabled="downloadBusy"
              @click="retryDownload"
            >
              重试失败章
            </button>
          </div>
        </details>

        <details
          v-if="currentBook.origin !== 'local' && mediaSummary?.kind"
          class="mo-download mo-fold"
          data-testid="media-download-panel"
          :open="isDownloadRunning(mediaJob)"
        >
          <summary class="mo-fold-summary">
            <span class="mo-fold-title">离线媒体</span>
            <span v-if="mediaJob" class="mo-tag" data-testid="media-download-status">{{ downloadStatusText(mediaJob) }}</span>
            <span class="muted mo-fold-hint">已离线 {{ mediaSummary?.downloaded ?? 0 }} {{ mediaUnit() }} · {{ formatBytes(mediaSummary?.bytes ?? 0) }}</span>
            <svg class="mo-i mo-fold-chevron" aria-hidden="true"><use href="#mo-i-down" /></svg>
          </summary>
          <p class="mo-download-summary" data-testid="media-download-summary">
            已离线 {{ mediaSummary?.downloaded ?? 0 }}/{{ mediaSummary?.total || chapters.length }} {{ mediaUnit() }} · 占用
            {{ formatBytes(mediaSummary?.bytes ?? 0) }}
            <template v-if="mediaSummary?.job"> · {{ downloadStatusText(mediaSummary.job) }}</template>
            <template v-if="mediaSummary?.failed"> · 失败 {{ mediaSummary.failed }}</template>
            <template v-if="mediaSummary?.skipped"> · 跳过 {{ mediaSummary.skipped }}</template>
          </p>
          <p v-if="mediaQuotaWarning" class="muted" data-testid="media-quota-warning">{{ mediaQuotaWarning }}</p>
          <div v-if="!mediaDeleteConfirmOpen" class="mo-download-actions">
            <button
              class="mo-btn"
              data-testid="media-delete-downloads"
              :disabled="mediaDeleting || (!mediaSummary?.downloaded && !mediaSummary?.job)"
              @click="mediaDeleteConfirmOpen = true"
            >
              删除离线文件
            </button>
          </div>
          <div v-else class="mo-download-actions">
            <span class="muted">只清媒体文件与索引，书与进度保留</span>
            <button
              class="mo-btn danger"
              data-testid="media-delete-downloads-confirm"
              :disabled="mediaDeleting"
              @click="deleteMediaDownloaded"
            >
              {{ mediaDeleting ? '删除中…' : '确认删除' }}
            </button>
            <button class="mo-btn" :disabled="mediaDeleting" @click="mediaDeleteConfirmOpen = false">取消</button>
          </div>
          <div class="mo-download-scope">
            <label><input v-model="mediaScope" type="radio" value="current" data-testid="media-scope-current" />当前章</label>
            <label><input v-model="mediaScope" type="radio" value="all" data-testid="media-scope-all" />整本</label>
            <label><input v-model="mediaScope" type="radio" value="range" data-testid="media-scope-range" />指定起止</label>
            <template v-if="mediaScope === 'range'">
              <input v-model.number="mediaFrom" type="number" min="1" :max="chapters.length" aria-label="起始章" />
              <span>至</span>
              <input v-model.number="mediaTo" type="number" min="1" :max="chapters.length" aria-label="结束章" />
            </template>
            <button
              class="mo-btn primary"
              data-testid="media-download-start"
              :disabled="mediaBusy || isDownloadRunning(mediaJob)"
              @click="startMediaDownload"
            >
              开始离线下载
            </button>
          </div>
          <p class="muted">漫画按章保存整章图片；音频与视频保存当个媒体文件。HLS 会按最高码率整章下载；受版权保护（DRM）的会提示无法离线。</p>
          <div v-if="mediaJob" class="mo-download-progress">
            <span class="mo-download-bar"><span :style="{ width: `${downloadPercent(mediaJob)}%` }" /></span>
            <span data-testid="media-download-done">已完成 {{ mediaJob.completed }} / {{ mediaJob.total }} {{ mediaUnit() }}</span>
            <span>失败 {{ mediaJob.failed }}</span>
            <span>跳过 {{ mediaJob.skipped }}</span>
            <span>{{ formatBytes(mediaJob.bytes) }}</span>
          </div>
          <p v-if="mediaJob?.error && mediaJob.status !== 'paused'" class="muted" data-testid="media-download-error">{{ mediaJob.error }}</p>
          <div v-if="mediaJob" class="mo-download-actions">
            <button
              v-if="isDownloadRunning(mediaJob)"
              class="mo-btn"
              data-testid="media-download-pause"
              :disabled="mediaBusy"
              @click="pauseMediaDownload"
            >
              暂停
            </button>
            <button
              v-if="mediaJob.status === 'paused'"
              class="mo-btn primary"
              data-testid="media-download-resume"
              :disabled="mediaBusy"
              @click="resumeMediaDownload"
            >
              继续
            </button>
            <button
              v-if="['queued', 'running', 'paused'].includes(mediaJob.status)"
              class="mo-btn danger"
              data-testid="media-download-cancel"
              :disabled="mediaBusy"
              @click="cancelMediaDownload"
            >
              取消
            </button>
            <button
              v-if="mediaJob.failed > 0 && !isDownloadRunning(mediaJob)"
              class="mo-btn"
              data-testid="media-download-retry"
              :disabled="mediaBusy"
              @click="retryMediaDownload"
            >
              重试失败章
            </button>
          </div>
        </details>

        <details
          v-if="currentBook.origin !== 'local'"
          class="mo-download mo-fold"
          data-testid="export-panel"
          :open="Boolean(exportJob)"
        >
          <summary class="mo-fold-summary">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-upload" /></svg><span class="mo-fold-title">导出全本</span>
            <span v-if="exportJob" class="mo-tag" data-testid="export-status">{{ exportStatusText(exportJob) }}</span>
            <span class="muted mo-fold-hint">TXT · EPUB · PDF，文件保留 24 小时</span>
            <svg class="mo-i mo-fold-chevron" aria-hidden="true"><use href="#mo-i-down" /></svg>
          </summary>
          <p class="mo-download-summary">导出 TXT、EPUB 或 PDF 全本，目录多少章都导完；生成的文件保留 24 小时。</p>
          <div class="mo-download-actions">
            <label class="mo-export-font">
              <span>中文字体</span>
              <select v-model="exportFontId" class="mo-select" data-testid="export-font">
                <option value="">未选择</option>
                <option v-for="font in customFonts" :key="font.id" :value="font.id">{{ font.name }}</option>
              </select>
            </label>
            <button
              class="mo-btn"
              data-testid="export-pdf"
              :disabled="exportBusy || isExportRunning(exportJob)"
              @click="startExport('pdf')"
            >
              {{ isExportRunning(exportJob) && exportJob?.format === 'pdf' ? '导出中…' : '导出 PDF' }}
            </button>
          </div>
          <p v-if="!customFonts.length" class="muted">PDF 需要使用中文字体，请先在阅读设置里上传。</p>
          <p v-if="exportMessage" class="muted" data-testid="export-error">{{ exportMessage }}</p>
          <div v-if="exportJob" class="mo-download-progress">
            <span class="mo-download-bar"><span :style="{ width: `${exportPercent(exportJob)}%` }" /></span>
            <span>已完成 {{ exportJob.completed }} / {{ exportJob.total }} 章</span>
            <span>失败 {{ exportJob.failed }}</span>
            <span>{{ formatBytes(exportJob.bytes) }}</span>
          </div>
          <p v-if="exportFailedChapters(exportJob)" class="muted" data-testid="export-failed-chapters">
            未导出章节：{{ exportFailedChapters(exportJob) }}
          </p>
          <p v-if="exportJob?.error && exportJob.status !== 'paused'" class="muted">{{ exportJob.error }}</p>
          <p v-if="exportWebdavMessage" class="muted" data-testid="export-webdav-message">{{ exportWebdavMessage }}</p>
          <div v-if="exportJob" class="mo-download-actions">
            <a
              v-if="exportDownload?.url"
              class="mo-btn primary"
              data-testid="export-download"
              :href="exportDownload.url"
              :download="exportDownload.fileName"
            >
              下载文件
            </a>
            <button
              v-if="exportDownload?.url"
              class="mo-btn"
              :disabled="exportBusy"
              data-testid="export-webdav"
              @click="uploadExportToWebdav"
            >上传到 WebDAV</button>
            <a
              v-if="exportFailedDownload?.url"
              class="mo-btn"
              data-testid="export-failed-download"
              :href="exportFailedDownload.url"
              :download="exportFailedDownload.fileName"
            >
              下载失败清单
            </a>
            <button
              v-if="['queued', 'running', 'paused'].includes(exportJob.status)"
              class="mo-btn danger"
              data-testid="export-cancel"
              :disabled="exportBusy"
              @click="cancelExport"
            >
              取消
            </button>
            <button
              v-if="!isExportRunning(exportJob) && exportJob.status !== 'done'"
              class="mo-btn"
              :disabled="exportBusy"
              @click="startExport(exportJob.format, exportJob.fontId)"
            >
              重新导出
            </button>
          </div>
        </details>

          </section>
        </div>

        <p
          v-if="localPdfStatus?.isPdf && localPdfStatus?.needsReimport"
          class="muted mo-local-pdf-hint"
          data-testid="pdf-reimport-hint"
        >
          这是旧版本导入的 PDF，缺少原文件；重新导入同一文件即可补齐，文字与阅读进度不受影响
        </p>

        <details v-if="introText" class="mo-intro-box" :open="introOpen" @toggle="introOpen = ($event.target as HTMLDetailsElement).open">
          <summary>
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-book" /></svg>
            <span>作品简介</span>
            <span class="muted">{{ introOpen ? '收起' : '展开' }}</span>
          </summary>
          <p class="mo-intro">{{ introText }}</p>
        </details>

        <div class="mo-toc-block" :data-current="tocCurrentIndex">
          <div class="mo-toc-head">
            <h3>目录</h3>
            <span v-if="!tocError && tocTotal" class="mo-toc-meta">
              共 {{ tocTotal }} 章<template v-if="tocExpanded && tocHasMore"> · 已显示 {{ tocLoadedEnd }}</template>
            </span>
          </div>
          <div v-if="!tocError" class="mo-toc-smart">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
            <input
              v-model="tocFilter"
              class="mo-toc-filter mo-toc-smart-input"
              data-testid="toc-smart-input"
              placeholder="搜索章节，或输入章节号"
              aria-label="搜索章节或输入章节号"
              @keydown.enter.prevent="jumpSmart"
            />
            <button
              class="mo-toc-smart-btn"
              type="button"
              :disabled="!tocTotal"
              aria-label="跳到章节"
              @click="jumpSmart"
            >跳</button>
          </div>
          <p v-if="tocJumpNotice" class="mo-toc-jump-note" role="status">{{ tocJumpNotice }}</p>
          <StatePanel
            v-if="chapterError"
            kind="error"
            glyph="!"
            title="本章暂不可读"
            :message="chapterError"
            data-testid="chapter-error"
          >
            <button
              class="mo-btn"
              type="button"
              data-testid="chapter-error-retry"
              :disabled="chapterRetrying"
              @click="retryChapter"
            >
              {{ chapterRetrying ? '重试中…' : '重试' }}
            </button>
          </StatePanel>
          <p v-if="busy && !chapters.length" class="mo-toc-loading" data-testid="toc-loading">目录加载中…</p>
          <ol v-if="!tocError" class="mo-toc" data-testid="toc">
            <li v-for="(chapter, tocIndex) in tocRows.list" :key="chapter.url || chapter.title" :data-toc-index="tocRows.start + tocIndex" :class="{ volume: chapter.isVolume, on: !chapter.isVolume && tocRows.start + tocIndex === tocCurrentIndex }">
              <button v-if="!chapter.isVolume" data-testid="chapter" :aria-current="tocRows.start + tocIndex === tocCurrentIndex ? 'page' : undefined" @click="openTocChapter(chapter)">
                <span>{{ chapter.title }}</span>
                <em v-if="tocRows.start + tocIndex === tocCurrentIndex" class="mo-toc-current">当前</em>
              </button>
              <span v-else>{{ chapter.title }}</span>
            </li>
          </ol>
          <button
            v-if="!tocExpanded && !tocFilter.trim() && tocTotal > tocRows.list.length"
            class="mo-toc-all"
            type="button"
            data-testid="toc-expand"
            @click="tocExpanded = true"
          >查看全部 {{ tocTotal }} 章</button>
          <div v-if="!tocError && tocHasMore && tocExpanded" class="mo-toc-more-wrap">
            <button class="mo-toc-more" data-testid="toc-more" @click="tocLoadedPages += 1">
              加载更多
              <span>还有 {{ tocTotal - tocLoadedEnd }} 章</span>
            </button>
          </div>
        </div>

        <div class="mo-detail-dock" data-testid="detail-dock">
          <div class="mo-detail-dock-meta">
            <b>{{ currentBook.name }}</b>
            <span v-if="progress" class="muted">第 {{ Number(progress.chapterIndex ?? 0) + 1 }} 章 · 已读 {{ shelfProgress(currentBook)?.percent ?? 0 }}%</span>
            <span v-else class="muted">还没开始</span>
          </div>
          <button class="mo-btn primary mo-btn-lg" data-testid="detail-dock-read" @click="continueReading">
            {{ isPdfReadable ? (hasPdfProgress ? '继续原版' : '原版阅读') : progress ? '继续阅读' : '开始阅读' }}
          </button>
        </div>
      </section>

      <section v-if="view === 'sources'" class="mo-pane mo-sources-pane">
        <header class="mo-page-head">
          <div class="mo-page-title">
            <h2>{{ sourceTab === 'dict' ? '字典规则' : '我的书源' }}</h2>
            <p class="mo-page-sub">{{ sources.length }} 个书源 · 启用 {{ enabledCount }}</p>
          </div>
          <div class="mo-page-actions">
            <button v-if="sourceTab === 'sources'" class="mo-btn ghost" @click="sourceGroupOpen = true">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-folder" /></svg>
              分组
            </button>
            <button
              class="mo-btn primary"
              data-testid="source-open-import"
              @click="sourceTab === 'dict' ? beginDictEdit() : (sourceImportOpen = true)"
            >
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-plus" /></svg>
              {{ sourceTab === 'dict' ? '新增字典' : '导入书源' }}
            </button>
          </div>
        </header>

        <p class="muted mo-source-hint">勾选用于批量操作；「启用」开关决定这个书源能不能用。地址在编辑页可见。</p>
        <div class="mo-tabs" role="tablist" aria-label="书源分区">
          <button
            type="button"
            role="tab"
            :class="{ on: sourceTab === 'sources' }"
            :aria-selected="sourceTab === 'sources'"
            @click="sourceTab = 'sources'"
          >
            书源<span class="mo-tab-count">{{ sources.length }}</span>
          </button>
          <button
            type="button"
            role="tab"
            :class="{ on: sourceTab === 'dict' }"
            :aria-selected="sourceTab === 'dict'"
            title="字典：选中词语后同时查询释义的规则，0 条表示还没配置"
            @click="sourceTab = 'dict'"
          >
            字典<span class="mo-tab-count">{{ dictRules.length }}</span>
          </button>
        </div>
        <!-- 「字典 0」用途说明（#226）：空态下直接讲清楚这条标签是什么。 -->
        <p v-if="dictRules.length === 0" class="muted mo-dict-hint" data-testid="dict-zero-hint">
          字典 0 条：阅读时长按选词只能靠系统查词。添加一条字典规则后，选中词语会同时在这里查释义。
        </p>

        <div v-if="sourceImportOpen" class="mo-sheet-mask" data-testid="source-import-mask" @click.self="sourceImportOpen = false">
          <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="导入书源">
            <div class="mo-sheet-head">
              <h3>导入书源</h3>
              <button class="mo-icon-btn" aria-label="关闭" @click="sourceImportOpen = false">
                <svg class="mo-i" aria-hidden="true"><use href="#mo-i-close" /></svg>
              </button>
            </div>
            <p class="muted">粘贴书源 JSON 或地址，也可选 .json 文件。</p>
          <textarea v-model="importText" data-testid="import-text" rows="5" placeholder='https://…/sources.json 或 [{"bookSourceUrl":"https://…","bookSourceName":"…"}]' />
          <div class="mo-row">
            <label class="mo-file" title="选择 Legado 书源 JSON 文件">
              <input type="file" accept=".json,application/json" data-testid="import-file" @change="onImportFile" />
              <span class="mo-btn">选择文件</span>
            </label>
            <button class="mo-btn primary" :disabled="busy || !importText.trim()" data-testid="import" @click="importSources">导入</button>
            <button class="mo-btn" data-testid="source-qr-import" @click="openQrImport">扫码导入</button>
            <span class="muted">{{ importMessage }}</span>
          </div>
          <details class="mo-source-js" data-testid="source-js-import">
            <summary>JS 导入</summary>
            <textarea v-model="sourceJsText" rows="4" placeholder='var bookSource = {"bookSourceName":"…","bookSourceUrl":"…"}' data-testid="source-js-text" />
            <button class="mo-btn" :disabled="!sourceJsText.trim()" data-testid="source-js-submit" @click="importSourceJs">解析并导入</button>
            <span v-if="sourceJsMessage" class="muted" data-testid="source-js-message">{{ sourceJsMessage }}</span>
          </details>
          </div>
        </div>

        <div v-if="sourceTab === 'sources'" class="mo-card mo-source-list-card">
          <div class="mo-card-head">
            <h3 class="mo-card-title">书源列表</h3>
            <span class="muted">{{ filteredSortedSources.length }} 个 · 启用 {{ enabledCount }}</span>
          </div>
          <div class="mo-toolbar">
            <label class="mo-field mo-field-search">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
              <input v-model="sourceFilter" class="mo-filter" placeholder="筛选名称 / 地址 / 分组" aria-label="筛选书源" />
            </label>
            <select v-model="sourceSort" class="mo-select" aria-label="排序">
              <option value="name">按名称</option>
              <option value="url">按地址</option>
              <option value="updated">按更新时间</option>
              <option value="enabled">按启用状态</option>
              <option value="group">按分组</option>
              <option value="type">按类型</option>
              <option value="explore">按发现</option>
            </select>
            <details class="mo-filter-more">
              <summary class="mo-btn ghost">
                更多筛选
                <svg class="mo-i" aria-hidden="true"><use href="#mo-i-down" /></svg>
              </summary>
              <div class="mo-filter-menu">
                <select v-model="sourceGroup" class="mo-select" aria-label="分组筛选">
                  <option value="">全部分组</option>
                  <option v-for="group in sourceGroups" :key="group" :value="group">{{ group }}</option>
                </select>
                <select v-model="sourceDomain" class="mo-select" aria-label="域名筛选">
                  <option value="">全部域名</option>
                  <option v-for="domain in sourceDomains" :key="domain" :value="domain">{{ domain }}</option>
                </select>
                <select v-model="sourceLogin" class="mo-select" aria-label="登录要求">
                  <option value="all">全部登录要求</option>
                  <option value="required">需登录</option>
                  <option value="none">免登录</option>
                </select>
                <label class="mo-switch" title="只看开启发现且有发现地址的书源">
                  <input v-model="sourceExploreOnly" type="checkbox" data-testid="source-explore-only" />
                  只看有发现的源
                </label>
                <button class="mo-btn" data-testid="source-check" @click="runSourceCheck">结构检查</button>
              </div>
            </details>
          </div>
          <div v-if="sourceGroupOpen" class="mo-sheet-mask" data-testid="source-group-manager" @click.self="sourceGroupOpen = false">
            <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="书源分组">
            <div class="mo-sheet-head">
              <h3>书源分组</h3>
              <button class="mo-icon-btn mo-touch-btn" data-testid="source-group-close" aria-label="关闭" @click="sourceGroupOpen = false">
                <svg class="mo-i" aria-hidden="true"><use href="#mo-i-close" /></svg>
              </button>
            </div>
            <div v-for="(group, index) in sourceGroupEntities" :key="group.id" class="mo-group-manage-row">
              <input v-model="sourceGroupDrafts[group.id]" class="mo-group-input" :aria-label="`书源分组 ${group.name}`" />
              <button
                v-if="sourceGroupDirty(group)"
                class="mo-btn tiny primary mo-touch-btn"
                data-testid="source-group-save"
                @click="saveSourceGroupRow(group)"
              >保存</button>
              <button class="mo-btn tiny mo-touch-btn" :disabled="index === 0" :aria-label="`上移分组 ${group.name}`" @click="moveSourceGroup(index, -1)">↑</button>
              <button class="mo-btn tiny mo-touch-btn" :disabled="index === sourceGroupEntities.length - 1" :aria-label="`下移分组 ${group.name}`" @click="moveSourceGroup(index, 1)">↓</button>
              <button class="mo-btn tiny danger mo-touch-btn" data-testid="source-group-remove" @click="removeSourceGroup(group)">删除</button>
            </div>
            <div v-if="dirtySourceGroups.length" class="mo-row">
              <span class="muted">有 {{ dirtySourceGroups.length }} 个分组改名未保存</span>
              <button class="mo-btn" data-testid="source-group-save-all" @click="saveAllSourceGroups">全部保存</button>
            </div>
            <div class="mo-group-manage-row">
              <input v-model="newSourceGroupName" class="mo-group-input" placeholder="新分组名" data-testid="source-group-new" @keyup.enter="createSourceGroup" />
              <button class="mo-btn" data-testid="source-group-create" :disabled="!newSourceGroupName.trim()" @click="createSourceGroup">新建分组</button>
            </div>
            <p v-if="sourceGroupNotice" class="muted" data-testid="source-group-notice">{{ sourceGroupNotice }}</p>
            <p class="muted">删除分组只把书源移回未分组，不删书源。</p>
            </div>
          </div>
          <div v-show="selectedCount > 0" class="mo-batchbar mo-source-bulk">
            <span class="mo-batchbar-count">已选 {{ selectedCount }} 个</span>
            <button class="mo-btn tiny" :disabled="busy" data-testid="batch-enable" @click="batchSetEnabled(true)">启用</button>
            <button class="mo-btn tiny" :disabled="busy" data-testid="batch-disable" @click="batchSetEnabled(false)">禁用</button>
            <button class="mo-btn tiny" :disabled="busy" data-testid="batch-export" @click="exportSelectedSources">导出</button>
            <button class="mo-btn tiny" :disabled="busy" data-testid="batch-explore-on" @click="batchSetExplore(true)">开发现</button>
            <button class="mo-btn tiny" :disabled="busy" data-testid="batch-explore-off" @click="batchSetExplore(false)">关发现</button>
            <span v-if="sourceMessage" class="muted" data-testid="source-message">{{ sourceMessage }}</span>
          </div>
          <div v-if="checkReport" class="mo-check-report" data-testid="source-check-report">
            <p>检查 {{ checkReport.total }} 个：通过 {{ checkReport.ok }}，问题 {{ checkReport.problems.length }}</p>
            <ul v-if="checkReport.problems.length">
              <li v-for="item in checkReport.problems.slice(0, 8)" :key="item.name">{{ item.name }}：{{ item.message }}</li>
              <li v-if="checkReport.problems.length > 8" class="muted">…另有 {{ checkReport.problems.length - 8 }} 个</li>
            </ul>
          </div>

          <div v-if="onlineCheckReport" class="mo-check-report" data-testid="source-online-report">
            <p>
              在线检查（{{ onlineCheckReport.scope === 'selected' ? '已选' : '本页' }}）
              {{ onlineCheckReport.total }} 个：可达 {{ onlineCheckReport.ok }}
            </p>
            <ul>
              <li v-for="item in onlineCheckReport.results" :key="item.url" data-testid="source-online-row">
                <span>{{ sourceNameOf(item.url) }}</span>
                <span class="mo-tag soft">{{ item.ok ? '可达' : '不可达' }}</span>
                <span v-if="item.status !== null" class="muted">HTTP {{ item.status }}</span>
                <span class="muted">{{ item.elapsedMs }}ms</span>
                <span v-if="item.error" class="muted">{{ item.error }}</span>
              </li>
            </ul>
          </div>
          <div v-if="filteredSortedSources.length === 0" class="mo-empty small">没有匹配的书源。</div>
          <ul class="mo-sources">
            <li v-for="source in pagedSources" :key="source.id || source.bookSourceUrl" data-testid="source-row">
              <span class="mo-source-avatar" aria-hidden="true">{{ (source.bookSourceName || source.bookSourceUrl || '?').slice(0, 1) }}</span>
              <input
                type="checkbox"
                class="mo-pick"
                :checked="selectedSourceIds.has(source.id)"
                :aria-label="'选择书源 ' + (source.bookSourceName || source.bookSourceUrl || '')"
                title="选择书源（批量操作）"
                @change="toggleSelectSource(source)"
              />
              <label class="mo-switch" title="启用或停用这个书源">
                <input
                  type="checkbox"
                  :checked="source.enabled !== false"
                  :aria-label="'启用书源 ' + (source.bookSourceName || source.bookSourceUrl || '')"
                  @change="toggleSource(source)"
                />
                <span class="mo-switch-caption">启用</span>
                <span class="mo-source-name">{{ source.bookSourceName || source.bookSourceUrl }}</span>
              </label>
              <span class="mo-url mo-source-url" :title="source.bookSourceUrl">{{ source.bookSourceUrl }}</span>
              <span v-if="source.bookSourceGroup" class="mo-tag soft">{{ source.bookSourceGroup }}</span>
              <span class="mo-tag soft">{{ sourceTypeNames[source.bookSourceType ?? 0] ?? '文本' }}</span>
              <span v-if="hasExplore(source)" class="mo-tag soft">发现</span>
              <span v-if="needsLogin(source)" class="mo-tag warn">需登录</span>
              <span v-else-if="source.enabledCookieJar" class="mo-tag soft">Cookie</span>
              <div class="mo-source-actions">
                <button class="mo-btn tiny" :disabled="busy" title="导出为 Legado JSON" data-testid="source-export" @click="exportSource(source)">导出</button>
                <button class="mo-btn tiny" :disabled="busy" title="系统分享或复制 JSON" data-testid="source-share" @click="shareSource(source)">分享</button>
                <button class="mo-icon-btn" title="编辑" aria-label="编辑" data-testid="source-edit" @click="beginEdit(source)">
                  <svg class="mo-i" aria-hidden="true"><use href="#mo-i-edit" /></svg>
                </button>
                <button class="mo-icon-btn danger" title="删除" aria-label="删除" data-testid="source-delete" @click="removeSource(source)">
                  <svg class="mo-i" aria-hidden="true"><use href="#mo-i-trash" /></svg>
                </button>
              </div>
            </li>
          </ul>
          <div class="mo-source-foot">
            <label class="mo-switch"><input type="checkbox" :checked="allPageSelected" @change="toggleSelectPage" />本页全选</label>
            <span class="muted">{{ onlineCheckScope }}，检查能否打开</span>
            <button
              class="mo-btn ghost"
              :disabled="onlineCheckBusy || onlineCheckTargets.length === 0"
              data-testid="source-online-check"
              @click="runOnlineSourceCheck"
            >
              {{ onlineCheckBusy ? '检查中…' : '在线检查' }}
            </button>
          </div>
          <div v-if="sourcePageCount > 1" class="mo-pager">
            <button class="mo-btn" :disabled="sourcePage <= 1" @click="sourcePage -= 1">上一页</button>
            <span class="muted">第 {{ sourcePage }} / {{ sourcePageCount }} 页</span>
            <button class="mo-btn" :disabled="sourcePage >= sourcePageCount" @click="sourcePage += 1">下一页</button>
          </div>
        </div>

        <div v-if="qrOpen" class="mo-sheet-mask" data-testid="source-qr-mask" @click.self="closeQrImport()">
          <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="扫码导入书源">
            <div class="mo-sheet-head">
              <h3>扫码导入</h3>
              <button class="mo-icon-btn" data-testid="source-qr-close" @click="closeQrImport()">✕</button>
            </div>
            <video ref="qrVideo" class="mo-qr-video" muted playsinline data-testid="source-qr-video" />
            <canvas ref="qrCanvas" class="mo-qr-canvas" />
            <div class="mo-row">
              <input ref="qrImageInput" type="file" accept="image/*" style="display: none" data-testid="source-qr-image-input" @change="onQrImagePicked" />
              <button class="mo-btn" data-testid="source-qr-image" @click="qrImageInput?.click()">选二维码图片</button>
              <span v-if="qrStatus" class="muted" data-testid="source-qr-status">{{ qrStatus }}</span>
            </div>
            <p class="muted">二维码里可以是书源 JSON，也可以是书源地址。</p>
          </div>
        </div>

        <div v-if="sourceTab === 'dict'" ref="dictCardRef" class="mo-card" data-testid="dict-card">
          <div class="mo-card-head">
            <h3 class="mo-card-title">字典规则</h3>
            <span class="muted">{{ dictRules.length }} 条 · 启用 {{ dictEnabledCount }}</span>
            <div class="mo-dict-actions">
              <button class="mo-btn tiny" data-testid="dict-add" @click="beginDictEdit()">新增</button>
              <button class="mo-btn tiny" :disabled="busy" data-testid="dict-export" @click="exportDicts">导出</button>
            </div>
          </div>
          <p v-pre class="muted">网址里用 {{key}} 占位，试查时替换成要查的词。</p>

          <div v-if="dictRules.length" class="mo-dict-list">
            <div v-for="(item, index) in dictRules" :key="item.id" class="mo-dict-row" data-testid="dict-row">
              <label class="mo-switch">
                <input type="checkbox" :checked="item.enabled !== false" @change="toggleDictRule(item)" />
                <span class="mo-source-name">{{ item.name || '未命名字典' }}</span>
              </label>
              <span v-if="item.group" class="mo-tag soft">{{ item.group }}</span>
              <span class="mo-url">{{ item.url }}</span>
              <button class="mo-btn tiny" :disabled="index === 0" title="上移" @click="moveDictRule(item, -1)">上移</button>
              <button class="mo-btn tiny" :disabled="index === dictRules.length - 1" title="下移" @click="moveDictRule(item, 1)">下移</button>
              <button class="mo-btn tiny" :disabled="busy" @click="beginDictEdit(item)">编辑</button>
              <button class="mo-btn tiny danger" :disabled="busy" @click="removeDictRule(item)">删除</button>
            </div>
          </div>
          <div v-else class="mo-empty small">
            <p>还没有字典规则</p>
            <p class="muted">导入阅读的字典 JSON，或新增一条试试。</p>
            <button class="mo-btn tiny primary" @click="beginDictEdit()">新增字典</button>
          </div>

          <textarea
            v-model="dictImportText"
            class="mo-json"
            rows="3"
            data-testid="dict-import-text"
            placeholder='粘贴字典 JSON，如 [{"name":"…","url":"https://…/{{key}}","rule":"class.…@text"}]'
          />
          <div class="mo-row">
            <label class="mo-file" title="选择字典 JSON 文件">
              <input type="file" accept=".json,application/json" data-testid="dict-import-file" @change="onImportDictFile" />
              <span class="mo-btn tiny">选择文件</span>
            </label>
            <button class="mo-btn tiny" :disabled="busy || !dictImportText.trim()" data-testid="dict-import" @click="importDicts">导入</button>
            <span class="muted">{{ dictMessage }}</span>
          </div>

          <div class="mo-dict-trial">
            <div class="mo-row">
              <input v-model="dictQuery" placeholder="输入要查的词" data-testid="dict-query" @keyup.enter="runDictLookup" />
              <button
                class="mo-btn primary"
                :disabled="dictTrialBusy || !dictQuery.trim()"
                data-testid="dict-lookup"
                @click="runDictLookup"
              >
                {{ dictTrialBusy ? '查询中…' : '试查' }}
              </button>
              <span class="muted">{{ dictEnabledCount ? `同时查询 ${dictEnabledCount} 本字典` : '先新增并启用字典' }}</span>
            </div>
            <div v-if="dictEnabledCount === 0" class="mo-empty small">
              <p>还没有启用的字典</p>
              <p class="muted">新增一条字典后，这里会同时查询所有启用的字典。</p>
              <button class="mo-btn tiny primary" @click="beginDictEdit()">新增字典</button>
            </div>
            <template v-else-if="dictResults.length">
              <div class="mo-dict-tabs" role="tablist">
                <button
                  v-for="item in dictResults"
                  :key="item.id"
                  :class="{ on: item.id === dictActiveResult?.id }"
                  role="tab"
                  @click="dictActiveTab = item.id"
                >
                  {{ item.name }}<span v-if="!item.ok" class="mo-dict-fail">失败</span>
                </button>
              </div>
              <div v-if="dictActiveResult" class="mo-dict-result" data-testid="dict-result">
                <template v-if="dictActiveResult.ok">
                  <pre class="mo-dict-text" data-testid="dict-result-text">{{ dictActiveResult.text || '（没有提取到释义）' }}</pre>
                  <div class="mo-row">
                    <button class="mo-btn tiny" @click="copyDictResult(dictActiveResult)">复制</button>
                    <button class="mo-btn tiny" :disabled="!dictActiveResult.url" @click="openDictResult(dictActiveResult)">打开</button>
                    <span class="mo-url">{{ dictActiveResult.url }}</span>
                  </div>
                </template>
                <p v-else class="muted">查询失败：{{ dictActiveResult.error }}</p>
              </div>
            </template>
          </div>
        </div>

        <div v-if="dictEditing" class="mo-card" data-testid="dict-editor">
          <h3 class="mo-card-title">编辑字典：{{ dictEditing.name || '新字典' }}</h3>
          <div class="mo-row">
            <input v-model="dictEditing.name" placeholder="名称" data-testid="dict-name" />
            <input v-model="dictEditing.group" placeholder="分组（可选）" />
            <label class="mo-switch"><input type="checkbox" v-model="dictEditing.enabled" />启用</label>
          </div>
          <div class="mo-row">
            <input v-model="dictEditing.url" placeholder="地址，必须含 {{key}}" data-testid="dict-url" />
          </div>
          <div class="mo-row">
            <input v-model="dictEditing.rule" placeholder="提取规则，如 class.meaning@text" data-testid="dict-rule" />
          </div>
          <textarea
            v-model="dictEditing.header"
            class="mo-json"
            rows="2"
            placeholder='请求头 JSON（可选），如 {"Referer":"https://…"}'
          />
          <div class="mo-row">
            <button class="mo-btn primary" :disabled="busy" data-testid="dict-save" @click="saveDict">保存</button>
            <button class="mo-btn" @click="dictEditing = null">取消</button>
          </div>
        </div>

        <div v-if="editing" class="mo-card" data-testid="source-editor">
          <h3 class="mo-card-title">编辑书源：{{ editing.bookSourceName || editing.bookSourceUrl }}</h3>
          <div class="mo-row">
            <input v-model="editing.bookSourceName" placeholder="名称" data-testid="source-name" />
            <input v-model="editing.bookSourceUrl" placeholder="地址" />
          </div>
          <div class="mo-row">
            <input v-model="editing.bookSourceGroup" placeholder="分组" />
            <select v-model.number="editing.bookSourceType">
              <option :value="0">文本</option>
              <option :value="1">音频</option>
              <option :value="2">图片</option>
              <option :value="3">文件</option>
              <option :value="4">视频</option>
            </select>
            <label class="mo-switch"><input type="checkbox" v-model="editing.enabled" />启用</label>
            <label class="mo-switch"><input type="checkbox" v-model="editing.enabledExplore" />发现</label>
          </div>
          <div class="mo-row">
            <button class="mo-btn primary" data-testid="source-save" @click="saveEditing">保存</button>
            <button class="mo-btn" @click="editing = null">收起</button>
            <span class="muted">改完点保存；原始 JSON 收在下方「高级」里。</span>
          </div>
          <!-- 原始 JSON 与调试收进「高级」（#226）：默认只留名称/分组/启用等常用字段。 -->
          <details class="mo-source-advanced" data-testid="source-advanced">
            <summary>高级（原始 JSON / 调试）</summary>
            <textarea v-model="editingJson" class="mo-json" rows="14" data-testid="source-json" />
            <div class="mo-debug">
              <div class="mo-row">
                <select v-model="debugType">
                  <option value="search">搜索</option>
                  <option value="explore">发现</option>
                  <option value="bookInfo">详情</option>
                  <option value="toc">目录</option>
                  <option value="content">正文</option>
                </select>
                <input
                  v-model="debugInput"
                  :placeholder="debugType === 'search' ? '搜索词（默认「测试」）' : debugType === 'explore' ? '分类地址（可空）' : '页面 URL'"
                  data-testid="debug-input"
                />
                <button class="mo-btn" :disabled="debugBusy" data-testid="debug-run" @click="runDebug">{{ debugBusy ? '调试中…' : '调试' }}</button>
              </div>
              <p class="muted">调试使用已保存的书源，改完先保存；发现不填地址时取第一个分类。</p>
              <div v-if="debugResult" class="mo-debug-report" data-testid="debug-output">
                <div class="mo-debug-head">
                  <strong>{{ debugResult.label || debugResult.kind || debugResult.type || '调试' }}</strong>
                  <span class="mo-debug-tag" :class="debugResult.error ? 'bad' : 'ok'">{{ debugResult.error ? '失败' : '成功' }}</span>
                  <span class="muted">{{ debugCountText(debugResult) }}</span>
                  <span class="muted">耗时 {{ debugResult.elapsedMs ?? 0 }} 毫秒</span>
                  <span v-if="debugResult.status" class="muted">HTTP {{ debugResult.status }}</span>
                  <span v-if="debugResult.rawTruncated" class="muted">原始返回已截断</span>
                </div>
              <div v-if="debugResult.request" class="mo-debug-line">
                <span class="mo-debug-key">请求</span>
                <code class="mo-debug-url">{{ debugResult.request.method }} {{ debugResult.request.url }}</code>
              </div>
              <details v-if="debugResult.request && debugResult.request.body" class="mo-debug-fold">
                <summary>请求体</summary>
                <pre class="mo-debug-pre">{{ debugResult.request.body }}</pre>
              </details>
              <div v-if="debugResult.error" class="mo-debug-error">
                <p class="mo-debug-fail">失败环节：{{ debugResult.label || debugResult.kind || '未知' }}</p>
                <p class="mo-debug-error-msg">{{ debugErrorText(debugResult.error) }}</p>
                <details v-if="debugResult.error.stack" class="mo-debug-fold">
                  <summary>错误栈</summary>
                  <pre class="mo-debug-pre">{{ debugResult.error.stack }}</pre>
                </details>
              </div>
              <details v-if="debugResult.logs && debugResult.logs.length" class="mo-debug-fold">
                <summary>规则日志 {{ debugResult.logs.length }}</summary>
                <pre class="mo-debug-pre">{{ debugResult.logs.join('\n') }}</pre>
              </details>
              <details v-if="debugResult.result !== null && debugResult.result !== undefined" class="mo-debug-fold" open>
                <summary>解析结果</summary>
                <pre class="mo-debug-pre">{{ debugText(debugResult.result) }}</pre>
              </details>
              <details v-if="debugResult.raw" class="mo-debug-fold">
                <summary>原始返回 {{ debugResult.rawLength || 0 }} 字</summary>
                <pre class="mo-debug-pre">{{ debugResult.raw }}</pre>
              </details>
            </div>
          </div>
          </details>
        </div>
      </section>

      <section v-if="view === 'rss'" class="mo-pane mo-rss-pane">
        <header class="mo-page-head">
          <div class="mo-page-title">
            <!-- 页面标题与底部导航「订阅」区分（#227）：导航是入口，标题说清这页看什么。 -->
            <h2>订阅文章</h2>
            <p class="mo-page-sub">{{ rssSources.length }} 个源 · {{ rssUnreadCount }} 篇未读</p>
          </div>
          <div class="mo-page-actions">
            <button class="mo-btn ghost" :disabled="rssBusy" data-testid="rss-refresh-all" @click="refreshAllRssSources">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
              {{ rssBusy ? '刷新中…' : '刷新全部' }}
            </button>
            <button class="mo-btn ghost" data-testid="rss-group-manage" @click="rssGroupPanel = !rssGroupPanel">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-folder" /></svg>
              分组
            </button>
            <button class="mo-btn primary" data-testid="rss-open-import" @click="rssImportOpen = true">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-plus" /></svg>
              导入订阅
            </button>
          </div>
        </header>

        <div class="mo-rss-groups" data-testid="rss-groups">
          <button :class="{ on: rssGroup === '' }" data-testid="rss-group-all" @click="selectRssGroup('')">全部</button>
          <button
            v-for="group in rssGroupNames"
            :key="group"
            :class="{ on: rssGroup === group }"
            :data-testid="`rss-group-${group}`"
            @click="selectRssGroup(group)"
          >
            {{ group }}
          </button>
          <button :class="{ on: rssGroup === '未分组' }" data-testid="rss-group-none" @click="selectRssGroup('未分组')">未分组</button>
        </div>

        <div class="mo-toolbar mo-rss-toolbar">
          <label class="mo-field mo-field-search">
            <svg class="mo-i" aria-hidden="true"><use href="#mo-i-search" /></svg>
            <input v-model="rssQuery" type="search" placeholder="搜索订阅源或文章" data-testid="rss-search" aria-label="搜索订阅源或文章" />
          </label>
          <select v-model="rssSourceSort" class="mo-select" data-testid="rss-source-sort" aria-label="订阅源排序">
            <option value="updated">按更新时间</option>
            <option value="name">按名称</option>
            <option value="unread">按未读数</option>
          </select>
        </div>

        <div v-if="rssGroupPanel" class="mo-card mo-rss-group-panel" data-testid="rss-group-panel">
          <p v-if="rssGroupNames.length === 0" class="muted">还没有分组，先编辑订阅源填一个分组名。</p>
          <div v-for="group in rssGroupNames" :key="group" class="mo-rss-group-row">
            <strong>{{ group }}</strong>
            <input v-model="rssGroupDraft[group]" :placeholder="group" maxlength="40" />
            <button class="mo-btn small" @click="applyRssGroupRename(group)">改名</button>
          </div>
        </div>

        <div class="mo-rss-layout">
          <aside class="mo-card mo-rss-side" aria-label="订阅源">
            <div class="mo-card-head">
              <h3 class="mo-card-title">订阅源</h3>
              <span class="muted">{{ rssVisibleSources.length }}</span>
            </div>
            <StatePanel
              v-if="rssSources.length === 0"
              glyph="订"
              title="还没有订阅源"
              message="导入「阅读」订阅源，就能在这里追更。"
              data-testid="rss-empty"
            >
              <button class="mo-btn" data-testid="rss-empty-import" @click="focusRssImport">导入订阅源</button>
            </StatePanel>
            <p v-else-if="rssVisibleSources.length === 0" class="muted">这个分组或搜索词下没有订阅源。</p>
            <ul v-else class="mo-rss-sources">
              <li
                v-for="source in rssVisibleSources"
                :key="source.id"
                :class="{ on: rssActive && rssActive.id === source.id, off: source.enabled === false }"
                data-testid="rss-source"
              >
                <button class="mo-rss-source-main" @click="openRssSource(source)">
                  <span class="mo-rss-source-mark" aria-hidden="true">{{ (source.sourceName || '?').slice(0, 1) }}</span>
                  <span class="mo-rss-source-text">
                    <span class="mo-rss-source-name">{{ source.sourceName }}</span>
                    <span class="mo-rss-source-meta">{{ source.sourceGroup || '未分组' }}</span>
                  </span>
                  <span v-if="rssSourceUnread(source)" class="mo-unread" data-testid="rss-source-unread">{{ rssSourceUnread(source) }}</span>
                </button>
                <div class="mo-rss-source-actions">
                  <button
                    class="mo-icon-btn tiny"
                    :title="source.enabled === false ? '启用' : '停用'"
                    :aria-label="source.enabled === false ? '启用' : '停用'"
                    @click="toggleRssEnabled(source)"
                  >
                    {{ source.enabled === false ? '○' : '●' }}
                  </button>
                  <button class="mo-icon-btn tiny" title="刷新" aria-label="刷新" @click="openRssSource(source)">
                    <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
                  </button>
                  <button class="mo-icon-btn tiny" title="编辑" aria-label="编辑" @click="beginRssEdit(source)">
                    <svg class="mo-i" aria-hidden="true"><use href="#mo-i-edit" /></svg>
                  </button>
                  <button class="mo-icon-btn tiny danger" title="删除" aria-label="删除" @click="removeRssSource(source)">
                    <svg class="mo-i" aria-hidden="true"><use href="#mo-i-trash" /></svg>
                  </button>
                </div>
              </li>
            </ul>
          </aside>

          <div class="mo-card mo-rss-main">
            <template v-if="rssActive">
              <div class="mo-card-head">
                <h3 class="mo-card-title">{{ rssFeed?.title || rssActive.sourceName }}</h3>
                <span class="muted">{{ rssArticles.length }} 篇 · {{ rssUnreadCount }} 未读</span>
                <button class="mo-btn ghost tiny" @click="openRssSource(rssActive)">
                  <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
                  刷新
                </button>
                <button class="mo-btn ghost tiny" data-testid="rss-mark-all-read" @click="markAllRssRead">全部已读</button>
              </div>
              <div class="mo-rss-articles-head">
                <select v-model="rssFilter" class="mo-select small" data-testid="rss-filter" aria-label="文章筛选">
                  <option value="all">全部</option>
                  <option value="unread">未读</option>
                  <option value="favorite">收藏</option>
                  <option value="read">已读</option>
                </select>
                <select v-model="rssSort" class="mo-select small" data-testid="rss-sort" aria-label="文章排序">
                  <option value="newest">最新在前</option>
                  <option value="oldest">最早在前</option>
                  <option value="unread">未读优先</option>
                </select>
              </div>
              <p v-if="rssBusy" class="muted">加载中…</p>
              <p v-else-if="rssArticles.length === 0" class="muted">没有解析到文章。</p>
              <p v-else-if="rssVisibleArticles.length === 0" class="muted">这个筛选下没有文章。</p>
              <ul v-else class="mo-articles">
                <li v-for="item in rssVisibleArticles" :key="item.id" :class="{ read: item.read }" data-testid="rss-article">
                  <button
                    class="mo-star"
                    :class="{ on: item.favorite }"
                    :title="item.favorite ? '取消收藏' : '收藏'"
                    :aria-label="item.favorite ? '取消收藏' : '收藏'"
                    @click="toggleRssFavorite(item)"
                  >
                    {{ item.favorite ? '★' : '☆' }}
                  </button>
                  <div class="mo-article-main">
                    <button class="mo-article-title" @click="openArticle(item)">{{ item.title || '（无标题）' }}</button>
                    <span class="muted mo-article-meta">{{ item.date }}<span v-if="!item.read"> · 未读</span></span>
                  </div>
                </li>
              </ul>
            </template>
            <div v-else class="mo-rss-placeholder">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-rss" /></svg>
              <h3>{{ rssSources.length ? '选一个订阅源' : '还没有订阅' }}</h3>
              <p class="muted">{{ rssSources.length ? '点任意订阅源，文章会按时间排在这里。' : '从发现里挑几个源，文章就会按时间排在这里。' }}</p>
              <button type="button" class="mo-btn" @click="rssImportOpen = true">
                <svg class="mo-i" aria-hidden="true"><use href="#mo-i-plus" /></svg>
                {{ rssSources.length ? '加一个源' : '导入订阅源' }}
              </button>
            </div>
          </div>
        </div>

        <div v-if="rssImportOpen" class="mo-sheet-mask" data-testid="rss-import-mask" @click.self="rssImportOpen = false">
          <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="导入订阅源">
            <div class="mo-sheet-head">
              <h3>导入订阅源</h3>
              <button class="mo-icon-btn" aria-label="关闭" @click="rssImportOpen = false">
                <svg class="mo-i" aria-hidden="true"><use href="#mo-i-close" /></svg>
              </button>
            </div>
            <p class="muted">粘贴「阅读」RssSource / sourceSub JSON，或选择文件；支持 RSS 2.0 / Atom。</p>
            <textarea
              ref="rssImportInput"
              v-model="rssImportText"
              rows="5"
              data-testid="rss-import-text"
              placeholder='[{"sourceUrl":"https://…/rss.xml","sourceName":"…","sourceGroup":"…"}]'
            />
            <div class="mo-row">
              <label class="mo-file" title="选择订阅源 JSON">
                <input type="file" accept=".json,application/json" data-testid="rss-import-file" @change="onRssImportFile" />
                <span class="mo-btn">选择文件</span>
              </label>
              <button class="mo-btn primary" :disabled="rssBusy || !rssImportText.trim()" data-testid="rss-import" @click="importRssSources">导入</button>
              <span class="muted">{{ rssMessage }}</span>
            </div>
          </div>
        </div>

        <transition name="mo-fade">
          <div v-if="article" class="mo-sheet-mask" @click.self="article = null">
            <div class="mo-sheet mo-sheet-scroll">
              <div class="mo-sheet-head">
                <strong>{{ article.title || '（无标题）' }}</strong>
                <button class="mo-icon-btn" @click="article = null">✕</button>
              </div>
              <p class="muted">{{ article.date }}<span v-if="article.author"> · {{ article.author }}</span></p>
              <p v-if="rssArticleLoading" class="muted">正在抓取正文…</p>
              <p v-else-if="article.content" class="mo-article-body" data-testid="rss-article-content">{{ article.content }}</p>
              <template v-else>
                <p class="mo-article-body">{{ article.summary || '（无摘要）' }}</p>
                <StatePanel
                  v-if="rssArticleError"
                  kind="error"
                  glyph="!"
                  compact
                  title="正文没抓到"
                  :message="rssArticleError"
                  data-testid="rss-article-error"
                >
                  <button class="mo-btn" data-testid="rss-article-retry" @click="fetchRssArticleContent">重试</button>
                </StatePanel>
              </template>
              <div class="mo-row">
                <button
                  class="mo-btn"
                  :class="{ primary: article.favorite }"
                  data-testid="rss-article-favorite"
                  @click="toggleRssFavorite(article)"
                >
                  {{ article.favorite ? '已收藏' : '收藏' }}
                </button>
                <a v-if="article.link" class="mo-btn" :href="article.link" target="_blank" rel="noreferrer">原文</a>
              </div>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="rssEdit" class="mo-sheet-mask" @click.self="rssEdit = null">
            <div class="mo-sheet mo-sheet-scroll">
              <div class="mo-sheet-head">
                <strong>编辑订阅源</strong>
                <button class="mo-icon-btn" @click="rssEdit = null">✕</button>
              </div>
              <label class="mo-form-row">
                <span>名称</span>
                <input v-model="rssEdit.sourceName" maxlength="80" data-testid="rss-edit-name" />
              </label>
              <label class="mo-form-row">
                <span>分组</span>
                <input v-model="rssEdit.sourceGroup" maxlength="40" placeholder="留空为未分组" data-testid="rss-edit-group" />
              </label>
              <label class="mo-form-row">
                <span>订阅地址</span>
                <input v-model="rssEdit.sourceUrl" inputmode="url" data-testid="rss-edit-url" />
              </label>
              <label class="mo-switch">
                <input v-model="rssEdit.enabled" type="checkbox" data-testid="rss-edit-enabled" />
                <span>启用（停用后不在刷新列表里抓取）</span>
              </label>
              <p v-if="rssEditError" class="muted" data-testid="rss-edit-error">{{ rssEditError }}</p>
              <div class="mo-row">
                <button class="mo-btn primary" data-testid="rss-edit-save" @click="saveRssEdit">保存</button>
                <button class="mo-btn" @click="rssEdit = null">取消</button>
              </div>
            </div>
          </div>
        </transition>
      </section>

      <section v-if="view === 'profile'" class="mo-pane mo-profile" data-testid="profile-pane">
        <header class="mo-page-head">
          <div class="mo-page-title">
            <h2>阅读足迹</h2>
            <p class="mo-page-sub">读了多久、读了哪本，都在这里</p>
          </div>
          <div class="mo-page-actions">
            <button class="mo-btn ghost" :disabled="statsBusy" data-testid="stats-refresh" @click="loadReadingStats">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
              刷新
            </button>
          </div>
        </header>

        <div class="mo-shortcuts" data-testid="profile-shortcuts">
          <button type="button" @click="view = 'sources'"><span>书源</span><b>{{ sources.length }} 个</b></button>
          <button type="button" @click="view = 'storage'"><span>存储</span><b>{{ formatBytes(storageUsage?.total?.bytes ?? 0) }}</b></button>
          <button type="button" @click="view = 'search'"><span>搜索</span><b>找一本书</b></button>
          <button type="button" @click="view = 'rss'"><span>订阅</span><b>{{ rssUnreadCount }} 未读</b></button>
        </div>

        <div class="mo-stat-grid mo-stat-summary" data-testid="stats-summary">
          <article class="mo-stat-tile">
            <span class="mo-stat-label">今日</span>
            <strong class="mo-stat-value" data-testid="stats-today">{{ formatReadingDuration(todayReadingMs) }}</strong>
            <span class="mo-stat-hint">只算今天翻过的页</span>
          </article>
          <article class="mo-stat-tile">
            <span class="mo-stat-label">最近七天</span>
            <strong class="mo-stat-value">{{ shortDuration(last7TotalMs) }}</strong>
            <span class="mo-stat-hint">日均可读 {{ formatReadingDuration(Math.round(last7TotalMs / 7)) }}</span>
          </article>
          <article class="mo-stat-tile">
            <span class="mo-stat-label">累计</span>
            <strong class="mo-stat-value" data-testid="stats-total">{{ shortDuration(stats?.totalMs || 0) }}</strong>
            <span class="mo-stat-hint">近 30 天 {{ formatReadingDuration(stats?.last30Ms || 0) }}</span>
          </article>
        </div>

        <p v-if="statsBusy && !stats" class="muted" role="status">统计加载中…</p>
        <div v-else-if="statsError" class="mo-card mo-stats-error" role="alert">
          <p class="muted">{{ statsError }}</p>
          <button class="mo-btn" data-testid="stats-retry" @click="loadReadingStats">重试</button>
        </div>
        <template v-else-if="stats">
          <section class="mo-card mo-heat-card" data-testid="stats-heat">
            <div class="mo-card-head">
              <h3 class="mo-card-title">读过的日子</h3>
              <span class="muted">连续 {{ statsStreak }} 天</span>
            </div>
            <div class="mo-heat-scroll" ref="heatScrollRef">
              <div class="mo-heat" role="img" :aria-label="`近一年阅读热力，连续 ${statsStreak} 天`">
                <div v-for="(week, weekIndex) in heatWeeks" :key="weekIndex" class="mo-heat-week">
                  <span
                    v-for="(day, dayIndex) in week"
                    :key="dayIndex"
                    class="mo-heat-cell"
                    :class="day ? `l${heatLevel(day.ms)}` : 'blank'"
                    :title="day ? heatTitle(day) : ''"
                  ></span>
                </div>
              </div>
            </div>
            <div class="mo-heat-legend" aria-hidden="true">
              <span>少</span><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>多</span>
            </div>
          </section>
          <div class="mo-profile-grid">
          <div class="mo-card" data-testid="stats-week">
            <div class="mo-card-head">
              <h3 class="mo-card-title">近 7 天</h3>
              <span class="muted">近 30 天 {{ formatReadingDuration(stats.last30Ms) }}</span>
            </div>
            <div
              class="mo-bars"
              role="img"
              :aria-label="`近 7 天阅读 ${formatReadingDuration(last7TotalMs)}`"
            >
              <div v-for="day in stats.last7Days" :key="day.date" class="mo-bar-col">
                <span class="mo-bar-value">{{ compactDuration(day.ms) }}</span>
                <div class="mo-bar-track" :title="`${day.date} ${formatReadingDuration(day.ms)}`">
                  <div class="mo-bar" :style="{ height: statsBarHeight(day.ms) }"></div>
                </div>
                <span class="mo-bar-label">{{ day.label }}</span>
              </div>
            </div>
          </div>

          <div class="mo-card" data-testid="stats-hours">
            <div class="mo-card-head">
              <h3 class="mo-card-title">一天里什么时候读</h3>
              <span class="muted">0–23 点</span>
            </div>
            <p v-if="statsHoursMax <= 0" class="mo-chart-empty">读一会儿，这里会按时段亮起来。</p>
            <div v-else class="mo-hours" role="img" aria-label="按小时统计的阅读时长">
              <div v-for="(ms, hour) in statsHours" :key="hour" class="mo-hour-col">
                <div class="mo-hour-track" :title="`${hour} 点 ${ms > 0 ? formatReadingDuration(ms) : '没读'}`">
                  <div class="mo-hour-bar" :style="{ height: hourBarHeight(ms) }"></div>
                </div>
                <span class="mo-hour-label">{{ hour % 6 === 0 ? hour : '' }}</span>
              </div>
            </div>
          </div>

          <div class="mo-card" data-testid="stats-books">
            <div class="mo-card-head">
              <h3 class="mo-card-title">按书排行</h3>
              <span class="muted">{{ statsBooks.length }} 本</span>
            </div>
            <p v-if="statsBooks.length === 0" class="muted">还没有阅读时长，去书架挑一本吧。</p>
            <ol v-else class="mo-rank">
              <li v-for="book in visibleStatsBooks" :key="book.bookId" class="mo-rank-item">
                <div class="mo-rank-head">
                  <span class="mo-rank-name">
                    {{ book.name }}
                    <span v-if="book.deleted" class="mo-tag soft" data-testid="stats-deleted">已删除</span>
                  </span>
                  <strong>{{ formatReadingDuration(book.readMs) }}</strong>
                </div>
                <div class="mo-rank-meta">
                  <span>{{ book.percent }}% · {{ book.chapterTitle || `第 ${book.chapterIndex + 1} 章` }}</span>
                  <span>最后阅读 {{ formatStatDate(book.lastReadAt) }}</span>
                </div>
              </li>
            </ol>
            <button
              v-if="statsBooks.length > PROFILE_RANK_LIMIT"
              class="mo-btn mo-rank-more"
              data-testid="stats-more"
              :aria-label="statsExpanded ? '收起其余书目' : `展开其余 ${statsBooks.length - PROFILE_RANK_LIMIT} 本`"
              @click="statsExpanded = !statsExpanded"
            >{{ statsExpanded ? '收起' : '展开' }}</button>
          </div>

          <div class="mo-card mo-wide" data-testid="stats-sessions">
            <div class="mo-card-head">
              <h3 class="mo-card-title">最近的阅读</h3>
              <span class="muted">按开始时间倒序</span>
            </div>
            <p v-if="statsSessions.length === 0" class="muted">还没有阅读记录，翻开一本书就有了。</p>
            <ul v-else class="mo-sessions">
              <li v-for="(session, index) in statsSessions" :key="`${session.bookId}-${session.start}-${index}`" class="mo-session">
                <span class="mo-session-dot" aria-hidden="true"></span>
                <div class="mo-session-main">
                  <div class="mo-session-head">
                    <strong>{{ session.bookName || '未知书目' }}</strong>
                    <span class="muted">{{ formatReadingDuration(session.ms) }}</span>
                  </div>
                  <span class="mo-session-meta">{{ sessionRange(session) }}<template v-if="session.chapterTitle"> · {{ session.chapterTitle }}</template></span>
                </div>
              </li>
            </ul>
          </div>
          </div>
        </template>

        <div class="mo-card" data-testid="notes-library">
          <div class="mo-card-head">
            <h3 class="mo-card-title">笔记与划线</h3>
            <span class="muted">{{ allNotes.length }} 条</span>
            <button class="mo-btn ghost tiny" :disabled="allNotesBusy" @click="loadAllNotes">
              {{ allNotesBusy ? '加载中…' : '刷新' }}
            </button>
          </div>
          <p v-if="allNotesError" class="muted" role="alert">{{ allNotesError }}</p>
          <p v-else-if="!allNotesBusy && allNotes.length === 0" class="muted">
            还没有笔记。阅读时长按选中文字，就能划线或写笔记。
          </p>
          <ul v-else class="mo-notes-library">
            <li v-for="note in allNotes" :key="note.id" class="mo-note-row">
              <div class="mo-note-main">
                <span class="mo-note-tag">{{ note.type === 'underline' ? '划线' : '笔记' }}</span>
                <p class="mo-note-quote">{{ note.quote || note.content || '（空）' }}</p>
                <p v-if="note.type === 'note' && note.content" class="mo-note-body">{{ note.content }}</p>
                <span class="mo-note-meta">{{ note.bookName || '未知书目' }} · {{ note.chapterTitle || `第 ${Number(note.chapterIndex) + 1} 章` }} · {{ formatStatDate(note.updatedAt || note.createdAt) }}</span>
              </div>
              <div class="mo-note-actions">
                <button class="mo-btn tiny" data-testid="note-jump" @click="jumpAllNote(note)">原文</button>
                <button class="mo-btn tiny" data-testid="note-edit" @click="openNoteEditor(note)">编辑</button>
                <button class="mo-icon-btn" title="删除" data-testid="note-remove" @click="removeNote(note)">✕</button>
              </div>
            </li>
          </ul>
        </div>

        <details class="mo-fold mo-profile-fold" data-testid="backup-card">
          <summary class="mo-fold-summary">
            <span class="mo-fold-title">备份</span>
            <span class="muted mo-fold-hint">整包导出 · 一次性下载</span>
            <svg class="mo-i mo-fold-chevron" aria-hidden="true"><use href="#mo-i-down" /></svg>
          </summary>
          <p class="muted" data-testid="backup-note">
            打包书目、进度、书签、笔记、书源、订阅历史与收藏、分组、设置（含朗读与 TXT 目录规则）、主题、替换规则、字典规则、封面和自定义字体。
          </p>
          <p v-if="!customFonts.length" class="muted" data-testid="backup-no-font">本机没有自定义字体，这次备份不会包含字体文件。</p>
          <p class="muted">备份生成后提供一次性下载链接，10 分钟内有效，只能下载一次。</p>
          <div class="mo-row">
            <input
              v-model="backupPassword"
              class="mo-input"
              type="password"
              autocomplete="new-password"
              placeholder="加密密码（留空不加密）"
              data-testid="backup-password"
            />
            <span class="muted">书源含登录 Cookie 时必须设密码</span>
          </div>
          <div class="mo-row">
            <button class="mo-btn primary" :disabled="backupBusy || isBackupRunning(backupJob)" data-testid="backup-start-full" @click="startBackup(false)">
              {{ backupBusy ? '处理中…' : '完整备份' }}
            </button>
            <button class="mo-btn" :disabled="backupBusy || isBackupRunning(backupJob)" data-testid="backup-start-light" @click="startBackup(true)">
              轻量备份
            </button>
            <span class="muted">轻量备份只含书目与阅读进度</span>
          </div>

          <p v-if="backupMessage" class="muted" data-testid="backup-message" role="status">{{ backupMessage }}</p>

          <div class="mo-row">
            <input
              ref="backupImportInput"
              type="file"
              accept=".zip,.json,application/zip,application/json"
              style="display: none"
              data-testid="backup-import-input"
              @change="chooseBackupImport"
            />
            <button
              class="mo-btn"
              :disabled="backupImportBusy || isBackupImportRunning(backupImportJob)"
              data-testid="backup-import-start"
              @click="startBackupImport"
            >导入备份</button>
            <span class="muted">支持墨读备份、阅读备份与旧书架 JSON</span>
          </div>
          <div class="mo-row">
            <input
              v-model="backupImportPassword"
              class="mo-input"
              type="password"
              autocomplete="off"
              placeholder="加密备份密码（未加密留空）"
              data-testid="backup-import-password"
            />
          </div>

          <p v-if="backupImportMessage" class="muted" data-testid="backup-import-message" role="status">{{ backupImportMessage }}</p>

          <div v-if="backupImportJob" class="mo-backup-progress" data-testid="backup-import-progress">
            <div class="mo-row">
              <span class="mo-tag" :class="{ soft: !isBackupImportRunning(backupImportJob) }">{{ backupImportStatusText(backupImportJob) }}</span>
              <span v-if="backupImportStageText(backupImportJob)" class="muted">{{ backupImportStageText(backupImportJob) }}</span>
              <span class="muted">{{ backupImportPercent(backupImportJob) }}%</span>
            </div>
            <span class="mo-download-bar">
              <span :style="{ width: `${backupImportPercent(backupImportJob)}%` }" />
            </span>
            <div v-if="backupImportJob.status === 'failed'" class="mo-row" data-testid="backup-import-error" role="alert">
              <span class="muted">{{ backupImportJob.error || '导入失败' }}</span>
              <button class="mo-btn" :disabled="backupImportBusy" data-testid="backup-import-retry" @click="retryBackupImport">重试</button>
            </div>
            <div v-else-if="isBackupImportRunning(backupImportJob)" class="mo-row">
              <button class="mo-btn danger" :disabled="backupImportBusy && !backupImportUploading" data-testid="backup-import-cancel" @click="cancelBackupImport">取消</button>
            </div>
          </div>

          <template v-if="backupJob">
            <div class="mo-backup-progress" data-testid="backup-progress">
              <div class="mo-row">
                <span class="mo-tag" :class="{ soft: !isBackupRunning(backupJob) }">{{ backupStatusText(backupJob) }}</span>
                <span class="muted">{{ backupJob.light ? '轻量备份' : '完整备份' }}</span>
                <span v-if="backupStageText(backupJob)" class="muted" data-testid="backup-stage">{{ backupStageText(backupJob) }}</span>
                <span class="muted">{{ backupPercent(backupJob) }}%</span>
              </div>
              <span class="mo-download-bar">
                <span :style="{ width: `${backupPercent(backupJob)}%` }" />
              </span>
              <p v-if="backupCoverNote(backupJob)" class="muted" data-testid="backup-skipped-covers">{{ backupCoverNote(backupJob) }}</p>
            </div>

            <div v-if="backupJob.status === 'failed'" class="mo-row" data-testid="backup-error" role="alert">
              <span class="muted">{{ backupJob.error || '备份失败，请重试' }}</span>
              <button class="mo-btn" :disabled="backupBusy" data-testid="backup-retry" @click="startBackup(backupJob.light)">重试</button>
            </div>
            <div v-else-if="backupJob.status === 'cancelled'" class="mo-row">
              <button class="mo-btn" :disabled="backupBusy" data-testid="backup-retry" @click="startBackup(backupJob.light)">重试</button>
            </div>
            <div v-else-if="isBackupRunning(backupJob)" class="mo-row">
              <button class="mo-btn danger" :disabled="backupBusy" data-testid="backup-cancel" @click="cancelBackup">取消</button>
            </div>
            <div v-else-if="backupJob.status === 'done'" class="mo-row">
              <button
                v-if="backupDownload"
                class="mo-btn primary"
                :disabled="backupBusy"
                data-testid="backup-download"
                @click="downloadBackup"
              >下载备份</button>
              <button v-else class="mo-btn" :disabled="backupBusy" data-testid="backup-download-retry" @click="regenerateBackupLink">
                重新生成下载链接
              </button>
              <span class="muted">{{ backupJob.fileName }}</span>
            </div>
          </template>
        </details>

        <div v-if="backupImportJob && backupImportJob.status === 'paused' && backupImportJob.preview" class="mo-sheet-mask" data-testid="backup-import-mask" @click.self="cancelBackupImport">
          <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="导入备份预览" data-testid="backup-import-preview">
            <div class="mo-sheet-head">
              <strong>导入预览</strong>
              <button class="mo-icon-btn" title="取消" :disabled="backupImportBusy" data-testid="backup-import-close" @click="cancelBackupImport">✕</button>
            </div>
            <p class="muted">先核对账目，点「开始导入」才会写进本机；取消不会改动任何数据。</p>
            <p v-if="backupImportJob.fileName" class="muted">{{ backupImportJob.fileName }}</p>
            <ul class="mo-import-list">
              <li v-for="row in backupImportRows(backupImportJob)" :key="row.key">
                <strong>{{ row.label }}</strong>
                <span class="muted">新增 {{ row.added }} · 更新 {{ row.updated }} · 跳过 {{ row.skipped }}</span>
              </li>
              <li v-if="backupImportJob.preview.themes?.total">
                <strong>自定义主题</strong>
                <span class="muted">新增 {{ backupImportJob.preview.themes.added }} · 同名跳过 {{ backupImportJob.preview.themes.skipped }}</span>
              </li>
              <li v-if="backupImportJob.preview.covers">
                <strong>封面</strong>
                <span class="muted">{{ backupImportJob.preview.covers }} 张</span>
              </li>
              <li v-if="backupImportJob.preview.fonts">
                <strong>自定义字体</strong>
                <span class="muted">{{ backupImportJob.preview.fonts }} 个</span>
              </li>
              <li>
                <strong>补齐设置</strong>
                <span class="muted">{{ backupImportSettingLabels(backupImportJob).length ? backupImportSettingLabels(backupImportJob).join('、') : '没有缺项' }}</span>
              </li>
            </ul>
            <p v-if="backupImportJob.preview.notIncluded?.length" class="muted" data-testid="backup-not-included">
              未包含：{{ backupImportJob.preview.notIncluded.join('、') }}
            </p>
            <p v-for="warning in backupImportJob.preview.warnings || []" :key="warning" class="muted">· {{ warning }}</p>
            <div class="mo-row">
              <button class="mo-btn" :disabled="backupImportBusy" data-testid="backup-import-dismiss" @click="cancelBackupImport">取消</button>
              <button class="mo-btn primary" :disabled="backupImportBusy" data-testid="backup-import-confirm" @click="confirmBackupImport">
                {{ backupImportBusy ? '导入中…' : '开始导入' }}
              </button>
            </div>
          </div>
        </div>

        <details class="mo-fold mo-profile-fold" data-testid="webdav-card">
          <summary class="mo-fold-summary">
            <span class="mo-fold-title">WebDAV</span>
            <span class="muted mo-fold-hint">{{ webdavConfig?.url ? "已配置" : "未配置" }}</span>
            <svg class="mo-i mo-fold-chevron" aria-hidden="true"><use href="#mo-i-down" /></svg>
          </summary>
          <p class="muted">地址填网盘上的目录，例如 Nextcloud 的 /remote.php/dav/files/账号/墨读/；只支持 http 和 https。</p>
          <div class="mo-webdav-form">
            <label class="mo-webdav-field">
              <span>地址</span>
              <input
                v-model="webdavDraft.url"
                class="mo-input"
                type="url"
                inputmode="url"
                autocomplete="off"
                spellcheck="false"
                placeholder="https://网盘地址/目录/"
                data-testid="webdav-url"
                @input="markWebdavTouched"
              />
            </label>
            <label class="mo-webdav-field">
              <span>账号</span>
              <input
                v-model="webdavDraft.username"
                class="mo-input"
                type="text"
                autocomplete="username"
                spellcheck="false"
                placeholder="网盘账号"
                data-testid="webdav-username"
                @input="markWebdavTouched"
              />
            </label>
            <label class="mo-webdav-field">
              <span>密码</span>
              <input
                v-model="webdavDraft.password"
                class="mo-input"
                type="password"
                autocomplete="new-password"
                :placeholder="webdavConfig?.hasPassword ? '已设置，留空不改' : '网盘密码'"
                data-testid="webdav-password"
                @input="markWebdavTouched"
              />
            </label>
          </div>
          <label class="mo-webdav-allow">
            <input
              v-model="webdavDraft.allowPrivate"
              type="checkbox"
              data-testid="webdav-allow-private"
              @change="markWebdavTouched"
            />
            <span>允许私网</span>
          </label>
          <p class="muted">只有自己的 NAS、内网网盘才需要打开；打开后允许访问本机和内网地址，公网地址不用开。</p>
          <div class="mo-row">
            <button class="mo-btn primary" :disabled="webdavSaving" data-testid="webdav-save" @click="saveWebdav">
              {{ webdavSaving ? "保存中…" : "保存" }}
            </button>
            <button
              class="mo-btn"
              :disabled="webdavBusy || !webdavDraft.url"
              data-testid="webdav-test"
              @click="testWebdav"
            >{{ webdavBusy ? "测试中…" : "测试连通" }}</button>
            <button
              v-if="!webdavClearOpen"
              class="mo-btn danger"
              :disabled="webdavSaving"
              data-testid="webdav-clear-open"
              @click="webdavClearOpen = true"
            >清空配置</button>
          </div>
          <div v-if="webdavClearOpen" class="mo-row">
            <span class="muted">清空会删掉地址、账号、密码和私网开关。</span>
            <button class="mo-btn danger" :disabled="webdavSaving" data-testid="webdav-clear-confirm" @click="clearWebdav">
              确认清空
            </button>
            <button class="mo-btn" @click="webdavClearOpen = false">取消</button>
          </div>
          <p
            v-if="webdavTest"
            class="mo-webdav-result"
            :role="webdavTest.ok ? 'status' : 'alert'"
            data-testid="webdav-test-result"
          >
            <span class="mo-tag" :class="{ soft: !webdavTest.ok }">{{ webdavTest.ok ? "可用" : "不可用" }}</span>
            <span>{{ webdavTestText(webdavTest) }}</span>
          </p>
          <p v-if="webdavError" class="muted" role="alert" data-testid="webdav-error">{{ webdavError }}</p>
          <p v-if="webdavMessage" class="muted" role="status" data-testid="webdav-message">{{ webdavMessage }}</p>

          <div class="mo-webdav-transfer" data-testid="webdav-transfer">
            <h4 class="mo-webdav-subtitle">备份上传与取回</h4>
            <p class="muted">上传会把当前整包备份写到上面目录的同名文件；取回先校验和预览，确认后才写进本机。</p>
            <div class="mo-row">
              <button
                class="mo-btn primary"
                :disabled="webdavTransferBusy || isWebdavTransferRunning(webdavTransferJob) || latestBackup?.status !== 'done'"
                data-testid="webdav-upload"
                aria-label="上传当前备份到 WebDAV"
                @click="startWebdavUpload"
              >上传备份</button>
              <span class="muted" data-testid="webdav-upload-note">
                {{ latestBackup?.status === 'done' && latestBackup?.fileName ? `当前备份：${latestBackup.fileName}` : "先在上方做一次备份，再上传" }}
              </span>
            </div>
            <div class="mo-webdav-file">
              <label class="mo-webdav-field">
                <span>远端文件名</span>
                <input
                  v-model="webdavDownloadName"
                  class="mo-input"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="默认用当前备份的文件名"
                  data-testid="webdav-download-name"
                />
              </label>
              <button
                class="mo-btn"
                :disabled="webdavTransferBusy || isWebdavTransferRunning(webdavTransferJob)"
                data-testid="webdav-download"
                aria-label="从 WebDAV 取回备份"
                @click="startWebdavDownload"
              >取回备份</button>
            </div>
            <label class="mo-webdav-field">
              <span>加密密码</span>
              <input
                v-model="webdavImportPassword"
                class="mo-input"
                type="password"
                autocomplete="off"
                placeholder="加密备份填写，未加密留空"
                data-testid="webdav-download-password"
              />
            </label>
            <p class="muted">只读这个文件名对应的备份，不会列出或改动网盘上的其他文件。</p>

            <div v-if="webdavTransferJob" class="mo-backup-progress" data-testid="webdav-transfer-progress">
              <div class="mo-row">
                <span class="mo-tag" :class="{ soft: !isWebdavTransferRunning(webdavTransferJob) }">{{ webdavTransferStatusText(webdavTransferJob) }}</span>
                <span class="muted">{{ webdavTransferJob.direction === "upload" ? "上传到 WebDAV" : "从 WebDAV 取回" }}</span>
                <span v-if="webdavTransferJob.stageText" class="muted">{{ webdavTransferJob.stageText }}</span>
                <span v-if="webdavTransferBytesText(webdavTransferJob)" class="muted">{{ webdavTransferBytesText(webdavTransferJob) }}</span>
                <span v-if="webdavTransferJob.total" class="muted">{{ webdavTransferPercent(webdavTransferJob) }}%</span>
              </div>
              <span v-if="webdavTransferJob.total" class="mo-download-bar">
                <span :style="{ width: `${webdavTransferPercent(webdavTransferJob)}%` }" />
              </span>
              <div v-if="isWebdavTransferRunning(webdavTransferJob)" class="mo-row">
                <button class="mo-btn danger" :disabled="webdavTransferBusy" data-testid="webdav-transfer-cancel" @click="cancelWebdavTransfer">取消</button>
                <span class="muted">取消后临时文件会清掉，远端原有备份不受影响</span>
              </div>
              <div v-else-if="webdavTransferJob.status === 'paused'" class="mo-row" data-testid="webdav-transfer-confirm-row">
                <span class="muted">远端已有 {{ webdavTransferJob.fileName }}，覆盖会替换旧备份。</span>
                <button
                  class="mo-btn primary"
                  :disabled="webdavTransferBusy"
                  data-testid="webdav-transfer-confirm"
                  aria-label="确认覆盖远端同名备份"
                  @click="confirmWebdavOverwrite"
                >确认覆盖</button>
                <button class="mo-btn" :disabled="webdavTransferBusy" data-testid="webdav-transfer-dismiss" @click="cancelWebdavTransfer">取消</button>
              </div>
              <div v-else-if="webdavTransferJob.status === 'failed'" class="mo-row" data-testid="webdav-transfer-error" role="alert">
                <span class="muted">{{ webdavTransferJob.error || "上传下载失败，请重试" }}</span>
                <button class="mo-btn" :disabled="webdavTransferBusy" data-testid="webdav-transfer-retry" @click="retryWebdavTransfer">重试</button>
              </div>
              <div v-else-if="webdavTransferJob.status === 'cancelled'" class="mo-row">
                <button class="mo-btn" :disabled="webdavTransferBusy" data-testid="webdav-transfer-retry" @click="retryWebdavTransfer">重试</button>
              </div>
            </div>
            <p v-if="webdavTransferMessage" class="muted" role="status" data-testid="webdav-transfer-message">{{ webdavTransferMessage }}</p>
          </div>
        </details>
        <div class="mo-card" data-testid="profile-entries">
          <div class="mo-card-head">
            <h3 class="mo-card-title">设置</h3>
            <span class="muted">存储 · 主题 · 关于</span>
          </div>
          <p class="muted" data-testid="profile-storage-summary">{{ storageProfileSummary }}</p>
          <p v-if="storageQuotaWarning" class="muted" data-testid="profile-storage-warning">{{ storageQuotaWarning }}</p>
          <div class="mo-row">
            <button class="mo-btn" data-testid="profile-storage" @click="view = 'storage'">存储</button>
            <button class="mo-btn" data-testid="profile-auto-task" @click="autoTaskNotice = ''">自动任务</button>
            <button class="mo-btn" data-testid="profile-about-button" @click="openAbout">关于与日志</button>
            <button
              v-for="themeName in BUILTIN_THEME_NAMES"
              :key="themeName"
              class="mo-btn"
              :class="{ primary: settings.theme === themeName }"
              :aria-pressed="settings.theme === themeName"
              :data-testid="`profile-theme-${themeName}`"
              @click="selectTheme(themeName)"
            >{{ BUILTIN_THEMES[themeName].name }}</button>
          </div>
          <p class="muted mo-about" data-testid="profile-about">墨读 v{{ version }} · GPL-3.0</p>
        </div>
        <div class="mo-card" data-testid="auto-task-card">
          <div class="mo-card-head">
            <h3 class="mo-card-title">自动任务</h3>
            <span class="muted">页面打开时在前台检查，不常驻后台</span>
          </div>
          <div class="mo-row">
            <label class="mo-switch"><input v-model="autoTask.enabled" type="checkbox" data-testid="auto-task-enabled" @change="saveAutoTaskConfig" />启用</label>
            <select v-model.number="autoTask.intervalMinutes" class="mo-select" data-testid="auto-task-interval" aria-label="检查间隔" @change="saveAutoTaskConfig">
              <option :value="15">每 15 分钟</option>
              <option :value="30">每 30 分钟</option>
              <option :value="60">每 1 小时</option>
              <option :value="180">每 3 小时</option>
              <option :value="360">每 6 小时</option>
              <option :value="720">每 12 小时</option>
              <option :value="1440">每天</option>
            </select>
            <select v-model="autoTask.target" class="mo-select" data-testid="auto-task-target" aria-label="任务目标" @change="saveAutoTaskConfig">
              <option value="shelf">更新书架目录</option>
              <option value="sources">刷新订阅源</option>
            </select>
            <button class="mo-btn" :disabled="autoTaskBusy" data-testid="auto-task-run" @click="runAutoTaskNow">{{ autoTaskBusy ? '执行中…' : '立即执行' }}</button>
          </div>
          <p v-if="autoTaskNotice" class="muted" data-testid="auto-task-notice">{{ autoTaskNotice }}</p>
          <p v-else-if="autoTask.lastMessage" class="muted" data-testid="auto-task-last">上次 {{ autoTask.lastAt }}：{{ autoTask.lastMessage }}</p>
        </div>
        <div class="mo-card mo-quiet-card" data-testid="stats-clear">
          <div class="mo-card-head">
            <h3 class="mo-card-title">清空统计</h3>
            <span class="muted">只清空阅读时长，进度和书签都保留</span>
          </div>
          <div v-if="statsClearOpen" class="mo-row">
            <span class="muted">确认后会清空全部阅读时长记录。</span>
            <button class="mo-btn danger" :disabled="statsClearBusy" data-testid="stats-clear-confirm" @click="clearReadingStats">
              {{ statsClearBusy ? '清空中…' : '确认清空' }}
            </button>
            <button class="mo-btn" :disabled="statsClearBusy" @click="statsClearOpen = false">取消</button>
          </div>
          <button v-else class="mo-btn ghost danger" data-testid="stats-clear-open" @click="statsClearOpen = true">清空统计</button>
        </div>

      </section>

      <section v-if="view === 'storage'" class="mo-pane" data-testid="storage-pane">
        <header class="mo-page-head">
          <div class="mo-page-title">
            <h2>空间去哪了</h2>
            <p class="mo-page-sub">文字缓存 · 媒体缓存 · 导出文件</p>
          </div>
          <div class="mo-page-actions">
            <button class="mo-btn ghost" :disabled="storageBusy" data-testid="storage-refresh" @click="loadStorageUsage">
              <svg class="mo-i" aria-hidden="true"><use href="#mo-i-refresh" /></svg>
              刷新
            </button>
          </div>
        </header>
        <p v-if="storageBusy && !storageUsage" class="muted">统计中…</p>
        <p v-if="storageMessage" class="muted" data-testid="storage-message">{{ storageMessage }}</p>
        <p v-if="storageQuotaWarning" class="muted" data-testid="quota-warning">{{ storageQuotaWarning }}</p>

        <div class="mo-card mo-storage-card" data-testid="storage-overview">
          <div class="mo-card-head">
            <h3 class="mo-card-title">占用总览</h3>
            <span class="muted">{{ formatBytes(storageUsage?.total?.bytes || 0) }} · {{ storageUsage?.total?.files || 0 }} 个文件</span>
          </div>
          <div class="mo-storage-grid">
            <div class="mo-storage-item">
              <span class="mo-storage-label">文字缓存</span>
              <strong class="mo-storage-value">{{ formatBytes(storageUsage?.text?.bytes || 0) }}</strong>
              <span class="mo-storage-bar" aria-hidden="true"><span :style="{ width: `${storagePercent(storageUsage?.text?.bytes)}%` }" /></span>
              <span class="muted">{{ storageUsage?.text?.files || 0 }} 个文件</span>
            </div>
            <div class="mo-storage-item">
              <span class="mo-storage-label">媒体缓存</span>
              <strong class="mo-storage-value">{{ formatBytes(storageUsage?.media?.bytes || 0) }}</strong>
              <span class="mo-storage-bar" aria-hidden="true"><span :style="{ width: `${storagePercent(storageUsage?.media?.bytes)}%` }" /></span>
              <span class="muted">{{ storageUsage?.media?.entries || 0 }} 章 · {{ storageUsage?.media?.books || 0 }} 本</span>
            </div>
            <div class="mo-storage-item">
              <span class="mo-storage-label">导出文件</span>
              <strong class="mo-storage-value">{{ formatBytes(storageUsage?.exports?.bytes || 0) }}</strong>
              <span class="mo-storage-bar" aria-hidden="true"><span :style="{ width: `${storagePercent(storageUsage?.exports?.bytes)}%` }" /></span>
              <span class="muted">{{ storageUsage?.exports?.files || 0 }} 个文件</span>
            </div>
          </div>
          <!-- 0 B 不是异常（#224）：说明在线阅读不占本地空间，避免误以为书或缓存丢了。 -->
          <p
            v-if="!storageBusy && storageUsage && Number(storageUsage?.total?.bytes || 0) === 0"
            class="muted mo-storage-empty-note"
            data-testid="storage-empty-note"
          >
            0 B 是正常的：书是按需在线加载的，阅读本身不写缓存、不占本地空间。只有下载章节音频/图片或导出文件时才会占用空间，届时会显示在这里。
          </p>
        </div>

        <div class="mo-card" data-testid="storage-exports">
          <div class="mo-card-head">
            <h3 class="mo-card-title">导出文件</h3>
            <span class="muted">{{ exportFiles.length }} 个 · {{ formatBytes(exportFilesTotal) }}</span>
          </div>
          <p v-if="exportFiles.length === 0" class="muted">还没有导出文件。导出完成后会出现在这里。</p>
          <div
            v-for="file in exportFiles"
            :key="file.name"
            class="mo-storage-book"
            :data-testid="`export-file-${file.name}`"
          >
            <span class="mo-storage-name">{{ file.displayName }}</span>
            <span class="muted">{{ formatBytes(file.size) }} · {{ formatExportTime(file.mtimeMs) }}</span>
            <template v-if="exportDeleteTarget === file.name">
              <span class="muted">删后不能恢复</span>
              <button
                class="mo-btn danger"
                :disabled="exportDeleting === file.name"
                :data-testid="`export-file-confirm-${file.name}`"
                @click="deleteExportFile(file.name)"
              >
                {{ exportDeleting === file.name ? '删除中…' : '确认删除' }}
              </button>
              <button
                class="mo-btn"
                :disabled="exportDeleting === file.name"
                :data-testid="`export-file-cancel-${file.name}`"
                @click="exportDeleteTarget = ''"
              >
                取消
              </button>
            </template>
            <button
              v-else
              class="mo-btn"
              :disabled="!file.deletable"
              :title="file.reason || '删除这个文件'"
              :data-testid="`export-file-delete-${file.name}`"
              @click="exportDeleteTarget = file.name"
            >
              删除
            </button>
            <span v-if="!file.deletable" class="muted">{{ file.reason }}</span>
          </div>
        </div>

        <div class="mo-card" data-testid="storage-quota">
          <div class="mo-card-head">
            <h3 class="mo-card-title">媒体配额</h3>
            <span class="mo-tag" data-testid="quota-source">{{ quotaSourceText }}</span>
          </div>
          <p class="muted">当前生效 {{ formatBytes(storageUsage?.quota?.bytes || 0) }}，超过后按最久未读整本清理。</p>
          <div class="mo-row">
            <input v-model.number="quotaDraft" type="number" min="0" step="1" data-testid="quota-input" aria-label="媒体配额（GB）" />
            <span class="muted">GB</span>
            <button class="mo-btn primary" :disabled="quotaSaving" data-testid="quota-save" @click="saveMediaQuota">
              {{ quotaSaving ? '保存中…' : '保存' }}
            </button>
            <span class="muted">填 0 用默认或环境变量</span>
          </div>
        </div>

        <div class="mo-card" data-testid="storage-books">
          <div class="mo-card-head">
            <h3 class="mo-card-title">按书清理</h3>
            <span class="muted">{{ storageBooks.length }} 本有缓存</span>
          </div>
          <p v-if="storageBooks.length === 0" class="muted">还没有缓存内容。</p>
          <div
            v-for="book in storageBooks"
            :key="book.bookId"
            class="mo-storage-book"
            :data-testid="`storage-book-${book.bookId}`"
          >
            <span class="mo-storage-name">
              {{ book.name }}
              <span v-if="book.pinned" class="mo-tag soft">置顶</span>
            </span>
            <span class="muted">文字 {{ formatBytes(book.textBytes) }} · {{ book.textCount }} 章</span>
            <span class="muted">媒体 {{ formatBytes(book.mediaBytes) }} · {{ book.mediaCount }} 章</span>
            <template v-if="storageClearBook === book.bookId">
              <button
                class="mo-btn danger"
                :disabled="storageClearing === book.bookId"
                :data-testid="`clear-book-confirm-${book.bookId}`"
                @click="clearStorageForBook(book.bookId)"
              >
                {{ storageClearing === book.bookId ? '清理中…' : '确认清理' }}
              </button>
              <button class="mo-btn" :disabled="storageClearing === book.bookId" @click="storageClearBook = ''">取消</button>
            </template>
            <button
              v-else
              class="mo-btn"
              :data-testid="`clear-book-${book.bookId}`"
              @click="storageClearBook = book.bookId"
            >
              清理
            </button>
          </div>
        </div>

        <div class="mo-card" data-testid="storage-clear-all">
          <div class="mo-card-head">
            <h3 class="mo-card-title">全部缓存</h3>
            <span class="muted">文字与媒体一起清空，书架不受影响</span>
          </div>
          <div v-if="storageClearAllCachesOpen" class="mo-row">
            <span class="muted">会删掉全部文字与媒体缓存，包括没有索引的旧文件，确认吗？</span>
            <button
              class="mo-btn danger"
              :disabled="storageClearAllCachesBusy"
              data-testid="clear-all-caches-confirm"
              @click="clearAllCachesStorage"
            >
              {{ storageClearAllCachesBusy ? '清理中…' : '确认清空' }}
            </button>
            <button class="mo-btn" :disabled="storageClearAllCachesBusy" @click="storageClearAllCachesOpen = false">取消</button>
          </div>
          <button v-else class="mo-btn danger" data-testid="clear-all-caches" @click="storageClearAllCachesOpen = true">清空全部</button>
        </div>

        <div class="mo-card" data-testid="storage-clear-media">
          <div class="mo-card-head">
            <h3 class="mo-card-title">清空媒体</h3>
            <span class="muted">文字缓存与书架不受影响</span>
          </div>
          <div v-if="storageClearAllOpen" class="mo-row">
            <span class="muted">会删掉全部媒体文件与索引，确认吗？</span>
            <button
              class="mo-btn danger"
              :disabled="storageClearAllBusy"
              data-testid="clear-all-media-confirm"
              @click="clearAllMediaStorage"
            >
              {{ storageClearAllBusy ? '清理中…' : '确认清空' }}
            </button>
            <button class="mo-btn" :disabled="storageClearAllBusy" @click="storageClearAllOpen = false">取消</button>
          </div>
          <button v-else class="mo-btn danger" data-testid="clear-all-media" @click="storageClearAllOpen = true">清空媒体</button>
        </div>
      </section>
      <section
        v-if="view === 'reader'"
        class="mo-reader"
        :class="{ 'is-desktop-rail': showDesktopRail }"
        :style="{
          '--reader-accent': readerAccent || undefined,
          '--mo-rail-bg': readerThemeColors.bg,
          '--mo-rail-text': readerThemeColors.text,
          '--mo-rail-line': readerThemeColors.line,
        }"
      >
        <div v-if="readerBgStyle" class="mo-reader-bg" data-testid="reader-bg" :style="readerBgStyle" />
        <p
          v-if="readerMediaNotice"
          class="mo-media-notice"
          data-testid="media-fallback-notice"
          role="status"
        >
          <span>{{ readerMediaNotice }}</span>
          <button
            v-if="readerMediaRetryAvailable"
            class="mo-media-retry"
            data-testid="media-retry-current"
            :disabled="readerMediaRetryBusy"
            @click="retryReaderMedia"
          >
            {{ readerMediaRetryBusy ? '重下中…' : '重下本章' }}
          </button>
        </p>
        <p v-if="readerContrastNotice" class="mo-reader-contrast" data-testid="reader-contrast-notice" role="status">{{ readerContrastNotice }}</p>
        <div class="mo-reader-canvas" data-testid="reader-content" :style="readerBrightnessStyle">
          <CanvasReader
            v-if="readerKind === 'text' && content"
            ref="readerRef"
            :text="renderContent"
            :title="readerDisplayTitle"
            :chapters="scrollChapters"
            :current-chapter="chapterIndex"
            :append-state="scrollAppendKind"
            :can-append="scrollCanAppend"
            :can-prepend="scrollCanPrepend"
            :prepend-state="scrollPrependKind"
            :request-screens="scrollRequestScreens"
            :window-notice="scrollWindowNotice"
            :book-name="currentBook?.name || ''"
            :font-size="effectiveSettings.fontSize"
            :font-family="readerFontFamily"
            :line-height="effectiveSettings.lineSpacing"
            :paragraph-spacing="effectiveSettings.paragraphSpacing"
            :letter-spacing="effectiveSettings.letterSpacing"
            :bold="effectiveSettings.bold"
            :title-mode="effectiveSettings.titleMode"
            :title-size="effectiveSettings.titleSize"
            :align="effectiveSettings.align"
            :compress-punctuation="effectiveSettings.compressPunctuation"
            :kinsoku="effectiveSettings.kinsoku"
            :dual-column="effectiveSettings.dualColumn"
            :ink-mode="effectiveSettings.inkMode"
            :indent="effectiveSettings.indent"
            :padding="effectiveSettings.padding"
            :initial-page="initialPage"
            :highlight="readerHighlight"
            :underlines="underlineQuotes"
            :theme="readerTheme"
            :theme-colors="readerThemeColors"
            :animation="effectiveSettings.pageAnimation"
            :keys-enabled="!settingsOpen && !tocOpen && !bookmarksOpen && !notesOpen && !readerSearchOpen && !dictPanelOpen && !underlineOpen"
            :title-font-family="activeTitleFontFamily"
            :header-slots="effectiveSettings.headerSlots"
            :footer-slots="effectiveSettings.footerSlots"
            :underline-style="effectiveSettings.underlineStyle"
            :underline-width="effectiveSettings.underlineWidth"
            :underline-offset="effectiveSettings.underlineOffset"
            :accent="readerAccent"
            :show-pinyin="effectiveSettings.showPinyin"
            :pinyin-map="pinyinMap"
            :text-shadow="effectiveSettings.textShadow"
            :progress-mode="effectiveSettings.progressMode"
            :translucent-bg="!!readerBgStyle"
            :header-mode="effectiveSettings.headerMode"
            :footer-mode="effectiveSettings.footerMode"
            :show-header-line="effectiveSettings.showHeaderLine"
            :show-footer-line="effectiveSettings.showFooterLine"
            :tap-zones="readerTapZones"
            :book-percent="bookPercent"
            :chapter-percent="chapterPercent"
            :battery-percent="batteryPercent"
            :initial-anchor="readingAnchor"
            :annotations="readerAnnotations"
            @anchor="onReaderAnchor"
            @tap-action="onTapAction"
            @select="onReaderSelect"
            @selection="onReaderSelection"
            @append-request="requestScrollAppend"
            @append-retry="retryScrollAppend"
            @prepend-request="requestScrollPrepend"
            @prepend-retry="retryScrollPrepend"
            @scroll-activity="onReaderScrollActivity"
          />
          <div
            v-if="markBar && !markNote"
            class="mo-mark-bar"
            :style="markBarStyle"
            data-testid="mark-bar"
            role="toolbar"
            aria-label="选中文字操作"
            @mousedown.prevent
          >
            <button class="mo-mark-btn" data-testid="mark-underline" @click="saveSelectionMark('underline')">划线</button>
            <button class="mo-mark-btn" data-testid="mark-note" @click="openMarkNote">笔记</button>
            <button class="mo-mark-btn" data-testid="mark-copy" @click="copyMarked">复制</button>
            <button class="mo-mark-btn" data-testid="mark-lookup" @click="lookupMarked">查词</button>
            <button class="mo-mark-close" aria-label="取消选择" @click="dismissMarkBar">✕</button>
            <span v-if="markNotice" class="mo-mark-notice">{{ markNotice }}</span>
          </div>
          <PdfReader
            v-else-if="readerKind === 'pdf' && pdfOriginalUrl && !pdfError"
            :src="pdfOriginalUrl"
            :title="currentBook?.name || '原版 PDF'"
            :initial-page="pdfInitialPage"
            :initial-zoom="pdfInitialZoom"
            :initial-fit-width="pdfInitialFitWidth"
            @page="onPdfPage"
            @switch-text="switchToTextFromPdf"
            @close="closePdfReader"
          />
          <div v-else-if="readerKind === 'pdf'" class="mo-pdf-unavailable" data-testid="pdf-error">
            <p>{{ pdfError || '原版 PDF 不可用' }}</p>
            <div class="mo-row">
              <button class="mo-btn primary" data-testid="pdf-error-text" @click="switchToTextFromPdf">切到文本模式</button>
              <button class="mo-btn" data-testid="pdf-error-back" @click="closePdfReader">{{ readerBackLabel }}</button>
            </div>
          </div>
          <ComicReader
            v-else-if="readerKind === 'images'"
            :images="readerImages"
            :title="readerDisplayTitle"
            :initial-page="initialPage"
            :local="readerLocal"
            :brightness="effectiveSettings.comicBrightness"
            :contrast="effectiveSettings.comicContrast"
            :grayscale="effectiveSettings.comicGrayscale"
            :ink-mode="effectiveSettings.comicInkMode"
            @page="onPage"
            @media-error="onReaderMediaError"
            @quality="onComicQuality"
            @adjacent="openAdjacent"
          />
          <AudioReader
            v-else-if="readerKind === 'audio'"
            :src="readerMedia"
            :title="readerDisplayTitle"
            :book-name="currentBook?.name || ''"
            :initial-position="initialPage"
            :local="readerLocal"
            :auto-play="audioAutoPlay"
            @progress="onMediaProgress"
            @ended="onAudioEnded"
            @autoplay-handled="onAudioAutoplayHandled"
            @play-state="onAudioPlayState"
            @prev="onAudioAdjacent(-1, $event)"
            @next="onAudioAdjacent(1, $event)"
            @media-error="onReaderMediaError"
          />
          <VideoReader
            v-else-if="readerKind === 'video'"
            :src="readerMedia"
            :title="readerDisplayTitle"
            :book-name="currentBook?.name || ''"
            :initial-position="initialPage"
            :local="readerLocal"
            @progress="onMediaProgress"
            @ended="openAdjacent(1)"
            @prev="openAdjacent(-1)"
            @next="openAdjacent(1)"
            @media-error="onReaderMediaError"
          />
          <p v-else-if="busy" class="muted mo-reader-loading">加载中…</p>
          <p v-else-if="!chapterError" class="muted mo-reader-loading">（空章节）</p>
          <StatePanel
            v-if="chapterError"
            class="mo-reader-chapter-error"
            kind="error"
            glyph="!"
            title="本章暂不可读"
            :message="chapterError"
            data-testid="chapter-error"
          >
            <button
              class="mo-btn"
              type="button"
              data-testid="chapter-error-retry"
              :disabled="chapterRetrying"
              @click="retryChapter"
            >
              {{ chapterRetrying ? '重试中…' : '重试' }}
            </button>
          </StatePanel>
        </div>

        <transition name="mo-fade">
          <div v-if="chapterEditOpen" class="mo-sheet-mask" data-testid="chapter-edit-mask" @click.self="closeChapterEdit">
            <div class="mo-sheet mo-sheet-scroll mo-chapter-edit" data-testid="chapter-edit-panel" role="dialog" aria-modal="true">
              <div class="mo-sheet-head">
                <strong>编辑本章</strong>
                <span class="muted">{{ chapterEditIsLocal ? '保存后改写本地书档' : '只改本地缓存，不改源站' }}</span>
                <button class="mo-icon-btn" title="关闭" @click="closeChapterEdit">✕</button>
              </div>
              <label v-if="chapterEditIsLocal" class="mo-chapter-edit-title">
                <span>章节标题</span>
                <input v-model="chapterEditTitle" class="mo-filter" maxlength="120" data-testid="chapter-edit-title" />
              </label>
              <textarea
                v-model="chapterEditText"
                class="mo-chapter-edit-text"
                data-testid="chapter-edit-text"
                spellcheck="false"
                aria-label="章节正文"
              ></textarea>
              <p v-if="!chapterEditIsLocal" class="muted" data-testid="chapter-edit-online-note">
                这本书来自书源。保存只影响本机缓存，源站内容不会被修改。
              </p>
              <p v-if="chapterEditError" class="muted" data-testid="chapter-edit-error" role="alert">{{ chapterEditError }}</p>
              <div class="mo-row">
                <button class="mo-btn primary" :disabled="chapterEditBusy" data-testid="chapter-edit-save" @click="saveChapterEdit">
                  {{ chapterEditBusy ? '保存中…' : '保存' }}
                </button>
                <button class="mo-btn" :disabled="chapterEditBusy" @click="closeChapterEdit">取消</button>
              </div>
            </div>
          </div>
        </transition>

        <div
          v-if="speechStatus !== 'idle'"
          class="mo-auto-page"
          data-testid="speech-bar"
          :style="autoScrollStatus !== 'idle' ? 'bottom: 64px' : ''"
        >
          <span class="mo-auto-page-label">朗读 · 第 {{ speechSegmentIndex + 1 }}/{{ speechSegmentTotal }} 段</span>
          <span class="mo-auto-page-notice">{{ speechNotice || speechChapterTitle }}</span>
          <select
            v-model="speechStopChoice"
            class="mo-select mo-speech-stop"
            data-testid="speech-stop-choice"
            aria-label="定时停止"
            @change="applySpeechStopChoice"
          >
            <option value="off">不定时</option>
            <option value="15">15 分钟</option>
            <option value="30">30 分钟</option>
            <option value="60">60 分钟</option>
            <option value="custom">自定义</option>
            <option value="chapter">本章结束</option>
          </select>
          <input
            v-if="speechStopChoice === 'custom'"
            v-model.number="speechStopMinutes"
            class="mo-input mo-speech-stop-minutes"
            data-testid="speech-stop-minutes"
            type="number"
            min="1"
            max="180"
            aria-label="定时分钟数"
            @change="applySpeechStopChoice"
          />
          <button class="mo-btn tiny" data-testid="speech-prev" @click="moveSpeechSegment(-1)">上一段</button>
          <button class="mo-btn tiny" data-testid="speech-play" @click="toggleSpeechPlay">{{ speechStatus === 'speaking' ? '暂停' : '继续' }}</button>
          <button class="mo-btn tiny" data-testid="speech-next" @click="moveSpeechSegment(1)">下一段</button>
          <button
            v-if="speechHttpFailed"
            class="mo-btn tiny"
            data-testid="speech-retry"
            @click="retryHttpSpeech"
          >重试</button>
          <button
            v-if="speechHttpFailed && speechSupported"
            class="mo-btn tiny"
            data-testid="speech-use-system"
            @click="fallbackToSystemSpeech"
          >改用系统</button>
          <button class="mo-btn tiny" data-testid="speech-stop" @click="stopSpeech()">关闭</button>
        </div>

        <div v-if="autoScrollStatus !== 'idle'" class="mo-auto-page" data-testid="auto-page-bar">
          <span class="mo-auto-page-label">{{ autoScrollLabel }}</span>
          <span v-if="autoScrollStatus === 'paused' && autoScrollPauseLabel" class="mo-auto-page-notice">{{ autoScrollPauseLabel }}</span>
          <span v-else-if="autoScrollNotice" class="mo-auto-page-notice">{{ autoScrollNotice }}</span>
          <button v-if="autoScrollStatus === 'running'" class="mo-btn tiny" data-testid="auto-page-pause" @click="pauseAutoScroll">暂停</button>
          <button v-else class="mo-btn tiny" data-testid="auto-page-resume" @click="resumeAutoScroll">继续</button>
          <button class="mo-btn tiny" data-testid="auto-page-stop" @click="stopAutoScroll">停止</button>
        </div>

        <transition name="mo-fade">
          <div
            v-if="chrome && !showTouchReaderBar && !showDesktopRail"
            class="mo-chrome"
          >
            <div class="mo-chrome-top">
              <button class="mo-icon-btn" data-testid="reader-back" @click="view = 'detail'">‹</button>
              <div class="mo-chrome-title">
                <strong>{{ currentBook?.name }}</strong>
                <span>{{ readerDisplayTitle }}</span>
              </div>
              <button
                v-if="settings.topMenuItems.includes('bookmark')"
                class="mo-icon-btn"
                :style="{ order: settings.topMenuItems.indexOf('bookmark') }"
                :title="bookmarkedHere ? '删除书签' : '加书签'"
                data-testid="reader-bookmark"
                @click="toggleBookmark"
              >{{ bookmarkedHere ? '★' : '☆' }}</button>
              <button
                v-if="settings.topMenuItems.includes('bookmarks')"
                class="mo-icon-btn"
                :style="{ order: settings.topMenuItems.indexOf('bookmarks') }"
                title="书签列表"
                data-testid="reader-bookmarks"
                @click="openBookmarks($event)"
              >🔖</button>
              <button
                v-if="readerKind === 'text' && settings.topMenuItems.includes('notes')"
                class="mo-icon-btn"
                :style="{ order: settings.topMenuItems.indexOf('notes') }"
                title="笔记与划线"
                data-testid="reader-notes"
                @click="openNotes($event)"
              >✎</button>
              <button
                v-if="readerKind === 'text' && settings.topMenuItems.includes('review')"
                class="mo-icon-btn"
                :style="{ order: settings.topMenuItems.indexOf('review') }"
                title="段评"
                data-testid="reader-review"
                @click="openReview"
              >💬</button>
              <button
                v-if="readerKind === 'text' && settings.topMenuItems.includes('search')"
                class="mo-icon-btn"
                :style="{ order: settings.topMenuItems.indexOf('search') }"
                title="书内搜索"
                aria-label="书内搜索"
                data-testid="reader-search"
                @click="openReaderSearch($event)"
              >🔍</button>
              <button
                v-if="readerKind === 'text' && settings.topMenuItems.includes('edit')"
                class="mo-chrome-btn"
                :style="{ order: settings.topMenuItems.indexOf('edit') }"
                data-testid="reader-edit"
                @click="openChapterEdit"
              >编辑</button>
              <button
                v-if="settings.topMenuItems.includes('toc')"
                class="mo-icon-btn"
                :style="{ order: settings.topMenuItems.indexOf('toc') }"
                title="目录"
                data-testid="reader-toc"
                @click="openToc($event)"
              >☰</button>
              <button
                v-if="isPdfBook && isPdfReadable && settings.topMenuItems.includes('pdf')"
                class="mo-chrome-btn"
                :style="{ order: settings.topMenuItems.indexOf('pdf') }"
                data-testid="reader-pdf-toggle"
                @click="togglePdfMode"
              >
                {{ readerKind === 'pdf' ? '文本' : '原版' }}
              </button>
            </div>
            <div v-if="!showDesktopRail" class="mo-chrome-bottom">
              <span class="mo-chrome-today" :aria-label="`今日阅读 ${formatReadingDuration(todayReadingMs)}`">今日 {{ formatReadingDuration(todayReadingMs) }}</span>
              <button v-if="settings.menuItems.includes('prev')" class="mo-chrome-btn" :style="{ order: settings.menuItems.indexOf('prev') }" :disabled="chapterIndex <= 0" @click="openAdjacent(-1)">上一章</button>
              <button v-if="settings.menuItems.includes('settings') && readerKind === 'text'" class="mo-chrome-btn" :style="{ order: settings.menuItems.indexOf('settings') }" data-testid="reader-settings" @click="openSettings($event)">Aa</button>
              <button
                v-if="readerKind === 'text'"
                class="mo-chrome-btn"
                data-testid="reader-speak"
                :disabled="speechStatus === 'idle' && speechBlockedReason !== ''"
                :title="speechBlockedReason || '朗读'"
                @click="toggleSpeechPlay"
              >{{ speechStatus === 'idle' ? '朗读' : speechStatus === 'speaking' ? '暂停' : '继续' }}</button>
              <button v-if="settings.menuItems.includes('toc')" class="mo-chrome-btn" :style="{ order: settings.menuItems.indexOf('toc') }" @click="openToc($event)">目录</button>
              <button
                v-if="currentBook && currentBook.origin !== 'local'"
                class="mo-chrome-btn"
                data-testid="reader-switch"
                @click="openSwitchPanel"
              >
                换源
              </button>
              <button v-if="settings.menuItems.includes('next')" class="mo-chrome-btn" :style="{ order: settings.menuItems.indexOf('next') }" :disabled="chapterIndex >= chapters.length - 1" @click="openAdjacent(1)">下一章</button>
            </div>
          </div>
        </transition>

        <!-- 手机/平板底栏（#182）：浮在正文上，默认隐藏；点正文中间开合，开始滚动自动收起。 -->
        <transition name="mo-fade">
          <div v-if="chrome && showTouchReaderBar" class="mo-reader-bars" data-testid="reader-bars">
            <header class="mo-reader-bar-top">
              <button class="mo-bar-icon" data-testid="reader-bar-back" :aria-label="readerBackLabel" :title="readerBackLabel" @click="leaveReader()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button>
              <span class="mo-bar-title" data-testid="reader-bar-title" :title="readerBarText">{{ readerBarText }}</span>
              <button class="mo-bar-icon" data-testid="reader-bar-search" aria-label="书内搜索" @click="openReaderSearch($event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.2" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="m15.8 15.8 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
              </button>
              <button class="mo-bar-icon" data-testid="reader-bar-more" aria-label="更多" title="更多" @click="openReaderMore($event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></svg>
              </button>
            </header>
            <footer class="mo-reader-bar-bottom">
              <button class="mo-bar-item" data-testid="reader-bar-toc" aria-label="目录" @click="openToc($event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
                <span>目录</span>
              </button>
              <div
                class="mo-bar-progress"
                role="progressbar"
                aria-label="全书进度"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="readerBarPercentValue"
                :aria-valuetext="readerBarPercent"
                data-testid="reader-bar-progress"
              >
                <i class="mo-bar-track" :style="{ '--mo-bar-fill': readerBarPercent }"><b /></i>
                <span class="mo-bar-pct" data-testid="reader-bar-percent">{{ readerBarPercent }}</span>
              </div>
              <button class="mo-bar-item" data-testid="reader-bar-settings" aria-label="设置" @click="openSettings($event)">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h8M16 7h4M4 12h2M10 12h10M4 17h10M18 17h2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /><circle cx="14" cy="7" r="2" fill="none" stroke="currentColor" stroke-width="1.8" /><circle cx="8" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.8" /><circle cx="16" cy="17" r="2" fill="none" stroke="currentColor" stroke-width="1.8" /></svg>
                <span>设置</span>
              </button>
            </footer>
          </div>
        </transition>

        <!-- 电脑右侧工具条（#183）：常驻竖排四图标；底边 2px 只读进度线；窄屏或触屏自动消失回底栏。 -->
        <nav v-if="showDesktopRail" class="mo-reader-rail" aria-label="阅读工具" data-testid="reader-rail">
          <button type="button" :aria-label="readerBackLabel" :title="readerBackLabel" data-testid="reader-rail-back" @click="leaveReader()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
          <button type="button" aria-label="目录" title="目录" data-testid="reader-rail-toc" @click="openToc($event)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
          </button>
          <button v-if="readerKind === 'text'" type="button" aria-label="书内搜索" title="书内搜索" data-testid="reader-rail-search" @click="openReaderSearch($event)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.2" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="m15.8 15.8 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
          </button>
          <button type="button" aria-label="设置" title="设置" data-testid="reader-rail-settings" @click="openSettings($event)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 16h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /><circle cx="9" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.7" /><circle cx="15" cy="16" r="2" fill="none" stroke="currentColor" stroke-width="1.7" /></svg>
          </button>
          <button
            type="button"
            aria-label="夜间"
            :title="readerNightActive ? '切回白天' : '夜间'"
            :aria-pressed="readerNightActive"
            data-testid="reader-rail-night"
            @click="toggleNightTheme"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /></svg>
          </button>
          <button
            type="button"
            :aria-label="readerFullscreenState.label"
            :title="readerFullscreenState.label"
            :aria-pressed="readerFullscreenState.active"
            data-testid="reader-rail-fullscreen"
            @click="toggleReaderFullscreen"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 15v5h-5M15 4h5v5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
          <button type="button" aria-label="更多" title="更多" data-testid="reader-rail-more" @click="openReaderMore($event)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></svg>
          </button>
        </nav>
        <i
          v-if="showDesktopRail"
          class="mo-reader-rail-progress"
          role="progressbar"
          aria-label="全书进度"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="readerBarPercentValue"
          :aria-valuetext="readerBarPercent"
          data-testid="reader-rail-progress"
          :style="{ width: readerRailProgress }"
        />

        <div v-if="readerHint" class="mo-reader-hint" data-testid="reader-hint">{{ readerHint }}</div>
        <div class="mo-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="reader-hint-live">
          {{ readerHintLive }}
        </div>

        <transition name="mo-fade">
          <div v-if="dictPanelOpen" class="mo-sheet-mask" data-testid="reader-dict-mask" @click.self="closeReaderDict">
            <div class="mo-sheet mo-sheet-scroll mo-reader-dict" data-testid="reader-dict-panel" @pointerdown.stop @click.stop>
              <div class="mo-sheet-head">
                <strong>查字典</strong>
                <span v-if="dictPanelFallback" class="muted">未定位到词，已取整行</span>
                <button class="mo-icon-btn" data-testid="reader-dict-close" title="关闭" @click="closeReaderDict">✕</button>
              </div>
              <p v-if="dictPanelLine" class="muted mo-dict-line">「{{ dictPanelLine }}」</p>
              <div class="mo-row">
                <input
                  v-model="dictPanelText"
                  placeholder="要查的词"
                  data-testid="reader-dict-query"
                  @keyup.enter="runReaderLookup"
                />
                <button
                  class="mo-btn primary"
                  :disabled="dictPanelBusy || !dictPanelText.trim()"
                  data-testid="reader-dict-lookup"
                  @click="runReaderLookup"
                >
                  {{ dictPanelBusy ? '查询中…' : '查询' }}
                </button>
              </div>
              <p v-if="dictPanelError" class="muted" data-testid="reader-dict-error">{{ dictPanelError }}</p>
              <div v-if="dictEnabledCount === 0" class="mo-empty small" data-testid="reader-dict-empty">
                <p>还没有启用的字典</p>
                <p class="muted">添加并启用字典后，长按选词会同时查询所有字典。</p>
                <button class="mo-btn tiny primary" data-testid="reader-dict-manage" @click="openDictManage">去添加字典</button>
              </div>
              <template v-else-if="dictPanelResults.length">
                <div class="mo-dict-tabs" role="tablist">
                  <button
                    v-for="item in dictPanelResults"
                    :key="item.id"
                    :class="{ on: item.id === dictPanelActiveResult?.id }"
                    role="tab"
                    data-testid="reader-dict-tab"
                    @click="dictPanelActive = item.id"
                  >
                    {{ item.name }}<span v-if="!item.ok" class="mo-dict-fail">失败</span>
                  </button>
                </div>
                <div v-if="dictPanelActiveResult" class="mo-dict-result" data-testid="reader-dict-result">
                  <template v-if="dictPanelActiveResult.ok">
                    <pre class="mo-dict-text" data-testid="reader-dict-result-text">{{ dictPanelActiveResult.text || '（没有提取到释义）' }}</pre>
                    <div class="mo-row">
                      <button class="mo-btn tiny" data-testid="reader-dict-copy" @click="copyReaderDict(dictPanelActiveResult)">复制</button>
                      <button class="mo-btn tiny" :disabled="!dictPanelActiveResult.url" data-testid="reader-dict-open" @click="openDictResult(dictPanelActiveResult)">打开原页</button>
                      <span class="mo-url">{{ dictPanelActiveResult.url }}</span>
                    </div>
                  </template>
                  <p v-else class="muted">查询失败：{{ dictPanelActiveResult.error }}</p>
                </div>
              </template>
              <p v-else-if="!dictPanelBusy && !dictPanelError" class="muted">输入词后查询。</p>
              <p v-if="dictPanelCopied" class="muted" data-testid="reader-dict-copied">{{ dictPanelCopied }}</p>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="readerSearchOpen" class="mo-sheet-mask" data-testid="reader-search-mask" @click.self="closeReaderSearch">
            <div
              ref="readerSearchPanelRef"
              class="mo-sheet mo-sheet-scroll mo-reader-search"
              data-testid="reader-search-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="mo-reader-search-title"
              tabindex="-1"
              @pointerdown.stop
              @click.stop
              @keydown.tab="trapDialogFocus($event, 'search')"
            >
              <div class="mo-sheet-head">
                <strong id="mo-reader-search-title">书内搜索</strong>
                <span class="muted">逐章查找正文</span>
                <button class="mo-icon-btn" data-testid="reader-search-close" title="关闭" @click="closeReaderSearch">✕</button>
              </div>
              <div class="mo-row">
                <input
                  v-model="readerSearchKey"
                  placeholder="输入关键词"
                  data-testid="reader-search-input"
                  @keyup.enter="startReaderSearch"
                />
                <button
                  class="mo-btn primary"
                  :disabled="readerSearchBusy || !readerSearchKey.trim()"
                  data-testid="reader-search-run"
                  @click="startReaderSearch"
                >
                  搜索
                </button>
                <button v-if="readerSearchBusy" class="mo-btn tiny" data-testid="reader-search-stop" @click="stopReaderSearch">停止</button>
                <button
                  v-else-if="readerSearchCanContinue"
                  class="mo-btn primary"
                  data-testid="reader-search-continue"
                  @click="continueReaderSearch"
                >
                  继续搜索{{ readerSearchTotal > readerSearchScanned ? `（剩 ${readerSearchTotal - readerSearchScanned} 章）` : '' }}
                </button>
              </div>
              <p v-if="readerSearchStarted" class="muted mo-search-hint" data-testid="reader-search-progress">
                <template v-if="readerSearchBusy">正在搜索… </template>
                已搜 {{ readerSearchScanned }}/{{ readerSearchTotal }} · 命中 {{ readerSearchResults.length }}
              </p>
              <p v-if="readerSearchHint" class="muted mo-search-hint" data-testid="reader-search-hint">{{ readerSearchHint }}</p>
              <ul v-if="readerSearchResults.length" class="mo-search-list" data-testid="reader-search-results">
                <li v-for="item in readerSearchResults" :key="item.chapterIndex">
                  <button class="mo-search-item" data-testid="reader-search-result" @click="jumpToSearchResult(item)">
                    <span class="mo-search-title">{{ item.chapterTitle }}</span>
                    <span class="mo-search-count">{{ item.count }} 处</span>
                    <span class="mo-search-snippet">{{ item.snippet }}</span>
                  </button>
                </li>
              </ul>
              <details v-if="readerSearchErrors.length" class="mo-search-errors" data-testid="reader-search-errors">
                <summary>失败 {{ readerSearchErrors.length }} 章</summary>
                <p v-for="error in readerSearchErrors" :key="error.chapterIndex" class="muted">
                  {{ error.chapterTitle || `第 ${error.chapterIndex + 1} 章` }}：{{ error.message }}
                </p>
              </details>
              <div v-if="readerSearchEmpty" class="mo-empty small" data-testid="reader-search-empty">
                <p>{{ readerSearchDone ? '没有找到相关章节' : '暂未找到相关章节' }}</p>
                <p class="muted">{{ readerSearchDone ? '换个关键词试试。' : '可继续搜索后面的章节。' }}</p>
              </div>
              <p v-else-if="!readerSearchStarted" class="muted">输入关键词，逐章查找正文。</p>
            </div>
          </div>
        </transition>

        <!-- 更多面板（#185）：触屏底栏与电脑工具条共用，底栏形态不变。 -->
        <transition name="mo-fade">
          <div
            v-if="morePanelOpen"
            class="mo-sheet-mask"
            :class="{ 'is-drawer': showDesktopRail }"
            :style="
              showDesktopRail && morePanelAnchor
                ? {
                    '--mo-more-top': morePanelAnchor.top + 'px',
                    '--mo-more-right': morePanelAnchor.right + 'px',
                    '--mo-more-max': morePanelAnchor.max + 'px',
                  }
                : undefined
            "
            data-testid="reader-more-mask"
            @click.self="closeReaderMore"
          >
            <div
              ref="morePanelRef"
              class="mo-sheet mo-sheet-scroll mo-reader-more"
              :class="{ 'is-drawer': showDesktopRail }"
              data-testid="reader-more-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="mo-reader-more-title"
              tabindex="-1"
              @pointerdown.stop
              @click.stop
              @keydown.tab="trapDialogFocus($event, 'more')"
            >
              <div class="mo-more-head">
                <strong id="mo-reader-more-title">更多</strong>
                <button class="mo-more-close" data-testid="reader-more-close" title="关闭" aria-label="关闭" @click="closeReaderMore">✕</button>
              </div>
              <div class="mo-more-grid">
                <button
                  v-for="entry in readerMoreEntries"
                  :key="entry.action"
                  class="mo-more-item"
                  :class="{ on: entry.active }"
                  :disabled="entry.disabled"
                  :aria-pressed="entry.active ? 'true' : undefined"
                  :data-testid="`reader-more-${entry.action}`"
                  @click="runReaderMore(entry.action)"
                >
                  <svg class="mo-more-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path v-for="(d, i) in moreEntryIcon(entry.action)" :key="i" :d="d" />
                  </svg>
                  <span class="mo-more-label">{{ entry.label }}</span>
                </button>
              </div>
              <p v-if="speechBlockedReason" class="muted mo-more-hint" data-testid="reader-more-speech-hint">
                朗读不可用：{{ speechBlockedReason }}
              </p>
            </div>
          </div>
        </transition>

                <transition name="mo-fade">
          <div
            v-if="settingsOpen"
            class="mo-sheet-mask mo-settings-mask"
            data-testid="settings-mask"
            @click.self="closeSettings"
          >
            <div
              ref="settingsSheetRef"
              class="mo-sheet mo-sheet-scroll mo-settings-sheet"
              data-testid="settings-panel"
              role="dialog"
              aria-modal="true"
              aria-labelledby="mo-settings-title"
              tabindex="-1"
              @pointerdown.stop
              @click.stop
              @keydown.tab="trapSettingsFocus"
            >
              <div class="mo-sheet-head">
                <strong id="mo-settings-title">阅读设置</strong>
                <button class="mo-icon-btn" data-testid="settings-close" title="关闭" @click="closeSettings">✕</button>
              </div>
              <p class="muted mo-settings-today" data-testid="settings-today">今日阅读 {{ formatReadingDuration(todayReadingMs) }}</p>
              
              <div class="mo-scope-row">
                <div class="mo-scope-tabs" role="tablist" aria-label="设置作用范围">
                  <button
                    class="mo-scope-tab"
                    :class="{ on: settingsScope === 'global' }"
                    role="tab"
                    :aria-selected="settingsScope === 'global'"
                    data-testid="settings-scope-global"
                    @click="switchSettingsScope('global')"
                  >全局</button>
                  <button
                    class="mo-scope-tab"
                    :class="{ on: settingsScope === 'book' }"
                    role="tab"
                    :aria-selected="settingsScope === 'book'"
                    :disabled="!canUseBookScope"
                    data-testid="settings-scope-book"
                    @click="switchSettingsScope('book')"
                  >本书</button>
                </div>
                <span v-if="settingsScope === 'book' && bookOverridden" class="mo-scope-badge" data-testid="settings-book-overridden">本书已自定义</span>
                <button
                  v-if="settingsScope === 'book' && bookOverridden"
                  class="mo-btn tiny"
                  data-testid="settings-restore-global"
                  @click="restoreGlobalSettings"
                >恢复全局</button>
              </div>
              <!-- 作用域一句话（#222）：先说清改的是全局还是这本书。 -->
              <p class="mo-settings-scope-note" data-testid="settings-scope-note">
                {{
                  settingsScope === 'book'
                    ? bookOverridden
                      ? '现在改的只对这本书生效，不影响其他书。'
                      : '本书还跟随全局；改任何一项就会单独记到这本书。'
                    : canUseBookScope
                      ? '现在改的对所有书生效；想单独调这本书，切到「本书」。'
                      : '现在改的对所有书生效；打开一本书后可单独设置本书。'
                }}
              </p>
              <p v-if="settingsScope === 'book' && !bookOverridden" class="mo-settings-tip">本书跟随全局设置</p>
              
              <div v-if="settingsError" class="mo-settings-error" role="status" data-testid="settings-error">
                <span>{{ settingsError }}</span>
                <button class="mo-btn tiny" data-testid="settings-retry" @click="persistSettings">重试</button>
                <button class="mo-btn tiny" data-testid="settings-reload" @click="loadSettings">还原</button>
              </div>
              
              <!-- 常用区（#222）：字号、行距、主题无需展开即可见；其余收进下面的折叠组。 -->
              <section class="mo-settings-basic" data-testid="settings-basic" aria-label="常用设置">
                <label class="mo-slider">
                  <span>字号</span>
                  <input v-model.number="settings.fontSize" type="range" min="12" max="48" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.fontSize }}</b>
                </label>
                <label class="mo-slider">
                  <span>行距</span>
                  <input v-model.number="settings.lineSpacing" type="range" min="1.2" max="2.6" step="0.1" @input="schedulePersistSettings" />
                  <b>{{ settings.lineSpacing.toFixed(1) }}</b>
                </label>
                <div class="mo-theme-row" data-testid="settings-theme-row">
                  <span>主题</span>
                  <button v-for="item in [{ value: 'light', label: '纸白' }, { value: 'sepia', label: '米黄' }, { value: 'dark', label: '夜读' }]" :key="item.value" :class="{ on: settings.theme === item.value }" @click="selectTheme(item.value)">{{ item.label }}</button>
                </div>
              </section>
              
              <details class="mo-settings-group" open data-testid="settings-group-layout">
                <summary>排版</summary>
                <div class="mo-group-bar">
                  <span class="muted">段距、缩进与文字样式</span>
                  <button class="mo-btn tiny" data-testid="settings-reset-layout" @click="resetSettingsSection('layout')">恢复本节默认</button>
                </div>
                <div class="mo-theme-row">
                  <span>字型</span>
                  <button
                    :class="{ on: settings.fontMode === 'sans' }"
                    data-testid="font-mode-sans"
                    @click="setReaderFontMode('sans')"
                  >黑体</button>
                  <button
                    :class="{ on: settings.fontMode === 'serif' }"
                    data-testid="font-mode-serif"
                    @click="setReaderFontMode('serif')"
                  >宋体</button>
                  <span class="muted" style="margin-left: auto">默认黑体</span>
                </div>
                <div class="mo-theme-row">
                  <span>自定义</span>
                  <select class="mo-select" data-testid="font-select" :value="settings.fontId" @change="selectFont">
                    <option value="">不使用</option>
                    <option v-for="font in customFonts" :key="font.id" :value="font.id">{{ font.name }}</option>
                  </select>
                  <label class="mo-font-upload" data-testid="font-upload">
                    上传
                    <input type="file" accept=".ttf,.otf,.woff,.woff2" @change="uploadFontFile" />
                  </label>
                </div>
                <div class="mo-theme-row">
                  <span>标题</span>
                  <select v-model="settings.titleFontId" class="mo-select" data-testid="title-font-select" @change="persistSettings">
                    <option value="">跟随正文</option>
                    <option v-for="font in customFonts" :key="font.id" :value="font.id">{{ font.name }}</option>
                  </select>
                  <span>封面</span>
                  <select v-model="settings.coverFontId" class="mo-select" data-testid="cover-font-select" @change="persistSettings">
                    <option value="">默认封面字</option>
                    <option v-for="font in customFonts" :key="font.id" :value="font.id">{{ font.name }}</option>
                  </select>
                </div>
                <div v-if="customFonts.length" class="mo-font-list" data-testid="font-list">
                  <div v-for="font in customFonts" :key="font.id" class="mo-font-item">
                    <span>{{ font.name }}</span>
                    <small>{{ (font.size / 1024 / 1024).toFixed(1) }} MB</small>
                    <button class="mo-icon-btn" data-testid="font-delete" title="删除字体" @click="deleteFont(font)">✕</button>
                  </div>
                </div>
                <p v-if="fontMessage" class="mo-font-status" data-testid="font-status">{{ fontMessage }}</p>
                <label class="mo-slider">
                  <span>段距</span>
                  <input v-model.number="settings.paragraphSpacing" type="range" min="0" max="24" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.paragraphSpacing }}</b>
                </label>
                <label class="mo-slider">
                  <span>字距</span>
                  <input v-model.number="settings.letterSpacing" type="range" min="0" max="4" step="0.5" @input="schedulePersistSettings" />
                  <b>{{ settings.letterSpacing.toFixed(1) }}</b>
                </label>
                <div class="mo-theme-row">
                  <span>缩进</span>
                  <button :class="{ on: settings.indent === 2 }" @click="settings.indent = 2; persistSettings()">两字</button>
                  <button :class="{ on: settings.indent === 0 }" @click="settings.indent = 0; persistSettings()">无</button>
                </div>
                <label class="mo-switch"><input v-model="settings.bold" type="checkbox" @change="persistSettings" />加粗正文</label>
                <div class="mo-theme-row">
                  <span>标题位置</span>
                  <button
                    v-for="mode in [{ value: 0, label: '靠左' }, { value: 1, label: '居中' }, { value: 2, label: '隐藏' }, { value: 3, label: '靠右' }]"
                    :key="mode.value"
                    :class="{ on: settings.titleMode === mode.value }"
                    @click="settings.titleMode = mode.value; persistSettings()"
                  >{{ mode.label }}</button>
                </div>
                <label class="mo-slider">
                  <span>标题字号</span>
                  <input v-model.number="settings.titleSize" type="range" min="0" max="8" step="1" @input="schedulePersistSettings" />
                  <b>+{{ settings.titleSize }}px</b>
                </label>
                <div class="mo-theme-row">
                  <span>对齐</span>
                  <button :class="{ on: settings.align === 'left' }" @click="settings.align = 'left'; persistSettings()">左齐</button>
                  <button :class="{ on: settings.align === 'justify' }" @click="settings.align = 'justify'; persistSettings()">两端</button>
                </div>
                <label class="mo-switch"><input v-model="settings.compressPunctuation" type="checkbox" @change="persistSettings" />标点压缩</label>
                <label class="mo-switch"><input v-model="settings.kinsoku" type="checkbox" @change="persistSettings" />避头尾</label>
              </details>
              
              <details class="mo-settings-group" data-testid="settings-group-theme">
                <summary>主题 / 配色</summary>
                <div class="mo-group-bar">
                  <span class="muted">主题、预设与边距</span>
                  <button class="mo-btn tiny" data-testid="settings-reset-page" @click="resetSettingsSection('page')">恢复本节默认</button>
                </div>
                <div class="mo-theme-row mo-preset-row">
                  <span>预设</span>
                  <button v-for="preset in READER_PRESETS" :key="preset.key" @click="applyPreset(preset)">{{ preset.name }}</button>
                </div>
                <div class="mo-theme-row">
                  <span>主题</span>
                  <button v-for="item in [{ value: 'light', label: '纸白' }, { value: 'sepia', label: '米黄' }, { value: 'dark', label: '夜读' }]" :key="item.value" :class="{ on: settings.theme === item.value }" @click="selectTheme(item.value)">{{ item.label }}</button>
                </div>
                <div v-if="settings.customThemes.length" class="mo-theme-row mo-theme-wrap">
                  <span>自定义</span>
                  <button v-for="item in settings.customThemes" :key="item.id" data-testid="theme-custom" :class="{ on: settings.theme === item.id }" @click="selectTheme(item.id)">{{ item.name }}</button>
                </div>
                <div class="mo-theme-row">
                  <span>管理</span>
                  <button data-testid="theme-new" @click="startThemeCreate">新建</button>
                  <button v-if="activeCustomTheme" data-testid="theme-edit" @click="startThemeEdit">编辑</button>
                  <button v-if="activeCustomTheme" data-testid="theme-delete" @click="deleteActiveTheme">删除</button>
                </div>
                <div class="mo-theme-row">
                  <span>迁移</span>
                  <label class="mo-font-upload" data-testid="theme-import">
                    导入
                    <input type="file" accept=".json,application/json" @change="importThemeFile" />
                  </label>
                  <button data-testid="theme-export-legado" @click="exportThemes('legado')">兼容版</button>
                  <button data-testid="theme-export-full" @click="exportThemes('full')">全量版</button>
                </div>
                <p v-if="themeMessage" class="mo-font-status" data-testid="theme-status">{{ themeMessage }}</p>
                <div v-if="themeDraft" class="mo-theme-editor" data-testid="theme-editor">
                  <div class="mo-theme-editor-head">
                    <strong>{{ themeDraft.id ? '编辑主题' : '新建主题' }}</strong>
                    <button class="mo-icon-btn" data-testid="theme-cancel" title="取消" @click="themeDraft = null">✕</button>
                  </div>
                  <label class="mo-theme-field">
                    <span>名称</span>
                    <input v-model="themeDraft.name" class="mo-input" data-testid="theme-name" maxlength="32" placeholder="主题名称" />
                  </label>
                  <div class="mo-color-grid">
                    <label class="mo-color-field"><span>背景</span><input v-model="themeDraft.bg" type="color" data-testid="theme-bg" /></label>
                    <label class="mo-color-field"><span>正文</span><input v-model="themeDraft.text" type="color" data-testid="theme-text" /></label>
                    <label class="mo-color-field"><span>辅助</span><input v-model="themeDraft.muted" type="color" data-testid="theme-muted" /></label>
                    <label class="mo-color-field"><span>分隔</span><input v-model="themeDraft.line" type="color" data-testid="theme-line" /></label>
                  </div>
                  <div class="mo-theme-editor-actions">
                    <button class="mo-btn primary" data-testid="theme-save" @click="saveThemeDraft">保存</button>
                    <button class="mo-btn" @click="themeDraft = null">取消</button>
                  </div>
                </div>
                <label class="mo-slider">
                  <span>左距</span>
                  <input v-model.number="settings.padding.left" type="range" min="8" max="48" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.padding.left }}</b>
                </label>
                <label class="mo-slider">
                  <span>右距</span>
                  <input v-model.number="settings.padding.right" type="range" min="8" max="48" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.padding.right }}</b>
                </label>
                <label class="mo-slider">
                  <span>上距</span>
                  <input v-model.number="settings.padding.top" type="range" min="0" max="32" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.padding.top }}</b>
                </label>
                <label class="mo-slider">
                  <span>下距</span>
                  <input v-model.number="settings.padding.bottom" type="range" min="0" max="32" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.padding.bottom }}</b>
                </label>
                <div class="mo-theme-row">
                  <span>阅读</span>
                  <button v-for="item in READING_MODE_OPTIONS" :key="item.value" :class="{ on: settings.pageAnimation === item.value }" data-testid="reading-mode" @click="settings.pageAnimation = item.value; persistSettings()">{{ item.label }}</button>
                </div>
                <div class="mo-theme-row mo-tip-row">
                  <span>页眉</span>
                  <select
                    v-for="(slot, index) in settings.headerSlots"
                    :key="`header-${index}`"
                    v-model.number="settings.headerSlots[index]"
                    class="mo-select"
                    :data-testid="`header-slot-${index}`"
                    @change="settings.headerMode = settings.headerSlots[0] ?? 0; persistSettings()"
                  >
                    <option v-for="mode in TIP_MODES" :key="mode.code" :value="mode.code">{{ mode.label }}</option>
                  </select>
                </div>
                <div class="mo-theme-row mo-tip-row">
                  <span>页脚</span>
                  <select
                    v-for="(slot, index) in settings.footerSlots"
                    :key="`footer-${index}`"
                    v-model.number="settings.footerSlots[index]"
                    class="mo-select"
                    :data-testid="`footer-slot-${index}`"
                    @change="settings.footerMode = settings.footerSlots[0] ?? 0; persistSettings()"
                  >
                    <option v-for="mode in TIP_MODES" :key="mode.code" :value="mode.code">{{ mode.label }}</option>
                  </select>
                </div>
                <div class="mo-theme-row">
                  <span>分隔线</span>
                  <label class="mo-switch"><input v-model="settings.showHeaderLine" type="checkbox" @change="persistSettings" />页眉</label>
                  <label class="mo-switch"><input v-model="settings.showFooterLine" type="checkbox" @change="persistSettings" />页脚</label>
                </div>
                <div class="mo-theme-row">
                  <label class="mo-switch"><input v-model="settings.dualColumn" type="checkbox" :disabled="!dualColumnAvailable" @change="persistSettings" />双栏</label>
                  <span v-if="!dualColumnAvailable" class="muted" data-testid="dual-column-hint">屏幕太窄</span>
                  <label class="mo-switch"><input v-model="settings.inkMode" type="checkbox" @change="persistSettings" />墨水屏</label>
                </div>
                <p class="muted" style="font-size: 12px; line-height: 1.6; margin: 4px 0 0">
                  双栏在屏幕可用宽度不足 480px 时不可开启（会改单栏），滚动阅读只支持单栏。墨水屏下自动关闭平滑滚动，退出后恢复原来的选择。
                </p>
              </details>
              
              <details class="mo-settings-group" data-testid="settings-group-assist" data-testid-alias-reader-details>
                <summary>辅助</summary>
                <div class="mo-group-bar">
                  <span class="muted">注音、划线、亮度与阅读细节</span>
                </div>
                <div class="mo-theme-row">
                  <span>背景图</span>
                  <label class="mo-font-upload">
                    选择图片
                    <input type="file" accept="image/*" data-testid="theme-bg-file" @change="onThemeBgFile" />
                  </label>
                  <button v-if="settings.themeBgImage" class="mo-btn tiny" data-testid="theme-bg-clear" @click="clearThemeBg">移除</button>
                </div>
                <label class="mo-slider">
                  <span>背景模糊</span>
                  <input v-model.number="settings.themeBgBlur" type="range" min="0" max="30" step="1" data-testid="theme-bg-blur" @input="schedulePersistSettings" />
                  <b>{{ settings.themeBgBlur }}px</b>
                </label>
                <label class="mo-theme-row">
                  <span>强调色</span>
                  <input v-model="settings.themeAccent" type="color" data-testid="theme-accent" @change="persistSettings" />
                  <button class="mo-btn tiny" @click="settings.themeAccent = ''; persistSettings()">跟随正文</button>
                </label>
                <label class="mo-theme-row">
                  <span>夜间主题</span>
                  <select v-model="settings.nightThemeId" class="mo-select" data-testid="night-theme" @change="persistSettings">
                    <option v-for="item in [{ value: 'light', label: '纸白' }, { value: 'sepia', label: '米黄' }, { value: 'dark', label: '夜读' }]" :key="item.value" :value="item.value">{{ item.label }}</option>
                    <option v-for="item in settings.customThemes" :key="item.id" :value="item.id">{{ item.name }}</option>
                  </select>
                </label>
                <label class="mo-switch"><input v-model="settings.autoNightTheme" type="checkbox" data-testid="auto-night" @change="persistSettings" />跟随系统夜间</label>
                <p v-if="readerContrastNotice" class="mo-settings-tip" data-testid="settings-contrast-notice">{{ readerContrastNotice }}</p>
                <label class="mo-theme-row">
                  <span>划线</span>
                  <select v-model="settings.underlineStyle" class="mo-select" data-testid="underline-style" @change="persistSettings">
                    <option v-for="item in UNDERLINE_STYLES" :key="item.id" :value="item.id">{{ item.label }}</option>
                  </select>
                </label>
                <label class="mo-slider">
                  <span>划线粗细</span>
                  <input v-model.number="settings.underlineWidth" type="range" min="0" max="10" step="1" data-testid="underline-width" @input="schedulePersistSettings" />
                  <b>{{ settings.underlineWidth }}</b>
                </label>
                <label class="mo-slider">
                  <span>划线距离</span>
                  <input v-model.number="settings.underlineOffset" type="range" min="0" max="30" step="1" data-testid="underline-offset" @input="schedulePersistSettings" />
                  <b>{{ settings.underlineOffset }}px</b>
                </label>
                <label class="mo-theme-row">
                  <span>进度条</span>
                  <select v-model="settings.progressMode" class="mo-select" data-testid="progress-mode" @change="persistSettings">
                    <option v-for="item in PROGRESS_MODES" :key="item.id" :value="item.id">{{ item.label }}</option>
                  </select>
                </label>
                <label class="mo-slider">
                  <span>阅读亮度</span>
                  <input v-model.number="settings.readerBrightness" type="range" min="20" max="100" step="1" data-testid="reader-brightness" @input="schedulePersistSettings" />
                  <b>{{ settings.readerBrightness }}%</b>
                </label>
                <label class="mo-theme-row">
                  <span>中文</span>
                  <select v-model="settings.chineseMode" class="mo-select" data-testid="chinese-mode" @change="persistSettings">
                    <option v-for="item in CHINESE_MODES" :key="item.id" :value="item.id">{{ item.label }}</option>
                  </select>
                </label>
                <label class="mo-switch"><input v-model="settings.showPinyin" type="checkbox" data-testid="show-pinyin" @change="persistSettings" />拼音注音</label>
                <label class="mo-switch"><input v-model="settings.textShadow" type="checkbox" data-testid="text-shadow" @change="persistSettings" />文字阴影</label>
                <p class="muted">亮度是阅读区遮罩，不改系统亮度；拼音在滚动阅读中显示，字体太小可能拥挤。</p>
              </details>

              <details class="mo-settings-group">
                <summary>操作</summary>
                <div class="mo-group-bar">
                  <span class="muted">点击区域与底栏</span>
                  <button class="mo-btn tiny" data-testid="settings-reset-operate" @click="resetSettingsSection('operate')">恢复本节默认</button>
                </div>
                <p class="muted" data-testid="tap-zone-note">点正文中间呼出或收起菜单；上下滑动始终滚动正文。</p>
                <div class="mo-theme-row mo-menu-row">
                  <span>底栏</span>
                  <div v-for="item in orderedBottomMenus" :key="item.key" class="mo-menu-order">
                    <label class="mo-switch">
                      <input type="checkbox" checked @change="toggleMenuItem(item.key)" />{{ item.label }}
                    </label>
                    <button class="mo-icon-btn" aria-label="上移" @click="moveMenuItem(item.key, -1)">↑</button>
                    <button class="mo-icon-btn" aria-label="下移" @click="moveMenuItem(item.key, 1)">↓</button>
                  </div>
                  <select class="mo-select" @change="toggleMenuItem(($event.target as HTMLSelectElement).value)">
                    <option value="">加一项…</option>
                    <option v-for="item in MENU_ITEMS.filter((entry) => !settings.menuItems.includes(entry.key))" :key="item.key" :value="item.key">{{ item.label }}</option>
                  </select>
                </div>
                <div class="mo-theme-row mo-menu-row">
                  <span>顶栏</span>
                  <div v-for="item in orderedTopMenus" :key="item.key" class="mo-menu-order">
                    <label class="mo-switch">
                      <input type="checkbox" checked @change="toggleTopMenuItem(item.key)" />{{ item.label }}
                    </label>
                    <button class="mo-icon-btn" aria-label="上移" @click="moveMenuItem(item.key, -1, true)">↑</button>
                    <button class="mo-icon-btn" aria-label="下移" @click="moveMenuItem(item.key, 1, true)">↓</button>
                  </div>
                  <select class="mo-select" @change="toggleTopMenuItem(($event.target as HTMLSelectElement).value)">
                    <option value="">加一项…</option>
                    <option v-for="item in TOP_MENU_ITEMS.filter((entry) => !settings.topMenuItems.includes(entry.key))" :key="item.key" :value="item.key">{{ item.label }}</option>
                  </select>
                </div>
                <div class="mo-theme-row">
                  <button class="mo-btn tiny" data-testid="menu-reset" @click="settings.menuItems = [...MENU_ITEMS.map((item) => item.key)]; settings.topMenuItems = TOP_MENU_ITEMS.map((item) => item.key); persistSettings()">恢复默认菜单</button>
                </div>
                <label class="mo-slider">
                  <span>自动滚动</span>
                  <input v-model.number="settings.autoPageSeconds" type="range" min="1" max="60" step="1" @input="schedulePersistSettings" />
                  <b>{{ settings.autoPageSeconds }} 秒</b>
                </label>
                <div class="mo-theme-row">
                  <span>自动滚动</span>
                  <button class="mo-btn tiny" data-testid="auto-page-start" :disabled="!autoScrollAvailable()" @click="toggleAutoScroll">
                    {{ autoScrollStatus === 'idle' ? '开始' : autoScrollStatus === 'running' ? '暂停' : '继续' }}
                  </button>
                </div>
              </details>
              
              <details class="mo-settings-group">
                <summary>朗读</summary>
                <div class="mo-group-bar">
                  <span class="muted">音色与语速</span>
                  <button class="mo-btn tiny" data-testid="settings-reset-speak" @click="resetSettingsSection('speak')">恢复本节默认</button>
                </div>
                <label class="mo-theme-row">
                  <span>引擎</span>
                  <select v-model="settings.ttsEngine" class="mo-select" data-testid="tts-engine" @change="persistSettings">
                    <option v-for="engine in TTS_ENGINES" :key="engine" :value="engine">{{ TTS_ENGINE_LABELS[engine] }}</option>
                  </select>
                </label>
                <label v-if="settings.ttsEngine === 'system'" class="mo-theme-row">
                  <span>音色</span>
                  <select v-model="settings.ttsVoice" class="mo-select" @change="persistSettings">
                    <option value="">自动选中文音色</option>
                    <option
                      v-for="voice in (chineseSpeechVoices.length ? chineseSpeechVoices : speechVoices)"
                      :key="voice.voiceURI"
                      :value="voice.voiceURI"
                    >{{ voice.name }}（{{ voice.lang }}）</option>
                  </select>
                </label>
                <p v-if="settings.ttsEngine !== 'http' && speechVoices.length === 0" class="muted">音色列表加载中…</p>
                <p v-else-if="settings.ttsEngine !== 'http' && speechBlockedReason" class="muted">{{ speechBlockedReason }}</p>

                <template v-if="settings.ttsEngine === 'http'">
                  <label class="mo-theme-row">
                    <span>规则</span>
                    <select v-model="settings.ttsHttpRuleId" class="mo-select" data-testid="tts-rule-select" @change="persistSettings">
                      <option value="">请选择</option>
                      <option v-for="rule in settings.ttsHttpRules" :key="rule.id" :value="rule.id">{{ rule.name || rule.id }}</option>
                    </select>
                  </label>
                  <div v-if="settingsScope !== 'book'" class="mo-theme-row">
                    <button class="mo-btn" data-testid="tts-add-baidu" @click="addTtsPreset('baidu')">加百度</button>
                    <button class="mo-btn" data-testid="tts-add-aliyun" @click="addTtsPreset('aliyun')">加阿里云</button>
                  </div>
                  <p v-if="settingsScope === 'book'" class="mo-settings-tip">
                    引擎按书覆盖，HTTP 规则与密钥是全局资产。
                    <button class="mo-btn tiny" @click="persistSettings().then(() => switchSettingsScope('global'))">编辑规则</button>
                  </p>
                  <p v-if="speechBlockedReason" class="muted">{{ speechBlockedReason }}</p>
                  <template v-if="settingsScope !== 'book'">
                    <div v-for="rule in settings.ttsHttpRules" :key="rule.id" class="mo-tts-rule" :data-testid="`tts-rule-${rule.id}`">
                      <div class="mo-theme-row">
                        <input v-model="rule.name" class="mo-input" placeholder="规则名称" maxlength="40" @change="persistSettings" />
                        <label class="mo-switch"><input v-model="rule.enabled" type="checkbox" @change="persistSettings" />启用</label>
                        <button class="mo-icon-btn" aria-label="删除规则" @click="removeTtsRule(rule.id)">✕</button>
                      </div>
                      <input v-model="rule.url" class="mo-input" placeholder="请求地址 https://…" maxlength="500" @change="persistSettings" />
                      <div class="mo-theme-row">
                        <select v-model="rule.method" class="mo-select" @change="persistSettings">
                          <option value="POST">POST</option>
                          <option value="GET">GET</option>
                        </select>
                        <select v-model="rule.bodyType" class="mo-select" @change="persistSettings">
                          <option value="form">表单</option>
                          <option value="json">JSON</option>
                        </select>
                        <select v-model="rule.responseType" class="mo-select" @change="persistSettings">
                          <option value="audio">直接音频</option>
                          <option value="json">JSON</option>
                        </select>
                      </div>
                      <input v-model="rule.token" class="mo-input" type="password" placeholder="密钥 / token（只存本机）" @change="persistSettings" />
                      <textarea
                        :value="rule.headers.map((header) => `${header.name}: ${header.value}`).join('\n')"
                        class="mo-input"
                        rows="2"
                        placeholder="请求头，一行一个 Name: value"
                        @change="updateTtsRuleHeaders(rule, $event)"
                      ></textarea>
                      <textarea
                        v-model="rule.body"
                        class="mo-input"
                        rows="3"
                        placeholder="请求体模板，可用 text、token、spd、speechRate"
                        @change="persistSettings"
                      ></textarea>
                      <div v-if="rule.responseType === 'json'" class="mo-theme-row">
                        <input v-model="rule.audioPath" class="mo-input" placeholder="取值路径 data.audio" @change="persistSettings" />
                        <select v-model="rule.audioValue" class="mo-select" @change="persistSettings">
                          <option value="base64">base64</option>
                          <option value="url">音频地址</option>
                        </select>
                      </div>
                      <div class="mo-theme-row">
                        <input v-model="rule.mime" class="mo-input" placeholder="audio/mpeg" @change="persistSettings" />
                        <button class="mo-btn tiny" :disabled="speechStatus !== 'idle'" @click="testTtsHttpRule(rule)">测试</button>
                      </div>
                      <p v-if="ttsRuleProblem(rule)" class="muted">{{ ttsRuleProblem(rule) }}</p>
                    </div>
                  </template>
                  <p v-if="ttsTestNotice" class="muted" data-testid="tts-test-notice">{{ ttsTestNotice }}</p>
                </template>

                <label class="mo-slider">
                  <span>语速</span>
                  <input v-model.number="settings.ttsRate" type="range" :min="TTS_RATE_MIN" :max="TTS_RATE_MAX" :step="TTS_RATE_STEP" @input="schedulePersistSettings" />
                  <b>{{ settings.ttsRate.toFixed(1) }}×</b>
                </label>
                <label class="mo-switch"><input v-model="settings.ttsContinuous" type="checkbox" @change="persistSettings" />连续朗读</label>
              </details>
              
              <details class="mo-settings-group">
                <summary>替换</summary>
                <label class="mo-switch"><input v-model="settings.replaceEnabled" type="checkbox" @change="persistSettings" />启用替换</label>
                <div class="mo-group-bar">
                  <span class="muted">按顺序作用于正文</span>
                  <button class="mo-btn tiny" data-testid="settings-reset-replace" @click="resetSettingsSection('replace')">恢复本节默认</button>
                </div>
                <div class="mo-theme-row">
                  <button class="mo-btn" data-testid="replace-add" @click="addReplaceRule">加规则</button>
                  <button class="mo-btn" data-testid="replace-open" @click="openReplaceSheet">打开独立页</button>
                </div>
                <div v-for="rule in settings.replaceRules" :key="rule.id" class="mo-replace-rule">
                  <input v-model="rule.pattern" class="mo-input" placeholder="查找内容" @change="persistSettings" />
                  <input v-model="rule.replacement" class="mo-input" placeholder="替换为" @change="persistSettings" />
                  <label class="mo-switch"><input v-model="rule.regex" type="checkbox" @change="persistSettings" />正则</label>
                  <label class="mo-switch"><input v-model="rule.enabled" type="checkbox" @change="persistSettings" />启用</label>
                  <button class="mo-icon-btn" @click="removeReplaceRule(rule)">✕</button>
                </div>
              </details>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="bookmarksOpen" class="mo-sheet-mask" @click.self="bookmarksOpen = false">
            <div
              ref="bookmarksPanelRef"
              class="mo-sheet mo-sheet-scroll"
              role="dialog"
              aria-modal="true"
              aria-labelledby="mo-bookmarks-title"
              tabindex="-1"
              @keydown.tab="trapDialogFocus($event, 'bookmarks')"
            >
              <div class="mo-sheet-head">
                <strong id="mo-bookmarks-title">书签</strong>
                <span class="muted">{{ bookmarks.length }} 个</span>
                <button class="mo-icon-btn" @click="bookmarksOpen = false">✕</button>
              </div>
              <p v-if="bookmarks.length === 0" class="muted">还没有书签。阅读时点右上角 ☆，或把九宫格某个区域设为「加书签」。</p>
              <ul v-else class="mo-bookmarks">
                <li v-for="item in bookmarks" :key="item.id">
                  <button class="mo-bookmark-jump" @click="jumpBookmark(item)">
                    {{ item.chapterTitle || `第 ${Number(item.chapterIndex) + 1} 章` }}
                    <span class="muted">· {{ item.anchor ? `第 ${Number(item.anchor.paragraphIndex) + 1} 段` : `第 ${Number(item.page) + 1} 页` }}</span>
                  </button>
                  <button class="mo-icon-btn" title="删除" data-testid="bookmark-delete" @click="removeBookmark(item)">✕</button>
                </li>
              </ul>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="notesOpen" class="mo-sheet-mask" @click.self="notesOpen = false">
            <div
              ref="notesPanelRef"
              class="mo-sheet mo-sheet-scroll"
              role="dialog"
              aria-modal="true"
              aria-labelledby="mo-notes-title"
              tabindex="-1"
              @keydown.tab="trapDialogFocus($event, 'notes')"
            >
              <div class="mo-sheet-head">
                <strong id="mo-notes-title">笔记</strong>
                <span class="muted">{{ chapterNotes.length }} 条</span>
                <button class="mo-icon-btn" @click="notesOpen = false">✕</button>
              </div>
              <div class="mo-note-form">
                <textarea v-model="noteDraft" placeholder="写点什么…"></textarea>
                <div class="mo-note-actions">
                  <button class="mo-btn" data-testid="note-save" :disabled="!noteDraft.trim()" @click="addNote">保存笔记</button>
                  <button class="mo-btn" data-testid="note-underline" @click="openUnderlines($event)">划线本页</button>
                </div>
              </div>
              <p v-if="chapterNotes.length === 0" class="muted">本章还没有笔记或划线。</p>
              <ul v-else class="mo-bookmarks">
                <li v-for="item in chapterNotes" :key="item.id">
                  <button class="mo-bookmark-jump" @click="jumpNote(item)">
                    <template v-if="item.type === 'underline'">划线：{{ item.quote }}</template>
                    <template v-else>{{ item.quote || '笔记' }}<span class="muted"> · {{ item.content }}</span></template>
                    <span class="muted"> · {{ item.anchor ? `第 ${Number(item.anchor.paragraphIndex) + 1} 段` : `第 ${Number(item.page) + 1} 页` }}</span>
                  </button>
                  <button class="mo-icon-btn" title="删除" data-testid="note-delete" @click="removeNote(item)">✕</button>
                </li>
              </ul>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="underlineOpen" class="mo-sheet-mask" @click.self="underlineOpen = false">
            <div
              ref="underlinePanelRef"
              class="mo-sheet mo-sheet-scroll"
              role="dialog"
              aria-modal="true"
              aria-labelledby="mo-underline-title"
              tabindex="-1"
              @keydown.tab="trapDialogFocus($event, 'underline')"
            >
              <div class="mo-sheet-head">
                <strong id="mo-underline-title">划线本页</strong>
                <span class="muted">已选 {{ selectedUnderlines.length }} 行</span>
                <button class="mo-icon-btn" @click="underlineOpen = false">✕</button>
              </div>
              <p v-if="underlineLines.length === 0" class="muted">当前页没有可划线的文字。</p>
              <ul v-else class="mo-underline-lines">
                <li v-for="(line, index) in underlineLines" :key="index">
                  <label class="mo-switch"><input v-model="selectedUnderlines" type="checkbox" :value="line" />{{ line }}</label>
                </li>
              </ul>
              <button class="mo-btn" :disabled="selectedUnderlines.length === 0" @click="saveUnderlines">保存划线</button>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="editingNote" class="mo-sheet-mask" data-testid="note-edit-mask" @click.self="editingNote = null">
            <div class="mo-sheet" role="dialog" aria-modal="true" aria-labelledby="mo-note-edit-title">
              <div class="mo-sheet-head">
                <strong id="mo-note-edit-title">编辑笔记</strong>
                <button class="mo-icon-btn" aria-label="关闭" @click="editingNote = null">✕</button>
              </div>
              <blockquote v-if="editingNote.quote" class="mo-mark-blockquote">{{ editingNote.quote }}</blockquote>
              <textarea v-model="editingNoteText" data-testid="note-edit-text" placeholder="写点什么…"></textarea>
              <div class="mo-sheet-actions">
                <button class="mo-btn primary" data-testid="note-edit-save" :disabled="editingNoteBusy" @click="saveNoteEdit">保存</button>
                <button class="mo-btn" @click="editingNote = null">取消</button>
              </div>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="markNote" class="mo-sheet-mask" data-testid="mark-note-mask" @click.self="markNote = null">
            <div class="mo-sheet" role="dialog" aria-modal="true" aria-labelledby="mo-mark-note-title">
              <div class="mo-sheet-head">
                <strong id="mo-mark-note-title">写笔记</strong>
                <button class="mo-icon-btn" aria-label="关闭" @click="markNote = null">✕</button>
              </div>
              <blockquote class="mo-mark-blockquote">{{ markNote?.quote }}</blockquote>
              <textarea v-model="markNoteText" data-testid="mark-note-text" placeholder="这条划线下想记点什么…"></textarea>
              <div class="mo-sheet-actions">
                <button class="mo-btn primary" data-testid="mark-note-save" :disabled="markNoteBusy" @click="saveMarkNote">保存</button>
                <button class="mo-btn" @click="markNote = null">取消</button>
              </div>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="reviewOpen" class="mo-sheet-mask" @click.self="reviewOpen = false">
            <div class="mo-sheet mo-sheet-scroll">
              <div class="mo-sheet-head">
                <strong>段评</strong>
                <span class="muted">{{ reviewRows.length }} 段</span>
                <button class="mo-icon-btn" @click="reviewOpen = false">✕</button>
              </div>
              <p v-if="reviewBusy" class="muted">加载中…</p>
              <p v-else-if="reviewMessage" class="muted">{{ reviewMessage }}</p>
              <ul v-else class="mo-bookmarks">
                <li v-for="row in reviewRows" :key="row.index">
                  <span class="mo-tag soft">第 {{ row.index }} 段 · {{ row.count }} 条</span>
                  <span class="muted"> {{ row.data }}</span>
                </li>
              </ul>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <aside
            v-if="tocOpen"
            ref="tocPanelRef"
            class="mo-drawer"
            data-testid="reader-toc-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mo-toc-title"
            tabindex="-1"
            @keydown.tab="trapDialogFocus($event, 'toc')"
          >
            <div class="mo-sheet-head">
              <strong id="mo-toc-title">目录</strong>
              <span class="muted">{{ chapters.length }} 章</span>
              <button class="mo-btn" data-testid="toc-reverse" @click="toggleTocReversed">
                {{ tocReversed ? '正序' : '倒序' }}
              </button>
              <button class="mo-btn" data-testid="toc-current" @click="scrollToCurrentChapter">当前章</button>
              <button class="mo-icon-btn" @click="tocOpen = false">✕</button>
            </div>
            <input v-model="tocFilter" class="mo-filter" placeholder="搜索章节" />
            <form class="mo-toc-jump" novalidate @submit.prevent="jumpToChapterNumber">
              <input
                v-model="tocJumpValue"
                class="mo-filter mo-toc-jump-input"
                data-testid="toc-jump-input"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                :placeholder="tocJumpBlockedReason || '章节号'"
                :title="tocJumpBlockedReason || `输入 1 到 ${tocTotal} 之间的章节号`"
                :disabled="!tocTotal"
                aria-label="跳到章节号"
              />
              <button class="mo-btn tiny" type="submit" :disabled="!tocTotal">跳转</button>
              <span v-if="tocJumpNotice" class="mo-toc-jump-note" role="status">{{ tocJumpNotice }}</span>
            </form>
            <ol class="mo-drawer-list">
              <li v-for="(chapter, tocIndex) in filteredChapters" :key="chapter.url || chapter.title" :data-toc-index="tocWindowStart + tocIndex" :class="{ volume: chapter.isVolume, on: chapter === currentChapter }">
                <template v-if="tocEditIndex === (typeof chapter.index === 'number' ? chapter.index : chapters.indexOf(chapter))">
                  <input v-model="tocEditTitle" class="mo-filter mo-toc-edit-input" maxlength="120" @keyup.enter="saveTocTitle(chapter)" @keyup.esc="cancelTocEdit" />
                  <button class="mo-btn tiny" @click="saveTocTitle(chapter)">保存</button>
                  <button class="mo-btn tiny" @click="cancelTocEdit">取消</button>
                </template>
                <template v-else>
                  <button v-if="!chapter.isVolume" @click="openChapterInReader(chapter)">{{ chapter.title }}</button>
                  <span v-else>{{ chapter.title }}</span>
                  <button
                    v-if="localBookOpen"
                    class="mo-btn tiny mo-toc-edit-btn"
                    :title="`改标题：${chapter.title}`"
                    @click.stop="beginTocEdit(chapter)"
                  >改</button>
                </template>
              </li>
            </ol>
            <button v-if="tocHasMore" class="mo-btn" @click="tocLoadedPages += 1">加载更多（{{ tocLoadedEnd }}/{{ tocTotal }}）</button>
          </aside>
        </transition>
      </section>
        <transition name="mo-fade">
          <div v-if="simulateOpen" class="mo-sheet-mask" @click.self="simulateOpen = false">
            <div class="mo-sheet mo-sheet-scroll">
              <div class="mo-sheet-head">
                <strong>模拟阅读</strong>
                <button class="mo-icon-btn" @click="simulateOpen = false">✕</button>
              </div>
              <label class="mo-switch"><input v-model="simulateDraft.enabled" type="checkbox" />启用模拟阅读（按日期解锁章节）</label>
              <div class="mo-form-row"><span>起始日期</span><input v-model="simulateDraft.startDate" type="date" /></div>
              <div class="mo-form-row"><span>起始章节（0 起）</span><input v-model.number="simulateDraft.startChapter" type="number" min="0" /></div>
              <div class="mo-form-row"><span>每日章节数</span><input v-model.number="simulateDraft.dailyChapters" type="number" min="1" /></div>
              <button class="mo-btn primary" data-testid="simulate-save" @click="saveSimulate">保存</button>
            </div>
          </div>
        </transition>

        <transition name="mo-fade">
          <div v-if="switchOpen" class="mo-sheet-mask" data-testid="switch-mask" @click.self="closeSwitchPanel">
            <div class="mo-sheet mo-sheet-scroll" data-testid="switch-panel">
              <div class="mo-sheet-head">
                <strong>换源</strong>
                <span class="muted">
                  {{ switchLoading ? '搜索中…' : switchCandidates.length + ' 个候选' }}
                </span>
                <button class="mo-icon-btn" title="关闭" @click="closeSwitchPanel">✕</button>
              </div>

              <p v-if="switchLoading" class="muted">正在搜索其他书源…</p>
              <div v-else class="mo-switch-body">
                <div class="mo-switch-list">
                  <p v-if="switchCandidates.length === 0" class="muted">没有找到候选</p>
                  <button
                    v-for="candidate in switchCandidates"
                    :key="switchCandidateKey(candidate)"
                    class="mo-switch-row"
                    :class="{ on: switchCandidateKey(candidate) === switchPreviewKey }"
                    data-testid="switch-candidate"
                    @click="previewCandidate(candidate)"
                  >
                    <span class="mo-switch-title">{{ candidate.name }}</span>
                    <span class="muted">{{ candidate.author || '未知作者' }} · {{ candidate.sourceName }}</span>
                    <span v-if="candidate.latestChapter" class="muted">最新：{{ candidate.latestChapter }}</span>
                    <span class="mo-switch-tags">
                      <span v-if="candidate.sameAuthor" class="mo-tag soft">同作者</span>
                      <span v-if="candidate.possiblyNotSameBook" class="mo-tag soft">可能不是同一本</span>
                      <span v-if="candidate.chapterCount" class="mo-tag soft">{{ candidate.chapterCount }} 章</span>
                    </span>
                  </button>
                </div>

                <div class="mo-switch-preview">
                  <p v-if="switchPreviewBusy" class="muted">加载预览…</p>
                  <p v-else-if="!switchPreview" class="muted">点候选预览目标目录</p>
                  <template v-if="switchPreview">
                    <h3>{{ switchPreview.book.name }}</h3>
                    <p class="muted">
                      {{ switchPreview.book.author || '未知作者' }} · {{ switchPreview.book.sourceName }}
                    </p>
                    <p class="muted">
                      {{ switchPreview.chapterCount }} 章 · 最新：{{ switchPreview.latestChapter || '未知' }}
                    </p>
                    <p v-if="switchPreview.book.intro" class="mo-switch-intro">{{ plainText(switchPreview.book.intro) }}</p>
                    <p class="muted">目录预览</p>
                    <ol class="mo-switch-toc">
                      <li v-for="chapter in switchPreview.chapters" :key="chapter.url || chapter.title">
                        {{ chapter.title }}
                      </li>
                    </ol>
                  </template>
                </div>
              </div>

              <p v-if="switchError" class="muted" data-testid="switch-error">{{ switchError }}</p>
              <p v-if="switchErrors.length" class="muted">部分书源失败：{{ switchErrorText }}</p>

              <div class="mo-row">
                <button class="mo-btn" @click="closeSwitchPanel">取消</button>
                <button
                  class="mo-btn primary"
                  data-testid="switch-confirm"
                  :disabled="switchBusy || !switchPreview"
                  @click="confirmSwitch"
                >
                  {{ switchBusy ? '切换中…' : '确认换源' }}
                </button>
              </div>
            </div>
          </div>
        </transition>


      <div v-if="allBookmarksOpen" class="mo-sheet-mask" @click.self="allBookmarksOpen = false">
        <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="全部书签">
          <div class="mo-sheet-head">
            <h3>全部书签</h3>
            <button class="mo-icon-btn" @click="allBookmarksOpen = false">✕</button>
          </div>
          <p v-if="allBookmarksBusy" class="muted">加载中…</p>
          <p v-if="allBookmarksError" class="muted" role="alert">{{ allBookmarksError }}</p>
          <p v-if="!allBookmarksBusy && !allBookmarks.length" class="muted" data-testid="all-bookmarks-empty">还没有书签</p>
          <div v-for="mark in allBookmarks" :key="mark.id" class="mo-row" data-testid="all-bookmark-row">
            <button class="mo-link-btn" @click="jumpToAllBookmark(mark)">
              <b>{{ mark.bookName }}</b>
              <span class="muted"> · {{ mark.chapterTitle || `第 ${Number(mark.chapterIndex) + 1} 章` }} · 第 {{ Number(mark.page) + 1 }} 页</span>
            </button>
            <span v-if="mark.note" class="muted">{{ mark.note }}</span>
            <button class="mo-btn tiny" @click="removeAllBookmark(mark)">删除</button>
          </div>
        </div>
      </div>

      <div v-if="replaceSheetOpen" class="mo-sheet-mask" @click.self="replaceSheetOpen = false">
        <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="替换规则">
          <div class="mo-sheet-head">
            <h3>替换规则</h3>
            <button class="mo-icon-btn" @click="replaceSheetOpen = false">✕</button>
          </div>
          <p class="muted">按顺序应用；正则写法错误会跳过，不影响阅读。试替换超过 3 秒会中止。</p>
          <div class="mo-row">
            <button class="mo-btn" data-testid="replace-sheet-add" @click="addReplaceRule">加规则</button>
            <button class="mo-btn" @click="resetSettingsSection('replace')">恢复默认</button>
          </div>
          <div v-for="(rule, index) in settings.replaceRules" :key="rule.id" class="mo-replace-rule" data-testid="replace-sheet-rule">
            <input v-model="rule.pattern" class="mo-input" placeholder="查找内容" @change="persistSettings" />
            <input v-model="rule.replacement" class="mo-input" placeholder="替换为" @change="persistSettings" />
            <select v-model="rule.scope" class="mo-select" aria-label="作用域" @change="persistSettings">
              <option value="content">正文</option>
              <option value="title">标题</option>
              <option value="both">正文与标题</option>
            </select>
            <label class="mo-switch"><input v-model="rule.regex" type="checkbox" @change="persistSettings" />正则</label>
            <label class="mo-switch"><input v-model="rule.enabled" type="checkbox" @change="persistSettings" />启用</label>
            <button class="mo-btn tiny" :disabled="index === 0" @click="moveReplaceRule(rule, -1)">↑</button>
            <button class="mo-btn tiny" :disabled="index === settings.replaceRules.length - 1" @click="moveReplaceRule(rule, 1)">↓</button>
            <button class="mo-btn tiny" @click="removeReplaceRule(rule)">删</button>
          </div>
          <label class="mo-field"><span>试替换样本</span><textarea v-model="replaceSample" class="mo-input" rows="4" data-testid="replace-sample"></textarea></label>
          <div class="mo-row">
            <button class="mo-btn" data-testid="replace-test" @click="runReplaceSample">试替换</button>
            <span v-if="replaceResult" class="muted">{{ replaceResult.timedOut ? '已超时' : `耗时 ${replaceResult.elapsedMs}ms` }}</span>
          </div>
          <p v-if="replaceResult?.error" class="muted" role="alert">{{ replaceResult.error }}</p>
          <pre v-else-if="replaceResult" class="mo-replace-output" data-testid="replace-output">{{ replaceResult.output }}</pre>
        </div>
      </div>

      <div v-if="aboutOpen" class="mo-sheet-mask" @click.self="aboutOpen = false">
        <div class="mo-sheet mo-sheet-scroll" role="dialog" aria-modal="true" aria-label="关于与日志">
          <div class="mo-sheet-head">
            <h3>关于与日志</h3>
            <button class="mo-icon-btn" @click="aboutOpen = false">✕</button>
          </div>
          <p v-if="aboutBusy" class="muted">读取中…</p>
          <template v-else>
            <p>墨读 v{{ aboutInfo?.version || version }}</p>
            <p v-if="aboutInfo?.builtAt" class="muted">构建时间 {{ aboutInfo.builtAt }}</p>
            <p class="muted" data-testid="about-password-note">{{ aboutInfo?.note }}</p>
            <div class="mo-row"><h4>最近错误</h4><button class="mo-btn tiny" @click="clearAppLogs">清空</button></div>
            <p v-if="!appErrors.length" class="muted" data-testid="about-no-errors">暂无记录</p>
            <div v-for="entry in appErrors" :key="entry.id" class="mo-row" data-testid="about-error-row">
              <span class="muted">{{ entry.at }}</span>
              <span class="mo-log-message">{{ entry.message }}</span>
            </div>
            <!-- 原始调试日志收进折叠区（#223）：主列表只留用户可读条目。 -->
            <details v-if="aboutTechLogs.length" class="mo-about-tech" data-testid="about-tech-logs">
              <summary>技术详情（{{ aboutTechLogs.length }} 条）</summary>
              <div v-for="entry in aboutTechLogs" :key="entry.id" class="mo-row mo-about-tech-row" data-testid="about-tech-row">
                <span class="muted">{{ entry.at }}</span>
                <span class="mo-log-message">{{ entry.message }}</span>
              </div>
            </details>
          </template>
        </div>
      </div>

    </main>
    </div>

    <transition name="mo-fade">
      <div
        v-if="pendingConfirm"
        class="mo-sheet-mask mo-confirm-mask"
        data-testid="confirm-mask"
        @click.self="closeConfirm"
        @keydown.esc.stop.prevent="closeConfirm"
      >
        <div
          ref="confirmPanelRef"
          class="mo-sheet mo-confirm-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mo-confirm-title"
          aria-describedby="mo-confirm-message"
        >
          <div class="mo-sheet-head">
            <strong id="mo-confirm-title">{{ pendingConfirm.title }}</strong>
            <button class="mo-icon-btn" aria-label="取消确认" :disabled="confirmBusy" @click="closeConfirm">✕</button>
          </div>
          <p id="mo-confirm-message" class="mo-confirm-message" data-testid="confirm-message">{{ pendingConfirm.message }}</p>
          <p v-if="confirmError" class="mo-confirm-error" role="alert" data-testid="confirm-error">{{ confirmError }}</p>
          <div class="mo-confirm-actions">
            <button ref="confirmCancelButton" class="mo-btn" data-testid="confirm-cancel" :disabled="confirmBusy" @click="closeConfirm">取消</button>
            <button class="mo-btn danger" data-testid="confirm-ok" :disabled="confirmBusy" @click="acceptConfirm">
              {{ confirmBusy ? '处理中…' : pendingConfirm.confirmText }}
            </button>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<style>
.mo {
  --mo-paper: #f8f5ee;
  --mo-paper-2: #fffdf7;
  --mo-ink: #26231d;
  --mo-ink-2: #6f6759;
  --mo-ink-3: #9a927f;
  --mo-line: #e7e0d1;
  --mo-accent: #3d6b53;
  --mo-accent-soft: #e9efe9;
  /* 全面屏安全区：面板、抽屉、阅读底栏与播放器共用这一套变量。 */
  --mo-safe-top: env(safe-area-inset-top, 0px);
  --mo-safe-bottom: env(safe-area-inset-bottom, 0px);
  /* 手机触控目标：按钮、目录项、列表项统一按 44 CSS px 作为最小可点尺寸。 */
  --mo-tap: 44px;
  --mo-sheet-pad-bottom: calc(26px + var(--mo-safe-bottom));
  --mo-drawer-pad-bottom: calc(18px + var(--mo-safe-bottom));
  display: flex;
  flex-direction: column;
  position: relative;
  height: 100%;
  min-height: 480px;
  color: var(--mo-ink);
  background: var(--mo-paper);
  font: 14px/1.65 -apple-system, 'Noto Sans SC', 'PingFang SC', sans-serif;
}
.mo-head {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 22px 10px;
}
.mo-brand {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.mo-brand-cn {
  font: 700 22px/1 'Songti SC', 'Noto Serif SC', serif;
  letter-spacing: 0.18em;
}
.mo-brand-en {
  font: 500 9px/1 -apple-system, sans-serif;
  letter-spacing: 0.32em;
  color: var(--mo-ink-3);
}
.mo-status {
  flex: 1;
  color: var(--mo-ink-3);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}
.mo-status-alert {
  color: #a8402e;
}
.mo-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.mo-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--mo-ink-2);
  font-size: 16px;
  cursor: pointer;
}
.mo-icon-btn:hover {
  background: rgba(0, 0, 0, 0.05);
}
.mo-icon-btn.danger {
  color: #a8402e;
}
.mo-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 0 22px;
  border-bottom: 1px solid var(--mo-line);
}
.mo-nav button {
  position: relative;
  border: 0;
  background: none;
  padding: 9px 0 11px;
  color: var(--mo-ink-2);
  font-size: 14px;
  cursor: pointer;
}
.mo-nav button.on {
  color: var(--mo-ink);
  font-weight: 600;
}
.mo-nav button.on::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  background: var(--mo-accent);
}
.mo-nav button:focus-visible,
.mo-btn:focus-visible,
.mo-icon-btn:focus-visible,
.mo-chrome-btn:focus-visible {
  outline: 2px solid var(--mo-accent);
  outline-offset: 2px;
}
.mo-version {
  margin-left: auto;
  font-size: 11px;
  color: var(--mo-ink-3);
}
.mo-body {
  outline: none;
  flex: 1;
  overflow: auto;
}
.mo-body-reader {
  overflow: hidden;
}
.mo-pane {
  padding: 20px 22px 40px;
  max-width: 960px;
}
.mo-section-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin: 4px 0 16px;
}
.mo-section-head h2 {
  margin: 0;
  font: 700 26px/1.2 'Songti SC', 'Noto Serif SC', serif;
  letter-spacing: 0.06em;
}
.mo-section-head h3 {
  margin: 0;
  font: 700 19px/1.2 'Songti SC', 'Noto Serif SC', serif;
}
.mo-section-head .muted {
  margin-left: auto;
}
.muted {
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 56px 0 40px;
  text-align: center;
}
.mo-empty.small {
  padding: 20px 0;
}
.mo-empty-glyph {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border: 1px solid var(--mo-line);
  border-radius: 50%;
  color: var(--mo-ink-3);
  font: 28px/1 'Songti SC', serif;
}
.mo-empty-title {
  margin: 6px 0 0;
  font: 600 17px/1.3 'Songti SC', 'Noto Serif SC', serif;
}
.mo-empty .mo-btn {
  margin-top: 10px;
}
/* 空态 / 错误态共用一套结构；四类场景只换文案与操作。 */
.mo-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 44px 20px 36px;
  text-align: center;
}
.mo-state.compact {
  padding: 18px 12px;
}
.mo-state.error {
  align-items: flex-start;
  text-align: left;
  padding: 16px 18px;
  margin: 4px 0 12px;
  border: 1px solid var(--mo-line);
  border-radius: 12px;
  background: var(--mo-paper-2);
}
.mo-state-glyph {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border: 1px solid var(--mo-line);
  border-radius: 50%;
  color: var(--mo-ink-3);
  font: 28px/1 'Songti SC', serif;
}
.mo-state.error .mo-state-glyph {
  width: 34px;
  height: 34px;
  color: #a8402e;
  font: 18px/1 sans-serif;
}
.mo-state-title {
  margin: 0;
  font: 600 17px/1.4 'Songti SC', 'Noto Serif SC', serif;
}
.mo-state.compact .mo-state-title {
  font-size: 15px;
}
.mo-state-message {
  max-width: 460px;
  margin: 0;
  line-height: 1.7;
}
.mo-state.error .mo-state-message {
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.mo-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4px;
}
.mo-state.error .mo-state-actions {
  justify-content: flex-start;
}
.mo-load-error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  max-width: 100%;
  padding: 14px 16px;
  margin: 4px 0 10px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2);
}
.mo-load-error-title {
  margin: 0;
  font: 600 15px/1.3 'Songti SC', 'Noto Serif SC', serif;
}
.mo-load-error-reason {
  margin: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.mo-load-error .mo-btn {
  margin-top: 6px;
}
.mo-shelf {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 22px 18px;
}
.mo-shelf-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-left: auto;
  min-width: 0;
}
.mo-shelf-transfer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  margin: 10px 0 2px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2);
  font-size: 12px;
}
.mo-shelf-message {
  min-width: 0;
  overflow-wrap: anywhere;
}
.mo-cover-card.selected .mo-cover {
  outline: 2px solid var(--mo-accent);
  outline-offset: 2px;
}
.mo-cover-check {
  position: absolute;
  top: 6px;
  right: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 2px solid rgba(255, 255, 255, 0.92);
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.42);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  color: #fff;
  font-size: 13px;
  line-height: 1;
}
.mo-cover-check.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent);
}
.mo-btn.danger {
  border-color: #a8402e;
  color: #a8402e;
}
.mo-btn.danger:hover {
  background: #a8402e;
  color: #fff;
}
.mo-cover-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
  color: inherit;
  /* 千本书架：离屏卡片跳过布局与绘制；auto 记住首次渲染后的真实高度。 */
  content-visibility: auto;
  contain-intrinsic-size: auto 314px;
}
@media (min-width: 721px) {
  /* 桌面卡片比手机略矮，减少 content-visibility 的占位误差。 */
  .mo-shelf:not(.mo-shelf-list) .mo-cover-card {
    contain-intrinsic-size: auto 290px;
  }
}
.mo-cover {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 2 / 3;
  border-radius: 6px;
  overflow: hidden;
  box-shadow: 0 6px 18px rgba(60, 50, 30, 0.16);
  transition: transform 0.18s ease;
}
.mo-cover-card:hover .mo-cover {
  transform: translateY(-3px);
}
.mo-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mo-cover-glyph {
  color: rgba(255, 251, 240, 0.9);
  font: 700 40px/1 'Songti SC', serif;
}
.mo-cover-origin {
  flex: none;
  max-width: 50%;
  padding: 1px 5px;
  border-radius: 3px;
  background: rgba(35, 33, 28, 0.07);
  color: var(--mo-ink-2);
  font-size: 9px;
  letter-spacing: 0.04em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-cover-badge {
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 1px 5px;
  border: 1px solid currentColor;
  border-radius: 3px;
  font-size: 9px;
  letter-spacing: 0.04em;
}
.mo-cover-name {
  margin-top: 2px;
  font-weight: 600;
  font-size: 13px;
  line-height: 1.35;
  min-height: 2.7em;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  white-space: normal;
  word-break: break-word;
}
.mo-cover-meta {
  font-size: 11px;
  color: var(--mo-ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-cover-progress {
  display: block;
  height: 2px;
  border-radius: 1px;
  background: var(--mo-line);
  overflow: hidden;
}
.mo-cover-progress i {
  display: block;
  height: 100%;
  background: var(--mo-accent);
}
.mo-cover-status {
  font-size: 10px;
  color: var(--mo-ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 书架皮肤（#140）：页头下方的两档切换，默认网格。 */
.mo-shelf-viewbar {
  display: flex;
  align-items: center;
  margin: -6px 0 14px;
}
.mo-skins {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: var(--mo-paper-2);
}
.mo-skin-btn {
  min-width: 52px;
  padding: 7px 14px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.mo-skin-btn.on {
  background: var(--mo-accent);
  color: #f6f2e6;
}
.mo-skin-btn:focus-visible {
  outline: 2px solid var(--mo-accent);
  outline-offset: 2px;
}
.mo-cover-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 14px;
  overflow: hidden;
}
.mo-cover-update,
.mo-cover-download {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  color: var(--mo-ink-3);
}
.mo-cover-download {
  flex-shrink: 0;
}
/* 列表皮肤（#140）：一行一本，封面缩略图 + 书名/作者/进度/状态/标记，窄屏靠 minmax(0,1fr) 收口。 */
.mo-shelf-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.mo-shelf-list .mo-cover-card {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  column-gap: 12px;
  row-gap: 2px;
  align-items: center;
  min-width: 0;
  padding: 10px 6px;
  border-bottom: 1px solid var(--mo-line);
  contain-intrinsic-size: auto 96px;
}
.mo-shelf-list .mo-cover {
  grid-column: 1;
  grid-row: 1 / 6;
  align-self: start;
  width: 44px;
  height: 58px;
  aspect-ratio: auto;
  border-radius: 4px;
}
.mo-shelf-list .mo-cover-glyph {
  font-size: 20px;
}
.mo-shelf-list .mo-cover-badge {
  display: none;
}
.mo-shelf-list .mo-cover-name,
.mo-shelf-list .mo-cover-meta,
.mo-shelf-list .mo-cover-progress,
.mo-shelf-list .mo-cover-status,
.mo-shelf-list .mo-cover-tags {
  grid-column: 2;
  min-width: 0;
}
.mo-shelf-list .mo-cover-name {
  margin-top: 0;
  min-height: 0;
  display: block;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.mo-shelf-list .mo-cover-tags {
  min-height: 0;
}
@media (max-width: 720px) {
  .mo-skin-btn {
    min-height: 40px;
  }
}
.mo-searchbar {
  display: flex;
  gap: 10px;
  margin-bottom: 18px;
}
.mo-searchbar input {
  flex: 1;
  padding: 11px 14px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: var(--mo-paper-2);
  color: inherit;
  font: inherit;
}
.mo-search-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin: -6px 0 12px;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-history {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0 0 16px;
  font-size: 12px;
}
.mo-chip {
  padding: 4px 10px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: var(--mo-paper-2);
  color: var(--mo-ink-2);
  font: inherit;
  cursor: pointer;
}
.mo-chip:hover {
  border-color: var(--mo-accent);
  color: var(--mo-accent);
}
.mo-results {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--mo-line);
}
.mo-result {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 4px;
  border: 0;
  border-bottom: 1px solid var(--mo-line);
  background: none;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.mo-result:hover {
  background: rgba(61, 107, 83, 0.04);
}
.mo-result-cover {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 56px;
  flex-shrink: 0;
  border-radius: 3px;
  overflow: hidden;
  color: rgba(255, 251, 240, 0.9);
  font: 600 18px/1 'Songti SC', serif;
}
.mo-result-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mo-result-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.mo-result-name {
  font-weight: 600;
  font-size: 15px;
}
.mo-result-arrow {
  margin-left: auto;
  color: var(--mo-ink-3);
  font-size: 20px;
}
.mo-errors {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px dashed var(--mo-line);
}
.mo-failure-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.mo-failure-head p {
  margin: 0;
}
.mo-errors p {
  overflow-wrap: anywhere;
}
.mo-failure-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 8px 0 0;
  padding-left: 18px;
  overflow-wrap: anywhere;
}
.mo-explore-section {
  padding-top: 14px;
}
.mo-explore-section:first-child {
  padding-top: 0;
}
.mo-explore-section-title {
  margin: 0;
  font: 600 13px/1.4 -apple-system, 'Noto Sans SC', 'PingFang SC', sans-serif;
  color: var(--mo-ink-3);
  letter-spacing: 0.04em;
}
.mo-explore-group {
  padding: 12px 0;
  border-bottom: 1px solid var(--mo-line);
}
.mo-explore-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 8px;
}
.mo-explore-head h3 {
  margin: 0;
  font: 600 16px/1.3 'Songti SC', 'Noto Serif SC', serif;
}
.mo-explore-head .muted {
  margin-left: auto;
}
.mo-explore-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.mo-chip.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent-soft);
  color: var(--mo-accent);
}
.mo-explore-error {
  margin: 4px 0;
  color: #a33;
}
.mo-explore-result {
  margin-top: 22px;
}
.mo-explore-more {
  display: flex;
  justify-content: center;
  margin: 16px 0;
}
.mo-explore-note {
  margin: 10px 0;
  text-align: center;
}
.mo-back {
  border: 0;
  background: none;
  padding: 4px 0;
  color: var(--mo-ink-2);
  cursor: pointer;
  font-size: 13px;
}
.mo-hero {
  display: flex;
  gap: 22px;
  margin: 10px 0 20px;
}
.mo-hero-cover {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 118px;
  height: 158px;
  flex-shrink: 0;
  border-radius: 5px;
  overflow: hidden;
  color: rgba(255, 251, 240, 0.9);
  font: 700 40px/1 'Songti SC', serif;
  box-shadow: 0 10px 24px rgba(60, 50, 30, 0.2);
}
.mo-hero-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mo-hero-main {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  min-width: 0;
}
.mo-hero-main h2 {
  margin: 0 0 4px;
  font: 700 27px/1.25 'Songti SC', 'Noto Serif SC', serif;
  letter-spacing: 0.03em;
}
.mo-hero-main p {
  margin: 0;
}
.mo-hero-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
}
.mo-btn {
  padding: 8px 16px;
  border: 1px solid var(--mo-line);
  border-radius: 6px;
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.mo-btn.primary {
  border-color: var(--mo-accent);
  background: var(--mo-accent);
  color: #f6f2e6;
}
.mo-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.mo-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--mo-accent-soft);
  color: var(--mo-accent);
  font-size: 11px;
}
.mo-tag.soft {
  background: transparent;
  border: 1px solid var(--mo-line);
  color: var(--mo-ink-2);
}
.mo-score {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--mo-accent-soft);
  color: var(--mo-accent);
  font-size: 12px;
}
.mo-group-input {
  width: 80px;
  padding: 5px 8px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: transparent;
  color: var(--mo-ink);
  font-size: 12px;
}
.mo-local-pdf-hint {
  margin: 0 0 20px;
  padding: 10px 14px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-accent-soft);
  line-height: 1.8;
}
.mo-intro {
  line-height: 1.9;
  letter-spacing: 0.01em;
  text-align: justify;
  max-width: 720px;
  margin: 0 0 24px;
  color: var(--mo-ink-2);
  white-space: pre-wrap;
  line-height: 1.8;
}
.mo-toc-block {
  border-top: 1px solid var(--mo-line);
  padding-top: 16px;
}
.mo-toc-filter,
.mo-filter {
  width: 180px;
  padding: 6px 10px;
  border: 1px solid var(--mo-line);
  border-radius: 6px;
  background: var(--mo-paper-2);
  color: inherit;
  font: inherit;
  font-size: 12px;
}
.mo-toc-jump {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
}
.mo-toc-jump .mo-toc-jump-input {
  width: 110px;
}
.mo-toc-jump-note {
  color: #a8402e;
  font-size: 12px;
}
@media (max-width: 720px) {
  .mo-toc-jump .mo-toc-jump-input {
    min-height: var(--mo-tap);
    font-size: 16px;
  }
}
.mo-toc {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  columns: 2 260px;
  column-gap: 32px;
}
.mo-toc li {
  break-inside: avoid;
  padding: 2px 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-toc li.volume {
  margin-top: 10px;
  color: var(--mo-ink);
  font-weight: 600;
}
.mo-toc button {
  border: 0;
  background: none;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.mo-toc button:hover {
  color: var(--mo-accent);
}
.mo-card {
  margin-bottom: 22px;
  padding: 16px 18px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2);
}
.mo-card-title {
  margin: 0 0 10px;
  font: 600 16px/1.3 'Songti SC', 'Noto Serif SC', serif;
}
/* 存储页：分项与按书明细用网格对齐，窄屏自动折行。 */
.mo-storage-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
  margin: 8px 0 0;
}
.mo-storage-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mo-storage-item strong {
  font-size: 15px;
}
.mo-storage-book {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--mo-line);
}
.mo-storage-name {
  flex: 1 1 160px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.mo-card-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}
.mo-card-head .mo-card-title {
  margin: 0;
}
.mo-card-head .mo-filter {
  margin-left: auto;
}
/* 「我的」：统计大数、7 天柱状（原生 div 手绘，不引图表库）与按书排行。 */
.mo-stat-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 14px;
}
.mo-stat-big {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mo-stat-big strong {
  font: 700 24px/1.25 'Songti SC', 'Noto Serif SC', serif;
  overflow-wrap: anywhere;
}
.mo-bars {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 8px;
  margin-top: 6px;
}
.mo-bar-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.mo-bar-value {
  max-width: 100%;
  font-size: 11px;
  color: var(--mo-ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo-bars .mo-bar-track {
  display: flex;
  align-items: flex-end;
  width: 100%;
  max-width: 34px;
  height: 90px;
  border-radius: 4px;
  background: var(--mo-line);
}
.mo-bar {
  width: 100%;
  border-radius: 4px;
  background: var(--mo-accent);
}
.mo-bar-label {
  font-size: 11px;
  color: var(--mo-ink-3);
  white-space: nowrap;
}
.mo-rank {
  margin: 0;
  padding: 0;
  list-style: none;
}
.mo-rank-item {
  padding: 8px 0;
  border-top: 1px solid var(--mo-line);
}
.mo-rank-item:first-child {
  border-top: 0;
}
.mo-rank-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}
.mo-rank-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.mo-rank-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-top: 2px;
  font-size: 12px;
  color: var(--mo-ink-3);
}
.mo-rank-more {
  margin-top: 10px;
}
.mo-about {
  margin: 10px 0 0;
  overflow-wrap: anywhere;
}
.mo-stats-error p {
  margin: 0 0 8px;
}
.mo-source-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
}
.mo-source-tools .mo-filter {
  flex: 1 1 220px;
  width: auto;
}
.mo-select {
  width: auto;
  font-size: 12px;
}
.mo-source-bulk {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin: 2px 0 10px;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-pick {
  accent-color: var(--mo-accent);
}
.mo-tag.warn {
  color: #8a4b1e;
  border-color: #d8b28d;
}
.mo-source-online {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin: 2px 0 10px;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-check-report {
  margin: 6px 0 10px;
  padding: 10px 12px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-check-report p {
  margin: 0;
}
.mo-check-report ul {
  margin: 6px 0 0;
  padding-left: 18px;
}
.mo-pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 12px;
}
.mo-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0;
}
.mo-log-message {
  flex: 1 1 100%;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  font-family: var(--mo-mono);
  font-size: 12px;
  line-height: 1.5;
}
.mo-row input {
  flex: 1;
  min-width: 120px;
}
input,
textarea,
select {
  box-sizing: border-box;
  padding: 7px 9px;
  border: 1px solid var(--mo-line);
  border-radius: 6px;
  background: var(--mo-paper-2);
  color: inherit;
  font: inherit;
  font-size: 13px;
}
textarea {
  width: 100%;
  resize: vertical;
}
.mo-file {
  display: inline-flex;
  cursor: pointer;
}
.mo-file input {
  display: none;
}
.mo-sources {
  list-style: none;
  margin: 0;
  padding: 0;
}
.mo-sources li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 2px;
  border-bottom: 1px solid var(--mo-line);
}
.mo-sources li:last-child {
  border-bottom: 0;
}
.mo-source-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.mo-form-row {
  display: flex;
  gap: 10px;
  align-items: center;
  margin: 10px 0;
}
.mo-form-row span {
  width: 132px;
  flex-shrink: 0;
  color: var(--mo-muted);
  font-size: 14px;
}
.mo-form-row input {
  flex: 1;
  padding: 6px 9px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 14px;
}
.mo-switch {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.mo-switch input {
  width: auto;
  flex-shrink: 0;
  accent-color: var(--mo-accent);
}
.mo-source-name {
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
}
.mo-switch-caption {
  flex: none;
  color: var(--mo-ink-3);
  font-size: 11px;
}
.mo-url {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: var(--mo-ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-json {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
}
.mo-debug {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--mo-line);
}
.mo-debug-report {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}
.mo-debug-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.mo-debug-tag {
  padding: 0 6px;
  border: 1px solid var(--mo-line);
  border-radius: 4px;
  font-size: 11px;
}
.mo-debug-tag.bad {
  font-weight: 600;
}
.mo-debug-line {
  display: flex;
  gap: 8px;
  align-items: baseline;
}
.mo-debug-key {
  flex: 0 0 auto;
  color: var(--mo-ink-2);
}
.mo-debug-url {
  font-size: 11px;
  word-break: break-all;
}
.mo-debug-fold, .mo-debug-error {
  padding: 6px 8px;
  border: 1px solid var(--mo-line);
  border-radius: 6px;
}
.mo-debug-fold > summary {
  cursor: pointer;
}
.mo-debug-fail {
  margin: 0 0 4px;
  font-weight: 600;
}
.mo-debug-error-msg {
  margin: 0;
  word-break: break-all;
}
.mo-debug-pre {
  margin: 6px 0 0;
  max-height: 240px;
  overflow: auto;
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-all;
}

/* 字典规则 */
.mo-btn.tiny {
  padding: 3px 9px;
  font-size: 12px;
}
.mo-dict-actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
.mo-dict-list {
  margin: 4px 0 10px;
}
.mo-dict-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 7px 2px;
  border-bottom: 1px solid var(--mo-line);
}
.mo-dict-row:last-child {
  border-bottom: 0;
}
.mo-dict-row .mo-url {
  flex: 1 1 180px;
}
.mo-dict-trial {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--mo-line);
}
.mo-dict-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 6px 0 8px;
}
.mo-dict-tabs button {
  padding: 4px 12px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: var(--mo-paper);
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.mo-dict-tabs button.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent-soft);
  color: var(--mo-accent);
}
.mo-dict-fail {
  margin-left: 5px;
  color: #a8402e;
  font-size: 11px;
}
.mo-dict-result {
  padding: 10px 12px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: var(--mo-paper);
}
.mo-dict-text {
  margin: 0 0 8px;
  max-height: 280px;
  overflow: auto;
  font: 13px/1.8 -apple-system, 'Noto Sans SC', 'PingFang SC', sans-serif;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.mo-reader-dict .mo-dict-line {
  margin: 4px 0 10px;
  overflow-wrap: anywhere;
}
.mo-reader-dict .mo-dict-text {
  max-height: 180px;
}

/* 书内搜索 */
.mo-search-list {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
}
.mo-search-list li + li {
  border-top: 1px solid var(--mo-line);
}
.mo-search-item {
  display: block;
  width: 100%;
  padding: 10px 2px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.mo-search-title {
  font-size: 14px;
}
.mo-search-count {
  margin-left: 8px;
  color: var(--mo-accent);
  font-size: 12px;
}
.mo-search-snippet {
  display: block;
  margin-top: 4px;
  color: var(--mo-ink-2);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.mo-search-hint {
  margin: 8px 0 0;
  font-size: 12px;
}
.mo-search-errors {
  margin-top: 10px;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-search-errors summary {
  cursor: pointer;
}
.mo-search-errors p {
  margin: 4px 0 0;
}
.mo-media-notice {
  position: absolute;
  top: 12px;
  left: 50%;
  z-index: 5;
  transform: translateX(-50%);
  max-width: 82%;
  margin: 0;
  padding: 8px 14px;
  border-radius: 8px;
  background: rgba(20, 21, 24, 0.86);
  color: #d8d4c8;
  font-size: 13px;
  line-height: 1.5;
  text-align: center;
}
.mo-media-retry {
  margin-left: 8px;
  padding: 2px 8px;
  border: 1px solid currentColor;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.mo-media-retry:disabled {
  opacity: 0.6;
  cursor: default;
}
.mo-reader-hint {
  position: absolute;
  left: 50%;
  bottom: calc(84px + var(--mo-safe-bottom));
  transform: translateX(-50%);
  max-width: 82%;
  padding: 8px 14px;
  border-radius: 8px;
  background: rgba(20, 21, 24, 0.86);
  color: #d8d4c8;
  font-size: 13px;
  line-height: 1.5;
  text-align: center;
  z-index: 5;
  pointer-events: none;
}
.mo-chapter-edit {
  width: min(96vw, 760px);
  max-height: 88vh;
}
.mo-chapter-edit-title {
  display: flex;
  align-items: center;
  gap: 10px;
}
.mo-chapter-edit-title .mo-filter {
  flex: 1;
}
.mo-chapter-edit-text {
  box-sizing: border-box;
  width: 100%;
  min-height: 46vh;
  padding: 12px;
  resize: vertical;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.7;
}
.mo-toc-edit-input {
  flex: 1;
  min-width: 0;
}
.mo-toc-edit-btn {
  margin-left: auto;
}
.mo-drawer-list li {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mo-auto-page {
  position: absolute;
  left: 50%;
  bottom: calc(12px + var(--mo-safe-bottom));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  max-width: min(94vw, 760px);
  padding: 6px 10px;
  border-radius: 999px;
  background: rgba(20, 21, 24, 0.86);
  color: #d8d4c8;
  font-size: 12px;
  z-index: 6;
}
.mo-auto-page-notice {
  max-width: 42vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #e6a23c;
}
.mo-auto-page .mo-btn.tiny {
  padding: 2px 8px;
  font-size: 12px;
}
.mo-auto-page .mo-speech-stop {
  font-size: 12px;
  padding: 2px 4px;
  min-height: 0;
}

.mo-auto-page .mo-speech-stop-minutes {
  width: 64px;
  font-size: 12px;
  padding: 2px 4px;
  min-height: 0;
}

/* 阅读页 */
.mo-reading-mode {
  background: #141518;
}
/* 阅读模式把宿主给面板留的顶部空白收掉，正文顶到屏幕最上（#194）。
   宿主只在窄屏留这段空白，实测 48px，由 syncHostInset 写进变量。 */
/* #196：宿主的 mainPanel 在窄屏给业务面板留了 48px 顶部 padding，
   露出来就是一条白边。这里只对装着墨读的那个面板把它清掉。 */
[class*="mainPanel"]:has(.mo-reader-host) {
  padding-top: 0 !important;
}
/* 阅读页里收起宿主的悬浮「打开侧栏」按钮，避免压在正文第一行上（#196）。 */
html.mo-reading button[aria-label="Open sidebar"] {
  display: none !important;
}
.mo-reader-host:has(.mo-reading-mode) {
  /* 宿主在窄屏给面板留的那 48px 空白，用纸色描上去：
     正文位置一点不动（不挪高度、不挪 padding），只是顶上不再是白色横带。 */
  box-shadow: 0 calc(-1 * var(--mo-host-inset, 0px)) 0 0 var(--mo-bg, #fbf5e9);
  border-radius: var(--mo-host-inset, 0px) var(--mo-host-inset, 0px) 0 0;
}
.mo-reader {
  position: relative;
  height: 100%;
  overflow: hidden;
}
.mo-reader-canvas {
  position: absolute;
  inset: 0;
}
.mo-reader-loading {
  padding: 40px;
  color: #8f897b;
}
/* 原版 PDF 缺失或加载失败时的兜底面板：不白屏，并给文本模式入口。 */
.mo-pdf-unavailable {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  height: 100%;
  padding: 40px 24px;
  color: #d8d4c8;
  text-align: center;
  background: #1b1d22;
}
.mo-pdf-unavailable p {
  margin: 0;
  max-width: 420px;
  line-height: 1.6;
}
.mo-chrome {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;
}
.mo-chrome-top,
.mo-chrome-bottom {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  background: rgba(20, 21, 24, 0.72);
  color: #d8d4c8;
  pointer-events: auto;
  backdrop-filter: blur(6px);
}
.mo-chrome-top {
  padding-top: calc(10px + var(--mo-safe-top));
}
.mo-chrome-top button,
.mo-chrome-bottom button {
  flex-shrink: 0;
  white-space: nowrap;
}
@media (max-width: 430px) {
  .mo-chrome-top,
  .mo-chrome-bottom {
    gap: 4px;
    padding-left: 10px;
    padding-right: 10px;
  }
}
.mo-chrome-title {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  text-align: center;
}
.mo-chrome-title strong {
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo-chrome-title span {
  font-size: 11px;
  color: rgba(216, 212, 200, 0.65);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo-chrome-bottom {
  flex-wrap: wrap;
  justify-content: space-around;
  padding: 12px 14px calc(12px + var(--mo-safe-bottom));
}
.mo-chrome-today {
  font-size: 12px;
  color: rgba(216, 212, 200, 0.75);
  white-space: nowrap;
}
.mo-chrome-btn {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 13px;
  padding: 6px 12px;
  border-radius: 6px;
  cursor: pointer;
}
.mo-chrome-btn:disabled {
  opacity: 0.35;
}
.mo-chrome .mo-icon-btn {
  color: #d8d4c8;
}
/* 手机/平板底栏（#182）：叠加层浮在正文上，不占排版高度，展开时正文不跳。 */
.mo-reader-bars {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;
}
.mo-reader-bar-top,
.mo-reader-bar-bottom {
  display: flex;
  align-items: center;
  gap: 6px;
  /* #193：栏跟纸色同族，不再是一块深色玻璃。 */
  color: var(--mo-rail-text, #2a2620);
  background: color-mix(in srgb, var(--mo-rail-bg, #fbf5e9) 96%, transparent);
  border-bottom: 1px solid var(--mo-rail-line, rgba(42, 38, 32, 0.12));
  box-shadow: 0 6px 18px color-mix(in srgb, var(--mo-rail-text, #2a2620) 6%, transparent);
  backdrop-filter: blur(8px);
  pointer-events: auto;
}
.mo-reader-bar-top {
  min-height: calc(40px + var(--mo-safe-top));
  padding: calc(3px + var(--mo-safe-top)) 10px 3px;
}
.mo-reader-bar-bottom {
  gap: 10px;
  padding: 4px 12px calc(4px + var(--mo-safe-bottom));
  border-bottom: 0;
  border-top: 1px solid var(--mo-rail-line, rgba(42, 38, 32, 0.12));
}
.mo-build-stamp {
  margin-left: 6px;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0;
  opacity: 0.55;
}
.mo-bar-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}
.mo-bar-icon svg {
  width: 22px;
  height: 22px;
}
.mo-bar-title {
  flex: 1;
  min-width: 0;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo-bar-item {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 44px;
  min-height: 44px;
  padding: 2px 6px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.mo-bar-item svg {
  width: 22px;
  height: 22px;
}
.mo-bar-icon:focus-visible,
.mo-bar-item:focus-visible {
  outline: 2px solid #ece7da;
  outline-offset: 2px;
}
.mo-bar-icon:active,
.mo-bar-item:active {
  background: color-mix(in srgb, var(--mo-rail-text, #2a2620) 10%, transparent);
}
.mo-bar-progress {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.mo-bar-track {
  position: relative;
  flex: 1;
  height: 3px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--mo-rail-text, #2a2620) 16%, transparent);
}
.mo-bar-track b {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: var(--mo-bar-fill, 0%);
  border-radius: 3px;
  background: var(--mo-accent, var(--reader-accent, #8c5a3b));
}
/* 轨右端一个圆点，手指拖的时候有落点感。 */
.mo-bar-track b::after {
  content: "";
  position: absolute;
  right: -5px;
  top: 50%;
  width: 10px;
  height: 10px;
  margin-top: -5px;
  border-radius: 50%;
  background: var(--mo-accent, var(--reader-accent, #8c5a3b));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--mo-rail-bg, #fbf5e9) 70%, transparent);
}
.mo-bar-pct {
  min-width: 38px;
  text-align: right;
  font-size: 12px;
  color: var(--mo-muted, #6f6657);
  font-variant-numeric: tabular-nums;
}
/* 电脑右侧工具条（#183）：常驻竖排四图标，随主题取色，悬停加深。 */
.mo-reader.is-desktop-rail {
  /* 工具条悬浮在右侧，正文留出安全边距，末行不被压住。 */
  --mo-rail-safe: 88px;
}
.mo-reader-rail {
  position: absolute;
  top: 50%;
  right: 18px;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  /* 矮窗口（比如 405px 高）里七个按钮放不下时自己滚，别顶出屏幕。 */
  max-height: calc(100% - 28px);
  overflow-y: auto;
  scrollbar-width: none;
  border: 1px solid var(--mo-rail-line, rgba(255, 255, 255, 0.14));
  border-radius: 14px;
  background: color-mix(in srgb, var(--mo-rail-bg, #1b1d22) 92%, transparent);
  color: var(--mo-rail-text, #d8d4c8);
  backdrop-filter: blur(10px);
  transform: translateY(-50%);
}
.mo-reader-rail button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: none;
  color: inherit;
  opacity: 0.72;
  cursor: pointer;
}
.mo-reader-rail button:hover,
.mo-reader-rail button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--mo-rail-text, #d8d4c8) 10%, transparent);
  opacity: 1;
}
.mo-reader-rail button:active {
  background: color-mix(in srgb, var(--mo-rail-text, #d8d4c8) 18%, transparent);
}
.mo-reader-rail button:focus-visible {
  outline: 2px solid var(--mo-rail-text, #d8d4c8);
  outline-offset: 2px;
  opacity: 1;
}
.mo-reader-rail svg {
  width: 20px;
  height: 20px;
}
/* 底边 2px 只读进度线：宽度就是全书百分比，不接收指针事件，拖不动。 */
.mo-reader-rail-progress {
  position: absolute;
  left: 0;
  bottom: 0;
  z-index: 2;
  display: block;
  height: 2px;
  background: var(--mo-rail-text, #d8d4c8);
  opacity: 0.5;
  pointer-events: none;
  transition: width 160ms ease;
}
.mo-sheet-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: flex-end;
  background: rgba(0, 0, 0, 0.35);
  z-index: 3;
}
.mo-sheet {
  width: 100%;
  padding: 18px 22px var(--mo-sheet-pad-bottom);
  border-radius: 14px 14px 0 0;
  background: var(--mo-paper-2);
  color: var(--mo-ink);
}
/* 电脑端「更多」不从底下抽出来，改成贴右侧工具条的抽屉（起点网页版就是右侧抽屉）。 */
.mo-sheet-mask.is-drawer {
  align-items: flex-start;
  justify-content: flex-end;
  /* 起点的浮层只轻压一层，别把正文涂黑。 */
  background: rgba(0, 0, 0, 0.16);
  /* 顶边与触发按钮齐平，右边留出工具条的位置，由 openReaderMore 写进变量。 */
  padding: var(--mo-more-top, 72px) var(--mo-more-right, 84px) 16px 0;
}
.mo-sheet.is-drawer {
  width: 360px;
  max-width: 86vw;
  height: auto;
  max-height: 100%;
  box-sizing: border-box;
  margin: 0;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb, var(--mo-rail-text, var(--mo-ink)) 10%, transparent);
  padding: 14px 14px 10px;
  /* 颜色跟阅读主题走，不套面板的白底。 */
  background: var(--mo-rail-bg, var(--mo-paper));
  color: var(--mo-rail-text, var(--mo-ink));
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.16);
  animation: mo-drawer-in 180ms cubic-bezier(0.22, 0.61, 0.36, 1);
}
@keyframes mo-drawer-in {
  from {
    opacity: 0;
    transform: translateX(18px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
.mo-sheet.is-drawer .mo-more-head {
  border-bottom: 1px solid color-mix(in srgb, var(--mo-rail-text, var(--mo-ink)) 12%, transparent);
  padding-bottom: 8px;
}
.mo-sheet.is-drawer .mo-more-item {
  color: color-mix(in srgb, var(--mo-rail-text, var(--mo-ink)) 62%, transparent);
}
.mo-sheet.is-drawer .mo-more-item:hover,
.mo-sheet.is-drawer .mo-more-item:focus-visible {
  background: color-mix(in srgb, var(--mo-rail-text, var(--mo-ink)) 8%, transparent);
  color: var(--mo-rail-text, var(--mo-ink));
}
.mo-sheet-scroll {
  max-height: 78vh;
  max-height: 78dvh;
  overflow-y: auto;
}
/* 贴着工具条弹出的浮层：高度按遮罩里剩下的空间算，超出就自己滚。 */
.mo-sheet.is-drawer {
  max-height: var(--mo-more-max, 100%);
}
/* 更多面板（#185）：照起点的一排四格图标，居中标题 + 右上角关闭，不要按钮边框。 */
.mo-more-head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 6px 0 12px;
}
.mo-more-head strong {
  font-size: 15px;
  font-weight: 600;
  color: var(--mo-ink);
}
.mo-more-close {
  position: absolute;
  top: -6px;
  right: -8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--mo-muted);
  font-size: 17px;
  cursor: pointer;
}
.mo-more-close:hover {
  background: color-mix(in srgb, var(--mo-ink) 6%, transparent);
  color: var(--mo-ink);
}
.mo-more-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding: 0 0 8px;
}
.mo-more-hint {
  margin: 4px 6px 8px;
  font-size: 12px;
  line-height: 1.5;
}
/* 平板上别把四格拉成一条横带：内容限宽居中，看起来才像一块面板。 */
@media (min-width: 600px) {
  .mo-sheet.mo-reader-more:not(.is-drawer) {
    width: min(100%, 640px);
    margin-inline: auto;
  }
}
/* 抽屉里 3×3 正好摆满九个入口，比两列实在。 */
.mo-sheet.is-drawer .mo-more-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px 0;
  align-content: start;
}
.mo-sheet.is-drawer .mo-more-item {
  /* 贴着 ⋯ 打开时可用高度紧，条目收一点，九项刚好放得下不用滚。 */
  padding: 10px 2px;
}
.mo-more-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  padding: 12px 2px;
  border: 0;
  border-radius: 12px;
  background: none;
  color: var(--mo-ink-2);
  cursor: pointer;
}
.mo-more-item:active,
.mo-more-item.on {
  background: color-mix(in srgb, var(--mo-ink) 6%, transparent);
}
.mo-more-item.on {
  color: var(--mo-accent);
}
.mo-more-item:disabled {
  opacity: 0.38;
  cursor: default;
}
.mo-more-icon {
  width: 24px;
  height: 24px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.mo-more-label {
  font-size: 12px;
  line-height: 1.2;
  white-space: nowrap;
}
.mo-confirm-mask {
  z-index: 6;
}
.mo-confirm-sheet {
  max-width: 520px;
  margin: 0 auto;
}
.mo-confirm-message {
  margin: 0 0 18px;
  color: var(--mo-ink-2);
  font-size: 14px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.mo-confirm-error {
  margin: -6px 0 14px;
  color: #a8402e;
  font-size: 13px;
}
.mo-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
/* 设置面板：移动端底部、桌面右侧；分区可折叠 */
.mo-settings-mask {
  z-index: 5;
}
.mo-settings-sheet {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mo-settings-sheet:focus-visible {
  outline: 2px solid var(--mo-accent);
  outline-offset: -2px;
}
.mo-settings-today {
  margin: -4px 0 8px;
}
.mo-settings-group {
  border-top: 1px solid var(--mo-line);
  padding: 4px 0;
}
.mo-settings-group > summary {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 6px 0;
  font-size: 14px;
  font-weight: 600;
  list-style: none;
  cursor: pointer;
}
.mo-settings-group > summary::-webkit-details-marker {
  display: none;
}
.mo-settings-group > summary::before {
  content: '▸';
  color: var(--mo-muted);
  font-size: 12px;
}
.mo-settings-group[open] > summary::before {
  content: '▾';
}
.mo-group-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}
.mo-group-bar .muted,
.mo-settings-tip {
  font-size: 12px;
}
.mo-settings-tip {
  margin: 0 0 6px;
}
.mo-scope-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 4px 0 10px;
}
.mo-scope-tabs {
  display: inline-flex;
  overflow: hidden;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
}
.mo-scope-tab {
  min-height: 36px;
  padding: 8px 16px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.mo-scope-tab.on {
  background: var(--mo-accent);
  color: #fff;
}
.mo-scope-tab:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.mo-scope-badge {
  padding: 2px 8px;
  border: 1px solid var(--mo-accent);
  border-radius: 999px;
  color: var(--mo-accent);
  font-size: 12px;
}
.mo-settings-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
  padding: 8px 10px;
  border: 1px solid #d9534f;
  border-radius: 8px;
  font-size: 13px;
}
.mo-settings-sheet .mo-slider,
.mo-settings-sheet .mo-theme-row,
.mo-settings-sheet .mo-switch {
  min-height: 44px;
}
@media (min-width: 721px) {
  .mo-settings-mask {
    justify-content: flex-end;
    align-items: stretch;
  }
  .mo-settings-sheet {
    width: 420px;
    max-width: 92vw;
    height: 100%;
    max-height: none;
    border-radius: 14px 0 0 14px;
    padding-bottom: 26px;
  }
}
@media (max-width: 720px) {
  .mo-settings-sheet {
    max-height: 82vh;
    max-height: 82dvh;
  }
  .mo-settings-sheet .mo-slider input,
  .mo-settings-sheet .mo-theme-row button,
  .mo-settings-sheet .mo-theme-row select,
  .mo-settings-sheet .mo-input {
    min-height: 44px;
  }
  .mo-settings-sheet .mo-input {
    font-size: 16px;
  }
  .mo-head {
    gap: 10px;
    padding: 10px 14px 8px;
  }
  .mo-brand-en {
    display: none;
  }
  .mo-icon-btn {
    width: 44px;
    height: 44px;
    flex-shrink: 0;
  }
  .mo-btn,
  .mo-skin-btn,
  .mo-chip {
    min-height: var(--mo-tap);
  }
  .mo-chrome-btn {
    min-width: var(--mo-tap);
    min-height: var(--mo-tap);
    padding: 10px 12px;
  }
  .mo-toc button {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--mo-tap);
  }
  .mo-bookmark-jump {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    min-height: var(--mo-tap);
    padding: 6px 4px;
  }
  .mo-drawer-list li {
    padding: 0;
  }
  .mo-drawer-list li.volume {
    padding: 10px 0 4px;
  }
  .mo-drawer-list button {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--mo-tap);
  }
  .mo-chip {
    display: inline-flex;
    align-items: center;
  }
  .mo-sources li {
    flex-wrap: wrap;
  }
  .mo-sources li .mo-switch {
    flex: 1 1 200px;
    min-height: var(--mo-tap);
  }
  .mo-sources li .mo-btn.tiny {
    min-height: var(--mo-tap);
  }
  .mo-source-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .mo-status {
    font-size: 11px;
    line-height: 1.45;
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
  }
  .mo-nav {
    padding: 0 10px;
    gap: 2px 8px;
  }
  .mo-nav button {
    min-width: 44px;
    min-height: 44px;
    padding: 12px 4px;
    font-size: 13px;
    text-align: center;
  }
  .mo-section-head {
    flex-wrap: wrap;
  }
  .mo-bars .mo-bar-track {
    height: 70px;
  }
  .mo-bar-value {
    display: none;
  }
  .mo-chrome-today {
    width: 100%;
    text-align: center;
  }
}
.mo-switch-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 14px;
  min-height: 200px;
}
@media (max-width: 720px) {
  .mo-switch-body {
    grid-template-columns: minmax(0, 1fr);
  }
}
.mo-switch-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 320px;
  overflow-y: auto;
}
.mo-switch-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.mo-switch-row:hover {
  border-color: var(--mo-accent);
}
.mo-switch-row.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent-soft);
}
.mo-switch-title {
  font-weight: 600;
}
.mo-switch-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 2px;
}
.mo-switch-preview {
  min-width: 0;
}
.mo-switch-preview h3 {
  margin: 0 0 4px;
  font-size: 16px;
}
.mo-switch-intro {
  max-height: 72px;
  overflow-y: auto;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-switch-toc {
  max-height: 140px;
  margin: 4px 0 0;
  padding-left: 18px;
  overflow-y: auto;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo-shelf-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 4px 0 18px;
}
.mo-shelf-groups button {
  padding: 5px 12px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: transparent;
  color: var(--mo-ink-2);
  font-size: 12px;
  cursor: pointer;
}
.mo-shelf-groups button.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent-soft);
  color: var(--mo-accent);
}
.mo-sheet-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.mo-sheet-head strong {
  flex: 1;
  font: 600 16px/1.3 'Songti SC', 'Noto Serif SC', serif;
}
.mo-slider {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 12px 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-slider input {
  flex: 1;
  accent-color: var(--mo-accent);
}
.mo-slider b {
  width: 32px;
  text-align: right;
  color: var(--mo-ink);
  font-weight: 500;
}
.mo-theme-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 0 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-theme-row > span {
  flex: 0 0 auto;
  width: auto;
  min-width: 34px;
  white-space: nowrap;
}
.mo-preset-row {
  flex-wrap: nowrap;
  gap: 6px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}
.mo-preset-row::-webkit-scrollbar {
  display: none;
}
.mo-preset-row button {
  padding: 6px 8px;
  font-size: 12px;
  white-space: nowrap;
}
.mo-theme-row button {
  padding: 6px 16px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.mo-theme-row button.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent);
  color: #f6f2e6;
}
.mo-theme-row .mo-select {
  min-width: 130px;
}
.mo-theme-wrap {
  flex-wrap: wrap;
}
.mo-tip-row {
  flex-wrap: wrap;
}
.mo-tip-row .mo-select {
  min-width: 96px;
  max-width: 132px;
}
.mo-menu-row {
  flex-wrap: wrap;
}
.mo-menu-order {
  display: flex;
  align-items: center;
  gap: 2px;
}
.mo-menu-order .mo-icon-btn {
  width: 24px;
  height: 24px;
  font-size: 12px;
}
.mo-menu-order .mo-switch {
  white-space: nowrap;
}
.mo-theme-editor {
  margin: 12px 0 0 44px;
  padding: 12px;
  border: 1px solid var(--mo-line);
  border-radius: 12px;
  background: var(--mo-paper-2);
}
.mo-theme-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  font-size: 14px;
}
.mo-theme-field {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-theme-field > span {
  width: 34px;
}
.mo-theme-field .mo-input {
  flex: 1;
}
.mo-color-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 10px 0;
}
.mo-color-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-color-field input[type='color'] {
  width: 42px;
  height: 28px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.mo-theme-editor-actions {
  display: flex;
  gap: 10px;
  margin-top: 10px;
}
.mo-font-upload {
  padding: 6px 14px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  cursor: pointer;
  font-size: 13px;
}
.mo-font-upload input {
  display: none;
}
.mo-font-list {
  margin: 8px 0 0 44px;
  border-top: 1px solid var(--mo-line);
}
.mo-font-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid var(--mo-line);
  font-size: 13px;
}
.mo-font-item span {
  flex: 1;
  color: var(--mo-ink);
}
.mo-font-item small {
  color: var(--mo-ink-2);
}
.mo-font-status {
  margin: 8px 0 0 44px;
  font-size: 12px;
  color: var(--mo-ink-2);
}
.mo-replace-rule {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 4px 0;
}
.mo-replace-output {
  max-height: 220px;
  overflow: auto;
  white-space: pre-wrap;
  font-size: 13px;
  padding: 8px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.05);
}
.mo-replace-rule .mo-input {
  flex: 1;
  min-width: 120px;
}
.mo-tts-rule {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 0;
  border-top: 1px dashed rgba(148, 152, 160, 0.28);
}
.mo-tts-rule .mo-input {
  min-width: 0;
}

.mo-bookmarks {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mo-bookmarks li {
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px dashed var(--mo-line);
}
.mo-bookmark-jump {
  flex: 1;
  text-align: left;
  border: 0;
  background: transparent;
  color: var(--mo-ink);
  padding: 10px 4px;
  cursor: pointer;
}

.mo-drawer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(420px, 88vw);
  padding: 18px 20px var(--mo-drawer-pad-bottom);
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  box-shadow: -16px 0 40px rgba(0, 0, 0, 0.24);
  z-index: 4;
  display: flex;
  flex-direction: column;
}
.mo-drawer-list {
  flex: 1;
  overflow: auto;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.mo-drawer-list li {
  padding: 3px 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-drawer-list li.volume {
  margin-top: 10px;
  color: var(--mo-ink);
  font-weight: 600;
}
.mo-drawer-list li.on button {
  color: var(--mo-accent);
  font-weight: 600;
}
.mo-drawer-list button {
  border: 0;
  background: none;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.mo-fade-enter-active,
.mo-fade-leave-active {
  transition: opacity 0.16s ease;
}
.mo-fade-enter-from,
.mo-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .mo-fade-enter-active,
  .mo-fade-leave-active,
  .mo-sheet,
  .mo-drawer,
  .mo-reader-hint,
  .mo-auto-page,
  .mo-cover {
    transition: none !important;
  }
}
.mo-note-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}
.mo-note-form textarea {
  width: 100%;
  min-height: 72px;
  resize: vertical;
  border: 1px solid rgba(0, 0, 0, 0.14);
  border-radius: 8px;
  padding: 8px 10px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: 1.7;
}
.mo-note-actions {
  display: flex;
  gap: 8px;
}
.mo-underline-lines {
  list-style: none;
  margin: 0 0 12px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 46vh;
  overflow: auto;
}
.mo-underline-lines label {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  line-height: 1.7;
  font-size: 14px;
}
.mo-articles {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mo-articles li {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
}
.mo-article-title {
  border: 0;
  background: none;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.mo-articles li .mo-article-title {
  flex: 1;
  min-width: 0;
}
.mo-articles li.read {
  opacity: 0.62;
}
.mo-star {
  border: 0;
  background: none;
  padding: 0;
  color: var(--mo-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.mo-star.on {
  color: #d99a1b;
}
.mo-rss-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 12px;
}
.mo-rss-groups button {
  border: 1px solid var(--mo-line);
  background: transparent;
  color: inherit;
  border-radius: 999px;
  padding: 4px 11px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.mo-rss-groups button.on {
  border-color: var(--mo-accent);
  color: var(--mo-accent);
  background: var(--mo-accent-soft, rgba(0, 0, 0, 0.05));
}
.mo-rss-tools {
  margin: 8px 0;
}
.mo-rss-tools select,
.mo-rss-tools input {
  flex: 1;
  min-width: 0;
  padding: 6px 9px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
}
.mo-unread {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--mo-accent);
  color: #fff;
  font-size: 11px;
  line-height: 20px;
  text-align: center;
}
.mo-rss-group-panel {
  margin: 8px 0;
  padding: 8px 0;
  border-top: 1px solid var(--mo-line);
  border-bottom: 1px solid var(--mo-line);
}
.mo-rss-group-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 0;
}
.mo-rss-group-row strong {
  flex: 0 0 auto;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-rss-group-row input {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
}
.mo-btn.small {
  padding: 4px 9px;
  font-size: 12px;
}
.mo-article-body {
  white-space: pre-wrap;
  line-height: 1.9;
  font-size: 15px;
}
.mo-download {
  margin: 16px 0 4px;
  padding: 14px 16px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
}
.mo-download-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.mo-download-head h3 {
  margin: 0;
  font: 600 15px/1.3 'Songti SC', 'Noto Serif SC', serif;
}
.mo-download-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0 0 10px;
  font-size: 13px;
}
/* 章节正文加载失败：浮在正文上方、避开阅读顶栏，上一次已渲染的内容保持可见。 */
.mo-reader-chapter-error {
  position: absolute;
  top: calc(60px + var(--mo-safe-top));
  left: 50%;
  z-index: 6;
  box-sizing: border-box;
  width: min(92%, 520px);
  max-height: calc(100% - 72px - var(--mo-safe-top));
  margin: 0;
  overflow-y: auto;
  transform: translateX(-50%);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
}
.mo-download-scope {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}
.mo-download-scope label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.mo-download-scope input[type='number'] {
  width: 64px;
  padding: 4px 6px;
  border: 1px solid var(--mo-line);
  border-radius: 6px;
  background: var(--mo-paper);
  color: inherit;
  font: inherit;
}
.mo-download-progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 10px 0 0;
  font-size: 13px;
}
.mo-download-bar {
  flex: 1 1 120px;
  min-width: 120px;
  height: 6px;
  border-radius: 999px;
  background: var(--mo-line);
  overflow: hidden;
}
.mo-download-bar > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--mo-accent);
}
/* 备份卡片：元信息一行、进度条独占一行，窄屏也不会挤在一起。 */
.mo-backup-progress {
  margin: 10px 0 0;
  font-size: 13px;
}
.mo-backup-progress .mo-download-bar {
  display: block;
  width: 100%;
  margin-top: 6px;
}
/* 导入预览：分项计数两列对齐，长文案自动折行。 */
.mo-import-list {
  list-style: none;
  margin: 10px 0;
  padding: 0;
}
.mo-import-list li {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  padding: 4px 0;
  border-bottom: 1px solid var(--mo-line);
  font-size: 13px;
}
.mo-import-list li:last-child {
  border-bottom: 0;
}
.mo-profile .mo-card p.muted {
  margin: 6px 0;
  line-height: 1.6;
}
@media (max-width: 720px) {
  .mo-profile .mo-card .mo-btn {
    min-height: 44px;
  }
}
/* WebDAV 卡片（#131）：表单单列栅格，窄屏按钮自动折行，输入框保持 44px 点击高度。 */
.mo-webdav-form {
  display: grid;
  gap: 10px;
  margin: 10px 0;
}
.mo-webdav-field {
  display: grid;
  gap: 4px;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-webdav-field input {
  width: 100%;
  min-width: 0;
}
.mo-webdav-allow {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0;
  font-size: 13px;
  color: var(--mo-ink-2);
  cursor: pointer;
}
.mo-webdav-allow input {
  accent-color: var(--mo-accent);
}
.mo-webdav-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
/* WebDAV 上传与取回（#133）：与配置表单隔开，文件名输入与按钮同一行，窄屏折行。 */
.mo-webdav-transfer {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--mo-line);
}
.mo-webdav-subtitle {
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 600;
}
.mo-webdav-file {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
  margin: 8px 0;
}
.mo-webdav-file .mo-webdav-field {
  flex: 1 1 220px;
  min-width: 0;
}
@media (max-width: 720px) {
  .mo-webdav-field input {
    min-height: 44px;
    font-size: 16px;
  }
  .mo-webdav-allow {
    min-height: 44px;
  }
  .mo-webdav-file .mo-btn {
    flex: 1 1 100%;
  }
}
.mo-download-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.mo-export-font {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}


.mo-import-more { flex-wrap: wrap; }
.mo-import-more .mo-group-input { min-width: 220px; flex: 1; }
.mo-import-report { margin: 8px 0; font-size: 13px; }
.mo-import-errors { margin: 6px 0 0; padding-left: 18px; max-height: 160px; overflow: auto; }
.mo-import-rules { margin: 10px 0; border-top: 1px solid var(--mo-line, rgba(128, 128, 128, 0.25)); padding-top: 8px; }
.mo-import-rules summary { cursor: pointer; font-weight: 600; }
.mo-import-sample { width: 100%; box-sizing: border-box; margin: 6px 0; resize: vertical; font: inherit; }
.mo-rule-row { display: flex; gap: 6px; align-items: center; margin: 4px 0; flex-wrap: wrap; }
.mo-rule-row .mo-group-input { width: 110px; }
.mo-rule-pattern { flex: 1; min-width: 180px; }
.mo-rule-flags { width: 48px; }
.mo-rule-enabled { display: inline-flex; gap: 4px; align-items: center; font-size: 13px; }
.mo-rule-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
.mo-rule-preview { margin-top: 8px; font-size: 13px; max-height: 220px; overflow: auto; }
.mo-rule-preview ol { margin: 4px 0; padding-left: 22px; }

.mo-group-manager { margin: 10px 0 16px; border-top: 1px solid var(--line); padding-top: 10px; }
.mo-group-manager summary { cursor: pointer; font-size: 13px; color: var(--muted); }
.mo-group-manage-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.mo-group-manage-row .mo-group-input { flex: 1; min-width: 140px; }
.mo-sheet .mo-form-row { display: grid; gap: 4px; margin: 10px 0; }
.mo-sheet .mo-form-row span { font-size: 12px; color: var(--muted); }
.mo-sheet textarea { width: 100%; resize: vertical; }
.mo-qr-video { width: 100%; max-height: 320px; background: #111; border-radius: 10px; object-fit: cover; }
.mo-qr-canvas { display: none; }
.mo-source-group-manager { margin: 10px 0; border-top: 1px solid var(--line); padding-top: 10px; }
.mo-source-group-manager summary { cursor: pointer; font-size: 13px; color: var(--muted); }
.mo-source-js { margin-top: 10px; }
.mo-source-js summary { cursor: pointer; font-size: 13px; color: var(--muted); }
.mo-source-js textarea { width: 100%; margin-top: 6px; }
.mo-reader-bg { position: absolute; inset: -8px; background-size: cover; background-position: center; opacity: 0.62; pointer-events: none; z-index: 0; transition: opacity 160ms ease; }
.mo-reader-contrast { position: relative; z-index: 5; margin: 0; padding: 6px 12px; font-size: 12px; color: #8a5a1f; background: rgba(255, 244, 220, 0.94); border-bottom: 1px solid rgba(138, 90, 31, 0.18); }
.mo-pinyin rt { font-size: 0.52em; color: var(--mo-muted); font-weight: 400; letter-spacing: 0; }

/* ==========================================================================
   v3 纸书深化 · 全站视觉层
   暖纸底、宋体标题、墨绿强调、发丝线、克制的层级。
   ========================================================================== */
.mo {
  --mo-paper: #fbfbf8;
  --mo-paper-2: #ffffff;
  --mo-paper-3: #f1efe9;
  --mo-ink: #171717;
  --mo-ink-2: #4f4f4a;
  --mo-ink-3: #6b6b65;
  --mo-line: #e6e4dd;
  --mo-line-strong: #d6d2c7;
  --mo-accent: #c8452d;
  --mo-accent-ink: #a83622;
  --mo-accent-soft: #f7e9e5;
  --mo-danger: #b33a2a;
  --mo-serif: 'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', serif;
  --mo-sans: -apple-system, BlinkMacSystemFont, 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  --mo-mono: 'JetBrains Mono', 'SFMono-Regular', ui-monospace, Menlo, monospace;
  --mo-radius: 12px;
  --mo-radius-sm: 8px;
  --mo-shadow: 0 1px 0 rgba(23, 23, 23, 0.03), 0 14px 34px -28px rgba(23, 23, 23, 0.35);
  --mo-head-h: 58px;
  font: 15px/1.7 var(--mo-sans);
  color: var(--mo-ink);
  background: var(--mo-paper);
}
.mo ::selection {
  background: #d8e4d5;
  color: var(--mo-ink);
}
.mo .mo-pane {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: 26px 28px 64px;
}
.mo .muted {
  color: var(--mo-ink-2);
  font-size: 12.5px;
}

/* ---------- 顶栏 ---------- */
.mo header.mo-head {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 10px 20px 10px calc(20px + var(--mo-host-lead, 0px));
  border-bottom: 1px solid var(--mo-line);
  background: var(--mo-paper);
  position: relative;
  z-index: 6;
}
.mo .mo-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
}
.mo .mo-brand-mark {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: var(--mo-ink);
  color: var(--mo-paper);
  font: 700 17px/1 var(--mo-serif);
  box-shadow: none;
}
.mo .mo-brand-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.mo .mo-brand-cn {
  font: 700 20px/1.05 var(--mo-serif);
  letter-spacing: 0.16em;
}
.mo .mo-brand-en {
  font: 500 8px/1 var(--mo-sans);
  letter-spacing: 0.22em;
  color: var(--mo-ink-3);
  text-transform: uppercase;
}
.mo .mo-fold-summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  cursor: pointer;
}
.mo .mo-fold-summary .mo-fold-title {
  flex: none;
  white-space: nowrap;
}
.mo .mo-fold-summary .mo-fold-hint {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}
@media (max-width: 520px) {
  .mo .mo-hero-record {
    flex-direction: column;
    gap: 2px;
  }
  .mo .mo-hero-record span + span::before {
    display: none;
  }
}
.mo .mo-brand .mo-brand-icon {
  display: none;
  width: 21px;
  height: 21px;
  flex: none;
  color: var(--mo-accent);
}
.mo .mo-nav {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
}
.mo .mo-body {
  min-width: 0;
}
.mo .mo-body:not(.mo-body-reader) {
  overflow-x: clip;
}
.mo .mo-pane,
.mo .mo-pane.mo-profile,
.mo .mo-pane.mo-storage {
  box-sizing: border-box;
  width: 100%;
}
.mo .mo-nav::-webkit-scrollbar {
  display: none;
}
.mo .mo-nav button {
  min-height: 36px;
  padding: 7px 13px;
  border-radius: 999px;
  color: var(--mo-ink-2);
  font-size: 13.5px;
  letter-spacing: 0.02em;
  white-space: nowrap;
  transition: background 140ms ease, color 140ms ease;
}
.mo .mo-nav button:hover {
  background: rgba(53, 99, 76, 0.08);
  color: var(--mo-ink);
}
.mo .mo-nav button.on {
  background: var(--mo-accent);
  color: #f8f4e7;
  font-weight: 600;
}
.mo .mo-nav button.on::after {
  display: none;
}
.mo .mo-head-side {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  min-width: 0;
  margin-left: auto;
}
.mo .mo-brand {
  min-width: 0;
}
.mo .mo-status {
  max-width: 240px;
  text-align: right;
  font-size: 11.5px;
  color: var(--mo-ink-3);
}
.mo .mo-version {
  margin: 0;
  padding: 2px 7px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  font: 500 10px/1.4 var(--mo-mono);
  color: var(--mo-ink-3);
  letter-spacing: 0.02em;
}
.mo .mo-head .mo-icon-btn {
  width: 34px;
  height: 34px;
  border: 1px solid transparent;
}
.mo .mo-head .mo-icon-btn:hover {
  border-color: var(--mo-line);
  background: var(--mo-paper-2);
}

/* ---------- 图标 ---------- */
.mo .mo-i {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  vertical-align: -3px;
}
.mo .mo-sprite {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
}
.mo .mo-btn .mo-i,
.mo .mo-tab .mo-i {
  margin-right: 5px;
}

/* ---------- 页头 ---------- */
.mo .mo-page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin: 2px 0 20px;
}
.mo .mo-page-title {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.mo .mo-kicker {
  margin: 0;
  font: 600 10.5px/1 var(--mo-sans);
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: var(--mo-accent);
}
.mo .mo-page-title h2 {
  margin: 0;
  font: 700 30px/1.2 var(--mo-serif);
  letter-spacing: 0.03em;
}
.mo .mo-page-sub {
  margin: 0;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo .mo-page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

/* ---------- 按钮 / 标签 / 卡片 ---------- */
.mo .mo-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 7px 15px;
  border: 1px solid var(--mo-line-strong);
  border-radius: var(--mo-radius-sm);
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  font: inherit;
  font-size: 13px;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.mo .mo-btn:hover:not(:disabled) {
  border-color: var(--mo-accent);
  color: var(--mo-accent-ink);
  background: #fdfbf4;
}
.mo .mo-btn.primary {
  border-color: var(--mo-accent);
  background: var(--mo-accent);
  color: #f8f4e7;
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.08);
}
.mo .mo-btn.primary:hover:not(:disabled) {
  background: var(--mo-accent-ink);
  border-color: var(--mo-accent-ink);
  color: #fff;
}
.mo .mo-btn.ghost {
  border-color: transparent;
  background: transparent;
  color: var(--mo-ink-2);
}
.mo .mo-btn.ghost:hover:not(:disabled) {
  background: rgba(53, 99, 76, 0.08);
  border-color: transparent;
  color: var(--mo-ink);
}
.mo .mo-btn.danger {
  border-color: rgba(164, 64, 47, 0.4);
  color: var(--mo-danger);
  background: transparent;
}
.mo .mo-btn.danger:hover:not(:disabled) {
  border-color: var(--mo-danger);
  background: rgba(164, 64, 47, 0.07);
  color: var(--mo-danger);
}
.mo .mo-btn.ghost.danger {
  border-color: transparent;
}
.mo .mo-btn.tiny {
  min-height: 30px;
  padding: 4px 10px;
  font-size: 12px;
  border-radius: 7px;
}
.mo .mo-btn.small {
  min-height: 32px;
  padding: 5px 12px;
  font-size: 12.5px;
}
.mo .mo-btn-lg {
  min-height: 44px;
  padding: 0 24px;
  font-size: 15px;
  border-radius: 10px;
  letter-spacing: 0.02em;
}
.mo .mo-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.mo .mo-icon-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: var(--mo-ink-2);
  transition: background 140ms ease, color 140ms ease;
}
.mo .mo-icon-btn:hover {
  background: rgba(35, 33, 28, 0.06);
  color: var(--mo-ink);
}
.mo .mo-icon-btn.tiny {
  width: 26px;
  height: 26px;
  font-size: 13px;
}
.mo .mo-tag {
  padding: 1px 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--mo-accent-soft);
  color: var(--mo-accent-ink);
  font-size: 11px;
  line-height: 1.6;
  letter-spacing: 0.02em;
}
.mo .mo-tag.soft {
  background: transparent;
  border-color: var(--mo-line);
  color: var(--mo-ink-2);
}
.mo .mo-tag.warn {
  background: #f7e9d8;
  color: #8a531f;
}
.mo .mo-card {
  padding: 18px 20px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
}
.mo .mo-card + .mo-card {
  margin-top: 14px;
}
.mo .mo-card-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 10px;
  margin-bottom: 12px;
}
.mo .mo-card-title {
  margin: 0;
  font: 600 17px/1.35 var(--mo-serif);
  letter-spacing: 0.02em;
}
.mo .mo-card-head .muted {
  margin-right: auto;
}
.mo .mo-section-head {
  align-items: baseline;
  gap: 12px;
  margin: 4px 0 16px;
}
.mo .mo-section-head h2 {
  font: 700 26px/1.2 var(--mo-serif);
}
.mo .mo-section-head h3 {
  font: 600 18px/1.3 var(--mo-serif);
}

/* ---------- 工具栏 / 输入 ---------- */
.mo .mo-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 14px;
}
.mo .mo-field {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 36px;
  padding: 0 11px;
  border: 1px solid var(--mo-line-strong);
  border-radius: var(--mo-radius-sm);
  background: var(--mo-paper-2);
  color: var(--mo-ink-3);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.mo .mo-field:focus-within {
  border-color: var(--mo-accent);
  box-shadow: 0 0 0 3px rgba(53, 99, 76, 0.12);
}
.mo .mo-field input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--mo-ink);
  font: inherit;
  font-size: 13.5px;
  padding: 7px 0;
}
.mo .mo-field-search {
  flex: 1 1 220px;
  max-width: 320px;
}
.mo .mo-select,
.mo .mo-input {
  min-height: 36px;
  padding: 6px 30px 6px 11px;
  border: 1px solid var(--mo-line-strong);
  border-radius: var(--mo-radius-sm);
  background-color: var(--mo-paper-2);
  color: var(--mo-ink);
  font: inherit;
  font-size: 13px;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, var(--mo-ink-3) 50%),
    linear-gradient(135deg, var(--mo-ink-3) 50%, transparent 50%);
  background-position: calc(100% - 16px) 50%, calc(100% - 11px) 50%;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
}
.mo .mo-input {
  padding-right: 11px;
  background-image: none;
}
.mo .mo-select.small {
  min-height: 32px;
  font-size: 12.5px;
}
.mo .mo-select:focus-visible,
.mo .mo-input:focus-visible,
.mo .mo-field input:focus-visible {
  outline: 2px solid var(--mo-accent);
  outline-offset: 1px;
}
.mo .mo-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--mo-ink-2);
  white-space: nowrap;
}
.mo .mo-switch input {
  accent-color: var(--mo-accent);
}
.mo .mo-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 14px;
}
.mo .mo-chips button,
.mo .mo-chip {
  min-height: 30px;
  padding: 4px 12px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: transparent;
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: all 140ms ease;
}
.mo .mo-chips button:hover {
  border-color: var(--mo-accent);
  color: var(--mo-accent-ink);
}
.mo .mo-chips button.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent);
  color: #f8f4e7;
}
.mo .mo-tabs {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  margin: 0 0 16px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: var(--mo-paper-3);
}
.mo .mo-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.mo .mo-tabs button.on {
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(35, 33, 28, 0.12);
}
.mo .mo-tab-count {
  font: 500 10.5px/1 var(--mo-mono);
  color: var(--mo-ink-3);
  padding: 2px 5px;
  border-radius: 999px;
  background: rgba(35, 33, 28, 0.06);
}

/* ---------- 折叠区 ---------- */
.mo .mo-fold {
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
  box-shadow: none;
  overflow: visible;
}
.mo .mo-fold + .mo-fold {
  margin-top: 10px;
}
.mo .mo-profile > .mo-fold {
  margin-top: 14px;
}
.mo .mo-profile > .mo-fold + .mo-card {
  margin-top: 14px;
}
.mo .mo-fold > summary {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
  cursor: pointer;
  list-style: none;
  color: var(--mo-ink);
  font-size: 13.5px;
}
.mo .mo-fold > summary::-webkit-details-marker {
  display: none;
}
.mo .mo-fold > summary:hover {
  background: rgba(53, 99, 76, 0.05);
  border-radius: inherit;
}
.mo .mo-fold[open] > summary {
  border-bottom: 1px solid var(--mo-line);
}
.mo .mo-fold-title {
  font: 600 15px/1.4 var(--mo-serif);
}
.mo .mo-fold-hint {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo .mo-fold-chevron {
  transition: transform 160ms ease;
  color: var(--mo-ink-3);
}
.mo .mo-fold[open] .mo-fold-chevron {
  transform: rotate(180deg);
}
.mo .mo-fold > :not(summary) {
  margin-left: 18px;
  margin-right: 18px;
}
.mo .mo-fold > :not(summary):first-of-type {
  margin-top: 12px;
}
.mo .mo-fold > :not(summary):last-child {
  margin-bottom: 16px;
}
.mo details.mo-download.mo-fold {
  margin: 10px 0;
}
.mo .mo-intro-box {
  margin: 14px 0 18px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
}
.mo .mo-intro-box > summary {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 11px 18px;
  cursor: pointer;
  list-style: none;
  font: 600 15px/1.4 var(--mo-serif);
}
.mo .mo-intro-box > summary::-webkit-details-marker {
  display: none;
}
.mo .mo-intro-box .mo-intro {
  margin: 0 18px 16px;
  color: var(--mo-ink-2);
  font-size: 13.5px;
  line-height: 1.85;
}
.mo .mo-more-actions {
  position: relative;
}
.mo .mo-more-actions > summary {
  list-style: none;
  cursor: pointer;
}
.mo .mo-more-actions > summary::-webkit-details-marker {
  display: none;
}
.mo .mo-more-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  min-width: 176px;
  padding: 6px;
  border: 1px solid var(--mo-line);
  border-radius: 12px;
  background: var(--mo-paper-2);
  box-shadow: 0 18px 40px -24px rgba(35, 33, 28, 0.5), 0 2px 8px -4px rgba(35, 33, 28, 0.2);
}
.mo .mo-more-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 36px;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mo-ink);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.mo .mo-more-menu button:hover:not(:disabled) {
  background: rgba(53, 99, 76, 0.08);
}
.mo .mo-more-menu button:disabled {
  opacity: 0.45;
  cursor: default;
}

/* ---------- 书架 ---------- */
.mo .mo-continue {
  display: flex;
  gap: 18px;
  align-items: center;
  padding: 16px 20px;
  margin: 0 0 18px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background:
    radial-gradient(120% 160% at 100% 0%, rgba(53, 99, 76, 0.1) 0%, transparent 58%),
    var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
}
.mo .mo-continue-cover {
  width: 58px;
  height: 78px;
  flex: none;
  border-radius: 5px;
  overflow: hidden;
  display: grid;
  place-items: center;
  color: rgba(255, 251, 240, 0.92);
  font: 700 22px/1 var(--mo-serif);
  box-shadow: 0 6px 16px -8px rgba(35, 33, 28, 0.5);
}
.mo .mo-continue-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.mo .mo-continue-body .mo-kicker {
  font-size: 9.5px;
  color: var(--mo-ink-3);
}
.mo .mo-continue-body h3 {
  margin: 0;
  font: 600 19px/1.3 var(--mo-serif);
}
.mo .mo-continue-meta {
  margin: 0;
  font-size: 12.5px;
  color: var(--mo-ink-2);
}
.mo .mo-continue-bar {
  height: 3px;
  border-radius: 999px;
  background: var(--mo-line);
  overflow: hidden;
  margin-top: 2px;
}
.mo .mo-continue-bar > i,
.mo .mo-continue-bar > span {
  display: block;
  height: 100%;
  background: var(--mo-accent);
}
.mo .mo-continue-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mo .mo-continue .mo-btn {
  flex: none;
}
.mo .mo-shelf-states {
  display: flex;
  gap: 6px;
  margin: 0 0 14px;
  padding: 4px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: var(--mo-paper-2);
  width: fit-content;
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}
.mo .mo-shelf-states::-webkit-scrollbar {
  display: none;
}
.mo .mo-shelf-states button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 13.5px;
  white-space: nowrap;
  cursor: pointer;
}
.mo .mo-shelf-states button b {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--mo-ink-3);
}
.mo .mo-shelf-states button.on {
  background: var(--mo-accent);
  color: #fff;
}
.mo .mo-shelf-states button.on b {
  color: rgba(255, 255, 255, 0.72);
}
.mo .mo-shelf-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px;
  margin: 0 0 12px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
}
.mo .mo-viewtoggle {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: var(--mo-paper-3);
  margin-left: auto;
}
.mo .mo-viewtoggle button {
  min-height: 30px;
  min-width: 34px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--mo-ink-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.mo .mo-viewtoggle button.on {
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  box-shadow: 0 1px 2px rgba(35, 33, 28, 0.14);
}
.mo .mo-batchbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 12px;
  margin: 0 0 12px;
  border: 1px dashed var(--mo-line-strong);
  border-radius: var(--mo-radius-sm);
  background: rgba(53, 99, 76, 0.05);
}
.mo .mo-batchbar-count {
  font: 600 12.5px/1 var(--mo-sans);
  color: var(--mo-accent-ink);
  padding-right: 4px;
}
.mo .mo-shelf-groups button {
  font-size: 12.5px;
}
.mo .mo-shelf {
  grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
  gap: 26px 20px;
  margin-top: 4px;
}
@media (min-width: 721px) {
  .mo .mo-shelf {
    grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
    gap: 24px 16px;
  }
}
.mo .mo-cover-card {
  background: transparent;
  border: 0;
  text-align: left;
  padding: 0;
}
.mo .mo-cover {
  border-radius: 6px;
  box-shadow: 0 10px 22px -14px rgba(35, 33, 28, 0.55), 0 2px 6px -4px rgba(35, 33, 28, 0.3);
  transition: transform 180ms ease, box-shadow 180ms ease;
}
.mo .mo-cover-card:hover .mo-cover {
  transform: translateY(-3px);
  box-shadow: 0 16px 30px -16px rgba(35, 33, 28, 0.58), 0 4px 10px -6px rgba(35, 33, 28, 0.3);
}
.mo .mo-cover-name {
  font: 600 14px/1.45 var(--mo-sans);
  margin-top: 9px;
  color: var(--mo-ink);
}
.mo .mo-cover-meta {
  font-size: 12px;
  color: var(--mo-ink-3);
  margin-top: 1px;
}
.mo .mo-cover-progress {
  margin-top: 7px;
}
.mo .mo-shelf-toolbox {
  margin-top: 22px !important;
}
.mo .mo-shelf-toolbox .mo-shelf-transfer {
  border: 0;
  padding: 0;
  margin: 6px 0 10px;
  background: transparent;
}
.mo .mo-import-more {
  border-top: 1px dashed var(--mo-line) !important;
  padding-top: 12px;
  margin-top: 12px;
}
.mo .mo-shelf-toolbox details {
  margin: 8px 0;
}
.mo .mo-shelf-toolbox > details > summary {
  cursor: pointer;
  font-size: 13px;
  color: var(--mo-ink-2);
  padding: 4px 0;
}

/* ---------- 搜索 ---------- */
.mo .mo-search-hero {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 10px 10px 10px 16px;
  margin: 0 0 14px;
  border: 1px solid var(--mo-line-strong);
  border-radius: 16px;
  background: var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.mo .mo-search-hero:focus-within {
  border-color: var(--mo-accent);
  box-shadow: 0 0 0 3px rgba(53, 99, 76, 0.12), var(--mo-shadow);
}
.mo .mo-search-big {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}
.mo .mo-search-big .mo-i {
  width: 18px;
  height: 18px;
  color: var(--mo-ink-3);
}
.mo .mo-search-big input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  font: 400 17px/1.5 var(--mo-sans);
  color: var(--mo-ink);
  padding: 8px 0;
}
.mo .mo-search-big input::placeholder {
  color: var(--mo-ink-3);
}
.mo .mo-search-options {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin: 0 0 16px;
}
.mo .mo-search-landing {
  display: grid;
  gap: 12px;
  padding: 28px 24px;
  border: 1px dashed var(--mo-line-strong);
  border-radius: var(--mo-radius);
  background: rgba(255, 253, 246, 0.6);
  text-align: center;
  justify-items: center;
}
.mo .mo-search-landing h3 {
  margin: 0;
  font: 600 17px/1.4 var(--mo-serif);
}
.mo .mo-search-landing p {
  margin: 0;
  max-width: 420px;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo .mo-search-landing .mo-row {
  justify-content: center;
}
.mo .mo-search-history {
  margin: 4px 0 18px;
}
.mo .mo-results-block {
  margin-top: 6px;
}
.mo .mo-result-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 8px 0 10px;
}
.mo .mo-result-head h3 {
  margin: 0;
  font: 600 17px/1.4 var(--mo-serif);
}
.mo .mo-result-head .muted {
  margin-left: auto;
}
.mo .mo-results {
  border-top: 1px solid var(--mo-line);
}
.mo .mo-result {
  padding: 12px 6px;
  border-bottom: 1px solid var(--mo-line);
  transition: background 120ms ease;
}
.mo .mo-result:hover {
  background: rgba(53, 99, 76, 0.04);
}
.mo .mo-results-block .mo-btn.primary {
  margin-top: 12px;
}
.mo .mo-search-pp {
  font-size: 12px;
  color: var(--mo-ink-3);
}

/* ---------- 发现 ---------- */
.mo .mo-explore-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin: 0 0 18px;
}
.mo .mo-explore-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 14px;
}
.mo .mo-explore-section {
  border: 0;
  padding: 0;
  margin: 0;
  display: block;
}
.mo .mo-source-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 14px;
}
.mo .mo-explore-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin: 26px 0 12px;
  padding-bottom: 9px;
  border-bottom: 1px solid var(--mo-line);
}
.mo .mo-explore-section:first-of-type .mo-explore-section-head {
  margin-top: 6px;
}
.mo .mo-explore-section-head h3 {
  margin: 0;
  font: 600 17px/1.3 var(--mo-serif);
  letter-spacing: 0.04em;
}
.mo .mo-explore-section-head .muted {
  margin: 0;
  font-size: 12px;
}
.mo .mo-explore-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
}
.mo .mo-explore-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0;
}
.mo .mo-explore-head h4 {
  margin: 0;
  font: 600 16px/1.35 var(--mo-serif);
  letter-spacing: 0.02em;
}
.mo .mo-explore-head .muted {
  margin: 3px 0 0;
  font-size: 12px;
}
.mo .mo-explore-count {
  margin-left: auto;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--mo-paper-3);
  color: var(--mo-ink-3);
  font: 500 11.5px/1.5 var(--mo-sans);
}
.mo .mo-explore-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
}
.mo .mo-explore-chips button {
  min-height: 30px;
  padding: 4px 11px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: transparent;
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: all 140ms ease;
}
.mo .mo-explore-chips button:hover {
  border-color: var(--mo-accent);
  color: var(--mo-accent-ink);
  background: rgba(53, 99, 76, 0.06);
}
.mo .mo-explore-chips button.on {
  border-color: var(--mo-accent);
  background: var(--mo-accent);
  color: #f8f4e7;
}
.mo .mo-explore-chips .mo-explore-toggle {
  border-style: dashed;
  color: var(--mo-ink-3);
}
.mo .mo-explore-result {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--mo-line);
}

/* ---------- 详情 ---------- */
.mo .mo-back {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 10px;
  padding: 4px 10px 4px 6px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--mo-ink-2);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.mo .mo-back:hover {
  background: rgba(35, 33, 28, 0.06);
  color: var(--mo-ink);
}
.mo .mo-hero {
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  grid-template-areas: "cover main" "progress progress";
  column-gap: 26px;
  row-gap: 0;
  margin: 4px 0 18px;
  padding: 20px;
  border: 1px solid var(--mo-line);
  border-radius: 18px;
  background:
    radial-gradient(130% 180% at 100% 0%, rgba(53, 99, 76, 0.09) 0%, transparent 55%),
    var(--mo-paper-2);
}
.mo .mo-hero-cover {
  grid-area: cover;
  width: 132px;
  height: 178px;
  border-radius: 7px;
  box-shadow: 0 18px 34px -22px rgba(35, 33, 28, 0.7), 0 3px 8px -5px rgba(35, 33, 28, 0.35);
}
.mo .mo-hero-main {
  grid-area: main;
  gap: 6px;
}
.mo .mo-hero-main h2 {
  font: 700 30px/1.22 var(--mo-serif);
  letter-spacing: 0.02em;
}
.mo .mo-hero-main p {
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo .mo-hero-actions {
  gap: 8px;
  margin-top: 14px;
  align-items: center;
}
.mo .mo-hero-actions .muted {
  margin-left: 4px;
}
.mo .mo-download {
  padding: 0;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
  margin: 10px 0;
}
.mo .mo-download .mo-download-head {
  padding: 12px 18px;
  margin: 0;
}
.mo .mo-download .mo-download-summary {
  padding: 0 18px;
}
.mo .mo-download .mo-download-actions {
  padding: 0 18px;
}
.mo .mo-download .mo-download-bar {
  margin: 0 18px 14px;
}
.mo .mo-download-progress {
  padding: 0 18px 14px;
}
.mo .mo-toc-block {
  margin-top: 18px;
  padding: 18px 20px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
}
.mo .mo-toc {
  max-height: min(56vh, 520px);
  overflow: auto;
}
.mo .mo-toc-item {
  padding: 8px 10px;
  border-radius: 7px;
}
.mo .mo-toc-item:hover {
  background: rgba(53, 99, 76, 0.06);
}
.mo .mo-toc-item.on {
  background: var(--mo-accent-soft);
  color: var(--mo-accent-ink);
  font-weight: 600;
}

/* ---------- 书源 ---------- */
.mo .mo-source-list-card {
  padding: 0;
  overflow: hidden;
}
.mo .mo-source-list-card .mo-card-head {
  padding: 16px 20px 10px;
  margin: 0;
}
.mo .mo-source-list-card .mo-toolbar {
  padding: 0 20px;
  margin-bottom: 10px;
}
.mo .mo-source-list-card .mo-batchbar {
  margin: 0 20px 10px;
}
.mo .mo-filter-more {
  position: relative;
}
.mo .mo-filter-more > summary {
  list-style: none;
  cursor: pointer;
}
.mo .mo-filter-more > summary::-webkit-details-marker {
  display: none;
}
.mo .mo-filter-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 20;
  min-width: 220px;
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--mo-line);
  border-radius: 12px;
  background: var(--mo-paper-2);
  box-shadow: 0 18px 40px -24px rgba(35, 33, 28, 0.5), 0 2px 8px -4px rgba(35, 33, 28, 0.2);
}
.mo .mo-source-main,
.mo .mo-sources {
  border-top: 1px solid var(--mo-line);
  margin: 0;
  padding: 0;
  list-style: none;
}
.mo .mo-sources li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--mo-line);
  min-height: 52px;
  transition: background 120ms ease;
}
.mo .mo-sources li:hover {
  background: rgba(53, 99, 76, 0.035);
}
.mo .mo-sources li .mo-url {
  flex: 1;
  min-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--mo-ink-3);
  font-family: var(--mo-mono);
}
.mo .mo-source-avatar {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: 9px;
  background: var(--mo-accent-soft);
  color: var(--mo-accent-ink);
  font: 600 13px/1 var(--mo-serif);
}
.mo .mo-source-name {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--mo-ink);
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
  padding: 0;
}
.mo .mo-source-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0.85;
  transition: opacity 120ms ease;
}
.mo .mo-source-actions .mo-icon-btn {
  width: 30px;
  height: 30px;
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
}
.mo .mo-source-actions .mo-icon-btn .mo-i {
  width: 15px;
  height: 15px;
}
.mo .mo-source-actions .mo-icon-btn {
  color: var(--mo-ink-2);
}
.mo .mo-source-actions .mo-icon-btn:hover {
  color: var(--mo-ink);
  background: var(--mo-paper-3);
}
.mo .mo-source-actions .mo-icon-btn.danger:hover {
  color: var(--mo-danger);
  background: rgba(164, 64, 47, 0.1);
}
.mo .mo-sources li:hover .mo-source-actions,
.mo .mo-sources li:focus-within .mo-source-actions {
  opacity: 1;
}
.mo .mo-source-foot {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 20px;
  border-top: 1px solid var(--mo-line);
  background: rgba(53, 99, 76, 0.03);
}
.mo .mo-source-foot .mo-btn {
  margin-left: auto;
}
.mo .mo-source-check-report,
.mo .mo-check-report {
  margin: 10px 20px;
  padding: 10px 14px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-3);
  font-size: 12.5px;
}
.mo .mo-check-report p {
  margin: 0 0 4px;
}
.mo .mo-check-report ul {
  margin: 0;
  padding-left: 18px;
  color: var(--mo-ink-2);
}
.mo .mo-pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 14px;
  border-top: 1px solid var(--mo-line);
}
.mo .mo-dict-list {
  border-top: 1px solid var(--mo-line);
}
.mo .mo-dict-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--mo-line);
}

/* ---------- 订阅 ---------- */
.mo .mo-rss-pane .mo-page-head {
  margin-bottom: 14px;
}
.mo .mo-rss-groups {
  margin-bottom: 12px;
}
.mo .mo-rss-toolbar {
  margin-bottom: 14px;
}
.mo .mo-rss-layout {
  display: grid;
  grid-template-columns: minmax(240px, 300px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.mo .mo-rss-side {
  padding: 0;
  overflow: hidden;
  position: sticky;
  top: 12px;
}
.mo .mo-rss-side .mo-card-head {
  padding: 14px 16px 10px;
  margin: 0;
}
.mo .mo-rss-sources {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: min(62vh, 560px);
  overflow: auto;
}
.mo .mo-rss-sources li {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px 4px 12px;
  border-top: 1px solid var(--mo-line);
}
.mo .mo-rss-sources li.on {
  background: var(--mo-accent-soft);
}
.mo .mo-rss-sources li.off {
  opacity: 0.55;
}
.mo .mo-rss-source-main {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: 1;
  min-width: 0;
  padding: 7px 4px;
  border: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
  color: var(--mo-ink);
}
.mo .mo-rss-source-mark {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 8px;
  background: var(--mo-paper-3);
  color: var(--mo-accent-ink);
  font: 600 12px/1 var(--mo-serif);
}
.mo .mo-rss-sources li.on .mo-rss-source-mark {
  background: var(--mo-accent);
  color: #f8f4e7;
}
.mo .mo-rss-source-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.mo .mo-rss-source-name {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo .mo-rss-source-meta {
  font-size: 11px;
  color: var(--mo-ink-3);
}
.mo .mo-rss-source-actions {
  display: flex;
  gap: 0;
  opacity: 0.4;
}
.mo .mo-rss-sources li:hover .mo-rss-source-actions {
  opacity: 1;
}
.mo .mo-unread {
  min-width: 20px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--mo-accent);
  color: #f8f4e7;
  font: 600 10.5px/1.7 var(--mo-mono);
  text-align: center;
}
.mo .mo-rss-main {
  min-height: 320px;
}
.mo .mo-rss-main .mo-card-head {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--mo-line);
}
.mo .mo-rss-articles-head {
  display: flex;
  gap: 8px;
  margin: 12px 0;
}
.mo .mo-rss-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 420px;
  padding: 40px 24px;
  text-align: center;
  color: var(--mo-ink-3);
}
.mo .mo-rss-placeholder .mo-i {
  width: 28px;
  height: 28px;
  color: var(--mo-line-strong);
}
.mo .mo-rss-source-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.mo .mo-rss-source-actions .mo-icon-btn {
  width: 28px;
  height: 28px;
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  opacity: 0.7;
}
.mo .mo-rss-source-actions .mo-icon-btn:hover {
  opacity: 1;
}
.mo .mo-rss-source-actions .mo-icon-btn .mo-i {
  width: 14px;
  height: 14px;
}
.mo .mo-rss-placeholder h3 {
  margin: 4px 0 0;
  font: 600 16px/1.4 var(--mo-serif);
  color: var(--mo-ink-2);
}
.mo .mo-rss-placeholder p {
  margin: 0;
}
.mo .mo-articles {
  list-style: none;
  margin: 0;
  padding: 0;
}
.mo .mo-articles li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 11px 2px;
  border-bottom: 1px solid var(--mo-line);
}
.mo .mo-article-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.mo .mo-articles li.read {
  opacity: 0.62;
}
.mo .mo-article-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  word-break: break-word;
  border: 0;
  background: transparent;
  padding: 0;
  font: 500 14px/1.55 var(--mo-sans);
  color: var(--mo-ink);
  text-align: left;
  cursor: pointer;
}
.mo .mo-article-meta {
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.mo .mo-articles li.read .mo-article-title {
  color: var(--mo-ink-2);
}
.mo .mo-star {
  border: 0;
  background: transparent;
  color: var(--mo-line-strong);
  font-size: 15px;
  line-height: 1.5;
  cursor: pointer;
  padding: 0 2px;
}
.mo .mo-star.on {
  color: #b4802f;
}
.mo .mo-rss-group-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
}
.mo .mo-rss-group-row input {
  flex: 1;
}

/* ---------- 我的 ---------- */
.mo .mo-stat-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 0 0 16px;
}
.mo .mo-stat-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 18px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius);
  background: var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
}
.mo .mo-stat-label {
  font: 600 10.5px/1 var(--mo-sans);
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--mo-ink-3);
}
.mo .mo-stat-value {
  font: 700 26px/1.15 var(--mo-serif);
  letter-spacing: 0.01em;
  color: var(--mo-ink);
}
.mo .mo-stat-hint {
  font-size: 11.5px;
  color: var(--mo-ink-3);
}
.mo .mo-profile-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
  gap: 14px;
  align-items: start;
  margin-bottom: 14px;
}
.mo .mo-profile-grid > .mo-card {
  margin: 0;
}
.mo .mo-bars {
  gap: 6px;
  padding: 6px 0 0;
}
.mo .mo-bars .mo-bar-track {
  flex: 0 0 96px;
  width: 100%;
  max-width: 34px;
  height: 96px;
  border-radius: 5px;
  background: var(--mo-paper-3);
  overflow: hidden;
}
.mo .mo-bar {
  background: linear-gradient(180deg, #3f7159, #2f5a45);
  border-radius: 5px;
}
.mo .mo-bar-value {
  font-size: 10.5px;
  color: var(--mo-ink-3);
  font-family: var(--mo-mono);
}
.mo .mo-bar-label {
  font-size: 11px;
  color: var(--mo-ink-3);
}
.mo .mo-rank {
  list-style: none;
  margin: 0;
  padding: 0;
  counter-reset: rank;
}
.mo .mo-rank-item {
  padding: 10px 0;
  border-top: 1px solid var(--mo-line);
  counter-increment: rank;
}
.mo .mo-rank-item:first-child {
  border-top: 0;
}
.mo .mo-rank-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  justify-content: space-between;
}
.mo .mo-rank-name {
  font-weight: 600;
  font-size: 13.5px;
}
.mo .mo-rank-name::before {
  content: counter(rank, decimal-leading-zero);
  margin-right: 8px;
  font: 500 11px/1 var(--mo-mono);
  color: var(--mo-ink-3);
}
.mo .mo-rank-head strong {
  font-family: var(--mo-mono);
  font-weight: 500;
  font-size: 12.5px;
  color: var(--mo-accent-ink);
}
.mo .mo-rank-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
  color: var(--mo-ink-3);
  margin-top: 2px;
  padding-left: 26px;
}
.mo .mo-rank-more {
  display: block;
  margin: 12px auto 0;
}
.mo .mo-quiet-card {
  margin-top: 18px !important;
  background: transparent;
  box-shadow: none;
  border-style: dashed;
}
.mo .mo-about {
  font-family: var(--mo-mono);
  font-size: 11px;
  color: var(--mo-ink-3);
}

/* ---------- 存储 ---------- */
.mo .mo-storage-card .mo-storage-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.mo .mo-storage-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 14px 16px;
  border: 1px solid var(--mo-line);
  border-radius: var(--mo-radius-sm);
  background: var(--mo-paper);
}
.mo .mo-storage-label {
  font: 600 10.5px/1 var(--mo-sans);
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--mo-ink-3);
}
.mo .mo-storage-value {
  font: 600 21px/1.2 var(--mo-serif);
}
.mo .mo-storage-bar {
  display: block;
  height: 4px;
  border-radius: 999px;
  background: var(--mo-line);
  overflow: hidden;
}
.mo .mo-storage-bar > span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--mo-accent);
}
.mo .mo-storage-book {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 0;
  border-top: 1px solid var(--mo-line);
}
.mo .mo-storage-name {
  flex: 1;
  min-width: 120px;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 弹层 ---------- */
.mo .mo-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(30, 27, 21, 0.42);
  backdrop-filter: blur(2px);
}
.mo .mo-sheet {
  width: min(560px, 100%);
  max-height: min(82vh, 760px);
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 22px 24px var(--mo-sheet-pad-bottom);
  border: 1px solid var(--mo-line);
  border-radius: 18px;
  background: var(--mo-paper-2);
  box-shadow: 0 40px 80px -40px rgba(20, 18, 13, 0.7);
  overflow: auto;
}
.mo .mo-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 2px;
}
.mo .mo-sheet-head h3,
.mo .mo-sheet-head strong {
  font: 600 19px/1.35 var(--mo-serif);
}
.mo .mo-sheet textarea {
  width: 100%;
  min-height: 120px;
  padding: 11px 13px;
  border: 1px solid var(--mo-line-strong);
  border-radius: var(--mo-radius-sm);
  background: var(--mo-paper);
  color: var(--mo-ink);
  font: 13px/1.7 var(--mo-mono);
  resize: vertical;
}
.mo .mo-sheet input[type='text'],
.mo .mo-sheet input[type='password'],
.mo .mo-sheet input[type='search'],
.mo .mo-sheet input:not([type]) {
  min-height: 36px;
  padding: 6px 11px;
  border: 1px solid var(--mo-line-strong);
  border-radius: var(--mo-radius-sm);
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  font: inherit;
  font-size: 13.5px;
}
.mo .mo-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.mo .mo-file {
  position: relative;
  display: inline-flex;
}
.mo .mo-file input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

/* ---------- 空态 ---------- */
.mo .mo-state {
  padding: 40px 20px 34px;
}
.mo .mo-state-glyph {
  width: 54px;
  height: 54px;
  border: 1px dashed var(--mo-line-strong);
  font: 22px/1 var(--mo-serif);
  color: var(--mo-ink-3);
}
.mo .mo-state-title {
  font: 600 17px/1.4 var(--mo-serif);
}
.mo .mo-state.error {
  background: #fdf6ee;
  border-color: #e7cdb2;
}

.mo .mo-nav-i {
  display: none;
}
.mo .mo-nav-label {
  display: inline;
}

/* ---------- 今日首页（#213） ---------- */
.mo-head-search {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--mo-ink-2);
  cursor: pointer;
}
.mo-head-search:hover {
  background: var(--mo-paper-3);
  color: var(--mo-ink);
}
.mo-home {
  display: flex;
  flex-direction: column;
}
.mo-home-hero {
  padding: 6px 0 4px;
}
.mo-home-kicker {
  margin: 0;
  font-size: 11.5px;
  letter-spacing: 0.12em;
  color: var(--mo-ink-3);
}
.mo-home-title {
  margin: 8px 0 18px;
  font: 700 34px/1.24 var(--mo-serif);
  letter-spacing: 0.01em;
  color: var(--mo-ink);
}
.mo-home-search {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  max-width: 560px;
  min-height: 46px;
  padding: 0 15px;
  border: 1px solid var(--mo-line);
  border-radius: 14px;
  background: var(--mo-paper-2);
  color: var(--mo-ink-3);
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
}
.mo-home-search:hover {
  border-color: var(--mo-line-strong);
}
.mo-home-continue {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  margin-top: 18px;
  padding: 16px;
  border: none;
  border-radius: 18px;
  background: linear-gradient(135deg, #dfeade 0%, #ebf2e7 100%);
  box-shadow: 0 10px 24px rgba(53, 99, 76, 0.1);
  text-align: left;
  cursor: pointer;
}
.mo-home-continue:hover {
  box-shadow: 0 12px 28px rgba(53, 99, 76, 0.16);
}
.mo-home-cover,
.mo-home-upcover {
  position: relative;
  flex: none;
  overflow: hidden;
  border-radius: 6px;
  background: linear-gradient(160deg, #6d5a41, #33291c);
  display: grid;
  place-items: center;
}
.mo-home-cover {
  width: 62px;
  height: 86px;
  box-shadow: 0 6px 14px rgba(60, 50, 30, 0.22);
}
.mo-home-cover img,
.mo-home-upcover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mo-home-cover .mo-cover-glyph,
.mo-home-upcover .mo-cover-glyph {
  font-size: 22px;
  color: #f4efe2;
}
.mo-home-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.mo-home-body small {
  font-size: 11px;
  color: #5c7a62;
  letter-spacing: 0.04em;
}
.mo-home-body b {
  font: 700 20px/1.2 var(--mo-serif);
  color: var(--mo-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-home-meta {
  font-size: 12px;
  color: #6f6759;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-home-bar {
  display: block;
  height: 5px;
  margin-top: 6px;
  border-radius: 3px;
  background: rgba(53, 99, 76, 0.16);
  overflow: hidden;
}
.mo-home-bar i {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--mo-accent);
}
.mo-home-go {
  flex: none;
  padding: 9px 14px;
  border-radius: 999px;
  background: var(--mo-accent);
  color: #fff;
  font-size: 12.5px;
}
.mo-home-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin-top: 14px;
}
.mo-home-stat {
  padding: 13px 14px;
  border: 1px solid var(--mo-line);
  border-radius: 16px;
  background: var(--mo-paper-2);
  text-align: left;
  cursor: pointer;
}
.mo-home-stat:nth-child(2) {
  background: #fbf0e2;
  border-color: #f0dfc8;
}
.mo-home-stat span {
  font-size: 11.5px;
  color: var(--mo-ink-3);
}
.mo-home-stat b {
  display: block;
  margin-top: 4px;
  font: 700 19px/1.2 var(--mo-serif);
  color: var(--mo-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo-home-sec {
  margin-top: 26px;
}
.mo-home-sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.mo-home-sec-head h3 {
  margin: 0;
  font: 700 18px/1.2 var(--mo-serif);
  color: var(--mo-ink);
}
.mo-home-updates {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  margin-top: 12px;
}
.mo-home-update {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.mo-home-upcover {
  width: 100%;
  aspect-ratio: 3 / 4.1;
  box-shadow: 0 6px 14px rgba(60, 50, 30, 0.16);
  transition: transform 160ms ease;
}
.mo-home-update:hover .mo-home-upcover {
  transform: translateY(-2px);
}
.mo-home-update b {
  font-size: 13px;
  color: var(--mo-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-home-update small {
  font-size: 11px;
  color: var(--mo-ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mo-home-links {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 26px 0 8px;
}
.mo-home-links button {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  padding: 9px 13px;
  border: 1px solid var(--mo-line);
  border-radius: 999px;
  background: var(--mo-paper-2);
  color: var(--mo-ink-2);
  font-size: 12px;
  cursor: pointer;
}
.mo-home-links b {
  color: var(--mo-accent-ink);
  font-weight: 600;
}
.mo-shortcuts {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin-bottom: 18px;
}
.mo-shortcuts button {
  padding: 11px 12px;
  border: 1px solid var(--mo-line);
  border-radius: 14px;
  background: var(--mo-paper-2);
  text-align: left;
  cursor: pointer;
}
.mo-shortcuts span {
  display: block;
  font-size: 11px;
  color: var(--mo-ink-3);
}
.mo-shortcuts b {
  display: block;
  margin-top: 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--mo-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}


/* 今日页在窄屏的节奏 */
@media (max-width: 720px) {
  .mo-home-title {
    font-size: 27px;
    margin-bottom: 14px;
  }
  .mo-home-stats {
    gap: 8px;
  }
  .mo-home-stat {
    padding: 10px 11px;
  }
  .mo-home-stat b {
    font-size: 16px;
  }
  .mo-home-updates {
    gap: 10px;
  }
  .mo-shortcuts {
    grid-template-columns: repeat(2, 1fr);
  }
}

.mo-home {
  max-width: 780px;
}
.mo-home-updates {
  grid-template-columns: repeat(3, minmax(0, 150px));
}
@media (max-width: 720px) {
  .mo-home-updates {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

/* 今日页两列 + 系统规格（#214） */
.mo-head-search {
  width: 44px;
  height: 44px;
}
.mo-home-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  gap: 30px;
  align-items: start;
  margin-top: 6px;
}
.mo-home-main {
  min-width: 0;
}
.mo-home-side {
  display: flex;
  flex-direction: column;
  gap: 18px;
  position: sticky;
  top: 14px;
}
.mo-home-stats {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 0;
}
.mo-home-stat {
  display: flex;
  flex-direction: column;
  min-height: 76px;
}
.mo-home-stat small {
  margin-top: 3px;
  font-size: 11px;
  color: var(--mo-ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo-home-links {
  margin: 0;
}
.mo-home-links button {
  min-height: 44px;
  align-items: center;
}
.mo-home-sec-head .mo-link-btn {
  min-height: 44px;
  padding: 8px 12px;
  display: inline-flex;
  align-items: center;
}
.mo-home-go {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  min-width: 64px;
}
.mo-heat-cell {
  width: 13px;
  height: 13px;
}
.mo-heat-week {
  grid-template-rows: repeat(7, 13px);
}
@media (max-width: 900px) {
  .mo-home-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }
  .mo-home-side {
    position: static;
    gap: 14px;
  }
  .mo-home-stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 720px) {
  .mo-home-stat {
    min-height: 0;
  }
}

.mo-shortcuts button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: 999px;
  background: transparent;
}
.mo-shortcuts button::after {
  content: "›";
  margin-left: 8px;
  color: var(--mo-ink-3);
  font-size: 16px;
  line-height: 1;
}
.mo-shortcuts b {
  margin-top: 0;
  font-size: 12px;
  color: var(--mo-ink-2);
}
.mo-shortcuts span {
  font-size: 12px;
  color: var(--mo-ink);
}
/* ---------- 响应式 ---------- */
@media (max-width: 900px) {
  .mo .mo-explore-grid {
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  }
  .mo .mo-rss-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .mo .mo-rss-side {
    position: static;
  }
  .mo .mo-rss-sources {
    max-height: 260px;
  }
  .mo .mo-profile-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .mo .mo-bars .mo-bar-track {
    flex-basis: 72px;
    height: 72px;
  }
}
@media (max-width: 720px) {
  .mo .mo-pane {
    padding: 18px 16px 56px;
  }
  .mo header.mo-head {
    position: relative;
    flex-wrap: nowrap;
    justify-content: center;
    gap: 10px;
    min-height: 52px;
    padding: max(8px, env(safe-area-inset-top)) 14px 8px;
  }
  /* 窄屏顶栏当标题栏用：品牌居中，右边刷新，左上角那块留给宿主的侧栏按钮。 */
  .mo .mo-brand {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }
  .mo .mo-brand-mark,
  .mo .mo-brand .mo-brand-icon {
    display: none;
  }
  .mo .mo-brand-en {
    display: none;
  }
  .mo .mo-brand-cn {
    font-size: 20px;
    line-height: 1;
    letter-spacing: 0.12em;
  }
  .mo .mo-head-side {
    margin-left: auto;
    flex: none;
  }
  .mo .mo-head-side .mo-version,
  .mo .mo-head-side .mo-status {
    display: none;
  }
  .mo .mo-nav {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
    padding: 5px 4px calc(5px + env(safe-area-inset-bottom));
    overflow: visible;
    border: 0;
    border-top: 1px solid var(--mo-line);
    border-radius: 0;
    background: rgba(251, 248, 241, 0.94);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
    box-shadow: 0 -10px 24px -18px rgba(35, 33, 28, 0.35);
    mask-image: none;
    -webkit-mask-image: none;
  }
  .mo .mo-nav button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-height: 48px;
    padding: 3px 0 2px;
    border-radius: 12px;
    background: transparent;
    color: var(--mo-ink-2);
    font-size: 11px;
    line-height: 1;
  }
  .mo .mo-nav button.on {
    background: transparent;
    color: var(--mo-accent);
    font-weight: 700;
  }
  .mo .mo-nav-i {
    display: block;
    width: 20px;
    height: 20px;
  }
  .mo .mo-pane {
    padding-bottom: calc(84px + env(safe-area-inset-bottom));
  }
  .mo .mo-rss-placeholder {
    min-height: 220px;
    padding: 28px 18px;
  }
  .mo .mo-page-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }
  .mo .mo-page-title h2 {
    font-size: 25px;
  }
  .mo .mo-page-actions {
    width: 100%;
    justify-content: flex-start;
  }
  .mo .mo-continue {
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px;
  }
  .mo .mo-continue-cover {
    width: 50px;
    height: 68px;
  }
  .mo .mo-continue-body {
    flex: 1 1 calc(100% - 62px);
  }
  .mo .mo-continue-body h3 {
    font-size: 17px;
  }
  .mo .mo-continue .mo-btn {
    flex: 1 1 100%;
    width: auto;
    min-height: 44px;
  }
  .mo .mo-shelf-bar {
    gap: 6px;
  }
  .mo .mo-field-search {
    flex: 1 1 100%;
    max-width: none;
  }
  .mo .mo-shelf {
    grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
    gap: 20px 14px;
  }
  .mo .mo-stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .mo .mo-stat-summary .mo-stat-tile:first-child {
    grid-column: 1 / -1;
  }
  .mo .mo-storage-card .mo-storage-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .mo .mo-hero {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
    grid-template-areas: "cover main" "progress progress";
    column-gap: 14px;
    row-gap: 0;
    padding: 16px;
  }
  .mo .mo-hero-cover {
    width: 92px;
    height: 124px;
  }
  .mo .mo-hero-main {
    min-width: 0;
  }
  .mo .mo-hero-main h2 {
    font-size: 22px;
    line-height: 1.25;
  }
  .mo .mo-hero-actions .mo-btn {
    flex: 1 1 auto;
  }
  .mo .mo-source-list-card .mo-card-head,
  .mo .mo-source-list-card .mo-toolbar,
  .mo .mo-source-list-card .mo-batchbar {
    padding-left: 14px;
    padding-right: 14px;
  }
  .mo .mo-sources li {
    padding: 10px 14px;
    flex-wrap: wrap;
  }
  .mo .mo-sources li .mo-url {
    flex: 1 1 100%;
    order: 5;
  }
  .mo .mo-source-foot {
    padding: 12px 14px;
  }
  .mo .mo-sheet-mask {
    padding: 0;
    align-items: flex-end;
  }
  .mo .mo-sheet {
    width: 100%;
    max-height: 90vh;
    border-radius: 18px 18px 0 0;
  }
  .mo .mo-search-hero {
    padding: 6px 6px 6px 12px;
  }
  .mo .mo-search-big input {
    font-size: 16px;
  }
  .mo .mo-explore-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 420px) {
  .mo .mo-nav button {
    padding: 7px 8px;
    font-size: 12.5px;
  }
  .mo .mo-continue-meta {
    display: none;
  }
  .mo .mo-shelf-bar {
    gap: 6px;
  }
  .mo .mo-shelf-bar .mo-viewtoggle {
    margin-left: 0;
  }
  .mo .mo-shelf-bar .mo-select-wrap {
    flex: 0 1 auto;
  }
  .mo .mo-shelf-bar .mo-select-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 0 1 auto;
  }
  .mo .mo-shelf-bar .mo-select {
    width: auto;
    max-width: 92px;
  }
  .mo .mo-shelf-bar .mo-bar-text {
    padding: 0 8px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mo *,
  .mo *::before,
  .mo *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}

/* ---------- 划线与笔记（#212） ---------- */
.mo-reader .mo-scroll-content ::selection {
  background: rgba(61, 107, 83, 0.24);
}
.mo-mark-bar {
  position: fixed;
  z-index: 140;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 6px 6px 6px 8px;
  border-radius: 999px;
  background: rgba(34, 32, 27, 0.95);
  color: #fff;
  box-shadow: 0 14px 34px rgba(30, 25, 15, 0.32);
  backdrop-filter: blur(10px);
}
.mo-mark-btn {
  min-height: 38px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #F6F1E6;
  font-size: 13.5px;
  cursor: pointer;
}
.mo-mark-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}
.mo-mark-close {
  width: 34px;
  height: 34px;
  margin-left: 2px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #CFC7B7;
  font-size: 12px;
  cursor: pointer;
}
.mo-mark-close:hover {
  background: rgba(255, 255, 255, 0.12);
}
.mo-mark-notice {
  position: absolute;
  left: 50%;
  bottom: -30px;
  transform: translateX(-50%);
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(34, 32, 27, 0.94);
  color: #F6F1E6;
  font-size: 12px;
  white-space: nowrap;
}
.mo-mark-blockquote {
  margin: 0 0 10px;
  padding: 10px 12px;
  border-left: 3px solid var(--mo-accent);
  border-radius: 0 8px 8px 0;
  background: var(--mo-accent-soft);
  color: var(--mo-ink-2);
  font-size: 13.5px;
  line-height: 1.7;
  max-height: 120px;
  overflow: auto;
}
.mo-sheet textarea[data-testid="mark-note-text"] {
  width: 100%;
  min-height: 110px;
  margin-bottom: 12px;
  padding: 11px 13px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  font: inherit;
  resize: vertical;
}
.mo-sheet-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

/* ---------- 阅读足迹（#212） ---------- */
.mo-heat-card {
  margin-bottom: 18px;
}
.mo-heat-scroll {
  overflow-x: auto;
  padding-bottom: 4px;
  scrollbar-width: none;
}
.mo-heat-scroll::-webkit-scrollbar {
  display: none;
}
.mo-heat {
  display: flex;
  gap: 3px;
  min-width: max-content;
}
.mo-heat-week {
  display: grid;
  grid-template-rows: repeat(7, 11px);
  gap: 3px;
}
.mo-heat-cell {
  width: 11px;
  height: 11px;
  border-radius: 2.5px;
  background: #EEE8DA;
}
.mo-heat-cell.blank {
  background: transparent;
}
.mo-heat-cell.l0 { background: #EEE8DA; }
.mo-heat-cell.l1 { background: #D8E3D2; }
.mo-heat-cell.l2 { background: #B3C9AB; }
.mo-heat-cell.l3 { background: #7FA587; }
.mo-heat-cell.l4 { background: #3D6B53; }
.mo-heat-legend {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 8px;
  font-size: 11px;
  color: var(--mo-ink-3);
}
.mo-heat-legend i {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}
.mo-heat-legend i.l0 { background: #EEE8DA; }
.mo-heat-legend i.l1 { background: #D8E3D2; }
.mo-heat-legend i.l2 { background: #B3C9AB; }
.mo-heat-legend i.l3 { background: #7FA587; }
.mo-heat-legend i.l4 { background: #3D6B53; }
.mo-hours {
  display: grid;
  grid-template-columns: repeat(24, 1fr);
  gap: 3px;
  align-items: end;
  padding-top: 4px;
}
.mo-hour-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.mo-hour-track {
  display: flex;
  align-items: flex-end;
  height: 92px;
  border-radius: 3px;
  background: var(--mo-paper-3);
  overflow: hidden;
}
.mo-hour-bar {
  width: 100%;
  min-height: 0;
  background: linear-gradient(180deg, #5E8B6D, var(--mo-accent));
  border-radius: 3px;
}
.mo-hour-label {
  font-size: 9px;
  line-height: 1;
  min-height: 10px;
  text-align: center;
  color: var(--mo-ink-3);
  font-variant-numeric: tabular-nums;
}
.mo-wide {
  grid-column: 1 / -1;
}
.mo-sessions {
  list-style: none;
  margin: 0;
  padding: 0;
}
.mo-session {
  display: flex;
  gap: 10px;
  padding: 10px 0;
  border-top: 1px solid var(--mo-line);
}
.mo-session:first-child {
  border-top: 0;
  padding-top: 2px;
}
.mo-session-dot {
  width: 8px;
  height: 8px;
  margin-top: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--mo-accent);
}
.mo-session-main {
  min-width: 0;
  flex: 1;
}
.mo-session-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 13.5px;
}
.mo-session-meta {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--mo-ink-3);
}
.mo .mo-cover-tags {
  justify-content: flex-start;
}
.mo-cover-time {
  flex: none;
  font-size: 11px;
  color: var(--mo-accent-ink);
}
.mo-cover-time + .mo-cover-update::before {
  content: "·";
  margin-right: 5px;
  color: var(--mo-line-strong);
}
.mo-chart-empty {
  margin: 18px 0 6px;
  font-size: 12.5px;
  color: var(--mo-ink-3);
}
.mo-hero-record {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--mo-ink-2);
}
.mo-hero-record span + span::before {
  content: "·";
  margin-right: 14px;
  color: var(--mo-line-strong);
}

.mo-notes-library {
  list-style: none;
  margin: 0;
  padding: 0;
}
.mo-note-row {
  display: flex;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid var(--mo-line);
}
.mo-note-row:first-child {
  border-top: 0;
  padding-top: 2px;
}
.mo-note-main {
  min-width: 0;
  flex: 1;
}
.mo-note-tag {
  display: inline-block;
  margin-bottom: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--mo-accent-soft);
  color: var(--mo-accent-ink);
  font-size: 11px;
}
.mo-note-quote {
  margin: 0;
  color: var(--mo-ink);
  font-size: 14px;
  line-height: 1.65;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.mo-note-body {
  margin: 4px 0 0;
  color: var(--mo-ink-2);
  font-size: 13px;
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.mo-note-meta {
  display: block;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--mo-ink-3);
}
.mo-note-actions {
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: 4px;
}
.mo-sheet textarea[data-testid="note-edit-text"] {
  width: 100%;
  min-height: 120px;
  margin-bottom: 12px;
  padding: 11px 13px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2);
  color: var(--mo-ink);
  font: inherit;
  resize: vertical;
}

/* ==========================================================================
   2026.12 · D 书墙
   近白纸、墨黑、朱红；桌面左侧栏、手机底部栏；封面主导，标题衬线。
   ========================================================================== */
.mo .mo-brand {
  border: 0;
  padding: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.mo .mo-brand:focus-visible {
  outline: 2px solid var(--mo-accent);
  outline-offset: 4px;
  border-radius: 6px;
}
.mo .mo-brand-cn {
  font-family: var(--mo-serif);
  letter-spacing: 0.14em;
}
.mo .mo-brand-mark {
  font-family: var(--mo-serif);
}
.mo .mo-shell {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.mo .mo-shell-reader {
  display: flex;
}
.mo .mo-body {
  min-height: 0;
}

@media (min-width: 901px) {
  .mo .mo-shell {
    display: grid;
    grid-template-columns: 208px minmax(0, 1fr);
  }
  .mo .mo-shell-reader {
    display: flex;
  }
  .mo .mo-nav {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 3px;
    padding: 18px 12px;
    border: 0;
    border-right: 1px solid var(--mo-line);
    background: var(--mo-paper);
    overflow: visible;
  }
  .mo .mo-nav button {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 10px;
    width: 100%;
    min-height: 44px;
    padding: 0 12px;
    border-radius: 8px;
    color: var(--mo-ink-2);
    font-size: 14px;
    text-align: left;
  }
  .mo .mo-nav button:hover {
    background: var(--mo-paper-3);
    color: var(--mo-ink);
  }
  .mo .mo-nav button.on {
    background: var(--mo-accent-soft);
    color: var(--mo-accent-ink);
    font-weight: 600;
  }
  .mo .mo-nav button.on::after {
    display: none;
  }
  .mo .mo-nav-i {
    width: 18px;
    height: 18px;
  }
}

@media (max-width: 900px) {
  .mo .mo-shell {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
  }
  .mo .mo-body:not(.mo-body-reader) {
    padding-bottom: calc(64px + var(--mo-safe-bottom));
  }
}

@media (min-width: 721px) and (max-width: 900px) {
  .mo .mo-nav {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0;
    padding: 5px 4px calc(5px + env(safe-area-inset-bottom));
    border: 0;
    border-top: 1px solid var(--mo-line);
    background: rgba(251, 251, 248, 0.96);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
  }
  .mo .mo-nav button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-height: 48px;
    padding: 3px 0 2px;
    border-radius: 10px;
    background: transparent;
    color: var(--mo-ink-2);
    font-size: 11px;
    line-height: 1;
  }
  .mo .mo-nav button.on {
    background: transparent;
    color: var(--mo-accent);
    font-weight: 700;
  }
  .mo .mo-nav-i {
    display: block;
    width: 20px;
    height: 20px;
  }
}

@media (max-width: 720px) {
  .mo .mo-nav {
    background: rgba(251, 251, 248, 0.96);
  }
  .mo .mo-nav button.on {
    color: var(--mo-accent);
  }
}

/* 首页：继续读是主角，统计退到右侧。 */
.mo .mo-home-title {
  font: 700 40px/1.16 var(--mo-sans);
  letter-spacing: -0.025em;
}
.mo .mo-home-kicker {
  font: 500 11px/1 var(--mo-mono);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--mo-ink-3);
}
.mo .mo-home-search {
  border-radius: 10px;
  background: var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
}
.mo .mo-home-continue {
  border: 1px solid var(--mo-line);
  border-left: 3px solid var(--mo-accent);
  border-radius: 10px;
  background: var(--mo-paper-2);
  box-shadow: var(--mo-shadow);
}
.mo .mo-home-continue:hover {
  border-color: var(--mo-line-strong);
  border-left-color: var(--mo-accent);
  box-shadow: 0 1px 0 rgba(23, 23, 23, 0.03), 0 18px 36px -26px rgba(23, 23, 23, 0.4);
}
.mo .mo-home-body small {
  color: var(--mo-accent-ink);
  font-family: var(--mo-mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
}
.mo .mo-home-body b {
  font: 600 22px/1.25 var(--mo-serif);
}
.mo .mo-home-meta {
  color: var(--mo-ink-2);
}
.mo .mo-home-bar {
  background: var(--mo-paper-3);
}
.mo .mo-home-go {
  border-radius: 6px;
  background: var(--mo-accent);
  color: #fff;
  font-weight: 600;
}
.mo .mo-home-stat {
  border-radius: 10px;
  background: var(--mo-paper-2);
}
.mo .mo-home-stat:nth-child(2) {
  background: var(--mo-paper-2);
  border-color: var(--mo-line);
}
.mo .mo-home-stat b {
  font: 650 20px/1.2 var(--mo-sans);
  letter-spacing: -0.02em;
}
.mo .mo-home-sec-head h3 {
  font: 600 16px/1.3 var(--mo-sans);
  letter-spacing: -0.01em;
}
.mo .mo-page-title h2 {
  font: 700 30px/1.2 var(--mo-sans);
  letter-spacing: -0.02em;
}
.mo .mo-section-head h2,
.mo .mo-section-head h3 {
  font-family: var(--mo-sans);
  letter-spacing: -0.01em;
}

/* 书架：顶部继续读 + 大封面墙。 */
.mo .mo-shelf-continue {
  margin: 0 0 20px;
}
.mo .mo-shelf {
  grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
  gap: 24px 16px;
}
.mo .mo-cover {
  border-radius: 4px;
  box-shadow: 0 1px 0 rgba(23, 23, 23, 0.06), 0 14px 28px -20px rgba(23, 23, 23, 0.5);
}
.mo .mo-cover-card:hover .mo-cover {
  box-shadow: 0 1px 0 rgba(23, 23, 23, 0.06), 0 20px 36px -22px rgba(23, 23, 23, 0.55);
}
.mo .mo-cover-name {
  font: 600 15px/1.4 var(--mo-serif);
}
.mo .mo-shelf-states button.on {
  background: var(--mo-ink);
  color: var(--mo-paper);
}
.mo .mo-shelf-states button.on b {
  color: rgba(251, 251, 248, 0.66);
}

/* 详情：封面先说话，信息退后。 */
.mo .mo-hero {
  gap: 26px;
  align-items: flex-start;
  margin: 14px 0 26px;
}
.mo .mo-hero-cover {
  width: 136px;
  height: 182px;
  border-radius: 6px;
  box-shadow: 0 1px 0 rgba(23, 23, 23, 0.06), 0 16px 30px -20px rgba(23, 23, 23, 0.55);
}
.mo .mo-hero-main h2 {
  font: 700 32px/1.18 var(--mo-sans);
  letter-spacing: -0.03em;
}
.mo .mo-hero-main .muted {
  color: var(--mo-ink-2);
}
.mo .mo-hero-actions .mo-btn.primary {
  border-radius: 6px;
}

/* 设置：白纸面板，分组用细线和字重分层。 */
.mo .mo-settings-sheet {
  background: var(--mo-paper-2);
  border-left: 1px solid var(--mo-line);
}
.mo .mo-settings-group {
  border-bottom-color: var(--mo-line);
}
.mo .mo-settings-group > summary {
  font-family: var(--mo-sans);
  font-weight: 600;
  letter-spacing: -0.01em;
}

/* 订阅：选中态用墨色，不用彩色胶囊。 */
.mo .mo-rss-groups button.on {
  background: var(--mo-ink);
  color: var(--mo-paper);
}

@media (max-width: 720px) {
  .mo .mo-hero {
    gap: 16px;
  }
  .mo .mo-hero-cover {
    width: 104px;
    height: 140px;
  }
  .mo .mo-hero-main h2 {
    font-size: 24px;
  }
}

/* 统计：数字用黑体，热力用朱红；书架在手机上保持两列。 */
.mo .mo-stat-label {
  font-size: 12px;
  letter-spacing: 0.16em;
}
.mo .mo-stat-value {
  font: 700 28px/1.1 var(--mo-sans);
  letter-spacing: -0.02em;
}
.mo .mo-heat-cell.l0 { background: #f1efe9; }
.mo .mo-heat-cell.l1 { background: #f6ddd7; }
.mo .mo-heat-cell.l2 { background: #eab4a9; }
.mo .mo-heat-cell.l3 { background: #d97a68; }
.mo .mo-heat-cell.l4 { background: #c8452d; }

@media (max-width: 720px) {
  .mo .mo-shelf {
    grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
    gap: 20px 12px;
  }
}

.mo .mo-heat-legend i.l0 { background: #f1efe9; }
.mo .mo-heat-legend i.l1 { background: #f6ddd7; }
.mo .mo-heat-legend i.l2 { background: #eab4a9; }
.mo .mo-heat-legend i.l3 { background: #d97a68; }
.mo .mo-heat-legend i.l4 { background: #c8452d; }

/* 桌面阅读：把行宽收进 40rem，别让正文钻到右侧工具条下面。 */
@media (min-width: 901px) {
  .mo .mo-reader-canvas .mo-scroll-content {
    max-width: min(100%, 40rem);
  }
  .mo .mo-home-cover {
    width: 84px;
    height: 116px;
  }
}

/* 手机端整体收一档：首屏多放一行，封面略小，正文左右留白收紧。 */
@media (max-width: 720px) {
  .mo .mo-pane {
    padding: 14px 14px calc(76px + env(safe-area-inset-bottom));
  }
  .mo .mo-home-hero {
    padding: 4px 0 0;
  }
  .mo .mo-home-title {
    margin: 6px 0 12px;
    font: 700 30px/1.18 var(--mo-sans);
    letter-spacing: -0.03em;
  }
  .mo .mo-home-search {
    min-height: 42px;
    padding: 0 12px;
    border-radius: 9px;
    font-size: 13px;
  }
  .mo .mo-home-continue {
    gap: 11px;
    margin-top: 14px;
    padding: 12px;
    border-radius: 9px;
  }
  .mo .mo-home-cover {
    width: 54px;
    height: 76px;
  }
  .mo .mo-home-body b {
    font-size: 19px;
  }
  .mo .mo-home-body small {
    font-size: 10px;
  }
  .mo .mo-home-meta {
    font-size: 11.5px;
  }
  .mo .mo-home-bar {
    height: 4px;
    margin-top: 5px;
  }
  .mo .mo-home-go {
    padding: 8px 12px;
    font-size: 12px;
  }
  .mo .mo-home-sec {
    margin-top: 20px;
  }
  .mo .mo-home-sec-head h3 {
    font-size: 15px;
  }
  .mo .mo-home-updates {
    gap: 8px;
    margin-top: 10px;
  }
  .mo .mo-home-upcover {
    aspect-ratio: 3 / 4;
  }
  .mo .mo-home-update b {
    font-size: 12.5px;
  }
  .mo .mo-home-update small {
    font-size: 10.5px;
  }
  .mo .mo-home-stats {
    gap: 8px;
    margin-top: 12px;
  }
  .mo .mo-home-stat {
    min-height: 62px;
    padding: 9px 10px;
  }
  .mo .mo-home-stat b {
    font-size: 15px;
  }
  .mo .mo-home-stat small {
    font-size: 10.5px;
  }
  .mo .mo-home-links {
    gap: 8px;
    margin: 18px 0 6px;
  }
  .mo .mo-page-title h2 {
    font-size: 23px;
  }
  .mo .mo-shelf {
    grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
    gap: 20px 12px;
  }
}


/* 书库首屏：一条统计摘要 + 最近更新 3 本；不再有第二个首页入口 */
.mo .mo-shelf-summary {
  margin-top: 4px;
  color: var(--mo-ink-3);
  font-size: 12px;
  letter-spacing: 0.01em;
}
/* 书库页手机端：导入收成图标，把首屏让给继续读与全部书籍 */
@media (max-width: 720px) {
  .mo .mo-shelf-pane .mo-page-head {
    position: relative;
    display: block;
    margin-bottom: 14px;
    padding-right: 54px;
  }
  .mo .mo-shelf-pane .mo-page-title h2 {
    font-size: 27px;
  }
  .mo .mo-shelf-pane .mo-page-actions {
    position: absolute;
    top: 0;
    right: 0;
    width: auto;
  }
  .mo .mo-shelf-pane .mo-page-actions .mo-btn.primary {
    width: 44px;
    min-width: 44px;
    height: 44px;
    min-height: 44px;
    padding: 0;
    border-radius: 999px;
    font-size: 0;
    justify-content: center;
  }
  .mo .mo-shelf-pane .mo-page-actions .mo-btn.primary .mo-i {
    width: 18px;
    height: 18px;
  }
}

/* 书架多选：只留和选中相关的操作，手机上让出底部导航 */
.mo .mo-batchbar {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}
.mo .mo-batch-top {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;
}
.mo .mo-batchbar > .mo-batch-actions {
  width: 100%;
  min-width: 0;
  max-width: 100%;
}
.mo .mo-batch-top .mo-group-input {
  flex: 1;
  width: auto;
  min-width: 0;
}
.mo .mo-batch-top .mo-group-select {
  flex: 0 1 112px;
  min-width: 92px;
  max-width: 140px;
  padding: 5px 8px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: transparent;
  color: var(--mo-ink);
  font-size: 12px;
}
.mo .mo-batch-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
@media (max-width: 900px) {
  .mo.mo-selecting .mo-nav {
    display: none;
  }
  .mo.mo-selecting .mo-body {
    padding-bottom: 0;
  }
  .mo .mo-batchbar {
    margin: 10px 0 14px;
    padding: 10px 12px;
    border: 1px solid var(--mo-line);
    border-radius: 10px;
    background: var(--mo-paper-2);
    box-shadow: var(--mo-shadow);
  }
  .mo .mo-batch-actions {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding-bottom: 1px;
    scrollbar-width: none;
  }
  .mo .mo-batch-actions::-webkit-scrollbar {
    display: none;
  }
  .mo .mo-batch-actions .mo-btn {
    flex: none;
    min-height: 34px;
    white-space: nowrap;
  }
  /* 书架批量动作(全选/置顶/取消置顶/更新/信息/移出)比来源多:窄屏换行,别把最后几个按钮藏进横向滚动 */
  .mo .mo-shelf-pane .mo-batch-actions {
    flex-wrap: wrap;
    overflow-x: visible;
    padding-bottom: 0;
  }
}

/* 书库极简版：导入/管理收进顶栏的单个图标菜单 */
.mo .mo-head-side {
  position: relative;
}
.mo header.mo-head .mo-shelf-tool-btn {
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mo-ink-2);
}
.mo header.mo-head .mo-shelf-tool-btn:hover {
  background: var(--mo-paper-3);
  color: var(--mo-ink);
}
.mo header.mo-head .mo-shelf-tool-btn .mo-i {
  width: 17px;
  height: 17px;
}
.mo .mo-shelf-tool-scrim {
  position: fixed;
  inset: 0;
  z-index: 60;
}
.mo .mo-shelf-tool-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 61;
  min-width: 156px;
  padding: 6px;
  border: 1px solid var(--mo-line);
  border-radius: 12px;
  background: var(--mo-paper-2);
  box-shadow: 0 16px 34px -18px rgba(23, 23, 23, 0.35);
}
.mo .mo-shelf-tool-menu button {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 42px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mo-ink);
  font: 500 13.5px/1.2 var(--mo-sans);
  text-align: left;
  cursor: pointer;
}
.mo .mo-shelf-tool-menu button:hover {
  background: var(--mo-paper-3);
}
.mo .mo-shelf-tool-menu .mo-i {
  width: 16px;
  height: 16px;
  color: var(--mo-ink-3);
}
@media (max-width: 720px) {
  .mo header.mo-head.mo-head-shelf .mo-head-side {
    gap: 6px;
  }
  .mo header.mo-head.mo-head-shelf .mo-head-search,
  .mo header.mo-head.mo-head-shelf .mo-icon-btn[data-testid="refresh"] {
    width: 34px;
    height: 34px;
    min-height: 34px;
  }
}


/* 2026.12 · 顶栏与书墙共用同一条内容边 */
.mo header.mo-head {
  box-sizing: border-box;
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding-left: 28px;
  padding-right: 28px;
}
@media (max-width: 720px) {
  .mo header.mo-head {
    padding-left: 14px;
    padding-right: 14px;
  }
}
@media (min-width: 901px) {
  .mo header.mo-head {
    padding-left: 236px;
  }
}

.mo header.mo-head .mo-head-back {
  flex: none;
  width: 34px;
  height: 34px;
  min-height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--mo-ink-2);
  cursor: pointer;
}
.mo header.mo-head .mo-head-back:hover { background: var(--mo-paper-3); color: var(--mo-ink); }
.mo header.mo-head .mo-head-back .mo-i { width: 20px; height: 20px; }
.mo header.mo-head.mo-head-detail .mo-brand-mark,
.mo header.mo-head.mo-head-detail .mo-brand-icon {
  display: none;
}
@media (max-width: 900px) {
  .mo header.mo-head.mo-head-detail {
    padding-left: 48px;
  }
  .mo header.mo-head.mo-head-detail .mo-brand {
    margin-left: 0;
    margin-right: 0;
  }
}

/* ---------- 详情页：统一模块间距与层级 ---------- */
.mo .mo-detail-pane > .mo-hero { margin: 0 0 16px; }
.mo .mo-detail-pane > details.mo-download.mo-fold,
.mo .mo-detail-pane > .mo-intro-box,
.mo .mo-detail-pane > .mo-toc-block { margin: 0 0 16px; }
.mo .mo-detail-pane > :last-child { margin-bottom: 0; }
.mo .mo-detail-pane .mo-fold > summary {
  box-sizing: border-box;
  min-height: 48px;
  padding: 10px 18px;
  font-size: 15px;
  font-weight: 600;
}
.mo .mo-detail-pane .mo-intro-box > summary {
  box-sizing: border-box;
  min-height: 48px;
  padding: 10px 18px;
  font: 600 15px/1.4 var(--mo-sans);
  letter-spacing: 0;
}
.mo .mo-detail-pane .mo-intro-box .mo-intro { margin: 0 18px 16px; }
.mo .mo-detail-pane .mo-toc-block {
  padding: 16px 18px;
  margin-top: 0;
}
.mo .mo-detail-pane .mo-toc-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 12px;
}
.mo .mo-detail-pane .mo-toc-head h3 {
  margin: 0;
  font: 600 15px/1.4 var(--mo-sans);
  letter-spacing: 0;
}
.mo .mo-detail-pane .mo-toc-meta {
  color: var(--mo-ink-3);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.mo .mo-detail-pane .mo-toc-tools {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 12px;
}
.mo .mo-detail-pane .mo-toc-search-wrap {
  position: relative;
  display: block;
  flex: 1 1 auto;
  min-width: 200px;
  max-width: none;
  margin: 0;
}
.mo .mo-detail-pane .mo-toc-search-wrap .mo-i {
  position: absolute;
  left: 11px;
  top: 50%;
  width: 15px;
  height: 15px;
  transform: translateY(-50%);
  color: var(--mo-ink-3);
  pointer-events: none;
}
.mo .mo-detail-pane .mo-toc-smart {
  position: relative;
  display: flex;
  align-items: center;
  height: 40px;
  margin: 0 0 12px;
  padding-left: 34px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: var(--mo-paper-2);
}
.mo .mo-detail-pane .mo-toc-smart .mo-i {
  position: absolute;
  left: 11px;
  top: 50%;
  width: 15px;
  height: 15px;
  transform: translateY(-50%);
  color: var(--mo-ink-3);
  pointer-events: none;
}
.mo .mo-detail-pane .mo-toc-smart-input {
  flex: 1;
  min-width: 0;
  height: 38px;
  border: 0;
  background: none;
  font-size: 13px;
  outline: none;
}
.mo .mo-detail-pane .mo-toc-smart-btn {
  flex: none;
  height: 30px;
  margin-right: 5px;
  padding: 0 11px;
  border: 0;
  border-radius: 6px;
  background: var(--mo-paper-3);
  color: var(--mo-ink-2);
  font-size: 12px;
  cursor: pointer;
}
.mo .mo-detail-pane .mo-toc-smart-btn:disabled { opacity: .45; cursor: default; }
.mo .mo-detail-pane .mo-toc-search {
  width: 100%;
  height: 40px;
  padding: 0 12px 0 34px;
  border-radius: 8px;
  font-size: 13px;
}
.mo .mo-detail-pane .mo-toc-jump {
  gap: 8px;
  margin: 0;
}
.mo .mo-detail-pane .mo-toc-jump-label {
  color: var(--mo-ink-3);
  font-size: 12px;
}
.mo .mo-detail-pane .mo-toc-jump .mo-toc-jump-input {
  width: 92px;
  height: 38px;
  padding: 0 10px;
  border-radius: 8px;
  font-size: 13px;
}
.mo .mo-detail-pane .mo-toc-jump-btn {
  height: 38px;
  padding: 0 14px;
  border-radius: 8px;
  font-size: 13px;
}
.mo .mo-detail-pane .mo-toc {
  margin: 12px 0 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  column-gap: 24px;
}
@media (min-width: 600px) {
  .mo .mo-detail-pane .mo-toc { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .mo .mo-detail-pane .mo-toc li.volume { grid-column: 1 / -1; }
}
.mo .mo-detail-pane .mo-toc li {
  padding: 0;
  font-size: 13.5px;
}
.mo .mo-detail-pane .mo-toc li button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 10px 9px;
  border-radius: 6px;
  font-size: 13.5px;
  line-height: 1.45;
  text-align: left;
}
.mo .mo-detail-pane .mo-toc li.on button {
  background: var(--mo-accent-soft);
  color: var(--mo-accent-ink);
  font-weight: 600;
}
.mo .mo-detail-pane .mo-toc-current {
  margin-left: auto;
  flex: none;
  border: 1px solid #e7c4ba;
  border-radius: 999px;
  padding: 1px 6px;
  color: var(--mo-accent-ink);
  font-size: 10px;
  font-style: normal;
  font-weight: 500;
  line-height: 1.6;
}
.mo .mo-detail-pane .mo-toc li button:hover {
  background: var(--mo-paper-3);
}
.mo .mo-detail-pane .mo-toc li.volume {
  margin-top: 10px;
  padding: 6px 8px 2px;
}
.mo .mo-detail-pane .mo-toc-more-wrap {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--mo-line);
}
.mo .mo-detail-pane .mo-toc-more {
  width: 100%;
  height: 42px;
  border: 1px solid var(--mo-line);
  border-radius: 8px;
  background: var(--mo-paper-3);
  color: var(--mo-ink);
  font-size: 13px;
  cursor: pointer;
}
.mo .mo-detail-pane .mo-toc-more:hover { border-color: var(--mo-ink-3); }
.mo .mo-detail-pane .mo-toc-more span {
  margin-left: 6px;
  color: var(--mo-ink-3);
  font-size: 12px;
}
@media (max-width: 720px) {
  .mo .mo-detail-pane .mo-toc-tools { flex-direction: column; align-items: stretch; }
  .mo .mo-detail-pane .mo-toc-search-wrap { width: 100%; }
  .mo .mo-detail-pane .mo-toc-jump {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
  }
  .mo .mo-detail-pane .mo-toc-jump .mo-toc-jump-input { width: 100%; }
  .mo .mo-detail-pane .mo-toc li button {
    min-height: 44px;
    padding: 10px 8px;
    font-size: 14px;
  }
}

/* 2026.12 · detail A: one vertical read, files in ⋯, primary in thumb zone */
.mo .mo-detail-progress {
  grid-area: progress;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  color: var(--mo-ink-2);
  font-size: 12px;
}
.mo .mo-detail-progress-bar {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: var(--mo-line);
  overflow: hidden;
}
.mo .mo-detail-progress-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--mo-accent);
}
.mo .mo-detail-progress > span { white-space: nowrap; }
.mo .mo-detail-progress-title {
  max-width: 48%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mo .mo-detail-pane .mo-toc-all {
  width: 100%;
  min-height: 40px;
  margin-top: 8px;
  border: 0;
  border-top: 1px solid var(--mo-line);
  background: transparent;
  color: var(--mo-accent-ink);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.mo .mo-detail-pane .mo-toc-all:hover { color: var(--mo-accent); }
.mo .mo-detail-pane .mo-toc-loading {
  margin: 18px 0 8px;
  color: var(--mo-ink-3);
  font-size: 13px;
}
.mo .mo-detail-dock { display: none; }
.mo .mo-files-mask {
  position: fixed;
  inset: 0;
  z-index: 160;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 20px;
  background: rgba(23, 23, 23, 0.32);
}
.mo .mo-files-sheet {
  width: min(640px, 100%);
  max-height: min(78vh, 680px);
  overflow: auto;
  padding: 18px 20px 22px;
  border: 1px solid var(--mo-line);
  border-radius: 16px;
  background: var(--mo-paper);
  box-shadow: 0 24px 60px rgba(23, 23, 23, 0.18);
}
.mo .mo-files-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--mo-line);
}
.mo .mo-files-head b { display: block; font-size: 18px; }
.mo .mo-files-head .muted { display: block; margin-top: 3px; font-size: 12px; }
.mo .mo-files-sheet .mo-download { margin: 0 0 12px; }
.mo .mo-files-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 14px;
}
.mo .mo-files-actions .mo-btn { font-size: 12px; }
.mo .mo-files-sheet .mo-fold-summary .mo-tag { flex: none; white-space: nowrap; }
.mo .mo-files-sheet .mo-download:last-child { margin-bottom: 0; }
@media (min-width: 901px) {
  .mo .mo-detail-pane { max-width: 1040px; margin: 0 auto; }
  .mo .mo-detail-pane .mo-hero {
    display: grid;
    grid-template-columns: 180px minmax(0, 1fr);
    grid-template-areas: "cover main" "progress progress";
    column-gap: 30px;
    row-gap: 0;
    align-items: start;
  }
  .mo .mo-detail-pane .mo-hero-cover { width: 180px; height: 240px; }
  .mo .mo-detail-pane .mo-hero-main h2 {
    font: 700 32px/1.2 'Songti SC', 'Noto Serif SC', serif;
    letter-spacing: 0.02em;
  }
}
@media (max-width: 900px) {
  .mo .mo-detail-pane { padding-bottom: 148px; }
  .mo .mo-detail-pane .mo-hero-actions { display: none; }
  .mo .mo-detail-dock {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 54px;
    z-index: 55;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    border-top: 1px solid var(--mo-line);
    background: rgba(251, 251, 248, 0.96);
    backdrop-filter: blur(12px);
  }
  .mo .mo-detail-dock-meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
  }
  .mo .mo-detail-dock-meta b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
    font-weight: 600;
  }
  .mo .mo-detail-dock .mo-btn {
    flex: none;
    min-height: 44px;
    padding: 0 18px;
    border-radius: 8px;
  }
}


/* Progress as a full-width row directly under the cover/meta row */
.mo .mo-hero {
  display: grid;
  grid-template-columns: 136px minmax(0, 1fr);
  grid-template-areas: "cover main" "progress progress";
  column-gap: 26px;
  row-gap: 0;
  align-items: flex-start;
}
.mo .mo-hero .mo-cover,
.mo .mo-hero .mo-hero-cover { grid-area: cover; }
.mo .mo-hero .mo-hero-main { grid-area: main; }
.mo .mo-hero .mo-detail-progress { grid-area: progress; margin-top: 10px; }
@media (min-width: 901px) {
  .mo .mo-detail-pane .mo-hero {
    grid-template-columns: 180px minmax(0, 1fr);
    column-gap: 30px;
  }
}
@media (max-width: 720px) {
  .mo .mo-hero {
    grid-template-columns: 104px minmax(0, 1fr);
    column-gap: 16px;
  }
}

/* ===== Bento 书库首屏（m04688）：继续读大卡 + 统计/在读并排 + 全部书籍 ===== */
.mo .mo-bento {
  display: grid;
  gap: 14px;
  margin: 0 0 20px;
}
.mo .mo-bento-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}
.mo .mo-bento-kicker {
  margin: 0;
  color: var(--mo-ink-3);
  font: 500 11px/1 var(--mo-mono);
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.mo .mo-bento-head h2 {
  margin: 7px 0 4px;
  color: var(--mo-ink);
  font: 600 30px/1.15 var(--mo-serif);
  letter-spacing: -0.02em;
}
.mo .mo-bento-sub {
  margin: 0;
  color: var(--mo-ink-3);
  font-size: 12px;
}
.mo .mo-bento-continue {
  margin: 0;
  width: 100%;
}
.mo .mo-bento-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}
.mo .mo-bento-stat,
.mo .mo-bento-inread {
  min-height: 112px;
  padding: 13px 14px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2);
  text-align: left;
}
.mo .mo-bento-stat {
  display: flex;
  flex-direction: column;
  gap: 3px;
  cursor: pointer;
}
.mo .mo-bento-stat > span {
  color: var(--mo-ink-3);
  font-size: 12px;
}
.mo .mo-bento-stat > b {
  color: var(--mo-ink);
  font: 600 24px/1.15 var(--mo-serif);
}
.mo .mo-bento-stat > small {
  color: var(--mo-ink-2);
  font-size: 11.5px;
  line-height: 1.5;
}
.mo .mo-bento-inread {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.mo .mo-bento-sh {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.mo .mo-bento-sh b {
  color: var(--mo-ink);
  font-size: 13px;
  font-weight: 600;
}
.mo .mo-bento-sh span {
  color: var(--mo-ink-3);
  font-size: 11.5px;
}
.mo .mo-bento-minis {
  display: flex;
  gap: 6px;
  margin-top: 9px;
  overflow: hidden;
}
.mo .mo-bento-mini {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 54px;
  height: 76px;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 4px;
  background: var(--mo-paper-3);
  cursor: pointer;
}
.mo .mo-bento-mini img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mo .mo-bento-mini .mo-cover-glyph {
  color: #f4efe2;
  font-size: 16px;
}
.mo .mo-bento-empty {
  margin: 10px 0 0;
  color: var(--mo-ink-3);
  font-size: 11.5px;
}
.mo .mo-bento-allhead {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 12px;
  padding-top: 14px;
  border-top: 1px solid var(--mo-line);
}
.mo .mo-bento-allhead h3 {
  margin: 0;
  color: var(--mo-ink);
  font: 600 15px/1.2 var(--mo-sans);
}
.mo .mo-bento-allhead span {
  color: var(--mo-ink-3);
  font-size: 11.5px;
}
@media (max-width: 720px) {
  .mo .mo-bento {
    gap: 12px;
    margin-bottom: 16px;
  }
  .mo .mo-bento-head h2 {
    font-size: 27px;
  }
  .mo .mo-bento-row {
    gap: 10px;
  }
  .mo .mo-bento-stat,
  .mo .mo-bento-inread {
    min-height: 106px;
    padding: 11px 12px;
  }
  .mo .mo-bento-stat > b {
    font-size: 22px;
  }
  .mo .mo-bento-stat > small {
    font-size: 11px;
  }
  .mo .mo-bento-mini {
    width: 52px;
    height: 72px;
  }
}
@media (min-width: 901px) {
  .mo .mo-bento-head h2 {
    font-size: 34px;
  }
  .mo .mo-bento-stat > b {
    font-size: 26px;
  }
  .mo .mo-bento-mini {
    width: 58px;
    height: 80px;
  }
}

.mo .mo-bento-stat-foot {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-top: 8px;
}
.mo .mo-bento-minis {
  margin-top: auto;
}
@media (min-width: 721px) {
  .mo .mo-bento-mini {
    width: 120px;
    height: 160px;
  }
}

@media (max-width: 720px) {
  .mo .mo-shelf {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

/* ===== 第二轮体验票（#222–#227）追加样式 ===== */

/* 触控目标 ≥44×44（#226 分组弹窗）；用双重 class 提高优先级压过 .mo .mo-btn.tiny 的 30px。 */
.mo .mo-btn.mo-touch-btn,
.mo button.mo-touch-btn,
.mo-icon-btn.mo-touch-btn {
  min-width: 44px;
  min-height: 44px;
}
.mo-icon-btn.mo-touch-btn {
  width: 44px;
  height: 44px;
}

/* 设置面板：常用区外露 + 作用域说明（#222） */
.mo-settings-basic {
  margin: 10px 0 2px;
  padding: 10px 12px 6px;
  border: 1px solid var(--mo-line);
  border-radius: 10px;
  background: var(--mo-paper-2, rgba(0, 0, 0, 0.02));
}
.mo-settings-basic .mo-slider {
  margin: 8px 0;
}
.mo-settings-basic .mo-theme-row {
  margin: 8px 0;
}
.mo-settings-scope-note {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--mo-ink-2, var(--muted));
}

/* 「接着读」横幅（#225）：书名完整可读，不截断 */
.mo-home-body .mo-home-name,
.mo .mo-home-body .mo-home-name {
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
  overflow-wrap: anywhere;
  line-height: 1.25;
}

/* 关于页「技术详情」（#223） */
.mo-about-tech {
  margin-top: 8px;
  border-top: 1px solid var(--mo-line);
  padding-top: 6px;
}
.mo-about-tech > summary {
  min-height: 40px;
  display: flex;
  align-items: center;
  cursor: pointer;
  font-size: 13px;
  color: var(--mo-ink-2, var(--muted));
  list-style: none;
}
.mo-about-tech > summary::-webkit-details-marker {
  display: none;
}
.mo-about-tech > summary::before {
  content: '▸';
  margin-right: 6px;
  font-size: 11px;
  color: var(--mo-ink-3, var(--muted));
}
.mo-about-tech[open] > summary::before {
  content: '▾';
}
.mo-about-tech-row {
  align-items: flex-start;
}

/* 存储页 0 B 说明（#224） */
.mo-storage-empty-note {
  margin: 10px 0 2px;
  padding: 10px 12px;
  border: 1px dashed var(--mo-line);
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.6;
}

/* 书源管理（#226）：URL 弱化、编辑页高级折叠、字典说明 */
.mo .mo-sources li .mo-source-url {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 40%;
  font-size: 10.5px;
  color: var(--mo-ink-3);
  opacity: 0.75;
}
@media (max-width: 720px) {
  .mo .mo-sources li .mo-source-url {
    display: none;
  }
}
.mo-source-advanced {
  margin-top: 10px;
  border-top: 1px solid var(--mo-line);
  padding-top: 8px;
}
.mo-source-advanced > summary {
  min-height: 40px;
  display: flex;
  align-items: center;
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  color: var(--mo-ink-2, var(--muted));
  list-style: none;
}
.mo-source-advanced > summary::-webkit-details-marker {
  display: none;
}
.mo-source-advanced > summary::before {
  content: '▸';
  margin-right: 6px;
  font-size: 11px;
  color: var(--mo-ink-3, var(--muted));
}
.mo-source-advanced[open] > summary::before {
  content: '▾';
}
.mo-source-hint,
.mo-dict-hint {
  margin: 6px 0;
  font-size: 12px;
  line-height: 1.5;
}

/* 订阅页（#227）：底部导航激活态图标与文字间距 */
@media (max-width: 720px) {
  .mo .mo-nav button {
    gap: 4px;
  }
  .mo .mo-nav button .mo-nav-label {
    letter-spacing: 0.08em;
  }
}
</style>
