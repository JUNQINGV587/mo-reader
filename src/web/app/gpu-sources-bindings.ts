// #t209a GPU 书源列表绑定(纯函数/纯布局;唯一口径=旧 DOM App.vue L10293–10533)。
// 契约:GpuSourcesView 全字段可选、缺省安全;动作经 GpuSourcesAction 上抛(宿主
// 回调 payload=JSON 字符串,非法丢弃不抛);布局纯函数一律以 x 为原点入参
// (t208a-fix 教训:场景坐标必须加 cx=layout.homeContent.left,本文件只产相对宽度)。
// 导入弹层/扫码/书源编辑器/调试留 t209b;字典分区留 t209c;App 接线留 t209d——
// 本文件只含书源列表场景所需的最小契约,命名给后续卡留扩展点。

/** 书源分区页签(旧 sourceTab;字典分区 t209c 实现,本卡只切页签与占位)。 */
export type GpuSourcesTab = 'sources' | 'dict'

/** 排序(旧 sourceSort 7 项,逐字对齐)。 */
export type GpuSourcesSort = 'name' | 'url' | 'updated' | 'enabled' | 'group' | 'type' | 'explore'

/** 登录要求筛选(旧登录 select 3 项)。 */
export type GpuSourcesLogin = 'all' | 'required' | 'none'

/**
 * 书源列表动作(卡 §动作;批量条 5 钮在语义节点清单内、卡动作清单漏列,
 * 按旧 DOM batch-* 口径补齐为 sources-batch-*,共 32 个)。
 * payload 约定(JSON 字符串;无 payload 记 null):
 * - sources-tab {tab};sources-filter/group-filter/domain-filter/sort/login-filter {value};
 * - sources-explore-only / sources-more-toggle(取反语义,无 payload);
 * - sources-check(结构检查);sources-toggle/select/export/share/edit/delete {index,id?};
 * - sources-page {page};sources-select-page(本页全选取反);
 * - sources-online-check;
 * - sources-open-groups / sources-close-groups / sources-group-create / sources-open-import;
 * - sources-group-draft {id,value};sources-group-save {id};sources-group-move {index,delta};
 * - sources-group-remove {id};sources-group-new {value};
 * - sources-batch-enable/disable/export/explore-on/explore-off。
 */
export type GpuSourcesAction =
  | 'sources-tab'
  | 'sources-filter'
  | 'sources-group-filter'
  | 'sources-domain-filter'
  | 'sources-sort'
  | 'sources-login-filter'
  | 'sources-explore-only'
  | 'sources-more-toggle'
  | 'sources-check'
  | 'sources-toggle'
  | 'sources-select'
  | 'sources-export'
  | 'sources-share'
  | 'sources-edit'
  | 'sources-delete'
  | 'sources-page'
  | 'sources-select-page'
  | 'sources-online-check'
  | 'sources-open-groups'
  | 'sources-close-groups'
  | 'sources-group-draft'
  | 'sources-group-save'
  | 'sources-group-move'
  | 'sources-group-remove'
  | 'sources-group-new'
  | 'sources-group-create'
  | 'sources-open-import'
  | 'sources-batch-enable'
  | 'sources-batch-disable'
  | 'sources-batch-export'
  | 'sources-batch-explore-on'
  | 'sources-batch-explore-off'

/** 书源行(宿主归一后推送;enabled 缺省 true=旧 source.enabled!==false)。 */
export interface GpuSourcesRow {
  id?: string
  name?: string
  url?: string
  group?: string
  /** 类型名(旧 sourceTypeNames[type??0]??'文本';缺省回退「文本」)。 */
  typeName?: string
  hasExplore?: boolean
  needsLogin?: boolean
  cookie?: boolean
  enabled?: boolean
  selected?: boolean
}

/** 结构检查问题行(旧 sourceCheckReport.problems)。 */
export interface GpuSourcesCheckProblem {
  name?: string
  message?: string
}

/** 结构检查报告(旧 sourceCheckReport)。 */
export interface GpuSourcesCheckReport {
  total?: number
  ok?: number
  problems?: GpuSourcesCheckProblem[]
}

/** 在线检查单行结果(旧 onlineCheckReport.results 行)。 */
export interface GpuSourcesOnlineResult {
  name?: string
  url?: string
  ok?: boolean
  /** HTTP 状态码;null=无状态码(网络错误),行文案不画 HTTP 段。 */
  status?: number | null
  elapsedMs?: number
  error?: string
}

