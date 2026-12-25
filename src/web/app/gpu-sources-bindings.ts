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
 * - sources-batch-enable/disable/export/explore-on/explore-off;
 * - #t209b 导入弹层:sources-import-close(无 payload)、sources-import-text {value}、
 *   sources-import-file {name,text}、sources-import-submit(无 payload)、
 *   sources-import-js-toggle(取反语义)、sources-import-js-text {value}、sources-import-js-submit(无 payload);
 * - #t209b 扫码:sources-qr-open / sources-qr-close(无 payload)、sources-qr-image {text?,error?};
 * - #t209b 编辑器/调试:sources-edit-close(无 payload)、sources-edit-name/url/group/type/json {value}
 *   (type 为 0-4 数字)、sources-edit-enabled / sources-edit-explore(取反语义)、sources-edit-save(无 payload)、
 *   sources-debug-type {value}、sources-debug-input {value}、sources-debug-run(无 payload)。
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
  // -- #t209b 导入弹层 --
  | 'sources-import-close'
  | 'sources-import-text'
  | 'sources-import-file'
  | 'sources-import-submit'
  | 'sources-import-js-toggle'
  | 'sources-import-js-text'
  | 'sources-import-js-submit'
  // -- #t209b 扫码弹层 --
  | 'sources-qr-open'
  | 'sources-qr-close'
  | 'sources-qr-image'
  // -- #t209b 书源编辑器与调试 --
  | 'sources-edit-close'
  | 'sources-edit-name'
  | 'sources-edit-url'
  | 'sources-edit-group'
  | 'sources-edit-type'
  | 'sources-edit-enabled'
  | 'sources-edit-explore'
  | 'sources-edit-json'
  | 'sources-edit-save'
  | 'sources-debug-type'
  | 'sources-debug-input'
  | 'sources-debug-run'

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
 * #t209b 调试结果(旧 debugResult 结构;展示文本由 sourcesDebug* 纯函数产出)。
 * error:string | {message?,stack?};result 为解析结果(unknown,undefined=无该键)。
 */
export interface GpuDebugResult {
  label?: string
  kind?: string
  type?: string
  /** 计数(debugCountText 用;缺省 0)。 */
  count?: number
  error?: string | { message?: string; stack?: string } | null
  status?: number
  elapsedMs?: number
  rawTruncated?: boolean
  rawLength?: number
  raw?: string
  request?: { method?: string; url?: string; body?: string } | null
  logs?: string[]
  result?: unknown
  /** 错误栈(旧 error.stack;宿主也可平铺到 errorStack)。 */
  errorStack?: string
}

/** #t209b 调试区状态(旧 debugType/debugInput/debugBusy/debugResult)。 */
export interface GpuSourcesDebug {
  /** 调试类型(旧 debugType 5 项;非法回退 'search')。 */
  type?: 'search' | 'explore' | 'bookInfo' | 'toc' | 'content'
  input?: string
  busy?: boolean
  result?: GpuDebugResult | null
}

/** #t209b 书源编辑器(旧 editing + editingJson;debug 为编辑器内调试区)。 */
export interface GpuSourcesEditor {
  open?: boolean
  /** 标题(旧「编辑书源:{{ name || url }}」由宿主拼好推送)。 */
  title?: string
  name?: string
  url?: string
  group?: string
  /** 书源类型 0-4(旧 bookSourceType,文本/音频/图片/文件/视频)。 */
  type?: number
  enabled?: boolean
  enabledExplore?: boolean
  json?: string
  debug?: GpuSourcesDebug
}

/** #t209b 导入弹层(旧 sourceImportOpen/importText/importMessage/sourceJsText/sourceJsMessage/qrOpen/qrStatus)。 */
export interface GpuSourcesImportSheet {
  open?: boolean
  text?: string
  message?: string
  /** JS 导入折叠(旧 details.mo-source-js open;默认收起)。 */
  jsOpen?: boolean
  jsText?: string
  jsMessage?: string
  qrOpen?: boolean
  qrStatus?: string
}

