import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 滚动阅读的跳转换算（#152 / #184）。
 * 文字阅读没有可显示的页码：这里只保留「估算页号 → 滚动位置」供搜索、
 * 朗读和旧进度迁移定位，以及边界计算。
 */
const { maxScrollTop, scrollRatioForPage, scrollTopForPage, smallScrollStep } = await import(
  '../dist/core/reader/scroll-progress.js'
)

test('maxScrollTop：内容不足一屏或尺寸异常时为 0', () => {
  assert.equal(maxScrollTop(800, 2400), 1600)
  assert.equal(maxScrollTop(800, 800), 0)
  assert.equal(maxScrollTop(800, 400), 0)
  assert.equal(maxScrollTop(NaN, 2400), 0)
  assert.equal(maxScrollTop(800, Infinity), 0)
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

test('scrollTopForPage：末页贴底，其余页落在页起点', () => {
  const viewport = 800
  const content = 2400
  assert.equal(scrollTopForPage(0, 3, viewport, content), 0)
  assert.equal(scrollTopForPage(1, 3, viewport, content), 534)
  assert.equal(scrollTopForPage(2, 3, viewport, content), 1600)
  assert.equal(scrollTopForPage(999, 3, viewport, content), 1600)
  assert.equal(scrollTopForPage(0, 1, viewport, content), 0)
  assert.equal(scrollTopForPage(3, 10, 800, 400), 0)
})

test('smallScrollStep：方向键小步为视口高度的十分之一', () => {
  assert.equal(smallScrollStep(800), 80)
  assert.equal(smallScrollStep(803), 80)
  assert.equal(smallScrollStep(805), 81)
  assert.equal(smallScrollStep(5), 1)
  assert.equal(smallScrollStep(0), 1)
  assert.equal(smallScrollStep(NaN), 1)
})
