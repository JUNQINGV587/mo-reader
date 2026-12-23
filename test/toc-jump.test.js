import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TOC_PAGE_SIZE,
  parseChapterJump,
  tocDisplayIndex,
  tocDisplayRows,
  tocFilterRows,
  tocIsNavigable,
  tocNavTotal,
  tocPageForIndex,
  tocRowPosForChapter,
  tocRowPosForNumber,
  tocWindowRows,
} from '../dist/core/reader/toc-page.js'

test('200 章一页：边界页与万章页码', () => {
  assert.equal(TOC_PAGE_SIZE, 200)
  assert.equal(tocPageForIndex(0), 1)
  assert.equal(tocPageForIndex(199), 1)
  assert.equal(tocPageForIndex(200), 2)
  assert.equal(tocPageForIndex(9999), 50)
  assert.equal(tocPageForIndex(-1), 1)
  assert.equal(tocPageForIndex(Number.NaN), 1)
})

test('章节号跳页：首尾与中间章节', () => {
  assert.deepEqual(parseChapterJump('1', 10000), { ok: true, index: 0, page: 1 })
  assert.deepEqual(parseChapterJump('200', 10000), { ok: true, index: 199, page: 1 })
  assert.deepEqual(parseChapterJump('201', 10000), { ok: true, index: 200, page: 2 })
  assert.deepEqual(parseChapterJump('10000', 10000), { ok: true, index: 9999, page: 50 })
})

test('章节号跳页：越界、非数字与空值给出可读提示', () => {
  assert.deepEqual(parseChapterJump('0', 10000), { ok: false, message: '章节号需在 1–10000 之间' })
  assert.deepEqual(parseChapterJump('10001', 10000), { ok: false, message: '章节号需在 1–10000 之间' })
  assert.deepEqual(parseChapterJump('1.5', 10000), { ok: false, message: '请输入整数章节号' })
  assert.deepEqual(parseChapterJump('abc', 10000), { ok: false, message: '请输入整数章节号' })
  assert.deepEqual(parseChapterJump('', 10000), { ok: false, message: '请输入章节号' })
})

test('目录为空或过滤后为空时入口不可用', () => {
  assert.deepEqual(parseChapterJump('1', 0), { ok: false, message: '目录还没有加载完成' })
  assert.deepEqual(parseChapterJump('1', -3), { ok: false, message: '目录还没有加载完成' })
})

test('过滤后按过滤结果计算页码，不按全量章节错位', () => {
  assert.deepEqual(parseChapterJump('1', 3), { ok: true, index: 0, page: 1 })
  assert.deepEqual(parseChapterJump('3', 3), { ok: true, index: 2, page: 1 })
  assert.deepEqual(parseChapterJump('4', 3), { ok: false, message: '章节号需在 1–3 之间' })
  const manyFiltered = Array.from({ length: 450 }, (_, i) => i + 1)
  assert.deepEqual(parseChapterJump('401', manyFiltered.length), { ok: true, index: 400, page: 3 })
})

test('万章定位只做一次整除，不遍历章节', () => {
  const started = performance.now()
  for (let i = 0; i < 10000; i += 1) tocPageForIndex(i)
  assert.ok(performance.now() - started < 100, '10000 次页码计算应在 100ms 内')
})

test('目录倒序：自然下标与显示位置互换', () => {
  assert.equal(tocDisplayIndex(0, 10, false), 0)
  assert.equal(tocDisplayIndex(9, 10, false), 9)
  assert.equal(tocDisplayIndex(0, 10, true), 9)
  assert.equal(tocDisplayIndex(3, 10, true), 6)
  assert.equal(tocDisplayIndex(9, 10, true), 0)
  assert.equal(tocDisplayIndex(-1, 10, true), -1)
  assert.equal(tocDisplayIndex(10, 10, true), 10)
})

/* ---------- #t204c1 目录面板纯逻辑(过滤/显示序/跳转映射/加载窗口) ---------- */

const CH = (index, title, extra) => ({ index, title, ...extra })

test('过滤：空查询返回全部行，query 去首尾空白后子串匹配', () => {
  const chapters = [CH(0, '序言'), CH(1, '第一卷', { isVolume: true }), CH(2, '第一章 缘起'), CH(3, '第二章 入山')]
  const all = tocFilterRows(chapters, '')
  assert.equal(all.length, 4)
  assert.deepEqual(all[1], { chapterIndex: 1, title: '第一卷', isVolume: true })
  const hit = tocFilterRows(chapters, '  章  ')
  assert.deepEqual(hit.map((r) => r.chapterIndex), [2, 3])
  assert.deepEqual(tocFilterRows(chapters, '卷').map((r) => r.chapterIndex), [1])
  assert.deepEqual(tocFilterRows(chapters, '没有这个词'), [])
  assert.deepEqual(tocFilterRows([], 'x'), [])
})

test('过滤：缺 title 条目按空串参与，不抛错', () => {
  const rows = tocFilterRows([{ index: 5 }, CH(6, '正常')], '')
  assert.deepEqual(rows, [
    { chapterIndex: 5, title: '', isVolume: false },
    { chapterIndex: 6, title: '正常', isVolume: false },
  ])
})

