/**
 * GPU 搜索页纯函数与视图类型(卡 t208a,规格 #194 #208 第一张卡)。
 *
 * 本文件只做纯计算:不 import DOM / WebGL / Vue。可见绘制与命中在
 * gpu-app-shell.ts 的 search 路由分支;动作上抛经 GpuAppShellOptions.onSearchAction。
 *
 * 旧 DOM 口径对照(App.vue mo-search-pane L10103–10258,禁改仅参照):
 * - 页面头:h2「找一本书」+ 副标「在 {searchScopeLabel} 里检索」;
 * - 搜索框:input(placeholder「输入书名或作者」、aria-label「搜索书名或作者」、
 *   回车 search());有值时清空按钮 aria-label「清空」→ searchKey='';
 * - 搜索按钮:文案 searching ? '搜索中…' : '搜索',disabled = searching || !searchKey.trim();
 * - 选项:select(aria-label「搜索范围」;option value='' 「全部启用源」+
 *   optgroup「按分组」(group:<g>,文案「分组：{g}」)+ optgroup「按书源」
 *   (source:<bookSourceUrl>,文案「书源：{bookSourceName||bookSourceUrl}」);
 *   checkbox「精确书名」;searching 时「取消」按钮;
 * - 进度:searchJob && searching → searchProgressText(job)=
 *   `已搜 {done}/{total} 源、已得 {count} 本、失败 {failed} 源`;
 * - 历史:「最近搜索」+ chips(点击 useHistory(item):searchKey=item + search());
 * - 落地(!searching && !searchFinished && !books.length):
 *   「输入书名或作者，一次检索全部启用书源；结果会按来源合并。」+
 *   链接「按分类逛逛」「管理书源」;
 * - 结果块:标题「搜索结果」+「{books.length} 本」;每条:封面(coverUrl 否则首字)、
 *   书名、「{author||'未知作者'} · {kind||'小说'}」、来源((sourceCount||1)>1 时
 *   「{sourceCount} 个来源 · 」+ originName||origin)、右箭头;
 * - 状态块(互斥,顺序 searchFailure → searchAllFailed → searchEmpty):
 *   「搜索中断」/ message=searchFailure / 按钮「重试」/「重试中…」(searching disabled);
 *   「没有成功获取书目」/ `{n} 个书源检索失败，可在下方展开查看原因，只重试失败源。` /
 *   按钮「重试失败源」(disabled searching||retryableSourceUrls.length===0);
 *   「没有找到相关书籍」/ `没有在{scopeLabel}里找到「{key.trim()}」，换个关键词或扩大范围再试。` /
 *   按钮「重试」/「搜索中…」(searching disabled);
 * - 失败源区(errors.length||skipped.length):「{n} 个书源检索失败」+「展开/收起」+
 *   「重试失败源」(!searching && !failure && !allFailed && retryable 有值);
 *   展开时每项 `{sourceName||bookSourceUrl||sourceUrl}：{error||message||'未知错误'}`;
 *   skipped 非空 → `已跳过 {n} 个不可用书源：{skippedText}`。
 *
 * 动作命名说明:open-book payload 用 JSON {index, bookUrl?, origin?}(index 为主口径,
 * bookUrl/origin 冗余携带便于宿主免索引查表);search-submit/use-history payload 为
 * JSON {key};search-scope-change payload 为 JSON {scope};search-field payload 为
 * JSON {key}(输入过程写回 searchKey 的口径,与旧 v-model 对应)。
 * 原生 select 无 optgroup(NativeFieldSpec.options 只有 value/label),「按分组/按书源」
 * 两个 optgroup 拍平为选项前缀「分组：」「书源：」(选项值与旧 value 完全一致)。
 */

// ---------------------------------------------------------------------------
// 动作与载荷(命名稳定;宿主按此上抛处理)
// ---------------------------------------------------------------------------

