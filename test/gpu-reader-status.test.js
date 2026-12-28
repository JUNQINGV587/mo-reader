// #194 #216 t216c 共享 GPU 阅读器状态/提示组件单测。
// 直接引源码 .ts(node 24 原生类型剥离;ui-reader-status 只允许 import type,与 render-core 同口径)。
// 覆盖:折行/布局/命中/语义节点/动作/禁用/忙碌/toast 过期/焦点——不依赖 DOM/WebGL。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  STATUS_FONT,
  STATUS_LINE_H,
  STATUS_PAD_X,
  STATUS_PAD_Y,
  STATUS_MARGIN,
  STATUS_TOP_GAP,
  STATUS_ROW_GAP,
  STATUS_MAX_W,
  STATUS_ACTION_H,
  STATUS_ACTION_MIN_W,
  READER_TOAST_MS,
  estimateReaderStatusWidth,
  wrapReaderStatusText,
  readerStatusRows,
  readerStatusHit,
  readerStatusNodes,
  readerStatusNodeIds,
  readerStatusActionRowId,
  readerStatusFocusIds,
  readerStatusFocusRect,
  ReaderStatusStack,
  ReaderStatusHost,
} from '../src/web/render/ui-reader-status.ts'

const VW = 1280
const VH = 800
const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 }
const spec = (over = {}) => ({ tone: 'info', text: '提示文本', ...over })

// ---------------------------------------------------------------- 估算宽度

test('estimateReaderStatusWidth:CJK 1em/空格 0.3em/其余 0.55em,空串 0', () => {
  assert.equal(estimateReaderStatusWidth('', 14), 0)
  assert.equal(estimateReaderStatusWidth('中', 14), 14)
  assert.equal(estimateReaderStatusWidth(' ', 14), 14 * 0.3)
  assert.equal(estimateReaderStatusWidth('ab', 14), 14 * 0.55 * 2)
  assert.ok(estimateReaderStatusWidth('中文abc', 14) > estimateReaderStatusWidth('abc中文', 14) - 1e-9)
})

// ---------------------------------------------------------------- 折行

test('wrapReaderStatusText:空/空白回空数组,短文本单行', () => {
  assert.deepEqual(wrapReaderStatusText('', 100), [])
  assert.deepEqual(wrapReaderStatusText('   ', 100), [])
  assert.deepEqual(wrapReaderStatusText('加载中…', 100), ['加载中…'])
})

test('wrapReaderStatusText:超宽贪心断行,行数不超 maxLines', () => {
  const text = '第一段内容足够长需要折行处理并且还有第二段内容继续超宽'
  const lines = wrapReaderStatusText(text, 140, (s) => estimateReaderStatusWidth(s, 14))
  assert.ok(lines.length >= 2, `应折成多行(实际 ${lines.length})`)
  assert.ok(lines.length <= 2, '默认最多 2 行')
  for (const l of lines) assert.ok(estimateReaderStatusWidth(l, 14) <= 140 + 14, `行宽应不超 maxWidth+1em:${l}`)
})

test('wrapReaderStatusText:到顶仍超 → 最后一行截断加省略号', () => {
  const text = '甲'.repeat(60)
  const lines = wrapReaderStatusText(text, 70, (s) => estimateReaderStatusWidth(s, 14), 2)
  assert.equal(lines.length, 2)
  assert.ok(lines[1].endsWith('…'), `最后一行应以省略号收尾:${lines[1]}`)
  assert.ok(estimateReaderStatusWidth(lines[1], 14) <= 70 + 1e-6, '截断行不应超宽')
})

// ---------------------------------------------------------------- 布局

test('readerStatusRows:空 specs/空文本回空数组', () => {
  assert.deepEqual(readerStatusRows(VW, VH, NO_INSETS, []), [])
  assert.deepEqual(readerStatusRows(VW, VH, NO_INSETS, [null, undefined, spec({ text: '  ' })]), [])
})

test('readerStatusRows:顶距=insets.top+STATUS_TOP_GAP,水平居中,宽不超 STATUS_MAX_W', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [spec({ text: '短提示' })])
  assert.equal(rows.length, 1)
  const r = rows[0]
  assert.equal(r.banner.y, STATUS_TOP_GAP)
  assert.equal(r.banner.width, Math.min(VW - STATUS_MARGIN * 2, STATUS_MAX_W))
  assert.equal(r.banner.width, STATUS_MAX_W, '宽视口应夹到 STATUS_MAX_W')
  assert.ok(Math.abs(r.banner.x - (VW - r.banner.width) / 2) < 1e-6, '应水平居中')
  assert.equal(r.banner.height, STATUS_PAD_Y * 2 + STATUS_LINE_H, '单行高 = 2×padY + 行高')
  assert.equal(r.action, null)
  assert.deepEqual(r.lineTexts, ['短提示'])
})

