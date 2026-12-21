/**
 * #t203a 阅读器书内搜索:桥接口、视图类型、searchInBook 响应规范化、
 * 提示文案与 GPU 面板纯布局。
 *
 * 与 reader-shell.ts 的关系:壳层持有状态与异步调用(桥 RPC、原生输入层),
 * 本模块只提供无副作用的纯函数/类型/布局(绘制命中、语义节点、statePublic 视图同源)。
 * 无 searchBridge 注入时壳层不使用本模块任何状态(顶栏 search 保持 onSearch 旧行为)。
 */

import type { SemanticRect } from './ui-semantic'

/** #t203a 搜索桥:call RPC(searchInBook)+ 书籍上下文 + 原生输入宿主。 */
export interface ReaderSearchBridge {
  call: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
  bookId: string
  /** 原生输入叠层宿主(position:relative 容器);缺失时不接管顶栏 search。 */
  nativeHost?: HTMLElement
}

/** searchInBook 单条命中(规范化后;pageHint 仅响应携带时存在)。 */
export interface SearchResultItem {
  chapterIndex: number
  chapterTitle: string
  count: number
  snippet: string
  pageHint?: number
}

/** searchInBook 单条章节失败(规范化后)。 */
export interface SearchErrorItem {
  chapterIndex: number
  chapterTitle: string
  message: string
}

/** #t203a 搜索状态视图(statePublic().search);无 searchBridge 或缺 nativeHost 时整个 search 为 null。 */
export interface ReaderSearchView {
  /** 搜索面板打开(模态)。 */
  panelOpen: boolean
  /** 输入框当前值(原生 input 实时同步)。 */
  query: string
  /** 本次搜索发起时的 key(query.trim())。 */
  usedKey: string
  /** 搜索在飞(busy 时 search/continue 禁用、stop 可用)。 */
  busy: boolean
  /** 已发起过搜索(首次 startSearch 起;progress/空态/继续的前提)。 */
  started: boolean
  /** 最近一次成功响应 done===true。 */
  done: boolean
  /** 用户停止(在飞时点停止;继续可用)。 */
  stopped: boolean
  /** 已搜索章数(最近一次成功响应的 nextIndex;初始 0)。 */
  scanned: number
  /** 分页游标(继续搜索 fromIndex;与 scanned 同值同源)。 */
  nextIndex: number
  results: SearchResultItem[]
  errors: SearchErrorItem[]
  /** 提示文案(进度/空态/停止/错误/请输入关键词)。 */
  hint: string
}

// ---------- 响应规范化 ----------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 有限非负整数 → trunc;否则回落 fallback。 */
function nonNegInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : fallback
}

/**
 * 单条命中规范化:非对象 → null(丢弃不抛错);其余字段给安全默认
 * (chapterTitle/snippet 缺失 → 空串,count/chapterIndex 缺失/非法 → 0)。
 */
export function normalizeSearchResult(input: unknown): SearchResultItem | null {
  if (!isPlainObject(input)) return null
  const rec: SearchResultItem = {
    chapterIndex: nonNegInt(input.chapterIndex, 0),
    chapterTitle: typeof input.chapterTitle === 'string' ? input.chapterTitle : '',
    count: nonNegInt(input.count, 0),
    snippet: typeof input.snippet === 'string' ? input.snippet : '',
  }
  if (typeof input.pageHint === 'number' && Number.isFinite(input.pageHint) && input.pageHint >= 0) {
    rec.pageHint = Math.trunc(input.pageHint)
  }
  return rec
}

/** 单条章节失败规范化:非对象或 message 非字符串 → null(丢弃);chapterTitle 缺失 → 空串。 */
export function normalizeSearchError(input: unknown): SearchErrorItem | null {
  if (!isPlainObject(input)) return null
  return {
    chapterIndex: nonNegInt(input.chapterIndex, 0),
    chapterTitle: typeof input.chapterTitle === 'string' ? input.chapterTitle : '',
    message: typeof input.message === 'string' ? input.message : '',
  }
}

/** searchInBook 响应解析结果;nextIndex=null 表示缺失/非法(调用方保持原值)。 */
export interface ParsedSearchResponse {
  results: SearchResultItem[]
  errors: SearchErrorItem[]
  /** 安全整数钳制 ≥0;缺失/非法 → null。 */
  nextIndex: number | null
  done: boolean
}

/**
 * searchInBook 响应解析:非对象(字符串/数字/null/数组)→ null(按失败提示处理,
 * 不出 pageerror);results/errors 非数组按空处理,逐项规范化(非法项丢弃);
 * nextIndex 非有限非负数 → null;done 严格 ===true。
 */
