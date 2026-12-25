/**
 * #194/t210a GPU 订阅(RSS)路由绑定纯函数(#t210a 卡 §交付)。
 *
 * 定位同 gpu-sources-bindings.ts:视图模型归一、选项常量、派生纯函数、
 * 文案、布局纯函数、payload 构造、字段事件口径、模态字段门控。
 * 不 import 任何 DOM/渲染模块(双端可用:node 单测 ESM + 浏览器 IIFE)。
 *
 * 旧 DOM 参照(src/web/app/App.vue 订阅路由,只读):
 * - 状态与 computed(L390–435、L8696–8945):rssGroupNames/rssVisibleSources/
 *   rssVisibleArticles/rssUnreadCount 的过滤排序口径逐字对齐;
 * - 三弹层(导入/文章/编辑)与 StatePanel 空态文案逐字对齐。
 * 派生函数与 src/core/rss/library.ts(filterRssArticles/rssGroups/
 * normalizeRssGroup)语义一致,但自带实现不跨端引用(core 目录禁改)。
 */

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

/** 布局矩形(绑定层自带,不依赖 render 模块)。 */
export interface RssRect {
  x: number
  y: number
  width: number
  height: number
}

/** 文章筛选(旧 v-model rssFilter;core RssArticleFilter 同口径)。 */
export type RssArticleFilter = 'all' | 'unread' | 'read' | 'favorite'
/** 文章排序(旧 v-model rssSort;core RssArticleSort 同口径)。 */
export type RssArticleSort = 'newest' | 'oldest' | 'unread'
/** 订阅源排序(旧 v-model rssSourceSort)。 */
export type RssSourceSort = 'updated' | 'name' | 'unread'

/** 订阅源条目(旧 rssSources 元素;字段全可选,缺省安全)。 */
export interface GpuRssSource {
  id?: string
  sourceName?: string
  sourceGroup?: string
  sourceUrl?: string
  enabled?: boolean
  unreadCount?: number
  articleCount?: number
  updatedAt?: string
  articles?: GpuRssArticle[]
}

/** 文章条目(旧 rssArticles 元素;字段全可选)。 */
export interface GpuRssArticle {
  id?: string
  title?: string
  link?: string
  date?: string
  summary?: string
  author?: string
  read?: boolean
  favorite?: boolean
  content?: string
}

/** 编辑弹层数据(rssEdit;null=关)。 */
export interface GpuRssEditorView {
  id?: string
  sourceName?: string
  sourceGroup?: string
  sourceUrl?: string
  enabled?: boolean
  error?: string
}

/** 导入弹层(rssImportOpen + rssImportText + rssMessage)。 */
export interface GpuRssImportSheetView {
  open?: boolean
  text?: string
  message?: string
}

/** 文章弹层(article + rssArticleLoading + rssArticleError;
 *  article=弹层正在展示的条目,宿主点开的文章回填,旧 article ref)。 */
export interface GpuRssArticleSheetView {
  open?: boolean
  loading?: boolean
  error?: string
  article?: GpuRssArticle | null
}

/** 订阅路由视图(宿主 push 的完整快照;全字段可选)。 */
export interface GpuRssView {
  sources?: GpuRssSource[]
  /** 当前选中订阅源 id(null=未选;文章区走占位)。 */
  activeSourceId?: string | null
  /** 当前选中源的文章列表(宿主已解析)。 */
  articles?: GpuRssArticle[]
  /** 当前源 feed 标题(空回退 sourceName)。 */
  feedTitle?: string
  /** 分组过滤(''=全部;'未分组'=normalizeRssGroup 为空的源)。 */
  group?: string
  /** 订阅源/文章搜索词。 */
  query?: string
  sourceSort?: RssSourceSort
  filter?: RssArticleFilter
  sort?: RssArticleSort
  /** 分组管理面板开关(旧 rssGroupPanel)。 */
  groupPanelOpen?: boolean
  /** 分组改名草稿(组名 → 输入值;旧 rssGroupDraft)。 */
  groupDrafts?: Record<string, string>
  importSheet?: GpuRssImportSheetView
  articleSheet?: GpuRssArticleSheetView
  /** 编辑弹层(null=关;旧 rssEdit)。 */
  editor?: GpuRssEditorView | null
  /** 全局消息行(旧 rssMessage)。 */
  message?: string
  /** 刷新中(旧 rssBusy;刷新全部钮禁用+「刷新中…」)。 */
  busy?: boolean
}

/** normalizeRssView 产物:全字段必填、类型安全。 */
export interface NormalizedRssView {
  sources: GpuRssSource[]
  activeSourceId: string | null
  articles: GpuRssArticle[]
  feedTitle: string
  group: string
  query: string
  sourceSort: RssSourceSort
  filter: RssArticleFilter
  sort: RssArticleSort
  groupPanelOpen: boolean
  groupDrafts: Record<string, string>
  importSheet: { open: boolean; text: string; message: string }
  articleSheet: { open: boolean; loading: boolean; error: string; article: GpuRssArticle | null }
  editor: GpuRssEditorView | null
  message: string
  busy: boolean
}

/** 订阅路由动作(全部 rss- 前缀;payload 见各 payload 构造器)。 */
export type RssAction =
  | 'rss-refresh-all'
  | 'rss-group-toggle'
  | 'rss-open-import'
  | 'rss-import-close'
  | 'rss-group-select'
  | 'rss-search'
  | 'rss-source-sort'
  | 'rss-group-draft'
  | 'rss-group-rename'
  | 'rss-open-source'
  | 'rss-toggle-enabled'
  | 'rss-edit-open'
  | 'rss-remove'
  | 'rss-mark-all-read'
  | 'rss-filter'
  | 'rss-sort'
  | 'rss-article-open'
  | 'rss-article-favorite'
  | 'rss-article-close'
  | 'rss-article-retry'
  | 'rss-import-text'
  | 'rss-import-file'
  | 'rss-import-submit'
  | 'rss-edit-name'
  | 'rss-edit-group'
  | 'rss-edit-url'
  | 'rss-edit-enabled'
  | 'rss-edit-save'
  | 'rss-edit-cancel'
  | 'rss-placeholder-import'

