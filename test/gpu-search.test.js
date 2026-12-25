import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 搜索页绑定纯函数单测(#194/t208a,卡 §测试):
 * - 字段常量:SEARCH_KEY_FIELD/SEARCH_SCOPE_FIELD;
 * - normalizeSearchView:全字段缺省安全、null 入参、非法类型归一;
 * - searchScopeLabel:空→「N 个启用源」、group:→「分组「g」」、source:→源名或 url;
 * - searchScopeOptions:全部启用源 + 分组/书源选项派生(旧 optgroup 拍平);
 * - searchProgressText:已搜/已得/失败口径与 bookCount 缺失回退;
 * - searchSubmitDisabled:空/纯空格禁用、有词启用、searching 禁用;
 * - searchIsEmpty/searchIsAllFailed:旧 searchEmpty/searchAllFailed 精确条件;
 * - 状态文案逐字对齐旧口径(searchAllFailedMessage/searchEmptyMessage/
 *   searchFailureCountText/searchSkippedText/searchSkippedMessage/searchErrorItemText);
 * - searchCoverGlyph/searchBookMeta2/searchBookSourceLabel/searchBookAriaLabel;
 * - searchResultRows:行堆叠/计数/封面在行内/endY;x 原点平移(#t208a-fix)。
 *
 * 导入自 dist/test/gpu-search-bindings.js(build:search-bindings 产出,ESM)。
 */
const {
  SEARCH_KEY_FIELD,
  SEARCH_SCOPE_FIELD,
  normalizeSearchView,
  searchScopeLabel,
  searchScopeOptions,
  searchProgressText,
  searchSubmitDisabled,
  searchIsEmpty,
  searchIsAllFailed,
  searchAllFailedMessage,
  searchEmptyMessage,
  searchFailureCountText,
  searchSkippedText,
  searchSkippedMessage,
  searchErrorItemText,
  searchCoverGlyph,
  searchBookMeta2,
  searchBookSourceLabel,
  searchBookAriaLabel,
  searchResultRows,
  SEARCH_RESULT_ROW_HEIGHT,
  buildSearchView,
} = await import('../dist/test/gpu-search-bindings.js')

test('字段常量', () => {
  assert.equal(SEARCH_KEY_FIELD, 'search-key')
  assert.equal(SEARCH_SCOPE_FIELD, 'search-scope')
})

test('normalizeSearchView:缺省安全', () => {
  const v = normalizeSearchView(null)
  assert.equal(v.key, '')
  assert.equal(v.searching, false)
  assert.equal(v.searchFinished, false)
  assert.equal(v.failure, '')
  assert.equal(v.job, null)
  assert.deepEqual(v.books, [])
  assert.deepEqual(v.errors, [])
  assert.equal(v.failuresOpen, false)
  assert.deepEqual(v.skipped, [])
  assert.equal(v.scope, '')
  assert.equal(v.exact, false)
  assert.deepEqual(v.history, [])
  assert.equal(v.retryableCount, 0)
  assert.deepEqual(v.scopeOptions, [])
  assert.equal(v.enabledSourceCount, 0)
  assert.deepEqual(v.sourceNames, {})
  assert.equal(v.progressText, '')
})

test('normalizeSearchView:字段归一与非法类型', () => {
  const v = normalizeSearchView({
    key: '  三体  ',
    searching: true,
    books: 'nope',
    errors: null,
    history: 'nope',
    retryableCount: -3,
    enabledSourceCount: 2.7,
    failure: null,
    scope: 42,
  })
  assert.equal(v.key, '  三体  ')
  assert.equal(v.searching, true)
  assert.deepEqual(v.books, [])
  assert.deepEqual(v.errors, [])
  assert.deepEqual(v.history, [])
  assert.equal(v.retryableCount, 0)
  assert.equal(v.enabledSourceCount, 2)
  assert.equal(v.failure, '')
  assert.equal(v.scope, '42')
})

test('searchScopeLabel:三种口径', () => {
  assert.equal(searchScopeLabel('', 5), '5 个启用源')
  assert.equal(searchScopeLabel('group:科幻', 5), '分组「科幻」')
  assert.equal(searchScopeLabel('source:https://a.example', 5, { 'https://a.example': '源 A' }), '源 A')
  // 无名字映射 → url 兜底(旧口径 source?.bookSourceName || url)。
  assert.equal(searchScopeLabel('source:https://a.example', 5), 'https://a.example')
  assert.equal(searchScopeLabel('source:https://a.example', 5, {}), 'https://a.example')
})

test('searchScopeOptions:全部启用源 + 分组 + 书源', () => {
  const opts = searchScopeOptions(
    ['科幻', '武侠'],
    [
      { bookSourceUrl: 'https://a.example', bookSourceName: '源 A' },
      { bookSourceUrl: 'https://b.example' },
    ],
  )
  assert.deepEqual(opts, [
    { value: '', label: '全部启用源' },
    { value: 'group:科幻', label: '分组：科幻' },
    { value: 'group:武侠', label: '分组：武侠' },
    { value: 'source:https://a.example', label: '书源：源 A' },
    { value: 'source:https://b.example', label: '书源：https://b.example' },
  ])
  assert.deepEqual(searchScopeOptions([], []), [{ value: '', label: '全部启用源' }])
  assert.deepEqual(searchScopeOptions(null, undefined), [{ value: '', label: '全部启用源' }])
})

test('searchProgressText:已搜/已得/失败口径', () => {
  assert.equal(
    searchProgressText({ doneSources: 3, totalSources: 7, bookCount: 12, failures: [{}, {}] }, 0),
    '已搜 3/7 源、已得 12 本、失败 2 源',
  )
  // bookCount 缺失 → 回退传入书目数(旧 merge 口径 books.length)。
  assert.equal(searchProgressText({ doneSources: 1, totalSources: 2, failures: [] }, 4), '已搜 1/2 源、已得 4 本、失败 0 源')
  // 全缺省 → 0 口径。
  assert.equal(searchProgressText(null, 0), '已搜 0/0 源、已得 0 本、失败 0 源')
})

test('searchSubmitDisabled:空/空格/searching', () => {
  assert.equal(searchSubmitDisabled(null), true)
  assert.equal(searchSubmitDisabled({ key: '' }), true)
  assert.equal(searchSubmitDisabled({ key: '   ' }), true)
  assert.equal(searchSubmitDisabled({ key: '三体' }), false)
  assert.equal(searchSubmitDisabled({ key: '三体', searching: true }), true)
})

test('searchIsEmpty/searchIsAllFailed:旧精确条件', () => {
  // empty:搜完 0 本且无失败源。
  assert.equal(searchIsEmpty({ searchFinished: true, searching: false, failure: '', books: [], errors: [] }), true)
  assert.equal(searchIsEmpty({ searchFinished: false, books: [], errors: [] }), false)
  assert.equal(searchIsEmpty({ searchFinished: true, searching: true, books: [], errors: [] }), false)
  assert.equal(searchIsEmpty({ searchFinished: true, failure: '崩了', books: [], errors: [] }), false)
  assert.equal(searchIsEmpty({ searchFinished: true, books: [], errors: [{}] }), false)
  // allFailed:搜完 0 本但有失败源。
  assert.equal(searchIsAllFailed({ searchFinished: true, searching: false, books: [], errors: [{}] }), true)
  assert.equal(searchIsAllFailed({ searchFinished: true, books: [{ name: 'x' }], errors: [{}] }), false)
  assert.equal(searchIsAllFailed({ searchFinished: true, searching: true, books: [], errors: [{}] }), false)
  // 互斥:有 failure 时两态都不成立(failure 优先显示中断面板)。
  assert.equal(searchIsAllFailed({ searchFinished: true, failure: 'x', books: [], errors: [{}] }), true)
  assert.equal(searchIsEmpty({ searchFinished: true, books: [], errors: [{}] }), false)
})

test('状态文案逐字对齐旧口径', () => {
  assert.equal(
    searchAllFailedMessage(3),
    '3 个书源检索失败，可在下方展开查看原因，只重试失败源。',
  )
  assert.equal(
    searchEmptyMessage('3 个启用源', '  三体 '),
    '没有在3 个启用源里找到「三体」，换个关键词或扩大范围再试。',
  )
  assert.equal(searchFailureCountText(2), '2 个书源检索失败')
  assert.equal(
    searchSkippedText([
      { sourceName: '源 A' },
      { sourceName: '', bookSourceUrl: 'https://b.example' },
      { sourceName: '  ', bookSourceUrl: '' },
    ]),
    '源 A、https://b.example',
  )
  assert.equal(
    searchSkippedMessage([{ sourceName: '源 A' }, { bookSourceUrl: 'https://b.example' }]),
    '已跳过 2 个不可用书源：源 A、https://b.example',
  )
  assert.equal(searchErrorItemText({ sourceName: '源 A', error: '超时' }), '源 A：超时')
  assert.equal(searchErrorItemText({ bookSourceUrl: 'https://b.example', message: '404' }), 'https://b.example：404')
  assert.equal(searchErrorItemText({ sourceUrl: 'https://c.example' }), 'https://c.example：未知错误')
  assert.equal(searchErrorItemText({}), '未知来源：未知错误')
})

test('searchCoverGlyph:首字与回退', () => {
  assert.equal(searchCoverGlyph({ name: '三体' }), '三')
  assert.equal(searchCoverGlyph({ name: '' }), '书')
  assert.equal(searchCoverGlyph(null), '书')
})

test('searchBookMeta2/searchBookSourceLabel/searchBookAriaLabel', () => {
  assert.equal(searchBookMeta2({ author: '刘慈欣', kind: '科幻' }), '刘慈欣 · 科幻')
  assert.equal(searchBookMeta2({}), '未知作者 · 小说')
  assert.equal(searchBookSourceLabel({ sourceCount: 3, originName: '站内源', origin: 'o1' }), '3 个来源 · 站内源')
  assert.equal(searchBookSourceLabel({ origin: 'o1' }), 'o1')
  assert.equal(searchBookSourceLabel({}), '')
  // aria-label 含书名、作者、来源。
  const label = searchBookAriaLabel({ name: '三体', author: '刘慈欣', sourceCount: 2, originName: '站内源' })
  assert.ok(label.includes('三体'))
  assert.ok(label.includes('刘慈欣'))
  assert.ok(label.includes('站内源'))
  assert.ok(label.includes('2 个来源'))
  // 无来源时不含空尾。
  const plain = searchBookAriaLabel({ name: '球状闪电', author: '刘慈欣' })
  assert.equal(plain, '球状闪电、刘慈欣')
})

test('searchResultRows:堆叠/计数/封面/endY', () => {
  const r = searchResultRows({ width: 700, startY: 100, count: 3 })
  assert.equal(r.rows.length, 3)
  assert.equal(r.rows[0].rect.y, 100)
  assert.equal(r.rows[1].rect.y, 100 + SEARCH_RESULT_ROW_HEIGHT + 8)
  assert.equal(r.rows[2].rect.y, 100 + 2 * (SEARCH_RESULT_ROW_HEIGHT + 8))
  assert.equal(r.endY, 100 + 3 * SEARCH_RESULT_ROW_HEIGHT + 2 * 8)
  for (const row of r.rows) {
    assert.equal(row.rect.width, 700)
    assert.ok(row.cover.x >= row.rect.x)
    assert.ok(row.cover.y >= row.rect.y)
    assert.ok(row.cover.y + row.cover.height <= row.rect.y + row.rect.height + 0.001)
    assert.ok(row.cover.width < row.rect.width)
  }
  assert.equal(searchResultRows({ width: 700, startY: 0, count: 0 }).rows.length, 0)
  assert.equal(searchResultRows({ width: 700, startY: 0, count: 0 }).endY, 0)
})

test('searchResultRows:x 原点平移(#t208a-fix:结果行须按 homeContent.left 平移)', () => {
  // desktop 1280×800:main.x(208) + (main.width-contentWidth)/2 = 354(computeGpuAppShellLayout 口径)。
  const cx = 354
  const r = searchResultRows({ width: 780, startY: 0, count: 4, x: cx })
  assert.equal(r.rows.length, 4)
  for (const row of r.rows) {
    assert.equal(row.rect.x, cx) // 行左缘 = 内容列左缘
    assert.equal(row.cover.x, cx + 12) // 封面在行内缩进 12
    assert.equal(row.textX, cx + 80) // 文本区 = 封面右缘 + 12
    assert.ok(row.textX + row.textWidth <= row.rect.x + row.rect.width, '文本区不得越出行(留 20 右箭头)')
  }
  // 缺省 x = 0:与旧相对坐标行为完全一致(回归守卫)。
  const rel = searchResultRows({ width: 780, startY: 0, count: 2 })
  assert.equal(rel.rows[0].rect.x, 0)
  assert.equal(rel.rows[0].cover.x, 12)
  assert.equal(rel.rows[0].textX, 80)
})

// ---- #194/t208c:buildSearchView 宿主接线纯函数 ----

test('buildSearchView:null 入参 → 全字段 undefined、scopeOptions 不派生(缺省安全)', () => {
  const v = buildSearchView(null)
  assert.equal(v.key, undefined)
  assert.equal(v.searching, undefined)
  assert.equal(v.books, undefined)
  assert.equal(v.scope, undefined)
  assert.equal(v.scopeOptions, undefined)
  // 归一函数消费不炸(场景挂载路径)。
  const n = normalizeSearchView(v)
  assert.equal(n.key, '')
  assert.deepEqual(n.scopeOptions, [])
})

test('buildSearchView:字段 1:1 映射(旧 refs/computed 口径)', () => {
  const books = [{ name: '测试书', bookUrl: 'https://a.test/book/1' }]
  const errors = [{ sourceName: '源A', bookSourceUrl: 'https://a.test' }]
  const v = buildSearchView({
    key: '测试',
    searching: true,
    searchFinished: false,
    failure: '中断原因',
    job: { doneSources: 1, totalSources: 2, bookCount: 3, failures: [] },
    progressText: '已搜 1/2 源、已得 3 本、失败 0 源',
    books,
    errors,
    failuresOpen: true,
    skipped: [{ sourceName: '跳过源' }],
    scope: 'group:文学',
    exact: true,
    history: ['测试', '旧词'],
    retryableCount: 2,
    scopeGroups: ['文学'],
    scopeSources: [{ bookSourceUrl: 'https://a.test', bookSourceName: '源A' }],
    enabledSourceCount: 5,
    sourceNames: { 'https://a.test': '源A' },
  })
  assert.equal(v.key, '测试')
  assert.equal(v.searching, true)
  assert.equal(v.searchFinished, false)
  assert.equal(v.failure, '中断原因')
  assert.deepEqual(v.job, { doneSources: 1, totalSources: 2, bookCount: 3, failures: [] })
  assert.equal(v.progressText, '已搜 1/2 源、已得 3 本、失败 0 源')
  assert.equal(v.books, books)
  assert.equal(v.errors, errors)
  assert.equal(v.failuresOpen, true)
  assert.deepEqual(v.skipped, [{ sourceName: '跳过源' }])
  assert.equal(v.scope, 'group:文学')
  assert.equal(v.exact, true)
  assert.deepEqual(v.history, ['测试', '旧词'])
  assert.equal(v.retryableCount, 2)
  assert.equal(v.enabledSourceCount, 5)
  assert.deepEqual(v.sourceNames, { 'https://a.test': '源A' })
})

test('buildSearchView:scopeOptions 缺省时按 scopeGroups/scopeSources 派生(旧 select 拍平口径)', () => {
  const v = buildSearchView({
    scopeGroups: ['文学', '技术'],
    scopeSources: [
      { bookSourceUrl: 'https://a.test', bookSourceName: '源A' },
      { bookSourceUrl: 'https://b.test' },
    ],
  })
  assert.deepEqual(v.scopeOptions, [
    { value: '', label: '全部启用源' },
    { value: 'group:文学', label: '分组：文学' },
    { value: 'group:技术', label: '分组：技术' },
    { value: 'source:https://a.test', label: '书源：源A' },
    { value: 'source:https://b.test', label: '书源：https://b.test' },
  ])
})

test('buildSearchView:显式 scopeOptions 优先于派生', () => {
  const explicit = [{ value: '', label: '自定义' }]
  const v = buildSearchView({ scopeOptions: explicit, scopeGroups: ['文学'] })
  assert.equal(v.scopeOptions, explicit)
})

test('buildSearchView:groups/sources 全缺省时 scopeOptions 保持 undefined', () => {
  const v = buildSearchView({ key: '词' })
  assert.equal(v.scopeOptions, undefined)
  assert.equal(v.key, '词')
})
