// #199a 方向键空间导航(ui-focus.navigateFocus)与语义 DOM 层同步
// (semantic-dom.SemanticDomLayer)的纯逻辑单测——无浏览器。
// 运行:node --test test/controls-arrow-nav.test.js(随 npm test 的 test/*.test.js 通配)。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createFocusModel,
  focusId,
  moveFocus,
  navigateFocus,
  popModal,
  pushModal,
  rectCenter,
  setFocus,
} from '../src/web/render/ui-focus.ts'
import { SemanticRegistry } from '../src/web/render/ui-semantic.ts'
import { SemanticDomLayer } from '../src/web/render/semantic-dom.ts'

/* ---------- 几何导航 ---------- */

function item(id, x, y, w = 100, h = 50, disabled = false) {
  return { id, rect: { x, y, width: w, height: h }, disabled }
}

/**
 * 双行布局 + 一个对角候选:
 * 行1(y=0): a(0) b(200) d(100,禁用) c(400);行2(y=200): t1(0) t2(400);e(200,100)。
 * 中心:a(50,25) b(250,25) c(450,25) t1(50,225) t2(450,225) e(250,125)。
 */
function gallery() {
  const items = new Map()
  const defs = [
    ['a', 0, 0, false],
    ['b', 200, 0, false],
    ['d', 100, 0, true],
    ['c', 400, 0, false],
    ['t1', 0, 200, false],
    ['t2', 400, 200, false],
    ['e', 200, 100, false],
  ]
  for (const [id, x, y, dis] of defs) items.set(id, item(id, x, y, 100, 50, dis))
  const model = createFocusModel(['a', 'b', 'd', 'c', 't1', 't2', 'e'], 0)
  return { model, items }
}

test('rectCenter 取 rect 中心', () => {
  assert.deepEqual(rectCenter({ x: 10, y: 20, width: 100, height: 50 }), { cx: 60, cy: 45 })
})

test('右键:取右侧最近候选,跳过禁用项', () => {
  const { model, items } = gallery()
  setFocus(model, 'a', items)
  // d(中心150)比 b(250)近但禁用 → 跳过;b 主轴 200+垂距 0 胜 e(200+100)。
  assert.equal(navigateFocus(model, 'right', items), 'b')
  setFocus(model, 'b', items)
  // b→右侧:d 在左(跳过),c 主轴 200,e 主轴 0(不在右)→ c。
  assert.equal(navigateFocus(model, 'right', items), 'c')
  setFocus(model, 'c', items)
  assert.equal(navigateFocus(model, 'right', items), null, '最右无候选应保持不动')
})

test('左键:对称移动,最左无候选保持不动', () => {
  const { model, items } = gallery()
  setFocus(model, 'c', items)
  assert.equal(navigateFocus(model, 'left', items), 'b')
  setFocus(model, 'b', items)
  assert.equal(navigateFocus(model, 'left', items), 'a')
  setFocus(model, 'a', items)
  assert.equal(navigateFocus(model, 'left', items), null)
})

test('上下键:跨行到另一行,按中心距离取最近', () => {
  const { model, items } = gallery()
  setFocus(model, 'a', items)
  // 下方候选:t1(主轴200+垂距0) vs e(75+200) vs t2(200+400) → t1。
  assert.equal(navigateFocus(model, 'down', items), 't1')
  setFocus(model, 't2', items)
  // 上方候选:c(200+0) vs e(200+200) → c。
  assert.equal(navigateFocus(model, 'up', items), 'c')
  setFocus(model, 't1', items)
  assert.equal(navigateFocus(model, 'up', items), 'a')
  setFocus(model, 'a', items)
  assert.equal(navigateFocus(model, 'up', items), null, '顶行无上方候选应保持不动')
})

test('垂直距离作同轴并列的 tiebreak', () => {
  const { model, items } = gallery()
  setFocus(model, 'a', items)
  // b(200,0) 与 e(200,100) 主轴同为 200 → 取垂距小的 b。
  assert.equal(navigateFocus(model, 'right', items), 'b')
})

