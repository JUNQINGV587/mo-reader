import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 书源列表绑定纯函数单测(#194/t209a,卡 §测试):
 * - 字段常量:SOURCE_FILTER_FIELD 等 6 个;
 * - normalizeSourcesView:全字段缺省安全、null/undefined 入参、非法类型归一;
 * - sourcesGroupFilterOptions/sourcesDomainFilterOptions:首项全部分组/全部域名 + 派生;
 * - SOURCES_SORT_OPTIONS(7 项)/SOURCES_LOGIN_OPTIONS(3 项)逐字对齐旧口径;
 * - 状态文案逐字对齐旧口径(sourcesPageTitle/sourcesSubtitle/sourcesListCount/
 *   sourcesEmptyText/sourcesBatchCountText/sourcesCheckReportText/sourcesCheckProblemLine/
 *   sourcesCheckMoreText/sourcesOnlineReportText/sourcesOnlineRowText/sourcesPageInfoText/
 *   sourcesOnlineCheckLabel/sourcesOnlineScopeText/sourcesAvatarGlyph/sourcesRowTypeName/
 *   sourcesLoginTagText/sourcesRowAriaLabel);
 * - 布局纯函数:sourcesRowLayout(行堆叠/子矩形/按钮区/endY;x 原点平移)、
 *   sourcesToolbarLayout、sourcesBatchLayout、sourcesPaginationLayout、
 *   sourcesFooterLayout、sourcesGroupSheetLayout(弹层面板/行/新建/notice);
 * - payload 构造:sourcesRowPayload(id 缺省省略)/sourcesGroupMovePayload(delta 钳 -1|1)/
 *   sourcesPagePayload(非法回退)/sourcesTabPayload;
 * - GpuAppShellStateView 扩展:mountGpuAppShell 句柄带 updateSources(经 dist ESM 壳导出)。
 *
 * 导入自 dist/test/gpu-sources-bindings.js(build:sources-bindings 产出,ESM)。
 */
const {
  SOURCE_FILTER_FIELD,
  SOURCE_GROUP_FILTER_FIELD,
  SOURCE_DOMAIN_FILTER_FIELD,
  SOURCE_SORT_FIELD,
  SOURCE_LOGIN_FILTER_FIELD,
  SOURCE_GROUP_NEW_FIELD,
  SOURCE_GROUP_DRAFT_PREFIX,
  SOURCES_SORT_OPTIONS,
  SOURCES_LOGIN_OPTIONS,
  SOURCES_ROW_HEIGHT,
  SOURCES_ROW_GAP,
  normalizeSourcesView,
  sourcesGroupFilterOptions,
  sourcesDomainFilterOptions,
  sourcesPageTitle,
  sourcesSubtitle,
  sourcesListCount,
  sourcesEmptyText,
  sourcesBatchCountText,
  sourcesCheckReportText,
  sourcesCheckProblemLine,
  sourcesCheckMoreText,
  sourcesCheckProblemSlice,
  sourcesOnlineReportText,
  sourcesOnlineRowText,
  sourcesOnlineResultLines,
  sourcesRowDisplayName,
  SOURCES_GROUP_HINT_TEXT,
  sourcesPageInfoText,
  sourcesOnlineCheckLabel,
  sourcesOnlineScopeText,
  sourcesAvatarGlyph,
  sourcesRowTypeName,
  sourcesLoginTagText,
  sourcesRowAriaLabel,
  sourcesRowLayout,
  sourcesToolbarLayout,
  sourcesBatchLayout,
  sourcesPaginationLayout,
  sourcesFooterLayout,
  sourcesGroupSheetLayout,
  sourcesTabPayload,
  sourcesFilterPayload,
  sourcesRowPayload,
  sourcesGroupDraftPayload,
  sourcesGroupSavePayload,
  sourcesGroupMovePayload,
  sourcesGroupRemovePayload,
  sourcesGroupNewPayload,
  sourcesPagePayload,
  // #t209b 新增(卡 spec194-t209b §交付1/§测试):
  SOURCE_IMPORT_TEXT_FIELD,
  SOURCE_IMPORT_JS_TEXT_FIELD,
  SOURCE_EDIT_NAME_FIELD,
  SOURCE_EDIT_URL_FIELD,
  SOURCE_EDIT_GROUP_FIELD,
  SOURCE_EDIT_TYPE_FIELD,
  SOURCE_EDIT_ENABLED_FIELD,
  SOURCE_EDIT_EXPLORE_FIELD,
  SOURCE_EDIT_JSON_FIELD,
  SOURCE_DEBUG_TYPE_FIELD,
  SOURCE_DEBUG_INPUT_FIELD,
  SOURCES_TYPE_OPTIONS,
  SOURCES_DEBUG_TYPE_OPTIONS,
  SOURCES_IMPORT_HINT_TEXT,
  SOURCES_QR_HINT_TEXT,
  SOURCES_EDIT_HINT_TEXT,
  SOURCES_DEBUG_HINT_TEXT,
  sourcesDebugCountText,
  sourcesDebugHeadText,
  sourcesDebugErrorLabel,
  sourcesDebugErrorText,
  sourcesDebugText,
  sourcesDebugRequestText,
  sourcesDebugLogsText,
  sourcesDebugFoldLabel,
  sourcesDebugFoldsDefault,
  sourcesValuePayload,
  sourcesImportSheetLayout,
  sourcesQrSheetLayout,
  sourcesEditorLayout,
  sourcesModalFieldGate,
  sourcesFieldEmitsValue,
  // #t209c 新增(卡 spec194-t209c §交付1/§测试):
  DICT_QUERY_FIELD,
  DICT_IMPORT_TEXT_FIELD,
  DICT_EDIT_NAME_FIELD,
  DICT_EDIT_GROUP_FIELD,
  DICT_EDIT_URL_FIELD,
  DICT_EDIT_RULE_FIELD,
  DICT_EDIT_HEADER_FIELD,
  DICT_EDIT_ENABLED_FIELD,
  sourcesDictSubtitle,
  DICT_HINT_TEXT,
  DICT_EMPTY_TITLE_TEXT,
  DICT_EMPTY_DESC_TEXT,
  DICT_TRIAL_EMPTY_TITLE_TEXT,
  DICT_TRIAL_EMPTY_DESC_TEXT,
  DICT_ADD_LABEL,
  DICT_EXPORT_LABEL,
  dictLookupLabel,
  dictTrialHintText,
  dictRuleName,
  dictRowAriaLabel,
  dictResultTabLabel,
  dictResultText,
  dictResultErrorText,
  dictEditorTitle,
  dictImportFilePayload,
  dictRulePayload,
  dictMovePayload,
  dictIdPayload,
  DICT_ROW_HEIGHT,
  DICT_ROW_GAP,
  DICT_NARROW_WIDTH,
  dictRowLayout,
  dictEmptyLayout,
  dictImportLayout,
  dictTrialLayout,
  dictEditorLayout,
  dictSectionSemanticIds,
  // #t209d 宿主接线新增(仅 additive,不动上方既有契约)。
  buildSourcesView,
  parseSourcesPayload,
  decodeSourcesValue,
  decodeSourcesNumberValue,
  decodeSourcesTab,
  decodeSourcesRowRef,
  decodeSourcesPage,
  decodeSourcesId,
  decodeSourcesDraft,
  decodeSourcesGroupMove,
  decodeSourcesFilePayload,
  decodeSourcesQrImage,
  SOURCES_ACTION_PAYLOAD_KIND,
} = await import('../dist/test/gpu-sources-bindings.js')

// ---------- 字段常量 ----------

test('字段常量逐字对齐卡口径', () => {
  assert.equal(SOURCE_FILTER_FIELD, 'source-filter')
  assert.equal(SOURCE_GROUP_FILTER_FIELD, 'source-group-filter')
  assert.equal(SOURCE_DOMAIN_FILTER_FIELD, 'source-domain-filter')
  assert.equal(SOURCE_SORT_FIELD, 'source-sort')
  assert.equal(SOURCE_LOGIN_FILTER_FIELD, 'source-login-filter')
  assert.equal(SOURCE_GROUP_NEW_FIELD, 'sources-group-new')
  assert.equal(SOURCE_GROUP_DRAFT_PREFIX, 'sources-group-draft-')
})

// ---------- normalizeSourcesView ----------

test('normalizeSourcesView:空入参全字段缺省安全', () => {
  const v = normalizeSourcesView(undefined)
  assert.equal(v.tab, 'sources')
  assert.equal(v.sourcesCount, 0)
  assert.equal(v.enabledCount, 0)
  assert.equal(v.filteredCount, 0)
  assert.equal(v.filter, '')
  assert.equal(v.groupFilter, '')
  assert.equal(v.domainFilter, '')
  assert.equal(v.sort, 'name')
  assert.equal(v.loginFilter, 'all')
  assert.equal(v.exploreOnly, false)
  assert.deepEqual(v.groups, [])
  assert.deepEqual(v.domains, [])
  assert.deepEqual(v.rows, [])
  assert.equal(v.page, 1)
  assert.equal(v.pageCount, 1)
  assert.equal(v.selectedCount, 0)
  assert.equal(v.allPageSelected, false)
  assert.equal(v.onlineCheckScope, '')
  assert.equal(v.onlineCheckBusy, false)
  assert.equal(v.onlineCheckTargetsCount, 0)
  assert.equal(v.message, '')
  assert.equal(v.checkReport, null)
  assert.equal(v.onlineCheckReport, null)
  assert.equal(v.groupManager, null)
  assert.equal(v.moreOpen, false)
  assert.equal(v.busy, false)
  assert.equal(normalizeSourcesView(null).tab, 'sources')
})

test('normalizeSourcesView:非法类型归一', () => {
  const v = normalizeSourcesView({
    tab: 'bogus',
    sourcesCount: -3,
    enabledCount: 'x',
    filter: 42,
    sort: 'nope',
    loginFilter: 'maybe',
    rows: [{ name: 'A', enabled: 1, selected: true }, null, 'x'],
    page: 0,
    pageCount: -2,
    selectedCount: 2.7,
    groups: [1, '', null, '科幻'],
    checkReport: { total: 'x', ok: null, problems: [null, { name: 5, message: '缺书名' }] },
    onlineCheckReport: { scope: 'weird', total: 2, ok: 1, results: [null, { ok: true, status: 'x' }] },
    groupManager: { open: true, rows: [{ id: 'g1', name: 9, draft: null }], newName: 3, notice: null },
  })
  assert.equal(v.tab, 'sources')
  assert.equal(v.sourcesCount, 0)
  assert.equal(v.enabledCount, 0)
  assert.equal(v.filter, '42')
  assert.equal(v.sort, 'name')
  assert.equal(v.loginFilter, 'all')
  assert.equal(v.rows.length, 1)
  assert.equal(v.rows[0].name, 'A')
  assert.equal(v.rows[0].enabled, true)
  assert.equal(v.rows[0].selected, true)
  assert.equal(v.page, 1)
  assert.equal(v.pageCount, 1)
  assert.equal(v.selectedCount, 2)
  assert.deepEqual(v.groups, ['科幻'])
  assert.equal(v.checkReport.total, 0)
  assert.equal(v.checkReport.problems.length, 1)
  assert.equal(v.checkReport.problems[0].name, '5')
  assert.equal(v.checkReport.problems[0].message, '缺书名')
  assert.equal(v.onlineCheckReport.scope, 'page')
  assert.equal(v.onlineCheckReport.results.length, 1)
  assert.equal(v.onlineCheckReport.results[0].ok, true)
  assert.equal(v.onlineCheckReport.results[0].status, null)
  assert.equal(v.groupManager.open, true)
  assert.equal(v.groupManager.rows[0].name, '9')
  assert.equal(v.groupManager.rows[0].draft, '')
  assert.equal(v.groupManager.newName, '3')
})

test('normalizeSourcesView:合法值透传', () => {
  const v = normalizeSourcesView({
    tab: 'dict',
    sourcesCount: 12,
    enabledCount: 9,
    filteredCount: 5,
    sort: 'url',
    loginFilter: 'required',
    exploreOnly: true,
    moreOpen: true,
    busy: true,
    allPageSelected: true,
    page: 3,
    pageCount: 5,
    selectedCount: 4,
    onlineCheckBusy: true,
    onlineCheckTargetsCount: 2,
    onlineCheckScope: '已选 2 个',
    message: '已启用 4 个',
    filter: '三体',
    groupFilter: '科幻',
    domainFilter: 'example.com',
    groups: ['科幻', '文学'],
    domains: ['src-a.example'],
    rows: [{ id: 's1', name: '三体', url: 'https://src-a.example/book', group: '科幻', typeName: '小说', hasExplore: true, needsLogin: true, cookie: false, enabled: false, selected: true }],
    checkReport: { total: 12, ok: 10, problems: [{ name: '三体', message: '缺作者' }] },
    onlineCheckReport: { scope: 'selected', total: 1, ok: 1, results: [{ name: '三体', url: 'u', ok: true, status: 200, elapsedMs: 120 }] },
    groupManager: { open: true, rows: [{ id: 'g1', name: '科幻', draft: '科幻2', canUp: true, canDown: false }], newName: '新', notice: '已保存' },
  })
  assert.equal(v.tab, 'dict')
  assert.equal(v.sourcesCount, 12)
  assert.equal(v.sort, 'url')
  assert.equal(v.loginFilter, 'required')
  assert.equal(v.exploreOnly, true)
  assert.equal(v.moreOpen, true)
  assert.equal(v.busy, true)
  assert.equal(v.allPageSelected, true)
  assert.equal(v.page, 3)
  assert.equal(v.pageCount, 5)
  assert.equal(v.selectedCount, 4)
  assert.equal(v.onlineCheckBusy, true)
  assert.equal(v.onlineCheckTargetsCount, 2)
  assert.equal(v.rows[0].hasExplore, true)
  assert.equal(v.rows[0].enabled, false)
  assert.equal(v.checkReport.problems[0].message, '缺作者')
  assert.equal(v.onlineCheckReport.results[0].status, 200)
  assert.equal(v.groupManager.rows[0].canDown, false)
  assert.equal(v.groupManager.notice, '已保存')
})

// ---------- 选项派生 ----------

test('sourcesGroupFilterOptions:首项全部分组 + 派生', () => {
  const opts = sourcesGroupFilterOptions(['科幻', '文学', '科幻'])
  assert.deepEqual(opts[0], { value: '', label: '全部分组' })
  assert.deepEqual(opts[1], { value: '科幻', label: '科幻' })
  assert.deepEqual(opts[2], { value: '文学', label: '文学' })
  assert.equal(opts.length, 3)
  assert.deepEqual(sourcesGroupFilterOptions([]).length, 1)
  assert.deepEqual(sourcesGroupFilterOptions(undefined).length, 1)
})

test('sourcesDomainFilterOptions:首项全部域名 + 派生', () => {
  const opts = sourcesDomainFilterOptions(['a.com', 'b.com'])
  assert.deepEqual(opts[0], { value: '', label: '全部域名' })
  assert.deepEqual(opts[1], { value: 'a.com', label: 'a.com' })
  assert.equal(opts.length, 3)
})

test('SOURCES_SORT_OPTIONS/SOURCES_LOGIN_OPTIONS 逐字对齐旧口径', () => {
  assert.deepEqual(SOURCES_SORT_OPTIONS.map((o) => o.value), ['name', 'url', 'updated', 'enabled', 'group', 'type', 'explore'])
  assert.deepEqual(SOURCES_SORT_OPTIONS.map((o) => o.label), ['按名称', '按地址', '按更新时间', '按启用状态', '按分组', '按类型', '按发现'])
  assert.deepEqual(SOURCES_LOGIN_OPTIONS.map((o) => o.value), ['all', 'required', 'none'])
  assert.deepEqual(SOURCES_LOGIN_OPTIONS.map((o) => o.label), ['全部登录要求', '需登录', '免登录'])
})

// ---------- 状态文案(逐字对齐旧口径) ----------

test('页头/列表/批量/空态文案', () => {
  assert.equal(sourcesPageTitle('sources'), '我的书源')
  assert.equal(sourcesPageTitle('dict'), '字典规则')
  assert.equal(sourcesSubtitle(12, 9), '12 个书源 · 启用 9')
  assert.equal(sourcesListCount(5, 9), '5 个 · 启用 9')
  assert.equal(sourcesEmptyText(), '没有匹配的书源。')
  assert.equal(sourcesBatchCountText(3), '已选 3 个')
})

test('检查报告文案', () => {
  assert.equal(sourcesCheckReportText({ total: 12, ok: 10, problems: [{ name: 'a', message: 'b' }] }), '检查 12 个：通过 10，问题 1')
  assert.equal(sourcesCheckProblemLine({ name: '三体', message: '缺作者' }), '三体：缺作者')
  assert.equal(sourcesCheckMoreText(5), '…另有 5 个')
})

// #t209a-fix:blocking 1——检查报告问题行截 8(旧 App.vue slice(0, 8)),余量「…另有 N 个」。
test('sourcesCheckProblemSlice:10 问题截 8 + 另有 2', () => {
  const problems = Array.from({ length: 10 }, (_, i) => ({ name: `源${i}`, message: `问题${i}` }))
  const s = sourcesCheckProblemSlice(problems)
  assert.equal(s.lines.length, 8, '只截前 8 条')
  assert.equal(s.moreCount, 2, '10-8=2')
  assert.equal(s.lines[0].name, '源0')
  assert.equal(s.lines[7].name, '源7')
  // 边界:恰 8 条无余量;不足 8 条全列;空/缺省安全。
  assert.equal(sourcesCheckProblemSlice(problems.slice(0, 8)).moreCount, 0)
  assert.equal(sourcesCheckProblemSlice(problems.slice(0, 8)).lines.length, 8)
  const s3 = sourcesCheckProblemSlice(problems.slice(0, 3))
  assert.equal(s3.lines.length, 3)
  assert.equal(s3.moreCount, 0)
  assert.equal(sourcesCheckProblemSlice([]).lines.length, 0)
  assert.equal(sourcesCheckProblemSlice([]).moreCount, 0)
  assert.equal(sourcesCheckProblemSlice(undefined).lines.length, 0)
  assert.equal(sourcesCheckProblemSlice(null).moreCount, 0)
})

// #t209a-fix:blocking 2——在线报告结果行全列(旧 v-for 全列,无截断;整页最多 50 条)。
test('sourcesOnlineResultLines:10 结果全列不截断', () => {
  const results = Array.from({ length: 10 }, (_, i) => ({ name: `源${i}`, url: `https://e${i}.test`, ok: i % 2 === 0 }))
  const lines = sourcesOnlineResultLines(results)
  assert.equal(lines.length, 10, '10 条全列')
  assert.equal(lines[0], sourcesOnlineRowText(results[0]))
  assert.equal(lines[9], sourcesOnlineRowText(results[9]))
  assert.equal(sourcesOnlineResultLines([]).length, 0)
  assert.equal(sourcesOnlineResultLines(undefined).length, 0)
  assert.equal(sourcesOnlineResultLines(null).length, 0)
})

// #t209a-fix:对齐 5——行名回退 url(旧 bookSourceName || bookSourceUrl,不回退 id)。
test('sourcesRowDisplayName:name 空回退 url,不回退 id', () => {
  assert.equal(sourcesRowDisplayName({ id: 'x1', name: '三体', url: 'https://a.test' }), '三体')
  assert.equal(sourcesRowDisplayName({ id: 'x1', name: '', url: 'https://a.test' }), 'https://a.test')
  assert.equal(sourcesRowDisplayName({ id: 'x1', url: 'https://a.test' }), 'https://a.test')
  assert.equal(sourcesRowDisplayName({ id: 'x1' }), '', '名址皆空 → 空串(壳内再回退「第 n 项」)')
  assert.equal(sourcesRowDisplayName({ id: 'x1', name: '', url: '' }), '')
})

// #t209a-fix:对齐 4——dictCount 缺省 0 / 取 normalize 后值(tab 名「字典 {n}」用)。
test('normalizeSourcesView:dictCount 缺省 0、透传取值', () => {
  assert.equal(normalizeSourcesView({}).dictCount, 0, '缺省 0')
  assert.equal(normalizeSourcesView({ dictCount: 3 }).dictCount, 3)
  assert.equal(normalizeSourcesView({ dictCount: 'x' }).dictCount, 0, '非法类型归一 0')
  assert.equal(normalizeSourcesView({ dictCount: -2 }).dictCount, 0, '负数归一 0')
})

// #t209a-fix:对齐 3——分组弹层说明句常量(旧 L10431 逐字)。
test('SOURCES_GROUP_HINT_TEXT 逐字对齐旧 DOM', () => {
  assert.equal(SOURCES_GROUP_HINT_TEXT, '删除分组只把书源移回未分组，不删书源。')
})

test('在线报告文案', () => {
  assert.equal(sourcesOnlineReportText({ scope: 'selected', total: 3, ok: 2, results: [] }), '在线检查（已选）3 个：可达 2')
  assert.equal(sourcesOnlineReportText({ scope: 'page', total: 3, ok: 3, results: [] }), '在线检查（本页）3 个：可达 3')
  assert.equal(
    sourcesOnlineRowText({ name: '三体', ok: true, status: 200, elapsedMs: 120 }),
    '三体 · 可达 · HTTP 200 · 120ms',
  )
  assert.equal(
    sourcesOnlineRowText({ name: 'x', ok: false, status: null, elapsedMs: 0, error: '超时' }),
    'x · 不可达 · 超时',
  )
  assert.equal(sourcesOnlineRowText({ name: 'y', ok: false, status: 500, error: 'boom' }), 'y · 不可达 · HTTP 500 · boom')
})

test('页脚/分页文案', () => {
  assert.equal(sourcesPageInfoText(2, 5), '第 2 / 5 页')
  assert.equal(sourcesOnlineCheckLabel(true), '检查中…')
  assert.equal(sourcesOnlineCheckLabel(false), '在线检查')
  assert.equal(sourcesOnlineScopeText('已选 2 个'), '已选 2 个，检查能否打开')
})

test('行内派生:头像/类型/登录标签/aria 名', () => {
  assert.equal(sourcesAvatarGlyph({ name: '三体', url: 'u' }), '三')
  assert.equal(sourcesAvatarGlyph({ url: 'https://a' }), 'h')
  assert.equal(sourcesAvatarGlyph({}), '?')
  assert.equal(sourcesRowTypeName({ typeName: '小说' }), '小说')
  assert.equal(sourcesRowTypeName({}), '文本')
  assert.equal(sourcesLoginTagText({ needsLogin: true }), '需登录')
  assert.equal(sourcesLoginTagText({ needsLogin: false }), 'Cookie')
  const aria = sourcesRowAriaLabel({ name: '三体', url: 'https://a', group: '科幻', typeName: '小说', hasExplore: true, needsLogin: false })
  assert.equal(aria, '三体、https://a、分组 科幻、小说、发现、Cookie')
})

// ---------- 布局纯函数 ----------

test('sourcesRowLayout:行堆叠/子矩形/按钮区/endY;x 原点平移', () => {
  const lay = sourcesRowLayout({ width: 700, startY: 300, count: 3, x: 100 })
  assert.equal(lay.rows.length, 3)
  assert.equal(lay.rows[0].rect.x, 100)
  assert.equal(lay.rows[0].rect.y, 300)
  assert.equal(lay.rows[0].rect.width, 700)
  assert.equal(lay.rows[0].rect.height, SOURCES_ROW_HEIGHT)
  assert.equal(lay.rows[1].rect.y, 300 + SOURCES_ROW_HEIGHT + SOURCES_ROW_GAP)
  assert.equal(lay.rows[2].rect.y, 300 + 2 * (SOURCES_ROW_HEIGHT + SOURCES_ROW_GAP))
  // 子矩形都在行内
  for (const r of lay.rows) {
    assert.ok(r.avatar.x >= r.rect.x && r.avatar.x + r.avatar.width <= r.rect.x + r.rect.width)
    assert.ok(r.select.y >= r.rect.y && r.select.y + r.select.height <= r.rect.y + r.rect.height)
    assert.ok(r.toggle.y >= r.rect.y && r.toggle.y + r.toggle.height <= r.rect.y + r.rect.height)
    for (const b of [r.buttons.export, r.buttons.share, r.buttons.edit, r.buttons.delete]) {
      assert.ok(b.x + b.width <= r.rect.x + r.rect.width + 0.001)
      assert.ok(b.y >= r.rect.y && b.y + b.height <= r.rect.y + r.rect.height)
    }
    assert.ok(r.nameX > r.toggle.x + r.toggle.width)
  }
  // 按钮从左到右:导出/分享/编辑/删除
  const b0 = lay.rows[0].buttons
  assert.ok(b0.export.x < b0.share.x && b0.share.x < b0.edit.x && b0.edit.x < b0.delete.x)
  assert.equal(lay.endY, 300 + 3 * (SOURCES_ROW_HEIGHT + SOURCES_ROW_GAP))
  assert.equal(sourcesRowLayout({ width: 700, startY: 0, count: 0, x: 0 }).rows.length, 0)
})

test('sourcesToolbarLayout:筛选输入/三 select/更多行', () => {
  const t = sourcesToolbarLayout({ width: 700, x: 100, startY: 200, moreOpen: false })
  assert.equal(t.filter.x, 100)
  assert.equal(t.filter.y, 200)
  assert.ok(t.more.x > t.filter.x + t.filter.width)
  assert.ok(t.selects.group.x === 100)
  assert.ok(t.selects.group.y > t.filter.y + t.filter.height)
  assert.ok(t.selects.domain.x > t.selects.group.x + t.selects.group.width)
  assert.ok(t.selects.sort.x > t.selects.domain.x + t.selects.domain.width)
  assert.ok(t.selects.sort.x + t.selects.sort.width <= 800)
  assert.equal(t.moreRow, null)
  const t2 = sourcesToolbarLayout({ width: 700, x: 100, startY: 200, moreOpen: true })
  assert.ok(t2.moreRow)
  assert.ok(t2.moreRow.login.y > t2.selects.sort.y + t2.selects.sort.height)
  assert.ok(t2.moreRow.explore.x > t2.moreRow.login.x + t2.moreRow.login.width)
  assert.ok(t2.moreRow.check.x + t2.moreRow.check.width <= 800)
})

test('sourcesBatchLayout:计数/五钮/消息', () => {
  const b = sourcesBatchLayout({ width: 700, x: 100, y: 400 })
  assert.equal(b.count.x, 100)
  assert.equal(b.count.y, 400)
  const order = [b.buttons.enable, b.buttons.disable, b.buttons.export, b.buttons.exploreOn, b.buttons.exploreOff]
  for (let i = 1; i < order.length; i++) assert.ok(order[i].x > order[i - 1].x)
  for (const r of order) assert.ok(r.x + r.width <= 800)
  assert.ok(b.message.y >= order[0].y + order[0].height)
})

test('sourcesPaginationLayout/sourcesFooterLayout', () => {
  const p = sourcesPaginationLayout({ width: 700, x: 100, y: 500 })
  assert.equal(p.prev.x, 100)
  assert.ok(p.info.x > p.prev.x + p.prev.width)
  assert.ok(p.next.x > p.info.x)
  assert.ok(p.next.x + p.next.width <= 800)
  const f = sourcesFooterLayout({ width: 700, x: 100, y: 600 })
  assert.equal(f.selectPage.x, 100)
  assert.ok(f.scope.x > f.selectPage.x + f.selectPage.width)
  assert.ok(f.onlineCheck.x + f.onlineCheck.width <= 800)
  // 全选钮与在线检查钮同一横带(垂直重叠)。
  assert.ok(f.onlineCheck.y <= f.selectPage.y + f.selectPage.height && f.selectPage.y <= f.onlineCheck.y + f.onlineCheck.height)
  // #t209a 修正:scope 文案必须在「本页全选」标签之后(旧 DOM label 流式排布),
  // 否则 scope 状态节点命中区盖住全选钮标签区(hitTest 后声明的 scope 先命中,吞点击)。
  const f2 = sourcesFooterLayout({ width: 700, x: 100, y: 600, selectLabelW: 60 })
  assert.ok(f2.scope.x >= 100 + 22 + 8 + 60 + 12, `scope.x 应在全选标签(22+8+60)加间距之后(实际 ${f2.scope.x})`)
  assert.ok(f2.scope.width >= 120)
  assert.ok(f2.scope.x + f2.scope.width <= f2.onlineCheck.x, 'scope 不得压到在线检查钮')
})

test('sourcesGroupSheetLayout:弹层面板/行/新建/notice/遮罩', () => {
  const main = { x: 60, y: 56, width: 760, height: 600 }
  const s = sourcesGroupSheetLayout({
    main,
    rows: [
      { id: 'g1', name: '科幻', canUp: false, canDown: true },
      { id: 'g2', name: '文学', canUp: true, canDown: false },
    ],
    hasNotice: true,
  })
  assert.equal(s.mask.x, main.x)
  assert.equal(s.mask.y, main.y)
  assert.equal(s.mask.width, main.width)
  assert.equal(s.mask.height, main.height)
  // 面板水平居中、垂直大致居中
  assert.ok(s.panel.x > main.x && s.panel.x + s.panel.width < main.x + main.width)
  assert.ok(s.panel.y > main.y && s.panel.y + s.panel.height < main.y + main.height)
  assert.equal(s.rows.length, 2)
  assert.equal(s.rows[0].id, 'g1')
  assert.ok(s.rows[0].input.x > s.rows[0].rect.x)
  assert.ok(s.rows[0].save.x > s.rows[0].input.x + s.rows[0].input.width)
  assert.ok(s.rows[0].up.x < s.rows[0].down.x)
  assert.ok(s.rows[0].remove.x > s.rows[0].down.x + s.rows[0].down.width)
  for (const r of s.rows) {
    for (const b of [r.input, r.save, r.up, r.down, r.remove]) {
      assert.ok(b.x >= s.panel.x && b.x + b.width <= s.panel.x + s.panel.width)
      assert.ok(b.y >= s.panel.y && b.y + b.height <= s.panel.y + s.panel.height)
    }
  }
  assert.ok(s.newRow.input.y > s.rows[1].rect.y + s.rows[1].rect.height)
  assert.ok(s.newRow.create.x > s.newRow.input.x + s.newRow.input.width)
  assert.ok(s.notice)
  assert.ok(s.notice.y > s.newRow.input.y + s.newRow.input.height)
  // #t209a-fix:说明句 hint 恒在,位于 notice 之后(旧 DOM hint <p> 常在)。
  assert.ok(s.hint, 'hint rect 必在')
  assert.ok(s.hint.y > s.notice.y + s.notice.height, 'hint 在 notice 之下')
  assert.ok(s.hint.y + s.hint.height <= s.panel.y + s.panel.height, 'hint 在面板内')
  assert.ok(s.hint.x >= s.panel.x && s.hint.x + s.hint.width <= s.panel.x + s.panel.width)
  // 空 rows + 无 notice
  const s2 = sourcesGroupSheetLayout({ main, rows: [], hasNotice: false })
  assert.equal(s2.rows.length, 0)
  assert.equal(s2.notice, null)
  assert.ok(s2.hint, '无 notice 时 hint 仍在')
  assert.ok(s2.hint.y > s2.newRow.rect.y + s2.newRow.rect.height, '无 notice 时 hint 在新建行之下')
  assert.ok(s2.panel.height < s.panel.height)
  // 窄面板钳制:面板宽不超 main
  const s3 = sourcesGroupSheetLayout({ main: { x: 0, y: 0, width: 300, height: 400 }, rows: [{ id: 'g', canUp: false, canDown: false }], hasNotice: false })
  assert.ok(s3.panel.width <= 300)
  assert.ok(s3.panel.x >= 0)
})

// ---------- payload 构造 ----------

test('payload 构造:JSON 格式与非法回退', () => {
  assert.equal(sourcesTabPayload('dict'), '{"tab":"dict"}')
  assert.equal(sourcesTabPayload('x'), '{"tab":"sources"}')
  assert.equal(sourcesFilterPayload('三体'), '{"value":"三体"}')
  assert.equal(sourcesRowPayload(2, 's1'), '{"index":2,"id":"s1"}')
  assert.equal(sourcesRowPayload(2), '{"index":2}')
  assert.equal(sourcesRowPayload('x'), '{"index":0}')
  assert.equal(sourcesGroupDraftPayload('g1', '新名'), '{"id":"g1","value":"新名"}')
  assert.equal(sourcesGroupSavePayload('g1'), '{"id":"g1"}')
  assert.equal(sourcesGroupMovePayload(1, -1), '{"index":1,"delta":-1}')
  assert.equal(sourcesGroupMovePayload(1, 5), '{"index":1,"delta":1}')
  assert.equal(sourcesGroupMovePayload(1, -5), '{"index":1,"delta":-1}')
  assert.equal(sourcesGroupMovePayload(1, 0), '{"index":1,"delta":-1}')
  assert.equal(sourcesGroupMovePayload(1, NaN), '{"index":1,"delta":-1}')
  assert.equal(sourcesGroupMovePayload('x', 1), '{"index":0,"delta":1}')
  assert.equal(sourcesGroupRemovePayload('g1'), '{"id":"g1"}')
  assert.equal(sourcesGroupNewPayload('新分组'), '{"value":"新分组"}')
  assert.equal(sourcesPagePayload(3), '{"page":3}')
  assert.equal(sourcesPagePayload(0), '{"page":1}')
  assert.equal(sourcesPagePayload('x'), '{"page":1}')
})

// ---------- #t209b 导入弹层/扫码/编辑器与调试报告(卡 spec194-t209b) ----------

test('#t209b 字段常量与类型选项逐字对齐卡口径', () => {
  assert.equal(SOURCE_IMPORT_TEXT_FIELD, 'sources-import-text')
  assert.equal(SOURCE_IMPORT_JS_TEXT_FIELD, 'sources-import-js-text')
  assert.equal(SOURCE_EDIT_NAME_FIELD, 'sources-edit-name')
  assert.equal(SOURCE_EDIT_URL_FIELD, 'sources-edit-url')
  assert.equal(SOURCE_EDIT_GROUP_FIELD, 'sources-edit-group')
  assert.equal(SOURCE_EDIT_TYPE_FIELD, 'sources-edit-type')
  assert.equal(SOURCE_EDIT_ENABLED_FIELD, 'sources-edit-enabled')
  assert.equal(SOURCE_EDIT_EXPLORE_FIELD, 'sources-edit-explore')
  assert.equal(SOURCE_EDIT_JSON_FIELD, 'sources-edit-json')
  assert.equal(SOURCE_DEBUG_TYPE_FIELD, 'sources-debug-type')
  assert.equal(SOURCE_DEBUG_INPUT_FIELD, 'sources-debug-input')
  assert.deepEqual(SOURCES_TYPE_OPTIONS, [
    { value: 0, label: '文本' },
    { value: 1, label: '音频' },
    { value: 2, label: '图片' },
    { value: 3, label: '文件' },
    { value: 4, label: '视频' },
  ])
  assert.deepEqual(SOURCES_DEBUG_TYPE_OPTIONS, [
    { value: 'search', label: '搜索' },
    { value: 'explore', label: '发现' },
    { value: 'bookInfo', label: '详情' },
    { value: 'toc', label: '目录' },
    { value: 'content', label: '正文' },
  ])
  // 说明句逐字对齐旧 DOM(卡 L10-12)。
  assert.equal(SOURCES_IMPORT_HINT_TEXT, '粘贴书源 JSON 或地址，也可选 .json 文件。')
  assert.equal(SOURCES_QR_HINT_TEXT, '二维码里可以是书源 JSON，也可以是书源地址。')
  assert.equal(SOURCES_EDIT_HINT_TEXT, '全字段可改 JSON；名称/地址/分组/类型以表单为准。')
  assert.equal(SOURCES_DEBUG_HINT_TEXT, '调试使用已保存的书源，改完先保存；发现不填地址时取第一个分类。')
})

test('#t209b normalizeSourcesView:importSheet/editor 缺省安全与非法归一', () => {
  // 缺省:无 importSheet/editor 字段 → 关闭态、editor null。
  const d = normalizeSourcesView({})
  assert.deepEqual(d.importSheet, { open: false, text: '', jsOpen: false, jsText: '' })
  assert.equal(d.editor, null)
  const n = normalizeSourcesView(null)
  assert.deepEqual(n.importSheet, { open: false, text: '', jsOpen: false, jsText: '' })
  assert.equal(n.editor, null)
  // 合法透传。
  const v = normalizeSourcesView({
    importSheet: {
      open: true, text: '[{"a":1}]', message: '导入 1 条', jsOpen: true,
      jsText: 'var bookSource = {}', jsMessage: 'ok', qrOpen: true, qrStatus: '识别成功',
    },
    editor: {
      open: true, title: '编辑书源:站内源 A', name: '站内源 A', url: 'https://a', group: '科幻',
      type: 2, enabled: false, enabledExplore: true, json: '{"x":1}',
      debug: { type: 'toc', input: 'https://a/toc', busy: true, result: { kind: 'toc', count: 3 } },
    },
  })
  assert.equal(v.importSheet.open, true)
  assert.equal(v.importSheet.text, '[{"a":1}]')
  assert.equal(v.importSheet.message, '导入 1 条')
  assert.equal(v.importSheet.jsOpen, true)
  assert.equal(v.importSheet.jsText, 'var bookSource = {}')
  assert.equal(v.importSheet.jsMessage, 'ok')
  assert.equal(v.importSheet.qrOpen, true)
  assert.equal(v.importSheet.qrStatus, '识别成功')
  assert.equal(v.editor.open, true)
  assert.equal(v.editor.name, '站内源 A')
  assert.equal(v.editor.type, 2)
  assert.equal(v.editor.enabled, false)
  assert.equal(v.editor.debug.type, 'toc')
  assert.equal(v.editor.debug.busy, true)
  assert.equal(v.editor.debug.result.count, 3)
  // 非法归一:type 越界/非数 → 0;debug.type 非法 → 'search';busy 非布尔 → false;
  // result 非法(非对象)→ null;editor 非对象 → null。
  const b = normalizeSourcesView({
    importSheet: 'x',
    editor: { type: 7, debug: { type: 'zzz', busy: 'yes', result: 5 } },
  })
  assert.deepEqual(b.importSheet, { open: false, text: '', jsOpen: false, jsText: '' })
  assert.equal(b.editor.type, 0)
  assert.equal(b.editor.debug.type, 'search')
  assert.equal(b.editor.debug.busy, false)
  assert.equal(b.editor.debug.result, null)
  assert.equal(normalizeSourcesView({ editor: 5 }).editor, null)
})

test('#t209b sourcesDebugCountText 逐字对齐旧 debugCountText', () => {
  assert.equal(sourcesDebugCountText({ kind: 'search', count: 5 }), '命中 5')
  assert.equal(sourcesDebugCountText({ kind: 'explore' }), '命中 0')
  assert.equal(sourcesDebugCountText({ kind: 'toc', count: 3 }), '章节 3')
  assert.equal(sourcesDebugCountText({ kind: 'content', count: 7 }), '条目 7')
  assert.equal(sourcesDebugCountText({ type: 'toc', count: 2 }), '章节 2')
  assert.equal(sourcesDebugCountText({}), '条目 0')
  assert.equal(sourcesDebugCountText(null), '条目 0')
})

test('#t209b sourcesDebugHeadText 组合口径(头/成败/count/耗时/HTTP/截断)', () => {
  assert.equal(
    sourcesDebugHeadText({ label: '目录', kind: 'toc', count: 5, elapsedMs: 123, status: 200 }),
    '目录 成功 章节 5 耗时 123 毫秒 HTTP 200',
  )
  // 无 label → kind;无 status → 无 HTTP 段;无 elapsedMs → 0。
  assert.equal(sourcesDebugHeadText({ kind: 'content', count: 0 }), 'content 成功 条目 0 耗时 0 毫秒')
  // rawTruncated → 尾部「原始返回已截断」。
  assert.equal(
    sourcesDebugHeadText({ label: '搜索', status: 200, rawTruncated: true }),
    '搜索 成功 条目 0 耗时 0 毫秒 HTTP 200 原始返回已截断',
  )
  // error → 失败;全空 → 调试。
  assert.equal(sourcesDebugHeadText({ error: { message: 'x' } }), '调试 失败 条目 0 耗时 0 毫秒')
  assert.equal(sourcesDebugHeadText(null), '调试 成功 条目 0 耗时 0 毫秒')
})

test('#t209b sourcesDebugErrorLabel/ErrorText 逐字对齐旧口径', () => {
  assert.equal(sourcesDebugErrorLabel({ label: '正文', kind: 'content' }), '失败环节：正文')
  assert.equal(sourcesDebugErrorLabel({ kind: 'toc' }), '失败环节：toc')
  assert.equal(sourcesDebugErrorLabel({}), '失败环节：未知')
  assert.equal(sourcesDebugErrorText(null), '')
  assert.equal(sourcesDebugErrorText('字符串错误'), '字符串错误')
  assert.equal(sourcesDebugErrorText({ message: 'm' }), 'm')
  assert.equal(sourcesDebugErrorText({}), '')
})

test('#t209b sourcesDebugText 对齐旧 debugText(字符串原样/JSON 两格/超限截断)', () => {
  assert.equal(sourcesDebugText('纯文本'), '纯文本')
  assert.equal(sourcesDebugText({ a: 1 }), '{\n  "a": 1\n}')
  assert.equal(sourcesDebugText(undefined), '')
  const long = 'x'.repeat(20001)
  const t = sourcesDebugText(long)
  assert.equal(t.length, 20000 + '\n…（已截断）'.length)
  assert.ok(t.endsWith('\n…（已截断）'))
  assert.equal(sourcesDebugText('x'.repeat(20001), 10), 'xxxxxxxxxx\n…（已截断）')
})

test('#t209b sourcesDebugRequestText/LogsText/FoldLabel/FoldsDefault', () => {
  assert.equal(sourcesDebugRequestText({ method: 'GET', url: 'https://a/b' }), '请求 GET https://a/b')
  assert.equal(sourcesDebugRequestText(null), '')
  assert.equal(sourcesDebugLogsText(['l1', 'l2']), 'l1\nl2')
  assert.equal(sourcesDebugLogsText([]), '')
  assert.equal(sourcesDebugFoldLabel('requestBody'), '请求体')
  assert.equal(sourcesDebugFoldLabel('stack'), '错误栈')
  assert.equal(sourcesDebugFoldLabel('logs', { logs: ['a', 'b', 'c'] }), '规则日志 3')
  assert.equal(sourcesDebugFoldLabel('result'), '解析结果')
  assert.equal(sourcesDebugFoldLabel('raw', { rawLength: 123 }), '原始返回 123 字')
  assert.equal(sourcesDebugFoldLabel('raw', {}), '原始返回 0 字')
  // 折叠默认口径:仅解析结果展开,其余收起(对齐旧 details open)。
  assert.deepEqual(sourcesDebugFoldsDefault(), { requestBody: false, stack: false, logs: false, result: true, raw: false })
})

test('#t209b sourcesValuePayload:数字透传/其余转字符串', () => {
  assert.equal(sourcesValuePayload('abc'), '{"value":"abc"}')
  assert.equal(sourcesValuePayload(''), '{"value":""}')
  assert.equal(sourcesValuePayload(2), '{"value":2}')
  assert.equal(sourcesValuePayload(0), '{"value":0}')
  assert.equal(sourcesValuePayload(undefined), '{"value":""}')
  assert.equal(sourcesValuePayload(null), '{"value":""}')
  assert.equal(sourcesValuePayload('x', 3), '{"value":"x"}')
})

test('#t209b sourcesImportSheetLayout:遮罩/面板/元素顺序/jsOpen 分支', () => {
  const main = { x: 0, y: 60, width: 1280, height: 700 }
  const s = sourcesImportSheetLayout({ main, sheet: { jsOpen: false } })
  assert.deepEqual(s.mask, main)
  // 面板在 main 内、居中、不超宽。
  assert.ok(s.panel.x >= main.x && s.panel.x + s.panel.width <= main.x + main.width)
  assert.ok(s.panel.y >= main.y && s.panel.y + s.panel.height <= main.y + main.height)
  assert.ok(s.panel.width <= main.width - 32)
  // 元素顺序:头 → 说明 → textarea → 动作行 → JS 折叠;均在面板内。
  assert.ok(s.close.y < s.hint.y)
  assert.ok(s.hint.y < s.textarea.y)
  assert.ok(s.textarea.y < s.row.file.y)
  assert.ok(s.row.file.y < s.js.toggle.y)
  const inPanel = (r) => r.x >= s.panel.x && r.x + r.width <= s.panel.x + s.panel.width && r.y >= s.panel.y && r.y + r.height <= s.panel.y + s.panel.height
  for (const r of [s.header, s.close, s.hint, s.textarea, s.row.file, s.row.submit, s.row.qr, s.js.toggle]) {
    assert.ok(inPanel(r), '元素在面板内')
  }
  // 动作行三钮从左到右:选择文件/导入/扫码导入。
  assert.ok(s.row.file.x < s.row.submit.x)
  assert.ok(s.row.submit.x < s.row.qr.x)
  // jsOpen=false → js textarea/submit 为 null;message 缺省 null。
  assert.equal(s.js.textarea, null)
  assert.equal(s.js.submit, null)
  assert.equal(s.message, null)
  // jsOpen=true + 双消息 → js 分支全在,toggle 之下依次 textarea/submit/message。
  const s2 = sourcesImportSheetLayout({ main, sheet: { jsOpen: true, message: '导入 1 条', jsMessage: 'ok' } })
  assert.ok(s2.js.textarea && s2.js.submit && s2.js.message && s2.message)
  assert.ok(s2.js.toggle.y < s2.js.textarea.y)
  assert.ok(s2.js.textarea.y < s2.js.submit.y)
  assert.ok(s2.js.submit.y < s2.js.message.y)
  assert.ok(s2.message.y < s2.js.toggle.y, 'importMessage 在 JS 折叠之上')
  assert.ok(s2.panel.height > s.panel.height, '展开+消息的面板更高')
  // 窄 main:面板宽钳制。
  const s3 = sourcesImportSheetLayout({ main: { x: 0, y: 0, width: 300, height: 400 }, sheet: {} })
  assert.ok(s3.panel.width <= 300)
  assert.ok(s3.panel.x >= 0)
})

test('#t209b sourcesQrSheetLayout:预览/选图钮/状态/说明', () => {
  const main = { x: 0, y: 60, width: 1280, height: 700 }
  const s = sourcesQrSheetLayout({ main, hasStatus: false })
  assert.deepEqual(s.mask, main)
  assert.ok(s.panel.x >= main.x && s.panel.y >= main.y)
  assert.ok(s.panel.width <= main.width - 32)
  assert.ok(s.close.y < s.preview.y, '关闭在预览之上')
  assert.ok(s.preview.y < s.row.image.y, '预览在选图钮之上')
  assert.ok(s.row.image.y < s.hint.y, '选图钮在说明之上')
  assert.equal(s.status, null)
  const s2 = sourcesQrSheetLayout({ main, hasStatus: true })
  assert.ok(s2.status)
  assert.ok(s2.row.image.y < s2.status.y)
  assert.ok(s2.status.y < s2.hint.y)
  assert.ok(s2.panel.height > s.panel.height)
})

test('#t209b sourcesEditorLayout:字段顺序/调试区/报告折叠高度/endY', () => {
  const folds = sourcesDebugFoldsDefault()
  const editor = {
    open: true, title: '编辑书源:站内源 A', name: '站内源 A', url: 'https://a', group: '科幻',
    type: 0, enabled: true, enabledExplore: false, json: '{}',
    debug: { type: 'search', input: '', busy: false, result: null },
  }
  // 无报告:基本结构。
  const l = sourcesEditorLayout({ x: 100, width: 800, startY: 2000, editor, folds })
  assert.ok(l.card.y === 2000 || Math.abs(l.card.y - 2000) <= 1)
  assert.ok(l.title.y < l.fields.name.y)
  assert.ok(l.fields.name.y < l.fields.url.y, '名称在地址之上(单列流式)')
  assert.ok(l.fields.url.y < l.fields.group.y)
  assert.ok(l.fields.group.y < l.fields.type.y)
  assert.ok(l.fields.type.y < l.fields.enabled.y)
  assert.ok(l.fields.enabled.y < l.fields.explore.y)
  assert.ok(l.fields.explore.y < l.json.y)
  assert.ok(l.json.y < l.actions.save.y)
  assert.ok(l.actions.save.y < l.hint.y)
  assert.ok(l.hint.y < l.debug.type.y, '编辑器提示在调试区之上')
  assert.ok(l.debug.type.y < l.debug.hint.y)
  assert.ok(l.debug.hint.y < l.endY)
  assert.equal(l.report, null)
  assert.ok(l.endY > l.debug.hint.y + l.debug.hint.height)
  // 元素横向:调试行 type/input/run 从左到右。
  assert.ok(l.debug.type.x < l.debug.input.x)
  assert.ok(l.debug.input.x < l.debug.run.x)
  // 有报告:头/请求/各折叠;默认仅解析结果展开(text 在),其余收起(text null)。
  const editor2 = {
    ...editor,
    debug: {
      type: 'toc', input: 'https://a/toc', busy: false,
      result: {
        label: '目录', kind: 'toc', status: 200, elapsedMs: 90, count: 4,
        request: { method: 'GET', url: 'https://a/toc', body: '{"k":1}' },
        logs: ['l1', 'l2'], result: { chapters: ['c'] }, raw: 'rawtext', rawLength: 7,
      },
    },
  }
  const l2 = sourcesEditorLayout({ x: 100, width: 800, startY: 2000, editor: editor2, folds })
  assert.ok(l2.report, '有 result → report 块')
  const rep = l2.report
  assert.ok(rep.head.y < rep.request.y)
  assert.ok(rep.request.y < rep.requestBody.toggle.y)
  assert.equal(rep.requestBody.text, null, '请求体默认收起 → text null')
  assert.equal(rep.result.text !== null, true, '解析结果默认展开 → text 在')
  assert.equal(rep.logs.text, null, '规则日志默认收起')
  assert.equal(rep.raw.text, null, '原始返回默认收起')
  assert.ok(rep.endY > l.endY, '报告把 endY 推低')
  // 全展开 → 更高;错误块存在(error 时)。
  const allOpen = { requestBody: true, stack: true, logs: true, result: true, raw: true }
  const l3 = sourcesEditorLayout({ x: 100, width: 800, startY: 2000, editor: editor2, folds: allOpen })
  assert.ok(l3.report.requestBody.text && l3.report.logs.text && l3.report.raw.text)
  assert.ok(l3.endY > l2.endY, '全展开更高')
  // 错误结果:错误区(失败环节/消息/栈折叠)。
  const editorErr = {
    ...editor,
    debug: { type: 'content', input: '', busy: false, result: { kind: 'content', error: { message: '超时', stack: 'st' } } },
  }
  const l4 = sourcesEditorLayout({ x: 0, width: 600, startY: 0, editor: editorErr, folds: allOpen })
  assert.ok(l4.report.error.line && l4.report.error.msg)
  assert.ok(l4.report.error.stackToggle && l4.report.error.stackText)
  // 非法入参 → null。
  assert.equal(sourcesEditorLayout({ x: 0, width: 600, startY: 0, editor: null, folds }), null)
  assert.equal(sourcesEditorLayout({ x: 0, width: 600, startY: 0, editor: 'x', folds: null }), null)
})

// ---------- #t209b 模态原生字段门控(防回归:弹层开时只供给弹层自己的字段) ----------
// 根因(t209b E2E 实测,close-overlap 探针):扫码弹层打开时工具栏「排序」select 的
// NativeInputLayer DOM 浮在 canvas 之上、不参与语义命中,几何盖住扫码关闭钮中心
// (922,279 ∈ rect 880,243 253×44),点击被吞并 focus 上抛 sources-sort。
// 门控契约:模态开时场景只供给该模态自己的原生字段——
//   'qr' → 不供给任何字段(扫码弹层无原生字段);
//   'import' → 只供给导入 JSON/地址 textarea + JS textarea(jsOpen 时);
//   'group' → 只供给分组行草稿 + 新建分组名;
//   null → 无模态,按常态供给全部字段(工具栏/更多行/编辑器卡)。
// 优先级与 hitTestControls dialog 逆序(后声明在上)一致:扫码 > 导入 > 分组。

test('#t209b sourcesModalFieldGate:扫码弹层开 → qr(不供给任何原生字段)', () => {
  assert.equal(sourcesModalFieldGate({ qrSheet: { panel: {} }, importSheet: { panel: {} }, groupSheet: null }), 'qr')
  assert.equal(sourcesModalFieldGate({ qrSheet: {}, importSheet: null, groupSheet: null }), 'qr')
})

test('#t209b sourcesModalFieldGate:导入弹层开(无扫码)→ import(只供给导入字段)', () => {
  assert.equal(sourcesModalFieldGate({ qrSheet: null, importSheet: { panel: {} }, groupSheet: null }), 'import')
})

test('#t209b sourcesModalFieldGate:导入+扫码同开 → 扫码优先(qr)', () => {
  assert.equal(sourcesModalFieldGate({ qrSheet: { panel: {} }, importSheet: { panel: {} }, groupSheet: null }), 'qr')
})

test('#t209b sourcesModalFieldGate:分组管理弹层开 → group(只供给草稿+新建)', () => {
  assert.equal(sourcesModalFieldGate({ qrSheet: null, importSheet: null, groupSheet: { panel: {} } }), 'group')
})

test('#t209b sourcesModalFieldGate:导入+分组同开 → 导入优先(import,与命中顺序一致)', () => {
  assert.equal(sourcesModalFieldGate({ qrSheet: null, importSheet: { panel: {} }, groupSheet: { panel: {} } }), 'import')
})

test('#t209b sourcesModalFieldGate:无模态 → null(常态供给全部字段)', () => {
  assert.equal(sourcesModalFieldGate({ qrSheet: null, importSheet: null, groupSheet: null }), null)
  assert.equal(sourcesModalFieldGate({}), null)
})

test('#t209b sourcesModalFieldGate:null/undefined/非法入参缺省安全', () => {
  assert.equal(sourcesModalFieldGate(null), null)
  assert.equal(sourcesModalFieldGate(undefined), null)
  assert.equal(sourcesModalFieldGate('x'), null)
  assert.equal(sourcesModalFieldGate({ qrSheet: 0, importSheet: false, groupSheet: '' }), null)
})

test('#t209b sourcesFieldEmitsValue:文本字段只认 input,change-on-blur/focus/blur 不上抛', () => {
  // 回归:E2E 点击 sources-debug-raw-toggle 时先前聚焦的调试输入失焦,派生 blur 与
  // change-on-blur 记录;若一并上抛会在「折叠切换不上抛 host 动作」窗口泄漏幽灵动作。
  const textFields = [
    SOURCE_FILTER_FIELD, SOURCE_GROUP_NEW_FIELD, SOURCE_GROUP_DRAFT_PREFIX + 'g1',
    SOURCE_IMPORT_TEXT_FIELD, SOURCE_IMPORT_JS_TEXT_FIELD,
    SOURCE_EDIT_NAME_FIELD, SOURCE_EDIT_URL_FIELD, SOURCE_EDIT_GROUP_FIELD, SOURCE_EDIT_JSON_FIELD,
    SOURCE_DEBUG_INPUT_FIELD,
  ]
  for (const id of textFields) {
    assert.equal(sourcesFieldEmitsValue(id, 'input'), true, `${id} input 应上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'change'), false, `${id} change-on-blur 不上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'focus'), false, `${id} focus 不上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'blur'), false, `${id} blur 不上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'select'), false, `${id} select 不上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'compositionend'), false, `${id} compositionend 不上抛`)
  }
})

test('#t209b sourcesFieldEmitsValue:select 字段只认 change(真实交互 input+change 不双抛)', () => {
  const selectFields = [
    SOURCE_GROUP_FILTER_FIELD, SOURCE_DOMAIN_FILTER_FIELD, SOURCE_SORT_FIELD,
    SOURCE_LOGIN_FILTER_FIELD, SOURCE_EDIT_TYPE_FIELD, SOURCE_DEBUG_TYPE_FIELD,
  ]
  for (const id of selectFields) {
    assert.equal(sourcesFieldEmitsValue(id, 'change'), true, `${id} change 应上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'input'), false, `${id} input 不双抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'focus'), false, `${id} focus 不上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'blur'), false, `${id} blur 不上抛`)
  }
})