test('显示序：正序保持、倒序整体反转，原数组不变', () => {
  const rows = tocFilterRows([CH(0, 'a'), CH(1, 'b', { isVolume: true }), CH(2, 'c')], '')
  const fwd = tocDisplayRows(rows, false)
  assert.deepEqual(fwd.map((r) => r.chapterIndex), [0, 1, 2])
  assert.notEqual(fwd, rows)
  const rev = tocDisplayRows(rows, true)
  assert.deepEqual(rev.map((r) => r.chapterIndex), [2, 1, 0])
  assert.deepEqual(rows.map((r) => r.chapterIndex), [0, 1, 2], '原数组不被反转修改')
})

test('可导航章数：卷分隔与空白标题不计入', () => {
  const rows = [
    { chapterIndex: 0, title: 'a', isVolume: false },
    { chapterIndex: 1, title: '卷一', isVolume: true },
    { chapterIndex: 2, title: '   ', isVolume: false },
    { chapterIndex: 3, title: 'b', isVolume: false },
  ]
  assert.equal(tocIsNavigable(rows[0]), true)
  assert.equal(tocIsNavigable(rows[1]), false)
  assert.equal(tocIsNavigable(rows[2]), false)
  assert.equal(tocNavTotal(rows), 2)
  assert.equal(tocNavTotal([]), 0)
})

test('章节号→显示序行位置：正序含卷行，倒序映射一致', () => {
  const rows = [
    { chapterIndex: 0, title: 'a', isVolume: false },
    { chapterIndex: 1, title: '卷一', isVolume: true },
    { chapterIndex: 2, title: 'b', isVolume: false },
    { chapterIndex: 3, title: 'c', isVolume: false },
  ]
  const total = 3
  // 正序:第 1/2/3 可导航章 = 行 0/2/3。
  assert.equal(tocRowPosForNumber(rows, 1, total, false), 0)
  assert.equal(tocRowPosForNumber(rows, 2, total, false), 2)
  assert.equal(tocRowPosForNumber(rows, 3, total, false), 3)
  // 倒序:显示序 [c,b,卷一,a]。章节号是自然序可导航号:第 1 号(a)落在行 3,第 3 号(c)落在行 0。
  const rev = tocDisplayRows(rows, true)
  assert.equal(tocRowPosForNumber(rev, 1, total, true), 3)
  assert.equal(tocRowPosForNumber(rev, 2, total, true), 1)
  assert.equal(tocRowPosForNumber(rev, 3, total, true), 0)
})

test('章节号→行位置：越界/零总数/非法数返回 null', () => {
  const rows = [{ chapterIndex: 0, title: 'a', isVolume: false }]
  assert.equal(tocRowPosForNumber(rows, 2, 1, false), null)
  assert.equal(tocRowPosForNumber(rows, 0, 1, false), null)
  assert.equal(tocRowPosForNumber(rows, 1, 0, false), null)
  assert.equal(tocRowPosForNumber(rows, Number.NaN, 1, false), null)
})

test('当前章→显示序行位置：命中/未命中/非法', () => {
  const rows = [
    { chapterIndex: 4, title: 'a', isVolume: false },
    { chapterIndex: 1, title: '卷一', isVolume: true },
    { chapterIndex: 7, title: 'b', isVolume: false },
  ]
  assert.equal(tocRowPosForChapter(rows, 7), 2)
  assert.equal(tocRowPosForChapter(rows, 1), 1)
  assert.equal(tocRowPosForChapter(rows, 99), null)
  assert.equal(tocRowPosForChapter(rows, Number.NaN), null)
})

test('加载窗口：页起点、已加载页数、hasMore 与 loadedEnd 只数可导航行', () => {
  const rows = []
  for (let i = 0; i < 450; i++) rows.push({ chapterIndex: i, title: `第${i}章`, isVolume: i % 50 === 49 })
  // 第 1 页 1 个已加载页:窗口 = 前 200 行;其中卷行 49/99/149/199 共 4 个 → loadedEnd=196。
  const w1 = tocWindowRows(rows, 1, 1)
  assert.equal(w1.rows.length, 200)
  assert.equal(w1.hasMore, true)
  assert.equal(w1.loadedEnd, 196)
  // 加载更多后:窗口 = 前 400 行,卷行 8 个 → loadedEnd=392,仍有更多。
  const w2 = tocWindowRows(rows, 1, 2)
  assert.equal(w2.rows.length, 400)
  assert.equal(w2.hasMore, true)
  assert.equal(w2.loadedEnd, 392)
  // 第 3 页起跳(loadedPages 复位为 1):窗口 = 行 400–449,无更多。
  const w3 = tocWindowRows(rows, 3, 1)
  assert.equal(w3.rows.length, 50)
  assert.equal(w3.rows[0].chapterIndex, 400)
  assert.equal(w3.hasMore, false)
  assert.equal(w3.loadedEnd, 49)
})
