import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 滚动阅读段落切分（#152）：偏移口径与 paginate 一致，高亮/划线按绝对偏移切段。
 */
const { buildScrollParagraphs, normalizeScrollText, showScrollTitle } = await import(
  '../dist/core/reader/scroll-text.js',
)

const joinText = (paragraph) => paragraph.segments.map((segment) => segment.text).join('')

test('normalizeScrollText：与 paginate 相同地归一化换行', () => {
  assert.equal(normalizeScrollText('a\r\nb\rc'), 'a\nb\nc')
  assert.equal(normalizeScrollText('a\nb'), 'a\nb')
  assert.equal(normalizeScrollText(undefined), '')
  assert.equal(normalizeScrollText(null), '')
})

test('段落偏移按归一化后的全文计算（含 CRLF）', () => {
  const paragraphs = buildScrollParagraphs('第一段\r\n第二段')
  assert.equal(paragraphs.length, 2)
  assert.deepEqual(
    paragraphs.map(({ start, end, text }) => ({ start, end, text })),
    [
      { start: 0, end: 3, text: '第一段' },
      { start: 4, end: 7, text: '第二段' },
    ],
  )
})

test('段首尾空白裁掉、空行保留为占位段、结尾纯空白段去掉', () => {
  const paragraphs = buildScrollParagraphs('  甲  \n\n  乙  \n  ')
  assert.deepEqual(
    paragraphs.map(({ start, end, text }) => ({ start, end, text })),
    [
      { start: 2, end: 3, text: '甲' },
      { start: 6, end: 6, text: '' },
      { start: 9, end: 10, text: '乙' },
    ],
  )
})

test('全空文本保留一个空段，不产生负偏移', () => {
  for (const text of ['', '   ', '\n\n']) {
    const paragraphs = buildScrollParagraphs(text)
    assert.equal(paragraphs.length, 1)
    assert.equal(paragraphs[0].text, '')
    assert.equal(paragraphs[0].segments.length, 0)
    assert.ok(paragraphs[0].start >= 0 && paragraphs[0].end >= paragraphs[0].start)
  }
})

test('高亮按绝对偏移切段，空行不改变后续偏移', () => {
  const paragraphs = buildScrollParagraphs('第一段\n\n第二段', {
    highlight: { start: 6, end: 7 },
  })
  assert.equal(paragraphs[2].text, '第二段')
  assert.deepEqual(
    paragraphs[2].segments.map(({ text, start, end, highlight }) => ({ text, start, end, highlight })),
    [
      { text: '第', start: 5, end: 6, highlight: false },
      { text: '二', start: 6, end: 7, highlight: true },
      { text: '段', start: 7, end: 8, highlight: false },
    ],
  )
})

test('多处下划线逐处标记，未被标记的片段保持原样', () => {
  const [paragraph] = buildScrollParagraphs('abcdefgh', { underlines: ['bc', 'fg'] })
  assert.equal(paragraph.text, 'abcdefgh')
  assert.equal(joinText(paragraph), 'abcdefgh')
  assert.deepEqual(
    paragraph.segments.map(({ text, underline }) => ({ text, underline })),
    [
      { text: 'a', underline: false },
      { text: 'bc', underline: true },
      { text: 'de', underline: false },
      { text: 'fg', underline: true },
      { text: 'h', underline: false },
    ],
  )
})

test('高亮与下划线重叠时合并标记', () => {
  const [paragraph] = buildScrollParagraphs('abcdef', {
    highlight: { start: 1, end: 4 },
    underlines: ['cd'],
  })
  assert.deepEqual(
    paragraph.segments.map(({ text, highlight, underline }) => ({ text, highlight, underline })),
    [
      { text: 'a', highlight: false, underline: false },
      { text: 'b', highlight: true, underline: false },
      { text: 'cd', highlight: true, underline: true },
      { text: 'ef', highlight: false, underline: false },
    ],
  )
})

test('高亮越界被夹到段内，完全越界或空白划线不产生片段', () => {
  const [clamped] = buildScrollParagraphs('abc', { highlight: { start: -10, end: 2 } })
  assert.deepEqual(
    clamped.segments.map(({ text, highlight }) => ({ text, highlight })),
    [
      { text: 'ab', highlight: true },
      { text: 'c', highlight: false },
    ],
  )
  const [outside] = buildScrollParagraphs('abc', { highlight: { start: 10, end: 20 } })
  assert.deepEqual(
    outside.segments.map(({ text, highlight }) => ({ text, highlight })),
    [{ text: 'abc', highlight: false }],
  )
  const [noQuote] = buildScrollParagraphs('abc', { underlines: ['不存在', '   '] })
  assert.deepEqual(
    noQuote.segments.map(({ text, underline }) => ({ text, underline })),
    [{ text: 'abc', underline: false }],
  )
})

test('showScrollTitle：正文已含标题或标题模式隐藏时不重复渲染', () => {
  assert.equal(showScrollTitle('第一章 开始', '第一章', 0), false)
  assert.equal(showScrollTitle('  第一章 开始', '第一章', 0), false)
  assert.equal(showScrollTitle('前言\n第一章', '第一章', 0), true)
  assert.equal(showScrollTitle('第一章', '第一章', 2), false)
  assert.equal(showScrollTitle('正文', '', 0), false)
  assert.equal(showScrollTitle('正文', '   ', 0), false)
})

test('所有片段连续覆盖段落文本与绝对区间', () => {
  const text = '第一段内容。\n\n第二段内容，带高亮和划线。\n结尾。'
  const paragraphs = buildScrollParagraphs(text, {
    highlight: { start: 10, end: 14 },
    underlines: ['高亮', '结尾'],
  })
  for (const paragraph of paragraphs) {
    assert.equal(joinText(paragraph), paragraph.text)
    let cursor = paragraph.start
    for (const segment of paragraph.segments) {
      assert.equal(segment.start, cursor)
      assert.equal(segment.end, segment.start + segment.text.length)
      cursor = segment.end
    }
    if (paragraph.text) assert.equal(cursor, paragraph.end)
  }
})