export function parseSearchResponse(res: unknown): ParsedSearchResponse | null {
  if (!isPlainObject(res)) return null
  const results: SearchResultItem[] = []
  if (Array.isArray(res.results)) {
    for (const item of res.results) {
      const rec = normalizeSearchResult(item)
      if (rec) results.push(rec)
    }
  }
  const errors: SearchErrorItem[] = []
  if (Array.isArray(res.errors)) {
    for (const item of res.errors) {
      const rec = normalizeSearchError(item)
      if (rec) errors.push(rec)
    }
  }
  let nextIndex: number | null = null
  if (typeof res.nextIndex === 'number' && Number.isFinite(res.nextIndex) && res.nextIndex >= 0) {
    nextIndex = Math.trunc(res.nextIndex)
  }
  return { results, errors, nextIndex, done: res.done === true }
}

/** 命中总数(results 的 count 之和;进度/汇总文案用)。 */
export function totalSearchHits(results: readonly SearchResultItem[]): number {
  let total = 0
  for (const r of results) total += r.count
  return total
}

// ---------- 文案 ----------

export const SEARCH_PANEL_TITLE = '书内搜索'
/** 原生关键词输入字段 id(data-native-field;不进语义注册表)。 */
export const SEARCH_INPUT_FIELD_ID = 'reader-search-input'
export const SEARCH_HINT_EMPTY_KEY = '请输入关键词'
export const SEARCH_HINT_SEARCHING = '正在搜索…'
export const SEARCH_HINT_STOPPED = '已停止，可继续搜索'
export const SEARCH_HINT_CONTINUE = '继续搜索以查找后续章节'
export const SEARCH_HINT_BAD_RESPONSE = '搜索失败：响应格式异常'
export const SEARCH_EMPTY_TEXT = '没有找到相关章节'
export const SEARCH_INPUT_PLACEHOLDER = '输入关键词'
export const SEARCH_INPUT_LABEL = '搜索关键词'

/** done 汇总文案(空结果/有命中/仅失败三分支;有命中且带失败章时附加失败数)。 */
export function searchDoneHint(results: readonly SearchResultItem[], errors: readonly SearchErrorItem[]): string {
  const total = totalSearchHits(results)
  if (results.length === 0 && errors.length === 0) return '没有找到相关章节，换个关键词试试'
  if (results.length > 0) {
    return errors.length > 0 ? `已搜完，共 ${total} 处命中，失败 ${errors.length} 章` : `已搜完，共 ${total} 处命中`
  }
  return `已搜完，失败 ${errors.length} 章，可换个关键词试试`
}

/** RPC 异常文案:error.message / String(err);空 → 「未知错误」。 */
export function searchErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.length > 0 ? msg : '未知错误'
}

/** 结果行章节名:chapterTitle 缺失回落「第 N 章」(1 起)。 */
export function searchResultTitle(rec: Pick<SearchResultItem, 'chapterIndex' | 'chapterTitle'>): string {
  return rec.chapterTitle.length > 0 ? rec.chapterTitle : `第 ${rec.chapterIndex + 1} 章`
}

/** 进度文案:`已搜索 N 章 · 命中 M`。 */
export function searchProgressText(nextIndex: number, totalHits: number): string {
  return `已搜索 ${nextIndex} 章 · 命中 ${totalHits}`
}

/** 失败行文案:`章节名：message`。 */
export function searchErrorText(err: Pick<SearchErrorItem, 'chapterIndex' | 'chapterTitle' | 'message'>): string {
  const title = err.chapterTitle.length > 0 ? err.chapterTitle : `第 ${err.chapterIndex + 1} 章`
  return `${title}：${err.message}`
}

// ---------- GPU 面板纯布局 ----------

/** 面板最大宽(1280×800 约 600;≤ vw-16)。 */
export const SEARCH_PANEL_MAX_W = 600
/** 面板距视口四边最小边距(宽/高都 ≤ 视口 - 16)。 */
export const SEARCH_MARGIN = 16
/** 标题行高(标题 + 关闭按钮)。 */
export const SEARCH_HEADER_H = 52
/** 输入行高(原生 input 叠层几何同源)。 */
export const SEARCH_INPUT_H = 44
/** 按钮高(卡片:关键按钮 ≥44)。 */
export const SEARCH_BTN_H = 44
/** 搜索/停止按钮宽(窄视口自动缩)。 */
export const SEARCH_BTN_W = 80
/** 结果行高(标题行 + snippet 行)。 */
export const SEARCH_ROW_H = 56
/** 失败行高(单行)。 */
export const SEARCH_ERR_H = 40
/** 单行消息高(空态)。 */
export const SEARCH_MSG_H = 40
/** hint/进度行高。 */
export const SEARCH_HINT_H = 26
/** 面板左右内边距。 */
export const SEARCH_PAD_X = 14
/** 面板上下内边距。 */
export const SEARCH_PAD_Y = 12
/** 区块间距。 */
export const SEARCH_GAP = 8

