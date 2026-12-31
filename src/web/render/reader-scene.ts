// #200a ReaderScene:全站唯一 WebGL2 文字阅读场景核心(规格 #194 整书阅读)。
// 多章连续滚动流:每章只排版段落窗(scroll-batch 120/80/12),章与章之间只用标题+留白衔接;
// 可见文字只有 WebGL2 纹理 quad(Canvas2D 仅离屏测量/光栅化),宿主内无可见 DOM 文字、无回退。
// 锚点 = 视口顶部的正文位置 ParagraphAnchor;任何会改变上方内容高度的操作
// (扩窗 / 前插一章 / 裁掉上方若干章 / 改字号行距 / 改宿主宽)都先记录锚点几何,
// 重排后用 compensateScrollTop 精确回位,保证同一锚点仍停在视口顶部。
// 本文件不触 DOM(夹具层 reader-smoke.ts 负责),纯函数可直接在 Node 单测。

import { createScrollSession, pickLoadBranches } from '../../core/reader/scroll-session'
import type { LoadIntent, ParagraphAnchor, ScrollChapter, ScrollSession } from '../../core/reader/scroll-session'
import { buildScrollParagraphs } from '../../core/reader/scroll-text'
import { AutoScrollController } from '../../core/reader/auto-scroll'
import type { AutoScrollPauseReason, AutoScrollStatus } from '../../core/reader/auto-scroll'
import {
  PARAGRAPH_MARGIN,
  PARAGRAPH_STEP,
  ensureParagraphVisible,
  expandParagraphWindow,
  initialParagraphWindow,
  nearParagraphEdge,
} from '../../core/reader/scroll-batch'
import { hitTestText, layoutText, selectionRects } from '../../core/reader/text-layout'
import type { TextLayoutResult, TextLineLayout, TextParagraphLayout } from '../../core/reader/text-layout'
import type { ReaderAlign, ReaderFontMode } from '../../core/reader/settings'
import { DEFAULT_TAP_ZONES, sanitizeTapZones, tapZoneIndex } from '../../core/reader/reader-config'
import { smallScrollStep } from '../../core/reader/scroll-progress'
import { LONG_PRESS_MS, LONG_PRESS_TOLERANCE } from '../../core/reader/swipe-gesture'
import { SCROLL, clampVelocity, dragVelocity, stepInertia } from './ui-scroll'
import type { ScrollState } from './ui-scroll'
import { GlyphAtlas, TextQuadWriter, glyphScaleForDpr } from './text-atlas'
import type { AtlasBuildResult } from './text-atlas'
import { FontManager, SERIF_FONT_STACK, SYSTEM_FONT_STACK } from './text-fonts'
import { DomTextRenderer } from './dom-text'
import type { DomTextClip } from './dom-text'
import type { RenderInputEvent, RenderScene, RGBA, SceneEnv } from './types'
import type { TextureEntry } from './texture-cache'

// ---------- 纯函数(单测可直接调用) ----------

/** 章间留白:随视口高缩放,恒 >0 且 ≤25% 视口高(卡验收式)。 */
export function interChapterGapPx(viewportHeight: number): number {
  if (!(viewportHeight > 0)) return 24
  return Math.min(160, Math.max(24, 0.15 * viewportHeight), 0.25 * viewportHeight)
}

/** 保位补偿:内容重排后把滚动位置平移 (yAfter − yBefore),再钳制。前插为正、顶裁为负、尾插为 0。 */
export function compensateScrollTop(scrollTop: number, yBefore: number, yAfter: number, maxTop: number): number {
  return clampOffsetLocal(scrollTop + (yAfter - yBefore), maxTop)
}

function clampOffsetLocal(offset: number, max: number): number {
  if (!(max > 0)) return 0
  return Math.min(Math.max(0, offset), max)
}

/** #202a 选区文本点全等判定(章/段/offset)。 */
function sameTextPoint(a: ReaderTextPoint, b: ReaderTextPoint): boolean {
  return a.chapterIndex === b.chapterIndex && a.paragraphIndex === b.paragraphIndex && a.offset === b.offset
}

/**
 * #t202h 触屏长按选区判定(纯函数,单测直调):touch/pen 按下保持 ≥500ms 且
 * 累计位移 <10px → 'longpress';鼠标/提前抬起/位移超容差/非法输入 → 'none'。
 * 阈值对齐 swipe-gesture.ts 的 LONG_PRESS_MS=500 / LONG_PRESS_TOLERANCE=10。
 */
export function resolveLongPressSelection(
  pointerType: string | null | undefined,
  durationMs: number,
  distancePx: number,
): 'longpress' | 'none' {
  if (pointerType !== 'touch' && pointerType !== 'pen') return 'none'
  if (!Number.isFinite(durationMs) || durationMs < LONG_PRESS_MS) return 'none'
  if (!Number.isFinite(distancePx) || distancePx >= LONG_PRESS_TOLERANCE) return 'none'
  return 'longpress'
}

/** #t202h 严格字形簇命中判定(纯函数)输入结构:hitTestText 的 TextHitResult 同形。 */
export interface ClusterHitProbe {
  lineIndex: number
  clusterIndex: number
  offset: number
  fallback: boolean
}

/**
 * #t202h 严格字形簇命中判定(纯函数):hitTestText 结果 offset ≥ 0(非标题行)、
 * clusterIndex ≥ 0(非行首/行尾兜底)、fallback=false 才算命中;null/任一违约 → false(空白不选)。
 */
export function isClusterHit(hit: ClusterHitProbe | null): hit is ClusterHitProbe {
  return hit !== null && hit.offset >= 0 && hit.clusterIndex >= 0 && !hit.fallback
}

/** #t202h 手柄角点锚(纯函数)输入:selectionView().rects 的矩形(同域视口坐标)。 */
export interface SelectionRectProbe {
  x: number
  y: number
  w: number
  h: number
}

/**
 * #t202h 手柄角点锚(纯函数):start = 首个选区矩形左上角(首字符起始边界),
 * end = 末个选区矩形右上角(末字符结束边界)。输入须非空(rects 为空时走 selectionHandlesFromRects 的 null 分支)。
 */
export function selectionHandleCorners(
  first: SelectionRectProbe,
  last: SelectionRectProbe,
): { start: { x: number; y: number }; end: { x: number; y: number } } {
  return { start: { x: first.x, y: first.y }, end: { x: last.x + last.w, y: last.y } }
}

/**
 * #t202h 手柄命中盒(纯函数):以角点锚为中心、边长 44 逻辑 px 的方形命中区
 * (卡口径 ≥44×44,视觉手柄可小于命中区)。
 */
export function selectionHandleHitBox(cx: number, cy: number): SelectionRectProbe {
  const half = HANDLE_HIT_PX / 2
  return { x: cx - half, y: cy - half, w: HANDLE_HIT_PX, h: HANDLE_HIT_PX }
}

/**
 * #t202h 手柄几何(纯函数):非空选区矩形 → start/end 两个命中盒;空数组/null(无选区或选区全不可见)→ null。
 */
export function selectionHandlesFromRects(
  rects: readonly SelectionRectProbe[] | null,
): { start: SelectionRectProbe; end: SelectionRectProbe } | null {
  if (!rects || rects.length === 0) return null
  const corners = selectionHandleCorners(rects[0], rects[rects.length - 1])
  return {
    start: selectionHandleHitBox(corners.start.x, corners.start.y),
    end: selectionHandleHitBox(corners.end.x, corners.end.y),
  }
}

/**
 * #t202h-fix 零宽/不可见格式字符集:软连字符、双向/方向控制字符、词连接符、BOM 等。
 * 这些字符不产生可见字形,纯由它们组成的 cluster 不得被长按选中。
 */
const INVISIBLE_FORMAT_RE = /[\u00AD\u200B-\u200F\u2060-\u2064\u206A-\u206F\uFEFF]/

/**
 * #t202h-fix 不可见字形簇可见性判定(纯函数):cluster 至少含一个可见字形才可命中。
 * 纯空白(\s:空格/全角空格/制表/换行等)与零宽格式字符(U+00AD、U+200B–U+200F、
 * U+2060–U+2064、U+206A–U+206F、U+FEFF)组成的 cluster → false(不可命中;
 * review-202h-online FAIL I:长按空格会选中 " ")。含可见字符的 cluster(CJK/拉丁/
 * 数字/标点/emoji,含 ZWJ 组合 emoji——ZWJ 本身不可见但簇内有可见基字符)→ true。
 * 逐字符判定(for...of,含代理对),不用 trim——避免对混合簇误判。
 */
export function isVisibleCluster(text: string): boolean {
  if (typeof text !== 'string' || text.length === 0) return false
  for (const ch of text) {
    if (/\s/.test(ch)) continue
    if (INVISIBLE_FORMAT_RE.test(ch)) continue
    return true
  }
  return false
}

/**
 * #t202h-fix 手柄命中归属(纯函数):pointer 落点在两手柄 44×44 命中盒重叠区时,
 * 按 pointer 到各手柄视觉圆心(命中矩形中心)的距离最近者归属——旧实现固定先判
 * start,窄选区(单簇 CJK fontSize 17/20/22、窄拉丁 i)下 end 手柄中心被 start 盒
 * 吞掉(review-202h-online FAIL I/J/K17/K20)。距离差 <0.5px(含精确浮点相等)时
 * 确定性优先 end,保证窄选区右侧中心与 start 中心均可拖动。盒外 → null。
 */
export function resolveHandleHit(
  handles: { start: SelectionRectProbe; end: SelectionRectProbe } | null,
  x: number,
  y: number,
): 'start' | 'end' | null {
  if (!handles) return null
  const inside = (b: SelectionRectProbe): boolean =>
    x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
  const inStart = inside(handles.start)
  const inEnd = inside(handles.end)
  if (inStart && !inEnd) return 'start'
  if (!inStart && !inEnd) return null
  // 重叠区:距视觉圆心(命中矩形中心)最近者胜;差 <0.5px 确定性优先 end。
  const distToCenter = (b: SelectionRectProbe): number =>
    Math.hypot(x - (b.x + b.w / 2), y - (b.y + b.h / 2))
  const ds = distToCenter(handles.start)
  const de = distToCenter(handles.end)
  if (Math.abs(ds - de) < 0.5) return 'end'
  return ds < de ? 'start' : 'end'
}

/**
 * #201b5 版心宽(纯函数):视口宽减去左右页边距,钳到 120..760。
 * 默认边距(24/24)下与旧固定 48 总边距完全一致(零回归);单测直接调用。
 */
export function contentWidthFor(laidW: number, padding: { left: number; right: number }): number {
  return Math.max(120, Math.min(laidW - padding.left - padding.right, 760))
}

/** #201b5 边距取值:左右各钳到 8..48 整数;非有限值回退 fallback。 */
export function normalizeScenePadding(
  value: { left?: number; right?: number } | null | undefined,
  fallback: { left: number; right: number },
): { left: number; right: number } {
  const clamp = (raw: unknown, fb: number): number =>
    typeof raw === 'number' && Number.isFinite(raw) ? Math.min(48, Math.max(8, Math.round(raw))) : fb
  return { left: clamp(value?.left, fallback.left), right: clamp(value?.right, fallback.right) }
}

/** #201b5 亮度取值:钳到 20..100 整数;非有限值回退 fallback。 */
export function normalizeReaderBrightness(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(100, Math.max(20, Math.round(value)))
    : fallback
}

/** 锚点映射用的轻量几何(视口坐标无关,全部是内容坐标;由 ReaderScene 从排版结果重建)。 */
export interface AnchorLineGeom {
  top: number
  bottom: number
  /** 该行第一个非空白 cluster 的段内偏移(行首偏移)。 */
  firstOffset: number
}
export interface AnchorParagraphGeom {
  paragraphIndex: number
  /** 段首偏移(恒 0:段内第一个 cluster)。 */
  firstOffset: number
  /** 段尾偏移(text.length)。 */
  lastOffset: number
  lines: AnchorLineGeom[]
}
export interface AnchorChapterGeom {
  index: number
  blockTop: number
  /** 标题行底部(无标题时 = blockTop)。 */
  titleBottom: number
  /** 章内容底部 = blockTop + 排版高。 */
  contentBottom: number
  paragraphs: AnchorParagraphGeom[]
}

function firstParagraphAnchor(ch: AnchorChapterGeom): ParagraphAnchor | null {
  const pg = ch.paragraphs[0]
  if (!pg) return null
  return { chapterIndex: ch.index, paragraphIndex: pg.paragraphIndex, charOffset: pg.firstOffset }
}

/**
 * 内容坐标 y → 锚点。规则(单调):
 * - y 在某章 blockTop 之前(首章前或章间留白)→ 该章首段段首;
 * - y 在标题区 → 该章首段段首(下一段正文);
 * - y 落在某行盒内 → 该行行首偏移(行盒坐标是章内局部坐标,比较前减 blockTop);
 * - y 落在段间空隙 → 下一段段首;
 * - y 超出全部内容 → 末章末段段尾。
 */
export function mapViewportYToAnchor(chapters: AnchorChapterGeom[], y: number): ParagraphAnchor | null {
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i]
    if (y < ch.blockTop) {
      const fa = firstParagraphAnchor(ch)
      if (fa) return fa
      continue
    }
    if (y >= ch.contentBottom) continue
    if (y < ch.titleBottom) {
      const fa = firstParagraphAnchor(ch)
      if (fa) return fa
      continue
    }
    const local = y - ch.blockTop
    for (const pg of ch.paragraphs) {
      for (const ln of pg.lines) {
        if (local >= ln.top && local < ln.bottom) {
          return { chapterIndex: ch.index, paragraphIndex: pg.paragraphIndex, charOffset: ln.firstOffset }
        }
      }
    }
    // 在块内但不在任何行盒上(段间空隙):取下一段段首
    for (const pg of ch.paragraphs) {
      const firstTop = pg.lines.length ? pg.lines[0].top : ch.titleBottom - ch.blockTop
      if (local < firstTop) {
        return { chapterIndex: ch.index, paragraphIndex: pg.paragraphIndex, charOffset: pg.firstOffset }
      }
    }
    const lastPg = ch.paragraphs[ch.paragraphs.length - 1]
    if (lastPg) {
      return { chapterIndex: ch.index, paragraphIndex: lastPg.paragraphIndex, charOffset: lastPg.lastOffset }
    }
  }
  const last = chapters[chapters.length - 1]
  if (!last) return null
  const lastPg = last.paragraphs[last.paragraphs.length - 1]
  if (!lastPg) return null
  return { chapterIndex: last.index, paragraphIndex: lastPg.paragraphIndex, charOffset: lastPg.lastOffset }
}

/** 锚点 → 内容坐标 y(所在行的行顶)。锚点章/段不在几何里返回 null。 */
export function anchorYOf(chapters: AnchorChapterGeom[], anchor: ParagraphAnchor): number | null {
  const ch = chapters.find((c) => c.index === anchor.chapterIndex)
  if (!ch) return null
  const pg = ch.paragraphs.find((p) => p.paragraphIndex === anchor.paragraphIndex)
  if (!pg || !pg.lines.length) return null
  let line = pg.lines[0]
  for (const ln of pg.lines) {
    if (ln.firstOffset <= anchor.charOffset) line = ln
    else break
  }
  return ch.blockTop + line.top
}

/**
 * #t203b 搜索命中区间纯函数:逐段定位 query 的全部命中(大小写敏感、非重叠、end 不含)。
 * query 为空/纯空白 → []。非重叠 = 下一搜索从 index + q.length 起(如 'aa' 在 'aaa' 中
 * 只命中 1 处)。paragraphIndex 为 paragraphs 数组的绝对段号,[start,end) 为段内字符偏移。
 * 供 jumpToSearchHit 与单测直接复用。
 */
export function findSearchHitRanges(
  paragraphs: readonly { text: string }[],
  query: string,
): Array<{ paragraphIndex: number; start: number; end: number }> {
  const out: Array<{ paragraphIndex: number; start: number; end: number }> = []
  if (typeof query !== 'string' || query.trim() === '') return out
  const q = query
  for (let i = 0; i < paragraphs.length; i++) {
    const text = paragraphs[i]?.text ?? ''
    let index = text.indexOf(q)
    while (index !== -1) {
      out.push({ paragraphIndex: i, start: index, end: index + q.length })
      index = text.indexOf(q, index + q.length)
    }
  }
  return out
}

// ---------- 场景 ----------

export interface ReaderSettings {
  /** 正文字号(px)。 */
  fontSize: number
  /** 布局行高(px)。 */
  lineHeight: number
  /** 段间距(px)。 */
  paragraphSpacing: number
  /** #201b4 字距(px,0..4 步 0.5,默认 0;透传 layoutText.letterSpacing)。 */
  letterSpacing: number
  /** #201b4 首行缩进(true=缩进;核心 settings 的 0/2 在壳层边界换算)。 */
  indent: boolean
  /** #201b4 正文对齐(默认 justify,与核心 ReaderSettings 口径一致)。 */
  align: ReaderAlign
  /** #201b4 标题位置(0 靠左/1 居中/2 隐藏/3 靠右)。 */
  titleMode: number
  /** #201b4 标题字号增量(0..8,默认 4;标题字号 = 正文字号 + 该值)。 */
  titleSize: number
  /** #201b4 标点压缩(默认 true)。 */
  compressPunctuation: boolean
  /** #201b4 避头尾(默认 true)。 */
  kinsoku: boolean
  /** 是否显示拼音(带加高行)。 */
  showPinyin: boolean
  /** 单字 → 拼音映射;null 表示未提供。 */
  pinyinMap: Record<string, string> | null
  /** 拼音字号相对正文的比例(行带高 = 比例×字号×1.3)。 */
  pinyinFontSizeRatio: number
  /** #201b3a 字型模式(sans=黑体/serif=宋体);宿主 onApply 透传核心设置的 fontMode。 */
  fontMode?: ReaderFontMode
  /**
   * #201b5 页面边距:左右各 8..48 px(默认 24/24),与版心限宽 760 共同决定正文宽。
   * 与核心 ReaderSettings.padding 的 left/right 分量同口径(上下分量与本场景无关)。
   */
  padding?: { left: number; right: number }
  /** #201b5 阅读亮度(20..100,默认 100);<100 时在阅读区叠半透明黑遮罩压暗正文。 */
  readerBrightness?: number
}