test('无焦点:方向键落到环内第一个可聚焦项', () => {
  const { model, items } = gallery()
  assert.equal(focusId(model), null)
  assert.equal(navigateFocus(model, 'right', items), 'a')
  assert.equal(navigateFocus(model, 'left', items), 'a')
})

test('无 rect / 全禁用 / 空环:返回 null(保持不动)', () => {
  const { model, items } = gallery()
  items.get('b').rect = undefined
  setFocus(model, 'a', items)
  // b 无 rect 不可聚焦;a 右侧只剩 e(200+100) → e。
  assert.equal(navigateFocus(model, 'right', items), 'e')
  const empty = createFocusModel([], 0)
  assert.equal(navigateFocus(empty, 'right', items), null)
  const allDisabled = new Map([['x', item('x', 0, 0, 100, 50, true)]])
  const m2 = createFocusModel(['x'], 0)
  setFocus(m2, 'x', allDisabled) // setFocus 拒绝禁用
  assert.equal(focusId(m2), null)
  assert.equal(navigateFocus(m2, 'right', allDisabled), null)
})

test('弹窗内:方向键只在模态环内移动,不越出弹窗', () => {
  const { model, items } = gallery()
  setFocus(model, 'a', items)
  items.set('m1', item('m1', 500, 300))
  items.set('m2', item('m2', 700, 300))
  pushModal(model, ['m1', 'm2'], 0)
  assert.equal(focusId(model), null, '压栈后无焦点')
  assert.equal(navigateFocus(model, 'right', items), 'm1', '无焦点落弹窗环第一项')
  setFocus(model, 'm1', items)
  assert.equal(navigateFocus(model, 'right', items), 'm2')
  setFocus(model, 'm2', items)
  assert.equal(navigateFocus(model, 'right', items), null, '弹窗最右不越界')
  assert.equal(navigateFocus(model, 'left', items), 'm1')
  const restored = popModal(model)
  assert.equal(restored, 'a', '弹栈恢复原焦点')
  assert.equal(focusId(model), 'a')
})

test('Tab 遍历回归:跳过禁用、首尾循环、弹窗压弹栈不受方向键影响', () => {
  const { model, items } = gallery()
  assert.equal(moveFocus(model, 1, items), true)
  assert.equal(focusId(model), 'a', '无焦点 Tab 从入口落点开始')
  moveFocus(model, 1, items)
  assert.equal(focusId(model), 'b')
  moveFocus(model, 1, items)
  assert.equal(focusId(model), 'c', 'Tab 也跳过禁用 d')
  for (let i = 0; i < 4; i++) moveFocus(model, 1, items)
  assert.equal(focusId(model), 'a', '尾后循环回首')
  moveFocus(model, -1, items)
  assert.equal(focusId(model), 'e', '反向循环到尾部(跳过禁用的 d 无所谓,e 是尾)')
})

/* ---------- 语义 DOM 层同步(最小 DOM 替身) ---------- */

function makeFakeDom() {
  const mk = (tag) => {
    const attrs = new Map()
    const el = {
      tagName: tag.toUpperCase(),
      style: {},
      children: [],
      parentNode: null,
      setAttribute(k, v) {
        attrs.set(k, String(v))
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null
      },
      hasAttribute(k) {
        return attrs.has(k)
      },
      removeAttribute(k) {
        attrs.delete(k)
      },
      appendChild(c) {
        c.parentNode = el
        el.children.push(c)
        return c
      },
      remove() {
        if (el.parentNode) {
          const i = el.parentNode.children.indexOf(el)
          if (i >= 0) el.parentNode.children.splice(i, 1)
          el.parentNode = null
        }
      },
      querySelector(sel) {
        return typeof el._q === 'function' ? el._q(sel) : null
      },
    }
    return el
  }
  return { mk, document: { createElement: (t) => mk(t) } }
}

