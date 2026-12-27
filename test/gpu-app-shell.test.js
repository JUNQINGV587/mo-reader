import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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
  // #t216b 对话框布局纯函数(多行正文/行省略/面板高度)。
  ellipsizeGpuAppDialogLine,
  computeGpuAppDialogBodyLines,
  computeGpuAppDialogPanelHeight,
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

// ---------------------------------------------------------------------------
// t205a-fix2:顶栏语义控件布局不变量(computeGpuTopbar seam)
// 生产探针(390×844)曾见 shell-search 压住「首页」标题;此处锁死
// 320/375/390/1280 顶栏控件两两不重叠、都在视口内、44×44 不减、搜索在品牌右侧。
// ---------------------------------------------------------------------------

const TB_VERSION = 'v0.3.0'

test('computeGpuTopbar:320/375/390/1280 顶栏控件两两不重叠、视口内、44×44 不减、搜索在品牌右侧', () => {
  assert.equal(typeof shellMod.computeGpuTopbar, 'function', 'computeGpuTopbar 应导出(单测 seam)')
  for (const width of [320, 375, 390, 1280]) {
    const tb = shellMod.computeGpuTopbar({ width, version: TB_VERSION, measure: fakeMeasure })
    const labeled = [
      ['shell-brand', tb.brand],
      ['shell-search', tb.search],
      ['shell-status', tb.status],
      ['shell-refresh', tb.refresh],
      ...(tb.version ? [['shell-version', tb.version]] : []),
    ]
    for (const [id, r] of labeled) {
      assert.ok(r.width > 0 && r.height > 0, `w${width} ${id} rect 应为正(实际 ${r.width}×${r.height})`)
      assert.ok(r.x >= 0 && r.x + r.width <= width + 1e-9, `w${width} ${id} 水平越出视口(${r.x}..${r.x + r.width})`)
      assert.ok(r.y >= 0 && r.y + r.height <= 55 + 1e-9, `w${width} ${id} 越出顶栏(${r.y}..${r.y + r.height})`)
    }
    for (let i = 0; i < labeled.length; i++) {
      for (let j = i + 1; j < labeled.length; j++) {
        const [ida, a] = labeled[i]
        const [idb, b] = labeled[j]
        assert.ok(a.x + a.width <= b.x + 1e-9 || b.x + b.width <= a.x + 1e-9,
          `w${width} ${ida} 与 ${idb} 顶栏重叠(${a.x}..${a.x + a.width} vs ${b.x}..${b.x + b.width})`)
      }
    }
    // 交互控件命中区不减:search/refresh 44×44,brand 高 44。
    assert.equal(tb.search.width, 44, `w${width} search 宽应 44`)
    assert.equal(tb.search.height, 44, `w${width} search 高应 44`)
    assert.equal(tb.refresh.width, 44, `w${width} refresh 宽应 44`)
    assert.equal(tb.refresh.height, 44, `w${width} refresh 高应 44`)
    assert.equal(tb.brand.height, 44, `w${width} brand 高应 44`)
    assert.ok(tb.brand.width >= 44, `w${width} brand 宽应 ≥44`)
    // 搜索必须在品牌右侧(不压品牌标题)。
    assert.ok(tb.search.x >= tb.brand.x + tb.brand.width,
      `w${width} search 应在 brand 右侧(${tb.search.x} < ${tb.brand.x + tb.brand.width})`)
    // 状态宽 ≤240 上限不变。
    assert.ok(tb.status.width <= 240, `w${width} status 宽应 ≤240`)
  }
})

