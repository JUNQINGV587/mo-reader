// t206c 纯逻辑单测:TXT 目录规则草稿操作/试切/分组管理纯函数。
// (spec #194 / issue #206 第三张卡;跑 dist/test/gpu-shelf-rules.js,
//  模式沿用 test/gpu-shelf-tools.test.js:esbuild 出 bundle 后 node --test。)
import { test } from 'node:test'
import assert from 'node:assert/strict'

const M = await import('../dist/test/gpu-shelf-rules.js')

const RULE = (over = {}) => ({
  id: 'rule-1', name: '规则 1', pattern: '^【.+】$', flags: '', enabled: true, ...over,
})

// ---- 动作值与字段 id(宿主 handler / E2E 语义 id 的唯一来源) ----

test('SHELF_RULE_ACTIONS:13 个稳定动作值', () => {
  assert.deepEqual(M.SHELF_RULE_ACTIONS, {
    toggleTxtRules: 'toggle-txt-rules',
    addTxtRule: 'add-txt-rule',
    removeTxtRule: 'remove-txt-rule',
    moveTxtRule: 'move-txt-rule',
    toggleTxtRuleEnabled: 'toggle-txt-rule-enabled',
    testTxtRules: 'test-txt-rules',
    saveTxtRules: 'save-txt-rules',
    toggleGroupManager: 'toggle-group-manager',
    saveGroup: 'save-group',
    toggleGroupFlag: 'toggle-group-flag',
    moveGroup: 'move-group',
    removeGroup: 'remove-group',
    createGroup: 'create-group',
  })
  assert.equal(M.SHELF_RULE_ALL_ACTIONS.length, 13)
  assert.equal(new Set(M.SHELF_RULE_ALL_ACTIONS).size, 13)
})

test('字段 id:示例文本/新建分组名/规则行字段/分组行字段', () => {
  assert.equal(M.SHELF_TXT_RULE_SAMPLE_FIELD, 'shelf-txt-rules-sample')
  assert.equal(M.SHELF_GROUP_NEW_NAME_FIELD, 'shelf-group-new')
  assert.equal(M.shelfTxtRuleFieldId('rule-1', 'name'), 'shelf-txt-rule-rule-1-name')
  assert.equal(M.shelfTxtRuleFieldId('rule-1', 'pattern'), 'shelf-txt-rule-rule-1-pattern')
  assert.equal(M.shelfTxtRuleFieldId('rule-1', 'flags'), 'shelf-txt-rule-rule-1-flags')
  assert.equal(M.shelfGroupNameFieldId('g1'), 'shelf-group-name-g1')
  // 规则 id 内嵌字段名保持唯一(草稿增删后 id 会变,同刻不冲突)。
  const ids = new Set()
  for (const rid of ['rule-1', 'rule-2']) {
    for (const part of ['name', 'pattern', 'flags']) ids.add(M.shelfTxtRuleFieldId(rid, part))
  }
  ids.add(M.SHELF_TXT_RULE_SAMPLE_FIELD)
  ids.add(M.SHELF_GROUP_NEW_NAME_FIELD)
  assert.equal(ids.size, 8)
})

// ---- TXT 规则块:resolveShelfRules ----

test('resolveShelfRules:缺省全收起/空草稿;草稿数组深拷贝不被外部引用', () => {
  const r = M.resolveShelfRules(null)
  assert.equal(r.txtRulesOpen, false)
  assert.equal(r.txtRuleBusy, false)
  assert.deepEqual(r.txtRuleDraft, [])
  assert.equal(r.txtRuleSample, '')
  assert.equal(r.txtRulePreview, null)
  assert.equal(r.txtRuleNotice, '')
  const draft = [RULE()]
  const r2 = M.resolveShelfRules({ txtRulesOpen: true, txtRuleDraft: draft, txtRuleSample: 'x' })
  assert.equal(r2.txtRulesOpen, true)
  assert.notEqual(r2.txtRuleDraft, draft)
  assert.notEqual(r2.txtRuleDraft[0], draft[0])
  assert.deepEqual(r2.txtRuleDraft, draft)
  assert.equal(r2.txtRuleSample, 'x')
})

