// #t204c1 目录面板纯模块:类型/布局/文案 helpers(无 DOM、无 WebGL、无 Vue)。
// 职责:ReaderTocBridge/ReaderTocView 类型、GPU 面板纯布局(computeTocLayout)、
// 固定文案常量与拼串(标题/计数/提示/按钮)。过滤/倒序/分页/章节号映射纯逻辑在
// src/core/reader/toc-page.ts(可单测),本模块复用其导出,不重复实现。
// 约束:不触 DOM;壳层(reader-shell.ts)独占状态与交互;无 tocBridge 时壳层不使用本模块任何状态。

import {
  TOC_PAGE_SIZE,
  tocDisplayIndex,
  tocIsNavigable,
  type TocRow,
} from '../../core/reader/toc-page'
import type { SemanticRect } from './ui-semantic'

export type { TocChapterSource, TocRow } from '../../core/reader/toc-page'
export { TOC_PAGE_SIZE }

/** 目录来源条目(reader-toc 视角;与 toc-page.TocChapterSource 同型,便于宿主直接引用)。 */
export type ReaderTocChapter = import('../../core/reader/toc-page').TocChapterSource

/**
 * 目录桥:注入即启用 GPU 目录面板(shell-toc 开面板;无桥保持 onToc 旧行为)。
 * - chapters:静态数组或函数(打开面板时调用,重读最新目录);
 * - nativeHost:原生输入叠层宿主(position:relative);缺省时面板仍可按钮/行点击,
 *   两个文本输入禁用且语义 disabled:true(不抛错);
 * - reversedStorageKey:倒序状态持久化键(缺省 TOC_REVERSED_KEY_DEFAULT)。
 */
export interface ReaderTocBridge {
  chapters: readonly ReaderTocChapter[] | (() => readonly ReaderTocChapter[])
  nativeHost?: HTMLElement
  reversedStorageKey?: string
}

/** 目录列表视图行(statePublic().toc.rows;当前窗口行,selected=当前章)。 */
export interface ReaderTocViewRow {
  chapterIndex: number
  title: string
  isVolume: boolean
  selected: boolean
}

/** statePublic().toc 视图(未注入 tocBridge = null;有桥恒对象,open 反映面板开合)。 */
export interface ReaderTocView {
  /** 面板打开(模态)。 */
  open: boolean
  /** 过滤后可导航章数(卷不计;头部「共 N 章」同源)。 */
  total: number
  /** chapters 原始条目数。 */
  chapterCount: number
  /** 过滤后总条目数(含卷)。 */
  filteredCount: number
  /** 当前章自然下标(无 = null)。 */
  currentIndex: number | null
  /** 倒序态(持久化于 localStorage)。 */
  reversed: boolean
  /** 搜索框当前值。 */
  query: string
  /** 章节号输入框当前值。 */
  jumpValue: string
  /** 提示/错误文案(跳转失败/当前章不可用/打开失败;空态文案由壳层派生不进此字段)。 */
  jumpNotice: string | null
  /** 当前页码(1 起)。 */
  page: number
  /** 已加载页数(加载更多递增)。 */
  loadedPages: number
  /** 打开章节在飞(章自然下标;防重入)。 */
  loadingChapter: number | null
  /** 当前列表窗口行(第 page 页起 loadedPages 页;含卷行)。 */
  rows: ReaderTocViewRow[]
}

/* ---------- 固定文案(卡 §3.3;toc-notice/按钮/标题同源) ---------- */