// ==================== #t209c 字典分区(卡 spec194-t209c §测试) ====================

test('#t209c 字典字段常量逐字对齐卡口径', () => {
  assert.equal(DICT_QUERY_FIELD, 'dict-query')
  assert.equal(DICT_IMPORT_TEXT_FIELD, 'dict-import-text')
  assert.equal(DICT_EDIT_NAME_FIELD, 'dict-edit-name')
  assert.equal(DICT_EDIT_GROUP_FIELD, 'dict-edit-group')
  assert.equal(DICT_EDIT_URL_FIELD, 'dict-edit-url')
  assert.equal(DICT_EDIT_RULE_FIELD, 'dict-edit-rule')
  assert.equal(DICT_EDIT_HEADER_FIELD, 'dict-edit-header')
  assert.equal(DICT_EDIT_ENABLED_FIELD, 'dict-edit-enabled')
})

test('#t209c sourcesFieldEmitsValue:dict 文本字段只认 input;dict-edit-enabled 只认 change', () => {
  for (const id of [DICT_QUERY_FIELD, DICT_IMPORT_TEXT_FIELD, DICT_EDIT_NAME_FIELD, DICT_EDIT_GROUP_FIELD, DICT_EDIT_URL_FIELD, DICT_EDIT_RULE_FIELD, DICT_EDIT_HEADER_FIELD]) {
    assert.equal(sourcesFieldEmitsValue(id, 'input'), true, `${id} input 应上抛`)
    assert.equal(sourcesFieldEmitsValue(id, 'change'), false, `${id} change 不双抛`)
  }
  assert.equal(sourcesFieldEmitsValue(DICT_EDIT_ENABLED_FIELD, 'change'), true)
  assert.equal(sourcesFieldEmitsValue(DICT_EDIT_ENABLED_FIELD, 'input'), false)
})

