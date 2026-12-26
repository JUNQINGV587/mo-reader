import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * #t213a 漫画渲染场景纯函数(#194/#213):布局、进度页、像素滤镜、手势判定。
 *
 * 与 reader-scene.test.js 同口径:从 dist/test/comic-scene.js(build:comic-reader
 * 的 esm 打包)导入;这些函数不依赖 DOM/WebGL,是漫画「布局/进度/滤镜/手势」
 * 验收的算术核心。ComicScene 类依赖 DOM(挂载/纹理/手势状态机),不在节点单测范围。
 */
const {
  comicContentWidth,
  comicPageHeight,
  comicPageLayout,
  comicProgressPage,
  comicFilterPixels,
  comicIsTap,
  comicIsDoubleTap,
  comicIsAdjacentSwipe,
  comicIsLongPress,
  comicAdjacentDelta,
  COMIC_PAGE_PLACEHOLDER_HEIGHT,
  COMIC_PAGE_GAP,
  COMIC_MAX_CONTENT_WIDTH,
  TAP_MAX_DISTANCE,
  TAP_MAX_DURATION_MS,
  DOUBLE_TAP_WINDOW_MS,
  ADJACENT_MIN_DX,
  ADJACENT_RATIO,
  LONG_PRESS_MS,
  LONG_PRESS_TOLERANCE,
} = await import('../dist/test/comic-scene.js')

// ---------- 常量口径(与旧 ComicReader.vue / swipe-gesture.ts 对齐) ----------

test('常量:占位高 800 / 页间距 2 / 内容宽上限 900', () => {
  assert.equal(COMIC_PAGE_PLACEHOLDER_HEIGHT, 800)
  assert.equal(COMIC_PAGE_GAP, 2)
  assert.equal(COMIC_MAX_CONTENT_WIDTH, 900)
})

test('常量:手势阈值 tap 12px/320ms、双击窗 320ms、相邻 70px/1.6、长按 500ms/10px', () => {
  assert.equal(TAP_MAX_DISTANCE, 12)
  assert.equal(TAP_MAX_DURATION_MS, 320)
  assert.equal(DOUBLE_TAP_WINDOW_MS, 320)
  assert.equal(ADJACENT_MIN_DX, 70)
  assert.equal(ADJACENT_RATIO, 1.6)
  assert.equal(LONG_PRESS_MS, 500)
  assert.equal(LONG_PRESS_TOLERANCE, 10)
})

// ---------- comicContentWidth ----------

test('comicContentWidth: min(900, vw);窄屏取视口宽', () => {
  assert.equal(comicContentWidth(1280), 900)
  assert.equal(comicContentWidth(901), 900)
  assert.equal(comicContentWidth(900), 900)
  assert.equal(comicContentWidth(600), 600)
  assert.equal(comicContentWidth(1), 1)
})

test('comicContentWidth: 非正/非法回 0', () => {
  assert.equal(comicContentWidth(0), 0)
  assert.equal(comicContentWidth(-5), 0)
  assert.equal(comicContentWidth(Number.NaN), 0)
  assert.equal(comicContentWidth(Number.POSITIVE_INFINITY), 0)
})

// ---------- comicPageHeight ----------

test('comicPageHeight: 未加载按 800 占位', () => {
  assert.equal(comicPageHeight(900, false, 480, 640), 800)
  assert.equal(comicPageHeight(900, false, 0, 0), 800)
})

test('comicPageHeight: 加载后按自然宽高比 pageWidth * nh / nw', () => {
  // 竖图 480×640 → 900 宽时高 1200(与旧 contain-intrinsic 加载后口径一致)
  assert.equal(comicPageHeight(900, true, 480, 640), 1200)
  // 横图 800×480 → 900 宽时高 540
  assert.equal(comicPageHeight(900, true, 800, 800 && 480), 540)
  assert.equal(comicPageHeight(600, true, 480, 640), 800)
})

test('comicPageHeight: 尺寸非法(0/负/NaN)回 800', () => {
  assert.equal(comicPageHeight(900, true, 0, 640), 800)
  assert.equal(comicPageHeight(900, true, 480, 0), 800)
  assert.equal(comicPageHeight(900, true, -1, 100), 800)
  assert.equal(comicPageHeight(900, true, Number.NaN, 100), 800)
  assert.equal(comicPageHeight(0, true, 480, 640), 0)
})

// ---------- comicPageLayout ----------

test('comicPageLayout: 竖图/横图/未加载混合,间距 2,totalHeight 逐页累加', () => {
  const sizes = [
    { naturalWidth: 480, naturalHeight: 640 },
    { naturalWidth: 800, naturalHeight: 480 },
    null,
  ]
  const layout = comicPageLayout(sizes, 900, 2)
  assert.equal(layout.pages.length, 3)
  assert.deepEqual(layout.pages[0], { index: 0, top: 0, height: 1200 })
  assert.deepEqual(layout.pages[1], { index: 1, top: 1202, height: 540 })
  assert.deepEqual(layout.pages[2], { index: 2, top: 1744, height: 800 })
  // 1200 + 2 + 540 + 2 + 800 = 2544? 逐段:0..1200, 1202..1742, 1744..2544
  assert.equal(layout.totalHeight, 2544)
})

