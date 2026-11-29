import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as task from '../dist/core/system/auto-task.js'

test('自动任务默认关闭、间隔钳制在 15–1440 分钟', () => {
  assert.equal(task.normalizeAutoTask({}).enabled, false)
  assert.equal(task.normalizeAutoTask({ intervalMinutes: 1 }).intervalMinutes, 15)
  assert.equal(task.normalizeAutoTask({ intervalMinutes: 9999 }).intervalMinutes, 1440)
  assert.equal(task.normalizeAutoTask({ target: 'sources' }).target, 'sources')
  assert.equal(task.normalizeAutoTask({ target: 'bad' }).target, 'shelf')
})

test('到期判断：停用不跑、无上次时间立即跑、未到间隔不跑', () => {
  const base = task.normalizeAutoTask({ enabled: true, intervalMinutes: 15 })
  assert.equal(task.autoTaskDue({ ...base, enabled: false }, 1_000), false)
  assert.equal(task.autoTaskDue(base, 1_000), true)
  const ran = { ...base, lastAt: new Date(10_000).toISOString() }
  assert.equal(task.autoTaskDue(ran, 10_000 + 899_000), false)
  assert.equal(task.autoTaskDue(ran, 10_000 + 900_000), true)
  assert.equal(task.autoTaskNextAt(ran), 10_000 + 900_000)
})
