// #t207d (#194 #207 第三张卡) 详情换源/模拟阅读弹窗纯函数单测:
// 换源错误文案/候选计数文案/候选 key/确认键禁用与文案 + 模拟 draft 归一/clamp +
// simulate-field/toggle 载荷 + 弹窗出现条件 + normalizeDetailView 缺省安全。
// 旧 DOM 口径(App.vue@2101219 禁改参照):switchErrorText L7188/switchCandidateKey L7193/
// 换源 sheet L13531–13602/openSimulate L2289/saveSimulate L2300/模拟 sheet L13515–13530。
import test from 'node:test'
import assert from 'node:assert/strict'

const b = await import('../dist/test/gpu-detail-bindings.js')

test('detailSwitchErrorText:旧 switchErrorText 口径 `${sourceUrl}：${message}` join「；」', () => {
  assert.equal(b.detailSwitchErrorText(null), '')
  assert.equal(b.detailSwitchErrorText(undefined), '')
  assert.equal(b.detailSwitchErrorText([]), '')
  assert.equal(
    b.detailSwitchErrorText([{ sourceUrl: 'https://a.example/book/1', message: '源超时' }]),
    'https://a.example/book/1：源超时',
  )
  assert.equal(
    b.detailSwitchErrorText([
      { sourceUrl: 'https://a.example/book/1', message: '源超时' },
      { sourceUrl: 'https://b.example/book/2', message: '404' },
    ]),
    'https://a.example/book/1：源超时；https://b.example/book/2：404',
  )
})

test('detailSwitchHeadText:旧头部计数口径 loading→「搜索中…」否则「N 个候选」', () => {
  assert.equal(b.detailSwitchHeadText(true, 0), '搜索中…')
  assert.equal(b.detailSwitchHeadText(true, 5), '搜索中…')
  assert.equal(b.detailSwitchHeadText(false, 0), '0 个候选')
  assert.equal(b.detailSwitchHeadText(false, 3), '3 个候选')
})

test('detailSwitchCandidateKey:旧 switchCandidateKey 口径 `${sourceUrl}|${bookUrl}` 缺省空串', () => {
  assert.equal(b.detailSwitchCandidateKey({ sourceUrl: 'u1', bookUrl: 'b1' }), 'u1|b1')
  assert.equal(b.detailSwitchCandidateKey({ sourceUrl: 'u1' }), 'u1|')
  assert.equal(b.detailSwitchCandidateKey({ bookUrl: 'b1' }), '|b1')
  assert.equal(b.detailSwitchCandidateKey({}), '|')
  assert.equal(b.detailSwitchCandidateKey(null), '|')
  assert.equal(b.detailSwitchCandidateKey(undefined), '|')
})

test('detailSwitchConfirmDisabled:旧 :disabled="switchBusy || !switchPreview" 口径', () => {
  assert.equal(b.detailSwitchConfirmDisabled(null), true)
  assert.equal(b.detailSwitchConfirmDisabled(undefined), true)
  assert.equal(b.detailSwitchConfirmDisabled({}), true)
  assert.equal(b.detailSwitchConfirmDisabled({ open: true }), true)
  assert.equal(b.detailSwitchConfirmDisabled({ busy: true }), true)
  assert.equal(b.detailSwitchConfirmDisabled({ busy: true, preview: { book: { name: 'x' } } }), true)
  assert.equal(b.detailSwitchConfirmDisabled({ preview: { book: { name: 'x' } } }), false)
  assert.equal(b.detailSwitchConfirmDisabled({ busy: false, preview: { book: { name: 'x' } } }), false)
})

test('detailSwitchConfirmLabel:旧文案 busy→「切换中…」否则「确认换源」', () => {
  assert.equal(b.detailSwitchConfirmLabel(true), '切换中…')
  assert.equal(b.detailSwitchConfirmLabel(false), '确认换源')
})

test('normalizeSimulateDraft:旧 saveSimulate 钳制口径(startChapter≥0 / dailyChapters≥1 / enabled 布尔)', () => {
  // 缺省:enabled false、startDate 空串、startChapter 0、dailyChapters 1(saveSimulate 的 max 兜底)
  assert.deepEqual(b.normalizeSimulateDraft(undefined), {
    enabled: false,
    startDate: '',
    startChapter: 0,
    dailyChapters: 1,
  })
  assert.deepEqual(b.normalizeSimulateDraft(null), {
    enabled: false,
    startDate: '',
    startChapter: 0,
    dailyChapters: 1,
  })
  assert.deepEqual(b.normalizeSimulateDraft({}), {
    enabled: false,
    startDate: '',
    startChapter: 0,
    dailyChapters: 1,
  })
  // 正常值直通
  assert.deepEqual(
    b.normalizeSimulateDraft({ enabled: true, startDate: '2025-01-01', startChapter: 5, dailyChapters: 3 }),
    { enabled: true, startDate: '2025-01-01', startChapter: 5, dailyChapters: 3 },
  )
  // startChapter:max(0, Number(x)||0) —— 旧 saveSimulate L2306
  assert.equal(b.normalizeSimulateDraft({ startChapter: -3 }).startChapter, 0)
  assert.equal(b.normalizeSimulateDraft({ startChapter: 'abc' }).startChapter, 0)
  assert.equal(b.normalizeSimulateDraft({ startChapter: '7' }).startChapter, 7)
  assert.equal(b.normalizeSimulateDraft({ startChapter: null }).startChapter, 0)
  // dailyChapters:max(1, Number(x)||1) —— 旧 saveSimulate L2307
  assert.equal(b.normalizeSimulateDraft({ dailyChapters: 0 }).dailyChapters, 1)
  assert.equal(b.normalizeSimulateDraft({ dailyChapters: -2 }).dailyChapters, 1)
  assert.equal(b.normalizeSimulateDraft({ dailyChapters: 'x' }).dailyChapters, 1)
  assert.equal(b.normalizeSimulateDraft({ dailyChapters: '9' }).dailyChapters, 9)
  // enabled 布尔化;startDate 仅收字符串(旧 openSimulate typeof 判定)
  assert.equal(b.normalizeSimulateDraft({ enabled: 'yes' }).enabled, true)
  assert.equal(b.normalizeSimulateDraft({ enabled: 0 }).enabled, false)
  assert.equal(b.normalizeSimulateDraft({ startDate: 123 }).startDate, '')
})