/** 在线检查报告(旧 onlineCheckReport;scope=selected 已选/page 本页)。 */
export interface GpuSourcesOnlineReport {
  scope?: 'selected' | 'page'
  total?: number
  ok?: number
  results?: GpuSourcesOnlineResult[]
}

/** 分组管理弹层行(旧 groups;canUp/canDown 首/末行禁用口径)。 */
export interface GpuSourcesGroupRow {
  id: string
  name?: string
  draft?: string
  canUp?: boolean
  canDown?: boolean
}

/** 分组管理弹层(旧 groupManagerVisible + 草稿 + notice)。 */
export interface GpuSourcesGroupManager {
  open?: boolean
  rows?: GpuSourcesGroupRow[]
  newName?: string
  notice?: string
}

/**
 * 书源列表视图(全字段可选,缺省安全;宿主全量推送,壳层增量合并镜像)。
 * 对照旧 DOM:tab/sourcesCount/enabledCount/filteredCount 页头与卡头计数;
 * filter/groupFilter/domainFilter/sort/loginFilter/exploreOnly/moreOpen 工具栏;
 * groups/domains/sortOptions 下拉派生;rows/page/pageCount 列表与分页;
 * selectedCount/allPageSelected 批量条;onlineCheckScope/Busy/TargetsCount 页脚;
 * message/checkReport/onlineCheckReport/groupManager 报告与弹层;busy 批量禁用。
 */
export interface GpuSourcesView {
  tab?: GpuSourcesTab
  sourcesCount?: number
  enabledCount?: number
  filteredCount?: number
  /** 字典页签计数(旧 dictRules.length;tab 名「字典 {n}」;缺省 0)。 */
  dictCount?: number
  filter?: string
  groupFilter?: string
  domainFilter?: string
  sort?: GpuSourcesSort
  loginFilter?: GpuSourcesLogin
  exploreOnly?: boolean
  groups?: string[]
  domains?: string[]
  /** 排序下拉选项(缺省 SOURCES_SORT_OPTIONS 7 项)。 */
  sortOptions?: Array<{ value: string; label: string }>
  rows?: GpuSourcesRow[]
  page?: number
  pageCount?: number
  selectedCount?: number
  allPageSelected?: boolean
  /** 页脚在线检查范围文案(旧 onlineCheckScope,如「已选 2 个」「本页 10 个」)。 */
  onlineCheckScope?: string
  onlineCheckBusy?: boolean
  onlineCheckTargetsCount?: number
  message?: string
  checkReport?: GpuSourcesCheckReport | null
  onlineCheckReport?: GpuSourcesOnlineReport | null
  groupManager?: GpuSourcesGroupManager | null
  moreOpen?: boolean
  busy?: boolean
}

/** 原生输入字段 id(卡 §原生输入;mount 层按 id 转发事件)。 */
export const SOURCE_FILTER_FIELD = 'source-filter'
export const SOURCE_GROUP_FILTER_FIELD = 'source-group-filter'
export const SOURCE_DOMAIN_FILTER_FIELD = 'source-domain-filter'
export const SOURCE_SORT_FIELD = 'source-sort'
export const SOURCE_LOGIN_FILTER_FIELD = 'source-login-filter'
export const SOURCE_GROUP_NEW_FIELD = 'sources-group-new'
/** 分组管理行草稿输入前缀(完整 id=前缀+分组 id)。 */
export const SOURCE_GROUP_DRAFT_PREFIX = 'sources-group-draft-'

/** 排序下拉 7 项(旧口径逐字)。 */
export const SOURCES_SORT_OPTIONS: readonly { value: GpuSourcesSort; label: string }[] = [
  { value: 'name', label: '按名称' },
  { value: 'url', label: '按地址' },
  { value: 'updated', label: '按更新时间' },
  { value: 'enabled', label: '按启用状态' },
  { value: 'group', label: '按分组' },
  { value: 'type', label: '按类型' },
  { value: 'explore', label: '按发现' },
]

/** 登录要求下拉 3 项(旧口径逐字)。 */
export const SOURCES_LOGIN_OPTIONS: readonly { value: GpuSourcesLogin; label: string }[] = [
  { value: 'all', label: '全部登录要求' },
  { value: 'required', label: '需登录' },
  { value: 'none', label: '免登录' },
]

// ---------- 归一 ----------

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v))

const nonNegInt = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []

const bool = (v: unknown): boolean => v === true

function normalizeSort(v: unknown): GpuSourcesSort {
  return v === 'url' || v === 'updated' || v === 'enabled' || v === 'group' || v === 'type' || v === 'explore'
    ? v
    : 'name'
}