function makeLayer() {
  const { mk, document } = makeFakeDom()
  globalThis.document = document
  const registry = new SemanticRegistry()
  const host = mk('div')
  const canvas = mk('canvas')
  host._q = (sel) => (sel === 'canvas' ? canvas : null)
  const layer = new SemanticDomLayer(registry, { container: host, canvas, canvasLabel: '测试' })
  const cont = host.children[0]
  return { registry, layer, host, canvas, cont }
}

test('语义层:节点增/改/删与 registry 一致,属性与几何对齐', () => {
  const { registry, layer, host, canvas, cont } = makeLayer()
  assert.equal(cont.id, 'mo-semantic-dom')
  assert.equal(cont.style.opacity, '0')
  assert.equal(cont.style.pointerEvents, 'none')
  assert.equal(cont.style.display, undefined, '不得用 display:none')
  assert.equal(cont.style.visibility, undefined, '不得用 visibility:hidden')
  assert.equal(cont.getAttribute('aria-hidden'), null, '不得用 aria-hidden')
  assert.equal(canvas.getAttribute('role'), 'application')
  assert.equal(canvas.getAttribute('aria-label'), '测试')

  registry.upsert({ id: 'btn-ok', role: 'button', name: '主要', states: { disabled: false }, bounds: { x: 24, y: 124, width: 120, height: 44 } })
  registry.upsert({ id: 'btn-no', role: 'button', name: '禁用', states: { disabled: true } })
  assert.equal(cont.children.length, 2)
  const ok = cont.children.find((c) => c.id === 'btn-ok')
  const no = cont.children.find((c) => c.id === 'btn-no')
  assert.equal(ok.getAttribute('role'), 'button')
  assert.equal(ok.getAttribute('aria-label'), '主要')
  assert.equal(ok.getAttribute('aria-disabled'), null, 'disabled:false 不落 aria-disabled')
  assert.equal(ok.style.left, '24px')
  assert.equal(ok.style.top, '124px')
  assert.equal(ok.style.width, '120px')
  assert.equal(ok.style.height, '44px')
  assert.equal(no.getAttribute('aria-disabled'), 'true')
  assert.ok(!no.style.left, '无边界节点不定位')

  // 更新:名称/状态/几何变化落到同一节点(不新建)。
  registry.upsert({ id: 'btn-ok', role: 'button', name: '主要改', states: { disabled: true }, bounds: { x: 30, y: 124, width: 130, height: 44 } })
  assert.equal(cont.children.length, 2, '更新不新建节点')
  assert.equal(ok.getAttribute('aria-label'), '主要改')
  assert.equal(ok.getAttribute('aria-disabled'), 'true')
  assert.equal(ok.style.left, '30px')
  assert.equal(ok.style.width, '130px')

  // 删除(窗口滚出/弹窗关闭/toast 过期同此路径)。
  registry.remove('btn-no')
  assert.equal(cont.children.length, 1)
  assert.equal(no.parentNode, null)

  // removePrefix(列表窗口批量清理)。
  registry.upsert({ id: 'listitem:l:1', role: 'listitem', name: '条目1', parent: 'l' })
  registry.upsert({ id: 'listitem:l:2', role: 'listitem', name: '条目2', parent: 'l' })
  assert.equal(cont.children.length, 3)
  registry.removePrefix('listitem:l:')
  assert.equal(cont.children.length, 1)
  layer.destroy()
})