test('addTxtRuleToDraft:追加规则,名称按条数编号;满 20 条拒绝并给提示', () => {
  const first = M.addTxtRuleToDraft([])
  assert.equal(first.draft.length, 1)
  assert.equal(first.draft[0].name, '规则 1')
  assert.equal(first.draft[0].enabled, true)
  assert.match(first.draft[0].id, /^rule-/)
  assert.equal(first.notice, '')
  const second = M.addTxtRuleToDraft(first.draft)
  assert.equal(second.draft.length, 2)
  assert.equal(second.draft[1].name, '规则 2')
  // 上限 20(txt-rules TXT_TOC_RULE_MAX);第 21 条拒绝,草稿原样。
  let draft = second.draft
  for (let i = 3; i <= 20; i++) draft = M.addTxtRuleToDraft(draft).draft
  assert.equal(draft.length, 20)
  const over = M.addTxtRuleToDraft(draft)
  assert.equal(over.draft.length, 20)
  assert.match(over.notice, /^最多 \d+ 条规则$/)
})

test('removeTxtRuleAt:合法索引删除,越界原样返回拷贝', () => {
  const draft = [RULE({ id: 'a' }), RULE({ id: 'b' }), RULE({ id: 'c' })]
  assert.deepEqual(M.removeTxtRuleAt(draft, 1).map((r) => r.id), ['a', 'c'])
  assert.deepEqual(M.removeTxtRuleAt(draft, -1).map((r) => r.id), ['a', 'b', 'c'])
  assert.deepEqual(M.removeTxtRuleAt(draft, 3).map((r) => r.id), ['a', 'b', 'c'])
  assert.notEqual(M.removeTxtRuleAt(draft, 0), draft)
})

test('moveTxtRuleAt:下移/上移/首尾越界原样', () => {
  const draft = [RULE({ id: 'a' }), RULE({ id: 'b' }), RULE({ id: 'c' })]
  assert.deepEqual(M.moveTxtRuleAt(draft, 0, 1).map((r) => r.id), ['b', 'a', 'c'])
  assert.deepEqual(M.moveTxtRuleAt(draft, 2, -1).map((r) => r.id), ['a', 'c', 'b'])
  assert.deepEqual(M.moveTxtRuleAt(draft, 0, -1).map((r) => r.id), ['a', 'b', 'c'])
  assert.deepEqual(M.moveTxtRuleAt(draft, 2, 1).map((r) => r.id), ['a', 'b', 'c'])
  assert.deepEqual(M.moveTxtRuleAt(draft, -1, 1).map((r) => r.id), ['a', 'b', 'c'])
})

test('toggleTxtRuleEnabledAt:翻转 enabled;越界原样', () => {
  const draft = [RULE({ enabled: true }), RULE({ enabled: false })]
  const next = M.toggleTxtRuleEnabledAt(draft, 0)
  assert.equal(next[0].enabled, false)
  assert.equal(next[1].enabled, false)
  assert.equal(draft[0].enabled, true) // 不改原数组
  assert.deepEqual(M.toggleTxtRuleEnabledAt(draft, 9), draft)
})

test('canTestTxtRules:空白示例不可试切,非空白可以', () => {
  assert.equal(M.canTestTxtRules(''), false)
  assert.equal(M.canTestTxtRules('  \n '), false)
  assert.equal(M.canTestTxtRules(null), false)
  assert.equal(M.canTestTxtRules('第1章'), true)
})

test('validateTxtRuleDraft:空正则报「第 N 条」(1 基),全填返回 null', () => {
  assert.equal(M.validateTxtRuleDraft([]), null)
  assert.equal(M.validateTxtRuleDraft([RULE({ pattern: '' })]), '第 1 条规则还没填正则')
  assert.equal(
    M.validateTxtRuleDraft([RULE({ pattern: '^a' }), RULE({ id: 'x', pattern: '  ' })]),
    '第 2 条规则还没填正则',
  )
  assert.equal(M.validateTxtRuleDraft([RULE({ pattern: '^a' }), RULE({ id: 'x', pattern: '^b' })]), null)
})

