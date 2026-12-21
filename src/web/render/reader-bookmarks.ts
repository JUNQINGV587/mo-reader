/**
 * #t202e 阅读器书签:桥接口、记录规范化、排序、current 判定与 GPU 面板纯布局。
 *
 * 与 reader-shell.ts 的关系:壳层持有状态与异步调用(桥 RPC),本模块只提供
 * 无副作用的纯函数/类型/布局(绘制命中、语义节点、statePublic 视图同源)。
 * 无 bookmarksBridge 注入时壳层不使用本模块任何状态(旧行为逐字不变)。
 */

import type { SemanticRect } from './ui-semantic'

/** #t202e 书签桥:call RPC(listBookmarks/saveBookmark/deleteBookmark)+ 书籍上下文。 */
export interface ReaderBookmarksBridge {
  call: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
  bookId: string
  chapterUrl?: string
  page?: number
}

/** #t202e 书签状态视图(statePublic().bookmarks);无 bookmarksBridge 时整个 bookmarks 为 null。 */
export interface ReaderBookmarksView {
  /** 列表加载状态。 */
  status: 'loading' | 'ready' | 'error'
  /** 加载失败文案(status='error' 时非 null)。 */
  error: string | null
  /** 当前书签条数。 */
  count: number
  /** 当前阅读位置是否已有书签。 */
  current: boolean
  /** 书签面板是否打开。 */
  panelOpen: boolean
  /** 切换/删除/跳转在飞。 */
  busy: boolean
  /** 最近一次操作提示(已加书签/已取消书签/失败提示等);无提示为 null。 */
  notice: string | null
  /** more 面板 bookmark 条目当前标签(取消书签/加书签)。 */
  label: string
}

/**
 * 书签锚点(与 reader-scene ParagraphAnchor 同形;charOffset 为段内字符偏移)。
 * #t202e-fix B2:索引签名透传 anchor 内未知字段(如 extraNested);
 * 受控字段 chapterIndex/paragraphIndex/charOffset 仍为规范化数值类型。
 */
export interface BookmarkAnchor {
  chapterIndex: number
  paragraphIndex: number
  charOffset: number
  /** #t202e-fix B2:未知字段透传(server 扩展字段规范化时不丢)。 */
  [key: string]: unknown
}

/**
 * 规范化后的书签记录(server 契约:id/chapterIndex/chapterTitle/page/type/anchor/createdAt)。
 * #t202e-fix B2:索引签名透传顶层未知字段(如 serverExtra/tags/createdAt 等扩展);
 * 受控字段仍按既有规则规范化,类型不依赖 any 逃逸。
 */
export interface BookmarkRecord {
  id: string
  chapterIndex: number
  chapterTitle: string
  chapterUrl: string
  page: number
  /** 记录类型;current 判定只认 'bookmark'。 */
  type: string
  /** 无锚点的旧书签(按页码)为 null。 */
  anchor: BookmarkAnchor | null
  createdAt: string
  /** #t202e-fix B2:未知字段透传(server 扩展字段规范化时不丢)。 */
  [key: string]: unknown
}

// ---------- 规范化 ----------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 有限非负整数 → trunc;否则回落 fallback(卡片:chapterIndex/page/charOffset 非负整数默认 0)。 */
function nonNegInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : fallback
}

/**
 * 单条记录规范化:非对象或 id 非非空字符串 → null(丢弃不抛错);
 * 其余字段给默认值;anchor 为对象且 paragraphIndex 为有限整数才规范化,否则 null。
 * #t202e-fix B2:先 spread 透传全部未知字段(顶层 `...input`、合法 anchor 内 `...a`),
 * 再覆写受控字段 id/chapterIndex/chapterTitle/chapterUrl/page/type/anchor/createdAt
 * 及 anchor 的 chapterIndex/paragraphIndex/charOffset;非法/缺失 anchor 仍规范为 null。
 */
export function normalizeBookmarkRecord(input: unknown): BookmarkRecord | null {
  if (!isPlainObject(input)) return null
  const id = typeof input.id === 'string' ? input.id : ''
  if (id.length === 0) return null
  let anchor: BookmarkAnchor | null = null
  const a = input.anchor
  if (
    isPlainObject(a) &&
    typeof a.paragraphIndex === 'number' &&
    Number.isInteger(a.paragraphIndex) &&
    Number.isFinite(a.paragraphIndex)
  ) {
    anchor = {
      ...a,
      chapterIndex: nonNegInt(a.chapterIndex, 0),
      paragraphIndex: Math.trunc(a.paragraphIndex),
      charOffset: nonNegInt(a.charOffset, 0),
    }
  }
  return {
    ...input,
    id,
    chapterIndex: nonNegInt(input.chapterIndex, 0),
    chapterTitle: typeof input.chapterTitle === 'string' ? input.chapterTitle : '',
    chapterUrl: typeof input.chapterUrl === 'string' ? input.chapterUrl : '',
    page: nonNegInt(input.page, 0),
    type: typeof input.type === 'string' && input.type.length > 0 ? input.type : 'bookmark',
    anchor,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : '',
  }
}

