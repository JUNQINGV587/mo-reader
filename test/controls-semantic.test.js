// #198 控件库:语义注册表单测(角色/名称/状态/边界 + 变更通知)。
import assert from 'node:assert/strict'
import test from 'node:test'
import { SemanticRegistry } from '../src/web/render/ui-semantic.ts'
import { SEMANTIC_ROLE_MAP } from '../src/web/render/semantic-dom.ts'

const node = (id, role, name, extra = {}) => ({ id, role, name, ...extra })

test('upsert 拒绝空名称:name 必填', () => {
  const reg = new SemanticRegistry()
  assert.throws(() => reg.upsert(node('b1', 'button', '')), /non-empty name/)
  assert.throws(() => reg.upsert(node('b1', 'button', '   ')), /non-empty name/)
  assert.equal(reg.size(), 0)
  reg.upsert(node('b1', 'button', '确定'))
  assert.equal(reg.size(), 1)
})

test('get 返回副本:外部改动不污染注册表', () => {
  const reg = new SemanticRegistry()
  reg.upsert(node('b1', 'button', '确定', { bounds: { x: 0, y: 0, width: 88, height: 44 } }))
  const got = reg.get('b1')
  got.name = '篡改'
  got.bounds.width = 999
  assert.equal(reg.get('b1').name, '确定')
  assert.equal(reg.get('b1').bounds.width, 88)
  assert.equal(reg.get('nope'), undefined)
})

test('setStates 合并状态;undefined 字段删除', () => {
  const reg = new SemanticRegistry()
  reg.upsert(node('t1', 'tab', '列表', { states: { selected: true } }))
  reg.setStates('t1', { selected: false, focused: true })
  const got = reg.get('t1')
  assert.equal(got.states.selected, false)
  assert.equal(got.states.focused, true)
  reg.setStates('t1', { focused: undefined })
  assert.equal('focused' in reg.get('t1').states, false)
  // 不存在的 id 静默忽略
  reg.setStates('nope', { selected: true })
  assert.equal(reg.get('nope'), undefined)
})

test('removePrefix 支持列表窗口化移除', () => {
  const reg = new SemanticRegistry()
  reg.upsert(node('list-main', 'list', '条目列表'))
  for (let i = 0; i < 5; i++) reg.upsert(node(`li-${i}`, 'listitem', `第 ${i} 项`))
  reg.upsert(node('li-x', 'listitem', '外来项'))
  assert.equal(reg.removePrefix('li-'), 6)
  assert.equal(reg.size(), 1)
  assert.ok(reg.has('list-main'))
})

test('变更通知与 revision:每次 upsert/remove/前缀移除都触发', () => {
  const reg = new SemanticRegistry()
  let hits = 0
  const off = reg.onChange(() => hits++)
  const rev0 = reg.revision()
  reg.upsert(node('a', 'button', '甲'))
  assert.equal(hits, 1)
  assert.ok(reg.revision() > rev0)
  reg.remove('a')
  assert.equal(hits, 2)
  reg.upsert(node('li-0', 'listitem', '第 0 项'))
  reg.removePrefix('li-')
  assert.equal(hits, 4)
  off()
  reg.upsert(node('b', 'button', '乙'))
  assert.equal(hits, 4, '取消订阅后不再通知')
})

test('all() 返回当前活动集合且带角色/名称/边界', () => {
  const reg = new SemanticRegistry()
  reg.upsert(node('d1', 'dialog', '弹窗', { states: { modal: true }, bounds: { x: 400, y: 260, width: 480, height: 280 } }))
  reg.upsert(node('toast-1', 'alert', '已保存'))
  const all = reg.all()
  assert.equal(all.length, 2)
  const roles = all.map((n) => n.role)
  assert.ok(roles.includes('dialog'))
  assert.ok(roles.includes('alert'))
  const dlg = all.find((n) => n.id === 'd1')
  assert.equal(dlg.states.modal, true)
  assert.equal(dlg.bounds.width, 480)
  for (const n of all) assert.ok(n.name.length > 0)
})

test('reset 清空集合并通知', () => {
  const reg = new SemanticRegistry()
  reg.upsert(node('a', 'button', '甲'))
  let hits = 0
  reg.onChange(() => hits++)
  reg.reset()
  assert.equal(reg.size(), 0)
  assert.equal(hits, 1)
})
// ---- #t217 R2:SemanticRole ∪ textbox/text;ROLE_MAP 全角色显式覆盖(无 ?? 兜底路径) ----

test('#t217 R2:ROLE_MAP 覆盖全部语义角色;textbox→textbox、text→generic(显式映射)', () => {
  const roles = [
    'button', 'tablist', 'tab', 'list', 'listitem', 'grid', 'griditem',
    'dialog', 'alert', 'status', 'image', 'icon', 'heading', 'scrollbox',
    'textbox', 'text',
  ]
  for (const r of roles) {
    assert.ok(Object.prototype.hasOwnProperty.call(SEMANTIC_ROLE_MAP, r), `${r} 应有显式 ROLE_MAP 条目`)
    assert.equal(typeof SEMANTIC_ROLE_MAP[r], 'string', `${r} 映射应为字符串`)
    assert.ok(SEMANTIC_ROLE_MAP[r].length > 0, `${r} 映射不应为空`)
  }
  // 目录查询/跳转输入框(ARIA 1.2 textbox)与卷行(text→generic,显式映射非兜底;卷行契约保持)。
  assert.equal(SEMANTIC_ROLE_MAP.textbox, 'textbox')
  assert.equal(SEMANTIC_ROLE_MAP.text, 'generic')
  assert.equal(Object.keys(SEMANTIC_ROLE_MAP).length, roles.length, 'ROLE_MAP 不应有多余/缺失角色')
})
