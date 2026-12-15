// #197 文字排版核心:段落/行布局、命中、选区几何、重排重锚、朗读句段定位。
// 纯函数、无 DOM(node --test 直接跑编译产物);度量与整形由调用方注入 TextShaper,
// 本模块不测字体、不碰 DOM。口径与 paginate.ts 对齐:缩进两个全角合成簇(offset=-1)、
// 相邻标点压缩半字宽、避头/避尾、段首 gapBefore=paragraphSpacing、行首(文档首行)塌陷、
// 文末纯空白段去除、\r\n 规范化、标题行 start/end=-1、标题随正文不重复。
// 新增能力(paginate 没有的):字素簇折行(拉丁词不拆、emoji 原子)、拼音注音带、
// 簇级几何(x/width/offset)、命中/选区/句段/重锚。
import {
  isPunctuationChar,
  punctuationCompressionWidth,
  titleFontSizeOf,
  titleLineHeightOf,
} from './paginate.js'

const INDENT = '　　'
// 与 paginate.ts 的 CLOSING/OPENING 同步(paginate 未导出,改两边一起改)
const CLOSING = '。，、；：？！…—～·”’）》」』】〕〉》,.;:!?)]}'
const OPENING = '（《「『【〔〈“‘([{'
const EPS = 1e-6
const MAX_JUSTIFY_EM = 0.5
// 注音带高 = 拼音字号 * 1.3(带下留 0.3em 呼吸)
const PINYIN_BAND_RATIO = 1.3
const DEFAULT_PINYIN_FONT_SIZE_RATIO = 0.42
// 与 hit-test.ts 的 CJK 判定同口径
const CJK_RANGE = /[ㇰ-㏿一-鿿-鿿豈-﫿]/
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u
const CONNECTOR = /['’-]/

function isClosingChar(char: string): boolean {
  return CLOSING.includes(char)
}

function isOpeningChar(char: string): boolean {
  return OPENING.includes(char)
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/** 度量/整形注入点:shape 把字符串切成字素簇,widthOf 给簇在指定字号下的宽度。 */
export interface TextShaper {
  shape(text: string): string[]
  widthOf(cluster: string, fontSize: number): number
}

/** 一个字上的注音几何(相对内容坐标,x 已含行内位置)。 */
export interface TextPinyinLayout {
  text: string
  fontSize: number
  width: number
  x: number
}

/** 一个折行单元(字素簇)的行内几何。offset/length 是源文本 UTF-16 偏移;合成簇(缩进)为 -1/0。 */
export interface TextClusterLayout {
  text: string
  x: number
  width: number
  offset: number
  length: number
  pinyin: TextPinyinLayout | null
}

export interface TextLineLayout {
  index: number
  paragraphIndex: number
  text: string
  start: number
  end: number
  clusters: TextClusterLayout[]
  width: number
  fontSize: number
  lineHeight: number
  top: number
  height: number
  textTop: number
  pinyinBand: number
  hasPinyin: boolean
  gapBefore: number
  justifyPx: number
  indentChars: number
  xOffset: number
  firstOfParagraph: boolean
  lastOfParagraph: boolean
  title: boolean
  blank: boolean
}

export interface TextParagraphLayout {
  index: number
  start: number
  end: number
  firstLineIndex: number
  lastLineIndex: number
}

export interface TextLayoutResult {
  lines: TextLineLayout[]
  paragraphs: TextParagraphLayout[]
  width: number
  height: number
  text: string
}

export type TextLayoutAlign = 'left' | 'justify'

export interface TextLayoutOptions {
  width: number
  fontSize: number
  lineHeight: number
  letterSpacing?: number
  paragraphSpacing?: number
  indent?: boolean
  align?: TextLayoutAlign
  /** 默认开(与 settings.ts 产品口径一致;paginate 是显式 opt-in,因其调用方永远显式传)。 */
  compressPunctuation?: boolean
  /** 默认开(同上)。 */
  kinsoku?: boolean
  title?: string
  titleSize?: number
  /** 0/未设=左对齐,1=居中,2=隐藏,3=右对齐(与 paginate titleAlignOf 同口径)。 */
  titleMode?: number
  pinyinMap?: ReadonlyMap<string, string> | null
  pinyinFontSizeRatio?: number
  shaper: TextShaper
}

export interface TextHitResult {
  lineIndex: number
  clusterIndex: number
  offset: number
  fraction: number
  fallback: boolean
}

export interface TextSelectionRect {
  x: number
  y: number
  w: number
  h: number
  lineIndex: number
  startOffset: number
  endOffset: number
}

export interface TextSentenceGeometry {
  start: number
  end: number
  rects: TextSelectionRect[]
  lineIndexes: number[]
}

export interface TextAnchor {
  offset: number
  lineIndex: number
  xFraction: number
  yFraction: number
}

export interface ReanchoredText {
  offset: number
  lineIndex: number
  x: number
  y: number
  exact: boolean
}

interface ResolvedOptions {
  shaper: TextShaper
  maxWidth: number
  fontSize: number
  lineHeight: number
  letterSpacing: number
  paragraphSpacing: number
  indent: boolean
  align: TextLayoutAlign
  compress: boolean
  kinsoku: boolean
  pinyinMap: ReadonlyMap<string, string> | null
  pinyinFontSize: number
}

function resolveOptions(options: TextLayoutOptions): ResolvedOptions {
  const shaper = options?.shaper
  if (!shaper || typeof shaper.shape !== 'function' || typeof shaper.widthOf !== 'function') {
    throw new TypeError('text-layout: options.shaper(shape/widthOf) 是必需的')
  }
  const fontSize = options.fontSize
  if (!(fontSize > 0)) throw new RangeError('text-layout: fontSize 必须 > 0')
  const lineHeight = options.lineHeight
  if (!(lineHeight > 0)) throw new RangeError('text-layout: lineHeight 必须 > 0')
  const ratio = options.pinyinFontSizeRatio ?? DEFAULT_PINYIN_FONT_SIZE_RATIO
  return {
    shaper,
    maxWidth: Math.max(1, options.width),
    fontSize,
    lineHeight,
    letterSpacing: Math.max(0, options.letterSpacing ?? 0),
    paragraphSpacing: Math.max(0, options.paragraphSpacing ?? 0),
    indent: options.indent !== false,
    align: options.align === 'justify' ? 'justify' : 'left',
    compress: options.compressPunctuation !== false,
    kinsoku: options.kinsoku !== false,
    pinyinMap: options.pinyinMap ?? null,
    pinyinFontSize: fontSize * ratio,
  }
}

type ClusterClass = 'word' | 'connector' | 'closing' | 'opening' | 'other'

interface WrapItem {
  text: string
  width: number
  offset: number
  length: number
  cls: ClusterClass
  punct: boolean
  breakBefore: boolean
}

interface RawLine {
  items: WrapItem[]
  text: string
  start: number
  end: number
  width: number
  indentChars: number
  title: boolean
  firstOfParagraph: boolean
  lastOfParagraph: boolean
}

function classifyCluster(text: string): ClusterClass {
  const chars = Array.from(text)
  if (chars.length === 1) {
    const ch = chars[0]
    if (isClosingChar(ch)) return 'closing'
    if (isOpeningChar(ch)) return 'opening'
  }
  let allWord = true
  let allConnector = true
  for (const ch of chars) {
    if (!(WORD_CHAR.test(ch) && !CJK_RANGE.test(ch))) allWord = false
    if (!CONNECTOR.test(ch)) allConnector = false
  }
  if (allWord) return 'word'
  if (allConnector) return 'connector'
  return 'other'
}

/**
 * contentStart < 0 表示标题(全部簇 offset=-1/length=0,不参与偏移映射)。
 * breakBefore = 此处可以断行(下一行以该簇开头)。收尾标点只有 kinsoku 关闭时才允许
 * 作断点(开启时避头由「挂行尾」与断点回退共同保证);拉丁词/连接符内部不可断,
 * 词首可断;其余(CJK/emoji/空格/起首标点)可断。
 */
function buildItems(content: string, contentStart: number, opts: ResolvedOptions): WrapItem[] {
  const clusters = opts.shaper.shape(content)
  const hasOffsets = contentStart >= 0
  const items: WrapItem[] = []
  let offset = contentStart
  for (const cluster of clusters) {
    const cls = classifyCluster(cluster)
    items.push({
      text: cluster,
      width: opts.shaper.widthOf(cluster, opts.fontSize),
      offset: hasOffsets ? offset : -1,
      length: hasOffsets ? cluster.length : 0,
      cls,
      punct: cluster.length === 1 && isPunctuationChar(cluster),
      breakBefore: true,
    })
    offset += cluster.length
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.cls === 'closing') {
      item.breakBefore = !opts.kinsoku
    } else if (item.cls === 'word' || item.cls === 'connector') {
      const prev = i > 0 ? items[i - 1].cls : null
      item.breakBefore = !(prev === 'word' || prev === 'connector')
    } else {
      item.breakBefore = true
    }
  }
  return items
}

function buildPrefixItems(opts: ResolvedOptions): WrapItem[] {
  const items: WrapItem[] = []
  for (const ch of Array.from(INDENT)) {
    items.push({
      text: ch,
      width: opts.shaper.widthOf(ch, opts.fontSize),
      offset: -1,
      length: 0,
      cls: 'other',
      punct: false,
      breakBefore: true,
    })
  }
  return items
}

interface WrapContext {
  maxWidth: number
  fontSize: number
  letterSpacing: number
  compress: boolean
  kinsoku: boolean
}

function lineWidthOf(items: WrapItem[], ctx: WrapContext): number {
  const cw = punctuationCompressionWidth(ctx.fontSize)
  let width = 0
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    width += item.width
    if (i > 0) {
      width += ctx.letterSpacing
      if (ctx.compress && items[i - 1].punct && item.punct) width -= cw
    }
  }
  return width
}