/** 宿主回调别名(壳选项 onRssAction 用)。 */
export type GpuRssAction = RssAction

// ---------------------------------------------------------------------------
// 字段 id 常量(原生输入层 fieldId;E2E 语义节点/字段共用)
// ---------------------------------------------------------------------------

export const RSS_SEARCH_FIELD = 'rss-search'
export const RSS_SOURCE_SORT_FIELD = 'rss-source-sort'
/** 分组草稿输入前缀(完整 id=前缀+组名)。 */
export const RSS_GROUP_DRAFT_PREFIX = 'rss-group-draft-'
export const RSS_FILTER_FIELD = 'rss-filter'
export const RSS_SORT_FIELD = 'rss-sort'
export const RSS_IMPORT_TEXT_FIELD = 'rss-import-text'
export const RSS_EDIT_NAME_FIELD = 'rss-edit-name'
export const RSS_EDIT_GROUP_FIELD = 'rss-edit-group'
export const RSS_EDIT_URL_FIELD = 'rss-edit-url'
export const RSS_EDIT_ENABLED_FIELD = 'rss-edit-enabled'

// ---------------------------------------------------------------------------
// 选项常量(逐字对齐旧 App.vue select options)
// ---------------------------------------------------------------------------

export const RSS_SOURCE_SORT_OPTIONS: Array<{ value: RssSourceSort; label: string }> = [
  { value: 'updated', label: '按更新时间' },
  { value: 'name', label: '按名称' },
  { value: 'unread', label: '按未读数' },
]

export const RSS_FILTER_OPTIONS: Array<{ value: RssArticleFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'unread', label: '未读' },
  { value: 'favorite', label: '收藏' },
  { value: 'read', label: '已读' },
]

export const RSS_SORT_OPTIONS: Array<{ value: RssArticleSort; label: string }> = [
  { value: 'newest', label: '最新在前' },
  { value: 'oldest', label: '最早在前' },
  { value: 'unread', label: '未读优先' },
]

export const RSS_SOURCE_SORT_FALLBACK: RssSourceSort = 'updated'
export const RSS_FILTER_FALLBACK: RssArticleFilter = 'all'
export const RSS_SORT_FALLBACK: RssArticleSort = 'newest'

// ---------------------------------------------------------------------------
// 归一
// ---------------------------------------------------------------------------

export function normalizeRssSourceSort(v: unknown): RssSourceSort {
  return v === 'name' || v === 'unread' || v === 'updated' ? v : RSS_SOURCE_SORT_FALLBACK
}

export function normalizeRssFilter(v: unknown): RssArticleFilter {
  return v === 'unread' || v === 'read' || v === 'favorite' || v === 'all' ? v : RSS_FILTER_FALLBACK
}

export function normalizeRssSort(v: unknown): RssArticleSort {
  return v === 'oldest' || v === 'unread' || v === 'newest' ? v : RSS_SORT_FALLBACK
}