export const TOC_PANEL_TITLE = '目录'
export const TOC_CLOSE_LABEL = '关闭'
/** 正序态按钮名(点击切倒序);倒序态按钮名(点击切正序)。 */
export const TOC_REVERSE_LABEL = '倒序'
export const TOC_REVERSED_LABEL = '正序'
export const TOC_CURRENT_LABEL = '当前章'
export const TOC_JUMP_LABEL = '跳转'
/** 搜索输入可访问名(NativeInputLayer aria-label;无 nativeHost 时语义节点同名 + disabled)。 */
export const TOC_QUERY_LABEL = '搜索章节'
export const TOC_JUMP_INPUT_LABEL = '章节号'
/** 空态:过滤无结果。 */
export const TOC_EMPTY_FILTER = '没有匹配章节'
/** 空态:无章节/可导航章为 0。 */
export const TOC_EMPTY_BOOK = '目录还没有加载完成'
/** 当前章不可用:无当前章。 */
export const TOC_CURRENT_NONE = '还没有打开章节'
/** 当前章不可用:当前章不在过滤结果。 */
export const TOC_CURRENT_FILTERED = '当前章不在搜索结果中'
/** 打开章节失败(面板保持打开)。 */
export const TOC_OPEN_FAILED = '打开章节失败'
/** 倒序状态 localStorage 缺省键。 */
export const TOC_REVERSED_KEY_DEFAULT = 'mo-reader-toc-reversed'
/** 原生输入字段 id(与语义节点 id 不同;语义节点 id 见壳层 toc-* 常量)。 */
export const TOC_QUERY_FIELD_ID = 'toc-query-field'
export const TOC_JUMP_FIELD_ID = 'toc-jump-field'

/** 头部计数文案:共 {total} 章(total = 过滤后可导航章数)。 */
export function tocCountText(total: number): string {
  return `共 ${total} 章`
}

/** 加载更多按钮文案:加载更多（loadedEnd/total）。 */
export function tocMoreText(loadedEnd: number, total: number): string {
  return `加载更多（${loadedEnd}/${total}）`
}

/* ---------- GPU 面板纯布局 ---------- */

/** 面板最大宽(1280×800 约 560;≤ vw-16;320 宽时 = 304)。 */
export const TOC_PANEL_MAX_W = 560
/** 面板距视口四边最小边距(宽/高都 ≤ 视口 - 16)。 */
export const TOC_MARGIN = 16
/** 标题行高(标题 + 计数 + 关闭按钮)。 */
export const TOC_HEADER_H = 44
/** 操作按钮行高(倒序/当前章)。 */
export const TOC_BTN_ROW_H = 44
/** 输入行高(搜索/章节号;原生 input 叠层几何同源;≥44 触控基准)。 */
export const TOC_INPUT_H = 44
/** 目录行高(≥44 触控基准)。 */
export const TOC_ROW_H = 44
/** 提示行高(toc-notice)。 */
export const TOC_NOTICE_H = 24
/** 加载更多按钮行高。 */
export const TOC_MORE_H = 44
/** 面板左右内边距。 */
export const TOC_PAD_X = 14
/** 面板上下内边距。 */
export const TOC_PAD_Y = 12
/** 区块间距。 */
export const TOC_GAP = 8
/** 关闭按钮宽(≥44)。 */
export const TOC_CLOSE_W = 44
/** 倒序/正序按钮宽(2 字)。 */
export const TOC_REV_W = 64
/** 当前章按钮宽(3 字)。 */
export const TOC_CUR_W = 76
/** 跳转按钮宽(2 字)。 */
export const TOC_JUMP_BTN_W = 64
/** 章节号输入框宽。 */
export const TOC_JUMP_INPUT_W = 72

/** 可见目录行布局(rowPos = 窗口内行位置;rect 已裁到列表视口)。 */
export interface TocRowLayout {
  rowPos: number
  chapterIndex: number
  title: string
  isVolume: boolean
  navigable: boolean
  selected: boolean
  rect: SemanticRect
}

/** 面板布局(绘制/命中/语义/原生字段规格同源);视口非法时 null。 */
export interface TocLayout {
  panel: SemanticRect
  /** 标题区(标题 + 计数;heading 语义节点 bounds)。 */
  heading: SemanticRect
  close: SemanticRect
  reverse: SemanticRect
  current: SemanticRect
  /** 搜索输入(GPU 底;原生 input 叠层与其几何一致)。 */
  queryInput: SemanticRect
  /** 章节号输入(GPU 底;原生 input 叠层与其几何一致)。 */
  jumpInput: SemanticRect
  jumpButton: SemanticRect
  /** 提示行(notice 非空时)。 */
  notice: SemanticRect | null
  /** 目录滚动区(裁剪视口)。 */
  list: SemanticRect
  /** 可见行(仅窗口内且与视口相交;滚出的行不产布局/语义/命中)。 */
  rows: TocRowLayout[]
  /** 加载更多按钮(hasMore 时;面板底部)。 */
  more: SemanticRect | null
  /** 空态消息区(窗口无行时;列表中央)。 */
  message: SemanticRect | null
  /** 钳制后的列表滚动偏移。 */
  scrollTop: number
  /** 窗口内容总高(行数 × TOC_ROW_H)。 */
  contentH: number
}