test('#t209c normalizeSourcesView:dict 缺省安全(空视图+enabledCount 现算)', () => {
  const v = normalizeSourcesView(undefined)
  assert.ok(v.dict && typeof v.dict === 'object')
  assert.deepEqual(v.dict.rules, [])
  assert.equal(v.dict.enabledCount, 0)
  assert.equal(v.dict.message, '')
  assert.equal(v.dict.importText, '')
  assert.equal(v.dict.query, '')
  assert.equal(v.dict.trialBusy, false)
  assert.equal(v.dict.lookupDisabled, false)
  assert.deepEqual(v.dict.results, [])
  assert.equal(v.dict.activeTab, '')
  assert.equal(v.dict.activeResult, null)
  assert.equal(v.dict.editing, null)
  assert.equal(v.dict.busy, false)
  const v2 = normalizeSourcesView({ dict: { rules: [{ name: 'A' }, { name: 'B', enabled: false }, {}] } })
  assert.equal(v2.dict.rules.length, 3)
  assert.equal(v2.dict.enabledCount, 2)
  assert.equal(v2.dict.rules[0].enabled, true)
  assert.equal(v2.dict.rules[1].enabled, false)
  const v3 = normalizeSourcesView({ dict: null })
  assert.deepEqual(v3.dict.rules, [])
  const v4 = normalizeSourcesView({ dict: { enabledCount: 7, rules: [{}] } })
  assert.equal(v4.dict.enabledCount, 7)
})