/** 旧 normalizeRssGroup:字符串 trim 后截 40;非串归空。 */
export function normalizeRssGroup(v: unknown): string {
  return typeof v === 'string' ? v.trim().slice(0, 40) : ''
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** 订阅路由视图归一:全字段缺省安全;非法类型归默认;null/undefined 入参安全。 */
export function normalizeRssView(input: GpuRssView | null | undefined): NormalizedRssView {
  const v = input && typeof input === 'object' ? input : {}
  const drafts: Record<string, string> = {}
  const rawDrafts = v.groupDrafts
  if (rawDrafts && typeof rawDrafts === 'object') {
    for (const [k, val] of Object.entries(rawDrafts)) drafts[k] = str(val)
  }
  const is = v.importSheet && typeof v.importSheet === 'object' ? v.importSheet : {}
  const as = v.articleSheet && typeof v.articleSheet === 'object' ? v.articleSheet : {}
  const ed = v.editor && typeof v.editor === 'object' ? v.editor : null
  return {
    sources: Array.isArray(v.sources) ? v.sources : [],
    activeSourceId: typeof v.activeSourceId === 'string' && v.activeSourceId !== '' ? v.activeSourceId : null,
    articles: Array.isArray(v.articles) ? v.articles : [],
    feedTitle: str(v.feedTitle),
    group: typeof v.group === 'string' ? v.group : '',
    query: str(v.query),
    sourceSort: normalizeRssSourceSort(v.sourceSort),
    filter: normalizeRssFilter(v.filter),
    sort: normalizeRssSort(v.sort),
    groupPanelOpen: v.groupPanelOpen === true,
    groupDrafts: drafts,
    importSheet: { open: is.open === true, text: str(is.text), message: str(is.message) },
    articleSheet: {
      open: as.open === true,
      loading: as.loading === true,
      error: str(as.error),
      article: as.article && typeof as.article === 'object' ? as.article : null,
    },
    editor: ed
      ? {
          id: str(ed.id),
          sourceName: str(ed.sourceName),
          sourceGroup: str(ed.sourceGroup),
          sourceUrl: str(ed.sourceUrl),
          enabled: ed.enabled !== false,
          error: str(ed.error),
        }
      : null,
    message: str(v.message),
    busy: v.busy === true,
  }
}

// ---------------------------------------------------------------------------
// 派生纯函数(对齐旧 App.vue computed / src/core/rss/library.ts)
// ---------------------------------------------------------------------------

/** 旧 rssGroups(sources):非空分组名去重 + zh 排序。 */
export function rssGroupNames(sources: GpuRssSource[]): string[] {
  const set = new Set<string>()
  for (const s of Array.isArray(sources) ? sources : []) {
    const g = normalizeRssGroup(s?.sourceGroup)
    if (g) set.add(g)
  }
  return Array.from(set).sort((a, b) => String(a).localeCompare(String(b), 'zh'))
}

/** 旧 rssSourceUnread:unreadCount 数字优先;否则 articles 未读数;缺省 0。 */
export function rssSourceUnread(source: GpuRssSource | null | undefined): number {
  if (!source || typeof source !== 'object') return 0
  if (typeof source.unreadCount === 'number' && Number.isFinite(source.unreadCount)) return source.unreadCount
  const articles = Array.isArray(source.articles) ? source.articles : []
  return articles.filter((a) => a?.read !== true).length
}

/** 旧 rssUnreadCount(无选中源时):逐源未读求和。 */
export function rssTotalUnread(sources: GpuRssSource[]): number {
  return (Array.isArray(sources) ? sources : []).reduce((sum, s) => sum + rssSourceUnread(s), 0)
}

/**
 * 旧 rssVisibleSources:分组过滤 + 搜索 + 三排序。
 * group=''→全部;'未分组'→normalizeRssGroup 为空的源;其余按组名(trim 后)匹配。
 * query=trim().toLowerCase(),匹配 `${sourceName} ${group} ${sourceUrl}`.toLowerCase()。
 * sort: name→String.localeCompare(zh);unread→未读数降序;缺省→updatedAt 降序。
 */
export function rssVisibleSources(
  sources: GpuRssSource[],
  opts: { group?: string; query?: string; sort?: RssSourceSort } = {},
): GpuRssSource[] {
  const group = typeof opts.group === 'string' ? opts.group.trim() : ''
  const query = (typeof opts.query === 'string' ? opts.query : '').trim().toLowerCase()
  const sort = normalizeRssSourceSort(opts.sort)
  const list = (Array.isArray(sources) ? sources : []).filter((s) => {
    const g = normalizeRssGroup(s?.sourceGroup)
    if (group && group !== '未分组') {
      if (g !== group) return false
    } else if (group === '未分组') {
      if (g !== '') return false
    }
    if (query) {
      const hay = `${str(s?.sourceName)} ${g} ${str(s?.sourceUrl)}`.toLowerCase()
      if (!hay.includes(query)) return false
    }
    return true
  })
  const sorted = [...list]
  if (sort === 'name') {
    sorted.sort((a, b) => String(str(a?.sourceName)).localeCompare(String(str(b?.sourceName)), 'zh'))
  } else if (sort === 'unread') {
    sorted.sort((a, b) => rssSourceUnread(b) - rssSourceUnread(a))
  } else {
    sorted.sort((a, b) => String(str(b?.updatedAt)).localeCompare(String(str(a?.updatedAt))))
  }
  return sorted
}

function articleTime(a: GpuRssArticle): number {
  const t = Date.parse(str(a?.date))
  return Number.isFinite(t) ? t : 0
}

/**
 * 旧 filterRssArticles(core/rss/library.ts 同语义,自带实现):
 * filter: unread→剔 read;read→剔 !read;favorite→剔 !favorite;query 匹配 标题/摘要/作者。
 * sort: unread→未读优先(稳定);newest/oldest→date 时间戳(非法按 0)。
 */
export function filterRssArticles(
  articles: GpuRssArticle[],
  opts: { filter?: RssArticleFilter; sort?: RssArticleSort; query?: string } = {},
): GpuRssArticle[] {
  const filter = normalizeRssFilter(opts.filter)
  const sort = normalizeRssSort(opts.sort)
  const query = (typeof opts.query === 'string' ? opts.query : '').trim().toLowerCase()
  let list = (Array.isArray(articles) ? articles : []).filter((a) => {
    if (filter === 'unread' && a?.read === true) return false
    if (filter === 'read' && a?.read !== true) return false
    if (filter === 'favorite' && a?.favorite !== true) return false
    if (query) {
      const hay = `${str(a?.title)} ${str(a?.summary)} ${str(a?.author)}`.toLowerCase()
      if (!hay.includes(query)) return false
    }
    return true
  })
  if (sort === 'unread') {
    list = [...list].sort((a, b) => (a?.read === true ? 1 : 0) - (b?.read === true ? 1 : 0))
  } else {
    const dir = sort === 'oldest' ? 1 : -1
    list = [...list].sort((a, b) => (articleTime(a) - articleTime(b)) * dir)
  }
  return list
}

/** 旧 rssFeedTitle:rssFeed?.title || rssActive.sourceName。 */
export function rssFeedTitle(feedTitle: string | null | undefined, source: GpuRssSource | null | undefined): string {
  const t = str(feedTitle)
  if (t) return t
  return str(source?.sourceName)
}

/** 旧 (source.sourceName || '?').slice(0,1):行首标记字。 */
export function rssSourceMark(source: GpuRssSource | null | undefined): string {
  return (str(source?.sourceName) || '?').slice(0, 1)
}

/** 旧 {{source.sourceGroup||'未分组'}}:行分组 meta 文本。 */
export function rssSourceMeta(source: GpuRssSource | null | undefined): string {
  return str(source?.sourceGroup) || '未分组'
}

// ---------------------------------------------------------------------------
// 文案(逐字对齐旧 App.vue)
// ---------------------------------------------------------------------------

export const RSS_PAGE_TITLE = '今天读什么'

export function rssSubtitle(sourceCount: number, unread: number): string {
  return `${sourceCount} 个源 · ${unread} 篇未读`
}

export function rssRefreshLabel(busy: boolean): string {
  return busy ? '刷新中…' : '刷新全部'
}

export function rssPlaceholderTitle(hasSources: boolean): string {
  return hasSources ? '选一个订阅源' : '还没有订阅'
}

export function rssPlaceholderMessage(hasSources: boolean): string {
  return hasSources
    ? '点任意订阅源，文章会按时间排在这里。'
    : '从发现里挑几个源，文章就会按时间排在这里。'
}

export function rssEmptyTitle(): string {
  return '还没有订阅源'
}

export function rssEmptyMessage(): string {
  return '导入「阅读」订阅源，就能在这里追更。'
}

export function rssGroupPanelEmptyText(): string {
  return '还没有分组，先编辑订阅源填一个分组名。'
}

export function rssSideFilterEmptyText(): string {
  return '这个分组或搜索词下没有订阅源。'
}

export function rssArticlesEmptyText(): string {
  return '没有解析到文章。'
}

export function rssArticlesFilterEmptyText(): string {
  return '这个筛选下没有文章。'
}

export function rssArticleLoadingText(): string {
  return '正在抓取正文…'
}

export function rssArticleErrorTitle(): string {
  return '正文没抓到'
}

export const RSS_IMPORT_HINT_TEXT = '粘贴「阅读」RssSource / sourceSub JSON，或选择文件；支持 RSS 2.0 / Atom。'

export function rssImportHintText(): string {
  return RSS_IMPORT_HINT_TEXT
}

export const RSS_IMPORT_PLACEHOLDER_TEXT = '[{"sourceUrl":"https://…/rss.xml","sourceName":"…","sourceGroup":"…"}]'

export function rssImportPlaceholderText(): string {
  return RSS_IMPORT_PLACEHOLDER_TEXT
}

export function rssEditEnabledLabel(): string {
  return '启用（停用后不在刷新列表里抓取）'
}

// ---------------------------------------------------------------------------
// 布局纯函数(内容坐标;y 由壳层滚动处理)
// ---------------------------------------------------------------------------

/** 文本宽度估算:CJK/全角按字号,其余按 0.6 字号(布局估算用,非精确度量)。 */
export function rssEstimateTextWidth(s: string, fontSize: number): number {
  let w = 0
  for (const ch of String(s ?? '')) {
    const cp = ch.codePointAt(0) ?? 0
    w += cp > 0x2e7f ? fontSize : fontSize * 0.6
  }
  return Math.ceil(w)
}

/** 工具栏:搜索输入(占满剩余)+ 订阅源排序 select(右侧 150)。 */
export function rssToolbarLayout(x: number, y: number, width: number): { search: RssRect; sort: RssRect; endY: number } {
  const sortW = 150
  const gap = 12
  const h = 36
  const searchW = Math.max(120, width - sortW - gap)
  const search: RssRect = { x, y, width: searchW, height: h }
  const sort: RssRect = { x: x + searchW + gap, y, width: sortW, height: h }
  return { search, sort, endY: y + h }
}

/** 分组条:全部 + 各组 + 未分组 chips(超宽折行)。 */
export function rssGroupsLayout(
  x: number,
  y: number,
  width: number,
  groups: string[],
): { chips: Array<{ id: string; label: string; rect: RssRect }>; endY: number } {
  const labels: string[] = ['全部', ...(Array.isArray(groups) ? groups : []), '未分组']
  const chips: Array<{ id: string; label: string; rect: RssRect }> = []
  const gap = 8
  const h = 30
  let cx = x
  let cy = y
  for (const label of labels) {
    const w = rssEstimateTextWidth(label, 13) + 28
    if (cx + w > x + width && chips.length > 0) {
      cx = x
      cy += h + 6
    }
    chips.push({
      id: label === '全部' ? 'all' : label === '未分组' ? 'none' : `group:${label}`,
      label,
      rect: { x: cx, y: cy, width: w, height: h },
    })
    cx += w + gap
  }
  return { chips, endY: cy + h }
}

/** 订阅源行:标记+名+分组 meta+未读徽标;下方四钮(toggle/refresh/edit/remove)。 */
export function rssSourceRowLayout(input: {
  x: number
  y: number
  width: number
  name?: string
  group?: string
  unread?: number
}): {
  row: RssRect
  mark: RssRect
  nameRect: RssRect
  metaRect: RssRect
  unread: RssRect | null
  buttons: { toggle: RssRect; refresh: RssRect; edit: RssRect; remove: RssRect }
  endY: number
} {
  const { x, y, width } = input
  const unread = typeof input.unread === 'number' && input.unread > 0 ? input.unread : 0
  const row: RssRect = { x, y, width, height: 78 }
  const mark: RssRect = { x, y: y + 7, width: 28, height: 28 }
  const unreadW = unread > 0 ? 44 : 0
  const nameRect: RssRect = { x: x + 36, y: y + 4, width: Math.max(40, width - 36 - unreadW), height: 22 }
  const metaRect: RssRect = { x: x + 36, y: y + 26, width: Math.max(40, width - 36 - unreadW), height: 16 }
  const unreadRect: RssRect | null = unread > 0 ? { x: x + width - 40, y: y + 9, width: 36, height: 22 } : null
  const bw = 28
  const bgap = 6
  const by = y + 46
  const remove: RssRect = { x: x + width - bw, y: by, width: bw, height: bw }
  const edit: RssRect = { x: remove.x - bw - bgap, y: by, width: bw, height: bw }
  const refresh: RssRect = { x: edit.x - bw - bgap, y: by, width: bw, height: bw }
  const toggle: RssRect = { x: refresh.x - bw - bgap, y: by, width: bw, height: bw }
  return { row, mark, nameRect, metaRect, unread: unreadRect, buttons: { toggle, refresh, edit, remove }, endY: y + row.height }
}

/** 文章行:星标 + 标题 + 日期(·未读)。 */
export function rssArticleRowLayout(input: {
  x: number
  y: number
  width: number
  title?: string
  date?: string
  unread?: boolean
}): { row: RssRect; star: RssRect; titleRect: RssRect; dateRect: RssRect; endY: number } {
  const { x, y, width } = input
  const dateText = `${str(input.date)}${input.unread ? ' · 未读' : ''}`
  const dateW = Math.max(60, rssEstimateTextWidth(dateText, 12) + 8)
  const row: RssRect = { x, y, width, height: 46 }
  const star: RssRect = { x, y: y + 11, width: 24, height: 24 }
  const titleRect: RssRect = { x: x + 32, y: y + 4, width: Math.max(60, width - 32 - dateW - 8), height: 22 }
  const dateRect: RssRect = { x: x + width - dateW, y: y + 26, width: dateW, height: 16 }
  return { row, star, titleRect, dateRect, endY: y + row.height }
}

/** 分组管理面板行:组名 + 草稿输入 + 改名钮。 */
export function rssGroupRowLayout(input: {
  x: number
  y: number
  width: number
  group: string
}): { row: RssRect; nameRect: RssRect; input: RssRect; rename: RssRect; endY: number } {
  const { x, y, width } = input
  const nameW = Math.min(120, rssEstimateTextWidth(input.group, 14) + 8)
  const renameW = 72
  const row: RssRect = { x, y, width, height: 40 }
  const nameRect: RssRect = { x, y: y + 9, width: nameW, height: 22 }
  const inputRect: RssRect = { x: x + nameW + 12, y: y + 4, width: Math.max(80, width - nameW - 12 - renameW - 8), height: 32 }
  const rename: RssRect = { x: x + width - renameW, y: y + 4, width: renameW, height: 32 }
  return { row, nameRect, input: inputRect, rename, endY: y + row.height }
}

/** 导入弹层布局(遮罩=main;面板居中;头/说明/textarea/文件+导入/消息)。 */
export function rssImportSheetLayout(input: {
  main: RssRect
  hasMessage?: boolean
}): {
  mask: RssRect
  panel: RssRect
  header: RssRect
  close: RssRect
  hint: RssRect
  textarea: RssRect
  row: { file: RssRect; submit: RssRect }
  message: RssRect | null
} {
  const main = input.main
  const hasMessage = input.hasMessage === true
  const pad = 16
  const panelW = Math.min(480, Math.max(280, main.width - 32))
  let h = pad + 28 + 8 + 18 + 8 + 110 + 8 + 36
  if (hasMessage) h += 8 + 18
  h += 8 + pad
  const panelH = Math.max(0, Math.min(h, main.height))
  const panel: RssRect = {
    x: main.x + Math.round((main.width - panelW) / 2),
    y: main.y + Math.round((main.height - panelH) / 2),
    width: panelW,
    height: panelH,
  }
  const x0 = panel.x + pad
  const innerW = panelW - pad * 2
  let y = panel.y + pad
  const header: RssRect = { x: x0, y, width: innerW - 32, height: 28 }
  const close: RssRect = { x: x0 + innerW - 32, y, width: 32, height: 28 }
  y += 28 + 8
  const hint: RssRect = { x: x0, y, width: innerW, height: 18 }
  y += 18 + 8
  const textarea: RssRect = { x: x0, y, width: innerW, height: 110 }
  y += 110 + 8
  const row = {
    file: { x: x0, y, width: 108, height: 36 } as RssRect,
    submit: { x: x0 + 116, y, width: 88, height: 36 } as RssRect,
  }
  y += 36
  let message: RssRect | null = null
  if (hasMessage) {
    message = { x: x0, y: y + 8, width: innerW, height: 18 }
  }
  return { mask: main, panel, header, close, hint, textarea, row, message }
}

/** 文章弹层布局(遮罩=main;头/关闭/元信息/正文区/错误面板/收藏+原文)。 */
export function rssArticleSheetLayout(input: {
  main: RssRect
  hasLink?: boolean
  hasError?: boolean
}): {
  mask: RssRect
  panel: RssRect
  header: RssRect
  close: RssRect
  meta: RssRect
  loading: RssRect
  content: RssRect
  summary: RssRect
  error: { card: RssRect; title: RssRect; message: RssRect; retry: RssRect } | null
  favorite: RssRect
  link: RssRect | null
} {
  const main = input.main
  const hasLink = input.hasLink === true
  const hasError = input.hasError === true
  const pad = 16
  const panelW = Math.min(560, Math.max(300, main.width - 32))
  const bodyH = hasError ? 150 : 220
  const h = pad + 28 + 8 + 18 + 8 + bodyH + 8 + 36 + pad
  const panelH = Math.max(0, Math.min(h, main.height))
  const panel: RssRect = {
    x: main.x + Math.round((main.width - panelW) / 2),
    y: main.y + Math.round((main.height - panelH) / 2),
    width: panelW,
    height: panelH,
  }
  const x0 = panel.x + pad
  const innerW = panelW - pad * 2
  let y = panel.y + pad
  const header: RssRect = { x: x0, y, width: innerW - 36, height: 28 }
  const close: RssRect = { x: x0 + innerW - 32, y, width: 32, height: 28 }
  y += 28 + 8
  const meta: RssRect = { x: x0, y, width: innerW, height: 18 }
  y += 18 + 8
  const loading: RssRect = { x: x0, y, width: innerW, height: 18 }
  const content: RssRect = { x: x0, y, width: innerW, height: bodyH }
  const summary: RssRect = { x: x0, y, width: innerW, height: Math.min(88, bodyH) }
  let error: { card: RssRect; title: RssRect; message: RssRect; retry: RssRect } | null = null
  if (hasError) {
    const card: RssRect = { x: x0, y, width: innerW, height: bodyH }
    const title: RssRect = { x: card.x + 12, y: card.y + 10, width: innerW - 24, height: 20 }
    const message: RssRect = { x: card.x + 12, y: card.y + 34, width: innerW - 24, height: 40 }
    const retry: RssRect = { x: card.x + 12, y: card.y + bodyH - 42, width: 72, height: 32 }
    error = { card, title, message, retry }
  }
  y += bodyH + 8
  const favorite: RssRect = { x: x0, y, width: 88, height: 36 }
  const link: RssRect | null = hasLink ? { x: x0 + 96, y, width: 72, height: 36 } : null
  return { mask: main, panel, header, close, meta, loading, content, summary, error, favorite, link }
}

/** 编辑弹层布局(遮罩=main;名称/分组/地址输入 + 启用开关 + 错误 + 保存/取消)。 */
export function rssEditorSheetLayout(input: {
  main: RssRect
  hasError?: boolean
}): {
  mask: RssRect
  panel: RssRect
  header: RssRect
  close: RssRect
  name: RssRect
  group: RssRect
  url: RssRect
  enabled: RssRect
  enabledLabel: RssRect
  error: RssRect | null
  save: RssRect
  cancel: RssRect
  labels: { name: RssRect; group: RssRect; url: RssRect }
} {
  const main = input.main
  const hasError = input.hasError === true
  const pad = 16
  const panelW = Math.min(460, Math.max(280, main.width - 32))
  let h = pad + 28 + 8 + (16 + 4 + 36 + 8) * 3 + 8 + 28
  if (hasError) h += 8 + 18
  h += 8 + 36 + pad
  const panelH = Math.max(0, Math.min(h, main.height))
  const panel: RssRect = {
    x: main.x + Math.round((main.width - panelW) / 2),
    y: main.y + Math.round((main.height - panelH) / 2),
    width: panelW,
    height: panelH,
  }
  const x0 = panel.x + pad
  const innerW = panelW - pad * 2
  let y = panel.y + pad
  const header: RssRect = { x: x0, y, width: innerW - 36, height: 28 }
  const close: RssRect = { x: x0 + innerW - 32, y, width: 32, height: 28 }
  y += 28 + 8
  const field = (labelH: number, inputH: number): RssRect => {
    const r: RssRect = { x: x0, y: y + labelH + 4, width: innerW, height: inputH }
    y += labelH + 4 + inputH + 8
    return r
  }
  const nameLabel = { x: x0, y, width: innerW, height: 16 } as RssRect
  y += 16
  const name = field(0, 36)
  const groupLabel = { x: x0, y, width: innerW, height: 16 } as RssRect
  y += 16
  const group = field(0, 36)
  const urlLabel = { x: x0, y, width: innerW, height: 16 } as RssRect
  y += 16
  const url = field(0, 36)
  const enabled: RssRect = { x: x0, y: y + 3, width: 40, height: 22 }
  const enabledLabel: RssRect = { x: x0 + 48, y, width: innerW - 48, height: 28 }
  y += 28 + 8
  let error: RssRect | null = null
  if (hasError) {
    error = { x: x0, y, width: innerW, height: 18 }
    y += 18 + 8
  }
  const save: RssRect = { x: x0, y, width: 88, height: 36 }
  const cancel: RssRect = { x: x0 + 96, y, width: 88, height: 36 }
  // 标签 rect 与字段 rect 一并返回(shell 绘制用;字段 rect 不含标签)。
  const out = { mask: main, panel, header, close, name, group, url, enabled, enabledLabel, error, save, cancel } as {
    mask: RssRect
    panel: RssRect
    header: RssRect
    close: RssRect
    name: RssRect
    group: RssRect
    url: RssRect
    enabled: RssRect
    enabledLabel: RssRect
    error: RssRect | null
    save: RssRect
    cancel: RssRect
  } & { labels: { name: RssRect; group: RssRect; url: RssRect } }
  out.labels = { name: nameLabel, group: groupLabel, url: urlLabel }
  return out
}

// ---------------------------------------------------------------------------
// payload 构造(JSON;与 sources 绑定同风格)
// ---------------------------------------------------------------------------

/** 值 payload(搜索/排序/筛选/编辑字段;数字转字符串,其余缺省空串)。 */
export function rssValuePayload(value: unknown): string {
  const s = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : ''
  return JSON.stringify({ value: s })
}

/** 行 payload(订阅源/文章动作;{id})。 */
export function rssRowPayload(id: unknown): string {
  return JSON.stringify({ id: typeof id === 'string' ? id : '' })
}

/** 分组草稿 payload(组名+值)。 */
export function rssGroupDraftPayload(group: string, value: string): string {
  return JSON.stringify({ group: typeof group === 'string' ? group : '', value: typeof value === 'string' ? value : '' })
}

/** 分组改名 payload(原组名)。 */
export function rssGroupRenamePayload(group: string): string {
  return JSON.stringify({ group: typeof group === 'string' ? group : '' })
}

/** 分组选择 payload(''=全部;'未分组'=未分组;其余组名)。 */
export function rssGroupSelectPayload(group: string): string {
  return JSON.stringify({ group: typeof group === 'string' ? group : '' })
}

// ---------------------------------------------------------------------------
// 字段事件口径 / 模态门控
// ---------------------------------------------------------------------------

/**
 * 原生字段是否上抛(sourcesFieldEmitsValue 同口径):
 * select/checkbox 字段只认 change;input/textarea 只认 input。
 */
export function rssFieldEmitsValue(fieldId: string, type: string): boolean {
  switch (fieldId) {
    case RSS_SOURCE_SORT_FIELD:
    case RSS_FILTER_FIELD:
    case RSS_SORT_FIELD:
    case RSS_EDIT_ENABLED_FIELD:
      return type === 'change'
    default:
      return type === 'input'
  }
}

/**
 * 模态字段门控(sourcesModalFieldGate 同口径):
 * 弹层覆盖 main 时只供给该弹层自己的原生字段(后声明在上:editor > article > import)。
 * 入参为壳层 rssGeomData 的三个弹层字段(非 null=开)。
 */
export function rssModalFieldGate(sd: { importSheet: unknown; articleSheet: unknown; editor: unknown } | null): 'editor' | 'article' | 'import' | null {
  if (!sd) return null
  if (sd.editor) return 'editor'
  if (sd.articleSheet) return 'article'
  if (sd.importSheet) return 'import'
  return null
}

// ---------------------------------------------------------------------------
// #t210b 宿主接线:buildRssView + payload 解码(additive;不改上方既有契约)
// ---------------------------------------------------------------------------

/**
 * 宿主输入(App.vue rssBindingsInput() 收集;buildRssView 组装 GpuRssView)。
 * 字段全可选;缺省安全由 normalizeRssView 兜底。
 * sources/articles 传未过滤列表(壳内部 rssVisibleSources/filterRssArticles 自行过滤排序,宿主不重复过滤)。
 */
export interface RssBindingsInput {
  /** 全部订阅源(旧 rssSources;壳自行过滤/排序)。 */
  sources?: GpuRssSource[] | null
  /** 当前选中源 id(旧 rssActive?.id;null=未选)。 */
  activeSourceId?: string | null
  /** 当前选中源的文章列表(旧 rssArticles;宿主已解析)。 */
  articles?: GpuRssArticle[] | null
  /** 当前源 feed 标题(旧 rssFeed?.title || rssActive?.sourceName || '')。 */
  feedTitle?: string
  /** 分组过滤(''=全部;'未分组'=normalizeRssGroup 为空的源)。 */
  group?: string
  /** 订阅源/文章搜索词。 */
  query?: string
  /** 订阅源排序(旧 rssSourceSort)。 */
  sourceSort?: RssSourceSort
  /** 文章筛选(旧 rssFilter)。 */
  filter?: RssArticleFilter
  /** 文章排序(旧 rssSort)。 */
  sort?: RssArticleSort
  /** 分组管理面板开关(旧 rssGroupPanel)。 */
  groupPanelOpen?: boolean
  /** 分组改名草稿(旧 rssGroupDraft;组名 → 输入值)。 */
  groupDrafts?: Record<string, string> | null
  /** 导入弹层(旧 rssImportOpen/rssImportText/rssMessage)。 */
  importSheet?: GpuRssImportSheetView | null
  /** 文章弹层(open: article != null;旧 article/rssArticleLoading/rssArticleError)。 */
  articleSheet?: GpuRssArticleSheetView | null
  /** 编辑弹层(null=关;旧 rssEdit + rssEditError)。 */
  editor?: GpuRssEditorView | null
  /** 全局消息行(旧 rssMessage)。 */
  message?: string
  /** 刷新中(旧 rssBusy)。 */
  busy?: boolean
}

/**
 * #t210b 文章口径归一:后端契约(src/core/rss/library.ts RssArticle)用 `date`;
 * E2E mock 夹具(test/e2e/host/mock-data.mjs)用 `publishedAt`。壳语义节点以
 * date 文本作节点名(gpu-app-shell.ts rss-article-date-N / rss-article-meta),
 * 空 name 会中断整批 upsert(ui-semantic.ts upsert 校验),故宿主侧统一口径:
 * date 优先、publishedAt 回退、双缺不造日期;只留 GpuRssArticle 契约字段
 * (image/contentFetchedAt 等不进壳);read/favorite 非 true 一律 false。
 */
export function rssShellArticle(a: unknown): GpuRssArticle {
  const art = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
  return {
    id: str(art.id),
    title: str(art.title),
    link: str(art.link),
    date: str(art.date) || str(art.publishedAt),
    summary: str(art.summary),
    author: str(art.author),
    read: art.read === true,
    favorite: art.favorite === true,
    content: str(art.content),
  }
}

/**
 * #t210b 宿主视图组装(纯函数):RssBindingsInput → GpuRssView(经 normalizeRssView 全字段归一)。
 * 与 buildSourcesView/buildShelfView 同机制:App.vue rssShellView computed 每依赖变化重算 → updateRss 回声。
 * articles/articleSheet.article 先经 rssShellArticle 归一(date/publishedAt 口径);
 * 不做过滤/排序(壳内 rssVisibleSources/filterRssArticles 自行处理,避免二次筛选)。
 */
export function buildRssView(input?: RssBindingsInput | null): NormalizedRssView {
  const i = (input && typeof input === 'object' ? input : {}) as RssBindingsInput
  const sheet = i.articleSheet && typeof i.articleSheet === 'object' ? i.articleSheet : null
  return normalizeRssView({
    sources: Array.isArray(i.sources) ? i.sources : [],
    activeSourceId: i.activeSourceId,
    articles: Array.isArray(i.articles) ? i.articles.map(rssShellArticle) : [],
    feedTitle: i.feedTitle,
    group: i.group,
    query: i.query,
    sourceSort: i.sourceSort,
    filter: i.filter,
    sort: i.sort,
    groupPanelOpen: i.groupPanelOpen,
    groupDrafts: i.groupDrafts ?? undefined,
    importSheet: i.importSheet ?? undefined,
    articleSheet: sheet
      ? { ...sheet, article: sheet.article ? rssShellArticle(sheet.article) : null }
      : undefined,
    editor: i.editor ?? null,
    message: i.message,
    busy: i.busy,
  })
}

/**
 * 动作 payload 形状(与 gpu-app-shell.ts 各 emit 点及 RSS_ACTION_PAYLOAD_KIND 同源)。
 * - none:无 payload(纯动作);
 * - value:{value}(文本/枚举字段;枚举合法值由宿主分派再校验);
 * - row:{id}(行动作;id 为空串视为非法);
 * - group:{group}(分组选择/改名;'' 合法=全部/未分组口径);
 * - group-draft:{group,value}(分组改名草稿);
 * - file:{name,text}(壳读文件内容后上抛;name 非空)。
 */
export type RssPayloadKind = 'none' | 'value' | 'row' | 'group' | 'group-draft' | 'file'

/**
 * 全 30 动作 → payload 形状表(Record<RssAction,…> 编译期穷尽:漏动作即类型错误)。
 * 宿主 runRssAction 按此选择解码器;与壳 emit 点逐一对照核过(t210b)。
 */
export const RSS_ACTION_PAYLOAD_KIND: Record<RssAction, RssPayloadKind> = {
  'rss-refresh-all': 'none',
  'rss-group-toggle': 'none',
  'rss-open-import': 'none',
  'rss-import-close': 'none',
  'rss-group-select': 'group',
  'rss-search': 'value',
  'rss-source-sort': 'value',
  'rss-group-draft': 'group-draft',
  'rss-group-rename': 'group',
  'rss-open-source': 'row',
  'rss-toggle-enabled': 'row',
  'rss-edit-open': 'row',
  'rss-remove': 'row',
  'rss-mark-all-read': 'none',
  'rss-filter': 'value',
  'rss-sort': 'value',
  'rss-article-open': 'row',
  'rss-article-favorite': 'row',
  'rss-article-close': 'none',
  'rss-article-retry': 'none',
  'rss-import-text': 'value',
  'rss-import-file': 'file',
  'rss-import-submit': 'none',
  'rss-edit-name': 'value',
  'rss-edit-group': 'value',
  'rss-edit-url': 'value',
  'rss-edit-enabled': 'none',
  'rss-edit-save': 'none',
  'rss-edit-cancel': 'none',
  'rss-placeholder-import': 'none',
}

/** payload 解码:只认 JSON 对象;非法/数组/坏 JSON → {}(旧 parseActionPayload 同口径,忽略不抛)。 */
export function parseRssPayload(payload?: string | null): Record<string, unknown> {
  if (typeof payload !== 'string' || payload === '') return {}
  try {
    const v = JSON.parse(payload) as unknown
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** {value} 文本解码;非字符串 → null(忽略)。 */
export function decodeRssValue(payload?: string | null): string | null {
  const v = parseRssPayload(payload).value
  return typeof v === 'string' ? v : null
}

/** {id} 行解码;只认非空字符串(与 rssRowPayload 构造器的 '' 兜底互为逆)。 */
export function decodeRssId(payload?: string | null): string | null {
  const v = parseRssPayload(payload).id
  return typeof v === 'string' && v !== '' ? v : null
}

/** {group} 解码(分组选择/改名);字符串即采('' 合法=全部/未分组;与 rssGroupSelectPayload/rssGroupRenamePayload 构造器一致)。 */
export function decodeRssGroup(payload?: string | null): string | null {
  const v = parseRssPayload(payload).group
  return typeof v === 'string' ? v : null
}

/** {group,value} 分组草稿解码;任一缺失/非字符串 → null。 */
export function decodeRssGroupDraft(payload?: string | null): { group: string; value: string } | null {
  const r = parseRssPayload(payload)
  if (typeof r.group !== 'string' || typeof r.value !== 'string') return null
  return { group: r.group, value: r.value }
}

/** {name,text} 文件解码(壳读文件内容后上抛);name 缺失/空串或 text 缺失/非字符串 → null。 */
export function decodeRssFilePayload(payload?: string | null): { name: string; text: string } | null {
  const r = parseRssPayload(payload)
  if (typeof r.name !== 'string' || r.name === '' || typeof r.text !== 'string') return null
  return { name: r.name, text: r.text }
}

// ---------------------------------------------------------------------------
// #t210b-fix 壳侧语义节点空名兜底(#210)
// 真实订阅源文章可无日期/无作者、订阅源可无 feedTitle/sourceName;旧壳
// 直接拼这些值作语义节点 name,SemanticRegistry.upsert 对空 name 抛错
// (ui-semantic.ts 校验),该帧语义节点整批中断。以下助手保证非空:
// 有值时口径与旧壳逐字一致(基线零变化),仅双空时给非空兜底。
// 兜底文案约定(壳、单测、本注释三处一致,改动需同步):
// - 无日期:已读「无日期」,未读「无日期 · 未读」(保留「 · 未读」后缀口径);
// - 元信息双空:「无日期」;非空部分以「 · 」连接,无前导分隔符;
// - 主标题双空:「未命名订阅源」。
// ---------------------------------------------------------------------------

/**
 * #t210b-fix 文章行日期文本(gpu-app-shell.ts rss-article-date-* 节点 name)。
 * 有日期与旧壳逐字一致:`${date}`(已读)/ `${date} · 未读`(未读);
 * 无日期(rssShellArticle 归一 date/publishedAt 双缺为 '')兜底非空。
 */
export function rssArticleDateText(date: string | null | undefined, read: boolean): string {
  const d = str(date)
  if (d === '') return read ? '无日期' : '无日期 · 未读'
  return `${d}${read ? '' : ' · 未读'}`
}

/**
 * #t210b-fix 文章弹层元信息(gpu-app-shell.ts rss-article-meta 节点 name)。
 * date/author 非空部分以「 · 」连接(有 date 无 author = date,与旧口径一致);
 * 双空(含 art 为 null)兜底「无日期」。
 */
export function rssArticleMetaText(date: string | null | undefined, author: string | null | undefined): string {
  const parts: string[] = []
  const d = str(date)
  const a = str(author)
  if (d !== '') parts.push(d)
  if (a !== '') parts.push(a)
  return parts.length === 0 ? '无日期' : parts.join(' · ')
}

/**
 * #t210b-fix 主区标题(gpu-app-shell.ts rss-main-title 节点 name)。
 * 口径与 rssFeedTitle 一致(feedTitle 优先,回退 sourceName);双空兜底
 * 「未命名订阅源」——rssFeedTitle 本身契约不变(都空仍归空串,既有单测不动)。
 */
export function rssMainTitleText(feedTitle: string | null | undefined, source: GpuRssSource | null | undefined): string {
  return rssFeedTitle(feedTitle, source) || '未命名订阅源'
}
