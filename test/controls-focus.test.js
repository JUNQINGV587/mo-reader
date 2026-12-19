// #198 控件库:画布内焦点模型单测(Tab 顺序/禁用跳过/循环/模态约束)。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createFocusModel,
  focusId,
  moveFocus,
  setFocus,
  clearFocus,
  pushModal,
  popModal,
  modalDepth,
} from '../src/web/render/ui-focus.ts'

const items = (ids, disabled = []) =>
  new Map(ids.map((id) => [id, { id, rect: { x: 0, y: 0, width: 88, height: 44 }, disabled: disabled.includes(id) }]))

test('Tab 顺序:无焦点从入口落点开始,依次后移并首尾循环', () => {
  const it = items(['a', 'b', 'c'])
  const m = createFocusModel(['a', 'b', 'c'])
  assert.equal(focusId(m), null)
  assert.ok(moveFocus(m, 1, it))
  assert.equal(focusId(m), 'a')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'b')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'c')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'a', '尾部应回到头部')
  moveFocus(m, -1, it)
  assert.equal(focusId(m), 'c', '头部 Shift+Tab 应到尾部')
})

test('禁用项在 Tab 遍历中被跳过', () => {
  const it = items(['a', 'b', 'c'], ['b'])
  const m = createFocusModel(['a', 'b', 'c'])
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'a')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'c', 'b 禁用应跳过')
  moveFocus(m, -1, it)
  assert.equal(focusId(m), 'a')
})

test('全部禁用时 Tab 不移动焦点', () => {
  const it = items(['a', 'b'], ['a', 'b'])
  const m = createFocusModel(['a', 'b'])
  assert.equal(moveFocus(m, 1, it), false)
  assert.equal(focusId(m), null)
})

test('setFocus 点击聚焦:环内可用项可直达,禁用/环外拒绝', () => {
  const it = items(['a', 'b', 'c'], ['c'])
  const m = createFocusModel(['a', 'b', 'c'])
  assert.ok(setFocus(m, 'b', it))
  assert.equal(focusId(m), 'b')
  assert.equal(setFocus(m, 'c', it), false, '禁用项不可聚焦')
  assert.equal(focusId(m), 'b')
  assert.equal(setFocus(m, 'zz', it), false)
  clearFocus(m)
  assert.equal(focusId(m), null)
})

test('弹窗焦点约束:push 后 Tab 只在弹窗环内循环', () => {
  const it = items(['btn-open', 'btn-x', 'btn-ok', 'btn-other'])
  const m = createFocusModel(['btn-open', 'btn-other'])
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'btn-open')
  pushModal(m, ['btn-x', 'btn-ok'])
  assert.equal(modalDepth(m), 1)
  assert.equal(focusId(m), null, '打开弹窗后焦点未定')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'btn-x')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'btn-ok')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'btn-x', '不得逃逸到弹窗外')
  moveFocus(m, -1, it)
  assert.equal(focusId(m), 'btn-ok')
  moveFocus(m, -1, it)
  assert.equal(focusId(m), 'btn-x', '反向也不得逃逸')
})

test('弹窗关闭:焦点恢复到打开前的控件', () => {
  const it = items(['btn-open', 'btn-x', 'btn-ok'])
  const m = createFocusModel(['btn-open'])
  moveFocus(m, 1, it)
  moveFocus(m, 1, it) // 回到 btn-open(循环)
  assert.equal(focusId(m), 'btn-open')
  pushModal(m, ['btn-x', 'btn-ok'])
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'btn-x')
  const restored = popModal(m)
  assert.equal(modalDepth(m), 0)
  assert.equal(focusId(m), 'btn-open')
  assert.equal(restored, 'btn-open')
})

test('嵌套弹窗:逐层弹出,焦点逐层恢复', () => {
  const it = items(['a', 'b', 'c', 'd', 'e'])
  const m = createFocusModel(['a'])
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'a')
  pushModal(m, ['b', 'c'])
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'b')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'c')
  pushModal(m, ['d', 'e'])
  assert.equal(modalDepth(m), 2)
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'd')
  moveFocus(m, 1, it)
  assert.equal(focusId(m), 'e', '不得逃逸到内层环')
  popModal(m)
  assert.equal(focusId(m), 'c', '弹回内层环并恢复其焦点')
  popModal(m)
  assert.equal(focusId(m), 'a', '弹回外层并恢复其焦点')
  assert.equal(popModal(m), null, '空栈弹出返回 null')
})