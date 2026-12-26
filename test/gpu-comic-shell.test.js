import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 漫画壳层纯逻辑单测(#194 规格 #213 第二张卡 t213b)。
 * 只测 comic-shell.ts 导出的纯函数(布局/命中/焦点/语义节点),不碰 DOM;
 * ComicShell 类(依赖渲染器/DOM)由 E2E gpu-comic-reader-smoke-gpu 覆盖。
 * 从 dist/test/comic-shell.js 导入(build:comic-reader 的 esm 产物,与
 * gpu-comic-reader.test.js 从 dist/test/comic-scene.js 导入同口径)。
 */
const {
  scenePageRects,
  comicShellLayout,
  comicShellHit,
  comicShellFocusOrder,
  comicShellNextFocus,
  comicShellAdjustSlider,
  comicShellEscape,
  comicShellNodes,
} = await import('../dist/test/comic-shell.js')

/** 默认桌面视口 1280×800(与 E2E 冒烟页一致)。 */
const VW = 1280
const VH = 800
/** 默认质量态(t213a 构造默认)。 */
const QUALITY = { brightness: 100, contrast: 100, grayscale: false, inkMode: false }
/** 冒烟夹具页几何:contentWidth=min(900,1280)=900,页高 1200/540/1200/800(占位)。 */
const PAGES = [
  { index: 0, top: 0, height: 1200 },
  { index: 1, top: 1200, height: 540 },
  { index: 2, top: 1202, height: 1200 },
  { index: 3, top: 2402, height: 800 },
]

/** 默认布局状态;覆盖字段即改。 */
const baseState = (over = {}) => ({
  title: '第三章 云端漫步',
  local: true,
  qualityOpen: false,
  broken: 0,
  total: 4,
  failed: [],
  quality: { ...QUALITY },
  scrollTop: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  pages: PAGES,
  ...over,
})

const inViewport = (rect, vw = VW, vh = VH) => {
  assert.ok(rect, 'rect 应存在')
  assert.ok(rect.x >= 0 && rect.y >= 0, `rect 原点应在视口内(${JSON.stringify(rect)})`)
  assert.ok(rect.x + rect.width <= vw + 0.001, `rect 右缘不应越界(${JSON.stringify(rect)})`)
  assert.ok(rect.y + rect.height <= vh + 0.001, `rect 下缘不应越界(${JSON.stringify(rect)})`)
  assert.ok(rect.width > 0 && rect.height > 0, `rect 尺寸应为正(${JSON.stringify(rect)})`)
}

// ---------------------------------------------------------------- scenePageRects

test('scenePageRects:非场景/无 pages 一律回空数组,正常场景回只读副本', () => {
  assert.deepEqual(scenePageRects(null), [])
  assert.deepEqual(scenePageRects(undefined), [])
  assert.deepEqual(scenePageRects({}), [])
  assert.deepEqual(scenePageRects({ pages: 'not-an-array' }), [])
  const scene = { pages: PAGES.map((p) => ({ ...p })) }
  const rects = scenePageRects(scene)
  assert.deepEqual(rects, PAGES)
  assert.notEqual(rects, scene.pages, '应回副本而非原数组引用')
  rects.push({ index: 9, top: 0, height: 1 })
  assert.equal(scene.pages.length, 4, '改副本不应影响场景原数组')
})

// ---------------------------------------------------------------- comicShellLayout:顶条

test('comicShellLayout 桌面默认:顶条/返回/画质钮/徽标/标题,无面板无错误条', () => {
  const layout = comicShellLayout(VW, VH, baseState())
  assert.deepEqual(layout.topbar, { x: 0, y: 0, width: VW, height: 48 })
  assert.deepEqual(layout.back, { x: 8, y: 2, width: 44, height: 44 })
  assert.deepEqual(layout.qualityToggle, { x: VW - 72, y: 2, width: 64, height: 44 })
  inViewport(layout.back)
  inViewport(layout.qualityToggle)
  assert.equal(layout.badge.text, '本地')
  inViewport(layout.badge)
  assert.ok(layout.badge.x + layout.badge.width <= layout.qualityToggle.x, '徽标应在画质钮左侧')
  assert.equal(layout.title.text, '第三章 云端漫步')
  assert.equal(layout.panel, null)
  assert.equal(layout.errorBar, null)
  assert.deepEqual(layout.pageRetries, [])
  assert.equal(layout.empty, null)
})

test('comicShellLayout:无标题时 title 为 null;local=false 徽标为「在线」', () => {
  const layout = comicShellLayout(VW, VH, baseState({ title: '', local: false }))
  assert.equal(layout.title, null)
  assert.equal(layout.badge.text, '在线')
})

// ---------------------------------------------------------------- comicShellLayout:画质面板

test('comicShellLayout 面板打开:居中 360 宽、行序正确、标签带实时值、全在视口内', () => {
  const layout = comicShellLayout(VW, VH, baseState({ qualityOpen: true }))
  const panel = layout.panel
  assert.ok(panel, '面板应存在')
  assert.equal(panel.width, 360)
  assert.equal(panel.x, (VW - 360) / 2)
  assert.ok(panel.y >= 48, '面板应在顶条下方')
  assert.ok(panel.y + panel.height <= VH, '面板不应越过视口下缘')
  inViewport(panel)
  inViewport(panel.backdrop)
  const { brightness, contrast, grayscale, ink, reset } = panel
  assert.equal(brightness.label, '亮度 100%')
  assert.equal(contrast.label, '对比度 100%')
  assert.equal(grayscale.label, '灰度')
  assert.equal(ink.label, '墨水屏')
  assert.ok(brightness.y < contrast.y && contrast.y < grayscale.y && grayscale.y < ink.y && ink.y < reset.y,
    '行序应为 亮度→对比度→灰度→墨水屏→复位')
  for (const row of [brightness, contrast, grayscale, ink, reset]) inViewport(row)
  // 滑条行内:轨道在行内,标签在轨道左侧
  assert.ok(brightness.track.x >= brightness.x && brightness.track.x + brightness.track.width <= brightness.x + brightness.width,
    '亮度轨道应在行宽内')
  assert.ok(brightness.track.width > 0 && brightness.track.height > 0)
  assert.ok(contrast.track.width > 0)
})

test('comicShellLayout 面板:质量值变化反映在标签;短视口下面板压缩不越界', () => {
  const layout = comicShellLayout(VW, VH, baseState({
    qualityOpen: true,
    quality: { brightness: 105, contrast: 80, grayscale: true, inkMode: false },
  }))
  assert.equal(layout.panel.brightness.label, '亮度 105%')
  assert.equal(layout.panel.contrast.label, '对比度 80%')
  // 短视口(vh=360):面板应压缩到视口内,行不越界
  const short = comicShellLayout(390, 360, baseState({ qualityOpen: true }))
  assert.ok(short.panel.y + short.panel.height <= 360, `短视口面板应压缩(实际 bottom=${short.panel.y + short.panel.height})`)
  inViewport(short.panel, 390, 360)
  inViewport(short.panel.brightness, 390, 360)
  inViewport(short.panel.reset, 390, 360)
})

// ---------------------------------------------------------------- comicShellLayout:错误条/空态

test('comicShellLayout 错误条:broken>0 才有,文案全角括号,重试钮在条内', () => {
  const layout = comicShellLayout(VW, VH, baseState({ broken: 2, total: 4 }))
  const bar = layout.errorBar
  assert.ok(bar, '错误条应存在')
  assert.equal(bar.text, '部分图片加载失败（2 / 4 页）')
  inViewport(bar)
  inViewport(bar.retry)
  assert.ok(bar.retry.x > bar.x && bar.retry.x + bar.retry.width <= bar.x + bar.width, '重试钮应在条内右侧')
  const noBar = comicShellLayout(VW, VH, baseState({ broken: 0 }))
  assert.equal(noBar.errorBar, null)
})

test('comicShellLayout 空态:total=0 才有「（本章没有图片）」,不盖屏幕中心', () => {
  const layout = comicShellLayout(VW, VH, baseState({ total: 0 }))
  const empty = layout.empty
  assert.ok(empty, '空态应存在')
  assert.equal(empty.text, '（本章没有图片）')
  inViewport(empty)
  // 中心像素 (640,400) 必须仍是纯背景:t213a 步骤8 断言 pixelAt(640,400) 为深色。
  assert.ok(empty.y + empty.height <= VH / 2, `空态文本不应覆盖视口中心(实际 bottom=${empty.y + empty.height})`)
  const nonEmpty = comicShellLayout(VW, VH, baseState({ total: 4 }))
  assert.equal(nonEmpty.empty, null)
})

// ---------------------------------------------------------------- comicShellLayout:失败页重试

test('comicShellLayout 页重试:仅失败页且页 rect 与视口相交才有;按钮 240×44 居中于可见页', () => {
  // scrollTop=0:第 3 页(top=2402)不可见 → 无重试钮
  const hidden = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [3] }))
  assert.deepEqual(hidden.pageRetries, [])
  // scrollTop=2402:第 3 页满屏可见(2402..3202)→ 重试钮在页中心 (640,400)
  const visible = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [3], scrollTop: 2402 }))
  assert.equal(visible.pageRetries.length, 1)
  assert.equal(visible.pageRetries[0].index, 3)
  const rect = visible.pageRetries[0].rect
  assert.equal(rect.width, 240)
  assert.equal(rect.height, 44)
  assert.equal(rect.x + rect.width / 2, 640)
  assert.equal(rect.y + rect.height / 2, 400)
  inViewport(rect)
  // 部分可见:页 1(top=1200,高 540),scrollTop=1000 → 屏上 200..740 全可见;
  // 造一个跨下缘的页:scrollTop=1600 → 页 1 屏上 -400..140 → 可见部分 0..140,中心 y=70
  const partial = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [1], scrollTop: 1600 }))
  assert.equal(partial.pageRetries.length, 1)
  const prect = partial.pageRetries[0].rect
  assert.ok(prect.y >= 0 && prect.y + prect.height <= 140, `部分可见页重试钮应在可见区内(${JSON.stringify(prect)})`)
  // broken 计数在但 failed 列表空 → 无重试钮
  const other = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [], scrollTop: 0 }))
  assert.deepEqual(other.pageRetries, [])
})

