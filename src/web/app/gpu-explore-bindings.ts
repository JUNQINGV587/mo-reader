/**
 * GPU 发现页纯函数与视图类型(卡 t208b,规格 #194 #208 第二张卡)。
 *
 * 本文件只做纯计算:不 import DOM / WebGL / Vue。可见绘制与命中在
 * gpu-app-shell.ts 的 explore 路由分支;动作上抛经 GpuAppShellOptions.onExploreAction。
 *
 * 旧 DOM 口径对照(App.vue mo-explore-pane L10259–10443,禁改仅参照):
 * - 页头:h2「按分类找书」+ 副标「{exploreSources.length} 个书源可发现」+
 *   按钮 explore-refresh(「加载中…」/「刷新分类」,disabled exploreLoading)→ loadExploreGroups(true);
 * - 分支①(独立 v-if):exploreError && sources>0 && !active → StatePanel error glyph「!」
 *   「发现加载失败」message=exploreError testid explore-load-error +
 *   按钮 explore-error-retry(「重试中…」/「重试」,disabled exploreLoading)→ loadExploreGroups(true);
 * - 分支链(v-if/v-else-if 顺序):
 *   ②exploreLoading && groups.length===0 → 状态文本「正在加载分类…」(role=status);
 *   ③sources===0 && exploreError → StatePanel「发现加载失败」testid explore-load-error-empty +
 *     explore-error-retry-empty(「重试中…」/「重试」)→ loadExploreGroups(true);
 *   ④sources===0 → StatePanel glyph「源」「还没有可发现的源」
 *     「书源开启「发现」并填写发现地址后，这里就能按分类找书。」testid explore-empty +
 *     explore-goto-sources「去书源」(view='sources')+ explore-empty-retry(「重试中…」/「重新检查」)→ loadExploreGroups(true);
 *   ⑤!active → 工具行:input(placeholder「找书源或分类」aria-label「筛选书源分类」v-model exploreQuery)+
 *     span「共 {N} 个源」(N=exploreFilteredSections 各项 items.length 之和);
 *     section:h3 {name}+「{n} 个源」;卡:h4 {bookSourceName||bookSourceUrl}、
 *     p「{bookSourceGroup||'未分组'}」、count「{categories.length}」;
 *     group.error → p error;else categories 空 → p「这个源没有分类」;
 *     else chips 前 8(exploreExpanded 含该 source 时全部)按钮(on=isActiveCategory)→ selectExploreCategory;
 *     categories>8 → 「收起」/「更多 {n-8}」→ toggleExploreExpand(url);
 *     exploreFilteredSections 空 → StatePanel glyph「寻」「没有匹配的书源」
 *     「换个关键词，或清空筛选看看全部分类。」+ 按钮「清空筛选」(exploreQuery='');
 *   ⑥active → 结果页:kicker {active.sourceName} / h3 {active.name} / 按钮「换个分类」→ closeExploreCategory;
 *     副标「{books.length} 本」+(page ? 「 · 第 {page} 页」:'');
 *     busy && books 空 → 状态文本「正在加载书目…」;books → 列表(每项 explore-book → openBook(book):
 *     封面 coverUrl 否则首字、name、「{author||'未知作者'} · {kind||'小说'}」、
 *     lastChapter →「最新：{lastChapter}」、originName||origin、右箭头);
 *     exploreError → StatePanel compact error「书目加载失败」testid explore-books-error +
 *     explore-books-retry(「重试中…」/「重试」,disabled exploreBusy)→ loadExplorePage(explorePage||1,true);
 *     else !busy && books 空 → StatePanel compact glyph「空」「这个分类暂时没有书」
 *     「换个分类，或稍后再试。」testid explore-books-empty + explore-books-empty-retry「重试」
 *     (disabled exploreBusy)→ loadExplorePage(explorePage||1,true);
 *     hasMore && !error → explore-more(「加载中…」/「加载更多」,disabled exploreBusy)→ loadExplorePage(explorePage+1,false);
 *     else !error && books → 文本「没有更多了」。
 *
 * 分组口径(src/core/source/group.ts 本地复刻,保持纯函数零 import):
 * 按 bookSourceGroup trim 分组,空/空白 →「未分组」并移到末尾,组内保持传入顺序。
 * 过滤口径(exploreFilteredSections):query trim+小写,源名(bookSourceName)或
 * 分类名小写子串命中即保留;过滤后去掉空 section。
 *
 * 动作命名说明:重试类按钮(错误重试/空态重试/书目重试)统一 explore-retry-groups /
 * explore-books-retry / explore-books-empty-retry(payload JSON {page});
 * explore-select-category payload JSON {sourceUrl,categoryUrl}(宿主 selectExploreCategory 口径);
 * explore-toggle-expand payload JSON {sourceUrl};explore-query payload JSON {query};
 * explore-load-more payload JSON {page}(=explorePage+1);explore-open-book payload JSON
 * {index, bookUrl?, origin?}(index 主口径,沿搜索页 open-book 约定)。
 *
 * 坐标口径(t208a-fix 教训):一切行/卡生成函数必须带 originX(内容列左缘 homeContent.left),
 * 禁止相对 0 坐标——壳层直接平移进 canvas/语义,相对坐标会被 main clip 裁掉。
 */