/**
 * 面板布局纯函数:宽 min(560, max(240, w-16))、高按内容(min(maxPanelH, 固定区+列表区)),
 * 视口居中;结构 = 标题行(标题+计数+关闭)/操作行(倒序+当前章)/输入行(搜索+章节号+跳转)/
 * (提示行)/目录滚动区(仅可见行,rect 裁到视口)/(加载更多按钮)。
 * selectedIndex 为当前章自然下标(用于 selected 态;null = 无)。
 */
export function computeTocLayout(
  w: number,
  h: number,
  opts: {
    windowRows: readonly TocRow[]
    hasMore: boolean
    notice: string | null
    selectedIndex: number | null
    scrollTop: number
  },
): TocLayout | null {
  if (w <= 0 || h <= 0) return null
  const panelW = Math.min(TOC_PANEL_MAX_W, Math.max(240, w - TOC_MARGIN * 2))
  const inner = panelW - TOC_PAD_X * 2
  const noticeBlock = opts.notice !== null && opts.notice.length > 0
  const moreBlock = opts.hasMore
  // 固定区最小高:上下边距 + 标题 + 操作行 + 输入行 + (提示) + (加载更多)。
  const minFixed =
    TOC_PAD_Y * 2 +
    TOC_HEADER_H + TOC_GAP + TOC_BTN_ROW_H + TOC_GAP + TOC_INPUT_H + TOC_GAP +
    (noticeBlock ? TOC_GAP + TOC_NOTICE_H : 0) +
    (moreBlock ? TOC_GAP + TOC_MORE_H : 0)
  const maxPanelH = Math.max(minFixed, h - TOC_MARGIN * 2)
  // 列表内容高与可用高。
  const contentH = opts.windowRows.length * TOC_ROW_H
  const fixedH = minFixed
  const listAvail = Math.max(TOC_ROW_H, maxPanelH - fixedH - TOC_GAP)
  const listH = contentH === 0 ? TOC_ROW_H * 2 : Math.min(contentH, listAvail)
  const panelH = Math.min(maxPanelH, fixedH + TOC_GAP + listH)
  const panelX = Math.round((w - panelW) / 2)
  const panelY = Math.round((h - panelH) / 2)
  const panel: SemanticRect = { x: panelX, y: panelY, width: panelW, height: panelH }
  const padX = panelX + TOC_PAD_X
  // 标题行:标题 + 计数(左),关闭按钮(右,≥44×44)。
  const headerY = panelY + TOC_PAD_Y
  const heading: SemanticRect = {
    x: padX,
    y: headerY,
    width: panelW - TOC_PAD_X * 2 - TOC_CLOSE_W - TOC_GAP,
    height: TOC_HEADER_H,
  }
  const close: SemanticRect = {
    x: panelX + panelW - TOC_PAD_X - TOC_CLOSE_W,
    y: headerY + (TOC_HEADER_H - TOC_CLOSE_W) / 2,
    width: TOC_CLOSE_W,
    height: TOC_CLOSE_W,
  }
  // 操作行:倒序 + 当前章(左对齐;320 宽时 64+8+76=148 < inner 276,不溢出)。
  const btnY = headerY + TOC_HEADER_H + TOC_GAP
  const reverse: SemanticRect = { x: padX, y: btnY, width: TOC_REV_W, height: TOC_BTN_ROW_H }
  const current: SemanticRect = { x: padX + TOC_REV_W + TOC_GAP, y: btnY, width: TOC_CUR_W, height: TOC_BTN_ROW_H }
  // 输入行:搜索输入(吃剩余宽,最窄 96)+ 章节号输入(定宽)+ 跳转按钮(定宽)。
  const inputY = btnY + TOC_BTN_ROW_H + TOC_GAP
  const jumpBtnW = Math.min(TOC_JUMP_BTN_W, inner)
  const jumpInputW = Math.min(TOC_JUMP_INPUT_W, Math.max(48, inner - jumpBtnW - TOC_GAP * 2))
  const queryW = Math.max(96, inner - jumpInputW - jumpBtnW - TOC_GAP * 2)
  const queryInput: SemanticRect = { x: padX, y: inputY, width: queryW, height: TOC_INPUT_H }
  const jumpInput: SemanticRect = { x: padX + queryW + TOC_GAP, y: inputY, width: jumpInputW, height: TOC_INPUT_H }
  const jumpButton: SemanticRect = {
    x: padX + queryW + TOC_GAP + jumpInputW + TOC_GAP,
    y: inputY,
    width: jumpBtnW,
    height: TOC_INPUT_H,
  }
  let curY = inputY + TOC_INPUT_H
  let notice: SemanticRect | null = null
  if (noticeBlock) {
    const noticeY = curY + TOC_GAP
    notice = { x: padX, y: noticeY, width: inner, height: TOC_NOTICE_H }
    curY = noticeY + TOC_NOTICE_H
  }
  // 加载更多按钮(有更多行时贴面板底);列表底 = 按钮顶 - GAP(无按钮时贴面板底减下边距)。
  const more: SemanticRect | null = moreBlock
    ? { x: padX, y: panelY + panelH - TOC_PAD_Y - TOC_MORE_H, width: inner, height: TOC_MORE_H }
    : null
  const listY = curY + TOC_GAP
  const list: SemanticRect = {
    x: padX,
    y: listY,
    width: inner,
    height: Math.max(1, (more ? more.y - TOC_GAP : panelY + panelH - TOC_PAD_Y) - listY),
  }
  // 滚动钳制(与搜索面板同口径)。
  const scrollTopMax = Math.max(0, contentH - list.height)
  const scrollTop = contentH === 0 ? 0 : Math.min(Math.max(0, opts.scrollTop), scrollTopMax)
  // 仅可见行参与绘制/命中/语义;rect 裁到列表视口(滚出的行不残留)。
  const rows: TocRowLayout[] = []
  let message: SemanticRect | null = null
  if (opts.windowRows.length === 0) {
    message = {
      x: list.x,
      y: list.y + Math.max(0, (list.height - TOC_ROW_H) / 2),
      width: list.width,
      height: TOC_ROW_H,
    }
  } else {
    for (let i = 0; i < opts.windowRows.length; i++) {
      const rec = opts.windowRows[i]
      const rect: SemanticRect = {
        x: list.x,
        y: list.y + i * TOC_ROW_H - scrollTop,
        width: list.width,
        height: TOC_ROW_H,
      }
      const top = Math.max(rect.y, list.y)
      const bottom = Math.min(rect.y + rect.height, list.y + list.height)
      if (bottom - top < 8) continue
      rows.push({
        rowPos: i,
        chapterIndex: rec.chapterIndex,
        title: rec.title,
        isVolume: rec.isVolume,
        navigable: tocIsNavigable(rec),
        selected: opts.selectedIndex !== null && rec.chapterIndex === opts.selectedIndex && tocIsNavigable(rec),
        rect: { x: rect.x, y: top, width: rect.width, height: bottom - top },
      })
    }
  }
  return { panel, heading, close, reverse, current, queryInput, jumpInput, jumpButton, notice, list, rows, more, message, scrollTop, contentH }
}

/** 倒序态读取(localStorage try/catch;无值/异常 = 正序)。 */
export function tocReadReversed(storageKey: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(storageKey) === '1'
  } catch {
    return false
  }
}

/** 倒序态写入(localStorage try/catch;异常吞掉不阻塞切换)。 */
export function tocWriteReversed(storageKey: string, reversed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, reversed ? '1' : '0')
  } catch {
    /* 隐私模式/配额异常:切换照常生效,只是不落盘 */
  }
}

/** 焦点循环序里的输入框哨兵 id(非按钮;置为该值时聚焦对应原生字段)。 */
export const TOC_QUERY_FOCUS = 'toc-query'
export const TOC_JUMP_FOCUS = 'toc-jump-input'

/** 倒序映射:自然可导航下标 → 显示序可导航位(壳层跳转用;复用 toc-page 实现)。 */
export { tocDisplayIndex }