// #197 渲染层纯函数单测:src/web/render/text-atlas.ts 的 packShelf / glyphKey / buildTextQuads。
// 纯函数、无 DOM:node --test 直接跑(import 编译产物 dist/test/text-atlas.js,
// 与 text-layout.test.js 同口径)。布局用固定字宽注入的整形器,字形度量/字体度量手动注入,
// 断言的是顶点几何、uv 直通、视口剔除与滚动平移,而非字体本身。
import test from 'node:test'
import assert from 'node:assert/strict'
import { packShelf, glyphKey, buildTextQuads } from '../dist/test/text-atlas.js'
import { layoutText } from '../dist/core/reader/text-layout.js'

// ---------- 固定字宽整形器(与 text-layout.test.js 同口径) ----------
const CJK_WIDE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\uffef]/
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

function layout(text, opts = {}) {
  return layoutText(text, {
    width: 400,
    fontSize: 20,
    lineHeight: 30,
    shaper: makeShaper(),
    ...opts,
  })
}

// 固定字体度量:ascent 0.88 / descent 0.12 字号
const metricsOf = (fontSize) => ({ ascent: fontSize * 0.88, descent: fontSize * 0.12 })

function glyph(dx, dy, w, h, u0, v0, u1, v1) {
  return { dx, dy, width: w, height: h, u0, v0, u1, v1 }
}

// ---------- packShelf ----------
test('packShelf: 单件落在 padding 之后,高度 = 单元高 + 2*padding', () => {
  const r = packShelf([{ id: 'a', width: 10, height: 12 }], 100, 2)
  const cell = r.cells.get('a')
  assert.deepEqual(cell, { x: 2, y: 2, width: 10, height: 12 })
  assert.equal(r.height, 16)
})

test('packShelf: 行满换行,shelf 高度累加', () => {
  const items = [
    { id: 'a', width: 60, height: 10 },
    { id: 'b', width: 60, height: 20 },
    { id: 'c', width: 10, height: 10 },
  ]
  const r = packShelf(items, 100, 2)
  // a: x2..64; b: 64+64=128 > 100 → 换行 shelfY=14,cell 含 padding y=16; c 跟在 b 后
  assert.deepEqual(r.cells.get('a'), { x: 2, y: 2, width: 60, height: 10 })
  assert.deepEqual(r.cells.get('b'), { x: 2, y: 16, width: 60, height: 20 })
  assert.deepEqual(r.cells.get('c'), { x: 66, y: 16, width: 10, height: 10 })
  assert.equal(r.height, 38) // 14 + (20+4)
})

test('packShelf: 单件宽于画布 → cell=null,其余照常', () => {
  const r = packShelf(
    [
      { id: 'wide', width: 200, height: 10 },
      { id: 'ok', width: 10, height: 10 },
    ],
    100,
    2,
  )
  assert.equal(r.cells.get('wide'), null)
  assert.deepEqual(r.cells.get('ok'), { x: 2, y: 2, width: 10, height: 10 })
})

test('packShelf: 尺寸向上取整,空输入高度 0', () => {
  const r = packShelf([{ id: 'a', width: 10.2, height: 12.7 }], 100, 0)
  assert.deepEqual(r.cells.get('a'), { x: 0, y: 0, width: 11, height: 13 })
  assert.equal(packShelf([], 100, 2).height, 0)
})

// ---------- glyphKey ----------
test('glyphKey: 字号+字素', () => {
  assert.equal(glyphKey('中', 20), '20|中')
  assert.equal(glyphKey('a', 22), '22|a')
})

// ---------- buildTextQuads ----------
function baseOpts(overrides = {}) {
  return {
    originX: 100,
    originY: 50,
    scrollY: 0,
    viewTop: -10,
    viewBottom: 1000,
    metricsOf,
    glyphs: new Map(),
    ...overrides,
  }
}

test('buildTextQuads: 每可见簇一个 quad,顶点几何 = origin + 簇位 + 度量偏移 - scrollY', () => {
  const result = layout('中文ab')
  assert.equal(result.lines.length, 1)
  const clusters = result.lines[0].clusters.filter((c) => c.text.trim() !== '')
  assert.equal(clusters.length, 4)
  const [cZhong, cWen, cA, cB] = clusters
  const glyphs = new Map([
    ['20|中', glyph(-2, -16, 24, 24, 0.1, 0.2, 0.3, 0.4)],
    ['20|文', glyph(-2, -16, 24, 24, 0.11, 0.21, 0.31, 0.41)],
    ['20|a', glyph(-1, -14, 12, 18, 0.5, 0.5, 0.6, 0.6)],
    ['20|b', glyph(-1, -14, 12, 18, 0.7, 0.7, 0.8, 0.8)],
  ])
  const verts = buildTextQuads(result, baseOpts({ glyphs }))
  // 基线:textTop(0) + (30 - 20)/2 + 17.6 = 22.6
  const baseline = 50 + 22.6
  const expect = [
    // 簇位取自布局结果(默认缩进两个全角),度量偏移注入
    [100 + cZhong.x - 2, baseline - 16, 24, 24, 0.1, 0.2, 0.3, 0.4],
    [100 + cWen.x - 2, baseline - 16, 24, 24, 0.11, 0.21, 0.31, 0.41],
    [100 + cA.x - 1, baseline - 14, 12, 18, 0.5, 0.5, 0.6, 0.6],
    [100 + cB.x - 1, baseline - 14, 12, 18, 0.7, 0.7, 0.8, 0.8],
  ]
  assert.equal(verts.length, expect.length * 6 * 4)
  expect.forEach((e, qi) => {
    const [x, y, w, h, u0, v0, u1, v1] = e
    const q = verts.subarray(qi * 24, qi * 24 + 24)
    const expectVerts = [
      x, y, u0, v0,
      x + w, y, u1, v0,
      x, y + h, u0, v1,
      x + w, y + h, u1, v1,
      x, y + h, u0, v1,
      x + w, y, u1, v0,
    ]
    // Float32 精度:容差 1e-4
    expectVerts.forEach((v, i) => assert.ok(Math.abs(q[i] - v) < 1e-4, `quad ${qi} vert ${i}: ${q[i]} != ${v}`))
  })
})

