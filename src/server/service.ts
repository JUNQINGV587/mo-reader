import { createHash } from 'node:crypto'
import { Service } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { stat } from 'node:fs/promises'
import { createReadStream, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { VERSION } from '../core/version.js'
import { bookSourceStorageKey as sourceKey } from '../core/reader/storage-key.js'
import {
  addReadingTime,
  aggregateReadingStats,
  normalizeReadingTime,
  type AggregatableBook,
} from '../core/reader/stats.js'
import { parseSource, type BookSource } from '../core/model/source.js'
import { formatSourceError, formatSourceImportError } from '../core/model/source-errors.js'
import { dictRuleKey, parseDictRule, type DictRule } from '../core/model/dict.js'
import { AnalyzeRule } from '../core/rules/analyze-rule.js'
import { withJsLogs } from '../core/rules/js.js'
import { analyzeExplore, parseExploreCategories } from '../core/source/explore.js'
import { isExploreEnabled } from '../core/source/filter.js'
import { parseRssSources } from '../core/rss/source.js'
import { parseFeed } from '../core/rss/feed.js'
import {
  mergeRssArticles,
  normalizeRssGroup,
  RSS_CONTENT_MAX,
  type RssArticle,
} from '../core/rss/library.js'
import {
  fetchBinary,
  fetchText,
  openMediaStream,
  type MediaStreamOptions,
  type MediaStreamResult,
} from '../core/net/http.js'
import { assertPublicHttpUrl } from '../core/net/guard.js'
import { autoTaskDue, normalizeAutoTask } from '../core/system/auto-task.js'
import {
  buildExploreRequest,
  buildRequest,
  buildSearchRequest,
  parseHeaders,
  splitUrlOptions,
  type RequestSpec,
} from '../core/source/url.js'
import {
  analyzeBookInfo,
  analyzeChapterContent,
  analyzeContent,
  analyzeSearch,
  analyzeToc,
  contentKindOf,
  contentKindOfType,
  htmlToText,
} from '../core/source/analyze.js'
import { buildReviewSummaryRequest, parseReviewSummary, reviewRule, summaryIsConfigured } from '../core/source/review.js'
import { dedupeSearchResults } from '../core/source/search-results.js'
import { mapSwitchProgress, matchBookName, sameAuthorName } from '../core/source/switch.js'
import { openReaderStorage } from './storage.js'
import { clearLegacyReadingDataOnce } from './legacy-reading-cleanup.js'
import { convertChineseText, pinyinEntries } from './chinese.js'
import { clearAllChapterCache, clearChapterCache, readCachedChapter, writeCachedChapter } from './cache.js'
import {
  DEFAULT_RETRY_BASE_MS,
  DOWNLOAD_KIND,
  DownloadCoordinator,
  downloadEntryKey,
  ensureChapterCached,
  isActiveJob,
  recoverInterruptedJobs,
  type ChapterDownload,
  type DownloadHost,
} from './download.js'
import {
  MEDIA_DOWNLOAD_KIND,
  MediaDownloadCoordinator,
  PermanentMediaError,
  type MediaChapterDownload,
  type MediaDownloadHost,
  type MediaEntryKind,
  type MediaFileRecord,
} from './media-download.js'
import {
  assertMediaFilesOnDisk,
  clearBookMediaDirs,
  clearMediaDir,
  clearMediaRoot,
  mediaEntryKey,
  mediaFileName,
  mediaFileIdOf,
  mediaRoot,
  mediaFileSize,
  mediaStoreId,
  prepareMediaDir,
  recordedBytesMatch,
  saveMediaStream,
} from './media-cache.js'
import { assertCompleteMediaResponse, assertWrittenLength } from './media-integrity.js'
import {
  MAX_MEDIA_QUOTA_BYTES,
  MEDIA_QUOTA_WARN_RATIO,
  exportUsage,
  formatQuotaBytes,
  mediaUsage,
  resolveMediaQuota,
  textCacheUsage,
  type QuotaSource,
} from './storage-usage.js'
import { clearHlsPartial, downloadHlsChapter } from './hls.js'
import { buildEpub } from './epub-export.js'
import { assertEmbeddableFont } from './pdf-export.js'
import { loadCoverImage } from './export-cover.js'
import {
  BACKUP_KIND,
  BackupCoordinator,
  backupArtifactAvailable,
  cleanupExpiredBackups,
  recoverInterruptedBackups,
  type BackupHost,
  type BackupJob,
} from './backup.js'
import {
  BACKUP_IMPORT_KIND,
  BackupImportCoordinator,
  cleanupExpiredBackupImports,
  recoverInterruptedBackupImports,
  type BackupImportHost,
  type BackupImportJob,
} from './backup-import.js'
import {
  WEBDAV_TRANSFER_KIND,
  WebdavTransferCoordinator,
  cleanupExpiredWebdavTransfers,
  recoverInterruptedWebdavTransfers,
  type WebdavTransferHost,
  type WebdavTransferJob,
} from './webdav-transfer.js'
import {
  SearchJobCoordinator,
  cleanupExpiredSearchJobs,
  recoverInterruptedSearchJobs,
  type SearchJobHost,
} from './search-job.js'
import { BACKUP_TOKEN_TTL_MS } from '../core/reader/backup.js'
import {
  TTS_CHUNK_CHARS,
  TTS_TEXT_MAX,
  TtsRuleError,
  buildTtsRequest,
  decodeTtsResponse,
  normalizeTtsHttpRules,
  normalizeTtsRate,
  splitTtsText,
  ttsRuleProblem,
  type TtsDecodedResponse,
} from '../core/reader/tts.js'
import {
  WEBDAV_PASSWORD_MAX,
  WEBDAV_SETTING_KEYS,
  isPrivateWebdavHost,
  normalizeWebdavConfig,
  parseWebdavAddress,
  publicWebdavConfig,
  withoutWebdavSettings,
  type WebdavConfig,
} from '../core/webdav/config.js'
import { WebdavClient, type WebdavFetch } from '../core/webdav/client.js'
import { deleteExportArtifact, listExportArtifacts } from './export-files.js'
import {
  EXPORT_KIND,
  ExportCoordinator,
  cleanupExpiredExports,
  contentTypeOf,
  exportArtifactExists,
  exportFailedDisplayName,
  exportRoot,
  type ExportFormat,
  type ExportHost,
} from './exports.js'
import {
  BACKUP_ROUTE_PATH,
  EXPORT_FAILED_ROUTE_PATH,
  EXPORT_ROUTE_PATH,
  LOCAL_MEDIA_ROUTE_PATH,
  LOCAL_PDF_ROUTE_PATH,
  isArtifactRefusal,
  registerArtifactRoute,
  registerProtectedFileRoute,
  type ArtifactDescriptor,
  type ArtifactLookupResult,
  type FileArtifactDescriptor,
} from './routes.js'
import { registerPdfjsAssetRoute } from './pdfjs-assets.js'
import {
  MEDIA_ROUTE_PATH,
  MediaRegistry,
  contentTypeForExt,
  defaultExtForKind,
  extFromUrl,
  mediaUrlOf,
  registerMediaRoute,
  safeMediaName,
  type MediaEntry,
  type MediaKind,
} from './media.js'
import { listCustomFonts, readCustomFont, removeCustomFont, saveCustomFont } from './fonts.js'
import { isKnownTheme, normalizeCustomThemes } from '../core/reader/theme.js'
import {
  BOOK_OVERRIDE_FIELDS,
  defaultGroupSettings,
  mergeReaderSettings,
  normalizeBookOverrides,
  normalizeReaderSettings,
  normalizeReaderSettingsPatch,
  settingsGroup,
  type SettingsGroupKey,
} from '../core/reader/settings.js'
import { parseShelfImport, shelfDedupKeys } from '../core/reader/shelf-transfer.js'
import {
  groupRefreshAllowed,
  mergeBookGroups,
  normalizeBookGroup,
  normalizeBookGroupName,
  type BookGroup,
} from '../core/reader/shelf-groups.js'
import {
  LOCAL_PDF_ORIGINAL,
  hasLocalPdfOriginal,
  importLocalBuffer,
  isLocalBookFile,
  isLocalPdfRecord,
  localBookId,
  localContent,
  localRoot,
  localToc,
  readLocalBook,
  updateLocalChapterContent,
  updateLocalChapterTitle,
  removeLocalBook,
} from './local.js'
import { extractArchiveEntries, isArchiveName } from '../core/import/archive.js'
import { normalizeTxtTocRules } from '../core/import/txt-rules.js'

export { REMOTE_METHODS } from '../core/remote-methods.js'
import { REMOTE_METHODS } from '../core/remote-methods.js'

type Args = Record<string, unknown> | undefined

/** pageHint 只是服务端按约 800 字/页给出的粗估，真实定位由阅读器 findPageFor 完成。 */
const SEARCH_PAGE_HINT_CHARS = 800
/** #218 封面代取缓存:同 URL 10 分钟内复用;最多留 100 条 data: URL,超了丢最旧的。 */
const COVER_DATA_URL_TTL_MS = 10 * 60_000
const COVER_DATA_URL_CACHE_MAX = 100
/** 结果片段在首个命中前后各保留的字数。 */
const SEARCH_SNIPPET_CONTEXT = 30
/** HTTP TTS 单次请求超时与音频上限：一段几百字音频远小于 8MB。 */
const TTS_FETCH_TIMEOUT_MS = 25_000
const TTS_AUDIO_MAX_BYTES = 8 * 1024 * 1024
/** 一次朗读请求允许拼接的总音频上限，避免长段落把内存和响应撑爆。 */
const TTS_AUDIO_TOTAL_MAX_BYTES = 24 * 1024 * 1024

/** 把网络/规则异常收成页面能直接显示的一句话。 */
function ttsRequestError(error: unknown): string {
  if (error instanceof TtsRuleError) return error.message
  if (error instanceof Error && error.message) {
    if (error.message === 'fetch failed') return '请求语音接口失败：网络不通'
    if (error.message.includes('aborted')) return '请求语音接口超时'
    return error.message
  }
  return '请求语音接口失败'
}

/** 重新导入同一文件时，这些用户侧状态要沿用旧记录，否则书架位置与阅读进度会被重置。 */
const LOCAL_BOOK_KEEP_FIELDS = [
  'createdAt',
  'pinned',
  'group',
  'lastReadAt',
  'simulateEnabled',
  'simulateStartDate',
  'simulateStartChapter',
  'simulateDailyChapters',
  'durChapterIndex',
  'durChapterTitle',
] as const

function countOccurrences(value: string, key: string): number {
  if (!key) return 0
  let count = 0
  let index = value.indexOf(key)
  while (index >= 0) {
    count += 1
    index = value.indexOf(key, index + key.length)
  }
  return count
}

function searchSnippet(value: string, start: number, length: number): string {
  const from = Math.max(0, start - SEARCH_SNIPPET_CONTEXT)
  const to = Math.min(value.length, start + length + SEARCH_SNIPPET_CONTEXT)
  const body = value.slice(from, to).replace(/\s+/g, ' ').trim()
  return `${from > 0 ? '…' : ''}${body}${to < value.length ? '…' : ''}`
}

function stringArg(args: Args, name: string): string {
  const value = args?.[name]
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`缺少参数 ${name}`)
  }
  return value.trim()
}

/** #t202c 批注单段区间：段落序号 + 段内字符区间（start 含、end 不含）。 */
interface NoteRange {
  paragraphIndex: number
  start: number
  end: number
}

/**
 * #t202c 规范化单段区间：paragraphIndex/start/end 必须是有限数值，截断为非负整数；
 * end<=start（截断后）视为非法丢弃。返回 null 表示非法。
 */
function normalizeNoteRange(raw: unknown): NoteRange | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const p = Number(r.paragraphIndex)
  const s = Number(r.start)
  const e = Number(r.end)
  if (!Number.isFinite(p) || !Number.isFinite(s) || !Number.isFinite(e)) return null
  const paragraphIndex = Math.max(0, Math.trunc(p))
  const start = Math.max(0, Math.trunc(s))
  const end = Math.max(0, Math.trunc(e))
  if (end <= start) return null
  return { paragraphIndex, start, end }
}

/**
 * #t202c 规范化多段 ranges 数组：逐项丢弃非法段，相同区间（段号+起止）去重保序，
 * 最多保留 64 段；非数组返回空数组。
 */
