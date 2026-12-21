/**
 * #t202f 笔记面板:纯类型、行标签、排序与 GPU 面板纯布局。
 *
 * 与 reader-shell.ts 的关系:壳层持有状态与异步调用(桥 RPC deleteNote),本模块只提供
 * 无副作用的纯函数/类型/布局(绘制命中、语义节点、statePublic 视图同源)。
 * 无 notesBridge 注入时壳层不使用本模块任何状态(旧行为逐字不变)。
 * 布局几何与书签面板(reader-bookmarks.ts computeBookmarksLayout)同构,常量独立(NP_*)。
 */

import type { SemanticRect } from './ui-semantic'

/**
 * #t202f 面板记录(与 reader-shell.ts NotesRecord 结构兼容的只读子集):
 * 排序/标签/布局只消费 id/type/chapterIndex/page/quote/content/anchor。
 */
export interface NotesPanelRecord {
  id?: string
  type?: string
  chapterIndex?: number
  page?: number
  quote?: string
  content?: string
  anchor?: {
    chapterIndex?: number
    paragraphIndex?: number
    start?: number
    end?: number
    ranges?: Array<{ paragraphIndex: number; start: number; end: number }>
  } | null
}

// ---------- 区间/章号规范化(与 reader-shell.ts 笔记口径一致) ----------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 区间规范化:paragraphIndex 非负整数、start/end 有限且 end>start;非法返回 null。 */
function normalizeRange(g: unknown): { paragraphIndex: number; start: number; end: number } | null {
  if (!isPlainObject(g)) return null
  const pi = typeof g.paragraphIndex === 'number' ? g.paragraphIndex : Number.NaN
  const st = typeof g.start === 'number' ? g.start : Number.NaN
  const en = typeof g.end === 'number' ? g.end : Number.NaN
  if (!Number.isInteger(pi) || pi < 0) return null
  if (!Number.isFinite(st) || !Number.isFinite(en) || en <= st) return null
  return { paragraphIndex: pi, start: st, end: en }
}

/** ranges:优先 anchor.ranges;缺失/空时回退顶层 anchor;无效项跳过。 */
export function noteRangesOf(r: NotesPanelRecord): Array<{ paragraphIndex: number; start: number; end: number }> {
  const out: Array<{ paragraphIndex: number; start: number; end: number }> = []
  const src = r.anchor && Array.isArray(r.anchor.ranges) ? r.anchor.ranges : []
  for (const g of src) {
    const item = normalizeRange(g)
    if (item) out.push(item)
  }
  if (out.length === 0 && r.anchor) {
    const item = normalizeRange(r.anchor)
    if (item) out.push(item)
  }
  return out
}

/** 章号:chapterIndex 为有限整数则用,否则 anchor.chapterIndex,再否则 0。 */
export function noteChapterOf(r: NotesPanelRecord): number {
  if (typeof r.chapterIndex === 'number' && Number.isInteger(r.chapterIndex)) return r.chapterIndex
  const a = r.anchor ? r.anchor.chapterIndex : undefined
  if (typeof a === 'number' && Number.isInteger(a)) return a
  return 0
}

/** 合法记录:type ∈ {underline,note} 且至少一条有效 range(非法项整体丢弃)。 */
export function validNotesPanelRecords(records: readonly NotesPanelRecord[]): NotesPanelRecord[] {
  return records.filter((r) => (r.type === 'underline' || r.type === 'note') && noteRangesOf(r).length > 0)
}

// ---------- 排序(卡片契约:章号↑→首段 paragraphIndex↑→首段 start↑→page↑→id 字典序) ----------

/** 排序副本(不改动入参数组);先按合法口径过滤,同键按 id 稳定 tiebreak。 */
export function sortNotesPanelRecords(records: readonly NotesPanelRecord[]): NotesPanelRecord[] {
  const valid = validNotesPanelRecords(records)
  return valid.sort((a, b) => {
    const ra = noteRangesOf(a)
    const rb = noteRangesOf(b)
    const ka: [number, number, number] = [noteChapterOf(a), ra[0].paragraphIndex, ra[0].start]
    const kb: [number, number, number] = [noteChapterOf(b), rb[0].paragraphIndex, rb[0].start]
    for (let i = 0; i < 3; i++) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i]
    }
    const pa = typeof a.page === 'number' && Number.isFinite(a.page) ? a.page : 0
    const pb = typeof b.page === 'number' && Number.isFinite(b.page) ? b.page : 0
    if (pa !== pb) return pa - pb
    const ia = typeof a.id === 'string' ? a.id : ''
    const ib = typeof b.id === 'string' ? b.id : ''
    return ia < ib ? -1 : ia > ib ? 1 : 0
  })
}