test('readerStatusRows:insets 生效(顶条之下/侧 rail 让位)', () => {
  const insets = { top: 48, bottom: 48, left: 0, right: 52 }
  const rows = readerStatusRows(VW, VH, insets, [spec({ text: '提示' })])
  assert.equal(rows[0].banner.y, 48 + STATUS_TOP_GAP)
  const availW = VW - insets.left - insets.right - STATUS_MARGIN * 2
  assert.ok(rows[0].banner.x + rows[0].banner.width <= VW - insets.right + 1e-6, '不应越入右侧 rail')
})

test('readerStatusRows:多行状态堆叠,行距 STATUS_ROW_GAP,触底丢弃', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [spec({ text: '第一条' }), spec({ text: '第二条' })])
  assert.equal(rows.length, 2)
  const h0 = rows[0].banner.height
  assert.equal(rows[1].banner.y, rows[0].banner.y + h0 + STATUS_ROW_GAP)
  // 极高状态条列表:视口不足时丢弃后续行(至少保留第一行)。
  const many = Array.from({ length: 30 }, (_, i) => spec({ text: `第${i}条提示内容` }))
  const clipped = readerStatusRows(VW, 200, NO_INSETS, many)
  assert.ok(clipped.length >= 1 && clipped.length < many.length, '触底应丢弃溢出行')
  for (const r of clipped) assert.ok(r.banner.y + r.banner.height <= VH + 1e-6, '保留行不应越底')
})

test('readerStatusRows:动作按钮右锚条内,条高随按钮加高,文本让位', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [spec({ text: '带按钮的提示', action: { label: '重下本章' } })])
  const r = rows[0]
  assert.ok(r.action, '应有动作矩形')
  assert.ok(r.action.width >= STATUS_ACTION_MIN_W)
  assert.equal(r.action.height, STATUS_ACTION_H)
  assert.ok(Math.abs(r.action.x + r.action.width - (r.banner.x + r.banner.width - STATUS_PAD_X)) < 1e-6, '按钮右锚')
  assert.ok(r.action.y >= r.banner.y && r.action.y + r.action.height <= r.banner.y + r.banner.height + 1e-6, '按钮在条内')
  // 单行文本 + 32px 按钮:条高由按钮撑起(2×padY+20=36 > 32+2×6=44 → 44)。
  assert.equal(r.banner.height, STATUS_ACTION_H + 12, '按钮高于文本时条高随按钮')
  // 文本矩形让位按钮:行宽 = banner - 2×padX - (actionW + gap)。
  const textMaxW = r.banner.width - STATUS_PAD_X * 2 - (r.action.width + 10)
  assert.equal(r.lines[0].width, textMaxW)
})

// ---------------------------------------------------------------- 命中

test('readerStatusHit:动作优先于条背景;条外回 null', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [spec({ text: '带按钮', action: { label: '重试' } })])
  const r = rows[0]
  const actHit = readerStatusHit(rows, r.action.x + 2, r.action.y + 2)
  assert.deepEqual(actHit, { rowIndex: 0, part: 'action' })
  const bannerHit = readerStatusHit(rows, r.banner.x + 2, r.banner.y + 2)
  assert.deepEqual(bannerHit, { rowIndex: 0, part: 'banner' })
  assert.equal(readerStatusHit(rows, -5, -5), null)
  assert.equal(readerStatusHit(rows, VW - 1, VH - 1), null)
})

test('readerStatusHit:多行各自命中自己的行号', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [spec({ text: '第一条' }), spec({ text: '第二条' })])
  assert.equal(readerStatusHit(rows, rows[1].banner.x + 1, rows[1].banner.y + 1).rowIndex, 1)
  assert.equal(readerStatusHit(rows, rows[0].banner.x + 1, rows[0].banner.y + 1).rowIndex, 0)
})

// ---------------------------------------------------------------- 语义节点

test('readerStatusNodeIds/readerStatusActionRowId:第 0 行无后缀,其余带 -<n+1>', () => {
  assert.deepEqual(readerStatusNodeIds(0), { status: 'reader-status', action: 'reader-status-action' })
  assert.deepEqual(readerStatusNodeIds(1), { status: 'reader-status-2', action: 'reader-status-action-2' })
  assert.equal(readerStatusActionRowId('reader-status-action'), 0)
  assert.equal(readerStatusActionRowId('reader-status-action-3'), 2)
  assert.equal(readerStatusActionRowId('reader-status'), -1)
  assert.equal(readerStatusActionRowId('shell-back'), -1)
})

