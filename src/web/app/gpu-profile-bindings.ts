/**
 * #194/t211a GPU 我的页(profile)统计场景绑定纯函数(#t211a 卡 §交付)。
 *
 * 定位同 gpu-rss-bindings.ts:视图模型归一、动作常量、派生纯函数、
 * 文案常量、语义节点 id。不 import 任何 DOM/渲染模块(双端可用:
 * node 单测 ESM + 浏览器 IIFE)。唯一跨端引用是共享层
 * src/core/reader/stats.ts 的 formatReadingDuration(纯函数模块,
 * 卡 §要求2「与共享层同源,别自己编新口径」;App.vue L149 同源导入)。
 *
 * 旧 DOM 参照(src/web/app/App.vue @c46d098 profile 段,只读):
 * - profile 段 L10817–L10971(统计区):页头/快捷入口/摘要三格/
 *   加载与错误态/热力/近 7 天/时段/按书排行/最近的阅读;
 * - 宿主计算/助手 L3596–L3671:PROFILE_RANK_LIMIT=50、visibleStatsBooks、
 *   last7TotalMs、heatWeeks(周日开头补空位)、statsHours(24 补 0)、
 *   statsHoursMax、statsSessions(slice 8)、statsStreak、heatLevel、
 *   heatTitle、hourBarHeight、sessionRange、statsBarHeight、formatStatDate;
 * - shortDuration L2235、compactDuration L3393、formatBytes L3401。
 * 文案逐字对齐;数字/时间口径逐字对齐。
 */

import { formatReadingDuration } from '../../core/reader/stats'

/** 时长文案与共享层同源(再导出,单测可断言同口径)。 */
export { formatReadingDuration }

// ---------------------------------------------------------------------------
// 文案常量(旧 App.vue profile 段逐字)
// ---------------------------------------------------------------------------

export const PROFILE_PAGE_TITLE = '阅读足迹'
export const PROFILE_PAGE_SUBTITLE = '读了多久、读了哪本，都在这里'
/** 按书排行默认可见上限(旧 PROFILE_RANK_LIMIT,L3597)。 */
export const PROFILE_RANK_LIMIT = 50
/** 最近的阅读可见条数(旧 statsSessions slice,L3631)。 */
export const PROFILE_SESSION_LIMIT = 8
export const PROFILE_LOADING_TEXT = '统计加载中…'
export const PROFILE_RETRY_LABEL = '重试'
export const PROFILE_HEAT_TITLE = '读过的日子'
/** 热力 role=img aria-label 前缀(旧「近一年阅读热力，连续 N 天」)。 */
export const PROFILE_HEAT_ARIA_PREFIX = '近一年阅读热力，连续'
export const PROFILE_WEEK_TITLE = '近 7 天'
export const PROFILE_HOURS_TITLE = '一天里什么时候读'
export const PROFILE_HOURS_SUB = '0–23 点'
export const PROFILE_HOURS_EMPTY = '读一会儿，这里会按时段亮起来。'
export const PROFILE_HOURS_ARIA = '按小时统计的阅读时长'
export const PROFILE_BOOKS_TITLE = '按书排行'
export const PROFILE_BOOKS_EMPTY = '还没有阅读时长，去书架挑一本吧。'
export const PROFILE_SESSIONS_TITLE = '最近的阅读'
export const PROFILE_SESSIONS_SUB = '按开始时间倒序'
export const PROFILE_SESSIONS_EMPTY = '还没有阅读记录，翻开一本书就有了。'
/** 刷新钮可见文字(旧 stats-refresh 钮)。 */
export const PROFILE_REFRESH_LABEL = '刷新'
/** 摘要三格标签(旧 stats-summary 三格)。 */
export const PROFILE_TILE_TODAY = '今日'
export const PROFILE_TILE_WEEK7 = '最近七天'
export const PROFILE_TILE_TOTAL = '累计'
export const PROFILE_TILE_TODAY_HINT = '只算今天翻过的页'
/** 时段列标签间隔(旧 `hour % 6 === 0 ? hour : ''`)。 */
export const PROFILE_HOUR_LABEL_EVERY = 6

// ---------------------------------------------------------------------------
// 动作契约(卡 §要求3;payload 无)
// ---------------------------------------------------------------------------