/** 可见结果行(index 为 results 全列表下标;rect 已裁到列表视口)。 */
export interface SearchRowLayout {
  index: number
  rect: SemanticRect
}

/** 面板布局(绘制/命中/语义/原生字段规格同源);视口非法时 null。 */
export interface SearchLayout {
  panel: SemanticRect
  /** 标题区(关闭按钮左侧;heading 语义节点 bounds)。 */
  heading: SemanticRect
  close: SemanticRect
  /** GPU 输入框(原生 input 叠层与其几何一致)。 */
  input: SemanticRect
  search: SemanticRect
  stop: SemanticRect
  continue: SemanticRect
  /** hint 行(hint 非空时)。 */
  hint: SemanticRect | null
  /** 进度行(started 时)。 */
  progress: SemanticRect | null
  /** 结果/失败滚动区(裁剪视口)。 */
  list: SemanticRect
  rows: SearchRowLayout[]
  errorRows: SearchRowLayout[]
  /** 空态消息(started && done && results 空时)。 */
  empty: SemanticRect | null
  /** 钳制后的列表滚动偏移。 */
  scrollTop: number
  /** 列表内容总高。 */
  contentH: number
}

/**
 * 面板布局纯函数:宽 min(600, max(240, w-16))、高按内容(min(maxPanelH, 固定区+列表区)),
 * 视口居中;结构 = 标题行(标题+关闭)/输入行/按钮行(搜索/停止/继续)/hint 行/进度行/
 * 结果+失败滚动区(仅可见行,rect 裁到视口;滚出的行不产布局/语义)。
 * busy 只影响按钮禁用语义(壳层判定),不影响几何。
 */