test('comicShellLayout 页重试:缩放/平移后按钮跟随页中心', () => {
  // zoom=2,页 0 中心内容坐标 (450+pageX, 600);pageX=(1280-900)/2=190 → 中心 (640,600)
  // 屏幕:y = 400 + 0 + 2*(600 - 400 - 0) = 800 → 超出下缘;取 scrollTop=400:
  // y = 400 + 2*(600-400-400) = 0 → 中心在顶缘;按钮夹在可见区内
  const layout = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [0], scrollTop: 400, zoom: 2 }))
  assert.equal(layout.pageRetries.length, 1)
  const rect = layout.pageRetries[0].rect
  assert.ok(rect.y >= 0, `缩放后重试钮不应越出视口(${JSON.stringify(rect)})`)
  inViewport(rect)
})

// ---------------------------------------------------------------- comicShellHit

test('comicShellHit 面板关闭:返回/画质钮命中,空白区不命中', () => {
  const layout = comicShellLayout(VW, VH, baseState())
  assert.equal(comicShellHit(layout, 30, 24), 'comic-back')
  assert.equal(comicShellHit(layout, VW - 40, 24), 'comic-quality-toggle')
  assert.equal(comicShellHit(layout, 640, 400), null)
  assert.equal(comicShellHit(layout, 2, 500), null)
  assert.equal(comicShellHit(layout, -5, 24), null)
})