export type GpuSearchAction =
  /** 输入框值变化(旧 v-model searchKey);payload JSON {key}。 */
  | 'search-field'
  /** 提交搜索(按钮/回车/空结果重试);payload JSON {key}。 */
  | 'search-submit'
  /** 清空输入(旧 aria-label「清空」按钮);无 payload。 */
  | 'search-clear'
  /** 范围变化(旧 select v-model searchScope);payload JSON {scope}。 */
  | 'search-scope-change'
  /** 精确书名开关(旧 checkbox v-model searchExact);无 payload。 */
  | 'search-exact-toggle'
  /** 取消搜索(旧 cancelSearch);无 payload。 */
  | 'search-cancel'
  /** 历史词点击(旧 useHistory);payload JSON {key}。 */
  | 'use-history'
  /** 中断态重试(旧 retrySearch);无 payload。 */
  | 'retry-search'
  /** 只重试失败源(旧 retryFailedSources);无 payload。 */
  | 'retry-failed'
  /** 失败源列表展开/收起(旧 searchFailuresOpen 取反);无 payload。 */
  | 'search-failures-toggle'
  /** 落地「按分类逛逛」(旧 openExplore);无 payload。 */
  | 'search-explore'
  /** 落地「管理书源」(旧 view='sources');无 payload。 */
  | 'search-sources'
  /** 结果条目点击(旧 openBook(book));payload JSON {index, bookUrl?, origin?}。 */
  | 'open-book'

/** open-book 动作 payload 结构(序列化后上抛)。 */
export interface GpuSearchBookPayload {
  /** 结果列表索引(主口径)。 */
  index: number
  bookUrl?: string
  origin?: string
}

/** 结果条目(旧 mo-result 一本书)。 */
export interface GpuSearchBook {
  name: string
  author?: string
  /** 分类(旧 book.kind,缺省 '小说')。 */
  kind?: string
  origin?: string
  originName?: string
  bookUrl?: string
  coverUrl?: string
  /** 合并来源数((sourceCount||1)>1 时显示「N 个来源 · 」。 */
  sourceCount?: number
}

/** 失败源条目(旧 searchErrors 项)。 */
export interface GpuSearchError {
  sourceName?: string
  bookSourceUrl?: string
  sourceUrl?: string
  error?: string
  message?: string
}

/** 跳过源条目(旧 searchSkipped 项)。 */
export interface GpuSearchSkipped {
  sourceName?: string
  bookSourceUrl?: string
}

/** 范围选项(原生 select 选项;旧 optgroup 拍平,值与旧 option value 一致)。 */
export interface GpuSearchScopeOption {
  /** ''=全部启用源;'group:<g>';'source:<bookSourceUrl>'。 */
  value: string
  label: string
}

/** 搜索作业进度(旧 searchJob 只取进度所需字段)。 */
export interface GpuSearchProgressJob {
  doneSources?: number
  totalSources?: number
  /** 服务端去重后书目数(非 merge 模式口径)。 */
  bookCount?: number
  failures?: unknown[]
}