test('computeGpuTopbar:空间不足版本胶囊/状态让位;1280 与旧内联口径逐值一致', () => {
  assert.equal(typeof shellMod.computeGpuTopbar, 'function', 'computeGpuTopbar 应导出(单测 seam)')
  // 320:版本胶囊让位(null 不绘制);搜索仍在品牌安全区右侧。
  const t320 = shellMod.computeGpuTopbar({ width: 320, version: TB_VERSION, measure: fakeMeasure })
  assert.equal(t320.version, null, 'w320 版本胶囊应让位(null)')
  assert.ok(t320.search.x >= t320.brand.x + t320.brand.width, 'w320 搜索仍在品牌右侧')
  // 1280:版本胶囊显示,且与修复前内联公式逐值一致(桌面零像素变化的回归锁)。
  const t1280 = shellMod.computeGpuTopbar({ width: 1280, version: TB_VERSION, measure: fakeMeasure })
  const versionW = Math.ceil(fakeMeasure(TB_VERSION, 10)) + 14
  assert.ok(t1280.version, 'w1280 版本胶囊应显示')
  assert.equal(t1280.version.x, 1280 - 16 - 44 - 10 - versionW, 'w1280 版本胶囊 x 与旧口径一致')
  assert.equal(t1280.version.width, versionW, 'w1280 版本胶囊宽与旧口径一致')
  assert.equal(t1280.status.width, 240, 'w1280 状态应触 240 上限')
  assert.equal(t1280.status.x, 1280 - 16 - 44 - 10 - versionW - 10 - 240, 'w1280 状态 x 与旧口径一致')
  assert.equal(t1280.search.x, 1280 - 16 - 44 - 10 - versionW - 10 - 240 - 10 - 44, 'w1280 搜索 x 与旧口径一致')
  assert.equal(t1280.refresh.x, 1280 - 16 - 44, 'w1280 刷新 x 与旧口径一致')
  // 无版本(version=null)也可算:状态右缘 = refresh.x - 10。
  const tNoV = shellMod.computeGpuTopbar({ width: 390, version: null, measure: fakeMeasure })
  assert.equal(tNoV.version, null)
  assert.ok(tNoV.search.x >= tNoV.brand.x + tNoV.brand.width, 'w390 无版本时搜索仍在品牌右侧')
  assert.ok(tNoV.status.width <= 240)
})

// ---------------------------------------------------------------------------
// #t206c focusScrollTarget:焦点滚入目标(纯函数 seam)。
// 可视带 = [main.y+off, main.y+main.height+off](与 hitTestControls 的 main 裁剪同口径,
// 视口 y = 内容 y - off)。修复背景:旧 scrollFocusIntoView 漏 main.y(顶栏 55px),
// 触发提前 55px——点近折线按钮时 pointerdown 焦点滚动把按钮滚离按下点,
// pointerup 重判失配丢点击(t206c E2E 实测:保存按钮内容 791..835 @off59 旧口径滚到 98)。
// ---------------------------------------------------------------------------

test('focusScrollTarget:完全可见(含折线上方 24px 余量)→ 不滚', () => {
  assert.equal(typeof shellMod.focusScrollTarget, 'function', 'focusScrollTarget 应导出(单测 seam)')
  const main = { x: 0, y: 55, width: 1280, height: 745 }
  // t206c 实测回归:保存按钮内容 791..835,off=59 → 视口 732..776(折线上方 24px)→ null。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 440, y: 791, width: 104, height: 44 } }, main, 59), null)
  // 中部完全可见 → null。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 0, y: 400, width: 100, height: 44 } }, main, 59), null)
  // main 缺失 → null。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 0, y: 791, width: 104, height: 44 } }, null, 59), null)
})

test('focusScrollTarget:底边越折线 → 滚到底边=mainB-8', () => {
  const main = { x: 0, y: 55, width: 1280, height: 745 }
  // 视口底 793(= mainB-8+1)→ c.y=808;target=808+44-55-745+8=60 → 新视口底 792。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 0, y: 808, width: 100, height: 44 } }, main, 59), 60)
  // 边界:视口底恰 792(mainB-8)未越 → null。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 0, y: 807, width: 100, height: 44 } }, main, 59), null)
})

test('focusScrollTarget:顶边侵入顶栏区 → 滚到顶边=main.y+8', () => {
  const main = { x: 0, y: 55, width: 1280, height: 745 }
  // c.y=100 < viewTop+margin=122 → target=100-55-8=37 → 新视口顶 63。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 0, y: 100, width: 100, height: 44 } }, main, 59), 37)
  // 边界:c.y=122(= viewTop+margin)未侵入 → null。
  assert.equal(shellMod.focusScrollTarget({ rect: { x: 0, y: 122, width: 100, height: 44 } }, main, 59), null)
})

