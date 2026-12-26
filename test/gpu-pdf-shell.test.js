import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * PDF 壳层纯逻辑单测(#194 规格 #214 第二张卡 t214b)。
 * 只测 pdf-shell.ts 导出的纯函数(布局/命中/焦点/语义节点/页码解析/字段规格),不碰 DOM;
 * PdfShell 类(依赖渲染器/DOM)由 E2E gpu-pdf-reader-smoke-gpu 覆盖。
 * 从 dist/test/pdf-shell.js 导入(build:pdf-reader 的 esm 产物,与
 * gpu-pdf-reader.test.js 从 dist/test/pdf-scene.js 导入同口径)。
 *
 * 口径约定(实现与测试共同遵守,详见 pdf-shell.ts 头注释):
 * - 禁用按钮命中返回 null(不返回 id);错误态只命中错误态按钮(retry/errorSwitch)。
 * - 两行阈值:vw ≤ 560 折行(rows=2),保证左右两组不重叠(左组右缘 226 + 8 间距 ≤ vw-276)。
 * - 提示条/错误条/加载文案:加载与错误文字由场景画,壳层只画按钮与条;节点文案仍逐字给出。
 */
const {
  pdfShellLayout,
  pdfShellHit,
  pdfShellFocusOrder,
  pdfShellNextFocus,
  pdfParsePageInput,
  pdfShellNodes,
  pdfPageFieldSpec,
} = await import('../dist/test/pdf-shell.js')

/** 默认桌面视口 1280×800(与 E2E 冒烟页一致)。 */
const VW = 1280
const VH = 800

/** 默认就绪状态:3 页文档、当前第 2 页(page=1)、zoom=100、非适应宽度。 */
const baseState = (over = {}) => ({
  phase: 'ready',
  page: 1,
  total: 3,
  zoom: 100,
  fitWidth: false,
  message: '',
  scrollY: 0,
  maxScroll: 1000,
  scale: 1,
  drawing: false,
  ...over,
})

const layoutOf = (over = {}, vw = VW, vh = VH, stateOver = {}) =>
  pdfShellLayout(vw, vh, baseState({ ...stateOver, ...(over.title !== undefined ? { title: over.title } : {}) }))

/** rect 数组两两不重叠(允许相接,不允许面积交叠)。 */
const assertNoOverlap = (rects, label) => {
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i]
      const b = rects[j]
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      assert.ok(!(ox > 0.001 && oy > 0.001), `${label}: rect ${i}(${JSON.stringify(a)}) 与 ${j}(${JSON.stringify(b)}) 重叠`)
    }
  }
}

const assertInViewport = (rect, vw, vh, label) => {
  assert.ok(rect, `${label}: rect 应存在`)
  assert.ok(rect.x >= -0.001 && rect.y >= -0.001, `${label}: 原点应在视口内(${JSON.stringify(rect)})`)
  assert.ok(rect.x + rect.width <= vw + 0.001, `${label}: 右缘应 ≤ ${vw}(${JSON.stringify(rect)})`)
  assert.ok(rect.y + rect.height <= vh + 0.001, `${label}: 下缘应 ≤ ${vh}(${JSON.stringify(rect)})`)
  assert.ok(rect.width > 0 && rect.height > 0, `${label}: 尺寸应为正(${JSON.stringify(rect)})`)
}

const center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

// ---------------------------------------------------------------- 布局:桌面

test('桌面 1280×800:rows=1,顶条 48 高,控件 ≥44 高且不重叠、在视口内', () => {
  const l = layoutOf()
  assert.equal(l.rows, 1)
  assert.equal(l.vw, VW)
  assert.equal(l.vh, VH)
  assert.equal(l.topbar.height, 48)
  assert.equal(l.topbar.x, 0)
  assert.equal(l.topbar.y, 0)
  assert.equal(l.topbar.width, VW)
  const controls = [l.back, l.switchText, l.prev, l.pageField, l.next, l.zoomOut, l.zoomIn, l.fitWidth]
  for (const [i, r] of controls.entries()) {
    assert.ok(r.height >= 44, `控件 ${i} 高度应 ≥44(实际 ${r.height})`)
    assertInViewport(r, VW, VH, `控件 ${i}`)
  }
  assertNoOverlap(controls, '桌面工具栏+顶条控件')
})