function normalizeLogin(v: unknown): GpuSourcesLogin {
  return v === 'required' || v === 'none' ? v : 'all'
}

/** 排序值归一(select 值→枚举;非法回退 'name')。 */
export const normalizeSourcesSortValue = normalizeSort
/** 登录筛选值归一(select 值→枚举;非法回退 'all')。 */
export const normalizeSourcesLoginValue = normalizeLogin

function normalizeRows(v: unknown): GpuSourcesRow[] {
  if (!Array.isArray(v)) return []
  return v
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
    .map((r) => {
      const row: GpuSourcesRow = {}
      if (typeof r.id === 'string' && r.id) row.id = r.id
      row.name = str(r.name)
      row.url = str(r.url)
      if (typeof r.group === 'string' && r.group) row.group = r.group
      if (typeof r.typeName === 'string' && r.typeName) row.typeName = r.typeName
      row.hasExplore = r.hasExplore === true
      row.needsLogin = r.needsLogin === true
      row.cookie = r.cookie === true
      // 旧 source.enabled!==false:缺省即启用;仅显式 false 才禁用。
      row.enabled = r.enabled !== false
      row.selected = r.selected === true
      return row
    })
}

function normalizeCheckReport(v: unknown): GpuSourcesCheckReport | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  return {
    total: nonNegInt(r.total),
    ok: nonNegInt(r.ok),
    problems: Array.isArray(r.problems)
      ? r.problems
          .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
          .map((p) => ({ name: str(p.name), message: str(p.message) }))
      : [],
  }
}

function normalizeOnlineReport(v: unknown): GpuSourcesOnlineReport | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  return {
    scope: r.scope === 'selected' ? 'selected' : 'page',
    total: nonNegInt(r.total),
    ok: nonNegInt(r.ok),
    results: Array.isArray(r.results)
      ? r.results
          .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
          .map((x) => {
            const status = typeof x.status === 'number' && Number.isFinite(x.status) ? x.status : null
            return {
              name: str(x.name),
              url: str(x.url),
              ok: x.ok === true,
              status,
              elapsedMs: typeof x.elapsedMs === 'number' && Number.isFinite(x.elapsedMs) ? x.elapsedMs : undefined,
              error: str(x.error),
            }
          })
      : [],
  }
}

function normalizeGroupManager(v: unknown): GpuSourcesGroupManager | null {
  if (typeof v !== 'object' || v === null) return null
  const m = v as Record<string, unknown>
  return {
    open: m.open === true,
    rows: Array.isArray(m.rows)
      ? m.rows
          .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
          .map((r) => ({
            id: str(r.id),
            name: str(r.name),
            draft: str(r.draft),
            canUp: r.canUp === true,
            canDown: r.canDown === true,
          }))
      : [],
    newName: str(m.newName),
    notice: str(m.notice),
  }
}

/** 视图归一:全字段缺省安全(null/undefined 入参等价空视图)。 */
export function normalizeSourcesView(view?: GpuSourcesView | null): GpuSourcesView {
  const v: Record<string, unknown> = (view ?? {}) as Record<string, unknown>
  const page = nonNegInt(v.page)
  const pageCount = nonNegInt(v.pageCount)
  return {
    tab: v.tab === 'dict' ? 'dict' : 'sources',
    sourcesCount: nonNegInt(v.sourcesCount),
    enabledCount: nonNegInt(v.enabledCount),
    filteredCount: nonNegInt(v.filteredCount),
    dictCount: nonNegInt(v.dictCount),
    filter: str(v.filter),
    groupFilter: str(v.groupFilter),
    domainFilter: str(v.domainFilter),
    sort: normalizeSort(v.sort),
    loginFilter: normalizeLogin(v.loginFilter),
    exploreOnly: bool(v.exploreOnly),
    groups: strArray(v.groups),
    domains: strArray(v.domains),
    sortOptions: Array.isArray(v.sortOptions)
      ? v.sortOptions
          .filter((o): o is Record<string, unknown> => typeof o === 'object' && o !== null)
          .map((o) => ({ value: str(o.value), label: str(o.label) }))
      : SOURCES_SORT_OPTIONS.map((o) => ({ ...o })),
    rows: normalizeRows(v.rows),
    page: page >= 1 ? page : 1,
    pageCount: pageCount >= 1 ? pageCount : 1,
    selectedCount: nonNegInt(v.selectedCount),
    allPageSelected: bool(v.allPageSelected),
    onlineCheckScope: str(v.onlineCheckScope),
    onlineCheckBusy: bool(v.onlineCheckBusy),
    onlineCheckTargetsCount: nonNegInt(v.onlineCheckTargetsCount),
    message: str(v.message),
    checkReport: normalizeCheckReport(v.checkReport),
    onlineCheckReport: normalizeOnlineReport(v.onlineCheckReport),
    groupManager: normalizeGroupManager(v.groupManager),
    moreOpen: bool(v.moreOpen),
    busy: bool(v.busy),
  }
}

