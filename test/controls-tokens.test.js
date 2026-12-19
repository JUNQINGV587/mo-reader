// #198 控件库:主题令牌解析单测(node --test,纯函数,无 DOM)。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  UI_THEMES,
  UI_THEME_NAMES,
  isUiThemeName,
  resolveUiTheme,
  hexToRgb,
  rgbToHex,
  relativeLuminance,
  contrastRatio,
} from '../src/web/render/ui-tokens.ts'

test('三主题齐全且名字可判别', () => {
  assert.deepEqual([...UI_THEME_NAMES], ['light', 'sepia', 'dark'])
  for (const n of UI_THEME_NAMES) {
    assert.ok(UI_THEMES[n], `缺主题 ${n}`)
    assert.equal(UI_THEMES[n].theme, n)
    assert.ok(isUiThemeName(n))
  }
  assert.ok(!isUiThemeName('neon'))
  assert.ok(!isUiThemeName(undefined))
})

test('未知主题回落 light(与 resolveThemeColors 同口径)', () => {
  assert.deepEqual(resolveUiTheme('neon'), UI_THEMES.light)
  assert.deepEqual(resolveUiTheme(undefined), UI_THEMES.light)
  assert.deepEqual(resolveUiTheme('dark'), UI_THEMES.dark)
})

test('light 令牌沿用 App.vue --mo-* 色板', () => {
  const t = UI_THEMES.light
  assert.deepEqual(t.paper, hexToRgb('#f8f5ee')) // --mo-paper
  assert.deepEqual(t.paper2, hexToRgb('#fffdf7')) // --mo-paper-2
  assert.deepEqual(t.ink, hexToRgb('#26231d')) // --mo-ink
  assert.deepEqual(t.ink2, hexToRgb('#6f6759')) // --mo-ink-2
  assert.deepEqual(t.ink3, hexToRgb('#9a927f')) // --mo-ink-3
  assert.deepEqual(t.line, hexToRgb('#e7e0d1')) // --mo-line
  assert.deepEqual(t.accent, hexToRgb('#3d6b53')) // --mo-accent
  assert.deepEqual(t.accentSoft, hexToRgb('#e9efe9')) // --mo-accent-soft
  assert.equal(t.tap, 44) // --mo-tap
})

test('sepia/dark 与阅读页 BUILTIN_THEMES 的 bg 对齐', () => {
  assert.deepEqual(UI_THEMES.sepia.paper, hexToRgb('#f1e5c9')) // 阅读米黄 bg
  assert.deepEqual(UI_THEMES.dark.paper, hexToRgb('#131417')) // 阅读夜读 bg
})

test('每个主题 ink/paper 对比度达 AAA(≥7),accent/paper 可辨(≥3)', () => {
  for (const n of UI_THEME_NAMES) {
    const t = UI_THEMES[n]
    assert.ok(contrastRatio(t.ink, t.paper) >= 7, `${n} ink/paper 对比不足 AAA`)
    assert.ok(contrastRatio(t.accent, t.paper) >= 3, `${n} accent/paper 对比不足`)
    assert.notDeepEqual(t.paper, t.paper2, `${n} paper/paper2 不应相同`)
  }
})

test('hexToRgb/rgbToHex 往返一致,非法输入抛错', () => {
  assert.deepEqual(hexToRgb('#f8f5ee'), [248, 245, 238])
  assert.deepEqual(hexToRgb('#000000'), [0, 0, 0])
  assert.equal(rgbToHex([248, 245, 238]), '#f8f5ee')
  assert.throws(() => hexToRgb('f8f5ee'), /invalid hex/)
  assert.throws(() => hexToRgb('#f8f5'), /invalid hex/)
})

test('相对亮度与对比度的已知值', () => {
  assert.ok(Math.abs(relativeLuminance([255, 255, 255]) - 1) < 1e-9)
  assert.equal(relativeLuminance([0, 0, 0]), 0)
  assert.equal(contrastRatio([255, 255, 255], [0, 0, 0]), 21)
  assert.equal(contrastRatio([120, 120, 120], [120, 120, 120]), 1)
})