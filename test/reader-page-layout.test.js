import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 页面基础排版纯函数(#201b5 spec/194 t201b5):版心宽 contentWidthFor、
 * 边距/亮度取值净化 normalizeScenePadding / normalizeReaderBrightness。
 *
 * 验收口径:
 * - 默认边距(24/24)下与旧实现 Math.max(120, Math.min(laidW - 48, 760)) 逐宽度等价(零回归);
 * - 窄视口版心宽 < 760 且 = laidW − 左右边距(不低于 120 下限);
 * - 边距越界钳到 8..48,亮度越界钳到 20..100(取整);非有限值回退 fallback。
 */
const {
  contentWidthFor,
  normalizeScenePadding,
  normalizeReaderBrightness,
} = await import('../dist/test/reader-scene.js')

const DEFAULT_PADDING = { left: 24, right: 24 }
/** 旧实现(reader-scene.ts contentWidth 的原始公式),用作零回归对照。 */
const legacyContentWidth = (laidW) => Math.max(120, Math.min(laidW - 48, 760))

// ---------- 默认边距与旧实现等价(零回归) ----------

test('contentWidthFor: 默认边距 24/24 与旧固定 48 总边距逐宽度等价', () => {
  for (const laidW of [0, 1, 100, 167, 168, 200, 375, 400, 768, 808, 809, 1024, 1280, 1920, 3840]) {
    assert.equal(
      contentWidthFor(laidW, DEFAULT_PADDING),
      legacyContentWidth(laidW),
      `laidW=${laidW} 处默认边距版心宽必须与旧实现一致`,
    )
  }
})

test('contentWidthFor: 常规宽视口封顶 760', () => {
  assert.equal(contentWidthFor(1280, DEFAULT_PADDING), 760)
  assert.equal(contentWidthFor(1920, DEFAULT_PADDING), 760)
  assert.equal(contentWidthFor(808, DEFAULT_PADDING), 760)
})

test('contentWidthFor: 窄视口版心宽 < 760 且等于视口宽减边距', () => {
  assert.equal(contentWidthFor(400, DEFAULT_PADDING), 352)
  assert.equal(contentWidthFor(300, { left: 8, right: 8 }), 284)
  assert.equal(contentWidthFor(800, { left: 48, right: 48 }), 704)
})

test('contentWidthFor: 下限 120(视口过窄或边距过大)', () => {
  assert.equal(contentWidthFor(100, DEFAULT_PADDING), 120)
  assert.equal(contentWidthFor(168, DEFAULT_PADDING), 120)
  assert.equal(contentWidthFor(60, { left: 48, right: 48 }), 120)
})

test('contentWidthFor: 边距增大版心宽单调不增', () => {
  const widths = [48, 32, 24, 16, 8].map((p) => contentWidthFor(1000, { left: p, right: p }))
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] <= widths[i - 1])
})

// ---------- 边距取值净化 ----------

test('normalizeScenePadding: 越界钳到 8..48 并取整', () => {
  assert.deepEqual(normalizeScenePadding({ left: 3, right: 99 }, DEFAULT_PADDING), { left: 8, right: 48 })
  assert.deepEqual(normalizeScenePadding({ left: 24.4, right: 24.6 }, DEFAULT_PADDING), { left: 24, right: 25 })
  assert.deepEqual(normalizeScenePadding({ left: 8, right: 48 }, DEFAULT_PADDING), { left: 8, right: 48 })
})

test('normalizeScenePadding: 缺省/非有限分量回退 fallback', () => {
  assert.deepEqual(normalizeScenePadding(undefined, DEFAULT_PADDING), DEFAULT_PADDING)
  assert.deepEqual(normalizeScenePadding(null, DEFAULT_PADDING), DEFAULT_PADDING)
  assert.deepEqual(normalizeScenePadding({}, DEFAULT_PADDING), DEFAULT_PADDING)
  assert.deepEqual(normalizeScenePadding({ left: Number.NaN, right: 'x' }, DEFAULT_PADDING), DEFAULT_PADDING)
  assert.deepEqual(normalizeScenePadding({ left: 30 }, { left: 24, right: 24 }), { left: 30, right: 24 })
})

// ---------- 亮度取值净化 ----------

test('normalizeReaderBrightness: 越界钳到 20..100 并取整', () => {
  assert.equal(normalizeReaderBrightness(150, 100), 100)
  assert.equal(normalizeReaderBrightness(5, 100), 20)
  assert.equal(normalizeReaderBrightness(57.6, 100), 58)
  assert.equal(normalizeReaderBrightness(100, 100), 100)
  assert.equal(normalizeReaderBrightness(20, 100), 20)
})

test('normalizeReaderBrightness: 非有限值回退 fallback', () => {
  assert.equal(normalizeReaderBrightness(Number.NaN, 100), 100)
  assert.equal(normalizeReaderBrightness(Number.POSITIVE_INFINITY, 100), 100)
  assert.equal(normalizeReaderBrightness(undefined, 100), 100)
  assert.equal(normalizeReaderBrightness('80', 100), 100)
  assert.equal(normalizeReaderBrightness(null, 85), 85)
})