// ---------- 行标签 ----------

/** 行标签最长显示字符数(超出截断加省略号)。 */
export const NP_LABEL_MAX = 40

function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * 行主按钮标签:`划线：<quote>` / `笔记：<quote·content>`;
 * quote 缺失回退 content;双有可 `quote · content`;空白压缩、过长截断加 …;两者皆空为（空）。
 */
export function noteRowLabel(rec: NotesPanelRecord): string {
  const kind = rec.type === 'note' ? '笔记' : '划线'
  const quote = collapseWhitespace(typeof rec.quote === 'string' ? rec.quote : '')
  const content = collapseWhitespace(typeof rec.content === 'string' ? rec.content : '')
  let body = quote
  if (quote.length === 0) body = content
  else if (content.length > 0 && content !== quote) body = `${quote} · ${content}`
  if (body.length === 0) body = '（空）'
  if (body.length > NP_LABEL_MAX) body = `${body.slice(0, NP_LABEL_MAX)}…`
  return `${kind}：${body}`
}

// ---------- GPU 面板纯布局(与书签面板同构) ----------

/** 面板最大宽(320 级窄视口再减 24 边距)。 */
export const NP_PANEL_MAX_W = 560
/** 面板距视口上下边距(高 = H - 64)。 */
export const NP_MARGIN_Y = 64
/** 行高(跳转/删除按钮 44 高,行内垂直居中)。 */
export const NP_ROW_H = 52
/** 按钮最小高(卡片:跳转/关闭/重试 ≥ 44)。 */
export const NP_BTN_H = 44
/** 头部高(标题 + 计数 + 关闭按钮)。 */
export const NP_HEADER_H = 52
/** 面板左右内边距。 */
export const NP_PAD_X = 14
/** 面板上下内边距。 */
export const NP_PAD_Y = 12
/** 删除按钮宽。 */
export const NP_DEL_W = 76
/** 编辑按钮宽(#t202g:仅 note 行且有效 id 时出现)。 */
export const NP_EDIT_W = 56
/** 跳转/删除按钮间距。 */
export const NP_GAP = 8
/** notice 行高。 */
export const NP_NOTICE_H = 28
/** 单行消息(空/加载/错误文案)高。 */
export const NP_MSG_H = 40
/** 错误块文案与重试按钮间距。 */
export const NP_ERR_GAP = 8
/** 重试按钮宽。 */
export const NP_RETRY_W = 120

/** 可见行布局(index 为全列表下标;按钮矩形已裁到列表视口)。 */
export interface NotesPanelRowLayout {
  index: number
  jump: SemanticRect
  del: SemanticRect
  /** 编辑按钮(#t202g):仅 type='note' 且 id 非空的行;其余行为 null(几何与旧版逐项一致)。 */
  edit: SemanticRect | null
}

/** 面板布局(绘制/命中/语义同源);视口非法或面板开不出时 null。 */
export interface NotesPanelLayout {
  panel: SemanticRect
  close: SemanticRect
  /** 列表视口(裁剪区;空/加载/错误消息也画在这里)。 */
  list: SemanticRect
  notice: SemanticRect | null
  error: SemanticRect | null
  retry: SemanticRect | null
  message: SemanticRect | null
  rows: NotesPanelRowLayout[]
  /** 钳制后的列表滚动偏移。 */
  scrollTop: number
  /** 列表内容总高(rows × 行高)。 */
  contentH: number
}

/**
 * 面板布局纯函数:宽 min(560, W-24)、高 min(内容高, H-64),视口居中;
 * 头部(标题/计数/关闭)+ notice 行 + 列表视口(仅可见行)+ 空/加载/错误消息块。
 * error 状态用错误块(文案+重试)替代列表;records 须已按排序口径排好(index 与壳层记录数组一致)。
 */
