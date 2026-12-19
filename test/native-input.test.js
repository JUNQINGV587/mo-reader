// #199b 原生输入叠层:纯辅助逻辑单测(node --test,无 DOM)。
// native-input.ts 运行时依赖 ./ui-tokens、./text-fonts(仓库惯例:相对导入不带扩展名,
// 由 esbuild/tsc Bundler 解析)。node --test 的 ESM 解析要求显式扩展名,故先注册一个
// resolve hook:仅当相对说明符解析失败且无扩展名时补 .ts 重试,不影响其它导入。
import { register } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

const TS_EXT_HOOK = `
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context)
  } catch (err) {
    if (typeof specifier === 'string' && specifier.startsWith('.') && !/\\.(ts|js|mjs|cjs|json|css)$/.test(specifier)) {
      return await nextResolve(specifier + '.ts', context)
    }
    throw err
  }
}
`
register('data:text/javascript,' + encodeURIComponent(TS_EXT_HOOK), import.meta.url)

const { resolveUiTheme, rgbToHex } = await import('../src/web/render/ui-tokens.ts')
const {
  nativeFieldDomId,
  effectiveFieldHeight,
  nativeFieldStyle,
  nativeSelectStyle,
  clampSelectionIndices,
  shouldAdoptExternalValue,
  optionsKey,
  diffNativeFields,
} = await import('../src/web/render/native-input.ts')

const LIGHT = resolveUiTheme('light')

/* ---------- nativeFieldDomId:稳定 DOM id ---------- */

test('nativeFieldDomId 加前缀;非法字符消毒为下划线', () => {
  assert.equal(nativeFieldDomId('field-input'), 'mo-native-field-input')
  assert.equal(nativeFieldDomId('a.b c/d!e'), 'mo-native-a_b_c_d_e')
  assert.equal(nativeFieldDomId(''), 'mo-native-')
})

/* ---------- effectiveFieldHeight:触控基准 ---------- */

test('effectiveFieldHeight 不低于触控基准;高于基准按规格', () => {
  assert.equal(effectiveFieldHeight(LIGHT, { height: 20 }), LIGHT.tap)
  assert.equal(effectiveFieldHeight(LIGHT, { height: LIGHT.tap }), LIGHT.tap)
  assert.equal(effectiveFieldHeight(LIGHT, { height: LIGHT.tap + 30 }), LIGHT.tap + 30)
})

/* ---------- clampSelectionIndices:选区规整 ---------- */

test('clampSelectionIndices null/NaN 回落 0;越界夹紧;end 不早于 start', () => {
  assert.deepEqual(clampSelectionIndices(null, null, 10), { start: 0, end: 0 })
  assert.deepEqual(clampSelectionIndices(undefined, undefined, 10), { start: 0, end: 0 })
  assert.deepEqual(clampSelectionIndices(NaN, NaN, 10), { start: 0, end: 0 })
  assert.deepEqual(clampSelectionIndices(-5, 3, 10), { start: 0, end: 3 })
  assert.deepEqual(clampSelectionIndices(2, 99, 10), { start: 2, end: 10 })
  assert.deepEqual(clampSelectionIndices(4, 2, 10), { start: 4, end: 4 })
  assert.deepEqual(clampSelectionIndices(2.7, 5.2, 10), { start: 2, end: 5 })
  assert.deepEqual(clampSelectionIndices(0, 0, 0), { start: 0, end: 0 })
})

/* ---------- shouldAdoptExternalValue:组合/聚焦期间不覆盖 ---------- */

test('shouldAdoptExternalValue 组合期间绝不覆盖', () => {
  assert.equal(shouldAdoptExternalValue({ composing: true, focused: false, currentValue: 'a', nextValue: 'b' }), false)
  assert.equal(shouldAdoptExternalValue({ composing: true, focused: true, currentValue: 'a', nextValue: 'a' }), false)
})

test('shouldAdoptExternalValue 聚焦期间不覆盖(保护光标/选区)', () => {
  assert.equal(shouldAdoptExternalValue({ composing: false, focused: true, currentValue: 'a', nextValue: 'b' }), false)
})

test('shouldAdoptExternalValue 未聚焦且值不同才采纳;值相同不写', () => {
  assert.equal(shouldAdoptExternalValue({ composing: false, focused: false, currentValue: 'a', nextValue: 'b' }), true)
  assert.equal(shouldAdoptExternalValue({ composing: false, focused: false, currentValue: 'a', nextValue: 'a' }), false)
  assert.equal(shouldAdoptExternalValue({ composing: false, focused: false, currentValue: '', nextValue: '' }), false)
})

/* ---------- optionsKey:select 选项稳定键 ---------- */

test('optionsKey 空选项为空键;值与标签以不可见分隔符连接', () => {
  assert.equal(optionsKey(undefined), '')
  assert.equal(optionsKey([]), '')
  const key = optionsKey([
    { value: 'light', label: '浅色' },
    { value: 'dark', label: '深色' },
  ])
  assert.equal(key, 'light\u0000浅色\u0001dark\u0000深色')
})

test('optionsKey 区分值与标签互换', () => {
  assert.notEqual(
    optionsKey([{ value: 'a', label: 'b' }]),
    optionsKey([{ value: 'b', label: 'a' }]),
  )
})

/* ---------- diffNativeFields:字段差分 ---------- */

test('diffNativeFields 新增/移除/保留', () => {
  const spec = (id) => ({ id, name: id, kind: 'input', x: 0, y: 0, width: 10, height: 10 })
  const d = diffNativeFields(['a', 'b', 'c'], [spec('b'), spec('d'), spec('a')])
  assert.deepEqual(d.create.map((s) => s.id), ['d'])
  assert.deepEqual(d.remove, ['c'])
})

test('diffNativeFields 全空与全删', () => {
  const spec = (id) => ({ id, name: id, kind: 'input', x: 0, y: 0, width: 10, height: 10 })
  assert.deepEqual(diffNativeFields([], []), { create: [], remove: [] })
  const d = diffNativeFields(['a', 'b'], [])
  assert.deepEqual(d.create, [])
  assert.deepEqual(d.remove, ['a', 'b'])
})

/* ---------- nativeFieldStyle / nativeSelectStyle:样式全部来自令牌 ---------- */

test('nativeFieldStyle 几何与颜色取自 UiTokens,不硬编码', () => {
  const s = nativeFieldStyle(LIGHT)
  assert.equal(s['box-sizing'], 'border-box')
  assert.equal(s.background, rgbToHex(LIGHT.paper2))
  assert.equal(s.color, rgbToHex(LIGHT.ink))
  assert.equal(s.border, `1px solid ${rgbToHex(LIGHT.line)}`)
  assert.equal(s['caret-color'], rgbToHex(LIGHT.accent))
  // 颜色都应是十六进制令牌色,不是 rgb() 原样
  for (const prop of ['background', 'color', 'border', 'caret-color']) {
    assert.match(s[prop], /#[0-9a-f]{6}/, `${prop} 应为十六进制令牌色`)
  }
  assert.ok(!/rgba?\(/.test(s.background), 'background 不应是 rgb() 原样')
  assert.equal(s['border-radius'], `${LIGHT.radius.sm}px`)
  assert.equal(s['font-size'], `${LIGHT.font.md}px`)
  assert.ok(s['font-family'].includes('sans-serif') || s['font-family'].length > 0)
  assert.equal(s.margin, '0')
})

test('nativeSelectStyle 只补 padding-right', () => {
  const s = nativeSelectStyle()
  assert.deepEqual(Object.keys(s), ['padding-right'])
  assert.equal(s['padding-right'], '8px')
})