/** 搜索页视图(全字段可选、缺省安全;宿主只传得到的部分)。 */
export interface GpuSearchView {
  /** 搜索词(旧 searchKey)。 */
  key?: string
  /** 搜索进行中(旧 searching)。 */
  searching?: boolean
  /** 本轮搜索已结束(旧 searchFinished)。 */
  searchFinished?: boolean
  /** 中断原因(旧 searchFailure;非空显示「搜索中断」面板)。 */
  failure?: string
  /** 进度作业(旧 searchJob;searching 时显示进度行)。 */
  job?: GpuSearchProgressJob | null
  /** 宿主已格式化的进度文案(优先于 job 派生;旧 searchMergeMode 口径由宿主预算)。 */
  progressText?: string
  /** 结果书目(旧 books)。 */
  books?: GpuSearchBook[]
  /** 失败源(旧 searchErrors)。 */
  errors?: GpuSearchError[]
  /** 失败源列表展开(旧 searchFailuresOpen)。 */
  failuresOpen?: boolean
  /** 跳过源(旧 searchSkipped)。 */
  skipped?: GpuSearchSkipped[]
  /** 当前范围值(旧 searchScope;''=全部启用源)。 */
  scope?: string
  /** 精确书名(旧 searchExact)。 */
  exact?: boolean
  /** 最近搜索词(旧 searchHistory)。 */
  history?: string[]
  /** 可重试源数(旧 retryableSourceUrls.length;0 时「重试失败源」禁用)。 */
  retryableCount?: number
  /** 范围选项(宿主派生;缺省时场景按 scopeGroups/scopeSources 派生)。 */
  scopeOptions?: GpuSearchScopeOption[]
  /** 分组名列表(旧 sourceGroups;scopeOptions 缺省时派生用)。 */
  scopeGroups?: string[]
  /** 启用书源列表(旧 enabledSources;scopeOptions 缺省时派生用)。 */
  scopeSources?: Array<{ bookSourceUrl: string; bookSourceName?: string }>
  /** 启用源数(旧 enabledSources.length;scopeLabel 默认文案用)。 */
  enabledSourceCount?: number
  /** source:<url> → 源名映射(scopeLabel 用;缺省 url 兜底)。 */
  sourceNames?: Record<string, string>
}

// ---------------------------------------------------------------------------
// 原生输入字段(#t206d NativeInputLayer;字段不进 SemanticRegistry)
// ---------------------------------------------------------------------------

/** 搜索词输入框字段 id(语义节点 search-key 同名;场景镜像 searchKeyMirror)。 */
export const SEARCH_KEY_FIELD = 'search-key'
/** 范围 select 字段 id(语义节点 search-scope 同名;场景镜像 searchScopeMirror)。 */
export const SEARCH_SCOPE_FIELD = 'search-scope'

export type GpuSearchNativeField = typeof SEARCH_KEY_FIELD | typeof SEARCH_SCOPE_FIELD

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

/** 视图归一:全字段缺省安全(旧 DOM 各 ref 初值口径)。 */
export function normalizeSearchView(view: GpuSearchView | null | undefined): GpuSearchView {
  const v = view ?? {}
  const sourceNames: Record<string, string> = {}
  if (v.sourceNames && typeof v.sourceNames === 'object') {
    for (const [k, val] of Object.entries(v.sourceNames)) {
      if (typeof val === 'string') sourceNames[k] = val
    }
  }
  return {
    key: typeof v.key === 'string' ? v.key : '',
    searching: v.searching === true,
    searchFinished: v.searchFinished === true,
    failure: typeof v.failure === 'string' ? v.failure : '',
    job: v.job && typeof v.job === 'object' ? v.job : null,
    progressText: typeof v.progressText === 'string' ? v.progressText : '',
    books: Array.isArray(v.books) ? (v.books as GpuSearchBook[]).filter((b) => b && typeof b === 'object') : [],
    errors: Array.isArray(v.errors) ? (v.errors as GpuSearchError[]).filter((e) => e && typeof e === 'object') : [],
    failuresOpen: v.failuresOpen === true,
    skipped: Array.isArray(v.skipped) ? (v.skipped as GpuSearchSkipped[]).filter((s) => s && typeof s === 'object') : [],
    scope: typeof v.scope === 'string' ? v.scope : v.scope === undefined ? '' : String(v.scope),
    exact: v.exact === true,
    history: strArray(v.history),
    retryableCount: nonNegInt(v.retryableCount),
    scopeOptions: Array.isArray(v.scopeOptions)
      ? (v.scopeOptions as GpuSearchScopeOption[]).filter(
          (o) => o && typeof o === 'object' && typeof o.value === 'string' && typeof o.label === 'string',
        )
      : [],
    scopeGroups: strArray(v.scopeGroups),
    scopeSources: Array.isArray(v.scopeSources)
      ? (v.scopeSources as Array<{ bookSourceUrl: string; bookSourceName?: string }>).filter(
          (s) => s && typeof s === 'object' && typeof s.bookSourceUrl === 'string',
        )
      : [],
    enabledSourceCount: nonNegInt(v.enabledSourceCount),
    sourceNames,
  }
}