export interface ReaderSceneOptions {
  /** 壳宿主根元素(渲染器 canvas 的直接父元素);提供时正文可用 DOM 文字层。 */
  canvasHost?: HTMLElement | null
  /** 阅读顺序(章序号数组)。 */
  order: number[]
  /** 起始章。 */
  startChapter: number
  /** 起始章内容(打开时同步可用;后续章走 loadChapter 异步)。 */
  initialChapter?: ScrollChapter | null
  /** 按章序号取内容;返回 null 表示没有该章(加载失败)。 */
  loadChapter: (index: number) => Promise<ScrollChapter | null>
  maxChapters?: number
  maxChars?: number
  screensBeforeRequest?: number
  /** 打开时的锚点;给了就把它滚到视口顶部。 */
  anchor?: ParagraphAnchor | null
  /** 拼音映射(字 → 拼音);给了且 settings.showPinyin 时渲染拼音带。 */
  pinyinMap?: Record<string, string> | null
  settings?: Partial<ReaderSettings>
  theme?: { paper: RGBA; text: RGBA }
  /** #200b2 九宫格点按动作码(0..13 或 -1);缺省 DEFAULT_TAP_ZONES,构造时 sanitizeTapZones 净化。 */
  tapZones?: number[]
  /** #200b2 点按动作分发:tap 命中九宫格后回调动作码(未配置动作的格为 -1,同样回调)。 */
  onTapAction?: (code: number) => void
  /** #200b3 阅读进度回调:锚点变化后按三元组去重回调,供宿主防抖保存进度/刷新进度条/书签与朗读定位。 */
  onReadingProgress?: (progress: ReaderReadingProgress) => void
}

/** #200b3 阅读进度回调载荷:视口锚点所在章/段/字符位 + 章标题 + 章内绝对偏移与章正文长度。 */
export interface ReaderReadingProgress {
  anchor: ParagraphAnchor
  chapterTitle: string
  chapterOffset: number | null
  chapterLength: number | null
}

/** statePublic() 的返回形状;reader-smoke 在此基础上补 webgl2/status 两个渲染器字段。 */
export interface ReaderSceneStateView {
  renderer: string
  ready: boolean
  chapterIndexes: number[]
  start: number
  end: number
  anchor: ParagraphAnchor | null
  anchorViewportY: number | null
  scrollTop: number
  viewportHeight: number
  contentHeight: number
  maxScrollTop: number
  paragraphWindow: { start: number; end: number } | null
  chapterGeometry: Array<{ index: number; title: string; titleTop: number; contentBottom: number }>
  pinyinVisible: boolean
  autoScroll: ReaderAutoScrollStateView
  /**
   * #201b4 排版参数视图(副本,不含内部对象引用):当前生效的排版设置 +
   * 首章布局事实。titleVisible/firstChapterLines 取 orderCache 中第一个存在
   * layout 的章(通常起始章):titleVisible = 该 layout 有 paragraphIndex===-1
   * 的标题行;无 layout 时 false/0。
   */
  layout: {
    letterSpacing: number
    indent: boolean
    align: ReaderAlign
    titleMode: number
    titleSize: number
    compressPunctuation: boolean
    kinsoku: boolean
    titleVisible: boolean
    firstChapterLines: number
    /** #201b5 当前生效的左右页边距副本(8..48 整数)。 */
    padding: { left: number; right: number }
    /** #201b5 当前版心宽(contentWidthFor 结果;窄视口/小边距时 < 760)。 */
    contentWidth: number
  }
  /** #201b5 当前阅读亮度(20..100 整数;100 = 不压暗)。 */
  readerBrightness: number
  /** #200b2 当前净化后的九宫格副本(与传入数组无引用共享)。 */
  tapZones: number[]
  /**
   * #201b2 当前主题(副本):paper=纸色(背景 quad),text=字色(图集光栅化色)。
   * 构造 theme 参数/默认主题的初始值,或 setReaderTheme 切换后的值。
   */
  theme: { paper: RGBA; text: RGBA }
  /**
   * #201b3a 字体视图:mode=黑体/宋体;customId/customFamily=已应用自定义字体(null=无);
   * stack=当前生效字体栈副本(自定义已加载时首位为自定义族,其后为基础栈)。
   */
  font: { mode: ReaderFontMode; customId: string | null; customFamily: string | null; stack: string[] }
  /**
   * #200b4 加载中/失败加载行视图;无行(idle 或未 ready)为空数组。
   * x/y/width/height 均为画布 CSS 像素视口坐标(y 已减 scrollTop)。
   */
  loadRows: ReaderLoadRowView[]
  /** #202a 当前选区(无选区为 null);selectionView() 的同一计算结果。 */
  selection: ReaderSelectionView | null
  /** #t203b 当前搜索高亮视图(深拷贝副本;无高亮为 null)。 */
  searchHighlight: ReaderSearchHighlightView | null
  /** #t203d1 当前朗读高亮(深拷贝副本;无高亮为 null)。 */
  speechHighlight: ReaderSpeechHighlight | null
}

/**
 * #200b4 一条加载行的视口:kind 为所属方向(prev=上一章加载行,next=下一章加载行);
 * status 只有 loading/failed 两种(idle 无行);text 为 GPU 绘制的固定文案(不进 DOM)。
 */
export interface ReaderLoadRowView {
  kind: 'prev' | 'next'
  status: 'loading' | 'failed'
  text: string
  x: number
  y: number
  width: number
  height: number
}

/**
 * #202a 选区文本点:章号(阅读顺序中的 chapterIndex)+ 章内绝对段号 + 段内偏移
 * (0..段 trim 后文本长度)。宿主 setSelection / 选区命中共用这一坐标。
 */
export interface ReaderTextPoint {
  chapterIndex: number
  paragraphIndex: number
  offset: number
}

/** #202a 选区覆盖的一个段落区间:offset 为段内偏移(end 不含),按阅读顺序输出。 */
export interface ReaderSelectionRange {
  chapterIndex: number
  paragraphIndex: number
  start: number
  end: number
}

/** #202a 选区高亮矩形:画布 CSS 像素视口坐标(已减 scrollTop、与视口求交,w/h>0)。 */
export interface ReaderSelectionRect {
  x: number
  y: number
  w: number
  h: number
}

/** #202a 选区视图:anchor/focus 保留原拖选方向,start/end 为归一(章序/段号/offset)后的两端。 */
export interface ReaderSelectionView {
  anchor: ReaderTextPoint
  focus: ReaderTextPoint
  start: ReaderTextPoint
  end: ReaderTextPoint
  /** 选中文本:段内 trim 原文切片,相邻段以单个 \n 连接。 */
  text: string
  ranges: ReaderSelectionRange[]
  rects: ReaderSelectionRect[]
}

/** #t202c 批注种类:underline=下划线(文字基线下方),note=笔记高亮(文字之下)。 */
export type ReaderAnnotationKind = 'underline' | 'note'

/**
 * #t202c 批注输入:章号 + 种类 + 多段 ranges(段号 + 段内字符区间,start 含 end 不含)。
 * setAnnotations 净化后存副本;章号/段号是否有效在 annotationRects 时按当前布局过滤
 * (章节异步加载,set 时无法判定),结构非法项直接丢弃。
 */
export interface ReaderAnnotationInput {
  chapterIndex: number
  kind: ReaderAnnotationKind
  ranges: Array<{ paragraphIndex: number; start: number; end: number }>
}

/**
 * #t202c 批注几何视图:坐标空间与 selectionView().rects 一致(画布 CSS 像素视口坐标,
 * 已减 scrollTop、与视口求交,w/h>0);每个可见 range 一条,rects 覆盖该 range 的
 * 行盒与字符 x 范围(支持跨行/跨段多 range)。
 */
export interface ReaderAnnotationRectView {
  chapterIndex: number
  paragraphIndex: number
  kind: ReaderAnnotationKind
  start: number
  end: number
  rects: ReaderSelectionRect[]
}

/** #t203b 搜索高亮视图:目标章 + 关键词 + 命中总数 + 该章全部命中区间(绝对段号 + 段内
 * [start,end),end 不含)。jumpToSearchHit 成功后写入场景;statePublic 给深拷贝副本。 */
export interface ReaderSearchHighlightView {
  chapterIndex: number
  query: string
  total: number
  ranges: Array<{ paragraphIndex: number; start: number; end: number }>
}

/** #t203b 搜索命中几何视图:单个可见命中区间的视口矩形(与 ReaderAnnotationRectView 同口径;
 * 窗外/越界/滚出视口的命中不返回)。 */
export interface ReaderSearchHitRectView {
  chapterIndex: number
  paragraphIndex: number
  start: number
  end: number
  rects: ReaderSelectionRect[]
}

/**
 * #t203d1 朗读高亮范围:章号 + 章内段号 + 段内字符区间 [start,end)(段内偏移,
 * end 不含;标题段不产生高亮)。setSpeechHighlight 校验/复制后存副本;statePublic 给副本。
 */
export interface ReaderSpeechHighlight {
  chapterIndex: number
  paragraphIndex: number
  start: number
  end: number
}

/** #t203d1 朗读源:章号 + 章标题 + 当前显示段落文本数组(与 cs.paragraphs 同顺序同文本,空行保留)。 */
export interface ReaderSpeechSource {
  chapterIndex: number
  title: string
  paragraphs: string[]
}

/** 自动滚动状态视图(statePublic().autoScroll);pausedReasons 为复制数组。 */
export interface ReaderAutoScrollStateView {
  status: AutoScrollStatus
  seconds: number
  label: string
  pauseLabel: string
  notice: string
  pausedReasons: AutoScrollPauseReason[]
}

interface ChapterRuntime {
  chapter: ScrollChapter
  /** buildScrollParagraphs 的结果(整章,不裁剪)。 */
  paragraphs: Array<{ start: number; end: number; text: string }>
  /** 段落窗 [start, end)。 */
  window: { start: number; end: number }
  layout: TextLayoutResult | null
  geom: AnchorChapterGeom | null
}

/** #200b4 一条加载行的运行时状态(排版结果与带高;文本由 kind+status 决定)。 */
interface LoadRowRuntime {
  kind: 'prev' | 'next'
  status: 'loading' | 'failed'
  text: string
  layout: TextLayoutResult
  /** 行带总高(文本排版高 + 上下内边距)。 */
  bandHeight: number
  /** 排版参数键(字号/行距/宽/注音设置),决定复用还是重排。 */
  settingsKey: string
}

/** #201b5 页面字段默认值(必需常量;ReaderSettings 里这两个字段是可选的,传参/断言时用它们)。 */
const DEFAULT_SCENE_PADDING: { left: number; right: number } = { left: 24, right: 24 }
const DEFAULT_READER_BRIGHTNESS = 100

const DEFAULT_SETTINGS: ReaderSettings = {
  fontSize: 22,
  lineHeight: 34,
  paragraphSpacing: 14,
  // #201b4 更多排版默认值(与核心 defaultReaderSettings 口径一致)。
  letterSpacing: 0,
  indent: false,
  align: 'justify',
  titleMode: 0,
  titleSize: 4,
  compressPunctuation: true,
  kinsoku: true,
  showPinyin: false,
  pinyinMap: null,
  pinyinFontSizeRatio: 0.42,
  // #201b5 页面默认值:左右边距 24(旧布局固定总边距 48 的左右各半),亮度 100(不压暗)。
  padding: { ...DEFAULT_SCENE_PADDING },
  readerBrightness: DEFAULT_READER_BRIGHTNESS,
}
const DEFAULT_THEME = { paper: [247, 241, 227, 255] as RGBA, text: [42, 36, 30, 255] as RGBA }

/** #200b4 加载行文案(固定文案,GPU 绘制,不进 DOM):prev/next × loading/failed。 */
const LOAD_ROW_TEXT: Record<'prev' | 'next', Record<'loading' | 'failed', string>> = {
  prev: { loading: '正在加载上一章…', failed: '加载失败，点重试' },
  next: { loading: '正在加载下一章…', failed: '加载失败，点重试' },
}
/** #200b4 加载行带上下内边距(px):行带高 = 文本排版高 + 2×该值。 */
const LOAD_ROW_PAD_PX = 16

/** #202a 选区高亮:蓝色半透明,GPU 矩形绘于正文/加载行之后、亮度遮罩之前(不进 DOM)。 */
const SELECTION_HIGHLIGHT: RGBA = [59, 130, 246, 255]
const SELECTION_HIGHLIGHT_ALPHA = 0.35

/**
 * #t202h 选区手柄:深环 24px + 白芯 18px 圆角矩形(圆角=边长一半≈圆),贴选区首尾角点锚居中;
 * 深环+白芯双色保证浅色/深色纸面下均清晰可辨。命中盒 44×44 逻辑 px(≥44 卡口径),视觉可小于命中区。
 */
const HANDLE_OUTER_PX = 24
const HANDLE_CORE_PX = 18
const HANDLE_HIT_PX = 44
const HANDLE_RING: RGBA = [30, 30, 34, 255]
const HANDLE_CORE_COLOR: RGBA = [255, 255, 255, 255]

/** #t202c 笔记高亮:暖色半透明,绘于正文之前(文字压在上仍清晰可读;深浅纸色下均可辨)。 */
const NOTE_HIGHLIGHT: RGBA = [251, 191, 36, 255]
const NOTE_HIGHLIGHT_ALPHA = 0.32
/** #t203b 搜索关键词高亮:绿色半透明,绘于正文之前(与暖色笔记高亮/蓝色选区/纸色均可区分)。 */
const SEARCH_HIGHLIGHT: RGBA = [74, 222, 128, 255]
const SEARCH_HIGHLIGHT_ALPHA = 0.4
/** #t203d1 朗读段落高亮:紫色半透明,绘于正文之前(与选区蓝/笔记黄/搜索绿/纸色均可区分)。 */
const SPEECH_HIGHLIGHT: RGBA = [167, 139, 250, 255]
const SPEECH_HIGHLIGHT_ALPHA = 0.38
/** #t202c 下划线:实线,基线下方 2px、厚 2px(线宽≥1.5px、不压字;颜色随主题文字色)。 */
const UNDERLINE_THICKNESS_PX = 2
const UNDERLINE_BASELINE_GAP_PX = 2
/** #t202c 单条批注最多保留的 range 段数(与服务端 saveNote 同口径)。 */
const MAX_ANNOTATION_RANGES = 64

/**
 * #t202c 批注输入净化:仅结构校验(kind 枚举、章号整数、ranges 数组、段号/起止非负整数、
 * end>start、去重保序、上限 64 段);章/段是否真实存在留到 annotationRects 按当前布局过滤。
 * 非数组输入返回空数组(合法清空);无有效 ranges 的批注项丢弃。
 */
function sanitizeAnnotations(
  annotations: readonly ReaderAnnotationInput[] | unknown,
): ReaderAnnotationInput[] {
  if (!Array.isArray(annotations)) return []
  const out: ReaderAnnotationInput[] = []
  for (const item of annotations) {
    if (!item || typeof item !== 'object') continue
    const a = item as Record<string, unknown>
    if (a.kind !== 'note' && a.kind !== 'underline') continue
    if (!Number.isInteger(a.chapterIndex)) continue
    if (!Array.isArray(a.ranges)) continue
    const ranges: Array<{ paragraphIndex: number; start: number; end: number }> = []
    const seen = new Set<string>()
    for (const raw of a.ranges) {
      if (!raw || typeof raw !== 'object') continue
      const r = raw as Record<string, unknown>
      const p = Number(r.paragraphIndex)
      const s = Number(r.start)
      const e = Number(r.end)
      if (!Number.isFinite(p) || !Number.isFinite(s) || !Number.isFinite(e)) continue
      const paragraphIndex = Math.max(0, Math.trunc(p))
      const start = Math.max(0, Math.trunc(s))
      const end = Math.max(0, Math.trunc(e))
      if (end <= start) continue
      const key = `${paragraphIndex}:${start}-${end}`
      if (seen.has(key)) continue
      seen.add(key)
      ranges.push({ paragraphIndex, start, end })
      if (ranges.length >= MAX_ANNOTATION_RANGES) break
    }
    if (!ranges.length) continue
    out.push({
      chapterIndex: a.chapterIndex as number,
      kind: a.kind as ReaderAnnotationKind,
      ranges,
    })
  }
  return out
}

/** #200b2 点按/拖动判定阈值(px):水平或垂直位移超过即取消点按;垂直超过才开始拖动。 */
const DRAG_THRESHOLD_PX = 8
/** #200b2 拖动速度采样窗(ms):只保留最近该时间内的 {t, y} 样本。 */
const SAMPLE_WINDOW_MS = 120
/** #200b2 需要 preventDefault 的键盘滚动键(含空格;Shift+空格=上翻,仍在集合内)。 */
const KEYBOARD_SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'Home', 'End'])

