import { test } from 'node:test'
import assert from 'node:assert/strict'
import { testReplaceRules } from '../dist/core/reader/replace-rules.js'

const rule = (patch = {}) => ({ id: 'r1', pattern: '', replacement: '', regex: false, enabled: true, scope: 'content', ...patch })

test('试替换按顺序执行纯文本与正则，非法正则给可读错误', () => {
  const result = testReplaceRules([rule({ pattern: '广告', replacement: '' }), rule({ pattern: '\\d+', replacement: '#', regex: true, enabled: true })], '广告 123 广告 456')
  assert.equal(result.error, '')
  assert.equal(result.output, ' #  #')
  const broken = testReplaceRules([rule({ pattern: '(', regex: true })], 'x')
  assert.match(broken.error, /不是合法正则/)
})

test('试替换超时与样本上限会中止并给原因', () => {
  let now = 0
  const result = testReplaceRules([rule({ pattern: 'a', replacement: 'b' })], 'a', () => (now += 3001))
  assert.equal(result.timedOut, true)
  assert.match(result.error, /超过 3 秒/)
  const big = testReplaceRules([rule()], 'x'.repeat(200_001))
  assert.match(big.error, /样本太长/)
})
