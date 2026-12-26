// #194 t214a:PDF 阅读 scene 纯函数单测(node;import dist/test/pdf-scene.js,先 npm run build:pdf-reader)。
// 覆盖卡片约定的接缝:常量 / 缩放与页号夹取 / 适应宽度缩放 / 版式布局 / 提示文案与错误口径。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const mod = await import('../dist/test/pdf-scene.js')
const {
  PDF_ZOOM_MIN,
  PDF_ZOOM_MAX,
  PDF_ZOOM_STEP,
  PDF_LOADING_TEXT,
  PDF_FALLBACK_PAGE_WIDTH,
  PDF_FALLBACK_PAGE_HEIGHT,
  pdfClampZoom,
  pdfClampPage,
  pdfFitScale,
  pdfPageLayout,
  pdfZoomLabel,
  pdfErrorText,
  pdfCauseText,
  pdfIsCancelError,
  pdfUnavailableMessage,
} = mod

// ---------- 常量 ----------

test('缩放与提示文案常量照旧 reader 口径', () => {
  assert.equal(PDF_ZOOM_MIN, 50)
  assert.equal(PDF_ZOOM_MAX, 300)
  assert.equal(PDF_ZOOM_STEP, 10)
  assert.equal(PDF_LOADING_TEXT, '正在加载原版 PDF…')
  assert.equal(PDF_FALLBACK_PAGE_WIDTH, 595)
  assert.equal(PDF_FALLBACK_PAGE_HEIGHT, 842)
})

// ---------- pdfClampZoom ----------

test('pdfClampZoom:常规值与边界原样/夹取', () => {
  assert.equal(pdfClampZoom(150), 150)
  assert.equal(pdfClampZoom(100), 100)
  assert.equal(pdfClampZoom(301), 300)
  assert.equal(pdfClampZoom(49), 50)
  assert.equal(pdfClampZoom(-20), 50)
  assert.equal(pdfClampZoom(999), 300)
})

test('pdfClampZoom:小数取整后夹取', () => {
  assert.equal(pdfClampZoom(123.6), 124)
  assert.equal(pdfClampZoom(123.4), 123)
  assert.equal(pdfClampZoom(209.75), 210)
})

test('pdfClampZoom:非有限值回 100', () => {
  assert.equal(pdfClampZoom(NaN), 100)
  assert.equal(pdfClampZoom(Number.POSITIVE_INFINITY), 100)
  assert.equal(pdfClampZoom(Number.NEGATIVE_INFINITY), 100)
})

// ---------- pdfClampPage ----------

test('pdfClampPage:常规页号与边界夹取', () => {
  assert.equal(pdfClampPage(0, 3), 0)
  assert.equal(pdfClampPage(1, 3), 1)
  assert.equal(pdfClampPage(2, 3), 2)
  assert.equal(pdfClampPage(-5, 3), 0)
  assert.equal(pdfClampPage(99, 3), 2)
  assert.equal(pdfClampPage(1.7, 3), 1) // floor
  assert.equal(pdfClampPage(3, 3), 2)
})

test('pdfClampPage:非有限值与空文档回 0', () => {
  assert.equal(pdfClampPage(1, 0), 0)
  assert.equal(pdfClampPage(0, 0), 0)
  assert.equal(pdfClampPage(NaN, 3), 0)
  assert.equal(pdfClampPage(Number.POSITIVE_INFINITY, 3), 0)
  assert.equal(pdfClampPage(1, Number.NaN), 0) // 总页数非有限视为 0 页
  assert.equal(pdfClampPage(1, -2), 0) // 负页数视为 0 页
})

// ---------- pdfFitScale ----------

test('pdfFitScale:常规 A4 竖版 1280 宽', () => {
  // available = 1280 - 32 = 1248; 1248 / 595 ≈ 2.0974789915966385
  assert.equal(pdfFitScale(595, 1280), 1248 / 595)
})

test('pdfFitScale:视口过窄时 available 有 120 下限', () => {
  assert.equal(pdfFitScale(595, 100), 120 / 595) // max(120, 68) = 120
  assert.equal(pdfFitScale(595, 32), 120 / 595)
})

test('pdfFitScale:上下限 0.05 / 3', () => {
  assert.equal(pdfFitScale(100, 1280), 3) // 12.48 → 3
  assert.equal(pdfFitScale(59500, 1280), 0.05) // 0.021 → 0.05
})

test('pdfFitScale:非法页宽回 1;非法视口宽按 640 处理', () => {
  assert.equal(pdfFitScale(0, 1280), 1)
  assert.equal(pdfFitScale(-5, 1280), 1)
  assert.equal(pdfFitScale(Number.NaN, 1280), 1)
  // vw 非有限 → 640(旧 `?? 640` 口径);available = 608
  assert.equal(pdfFitScale(595, Number.NaN), 608 / 595)
})

