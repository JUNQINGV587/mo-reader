// #t205b 生产 App 首页数据/动作映射（纯 TS，无 Vue/DOM/WebGL 依赖，可独立单测）。
// 口径来源：旧 App.vue 首页模板与 computed（greeting/readPrompt/todayLabel、stats 六字段、
// 计数 max(snapshot, real) 规则、shelfUpdateLabel/bookTimeShort/shelfProgress 结果透传）。
// 文案纯函数与 gpu-app-shell.ts 的 homeGreeting/homeReadPrompt/homeTodayLabel/homeShortDuration
// 保持等价（此处自带副本，避免单测包拉入渲染链）。
import type {
  GpuAppView,
  GpuHomeAction,
  GpuHomeBook,
  GpuHomeStats,
  GpuHomeView,
} from './gpu-app-shell'

// ---------------------------------------------------------------------------
// 输入类型（App.vue 组装；字段值沿用旧 App 的 computed 结果）
// ---------------------------------------------------------------------------

export interface HomeBindingsStats {
  todayMs: number
  streak?: number
  /** 打卡热力（{ms} 序列）；缺省按 0 处理 */
  heat?: Array<{ ms?: number }> | null
  /** 近 7 天（ms 序列）；倒数第二项为「昨天」 */
  last7Days?: Array<{ ms?: number }> | null
  totalMs?: number
  last30Ms?: number
}

export interface HomeBindingsBook {
  id: string
  name: string
  /** 封面地址；缺省/空串时壳层回退首字。 */
  coverUrl?: string
  /** 0 基当前章（progress?.chapterIndex）；继续卡「第 N+1 章」用 */
  chapterIndex?: number
  /** 最新章节标题（latestChapterTitle）→「更新 X」 */
  chapterLabel?: string
  totalChapterNum?: number
  /** bookTimeShort(book) 结果；空串表示无阅读时长 */
  timeLabel?: string
  /** shelfProgress(book)?.percent；null/缺省表示无进度 */
  percent?: number | null
  /** shelfUpdateLabel(book) 结果；空串表示无更新信息 */
  updateLabel?: string
}

export interface HomeBindingsInput {
  /** 首屏快照存在（initialHomeSnapshot !== null） */
  hasSnapshot: boolean
  /** 首屏真实数据已就绪（homeReady） */
  homeReady: boolean
  /** 笔记/订阅各自就绪标志（旧 homeNotesCount/homeRssUnread 口径） */
  notesReady?: boolean
  rssReady?: boolean
  /** 书架加载错误文本（shelfError） */
  shelfError?: string
  /** 真实书架书数 */
  shelfBookCount: number
  /** 快照计数（旧 max(real, snapshot) 规则用） */
  snapshotBookCount?: number
  snapshotRss?: number
  snapshotNotes?: number
  snapshotSources?: number
  /** 真实计数：订阅未读 / 笔记条数 / 书源个数 */
  rssUnread?: number
  notesCount?: number
  sourcesCount?: number
  /** 接着读（continueBook computed 结果；无则 null） */
  continueBook?: HomeBindingsBook | null
  /** 书架有更新（shelfSortedBooks.slice(0, 3)） */
  updatesBooks?: HomeBindingsBook[]
  /** 阅读统计（stats ref；未加载为 null） */
  stats?: HomeBindingsStats | null
  /** greeting/readPrompt/todayLabel 的时间来源（缺省 new Date()；单测可注入） */
  now?: Date
}

