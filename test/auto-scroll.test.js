import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 自动滚动（#181）：注入时钟的纯状态机。
 * 只管「什么时候该滚一屏、什么时候停」，DOM 滚动、常亮与提示由宿主执行。
 */
const {
  AutoScrollController,
  AUTO_SCROLL_BOOK_END_MESSAGE,
  AUTO_SCROLL_DEFAULT_SECONDS,
} = await import('../dist/core/reader/auto-scroll.js')

const makeClock = (start = 1000) => {
  let now = start
  return {
    now: () => now,
    advance: (ms) => {
      now += ms
    },
  }
}

const setup = ({ seconds = 10 } = {}) => {
  const clock = makeClock()
  const controller = new AutoScrollController({ now: clock.now })
  controller.setSeconds(seconds)
  return { clock, controller }
}

test('间隔默认 10 秒，钳在 1~60，改完立刻生效', () => {
  const clock = makeClock()
  const controller = new AutoScrollController({ now: clock.now })
  assert.equal(AUTO_SCROLL_DEFAULT_SECONDS, 10)
  assert.equal(controller.seconds, 10)
  controller.setSeconds(0)
  assert.equal(controller.seconds, 1)
  controller.setSeconds(61)
  assert.equal(controller.seconds, 60)
  controller.setSeconds(Number.NaN)
  assert.equal(controller.seconds, 60, '非法值不改当前间隔')
  controller.setSeconds(10.6)
  assert.equal(controller.seconds, 11)

  controller.start()
  clock.advance(6000)
  controller.setSeconds(2)
  clock.advance(1999)
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(1)
  assert.equal(controller.tick().kind, 'scroll')
})

test('开始后满 N 秒滚一屏并重新计时，停止后不再滚', () => {
  const { clock, controller } = setup()
  assert.equal(controller.status, 'idle')
  assert.equal(controller.tick().kind, 'idle')

  controller.start()
  assert.equal(controller.status, 'running')
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(9999)
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(1)
  assert.equal(controller.tick().kind, 'scroll')
  clock.advance(9999)
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(1)
  assert.equal(controller.tick().kind, 'scroll')

  controller.stop()
  assert.equal(controller.status, 'idle')
  clock.advance(60000)
  assert.equal(controller.tick().kind, 'idle')
})

const PAUSE_REASONS = ['chrome', 'toc', 'settings', 'hidden', 'tts', 'loading', 'load-failed']

for (const reason of PAUSE_REASONS) {
  test(`暂停原因「${reason}」触发即暂停，时间到了也不滚`, () => {
    const { clock, controller } = setup()
    controller.start()
    clock.advance(3000)
    controller.addPauseReason(reason)
    assert.equal(controller.status, 'paused')
    assert.deepEqual(controller.pausedReasons, [reason])
    clock.advance(60000)
    assert.equal(controller.tick().kind, 'idle')
    controller.removePauseReason(reason)
    assert.equal(controller.status, 'running')
  })
}

test('多个暂停原因全清空才恢复；恢复后重新计时，不追赶式猛滚', () => {
  const { clock, controller } = setup()
  controller.start()
  clock.advance(9000)
  controller.addPauseReason('chrome')
  controller.addPauseReason('toc')
  clock.advance(60000)
  assert.equal(controller.tick().kind, 'idle')

  controller.removePauseReason('chrome')
  assert.equal(controller.status, 'paused', '还有目录原因时不能恢复')
  controller.removePauseReason('toc')
  assert.equal(controller.status, 'running')
  assert.equal(controller.tick().kind, 'wait', '恢复瞬间不追赶快滚')
  clock.advance(9999)
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(1)
  assert.equal(controller.tick().kind, 'scroll')
})

test('界面暂停是用户暂停：原因清空也不自动恢复，继续后重新计时', () => {
  const { clock, controller } = setup()
  controller.start()
  controller.pause()
  assert.equal(controller.status, 'paused')
  assert.equal(controller.pauseLabel, '已暂停')
  controller.addPauseReason('chrome')
  controller.removePauseReason('chrome')
  assert.equal(controller.status, 'paused')
  clock.advance(60000)
  assert.equal(controller.tick().kind, 'idle')

  controller.resume()
  assert.equal(controller.status, 'running')
  clock.advance(9999)
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(1)
  assert.equal(controller.tick().kind, 'scroll')
})

test('用户主动停止后，原因清空也不会重新开始', () => {
  const { clock, controller } = setup()
  controller.start()
  controller.addPauseReason('toc')
  controller.stop()
  assert.equal(controller.status, 'idle')
  controller.removePauseReason('toc')
  clock.advance(60000)
  assert.equal(controller.tick().kind, 'idle')
  assert.equal(controller.label, '')
})

test('手动滚动重置计时，不改变运行状态', () => {
  const { clock, controller } = setup()
  controller.start()
  clock.advance(7000)
  controller.notifyManualScroll()
  clock.advance(9999)
  assert.equal(controller.tick().kind, 'wait')
  clock.advance(1)
  assert.equal(controller.tick().kind, 'scroll')
  assert.equal(controller.status, 'running')
})

test('到全书末尾停下并提示，之后不再滚动', () => {
  const { clock, controller } = setup()
  controller.start()
  clock.advance(10000)
  assert.equal(controller.end(), true)
  assert.equal(AUTO_SCROLL_BOOK_END_MESSAGE, '已到全书末尾')
  assert.equal(controller.status, 'idle')
  assert.equal(controller.notice, '已到全书末尾')
  assert.equal(controller.label, '')
  clock.advance(60000)
  assert.equal(controller.tick().kind, 'idle')
  assert.equal(controller.end(), false, '已停止时不重复提示')
})

test('状态条文案带当前间隔与暂停原因', () => {
  const { controller } = setup({ seconds: 10 })
  assert.equal(controller.label, '')
  assert.equal(controller.pauseLabel, '')
  controller.start()
  assert.equal(controller.label, '自动滚动 · 10 秒')
  controller.setSeconds(60)
  assert.equal(controller.label, '自动滚动 · 60 秒')
  controller.addPauseReason('tts')
  assert.equal(controller.pauseLabel, '正在朗读')
  controller.stop()
  assert.equal(controller.label, '')
  assert.equal(controller.pauseLabel, '')
})

test('未开始时登记暂停原因与手动滚动都不生效', () => {
  const { clock, controller } = setup()
  controller.addPauseReason('chrome')
  assert.equal(controller.status, 'idle')
  assert.deepEqual(controller.pausedReasons, [])
  controller.notifyManualScroll()
  controller.removePauseReason('chrome')
  clock.advance(60000)
  assert.equal(controller.tick().kind, 'idle')
  assert.equal(controller.status, 'idle')
})