// ---------- pdfPageLayout ----------

test('pdfPageLayout:A4 竖版 zoom 100,高于视口顶对齐', () => {
  const layout = pdfPageLayout({
    viewportW: 1280,
    viewportH: 800,
    pageW: 595,
    pageH: 842,
    zoom: 100,
    fitWidth: false,
    scrollY: 0,
  })
  assert.equal(layout.scale, 1)
  assert.equal(layout.drawW, 595)
  assert.equal(layout.drawH, 842)
  assert.equal(layout.dx, 342.5) // (1280 - 595) / 2
  assert.equal(layout.contentH, 842)
  assert.equal(layout.maxScroll, 42) // 842 - 800
  assert.equal(layout.scrollY, 0)
  assert.equal(layout.dy, 0) // contentH > vh → dy = -scrollY
})

test('pdfPageLayout:scrollY 夹取到 [0, maxScroll]', () => {
  const base = {
    viewportW: 1280,
    viewportH: 800,
    pageW: 595,
    pageH: 842,
    zoom: 100,
    fitWidth: false,
  }
  const clampedHigh = pdfPageLayout({ ...base, scrollY: 100 })
  assert.equal(clampedHigh.scrollY, 42)
  assert.equal(clampedHigh.dy, -42)
  const clampedLow = pdfPageLayout({ ...base, scrollY: -10 })
  assert.equal(clampedLow.scrollY, 0)
  assert.equal(clampedLow.dy, 0)
  const clampedNaN = pdfPageLayout({ ...base, scrollY: Number.NaN })
  assert.equal(clampedNaN.scrollY, 0)
})

test('pdfPageLayout:fitWidth 撑满视口宽,dx 为边距一半', () => {
  const layout = pdfPageLayout({
    viewportW: 1280,
    viewportH: 800,
    pageW: 595,
    pageH: 842,
    zoom: 100, // fitWidth 时 zoom 字段不参与
    fitWidth: true,
    scrollY: 0,
  })
  const scale = 1248 / 595
  assert.equal(layout.scale, scale)
  assert.ok(Math.abs(layout.drawW - 1248) < 1e-9)
  assert.ok(Math.abs(layout.drawH - 842 * scale) < 1e-9)
  assert.ok(Math.abs(layout.dx - 16) < 1e-9) // (1280 - 1248) / 2
  assert.ok(Math.abs(layout.maxScroll - (842 * scale - 800)) < 1e-9)
  assert.equal(layout.scrollY, 0)
  assert.equal(layout.dy, 0)
})

test('pdfPageLayout:zoom 150 放大后尺寸与 maxScroll', () => {
  const layout = pdfPageLayout({
    viewportW: 1280,
    viewportH: 800,
    pageW: 595,
    pageH: 842,
    zoom: 150,
    fitWidth: false,
    scrollY: 0,
  })
  assert.equal(layout.scale, 1.5)
  assert.equal(layout.drawW, 892.5)
  assert.equal(layout.drawH, 1263)
  assert.equal(layout.dx, 193.75) // (1280 - 892.5) / 2
  assert.equal(layout.maxScroll, 463) // 1263 - 800
})

test('pdfPageLayout:小页垂直居中,无滚动', () => {
  const layout = pdfPageLayout({
    viewportW: 1280,
    viewportH: 800,
    pageW: 200,
    pageH: 100,
    zoom: 100,
    fitWidth: false,
    scrollY: 50,
  })
  assert.equal(layout.maxScroll, 0)
  assert.equal(layout.scrollY, 0) // 无滚动空间时强制回 0
  assert.equal(layout.dy, 350) // (800 - 100) / 2
})

test('pdfPageLayout:横版页水平垂直都居中', () => {
  const layout = pdfPageLayout({
    viewportW: 1280,
    viewportH: 800,
    pageW: 842,
    pageH: 595,
    zoom: 100,
    fitWidth: false,
    scrollY: 0,
  })
  assert.equal(layout.dx, 219) // (1280 - 842) / 2
  assert.equal(layout.dy, 102.5) // (800 - 595) / 2
  assert.equal(layout.maxScroll, 0)
})

