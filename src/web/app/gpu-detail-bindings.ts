/**
 * GPU 详情页纯函数与视图类型(卡 t207a,规格 #194 #207 第一张卡)。
 *
 * 本文件只做纯计算:不 import DOM / WebGL / Vue。可见绘制与命中在
 * gpu-app-shell.ts 的 detail 路由分支;动作上抛经 GpuAppShellOptions.onDetailAction。
 *
 * 旧 DOM 口径对照(App.vue 详情模板,禁改仅参照):
 * - hero 操作文案 read-start:isPdfReadable ? (hasPdfProgress ? '继续原版' : '原版阅读')
 *   : (progress ? '继续阅读' : '开始阅读');
 * - meta 行:`作者 · 分类` + 评分;第二行 `来源 · N 章 · 字数` + 状态标签 +
 *   已在书架(仅书架内) + PDF · 原版(PDF 书);
 * - readtime:`累计 <时长>` + `最后阅读 <日期>`(readMs/updatedAt 任一存在才显示);
 * - 更多菜单四项:模拟阅读 / 缓存 20 章(缓存中…) / 导出 TXT(导出中…) / 导出 EPUB(导出中…);
 * - 目录:标题 + `共 N 章`、当前章 aria-current=page、卷标记行不可点、
 *   分页(查看全部 N 章 / 加载更多 还有 N 章)、toc-loading、chapter-error + 重试;
 * - 底栏:书名 + (第 N 章 · 已读 X% | 还没开始) + 继续阅读按钮。
 *
 * 动作命名说明:导出动作本卡用 'export-txt'/'export-epub'(语义直白);
 * 旧 DOM 的 testid 是 detail-export-start(按钮承载两种格式),接线卡(后续)做映射。
 */

// ---------------------------------------------------------------------------
// 视图类型(全字段可选,缺省安全;宿主只传得到的部分)
// ---------------------------------------------------------------------------

export type GpuDetailPhase = 'loading' | 'ready' | 'empty' | 'error'

export interface GpuDetailProgress {
  /** 已读百分比 0–100。 */
  percent?: number
  chapterTitle?: string
  /** 当前章在目录中的绝对索引(与 tocCurrentIndex 同口径)。 */
  chapterIndex?: number
}

export interface GpuDetailBook {
  id?: string
  name: string
  author?: string
  /** 分类(旧 DOM kind,缺省 '小说')。 */
  category?: string
  /** 评分文本(旧 DOM rating,空则不画)。 */
  rating?: string
  originName?: string
  /** 章节数(旧 DOM chapters.length || totalChapterNum || '…');缺省画 '…'。 */
  chapterCount?: number
  wordCount?: string
  /** 状态标签(旧 DOM bookStatus 文本)。 */
  statusLabel?: string
  coverUrl?: string
  intro?: string
  /** 已在书架(旧 DOM currentBook.id 存在 → 显示「已在书架」标签)。 */
  inShelf?: boolean
  /** PDF 书(旧 DOM isPdfBook → 显示「PDF · 原版」标签)。 */
  isPdf?: boolean
  /** PDF 原版可读(read-text 按钮显示、read-start 走原版口径)。 */
  isPdfReadable?: boolean
  /** 已有 PDF 阅读进度(read-start 文案「继续原版」vs「原版阅读」)。 */
  hasPdfProgress?: boolean
  /** 累计阅读毫秒(readtime)。 */
  readMs?: number
  /** 最后阅读时间戳(ms;场景内格式化为「M月D日」)。 */
  lastReadAt?: number
  /** 最后阅读文本(宿主已格式化时直传;优先于 lastReadAt)。 */
  lastReadLabel?: string
  simulateEnabled?: boolean
  simulatedChapters?: number
  /** 本地来源(不显示「换源」)。 */
  isLocal?: boolean
  progress?: GpuDetailProgress | null
}

export interface GpuDetailChapter {
  id: string
  title: string
  /** 卷标记行(不可点、无章节节点)。 */
  isVolume?: boolean
}

export interface GpuDetailView {
  /** 缺省 'ready'。 */
  phase?: GpuDetailPhase
  /** phase='error' 时的可读文案。 */
  error?: string
  /** phase='ready' 时的书;缺省按空态处理。 */
  book?: GpuDetailBook | null
  toc?: GpuDetailChapter[]
  /** 目录已加载页数(× DETAIL_PAGE_SIZE = 已显示行数;宿主回声优先)。 */
  tocLoadedPages?: number
  /** 目录展开全部(宿主回声优先)。 */
  tocExpanded?: boolean
  /** 当前章绝对索引(aria-current=page 口径)。 */
  tocCurrentIndex?: number
  tocLoading?: boolean
  tocError?: string
  /** 全局忙(所有动作禁用)。 */
  busy?: boolean
  /** 按动作禁用(如 cache-book / retry-chapters / export-*)。 */
  busyActions?: string[]
}