test('detailSimulateFieldPayload:JSON.stringify({field, value}) 口径', () => {
  assert.equal(
    b.detailSimulateFieldPayload('startDate', '2025-01-01'),
    '{"field":"startDate","value":"2025-01-01"}',
  )
  assert.equal(
    b.detailSimulateFieldPayload('startChapter', '3'),
    '{"field":"startChapter","value":"3"}',
  )
  assert.equal(
    b.detailSimulateFieldPayload('dailyChapters', ''),
    '{"field":"dailyChapters","value":""}',
  )
})

test('detailSimulateTogglePayload:勾选「on」取消「off」(字符串口径,避免布尔序列化歧义)', () => {
  assert.equal(b.detailSimulateTogglePayload(true), 'on')
  assert.equal(b.detailSimulateTogglePayload(false), 'off')
})

test('模拟字段 id 常量与 field 映射', () => {
  assert.equal(b.DETAIL_SIMULATE_DATE_FIELD, 'detail-simulate-date')
  assert.equal(b.DETAIL_SIMULATE_START_CHAPTER_FIELD, 'detail-simulate-start-chapter')
  assert.equal(b.DETAIL_SIMULATE_DAILY_FIELD, 'detail-simulate-daily')
  assert.equal(b.DETAIL_SIMULATE_FIELD_MAP[b.DETAIL_SIMULATE_DATE_FIELD], 'startDate')
  assert.equal(b.DETAIL_SIMULATE_FIELD_MAP[b.DETAIL_SIMULATE_START_CHAPTER_FIELD], 'startChapter')
  assert.equal(b.DETAIL_SIMULATE_FIELD_MAP[b.DETAIL_SIMULATE_DAILY_FIELD], 'dailyChapters')
  assert.equal(b.DETAIL_SIMULATE_FIELD_MAP['not-a-field'], undefined)
})

test('detailSwitchVisible/detailSimulateVisible:视图显式 open 且详情有书才出现', () => {
  assert.equal(b.detailSwitchVisible(null, true), false)
  assert.equal(b.detailSwitchVisible(undefined, true), false)
  assert.equal(b.detailSwitchVisible({}, true), false)
  assert.equal(b.detailSwitchVisible({ switch: { open: true } }, false), false)
  assert.equal(b.detailSwitchVisible({ switch: { open: false } }, true), false)
  assert.equal(b.detailSwitchVisible({ switch: { open: true } }, true), true)
  assert.equal(b.detailSimulateVisible(null, true), false)
  assert.equal(b.detailSimulateVisible({ simulate: { open: true } }, false), false)
  assert.equal(b.detailSimulateVisible({ simulate: { open: true } }, true), true)
})

test('normalizeDetailView:switch/simulate 缺省 null;有值补全缺省且零回归', () => {
  const empty = b.normalizeDetailView({})
  assert.equal(empty.switch, null)
  assert.equal(empty.simulate, null)
  assert.equal(b.normalizeDetailView(null).switch, null)
  assert.equal(b.normalizeDetailView(null).simulate, null)
  assert.equal(b.normalizeDetailView(undefined).switch, null)
  // switch:缺省字段补全(数组/布尔/串/preview null)
  assert.deepEqual(b.normalizeDetailView({ switch: { open: true } }).switch, {
    open: true,
    loading: false,
    busy: false,
    previewBusy: false,
    candidates: [],
    errors: [],
    preview: null,
    previewKey: '',
    error: '',
  })
  // switch:null 显式缺省也安全
  assert.equal(b.normalizeDetailView({ switch: null }).switch, null)
  // simulate:缺省字段补全
  assert.deepEqual(b.normalizeDetailView({ simulate: { open: true } }).simulate, {
    open: true,
    busy: false,
    draft: {},
  })
  assert.equal(b.normalizeDetailView({ simulate: null }).simulate, null)
  // 既有字段零回归(phase 缺省 'ready',book 缺省 null,toc 缺省 [],filesOpen false)
  assert.equal(empty.phase, 'ready')
  assert.equal(empty.book, null)
  assert.deepEqual(empty.toc, [])
  assert.equal(empty.filesOpen, false)
})