/**
 * #t209b 调试报告折叠状态(壳内本地状态;默认仅解析结果展开,
 * 对齐旧 details open 口径:解析结果 open,其余收起)。
 */
export interface SourcesDebugFolds {
  requestBody: boolean
  stack: boolean
  logs: boolean
  result: boolean
  raw: boolean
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
  /** #t209b 导入弹层(缺省关闭;归一后恒为对象)。 */
  importSheet?: GpuSourcesImportSheet | null
  /** #t209b 书源编辑器(缺省/非法 → null=不绘制)。 */
  editor?: GpuSourcesEditor | null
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

/** #t209b 导入弹层原生字段(文本/JS 两个 textarea)。 */
export const SOURCE_IMPORT_TEXT_FIELD = 'sources-import-text'
export const SOURCE_IMPORT_JS_TEXT_FIELD = 'sources-import-js-text'
/** #t209b 编辑器原生字段(名称/地址/分组/类型/启用/发现/JSON)。 */
export const SOURCE_EDIT_NAME_FIELD = 'sources-edit-name'
export const SOURCE_EDIT_URL_FIELD = 'sources-edit-url'
export const SOURCE_EDIT_GROUP_FIELD = 'sources-edit-group'
export const SOURCE_EDIT_TYPE_FIELD = 'sources-edit-type'
export const SOURCE_EDIT_ENABLED_FIELD = 'sources-edit-enabled'
export const SOURCE_EDIT_EXPLORE_FIELD = 'sources-edit-explore'
export const SOURCE_EDIT_JSON_FIELD = 'sources-edit-json'
/** #t209b 调试区原生字段(类型 select/输入 input)。 */
export const SOURCE_DEBUG_TYPE_FIELD = 'sources-debug-type'
export const SOURCE_DEBUG_INPUT_FIELD = 'sources-debug-input'

/** #t209b 值变更事件口径(旧 v-model):文本字段(input/textarea)只认 input 事件;
 *  select 字段只认 change 事件。其余记录(focus/blur/select/composition/clipboard)返回 false。
 *  画布点击会使先前聚焦的原生字段失焦,派生 blur 与文本框 change-on-blur 记录;若这些记录
 *  也上抛 host 动作,「折叠切换不上抛 host 动作」这类零动作断言窗口会出现幽灵动作
 *  (E2E 实测:点击 sources-debug-raw-toggle 泄漏 sources-debug-input)。
 *  镜像落值不受影响(场景仍按记录落镜像,值不变、幂等)。 */
export function sourcesFieldEmitsValue(fieldId: string, type: string): boolean {
  switch (fieldId) {
    case SOURCE_GROUP_FILTER_FIELD:
    case SOURCE_DOMAIN_FILTER_FIELD:
    case SOURCE_SORT_FIELD:
    case SOURCE_LOGIN_FILTER_FIELD:
    case SOURCE_EDIT_TYPE_FIELD:
    case SOURCE_DEBUG_TYPE_FIELD:
      return type === 'change'
    default:
      return type === 'input'
  }
}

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

/** #t209b 书源类型 5 项(旧 sourceTypeNames[type??0];值 0-4 逐字)。 */
export const SOURCES_TYPE_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: '文本' },
  { value: 1, label: '音频' },
  { value: 2, label: '图片' },
  { value: 3, label: '文件' },
  { value: 4, label: '视频' },
]

/** #t209b 调试类型 5 项(旧 debugType select;值逐字)。 */
export const SOURCES_DEBUG_TYPE_OPTIONS: readonly { value: NonNullable<GpuSourcesDebug['type']>; label: string }[] = [
  { value: 'search', label: '搜索' },
  { value: 'explore', label: '发现' },
  { value: 'bookInfo', label: '详情' },
  { value: 'toc', label: '目录' },
  { value: 'content', label: '正文' },
]