test('comicShellHit 错误条:仅重试钮命中,文案区不命中', () => {
  const layout = comicShellLayout(VW, VH, baseState({ broken: 1, total: 4 }))
  const bar = layout.errorBar
  assert.ok(bar)
  assert.equal(comicShellHit(layout, bar.retry.x + bar.retry.width / 2, bar.retry.y + bar.retry.height / 2), 'comic-retry')
  assert.equal(comicShellHit(layout, bar.x + 20, bar.y + bar.height / 2), null)
})

test('comicShellHit 页重试钮命中自身 id', () => {
  const layout = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [3], scrollTop: 2402 }))
  const rect = layout.pageRetries[0].rect
  assert.equal(comicShellHit(layout, rect.x + rect.width / 2, rect.y + rect.height / 2), 'comic-page-retry-3')
})

test('comicShellHit 面板打开:行控件优先,面板内空白不命中,面板外回 backdrop', () => {
  const layout = comicShellLayout(VW, VH, baseState({ qualityOpen: true }))
  const panel = layout.panel
  assert.equal(comicShellHit(layout, panel.brightness.x + 10, panel.brightness.y + panel.brightness.height / 2), 'comic-brightness-slider')
  assert.equal(comicShellHit(layout, panel.contrast.x + 10, panel.contrast.y + panel.contrast.height / 2), 'comic-contrast-slider')
  assert.equal(comicShellHit(layout, panel.grayscale.x + 10, panel.grayscale.y + panel.grayscale.height / 2), 'comic-grayscale-toggle')
  assert.equal(comicShellHit(layout, panel.ink.x + 10, panel.ink.y + panel.ink.height / 2), 'comic-ink-toggle')
  assert.equal(comicShellHit(layout, panel.reset.x + 10, panel.reset.y + panel.reset.height / 2), 'comic-quality-reset')
  // 面板内 padding 区:不命中也不穿透
  assert.equal(comicShellHit(layout, panel.x + 2, panel.y + 2), null)
  // 面板外(含顶条区域,被 backdrop 盖住):回 backdrop
  assert.equal(comicShellHit(layout, 30, 24), 'comic-quality-backdrop')
  assert.equal(comicShellHit(layout, 100, 500), 'comic-quality-backdrop')
})

