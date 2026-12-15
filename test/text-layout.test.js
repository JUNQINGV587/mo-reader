// #197 文字排版核心单测:src/core/reader/text-layout.ts 的公共接口。
// 纯函数、无 DOM:node --test 直接跑(import 编译产物 dist/core/reader/text-layout.js,
// 与 dual-column.test.js 同口径)。度量/整形由测试注入固定字宽,断言的是排版行为而非字体。
//
// 口径与 paginate.ts 对齐:缩进两个全角空格(合成字符 offset=-1)、相邻标点压缩半字宽、
// 避头(收尾标点挂行尾)/避尾(起首标点移下一行)、段首 gapBefore=paragraphSpacing、
// 行首塌陷、文末纯空白段去除、\r\n 规范化、标题行 start/end=-1。
// 新增能力(paginate 没有的):字素簇折行(拉丁词不拆)、拼音注音带、簇级几何、
// 命中/选区/句段/重锚。
import test from 'node:test'
import assert from 'node:assert/strict'
import * as textLayout from '../dist/core/reader/text-layout.js'

const { layoutText, hitTestText, selectionRects, sentenceGeometry, captureAnchor, reanchor, lineAtOffset } = textLayout

// ---------- 测试注入的整形器:固定字宽,确定性 ----------
const CJK_WIDE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/
const isWide = (ch) => CJK_WIDE.test(ch) || ch.codePointAt(0) >= 0x1f000

function makeShaper() {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
  return {
    shape: (text) => Array.from(segmenter.segment(text), (s) => s.segment),
    widthOf: (cluster, fontSize) => {
      let width = 0
      for (const ch of cluster) width += isWide(ch) ? fontSize : fontSize * 0.5
      return width
    },
  }
}

const base = (over = {}) => ({ width: 200, fontSize: 20, lineHeight: 30, shaper: makeShaper(), ...over })