/** #t209b 说明句(逐字对齐旧 DOM;全角标点)。 */
export const SOURCES_IMPORT_HINT_TEXT = '粘贴书源 JSON 或地址，也可选 .json 文件。'
export const SOURCES_QR_HINT_TEXT = '二维码里可以是书源 JSON，也可以是书源地址。'
export const SOURCES_EDIT_HINT_TEXT = '全字段可改 JSON；名称/地址/分组/类型以表单为准。'
export const SOURCES_DEBUG_HINT_TEXT = '调试使用已保存的书源，改完先保存；发现不填地址时取第一个分类。'
/** #t209b 扫码弹层相机 gap 提示(本卡不做相机取景;写进弹层占位区)。 */
export const SOURCES_QR_CAMERA_GAP_TEXT = '当前环境没有相机，改用「选二维码图片」'

// ---------- 归一 ----------

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v))

const nonNegInt = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []

const bool = (v: unknown): boolean => v === true

/** #t209b 书源类型归一(0-4 整数;非法回退 0)。 */
function normalizeSourceType(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n >= 0 && n <= 4 ? Math.floor(n) : 0
}

/** #t209b 调试类型归一(5 枚举;非法回退 'search')。 */
function normalizeDebugType(v: unknown): NonNullable<GpuSourcesDebug['type']> {
  return v === 'explore' || v === 'bookInfo' || v === 'toc' || v === 'content' ? v : 'search'
}

/** #t209b 调试结果归一(非对象 → null;字段逐项安全)。 */
function normalizeDebugResult(v: unknown): GpuDebugResult | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  const out: GpuDebugResult = {}
  if (typeof r.label === 'string' && r.label !== '') out.label = r.label
  if (typeof r.kind === 'string' && r.kind !== '') out.kind = r.kind
  if (typeof r.type === 'string' && r.type !== '') out.type = r.type
  if (typeof r.count === 'number' && Number.isFinite(r.count) && r.count >= 0) out.count = Math.floor(r.count)
  if (r.error !== null && r.error !== undefined) out.error = r.error as GpuDebugResult['error']
  if (typeof r.status === 'number' && Number.isFinite(r.status)) out.status = r.status
  if (typeof r.elapsedMs === 'number' && Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0) out.elapsedMs = Math.floor(r.elapsedMs)
  out.rawTruncated = bool(r.rawTruncated)
  out.rawLength = nonNegInt(r.rawLength)
  out.raw = str(r.raw)
  if (typeof r.request === 'object' && r.request !== null) {
    const q = r.request as Record<string, unknown>
    const req: { method?: string; url?: string; body?: string } = {}
    if (typeof q.method === 'string') req.method = q.method
    if (typeof q.url === 'string') req.url = q.url
    if (typeof q.body === 'string') req.body = q.body
    out.request = req
  }
  out.logs = strArray(r.logs)
  if ('result' in r) out.result = r.result
  if (typeof r.errorStack === 'string') out.errorStack = r.errorStack
  return out
}

/** #t209b 调试区归一(缺省 search/空/busy false/result null)。 */
function normalizeDebug(v: unknown): GpuSourcesDebug {
  const r = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  return {
    type: normalizeDebugType(r.type),
    input: str(r.input),
    busy: bool(r.busy),
    result: normalizeDebugResult(r.result),
  }
}

/** #t209b 导入弹层归一(缺省关闭;message/jsMessage/qrStatus 空则不设键)。 */
function normalizeImportSheet(v: unknown): GpuSourcesImportSheet {
  const r = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  const out: GpuSourcesImportSheet = {
    open: bool(r.open),
    text: str(r.text),
    jsOpen: bool(r.jsOpen),
    jsText: str(r.jsText),
  }
  const message = str(r.message)
  if (message !== '') out.message = message
  const jsMessage = str(r.jsMessage)
  if (jsMessage !== '') out.jsMessage = jsMessage
  const qrStatus = str(r.qrStatus)
  if (qrStatus !== '') out.qrStatus = qrStatus
  if (bool(r.qrOpen)) out.qrOpen = true
  return out
}