test('#t209c normalizeSourcesView:dict 非法类型归一(rules/results 非数组→空;activeResult 非对象→null)', () => {
  const v = normalizeSourcesView({ dict: { rules: 'x', results: 5, activeResult: 'y', editing: 3 } })
  assert.deepEqual(v.dict.rules, [])
  assert.deepEqual(v.dict.results, [])
  assert.equal(v.dict.activeResult, null)
  assert.equal(v.dict.editing, null)
})

test('#t209c 页头副标题/提示/空态文案逐字对齐旧口径', () => {
  assert.equal(sourcesDictSubtitle(3, 1), '3 条 · 启用 1')
  assert.equal(sourcesDictSubtitle(0, 0), '0 条 · 启用 0')
  assert.equal(DICT_HINT_TEXT, '网址里用 {{key}} 占位，试查时替换成要查的词。')
  assert.equal(DICT_EMPTY_TITLE_TEXT, '还没有字典规则')
  assert.equal(DICT_EMPTY_DESC_TEXT, '导入阅读的字典 JSON，或新增一条试试。')
  assert.equal(DICT_TRIAL_EMPTY_TITLE_TEXT, '还没有启用的字典')
  assert.equal(DICT_TRIAL_EMPTY_DESC_TEXT, '新增一条字典后，这里会同时查询所有启用的字典。')
  assert.equal(DICT_ADD_LABEL, '新增字典')
  assert.equal(DICT_EXPORT_LABEL, '导出字典')
})