/**
 * 详情动作(上抛 onDetailAction)。命名稳定,改动需同步 e2e 断言与接线卡:
 * - read-start / read-text / add-shelf / switch-source:hero 主操作;
 * - simulate / cache-book / export-txt / export-epub:更多菜单四项;
 * - open-files:顶栏「文件」;
 * - open-chapter:目录章节行,payload=JSON.stringify({id,index})(GpuDetailChapterPayload);
 * - toc-more / toc-expand:目录分页(场景内乐观推进本地页数/展开态,再上抛);
 * - retry-chapters:目录错误卡重试;
 * - intro-toggle:简介开合(场景内本地开合,同时上抛);
 * - back:顶栏返回(宿主决定去向);nav-shelf:回书架(宿主侧导航);
 * - retry-detail:详情加载失败/空态重试。
 */
export type GpuDetailAction =
  | 'read-start'
  | 'read-text'
  | 'add-shelf'
  | 'switch-source'
  | 'simulate'
  | 'cache-book'
  | 'export-txt'
  | 'export-epub'
  | 'open-files'
  | 'open-chapter'
  | 'toc-more'
  | 'toc-expand'
  | 'toc-load-more'
  | 'retry-chapters'
  | 'intro-toggle'
  | 'back'
  | 'nav-shelf'
  | 'retry-detail'

/** open-chapter 动作 payload 结构(序列化后上抛)。 */
export interface GpuDetailChapterPayload {
  id: string
  index: number
}

/** 目录搜索原生输入字段 id(场景镜像 tocQueryMirror;mount 层接 NativeInputLayer)。 */
export const DETAIL_TOC_SMART_FIELD = 'detail-toc-smart'

/** 目录每页行数(旧 DOM 分页口径)。 */
export const DETAIL_PAGE_SIZE = 20

// ---------------------------------------------------------------------------
// 纯函数
// ---------------------------------------------------------------------------

/** 视图归一:全字段补安全缺省(宿主传 null/undefined 也不崩)。 */
export function normalizeDetailView(view: GpuDetailView | null | undefined): GpuDetailView {
  const v = view ?? {}
  return {
    phase: v.phase ?? 'ready',
    error: v.error ?? '',
    book: v.book ?? null,
    toc: Array.isArray(v.toc) ? v.toc : [],
    tocLoadedPages: typeof v.tocLoadedPages === 'number' && v.tocLoadedPages >= 1 ? Math.floor(v.tocLoadedPages) : 1,
    tocExpanded: !!v.tocExpanded,
    tocCurrentIndex: typeof v.tocCurrentIndex === 'number' ? v.tocCurrentIndex : undefined,
    tocLoading: !!v.tocLoading,
    tocError: v.tocError ?? '',
    busy: !!v.busy,
    busyActions: Array.isArray(v.busyActions) ? v.busyActions : [],
  }
}

/** 动作禁用判定:全局 busy 或 busyActions 点名该动作。 */
export function detailActionBusy(view: GpuDetailView | null | undefined, action: string): boolean {
  const v = view ?? null
  if (!v) return false
  if (v.busy) return true
  return Array.isArray(v.busyActions) && v.busyActions.includes(action)
}

/** read-start 文案(旧 DOM 口径,见文件头)。 */
export function detailReadStartLabel(book: GpuDetailBook): string {
  if (book.isPdfReadable) return book.hasPdfProgress ? '继续原版' : '原版阅读'
  return book.progress ? '继续阅读' : '开始阅读'
}

/** meta 第一行:`作者 · 分类`(评分单独画芯片)。 */
export function detailMeta1Label(book: GpuDetailBook): string {
  return `${book.author || '未知作者'} · ${book.category || '小说'}`
}

/** meta 第二行:`来源 · N 章 · 字数`(字数缺省省略;章节数缺省 '…')。 */
export function detailMeta2Label(book: GpuDetailBook): string {
  const parts = [book.originName || '—', `${book.chapterCount ?? '…'} 章`]
  if (book.wordCount) parts.push(book.wordCount)
  return parts.join(' · ')
}

/**
 * 标签行(旧 DOM mo-tag 序列):状态标签、已在书架(仅书架内)、PDF · 原版(PDF 书)。
 * 返回 [{id,text}],id 供语义节点固定命名。
 */
export function detailPills(book: GpuDetailBook): Array<{ id: string; text: string }> {
  const pills: Array<{ id: string; text: string }> = []
  if (book.statusLabel) pills.push({ id: 'detail-status-tag', text: book.statusLabel })
  if (book.inShelf) pills.push({ id: 'detail-in-shelf', text: '已在书架' })
  if (book.isPdf) pills.push({ id: 'pdf-tag', text: 'PDF · 原版' })
  return pills
}