/**
 * 找断点 k:line[0:k] 留在本行,line[k:](或溢出 item 当 k=line.length)去下一行。
 * phase1 找最大合法 k(下一行首簇可断 + kinsoku 下上行尾不是起首标点);
 * phase2 兜底(超长词等病态输入):paginate 原样的避尾回退 + 强制至少留 1 项,
 * 保证词内断开只发生在「整词放不下整行」时,且永远前进不死循环。
 */
function findCut(line: WrapItem[], item: WrapItem, kinsoku: boolean): number {
  const valid = (k: number): boolean => {
    if (k < 1) return false
    const next = k < line.length ? line[k] : item
    if (!next.breakBefore) return false
    if (kinsoku && isOpeningChar(line[k - 1].text)) return false
    return true
  }
  let k = line.length
  while (k > 0 && !valid(k)) k -= 1
  if (k > 0) return k
  let cut = line.length
  if (kinsoku) {
    while (cut > 0 && isOpeningChar(line[cut - 1].text)) cut -= 1
  }
  if (cut < 1) cut = 1
  return cut
}

function wrapItems(items: WrapItem[], ctx: WrapContext): RawLine[] {
  const { maxWidth } = ctx
  const cw = punctuationCompressionWidth(ctx.fontSize)
  const lines: RawLine[] = []
  const makeRaw = (lineItems: WrapItem[]): RawLine => {
    let start = -1
    let end = -1
    let indentChars = 0
    for (const item of lineItems) {
      if (item.offset >= 0) {
        if (start < 0) start = item.offset
        end = item.offset + item.length
      } else {
        indentChars += 1
      }
    }
    return {
      items: lineItems,
      text: lineItems.map((i) => i.text).join(''),
      start,
      end,
      width: lineWidthOf(lineItems, ctx),
      indentChars,
      title: false,
      firstOfParagraph: false,
      lastOfParagraph: false,
    }
  }
  let cursor = 0
  while (cursor < items.length) {
    const line: WrapItem[] = []
    let width = 0
    while (cursor < items.length) {
      const item = items[cursor]
      const spacing = line.length > 0 ? ctx.letterSpacing : 0
      const compression =
        line.length > 0 && ctx.compress && line[line.length - 1].punct && item.punct ? cw : 0
      const advance = item.width + spacing - compression
      if (line.length > 0 && width + advance > maxWidth + EPS) {
        if (ctx.kinsoku && item.cls === 'closing') {
          line.push(item)
          cursor += 1
          break
        }
        const cut = findCut(line, item, ctx.kinsoku)
        if (cut < line.length) {
          lines.push(makeRaw(line.slice(0, cut)))
          const moved = line.slice(cut)
          line.length = 0
          line.push(...moved)
          width = lineWidthOf(line, ctx)
          continue
        }
        break
      }
      line.push(item)
      width += advance
      cursor += 1
    }
    if (line.length > 0) lines.push(makeRaw(line))
    else if (cursor < items.length) {
      lines.push(makeRaw([items[cursor]]))
      cursor += 1
    }
  }
  return lines
}

