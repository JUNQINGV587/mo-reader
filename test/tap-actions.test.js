import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 九宫格动作（#126/#172）：只隐藏同步进度；正文编辑/替换/全文搜索已补齐。
 */
const {
  TAP_ACTIONS,
  HIDDEN_TAP_ACTION_CODES,
  isHiddenTapAction,
  sanitizeTapZones,
} = await import('../dist/core/reader/reader-config.js')

test('只隐藏同步进度，正文编辑/替换/搜索已开放', () => {
  assert.deepEqual([...HIDDEN_TAP_ACTION_CODES], [12])
  for (const code of [8, 9, 11]) {
    assert.equal(TAP_ACTIONS.find((action) => action.code === code)?.available, true)
    assert.equal(isHiddenTapAction(code), false)
  }
})

test('未隐藏的动作覆盖全部朗读项', () => {
  const codes = TAP_ACTIONS.filter((action) => action.hidden !== true).map((action) => action.code)
  assert.deepEqual(codes, [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13])
  for (const code of [5, 6, 13]) {
    assert.ok(codes.includes(code), `朗读动作 ${code} 不应被隐藏`)
    assert.equal(TAP_ACTIONS.find((action) => action.code === code)?.available, true, `朗读动作 ${code} 应可用`)
  }
  for (const code of HIDDEN_TAP_ACTION_CODES) assert.equal(isHiddenTapAction(code), true)
  assert.equal(isHiddenTapAction(1), false)
})

test('旧配置只把同步进度回退为无动作', () => {
  const result = sanitizeTapZones([8, 2, 9, 2, 0, 11, 2, 12, 2])
  assert.deepEqual(result.zones, [8, 2, 9, 2, 0, 11, 2, -1, 2])
  assert.deepEqual(result.resetZones, [7])
  assert.equal(result.changed, true)
})

test('合法配置原样返回，不提示', () => {
  const zones = [2, 2, 1, 2, 0, 1, 2, 1, 2]
  const result = sanitizeTapZones(zones)
  assert.deepEqual(result.zones, zones)
  assert.deepEqual(result.resetZones, [])
  assert.equal(result.changed, false)
})

test('坏配置回落到默认九宫格', () => {
  const result = sanitizeTapZones([1, 2])
  assert.deepEqual(result.zones, [-1, -1, -1, -1, 0, -1, -1, -1, -1])
  assert.equal(result.changed, false)
  const stray = sanitizeTapZones([99, -9, 1, 2, 0, 1, 2, 1, 2])
  assert.deepEqual(stray.zones, [-1, -1, 1, 2, 0, 1, 2, 1, 2])
})