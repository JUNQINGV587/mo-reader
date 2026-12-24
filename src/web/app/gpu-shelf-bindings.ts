// #t206a GPU 书库数据绑定(卡 t206a §3.1;纯 TS,无 Vue/DOM/WebGL 依赖,可独立 esbuild 成 ESM 单测)。
// 口径来源:旧 App.vue 书架 computed(shelfSortedBooks 过滤/排序/pinned、shelfStateCounts、
// continueBook、bentoInProgress、shelfProgress、shelfUpdateLabel、bookTimeShort)与
// src/core/reader/{shelf-load,simulate,stats}。文案纯函数与统计口径与 gpu-home-bindings.ts
// 保持一致(此处自带副本,避免单测包拉入渲染链;gpu-home-bindings.ts 本卡禁改)。
import type { HomeBindingsStats } from './gpu-home-bindings'
// #t206c 仅类型引入(esbuild 擦除,不进单测 bundle 运行时;规则引擎在 gpu-shelf-rules.ts)。
import type { ShelfGroupRow, TxtTocPreview, TxtTocRule } from './gpu-shelf-rules'
// #t206e 宿主回传扩展字段类型(类型引入;解析器为纯 TS,随 --bundle 进单测产物)。
import { resolveShelfTools } from './gpu-shelf-tools'
import { resolveShelfRules, resolveShelfGroups } from './gpu-shelf-rules'
import { resolveShelfBatch } from './gpu-shelf-batch'
import type { ShelfToolsFields } from './gpu-shelf-tools'
import type { ShelfRulesFields, ShelfGroupFields } from './gpu-shelf-rules'
import type { ShelfBatchFields } from './gpu-shelf-batch'

// ---------------------------------------------------------------------------
// 契约类型(卡 §3.1,命名固定)
// ---------------------------------------------------------------------------

export type GpuShelfStateFilter = 'all' | 'reading' | 'unread' | 'done'
export type GpuShelfSort = 'recent' | 'name' | 'progress'
export type GpuShelfSkin = 'grid' | 'list'
export type GpuShelfPhase = 'loading' | 'ready' | 'empty' | 'error'

export interface GpuShelfBookInput {
  id: string
  name?: string
  author?: string
  group?: string
  originName?: string
  coverUrl?: string
  pinned?: boolean
  localMissing?: boolean
  metadataOnly?: boolean
  progress?: { chapterIndex?: number; chapterTitle?: string; readMs?: number } | null
  totalChapterNum?: number
  latestChapterTitle?: string
  lastReadAt?: number
  updatedAt?: number
  download?: { downloaded?: number } | null
  simulateEnabled?: boolean
  simulateStartDate?: string
  simulateStartChapter?: number
  simulateDailyChapters?: number
}

export interface GpuShelfStats {
  today: string
  todayDelta: string
  streak: string
  streakFootnote: string
  total: string
  totalFootnote: string
}

export interface GpuShelfCard {
  id: string
  name: string
  author: string
  coverUrl?: string
  group: string
  originName: string
  pinned: boolean
  localMissing: boolean
  metadataOnly: boolean
  selected: boolean
  /** shelfProgress 口径;null = 无进度记录。 */
  percent: number | null
  progressText: string
  timeLabel: string
  updateLabel: string
  downloaded: number
}

export interface GpuShelfTab {
  id: GpuShelfStateFilter
  label: string
  count: number
}