function computeJustifyPx(raw: RawLine, opts: ResolvedOptions): number {
  if (opts.align !== 'justify') return 0
  if (raw.title || raw.lastOfParagraph || raw.text === '') return 0
  const contentChars = raw.items.length - raw.indentChars
  if (contentChars <= 1) return 0
  const extra = opts.maxWidth - raw.width
  if (extra <= EPS || extra > opts.fontSize * MAX_JUSTIFY_EM) return 0
  // paginate 按码点数摊;这里按簇数摊(缝数=簇间缝),emoji 等多码点簇下也能正好占满行宽。
  return extra / (contentChars - 1)
}

interface ClusterGeo {
  clusters: TextClusterLayout[]
  justifyPx: number
  width: number
}

function buildClusters(raw: RawLine, opts: ResolvedOptions): ClusterGeo {
  const n = raw.items.length
  if (n === 0) return { clusters: [], justifyPx: 0, width: 0 }
  const xs: number[] = new Array(n)
  const cw = punctuationCompressionWidth(opts.fontSize)
  let x = 0
  for (let i = 0; i < n; i++) {
    xs[i] = x
    x += raw.items[i].width
    if (i < n - 1) {
      x += opts.letterSpacing
      if (opts.compress && raw.items[i].punct && raw.items[i + 1].punct) x -= cw
    }
  }
  const justifyPx = computeJustifyPx(raw, opts)
  const clusters: TextClusterLayout[] = []
  for (let i = 0; i < n; i++) {
    const item = raw.items[i]
    const cluster: TextClusterLayout = {
      text: item.text,
      x: xs[i] + Math.max(0, i - raw.indentChars) * justifyPx,
      width: item.width,
      offset: item.offset,
      length: item.length,
      pinyin: null,
    }
    if (opts.pinyinMap && item.offset >= 0 && item.text.length === 1) {
      const py = opts.pinyinMap.get(item.text)
      if (py !== undefined && py !== '') {
        const pyFontSize = opts.pinyinFontSize
        const pyWidth = opts.shaper.widthOf(py, pyFontSize)
        cluster.pinyin = {
          text: py,
          fontSize: pyFontSize,
          width: pyWidth,
          x: cluster.x + (cluster.width - pyWidth) / 2,
        }
      }
    }
    clusters.push(cluster)
  }
  const width = clusters[n - 1].x + clusters[n - 1].width - clusters[0].x
  return { clusters, justifyPx, width }
}