// ---------------------------------------------------------------------------
// 动作与载荷(命名稳定;宿主按此上抛处理)
// ---------------------------------------------------------------------------

export type GpuExploreAction =
  /** 刷新分类(旧 explore-refresh 按钮;loadExploreGroups(true));无 payload。 */
  | 'explore-refresh'
  /** 分类加载失败/空态重试(旧 explore-error-retry / explore-error-retry-empty / explore-empty-retry;
   *  loadExploreGroups(true));无 payload。 */
  | 'explore-retry-groups'
  /** 去书源(旧 explore-goto-sources;view='sources');无 payload。 */
  | 'explore-goto-sources'
  /** 筛选输入变化(旧 v-model exploreQuery);payload JSON {query}。 */
  | 'explore-query'
  /** 分类 chip 选中(旧 selectExploreCategory);payload JSON {sourceUrl,categoryUrl}。 */
  | 'explore-select-category'
  /** 单源分类展开/收起(旧 toggleExploreExpand);payload JSON {sourceUrl}。 */
  | 'explore-toggle-expand'
  /** 清空筛选(旧「清空筛选」按钮;exploreQuery='');无 payload。 */
  | 'explore-clear-filter'
  /** 换个分类(旧 closeExploreCategory);无 payload。 */
  | 'explore-close-category'
  /** 加载更多(旧 explore-more;loadExplorePage(explorePage+1,false));payload JSON {page}。 */
  | 'explore-load-more'
  /** 书目加载失败重试(旧 explore-books-retry;loadExplorePage(explorePage||1,true));payload JSON {page}。 */
  | 'explore-books-retry'
  /** 书目空重试(旧 explore-books-empty-retry;loadExplorePage(explorePage||1,true));payload JSON {page}。 */
  | 'explore-books-empty-retry'
  /** 结果书目点击(旧 openBook(book));payload JSON {index, bookUrl?, origin?}。 */
  | 'explore-open-book'

/** 书源(旧 exploreSources 项;发现页只读字段)。 */
export interface GpuExploreSource {
  bookSourceUrl: string
  bookSourceName?: string
  bookSourceGroup?: string
}

/** 分类(旧 getExploreCategories 项)。 */
export interface GpuExploreCategory {
  name: string
  url: string
}

/** 单源分类分组(旧 exploreGroups 项)。 */
export interface GpuExploreGroup {
  source: GpuExploreSource
  categories: GpuExploreCategory[]
  /** 该源分类拉取失败文案(空串=无错误)。 */
  error: string
}

/** 当前选中分类(旧 exploreActive)。 */
export interface GpuExploreActive {
  sourceUrl: string
  sourceName?: string
  name: string
  url: string
}

