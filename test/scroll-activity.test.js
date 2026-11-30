import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 程序化滚动窗口（#190）。
 *
 * 阅读器自己发起的平滑滚动（补挂补偿、下一屏、回补补偿）会连续触发 scroll 事件；
 * 宿主把这些事件当成「用户在滚」，就会把自动滚动的计时反复重置。
 * 这里用注入时钟算「这次滚动是不是我自己发的」，并让窗口随滚动事件续期——
 * 平滑动画多长都能盖住，用户真正接管后立刻失效。
 */
const {
  INSTANT_SCROLL_MS,
  MAX_PROGRAMMATIC_MS,
  SCROLL_SETTLE_MS,
  SMOOTH_SCROLL_MS,
  createScrollActivityGate,
} = await import('../dist/core/reader/scroll-activity.js')

test('没标记过的门，任何时刻都算用户滚动', () => {
  const gate = createScrollActivityGate()
  assert.equal(gate.isProgrammatic(0), false)
  assert.equal(gate.isProgrammatic(SMOOTH_SCROLL_MS), false)
})

test('标记之后，平滑滚动的整个时长都算程序化', () => {
  const gate = createScrollActivityGate()
  gate.markProgrammatic(1000)
  assert.equal(gate.isProgrammatic(1000), true)
  assert.equal(gate.isProgrammatic(1000 + SMOOTH_SCROLL_MS - 1), true)
  assert.equal(gate.isProgrammatic(1000 + SMOOTH_SCROLL_MS), false)
})

test('滚动事件持续到达时窗口续期，不长于停稳等待', () => {
  const gate = createScrollActivityGate()
  gate.markProgrammatic(0)
  const lastScroll = SMOOTH_SCROLL_MS - 10
  gate.noteScroll(lastScroll)
  assert.equal(gate.isProgrammatic(lastScroll + SCROLL_SETTLE_MS - 1), true)
  assert.equal(gate.isProgrammatic(lastScroll + SCROLL_SETTLE_MS), false)
})

test('停稳之后的滚动事件不再续期，立刻还给用户', () => {
  const gate = createScrollActivityGate()
  gate.markProgrammatic(0)
  const settled = SMOOTH_SCROLL_MS + 1
  gate.noteScroll(settled)
  assert.equal(gate.isProgrammatic(settled), false)
  assert.equal(gate.isProgrammatic(settled + 1), false)
})

test('即时滚动用短窗口，不吞掉紧接着的用户滚动', () => {
  const gate = createScrollActivityGate()
  gate.markProgrammatic(0, INSTANT_SCROLL_MS)
  assert.equal(gate.isProgrammatic(INSTANT_SCROLL_MS - 1), true)
  assert.equal(gate.isProgrammatic(INSTANT_SCROLL_MS), false)
  assert.ok(INSTANT_SCROLL_MS < SMOOTH_SCROLL_MS)
})

test('反复标记以最后一次为准，不会把窗口叠长', () => {
  const gate = createScrollActivityGate()
  gate.markProgrammatic(0)
  gate.markProgrammatic(100)
  assert.equal(gate.isProgrammatic(100 + SMOOTH_SCROLL_MS - 1), true)
  assert.equal(gate.isProgrammatic(100 + SMOOTH_SCROLL_MS), false)
})

test('续期有总上限：一直有滚动事件也不会把窗口无限续下去', () => {
  const gate = createScrollActivityGate()
  gate.markProgrammatic(0)
  for (let now = 0; now <= MAX_PROGRAMMATIC_MS + 1000; now += 40) gate.noteScroll(now)
  assert.equal(gate.isProgrammatic(MAX_PROGRAMMATIC_MS), false)
  assert.equal(gate.isProgrammatic(MAX_PROGRAMMATIC_MS + 1000), false)
})