export interface GpuShelfInput {
  books: readonly GpuShelfBookInput[]
  groups: readonly string[]
  selecting: boolean
  selectedIds: readonly string[]
  state: GpuShelfStateFilter
  sort: GpuShelfSort
  group: string
  query: string
  skin: GpuShelfSkin
  error: string
  loaded: boolean
  stats: HomeBindingsStats | null
  todayLabel?: string
  now?: Date
  // -- #t206e 宿主回传扩展字段(缺省=各组默认值,与场景 resolve* 一致)。
  //    嵌套键避开既有 groups(分组名列表);buildShelfView 经 resolve* 归一后进视图。
  /** 工具菜单/工具折字段(见 gpu-shelf-tools.ts ShelfToolsFields)。 */
  tools?: ShelfToolsFields
  /** TXT 目录规则字段(见 gpu-shelf-rules.ts ShelfRulesFields)。 */
  rules?: ShelfRulesFields
  /** 分组管理字段(见 gpu-shelf-rules.ts ShelfGroupFields;键名 groupManager 避开 groups)。 */
  groupManager?: ShelfGroupFields
  /** 批处理条/书籍信息弹窗字段(见 gpu-shelf-batch.ts ShelfBatchFields)。 */
  batch?: ShelfBatchFields
}

export interface GpuShelfView {
  phase: GpuShelfPhase
  error?: string
  todayLabel: string
  total: number
  readingCount: number
  continueBook: GpuShelfCard | null
  inProgress: GpuShelfCard[]
  tabs: GpuShelfTab[]
  /** 当前状态筛选(宿主回传,用于 tab 高亮;卡 §3.1 允许追加辅助字段)。 */
  state: GpuShelfStateFilter
  sort: GpuShelfSort
  sortLabel: string
  group: string
  groups: string[]
  groupLabel: string
  query: string
  skin: GpuShelfSkin
  skinLabel: string
  selecting: boolean
  selectedCount: number
  /** 过滤+排序+pinned 稳定置顶后的结果。 */
  books: GpuShelfCard[]
  stats: GpuShelfStats | null
  // -- #t206b 工具菜单/书架工具折(宿主回传字段,全部可选;默认值与语义见
  //    gpu-shelf-tools.ts 的 resolveShelfTools / SHELF_TOOL_ACTIONS)。
  //    开关动作(toggle-tools/toggle-toolbox)经 onShelfAction 上抛,由宿主翻转后回传;
  //    add-url / import-remote-list 的 URL 值经动作 payload 上抛。
  /** 工具菜单展开态(默认收起)。 */
  toolsOpen?: boolean
  /** 书架工具折展开态(默认收起)。 */
  toolboxOpen?: boolean
  /** 迁移/导入进行中:禁用全部工具按钮。 */
  busy?: boolean
  /** 网址加书输入框当前值。 */
  importUrl?: string
  /** 远程书单地址输入框当前值。 */
  remoteListUrl?: string
  /** 书架迁移状态消息(可空)。 */
  transferStatus?: string
  /** 远程书单消息(可空)。 */
  remoteMessage?: string
  /** 远程书单错误列表。 */
  remoteErrors?: readonly string[]
  /** 本地导入消息。 */
  localImportMessage?: string
  /** 本地导入错误列表。 */
  localImportErrors?: readonly string[]
  // -- #t206c TXT 目录规则 / 分组管理(宿主回传字段,全部可选;默认值与语义见
  //    gpu-shelf-rules.ts 的 resolveShelfRules / resolveShelfGroups / SHELF_RULE_ACTIONS)。
  //    草稿类动作(add/remove/move/toggle-enabled/test/save)的 payload 带完整草稿 JSON,
  //    宿主处理后回传新值;行级动作 payload 带行 id/索引/字段。
  /** TXT 目录规则子块展开态(默认收起)。 */
  txtRulesOpen?: boolean
  /** 规则保存进行中:禁用「保存规则」(旧 DOM busy)。 */
  txtRuleBusy?: boolean
  /** 当前规则草稿(未保存;宿主拥有,场景做输入镜像)。 */
  txtRuleDraft?: readonly TxtTocRule[]
  /** 试切示例文本。 */
  txtRuleSample?: string
  /** 最近一次试切结果(null=还没试切过)。 */
  txtRulePreview?: TxtTocPreview | null
  /** 规则块通知文案。 */
  txtRuleNotice?: string
  /** 分组管理子块展开态(默认收起)。 */
  groupManagerOpen?: boolean
  /** 分组管理行(含 id/name/order/noRefresh/readOnly)。 */
  groupRows?: readonly ShelfGroupRow[]
  /** 分组名输入草稿:id → 输入中值。 */
  groupDrafts?: Record<string, string>
  /** 分组块通知文案。 */
  groupNotice?: string
  // -- #t206d 批处理条扩展 + 书籍信息弹窗(宿主回传字段,全部可选;默认值与语义见
  //    gpu-shelf-batch.ts 的 resolveShelfBatch / SHELF_BATCH_ACTIONS / defaultShelfBatch)。
  //    开关类动作(batch-edit/batch-copy/batch-group/save-book-edit/close-book-edit/
  //    pick-book-cover)经 onShelfAction 上抛;batch-edit/save-book-edit 的 payload 带
  //    书籍 id / BookEditSavePayload JSON;分组名输入值经原生输入镜像 batchGroupInput。
  /** 批处理「分组名」输入框当前值(场景镜像;宿主回传优先)。 */
  batchGroupInput?: string
  /** 批处理进行中:禁用分组/书籍信息按钮(旧 DOM busy)。 */
  batchBusy?: boolean
  /** 书籍信息弹窗展开态。 */
  bookEditOpen?: boolean
  /** 弹窗正在编辑的书籍 id。 */
  bookEditBookId?: string
  /** 弹窗草稿:书名(镜像;保存时 trim/校验由宿主做)。 */
  bookEditName?: string
  /** 弹窗草稿:作者。 */
  bookEditAuthor?: string
  /** 弹窗草稿:简介。 */
  bookEditIntro?: string
  /** 弹窗草稿:封面 URL(选封面图动作写 data: URL)。 */
  bookEditCover?: string
  /** 弹窗通知文案(书名不能为空/封面已选好,保存后生效/封面图不能超过 1.5MB 等)。 */
  bookEditNotice?: string
}