/** 结果书目(旧 exploreBooks 项;发现页比搜索结果多 lastChapter)。 */
export interface GpuExploreBook {
  name: string
  author?: string
  /** 分类(旧 book.kind,缺省 '小说')。 */
  kind?: string
  origin?: string
  originName?: string
  bookUrl?: string
  coverUrl?: string
  /** 最新章节(旧 book.lastChapter;非空显示「最新：{lastChapter}」)。 */
  lastChapter?: string
}

/** 分组 section(旧 exploreSections 项;groupExploreBySourceGroup 输出)。 */
export interface GpuExploreSection {
  name: string
  items: GpuExploreGroup[]
}

/** 发现页视图(全字段可选、缺省安全;宿主只传得到的部分)。 */
export interface GpuExploreView {
  /** 可发现书源列表(旧 exploreSources)。 */
  sources?: GpuExploreSource[]
  /** 分类加载中(旧 exploreLoading)。 */
  loading?: boolean
  /** 每源分类结果(旧 exploreGroups)。 */
  groups?: GpuExploreGroup[]
  /** 当前选中分类(旧 exploreActive;null=未选)。 */
  active?: GpuExploreActive | null
  /** 结果书目(旧 exploreBooks)。 */
  books?: GpuExploreBook[]
  /** 页码(旧 explorePage;0=未加载,加载后 1 基)。 */
  page?: number
  /** 还有下一页(旧 exploreHasMore)。 */
  hasMore?: boolean
  /** 书目加载中(旧 exploreBusy)。 */
  busy?: boolean
  /** 错误文案(旧 exploreError;空串=无错误)。 */
  error?: string
  /** 筛选词(旧 exploreQuery)。 */
  query?: string
  /** 已展开全部分类的 sourceUrl(旧 exploreExpanded Set;数组口径)。 */
  expanded?: string[]
}

// ---------------------------------------------------------------------------
// 原生输入字段(#t206d NativeInputLayer;字段不进 SemanticRegistry)
// ---------------------------------------------------------------------------

/** 筛选输入框字段 id(语义节点 explore-query 同名;场景镜像 exploreQueryMirror)。 */
export const EXPLORE_QUERY_FIELD = 'explore-query'

export type GpuExploreNativeField = typeof EXPLORE_QUERY_FIELD

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 空/空白分组统一显示名(src/core/source/group.ts UNGROUPED_SOURCE_GROUP 同值)。 */
export const UNGROUPED_SOURCE_GROUP = '未分组'
/** 单源分类默认露出数(超过出「更多 {n-8}」/「收起」;旧模板 slice(0, 8) 同值)。 */
export const EXPLORE_CHIPS_VISIBLE = 8

// ---------------------------------------------------------------------------
// 纯函数(旧 App 口径;单测断言具体数值)
// ---------------------------------------------------------------------------

const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

const nonNegInt = (v: unknown, fallback = 0): number => {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.floor(n))
}

const objArray = <T>(v: unknown): T[] =>
  Array.isArray(v) ? (v as T[]).filter((x) => x && typeof x === 'object') : []

/** 视图归一:全字段缺省安全(旧 DOM 各 ref 初值口径)。 */
export function normalizeExploreView(view: GpuExploreView | null | undefined): GpuExploreView {
  const v = view ?? {}
  return {
    sources: objArray<GpuExploreSource>(v.sources).filter((s) => typeof s.bookSourceUrl === 'string'),
    loading: v.loading === true,
    groups: objArray<GpuExploreGroup>(v.groups).map((g) => ({
      source:
        g.source && typeof g.source === 'object'
          ? {
              bookSourceUrl: String(g.source.bookSourceUrl ?? ''),
              bookSourceName:
                g.source.bookSourceName === undefined ? undefined : String(g.source.bookSourceName),
              bookSourceGroup:
                g.source.bookSourceGroup === undefined ? undefined : String(g.source.bookSourceGroup),
            }
          : { bookSourceUrl: '' },
      categories: objArray<GpuExploreCategory>(g.categories)
        .map((c) => ({ name: String(c?.name ?? ''), url: String(c?.url ?? '') }))
        .filter((c) => c.url !== '' || c.name !== ''),
      error: typeof g.error === 'string' ? g.error : '',
    })),
    active:
      v.active && typeof v.active === 'object'
        ? {
            sourceUrl: String(v.active.sourceUrl ?? ''),
            sourceName: v.active.sourceName === undefined ? undefined : String(v.active.sourceName),
            name: String(v.active.name ?? ''),
            url: String(v.active.url ?? ''),
          }
        : null,
    books: objArray<GpuExploreBook>(v.books),
    page: nonNegInt(v.page),
    hasMore: v.hasMore === true,
    busy: v.busy === true,
    error: typeof v.error === 'string' ? v.error : '',
    query: typeof v.query === 'string' ? v.query : '',
    expanded: strArray(v.expanded),
  }
}

