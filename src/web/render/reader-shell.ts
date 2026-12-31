/**
 * #201a 阅读器壳层(ReaderShell):墨读规格 #194 / 实施票 #201。
 *
 * 把 ReaderScene 包进共享 WebGL2 渲染层,在其上绘制并管理三块壳层 UI:
 * - bars:触屏/窄视口的上下横条(顶条 返回/搜索/更多 + 书名章题,底条 目录/设置 + 全书进度);
 * - rail:电脑宽视口的右侧竖排工具条(返回/目录/搜索/设置/夜间/全屏/更多);
 * - more:「更多」面板(条目来自 morePanelEntries,纯逻辑在 reader-more.ts)。
 *
 * 壳层只画 UI 与语义节点,不改正文渲染:ReaderScene 原样 mount/draw/input;
 * 点按动作码 0(菜单)由壳层吞掉并切换 bars 显隐,其余动作码原样转发。
 * 模式判定复用 reader-bar.ts(usesReaderBarChrome/usesReaderRailChrome),
 * 标题/进度文案复用 readerBarTitle/formatBookPercent,不另造语义。
 */

import { ReaderScene } from './reader-scene'
import type { ReaderSceneOptions, ReaderSceneStateView, ReaderSelectionView } from './reader-scene'
import type { DomTextClip } from './dom-text'
import { SpeechController } from './reader-speech'
import type { ReaderAnnotationInput, ReaderAnnotationKind } from './reader-scene'
import type { RenderInputEvent, RenderScene, RGBA, SceneEnv } from './types'
import { SemanticRegistry } from './ui-semantic'
import type { SemanticNode, SemanticRect, SemanticRole } from './ui-semantic'
import {
  ReaderStatusStack,
  readerStatusRows,
  readerStatusHit,
  readerStatusNodes,
  readerStatusFocusIds,
  readerStatusActionRowId,
  readerStatusNodeIds,
  drawReaderStatusRows,
  makeReaderStatusMeasure,
  STATUS_FONT,
  type ReaderStatusInsets,
  type ReaderStatusRow,
  type ReaderStatusSpec,
} from './ui-reader-status'

/** #t204c1 目录语义角色:卡契约要求 textbox/text。#t217 R2:两值已并入 SemanticRole
 * 联合并在 ROLE_MAP 显式映射(textbox→textbox、text→generic),cast 移除;目录输入框
 * 在语义 DOM 镜像为一等 textbox 角色(读屏可达),卷行保持 generic 契约。 */
const TOC_ROLE_TEXTBOX: SemanticRole = 'textbox'
const TOC_ROLE_TEXT: SemanticRole = 'text'
import { NativeInputLayer } from './native-input'
import type { NativeFieldEventRecord, NativeFieldSpec } from './native-input'
import { UiTextRenderer } from './ui-text'
import { FontManager, fontSpec, SYSTEM_FONT_STACK } from './text-fonts'
import { resolveUiTheme } from './ui-tokens'
import type { UiRgb, UiTokens } from './ui-tokens'
import {
  clampBookPercent,
  formatBookPercent,
  readerBarTitle,
  usesReaderBarChrome,
  usesReaderRailChrome,
} from '../../core/reader/reader-bar'
import { morePanelEntries } from '../../core/reader/reader-more'
import type { ReaderMoreAction, ReaderMoreEntry, ReaderMoreState } from '../../core/reader/reader-more'
import { ReaderSettingsPanel, themeToSceneTheme } from './reader-settings'
import type { ReaderSettingsCall, ReaderSettingsScope, ReaderSettingsView } from './reader-settings'
// #204a 设置应用回调的参数类型(与核心设置同型)。
import type { ReaderSettings } from '../../core/reader/settings'
import {
  BM_HEADER_H,
  BM_MSG_H,
  BM_NOTICE_H,
  BM_PAD_X,
  BM_PAD_Y,
  BM_ROW_H,
  bookmarkFromSaveResponse,
  bookmarkMatchesCurrent,
  bookmarkRowLabel,
  computeBookmarksLayout,
  parseBookmarksResponse,
  sortBookmarkRecords,
} from './reader-bookmarks'
import type {
  BookmarkRecord,
  BookmarksLayout,
  ReaderBookmarksBridge,
  ReaderBookmarksView,
} from './reader-bookmarks'
// #t203a 书内搜索:纯布局/响应规范化/文案(无 searchBridge 时壳层不使用本模块任何状态)。
import {
  computeSearchLayout,
  parseSearchResponse,
  searchDoneHint,
  searchErrorMessage,
  searchErrorText,
  searchProgressText,
  searchResultTitle,
  totalSearchHits,
  SEARCH_EMPTY_TEXT,
  SEARCH_HEADER_H,
  SEARCH_HINT_BAD_RESPONSE,
  SEARCH_HINT_CONTINUE,
  SEARCH_HINT_EMPTY_KEY,
  SEARCH_HINT_H,
  SEARCH_HINT_SEARCHING,
  SEARCH_HINT_STOPPED,
  SEARCH_INPUT_FIELD_ID,
  SEARCH_INPUT_LABEL,
  SEARCH_INPUT_PLACEHOLDER,
  SEARCH_MSG_H,
  SEARCH_PAD_X,
  SEARCH_PAD_Y,
  SEARCH_PANEL_TITLE,
} from './reader-search'
import type {
  ReaderSearchBridge,
  ReaderSearchView,
  SearchErrorItem,
  SearchResultItem,
  SearchLayout,
} from './reader-search'
// #t203c 词典:纯布局/响应解析/文案(无 dictBridge 时壳层不使用本模块任何状态)。
import {
  computeDictPanelLayout,
  dictErrorText,
  dictResultCopyable,
  dictResultOpenable,
  dictResultText,
  dictTabName,
  parseDictRulesResponse,
  DICT_BTN_CLOSE,
  DICT_BTN_COPY,
  DICT_BTN_LOOKUP,
  DICT_BTN_OPEN,
  DICT_BTN_RETRY,
  DICT_EMPTY_DESC,
  DICT_EMPTY_TITLE,
  DICT_FONT_BODY,
  DICT_GAP,
  DICT_HEADER_H,
  DICT_HINT_EMPTY_QUERY,
  DICT_HINT_H,
  DICT_HINT_LOADING,
  DICT_INPUT_FIELD_ID,
  DICT_INPUT_H,
  DICT_INPUT_LABEL,
  DICT_INPUT_PLACEHOLDER,
  DICT_LOOKUP_FAILED,
  DICT_MSG_H,
  DICT_NOTICE_COPY_FAILED,
  DICT_NOTICE_COPIED,
  DICT_PAD_X,
  DICT_PAD_Y,
  DICT_PANEL_TITLE,
  DICT_RESULT_LABEL,
  DICT_RULES_ERROR,
  DICT_SEL_LABEL,
} from './reader-dict'
import type { DictLayout, DictRule, ReaderDictBridge, ReaderDictView } from './reader-dict'
// #t204c1 目录面板:纯布局/文案/倒序持久化(无 tocBridge 时壳层不使用本模块任何状态;
// shell-toc 保持旧 onToc 回调行为)。
import {
  computeTocLayout,
  tocCountText,
  tocMoreText,
  tocReadReversed,
  tocWriteReversed,
  TOC_CLOSE_LABEL,
  TOC_CURRENT_FILTERED,
  TOC_CURRENT_LABEL,
  TOC_CURRENT_NONE,
  TOC_EMPTY_BOOK,
  TOC_EMPTY_FILTER,
  TOC_JUMP_FOCUS,
  TOC_JUMP_FIELD_ID,
  TOC_JUMP_INPUT_LABEL,
  TOC_JUMP_LABEL,
  TOC_HEADER_H,
  TOC_INPUT_H,
  TOC_NOTICE_H,
  TOC_OPEN_FAILED,
  TOC_PAD_X,
  TOC_PAD_Y,
  TOC_PANEL_TITLE,
  TOC_QUERY_FOCUS,
  TOC_QUERY_FIELD_ID,
  TOC_QUERY_LABEL,
  TOC_REVERSED_KEY_DEFAULT,
  TOC_REVERSED_LABEL,
  TOC_REVERSE_LABEL,
  TOC_ROW_H,
} from './reader-toc'
import type { ReaderTocBridge, ReaderTocView, TocRow, TocLayout, TocRowLayout } from './reader-toc'
import {
  TOC_PAGE_SIZE,
  tocFilterRows,
  tocDisplayRows,
  tocIsNavigable,
  tocNavTotal,
  tocPageForIndex,
  tocRowPosForChapter,
  tocRowPosForNumber,
  tocWindowRows,
  parseChapterJump,
  type TocChapterSource,
} from '../../core/reader/toc-page'
import { enabledDictRules, lookupAll } from '../../core/dict/lookup-all'
import type { DictLookupOutcome } from '../../core/dict/lookup-all'
// #t202f 笔记面板:纯布局/行标签/排序(无 notesBridge 时壳层不使用本模块任何状态)。
import {
  computeNotesPanelLayout,
  noteRowLabel as notesPanelRowLabel,
  sortNotesPanelRecords,
  NP_HEADER_H,
  NP_MSG_H,
  NP_NOTICE_H,
  NP_PAD_X,
  NP_PAD_Y,
} from './reader-notes-panel'
import type { NotesPanelLayout } from './reader-notes-panel'

/** #t202e 书签面板指针事件收窄(含 pointerId;touch* 不进面板指针路径)。 */
type BookmarksPointerEvent = Extract<RenderInputEvent, { type: 'pointerdown' | 'pointermove' | 'pointerup' }>

/** #t203a 搜索面板指针事件收窄(含 pointerId;touch* 不进面板指针路径)。 */
type SearchPointerEvent = Extract<RenderInputEvent, { type: 'pointerdown' | 'pointermove' | 'pointerup' }>

/** #t203c 词典面板指针事件收窄(含 pointerId;touch* 不进面板指针路径)。 */
type DictPointerEvent = Extract<RenderInputEvent, { type: 'pointerdown' | 'pointermove' | 'pointerup' }>

/** #t204c1 目录面板指针事件收窄(含 pointerId;touch* 不进面板指针路径)。 */
type TocPointerEvent = Extract<RenderInputEvent, { type: 'pointerdown' | 'pointermove' | 'pointerup' }>

// ---------- 布局常量(逻辑 CSS px) ----------

/** 上/下横条高度。 */
const BAR_H = 48
/** 按钮命中区(44px 最小触点)。 */
const BTN = 44
/** rail 竖条宽度。 */
const RAIL_W = 52
/** rail 按钮纵向间距(按钮顶边依次 +48)。 */
const RAIL_STEP = 48
/** 更多面板宽、行高、内边距。 */
const PANEL_W = 320
const PANEL_ROW_H = 48
const PANEL_PAD = 8
/** 拖动取消阈值(与 ReaderScene 同口径):超过即视为拖动,不触发点按。 */
const DRAG_SLOP = 8

const FONT_TITLE = 16
const FONT_PROGRESS = 12
const FONT_ENTRY = 15
/** #t204c1-b2b B2: 目录头部计数字号。12px(FONT_PROGRESS)+ink3 对 Noto Sans CJK 细笔画
 * 覆盖过低(修复前生产截图计数区暗像素 chromium 45 / webkit 42,近乎不可读);
 * 14px+ink2 为通用小字号可读性修复(字号取设计令牌 sm 档同值),不针对特定字形。 */
const FONT_TOC_COUNT = 14

/** #t203b 书内搜索跳转失败提示(全角标点;两类明确区分:目标章文本无匹配 vs 章节加载失败)。 */
const SEARCH_JUMP_HINT_NO_MATCH = '未能定位匹配内容，请重试或更换关键词'
const SEARCH_JUMP_HINT_CHAPTER = '章节加载失败，跳转未完成'

// ---------- #t202b 选区动作条布局常量(逻辑 CSS px) ----------

/** 动作条按钮高(44px 最小触点基准)。 */
const SEL_BTN_H = 44
/** 动作条按钮最小宽(卡片要求 ≥56)。 */
const SEL_BTN_MIN_W = 56
/** 动作条上下内边距(条高 = 44 + 6×2 = 56)。 */
const SEL_BAR_PAD_Y = 6
/** 动作条左右内边距。 */
const SEL_BAR_PAD_X = 8
/** 动作条按钮之间 / notice 与按钮之间的间距。 */
const SEL_BTN_GAP = 8
/** 动作条与选区/视口边缘的最小间距(视口夹紧用)。 */
const SEL_VIEW_PAD = 8
/** 动作条文字字号(与 FONT_ENTRY 同口径)。 */
const FONT_SEL = 15

// ---------- #t203d1 朗读条布局常量(逻辑 CSS px) ----------

/** 朗读条左右内边距。 */
const SPEECH_BAR_PAD_X = 8
/** 朗读条上下内边距。 */
const SPEECH_BAR_PAD_Y = 8
/** 朗读按钮高(44px 最小触点基准)。 */
const SPEECH_BTN_H = 44
/** 朗读按钮最小宽(关闭按钮基准)。 */
const SPEECH_BTN_MIN_W = 44
/** #t203d1-fix 按钮文字绘制区内边距:drawText maxWidth = 按钮宽 − 该值(与旧字面量同值,零像素变化)。 */
const SPEECH_BTN_TEXT_INSET = 8
/** #t203d1-fix idle notice 态 dismiss 按钮宽度附加余量:宽 = 实测文字宽 + 省略号宽 + 内边距 + 该值,
 *  保证 drawText(maxWidth = 宽 − SPEECH_BTN_TEXT_INSET)不会把「关闭」截成省略号。 */
const SPEECH_DISMISS_PAD = 8
/** 朗读按钮之间间距。 */
const SPEECH_BTN_GAP = 8
/** 朗读条与视口边缘最小间距(夹紧用)。 */
const SPEECH_VIEW_PAD = 8
/** chrome 隐藏时朗读条距视口底部的边距。 */
const SPEECH_VIEW_MARGIN = 16
/** 朗读条最大宽(宽视口保持舒适阅读宽度)。 */
const SPEECH_BAR_MAX_W = 420
/** 朗读条字号:label/notice/按钮/more 提示行。 */
const FONT_SPEECH_LABEL = 14
const FONT_SPEECH_NOTICE = 12
const FONT_SPEECH_BTN = 13
const FONT_SPEECH_HINT = 12

// ---------- #t202d 笔记编辑器布局常量(逻辑 CSS px) ----------

/** 笔记编辑器面板宽(视口不足时夹紧到 W-16,最小 240)。 */
const EDITOR_W = 420
/** 笔记编辑器内边距。 */
const EDITOR_PAD = 14
/** 标题行高 / 引用区高 / 文本域高 / 状态行高 / 按钮行高。 */
const EDITOR_TITLE_H = 22
const EDITOR_QUOTE_H = 38
const EDITOR_AREA_H = 96
const EDITOR_STATUS_H = 20
const EDITOR_BTN_H = 44
/** 引用文字最长显示字符数(超出截断加省略号)。 */
const EDITOR_QUOTE_MAX = 56
/** 编辑器字号(标题/引用/状态)。 */
const FONT_EDITOR_TITLE = 16
const FONT_EDITOR_QUOTE = 13
const FONT_EDITOR_STATUS = 12

// ---------- 颜色工具(与 ui-controls 同口径,未导出故本地重写) ----------

function css(rgb: UiRgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}
function rgba(rgb: UiRgb, a = 255): RGBA {
  return [rgb[0], rgb[1], rgb[2], a]
}

// ---------- #t202b 剪贴板与选区工具 ----------

/**
 * #t202b 默认剪贴板:优先 navigator.clipboard.writeText;抛错/不可用时回退
 * 临时 textarea + document.execCommand('copy');两路都失败才 reject。
 * 调用方(activateSelectionCopy)统一 catch,不产生未处理 Promise rejection。
 */
function defaultClipboardWrite(text: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined
    const clip = nav ? nav.clipboard : undefined
    if (clip && typeof clip.writeText === 'function') {
      clip
        .writeText(text)
        .then(
          () => resolve(),
          () => fallbackClipboardCopy(text, resolve, reject),
        )
      return
    }
    fallbackClipboardCopy(text, resolve, reject)
  })
}

/** 回退剪贴板:临时 textarea + execCommand('copy');返回 false/抛错均按失败。 */
function fallbackClipboardCopy(text: string, resolve: () => void, reject: (e: Error) => void): void {
  if (typeof document === 'undefined') {
    reject(new Error('clipboard unavailable'))
    return
  }
  let ta: HTMLTextAreaElement | null = null
  try {
    ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    if (document.execCommand('copy') === true) resolve()
    else reject(new Error('execCommand copy failed'))
  } catch {
    reject(new Error('clipboard unavailable'))
  } finally {
    if (ta && ta.parentNode) ta.parentNode.removeChild(ta)
  }
}

/**
 * #t202b 选区签名:归一化端点 + 覆盖文本;用于判定「同一选区」
 * (notice 保留 / 在飞复制结果有效性)。选区变化或清除 → 签名变化。
 */
function selectionSignature(sv: ReaderSelectionView): string {
  return JSON.stringify([sv.start, sv.end, sv.text])
}

// ---------- #t202d 笔记记录与编辑器内部类型 ----------

/**
 * #t202d 笔记记录(与 service.ts listNotes/saveNote 返回形状兼容):
 * id/type/chapterIndex/chapterTitle/chapterUrl/page/quote/content/anchor。
 * anchor.ranges 为多段区间(服务端净化口径);旧记录可能只有单段 anchor 字段。
 */
interface NotesRecord {
  id?: string
  type?: string
  chapterIndex?: number
  chapterTitle?: string
  chapterUrl?: string
  page?: number
  quote?: string
  content?: string
  /** #t202g 更新时间戳(updateNote 后服务端返回;更新成功随记录保留)。 */
  updatedAt?: string
  anchor?: {
    chapterIndex?: number
    paragraphIndex?: number
    start?: number
    end?: number
    ranges?: Array<{ paragraphIndex: number; start: number; end: number }>
  } | null
}

/** #t202d 编辑器快照:打开瞬间捕获的 quote 与锚(整个编辑期间不变,保存按它提交)。 */
interface EditorSnapshot {
  quote: string
  chapterIndex: number
  chapterTitle: string
  paragraphIndex: number
  start: number
  end: number
  ranges: Array<{ paragraphIndex: number; start: number; end: number }>
}

/** #t202d 编辑器本帧布局(绘制/命中/语义/原生字段规格同源;null = 未打开)。 */
interface EditorLayout {
  dialog: SemanticRect
  title: SemanticRect
  quote: SemanticRect
  textarea: SemanticRect
  status: SemanticRect
  cancel: SemanticRect
  save: SemanticRect
}

/** #t202d listNotes 响应 → 记录列表(兼容 {notes:[...]} 与裸数组;非法项丢弃)。 */
function notesListFromResponse(res: unknown): NotesRecord[] {
  let arr: unknown[] = []
  if (res && typeof res === 'object' && !Array.isArray(res) && Array.isArray((res as { notes?: unknown }).notes)) {
    arr = (res as { notes: unknown[] }).notes
  } else if (Array.isArray(res)) {
    arr = res
  }
  return arr.filter((r): r is NotesRecord => !!r && typeof r === 'object')
}

/** #t202d saveNote 响应 → 记录({note} 或裸记录;形状非法返回 null)。 */
function noteFromSaveResponse(res: unknown): NotesRecord | null {
  if (!res || typeof res !== 'object') return null
  const wrapped = (res as { note?: unknown }).note
  if (wrapped && typeof wrapped === 'object') return wrapped as NotesRecord
  const r = res as NotesRecord
  return typeof r.type === 'string' ? r : null
}

/** #t202g updateNote 响应 → 记录:只认 {note} 包裹且 id 匹配(卡片 B2:返回 note 必须 plain object 且 id 匹配);形状非法/id 不符/裸记录返回 null。 */
function noteFromUpdateResponse(res: unknown, id: string): NotesRecord | null {
  if (!res || typeof res !== 'object' || Array.isArray(res)) return null
  const wrapped = (res as { note?: unknown }).note
  if (!wrapped || typeof wrapped !== 'object' || Array.isArray(wrapped)) return null
  const rec = wrapped as NotesRecord
  return typeof rec.id === 'string' && rec.id === id ? rec : null
}

/** #t202d 笔记区间规范化:paragraphIndex 非负整数、start/end 有限且 end>start;非法返回 null。 */
function normalizeNoteRange(g: unknown): { paragraphIndex: number; start: number; end: number } | null {
  if (!g || typeof g !== 'object') return null
  const o = g as { paragraphIndex?: unknown; start?: unknown; end?: unknown }
  const pi = typeof o.paragraphIndex === 'number' ? o.paragraphIndex : Number.NaN
  const st = typeof o.start === 'number' ? o.start : Number.NaN
  const en = typeof o.end === 'number' ? o.end : Number.NaN
  if (!Number.isInteger(pi) || pi < 0) return null
  if (!Number.isFinite(st) || !Number.isFinite(en) || en <= st) return null
  return { paragraphIndex: pi, start: st, end: en }
}

/** #t202d 笔记 ranges:优先 anchor.ranges;缺失/空时回退顶层 anchor.{paragraphIndex,start,end};无效项跳过。 */
function noteRangesOf(r: NotesRecord): Array<{ paragraphIndex: number; start: number; end: number }> {
  const out: Array<{ paragraphIndex: number; start: number; end: number }> = []
  const src = r.anchor && Array.isArray(r.anchor.ranges) ? r.anchor.ranges : []
  for (const g of src) {
    const item = normalizeNoteRange(g)
    if (item) out.push(item)
  }
  if (out.length === 0 && r.anchor) {
    const item = normalizeNoteRange(r.anchor)
    if (item) out.push(item)
  }
  return out
}

/** #t202d 笔记章号:note.chapterIndex 为有限整数则用,否则 anchor.chapterIndex,再否则 0。 */
function noteChapterOf(r: NotesRecord): number {
  if (typeof r.chapterIndex === 'number' && Number.isInteger(r.chapterIndex)) return r.chapterIndex
  const a = r.anchor ? r.anchor.chapterIndex : undefined
  if (typeof a === 'number' && Number.isInteger(a)) return a
  return 0
}

/** #t202d 合法笔记记录:type ∈ {underline,note} 且至少一条有效 range(非法项整体丢弃,不计入 noteCount)。 */
function validNoteRecords(records: NotesRecord[]): NotesRecord[] {
  return records.filter((r) => (r.type === 'underline' || r.type === 'note') && noteRangesOf(r).length > 0)
}

/** #t202d 锚点键(无 id 记录的回退去重):章 + 类型 + range 序列。 */
function noteAnchorKey(r: NotesRecord): string {
  const ranges = noteRangesOf(r)
    .map((g) => `${g.paragraphIndex}:${g.start}:${g.end}`)
    .join(',')
  return `${noteChapterOf(r)}|${r.type ?? ''}|${ranges}`
}

// ---------- 对外类型 ----------

export interface ReaderShellOptions extends ReaderSceneOptions {
  /** 书名(顶条标题 = 书名 · 章题)。 */
  bookName: string
  /**
   * #t217 M5:壳宿主根元素(渲染器 canvas 是它的直接子元素)。focusCanvas 兜底聚焦经它
   * 查询并缓存本壳自己的 canvas,避免全局 document 查询(ADR-0002 单画布下全局查询
   * 理论上可聚焦他人 canvas)。未注入且桥宿主均缺失时不做焦点归位(防御性 no-op)。
   */
  canvasHost?: HTMLElement | null
  /** 全书进度百分比 0..100(底条右侧「全书 NN%」)。 */
  bookPercent?: number
  /** 粗指针(触屏)判定;缺省 false。 */
  pointerCoarse?: boolean
  /** bars 模式初始是否显示壳层;缺省 false(首点/点按切换出现)。 */
  initialChromeVisible?: boolean
  /** 夜间模式当前态(外部状态,壳层只上报不改动)。 */
  nightActive?: boolean
  /** more 面板初始状态(缺省字段由壳层按 reader 状态推导)。 */
  moreState?: Partial<ReaderMoreState>
  /** UI 主题令牌(默认 light)。 */
  uiTheme?: 'light' | 'sepia' | 'dark'
  /** 顶条返回。 */
  onBack?: () => void
  /** 顶条搜索。 */
  onSearch?: () => void
  /** 底条目录。 */
  onToc?: () => void
  /** 底条设置。 */
  onOpenSettings?: () => void
  /** rail 全屏(只上报,不调 fullscreen API)。 */
  onFullscreen?: () => void
  /** rail 夜间切换(只上报,不改内部状态)。 */
  onNightToggle?: () => void
  /** more 面板条目动作。 */
  onMoreAction?: (action: ReaderMoreAction) => void
  /**
   * #201b1 设置桥:给了则点 shell-settings 在壳层内打开 GPU 绘制的设置面板
   * (模态,输入全给面板);没给则 shell-settings 只调用 onOpenSettings(t201a 行为不变)。
   */
  settingsBridge?: {
    call: ReaderSettingsCall
    bookId?: string
    initialScope?: ReaderSettingsScope
    scopeStorageKey?: string
    onScopeChange?: (scope: ReaderSettingsScope) => void
    /** #201b7 注入浏览器音色列表(面板音色按钮循环用);缺省 [](只剩「自动」)。 */
    ttsVoices?: Array<{ voiceURI: string; name: string; lang: string }>
    /** #t201b9 原生输入叠层宿主(如 #shell-host,position:relative);透传给设置面板。未注入时无原生字段。 */
    nativeHost?: HTMLElement
  }
  /**
   * #204a 设置应用完成回调:onApply 的 setSettings/setReaderTheme/setReaderFontMode/
   * setAutoScrollSeconds 全部下发后调用,参数为最新设置(浅拷贝,防外部改内部状态);
   * 回调异常被隔离,不得破坏设置应用。load/乐观修改/保存后重载/重置/重载成功全路径触发。
   */
  onSettingsApplied?: (settings: ReaderSettings) => void
  /**
   * #t202b 动作条剪贴板:注入后复制按钮走该实现(同步抛错或 rejected Promise
   * 统一按失败处理);未注入用 defaultClipboardWrite(navigator.clipboard.writeText,
   * 失败/不可用回退 textarea + execCommand('copy'))。
   */
  clipboard?: (text: string) => Promise<void> | void
  /**
   * #t202d 笔记桥:注入后动作条变四按钮(copy/underline/note/close);划线直接
   * call('saveNote') 落盘,笔记打开 GPU 编辑面板(call('listNotes') 启动时加载
   * 并映射 reader.setAnnotations);未注入时动作条保持 t202b 两按钮(copy/close)。
   */
  notesBridge?: ReaderNotesBridge
  /**
   * #t202e 书签桥:注入后 more 面板「加书签/取消书签」在壳层内切换
   * (call('saveBookmark'/'deleteBookmark')),「书签列表」打开 GPU 书签面板
   * (构造时 call('listBookmarks') 加载);未注入时 bookmark/bookmarks 仍走
   * onMoreAction(t201a/t202 行为逐字不变)。
   */
  bookmarksBridge?: ReaderBookmarksBridge
  /**
   * #t203a 书内搜索桥:注入后顶栏 shell-search 打开 GPU 搜索面板
   * (call('searchInBook') 分页搜索,NativeInputLayer 原生输入关键词);
   * 未注入或 nativeHost 缺失时保持 onSearch 旧行为(A.2/A.4)。
   */
  searchBridge?: ReaderSearchBridge
  /**
   * #t203c 词典桥:注入后选区动作条「复制」之后出现「查词」按钮,打开 GPU 词典
   * 面板(call('listDictRules')/lookupAll 并发 call('lookupDict'));未注入时动作条
   * 与全部旧行为逐字不变;nativeHost 缺失时查词按钮 disabled。
   */
  dictBridge?: ReaderDictBridge
  /**
   * #t203d1 朗读桥:注入后壳层创建 SpeechController,出现底部朗读条与
   * speech-* 语义节点;more 面板 speech/speech-stop 条目由壳层内控制器处理。
   * 未注入时朗读条/焦点顺序/动作/渲染逐字不变(旧行为)。
   */
  speechBridge?: ReaderSpeechBridge
  /**
   * #t204c1 目录桥:注入后 shell-toc 打开 GPU 目录面板(模态,画在最上层);
   * 未注入时 shell-toc 保持旧 onToc 回调行为(逐字不变)。
   */
  tocBridge?: ReaderTocBridge
}

/** #t202d 笔记桥:call RPC(listNotes/saveNote)+ 书籍上下文 + 原生 textarea 宿主。 */
export interface ReaderNotesBridge {
  call: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
  bookId: string
  chapterUrl?: string
  page?: number
  /** 笔记 editor 的原生 textarea 宿主(position:relative 的容器);缺省时笔记按钮 disabled。 */
  nativeHost?: HTMLElement
}

/** #t202d 笔记状态视图(statePublic().notes);无 notesBridge 时整个 notes 为 null。 */
export interface ReaderNotesView {
  /** idle=未注入桥(不出现);loading=首次 listNotes 在飞;ready=加载完成;error=加载失败。 */
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** 加载失败信息(status='error' 时非空)。 */
  error: string | null
  /** 本书合法笔记数(按记录数,不按 range 数)。 */
  noteCount: number
  /** saveNote 在飞(划线/笔记共用;在飞时划线/笔记按钮禁用、编辑器保存/取消禁用)。 */
  saving: boolean
  /** 在飞的保存类型。 */
  savingKind: 'underline' | 'note' | null
  /** 笔记编辑器打开。 */
  editorOpen: boolean
  /** 编辑器打开瞬间捕获的选文摘要(quote = 选区 trim 前 500 字)。 */
  editorQuote: string
  /** #t202f 笔记面板打开(模态)。 */
  panelOpen: boolean
  /** #t202f 删除/跳转在飞(在飞时面板按钮禁用)。 */
  busy: boolean
  /** #t202f 行跳转在飞。 */
  jumping: boolean
  /** #t202f 最近一次面板操作提示(已删除/删除失败/跳转失败);无提示为 null。 */
  notice: string | null
}

/** statePublic() 返回形状;reader 为内层 ReaderScene 的状态原样透出。 */
export interface ReaderShellStateView {
  chromeMode: 'bars' | 'rail'
  chromeVisible: boolean
  moreOpen: boolean
  title: string
  chapterIndex: number | null
  bookPercent: number
  nightActive: boolean
  moreEntries: ReaderMoreEntry[]
  /** 设置面板视图(实时);无 settingsBridge 为 null。 */
  settings: ReaderSettingsView | null
  /** #t202b 选区动作条视图(实时);隐藏 = null。 */
  selectionBar: ReaderSelectionBarView | null
  /** #t202d 笔记编辑器视图(实时);未打开 = null。 */
  notes: ReaderNotesView | null
  /** #t202e 书签视图(实时);未注入 bookmarksBridge = null。 */
  bookmarks: ReaderBookmarksView | null
  /** #t203a 书内搜索视图(实时);未注入 searchBridge 或缺 nativeHost = null。 */
  search: ReaderSearchView | null
  /** #t203c 词典视图(实时);未注入 dictBridge = null。 */
  dict: ReaderDictView | null
  /** #t203d1 朗读实时视图(未注入 speechBridge = null)。 */
  speech: ReaderSpeechView | null
  /** #t204c1 目录实时视图(未注入 tocBridge = null)。 */
  toc: ReaderTocView | null
  reader: ReaderSceneStateView
}

/** 壳层内部按钮 id(语义节点同名)。 */
type ShellButtonId =
  | 'shell-back'
  | 'shell-search'
  | 'shell-more'
  | 'shell-toc'
  | 'shell-settings'
  | 'shell-night'
  | 'shell-fullscreen'

// ---------- #t202b 选区动作条类型 ----------

/** 动作条按钮 id(语义节点同名)。#t202d:注入 notesBridge 时含划线/笔记两按钮;#t203c:注入 dictBridge 时含查词按钮。 */
export type ReaderSelectionBarButtonId =
  | 'selection-copy'
  | 'selection-dict'
  | 'selection-underline'
  | 'selection-note'
  | 'selection-close'

/** 动作条单按钮:几何与状态同绘制/命中/语义共用。 */
export interface ReaderSelectionBarButton {
  id: ReaderSelectionBarButtonId
  /** 按钮名(复制/划线/笔记/取消)。 */
  name: string
  bounds: SemanticRect
  /** 禁用:复制在飞期间复制按钮禁用;编辑器打开期间划线/笔记按钮禁用;disabled 按钮不进 Tab 循环。 */
  disabled: boolean
  /** 忙碌:复制在飞期间复制按钮 busy。 */
  busy: boolean
  /** 聚焦。 */
  focused: boolean
}

/** 选区动作条视图:null = 隐藏(无选区/面板打开/滚出视口/未挂载)。 */
export interface ReaderSelectionBarView {
  bounds: SemanticRect
  /**
   * 固定顺序:复制、查词(#t203c 注入 dictBridge 时)、划线、笔记(#t202d 注入
   * notesBridge 时)、取消(未注入对应桥时相应按钮不出现——旧口径不变)。
   */
  buttons: ReaderSelectionBarButton[]
  /** 条上状态文字(已复制/复制失败);null = 无状态。 */
  notice: string | null
  /** 复制在飞。 */
  copying: boolean
}

// ---------- #t203d1 系统语音朗读契约(桥/视图/最小合成器面) ----------

/** 音色条目(系统 getVoices() 返回项的最小面)。 */
export interface ReaderSpeechVoiceLike {
  voiceURI: string
  name: string
  lang: string
}

/** 合成 utterance 的最小面(生产用 SpeechSynthesisUtterance,测试可注入替身)。 */
export interface ReaderSpeechUtteranceLike {
  text: string
  lang: string
  rate: number
  voice?: ReaderSpeechVoiceLike | null
  onstart: (() => void) | null
  onboundary: ((ev: { charIndex: number }) => void) | null
  onend: (() => void) | null
  onerror: ((ev: { error?: string }) => void) | null
}

/** 合成器最小面(生产用 speechSynthesis,测试注入替身)。 */
export interface ReaderSpeechSynthLike {
  getVoices(): ReaderSpeechVoiceLike[]
  speak(utterance: ReaderSpeechUtteranceLike): void
  cancel(): void
  addEventListener?(type: 'voiceschanged', listener: () => void): void
  removeEventListener?(type: 'voiceschanged', listener: () => void): void
}

/**
 * #t203d2a HTTP 播放对象最小面(生产用 HTMLAudioElement,测试注入替身)。
 * src 赋值即装载;onended/onerror 由控制器每次播放前重挂、取消时清 null;
 * play() 兼容同步抛错与 Promise 拒绝(NotAllowedError 走自动播放拦截提示)。
 */
export interface ReaderSpeechAudioLike {
  src: string
  onended: (() => void) | null
  onerror: (() => void) | null
  play(): Promise<void> | void
  pause(): void
  load?(): void
}

/**
 * 朗读桥:注入后壳层创建 SpeechController,出现底部朗读条与 speech-* 语义;
 * more 面板 speech/speech-stop 条目由壳层内控制器处理。未注入时朗读条/焦点
 * 顺序/动作/渲染逐字不变(旧行为)。call 走宿主通用 RPC(取语音设置等);
 * synth/createUtterance 缺省取全局 speechSynthesis/SpeechSynthesisUtterance,
 * 测试可注入替身。
 */
export interface ReaderSpeechBridge {
  call: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>
  bookId?: string
  synth?: ReaderSpeechSynthLike | null
  createUtterance?: (text: string) => ReaderSpeechUtteranceLike
  /**
   * #t203d2a HTTP 播放对象工厂(缺省取全局 Audio;都无 = HTTP 播放失败走统一失败路径,
   * 不在构造期抛错)。测试注入替身以驱动 ended/error/play 拒绝等路径。
   */
  createAudio?: () => ReaderSpeechAudioLike
}

/** 朗读实时视图(statePublic().speech / more 面板条目推导共用);无桥 = null。 */
export interface ReaderSpeechView {
  status: 'idle' | 'speaking' | 'paused'
  /** 当前段在计划中的序号(0 基)。 */
  segmentIndex: number
  /** 计划总段数。 */
  segmentTotal: number
  /** 当前段所属章(无朗读 = null)。 */
  chapterIndex: number | null
  /** 条上状态/提示文字(未允许提示、错误提示);null = 无。 */
  notice: string | null
  /** 入口被禁用(不支持/无中文音色)。 */
  blocked: boolean
  /** 禁用原因(未允许提示文案);可用 = null。 */
  blockedMessage: string | null
  /**
   * #t203d2b 跨章切换在飞(prev/next 禁用;toggle/stop 可操作;status/段信息保持旧会话值)。
   * idle 与普通朗读恒 false。
   */
  transitioning: boolean
  /**
   * #t203d1-fix 朗读条布局视图(statePublic 合并;SpeechController.view() 不含该字段)。
   * 条隐藏 = null/缺失。验收/诊断只读出口:dismiss 文字实测宽 vs 可用宽(非截断证据)。
   */
  layout?: ReaderSpeechLayoutView | null
}

/**
 * #t203d1-fix 朗读条布局视图(statePublic().speech.layout;验收/诊断只读出口 —
 * 绘制/命中/语义走内部布局缓存,本视图为同源拷贝,外部修改不污染内部)。
 */
export interface ReaderSpeechLayoutView {
  /** 朗读条外框(canvas CSS px;与 layoutSpeechBar 同源)。 */
  bounds: SemanticRect
  /**
   * idle notice 态 dismiss 按钮文字(「关闭」)实测宽(与 drawText 同字体口径,每帧缓存);
   * active 四按钮态(无 dismiss)= null。
   */
  dismissLabelWidth: number | null
  /**
   * dismiss 按钮文字可用宽(= 按钮宽 − SPEECH_BTN_TEXT_INSET,与 drawText maxWidth 同口径);
   * 无 dismiss 按钮 = null。非截断判据:该值 ≥ dismissLabelWidth + 省略号宽。
   */
  dismissTextWidth: number | null
}

/** 朗读条布局(纯函数产物:绘制/命中/语义同源)。 */
interface SpeechBarLayout {
  rect: SemanticRect
  label: string | null
  labelRect: SemanticRect | null
  notice: string | null
  noticeRect: SemanticRect | null
  /** #t203d1-fix dismiss 文字(「关闭」)实测宽(仅 idle notice 态;active = null)。 */
  dismissLabelW: number | null
  noticeLines: Array<{ text: string; rect: SemanticRect }>
  buttons: Array<{ id: string; name: string; disabled: boolean; rect: SemanticRect }>
}

/** 一次按压的跟踪(同一控件按下→释放才触发)。 */
interface ShellPress {
  id: string
  x0: number
  y0: number
  moved: boolean
}

export class ReaderShell implements RenderScene {
  readonly id = 'reader-shell'
  readonly registry = new SemanticRegistry()
  /** 内层阅读场景(只读持有;壳层不改其设置、不重排正文)。 */
  readonly reader: ReaderScene

  private readonly options: ReaderShellOptions
  private env: SceneEnv | null = null
  private text: UiTextRenderer | null = null
  private fonts: FontManager | null = null
  private tokens: UiTokens

  /** 当前模式('bars' | 'rail');null 表示尚未按真实视口判定过(首帧前)。 */
  private lastMode: 'bars' | 'rail' | null = null
  private chromeVisible: boolean
  private moreOpen = false
  private focusId: string | null = null
  private press: ShellPress | null = null

  private bookName: string
  private bookPercentRaw: number
  private pointerCoarse: boolean
  private nightActive: boolean
  private moreStateUser: Partial<ReaderMoreState>

  /** 本帧布局:按钮/面板/条目/标题/进度的语义边界,与绘制逐一对应。 */
  private layoutButtons = new Map<string, SemanticRect>()
  private layoutPanel: SemanticRect | null = null
  private layoutEntries = new Map<string, SemanticRect>()
  private layoutTitle: SemanticRect | null = null
  private layoutProgress: SemanticRect | null = null

  /** 语义同步签名:chrome/面板/标题/进度/焦点/环境宽高/布局几何变化才重建节点。 */
  private semSig = ''

  /** 设置面板(给了 settingsBridge 才创建)。 */
  private settingsPanel: ReaderSettingsPanel | null = null

  // ---------- #t202b 选区动作条状态 ----------

  /** 复制在飞(重复触发忽略;settle 或选区变化时释放)。 */
  private selectionCopying = false
  /** 条上状态文字(已复制/复制失败);选区变化/清除时清空。 */
  private selectionNotice: string | null = null
  /** 复制代计数:选区变化/新激活时递增,旧在飞结果按代不符作废。 */
  private selectionCopyGen = 0
  /** 上一帧见过的选区签名(判定选区是否变化)。 */
  private selectionSigSeen: string | null = null
  /** 本帧动作条布局:条/按钮/notice 语义边界,与命中/语义共用。 */
  private layoutSelectionBar: SemanticRect | null = null
  private layoutSelectionButtons = new Map<string, SemanticRect>()
  private layoutSelectionNotice: SemanticRect | null = null

  // ---------- #t203d1 系统语音朗读状态 ----------

  /** #t203d1 朗读桥(注入才有;未注入时控制器/朗读条/speech-* 语义一律不创建)。 */
  private readonly speechBridge: ReaderSpeechBridge | null
  /** 朗读控制器(有桥才创建;状态机/计划/游标/utterance 生命周期)。 */
  private speech: SpeechController | null = null
  /** 本帧朗读条布局:条/按钮/label/notice 语义边界,与绘制/命中/语义共用;隐藏 = null。 */
  private layoutSpeechBar: SemanticRect | null = null
  private layoutSpeechButtons = new Map<string, SemanticRect>()
  private layoutSpeechLabel: SemanticRect | null = null
  private layoutSpeechNotice: SemanticRect | null = null
  /** #t203d1-fix dismiss 文字实测宽缓存(仅 idle notice 态;statePublic().speech.layout 只读出口)。 */
  private layoutSpeechDismissLabelW: number | null = null
  /** more 面板朗读提示行(blocked 且面板打开;绘制/语义同源)。 */
  private layoutSpeechHint: { text: string; rect: SemanticRect } | null = null
  // ---- #t216c 状态条/提示(共享组件;模态面板打开时隐藏)----
  private statusRows: ReaderStatusRow[] = []
  private statusSemSig = ''
  private readonly statusStack = new ReaderStatusStack({ onChange: () => this.requestFrame() })

  // ---------- #t202d 笔记状态 ----------

  /** 笔记桥(注入才有;未注入时划线/笔记按钮不出现,以下状态恒空)。 */
  private readonly notesBridge: ReaderNotesBridge | null
  /** 笔记加载状态:idle=未注入桥,loading=listNotes 在飞,ready=完成,error=失败。 */
  private notesStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle'
  private notesError: string | null = null
  /** 本地笔记记录(listNotes 结果 + 成功保存并入;按 id 去重替换,无 id 按锚点)。 */
  private notesRecords: NotesRecord[] = []
  /** saveNote 在飞(划线/笔记共用;在飞时划线/笔记按钮禁用、编辑器按钮禁用)。 */
  private notesSaving = false
  private notesSavingKind: 'underline' | 'note' | null = null
  /** 笔记异步代际:unmount 递增,在飞回调全部作废(不触碰已销毁对象)。 */
  private notesGen = 0
  private notesUnmounted = false
  /** 保存触发瞬间的选区签名:成功/失败仅当选区未变才写 notice(旧请求不污染新选区)。 */
  private notesSavingSig: string | null = null
  /** 笔记编辑器:快照非 null = 打开;草稿与失败态独立于视图(视图只透出 editorOpen/editorQuote)。 */
  private noteEditorSnapshot: EditorSnapshot | null = null
  private noteEditorQuote = ''
  private noteDraft = ''
  private noteEditorError = false
  /** 编辑器打开瞬间的选区签名(保存成功仅当选区未变才写 notice)。 */
  private noteEditorSig: string | null = null
  /** #t202g 编辑器模式:create = 选区新笔记(旧行为不变);edit = 面板编辑既有笔记(保存走 updateNote)。 */
  private noteEditorMode: 'create' | 'edit' = 'create'
  /** #t202g edit 模式被编辑记录 id(打开时置;关闭/清理时清)。 */
  private noteEditId: string | null = null
  /** 原生叠层就绪后需聚焦 textarea(打开时置 true,focusField 后清)。 */
  private editorNeedFocus = false
  /** 编辑器本帧布局(绘制/命中/语义/原生字段规格同源);未打开 = null。 */
  private layoutEditor: EditorLayout | null = null
  /** 原生 textarea 叠层(惰性建;关闭/保存/取消/unmount 时销毁,DOM 不残留字段)。 */
  private nativeEditorLayer: NativeInputLayer | null = null
  private editorHostKeydown: ((ev: KeyboardEvent) => void) | null = null
  /** #t202d-fix F1:beforeinput 捕获拦截——语义焦点在 GPU 按钮时阻断 insertText 注入 textarea。 */
  private editorBeforeInputGuard: ((ev: Event) => void) | null = null
  /** 编辑器按钮 press 跟踪(同按钮 pointerup 才激活;拖出即废)。 */
  private editorPress: { id: string; x0: number; y0: number; moved: boolean } | null = null
  // #t202f 笔记面板状态(仅 notesBridge 注入时可达;与书签面板同构)。
  /** 笔记面板打开(模态)。 */
  private notesPanelOpen = false
  /** 删除在飞(在飞时面板按钮禁用;重复触发忽略)。 */
  private notesBusy = false
  /** 行跳转在飞(防重入)。 */
  private notesJumping = false
  /** 最近一次面板操作提示(已删除/删除失败/跳转失败);无提示为 null。 */
  private notesNotice: string | null = null
  /** 列表滚动偏移(布局同源;关闭复位 0)。 */
  private notesScrollTop = 0
  /** 面板按钮 press 跟踪(同按钮 pointerup 才激活;拖出即废)。 */
  private notesPress: { id: string; x0: number; y0: number; moved: boolean } | null = null
  /** 列表拖动滚动跟踪(pointerId + 起点 + 起始偏移)。 */
  private notesDrag: { pointerId: number; startY: number; startScrollTop: number; moved: boolean } | null = null
  /** 遮罩关闭后吞掉随后的 pointerup/touchend(不落到背景场景)。 */
  private notesSwallowUp = false
  /** 面板本帧布局(绘制/命中/语义同源);未打开/不可布局 = null。 */
  private layoutNotes: NotesPanelLayout | null = null
  /** 笔记列表请求代际:unmount 递增,迟到列表响应作废(删除成功也递增,作废更早的迟到响应)。 */
  private notesMutationSeq = 0

  // ---------- #t202e 书签桥状态 ----------

  /** #t202e 书签桥;未注入 = null(书签状态/面板/语义一律不创建)。 */
  private bookmarksBridge: ReaderBookmarksBridge | null = null
  /** 书签列表加载状态(有桥时构造即 'loading';无桥视图为 null)。 */
  private bookmarksStatus: 'loading' | 'ready' | 'error' = 'loading'
  private bookmarksError: string | null = null
  /** 规范化书签记录(listBookmarks 结果 + 成功保存并入;按 id 替换,排序与 server 一致)。 */
  private bookmarkRecords: BookmarkRecord[] = []
  /** 切换/删除在飞(在飞时重复触发忽略;more 条目禁用)。 */
  private bookmarksBusy = false
  /** 行跳转在飞(防重入)。 */
  private bookmarksJumping = false
  /**
   * 书签列表请求代际(#t202e-fix B1):加载/重拉递增,迟到列表响应作废(unmount 也递增)。
   * 在飞 save/delete/jump 结算不走此代际(仅卸载守卫):面板打开触发的 refetch 递增
   * 不再令操作结算丢失、busy/jumping 卡死;卸载后迟到回调仍全部作废(不触碰已销毁对象)。
   */
  private bookmarksGen = 0
  /**
   * 书签记录变更序号(#t202e-fix B1):成功 save/delete 结算递增。列表请求发起时记快照,
   * 结算时序号已变 → 该响应早于变更发起,迟到不得把记录覆盖回旧集合(直接忽略);
   * 失败/非法回包不改记录,不递增。
   */
  private bookmarksMutationSeq = 0
  private bookmarksUnmounted = false
  /** 书签面板打开态;打开即模态(输入全给面板;动作条/more/背景手势阻断)。 */
  private bookmarksPanelOpen = false
  /** 书签操作提示(已加书签/已取消书签/失败提示等);无提示 = null。 */
  private bookmarksNotice: string | null = null
  /** 书签列表滚动偏移(px;布局内钳制)。 */
  private bookmarksScrollTop = 0
  /** 面板按钮 press 跟踪(同按钮 pointerup 才激活;拖出即废)。 */
  private bookmarksPress: { id: string; x0: number; y0: number; moved: boolean } | null = null
  /** 面板列表拖动滚动跟踪(超过 DRAG_SLOP 即滚动;按钮 press 命中时不启动)。 */
  private bookmarksDrag: { pointerId: number; startY: number; startScrollTop: number; moved: boolean } | null = null
  /** 书签面板本帧布局(绘制/命中/语义同源);未打开 = null。 */
  private layoutBookmarks: BookmarksLayout | null = null
  /** 遮罩点击关闭后吞掉随后的 pointerup/touchend(不透传背景,防误触发 tap)。 */
  private bookmarksSwallowUp = false

  // ---------- #t203a 书内搜索状态 ----------

  /** #t203a 搜索桥;未注入 = null(搜索视图/面板/语义一律不创建)。 */
  private searchBridge: ReaderSearchBridge | null = null
  /** 搜索请求代际:start/continue/stop/close/卸载都递增,迟到响应作废。 */
  private searchToken = 0
  private searchUnmounted = false
  /** 搜索面板打开态;打开即模态(输入全给面板;背景吞掉)。 */
  private searchPanelOpen = false
  /** 输入框当前值(原生 input 实时同步)。 */
  private searchQuery = ''
  /** 本次搜索发起时的 key(query.trim())。 */
  private searchUsedKey = ''
  /** 搜索在飞(busy 时 search/continue 禁用、stop 可用)。 */
  private searchBusy = false
  /** 已发起过搜索(首次 startSearch 起;progress/空态/继续的前提)。 */
  private searchStarted = false
  /** 最近一次成功响应 done===true。 */
  private searchDone = false
  /** 用户停止(在飞时点停止;继续可用)。 */
  private searchStopped = false
  /** 已搜索章数(最近一次成功响应的 nextIndex;初始 0)。 */
  private searchScanned = 0
  /** 分页游标(继续搜索 fromIndex;与 scanned 同值同源)。 */
  private searchNextIndex = 0
  private searchResults: SearchResultItem[] = []
  private searchErrors: SearchErrorItem[] = []
  /** 提示文案(进度/空态/停止/错误/请输入关键词)。 */
  private searchHint = ''
  /** 结果列表滚动偏移(px;布局内钳制)。 */
  private searchScrollTop = 0
  /** 面板按钮 press 跟踪(同按钮 pointerup 才激活;拖出即废)。 */
  private searchPress: { id: string; x0: number; y0: number; moved: boolean } | null = null
  /** 面板列表拖动滚动跟踪(超过 DRAG_SLOP 即滚动)。 */
  private searchDrag: { pointerId: number; startY: number; startScrollTop: number; moved: boolean } | null = null
  /** 遮罩关闭后吞掉随后的 pointerup/touchend(不落到背景场景)。 */
  private searchSwallowUp = false
  /** #t203b 跳转在飞(防重入:在飞期间重复点击/Enter 只激活一次;书签 bookmarksJumping 同构)。 */
  private searchJumpPending = false
  /** #t203b 跳转代际:新搜索/继续/关面板/卸载都递增;跳转在飞时迟到完成作废(不关新面板/不改状态/不留旧高亮)。 */
  private searchJumpToken = 0
  /** 搜索面板本帧布局(绘制/命中/语义/原生字段规格同源);未打开 = null。 */
  private layoutSearch: SearchLayout | null = null
  /** 原生输入叠层(打开时创建;关闭/卸载移除)。 */
  private searchNativeLayer: NativeInputLayer | null = null
  /** 打开面板后需要聚焦输入框一次。 */
  private searchNeedFocus = false
  /** 宿主 keydown 监听(Enter/Escape/Tab;关闭时摘除)。 */
  private searchHostKeyHandler: ((ev: KeyboardEvent) => void) | null = null
  /** document beforeinput 捕获守卫(按钮聚焦时拦截注入;关闭时摘除)。 */
  private searchBeforeInputHandler: ((ev: Event) => void) | null = null

  // ---------- #t203c 词典状态 ----------

  /** #t203c 词典桥;未注入 = null(词典视图/按钮/面板/语义/RPC 一律不创建)。 */
  private readonly dictBridge: ReaderDictBridge | null
  /** 词典请求代际:拉规则/查询/关面板/模式切换/卸载都递增,迟到响应作废。 */
  private dictToken = 0
  private dictUnmounted = false
  /** 词典面板打开态;打开即模态(输入全给面板;背景吞掉;动作条隐藏)。 */
  private dictPanelOpen = false
  /** 规则列表加载中(加载期间不发起 lookup)。 */
  private dictLoadingRules = false
  /** 规则加载失败文案(「字典列表加载失败[:detail]」;非 null 时面板显示错误+重试)。 */
  private dictRulesError: string | null = null
  /** 规则列表(listDictRules 结果;enabledDictRules 过滤后决定标签页与空态)。 */
  private dictRules: DictRule[] = []
  /** 查询在飞(busy 时查询按钮禁用、Enter 忽略;不允许并发两轮)。 */
  private dictBusy = false
  /** 查询输入框当前值(原生 input 实时同步;打开时=选区 trim 前 40 字)。 */
  private dictQuery = ''
  /** 查询结果(lookupAll 输出顺序,含失败字典)。 */
  private dictResults: DictLookupOutcome[] = []
  /** 当前标签(默认 results[0].id;异常数据回退第一项)。 */
  private dictActiveId: string | null = null
  /** 提示文案(请输入要查的词/查询失败:…);新查询/关面板清。 */
  private dictHint = ''
  /** 复制提示(已复制/复制失败);切标签/新查询/关面板清。 */
  private dictNotice: string | null = null
  /** 释义区滚动偏移(px;布局内钳制;查询/切标签/resize 复位 0)。 */
  private dictScrollTop = 0
  /** 面板按钮 press 跟踪(同按钮 pointerup 才激活;拖出即废)。 */
  private dictPress: { id: string; x0: number; y0: number; moved: boolean } | null = null
  /** 释义区拖动滚动跟踪(pointerId + 起点 + 起始偏移)。 */
  private dictDrag: { pointerId: number; startY: number; startScrollTop: number; moved: boolean } | null = null
  /** 遮罩关闭后吞掉随后的 pointerup/touchend(不落到背景场景)。 */
  private dictSwallowUp = false
  /** 复制在飞(重复触发忽略;settle 时释放;复用 options.clipboard 注入)。 */
  private dictCopying = false
  /** 复制代际:关闭/新复制递增,迟到 settle 作废。 */
  private dictCopyGen = 0
  /** 词典面板本帧布局(绘制/命中/语义/原生字段规格同源);未打开 = null。 */
  private layoutDict: DictLayout | null = null
  /** 原生输入叠层(打开时创建;关闭/卸载移除)。 */
  private dictNativeLayer: NativeInputLayer | null = null
  /** 打开面板后需要聚焦输入框一次。 */
  private dictNeedFocus = false
  /** 宿主 keydown 监听(Enter/Escape/Tab;关闭时摘除)。 */
  private dictHostKeyHandler: ((ev: KeyboardEvent) => void) | null = null
  /** document beforeinput 捕获守卫(按钮聚焦时拦截注入;关闭时摘除)。 */
  private dictBeforeInputHandler: ((ev: Event) => void) | null = null
  /** 上次布局的环境宽高(resize 时复位释义区滚动)。 */
  private dictLayoutW = 0
  private dictLayoutH = 0

  // ---------- #t204c1 目录面板状态 ----------

  /** #t204c1 目录桥;未注入 = null(目录视图/面板/语义一律不创建,shell-toc 走旧 onToc)。 */
  private readonly tocBridge: ReaderTocBridge | null
  /** 目录面板打开态;打开即模态(输入全给面板;背景吞掉)。 */
  private tocPanelOpen = false
  /** 打开面板时缓存的章节目录快照(每次 chapters() 读一次;打开期间不再变)。 */
  private tocChapters: readonly TocChapterSource[] = []
  /** 过滤/倒序/分页计算结果缓存(输入/倒序/加载变化时重算)。 */
  private tocRows: TocRow[] = []
  /** 过滤后可导航章数(头部计数/分页同源)。 */
  private tocTotal = 0
  /** 倒序态(localStorage 持久化;打开面板时读,切换时写)。 */
  private tocReversed = false
  /** 倒序状态持久化键(桥缺省 = TOC_REVERSED_KEY_DEFAULT)。 */
  private tocReversedKey = TOC_REVERSED_KEY_DEFAULT
  /** 搜索框当前值(原生 input 实时同步;空串 = 不过滤)。 */
  private tocQuery = ''
  /** 章节号输入框当前值(原生 input 实时同步)。 */
  private tocJumpValue = ''
  /** 提示/错误文案(toc-notice;跳转失败/当前章不可用/打开失败;空态文案另行派生)。 */
  private tocNotice: string | null = null
  /** 当前页码(1 起;过滤/倒序变化复位 1)。 */
  private tocPage = 1
  /** 已加载页数(加载更多递增;≥1)。 */
  private tocLoadedPages = 1
  /** 打开章节在飞(章自然下标;防重入:在飞期间重复激活忽略)。 */
  private tocLoadingChapter: number | null = null
  /** 打开章节代际:关面板/卸载递增,迟到完成作废(不关新面板/不改状态)。 */
  private tocOpenToken = 0
  /** 列表滚动偏移(px;布局内钳制;过滤/倒序/resize 复位 0)。 */
  private tocScrollTop = 0
  /** 面板按钮 press 跟踪(同按钮 pointerup 才激活;拖出即废)。 */
  private tocPress: { id: string; x0: number; y0: number; moved: boolean } | null = null
  /** 列表拖动滚动跟踪(超过 DRAG_SLOP 即滚动)。 */
  private tocDrag: { pointerId: number; startY: number; startScrollTop: number; moved: boolean } | null = null
  /** 遮罩关闭后吞掉随后的 pointerup/touchend(不落到背景场景)。 */
  private tocSwallowUp = false
  /** 目录面板本帧布局(绘制/命中/语义/原生字段规格同源);未打开 = null。 */
  private layoutToc: TocLayout | null = null
  /** 原生输入叠层(打开时创建;关闭/卸载移除)。 */
  private tocNativeLayer: NativeInputLayer | null = null
  /** 打开面板后需要聚焦搜索框一次。 */
  private tocNeedFocus = false
  /** 宿主 keydown 监听(Enter/Escape/Tab;关闭时摘除)。 */
  private tocHostKeyHandler: ((ev: KeyboardEvent) => void) | null = null
  /** document beforeinput 捕获守卫(按钮聚焦时拦截注入;关闭时摘除)。 */
  private tocBeforeInputHandler: ((ev: Event) => void) | null = null
  /** 上次布局的环境宽高(resize 时复位列表滚动)。 */
  private tocLayoutW = 0
  private tocLayoutH = 0

  constructor(options: ReaderShellOptions) {
    this.options = options
    this.bookName = options.bookName ?? ''
    this.bookPercentRaw = clampBookPercent(options.bookPercent ?? 0)
    this.pointerCoarse = options.pointerCoarse ?? false
    this.nightActive = options.nightActive ?? false
    this.moreStateUser = { ...(options.moreState ?? {}) }
    this.chromeVisible = options.initialChromeVisible ?? false
    this.tokens = resolveUiTheme(options.uiTheme)
    // 点按动作码 0(菜单)由壳层吞掉并切换 bars 显隐;其余原样转发。
    this.reader = new ReaderScene({
      ...options,
      onTapAction: (code) => {
        if (code === 0) {
          this.onCenterTapAction()
        } else {
          options.onTapAction?.(code)
        }
      },
    })
    if (options.settingsBridge) {
      const bridge = options.settingsBridge
      this.settingsPanel = new ReaderSettingsPanel({
        call: bridge.call,
        // #t201b9 原生输入叠层宿主透传(未注入时面板无原生字段,行为与 base 一致)。
        nativeHost: bridge.nativeHost,
        bookId: bridge.bookId,
        initialScope: bridge.initialScope,
        scopeStorageKey: bridge.scopeStorageKey,
        onScopeChange: bridge.onScopeChange,
        // 应用设置:转发内层 ReaderScene(保锚重排);load/乐观修改/重载/重置成功都会回调。
        onApply: (settings) => {
          this.reader.setSettings({
            fontSize: settings.fontSize,
            lineHeight: Math.round(settings.fontSize * settings.lineSpacing),
            paragraphSpacing: settings.paragraphSpacing,
            // #201b4 更多排版字段:同一 setSettings 调用下发(保锚重排路径不变)。
            letterSpacing: settings.letterSpacing,
            indent: settings.indent > 0,
            align: settings.align,
            titleMode: settings.titleMode,
            titleSize: settings.titleSize,
            compressPunctuation: settings.compressPunctuation,
            kinsoku: settings.kinsoku,
            // #204a 拼音注音开关:与中文简繁同批下发(showPinyin 是布局字段,走保锚重排)。
            showPinyin: settings.showPinyin,
            // #201b5 页面字段:左右边距(核心 padding 的 left/right 分量)+ 阅读亮度。
            // 边距变化走 setSettings 保锚重排;仅亮度变化时场景只重绘不跳锚。
            padding: { left: settings.padding.left, right: settings.padding.right },
            readerBrightness: settings.readerBrightness,
          })
          // #201b2 主题:themeToSceneTheme 把主题 id 解析成 RGBA(paper/text),
          // setReaderTheme 同锚重排并重建字形图集(与当前主题相同即 no-op)。
          this.reader.setReaderTheme(themeToSceneTheme(settings.theme, settings.customThemes))
          // #201b3a 字型:sans/serif 基础栈切换(与当前模式相同即 no-op;保锚重排)。
          this.reader.setReaderFontMode(settings.fontMode)
          // #201b6 自动滚动时长:设置变化即下发生效(运行中重新计时,暂停中改值也即时保存)。
          this.reader.setAutoScrollSeconds(settings.autoPageSeconds)
          // #204a 应用完成通知:传浅拷贝(外部不得改内部状态);异常隔离,不破坏设置应用。
          try {
            options.onSettingsApplied?.({ ...settings })
          } catch {
            // 回调异常吞掉:宿主通知失败不得影响已完成的设置下发。
          }
        },
        // #201b3a 自定义字体:应用到 GPU 阅读(FontFace 注册 + 保锚重排);false → 面板回退默认并提示。
        onApplyCustomFont: async ({ id, family, dataBase64 }) => this.reader.setReaderCustomFont(id, family, dataBase64),
        // #201b3a 清除自定义字体:场景回落基础栈(从无自定义 → no-op)。
        onClearCustomFont: () => this.reader.clearReaderCustomFont(),
        onStateChange: () => this.requestFrame(),
        onClosed: () => {
          // #201b6 关闭面板清除 settings 暂停原因(无其它暂停原因且非 userPaused 时自动恢复)。
          this.reader.setAutoScrollPause('settings', false)
          // 关闭后恢复壳层焦点到 shell-settings。
          this.focusId = 'shell-settings'
          this.requestFrame()
        },
        // #201b6 自动滚动接通:面板读场景自动滚动状态;按钮动作由壳层派发(start/resume 先关面板清 settings 暂停原因)。
        getAutoScrollStatus: () => this.reader.statePublic().autoScroll.status,
        onAutoScrollAction: (action) => this.handleAutoScrollAction(action),
        // #201b7 音色列表:桥注入 settingsBridge.ttsVoices(缺省 []);面板只做设置 UI,不调 speechSynthesis。
        getTtsVoices: () => bridge.ttsVoices ?? [],
      })
    }
    // #t202d 笔记桥:注入即加载既有划线/笔记(完成后 setAnnotations 映射,失败置 error 不阻塞阅读)。
    this.notesBridge = options.notesBridge ?? null
    if (this.notesBridge) this.loadNotes()
    // #t202e 书签桥:注入即加载书签列表(失败置 error 可重试,不阻塞阅读)。
    this.bookmarksBridge = options.bookmarksBridge ?? null
    if (this.bookmarksBridge) this.loadBookmarks()
    // #t203a 书内搜索桥:注入即持有(打开面板不发 RPC;无桥/缺 nativeHost 保持 onSearch 旧行为)。
    this.searchBridge = options.searchBridge ?? null
    // #t203c 词典桥:注入即持有(打开面板才拉规则/查询;无桥时查词按钮不出现,旧行为逐字不变)。
    this.dictBridge = options.dictBridge ?? null
    // #t204c1 目录桥:注入即持有(打开面板才读目录快照;无桥时 shell-toc 保持旧 onToc 行为)。
    this.tocBridge = options.tocBridge ?? null
    // #t203d1 朗读桥:注入即创建控制器(状态机/计划/游标/utterance 生命周期);
    // 无桥时 speech 恒 null,朗读条/speech-* 语义/焦点顺序逐字不变。
    this.speechBridge = options.speechBridge ?? null
    if (this.speechBridge) {
      this.speech = new SpeechController(this.speechBridge, {
        scene: {
          chapterSpeechSource: (chapterIndex) => this.reader.chapterSpeechSource(chapterIndex),
          setSpeechHighlight: (range) => this.reader.setSpeechHighlight(range),
          revealSpeechHighlight: () => this.reader.revealSpeechHighlight(),
          setAutoScrollPause: (reason, paused) => this.reader.setAutoScrollPause(reason, paused),
          // #t203d2b 跨章连续朗读:openChapter 重置自动滚动;控制器跨章前查 active,成功后恢复滚动会话并补 'tts' 暂停。
          isAutoScrollActive: () => this.reader.autoScrollState().status !== 'idle',
          startAutoScroll: () => this.reader.startAutoScroll(),
          currentAnchor: () => this.reader.currentAnchor(),
        },
        onSpeechChanged: () => this.requestFrame(),
        clearSpeechFocus: () => this.clearSpeechFocus(),
        // #t203d2b 跨章连续朗读:书序定位 + 章节打开(失败语义由控制器按 false/异常处理)。
        nextChapterIndex: (afterChapter) => {
          const order = this.options.order
          const i = order.indexOf(afterChapter)
          if (i < 0 || i >= order.length - 1) return null
          return order[i + 1]
        },
        openChapter: (chapterIndex) => this.reader.openChapter(chapterIndex),
      })
    }
  }

  // ---------- 生命周期 ----------

  mount(env: SceneEnv): void {
    this.env = env
    if (this.lastMode === null) {
      const mode = this.currentMode()
      this.lastMode = mode
      // rail 恒显;bars 跟随 initialChromeVisible(构造已置,这里仅纠正 rail)。
      if (mode === 'rail') this.chromeVisible = true
    }
    this.fonts = new FontManager()
    this.text = new UiTextRenderer(this.fonts, env.cache)
    this.reader.mount(env)
    this.semSig = ''
    env.requestFrame()
  }

  unmount(): void {
    this.settingsPanel?.dispose()
    // #t203d1 朗读清理:控制器销毁(cancel utterance、移除 voiceschanged 监听、token 作废);
    // 布局复位(reader.unmount 另清场景高亮与 'tts' 自动滚动暂停)。
    this.speech?.destroy()
    this.layoutSpeechBar = null
    this.layoutSpeechButtons.clear()
    this.layoutSpeechLabel = null
    this.layoutSpeechNotice = null
    this.layoutSpeechDismissLabelW = null
    this.layoutSpeechHint = null
    // #t216c 状态条清理:定时器作废、行与语义签名复位(节点随 registry 全删)。
    this.statusStack.dispose()
    this.statusRows = []
    this.statusSemSig = ''
    this.reader.unmount()
    for (const node of this.registry.all()) this.registry.remove(node.id)
    this.focusId = null
    this.moreOpen = false
    this.press = null
    this.layoutButtons.clear()
    this.layoutEntries.clear()
    this.layoutPanel = null
    this.layoutTitle = null
    this.layoutProgress = null
    // #t202b 动作条状态复位(在飞结果按代不符作废)。
    this.layoutSelectionBar = null
    this.layoutSelectionButtons.clear()
    this.layoutSelectionNotice = null
    this.selectionCopying = false
    this.selectionNotice = null
    this.selectionCopyGen++
    this.selectionSigSeen = null
    // #t202d 笔记清理:代际递增作废全部在飞回调;原生字段/宿主监听移除;状态复位。
    this.notesUnmounted = true
    this.notesGen++
    // #t202f 笔记面板清理:面板/滚动/press/drag/在飞标志/提示复位(迟到结算只认卸载守卫)。
    this.notesPanelOpen = false
    this.notesBusy = false
    this.notesJumping = false
    this.notesNotice = null
    this.notesScrollTop = 0
    this.notesPress = null
    this.notesDrag = null
    this.notesSwallowUp = false
    this.layoutNotes = null
    this.destroyEditorNativeLayer()
    this.noteEditorSnapshot = null
    this.noteEditorQuote = ''
    this.noteDraft = ''
    this.noteEditorError = false
    this.noteEditorSig = null
    this.noteEditorMode = 'create'
    this.noteEditId = null
    this.editorNeedFocus = false
    this.editorPress = null
    this.notesSaving = false
    this.notesSavingKind = null
    this.notesSavingSig = null
    this.layoutEditor = null
    // #t202e 书签清理:代际递增作废全部在飞回调;面板/滚动/press/drag/在飞标志复位。
    this.bookmarksUnmounted = true
    this.bookmarksGen++
    this.bookmarksPanelOpen = false
    this.bookmarksBusy = false
    this.bookmarksJumping = false
    this.bookmarksNotice = null
    this.bookmarksScrollTop = 0
    this.bookmarksPress = null
    this.bookmarksDrag = null
    this.layoutBookmarks = null
    // #t203a 搜索清理:代际递增作废全部在飞回调;面板/运行态复位;原生字段/监听移除。
    this.searchUnmounted = true
    this.searchToken++
    // #t203b 跳转代际同样作废在飞跳转(迟到完成不改状态、不留旧高亮)。
    this.searchJumpToken++
    this.searchPanelOpen = false
    this.resetSearchRunState()
    this.searchSwallowUp = false
    this.destroySearchNativeLayer()
    // #t203c 词典清理:代际递增作废全部在飞回调(迟到 resolve/reject 不触状态/不 pageerror);
    // 面板/运行态/复制在飞复位;原生字段/监听移除;布局清空。
    this.dictUnmounted = true
    this.dictToken++
    this.dictPanelOpen = false
    this.resetDictRunState()
    this.dictSwallowUp = false
    this.dictCopying = false
    this.dictCopyGen++
    this.destroyDictNativeLayer()
    this.layoutDict = null
    // #t204c1 目录清理:代际递增作废在飞打开(迟到完成不改状态/不关新面板);
    // 面板/滚动/press/drag/在飞/提示复位;原生字段/监听移除;布局清空。
    this.tocOpenToken++
    this.tocPanelOpen = false
    this.resetTocState()
    this.tocSwallowUp = false
    this.destroyTocNativeLayer()
    this.layoutToc = null
    this.env = null
    this.text = null
    this.fonts = null
    this.lastMode = null
    this.semSig = ''
  }

  isAnimating(): boolean {
    return this.reader.isAnimating()
  }

  /** 等内层场景排空(渲染器调度空闲);壳层绘制随帧一并完成。 */
  async flush(): Promise<void> {
    await this.reader.flush()
  }

  // ---------- 状态与外部设置 ----------

  /**
   * #204a 动态更新拼音表:转发内层 ReaderScene.setPinyinMap(归一 + 保锚重排)。
   * reader 未创建(构造早退等边角)时安全 no-op。
   */
  setPinyinMap(map: Record<string, string> | null | undefined): void {
    this.reader?.setPinyinMap(map)
  }

  statePublic(): ReaderShellStateView {
    const rs = this.reader.statePublic()
    const mode = this.currentMode()
    const chapterIndex = rs.anchor ? rs.anchor.chapterIndex : rs.start >= 0 ? rs.start : null
    const chapterTitle =
      chapterIndex === null ? '' : (rs.chapterGeometry.find((g) => g.index === chapterIndex)?.title ?? '')
    return {
      chromeMode: mode,
      chromeVisible: this.chromeVisibleNow(),
      moreOpen: this.moreOpen,
      title: readerBarTitle(this.bookName, chapterTitle, chapterIndex ?? 0),
      chapterIndex,
      bookPercent: this.bookPercentRaw,
      nightActive: this.nightActive,
      moreEntries: this.moreEntries(),
      settings: this.settingsPanel ? this.settingsPanel.view() : null,
      // #t202b 动作条实时视图(隐藏 = null)。
      selectionBar: this.selectionBarView(),
      // #t202d 笔记状态实时视图(未注入桥 = null)。
      notes: this.notesView(),
      bookmarks: this.bookmarksView(),
      // #t203a 书内搜索实时视图(未注入桥或缺 nativeHost = null)。
      search: this.searchView(),
      // #t203c 词典实时视图(未注入桥 = null)。
      dict: this.dictView(),
      // #t204c1 目录实时视图(未注入 tocBridge = null)。
      toc: this.tocView(),
      // #t203d1 朗读实时视图(未注入桥 = null)。
      // #t203d1-fix 合并布局视图(条隐藏 = layout null;只读验收/诊断出口)。
      speech: this.speech ? { ...this.speech.view(), layout: this.speechLayoutView() } : null,
      reader: rs,
    }
  }

  /**
   * #t203d1-fix 朗读条布局视图(statePublic().speech.layout;验收/诊断只读出口 —
   * 绘制/命中/语义走内部布局缓存,本视图为同源拷贝)。条隐藏 = null。
   */
  private speechLayoutView(): ReaderSpeechLayoutView | null {
    const bar = this.layoutSpeechBar
    if (!bar) return null
    const dismiss = this.layoutSpeechButtons.get('speech-dismiss')
    return {
      bounds: { x: bar.x, y: bar.y, width: bar.width, height: bar.height },
      dismissLabelWidth: this.layoutSpeechDismissLabelW,
      dismissTextWidth: dismiss ? dismiss.width - SPEECH_BTN_TEXT_INSET : null,
    }
  }

  /** bars 显隐切换(点按动作 0 或宿主调用);rail 模式恒显,置了也无效。 */
  setChromeVisible(visible: boolean): void {
    this.chromeVisible = visible
    if (!visible) this.moreOpen = false
    this.focusId = null
    this.requestFrame()
  }

  /** 触屏判定变化(宿主侧媒体查询/UA 探测后调用)。 */
  setPointerCoarse(coarse: boolean): void {
    this.pointerCoarse = coarse
    this.requestFrame()
  }

  /** 书名/进度更新。 */
  setBookInfo(info: { name?: string; percent?: number }): void {
    if (info.name !== undefined) this.bookName = info.name
    if (info.percent !== undefined) this.bookPercentRaw = clampBookPercent(info.percent)
    this.requestFrame()
  }

  /** more 面板状态增量更新(未给字段维持原推导)。 */
  setMoreState(partial: Partial<ReaderMoreState>): void {
    this.moreStateUser = { ...this.moreStateUser, ...partial }
    this.requestFrame()
  }

  setNightActive(active: boolean): void {
    this.nightActive = active
    this.requestFrame()
  }

  setUiTheme(theme: 'light' | 'sepia' | 'dark'): void {
    this.tokens = resolveUiTheme(theme)
    // #t202d 编辑器原生 textarea 样式随主题。
    this.nativeEditorLayer?.setTokens(this.tokens)
    // #t203a 搜索原生输入样式随主题。
    this.searchNativeLayer?.setTokens(this.tokens)
    // #t203c 词典原生输入样式随主题。
    this.dictNativeLayer?.setTokens(this.tokens)
    // #t204c1 目录原生输入样式随主题。
    this.tocNativeLayer?.setTokens(this.tokens)
    this.requestFrame()
  }

  // ---------- #t216c 状态条/提示 API(控制器/App 接线;句柄 setStatus/showToast 委托到这里) ----------

  /** 常驻状态(null = 清空;多条同显用 setStatuses)。 */
  setStatus(status: ReaderStatusSpec | null): void {
    this.statusStack.setStatus(status)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 常驻状态整批替换(章节错误/媒体回退/低对比/空章节可同显;顺序即布局顺序)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void {
    this.statusStack.setStatuses(specs)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 瞬时提示 toast(autoDismissMs 到期自动消失;新 toast 替换旧 toast;showReaderHint 走这里)。 */
  showToast(status: ReaderStatusSpec): void {
    this.statusStack.showToast(status)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 加载占位槽(gpu-text-reader 挂载期自绘「加载中…」;null = 清)。 */
  setLoading(status: ReaderStatusSpec | null): void {
    this.statusStack.setLoading(status)
    this.relayoutStatus()
    this.requestFrame()
  }

  /** 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null } {
    return this.statusStack.view()
  }

  /** 模态面板打开(设置/more/书签/笔记/搜索/词典/目录/编辑器)时状态条隐藏。 */
  private statusModalOpen(): boolean {
    return (
      (this.settingsPanel?.isOpen ?? false) ||
      this.moreOpen ||
      this.bookmarksPanelOpen ||
      this.notesPanelOpen ||
      this.searchPanelOpen ||
      this.dictPanelOpen ||
      this.tocPanelOpen ||
      this.noteEditorSnapshot !== null
    )
  }

  /** 状态条 insets:bars 顶/底条让位,rail 右侧让位;chrome 隐藏时顶底为 0。 */
  private statusInsets(): ReaderStatusInsets {
    if (this.currentMode() === 'rail') return { top: 0, bottom: 0, left: 0, right: RAIL_W }
    const visible = this.chromeVisibleNow()
    return { top: visible ? BAR_H : 0, bottom: visible ? BAR_H : 0, left: 0, right: 0 }
  }

  /** 状态行布局重算(绘制/命中/语义共用同一布局;模态打开 = 空行)。 */
  private relayoutStatus(): void {
    if (!this.env || this.statusModalOpen()) {
      this.statusRows = []
      return
    }
    const measure = makeReaderStatusMeasure(this.text ? (s: string) => this.text!.measure(s, STATUS_FONT) : null)
    this.statusRows = readerStatusRows(this.env.width, this.env.height, this.statusInsets(), this.statusStack.specs(), measure)
  }

  /** 激活动作按钮(行号 → spec.action.onActivate;禁用/忙碌不响应;异常隔离)。 */
  private activateStatusAction(rowIndex: number): void {
    const row = this.statusRows[rowIndex]
    const action = row?.spec.action
    if (!row?.action || !action || action.disabled === true || action.busy === true) return
    try {
      action.onActivate?.()
    } catch {
      /* 外部回调异常不影响壳层 */
    }
  }

  /** #t216c 状态条语义节点(独立签名同步;模态/隐藏 = 整组移除)。在 syncSemantics 之后调用。 */
  private syncStatusSemantics(): void {
    const nodes = this.statusRows.length > 0 ? readerStatusNodes(this.statusRows, this.focusId) : []
    const sig = JSON.stringify(nodes)
    if (sig === this.statusSemSig) return
    this.statusSemSig = sig
    this.registry.batch(() => {
      this.registry.removePrefix('reader-status')
      for (const n of nodes) this.registry.upsert(n)
    })
  }

  /** 打开 more 面板(幂等);bars 壳层隐藏时先显示壳层再打开。 */
  openMore(): void {
    if (this.moreOpen || this.bookmarksPanelOpen || this.notesPanelOpen || this.searchPanelOpen || this.dictPanelOpen || this.tocPanelOpen) return
    // bars 模式壳层隐藏时先显示:面板只画在可见 chrome 上,
    // 避免 chromeVisible=false + moreOpen=true 的死输入态(面板不可见、输入被吞)。
    if (this.currentMode() === 'bars') this.chromeVisible = true
    this.moreOpen = true
    this.focusId = null
    this.requestFrame()
  }

  /** 关闭 more 面板(幂等)。 */
  closeMore(): void {
    if (!this.moreOpen) return
    this.moreOpen = false
    // 同步清掉面板布局 rect:面板布局命中只在面板打开期间有效,
    // 不得让上一帧的旧矩形在下一帧前吞掉滚轮/点按(hitChromeBackdrop 在 moreOpen=false 时可达)。
    this.layoutPanel = null
    this.focusId = null
    this.requestFrame()
  }

  /** 打开设置面板(幂等):先关 more;bars 壳层隐藏时先显示,避免面板不可见的死输入态。 */
  private openSettings(): void {
    if (!this.settingsPanel || this.settingsPanel.isOpen) return
    if (this.moreOpen) this.closeMore()
    if (this.currentMode() === 'bars') this.chromeVisible = true
    // #201b6 设置面板打开期间暂停自动滚动(settings 为暂停原因之一;关闭时清除后自动恢复)。
    this.reader.setAutoScrollPause('settings', true)
    this.settingsPanel.open()
    this.requestFrame()
  }

  /** 关闭设置面板(幂等);实际关闭后面板回调恢复壳层焦点。 */
  private closeSettings(): void {
    this.settingsPanel?.close()
    this.requestFrame()
  }

  /**
   * #201b6 自动滚动动作(设置面板「操作」区按钮派发):
   * - start:以当前生效设置时长启动;先关面板(onClosed 清 settings 暂停原因)再 startAutoScroll;
   *   bars 模式隐藏壳层使阅读区最大化。
   * - pause:直接暂停(面板保持打开,settings 暂停原因仍在)。
   * - resume:先关面板(清 settings 暂停原因)再 resumeAutoScroll。
   */
  private handleAutoScrollAction(action: 'start' | 'pause' | 'resume'): void {
    if (action === 'pause') {
      this.reader.pauseAutoScroll()
      this.requestFrame()
      return
    }
    // 以当前生效设置为准(面板乐观值;start/resume 均先关面板——close → onClosed 清 settings 原因)。
    const seconds = this.settingsPanel ? this.settingsPanel.view().autoPageSeconds : undefined
    if (this.settingsPanel && this.settingsPanel.isOpen) this.closeSettings()
    if (action === 'start') {
      this.reader.startAutoScroll(seconds)
      // bars 模式隐藏壳层,阅读区最大化(rail 恒显,无需处理)。
      if (this.currentMode() === 'bars') this.setChromeVisible(false)
    } else {
      this.reader.resumeAutoScroll()
    }
    this.requestFrame()
  }

  // ---------- 输入 ----------

  onInput(ev: RenderInputEvent): void {
    // #t202e 遮罩关闭书签面板后:吞掉随后的 pointerup/touchend(不落到背景场景)。
    if (this.bookmarksSwallowUp) {
      this.bookmarksSwallowUp = false
      if (ev.type === 'pointerup' || ev.type === 'touchend') return
    }
    // #t203a 遮罩关闭搜索面板后:吞掉随后的 pointerup/touchend(不落到背景场景)。
    if (this.searchSwallowUp) {
      this.searchSwallowUp = false
      if (ev.type === 'pointerup' || ev.type === 'touchend') return
    }
    // #t203c 遮罩关闭词典面板后:吞掉随后的 pointerup/touchend(不落到背景场景)。
    if (this.dictSwallowUp) {
      this.dictSwallowUp = false
      if (ev.type === 'pointerup' || ev.type === 'touchend') return
    }
    // #t204c1 遮罩关闭目录面板后:吞掉随后的 pointerup/touchend(不落到背景场景)。
    if (this.tocSwallowUp) {
      this.tocSwallowUp = false
      if (ev.type === 'pointerup' || ev.type === 'touchend') return
    }
    // 设置面板打开:输入全给面板,背景 ReaderScene 不接收(touch* 也吞掉,激活走指针事件)。
    if (this.settingsPanel && this.settingsPanel.isOpen) {
      if (ev.type === 'pointerdown') this.settingsPanel.onPointerDown(ev)
      else if (ev.type === 'pointermove') this.settingsPanel.onPointerMove(ev)
      else if (ev.type === 'pointerup') this.settingsPanel.onPointerUp(ev)
      else if (ev.type === 'wheel') this.settingsPanel.onWheel(ev)
      else if (ev.type === 'keydown') this.settingsPanel.handleKey(ev)
      return
    }
    // #t202e 书签面板打开:输入全给面板(模态;touch* 也吞掉,激活走指针事件)。
    if (this.bookmarksPanelOpen) {
      this.onBookmarksInput(ev)
      return
    }
    // #t203a 搜索面板打开:输入全给面板(模态;touch* 也吞掉,激活走指针事件)。
    if (this.searchPanelOpen) {
      this.onSearchInput(ev)
      return
    }
    // #t203c 词典面板打开:输入全给面板(模态;touch* 也吞掉,激活走指针事件)。
    if (this.dictPanelOpen) {
      this.onDictInput(ev)
      return
    }
    // #t204c1 目录面板打开:输入全给面板(模态;touch* 也吞掉,激活走指针事件)。
    if (this.tocPanelOpen) {
      this.onTocInput(ev)
      return
    }
    // #t202f 笔记面板打开:输入全给面板(模态;touch* 也吞掉,激活走指针事件)。
    if (this.notesSwallowUp) {
      this.notesSwallowUp = false
      if (ev.type === 'pointerup' || ev.type === 'touchend') return
    }
    // #t202g edit 编辑器打开时输入归编辑器(模态盖面板);create 模式两态互斥,零影响。
    if (this.notesPanelOpen && this.noteEditorSnapshot === null) {
      this.onNotesInput(ev)
      return
    }
    // #t202d 笔记编辑器打开:输入全给编辑器(模态;textarea 文字输入走原生事件,
    // 这里只接壳层指针/滚轮/键盘,按钮激活与滚动都按编辑器口径处理)。
    if (this.noteEditorSnapshot !== null) {
      this.onEditorInput(ev)
      return
    }
    switch (ev.type) {
      case 'pointerdown':
        this.onPointerDown(ev)
        return
      case 'pointermove':
        this.onPointerMove(ev)
        return
      case 'pointerup':
        this.onPointerUp(ev)
        return
      case 'wheel':
        // #t202b 动作条命中优先于 chrome:吞掉(不滚动、不给 ReaderScene)。
        if (this.selectionBarVisible() && this.hitSelectionBar(ev.x, ev.y)) return
        // #t216c 状态条命中:吞掉(不滚动正文)。
        if (this.statusRows.length > 0 && readerStatusHit(this.statusRows, ev.x, ev.y)) return
        if (this.moreOpen || (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y))) return
        this.reader.onInput(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        // 触摸只做「命中壳层则吞掉」;激活走 pointer 事件,避免双触发。
        // #t202b 动作条命中同样吞掉(动作条优先于 chrome)。
        if (this.selectionBarVisible() && this.hitSelectionBar(ev.x, ev.y)) return
        // #t216c 状态条命中同样吞掉。
        if (this.statusRows.length > 0 && readerStatusHit(this.statusRows, ev.x, ev.y)) return
        if (this.moreOpen || (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y))) return
        this.reader.onInput(ev)
        return
      case 'keydown':
        this.onKeyDown(ev)
        return
      default:
        this.reader.onInput(ev)
    }
  }

  /** 纯状态判定(无副作用):壳层已消费的输入返回 true,供宿主 preventDefault。 */
  onInputPrevent(ev: RenderInputEvent): boolean {
    // 设置面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.settingsPanel && this.settingsPanel.isOpen) return true
    // #t202e 书签面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.bookmarksPanelOpen) return true
    // #t203a 搜索面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.searchPanelOpen) return true
    // #t203c 词典面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.dictPanelOpen) return true
    // #t204c1 目录面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.tocPanelOpen) return true
    // #t202f 笔记面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.notesPanelOpen) return true
    // #t202d 笔记编辑器打开:全部 prevent(模态;Escape/Tab/Enter 由编辑器分支处理)。
    if (this.noteEditorSnapshot !== null) return true
    if (ev.type === 'keydown') {
      if (ev.key === 'Escape' && this.moreOpen) return true
      if (ev.key === 'Tab' && this.focusableButtons().length > 0) return true
      if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) return true
      return this.reader.onInputPrevent?.(ev) ?? false
    }
    if (this.moreOpen) return true
    // #t202b 动作条命中:吞掉 pointer/wheel/touch(避免宿主默认如拖动选中文本干扰)。
    if (this.selectionBarVisible() && this.hitSelectionBar(ev.x, ev.y)) return true
    // #t216c 状态条命中:吞掉(条上滚动/点按不给正文)。
    if (this.statusRows.length > 0 && readerStatusHit(this.statusRows, ev.x, ev.y)) return true
    if (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y)) return true
    return this.reader.onInputPrevent?.(ev) ?? false
  }

  private onPointerDown(ev: RenderInputEvent): void {
    const x = ev.x
    const y = ev.y
    if (this.moreOpen) {
      const hit = this.hitEntry(x, y)
      if (hit) {
        this.press = { id: hit, x0: x, y0: y, moved: false }
        return
      }
      // 面板内任意位置(含内边距/条目间空白)点击:消费事件,面板保持打开。
      if (this.layoutPanel && this.rectHit(this.layoutPanel, x, y)) {
        this.press = null
        return
      }
      // 面板打开时点击面板外 = 关面板;事件一律吞掉。
      this.closeMore()
      return
    }
    // #t202b 动作条命中(优先级 chrome/背景之上):按钮 → press 跟踪(同按钮释放才激活);
    // 条背景 → 吞掉事件且不清选区。不透传 ReaderScene(避免 tap 清选区)。
    if (this.selectionBarVisible()) {
      const selHit = this.hitSelectionBar(x, y)
      if (selHit) {
        this.press = selHit === 'selection-bar' ? null : { id: selHit, x0: x, y0: y, moved: false }
        return
      }
    }
    // #t203d1 朗读条命中(优先级动作条之后、chrome 之前):按钮 → press 跟踪;
    // 条背景 → 吞掉事件(不翻页、不触发九宫格、不清选区、不透传内容)。
    if (this.speechBarVisible()) {
      const spHit = this.hitSpeechBar(x, y)
      if (spHit) {
        this.press = spHit === 'speech-bar' ? null : { id: spHit, x0: x, y0: y, moved: false }
        return
      }
    }
    // #t216c 状态条命中(内容之上、chrome 判定之前;与 chrome 显隐无关):
    // 动作按钮 → press 跟踪(同按钮释放才激活);条背景 → 吞掉(不触发九宫格、不清选区)。
    if (this.statusRows.length > 0) {
      const stHit = readerStatusHit(this.statusRows, x, y)
      if (stHit) {
        this.press = stHit.part === 'action' ? { id: readerStatusNodeIds(stHit.rowIndex).action, x0: x, y0: y, moved: false } : null
        return
      }
    }
    if (!this.chromeVisibleNow()) {
      this.press = null
      this.reader.onInput(ev)
      return
    }
    const button = this.hitButton(x, y)
    if (button) {
      this.press = { id: button, x0: x, y0: y, moved: false }
      return
    }
    if (this.hitChromeBackdrop(x, y)) {
      // 命中条/rail/面板底色:吞掉,不给 ReaderScene(避免误触九宫格点按)。
      this.press = null
      return
    }
    this.press = null
    this.reader.onInput(ev)
  }

  private onPointerMove(ev: RenderInputEvent): void {
    if (this.press) {
      const dx = ev.x - this.press.x0
      const dy = ev.y - this.press.y0
      if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) this.press.moved = true
      return
    }
    this.reader.onInput(ev)
  }

  private onPointerUp(ev: RenderInputEvent): void {
    const press = this.press
    this.press = null
    if (!press) {
      // 未按在壳层控件上:保持转发语义(pointerup 也转发,ReaderScene 自己判 tap)。
      if (this.moreOpen) return
      // #t202b pointerup 落在动作条(背景或按钮)上:吞掉,不走 tap 清选区。
      if (this.selectionBarVisible() && this.hitSelectionBar(ev.x, ev.y)) return
      // #t203d1 pointerup 落在朗读条(背景或按钮)上:吞掉,不走 tap 清选区/翻页。
      if (this.speechBarVisible() && this.hitSpeechBar(ev.x, ev.y)) return
      // #t216c pointerup 落在状态条(背景或按钮)上:吞掉,不走 tap 触发九宫格。
      if (this.statusRows.length > 0 && readerStatusHit(this.statusRows, ev.x, ev.y)) return
      if (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y)) return
      this.reader.onInput(ev)
      return
    }
    if (press.moved) return // 拖动不误触。
    if (this.hitAt(press.id, ev.x, ev.y) === null) return // 释放点不在原控件上。
    this.activate(press.id)
  }

  private onKeyDown(ev: RenderInputEvent & { type: 'keydown' }): void {
    // #t202d 笔记编辑器打开:keydown 全给编辑器(Escape=取消,Tab=焦点循环,Enter/空格=激活聚焦按钮)。
    if (this.noteEditorSnapshot !== null) {
      this.handleEditorKey(ev)
      return
    }
    // #t203a 搜索面板打开:keydown 全给面板(Escape=关,Tab=循环,Enter/空格=激活聚焦按钮)。
    if (this.searchPanelOpen) {
      this.handleSearchKey(ev)
      return
    }
    // #t203c 词典面板打开:keydown 全给面板(Escape=关,Tab=循环,Enter/空格=激活聚焦按钮)。
    if (this.dictPanelOpen) {
      this.handleDictKey(ev)
      return
    }
    // #t204c1 目录面板打开:keydown 全给面板(Escape=关,Tab=循环,Enter/空格=激活聚焦按钮;
    // 章节号输入聚焦时 Enter=跳转,由宿主 keydown 处理)。
    if (this.tocPanelOpen) {
      this.handleTocKey(ev)
      return
    }
    if (ev.key === 'Escape') {
      if (this.moreOpen) {
        this.closeMore()
        return
      }
      // #t203d1 无模态时 Escape:朗读 active → 停止;否则 notice 条可见 → 清 notice 隐藏条;
      // 均 return(不把 Escape 转发给 reader);无朗读时照旧转发(旧行为)。
      if (this.speech) {
        const sv = this.speech.view()
        if (sv.status !== 'idle') {
          this.speech.stop()
          // #t203d1 停止后焦点归位画布(activeElement 不落 body,画布键盘路径不断)。
          this.focusCanvas()
          this.requestFrame()
          return
        }
        if (sv.notice !== null) {
          this.speech.dismissNotice()
          this.focusCanvas()
          this.requestFrame()
          return
        }
      }
      this.reader.onInput(ev)
      return
    }
    if (ev.key === 'Tab') {
      const list = this.focusableButtons()
      if (list.length === 0) {
        this.reader.onInput(ev)
        return
      }
      const idx = this.focusId !== null ? list.indexOf(this.focusId) : -1
      const next = ev.shiftKey ? (idx <= 0 ? list.length - 1 : idx - 1) : (idx + 1) % list.length
      this.focusId = list[next]
      this.requestFrame()
      return
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
      this.activate(this.focusId)
      return
    }
    this.reader.onInput(ev)
  }

  // ---------- 激活与动作 ----------

  private activate(id: string): void {
    // #t216c 状态条动作按钮(reader-status-action*):激活外部回调(异常隔离在 activateStatusAction)。
    const stRow = readerStatusActionRowId(id)
    if (stRow >= 0) {
      this.activateStatusAction(stRow)
      return
    }
    switch (id) {
      case 'shell-back':
        this.options.onBack?.()
        return
      case 'shell-search':
        // #t203a 有搜索桥(且 nativeHost 存在):打开 GPU 搜索面板;无桥:只打事件(旧行为不变)。
        if (this.searchAvailable()) this.openSearchPanel()
        else this.options.onSearch?.()
        return
      case 'shell-toc':
        // #t204c1 有目录桥:打开 GPU 目录面板;无桥:只打事件(旧行为不变)。
        if (this.tocBridge) this.openTocPanel()
        else this.options.onToc?.()
        return
      case 'shell-settings':
        // 有设置桥:打开 GPU 绘制设置面板;无桥:只打事件(t201a 行为不变)。
        if (this.settingsPanel) this.openSettings()
        else this.options.onOpenSettings?.()
        return
      case 'shell-night':
        this.options.onNightToggle?.()
        return
      case 'shell-fullscreen':
        this.options.onFullscreen?.()
        return
      case 'shell-more':
        if (this.moreOpen) this.closeMore()
        else this.openMore()
        return
      case 'selection-copy':
        // #t202b 复制:文本取激活瞬间的选区;在飞时重复触发忽略。
        this.activateSelectionCopy()
        return
      case 'selection-dict':
        // #t203c 查词:捕获选区文本打开词典面板(无桥/nativeHost 缺失时按钮已禁用)。
        if (this.dictAvailable()) this.openDictPanel()
        return
      case 'selection-underline':
        // #t202d 划线:直接 saveNote 落盘(无编辑器);在飞/跨章/无选区时按钮已禁用。
        this.activateSelectionUnderline()
        return
      case 'selection-note':
        // #t202d 笔记:打开笔记编辑器(捕获选区快照;nativeHost 缺失时按钮已禁用)。
        this.openNoteEditor()
        return
      case 'selection-close':
        // #t202b 取消:清选区并复位动作条状态与焦点。
        this.activateSelectionClose()
        return
      // #t203d1 朗读条按钮(可见且未禁用才会被命中/聚焦;控制器自带边界守卫)。
      case 'speech-prev':
        this.speech?.prevSegment()
        this.requestFrame()
        return
      case 'speech-toggle':
        this.speech?.toggle()
        this.requestFrame()
        return
      case 'speech-next':
        this.speech?.nextSegment()
        this.requestFrame()
        return
      case 'speech-stop':
        this.speech?.stop()
        this.requestFrame()
        return
      case 'speech-dismiss':
        this.speech?.dismissNotice()
        this.requestFrame()
        return
      default:
        break
    }
    if (id.startsWith('shell-more-')) {
      const action = id.slice('shell-more-'.length) as ReaderMoreAction
      const entry = this.moreEntries().find((e) => e.action === action)
      if (!entry || entry.disabled) return // 禁用条目:不响应、不关面板。
      // #t202e 书签桥注入时:bookmark/bookmarks 由壳层内部处理(先关 more 面板再执行);
      // 其余条目仍走 onMoreAction(t201a/t202 行为不变)。
      if (this.bookmarksBridge && action === 'bookmark') {
        this.closeMore()
        this.toggleBookmark()
        return
      }
      if (this.bookmarksBridge && action === 'bookmarks') {
        this.closeMore()
        this.openBookmarksPanel()
        return
      }
      // #t202f 笔记桥注入时:notes 由壳层内部处理(先关 more 面板再开面板);
      // 无桥保持旧行为(onMoreAction('notes') 照发)。
      if (this.notesBridge && action === 'notes') {
        this.closeMore()
        this.openNotesPanel()
        return
      }
      // #t203d1 朗读桥注入时:speech/speech-stop 由壳层内控制器处理(先关面板再执行);
      // 无桥保持旧行为(onMoreAction 照发)。
      if (this.speech && action === 'speech') {
        this.closeMore()
        const sv = this.speech.view()
        if (sv.status === 'idle') this.speech.start()
        else if (sv.status === 'speaking') this.speech.pause()
        else this.speech.resume()
        this.requestFrame()
        return
      }
      if (this.speech && action === 'speech-stop') {
        this.closeMore()
        this.speech.stop()
        this.requestFrame()
        return
      }
      this.options.onMoreAction?.(entry.action)
      this.closeMore()
    }
  }

  /** 九宫格点按动作 0:bars 模式切换壳层显隐;rail 恒显,吞掉。 */
  private onCenterTapAction(): void {
    if (this.currentMode() === 'bars') this.setChromeVisible(!this.chromeVisible)
  }

  // ---------- 命中测试(与绘制共用同一布局) ----------

  private hitAt(id: string, x: number, y: number): string | null {
    // #t216c 状态条动作按钮:与布局同源的矩形判定(释放点不在按钮上 = 不激活)。
    const stRow = readerStatusActionRowId(id)
    if (stRow >= 0) {
      const rect = this.statusRows[stRow]?.action ?? null
      return rect && this.rectHit(rect, x, y) ? id : null
    }
    const rect =
      this.layoutButtons.get(id) ??
      this.layoutEntries.get(id) ??
      this.layoutSelectionButtons.get(id) ??
      this.layoutSpeechButtons.get(id)
    if (rect && x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    return null
  }

  private hitButton(x: number, y: number): string | null {
    for (const [id, rect] of this.layoutButtons) {
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    }
    return null
  }

  private hitEntry(x: number, y: number): string | null {
    for (const [id, rect] of this.layoutEntries) {
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    }
    return null
  }

  /** #t202b 动作条命中:按钮 id / 条背景('selection-bar')/ null(未命中或隐藏)。 */
  private hitSelectionBar(x: number, y: number): string | null {
    if (!this.layoutSelectionBar || !this.rectHit(this.layoutSelectionBar, x, y)) return null
    for (const [id, rect] of this.layoutSelectionButtons) {
      if (this.rectHit(rect, x, y)) return id
    }
    return 'selection-bar'
  }

  /** 条/rail/面板底色区(命中即吞,不触发九宫格)。 */
  private hitChromeBackdrop(x: number, y: number): boolean {
    // 面板底色区只在面板打开期间有效:调用点均在 moreOpen=false 时才走到这里,
    // 无此守卫时残留的 layoutPanel 旧矩形会在下一帧前吞掉输入(面板已关,矩形未清)。
    if (this.moreOpen && this.layoutPanel && this.rectHit(this.layoutPanel, x, y)) return true
    const mode = this.currentMode()
    if (mode === 'bars') return y < BAR_H || y >= this.envHeight() - BAR_H
    return x >= this.envWidth() - RAIL_W
  }

  private envWidth(): number {
    return this.env?.width ?? 0
  }
  private envHeight(): number {
    return this.env?.height ?? 0
  }

  private rectHit(r: SemanticRect, x: number, y: number): boolean {
    return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
  }

  /**
   * Tab 循环集:当前可见且未禁用的壳层按钮 + 动作条按钮(按卡片固定顺序)。
   * chrome 隐藏时列表只剩动作条按钮(第一个 = selection-copy);
   * 复制在飞(disabled)时复制按钮不进循环。
   */
  private focusableButtons(): string[] {
    // #t202e 书签面板打开:Tab 循环只有面板内按钮(关闭/重试/可见行跳转+删除;不落背景)。
    if (this.bookmarksPanelOpen) return this.bookmarksFocusable()
    // #t203a 搜索面板打开:Tab 循环只有面板控件(关闭/搜索/停止/继续;输入框是原生焦点,
    // 循环经 cycleSearchFocus 以 null 表示,不落背景)。
    if (this.searchPanelOpen) return this.searchFocusable()
    // #t203c 词典面板打开:Tab 循环只有面板控件(关闭/查询/标签/复制/打开/重试;
    // 输入框是原生焦点,循环经 cycleDictFocus 以 null 表示,不落背景)。
    if (this.dictPanelOpen) return this.dictFocusable()
    // #t204c1 目录面板打开:Tab 循环只有面板控件(关闭/倒序/当前章/跳转/可见行/加载更多;
    // 两个输入框是原生焦点,循环经 cycleTocFocus 以哨兵 toc-query/toc-jump-input 表示,不落背景)。
    if (this.tocPanelOpen) return this.tocFocusable()
    // #t202f 笔记面板打开:Tab 循环只有面板内按钮(关闭/重试/可见行跳转+删除;不落背景)。
    // #t202g edit 编辑器打开时 Tab 循环归编辑器(取消/保存两按钮)。
    if (this.notesPanelOpen && this.noteEditorSnapshot === null) return this.notesFocusable()
    // #t202d 编辑器打开:只有取消/保存两按钮进循环(textarea 是原生焦点,不进 GPU 循环);
    // 保存在飞时取消按钮也不进循环(与复制在飞同口径)。
    if (this.noteEditorSnapshot !== null) {
      return this.notesSaving ? [] : ['note-editor-cancel', 'note-editor-save']
    }
    const list: string[] = []
    if (this.chromeVisibleNow()) {
      list.push(
        ...(this.currentMode() === 'bars'
          ? ['shell-back', 'shell-search', 'shell-more', 'shell-toc', 'shell-settings']
          : ['shell-back', 'shell-toc', 'shell-search', 'shell-settings', 'shell-night', 'shell-fullscreen', 'shell-more']),
      )
    }
    // #t203d1 朗读条按钮:可见且未禁用才进循环(chrome 之后、动作条之前;顺序 prev/toggle/next/stop/dismiss)。
    if (this.speechBarVisible()) {
      for (const b of this.speechBarButtons()) if (!b.disabled) list.push(b.id)
    }
    // #t202b 动作条按钮:可见且未禁用才进循环。
    if (this.selectionBarVisible()) {
      if (!this.selectionCopying) list.push('selection-copy')
      // #t203c 查词按钮(仅注入 dictBridge 且有 nativeHost 时存在;复制在飞不禁查词)。
      if (this.dictAvailable()) list.push('selection-dict')
      // #t202d 划线/笔记按钮(仅注入 notesBridge 时存在)。
      if (this.notesActionEnabled('underline')) list.push('selection-underline')
      if (this.notesActionEnabled('note')) list.push('selection-note')
      list.push('selection-close')
    }
    // #t216c 状态条动作按钮:可见且未禁用/未忙碌才进循环(排最后,不打乱既有顺序)。
    list.push(...readerStatusFocusIds(this.statusRows))
    return list
  }

  // ---------- 绘制 ----------

  private requestFrame(): void {
    this.env?.requestFrame()
  }

  private currentMode(): 'bars' | 'rail' {
    return usesReaderBarChrome({ coarsePointer: this.pointerCoarse, viewportWidth: this.envWidth() })
      ? 'bars'
      : 'rail'
  }

  private chromeVisibleNow(): boolean {
    return this.currentMode() === 'rail' ? true : this.chromeVisible
  }

  /** 每帧:先画内层 ReaderScene,再叠壳层(条/rail/面板),最后同步语义节点。 */
  draw(env: SceneEnv, dtMs: number): void {
    // 渲染器每帧传新 env(尺寸随宿主变化);壳层尺寸判定一律用最新一帧的 env。
    this.env = env
    // 模式切换:进 bars 隐藏壳层(首点/点按出现),进 rail 恒显。
    const mode = this.currentMode()
    if (this.lastMode !== null && mode !== this.lastMode) {
      this.chromeVisible = mode === 'rail'
      this.moreOpen = false
      // 模式切换强制关闭设置面板(close() 的 onClosed 会恢复 shell-settings 焦点,
      // 随后统一清掉,避免残留状态)。
      this.settingsPanel?.close()
      // #t202e 模式切换强制关闭书签面板(滚动/press/drag 复位,防旧几何残留)。
      this.bookmarksPanelOpen = false
      this.bookmarksScrollTop = 0
      this.bookmarksPress = null
      this.bookmarksDrag = null
      // #t203a 模式切换强制关闭搜索面板(运行态复位;原生层随 syncSearchNativeLayer 移除)。
      this.searchPanelOpen = false
      this.searchToken++
      // #t203b-fix 模式切换强制关面板同样作废在飞搜索跳转(searchJumpPending 保持原状,
      // 避免过期清理误伤新跳转;迟到完成走 activateSearchResultRow 的 token 失配分支)。
      this.searchJumpToken++
      this.resetSearchRunState()
      this.searchSwallowUp = false
      // #t203c 模式切换强制关闭词典面板(在飞规则/查询作废,运行态复位)。
      this.dictPanelOpen = false
      this.dictToken++
      this.resetDictRunState()
      this.dictSwallowUp = false
      // #t202f 模式切换强制关闭笔记面板(同口径复位)。
      // #t202g edit 编辑器仍开着一并清理(面板强制关闭也是面板关闭的一种)。
      this.cleanupEditEditorState()
      this.notesPanelOpen = false
      this.notesScrollTop = 0
      this.notesPress = null
      this.notesDrag = null
      this.notesSwallowUp = false
      this.focusId = null
    }
    this.lastMode = mode

    // DOM 正文层与壳层覆盖层的关系:任何模态面板/选中动作条/朗读条/状态条打开时,
    // 正文整帧切回 WebGL 字形图集(DOM 文字在画布之上,否则会盖住这些 WebGL 面板/遮罩);
    // 正常阅读帧用 DOM 正文,并裁剪掉顶/底条与右侧 rail 区域,避免文字浮在条上。
    this.reader.setDomBodyBlocked(
      this.moreOpen ||
        (this.settingsPanel !== null && this.settingsPanel.isOpen) ||
        this.notesPanelOpen ||
        this.bookmarksPanelOpen ||
        this.searchPanelOpen ||
        this.dictPanelOpen ||
        this.tocPanelOpen ||
        this.noteEditorSnapshot !== null ||
        this.selectionSnapshot() !== null ||
        this.computeSpeechBarLayout() !== null ||
        this.statusRows.length > 0,
    )
    const W = env.width
    const H = env.height
    let bodyClip: DomTextClip = { x: 0, y: 0, width: W, height: H }
    if (mode === 'rail') {
      bodyClip = { x: 0, y: 0, width: Math.max(0, W - RAIL_W), height: H }
    } else if (this.chromeVisibleNow()) {
      bodyClip = { x: 0, y: BAR_H, width: W, height: Math.max(0, H - BAR_H * 2) }
    }
    this.reader.setDomBodyClip(bodyClip)

    this.reader.draw(env, dtMs)

    this.layoutButtons.clear()
    this.layoutEntries.clear()
    this.layoutPanel = null
    this.layoutTitle = null
    this.layoutProgress = null
    this.layoutSelectionBar = null
    this.layoutSelectionButtons.clear()
    this.layoutSelectionNotice = null
    // #t203d1 朗读条布局复位(drawSpeechBar 重建;隐藏 = null)。
    this.layoutSpeechBar = null
    this.layoutSpeechButtons.clear()
    this.layoutSpeechLabel = null
    this.layoutSpeechNotice = null
    this.layoutSpeechDismissLabelW = null
    this.layoutSpeechHint = null
    this.layoutEditor = null
    this.layoutBookmarks = null
    this.layoutNotes = null
    this.layoutSearch = null
    this.layoutDict = null
    this.layoutToc = null

    // #t202b 选区变化检测:变化/清除时清 notice、作废在飞结果(选区身份按端点+文本)。
    this.syncSelectionChange()

    if (this.chromeVisibleNow()) {
      this.drawChrome(env, mode)
    }
    if (this.moreOpen && this.chromeVisibleNow()) {
      this.drawPanel(env)
    }
    // #t216c 状态条:画在正文/chrome 之上、模态面板之下(面板打开时 relayoutStatus 回空行=隐藏)。
    this.relayoutStatus()
    if (this.statusRows.length > 0 && this.text) {
      drawReaderStatusRows(env, this.statusRows, this.text)
    }
    // 设置面板(#201b1):模态,盖在壳层/正文之上;面板打开时输入全给面板。
    if (this.settingsPanel && this.settingsPanel.isOpen) {
      this.settingsPanel.draw(env, this.tokens, this.text)
    }
    // #t203d1 朗读条:画在正文/选区高亮之上、模态面板之下;与选区动作条重叠时动作条优先。
    this.drawSpeechBar(env)
    // #t202b 选区动作条:画在正文/选区高亮之上;设置/more 面板打开时隐藏。
    this.drawSelectionBar(env)
    // #t202d 笔记编辑器:模态,画在正文/动作条之上(编辑器打开时动作条隐藏,不重叠)。
    this.drawNoteEditor(env)
    // #t202e 书签面板:模态,画在最上层(打开时动作条/more 已隐藏,不重叠)。
    this.drawBookmarksPanel(env)
    // #t202f 笔记面板:模态,画在最上层(打开时动作条/more 已隐藏,不重叠)。
    this.drawNotesPanel(env)
    // #t203a 搜索面板:模态,画在最上层(打开时动作条/more/设置已隐藏,不重叠)。
    this.drawSearchPanel(env)
    // #t203c 词典面板:模态,画在最上层(打开时动作条/more/设置/搜索已隐藏,不重叠)。
    this.drawDictPanel(env)
    // #t204c1 目录面板:模态,画在最上层(打开时动作条/more/设置/搜索/词典已隐藏,不重叠)。
    this.drawTocPanel(env)
    this.text?.flushQuads(env)
    // #t202d 原生 textarea 叠层:字段规格与几何同绘制同源(文字绘制之后)。
    this.syncEditorNativeLayer()
    // #t203a 搜索原生输入叠层:字段规格与 GPU 输入框几何同源(文字绘制之后)。
    this.syncSearchNativeLayer()
    // #t203c 词典原生输入叠层:字段规格与 GPU 输入框几何同源(文字绘制之后)。
    this.syncDictNativeLayer()
    // #t204c1 目录原生输入叠层:两个字段规格与 GPU 输入框几何同源(文字绘制之后)。
    this.syncTocNativeLayer()
    // #t202b 焦点清理:原控件消失(隐藏/禁用)时清 focusId,不残留 selection-* 焦点。
    this.syncSelectionFocus()
    // #t203c-fix 焦点自愈:词典面板聚焦控件消失/禁用时清 focusId,不残留悬空焦点(与动作条同口径)。
    this.syncDictFocus()
    // #t203d1 焦点自愈:朗读条隐藏/按钮消失或禁用时清 focusId,不残留悬空 speech-* 焦点。
    this.syncSpeechFocus()
    this.syncSemantics(mode)
    // #t216c 状态条语义节点(syncSemantics 之后独立同步;模态/隐藏 = 整组移除)。
    this.syncStatusSemantics()
  }

  private drawChrome(env: SceneEnv, mode: 'bars' | 'rail'): void {
    const tokens = this.tokens
    const W = env.width
    const H = env.height
    const barBg = rgba(tokens.paper2)
    const barLine = rgba(tokens.line)
    if (mode === 'bars') {
      // 顶条与底条。
      env.draw.rect(0, 0, W, BAR_H, barBg)
      env.draw.line(0, BAR_H - 1, W, BAR_H - 1, 1, barLine)
      env.draw.rect(0, H - BAR_H, W, BAR_H, barBg)
      env.draw.line(0, H - BAR_H, W, H - BAR_H, 1, barLine)
      // 顶条:返回 / 搜索 / 更多 + 标题。
      this.layoutButtons.set('shell-back', { x: 4, y: 2, width: BTN, height: BTN })
      this.layoutButtons.set('shell-search', { x: 52, y: 2, width: BTN, height: BTN })
      this.layoutButtons.set('shell-more', { x: W - 48, y: 2, width: BTN, height: BTN })
      this.drawButton(env, 'shell-back', tokens)
      this.drawButton(env, 'shell-search', tokens)
      this.drawButton(env, 'shell-more', tokens)
      this.drawTitle(env, tokens, W)
      // 底条:目录 / 设置 + 全书进度。
      this.layoutButtons.set('shell-toc', { x: 4, y: H - 46, width: BTN, height: BTN })
      this.layoutButtons.set('shell-settings', { x: 52, y: H - 46, width: BTN, height: BTN })
      this.drawButton(env, 'shell-toc', tokens)
      this.drawButton(env, 'shell-settings', tokens)
      this.drawProgress(env, tokens, W, H)
    } else {
      // rail:右侧竖条,自上而下 返回/目录/搜索/设置/夜间/全屏/更多。
      env.draw.rect(W - RAIL_W, 0, RAIL_W, H, barBg)
      env.draw.line(W - RAIL_W, 0, W - RAIL_W, H, 1, barLine)
      const railIds: ShellButtonId[] = [
        'shell-back',
        'shell-toc',
        'shell-search',
        'shell-settings',
        'shell-night',
        'shell-fullscreen',
        'shell-more',
      ]
      const bx = W - RAIL_W + (RAIL_W - BTN) / 2
      railIds.forEach((id, i) => {
        const rect = { x: bx, y: 8 + i * RAIL_STEP, width: BTN, height: BTN }
        this.layoutButtons.set(id, rect)
        this.drawButton(env, id, tokens)
      })
    }
  }

  private drawButton(env: SceneEnv, id: ShellButtonId, tokens: UiTokens): void {
    const rect = this.layoutButtons.get(id)
    if (!rect) return
    const cx = rect.x + rect.width / 2
    const cy = rect.y + rect.height / 2
    if (this.focusId === id) {
      env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      env.draw.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(tokens.paper2))
    }
    this.drawIcon(env, id, cx, cy, tokens)
  }

  /** 极简线稿图标(原语只有 rect/roundRect/line,无弧线)。 */
  private drawIcon(env: SceneEnv, id: ShellButtonId, cx: number, cy: number, tokens: UiTokens): void {
    const d = env.draw
    const ink = rgba(tokens.ink)
    const bg = rgba(tokens.paper2)
    switch (id) {
      case 'shell-back':
        d.line(cx - 5, cy - 7, cx + 3, cy, 2, ink)
        d.line(cx + 3, cy, cx - 5, cy + 7, 2, ink)
        break
      case 'shell-search':
        d.line(cx - 8, cy - 8, cx + 2, cy - 8, 2, ink)
        d.line(cx + 2, cy - 8, cx + 2, cy + 2, 2, ink)
        d.line(cx + 2, cy + 2, cx - 8, cy + 2, 2, ink)
        d.line(cx - 8, cy + 2, cx - 8, cy - 8, 2, ink)
        d.line(cx + 2, cy + 2, cx + 8, cy + 8, 2, ink)
        break
      case 'shell-more':
        d.rect(cx - 8, cy - 2, 4, 4, ink)
        d.rect(cx - 2, cy - 2, 4, 4, ink)
        d.rect(cx + 4, cy - 2, 4, 4, ink)
        break
      case 'shell-toc':
        d.line(cx - 8, cy - 6, cx + 8, cy - 6, 2, ink)
        d.line(cx - 8, cy, cx + 8, cy, 2, ink)
        d.line(cx - 8, cy + 6, cx + 8, cy + 6, 2, ink)
        break
      case 'shell-settings':
        d.line(cx - 8, cy - 6, cx + 8, cy - 6, 2, ink)
        d.line(cx - 8, cy, cx + 8, cy, 2, ink)
        d.line(cx - 8, cy + 6, cx + 8, cy + 6, 2, ink)
        d.rect(cx - 4, cy - 8, 4, 4, ink)
        d.rect(cx + 1, cy - 2, 4, 4, ink)
        d.rect(cx - 6, cy + 4, 4, 4, ink)
        break
      case 'shell-night':
        // 月牙:实心圆角块 + 底色圆角块错位覆盖。
        d.roundRect(cx - 7, cy - 7, 14, 14, 7, ink)
        d.roundRect(cx - 1, cy - 9, 12, 12, 6, bg)
        break
      case 'shell-fullscreen':
        d.line(cx - 8, cy - 8, cx - 3, cy - 8, 2, ink)
        d.line(cx - 8, cy - 8, cx - 8, cy - 3, 2, ink)
        d.line(cx + 8, cy - 8, cx + 3, cy - 8, 2, ink)
        d.line(cx + 8, cy - 8, cx + 8, cy - 3, 2, ink)
        d.line(cx - 8, cy + 8, cx - 3, cy + 8, 2, ink)
        d.line(cx - 8, cy + 8, cx - 8, cy + 3, 2, ink)
        d.line(cx + 8, cy + 8, cx + 3, cy + 8, 2, ink)
        d.line(cx + 8, cy + 8, cx + 8, cy + 3, 2, ink)
        break
    }
  }

  private drawTitle(env: SceneEnv, tokens: UiTokens, W: number): void {
    const text = this.text
    if (!text) return
    const title = this.currentTitle()
    if (!title) return
    const left = 104
    const maxWidth = Math.max(0, W - left - RAIL_W - 8)
    if (maxWidth < FONT_TITLE) return
    const yTop = (BAR_H - FONT_TITLE) / 2
    const drawn = text.drawText(env, title, left, yTop, FONT_TITLE, css(tokens.ink), {
      align: 'left',
      maxWidth,
    })
    this.layoutTitle = { x: left, y: yTop, width: drawn, height: FONT_TITLE }
  }

  private drawProgress(env: SceneEnv, tokens: UiTokens, W: number, H: number): void {
    const text = this.text
    if (!text) return
    const label = `全书 ${formatBookPercent(this.bookPercentRaw)}`
    const x = W - 16
    const yTop = H - BAR_H + (BAR_H - FONT_PROGRESS) / 2
    const drawn = text.drawText(env, label, x, yTop, FONT_PROGRESS, css(tokens.ink2), {
      align: 'right',
      maxWidth: W - 120,
    })
    this.layoutProgress = { x: x - drawn, y: yTop, width: drawn, height: FONT_PROGRESS }
  }

  private drawPanel(env: SceneEnv): void {
    const tokens = this.tokens
    const W = env.width
    const H = env.height
    const entries = this.moreEntries()
    // #t203d1 blocked 且 more 面板打开:条目下方追加提示行(语义 shell-more-speech-hint,
    // name=完整 blockedMessage);无桥/未 blocked 时 hint=null,panelH 与旧值逐字一致。
    const speechHint = this.speechHintRow()
    const hintH = speechHint ? speechHint.lines.length * (FONT_SPEECH_HINT + 4) + 8 : 0
    const panelH = entries.length * PANEL_ROW_H + PANEL_PAD * 2 + hintH
    const px = Math.round((W - PANEL_W) / 2)
    const py = H - BAR_H - 8 - panelH
    const rect: SemanticRect = { x: px, y: py, width: PANEL_W, height: panelH }
    this.layoutPanel = rect
    env.draw.roundRect(px, py, PANEL_W, panelH, 10, rgba(tokens.paper2))
    env.draw.roundRect(px + 1, py + 1, PANEL_W - 2, panelH - 2, 9, rgba(tokens.paper))
    const text = this.text
    entries.forEach((entry, i) => {
      const rowRect: SemanticRect = { x: px + PANEL_PAD, y: py + PANEL_PAD + i * PANEL_ROW_H, width: PANEL_W - PANEL_PAD * 2, height: PANEL_ROW_H }
      this.layoutEntries.set(`shell-more-${entry.action}`, rowRect)
      if (!text) return
      const color = entry.disabled ? css(tokens.ink3) : entry.active ? css(tokens.accent) : css(tokens.ink)
      const yTop = rowRect.y + (PANEL_ROW_H - FONT_ENTRY) / 2
      text.drawText(env, entry.label, rowRect.x + 12, yTop, FONT_ENTRY, color, { align: 'left', maxWidth: PANEL_W - 40 })
    })
    // #t203d1 more 面板朗读提示行(条目下方绘制;语义/绘制同源;无 font 时只置语义 rect)。
    if (speechHint) {
      const hx = px + PANEL_PAD + 12
      const hy = py + PANEL_PAD + entries.length * PANEL_ROW_H + 4
      if (text) {
        for (let i = 0; i < speechHint.lines.length; i++) {
          text.drawText(env, speechHint.lines[i], hx, hy + i * (FONT_SPEECH_HINT + 4), FONT_SPEECH_HINT, css(tokens.ink3), {
            align: 'left',
            maxWidth: PANEL_W - 40,
          })
        }
      }
      this.layoutSpeechHint = {
        text: speechHint.text,
        rect: { x: hx, y: hy, width: PANEL_W - 40, height: speechHint.lines.length * (FONT_SPEECH_HINT + 4) },
      }
    }
  }

  // ---------- #t202b 选区动作条 ----------

  /** 动作条可见性:选区非空且有可见矩形,且设置/more/编辑器未打开。 */
  private selectionBarVisible(): boolean {
    if (this.settingsPanel && this.settingsPanel.isOpen) return false
    if (this.moreOpen) return false
    // #t202e 书签面板打开:动作条隐藏(模态)。
    if (this.bookmarksPanelOpen) return false
    // #t202f 笔记面板打开:动作条隐藏(模态)。
    if (this.notesPanelOpen) return false
    // #t202d 笔记编辑器打开:动作条隐藏(模态)。
    if (this.noteEditorSnapshot !== null) return false
    // #t203c 词典面板打开:动作条隐藏(模态;词典是动作条的下游,关面板即恢复)。
    if (this.dictPanelOpen) return false
    const sv = this.selectionSnapshot()
    return sv !== null && sv.rects.length > 0
  }

  /**
   * 动作条布局几何(纯函数:statePublic/语义/绘制缓存同源)。
   * 位置:选区上方优先、水平居中;空间不足放选区下方;最终 clamp 视口内(8px 边距)。
   * 多行选区用可见矩形包围盒;notice 非空时按钮左侧加状态文字区。
   */
  private computeSelectionBarLayout(): {
    rect: SemanticRect
    buttons: Array<{ id: ReaderSelectionBarButtonId; name: string; rect: SemanticRect }>
    notice: string | null
    noticeRect: SemanticRect | null
  } | null {
    if (!this.selectionBarVisible()) return null
    const sv = this.selectionSnapshot()
    if (!sv || sv.rects.length === 0) return null
    const W = this.envWidth()
    const H = this.envHeight()
    if (W <= 0 || H <= 0) return null
    const text = this.text
    const measure = (s: string): number => (text ? text.measure(s, FONT_SEL) : s.length * FONT_SEL)
    // #t202d 按钮规格:复制/取消恒在;查词仅注入 dictBridge 时出现(顺序固定);
    // 划线/笔记仅注入 notesBridge 时出现。
    const specs: Array<{ id: ReaderSelectionBarButtonId; label: string }> = [{ id: 'selection-copy', label: '复制' }]
    // #t203c 查词按钮:在复制之后、划线/笔记之前(仅注入 dictBridge 时出现;无桥旧顺序不变)。
    if (this.dictBridge !== null) specs.push({ id: 'selection-dict', label: DICT_SEL_LABEL })
    if (this.notesButtonsPresent()) {
      specs.push({ id: 'selection-underline', label: '划线' })
      specs.push({ id: 'selection-note', label: '笔记' })
    }
    specs.push({ id: 'selection-close', label: '取消' })
    const widths = specs.map((s) => Math.max(SEL_BTN_MIN_W, Math.ceil(measure(s.label)) + 24))
    const notice = this.selectionNotice
    const noticeTextW = notice ? Math.ceil(measure(notice)) : 0
    // #t202d-fix F4:整条超出可用宽(视口减 2×8px 边距,320 级窄视口典型)时进入窄模式:
    // 内边距 8→4、按钮间距 8→4、notice 内边距 16→8;仍超出则弃 notice(按钮宽高/标签不让步)。
    // 放得下时数值与旧布局逐字一致(1280 等正常视口零基线漂移);绘制/命中/语义同源。
    const availW = W - SEL_VIEW_PAD * 2
    const buttonsW = widths.reduce((a, w) => a + w, 0)
    const narrow =
      SEL_BAR_PAD_X * 2 + buttonsW + SEL_BTN_GAP * (specs.length - 1) + (notice ? noticeTextW + 16 + SEL_BTN_GAP : 0) > availW
    const padX = narrow ? 4 : SEL_BAR_PAD_X
    const gap = narrow ? 4 : SEL_BTN_GAP
    const noticeW = notice ? noticeTextW + (narrow ? 8 : 16) : 0
    let barW = padX * 2 + buttonsW + gap * (specs.length - 1) + (notice ? noticeW + gap : 0)
    const showNotice = notice !== null && barW <= availW
    if (!showNotice) barW = padX * 2 + buttonsW + gap * (specs.length - 1)
    const barH = SEL_BTN_H + SEL_BAR_PAD_Y * 2
    // 选区可见矩形包围盒(视口坐标)。
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const r of sv.rects) {
      if (r.x < minX) minX = r.x
      if (r.y < minY) minY = r.y
      if (r.x + r.w > maxX) maxX = r.x + r.w
      if (r.y + r.h > maxY) maxY = r.y + r.h
    }
    if (!Number.isFinite(minX)) return null
    // 上方优先;y 不足 8px 边距改放选区下方;最终夹紧视口(极端铺满也可在视口内)。
    let y = minY - SEL_VIEW_PAD - barH
    if (y < SEL_VIEW_PAD) y = maxY + SEL_VIEW_PAD
    y = Math.round(Math.min(Math.max(y, SEL_VIEW_PAD), Math.max(SEL_VIEW_PAD, H - barH - SEL_VIEW_PAD)))
    let x = Math.round((minX + maxX) / 2 - barW / 2)
    x = Math.min(Math.max(x, SEL_VIEW_PAD), Math.max(SEL_VIEW_PAD, W - barW - SEL_VIEW_PAD))
    const rect: SemanticRect = { x, y, width: barW, height: barH }
    const btnY = y + SEL_BAR_PAD_Y
    const buttons: Array<{ id: ReaderSelectionBarButtonId; name: string; rect: SemanticRect }> = []
    let bx = showNotice ? x + padX + noticeW + gap : x + padX
    specs.forEach((s, i) => {
      buttons.push({ id: s.id, name: s.label, rect: { x: bx, y: btnY, width: widths[i], height: SEL_BTN_H } })
      bx += widths[i] + gap
    })
    const noticeRect = showNotice ? { x: x + padX, y: btnY, width: noticeW, height: SEL_BTN_H } : null
    return { rect, buttons, notice: showNotice ? notice : null, noticeRect }
  }

  /** 动作条实时视图(statePublic/语义共用);隐藏 = null。 */
  private selectionBarView(): ReaderSelectionBarView | null {
    const layout = this.computeSelectionBarLayout()
    if (!layout) return null
    const buttons: ReaderSelectionBarButton[] = layout.buttons.map((b) => {
      const disabled = this.selectionButtonDisabled(b.id)
      return {
        id: b.id,
        name: b.name,
        bounds: b.rect,
        // 复制在飞:复制 disabled/busy;划线/笔记:不可用 disabled、保存在飞 busy;disabled 不报聚焦。
        disabled,
        busy: this.selectionButtonBusy(b.id),
        focused: this.focusId === b.id && !disabled,
      }
    })
    return { bounds: layout.rect, buttons, notice: layout.notice, copying: this.selectionCopying }
  }

  /**
   * 选区变化检测:选区身份(端点+文本)变化或清除 → 清 notice、按代作废在飞结果、
   * 释放在飞锁(新选区可立即复制)。滚出视口不算变化(rects 空但身份仍在,notice 保留)。
   */
  private syncSelectionChange(): void {
    const sv = this.selectionSnapshot()
    const sig = sv !== null ? selectionSignature(sv) : null
    if (sig === this.selectionSigSeen) return
    this.selectionSigSeen = sig
    this.selectionNotice = null
    this.selectionCopyGen++
    this.selectionCopying = false
  }

  /** 复制激活:文本与选区签名取激活瞬间;在飞时重复触发忽略。 */
  private activateSelectionCopy(): void {
    if (this.selectionCopying) return // 复制在飞:重复触发忽略。
    const sv = this.selectionSnapshot()
    if (!sv || sv.rects.length === 0) return
    const text = sv.text
    const sig = selectionSignature(sv)
    this.selectionCopying = true
    this.selectionNotice = null
    this.selectionSigSeen = sig // 激活即领受当前选区,防下一帧变化检测误作废本次结果。
    const gen = ++this.selectionCopyGen
    let result: Promise<void> | void
    try {
      result = this.options.clipboard ? this.options.clipboard(text) : defaultClipboardWrite(text)
    } catch {
      // 注入实现同步抛错:统一按失败处理。
      this.settleSelectionCopy(gen, sig, false)
      return
    }
    Promise.resolve(result).then(
      () => this.settleSelectionCopy(gen, sig, true),
      () => this.settleSelectionCopy(gen, sig, false),
    )
    this.requestFrame()
  }

  /** 复制 settle:代不符(选区已变化)→ 整体忽略;代符 → 释放在飞,选区签名仍符才写 notice。 */
  private settleSelectionCopy(gen: number, sig: string, ok: boolean): void {
    if (gen !== this.selectionCopyGen) return // 旧调用:选区已变化,结果必须忽略。
    this.selectionCopying = false
    const sv = this.selectionSnapshot()
    if (!sv || selectionSignature(sv) !== sig) return // 选区已变化/清除:不给新选区/空状态写 notice。
    this.selectionNotice = ok ? '已复制' : '复制失败'
    this.requestFrame()
  }

  /** 取消激活:清选区并复位动作条状态与焦点。 */
  private activateSelectionClose(): void {
    // #t202d 编辑器打开时防御:先关编辑器(保留选区/批注/notice),再按本按钮口径清选区。
    if (this.noteEditorSnapshot !== null) this.cancelNoteEditor()
    this.reader.clearSelection()
    this.selectionNotice = null
    this.selectionCopyGen++
    this.selectionCopying = false
    if (this.focusId === 'selection-copy' || this.focusId === 'selection-close') this.focusId = null
    this.requestFrame()
  }

  /** 焦点清理:焦点在动作条/编辑器按钮上而按钮隐藏/禁用时清 focusId(不残留)。 */
  private syncSelectionFocus(): void {
    // #t202d 编辑器打开:焦点只允许落在取消/保存;保存在飞或焦点在别处即清。
    if (this.noteEditorSnapshot !== null) {
      if (this.notesSaving) {
        if (this.focusId === 'note-editor-cancel' || this.focusId === 'note-editor-save') this.focusId = null
      } else if (this.focusId !== 'note-editor-save' && this.focusId !== 'note-editor-cancel') {
        this.focusId = null
      }
      return
    }
    if (
      this.focusId !== 'selection-copy' &&
      this.focusId !== 'selection-dict' &&
      this.focusId !== 'selection-underline' &&
      this.focusId !== 'selection-note' &&
      this.focusId !== 'selection-close'
    ) {
      return
    }
    if (!this.selectionBarVisible()) {
      this.focusId = null
      return
    }
    if (this.focusId === 'selection-copy' && this.selectionCopying) this.focusId = null
    // #t203c 查词:词典桥不可用(缺 nativeHost/桥被撤)时清焦点。
    if (this.focusId === 'selection-dict' && !this.dictAvailable()) this.focusId = null
    // #t202d 划线/笔记:禁用(跨章/无宿主/保存在飞)时清焦点。
    if (this.focusId === 'selection-underline' && !this.notesActionEnabled('underline')) this.focusId = null
    if (this.focusId === 'selection-note' && !this.notesActionEnabled('note')) this.focusId = null
  }

  /** 动作条绘制:深色 pill 底 + 状态文字 + 两按钮(焦点环与壳层按钮同口径)。 */
  private drawSelectionBar(env: SceneEnv): void {
    const layout = this.computeSelectionBarLayout()
    if (!layout) return
    this.layoutSelectionBar = layout.rect
    for (const b of layout.buttons) this.layoutSelectionButtons.set(b.id, b.rect)
    this.layoutSelectionNotice = layout.noticeRect
    const tokens = this.tokens
    const d = env.draw
    const { rect } = layout
    // 底:外描边 + 内深色底(与 more 面板同口径;dark 主题自动反转)。
    d.roundRect(rect.x, rect.y, rect.width, rect.height, 10, rgba(tokens.line))
    d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 9, rgba(tokens.ink, 244))
    const text = this.text
    const btnY = rect.y + SEL_BAR_PAD_Y
    const yTop = btnY + (SEL_BTN_H - FONT_SEL) / 2
    // 状态文字(按钮左侧)。
    if (layout.notice && text && layout.noticeRect) {
      text.drawText(env, layout.notice, layout.noticeRect.x, yTop, FONT_SEL, css(tokens.paper), {
        align: 'left',
        maxWidth: layout.noticeRect.width,
      })
    }
    // 按钮(文字居中;disabled 弱化色)。
    for (const b of layout.buttons) {
      const disabled = this.selectionButtonDisabled(b.id)
      if (this.focusId === b.id && !disabled) {
        d.roundRect(b.rect.x, b.rect.y, b.rect.width, b.rect.height, 8, rgba(tokens.accentSoft))
        d.roundRect(b.rect.x + 1, b.rect.y + 1, b.rect.width - 2, b.rect.height - 2, 7, rgba(tokens.ink, 244))
      }
      if (!text) continue
      const color = disabled ? css(tokens.ink3) : css(tokens.paper)
      text.drawText(env, b.name, b.rect.x + b.rect.width / 2, yTop, FONT_SEL, color, {
        align: 'center',
        maxWidth: b.rect.width - 8,
      })
    }
  }

  // ---------- #t203d1 系统语音朗读条 ----------

  /** 朗读条可见性:无桥=false;设置/more/书签/笔记/编辑器/词典/搜索面板打开=false;active 或有 notice 才出现。 */
  private speechBarVisible(): boolean {
    if (!this.speech) return false
    if (this.settingsPanel && this.settingsPanel.isOpen) return false
    if (this.moreOpen) return false
    if (this.bookmarksPanelOpen) return false
    if (this.notesPanelOpen) return false
    if (this.noteEditorSnapshot !== null) return false
    if (this.dictPanelOpen) return false
    if (this.searchPanelOpen) return false
    const sv = this.speech.view()
    return sv.status !== 'idle' || sv.notice !== null
  }

  /** 朗读条按钮:id/名称/禁用(prev 首段禁用、next 末段禁用;#t203d2b 跨章切换在飞 prev/next 也禁用;idle 仅有 notice 时一个关闭按钮)。 */
  private speechBarButtons(): Array<{ id: string; name: string; disabled: boolean }> {
    if (!this.speech) return []
    const sv = this.speech.view()
    if (sv.status === 'idle') {
      return sv.notice !== null ? [{ id: 'speech-dismiss', name: '关闭', disabled: false }] : []
    }
    return [
      { id: 'speech-prev', name: '上一段', disabled: sv.segmentIndex <= 0 || sv.transitioning },
      { id: 'speech-toggle', name: sv.status === 'speaking' ? '暂停' : '继续', disabled: false },
      { id: 'speech-next', name: '下一段', disabled: sv.segmentIndex >= sv.segmentTotal - 1 || sv.transitioning },
      { id: 'speech-stop', name: '停止', disabled: false },
    ]
  }

  /**
   * 朗读条布局几何(纯函数:绘制/命中/语义同源)。
   * 位置:视口底部水平居中;chrome 显示时底栏上方 8px,隐藏时距底 16px;夹紧视口(8px 边距)。
   * idle=状态行(+notice)或 dismiss 按钮;active=状态行(+notice)+按钮行(44px 触点)。
   */
  private computeSpeechBarLayout(): SpeechBarLayout | null {
    if (!this.speech) return null
    // #t203d1 可见性闸门与 speechBarVisible 同源:任一模态/more 面板打开、或 idle 无 notice 时
    // 不产布局 → 不绘制、不登记 speech-* 语义(命中/焦点/Tab 循环本就走 speechBarVisible,四处一致)。
    if (!this.speechBarVisible()) return null
    const sv = this.speech.view()
    const active = sv.status !== 'idle'
    const notice = sv.notice
    const W = this.envWidth()
    const H = this.envHeight()
    if (W <= 0 || H <= 0) return null
    const barW = Math.min(W - SPEECH_VIEW_PAD * 2, SPEECH_BAR_MAX_W)
    if (barW <= SPEECH_BAR_PAD_X * 2 + 1) return null
    const innerW = barW - SPEECH_BAR_PAD_X * 2
    const label = active ? `朗读 · 第 ${sv.segmentIndex + 1}/${sv.segmentTotal} 段` : null
    // #t203d1-fix dismiss 按钮宽按实测文字宽算:宽 = 实测(「关闭」)+ 省略号宽 + 文字内边距 + 附加余量,
    // 保证 drawText(maxWidth = 宽 − SPEECH_BTN_TEXT_INSET)不把「关闭」截成省略号;最小仍 SPEECH_BTN_MIN_W(44 触点)。
    // 文字测量与 drawText 同口径(this.text);text 未就绪回退 字符数×字号(与 wrapNoticeText 同口径,偏宽保守)。
    const dismissText = '关闭'
    const tMeasure = this.text
    const dismissLabelW = tMeasure ? tMeasure.measure(dismissText, FONT_SPEECH_BTN) : dismissText.length * FONT_SPEECH_BTN
    const dismissEllipsisW = tMeasure ? tMeasure.measure('…', FONT_SPEECH_BTN) : FONT_SPEECH_BTN
    const dismissW =
      active || notice === null
        ? SPEECH_BTN_MIN_W
        : Math.max(SPEECH_BTN_MIN_W, Math.ceil(dismissLabelW + dismissEllipsisW) + SPEECH_BTN_TEXT_INSET + SPEECH_DISMISS_PAD)
    // #t203d1-fix notice 可用宽:idle 态预留 dismiss 按钮区 + gap → notice 右缘在 dismiss 左边界之外(不相交、留 gap)。
    const noticeMaxW = active ? innerW : Math.max(0, innerW - dismissW - SPEECH_BTN_GAP)
    const noticeLines = notice !== null ? this.wrapNoticeText(notice, noticeMaxW, FONT_SPEECH_NOTICE) : []
    const lineH = FONT_SPEECH_NOTICE + 4
    const labelH = FONT_SPEECH_LABEL + 6
    let row1H = labelH + (noticeLines.length > 0 ? 4 + noticeLines.length * lineH : 0)
    if (!active) row1H = Math.max(row1H, SPEECH_BTN_H)
    const barH = SPEECH_BAR_PAD_Y * 2 + row1H + (active ? SPEECH_BTN_GAP + SPEECH_BTN_H : 0)
    let y = this.chromeVisibleNow() ? H - BAR_H - 8 - barH : H - SPEECH_VIEW_MARGIN - barH
    y = Math.max(SPEECH_VIEW_PAD, y)
    let x = Math.round((W - barW) / 2)
    x = Math.min(Math.max(x, SPEECH_VIEW_PAD), Math.max(SPEECH_VIEW_PAD, W - barW - SPEECH_VIEW_PAD))
    const rect: SemanticRect = { x, y, width: barW, height: barH }
    const buttons: SpeechBarLayout['buttons'] = []
    if (active) {
      const bw = Math.max(SPEECH_BTN_MIN_W, Math.floor((innerW - SPEECH_BTN_GAP * 3) / 4))
      const rowTotal = bw * 4 + SPEECH_BTN_GAP * 3
      let bx = x + SPEECH_BAR_PAD_X + Math.floor((innerW - rowTotal) / 2)
      const btnY = y + SPEECH_BAR_PAD_Y + row1H + SPEECH_BTN_GAP
      for (const b of this.speechBarButtons()) {
        buttons.push({ id: b.id, name: b.name, disabled: b.disabled, rect: { x: bx, y: btnY, width: bw, height: SPEECH_BTN_H } })
        bx += bw + SPEECH_BTN_GAP
      }
    } else if (notice !== null) {
      // #t203d1-fix dismissW 已含实测宽(方形按钮 ≥44 触点);条内垂直居中。
      buttons.push({
        id: 'speech-dismiss',
        name: '关闭',
        disabled: false,
        rect: { x: x + SPEECH_BAR_PAD_X + innerW - dismissW, y: y + Math.round((barH - dismissW) / 2), width: dismissW, height: dismissW },
      })
    }
    const labelRect = label !== null ? { x: x + SPEECH_BAR_PAD_X, y: y + SPEECH_BAR_PAD_Y + 2, width: innerW, height: labelH } : null
    // #t203d1 notice 包围盒:有 label 时置 label 下方;idle 仅 notice(无 label)时置条内顶部,
    // 与 noticeLines 行 rect 同基准 → layoutSpeechNotice 非空 → speech-notice 语义节点不缺失。
    // #t203d1-fix 宽 = noticeMaxW(idle 态不含 dismiss 区 → 语义/绘制 bounds 均不越 dismiss 左边界)。
    const noticeRect =
      noticeLines.length === 0
        ? null
        : labelRect
          ? { x: labelRect.x, y: labelRect.y + labelH + 4, width: noticeMaxW, height: noticeLines.length * lineH }
          : { x: x + SPEECH_BAR_PAD_X, y: y + SPEECH_BAR_PAD_Y, width: noticeMaxW, height: noticeLines.length * lineH }
    return {
      rect,
      label,
      labelRect,
      notice,
      noticeRect,
      // #t203d1-fix dismiss 实测宽(仅 idle notice 态;active 无 dismiss = null)。
      dismissLabelW: !active && notice !== null ? dismissLabelW : null,
      noticeLines: noticeLines.map((t, i) => ({
        text: t,
        rect: noticeRect
          ? { x: noticeRect.x, y: noticeRect.y + i * lineH, width: noticeMaxW, height: lineH }
          : { x: x + SPEECH_BAR_PAD_X, y: y + SPEECH_BAR_PAD_Y, width: noticeMaxW, height: lineH },
      })),
      buttons,
    }
  }

  /** 绘制朗读条(正文/选区高亮之上、模态面板之下;与选区动作条重叠时动作条后画=优先)。 */
  private drawSpeechBar(env: SceneEnv): void {
    this.layoutSpeechBar = null
    this.layoutSpeechButtons.clear()
    this.layoutSpeechLabel = null
    this.layoutSpeechNotice = null
    this.layoutSpeechDismissLabelW = null
    const layout = this.computeSpeechBarLayout()
    if (!layout) return
    this.layoutSpeechBar = layout.rect
    for (const b of layout.buttons) this.layoutSpeechButtons.set(b.id, b.rect)
    this.layoutSpeechLabel = layout.labelRect
    this.layoutSpeechNotice = layout.noticeRect
    this.layoutSpeechDismissLabelW = layout.dismissLabelW
    const tokens = this.tokens
    const d = env.draw
    const { rect } = layout
    // 底:外描边 + 内深色底(与 more 面板/动作条同口径;dark 主题自动反转)。
    d.roundRect(rect.x, rect.y, rect.width, rect.height, 10, rgba(tokens.line))
    d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 9, rgba(tokens.paper2))
    const text = this.text
    if (!text) return
    // 状态 label(左上)。
    if (layout.label && layout.labelRect) {
      text.drawText(env, layout.label, layout.labelRect.x, layout.labelRect.y, FONT_SPEECH_LABEL, css(tokens.ink), {
        align: 'left',
        maxWidth: layout.labelRect.width,
      })
    }
    // notice 行(label 下方;ink2 弱化)。
    for (const ln of layout.noticeLines) {
      const yTop = ln.rect.y + (FONT_SPEECH_NOTICE + 4 - FONT_SPEECH_NOTICE) / 2
      text.drawText(env, ln.text, ln.rect.x, yTop, FONT_SPEECH_NOTICE, css(tokens.ink2), {
        align: 'left',
        maxWidth: ln.rect.width,
      })
    }
    // 按钮(文字居中;disabled 弱化色;focused 外环)。
    for (const b of layout.buttons) {
      if (this.focusId === b.id && !b.disabled) {
        d.roundRect(b.rect.x - 2, b.rect.y - 2, b.rect.width + 4, b.rect.height + 4, 10, rgba(tokens.accentSoft))
      }
      d.roundRect(b.rect.x, b.rect.y, b.rect.width, b.rect.height, 8, rgba(tokens.line))
      d.roundRect(b.rect.x + 1, b.rect.y + 1, b.rect.width - 2, b.rect.height - 2, 7, rgba(tokens.paper))
      const color = b.disabled ? css(tokens.ink3) : css(tokens.ink)
      text.drawText(env, b.name, b.rect.x + b.rect.width / 2, b.rect.y + (b.rect.height - FONT_SPEECH_BTN) / 2, FONT_SPEECH_BTN, color, {
        align: 'center',
        maxWidth: b.rect.width - SPEECH_BTN_TEXT_INSET,
      })
    }
  }

  /** 朗读条命中:按钮→按钮 id;条背景→'speech-bar'(吞掉事件);条外→null。 */
  private hitSpeechBar(x: number, y: number): string | null {
    const rect = this.layoutSpeechBar
    if (!rect || !this.rectHit(rect, x, y)) return null
    for (const [id, bRect] of this.layoutSpeechButtons) {
      if (this.rectHit(bRect, x, y)) return id
    }
    return 'speech-bar'
  }

  /**
   * notice/hint 文字换行(与词典面板同口径):单行放得下=全文;宽度过窄=全文(交给
   * drawText maxWidth 截断);否则逐字符换行,超出 maxLines 时末行省略号(语义 name 仍为全文)。
   */
  private wrapNoticeText(text: string, maxWidth: number, fontSize: number, maxLines = 3): string[] {
    if (!text) return []
    const t = this.text
    const measure = (s: string): number => (t ? t.measure(s, fontSize) : s.length * fontSize)
    if (maxWidth <= 0) return [text]
    if (measure(text) <= maxWidth) return [text]
    const ellW = measure('…')
    if (maxWidth <= ellW + 8) return [text]
    const lines: string[] = []
    let cur = ''
    for (const ch of text) {
      if (measure(cur + ch) > maxWidth - ellW) {
        if (cur.length > 0) {
          lines.push(cur)
          cur = ''
        }
        if (lines.length >= maxLines - 1) {
          lines.push('…')
          return lines
        }
      }
      cur += ch
    }
    if (cur.length > 0) lines.push(cur)
    return lines
  }

  /** more 面板朗读提示行(仅 blocked 且面板打开;语义 shell-more-speech-hint 同源)。 */
  private speechHintRow(): { text: string; lines: string[] } | null {
    if (!this.speech) return null
    const sv = this.speech.view()
    if (!sv.blocked || sv.blockedMessage === null) return null
    return { text: sv.blockedMessage, lines: this.wrapNoticeText(sv.blockedMessage, PANEL_W - 40, FONT_SPEECH_HINT) }
  }

  /** 焦点自愈:朗读条隐藏/按钮消失或禁用时清 focusId,不残留悬空 speech-* 焦点。 */
  private syncSpeechFocus(): void {
    if (!this.focusId || !this.focusId.startsWith('speech-')) return
    if (!this.speechBarVisible()) {
      this.focusId = null
      return
    }
    const b = this.speechBarButtons().find((x) => x.id === this.focusId)
    if (!b || b.disabled) this.focusId = null
  }

  /** 清除朗读焦点(控制器 stop/destroy 时调用;不触发新帧)。 */
  private clearSpeechFocus(): void {
    if (this.focusId && this.focusId.startsWith('speech-')) this.focusId = null
  }

  // ---------- #t202d 笔记(桥接 / listNotes / 划线 / 笔记编辑器) ----------

  /** #t202d 测试缝:假选区视图(setTestSelection 注入;null = 用场景真实选区)。 */
  private testSelection: ReaderSelectionView | null = null

  /**
   * #t202d 测试缝:注入/清除假选区视图(E2E 构造跨章选区验禁用;生产路径不调用)。
   * 注入后各处选区快照都经此缝;传 null 恢复真实选区。
   */
  setTestSelection(sv: ReaderSelectionView | null): void {
    this.testSelection = sv
    this.requestFrame()
  }

  /** 选区快照:测试缝优先,否则场景真实选区。 */
  private selectionSnapshot(): ReaderSelectionView | null {
    return this.testSelection !== null ? this.testSelection : this.reader.selectionView()
  }

  /** 笔记状态视图(statePublic().notes);未注入桥 = null。 */
  private notesView(): ReaderNotesView | null {
    if (!this.notesBridge) return null
    return {
      status: this.notesStatus,
      error: this.notesError,
      noteCount: this.notesRecords.length,
      saving: this.notesSaving,
      savingKind: this.notesSavingKind,
      editorOpen: this.noteEditorSnapshot !== null,
      editorQuote: this.noteEditorQuote,
      // #t202f 面板视图字段(无桥时整个 notes 为 null,旧用例不读这些字段)。
      panelOpen: this.notesPanelOpen,
      busy: this.notesBusy || this.notesJumping,
      jumping: this.notesJumping,
      notice: this.notesNotice,
    }
  }

  /** 划线/笔记按钮是否存在(仅注入 notesBridge 时;控制动作条入口/Tab 循环/语义节点)。 */
  private notesButtonsPresent(): boolean {
    return this.notesBridge !== null
  }

  /**
   * 划线/笔记按钮可用性:桥存在 + 无在飞保存 + 单章选区存在;
   * 笔记按钮另需 nativeHost(缺省编辑器无法打开)。跨章选区只禁用这两按钮(复制仍可用)。
   */
  private notesActionEnabled(kind: 'underline' | 'note'): boolean {
    const bridge = this.notesBridge
    if (!bridge) return false
    if (this.notesSaving) return false
    const sv = this.selectionSnapshot()
    if (!sv || sv.rects.length === 0) return false
    const first = sv.ranges[0]
    if (!first) return false
    for (const r of sv.ranges) {
      if (r.chapterIndex !== first.chapterIndex) return false
    }
    if (kind === 'note' && !bridge.nativeHost) return false
    return true
  }

  /** 动作条按钮 disabled(view/draw/语义同源):复制 = 复制在飞;查词 = 词典桥不可用;划线/笔记 = 不可用(跨章/无宿主/保存在飞)。 */
  private selectionButtonDisabled(id: ReaderSelectionBarButtonId): boolean {
    if (id === 'selection-copy') return this.selectionCopying
    // #t203c 查词:桥缺失或 nativeHost 缺失时禁用(按钮仍出现,给出可发现性)。
    if (id === 'selection-dict') return !this.dictAvailable()
    if (id === 'selection-underline') return !this.notesActionEnabled('underline')
    if (id === 'selection-note') return !this.notesActionEnabled('note')
    return false
  }

  /** 动作条按钮 busy(在飞):复制在飞 / 划线-笔记保存在飞。查词在面板内查询,动作条不 busy。 */
  private selectionButtonBusy(id: ReaderSelectionBarButtonId): boolean {
    if (id === 'selection-copy') return this.selectionCopying
    if (id === 'selection-underline' || id === 'selection-note') return this.notesSaving
    return false
  }

  /** 启动加载笔记列表(构造调用):loading → ready/error;绝不抛进渲染循环。 */
  private loadNotes(): void {
    const bridge = this.notesBridge
    if (!bridge) return
    const gen = ++this.notesGen
    this.notesStatus = 'loading'
    this.notesError = null
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('listNotes', { bookId: bridge.bookId }))
    } catch {
      this.settleLoadNotes(gen, '笔记加载失败')
      return
    }
    result.then(
      (res) => this.settleLoadNotes(gen, null, res),
      () => this.settleLoadNotes(gen, '笔记加载失败'),
    )
  }

  /** listNotes 落地:代际不符/已卸载 → 整体作废(unmount 后回调不触碰对象)。 */
  private settleLoadNotes(gen: number, error: string | null, res?: unknown): void {
    if (this.notesUnmounted || gen !== this.notesGen) return
    if (error !== null) {
      this.notesStatus = 'error'
      this.notesError = error
      this.requestFrame()
      return
    }
    // #t202f 按展示口径排序(章号→首段 paragraphIndex→start→page→id;内部先按合法口径过滤);
    // 行 index 与 notesRecords 同源(面板跳转/删除按行下标取记录)。
    this.notesRecords = sortNotesPanelRecords(notesListFromResponse(res))
    this.notesStatus = 'ready'
    this.notesError = null
    this.reader.setAnnotations(this.mapRecordsToAnnotations(this.notesRecords))
    this.requestFrame()
  }

  /** 合法记录 → setAnnotations 输入(每 note 一条 {chapterIndex,kind,ranges};章/段有效性由场景按当前布局过滤)。 */
  private mapRecordsToAnnotations(records: NotesRecord[]): ReaderAnnotationInput[] {
    return validNoteRecords(records).map((r) => ({
      chapterIndex: noteChapterOf(r),
      kind: r.type === 'note' ? 'note' : 'underline',
      ranges: noteRangesOf(r),
    }))
  }

  /** 当前章标题(chapterGeometry 查;查不到空串——卡片 D.1 允许空串)。 */
  private chapterTitleOf(chapterIndex: number): string {
    const rs = this.reader.statePublic()
    return rs.chapterGeometry.find((g) => g.index === chapterIndex)?.title ?? ''
  }

  /** 划线激活(卡片 D):捕获选区快照 → saveNote 落盘;在飞忽略重复点击。 */
  private activateSelectionUnderline(): void {
    if (this.notesSaving) return
    if (!this.notesActionEnabled('underline')) return
    const sv = this.selectionSnapshot()
    if (!sv || sv.rects.length === 0) return
    const ranges = sv.ranges.map((r) => ({ paragraphIndex: r.paragraphIndex, start: r.start, end: r.end }))
    if (ranges.length === 0) return
    const snap: EditorSnapshot = {
      quote: sv.text.trim().slice(0, 500),
      chapterIndex: sv.ranges[0].chapterIndex,
      chapterTitle: this.chapterTitleOf(sv.ranges[0].chapterIndex),
      paragraphIndex: ranges[0].paragraphIndex,
      start: ranges[0].start,
      end: ranges[0].end,
      ranges,
    }
    this.startNoteSave('underline', snap, selectionSignature(sv), '')
  }

  /** 笔记激活(卡片 E.1):捕获选区快照 → 打开 GPU 编辑器(模态);nativeHost 缺失时按钮已禁用(此处防御)。 */
  private openNoteEditor(): void {
    if (this.notesSaving) return
    if (!this.notesActionEnabled('note')) return
    const sv = this.selectionSnapshot()
    if (!sv || sv.rects.length === 0) return
    const ranges = sv.ranges.map((r) => ({ paragraphIndex: r.paragraphIndex, start: r.start, end: r.end }))
    if (ranges.length === 0) return
    this.noteEditorSnapshot = {
      quote: sv.text.trim().slice(0, 500),
      chapterIndex: sv.ranges[0].chapterIndex,
      chapterTitle: this.chapterTitleOf(sv.ranges[0].chapterIndex),
      paragraphIndex: ranges[0].paragraphIndex,
      start: ranges[0].start,
      end: ranges[0].end,
      ranges,
    }
    this.noteEditorQuote = this.noteEditorSnapshot.quote
    this.noteEditorSig = selectionSignature(sv)
    this.noteDraft = ''
    this.noteEditorError = false
    this.editorNeedFocus = true
    this.focusId = null
    this.requestFrame()
  }

  /** 取消/Escape(卡片 E.4):关编辑器、移除原生字段;不调 saveNote、不改选区/批注/notice;保存在飞时忽略(E.6)。 */
  private cancelNoteEditor(): void {
    if (this.noteEditorSnapshot === null) return
    if (this.notesSaving) return
    this.closeNoteEditorAfterSave()
    this.requestFrame()
  }

  /**
   * #t202g 打开编辑编辑器(卡片 B1):note 行且有效 id → 复用选区编辑器,mode='edit'。
   * 守卫:面板打开、无保存在飞/删除/跳转在飞、编辑器未开;记录 type='note'、id 非空、≥1 有效区间。
   * 草稿以记录现有内容初始化(不预 trim);引用区显示记录 quote(空 quote 显占位);不调任何 RPC;焦点归 textarea。
   */
  private openNoteEditEditor(index: number): void {
    if (!this.notesBridge || !this.notesPanelOpen) return
    if (this.notesSaving || this.notesBusy || this.notesJumping) return
    if (this.noteEditorSnapshot !== null) return
    const rec = this.notesRecords[index]
    if (rec === undefined) return
    if (rec.type !== 'note') return
    if (typeof rec.id !== 'string' || rec.id.length === 0) return
    const ranges = noteRangesOf(rec)
    if (ranges.length === 0) return
    this.noteEditorSnapshot = {
      quote: typeof rec.quote === 'string' ? rec.quote : '',
      chapterIndex: noteChapterOf(rec),
      chapterTitle: typeof rec.chapterTitle === 'string' ? rec.chapterTitle : '',
      paragraphIndex: ranges[0].paragraphIndex,
      start: ranges[0].start,
      end: ranges[0].end,
      ranges: ranges.map((r) => ({ ...r })),
    }
    this.noteEditorMode = 'edit'
    this.noteEditId = rec.id
    this.noteEditorQuote = this.noteEditorSnapshot.quote
    this.noteEditorSig = null
    this.noteDraft = typeof rec.content === 'string' ? rec.content : ''
    this.noteEditorError = false
    this.editorNeedFocus = true
    this.focusId = null
    this.requestFrame()
  }

  /** #t202g-fix B3:按当前状态重算笔记面板布局(与 drawNotesPanel 同参)。
   * 焦点回退判定用:同帧内 notice/记录变化尚未进入 layoutNotes(绘制在下一帧),不得只查旧布局。 */
  private notesLayoutNow(): NotesPanelLayout | null {
    if (!this.notesBridge) return null
    return computeNotesPanelLayout(this.envWidth(), this.envHeight(), this.notesRecords, {
      status: this.notesStatus === 'idle' ? 'loading' : this.notesStatus,
      notice: this.notesNotice,
      scrollTop: this.notesScrollTop,
    })
  }

  /** 关闭编辑器(保存成功/取消后):销毁原生层与宿主监听、复位快照/草稿/错误/焦点(选区保留)。
   * #t202g edit 模式:关闭后焦点回被编辑行的编辑按钮(该行不可见时回退面板关闭按钮)。
   * #t202g-fix B3:可见性按 notice 生效后的最新布局判定——保存成功 notice 行使列表收窄,
   * 边界行(row 12 等)由部分可见转为全不可见;只查上一帧旧 layoutNotes 会把焦点留在
   * 已不存在的 note-edit-${idx} 节点(语义无 focused 节点,面板内 Enter 还会重开该行编辑器)。 */
  private closeNoteEditorAfterSave(): void {
    const editMode = this.noteEditorMode === 'edit'
    const editId = this.noteEditId
    this.destroyEditorNativeLayer()
    this.noteEditorSnapshot = null
    this.noteEditorQuote = ''
    this.noteDraft = ''
    this.noteEditorError = false
    this.noteEditorSig = null
    this.noteEditorMode = 'create'
    this.noteEditId = null
    this.editorNeedFocus = false
    this.editorPress = null
    this.layoutEditor = null
    if (this.focusId === 'note-editor-cancel' || this.focusId === 'note-editor-save') this.focusId = null
    if (editMode && editId !== null && this.notesPanelOpen) {
      const idx = this.notesRecords.findIndex((r) => r.id === editId)
      // #t202g-fix B3:按最新状态对应布局(notesLayoutNow 已含本次 notice)判可见。
      const layout = this.notesLayoutNow()
      const visible = idx >= 0 && layout !== null && layout.rows.some((row) => row.index === idx)
      this.focusId = visible ? `note-edit-${idx}` : 'notes-close'
    }
    // #t202d-fix F2:取消/Escape/保存成功三关闭后原生层已销毁,真实焦点若不归位
    // activeElement 会落 body、动作条无法键盘操作;把焦点交还画布,选区动作条保留,
    // 紧接的 Tab 可聚焦 selection-copy 并 Enter/Space 激活。
    this.focusCanvas()
  }

  /**
   * #t202d-fix F1/F2:把真实键盘焦点交还阅读画布(tabIndex=0,键盘监听挂在画布上)。
   * 编辑器关闭/Tab 落到 GPU 按钮后 activeElement 不得落 body——否则画布键盘路径
   * 失效(动作条无法键盘操作、编辑器按钮循环断)。无画布(防御)时不做任何事。
   */
  private focusCanvas(): void {
    const hosts: Array<HTMLElement | undefined> = [
      this.notesBridge ? this.notesBridge.nativeHost : undefined,
      this.options.settingsBridge?.nativeHost,
      this.searchBridge ? this.searchBridge.nativeHost : undefined,
      // #t203c 词典面板关闭后焦点回词典宿主画布(无桥时 undefined 跳过,不影响旧行为)。
      this.dictBridge ? this.dictBridge.nativeHost : undefined,
      // #t204c1 目录面板关闭后焦点回目录宿主画布(无桥时 undefined 跳过,不影响旧行为)。
      this.tocBridge ? this.tocBridge.nativeHost : undefined,
    ]
    for (const host of hosts) {
      const canvas = host ? host.querySelector('canvas') : null
      if (canvas instanceof HTMLCanvasElement) {
        canvas.focus({ preventScroll: true })
        return
      }
    }
    // #t217 M5:兜底聚焦改用本壳自己的 canvas 引用——渲染器 canvas 是宿主根
    // (options.canvasHost)的直接子元素;查询一次并缓存,避免全局 document 查询。
    // canvasHost 未注入且桥宿主均缺失时无从定位自己的 canvas,不做任何事(防御;
    // 与本方法「无画布时不做任何事」口径一致)。
    const own = this.ownRendererCanvas()
    if (own) own.focus({ preventScroll: true })
  }

  /** #t217 M5:本壳渲染器 canvas(canvasHost 直接子元素);查询一次缓存,引用失效重查。 */
  private ownCanvasEl: HTMLCanvasElement | null = null
  private ownRendererCanvas(): HTMLCanvasElement | null {
    if (this.ownCanvasEl && this.ownCanvasEl.isConnected) return this.ownCanvasEl
    const host = this.options.canvasHost
    const canvas = host ? host.querySelector(':scope > canvas') : null
    this.ownCanvasEl = canvas instanceof HTMLCanvasElement ? canvas : null
    return this.ownCanvasEl
  }

  /** 保存草稿(卡片 E.5):content = draft.trim()(允许空串);在飞忽略重复点击。
   * #t202g edit 模式走 updateNote(仅 {id, content});create 模式保持旧 saveNote 路径。 */
  private commitNoteDraft(): void {
    if (this.noteEditorSnapshot === null) return
    if (this.notesSaving) return
    const content = this.noteDraft.trim()
    if (this.noteEditorMode === 'edit') {
      const id = this.noteEditId
      if (id === null) return
      this.startNoteUpdate(id, content)
      return
    }
    this.startNoteSave('note', this.noteEditorSnapshot, this.noteEditorSig ?? '', content)
  }

  /**
   * #t202g 发起 updateNote(edit 模式保存):params 仅 {id, content}(卡片 B2);只发一次,不调 saveNote。
   * 在飞标志与保存同构(notesSaving/kind='note');重复触发由 commitNoteDraft 守卫忽略。
   */
  private startNoteUpdate(id: string, content: string): void {
    const bridge = this.notesBridge
    if (!bridge) return
    this.notesSaving = true
    this.notesSavingKind = 'note'
    this.notesSavingSig = null
    this.noteEditorError = false
    const gen = this.notesGen
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('updateNote', { id, content }))
    } catch {
      this.settleNoteUpdate(gen, id, null)
      return
    }
    result.then(
      (res) => this.settleNoteUpdate(gen, id, noteFromUpdateResponse(res, id)),
      () => this.settleNoteUpdate(gen, id, null),
    )
    this.requestFrame()
  }

  /**
   * #t202g 更新结算:代际不符/已卸载 → 忽略(迟到响应安全结算)。
   * 成功:仅把 content/updatedAt 并入原记录(其余字段全保留;不重排、不重注批注,
   * 行 index 不变,annotationRects 不变);notice '笔记已更新';关编辑器,焦点回被编辑行。
   * 失败:编辑器保持打开、草稿/错误/可重试(记录与 notice 不动)。
   */
  private settleNoteUpdate(gen: number, id: string, record: NotesRecord | null): void {
    if (this.notesUnmounted || gen !== this.notesGen) return
    this.notesSaving = false
    this.notesSavingKind = null
    this.notesSavingSig = null
    if (record === null) {
      if (this.noteEditorSnapshot !== null) this.noteEditorError = true
      this.requestFrame()
      return
    }
    const idx = this.notesRecords.findIndex((r) => r.id === id)
    if (idx >= 0) {
      const prev = this.notesRecords[idx]
      const next: NotesRecord = {
        ...prev,
        content: typeof record.content === 'string' ? record.content : prev.content,
      }
      if (typeof record.updatedAt === 'string') next.updatedAt = record.updatedAt
      this.notesRecords[idx] = next
    }
    this.notesNotice = '笔记已更新'
    this.closeNoteEditorAfterSave()
    this.requestFrame()
  }

  /** 编辑器按钮激活:保存在飞时忽略(取消/Escape 在飞同样忽略)。 */
  private activateEditorButton(id: string): void {
    if (this.notesSaving) return
    if (id === 'note-editor-cancel') this.cancelNoteEditor()
    else if (id === 'note-editor-save') this.commitNoteDraft()
  }

  /** saveNote 参数(卡片 D.1/E.5 同源):ranges 按选区顺序、项内不带 chapterIndex;首段镜像到顶层。 */
  private buildNoteSaveParams(
    type: 'underline' | 'note',
    snap: EditorSnapshot,
    content: string,
  ): Record<string, unknown> {
    const bridge = this.notesBridge
    if (!bridge) return {}
    return {
      bookId: bridge.bookId,
      type,
      chapterIndex: snap.chapterIndex,
      chapterTitle: snap.chapterTitle,
      chapterUrl: bridge.chapterUrl ?? '',
      page: bridge.page ?? 0,
      quote: snap.quote,
      content,
      anchor: {
        chapterIndex: snap.chapterIndex,
        paragraphIndex: snap.paragraphIndex,
        start: snap.start,
        end: snap.end,
        ranges: snap.ranges.map((r) => ({ paragraphIndex: r.paragraphIndex, start: r.start, end: r.end })),
      },
    }
  }

  /** 发起 saveNote(划线/笔记共用):置在飞标志 → 调用 → 落地(代际 + 选区签名双重保护)。 */
  private startNoteSave(kind: 'underline' | 'note', snap: EditorSnapshot, sig: string, content: string): void {
    const bridge = this.notesBridge
    if (!bridge) return
    const params = this.buildNoteSaveParams(kind, snap, content)
    this.notesSaving = true
    this.notesSavingKind = kind
    this.notesSavingSig = sig
    if (kind === 'note') this.noteEditorError = false
    const gen = this.notesGen
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('saveNote', params))
    } catch {
      this.settleNoteSave(gen, kind, sig, null, '保存失败')
      return
    }
    result.then(
      (res) => this.settleNoteSave(gen, kind, sig, noteFromSaveResponse(res), null),
      () => this.settleNoteSave(gen, kind, sig, null, '保存失败'),
    )
    this.requestFrame()
  }

  /**
   * 保存落地:代际不符/已卸载 → 忽略。成功必并入批注并刷新(即使选区已变,卡片 B.5);
   * notice 仅当选区签名仍一致才写(防旧请求写在新选区上):划线 → '已划线'/'划线失败';
   * 笔记成功 → 关编辑器 + '笔记已保存';笔记失败 → 编辑器状态条(不动选区条 notice)。
   */
  private settleNoteSave(
    gen: number,
    kind: 'underline' | 'note',
    sig: string,
    record: NotesRecord | null,
    error: string | null,
  ): void {
    if (this.notesUnmounted || gen !== this.notesGen) return
    this.notesSaving = false
    this.notesSavingKind = null
    this.notesSavingSig = null
    if (record !== null) {
      this.mergeNoteRecord(record)
      if (this.notesStatus === 'error') {
        // 卡片 C.3:加载失败后成功保存 → 恢复 ready(不清已有 annotations)。
        this.notesStatus = 'ready'
        this.notesError = null
      }
    }
    const sv = this.selectionSnapshot()
    const sigStill = sv !== null && selectionSignature(sv) === sig
    if (kind === 'underline') {
      if (sigStill) this.selectionNotice = error === null ? '已划线' : '划线失败'
      // 与 settleSelectionCopy 同口径:落地写状态后必须排帧,否则画布/语义不刷新。
      this.requestFrame()
      return
    }
    if (error !== null) {
      if (this.noteEditorSnapshot !== null) this.noteEditorError = true
      this.requestFrame()
      return
    }
    if (this.noteEditorSnapshot !== null) {
      this.closeNoteEditorAfterSave()
      if (sigStill) this.selectionNotice = '笔记已保存'
    }
    this.requestFrame()
  }

  /** 并入返回 note:按 id 去重/替换;无 id 按锚点(章+类型+range 序列)去重;并入后同步 annotations。 */
  private mergeNoteRecord(record: NotesRecord): void {
    if (record.type !== 'underline' && record.type !== 'note') return
    let idx = -1
    if (typeof record.id === 'string' && record.id.length > 0) {
      idx = this.notesRecords.findIndex((r) => r.id === record.id)
    } else {
      const key = noteAnchorKey(record)
      idx = this.notesRecords.findIndex((r) => noteAnchorKey(r) === key)
    }
    if (idx >= 0) this.notesRecords[idx] = record
    else this.notesRecords.push(record)
    // #t202f 并入后按展示口径重排(行 index 与面板布局同源)。
    this.notesRecords = sortNotesPanelRecords(this.notesRecords)
    this.reader.setAnnotations(this.mapRecordsToAnnotations(this.notesRecords))
  }

  /** 编辑器输入路由(画布事件):按钮命中激活;keydown 走键盘分支;其余吞掉(模态——背景不改选区、不关闭)。 */
  private onEditorInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'keydown':
        this.handleEditorKey(ev as RenderInputEvent & { type: 'keydown' })
        return
      case 'pointerdown': {
        const id = this.hitEditorButton(ev.x, ev.y)
        if (id !== null) this.editorPress = { id, x0: ev.x, y0: ev.y, moved: false }
        // 面板外/背景:吞掉(卡片 E.3:不得改选区、不得关闭)。
        return
      }
      case 'pointermove': {
        const press = this.editorPress
        if (press && !press.moved) {
          const dx = ev.x - press.x0
          const dy = ev.y - press.y0
          if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) press.moved = true
        }
        return
      }
      case 'pointerup': {
        const press = this.editorPress
        this.editorPress = null
        if (press === null || press.moved) return
        const id = this.hitEditorButton(ev.x, ev.y)
        if (id !== null && id === press.id) this.activateEditorButton(id)
        return
      }
      default:
        return // wheel/touch 等:全部吞掉(模态)。
    }
  }

  /** 编辑器按钮命中(取消/保存;布局取本帧)。 */
  private hitEditorButton(x: number, y: number): string | null {
    const layout = this.layoutEditor
    if (!layout) return null
    if (this.rectHit(layout.cancel, x, y)) return 'note-editor-cancel'
    if (this.rectHit(layout.save, x, y)) return 'note-editor-save'
    return null
  }

  /** 编辑器键盘(画布焦点路径):Escape=取消、Tab=循环、Enter/空格=激活聚焦按钮;其余键吞掉。 */
  private handleEditorKey(ev: RenderInputEvent & { type: 'keydown' }): void {
    if (ev.key === 'Escape') {
      this.cancelNoteEditor() // 在飞时内部忽略。
      return
    }
    if (ev.key === 'Tab') {
      this.cycleEditorFocus(ev.shiftKey ? -1 : 1)
      return
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
      this.activateEditorButton(this.focusId)
    }
  }

  /** 编辑器焦点循环:textarea(原生焦点)↔ 取消 ↔ 保存(Tab/Shift+Tab,焦点不逃出模态)。 */
  private cycleEditorFocus(dir: 1 | -1): void {
    if (this.notesSaving) return // 保存在飞:按钮禁用,焦点不动。
    const order: Array<string | null> = [null, 'note-editor-cancel', 'note-editor-save']
    let cur = 0
    if (this.focusId === 'note-editor-cancel') cur = 1
    else if (this.focusId === 'note-editor-save') cur = 2
    const next = order[(cur + dir + 3) % 3]
    this.focusId = next
    if (next === null) {
      // 回到 textarea:恢复原生焦点( normally 已聚焦;失焦过则重聚焦)。
      this.nativeEditorLayer?.focusField('note-content')
    } else {
      // #t202d-fix F1:语义焦点落到 GPU 按钮时,真实 DOM 焦点必须离开 textarea——
      // blur 原生字段并把键盘焦点交给画布(tabIndex=0,keydown 监听挂画布上):
      // 键入不再进 textarea,Enter/Space 走画布键盘路径、只激活聚焦按钮一次。
      this.nativeEditorLayer?.blurField()
      this.focusCanvas()
    }
    this.requestFrame()
  }

  /**
   * 宿主级 keydown(原生字段聚焦路径):仅当 activeElement 是原生字段才拦截
   * (画布焦点路径走 handleEditorKey,避免双处理)。IME 组合期间不拦截
   * (Enter 确认候选、Escape 取消组合都属原生字段);focusId 为 null 时
   * Enter/空格放行 textarea(换行/空格字符)。
   */
  private attachEditorHostKeydown(): void {
    const host = this.notesBridge ? this.notesBridge.nativeHost : undefined
    if (!host || this.editorHostKeydown) return
    const handler = (ev: KeyboardEvent): void => {
      if (this.noteEditorSnapshot === null) return
      if (ev.isComposing) return
      // #t202d-fix F1:判据取事件目标(焦点所在元素)而非 document.activeElement——
      // 语义焦点在 GPU 按钮时真实焦点在画布上,keydown 从画布冒泡到 host;若按
      // activeElement 判定会因画布无 data-native-field 而跳过,与画布键盘监听双处理
      // (Tab 走两圈)。按目标判定:textarea 冒泡→host 处理;画布冒泡→画布监听处理,互斥。
      const target = ev.target
      if (!(target instanceof HTMLElement) || !target.hasAttribute('data-native-field')) return
      if (ev.key === 'Tab') {
        ev.preventDefault()
        ev.stopPropagation()
        this.cycleEditorFocus(ev.shiftKey ? -1 : 1)
        return
      }
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        this.cancelNoteEditor()
        return
      }
      if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
        ev.preventDefault()
        ev.stopPropagation()
        this.activateEditorButton(this.focusId)
      }
    }
    host.addEventListener('keydown', handler)
    this.editorHostKeydown = handler
    // #t202d-fix F1:语义焦点在 GPU 按钮时真实焦点在画布,此时 CJK/IME 的
    // Input.insertText 会绕过 blurField——画布非可编辑元素,Chromium 把注入重定向到
    // 唯一可编辑元素(textarea)并夺焦,导致「按钮聚焦但键入仍进 textarea」。捕获阶段
    // 拦截 beforeinput:按钮聚焦期间编辑器的任何输入注入一律取消,focusId 保持按钮、
    // 真实焦点留在画布;focusId=null(textarea 聚焦)不拦截,正常输入不受影响。
    const beforeGuard = (ev: Event): void => {
      if (this.noteEditorSnapshot === null) return
      if (this.focusId === 'note-editor-cancel' || this.focusId === 'note-editor-save') {
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
    document.addEventListener('beforeinput', beforeGuard, true)
    this.editorBeforeInputGuard = beforeGuard
  }

  /** 销毁编辑器原生层:摘宿主监听 + destroy 叠层(离开编辑器后 DOM 不得残留 note-content 字段)。 */
  private destroyEditorNativeLayer(): void {
    const host = this.notesBridge ? this.notesBridge.nativeHost : undefined
    if (this.editorHostKeydown && host) host.removeEventListener('keydown', this.editorHostKeydown)
    this.editorHostKeydown = null
    if (this.editorBeforeInputGuard) document.removeEventListener('beforeinput', this.editorBeforeInputGuard, true)
    this.editorBeforeInputGuard = null
    if (this.nativeEditorLayer) {
      this.nativeEditorLayer.destroy()
      this.nativeEditorLayer = null
    }
  }

  /**
   * 每帧同步编辑器原生 textarea:创建/复用层、几何与 GPU 面板输入框同源、值=草稿镜像。
   * shouldAdoptExternalValue 保证聚焦/组合期间不覆盖 DOM 值(native-input.ts 约束);
   * 编辑器未打开 → 销毁层。
   */
  private syncEditorNativeLayer(): void {
    if (this.noteEditorSnapshot === null) {
      if (this.nativeEditorLayer) this.destroyEditorNativeLayer()
      return
    }
    const host = this.notesBridge ? this.notesBridge.nativeHost : undefined
    if (!host) {
      // 无宿主(不应发生——按钮已禁用):防御性关闭。
      this.cancelNoteEditor()
      return
    }
    const layout = this.layoutEditor
    if (!layout) return // 本帧未布局(首帧前):等下一帧。
    if (!this.nativeEditorLayer || this.nativeEditorLayer.root.parentNode !== host) {
      this.destroyEditorNativeLayer()
      this.nativeEditorLayer = new NativeInputLayer({
        container: host,
        tokens: this.tokens,
        onEvent: (rec) => this.onEditorEvent(rec),
      })
      this.attachEditorHostKeydown()
    } else {
      this.nativeEditorLayer.setTokens(this.tokens)
    }
    const r = layout.textarea
    this.nativeEditorLayer.setFields([
      {
        id: 'note-content',
        name: '笔记内容',
        kind: 'textarea',
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        value: this.noteDraft,
        placeholder: '写笔记',
      },
    ])
    if (this.editorNeedFocus) {
      this.editorNeedFocus = false
      this.nativeEditorLayer.focusField('note-content')
    }
  }

  /** 原生字段事件 → 草稿:input/change/blur/compositionend 都镜像 DOM 值(组合期间也镜像,保存用最新值)。 */
  private onEditorEvent(rec: NativeFieldEventRecord): void {
    if (this.noteEditorSnapshot === null) return
    if (rec.fieldId !== 'note-content') return
    if (rec.type === 'focus') {
      // #t202d-fix F1:textarea 被点击/指针/循环拿回真实焦点时复位语义焦点——
      // 按钮聚焦与真实焦点互斥;否则残留 focusId 会造成「按钮聚焦但键入仍进
      // textarea」与 Enter/Space 误激活旧按钮。focusId=null=文本输入归 textarea。
      if (this.focusId === 'note-editor-cancel' || this.focusId === 'note-editor-save') this.focusId = null
      this.requestFrame()
      return
    }
    if (rec.type === 'input' || rec.type === 'change' || rec.type === 'blur' || rec.type === 'compositionend') {
      this.noteDraft = rec.value
      this.requestFrame()
    }
  }

  /** 编辑器布局(纯函数:绘制/命中/语义/原生字段规格同源;null = 未打开或视口非法)。 */
  private computeEditorLayout(): EditorLayout | null {
    if (this.noteEditorSnapshot === null) return null
    const W = this.envWidth()
    const H = this.envHeight()
    if (W <= 0 || H <= 0) return null
    const dw = Math.min(EDITOR_W, Math.max(240, W - 16))
    const gapTQ = 2
    const gapQA = 2
    const gapAS = 2
    const gapSB = 4
    const dh =
      EDITOR_PAD * 2 +
      EDITOR_TITLE_H +
      gapTQ +
      EDITOR_QUOTE_H +
      gapQA +
      EDITOR_AREA_H +
      gapAS +
      EDITOR_STATUS_H +
      gapSB +
      EDITOR_BTN_H
    const x = Math.round((W - dw) / 2)
    const y = Math.round(Math.min(Math.max((H - dh) / 2, 8), Math.max(8, H - dh - 8)))
    const pad = EDITOR_PAD
    let cy = y + pad
    const title: SemanticRect = { x: x + pad, y: cy, width: dw - pad * 2, height: EDITOR_TITLE_H }
    cy += EDITOR_TITLE_H + gapTQ
    const quote: SemanticRect = { x: x + pad, y: cy, width: dw - pad * 2, height: EDITOR_QUOTE_H }
    cy += EDITOR_QUOTE_H + gapQA
    const textarea: SemanticRect = { x: x + pad, y: cy, width: dw - pad * 2, height: EDITOR_AREA_H }
    cy += EDITOR_AREA_H + gapAS
    const status: SemanticRect = { x: x + pad, y: cy, width: dw - pad * 2, height: EDITOR_STATUS_H }
    cy += EDITOR_STATUS_H + gapSB
    const btnW = Math.floor((dw - pad * 2 - SEL_BTN_GAP) / 2)
    const cancel: SemanticRect = { x: x + pad, y: cy, width: btnW, height: EDITOR_BTN_H }
    const save: SemanticRect = {
      x: x + pad + btnW + SEL_BTN_GAP,
      y: cy,
      width: dw - pad * 2 - btnW - SEL_BTN_GAP,
      height: EDITOR_BTN_H,
    }
    return { dialog: { x, y, width: dw, height: dh }, title, quote, textarea, status, cancel, save }
  }

  /** 笔记编辑器绘制(卡片 E.2):遮罩 + 纸色面板 + 标题/引用/状态 + 按钮行;textarea 区由原生字段叠层。 */
  private drawNoteEditor(env: SceneEnv): void {
    if (this.noteEditorSnapshot === null) {
      this.layoutEditor = null
      return
    }
    const layout = this.computeEditorLayout()
    if (!layout) return
    this.layoutEditor = layout
    const tokens = this.tokens
    const d = env.draw
    const text = this.text
    // 遮罩:背景压暗(模态)。
    d.rect(0, 0, env.width, env.height, rgba(tokens.ink, 120))
    // 面板:外描边 + 纸色底(与动作条 pill 同手法)。
    d.roundRect(layout.dialog.x, layout.dialog.y, layout.dialog.width, layout.dialog.height, 12, rgba(tokens.line))
    d.roundRect(
      layout.dialog.x + 1,
      layout.dialog.y + 1,
      layout.dialog.width - 2,
      layout.dialog.height - 2,
      11,
      rgba(tokens.paper2),
    )
    // 标题。
    if (text) {
      text.drawText(
        env,
        // #t202g 标题文字与语义同源:edit 模式'编辑笔记';create 模式'笔记'不变。
        this.noteEditorMode === 'edit' ? '编辑笔记' : '笔记',
        layout.title.x,
        layout.title.y + (EDITOR_TITLE_H - FONT_EDITOR_TITLE) / 2,
        FONT_EDITOR_TITLE,
        css(tokens.ink),
        { align: 'left' },
      )
    }
    // 引用区:稍暗底 + 引用文字(过长截断)。
    d.roundRect(layout.quote.x, layout.quote.y, layout.quote.width, layout.quote.height, 6, rgba(tokens.paper, 160))
    if (text) {
      text.drawText(
        env,
        this.editorQuoteText(),
        layout.quote.x + 8,
        layout.quote.y + (EDITOR_QUOTE_H - FONT_EDITOR_QUOTE) / 2,
        FONT_EDITOR_QUOTE,
        css(tokens.ink3),
        { align: 'left', maxWidth: layout.quote.width - 16 },
      )
    }
    // 文本域区:描边 + 纸底(原生 textarea 恰好叠在这里;几何同源)。
    d.roundRect(layout.textarea.x, layout.textarea.y, layout.textarea.width, layout.textarea.height, 6, rgba(tokens.line))
    d.roundRect(
      layout.textarea.x + 1,
      layout.textarea.y + 1,
      layout.textarea.width - 2,
      layout.textarea.height - 2,
      5,
      rgba(tokens.paper),
    )
    // 状态行(错误时显示)。
    if (this.noteEditorError && text) {
      text.drawText(
        env,
        this.noteEditorMode === 'edit' ? '更新失败' : '保存失败',
        layout.status.x,
        layout.status.y + (EDITOR_STATUS_H - FONT_EDITOR_STATUS) / 2,
        FONT_EDITOR_STATUS,
        css(tokens.danger),
        { align: 'left' },
      )
    }
    // 按钮:取消(幽灵)/保存(主色);焦点环与动作条同口径。
    this.drawEditorButton(env, 'note-editor-cancel', layout.cancel, '取消', false)
    this.drawEditorButton(env, 'note-editor-save', layout.save, '保存', true)
  }

  /** 编辑器按钮绘制:主色=accent 底 / 幽灵=line 描边+纸底;焦点环 accentSoft;禁用文字 ink3。 */
  private drawEditorButton(env: SceneEnv, id: string, rect: SemanticRect, label: string, primary: boolean): void {
    const tokens = this.tokens
    const d = env.draw
    const disabled = this.notesSaving
    const focused = this.focusId === id && !disabled
    const fill = primary ? tokens.accent : tokens.paper2
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(fill))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(primary ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(fill))
    }
    const text = this.text
    if (!text) return
    const color = disabled ? css(tokens.ink3) : css(primary ? tokens.paper : tokens.ink)
    text.drawText(env, label, rect.x + rect.width / 2, rect.y + (EDITOR_BTN_H - FONT_SEL) / 2, FONT_SEL, color, {
      align: 'center',
      maxWidth: rect.width - 8,
    })
  }

  /** 引用显示文字:超过 EDITOR_QUOTE_MAX 截断加省略号;#t202g edit 模式空 quote 显占位(不崩)。 */
  private editorQuoteText(): string {
    const q = this.noteEditorQuote
    if (q.length === 0) return this.noteEditorMode === 'edit' ? '(无引文)' : q
    return q.length > EDITOR_QUOTE_MAX ? q.slice(0, EDITOR_QUOTE_MAX - 1) + '…' : q
  }

  /** 编辑器语义节点(模态:dialog + heading + quote + status(错误时) + 取消/保存)。 */
  private editorSemNodes(): SemanticNode[] {
    const layout = this.layoutEditor
    if (!layout) return []
    // #t202g 标题语义与绘制同源:edit 模式'编辑笔记';create 模式'笔记'。
    const titleName = this.noteEditorMode === 'edit' ? '编辑笔记' : '笔记'
    const nodes: SemanticNode[] = [
      { id: 'note-editor-dialog', role: 'dialog', name: titleName, bounds: layout.dialog, states: { modal: true } },
      { id: 'note-editor-title', role: 'heading', name: titleName, bounds: layout.title },
      { id: 'note-editor-quote', role: 'status', name: this.editorQuoteText(), bounds: layout.quote },
    ]
    if (this.noteEditorError) {
      nodes.push({
        id: 'note-editor-status',
        role: 'alert',
        name: this.noteEditorMode === 'edit' ? '更新失败' : '保存失败',
        bounds: layout.status,
        states: { error: true },
      })
    }
    const disabled = this.notesSaving
    const busy = this.notesSaving && this.notesSavingKind === 'note'
    nodes.push({
      id: 'note-editor-cancel',
      role: 'button',
      name: '取消',
      bounds: layout.cancel,
      states: { focused: this.focusId === 'note-editor-cancel' && !disabled, ...(disabled ? { disabled: true } : {}) },
    })
    nodes.push({
      id: 'note-editor-save',
      role: 'button',
      name: '保存',
      bounds: layout.save,
      states: {
        focused: this.focusId === 'note-editor-save' && !disabled,
        ...(disabled ? { disabled: true } : {}),
        ...(busy ? { busy: true } : {}),
      },
    })
    return nodes
  }

  // ---------- 语义节点 ----------

  // ---------- #t202e 书签桥:加载/切换/面板/跳转/删除 ----------

  /** 书签视图(无桥 = null;statePublic 同源)。 */
  private bookmarksView(): ReaderBookmarksView | null {
    if (!this.bookmarksBridge) return null
    const current = this.currentBookmark() !== null
    return {
      status: this.bookmarksStatus,
      error: this.bookmarksError,
      count: this.bookmarkRecords.length,
      current,
      panelOpen: this.bookmarksPanelOpen,
      busy: this.bookmarksBusy || this.bookmarksJumping,
      notice: this.bookmarksNotice,
      label: current ? '取消书签' : '加书签',
    }
  }

  /** 当前阅读位置是否已有书签:取 reader 当前锚点,按 type/chapterIndex/anchor(或 page)匹配。 */
  private currentBookmark(): BookmarkRecord | null {
    const bridge = this.bookmarksBridge
    if (!bridge) return null
    const anchor = this.reader.currentAnchor()
    if (!anchor) return null
    const page = bridge.page ?? 0
    for (const rec of this.bookmarkRecords) {
      if (bookmarkMatchesCurrent(rec, anchor.chapterIndex, anchor.paragraphIndex, page)) return rec
    }
    return null
  }

  /** 加载书签列表(构造/重试/错误后打开面板);代际+变更序号守卫,失败置 error 不抛错。 */
  private loadBookmarks(): void {
    const bridge = this.bookmarksBridge
    if (!bridge) return
    const gen = ++this.bookmarksGen
    const mutationSeq = this.bookmarksMutationSeq
    this.bookmarksStatus = 'loading'
    this.bookmarksError = null
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('listBookmarks', { bookId: bridge.bookId }))
    } catch {
      this.settleBookmarks(gen, mutationSeq, '书签加载失败')
      return
    }
    result.then(
      (res) => this.settleBookmarks(gen, mutationSeq, null, res),
      () => this.settleBookmarks(gen, mutationSeq, '书签加载失败'),
    )
  }

  /** 打开面板时的静默重拉:保持 ready 显示缓存;失败置 error(重试可恢复)。 */
  private refetchBookmarks(): void {
    const bridge = this.bookmarksBridge
    if (!bridge) return
    const gen = ++this.bookmarksGen
    const mutationSeq = this.bookmarksMutationSeq
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('listBookmarks', { bookId: bridge.bookId }))
    } catch {
      this.settleBookmarks(gen, mutationSeq, '书签加载失败')
      return
    }
    result.then(
      (res) => this.settleBookmarks(gen, mutationSeq, null, res),
      () => this.settleBookmarks(gen, mutationSeq, '书签加载失败'),
    )
  }

  /**
   * listBookmarks 结算:代际/卸载守卫;解析失败也按 error 处理(不假装成功)。
   * #t202e-fix B1:响应发起后已有成功 save/delete 结算(变更序号已变)→ 该响应早于变更,
   * 迟到不得覆盖变更后的记录/状态(成功与失败响应一并忽略;最新列请求结果仍可应用)。
   * #t202e-fix2:B1 的「忽略」不得放任最新列请求的状态悬空——loadBookmarks 置 loading 后
   * openBookmarksPanel 对 loading 不再发请求、toggleBookmark 要求 ready,此处直接 return
   * 会让 status 永久停在 loading(关闭重开也卡死)。变更序号不匹配时:记录/notice/error
   * 一律不动(过期响应既不覆盖也不把它的失败写成 error),但若当前仍是 loading 必须结算
   * 为 ready(error=null + requestFrame),让面板交互恢复;已是 ready/error 等其他状态
   * 则保持既有用户可见状态不破坏。
   */
  private settleBookmarks(gen: number, mutationSeq: number, error: string | null, res?: unknown): void {
    if (this.bookmarksUnmounted || gen !== this.bookmarksGen) return
    if (mutationSeq !== this.bookmarksMutationSeq) {
      if (this.bookmarksStatus === 'loading') {
        this.bookmarksStatus = 'ready'
        this.bookmarksError = null
        this.requestFrame()
      }
      return
    }
    if (error !== null) {
      this.bookmarksStatus = 'error'
      this.bookmarksError = error
      this.requestFrame()
      return
    }
    const records = parseBookmarksResponse(res)
    if (records === null) {
      this.bookmarksStatus = 'error'
      this.bookmarksError = '书签加载失败'
      this.requestFrame()
      return
    }
    this.bookmarkRecords = records
    this.bookmarksStatus = 'ready'
    this.bookmarksError = null
    this.requestFrame()
  }

  /** bookmark 条目切换:有 current → 删除;无 → 按当前锚点保存(无锚/未 ready/在飞忽略)。 */
  private toggleBookmark(): void {
    const bridge = this.bookmarksBridge
    if (!bridge) return
    if (this.bookmarksBusy || this.bookmarksJumping) return
    if (this.bookmarksStatus !== 'ready') return
    const current = this.currentBookmark()
    if (current) {
      this.deleteBookmarkRecord(current, '已取消书签', '删除失败')
      return
    }
    const anchor = this.reader.currentAnchor()
    if (!anchor) return // 无当前锚点:忽略(不调 RPC、不置 busy)。
    this.bookmarksBusy = true
    const params: Record<string, unknown> = {
      bookId: bridge.bookId,
      type: 'bookmark',
      chapterIndex: anchor.chapterIndex,
      chapterTitle: this.chapterTitleOf(anchor.chapterIndex),
      chapterUrl: bridge.chapterUrl ?? '',
      page: bridge.page ?? 0,
      anchor: {
        chapterIndex: anchor.chapterIndex,
        paragraphIndex: anchor.paragraphIndex,
        charOffset: anchor.charOffset,
      },
    }
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('saveBookmark', params))
    } catch {
      this.settleBookmarkSave(false)
      return
    }
    result.then(
      (res) => this.settleBookmarkSave(true, res),
      () => this.settleBookmarkSave(false),
    )
    this.requestFrame()
  }

  /**
   * saveBookmark 结算:成功并入(同 id 替换)重排;非法/空后台重拉;失败保持原记录。
   * #t202e-fix B1:结算只认卸载守卫,不走列表代际——面板打开/refetch 递增列代际
   * 不得丢弃本结算(busy 必复位);成功并入后递增变更序号,令发起于此前的迟到列表响应作废。
   */
  private settleBookmarkSave(ok: boolean, res?: unknown): void {
    if (this.bookmarksUnmounted) return
    this.bookmarksBusy = false
    if (!ok) {
      // 保存失败:保持原记录/current,写失败提示;busy 必复位。
      this.bookmarksNotice = '保存失败'
      this.requestFrame()
      return
    }
    const rec = bookmarkFromSaveResponse(res)
    if (!rec) {
      // server 返回非法/空:不假装成功,后台重拉列表。
      this.loadBookmarks()
      return
    }
    const idx = this.bookmarkRecords.findIndex((r) => r.id === rec.id)
    if (idx >= 0) this.bookmarkRecords[idx] = rec
    else this.bookmarkRecords.push(rec)
    this.bookmarkRecords = sortBookmarkRecords(this.bookmarkRecords)
    this.bookmarksMutationSeq++
    this.bookmarksNotice = '已加书签'
    this.requestFrame()
  }

  /** 删除书签(more 切换与面板行删除共用):在飞防重入;成功移除,失败保留并提示。 */
  private deleteBookmarkRecord(rec: BookmarkRecord, successNotice: string, failureNotice: string): void {
    const bridge = this.bookmarksBridge
    if (!bridge || this.bookmarksBusy || this.bookmarksJumping) return
    this.bookmarksBusy = true
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('deleteBookmark', { id: rec.id }))
    } catch {
      this.settleBookmarkDelete(false, rec.id, failureNotice)
      return
    }
    result.then(
      (res) => {
        // 响应显式 deleted=false 也按失败处理(不假装成功)。
        const failed =
          typeof res === 'object' && res !== null && 'deleted' in res && !(res as Record<string, unknown>).deleted
        this.settleBookmarkDelete(!failed, rec.id, successNotice)
      },
      () => this.settleBookmarkDelete(false, rec.id, failureNotice),
    )
    this.requestFrame()
  }

  /**
   * deleteBookmark 结算:#t202e-fix B1 同 save——只认卸载守卫,不走列表代际;
   * 成功移除后递增变更序号,令发起于此前的迟到列表响应作废。
   */
  private settleBookmarkDelete(ok: boolean, id: string, notice: string): void {
    if (this.bookmarksUnmounted) return
    this.bookmarksBusy = false
    if (!ok) {
      // 删除失败:保留行并提示;busy 必复位。
      this.bookmarksNotice = notice
      this.requestFrame()
      return
    }
    this.bookmarkRecords = this.bookmarkRecords.filter((r) => r.id !== id)
    this.bookmarksMutationSeq++
    this.bookmarksNotice = notice
    this.requestFrame()
  }

  /** 打开书签面板(模态):关 more、复位滚动/焦点;ready 静默重拉(缓存先显示)。 */
  private openBookmarksPanel(): void {
    if (!this.bookmarksBridge) return
    this.moreOpen = false
    this.layoutPanel = null
    this.bookmarksPanelOpen = true
    this.bookmarksScrollTop = 0
    this.focusId = null
    this.bookmarksPress = null
    this.bookmarksDrag = null
    this.bookmarksSwallowUp = false
    if (this.bookmarksStatus === 'ready') this.refetchBookmarks()
    else if (this.bookmarksStatus === 'error') this.loadBookmarks()
    this.requestFrame()
  }

  /** 关闭书签面板:复位滚动/press/drag,真实焦点交还画布(与编辑器同口径)。 */
  private closeBookmarksPanel(): void {
    if (!this.bookmarksPanelOpen) return
    this.bookmarksPanelOpen = false
    this.bookmarksScrollTop = 0
    this.bookmarksPress = null
    this.bookmarksDrag = null
    this.focusId = null
    this.focusCanvas()
    this.requestFrame()
  }

  /** Tab 循环集:关闭 + 重试(错误态)+ 可见行跳转/删除(按行序)。 */
  private bookmarksFocusable(): string[] {
    const layout = this.layoutBookmarks
    if (!layout) return ['bookmarks-close']
    const list: string[] = ['bookmarks-close']
    if (layout.retry) list.push('bookmarks-retry')
    for (const row of layout.rows) {
      list.push(`bookmark-jump-${row.index}`)
      list.push(`bookmark-delete-${row.index}`)
    }
    return list
  }

  private onBookmarksInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'pointerdown':
        this.onBookmarksPointerDown(ev)
        return
      case 'pointermove':
        this.onBookmarksPointerMove(ev)
        return
      case 'pointerup':
        this.onBookmarksPointerUp(ev)
        return
      case 'wheel':
        this.onBookmarksWheel(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        // 触摸激活/滚动走 pointer 事件;touch* 一律吞掉(避免双触发)。
        return
      case 'keydown':
        this.onBookmarksKeyDown(ev)
        return
      default:
        return
    }
  }

  private onBookmarksPointerDown(ev: BookmarksPointerEvent): void {
    const layout = this.layoutBookmarks
    if (!layout) {
      // 首帧未布局(极小窗口):按遮罩口径关闭。
      this.closeBookmarksPanel()
      return
    }
    const x = ev.x
    const y = ev.y
    if (this.rectHit(layout.close, x, y)) {
      this.bookmarksPress = { id: 'bookmarks-close', x0: x, y0: y, moved: false }
      this.bookmarksDrag = null
      return
    }
    if (layout.retry && this.rectHit(layout.retry, x, y)) {
      this.bookmarksPress = { id: 'bookmarks-retry', x0: x, y0: y, moved: false }
      this.bookmarksDrag = null
      return
    }
    for (const row of layout.rows) {
      if (this.rectHit(row.jump, x, y)) {
        this.bookmarksPress = { id: `bookmark-jump-${row.index}`, x0: x, y0: y, moved: false }
        this.bookmarksDrag = null
        return
      }
      if (this.rectHit(row.del, x, y)) {
        this.bookmarksPress = { id: `bookmark-delete-${row.index}`, x0: x, y0: y, moved: false }
        this.bookmarksDrag = null
        return
      }
    }
    if (this.rectHit(layout.panel, x, y)) {
      // 面板内非按钮区(列表空白/消息区):启动拖动滚动跟踪。
      this.bookmarksPress = null
      this.bookmarksDrag = { pointerId: ev.pointerId, startY: y, startScrollTop: this.bookmarksScrollTop, moved: false }
      return
    }
    // 面板外(遮罩):关闭面板;吞掉随后的 pointerup/touchend(不透传背景)。
    this.bookmarksSwallowUp = true
    this.closeBookmarksPanel()
  }

  private onBookmarksPointerMove(ev: BookmarksPointerEvent): void {
    if (this.bookmarksPress) {
      const dx = ev.x - this.bookmarksPress.x0
      const dy = ev.y - this.bookmarksPress.y0
      if (!this.bookmarksPress.moved && dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) {
        // 拖出按钮:取消 press;起点在列表区则转为拖动滚动。
        const layout = this.layoutBookmarks
        this.bookmarksPress.moved = true
        if (layout && this.rectHit(layout.list, this.bookmarksPress.x0, this.bookmarksPress.y0)) {
          this.bookmarksDrag = {
            pointerId: ev.pointerId,
            startY: this.bookmarksPress.y0,
            startScrollTop: this.bookmarksScrollTop,
            moved: true,
          }
          // press 交棒给 drag:后续 move 才走拖动滚动分支(press 仍在会挡住)。
          this.bookmarksPress = null
        }
      }
      return
    }
    if (this.bookmarksDrag && ev.pointerId === this.bookmarksDrag.pointerId) {
      const dy = ev.y - this.bookmarksDrag.startY
      if (Math.abs(dy) > 2) this.bookmarksDrag.moved = true
      this.bookmarksScrollTop = this.bookmarksDrag.startScrollTop - dy
      this.clampBookmarksScroll()
      this.requestFrame()
    }
  }

  private onBookmarksPointerUp(ev: BookmarksPointerEvent): void {
    if (this.bookmarksDrag) {
      this.bookmarksDrag = null
      this.requestFrame()
      return
    }
    const press = this.bookmarksPress
    this.bookmarksPress = null
    if (!press || press.moved) return
    // 同按钮释放才激活(与壳层按钮同口径)。
    if (this.hitAtBookmarks(press.id, ev.x, ev.y) !== press.id) return
    this.activateBookmarksId(press.id)
  }

  private onBookmarksWheel(ev: RenderInputEvent): void {
    if (ev.type !== 'wheel') return
    const layout = this.layoutBookmarks
    if (!layout) return
    // 仅面板内滚轮滚动列表;遮罩上滚轮不滚动背景(模态屏蔽)。
    if (!this.rectHit(layout.panel, ev.x, ev.y)) return
    this.bookmarksScrollTop += ev.deltaY
    this.clampBookmarksScroll()
    this.requestFrame()
  }

  private onBookmarksKeyDown(ev: RenderInputEvent): void {
    if (ev.type !== 'keydown') return
    if (ev.key === 'Escape') {
      this.closeBookmarksPanel()
      return
    }
    if (ev.key === 'Tab') {
      const list = this.bookmarksFocusable()
      if (list.length === 0) return
      const cur = this.focusId !== null && list.includes(this.focusId) ? list.indexOf(this.focusId) : -1
      const next = ev.shiftKey ? (cur <= 0 ? list.length - 1 : cur - 1) : (cur + 1) % list.length
      this.focusId = list[next]
      this.requestFrame()
      return
    }
    if (ev.key === 'Enter' || ev.key === ' ') {
      if (this.focusId !== null) this.activateBookmarksId(this.focusId)
    }
  }

  /** 滚动偏移钳制(布局同源;列表未超出时为 0)。 */
  private clampBookmarksScroll(): void {
    const layout = this.layoutBookmarks
    if (!layout) return
    const max = Math.max(0, layout.contentH - layout.list.height)
    this.bookmarksScrollTop = Math.min(Math.max(0, this.bookmarksScrollTop), max)
  }

  /** 面板按钮命中复核(同按钮释放才激活)。 */
  private hitAtBookmarks(id: string, x: number, y: number): string | null {
    const layout = this.layoutBookmarks
    if (!layout) return null
    if (id === 'bookmarks-close' && this.rectHit(layout.close, x, y)) return id
    if (id === 'bookmarks-retry' && layout.retry && this.rectHit(layout.retry, x, y)) return id
    for (const row of layout.rows) {
      if (id === `bookmark-jump-${row.index}` && this.rectHit(row.jump, x, y)) return id
      if (id === `bookmark-delete-${row.index}` && this.rectHit(row.del, x, y)) return id
    }
    return null
  }

  private activateBookmarksId(id: string): void {
    if (id === 'bookmarks-close') {
      this.closeBookmarksPanel()
      return
    }
    if (id === 'bookmarks-retry') {
      this.loadBookmarks()
      return
    }
    if (id.startsWith('bookmark-jump-')) {
      this.activateBookmarkJump(Number(id.slice('bookmark-jump-'.length)))
      return
    }
    if (id.startsWith('bookmark-delete-')) {
      this.activateBookmarkDelete(Number(id.slice('bookmark-delete-'.length)))
    }
  }

  /**
   * 行跳转:有锚点 → 同章 scrollToAnchor(同步即成功)/跨章 await openChapter(目标锚点);
   * 无锚点旧书签 → await openChapter(章首)。成功关面板 + focusCanvas;失败面板保留并提示。
   */
  private activateBookmarkJump(index: number): void {
    if (this.bookmarksBusy || this.bookmarksJumping) return
    const rec = this.bookmarkRecords[index]
    if (!rec) return
    this.bookmarksJumping = true
    this.requestFrame()
    const fail = (): void => {
      // #t202e-fix B1:结算只认卸载守卫;列表代际变化(面板 refetch 等)不得丢弃本结算。
      if (this.bookmarksUnmounted) return
      this.bookmarksJumping = false
      // 跳转失败/openChapter false/抛错:面板保留并提示(不得静默关闭)。
      this.bookmarksNotice = '跳转失败'
      this.requestFrame()
    }
    void (async () => {
      try {
        if (rec.anchor) {
          const target = {
            chapterIndex: rec.anchor.chapterIndex,
            paragraphIndex: rec.anchor.paragraphIndex,
            charOffset: rec.anchor.charOffset,
          }
          const rs = this.reader.statePublic()
          const currentChapter = rs.anchor
            ? rs.anchor.chapterIndex
            : (this.reader.currentAnchor()?.chapterIndex ?? -1)
          if (target.chapterIndex === currentChapter) {
            this.reader.scrollToAnchor(target) // 同章:同步滚动,视为成功。
          } else {
            const ok = await this.reader.openChapter(target.chapterIndex, target)
            if (!ok) {
              fail()
              return
            }
          }
        } else {
          // 无锚点旧书签:回到对应章首。
          const ok = await this.reader.openChapter(rec.chapterIndex)
          if (!ok) {
            fail()
            return
          }
        }
        if (this.bookmarksUnmounted) return
        this.bookmarksJumping = false
        this.closeBookmarksPanel()
      } catch {
        fail()
      }
    })()
  }

  /** 行删除:deleteBookmark({id});成功删行/计数递减,失败保留行并提示。 */
  private activateBookmarkDelete(index: number): void {
    const rec = this.bookmarkRecords[index]
    if (!rec) return
    this.deleteBookmarkRecord(rec, '已删除', '删除失败')
  }

  /** 书签面板语义节点(绘制/命中同源;仅可见行与消息块;name 必填)。 */
  private bookmarksSemNodes(): SemanticNode[] {
    const layout = this.layoutBookmarks
    if (!layout) return []
    const busy = this.bookmarksBusy || this.bookmarksJumping
    const nodes: SemanticNode[] = [
      { id: 'bookmarks-dialog', role: 'dialog', name: '书签', bounds: layout.panel, states: { modal: true } },
      { id: 'bookmarks-heading', role: 'heading', name: '书签', parent: 'bookmarks-dialog' },
      {
        id: 'bookmarks-count',
        role: 'status',
        name: `${this.bookmarkRecords.length} 个`,
        parent: 'bookmarks-dialog',
      },
      {
        id: 'bookmarks-close',
        role: 'button',
        name: '关闭',
        bounds: layout.close,
        states: { focused: this.focusId === 'bookmarks-close' },
        parent: 'bookmarks-dialog',
      },
    ]
    if (layout.notice && this.bookmarksNotice) {
      nodes.push({
        id: 'bookmarks-notice',
        role: 'status',
        name: this.bookmarksNotice,
        bounds: layout.notice,
        parent: 'bookmarks-dialog',
      })
    }
    if (layout.error) {
      nodes.push({
        id: 'bookmarks-error',
        role: 'alert',
        name: this.bookmarksError ?? '书签加载失败',
        bounds: layout.error,
        states: { error: true },
        parent: 'bookmarks-dialog',
      })
    }
    if (layout.retry) {
      nodes.push({
        id: 'bookmarks-retry',
        role: 'button',
        name: '重试',
        bounds: layout.retry,
        states: { focused: this.focusId === 'bookmarks-retry', disabled: busy },
        parent: 'bookmarks-dialog',
      })
    }
    if (layout.message) {
      const loading = this.bookmarksStatus === 'loading'
      nodes.push({
        id: loading ? 'bookmarks-loading' : 'bookmarks-empty',
        role: 'status',
        name: loading ? '正在加载书签…' : '还没有书签',
        bounds: layout.message,
        states: loading ? { busy: true } : {},
        parent: 'bookmarks-dialog',
      })
    }
    for (const row of layout.rows) {
      const rec = this.bookmarkRecords[row.index]
      if (!rec) continue
      nodes.push({
        id: `bookmark-jump-${row.index}`,
        role: 'button',
        name: bookmarkRowLabel(rec),
        bounds: row.jump,
        states: { focused: this.focusId === `bookmark-jump-${row.index}`, disabled: busy },
        parent: 'bookmarks-dialog',
      })
      nodes.push({
        id: `bookmark-delete-${row.index}`,
        role: 'button',
        name: '删除书签',
        bounds: row.del,
        states: { focused: this.focusId === `bookmark-delete-${row.index}`, disabled: busy },
        parent: 'bookmarks-dialog',
      })
    }
    return nodes
  }

  /** 书签面板绘制:遮罩 + 居中面板 + 头部/notice/错误/消息/可见行(几何同源)。 */
  private drawBookmarksPanel(env: SceneEnv): void {
    if (!this.bookmarksPanelOpen || !this.bookmarksBridge) {
      this.layoutBookmarks = null
      return
    }
    const layout = computeBookmarksLayout(this.envWidth(), this.envHeight(), this.bookmarkRecords, {
      status: this.bookmarksStatus,
      notice: this.bookmarksNotice,
      scrollTop: this.bookmarksScrollTop,
    })
    if (!layout) {
      this.layoutBookmarks = null
      return
    }
    // 钳制后的滚动偏移回写(绘制/命中/语义/布局同源)。
    this.bookmarksScrollTop = layout.scrollTop
    this.layoutBookmarks = layout
    const tokens = this.tokens
    const d = env.draw
    const text = this.text
    const busy = this.bookmarksBusy || this.bookmarksJumping
    // 遮罩:背景压暗(模态;与笔记编辑器同口径)。
    d.rect(0, 0, env.width, env.height, rgba(tokens.ink, 120))
    // 面板:外描边 + 纸色底(与 more 面板/笔记编辑器同手法)。
    d.roundRect(layout.panel.x, layout.panel.y, layout.panel.width, layout.panel.height, 12, rgba(tokens.line))
    d.roundRect(
      layout.panel.x + 1,
      layout.panel.y + 1,
      layout.panel.width - 2,
      layout.panel.height - 2,
      11,
      rgba(tokens.paper2),
    )
    // 头部:标题 + 计数。
    if (text) {
      const titleX = layout.panel.x + BM_PAD_X
      const titleY = layout.panel.y + BM_PAD_Y + (BM_HEADER_H - FONT_TITLE) / 2
      text.drawText(env, '书签', titleX, titleY, FONT_TITLE, css(tokens.ink), { align: 'left' })
      const titleW = text.measure('书签', FONT_TITLE)
      text.drawText(
        env,
        `${this.bookmarkRecords.length} 个`,
        titleX + titleW + 12,
        layout.panel.y + BM_PAD_Y + (BM_HEADER_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.ink3),
        { align: 'left' },
      )
    }
    this.drawBookmarksButton(env, 'bookmarks-close', layout.close, '关闭', false, busy, false)
    // notice 行(操作提示)。
    if (layout.notice && this.bookmarksNotice && text) {
      text.drawText(
        env,
        this.bookmarksNotice,
        layout.notice.x,
        layout.notice.y + (BM_NOTICE_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.accent),
        { align: 'left', maxWidth: layout.notice.width },
      )
    }
    // 错误块:文案 + 重试按钮。
    if (layout.error && text) {
      text.drawText(
        env,
        this.bookmarksError ?? '书签加载失败',
        layout.error.x,
        layout.error.y + (BM_MSG_H - FONT_ENTRY) / 2,
        FONT_ENTRY,
        css(tokens.danger),
        { align: 'left', maxWidth: layout.error.width },
      )
    }
    if (layout.retry) this.drawBookmarksButton(env, 'bookmarks-retry', layout.retry, '重试', true, busy, false)
    // 空/加载消息。
    if (layout.message && text) {
      const loading = this.bookmarksStatus === 'loading'
      text.drawText(
        env,
        loading ? '正在加载书签…' : '还没有书签',
        layout.message.x,
        layout.message.y + (BM_MSG_H - FONT_ENTRY) / 2,
        FONT_ENTRY,
        css(tokens.ink3),
        { align: 'center', maxWidth: layout.message.width },
      )
    }
    // 行(仅可见):跳转按钮(章题/段或页)+ 删除按钮。
    for (const row of layout.rows) {
      const rec = this.bookmarkRecords[row.index]
      if (!rec) continue
      this.drawBookmarksButton(env, `bookmark-jump-${row.index}`, row.jump, bookmarkRowLabel(rec), false, busy, false)
      this.drawBookmarksButton(env, `bookmark-delete-${row.index}`, row.del, '删除', false, busy, true)
    }
  }

  /** 书签面板按钮绘制:主色/幽灵底 + 焦点环(accentSoft)+ 禁用 ink3(与编辑器按钮同口径)。 */
  private drawBookmarksButton(
    env: SceneEnv,
    id: string,
    rect: SemanticRect,
    label: string,
    primary: boolean,
    busy: boolean,
    danger: boolean,
  ): void {
    const tokens = this.tokens
    const d = env.draw
    const disabled = busy
    const focused = this.focusId === id && !disabled
    const fill = primary ? tokens.accent : tokens.paper
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(fill))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(primary ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(fill))
    }
    const text = this.text
    if (!text) return
    const color = disabled
      ? css(tokens.ink3)
      : danger
        ? css(tokens.danger)
        : css(primary ? tokens.paper : tokens.ink)
    text.drawText(env, label, rect.x + rect.width / 2, rect.y + (rect.height - FONT_ENTRY) / 2, FONT_ENTRY, color, {
      align: 'center',
      maxWidth: rect.width - 8,
    })
  }

  // ---------- #t203a 书内搜索面板(模态;仅 searchBridge 注入且 nativeHost 存在时可达) ----------

  /** 搜索可用(桥 + nativeHost 都在);缺一无搜索面板/语义/视图(顶栏 search 保持旧行为)。 */
  private searchAvailable(): boolean {
    return this.searchBridge !== null && this.searchBridge.nativeHost !== undefined
  }

  /** statePublic().search 视图(实时;未注入桥 = null)。 */
  private searchView(): ReaderSearchView | null {
    if (!this.searchAvailable()) return null
    return {
      panelOpen: this.searchPanelOpen,
      query: this.searchQuery,
      usedKey: this.searchUsedKey,
      busy: this.searchBusy,
      started: this.searchStarted,
      done: this.searchDone,
      stopped: this.searchStopped,
      scanned: this.searchScanned,
      nextIndex: this.searchNextIndex,
      results: this.searchResults.map((r) => ({ ...r })),
      errors: this.searchErrors.map((e) => ({ ...e })),
      hint: this.searchHint,
    }
  }

  /** 打开搜索面板(幂等):关 more、复位滚动/press/drag;不发 RPC(A.3);聚焦输入框一次。 */
  private openSearchPanel(): void {
    if (!this.searchAvailable() || this.searchPanelOpen) return
    if (this.moreOpen) this.closeMore()
    // #t203b 打开面板清旧高亮(上次搜索的目标章高亮不残留;成功跳转保留的高亮在重开面板时清除)。
    this.reader.clearSearchHighlight()
    this.layoutPanel = null
    this.searchPanelOpen = true
    this.searchScrollTop = 0
    this.searchPress = null
    this.searchDrag = null
    this.searchSwallowUp = false
    this.focusId = null
    this.searchNeedFocus = true
    this.requestFrame()
  }

  /**
   * 关闭搜索面板(幂等):代际递增作废在飞响应(迟到丢弃,不改状态/不重开/不 requestFrame);
   * 运行态复位(重开是全新空面板);移除原生字段/监听;焦点回画布(若仍挂载)。
   */
  private closeSearchPanel(): void {
    if (!this.searchPanelOpen) return
    this.searchPanelOpen = false
    this.searchToken++
    // #t203b 作废在飞跳转:迟到完成不关/不重开面板、不改状态、不留旧高亮。
    this.searchJumpToken++
    this.resetSearchRunState()
    this.destroySearchNativeLayer()
    this.focusId = null
    this.focusCanvas()
    this.requestFrame()
  }

  /** 搜索运行态复位(关闭/卸载/模式切换共用;不清桥本身)。 */
  private resetSearchRunState(): void {
    this.searchBusy = false
    this.searchStopped = false
    this.searchQuery = ''
    this.searchUsedKey = ''
    this.searchStarted = false
    this.searchDone = false
    this.searchScanned = 0
    this.searchNextIndex = 0
    this.searchResults = []
    this.searchErrors = []
    this.searchHint = ''
    this.searchScrollTop = 0
    this.searchPress = null
    this.searchDrag = null
    this.layoutSearch = null
  }

  /** 移除原生输入叠层 + 宿主/document 监听(关闭/卸载路径;可重复调用)。 */
  private destroySearchNativeLayer(): void {
    const host = this.searchBridge ? this.searchBridge.nativeHost : undefined
    if (host && this.searchHostKeyHandler) host.removeEventListener('keydown', this.searchHostKeyHandler)
    if (this.searchBeforeInputHandler) document.removeEventListener('beforeinput', this.searchBeforeInputHandler, true)
    this.searchHostKeyHandler = null
    this.searchBeforeInputHandler = null
    this.searchNativeLayer?.destroy()
    this.searchNativeLayer = null
    this.searchNeedFocus = false
  }

  /**
   * 宿主级键盘(与 note editor attachEditorHostKeydown 同口径):
   * target 为搜索 input 才处理;IME 组合期间不拦截;Tab 循环/Escape 关闭/Enter 启动搜索。
   */
  private attachSearchHostKeydown(): void {
    const host = this.searchBridge ? this.searchBridge.nativeHost : undefined
    if (!host || this.searchHostKeyHandler) return
    const handler = (ev: KeyboardEvent): void => {
      if (!this.searchPanelOpen) return
      if (ev.isComposing) return // IME 组合期间不拦截。
      const target = ev.target
      if (!(target instanceof HTMLElement) || target.getAttribute('data-native-field') !== SEARCH_INPUT_FIELD_ID) return
      if (ev.key === 'Tab') {
        ev.preventDefault()
        ev.stopPropagation()
        this.cycleSearchFocus(ev.shiftKey)
        return
      }
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        this.closeSearchPanel()
        return
      }
      if (ev.key === 'Enter' && this.focusId === null) {
        // 输入框聚焦时 Enter = 启动搜索(与 search-button 同逻辑);按钮聚焦时 Enter 走画布路径。
        ev.preventDefault()
        ev.stopPropagation()
        this.startSearch()
      }
    }
    host.addEventListener('keydown', handler)
    this.searchHostKeyHandler = handler
    // GPU 按钮聚焦时拦截原生注入(编辑器 F1 同口径:防 IME 把键入重定向进输入框)。
    const guard = (ev: Event): void => {
      if (!this.searchPanelOpen || this.focusId === null) return
      const t = ev.target
      if (t instanceof HTMLElement && t.getAttribute('data-native-field') === SEARCH_INPUT_FIELD_ID) {
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
    document.addEventListener('beforeinput', guard, true)
    this.searchBeforeInputHandler = guard
  }

  /**
   * 每帧同步搜索原生输入:创建/复用层、几何与 GPU 输入框同源(含 320×640)、值=查询镜像。
   * shouldAdoptExternalValue 保证聚焦/组合期间不覆盖 DOM 值(native-input.ts 约束);
   * 面板未打开 → 销毁层。
   */
  private syncSearchNativeLayer(): void {
    if (!this.searchPanelOpen || !this.searchAvailable()) {
      if (this.searchNativeLayer) this.destroySearchNativeLayer()
      return
    }
    const host = this.searchBridge ? this.searchBridge.nativeHost : undefined
    if (!host) {
      // 无宿主(不应发生——入口已拦截):防御性关闭。
      this.closeSearchPanel()
      return
    }
    const layout = this.layoutSearch
    if (!layout) return // 本帧未布局(首帧前):等下一帧。
    // 重建叠层前先捕获聚焦请求:destroySearchNativeLayer 会复位 searchNeedFocus,而首次打开/重开
    // 都必走 destroy→new 重建(3726),先捕获可避免聚焦请求被重建吞掉(否则输入框永不自动聚焦)。
    const needFocus = this.searchNeedFocus
    if (!this.searchNativeLayer || this.searchNativeLayer.root.parentNode !== host) {
      this.destroySearchNativeLayer()
      this.searchNativeLayer = new NativeInputLayer({
        container: host,
        tokens: this.tokens,
        onEvent: (rec) => this.onSearchEvent(rec),
      })
      this.attachSearchHostKeydown()
    } else {
      this.searchNativeLayer.setTokens(this.tokens)
    }
    const r = layout.input
    this.searchNativeLayer.setFields([
      {
        id: SEARCH_INPUT_FIELD_ID,
        name: SEARCH_INPUT_LABEL,
        kind: 'input',
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        value: this.searchQuery,
        placeholder: SEARCH_INPUT_PLACEHOLDER,
      },
    ])
    if (needFocus) {
      this.searchNeedFocus = false
      this.searchNativeLayer.focusField(SEARCH_INPUT_FIELD_ID)
    }
  }

  /** 原生字段事件 → 查询镜像:input/change/blur/compositionend 都同步 DOM 值(组合期间也镜像)。 */
  private onSearchEvent(rec: NativeFieldEventRecord): void {
    if (!this.searchPanelOpen) return
    if (rec.fieldId !== SEARCH_INPUT_FIELD_ID) return
    if (rec.type === 'focus') {
      // 输入框拿回真实焦点时复位按钮语义焦点(按钮聚焦与真实焦点互斥;编辑器 F1 同口径)。
      if (this.focusId !== null) this.focusId = null
      this.requestFrame()
      return
    }
    if (rec.type === 'input' || rec.type === 'change' || rec.type === 'blur' || rec.type === 'compositionend') {
      this.searchQuery = rec.value
      this.requestFrame()
    }
  }

  /** 画布 keydown 路径(面板打开且画布聚焦):Escape 关/Tab 循环/Enter/空格激活聚焦按钮。 */
  private handleSearchKey(ev: RenderInputEvent & { type: 'keydown' }): void {
    if (ev.key === 'Escape') {
      this.closeSearchPanel()
      return
    }
    if (ev.key === 'Tab') {
      this.cycleSearchFocus(ev.shiftKey === true)
      return
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
      this.activateSearchButton(this.focusId)
    }
  }

  /** Tab 循环序(含输入框=null;禁用按钮不入循环;不落背景;#t203b 可见结果行各占一停靠点)。 */
  private searchFocusOrder(): Array<string | null> {
    const order: Array<string | null> = [null, 'search-close']
    if (!this.searchBusy) order.push('search-button')
    if (this.searchBusy) order.push('search-stop')
    if (this.searchCanContinue()) order.push('search-continue')
    // #t203b 结果行进入焦点循环(每可见行恰一个停靠点;滚出列表的行不产布局、不进循环)。
    if (this.layoutSearch) {
      for (const row of this.layoutSearch.rows) order.push(`search-result-${row.index}`)
    }
    return order
  }

  /** focusableButtons 用(仅按钮;输入框是原生焦点不进 GPU 循环)。 */
  private searchFocusable(): string[] {
    return this.searchFocusOrder().filter((id): id is string => id !== null)
  }

  /** 焦点循环:输入框(null)与按钮间往返;按钮聚焦→真实焦点回画布,输入框→focusField。 */
  private cycleSearchFocus(shiftKey: boolean): void {
    const order = this.searchFocusOrder()
    if (order.length === 0) return
    const cur = this.focusId !== null ? order.indexOf(this.focusId) : order.indexOf(null)
    const idx = cur < 0 ? 0 : cur
    const next = shiftKey ? (idx <= 0 ? order.length - 1 : idx - 1) : (idx + 1) % order.length
    this.setSearchFocus(order[next])
  }

  private setSearchFocus(id: string | null): void {
    this.focusId = id
    if (id === null) {
      this.searchNativeLayer?.focusField(SEARCH_INPUT_FIELD_ID)
    } else {
      this.searchNativeLayer?.blurField()
      this.focusCanvas()
    }
    this.requestFrame()
  }

  /** 面板指针路由(模态;touch* 一律吞掉,激活/滚动走 pointer 事件)。 */
  private onSearchInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'pointerdown':
        this.onSearchPointerDown(ev)
        return
      case 'pointermove':
        this.onSearchPointerMove(ev)
        return
      case 'pointerup':
        this.onSearchPointerUp(ev)
        return
      case 'wheel':
        this.onSearchWheel(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        return
      case 'keydown':
        this.handleSearchKey(ev)
        return
      default:
        return
    }
  }

  private onSearchPointerDown(ev: SearchPointerEvent): void {
    const layout = this.layoutSearch
    if (!layout) {
      // 首帧未布局(极小窗口):按遮罩口径关闭。
      this.closeSearchPanel()
      return
    }
    const x = ev.x
    const y = ev.y
    const btn = this.hitSearchButton(x, y)
    if (btn !== null) {
      this.searchPress = { id: btn, x0: x, y0: y, moved: false }
      // #t203b 结果行同时是拖动滚动起点:行命中也启动 drag 跟踪(与 press 并存;
      // move 超阈值 → press 作废只滚不激活;未移动的 up 仍按 click 激进行)。
      this.searchDrag = btn.startsWith('search-result-')
        ? { pointerId: ev.pointerId, startY: y, startScrollTop: this.searchScrollTop, moved: false }
        : null
      return
    }
    if (this.rectHit(layout.panel, x, y)) {
      // 面板内非按钮:拖动滚动跟踪(结果/失败列表;不穿背景)。
      this.searchDrag = { pointerId: ev.pointerId, startY: y, startScrollTop: this.searchScrollTop, moved: false }
      this.searchPress = null
      return
    }
    // 面板外(遮罩):关闭 + 吞掉随后的 pointerup/touchend(模态;背景不响应)。
    this.searchSwallowUp = true
    this.closeSearchPanel()
  }

  private onSearchPointerMove(ev: SearchPointerEvent): void {
    const press = this.searchPress
    if (press) {
      const dx = ev.x - press.x0
      const dy = ev.y - press.y0
      if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) {
        press.moved = true
        // press 交棒给 drag:后续 move 才走拖动滚动分支(press 仍在会挡住)。
        this.searchPress = null
      }
    }
    const drag = this.searchDrag
    if (drag && ev.pointerId === drag.pointerId) {
      const dy = ev.y - drag.startY
      if (Math.abs(dy) > 2) drag.moved = true
      this.searchScrollTop = drag.startScrollTop - dy
      this.clampSearchScroll()
      this.requestFrame()
    }
  }

  private onSearchPointerUp(ev: SearchPointerEvent): void {
    const drag = this.searchDrag
    if (drag) {
      this.searchDrag = null
      this.requestFrame()
      // #t203b 行 press 与 drag 并存:真实拖动(moved)只滚动不激活;未移动落到下方 press 激活。
      if (drag.moved) return
    }
    const press = this.searchPress
    this.searchPress = null
    if (!press || press.moved) return
    // 同按钮释放才激活(与壳层按钮同口径)。
    if (this.hitSearchButtonAt(press.id, ev.x, ev.y) !== press.id) return
    this.activateSearchButton(press.id)
  }

  private onSearchWheel(ev: RenderInputEvent): void {
    if (ev.type !== 'wheel') return
    const layout = this.layoutSearch
    if (!layout) return
    // 仅面板内滚轮滚动列表;遮罩上滚轮不滚动背景(模态屏蔽)。
    if (!this.rectHit(layout.panel, ev.x, ev.y)) return
    this.searchScrollTop += ev.deltaY
    this.clampSearchScroll()
    this.requestFrame()
  }

  /** 滚动偏移钳制(布局同源;列表未超出时为 0)。 */
  private clampSearchScroll(): void {
    const layout = this.layoutSearch
    if (!layout) return
    const max = Math.max(0, layout.contentH - layout.list.height)
    this.searchScrollTop = Math.min(Math.max(0, this.searchScrollTop), max)
  }

  /** 坐标命中按钮(面板内;#t203b 结果行也可命中——与绘制/语义同源的可见行)。 */
  private hitSearchButton(x: number, y: number): string | null {
    const layout = this.layoutSearch
    if (!layout) return null
    if (this.rectHit(layout.close, x, y)) return 'search-close'
    if (this.rectHit(layout.search, x, y)) return 'search-button'
    if (this.rectHit(layout.stop, x, y)) return 'search-stop'
    if (this.rectHit(layout.continue, x, y)) return 'search-continue'
    // #t203b 结果行命中(仅布局可见行;滚动裁掉的旧坐标不命中)。
    for (const row of layout.rows) {
      if (this.rectHit(row.rect, x, y)) return `search-result-${row.index}`
    }
    return null
  }

  /** 同按钮释放复核(id → 该按钮当前 rect 是否命中)。 */
  private hitSearchButtonAt(id: string, x: number, y: number): string | null {
    const layout = this.layoutSearch
    if (!layout) return null
    if (id === 'search-close' && this.rectHit(layout.close, x, y)) return id
    if (id === 'search-button' && this.rectHit(layout.search, x, y)) return id
    if (id === 'search-stop' && this.rectHit(layout.stop, x, y)) return id
    if (id === 'search-continue' && this.rectHit(layout.continue, x, y)) return id
    // #t203b 结果行复核:行当前 rect 必须存在且命中(行滚出列表即不命中 → 不激活)。
    if (id.startsWith('search-result-')) {
      const idx = Number(id.slice('search-result-'.length))
      const row = layout.rows.find((r) => r.index === idx)
      if (row && this.rectHit(row.rect, x, y)) return id
    }
    return null
  }

  /** 面板按钮激活(禁用守卫在各自方法内:no-op)。 */
  private activateSearchButton(id: string): void {
    switch (id) {
      case 'search-close':
        this.closeSearchPanel()
        return
      case 'search-button':
        this.startSearch()
        return
      case 'search-stop':
        this.stopSearch()
        return
      case 'search-continue':
        this.continueSearch()
        return
      default:
        // #t203b 结果行激活(点击/Enter/空格同入口;防重入与竞态守卫在方法内)。
        if (id.startsWith('search-result-')) {
          void this.activateSearchResultRow(Number(id.slice('search-result-'.length)))
        }
        return
    }
  }

  /**
   * #t203b 结果行激活:await reader.jumpToSearchHit(chapterIndex, searchUsedKey)。
   * 防重入(searchJumpPending:在飞重复激活只一次);竞态守卫(searchJumpToken:新搜索/继续/
   * 关面板/卸载递增作废迟到完成——不关新面板、不改搜索状态、不留旧高亮)。
   * 成功 → closeSearchPanel(复用关闭语义:清运行态/移原生输入/焦点回画布;高亮留在场景)。
   * 失败 → 面板保留/结果与输入保留/焦点留在面板;按可达性区分提示(当前章即目标章 =
   * 文本不匹配「未能定位匹配内容」;否则章不可达/加载失败「章节加载失败」)。
   */
  private async activateSearchResultRow(index: number): Promise<void> {
    if (this.searchJumpPending) return
    const rec = this.searchResults[index]
    if (!rec || !this.searchPanelOpen) return
    const key = this.searchUsedKey
    this.searchJumpPending = true
    this.searchJumpToken++
    const token = this.searchJumpToken
    this.requestFrame()
    let res: { ok: boolean; total: number }
    try {
      res = await this.reader.jumpToSearchHit(rec.chapterIndex, key)
    } catch {
      res = { ok: false, total: 0 }
    }
    this.searchJumpPending = false
    if (this.searchUnmounted || token !== this.searchJumpToken) {
      // 迟到完成作废:不关/不重开面板、不改状态;只清本跳转写入的旧高亮(章+key 匹配才清,不误伤新跳转高亮)。
      if (!this.searchUnmounted) {
        const sh = this.reader.statePublic().searchHighlight
        if (sh !== null && sh.chapterIndex === rec.chapterIndex && sh.query === key) this.reader.clearSearchHighlight()
      }
      return
    }
    if (!this.searchPanelOpen) {
      this.reader.clearSearchHighlight()
      return
    }
    if (res.ok) {
      this.closeSearchPanel()
      return
    }
    // 失败可达性判别:当前章已是目标章 → openChapter 未被调(或已成功),失败只能是文本不匹配;
    // 否则目标章不可达/加载失败。
    const anchor = this.reader.statePublic().anchor
    const atTarget = anchor !== null && anchor.chapterIndex === rec.chapterIndex
    this.searchHint = atTarget ? SEARCH_JUMP_HINT_NO_MATCH : SEARCH_JUMP_HINT_CHAPTER
    this.requestFrame()
  }

  /** 启动搜索(search-button/输入框 Enter):空关键词只提示;busy 忽略;清旧结果从 0 续新 key。 */
  private startSearch(): void {
    if (!this.searchPanelOpen || this.searchBusy) return
    const key = this.searchQuery.trim()
    if (key.length === 0) {
      this.searchHint = SEARCH_HINT_EMPTY_KEY
      this.requestFrame()
      return
    }
    // #t203b 新开搜索:清旧高亮 + 作废在飞跳转(迟到完成不改状态、不留旧高亮)。
    this.reader.clearSearchHighlight()
    this.searchJumpToken++
    this.searchToken++
    const token = this.searchToken
    this.searchUsedKey = key
    this.searchResults = []
    this.searchErrors = []
    this.searchStarted = true
    this.searchDone = false
    this.searchStopped = false
    this.searchBusy = true
    this.searchScanned = 0
    this.searchNextIndex = 0
    this.searchScrollTop = 0
    this.searchHint = SEARCH_HINT_SEARCHING
    this.requestFrame()
    this.dispatchSearch(token, key, 0)
  }

  /** 继续搜索(仅 searchCanContinue 可激活时;fromIndex=nextIndex;不自动循环)。 */
  private continueSearch(): void {
    if (!this.searchCanContinue()) return
    // #t203b 继续搜索同为新一轮:清旧高亮 + 作废在飞跳转。
    this.reader.clearSearchHighlight()
    this.searchJumpToken++
    this.searchToken++
    const token = this.searchToken
    this.searchBusy = true
    this.searchStopped = false
    this.searchHint = SEARCH_HINT_SEARCHING
    this.requestFrame()
    this.dispatchSearch(token, this.searchUsedKey, this.searchNextIndex)
  }

  /** 发起 searchInBook RPC:同步抛错包进 Promise 走同一结算路径(卡 D.1/D.5)。 */
  private dispatchSearch(token: number, key: string, fromIndex: number): void {
    const bridge = this.searchBridge
    if (!bridge) return
    try {
      const call = Promise.resolve(
        bridge.call('searchInBook', { bookId: bridge.bookId, key, fromIndex, maxChapters: 200 }),
      )
      call.then(
        (res) => this.settleSearch(token, res),
        (err) => this.settleSearchError(token, err),
      )
    } catch (err) {
      this.settleSearchError(token, err)
    }
  }

  /** 停止(仅 busy 时):代际递增作废在飞响应;不清已有 results/errors/nextIndex;不取消底层 RPC。 */
  private stopSearch(): void {
    if (!this.searchBusy) return
    this.searchToken++
    this.searchBusy = false
    this.searchStopped = true
    this.searchDone = false
    this.searchHint = SEARCH_HINT_STOPPED
    this.requestFrame()
  }

  /** 继续可激活条件(C.4):started && !done && !busy && query.trim()===usedKey && nextIndex>0。 */
  private searchCanContinue(): boolean {
    return (
      this.searchStarted &&
      !this.searchDone &&
      !this.searchBusy &&
      this.searchQuery.trim() === this.searchUsedKey &&
      this.searchNextIndex > 0
    )
  }

  /** 成功响应结算(守卫:卸载/代际不符/面板已关 → 完全忽略,不 requestFrame)。 */
  private settleSearch(token: number, res: unknown): void {
    if (this.searchUnmounted || token !== this.searchToken || !this.searchPanelOpen) return
    const parsed = parseSearchResponse(res)
    if (parsed === null) {
      // 非对象/形状不符响应:按失败提示处理(卡 D.5 允许;不出 pageerror,状态可恢复)。
      this.searchBusy = false
      this.searchHint = SEARCH_HINT_BAD_RESPONSE
      this.requestFrame()
      return
    }
    // 追加本次结果/失败(非法项已在 parse 中过滤/给安全默认)。
    this.searchResults = [...this.searchResults, ...parsed.results]
    this.searchErrors = [...this.searchErrors, ...parsed.errors]
    if (parsed.nextIndex !== null) this.searchNextIndex = parsed.nextIndex
    this.searchScanned = this.searchNextIndex
    this.searchBusy = false
    this.searchStopped = false
    this.searchDone = parsed.done
    this.searchHint = parsed.done
      ? searchDoneHint(this.searchResults, this.searchErrors)
      : SEARCH_HINT_CONTINUE
    this.requestFrame()
  }

  /** 失败结算(RPC reject/throw):busy=false;保留 results/errors/usedKey/nextIndex;started 保持(可继续重试)。 */
  private settleSearchError(token: number, err: unknown): void {
    if (this.searchUnmounted || token !== this.searchToken || !this.searchPanelOpen) return
    this.searchBusy = false
    this.searchDone = false
    this.searchHint = `搜索失败：${searchErrorMessage(err)}`
    this.requestFrame()
  }

  private drawSearchPanel(env: SceneEnv): void {
    if (!this.searchPanelOpen || !this.searchAvailable()) {
      this.layoutSearch = null
      return
    }
    const layout = computeSearchLayout(this.envWidth(), this.envHeight(), {
      results: this.searchResults,
      errors: this.searchErrors,
      started: this.searchStarted,
      done: this.searchDone,
      busy: this.searchBusy,
      hint: this.searchHint,
      scrollTop: this.searchScrollTop,
    })
    if (!layout) {
      this.layoutSearch = null
      return
    }
    // 钳制后的滚动偏移回写(绘制/命中/语义同源)。
    this.searchScrollTop = layout.scrollTop
    this.layoutSearch = layout
    const tokens = this.tokens
    const d = env.draw
    const text = this.text
    // 遮罩:背景压暗(模态;与书签面板同口径)。
    d.rect(0, 0, env.width, env.height, rgba(tokens.ink, 120))
    // 面板:外描边 + 纸色底(与 more 面板/笔记编辑器同手法)。
    d.roundRect(layout.panel.x, layout.panel.y, layout.panel.width, layout.panel.height, 12, rgba(tokens.line))
    d.roundRect(layout.panel.x + 1, layout.panel.y + 1, layout.panel.width - 2, layout.panel.height - 2, 11, rgba(tokens.paper2))
    // 标题行(关闭按钮单独绘制)。
    if (text) {
      text.drawText(
        env,
        SEARCH_PANEL_TITLE,
        layout.panel.x + SEARCH_PAD_X,
        layout.panel.y + SEARCH_PAD_Y + (SEARCH_HEADER_H - FONT_TITLE) / 2,
        FONT_TITLE,
        css(tokens.ink),
        { align: 'left', maxWidth: layout.heading.width },
      )
    }
    this.drawSearchButton(env, 'search-close', layout.close, '关闭', false, false)
    // 输入框:GPU 底(描边+纸面);原生 input 叠层几何同源(placeholder 由原生字段渲染,不重复画)。
    d.roundRect(layout.input.x, layout.input.y, layout.input.width, layout.input.height, 8, rgba(tokens.line))
    d.roundRect(layout.input.x + 1, layout.input.y + 1, layout.input.width - 2, layout.input.height - 2, 7, rgba(tokens.paper))
    // 按钮行(busy 态:搜索/继续禁用,停止可用;!busy:停止禁用)。
    this.drawSearchButton(env, 'search-button', layout.search, '搜索', true, this.searchBusy)
    this.drawSearchButton(env, 'search-stop', layout.stop, '停止', false, !this.searchBusy)
    this.drawSearchButton(env, 'search-continue', layout.continue, '继续搜索', false, !this.searchCanContinue())
    // hint 行。
    if (layout.hint && this.searchHint.length > 0 && text) {
      text.drawText(
        env,
        this.searchHint,
        layout.hint.x,
        layout.hint.y + (SEARCH_HINT_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.accent),
        { align: 'left', maxWidth: layout.hint.width },
      )
    }
    // 进度行(started 时;服务端 nextIndex 为已搜章数,不伪造总章数)。
    if (layout.progress && this.searchStarted && text) {
      text.drawText(
        env,
        searchProgressText(this.searchNextIndex, totalSearchHits(this.searchResults)),
        layout.progress.x,
        layout.progress.y + (SEARCH_HINT_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.ink3),
        { align: 'left', maxWidth: layout.progress.width },
      )
    }
    // 结果行(仅可见):章节名 + N 处 + 单行截断 snippet。
    for (const row of layout.rows) {
      const rec = this.searchResults[row.index]
      if (rec) this.drawSearchResultRow(env, row.rect, rec, row.index)
    }
    // 失败行(仅可见):章节名 + message。
    if (text) {
      for (const row of layout.errorRows) {
        const err = this.searchErrors[row.index]
        if (!err) continue
        text.drawText(
          env,
          searchErrorText(err),
          row.rect.x + 10,
          row.rect.y + (row.rect.height - FONT_PROGRESS) / 2,
          FONT_PROGRESS,
          css(tokens.danger),
          { align: 'left', maxWidth: row.rect.width - 20 },
        )
      }
    }
    // 空态(started && done && results 空;errors 非空时可并存)。
    if (layout.empty && text) {
      text.drawText(
        env,
        SEARCH_EMPTY_TEXT,
        layout.empty.x,
        layout.empty.y + (SEARCH_MSG_H - FONT_ENTRY) / 2,
        FONT_ENTRY,
        css(tokens.ink3),
        { align: 'center', maxWidth: layout.empty.width },
      )
    }
  }

  /** 结果行绘制(#t203b 交互控件:焦点环与按钮同口径;裁切时只画视口内部分,不溢出列表底)。 */
  private drawSearchResultRow(env: SceneEnv, rect: SemanticRect, rec: SearchResultItem, index: number): void {
    const d = env.draw
    const tokens = this.tokens
    const text = this.text
    // #t203b 焦点环(drawSearchButton 同口径:accentSoft 外环 + 内缩纸面)。
    if (this.focusId === `search-result-${index}`) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 4, rgba(tokens.paper))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 6, rgba(tokens.paper))
    }
    if (!text) return
    const titleY = rect.y + 6
    if (titleY + FONT_ENTRY <= rect.y + rect.height) {
      text.drawText(env, searchResultTitle(rec), rect.x + 10, titleY, FONT_ENTRY, css(tokens.ink), {
        align: 'left',
        maxWidth: rect.width - 86,
      })
      text.drawText(env, `${rec.count} 处`, rect.x + rect.width - 10, titleY + 2, FONT_PROGRESS, css(tokens.accent), {
        align: 'right',
      })
    }
    const snippetY = rect.y + 32
    if (rec.snippet.length > 0 && snippetY + FONT_PROGRESS <= rect.y + rect.height) {
      text.drawText(env, rec.snippet, rect.x + 10, snippetY, FONT_PROGRESS, css(tokens.ink2), {
        align: 'left',
        maxWidth: rect.width - 20,
      })
    }
  }

  /** 搜索面板按钮绘制(主色/幽灵底 + 焦点环 accentSoft + 禁用 ink3;与书签按钮同口径)。 */
  private drawSearchButton(
    env: SceneEnv,
    id: string,
    rect: SemanticRect,
    label: string,
    primary: boolean,
    disabled: boolean,
  ): void {
    const tokens = this.tokens
    const d = env.draw
    const focused = this.focusId === id && !disabled
    const fill = primary ? tokens.accent : tokens.paper
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(fill))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(primary ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(fill))
    }
    const text = this.text
    if (!text) return
    const color = disabled ? css(tokens.ink3) : css(primary ? tokens.paper : tokens.ink)
    text.drawText(env, label, rect.x + rect.width / 2, rect.y + (rect.height - FONT_ENTRY) / 2, FONT_ENTRY, color, {
      align: 'center',
      maxWidth: rect.width - 8,
    })
  }

  /** 搜索面板语义节点(可见才注册;结果/失败行仅可见行;输入框不进注册表;#t203b 结果行可聚焦——focused 态)。 */
  private searchSemNodes(): SemanticNode[] {
    const layout = this.layoutSearch
    if (!layout) return []
    const busy = this.searchBusy
    const canContinue = this.searchCanContinue()
    const total = totalSearchHits(this.searchResults)
    const nodes: SemanticNode[] = [
      { id: 'search-dialog', role: 'dialog', name: SEARCH_PANEL_TITLE, bounds: layout.panel, states: { modal: true } },
      {
        id: 'search-heading',
        role: 'heading',
        name: SEARCH_PANEL_TITLE,
        bounds: layout.heading,
        parent: 'search-dialog',
      },
      {
        id: 'search-close',
        role: 'button',
        name: '关闭',
        bounds: layout.close,
        states: { focused: this.focusId === 'search-close' },
        parent: 'search-dialog',
      },
      {
        id: 'search-button',
        role: 'button',
        name: '搜索',
        bounds: layout.search,
        states: { focused: this.focusId === 'search-button', disabled: busy },
        parent: 'search-dialog',
      },
      {
        id: 'search-stop',
        role: 'button',
        name: '停止',
        bounds: layout.stop,
        states: { focused: this.focusId === 'search-stop', disabled: !busy },
        parent: 'search-dialog',
      },
      {
        id: 'search-continue',
        role: 'button',
        name: '继续搜索',
        bounds: layout.continue,
        states: { focused: this.focusId === 'search-continue', disabled: !canContinue },
        parent: 'search-dialog',
      },
    ]
    if (layout.hint && this.searchHint.length > 0) {
      nodes.push({
        id: 'search-hint',
        role: 'status',
        name: this.searchHint,
        bounds: layout.hint,
        parent: 'search-dialog',
      })
    }
    if (layout.progress && this.searchStarted) {
      nodes.push({
        id: 'search-progress',
        role: 'status',
        name: searchProgressText(this.searchNextIndex, total),
        bounds: layout.progress,
        parent: 'search-dialog',
      })
    }
    if (this.searchResults.length > 0) {
      nodes.push({
        id: 'search-results',
        role: 'list',
        name: '搜索结果',
        bounds: layout.list,
        parent: 'search-dialog',
      })
      for (const row of layout.rows) {
        const rec = this.searchResults[row.index]
        if (!rec) continue
        const title = searchResultTitle(rec)
        const name = rec.snippet.length > 0 ? `${title} · ${rec.count} 处 · ${rec.snippet}` : `${title} · ${rec.count} 处`
        nodes.push({
          id: `search-result-${row.index}`,
          role: 'listitem',
          name,
          bounds: row.rect,
          states: { focused: this.focusId === `search-result-${row.index}` },
          parent: 'search-results',
        })
      }
    }
    for (const row of layout.errorRows) {
      const err = this.searchErrors[row.index]
      if (!err) continue
      nodes.push({
        id: `search-error-${row.index}`,
        role: 'alert',
        name: searchErrorText(err),
        bounds: row.rect,
        states: { error: true },
        parent: 'search-dialog',
      })
    }
    if (layout.empty) {
      nodes.push({
        id: 'search-empty',
        role: 'status',
        name: SEARCH_EMPTY_TEXT,
        bounds: layout.empty,
        parent: 'search-dialog',
      })
    }
    return nodes
  }

  // ---------- #t203c 词典面板(模态;仅 dictBridge 注入时可达) ----------

  /** 词典可用性:桥注入且有原生输入宿主(缺宿主时查词按钮 disabled,不打开面板)。 */
  private dictAvailable(): boolean {
    return this.dictBridge !== null && this.dictBridge.nativeHost !== undefined
  }

  /** 词典实时视图(statePublic 用;未注入 dictBridge = null)。 */
  private dictView(): ReaderDictView | null {
    if (!this.dictBridge) return null
    return {
      panelOpen: this.dictPanelOpen,
      loadingRules: this.dictLoadingRules,
      rulesError: this.dictRulesError,
      rulesCount: enabledDictRules(this.dictRules).length,
      busy: this.dictBusy,
      query: this.dictQuery,
      results: this.dictResults.map((r) => ({ ...r })),
      activeId: this.dictActiveId,
      hint: this.dictHint,
      notice: this.dictNotice,
      scrollTop: this.dictScrollTop,
      copying: this.dictCopying,
    }
  }

  /** 当前释义结果:activeId 失配(异常数据)回退第一项(卡 3.3 口径)。 */
  private dictActive(): DictLookupOutcome | null {
    if (this.dictResults.length === 0) return null
    return this.dictResults.find((r) => r.id === this.dictActiveId) ?? this.dictResults[0]
  }

  /** 查询按钮可用:非加载/非在飞/无规则错误、有启用字典且查询词非空(空词只提示零 RPC)。 */
  private dictLookupEnabled(): boolean {
    return (
      !this.dictLoadingRules &&
      !this.dictBusy &&
      this.dictRulesError === null &&
      enabledDictRules(this.dictRules).length > 0 &&
      this.dictQuery.trim().length > 0
    )
  }

  /**
   * 打开词典面板(幂等):关 more、捕获选区文本(trim 前 40 字)为初始查询词、
   * 复位运行态;聚焦输入框一次;随后拉规则(有查询词则规则到位即自动查询)。
   */
  private openDictPanel(): void {
    if (!this.dictAvailable() || this.dictPanelOpen) return
    if (this.moreOpen) this.closeMore()
    this.layoutPanel = null
    const sv = this.selectionSnapshot()
    const sel = sv !== null ? sv.text.trim() : ''
    this.dictQuery = sel.slice(0, 40)
    this.dictPanelOpen = true
    this.dictScrollTop = 0
    this.dictPress = null
    this.dictDrag = null
    this.dictSwallowUp = false
    this.dictNotice = null
    this.focusId = null
    this.dictNeedFocus = true
    this.requestFrame()
    this.loadDictRules()
  }

  /**
   * 关闭词典面板(幂等):代际递增作废在飞规则/查询(迟到丢弃,不改状态/不重开);
   * 运行态复位(重开是全新面板:重拉规则+重取查询词);移除原生字段/监听;焦点回画布。
   */
  private closeDictPanel(): void {
    if (!this.dictPanelOpen) return
    this.dictPanelOpen = false
    this.dictToken++
    this.resetDictRunState()
    this.destroyDictNativeLayer()
    this.focusId = null
    this.focusCanvas()
    this.requestFrame()
  }

  /** 词典运行态复位(关闭/卸载/模式切换共用;不清桥本身;复制在飞一并作废)。 */
  private resetDictRunState(): void {
    this.dictLoadingRules = false
    this.dictRulesError = null
    this.dictRules = []
    this.dictBusy = false
    this.dictQuery = ''
    this.dictResults = []
    this.dictActiveId = null
    this.dictHint = ''
    this.dictNotice = null
    this.dictScrollTop = 0
    this.dictPress = null
    this.dictDrag = null
    this.dictCopying = false
    this.dictCopyGen++
    this.dictLayoutW = 0
    this.dictLayoutH = 0
    this.layoutDict = null
  }

  /** 移除原生输入叠层 + 宿主/document 监听(关闭/卸载路径;可重复调用)。 */
  private destroyDictNativeLayer(): void {
    const host = this.dictBridge ? this.dictBridge.nativeHost : undefined
    if (host && this.dictHostKeyHandler) host.removeEventListener('keydown', this.dictHostKeyHandler)
    if (this.dictBeforeInputHandler) document.removeEventListener('beforeinput', this.dictBeforeInputHandler, true)
    this.dictHostKeyHandler = null
    this.dictBeforeInputHandler = null
    this.dictNativeLayer?.destroy()
    this.dictNativeLayer = null
    this.dictNeedFocus = false
  }

  /**
   * 宿主级键盘(与搜索面板同口径):target 为词典 input 才处理;IME 组合期间不拦截;
   * Tab 循环/Escape 关闭/Enter 启动查询。
   */
  private attachDictHostKeydown(): void {
    const host = this.dictBridge ? this.dictBridge.nativeHost : undefined
    if (!host || this.dictHostKeyHandler) return
    const handler = (ev: KeyboardEvent): void => {
      if (!this.dictPanelOpen) return
      if (ev.isComposing) return // IME 组合期间不拦截。
      const target = ev.target
      if (!(target instanceof HTMLElement) || target.getAttribute('data-native-field') !== DICT_INPUT_FIELD_ID) return
      if (ev.key === 'Tab') {
        ev.preventDefault()
        ev.stopPropagation()
        this.cycleDictFocus(ev.shiftKey)
        return
      }
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        this.closeDictPanel()
        return
      }
      if (ev.key === 'Enter' && this.focusId === null) {
        // 输入框聚焦时 Enter = 启动查询(与 dict-lookup 同逻辑);按钮聚焦时 Enter 走画布路径。
        ev.preventDefault()
        ev.stopPropagation()
        this.startDictLookup()
      }
    }
    host.addEventListener('keydown', handler)
    this.dictHostKeyHandler = handler
    // GPU 按钮聚焦时拦截原生注入(编辑器 F1 同口径:防 IME 把键入重定向进输入框)。
    const guard = (ev: Event): void => {
      if (!this.dictPanelOpen || this.focusId === null) return
      const t = ev.target
      if (t instanceof HTMLElement && t.getAttribute('data-native-field') === DICT_INPUT_FIELD_ID) {
        ev.preventDefault()
        ev.stopPropagation()
      }
    }
    document.addEventListener('beforeinput', guard, true)
    this.dictBeforeInputHandler = guard
  }

  /**
   * 每帧同步词典原生输入:创建/复用层、几何与 GPU 输入框同源(含 320×640)、值=查询镜像。
   * 面板未打开/不可用 → 销毁层。
   */
  private syncDictNativeLayer(): void {
    if (!this.dictPanelOpen || !this.dictAvailable()) {
      if (this.dictNativeLayer) this.destroyDictNativeLayer()
      return
    }
    const host = this.dictBridge ? this.dictBridge.nativeHost : undefined
    if (!host) {
      // 无宿主(不应发生——入口已拦截):防御性关闭。
      this.closeDictPanel()
      return
    }
    const layout = this.layoutDict
    if (!layout) return // 本帧未布局(首帧前):等下一帧。
    // 重建叠层前先捕获聚焦请求(destroyDictNativeLayer 会复位 dictNeedFocus)。
    const needFocus = this.dictNeedFocus
    if (!this.dictNativeLayer || this.dictNativeLayer.root.parentNode !== host) {
      this.destroyDictNativeLayer()
      this.dictNativeLayer = new NativeInputLayer({
        container: host,
        tokens: this.tokens,
        onEvent: (rec) => this.onDictEvent(rec),
      })
      this.attachDictHostKeydown()
    } else {
      this.dictNativeLayer.setTokens(this.tokens)
    }
    const r = layout.input
    this.dictNativeLayer.setFields([
      {
        id: DICT_INPUT_FIELD_ID,
        name: DICT_INPUT_LABEL,
        kind: 'input',
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        value: this.dictQuery,
        placeholder: DICT_INPUT_PLACEHOLDER,
      },
    ])
    if (needFocus) {
      this.dictNeedFocus = false
      this.dictNativeLayer.focusField(DICT_INPUT_FIELD_ID)
    }
  }

  /** 原生字段事件 → 查询镜像:input/change/blur/compositionend 都同步 DOM 值(组合期间也镜像)。 */
  private onDictEvent(rec: NativeFieldEventRecord): void {
    if (!this.dictPanelOpen) return
    if (rec.fieldId !== DICT_INPUT_FIELD_ID) return
    if (rec.type === 'focus') {
      // 输入框拿回真实焦点时复位按钮语义焦点(按钮聚焦与真实焦点互斥)。
      if (this.focusId !== null) this.focusId = null
      this.requestFrame()
      return
    }
    if (rec.type === 'input' || rec.type === 'change' || rec.type === 'blur' || rec.type === 'compositionend') {
      this.dictQuery = rec.value
      this.requestFrame()
    }
  }

  /** 画布 keydown 路径(面板打开且画布聚焦):Escape 关/Tab 循环/Enter/空格激活聚焦按钮。 */
  private handleDictKey(ev: RenderInputEvent & { type: 'keydown' }): void {
    if (ev.key === 'Escape') {
      this.closeDictPanel()
      return
    }
    if (ev.key === 'Tab') {
      this.cycleDictFocus(ev.shiftKey === true)
      return
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
      // #t203c-fix B1: 激活前自愈——焦点所落控件可能已消失(重试成功/复制在飞),不激活、不重复 RPC。
      this.syncDictFocus()
      if (this.focusId !== null) this.activateDictButton(this.focusId)
    }
  }

  /**
   * Tab 循环序(含输入框=null;禁用按钮不入循环;不落背景):
   * 输入框 → 查询 → (重试) → 各标签 → 复制 → 打开原页 → 关闭 → 回输入框。
   */
  private dictFocusOrder(): Array<string | null> {
    const order: Array<string | null> = [null]
    if (this.dictLookupEnabled()) order.push('dict-lookup')
    if (this.dictRulesError !== null) order.push('dict-retry')
    if (this.layoutDict) {
      for (const tab of this.layoutDict.tabs) order.push(`dict-tab-${tab.index}`)
    }
    const active = this.dictActive()
    // #t203c-fix B3: 复制在飞(dictCopying)时 dict-copy 禁用,不入 Tab 循环(完成后重新可达)。
    if (dictResultCopyable(active) && !this.dictCopying) order.push('dict-copy')
    if (dictResultOpenable(active)) order.push('dict-open')
    order.push('dict-close')
    return order
  }

  /** focusableButtons 用(仅按钮;输入框是原生焦点不进 GPU 循环)。 */
  private dictFocusable(): string[] {
    return this.dictFocusOrder().filter((id): id is string => id !== null)
  }

  /** 焦点循环:输入框(null)与按钮间往返;按钮聚焦→真实焦点回画布,输入框→focusField。 */
  private cycleDictFocus(shiftKey: boolean): void {
    this.syncDictFocus()
    const order = this.dictFocusOrder()
    if (order.length === 0) return
    const cur = this.focusId !== null ? order.indexOf(this.focusId) : order.indexOf(null)
    const idx = cur < 0 ? 0 : cur
    const next = shiftKey ? (idx <= 0 ? order.length - 1 : idx - 1) : (idx + 1) % order.length
    this.setDictFocus(order[next])
  }

  private setDictFocus(id: string | null): void {
    this.focusId = id
    if (id === null) {
      this.dictNativeLayer?.focusField(DICT_INPUT_FIELD_ID)
    } else {
      this.dictNativeLayer?.blurField()
      this.focusCanvas()
    }
    this.requestFrame()
  }

  /**
   * #t203c-fix 焦点自愈:词典面板打开时,焦点所落控件已消失/禁用(规则重试成功后重试按钮消失、
   * 复制在飞时复制按钮禁用、新查询清掉旧标签)→ 清 focusId,不残留悬空焦点;真实焦点保持在画布,
   * 不回送输入框(避免 Enter 语义从「激活按钮」漂移成「启动查询」)。
   */
  private syncDictFocus(): void {
    if (this.focusId === null || !this.dictPanelOpen) return
    if (!this.dictFocusable().includes(this.focusId)) this.focusId = null
  }

  /** 面板指针路由(模态;touch* 一律吞掉,激活/滚动走 pointer 事件)。 */
  private onDictInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'pointerdown':
        this.onDictPointerDown(ev)
        return
      case 'pointermove':
        this.onDictPointerMove(ev)
        return
      case 'pointerup':
        this.onDictPointerUp(ev)
        return
      case 'wheel':
        this.onDictWheel(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        return
      case 'keydown':
        this.handleDictKey(ev)
        return
      default:
        return
    }
  }

  private onDictPointerDown(ev: DictPointerEvent): void {
    const layout = this.layoutDict
    if (!layout) {
      // 首帧未布局(极小窗口):按遮罩口径关闭。
      this.closeDictPanel()
      return
    }
    const x = ev.x
    const y = ev.y
    const btn = this.hitDictButton(x, y)
    if (btn !== null) {
      this.dictPress = { id: btn, x0: x, y0: y, moved: false }
      return
    }
    if (this.rectHit(layout.panel, x, y)) {
      // 面板内非按钮(释义区等):拖动滚动跟踪(不穿背景)。
      this.dictDrag = { pointerId: ev.pointerId, startY: y, startScrollTop: this.dictScrollTop, moved: false }
      this.dictPress = null
      return
    }
    // 面板外(遮罩):关闭 + 吞掉随后的 pointerup/touchend(模态;背景不响应)。
    this.dictSwallowUp = true
    this.closeDictPanel()
  }

  private onDictPointerMove(ev: DictPointerEvent): void {
    const press = this.dictPress
    if (press) {
      const dx = ev.x - press.x0
      const dy = ev.y - press.y0
      if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) {
        press.moved = true
        this.dictPress = null
      }
    }
    const drag = this.dictDrag
    if (drag && ev.pointerId === drag.pointerId) {
      const dy = ev.y - drag.startY
      if (Math.abs(dy) > 2) drag.moved = true
      this.dictScrollTop = drag.startScrollTop - dy
      this.clampDictScroll()
      this.requestFrame()
    }
  }

  private onDictPointerUp(ev: DictPointerEvent): void {
    const drag = this.dictDrag
    if (drag) {
      this.dictDrag = null
      this.requestFrame()
      if (drag.moved) return // 真实拖动只滚动不激活。
    }
    const press = this.dictPress
    this.dictPress = null
    if (!press || press.moved) return
    // 同按钮释放才激活(与壳层按钮同口径)。
    if (this.hitDictButtonAt(press.id, ev.x, ev.y) !== press.id) return
    this.activateDictButton(press.id)
  }

  private onDictWheel(ev: RenderInputEvent): void {
    if (ev.type !== 'wheel') return
    const layout = this.layoutDict
    if (!layout) return
    // 仅面板内滚轮滚动释义区;遮罩上滚轮不滚动背景(模态屏蔽)。
    if (!this.rectHit(layout.panel, ev.x, ev.y)) return
    this.dictScrollTop += ev.deltaY
    this.clampDictScroll()
    this.requestFrame()
  }

  /** 滚动偏移钳制(布局同源;释义未超出时为 0)。 */
  private clampDictScroll(): void {
    const layout = this.layoutDict
    if (!layout || !layout.list) return
    const max = Math.max(0, layout.contentH - layout.list.height)
    this.dictScrollTop = Math.min(Math.max(0, this.dictScrollTop), max)
  }

  /** 坐标命中按钮(面板内;释义文本区不是按钮,走拖动滚动)。 */
  private hitDictButton(x: number, y: number): string | null {
    const layout = this.layoutDict
    if (!layout) return null
    // #t203c-fix B2: 面板外一律按遮罩处理(兜底;遮罩点击必关,不被任何按钮截走)。
    if (!this.rectHit(layout.panel, x, y)) return null
    if (this.rectHit(layout.close, x, y)) return 'dict-close'
    if (this.rectHit(layout.lookup, x, y)) return 'dict-lookup'
    if (layout.retry && this.rectHit(layout.retry, x, y)) return 'dict-retry'
    for (const tab of layout.tabs) {
      if (this.rectHit(tab.rect, x, y)) return `dict-tab-${tab.index}`
    }
    if (layout.copy && this.rectHit(layout.copy, x, y)) return 'dict-copy'
    if (layout.open && this.rectHit(layout.open, x, y)) return 'dict-open'
    return null
  }

  /** 同按钮释放复核(id → 该按钮当前 rect 是否命中)。 */
  private hitDictButtonAt(id: string, x: number, y: number): string | null {
    const layout = this.layoutDict
    if (!layout) return null
    if (!this.rectHit(layout.panel, x, y)) return null
    if (id === 'dict-close' && this.rectHit(layout.close, x, y)) return id
    if (id === 'dict-lookup' && this.rectHit(layout.lookup, x, y)) return id
    if (id === 'dict-retry' && layout.retry && this.rectHit(layout.retry, x, y)) return id
    if (id.startsWith('dict-tab-')) {
      const idx = Number(id.slice('dict-tab-'.length))
      const tab = layout.tabs.find((t) => t.index === idx)
      if (tab && this.rectHit(tab.rect, x, y)) return id
    }
    if (id === 'dict-copy' && layout.copy && this.rectHit(layout.copy, x, y)) return id
    if (id === 'dict-open' && layout.open && this.rectHit(layout.open, x, y)) return id
    return null
  }

  /** 面板按钮激活(禁用守卫在各自方法内:no-op)。 */
  private activateDictButton(id: string): void {
    switch (id) {
      case 'dict-close':
        this.closeDictPanel()
        return
      case 'dict-lookup':
        this.startDictLookup()
        return
      case 'dict-retry':
        // 重试:重拉规则(loadingRules 态;成功后按当前 query 自动查询)。
        this.loadDictRules()
        return
      case 'dict-copy':
        this.activateDictCopy()
        return
      case 'dict-open':
        this.activateDictOpen()
        return
      default:
        if (id.startsWith('dict-tab-')) {
          this.setDictActiveIndex(Number(id.slice('dict-tab-'.length)))
        }
        return
    }
  }

  /** 切标签(不重发 RPC;清 notice、释义滚回顶部;异常索引回退第一项)。 */
  private setDictActiveIndex(index: number): void {
    const outcome = this.dictResults[index]
    const first = this.dictResults[0]
    this.dictActiveId = outcome !== undefined ? outcome.id : first !== undefined ? first.id : null
    this.dictNotice = null
    this.dictScrollTop = 0
    this.requestFrame()
  }

  /** 复制激活(复用 options.clipboard 注入;在飞重复触发忽略;notice 切标签/新查询/关闭清)。 */
  private activateDictCopy(): void {
    if (this.dictCopying) return // 复制在飞:重复触发忽略。
    const active = this.dictActive()
    if (active === null || !dictResultCopyable(active)) return
    const text = active.text as string // copyable 保证非空字符串。
    const activeId = this.dictActiveId
    this.dictCopying = true
    this.dictNotice = null
    const gen = ++this.dictCopyGen
    let result: Promise<void> | void
    try {
      result = this.options.clipboard ? this.options.clipboard(text) : defaultClipboardWrite(text)
    } catch {
      // 注入实现同步抛错:统一按失败处理。
      this.settleDictCopy(gen, activeId, false)
      return
    }
    Promise.resolve(result).then(
      () => this.settleDictCopy(gen, activeId, true),
      () => this.settleDictCopy(gen, activeId, false),
    )
    this.requestFrame()
  }

  /** 复制 settle:代不符忽略;释放在飞;面板仍开且激活项未变才写 notice。 */
  private settleDictCopy(gen: number, activeId: string | null, ok: boolean): void {
    if (gen !== this.dictCopyGen) return // 旧调用:已关闭/新复制,结果必须忽略。
    this.dictCopying = false
    if (!this.dictPanelOpen || this.dictActiveId !== activeId) return // 面板已关或已切标签:不写 notice。
    this.dictNotice = ok ? DICT_NOTICE_COPIED : DICT_NOTICE_COPY_FAILED
    this.requestFrame()
  }

  /** 打开原页(走 bridge.openUrl;缺省 window.open;不改面板状态)。 */
  private activateDictOpen(): void {
    const active = this.dictActive()
    if (active === null || !dictResultOpenable(active)) return
    const url = active.url as string // openable 保证非空字符串。
    const bridge = this.dictBridge
    if (!bridge) return
    const open = bridge.openUrl ?? ((u: string) => window.open(u, '_blank', 'noopener'))
    open(url)
  }

  /** 拉规则列表(listDictRules):代际递增作废迟到响应;失败进错误态(不关面板)。 */
  private loadDictRules(): void {
    const bridge = this.dictBridge
    if (!bridge) return
    const token = ++this.dictToken
    this.dictLoadingRules = true
    this.dictRulesError = null
    this.dictRules = []
    this.dictResults = []
    this.dictActiveId = null
    this.dictNotice = null
    this.requestFrame()
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('listDictRules', {}))
    } catch (err) {
      this.settleDictRulesError(token, err)
      return
    }
    result.then(
      (res) => this.settleDictRules(token, res),
      (err) => this.settleDictRulesError(token, err),
    )
  }

  /** 规则落地:解析(非法响应=空列表);有启用规则且有查询词 → 立即自动查询;否则按态提示。 */
  private settleDictRules(token: number, res: unknown): void {
    if (this.dictUnmounted || token !== this.dictToken || !this.dictPanelOpen) return
    this.dictLoadingRules = false
    this.dictRules = parseDictRulesResponse(res)
    this.dictRulesError = null
    const enabled = enabledDictRules(this.dictRules)
    if (enabled.length === 0) {
      // 无启用字典:空态由 rulesCount=0 驱动(不查询、零 RPC)。
      this.dictHint = ''
    } else if (this.dictQuery.trim().length > 0) {
      this.startDictLookup() // 重试成功/打开即有选区词:按当前 query 自动查询。
      return // startDictLookup 内部已 requestFrame。
    } else {
      this.dictHint = DICT_HINT_EMPTY_QUERY
    }
    this.requestFrame()
  }

  /** 规则失败结算:错误态(「字典列表加载失败[:detail]」)+重试;不关面板、不清 query。 */
  private settleDictRulesError(token: number, err: unknown): void {
    if (this.dictUnmounted || token !== this.dictToken || !this.dictPanelOpen) return
    this.dictLoadingRules = false
    this.dictRules = []
    this.dictResults = []
    this.dictActiveId = null
    const detail = dictErrorText(err)
    this.dictRulesError = detail.length > 0 ? `${DICT_RULES_ERROR}：${detail}` : DICT_RULES_ERROR
    this.requestFrame()
  }

  /**
   * 启动查询(dict-lookup/输入框 Enter/规则到位自动):空词只提示零 RPC;
   * 清旧结果、busy 置位、代际递增;lookupAll 并发查全部启用规则(单本失败隔离在 lookupAll 内)。
   */
  private startDictLookup(): void {
    if (!this.dictPanelOpen || this.dictBusy || this.dictLoadingRules || this.dictRulesError !== null) return
    const key = this.dictQuery.trim()
    if (key.length === 0) {
      // 空词:只提示,零 RPC;清空旧结果,避免空词提示下仍显示过期释义。
      this.dictHint = DICT_HINT_EMPTY_QUERY
      this.dictResults = []
      this.dictActiveId = null
      this.dictNotice = null
      this.dictScrollTop = 0
      this.requestFrame()
      return
    }
    const bridge = this.dictBridge
    if (!bridge) return
    const enabled = enabledDictRules(this.dictRules)
    const token = ++this.dictToken
    this.dictResults = []
    this.dictActiveId = null
    this.dictHint = ''
    this.dictNotice = null
    this.dictScrollTop = 0
    this.dictBusy = true
    this.requestFrame()
    try {
      Promise.resolve(lookupAll(enabled, key, (ruleId, k) => bridge.call('lookupDict', { ruleId, key: k }))).then(
        (outcomes) => this.settleDictLookup(token, outcomes),
        (err) => this.settleDictLookupError(token, err),
      )
    } catch (err) {
      this.settleDictLookupError(token, err)
    }
  }

  /** 查询落地:busy 释放;结果按 lookupAll 顺序;默认激活第一项。 */
  private settleDictLookup(token: number, outcomes: readonly DictLookupOutcome[]): void {
    if (this.dictUnmounted || token !== this.dictToken || !this.dictPanelOpen) return
    this.dictBusy = false
    this.dictResults = outcomes.map((o) => ({ ...o }))
    this.dictActiveId = outcomes.length > 0 ? outcomes[0].id : null
    this.requestFrame()
  }

  /** 查询失败结算(防御路径:lookupAll 用 allSettled 理论上不 reject):busy 释放+提示。 */
  private settleDictLookupError(token: number, err: unknown): void {
    if (this.dictUnmounted || token !== this.dictToken || !this.dictPanelOpen) return
    this.dictBusy = false
    this.dictHint = `${DICT_LOOKUP_FAILED}${dictErrorText(err)}`
    this.requestFrame()
  }

  /** 词典面板绘制(模态:遮罩+面板;绘制/命中/语义/原生字段同源于 computeDictPanelLayout)。 */
  private drawDictPanel(env: SceneEnv): void {
    if (!this.dictPanelOpen || !this.dictAvailable()) {
      this.layoutDict = null
      return
    }
    // resize 复位释义区滚动(卡 3.5:布局同源,尺寸变化旧偏移无意义)。
    if (this.dictLayoutW !== env.width || this.dictLayoutH !== env.height) {
      this.dictScrollTop = 0
      this.dictLayoutW = env.width
      this.dictLayoutH = env.height
    }
    const text = this.text
    const layout = computeDictPanelLayout(this.envWidth(), this.envHeight(), {
      results: this.dictResults,
      activeId: this.dictActiveId,
      loadingRules: this.dictLoadingRules,
      rulesError: this.dictRulesError,
      rulesCount: enabledDictRules(this.dictRules).length,
      busy: this.dictBusy,
      hint: this.dictHint,
      notice: this.dictNotice,
      scrollTop: this.dictScrollTop,
      measure: text ? (s: string, fs: number) => text.measure(s, fs) : undefined,
    })
    if (!layout) {
      this.layoutDict = null
      return
    }
    // 钳制后的滚动偏移回写(绘制/命中/语义同源)。
    this.dictScrollTop = layout.scrollTop
    this.layoutDict = layout
    const tokens = this.tokens
    const d = env.draw
    // 遮罩:背景压暗(模态;与搜索面板同口径)。
    d.rect(0, 0, env.width, env.height, rgba(tokens.ink, 120))
    // 面板:外描边 + 纸色底。
    d.roundRect(layout.panel.x, layout.panel.y, layout.panel.width, layout.panel.height, 12, rgba(tokens.line))
    d.roundRect(layout.panel.x + 1, layout.panel.y + 1, layout.panel.width - 2, layout.panel.height - 2, 11, rgba(tokens.paper2))
    // 标题(关闭按钮单独绘制)。
    if (text) {
      text.drawText(
        env,
        DICT_PANEL_TITLE,
        layout.panel.x + DICT_PAD_X,
        layout.panel.y + DICT_PAD_Y + (DICT_HEADER_H - FONT_TITLE) / 2,
        FONT_TITLE,
        css(tokens.ink),
        { align: 'left', maxWidth: layout.heading.width },
      )
    }
    this.drawDictButton(env, 'dict-close', layout.close, DICT_BTN_CLOSE, false, false)
    // 输入框:GPU 底(描边+纸面);原生 input 叠层几何同源(placeholder 由原生字段渲染)。
    d.roundRect(layout.input.x, layout.input.y, layout.input.width, layout.input.height, 8, rgba(tokens.line))
    d.roundRect(layout.input.x + 1, layout.input.y + 1, layout.input.width - 2, layout.input.height - 2, 7, rgba(tokens.paper))
    this.drawDictButton(env, 'dict-lookup', layout.lookup, DICT_BTN_LOOKUP, true, !this.dictLookupEnabled())
    // 状态行(notice 优先于 hint)。
    if (layout.status && layout.statusText !== null && text) {
      text.drawText(
        env,
        layout.statusText,
        layout.status.x,
        layout.status.y + (DICT_HINT_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.accent),
        { align: 'left', maxWidth: layout.status.width },
      )
    }
    // body:规则加载失败(错误文字+重试)。
    if (layout.error && this.dictRulesError !== null && text) {
      text.drawText(
        env,
        this.dictRulesError,
        layout.error.x,
        layout.error.y + (DICT_MSG_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.danger),
        { align: 'left', maxWidth: layout.error.width },
      )
    }
    if (layout.retry) this.drawDictButton(env, 'dict-retry', layout.retry, DICT_BTN_RETRY, false, false)
    // body:空态(无启用字典)。
    if (layout.emptyTitle && text) {
      text.drawText(
        env,
        DICT_EMPTY_TITLE,
        layout.emptyTitle.x,
        layout.emptyTitle.y + (DICT_HINT_H - FONT_ENTRY) / 2,
        FONT_ENTRY,
        css(tokens.ink3),
        { align: 'center', maxWidth: layout.emptyTitle.width },
      )
    }
    if (layout.emptyDesc && text) {
      text.drawText(
        env,
        DICT_EMPTY_DESC,
        layout.emptyDesc.x,
        layout.emptyDesc.y,
        FONT_PROGRESS,
        css(tokens.ink3),
        { align: 'center', maxWidth: layout.emptyDesc.width },
      )
    }
    // body:加载中。
    if (this.dictLoadingRules && text) {
      text.drawText(
        env,
        DICT_HINT_LOADING,
        layout.panel.x + DICT_PAD_X,
        layout.panel.y + DICT_PAD_Y + DICT_HEADER_H + DICT_GAP + DICT_INPUT_H + DICT_GAP + (DICT_MSG_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.ink3),
        { align: 'center', maxWidth: layout.panel.width - DICT_PAD_X * 2 },
      )
    }
    // body:标签栏(换行布局,不溢出面板)。
    for (const tab of layout.tabs) {
      this.drawDictTab(env, tab.index, tab.rect)
    }
    // body:释义滚动区(底 + 完整可见行;裁切由布局保证)。
    if (layout.list) {
      d.roundRect(layout.list.x, layout.list.y, layout.list.width, layout.list.height, 8, rgba(tokens.line))
      d.roundRect(layout.list.x + 1, layout.list.y + 1, layout.list.width - 2, layout.list.height - 2, 7, rgba(tokens.paper))
      if (text) {
        for (const line of layout.lines) {
          text.drawText(env, line.text, layout.list.x + DICT_PAD_X, line.y, DICT_FONT_BODY, css(tokens.ink), {
            align: 'left',
            maxWidth: layout.list.width - DICT_PAD_X * 2,
          })
        }
      }
    }
    // 操作行:复制/打开原页(按当前激活项可用性)。
    const active = this.dictActive()
    if (layout.copy) {
      this.drawDictButton(env, 'dict-copy', layout.copy, DICT_BTN_COPY, false, !dictResultCopyable(active) || this.dictCopying)
    }
    if (layout.open) {
      this.drawDictButton(env, 'dict-open', layout.open, DICT_BTN_OPEN, false, !dictResultOpenable(active))
    }
  }

  /** 词典面板按钮绘制(主色/幽灵底 + 焦点环 accentSoft + 禁用 ink3;与搜索按钮同口径)。 */
  private drawDictButton(
    env: SceneEnv,
    id: string,
    rect: SemanticRect,
    label: string,
    primary: boolean,
    disabled: boolean,
  ): void {
    const tokens = this.tokens
    const d = env.draw
    const focused = this.focusId === id && !disabled
    const fill = primary ? tokens.accent : tokens.paper
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(fill))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(primary ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(fill))
    }
    const text = this.text
    if (!text) return
    const color = disabled ? css(tokens.ink3) : css(primary ? tokens.paper : tokens.ink)
    text.drawText(env, label, rect.x + rect.width / 2, rect.y + (rect.height - FONT_ENTRY) / 2, FONT_ENTRY, color, {
      align: 'center',
      maxWidth: rect.width - 8,
    })
  }

  /** 标签绘制(选中 accent 底 paper 字;未选纸底 ink 字;焦点环同按钮口径)。 */
  private drawDictTab(env: SceneEnv, index: number, rect: SemanticRect): void {
    const outcome = this.dictResults[index]
    const tokens = this.tokens
    const d = env.draw
    const selected = outcome !== undefined && outcome.id === this.dictActiveId
    const focused = this.focusId === `dict-tab-${index}`
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(selected ? tokens.accent : tokens.paper))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(selected ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(selected ? tokens.accent : tokens.paper))
    }
    const text = this.text
    if (!text || !outcome) return
    text.drawText(
      env,
      dictTabName(outcome),
      rect.x + rect.width / 2,
      rect.y + (rect.height - FONT_ENTRY) / 2,
      FONT_ENTRY,
      css(selected ? tokens.paper : tokens.ink),
      { align: 'center', maxWidth: rect.width - 8 },
    )
  }

  /** 词典面板语义节点(可见才注册;输入框不进注册表;失败标签名含「失败」)。 */
  private dictSemNodes(): SemanticNode[] {
    const layout = this.layoutDict
    if (!layout) return []
    const nodes: SemanticNode[] = [
      { id: 'dict-dialog', role: 'dialog', name: DICT_PANEL_TITLE, bounds: layout.panel, states: { modal: true } },
      {
        id: 'dict-title',
        role: 'heading',
        name: DICT_PANEL_TITLE,
        bounds: layout.heading,
        parent: 'dict-dialog',
      },
      {
        id: 'dict-close',
        role: 'button',
        name: DICT_BTN_CLOSE,
        bounds: layout.close,
        states: { focused: this.focusId === 'dict-close' },
        parent: 'dict-dialog',
      },
      {
        id: 'dict-lookup',
        role: 'button',
        name: DICT_BTN_LOOKUP,
        bounds: layout.lookup,
        states: { focused: this.focusId === 'dict-lookup', disabled: !this.dictLookupEnabled() },
        parent: 'dict-dialog',
      },
    ]
    if (layout.status && layout.statusText !== null) {
      nodes.push({
        id: 'dict-status',
        role: 'status',
        name: layout.statusText,
        bounds: layout.status,
        parent: 'dict-dialog',
      })
    }
    if (layout.error && this.dictRulesError !== null) {
      nodes.push({
        id: 'dict-error',
        role: 'alert',
        name: this.dictRulesError,
        bounds: layout.error,
        states: { error: true },
        parent: 'dict-dialog',
      })
      if (layout.retry) {
        nodes.push({
          id: 'dict-retry',
          role: 'button',
          name: DICT_BTN_RETRY,
          bounds: layout.retry,
          states: { focused: this.focusId === 'dict-retry' },
          parent: 'dict-dialog',
        })
      }
    }
    if (layout.emptyTitle) {
      nodes.push({
        id: 'dict-empty',
        role: 'status',
        name: DICT_EMPTY_TITLE,
        bounds: layout.emptyTitle,
        parent: 'dict-dialog',
      })
      if (layout.emptyDesc) {
        nodes.push({
          id: 'dict-empty-desc',
          role: 'status',
          name: DICT_EMPTY_DESC,
          bounds: layout.emptyDesc,
          parent: 'dict-dialog',
        })
      }
    }
    if (layout.tablist) {
      nodes.push({
        id: 'dict-tablist',
        role: 'tablist',
        name: '字典',
        bounds: layout.tablist,
        parent: 'dict-dialog',
      })
      for (const tab of layout.tabs) {
        const outcome = this.dictResults[tab.index]
        if (!outcome) continue
        nodes.push({
          id: `dict-tab-${tab.index}`,
          role: 'tab',
          name: dictTabName(outcome),
          bounds: tab.rect,
          states: {
            selected: outcome.id === this.dictActiveId,
            focused: this.focusId === `dict-tab-${tab.index}`,
          },
          parent: 'dict-tablist',
        })
      }
    }
    if (layout.list) {
      nodes.push({
        id: 'dict-result',
        role: 'scrollbox',
        name: DICT_RESULT_LABEL,
        bounds: layout.list,
        parent: 'dict-dialog',
      })
    }
    const active = this.dictActive()
    if (layout.copy) {
      nodes.push({
        id: 'dict-copy',
        role: 'button',
        name: DICT_BTN_COPY,
        bounds: layout.copy,
        states: {
          focused: this.focusId === 'dict-copy',
          disabled: !dictResultCopyable(active) || this.dictCopying,
        },
        parent: 'dict-dialog',
      })
    }
    if (layout.open) {
      nodes.push({
        id: 'dict-open',
        role: 'button',
        name: DICT_BTN_OPEN,
        bounds: layout.open,
        states: { focused: this.focusId === 'dict-open', disabled: !dictResultOpenable(active) },
        parent: 'dict-dialog',
      })
    }
    return nodes
  }

  // ---------- #t204c1 目录面板(模态;仅 tocBridge 注入时可达;无桥 shell-toc 走旧 onToc) ----------

  /** 目录面板可用:桥注入即可(无 nativeHost 时两个文本输入禁用,其余照常)。 */
  private tocAvailable(): boolean {
    return this.tocBridge !== null
  }

  /** 当前章自然下标(reader anchor;无 = null)。 */
  private tocCurrentIndex(): number | null {
    const anchor = this.reader.currentAnchor()
    return anchor !== null && anchor !== undefined ? anchor.chapterIndex : null
  }

  /** 目录实时视图(statePublic 用;未注入 tocBridge = null)。 */
  private tocView(): ReaderTocView | null {
    if (!this.tocBridge) return null
    const win = tocWindowRows(this.tocRows, this.tocPage, this.tocLoadedPages)
    const cur = this.tocCurrentIndex()
    return {
      open: this.tocPanelOpen,
      total: this.tocTotal,
      chapterCount: this.tocChapters.length,
      filteredCount: this.tocRows.length,
      currentIndex: cur,
      reversed: this.tocReversed,
      query: this.tocQuery,
      jumpValue: this.tocJumpValue,
      jumpNotice: this.tocNotice,
      page: this.tocPage,
      loadedPages: this.tocLoadedPages,
      loadingChapter: this.tocLoadingChapter,
      rows: win.rows.map((r) => ({
        chapterIndex: r.chapterIndex,
        title: r.title,
        isVolume: r.isVolume,
        selected: cur !== null && r.chapterIndex === cur && tocIsNavigable(r),
      })),
    }
  }

  /** 目录运行态复位(关闭/卸载共用;不清桥本身;重开时重读 chapters/倒序)。 */
  private resetTocState(): void {
    this.tocChapters = []
    this.tocRows = []
    this.tocTotal = 0
    this.tocReversed = false
    this.tocQuery = ''
    this.tocJumpValue = ''
    this.tocNotice = null
    this.tocPage = 1
    this.tocLoadedPages = 1
    this.tocLoadingChapter = null
    this.tocScrollTop = 0
    this.tocPress = null
    this.tocDrag = null
    this.tocLayoutW = 0
    this.tocLayoutH = 0
    this.layoutToc = null
  }

  /** 过滤/显示序重算(chapters+query+reversed → 显示序行 + 可导航总数)。 */
  private recomputeToc(): void {
    const filtered = tocFilterRows(this.tocChapters, this.tocQuery)
    this.tocRows = tocDisplayRows(filtered, this.tocReversed)
    this.tocTotal = tocNavTotal(filtered)
  }

  /**
   * 打开目录面板(幂等;模态):先关其他面板(互斥),重读 chapters 快照与倒序态,
   * query 清空、过滤全量;当前章在可导航列表则初始页定位到它,否则第 1 页;
   * 初始焦点在关闭按钮(真实焦点回画布)。
   */
  private openTocPanel(): void {
    if (!this.tocBridge || this.tocPanelOpen) return
    // 互斥(卡 3.2):其他面板/弹层已开时先关,再开目录。
    if (this.moreOpen) this.closeMore()
    if (this.searchPanelOpen) this.closeSearchPanel()
    if (this.dictPanelOpen) this.closeDictPanel()
    if (this.notesPanelOpen) this.closeNotesPanel()
    if (this.bookmarksPanelOpen) this.closeBookmarksPanel()
    if (this.settingsPanel && this.settingsPanel.isOpen) this.closeSettings()
    this.layoutPanel = null
    const raw = typeof this.tocBridge.chapters === 'function' ? this.tocBridge.chapters() : this.tocBridge.chapters
    this.tocChapters = raw ?? []
    this.tocReversedKey = this.tocBridge.reversedStorageKey ?? TOC_REVERSED_KEY_DEFAULT
    this.tocReversed = tocReadReversed(this.tocReversedKey)
    this.tocQuery = ''
    this.tocJumpValue = ''
    this.tocNotice = null
    this.tocPage = 1
    this.tocLoadedPages = 1
    this.tocScrollTop = 0
    this.tocPress = null
    this.tocDrag = null
    this.tocSwallowUp = false
    this.tocLoadingChapter = null
    this.recomputeToc()
    // 当前章定位(卡 3.2):在可导航列表中 → 初始页 = 它所在页;否则第 1 页。
    const cur = this.tocCurrentIndex()
    if (cur !== null) {
      const rowPos = tocRowPosForChapter(this.tocRows, cur)
      const row = rowPos !== null ? this.tocRows[rowPos] : null
      if (rowPos !== null && row !== null && tocIsNavigable(row)) {
        this.tocPage = tocPageForIndex(rowPos)
        const rowInWindow = rowPos - (this.tocPage - 1) * TOC_PAGE_SIZE
        this.tocScrollTop = Math.max(0, rowInWindow * TOC_ROW_H - TOC_ROW_H)
      }
    }
    this.tocPanelOpen = true
    this.focusId = 'toc-close'
    this.focusCanvas()
    this.requestFrame()
  }

  /** 关闭目录面板(幂等):代际递增作废在飞打开(迟到结算不改状态/不关新面板);焦点回画布。 */
  private closeTocPanel(): void {
    if (!this.tocPanelOpen) return
    this.tocPanelOpen = false
    this.tocOpenToken++
    this.resetTocState()
    this.destroyTocNativeLayer()
    this.focusId = null
    this.focusCanvas()
    this.requestFrame()
  }

  /** 移除原生输入叠层 + 宿主/document 监听(关闭/卸载路径;可重复调用)。 */
  private destroyTocNativeLayer(): void {
    const host = this.tocBridge ? this.tocBridge.nativeHost : undefined
    if (host && this.tocHostKeyHandler) host.removeEventListener('keydown', this.tocHostKeyHandler)
    if (this.tocBeforeInputHandler) document.removeEventListener('beforeinput', this.tocBeforeInputHandler, true)
    this.tocHostKeyHandler = null
    this.tocBeforeInputHandler = null
    this.tocNativeLayer?.destroy()
    this.tocNativeLayer = null
    this.tocNeedFocus = false
  }

  /**
   * 宿主级键盘(与词典面板同口径):target 为目录 input 才处理;IME 组合期间不拦截;
   * Tab 循环/Escape 关闭/章节号输入 Enter = 跳转。
   */
  private attachTocHostKeydown(): void {
    const host = this.tocBridge ? this.tocBridge.nativeHost : undefined
    if (!host || this.tocHostKeyHandler) return
    const handler = (ev: KeyboardEvent): void => {
      if (!this.tocPanelOpen) return
      if (ev.isComposing) return
      const target = ev.target
      if (!(target instanceof HTMLElement)) return
      const field = target.getAttribute('data-native-field')
      if (field !== TOC_QUERY_FIELD_ID && field !== TOC_JUMP_FIELD_ID) return
      if (ev.key === 'Tab') {
        ev.preventDefault()
        ev.stopPropagation()
        this.cycleTocFocus(ev.shiftKey === true)
        return
      }
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        this.closeTocPanel()
        return
      }
      if (ev.key === 'Enter' && field === TOC_JUMP_FIELD_ID) {
        // 章节号输入框回车 = 跳转(搜索框 Enter 无操作,卡 3.4.7)。
        ev.preventDefault()
        ev.stopPropagation()
        this.activateTocJump()
      }
    }
    host.addEventListener('keydown', handler)
    this.tocHostKeyHandler = handler
    // GPU 按钮聚焦时拦截原生注入(词典同口径:防 IME 把键入重定向进输入框)。
    const guard = (ev: Event): void => {
      if (!this.tocPanelOpen || this.focusId === null) return
      if (this.focusId === TOC_QUERY_FOCUS || this.focusId === TOC_JUMP_FOCUS) return
      const t = ev.target
      if (t instanceof HTMLElement) {
        const field = t.getAttribute('data-native-field')
        if (field === TOC_QUERY_FIELD_ID || field === TOC_JUMP_FIELD_ID) {
          ev.preventDefault()
          ev.stopPropagation()
        }
      }
    }
    document.addEventListener('beforeinput', guard, true)
    this.tocBeforeInputHandler = guard
  }

  /**
   * 每帧同步目录原生输入:创建/复用层、几何与 GPU 输入框同源(含 320×640)、值=镜像。
   * 面板未打开/无宿主 → 销毁层(无宿主时输入禁用是常态,不报错)。
   */
  private syncTocNativeLayer(): void {
    const host = this.tocBridge ? this.tocBridge.nativeHost : undefined
    if (!this.tocPanelOpen || !host) {
      if (this.tocNativeLayer) this.destroyTocNativeLayer()
      return
    }
    const layout = this.layoutToc
    if (!layout) return // 本帧未布局(首帧前):等下一帧。
    if (!this.tocNativeLayer || this.tocNativeLayer.root.parentNode !== host) {
      this.destroyTocNativeLayer()
      this.tocNativeLayer = new NativeInputLayer({
        container: host,
        tokens: this.tokens,
        onEvent: (rec) => this.onTocEvent(rec),
      })
      this.attachTocHostKeydown()
    } else {
      this.tocNativeLayer.setTokens(this.tokens)
    }
    const fields: NativeFieldSpec[] = [
      {
        id: TOC_QUERY_FIELD_ID,
        name: TOC_QUERY_LABEL,
        kind: 'input',
        x: layout.queryInput.x,
        y: layout.queryInput.y,
        width: layout.queryInput.width,
        height: layout.queryInput.height,
        value: this.tocQuery,
        placeholder: TOC_QUERY_LABEL,
      },
      {
        id: TOC_JUMP_FIELD_ID,
        name: TOC_JUMP_INPUT_LABEL,
        kind: 'input',
        x: layout.jumpInput.x,
        y: layout.jumpInput.y,
        width: layout.jumpInput.width,
        height: layout.jumpInput.height,
        value: this.tocJumpValue,
        placeholder: TOC_JUMP_INPUT_LABEL,
      },
    ]
    this.tocNativeLayer.setFields(fields)
    if (this.tocNeedFocus) {
      this.tocNeedFocus = false
      this.tocNativeLayer.focusField(TOC_QUERY_FIELD_ID)
    }
  }

  /** 原生字段事件 → 镜像同步:input/change/blur/compositionend;focus 复位语义焦点。 */
  private onTocEvent(rec: NativeFieldEventRecord): void {
    if (!this.tocPanelOpen) return
    if (rec.type === 'focus') {
      // 输入框拿回真实焦点:语义焦点置对应哨兵(按钮聚焦与真实焦点互斥)。
      this.focusId = rec.fieldId === TOC_JUMP_FIELD_ID ? TOC_JUMP_FOCUS : TOC_QUERY_FOCUS
      this.requestFrame()
      return
    }
    if (rec.type === 'input' || rec.type === 'change' || rec.type === 'blur' || rec.type === 'compositionend') {
      if (rec.fieldId === TOC_QUERY_FIELD_ID) {
        this.onTocQueryChange(rec.value)
      } else if (rec.fieldId === TOC_JUMP_FIELD_ID) {
        this.tocJumpValue = rec.value
        this.requestFrame()
      }
    }
  }

  /** 搜索输入变化(卡 3.4.1):实时过滤;页/加载页复位;提示清空;保留倒序;滚动复位。 */
  private onTocQueryChange(value: string): void {
    this.tocQuery = value
    this.tocPage = 1
    this.tocLoadedPages = 1
    this.tocNotice = null
    this.tocScrollTop = 0
    this.recomputeToc()
    this.syncTocFocus()
    this.requestFrame()
  }

  /** 画布 keydown 路径(面板打开且画布聚焦):Escape 关/Tab 循环/Enter/空格激活聚焦按钮。 */
  private handleTocKey(ev: RenderInputEvent & { type: 'keydown' }): void {
    if (ev.key === 'Escape') {
      this.closeTocPanel()
      return
    }
    if (ev.key === 'Tab') {
      this.cycleTocFocus(ev.shiftKey === true)
      return
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
      // 激活前自愈:焦点所落控件可能已消失(过滤/加载变化),不激活悬空焦点。
      this.syncTocFocus()
      if (this.focusId !== null) this.activateTocButton(this.focusId)
    }
  }

  /**
   * Tab 循环序(卡 3.4.7;不落背景):
   * 关闭 → 倒序 → 当前章 → (有宿主:搜索输入 → 章节号输入) → 跳转 → 可见可导航行 → 加载更多。
   * 卷行不可聚焦;两个输入框以哨兵 id 表示(真实焦点在 NativeInputLayer)。
   */
  private tocFocusOrder(): string[] {
    const order: string[] = ['toc-close', 'toc-reverse', 'toc-current']
    const hasNative = this.tocBridge !== null && this.tocBridge.nativeHost !== undefined
    if (hasNative) order.push(TOC_QUERY_FOCUS, TOC_JUMP_FOCUS)
    order.push('toc-jump')
    const layout = this.layoutToc
    if (layout) {
      for (const row of layout.rows) {
        if (row.navigable) order.push(`toc-row-${row.chapterIndex}`)
      }
      if (layout.more) order.push('toc-more')
    }
    return order
  }

  /** focusableButtons 用(面板打开时只有目录控件;输入框哨兵也在列)。 */
  private tocFocusable(): string[] {
    return this.tocFocusOrder()
  }

  /** 焦点循环:按钮与输入框哨兵间往返;按钮聚焦→真实焦点回画布,哨兵→focusField。 */
  private cycleTocFocus(shiftKey: boolean): void {
    this.syncTocFocus()
    const order = this.tocFocusOrder()
    if (order.length === 0) return
    const cur = this.focusId !== null ? order.indexOf(this.focusId) : -1
    const idx = cur < 0 ? 0 : cur
    const next = shiftKey ? (idx <= 0 ? order.length - 1 : idx - 1) : (idx + 1) % order.length
    this.setTocFocus(order[next])
  }

  private setTocFocus(id: string): void {
    this.focusId = id
    if (id === TOC_QUERY_FOCUS) {
      this.tocNativeLayer?.focusField(TOC_QUERY_FIELD_ID)
    } else if (id === TOC_JUMP_FOCUS) {
      this.tocNativeLayer?.focusField(TOC_JUMP_FIELD_ID)
    } else {
      this.tocNativeLayer?.blurField()
      this.focusCanvas()
    }
    this.requestFrame()
  }

  /** 焦点自愈:面板打开时焦点控件已消失/被禁(过滤/加载/滚动变化)→ 回关闭按钮,不残留悬空焦点。 */
  private syncTocFocus(): void {
    if (!this.tocPanelOpen) return
    if (this.focusId === null) return
    if (!this.tocFocusOrder().includes(this.focusId)) {
      this.focusId = 'toc-close'
      this.tocNativeLayer?.blurField()
      this.focusCanvas()
    }
  }

  /** 面板指针路由(模态;touch* 一律吞掉,激活/滚动走 pointer 事件)。 */
  private onTocInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'pointerdown':
        this.onTocPointerDown(ev)
        return
      case 'pointermove':
        this.onTocPointerMove(ev)
        return
      case 'pointerup':
        this.onTocPointerUp(ev)
        return
      case 'wheel':
        this.onTocWheel(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        return
      case 'keydown':
        this.handleTocKey(ev)
        return
      default:
        return
    }
  }

  private onTocPointerDown(ev: TocPointerEvent): void {
    const layout = this.layoutToc
    if (!layout) {
      // 首帧未布局(极小窗口):按遮罩口径关闭。
      this.closeTocPanel()
      return
    }
    const x = ev.x
    const y = ev.y
    const btn = this.hitTocButton(x, y)
    if (btn !== null) {
      this.tocPress = { id: btn, x0: x, y0: y, moved: false }
      return
    }
    if (this.rectHit(layout.panel, x, y)) {
      // 面板内非按钮(列表区等):拖动滚动跟踪(不穿背景)。
      this.tocDrag = { pointerId: ev.pointerId, startY: y, startScrollTop: this.tocScrollTop, moved: false }
      this.tocPress = null
      return
    }
    // 面板外(遮罩):关闭 + 吞掉随后的 pointerup/touchend(模态;背景不响应)。
    this.tocSwallowUp = true
    this.closeTocPanel()
  }

  private onTocPointerMove(ev: TocPointerEvent): void {
    const press = this.tocPress
    if (press) {
      const dx = ev.x - press.x0
      const dy = ev.y - press.y0
      if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) {
        press.moved = true
        this.tocPress = null
      }
    }
    const drag = this.tocDrag
    if (drag && ev.pointerId === drag.pointerId) {
      const dy = ev.y - drag.startY
      if (Math.abs(dy) > 2) drag.moved = true
      this.tocScrollTop = drag.startScrollTop - dy
      this.clampTocScroll()
      this.requestFrame()
    }
  }

  private onTocPointerUp(ev: TocPointerEvent): void {
    const drag = this.tocDrag
    if (drag) {
      this.tocDrag = null
      this.requestFrame()
      if (drag.moved) return // 真实拖动只滚动不激活。
    }
    const press = this.tocPress
    this.tocPress = null
    if (!press || press.moved) return
    // 同按钮释放才激活(与壳层按钮同口径)。
    if (this.hitTocButtonAt(press.id, ev.x, ev.y) !== press.id) return
    this.activateTocButton(press.id)
  }

  private onTocWheel(ev: RenderInputEvent): void {
    if (ev.type !== 'wheel') return
    const layout = this.layoutToc
    if (!layout) return
    // 仅面板内滚轮滚动列表区;遮罩上滚轮不滚动背景(模态屏蔽)。
    if (!this.rectHit(layout.panel, ev.x, ev.y)) return
    this.tocScrollTop += ev.deltaY
    this.clampTocScroll()
    this.requestFrame()
  }

  /** 滚动偏移钳制(布局同源;列表未超出时为 0)。 */
  private clampTocScroll(): void {
    const layout = this.layoutToc
    if (!layout) return
    const max = Math.max(0, layout.contentH - layout.list.height)
    this.tocScrollTop = Math.min(Math.max(0, this.tocScrollTop), max)
  }

  /** 坐标命中可激活控件(按钮 + 可导航行;卷行/禁用行不命中)。 */
  private hitTocButton(x: number, y: number): string | null {
    const layout = this.layoutToc
    if (!layout) return null
    if (this.rectHit(layout.close, x, y)) return 'toc-close'
    if (this.rectHit(layout.reverse, x, y)) return 'toc-reverse'
    if (this.rectHit(layout.current, x, y)) return 'toc-current'
    if (this.rectHit(layout.jumpButton, x, y)) return 'toc-jump'
    if (layout.more && this.rectHit(layout.more, x, y)) return 'toc-more'
    for (const row of layout.rows) {
      if (!row.navigable) continue
      if (this.rectHit(row.rect, x, y)) return `toc-row-${row.chapterIndex}`
    }
    return null
  }

  /** 释放点复核:同 id 控件仍在该坐标才激活(按钮移动/消失即废)。 */
  private hitTocButtonAt(id: string, x: number, y: number): string | null {
    const hit = this.hitTocButton(x, y)
    return hit === id ? hit : null
  }

  /** 激活目录控件(按钮/行;重入保护在 activateTocRow 内)。 */
  private activateTocButton(id: string): void {
    switch (id) {
      case 'toc-close':
        this.closeTocPanel()
        return
      case 'toc-reverse':
        this.toggleTocReverse()
        return
      case 'toc-current':
        this.activateTocCurrent()
        return
      case 'toc-jump':
        this.activateTocJump()
        return
      case 'toc-more':
        this.tocLoadedPages += 1
        this.requestFrame()
        return
      default:
        if (id.startsWith('toc-row-')) {
          const idx = Number(id.slice('toc-row-'.length))
          if (Number.isFinite(idx)) this.activateTocRow(idx)
        }
        return
    }
  }

  /** 倒序切换(卡 3.4.2):写 localStorage;页/加载页复位;提示清空;显示序重算。 */
  private toggleTocReverse(): void {
    this.tocReversed = !this.tocReversed
    tocWriteReversed(this.tocReversedKey, this.tocReversed)
    this.tocPage = 1
    this.tocLoadedPages = 1
    this.tocNotice = null
    this.tocScrollTop = 0
    this.recomputeToc()
    this.syncTocFocus()
    this.requestFrame()
  }

  /**
   * 章节号跳转(卡 3.4.3):parseChapterJump(过滤后可导航总数) → 自然序号经倒序映射到
   * 显示序行位置 → 页定位(loadedPages=1,目标行在窗口内并滚入可视);不自动开章、不清 query。
   * 失败显示 message(目录还没有加载完成/请输入章节号/请输入整数章节号/章节号需在 1–N 之间)。
   */
  private activateTocJump(): void {
    const result = parseChapterJump(this.tocJumpValue, this.tocTotal)
    if (!result.ok) {
      this.tocNotice = result.message
      this.requestFrame()
      return
    }
    const rowPos = tocRowPosForNumber(this.tocRows, result.index + 1, this.tocTotal, this.tocReversed)
    if (rowPos === null) {
      // 防御:parse 通过但显示序定位失败(数据竞态) → 按未就绪提示。
      this.tocNotice = TOC_EMPTY_BOOK
      this.requestFrame()
      return
    }
    this.tocPage = tocPageForIndex(rowPos)
    this.tocLoadedPages = 1
    this.tocNotice = null
    const rowInWindow = rowPos - (this.tocPage - 1) * TOC_PAGE_SIZE
    this.tocScrollTop = Math.max(0, rowInWindow * TOC_ROW_H - TOC_ROW_H)
    this.requestFrame()
  }

  /**
   * 当前章定位(卡 3.4.4):无当前章/可导航为 0/不在过滤结果 → 对应提示;
   * 否则页定位到它所在页并滚入可视;不关闭面板。
   */
  private activateTocCurrent(): void {
    const cur = this.tocCurrentIndex()
    if (cur === null) {
      this.tocNotice = TOC_CURRENT_NONE
      this.requestFrame()
      return
    }
    if (this.tocTotal === 0) {
      this.tocNotice = TOC_EMPTY_BOOK
      this.requestFrame()
      return
    }
    const rowPos = tocRowPosForChapter(this.tocRows, cur)
    const row = rowPos !== null ? this.tocRows[rowPos] : null
    if (rowPos === null || row === null || !tocIsNavigable(row)) {
      this.tocNotice = TOC_CURRENT_FILTERED
      this.requestFrame()
      return
    }
    this.tocPage = tocPageForIndex(rowPos)
    this.tocLoadedPages = 1
    this.tocNotice = null
    const rowInWindow = rowPos - (this.tocPage - 1) * TOC_PAGE_SIZE
    this.tocScrollTop = Math.max(0, rowInWindow * TOC_ROW_H - TOC_ROW_H)
    this.requestFrame()
  }

  /**
   * 点击章节行(卡 3.4.5):卷行/不可加载 index 不响应;在飞重入忽略;
   * await openChapter 成功 → 关面板+焦点回画布;失败 → 面板保留 + notice「打开章节失败」。
   * 代际守卫:关面板/卸载后迟到结算作废。
   */
  private activateTocRow(chapterIndex: number): void {
    if (this.tocLoadingChapter !== null) return
    const row = this.tocRows.find((r) => r.chapterIndex === chapterIndex)
    if (row === undefined || !tocIsNavigable(row)) return
    // index 必须可加载(场景 order 白名单;无 order 配置时放行,由 openChapter 自判)。
    const order = this.options.order
    if (Array.isArray(order) && order.length > 0 && !order.includes(chapterIndex)) return
    const token = this.tocOpenToken
    this.tocLoadingChapter = chapterIndex
    this.requestFrame()
    void (async () => {
      try {
        const ok = await this.reader.openChapter(chapterIndex)
        if (this.tocOpenToken !== token) return // 面板已关/重开:迟到结算作废。
        this.tocLoadingChapter = null
        if (!ok) {
          this.tocNotice = TOC_OPEN_FAILED
          this.requestFrame()
          return
        }
        this.closeTocPanel()
      } catch {
        if (this.tocOpenToken !== token) return
        this.tocLoadingChapter = null
        this.tocNotice = TOC_OPEN_FAILED
        this.requestFrame()
      }
    })()
  }

  /** 目录面板绘制(模态最上层;遮罩+面板+标题/计数+按钮+输入+提示+列表+加载更多)。 */
  private drawTocPanel(env: SceneEnv): void {
    if (!this.tocPanelOpen || !this.tocAvailable()) {
      this.layoutToc = null
      return
    }
    // resize 复位列表滚动(卡 3.3:尺寸变化旧偏移无意义)。
    if (this.tocLayoutW !== env.width || this.tocLayoutH !== env.height) {
      this.tocScrollTop = 0
      this.tocLayoutW = env.width
      this.tocLayoutH = env.height
    }
    const win = tocWindowRows(this.tocRows, this.tocPage, this.tocLoadedPages)
    const layout = computeTocLayout(this.envWidth(), this.envHeight(), {
      windowRows: win.rows,
      hasMore: win.hasMore,
      notice: this.tocNotice,
      selectedIndex: this.tocCurrentIndex(),
      scrollTop: this.tocScrollTop,
    })
    if (!layout) {
      this.layoutToc = null
      return
    }
    this.tocScrollTop = layout.scrollTop
    this.layoutToc = layout
    const tokens = this.tokens
    const d = env.draw
    // 遮罩:背景压暗(模态;与词典面板同口径)。
    d.rect(0, 0, env.width, env.height, rgba(tokens.ink, 120))
    // 面板:外描边 + 纸色底。
    d.roundRect(layout.panel.x, layout.panel.y, layout.panel.width, layout.panel.height, 12, rgba(tokens.line))
    d.roundRect(layout.panel.x + 1, layout.panel.y + 1, layout.panel.width - 2, layout.panel.height - 2, 11, rgba(tokens.paper2))
    const text = this.text
    if (text) {
      // 标题 + 计数(左;关闭按钮单独绘制)。
      const titleY = layout.panel.y + TOC_PAD_Y + (TOC_HEADER_H - FONT_TITLE) / 2
      text.drawText(env, TOC_PANEL_TITLE, layout.panel.x + TOC_PAD_X, titleY, FONT_TITLE, css(tokens.ink), {
        align: 'left',
        maxWidth: 64,
      })
      // #t204c1-b2b B2:计数改用 FONT_TOC_COUNT(14)+ink2;纵向偏移由字号差派生(与标题光学居中)。
      text.drawText(env, tocCountText(this.tocTotal), layout.panel.x + TOC_PAD_X + 72, titleY + (FONT_TITLE - FONT_TOC_COUNT) / 2, FONT_TOC_COUNT, css(tokens.ink2), {
        align: 'left',
        maxWidth: Math.max(0, layout.heading.width - 72),
      })
    }
    this.drawTocButton(env, 'toc-close', layout.close, TOC_CLOSE_LABEL, false, false)
    this.drawTocButton(env, 'toc-reverse', layout.reverse, this.tocReversed ? TOC_REVERSED_LABEL : TOC_REVERSE_LABEL, false, false)
    this.drawTocButton(env, 'toc-current', layout.current, TOC_CURRENT_LABEL, false, false)
    // 输入框:GPU 底(描边+纸面);原生 input 叠层几何同源。
    d.roundRect(layout.queryInput.x, layout.queryInput.y, layout.queryInput.width, layout.queryInput.height, 8, rgba(tokens.line))
    d.roundRect(layout.queryInput.x + 1, layout.queryInput.y + 1, layout.queryInput.width - 2, layout.queryInput.height - 2, 7, rgba(tokens.paper))
    d.roundRect(layout.jumpInput.x, layout.jumpInput.y, layout.jumpInput.width, layout.jumpInput.height, 8, rgba(tokens.line))
    d.roundRect(layout.jumpInput.x + 1, layout.jumpInput.y + 1, layout.jumpInput.width - 2, layout.jumpInput.height - 2, 7, rgba(tokens.paper))
    // 占位文案:无原生叠层时 GPU 自绘(有叠层时原生字段自带 placeholder,避免双影)。
    const hasNativeField = this.tocNativeLayer !== null
    if (text && !hasNativeField) {
      if (this.tocQuery.length === 0) {
        text.drawText(env, TOC_QUERY_LABEL, layout.queryInput.x + 10, layout.queryInput.y + (TOC_INPUT_H - FONT_ENTRY) / 2, FONT_ENTRY, css(tokens.ink3), {
          align: 'left',
          maxWidth: layout.queryInput.width - 20,
        })
      }
      if (this.tocJumpValue.length === 0) {
        text.drawText(env, TOC_JUMP_INPUT_LABEL, layout.jumpInput.x + 8, layout.jumpInput.y + (TOC_INPUT_H - FONT_ENTRY) / 2, FONT_ENTRY, css(tokens.ink3), {
          align: 'left',
          maxWidth: layout.jumpInput.width - 16,
        })
      }
    }
    this.drawTocButton(env, 'toc-jump', layout.jumpButton, TOC_JUMP_LABEL, true, false)
    // 提示行(notice;跳转失败/当前章不可用/打开失败)。
    if (layout.notice && this.tocNotice !== null && text) {
      text.drawText(env, this.tocNotice, layout.notice.x, layout.notice.y + (TOC_NOTICE_H - FONT_PROGRESS) / 2, FONT_PROGRESS, css(tokens.danger), {
        align: 'left',
        maxWidth: layout.notice.width,
      })
    }
    // 列表区:底 + 可见行(裁切由布局保证)。
    d.roundRect(layout.list.x, layout.list.y, layout.list.width, layout.list.height, 8, rgba(tokens.line))
    d.roundRect(layout.list.x + 1, layout.list.y + 1, layout.list.width - 2, layout.list.height - 2, 7, rgba(tokens.paper))
    if (text) {
      for (const row of layout.rows) {
        this.drawTocRow(env, row)
      }
      // 空态消息(窗口无行:过滤无结果/目录未加载完)。
      if (layout.message) {
        const msg = this.tocEmptyText()
        text.drawText(env, msg, layout.message.x + layout.message.width / 2, layout.message.y + (TOC_ROW_H - FONT_ENTRY) / 2, FONT_ENTRY, css(tokens.ink3), {
          align: 'center',
          maxWidth: layout.message.width - 16,
        })
      }
    }
    // 加载更多(有更多行时贴面板底)。
    if (layout.more) {
      this.drawTocButton(env, 'toc-more', layout.more, tocMoreText(win.loadedEnd, this.tocTotal), false, false)
    }
  }

  /** 空态文案:有查询词 = 过滤无结果;无查询词 = 目录未加载完(可导航为 0)。 */
  private tocEmptyText(): string {
    return this.tocQuery.trim().length > 0 ? TOC_EMPTY_FILTER : TOC_EMPTY_BOOK
  }

  /** 目录按钮绘制(主色/幽灵底 + 焦点环 accentSoft + 禁用 ink3;与词典按钮同口径)。 */
  private drawTocButton(env: SceneEnv, id: string, rect: SemanticRect, label: string, primary: boolean, disabled: boolean): void {
    const tokens = this.tokens
    const d = env.draw
    const focused = this.focusId === id && !disabled
    const fill = primary ? tokens.accent : tokens.paper
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(fill))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(primary ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(fill))
    }
    const text = this.text
    if (!text) return
    const color = disabled ? css(tokens.ink3) : css(primary ? tokens.paper : tokens.ink)
    text.drawText(env, label, rect.x + rect.width / 2, rect.y + (rect.height - FONT_ENTRY) / 2, FONT_ENTRY, color, {
      align: 'center',
      maxWidth: rect.width - 8,
    })
  }

  /** 目录行绘制(选中 accent 底 paper 字;焦点环;卷行 ink3 不可点样式)。 */
  private drawTocRow(env: SceneEnv, row: TocRowLayout): void {
    const tokens = this.tokens
    const d = env.draw
    const text = this.text
    const id = `toc-row-${row.chapterIndex}`
    const focused = this.focusId === id && row.navigable && !row.isVolume
    const loading = this.tocLoadingChapter !== null
    if (focused) {
      d.roundRect(row.rect.x, row.rect.y, row.rect.width, row.rect.height, 6, rgba(tokens.accentSoft))
    }
    if (row.selected) {
      d.roundRect(row.rect.x + 2, row.rect.y + 2, row.rect.width - 4, row.rect.height - 4, 5, rgba(tokens.accent))
    }
    if (!text) return
    const color = row.selected
      ? css(tokens.paper)
      : row.navigable
        ? css(tokens.ink)
        : css(tokens.ink3)
    text.drawText(env, row.title, row.rect.x + 12, row.rect.y + (row.rect.height - FONT_ENTRY) / 2, FONT_ENTRY, color, {
      align: 'left',
      maxWidth: row.rect.width - 24,
    })
    void loading
  }

  /** 目录面板语义节点(可见才注册;输入框语义常驻但无宿主时 disabled)。 */
  private tocSemNodes(): SemanticNode[] {
    const layout = this.layoutToc
    if (!layout) return []
    const hasNative = this.tocBridge !== null && this.tocBridge.nativeHost !== undefined
    const loading = this.tocLoadingChapter !== null
    const nodes: SemanticNode[] = [
      { id: 'toc-dialog', role: 'dialog', name: TOC_PANEL_TITLE, bounds: layout.panel, states: { modal: true } },
      { id: 'toc-count', role: 'status', name: tocCountText(this.tocTotal), bounds: layout.heading, parent: 'toc-dialog' },
      {
        id: 'toc-close',
        role: 'button',
        name: TOC_CLOSE_LABEL,
        bounds: layout.close,
        states: { focused: this.focusId === 'toc-close' },
        parent: 'toc-dialog',
      },
      {
        id: 'toc-reverse',
        role: 'button',
        name: this.tocReversed ? TOC_REVERSED_LABEL : TOC_REVERSE_LABEL,
        bounds: layout.reverse,
        states: { focused: this.focusId === 'toc-reverse' },
        parent: 'toc-dialog',
      },
      {
        id: 'toc-current',
        role: 'button',
        name: TOC_CURRENT_LABEL,
        bounds: layout.current,
        states: { focused: this.focusId === 'toc-current' },
        parent: 'toc-dialog',
      },
      {
        id: TOC_QUERY_FOCUS,
        role: TOC_ROLE_TEXTBOX,
        name: TOC_QUERY_LABEL,
        bounds: layout.queryInput,
        states: { disabled: !hasNative, focused: this.focusId === TOC_QUERY_FOCUS },
        parent: 'toc-dialog',
      },
      {
        id: TOC_JUMP_FOCUS,
        role: TOC_ROLE_TEXTBOX,
        name: TOC_JUMP_INPUT_LABEL,
        bounds: layout.jumpInput,
        states: { disabled: !hasNative, focused: this.focusId === TOC_JUMP_FOCUS },
        parent: 'toc-dialog',
      },
      {
        id: 'toc-jump',
        role: 'button',
        name: TOC_JUMP_LABEL,
        bounds: layout.jumpButton,
        states: { focused: this.focusId === 'toc-jump' },
        parent: 'toc-dialog',
      },
    ]
    // 提示/空态文案(notice 优先;两者同屏时 notice 占语义,空态仍绘制)。
    const emptyMsg = layout.rows.length === 0 ? this.tocEmptyText() : null
    const statusText = this.tocNotice ?? emptyMsg
    if (statusText !== null) {
      nodes.push({
        id: 'toc-notice',
        role: 'status',
        name: statusText,
        bounds: this.tocNotice !== null && layout.notice !== null ? layout.notice : (layout.message ?? layout.list),
        parent: 'toc-dialog',
      })
    }
    for (const row of layout.rows) {
      const id = `toc-row-${row.chapterIndex}`
      if (!row.navigable) {
        // 卷行:role=text,不可点/不可聚焦(卡 3.3)。
        nodes.push({ id, role: TOC_ROLE_TEXT, name: row.title, bounds: row.rect, parent: 'toc-dialog' })
        continue
      }
      nodes.push({
        id,
        role: 'button',
        name: row.title,
        bounds: row.rect,
        states: {
          selected: row.selected,
          focused: this.focusId === id,
          disabled: loading,
        },
        parent: 'toc-dialog',
      })
    }
    if (layout.more) {
      const win = tocWindowRows(this.tocRows, this.tocPage, this.tocLoadedPages)
      nodes.push({
        id: 'toc-more',
        role: 'button',
        name: tocMoreText(win.loadedEnd, this.tocTotal),
        bounds: layout.more,
        states: { focused: this.focusId === 'toc-more', disabled: loading },
        parent: 'toc-dialog',
      })
    }
    return nodes
  }

  // ---------- #t202f 笔记面板(模态;仅 notesBridge 注入时可达) ----------

  /** 打开笔记面板(模态):关 more、复位滚动/焦点/press/drag;不主动重拉(ready 显示现有记录)。 */
  private openNotesPanel(): void {
    if (!this.notesBridge) return
    this.moreOpen = false
    this.layoutPanel = null
    // 防御:两面板互斥(openMore 已在面板打开时拦截);此处只清标志不动对方在飞状态。
    this.bookmarksPanelOpen = false
    this.notesPanelOpen = true
    this.notesScrollTop = 0
    // 卡片组 d:notice 只属本次打开(不残留上次打开期间的失败/成功提示)。
    this.notesNotice = null
    this.focusId = null
    this.notesPress = null
    this.notesDrag = null
    this.notesSwallowUp = false
    this.requestFrame()
  }

  /**
   * #t202g edit 编辑器清理(面板强制关闭/模式切换路径):销毁原生层 + 复位编辑器状态与模式;
   * 不动 notesSaving——迟到的 updateNote 结算由 settleNoteUpdate 的卸载守卫安全结算
   * (记录/notice 仍按契约写;编辑器已清理,无副作用)。create 模式无操作。
   */
  private cleanupEditEditorState(): void {
    if (this.noteEditorMode !== 'edit') return
    this.destroyEditorNativeLayer()
    this.noteEditorSnapshot = null
    this.noteEditorQuote = ''
    this.noteDraft = ''
    this.noteEditorError = false
    this.noteEditorSig = null
    this.noteEditorMode = 'create'
    this.noteEditId = null
    this.editorNeedFocus = false
    this.editorPress = null
    this.layoutEditor = null
    if (this.focusId === 'note-editor-cancel' || this.focusId === 'note-editor-save') this.focusId = null
  }

  /** 关闭笔记面板:复位滚动/press/drag/吞up,真实焦点交还画布(与书签面板同口径)。 */
  private closeNotesPanel(): void {
    if (!this.notesPanelOpen) return
    // #t202g 面板关闭(防御路径):edit 编辑器仍开着一并清理编辑器/原生层。
    this.cleanupEditEditorState()
    this.notesPanelOpen = false
    this.notesScrollTop = 0
    this.notesPress = null
    this.notesDrag = null
    this.notesSwallowUp = false
    this.focusId = null
    this.focusCanvas()
    this.requestFrame()
  }

  /** Tab 循环集:关闭 + 重试(错误态)+ 可见行跳转/删除(按行序;无有效 id 的行跳过删除);
   * #t202g 编辑按钮追加在全部既有项之后(按行序;旧 note-jump-i/note-delete-i 前缀逐项不变)。 */
  private notesFocusable(): string[] {
    const layout = this.layoutNotes
    if (!layout) return ['notes-close']
    const list: string[] = ['notes-close']
    const edits: string[] = []
    if (layout.retry) list.push('notes-retry')
    for (const row of layout.rows) {
      list.push(`note-jump-${row.index}`)
      const rec = this.notesRecords[row.index]
      if (rec !== undefined && typeof rec.id === 'string' && rec.id.length > 0) {
        list.push(`note-delete-${row.index}`)
      }
      if (row.edit !== null) edits.push(`note-edit-${row.index}`)
    }
    list.push(...edits)
    return list
  }

  private onNotesInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'pointerdown':
        this.onNotesPointerDown(ev)
        return
      case 'pointermove':
        this.onNotesPointerMove(ev)
        return
      case 'pointerup':
        this.onNotesPointerUp(ev)
        return
      case 'wheel':
        this.onNotesWheel(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        // 触摸激活/滚动走 pointer 事件;touch* 一律吞掉(避免双触发)。
        return
      case 'keydown':
        this.onNotesKeyDown(ev)
        return
      default:
        return
    }
  }

  private onNotesPointerDown(ev: BookmarksPointerEvent): void {
    const layout = this.layoutNotes
    if (!layout) {
      // 首帧未布局(极小窗口):按遮罩口径关闭。
      this.closeNotesPanel()
      return
    }
    const x = ev.x
    const y = ev.y
    if (this.rectHit(layout.close, x, y)) {
      this.notesPress = { id: 'notes-close', x0: x, y0: y, moved: false }
      this.notesDrag = null
      return
    }
    if (layout.retry && this.rectHit(layout.retry, x, y)) {
      this.notesPress = { id: 'notes-retry', x0: x, y0: y, moved: false }
      this.notesDrag = null
      return
    }
    for (const row of layout.rows) {
      if (this.rectHit(row.jump, x, y)) {
        this.notesPress = { id: `note-jump-${row.index}`, x0: x, y0: y, moved: false }
        this.notesDrag = null
        return
      }
      // #t202g 编辑按钮命中(仅 note 行且有效 id 才有 row.edit)。
      if (row.edit !== null && this.rectHit(row.edit, x, y)) {
        this.notesPress = { id: `note-edit-${row.index}`, x0: x, y0: y, moved: false }
        this.notesDrag = null
        return
      }
      if (this.rectHit(row.del, x, y)) {
        this.notesPress = { id: `note-delete-${row.index}`, x0: x, y0: y, moved: false }
        this.notesDrag = null
        return
      }
    }
    if (this.rectHit(layout.panel, x, y)) {
      // 面板内非按钮区(列表空白/消息区):启动拖动滚动跟踪。
      this.notesPress = null
      this.notesDrag = { pointerId: ev.pointerId, startY: y, startScrollTop: this.notesScrollTop, moved: false }
      return
    }
    // 面板外(遮罩):关闭面板;吞掉随后的 pointerup/touchend(不透传背景)。
    this.notesSwallowUp = true
    this.closeNotesPanel()
  }

  private onNotesPointerMove(ev: BookmarksPointerEvent): void {
    if (this.notesPress) {
      const dx = ev.x - this.notesPress.x0
      const dy = ev.y - this.notesPress.y0
      if (!this.notesPress.moved && dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) {
        // 拖出按钮:取消 press;起点在列表区则转为拖动滚动。
        const layout = this.layoutNotes
        this.notesPress.moved = true
        if (layout && this.rectHit(layout.list, this.notesPress.x0, this.notesPress.y0)) {
          this.notesDrag = {
            pointerId: ev.pointerId,
            startY: this.notesPress.y0,
            startScrollTop: this.notesScrollTop,
            moved: true,
          }
          // press 交棒给 drag:后续 move 才走拖动滚动分支(press 仍在会挡住)。
          this.notesPress = null
        }
      }
      return
    }
    if (this.notesDrag && ev.pointerId === this.notesDrag.pointerId) {
      const dy = ev.y - this.notesDrag.startY
      if (Math.abs(dy) > 2) this.notesDrag.moved = true
      this.notesScrollTop = this.notesDrag.startScrollTop - dy
      this.clampNotesScroll()
      this.requestFrame()
    }
  }

  private onNotesPointerUp(ev: BookmarksPointerEvent): void {
    if (this.notesDrag) {
      this.notesDrag = null
      this.requestFrame()
      return
    }
    const press = this.notesPress
    this.notesPress = null
    if (!press || press.moved) return
    // 同按钮释放才激活(与壳层按钮同口径)。
    if (this.hitAtNotes(press.id, ev.x, ev.y) !== press.id) return
    this.activateNotesId(press.id)
  }

  private onNotesWheel(ev: RenderInputEvent): void {
    if (ev.type !== 'wheel') return
    const layout = this.layoutNotes
    if (!layout) return
    // 仅面板内滚轮滚动列表;遮罩上滚轮不滚动背景(模态屏蔽)。
    if (!this.rectHit(layout.panel, ev.x, ev.y)) return
    this.notesScrollTop += ev.deltaY
    this.clampNotesScroll()
    this.requestFrame()
  }

  private onNotesKeyDown(ev: RenderInputEvent): void {
    if (ev.type !== 'keydown') return
    if (ev.key === 'Escape') {
      this.closeNotesPanel()
      return
    }
    if (ev.key === 'Tab') {
      const list = this.notesFocusable()
      if (list.length === 0) return
      const cur = this.focusId !== null && list.includes(this.focusId) ? list.indexOf(this.focusId) : -1
      const next = ev.shiftKey ? (cur <= 0 ? list.length - 1 : cur - 1) : (cur + 1) % list.length
      this.focusId = list[next]
      this.requestFrame()
      return
    }
    if (ev.key === 'Enter' || ev.key === ' ') {
      if (this.focusId !== null) this.activateNotesId(this.focusId)
    }
  }

  /** 滚动偏移钳制(布局同源;列表未超出时为 0)。 */
  private clampNotesScroll(): void {
    const layout = this.layoutNotes
    if (!layout) return
    const max = Math.max(0, layout.contentH - layout.list.height)
    this.notesScrollTop = Math.min(Math.max(0, this.notesScrollTop), max)
  }

  /** 面板按钮命中复核(同按钮释放才激活)。 */
  private hitAtNotes(id: string, x: number, y: number): string | null {
    const layout = this.layoutNotes
    if (!layout) return null
    if (id === 'notes-close' && this.rectHit(layout.close, x, y)) return id
    if (id === 'notes-retry' && layout.retry && this.rectHit(layout.retry, x, y)) return id
    for (const row of layout.rows) {
      if (id === `note-jump-${row.index}` && this.rectHit(row.jump, x, y)) return id
      if (row.edit !== null && id === `note-edit-${row.index}` && this.rectHit(row.edit, x, y)) return id
      if (id === `note-delete-${row.index}` && this.rectHit(row.del, x, y)) return id
    }
    return null
  }

  private activateNotesId(id: string): void {
    if (id === 'notes-close') {
      this.closeNotesPanel()
      return
    }
    if (id === 'notes-retry') {
      // A.5:重试在飞/busy 时禁用(语义 disabled 之外的激活路径守卫)。
      if (this.notesBusy || this.notesJumping) return
      this.loadNotes()
      return
    }
    if (id.startsWith('note-jump-')) {
      this.activateNoteJump(Number(id.slice('note-jump-'.length)))
      return
    }
    if (id.startsWith('note-delete-')) {
      this.activateNoteDelete(Number(id.slice('note-delete-'.length)))
      return
    }
    // #t202g 编辑按钮:打开编辑编辑器(复用选区编辑器,mode='edit';不调任何 RPC)。
    if (id.startsWith('note-edit-')) {
      this.openNoteEditEditor(Number(id.slice('note-edit-'.length)))
    }
  }

  /**
   * 行跳转:首段 range → 同章 scrollToAnchor(同步即成功)/跨章 await openChapter(目标锚点)。
   * 成功关面板 + focusCanvas;失败/openChapter false/抛错 → 面板保留并提示(不得静默关闭)。
   */
  private activateNoteJump(index: number): void {
    if (this.notesBusy || this.notesJumping) return
    const rec = this.notesRecords[index]
    if (!rec) return
    const range = noteRangesOf(rec)[0]
    if (!range) return // 无有效 range:不应出现(合法口径已过滤),防御性 no-op。
    const target = {
      chapterIndex: noteChapterOf(rec),
      paragraphIndex: range.paragraphIndex,
      charOffset: range.start,
    }
    this.notesJumping = true
    this.requestFrame()
    const fail = (): void => {
      // 结算只认卸载守卫(与书签面板同口径)。
      if (this.notesUnmounted) return
      this.notesJumping = false
      // 跳转失败/openChapter false/抛错:面板保留并提示(不得静默关闭)。
      this.notesNotice = '跳转失败'
      this.requestFrame()
    }
    void (async () => {
      try {
        const rs = this.reader.statePublic()
        const currentChapter = rs.anchor
          ? rs.anchor.chapterIndex
          : (this.reader.currentAnchor()?.chapterIndex ?? -1)
        if (target.chapterIndex === currentChapter) {
          this.reader.scrollToAnchor(target) // 同章:同步滚动,视为成功。
        } else {
          const ok = await this.reader.openChapter(target.chapterIndex, target)
          if (!ok) {
            fail()
            return
          }
        }
        if (this.notesUnmounted) return
        this.notesJumping = false
        this.closeNotesPanel()
      } catch {
        fail()
      }
    })()
  }

  /** 行删除:deleteNote({id});无有效 id 防御性 no-op;成功删行/计数递减,失败保留行并提示。 */
  private activateNoteDelete(index: number): void {
    const rec = this.notesRecords[index]
    if (!rec) return
    if (typeof rec.id !== 'string' || rec.id.length === 0) return
    this.deleteNoteRecord(rec, index, '已删除', '删除失败')
  }

  /** deleteNote RPC:在飞拒绝重入;同步抛错按失败结算;响应显式 deleted=false 也按失败。 */
  private deleteNoteRecord(rec: NotesRecord, index: number, successNotice: string, failureNotice: string): void {
    const bridge = this.notesBridge
    if (!bridge || this.notesBusy || this.notesJumping) return
    this.notesBusy = true
    let result: Promise<unknown>
    try {
      result = Promise.resolve(bridge.call('deleteNote', { id: rec.id }))
    } catch {
      this.settleNoteDelete(false, rec, index, failureNotice)
      return
    }
    result.then(
      (res) => {
        // 响应显式 deleted=false 才按失败;deleted:0/缺失按成功(service 幂等口径)。
        const failed =
          typeof res === 'object' && res !== null && 'deleted' in res && (res as Record<string, unknown>).deleted === false
        this.settleNoteDelete(!failed, rec, index, successNotice)
      },
      () => this.settleNoteDelete(false, rec, index, failureNotice),
    )
    this.requestFrame()
  }

  /**
   * deleteNote 结算:只认卸载守卫,不走列表代际;成功移除记录+annotations 并递增变更序号
   * (作废发起于此前的迟到列表响应);失败保留行并提示;busy 必复位。
   */
  private settleNoteDelete(ok: boolean, rec: NotesRecord, index: number, notice: string): void {
    if (this.notesUnmounted) return
    this.notesBusy = false
    if (!ok) {
      // 删除失败:保留行并提示;busy 必复位。
      this.notesNotice = notice
      this.requestFrame()
      return
    }
    const id = typeof rec.id === 'string' ? rec.id : null
    this.notesRecords = this.notesRecords.filter((r) => (id !== null ? r.id !== id : r !== rec))
    this.notesMutationSeq++
    // 删除成功:焦点若在该行按钮 → 移下一可见行主按钮(或无记录时关闭按钮),不落已删行。
    if (
      this.focusId === `note-jump-${index}` ||
      this.focusId === `note-delete-${index}`
    ) {
      this.focusId =
        this.notesRecords.length > 0 ? `note-jump-${Math.min(index, this.notesRecords.length - 1)}` : 'notes-close'
    }
    this.notesNotice = notice
    this.reader.setAnnotations(this.mapRecordsToAnnotations(this.notesRecords))
    this.requestFrame()
  }

  /** 笔记面板语义节点(绘制/命中同源;仅可见行与消息块;name 必填)。 */
  private notesSemNodes(): SemanticNode[] {
    const layout = this.layoutNotes
    if (!layout) return []
    const busy = this.notesBusy || this.notesJumping
    const nodes: SemanticNode[] = [
      { id: 'notes-dialog', role: 'dialog', name: '笔记', bounds: layout.panel, states: { modal: true } },
      { id: 'notes-heading', role: 'heading', name: '笔记', parent: 'notes-dialog' },
      {
        id: 'notes-count',
        role: 'status',
        name: `${this.notesRecords.length} 条`,
        parent: 'notes-dialog',
      },
      {
        id: 'notes-close',
        role: 'button',
        name: '关闭',
        bounds: layout.close,
        states: { focused: this.focusId === 'notes-close' },
        parent: 'notes-dialog',
      },
    ]
    if (layout.notice && this.notesNotice) {
      nodes.push({
        id: 'notes-notice',
        role: 'status',
        name: this.notesNotice,
        bounds: layout.notice,
        parent: 'notes-dialog',
      })
    }
    if (layout.error) {
      nodes.push({
        id: 'notes-error',
        role: 'alert',
        name: this.notesError ?? '笔记加载失败',
        bounds: layout.error,
        states: { error: true },
        parent: 'notes-dialog',
      })
    }
    if (layout.retry) {
      nodes.push({
        id: 'notes-retry',
        role: 'button',
        name: '重试',
        bounds: layout.retry,
        states: { focused: this.focusId === 'notes-retry', disabled: busy },
        parent: 'notes-dialog',
      })
    }
    if (layout.message) {
      const loading = this.notesStatus === 'loading'
      nodes.push({
        id: loading ? 'notes-loading' : 'notes-empty',
        role: 'status',
        name: loading ? '正在加载笔记…' : '还没有笔记',
        bounds: layout.message,
        states: loading ? { busy: true } : {},
        parent: 'notes-dialog',
      })
    }
    for (const row of layout.rows) {
      const rec = this.notesRecords[row.index]
      if (!rec) continue
      const hasId = typeof rec.id === 'string' && rec.id.length > 0
      nodes.push({
        id: `note-jump-${row.index}`,
        role: 'button',
        name: notesPanelRowLabel(rec),
        bounds: row.jump,
        states: { focused: this.focusId === `note-jump-${row.index}`, disabled: busy },
        parent: 'notes-dialog',
      })
      // #t202g 编辑按钮(仅 note 行且有效 id;布局层已判定 row.edit)。
      if (row.edit !== null) {
        nodes.push({
          id: `note-edit-${row.index}`,
          role: 'button',
          name: '编辑笔记',
          bounds: row.edit,
          states: { focused: this.focusId === `note-edit-${row.index}`, disabled: busy },
          parent: 'notes-dialog',
        })
      }
      nodes.push({
        id: `note-delete-${row.index}`,
        role: 'button',
        name: '删除笔记',
        bounds: row.del,
        states: {
          focused: this.focusId === `note-delete-${row.index}`,
          disabled: busy || !hasId,
        },
        parent: 'notes-dialog',
      })
    }
    return nodes
  }

  /** 笔记面板绘制:遮罩 + 居中面板 + 头部/notice/错误/消息/可见行(几何同源)。 */
  private drawNotesPanel(env: SceneEnv): void {
    if (!this.notesPanelOpen || !this.notesBridge) {
      this.layoutNotes = null
      return
    }
    const layout = computeNotesPanelLayout(this.envWidth(), this.envHeight(), this.notesRecords, {
      status: this.notesStatus === 'idle' ? 'loading' : this.notesStatus,
      notice: this.notesNotice,
      scrollTop: this.notesScrollTop,
    })
    if (!layout) {
      this.layoutNotes = null
      return
    }
    // 钳制后的滚动偏移回写(绘制/命中/语义/布局同源)。
    this.notesScrollTop = layout.scrollTop
    this.layoutNotes = layout
    // #t202g edit 编辑器打开:编辑器模态盖面板(自绘遮罩),面板只保留布局
    // (焦点回退/命中复核用),跳过遮罩/面板体绘制——绘制顺序面板在编辑器之后,
    // 不跳会把编辑器盖住。
    if (this.noteEditorMode === 'edit' && this.noteEditorSnapshot !== null) return
    const tokens = this.tokens
    const d = env.draw
    const text = this.text
    const busy = this.notesBusy || this.notesJumping
    // 遮罩:背景压暗(模态;与书签面板/笔记编辑器同口径)。
    d.rect(0, 0, env.width, env.height, rgba(tokens.ink, 120))
    // 面板:外描边 + 纸色底(与 more 面板/书签面板同手法)。
    d.roundRect(layout.panel.x, layout.panel.y, layout.panel.width, layout.panel.height, 12, rgba(tokens.line))
    d.roundRect(
      layout.panel.x + 1,
      layout.panel.y + 1,
      layout.panel.width - 2,
      layout.panel.height - 2,
      11,
      rgba(tokens.paper2),
    )
    // 头部:标题 + 计数。
    if (text) {
      const titleX = layout.panel.x + NP_PAD_X
      const titleY = layout.panel.y + NP_PAD_Y + (NP_HEADER_H - FONT_TITLE) / 2
      text.drawText(env, '笔记', titleX, titleY, FONT_TITLE, css(tokens.ink), { align: 'left' })
      const titleW = text.measure('笔记', FONT_TITLE)
      text.drawText(
        env,
        `${this.notesRecords.length} 条`,
        titleX + titleW + 12,
        layout.panel.y + NP_PAD_Y + (NP_HEADER_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.ink3),
        { align: 'left' },
      )
    }
    this.drawNotesButton(env, 'notes-close', layout.close, '关闭', false, busy, false)
    // notice 行(操作提示)。
    if (layout.notice && this.notesNotice && text) {
      text.drawText(
        env,
        this.notesNotice,
        layout.notice.x,
        layout.notice.y + (NP_NOTICE_H - FONT_PROGRESS) / 2,
        FONT_PROGRESS,
        css(tokens.accent),
        { align: 'left', maxWidth: layout.notice.width },
      )
    }
    // 错误块:文案 + 重试按钮。
    if (layout.error && text) {
      text.drawText(
        env,
        this.notesError ?? '笔记加载失败',
        layout.error.x,
        layout.error.y + (NP_MSG_H - FONT_ENTRY) / 2,
        FONT_ENTRY,
        css(tokens.danger),
        { align: 'left', maxWidth: layout.error.width },
      )
    }
    if (layout.retry) this.drawNotesButton(env, 'notes-retry', layout.retry, '重试', true, busy, false)
    // 空/加载消息。
    if (layout.message && text) {
      const loading = this.notesStatus !== 'ready'
      text.drawText(
        env,
        loading ? '正在加载笔记…' : '还没有笔记',
        layout.message.x,
        layout.message.y + (NP_MSG_H - FONT_ENTRY) / 2,
        FONT_ENTRY,
        css(tokens.ink3),
        { align: 'center', maxWidth: layout.message.width },
      )
    }
    // 行(仅可见):跳转按钮(选文/内容摘要)+ 编辑按钮(#t202g)+ 删除按钮。
    for (const row of layout.rows) {
      const rec = this.notesRecords[row.index]
      if (!rec) continue
      const hasId = typeof rec.id === 'string' && rec.id.length > 0
      this.drawNotesButton(env, `note-jump-${row.index}`, row.jump, notesPanelRowLabel(rec), false, busy, false)
      if (row.edit !== null) this.drawNotesButton(env, `note-edit-${row.index}`, row.edit, '编辑', false, busy, false)
      this.drawNotesButton(env, `note-delete-${row.index}`, row.del, '删除', false, busy || !hasId, true)
    }
  }

  /** 笔记面板按钮绘制:主色/幽灵底 + 焦点环(accentSoft)+ 禁用 ink3(与书签面板按钮同口径)。 */
  private drawNotesButton(
    env: SceneEnv,
    id: string,
    rect: SemanticRect,
    label: string,
    primary: boolean,
    busy: boolean,
    danger: boolean,
  ): void {
    const tokens = this.tokens
    const d = env.draw
    const disabled = busy
    const focused = this.focusId === id && !disabled
    const fill = primary ? tokens.accent : tokens.paper
    if (focused) {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      d.roundRect(rect.x + 2, rect.y + 2, rect.width - 4, rect.height - 4, 6, rgba(fill))
    } else {
      d.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(primary ? tokens.accent : tokens.line))
      d.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(fill))
    }
    const text = this.text
    if (!text) return
    const color = disabled
      ? css(tokens.ink3)
      : danger
        ? css(tokens.danger)
        : css(primary ? tokens.paper : tokens.ink)
    text.drawText(env, label, rect.x + rect.width / 2, rect.y + (rect.height - FONT_ENTRY) / 2, FONT_ENTRY, color, {
      align: 'center',
      maxWidth: rect.width - 8,
    })
  }

  private currentTitle(): string {
    const rs = this.reader.statePublic()
    const chapterIndex = rs.anchor ? rs.anchor.chapterIndex : rs.start >= 0 ? rs.start : null
    const chapterTitle =
      chapterIndex === null ? '' : (rs.chapterGeometry.find((g) => g.index === chapterIndex)?.title ?? '')
    return readerBarTitle(this.bookName, chapterTitle, chapterIndex ?? 0)
  }

  private moreEntries(): ReaderMoreEntry[] {
    const entries = morePanelEntries(this.effectiveMoreState())
    // #t202e 书签切换在飞时 bookmark 条目禁用(防重入);返回副本,不改 core 输出。
    if (!this.bookmarksBridge || !this.bookmarksBusy) return entries
    return entries.map((e) => (e.action === 'bookmark' ? { ...e, disabled: true } : e))
  }

  /** 宿主给的 moreState 覆盖推导值;chapterIndex 未给时跟 reader 当前章。 */
  private effectiveMoreState(): ReaderMoreState {
    const rs = this.reader.statePublic()
    const readerChapter = rs.anchor ? rs.anchor.chapterIndex : rs.start >= 0 ? rs.start : 0
    const base: ReaderMoreState = {
      readerKind: 'text',
      canSwitchSource: false,
      chapterIndex: readerChapter,
      chapterCount: this.options.order.length,
      bookmarked: false,
      speechStatus: 'idle',
      speechBlocked: true,
    }
    const merged: ReaderMoreState = { ...base, ...this.moreStateUser }
    if (this.moreStateUser.chapterIndex === undefined) merged.chapterIndex = readerChapter
    // #t202e 书签桥注入时 bookmarked 用实时 current(无桥时宿主 moreState 语义不变)。
    if (this.bookmarksBridge) merged.bookmarked = this.currentBookmark() !== null
    // #t203d1 朗读桥注入时 speechStatus/speechBlocked 用控制器实时值(覆盖 moreStateUser;
    // 无桥时旧逻辑逐字不变)。
    if (this.speech) {
      const sv = this.speech.view()
      merged.speechStatus = sv.status
      merged.speechBlocked = sv.blocked
    }
    return merged
  }

  private buttonName(id: ShellButtonId): string {
    switch (id) {
      case 'shell-back':
        return '返回'
      case 'shell-search':
        return '搜索'
      case 'shell-more':
        return '更多'
      case 'shell-toc':
        return '目录'
      case 'shell-settings':
        return '设置'
      case 'shell-night':
        return '夜间'
      case 'shell-fullscreen':
        return '全屏'
    }
  }

  private syncSemantics(mode: 'bars' | 'rail'): void {
    // #t203a 搜索面板节点清理:面板关闭即整体移除 search-*(各分支 batch 不必重复;
    // 否则搜索面板关闭后旧节点会残留到其它分支 batch 恰好清理为止)。
    if (!this.searchPanelOpen) this.registry.removePrefix('search-')
    // #t203c 词典面板节点清理:面板关闭即整体移除 dict-*(同口径;另最终分支 batch
    // 亦带 removePrefix('dict-') 兜底 dictPanelOpen 但不可用的防御路径)。
    if (!this.dictPanelOpen) this.registry.removePrefix('dict-')
    // #t203d1 朗读条节点清理:条隐藏即整体移除 speech-*(各分支 batch 不必重复;
    // speech-* 节点只在默认/!visible 分支重建,条隐藏=无 speech-* 节点)。
    if (!this.speechBarVisible()) this.registry.removePrefix('speech-')
    // #t204c1 目录面板节点清理:面板关闭即整体移除 toc-*(各分支 batch 不必重复)。
    if (!this.tocPanelOpen) this.registry.removePrefix('toc-')
    const visible = this.chromeVisibleNow()
    const entries = this.moreEntries()
    const title = visible ? this.currentTitle() : ''
    const percentLabel = `全书 ${formatBookPercent(this.bookPercentRaw)}`
    const focus = this.focusId ?? ''
    // #t203d1 朗读实时视图(参与签名;无桥 = null)。
    const speechView = this.speech ? this.speech.view() : null
    // 签名含环境宽高与本帧全部布局几何:同模式 resize 后布局变了,
    // 语义节点必须随最新 rect 重建(否则语义 rect 永久停留旧布局,与绘制/命中脱节)。
    const rectSig = (r: SemanticRect | null | undefined): number[] | null =>
      r ? [r.x, r.y, r.width, r.height] : null
    const mapSig = (m: Map<string, SemanticRect>): Array<[string, number[] | null]> =>
      Array.from(m.entries())
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([id, r]) => [id, rectSig(r)])

    // 设置面板打开:语义注册表只保留 settings-* 节点(旧壳层 shell-* 全部移除)。
    if (this.settingsPanel && this.settingsPanel.isOpen) {
      const settingsSig = JSON.stringify([
        'settings-panel',
        this.settingsPanel.view(),
        this.settingsPanel.focusIdRaw(),
        mapSig(this.settingsPanel.rects),
        this.envWidth(),
        this.envHeight(),
      ])
      if (settingsSig === this.semSig) return
      this.semSig = settingsSig
      const nodes = this.settingsPanel.nodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        // 面板节点同样全量重建:状态行/错误条等节点随状态出现或消失,
        // 只 upsert 不删除会让上一状态的 settings-* 节点永久残留。
        this.registry.removePrefix('settings-')
        // #t202b 设置面板打开:动作条语义节点不得残留(只留 settings-*)。
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        // #t202e 书签面板/行节点同样全量重建:bookmarks-*/bookmark-* 不残留。
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        // #t202f 笔记面板节点同样全量重建:notes-*/note-* 不残留。
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    // #t202e 书签面板打开:语义注册表只保留 bookmarks-*/bookmark-* 节点
    // (模态;壳层/设置/动作条/编辑器节点不残留)。
    if (this.bookmarksPanelOpen) {
      const layout = this.layoutBookmarks
      const bookmarksSig = JSON.stringify([
        'bookmarks-panel',
        this.bookmarksStatus,
        this.bookmarksError,
        this.bookmarksNotice,
        this.bookmarksBusy,
        this.bookmarksJumping,
        this.focusId,
        this.bookmarksScrollTop,
        this.envWidth(),
        this.envHeight(),
        layout
          ? [
              rectSig(layout.panel),
              rectSig(layout.close),
              rectSig(layout.list),
              rectSig(layout.notice),
              rectSig(layout.error),
              rectSig(layout.retry),
              rectSig(layout.message),
              layout.rows.map((r) => [r.index, rectSig(r.jump), rectSig(r.del)]),
            ]
          : null,
        // 行内容参与签名:记录集变化(增删/跳转后重算)→ 语义节点重建。
        this.bookmarkRecords.map((r) => [
          r.id,
          r.chapterIndex,
          r.chapterTitle,
          r.page,
          r.type,
          r.anchor ? [r.anchor.chapterIndex, r.anchor.paragraphIndex, r.anchor.charOffset] : null,
        ]),
      ])
      if (bookmarksSig === this.semSig) return
      this.semSig = bookmarksSig
      const nodes = this.bookmarksSemNodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        // #t202f 笔记面板节点同样全量重建:notes-*/note-* 不残留。
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    // #t203a 搜索面板打开:语义注册表只保留 search-* 节点
    // (模态;壳层/设置/动作条/书签/笔记/编辑器节点不残留)。
    if (this.searchPanelOpen && this.searchAvailable()) {
      const layout = this.layoutSearch
      const searchSig = JSON.stringify([
        'search-panel',
        this.searchBusy,
        this.searchStarted,
        this.searchDone,
        this.searchStopped,
        this.searchHint,
        this.searchUsedKey,
        // query 本身不进语义节点;只有 query.trim()===usedKey(继续可激活条件之一)影响语义。
        this.searchQuery.trim() === this.searchUsedKey,
        this.searchScanned,
        this.searchNextIndex,
        this.searchCanContinue(),
        this.focusId,
        this.searchScrollTop,
        this.envWidth(),
        this.envHeight(),
        layout
          ? [
              rectSig(layout.panel),
              rectSig(layout.close),
              rectSig(layout.input),
              rectSig(layout.search),
              rectSig(layout.stop),
              rectSig(layout.continue),
              rectSig(layout.hint),
              rectSig(layout.progress),
              rectSig(layout.list),
              layout.rows.map((r) => [r.index, rectSig(r.rect)]),
              layout.errorRows.map((r) => [r.index, rectSig(r.rect)]),
              rectSig(layout.empty),
            ]
          : null,
        // 行内容参与签名:结果/失败集变化 → 语义节点重建。
        this.searchResults.map((r) => [r.chapterIndex, r.chapterTitle, r.count, r.snippet]),
        this.searchErrors.map((e) => [e.chapterIndex, e.chapterTitle, e.message]),
      ])
      if (searchSig === this.semSig) return
      this.semSig = searchSig
      const nodes = this.searchSemNodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        this.registry.removePrefix('search-')
        this.registry.removePrefix('dict-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    // #t203c 词典面板打开:语义注册表只保留 dict-* 节点
    // (模态;壳层/设置/动作条/书签/笔记/搜索/编辑器节点不残留)。
    if (this.dictPanelOpen && this.dictAvailable()) {
      const layout = this.layoutDict
      const dictSig = JSON.stringify([
        'dict-panel',
        this.dictLoadingRules,
        this.dictRulesError,
        enabledDictRules(this.dictRules).length,
        this.dictBusy,
        this.dictQuery,
        this.dictActiveId,
        this.dictHint,
        this.dictNotice,
        this.dictScrollTop,
        this.focusId,
        this.dictCopying,
        this.envWidth(),
        this.envHeight(),
        layout
          ? [
              rectSig(layout.panel),
              rectSig(layout.heading),
              rectSig(layout.close),
              rectSig(layout.input),
              rectSig(layout.lookup),
              rectSig(layout.status),
              layout.statusText,
              rectSig(layout.tablist),
              layout.tabs.map((t) => [t.index, rectSig(t.rect)]),
              rectSig(layout.list),
              layout.lines.length,
              layout.contentH,
              rectSig(layout.error),
              rectSig(layout.retry),
              rectSig(layout.emptyTitle),
              rectSig(layout.emptyDesc),
              rectSig(layout.copy),
              rectSig(layout.open),
            ]
          : null,
        // 结果内容参与签名:结果/激活项/失败态变化 → 语义节点重建。
        this.dictResults.map((r) => [r.id, r.name, r.ok, r.text ?? null, r.url ?? null, r.error ?? null]),
      ])
      if (dictSig === this.semSig) return
      this.semSig = dictSig
      const nodes = this.dictSemNodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        this.registry.removePrefix('search-')
        this.registry.removePrefix('dict-')
        // #t204c1 目录节点兜底清理(防御路径:tocPanelOpen 但不可用时不残留)。
        this.registry.removePrefix('toc-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    // #t204c1 目录面板打开:语义注册表只保留 toc-* 节点
    // (模态;壳层/设置/动作条/书签/笔记/搜索/词典/编辑器节点不残留)。
    if (this.tocPanelOpen && this.tocAvailable()) {
      const layout = this.layoutToc
      const tocSig = JSON.stringify([
        'toc-panel',
        this.tocQuery,
        this.tocJumpValue,
        this.tocNotice,
        this.tocPage,
        this.tocLoadedPages,
        this.tocReversed,
        this.tocTotal,
        this.tocChapters.length,
        this.tocRows.length,
        this.tocCurrentIndex(),
        this.tocLoadingChapter,
        this.focusId,
        this.tocScrollTop,
        this.envWidth(),
        this.envHeight(),
        layout
          ? [
              rectSig(layout.panel),
              rectSig(layout.heading),
              rectSig(layout.close),
              rectSig(layout.reverse),
              rectSig(layout.current),
              rectSig(layout.queryInput),
              rectSig(layout.jumpInput),
              rectSig(layout.jumpButton),
              rectSig(layout.notice),
              rectSig(layout.list),
              rectSig(layout.more),
              rectSig(layout.message),
              layout.rows.map((r) => [r.rowPos, r.chapterIndex, r.navigable, r.selected, rectSig(r.rect)]),
            ]
          : null,
      ])
      if (tocSig === this.semSig) return
      this.semSig = tocSig
      const nodes = this.tocSemNodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        this.registry.removePrefix('search-')
        this.registry.removePrefix('dict-')
        this.registry.removePrefix('toc-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    // #t202f 笔记面板打开:语义注册表只保留 notes-*/note-* 节点
    // (模态;壳层/设置/动作条/书签/编辑器节点不残留)。
    // #t202g edit 编辑器打开时本分支让位给编辑器分支(编辑器分支会清掉面板节点)。
    if (this.notesPanelOpen && this.noteEditorSnapshot === null) {
      const layout = this.layoutNotes
      const notesSig = JSON.stringify([
        'notes-panel',
        this.notesStatus,
        this.notesError,
        this.notesNotice,
        this.notesBusy,
        this.notesJumping,
        this.focusId,
        this.notesScrollTop,
        this.envWidth(),
        this.envHeight(),
        layout
          ? [
              rectSig(layout.panel),
              rectSig(layout.close),
              rectSig(layout.list),
              rectSig(layout.notice),
              rectSig(layout.error),
              rectSig(layout.retry),
              rectSig(layout.message),
              layout.rows.map((r) => [r.index, rectSig(r.jump), rectSig(r.del), rectSig(r.edit)]),
            ]
          : null,
        // 行内容参与签名:记录集变化(增删/跳转后重算)→ 语义节点重建。
        this.notesRecords.map((r) => [
          r.id,
          r.type,
          r.chapterIndex,
          r.page,
          r.quote,
          r.content,
          r.anchor ? [r.anchor.chapterIndex, r.anchor.paragraphIndex, r.anchor.start, r.anchor.end] : null,
          r.anchor?.ranges?.map((rg) => [rg.paragraphIndex, rg.start, rg.end]) ?? null,
        ]),
      ])
      if (notesSig === this.semSig) return
      this.semSig = notesSig
      const nodes = this.notesSemNodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    // #t202d 笔记编辑器打开:语义注册表只保留 note-editor-* 节点(模态;壳层/设置/动作条节点不残留)。
    if (this.noteEditorSnapshot !== null) {
      const editorSig = JSON.stringify([
        'note-editor',
        this.noteEditorQuote,
        this.noteEditorError,
        this.notesSaving,
        this.notesSavingKind,
        this.focusId,
        rectSig(this.layoutEditor?.dialog ?? null),
        rectSig(this.layoutEditor?.title ?? null),
        rectSig(this.layoutEditor?.quote ?? null),
        rectSig(this.layoutEditor?.textarea ?? null),
        rectSig(this.layoutEditor?.status ?? null),
        rectSig(this.layoutEditor?.cancel ?? null),
        rectSig(this.layoutEditor?.save ?? null),
        this.envWidth(),
        this.envHeight(),
      ])
      if (editorSig === this.semSig) return
      this.semSig = editorSig
      const nodes = this.editorSemNodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        // #t202e 书签面板/行节点同样全量重建:bookmarks-*/bookmark-* 不残留。
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        // #t202f 笔记面板节点同样全量重建:notes-*/note-* 不残留。
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    const sig = JSON.stringify([
      mode,
      visible,
      this.moreOpen,
      title,
      percentLabel,
      this.nightActive,
      focus,
      entries.map((e) => [e.action, e.label, e.disabled, e.active ?? false]),
      this.envWidth(),
      this.envHeight(),
      mapSig(this.layoutButtons),
      mapSig(this.layoutEntries),
      rectSig(this.layoutPanel),
      rectSig(this.layoutTitle),
      rectSig(this.layoutProgress),
      // #t202b 动作条签名:可见性/几何/notice/在飞变化都触发重建。
      rectSig(this.layoutSelectionBar),
      mapSig(this.layoutSelectionButtons),
      rectSig(this.layoutSelectionNotice),
      this.selectionNotice,
      this.selectionCopying,
      // #t202d: 按钮 disabled/busy/focused 状态(划线/笔记在飞、跨章禁用、Tab 焦点)变化也须触发语义重建。
      JSON.stringify(
        (this.selectionBarView()?.buttons ?? []).map((b) => [b.id, b.name, b.focused, b.disabled, b.busy]),
      ),
      // #t203d1 朗读条签名:可见性/几何/notice/按钮状态/实时视图变化都触发重建。
      rectSig(this.layoutSpeechBar),
      mapSig(this.layoutSpeechButtons),
      rectSig(this.layoutSpeechLabel),
      rectSig(this.layoutSpeechNotice),
      rectSig(this.layoutSpeechHint?.rect ?? null),
      speechView
        ? JSON.stringify([
            speechView.status,
            speechView.segmentIndex,
            speechView.segmentTotal,
            speechView.notice,
            speechView.blocked,
            speechView.blockedMessage,
          ])
        : null,
    ])
    if (sig === this.semSig) return
    this.semSig = sig

    const nodes: SemanticNode[] = []
    // #t202b 动作条节点:独立于 chrome 可见性(chrome 隐藏时动作条语义仍存在)。
    const selNodes: SemanticNode[] = []
    if (this.layoutSelectionBar) {
      for (const b of this.selectionBarView()?.buttons ?? []) {
        selNodes.push({
          id: b.id,
          role: 'button',
          name: b.name,
          bounds: b.bounds,
          states: {
            focused: b.focused,
            ...(b.disabled ? { disabled: true } : {}),
            ...(b.busy ? { busy: true } : {}),
          },
        })
      }
      if (this.selectionNotice && this.layoutSelectionNotice) {
        selNodes.push({
          id: 'selection-copy-status',
          role: 'status',
          name: this.selectionNotice,
          bounds: this.layoutSelectionNotice,
        })
      }
    }
    // #t203d1 朗读条节点:独立于 chrome 可见性(chrome 隐藏而条 active 时语义仍存在)。
    const speechNodes: SemanticNode[] = []
    if (this.layoutSpeechBar && speechView) {
      if (speechView.status !== 'idle' && this.layoutSpeechLabel) {
        speechNodes.push({
          id: 'speech-label',
          role: 'status',
          name: `朗读 · 第 ${speechView.segmentIndex + 1}/${speechView.segmentTotal} 段`,
          bounds: this.layoutSpeechLabel,
        })
      }
      for (const b of this.speechBarButtons()) {
        const bounds = this.layoutSpeechButtons.get(b.id)
        if (!bounds) continue
        speechNodes.push({
          id: b.id,
          role: 'button',
          name: b.name,
          bounds,
          states: {
            focused: this.focusId === b.id && !b.disabled,
            ...(b.disabled ? { disabled: true } : {}),
          },
        })
      }
      if (speechView.notice !== null && this.layoutSpeechNotice) {
        speechNodes.push({
          id: 'speech-notice',
          role: 'alert',
          name: speechView.notice,
          bounds: this.layoutSpeechNotice,
        })
      }
    }
    if (!visible) {
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
        // #t202b chrome 隐藏时动作条节点仍按自身可见性重建。
        this.registry.removePrefix('selection-')
        this.registry.removePrefix('note-editor-')
        // #t202e 书签面板/行节点同样全量重建:bookmarks-*/bookmark-* 不残留。
        this.registry.removePrefix('bookmarks-')
        this.registry.removePrefix('bookmark-')
        // #t202f 笔记面板节点同样全量重建:notes-*/note-* 不残留。
        this.registry.removePrefix('notes-')
        this.registry.removePrefix('note-')
        // #t203c 词典节点兜底清理(防御路径:dictPanelOpen 但不可用时不残留)。
        this.registry.removePrefix('dict-')
        // #t204c1 目录节点兜底清理(防御路径:tocPanelOpen 但不可用时不残留)。
        this.registry.removePrefix('toc-')
        // #t203d1 朗读条节点仍按自身可见性重建(chrome 隐藏不残留)。
        this.registry.removePrefix('speech-')
        for (const node of [...speechNodes, ...selNodes]) this.registry.upsert(node)
      })
      return
    }

    const titleRect = this.layoutTitle
    nodes.push({
      id: 'shell-title',
      role: 'heading',
      name: title || '阅读器',
      bounds: mode === 'bars' && titleRect ? titleRect : undefined,
    })
    const order: ShellButtonId[] =
      mode === 'bars'
        ? ['shell-back', 'shell-search', 'shell-more', 'shell-toc', 'shell-settings']
        : ['shell-back', 'shell-toc', 'shell-search', 'shell-settings', 'shell-night', 'shell-fullscreen', 'shell-more']
    for (const id of order) {
      const rect = this.layoutButtons.get(id)
      nodes.push({
        id,
        role: 'button',
        name: this.buttonName(id),
        bounds: rect,
        states: {
          focused: this.focusId === id,
          ...(id === 'shell-more' ? { expanded: this.moreOpen } : {}),
          ...(id === 'shell-night' && this.nightActive ? { selected: true } : {}),
        },
      })
    }
    const progressRect = this.layoutProgress
    nodes.push({
      id: 'shell-progress',
      role: 'status',
      name: percentLabel,
      bounds: mode === 'bars' && progressRect ? progressRect : undefined,
    })
    if (this.moreOpen && this.layoutPanel) {
      nodes.push({
        id: 'shell-more-panel',
        role: 'dialog',
        name: '更多',
        bounds: this.layoutPanel,
        states: { modal: true, expanded: true },
      })
      entries.forEach((entry) => {
        nodes.push({
          id: `shell-more-${entry.action}`,
          role: 'button',
          name: entry.label,
          bounds: this.layoutEntries.get(`shell-more-${entry.action}`),
          states: {
            disabled: entry.disabled,
            selected: entry.active === true,
            focused: this.focusId === `shell-more-${entry.action}`,
          },
        })
      })
      // #t203d1 more 面板朗读提示行(仅 blocked 且面板打开;role=status,name=完整 blockedMessage)。
      if (this.layoutSpeechHint) {
        nodes.push({
          id: 'shell-more-speech-hint',
          role: 'status',
          name: this.layoutSpeechHint.text,
          bounds: this.layoutSpeechHint.rect,
        })
      }
    }

    this.registry.batch(() => {
      this.registry.removePrefix('shell-')
      // 面板已关:上一轮打开时的 settings-* 节点不得残留。
      this.registry.removePrefix('settings-')
      // #t202b 动作条节点全量重建(选区消失即移除,不残留 focused/busy)。
      this.registry.removePrefix('selection-')
      this.registry.removePrefix('note-editor-')
      // #t202e 书签面板已关:bookmarks-*/bookmark-* 节点不得残留。
      this.registry.removePrefix('bookmarks-')
      this.registry.removePrefix('bookmark-')
      // #t202f 笔记面板已关:notes-*/note-* 节点不得残留。
      this.registry.removePrefix('notes-')
      this.registry.removePrefix('note-')
      // #t203c 词典节点兜底清理(防御路径:dictPanelOpen 但不可用时不残留)。
      this.registry.removePrefix('dict-')
      // #t204c1 目录节点兜底清理(防御路径:tocPanelOpen 但不可用时不残留)。
      this.registry.removePrefix('toc-')
      // #t203d1 朗读条节点全量重建(条隐藏即移除,不残留 focused/disabled)。
      this.registry.removePrefix('speech-')
      for (const node of [...speechNodes, ...selNodes, ...nodes]) this.registry.upsert(node)
    })
  }
}