test('readerStatusNodes:error→alert+error 态,其余 status;busy 透传;name 非空', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [
    spec({ tone: 'error', text: '本章加载失败', action: { label: '重试', busy: true } }),
    spec({ tone: 'info', text: '加载中…', busy: true }),
  ])
  const nodes = readerStatusNodes(rows, null)
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['reader-status'].role, 'alert')
  assert.equal(byId['reader-status'].states.error, true)
  assert.equal(byId['reader-status'].states.busy, undefined, 'busy 在动作上时状态条节点不带 busy')
  assert.equal(byId['reader-status'].name, '本章加载失败')
  assert.equal(byId['reader-status-action'].role, 'button')
  assert.equal(byId['reader-status-action'].name, '重试')
  assert.equal(byId['reader-status-action'].states.busy, true)
  assert.equal(byId['reader-status-2'].role, 'status')
  assert.equal(byId['reader-status-2'].states.busy, true)
  assert.equal(byId['reader-status-2'].bounds, rows[1].banner)
  for (const n of nodes) assert.ok(n.name && n.name.trim(), `语义 name 必填:${n.id}`)
})

test('readerStatusNodes:disabled 动作带 disabled 态;focusId 命中时 focused=true', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [spec({ text: '提示', action: { label: '重试', disabled: true } })])
  const nodes = readerStatusNodes(rows, 'reader-status-action')
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['reader-status-action'].states.disabled, true)
  assert.equal(byId['reader-status-action'].states.focused, true)
})

test('readerStatusFocusIds:禁用/忙碌动作不进焦点;readerStatusFocusRect 对应动作矩形', () => {
  const rows = readerStatusRows(VW, VH, NO_INSETS, [
    spec({ text: '甲', action: { label: '重试' } }),
    spec({ text: '乙', action: { label: '禁用', disabled: true } }),
    spec({ text: '丙', action: { label: '忙', busy: true } }),
    spec({ text: '丁' }),
  ])
  assert.deepEqual(readerStatusFocusIds(rows), ['reader-status-action'])
  const rect = readerStatusFocusRect(rows, 'reader-status-action')
  assert.deepEqual(rect, rows[0].action)
  assert.equal(readerStatusFocusRect(rows, null), null)
  assert.equal(readerStatusFocusRect(rows, 'shell-back'), null)
})

// ---------------------------------------------------------------- ReaderStatusStack

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('ReaderStatusStack:三槽独立互不覆盖,specs 顺序 loading→常驻→toast', () => {
  const stack = new ReaderStatusStack()
  stack.setLoading(spec({ text: '加载中…', busy: true }))
  stack.setStatuses([spec({ tone: 'error', text: '章节错误' }), spec({ tone: 'notice', text: '媒体回退' })])
  stack.showToast(spec({ text: '瞬时提示' }))
  const texts = stack.specs().map((s) => s.text)
  assert.deepEqual(texts, ['加载中…', '章节错误', '媒体回退', '瞬时提示'])
  // toast 到期不影响另两槽。
  stack.dispose()
  assert.deepEqual(stack.specs(), [])
})

test('ReaderStatusStack:setStatus 单条替换;空白文本视为清空', () => {
  const stack = new ReaderStatusStack()
  stack.setStatus(spec({ text: 'A' }))
  stack.setStatus(spec({ text: 'B' }))
  assert.deepEqual(stack.specs().map((s) => s.text), ['B'])
  stack.setStatus(null)
  assert.deepEqual(stack.specs(), [])
  stack.setStatus(spec({ text: '  ' }))
  assert.deepEqual(stack.specs(), [])
})

test('ReaderStatusStack:toast 自动消失(缺省 READER_TOAST_MS 口径,用短时长验证到期清空)', async () => {
  let changes = 0
  const stack = new ReaderStatusStack({ onChange: () => (changes += 1), defaultToastMs: 30 })
  stack.showToast(spec({ text: 'hint' }))
  assert.equal(stack.view().toast.text, 'hint')
  assert.ok(changes >= 1, 'showToast 应触发 onChange')
  await sleep(80)
  assert.equal(stack.view().toast, null, '到期应自动清空 toast')
  assert.ok(changes >= 2, '到期清空应再触发 onChange')
})