// ---------------------------------------------------------------------------
// 宿主接线(#194 t208c):ExploreBindingsInput → buildExploreView 纯函数
// ---------------------------------------------------------------------------

/**
 * 发现页宿主侧输入(App.vue exploreBindingsInput() 收集的原始值)。
 * 字段与旧 refs/computed 一一对应;buildExploreView 1:1 映射为 GpuExploreView。
 */
export interface ExploreBindingsInput {
  /** 可发现书源(旧 exploreSources)。 */
  sources?: GpuExploreSource[]
  /** 分类加载中(旧 exploreLoading)。 */
  loading?: boolean
  /** 每源分类结果(旧 exploreGroups)。 */
  groups?: GpuExploreGroup[]
  /** 当前选中分类(旧 exploreActive;null=未选)。 */
  active?: GpuExploreActive | null
  /** 结果书目(旧 exploreBooks)。 */
  books?: GpuExploreBook[]
  /** 页码(旧 explorePage;0=未加载)。 */
  page?: number
  /** 还有下一页(旧 exploreHasMore)。 */
  hasMore?: boolean
  /** 书目加载中(旧 exploreBusy)。 */
  busy?: boolean
  /** 错误文案(旧 exploreError;空串=无错误)。 */
  error?: string
  /** 筛选词(旧 exploreQuery)。 */
  query?: string
  /** 已展开全部分类的 sourceUrl(旧 exploreExpanded Set;数组口径)。 */
  expanded?: string[]
}

/** 发现页宿主视图构造(#194 t208c):纯函数,字段 1:1 映射。 */
export function buildExploreView(input: ExploreBindingsInput | null | undefined): GpuExploreView {
  const i = input ?? {}
  return {
    sources: i.sources,
    loading: i.loading,
    groups: i.groups,
    active: i.active ?? null,
    books: i.books,
    page: i.page,
    hasMore: i.hasMore,
    busy: i.busy,
    error: i.error,
    query: i.query,
    expanded: i.expanded,
  }
}

/**
 * 分组派生(旧 exploreSections=groupExploreBySourceGroup(groups, g=>g.source?.bookSourceGroup)):
 * 按 bookSourceGroup trim 分组,空/空白 →「未分组」;「未分组」移末尾;组内保持传入顺序。
 */
export function exploreSectionsOf(groups: GpuExploreGroup[] | null | undefined): GpuExploreSection[] {
  const list = Array.isArray(groups) ? groups : []
  const order: string[] = []
  const byName = new Map<string, GpuExploreGroup[]>()
  for (const g of list) {
    const raw = String(g?.source?.bookSourceGroup ?? '')
    const name = raw.trim() ? raw.trim() : UNGROUPED_SOURCE_GROUP
    const bucket = byName.get(name)
    if (!bucket) {
      byName.set(name, [g])
      order.push(name)
    } else {
      bucket.push(g)
    }
  }
  const ungroupedIndex = order.indexOf(UNGROUPED_SOURCE_GROUP)
  if (ungroupedIndex >= 0 && ungroupedIndex !== order.length - 1) {
    order.splice(ungroupedIndex, 1)
    order.push(UNGROUPED_SOURCE_GROUP)
  }
  return order.map((name) => ({ name, items: byName.get(name) ?? [] }))
}