// ---------- 下拉派生 ----------

/** 分组下拉:首项「全部分组」(value='') + 去重派生。 */
export function sourcesGroupFilterOptions(groups?: string[]): Array<{ value: string; label: string }> {
  const opts: Array<{ value: string; label: string }> = [{ value: '', label: '全部分组' }]
  const seen = new Set<string>()
  for (const g of Array.isArray(groups) ? groups : []) {
    if (typeof g !== 'string' || g === '' || seen.has(g)) continue
    seen.add(g)
    opts.push({ value: g, label: g })
  }
  return opts
}

/** 域名下拉:首项「全部域名」(value='') + 去重派生。 */
export function sourcesDomainFilterOptions(domains?: string[]): Array<{ value: string; label: string }> {
  const opts: Array<{ value: string; label: string }> = [{ value: '', label: '全部域名' }]
  const seen = new Set<string>()
  for (const d of Array.isArray(domains) ? domains : []) {
    if (typeof d !== 'string' || d === '' || seen.has(d)) continue
    seen.add(d)
    opts.push({ value: d, label: d })
  }
  return opts
}

// ---------- 状态文案(逐字对齐旧口径) ----------

/** 页头标题(旧 dict?'字典规则':'我的书源')。 */
export function sourcesPageTitle(tab: GpuSourcesTab): string {
  return tab === 'dict' ? '字典规则' : '我的书源'
}

/** 页头副标题(旧 `{sources.length} 个书源 · 启用 {enabledCount}`)。 */
export function sourcesSubtitle(sourcesCount: number, enabledCount: number): string {
  return `${sourcesCount} 个书源 · 启用 ${enabledCount}`
}

/** 列表卡头计数(旧 `{filtered} 个 · 启用 {enabledCount}`)。 */
export function sourcesListCount(filteredCount: number, enabledCount: number): string {
  return `${filteredCount} 个 · 启用 ${enabledCount}`
}

/** 空态(旧逐字)。 */
export function sourcesEmptyText(): string {
  return '没有匹配的书源。'
}

/** 批量条计数(旧 `已选 {n} 个`)。 */
export function sourcesBatchCountText(selectedCount: number): string {
  return `已选 ${selectedCount} 个`
}

/** 检查报告首行(旧 `检查 {total} 个：通过 {ok}，问题 {problems.length}`)。 */
export function sourcesCheckReportText(report: GpuSourcesCheckReport): string {
  return `检查 ${report.total ?? 0} 个：通过 ${report.ok ?? 0}，问题 ${(report.problems ?? []).length}`
}

/** 检查问题行(旧 `{name}：{message}`)。 */
export function sourcesCheckProblemLine(problem: GpuSourcesCheckProblem): string {
  return `${problem.name ?? ''}：${problem.message ?? ''}`
}

/** 检查问题「另有 N 个」(旧 `…另有 {n} 个`)。 */
export function sourcesCheckMoreText(count: number): string {
  return `…另有 ${count} 个`
}

/** 检查报告问题行截断(旧 `problems.slice(0, 8)` 口径;仅多于 8 条才有 moreCount)。 */
export function sourcesCheckProblemSlice(
  problems?: GpuSourcesCheckProblem[] | null,
): { lines: GpuSourcesCheckProblem[]; moreCount: number } {
  const all = problems ?? []
  return { lines: all.slice(0, 8), moreCount: Math.max(0, all.length - 8) }
}

/** 在线报告首行(旧 `在线检查（{已选|本页}）{total} 个：可达 {ok}`)。 */
export function sourcesOnlineReportText(report: GpuSourcesOnlineReport): string {
  const scope = report.scope === 'selected' ? '已选' : '本页'
  return `在线检查（${scope}）${report.total ?? 0} 个：可达 ${report.ok ?? 0}`
}