// ---------------------------------------------------------------------------
// 内联口径副本(与源文件逐值一致;源文件本卡禁改,故自带副本)
// ---------------------------------------------------------------------------

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 与 gpu-home-bindings.homeTodayLabel 同口径:`M 月 D 日 · 周X`。 */
export function homeTodayLabel(now: Date = new Date()): string {
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`
}

/** 与 gpu-home-bindings.homeShortDuration 同口径(旧 App shortDuration 公式)。 */
export function homeShortDuration(ms: number): string {
  const value = Number(ms) || 0
  if (value <= 0) return '0 分'
  if (value < 60 * 60 * 1000) return `${Math.max(1, Math.round(value / 60000))} 分`
  const hours = value / 3600000
  return hours < 10 ? `${hours.toFixed(1)} 时` : `${Math.round(hours)} 时`
}

/** 与 src/core/reader/stats.formatReadingDuration 同口径(0→'0 分' 由调用方处理)。 */
function formatReadingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分'
  if (ms < 60_000) return '<1 分'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} 分`
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
}

function parseDate(value: string | undefined): Date | null {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** 与 src/core/reader/simulate.daysPassed 同口径。 */
function daysPassed(start: Date, today: Date): number {
  const from = startOfDay(start).getTime()
  const to = startOfDay(today).getTime()
  const diff = Math.floor((to - from) / 86_400_000) + 1
  return Math.max(1, diff)
}

/** 与 src/core/reader/simulate.simulatedChapterCount 同口径。 */
function simulatedChapterCount(book: GpuShelfBookInput, today: Date): number {
  const total = Math.max(0, Math.trunc(book.totalChapterNum ?? 0))
  if (!book.simulateEnabled) return total
  const start = parseDate(book.simulateStartDate) ?? today
  const days = daysPassed(start, today)
  const daily = Math.max(1, Math.trunc(book.simulateDailyChapters ?? 3))
  const startChapter = Math.max(0, Math.trunc(book.simulateStartChapter ?? 0))
  const unlocked = startChapter + days * daily
  return Math.min(total, unlocked)
}

/** 与 src/core/reader/simulate.simulatedProgress 同口径:0 章→0;1 章→1;否则 idx/(count-1)。 */
function simulatedProgress(book: GpuShelfBookInput, durChapterIndex: number, today: Date): number {
  const count = simulatedChapterCount(book, today)
  if (count <= 0) return 0
  if (count === 1) return 1
  return Math.min(1, Math.max(0, durChapterIndex / (count - 1)))
}

/** 与 src/core/reader/shelf-load.shelfShowsEmpty 同口径。 */
function shelfShowsEmpty(bookCount: number, error: string): boolean {
  return !error && bookCount <= 0
}

// ---------------------------------------------------------------------------
// 单书纯函数(卡 §3.1 导出)
// ---------------------------------------------------------------------------

/**
 * 旧 App shelfProgress 口径:
 * localMissing→{0,'本地文件缺失'};metadataOnly→{0,'仅书目'};无 progress→null;
 * total>1→round(min(1,max(0,index/(total-1)))*100);total≤1→round(simulatedProgress*100);
 * text=chapterTitle 非空 ? '读至 '+title : '第 '+(index+1)+' 章'。
 */
export function shelfCardProgress(
  book: GpuShelfBookInput,
  now: Date = new Date(),
): { percent: number; text: string } | null {
  if (book.localMissing) return { percent: 0, text: '本地文件缺失' }
  if (book.metadataOnly) return { percent: 0, text: '仅书目' }
  const progress = book.progress
  if (!progress) return null
  const index = Math.max(0, Math.trunc(progress.chapterIndex ?? 0))
  const total = Math.max(0, Math.trunc(book.totalChapterNum ?? 0))
  const ratio =
    total > 1
      ? Math.min(1, Math.max(0, index / (total - 1)))
      : simulatedProgress(book, index, now)
  const percent = Math.round(ratio * 100)
  const title = (progress.chapterTitle ?? '').trim()
  return { percent, text: title ? `读至 ${title}` : `第 ${index + 1} 章` }
}

/** 旧 App shelfUpdateLabel:latestChapterTitle→'更新 X';否则 totalChapterNum>0→'更新 N 章';否则 ''。 */
export function shelfUpdateLabel(book: GpuShelfBookInput): string {
  const latest = (book.latestChapterTitle ?? '').trim()
  if (latest) return `更新 ${latest}`
  const total = Math.trunc(book.totalChapterNum ?? 0)
  if (total > 0) return `更新 ${total} 章`
  return ''
}

/** 旧 App bookTimeShort:formatReadingDuration(readMs).replaceAll('小时','时');0/无→''。 */
export function shelfBookTimeLabel(book: GpuShelfBookInput): string {
  const ms = Number(book.progress?.readMs ?? 0) || 0
  if (ms <= 0) return ''
  return formatReadingDuration(ms).replaceAll('小时', '时')
}

/** 旧 App shelfGroups:bookGroups.name + books.group 去重 trim 非空(保持先后顺序)。 */
export function shelfGroupsFrom(
  groups: readonly string[],
  books: readonly GpuShelfBookInput[],
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (value: string | undefined): void => {
    const name = (value ?? '').trim()
    if (!name || seen.has(name)) return
    seen.add(name)
    out.push(name)
  }
  for (const g of groups) push(g)
  for (const b of books) push(b.group)
  return out
}

/** 排序循环:recent→name→progress→recent。 */
export function nextShelfSort(sort: GpuShelfSort): GpuShelfSort {
  if (sort === 'recent') return 'name'
  if (sort === 'name') return 'progress'
  return 'recent'
}

/** 视图循环:grid↔list。 */
export function nextShelfSkin(skin: GpuShelfSkin): GpuShelfSkin {
  return skin === 'grid' ? 'list' : 'grid'
}

/** 分组循环:''→groups[0]→…→'';groups 空时 ''。 */
export function cycleShelfGroup(current: string, groups: readonly string[]): string {
  const list = groups.map((g) => (g ?? '').trim()).filter(Boolean)
  if (list.length === 0) return ''
  const idx = list.indexOf((current ?? '').trim())
  if (idx === -1) return list[0]
  if (idx === list.length - 1) return ''
  return list[idx + 1]
}

// ---------------------------------------------------------------------------
// 视图组装
// ---------------------------------------------------------------------------

/** 与 gpu-home-bindings.buildStats 同口径(参数 stats null→null)。 */
function buildShelfStats(stats: HomeBindingsStats | null | undefined): GpuShelfStats | null {
  if (!stats) return null
  const last7 = Array.isArray(stats.last7Days) ? stats.last7Days : []
  const yesterdayMs = last7.length >= 2 ? Number(last7[last7.length - 2]?.ms) || 0 : 0
  const heat = Array.isArray(stats.heat) ? stats.heat : []
  const heatDays = heat.filter((day) => Number(day?.ms) > 0).length
  const streak = Number(stats.streak) || 0
  return {
    today: homeShortDuration(Number(stats.todayMs) || 0),
    todayDelta: yesterdayMs <= 0 ? '昨天没读' : `昨天 ${homeShortDuration(yesterdayMs)}`,
    streak: `${streak} 天`,
    streakFootnote: `累计 ${heatDays} 天有记录`,
    total: homeShortDuration(Number(stats.totalMs) || 0),
    totalFootnote: `近 30 天 ${homeShortDuration(Number(stats.last30Ms) || 0)}`,
  }
}

/** recent 排序时间键(旧 App:(lastReadAt || Date.parse(updatedAt) || updatedAt || 0) 降序)。 */
function sortTimeOf(book: GpuShelfBookInput): number {
  const lastRead = Number(book.lastReadAt) || 0
  if (lastRead > 0) return lastRead
  const updated = book.updatedAt
  if (typeof updated === 'number' && Number.isFinite(updated)) return updated
  if (typeof updated === 'string') {
    const parsed = Date.parse(updated)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function stateOf(book: GpuShelfBookInput, now: Date): Exclude<GpuShelfStateFilter, 'all'> {
  if (!book.progress) return 'unread'
  const p = shelfCardProgress(book, now)
  return (p?.percent ?? 0) >= 100 ? 'done' : 'reading'
}

function toCard(book: GpuShelfBookInput, now: Date, selectedIds: readonly string[]): GpuShelfCard {
  const p = shelfCardProgress(book, now)
  const cover = (book.coverUrl ?? '').trim()
  return {
    id: book.id,
    name: book.name ?? '',
    author: book.author ?? '',
    ...(cover ? { coverUrl: cover } : {}),
    group: (book.group ?? '').trim(),
    originName: book.originName ?? '',
    pinned: !!book.pinned,
    localMissing: !!book.localMissing,
    metadataOnly: !!book.metadataOnly,
    selected: selectedIds.includes(book.id),
    percent: p ? p.percent : null,
    progressText: p ? p.text : '',
    timeLabel: shelfBookTimeLabel(book),
    updateLabel: shelfUpdateLabel(book),
    downloaded: Math.max(0, Math.trunc(book.download?.downloaded ?? 0)),
  }
}

/** 组装壳层书库视图(纯函数;now 可注入以便单测固定时间/模拟阅读)。 */
export function buildShelfView(input: GpuShelfInput): GpuShelfView {
  const now = input.now ?? new Date()
  const books = input.books ?? []
  const error = (input.error ?? '').trim()

  // phase:error 优先 → !loaded=loading → 空书架 empty → ready(与旧 shelfShowsEmpty 口径一致)。
  let phase: GpuShelfPhase
  if (error) phase = 'error'
  else if (!input.loaded) phase = 'loading'
  else if (shelfShowsEmpty(books.length, error)) phase = 'empty'
  else phase = 'ready'

  // tabs 计数按全部书籍(不受 state/group/query 过滤影响)。
  const stateCounts: Record<Exclude<GpuShelfStateFilter, 'all'>, number> = { reading: 0, unread: 0, done: 0 }
  for (const b of books) stateCounts[stateOf(b, now)]++
  const tabs: GpuShelfTab[] = [
    { id: 'all', label: '全部', count: books.length },
    { id: 'reading', label: '在读', count: stateCounts.reading },
    { id: 'unread', label: '未读', count: stateCounts.unread },
    { id: 'done', label: '已读', count: stateCounts.done },
  ]

  const selectedIds = input.selectedIds ?? []
  const pairs = books.map((b) => ({ book: b, card: toCard(b, now, selectedIds) }))

  // inProgress:全部书籍(未过滤)中 progress && percent<100,按 sortTime 降序。
  const inProgress = pairs
    .filter((p) => !!p.book.progress && (p.card.percent ?? 0) < 100)
    .sort((a, b) => sortTimeOf(b.book) - sortTimeOf(a.book))
    .map((p) => p.card)

  // 过滤:state → group → query(小写 includes)。
  const query = (input.query ?? '').trim().toLowerCase()
  const group = (input.group ?? '').trim()
  const state = input.state ?? 'all'
  const filteredIdx = books
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => {
      if (state !== 'all' && stateOf(b, now) !== state) return false
      if (group && (b.group ?? '').trim() !== group) return false
      if (query) {
        const hay = `${b.name ?? ''}\n${b.author ?? ''}\n${b.group ?? ''}\n${b.originName ?? ''}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })
    .map(({ i }) => i)

  // 排序:recent/name/progress;最后 pinned 稳定置顶。
  const sort = input.sort ?? 'recent'
  const sorted = [...filteredIdx].sort((ia, ib) => {
    const a = books[ia]
    const b = books[ib]
    if (sort === 'name') return (a.name ?? '').localeCompare(b.name ?? '', 'zh')
    if (sort === 'progress') {
      return (b.progress?.chapterIndex ?? -1) - (a.progress?.chapterIndex ?? -1)
    }
    return sortTimeOf(b) - sortTimeOf(a)
  })
  const pinnedTop = sorted.filter((i) => !!books[i].pinned)
  const rest = sorted.filter((i) => !books[i].pinned)
  const ordered = [...pinnedTop, ...rest]
  const orderedCards = ordered.map((i) => pairs[i].card)

  // continueBook:过滤后集合中首个 readable(!localMissing && !metadataOnly)且有 progress,
  // 否则首个 readable;无可读则 null。
  const readableIdx = ordered.filter((i) => !books[i].localMissing && !books[i].metadataOnly)
  const continueIdx =
    readableIdx.find((i) => !!books[i].progress) ?? readableIdx[0] ?? null
  // continueIdx 是书籍索引;pinned 置顶重排后书籍索引≠显示位置,必须经 pairs 取卡,
  // 不能当 orderedCards 的位置下标(否则取错卡)。与旧版 App.vue continueBook 口径一致。
  const continueBook = continueIdx === null ? null : pairs[continueIdx]?.card ?? null

  const groups = shelfGroupsFrom(input.groups ?? [], books)
  const sortLabel = sort === 'recent' ? '最近阅读' : sort === 'name' ? '书名' : '进度'
  const skin = input.skin ?? 'grid'

  const view: GpuShelfView = {
    phase,
    todayLabel: (input.todayLabel ?? '').trim() || homeTodayLabel(now),
    total: books.length,
    readingCount: stateCounts.reading,
    continueBook,
    inProgress,
    tabs,
    state,
    sort,
    sortLabel,
    group: input.group ?? '',
    groups,
    groupLabel: group ? group : '全部分组',
    query: input.query ?? '',
    skin,
    skinLabel: skin === 'grid' ? '网格视图' : '列表视图',
    selecting: !!input.selecting,
    selectedCount: selectedIds.length,
    books: orderedCards,
    stats: buildShelfStats(input.stats),
    // #t206e 扩展字段:经 resolve* 归一(缺省=场景默认值),宿主始终回传全量。
    ...resolveShelfTools(input.tools),
    ...resolveShelfRules(input.rules),
    ...resolveShelfGroups(input.groupManager),
    ...resolveShelfBatch(input.batch),
  }
  if (error) view.error = error
  return view
}