// ---------------------------------------------------------------------------
// 宿主接线(#194 t208c):SearchBindingsInput → buildSearchView 纯函数
// ---------------------------------------------------------------------------

/**
 * 搜索页宿主侧输入(App.vue searchBindingsInput() 收集的原始值)。
 * 字段与旧 refs/computed 一一对应;buildSearchView 1:1 映射为 GpuSearchView。
 */
export interface SearchBindingsInput {
  /** 搜索词(旧 searchKey)。 */
  key?: string
  /** 搜索进行中(旧 searching)。 */
  searching?: boolean
  /** 本轮搜索已结束(旧 searchFinished)。 */
  searchFinished?: boolean
  /** 中断原因(旧 searchFailure;空串=无中断)。 */
  failure?: string
  /** 进度作业(旧 searchJob;null=无)。 */
  job?: GpuSearchProgressJob | null
  /** 宿主已格式化的进度文案(旧 searchProgressText(searchJob) 口径;空时场景按 job 派生)。 */
  progressText?: string
  /** 结果书目(旧 books)。 */
  books?: GpuSearchBook[]
  /** 失败源(旧 searchErrors)。 */
  errors?: GpuSearchError[]
  /** 失败源列表展开(旧 searchFailuresOpen)。 */
  failuresOpen?: boolean
  /** 跳过源(旧 searchSkipped)。 */
  skipped?: GpuSearchSkipped[]
  /** 当前范围值(旧 searchScope;''=全部启用源)。 */
  scope?: string
  /** 精确书名(旧 searchExact)。 */
  exact?: boolean
  /** 最近搜索词(旧 searchHistory)。 */
  history?: string[]
  /** 可重试源数(旧 retryableSourceUrls.length;0 时「重试失败源」禁用)。 */
  retryableCount?: number
  /** 范围选项(旧 select 拍平;缺省时 buildSearchView 按 scopeGroups/scopeSources 派生)。 */
  scopeOptions?: GpuSearchScopeOption[]
  /** 分组名列表(旧 sourceGroups)。 */
  scopeGroups?: string[]
  /** 启用书源列表(旧 enabledSources)。 */
  scopeSources?: Array<{ bookSourceUrl: string; bookSourceName?: string }>
  /** 启用源数(旧 enabledSources.length)。 */
  enabledSourceCount?: number
  /** source:<url> → 源名映射(scopeLabel 用)。 */
  sourceNames?: Record<string, string>
}

/**
 * 搜索页宿主视图构造(#194 t208c):纯函数,字段 1:1 映射。
 * scopeOptions 缺省时按 scopeGroups/scopeSources 派生(与旧 select 拍平同口径);
 * 全部缺省时留 undefined(场景按缺省安全口径处理)。
 */
export function buildSearchView(input: SearchBindingsInput | null | undefined): GpuSearchView {
  const i = input ?? {}
  const scopeOptions =
    i.scopeOptions ??
    (i.scopeGroups || i.scopeSources ? searchScopeOptions(i.scopeGroups, i.scopeSources) : undefined)
  return {
    key: i.key,
    searching: i.searching,
    searchFinished: i.searchFinished,
    failure: i.failure,
    job: i.job,
    progressText: i.progressText,
    books: i.books,
    errors: i.errors,
    failuresOpen: i.failuresOpen,
    skipped: i.skipped,
    scope: i.scope,
    exact: i.exact,
    history: i.history,
    retryableCount: i.retryableCount,
    scopeOptions,
    scopeGroups: i.scopeGroups,
    scopeSources: i.scopeSources,
    enabledSourceCount: i.enabledSourceCount,
    sourceNames: i.sourceNames,
  }
}