// ---------------------------------------------------------------------------
// #194 #212 t212b-fix 静态守卫:壳内路由回家时滚动位置被旧 maxScroll 钳制。
// 根因:到达 home 时宿主 watch(view) → loadReadingStats/loadAllNotes →
// homeShellView watch → updateHome → setHome 在 rebuildGeometry 之前执行,
// 此时 this.maxScroll 仍属上一路由几何(explore/search=0、detail=28),
// setHome 内 clampScroll() 会把 setRoute 刚恢复的 homeScroll(如 189)钳到
// 上一路由 maxScroll → home 滚存后进 explore/search/detail 再返回位置丢失。
// 指纹:回家偏移 = min(homeScroll, 上一路由 maxScroll)。
// 修法:setHome 去掉 clampScroll;重建后钳制兜底不变——draw 在
// rebuildGeometry 之后调 clampScroll(),rebuildGeometry 尾部刷新 maxScroll
// 后立即内联 clamp(注:卡片原文称「rebuildGeometry 里仍调用 clampScroll()」,
// 实际兜底是内联 clamp 而非方法调用,本测试按真实契约断言)。
// ---------------------------------------------------------------------------
const APP_SHELL_TS = readFileSync(
  fileURLToPath(new URL('../src/web/app/gpu-app-shell.ts', import.meta.url)),
  'utf8',
)

test('#t212b-fix setHome 方法体不含 clampScroll(防重建前钳制 reintroduce)', () => {
  const m = APP_SHELL_TS.match(/setHome\(view: GpuHomeView\): void \{([\s\S]*?)\n  \}/)
  assert.ok(m, 'gpu-app-shell.ts 应有 setHome(view: GpuHomeView): void 方法')
  // 剔除整行注释后再断言(方法体注释允许提及 clampScroll 解释根因)。
  const bodyCode = m[1].split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.ok(
    !bodyCode.includes('clampScroll'),
    'setHome 不得调 clampScroll:此处 maxScroll 仍属上一路由几何,钳制会损坏 setRoute 恢复的 homeScroll(#194 #212 t212b-fix)',
  )
  // 其余职责保留:更新视图、标脏、请求帧。
  assert.ok(m[1].includes('this.home = view'), 'setHome 应仍更新 this.home')
  assert.ok(m[1].includes('this.geomDirty = true'), 'setHome 应仍标 geomDirty')
  assert.ok(m[1].includes('this.requestFrame()'), 'setHome 应仍 requestFrame')
})

test('#t212b-fix 重建后钳制兜底仍在(draw clampScroll + rebuildGeometry 内联 clamp)', () => {
  // draw:rebuildGeometry 之后调 clampScroll(全文件唯一 rebuildGeometry 调用点)。
  assert.match(
    APP_SHELL_TS,
    /this\.rebuildGeometry\(layout\)[\s\S]{0,200}?this\.clampScroll\(\)/,
    'draw 应在 rebuildGeometry 之后调 clampScroll(重建后兜底)',
  )
  // rebuildGeometry:首个 maxScrollFor 刷新( home 分支尾部)之后立即按新值 clamp。
  const rbStart = APP_SHELL_TS.indexOf('private rebuildGeometry(')
  assert.ok(rbStart !== -1, 'gpu-app-shell.ts 应有 private rebuildGeometry 方法')
  const msIdx = APP_SHELL_TS.indexOf('this.maxScroll = layout.maxScrollFor(', rbStart)
  assert.ok(msIdx !== -1, 'rebuildGeometry 应以 layout.maxScrollFor 刷新 maxScroll')
  assert.match(
    APP_SHELL_TS.slice(msIdx, msIdx + 200),
    /this\.scrollOffset = clamp\(this\.scrollOffset, 0, this\.maxScroll\)/,
    'rebuildGeometry 刷新 maxScroll 后应立即按新值钳制 scrollOffset(重建后钳制兜底)',
  )
})

// ---------------------------------------------------------------------------
// #t216b 对话框布局纯函数:多行正文/行省略/面板高度
// 口径:measure 桩=1 字符 10 单位(fontSize 入参透传,桩忽略);断言全为具体数值。
// drawDialog 用真实字体 measure 调同一组函数;绘制侧另有 drawText maxWidth
// 单行省略兜底(ui-text.ts),本处纯函数负责策略本身的可测性。
// ---------------------------------------------------------------------------

const charMeasure = (t) => t.length * 10