test('buildTextQuads: scrollY 上移内容;视口窗外行剔除;空行跳过', () => {
  const result = layout('第一行\n\n第三行')
  assert.equal(result.lines.length, 3) // 空行保留为 blank 行
  const glyphs = new Map()
  for (const line of result.lines) {
    for (const c of line.clusters) glyphs.set(glyphKey(c.text, line.fontSize), glyph(0, 0, 10, 10, 0, 0, 1, 1))
  }
  const scrolled = buildTextQuads(result, baseOpts({ glyphs, scrollY: 40 }))
  const plain = buildTextQuads(result, baseOpts({ glyphs }))
  // 滚动:同一 quad y 减少 40(取第一行第一簇)
  assert.ok(Math.abs((scrolled[1] - plain[1]) - -40) < 1e-4, `scrollY 平移: ${scrolled[1]} vs ${plain[1]}`)
  // 视口剔除:只看第二行所在区域(第一行 top 0 height 30)
  const culled = buildTextQuads(result, baseOpts({ glyphs, viewTop: 40, viewBottom: 100 }))
  const fullCount = plain.length / 24
  assert.ok(culled.length < fullCount * 24, '窗外行应被剔除')
  assert.ok(culled.length > 0, '窗内行应保留')
  // 空行不产生 quad:blank 行 clusters 为空
  const blankLine = result.lines.find((l) => l.blank)
  assert.ok(blankLine, '存在 blank 行')
  assert.equal(blankLine.clusters.length, 0)
})

test('buildTextQuads: 空白簇跳过,标点与拉丁照常', () => {
  const result = layout('a b')
  const glyphs = new Map()
  for (const line of result.lines) {
    for (const c of line.clusters) glyphs.set(glyphKey(c.text, line.fontSize), glyph(0, 0, 10, 10, 0, 0, 1, 1))
  }
  const verts = buildTextQuads(result, baseOpts({ glyphs }))
  const nonBlank = result.lines[0].clusters.filter((c) => c.text.trim() !== '')
  assert.equal(verts.length, nonBlank.length * 24)
})

test('buildTextQuads: 拼音簇在拼音带内出 quad,正文簇基线不变', () => {
  const pinyinMap = new Map([['中', 'zhōng']])
  const result = layout('中文', { pinyinMap })
  const line = result.lines[0]
  assert.ok(line.hasPinyin)
  const pinyinFontSize = 20 * 0.42
  const glyphs = new Map([
    ['20|中', glyph(-2, -16, 24, 24, 0.1, 0.2, 0.3, 0.4)],
    ['20|文', glyph(-2, -16, 24, 24, 0.11, 0.21, 0.31, 0.41)],
    [`${pinyinFontSize}|zhōng`, glyph(-1, -6, 8, 8, 0.9, 0.9, 0.95, 0.95)],
  ])
  const verts = buildTextQuads(result, baseOpts({ glyphs }))
  // 簇序:中(正文)→ zhōng(拼音)→ 文(正文) = 3 quad
  assert.equal(verts.length, 3 * 24)
  // 正文基线:textTop(=pinyinBand) + (lineHeight - 20)/2 + 17.6
  const textBaseline = line.textTop + (line.lineHeight - 20) / 2 + 17.6
  assert.ok(Math.abs(verts[1] - (50 + textBaseline - 16)) < 1e-4, `中 quad y: ${verts[1]}`)
  // 拼音基线:line.top + (pinyinBand - (pfm.a+pfm.d))/2 + pfm.a
  const pfm = metricsOf(pinyinFontSize)
  const pyBaseline = line.top + (line.pinyinBand - (pfm.ascent + pfm.descent)) / 2 + pfm.ascent
  const pyQuadY = verts[24 + 1]
  assert.ok(Math.abs(pyQuadY - (50 + pyBaseline - 6)) < 1e-4, `拼音 quad y: ${pyQuadY}`)
  assert.ok(pyQuadY < verts[1], '拼音应在正文上方')
})

test('buildTextQuads: 字形缺失(不在 glyphs)的簇不出 quad,不抛错', () => {
  const result = layout('中文')
  const verts = buildTextQuads(result, baseOpts({ glyphs: new Map() }))
  assert.equal(verts.length, 0)
})

test('buildTextQuads: uv 直通图集区间,不重排不翻转', () => {
  const result = layout('中')
  const glyphs = new Map([['20|中', glyph(0, 0, 10, 10, 0.25, 0.5, 0.75, 0.875)]])
  const verts = buildTextQuads(result, baseOpts({ glyphs }))
  assert.equal(verts[2], 0.25)
  assert.equal(verts[3], 0.5)
  assert.equal(verts[6], 0.75)
  assert.equal(verts[7], 0.5)
  assert.equal(verts[10], 0.25)
  assert.equal(verts[11], 0.875)
})