// ---------------------------------------------------------------------------
// 文案纯函数（与旧 App.vue :282-299 及 gpu-app-shell 同名函数等价）
// ---------------------------------------------------------------------------

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function homeGreeting(now: Date = new Date()): string {
  const hour = now.getHours()
  if (hour < 6) return '夜深了'
  if (hour < 11) return '早上好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}

export function homeReadPrompt(now: Date = new Date()): string {
  const hour = now.getHours()
  if (hour >= 18 || hour < 2) return '今晚读点什么'
  return '今天读点什么'
}

export function homeTodayLabel(now: Date = new Date()): string {
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAYS[now.getDay()]}`
}

/**
 * 与旧 App shortDuration（App.vue）逐值一致（#t205b-fix2 B1 修正）：
 * <=0 → '0 分'；<1h → 取整分钟且至少 1（1–29 秒也是 '1 分'；59.5–60 分钟 round 到 '60 分'，
 * 仍走「分」分支）；≥1h 且 <10h → 一位小数；≥10h → 四舍五入整小时。
 * 与 gpu-app-shell.ts homeShortDuration 同口径（壳层内部副本不可改，此处对齐旧 App 公式）。
 */
export function homeShortDuration(ms: number): string {
  const value = Number(ms) || 0
  if (value <= 0) return '0 分'
  if (value < 60 * 60 * 1000) return `${Math.max(1, Math.round(value / 60000))} 分`
  const hours = value / 3600000
  return hours < 10 ? `${hours.toFixed(1)} 时` : `${Math.round(hours)} 时`
}

/**
 * #t205b-fix2 B2：顶栏版本胶囊展示标签，与旧顶栏 `v{{ version }}` 口径一致：
 * trim 后非空返回 `v${trimmed}`；空/空白返回 ''（gpu-app-shell 仅在 version 非空时绘制胶囊）。
 * 约定（卡 §3.3）：数据源（App 的 version ref）必须是裸版本号（如 '0.3.0'、'e2e-mock'）；
 * 本函数按旧模板恒加 `v` 前缀，传入已带 v 的值会得到双前缀。只做展示层前缀，不改 version 数据源/存储。
 */
export function homeVersionLabel(version: string): string {
  const trimmed = `${version ?? ''}`.trim()
  if (!trimmed) return ''
  return `v${trimmed}`
}

// ---------------------------------------------------------------------------
// 阶段与映射
// ---------------------------------------------------------------------------

/**
 * 阶段规则（卡 §3.A）：
 * - 有快照或 homeReady 数据 → ready（快照先行，真实数据随后覆盖）；
 * - homeReady 且书架 0 本 → empty；
 * - 无数据且 shelfError 非空 → error（错误文案）；
 * - 其余（首屏加载中）→ loading。
 */
function resolvePhase(input: HomeBindingsInput): { phase: GpuHomeView['phase']; error?: string } {
  const hasData = input.hasSnapshot || input.homeReady
  if (!hasData) {
    const error = (input.shelfError ?? '').trim()
    if (error) return { phase: 'error', error }
    return { phase: 'loading' }
  }
  if (input.homeReady && input.shelfBookCount === 0) return { phase: 'empty' }
  return { phase: 'ready' }
}

/** 旧 max(real, snapshot) 规则：就绪取真实值；未就绪（快照期）取二者较大。 */
function maxCount(real: number, ready: boolean, snapshot?: number): number {
  return ready ? real : Math.max(real, snapshot ?? 0)
}

function buildStats(stats: HomeBindingsStats | null | undefined): GpuHomeStats | null {
  if (!stats) return null
  const last7 = Array.isArray(stats.last7Days) ? stats.last7Days : []
  const yesterdayMs = last7.length >= 2 ? Number(last7[last7.length - 2]?.ms) || 0 : 0
  const heat = Array.isArray(stats.heat) ? stats.heat : []
  const heatDays = heat.filter((day) => Number(day?.ms) > 0).length
  const streak = Number(stats.streak) || 0
  return {
    today: homeShortDuration(Number(stats.todayMs) || 0),
    // 旧 todayDelta computed 口径：!stats→'正在统计'（此处 stats 必非 null）；昨天<=0→'昨天没读'
    todayDelta: yesterdayMs <= 0 ? '昨天没读' : `昨天 ${homeShortDuration(yesterdayMs)}`,
    streak: `${streak} 天`,
    streakFootnote: `累计 ${heatDays} 天有记录`,
    total: homeShortDuration(Number(stats.totalMs) || 0),
    totalFootnote: `近 30 天 ${homeShortDuration(Number(stats.last30Ms) || 0)}`,
  }
}

function toContinueBook(book: HomeBindingsBook): GpuHomeBook {
  const cover = (book.coverUrl ?? '').trim()
  return {
    id: book.id,
    name: book.name,
    ...(cover ? { coverUrl: cover } : {}),
    chapterIndex: Number(book.chapterIndex ?? 0),
    timeLabel: (book.timeLabel ?? '').trim() || '刚开始读',
    percent: Number(book.percent ?? 0) || 0,
  }
}

function toUpdateBook(book: HomeBindingsBook): GpuHomeBook {
  // 有意不设 chapterIndex：壳层 homeUpdateLabel 无 chapterLabel 时会回退「更新 N 章」
  // （N=round(chapterIndex)），与旧 shelfUpdateLabel 的「更新 totalChapterNum 章」口径不同；
  // 留空 chapterIndex 让壳层落到 updateLabel，保持旧文案。
  const timeLabel = (book.timeLabel ?? '').trim()
  const cover = (book.coverUrl ?? '').trim()
  return {
    id: book.id,
    name: book.name,
    ...(cover ? { coverUrl: cover } : {}),
    chapterLabel: (book.chapterLabel ?? '').trim() || undefined,
    updateLabel: (book.updateLabel ?? '').trim() || '本地书',
    ...(timeLabel ? { timeLabel } : {}),
    percent: Number(book.percent ?? 0) || 0,
  }
}

/** 组装壳层首页视图（纯函数；now 可注入以便单测固定时间文案）。 */
export function buildHomeView(input: HomeBindingsInput): GpuHomeView {
  const now = input.now ?? new Date()
  const { phase, error } = resolvePhase(input)
  const view: GpuHomeView = {
    phase,
    todayLabel: homeTodayLabel(now),
    greeting: homeGreeting(now),
    readPrompt: homeReadPrompt(now),
    continueBook: input.continueBook ? toContinueBook(input.continueBook) : null,
    updates: (input.updatesBooks ?? []).map(toUpdateBook),
    shelfCount: maxCount(input.shelfBookCount, input.homeReady, input.snapshotBookCount),
    stats: buildStats(input.stats),
    links: {
      rssUnread: maxCount(input.rssUnread ?? 0, Boolean(input.rssReady), input.snapshotRss),
      notesCount: maxCount(input.notesCount ?? 0, Boolean(input.notesReady), input.snapshotNotes),
      sourcesCount: maxCount(input.sourcesCount ?? 0, input.homeReady, input.snapshotSources),
    },
  }
  if (error) view.error = error
  return view
}

// ---------------------------------------------------------------------------
// 动作映射
// ---------------------------------------------------------------------------

export type HomeActionTarget =
  | { kind: 'continue'; bookId: string }
  | { kind: 'open-book'; bookId: string }
  | { kind: 'navigate'; view: GpuAppView }
  | { kind: 'refresh' }

/**
 * 首页动作 → App 处理指令（卡 §3.A 动作表）：
 * continue→继续阅读；book→按 bookId 打开；stats/notes→profile；all-books→shelf；
 * rss→rss；sources/empty-sources→sources；retry→刷新。
 */
export function mapHomeAction(action: GpuHomeAction, bookId?: string): HomeActionTarget {
  switch (action) {
    case 'continue':
      return { kind: 'continue', bookId: (bookId ?? '').trim() }
    case 'book':
      return { kind: 'open-book', bookId: (bookId ?? '').trim() }
    case 'stats':
    case 'notes':
      return { kind: 'navigate', view: 'profile' }
    case 'all-books':
      return { kind: 'navigate', view: 'shelf' }
    case 'rss':
      return { kind: 'navigate', view: 'rss' }
    case 'sources':
    case 'empty-sources':
      return { kind: 'navigate', view: 'sources' }
    case 'retry':
      return { kind: 'refresh' }
    default:
      return { kind: 'refresh' }
  }
}

/** 顶栏状态文案（旧 header `{{statusAlert||status||(busy?'加载中…':'')}}` 口径）。 */
export function homeShellStatus(busy: boolean, status: string, statusAlert: string): string {
  const text = `${statusAlert ?? ''}`.trim() || `${status ?? ''}`.trim()
  if (text) return text
  return busy ? '加载中…' : ''
}