test('#t209c 试查钮/hint/行名/结果文案/编辑器标题对齐旧口径', () => {
  assert.equal(dictLookupLabel(false), '试查')
  assert.equal(dictLookupLabel(true), '查询中…')
  assert.equal(dictTrialHintText(2), '同时查询 2 本字典')
  assert.equal(dictTrialHintText(0), '先新增并启用字典')
  assert.equal(dictRuleName({ name: '  柯林斯 ' }), '柯林斯')
  assert.equal(dictRuleName({ name: '  ' }), '未命名字典')
  assert.equal(dictRuleName(null), '未命名字典')
  assert.equal(dictRowAriaLabel({ name: '柯林斯', group: '英语', url: 'https://a/{{key}}' }), '柯林斯、分组 英语、https://a/{{key}}')
  assert.equal(dictRowAriaLabel(null), '未命名字典')
  assert.equal(dictResultTabLabel({ name: '柯林斯', ok: true }), '柯林斯')
  assert.equal(dictResultTabLabel({ name: '柯林斯', ok: false }), '柯林斯 失败')
  assert.equal(dictResultText({ text: 'apple 苹果' }), 'apple 苹果')
  assert.equal(dictResultText({ text: '   ' }), '（没有提取到释义）')
  assert.equal(dictResultText(null), '（没有提取到释义）')
  assert.equal(dictResultErrorText({ error: 'timeout' }), '查询失败：timeout')
  assert.equal(dictEditorTitle('柯林斯'), '编辑字典：柯林斯')
  assert.equal(dictEditorTitle(''), '编辑字典：新字典')
})