test('pdfPageLayout:非法输入全部输出有限值', () => {
  const layout = pdfPageLayout({
    viewportW: Number.NaN,
    viewportH: Number.NaN,
    pageW: Number.NaN,
    pageH: Number.NaN,
    zoom: Number.NaN,
    fitWidth: false,
    scrollY: Number.NaN,
  })
  for (const key of ['scale', 'drawW', 'drawH', 'dx', 'dy', 'contentH', 'maxScroll', 'scrollY']) {
    assert.ok(Number.isFinite(layout[key]), `${key} 应为有限值,实际 ${layout[key]}`)
  }
  assert.equal(layout.scale, 1) // zoom NaN → 100 → 1
})

test('pdfPageLayout:fitWidth 且页宽非法时按 1 处理', () => {
  const layout = pdfPageLayout({
    viewportW: 1280,
    viewportH: 800,
    pageW: Number.NaN,
    pageH: 842,
    zoom: 100,
    fitWidth: true,
    scrollY: 0,
  })
  assert.equal(layout.scale, 1) // pdfFitScale 非法页宽回 1
  assert.equal(layout.drawW, 0) // 页宽非法 → 绘制宽 0
})

// ---------- pdfZoomLabel ----------

test('pdfZoomLabel:常规百分比与适应宽度', () => {
  assert.equal(pdfZoomLabel(150, false), '150%')
  assert.equal(pdfZoomLabel(210, true), '适应宽度') // fitWidth 时数值不参与
  assert.equal(pdfZoomLabel(Number.NaN, false), '100%') // 非有限按 100
  assert.equal(pdfZoomLabel(301, false), '300%') // 夹取后展示
  assert.equal(pdfZoomLabel(0, true), '适应宽度')
})

// ---------- pdfErrorText / pdfCauseText / pdfIsCancelError ----------

test('pdfErrorText:三类错误文案', () => {
  assert.equal(pdfErrorText('no-src', 'anything'), '没有可用的原版 PDF 地址')
  assert.equal(pdfErrorText('load', 'boom'), '原版 PDF 加载失败：boom')
  assert.equal(pdfErrorText('render', 'boom', 2), '第 3 页渲染失败：boom')
  assert.equal(pdfErrorText('render', 'x'), '第 1 页渲染失败：x') // page 缺省 0
})

test('pdfErrorText:空白消息回「未知错误」', () => {
  assert.equal(pdfErrorText('load', ''), '原版 PDF 加载失败：未知错误')
  assert.equal(pdfErrorText('load', '  x  '), '原版 PDF 加载失败：x')
  assert.equal(pdfErrorText('render', '   ', 1), '第 2 页渲染失败：未知错误')
})

test('pdfCauseText:Error 取 message,其他照 String,空白回「未知错误」', () => {
  assert.equal(pdfCauseText(new Error('x')), 'x')
  assert.equal(pdfCauseText('str'), 'str')
  assert.equal(pdfCauseText(null), '未知错误')
  assert.equal(pdfCauseText(''), '未知错误')
  assert.equal(pdfCauseText('   '), '未知错误')
  assert.equal(pdfCauseText(42), '42')
  assert.equal(pdfCauseText(undefined), '未知错误')
})

// ---------- #t214c:不可用态消息透传(pdfUnavailableMessage)----------

test('pdfUnavailableMessage:宿主给定消息逐字透传(仅去首尾空白)', () => {
  assert.equal(pdfUnavailableMessage('这本书没有 PDF 原文件，只能阅读文本模式'), '这本书没有 PDF 原文件，只能阅读文本模式')
  assert.equal(pdfUnavailableMessage('  原文件缺失，重新导入同一个 PDF 即可恢复原版阅读  '), '原文件缺失，重新导入同一个 PDF 即可恢复原版阅读')
  assert.equal(pdfUnavailableMessage('原版 PDF 不可用'), '原版 PDF 不可用')
})

test('pdfUnavailableMessage:未给/空串/全空白回默认 no-src 文案', () => {
  assert.equal(pdfUnavailableMessage(), '没有可用的原版 PDF 地址')
  assert.equal(pdfUnavailableMessage(''), '没有可用的原版 PDF 地址')
  assert.equal(pdfUnavailableMessage('   \n '), '没有可用的原版 PDF 地址')
  assert.equal(pdfUnavailableMessage(42), '没有可用的原版 PDF 地址') // 非字符串照默认
})

test('pdfIsCancelError:按名字或消息识别渲染取消', () => {
  assert.equal(pdfIsCancelError({ name: 'RenderingCancelledException', message: '' }), true)
  assert.equal(pdfIsCancelError(new Error('Rendering cancelled')), true) // 消息含 cancel
  assert.equal(pdfIsCancelError(new Error('RenderingCancelledException')), true)
  assert.equal(pdfIsCancelError(new Error('boom')), false)
  assert.equal(pdfIsCancelError(null), false)
  assert.equal(pdfIsCancelError({}), false)
})