// ---------------------------------------------------------------- 焦点

test('comicShellFocusOrder:顶条→面板→错误重试→页重试;标题/徽标/空态不入焦点序', () => {
  const closed = comicShellFocusOrder(comicShellLayout(VW, VH, baseState()))
  assert.deepEqual(closed, ['comic-back', 'comic-quality-toggle'])
  const open = comicShellFocusOrder(comicShellLayout(VW, VH, baseState({ qualityOpen: true })))
  assert.deepEqual(open, [
    'comic-back',
    'comic-quality-toggle',
    'comic-brightness-slider',
    'comic-contrast-slider',
    'comic-grayscale-toggle',
    'comic-ink-toggle',
    'comic-quality-reset',
  ])
  const withErrors = comicShellFocusOrder(comicShellLayout(VW, VH, baseState({
    qualityOpen: true, broken: 1, failed: [3], scrollTop: 2402,
  })))
  assert.deepEqual(withErrors.slice(-2), ['comic-retry', 'comic-page-retry-3'])
  const emptyOnly = comicShellFocusOrder(comicShellLayout(VW, VH, baseState({ total: 0 })))
  assert.deepEqual(emptyOnly, ['comic-back', 'comic-quality-toggle'])
})

test('comicShellNextFocus:Tab/Shift+Tab/方向键循环,空序回 null,未知当前从头部起', () => {
  const order = ['a', 'b', 'c']
  assert.equal(comicShellNextFocus('a', 'Tab', order), 'b')
  assert.equal(comicShellNextFocus('c', 'Tab', order), 'a', 'Tab 应首尾循环')
  assert.equal(comicShellNextFocus(null, 'Tab', order), 'a')
  assert.equal(comicShellNextFocus('b', 'Shift+Tab', order), 'a')
  assert.equal(comicShellNextFocus('a', 'Shift+Tab', order), 'c', 'Shift+Tab 应逆向循环')
  assert.equal(comicShellNextFocus(null, 'Shift+Tab', order), 'c')
  assert.equal(comicShellNextFocus('b', 'ArrowRight', order), 'c')
  assert.equal(comicShellNextFocus('c', 'ArrowRight', order), 'a')
  assert.equal(comicShellNextFocus('b', 'ArrowDown', order), 'c')
  assert.equal(comicShellNextFocus('c', 'ArrowLeft', order), 'b')
  assert.equal(comicShellNextFocus('c', 'ArrowUp', order), 'b')
  assert.equal(comicShellNextFocus('a', 'Enter', order), null, 'Enter 不是移焦键')
  assert.equal(comicShellNextFocus('a', 'Tab', []), null)
  assert.equal(comicShellNextFocus('zzz', 'Tab', order), 'a', '当前不在序中:Tab 从头起')
})

test('comicShellAdjustSlider:±5 步进并夹在 50..150', () => {
  assert.equal(comicShellAdjustSlider(100, 5), 105)
  assert.equal(comicShellAdjustSlider(100, -5), 95)
  assert.equal(comicShellAdjustSlider(150, 5), 150)
  assert.equal(comicShellAdjustSlider(50, -5), 50)
  assert.equal(comicShellAdjustSlider(52, -5), 50)
  assert.equal(comicShellAdjustSlider(148, 5), 150)
})

test('comicShellEscape:面板开→关面板;面板关→返回', () => {
  assert.equal(comicShellEscape(true), 'close-panel')
  assert.equal(comicShellEscape(false), 'back')
})

// ---------------------------------------------------------------- comicShellNodes