test('#t209c payload:dictRulePayload/dictMovePayload/dictIdPayload/dictImportFilePayload', () => {
  assert.equal(dictRulePayload(2), '{"index":2}')
  assert.equal(dictRulePayload(2, 'd1'), '{"index":2,"id":"d1"}')
  assert.equal(dictMovePayload(0, 1), '{"index":0,"delta":1}')
  assert.equal(dictMovePayload(3, -1), '{"index":3,"delta":-1}')
  assert.equal(dictMovePayload(3, 0), '{"index":3,"delta":-1}')
  assert.equal(dictIdPayload('r1'), '{"id":"r1"}')
  assert.equal(dictImportFilePayload('a.json', '{"x":1}'), '{"name":"a.json","text":"{\\"x\\":1}"}')
})

test('#t209c dictRowLayout:宽屏单行钮/窄屏 2×2 折行/320 不溢出/endY', () => {
  // 宽屏(≥560):4 钮单行贴右,删除最右。
  const wide = dictRowLayout({ width: 800, x: 0, startY: 100, count: 2 })
  assert.equal(wide.rows.length, 2)
  assert.equal(wide.rows[0].rect.y, 100)
  assert.equal(wide.rows[1].rect.y, 100 + DICT_ROW_HEIGHT + DICT_ROW_GAP)
  const b0 = wide.rows[0].buttons
  assert.equal(b0.delete.x + b0.delete.width, 800 - 12)
  assert.ok(b0.up.x < b0.down.x && b0.down.x < b0.edit.x && b0.edit.x < b0.delete.x)
  // 文本区不压按钮(名称/地址右界 ≤ 上移钮左缘)。
  assert.ok(wide.rows[0].url.x + wide.rows[0].url.width <= b0.up.x)
  assert.ok(wide.rows[0].name.x + wide.rows[0].name.width <= b0.up.x)
  // toggle 22×22 行左垂直居中。
  assert.equal(wide.rows[0].toggle.width, 22)
  assert.equal(wide.rows[0].toggle.height, 22)
  // 列表容器覆盖全部行;endY=末行底+14。
  assert.equal(wide.list.height, 2 * DICT_ROW_HEIGHT + DICT_ROW_GAP)
  assert.equal(wide.endY, 100 + 2 * DICT_ROW_HEIGHT + DICT_ROW_GAP + 14)
  // 窄屏(<560):2×2 折行,320 宽所有控件在 [0,320] 内。
  const narrow = dictRowLayout({ width: 320, x: 0, startY: 0, count: 1 })
  const r = narrow.rows[0]
  const all = [r.toggle, r.name, r.url, r.buttons.up, r.buttons.down, r.buttons.edit, r.buttons.delete, ...(r.group ? [r.group] : [])]
  for (const q of all) {
    assert.ok(q.x >= 0 && q.x + q.width <= 320, `窄屏控件越界:${JSON.stringify(q)}`)
  }
  // 2×2:上/下同行(y 同),编辑/删除同行;y 上排<下排。
  assert.equal(r.buttons.up.y, r.buttons.down.y)
  assert.equal(r.buttons.edit.y, r.buttons.delete.y)
  assert.ok(r.buttons.up.y < r.buttons.edit.y)
  assert.ok(r.buttons.up.x + r.buttons.up.width <= r.buttons.down.x)
  assert.ok(r.buttons.edit.x + r.buttons.edit.width <= r.buttons.delete.x)
  // 文本区不压 2×2 钮区(右界 ≤ 钮区左缘)。
  assert.ok(r.name.x + r.name.width <= r.buttons.up.x)
  assert.ok(r.url.x + r.url.width <= r.buttons.up.x)
})

