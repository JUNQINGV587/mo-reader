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
