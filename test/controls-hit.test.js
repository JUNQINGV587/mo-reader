// #198 控件库:命中测试单测(触控目标 44px、禁用跳过、上层优先)。
import assert from 'node:assert/strict'
import test from 'node:test'
import { pointInRect, expandRect, tapTargetRect, hitTest, hitTestExact } from '../src/web/render/ui-hit.ts'

const r = (x, y, w, h) => ({ x, y, width: w, height: h })

test('pointInRect 边界含等号', () => {
  assert.ok(pointInRect(0, 0, r(0, 0, 10, 10)))
  assert.ok(pointInRect(10, 10, r(0, 0, 10, 10)))
  assert.ok(!pointInRect(10.1, 5, r(0, 0, 10, 10)))
  assert.ok(!pointInRect(-1, 5, r(0, 0, 10, 10)))
})

test('tapTargetRect:小于 44 的控件按中心扩到 44', () => {
  const t = tapTargetRect(r(40, 40, 24, 24), 44)
  assert.equal(t.width, 44)
  assert.equal(t.height, 44)
  assert.ok(Math.abs(t.x + t.width / 2 - 52) < 1e-9, '中心不变')
  assert.ok(Math.abs(t.y + t.height / 2 - 52) < 1e-9)
  // 已达标控件不扩
  const big = tapTargetRect(r(0, 0, 88, 44), 44)
  assert.equal(big.width, 88)
  assert.equal(big.height, 44)
})

test('触控扩展命中:小图标点击其 44px 触控区边缘也命中', () => {
  const entries = [{ id: 'icon-close', rect: r(40, 40, 24, 24) }]
  // 中心 (52,52);触控区 [30,74)×[30,74);取触控区边缘内一点
  assert.equal(hitTest(31, 52, entries), 'icon-close')
  assert.equal(hitTest(29, 52, entries), null, '触控区外不命中')
  // 严格命中不扩展:29..40 之间不算图标本体
  assert.equal(hitTestExact(35, 52, entries), null)
  assert.equal(hitTestExact(45, 52, entries), 'icon-close')
})

test('禁用控件不参与命中;后绘制者优先', () => {
  const entries = [
    { id: 'under', rect: r(0, 0, 100, 100) },
    { id: 'over', rect: r(0, 0, 100, 100) },
  ]
  assert.equal(hitTest(50, 50, entries), 'over', '上层优先')
  entries[1].enabled = false
  assert.equal(hitTest(50, 50, entries), 'under', '禁用项跳过')
  assert.equal(hitTestExact(50, 50, entries), 'under')
})

test('expandRect 四边外扩', () => {
  const e = expandRect(r(10, 10, 20, 20), 3)
  assert.deepEqual(e, { x: 7, y: 7, width: 26, height: 26 })
})