export const PROFILE_ACTIONS = [
  'profile-refresh',
  'stats-retry',
  'stats-more',
  'profile-shortcut-sources',
  'profile-shortcut-storage',
  'profile-shortcut-search',
  'profile-shortcut-rss',
] as const

export type ProfileAction = (typeof PROFILE_ACTIONS)[number]

/** 壳侧回调签名(同 onRssAction/onHomeAction 口径)。 */
export type ProfileActionHandler = (action: ProfileAction) => void

// ---------------------------------------------------------------------------
// 语义节点 id(卡 §要求3;尽量沿用旧 testid 名)
// ---------------------------------------------------------------------------

export const PROFILE_NODE = {
  heading: 'profile-heading',
  sub: 'profile-sub',
  refresh: 'profile-refresh',
  shortcutSources: 'profile-shortcut-sources',
  shortcutStorage: 'profile-shortcut-storage',
  shortcutSearch: 'profile-shortcut-search',
  shortcutRss: 'profile-shortcut-rss',
  statsToday: 'profile-stats-today',
  statsWeek7: 'profile-stats-week7',
  statsTotal: 'profile-stats-total',
  statsLoading: 'profile-stats-loading',
  statsError: 'profile-stats-error',
  statsRetry: 'profile-stats-retry',
  statsHeat: 'profile-stats-heat',
  statsWeek: 'profile-stats-week',
  statsHours: 'profile-stats-hours',
  hourlyEmpty: 'profile-hourly-empty',
  books: 'profile-books',
  /** 排行行:`profile-book-${i}`(i 为可见序号)。 */
  bookPrefix: 'profile-book-',
  booksEmpty: 'profile-books-empty',
  statsMore: 'profile-stats-more',
  sessions: 'profile-sessions',
  /** 会话行:`profile-session-${i}`。 */
  sessionPrefix: 'profile-session-',
  sessionsEmpty: 'profile-sessions-empty',
} as const

// ---------------------------------------------------------------------------
// 视图模型
// ---------------------------------------------------------------------------

export interface ProfileDay {
  /** 本地日期 YYYY-MM-DD。 */
  date: string
  /** 周几标签(旧 day.label,如「一」)。 */
  label: string
  /** 当日阅读毫秒。 */
  ms: number
}

export interface ProfileHeatDay {
  date: string
  ms: number
}

export interface ProfileBook {
  bookId: string
  name: string
  readMs: number
  /** 百分比(旧 `{{book.percent}}%`,宿主已算好)。 */
  percent: number
  chapterTitle: string
  chapterIndex: number
  /** 最后阅读日期 YYYY-MM-DD(可空)。 */
  lastReadAt: string
  deleted: boolean
}

export interface ProfileSession {
  bookId: string
  bookName: string
  /** ISO 开始时间。 */
  start: string
  /** ISO 结束时间。 */
  end: string
  ms: number
  chapterTitle: string
}

export interface ProfileShortcuts {
  sourcesCount: number
  storageBytes: number
  rssUnread: number
}

/** 宿主传入的原始视图(字段全可选,buildProfileView 归一)。 */
export interface ProfileViewInput {
  busy?: boolean
  error?: string | null
  /** 显式给出时优先;缺省按数据有无推导。 */
  hasStats?: boolean
  todayMs?: number
  totalMs?: number
  last30Ms?: number
  streak?: number
  /** 24 时段毫秒(不足 24 补 0)。 */
  hours?: number[]
  last7Days?: ProfileDay[]
  heat?: ProfileHeatDay[]
  books?: ProfileBook[]
  booksExpanded?: boolean
  sessions?: ProfileSession[]
  shortcuts?: ProfileShortcuts
}

/** 归一后的视图(buildProfileView 输出,字段全具体类型)。 */
export interface ProfileView {
  busy: boolean
  error: string
  hasStats: boolean
  todayMs: number
  totalMs: number
  last30Ms: number
  streak: number
  /** 恒 24 项。 */
  hours: number[]
  last7Days: ProfileDay[]
  heat: ProfileHeatDay[]
  books: ProfileBook[]
  booksExpanded: boolean
  sessions: ProfileSession[]
  shortcuts: ProfileShortcuts
}

/**
 * 壳契约类型名(与 GpuRssView/GpuSourcesView 约定一致):宿主原始视图。
 * 场景 setProfile/宿主 options.profile 均收此类型(null=无数据)。
 */