function bodyStartsWithTitle(normalized: string, rawTitle: string): boolean {
  return rawTitle !== '' && normalized.trimStart().startsWith(rawTitle)
}

/**
 * 全文排版。text 先做 \r\n|\r → \n 规范化;段落按 \n 拆,文末纯空白段去除(paginate 口径)。
 * 返回的行/簇坐标都是内容坐标(原点 0,0),渲染/命中层自己加画布偏移。
 */
export function layoutText(text: string, options: TextLayoutOptions): TextLayoutResult {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n')
  const opts = resolveOptions(options)
  const lines: TextLineLayout[] = []
  const paragraphs: TextParagraphLayout[] = []
  const ctx: WrapContext = {
    maxWidth: opts.maxWidth,
    fontSize: opts.fontSize,
    letterSpacing: opts.letterSpacing,
    compress: opts.compress,
    kinsoku: opts.kinsoku,
  }

  // —— 标题行 ——
  const rawTitle = (options.title ?? '').trim()
  const titleMode = options.titleMode ?? 0
  const showTitle = rawTitle !== '' && titleMode !== 2 && !bodyStartsWithTitle(normalized, rawTitle)
  const titleFontSize = titleFontSizeOf(opts.fontSize, options.titleSize)
  const titleLineHeight = titleLineHeightOf(opts.fontSize, opts.lineHeight, options.titleSize)
  let titleAlign: 'left' | 'center' | 'right' = 'left'
  if (titleMode === 1) titleAlign = 'center'
  else if (titleMode === 3) titleAlign = 'right'
  let cursorY = 0
  if (showTitle) {
    const titleCtx: WrapContext = { ...ctx, compress: false, kinsoku: false }
    const titleRaw = wrapItems(buildItems(rawTitle, -1, opts), titleCtx)
    for (let i = 0; i < titleRaw.length; i++) {
      const raw = titleRaw[i]
      raw.title = true
      const geo = buildClusters(raw, opts)
      const line: TextLineLayout = {
        index: lines.length,
        paragraphIndex: -1,
        text: raw.text,
        start: -1,
        end: -1,
        clusters: geo.clusters,
        width: geo.width,
        fontSize: titleFontSize,
        lineHeight: titleLineHeight,
        top: cursorY + i * titleLineHeight,
        height: titleLineHeight,
        textTop: cursorY + i * titleLineHeight,
        pinyinBand: 0,
        hasPinyin: false,
        gapBefore: 0,
        justifyPx: 0,
        indentChars: 0,
        xOffset: 0,
        firstOfParagraph: false,
        lastOfParagraph: false,
        title: true,
        blank: false,
      }
      if (titleAlign === 'center') line.xOffset = Math.max(0, (opts.maxWidth - line.width) / 2)
      else if (titleAlign === 'right') line.xOffset = Math.max(0, opts.maxWidth - line.width)
      if (line.xOffset > 0) {
        for (const cluster of line.clusters) cluster.x += line.xOffset
      }
      lines.push(line)
    }
    cursorY += titleRaw.length * titleLineHeight
  }

  // —— 正文段落(paginate 口径:段起点累计 raw.length+1,文末纯空白段去除)——
  const rawParas: Array<{ index: number; start: number; raw: string }> = []
  {
    let position = 0
    const parts = normalized.split('\n')
    for (let i = 0; i < parts.length; i++) {
      rawParas.push({ index: rawParas.length, start: position, raw: parts[i] })
      position += parts[i].length + 1
    }
    while (rawParas.length > 1 && rawParas[rawParas.length - 1].raw.trim() === '') rawParas.pop()
  }
  let firstBodyLine = true
  for (const para of rawParas) {
    const content = para.raw.trim()
    let paraRawLines: RawLine[]
    if (content === '') {
      paraRawLines = [
        {
          items: [],
          text: '',
          start: para.start,
          end: para.start,
          width: 0,
          indentChars: 0,
          title: false,
          firstOfParagraph: true,
          lastOfParagraph: true,
        },
      ]
    } else {
      const leading = para.raw.length - para.raw.trimStart().length
      const contentStart = para.start + leading
      let items = buildItems(content, contentStart, opts)
      if (opts.indent) items = [...buildPrefixItems(opts), ...items]
      paraRawLines = wrapItems(items, ctx)
      for (let i = 0; i < paraRawLines.length; i++) {
        paraRawLines[i].firstOfParagraph = i === 0
        paraRawLines[i].lastOfParagraph = i === paraRawLines.length - 1
      }
    }
    const firstLineIndex = lines.length
    for (const raw of paraRawLines) {
      const isBlank = raw.items.length === 0
      let gapBefore = raw.firstOfParagraph && !isBlank ? opts.paragraphSpacing : 0
      // 文档首行(含标题后第一行正文)塌陷,与 paginate 栏首/页首同口径
      if (firstBodyLine) {
        gapBefore = 0
        firstBodyLine = false
      }
      const geo = buildClusters(raw, opts)
      const hasPinyin = geo.clusters.some((c) => c.pinyin !== null)
      const pinyinBand = hasPinyin ? opts.pinyinFontSize * PINYIN_BAND_RATIO : 0
      const height = opts.lineHeight + pinyinBand
      const top = cursorY + gapBefore
      cursorY = top + height
      lines.push({
        index: lines.length,
        paragraphIndex: para.index,
        text: raw.text,
        start: raw.start,
        end: raw.end,
        clusters: geo.clusters,
        width: geo.width,
        fontSize: opts.fontSize,
        lineHeight: opts.lineHeight,
        top,
        height,
        textTop: top + pinyinBand,
        pinyinBand,
        hasPinyin,
        gapBefore,
        justifyPx: geo.justifyPx,
        indentChars: raw.indentChars,
        xOffset: 0,
        firstOfParagraph: raw.firstOfParagraph,
        lastOfParagraph: raw.lastOfParagraph,
        title: false,
        blank: isBlank,
      })
    }
    paragraphs.push({
      index: para.index,
      start: para.start,
      end: para.start + para.raw.length,
      firstLineIndex,
      lastLineIndex: lines.length - 1,
    })
  }

  return { lines, paragraphs, width: opts.maxWidth, height: cursorY, text: normalized }
}

