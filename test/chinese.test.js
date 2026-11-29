import assert from 'node:assert/strict'
import test from 'node:test'

const { pinyinForChar, isHanChar, setPinyinEntries } = await import('../dist/core/reader/chinese.js')

test('拼音只给汉字，结果来自服务端下发的拼音表', () => {
  assert.equal(isHanChar('你'), true)
  assert.equal(isHanChar('A'), false)
  assert.equal(pinyinForChar('你'), '')
  setPinyinEntries({ 你: 'nǐ', 好: 'hǎo' })
  assert.equal(pinyinForChar('你'), 'nǐ')
  assert.equal(pinyinForChar('好'), 'hǎo')
  assert.equal(pinyinForChar(','), '')
  assert.equal(pinyinForChar('未'), '')
})
