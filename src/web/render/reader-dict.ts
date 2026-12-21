// #t203c 阅读器词典:查词入口/词典面板的纯布局、响应解析与文案模块。
// 无副作用、不触 DOM/网络;壳层(reader-shell.ts)持有状态与异步调用,
// 本模块只提供类型、常量、纯函数与布局计算(与 reader-search.ts 同模式)。
// 查询并发复用 src/core/dict/lookup-all.ts(enabledDictRules + lookupAll),不在本模块复制。

import type { DictLookupOutcome } from '../../core/dict/lookup-all'
import type { SemanticRect } from './ui-semantic'

/** #t203c 词典桥:call 走远端 listDictRules/lookupDict;nativeHost 承载原生输入;openUrl 打开原页。 */
export interface ReaderDictBridge {
  call: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
  /** 原生输入叠层的宿主容器(position:relative);缺省时查词按钮 disabled。 */
  nativeHost?: HTMLElement
  /** 打开原页;缺省实现 window.open(url, '_blank', 'noopener')。 */
  openUrl?: (url: string) => void
}

/** listDictRules 返回的单条规则(字段至少 id/name/enabled;enabled 缺省视为启用)。 */
export interface DictRule {
  id: string
  name: string
  enabled?: boolean
}

/** statePublic().dict 视图(无 dictBridge 时为 null)。 */
export interface ReaderDictView {
  panelOpen: boolean
  loadingRules: boolean
  rulesError: string | null
  /** 启用规则数(enabledDictRules 过滤后;决定标签页与空态)。 */
  rulesCount: number
  busy: boolean
  query: string
  /** 按 lookupAll 输出顺序(含失败字典)。 */
  results: DictLookupOutcome[]
  activeId: string | null
  hint: string
  notice: string | null
  /** 结果区滚动偏移(布局钳制后;附加字段供 E2E 断言)。 */
  scrollTop: number
  /** 复制在飞(附加字段)。 */
  copying: boolean
}

// ---- 文案(界面规范:2–4 字、全角标点) ----

export const DICT_PANEL_TITLE = '查词'
export const DICT_INPUT_FIELD_ID = 'reader-dict-query'
export const DICT_INPUT_LABEL = '要查的词'
export const DICT_INPUT_PLACEHOLDER = '输入要查的词'
export const DICT_SEL_LABEL = '查词'
export const DICT_BTN_LOOKUP = '查询'
export const DICT_BTN_CLOSE = '关闭'
export const DICT_BTN_COPY = '复制'
export const DICT_BTN_OPEN = '打开原页'
export const DICT_BTN_RETRY = '重试'
export const DICT_HINT_EMPTY_QUERY = '请输入要查的词'
export const DICT_HINT_LOADING = '正在加载字典…'
export const DICT_RULES_ERROR = '字典列表加载失败'
export const DICT_EMPTY_TITLE = '还没有启用的字典'
export const DICT_EMPTY_DESC = '添加并启用字典后，选词即可查词'
export const DICT_LOOKUP_FAILED = '查询失败：'
export const DICT_UNKNOWN_ERROR = '未知错误'
export const DICT_NO_TEXT = '（没有提取到释义）'
export const DICT_NOTICE_COPIED = '已复制'
export const DICT_NOTICE_COPY_FAILED = '复制失败'
/** 失败标签后缀(「古汉语 失败」)。 */
export const DICT_TAB_FAILED = ' 失败'
export const DICT_RESULT_LABEL = '释义'

// ---- 布局常量(与 reader-search 同尺度;可点区域 ≥44) ----

export const DICT_PANEL_MAX_W = 520
export const DICT_MARGIN = 16
export const DICT_HEADER_H = 52
export const DICT_INPUT_H = 44
export const DICT_BTN_H = 44
export const DICT_LOOKUP_W = 80
export const DICT_TAB_H = 44
export const DICT_TAB_ROW_GAP = 4
export const DICT_TAB_MIN_W = 72
export const DICT_MSG_H = 40
export const DICT_HINT_H = 26
export const DICT_PAD_X = 14
export const DICT_PAD_Y = 12
export const DICT_GAP = 8
export const DICT_FONT_BODY = 15
/** 释义正文行高(换行绘制与滚动裁剪同源)。 */
export const DICT_LINE_H = 23
/** 释义区上下内边距(内容总高 = 行数×行高 + 2×此值)。 */
export const DICT_LIST_PAD_Y = 12