test('runTxtRulesPreview:用户规则命中 1 基、内置 0、非法规则/停用规则跳过、空示例报错', () => {
  // 用户规则命中:matchedRules 1 基(编译顺序)。
  const p1 = M.runTxtRulesPreview([RULE({ pattern: '^【.+】' })], '【第一章】出发\n正文一行\n别的')
  assert.deepEqual(p1.titles, ['【第一章】出发'])
  assert.deepEqual(p1.matchedRules, [1])
  assert.equal(p1.error, '')
  // 内置规则兜底命中记 0。
  const p2 = M.runTxtRulesPreview([], '第1章 出发\n正文')
  assert.deepEqual(p2.titles, ['第1章 出发'])
  assert.deepEqual(p2.matchedRules, [0])
  // 非法正则:编译期静默跳过,不炸不报 error(与 previewTxtTocRules 契约一致)。
  const p3 = M.runTxtRulesPreview([RULE({ pattern: '(' })], '第2章 继续')
  assert.deepEqual(p3.titles, ['第2章 继续'])
  assert.deepEqual(p3.matchedRules, [0])
  // 停用规则不参与试切。
  const p4 = M.runTxtRulesPreview([RULE({ pattern: '^第.+章', enabled: false })], '第1章 开始')
  assert.deepEqual(p4.titles, ['第1章 开始'])
  // 空示例:错误文案与 txt-rules 一致。
  const p5 = M.runTxtRulesPreview([RULE()], '   ')
  assert.deepEqual(p5.titles, [])
  assert.equal(p5.error, '先粘贴一段示例文本')
})

test('txtRulesSavedNotice:保存成功提示条数', () => {
  assert.equal(M.txtRulesSavedNotice(2), '已保存 2 条规则，导入 TXT 时生效')
})

// ---- 分组管理块:resolveShelfGroups 与纯函数 ----

test('resolveShelfGroups:缺省收起/空行/空草稿;行归一化补默认值', () => {
  const g = M.resolveShelfGroups(null)
  assert.equal(g.groupManagerOpen, false)
  assert.deepEqual(g.groupRows, [])
  assert.deepEqual(g.groupDrafts, {})
  assert.equal(g.groupNotice, '')
  const rows = M.resolveShelfGroups({
    groupManagerOpen: true,
    groupRows: [{ id: 'g1', name: '科幻' }, { id: '', name: '无 id 丢弃' }, { name: '无 id 丢弃' }],
  }).groupRows
  assert.deepEqual(rows, [{ id: 'g1', name: '科幻', order: 0, noRefresh: false, readOnly: false }])
})

test('groupNameDraftOf:草稿优先,无草稿回退行名,未知 id 空串', () => {
  const rows = [{ id: 'g1', name: '科幻', order: 0, noRefresh: false, readOnly: false }]
  assert.equal(M.groupNameDraftOf(rows, {}, 'g1'), '科幻')
  assert.equal(M.groupNameDraftOf(rows, { g1: '新名' }, 'g1'), '新名')
  assert.equal(M.groupNameDraftOf(rows, { g1: '' }, 'g1'), '')
  assert.equal(M.groupNameDraftOf(rows, {}, 'gx'), '')
})

test('canCreateGroup:trim 后非空才可建', () => {
  assert.equal(M.canCreateGroup(''), false)
  assert.equal(M.canCreateGroup('   '), false)
  assert.equal(M.canCreateGroup(null), false)
  assert.equal(M.canCreateGroup(' 武侠 '), true)
})

test('moveGroupRowAt:下移/上移/越界原样', () => {
  const rows = [
    { id: 'a', name: 'A', order: 0, noRefresh: false, readOnly: false },
    { id: 'b', name: 'B', order: 1, noRefresh: false, readOnly: false },
  ]
  assert.deepEqual(M.moveGroupRowAt(rows, 0, 1).map((r) => r.id), ['b', 'a'])
  assert.deepEqual(M.moveGroupRowAt(rows, 1, -1).map((r) => r.id), ['b', 'a'])
  assert.deepEqual(M.moveGroupRowAt(rows, 0, -1).map((r) => r.id), ['a', 'b'])
  assert.deepEqual(M.moveGroupRowAt(rows, 1, 1).map((r) => r.id), ['a', 'b'])
})

test('分组通知文案与旧 DOM 一致', () => {
  assert.equal(M.groupCreatedNotice('武侠'), '已新建分组「武侠」')
  assert.equal(M.groupSavedNotice('武侠'), '已保存分组「武侠」')
  assert.equal(M.groupRemovedNotice('工具'), '已删除分组「工具」，书回到未分组')
  assert.equal(M.groupOrderSavedNotice(), '分组顺序已保存')
})