/**
 * 筛选派生(旧 exploreFilteredSections):query trim+小写;源名(bookSourceName)或
 * 分类名小写子串命中即保留;过滤后去掉空 section。空 query → 原样返回。
 */
export function exploreFilterSections(
  sections: GpuExploreSection[] | null | undefined,
  query: string | null | undefined,
): GpuExploreSection[] {
  const q = String(query ?? '').trim().toLowerCase()
  const list = Array.isArray(sections) ? sections : []
  if (!q) return list
  return list
    .map((section) => ({
      ...section,
      items: section.items.filter((group) => {
        const name = String(group?.source?.bookSourceName || '').toLowerCase()
        if (name.includes(q)) return true
        return (group?.categories ?? []).some((category) =>
          String(category?.name || '').toLowerCase().includes(q),
        )
      }),
    }))
    .filter((section) => section.items.length > 0)
}

/** 工具行「共 {N} 个源」(旧 exploreFilteredSections.reduce 求和)。 */
export function exploreTotalSources(sections: GpuExploreSection[] | null | undefined): number {
  return (Array.isArray(sections) ? sections : []).reduce((total, section) => total + section.items.length, 0)
}

/** 页头副标(逐字):「{n} 个书源可发现」。 */
export function exploreSubtitle(sourceCount: number): string {
  return `${nonNegInt(sourceCount)} 个书源可发现`
}

/** 工具行计数(逐字):「共 {n} 个源」。 */
export function exploreCountLabel(total: number): string {
  return `共 ${nonNegInt(total)} 个源`
}

/** section 计数(逐字):「{n} 个源」。 */
export function exploreSectionCountLabel(count: number): string {
  return `${nonNegInt(count)} 个源`
}

/** 卡标题(旧 h4):bookSourceName || bookSourceUrl。 */
export function exploreSourceTitle(group: GpuExploreGroup | null | undefined): string {
  return String(group?.source?.bookSourceName || group?.source?.bookSourceUrl || '')
}

/** 卡分组名(旧 p):bookSourceGroup || '未分组'(旧口径 || 不 trim:空白原样,仅空/undefined →「未分组」)。 */
export function exploreGroupName(group: GpuExploreGroup | null | undefined): string {
  return String(group?.source?.bookSourceGroup || '') || UNGROUPED_SOURCE_GROUP
}

/** 可见分类(旧模板三元):展开 → 全部;否则前 EXPLORE_CHIPS_VISIBLE 个。 */
export function exploreVisibleCategories(
  group: GpuExploreGroup | null | undefined,
  expanded: boolean,
): GpuExploreCategory[] {
  const categories = Array.isArray(group?.categories) ? group!.categories : []
  return expanded ? categories.slice() : categories.slice(0, EXPLORE_CHIPS_VISIBLE)
}

/** 更多/收起按钮文案(旧模板):categories>8 才有;展开→「收起」,否则「更多 {n-8}」。null=不显示。 */
export function exploreMoreLabel(
  group: GpuExploreGroup | null | undefined,
  expanded: boolean,
): string | null {
  const count = Array.isArray(group?.categories) ? group!.categories.length : 0
  if (count <= EXPLORE_CHIPS_VISIBLE) return null
  return expanded ? '收起' : `更多 ${count - EXPLORE_CHIPS_VISIBLE}`
}

/** 旧 isActiveCategory:active.sourceUrl===group.source.bookSourceUrl && active.url===category.url。 */
export function exploreIsActiveCategory(
  active: GpuExploreActive | null | undefined,
  group: GpuExploreGroup | null | undefined,
  category: GpuExploreCategory | null | undefined,
): boolean {
  return Boolean(
    active &&
      active.sourceUrl === String(group?.source?.bookSourceUrl ?? '') &&
      active.url === String(category?.url ?? ''),
  )
}

