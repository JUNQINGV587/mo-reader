import assert from 'node:assert/strict'
import test from 'node:test'

import { extractJsonValue, parseQrSource, parseSourceJs } from '../dist/core/source/source-import.js'

test('从 var/const 包裹的 JS 里取完整对象，字符串里的括号不干扰', () => {
  const text = 'var bookSource = {"bookSourceName":"a}b","rule":"x\\"{"};'
  assert.deepEqual(parseSourceJs(text), { bookSourceName: 'a}b', rule: 'x"{' })
  assert.equal(extractJsonValue('const list = [ {"a":1} ];'), '[ {"a":1} ]')
})

test('JS 导入的错误可读', () => {
  assert.throws(() => parseSourceJs(''), /内容为空/)
  assert.throws(() => parseSourceJs('var x = {a: 1}'), /双引号/)
  assert.throws(() => parseSourceJs('var x = {"a": 1'), /不完整/)
})

test('二维码：网址按地址，其余按书源解析', () => {
  assert.deepEqual(parseQrSource('https://example.com/sources.json'), {
    kind: 'url',
    value: 'https://example.com/sources.json',
  })
  assert.deepEqual(parseQrSource('{"bookSourceName":"二维码源"}'), {
    kind: 'sources',
    value: { bookSourceName: '二维码源' },
  })
  assert.throws(() => parseQrSource('  '), /没有内容/)
})