// ---- 响应解析 ----

/**
 * listDictRules 响应解析:非对象/数组、rules 非数组 → [];
 * 逐项要求 id 为非空字符串、name 为字符串,否则跳过;enabled 仅 boolean 时保留;
 * 保持服务端顺序(不在这里过滤 enabled——壳层用 core enabledDictRules 过滤)。
 */
export function parseDictRulesResponse(res: unknown): DictRule[] {
  if (!res || typeof res !== 'object' || Array.isArray(res)) return []
  const raw = (res as { rules?: unknown }).rules
  if (!Array.isArray(raw)) return []
  const rules: DictRule[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as { id?: unknown; name?: unknown; enabled?: unknown }
    if (typeof r.id !== 'string' || r.id.length === 0) continue
    if (typeof r.name !== 'string') continue
    const rule: DictRule = { id: r.id, name: r.name }
    if (typeof r.enabled === 'boolean') rule.enabled = r.enabled
    rules.push(rule)
  }
  return rules
}

// ---- 结果文案 ----

/** 标签名:成功「名称」,失败「名称 失败」。 */
export function dictTabName(outcome: DictLookupOutcome): string {
  return outcome.ok ? outcome.name : `${outcome.name}${DICT_TAB_FAILED}`
}

/** 释义区文本:失败「查询失败：<error>」(error 缺省「未知错误」);成功空 text 显示占位。 */
export function dictResultText(outcome: DictLookupOutcome): string {
  if (!outcome.ok) {
    const err = typeof outcome.error === 'string' ? outcome.error : ''
    return `${DICT_LOOKUP_FAILED}${err.length > 0 ? err : DICT_UNKNOWN_ERROR}`
  }
  return typeof outcome.text === 'string' && outcome.text.length > 0 ? outcome.text : DICT_NO_TEXT
}

/** 复制可用:成功且 text 为非空字符串。 */
export function dictResultCopyable(outcome: DictLookupOutcome | null): boolean {
  return outcome !== null && outcome.ok && typeof outcome.text === 'string' && outcome.text.length > 0
}

/** 打开原页可用:成功且 url 为非空字符串。 */
export function dictResultOpenable(outcome: DictLookupOutcome | null): boolean {
  return outcome !== null && outcome.ok && typeof outcome.url === 'string' && outcome.url.length > 0
}

/** 错误对象 → 文案(Error 取 message||name,其余 String;与 lookup-all 口径一致)。 */
export function dictErrorText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name
  if (err && typeof err === 'object') {
    const m = (err as { message?: unknown }).message
    if (typeof m === 'string' && m.length > 0) return m
  }
  return String(err)
}

// ---- 文本换行(纯函数;measure 注入,绘制/裁剪同源) ----

/** 按 \n 分段、段内逐字符贪心换行;maxWidth<=0 时原样单行。 */
export function wrapDictText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  if (maxWidth <= 0) return text.split('\n')
  const lines: string[] = []
  for (const para of text.split('\n')) {
    if (para.length === 0) {
      lines.push('')
      continue
    }
    let cur = ''
    for (const ch of para) {
      const next = cur + ch
      if (cur.length > 0 && measure(next) > maxWidth) {
        lines.push(cur)
        cur = ch
      } else {
        cur = next
      }
    }
    lines.push(cur)
  }
  return lines
}

// ---- 面板布局 ----

export interface DictTabLayout {
  index: number
  rect: SemanticRect
}

/** 可见文本行(y 为绘制 yTop,已应用 scrollTop;只含完整落在列表视口内的行)。 */
export interface DictLineLayout {
  text: string
  y: number
}