/** 刷新按钮文案(逐字):loading ? 「加载中…」:「刷新分类」。 */
export function exploreRefreshLabel(loading: boolean): string {
  return loading ? '加载中…' : '刷新分类'
}

/** 重试按钮文案(逐字):loading ? 「重试中…」:「重试」。 */
export function exploreRetryLabel(loading: boolean): string {
  return loading ? '重试中…' : '重试'
}

/** 空态重试按钮文案(逐字):loading ? 「重试中…」:「重新检查」。 */
export function exploreEmptyRetryLabel(loading: boolean): string {
  return loading ? '重试中…' : '重新检查'
}

/** 加载更多按钮文案(逐字):busy ? 「加载中…」:「加载更多」。 */
export function exploreLoadMoreLabel(busy: boolean): string {
  return busy ? '加载中…' : '加载更多'
}

/** 结果页副标(逐字):「{n} 本」+ page 非 0 时「 · 第 {page} 页」。 */
export function exploreBooksSubLabel(bookCount: number, page: number): string {
  const n = nonNegInt(bookCount)
  const p = nonNegInt(page)
  return p ? `${n} 本 · 第 ${p} 页` : `${n} 本`
}

/** 结果书目第二行(逐字):「{author||'未知作者'} · {kind||'小说'}」。 */
export function exploreBookMeta(book: GpuExploreBook | null | undefined): string {
  return `${book?.author || '未知作者'} · ${book?.kind || '小说'}`
}

/** 结果书目最新章行(逐字):lastChapter 非空时「最新：{lastChapter}」,否则空串(不渲染)。 */
export function exploreBookLastLabel(book: GpuExploreBook | null | undefined): string {
  const last = book?.lastChapter
  return last ? `最新：${last}` : ''
}

/** 结果书目来源行(逐字):originName || origin。 */
export function exploreBookSourceLabel(book: GpuExploreBook | null | undefined): string {
  return String(book?.originName || book?.origin || '')
}

/** 结果条目 aria-label:含书名、作者、来源(无来源时不带空尾;沿搜索页口径)。 */
export function exploreBookAriaLabel(book: GpuExploreBook | null | undefined): string {
  const name = book?.name || '书'
  const author = book?.author || '未知作者'
  const src = exploreBookSourceLabel(book)
  return src ? `${name}、${author}、${src}` : `${name}、${author}`
}

/** 旧封面无图回退首字:String(book.name||'书').slice(0,1)。 */
export function exploreCoverGlyph(book: GpuExploreBook | null | undefined): string {
  return String(book?.name || '书').slice(0, 1)
}

/** 无分类源占位文案(逐字)。 */
export const exploreNoCategoryText = '这个源没有分类'

/** 分类加载失败面板标题(逐字)。 */
export const EXPLORE_LOAD_ERROR_TITLE = '发现加载失败'
/** 无可发现源面板标题/文案(逐字)。 */
export const EXPLORE_EMPTY_TITLE = '还没有可发现的源'
export const EXPLORE_EMPTY_MESSAGE = '书源开启「发现」并填写发现地址后，这里就能按分类找书。'
/** 筛选无匹配面板标题/文案(逐字)。 */
export const EXPLORE_FILTER_EMPTY_TITLE = '没有匹配的书源'
export const EXPLORE_FILTER_EMPTY_MESSAGE = '换个关键词，或清空筛选看看全部分类。'
/** 书目加载失败面板标题(逐字)。 */
export const EXPLORE_BOOKS_ERROR_TITLE = '书目加载失败'
/** 书目空面板标题/文案(逐字)。 */
export const EXPLORE_BOOKS_EMPTY_TITLE = '这个分类暂时没有书'
export const EXPLORE_BOOKS_EMPTY_MESSAGE = '换个分类，或稍后再试。'

// ---------------------------------------------------------------------------
// 分支选择(旧模板 v-if/v-else-if 顺序;单测断言)
// ---------------------------------------------------------------------------

