import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 漫画缩放/拖动/画质纯逻辑（#168）。
 * 只测手势数学与滤镜输出，不碰 DOM。
 */
const {
  COMIC_ZOOM_MAX,
  COMIC_ZOOM_MIN,
  clampComicZoom,
  clampComicPan,
  comicFilterStyle,
  doubleTapComicZoom,
  normalizeComicQuality,
  pinchComicZoom,
  touchCenter,
  touchDistance,
} = await import('../dist/core/reader/comic-zoom.js')

test('缩放夹在 1–4，坏值回落 1', () => {
  assert.equal(clampComicZoom(0), COMIC_ZOOM_MIN)
  assert.equal(clampComicZoom(9), COMIC_ZOOM_MAX)
  assert.equal(clampComicZoom(2.345), 2.35)
  assert.equal(clampComicZoom(Number.NaN), 1)
  assert.equal(clampComicZoom('3'), 3)
})

test('两指距离与中点', () => {
  assert.equal(touchDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5)
  assert.deepEqual(touchCenter({ x: 10, y: 20 }, { x: 30, y: 40 }), { x: 20, y: 30 })
})

test('双指缩放按距离比例变化并夹住上下限', () => {
  assert.equal(pinchComicZoom(1, 100, 200), 2)
  assert.equal(pinchComicZoom(2, 100, 50), 1)
  assert.equal(pinchComicZoom(3, 100, 300), 4)
  assert.equal(pinchComicZoom(1, 0, 200), 1)
})

test('放大后平移限制在视口内，复位后不能拖', () => {
  assert.deepEqual(clampComicPan({ x: 500, y: 500 }, 2, { width: 400, height: 800 }), {
    x: 200,
    y: 400,
  })
  assert.deepEqual(clampComicPan({ x: 10, y: -10 }, 1, { width: 400, height: 800 }), {
    x: 0,
    y: 0,
  })
})

test('双击在 1 倍时围绕触点放大到 2 倍，再双击复位', () => {
  const zoomed = doubleTapComicZoom(1, { x: 200, y: 400 }, { width: 400, height: 800 })
  assert.equal(zoomed.zoom, 2)
  assert.deepEqual(zoomed.pan, { x: 0, y: 0 })

  const offset = doubleTapComicZoom(1, { x: 100, y: 300 }, { width: 400, height: 800 })
  assert.equal(offset.zoom, 2)
  assert.deepEqual(offset.pan, { x: 100, y: 100 })

  assert.deepEqual(doubleTapComicZoom(2, { x: 100, y: 300 }, { width: 400, height: 800 }), {
    zoom: 1,
    pan: { x: 0, y: 0 },
  })
})

test('画质滤镜：亮度对比度、灰度与墨水屏', () => {
  assert.equal(
    comicFilterStyle({ brightness: 100, contrast: 100, grayscale: false, inkMode: false }),
    'brightness(100%) contrast(100%)',
  )
  assert.equal(
    comicFilterStyle({ brightness: 120, contrast: 90, grayscale: true, inkMode: false }),
    'brightness(120%) contrast(90%) grayscale(1)',
  )
  assert.equal(
    comicFilterStyle({ brightness: 50, contrast: 150, grayscale: true, inkMode: true }),
    'grayscale(1) contrast(1.12) brightness(0.96)',
  )
})

test('画质持久化值夹在 50–150 并取整', () => {
  assert.deepEqual(normalizeComicQuality({ brightness: 20, contrast: 999 }), {
    brightness: 50,
    contrast: 150,
    grayscale: false,
    inkMode: false,
  })
  assert.deepEqual(normalizeComicQuality({ brightness: 118.6, grayscale: true }), {
    brightness: 119,
    contrast: 100,
    grayscale: true,
    inkMode: false,
  })
})