test('桌面:就绪态 hint 在视口底部,hintLink 在 hint 内;loading/error 时 hint/hintLink 为 null', () => {
  const ready = layoutOf()
  assert.ok(ready.hint, '就绪态应有提示条')
  assert.equal(ready.hint.height, 44)
  assert.equal(ready.hint.y + ready.hint.height, VH)
  assert.ok(ready.hintLink, '就绪态应有提示条链接区')
  assert.ok(
    ready.hintLink.x >= ready.hint.x && ready.hintLink.x + ready.hintLink.width <= ready.hint.x + ready.hint.width,
    'hintLink 应在 hint 横向范围内',
  )
  assert.equal(layoutOf({}, VW, VH, { phase: 'loading', total: 0 }).hint, null)
  assert.equal(layoutOf({}, VW, VH, { phase: 'error', total: 0, message: 'x' }).hint, null)
})

test('桌面:error/retry/errorSwitch 仅错误态存在;错误按钮 ≥44 高、在视口内、不重叠', () => {
  const ready = layoutOf()
  assert.equal(ready.error, null)
  assert.equal(ready.retry, null)
  assert.equal(ready.errorSwitch, null)
  const err = layoutOf({}, VW, VH, { phase: 'error', total: 0, message: '原版 PDF 加载失败' })
  assert.ok(err.error && err.retry && err.errorSwitch, '错误态应有错误条与两按钮')
  assert.ok(err.retry.height >= 44 && err.errorSwitch.height >= 44, '错误按钮 ≥44 高')
  assertInViewport(err.error, VW, VH, '错误条')
  assertInViewport(err.retry, VW, VH, '重试钮')
  assertInViewport(err.errorSwitch, VW, VH, '切到文本模式钮')
  // 两按钮画在错误条内部(对话框惯例):互不重叠、且都在条的范围内。
  assertNoOverlap([err.retry, err.errorSwitch], '错误态两按钮')
  for (const btn of [err.retry, err.errorSwitch]) {
    assert.ok(
      btn.x >= err.error.x && btn.x + btn.width <= err.error.x + err.error.width &&
        btn.y >= err.error.y && btn.y + btn.height <= err.error.y + err.error.height,
      '错误按钮应在错误条范围内',
    )
  }
})

// ---------------------------------------------------------------- 布局:窄屏折行

test('窄屏 390×844:rows=2,两行控件不重叠、在视口内、≥44 高', () => {
  const l = pdfShellLayout(390, 844, baseState())
  assert.equal(l.rows, 2)
  const controls = [l.back, l.switchText, l.prev, l.pageField, l.next, l.zoomOut, l.zoomIn, l.fitWidth]
  for (const [i, r] of controls.entries()) {
    assert.ok(r.height >= 44, `窄屏控件 ${i} 高度应 ≥44(实际 ${r.height})`)
    assertInViewport(r, 390, 844, `窄屏控件 ${i}`)
  }
  assertNoOverlap(controls, '窄屏控件')
  // 两行:第二行(zoom 组)应在第一行(prev/next 组)下方。
  assert.ok(l.zoomOut.y > l.prev.y + l.prev.height - 0.001, '第二行应在第一行下方')
})

test('两行阈值口径:vw≤560 rows=2,vw>560 rows=1,且 rows=1 时左右两组不重叠', () => {
  assert.equal(pdfShellLayout(560, 800, baseState()).rows, 2)
  assert.equal(pdfShellLayout(561, 800, baseState()).rows, 1)
  const l561 = pdfShellLayout(561, 800, baseState())
  assertNoOverlap([l561.prev, l561.pageField, l561.next, l561.zoomOut, l561.zoomLabel, l561.zoomIn, l561.fitWidth], '561 宽单行')
})

// ---------------------------------------------------------------- 布局:文案与禁用规则

test('副标题文案逐字:loading「加载中…」;ready「第 N / M 页」;total=0 时「第 1 / — 页」', () => {
  assert.equal(layoutOf({}, VW, VH, { phase: 'loading', total: 0, page: 0 }).subtitle.text, '加载中…')
  assert.equal(layoutOf().subtitle.text, '第 2 / 3 页')
  assert.equal(layoutOf({}, VW, VH, { phase: 'error', total: 0, page: 0, message: 'x' }).subtitle.text, '第 1 / — 页')
})