test('#t209c dictRowLayout:count=0 → 空行集/无容器/endY=startY;x 原点平移', () => {
  const empty = dictRowLayout({ width: 400, x: 20, startY: 50, count: 0 })
  assert.deepEqual(empty.rows, [])
  assert.equal(empty.list, null)
  assert.equal(empty.endY, 50)
  const shifted = dictRowLayout({ width: 400, x: 20, startY: 0, count: 1 })
  assert.equal(shifted.rows[0].rect.x, 20)
  assert.equal(shifted.rows[0].toggle.x, 32)
})

test('#t209c dictEmptyLayout:两行+居中主按钮;endY 确定', () => {
  const e = dictEmptyLayout({ width: 390, x: 0, startY: 100 })
  assert.equal(e.title.height, 20)
  assert.equal(e.desc.height, 18)
  assert.equal(e.add.width, 110)
  assert.equal(e.add.height, 40)
  // 居中。
  assert.equal(e.add.x, Math.floor((390 - 110) / 2))
  assert.equal(e.endY, 100 + 50 + 40 + 14)
  assert.equal(dictEmptyLayout({ width: 0, x: 0, startY: 0 }), null)
})

test('#t209c dictImportLayout:textarea/选文件/导入/消息行固定位;endY 确定', () => {
  const l = dictImportLayout({ width: 390, x: 0, startY: 0 })
  assert.equal(l.textarea.height, 72)
  assert.equal(l.file.width, 88)
  assert.equal(l.submit.width, 64)
  assert.ok(l.file.x < l.submit.x)
  assert.ok(l.submit.y >= l.textarea.y + l.textarea.height)
  assert.ok(l.message.y >= l.submit.y + l.submit.height)
  assert.equal(l.endY, 140 + 14)
})

test('#t209c dictTrialLayout:三态高度(endY)/空态钮/结果卡 ok|err', () => {
  const q = dictTrialLayout({ width: 390, x: 0, startY: 0, state: 'query', activeResultKind: null })
  assert.equal(q.query.height, 40)
  assert.equal(q.lookup.width, 96)
  assert.ok(q.query.x + q.query.width <= q.lookup.x)
  assert.equal(q.hint.y, 46)
  assert.equal(q.empty, null)
  assert.equal(q.result, null)
  assert.equal(q.endY, 74)
  const empty = dictTrialLayout({ width: 390, x: 0, startY: 0, state: 'empty', activeResultKind: null })
  assert.ok(empty.empty)
  assert.equal(empty.empty.title.text === undefined, true)
  assert.equal(empty.endY, 74 + 50 + 40 + 14)
  // 结果态 ok:卡高 152,endY=y3+152+16。
  const ok = dictTrialLayout({ width: 390, x: 0, startY: 0, state: 'results', resultCount: 2, activeResultKind: 'ok' })
  assert.equal(ok.tabRects.length, 2)
  assert.equal(ok.result.card.height, 152)
  assert.ok(ok.result.text && ok.result.copy && ok.result.open && ok.result.url)
  assert.equal(ok.result.error, null)
  assert.equal(ok.endY, 74 + 32 + 10 + 152 + 16)
  // 结果态 err:卡高 42,只有 error 行。
  const err = dictTrialLayout({ width: 390, x: 0, startY: 0, state: 'results', resultCount: 1, activeResultKind: 'err' })
  assert.equal(err.result.card.height, 42)
  assert.equal(err.result.text, null)
  assert.ok(err.result.error)
  assert.equal(err.endY, 74 + 32 + 10 + 42 + 16)
  // 有结果但无活动结果卡:无 result,endY=tabs 底+10。
  const none = dictTrialLayout({ width: 390, x: 0, startY: 0, state: 'results', resultCount: 1, activeResultKind: null })
  assert.equal(none.result, null)
  assert.equal(none.endY, 74 + 32 + 10)
})

test('#t209c dictEditorLayout:卡高 300/行1 名称+分组+启用/保存取消;320 不溢出', () => {
  const l = dictEditorLayout({ width: 390, x: 0, startY: 0 })
  assert.equal(l.card.height, 300)
  assert.equal(l.fields.name.height, 36)
  assert.equal(l.fields.url.height, 36)
  assert.equal(l.fields.rule.height, 36)
  assert.equal(l.fields.header.height, 56)
  assert.equal(l.fields.enabled.width, 22)
  // 行1:名称/分组同行,启用在右侧。
  assert.equal(l.fields.name.y, l.fields.group.y)
  assert.ok(l.fields.name.x < l.fields.group.x)
  assert.ok(l.fields.group.x + l.fields.group.width <= l.fields.enabled.x)
  assert.ok(l.actions.save.x < l.actions.cancel.x)
  assert.equal(l.endY, 300 + 16)
  const narrow = dictEditorLayout({ width: 320, x: 0, startY: 0 })
  for (const q of [narrow.card, narrow.title, narrow.fields.name, narrow.fields.group, narrow.fields.enabled, narrow.fields.url, narrow.fields.rule, narrow.fields.header, narrow.actions.save, narrow.actions.cancel]) {
    assert.ok(q.x >= 0 && q.x + q.width <= 320, `编辑器窄屏越界:${JSON.stringify(q)}`)
  }
  assert.equal(dictEditorLayout({ width: 0, x: 0, startY: 0 }), null)
})

test('#t209c dictSectionSemanticIds:各状态节点集合(22 动作对应节点)', () => {
  // 有行 + 查询态 + 无编辑器。
  const a = dictSectionSemanticIds({ ruleCount: 2, trialState: 'query', activeResultKind: null, editingOpen: false })
  assert.ok(a.includes('dict-hint') && a.includes('dict-list'))
  assert.ok(a.includes('dict-row-0') && a.includes('dict-toggle-1') && a.includes('dict-delete-1'))
  assert.ok(a.includes('dict-export') && a.includes('dict-import-text') && a.includes('dict-import-file') && a.includes('dict-import-submit') && a.includes('dict-message'))
  assert.ok(a.includes('dict-query') && a.includes('dict-lookup') && a.includes('dict-lookup-hint'))
  assert.ok(!a.includes('dict-empty') && !a.includes('dict-editor'))
  // 空规则 + 试查空态。
  const b = dictSectionSemanticIds({ ruleCount: 0, trialState: 'empty', activeResultKind: null, editingOpen: false })
  assert.ok(b.includes('dict-empty') && b.includes('dict-empty-add'))
  assert.ok(b.includes('dict-trial-empty') && b.includes('dict-trial-empty-add'))
  assert.ok(!b.includes('dict-list'))
  // 结果态 ok + 编辑器开。
  const c = dictSectionSemanticIds({ ruleCount: 1, trialState: 'results', resultCount: 2, activeResultKind: 'ok', editingOpen: true })
  assert.ok(c.includes('dict-result-tabs') && c.includes('dict-result-tab-0') && c.includes('dict-result-tab-1'))
  assert.ok(c.includes('dict-result') && c.includes('dict-result-text') && c.includes('dict-result-copy') && c.includes('dict-result-open') && c.includes('dict-result-url'))
  assert.ok(!c.includes('dict-result-error'))
  assert.ok(c.includes('dict-editor') && c.includes('dict-editor-title') && c.includes('dict-save') && c.includes('dict-cancel'))
  // 结果态 err:只有 error 行。
  const d = dictSectionSemanticIds({ ruleCount: 1, trialState: 'results', resultCount: 1, activeResultKind: 'err', editingOpen: false })
  assert.ok(d.includes('dict-result-error') && !d.includes('dict-result-text'))
})

// ---------- #t209d 宿主接线:buildSourcesView / payload 解码 / 动作映射表 ----------

test('#t209d buildSourcesView:空入参缺省安全(归一后视图)', () => {
  const v = buildSourcesView(null)
  assert.equal(v.tab, 'sources')
  assert.equal(v.sourcesCount, 0)
  assert.equal(v.enabledCount, 0)
  assert.equal(v.dictCount, 0)
  assert.deepEqual(v.rows, [])
  assert.equal(v.page, 1)
  assert.equal(v.pageCount, 1)
  assert.equal(v.sort, 'name')
  assert.equal(v.loginFilter, 'all')
  assert.equal(v.moreOpen, false)
  assert.equal(v.busy, false)
  assert.equal(v.editor, null)
  // 构造结果必须是归一口径(与 normalizeSourcesView 幂等)。
  assert.deepEqual(v, normalizeSourcesView(v))
})

test('#t209d buildSourcesView:计数与行组装', () => {
  const v = buildSourcesView({
    sources: [{ enabled: false }, { enabled: true }, { enabled: true }],
    filteredCount: 5,
    rows: [{ id: 'a', name: 'x', enabled: false, selected: true }],
    dictRules: [{ id: 'd1', enabled: true }, { id: 'd2', enabled: false }],
  })
  assert.equal(v.sourcesCount, 3)
  assert.equal(v.enabledCount, 2)
  assert.equal(v.filteredCount, 5)
  assert.equal(v.dictCount, 2)
  assert.equal(v.rows.length, 1)
  assert.equal(v.rows[0].enabled, false)
  assert.equal(v.rows[0].selected, true)
  assert.equal(v.dict.rules.length, 2)
  // enabledCount 缺省按 rules 现算。
  assert.equal(v.dict.enabledCount, 1)
})