export type GpuProfileView = ProfileViewInput

/** 归一视图别名(场景内部 statePublic/geom 消费)。 */
export type NormalizedProfileView = ProfileView

// ---------------------------------------------------------------------------
// 归一
// ---------------------------------------------------------------------------

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const str = (v: unknown): string => (v == null ? '' : String(v))

/**
 * 宿主原始视图 → 归一视图。缺省安全:无 stats 时 hasStats=false;
 * 数组默认 [];数字 Number()||0(非法归 0);文本 String() 且 null→''。
 * 幂等:buildProfileView(buildProfileView(x)) 与 buildProfileView(x) 深等价。
 */
export function buildProfileView(input: ProfileViewInput | null | undefined): ProfileView {
  const src = input && typeof input === 'object' ? input : {}
  const books: ProfileBook[] = (Array.isArray(src.books) ? src.books : []).map((b) => ({
    bookId: str(b?.bookId),
    name: str(b?.name),
    readMs: num(b?.readMs),
    percent: num(b?.percent),
    chapterTitle: str(b?.chapterTitle),
    chapterIndex: num(b?.chapterIndex),
    lastReadAt: str(b?.lastReadAt),
    deleted: b?.deleted === true,
  }))
  const sessions: ProfileSession[] = (Array.isArray(src.sessions) ? src.sessions : [])
    .filter((s) => s != null && typeof s === 'object')
    .map((s) => ({
      bookId: str(s?.bookId),
      bookName: str(s?.bookName),
      start: str(s?.start),
      end: str(s?.end),
      ms: num(s?.ms),
      chapterTitle: str(s?.chapterTitle),
    }))
  const last7Days: ProfileDay[] = (Array.isArray(src.last7Days) ? src.last7Days : []).map((d) => ({
    date: str(d?.date),
    label: str(d?.label),
    ms: num(d?.ms),
  }))
  const heat: ProfileHeatDay[] = (Array.isArray(src.heat) ? src.heat : []).map((d) => ({
    date: str(d?.date),
    ms: num(d?.ms),
  }))
  const hasStats = typeof src.hasStats === 'boolean'
    ? src.hasStats
    : books.length > 0 || sessions.length > 0 || num(src.totalMs) > 0
  return {
    busy: src.busy === true,
    error: str(src.error),
    hasStats,
    todayMs: num(src.todayMs),
    totalMs: num(src.totalMs),
    last30Ms: num(src.last30Ms),
    streak: profileStreak(src),
    hours: profileStatsHours(src.hours),
    last7Days,
    heat,
    books,
    booksExpanded: src.booksExpanded === true,
    sessions,
    shortcuts: {
      sourcesCount: num(src.shortcuts?.sourcesCount),
      storageBytes: num(src.shortcuts?.storageBytes),
      rssUnread: num(src.shortcuts?.rssUnread),
    },
  }
}

// ---------------------------------------------------------------------------
// 纯函数助手(口径逐字对齐旧 App.vue @c46d098)
// ---------------------------------------------------------------------------

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 旧 formatStatDate(L3663):同年 M月D日;跨年 YYYY年M月D日;无效/空 —。 */
export function profileStatDate(raw: string): string {
  if (!raw) return '—'
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return '—'
  const now = new Date()
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

/** 旧 shortDuration(L2235):柱值/摘要短文案。 */
export function profileShortDuration(ms: number): string {
  const value = Number(ms) || 0
  if (value <= 0) return '0 分'
  if (value < 3_600_000) return `${Math.max(1, Math.round(value / 60_000))} 分`
  const hours = value / 3_600_000
  return hours < 10 ? `${hours.toFixed(1)} 时` : `${Math.round(hours)} 时`
}

/** 旧 compactDuration(L3393):周柱值,0 → 空串。 */
export function profileCompactDuration(ms: number): string {
  if (!ms) return ''
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes} 分`
  const hours = ms / 3_600_000
  return hours >= 10 ? `${Math.round(hours)} 时` : `${hours.toFixed(1)} 时`
}

/** 旧 formatBytes(L3401):存储快捷入口。 */
export function profileFormatBytes(bytes: number): string {
  const size = Number(bytes) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`
  if (size < 1024 ** 4) return `${(size / 1024 ** 3).toFixed(1)} GB`
  return `${(size / 1024 ** 4).toFixed(2)} TB`
}