/** 命中行解析:空行向上再向下找最近非空行(标题行算可读,与 hit-test.ts nearestReadableLine 同口径)。 */
function nearestReadableLine(lines: TextLineLayout[], index: number): number {
  let cursor = index
  while (cursor >= 0) {
    if (lines[cursor].text.trim() !== '') return cursor
    cursor -= 1
  }
  cursor = index + 1
  while (cursor < lines.length) {
    if (lines[cursor].text.trim() !== '') return cursor
    cursor += 1
  }
  return -1
}

/**
 * 点命中:point 是画布坐标,origin 是内容原点在画布上的位置(默认 0,0)。
 * 返回簇下标/源偏移/簇内比例/是否越界兜底;标题簇 offset=-1;全空布局或全空行返回 null。
 */
export function hitTestText(
  result: TextLayoutResult,
  point: { x: number; y: number },
  origin: { x?: number; y?: number } = { x: 0, y: 0 },
): TextHitResult | null {
  const lines = result.lines
  if (lines.length === 0) return null
  const originX = origin?.x ?? 0
  const originY = origin?.y ?? 0
  const y = point.y - originY
  let li = -1
  if (y < 0) li = 0
  else if (y >= result.height) li = lines.length - 1
  else {
    for (let i = 0; i < lines.length; i++) {
      if (y < lines[i].top + lines[i].height) {
        li = i
        break
      }
    }
    if (li < 0) li = lines.length - 1
  }
  li = nearestReadableLine(lines, li)
  if (li < 0) return null
  const line = lines[li]
  const dx = point.x - originX
  const reals = line.clusters.filter((c) => c.offset >= 0)
  if (reals.length === 0) {
    // 标题行(或纯合成行):offset 恒 -1
    let ci = -1
    for (let i = 0; i < line.clusters.length; i++) {
      if (dx < line.clusters[i].x + line.clusters[i].width) {
        ci = i
        break
      }
    }
    if (ci < 0 && line.clusters.length > 0) ci = line.clusters.length - 1
    const cluster = ci >= 0 ? line.clusters[ci] : null
    return {
      lineIndex: li,
      clusterIndex: ci,
      offset: -1,
      fraction: cluster ? clamp01((dx - cluster.x) / cluster.width) : 0,
      fallback: cluster === null || dx < cluster.x || dx >= cluster.x + cluster.width,
    }
  }
  const first = reals[0]
  const last = reals[reals.length - 1]
  if (dx < first.x) {
    return { lineIndex: li, clusterIndex: -1, offset: line.start, fraction: 0, fallback: true }
  }
  if (dx >= last.x + last.width) {
    return { lineIndex: li, clusterIndex: -1, offset: line.end, fraction: 0, fallback: true }
  }
  for (let i = 0; i < line.clusters.length; i++) {
    const cluster = line.clusters[i]
    if (cluster.offset < 0) continue
    if (dx < cluster.x + cluster.width) {
      return {
        lineIndex: li,
        clusterIndex: i,
        offset: cluster.offset,
        fraction: clamp01((dx - cluster.x) / cluster.width),
        fallback: false,
      }
    }
  }
  return { lineIndex: li, clusterIndex: -1, offset: line.end, fraction: 0, fallback: true }
}