/** 面板布局(绘制/命中/语义/原生字段规格同源);视口非法时 null。 */
export interface DictLayout {
  panel: SemanticRect
  /** 标题区(关闭按钮左侧;heading 语义节点 bounds)。 */
  heading: SemanticRect
  close: SemanticRect
  /** GPU 输入框(原生 input 叠层与其几何一致;查询按钮在右侧)。 */
  input: SemanticRect
  lookup: SemanticRect
  /** 状态行(notice/hint 非空时)。 */
  status: SemanticRect | null
  statusText: string | null
  /** 标签栏(有结果时);标签换行不溢出面板。 */
  tablist: SemanticRect | null
  tabs: DictTabLayout[]
  /** 释义滚动区(裁剪视口;仅 scrollbox 语义,滚出内容不产布局)。 */
  list: SemanticRect | null
  lines: DictLineLayout[]
  contentH: number
  /** 规则加载失败区(错误文字 + 重试按钮)。 */
  error: SemanticRect | null
  retry: SemanticRect | null
  /** 空态区(无启用字典)。 */
  emptyTitle: SemanticRect | null
  emptyDesc: SemanticRect | null
  /** 底部操作行(有结果时):复制/打开原页。 */
  copy: SemanticRect | null
  open: SemanticRect | null
  /** 钳制后的滚动偏移。 */
  scrollTop: number
}

/**
 * 面板布局纯函数:宽 min(520, max(240, w-16))、高按内容;视口居中;
 * 结构 = 标题行(标题+关闭)/输入行(输入框+查询)/状态行(hint/notice)/
 * body(加载 | 错误+重试 | 空态 | 标签栏+释义滚动区)/操作行(复制+打开原页,仅有结果时)。
 * 释义文本 wrapDictText 换行、scrollTop 钳制、只产完整可见行——绘制/命中/裁剪同源。
 */