test('#t216b ellipsizeGpuAppDialogLine:不超宽原样;超宽截断加省略号且总宽≤maxWidth', () => {
  assert.equal(ellipsizeGpuAppDialogLine('确定', 100, charMeasure), '确定')
  assert.equal(ellipsizeGpuAppDialogLine('确定删除书源吗', 100, charMeasure), '确定删除书源吗')
  // 9 字×10 + 省略号 10 = 100 ≤ 100;第 10 字会到 110 > 100 → 截在 9 字。
  assert.equal(ellipsizeGpuAppDialogLine('确定删除书源吗？删除后需要重新导入', 100, charMeasure), '确定删除书源吗？删…')
  assert.equal(ellipsizeGpuAppDialogLine('ABCDEFGHIJK', 100, charMeasure), 'ABCDEFGHI…')
  // 恰好等于 maxWidth(10 字×10=100):不截。
  assert.equal(ellipsizeGpuAppDialogLine('ABCDEFGHIJ', 100, charMeasure), 'ABCDEFGHIJ')
  // 宽度小于省略号自身宽:只剩省略号。
  assert.equal(ellipsizeGpuAppDialogLine('AB', 5, charMeasure), '…')
  // 空行原样(不追加省略号)。
  assert.equal(ellipsizeGpuAppDialogLine('', 100, charMeasure), '')
  // 恰好等于 maxWidth:不截。
  assert.equal(ellipsizeGpuAppDialogLine('九个字正好啊', 100, charMeasure), '九个字正好啊')
})

test('#t216b computeGpuAppDialogBodyLines:lines 模式保行数保序、逐行省略', () => {
  const lines = computeGpuAppDialogBodyLines(
    { lines: ['短行', '这是一行非常长的正文内容需要被省略号截断才能放得下啊'] },
    100,
    charMeasure,
  )
  assert.equal(lines.length, 2, 'lines 模式不得增删行')
  assert.equal(lines[0], '短行')
  assert.ok(lines[1].endsWith('…'), `超宽行应以省略号收尾(实际 ${lines[1]})`)
  assert.ok(charMeasure(lines[1]) <= 100, `截断后宽度应≤maxWidth(实际 ${charMeasure(lines[1])})`)
})

test('#t216b computeGpuAppDialogBodyLines:body 模式按宽换行、封顶 8 行(旧口径)', () => {
  // maxWidth=50、1 字=10 → 每行 5 字;40 字恰 8 行。
  const body40 = Array.from({ length: 40 }, (_, i) => `字${i % 10}`).join('')
  assert.equal(computeGpuAppDialogBodyLines({ body: body40 }, 50, charMeasure).length, 8)
  // 100 字 → 20 行 → 截为 8 行(旧 drawDialog slice(0, 8) 口径)。
  const body100 = '长'.repeat(100)
  assert.equal(computeGpuAppDialogBodyLines({ body: body100 }, 50, charMeasure).length, 8)
})

test('#t216b computeGpuAppDialogBodyLines:空 body 与硬换行(wrapText 口径)', () => {
  assert.deepEqual(computeGpuAppDialogBodyLines({ body: '' }, 100, charMeasure), [''])
  assert.deepEqual(computeGpuAppDialogBodyLines({ body: 'a\nb' }, 100, charMeasure), ['a', 'b'])
})

test('#t216b computeGpuAppDialogPanelHeight:无错误行=旧公式(124+20×行数)', () => {
  assert.equal(computeGpuAppDialogPanelHeight(0, false), 124)
  assert.equal(computeGpuAppDialogPanelHeight(2, false), 164)
  assert.equal(computeGpuAppDialogPanelHeight(8, false), 284)
  // 与旧 drawDialog 公式逐项一致:16+22+10+行数×20+16+44+16。
  assert.equal(computeGpuAppDialogPanelHeight(2, false), 16 + 22 + 10 + 2 * 20 + 16 + 44 + 16)
})

test('#t216b computeGpuAppDialogPanelHeight:错误行 +28(4 间距+20 行高)', () => {
  assert.equal(computeGpuAppDialogPanelHeight(2, true), 192)
  assert.equal(computeGpuAppDialogPanelHeight(0, true), 152)
  assert.equal(computeGpuAppDialogPanelHeight(8, true), 312)
})