/**
 * 选区几何:偏移区间 [start,end)(反向自动纠正、越界夹到文内)→ 每行一个片段矩形
 * (整行盒高,含拼音带;emoji 簇内按 UTF-16 覆盖比例切宽),相邻覆盖行之间补通栏
 * gap 矩形(lineIndex=-1,盖住空行带与段距,保证高亮连续)。
 */
export function selectionRects(
  result: TextLayoutResult,
  startOffset: number,
  endOffset: number,
  origin: { x?: number; y?: number } = { x: 0, y: 0 },
): TextSelectionRect[] {
  const originX = origin?.x ?? 0
  const originY = origin?.y ?? 0
  const s = Math.max(0, Math.min(startOffset, endOffset))
  const e = Math.min(result.text.length, Math.max(startOffset, endOffset))
  if (s >= e) return []
  interface Covered {
    lineIndex: number
    x0: number
    x1: number
    y: number
    h: number
    startOffset: number
    endOffset: number
  }
  const covered: Covered[] = []
  for (const line of result.lines) {
    if (line.start < 0 || line.end <= line.start) continue
    const ls = Math.max(s, line.start)
    const le = Math.min(e, line.end)
    if (ls >= le) continue
    let x0 = -1
    let x1 = -1
    for (const cluster of line.clusters) {
      if (cluster.offset < 0) continue
      const cs = cluster.offset
      const ce = cluster.offset + cluster.length
      if (ce <= ls || cs >= le) continue
      const fx0 = ls <= cs ? cluster.x : cluster.x + ((ls - cs) / cluster.length) * cluster.width
      const fx1 = le >= ce ? cluster.x + cluster.width : cluster.x + ((le - cs) / cluster.length) * cluster.width
      if (x0 < 0) x0 = fx0
      x1 = fx1
    }
    if (x0 >= 0) {
      covered.push({
        lineIndex: line.index,
        x0: x0 + originX,
        x1: x1 + originX,
        y: line.top + originY,
        h: line.height,
        startOffset: ls,
        endOffset: le,
      })
    }
  }
  const rects: TextSelectionRect[] = []
  for (let i = 0; i < covered.length; i++) {
    const cur = covered[i]
    rects.push({
      x: cur.x0,
      y: cur.y,
      w: cur.x1 - cur.x0,
      h: cur.h,
      lineIndex: cur.lineIndex,
      startOffset: cur.startOffset,
      endOffset: cur.endOffset,
    })
    const next = covered[i + 1]
    if (next) {
      const gapY = cur.y + cur.h
      const gapH = next.y - gapY
      if (gapH > EPS) {
        rects.push({
          x: originX,
          y: gapY,
          w: result.width,
          h: gapH,
          lineIndex: -1,
          startOffset: cur.endOffset,
          endOffset: next.startOffset,
        })
      }
    }
  }
  return rects
}