/** 在线报告行(名 · 可达/不可达 · [HTTP {status}] · [{elapsedMs}ms] · [error];缺段跳过)。 */
export function sourcesOnlineRowText(result: GpuSourcesOnlineResult): string {
  const parts: string[] = [result.name || result.url || '?', result.ok ? '可达' : '不可达']
  if (typeof result.status === 'number' && Number.isFinite(result.status)) parts.push(`HTTP ${result.status}`)
  if (typeof result.elapsedMs === 'number' && Number.isFinite(result.elapsedMs) && result.elapsedMs > 0) {
    parts.push(`${result.elapsedMs}ms`)
  }
  if (result.error) parts.push(result.error)
  return parts.join(' · ')
}

/** 在线报告结果行全列(旧 v-for 全列、无截断;整页最多 50 条)。 */
export function sourcesOnlineResultLines(results?: GpuSourcesOnlineResult[] | null): string[] {
  return (results ?? []).map(sourcesOnlineRowText)
}

/** 分组弹层说明句(旧 `<p class="muted">删除分组只把书源移回未分组，不删书源。</p>`)。 */
export const SOURCES_GROUP_HINT_TEXT = '删除分组只把书源移回未分组，不删书源。'

/** 分页信息(旧 `第 {page} / {pageCount} 页`)。 */
export function sourcesPageInfoText(page: number, pageCount: number): string {
  return `第 ${page} / ${pageCount} 页`
}

/** 在线检查钮文案(旧 busy?'检查中…':'在线检查')。 */
export function sourcesOnlineCheckLabel(busy: boolean): string {
  return busy ? '检查中…' : '在线检查'
}

/** 页脚范围文案(旧 `{onlineCheckScope}，检查能否打开`)。 */
export function sourcesOnlineScopeText(onlineCheckScope: string): string {
  return `${onlineCheckScope}，检查能否打开`
}

// ---------- 行内派生 ----------

/** 行头像首字(旧 (name||url||'?').slice(0,1);trim 后取首字)。 */
export function sourcesAvatarGlyph(row: GpuSourcesRow): string {
  const s = (row.name || row.url || '').trim()
  return s ? s.slice(0, 1) : '?'
}

/** 行显示名(旧 `bookSourceName || bookSourceUrl`;不回退 id;名址皆空→空串)。 */
export function sourcesRowDisplayName(row: GpuSourcesRow): string {
  return row.name || row.url || ''
}

/** 行类型名(旧 sourceTypeNames[type??0]??'文本')。 */
export function sourcesRowTypeName(row: GpuSourcesRow): string {
  return row.typeName || '文本'
}

/** 行登录标签(旧 needsLogin?'需登录':'Cookie')。 */
export function sourcesLoginTagText(row: GpuSourcesRow): string {
  return row.needsLogin ? '需登录' : 'Cookie'
}

/** 行语义名(含「{name}」+地址/分组/类型/发现/登录-Cookie 口径,卡 §语义)。 */
export function sourcesRowAriaLabel(row: GpuSourcesRow): string {
  const parts: string[] = []
  if (row.name) parts.push(row.name)
  if (row.url) parts.push(row.url)
  if (row.group) parts.push(`分组 ${row.group}`)
  parts.push(sourcesRowTypeName(row))
  if (row.hasExplore) parts.push('发现')
  parts.push(sourcesLoginTagText(row))
  return parts.join('、')
}

// ---------- 布局纯函数(相对原点;场景调用时 x=cx) ----------

/** 行高/行距(旧卡行约 64–72px,取 76 含按钮区)。 */
export const SOURCES_ROW_HEIGHT = 76
export const SOURCES_ROW_GAP = 8

/** 通用矩形(与 render 层 SemanticRect 同构)。 */
export interface SourcesRect {
  x: number
  y: number
  width: number
  height: number
}

export interface SourcesRowLayoutResult {
  rows: Array<{
    rect: SourcesRect
    /** 头像(40×40,行左 12)。 */
    avatar: SourcesRect
    /** 选择 checkbox(22×22)。 */
    select: SourcesRect
    /** 启用开关 checkbox(22×22)。 */
    toggle: SourcesRect
    /** 名称/地址文本列起点 x。 */
    nameX: number
    /** 标签列起点 x(名称右侧)。 */
    tagsX: number
    buttons: { export: SourcesRect; share: SourcesRect; edit: SourcesRect; delete: SourcesRect }
  }>
  endY: number
}