test('ReaderStatusStack:spec.autoDismissMs 优先;0 = 不自动消失;新 toast 替换旧 toast 且旧定时器不作废新 toast', async () => {
  const stack = new ReaderStatusStack({ defaultToastMs: 20 })
  stack.showToast(spec({ text: '常驻 toast', autoDismissMs: 0 }))
  await sleep(60)
  assert.equal(stack.view().toast?.text, '常驻 toast', 'autoDismissMs=0 不应消失')
  stack.showToast(spec({ text: '新 toast' }))
  assert.equal(stack.view().toast.text, '新 toast', '新 toast 应替换旧 toast')
  await sleep(60)
  assert.equal(stack.view().toast, null, '新 toast 按缺省时长消失')
})

test('ReaderStatusStack:dismissToast 立即清空并作废定时器', async () => {
  const stack = new ReaderStatusStack({ defaultToastMs: 20 })
  stack.showToast(spec({ text: 'x' }))
  stack.dismissToast()
  assert.equal(stack.view().toast, null)
  await sleep(50)
  assert.equal(stack.view().toast, null)
})

test('ReaderStatusStack:槽存副本(改原 spec 不影响栈)', () => {
  const stack = new ReaderStatusStack()
  const s = spec({ text: '原文' })
  stack.setStatus(s)
  s.text = '改后'
  assert.equal(stack.view().persistent[0].text, '原文')
})

// ---------------------------------------------------------------- 布局×命中×语义一致性

test('一致性:同一布局喂命中/语义/焦点,几何互不冲突', () => {
  const rows = readerStatusRows(VW, VH, { top: 48, bottom: 0, left: 0, right: 0 }, [
    spec({ tone: 'notice', text: '本地文件已失效，已改用在线内容。', action: { label: '重下本章' } }),
    spec({ text: '低对比提示' }),
  ])
  assert.equal(rows.length, 2)
  const nodes = readerStatusNodes(rows, 'reader-status-action')
  const hit = readerStatusHit(rows, rows[0].action.x + 1, rows[0].action.y + 1)
  assert.deepEqual(hit, { rowIndex: 0, part: 'action' })
  const focused = nodes.find((n) => n.id === 'reader-status-action')
  assert.deepEqual(focused.bounds, rows[0].action, '语义 bounds 与布局同源')
  assert.ok(rows[0].banner.y >= 48, '应在顶条之下')
})
// ---------------------------------------------------------------- #t217 R3 壳侧共享组合类

test('#t217 R3:ReaderStatusHost 组合接线 — 变更触发 onLayout+requestFrame;view/specs 透传;dispose 清空', () => {
  const events = []
  const host = new ReaderStatusHost({
    onLayout: () => events.push('layout'),
    requestFrame: () => events.push('frame'),
  })
  // setStatus:栈更新 → onLayout(壳层重排)→ requestFrame(壳层请求重绘)。
  host.setStatus({ tone: 'info', text: '加载中' })
  assert.deepEqual(events, ['layout', 'frame'], '变更应先重排后请求重绘')
  events.length = 0
  assert.deepEqual(host.view().persistent.map((s) => s.text), ['加载中'])
  assert.deepEqual(host.specs().map((s) => s.text), ['加载中'])
  // setStatuses:空条目过滤,顺序即布局顺序。
  host.setStatuses([{ tone: 'notice', text: '甲' }, null, { tone: 'info', text: '乙' }])
  assert.deepEqual(host.view().persistent.map((s) => s.text), ['甲', '乙'])
  events.length = 0
  // showToast:autoDismissMs=0 不建定时器;toast 槽替换。
  host.showToast({ tone: 'info', text: '提示', autoDismissMs: 0 })
  assert.deepEqual(events, ['layout', 'frame'])
  assert.equal(host.view().toast?.text, '提示')
  assert.deepEqual(host.specs().map((s) => s.text), ['甲', '乙', '提示'], 'specs 顺序:常驻 → toast')
  events.length = 0
  // dispose:清定时器与全部槽(不触发回调;与 ReaderStatusStack.dispose 同口径)。
  host.dispose()
  assert.equal(host.view().persistent.length, 0)
  assert.equal(host.view().toast, null)
  assert.deepEqual(events, [], 'dispose 不触发 onLayout/requestFrame')
  // 缺省 options:无回调也不抛(壳层未注入时安全)。
  const bare = new ReaderStatusHost()
  bare.setStatus({ tone: 'info', text: 'x' })
  assert.equal(bare.view().persistent.length, 1)
  bare.dispose()
})