const near = (actual, expected, msg, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${msg}: 期望 ${expected},实际 ${actual}`)

// ---------- layoutText:段落/行/偏移 ----------

test('单段单行:簇几何、偏移与行盒', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  assert.equal(r.lines.length, 1)
  const line = r.lines[0]
  assert.equal(line.text, '你好世界')
  assert.equal(line.start, 0)
  assert.equal(line.end, 4)
  assert.equal(line.clusters.length, 4)
  assert.deepEqual(line.clusters.map((c) => c.offset), [0, 1, 2, 3])
  assert.deepEqual(line.clusters.map((c) => c.length), [1, 1, 1, 1])
  assert.deepEqual(line.clusters.map((c) => c.x), [0, 20, 40, 60])
  assert.deepEqual(line.clusters.map((c) => c.width), [20, 20, 20, 20])
  near(line.width, 80, '行宽')
  assert.equal(line.fontSize, 20)
  near(line.height, 30, '无拼音时行盒高=行高')
  near(line.textTop, 0, '无拼音带时文本顶=行盒顶')
  assert.equal(line.pinyinBand, 0)
  assert.equal(line.hasPinyin, false)
  assert.equal(line.title, false)
  assert.equal(line.blank, false)
  assert.equal(line.paragraphIndex, 0)
  near(r.height, 30, '总高')
  assert.equal(r.paragraphs.length, 1)
  assert.deepEqual([r.paragraphs[0].start, r.paragraphs[0].end], [0, 4])
  assert.equal(r.paragraphs[0].firstLineIndex, 0)
  assert.equal(r.paragraphs[0].lastLineIndex, 0)
  assert.equal(r.text, '你好世界')
  assert.equal(r.width, 200)
})

test('缩进:段首两个全角合成簇,offset=-1;折行无缩进', () => {
  const r = layoutText('你好\n再好', base())
  const first = r.lines[0]
  assert.equal(first.indentChars, 2)
  assert.equal(first.clusters.length, 4)
  assert.equal(first.clusters[0].text, '　')
  assert.equal(first.clusters[0].offset, -1)
  assert.equal(first.clusters[0].length, 0)
  assert.equal(first.clusters[1].offset, -1)
  assert.equal(first.clusters[2].offset, 0)
  assert.equal(first.clusters[3].offset, 1)
  near(first.clusters[2].x, 40, '首字 x 让出缩进')
  // 第二段行首同样缩进
  const secondParaFirst = r.lines.find((l) => l.paragraphIndex === 1)
  assert.equal(secondParaFirst.indentChars, 2)
  // 折出行不缩进(缩进占 40px:行0 = 缩进+3 字,行1/行2 顶格)
  const wrapped = layoutText('一二三四五六七八九十', base({ width: 100, indent: true }))
  assert.equal(wrapped.lines.length, 3)
  assert.equal(wrapped.lines[0].indentChars, 2)
  assert.equal(wrapped.lines[0].text, '　　一二三')
  assert.equal(wrapped.lines[1].indentChars, 0)
  assert.equal(wrapped.lines[1].text, '四五六七八')
  assert.equal(wrapped.lines[2].indentChars, 0)
  assert.equal(wrapped.lines[2].text, '九十')
  assert.ok(wrapped.lines[1].clusters.every((c) => c.offset >= 0), '折出行无合成簇')
  assert.ok(wrapped.lines[2].clusters.every((c) => c.offset >= 0), '折出行无合成簇')
})

test('折行:按宽度断行,偏移连续且与原文一致', () => {
  const text = '一二三四五六七八九十'
  const r = layoutText(text, base({ width: 100, indent: false }))
  assert.equal(r.lines.length, 2)
  assert.equal(r.lines[0].text, '一二三四五')
  assert.equal(r.lines[1].text, '六七八九十')
  assert.deepEqual([r.lines[0].start, r.lines[0].end], [0, 5])
  assert.deepEqual([r.lines[1].start, r.lines[1].end], [5, 10])
  near(r.lines[0].width, 100, '首行占满')
  near(r.lines[1].width, 100, '次行占满')
  // 任一行拼接回原文连续片段
  assert.equal(text.slice(r.lines[0].start, r.lines[0].end) + text.slice(r.lines[1].start, r.lines[1].end), text)
  assert.equal(r.lines[0].firstOfParagraph, true)
  assert.equal(r.lines[0].lastOfParagraph, false)
  assert.equal(r.lines[1].firstOfParagraph, false)
  assert.equal(r.lines[1].lastOfParagraph, true)
  assert.equal(r.lines[1].paragraphIndex, 0)
})

test('拉丁词整词换行:不在词内断开', () => {
  const r = layoutText('hello world foo', base({ width: 100, indent: false }))
  // 词 10px/字符、空格 10px:hello(50)+空格(60),world 放不下整词 → 换行
  assert.deepEqual(r.lines.map((l) => l.text), ['hello ', 'world foo'])
  assert.equal(r.lines[0].start, 0)
  assert.equal(r.lines[0].end, 6)
  assert.equal(r.lines[1].start, 6)
  assert.equal(r.lines[1].end, 15)
  near(r.lines[0].width, 60, '首行宽=hello+空格')
  near(r.lines[1].width, 90, '次行宽=world+空格+foo')
  // 词内不断:任何一行不得把 world 拆成两半
  for (const line of r.lines) {
    assert.ok(!/or\b/.test(line.text) || line.text.includes('world'), '词未被拆')
  }
})

test('拉丁词超行宽:兜底前进不死循环', () => {
  const r = layoutText('supercalifragilistic', base({ width: 30, indent: false }))
  assert.ok(r.lines.length >= 2, '超宽词必须产生多行')
  let offsetSum = 0
  for (const line of r.lines) offsetSum += line.clusters.filter((c) => c.offset >= 0).length
  assert.equal(offsetSum, 'supercalifragilistic'.length, '所有字符都要落位')
})

test('段落拆分与空行:空段成空行,偏移保持 UTF-16 原样', () => {
  const text = '第一段\n\n第二段'
  const r = layoutText(text, base({ indent: false }))
  assert.equal(r.paragraphs.length, 3)
  assert.equal(r.lines.length, 3)
  const [l0, l1, l2] = r.lines
  assert.equal(l0.text, '第一段')
  assert.deepEqual([l0.start, l0.end], [0, 3])
  assert.equal(l1.blank, true)
  assert.equal(l1.text, '')
  assert.deepEqual([l1.start, l1.end], [4, 4])
  assert.equal(l2.text, '第二段')
  assert.deepEqual([l2.start, l2.end], [5, 8])
  assert.equal(r.paragraphs[1].start, 4)
  assert.equal(r.paragraphs[1].end, 4)
  near(r.height, 90, '三行各 30')
})

test('首尾空白:行首偏移保留,文末纯空白段去除', () => {
  // 原文:' 甲 乙 \n  \n丙 ' → 甲@1、空段@6(两个空格 6..7)、丙@9(段起点=前段长+1 累计)
  const r = layoutText(' 甲 乙 \n  \n丙 ', base({ indent: false }))
  const [l0, l1, l2] = r.lines
  assert.equal(l0.text, '甲 乙')
  assert.deepEqual([l0.start, l0.end], [1, 4], '行首空格吃掉,偏移从 1 起')
  assert.equal(l1.blank, true)
  assert.deepEqual([l1.start, l1.end], [6, 6])
  assert.equal(l2.text, '丙')
  assert.deepEqual([l2.start, l2.end], [9, 10])
  // 文末纯空白段不产生行
  const r2 = layoutText('甲\n   ', base({ indent: false }))
  assert.equal(r2.lines.length, 1)
  assert.equal(r2.paragraphs.length, 1)
})

test('标点压缩:相邻标点减半字宽,可关闭', () => {
  const on = layoutText('。，', base({ indent: false }))
  near(on.lines[0].width, 30, '20+20-10')
  const off = layoutText('。，', base({ indent: false, compressPunctuation: false }))
  near(off.lines[0].width, 40, '不压缩')
  const three = layoutText('，，，', base({ indent: false }))
  near(three.lines[0].width, 40, '20+(20-10)+(20-10)')
  // 非标点相邻不压缩
  const mixed = layoutText('你。', base({ indent: false }))
  near(mixed.lines[0].width, 40, '20+20')
})

test('避头:收尾标点不落在行首,允许挂行尾', () => {
  const r = layoutText('一二三四五。后续', base({ width: 100, indent: false }))
  assert.equal(r.lines[0].text, '一二三四五。', '句号挂在上行行尾')
  near(r.lines[0].width, 120, '挂行尾允许超宽')
  assert.equal(r.lines[1].text, '后续')
  // 关闭 kinsoku 则正常断在标点前
  const off = layoutText('一二三四五。后续', base({ width: 100, indent: false, kinsoku: false }))
  assert.equal(off.lines[0].text, '一二三四五')
  assert.equal(off.lines[1].text, '。后续')
})

test('避尾:起首标点不落在行尾,整串移到下一行', () => {
  const r = layoutText('一（二三四', base({ width: 50, indent: false }))
  assert.deepEqual(r.lines.map((l) => l.text), ['一', '（二', '三四'])
  near(r.lines[0].width, 20, '首行只留「一」')
})

test('拼音:注音带在字上方,行盒加高,几何可算', () => {
  const pinyinMap = new Map([['黑', 'hēi'], ['洞', 'dòng']])
  const r = layoutText('黑洞', base({ indent: false, pinyinMap, pinyinFontSizeRatio: 0.42 }))
  const line = r.lines[0]
  assert.equal(line.hasPinyin, true)
  const pinyinFontSize = 20 * 0.42
  const band = pinyinFontSize * 1.3
  near(line.pinyinBand, band, '注音带高')
  near(line.height, 30 + band, '行盒=行高+注音带')
  near(line.textTop, band, '文本顶下移到注音带之下')
  const [c0, c1] = line.clusters
  assert.equal(c0.pinyin.text, 'hēi')
  near(c0.pinyin.fontSize, pinyinFontSize, '拼音字号')
  const pw0 = c0.pinyin.width
  assert.ok(pw0 > 0 && pw0 <= 20 + 1e-6, `拼音宽应在字宽附近: ${pw0}`)
  near(c0.pinyin.x, c0.x + (c0.width - pw0) / 2, '拼音相对字居中')
  assert.equal(c1.pinyin.text, 'dòng')
  // 无拼音的行不受影响
  const plain = layoutText('白天', base({ indent: false, pinyinMap }))
  assert.equal(plain.lines[0].hasPinyin, false)
  near(plain.lines[0].height, 30, '无拼音行盒=行高')
  // 映射缺失的字不注音
  const partial = layoutText('黑天', base({ indent: false, pinyinMap }))
  assert.ok(partial.lines[0].clusters[0].pinyin)
  assert.equal(partial.lines[0].clusters[1].pinyin, null)
})

test('标题:独立行盒、无源偏移、字号行高按 paginate 口径', () => {
  const r = layoutText('正文内容', base({ title: '标题', titleSize: 4 }))
  const title = r.lines[0]
  assert.equal(title.title, true)
  assert.equal(title.text, '标题')
  assert.equal(title.start, -1)
  assert.equal(title.end, -1)
  assert.equal(title.paragraphIndex, -1)
  assert.equal(title.fontSize, 24, '标题字号=正文+档位')
  near(title.height, 36, '标题行高按字号比例')
  near(title.top, 0, '标题在文档顶')
  assert.equal(title.gapBefore, 0)
  const body = r.lines[1]
  assert.equal(body.title, false)
  near(body.top, 36, '正文接在标题下')
  // titleMode=2 不显示标题
  const hidden = layoutText('正文', base({ title: '标题', titleMode: 2 }))
  assert.ok(hidden.lines.every((l) => !l.title))
  // 正文已以标题开头:不重复显示
  const dup = layoutText('标题\n正文', base({ title: '标题' }))
  assert.ok(dup.lines.every((l) => !l.title), '正文首段即标题时不另起标题行')
})

test('标题对齐:居中/右对齐平移簇 x', () => {
  const center = layoutText('正文', base({ title: '标题', titleMode: 1 }))
  const t = center.lines[0]
  near(t.xOffset, (200 - t.width) / 2, '居中偏移')
  near(t.clusters[0].x, t.xOffset, '居中时首簇在偏移处')
  const right = layoutText('正文', base({ title: '标题', titleMode: 3 }))
  const r = right.lines[0]
  near(r.xOffset, 200 - r.width, '右对齐偏移')
  near(r.clusters[0].x, r.xOffset, '右对齐首簇位置')
})

test('两端对齐:非末行均摊余量,末行与超 0.5em 不齐', () => {
  const r = layoutText('一二三四五六七八九十', base({ width: 104, indent: false, align: 'justify' }))
  const [l0, l1] = r.lines
  assert.equal(l0.text, '一二三四五')
  near(l0.justifyPx, 1, '余量 4px 摊到 4 个缝')
  assert.deepEqual(l0.clusters.map((c) => c.x), [0, 21, 42, 63, 84])
  near(l0.width, 104, '对齐后占满行宽')
  assert.equal(l1.justifyPx, 0, '段末行不对齐')
  near(l1.width, 100, '末行保持原宽')
  // 余量超 0.5em:宁可行尾留白
  const loose = layoutText('一二三四五', base({ width: 120, indent: false, align: 'justify' }))
  assert.equal(loose.lines[0].justifyPx, 0)
  near(loose.lines[0].width, 100)
  // 缩进段首行:内容簇之间摊,缩进后不摊(段末行不摊,paginate 口径,故用会折行的文本)
  const indented = layoutText('一二三四五六七八九十', base({ width: 144, indent: true, align: 'justify' }))
  const li = indented.lines[0]
  assert.equal(li.indentChars, 2)
  near(li.justifyPx, 1, '内容 5 字 4 缝')
  assert.deepEqual(li.clusters.map((c) => c.x), [0, 20, 40, 61, 82, 103, 124])
  assert.equal(indented.lines[1].justifyPx, 0, '段末行不摊')
})

test('字距:letterSpacing 参与行宽与折行', () => {
  const r = layoutText('一二三四五', base({ width: 100, indent: false, letterSpacing: 2 }))
  assert.equal(r.lines[0].text, '一二三四', '第 5 字放不下')
  near(r.lines[0].width, 86, '20+22+22+22')
  assert.equal(r.lines[1].text, '五')
})

test('空文本:兜底一个空行', () => {
  const r = layoutText('', base())
  assert.equal(r.lines.length, 1)
  assert.equal(r.lines[0].blank, true)
  assert.deepEqual([r.lines[0].start, r.lines[0].end], [0, 0])
  near(r.height, 30, '空行仍占一行高')
})

test('\\r\\n 规范化为 \\n', () => {
  const r = layoutText('甲\r\n乙', base({ indent: false }))
  assert.equal(r.text, '甲\n乙')
  assert.equal(r.paragraphs.length, 2)
  assert.deepEqual([r.lines[0].start, r.lines[0].end], [0, 1])
  assert.deepEqual([r.lines[1].start, r.lines[1].end], [2, 3])
})

test('字素簇:emoji ZWJ 序列与组合符号是一个簇', () => {
  const shaper = makeShaper()
  const clusters = shaper.shape('👩‍👩‍👧‍👦a\u0301b')
  assert.equal(clusters.length, 3, '家庭 ZWJ 序列 1 簇 + a+组合符 1 簇 + b')
  assert.equal(clusters[1], 'a\u0301', '组合元音同簇')
  const r = layoutText('👍🏽好', base({ indent: false }))
  assert.equal(r.lines[0].clusters.length, 2, '肤色修饰符同簇')
  assert.equal(r.lines[0].clusters[0].length, 4, '👍🏽 UTF-16 长度 4(两代理对+修饰符)')
})

// ---------- hitTestText:命中 ----------

test('命中:簇内定位,返回簇下标、源偏移与簇内比例', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  const hit = hitTestText(r, { x: 25, y: 15 })
  assert.equal(hit.lineIndex, 0)
  assert.equal(hit.clusterIndex, 1, 'x=25 落在「好」(20..40)')
  assert.equal(hit.offset, 1)
  near(hit.fraction, 0.25, '簇内比例')
  assert.equal(hit.fallback, false)
})

test('命中:x 越界夹到行首/行尾偏移,fallback=true', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  const before = hitTestText(r, { x: -5, y: 15 })
  assert.equal(before.offset, 0)
  assert.equal(before.fallback, true)
  const after = hitTestText(r, { x: 200, y: 15 })
  assert.equal(after.offset, 4, '夹到行尾偏移')
  assert.equal(after.fallback, true)
})

test('命中:y 越界夹首末行;空行取最近非空行(先上后下)', () => {
  const r = layoutText('甲\n\n乙', base({ indent: false }))
  // 行布局:L0 甲 top0,L1 空行 top30,L2 乙 top60
  assert.equal(hitTestText(r, { x: 5, y: -10 }).lineIndex, 0)
  assert.equal(hitTestText(r, { x: 5, y: 1000 }).lineIndex, 2)
  const inBlank = hitTestText(r, { x: 5, y: 45 })
  assert.equal(inBlank.lineIndex, 0, '空行向上找到「甲」')
  assert.equal(inBlank.offset, 0)
  // 空行上方无字时向下找
  const r2 = layoutText('\n乙', base({ indent: false }))
  const down = hitTestText(r2, { x: 5, y: 15 })
  assert.equal(down.lineIndex, 1, '空行向下找到「乙」')
  assert.equal(down.offset, 1)
})

test('命中:origin 平移画布坐标;标题行无源偏移(offset=-1)', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  const hit = hitTestText(r, { x: 125, y: 15 }, { x: 100, y: 0 })
  assert.equal(hit.offset, 1, 'origin.x=100 时画布 x=125 → 内容 x=25')
  const withTitle = layoutText('正文', base({ title: '标题', indent: false }))
  const titleHit = hitTestText(withTitle, { x: 5, y: 10 })
  assert.equal(titleHit.lineIndex, 0)
  assert.equal(titleHit.offset, -1, '标题簇无源偏移')
})

test('命中:全空文本返回 null', () => {
  const r = layoutText('\n\n', base())
  assert.equal(hitTestText(r, { x: 5, y: 5 }), null)
})

// ---------- selectionRects / lineAtOffset:选区几何与偏移映射 ----------

test('选区:行内片段矩形,坐标含 y=textTop、h=行高', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  const rects = selectionRects(r, 1, 3)
  assert.equal(rects.length, 1)
  const rect = rects[0]
  near(rect.x, 20, '从「好」左缘起')
  near(rect.w, 40, '覆盖「好」「世」')
  near(rect.y, 0)
  near(rect.h, 30)
  assert.equal(rect.lineIndex, 0)
  assert.equal(rect.startOffset, 1)
  assert.equal(rect.endOffset, 3)
})

test('选区:emoji 簇内部分覆盖按比例切宽', () => {
  const r = layoutText('👍好', base({ indent: false }))
  const rects = selectionRects(r, 0, 1)
  assert.equal(rects.length, 1)
  near(rects[0].w, 10, '👍 宽 20,覆盖 1/2 UTF-16 单位(代理对)')
  near(rects[0].x, 0)
})

test('选区:跨行多矩形;跨段补换行处矩形(lineIndex=-1)', () => {
  // 同段折行:两矩形相贴,无 gap
  const wrapped = layoutText('一二三四五六七八九十', base({ width: 100, indent: false }))
  const across = selectionRects(wrapped, 3, 7)
  assert.equal(across.length, 2)
  near(across[0].x, 60)
  near(across[0].w, 40)
  near(across[1].x, 0)
  near(across[1].y, across[0].y + across[0].h, '次行接首行下缘')
  // 跨段(含空行与段距):补 gap 矩形
  const para = layoutText('甲\n\n乙', base({ indent: false, paragraphSpacing: 12 }))
  const rects = selectionRects(para, 0, 4)
  const gap = rects.find((rc) => rc.lineIndex === -1)
  assert.ok(gap, '应有换行处矩形')
  near(gap.y, 30, 'gap 从上一覆盖行(甲)下缘起,连续盖住空行带+段距')
  near(gap.h, 42, 'gap 高=空行带 30 + 段距 12')
  near(gap.w, 200, 'gap 矩形通栏')
  assert.ok(gap.startOffset >= 1 && gap.endOffset <= 3, 'gap 偏移落在换行区间')
  assert.equal(rects.length, 3, '甲片段 + gap + 乙片段')
})

test('选区:空区间为空、反向自动纠正、越界夹取', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  assert.deepEqual(selectionRects(r, 2, 2), [])
  const reversed = selectionRects(r, 3, 1)
  assert.equal(reversed.length, 1)
  assert.equal(reversed[0].startOffset, 1)
  assert.equal(reversed[0].endOffset, 3)
  const clamped = selectionRects(r, -10, 100)
  assert.equal(clamped.length, 1)
  assert.equal(clamped[0].startOffset, 0)
  assert.equal(clamped[0].endOffset, 4)
})

test('lineAtOffset:包含优先,空档取最近(同距取后),越界夹末行', () => {
  const r = layoutText('甲\n\n乙', base({ indent: false }))
  assert.equal(lineAtOffset(r, 0), 0)
  assert.equal(lineAtOffset(r, 3), 2)
  assert.equal(lineAtOffset(r, 1), 0, '换行符偏移距「甲」行尾 0')
  assert.equal(lineAtOffset(r, 2), 2, '两行等距取后')
  assert.equal(lineAtOffset(r, 99), 2)
})

// ---------- sentenceGeometry:朗读句段定位 ----------

test('句段几何:复用选区接口,带行号', () => {
  const r = layoutText('你好世界', base({ indent: false }))
  const geos = sentenceGeometry(r, [
    { start: 0, end: 2 },
    { start: 2, end: 4 },
  ])
  assert.equal(geos.length, 2)
  assert.deepEqual(geos[0].rects, selectionRects(r, 0, 2))
  assert.deepEqual(geos[0].lineIndexes, [0])
  assert.equal(geos[1].rects[0].startOffset, 2)
  assert.deepEqual(geos[1].lineIndexes, [0])
  assert.equal(geos[0].start, 0)
  assert.equal(geos[0].end, 2)
})

// ---------- captureAnchor / reanchor:重排重锚 ----------

test('重锚:同布局还原原位;重排后保持偏移与阅读位置', () => {
  const text = '你好世界世界世界'
  const r1 = layoutText(text, base({ width: 100, indent: false }))
  assert.equal(r1.lines.length, 2)
  const anchor = captureAnchor(r1, { x: 25, y: 40 })
  assert.ok(anchor)
  assert.equal(anchor.offset, 6, '第二行第 2 簇「世」')
  assert.equal(anchor.lineIndex, 1)
  const same = reanchor(r1, anchor)
  assert.equal(same.exact, true)
  assert.equal(same.offset, 6)
  assert.equal(same.lineIndex, 1)
  near(same.x, 25, 'x 还原')
  near(same.y, 40, 'y 还原')
  // 重排:加宽 → 同一偏移落到别的行,阅读位置跟着走
  const r2 = layoutText(text, base({ width: 200, indent: false }))
  assert.equal(r2.lines.length, 1)
  const moved = reanchor(r2, anchor)
  assert.equal(moved.exact, true)
  assert.equal(moved.offset, 6)
  assert.equal(moved.lineIndex, 0)
  near(moved.x, 120 + anchor.xFraction * 20, '新行内 x 按簇重算')
})

test('重锚:文本变短缺偏移 → 夹到最近字符,exact=false', () => {
  const r1 = layoutText('你好世界世界世界', base({ width: 100, indent: false }))
  const anchor = captureAnchor(r1, { x: 25, y: 40 })
  const r2 = layoutText('你', base({ width: 200, indent: false }))
  const moved = reanchor(r2, anchor)
  assert.equal(moved.exact, false)
  assert.equal(moved.lineIndex, 0)
  assert.ok(moved.offset <= 1, '偏移夹到文尾')
})

test('重锚:空布局/标题命中返回 null', () => {
  const empty = layoutText('', base())
  const a = captureAnchor(empty, { x: 5, y: 5 })
  assert.equal(a, null, '空布局无可锚点')
  const r = layoutText('正文', base({ title: '标题', indent: false }))
  assert.equal(captureAnchor(r, { x: 5, y: 10 }), null, '标题命中不锚')
  const anchor = captureAnchor(r, { x: 5, y: 50 })
  assert.ok(anchor)
  assert.equal(reanchor(r, anchor).exact, true)
})