test('#t209d buildSourcesView:工具栏/分页/页脚字段透传', () => {
  const v = buildSourcesView({
    tab: 'dict',
    filter: 'f', groupFilter: 'g', domainFilter: 'd', sort: 'url', loginFilter: 'required',
    exploreOnly: true, groups: ['a', 'b'], domains: ['x'],
    page: 2, pageCount: 4, selectedCount: 3, allPageSelected: true,
    onlineCheckScope: '已选 3 个', onlineCheckBusy: true, onlineCheckTargetsCount: 3,
    message: 'm', moreOpen: true, busy: true,
  })
  assert.equal(v.tab, 'dict')
  assert.equal(v.filter, 'f')
  assert.equal(v.groupFilter, 'g')
  assert.equal(v.domainFilter, 'd')
  assert.equal(v.sort, 'url')
  assert.equal(v.loginFilter, 'required')
  assert.equal(v.exploreOnly, true)
  assert.deepEqual(v.groups, ['a', 'b'])
  assert.deepEqual(v.domains, ['x'])
  assert.equal(v.page, 2)
  assert.equal(v.pageCount, 4)
  assert.equal(v.selectedCount, 3)
  assert.equal(v.allPageSelected, true)
  assert.equal(v.onlineCheckScope, '已选 3 个')
  assert.equal(v.onlineCheckBusy, true)
  assert.equal(v.onlineCheckTargetsCount, 3)
  assert.equal(v.message, 'm')
  assert.equal(v.moreOpen, true)
  assert.equal(v.busy, true)
  // 非法 tab 归一回 sources(与 normalizeSourcesView 同口径)。
  assert.equal(buildSourcesView({ tab: 'x' }).tab, 'sources')
})

test('#t209d buildSourcesView:分组管理组装(canUp/canDown+草稿优先)', () => {
  const v = buildSourcesView({
    groupOpen: true,
    groupEntities: [{ id: 'g1', name: 'A', order: 0 }, { id: 'g2', name: 'B', order: 1 }],
    groupDrafts: { g1: 'A2' },
    groupName: 'n',
    groupNotice: 'x',
  })
  const gm = v.groupManager
  assert.equal(gm.open, true)
  assert.equal(gm.newName, 'n')
  assert.equal(gm.notice, 'x')
  assert.deepEqual(gm.rows, [
    { id: 'g1', name: 'A', draft: 'A2', canUp: false, canDown: true },
    { id: 'g2', name: 'B', draft: 'B', canUp: true, canDown: false },
  ])
  // 关闭态也组装(壳按 open 渲染)。
  assert.equal(buildSourcesView({ groupOpen: false }).groupManager.open, false)
})

test('#t209d buildSourcesView:编辑器组装(标题/JSON/调试区)', () => {
  const v = buildSourcesView({
    editing: { id: 's1', bookSourceName: 'N', bookSourceUrl: 'u1', bookSourceGroup: 'g', bookSourceType: 2, enabled: false, enabledExplore: true },
    editingJson: '{"a":1}',
    debugType: 'toc', debugInput: 'k', debugBusy: true, debugResult: { kind: 'toc', count: 3 },
  })
  const ed = v.editor
  assert.equal(ed.open, true)
  assert.equal(ed.title, '编辑书源：N')
  assert.equal(ed.name, 'N')
  assert.equal(ed.url, 'u1')
  assert.equal(ed.group, 'g')
  assert.equal(ed.type, 2)
  assert.equal(ed.enabled, false)
  assert.equal(ed.enabledExplore, true)
  assert.equal(ed.json, '{"a":1}')
  assert.equal(ed.debug.type, 'toc')
  assert.equal(ed.debug.input, 'k')
  assert.equal(ed.debug.busy, true)
  assert.ok(ed.debug.result && ed.debug.result.kind === 'toc')
  // 名称缺省回退地址;关闭态 editor=null。
  const v2 = buildSourcesView({ editing: { bookSourceUrl: 'u2' } })
  assert.equal(v2.editor.title, '编辑书源：u2')
  assert.equal(buildSourcesView({}).editor, null)
})

test('#t209d buildSourcesView:导入弹层与字典区组装', () => {
  const v = buildSourcesView({
    importOpen: true, importText: 't', importMessage: 'm',
    jsOpen: true, jsText: 'j', jsMessage: 'jm', qrOpen: true, qrStatus: 's',
    dictRules: [{ id: 'd1', enabled: true }],
    dictImportText: '   ', dictQuery: '词', dictTrialBusy: true,
    dictResults: [{ id: 'r1', name: 'R', ok: true, text: 'T' }],
    dictActiveTab: 'r1', dictActiveResult: { id: 'r1', name: 'R', ok: true, text: 'T' },
    dictEditing: { id: 'e1', name: 'D', url: 'u', rule: 'r', group: 'g', header: 'h', enabled: true },
    busy: true,
  })
  const sheet = v.importSheet
  assert.equal(sheet.open, true)
  assert.equal(sheet.text, 't')
  assert.equal(sheet.message, 'm')
  assert.equal(sheet.jsOpen, true)
  assert.equal(sheet.jsText, 'j')
  assert.equal(sheet.jsMessage, 'jm')
  assert.equal(sheet.qrOpen, true)
  assert.equal(sheet.qrStatus, 's')
  const d = v.dict
  assert.equal(d.importEnabled, false) // busy || 文本全空白 → 禁用(旧 :disabled 口径)
  assert.equal(d.trialBusy, true)
  assert.equal(d.lookupDisabled, true)
  assert.equal(d.query, '词')
  assert.equal(d.results.length, 1)
  assert.equal(d.activeTab, 'r1')
  assert.equal(d.activeResult.text, 'T')
  assert.equal(d.editing.name, 'D')
  assert.equal(d.busy, true)
  // 非空白导入文本 + 非忙 → importEnabled=true;空 query → lookupDisabled=true。
  const v2 = buildSourcesView({ dictImportText: 'x', dictQuery: '' })
  assert.equal(v2.dict.importEnabled, true)
  assert.equal(v2.dict.lookupDisabled, true)
})

test('#t209d parseSourcesPayload:value/number/tab 解码', () => {
  assert.deepEqual(parseSourcesPayload('{"a":1}'), { a: 1 })
  assert.deepEqual(parseSourcesPayload('bad'), {})
  assert.deepEqual(parseSourcesPayload('[1]'), {})
  assert.deepEqual(parseSourcesPayload(undefined), {})
  assert.deepEqual(parseSourcesPayload(null), {})
  assert.equal(decodeSourcesValue('{"value":"x"}'), 'x')
  assert.equal(decodeSourcesValue('{"value":5}'), null)
  assert.equal(decodeSourcesValue('{}'), null)
  assert.equal(decodeSourcesValue('bad'), null)
  assert.equal(decodeSourcesNumberValue('{"value":2}'), 2)
  assert.equal(decodeSourcesNumberValue('{"value":"2"}'), null)
  assert.equal(decodeSourcesTab('{"tab":"dict"}'), 'dict')
  assert.equal(decodeSourcesTab('{"tab":"sources"}'), 'sources')
  assert.equal(decodeSourcesTab('{"tab":"x"}'), null)
  assert.equal(decodeSourcesTab(undefined), null)
})

test('#t209d 解码器:row/page/id/draft/group-move', () => {
  assert.deepEqual(decodeSourcesRowRef('{"index":2,"id":"a"}'), { index: 2, id: 'a' })
  assert.deepEqual(decodeSourcesRowRef('{"index":2}'), { index: 2, id: null })
  assert.equal(decodeSourcesRowRef('{"index":-1}'), null)
  assert.equal(decodeSourcesRowRef('{"index":1.5}'), null)
  assert.equal(decodeSourcesRowRef('bad'), null)
  assert.equal(decodeSourcesPage('{"page":3}'), 3)
  assert.equal(decodeSourcesPage('{"page":0}'), null)
  assert.equal(decodeSourcesPage('{"page":1}'), 1)
  assert.equal(decodeSourcesId('{"id":"x"}'), 'x')
  assert.equal(decodeSourcesId('{}'), null)
  assert.deepEqual(decodeSourcesDraft('{"id":"g","value":"v"}'), { id: 'g', value: 'v' })
  assert.equal(decodeSourcesDraft('{"id":"g"}'), null)
  assert.deepEqual(decodeSourcesGroupMove('{"index":2,"delta":1}'), { index: 2, delta: 1 })
  assert.deepEqual(decodeSourcesGroupMove('{"index":2,"delta":-1}'), { index: 2, delta: -1 })
  // delta 钳制与 sourcesGroupMovePayload 同口径(>0→1,其余→-1)。
  assert.deepEqual(decodeSourcesGroupMove('{"index":2,"delta":5}'), { index: 2, delta: 1 })
  assert.deepEqual(decodeSourcesGroupMove('{"index":0,"delta":-9}'), { index: 0, delta: -1 })
  assert.equal(decodeSourcesGroupMove('{"index":-1,"delta":1}'), null)
})

test('#t209d 解码器:file/qr-image(QR helper 口径)', () => {
  assert.deepEqual(decodeSourcesFilePayload('{"name":"a.json","text":"{}"}'), { name: 'a.json', text: '{}' })
  assert.equal(decodeSourcesFilePayload('{"name":"a.json"}'), null)
  assert.equal(decodeSourcesFilePayload('bad'), null)
  // 壳 L5372-5392 已解码:qr-image 只回 {text} 或 {error};宿主据此分派 importQrText/qrStatus。
  assert.deepEqual(decodeSourcesQrImage('{"text":"https://example.com/src.json"}'), { text: 'https://example.com/src.json', error: null })
  assert.deepEqual(decodeSourcesQrImage('{"error":"解码失败"}'), { text: null, error: '解码失败' })
  assert.equal(decodeSourcesQrImage('{}'), null)
  assert.equal(decodeSourcesQrImage('bad'), null)
})

test('#t209d SOURCES_ACTION_PAYLOAD_KIND:动作映射表抽查', () => {
  const K = SOURCES_ACTION_PAYLOAD_KIND
  assert.equal(K['sources-tab'], 'tab')
  assert.equal(K['sources-filter'], 'value')
  assert.equal(K['sources-group-new'], 'value')
  assert.equal(K['sources-edit-type'], 'value-number')
  assert.equal(K['sources-debug-type'], 'value')
  assert.equal(K['sources-select'], 'row')
  assert.equal(K['sources-toggle'], 'row')
  assert.equal(K['sources-export'], 'row')
  assert.equal(K['sources-select-page'], 'none')
  assert.equal(K['sources-page'], 'page')
  assert.equal(K['sources-group-draft'], 'draft')
  assert.equal(K['sources-group-save'], 'id')
  assert.equal(K['sources-group-remove'], 'id')
  assert.equal(K['sources-group-move'], 'group-move')
  assert.equal(K['dict-move'], 'group-move')
  assert.equal(K['dict-toggle'], 'row')
  assert.equal(K['dict-result-tab'], 'id')
  assert.equal(K['dict-result-copy'], 'id')
  assert.equal(K['dict-result-open'], 'id')
  assert.equal(K['sources-import-file'], 'file')
  assert.equal(K['dict-import-file'], 'file')
  assert.equal(K['sources-qr-image'], 'qr-image')
  assert.equal(K['sources-open-import'], 'none')
  assert.equal(K['sources-import-js-toggle'], 'none')
  assert.equal(K['dict-edit-save'], 'none')
  assert.equal(K['dict-lookup'], 'none')
})
