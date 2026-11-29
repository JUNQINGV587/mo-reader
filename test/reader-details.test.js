import assert from 'node:assert/strict'
import test from 'node:test'

const details = await import('../dist/core/reader/reader-details.js')
const settings = await import('../dist/core/reader/settings.js')
const swipe = await import('../dist/core/reader/swipe-gesture.js')

test('阅读细节默认与归一', () => {
  const defaults = settings.defaultReaderSettings()
  assert.equal(defaults.underlineStyle, 'solid')
  assert.equal(defaults.underlineWidth, 2)
  assert.equal(defaults.progressMode, 'footer')
  assert.equal(defaults.readerBrightness, 100)
  assert.equal(defaults.chineseMode, 'off')
  assert.equal(defaults.gestureThreshold, 60)

  const normalized = settings.normalizeReaderSettings({
    underlineStyle: 'wavy', underlineWidth: 99, underlineOffset: -4,
    progressMode: 'always', readerBrightness: 1, chineseMode: 'traditional',
    animationSpeed: 3, gestureThreshold: 999, themeAccent: 'red', themeBgImage: 'javascript:alert(1)',
    themeBgBlur: 99, nightThemeId: 'sepia',
  })
  assert.equal(normalized.underlineStyle, 'wavy')
  assert.equal(normalized.underlineWidth, 10)
  assert.equal(normalized.underlineOffset, 0)
  assert.equal(normalized.animationSpeed, 1)
  assert.equal(normalized.gestureThreshold, 120)
  assert.equal(normalized.readerBrightness, 20)
  assert.equal(normalized.themeAccent, '')
  assert.equal(normalized.themeBgImage, '')
  assert.equal(normalized.themeBgBlur, 30)
  assert.equal(normalized.nightThemeId, 'sepia')
})

test('亮度遮罩与对比度提示', () => {
  assert.equal(details.brightnessOverlay(100), 0)
  assert.equal(details.brightnessOverlay(20), 0.53)
  assert.ok(details.contrastRatio('#2b2a26', '#f6f1e7') > 3)
  assert.equal(details.lowContrastWarning('#eeeeee', '#ffffff'), details.LOW_CONTRAST_MESSAGE)
  assert.equal(details.withAlpha('#f6f1e7', 0.8), 'rgba(246,241,231,0.8)')
})

test('7 种划线 CSS 与 0 粗细', () => {
  for (const style of details.UNDERLINE_STYLE_IDS) {
    const css = details.underlineCss(style, 2, 3, '#123456')
    assert.equal(css.textDecorationLine, 'underline')
    assert.equal(css.textDecorationColor, '#123456')
  }
  assert.equal(details.underlineCss('solid', 0, 3, '#123456').textDecorationLine, 'none')
})

test('滑动阈值可调：40px 在默认 60 下不翻页，在 30 下翻页', () => {
  assert.equal(swipe.resolveReaderGesture({ dx: -40, dy: 0, durationMs: 300, mode: 'page' }), 'none')
  assert.equal(swipe.resolveReaderGesture({ dx: -40, dy: 0, durationMs: 300, mode: 'page', threshold: 30 }), 'next')
})