/**
 * 旧 heatWeeks(L3612):周日开头补空位,按 7 切周;空数组 → []。
 * 元素 null = 补位空格(绘制时画空格子,不进语义/命中)。
 */
export function profileHeatWeeks(days: ProfileHeatDay[]): Array<Array<ProfileHeatDay | null>> {
  if (!Array.isArray(days) || days.length === 0) return []
  const lead = new Date(`${days[0].date}T00:00:00`).getDay()
  const safeLead = Number.isFinite(lead) ? Math.max(0, lead) : 0
  const cells: Array<ProfileHeatDay | null> = Array.from({ length: safeLead }, () => null)
  for (const day of days) cells.push(day)
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: Array<Array<ProfileHeatDay | null>> = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** 旧 heatLevel(L3634):0=0、<10min=1、<30min=2、<60min=3、否则 4。 */
export function profileHeatLevel(ms: number): number {
  if (!ms) return 0
  if (ms < 10 * 60_000) return 1
  if (ms < 30 * 60_000) return 2
  if (ms < 60 * 60_000) return 3
  return 4
}

/** 旧 heatTitle(L3642):`formatStatDate(date) · 时长(>0)/没读`。 */
export function profileHeatTitle(day: { date: string; ms: number }): string {
  const ms = Number(day?.ms) || 0
  return `${profileStatDate(str(day?.date))} · ${ms > 0 ? formatReadingDuration(ms) : '没读'}`
}

/** 旧热力 role=img aria-label:`近一年阅读热力，连续 N 天`。 */
export function profileHeatAria(streak: number): string {
  const v = Number(streak) || 0
  return `${PROFILE_HEAT_ARIA_PREFIX} ${v > 0 ? v : 0} 天`
}

/**
 * 柱高百分比(旧 statsBarHeight L3658 / hourBarHeight L3646 同口径):
 * `round(max(0,ms) / max(1,maxMs) * 100)`;不钳上界(与旧一致,
 * 调用方保证 ms ≤ maxMs;maxMs 缺省按 1 计)。
 */
export function profileBarPercent(ms: number, maxMs: number): number {
  const value = Math.max(0, Number(ms) || 0)
  const max = Math.max(1, Number(maxMs) || 0)
  return Math.round((value / max) * 100)
}

/** 旧 statsHours(L3626):24 补 0,非法归 0,负数归 0。 */
export function profileStatsHours(hours: unknown): number[] {
  const out = new Array<number>(24).fill(0)
  if (!Array.isArray(hours)) return out
  for (let i = 0; i < 24 && i < hours.length; i++) {
    const v = Number(hours[i]) || 0
    out[i] = v > 0 ? v : 0
  }
  return out
}

/** 旧 statsHoursMax(L3630):至少 1(柱高分母)。 */
export function profileStatsHoursMax(hours: number[]): number {
  let max = 0
  if (Array.isArray(hours)) {
    for (const v of hours) max = Math.max(max, Number(v) || 0)
  }
  return Math.max(1, max)
}

/** 旧 visibleStatsBooks(L3600):收起 slice(0,50);展开全给。 */
export function profileVisibleBooks(books: ProfileBook[], expanded: boolean): ProfileBook[] {
  const list = Array.isArray(books) ? books : []
  return expanded ? list.slice() : list.slice(0, PROFILE_RANK_LIMIT)
}

/** 旧 statsSessions(L3631):slice(0,8)。 */
export function profileSessionList(sessions: ProfileSession[] | undefined): ProfileSession[] {
  if (!Array.isArray(sessions)) return []
  return sessions.slice(0, PROFILE_SESSION_LIMIT)
}

/** 旧 statsStreak(L3632):非数/负 → 0。 */
export function profileStreak(stats: { streak?: unknown } | null | undefined): number {
  const v = Number(stats?.streak) || 0
  return v > 0 ? v : 0
}

/** 旧 last7TotalMs(L3607):reduce 求和,非法日归 0。 */
export function profileLast7TotalMs(days: ProfileDay[] | undefined): number {
  if (!Array.isArray(days)) return 0
  return days.reduce((sum, day) => sum + (Number(day?.ms) || 0), 0)
}

/** 周柱分母:max(1, 各日 ms 最大),与旧口径一致。 */
export function profileLast7MaxMs(days: ProfileDay[] | undefined): number {
  let max = 0
  if (Array.isArray(days)) {
    for (const day of days) max = Math.max(max, Number(day?.ms) || 0)
  }
  return Math.max(1, max)
}

/** 摘要 hint「日均可读」分母(旧 `Math.round(last7TotalMs/7)`)。 */
export function profileLast7DailyAvgMs(totalMs: number): number {
  const total = Number(totalMs) || 0
  return total > 0 ? Math.round(total / 7) : 0
}

/** 旧 sessionRange(L3650):`formatStatDate(start) HH:MM–HH:MM`;无效 → ''。 */
export function profileSessionRange(session: { start: string; end: string }): string {
  const s = new Date(str(session?.start))
  const e = new Date(str(session?.end))
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return ''
  return `${profileStatDate(str(session.start))} ${pad2(s.getHours())}:${pad2(s.getMinutes())}–${pad2(e.getHours())}:${pad2(e.getMinutes())}`
}

/** 旧时段列 title:`${hour} 点 ${ms>0?formatReadingDuration(ms):'没读'}`。 */
export function profileHourTitle(hour: number, ms: number): string {
  const value = Number(ms) || 0
  return `${hour} 点 ${value > 0 ? formatReadingDuration(value) : '没读'}`
}

/** 旧周柱 track title:原始 date + 时长(旧 `${day.date} ${formatReadingDuration(day.ms)}`)。 */
export function profileWeekTrackTitle(day: { date: string; ms: number }): string {
  return `${str(day?.date)} ${formatReadingDuration(Number(day?.ms) || 0)}`
}

/** 旧 stats-more aria-label(收起态:`展开其余 N 本`;展开态:`收起其余书目`)。 */
export function profileMoreAriaLabel(totalBooks: number, expanded: boolean): string {
  if (expanded) return '收起其余书目'
  const rest = Math.max(0, (Number(totalBooks) || 0) - PROFILE_RANK_LIMIT)
  return `展开其余 ${rest} 本`
}

/** 旧 stats-more 按钮文字(收起/展开)。 */
export function profileMoreText(expanded: boolean): string {
  return expanded ? '收起' : '展开'
}

/** 快捷入口四钮可见文字(旧 span+b 拼接;数字/单位齐备,语义 name 非空)。 */
export function profileShortcutNames(shortcuts: ProfileShortcuts): {
  sources: string
  storage: string
  search: string
  rss: string
} {
  const s = shortcuts ?? { sourcesCount: 0, storageBytes: 0, rssUnread: 0 }
  return {
    sources: `书源 ${num(s.sourcesCount)} 个`,
    storage: `存储 ${profileFormatBytes(s.storageBytes)}`,
    search: '搜索 找一本书',
    rss: `订阅 ${num(s.rssUnread)} 未读`,
  }
}

/** 摘要格语义名:标签+值+hint 拼接(恒非空;空 name 会使整帧语义中断)。 */
export function profileSummaryTileName(label: string, value: string, hint: string): string {
  return [label, value, hint]
    .map((part) => str(part).trim())
    .filter(Boolean)
    .join(' ')
}

/** 排行行语义名:书名+已删除+时长+占比·章节+最后阅读(恒非空)。 */
export function profileBookItemName(book: ProfileBook): string {
  const name = str(book?.name).trim() || '未命名'
  const duration = formatReadingDuration(num(book?.readMs))
  const deleted = book?.deleted === true ? '，已删除' : ''
  const percent = `${num(book?.percent)}%`
  const chapter = str(book?.chapterTitle).trim() || `第 ${num(book?.chapterIndex) + 1} 章`
  const lastRead = book?.lastReadAt ? `，最后阅读 ${profileStatDate(str(book.lastReadAt))}` : ''
  return `${name}${deleted}，${duration}，${percent} · ${chapter}${lastRead}`
}

/** 会话行语义名:书名+时长+时间范围+章节(恒非空)。 */
export function profileSessionItemName(session: ProfileSession): string {
  const name = str(session?.bookName).trim() || '未知书目'
  const duration = formatReadingDuration(num(session?.ms))
  const range = profileSessionRange(session)
  const chapter = str(session?.chapterTitle).trim()
  return `${name}，${duration}${range ? `，${range}` : ''}${chapter ? ` · ${chapter}` : ''}`
}