/** #t209b 编辑器归一(非对象 → null;字段逐项安全)。 */
function normalizeEditor(v: unknown): GpuSourcesEditor | null {
  if (typeof v !== 'object' || v === null) return null
  const r = v as Record<string, unknown>
  return {
    open: bool(r.open),
    title: str(r.title),
    name: str(r.name),
    url: str(r.url),
    group: str(r.group),
    type: normalizeSourceType(r.type),
    enabled: bool(r.enabled),
    enabledExplore: bool(r.enabledExplore),
    json: str(r.json),
    debug: normalizeDebug(r.debug),
  }
}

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
    importSheet: normalizeImportSheet(v.importSheet),
    editor: normalizeEditor(v.editor),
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

// ---------- #t209b 调试报告展示文本(逐字对齐旧 debugCountText/debugErrorText/debugText) ----------

/** 旧 debugCountText:search/explore→命中 N;toc→章节 N;其余→条目 N(count 缺省 0)。 */
export function sourcesDebugCountText(result?: GpuDebugResult | null): string {
  const r = (result ?? {}) as GpuDebugResult
  const kind = r.kind || r.type
  const count = typeof r.count === 'number' && Number.isFinite(r.count) ? r.count : 0
  if (kind === 'search' || kind === 'explore') return `命中 ${count}`
  if (kind === 'toc') return `章节 ${count}`
  return `条目 ${count}`
}

/**
 * 报告头组合文本(旧 mo-debug-head 各 span 拼一行):
 * `{label||kind||type||调试} {成功|失败} {countText} 耗时 {elapsedMs??0} 毫秒[ HTTP {status}][ 原始返回已截断]`。
 */
export function sourcesDebugHeadText(result?: GpuDebugResult | null): string {
  const r = (result ?? {}) as GpuDebugResult
  const head = r.label || r.kind || r.type || '调试'
  const tag = r.error ? '失败' : '成功'
  const elapsed = typeof r.elapsedMs === 'number' && Number.isFinite(r.elapsedMs) ? r.elapsedMs : 0
  const parts = [`${head} ${tag} ${sourcesDebugCountText(r)} 耗时 ${elapsed} 毫秒`]
  if (r.status) parts.push(`HTTP ${r.status}`)
  if (r.rawTruncated === true) parts.push('原始返回已截断')
  return parts.join(' ')
}

/** 旧失败环节行:`失败环节：{label||kind||未知}`。 */
export function sourcesDebugErrorLabel(result?: GpuDebugResult | null): string {
  const r = (result ?? {}) as GpuDebugResult
  return `失败环节：${r.label || r.kind || '未知'}`
}

/** 旧 debugErrorText:空→'';字符串原样;对象取 message(非字符串→'')。 */
export function sourcesDebugErrorText(error: unknown): string {
  if (!error) return ''
  if (typeof error === 'string') return error
  if (typeof error === 'object' && error !== null) {
    const m = (error as { message?: unknown }).message
    return typeof m === 'string' ? m : ''
  }
  return ''
}

/** 错误栈文本(errorStack 平铺优先,旧 error.stack 兜底;无→'')。 */
export function sourcesDebugStackText(result?: GpuDebugResult | null): string {
  const r = (result ?? {}) as GpuDebugResult
  if (typeof r.errorStack === 'string' && r.errorStack !== '') return r.errorStack
  const e = r.error
  if (typeof e === 'object' && e !== null && typeof e.stack === 'string' && e.stack !== '') return e.stack
  return ''
}