/** 书源行堆叠布局(每行:头像/选择/开关/文本列/4 钮;endY=末行底)。 */
export function sourcesRowLayout(input: { width: number; startY: number; count: number; x: number }): SourcesRowLayoutResult {
  const { width, startY, count, x } = input
  const rows: SourcesRowLayoutResult['rows'] = []
  let y = startY
  for (let i = 0; i < count; i++) {
    const rect: SourcesRect = { x, y, width, height: SOURCES_ROW_HEIGHT }
    const avatar: SourcesRect = { x: x + 12, y: y + (SOURCES_ROW_HEIGHT - 40) / 2, width: 40, height: 40 }
    const select: SourcesRect = { x: avatar.x + avatar.width + 10, y: y + (SOURCES_ROW_HEIGHT - 22) / 2, width: 22, height: 22 }
    const toggle: SourcesRect = { x: select.x + select.width + 8, y: y + (SOURCES_ROW_HEIGHT - 22) / 2, width: 22, height: 22 }
    const nameX = toggle.x + toggle.width + 10
    // 4 钮右侧:删 48/编 48/享 48/出 48,间距 6。
    const btnW = 48
    const btnH = 32
    const btnY = y + (SOURCES_ROW_HEIGHT - btnH) / 2
    const del: SourcesRect = { x: x + width - 12 - btnW, y: btnY, width: btnW, height: btnH }
    const edit: SourcesRect = { x: del.x - 6 - btnW, y: btnY, width: btnW, height: btnH }
    const share: SourcesRect = { x: edit.x - 6 - btnW, y: btnY, width: btnW, height: btnH }
    const exp: SourcesRect = { x: share.x - 6 - btnW, y: btnY, width: btnW, height: btnH }
    rows.push({ rect, avatar, select, toggle, nameX, tagsX: nameX + 220, buttons: { export: exp, share, edit, delete: del } })
    y += SOURCES_ROW_HEIGHT + SOURCES_ROW_GAP
  }
  return { rows, endY: count ? y : startY }
}

export interface SourcesToolbarLayoutResult {
  /** 筛选输入(原生 input 挂载位)。 */
  filter: SourcesRect
  /** 更多筛选钮。 */
  more: SourcesRect
  selects: { group: SourcesRect; domain: SourcesRect; sort: SourcesRect }
  /** 更多筛选展开行(moreOpen 才有)。 */
  moreRow: { login: SourcesRect; explore: SourcesRect; check: SourcesRect } | null
}

/** 工具栏布局:行1 筛选输入+更多筛选;行2 三分组/域名/排序 select;行3(moreOpen)登录+只看有发现+结构检查。 */
export function sourcesToolbarLayout(input: { width: number; x: number; startY: number; moreOpen: boolean }): SourcesToolbarLayoutResult {
  const { width, x, startY, moreOpen } = input
  const moreW = 108
  const filter: SourcesRect = { x, y: startY, width: Math.max(160, width - moreW - 10), height: 44 }
  const more: SourcesRect = { x: x + width - moreW, y: startY, width: moreW, height: 44 }
  const selY = startY + 44 + 10
  const selW = Math.floor((width - 20) / 3)
  const selects = {
    group: { x, y: selY, width: selW, height: 40 },
    domain: { x: x + selW + 10, y: selY, width: selW, height: 40 },
    sort: { x: x + 2 * (selW + 10), y: selY, width: selW, height: 40 },
  }
  let moreRow: SourcesToolbarLayoutResult['moreRow'] = null
  if (moreOpen) {
    const rowY = selY + 40 + 10
    const login: SourcesRect = { x, y: rowY, width: Math.min(220, Math.floor(width * 0.4)), height: 40 }
    const explore: SourcesRect = { x: login.x + login.width + 16, y: rowY + 9, width: 22, height: 22 }
    const checkW = 110
    const check: SourcesRect = { x: x + width - checkW, y: rowY, width: checkW, height: 40 }
    moreRow = { login, explore, check }
  }
  return { filter, more, selects, moreRow }
}

export interface SourcesBatchLayoutResult {
  count: SourcesRect
  buttons: { enable: SourcesRect; disable: SourcesRect; export: SourcesRect; exploreOn: SourcesRect; exploreOff: SourcesRect }
  message: SourcesRect
}

/** 批量条布局(已选计数 + 5 钮 + 消息行)。 */
export function sourcesBatchLayout(input: { width: number; x: number; y: number }): SourcesBatchLayoutResult {
  const { width, x, y } = input
  const count: SourcesRect = { x, y, width: 96, height: 36 }
  const sizes: Array<[keyof SourcesBatchLayoutResult['buttons'], number]> = [
    ['enable', 64],
    ['disable', 64],
    ['export', 64],
    ['exploreOn', 76],
    ['exploreOff', 76],
  ]
  const buttons = {} as SourcesBatchLayoutResult['buttons']
  let bx = x + 104
  for (const [key, w] of sizes) {
    buttons[key] = { x: bx, y, width: w, height: 36 }
    bx += w + 8
  }
  const message: SourcesRect = { x, y: y + 42, width, height: 18 }
  return { count, buttons, message }
}