/**
 * 分支①(独立 v-if,与分支链并存):error && sources>0 && !active →
 * StatePanel「发现加载失败」testid explore-load-error。
 */
export function exploreHasLoadError(view: GpuExploreView | null | undefined): boolean {
  return Boolean(
    String(view?.error ?? '') &&
      (view?.sources?.length ?? 0) > 0 &&
      !view?.active,
  )
}

/**
 * 分支链(旧模板 v-if/v-else-if 顺序,严格按序):
 * 'loading'=②正在加载分类…;'error-empty'=③无源+错误面板;'no-sources'=④无可发现源面板;
 * 'list'=⑤源列表(工具行+sections);'results'=⑥分类结果页。
 */
export function exploreMainBranch(
  view: GpuExploreView | null | undefined,
): 'loading' | 'error-empty' | 'no-sources' | 'list' | 'results' {
  const v = view ?? {}
  if (v.loading && (v.groups?.length ?? 0) === 0) return 'loading'
  if ((v.sources?.length ?? 0) === 0 && String(v.error ?? '')) return 'error-empty'
  if ((v.sources?.length ?? 0) === 0) return 'no-sources'
  if (!v.active) return 'list'
  return 'results'
}

// ---------------------------------------------------------------------------
// 结果书目列表布局(纯函数 seam:rebuildExploreGeometry 与单测共用)
// ---------------------------------------------------------------------------

/** 结果行高(封面 80 + 上下留白;比搜索行 84 多一行「最新」章)。 */
export const EXPLORE_BOOK_ROW_HEIGHT = 88
/** 结果行间距。 */
export const EXPLORE_BOOK_ROW_GAP = 8
/** 结果封面宽(高 = EXPLORE_BOOK_ROW_HEIGHT - 8,垂直居中)。 */
export const EXPLORE_BOOK_COVER_WIDTH = 56

export interface ExploreBookRow {
  index: number
  /** 整行命中区(内容坐标;y 由调用方减 scrollOffset 绘制/注册)。 */
  rect: { x: number; y: number; width: number; height: number }
  /** 封面 rect(无封面/失败回退首字)。 */
  cover: { x: number; y: number; width: number; height: number }
  /** 文本区左缘(封面右 + 12)。 */
  textX: number
  /** 文本区宽(rect 宽 - 封面 - 左右留白 - 右箭头 20)。 */
  textWidth: number
}

/** 结果行布局:count 行自上而下堆叠,返回行几何与内容结束 y。
 *  x = 内容列左缘原点(canvas 绝对 x;缺省 0 = 相对坐标)。
 *  #t208b:调用方(壳)必须传内容列左缘(homeContent.left),否则行坐标停留在
 *  相对 0,壳推给 canvas/语义后被 main clip 裁剪(t208a-fix 同根因)。 */
export function exploreBookRows(input: {
  width: number
  startY: number
  count: number
  /** 内容列左缘原点(缺省 0)。rect/cover/textX 均按此平移。 */
  x?: number
}): { rows: ExploreBookRow[]; endY: number } {
  const width = Math.max(0, input.width)
  const count = Math.max(0, Math.floor(input.count))
  const originX = input.x ?? 0
  const rowH = EXPLORE_BOOK_ROW_HEIGHT
  const gap = EXPLORE_BOOK_ROW_GAP
  const coverW = EXPLORE_BOOK_COVER_WIDTH
  const coverH = rowH - 8
  const rows: ExploreBookRow[] = []
  let y = input.startY
  for (let i = 0; i < count; i++) {
    const rect = { x: originX, y, width, height: rowH }
    const cover = { x: 12, y: y + Math.round((rowH - coverH) / 2), width: coverW, height: coverH }
    rows.push({
      index: i,
      rect,
      cover: { ...cover, x: rect.x + cover.x },
      textX: rect.x + cover.x + coverW + 12,
      textWidth: Math.max(0, width - cover.x - coverW - 12 - 20),
    })
    y += rowH + gap
  }
  const endY = count === 0 ? input.startY : y - gap
  return { rows, endY }
}