export function computeDictPanelLayout(
  w: number,
  h: number,
  opts: {
    results: readonly DictLookupOutcome[]
    activeId: string | null
    loadingRules: boolean
    rulesError: string | null
    /** 启用规则数(空态判定:0 且非加载中且无错误 → 空态)。 */
    rulesCount: number
    busy: boolean
    hint: string
    notice: string | null
    scrollTop: number
    measure?: (text: string, fontSize: number) => number
  },
): DictLayout | null {
  if (w <= 0 || h <= 0) return null
  const measure = opts.measure ?? ((_s: string, fs: number) => _s.length * fs)
  const panelW = Math.min(DICT_PANEL_MAX_W, Math.max(240, w - DICT_MARGIN))
  const inner = panelW - DICT_PAD_X * 2
  const minPanelH = DICT_PAD_Y * 2 + DICT_HEADER_H + DICT_GAP + DICT_INPUT_H
  const maxPanelH = Math.max(minPanelH, h - DICT_MARGIN)

  const showStatus = (opts.notice !== null && opts.notice.length > 0) || opts.hint.length > 0
  const statusText =
    opts.notice !== null && opts.notice.length > 0 ? opts.notice : opts.hint.length > 0 ? opts.hint : null

  // body 状态:加载 > 规则错误 > 有结果 > 空态(规则已加载且无启用)> 无(仅提示)。
  const hasResults = opts.results.length > 0
  const bodyState: 'loading' | 'error' | 'results' | 'empty' | 'none' = opts.loadingRules
    ? 'loading'
    : opts.rulesError !== null
      ? 'error'
      : hasResults
        ? 'results'
        : opts.rulesCount === 0
          ? 'empty'
          : 'none'

  // 标签栏行高(换行计算;有结果时)。
  let tablistH = 0
  const tabWidths: number[] = []
  if (bodyState === 'results') {
    for (const outcome of opts.results) {
      const wRaw = Math.ceil(measure(dictTabName(outcome), DICT_FONT_BODY)) + 28
      // #t203c-fix B2: 标签宽度钳制到面板内宽(超长名绘制时省略号截断;语义 name 保留完整)。
      tabWidths.push(Math.max(DICT_TAB_MIN_W, Math.min(wRaw, inner)))
    }
    let rows = 1
    let x = 0
    // #t203c-fix B2: 与下方放置循环同口径(含尾随间隙),否则行数低估、次行标签压到释义区。
    tabWidths.forEach((tw, i) => {
      if (i > 0 && x + tw > inner) {
        rows += 1
        x = 0
      }
      x += tw + DICT_TAB_ROW_GAP
    })
    tablistH = rows * DICT_TAB_H + (rows - 1) * DICT_TAB_ROW_GAP
  }

  // 释义文本先换行(宽度只依赖 inner,与列表高无关)→ 内容高驱动列表/面板高。
  let wrappedLines: string[] = []
  let contentH = 0
  if (bodyState === 'results') {
    const active = opts.results.find((r) => r.id === opts.activeId) ?? opts.results[0] ?? null
    if (active !== null) {
      wrappedLines = wrapDictText(dictResultText(active), Math.max(1, inner - DICT_PAD_X * 2), (s) =>
        measure(s, DICT_FONT_BODY),
      )
      contentH = wrappedLines.length * DICT_LINE_H + DICT_LIST_PAD_Y * 2
    }
  }

  // 固定区(不含列表):上下边距 + 标题 + 输入行 + (状态行) + (body 固定部) + (操作行)。
  let fixedH = DICT_PAD_Y * 2 + DICT_HEADER_H + DICT_GAP + DICT_INPUT_H
  if (showStatus) fixedH += DICT_GAP + DICT_HINT_H
  if (bodyState === 'loading') fixedH += DICT_GAP + DICT_MSG_H
  else if (bodyState === 'error') fixedH += DICT_GAP + DICT_MSG_H + DICT_GAP + DICT_BTN_H
  else if (bodyState === 'empty') fixedH += DICT_GAP + DICT_HINT_H + DICT_GAP + 22
  else if (bodyState === 'results') fixedH += DICT_GAP + tablistH + DICT_GAP + DICT_GAP + DICT_BTN_H
  const listAvail = maxPanelH - fixedH
  // 列表高:内容高与剩余空间取小(短释义面板收紧;长释义吃满剩余空间)。
  const listH = bodyState === 'results' ? Math.max(1, Math.min(contentH, Math.max(1, listAvail))) : 0
  const panelH = Math.min(maxPanelH, fixedH + listH)
  const panelX = Math.round((w - panelW) / 2)
  const panelY = Math.round((h - panelH) / 2)
  const panel: SemanticRect = { x: panelX, y: panelY, width: panelW, height: panelH }
  const btnX = panelX + DICT_PAD_X

  // 标题行。
  const headerY = panelY + DICT_PAD_Y
  const heading: SemanticRect = {
    x: btnX,
    y: headerY,
    width: inner - DICT_BTN_H - DICT_GAP,
    height: DICT_HEADER_H,
  }
  const close: SemanticRect = {
    x: panelX + panelW - DICT_PAD_X - DICT_BTN_H,
    y: headerY + (DICT_HEADER_H - DICT_BTN_H) / 2,
    width: DICT_BTN_H,
    height: DICT_BTN_H,
  }

  // 输入行:输入框 + 查询按钮(右侧定宽)。
  const inputY = headerY + DICT_HEADER_H + DICT_GAP
  const lookup: SemanticRect = {
    x: btnX + inner - DICT_LOOKUP_W,
    y: inputY,
    width: DICT_LOOKUP_W,
    height: DICT_INPUT_H,
  }
  const input: SemanticRect = {
    x: btnX,
    y: inputY,
    width: inner - DICT_LOOKUP_W - DICT_GAP,
    height: DICT_INPUT_H,
  }
  let curY = inputY + DICT_INPUT_H

  // 状态行(hint/notice)。
  let status: SemanticRect | null = null
  if (showStatus && statusText !== null) {
    const statusY = curY + DICT_GAP
    status = { x: btnX, y: statusY, width: inner, height: DICT_HINT_H }
    curY = statusY + DICT_HINT_H
  }

  // body。
  let error: SemanticRect | null = null
  let retry: SemanticRect | null = null
  let emptyTitle: SemanticRect | null = null
  let emptyDesc: SemanticRect | null = null
  let tablist: SemanticRect | null = null
  const tabs: DictTabLayout[] = []
  let list: SemanticRect | null = null
  if (bodyState === 'error') {
    const errY = curY + DICT_GAP
    error = { x: btnX, y: errY, width: inner, height: DICT_MSG_H }
    const retryY = errY + DICT_MSG_H + DICT_GAP
    const retryW = Math.max(DICT_TAB_MIN_W, Math.ceil(measure(DICT_BTN_RETRY, DICT_FONT_BODY)) + 28)
    retry = { x: btnX, y: retryY, width: retryW, height: DICT_BTN_H }
  } else if (bodyState === 'empty') {
    const emptyY = curY + DICT_GAP
    emptyTitle = { x: btnX, y: emptyY, width: inner, height: DICT_HINT_H }
    emptyDesc = { x: btnX, y: emptyY + DICT_HINT_H + DICT_GAP, width: inner, height: 22 }
  } else if (bodyState === 'results') {
    const tabY = curY + DICT_GAP
    tablist = { x: btnX, y: tabY, width: inner, height: tablistH }
    // 标签换行布局(不溢出面板)。
    let rowX = btnX
    let rowY = tabY
    opts.results.forEach((outcome, i) => {
      const tw = tabWidths[i] ?? DICT_TAB_MIN_W
      if (i > 0 && rowX + tw > btnX + inner) {
        rowX = btnX
        rowY += DICT_TAB_H + DICT_TAB_ROW_GAP
      }
      tabs.push({ index: i, rect: { x: rowX, y: rowY, width: tw, height: DICT_TAB_H } })
      rowX += tw + DICT_TAB_ROW_GAP
    })
    const listY = tabY + tablistH + DICT_GAP
    // 列表底边给操作行(复制/打开原页)让位:panelH - 固定区(fixedH 已含操作行) == listH。
    list = {
      x: btnX,
      y: listY,
      width: inner,
      height: Math.max(1, panelY + panelH - listY - DICT_PAD_Y - DICT_GAP - DICT_BTN_H),
    }
  }

  // 操作行(复制/打开原页;有结果时)。
  let copy: SemanticRect | null = null
  let open: SemanticRect | null = null
  if (bodyState === 'results') {
    const actionY = (list?.y ?? 0) + (list?.height ?? 0) + DICT_GAP
    const copyW = Math.max(DICT_TAB_MIN_W, Math.ceil(measure(DICT_BTN_COPY, DICT_FONT_BODY)) + 28)
    copy = { x: btnX, y: actionY, width: copyW, height: DICT_BTN_H }
    const openW = Math.max(DICT_TAB_MIN_W, Math.ceil(measure(DICT_BTN_OPEN, DICT_FONT_BODY)) + 28)
    open = { x: copy.x + copyW + DICT_GAP, y: actionY, width: openW, height: DICT_BTN_H }
  }

  // 释义行布局(应用 scrollTop;只产完整可见行——绘制/命中/裁剪同源)。
  const lines: DictLineLayout[] = []
  let scrollTop = 0
  if (bodyState === 'results' && list !== null) {
    const scrollTopMax = Math.max(0, contentH - list.height)
    scrollTop = Math.min(Math.max(0, opts.scrollTop), scrollTopMax)
    for (let i = 0; i < wrappedLines.length; i++) {
      const y = list.y + DICT_LIST_PAD_Y + i * DICT_LINE_H - scrollTop
      if (y >= list.y && y + DICT_LINE_H <= list.y + list.height) {
        lines.push({ text: wrappedLines[i], y })
      }
    }
  }

  return {
    panel,
    heading,
    close,
    input,
    lookup,
    status,
    statusText,
    tablist,
    tabs,
    list,
    lines,
    contentH,
    error,
    retry,
    emptyTitle,
    emptyDesc,
    copy,
    open,
    scrollTop,
  }
}