export function computeNotesPanelLayout(
  w: number,
  h: number,
  records: readonly NotesPanelRecord[],
  opts: { status: 'loading' | 'ready' | 'error'; notice: string | null; scrollTop: number },
): NotesPanelLayout | null {
  if (w <= 0 || h <= 0) return null
  const panelW = Math.min(NP_PANEL_MAX_W, Math.max(240, w - 24))
  const maxPanelH = Math.max(NP_HEADER_H + NP_PAD_Y * 2 + NP_MSG_H, h - NP_MARGIN_Y)
  const noticeBlock = opts.notice !== null
  const noticeH = noticeBlock ? NP_NOTICE_H + 10 : 0
  const count = records.length
  const errorBlock = opts.status === 'error'
  const contentH = count * NP_ROW_H
  // 消息块高:错误 = 文案 + 间距 + 重试按钮;空/加载 = 单行文案。
  const msgBlockH = errorBlock ? NP_MSG_H + NP_ERR_GAP + NP_BTN_H : NP_MSG_H
  // A.5:loading 态不显示行(即使旧记录仍在);error 用错误块;ready 且有记录才出行。
  const showList = opts.status !== 'loading' && !errorBlock && count > 0
  let bodyH: number
  if (!showList) {
    bodyH = msgBlockH
  } else {
    const avail = maxPanelH - NP_PAD_Y * 2 - NP_HEADER_H - noticeH
    bodyH = Math.max(NP_ROW_H, Math.min(contentH, avail))
  }
  const panelH = Math.min(maxPanelH, NP_PAD_Y * 2 + NP_HEADER_H + noticeH + bodyH)
  const panelX = Math.round((w - panelW) / 2)
  const panelY = Math.round((h - panelH) / 2)
  const panel: SemanticRect = { x: panelX, y: panelY, width: panelW, height: panelH }
  const headerY = panelY + NP_PAD_Y
  const close: SemanticRect = {
    x: panelX + panelW - NP_PAD_X - NP_BTN_H,
    y: headerY + (NP_HEADER_H - NP_BTN_H) / 2,
    width: NP_BTN_H,
    height: NP_BTN_H,
  }
  const notice: SemanticRect | null = noticeBlock
    ? { x: panelX + NP_PAD_X, y: headerY + NP_HEADER_H + 2, width: panelW - NP_PAD_X * 2, height: NP_NOTICE_H }
    : null
  const listY = headerY + NP_HEADER_H + noticeH
  const list: SemanticRect = {
    x: panelX + NP_PAD_X,
    y: listY,
    width: panelW - NP_PAD_X * 2,
    height: Math.max(1, panelH - NP_PAD_Y * 2 - NP_HEADER_H - noticeH),
  }
  let error: SemanticRect | null = null
  let retry: SemanticRect | null = null
  let message: SemanticRect | null = null
  if (errorBlock) {
    error = { x: list.x, y: list.y + 4, width: list.width, height: NP_MSG_H }
    retry = { x: list.x, y: error.y + NP_MSG_H + NP_ERR_GAP, width: NP_RETRY_W, height: NP_BTN_H }
  } else if (!showList) {
    message = { x: list.x, y: list.y + (list.height - NP_MSG_H) / 2, width: list.width, height: NP_MSG_H }
  }
  // 滚动钳制(仅列表态有意义)。
  const scrollTopMax = Math.max(0, contentH - list.height)
  const scrollTop = showList ? Math.min(Math.max(0, opts.scrollTop), scrollTopMax) : 0
  // 仅可见行(与列表视口相交)参与绘制/命中/语义;按钮矩形裁到视口。
  const rows: NotesPanelRowLayout[] = []
  if (showList) {
    const first = Math.max(0, Math.floor(scrollTop / NP_ROW_H))
    const last = Math.min(count - 1, Math.ceil((scrollTop + list.height) / NP_ROW_H) - 1)
    const delW = NP_DEL_W
    const editW = NP_EDIT_W
    for (let i = first; i <= last; i++) {
      const rowY = list.y + i * NP_ROW_H - scrollTop
      const top = Math.max(rowY, list.y)
      const bottom = Math.min(rowY + NP_ROW_H, list.y + list.height)
      if (bottom - top < 8) continue
      const btnY = Math.max(rowY + (NP_ROW_H - NP_BTN_H) / 2, list.y)
      const btnH = Math.min(NP_BTN_H, bottom - btnY)
      if (btnH < 8) continue
      // #t202g 编辑按钮:仅 note 行且有效 id;其余行 jump/delete 几何与旧版逐项一致。
      const rec = records[i]
      const editable =
        rec !== undefined && rec.type === 'note' && typeof rec.id === 'string' && rec.id.length > 0
      const jumpW = editable
        ? Math.max(80, list.width - delW - editW - NP_GAP * 2)
        : Math.max(80, list.width - delW - NP_GAP)
      const edit = editable ? { x: list.x + jumpW + NP_GAP, y: btnY, width: editW, height: btnH } : null
      const delX = list.x + jumpW + NP_GAP + (edit !== null ? editW + NP_GAP : 0)
      rows.push({
        index: i,
        jump: { x: list.x, y: btnY, width: jumpW, height: btnH },
        del: { x: delX, y: btnY, width: delW, height: btnH },
        edit,
      })
    }
  }
  return { panel, close, list, notice, error, retry, message, rows, scrollTop, contentH }
}
