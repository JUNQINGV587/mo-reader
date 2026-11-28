import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 滚动阅读进展换算（#152）：滚动比例 ↔ 估算页码。
 * 纯函数，覆盖空内容、越界、浮点边界与非有限输入。
 */
const {
  clampRatio,
  maxScrollTop,
  pageForScrollRatio,
  pageForScrollTop,
  scrollRatio,
  scrollRatioForPage,
  scrollTopForPage,
  totalPagesForContent,
} = await import('../dist/core/reader/scroll-progress.js')

test('clampRatio 夹到 0~1，非有限值归 0', () => {
  assert.equal(clampRatio(-0.5), 0)
  assert.equal(clampRatio(0), 0)
  assert.equal(clampRatio(0.25), 0.25)
  assert.equal(clampRatio(1), 1)
  assert.equal(clampRatio(2), 1)
  assert.equal(clampRatio(NaN), 0)
  assert.equal(clampRatio(Infinity), 0)
})

test('maxScrollTop：内容不足一屏或尺寸异常时为 0', () => {
  assert.equal(maxScrollTop(800, 2400), 1600)
  assert.equal(maxScrollTop(800, 800), 0)
  assert.equal(maxScrollTop(800, 400), 0)
  assert.equal(maxScrollTop(NaN, 2400), 0)
  assert.equal(maxScrollTop(800, Infinity), 0)
})

test('scrollRatio：0 在顶、1 在底，越界夹取，短内容固定 0', () => {
  assert.equal(scrollRatio(0, 800, 2400), 0)
  assert.equal(scrollRatio(800, 800, 2400), 0.5)
  assert.equal(scrollRatio(1600, 800, 2400), 1)
  assert.equal(scrollRatio(-100, 800, 2400), 0)
  assert.equal(scrollRatio(9999, 800, 2400), 1)
  assert.equal(scrollRatio(NaN, 800, 2400), 0)
  assert.equal(scrollRatio(500, 800, 400), 0)
})

test('pageForScrollRatio：按比例向下取整，末页夹住', () => {
  assert.equal(pageForScrollRatio(0, 10), 0)
  assert.equal(pageForScrollRatio(0.05, 10), 0)
  assert.equal(pageForScrollRatio(0.1, 10), 1)
  assert.equal(pageForScrollRatio(0.55, 10), 5)
  assert.equal(pageForScrollRatio(1, 10), 9)
  assert.equal(pageForScrollRatio(-1, 10), 0)
  assert.equal(pageForScrollRatio(2, 10), 9)
  // 页边界换算：534 是 1600 可滚动距离下第 2 页的起点（ceil 后），仍算第 2 页
  assert.equal(pageForScrollRatio(534 / 1600, 3), 1)
  assert.equal(pageForScrollRatio(1 / 3, 3), 1)
  assert.equal(pageForScrollRatio(333 / 1000, 3), 0)
  // 不足一页或非法总页数按只有一页处理
  assert.equal(pageForScrollRatio(0.8, 1), 0)
  assert.equal(pageForScrollRatio(0.8, 0), 0)
  assert.equal(pageForScrollRatio(0.8, NaN), 0)
})

test('scrollRatioForPage：页号映射到该页起点，越界夹取', () => {
  assert.equal(scrollRatioForPage(0, 10), 0)
  assert.equal(scrollRatioForPage(5, 10), 0.5)
  assert.equal(scrollRatioForPage(9, 10), 0.9)
  assert.equal(scrollRatioForPage(-3, 10), 0)
  assert.equal(scrollRatioForPage(99, 10), 0.9)
  assert.equal(scrollRatioForPage(3, 1), 0)
  assert.equal(scrollRatioForPage(NaN, 10), 0)
})

test('scrollTopForPage：末页贴底，其余页与页码换算互逆', () => {
  const viewport = 800
  const content = 2400
  assert.equal(scrollTopForPage(0, 3, viewport, content), 0)
  assert.equal(scrollTopForPage(1, 3, viewport, content), 534)
  assert.equal(scrollTopForPage(2, 3, viewport, content), 1600)
  assert.equal(scrollTopForPage(999, 3, viewport, content), 1600)
  assert.equal(scrollTopForPage(0, 1, viewport, content), 0)
  for (const page of [0, 1, 2]) {
    assert.equal(pageForScrollTop(scrollTopForPage(page, 3, viewport, content), viewport, content, 3), page)
  }
  assert.equal(scrollTopForPage(3, 10, 800, 400), 0)
})

test('totalPagesForContent：按视口向上取整，至少一页', () => {
  assert.equal(totalPagesForContent(0, 800), 1)
  assert.equal(totalPagesForContent(1, 800), 1)
  assert.equal(totalPagesForContent(800, 800), 1)
  assert.equal(totalPagesForContent(801, 800), 2)
  assert.equal(totalPagesForContent(2400, 800), 3)
  assert.equal(totalPagesForContent(NaN, 800), 1)
  assert.equal(totalPagesForContent(2400, 0), 1)
})

test('pageForScrollTop：顶/底/短内容与非有限输入', () => {
  assert.equal(pageForScrollTop(0, 800, 2400, 3), 0)
  assert.equal(pageForScrollTop(1600, 800, 2400, 3), 2)
  assert.equal(pageForScrollTop(99999, 800, 2400, 3), 2)
  assert.equal(pageForScrollTop(-1, 800, 2400, 3), 0)
  assert.equal(pageForScrollTop(100, 800, 400, 3), 0)
  assert.equal(pageForScrollTop(NaN, 800, 2400, 3), 0)
})