test('标题:缺省「原版 PDF」,state.title 覆盖', () => {
  assert.equal(layoutOf().title.text, '原版 PDF')
  assert.equal(layoutOf({ title: '第三章' }).title.text, '第三章')
})

test('禁用规则:首页 prev 禁/末页 next 禁/zoom 边界禁/适应宽度豁免/错误态全禁', () => {
  // 首页(page=0):prev 禁,next 可。
  const p0 = layoutOf({}, VW, VH, { page: 0 })
  assert.equal(p0.disabled.prev, true)
  assert.equal(p0.disabled.next, false)
  // 末页(page=2/3):next 禁。
  const pLast = layoutOf({}, VW, VH, { page: 2 })
  assert.equal(pLast.disabled.next, true)
  assert.equal(pLast.disabled.prev, false)
  // zoom=50 且非适应宽度:zoom-out 禁;zoom=300:zoom-in 禁。
  const z50 = layoutOf({}, VW, VH, { zoom: 50 })
  assert.equal(z50.disabled.zoomOut, true)
  assert.equal(z50.disabled.zoomIn, false)
  const z300 = layoutOf({}, VW, VH, { zoom: 300 })
  assert.equal(z300.disabled.zoomIn, true)
  assert.equal(z300.disabled.zoomOut, false)
  // 适应宽度时 zoom 边界规则豁免(zoom 值被 fitZoom 接管)。
  const fit = layoutOf({}, VW, VH, { fitWidth: true, zoom: 50 })
  assert.equal(fit.disabled.zoomOut, false)
  const fit300 = layoutOf({}, VW, VH, { fitWidth: true, zoom: 300 })
  assert.equal(fit300.disabled.zoomIn, false)
  // 错误态:工具栏全禁。
  const err = layoutOf({}, VW, VH, { phase: 'error', total: 0, page: 0, zoom: 100, message: 'x' })
  for (const k of ['prev', 'next', 'zoomOut', 'zoomIn', 'fitWidth']) {
    assert.equal(err.disabled[k], true, `错误态 ${k} 应禁`)
  }
  // 加载态:total=0 → prev/next 禁;zoom=100 → 缩放件可。
  const loading = layoutOf({}, VW, VH, { phase: 'loading', total: 0, page: 0 })
  assert.equal(loading.disabled.prev, true)
  assert.equal(loading.disabled.next, true)
  assert.equal(loading.disabled.zoomOut, false)
  assert.equal(loading.disabled.zoomIn, false)
  assert.equal(loading.disabled.fitWidth, false)
})

// ---------------------------------------------------------------- 命中

test('命中:各按钮中心返回对应 id(就绪态)', () => {
  const l = layoutOf()
  const cases = [
    [l.back, 'pdf-back'],
    [l.switchText, 'pdf-switch-text'],
    [l.prev, 'pdf-prev'],
    [l.next, 'pdf-next'],
    [l.zoomOut, 'pdf-zoom-out'],
    [l.zoomIn, 'pdf-zoom-in'],
    [l.fitWidth, 'pdf-fit-width'],
  ]
  for (const [rect, id] of cases) {
    const c = center(rect)
    assert.equal(pdfShellHit(l, c.x, c.y), id, `中心命中应为 ${id}`)
  }
})

test('命中:间隙/非命中区返回 null(zoom-label、hint 条、pageField、加载占位)', () => {
  const l = layoutOf()
  // 顶条内按钮之间的间隙。
  assert.equal(pdfShellHit(l, (l.back.x + l.back.width + l.switchText.x) / 2, 24), null)
  // 缩放标签、提示条(链接区以外)、跳页字段区都不命中。
  const zl = center(l.zoomLabel)
  assert.equal(pdfShellHit(l, zl.x, zl.y), null)
  assert.equal(pdfShellHit(l, 12, l.hint.y + 20), null)
  const pf = center(l.pageField)
  assert.equal(pdfShellHit(l, pf.x, pf.y), null)
  // 工具栏带内空白。
  assert.equal(pdfShellHit(l, 600, l.prev.y + 5), null)
})

test('命中:提示条链接区返回 pdf-switch-text(与顶条文本模式同动作)', () => {
  const l = layoutOf()
  const c = center(l.hintLink)
  assert.equal(pdfShellHit(l, c.x, c.y), 'pdf-switch-text')
})