test('comicShellNodes 默认:返回/标题/徽标/画质钮/面板关闭时无面板节点,名称全非空', () => {
  const layout = comicShellLayout(VW, VH, baseState())
  const nodes = comicShellNodes({ layout, quality: QUALITY, local: true })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const focusOrder = comicShellFocusOrder(layout)
  assert.equal(byId.get('comic-back').role, 'button')
  assert.equal(byId.get('comic-back').name, '返回')
  assert.ok(focusOrder.includes('comic-back'), '返回应焦点可达')
  assert.equal(byId.get('comic-title').role, 'heading')
  assert.equal(byId.get('comic-title').name, '第三章 云端漫步')
  assert.equal(byId.get('comic-badge').role, 'status')
  assert.equal(byId.get('comic-badge').name, '本地')
  assert.equal(byId.get('comic-quality-toggle').role, 'button')
  assert.equal(byId.get('comic-quality-toggle').name, '画质')
  assert.ok(focusOrder.includes('comic-quality-toggle'), '画质钮应焦点可达')
  assert.ok(!focusOrder.includes('comic-title') && !focusOrder.includes('comic-badge'), '标题/徽标不可聚焦')
  assert.equal(byId.get('comic-quality-toggle').states.expanded, false)
  assert.equal(byId.has('comic-brightness-slider'), false, '面板关闭不应有滑条节点')
  assert.equal(byId.has('comic-empty'), false)
  for (const n of nodes) {
    assert.ok(n.name && n.name.trim().length > 0, `节点 ${n.id} 的 name 必须非空`)
    assert.ok(n.bounds, `节点 ${n.id} 应有 bounds`)
    inViewport(n.bounds)
  }
  assert.equal(new Set(nodes.map((n) => n.id)).size, nodes.length, 'id 应唯一')
})

test('comicShellNodes 面板打开:滑条/开关/复位节点,checked 与实时值反映质量', () => {
  const layout = comicShellLayout(VW, VH, baseState({
    qualityOpen: true,
    quality: { brightness: 105, contrast: 90, grayscale: true, inkMode: false },
  }))
  const nodes = comicShellNodes({ layout, quality: { brightness: 105, contrast: 90, grayscale: true, inkMode: false }, local: true })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const bright = byId.get('comic-brightness-slider')
  assert.equal(bright.role, 'status', 'SemanticRole 无 slider,滑条用 status')
  assert.equal(bright.name, '亮度 105%')
  assert.ok(comicShellFocusOrder(layout).includes('comic-brightness-slider'), '滑条应焦点可达')
  assert.equal(byId.get('comic-contrast-slider').name, '对比度 90%')
  assert.equal(byId.get('comic-grayscale-toggle').states.checked, true)
  assert.equal(byId.get('comic-ink-toggle').states.checked, false)
  assert.equal(byId.get('comic-quality-reset').name, '复位')
  assert.ok(comicShellFocusOrder(layout).includes('comic-quality-reset'), '复位应焦点可达')
  assert.equal(byId.get('comic-quality-toggle').states.expanded, true)
})

test('comicShellNodes 错误/空态/页重试/local 徽标节点', () => {
  const errLayout = comicShellLayout(VW, VH, baseState({ broken: 2, total: 4 }))
  const errNodes = comicShellNodes({ layout: errLayout, quality: QUALITY, local: false })
  const errById = new Map(errNodes.map((n) => [n.id, n]))
  assert.equal(errById.get('comic-error').role, 'alert')
  assert.equal(errById.get('comic-error').name, '部分图片加载失败（2 / 4 页）')
  assert.equal(errById.get('comic-retry').role, 'button')
  assert.equal(errById.get('comic-retry').name, '重试')
  assert.ok(comicShellFocusOrder(errLayout).includes('comic-retry'), '错误重试应焦点可达')
  assert.equal(errById.get('comic-badge').name, '在线')

  const emptyNodes = comicShellNodes({ layout: comicShellLayout(VW, VH, baseState({ total: 0 })), quality: QUALITY, local: true })
  const emptyById = new Map(emptyNodes.map((n) => [n.id, n]))
  assert.equal(emptyById.get('comic-empty').role, 'status')
  assert.equal(emptyById.get('comic-empty').name, '（本章没有图片）')

  const pageLayout = comicShellLayout(VW, VH, baseState({ broken: 1, failed: [3], scrollTop: 2402 }))
  const pageNodes = comicShellNodes({ layout: pageLayout, quality: QUALITY, local: true })
  const pageById = new Map(pageNodes.map((n) => [n.id, n]))
  assert.equal(pageById.get('comic-page-retry-3').role, 'button')
  assert.equal(pageById.get('comic-page-retry-3').name, '第 4 页加载失败，点重试', '页码应为 index+1')
  assert.ok(comicShellFocusOrder(pageLayout).includes('comic-page-retry-3'), '页重试应焦点可达')
})

test('comicShellNodes:focusId 给对应节点 focused 状态', () => {
  const layout = comicShellLayout(VW, VH, baseState())
  const nodes = comicShellNodes({ layout, quality: QUALITY, local: true, focusId: 'comic-back' })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  assert.equal(byId.get('comic-back').states.focused, true)
  assert.equal(byId.get('comic-quality-toggle').states.focused, undefined)
})