export function computeSearchLayout(
  w: number,
  h: number,
  opts: {
    results: readonly SearchResultItem[]
    errors: readonly SearchErrorItem[]
    started: boolean
    done: boolean
    busy: boolean
    hint: string
    scrollTop: number
  },
): SearchLayout | null {
  if (w <= 0 || h <= 0) return null
  const panelW = Math.min(SEARCH_PANEL_MAX_W, Math.max(240, w - SEARCH_MARGIN))
  const inner = panelW - SEARCH_PAD_X * 2
  const maxPanelH = Math.max(SEARCH_HEADER_H + SEARCH_PAD_Y * 2 + SEARCH_MSG_H, h - SEARCH_MARGIN)
  // 固定区:上下边距 + 标题 + 输入 + 按钮 + (hint 行) + (进度行)。
  const hintBlock = opts.hint.length > 0
  const progressBlock = opts.started
  let fixedH =
    SEARCH_PAD_Y * 2 + SEARCH_HEADER_H + SEARCH_GAP + SEARCH_INPUT_H + SEARCH_GAP + SEARCH_BTN_H
  if (hintBlock) fixedH += SEARCH_GAP + SEARCH_HINT_H
  if (progressBlock) fixedH += SEARCH_GAP + SEARCH_HINT_H
  fixedH += SEARCH_GAP // 最后一个固定行与列表之间的 GAP(listY = curY + GAP),panelH 需为整段列表留位。
  // 列表内容高:结果行 + 失败行 + (空态消息)。
  const showEmpty = opts.started && opts.done && opts.results.length === 0
  const contentH =
    opts.results.length * SEARCH_ROW_H + opts.errors.length * SEARCH_ERR_H + (showEmpty ? SEARCH_MSG_H : 0)
  const listAvail = maxPanelH - fixedH
  const listH = contentH === 0 ? SEARCH_MSG_H : Math.max(SEARCH_MSG_H, Math.min(contentH, Math.max(SEARCH_MSG_H, listAvail)))
  const panelH = Math.min(maxPanelH, fixedH + listH)
  const panelX = Math.round((w - panelW) / 2)
  const panelY = Math.round((h - panelH) / 2)
  const panel: SemanticRect = { x: panelX, y: panelY, width: panelW, height: panelH }
  const headerY = panelY + SEARCH_PAD_Y
  const heading: SemanticRect = {
    x: panelX + SEARCH_PAD_X,
    y: headerY,
    width: panelW - SEARCH_PAD_X * 2 - SEARCH_BTN_H - SEARCH_GAP,
    height: SEARCH_HEADER_H,
  }
  const close: SemanticRect = {
    x: panelX + panelW - SEARCH_PAD_X - SEARCH_BTN_H,
    y: headerY + (SEARCH_HEADER_H - SEARCH_BTN_H) / 2,
    width: SEARCH_BTN_H,
    height: SEARCH_BTN_H,
  }
  const inputY = headerY + SEARCH_HEADER_H + SEARCH_GAP
  const input: SemanticRect = { x: panelX + SEARCH_PAD_X, y: inputY, width: inner, height: SEARCH_INPUT_H }
  // 按钮行:搜索/停止定宽;继续吃剩余宽;窄到放不下时搜索/停止同步收窄。
  const btnY = inputY + SEARCH_INPUT_H + SEARCH_GAP
  let btnW = SEARCH_BTN_W
  let continueW = inner - btnW * 2 - SEARCH_GAP * 2
  if (continueW < 72) {
    btnW = Math.max(56, (inner - SEARCH_GAP * 2 - 72) / 2)
    continueW = inner - btnW * 2 - SEARCH_GAP * 2
  }
  const btnX = panelX + SEARCH_PAD_X
  const search: SemanticRect = { x: btnX, y: btnY, width: btnW, height: SEARCH_BTN_H }
  const stop: SemanticRect = { x: btnX + btnW + SEARCH_GAP, y: btnY, width: btnW, height: SEARCH_BTN_H }
  const continueRect: SemanticRect = { x: stop.x + btnW + SEARCH_GAP, y: btnY, width: continueW, height: SEARCH_BTN_H }
  let curY = btnY + SEARCH_BTN_H
  let hint: SemanticRect | null = null
  if (hintBlock) {
    const hintY = curY + SEARCH_GAP
    hint = { x: btnX, y: hintY, width: inner, height: SEARCH_HINT_H }
    curY = hintY + SEARCH_HINT_H
  }
  let progress: SemanticRect | null = null
  if (progressBlock) {
    const progressY = curY + SEARCH_GAP
    progress = { x: btnX, y: progressY, width: inner, height: SEARCH_HINT_H }
    curY = progressY + SEARCH_HINT_H
  }
  const listY = curY + SEARCH_GAP
  const list: SemanticRect = {
    x: btnX,
    y: listY,
    width: inner,
    // 列表底贴面板底(减下边距):必须用面板底边(panelY + panelH,绝对坐标),不能用 panelH(高度)减绝对 listY。
    height: Math.max(1, panelY + panelH - listY - SEARCH_PAD_Y),
  }
  // 滚动钳制。
  const scrollTopMax = Math.max(0, contentH - list.height)
  const scrollTop = contentH === 0 ? 0 : Math.min(Math.max(0, opts.scrollTop), scrollTopMax)
  // 仅可见项参与绘制/命中/语义;rect 裁到列表视口(滚出的行不残留)。
  const rows: SearchRowLayout[] = []
  const errorRows: SearchRowLayout[] = []
  let empty: SemanticRect | null = null
  let cursor = 0
  const visit = (rect: SemanticRect | null, accept: (r: SemanticRect) => void): void => {
    if (rect === null) return
    const top = Math.max(rect.y, list.y)
    const bottom = Math.min(rect.y + rect.height, list.y + list.height)
    if (bottom - top < 8) return
    accept({ x: rect.x, y: top, width: rect.width, height: bottom - top })
  }
  const itemY = (i: number, h: number): SemanticRect => ({
    x: list.x,
    y: list.y + i - scrollTop,
    width: list.width,
    height: h,
  })
  opts.results.forEach((_, idx) => {
    const rect = itemY(cursor, SEARCH_ROW_H)
    cursor += SEARCH_ROW_H
    visit(rect, (r) => rows.push({ index: idx, rect: r }))
  })
  opts.errors.forEach((_, idx) => {
    const rect = itemY(cursor, SEARCH_ERR_H)
    cursor += SEARCH_ERR_H
    visit(rect, (r) => errorRows.push({ index: idx, rect: r }))
  })
  if (showEmpty) {
    const rect = itemY(cursor, SEARCH_MSG_H)
    visit(rect, (r) => {
      empty = r
    })
  }
  return { panel, heading, close, input, search, stop, continue: continueRect, hint, progress, list, rows, errorRows, empty, scrollTop, contentH }
}