test('语义层:角色映射与 ARIA 状态映射', () => {
  const { registry, cont } = makeLayer()
  const cases = [
    ['tablist', 'tablist', {}],
    ['tab', 'tab', { selected: true }],
    ['list', 'list', {}],
    ['listitem', 'listitem', {}],
    ['grid', 'grid', {}],
    ['griditem', 'gridcell', {}],
    ['dialog', 'dialog', { modal: true }],
    ['alert', 'alert', {}],
    ['status', 'status', { busy: true }],
    ['image', 'img', {}],
    ['icon', 'img', {}],
    ['heading', 'heading', {}],
    ['scrollbox', 'group', {}],
    ['button', 'button', { expanded: true, checked: true, error: true }],
  ]
  for (const [role, aria, states] of cases) {
    registry.upsert({ id: `n-${role}`, role, name: `名称-${role}`, states })
  }
  const byId = Object.fromEntries(cont.children.map((c) => [c.id, c]))
  for (const [role, aria, states] of cases) {
    const el = byId[`n-${role}`]
    assert.equal(el.getAttribute('role'), aria, `role ${role} → ${aria}`)
    if (states.selected) assert.equal(el.getAttribute('aria-selected'), 'true')
    if (states.modal) assert.equal(el.getAttribute('aria-modal'), 'true')
    if (states.busy) assert.equal(el.getAttribute('aria-busy'), 'true')
    if (states.expanded) assert.equal(el.getAttribute('aria-expanded'), 'true')
    if (states.checked) assert.equal(el.getAttribute('aria-checked'), 'true')
    if (states.error) assert.equal(el.getAttribute('aria-invalid'), 'true', 'error → aria-invalid')
  }
})

test('语义层:聚焦节点 data-focused,canvas aria-activedescendant 随焦点变化,无焦点移除', () => {
  const { registry, layer, canvas, cont } = makeLayer()
  registry.upsert({ id: 'x', role: 'button', name: 'X' })
  registry.upsert({ id: 'y', role: 'button', name: 'Y' })
  assert.equal(canvas.getAttribute('aria-activedescendant'), null, '初始无焦点不落 activedescendant')
  registry.setStates('x', { focused: true })
  const ex = cont.children.find((c) => c.id === 'x')
  assert.equal(ex.getAttribute('data-focused'), 'true')
  assert.equal(canvas.getAttribute('aria-activedescendant'), 'x')
  registry.setStates('x', { focused: undefined })
  registry.setStates('y', { focused: true })
  assert.equal(ex.getAttribute('data-focused'), null, '旧焦点摘掉 data-focused')
  assert.equal(canvas.getAttribute('aria-activedescendant'), 'y')
  registry.setStates('y', { focused: undefined })
  assert.equal(canvas.getAttribute('aria-activedescendant'), null, '无焦点移除 activedescendant')
  assert.equal(layer.getFocusedId(), null)
  layer.destroy()
})

test('语义层:destroy 清理容器/节点/canvas 属性,再 sync 不复活', () => {
  const { registry, layer, host, canvas, cont } = makeLayer()
  registry.upsert({ id: 'z', role: 'button', name: 'Z' })
  assert.equal(host.children.length, 1)
  layer.destroy()
  assert.equal(host.children.length, 0, '容器移除')
  assert.equal(cont.children.length, 0, '节点移除')
  assert.equal(canvas.getAttribute('role'), null)
  assert.equal(canvas.getAttribute('aria-label'), null)
  assert.equal(canvas.getAttribute('aria-activedescendant'), null)
  registry.upsert({ id: 'z2', role: 'button', name: 'Z2' })
  assert.equal(host.children.length, 0, '销毁后 registry 变更不再落 DOM')
})
/* ---------- #t217 R2:textbox/text 角色镜像(显式映射,不再走 ?? 兜底) ---------- */

test('#t217 R2:textbox 节点镜像 role=textbox;text 节点镜像 role=generic(显式映射)', () => {
  const { registry, cont } = makeLayer()
  registry.upsert({ id: 'q1', role: 'textbox', name: '搜索章节' })
  registry.upsert({ id: 'v1', role: 'text', name: '第一卷' })
  const q = cont.children.find((c) => c.getAttribute('data-semantic-id') === 'q1')
  const v = cont.children.find((c) => c.getAttribute('data-semantic-id') === 'v1')
  assert.ok(q && v, '两个语义节点都应落 DOM')
  assert.equal(q.getAttribute('role'), 'textbox', 'textbox 应镜像为 textbox(修复前兜底 generic)')
  assert.equal(v.getAttribute('role'), 'generic', 'text 显式映射 generic(卷行契约,非兜底)')
})
