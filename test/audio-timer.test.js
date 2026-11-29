import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 音频定时与倍速纯逻辑（#169）。
 */
const {
  AUDIO_RATES,
  AUDIO_STOP_CHOICES,
  AudioStopTimer,
  audioRemainingLabel,
  normalizeAudioRate,
} = await import('../dist/core/reader/audio-timer.js')

function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
    setTimeout(handler, ms) {
      const id = nextId++
      timers.set(id, { at: now + ms, handler })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    advance(ms) {
      now += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id)
          timer.handler()
        }
      }
    },
  }
}

test('音频定时档位与倍速档位覆盖票面要求', () => {
  assert.deepEqual(
    AUDIO_STOP_CHOICES.map((item) => item.value),
    ['off', '1', '5', '15', 'chapter'],
  )
  for (const rate of [0.5, 1, 1.5, 2]) assert.ok(AUDIO_RATES.includes(rate))
})

test('倍速归一：0.5–2.0，坏值回落 1', () => {
  assert.equal(normalizeAudioRate(0.1), 0.5)
  assert.equal(normalizeAudioRate(9), 2)
  assert.equal(normalizeAudioRate(1.333), 1.33)
  assert.equal(normalizeAudioRate('1.5'), 1.5)
  assert.equal(normalizeAudioRate(Number.NaN), 1)
})

test('剩余时间显示为 mm:ss', () => {
  assert.equal(audioRemainingLabel(0), '00:00')
  assert.equal(audioRemainingLabel(59_001), '01:00')
  assert.equal(audioRemainingLabel(5 * 60_000), '05:00')
  assert.equal(audioRemainingLabel(15 * 60_000 - 1), '15:00')
})

test('定时到点只回调一次，取消后不再触发', () => {
  const clock = fakeClock()
  let fired = 0
  const timer = new AudioStopTimer(() => {
    fired += 1
  }, clock)
  timer.start(1)
  assert.equal(timer.active, true)
  assert.equal(timer.remainingMs(), 60_000)
  clock.advance(30_000)
  assert.equal(timer.remainingMs(), 30_000)
  clock.advance(30_000)
  assert.equal(fired, 1)
  assert.equal(timer.active, false)
  assert.equal(timer.remainingMs(), 0)
  clock.advance(60_000)
  assert.equal(fired, 1)

  timer.start(5)
  timer.cancel()
  clock.advance(5 * 60_000)
  assert.equal(fired, 1)
})

test('重复 start 重置为新的截止时间', () => {
  const clock = fakeClock()
  let fired = 0
  const timer = new AudioStopTimer(() => {
    fired += 1
  }, clock)
  timer.start(15)
  clock.advance(10 * 60_000)
  timer.start(5)
  clock.advance(4 * 60_000)
  assert.equal(fired, 0)
  clock.advance(60_000)
  assert.equal(fired, 1)
})