function cssColor(c: RGBA): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3] / 255})`
}

/** #201b2 RGBA 逐分量相等(主题 no-op 判定用)。 */
function sameRGBA(a: RGBA, b: RGBA): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

/**
 * #204a 拼音表归一(纯函数,setPinyinMap 用):null/undefined → {};只保留字符串键值对;
 * 恒返回新的普通对象(不持有旧引用),setSettings 的引用比较才能识别为变化并保锚重排。
 * '__proto__' 键跳过,避免赋值污染原型。
 */
export function normalizePinyinMap(map: Record<string, string> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!map) return out
  for (const [key, value] of Object.entries(map)) {
    if (key === '__proto__') continue
    if (typeof value === 'string') out[key] = value
  }
  return out
}

export class ReaderScene implements RenderScene {
  readonly id = 'reader'

  private options: ReaderSceneOptions
  private settings: ReaderSettings
  private theme: { paper: RGBA; text: RGBA }
  /** 帧内复用的文本 quad 写入缓冲(逐章/加载行先 build 再立即上传)。 */
  private readonly quadWriter = new TextQuadWriter()
  private session: ScrollSession | null = null
  private chaptersMap = new Map<number, ChapterRuntime>()
  private blockTops = new Map<number, number>()
  private orderCache: number[] = []
  private gapPx = 120
  private contentHeightValue = 0
  private scrollTop = 0
  private laidW = 0
  private laidH = 0
  /** 上次建图集时的光栅倍率(DPR 变化 → 重建图集,否则字形按旧倍率放大会发虚)。 */
  private laidDpr = 0
  private env: SceneEnv | null = null
  private ready = false
  private fonts = new FontManager()
  /** DOM 正文文字层(试验);壳层要求回退(面板/选区等)时清空并由字形图集接管。 */
  private domBody: DomTextRenderer | null = null
  private domBodyBlocked = false
  private domBodyClip: DomTextClip | null = null
  /** #201b3a 已应用自定义字体的 id(null=当前用基础栈);与 fonts.customFamily 同步维护。 */
  private fontCustomId: string | null = null
  /**
   * #201b3a-fix 字体请求代次:setReaderCustomFont 入口递增;clearReaderCustomFont 等
   * 作废入口同样递增。await 加载完成后代次不匹配 = 已被清除/被更新请求取代,
   * 静默丢弃(不写 customFamily/customId、不重排);并发多次请求只允许最后一次生效。
   */
  private fontRequestSeq = 0
  private atlas = new GlyphAtlas()
  private entry: TextureEntry | null = null
  private build: AtlasBuildResult | null = null
  private inflight = new Set<Promise<void>>()
  /**
   * 顶部/底部钳制 displacement 记录:向上滚到顶被钳住(但上一章其实存在、即将加载)时,
   * 锚点被钳制挤离了原视口位置;章节插入后按这里记录的位置复原,
   * 使「钳制」不会在内容到达后永久挤走阅读位置(卡验收:prepend 后锚点仍在视口顶、scrollTop 增量≈H0)。
   */
  private pendingClampRestore: { anchor: ParagraphAnchor; viewportY: number } | null = null
  /** 方向性加载意图(修复卡 spec194-t200a-fix2):由滚动/动作入口设置,triggerLoads 只触发该方向一侧。 */
  private loadIntent: LoadIntent = null
  /** #200b4 加载行:无行为 null;仅当 session 快照 phase/prependPhase 为 loading/failed 时存在。 */
  private loadRowPrev: LoadRowRuntime | null = null
  private loadRowNext: LoadRowRuntime | null = null
  private pinyinCache: Map<string, string> | null = null
  private pinyinCacheSrc: Record<string, string> | null = null
  /** #200b1 自动滚动:纯逻辑控制器 + 250ms 轮询定时器(仅 running 时存在)。 */
  private autoScrollCtl: AutoScrollController
  private autoScrollTimer: ReturnType<typeof setInterval> | null = null
  /** #200b2 净化后的九宫格副本;setTapZones 整体替换,不改旧数组。 */
  private tapZonesValue: number[]
  /** #200b2 触摸/指针拖动状态:null = 无活跃指针。 */
  private pointerState: {
    pointerId: number
    startX: number
    startY: number
    startScrollTop: number
    dragging: boolean
    moved: boolean
    samples: Array<{ t: number; y: number }>
    /** #202a 鼠标选区手势:true = pointerdown 命中正文,进入选区候选/拖选分支(不滚动不惯性)。 */
    selecting: boolean
    /** #202a 选区手势:按下时记录的选区起点(非选区手势为 null)。 */
    selAnchor: ReaderTextPoint | null
    /** #202a 选区手势:最近一次映射成功的 focus(null = 从未映射成功,保持旧选区)。 */
    selFocus: ReaderTextPoint | null
    /**
     * #t202h 触屏/笔长按候选:{ t = 按下时刻(performance.now), fired = 是否已触发,
     * pointerType = 'touch'/'pen'(运行时经 resolveLongPressSelection 同源复核,#t202h-fix) }。
     * 仅 touch/pen 且未命中手柄时建立;鼠标/手柄拖动/第二指为 null。null = 非长按候选。
     */
    touchSel: { t: number; fired: boolean; pointerType: 'touch' | 'pen' } | null
    /** #t202h 手柄拖动:'start'/'end' = 正在拖动该端手柄(不滚动/不惯性/不长按候选/不 tap);null = 非手柄拖动。 */
    handle: 'start' | 'end' | null
    /** #t202h 长按单簇 focus:触屏拖回锚点时恢复用(鼠标路径恒 null,旧语义零影响)。 */
    selSingle: ReaderTextPoint | null
  } | null = null
  /** #t202h 长按定时器:pointerdown 建立、pointerup/pointercancel/unmount 清除;fired 后自动置 null。 */
  private longPressTimer: ReturnType<typeof setTimeout> | null = null
  /** #202a 选区状态:null = 无选区;anchor/focus 保留原拖选方向(setSelection 校验后存入)。 */
  private selection: { anchor: ReaderTextPoint; focus: ReaderTextPoint } | null = null
  /** #t203b 搜索高亮:目标章 + 关键词 + 该章全部命中区间;null = 无高亮。jumpToSearchHit
   * 成功后设置;clearSearchHighlight/手动切章(openChapter 成功路径)/unmount 清空。 */
  private searchHighlight: ReaderSearchHighlightView | null = null
  /** #t203d1 朗读高亮:目标章 + 段 + 段内区间;null = 无高亮。setSpeechHighlight 校验后存副本;
   * openChapter 切到异章/unmount 清空;几何在 speechHighlightRects 里按当前布局现算。 */
  private speechHighlight: ReaderSpeechHighlight | null = null
  /** #t202c 批注(note 高亮/underline):净化后的副本,setAnnotations 整体替换;几何在
   * annotationRects 里按当前布局现算,重排/主题/resize/滚动自然重锚,不留旧坐标。 */
  private annotationsValue: ReaderAnnotationInput[] = []
  /** #200b2 惯性状态:非 null = 惯性推进中(isAnimating 为真)。 */
  private inertia: ScrollState | null = null
  /** #200b3 进度去重键(chapterIndex:paragraphIndex:charOffset);null = 尚未发过;unmount 清空。 */
  private lastProgressKey: string | null = null
  /** #200b3 章节切换 epoch:仅在 openChapter 成功替换 session 与 unmount 时自增;加载结果返回时号不符即陈旧丢弃。 */
  private chapterEpoch = 0
  /** #200b3 并发 openChapter 去重号:每次 openChapter 入口自增、unmount 作废;await 返回后号非最新即不落地。 */
  private openChapterSeq = 0

  constructor(options: ReaderSceneOptions) {
    this.options = options
    this.settings = { ...DEFAULT_SETTINGS, ...(options.settings ?? {}) }
    if (options.pinyinMap && !this.settings.pinyinMap) this.settings.pinyinMap = options.pinyinMap
    // #201b5 页面字段净化:padding/readerBrightness 缺省取默认,越界钳到合法区间。
    const hostSettings = options.settings ?? {}
    this.settings.padding = normalizeScenePadding(hostSettings.padding, DEFAULT_SCENE_PADDING)
    this.settings.readerBrightness = normalizeReaderBrightness(
      hostSettings.readerBrightness,
      DEFAULT_READER_BRIGHTNESS,
    )
    // #201b3a 初始字型:宿主可经 settings.fontMode 指定 serif(缺省黑体)。
    this.fonts.setBaseStack(this.settings.fontMode === 'serif' ? SERIF_FONT_STACK : SYSTEM_FONT_STACK)
    this.theme = options.theme ?? DEFAULT_THEME
    this.autoScrollCtl = new AutoScrollController()
    this.tapZonesValue = sanitizeTapZones(options.tapZones ?? DEFAULT_TAP_ZONES).zones
  }

  // ---------- 生命周期 ----------

  mount(env: SceneEnv): void {
    this.env = env
    this.laidW = env.width
    this.laidH = env.height
    this.laidDpr = env.dpr
    this.session = createScrollSession({
      order: this.options.order,
      startChapter: this.options.startChapter,
      chapter: this.options.initialChapter ?? undefined,
      screensBeforeRequest: this.options.screensBeforeRequest ?? 2,
      maxChapters: this.options.maxChapters,
      maxChars: this.options.maxChars,
    })
    this.syncOrder()
    for (const ch of this.session.snapshot().chapters) this.initChapter(ch)
    this.relayoutAll()
    if (this.options.anchor) this.scrollToAnchorSync(this.options.anchor)
    this.scrollTop = clampOffsetLocal(this.scrollTop, this.maxScrollTop())
    this.syncAnchorProtection()
    this.ready = true
    this.notifyReadingProgress(true)
  }

  unmount(): void {
    this.stopAutoScrollTimer()
    this.clearLongPressTimer()
    if (this.autoScrollCtl.status !== 'idle') this.autoScrollCtl.stop()
    this.domBody?.destroy()
    this.domBody = null
    if (this.env && this.entry) this.env.cache.remove(this.entry.key)
    this.entry = null
    this.build = null
    this.chaptersMap.clear()
    this.blockTops.clear()
    this.orderCache = []
    this.inflight.clear()
    this.session = null
    this.loadIntent = null
    this.loadRowPrev = null
    this.loadRowNext = null
    this.inertia = null
    this.pointerState = null
    this.selection = null
    this.annotationsValue = []
    this.searchHighlight = null
    this.speechHighlight = null
    this.lastProgressKey = null
    this.chapterEpoch++
    this.openChapterSeq++
    this.env = null
    this.ready = false
  }

  isAnimating(): boolean {
    return this.inflight.size > 0 || this.inertia !== null
  }

  /** 夹具用:场景是否已完成初始化(挂载并排好首版)。 */
  isReady(): boolean {
    return this.ready
  }

  /**
   * 壳层逐帧告知:正文 DOM 文字是否必须让位(设置/目录/搜索/笔记面板、选中动作条、朗读条、
   * 状态条等 WebGL 覆盖层打开)。让位帧自动切回原字形图集文字,关闭后恢复 DOM 正文。
   */
  setDomBodyBlocked(blocked: boolean): void {
    this.domBodyBlocked = blocked
    if (blocked) this.domBody?.clear()
  }

  /** 正文 DOM 文字的可见裁剪区(避让阅读器顶/底条与右侧 rail;空/缺省=整屏)。 */
  setDomBodyClip(clip: DomTextClip | null): void {
    this.domBodyClip = clip
  }

  draw(env: SceneEnv, dtMs: number): void {
    const b = this.settings.readerBrightness
    const dim = typeof b === 'number' && Number.isFinite(b) && b < 100 ? Math.max(0, Math.min(100, b)) / 100 : 1
    env.draw.setDim(dim)
    // env 每帧重建(width/height/dpr/maxTextureSize):DPR 变化时 relayoutAll→rebuildAtlas
    // 必须用当帧 env,否则沿用挂载时的旧 dpr 光栅化 → 高 DPR 下文字发虚。
    this.env = env
    try {
      if (env.width !== this.laidW || env.height !== this.laidH || env.dpr !== this.laidDpr) {
        this.handleHostResize(env)
      }
      this.stepInertiaFrame(dtMs)
      // 纸面用清屏而非整屏 quad:不产生整屏片段着色/混合成本(BUG #217)。
      // 亮度直接乘进纸色(以及后来的着色器 u_dim),不再叠全屏暗色遮罩。
      env.draw.clear([
        this.theme.paper[0] * dim,
        this.theme.paper[1] * dim,
        this.theme.paper[2] * dim,
        this.theme.paper[3],
      ])
      if (!this.ready || !this.session) {
        this.domBody?.clear()
        return
      }
      if (!this.domBody && this.options.canvasHost) {
        const host = this.options.canvasHost
        this.domBody = new DomTextRenderer(this.fonts, {
          container: host,
          canvas: host.querySelector('canvas'),
        })
      }
      // DOM 正文:默认用于正常阅读帧;有壳层面板/选中条等覆盖层时整帧回退字形图集。
      const useDomBody = this.domBody !== null && !this.domBodyBlocked
      const bodyColor = `rgb(${Math.round(this.theme.text[0] * dim)}, ${Math.round(this.theme.text[1] * dim)}, ${Math.round(this.theme.text[2] * dim)})`
      let tex: ReturnType<SceneEnv['cache']['ensureTexture']> = null
      let glyphs: AtlasBuildResult['glyphs'] | null = null
      if (useDomBody) {
        this.domBody!.beginFrame()
        this.domBody!.setClip(this.domBodyClip)
      } else {
        this.domBody?.clear()
        if (!this.entry || !this.build) return
        tex = env.cache.ensureTexture(this.entry)
        if (!tex) return
        glyphs = this.build.glyphs
      }
      const metricsOf = (fontSize: number) => this.fonts.metrics(fontSize)
      // #t202c 笔记高亮:正文之前绘制(暖色半透明,文字压在上仍清晰可读;无批注时零开销)。
      const annViews = this.annotationsValue.length ? this.annotationRects() : []
      for (const v of annViews) {
        if (v.kind !== 'note') continue
        for (const r of v.rects) env.draw.rect(r.x, r.y, r.w, r.h, NOTE_HIGHLIGHT, NOTE_HIGHLIGHT_ALPHA)
      }
      // #t203b 搜索关键词高亮:正文之前绘制(绿色半透明,文字压在上仍清晰可读;当前章全部命中、
      // 视口裁剪,与 searchHighlightRects() 同源;无高亮时零开销)。
      for (const hv of this.searchHighlightRects()) {
        for (const r of hv.rects) env.draw.rect(r.x, r.y, r.w, r.h, SEARCH_HIGHLIGHT, SEARCH_HIGHLIGHT_ALPHA)
      }
      // #t203d1 朗读段落高亮:正文之前绘制(紫色半透明,文字压在上仍清晰可读;视口裁剪,
      // 与 speechHighlightRects() 同源;仅当前显示章;无高亮时零开销)。
      for (const r of this.speechHighlightRects()) {
        env.draw.rect(r.x, r.y, r.width, r.height, SPEECH_HIGHLIGHT, SPEECH_HIGHLIGHT_ALPHA)
      }
      if (useDomBody) {
        for (const idx of this.orderCache) {
          const cs = this.chaptersMap.get(idx)
          if (!cs?.layout) continue
          this.drawDomLayout(env, cs.layout, this.blockTops.get(idx) ?? 0, bodyColor)
        }
        // #200b4 加载行。
        for (const { runtime, contentTop } of this.loadRowGeoms()) {
          this.drawDomLayout(env, runtime.layout, contentTop, bodyColor)
        }
        this.domBody!.flushQuads(env)
      } else {
        for (const idx of this.orderCache) {
          const cs = this.chaptersMap.get(idx)
          if (!cs?.layout) continue
          const blockTop = this.blockTops.get(idx) ?? 0
          const verts = this.quadWriter.build(cs.layout, {
            originX: this.originX(),
            originY: blockTop,
            scrollY: this.scrollTop,
            viewTop: this.scrollTop - blockTop - 64,
            viewBottom: this.scrollTop - blockTop + env.height + 64,
            glyphs: glyphs!,
            metricsOf,
            snap: env.dpr,
          })
          if (verts.length) env.draw.texturedBatch(tex!, verts)
        }
        // #200b4 加载行:正文之后绘制(viewTop/viewBottom 与章循环同款行局部口径)。
        for (const { runtime, contentTop } of this.loadRowGeoms()) {
          const verts = this.quadWriter.build(runtime.layout, {
            originX: this.originX(),
            originY: contentTop,
            scrollY: this.scrollTop,
            viewTop: this.scrollTop - contentTop - 64,
            viewBottom: this.scrollTop - contentTop + env.height + 64,
            glyphs: glyphs!,
            metricsOf,
            snap: env.dpr,
          })
          if (verts.length) env.draw.texturedBatch(tex!, verts)
        }
      }
      // #t202c 下划线:正文之后、选区高亮之前(字形基线下方,不压字;无批注时零开销)。
      this.drawAnnotationUnderlines(env, annViews)
      // #202a 选区高亮:正文/加载行之后(蓝色半透明 GPU 矩形)。
      this.drawSelectionHighlight(env)
      // #t202h 选区手柄:高亮之后(深环+白芯圆角,GPU 绘制,不进 DOM;无选区零开销)。
      this.drawSelectionHandles(env)
    } finally {
      // 场景内容绘制完毕恢复亮度 1:壳层条/面板随后绘制,不能被阅读亮度压暗。
      env.draw.setDim(1)
    }
  }

  /**
   * 用 DOM 文字呈现一份排版结果(同一 TextLayoutResult,逐簇定位)。正文参数:
   * 字号/行高来自布局;簇 x 已含对齐(justify)/标点压缩/字距,拼音同布局的注音带。
   * 只投可见行(viewTop/viewBottom 与字形 quad 路径同口径);颜色按亮度调暗与纸面一致。
   */
  private drawDomLayout(env: SceneEnv, layout: TextLayoutResult, contentTop: number, color: string): void {
    const dom = this.domBody
    if (!dom) return
    const originX = this.originX()
    const viewTop = this.scrollTop - contentTop - 64
    const viewBottom = this.scrollTop - contentTop + env.height + 64
    for (const line of layout.lines) {
      if (line.blank || line.clusters.length === 0) continue
      if (line.top + line.height < viewTop || line.top > viewBottom) continue
      const textTop = contentTop + line.textTop - this.scrollTop
      const pyTop = contentTop + line.top - this.scrollTop
      for (const cluster of line.clusters) {
        if (cluster.text.trim() !== '') {
          dom.drawText(env, cluster.text, originX + cluster.x, textTop, line.fontSize, color, {
            lineHeight: line.lineHeight,
          })
        }
        const py = cluster.pinyin
        if (py) {
          dom.drawText(env, py.text, originX + py.x, pyTop, py.fontSize, color, {
            lineHeight: line.pinyinBand,
          })
        }
      }
    }
  }

  /**
   * #202a 选区高亮:当前选区的视口矩形逐一绘制为蓝色半透明矩形
   * (selectionView 已做视口求交与 w/h>0 过滤;无选区零开销)。
   */
  private drawSelectionHighlight(env: SceneEnv): void {
    if (!this.selection) return
    const view = this.selectionView()
    if (!view) return
    for (const r of view.rects) {
      env.draw.rect(r.x, r.y, r.w, r.h, SELECTION_HIGHLIGHT, SELECTION_HIGHLIGHT_ALPHA)
    }
  }

  /**
   * #t202h 选区手柄:当前选区的首尾角点锚上各画一枚「深环 24px + 白芯 18px」圆角手柄
   * (角点锚 = selectionHandlesFromRects 同源:首矩形左上角/末矩形右上角;选区全不可见时无手柄)。
   * 深环+白芯双色在浅色/深色纸面下均清晰可辨;手柄不注册语义节点、不进 DOM。
   */
  private drawSelectionHandles(env: SceneEnv): void {
    if (!this.selection) return
    const handles = this.selectionHandles()
    if (!handles) return
    for (const box of [handles.start, handles.end]) {
      const cx = box.x + box.w / 2
      const cy = box.y + box.h / 2
      env.draw.roundRect(
        cx - HANDLE_OUTER_PX / 2,
        cy - HANDLE_OUTER_PX / 2,
        HANDLE_OUTER_PX,
        HANDLE_OUTER_PX,
        HANDLE_OUTER_PX / 2,
        HANDLE_RING,
        1,
      )
      env.draw.roundRect(
        cx - HANDLE_CORE_PX / 2,
        cy - HANDLE_CORE_PX / 2,
        HANDLE_CORE_PX,
        HANDLE_CORE_PX,
        HANDLE_CORE_PX / 2,
        HANDLE_CORE_COLOR,
        1,
      )
    }
  }

  /**
   * #t202c 设置批注(note 高亮/underline):净化后存副本(空数组 = 合法清空);
   * 不改选区/滚动/焦点、不触发重排,只请求重绘。重复设置同一值安全;
   * 清空后 annotationRects 返回空,旧几何不再绘制。
   */
  setAnnotations(annotations: readonly ReaderAnnotationInput[]): void {
    this.annotationsValue = sanitizeAnnotations(annotations)
    this.env?.requestFrame()
  }

  /**
   * #t202c 批注几何视图:返回当前可见(与视口相交)的批注几何,坐标空间与
   * selectionView().rects 一致。仅当前章当前段窗内的正段(窗外/越界/不可见忽略);
   * rects 按当前布局行盒与字符 x 范围现算(支持跨行/跨段多 range),随滚动/重排/
   * 主题/resize 实时更新,不留旧坐标。
   */
  annotationRects(): ReaderAnnotationRectView[] {
    const out: ReaderAnnotationRectView[] = []
    if (!this.ready || !this.session || this.annotationsValue.length === 0) return out
    for (const ann of this.annotationsValue) {
      if (!this.orderCache.includes(ann.chapterIndex)) continue
      const cs = this.chaptersMap.get(ann.chapterIndex)
      if (!cs?.layout) continue
      const blockTop = this.blockTops.get(ann.chapterIndex) ?? 0
      for (const range of ann.ranges) {
        if (range.paragraphIndex < 0) continue
        if (range.paragraphIndex < cs.window.start || range.paragraphIndex >= cs.window.end) continue
        const para = cs.paragraphs[range.paragraphIndex]
        if (!para) continue
        // 段区间钳到段文本长度;钳后仍无效(end<=start)跳过。
        const start = Math.max(0, Math.min(range.start, para.text.length))
        const end = Math.max(0, Math.min(range.end, para.text.length))
        if (end <= start) continue
        // 绝对段号 → 窗口文本偏移(布局段表反查,与 selectionRectsFor 同口径)。
        let layoutPara: TextParagraphLayout | null = null
        for (const p of cs.layout.paragraphs) {
          if (p.index >= 0 && cs.window.start + p.index === range.paragraphIndex) {
            layoutPara = p
            break
          }
        }
        if (!layoutPara) continue
        const rects: ReaderSelectionRect[] = []
        for (const r of selectionRects(cs.layout, layoutPara.start + start, layoutPara.start + end, {
          x: this.originX(),
          y: blockTop,
        })) {
          const vy = r.y - this.scrollTop
          const iy0 = Math.max(0, vy)
          const iy1 = Math.min(this.laidH, vy + r.h)
          const ix0 = Math.max(0, r.x)
          const ix1 = Math.min(this.laidW, r.x + r.w)
          if (iy1 - iy0 > 0 && ix1 - ix0 > 0) {
            rects.push({ x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 })
          }
        }
        if (!rects.length) continue // 滚出视口:不返回、不绘制。
        out.push({
          chapterIndex: ann.chapterIndex,
          paragraphIndex: range.paragraphIndex,
          kind: ann.kind,
          start,
          end,
          rects,
        })
      }
    }
    return out
  }

  /**
   * #t203b 搜索跳转:切到目标章并定位关键词首个命中。非法 query/章号、无会话、目标章不在
   * order 或 openChapter 失败 → {ok:false,total:0},不改现有状态、不滚动、不关面板(面板处置
   * 由壳层决定)。目标章非当前章时先 await openChapter;成功后扫描该章整章段落
   * (findSearchHitRanges):命中 0 → {ok:false,total:0},不设高亮不滚动;命中 > 0 → 写入高亮
   * 视图并 scrollToAnchor 到首命中锚点(进度 + requestFrame 同手动滚动口径),返回 {ok:true,total}。
   */
  async jumpToSearchHit(chapterIndex: number, query: string): Promise<{ ok: boolean; total: number }> {
    if (!Number.isInteger(chapterIndex)) return { ok: false, total: 0 }
    if (typeof query !== 'string' || query.trim() === '') return { ok: false, total: 0 }
    if (!this.ready || !this.session) return { ok: false, total: 0 }
    if (!this.options.order.includes(chapterIndex)) return { ok: false, total: 0 }
    const cur = this.deriveViewportAnchor()
    if (!cur || cur.chapterIndex !== chapterIndex) {
      const opened = await this.openChapter(chapterIndex)
      if (!opened) return { ok: false, total: 0 }
    }
    const cs = this.chaptersMap.get(chapterIndex)
    if (!cs?.layout) return { ok: false, total: 0 }
    const ranges = findSearchHitRanges(cs.paragraphs, query)
    if (ranges.length === 0) return { ok: false, total: 0 }
    this.searchHighlight = { chapterIndex, query, total: ranges.length, ranges: ranges.map((r) => ({ ...r })) }
    this.scrollToAnchor({ chapterIndex, paragraphIndex: ranges[0].paragraphIndex, charOffset: ranges[0].start })
    return { ok: true, total: ranges.length }
  }

  /** #t203b 清空搜索高亮(幂等):壳层在新开搜索/继续搜索/打开搜索面板前调用;手动切章由 openChapter 清空。 */
  clearSearchHighlight(): void {
    this.searchHighlight = null
    this.env?.requestFrame()
  }

  /**
   * #t203d1 设置朗读高亮:校验(章/段非负整数、start/end 非负整数且 end>start)并存副本,
   * 随后请求重绘;null = 清除。不重排、不改滚动、不清选区/批注/搜索高亮。
   */
  setSpeechHighlight(range: ReaderSpeechHighlight | null): void {
    if (range === null) {
      this.speechHighlight = null
      this.env?.requestFrame()
      return
    }
    const { chapterIndex, paragraphIndex, start, end } = range
    if (
      !Number.isInteger(chapterIndex) || chapterIndex < 0 ||
      !Number.isInteger(paragraphIndex) || paragraphIndex < 0 ||
      !Number.isInteger(start) || start < 0 ||
      !Number.isInteger(end) || end <= start
    ) {
      return
    }
    this.speechHighlight = { chapterIndex, paragraphIndex, start, end }
    this.env?.requestFrame()
  }

  /**
   * #t203d1 朗读高亮几何:视口坐标(已减 scrollTop、与视口求交),与 searchHighlightRects 同口径
   * (段区间钳到段文本长度、布局段反查、selectionRects 现算);无高亮/未 ready/章不匹配/窗外/
   * 越界/滚出视口返回 []。禁止子串查找。
   */
  speechHighlightRects(): Array<{ x: number; y: number; width: number; height: number }> {
    const out: Array<{ x: number; y: number; width: number; height: number }> = []
    const sh = this.speechHighlight
    if (!this.ready || !this.session || !sh) return out
    if (!this.orderCache.includes(sh.chapterIndex)) return out
    const cs = this.chaptersMap.get(sh.chapterIndex)
    if (!cs?.layout) return out
    if (sh.paragraphIndex < cs.window.start || sh.paragraphIndex >= cs.window.end) return out
    const para = cs.paragraphs[sh.paragraphIndex]
    if (!para) return out
    const start = Math.max(0, Math.min(sh.start, para.text.length))
    const end = Math.max(0, Math.min(sh.end, para.text.length))
    if (end <= start) return out
    let layoutPara: TextParagraphLayout | null = null
    for (const p of cs.layout.paragraphs) {
      if (p.index >= 0 && cs.window.start + p.index === sh.paragraphIndex) {
        layoutPara = p
        break
      }
    }
    if (!layoutPara) return out
    const blockTop = this.blockTops.get(sh.chapterIndex) ?? 0
    for (const r of selectionRects(cs.layout, layoutPara.start + start, layoutPara.start + end, {
      x: this.originX(),
      y: blockTop,
    })) {
      const vy = r.y - this.scrollTop
      const iy0 = Math.max(0, vy)
      const iy1 = Math.min(this.laidH, vy + r.h)
      const ix0 = Math.max(0, r.x)
      const ix1 = Math.min(this.laidW, r.x + r.w)
      if (iy1 - iy0 > 0 && ix1 - ix0 > 0) {
        out.push({ x: ix0, y: iy0, width: ix1 - ix0, height: iy1 - iy0 })
      }
    }
    return out
  }

  /** #t203d1 高亮视图副本(statePublic 口径):深拷贝,外部修改不污染内部状态。 */
  private speechHighlightView(): ReaderSpeechHighlight | null {
    const sh = this.speechHighlight
    if (!sh) return null
    return { chapterIndex: sh.chapterIndex, paragraphIndex: sh.paragraphIndex, start: sh.start, end: sh.end }
  }

  /**
   * #t203d1 让朗读高亮可见:当前高亮无有效几何(空/离屏/在视口外)时滚动使其进入视口;
   * 已可见则不动滚动;滚动受边界钳制;触发重绘。无高亮时 no-op。
   */
  revealSpeechHighlight(): void {
    const sh = this.speechHighlight
    if (!sh || !this.ready || !this.session) return
    if (!this.orderCache.includes(sh.chapterIndex)) return
    const cs = this.chaptersMap.get(sh.chapterIndex)
    if (!cs?.layout) return
    if (sh.paragraphIndex >= cs.window.start && sh.paragraphIndex < cs.window.end) {
      // 窗口内:先按现有几何判断是否已在视口;在视口内不动。
      const rects = this.speechHighlightRects()
      if (rects.length) return
    }
    // 目标段在窗口外或滚出视口:先确保窗口覆盖目标段,再滚动对齐。
    this.scrollToAnchor({ chapterIndex: sh.chapterIndex, paragraphIndex: sh.paragraphIndex, charOffset: 0 })
    const rects = this.speechHighlightRects()
    if (!rects.length) {
      // 窗口已更新仍无几何(理论不到):按几何兜底再钳一次。
      this.env?.requestFrame()
      return
    }
    // 高亮顶边贴近视口上缘留 64px 呼吸位(与 buildTextQuads 的 viewTop 余量同口径)。
    const top = Math.min(...rects.map((r) => r.y))
    const bottom = Math.max(...rects.map((r) => r.y + r.height))
    if (top < 64) {
      this.scrollTop = Math.max(0, this.scrollTop + top - 64)
    } else if (bottom > this.laidH) {
      this.scrollTop = Math.min(this.maxScrollTop(), this.scrollTop + bottom - this.laidH + 64)
    }
    this.afterScrollChanged()
    this.env?.requestFrame()
  }

  /**
   * #t203d1 章节朗读源:已加载章标题 + 当前显示段落文本数组(与 cs.paragraphs 同顺序同文本,
   * 空行保留);未加载/越界返回 null;参数缺省用当前阅读锚点章(当前会话章)。
   */
  chapterSpeechSource(chapterIndex?: number): ReaderSpeechSource | null {
    if (!this.ready) return null
    let idx: number
    if (chapterIndex === undefined || chapterIndex === null) {
      const anchor = this.currentAnchor()
      if (!anchor || !Number.isInteger(anchor.chapterIndex)) return null
      idx = anchor.chapterIndex
    } else {
      if (!Number.isInteger(chapterIndex)) return null
      idx = chapterIndex
    }
    const cs = this.chaptersMap.get(idx)
    if (!cs) return null
    return { chapterIndex: idx, title: cs.chapter.title, paragraphs: cs.paragraphs.map((p) => p.text) }
  }

  /**
   * #t203b 搜索命中几何视图:当前高亮章的全部可见命中(视口坐标,与 annotationRects 同口径;
   * 窗外/越界/滚出视口的命中不返回,重新可见即恢复)。draw() 与本方法同源,不留旧坐标;
   * 滚动/resize/字号/行距/对齐/缩进/标题重排/主题/字体切换后均按当前布局现算。
   */
  searchHighlightRects(): ReaderSearchHitRectView[] {
    const out: ReaderSearchHitRectView[] = []
    const sh = this.searchHighlight
    if (!this.ready || !this.session || !sh) return out
    if (!this.orderCache.includes(sh.chapterIndex)) return out
    const cs = this.chaptersMap.get(sh.chapterIndex)
    if (!cs?.layout) return out
    const blockTop = this.blockTops.get(sh.chapterIndex) ?? 0
    for (const range of sh.ranges) {
      if (range.paragraphIndex < cs.window.start || range.paragraphIndex >= cs.window.end) continue
      const para = cs.paragraphs[range.paragraphIndex]
      if (!para) continue
      // 段区间钳到段文本长度;钳后仍无效(end<=start)跳过。
      const start = Math.max(0, Math.min(range.start, para.text.length))
      const end = Math.max(0, Math.min(range.end, para.text.length))
      if (end <= start) continue
      // 绝对段号 → 窗口文本偏移(布局段表反查,与 annotationRects 同口径)。
      let layoutPara: TextParagraphLayout | null = null
      for (const p of cs.layout.paragraphs) {
        if (p.index >= 0 && cs.window.start + p.index === range.paragraphIndex) {
          layoutPara = p
          break
        }
      }
      if (!layoutPara) continue
      const rects: ReaderSelectionRect[] = []
      for (const r of selectionRects(cs.layout, layoutPara.start + start, layoutPara.start + end, {
        x: this.originX(),
        y: blockTop,
      })) {
        const vy = r.y - this.scrollTop
        const iy0 = Math.max(0, vy)
        const iy1 = Math.min(this.laidH, vy + r.h)
        const ix0 = Math.max(0, r.x)
        const ix1 = Math.min(this.laidW, r.x + r.w)
        if (iy1 - iy0 > 0 && ix1 - ix0 > 0) {
          rects.push({ x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 })
        }
      }
      if (!rects.length) continue // 滚出视口:不返回、不绘制。
      out.push({ chapterIndex: sh.chapterIndex, paragraphIndex: range.paragraphIndex, start, end, rects })
    }
    return out
  }

  /** #t203b 高亮视图副本(statePublic 口径):深拷贝,外部修改不污染内部状态。 */
  private searchHighlightView(): ReaderSearchHighlightView | null {
    const sh = this.searchHighlight
    if (!sh) return null
    return { chapterIndex: sh.chapterIndex, query: sh.query, total: sh.total, ranges: sh.ranges.map((r) => ({ ...r })) }
  }

  /**
   * #t202c 下划线绘制:正文之后、选区高亮之前。线位 = rect 所在行的基线 + 2px、厚 2px
   * (与 buildTextQuads 同款基线口径:textTop + (lineHeight-(ascent+descent))/2 + ascent);
   * 颜色随主题文字色,深浅纸色均稳定可见。内容坐标 → 视口坐标现算,不留旧坐标。
   */
  private drawAnnotationUnderlines(env: SceneEnv, views: readonly ReaderAnnotationRectView[]): void {
    for (const v of views) {
      if (v.kind !== 'underline') continue
      const cs = this.chaptersMap.get(v.chapterIndex)
      if (!cs?.layout) continue
      const blockTop = this.blockTops.get(v.chapterIndex) ?? 0
      for (const r of v.rects) {
        const contentY = r.y + this.scrollTop
        // 定位 rect 所在行盒(行盒 top 为内容坐标;行盒在段内互不重叠)。
        let line: TextLineLayout | null = null
        for (const ln of cs.layout.lines) {
          if (ln.blank) continue
          const top = blockTop + ln.top
          if (contentY >= top - 0.5 && contentY < top + ln.height + 0.5) {
            line = ln
            break
          }
        }
        if (!line) continue
        const fm = this.fonts.metrics(line.fontSize)
        // 与 buildTextQuads 同款基线口径:textTop + (lineHeight-(ascent+descent))/2 + ascent。
        const baseline =
          blockTop + line.textTop + (line.lineHeight - (fm.ascent + fm.descent)) / 2 + fm.ascent
        const y = baseline + UNDERLINE_BASELINE_GAP_PX - this.scrollTop
        if (y + UNDERLINE_THICKNESS_PX < 0 || y > this.laidH) continue
        env.draw.rect(r.x, y, r.w, UNDERLINE_THICKNESS_PX, this.theme.text, 1)
      }
    }
  }

  onInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'wheel':
        // 手动滚动只重置自动滚动计时(仅 running 时);自动滚动自身走 moveBy,不经过这里。
        // #200b2:滚轮输入开始即清惯性(与键盘滚动同语义)。
        this.inertia = null
        this.autoScrollCtl.notifyManualScroll()
        this.moveBy(ev.deltaY)
        return
      case 'pointerdown':
        this.onPointerDown(ev)
        return
      case 'pointermove':
        this.onPointerMove(ev)
        return
      case 'pointerup':
        this.onPointerUp(ev)
        return
      case 'keydown':
        this.onKeyDown(ev)
        return
      default:
        // touch* 不处理:pointer 事件已覆盖触摸拖动/点按,避免同一手指双触发。
        return
    }
  }

  /** #200b2 键盘滚动键(含空格)需要 preventDefault;input.ts 只对 keydown 调此钩子。
   * #202a:Escape 仅在选区非空时 preventDefault(无选区不拦截宿主行为)。 */
  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type !== 'keydown') return false
    if (ev.key === 'Escape') return this.selection !== null
    return KEYBOARD_SCROLL_KEYS.has(ev.key)
  }

  /** #200b2 触摸/指针按下:只记录状态与清惯性;不通知自动滚动、不触发任何动作。
   * #202a:鼠标命中正文 → 选区候选手势(selecting);触摸/笔/缺失 pointerType 或非正文命中 → 基线行为不变。 */
  private onPointerDown(ev: { x: number; y: number; pointerId: number; button: number; pointerType?: 'mouse' | 'touch' | 'pen' }): void {
    if (ev.button !== 0) return
    if (this.pointerState) return // 已有活跃指针时忽略第二指
    // #t202h 手柄命中优先于正文拖选/滚动/轻点(鼠标/触屏/笔均有效):有选区且命中手柄命中区 → 手柄拖动。
    const handle = this.selection ? this.hitHandle(ev.x, ev.y) : null
    // #t202h 触屏/笔长按候选:按下即计时;≥500ms 且累计位移 <10px 触发,严格簇命中选 1 个字形簇。
    // 鼠标保持既有拖选语义;手柄拖动/第二指不进候选。
    const touchSel =
      (ev.pointerType === 'touch' || ev.pointerType === 'pen') && handle === null
        ? { t: performance.now(), fired: false, pointerType: ev.pointerType }
        : null
    const selAnchor = ev.pointerType === 'mouse' && handle === null ? this.hitTextPoint(ev.x, ev.y) : null
    this.inertia = null
    this.pointerState = {
      pointerId: ev.pointerId,
      startX: ev.x,
      startY: ev.y,
      startScrollTop: this.scrollTop,
      dragging: false,
      moved: false,
      samples: [{ t: performance.now(), y: ev.y }],
      selecting: selAnchor !== null,
      selAnchor,
      selFocus: null,
      touchSel,
      handle,
      selSingle: null,
    }
    // #t202h 长按定时器:500ms 触发;移动超容差/抬起/卸载都会清除,不留悬挂状态。
    if (touchSel) {
      const st = this.pointerState
      const timer = setTimeout(() => {
        // #t202h-fix:仅当仍是当前定时器时才置空引用(防旧回调清掉新建立的定时器);
        // 指针身份守卫保留。
        if (this.longPressTimer === timer) this.longPressTimer = null
        if (this.pointerState !== st) return // 指针已换:不触发
        // #t202h-fix:运行时复用 resolveLongPressSelection(与单测同源)复核时长/位移;
        // 位移 ≥10px 已被 move 事件取消并清定时器,此处以 0 为下限复核。
        const ts = st.touchSel
        if (!ts) return
        if (resolveLongPressSelection(ts.pointerType, performance.now() - ts.t, 0) !== 'longpress') return
        this.fireLongPressSelection()
      }, LONG_PRESS_MS)
      this.longPressTimer = timer
    }
  }

  /** #t202h 清除长按定时器(pointerup/pointercancel/unmount 都走;无定时器 no-op)。 */
  private clearLongPressTimer(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer)
      this.longPressTimer = null
    }
  }

  /**
   * #t202h 长按触发(定时器回调):按下位置严格字形簇命中 → 单簇选区
   * (锚点 = 簇起始 offset,焦点 = 簇起始 + 簇长度,选区文本即该簇字符;CJK/拉丁/数字/emoji 同口径)。
   * 按下位置无可见字形簇(空白/页边/标题行/行首尾兜底)→ 不产生选区、不崩,且手势被消费
   * (置 moved:抬起不触 tap、不清旧选区、不惯性;移动亦不滚动);
   * 触发时 tapActionCount 不增、scrollTop 不变、不进滚动/惯性。
   */
  private fireLongPressSelection(): void {
    const st = this.pointerState
    if (!st || !st.touchSel || st.touchSel.fired) return
    st.touchSel.fired = true
    const hit = this.hitTextCluster(st.startX, st.startY)
    if (!hit) {
      // #t202h 阻断1:长按已成立但按下处无可见字形簇(空白/页边/标题行)——手势必须被消费:
      // 置 moved 使抬起在 onPointerUp 提前返回(不触 tap、不清旧选区、不惯性),移动亦不滚动(见 onPointerMove 守卫)。
      st.moved = true
      return
    }
    st.selecting = true
    st.selAnchor = hit.anchor
    st.selFocus = hit.focus
    st.selSingle = hit.focus // 触屏拖回锚点同点:恢复单簇选区,不得清空
    st.moved = true // 长按已成立:后续移动直接扩展,不再经拖选阈值
    this.setSelection(hit.anchor, hit.focus)
  }

  /** #200b2 拖动阈值与采样窗(px/ms):位移超阈值才取消点按/进入拖动。
   * #202a:选区手势超过 DRAG_THRESHOLD_PX 后进入拖选——只映射 focus 实时更新选区,
   * 不滚动、不惯性、不采样;映射失败保持上次 focus。
   * #t202h:手柄拖动立即生效(不滚动/不采样/不 tap);触屏长按候选未触发时位移 ≥10px 即取消候选,
   * 且位移一旦超 8px 拖阈值(滚动/拖动确立)立即取消候选并清定时器(消除 8px<10px 窗口);
   * 长按触发后(moved=true)拖回锚点同点恢复单簇选区,不得清空;空白长按已消费则移动不滚动。 */
  private onPointerMove(ev: { x: number; y: number; pointerId: number }): void {
    const st = this.pointerState
    if (!st || ev.pointerId !== st.pointerId) return
    // #t202h 手柄拖动:当前点映射正文 offset 更新对应端;不滚动、不采样、不进长按候选、不触发 tap/惯性。
    if (st.handle) {
      this.updateHandleFocus(st.handle, ev.x, ev.y)
      return
    }
    // #t202h 阻断1:长按已成立但按下处无字形簇(空白/页边/标题行)→ 手势已消费,移动不滚动/不改选区/不惯性。
    if (st.touchSel && st.touchSel.fired && !st.selecting) return
    // #t202h 长按候选未触发:累计位移 ≥ 容差(10px)→ 取消候选(后续抬起/移动走既有滚动/点按路径)。
    if (st.touchSel && !st.touchSel.fired) {
      const ldx = ev.x - st.startX
      const ldy = ev.y - st.startY
      if (Math.hypot(ldx, ldy) >= LONG_PRESS_TOLERANCE) {
        st.touchSel = null
        this.clearLongPressTimer() // 候选已取消:定时器即刻清除,不留悬挂
      }
    }
    if (st.selecting) {
      if (!st.moved) {
        const dx = ev.x - st.startX
        const dy = ev.y - st.startY
        if (Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX) st.moved = true
      }
      if (!st.moved) return // 未过阈值:仍是潜在点按,不改选区
      const pt = this.hitTextPoint(ev.x, ev.y)
      if (pt && st.selAnchor) {
        if (st.selSingle && sameTextPoint(pt, st.selAnchor)) {
          // #t202h 触屏长按后拖回锚点同点:恢复单簇选区(不得清空;鼠标路径 selSingle=null 走原逻辑)。
          st.selFocus = st.selSingle
          this.setSelection(st.selAnchor, st.selSingle)
        } else {
          st.selFocus = pt
          // 实时跟手:空选区(同点)时 setSelection 返回 false,保留旧选区不清空。
          this.setSelection(st.selAnchor, pt)
        }
      }
      // 映射失败(如拖出正文区):保持上次 focus 与旧选区,不滚动不惯性。
      return
    }
    const now = performance.now()
    st.samples.push({ t: now, y: ev.y })
    while (st.samples.length > 1 && now - st.samples[0].t > SAMPLE_WINDOW_MS) st.samples.shift()
    const dx = ev.x - st.startX
    const dy = ev.y - st.startY
    if (!st.dragging) {
      if (Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX) {
        st.moved = true
        // #t202h 阻断2:拖动态势确立(位移超 8px 拖阈值)→ 立即取消未触发的长按候选并清定时器,
        // 消除「8px 拖阈值 < 10px 长按容差」窗口:9px 竖拖后停住不再被长按定时器打断滚动。
        if (st.touchSel && !st.touchSel.fired) {
          st.touchSel = null
          this.clearLongPressTimer()
        }
      }
      if (Math.abs(dy) <= DRAG_THRESHOLD_PX) return // 未过垂直阈值:不开始拖动
      st.dragging = true
    }
    // 拖动:内容跟手(手指上移 → y 减小 → scrollTop 增大),钳制在 [0, maxScrollTop()]。
    const next = clampOffsetLocal(st.startScrollTop + (st.startY - ev.y), this.maxScrollTop())
    if (next !== this.scrollTop) {
      const delta = next - this.scrollTop
      this.loadIntent = delta > 0 ? 'next' : 'prev'
      this.scrollTop = next
      this.afterScrollChanged()
      this.autoScrollCtl.notifyManualScroll()
    }
  }

  /** #200b2 抬起:拖动过→按样本估速进入惯性(绝不触发动作);位移≤8px→九宫格点按;否则只清状态。
   * #202a:拖选手势抬起——非空提交保留(不触 tap/惯性),空(同点)清空;
   * 其余任何点按消费(tap)先清旧选区再走既有逻辑。
   * #t202h:抬起即清长按定时器;手柄拖动抬起→结束拖动保留选区(绝不触发 tap/惯性/长按)。 */
  private onPointerUp(ev: { x: number; y: number; pointerId: number }): void {
    const st = this.pointerState
    if (!st || ev.pointerId !== st.pointerId) return
    this.pointerState = null
    // #t202h 抬起:清长按定时器(候选未触发 = 普通点按/拖动路径;已触发 = 选区提交路径)。
    this.clearLongPressTimer()
    // #t202h 手柄拖动抬起:结束拖动并保留选区;不触发 tap/惯性/长按。
    if (st.handle) {
      this.env?.requestFrame()
      return
    }
    if (st.selecting && st.moved) {
      // #202a 拖选结果:最终 focus 与起点不同 → 提交保留;同点 → 清空。绝不触发 tap/惯性。
      if (st.selFocus && st.selAnchor && !sameTextPoint(st.selFocus, st.selAnchor)) {
        this.setSelection(st.selAnchor, st.selFocus)
      } else {
        this.clearSelection()
      }
      this.env?.requestFrame()
      return
    }
    if (st.dragging) {
      // 手指上拖 → dragVelocity 为负 → 惯性速度取反为正(向下滚)。
      const velocity = clampVelocity(-dragVelocity(st.samples))
      const max = this.maxScrollTop()
      if (Math.abs(velocity) >= SCROLL.MIN_FLING && max > 0) {
        this.inertia = { offset: this.scrollTop, velocity }
      }
      this.env?.requestFrame()
      return
    }
    if (st.moved) return // 位移>8px(如纯水平划动):只清状态,不触发点按
    // #202a 点按消费(纯点击/触摸点按)先清旧选区,再走既有 tap 逻辑。
    this.clearSelection()
    // #200b4 加载行点按命中:loading 行消费点按;failed 行消费点按并重试该方向;
    // 两者都不走九宫格点按动作;未命中才落回下面的九宫格逻辑。
    const hitRow = this.hitLoadRow(ev.x, ev.y)
    if (hitRow) {
      if (hitRow.status === 'failed' && this.session) {
        const idx = hitRow.kind === 'next' ? this.session.retryNext() : this.session.retryPrevious()
        if (idx !== null) {
          this.loadIntent = hitRow.kind
          this.trackLoad(idx, hitRow.kind)
        }
        this.refreshLoadRows()
        this.env?.requestFrame()
      }
      return
    }
    if (this.laidW > 0 && this.laidH > 0) {
      const index = tapZoneIndex(ev.x / this.laidW, ev.y / this.laidH)
      const code = this.tapZonesValue[index] ?? -1
      this.options.onTapAction?.(code)
    }
  }

  /** #200b2 键盘:Arrow 1/10 屏、Page/空格整屏、Home/End;先通知自动滚动并清惯性再滚。
   * #202a:Escape 清除选区(无选区 no-op)。 */
  private onKeyDown(ev: { key: string; shiftKey?: boolean }): void {
    switch (ev.key) {
      case 'Escape':
        // #202a Esc 清除选区;onInputPrevent 只在选区非空时 preventDefault。
        this.clearSelection()
        return
      case 'ArrowDown':
        this.autoScrollCtl.notifyManualScroll()
        this.inertia = null
        this.moveBy(smallScrollStep(this.laidH))
        return
      case 'ArrowUp':
        this.autoScrollCtl.notifyManualScroll()
        this.inertia = null
        this.moveBy(-smallScrollStep(this.laidH))
        return
      case 'PageDown':
      case ' ':
        if (ev.key === ' ' && ev.shiftKey) this.previousScreen()
        else this.nextScreen()
        return
      case 'PageUp':
        this.previousScreen()
        return
      case 'Home':
        this.autoScrollCtl.notifyManualScroll()
        this.inertia = null
        this.scrollToStart()
        return
      case 'End':
        this.autoScrollCtl.notifyManualScroll()
        this.inertia = null
        this.scrollToEnd()
        return
      default:
        return
    }
  }

  /** 惯性推进一帧(draw 内调用):按 dtMs 走 ui-scroll 物理,settled 后清状态。 */
  private stepInertiaFrame(dtMs: number): void {
    if (!this.inertia) return
    const result = stepInertia(this.inertia, this.maxScrollTop(), dtMs)
    this.inertia = result.settled ? null : result.state
    const next = clampOffsetLocal(result.state.offset, this.maxScrollTop())
    if (next !== this.scrollTop) {
      const delta = next - this.scrollTop
      if (delta !== 0) this.loadIntent = delta > 0 ? 'next' : 'prev'
      this.scrollTop = next
      this.afterScrollChanged() // 自带 requestFrame;惯性期间由 isAnimating 维持帧循环
    }
  }

  /** #200b2 整屏下翻(手动滚动语义:通知自动滚动+清惯性);夹具与点按动作码 1 共用。 */
  nextScreen(): void {
    this.autoScrollCtl.notifyManualScroll()
    this.inertia = null
    this.moveBy(this.laidH)
  }

  /** #200b2 整屏上翻(手动滚动语义:通知自动滚动+清惯性);夹具与点按动作码 2 共用。 */
  previousScreen(): void {
    this.autoScrollCtl.notifyManualScroll()
    this.inertia = null
    this.moveBy(-this.laidH)
  }

  /** #200b2 更新九宫格:sanitize 后整体替换副本(不改旧数组引用);未就绪/无 session 时同样安全。 */
  setTapZones(zones: number[]): void {
    this.tapZonesValue = sanitizeTapZones(zones).zones
  }

  // ---------- 对外动作(夹具调用;resolve 由夹具负责等加载与绘制) ----------

  setSettings(partial: Partial<ReaderSettings>): void {
    const before = this.settings
    const next = { ...before, ...partial }
    // #201b5 页面字段净化:传入值越界钳制;缺省分量保持当前值(不回落默认)。
    next.padding = normalizeScenePadding(next.padding, before.padding ?? DEFAULT_SCENE_PADDING)
    next.readerBrightness = normalizeReaderBrightness(next.readerBrightness, DEFAULT_READER_BRIGHTNESS)
    this.settings = next
    // #201b5-fix:快路径只在「没有任何字段变化、或仅 readerBrightness 变化」时生效——亮度是纯
    // 覆盖层字段,不影响布局;其它任何字段(fontSize/lineSpacing/paragraphSpacing/letterSpacing/
    // indent/align/titleMode/titleSize/compressPunctuation/kinsoku/padding 等)变化都必须走保锚
    // 重排,否则 contentHeight/锚点/reader.layout 不更新(旧实现只比 padding,字号/字距等变化被
    // 错误跳过重排,reader-scene-core、reader-settings-layout、typography-gpu 因此失败)。
    const paddingChanged =
      next.padding.left !== before.padding?.left || next.padding.right !== before.padding?.right
    let layoutFieldChanged = false
    for (const key of Object.keys(next) as Array<keyof ReaderSettings>) {
      if (key === 'padding' || key === 'readerBrightness') continue
      if (!Object.is(next[key], before[key])) {
        layoutFieldChanged = true
        break
      }
    }
    if (!paddingChanged && !layoutFieldChanged) {
      // 仅亮度(或无字段)变化:只请求重绘,不保锚重排——内容/锚点不动。
      this.env?.requestFrame()
      return
    }
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.syncAnchorProtection()
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  /**
   * #204a 动态更新拼音表:归一为普通新对象后走现有 setSettings({pinyinMap}) 的保锚重排路径。
   * pinyinVisible 仍等于 settings.showPinyin(由注音开关控制,与表是否为空无关)。
   * 未挂载实例(session/env 为 null)上调用安全:重排对空章集合是空操作。
   */
  setPinyinMap(map: Record<string, string> | null | undefined): void {
    this.setSettings({ pinyinMap: normalizePinyinMap(map) })
  }

  /**
   * #201b2 主题切换(paper=纸色/text=字色,RGBA 0..255):与当前主题相同(逐分量)即 no-op;
   * 否则按 setSettings 同款保锚重排路径:先存视口锚点几何 → 更新 this.theme →
   * relayoutAll(rebuildAtlas 用新 text 色重建字形图集)→ restoreAfterRelayout 精确回位 +
   * syncAnchorProtection + notifyReadingProgress + requestFrame。传入数组被复制持有,不改引用。
   */
  setReaderTheme(theme: { paper: RGBA; text: RGBA }): void {
    if (sameRGBA(this.theme.paper, theme.paper) && sameRGBA(this.theme.text, theme.text)) return
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.theme = { paper: [...theme.paper] as RGBA, text: [...theme.text] as RGBA }
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.syncAnchorProtection()
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  /**
   * #201b3a 字型切换(sans=黑体/serif=宋体):与当前模式一致且基础栈未变 → no-op;
   * 否则更新 settings.fontMode 与 FontManager 基础栈,并走 setSettings/setReaderTheme
   * 同款保锚重排路径(字宽变化,必须重排+重建字形图集)。自定义族(已加载时)仍优先于
   * 基础栈(旧 App 语义:自定义字体优先),不改变 customFamily。
   */
  setReaderFontMode(mode: ReaderFontMode): void {
    const nextStack = mode === 'serif' ? SERIF_FONT_STACK : SYSTEM_FONT_STACK
    const currentStack = this.fonts.getBaseStack()
    const stackChanged =
      nextStack.length !== currentStack.length || nextStack.some((f, i) => f !== currentStack[i])
    const currentMode: ReaderFontMode = this.settings.fontMode === 'serif' ? 'serif' : 'sans'
    if (currentMode === mode && !stackChanged) return
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.settings = { ...this.settings, fontMode: mode }
    this.fonts.setBaseStack(nextStack)
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.syncAnchorProtection()
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  /**
   * #201b3a 应用自定义字体(id/family/dataBase64):base64→ArrayBuffer→FontFace 注册
   * (按 family 缓存已加载;与当前相同且已加载 → no-op 但返回 true)。成功后设置
   * customFamily/customId 并保锚重排(字宽变化,必须重排+重建图集);失败返回 false
   * 且不改当前字体(面板负责回退默认字体并提示)。
   */
  async setReaderCustomFont(id: string, family: string, dataBase64: string): Promise<boolean> {
    if (!id || !family || typeof dataBase64 !== 'string' || dataBase64 === '') return false
    // #201b3a-fix 请求代次:入口即递增——并发调用只允许最后一次生效;清除/作废入口
    // 递增后,在飞加载完成时按代次丢弃。
    const seq = ++this.fontRequestSeq
    if (this.fontCustomId === id && this.fonts.getCustomFamily() === family && this.fonts.isCustomLoaded(family)) {
      return true
    }
    if (!this.fonts.isCustomLoaded(family)) {
      let data: ArrayBuffer
      try {
        const bin = atob(dataBase64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        data = bytes.buffer
      } catch {
        return false
      }
      const ok = await this.fonts.loadCustomFontData(family, data)
      // #201b3a-fix 代次校验:await 期间被清除(切字型/删除/切作用域)或被更新的
      // setReaderCustomFont 取代 → 不写回状态、不重排(已注册进 document.fonts 的字形不受影响)。
      if (seq !== this.fontRequestSeq) return false
      if (!ok) return false
    }
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.fonts.setCustomFamily(family)
    this.fontCustomId = id
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.syncAnchorProtection()
    this.notifyReadingProgress()
    this.env?.requestFrame()
    return true
  }

  /**
   * #201b3a 清除自定义字体:customFamily/customId 置 null;之前有自定义才走保锚重排
   * (回到基础栈),从无自定义 → no-op。面板关闭后不自动清除(已加载字体继续生效)。
   */
  clearReaderCustomFont(): void {
    // #201b3a-fix 先作废再判断:即使当前没有已应用字体,也要使在飞加载失效
    // (旧 FontFace 加载完成后不得把已清除/已删除的字体写回场景)。
    this.fontRequestSeq++
    const had = this.fonts.getCustomFamily() !== null || this.fontCustomId !== null
    if (!had) return
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.fonts.setCustomFamily(null)
    this.fontCustomId = null
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.syncAnchorProtection()
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  scrollBy(deltaY: number): void {
    this.inertia = null
    this.moveBy(deltaY)
  }

  scrollToStart(): void {
    this.inertia = null
    this.loadIntent = 'prev'
    this.scrollTop = 0
    this.afterScrollChanged()
  }

  scrollToEnd(): void {
    this.inertia = null
    this.loadIntent = 'next'
    this.scrollTop = this.maxScrollTop()
    this.afterScrollChanged()
  }

  scrollToAnchor(anchor: ParagraphAnchor): void {
    this.inertia = null
    const before = this.scrollTop
    this.scrollToAnchorSync(anchor)
    // 锚点跳转也有方向:按实际滚动增量定意图,triggerLoads 只触发该侧。
    this.loadIntent = this.scrollTop > before ? 'next' : this.scrollTop < before ? 'prev' : this.loadIntent
    this.syncAnchorProtection()
    this.maybeExpand()
    this.triggerLoads()
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  /**
   * #200b3 章节切换:按阅读顺序打开目标章(新窗口、回章首或给定锚点)。
   * 入口校验通过后取并发去重号;并发调用只有最新一次可落地;目标章加载失败/返回空时
   * 保持旧 chapter/window/scrollTop 原样并返回 false。失败切换不动 chapterEpoch:
   * 旧会话在飞加载照常应用(phase 复位),不被一次失败作废。切换成功后旧会话在飞加载
   * 按会话引用+epoch 陈旧忽略,不会污染新会话;成功后自动滚动回 idle,强制重发一次进度。
   */
  async openChapter(index: number, target?: ParagraphAnchor | null): Promise<boolean> {
    const parsed = Number(index)
    if (!Number.isFinite(parsed)) return false
    const idx = Math.trunc(parsed)
    if (!this.options.order.includes(idx)) return false
    // #200b3 返工:入口只取并发去重号,不动 chapterEpoch——失败的切换不得作废
    // 旧会话在飞 trackLoad 的返回结果(否则其被陈旧丢弃、phase 永久卡 loading)。
    const seq = ++this.openChapterSeq
    let ch: ScrollChapter | null
    try {
      ch = await this.options.loadChapter(idx)
    } catch {
      ch = null
    }
    // 加载失败:未发起切换的破坏性清理,旧状态原样保留。
    if (!ch) return false
    // 并发/卸载保护:已有更新的 openChapter 或 unmount 发生过,本次不落地。
    if (seq !== this.openChapterSeq) return false
    // 停止自动滚动并清交互状态;旧会话在飞加载保留跟踪,其完成被 trackLoad 的陈旧检查忽略。
    this.stopAutoScrollTimer()
    if (this.autoScrollCtl.status !== 'idle') this.autoScrollCtl.stop()
    this.inertia = null
    this.pointerState = null
    // #t202h-fix:切章清理未触发的长按定时器(定时器身份守卫下,旧回调既不会清掉
    // 新定时器,也不会在新会话上触发)。
    this.clearLongPressTimer()
    this.pendingClampRestore = null
    this.loadIntent = null
    this.scrollTop = 0
    // 成功替换 session 时才作废旧会话在飞加载(epoch 自增 + session 引用更换双保险)。
    this.chapterEpoch++
    this.session = createScrollSession({
      order: this.options.order,
      startChapter: idx,
      chapter: ch,
      screensBeforeRequest: this.options.screensBeforeRequest ?? 2,
      maxChapters: this.options.maxChapters,
      maxChars: this.options.maxChars,
    })
    this.chaptersMap.clear()
    this.blockTops.clear()
    // #t203b 手动切章:清除非目标章的旧搜索高亮(jumpToSearchHit 在切换成功后才设置高亮,不受影响)。
    if (this.searchHighlight && this.searchHighlight.chapterIndex !== idx) this.searchHighlight = null
    // #t203d1 手动切章:清除旧章朗读高亮(不让旧偏移落到新章;朗读条由 shell 停止)。
    if (this.speechHighlight && this.speechHighlight.chapterIndex !== idx) this.speechHighlight = null
    this.orderCache = []
    this.syncOrder()
    this.initChapter(ch)
    this.relayoutAll()
    this.scrollTop = 0
    if (target) {
      const ci = Number(target.chapterIndex)
      const pi = Number(target.paragraphIndex)
      const co = Number(target.charOffset)
      if (Number.isFinite(ci) && Math.trunc(ci) === idx && Number.isFinite(pi) && Number.isFinite(co)) {
        this.scrollToAnchorSync({ chapterIndex: Math.trunc(ci), paragraphIndex: Math.trunc(pi), charOffset: Math.trunc(co) })
      }
    }
    this.scrollTop = clampOffsetLocal(this.scrollTop, this.maxScrollTop())
    this.syncAnchorProtection()
    this.notifyReadingProgress(true)
    this.env?.requestFrame()
    return true
  }

  /** #200b3 同步取当前视口锚点(副本);未就绪或无布局时返回 null。 */
  currentAnchor(): ParagraphAnchor | null {
    if (!this.ready || !this.session) return null
    const anchor = this.deriveViewportAnchor()
    return anchor ? { ...anchor } : null
  }

  // ---------- 自动滚动(#200b1) ----------

  /** 开始自动滚动;给了有限 seconds 先改间隔。轮询定时器按需启动。 */
  startAutoScroll(seconds?: number): void {
    if (seconds !== undefined && Number.isFinite(seconds)) this.autoScrollCtl.setSeconds(seconds)
    this.autoScrollCtl.start()
    // start() 清空原因后,按当前 session 的 loading/failed 状态重新同步。
    this.syncAutoScrollLoadReasons()
    this.startAutoScrollTimer()
    this.env?.requestFrame()
  }

  /** 停止自动滚动并清理定时器;controller.stop 清空状态与提示(回到 idle)。 */
  stopAutoScroll(): void {
    this.stopAutoScrollTimer()
    this.autoScrollCtl.stop()
    this.env?.requestFrame()
  }

  /** 用户暂停(原因清空也不自动恢复,需 resume)。 */
  pauseAutoScroll(): void {
    this.autoScrollCtl.pause()
    this.env?.requestFrame()
  }

  /** 用户继续:清用户暂停;还有自动原因时保持暂停。 */
  resumeAutoScroll(): void {
    this.autoScrollCtl.resume()
    this.ensureAutoScrollTimer()
    this.env?.requestFrame()
  }

  /** 改滚动间隔;运行中 controller 会立即按新间隔重新计时。 */
  setAutoScrollSeconds(seconds: number): void {
    this.autoScrollCtl.setSeconds(seconds)
    this.env?.requestFrame()
  }

  /** 宿主外部暂停原因(chrome/toc/settings/hidden/tts 等)增删;未知原因运行时忽略。 */
  setAutoScrollPause(reason: AutoScrollPauseReason, paused: boolean): void {
    if (paused) this.autoScrollCtl.addPauseReason(reason)
    else this.autoScrollCtl.removePauseReason(reason)
    this.env?.requestFrame()
  }

  /** 自动滚动状态快照(供 statePublic/宿主/验收)。 */
  autoScrollState(): ReaderAutoScrollStateView {
    const c = this.autoScrollCtl
    return {
      status: c.status,
      seconds: c.seconds,
      label: c.label,
      pauseLabel: c.pauseLabel,
      notice: c.notice,
      pausedReasons: c.pausedReasons,
    }
  }

  /** 等待本轮触发的章节加载全部落定(链式加载会再触发,循环到静默),再等一帧绘制完成。 */
  async flush(): Promise<void> {
    let guard = 0
    while (this.inflight.size > 0 && guard++ < 100) {
      await Promise.allSettled([...this.inflight])
      this.triggerLoads()
    }
    this.env?.requestFrame()
    await nextFrame()
    await nextFrame()
  }

  /** 宿主尺寸变化后 draw 内重排;夹具轮询此函数确认新布局已生效。 */
  laidSizeMatches(w: number, h: number): boolean {
    return this.laidW === w && this.laidH === h
  }

  statePublic(): ReaderSceneStateView {
    const snap = this.session ? this.session.snapshot() : null
    const chapters = snap?.chapters ?? []
    const anchor = this.ready ? this.deriveViewportAnchor() : null
    const ay = anchor ? this.anchorContentY(anchor) : null
    const anchorChapter = anchor ? this.chaptersMap.get(anchor.chapterIndex) : undefined
    // #201b4 首章布局事实:orderCache 中第一个有 layout 的章(通常起始章)。
    let firstLayout: TextLayoutResult | null = null
    for (const idx of this.orderCache) {
      const cs = this.chaptersMap.get(idx)
      if (cs?.layout) {
        firstLayout = cs.layout
        break
      }
    }
    return {
      renderer: 'webgl2',
      ready: this.ready,
      chapterIndexes: chapters.map((c) => c.index),
      start: snap?.start ?? -1,
      end: snap?.end ?? -1,
      anchor,
      anchorViewportY: ay !== null && ay !== undefined ? ay - this.scrollTop : null,
      scrollTop: this.scrollTop,
      viewportHeight: this.laidH,
      contentHeight: this.contentHeightValue,
      maxScrollTop: this.maxScrollTop(),
      paragraphWindow: anchorChapter?.window ? { ...anchorChapter.window } : null,
      chapterGeometry: chapters.map((ch) => {
        const cs = this.chaptersMap.get(ch.index)
        const blockTop = this.blockTops.get(ch.index) ?? 0
        const h = cs?.layout?.height ?? 0
        return {
          index: ch.index,
          title: ch.title,
          titleTop: blockTop - this.scrollTop,
          contentBottom: blockTop + h - this.scrollTop,
        }
      }),
      pinyinVisible: this.settings.showPinyin,
      autoScroll: this.autoScrollState(),
      tapZones: [...this.tapZonesValue],
      theme: { paper: [...this.theme.paper] as RGBA, text: [...this.theme.text] as RGBA },
      font: {
        mode: this.settings.fontMode === 'serif' ? 'serif' : 'sans',
        customId: this.fontCustomId,
        customFamily: this.fonts.getCustomFamily(),
        stack: this.fonts.stack(),
      },
      layout: {
        letterSpacing: this.settings.letterSpacing,
        indent: this.settings.indent,
        align: this.settings.align,
        titleMode: this.settings.titleMode,
        titleSize: this.settings.titleSize,
        compressPunctuation: this.settings.compressPunctuation,
        kinsoku: this.settings.kinsoku,
        titleVisible: firstLayout ? firstLayout.lines.some((ln) => ln.paragraphIndex === -1) : false,
        firstChapterLines: firstLayout ? firstLayout.lines.length : 0,
        // #201b5 页面视图:边距副本 + 当前版心宽(窄视口时 <760,供 E2E/单测断言)。
        padding: { ...(this.settings.padding ?? DEFAULT_SCENE_PADDING) },
        contentWidth: this.contentWidth(),
      },
      readerBrightness: this.settings.readerBrightness ?? DEFAULT_READER_BRIGHTNESS,
      loadRows: this.ready ? this.loadRowViews() : [],
      selection: this.selectionView(),
      searchHighlight: this.searchHighlightView(),
      speechHighlight: this.speechHighlightView(),
    }
  }

  /**
   * #200b3 阅读进度通知:ready 且有 session 才发;按锚点三元组去重(force 忽略去重强制发)。
   * 载荷 anchor 为副本,标题/偏移/长度取当前 session 与布局;宿主回调异常吞掉,
   * 不打断滚动/加载/绘制主流程。
   */
  private notifyReadingProgress(force = false): void {
    if (!this.ready || !this.session) return
    const anchor = this.deriveViewportAnchor()
    if (!anchor) return
    const key = `${anchor.chapterIndex}:${anchor.paragraphIndex}:${anchor.charOffset}`
    if (!force && key === this.lastProgressKey) return
    this.lastProgressKey = key
    const cb = this.options.onReadingProgress
    if (!cb) return
    try {
      cb({
        anchor: { ...anchor },
        chapterTitle: this.chaptersMap.get(anchor.chapterIndex)?.chapter.title ?? '',
        chapterOffset: this.session.chapterOffsetOf(anchor),
        chapterLength: this.session.chapterLengthOf(anchor.chapterIndex),
      })
    } catch {
      // 宿主回调异常吞掉:进度通知不得中断滚动/加载/绘制。
    }
  }

  // ---------- 内部:布局与几何 ----------

  private contentWidth(): number {
    return contentWidthFor(this.laidW, this.settings.padding ?? DEFAULT_SCENE_PADDING)
  }

  private originX(): number {
    return (this.laidW - this.contentWidth()) / 2
  }

  private maxScrollTop(): number {
    return Math.max(0, this.contentHeightValue - (this.laidH || 0))
  }

  private pinyinMapForLayout(): ReadonlyMap<string, string> | null {
    const s = this.settings
    if (!s.showPinyin || !s.pinyinMap) return null
    if (this.pinyinCacheSrc !== s.pinyinMap || !this.pinyinCache) {
      this.pinyinCache = new Map(Object.entries(s.pinyinMap))
      this.pinyinCacheSrc = s.pinyinMap
    }
    return this.pinyinCache
  }

  private baseLayoutOpts() {
    const s = this.settings
    return {
      width: this.contentWidth(),
      fontSize: s.fontSize,
      lineHeight: s.lineHeight,
      paragraphSpacing: s.paragraphSpacing,
      // #201b4 排版设置全部透传 layoutText(indent 的 0/2 换算已在壳层 onApply 边界完成)。
      letterSpacing: s.letterSpacing,
      indent: s.indent,
      align: s.align,
      titleMode: s.titleMode,
      titleSize: s.titleSize,
      compressPunctuation: s.compressPunctuation,
      kinsoku: s.kinsoku,
      pinyinMap: this.pinyinMapForLayout(),
      pinyinFontSizeRatio: s.pinyinFontSizeRatio,
      shaper: this.fonts,
    }
  }

  private syncOrder(): void {
    this.orderCache = this.session ? this.session.snapshot().chapters.map((c) => c.index) : []
  }

  private initChapter(ch: ScrollChapter): void {
    const paragraphs = buildScrollParagraphs(ch.text)
    const count = paragraphs.length
    const isStart = ch.index === this.options.startChapter
    const anchorPara =
      isStart && this.options.anchor ? this.options.anchor.paragraphIndex : undefined
    this.chaptersMap.set(ch.index, {
      chapter: ch,
      paragraphs,
      window: initialParagraphWindow(count, anchorPara),
      layout: null,
      geom: null,
    })
  }

  private relayoutChapterLayout(cs: ChapterRuntime): void {
    const windowText = cs.paragraphs
      .slice(cs.window.start, cs.window.end)
      .map((p) => p.text)
      .join('\n')
    cs.layout = layoutText(windowText, { ...this.baseLayoutOpts(), title: cs.chapter.title })
  }

  private relayoutAll(): void {
    // #200b4 行状态/文本随快照刷新(幂等;在 computeGeometry 之前,几何要用行带高)。
    this.syncLoadRowLayouts()
    for (const idx of this.orderCache) {
      const cs = this.chaptersMap.get(idx)
      if (!cs) continue
      this.relayoutChapterLayout(cs)
    }
    this.computeGeometry()
    this.rebuildAnchorGeoms()
    if (this.env) this.rebuildAtlas(this.env)
  }

  private computeGeometry(): void {
    const G = interChapterGapPx(this.laidH || 800)
    this.gapPx = G
    // #200b4 加载行不入章间:prev 行带放在首章之前(所有 blockTops 整体下移),
    // next 行带放在末章之后(contentHeight 加上带高)。
    const prevBand = this.loadRowPrev ? this.loadRowPrev.bandHeight : 0
    const nextBand = this.loadRowNext ? this.loadRowNext.bandHeight : 0
    this.blockTops = new Map()
    let top = prevBand
    for (const idx of this.orderCache) {
      const cs = this.chaptersMap.get(idx)
      this.blockTops.set(idx, top)
      top += (cs?.layout?.height ?? 0) + G
    }
    const last = this.orderCache[this.orderCache.length - 1]
    const lastBottom =
      last === undefined ? 0 : (this.blockTops.get(last) ?? 0) + (this.chaptersMap.get(last)?.layout?.height ?? 0)
    this.contentHeightValue = lastBottom + nextBand
  }

  private rebuildAnchorGeoms(): void {
    for (const [idx, cs] of this.chaptersMap) {
      const layout = cs.layout
      if (!layout) {
        cs.geom = null
        continue
      }
      const blockTop = this.blockTops.get(idx) ?? 0
      const paragraphs: AnchorParagraphGeom[] = []
      for (const p of layout.paragraphs) {
        if (p.index < 0) continue
        const paraIdx = cs.window.start + p.index
        const paraText = cs.paragraphs[paraIdx]?.text ?? ''
        const lines: AnchorLineGeom[] = []
        for (let li = p.firstLineIndex; li <= p.lastLineIndex; li++) {
          const line = layout.lines[li]
          if (!line || line.blank) continue
          let firstOffset = 0
          for (const cl of line.clusters) {
            if (cl.text.trim() !== '') {
              firstOffset = cl.offset - p.start
              break
            }
          }
          lines.push({ top: line.top, bottom: line.top + line.height, firstOffset })
        }
        paragraphs.push({ paragraphIndex: paraIdx, firstOffset: 0, lastOffset: paraText.length, lines })
      }
      let titleBottom = blockTop
      for (const line of layout.lines) {
        if (line.paragraphIndex === -1) {
          titleBottom = blockTop + line.top + line.height
          break
        }
      }
      cs.geom = { index: idx, blockTop, titleBottom, contentBottom: blockTop + layout.height, paragraphs }
    }
  }

  private anchorGeoms(): AnchorChapterGeom[] {
    const out: AnchorChapterGeom[] = []
    for (const idx of this.orderCache) {
      const geom = this.chaptersMap.get(idx)?.geom
      if (geom) out.push(geom)
    }
    return out
  }

  private deriveViewportAnchor(): ParagraphAnchor | null {
    const geoms = this.anchorGeoms()
    if (!geoms.length) return null
    return mapViewportYToAnchor(geoms, this.scrollTop)
  }

  private anchorContentY(anchor: ParagraphAnchor): number | null {
    return anchorYOf(this.anchorGeoms(), anchor)
  }

  /** 重排后回位:锚点章仍在则按几何差精确补偿;否则只钳制(锚点章被裁的边角情形)。 */
  private restoreAfterRelayout(anchorBefore: ParagraphAnchor | null, yBefore: number | null): void {
    if (anchorBefore && yBefore !== null && this.chaptersMap.has(anchorBefore.chapterIndex)) {
      const yAfter = this.anchorContentY(anchorBefore)
      if (yAfter !== null) {
        this.scrollTop = compensateScrollTop(this.scrollTop, yBefore, yAfter, this.maxScrollTop())
        return
      }
    }
    this.scrollTop = clampOffsetLocal(this.scrollTop, this.maxScrollTop())
  }

  /**
   * 把视口锚点所在章上报给会话做「裁剪保护」(修复卡 spec194-t200a-fix 阻断 2):
   * 裁剪永不裁读者当前所在章。锚点章变化后若窗口仍超上限,会话会从章数多的一侧
   * 回收裁剪并返回被裁的章;这里把它们从 chaptersMap 移除,并按与章节插入一致的
   * 记账(锚点内容坐标差)重新定位,视口不跳。
   */
  private syncAnchorProtection(): void {
    if (!this.session) return
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    const trim = this.session.setAnchorChapter(anchorBefore ? anchorBefore.chapterIndex : null)
    if (!trim || (trim.droppedStart.length === 0 && trim.droppedEnd.length === 0)) return
    for (const idx of trim.droppedStart) this.chaptersMap.delete(idx)
    for (const idx of trim.droppedEnd) this.chaptersMap.delete(idx)
    this.syncOrder()
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  private handleHostResize(env: SceneEnv): void {
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.laidW = env.width
    this.laidH = env.height
    this.laidDpr = env.dpr
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    this.syncAnchorProtection()
    this.notifyReadingProgress()
    env.requestFrame()
  }

  private rebuildAtlas(env: SceneEnv): void {
    const requests: Array<{ cluster: string; fontSize: number }> = []
    for (const idx of this.orderCache) {
      const cs = this.chaptersMap.get(idx)
      if (!cs?.layout) continue
      for (const line of cs.layout.lines) {
        if (line.blank) continue
        for (const cl of line.clusters) {
          if (cl.text.trim() !== '') requests.push({ cluster: cl.text, fontSize: line.fontSize })
          if (cl.pinyin) requests.push({ cluster: cl.pinyin.text, fontSize: cl.pinyin.fontSize })
        }
      }
    }
    // #200b4 加载行文本也入图集(与正文同 cluster/字号口径)。
    for (const { runtime } of this.loadRowGeoms()) {
      for (const line of runtime.layout.lines) {
        if (line.blank) continue
        for (const cl of line.clusters) {
          if (cl.text.trim() !== '') requests.push({ cluster: cl.text, fontSize: line.fontSize })
          if (cl.pinyin) requests.push({ cluster: cl.pinyin.text, fontSize: cl.pinyin.fontSize })
        }
      }
    }
    const oldKey = this.entry?.key ?? null
    this.build = this.atlas.build(requests, this.fonts, cssColor(this.theme.text), glyphScaleForDpr(env.dpr), env.maxTextureSize)
    this.entry = env.cache.putCanvas(this.build.key, this.build.canvas)
    if (oldKey && oldKey !== this.build.key) env.cache.remove(oldKey)
  }

  // ---------- 内部:滚动行为 ----------

  /** 相对滚动:被端点钳制时记录锚点的钳制前视口位置,供章节插入后复原(见 pendingClampRestore)。 */
  private moveBy(deltaY: number): void {
    if (deltaY !== 0) this.loadIntent = deltaY > 0 ? 'next' : 'prev'
    const requested = this.scrollTop + deltaY
    const clamped = clampOffsetLocal(requested, this.maxScrollTop())
    if (clamped !== requested) {
      const anchor = this.deriveViewportAnchor()
      const y = anchor ? this.anchorContentY(anchor) : null
      this.pendingClampRestore = anchor && y !== null ? { anchor, viewportY: y - this.scrollTop } : null
    } else {
      this.pendingClampRestore = null
    }
    this.scrollTop = clamped
    this.afterScrollChanged()
  }

  private afterScrollChanged(): void {
    this.maybeExpand()
    this.syncAnchorProtection()
    const started = this.triggerLoads()
    if (!started) this.pendingClampRestore = null
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  private scrollToAnchorSync(anchor: ParagraphAnchor): void {
    this.ensureAnchorWindow(anchor)
    // 目标锚点接近窗口缘时先扩窗:否则窗口内容不足以把锚点顶到视口顶,定位会被
    // maxScrollTop 钳制,锚点沉到视口中段(卡验收:扩窗后锚点仍在视口顶)。
    this.expandForTargetAnchor(anchor)
    const y = this.anchorContentY(anchor)
    this.scrollTop = clampOffsetLocal(y ?? this.scrollTop, this.maxScrollTop())
  }

  /** 为目标锚点扩窗(与 maybeExpand 同一边缘判据);此时尚未滚动,无需位置补偿。 */
  private expandForTargetAnchor(anchor: ParagraphAnchor): void {
    const cs = this.chaptersMap.get(anchor.chapterIndex)
    if (!cs?.layout) return
    const count = cs.paragraphs.length
    const edge = nearParagraphEdge(cs.window, anchor.paragraphIndex, count, PARAGRAPH_MARGIN)
    if (!edge) return
    const expanded = expandParagraphWindow(cs.window, count, edge, PARAGRAPH_STEP)
    if (!expanded) return
    cs.window = expanded
    this.relayoutChapterLayout(cs)
    this.computeGeometry()
    this.rebuildAnchorGeoms()
    if (this.env) this.rebuildAtlas(this.env)
  }

  private ensureAnchorWindow(anchor: ParagraphAnchor): void {
    const cs = this.chaptersMap.get(anchor.chapterIndex)
    if (!cs) return
    const count = cs.paragraphs.length
    const inWin = anchor.paragraphIndex >= cs.window.start && anchor.paragraphIndex < cs.window.end
    if (inWin) return
    cs.window = ensureParagraphVisible(cs.window, count, anchor.paragraphIndex)
    this.relayoutChapterLayout(cs)
    this.computeGeometry()
    this.rebuildAnchorGeoms()
    if (this.env) this.rebuildAtlas(this.env)
  }

  /** 视口锚点接近段落窗边缘(12 段内)时按 80 段步进扩窗,并保位。 */
  private maybeExpand(): void {
    const anchor = this.deriveViewportAnchor()
    if (!anchor) return
    const cs = this.chaptersMap.get(anchor.chapterIndex)
    if (!cs?.layout) return
    const count = cs.paragraphs.length
    const edge = nearParagraphEdge(cs.window, anchor.paragraphIndex, count, PARAGRAPH_MARGIN)
    if (!edge) return
    const expanded = expandParagraphWindow(cs.window, count, edge, PARAGRAPH_STEP)
    if (!expanded) return
    const yBefore = this.anchorContentY(anchor)
    cs.window = expanded
    this.relayoutChapterLayout(cs)
    this.computeGeometry()
    this.rebuildAnchorGeoms()
    if (this.env) this.rebuildAtlas(this.env)
    if (yBefore !== null) {
      const yAfter = this.anchorContentY(anchor)
      if (yAfter !== null) {
        this.scrollTop = compensateScrollTop(this.scrollTop, yBefore, yAfter, this.maxScrollTop())
      }
    }
    this.env?.requestFrame()
  }

  private triggerLoads(): boolean {
    if (!this.session) return false
    const snap = this.session.snapshot()
    const metrics = { scrollTop: this.scrollTop, viewportHeight: this.laidH, contentHeight: this.contentHeightValue }
    // 方向触发互斥(修复卡 spec194-t200a-fix2):短章时两侧阈值同时成立,
    // 双侧触发会与 trim 交替振荡死循环;只触发当前意图方向的一侧。
    const branches = pickLoadBranches(
      this.loadIntent,
      snap.phase === 'idle' && snap.canAppend && this.session.shouldRequestNext(metrics),
      snap.prependPhase === 'idle' && snap.canPrepend && this.session.shouldRequestPrevious(metrics),
    )
    let started = false
    if (branches.next) {
      const idx = this.session.requestNext()
      if (idx !== null) {
        this.trackLoad(idx, 'next')
        started = true
      }
    }
    if (branches.prev) {
      const idx = this.session.requestPrevious()
      if (idx !== null) {
        this.trackLoad(idx, 'prev')
        started = true
      }
    }
    // #200b4 loading 行随请求出现(phase 已置 loading),立即刷新绘制。
    if (started) this.refreshLoadRows()
    return started
  }

  private trackLoad(index: number, direction: 'next' | 'prev'): void {
    // 加载开始立即同步暂停原因(loading)。
    this.syncAutoScrollLoadReasons()
    // #200b3 并发保护:捕获发送时的 session 与 epoch;结果返回时若已成功切章(openChapter)
    // 或已卸载(unmount),直接忽略,不对当前会话 append/prepend/fail,也不触发章节插入。
    // 失败的 openChapter 不动 session/epoch,其返回结果照常应用(phase 复位)。
    const sessionAtStart = this.session
    const epochAtStart = this.chapterEpoch
    const stale = () => this.session !== sessionAtStart || this.chapterEpoch !== epochAtStart
    const p: Promise<void> = (async () => {
      try {
        const ch = await this.options.loadChapter(index)
        if (stale()) return
        if (direction === 'next') {
          if (ch && this.session && this.session.appendChapter(ch)) this.onChapterInserted()
          else {
            this.session?.failNext()
            this.refreshLoadRows()
          }
        } else {
          if (ch && this.session && this.session.prependChapter(ch)) this.onChapterInserted()
          else {
            this.session?.failPrevious()
            this.refreshLoadRows()
          }
        }
      } catch {
        if (stale()) return
        if (direction === 'next') this.session?.failNext()
        else this.session?.failPrevious()
        this.refreshLoadRows()
      }
    })()
    this.inflight.add(p)
    // p 内部已捕获全部异常(不会 reject),then 后即可安全移出 inflight。
    void p.then(() => {
      this.inflight.delete(p)
      this.syncAutoScrollLoadReasons()
    })
  }

  // ---------- 内部:#200b4 加载行(加载中/失败) ----------

  /** #200b4 加载行状态签名(prev/next 的 status 拼串),refreshLoadRows 据此决定是否重排。 */
  private loadRowSignature(): string {
    return `${this.loadRowPrev ? this.loadRowPrev.status : '-'}|${this.loadRowNext ? this.loadRowNext.status : '-'}`
  }

  /**
   * #200b4 同步加载行状态:按 session 快照决定 prev/next 行是否存在(只有 loading/failed 有行,
   * idle 无行),并按当前排版参数排版/复用行文本。每次 relayoutAll 开头都会调用,幂等。
   */
  private syncLoadRowLayouts(): void {
    const snap = this.session ? this.session.snapshot() : null
    const prevStatus = snap?.prependPhase === 'loading' ? 'loading' : snap?.prependPhase === 'failed' ? 'failed' : null
    const nextStatus = snap?.phase === 'loading' ? 'loading' : snap?.phase === 'failed' ? 'failed' : null
    this.loadRowPrev = prevStatus ? this.ensureLoadRow('prev', prevStatus) : null
    this.loadRowNext = nextStatus ? this.ensureLoadRow('next', nextStatus) : null
  }

  /** #200b4 排版一条加载行(水平居中);kind+status+排版参数与现有运行时一致时直接复用。 */
  private ensureLoadRow(kind: 'prev' | 'next', status: 'loading' | 'failed'): LoadRowRuntime {
    const existing = kind === 'prev' ? this.loadRowPrev : this.loadRowNext
    const text = LOAD_ROW_TEXT[kind][status]
    const settingsKey = this.loadRowSettingsKey()
    if (existing && existing.status === status && existing.settingsKey === settingsKey) return existing
    const layout = layoutText(text, { ...this.baseLayoutOpts() })
    // 水平居中:整行平移 (内容宽 − 行宽)/2(buildTextQuads 横坐标 = originX + cluster.x)。
    const width = this.contentWidth()
    for (const line of layout.lines) {
      if (line.blank) continue
      const offset = Math.max(0, (width - line.width) / 2)
      for (const cl of line.clusters) {
        cl.x += offset
        if (cl.pinyin) cl.pinyin.x += offset
      }
    }
    return { kind, status, text, layout, bandHeight: layout.height + LOAD_ROW_PAD_PX * 2, settingsKey }
  }

  /** #200b4 影响加载行排版的参数键;任一变化都需重排行文本。 */
  private loadRowSettingsKey(): string {
    const s = this.settings
    return [
      s.fontSize,
      s.lineHeight,
      this.contentWidth(),
      s.showPinyin ? 1 : 0,
      s.pinyinFontSizeRatio,
      this.pinyinMapForLayout() ? 'p' : '-',
      // #201b4 排版字段影响加载行文本排版(都经 baseLayoutOpts),纳入缓存键防错配。
      s.letterSpacing,
      s.indent ? 1 : 0,
      s.align,
      s.titleMode,
      s.titleSize,
      s.compressPunctuation ? 1 : 0,
      s.kinsoku ? 1 : 0,
    ].join('|')
  }

  /** #200b4 当前加载行几何(内容坐标):prev 行带 bandTop=0;next 行带 bandTop=contentHeight−带高。 */
  private loadRowGeoms(): Array<{ runtime: LoadRowRuntime; contentTop: number }> {
    const out: Array<{ runtime: LoadRowRuntime; contentTop: number }> = []
    if (this.loadRowPrev) out.push({ runtime: this.loadRowPrev, contentTop: 0 })
    if (this.loadRowNext) {
      out.push({ runtime: this.loadRowNext, contentTop: this.contentHeightValue - this.loadRowNext.bandHeight })
    }
    return out
  }

  /** #200b4 加载行视图(视口坐标);statePublic().loadRows 与点按命中共用。 */
  private loadRowViews(): ReaderLoadRowView[] {
    return this.loadRowGeoms().map(({ runtime, contentTop }) => ({
      kind: runtime.kind,
      status: runtime.status,
      text: runtime.text,
      x: this.originX(),
      y: contentTop - this.scrollTop,
      width: this.contentWidth(),
      height: runtime.bandHeight,
    }))
  }

  /**
   * #200b4 行状态/文本变化后刷新:全量重排(relayoutAll 内部会再同步行)。
   * prev 行带出现/消失或状态切换会让所有章节块整体平移(出现 = 窗口内容向上延伸),
   * 所以 scrollTop>0 时重排前先记录视口锚点与其 content y,relayoutAll 后用
   * restoreAfterRelayout 按几何差精确补偿,保阅读位置(≤2px)不被加载行出现顶走;
   * next 行同走记录-重排-恢复流程(补偿通常为 0,但不得因分支产生其它偏移)。
   * scrollTop===0 保留「prev 行出现在顶部、视口内可见可点按重试」的特例(补偿会把
   * 行顶出视口);内容与 scrollTop 的相对关系在重试成功 prepend 后由 onChapterInserted
   * 的锚点补偿精确复原到点击前位置。签名未变(idle 或状态未变)时不重排。
   */
  private refreshLoadRows(): void {
    const sigBefore = this.loadRowSignature()
    // #200b4 fix:scrollTop>0 时重排前记录锚点与 content y,relayoutAll 后按几何差
    // 精确回位(≤2px);scrollTop===0 保留 prev 行顶部可见特例,只做钳制。
    const anchorBefore = this.scrollTop > 0 ? this.deriveViewportAnchor() : null
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    this.syncLoadRowLayouts()
    if (this.loadRowSignature() === sigBefore) return
    this.relayoutAll()
    if (anchorBefore) {
      this.restoreAfterRelayout(anchorBefore, yBefore)
    } else {
      this.scrollTop = clampOffsetLocal(this.scrollTop, this.maxScrollTop())
    }
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }

  /** #200b4 加载行点按命中检测(画布 CSS 像素视口坐标);未命中返回 null。 */
  private hitLoadRow(x: number, y: number): ReaderLoadRowView | null {
    if (!this.ready) return null
    for (const view of this.loadRowViews()) {
      if (x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height) return view
    }
    return null
  }

  // ---------- #202a 选区(鼠标拖选 / 公开 API) ----------

  /**
   * #202a 校验选区文本点:章在当前阅读顺序、段号在该章当前段落窗、offset 在段
   * trim 后文本长度内(0..len)。返回章运行时/布局/块顶/绝对段号/段文本;非法返回 null。
   */
  private resolveTextPoint(
    point: ReaderTextPoint,
  ): { cs: ChapterRuntime; layout: TextLayoutResult; blockTop: number; paragraphIndex: number; text: string } | null {
    if (!this.ready || !this.session) return null
    if (!point || !Number.isInteger(point.chapterIndex)) return null
    if (!Number.isInteger(point.paragraphIndex)) return null
    const cs = this.chaptersMap.get(point.chapterIndex)
    if (!cs || !cs.layout) return null
    if (!this.orderCache.includes(point.chapterIndex)) return null
    const abs = point.paragraphIndex
    if (abs < cs.window.start || abs >= cs.window.end) return null
    const para = cs.paragraphs[abs]
    if (!para) return null
    if (!Number.isFinite(point.offset) || point.offset < 0 || point.offset > para.text.length) return null
    return {
      cs,
      layout: cs.layout,
      blockTop: this.blockTops.get(point.chapterIndex) ?? 0,
      paragraphIndex: abs,
      text: para.text,
    }
  }

  /**
   * #202a 画布 CSS 像素坐标 → 正文选区文本点:按阅读顺序逐章命中(仅当 y 落在章内容带内),
   * 标题行/合成行(offset=-1)不成正文点;章间空白/加载行区域返回 null(交回基线路径)。
   */
  private hitTextPoint(x: number, y: number): ReaderTextPoint | null {
    if (!this.ready || !this.session) return null
    const contentY = this.scrollTop + y
    for (const idx of this.orderCache) {
      const cs = this.chaptersMap.get(idx)
      if (!cs?.layout) continue
      const blockTop = this.blockTops.get(idx) ?? 0
      if (contentY < blockTop || contentY >= blockTop + cs.layout.height) continue
      const hit = hitTestText(cs.layout, { x, y: contentY - blockTop }, { x: this.originX(), y: 0 })
      if (!hit || hit.offset < 0) continue // 标题行不成正文点
      // 窗口文本偏移 → 绝对段号 + 段内偏移;边界偏移(offset==p.end)归前一段末尾。
      let best: { abs: number; text: string; offset: number } | null = null
      for (const p of cs.layout.paragraphs) {
        if (p.index < 0) continue
        if (hit.offset >= p.start && hit.offset <= p.end) {
          const abs = cs.window.start + p.index
          const para = cs.paragraphs[abs]
          if (!para) continue
          best = { abs, text: para.text, offset: hit.offset - p.start }
          break
        }
      }
      if (!best) {
        // 末尾兜底(offset==文本长度,如点击末行右侧空白):归最后一段末尾。
        for (let i = cs.layout.paragraphs.length - 1; i >= 0; i--) {
          const p = cs.layout.paragraphs[i]
          if (p.index < 0) continue
          const abs = cs.window.start + p.index
          const para = cs.paragraphs[abs]
          if (!para) continue
          best = { abs, text: para.text, offset: para.text.length }
          break
        }
      }
      if (!best) continue
      const offset = Math.max(0, Math.min(best.offset, best.text.length))
      return { chapterIndex: idx, paragraphIndex: best.abs, offset }
    }
    return null
  }

  /**
   * #202a 设置选区:校验两端点(章在当前顺序、段在当前窗口、offset 在段长内);
   * 任一非法 → false 且保留旧选区;两端相同(空选区)→ 清空并 false;
   * 有效 → 保留 anchor/focus 原方向存入并 requestFrame,返回 true。
   */
  setSelection(anchor: ReaderTextPoint, focus?: ReaderTextPoint): boolean {
    const f = focus ?? anchor
    const a = this.resolveTextPoint(anchor)
    const b = this.resolveTextPoint(f)
    if (!a || !b) return false // 非法点:不破坏旧选区
    if (sameTextPoint(anchor, f)) {
      this.clearSelection() // 空选区:清空(幂等)
      return false
    }
    this.selection = { anchor: { ...anchor }, focus: { ...f } }
    this.env?.requestFrame()
    return true
  }

  /** #202a 清除选区(无选区 no-op;有选区置 null 并请求重绘)。 */
  clearSelection(): void {
    if (!this.selection) return
    this.selection = null
    this.env?.requestFrame()
  }

  /**
   * #t202h 阅读顺序比较文本点(章 orderCache 位置 → 段号 → offset):与 selectionView 归一 cmp 同口径。
   * <0 = p 在前;>0 = q 在前;0 = 同点。
   */
  private compareTextPoints(p: ReaderTextPoint, q: ReaderTextPoint): number {
    const pa = this.orderCache.indexOf(p.chapterIndex)
    const pb = this.orderCache.indexOf(q.chapterIndex)
    if (pa !== pb) return pa - pb
    return p.paragraphIndex - q.paragraphIndex || p.offset - q.offset
  }

  /**
   * #t202h 选区手柄几何(供夹具/E2E/绘制):有非空选区 → start/end 两个 44×44 命中盒
   * (坐标与 selectionView().rects 同域:角点锚居中);无选区/选区视图为 null/选区全不可见 → null。
   */
  selectionHandles(): { start: ReaderSelectionRect; end: ReaderSelectionRect } | null {
    const view = this.selectionView()
    if (!view || view.rects.length === 0) return null
    return selectionHandlesFromRects(view.rects)
  }

  /**
   * #t202h 手柄命中判定:pointer 落点在某手柄 44×44 命中盒内 → 'start'/'end',
   * 否则 null(无选区/盒外)。命中优先于正文拖选/滚动/轻点。
   * #t202h-fix:重叠区归属交 resolveHandleHit(距视觉圆心最近者胜,差 <0.5px
   * 确定性优先 end),修复旧「start 先判」导致窄选区 end 手柄中心被吞的问题。
   */
  private hitHandle(x: number, y: number): 'start' | 'end' | null {
    return resolveHandleHit(this.selectionHandles(), x, y)
  }

  /**
   * #t202h 手柄拖动:updateHandleFocus 把当前点映射为正文点并更新对应端。
   * which='start' 改选区起点端(阅读顺序前端),which='end' 改终点端;
   * 映射失败(hitTextPoint null,如拖出正文区)→ 保持上次有效值;
   * 越过另一端(阅读顺序上会交叉/成空选区)→ 跳过本次更新,不破坏选区;不跨节。
   */
  private updateHandleFocus(which: 'start' | 'end', x: number, y: number): void {
    if (!this.selection) return
    const pt = this.hitTextPoint(x, y)
    if (!pt) return // 映射失败:保持上次有效 focus(不崩、不悬挂)
    const { anchor, focus } = this.selection
    const startIsAnchor = this.compareTextPoints(anchor, focus) <= 0
    if (which === 'start') {
      if (startIsAnchor) {
        // 拖动起点端 = anchor:新起点必须在 focus 之前(阅读顺序),否则跳过。
        if (this.compareTextPoints(pt, focus) < 0) this.setSelection(pt, focus)
      } else {
        // 拖动起点端 = focus:新起点必须在 anchor 之前,否则跳过。
        if (this.compareTextPoints(pt, anchor) < 0) this.setSelection(anchor, pt)
      }
    } else {
      if (startIsAnchor) {
        // 拖动终点端 = focus:新终点必须在 anchor 之后,否则跳过。
        if (this.compareTextPoints(pt, anchor) > 0) this.setSelection(anchor, pt)
      } else {
        // 拖动终点端 = anchor:新终点必须在 focus 之后,否则跳过。
        if (this.compareTextPoints(pt, focus) > 0) this.setSelection(pt, focus)
      }
    }
  }

  /**
   * #t202h 严格字形簇命中(长按触发用):返回按下点所在字形簇的 anchor/focus
   * (anchor = 簇起始 offset,focus = 簇起始 + 簇长度,选区文本即该簇字符)。
   * 章带/段落表映射与 hitTextPoint 同口径;isClusterHit 失败(标题行/行首尾兜底/无簇)
   * 或行带自检不过 → null(空白不选、不崩)。
   */
  private hitTextCluster(x: number, y: number): { anchor: ReaderTextPoint; focus: ReaderTextPoint } | null {
    if (!this.ready || !this.session) return null
    const contentY = this.scrollTop + y
    for (const idx of this.orderCache) {
      const cs = this.chaptersMap.get(idx)
      if (!cs?.layout) continue
      const blockTop = this.blockTops.get(idx) ?? 0
      if (contentY < blockTop || contentY >= blockTop + cs.layout.height) continue
      const localY = contentY - blockTop
      const hit = hitTestText(cs.layout, { x, y: localY }, { x: this.originX(), y: 0 })
      if (!isClusterHit(hit)) return null
      const line = cs.layout.lines[hit.lineIndex]
      if (!line) return null
      // 行带自检:hitTestText 行间隙吸附可能命中相邻行;仅当按下点真在该行垂直带内才接受。
      if (localY < line.top || localY >= line.top + line.height) return null
      const cluster = line.clusters[hit.clusterIndex]
      if (!cluster || cluster.length <= 0) return null
      // #t202h-fix:纯空白/零宽格式字符组成的簇一律不可命中(长按空格不得选中 " ")。
      if (!isVisibleCluster(cluster.text)) return null
      // 窗口文本偏移 → 绝对段号 + 段内偏移;边界偏移(offset==p.end)归前一段末尾。
      let best: { abs: number; text: string; offset: number } | null = null
      for (const p of cs.layout.paragraphs) {
        if (p.index < 0) continue
        if (hit.offset >= p.start && hit.offset <= p.end) {
          const abs = cs.window.start + p.index
          const para = cs.paragraphs[abs]
          if (!para) continue
          best = { abs, text: para.text, offset: hit.offset - p.start }
          break
        }
      }
      if (!best) return null // 末尾兜底偏移不属于任何真实簇:不选
      const offset = Math.max(0, Math.min(best.offset, best.text.length))
      if (offset + cluster.length > best.text.length) return null // 簇越过段尾:异常布局,不选
      const anchor: ReaderTextPoint = { chapterIndex: idx, paragraphIndex: best.abs, offset }
      const focus: ReaderTextPoint = {
        chapterIndex: idx,
        paragraphIndex: best.abs,
        offset: offset + cluster.length,
      }
      return { anchor, focus }
    }
    return null
  }

  /**
   * #202a 选区视图:两端点校验失败 → null;按阅读顺序(章序/段号/offset)归一 start/end;
   * text = 覆盖段切片(段 trim 原文)以单个 \n 连接;ranges 为 end>start 的段落区间(阅读顺序);
   * rects 为高亮矩形(视口求交、w/h>0)。空结果返回 null。
   */
  selectionView(): ReaderSelectionView | null {
    if (!this.selection) return null
    const aPt = this.selection.anchor
    const fPt = this.selection.focus
    const a = this.resolveTextPoint(aPt)
    const b = this.resolveTextPoint(fPt)
    if (!a || !b) return null
    // 归一比较:先按阅读顺序中的章位置(orderCache 下标),再段号、offset。
    const cmp = (p: ReaderTextPoint, q: ReaderTextPoint): number => {
      const pa = this.orderCache.indexOf(p.chapterIndex)
      const pb = this.orderCache.indexOf(q.chapterIndex)
      if (pa !== pb) return pa - pb
      return p.paragraphIndex - q.paragraphIndex || p.offset - q.offset
    }
    const startPt = cmp(aPt, fPt) <= 0 ? { ...aPt } : { ...fPt }
    const endPt = cmp(aPt, fPt) <= 0 ? { ...fPt } : { ...aPt }
    if (cmp(startPt, endPt) === 0) return null
    const pos0 = this.orderCache.indexOf(startPt.chapterIndex)
    const pos1 = this.orderCache.indexOf(endPt.chapterIndex)
    if (pos0 < 0 || pos1 < 0) return null
    const lo = Math.min(pos0, pos1)
    const hi = Math.max(pos0, pos1)
    const ranges: ReaderSelectionRange[] = []
    const parts: string[] = []
    for (let pos = lo; pos <= hi; pos++) {
      const idx = this.orderCache[pos]
      const cs = this.chaptersMap.get(idx)
      if (!cs?.layout) continue
      const loPara = pos === lo ? startPt.paragraphIndex : cs.window.start
      const hiPara = pos === hi ? endPt.paragraphIndex : cs.window.end - 1
      for (let abs = loPara; abs <= hiPara; abs++) {
        const para = cs.paragraphs[abs]
        if (!para) continue
        const rs = pos === lo && abs === startPt.paragraphIndex ? startPt.offset : 0
        const re = pos === hi && abs === endPt.paragraphIndex ? endPt.offset : para.text.length
        if (re <= rs) continue
        ranges.push({ chapterIndex: idx, paragraphIndex: abs, start: rs, end: re })
        parts.push(para.text.slice(rs, re))
      }
    }
    if (!ranges.length) return null
    const rects = this.selectionRectsFor(startPt, endPt, lo, hi)
    return {
      anchor: { ...aPt },
      focus: { ...fPt },
      start: startPt,
      end: endPt,
      text: parts.join('\n'),
      ranges,
      rects,
    }
  }

  /**
   * #202a 选区高亮矩形:按阅读顺序章位置循环,章内以窗口文本偏移调 selectionRects
   * (origin = originX/blockTop);返回矩形 y 减 scrollTop 转视口坐标,与视口求交后
   * 仅保留 w/h>0 者。
   */
  private selectionRectsFor(
    startPt: ReaderTextPoint,
    endPt: ReaderTextPoint,
    lo: number,
    hi: number,
  ): ReaderSelectionRect[] {
    const rects: ReaderSelectionRect[] = []
    for (let pos = lo; pos <= hi; pos++) {
      const idx = this.orderCache[pos]
      const cs = this.chaptersMap.get(idx)
      if (!cs?.layout) continue
      const blockTop = this.blockTops.get(idx) ?? 0
      const loPara = pos === lo ? startPt.paragraphIndex : cs.window.start
      const hiPara = pos === hi ? endPt.paragraphIndex : cs.window.end - 1
      if (hiPara < loPara) continue
      const layout = cs.layout
      // 绝对段号+段内偏移 → 窗口文本偏移(布局段表反查)。
      const winOff = (absPara: number, offInPara: number): number | null => {
        for (const p of layout.paragraphs) {
          if (p.index >= 0 && cs.window.start + p.index === absPara) return p.start + offInPara
        }
        return null
      }
      const hiParaText = cs.paragraphs[hiPara]?.text.length ?? 0
      const fromOff = winOff(loPara, pos === lo ? startPt.offset : 0)
      const toOff = winOff(hiPara, pos === hi ? endPt.offset : hiParaText)
      if (fromOff === null || toOff === null || toOff <= fromOff) continue
      for (const r of selectionRects(layout, fromOff, toOff, { x: this.originX(), y: blockTop })) {
        const vy = r.y - this.scrollTop
        const iy0 = Math.max(0, vy)
        const iy1 = Math.min(this.laidH, vy + r.h)
        const ix0 = Math.max(0, r.x)
        const ix1 = Math.min(this.laidW, r.x + r.w)
        if (iy1 - iy0 > 0 && ix1 - ix0 > 0) {
          rects.push({ x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 })
        }
      }
    }
    return rects
  }

  /**
   * #202a 单点选区视口矩形:覆盖 offset 的字形簇(水平 = 簇 x/宽,垂直 = 所在行 top/高,
   * 经 originX/blockTop/scrollTop 变换);offset==段尾时取该段末行最后一个有效簇;
   * 非法/不在窗口/无簇返回 null。
   */
  selectionPoint(point: ReaderTextPoint): ReaderSelectionRect | null {
    const r = this.resolveTextPoint(point)
    if (!r) return null
    const { cs, layout, blockTop, paragraphIndex, text } = r
    let layoutPara: (typeof layout.paragraphs)[number] | null = null
    for (const p of layout.paragraphs) {
      if (p.index >= 0 && cs.window.start + p.index === paragraphIndex) {
        layoutPara = p
        break
      }
    }
    if (!layoutPara) return null
    // 簇 offset 是窗口文本偏移:段内偏移 + 段在窗口文本中的起点。
    const off = layoutPara.start + point.offset
    let cluster: { x: number; width: number; offset: number } | null = null
    let line: TextLayoutResult['lines'][number] | null = null
    for (let li = layoutPara.firstLineIndex; li <= layoutPara.lastLineIndex; li++) {
      const ln = layout.lines[li]
      if (!ln) continue
      for (const cl of ln.clusters) {
        if (cl.offset < 0) continue
        if (off >= cl.offset && off < cl.offset + cl.length) {
          cluster = cl
          line = ln
          break
        }
      }
      if (cluster) break
    }
    if (!cluster) {
      if (off !== layoutPara.end) return null // 段内无覆盖簇且非段尾:无法定位
      const lastLine = layout.lines[layoutPara.lastLineIndex]
      if (!lastLine) return null
      for (let i = lastLine.clusters.length - 1; i >= 0; i--) {
        const cl = lastLine.clusters[i]
        if (cl.offset >= 0) {
          cluster = cl
          line = lastLine
          break
        }
      }
    }
    if (!cluster || !line) return null
    return {
      x: cluster.x + this.originX(),
      y: line.top + blockTop - this.scrollTop,
      w: cluster.width,
      h: line.height,
    }
  }

  // ---------- 内部:自动滚动轮询(#200b1) ----------

  /** 轮询仅在运行期存在:running 启动 250ms 定时器;非 running 清理(书末/暂停/停止)。 */
  private startAutoScrollTimer(): void {
    if (this.autoScrollTimer !== null) return
    this.autoScrollTimer = setInterval(() => {
      if (this.autoScrollCtl.status === 'idle') {
        this.stopAutoScrollTimer()
        return
      }
      // 仅 running 时动作;paused 时不滚但定时器保留,原因清空即可即时恢复。
      if (this.autoScrollCtl.status === 'running') this.autoScrollTickOnce()
    }, 250)
  }

  private stopAutoScrollTimer(): void {
    if (this.autoScrollTimer !== null) {
      clearInterval(this.autoScrollTimer)
      this.autoScrollTimer = null
    }
  }

  /** 状态入口统一拉起/清理定时器:active 且未建定时器时补建。 */
  private ensureAutoScrollTimer(): void {
    if (this.autoScrollCtl.status !== 'idle' && this.autoScrollTimer === null) this.startAutoScrollTimer()
  }

  private autoScrollTickOnce(): void {
    if (this.atBookEnd()) {
      this.autoScrollCtl.end()
      this.stopAutoScrollTimer()
      this.env?.requestFrame()
      return
    }
    const t = this.autoScrollCtl.tick()
    if (t.kind !== 'scroll') return
    // 自动滚动自身移动:走 moveBy(经 afterScrollChanged 触发扩窗/加载),不通知手动滚动。
    this.moveBy(this.laidH)
  }

  /**
   * 「全书末尾」判定:ready 且 scrollTop 已到钳制底、会话不能再 append、
   * 窗口末章即阅读顺序末章、且该章段落窗已覆盖全部段落(窗口没装完不算书末)。
   */
  private atBookEnd(): boolean {
    if (!this.ready || !this.session) return false
    if (this.scrollTop < this.maxScrollTop() - 1) return false
    const snap = this.session.snapshot()
    if (snap.canAppend) return false
    const lastIdx = this.options.order[this.options.order.length - 1]
    if (lastIdx === undefined || snap.end !== lastIdx) return false
    const cs = this.chaptersMap.get(snap.end)
    if (!cs || !cs.layout) return false
    return cs.window.end >= cs.paragraphs.length
  }

  /** 加载原因同步:有任一 phase==='loading' 保留 loading;有任一 failed 加 load-failed;否则移除。 */
  private syncAutoScrollLoadReasons(): void {
    if (!this.session) return
    const snap = this.session.snapshot()
    const loading = snap.phase === 'loading' || snap.prependPhase === 'loading'
    const failed = snap.phase === 'failed' || snap.prependPhase === 'failed'
    if (loading) this.autoScrollCtl.addPauseReason('loading')
    else this.autoScrollCtl.removePauseReason('loading')
    if (failed) this.autoScrollCtl.addPauseReason('load-failed')
    else this.autoScrollCtl.removePauseReason('load-failed')
  }

  private onChapterInserted(): void {
    if (!this.session) return
    const anchorBefore = this.deriveViewportAnchor()
    const yBefore = anchorBefore ? this.anchorContentY(anchorBefore) : null
    const snap = this.session.snapshot()
    const change = snap.lastChange
    if (change?.trim) {
      for (const idx of change.trim.droppedStart) this.chaptersMap.delete(idx)
      for (const idx of change.trim.droppedEnd) this.chaptersMap.delete(idx)
    }
    this.syncOrder()
    for (const ch of snap.chapters) {
      if (!this.chaptersMap.has(ch.index)) this.initChapter(ch)
    }
    this.relayoutAll()
    this.restoreAfterRelayout(anchorBefore, yBefore)
    // 钳制 displacement 复原:本次插入若是被钳制的滚动触发的,把锚点放回钳制前的视口位置。
    if (this.pendingClampRestore && this.chaptersMap.has(this.pendingClampRestore.anchor.chapterIndex)) {
      const yRestore = this.anchorContentY(this.pendingClampRestore.anchor)
      if (yRestore !== null) {
        this.scrollTop = clampOffsetLocal(yRestore - this.pendingClampRestore.viewportY, this.maxScrollTop())
      }
    }
    this.pendingClampRestore = null
    this.syncAnchorProtection()
    this.maybeExpand()
    this.triggerLoads()
    this.notifyReadingProgress()
    this.env?.requestFrame()
  }
}