test('命中口径:禁用按钮返回 null(不返回 id)', () => {
  const l = layoutOf({}, VW, VH, { page: 0 })
  const c = center(l.prev)
  assert.equal(pdfShellHit(l, c.x, c.y), null, '禁用 prev 命中应 null')
  const l2 = layoutOf({}, VW, VH, { zoom: 50 })
  assert.equal(pdfShellHit(l2, center(l2.zoomOut).x, center(l2.zoomOut).y), null, '禁用 zoom-out 命中应 null')
  // 同布局下未禁用的 next 仍命中(证明是禁用拦截而非布局问题)。
  assert.equal(pdfShellHit(l, center(l.next).x, center(l.next).y), 'pdf-next')
})

test('命中:错误态只命中错误态按钮(retry/errorSwitch),其余一律 null', () => {
  const l = layoutOf({}, VW, VH, { phase: 'error', total: 0, page: 0, message: '原版 PDF 加载失败' })
  assert.equal(pdfShellHit(l, center(l.retry).x, center(l.retry).y), 'pdf-retry')
  assert.equal(pdfShellHit(l, center(l.errorSwitch).x, center(l.errorSwitch).y), 'pdf-switch-text-error')
  // 顶条/工具栏在错误态不命中(即使几何上存在)。
  assert.equal(pdfShellHit(l, center(l.back).x, center(l.back).y), null)
  assert.equal(pdfShellHit(l, center(l.switchText).x, center(l.switchText).y), null)
  assert.equal(pdfShellHit(l, center(l.next).x, center(l.next).y), null)
  assert.equal(pdfShellHit(l, center(l.fitWidth).x, center(l.fitWidth).y), null)
})

test('命中:加载态可命中顶条与缩放件,prev/next 禁用不命中', () => {
  const l = layoutOf({}, VW, VH, { phase: 'loading', total: 0, page: 0 })
  assert.equal(pdfShellHit(l, center(l.back).x, center(l.back).y), 'pdf-back')
  assert.equal(pdfShellHit(l, center(l.switchText).x, center(l.switchText).y), 'pdf-switch-text')
  assert.equal(pdfShellHit(l, center(l.prev).x, center(l.prev).y), null)
  assert.equal(pdfShellHit(l, center(l.next).x, center(l.next).y), null)
  assert.equal(pdfShellHit(l, center(l.zoomIn).x, center(l.zoomIn).y), 'pdf-zoom-in')
  assert.equal(pdfShellHit(l, center(l.fitWidth).x, center(l.fitWidth).y), 'pdf-fit-width')
})

// ---------------------------------------------------------------- 焦点序