/** 排序键:chapterIndex、anchor.paragraphIndex(无锚点记 -1)、page(与 server 一致)。 */
function bookmarkSortKey(r: BookmarkRecord): [number, number, number] {
  return [r.chapterIndex, r.anchor ? r.anchor.paragraphIndex : -1, r.page]
}

/** 排序副本(不改动入参数组);同键按 id 稳定 tiebreak。 */
export function sortBookmarkRecords(records: readonly BookmarkRecord[]): BookmarkRecord[] {
  return [...records].sort((a, b) => {
    const ka = bookmarkSortKey(a)
    const kb = bookmarkSortKey(b)
    for (let i = 0; i < 3; i++) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i]
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
}

/**
 * listBookmarks 响应解析:{bookmarks:[...]} 或裸数组;逐项规范化(非法丢弃),
 * 全部非法也返回空数组(不抛错)。null 仅当响应形状完全不符。
 */
export function parseBookmarksResponse(res: unknown): BookmarkRecord[] | null {
  let list: unknown[] | null = null
  if (isPlainObject(res) && Array.isArray(res.bookmarks)) list = res.bookmarks as unknown[]
  else if (Array.isArray(res)) list = res as unknown[]
  if (!list) return null
  const out: BookmarkRecord[] = []
  for (const item of list) {
    const rec = normalizeBookmarkRecord(item)
    if (rec) out.push(rec)
  }
  return sortBookmarkRecords(out)
}

/** saveBookmark 响应解析:{bookmark:{...}} 或裸记录;非法/空 → null(调用方不得假装成功)。 */
export function bookmarkFromSaveResponse(res: unknown): BookmarkRecord | null {
  if (isPlainObject(res) && 'bookmark' in res) return normalizeBookmarkRecord(res.bookmark)
  return normalizeBookmarkRecord(res)
}

/**
 * current 判定:记录 type 非 bookmark 不匹配;chapterIndex 相同;
 * 有 anchor 比 anchor.paragraphIndex;无 anchor 比 page === bridgePage(bridge.page ?? 0)。
 */
export function bookmarkMatchesCurrent(
  rec: BookmarkRecord,
  currentChapter: number,
  currentParagraph: number,
  bridgePage: number,
): boolean {
  if (rec.type !== 'bookmark') return false
  if (rec.chapterIndex !== currentChapter) return false
  if (rec.anchor) return rec.anchor.paragraphIndex === currentParagraph
  return rec.page === bridgePage
}

/** 行标签:chapterTitle || 第 N 章(1 起),有锚点 · 第 P 段,无锚点 · 第 N 页(1 起)。 */
export function bookmarkRowLabel(rec: BookmarkRecord): string {
  const chapter = rec.chapterTitle.length > 0 ? rec.chapterTitle : `第 ${rec.chapterIndex + 1} 章`
  const tail = rec.anchor ? `第 ${rec.anchor.paragraphIndex + 1} 段` : `第 ${rec.page + 1} 页`
  return `${chapter} · ${tail}`
}

// ---------- GPU 面板纯布局 ----------

/** 面板最大宽(320 级窄视口再减 24 边距)。 */
export const BM_PANEL_MAX_W = 560
/** 面板距视口上下边距(高 = H - 64)。 */
export const BM_MARGIN_Y = 64
/** 行高(跳转/删除按钮 44 高,行内垂直居中)。 */
export const BM_ROW_H = 52
/** 按钮最小高(卡片:跳转/关闭/重试 ≥ 44)。 */
export const BM_BTN_H = 44
/** 头部高(标题 + 计数 + 关闭按钮)。 */
export const BM_HEADER_H = 52
/** 面板左右内边距。 */
export const BM_PAD_X = 14
/** 面板上下内边距。 */
export const BM_PAD_Y = 12
/** 删除按钮宽。 */
export const BM_DEL_W = 76
/** 跳转/删除按钮间距。 */
export const BM_GAP = 8
/** notice 行高。 */
export const BM_NOTICE_H = 28
/** 单行消息(空/加载/错误文案)高。 */
export const BM_MSG_H = 40
/** 错误块文案与重试按钮间距。 */
export const BM_ERR_GAP = 8
/** 重试按钮宽。 */
export const BM_RETRY_W = 120

/** 可见行布局(index 为全列表下标;按钮矩形已裁到列表视口)。 */
export interface BookmarksRowLayout {
  index: number
  jump: SemanticRect
  del: SemanticRect
}

/** 面板布局(绘制/命中/语义同源);视口非法或面板开不出时 null。 */
export interface BookmarksLayout {
  panel: SemanticRect
  close: SemanticRect
  /** 列表视口(裁剪区;空/加载/错误消息也画在这里)。 */
  list: SemanticRect
  notice: SemanticRect | null
  error: SemanticRect | null
  retry: SemanticRect | null
  message: SemanticRect | null
  rows: BookmarksRowLayout[]
  /** 钳制后的列表滚动偏移。 */
  scrollTop: number
  /** 列表内容总高(rows × 行高)。 */
  contentH: number
}

/**
 * 面板布局纯函数:宽 min(560, W-24)、高 min(内容高, H-64),视口居中;
 * 头部(标题/计数/关闭)+ notice 行 + 列表视口(仅可见行)+ 空/加载/错误消息块。
 * error 状态用错误块(文案+重试)替代列表(缓存记录仍在 state 中,重试成功恢复)。
 */
export function computeBookmarksLayout(
  w: number,
  h: number,
  records: readonly BookmarkRecord[],
  opts: { status: 'loading' | 'ready' | 'error'; notice: string | null; scrollTop: number },
): BookmarksLayout | null {
  if (w <= 0 || h <= 0) return null
  const panelW = Math.min(BM_PANEL_MAX_W, Math.max(240, w - 24))
  const maxPanelH = Math.max(BM_HEADER_H + BM_PAD_Y * 2 + BM_MSG_H, h - BM_MARGIN_Y)
  const noticeBlock = opts.notice !== null
  const noticeH = noticeBlock ? BM_NOTICE_H + 10 : 0
  const count = records.length
  const errorBlock = opts.status === 'error'
  const contentH = count * BM_ROW_H
  // 消息块高:错误 = 文案 + 间距 + 重试按钮;空/加载 = 单行文案。
  const msgBlockH = errorBlock ? BM_MSG_H + BM_ERR_GAP + BM_BTN_H : BM_MSG_H
  let bodyH: number
  if (count === 0 || errorBlock) {
    bodyH = msgBlockH
  } else {
    const avail = maxPanelH - BM_PAD_Y * 2 - BM_HEADER_H - noticeH
    bodyH = Math.max(BM_ROW_H, Math.min(contentH, avail))
  }
  const panelH = Math.min(maxPanelH, BM_PAD_Y * 2 + BM_HEADER_H + noticeH + bodyH)
  const panelX = Math.round((w - panelW) / 2)
  const panelY = Math.round((h - panelH) / 2)
  const panel: SemanticRect = { x: panelX, y: panelY, width: panelW, height: panelH }
  const headerY = panelY + BM_PAD_Y
  const close: SemanticRect = {
    x: panelX + panelW - BM_PAD_X - BM_BTN_H,
    y: headerY + (BM_HEADER_H - BM_BTN_H) / 2,
    width: BM_BTN_H,
    height: BM_BTN_H,
  }
  const notice: SemanticRect | null = noticeBlock
    ? { x: panelX + BM_PAD_X, y: headerY + BM_HEADER_H + 2, width: panelW - BM_PAD_X * 2, height: BM_NOTICE_H }
    : null
  const listY = headerY + BM_HEADER_H + noticeH
  const list: SemanticRect = {
    x: panelX + BM_PAD_X,
    y: listY,
    width: panelW - BM_PAD_X * 2,
    height: Math.max(1, panelH - BM_PAD_Y * 2 - BM_HEADER_H - noticeH),
  }
  let error: SemanticRect | null = null
  let retry: SemanticRect | null = null
  let message: SemanticRect | null = null
  if (errorBlock) {
    error = { x: list.x, y: list.y + 4, width: list.width, height: BM_MSG_H }
    retry = { x: list.x, y: error.y + BM_MSG_H + BM_ERR_GAP, width: BM_RETRY_W, height: BM_BTN_H }
  } else if (count === 0) {
    message = { x: list.x, y: list.y + (list.height - BM_MSG_H) / 2, width: list.width, height: BM_MSG_H }
  }
  // 滚动钳制(仅列表态有意义)。
  const scrollTopMax = Math.max(0, contentH - list.height)
  const scrollTop = count === 0 || errorBlock ? 0 : Math.min(Math.max(0, opts.scrollTop), scrollTopMax)
  // 仅可见行(与列表视口相交)参与绘制/命中/语义;按钮矩形裁到视口。
  const rows: BookmarksRowLayout[] = []
  if (count > 0 && !errorBlock) {
    const first = Math.max(0, Math.floor(scrollTop / BM_ROW_H))
    const last = Math.min(count - 1, Math.ceil((scrollTop + list.height) / BM_ROW_H) - 1)
    const delW = BM_DEL_W
    const jumpW = Math.max(80, list.width - delW - BM_GAP)
    for (let i = first; i <= last; i++) {
      const rowY = list.y + i * BM_ROW_H - scrollTop
      const top = Math.max(rowY, list.y)
      const bottom = Math.min(rowY + BM_ROW_H, list.y + list.height)
      if (bottom - top < 8) continue
      const btnY = Math.max(rowY + (BM_ROW_H - BM_BTN_H) / 2, list.y)
      const btnH = Math.min(BM_BTN_H, bottom - btnY)
      if (btnH < 8) continue
      rows.push({
        index: i,
        jump: { x: list.x, y: btnY, width: jumpW, height: btnH },
        del: { x: list.x + jumpW + BM_GAP, y: btnY, width: delW, height: btnH },
      })
    }
  }
  return { panel, close, list, notice, error, retry, message, rows, scrollTop, contentH }
}