/** 旧 debugText:字符串原样;其余 JSON 两格;空→'';超限→slice+`\n…（已截断）`。 */
export function sourcesDebugText(value: unknown, limit = 20000): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  if (!text) return ''
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断）` : text
}

/** 旧请求行:`请求 {method} {url}`(无 request→'')。 */
export function sourcesDebugRequestText(request?: { method?: string; url?: string } | null): string {
  if (!request) return ''
  const parts = [request.method, request.url].filter((p): p is string => typeof p === 'string' && p !== '')
  return parts.length ? `请求 ${parts.join(' ')}` : ''
}

/** 规则日志正文(旧 logs.join('\n');非数组→'')。 */
export function sourcesDebugLogsText(logs?: unknown): string {
  return Array.isArray(logs) ? logs.join('\n') : ''
}

/** 折叠 summary 标签(旧 details summary 文案;raw 用 rawLength||0)。 */
export function sourcesDebugFoldLabel(kind: 'requestBody' | 'stack' | 'logs' | 'result' | 'raw', result?: GpuDebugResult | null): string {
  const r = (result ?? {}) as GpuDebugResult
  if (kind === 'requestBody') return '请求体'
  if (kind === 'stack') return '错误栈'
  if (kind === 'logs') return `规则日志 ${r.logs?.length ?? 0}`
  if (kind === 'result') return '解析结果'
  return `原始返回 ${typeof r.rawLength === 'number' ? r.rawLength : 0} 字`
}

/** 折叠默认口径:仅解析结果展开(对齐旧 details open),其余收起。 */
export function sourcesDebugFoldsDefault(): SourcesDebugFolds {
  return { requestBody: false, stack: false, logs: false, result: true, raw: false }
}

/** 值改动 payload({value}:数字透传,其余转字符串;编辑器/调试/导入文本共用)。 */
export function sourcesValuePayload(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify({ value })
  return JSON.stringify({ value: typeof value === 'string' ? value : '' })
}

// ---------- #t209b 导入弹层 / 扫码弹层 / 编辑器布局 ----------

/** #t209b 导入弹层布局(视口覆盖 sheet;旧 L10335–10362 口径)。 */
export interface SourcesImportSheetLayoutResult {
  mask: SourcesRect
  panel: SourcesRect
  header: SourcesRect
  close: SourcesRect
  hint: SourcesRect
  textarea: SourcesRect
  row: { file: SourcesRect; submit: SourcesRect; qr: SourcesRect }
  message: SourcesRect | null
  js: {
    toggle: SourcesRect
    textarea: SourcesRect | null
    submit: SourcesRect | null
    message: SourcesRect | null
  }
}

/** 导入弹层布局:面板居中钳 main 内;JS 折叠/消息随状态增减高度。 */
export function sourcesImportSheetLayout(input: {
  main: SourcesRect
  sheet?: { jsOpen?: boolean; message?: string; jsMessage?: string } | null
}): SourcesImportSheetLayoutResult {
  const main = input.main
  const sheet = input.sheet ?? {}
  const jsOpen = sheet.jsOpen === true
  const hasMessage = typeof sheet.message === 'string' && sheet.message !== ''
  const hasJsMessage = typeof sheet.jsMessage === 'string' && sheet.jsMessage !== ''
  const pad = 16
  const panelW = Math.min(460, Math.max(260, main.width - 32))
  const innerW = panelW - pad * 2
  let h = pad + 28 + 8 + 18 + 8 + 110 + 8 + 36
  if (hasMessage) h += 8 + 18
  h += 8 + 32
  if (jsOpen) {
    h += 8 + 92 + 8 + 36
    if (hasJsMessage) h += 8 + 18
  }
  h += pad
  const panelH = Math.max(0, Math.min(h, main.height))
  const panel: SourcesRect = {
    x: main.x + Math.round((main.width - panelW) / 2),
    y: main.y + Math.round((main.height - panelH) / 2),
    width: panelW,
    height: panelH,
  }
  const x0 = panel.x + pad
  let y = panel.y + pad
  const header: SourcesRect = { x: x0, y, width: innerW, height: 28 }
  const close: SourcesRect = { x: x0 + innerW - 32, y, width: 32, height: 28 }
  y += 28 + 8
  const hint: SourcesRect = { x: x0, y, width: innerW, height: 18 }
  y += 18 + 8
  const textarea: SourcesRect = { x: x0, y, width: innerW, height: 110 }
  y += 110 + 8
  const row = {
    file: { x: x0, y, width: 108, height: 36 } as SourcesRect,
    submit: { x: x0 + 116, y, width: 88, height: 36 } as SourcesRect,
    qr: { x: x0 + 212, y, width: 108, height: 36 } as SourcesRect,
  }
  y += 36
  let message: SourcesRect | null = null
  if (hasMessage) {
    message = { x: x0, y: y + 8, width: innerW, height: 18 }
    y += 8 + 18
  }
  y += 8
  const toggle: SourcesRect = { x: x0, y, width: innerW, height: 32 }
  y += 32
  let jsTextarea: SourcesRect | null = null
  let jsSubmit: SourcesRect | null = null
  let jsMessage: SourcesRect | null = null
  if (jsOpen) {
    y += 8
    jsTextarea = { x: x0, y, width: innerW, height: 92 }
    y += 92 + 8
    jsSubmit = { x: x0, y, width: 120, height: 36 }
    y += 36
    if (hasJsMessage) {
      y += 8
      jsMessage = { x: x0, y, width: innerW, height: 18 }
    }
  }
  return { mask: main, panel, header, close, hint, textarea, row, message, js: { toggle, textarea: jsTextarea, submit: jsSubmit, message: jsMessage } }
}

/** #t209b 扫码弹层布局(旧 L10517–10532 口径;预览区为相机占位)。 */
export interface SourcesQrSheetLayoutResult {
  mask: SourcesRect
  panel: SourcesRect
  header: SourcesRect
  close: SourcesRect
  preview: SourcesRect
  row: { image: SourcesRect }
  status: SourcesRect | null
  hint: SourcesRect
}

/** 扫码弹层布局:预览 220×220 居中;状态行随 hasStatus。 */
export function sourcesQrSheetLayout(input: { main: SourcesRect; hasStatus?: boolean }): SourcesQrSheetLayoutResult {
  const main = input.main
  const hasStatus = input.hasStatus === true
  const pad = 16
  const panelW = Math.min(420, Math.max(260, main.width - 32))
  const innerW = panelW - pad * 2
  let h = pad + 28 + 8 + 220 + 8 + 36
  if (hasStatus) h += 8 + 18
  h += 8 + 18 + pad
  const panelH = Math.max(0, Math.min(h, main.height))
  const panel: SourcesRect = {
    x: main.x + Math.round((main.width - panelW) / 2),
    y: main.y + Math.round((main.height - panelH) / 2),
    width: panelW,
    height: panelH,
  }
  const x0 = panel.x + pad
  let y = panel.y + pad
  const header: SourcesRect = { x: x0, y, width: innerW, height: 28 }
  const close: SourcesRect = { x: x0 + innerW - 32, y, width: 32, height: 28 }
  y += 28 + 8
  const previewW = Math.min(220, innerW)
  const preview: SourcesRect = { x: x0 + Math.round((innerW - previewW) / 2), y, width: previewW, height: 220 }
  y += 220 + 8
  const image: SourcesRect = { x: x0 + Math.round((innerW - 160) / 2), y, width: 160, height: 36 }
  y += 36
  let status: SourcesRect | null = null
  if (hasStatus) {
    status = { x: x0, y: y + 8, width: innerW, height: 18 }
    y += 8 + 18
  }
  y += 8
  const hint: SourcesRect = { x: x0, y, width: innerW, height: 18 }
  return { mask: main, panel, header, close, preview, row: { image }, status, hint }
}

/** #t209b 报告单折叠几何(toggle 恒在;text 随折叠开)。 */
export interface SourcesDebugFoldGeom {
  toggle: SourcesRect
  text: SourcesRect | null
}

/** #t209b 调试报告几何(头/请求/五折叠;endY=报告底)。 */
export interface SourcesDebugReportGeom {
  card: SourcesRect
  head: SourcesRect
  request: SourcesRect | null
  requestBody: SourcesDebugFoldGeom | null
  error: {
    line: SourcesRect
    msg: SourcesRect
    stackToggle: SourcesRect | null
    stackText: SourcesRect | null
  } | null
  logs: SourcesDebugFoldGeom | null
  result: SourcesDebugFoldGeom | null
  raw: SourcesDebugFoldGeom | null
  endY: number
}

/** #t209b 编辑器卡几何(列表之后、整路由滚动流内;t209c 字典区插在其前)。 */
export interface SourcesEditorLayoutResult {
  card: SourcesRect
  title: SourcesRect
  fields: {
    name: SourcesRect
    url: SourcesRect
    group: SourcesRect
    type: SourcesRect
    enabled: SourcesRect
    explore: SourcesRect
  }
  json: SourcesRect
  actions: { save: SourcesRect; close: SourcesRect }
  hint: SourcesRect
  debug: { type: SourcesRect; input: SourcesRect; run: SourcesRect; hint: SourcesRect }
  report: SourcesDebugReportGeom | null
  endY: number
}

/**
 * 编辑器卡布局(单列流式;旧 L10651–10731 口径)。editor 非对象 → null;
 * folds 非法 → 默认(仅解析结果展开)。报告仅 result 非空时布局。
 */
export function sourcesEditorLayout(input: {
  x: number
  width: number
  startY: number
  editor: GpuSourcesEditor | null | undefined
  folds: SourcesDebugFolds | null | undefined
}): SourcesEditorLayoutResult | null {
  const ed = input.editor
  if (!ed || typeof ed !== 'object') return null
  const folds: SourcesDebugFolds =
    input.folds && typeof input.folds === 'object' ? input.folds : sourcesDebugFoldsDefault()
  const x = input.x
  const width = input.width
  const pad = 16
  const innerW = Math.max(0, width - pad * 2)
  const x0 = x + pad
  const card: SourcesRect = { x, y: input.startY, width, height: 0 }
  let y = card.y + pad
  const title: SourcesRect = { x: x0, y, width: innerW, height: 28 }
  y += 28 + 8
  const field = (): SourcesRect => ({ x: x0, y, width: innerW, height: 36 })
  const fields = {
    name: field(),
    url: field(),
    group: field(),
    type: { x: x0, y, width: Math.min(240, innerW), height: 36 } as SourcesRect,
    enabled: { x: x0, y, width: innerW, height: 28 } as SourcesRect,
    explore: { x: x0, y, width: innerW, height: 28 } as SourcesRect,
  }
  y += 36 + 8 // name
  fields.url = { x: x0, y, width: innerW, height: 36 }
  y += 36 + 8
  fields.group = { x: x0, y, width: innerW, height: 36 }
  y += 36 + 8
  fields.type = { x: x0, y, width: Math.min(240, innerW), height: 36 }
  y += 36 + 8
  fields.enabled = { x: x0, y, width: innerW, height: 28 }
  y += 28 + 8
  fields.explore = { x: x0, y, width: innerW, height: 28 }
  y += 28 + 8
  const json: SourcesRect = { x: x0, y, width: innerW, height: 240 }
  y += 240 + 8
  const actions = {
    save: { x: x0, y, width: 88, height: 36 } as SourcesRect,
    close: { x: x0 + 96, y, width: 88, height: 36 } as SourcesRect,
  }
  y += 36 + 8
  const hint: SourcesRect = { x: x0, y, width: innerW, height: 18 }
  y += 18 + 8
  const debug = {
    type: { x: x0, y, width: 140, height: 36 } as SourcesRect,
    input: { x: x0 + 148, y, width: Math.max(0, innerW - 148 - 84), height: 36 } as SourcesRect,
    run: { x: x0 + innerW - 76, y, width: 76, height: 36 } as SourcesRect,
    hint: { x: x0, y: y + 36 + 8, width: innerW, height: 18 } as SourcesRect,
  }
  y = debug.hint.y + 18 + 8
  // -- 调试报告(result 非空才布局;折叠高度随 folds)--
  let report: SourcesDebugReportGeom | null = null
  const result = ed.debug?.result
  if (result && typeof result === 'object') {
    const rp = 12
    const rx = x0
    const reportCard: SourcesRect = { x: rx, y, width: innerW, height: 0 }
    let ry = y + rp
    const head: SourcesRect = { x: rx + rp, y: ry, width: innerW - rp * 2, height: 20 }
    ry += 20 + 8
    let request: SourcesRect | null = null
    if (result.request && typeof result.request === 'object') {
      request = { x: rx + rp, y: ry, width: innerW - rp * 2, height: 18 }
      ry += 18 + 8
    }
    const foldGeom = (open: boolean): SourcesDebugFoldGeom => {
      const toggle: SourcesRect = { x: rx + rp, y: ry, width: innerW - rp * 2, height: 24 }
      ry += 24
      let text: SourcesRect | null = null
      if (open) {
        text = { x: rx + rp, y: ry + 4, width: innerW - rp * 2, height: 120 }
        ry += 4 + 120 + 8
      } else {
        ry += 8
      }
      return { toggle, text }
    }
    let requestBody: SourcesDebugFoldGeom | null = null
    if (typeof result.request?.body === 'string' && result.request.body !== '') {
      requestBody = foldGeom(folds.requestBody === true)
    }
    let error: SourcesDebugReportGeom['error'] = null
    if (result.error) {
      const line: SourcesRect = { x: rx + rp, y: ry, width: innerW - rp * 2, height: 18 }
      ry += 18 + 4
      const msg: SourcesRect = { x: rx + rp, y: ry, width: innerW - rp * 2, height: 18 }
      ry += 18 + 4
      let stackToggle: SourcesRect | null = null
      let stackText: SourcesRect | null = null
      if (sourcesDebugStackText(result) !== '') {
        stackToggle = { x: rx + rp, y: ry, width: innerW - rp * 2, height: 24 }
        ry += 24
        if (folds.stack === true) {
          stackText = { x: rx + rp, y: ry + 4, width: innerW - rp * 2, height: 120 }
          ry += 4 + 120 + 8
        } else {
          ry += 8
        }
      }
      error = { line, msg, stackToggle, stackText }
    }
    let logs: SourcesDebugFoldGeom | null = null
    if (Array.isArray(result.logs) && result.logs.length > 0) logs = foldGeom(folds.logs === true)
    let resultFold: SourcesDebugFoldGeom | null = null
    if (result.result !== null && result.result !== undefined) resultFold = foldGeom(folds.result === true)
    let raw: SourcesDebugFoldGeom | null = null
    if (typeof result.raw === 'string' && result.raw !== '') raw = foldGeom(folds.raw === true)
    const endY = ry + rp - 8
    reportCard.height = Math.max(0, endY - reportCard.y)
    report = { card: reportCard, head, request, requestBody, error, logs, result: resultFold, raw, endY }
    y = endY
  }
  card.height = Math.max(0, y + pad - card.y)
  return {
    card,
    title,
    fields,
    json,
    actions,
    hint,
    debug,
    report,
    endY: card.y + card.height,
  }
}

/**
 * #t209b 模态原生字段门控:模态覆盖层打开时,场景只供给该模态自己的原生字段。
 *
 * 根因(t209b E2E 实测):NativeInputLayer 的真实 input/select/textarea 是 canvas
 * 之上的 DOM 叠层、不参与语义命中;模态打开时若继续供给工具栏/列表/编辑器字段,
 * 这些字段会几何盖住模态按钮吞点击(E2E:扫码弹层开时「排序」select 盖住扫码
 * 关闭钮中心,点关闭被吞并 focus 上抛 sources-sort)。
 *
 * 返回值语义(场景 sourcesFieldSpecs 据此供给):
 * - 'qr'     扫码弹层开:不供给任何原生字段(弹层内无原生字段);
 * - 'import' 导入弹层开:只供给导入 JSON/地址 textarea + JS textarea(jsOpen 时);
 * - 'group'  分组管理弹层开:只供给行草稿 input + 新建分组名 input;
 * - null     无模态:常态供给全部字段(工具栏/更多行/编辑器卡)。
 *
 * 优先级与 hitTestControls 的 dialog 逆序(后声明在上)一致:扫码 > 导入 > 分组。
 * 入参为几何数据上三个弹层的存在性(几何仅在弹层打开时构建,非空即开);
 * null/undefined/非法值缺省安全返回 null。
 */
export type SourcesModalFieldGate = 'qr' | 'import' | 'group' | null

export function sourcesModalFieldGate(sd: {
  qrSheet?: unknown
  importSheet?: unknown
  groupSheet?: unknown
} | null | undefined): SourcesModalFieldGate {
  if (!sd || typeof sd !== 'object') return null
  if (sd.qrSheet) return 'qr'
  if (sd.importSheet) return 'import'
  if (sd.groupSheet) return 'group'
  return null
}