/** 朗读句段定位:复用选区接口,附该行号(升序去重,gap 矩形 -1 不计)。 */
export function sentenceGeometry(
  result: TextLayoutResult,
  ranges: Array<{ start: number; end: number }>,
): TextSentenceGeometry[] {
  return ranges.map((range) => {
    const rects = selectionRects(result, range.start, range.end)
    const seen = new Set<number>()
    const lineIndexes: number[] = []
    for (const rect of rects) {
      if (rect.lineIndex >= 0 && !seen.has(rect.lineIndex)) {
        seen.add(rect.lineIndex)
        lineIndexes.push(rect.lineIndex)
      }
    }
    lineIndexes.sort((a, b) => a - b)
    return { start: range.start, end: range.end, rects, lineIndexes }
  })
}

/** 偏移 → 行号:正文实线包含优先(start≤o<end),空档取最近,同距取后;无实线返回 -1。 */
export function lineAtOffset(result: TextLayoutResult, offset: number): number {
  let best = -1
  let bestDist = Infinity
  for (const line of result.lines) {
    if (line.start < 0 || line.end <= line.start) continue
    if (offset >= line.start && offset < line.end) return line.index
    const dist = offset < line.start ? line.start - offset : offset - line.end
    if (dist <= bestDist) {
      bestDist = dist
      best = line.index
    }
  }
  return best
}

