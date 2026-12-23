import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 应用壳纯函数单测(#194/t205a,卡 §113):
 * - homeGreeting / homeReadPrompt / homeTodayLabel:与旧 App.vue computed 同口径;
 * - homeShortDuration:旧 App shortDuration 同口径(0/<1h 取整至少 1/1.5h/12h);
 * - homeUpdateLabel:最新章节名 > 章数 > 空串(宿主 updateLabel 兜底);
 * - computeGpuAppShellLayout:1280×800(side nav 208/topbar 55/主区)、
 *   900/901 断点、375×667 与 320×640(bottom nav 60/单列/无水平溢出)、
 *   maxScrollFor 滚动 clamp;断言全部为具体数值。
 *
 * 导入自 dist/test/gpu-app-shell.js(build:app-shell 产出,ESM)。
 */
const {
  homeGreeting,
  homeReadPrompt,
  homeTodayLabel,
  homeShortDuration,
  homeUpdateLabel,
  computeGpuAppShellLayout,
} = await import('../dist/test/gpu-app-shell.js')

// ---------------------------------------------------------------------------
// 问候语边界(旧 App:hour<6 夜深 / <11 早上 / <14 中午 / <18 下午 / 其余晚上)
// ---------------------------------------------------------------------------

test('homeGreeting:五个时段边界值', () => {
  const at = (hour) => new Date(2026, 11, 23, hour, 30, 0)
  assert.equal(homeGreeting(at(2)), '夜深了')
  assert.equal(homeGreeting(at(5)), '夜深了') // 5 点仍是深夜
  assert.equal(homeGreeting(at(6)), '早上好') // 6 点起早上
  assert.equal(homeGreeting(at(10)), '早上好')
  assert.equal(homeGreeting(at(11)), '中午好') // 11 点起中午
  assert.equal(homeGreeting(at(13)), '中午好')
  assert.equal(homeGreeting(at(14)), '下午好') // 14 点起下午
  assert.equal(homeGreeting(at(17)), '下午好')
  assert.equal(homeGreeting(at(18)), '晚上好') // 18 点起晚上
  assert.equal(homeGreeting(at(23)), '晚上好')
})

test('homeReadPrompt:18–2 点『今晚读点什么』,其余『今天读点什么』', () => {
  const at = (hour) => new Date(2026, 11, 23, hour, 0, 0)
  assert.equal(homeReadPrompt(at(1)), '今晚读点什么')
  assert.equal(homeReadPrompt(at(2)), '今天读点什么') // 2 点已出今晚区间
  assert.equal(homeReadPrompt(at(12)), '今天读点什么')
  assert.equal(homeReadPrompt(at(17)), '今天读点什么')
  assert.equal(homeReadPrompt(at(18)), '今晚读点什么')
  assert.equal(homeReadPrompt(at(23)), '今晚读点什么')
  assert.equal(homeReadPrompt(at(0)), '今晚读点什么')
})

test('homeTodayLabel:M 月 D 日 · 周X(含跨年)', () => {
  // 2026-12-23 = 周三;2026-12-27 = 周日;2027-01-01 = 周五(跨年)
  assert.equal(homeTodayLabel(new Date(2026, 11, 23)), '12 月 23 日 · 周三')
  assert.equal(homeTodayLabel(new Date(2026, 11, 27)), '12 月 27 日 · 周日')
  assert.equal(homeTodayLabel(new Date(2027, 0, 1)), '1 月 1 日 · 周五')
  assert.equal(homeTodayLabel(new Date(2026, 0, 5)), '1 月 5 日 · 周一')
})

// ---------------------------------------------------------------------------
// shortDuration(旧 App 同口径)
// ---------------------------------------------------------------------------

test('homeShortDuration:0/负数/<1h 取整至少 1/1.5h/12h', () => {
  assert.equal(homeShortDuration(0), '0 分')
  assert.equal(homeShortDuration(-5000), '0 分')
  assert.equal(homeShortDuration(Number.NaN), '0 分')
  assert.equal(homeShortDuration(30_000), '1 分') // 0.5 分 → 取整至少 1
  assert.equal(homeShortDuration(90_000), '2 分') // 1.5 分 → 2 分
  assert.equal(homeShortDuration(3_599_999), '60 分') // 仍 <1h 口径
  assert.equal(homeShortDuration(3_600_000), '1.0 时') // 整 1h
  assert.equal(homeShortDuration(5_400_000), '1.5 时') // 1.5h
  assert.equal(homeShortDuration(9.5 * 3_600_000), '9.5 时')
  assert.equal(homeShortDuration(10 * 3_600_000), '10 时') // ≥10h 取整
  assert.equal(homeShortDuration(12 * 3_600_000), '12 时')
})

// ---------------------------------------------------------------------------
// 更新卡副标:章节名 > 章数 > 空串
// ---------------------------------------------------------------------------

test('homeUpdateLabel:章节名优先、章数次之、皆无返回空串', () => {
  assert.equal(homeUpdateLabel({ chapterLabel: '黑暗森林', chapterIndex: 2 }), '更新 黑暗森林')
  assert.equal(homeUpdateLabel({ chapterLabel: '  黑暗森林  ' }), '更新 黑暗森林')
  assert.equal(homeUpdateLabel({ chapterIndex: 11 }), '更新 11 章')
  assert.equal(homeUpdateLabel({ chapterIndex: 2.4 }), '更新 2 章') // 取整
  assert.equal(homeUpdateLabel({ chapterIndex: 0 }), '') // 0 不算有效章数
  assert.equal(homeUpdateLabel({ chapterIndex: -1 }), '')
  assert.equal(homeUpdateLabel({}), '')
  assert.equal(homeUpdateLabel({ chapterLabel: '', chapterIndex: 5 }), '更新 5 章') // 空名回落章数
})

// ---------------------------------------------------------------------------
// 布局纯函数(卡 §3:断点与具体数值)
// ---------------------------------------------------------------------------

test('布局 1280×800:side nav 208、topbar 55、主区、内容居中 780、双列 1.55fr/1fr', () => {
  const L = computeGpuAppShellLayout(1280, 800)
  assert.equal(L.navMode, 'side')
  assert.equal(L.compact, false)
  assert.deepEqual(L.topbar, { x: 0, y: 0, width: 1280, height: 55 })
  assert.deepEqual(L.nav, { x: 0, y: 55, width: 208, height: 745 })
  assert.deepEqual(L.main, { x: 208, y: 55, width: 1072, height: 745 })
  // 主区 1072,pad 28 → 内容宽 min(780,1016)=780,左边界 208+(1072-780)/2=354
  assert.equal(L.homeContent.width, 780)
  assert.equal(L.homeContent.left, 354)
  // 双列:gap 30,left=round(750*1.55/2.55)=456,right=294
  assert.equal(L.homeColumns.single, false)
  assert.equal(L.homeColumns.gap, 30)
  assert.equal(L.homeColumns.leftWidth, 456)
  assert.equal(L.homeColumns.rightWidth, 294)
  assert.equal(L.homeColumns.leftWidth + L.homeColumns.gap + L.homeColumns.rightWidth, 780)
  assert.equal(L.statsLayout, 'stack')
  assert.equal(L.hero.titleFont, 40)
  assert.equal(L.hero.searchHeight, 46)
  assert.deepEqual(L.continueCover, { width: 84, height: 116 })
  assert.equal(L.hitMin, 44)
})

test('布局断点 900/901:900 是 bottom、901 是 side', () => {
  const w900 = computeGpuAppShellLayout(900, 800)
  assert.equal(w900.navMode, 'bottom')
  assert.equal(w900.compact, false) // 900 > 720,非紧凑档
  assert.deepEqual(w900.nav, { x: 0, y: 740, width: 900, height: 60 })
  assert.deepEqual(w900.main, { x: 0, y: 55, width: 900, height: 685 })
  assert.equal(w900.statsLayout, 'row3')
  assert.deepEqual(w900.continueCover, { width: 62, height: 86 }) // bottom 档封面

  const w901 = computeGpuAppShellLayout(901, 800)
  assert.equal(w901.navMode, 'side')
  assert.deepEqual(w901.nav, { x: 0, y: 55, width: 208, height: 745 })
  assert.deepEqual(w901.main, { x: 208, y: 55, width: 693, height: 745 })
  // 主区 693,pad 28 → 内容宽 637,左边界 208+28=236
  assert.equal(w901.homeContent.width, 637)
  assert.equal(w901.homeContent.left, 236)
  assert.equal(w901.homeColumns.single, false)
  assert.equal(w901.statsLayout, 'stack')
})

test('布局 375×667:bottom nav 60(y=607≥600)、单列、无水平溢出', () => {
  const L = computeGpuAppShellLayout(375, 667)
  assert.equal(L.navMode, 'bottom')
  assert.equal(L.compact, true) // ≤720 紧凑档
  assert.deepEqual(L.topbar, { x: 0, y: 0, width: 375, height: 55 })
  assert.deepEqual(L.nav, { x: 0, y: 607, width: 375, height: 60 })
  assert.ok(L.nav.y >= 600, '底部导航顶边 ≥600')
  assert.deepEqual(L.main, { x: 0, y: 55, width: 375, height: 552 })
  // pad 14 → 内容宽 347,左边界 14;右边界 14+347=361 ≤ 375
  assert.equal(L.homeContent.width, 347)
  assert.equal(L.homeContent.left, 14)
  assert.ok(L.homeContent.left + L.homeContent.width <= 375, '内容不超出视口宽')
  assert.equal(L.homeColumns.single, true)
  assert.equal(L.homeColumns.leftWidth, 347)
  assert.equal(L.homeColumns.rightWidth, 347)
  assert.equal(L.statsLayout, 'row3')
  assert.equal(L.hero.titleFont, 30) // 紧凑档标题
  assert.equal(L.hero.searchHeight, 42)
  assert.deepEqual(L.continueCover, { width: 54, height: 76 })
  // 所有矩形都在 [0,375] 内(无水平溢出)
  for (const r of [L.topbar, L.nav, L.main]) {
    assert.ok(r.x >= 0 && r.x + r.width <= 375, `矩形越界: ${JSON.stringify(r)}`)
  }
})

test('布局 320×640:最小视口仍无水平溢出、命中区 ≥44', () => {
  const L = computeGpuAppShellLayout(320, 640)
  assert.equal(L.navMode, 'bottom')
  assert.equal(L.compact, true)
  assert.deepEqual(L.nav, { x: 0, y: 580, width: 320, height: 60 })
  assert.deepEqual(L.main, { x: 0, y: 55, width: 320, height: 525 })
  assert.equal(L.homeContent.width, 292) // 320-2*14
  assert.equal(L.homeContent.left, 14)
  assert.ok(L.homeContent.left + L.homeContent.width <= 320)
  for (const r of [L.topbar, L.nav, L.main]) {
    assert.ok(r.x >= 0 && r.x + r.width <= 320)
  }
  assert.ok(L.hitMin >= 44)
})

test('各视口不变量:topbar/nav/main 互不重叠、hitMin≥44、内容不溢出', () => {
  const sizes = [
    [1280, 800],
    [1920, 1080],
    [901, 700],
    [900, 700],
    [768, 1024],
    [375, 667],
    [320, 640],
  ]
  for (const [w, h] of sizes) {
    const L = computeGpuAppShellLayout(w, h)
    assert.ok(L.hitMin >= 44, `${w}×${h} hitMin`)
    // topbar 与 main 不重叠(topbar 在 y<55,main 从 y=55 起)
    assert.ok(L.main.y >= L.topbar.height, `${w}×${h} topbar/main`)
    // side:nav 在 main 左侧;bottom:nav 在 main 下方
    if (L.navMode === 'side') {
      assert.equal(L.main.x, L.nav.x + L.nav.width)
    } else {
      assert.equal(L.main.y + L.main.height, L.nav.y)
    }
    // 内容宽 ≤ 主区宽(单列时相等)
    assert.ok(L.homeContent.width <= L.main.width)
  }
})

test('maxScrollFor:内容高超出主区才可滚、clamp 到 ≥0、非法输入为 0', () => {
  const L = computeGpuAppShellLayout(1280, 800) // main.height=745
  assert.equal(L.maxScrollFor(745), 0)
  assert.equal(L.maxScrollFor(500), 0) // 内容不足一屏 → 0
  assert.equal(L.maxScrollFor(800), 55)
  assert.equal(L.maxScrollFor(2000), 1255)
  assert.equal(L.maxScrollFor(Number.NaN), 0)
  assert.equal(L.maxScrollFor(Number.POSITIVE_INFINITY), 0)
  const M = computeGpuAppShellLayout(375, 667) // main.height=552
  assert.equal(M.maxScrollFor(900), 348)
})

// ---------------------------------------------------------------------------
// #t205a-fix:命中测试与统计卡自适应缩排(复核 3 阻断的单测可测 seam)。
// 用命名空间导入:导出缺失时只让本节用例失败,不影响既有 11 条。
// ---------------------------------------------------------------------------

const shellMod = await import('../dist/test/gpu-app-shell.js')

/** 伪 measure:宽 = 字符数 × fontSize × 0.5('…' 亦按 1 字符计)。 */
const fakeMeasure = (t, s) => [...t].length * s * 0.5
const T9 = '比昨天多 12 分' // 9 字符 → measure = 4.5s,measure('…') = 0.5s,装得下判据 5s ≤ maxWidth

test('hitTestControls:固定区(顶栏/底栏)在最上——与 home 统计卡重叠时命中固定区', () => {
  assert.equal(typeof shellMod.hitTestControls, 'function', 'hitTestControls 应导出(单测 seam)')
  // 375×667:底栏 y 607..667;统计卡内容 y 637..713(scroll=0 时视口 y 同值),两者重叠。
  const controls = [
    { id: 'shell-brand', region: 'topbar', rect: { x: 12, y: 6, width: 130, height: 44 }, focusable: true },
    { id: 'nav-home', region: 'nav', rect: { x: 0, y: 607, width: 75, height: 60 }, focusable: true },
    { id: 'home-today', region: 'home', rect: { x: 14, y: 637, width: 109, height: 76 }, focusable: true },
  ]
  const main = { x: 0, y: 55, width: 375, height: 552 }
  // (37.5, 637) 同时落在 nav 列与统计卡:绘制/命中层级固定区在上 → 必须命中 nav-home。
  assert.equal(shellMod.hitTestControls(controls, main, 0, 37.5, 637)?.id, 'nav-home')
  // 顶栏内任意点命中顶栏控件,不受 home 区干扰。
  assert.equal(shellMod.hitTestControls(controls, main, 0, 77, 28)?.id, 'shell-brand')
})

test('hitTestControls:home 控件被滚出主区视口矩形后不可命中(顶栏空白返回 null)', () => {
  // scrollTo(180) 后 home-search 内容 y 183..225 → 视口 y 3..45,越入顶栏带;
  // 点顶栏空白 (250,28) 不得命中 home-search(旧实现的错误:触发 navigate search)。
  const controls = [
    { id: 'shell-brand', region: 'topbar', rect: { x: 12, y: 6, width: 130, height: 44 }, focusable: true },
    { id: 'home-search', region: 'home', rect: { x: 14, y: 183, width: 347, height: 42 }, focusable: true },
  ]
  const main = { x: 0, y: 55, width: 375, height: 552 }
  assert.equal(shellMod.hitTestControls(controls, main, 180, 250, 28), null,
    '顶栏空白不应命中滚出主区的 home-search')
  assert.equal(shellMod.hitTestControls(controls, main, 180, 77, 28)?.id, 'shell-brand')
  // 同一控件在 scroll=0(视口 y 183..225,主区内)时可命中。
  assert.equal(shellMod.hitTestControls(controls, main, 0, 187, 200)?.id, 'home-search')
})

test('hitTestControls:home 区内重叠后声明者在上;命中随 scrollOffset 平移并受 main 裁剪', () => {
  const controls = [
    { id: 'home-a', region: 'home', rect: { x: 0, y: 100, width: 375, height: 60 }, focusable: true }, // 100..160
    { id: 'home-b', region: 'home', rect: { x: 0, y: 130, width: 375, height: 60 }, focusable: true }, // 130..190,与 a 重叠 130..160
    { id: 'home-x', region: 'home', rect: { x: 0, y: 200, width: 375, height: 40 }, focusable: true }, // 200..240
  ]
  const main = { x: 0, y: 55, width: 375, height: 552 }
  assert.equal(shellMod.hitTestControls(controls, main, 0, 187, 115)?.id, 'home-a', '非重叠区命中 home-a')
  assert.equal(shellMod.hitTestControls(controls, main, 0, 187, 145)?.id, 'home-b', '重叠区后声明者 home-b 在上')
  // scroll=100:home-x 视口 y 100..140 → (187,120) 命中。
  assert.equal(shellMod.hitTestControls(controls, main, 100, 187, 120)?.id, 'home-x')
  // scroll=100:原视口坐标 (187,220) 已不在控件(视口 100..140)→ miss。
  assert.equal(shellMod.hitTestControls(controls, main, 100, 187, 220), null)
  // scroll=200:home-x 视口 y 0..40,整体在 main(55..607)之上 → 被裁剪,不可命中。
  assert.equal(shellMod.hitTestControls(controls, main, 200, 187, 20), null)
  // main 为 null(首帧前):home 永不命中。
  assert.equal(shellMod.hitTestControls(controls, null, 0, 187, 145), null)
})

test('fitFontSize:超宽按 0.5 步进缩排,装得下不缩,触底返回 minSize', () => {
  assert.equal(typeof shellMod.fitFontSize, 'function', 'fitFontSize 应导出(单测 seam)')
  assert.equal(typeof shellMod.textFits, 'function', 'textFits 应导出(单测 seam)')
  assert.equal(shellMod.fitFontSize(fakeMeasure, T9, 10.5, 60), 10.5, 'maxWidth 60:10.5px 装得下,不缩')
  assert.equal(shellMod.fitFontSize(fakeMeasure, T9, 10.5, 50), 10, 'maxWidth 50:10.5 超宽 → 缩到 10')
  assert.equal(shellMod.fitFontSize(fakeMeasure, T9, 20, 55), 11, '大字号多步缩排到首个装得下尺寸(55/5=11)')
  assert.equal(shellMod.fitFontSize(fakeMeasure, T9, 10.5, 20), 8.5, '装不下时触底 minSize=8.5')
  assert.equal(shellMod.textFits(fakeMeasure, T9, 8.5, 20), false, '触底仍超宽 → fits=false')
  // 边界:恰等于阈值(≤)算装得下。
  assert.equal(shellMod.textFits(fakeMeasure, T9, 10, 50), true)
  assert.equal(shellMod.textFits(fakeMeasure, T9, 10.25, 50), false)
})