/** formatReadingDuration 纯函数副本(src/core 禁 import;口径逐行对齐 stats.ts)。 */
export function detailFormatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分'
  if (ms < 60_000) return '<1 分'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} 分`
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
}

/** formatStatDate 纯函数副本(App.vue 口径:本年「M月D日」,跨年「Y年M月D日」;空/NaN→'—')。 */
export function detailFormatStatDate(value: number | string | undefined, now?: number): string {
  if (value === undefined || value === null || value === '') return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const nowDate = now === undefined ? new Date() : new Date(now)
  const prefix = date.getFullYear() === nowDate.getFullYear() ? '' : `${date.getFullYear()}年`
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日`
}

/** readtime 文本:`累计 <时长>` + `最后阅读 <日期>`(两者皆无 → null,不显示)。 */
export function detailReadtimeLabel(book: GpuDetailBook, now?: number): string | null {
  const hasReadMs = typeof book.readMs === 'number' && book.readMs > 0
  const hasLast = book.lastReadLabel != null && book.lastReadLabel !== '' || (typeof book.lastReadAt === 'number' && book.lastReadAt > 0)
  if (!hasReadMs && !hasLast) return null
  const parts: string[] = []
  if (hasReadMs) parts.push(`累计 ${detailFormatDuration(book.readMs as number)}`)
  if (hasLast) {
    const label = book.lastReadLabel || detailFormatStatDate(book.lastReadAt, now)
    parts.push(`最后阅读 ${label}`)
  }
  return parts.join(' · ')
}

/** 底栏副文案:progress ? `第 N 章 · 已读 X%` : '还没开始'。 */
export function detailDockLabel(book: GpuDetailBook): string {
  const p = book.progress
  if (!p) return '还没开始'
  const idx = typeof p.chapterIndex === 'number' ? p.chapterIndex : 0
  const pct = typeof p.percent === 'number' ? p.percent : 0
  return `第 ${idx + 1} 章 · 已读 ${pct}%`
}

/** 进度文本:`已读 X%` + 章节名(chapterTitle 优先,缺省「第 N 章」);无进度 → null。 */
export function detailProgressText(book: GpuDetailBook): string | null {
  const p = book.progress
  if (!p) return null
  const pct = typeof p.percent === 'number' ? p.percent : 0
  const chapterText = p.chapterTitle || `第 ${(typeof p.chapterIndex === 'number' ? p.chapterIndex : 0) + 1} 章`
  return `已读 ${pct}% · ${chapterText}`
}

export interface DetailTocRow {
  /** 章节 id(节点命名 detail-chapter-<key>;空 id 回退索引)。 */
  key: string
  title: string
  isVolume: boolean
  /** 在未过滤 chapters 中的绝对索引(open-chapter payload、当前章判定)。 */
  index: number
  current: boolean
}

export interface DetailTocPage {
  rows: DetailTocRow[]
  /** 未过滤总章数。 */
  total: number
  /** 本次可见行数(过滤后分页)。 */
  shown: number
  /** 过滤后还有未显示的行。 */
  hasMore: boolean
}

/**
 * 目录分页纯函数(旧 DOM tocRows/tocLoadedPages/tocFilter 口径):
 * query 非空 → 按标题子串过滤(卷行同样参与过滤);否则全量。
 * 行数恒为 loadedPages × pageSize(旧 DOM filteredChapters 口径:「查看全部」只切
 * 按钮形态不放开全部,「加载更多」逐页递增 loadedPages);expanded 只影响按钮形态
 * 与 meta「已显示」后缀(见 gpu-app-shell.ts 几何)。
 * current = 非卷行且绝对索引 === currentIndex。
 */
export function detailTocPage(input: {
  chapters?: GpuDetailChapter[]
  loadedPages?: number
  expanded?: boolean
  pageSize?: number
  query?: string
  currentIndex?: number
}): DetailTocPage {
  const chapters = Array.isArray(input.chapters) ? input.chapters : []
  const total = chapters.length
  const q = (input.query ?? '').trim()
  const withIdx = chapters
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !q || c.title.includes(q))
  const pageSize = input.pageSize && input.pageSize > 0 ? input.pageSize : DETAIL_PAGE_SIZE
  const pages = Math.max(1, Math.floor(input.loadedPages ?? 1))
  const visible = Math.min(withIdx.length, pages * pageSize)
  const rows: DetailTocRow[] = withIdx.slice(0, visible).map(({ c, i }) => ({
    key: c.id || String(i),
    title: c.title,
    isVolume: !!c.isVolume,
    index: i,
    current: !c.isVolume && input.currentIndex !== undefined && i === input.currentIndex,
  }))
  return { rows, total, shown: visible, hasMore: visible < withIdx.length }
}