test('comicPageLayout: 空页表 → 无页、总高 0', () => {
  const layout = comicPageLayout([], 900, 2)
  assert.deepEqual(layout.pages, [])
  assert.equal(layout.totalHeight, 0)
})

test('comicPageLayout: 单页无尾随间距;自定义间距生效', () => {
  const one = comicPageLayout([{ naturalWidth: 480, naturalHeight: 640 }], 900, 2)
  assert.equal(one.totalHeight, 1200)
  const two = comicPageLayout(
    [{ naturalWidth: 480, naturalHeight: 640 }, { naturalWidth: 480, naturalHeight: 640 }],
    900,
    0,
  )
  assert.equal(two.pages[1].top, 1200)
  assert.equal(two.totalHeight, 2400)
})

test('comicPageLayout: 窄屏内容宽 600 时页高按 600 宽重算', () => {
  const layout = comicPageLayout([{ naturalWidth: 480, naturalHeight: 640 }], 600, 2)
  assert.equal(layout.pages[0].height, 800)
  assert.equal(layout.totalHeight, 800)
})

// ---------- comicProgressPage ----------

const PROGRESS_PAGES = [
  { index: 0, top: 0, height: 1200 },
  { index: 1, top: 1202, height: 540 },
  { index: 2, top: 1744, height: 800 },
]

test('comicProgressPage: 视口中心口径(middle = scrollTop + vh/2,取最后 top<=middle)', () => {
  assert.equal(comicProgressPage(PROGRESS_PAGES, 0, 800), 0)
  assert.equal(comicProgressPage(PROGRESS_PAGES, 1000, 800), 1) // middle 1400 → 1202
  assert.equal(comicProgressPage(PROGRESS_PAGES, 1744, 800), 2) // middle 2144 → 1744
  assert.equal(comicProgressPage(PROGRESS_PAGES, 99999, 800), 2) // 超出 → 最后一页
})

test('comicProgressPage: 边界 middle 恰等于 top 取该页', () => {
  // scrollTop = 1202 - 400 = 802 → middle = 1202 → 页 1
  assert.equal(comicProgressPage(PROGRESS_PAGES, 802, 800), 1)
})

test('comicProgressPage: 空页表回 0', () => {
  assert.equal(comicProgressPage([], 500, 800), 0)
})

// ---------- comicFilterPixels ----------

const Q_DEFAULT = { brightness: 100, contrast: 100, grayscale: false, inkMode: false }

test('comicFilterPixels: 默认画质逐像素不变(恒等)', () => {
  const src = Uint8ClampedArray.from([10, 20, 30, 255, 210, 60, 60, 255, 0, 128, 255, 255])
  const out = comicFilterPixels(src, Q_DEFAULT)
  assert.deepEqual(Array.from(out), Array.from(src))
})

test('comicFilterPixels: 亮度方向(brightness 150 提亮,50 压暗;128 为对比度不动点)', () => {
  const src = Uint8ClampedArray.from([100, 100, 100, 255])
  const up = comicFilterPixels(src, { ...Q_DEFAULT, brightness: 150 })
  // v*1.5 = 150 → (150-128)*1+128 = 150
  assert.equal(up[0], 150)
  const down = comicFilterPixels(src, { ...Q_DEFAULT, brightness: 50 })
  assert.equal(down[0], 50)
})

test('comicFilterPixels: 对比度方向(推离 128:暗者更暗、亮者更亮)', () => {
  const src = Uint8ClampedArray.from([100, 200, 128, 255])
  const out = comicFilterPixels(src, { ...Q_DEFAULT, contrast: 150 })
  // (100-128)*1.5+128 = 86 < 100;(200-128)*1.5+128 = 236 > 200;128 不动
  assert.ok(out[0] < 100, `暗色应更暗(实际 ${out[0]})`)
  assert.ok(out[1] > 200, `亮色应更亮(实际 ${out[1]})`)
  assert.equal(out[2], 128)
})

test('comicFilterPixels: 灰度 R=G=B(luma 0.2126/0.7152/0.0722),alpha 不变', () => {
  const src = Uint8ClampedArray.from([210, 60, 60, 128])
  const out = comicFilterPixels(src, { ...Q_DEFAULT, grayscale: true })
  // luma = 0.2126*210 + 0.7152*60 + 0.0722*60 ≈ 91.9 → 92
  assert.ok(Math.abs(out[0] - out[1]) <= 1 && Math.abs(out[1] - out[2]) <= 1, `灰度应 R=G=B(实际 ${out[0]},${out[1]},${out[2]})`)
  assert.ok(out[0] >= 90 && out[0] <= 94, `luma 值应≈92(实际 ${out[0]})`)
  assert.equal(out[3], 128)
})

