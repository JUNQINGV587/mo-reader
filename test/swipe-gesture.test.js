import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 文字阅读手势（#152 / #184）：滚动模式下滑动翻页已移除，
 * 只判定长按选词；其它手势一律交给原生滚动。
 */
const {
  LONG_PRESS_MS,
  LONG_PRESS_TOLERANCE,
  isScrollReading,
  resolveReaderGesture,
} = await import('../dist/core/reader/swipe-gesture.js')

test('长按阈值与票面一致', () => {
  assert.equal(LONG_PRESS_MS, 500)
  assert.equal(LONG_PRESS_TOLERANCE, 10)
})

test('滚动是文字阅读的默认形态，旧翻页值也归一为滚动', () => {
  assert.equal(isScrollReading('scroll'), true)
  assert.equal(isScrollReading('paragraph'), true)
  for (const kind of ['none', 'cover', 'slide', 'simulate']) {
    assert.equal(isScrollReading(kind), false, `${kind} 是旧值，界面已无入口`)
  }
})

test('任何方向、任何速度的滑动都不翻页', () => {
  assert.equal(resolveReaderGesture({ dx: -60, dy: 0, durationMs: 600 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 60, dy: 0, durationMs: 600 }), 'none')
  assert.equal(resolveReaderGesture({ dx: -30, dy: 0, durationMs: 60 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 120, dy: 80, durationMs: 200 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 0, dy: -600, durationMs: 300 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 0, dy: 600, durationMs: 300 }), 'none')
})

test('长按边界：按住 ≥500ms 且位移 <10px 才进选词', () => {
  assert.equal(resolveReaderGesture({ dx: 0, dy: 0, durationMs: 499 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 0, dy: 0, durationMs: 500 }), 'longpress')
  // 位移 9.22px 仍在容差内
  assert.equal(resolveReaderGesture({ dx: 6, dy: 7, durationMs: 800 }), 'longpress')
  // 位移正好 10px 不再算长按
  assert.equal(resolveReaderGesture({ dx: 10, dy: 0, durationMs: 800 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 0, dy: 11, durationMs: 800 }), 'none')
  // 长按后拖动不选词
  assert.equal(resolveReaderGesture({ dx: -80, dy: 0, durationMs: 800 }), 'none')
})

test('异常输入不误判', () => {
  assert.equal(resolveReaderGesture({ dx: NaN, dy: 0, durationMs: 100 }), 'none')
  assert.equal(resolveReaderGesture({ dx: -100, dy: 0, durationMs: -5 }), 'none')
  assert.equal(resolveReaderGesture({ dx: 0, dy: 0, durationMs: NaN }), 'none')
})