function normalizeNoteRanges(raw: unknown): NoteRange[] {
  if (!Array.isArray(raw)) return []
  const out: NoteRange[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const r = normalizeNoteRange(item)
    if (!r) continue
    const key = `${r.paragraphIndex}:${r.start}-${r.end}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(r)
    if (out.length >= 64) break
  }
  return out
}

/**
 * #t202c 读出规范化：记录已有合法 ranges 时原样返回；旧记录无 ranges 时按顶层
 * anchor 字段合成 ranges:[单段]（顶层区间有效才合成）；都不成立原样返回（旧记录仍可读）。
 * 只做视图层合成，不改动库内记录。
 */
function withNoteRanges(record: Record<string, unknown>): Record<string, unknown> {
  const anchor = record.anchor
  if (!anchor || typeof anchor !== 'object') return record
  const a = anchor as Record<string, unknown>
  if (Array.isArray(a.ranges) && a.ranges.length > 0) return record
  const single = normalizeNoteRange(a)
  if (!single) return record
  return { ...record, anchor: { ...a, ranges: [single] } }
}

/** 订阅文章 id 按链接稳定生成；没有链接时退到标题+日期+序号。 */
function rssArticleId(sourceId: string, link: string, title: string, date: string, index: number): string {
  const seed = link || `${title}|${date}|${index}`
  return createHash('sha1').update(`${sourceId}|${seed}`).digest('hex').slice(0, 16)
}

/** Legado 的 RssSource 里正文规则可能是字符串，也可能是 { content }。 */
function rssContentRule(record: Record<string, unknown>): string {
  const raw = record.ruleContent ?? record.ruleArticleContent
  if (typeof raw === 'string') return raw.trim()
  if (raw && typeof raw === 'object') {
    const content = (raw as Record<string, unknown>).content
    if (typeof content === 'string') return content.trim()
  }
  return ''
}

/** 取消搜索会中断 fetch，不同运行时抛出的中止错误统一按 AbortError 识别。 */
function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError')
}

/**
 * 连接测试的配置草稿：按「字段是否出现」区分「没改」与「改成空」。
 * 密码草稿是空串时沿用已存密码——页面拿不到原密码，只能这样保留。
 */
function webdavDraftFromArgs(args: Args | undefined, stored: WebdavConfig): WebdavConfig {
  if (!args || typeof args !== 'object') return stored
  const has = (name: string) => Object.prototype.hasOwnProperty.call(args, name)
  return {
    url: has('url') && typeof args.url === 'string' ? args.url.trim() : stored.url,
    username: has('username') && typeof args.username === 'string' ? args.username.trim() : stored.username,
    password: has('password') && typeof args.password === 'string' && args.password !== ''
      ? args.password
      : stored.password,
    allowPrivate: typeof args.allowPrivate === 'boolean' ? args.allowPrivate : stored.allowPrivate,
  }
}

function sameRequest(a: RequestSpec, b: RequestSpec): boolean {
  return a.url === b.url && a.method === b.method && (a.body ?? '') === (b.body ?? '')
}

const DEBUG_KIND_LABELS: Record<string, string> = {
  search: '搜索',
  explore: '发现',
  bookInfo: '详情',
  toc: '目录',
  content: '正文',
}

/** 原始返回最多回传 200k 字符；result 是独立字段，不受这段截断影响。 */
const DEBUG_RAW_LIMIT = 200_000

interface DebugRequestSummary {
  method: string
  url: string
  body?: string
}

interface DebugReport {
  /** 旧字段：保持与旧前端一致。 */
  type: string
  /** 环节标识（search/explore/bookInfo/toc/content），失败时即失败环节。 */
  kind: string
  /** 环节名，前端直接展示。 */
  label: string
  /** 命中/条目数：搜索与发现为书目数，目录为章节数，详情/正文为 0 或 1。 */
  count: number
  elapsedMs: number
  /** 请求摘要（method/url/body），请求尚未发出也能看到。 */
  request: DebugRequestSummary | null
  status: number | null
  /** 最终地址（跟随重定向后）。 */
  url: string
  result: unknown
  raw: string
  rawLength: number
  rawTruncated: boolean
  /** @js 规则执行日志（log / java.log），失败时也保留已产生的部分。 */
  logs: string[]
  error: { message: string; stack: string } | null
}

function optionalStringArg(args: Args, name: string): string {
  const value = args?.[name]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 搜索范围：scope 是参与搜索的书源 URL；兼容 { sourceUrls } 形态。
 * null 表示全部启用书源，空数组表示一个源都不搜（与旧 searchBooks 语义一致）。
 */
function searchScopeOf(args: Args): string[] | null {
  const raw = args?.scope
  if (Array.isArray(raw)) {
    return raw.filter((url): url is string => typeof url === 'string')
  }
  if (raw && typeof raw === 'object') {
    const nested = (raw as { sourceUrls?: unknown }).sourceUrls
    if (Array.isArray(nested)) return nested.filter((url): url is string => typeof url === 'string')
  }
  if (Array.isArray(args?.sourceUrls)) {
    return args!.sourceUrls.filter((url): url is string => typeof url === 'string')
  }
  return null
}

function debugErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || '调试失败'
  return String(error)
}

function debugErrorStack(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.name + ': ' + error.message
  return ''
}

/** 各环节的「命中/条目数」：搜索、发现、目录是数组长度，详情/正文是单条。 */
function debugCount(kind: string, result: unknown): number {
  if (kind === 'search' || kind === 'explore' || kind === 'toc') {
    return Array.isArray(result) ? result.length : 0
  }
  if (kind === 'bookInfo') {
    const info = result as { name?: unknown } | null
    return info && typeof info.name === 'string' && info.name ? 1 : 0
  }
  if (kind === 'content') {
    return typeof result === 'string' && result.trim() ? 1 : 0
  }
  return 0
}

function requireRequest(request: RequestSpec | null): RequestSpec {
  if (!request) throw new Error('无法生成请求地址')
  return request
}

/** 直链响应头声明为 HLS：改走 playlist 下载，避免把 playlist 文本当成媒体文件落盘。 */
class HlsMediaDetected extends Error {
  readonly url: string
  readonly headers: Record<string, string>

  constructor(url: string, headers: Record<string, string>) {
    super('检测到 HLS 播放列表')
    this.name = 'HlsMediaDetected'
    this.url = url
    this.headers = { ...headers }
  }
}

/** 在线检查并发上限与超时范围：一次只打 8 个源，单请求 0.5–30 秒。 */
const SOURCE_CHECK_CONCURRENCY = 8

/** 搜索抓取并发上限（#145）：一次最多打 8 个书源，其余排队，取消时未开始的不再请求。 */
const SEARCH_CONCURRENCY = 8

/** 先到取消标记的保留时长（#145）：避免 cancelSearch 先于 searchBooks 到达时丢失取消。 */
const SEARCH_CANCEL_TTL_MS = 60_000
const SOURCE_CHECK_TIMEOUT_MS = 5000
const SOURCE_CHECK_TIMEOUT_MIN_MS = 500
const SOURCE_CHECK_TIMEOUT_MAX_MS = 30_000

/** 导入书源的远程抓取上限：5 MB 响应体、默认 20 秒超时（测试可传更小的 timeoutMs）。 */
const SOURCE_IMPORT_TIMEOUT_MS = 20_000
const SOURCE_IMPORT_TIMEOUT_MIN_MS = 500
const SOURCE_IMPORT_TIMEOUT_MAX_MS = 60_000
const SOURCE_IMPORT_MAX_BYTES = 5 * 1024 * 1024

interface SourceCheckResult {
  url: string
  ok: boolean
  status: number | null
  elapsedMs: number
  error: string
}

/** 取 createdAt 最新的一条；空列表返回 null。 */
function latestOf<T extends { createdAt: number }>(jobs: Array<T | null | undefined>): T | null {
  const list = jobs.filter((job): job is T => Boolean(job))
  list.sort((left, right) => right.createdAt - left.createdAt)
  return list[0] ?? null
}

function clampCheckTimeout(value: unknown): number {
  const raw =
    typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : SOURCE_CHECK_TIMEOUT_MS
  return Math.min(SOURCE_CHECK_TIMEOUT_MAX_MS, Math.max(SOURCE_CHECK_TIMEOUT_MIN_MS, raw))
}

function checkErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return '请求超时'
    return error.message || '请求失败'
  }
  return String(error)
}

function clampImportTimeout(value: unknown): number {
  const raw =
    typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : SOURCE_IMPORT_TIMEOUT_MS
  return Math.min(SOURCE_IMPORT_TIMEOUT_MAX_MS, Math.max(SOURCE_IMPORT_TIMEOUT_MIN_MS, raw))
}

/** 输入是 http/https 绝对地址时按远程书源处理。 */
function isRemoteImportUrl(payload: string): boolean {
  return /^https?:\/\//i.test(payload)
}

/** 抓取远程书源：走 fetchText 的 SSRF 守卫（含私网/DNS 复检）与逐跳重定向。 */
async function downloadRemoteSources(url: string, timeoutMs: number): Promise<string> {
  const result = await fetchText(url, {
    timeoutMs,
    maxBytes: SOURCE_IMPORT_MAX_BYTES,
    headers: { Accept: 'application/json,*/*;q=0.8' },
  })
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`下载书源失败：HTTP ${result.status}`)
  }
  return result.text
}

/** 把传输层的裸错误换成可照做的中文；私网拒绝等已是中文的原样保留。 */
function importDownloadError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return new Error('下载书源超时，请检查网络或稍后重试')
  }
  if (message === '响应体过大') return new Error('书源文件超过 5 MB，无法导入')
  if (
    /fetch failed|failed to fetch|econnrefused|enotfound|etimedout|eai_again|socket hang up|networkerror/i.test(
      message,
    )
  ) {
    return new Error('下载书源失败，请检查网络或地址')
  }
  return error instanceof Error ? error : new Error(message)
}

async function checkOneSource(url: string, timeoutMs: number): Promise<SourceCheckResult> {
  const started = Date.now()
  try {
    const response = await fetchText(url, { timeoutMs })
    const ok = response.status >= 200 && response.status < 400
    return {
      url,
      ok,
      status: response.status,
      elapsedMs: Date.now() - started,
      error: ok ? '' : `HTTP ${response.status}`,
    }
  } catch (error) {
    return {
      url,
      ok: false,
      status: null,
      elapsedMs: Date.now() - started,
      error: checkErrorMessage(error),
    }
  }
}

export class ReaderService extends TypertRemoteService {
  static inject = ['storageDomain']

  db: any = null

  /** 下载作业协调器，按需创建；测试可直接改 downloadRetryBaseMs 缩短重试间隔。 */
  downloadsCoordinator: DownloadCoordinator | null = null

  /** 导出作业协调器，按需创建；产物落导出目录并由受保护路由下发。 */
  exportsCoordinator: ExportCoordinator | null = null

  /** 整包备份协调器（#130），按需创建；产物同样落导出目录，但只走一次性 token。 */
  backupCoordinator: BackupCoordinator | null = null

  /** 备份导入协调器（#132）：预览计划留在内存，写库复用 jobs 表。 */
  backupImportCoordinator: BackupImportCoordinator | null = null

  /** WebDAV 上传下载协调器（#133）：进度与取消复用 jobs 表。 */
  webdavTransferCoordinator: WebdavTransferCoordinator | null = null

  /** 搜索作业协调器（#150）：复用 jobs 表，支持边搜边出、取消与关页恢复。 */
  searchJobCoordinator: SearchJobCoordinator | null = null

  /** 媒体离线下载协调器（#112），按需创建；与文字下载共用作业表与暂停/重试语义。 */
  mediaDownloadsCoordinator: MediaDownloadCoordinator | null = null

  /** 媒体代理登记表：token 只在内存里，服务重启即失效。 */
  mediaRegistry: MediaRegistry | null = null

  /** 上游流式抓取实现，默认 openMediaStream；测试可替换成不联网的假实现。 */
  mediaStreamOpener: ((url: string, options: MediaStreamOptions) => Promise<MediaStreamResult>) | null = null

  downloadRetryBaseMs = DEFAULT_RETRY_BASE_MS

  /** WebDAV 请求实现（#131），默认用 Node 内置 fetch；测试注入假实现即可不联网。 */
  webdavFetch: WebdavFetch | null = null

  /** WebDAV 连通测试超时（毫秒）。 */
  webdavTimeoutMs = 15000

  /** 配额读改串行：并发章节发布会同时触发淘汰，排队执行避免重复删同一本书。 */
  storageLock: Promise<unknown> | null = null

  /** 搜索取消控制器（#145）：token → controller，搜索作业结束即清理，避免泄漏。 */
  searchCancellations = new Map<string, AbortController>()

  /** 先到的取消（#145）：cancelSearch 可能先于 searchBooks 处理，拿到的 token 在有效期内立即取消。 */
  cancelledSearchTokens = new Map<string, number>()
  coverDataUrlCache = new Map<string, { dataUrl: string; at: number }>()

  constructor(ctx: any, _options: any = {}) {
    super(ctx, 'reader')
    const service: any = this
    for (const name of REMOTE_METHODS) {
      // 与旧实现同一套运行时注册方式：程序化地套用 @Remote 的初始化器。
      ;(Remote as any)(name)(null, {
        name,
        private: false,
        static: false,
        addInitializer(fn: any) {
          fn.call(service)
        },
      })
    }
  }

  async [Service.init]() {
    this.db = await openReaderStorage(this.ctx)
    // 升级到 GPU 文字阅读后的一次性清理（#204）：只清空旧的笔记/书签/阅读进度，
    // 书籍/章节/书源/字典/分组/每本书设置/全局设置（含登录态与 WebDAV）/订阅/作业/
    // 下载与媒体索引/日志全部保留。失败不阻止启动，也不写已清理标记，下次启动重试。
    try {
      await clearLegacyReadingDataOnce(this.db)
    } catch {
      // 清理失败不影响启动；标记未写入，下次启动会重试。
    }
    // 重启后残留的 running/queued 作业没人接手：标为暂停并注明原因。
    try {
      await recoverInterruptedJobs(this.db.jobs)
    } catch {
      // 作业恢复失败不应阻止服务启动。
    }
    // 搜索作业（#150）也要收口：先由通用恢复把 running 标成 paused，再统一标为已中断。
    try {
      await recoverInterruptedSearchJobs(this.db.jobs)
    } catch {
      // 恢复失败不影响启动。
    }
    // 导出产物只保留 24 小时：启动时扫一次，导出前再顺带清（不启定时器）。
    try {
      await cleanupExpiredExports(this.db.jobs)
    } catch {
      // 清理失败不影响启动。
    }
    try {
      await cleanupExpiredSearchJobs(this.db.jobs)
    } catch {
      // 清理失败不影响启动。
    }
    // 备份作业与半成品同样要在启动时收口，避免重启后留下假的「进行中」。
    try {
      await recoverInterruptedBackups(this.db.jobs)
      await cleanupExpiredBackups(this.db.jobs)
      await recoverInterruptedBackupImports(this.db.jobs)
      await cleanupExpiredBackupImports(this.db.jobs)
      await recoverInterruptedWebdavTransfers(this.db.jobs)
      await cleanupExpiredWebdavTransfers(this.db.jobs)
    } catch {
      // 清理失败不影响启动。
    }
    this.registerExportRoute()
    this.registerBackupRoute()
    this.registerLocalPdfRoute()
    this.registerPdfjsAssetRoute()
    this.registerMediaRoute()
    this.registerLocalMediaRoute()
    const ctx = this.ctx as any
    ctx.effect(
      () => async () => {
        try {
          await this.searchJobCoordinator?.shutdown()
        } finally {
          this.searchJobCoordinator = null
        }
        try {
          await this.webdavTransferCoordinator?.shutdown()
        } finally {
          this.webdavTransferCoordinator = null
        }
        try {
          await this.backupImportCoordinator?.shutdown()
        } finally {
          this.backupImportCoordinator = null
        }
        try {
          await this.backupCoordinator?.shutdown()
        } finally {
          this.backupCoordinator = null
        }
        try {
          await this.exportsCoordinator?.shutdown()
        } finally {
          this.exportsCoordinator = null
        }
        try {
          await this.mediaDownloadsCoordinator?.shutdown()
        } finally {
          this.mediaDownloadsCoordinator = null
        }
        try {
          await this.downloadsCoordinator?.shutdown()
        } finally {
          this.downloadsCoordinator = null
        }
        await this.db?.domain?.close?.()
        this.db = null
      },
      'reader: close storage',
    )
  }

  async state() {
    return {
      ok: true,
      version: VERSION,
      methods: REMOTE_METHODS,
      dataDir: dirname(mediaRoot()),
    }
  }

  async listSources() {
    const sources: BookSource[] = []
    for (const [, value] of this.requireDb().sources.entries()) {
      sources.push(value as BookSource)
    }
    sources.sort((a, b) => (a.bookSourceName ?? '').localeCompare(b.bookSourceName ?? '', 'zh'))
    return { sources }
  }

  async importSources(args: Args) {
    let payload = stringArg(args, 'payload')
    const remote = isRemoteImportUrl(payload)
    if (remote) {
      try {
        payload = await downloadRemoteSources(payload, clampImportTimeout(args?.timeoutMs))
      } catch (error) {
        throw importDownloadError(error)
      }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(payload)
    } catch {
      throw new Error(remote ? '下载的内容不是合法的 JSON' : '不是合法的 JSON')
    }

    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).bookSources)
        ? (parsed as any).bookSources
        : [parsed]

    let added = 0
    let updated = 0
    const errors: Array<{ url: string; message: string }> = []

    for (const [index, item] of list.entries()) {
      const url = typeof (item as any)?.bookSourceUrl === 'string' ? (item as any).bookSourceUrl : ''
      let source: BookSource
      try {
        source = parseSource(item)
      } catch (error) {
        errors.push({ url, message: formatSourceImportError(index, error) })
        continue
      }
      try {
        const key = sourceKey(source.bookSourceUrl)
        const existed = this.requireDb().sources.get(key) !== undefined
        await this.requireDb().sources.put(key, { ...source, id: key })
        if (existed) updated += 1
        else added += 1
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        errors.push({ url, message: `第 ${index + 1} 条：保存失败：${reason}` })
      }
    }
    return { added, updated, total: list.length, errors }
  }

  async saveSource(args: Args) {
    const raw = args?.source
    let source: BookSource
    try {
      source = parseSource(raw)
    } catch (error) {
      throw new Error(formatSourceError(error))
    }
    const key = sourceKey(source.bookSourceUrl)
    await this.requireDb().sources.put(key, { ...source, id: key })
    return { source: { ...source, id: key } }
  }

  async deleteSources(args: Args) {
    const urls = args?.urls
    if (!Array.isArray(urls) || urls.length === 0) {
      throw new Error('缺少参数 urls')
    }
    const db = this.requireDb()
    const keys = urls
      .filter((url): url is string => typeof url === 'string' && url.length > 0)
      // 兼容两种入参：存储 key（src-<sha1>）或书源 URL。
      .map((url) => (db.sources.get(url) !== undefined ? url : sourceKey(url)))
    const deleted = await db.sources.deleteMany(keys)
    return { deleted }
  }

  /** 批量启停：入参是存储 key（listSources 返回的 id），一次写盘。 */
  async setSourcesEnabled(args: Args) {
    const ids = Array.isArray(args?.ids)
      ? (args!.ids as unknown[]).filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
    if (ids.length === 0) throw new Error('缺少参数 ids')
    const enabled = args?.enabled !== false
    const db = this.requireDb()
    let updated = 0
    for (const id of ids) {
      const source = db.sources.get(id) as BookSource | undefined
      if (!source) continue
      await db.sources.put(id, { ...source, enabled })
      updated += 1
    }
    return { updated }
  }

  /** 导出书源为 Legado 兼容 JSON：去掉内部存储 id，其余字段原样保留。 */
  async exportSources(args: Args) {
    const raw = args?.ids
    const ids = Array.isArray(raw)
      ? raw
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
      : []
    if (ids.length === 0) throw new Error('缺少参数 ids')
    const db = this.requireDb()
    const sources: Array<Record<string, unknown>> = []
    const seen = new Set<string>()
    for (const id of ids) {
      // 兼容两种入参：存储 key（listSources 返回的 id）或书源 URL。
      const key = db.sources.get(id) !== undefined ? id : sourceKey(id)
      if (seen.has(key)) continue
      const source = db.sources.get(key) as (BookSource & { id?: string }) | undefined
      if (!source) continue
      seen.add(key)
      const out: Record<string, unknown> = { ...source }
      delete out.id
      sources.push(out)
    }
    if (sources.length === 0) throw new Error('书源不存在')
    return { json: JSON.stringify(sources, null, 2), count: sources.length }
  }

  /**
   * 在线可达性检查：逐条请求书源地址，按输入顺序返回结果。
   * 与静态结构检查（checkReport）无关，只回答「现在能不能连上」。
   */
  async checkSources(args: Args) {
    const raw = args?.urls
    const urls = Array.isArray(raw)
      ? raw
          .filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
          .map((url) => url.trim())
      : []
    if (urls.length === 0) throw new Error('缺少参数 urls')
    const timeoutMs = clampCheckTimeout(args?.timeoutMs)
    const results: SourceCheckResult[] = new Array(urls.length)
    let cursor = 0
    const worker = async () => {
      for (;;) {
        const index = cursor
        cursor += 1
        if (index >= urls.length) return
        results[index] = await checkOneSource(urls[index], timeoutMs)
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(SOURCE_CHECK_CONCURRENCY, urls.length) }, () => worker()),
    )
    return { results }
  }

  async listDictRules() {
    const rules: DictRule[] = []
    for (const [, value] of this.requireDb().dictRules.entries()) {
      rules.push(value as DictRule)
    }
    rules.sort((a, b) => {
      const left = typeof a.customOrder === 'number' ? a.customOrder : Number.MAX_SAFE_INTEGER
      const right = typeof b.customOrder === 'number' ? b.customOrder : Number.MAX_SAFE_INTEGER
      if (left !== right) return left - right
      return (a.name ?? '').localeCompare(b.name ?? '', 'zh')
    })
    return { rules }
  }

  /** 新增或更新一条字典规则：id 由名称+地址稳定生成，编辑时沿用旧 id。 */
  async saveDictRule(args: Args) {
    const raw = args?.rule
    if (!raw || typeof raw !== 'object') throw new Error('缺少参数 rule')
    const rule = parseDictRule(raw)
    const db = this.requireDb()
    const incoming = raw as Record<string, unknown>
    const requestedId = typeof incoming.id === 'string' && incoming.id.trim() ? incoming.id.trim() : ''
    const key = requestedId && db.dictRules.get(requestedId) !== undefined ? requestedId : dictRuleKey(rule.name, rule.url)
    const existing = db.dictRules.get(key) as DictRule | undefined
    const customOrder = this.resolveDictOrder(incoming, existing)
    const saved = { ...rule, id: key, customOrder } as DictRule
    await db.dictRules.put(key, saved)
    return { rule: saved }
  }

  async deleteDictRules(args: Args) {
    const ids = Array.isArray(args?.ids)
      ? (args!.ids as unknown[]).filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
    if (ids.length === 0) throw new Error('缺少参数 ids')
    const deleted = await this.requireDb().dictRules.deleteMany(ids)
    return { deleted }
  }

  /** 导入 Legado 字典数组或 { dictRules: [...] }；单条失败只记错误，不中断整批。 */
  async importDictRules(args: Args) {
    const payload = stringArg(args, 'payload')
    let parsed: unknown
    try {
      parsed = JSON.parse(payload)
    } catch {
      throw new Error('不是合法的 JSON')
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).dictRules)
        ? ((parsed as any).dictRules as unknown[])
        : null
    if (!list) throw new Error('字典数据格式不正确')

    const db = this.requireDb()
    let added = 0
    let updated = 0
    const errors: Array<{ name: string; message: string }> = []
    for (const item of list) {
      try {
        if (!item || typeof item !== 'object') throw new Error('字典规则格式不正确')
        const rule = parseDictRule(item)
        const key = dictRuleKey(rule.name, rule.url)
        const existing = db.dictRules.get(key) as DictRule | undefined
        const incoming = item as Record<string, unknown>
        const customOrder = this.resolveDictOrder(incoming, existing)
        await db.dictRules.put(key, { ...rule, id: key, customOrder })
        if (existing) updated += 1
        else added += 1
      } catch (error) {
        errors.push({
          name: typeof (item as any)?.name === 'string' ? (item as any).name : '',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { added, updated, total: list.length, errors }
  }

  /** 导出 Legado 兼容数组（去掉内部 id，保留自定义字段）。 */
  async exportDictRules() {
    const { rules } = await this.listDictRules()
    return rules.map((rule) => {
      const out: Record<string, unknown> = { ...rule }
      delete out.id
      return out
    })
  }

  /** 服务端代查字典：替换 {{key}}，透传 header，按规则提取纯文本。 */
  async lookupDict(args: Args) {
    const ruleId = stringArg(args, 'ruleId')
    const key = stringArg(args, 'key')
    const record = this.requireDb().dictRules.get(ruleId) as DictRule | undefined
    if (!record) throw new Error(`字典不存在：${ruleId}`)
    if (record.enabled === false) throw new Error('字典未启用')
    const headers = parseHeaders(typeof record.header === 'string' ? record.header : '')
    const target = record.url.split('{{key}}').join(encodeURIComponent(key))
    const raw = await fetchText(target, { headers })
    const extracted = new AnalyzeRule(raw.text, { baseUrl: raw.url }).getString(record.rule)
    return { name: record.name, text: htmlToText(extracted), url: raw.url }
  }

  /**
   * 搜索全部启用书源（#145）。
   * - 有界并发：最多 8 个源同时抓取，其余排队；
   * - 可选 token 取消：cancelSearch 置标记后未开始的批次不再请求、在途请求尽量中断；
   * - 结果按「书名 + 作者」合并（换源候选传 dedupe:false 保留每个来源）。
   * 旧调用（无 token）仍返回 { books, errors }，不新增字段。
   */
  async searchBooks(args: Args) {
    const key = stringArg(args, 'key')
    const page = typeof args?.page === 'number' && args.page > 0 ? Math.floor(args.page) : 1
    const dedupe = args?.dedupe !== false
    const token = typeof args?.token === 'string' && args.token.trim() ? args.token.trim() : ''
    const wanted = Array.isArray(args?.sourceUrls)
      ? new Set(args!.sourceUrls.filter((url): url is string => typeof url === 'string'))
      : null

    const sources: BookSource[] = []
    for (const [, value] of this.requireDb().sources.entries()) {
      const source = value as BookSource
      if (source.enabled === false) continue
      if (wanted && !wanted.has(source.bookSourceUrl)) continue
      sources.push(source)
    }

    const controller = token ? this.beginSearch(token) : null
    const signal = controller?.signal
    const bookSlots: Array<ReturnType<typeof analyzeSearch>> = new Array(sources.length)
    const errorSlots: Array<{ sourceUrl: string; message: string }> = new Array(sources.length)
    let cancelled = false
    let cursor = 0
    const worker = async () => {
      for (;;) {
        // 每取一个源之前检查取消：未开始的源不再发请求。
        if (signal?.aborted) {
          cancelled = true
          return
        }
        const index = cursor
        cursor += 1
        if (index >= sources.length) return
        const source = sources[index]!
        try {
          const request = buildSearchRequest(source, key, page)
          if (!request) throw new Error('书源没有搜索地址')
          const raw = await this.fetch(request, source, signal)
          bookSlots[index] = analyzeSearch(raw.text, source, raw.url)
        } catch (error) {
          // 取消导致的中止不算书源错误，不计入 errors。
          if (signal?.aborted || isAbortError(error)) {
            cancelled = true
            return
          }
          errorSlots[index] = {
            sourceUrl: source.bookSourceUrl,
            message: error instanceof Error ? error.message : String(error),
          }
        }
      }
    }

    try {
      if (sources.length > 0) {
        await Promise.all(
          Array.from({ length: Math.min(SEARCH_CONCURRENCY, sources.length) }, () => worker()),
        )
      }
    } finally {
      if (token && controller) this.finishSearch(token, controller)
    }

    if (signal?.aborted) cancelled = true
    const books: ReturnType<typeof analyzeSearch> = []
    const errors: Array<{ sourceUrl: string; message: string }> = []
    bookSlots.forEach((slot) => {
      if (slot) books.push(...slot)
    })
    errorSlots.forEach((slot) => {
      if (slot) errors.push(slot)
    })
    const merged = dedupe ? dedupeSearchResults(books) : books
    return token ? { books: merged, errors, cancelled } : { books: merged, errors }
  }

  /** 取消进行中的搜索（#145）：标记 token、中断在途抓取；未开始的书源不会再请求。 */
  async cancelSearch(args: Args) {
    const token = stringArg(args, 'token')
    const controller = this.searchCancellations.get(token)
    if (controller) {
      // 已有在途搜索：直接中断即可，不留下取消标记。
      controller.abort()
    } else {
      // 取消早于 searchBooks 到达：记标记，等搜索开始时立刻中止（60 秒内有效）。
      this.cancelledSearchTokens.set(token, Date.now())
      this.sweepCancelledSearches()
    }
    return { cancelled: true }
  }

  /**
   * 发起搜索作业（#150）：立刻返回作业号，客户端按 500ms 轮询 getSearchJob 边搜边出。
   * scope 为参与搜索的书源 URL；省略表示全部启用书源。
   */
  async startSearch(args: Args) {
    const key = stringArg(args, 'key')
    const scope = searchScopeOf(args)
    const snapshot = await this.searchJobManager().start({ key, scope })
    return { jobId: snapshot.jobId }
  }

  /** 读搜索作业快照；作业不存在或已过期返回 null，客户端据此回到普通搜索页。 */
  async getSearchJob(args: Args) {
    const jobId = optionalStringArg(args, 'jobId')
    return this.searchJobManager().get(jobId || undefined)
  }

  /** 取消搜索作业：中断在途、不再启动未开始的源，返回保留已得书目的快照。 */
  async cancelSearchJob(args: Args) {
    const jobId = stringArg(args, 'jobId')
    return this.searchJobManager().cancel(jobId)
  }

  private searchJobManager(): SearchJobCoordinator {
    if (!this.searchJobCoordinator) {
      this.searchJobCoordinator = new SearchJobCoordinator(this.searchJobHost())
    }
    return this.searchJobCoordinator
  }

  private searchJobHost(): SearchJobHost {
    return {
      db: () => this.requireDb(),
      listSources: (scope) => this.searchJobSources(scope),
      searchSource: (source, key, signal) => this.searchJobSource(source, key, signal),
    }
  }

  /** 与旧 searchBooks 相同的启用/范围过滤，保证两种入口搜的是同一批源。 */
  private searchJobSources(scope: string[] | null): BookSource[] {
    const wanted = scope ? new Set(scope) : null
    const sources: BookSource[] = []
    for (const [, value] of this.requireDb().sources.entries()) {
      const source = value as BookSource
      if (source.enabled === false) continue
      if (wanted && !wanted.has(source.bookSourceUrl)) continue
      sources.push(source)
    }
    return sources
  }

  /** 抓取并解析单个书源；作业的取消信号会中断在途请求。 */
  private async searchJobSource(source: BookSource, key: string, signal: AbortSignal) {
    const request = buildSearchRequest(source, key, 1)
    if (!request) throw new Error('书源没有搜索地址')
    const raw = await this.fetch(request, source, signal)
    return analyzeSearch(raw.text, source, raw.url)
  }

  /** 登记一次带 token 的搜索：若取消已先到，控制器直接处于中止态。 */
  private beginSearch(token: string): AbortController {
    const early = this.cancelledSearchTokens.get(token)
    this.cancelledSearchTokens.delete(token)
    // 同一 token 重复发起时让旧请求先结束，避免结果互相覆盖。
    this.searchCancellations.get(token)?.abort()
    const controller = new AbortController()
    this.searchCancellations.set(token, controller)
    if (early !== undefined) controller.abort()
    return controller
  }

  /** 搜索结束清理 token；只删属于自己的控制器，避免误清同 token 的新搜索。 */
  private finishSearch(token: string, controller: AbortController): void {
    if (this.searchCancellations.get(token) === controller) this.searchCancellations.delete(token)
    this.sweepCancelledSearches()
  }

  /** 先到取消标记最多保留 60 秒；没有对应搜索的孤儿标记不能无限增长。 */
  private sweepCancelledSearches(): void {
    const now = Date.now()
    for (const [token, at] of this.cancelledSearchTokens) {
      if (now - at > SEARCH_CANCEL_TTL_MS) this.cancelledSearchTokens.delete(token)
    }
  }

  async listExploreSources() {
    const sources: Array<{
      bookSourceUrl: string
      bookSourceName: string
      bookSourceGroup: string
      bookSourceType: number
    }> = []
    for (const [, value] of this.requireDb().sources.entries()) {
      const source = value as BookSource
      if (source.enabled === false) continue
      if (!isExploreEnabled(source)) continue
      if (!source.exploreUrl || !source.exploreUrl.trim()) continue
      sources.push({
        bookSourceUrl: source.bookSourceUrl,
        bookSourceName: source.bookSourceName,
        bookSourceGroup: source.bookSourceGroup ?? '',
        bookSourceType: source.bookSourceType ?? 0,
      })
    }
    // 发现页按「书源分组 → 书源 → 分类」组织，服务端先定好分组/名称顺序。
    sources.sort(
      (a, b) =>
        a.bookSourceGroup.localeCompare(b.bookSourceGroup, 'zh') ||
        a.bookSourceName.localeCompare(b.bookSourceName, 'zh'),
    )
    return { sources }
  }

  async getExploreCategories(args: Args) {
    const source = this.exploreSource(stringArg(args, 'sourceUrl'))
    let categories: ReturnType<typeof parseExploreCategories>
    try {
      categories = parseExploreCategories(source.exploreUrl, source.bookSourceUrl, { source })
    } catch (error) {
      throw new Error(`发现分类解析失败：${error instanceof Error ? error.message : String(error)}`)
    }
    if (categories.length === 0) throw new Error('未解析到发现分类')
    return { categories }
  }

  async exploreBooks(args: Args) {
    const source = this.exploreSource(stringArg(args, 'sourceUrl'))
    const categoryUrl = stringArg(args, 'categoryUrl')
    const page = typeof args?.page === 'number' && args.page > 0 ? Math.floor(args.page) : 1
    const request = buildExploreRequest(source, categoryUrl, page)
    if (!request) throw new Error('书源没有发现地址')
    // 分类地址必须随页码变化才可能翻页；否则同一地址会反复返回同一页。
    const hasPageRule = /\{\{\s*page\s*\}\}/i.test(categoryUrl)
    const nextRequest = buildExploreRequest(source, categoryUrl, page + 1)
    const canPaginate = Boolean(hasPageRule && nextRequest && !sameRequest(request, nextRequest))
    if (page > 1 && !canPaginate) {
      return { books: [], page, hasMore: false, url: request.url }
    }
    const raw = await this.fetch(request, source)
    if (raw.status >= 400) throw new Error(`HTTP ${raw.status}`)
    const books = analyzeExplore(raw.text, source, raw.url)
    return { books, page, hasMore: books.length > 0 && canPaginate, url: raw.url }
  }

  /** 换源候选：按书名搜所有启用书源，排除当前来源；同作者、书名匹配度高的在前。 */
  async findSourceCandidates(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const db = this.requireDb()
    const book = db.books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    const currentOrigin = String(book.origin ?? '')
    if (currentOrigin === 'local') throw new Error('本地书不支持换源')
    const bookName = String(book.name ?? '').trim()
    if (!bookName) throw new Error('书名不能为空')

    const sourceUrls: string[] = []
    for (const [, value] of db.sources.entries()) {
      const source = value as BookSource
      if (source.enabled === false) continue
      if (source.bookSourceUrl === currentOrigin) continue
      sourceUrls.push(source.bookSourceUrl)
    }
    if (sourceUrls.length === 0) return { candidates: [], errors: [] }

    // 换源要看到每个来源的候选，不能按书名+作者合并掉其他来源。
    const found = (await this.searchBooks({ key: bookName, sourceUrls, dedupe: false })) as {
      books: ReturnType<typeof analyzeSearch>
      errors: Array<{ sourceUrl: string; message: string }>
    }
    const bookAuthor = String(book.author ?? '')
    const candidates = found.books.map((item) => {
      const name = String(item.name ?? '')
      const nameMatch = matchBookName(bookName, name)
      return {
        sourceUrl: String(item.origin ?? ''),
        sourceName: String(item.originName ?? ''),
        bookUrl: String(item.bookUrl ?? ''),
        name,
        author: String(item.author ?? ''),
        kind: String(item.kind ?? ''),
        latestChapter: String(item.lastChapter ?? ''),
        coverUrl: String(item.coverUrl ?? ''),
        sameAuthor: sameAuthorName(bookAuthor, item.author),
        nameMatch,
        possiblyNotSameBook: nameMatch === 'none',
      }
    })
    const rank = (item: (typeof candidates)[number]) => {
      const nameRank = item.nameMatch === 'exact' ? 0 : item.nameMatch === 'contains' ? 1 : 2
      // 作者权重高于书名，保证同作者候选始终排在前面。
      return (item.sameAuthor ? 0 : 10) + nameRank
    }
    candidates.sort(
      (left, right) =>
        rank(left) - rank(right) ||
        left.sourceName.localeCompare(right.sourceName, 'zh') ||
        left.name.localeCompare(right.name, 'zh'),
    )
    return { candidates, errors: found.errors }
  }

  /** 预览目标详情与目录；只读，不写书、不写目录。 */
  async previewSourceCandidate(args: Args) {
    const source = this.getSource(stringArg(args, 'sourceUrl'))
    if (source.enabled === false) throw new Error('书源已停用')
    const target = await this.loadSwitchTarget(source, stringArg(args, 'bookUrl'))
    return {
      book: {
        sourceUrl: source.bookSourceUrl,
        sourceName: source.bookSourceName,
        bookUrl: target.bookUrl,
        tocUrl: target.tocUrl,
        name: target.info.name,
        author: target.info.author,
        kind: target.info.kind,
        coverUrl: target.info.coverUrl,
        intro: target.info.intro,
        totalChapterNum: target.chapters.length,
        latestChapterTitle: target.latestChapter,
      },
      chapterCount: target.chapters.length,
      latestChapter: target.latestChapter,
      chapters: target.chapters.slice(0, 20),
    }
  }

  /** 换源：先完整抓取并校验目标详情与目录，全部成功后才写入书目和进度。 */
  async switchBookSource(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const sourceUrl = stringArg(args, 'sourceUrl')
    const bookUrl = stringArg(args, 'bookUrl')
    const db = this.requireDb()
    const book = db.books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    if (String(book.origin ?? '') === 'local') throw new Error('本地书不支持换源')
    const source = this.getSource(sourceUrl)
    if (source.enabled === false) throw new Error('书源已停用')

    // 目标详情、目录与进度映射任何一步失败，都在写入前抛出。
    const target = await this.loadSwitchTarget(source, bookUrl)
    const previousProgress = db.readRecords.get(bookId) as Record<string, unknown> | undefined
    const mapped = mapSwitchProgress(target.chapters, previousProgress ?? null)
    const now = new Date().toISOString()

    const updatedBook: Record<string, unknown> = {
      ...book,
      id: bookId,
      origin: source.bookSourceUrl,
      originName: source.bookSourceName,
      bookUrl: target.bookUrl,
      tocUrl: target.tocUrl,
      coverUrl: target.info.coverUrl || String(book.coverUrl ?? ''),
      intro: target.info.intro || String(book.intro ?? ''),
      totalChapterNum: target.chapters.length,
      latestChapterTitle: target.latestChapter,
      updatedAt: now,
    }
    const nextProgress = mapped
      ? {
          ...(previousProgress ?? {}),
          id: bookId,
          bookId,
          chapterIndex: mapped.chapterIndex,
          chapterTitle: mapped.chapterTitle,
          chapterUrl: mapped.chapterUrl,
          position: mapped.position,
          updatedAt: now,
        }
      : null

    await db.books.put(bookId, updatedBook)
    if (nextProgress) {
      try {
        await db.readRecords.put(bookId, nextProgress)
      } catch (error) {
        // 进度写失败时把书目恢复原样，避免只改了一半。
        await db.books.put(bookId, book)
        throw error
      }
    }
    return { book: updatedBook, chapters: target.chapters, progress: nextProgress }
  }

  private async loadSwitchTarget(source: BookSource, bookUrl: string) {
    const detail = await this.fetch({ url: bookUrl, method: 'GET', headers: {} }, source)
    if (detail.status >= 400) throw new Error(`目标详情请求失败：HTTP ${detail.status}`)
    const info = analyzeBookInfo(detail.text, source, detail.url, detail.url)
    if (!info.name || !info.name.trim()) throw new Error('目标详情没有书名')
    const tocUrl = String(info.tocUrl || detail.url).trim()
    const toc = await this.fetch({ url: tocUrl, method: 'GET', headers: {} }, source)
    if (toc.status >= 400) throw new Error(`目标目录请求失败：HTTP ${toc.status}`)
    const chapters = analyzeToc(toc.text, source, toc.url)
    const readable = chapters.filter(
      (chapter) => !chapter.isVolume && String(chapter.url ?? '').trim(),
    )
    if (readable.length === 0) throw new Error('目标目录为空')
    const last = readable[readable.length - 1]!
    return {
      info,
      chapters,
      bookUrl: detail.url,
      tocUrl: toc.url || tocUrl,
      latestChapter: String(info.lastChapter ?? '').trim() || String(last.title ?? '').trim(),
    }
  }

  private exploreSource(url: string): BookSource {
    const source = this.getSource(url)
    if (source.enabled === false) throw new Error('书源已停用')
    if (!isExploreEnabled(source)) throw new Error('书源未开启发现')
    if (!source.exploreUrl || !source.exploreUrl.trim()) throw new Error('书源没有发现分类')
    return source
  }

  async getBookInfo(args: Args) {
    const bookUrl = stringArg(args, 'bookUrl')
    if (bookUrl.startsWith('local://')) {
      const record = await readLocalBook(localBookId(bookUrl))
      if (!record) throw new Error('本地书不存在')
      return { info: record.book, url: bookUrl }
    }
    const source = this.getSource(stringArg(args, 'sourceUrl'))
    const raw = await this.fetch({ url: bookUrl, method: 'GET', headers: {} }, source)
    const info = analyzeBookInfo(raw.text, source, raw.url, raw.url)
    return { info, url: raw.url }
  }

  async getToc(args: Args) {
    const tocUrl = stringArg(args, 'tocUrl')
    if (tocUrl.startsWith('local://')) {
      const chapters = await localToc(localBookId(tocUrl))
      if (chapters.length === 0) throw new Error('本地书不存在或没有章节')
      return { chapters, url: tocUrl }
    }
    const source = this.getSource(stringArg(args, 'sourceUrl'))
    const raw = await this.fetch({ url: tocUrl, method: 'GET', headers: {} }, source)
    const chapters = analyzeToc(raw.text, source, raw.url)
    return { chapters, url: raw.url }
  }

  async getContent(args: Args) {
    const chapterUrl = stringArg(args, 'chapterUrl')
    const localMatch = /^local:\/\/([^/]+)\/(\d+)/.exec(chapterUrl)
    if (localMatch) {
      const chapter = await localContent(localMatch[1]!, Number(localMatch[2]))
      if (!chapter) throw new Error('本地章节不存在')
      return { content: chapter.content, url: chapterUrl }
    }
    const sourceUrl = stringArg(args, 'sourceUrl')
    const source = this.getSource(sourceUrl)
    const kind = contentKindOf(source)
    if (kind === 'text') {
      const cached = await readCachedChapter(sourceUrl, chapterUrl)
      if (cached !== null) {
        // 老缓存可能没有索引记录：阅读命中时顺手补登，统计与「已下载」徽标才看得到。
        await this.registerKnownDownload(args, sourceUrl, chapterUrl, Buffer.byteLength(cached, 'utf8'))
        return { kind, content: cached, images: [], mediaUrl: '', url: chapterUrl, cached: true }
      }
    }
    // 本地优先（#112）：整章文件都在才用本地地址；缺失或损坏时清掉索引，继续走在线代理。
    let localMissing = false
    if (kind === 'images' || kind === 'audio' || kind === 'video') {
      const local = await this.localMediaContent(args, kind, chapterUrl)
      if (local?.localMissing === true) localMissing = true
      else if (local) return local
    }
    // 本地索引失效时把原因带回前端，让阅读页提示「已改用在线」。
    const localHint = localMissing ? { localMissing: true } : {}
    // 媒体地址对外只暴露代理 token：真实地址、书源 header 都留在服务端这次登记的条目里。
    const sourceHeaders = parseHeaders(source.header)
    if (kind === 'audio' || kind === 'video') {
      const mediaRule = source.ruleContent?.content ?? ''
      if (!mediaRule) {
        // 没有解析规则时章节地址本身就是媒体地址：Referer 优先用书籍页，拿不到再用章节页。
        const bookUrl = typeof args?.bookUrl === 'string' ? args.bookUrl : ''
        const proxied = await this.proxyMediaUrl(chapterUrl, {
          headers: sourceHeaders,
          kind,
          referer: bookUrl || chapterUrl,
        })
        return { kind, content: '', images: [], mediaUrl: proxied || chapterUrl, url: chapterUrl, ...localHint }
      }
      const raw = await this.fetch({ url: chapterUrl, method: 'GET', headers: {} }, source)
      const parsed = analyzeChapterContent(raw.text, source, raw.url, raw.url)
      const proxied = parsed.mediaUrl
        ? await this.proxyMediaUrl(parsed.mediaUrl, { headers: sourceHeaders, kind, referer: raw.url })
        : ''
      return { ...parsed, mediaUrl: proxied || parsed.mediaUrl, content: '', url: raw.url, ...localHint }
    }
    const raw = await this.fetch({ url: chapterUrl, method: 'GET', headers: {} }, source)
    const parsed = analyzeChapterContent(raw.text, source, raw.url, raw.url)
    if (kind === 'images') {
      // 同一章里重复的图片地址复用 token，避免一页几十张图把登记表撑满。
      const images = await Promise.all(
        parsed.images.map(async (image) => {
          const proxied = await this.proxyMediaUrl(image, {
            headers: sourceHeaders,
            kind: 'image',
            referer: raw.url,
            dedupeKey: `${raw.url}|${image}`,
          })
          // 代理登记失败（私网 / 非法地址 / DNS 不通过）时退回原地址，先保证能看。
          return proxied || image
        }),
      )
      return { ...parsed, images, content: parsed.text, url: raw.url, ...localHint }
    }
    return { ...parsed, content: parsed.text, url: raw.url }
  }

  /** 本地书改章节标题/正文：写回 book.json，索引地址不变。 */
  async updateLocalChapter(args: Args) {
    const bookUrl = stringArg(args, 'bookUrl')
    const match = /^local:\/\/([0-9a-f]{24})$/.exec(bookUrl)
    if (!match) throw new Error('不是本地书')
    const index = Number(args?.index)
    if (!Number.isInteger(index) || index < 0) throw new Error('章节序号无效')
    const hasTitle = typeof args?.title === 'string'
    const hasContent = typeof args?.content === 'string'
    if (!hasTitle && !hasContent) throw new Error('没有要保存的修改')
    if (hasContent && (args.content as string).length > 5 * 1024 * 1024) {
      throw new Error('正文过长（最多 5MB）')
    }
    let title = ''
    if (hasTitle) title = (await updateLocalChapterTitle(match[1]!, index, args.title as string)).title
    let bytes = 0
    if (hasContent) bytes = (await updateLocalChapterContent(match[1]!, index, args.content as string)).bytes
    return { title, bytes }
  }

  /**
   * 在线书正文只改本地缓存（#167）：不碰源站，下次打开本章优先命中缓存。
   * 页面会明确标注「只改本地缓存」，这里不做任何回写源站的动作。
   */
  async updateCachedChapter(args: Args) {
    const sourceUrl = stringArg(args, 'sourceUrl')
    const chapterUrl = stringArg(args, 'chapterUrl')
    const content = args?.content
    if (typeof content !== 'string') throw new Error('缺少参数 content')
    if (!content.trim()) throw new Error('正文不能为空')
    if (content.length > 2 * 1024 * 1024) throw new Error('正文过长（最多 2MB）')
    const bytes = await writeCachedChapter(sourceUrl, chapterUrl, content)
    await this.registerKnownDownload(args, sourceUrl, chapterUrl, bytes)
    return { cached: true, bytes }
  }

  private bookContentKind(book: Record<string, unknown>): 'text' | 'images' | 'audio' | 'video' {
    const origin = String(book.origin ?? '')
    const type = Number(book.type ?? 0)
    const fromRecord = contentKindOfType(type)
    if (!origin || origin === 'local') return fromRecord
    try {
      return contentKindOf(this.getSource(origin))
    } catch {
      // 书源已删 / 未导入时按书目记录兜底，非文本书仍能给出明确拒绝。
      if (fromRecord !== 'text') return fromRecord
      throw new Error(`书源不存在：${origin}`)
    }
  }

  /** 书内搜索的一章正文：本地正文 > 已缓存正文 > 在线抓取。 */
  private async chapterTextForSearch(
    book: Record<string, unknown>,
    chapter: Record<string, unknown>,
  ): Promise<string> {
    const origin = String(book.origin ?? '')
    const url = String(chapter.url ?? '')
    const localMatch = /^local:\/\/([^/]+)\/(\d+)/.exec(url)
    if (localMatch) {
      const local = await localContent(localMatch[1]!, Number(localMatch[2]))
      if (!local) throw new Error('本地章节不存在')
      return local.content
    }
    const cached = await readCachedChapter(origin, url)
    if (cached !== null && cached.trim()) return cached
    const source = this.getSource(origin)
    const raw = await this.fetch({ url, method: 'GET', headers: {} }, source)
    if (raw.status >= 400) throw new Error(`HTTP ${raw.status}`)
    const parsed = analyzeChapterContent(raw.text, source, raw.url, raw.url)
    if (parsed.kind !== 'text') throw new Error('该章节不是文本类型')
    return parsed.text
  }

  async searchInBook(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const key = stringArg(args, 'key')
    const db = this.requireDb()
    const book = db.books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    if (this.bookContentKind(book) !== 'text') {
      throw new Error('该书不是文本类型，无法搜索')
    }

    const origin = String(book.origin ?? '')
    const tocUrl = String(book.tocUrl || book.bookUrl || '')
    if (!tocUrl) throw new Error('书没有目录地址')
    const toc = await (this as any).getToc({ tocUrl, sourceUrl: origin })
    const chapters = (toc?.chapters ?? []) as Array<Record<string, unknown>>

    const rawFrom = Number(args?.fromIndex ?? 0)
    const fromIndex = Number.isFinite(rawFrom)
      ? Math.max(0, Math.min(chapters.length, Math.floor(rawFrom)))
      : 0
    // 单批上限固定 200 章；maxChapters 只能调小，避免长书一次阻塞。
    const rawMax = Number(args?.maxChapters ?? 200)
    const maxChapters = Number.isFinite(rawMax) ? Math.max(1, Math.min(200, Math.floor(rawMax))) : 200
    const window = chapters.slice(fromIndex, fromIndex + maxChapters)
    const nextIndex = fromIndex + window.length

    const results: Array<{
      chapterIndex: number
      chapterTitle: string
      count: number
      snippet: string
      pageHint: number
    }> = []
    const errors: Array<{ chapterIndex: number; chapterTitle: string; message: string }> = []
    for (let offset = 0; offset < window.length; offset += 1) {
      const chapterIndex = fromIndex + offset
      const chapter = window[offset]!
      if (chapter.isVolume || !chapter.url) continue
      const chapterTitle = String(chapter.title ?? '')
      try {
        const text = htmlToText(await this.chapterTextForSearch(book, chapter))
        const count = countOccurrences(text, key)
        if (count > 0) {
          const first = text.indexOf(key)
          results.push({
            chapterIndex,
            chapterTitle,
            count,
            snippet: searchSnippet(text, first, key.length),
            pageHint: Math.floor(first / SEARCH_PAGE_HINT_CHARS) + 1,
          })
        }
      } catch (error) {
        errors.push({
          chapterIndex,
          chapterTitle,
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { results, nextIndex, done: nextIndex >= chapters.length, errors }
  }

  async cacheBook(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const limit = Math.max(1, Math.min(200, Number(args?.limit ?? 20) || 20))
    const book = this.requireDb().books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    if (String(book.origin) === 'local') {
      return { cached: 0, failed: 0, bytes: 0, total: 0, message: '本地书无需缓存' }
    }
    const sourceUrl = String(book.origin || '')
    const toc = await (this as any).getToc({ tocUrl: String(book.tocUrl || book.bookUrl || ''), sourceUrl })
    const chapters = (toc?.chapters ?? []) as Array<{ url?: string; title?: string }>
    const start = Number(book.durChapterIndex ?? 0) || 0
    const host = this.downloadHost()
    const retryBase = this.retryBase()
    let cached = 0
    let failed = 0
    let bytes = 0
    for (let i = start; i < chapters.length && cached + failed < limit; i += 1) {
      const url = chapters[i]?.url
      if (!url) continue
      try {
        // 与整本下载共用同一段单章逻辑：命中缓存直接计完成，否则抓取并写缓存。
        const result = await ensureChapterCached(host, sourceUrl, url, retryBase, {
          bookId,
          chapterIndex: i,
          chapterTitle: chapters[i]?.title ?? '',
        })
        if (!result.cached) bytes += result.bytes
        cached += 1
      } catch {
        failed += 1
      }
    }
    return { cached, failed, bytes, total: chapters.length, start }
  }

  async startDownload(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const options: { fromIndex?: number; toIndex?: number; all?: boolean } = {}
    if (args?.all === true || args?.all === 'true') options.all = true
    if (args?.fromIndex !== undefined && args?.fromIndex !== null && args?.fromIndex !== '') {
      options.fromIndex = Number(args.fromIndex)
    }
    if (args?.toIndex !== undefined && args?.toIndex !== null && args?.toIndex !== '') {
      options.toIndex = Number(args.toIndex)
    }
    return this.downloadManager().start(bookId, options)
  }

  /** 媒体离线下载（#112）：漫画按章、音视频按单个文件；与文字下载同一套作业语义。 */
  async startMediaDownload(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const options: {
      fromIndex?: number
      toIndex?: number
      all?: boolean
      forceChapterIndex?: number
    } = {}
    if (args?.all === true || args?.all === 'true') options.all = true
    if (args?.fromIndex !== undefined && args?.fromIndex !== null && args?.fromIndex !== '') {
      options.fromIndex = Number(args.fromIndex)
    }
    if (args?.toIndex !== undefined && args?.toIndex !== null && args?.toIndex !== '') {
      options.toIndex = Number(args.toIndex)
    }
    if (
      args?.forceChapterIndex !== undefined &&
      args?.forceChapterIndex !== null &&
      args?.forceChapterIndex !== ''
    ) {
      options.forceChapterIndex = Number(args.forceChapterIndex)
    }
    // 开新作业前先腾地方：淘汰不动正在下载与置顶的书，还不达标就直接拒绝，别建必然失败的作业。
    const quota = await this.ensureMediaQuota()
    if (quota.usage > quota.quota) {
      throw new Error(
        `媒体缓存已满且没有可清理的作品，请先清理媒体缓存或调大配额（当前配额 ${formatQuotaBytes(quota.quota)}）`,
      )
    }
    const started = await this.mediaManager().start(bookId, options)
    // 配额将满（≥80%）时提前提示，用户可以在这次下载把空间吃完前先清理。
    const ratio = quota.quota > 0 ? quota.usage / quota.quota : 0
    const warning =
      ratio >= MEDIA_QUOTA_WARN_RATIO
        ? `媒体缓存已用 ${Math.round(ratio * 100)}%，接近配额 ${formatQuotaBytes(quota.quota)}，可在「存储」页按书清理`
        : ''
    return { ...started, warning }
  }

  async pauseJob(args: Args) {
    const id = stringArg(args, 'id')
    switch (this.jobKindOf(id)) {
      case 'backup':
        throw new Error('备份不能暂停，请取消后重新导出')
      case 'backupImport':
        throw new Error('导入不能暂停，请取消后重新选择文件')
      case 'webdav':
        throw new Error('上传下载不能暂停，请取消后重新操作')
      case 'export':
        return this.exportManager().pause(id)
      case 'media':
        return this.mediaManager().pause(id)
      default:
        return this.downloadManager().pause(id)
    }
  }

  async resumeJob(args: Args) {
    const id = stringArg(args, 'id')
    switch (this.jobKindOf(id)) {
      case 'backup':
        throw new Error('备份不能继续，请重新导出')
      case 'backupImport':
        throw new Error('导入不能继续，请取消后重新选择文件')
      case 'webdav':
        throw new Error('上传下载不能继续，请取消后重新操作')
      case 'export':
        return this.exportManager().resume(id)
      case 'media':
        return this.mediaManager().resume(id)
      default:
        return this.downloadManager().resume(id)
    }
  }

  /** 取消对文字下载、媒体下载、导出、备份、备份导入五类作业通用：按 jobs 表里的 kind 分派。 */
  async cancelJob(args: Args) {
    const id = stringArg(args, 'id')
    switch (this.jobKindOf(id)) {
      case 'backup':
        return this.backupManager().cancel(id)
      case 'backupImport':
        return this.backupImportManager().cancel(id)
      case 'webdav':
        return this.webdavTransferManager().cancel(id)
      case 'export':
        return this.exportManager().cancel(id)
      case 'media':
        return this.mediaManager().cancel(id)
      default:
        return this.downloadManager().cancel(id)
    }
  }

  async retryDownload(args: Args) {
    const id = stringArg(args, 'id')
    switch (this.jobKindOf(id)) {
      case 'backupImport':
        throw new Error('导入失败后请重新选择同一文件')
      case 'webdav':
        throw new Error('上传下载失败后请重新操作')
      case 'export':
        return this.exportManager().retry(id)
      case 'media':
        return this.mediaManager().retry(id)
      default:
        return this.downloadManager().retry(id)
    }
  }

  async getJob(args: Args) {
    const id = stringArg(args, 'id')
    const backup = this.backupCoordinator?.peek(id)
    if (backup) return { job: { ...backup } }
    const backupImport = this.backupImportCoordinator?.peek(id)
    if (backupImport) return { job: { ...backupImport } }
    const transfer = this.webdavTransferCoordinator?.peek(id)
    if (transfer) return { job: { ...transfer } }
    const live = this.exportsCoordinator?.peek(id)
    if (live) return { job: { ...live } }
    const media = this.mediaDownloadsCoordinator?.peek(id)
    if (media) return { job: { ...media } }
    const record = this.db?.jobs?.get?.(id) as Record<string, unknown> | undefined
    if (record?.kind === MEDIA_DOWNLOAD_KIND) return this.mediaManager().get(id)
    if (record?.kind === BACKUP_KIND) return { job: await this.backupManager().get(id) }
    if (record?.kind === BACKUP_IMPORT_KIND) return { job: await this.backupImportManager().get(id) }
    if (record?.kind === WEBDAV_TRANSFER_KIND) return { job: await this.webdavTransferManager().get(id) }
    return this.downloadManager().get(id)
  }

  async listJobs(args: Args) {
    const filter = {
      bookId: typeof args?.bookId === 'string' ? args.bookId : undefined,
      kind: typeof args?.kind === 'string' ? args.kind : undefined,
      status: typeof args?.status === 'string' ? args.status : undefined,
    }
    // 三个协调器各自的实时进度合并展示；同一作业以后写入者（更新更实时）为准。
    const merged = new Map<string, { id: string; updatedAt?: number }>()
    for (const job of this.downloadManager().list(filter)) merged.set(job.id, job)
    for (const job of this.mediaManager().list(filter)) merged.set(job.id, job)
    for (const job of this.exportsCoordinator?.list(filter) ?? []) merged.set(job.id, job)
    for (const job of this.backupCoordinator?.list() ?? []) merged.set(job.id, job)
    for (const job of this.backupImportCoordinator?.list() ?? []) merged.set(job.id, job)
    for (const job of this.webdavTransferCoordinator?.list() ?? []) merged.set(job.id, job)
    return {
      jobs: [...merged.values()].sort(
        (left, right) => Number(right.updatedAt ?? 0) - Number(left.updatedAt ?? 0),
      ),
    }
  }

  /** 测试/关停用：等待所有下载协程收尾。 */
  async waitForDownloads() {
    await this.downloadManager().waitIdle()
  }

  /** 测试/关停用：等待所有媒体下载协程收尾。 */
  async waitForMediaDownloads() {
    await this.mediaManager().waitIdle()
  }

  /** 测试/关停用：等待所有导出协程收尾。 */
  async waitForExports() {
    await this.exportsCoordinator?.waitIdle()
  }

  /** 测试/关停用：等待所有备份协程收尾。 */
  async waitForBackups() {
    await this.backupCoordinator?.waitIdle()
  }

  /** 测试/关停用：等待所有备份导入协程收尾。 */
  async waitForBackupImports() {
    await this.backupImportCoordinator?.waitIdle()
  }

  /** 测试/关停用：等待所有 WebDAV 上传下载协程收尾。 */
  async waitForWebdavTransfers() {
    await this.webdavTransferCoordinator?.waitIdle()
  }

  /** 按书聚合下载结果：书架/详情只调一次就能显示进度、体积与当前作业。 */
  async getDownloadSummary(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const book = this.requireDb().books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    const entries = this.downloadEntriesOf(bookId)
    const bytes = entries.reduce((sum, entry) => sum + (Number(entry.bytes) || 0), 0)
    const job = this.downloadManager().list({ bookId, kind: DOWNLOAD_KIND })[0] ?? null
    const requested = Number(args?.total)
    const total = Math.max(
      entries.length,
      Number(book.totalChapterNum) || 0,
      Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 0,
    )
    return {
      summary: {
        bookId,
        total,
        downloaded: entries.length,
        failed: job?.failed ?? 0,
        skipped: job?.skipped ?? 0,
        bytes,
        job,
      },
    }
  }

  /** 按书聚合媒体下载结果：详情页与阅读页据此显示「已离线 / 下载中」。 */
  async getMediaDownloadSummary(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const book = this.requireDb().books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    const entries = this.mediaEntriesOf(bookId)
    const bytes = entries.reduce((sum, entry) => sum + (Number(entry.bytes) || 0), 0)
    let kind: MediaEntryKind | '' = ''
    try {
      kind = this.mediaKindOfBook(book)
    } catch {
      // 文本/本地书没有媒体下载，摘要返回空类型即可，详情页据此隐藏入口。
      kind = ''
    }
    const job = kind ? (this.mediaManager().list({ bookId, kind: MEDIA_DOWNLOAD_KIND })[0] ?? null) : null
    const requested = Number(args?.total)
    const total = Math.max(
      entries.length,
      Number(book.totalChapterNum) || 0,
      Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 0,
    )
    return {
      summary: {
        bookId,
        kind,
        total,
        downloaded: entries.length,
        failed: job?.failed ?? 0,
        skipped: job?.skipped ?? 0,
        bytes,
        job,
      },
    }
  }

  /** 按书删除媒体缓存与索引；文字缓存、阅读进度等一概不动。 */
  async deleteMediaDownloads(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const db = this.requireDb()
    const active = this.mediaManager()
      .list({ bookId, kind: MEDIA_DOWNLOAD_KIND })
      .find((job) => isActiveJob(job.status))
    if (active) {
      await this.mediaManager().cancel(active.id)
      // 等在途章节收尾，否则刚删掉的文件可能被回写、索引也被补登回来。
      await this.mediaManager().waitBookIdle(bookId)
    }
    const entries = this.mediaEntriesOf(bookId)
    let removed = 0
    let bytes = 0
    for (const entry of entries) {
      const storeId = mediaStoreId(bookId, Number(entry.chapterIndex ?? 0))
      await clearMediaDir(storeId)
      bytes += Number(entry.bytes) || 0
      removed += 1
    }
    // 暂停/失败留下的半成品目录没有索引，按这本书的目录前缀一起清掉。
    await clearBookMediaDirs(bookId)
    const table = this.mediaEntriesTable()
    if (entries.length && table) await table.deleteMany(entries.map((entry) => String(entry.id)))
    return { removed, bytes, bookId }
  }

  /** 按书删除文字缓存与索引；书、章节、书签、笔记、进度一概不动。 */
  async deleteDownloads(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const db = this.requireDb()
    const active = this.downloadManager()
      .list({ bookId, kind: DOWNLOAD_KIND })
      .find((job) => isActiveJob(job.status))
    if (active) {
      await this.downloadManager().cancel(active.id)
      // 等在途章节收尾，否则刚删掉的文件可能被回写、索引也被补登回来。
      await this.downloadManager().waitBookIdle(bookId)
    }
    const book = db.books.get(bookId) as Record<string, unknown> | undefined
    const fallbackSource = String(book?.origin ?? '')
    const entries = this.downloadEntriesOf(bookId)
    let removed = 0
    let bytes = 0
    for (const entry of entries) {
      await clearChapterCache(String(entry.sourceUrl || fallbackSource), String(entry.chapterUrl))
      bytes += Number(entry.bytes) || 0
      removed += 1
    }
    if (entries.length) await db.downloadEntries.deleteMany(entries.map((entry) => String(entry.id)))
    return { removed, bytes }
  }

  /** 清空全部文字缓存，索引同步清空；不残留指向已删文件的记录。 */
  async clearDownloads() {
    const db = this.requireDb()
    const active = this.downloadManager()
      .list({ kind: DOWNLOAD_KIND })
      .filter((job) => isActiveJob(job.status))
    for (const job of active) await this.downloadManager().cancel(job.id)
    if (active.length) await this.downloadManager().waitIdle()
    const table = this.downloadEntriesTable()
    const keys = table ? (Array.from(table.keys()) as string[]) : []
    // 媒体目录默认就在缓存根下：清文字缓存必须保住它，否则媒体索引会指向已删文件。
    await clearAllChapterCache(mediaRoot())
    if (keys.length) await db.downloadEntries.deleteMany(keys)
    return { removed: keys.length }
  }

  /** 存储页的导出成品：文件名、大小、时间，进行中的标记成不可删。 */
  async listExportFiles() {
    return listExportArtifacts(this.requireDb().jobs, {
      isBusy: (jobId) => this.exportJobBusyInMemory(jobId),
    })
  }

  /** 删一个导出成品；只认导出目录里的单段文件名，正在导出/上传的拒绝。 */
  async deleteExportFile(args: Args) {
    const name = stringArg(args, 'name')
    const result = await deleteExportArtifact(this.requireDb().jobs, name, {
      isBusy: (jobId) => this.exportJobBusyInMemory(jobId),
    })
    if (result.kind === 'backup') this.backupCoordinator?.tickets.revoke(result.jobId)
    return result
  }

  /** 协调器内存里刚建、还没落盘的作业也算占用，别删正在写的产物。 */
  private exportJobBusyInMemory(jobId: string): boolean {
    const live = [
      this.backupCoordinator?.peek(jobId),
      this.exportsCoordinator?.peek(jobId),
      this.webdavTransferCoordinator?.peek(jobId),
    ]
    return live.some((job) => Boolean(job) && isActiveJob(String(job?.status ?? '')))
  }

  /** 存储页总览：三类缓存的实际占用 + 配额 + 按书明细（索引口径）。 */
  async getStorageUsage() {
    const db = this.requireDb()
    const [text, media, exportsUsage] = await Promise.all([
      textCacheUsage(),
      mediaUsage(),
      exportUsage(),
    ])
    const books = this.storageBookUsage()
    books.sort(
      (left, right) =>
        right.textBytes + right.mediaBytes - (left.textBytes + left.mediaBytes) ||
        left.name.localeCompare(right.name, 'zh'),
    )
    return {
      text: { bytes: text.bytes, files: text.files },
      media: {
        bytes: media.bytes,
        files: media.files,
        entries: media.dirs,
        books: books.filter((book) => book.mediaCount > 0).length,
      },
      exports: { bytes: exportsUsage.bytes, files: exportsUsage.files },
      total: {
        bytes: text.bytes + media.bytes + exportsUsage.bytes,
        files: text.files + media.files + exportsUsage.files,
      },
      quota: resolveMediaQuota(db.settings?.get?.() as Record<string, unknown> | undefined),
      books,
    }
  }

  /** 设置媒体配额（字节）；传 0 表示回到环境变量或默认 50GB。 */
  async setMediaQuota(args: Args) {
    const raw = Number(args?.bytes)
    if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_MEDIA_QUOTA_BYTES) {
      throw new Error('配额无效：请输入 0 到 10TB 之间的整数（字节）')
    }
    const db = this.requireDb()
    // 与 saveSettings 同样整条合并：只改配额，别的设置原样保留。
    const next = { ...db.settings.get(), mediaQuotaBytes: raw }
    await db.settings.set(next)
    return { settings: withoutWebdavSettings(next) }
  }

  /** 按书清理文字与媒体缓存：取消该书活动作业并等在途收尾，索引与占用同步更新。 */
  async clearBookStorage(args: Args) {
    const bookId = stringArg(args, 'bookId')
    this.requireDb()
    const { text, media } = await this.purgeBookCaches(bookId)
    return {
      text: { removed: text.removed, bytes: text.bytes },
      media: { removed: media.removed, bytes: media.bytes },
    }
  }

  /** 取消这本书的文字与媒体在途作业并清掉两套缓存与索引；按书清理与删书共用。 */
  private async purgeBookCaches(bookId: string) {
    const text = await this.deleteDownloads({ bookId })
    const media = await this.deleteMediaDownloads({ bookId })
    return { text, media }
  }

  /** 清空全部媒体缓存（含索引）：存储页的「清空媒体」用，文字缓存不动。 */
  async clearAllMedia() {
    this.requireDb()
    const active = this.mediaManager()
      .list({ kind: MEDIA_DOWNLOAD_KIND })
      .filter((job) => isActiveJob(job.status))
    for (const job of active) await this.mediaManager().cancel(job.id)
    if (active.length) await this.mediaManager().waitIdle()
    const table = this.mediaEntriesTable()
    const keys = table ? (Array.from(table.keys()) as string[]) : []
    const bytes = this.entriesBytes(table)
    await clearMediaRoot()
    if (keys.length && table) await table.deleteMany(keys)
    return { removed: keys.length, bytes }
  }

  /** 索引条目里记录的字节数合计；表缺失（旧测试假 db）按 0。 */
  private entriesBytes(table: { entries(): Iterable<[string, unknown]> } | undefined): number {
    let bytes = 0
    if (!table) return 0
    for (const [, value] of table.entries()) bytes += Number((value as { bytes?: unknown })?.bytes) || 0
    return bytes
  }

  /**
   * 清空全部缓存：文字与媒体一起清，索引同步清空，也带走没有索引归属的历史残留。
   * 书、进度、书签、笔记与导出文件都不动。
   */
  async clearAllCaches() {
    this.requireDb()
    const textActive = this.downloadManager()
      .list({ kind: DOWNLOAD_KIND })
      .filter((job) => isActiveJob(job.status))
    for (const job of textActive) await this.downloadManager().cancel(job.id)
    if (textActive.length) await this.downloadManager().waitIdle()
    const mediaActive = this.mediaManager()
      .list({ kind: MEDIA_DOWNLOAD_KIND })
      .filter((job) => isActiveJob(job.status))
    for (const job of mediaActive) await this.mediaManager().cancel(job.id)
    if (mediaActive.length) await this.mediaManager().waitIdle()

    const [textBefore, mediaBefore] = await Promise.all([textCacheUsage(), mediaUsage()])
    const downloadTable = this.downloadEntriesTable()
    const mediaTable = this.mediaEntriesTable()
    const downloadKeys = downloadTable ? (Array.from(downloadTable.keys()) as string[]) : []
    const mediaKeys = mediaTable ? (Array.from(mediaTable.keys()) as string[]) : []
    // 文字缓存整根删（无索引归属的旧文件一起带走），再单独删媒体根。
    await clearAllChapterCache()
    await clearMediaRoot()
    if (downloadKeys.length && downloadTable) await downloadTable.deleteMany(downloadKeys)
    if (mediaKeys.length && mediaTable) await mediaTable.deleteMany(mediaKeys)
    // 报实际腾出的空间：无索引的历史文件也计入，界面上不会显示成 0 B。
    return {
      text: { removed: downloadKeys.length, bytes: textBefore.bytes },
      media: { removed: mediaKeys.length, bytes: mediaBefore.bytes },
    }
  }

  async exportBook(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const limit = Math.max(1, Math.min(2000, Number(args?.limit ?? 50) || 50))
    const book = this.requireDb().books.get(bookId) as Record<string, unknown> | undefined
    if (!book) throw new Error('书不存在')
    const sourceUrl = String(book.origin || '')
    const toc = await (this as any).getToc({ tocUrl: String(book.tocUrl || book.bookUrl || ''), sourceUrl })
    const chapters = (toc?.chapters ?? []) as Array<{ url?: string; title?: string }>
    const format = args?.format === 'epub' ? 'epub' : 'txt'
    const parts: string[] = []
    const entries: Array<{ title: string; text: string }> = []
    for (const chapter of chapters) {
      if (!chapter.url || parts.length >= limit) continue
      const cached = await readCachedChapter(sourceUrl, chapter.url)
      let text = cached ?? ''
      if (!text) {
        try {
          const content = await (this as any).getContent({ sourceUrl, chapterUrl: chapter.url })
          if (content?.kind && content.kind !== 'text') continue
          text = String(content?.content ?? '')
        } catch {
          continue
        }
      }
      if (!text) continue
      const title = chapter.title || `第${parts.length + 1}章`
      entries.push({ title, text })
      parts.push(`${title}\n\n${text}`)
    }
    if (!parts.length) throw new Error('没有可导出的章节')
    if (format === 'epub') {
      const data = await buildEpub({
        title: String(book.name || '未命名'),
        author: String(book.author || ''),
        chapters: entries,
      })
      return {
        fileName: `${String(book.name || 'book')}.epub`,
        chapters: entries.length,
        format: 'epub',
        dataBase64: data.toString('base64'),
      }
    }
    const body = `${String(book.name || '未命名')}\n作者：${String(book.author || '')}\n\n${parts.join('\n\n')}`
    return {
      fileName: `${String(book.name || 'book')}.txt`,
      chapters: parts.length,
      format: 'txt',
      dataBase64: Buffer.from(body, 'utf8').toString('base64'),
    }
  }

  /**
   * 发起全本导出（TXT / EPUB / PDF）：不截断目录，缓存优先、未缓存的在线抓，单章失败只计失败。
   * 同一本书同一格式同时只保留一个活动作业；PDF 必须在创建作业前确认中文字体可用。
   */
  async startExport(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const format = String(args?.format ?? 'txt').trim().toLowerCase()
    if (format !== 'txt' && format !== 'epub' && format !== 'pdf') {
      throw new Error('暂只支持 TXT / EPUB / PDF 导出')
    }
    if (format === 'pdf') {
      // 校验放在起作业之前：没有可用中文字体时直接拒绝，不排半成品作业。
      const fontId = typeof args?.fontId === 'string' ? args.fontId.trim() : ''
      if (!fontId) throw new Error('请先上传中文字体')
      try {
        const { font, data } = await readCustomFont(fontId)
        if (font.format !== 'truetype' && font.format !== 'opentype') throw new Error('字体格式不可嵌入')
        assertEmbeddableFont(data)
      } catch {
        throw new Error('请先上传中文字体')
      }
      return this.exportManager().start(bookId, 'pdf', { fontId })
    }
    return this.exportManager().start(bookId, format as ExportFormat)
  }

  /** 导出完成后的受保护下载地址；产物超过 24 小时按不可用处理。 */
  async getExportDownload(args: Args) {
    const jobId = stringArg(args, 'jobId')
    const record = this.requireDb().jobs.get(jobId) as Record<string, unknown> | undefined
    if (!record || record.kind !== EXPORT_KIND) throw new Error('作业不存在')
    if (record.status !== 'done') throw new Error('导出尚未完成')
    const filePath = String(record.filePath ?? '')
    if (!filePath || !(await exportArtifactExists(filePath))) throw new Error('导出文件已过期')
    return {
      url: this.exportDownloadUrl(jobId),
      fileName: String(record.fileName || `导出.${String(record.format || 'txt')}`),
    }
  }

  /**
   * 把已完成的 TXT/EPUB/PDF 成品直接 PUT 到 WebDAV（#171）。
   * 远端同名文件不覆盖：先让用户改名或自己清理，避免把旧成品冲掉。
   */
  async uploadExportToWebdav(args: Args) {
    const jobId = stringArg(args, 'jobId')
    const record = this.requireDb().jobs.get(jobId) as Record<string, unknown> | undefined
    if (!record || record.kind !== EXPORT_KIND) throw new Error('作业不存在')
    if (record.status !== 'done') throw new Error('导出尚未完成')
    const filePath = String(record.filePath ?? '')
    if (!filePath || !(await exportArtifactExists(filePath))) throw new Error('导出文件已过期，请重新导出')
    const config = normalizeWebdavConfig(this.requireDb().settings.get())
    if (!config.url) throw new Error('还没配置 WebDAV，请先填写地址并保存')
    const format = String(record.format ?? 'txt')
    const contentType = format === 'pdf' ? 'application/pdf' : format === 'epub' ? 'application/epub+zip' : 'text/plain'
    const rawName = String(record.fileName || `mo-reader.${format}`).replace(/[\\/]/g, '_').slice(0, 120)
    const client = this.webdavClient(config)
    await client.prepareDirectory()
    const remoteUrl = client.fileUrl(rawName)
    const head = await client.headFile(remoteUrl)
    if (head.status === 200 || head.status === 204) {
      throw new Error(`远端已有同名文件：${rawName}，请先改名或删除`)
    }
    const info = await stat(join(exportRoot(), filePath))
    const response = await client.send('PUT', remoteUrl, {
      headers: { 'Content-Type': contentType, 'Content-Length': String(info.size) },
      body: createReadStream(join(exportRoot(), filePath)),
    })
    if (response.status !== 200 && response.status !== 201 && response.status !== 204) {
      throw new Error(`上传成品失败：HTTP ${response.status}`)
    }
    return { fileName: rawName, bytes: info.size }
  }

  /** 失败章节完整清单的受保护下载地址；只有失败数超过界面展示上限时才存在。 */
  async getExportFailedDownload(args: Args) {
    const jobId = stringArg(args, 'jobId')
    const record = this.requireDb().jobs.get(jobId) as Record<string, unknown> | undefined
    if (!record || record.kind !== EXPORT_KIND) throw new Error('作业不存在')
    if (record.status !== 'done' && record.status !== 'failed') throw new Error('作业尚未结束')
    const name = String(record.failedListFile ?? '')
    if (!record.failedTruncated || !name) throw new Error('没有可下载的失败清单')
    if (!(await exportArtifactExists(name))) throw new Error('失败清单已过期')
    // 下载名给书名，别把作业 id 甩给用户；磁盘路径仍是 id 命名的单段文件名。
    return { url: this.exportFailedUrl(jobId), fileName: exportFailedDisplayName(String(record.bookName ?? '')) }
  }

  /** 发起整包备份；light=true 只导书目与进度。已有进行中的备份时返回 existing。 */
  async startBackup(args: Args) {
    const password = typeof args?.password === 'string' ? args.password : ''
    return this.backupManager().start({ light: args?.light === true, password })
  }

  /** 上传备份文件并生成导入预览（#132）；预览阶段不写任何业务数据。 */
  async previewBackupImport(args: Args) {
    const dataBase64 = typeof args?.dataBase64 === 'string' ? args.dataBase64 : ''
    if (!dataBase64) throw new Error('没有选择备份文件')
    const fileName = typeof args?.fileName === 'string' ? args.fileName.trim() : ''
    const password = typeof args?.password === 'string' ? args.password : ''
    return this.backupImportManager().start({ fileName, dataBase64, password })
  }

  /** 分块上传第一步（#137）：建导入作业并返回 id，之后按块追加，不再整包 base64。 */
  async beginBackupImportUpload(args: Args) {
    const fileName = typeof args?.fileName === 'string' ? args.fileName.trim() : ''
    const password = typeof args?.password === 'string' ? args.password : ''
    return this.backupImportManager().beginUpload({ fileName, size: Number(args?.size), password })
  }

  /** 分块上传：index 从 0 递增，单块 ≤ 4 MB；越界、乱序、超量都报可读错误。 */
  async appendBackupImportUpload(args: Args) {
    const jobId = stringArg(args, 'jobId')
    const dataBase64 = typeof args?.dataBase64 === 'string' ? args.dataBase64 : ''
    return this.backupImportManager().appendUpload({
      jobId,
      index: Number(args?.index),
      dataBase64,
    })
  }

  /** 分块上传收尾：字节数校验通过后进入原有的校验/预览/合并通路。 */
  async finishBackupImportUpload(args: Args) {
    const jobId = stringArg(args, 'jobId')
    return this.backupImportManager().finishUpload({ jobId })
  }

  /** 用户确认预览后写库；写库失败自动按已写条目逆序回滚。 */
  async applyBackupImport(args: Args) {
    const jobId = stringArg(args, 'jobId')
    return this.backupImportManager().apply(jobId)
  }

  /**
   * 备份完成后签发一次性下载链接：10 分钟有效，第一次取用后立即失效。
   * URL 里是随机 token，不含作业 id，不能靠猜作业 id 拿到别人的备份。
   */
  async getBackupDownload(args: Args) {
    const jobId = stringArg(args, 'jobId')
    const job = await this.backupManager().get(jobId)
    if (!job) throw new Error('作业不存在')
    if (job.status !== 'done') throw new Error('备份还没有完成')
    if (!(await backupArtifactAvailable(job.filePath))) throw new Error('备份文件不存在，请重新导出')
    const ticket = this.backupManager().tickets.issue(job)
    if (!ticket) throw new Error('备份文件不存在，请重新导出')
    return {
      url: `${this.webOrigin()}${BACKUP_ROUTE_PATH}/${ticket.token}`,
      fileName: job.fileName,
      expiresAt: ticket.expiresAt,
      ttlMs: BACKUP_TOKEN_TTL_MS,
      singleUse: true,
    }
  }

  /**
   * 备份/导入/上传下载作业的进度；不传 jobId 时返回最近一次，打开「我的」页就能接着看。
   * backup/transfer 额外返回最近一次备份与传输，界面据此显示上传入口和进度。
   */
  async getBackupJob(args: Args) {
    const jobId = typeof args?.jobId === 'string' ? args.jobId.trim() : ''
    const backup = await this.backupManager().get()
    const transfer = await this.webdavTransferManager().get()
    if (jobId) {
      const matched = await this.backupManager().get(jobId)
      if (matched) return { job: matched, backup, transfer }
      const imported = await this.backupImportManager().get(jobId)
      if (imported) return { job: imported, backup, transfer }
      return { job: await this.webdavTransferManager().get(jobId), backup, transfer }
    }
    const imported = await this.backupImportManager().get()
    const job = latestOf([backup, imported, transfer])
    return { job, backup, transfer }
  }

  /** 把当前（或指定）备份上传到 WebDAV；带 id 表示确认覆盖后继续那次上传。 */
  async uploadBackupToWebdav(args: Args) {
    const id = typeof args?.id === 'string' ? args.id.trim() : ''
    if (id) return this.webdavTransferManager().confirmUpload(id)
    const backupJobId = typeof args?.backupJobId === 'string' ? args.backupJobId.trim() : ''
    return this.webdavTransferManager().startUpload({ backupJobId })
  }

  /** 从 WebDAV 取回备份；取回后先预览，确认前不写库。 */
  async downloadBackupFromWebdav(args: Args) {
    const fileName = typeof args?.fileName === 'string' ? args.fileName.trim() : ''
    const password = typeof args?.password === 'string' ? args.password : ''
    return this.webdavTransferManager().startDownload({ fileName, password })
  }

  async cancelBackupJob(args: Args) {
    const id = stringArg(args, 'id')
    const kind = this.jobKindOf(id)
    if (kind === 'backupImport') return this.backupImportManager().cancel(id)
    if (kind === 'webdav') return this.webdavTransferManager().cancel(id)
    return this.backupManager().cancel(id)
  }

  /** 读 WebDAV 配置（#131）：密码只回「是否已设置」，原值永不出服务端。 */
  async getWebdavConfig() {
    const db = this.requireDb()
    const config = normalizeWebdavConfig(db.settings.get())
    return { config: publicWebdavConfig(config), configured: config.url.length > 0 }
  }

  /**
   * 保存 WebDAV 配置：url/username 传空串表示清空，password 传空串表示「不改」，
   * allowPrivate 缺省沿用旧值；clear=true 一键清空（地址、账号、密码、私网开关一起复位）。
   * 地址先校验再落库，坏地址不会把设置写坏。
   */
  async saveWebdavConfig(args: Args) {
    const db = this.requireDb()
    const current = normalizeWebdavConfig(db.settings.get())
    if (args?.clear === true) {
      const cleared: WebdavConfig = { url: '', username: '', password: '', allowPrivate: false }
      await this.writeWebdavConfig(db, cleared)
      return { config: publicWebdavConfig(cleared), warning: '', cleared: true }
    }
    const url = typeof args?.url === 'string' ? args.url.trim() : current.url
    const username = typeof args?.username === 'string' ? args.username.trim() : current.username
    // 空串是「保留原密码」的约定，不能当成把密码清空（清空走 clear）。
    const password = typeof args?.password === 'string' && args.password !== '' ? args.password : current.password
    const allowPrivate = typeof args?.allowPrivate === 'boolean' ? args.allowPrivate : current.allowPrivate
    if (password.length > WEBDAV_PASSWORD_MAX) throw new Error(`密码不能超过 ${WEBDAV_PASSWORD_MAX} 个字符`)
    // 清空只能走 clear：保存时地址必填且必须是合法的 http(s) 目录地址。
    const hostname = parseWebdavAddress(url).hostname
    const next: WebdavConfig = { url, username, password, allowPrivate }
    await this.writeWebdavConfig(db, next)
    const warning = hostname && !allowPrivate && isPrivateWebdavHost(hostname)
      ? '这是内网地址，测试连通前需打开「允许私网」'
      : ''
    return { config: publicWebdavConfig(next), warning, cleared: false }
  }

  /**
   * 测试 WebDAV 连通：带参数按表单草稿试（不写库），不带参数用已存配置。
   * PROPFIND depth 0 打招呼，目录 404 时逐级 MKCOL；错误已映射成可读文案。
   */
  async testWebdav(args?: Args) {
    const db = this.requireDb()
    const stored = normalizeWebdavConfig(db.settings.get())
    const draft = webdavDraftFromArgs(args, stored)
    return this.webdavClient(draft).testConnection()
  }

  private webdavClient(config: WebdavConfig) {
    return new WebdavClient(config, {
      fetchImpl: this.webdavFetch ?? undefined,
      timeoutMs: this.webdavTimeoutMs,
    })
  }

  /** 把 WebDAV 四字段整组并进设置表；其它设置原样保留。 */
  private async writeWebdavConfig(db: any, config: WebdavConfig) {
    const next = normalizeReaderSettings({
      ...db.settings.get(),
      webdavUrl: config.url,
      webdavUsername: config.username,
      webdavPassword: config.password,
      webdavAllowPrivate: config.allowPrivate,
    })
    await db.settings.set(next)
  }

  async getReviewSummary(args: Args) {
    const source = this.getSource(stringArg(args, 'sourceUrl'))
    const rule = reviewRule(source)
    if (!rule || !summaryIsConfigured(rule)) {
      return { supported: false, counts: {}, keys: {}, reason: '该源未配置段评' }
    }
    const book = {
      bookUrl: stringArg(args, 'bookUrl'),
      name: typeof args?.bookName === 'string' ? args.bookName : '',
      author: typeof args?.bookAuthor === 'string' ? args.bookAuthor : '',
    }
    const chapter = {
      url: stringArg(args, 'chapterUrl'),
      title: typeof args?.chapterTitle === 'string' ? args.chapterTitle : '',
      index: typeof args?.chapterIndex === 'number' ? args.chapterIndex : 0,
    }
    const request = buildReviewSummaryRequest(rule, source, book, chapter)
    if (!request) {
      return { supported: false, counts: {}, keys: {}, reason: '该源未配置段评' }
    }
    const raw = await this.fetch(request, source)
    const parsed = parseReviewSummary(raw.text, rule, source, book, chapter, raw.url)
    if (!parsed) return { supported: true, counts: {}, keys: {}, url: raw.url }
    return { supported: true, counts: parsed.counts, keys: parsed.keys, url: raw.url }
  }

  /**
   * 调试一个书源环节：请求、抓取、解析都复用线上链路，只额外收集耗时、
   * 命中数、原始返回与错误栈。失败也返回报告（不抛错），并标明环节。
   */
  async debugSource(args: Args) {
    const kind = stringArg(args, 'type')
    const report: DebugReport = {
      type: kind,
      kind,
      label: DEBUG_KIND_LABELS[kind] ?? '未知',
      count: 0,
      elapsedMs: 0,
      request: null,
      status: null,
      url: '',
      result: null,
      raw: '',
      rawLength: 0,
      rawTruncated: false,
      logs: [],
      error: null,
    }
    const started = Date.now()
    const logs = report.logs

    try {
      const source = this.getSource(stringArg(args, 'sourceUrl'))
      const request = withJsLogs(logs, () => this.buildDebugRequest(kind, source, args))
      report.request = {
        method: request.method,
        url: request.url,
        ...(request.body ? { body: request.body } : {}),
      }
      const raw = await this.fetch(request, source)
      report.status = raw.status
      report.url = raw.url
      report.rawLength = raw.text.length
      report.rawTruncated = raw.text.length > DEBUG_RAW_LIMIT
      report.raw = raw.text.slice(0, DEBUG_RAW_LIMIT)
      report.result = withJsLogs(logs, () => this.parseDebugResult(kind, source, raw.text, raw.url))
      report.count = debugCount(kind, report.result)
      // 非 2xx 时解析结果通常为空：标成失败，避免 400/404 页面显示「成功」。
      if (raw.status < 200 || raw.status >= 300) {
        report.error = { message: `HTTP ${raw.status}`, stack: '' }
      }
    } catch (error) {
      report.error = { message: debugErrorMessage(error), stack: debugErrorStack(error) }
    }
    report.elapsedMs = Date.now() - started
    return report
  }

  /** 按环节生成请求；发现环节未填地址时取 exploreUrl 的第一个分类，与发现页一致。 */
  private buildDebugRequest(kind: string, source: BookSource, args: Args): RequestSpec {
    if (kind === 'search') {
      const request = buildSearchRequest(source, optionalStringArg(args, 'key') || '测试', 1)
      if (!request) throw new Error('书源没有搜索地址')
      return request
    }
    if (kind === 'explore') {
      const categoryUrl = optionalStringArg(args, 'url')
      if (categoryUrl) return requireRequest(buildExploreRequest(source, categoryUrl, 1))
      if (!source.exploreUrl || !source.exploreUrl.trim()) throw new Error('书源没有发现分类')
      const categories = parseExploreCategories(source.exploreUrl, source.bookSourceUrl, { source })
      const first = categories[0]
      if (!first) throw new Error('未解析到发现分类')
      return requireRequest(buildExploreRequest(source, first.url, 1))
    }
    if (kind === 'bookInfo' || kind === 'toc' || kind === 'content') {
      const url = optionalStringArg(args, 'url')
      if (!url) throw new Error('缺少页面 URL')
      return requireRequest(buildRequest(url, { baseUrl: source.bookSourceUrl, source }))
    }
    throw new Error('未知环节：' + kind)
  }

  /** 解析结果复用线上函数，保证调试看到的形状与实际阅读一致。 */
  private parseDebugResult(kind: string, source: BookSource, text: string, url: string): unknown {
    if (kind === 'search') return analyzeSearch(text, source, url)
    if (kind === 'explore') return analyzeExplore(text, source, url)
    if (kind === 'bookInfo') return analyzeBookInfo(text, source, url, url)
    if (kind === 'toc') return analyzeToc(text, source, url)
    if (kind === 'content') return analyzeContent(text, source, url)
    throw new Error('未知环节：' + kind)
  }

  async importLocalBook(args: Args) {
    const fileName = stringArg(args, 'fileName')
    const data = stringArg(args, 'dataBase64')
    const buffer = Buffer.from(data, 'base64')
    if (buffer.length === 0) throw new Error('文件为空')
    const imported = await importLocalBuffer(fileName, buffer, {
      group: typeof args?.group === 'string' ? args.group : '',
      tocRules: this.localTocRules(),
    })
    return this.putImportedLocal(imported.book, imported.chapters)
  }

  /** 批量/压缩包导入共用：沿用本地书 id，保留用户改过的书架字段。 */
  private async putImportedLocal(
    book: Record<string, unknown>,
    chapters: Array<{ title: string; content: string }>,
  ) {
    const id = String(book.id)
    const existing = this.requireDb().books.get(id) as Record<string, unknown> | undefined
    const record: Record<string, unknown> = { ...book }
    if (existing) {
      for (const field of LOCAL_BOOK_KEEP_FIELDS) {
        if (existing[field] !== undefined) record[field] = existing[field]
      }
    }
    await this.requireDb().books.put(id, record)
    return { book: record, chapters: chapters.length }
  }

  private localTocRules() {
    return normalizeTxtTocRules(this.requireDb().settings.get().txtTocRules)
  }

  /** 压缩包导入：按包内目录分组，坏文件/坏嵌套逐条跳过，不中断整包。 */
  async importLocalArchive(args: Args) {
    const fileName = stringArg(args, 'fileName')
    const data = stringArg(args, 'dataBase64')
    if (!isArchiveName(fileName)) throw new Error('不是支持的压缩包（ZIP、RAR、7Z）')
    const buffer = Buffer.from(data, 'base64')
    if (buffer.length === 0) throw new Error('文件为空')
    const entries = await extractArchiveEntries(fileName, buffer)
    const tocRules = this.localTocRules()
    const books: Array<{ book: Record<string, unknown>; chapters: number }> = []
    const skipped: Array<{ name: string; reason: string }> = []
    const seen = new Set<string>()
    for (const entry of entries) {
      if (!isLocalBookFile(entry.path)) {
        skipped.push({ name: entry.path, reason: '不是支持的电子书格式' })
        continue
      }
      try {
        const cut = entry.path.lastIndexOf('/')
        const imported = await importLocalBuffer(cut >= 0 ? entry.path.slice(cut + 1) : entry.path, entry.data, {
          group: cut >= 0 ? entry.path.slice(0, cut) : '',
          tocRules,
        })
        const id = String(imported.book.id)
        if (seen.has(id)) {
          skipped.push({ name: entry.path, reason: '压缩包内有重复文件' })
          continue
        }
        seen.add(id)
        books.push(await this.putImportedLocal(imported.book, imported.chapters))
      } catch (error) {
        skipped.push({
          name: entry.path,
          reason: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { books, skipped, total: entries.length }
  }

  /**
   * 网址加书：直接拿详情页 URL 逐个试启用书源，返回可直接 addBook 的字段。
   * 失败时把每个书源的原因收进 errors，页面能显示「哪个源为什么不行」。
   */
  async resolveBookUrl(args: Args) {
    const rawUrl = stringArg(args, 'url').trim()
    if (!rawUrl) throw new Error('请填写书籍网址')
    const wanted = typeof args?.sourceUrl === 'string' ? args.sourceUrl.trim() : ''
    const sources: BookSource[] = []
    for (const [, value] of this.requireDb().sources.entries()) {
      const source = value as BookSource
      if (source.enabled === false) continue
      if (wanted && source.bookSourceUrl !== wanted) continue
      sources.push(source)
    }
    if (sources.length === 0) {
      throw new Error(wanted ? '指定的书源不存在或已停用' : '还没有启用的书源，先到书源管理里开启一个')
    }
    const errors: Array<{ sourceUrl: string; sourceName: string; message: string }> = []
    for (const source of sources) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 20_000)
      try {
        const info = await this.fetch({ url: rawUrl, method: 'GET', headers: {} }, source, controller.signal)
        const parsed = analyzeBookInfo(info.text, source, info.url, info.url)
        if (!parsed.name.trim()) throw new Error('详情页没有解析到书名')
        const now = new Date().toISOString()
        const book: Record<string, unknown> = {
          name: parsed.name,
          author: parsed.author ?? '',
          bookUrl: info.url,
          tocUrl: parsed.tocUrl || info.url,
          origin: source.bookSourceUrl,
          originName: source.bookSourceName,
          type: 0,
          group: '',
          coverUrl: parsed.coverUrl ?? '',
          intro: parsed.intro ?? '',
          totalChapterNum: 0,
          wordCount: '',
          rating: '',
          pinned: false,
          latestChapterTitle: '',
          lastReadAt: 0,
          createdAt: now,
          updatedAt: now,
        }
        return { book, sourceUrl: source.bookSourceUrl, sourceName: source.bookSourceName }
      } catch (error) {
        if (controller.signal.aborted) {
          errors.push({ sourceUrl: source.bookSourceUrl, sourceName: source.bookSourceName, message: '请求超时' })
        } else {
          errors.push({
            sourceUrl: source.bookSourceUrl,
            sourceName: source.bookSourceName,
            message: error instanceof Error ? error.message : String(error),
          })
        }
      } finally {
        clearTimeout(timer)
      }
    }
    throw new Error(
      `没有书源能解析这个网址：${errors
        .slice(0, 3)
        .map((item) => `${item.sourceName}（${item.message}）`)
        .join('；')}`,
    )
  }

  /**
   * 远程书单：拉一份 books.json，优先用条目自带的源/地址直接入库；
   * 只有书名/作者的条目按「书名+作者」在启用书源里精确匹配，匹配不到逐条报原因。
   */
  async importRemoteBookList(args: Args) {
    const url = stringArg(args, 'url').trim()
    if (!url) throw new Error('请填写远程书单地址')
    assertPublicHttpUrl(url)
    const response = await fetchText(url, { timeoutMs: 20_000, maxBytes: 5 * 1024 * 1024 })
    let parsed: ReturnType<typeof parseShelfImport>
    try {
      parsed = parseShelfImport(response.text)
    } catch {
      throw new Error('远程书单不是有效的 books.json（应为主页导出的书目数组）')
    }

    const db = this.requireDb()
    const sources = new Map<string, BookSource>()
    for (const [, value] of db.sources.entries()) {
      const source = value as BookSource
      if (source.enabled === false) continue
      sources.set(source.bookSourceUrl, source)
    }
    const existing = new Set<string>()
    for (const [, value] of db.books.entries()) {
      const book = value as Record<string, unknown>
      const keys = shelfDedupKeys({
        name: String(book.name ?? ''),
        author: String(book.author ?? ''),
        origin: String(book.origin ?? ''),
        bookUrl: String(book.bookUrl ?? ''),
      })
      for (const key of keys) existing.add(key)
    }

    const failed: Array<{ name: string; reason: string }> = []
    let added = 0
    let skipped = parsed.duplicates
    const limit = 50
    const entries = parsed.books.slice(0, limit)
    if (parsed.books.length > limit) {
      failed.push({ name: '其余条目', reason: `一次最多导入 ${limit} 本，请拆分书单` })
    }

    for (const entry of entries) {
      try {
        if (!entry.name.trim()) throw new Error('条目缺少书名')
        const keys = shelfDedupKeys(entry)
        if (keys.some((key) => existing.has(key))) {
          skipped += 1
          continue
        }
        let candidate: Record<string, unknown> | null = null
        if (/^https?:/i.test(entry.bookUrl) && sources.has(entry.origin)) {
          candidate = { ...entry }
        } else {
          const search = await this.searchBooks({ key: entry.name, page: 1 })
          const wantedName = entry.name.trim().toLowerCase()
          const wantedAuthor = entry.author.trim().toLowerCase()
          const match = search.books.find((book) => {
            if (book.name.trim().toLowerCase() !== wantedName) return false
            return !wantedAuthor || book.author.trim().toLowerCase() === wantedAuthor
          })
          if (!match) throw new Error('没有书源能按书名/作者匹配这本书')
          candidate = {
            name: match.name,
            author: match.author,
            bookUrl: match.bookUrl,
            tocUrl: match.bookUrl,
            origin: match.origin,
            originName: match.originName,
            type: match.type,
            coverUrl: match.coverUrl,
            intro: match.intro,
            kind: match.kind,
          }
        }
        if (!candidate || !candidate.origin || !candidate.bookUrl) throw new Error('书源没有返回可入库的地址')
        const now = new Date().toISOString()
        const id = createHash('sha1').update(`${candidate.origin}|${candidate.bookUrl}`).digest('hex')
        await db.books.put(id, {
          ...candidate,
          id,
          group: typeof entry.group === 'string' ? entry.group : '',
          createdAt: now,
          updatedAt: now,
        })
        for (const key of shelfDedupKeys({ ...entry, origin: String(candidate.origin), bookUrl: String(candidate.bookUrl) })) {
          existing.add(key)
        }
        added += 1
      } catch (error) {
        failed.push({ name: entry.name || '未命名', reason: error instanceof Error ? error.message : String(error) })
      }
    }

    return { total: parsed.books.length, added, skipped, failed }
  }

  /** 详情页用来判断本地书是否为 PDF、是否需要补原文件；非本地书按「不是 PDF」返回。 */
  async getLocalPdfStatus(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const book = this.requireDb().books.get(bookId) as Record<string, unknown> | undefined
    if (!book || book.origin !== 'local') {
      return { bookId, isPdf: false, hasOriginal: false, needsReimport: false }
    }
    const record = await readLocalBook(bookId)
    const isPdf = book.localFormat === 'pdf' || isLocalPdfRecord(record)
    const hasOriginal = isPdf ? await hasLocalPdfOriginal(bookId) : false
    const name = typeof book.name === 'string' ? book.name.trim() : ''
    return {
      bookId,
      isPdf,
      hasOriginal,
      needsReimport: isPdf && !hasOriginal,
      // 有原文件时给出可直接交给 pdf.js 的地址；缺文件时不返回地址，前端据此提示重新导入。
      ...(isPdf && hasOriginal ? { originalUrl: this.localPdfUrl(bookId) } : {}),
      ...(name ? { fileName: `${name}.pdf` } : {}),
    }
  }

  async addBook(args: Args) {
    const book = args?.book
    if (!book || typeof book !== 'object') throw new Error('缺少参数 book')
    const source = book as Record<string, unknown>
    const origin = typeof source.origin === 'string' ? source.origin : ''
    const bookUrl = typeof source.bookUrl === 'string' ? source.bookUrl : ''
    const name = typeof source.name === 'string' ? source.name : ''
    if (!origin || !bookUrl || !name) throw new Error('书缺少 origin/bookUrl/name')

    const id = createHash('sha1').update(`${origin}|${bookUrl}`).digest('hex')
    const now = new Date().toISOString()
    const existing = this.requireDb().books.get(id) as Record<string, unknown> | undefined
    const record = { ...source, id, createdAt: existing?.createdAt ?? now, updatedAt: now }
    await this.requireDb().books.put(id, record)
    return { book: record }
  }

  async importBooks(args: Args) {
    const payload = stringArg(args, 'payload')
    // 先完成整批解析和校验，再落任何一本书。
    const parsed = parseShelfImport(payload)
    const existingKeys = new Set<string>()
    for (const [, value] of this.requireDb().books.entries()) {
      const record = value as Record<string, unknown>
      const identity = {
        name: typeof record.name === 'string' ? record.name : '',
        author: typeof record.author === 'string' ? record.author : '',
        origin: typeof record.origin === 'string' ? record.origin : '',
        bookUrl: typeof record.bookUrl === 'string' ? record.bookUrl : '',
      }
      for (const key of shelfDedupKeys(identity)) existingKeys.add(key)
    }

    const now = new Date().toISOString()
    const pending: Array<{
      record: Record<string, unknown>
      progress: Record<string, unknown> | null
    }> = []
    let skipped = parsed.duplicates

    for (const book of parsed.books) {
      const keys = shelfDedupKeys(book)
      if (keys.some((key) => existingKeys.has(key))) {
        skipped += 1
        continue
      }

      const localId = book.origin === 'local' ? localBookId(book.bookUrl) : ''
      let localMissing = false
      if (book.origin === 'local') {
        const local = localId ? await readLocalBook(localId) : null
        localMissing = !local
      }
      const metadataOnly = book.metadataOnly || localMissing
      const id =
        localId ||
        createHash('sha1')
          .update(`${book.origin}|${book.bookUrl}`)
          .digest('hex')

      const { progress, ...meta } = book
      const record: Record<string, unknown> = {
        ...meta,
        id,
        metadataOnly,
        localMissing,
        createdAt: meta.createdAt || now,
        updatedAt: now,
      }
      const pendingProgress =
        progress && (progress.chapterIndex > 0 || progress.chapterTitle || progress.chapterUrl || progress.position > 0)
          ? {
              id,
              bookId: id,
              chapterIndex: progress.chapterIndex,
              chapterTitle: progress.chapterTitle,
              chapterUrl: progress.chapterUrl,
              position: progress.position,
              updatedAt: progress.updatedAt || now,
            }
          : null

      pending.push({ record, progress: pendingProgress })
      for (const key of keys) existingKeys.add(key)
      existingKeys.add(`url:${book.origin}|${book.bookUrl}`)
    }

    for (const item of pending) {
      await this.requireDb().books.put(String(item.record.id), item.record)
      if (item.progress) await this.requireDb().readRecords.put(String(item.progress.id), item.progress)
    }

    return {
      total: parsed.books.length + parsed.duplicates,
      added: pending.length,
      skipped,
      duplicates: parsed.duplicates,
      localMissing: pending.filter((item) => item.record.localMissing === true).length,
    }
  }

  async updateBook(args: Args) {
    const id = stringArg(args, 'id')
    const patch = args?.patch
    if (!patch || typeof patch !== 'object') throw new Error('缺少参数 patch')
    const existing = this.requireDb().books.get(id) as Record<string, unknown> | undefined
    if (!existing) throw new Error(`书不存在：${id}`)
    const record = {
      ...existing,
      ...(patch as Record<string, unknown>),
      id,
      updatedAt: new Date().toISOString(),
    }
    await this.requireDb().books.put(id, record)
    return { book: record }
  }

  /** 书架分组：显式记录 + 只存在于书上的旧字符串分组，升级后不丢 Tab。 */
  async listBookGroups() {
    const db = this.requireDb()
    const names = new Set<string>()
    for (const [, value] of db.books.entries()) {
      const group = normalizeBookGroupName((value as Record<string, unknown>).group)
      if (group) names.add(group)
    }
    const groups = mergeBookGroups([...db.groups.entries()].map(([, value]) => value), names)
    return { groups }
  }

  async saveBookGroup(args: Args) {
    const db = this.requireDb()
    const name = normalizeBookGroupName(args?.name)
    if (!name) throw new Error('分组名不能为空')
    const id = typeof args?.id === 'string' && args.id.trim() ? args.id.trim() : name
    const existing = db.groups.get(id) as Record<string, unknown> | undefined
    const records = [...db.groups.entries()]
    const duplicate = records.find(([, value]) => {
      const group = normalizeBookGroup(value)
      return group && group.name === name && group.id !== id
    })
    if (duplicate) throw new Error(`分组「${name}」已经存在`)

    const oldName = existing ? normalizeBookGroupName(existing.name) : ''
    if (oldName && oldName !== name) {
      for (const [bookId, value] of db.books.entries()) {
        const book = value as Record<string, unknown>
        if (normalizeBookGroupName(book.group) === oldName) {
          await db.books.put(bookId, { ...book, group: name })
        }
      }
      await db.groups.delete(id)
    }

    const record = {
      id: name,
      name,
      order: typeof args?.order === 'number' && Number.isFinite(args.order) ? Math.max(0, Math.trunc(args.order)) : existing ? Number(existing.order) || 0 : records.length,
      noRefresh: args?.noRefresh === undefined ? existing?.noRefresh === true : args.noRefresh === true,
      readOnly: args?.readOnly === undefined ? existing?.readOnly === true : args.readOnly === true,
    }
    await db.groups.put(name, record)
    return this.listBookGroups()
  }

  async removeBookGroup(args: Args) {
    const db = this.requireDb()
    const id = stringArg(args, 'id')
    const existing = db.groups.get(id) as Record<string, unknown> | undefined
    if (!existing) throw new Error(`分组不存在：${id}`)
    const name = normalizeBookGroupName(existing.name)
    for (const [bookId, value] of db.books.entries()) {
      const book = value as Record<string, unknown>
      if (normalizeBookGroupName(book.group) === name) await db.books.put(bookId, { ...book, group: '' })
    }
    await db.groups.delete(id)
    return this.listBookGroups()
  }

  async reorderBookGroups(args: Args) {
    const ids = Array.isArray(args?.ids) ? args.ids.filter((id): id is string => typeof id === 'string') : []
    const db = this.requireDb()
    for (const [index, id] of ids.entries()) {
      const existing = db.groups.get(id) as Record<string, unknown> | undefined
      if (!existing) {
        // 只在书上出现过的旧分组没有实体记录；拖动排序时顺手落成实体，顺序才不会丢。
        if (!id.trim()) continue
        await db.groups.put(id, { id, name: id, order: index, noRefresh: false, readOnly: false })
        continue
      }
      await db.groups.put(id, { ...existing, order: index })
    }
    return this.listBookGroups()
  }

  /** 书源分组：显式记录 + 只存在书源上的旧字符串，跟书架分组共用同一套纯逻辑。 */
  async listSourceGroups() {
    const db = this.requireDb()
    const names = new Set<string>()
    for (const [, value] of db.sources.entries()) {
      const group = normalizeBookGroupName((value as Record<string, unknown>).bookSourceGroup)
      if (group) names.add(group)
    }
    return { groups: mergeBookGroups([...db.sourceGroups.entries()].map(([, value]) => value), names) }
  }

  async saveSourceGroup(args: Args) {
    const db = this.requireDb()
    const name = normalizeBookGroupName(args?.name)
    if (!name) throw new Error('分组名不能为空')
    const id = typeof args?.id === 'string' && args.id.trim() ? args.id.trim() : name
    const existing = db.sourceGroups.get(id) as Record<string, unknown> | undefined
    const records = [...db.sourceGroups.entries()]
    const duplicate = records.find(([, value]) => {
      const group = normalizeBookGroup(value)
      return group && group.name === name && group.id !== id
    })
    if (duplicate) throw new Error(`分组「${name}」已经存在`)
    const oldName = existing ? normalizeBookGroupName(existing.name) : ''
    if (oldName && oldName !== name) {
      for (const [sourceId, value] of db.sources.entries()) {
        const source = value as Record<string, unknown>
        if (normalizeBookGroupName(source.bookSourceGroup) === oldName) {
          await db.sources.put(sourceId, { ...source, bookSourceGroup: name })
        }
      }
      await db.sourceGroups.delete(id)
    }
    const record = {
      id: name,
      name,
      order: typeof args?.order === 'number' && Number.isFinite(args.order) ? Math.max(0, Math.trunc(args.order)) : existing ? Number(existing.order) || 0 : records.length,
    }
    await db.sourceGroups.put(name, record)
    return this.listSourceGroups()
  }

  async removeSourceGroup(args: Args) {
    const db = this.requireDb()
    const id = stringArg(args, 'id')
    const existing = db.sourceGroups.get(id) as Record<string, unknown> | undefined
    if (!existing) throw new Error(`分组不存在：${id}`)
    const name = normalizeBookGroupName(existing.name)
    for (const [sourceId, value] of db.sources.entries()) {
      const source = value as Record<string, unknown>
      if (normalizeBookGroupName(source.bookSourceGroup) === name) {
        await db.sources.put(sourceId, { ...source, bookSourceGroup: '' })
      }
    }
    await db.sourceGroups.delete(id)
    return this.listSourceGroups()
  }

  async reorderSourceGroups(args: Args) {
    const db = this.requireDb()
    const ids = Array.isArray(args?.ids) ? args.ids.filter((id): id is string => typeof id === 'string') : []
    for (const [index, id] of ids.entries()) {
      const existing = db.sourceGroups.get(id) as Record<string, unknown> | undefined
      if (!existing) {
        if (!id.trim()) continue
        await db.sourceGroups.put(id, { id, name: id, order: index })
        continue
      }
      await db.sourceGroups.put(id, { ...existing, order: index })
    }
    return this.listSourceGroups()
  }

  /** 分组刷新策略给前端复用：禁刷/只更新已读的判断只写一处。 */
  groupAllowsRefresh(groupId: string, hasProgress: boolean) {
    const db = this.requireDb()
    const record = groupId ? db.groups.get(groupId) : undefined
    return groupRefreshAllowed(record ? normalizeBookGroup(record) : null, hasProgress)
  }

  async listBooks() {
    const books: Array<Record<string, unknown>> = []
    // 索引扫一遍按书汇总，书架卡片不必逐本发远程调用；没有索引记录的书按 0 显示。
    const counts = new Map<string, { downloaded: number; bytes: number }>()
    for (const [, value] of this.downloadEntriesTable()?.entries() ?? []) {
      const entry = value as Record<string, unknown>
      const bookId = String(entry.bookId ?? '')
      if (!bookId) continue
      const current = counts.get(bookId) ?? { downloaded: 0, bytes: 0 }
      current.downloaded += 1
      current.bytes += Number(entry.bytes) || 0
      counts.set(bookId, current)
    }
    for (const [id, value] of this.requireDb().books.entries()) {
      const record = this.requireDb().readRecords.get(id)
      const download = counts.get(id) ?? { downloaded: 0, bytes: 0 }
      // 书架只要进度与累计时长：会话明细与小时桶在「我的」统计里单独取，别让每本书都拖着一长串。
      const progress = record
        ? (() => {
            const { sessions: _sessions, hourMs: _hourMs, ...rest } = record as Record<string, unknown>
            return rest
          })()
        : null
      books.push({ ...(value as Record<string, unknown>), progress, download })
    }
    books.sort((a, b) => {
      const left = String(a.lastReadAt ?? a.updatedAt ?? '')
      const right = String(b.lastReadAt ?? b.updatedAt ?? '')
      return right.localeCompare(left)
    })
    return { books }
  }

  /** 取消这本书在跑的导出并等收尾：导出会把章节缓存与下载索引再写回来。 */
  private async stopBookExports(bookId: string) {
    const db = this.requireDb()
    if (!db.jobs || typeof db.jobs.entries !== 'function') return
    const manager = this.exportManager()
    const active = manager.list({ bookId }).filter((job) => isActiveJob(job.status))
    for (const job of active) await manager.cancel(job.id)
    if (active.length) await manager.waitIdle()
  }

  /**
   * 删除书：先停这本书的在途下载、清掉缓存文件与下载索引，再删书目与进度。
   * 清理失败时这本还没删掉的书留在书架，报错带书名与原因，可以直接再删一次。
   */
  async removeBooks(args: Args) {
    const ids = args?.ids
    if (!Array.isArray(ids) || ids.length === 0) throw new Error('缺少参数 ids')
    const keys = ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    const db = this.requireDb()
    let deleted = 0
    for (const id of keys) {
      const book = db.books.get(id) as Record<string, unknown> | undefined
      const name = String(book?.name ?? id)
      try {
        // 先停这本书的导出与下载（含在途章节），否则删掉的文件会被回写、索引被补登。
        await this.stopBookExports(id)
        await this.purgeBookCaches(id)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`删除《${name}》失败：${reason}；缓存未清完的书仍留在书架，可再次删除`)
      }
      await db.books.delete(id)
      const progress = db.readRecords.get(id) as Record<string, unknown> | undefined
      // 删书但保留阅读统计：记一条墓碑，「我的」页还能看到这本书用了多少时间。
      if (normalizeReadingTime(progress).readMs > 0) {
        await db.readRecords.put(id, { ...progress, id, bookId: id, bookName: name, deleted: true })
      } else {
        await db.readRecords.delete(id)
      }
      if (book?.origin === 'local') await removeLocalBook(id).catch(() => undefined)
      if (book) deleted += 1
    }
    return { deleted }
  }

  /**
   * 保存阅读进度。文本进度与 PDF 原版进度共用一条 read_records 记录，
   * 这里读-改-写合并、只覆盖显式传入的字段，避免一种模式保存时抹掉另一种模式的进度。
   */
  async saveProgress(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const existing = (this.requireDb().readRecords.get(bookId) ?? {}) as Record<string, unknown>
    const record: Record<string, unknown> = {
      id: bookId,
      bookId,
      chapterIndex: 0,
      chapterTitle: '',
      chapterUrl: '',
      position: 0,
      ...existing,
    }
    if (args?.chapterIndex !== undefined) record.chapterIndex = Number(args.chapterIndex ?? 0) || 0
    if (typeof args?.chapterTitle === 'string') record.chapterTitle = args.chapterTitle
    if (typeof args?.chapterUrl === 'string') record.chapterUrl = args.chapterUrl
    if (args?.position !== undefined) record.position = Number(args.position ?? 0) || 0
    // 段落锚点（#179）：位置以「章序号 + 段序号 + 段内字符偏移」记，
    // 旧页码字段保留不动，旧客户端/旧备份仍能读。
    const anchorArg = args?.anchor as Record<string, unknown> | undefined
    if (anchorArg && typeof anchorArg === 'object') {
      const chapter = Math.trunc(Number(anchorArg.chapterIndex))
      const paragraph = Math.trunc(Number(anchorArg.paragraphIndex))
      const charOffset = Math.trunc(Number(anchorArg.charOffset))
      if (Number.isFinite(chapter) && Number.isFinite(paragraph) && Number.isFinite(charOffset)) {
        record.anchor = {
          chapterIndex: Math.max(0, chapter),
          paragraphIndex: Math.max(0, paragraph),
          charOffset: Math.max(0, charOffset),
        }
      }
    }
    // PDF 原版进度：页码 0 起、缩放百分比限制在 50–300、是否适应宽度。
    if (args?.pdfPage !== undefined) {
      const page = Math.floor(Number(args.pdfPage))
      if (Number.isFinite(page) && page >= 0) record.pdfPage = page
    }
    if (args?.pdfZoom !== undefined) {
      const zoom = Number(args.pdfZoom)
      if (Number.isFinite(zoom)) record.pdfZoom = Math.min(300, Math.max(50, Math.round(zoom)))
    }
    if (typeof args?.pdfFitWidth === 'boolean') record.pdfFitWidth = args.pdfFitWidth
    // 重新加入或重新打开一本书时，旧的「已删除」标记不能挡住进度保存。
    delete record.deleted
    record.updatedAt = new Date().toISOString()
    await this.requireDb().readRecords.put(bookId, record)
    const book = this.requireDb().books.get(bookId) as Record<string, unknown> | undefined
    if (book) {
      await this.requireDb().books.put(bookId, { ...book, lastReadAt: record.updatedAt })
    }
    return { progress: record }
  }

  async getProgress(args: Args) {
    const bookId = stringArg(args, 'bookId')
    return { progress: this.requireDb().readRecords.get(bookId) ?? null }
  }

  /**
   * 阅读计时落盘：把这次累计的本地日桶并进阅读记录，不动章节进度。
   * 日桶超过 400 天会折进 archiveMs，由纯函数负责，服务端只做校验与合并。
   */
  async saveReadingTime(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const db = this.requireDb()
    const existing = (db.readRecords.get(bookId) ?? {}) as Record<string, unknown>
    const daily = args?.daily && typeof args.daily === 'object' && !Array.isArray(args.daily)
      ? (args.daily as Record<string, number>)
      : {}
    const at = typeof args?.at === 'string' && !Number.isNaN(Date.parse(args.at))
      ? new Date(args.at)
      : new Date()
    const hour = Number(args?.hour)
    const sessionStart = Number(args?.sessionStart)
    const chapterIndex = Number(args?.chapterIndex)
    const chapterTitle = typeof args?.chapterTitle === 'string' ? args.chapterTitle.slice(0, 200) : ''
    const record: Record<string, unknown> = {
      ...existing,
      id: bookId,
      bookId,
      ...addReadingTime(existing, daily, at, {
        ...(Number.isInteger(hour) && hour >= 0 && hour <= 23 ? { hour } : {}),
        ...(Number.isFinite(sessionStart) && sessionStart > 0
          ? {
              session: {
                startMs: sessionStart,
                ...(Number.isFinite(chapterIndex) ? { chapterIndex } : {}),
                chapterTitle,
              },
            }
          : {}),
      }),
    }
    if (db.books.get(bookId)) delete record.deleted
    await db.readRecords.put(bookId, record)
    return { readMs: record.readMs, dailyMs: record.dailyMs, updatedAt: record.updatedAt }
  }

  /** 「我的」页的阅读统计；记录里已删除的书保留在排行里。 */
  async getReadingStats() {
    const db = this.requireDb()
    const records: unknown[] = []
    for (const [, value] of db.readRecords.entries()) records.push(value)
    const books: AggregatableBook[] = []
    for (const [, value] of db.books.entries()) books.push(value as AggregatableBook)
    const stats = aggregateReadingStats(records, books)
    const noteCounts = new Map<string, number>()
    for (const [, value] of db.notes.entries()) {
      const record = value as Record<string, unknown>
      const bookId = String(record.bookId ?? '')
      if (bookId) noteCounts.set(bookId, (noteCounts.get(bookId) ?? 0) + 1)
    }
    for (const book of stats.books) book.noteCount = noteCounts.get(book.bookId) ?? 0
    return stats
  }

  /** 清空阅读统计：只清时长，保留章节进度、书签与「最后阅读」。 */
  async clearReadingStats() {
    const db = this.requireDb()
    let cleared = 0
    const keys = Array.from(db.readRecords.keys()) as string[]
    for (const key of keys) {
      const record = { ...((db.readRecords.get(key) ?? {}) as Record<string, unknown>) }
      const hasProgress = ['chapterIndex', 'chapterUrl', 'chapterTitle', 'position', 'pdfPage', 'pdfZoom', 'pdfFitWidth']
        .some((field) => record[field] !== undefined && record[field] !== '')
      if (record.deleted === true && !hasProgress) {
        await db.readRecords.delete(key)
        cleared += 1
        continue
      }
      await db.readRecords.put(key, { ...record, readMs: 0, dailyMs: {}, archiveMs: {} })
      cleared += 1
    }
    return { cleared }
  }

  /** 跨书书签：书架「全部书签」用，带书名，按创建时间倒序。 */
  async listAllBookmarks() {
    const books = new Map<string, Record<string, unknown>>()
    for (const [id, value] of this.requireDb().books.entries()) books.set(id, value as Record<string, unknown>)
    const bookmarks: Array<Record<string, unknown>> = []
    for (const [, value] of this.requireDb().bookmarks.entries()) {
      const record = { ...(value as Record<string, unknown>) }
      record.bookName = String(books.get(String(record.bookId ?? ''))?.name ?? '未知书籍')
      bookmarks.push(record)
    }
    bookmarks.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    return { bookmarks }
  }

  async getAutoTask() {
    const record = this.requireDb().autoTasks.get('auto') as Record<string, unknown> | undefined
    const task = normalizeAutoTask(record)
    return { task, due: autoTaskDue(task), nextAt: task.lastAt ? Date.parse(task.lastAt) + task.intervalMinutes * 60_000 : 0 }
  }

  async saveAutoTask(args: Args) {
    const current = (await this.getAutoTask()).task
    const task = normalizeAutoTask({ ...current, ...(args?.task && typeof args.task === 'object' ? args.task : {}) })
    await this.requireDb().autoTasks.put('auto', { id: 'auto', ...task })
    return { task, due: autoTaskDue(task) }
  }

  /** 前台定时器到点调用：只跑一次，逐项失败可读。 */
  async runAutoTask() {
    const task = (await this.getAutoTask()).task
    const startedAt = new Date().toISOString()
    let ok = 0
    let failed = 0
    const errors: string[] = []
    if (task.target === 'sources') {
      const sources = ((await this.listRssSources()).rssSources ?? []).filter((item) => item.enabled !== false).slice(0, 10)
      for (const source of sources) {
        try {
          await this.getRssArticles({ id: source.id })
          ok += 1
        } catch (error) {
          failed += 1
          errors.push(`${String(source.sourceName ?? source.id)}：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    } else {
      const books = [...this.requireDb().books.entries()]
        .map(([, value]) => value as Record<string, unknown>)
        .filter((book) => book.origin && book.bookUrl && String(book.origin).startsWith('http'))
        .slice(0, 20)
      for (const book of books) {
        try {
          const info = await this.getBookInfo({ sourceUrl: book.origin, bookUrl: book.bookUrl })
          const tocUrl = String((info as any)?.info?.tocUrl || book.tocUrl || book.bookUrl)
          const toc = await this.getToc({ sourceUrl: book.origin, bookUrl: tocUrl })
          const chapters = Array.isArray(toc?.chapters) ? toc.chapters : []
          await this.updateBook({
            id: book.id,
            patch: {
              totalChapterNum: chapters.length,
              latestChapterTitle: chapters.length ? String(chapters[chapters.length - 1].title ?? '') : String(book.latestChapterTitle ?? ''),
              tocUrl,
            },
          })
          ok += 1
        } catch (error) {
          failed += 1
          errors.push(`${String(book.name ?? book.id)}：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    const message = failed
      ? `成功 ${ok} 项，失败 ${failed} 项：${errors.slice(0, 3).join('；')}`
      : `成功 ${ok} 项`
    await this.saveAutoTask({ task: { ...task, lastAt: startedAt, lastMessage: message } })
    return { ok, failed, skipped: 0, message, at: startedAt, errors }
  }

  /** 跨源封面的服务端代取(#218):按 URL 抓图返回 data: URL;失败返回空串,绝不抛错。 */
  async getCoverDataUrl(args?: Args) {
    const url = String(args?.url ?? '').trim()
    if (!/^https?:\/\//i.test(url)) return { dataUrl: '' }
    const now = Date.now()
    const cached = this.coverDataUrlCache.get(url)
    if (cached && now - cached.at < COVER_DATA_URL_TTL_MS) return { dataUrl: cached.dataUrl }
    const cover = await loadCoverImage(url)
    if (!cover) return { dataUrl: '' }
    const dataUrl = `data:${cover.mediaType};base64,${cover.data.toString('base64')}`
    if (this.coverDataUrlCache.size >= COVER_DATA_URL_CACHE_MAX) {
      const oldest = this.coverDataUrlCache.keys().next().value
      if (oldest !== undefined) this.coverDataUrlCache.delete(oldest)
    }
    this.coverDataUrlCache.set(url, { dataUrl, at: now })
    return { dataUrl }
  }

  async getAboutInfo() {
    let version = VERSION
    let builtAt = ''
    try {
      const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
      const pkg = JSON.parse(raw) as { version?: string }
      version = pkg.version ?? version
    } catch {
      // 打包环境读不到 package.json 时用内置版本号
    }
    builtAt = process.env.MO_READER_BUILD_TIME ?? ''
    return {
      version,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      builtAt,
      storage: '本地数据目录（随宿主用户）',
      note: 'Web 版不单独设置本地密码：书籍与缓存由宿主账户和系统锁保护；需要独立锁请使用宿主提供的锁屏/账户密码。',
    }
  }

  async logAppError(args: Args) {
    const message = stringArg(args, 'message').slice(0, 2000)
    if (!message) return { logged: false }
    const now = new Date().toISOString()
    const id = createHash('sha1').update(`${now}|${message}`).digest('hex').slice(0, 24)
    await this.requireDb().appLogs.put(id, { id, message, source: typeof args?.source === 'string' ? args.source.slice(0, 60) : 'reader', at: now })
    const rows = [...this.requireDb().appLogs.entries()].sort((a, b) => String((b[1] as any).at).localeCompare(String((a[1] as any).at)))
    for (const [oldId] of rows.slice(100)) await this.requireDb().appLogs.delete(oldId)
    return { logged: true }
  }

  async listAppErrors() {
    const errors = [...this.requireDb().appLogs.entries()]
      .map(([, value]) => value as Record<string, unknown>)
      .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
      .slice(0, 50)
    return { errors }
  }

  async clearAppErrors() {
    const rows = [...this.requireDb().appLogs.entries()]
    for (const [id] of rows) await this.requireDb().appLogs.delete(id)
    return { cleared: rows.length }
  }

  async listBookmarks(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const bookmarks: Array<Record<string, unknown>> = []
    for (const [, value] of this.requireDb().bookmarks.entries()) {
      const record = value as Record<string, unknown>
      if (record.bookId === bookId) bookmarks.push(record)
    }
    bookmarks.sort((a, b) => {
      const chapter = Number(a.chapterIndex ?? 0) - Number(b.chapterIndex ?? 0)
      if (chapter !== 0) return chapter
      const paragraphA = a.anchor ? Number((a.anchor as Record<string, unknown>).paragraphIndex ?? 0) : -1
      const paragraphB = b.anchor ? Number((b.anchor as Record<string, unknown>).paragraphIndex ?? 0) : -1
      if (paragraphA !== paragraphB) return paragraphA - paragraphB
      return Number(a.page ?? 0) - Number(b.page ?? 0)
    })
    return { bookmarks }
  }

  async saveBookmark(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const chapterIndex = Number(args?.chapterIndex ?? 0) || 0
    const page = Number(args?.page ?? 0) || 0
    const type = typeof args?.type === 'string' && args.type ? args.type : 'bookmark'
    // 段落锚点书签（#179）：同一章里不同段落页码可能相同，id 要把段序号算进去。
    const anchorArg = args?.anchor as Record<string, unknown> | undefined
    const anchor =
      anchorArg && typeof anchorArg === 'object' && Number.isFinite(Number(anchorArg.paragraphIndex))
        ? {
            chapterIndex: Math.max(0, Math.trunc(Number(anchorArg.chapterIndex) || 0)),
            paragraphIndex: Math.max(0, Math.trunc(Number(anchorArg.paragraphIndex) || 0)),
            charOffset: Math.max(0, Math.trunc(Number(anchorArg.charOffset) || 0)),
          }
        : null
    const id = createHash('sha1')
      .update(anchor ? `${bookId}|a${chapterIndex}|${anchor.paragraphIndex}|${type}` : `${bookId}|${chapterIndex}|${page}|${type}`)
      .digest('hex')
      .slice(0, 24)
    const existing = this.requireDb().bookmarks.get(id) as Record<string, unknown> | undefined
    const record = {
      id,
      bookId,
      type,
      chapterIndex,
      chapterTitle: typeof args?.chapterTitle === 'string' ? args.chapterTitle : '',
      chapterUrl: typeof args?.chapterUrl === 'string' ? args.chapterUrl : '',
      page,
      text: typeof args?.text === 'string' ? args.text : '',
      note: typeof args?.note === 'string' ? args.note : '',
      ...(anchor ? { anchor } : {}),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    }
    await this.requireDb().bookmarks.put(id, record)
    return { bookmark: record }
  }

  async deleteBookmark(args: Args) {
    const id = stringArg(args, 'id')
    const deleted = await this.requireDb().bookmarks.delete(id)
    return { deleted }
  }

  async listNotes(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const notes: Array<Record<string, unknown>> = []
    for (const [, value] of this.requireDb().notes.entries()) {
      const record = value as Record<string, unknown>
      // #t202c 读出规范化：旧记录无 ranges 时按顶层 anchor 字段合成单段 ranges（不改动库内记录）。
      if (record.bookId === bookId) notes.push(withNoteRanges(record))
    }
    notes.sort((a, b) => {
      const chapter = Number(a.chapterIndex ?? 0) - Number(b.chapterIndex ?? 0)
      if (chapter !== 0) return chapter
      const paragraphA = a.anchor ? Number((a.anchor as Record<string, unknown>).paragraphIndex ?? 0) : -1
      const paragraphB = b.anchor ? Number((b.anchor as Record<string, unknown>).paragraphIndex ?? 0) : -1
      if (paragraphA !== paragraphB) return paragraphA - paragraphB
      const startA = a.anchor ? Number((a.anchor as Record<string, unknown>).start ?? 0) : 0
      const startB = b.anchor ? Number((b.anchor as Record<string, unknown>).start ?? 0) : 0
      if (startA !== startB) return startA - startB
      return Number(a.page ?? 0) - Number(b.page ?? 0)
    })
    return { notes }
  }

  /** 跨书笔记库：带书名，按创建时间倒序；「我的」页和备份共用。 */
  async listAllNotes() {
    const books = new Map<string, Record<string, unknown>>()
    for (const [id, value] of this.requireDb().books.entries()) books.set(id, value as Record<string, unknown>)
    const notes: Array<Record<string, unknown>> = []
    for (const [, value] of this.requireDb().notes.entries()) {
      // #t202c 读出规范化：旧记录无 ranges 时按顶层 anchor 字段合成单段 ranges；
      // withNoteRanges 可能原样返回库内记录，写 bookName 前先复制，避免改到库。
      const record = { ...withNoteRanges(value as Record<string, unknown>) }
      record.bookName = String(books.get(String(record.bookId ?? ''))?.name ?? '未知书籍')
      notes.push(record)
    }
    notes.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    return { notes }
  }

  async saveNote(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const chapterIndex = Number(args?.chapterIndex ?? 0) || 0
    const page = Number(args?.page ?? 0) || 0
    const type = typeof args?.type === 'string' && args.type ? args.type : 'note'
    const quote = typeof args?.quote === 'string' ? args.quote : ''
    const content = typeof args?.content === 'string' ? args.content : ''
    // 范围批注（#212）：段落序号 + 段内字符区间；有锚点时按锚点去重，
    // 同一页不同段落、同一段不同区间都能各自留一条。
    // #t202c 多段批注：anchor.ranges 支持跨段（段号 + 段内字符区间，start 含 end 不含）。
    // 规范化：非负整数、end<=start 丢弃、相同区间去重保序、最多 64 段；有效 ranges 非空时
    // 取首段镜像到顶层字段（旧调用方继续读顶层）；ranges 缺失/全部无效时回退旧单段锚点
    // （顶层字段语义逐字不变，单段有效才生成 ranges 镜像）；都不成立则 anchor=null（旧语义）。
    const anchorArg = args?.anchor as Record<string, unknown> | undefined
    let anchor: {
      chapterIndex: number
      paragraphIndex: number
      start: number
      end: number
      ranges?: NoteRange[]
    } | null = null
    if (anchorArg && typeof anchorArg === 'object') {
      const chapter = Math.max(0, Math.trunc(Number(anchorArg.chapterIndex ?? chapterIndex) || 0))
      const ranges = normalizeNoteRanges(anchorArg.ranges)
      if (ranges.length > 0) {
        const first = ranges[0]
        anchor = {
          chapterIndex: chapter,
          paragraphIndex: first.paragraphIndex,
          start: first.start,
          end: first.end,
          ranges,
        }
      } else if (Number.isFinite(Number(anchorArg.paragraphIndex))) {
        // 旧单段回退：字段计算与旧实现逐字一致（保证旧调用去重结果不变）。
        const paragraphIndex = Math.max(0, Math.trunc(Number(anchorArg.paragraphIndex) || 0))
        const start = Math.max(0, Math.trunc(Number(anchorArg.start) || 0))
        const end = Math.max(0, Math.trunc(Number(anchorArg.end) || 0))
        const single: NoteRange | null = end > start ? { paragraphIndex, start, end } : null
        anchor = {
          chapterIndex: chapter,
          paragraphIndex,
          start,
          end,
          ...(single ? { ranges: [single] } : {}),
        }
      }
    }
    // 去重 id：单段（仅一个 range，或旧调用只带顶层单段）与旧公式逐字一致；
    // 多段（≥2 个 range）把全部区间拼进哈希——同一输入去重，任一段不同即不同记录。
    let idSource: string
    if (anchor && anchor.ranges && anchor.ranges.length >= 2) {
      idSource = `${bookId}|c${chapterIndex}|r${anchor.ranges
        .map((r) => `${r.paragraphIndex}:${r.start}-${r.end}`)
        .join(',')}|${type}`
    } else if (anchor) {
      idSource = `${bookId}|c${chapterIndex}|p${anchor.paragraphIndex}|${anchor.start}-${anchor.end}|${type}`
    } else {
      idSource = `${bookId}|${chapterIndex}|${page}|${type}|${quote}`
    }
    const id = createHash('sha1').update(idSource).digest('hex').slice(0, 24)
    const existing = this.requireDb().notes.get(id) as Record<string, unknown> | undefined
    const record = {
      id,
      bookId,
      type,
      chapterIndex,
      chapterTitle: typeof args?.chapterTitle === 'string' ? args.chapterTitle : '',
      chapterUrl: typeof args?.chapterUrl === 'string' ? args.chapterUrl : '',
      page,
      quote,
      content,
      ...(anchor ? { anchor } : {}),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    await this.requireDb().notes.put(id, record)
    return { note: record }
  }

  /** 改一条笔记的正文；划线的 quote 不动。 */
  async updateNote(args: Args) {
    const id = stringArg(args, 'id')
    const existing = this.requireDb().notes.get(id) as Record<string, unknown> | undefined
    if (!existing) throw new Error('笔记不存在')
    const content = typeof args?.content === 'string' ? args.content : String(existing.content ?? '')
    const record = { ...existing, content, updatedAt: new Date().toISOString() }
    await this.requireDb().notes.put(id, record)
    return { note: record }
  }

  async deleteNote(args: Args) {
    const id = stringArg(args, 'id')
    const deleted = await this.requireDb().notes.delete(id)
    return { deleted: deleted ? 1 : 0 }
  }

  async listRssSources() {
    const rssSources: Array<Record<string, unknown>> = []
    for (const [, value] of this.requireDb().subscriptions.entries()) {
      const record = { ...(value as Record<string, unknown>) }
      const articles = Array.isArray(record.articles) ? (record.articles as RssArticle[]) : []
      // 列表只带计数，正文缓存留在记录里，避免一次下发几 MB。
      record.unreadCount = articles.filter((article) => !article.read).length
      record.articleCount = articles.length
      delete record.articles
      rssSources.push(record)
    }
    rssSources.sort((a, b) => String(a.sourceName ?? '').localeCompare(String(b.sourceName ?? ''), 'zh'))
    return { rssSources }
  }

  async importRssSources(args: Args) {
    const list = parseRssSources(args?.sources ?? args?.payload ?? args)
    if (list.length === 0) throw new Error('没有可导入的订阅源')
    let added = 0
    let updated = 0
    const errors: Array<{ name: string; message: string }> = []
    for (const source of list) {
      try {
        const id = `src-${createHash('sha1').update(source.sourceUrl).digest('hex').slice(0, 24)}`
        const existing = this.requireDb().subscriptions.get(id) as Record<string, unknown> | undefined
        const record = {
          ...source,
          id,
          sourceGroup: source.sourceGroup ?? '',
          enabled: source.enabled !== false,
          articles: Array.isArray(existing?.articles) ? existing.articles : [],
          lastFetchedAt: existing?.lastFetchedAt ?? '',
          updatedAt: new Date().toISOString(),
          createdAt: existing?.createdAt ?? new Date().toISOString(),
        }
        await this.requireDb().subscriptions.put(id, record)
        if (existing) updated += 1
        else added += 1
      } catch (error) {
        errors.push({ name: source.sourceName, message: (error as Error).message })
      }
    }
    return { added, updated, errors }
  }

  async updateRssSource(args: Args) {
    const id = stringArg(args, 'id')
    const existing = this.requireDb().subscriptions.get(id) as Record<string, unknown> | undefined
    if (!existing) throw new Error('订阅源不存在')
    const patch: Record<string, unknown> = {}
    if (args?.sourceName !== undefined) {
      const name = String(args.sourceName).trim().slice(0, 80)
      if (!name) throw new Error('订阅名称不能为空')
      patch.sourceName = name
    }
    if (args?.sourceGroup !== undefined) patch.sourceGroup = normalizeRssGroup(args.sourceGroup)
    if (args?.sourceUrl !== undefined) {
      const url = String(args.sourceUrl).trim()
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        throw new Error('订阅地址不是有效网址')
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('订阅地址必须是 http(s)')
      if (url !== existing.sourceUrl) {
        // 地址换了，旧文章与旧正文不再可信，清空缓存等下次刷新。
        patch.articles = []
        patch.lastFetchedAt = ''
      }
      patch.sourceUrl = url
    }
    if (args?.enabled !== undefined) patch.enabled = args.enabled !== false
    const record = { ...existing, ...patch, updatedAt: new Date().toISOString() }
    await this.requireDb().subscriptions.put(id, record)
    return { source: record }
  }

  /** 批量改分组名；to 为空表示移回未分组。 */
  async renameRssGroup(args: Args) {
    const from = normalizeRssGroup(args?.from)
    const to = normalizeRssGroup(args?.to)
    if (!from) throw new Error('先选择要改名的分组')
    if (from === to) return { updated: 0 }
    let updated = 0
    for (const [id, value] of this.requireDb().subscriptions.entries()) {
      const record = value as Record<string, unknown>
      if (normalizeRssGroup(record.sourceGroup) !== from) continue
      await this.requireDb().subscriptions.put(id, {
        ...record,
        sourceGroup: to,
        updatedAt: new Date().toISOString(),
      })
      updated += 1
    }
    return { updated }
  }

  async deleteRssSource(args: Args) {
    const id = stringArg(args, 'id')
    const deleted = await this.requireDb().subscriptions.delete(id)
    return { deleted: deleted ? 1 : 0 }
  }

  async getRssArticles(args: Args) {
    const id = stringArg(args, 'id')
    const record = this.requireDb().subscriptions.get(id) as Record<string, unknown> | undefined
    if (!record) throw new Error('订阅源不存在')
    const cached = Array.isArray(record.articles) ? (record.articles as RssArticle[]) : []
    const headers = parseHeaders(typeof record.header === 'string' ? record.header : '')
    try {
      const result = await fetchText(String(record.sourceUrl), { headers })
      const parsed = parseFeed(result.text, result.url)
      const articles = mergeRssArticles(cached, parsed.articles, (article, index) =>
        rssArticleId(id, article.link, article.title, article.date, index),
      )
      const now = new Date().toISOString()
      const updated = {
        ...record,
        articles,
        feedTitle: parsed.title,
        lastFetchedAt: now,
        updatedAt: now,
      }
      await this.requireDb().subscriptions.put(id, updated)
      return {
        feed: { title: parsed.title, link: parsed.link, description: parsed.description, articles },
        source: updated,
        articles,
        unreadCount: articles.filter((article) => !article.read).length,
        favoriteCount: articles.filter((article) => article.favorite).length,
        hasContentRule: rssContentRule(record) !== '',
      }
    } catch (error) {
      if (cached.length === 0) throw error
      // 刷新失败时保留上次抓到的文章，离线也能继续读。
      return {
        feed: {
          title: String(record.feedTitle ?? record.sourceName ?? ''),
          link: String(record.sourceUrl ?? ''),
          description: '',
          articles: cached,
        },
        source: record,
        articles: cached,
        unreadCount: cached.filter((article) => !article.read).length,
        favoriteCount: cached.filter((article) => article.favorite).length,
        hasContentRule: rssContentRule(record) !== '',
        error: (error as Error).message,
      }
    }
  }

  async markRssArticle(args: Args) {
    const id = stringArg(args, 'id')
    const articleId = stringArg(args, 'articleId')
    const record = this.requireDb().subscriptions.get(id) as Record<string, unknown> | undefined
    if (!record) throw new Error('订阅源不存在')
    const articles = Array.isArray(record.articles) ? (record.articles as RssArticle[]) : []
    const article = articles.find((item) => item.id === articleId)
    if (!article) throw new Error('文章不存在，先刷新订阅')
    if (args?.read !== undefined) article.read = args.read === true
    if (args?.favorite !== undefined) article.favorite = args.favorite === true
    await this.requireDb().subscriptions.put(id, {
      ...record,
      articles,
      updatedAt: new Date().toISOString(),
    })
    return { article }
  }

  async markAllRssRead(args: Args) {
    const id = stringArg(args, 'id')
    const record = this.requireDb().subscriptions.get(id) as Record<string, unknown> | undefined
    if (!record) throw new Error('订阅源不存在')
    const articles = Array.isArray(record.articles) ? (record.articles as RssArticle[]) : []
    for (const article of articles) article.read = true
    await this.requireDb().subscriptions.put(id, {
      ...record,
      articles,
      updatedAt: new Date().toISOString(),
    })
    return { updated: articles.length }
  }

  /** 摘要型 RSS：首次打开时按源里的正文规则抓一次，之后读缓存。 */
  async getRssArticleContent(args: Args) {
    const id = stringArg(args, 'id')
    const articleId = stringArg(args, 'articleId')
    const record = this.requireDb().subscriptions.get(id) as Record<string, unknown> | undefined
    if (!record) throw new Error('订阅源不存在')
    const articles = Array.isArray(record.articles) ? (record.articles as RssArticle[]) : []
    const article = articles.find((item) => item.id === articleId)
    if (!article) throw new Error('文章不存在，先刷新订阅')
    if (article.content) return { content: article.content, cached: true, article }
    if (!article.link) throw new Error('这篇文章没有原文地址，只能看摘要')
    const rule = rssContentRule(record)
    if (!rule) throw new Error('这个订阅源没有正文规则，先看摘要或原文')
    const headers = parseHeaders(typeof record.header === 'string' ? record.header : '')
    const result = await fetchText(article.link, { headers, timeoutMs: 20_000 })
    const source = {
      ...record,
      bookSourceUrl: String(record.sourceUrl ?? ''),
      ruleContent: { content: rule },
    } as unknown as BookSource
    const text = analyzeContent(result.text, source, article.link).trim()
    if (!text) throw new Error('正文规则没有取到内容，先看摘要或原文')
    article.content = text.slice(0, RSS_CONTENT_MAX)
    article.contentFetchedAt = new Date().toISOString()
    await this.requireDb().subscriptions.put(id, {
      ...record,
      articles,
      updatedAt: new Date().toISOString(),
    })
    return { content: article.content, cached: false, article }
  }

  /** 读取设置：不带 bookId 读全局；带 bookId 返回全局与本书覆盖合并后的结果。 */
  async convertChinese(args?: { text?: unknown; mode?: unknown }) {
    return { text: convertChineseText(args?.text, args?.mode) }
  }

  async getPinyinMap(args?: { chars?: unknown }) {
    return { entries: pinyinEntries(args?.chars) }
  }

  async getSettings(args?: Args) {
    const db = this.requireDb()
    const global = normalizeReaderSettings(db.settings.get())
    const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : ''
    // WebDAV 凭据只在服务端流转，任何下发给页面的设置都整组剔除。
    if (!bookId) return { settings: withoutWebdavSettings(global) }
    const bookOverrides = normalizeBookOverrides(db.readConfigs?.get(bookId), {
      knownThemeIds: global.customThemes.map((theme) => theme.id),
    })
    return {
      settings: withoutWebdavSettings(mergeReaderSettings(global, bookOverrides)),
      bookOverridden: Object.keys(bookOverrides).length > 0,
      bookOverrides,
    }
  }

  /**
   * 保存设置：不带 bookId 写全局；带 bookId 只把本次改动写进本书覆盖层。
   * 未知字段原样保留；坏值不覆盖旧值；本书保存不会清空其他覆盖。
   */
  async saveSettings(args: Args) {
    const patch = args?.settings
    if (!patch || typeof patch !== 'object') throw new Error('缺少参数 settings')
    const db = this.requireDb()
    const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : ''
    const current = normalizeReaderSettings(db.settings.get())
    const patchRecord = patch as Record<string, unknown>
    // WebDAV 凭据只走 saveWebdavConfig；设置补丁里出现该组字段一律忽略。
    for (const key of WEBDAV_SETTING_KEYS) delete patchRecord[key]
    const changedFont = typeof patchRecord.fontId === 'string' && patchRecord.fontId !== current.fontId
    if (changedFont && patchRecord.fontId) {
      const fonts = await listCustomFonts()
      if (!fonts.some((font) => font.id === patchRecord.fontId)) throw new Error('字体不存在')
    }
    // HTTP 朗读规则是用户手填的模板：保存时严格校验，坏规则要报错，不能静默丢掉。
    if (!bookId && patchRecord.ttsHttpRules !== undefined) {
      normalizeTtsHttpRules(patchRecord.ttsHttpRules, { strict: true })
    }
    if (!bookId && patchRecord.txtTocRules !== undefined) {
      normalizeTxtTocRules(patchRecord.txtTocRules, { strict: true })
    }
    // 自定义主题只存在全局层；本书保存时忽略请求里的列表，避免把全局主题表写进覆盖。
    const customThemes = !bookId && patchRecord.customThemes !== undefined
      ? normalizeCustomThemes(patchRecord.customThemes)
      : current.customThemes
    const requestedTheme = patchRecord.theme
    if (requestedTheme !== undefined) {
      if (typeof requestedTheme !== 'string' || !requestedTheme) throw new Error('主题无效')
      if (!isKnownTheme(requestedTheme, customThemes)) throw new Error('主题不存在')
    }
    const knownThemeIds = customThemes.map((theme) => theme.id)
    const normalizedPatch = normalizeReaderSettingsPatch(patchRecord, { knownThemeIds })

    if (!bookId) {
      const next = normalizeReaderSettings({
        ...current,
        ...normalizedPatch,
        customThemes,
        ...(requestedTheme === undefined ? {} : { theme: requestedTheme }),
      })
      await db.settings.set(next)
      return { settings: withoutWebdavSettings(next) }
    }

    const overrides: Record<string, unknown> = { ...normalizeBookOverrides(db.readConfigs?.get(bookId), { knownThemeIds }) }
    for (const field of BOOK_OVERRIDE_FIELDS) {
      if (!(field in normalizedPatch)) continue
      overrides[field] = (normalizedPatch as Record<string, unknown>)[field]
    }
    if (Object.keys(overrides).length === 0) {
      return { settings: withoutWebdavSettings(mergeReaderSettings(current, overrides)), bookOverridden: false, bookOverrides: {} }
    }
    const now = new Date().toISOString()
    const existing = db.readConfigs?.get(bookId) as Record<string, unknown> | undefined
    await db.readConfigs.put(bookId, {
      ...overrides,
      id: bookId,
      bookId,
      createdAt: typeof existing?.createdAt === 'string' ? existing.createdAt : now,
      updatedAt: now,
    })
    return {
      settings: withoutWebdavSettings(mergeReaderSettings(current, overrides)),
      bookOverridden: true,
      bookOverrides: overrides,
    }
  }

  /**
   * HTTP TTS 代理（#164）：规则存在服务端，页面只传 ruleId，避免跨域和密钥外泄。
   * 第三方接口单次能收的字数有限，长段落按标点分片后把音频按顺序拼起来。
   */
  async ttsSynthesize(args: Args) {
    const ruleId = stringArg(args, 'ruleId')
    const text = stringArg(args, 'text')
    if (text.length > TTS_TEXT_MAX) throw new Error(`朗读文本过长（最多 ${TTS_TEXT_MAX} 字）`)
    const rate = normalizeTtsRate(args?.rate)
    const db = this.requireDb()
    const settings = normalizeReaderSettings(db.settings.get())
    const rule = settings.ttsHttpRules.find((item) => item.id === ruleId)
    if (!rule) throw new Error('HTTP 朗读规则不存在，先到设置里添加')
    const problem = ttsRuleProblem(rule)
    if (problem) throw new Error(problem)
    if (rule.responseType === 'json' && text.length > TTS_CHUNK_CHARS) {
      throw new Error(`这条规则返回音频地址，单段文字请控制在 ${TTS_CHUNK_CHARS} 字内`)
    }
    const chunks = rule.responseType === 'audio' ? splitTtsText(text, TTS_CHUNK_CHARS) : [text]
    const decodedChunks: TtsDecodedResponse[] = new Array(chunks.length)
    // 分片串行会让长段落等太久；限 3 路并发，既提速又不至于触发第三方限流。
    let next = 0
    const worker = async () => {
      while (next < chunks.length) {
        const index = next
        next += 1
        try {
          const plan = buildTtsRequest(rule, { text: chunks[index], rate })
          await assertPublicHttpUrl(plan.url)
          const response = await fetchBinary(plan.url, {
            method: plan.method,
            body: plan.body,
            headers: plan.headers,
            accept: 'audio/*,*/*;q=0.5',
            timeoutMs: TTS_FETCH_TIMEOUT_MS,
            maxBytes: TTS_AUDIO_MAX_BYTES,
          })
          if (response.status >= 400) {
            throw new TtsRuleError(`语音接口返回 HTTP ${response.status}`)
          }
          decodedChunks[index] = decodeTtsResponse(rule, {
            contentType: response.contentType,
            data: response.data,
            text: response.data.toString('utf8'),
          })
        } catch (error) {
          throw new Error(ttsRequestError(error))
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, worker))
    const first = decodedChunks[0]
    if (!first) throw new Error('语音接口没有返回音频')
    if (first.kind === 'url') return { kind: 'url' as const, url: first.url }
    const audio: Buffer[] = []
    for (const decoded of decodedChunks) {
      if (!decoded || decoded.kind !== 'audio') throw new Error('语音接口返回的结果不一致')
      audio.push(decoded.data)
    }
    const merged = Buffer.concat(audio)
    if (merged.length > TTS_AUDIO_TOTAL_MAX_BYTES) {
      throw new Error(`合成的音频过大（超过 ${Math.round(TTS_AUDIO_TOTAL_MAX_BYTES / 1024 / 1024)}MB），请缩短段落`)
    }
    return { kind: 'audio' as const, mime: rule.mime, base64: merged.toString('base64') }
  }

  /** 恢复全局：清掉本书覆盖层，之后立即继承全局设置。 */
  async resetBookSettings(args: Args) {
    const bookId = stringArg(args, 'bookId')
    const db = this.requireDb()
    await db.readConfigs.delete(bookId)
    return { settings: withoutWebdavSettings(normalizeReaderSettings(db.settings.get())), bookOverridden: false, bookOverrides: {} }
  }

  /** 恢复本节默认：全局层回到默认值，本书层删掉该分区的覆盖并继承全局。 */
  async resetSettingsGroup(args: Args) {
    const group = stringArg(args, 'group') as SettingsGroupKey
    const definition = settingsGroup(group)
    if (!definition) throw new Error('未知设置分组')
    const db = this.requireDb()
    const global = normalizeReaderSettings(db.settings.get())
    const bookId = typeof args?.bookId === 'string' ? args.bookId.trim() : ''
    if (!bookId) {
      const next = normalizeReaderSettings({ ...global, ...defaultGroupSettings(definition.key) })
      await db.settings.set(next)
      return { settings: withoutWebdavSettings(next) }
    }
    const overrides = {
      ...normalizeBookOverrides(db.readConfigs?.get(bookId), {
        knownThemeIds: global.customThemes.map((theme) => theme.id),
      }),
    } as Record<string, unknown>
    for (const field of definition.fields) delete overrides[field]
    const now = new Date().toISOString()
    const existing = db.readConfigs?.get(bookId) as Record<string, unknown> | undefined
    if (Object.keys(overrides).length === 0) {
      await db.readConfigs.delete(bookId)
    } else {
      await db.readConfigs.put(bookId, {
        ...overrides,
        id: bookId,
        bookId,
        createdAt: typeof existing?.createdAt === 'string' ? existing.createdAt : now,
        updatedAt: now,
      })
    }
    return {
      settings: withoutWebdavSettings(mergeReaderSettings(global, overrides)),
      bookOverridden: Object.keys(overrides).length > 0,
      bookOverrides: overrides,
    }
  }

  async listFonts() {
    return { fonts: await listCustomFonts() }
  }

  async uploadFont(args: Args) {
    const fileName = stringArg(args, 'fileName')
    const data = stringArg(args, 'dataBase64')
    if (data.length > 28 * 1024 * 1024) throw new Error('字体文件不能超过 20MB')
    const buffer = Buffer.from(data, 'base64')
    if (buffer.length === 0) throw new Error('字体文件为空')
    const result = await saveCustomFont(fileName, buffer)
    return result
  }

  async getFont(args: Args) {
    const id = stringArg(args, 'id')
    const { font, data, mime } = await readCustomFont(id)
    return { font, mime, dataBase64: data.toString('base64') }
  }

  async deleteFont(args: Args) {
    const id = stringArg(args, 'id')
    const result = await removeCustomFont(id)
    const current = this.requireDb().settings.get()
    if (result.deleted && current.fontId === id) {
      await this.requireDb().settings.set({ ...current, fontId: '' })
    }
    return result
  }

  private backupManager(): BackupCoordinator {
    if (!this.backupCoordinator) {
      this.backupCoordinator = new BackupCoordinator(this.backupHost())
    }
    return this.backupCoordinator
  }

  private backupHost(): BackupHost {
    return {
      db: () => this.requireDb(),
      loadCover: (book) => this.fetchExportCover(book),
    }
  }

  private backupImportManager(): BackupImportCoordinator {
    if (!this.backupImportCoordinator) {
      this.backupImportCoordinator = new BackupImportCoordinator(this.backupImportHost())
    }
    return this.backupImportCoordinator
  }

  private backupImportHost(): BackupImportHost {
    return { db: () => this.requireDb() }
  }

  private webdavTransferManager(): WebdavTransferCoordinator {
    if (!this.webdavTransferCoordinator) {
      this.webdavTransferCoordinator = new WebdavTransferCoordinator(this.webdavTransferHost())
    }
    return this.webdavTransferCoordinator
  }

  private webdavTransferHost(): WebdavTransferHost {
    return {
      db: () => this.requireDb(),
      config: () => normalizeWebdavConfig(this.requireDb().settings.get()),
      client: (config) => this.webdavClient(config),
      timeoutMs: () => this.webdavTimeoutMs,
      backupArtifact: async (jobId) => {
        const job = jobId ? await this.backupManager().get(jobId) : await this.backupManager().get()
        if (!job) throw new Error('还没有备份，请先做一次备份')
        if (job.status !== 'done') throw new Error('备份还没有完成，请稍后再上传')
        if (!(await backupArtifactAvailable(job.filePath))) throw new Error('备份文件已过期，请重新备份')
        const absolute = join(exportRoot(), job.filePath)
        const info = await stat(absolute)
        return { id: job.id, fileName: job.fileName, filePath: absolute, size: info.size }
      },
      importFromFile: (input) => this.backupImportManager().startFromFile(input),
    }
  }

  private exportManager(): ExportCoordinator {
    if (!this.exportsCoordinator) {
      this.exportsCoordinator = new ExportCoordinator(this.exportHost())
    }
    return this.exportsCoordinator
  }

  private exportHost(): ExportHost {
    return {
      db: () => this.requireDb(),
      loadToc: async (book) => {
        const toc = await (this as any).getToc({
          tocUrl: String(book.tocUrl || book.bookUrl || ''),
          sourceUrl: String(book.origin || ''),
        })
        return (toc?.chapters ?? []) as Array<{ title?: string; url?: string; isVolume?: boolean }>
      },
      readChapter: async (book, chapterIndex, chapter) => {
        const sourceUrl = String(book.origin || '')
        const chapterUrl = String(chapter.url || '')
        // 缓存优先：已下载过的章节直接拼进导出文件，不再走网络。
        const cached = await readCachedChapter(sourceUrl, chapterUrl)
        if (cached) return cached
        const content = await (this as any).getContent({
          sourceUrl,
          chapterUrl,
          bookId: String(book.id || ''),
          chapterIndex,
          chapterTitle: chapter.title ?? '',
        })
        if (content?.kind && content.kind !== 'text') throw new Error('章节不是文本')
        const text = String(content?.content ?? '')
        if (!text.trim()) throw new Error('章节正文为空')
        // 导出抓到的正文顺手回写章节缓存与下载索引：导出完成后阅读直接命中，不必再抓一遍。
        try {
          await writeCachedChapter(sourceUrl, chapterUrl, text)
          const bookId = String(book.id || '')
          if (bookId) {
            await this.registerKnownDownload(
              { bookId, chapterIndex, chapterTitle: chapter.title ?? '' },
              sourceUrl,
              chapterUrl,
              Buffer.byteLength(text, 'utf8'),
            )
          }
        } catch {
          // 缓存与索引只是顺带的加速项，写不进去不影响导出本身。
        }
        return text
      },
      loadCover: (book) => this.fetchExportCover(book),
      loadFont: async (fontId) => {
        const { font, data } = await readCustomFont(fontId)
        return { data, format: font.format }
      },
    }
  }

  /** 导出封面：任何失败都只当没有封面，绝不阻断整本导出。 */
  private async fetchExportCover(book: Record<string, unknown>) {
    return loadCoverImage(String(book.coverUrl ?? ''))
  }

  /** 作业分派：活动作业先问协调器，再读 jobs 表里的 kind。 */
  private jobKindOf(
    id: string,
  ): 'export' | 'media' | 'download' | 'backup' | 'backupImport' | 'webdav' {
    if (this.backupCoordinator?.peek(id)) return 'backup'
    if (this.backupImportCoordinator?.peek(id)) return 'backupImport'
    if (this.webdavTransferCoordinator?.peek(id)) return 'webdav'
    if (this.exportsCoordinator?.peek(id)) return 'export'
    if (this.mediaDownloadsCoordinator?.peek(id)) return 'media'
    const record = this.db?.jobs?.get?.(id) as Record<string, unknown> | undefined
    if (record?.kind === BACKUP_KIND) return 'backup'
    if (record?.kind === BACKUP_IMPORT_KIND) return 'backupImport'
    if (record?.kind === WEBDAV_TRANSFER_KIND) return 'webdav'
    if (record?.kind === EXPORT_KIND) return 'export'
    if (record?.kind === MEDIA_DOWNLOAD_KIND) return 'media'
    return 'download'
  }

  /** 受保护路由的产物定位：只认 jobs 表里 kind=export 且 status=done 的那条记录。 */
  private async locateExportArtifact(jobId: string): Promise<ArtifactDescriptor | null> {
    const jobs = this.db?.jobs
    if (!jobs || typeof jobs.get !== 'function') return null
    const record = jobs.get(jobId) as Record<string, unknown> | undefined
    if (!record || record.kind !== EXPORT_KIND) return null
    if (record.status !== 'done') return null
    const filePath = String(record.filePath ?? '')
    if (!filePath) return null
    const format = String(record.format ?? 'txt')
    return {
      filePath,
      fileName: String(record.fileName || `导出.${format}`),
      contentType: contentTypeOf(format),
    }
  }

  /** PDF 原文件地址：宿主还没监听时返回相对路径，浏览器里同样能取到。 */
  private localPdfUrl(bookId: string): string {
    return `${this.webOrigin()}${LOCAL_PDF_ROUTE_PATH}/${bookId}`
  }

  /** 宿主监听地址；宿主还没监听时返回空串，调用方拼相对地址照样可用。 */
  private webOrigin(): string {
    try {
      const value = (this.ctx as any)?.webServer?.getOrigin?.()
      if (typeof value === 'string') return value.replace(/\/+$/, '')
    } catch {
      // 拿不到 origin 不影响取文件：相对地址在页面里同样可用。
    }
    return ''
  }

  private exportDownloadUrl(jobId: string): string {
    return `${this.webOrigin()}${EXPORT_ROUTE_PATH}/${encodeURIComponent(jobId)}`
  }

  private exportFailedUrl(jobId: string): string {
    return `${this.webOrigin()}${EXPORT_FAILED_ROUTE_PATH}/${encodeURIComponent(jobId)}`
  }

  /** 失败清单的产物定位：与下载地址共用同一套校验，取不到就按 404 处理。 */
  private async locateExportFailedList(jobId: string): Promise<ArtifactDescriptor | null> {
    try {
      const { fileName } = await this.getExportFailedDownload({ jobId })
      const record = this.db?.jobs?.get?.(jobId) as Record<string, unknown> | undefined
      const filePath = String(record?.failedListFile ?? '')
      return { filePath, fileName, contentType: 'text/plain; charset=utf-8' }
    } catch {
      return null
    }
  }

  /** 宿主存在 webServer 时才注册下载路由，并随服务销毁释放。 */
  private registerExportRoute(): void {
    const ctx = this.ctx as any
    if (typeof ctx?.inject !== 'function') return
    ctx.inject(['webServer'], (webCtx: any) => {
      const webServer = webCtx?.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof webCtx.effect !== 'function') return
      webCtx.effect(
        () => {
          // 导出产物与失败清单是两条路由，一起注册、一起释放。
          const disposers: Array<() => void> = []
          const register = (factory: () => () => void): void => {
            try {
              disposers.push(factory())
            } catch {
              // 同一宿主里已经注册过同路径路由时不重复注册，也不让启动失败。
            }
          }
          register(() =>
            registerArtifactRoute(webServer, {
              path: EXPORT_ROUTE_PATH,
              auth: 'required',
              root: () => exportRoot(),
              locate: (jobId: string) => this.locateExportArtifact(jobId),
            }),
          )
          register(() =>
            registerProtectedFileRoute(webServer, {
              path: EXPORT_FAILED_ROUTE_PATH,
              auth: 'required',
              root: () => exportRoot(),
              locate: (jobId: string) => this.locateExportFailedList(jobId),
            }),
          )
          return () => {
            for (const dispose of disposers) {
              try {
                dispose()
              } catch {
                // 释放失败不影响其它路由。
              }
            }
          }
        },
        'reader: export download route',
      )
    })
  }

  /**
   * 一次性下载路由：auth 匿名，但 URL 里带 64 位随机 token，只有 token 有效时才定位到文件。
   * 过期/已用返回 410 与可读文案，token 不存在返回 404。
   */
  private async locateBackupTicket(token: string): Promise<ArtifactLookupResult> {
    const manager = this.backupCoordinator
    if (!manager) return null
    const result = manager.tickets.consume(token)
    if ('error' in result) return { status: result.error.status, message: result.error.message }
    if (!(await backupArtifactAvailable(result.descriptor.filePath))) {
      return { status: 404, message: '备份文件不存在，请重新导出' }
    }
    return result.descriptor
  }

  /** 备份下载路由：按 token 取产物，与登录态无关，因此不能复用 /reader/exports 的作业 id 直链。 */
  private registerBackupRoute(): void {
    const ctx = this.ctx as any
    if (typeof ctx?.inject !== 'function') return
    ctx.inject(['webServer'], (webCtx: any) => {
      const webServer = webCtx?.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof webCtx.effect !== 'function') return
      webCtx.effect(
        () => {
          const disposers: Array<() => void> = []
          try {
            disposers.push(
              registerArtifactRoute(webServer, {
                path: BACKUP_ROUTE_PATH,
                auth: 'anonymous',
                root: () => exportRoot(),
                idPattern: /^[0-9a-f]{64}$/,
                requirePeer: false,
                allow: () => true,
                locate: (token: string) => this.locateBackupTicket(token),
              }),
            )
          } catch {
            // 同路径已注册时不重复注册，也不让启动失败。
          }
          return () => {
            for (const dispose of disposers) {
              try {
                dispose()
              } catch {
                // 释放失败不影响其它路由。
              }
            }
          }
        },
        'reader: backup download route',
      )
    })
  }

  /** PDF 原文件路由：书 id 只做白名单校验，磁盘路径由服务端自己拼。 */
  private registerLocalPdfRoute(): void {
    const ctx = this.ctx as any
    if (typeof ctx?.inject !== 'function') return
    ctx.inject(['webServer'], (webCtx: any) => {
      const webServer = webCtx?.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof webCtx.effect !== 'function') return
      webCtx.effect(
        () => {
          try {
            return registerProtectedFileRoute(webServer, {
              path: LOCAL_PDF_ROUTE_PATH,
              auth: 'required',
              idPattern: /^[0-9a-f]{24}$/,
              root: () => localRoot(),
              locate: async (bookId: string): Promise<FileArtifactDescriptor | null> => {
                const book = this.db?.books?.get?.(bookId) as Record<string, unknown> | undefined
                if (!book || book.origin !== 'local') return null
                const record = await readLocalBook(bookId)
                if (!record) return null
                const name = typeof book.name === 'string' ? book.name.trim() : ''
                return {
                  filePath: `${bookId}/${LOCAL_PDF_ORIGINAL}`,
                  fileName: `${name || '本地 PDF'}.pdf`,
                  contentType: 'application/pdf',
                }
              },
            })
          } catch {
            // 同一宿主里已经注册过同路径路由时不重复注册，也不让启动失败。
            return () => {}
          }
        },
        'reader: local pdf route',
      )
    })
  }

  /** pdfjs 资源路由：原版阅读缺字形时由它提供 cmaps / standard_fonts，资源随依赖安装。 */
  private registerPdfjsAssetRoute(): void {
    const ctx = this.ctx as any
    if (typeof ctx?.inject !== 'function') return
    ctx.inject(['webServer'], (webCtx: any) => {
      const webServer = webCtx?.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof webCtx.effect !== 'function') return
      webCtx.effect(
        () => {
          try {
            return registerPdfjsAssetRoute(webServer)
          } catch {
            // 重复注册或宿主缺 pdfjs-dist 依赖时跳过资源路由，原版阅读退回缺字形而不让启动失败。
            return () => {}
          }
        },
        'reader: pdfjs asset route',
      )
    })
  }

  /** 媒体代理登记表按需创建：测试里可以直接换成自定义 TTL 的实例。 */
  private mediaRegistryInstance(): MediaRegistry {
    if (!this.mediaRegistry) this.mediaRegistry = new MediaRegistry()
    return this.mediaRegistry
  }

  /** 宿主对外地址；还没监听时返回空串，代理地址退化成相对路径。 */
  private mediaOrigin(): string {
    try {
      const value = (this.ctx as any)?.webServer?.getOrigin?.()
      if (typeof value === 'string') return value.replace(/\/+$/, '')
    } catch {
      // 拿不到 origin 不影响播放：相对地址在页面里同样可用。
    }
    return ''
  }

  /**
   * 登记一条媒体地址并返回代理 URL；私网 / 非法地址登记失败时返回空串，
   * 由调用方回退原始地址——代理挂了也不该让整章阅读失败。
   */
  private async proxyMediaUrl(
    rawUrl: string,
    options: {
      headers?: Record<string, string>
      kind?: MediaKind
      referer?: string
      ext?: string
      dedupeKey?: string
    } = {},
  ): Promise<string> {
    if (!/^https?:\/\//i.test(rawUrl)) return ''
    const kind = options.kind ?? 'other'
    const headers: Record<string, string> = { ...(options.headers ?? {}) }
    const referer = options.referer || headers.Referer || headers.referer || ''
    if (referer) headers.Referer = referer
    try {
      // 登记前先过 SSRF 守卫：代理抓取时还会逐跳再查一次。
      await assertPublicHttpUrl(rawUrl)
    } catch {
      return ''
    }
    const ext = options.ext ?? extFromUrl(rawUrl, defaultExtForKind(kind))
    const token = this.mediaRegistryInstance().register(rawUrl, {
      headers,
      kind,
      ext,
      dedupeKey: options.dedupeKey,
    })
    return mediaUrlOf(this.mediaOrigin(), token, safeMediaName(rawUrl), ext)
  }

  /** 代理抓取已登记的媒体地址；测试替换 mediaStreamOpener 即可不联网。 */
  async openMediaEntry(
    entry: MediaEntry,
    options: { method: 'GET' | 'HEAD'; range?: string },
  ): Promise<MediaStreamResult> {
    const opener = this.mediaStreamOpener ?? openMediaStream
    return opener(entry.url, { method: options.method, headers: entry.headers, range: options.range })
  }

  /** 媒体代理路由：默认要求登录态，只认登记过的 token。 */
  private registerMediaRoute(): void {
    const ctx = this.ctx as any
    if (typeof ctx?.inject !== 'function') return
    ctx.inject(['webServer'], (webCtx: any) => {
      const webServer = webCtx?.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof webCtx.effect !== 'function') return
      webCtx.effect(
        () => {
          try {
            return registerMediaRoute(webServer, {
              path: MEDIA_ROUTE_PATH,
              auth: 'required',
              registry: () => this.mediaRegistryInstance(),
              origin: () => this.mediaOrigin(),
              openStream: (entry, request) => this.openMediaEntry(entry, request),
            })
          } catch {
            // 同一宿主里已经注册过同路径路由时不重复注册，也不让启动失败。
            return () => {}
          }
        },
        'reader: media proxy route',
      )
    })
  }

  /**
   * 本地媒体文件地址：id 是索引里的不可猜测摘要，路径由服务端反查。
   * HLS 的本地 playlist 追加 /index.m3u8，播放器只看扩展名就能走 HLS 分支；
   * 分片由 playlist 里的相对名解析成 <id>/<分片名>，不写死 origin。
   */
  private localMediaUrl(fileId: string, name = ''): string {
    const base = `${this.mediaOrigin()}${LOCAL_MEDIA_ROUTE_PATH}/${fileId}`
    return name && /\.m3u8$/i.test(name) ? `${base}/${name}` : base
  }

  /**
   * 受保护路由的产物定位：只认索引里登记过的文件，磁盘路径不从 URL 取。
   * HLS 的播放地址是 <playlistFileId>/<name>：id 定位条目，name 必须是该条目
   * 索引里登记过的文件名（分片或 playlist 本身），否则 404。
   */
  private locateLocalMediaFile(fileId: string, name?: string): FileArtifactDescriptor | null {
    const table = this.mediaEntriesTable()
    if (!table) return null
    for (const [, value] of table.entries()) {
      const entry = value as Record<string, unknown>
      const files = Array.isArray(entry.files) ? (entry.files as Array<Record<string, unknown>>) : []
      const anchor = files.find((item) => String(item.id ?? '') === fileId)
      if (!anchor) continue
      const target = name === undefined ? anchor : files.find((item) => String(item.name ?? '') === name)
      if (!target) return null
      const targetName = String(target.name ?? name ?? 'media')
      const dot = targetName.lastIndexOf('.')
      const ext = dot >= 0 ? targetName.slice(dot + 1) : ''
      const title = String(entry.chapterTitle ?? '').replace(/[\\/:*?"<>|]/g, '_').trim() || '媒体'
      const fileName = ext ? `${title.slice(0, 80)}.${ext}` : title.slice(0, 80)
      return {
        filePath: String(target.path ?? ''),
        fileName,
        contentType: String(target.mime ?? '') || contentTypeForExt(ext),
        disposition: 'inline',
      }
    }
    return null
  }

  /** 本地媒体文件路由：URL 只带文件摘要，Range / HEAD 与 PDF 原文件路由一致。 */
  private registerLocalMediaRoute(): void {
    const ctx = this.ctx as any
    if (typeof ctx?.inject !== 'function') return
    ctx.inject(['webServer'], (webCtx: any) => {
      const webServer = webCtx?.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      if (typeof webCtx.effect !== 'function') return
      webCtx.effect(
        () => {
          try {
            return registerProtectedFileRoute(webServer, {
              path: LOCAL_MEDIA_ROUTE_PATH,
              auth: 'required',
              allowName: true,
              idPattern: /^[0-9a-f]{24}$/,
              root: () => mediaRoot(),
              locate: (fileId: string, name?: string) => this.locateLocalMediaFile(fileId, name),
            })
          } catch {
            // 同一宿主里已经注册过同路径路由时不重复注册，也不让启动失败。
            return () => {}
          }
        },
        'reader: local media route',
      )
    })
  }

  private downloadManager(): DownloadCoordinator {
    if (!this.downloadsCoordinator) {
      this.downloadsCoordinator = new DownloadCoordinator(this.downloadHost())
    }
    return this.downloadsCoordinator
  }

  private downloadHost(): DownloadHost {
    return {
      db: () => this.requireDb(),
      getContent: (args) => (this as any).getContent(args),
      loadToc: async (book) => {
        const toc = await (this as any).getToc({
          tocUrl: String(book.tocUrl || book.bookUrl || ''),
          sourceUrl: String(book.origin || ''),
        })
        return (toc?.chapters ?? []) as Array<{ title: string; url: string; isVolume: boolean }>
      },
      currentChapterIndex: (bookId, book) => {
        const record = this.requireDb().readRecords?.get(bookId)
        const index = Number(record?.chapterIndex ?? book.durChapterIndex ?? 0)
        return Number.isFinite(index) ? index : 0
      },
      retryBaseMs: () => this.downloadRetryBaseMs,
      recordChapterDownload: (entry) => this.putDownloadEntry(entry),
    }
  }

  private mediaManager(): MediaDownloadCoordinator {
    if (!this.mediaDownloadsCoordinator) {
      this.mediaDownloadsCoordinator = new MediaDownloadCoordinator(this.mediaDownloadHost())
    }
    return this.mediaDownloadsCoordinator
  }

  private mediaDownloadHost(): MediaDownloadHost {
    return {
      db: () => this.requireDb(),
      loadToc: async (book) => {
        const toc = await (this as any).getToc({
          tocUrl: String(book.tocUrl || book.bookUrl || ''),
          sourceUrl: String(book.origin || ''),
        })
        return (toc?.chapters ?? []) as Array<{ title: string; url: string; isVolume: boolean }>
      },
      currentChapterIndex: (bookId, book) => {
        const record = this.requireDb().readRecords?.get(bookId)
        const index = Number(record?.chapterIndex ?? book.durChapterIndex ?? 0)
        return Number.isFinite(index) ? index : 0
      },
      retryBaseMs: () => this.downloadRetryBaseMs,
      mediaKind: (_bookId, book) => this.mediaKindOfBook(book),
      downloadChapterMedia: (args) => this.downloadChapterMediaForJob(args),
      recordMediaDownload: async (entry) => {
        await this.putMediaEntry(entry)
        // 索引写入即「章节已发布」：HLS 续传清单到此完成使命，删掉避免残留在缓存目录。
        await clearHlsPartial(mediaStoreId(entry.bookId, entry.chapterIndex))
        // 每章落盘后复查配额：仍超（剩下的全是置顶或正在下载的书）就以明确文案失败，已下内容保留。
        const quota = await this.ensureMediaQuota()
        if (quota.usage > quota.quota) {
          throw new PermanentMediaError(
            `媒体缓存已满且没有可清理的作品，请先清理媒体缓存或调大配额（当前配额 ${formatQuotaBytes(quota.quota)}）`,
          )
        }
      },
      chapterMediaBytes: (bookId, chapterIndex, kind) =>
        this.mediaChapterBytes(bookId, chapterIndex, kind),
      discardChapterMedia: async (bookId, chapterIndex) => {
        await clearMediaDir(mediaStoreId(bookId, chapterIndex))
      },
    }
  }

  /** 书目记录 + 书源决定媒体类型；文本/本地书没有可下载媒体。 */
  private mediaKindOfBook(book: Record<string, unknown>): MediaEntryKind {
    const kind = this.bookContentKind(book)
    if (kind === 'images') return 'image'
    if (kind === 'audio' || kind === 'video') return kind
    throw new Error('这本书是文本类型，请用文字下载')
  }

  /** 媒体索引表；旧测试的假 db 可能没有这张表，按「无索引」处理。 */
  private mediaEntriesTable(): any | undefined {
    const table = this.requireDb().mediaEntries
    return table && typeof table.entries === 'function' ? table : undefined
  }

  private mediaEntriesOf(bookId: string): Array<Record<string, unknown>> {
    const table = this.mediaEntriesTable()
    if (!table) return []
    const entries: Array<Record<string, unknown>> = []
    for (const [, value] of table.entries()) {
      const entry = value as Record<string, unknown>
      if (String(entry.bookId ?? '') === bookId) entries.push(entry)
    }
    entries.sort((left, right) => Number(left.chapterIndex ?? 0) - Number(right.chapterIndex ?? 0))
    return entries
  }

  /** 发布可播索引：只在整章文件全部落盘后调用，重复登记保留最初时间。 */
  private async putMediaEntry(entry: MediaChapterDownload): Promise<void> {
    const table = this.mediaEntriesTable()
    if (!table) return
    const key = mediaEntryKey(entry.bookId, entry.chapterIndex)
    await assertMediaFilesOnDisk(key, entry.files)
    const actualBytes = entry.files.reduce((sum, file) => sum + Number(file.bytes ?? 0), 0)
    if (!Number.isFinite(entry.bytes) || entry.bytes !== actualBytes) {
      throw new Error(
        `媒体文件校验失败：索引记录 ${entry.bytes} 字节，文件合计 ${actualBytes} 字节`,
      )
    }
    const existing = table.get(key) as Record<string, unknown> | undefined
    const now = Date.now()
    await table.put(key, {
      ...existing,
      id: key,
      bookId: entry.bookId,
      chapterIndex: entry.chapterIndex,
      chapterUrl: entry.chapterUrl,
      chapterTitle: entry.chapterTitle || String(existing?.chapterTitle ?? ''),
      sourceUrl: entry.sourceUrl,
      kind: entry.kind,
      mime: entry.mime,
      bytes: entry.bytes,
      files: entry.files,
      createdAt: Number(existing?.createdAt ?? 0) || now,
      updatedAt: now,
    })
  }

  /** 按书聚合缓存索引：文字来自下载索引，媒体来自媒体索引；书名取不到就用 bookId。 */
  private storageBookUsage(): Array<{
    bookId: string
    name: string
    pinned: boolean
    lastReadAt: number
    textBytes: number
    textCount: number
    mediaBytes: number
    mediaCount: number
  }> {
    const db = this.requireDb()
    const map = new Map<
      string,
      {
        bookId: string
        name: string
        pinned: boolean
        lastReadAt: number
        textBytes: number
        textCount: number
        mediaBytes: number
        mediaCount: number
      }
    >()
    const ensure = (bookId: string) => {
      let record = map.get(bookId)
      if (!record) {
        const book = db.books?.get?.(bookId) as Record<string, unknown> | undefined
        record = {
          bookId,
          name: String(book?.name ?? '') || bookId,
          pinned: book?.pinned === true,
          lastReadAt: Number(book?.lastReadAt) || 0,
          textBytes: 0,
          textCount: 0,
          mediaBytes: 0,
          mediaCount: 0,
        }
        map.set(bookId, record)
      }
      return record
    }
    const textRows = (this.downloadEntriesTable()?.entries() ?? []) as Iterable<[string, unknown]>
    for (const [, value] of textRows) {
      const entry = value as Record<string, unknown>
      const bookId = String(entry.bookId ?? '')
      if (!bookId) continue
      const record = ensure(bookId)
      record.textBytes += Number(entry.bytes) || 0
      record.textCount += 1
    }
    const mediaRows = (this.mediaEntriesTable()?.entries() ?? []) as Iterable<[string, unknown]>
    for (const [, value] of mediaRows) {
      const entry = value as Record<string, unknown>
      const bookId = String(entry.bookId ?? '')
      if (!bookId) continue
      const record = ensure(bookId)
      record.mediaBytes += Number(entry.bytes) || 0
      record.mediaCount += 1
    }
    return [...map.values()]
  }

  /** 正在下载媒体的书：作业表里有活动作业即可；协调器内存里刚建、还没落盘的也算。 */
  private mediaBusyBookIds(): Set<string> {
    const busy = new Set<string>()
    const jobs = (this.requireDb().jobs as any)?.entries?.()
    if (jobs) {
      for (const [, value] of jobs as Iterable<[string, unknown]>) {
        const job = value as Record<string, unknown>
        if (String(job.kind ?? '') !== MEDIA_DOWNLOAD_KIND) continue
        if (!isActiveJob(String(job.status ?? ''))) continue
        const bookId = String(job.bookId ?? '')
        if (bookId) busy.add(bookId)
      }
    }
    try {
      for (const job of this.mediaManager().list({ kind: MEDIA_DOWNLOAD_KIND })) {
        if (isActiveJob(job.status) && job.bookId) busy.add(String(job.bookId))
      }
    } catch {
      // 协调器尚未初始化或旧假 db 没有作业表：只按落盘作业判断。
    }
    return busy
  }

  /**
   * 配额执行：串行排队，算用量、超限就按「整本作品最久未读」淘汰，返回淘汰后的用量。
   * 淘汰只删媒体目录与索引；pinned 的书、正在下载的书一律不动。
   */
  private ensureMediaQuota(): Promise<{
    evicted: string[]
    bytes: number
    usage: number
    quota: number
    source: QuotaSource
  }> {
    const previous = this.storageLock ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => this.evictMediaToQuota())
    this.storageLock = next.catch(() => undefined)
    return next
  }

  private async evictMediaToQuota(): Promise<{
    evicted: string[]
    bytes: number
    usage: number
    quota: number
    source: QuotaSource
  }> {
    const db = this.requireDb()
    const quota = resolveMediaQuota(db.settings?.get?.() as Record<string, unknown> | undefined)
    let usage = (await mediaUsage()).bytes
    const evicted: string[] = []
    let freed = 0
    if (usage > quota.bytes) {
      const busy = this.mediaBusyBookIds()
      const candidates = this.storageBookUsage()
        .filter((book) => book.mediaCount > 0 && !book.pinned && !busy.has(book.bookId))
        .sort(
          (left, right) =>
            left.lastReadAt - right.lastReadAt || left.bookId.localeCompare(right.bookId),
        )
      for (const book of candidates) {
        if (usage <= quota.bytes) break
        const result = await this.deleteMediaDownloads({ bookId: book.bookId })
        if (result.removed > 0) {
          evicted.push(book.bookId)
          freed += result.bytes
        }
        usage = (await mediaUsage()).bytes
      }
    }
    return { evicted, bytes: freed, usage, quota: quota.bytes, source: quota.source }
  }

  /**
   * 本地优先：索引存在且每个文件都还在才返回本地地址；
   * 文件缺失/损坏时删掉索引并回退在线，阅读本身不报错（args.preferOnline 可强制在线）。
   * 无索引返回 null；索引存在但文件不完整返回 { localMissing: true }，供前端提示已改用在线。
   */
  private async localMediaContent(
    args: Args,
    kind: 'images' | 'audio' | 'video',
    chapterUrl: string,
  ): Promise<Record<string, unknown> | null> {
    if (args?.preferOnline === true) return null
    const bookId = typeof args?.bookId === 'string' ? args.bookId : ''
    const chapterIndex = Number(args?.chapterIndex)
    if (!bookId || !Number.isInteger(chapterIndex) || chapterIndex < 0) return null
    const table = this.mediaEntriesTable()
    if (!table) return null
    const key = mediaEntryKey(bookId, chapterIndex)
    const entry = table.get(key) as Record<string, unknown> | undefined
    if (!entry) return null
    const expected = kind === 'images' ? 'image' : kind
    if (String(entry.kind ?? '') !== expected) return null
    const files = Array.isArray(entry.files) ? (entry.files as Array<Record<string, unknown>>) : []
    if (!files.length) {
      await table.delete(key)
      return { localMissing: true }
    }
    const storeId = mediaStoreId(bookId, chapterIndex)
    const urls: string[] = []
    for (const file of files) {
      const id = String(file.id ?? '')
      const name = String(file.name ?? '')
      const actual = name ? await mediaFileSize(storeId, name) : null
      if (!id || !name || actual === null || !recordedBytesMatch(file.bytes, actual)) {
        // 磁盘文件被删或非零截断：索引立即作废，回退在线播放并提示。
        await table.delete(key)
        return { localMissing: true }
      }
      urls.push(this.localMediaUrl(id, name))
    }
    if (kind === 'images') {
      return { kind: 'images', images: urls, content: '', mediaUrl: '', url: chapterUrl, local: true }
    }
    return { kind, content: '', images: [], mediaUrl: urls[0], url: chapterUrl, local: true }
  }

  /** 续跑优化：本章已完整落盘则返回字节数，供协调器跳过重复下载。 */
  private async mediaChapterBytes(
    bookId: string,
    chapterIndex: number,
    kind: MediaEntryKind,
  ): Promise<number | null> {
    const table = this.mediaEntriesTable()
    if (!table) return null
    const entry = table.get(mediaEntryKey(bookId, chapterIndex)) as Record<string, unknown> | undefined
    if (!entry) return null
    const expected = kind === 'image' ? 'image' : kind
    if (String(entry.kind ?? '') !== expected) return null
    const files = Array.isArray(entry.files) ? (entry.files as Array<Record<string, unknown>>) : []
    if (!files.length) return null
    const storeId = mediaStoreId(bookId, chapterIndex)
    let bytes = 0
    for (const file of files) {
      const name = String(file.name ?? '')
      const actual = name ? await mediaFileSize(storeId, name) : null
      if (!name || actual === null || !recordedBytesMatch(file.bytes, actual)) {
        // 续跑前发现半份/截断缓存：作废索引，按未下载重新抓。
        await table.delete(mediaEntryKey(bookId, chapterIndex))
        return null
      }
      bytes += actual
    }
    return bytes
  }

  /**
   * 解析本章的真实媒体地址（不登记代理）：下载器要抓原始 URL + 书源 header，
   * 不能去抓对外的 /reader/media/<token> 相对地址。
   * 音视频地址是 playlist（.m3u8 或响应声明 HLS）时走 HLS 分支；直链在下载时再按响应头兜底识别。
   */
  private async resolveChapterMediaItems(options: {
    sourceUrl: string
    chapterUrl: string
    bookUrl: string
    kind: MediaEntryKind
  }): Promise<{
    items: Array<{ url: string; headers: Record<string, string>; ext: string }>
    skip?: string
    playlist?: { url: string; headers: Record<string, string> }
  }> {
    const source = this.getSource(options.sourceUrl)
    const sourceHeaders = parseHeaders(source.header)
    if (options.kind === 'audio' || options.kind === 'video') {
      const mediaRule = source.ruleContent?.content ?? ''
      let mediaUrl = options.chapterUrl
      let headers = this.mediaHeadersWithReferer(sourceHeaders, options.bookUrl || options.chapterUrl)
      if (mediaRule) {
        const raw = await this.fetch({ url: options.chapterUrl, method: 'GET', headers: {} }, source)
        const parsed = analyzeChapterContent(raw.text, source, raw.url, raw.url)
        mediaUrl = String(parsed.mediaUrl ?? '')
        if (!mediaUrl) throw new Error('没有解析到媒体地址')
        headers = this.mediaHeadersWithReferer(sourceHeaders, raw.url)
      }
      if (this.isHlsMediaUrl(mediaUrl)) return { items: [], playlist: { url: mediaUrl, headers } }
      return {
        items: [{ url: mediaUrl, headers, ext: extFromUrl(mediaUrl, defaultExtForKind(options.kind)) }],
      }
    }
    const raw = await this.fetch({ url: options.chapterUrl, method: 'GET', headers: {} }, source)
    const parsed = analyzeChapterContent(raw.text, source, raw.url, raw.url)
    const images = (Array.isArray(parsed.images) ? parsed.images : []).filter((image) => /^https?:\/\//i.test(image))
    if (!images.length) throw new Error('本章没有图片')
    return {
      items: images.map((image) => ({
        url: image,
        headers: this.mediaHeadersWithReferer(sourceHeaders, raw.url),
        ext: extFromUrl(image, defaultExtForKind('image')),
      })),
    }
  }

  private mediaHeadersWithReferer(
    headers: Record<string, string>,
    referer: string,
  ): Record<string, string> {
    const next: Record<string, string> = { ...headers }
    if (referer) next.Referer = referer
    return next
  }

  private isHlsMediaUrl(url: string): boolean {
    return /\.m3u8(?:[?#]|$)/i.test(url)
  }

  /** 单章媒体下载：全部文件写成功才返回条目；HLS 保留断点清单，直链失败清空目录。 */
  private async downloadChapterMediaForJob(args: {
    bookId: string
    book: Record<string, unknown>
    chapterIndex: number
    chapterTitle: string
    chapterUrl: string
    sourceUrl: string
    kind: MediaEntryKind
    signal?: AbortSignal
  }): Promise<{ skipped: boolean; reason?: string; entry?: MediaChapterDownload }> {
    const storeId = mediaStoreId(args.bookId, args.chapterIndex)
    // HLS 的普通失败/暂停要保留 partial 清单供续传；直链失败仍按 #112 清目录。
    let hls = false
    try {
      const resolved = await this.resolveChapterMediaItems({
        sourceUrl: args.sourceUrl,
        chapterUrl: args.chapterUrl,
        bookUrl: String(args.book.bookUrl || ''),
        kind: args.kind,
      })
      if (resolved.skip) {
        await clearMediaDir(storeId)
        return { skipped: true, reason: resolved.skip }
      }
      if (resolved.playlist) {
        hls = true
        return await this.downloadHlsChapterMedia(storeId, resolved.playlist.url, resolved.playlist.headers, args)
      }
      let prepared = false
      const ensurePrepared = async (): Promise<void> => {
        if (prepared) return
        prepared = true
        await prepareMediaDir(storeId)
      }
      const files: MediaFileRecord[] = []
      let bytes = 0
      let mime = ''
      for (let index = 0; index < resolved.items.length; index += 1) {
        if (args.signal?.aborted) throw new Error('媒体下载已中断')
        let saved: { id: string; name: string; mime: string; bytes: number }
        try {
          saved = await this.downloadMediaFile(storeId, index, resolved.items[index]!, args.signal, ensurePrepared)
        } catch (error) {
          // 直链响应头声明是 playlist：改走 HLS，不把 playlist 文本当媒体文件。
          if (error instanceof HlsMediaDetected) {
            hls = true
            return await this.downloadHlsChapterMedia(storeId, error.url, error.headers, args)
          }
          throw error
        }
        files.push({
          id: saved.id,
          name: saved.name,
          mime: saved.mime,
          bytes: saved.bytes,
          path: `${storeId}/${saved.name}`,
        })
        bytes += saved.bytes
        if (!mime) mime = saved.mime
      }
      if (!files.length) throw new Error('没有可下载的媒体')
      return {
        skipped: false,
        entry: {
          bookId: args.bookId,
          chapterIndex: args.chapterIndex,
          chapterTitle: args.chapterTitle,
          chapterUrl: args.chapterUrl,
          sourceUrl: args.sourceUrl,
          kind: args.kind,
          mime,
          bytes,
          files,
        },
      }
    } catch (error) {
      // DRM 等永久失败连半成品一起清掉；HLS 的其它失败留给下次续传。
      if (error instanceof PermanentMediaError || !hls) await clearMediaDir(storeId)
      throw error
    }
  }

  /** HLS 整章：playlist + 分片全部落盘后组装成与直链相同的索引条目。 */
  private async downloadHlsChapterMedia(
    storeId: string,
    playlistUrl: string,
    headers: Record<string, string>,
    args: {
      bookId: string
      chapterIndex: number
      chapterTitle: string
      chapterUrl: string
      sourceUrl: string
      kind: MediaEntryKind
      signal?: AbortSignal
    },
  ): Promise<{ skipped: boolean; entry?: MediaChapterDownload }> {
    const result = await downloadHlsChapter({
      playlistUrl,
      headers,
      storeId,
      signal: args.signal,
      opener: this.mediaStreamOpener ?? openMediaStream,
    })
    const files: MediaFileRecord[] = result.files.map((file, index) => ({
      id: mediaFileIdOf(storeId, index),
      name: file.name,
      mime: file.mime,
      bytes: file.bytes,
      path: `${storeId}/${file.name}`,
    }))
    return {
      skipped: false,
      entry: {
        bookId: args.bookId,
        chapterIndex: args.chapterIndex,
        chapterTitle: args.chapterTitle,
        chapterUrl: args.chapterUrl,
        sourceUrl: args.sourceUrl,
        kind: args.kind,
        mime: files[0]?.mime ?? '',
        bytes: files.reduce((sum, file) => sum + file.bytes, 0),
        files,
      },
    }
  }

  /**
   * 单个媒体文件：流式落盘，避免整部视频进内存。
   * beforeWrite 在确认响应不是 playlist 后才调用（第一次写之前清好章节目录）。
   */
  private async downloadMediaFile(
    storeId: string,
    index: number,
    item: { url: string; headers: Record<string, string>; ext: string },
    signal?: AbortSignal,
    beforeWrite?: () => Promise<void>,
  ): Promise<{ id: string; name: string; mime: string; bytes: number }> {
    const name = mediaFileName(index, item.ext)
    const opener = this.mediaStreamOpener ?? openMediaStream
    const { response } = await opener(item.url, { method: 'GET', headers: item.headers })
    // 下载器没发 Range，206 只是半份表示；落盘后会与索引一起被当成完整缓存。
    await assertCompleteMediaResponse(response)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (/mpegurl/.test(contentType)) {
      try {
        await response.body?.cancel()
      } catch {
        // 响应体可能已关闭，取消失败不影响切换 HLS 分支。
      }
      throw new HlsMediaDetected(item.url, item.headers)
    }
    const mime = contentType.split(';')[0]!.trim() || contentTypeForExt(item.ext)
    await beforeWrite?.()
    const bytes = await saveMediaStream(storeId, name, response.body, signal)
    if (!bytes) throw new Error('媒体文件为空')
    assertWrittenLength(response, bytes, { what: '媒体文件' })
    return { id: mediaFileIdOf(storeId, index), name, mime, bytes }
  }

  /** 下载索引表；旧测试的假 db 可能没有这张表，按「无索引」处理。 */
  private downloadEntriesTable(): any | undefined {
    const table = this.requireDb().downloadEntries
    return table && typeof table.entries === 'function' ? table : undefined
  }

  private downloadEntriesOf(bookId: string): Array<Record<string, unknown>> {
    const table = this.downloadEntriesTable()
    if (!table) return []
    const entries: Array<Record<string, unknown>> = []
    for (const [, value] of table.entries()) {
      const entry = value as Record<string, unknown>
      if (String(entry.bookId ?? '') === bookId) entries.push(entry)
    }
    entries.sort((left, right) => Number(left.chapterIndex ?? 0) - Number(right.chapterIndex ?? 0))
    return entries
  }

  /** 索引只记归属：一章一条，重复登记保留最初的时间并更新字节数。 */
  private async putDownloadEntry(entry: ChapterDownload): Promise<void> {
    const table = this.downloadEntriesTable()
    if (!table) return
    const key = downloadEntryKey(entry.bookId, entry.chapterIndex)
    const existing = table.get(key) as Record<string, unknown> | undefined
    // 重复登记（典型是每次阅读命中缓存）内容没变就不写，避免无意义的落盘。
    if (
      existing &&
      Number(existing.bytes) === entry.bytes &&
      String(existing.chapterUrl ?? '') === entry.chapterUrl &&
      String(existing.sourceUrl ?? '') === entry.sourceUrl
    ) {
      return
    }
    const now = Date.now()
    await table.put(key, {
      ...existing,
      id: key,
      bookId: entry.bookId,
      chapterIndex: entry.chapterIndex,
      chapterUrl: entry.chapterUrl,
      chapterTitle: entry.chapterTitle || String(existing?.chapterTitle ?? ''),
      sourceUrl: entry.sourceUrl,
      bytes: entry.bytes,
      createdAt: Number(existing?.createdAt ?? 0) || now,
      updatedAt: now,
    })
  }

  /** 阅读命中老缓存时补登索引；没有书/章信息（如导出内部调用）则跳过。 */
  private async registerKnownDownload(args: Args, sourceUrl: string, chapterUrl: string, bytes: number): Promise<void> {
    const bookId = typeof args?.bookId === 'string' ? args.bookId : ''
    const chapterIndex = Number(args?.chapterIndex)
    if (!bookId || !Number.isInteger(chapterIndex) || chapterIndex < 0) return
    try {
      await this.putDownloadEntry({
        bookId,
        chapterIndex,
        chapterTitle: typeof args?.chapterTitle === 'string' ? args.chapterTitle : '',
        chapterUrl,
        sourceUrl,
        bytes,
      })
    } catch {
      // 补登只是统计，失败不打断阅读。
    }
  }

  private retryBase(): number {
    const value = Number(this.downloadRetryBaseMs)
    return Number.isFinite(value) && value >= 0 ? value : DEFAULT_RETRY_BASE_MS
  }

  private requireDb(): any {
    if (!this.db) throw new Error('存储尚未就绪')
    return this.db
  }

  /** 保存与导入共用的排序值：沿用导入值 > 已有值 > 追加到末尾。 */
  private resolveDictOrder(incoming: Record<string, unknown>, existing: DictRule | undefined): number {
    const requested = incoming.customOrder
    if (typeof requested === 'number' && Number.isFinite(requested)) return requested
    if (existing && typeof existing.customOrder === 'number') return existing.customOrder
    return this.nextDictOrder()
  }

  private nextDictOrder(): number {
    let max = 0
    for (const [, value] of this.requireDb().dictRules.entries()) {
      const order = typeof (value as any).customOrder === 'number' ? (value as any).customOrder : 0
      if (order > max) max = order
    }
    return max + 1
  }

  private getSource(url: string): BookSource {
    const db = this.requireDb()
    const direct = db.sources.get(url)
    if (direct) return direct as BookSource
    const hashed = db.sources.get(sourceKey(url))
    if (hashed) return hashed as BookSource
    for (const [, value] of db.sources.entries()) {
      if ((value as BookSource).bookSourceUrl === url) return value as BookSource
    }
    throw new Error(`书源不存在：${url}`)
  }

  private async fetch(request: RequestSpec, source: BookSource, signal?: AbortSignal) {
    // URL 自带 `,{...}` 选项（目录/正文常见，且可能 percent-encode）优先。
    const inline = splitUrlOptions(request.url)
    return fetchText(inline.url, {
      method: inline.method !== 'GET' ? inline.method : request.method,
      body: inline.body ?? request.body,
      headers: { ...parseHeaders(source.header), ...inline.headers, ...request.headers },
      signal,
    })
  }
}

export default ReaderService