export interface SourcesPaginationLayoutResult {
  prev: SourcesRect
  info: SourcesRect
  next: SourcesRect
}

/** 分页布局(上一页/第 N / M 页/下一页;居中)。 */
export function sourcesPaginationLayout(input: { width: number; x: number; y: number }): SourcesPaginationLayoutResult {
  const { width, x, y } = input
  const btnW = 100
  const prev: SourcesRect = { x, y, width: btnW, height: 36 }
  const next: SourcesRect = { x: x + width - btnW, y, width: btnW, height: 36 }
  const info: SourcesRect = { x: x + btnW + 12, y, width: Math.max(80, width - 2 * btnW - 24), height: 36 }
  return { prev, info, next }
}

export interface SourcesFooterLayoutResult {
  selectPage: SourcesRect
  scope: SourcesRect
  onlineCheck: SourcesRect
}

/**
 * 页脚布局(本页全选 + 范围文案 + 在线检查钮;旧 DOM mo-source-foot 流式口径)。
 * selectLabelW=「本页全选」标签宽(调用方用文本测量传入,缺省 56≈13px×4 字);
 * scope 文案排在全选标签之后(#t209a:否则 scope 状态节点命中区盖住标签区,吞点击)。
 */
export function sourcesFooterLayout(input: { width: number; x: number; y: number; selectLabelW?: number }): SourcesFooterLayoutResult {
  const { width, x, y } = input
  const selectPage: SourcesRect = { x, y: y + 7, width: 22, height: 22 }
  const labelW = input.selectLabelW ?? 56
  const scopeX = x + 22 + 8 + labelW + 12
  const checkW = 110
  const onlineCheck: SourcesRect = { x: x + width - checkW, y, width: checkW, height: 36 }
  const scope: SourcesRect = { x: scopeX, y, width: Math.max(120, x + width - checkW - 12 - scopeX), height: 36 }
  return { selectPage, scope, onlineCheck }
}

export interface SourcesGroupSheetLayoutResult {
  mask: SourcesRect
  panel: SourcesRect
  header: SourcesRect
  close: SourcesRect
  rows: Array<{
    id: string
    rect: SourcesRect
    input: SourcesRect
    save: SourcesRect
    up: SourcesRect
    down: SourcesRect
    remove: SourcesRect
  }>
  newRow: { rect: SourcesRect; input: SourcesRect; create: SourcesRect }
  notice: SourcesRect | null
  /** 说明句 rect(旧 hint <p> 常在;恒有)。 */
  hint: SourcesRect
}

const SOURCES_GROUP_PANEL_WIDTH = 420
const SOURCES_GROUP_ROW_H = 56
const SOURCES_GROUP_HEADER_H = 56