/** 旧 searchScopeLabel:group:→「分组「g」」;source:→源名||url;''→「N 个启用源」。 */
export function searchScopeLabel(scope: string, enabledCount: number, sourceNames?: Record<string, string>): string {
  if (scope.startsWith('group:')) return `分组「${scope.slice(6)}」`
  if (scope.startsWith('source:')) {
    const url = scope.slice(7)
    return sourceNames?.[url] || url
  }
  return `${nonNegInt(enabledCount)} 个启用源`
}

/**
 * 范围选项派生(旧 select 拍平):首项「全部启用源」+ 分组项(「分组：{g}」)+
 * 书源项(「书源：{bookSourceName||bookSourceUrl}」)。值与旧 option value 一致。
 */
export function searchScopeOptions(
  groups: string[] | null | undefined,
  sources: Array<{ bookSourceUrl: string; bookSourceName?: string }> | null | undefined,
): GpuSearchScopeOption[] {
  const opts: GpuSearchScopeOption[] = [{ value: '', label: '全部启用源' }]
  for (const g of Array.isArray(groups) ? groups : []) {
    const name = String(g ?? '').trim()
    if (name) opts.push({ value: `group:${name}`, label: `分组：${name}` })
  }
  for (const s of Array.isArray(sources) ? sources : []) {
    const url = String(s?.bookSourceUrl ?? '').trim()
    if (!url) continue
    opts.push({ value: `source:${url}`, label: `书源：${s.bookSourceName || url}` })
  }
  return opts
}

/** 旧 searchProgressText:已搜 done/total 源、已得 count 本、失败 failed 源。
 *  count=bookCount(有限数)否则 fallbackCount(旧 merge 模式取 books.length,宿主预算)。 */
export function searchProgressText(job: GpuSearchProgressJob | null | undefined, fallbackCount = 0): string {
  const done = Number(job?.doneSources) || 0
  const total = Number(job?.totalSources) || 0
  const failed = Array.isArray(job?.failures) ? job.failures.length : 0
  const found = Number(job?.bookCount)
  const count = Number.isFinite(found) ? found : fallbackCount
  return `已搜 ${done}/${total} 源、已得 ${count} 本、失败 ${failed} 源`
}

/** 旧搜索按钮 disabled:searching || !searchKey.trim()。 */
export function searchSubmitDisabled(view: GpuSearchView | null | undefined): boolean {
  return Boolean(view?.searching) || !String(view?.key ?? '').trim()
}

/** 旧 searchEmpty:搜完 0 本、无失败源、无中断(failure 优先显示中断面板)。 */
export function searchIsEmpty(view: GpuSearchView | null | undefined): boolean {
  return Boolean(
    view?.searchFinished &&
      !view?.searching &&
      !view?.failure &&
      (view?.books?.length ?? 0) === 0 &&
      (view?.errors?.length ?? 0) === 0,
  )
}

/** 旧 searchAllFailed:搜完 0 本但有失败源(不检查 failure——旧模板 v-else-if 顺序保证中断优先)。 */
export function searchIsAllFailed(view: GpuSearchView | null | undefined): boolean {
  return Boolean(
    view?.searchFinished &&
      !view?.searching &&
      (view?.books?.length ?? 0) === 0 &&
      (view?.errors?.length ?? 0) > 0,
  )
}

/** 旧 searchAllFailed message(逐字)。 */
export function searchAllFailedMessage(errorCount: number): string {
  return `${errorCount} 个书源检索失败，可在下方展开查看原因，只重试失败源。`
}

/** 旧 searchEmpty message(逐字;key 取 trim 后)。 */
export function searchEmptyMessage(scopeLabel: string, key: string): string {
  return `没有在${scopeLabel}里找到「${String(key ?? '').trim()}」，换个关键词或扩大范围再试。`
}

/** 旧 search-failure-count 文本(逐字)。 */
export function searchFailureCountText(count: number): string {
  return `${count} 个书源检索失败`
}