/**
 * 采集阅读锚点:命中簇的源偏移 + 簇内/行内比例。标题命中(offset=-1)或全空布局返回 null。
 * 锚点与布局解耦,重排(改字号/栏宽/主题)后用 reanchor 还原阅读位置。
 */
export function captureAnchor(
  result: TextLayoutResult,
  point: { x: number; y: number },
  origin: { x?: number; y?: number } = { x: 0, y: 0 },
): TextAnchor | null {
  const hit = hitTestText(result, point, origin)
  if (!hit || hit.offset < 0) return null
  const line = result.lines[hit.lineIndex]
  const originY = origin?.y ?? 0
  const yFraction = line.height > 0 ? clamp01((point.y - originY - line.top) / line.height) : 0
  return { offset: hit.offset, lineIndex: hit.lineIndex, xFraction: hit.fraction, yFraction }
}

/**
 * 重排重锚:把锚点放进新布局。偏移仍被某行覆盖(start≤o≤end)→ exact=true,x 按新行内
 * 所在簇重算;文本变短缺偏移 → 夹到最近行端点,exact=false。无正文实线返回 null。
 */
export function reanchor(result: TextLayoutResult, anchor: TextAnchor): ReanchoredText | null {
  const reals = result.lines.filter((l) => l.start >= 0 && l.end > l.start)
  if (reals.length === 0) return null
  let target = -1
  let exact = false
  let offset = anchor.offset
  for (const line of reals) {
    if (anchor.offset >= line.start && anchor.offset <= line.end) {
      target = line.index
      exact = true
      break
    }
  }
  if (target < 0) {
    const firstLine = reals[0]
    const lastLine = reals[reals.length - 1]
    let bestDist = Infinity
    for (const line of reals) {
      const dist = anchor.offset < line.start ? line.start - anchor.offset : anchor.offset - line.end
      if (dist <= bestDist) {
        bestDist = dist
        target = line.index
      }
    }
    if (offset > lastLine.end) offset = lastLine.end
    else if (offset < firstLine.start) offset = firstLine.start
  }
  const line = result.lines[target]
  const lineReals = line.clusters.filter((c) => c.offset >= 0)
  let x = line.xOffset
  if (lineReals.length > 0) {
    if (offset <= line.start) {
      x = lineReals[0].x
    } else if (offset >= line.end) {
      const last = lineReals[lineReals.length - 1]
      x = last.x + last.width
    } else {
      for (const cluster of lineReals) {
        if (offset >= cluster.offset && offset < cluster.offset + cluster.length) {
          x = cluster.x + anchor.xFraction * cluster.width
          break
        }
      }
    }
  }
  const y = line.top + anchor.yFraction * line.height
  return { offset, lineIndex: target, x, y, exact }
}