/** 分组管理弹层布局(遮罩=main 全区;面板水平居中、垂直居中钳 main 内)。 */
export function sourcesGroupSheetLayout(input: {
  main: { x: number; y: number; width: number; height: number }
  rows: Array<{ id: string; canUp?: boolean; canDown?: boolean }>
  hasNotice: boolean
}): SourcesGroupSheetLayoutResult {
  const { main, rows, hasNotice } = input
  const panelW = Math.min(SOURCES_GROUP_PANEL_WIDTH, Math.max(240, main.width - 32))
  // 纵排:头 + 行 + 新建行 + [notice] + 说明句(旧 DOM notice 在新建行之后、hint 恒在)。
  const panelH =
    SOURCES_GROUP_HEADER_H + rows.length * SOURCES_GROUP_ROW_H + 4 + (SOURCES_GROUP_ROW_H - 8) + (hasNotice ? 6 + 26 : 0) + 6 + 26 + 12
  const panelX = main.x + Math.max(0, (main.width - panelW) / 2)
  const panelY = main.y + Math.max(16, Math.min((main.height - panelH) / 2, main.height - panelH - 16))
  const panel: SourcesRect = { x: panelX, y: panelY, width: panelW, height: panelH }
  const header: SourcesRect = { x: panelX + 16, y: panelY, width: panelW - 32 - 44, height: SOURCES_GROUP_HEADER_H }
  const close: SourcesRect = { x: panelX + panelW - 16 - 40, y: panelY + 8, width: 40, height: 40 }
  const outRows = rows.map((r, i) => {
    const y = panelY + SOURCES_GROUP_HEADER_H + i * SOURCES_GROUP_ROW_H
    const rect: SourcesRect = { x: panelX + 12, y, width: panelW - 24, height: SOURCES_GROUP_ROW_H - 8 }
    const btnW = 40
    const btnH = 32
    const btnY = y + (rect.height - btnH) / 2
    const remove: SourcesRect = { x: panelX + panelW - 12 - 8 - btnW, y: btnY, width: btnW, height: btnH }
    const down: SourcesRect = { x: remove.x - 4 - btnW, y: btnY, width: btnW, height: btnH }
    const up: SourcesRect = { x: down.x - 4 - btnW, y: btnY, width: btnW, height: btnH }
    const save: SourcesRect = { x: up.x - 6 - 52, y: btnY, width: 52, height: btnH }
    const field: SourcesRect = { x: panelX + 20, y: btnY, width: Math.max(80, save.x - 8 - (panelX + 20)), height: btnH }
    return { id: r.id, rect, input: field, save, up, down, remove }
  })
  const newRowY = panelY + SOURCES_GROUP_HEADER_H + rows.length * SOURCES_GROUP_ROW_H + 4
  const newRowRect: SourcesRect = { x: panelX + 12, y: newRowY, width: panelW - 24, height: SOURCES_GROUP_ROW_H - 8 }
  const createW = 76
  const create: SourcesRect = { x: panelX + panelW - 12 - 8 - createW, y: newRowY + (newRowRect.height - 32) / 2, width: createW, height: 32 }
  const newInput: SourcesRect = { x: panelX + 20, y: newRowY + (newRowRect.height - 32) / 2, width: Math.max(80, create.x - 8 - (panelX + 20)), height: 32 }
  const notice: SourcesRect | null = hasNotice
    ? { x: panelX + 16, y: newRowY + newRowRect.height + 6, width: panelW - 32, height: 26 }
    : null
  const hint: SourcesRect = {
    x: panelX + 16,
    y: (notice ? notice.y + notice.height : newRowY + newRowRect.height) + 6,
    width: panelW - 32,
    height: 26,
  }
  return { mask: { x: main.x, y: main.y, width: main.width, height: main.height }, panel, header, close, rows: outRows, newRow: { rect: newRowRect, input: newInput, create }, notice, hint }
}

// ---------- payload 构造(单一出处;场景上抛统一走这里) ----------

/** tab 切换 payload(非法 tab 回退 'sources')。 */
export function sourcesTabPayload(tab: GpuSourcesTab | string): string {
  return JSON.stringify({ tab: tab === 'dict' ? 'dict' : 'sources' })
}

/** 筛选/分组/域名/排序/登录筛选 payload。 */
export function sourcesFilterPayload(value: string): string {
  return JSON.stringify({ value: typeof value === 'string' ? value : '' })
}

/** 行级动作 payload({index,id?};id 空省略)。 */
export function sourcesRowPayload(index: number, id?: string): string {
  const i = typeof index === 'number' && Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0
  return typeof id === 'string' && id ? JSON.stringify({ index: i, id }) : JSON.stringify({ index: i })
}

/** 分组草稿 payload。 */
export function sourcesGroupDraftPayload(id: string, value: string): string {
  return JSON.stringify({ id: typeof id === 'string' ? id : '', value: typeof value === 'string' ? value : '' })
}

/** 分组保存/删除 payload。 */
export function sourcesGroupSavePayload(id: string): string {
  return JSON.stringify({ id: typeof id === 'string' ? id : '' })
}

export const sourcesGroupRemovePayload = sourcesGroupSavePayload

/** 分组移动 payload(delta 钳 -1|1:>0 → 1,其余(0/NaN/负)→ -1)。 */
export function sourcesGroupMovePayload(index: number, delta: number): string {
  const i = typeof index === 'number' && Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0
  const d = typeof delta === 'number' && Number.isFinite(delta) && delta > 0 ? 1 : -1
  return JSON.stringify({ index: i, delta: d })
}

/** 新建分组名 payload。 */
export function sourcesGroupNewPayload(value: string): string {
  return JSON.stringify({ value: typeof value === 'string' ? value : '' })
}

/** 翻页 payload(page<1 回退 1)。 */
export function sourcesPagePayload(page: number): string {
  const p = typeof page === 'number' && Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1
  return JSON.stringify({ page: p })
}