/** 旧 searchSkippedText:非空(sourceName||bookSourceUrl)以「、」连接。 */
export function searchSkippedText(items: GpuSearchSkipped[] | null | undefined): string {
  return (Array.isArray(items) ? items : [])
    .map((item) => String(item?.sourceName || item?.bookSourceUrl || '').trim())
    .filter(Boolean)
    .join('、')
}

/** 旧 search-skipped 文本(逐字)。 */
export function searchSkippedMessage(items: GpuSearchSkipped[] | null | undefined): string {
  const list = Array.isArray(items) ? items : []
  return `已跳过 ${list.length} 个不可用书源：${searchSkippedText(list)}`
}

/** 旧失败列表项文本:`{sourceName||bookSourceUrl||sourceUrl}：{error||message||'未知错误'}`。 */
export function searchErrorItemText(err: GpuSearchError | null | undefined): string {
  const src = String(err?.sourceName || err?.bookSourceUrl || err?.sourceUrl || '').trim() || '未知来源'
  const msg = String(err?.error || err?.message || '').trim() || '未知错误'
  return `${src}：${msg}`
}

/** 旧封面无图回退首字:String(book.name||'书').slice(0,1)。 */
export function searchCoverGlyph(book: GpuSearchBook | null | undefined): string {
  return String(book?.name || '书').slice(0, 1)
}

/** 旧结果第二行:`{author||'未知作者'} · {kind||'小说'}`。 */
export function searchBookMeta2(book: GpuSearchBook | null | undefined): string {
  return `${book?.author || '未知作者'} · ${book?.kind || '小说'}`
}

/** 旧结果来源行:(sourceCount||1)>1 时「{n} 个来源 · 」+ originName||origin。 */
export function searchBookSourceLabel(book: GpuSearchBook | null | undefined): string {
  const n = book?.sourceCount || 1
  const origin = book?.originName || book?.origin || ''
  return n > 1 ? `${n} 个来源 · ${origin}` : origin
}

/** 结果条目 aria-label:含书名、作者、来源(无来源时不带空尾)。 */
export function searchBookAriaLabel(book: GpuSearchBook | null | undefined): string {
  const name = book?.name || '书'
  const author = book?.author || '未知作者'
  const src = searchBookSourceLabel(book)
  return src ? `${name}、${author}、${src}` : `${name}、${author}`
}

// ---------------------------------------------------------------------------
// 结果列表布局(纯函数 seam:rebuildSearchGeometry 与单测共用)
// ---------------------------------------------------------------------------

/** 结果行高(封面 76 + 上下留白)。 */
export const SEARCH_RESULT_ROW_HEIGHT = 84
/** 结果行间距。 */
export const SEARCH_RESULT_ROW_GAP = 8
/** 结果封面宽(高 = SEARCH_RESULT_ROW_HEIGHT - 8,垂直居中)。 */
export const SEARCH_RESULT_COVER_WIDTH = 56

export interface SearchResultRow {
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
 *  #t208a-fix:调用方(壳)必须传内容列左缘(homeContent.left),否则行坐标停留在
 *  相对 0,壳推给 canvas/语义后被 main clip 裁剪(结果行画到 x=0、文本不渲染)。 */
export function searchResultRows(input: {
  width: number
  startY: number
  count: number
  /** 内容列左缘原点(缺省 0)。rect/cover/textX 均按此平移。 */
  x?: number
}): { rows: SearchResultRow[]; endY: number } {
  const width = Math.max(0, input.width)
  const count = Math.max(0, Math.floor(input.count))
  const originX = input.x ?? 0
  const rowH = SEARCH_RESULT_ROW_HEIGHT
  const gap = SEARCH_RESULT_ROW_GAP
  const coverW = SEARCH_RESULT_COVER_WIDTH
  const coverH = rowH - 8
  const rows: SearchResultRow[] = []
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