test('焦点序:就绪态 顶条→工具栏 顺序逐字(首页缺 prev,末页缺 next)', () => {
  const mid = pdfShellFocusOrder(layoutOf())
  assert.deepEqual(mid, ['pdf-back', 'pdf-switch-text', 'pdf-prev', 'pdf-next', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width'])
  const p0 = pdfShellFocusOrder(layoutOf({}, VW, VH, { page: 0 }))
  assert.deepEqual(p0, ['pdf-back', 'pdf-switch-text', 'pdf-next', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width'])
  const pLast = pdfShellFocusOrder(layoutOf({}, VW, VH, { page: 2 }))
  assert.deepEqual(pLast, ['pdf-back', 'pdf-switch-text', 'pdf-prev', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width'])
})

test('焦点序:加载态(prev/next 禁用剔除);错误态只含错误条两按钮(无顶条/工具栏)', () => {
  const loading = pdfShellFocusOrder(layoutOf({}, VW, VH, { phase: 'loading', total: 0, page: 0 }))
  assert.deepEqual(loading, ['pdf-back', 'pdf-switch-text', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width'])
  const err = pdfShellFocusOrder(layoutOf({}, VW, VH, { phase: 'error', total: 0, page: 0, message: 'x' }))
  assert.deepEqual(err, ['pdf-retry', 'pdf-switch-text-error'])
})

test('焦点序:不可聚焦节点(zoom-label/hint/title/page-status/pageField)永不入序', () => {
  const order = pdfShellFocusOrder(layoutOf())
  for (const id of ['pdf-zoom-label', 'pdf-original-hint', 'pdf-title', 'pdf-page-status', 'pdf-page-input', 'pdf-loading', 'pdf-load-error']) {
    assert.ok(!order.includes(id), `${id} 不应在焦点序中`)
  }
})

// ---------------------------------------------------------------- 焦点移动

const ORDER = ['pdf-back', 'pdf-switch-text', 'pdf-prev', 'pdf-next', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width']

test('焦点移动:Tab/Shift+Tab 循环,首尾回环', () => {
  assert.equal(pdfShellNextFocus(null, 'Tab', ORDER), 'pdf-back')
  assert.equal(pdfShellNextFocus('pdf-back', 'Tab', ORDER), 'pdf-switch-text')
  assert.equal(pdfShellNextFocus('pdf-fit-width', 'Tab', ORDER), 'pdf-back', '尾部 Tab 应回开头')
  assert.equal(pdfShellNextFocus('pdf-back', 'Shift+Tab', ORDER), 'pdf-fit-width', '头部 Shift+Tab 应回末尾')
  assert.equal(pdfShellNextFocus('pdf-fit-width', 'Shift+Tab', ORDER), 'pdf-zoom-in')
})

test('焦点移动:方向键 →/↓ 向后,←/↑ 向前;非移焦键回 null;空序回 null', () => {
  assert.equal(pdfShellNextFocus('pdf-back', 'ArrowRight', ORDER), 'pdf-switch-text')
  assert.equal(pdfShellNextFocus('pdf-back', 'ArrowDown', ORDER), 'pdf-switch-text')
  assert.equal(pdfShellNextFocus('pdf-fit-width', 'ArrowRight', ORDER), 'pdf-back')
  assert.equal(pdfShellNextFocus('pdf-back', 'ArrowLeft', ORDER), 'pdf-fit-width')
  assert.equal(pdfShellNextFocus('pdf-back', 'ArrowUp', ORDER), 'pdf-fit-width')
  assert.equal(pdfShellNextFocus('pdf-back', 'Enter', ORDER), null)
  assert.equal(pdfShellNextFocus('pdf-back', 'Escape', ORDER), null)
  assert.equal(pdfShellNextFocus(null, 'Tab', []), null)
})

test('焦点移动:current 不在序中(未知 id)时 Tab 从头起、Shift+Tab 从尾起', () => {
  assert.equal(pdfShellNextFocus('pdf-unknown', 'Tab', ORDER), 'pdf-back')
  assert.equal(pdfShellNextFocus('pdf-unknown', 'Shift+Tab', ORDER), 'pdf-fit-width')
})

// ---------------------------------------------------------------- 语义节点

const idsOf = (nodes) => nodes.map((n) => n.id)
const nodeOf = (nodes, id) => nodes.find((n) => n.id === id)

test('语义节点:就绪态 id 集合与 role/name 逐字(含标题/页状态/提示条)', () => {
  const state = baseState()
  const l = layoutOf()
  const nodes = pdfShellNodes({ layout: l, state })
  assert.deepEqual(idsOf(nodes).sort(), [
    'pdf-back',
    'pdf-fit-width',
    'pdf-next',
    'pdf-original-hint',
    'pdf-page-status',
    'pdf-prev',
    'pdf-switch-text',
    'pdf-title',
    'pdf-zoom-in',
    'pdf-zoom-label',
    'pdf-zoom-out',
  ].sort())
  const back = nodeOf(nodes, 'pdf-back')
  assert.equal(back.role, 'button')
  assert.equal(back.name, '返回详情')
  assert.equal(nodeOf(nodes, 'pdf-switch-text').name, '文本模式')
  assert.equal(nodeOf(nodes, 'pdf-switch-text').role, 'button')
  assert.equal(nodeOf(nodes, 'pdf-prev').name, '上一页')
  assert.equal(nodeOf(nodes, 'pdf-next').name, '下一页')
  assert.equal(nodeOf(nodes, 'pdf-zoom-out').name, '−')
  assert.equal(nodeOf(nodes, 'pdf-zoom-in').name, '＋')
  const fit = nodeOf(nodes, 'pdf-fit-width')
  assert.equal(fit.name, '适应宽度')
  assert.equal(fit.role, 'button')
  assert.equal(fit.states.checked, false, 'fitWidth=false 时 checked=false')
  const label = nodeOf(nodes, 'pdf-zoom-label')
  assert.equal(label.role, 'status')
  assert.equal(label.name, '100%')
  assert.equal(nodeOf(nodes, 'pdf-title').role, 'heading')
  assert.equal(nodeOf(nodes, 'pdf-title').name, '原版 PDF')
  const pageStatus = nodeOf(nodes, 'pdf-page-status')
  assert.equal(pageStatus.role, 'status')
  assert.equal(pageStatus.name, '第 2 / 3 页')
  const hint = nodeOf(nodes, 'pdf-original-hint')
  assert.equal(hint.role, 'status')
  assert.equal(hint.name, '原版页面按原样显示，不支持选词与搜索；需要时切到文本模式')
})

test('语义节点:fitWidth=true 时 pdf-fit-width checked=true、缩放标签「适应宽度」', () => {
  const state = baseState({ fitWidth: true, zoom: 210 })
  const nodes = pdfShellNodes({ layout: layoutOf({}, VW, VH, { fitWidth: true, zoom: 210 }), state })
  assert.equal(nodeOf(nodes, 'pdf-fit-width').states.checked, true)
  assert.equal(nodeOf(nodes, 'pdf-zoom-label').name, '适应宽度')
})

test('语义节点:禁用标记逐控件(首页 prev disabled=true,其余 false)', () => {
  const state = baseState({ page: 0 })
  const nodes = pdfShellNodes({ layout: layoutOf({}, VW, VH, { page: 0 }), state })
  assert.equal(nodeOf(nodes, 'pdf-prev').states.disabled, true)
  assert.equal(nodeOf(nodes, 'pdf-next').states.disabled, false)
  assert.equal(nodeOf(nodes, 'pdf-zoom-out').states.disabled, false)
  assert.equal(nodeOf(nodes, 'pdf-zoom-in').states.disabled, false)
  assert.equal(nodeOf(nodes, 'pdf-fit-width').states.disabled, false)
  assert.equal(nodeOf(nodes, 'pdf-back').states.disabled, false)
})

test('语义节点:加载态含 pdf-loading(status「正在加载原版 PDF…」),无 hint/错误节点', () => {
  const state = baseState({ phase: 'loading', total: 0, page: 0 })
  const nodes = pdfShellNodes({ layout: layoutOf({}, VW, VH, { phase: 'loading', total: 0, page: 0 }), state })
  const loading = nodeOf(nodes, 'pdf-loading')
  assert.ok(loading, '应有 pdf-loading 节点')
  assert.equal(loading.role, 'status')
  assert.equal(loading.name, '正在加载原版 PDF…')
  assert.ok(!idsOf(nodes).includes('pdf-original-hint'), '加载态无提示条节点')
  assert.ok(!idsOf(nodes).includes('pdf-load-error'), '加载态无错误节点')
})

test('语义节点:错误态含 pdf-load-error(alert,文案=消息)+pdf-retry(重试)+pdf-switch-text-error(切到文本模式),id 不重复', () => {
  const msg = '原版 PDF 加载失败:404'
  const state = baseState({ phase: 'error', total: 0, page: 0, message: msg })
  const nodes = pdfShellNodes({ layout: layoutOf({}, VW, VH, { phase: 'error', total: 0, page: 0, message: msg }), state })
  const err = nodeOf(nodes, 'pdf-load-error')
  assert.ok(err, '应有 pdf-load-error 节点')
  assert.equal(err.role, 'alert')
  assert.equal(err.name, msg)
  const retry = nodeOf(nodes, 'pdf-retry')
  assert.equal(retry.role, 'button')
  assert.equal(retry.name, '重试')
  const sw = nodeOf(nodes, 'pdf-switch-text-error')
  assert.equal(sw.role, 'button')
  assert.equal(sw.name, '切到文本模式')
  // id 唯一(「只出现一次」口径:错误态按钮用独立 id,不复用 pdf-switch-text)。
  assert.equal(new Set(idsOf(nodes)).size, idsOf(nodes).length, '节点 id 应唯一')
  assert.ok(!idsOf(nodes).includes('pdf-original-hint'), '错误态无提示条节点')
  // 错误态不画顶条/工具栏(卡片 L26「只出现一次」+ L37「可聚焦且可见」):
  // 顶条/工具栏节点一律缺席,「切到文本模式」在错误态只出现一次。
  for (const absent of [
    'pdf-back', 'pdf-switch-text', 'pdf-title', 'pdf-page-status',
    'pdf-prev', 'pdf-next', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width',
    'pdf-zoom-label', 'pdf-loading', 'pdf-page-input',
  ]) {
    assert.ok(!idsOf(nodes).includes(absent), `错误态不应有 ${absent} 节点`)
  }
  assert.equal(
    nodes.filter((n) => n.name === '切到文本模式').length,
    1,
    '错误态「切到文本模式」在语义节点里只出现一次',
  )
  assert.equal(idsOf(nodes).length, 3, '错误态节点恰为 load-error+retry+switch-text-error 三个')
})

test('语义节点:focusId 对应节点 states.focused=true,其余无 focused', () => {
  const state = baseState()
  const nodes = pdfShellNodes({ layout: layoutOf(), state, focusId: 'pdf-next' })
  assert.equal(nodeOf(nodes, 'pdf-next').states.focused, true)
  for (const n of nodes) {
    if (n.id !== 'pdf-next') assert.ok(!n.states?.focused, `${n.id} 不应有 focused`)
  }
})

test('语义节点:bounds 来自 layout(控件节点 rect 一致;标题/页状态/加载/错误有非空 bounds)', () => {
  const l = layoutOf()
  const nodes = pdfShellNodes({ layout: l, state: baseState() })
  assert.deepEqual(nodeOf(nodes, 'pdf-back').bounds, l.back)
  assert.deepEqual(nodeOf(nodes, 'pdf-prev').bounds, l.prev)
  assert.deepEqual(nodeOf(nodes, 'pdf-fit-width').bounds, l.fitWidth)
  for (const id of ['pdf-title', 'pdf-page-status', 'pdf-zoom-label', 'pdf-original-hint']) {
    const b = nodeOf(nodes, id).bounds
    assert.ok(b && b.width > 0 && b.height > 0, `${id} bounds 应非空(${JSON.stringify(b)})`)
  }
})

// ---------------------------------------------------------------- 页码解析与字段规格

test('pdfParsePageInput:合法页码返回 0 基索引,非法返回 null', () => {
  assert.equal(pdfParsePageInput('2', 5), 1)
  assert.equal(pdfParsePageInput('1', 5), 0)
  assert.equal(pdfParsePageInput('5', 5), 4)
  assert.equal(pdfParsePageInput('02', 5), 1, '前导零宽容解析')
  assert.equal(pdfParsePageInput(' 4 ', 5), 3, '首尾空白容忍')
  assert.equal(pdfParsePageInput('0', 5), null)
  assert.equal(pdfParsePageInput('99', 5), null)
  assert.equal(pdfParsePageInput('abc', 5), null)
  assert.equal(pdfParsePageInput('', 5), null)
  assert.equal(pdfParsePageInput('1.5', 5), null)
  assert.equal(pdfParsePageInput('-1', 5), null)
  assert.equal(pdfParsePageInput('2', 0), null, 'total=0 时无合法页码')
})

test('pdfPageFieldSpec:就绪态 id/name/value/rect 逐字;loading/error 回 null', () => {
  const l = layoutOf()
  const spec = pdfPageFieldSpec(l, baseState())
  assert.equal(spec.id, 'pdf-page-input')
  assert.equal(spec.name, '跳到页码')
  assert.equal(spec.kind, 'input')
  assert.equal(spec.value, '2', '值 = page+1')
  assert.equal(spec.x, l.pageField.x)
  assert.equal(spec.y, l.pageField.y)
  assert.equal(spec.width, l.pageField.width)
  assert.equal(spec.height, l.pageField.height)
  assert.equal(pdfPageFieldSpec(layoutOf({}, VW, VH, { phase: 'loading', total: 0, page: 0 }), baseState({ phase: 'loading', total: 0, page: 0 })), null)
  assert.equal(pdfPageFieldSpec(layoutOf({}, VW, VH, { phase: 'error', total: 0, page: 0, message: 'x' }), baseState({ phase: 'error', total: 0, page: 0, message: 'x' })), null)
})

test('pdfPageFieldSpec:页码变化时值随 page+1 刷新', () => {
  const l = layoutOf({}, VW, VH, { page: 2 })
  assert.equal(pdfPageFieldSpec(l, baseState({ page: 2 })).value, '3')
})