test('comicFilterPixels: 墨水屏 R=G=B 且与纯灰度不同(再 contrast 1.12 / brightness 0.96)', () => {
  const src = Uint8ClampedArray.from([210, 60, 60, 255])
  const ink = comicFilterPixels(src, { ...Q_DEFAULT, inkMode: true })
  const gray = comicFilterPixels(src, { ...Q_DEFAULT, grayscale: true })
  assert.ok(Math.abs(ink[0] - ink[1]) <= 1 && Math.abs(ink[1] - ink[2]) <= 1, `墨水屏应 R=G=B(实际 ${ink[0]},${ink[1]},${ink[2]})`)
  // 92 → (92-128)*1.12+128 = 87.68 → *0.96 ≈ 84.2 → 84
  assert.ok(ink[0] >= 82 && ink[0] <= 86, `墨水屏灰值应≈84(实际 ${ink[0]})`)
  assert.ok(Math.abs(ink[0] - gray[0]) > 2, `墨水屏应与纯灰度有差(实际 ink=${ink[0]} gray=${gray[0]})`)
  assert.equal(ink[3], 255)
})

test('comicFilterPixels: 非法 quality 经 normalize(999→150 上限、-5→50 下限)', () => {
  const src = Uint8ClampedArray.from([100, 100, 100, 255])
  const clamped = comicFilterPixels(src, { brightness: 999 })
  const explicit = comicFilterPixels(src, { ...Q_DEFAULT, brightness: 150 })
  assert.equal(clamped[0], explicit[0])
  const low = comicFilterPixels(src, { contrast: -5 })
  const lowExplicit = comicFilterPixels(src, { ...Q_DEFAULT, contrast: 50 })
  assert.equal(low[0], lowExplicit[0])
})

test('comicFilterPixels: alpha 通道一律不变;输出长度 = 输入长度(4 的倍数)', () => {
  const src = Uint8ClampedArray.from([200, 100, 50, 77, 10, 20, 30, 200])
  const out = comicFilterPixels(src, { ...Q_DEFAULT, inkMode: true })
  assert.equal(out.length, src.length)
  assert.equal(out[3], 77)
  assert.equal(out[7], 200)
})

// ---------- 手势判定纯函数 ----------

test('comicIsTap: 位移 <12px 且按住 <320ms 才是 tap(边界排除)', () => {
  assert.equal(comicIsTap(0, 0), true)
  assert.equal(comicIsTap(11, 319), true)
  assert.equal(comicIsTap(12, 0), false) // 位移 =12 不算
  assert.equal(comicIsTap(0, 320), false) // 时长 =320 不算
  assert.equal(comicIsTap(50, 100), false)
})

test('comicIsDoubleTap: 与上次 tap 间隔 <320ms 构成双击(边界排除)', () => {
  assert.equal(comicIsDoubleTap(0), true)
  assert.equal(comicIsDoubleTap(319), true)
  assert.equal(comicIsDoubleTap(320), false)
  assert.equal(comicIsDoubleTap(1000), false)
})

test('comicIsAdjacentSwipe: |dx|>70 且 |dx|>|dy|*1.6(边界排除)', () => {
  assert.equal(comicIsAdjacentSwipe(71, 0), true)
  assert.equal(comicIsAdjacentSwipe(70, 0), false) // =70 不算
  assert.equal(comicIsAdjacentSwipe(-200, 0), true)
  assert.equal(comicIsAdjacentSwipe(81, 50), true) // 81 > 80
  assert.equal(comicIsAdjacentSwipe(80, 50), false) // 80 = 50*1.6 不算
  assert.equal(comicIsAdjacentSwipe(100, 60), true) // 100 > 96
  assert.equal(comicIsAdjacentSwipe(-71, -200), false) // 71 < 320
  assert.equal(comicIsAdjacentSwipe(30, 0), false)
})

test('comicIsLongPress: 按住 >=500ms 且位移 <10px(边界:499ms 不算、10px 不算)', () => {
  assert.equal(comicIsLongPress(500, 0), true)
  assert.equal(comicIsLongPress(499, 0), false)
  assert.equal(comicIsLongPress(500, 10), false)
  assert.equal(comicIsLongPress(500, 9), true)
  assert.equal(comicIsLongPress(1000, 5), true)
  assert.equal(comicIsLongPress(300, 0), false)
})

test('长按不触发 tap:500ms 按住超出 tap 时长窗,且相邻滑动判定不依赖长按', () => {
  assert.equal(comicIsTap(0, 500), false) // 长按时长 ≥320 → 非 tap
  assert.equal(comicIsTap(0, 499), false)
  // 长按后位移 <10px,也不会满足相邻滑动(|dx|>70)
  assert.equal(comicIsAdjacentSwipe(5, 5), false)
})

test('comicAdjacentDelta: 左滑(dx<0)→ +1(下一页),右滑 → -1', () => {
  assert.equal(comicAdjacentDelta(-200), 1)
  assert.equal(comicAdjacentDelta(200), -1)
})