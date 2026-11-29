import assert from 'node:assert/strict'
import test from 'node:test'

const { convertChinese, pinyinForChar, isHanChar } = await import('../dist/core/reader/chinese.js')

test('简繁转换与原文', () => {
  assert.equal(convertChinese('汉字转换', 'off'), '汉字转换')
  assert.equal(convertChinese('汉字转换', 'traditional'), '漢字轉換')
  assert.equal(convertChinese('漢字轉換', 'simplified'), '汉字转换')
})

test('拼音只给汉字，结果带调', () => {
  assert.equal(isHanChar('你'), true)
  assert.equal(isHanChar('A'), false)
  assert.equal(pinyinForChar('你'), 'nǐ')
  assert.equal(pinyinForChar(','), '')
})
