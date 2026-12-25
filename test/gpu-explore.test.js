import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 发现页绑定纯函数单测(#194/t208b,卡 §测试):
 * - 字段常量:EXPLORE_QUERY_FIELD/UNGROUPED_SOURCE_GROUP/EXPLORE_CHIPS_VISIBLE;
 * - normalizeExploreView:全字段缺省安全、null 入参、groups/active/sources 归一;
 * - exploreSectionsOf:按 bookSourceGroup 分组、空白 →「未分组」且移末尾、组内保序;
 * - exploreFilterSections:源名/分类名小写子串、trim、去空 section、空 query 原样;
 * - exploreTotalSources:「共 N 个源」求和口径;
 * - 文案逐字对齐旧口径(副标/计数/标题/最新章全角冒号/状态面板文案);
 * - exploreVisibleCategories/exploreMoreLabel:前 8/展开/更多 n-8/收起;
 * - exploreIsActiveCategory:sourceUrl+url 双匹配;
 * - exploreHasLoadError/exploreMainBranch:分支①独立 + 分支链顺序;
 * - exploreBookRows:行堆叠/封面在行内/endY;x 原点平移(#t208a-fix 同根因);
 * - hitTestControls:发现页 home 控件命中(滚动平移/主区裁剪)。
 *
 * 导入自 dist/test/gpu-explore-bindings.js(build:explore-bindings 产出,ESM);
 * hitTestControls 导入自 dist/test/gpu-app-shell.js(build:app-shell 产出)。
 */
const {
  EXPLORE_QUERY_FIELD,
  UNGROUPED_SOURCE_GROUP,
  EXPLORE_CHIPS_VISIBLE,
  normalizeExploreView,
  exploreSectionsOf,
  exploreFilterSections,
  exploreTotalSources,
  exploreSubtitle,
  exploreCountLabel,
  exploreSectionCountLabel,
  exploreSourceTitle,
  exploreGroupName,
  exploreVisibleCategories,
  exploreMoreLabel,
  exploreIsActiveCategory,
  exploreRefreshLabel,
  exploreRetryLabel,
  exploreEmptyRetryLabel,
  exploreLoadMoreLabel,
  exploreBooksSubLabel,
  exploreBookMeta,
  exploreBookLastLabel,
  exploreBookSourceLabel,
  exploreBookAriaLabel,
  exploreCoverGlyph,
  exploreNoCategoryText,
  EXPLORE_LOAD_ERROR_TITLE,
  EXPLORE_EMPTY_TITLE,
  EXPLORE_EMPTY_MESSAGE,
  EXPLORE_FILTER_EMPTY_TITLE,
  EXPLORE_FILTER_EMPTY_MESSAGE,
  EXPLORE_BOOKS_ERROR_TITLE,
  EXPLORE_BOOKS_EMPTY_TITLE,
  EXPLORE_BOOKS_EMPTY_MESSAGE,
  exploreHasLoadError,
  exploreMainBranch,
  exploreBookRows,
  EXPLORE_BOOK_ROW_HEIGHT,
  EXPLORE_BOOK_ROW_GAP,
  EXPLORE_BOOK_COVER_WIDTH,
  buildExploreView,
} = await import('../dist/test/gpu-explore-bindings.js')

const shellMod = await import('../dist/test/gpu-app-shell.js')

// ---------------------------------------------------------------------------
// 夹具(旧 DOM 口径:3 分组 5 源,其中 B 源 10 分类、D 源错误、E 源无分类)
// ---------------------------------------------------------------------------

const group = (name, url, bookSourceGroup, categories = [], error = '') => ({
  source: { bookSourceUrl: url, bookSourceName: name, bookSourceGroup },
  categories,
  error,
})

const cats = (n, prefix = 'c') =>
  Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i + 1}`, url: `https://cat.example/${prefix}${i + 1}` }))

const fixtureGroups = () => [
  group('源 A', 'https://a.example', '科幻', cats(3, 'a')),
  group('源 B', 'https://b.example', '科幻', cats(10, 'b')),
  group('源 C', 'https://c.example', '文学', cats(2, 'c')),
  group('源 D', 'https://d.example', '文学', [], '源 D：网络错误'),
  group('源 E', 'https://e.example', '', []),
]

test('字段常量', () => {
  assert.equal(EXPLORE_QUERY_FIELD, 'explore-query')
  assert.equal(UNGROUPED_SOURCE_GROUP, '未分组')
  assert.equal(EXPLORE_CHIPS_VISIBLE, 8)
})

test('normalizeExploreView:缺省安全(null 入参)', () => {
  const v = normalizeExploreView(null)
  assert.deepEqual(v.sources, [])
  assert.equal(v.loading, false)
  assert.deepEqual(v.groups, [])
  assert.equal(v.active, null)
  assert.deepEqual(v.books, [])
  assert.equal(v.page, 0)
  assert.equal(v.hasMore, false)
  assert.equal(v.busy, false)
  assert.equal(v.error, '')
  assert.equal(v.query, '')
  assert.deepEqual(v.expanded, [])
})

test('normalizeExploreView:非法类型归一', () => {
  const v = normalizeExploreView({
    sources: [null, { bookSourceUrl: 42 }, { bookSourceUrl: 'https://a.example' }],
    loading: 'yes',
    groups: [null, { source: null, categories: null, error: 7 }],
    active: 'nope',
    books: [null, { name: 'x' }],
    page: -3,
    hasMore: 1,
    busy: undefined,
    error: 5,
    query: 9,
    expanded: ['https://a.example', 7, null],
  })
  assert.equal(v.sources.length, 1)
  assert.equal(v.sources[0].bookSourceUrl, 'https://a.example')
  assert.equal(v.loading, false)
  assert.equal(v.groups.length, 1)
  assert.deepEqual(v.groups[0].source, { bookSourceUrl: '' })
  assert.deepEqual(v.groups[0].categories, [])
  assert.equal(v.groups[0].error, '')
  assert.equal(v.active, null)
  assert.equal(v.books.length, 1)
  assert.equal(v.page, 0)
  assert.equal(v.hasMore, false)
  assert.equal(v.busy, false)
  assert.equal(v.error, '')
  assert.equal(v.query, '')
  assert.deepEqual(v.expanded, ['https://a.example'])
})

test('normalizeExploreView:active 归一(字段转字符串)', () => {
  const v = normalizeExploreView({
    active: { sourceUrl: 'https://a.example', sourceName: '源 A', name: 42, url: 'https://cat.example/c1' },
  })
  assert.deepEqual(v.active, {
    sourceUrl: 'https://a.example',
    sourceName: '源 A',
    name: '42',
    url: 'https://cat.example/c1',
  })
})

test('exploreSectionsOf:按分组聚合、空白 →「未分组」且移末尾、组内保序', () => {
  const sections = exploreSectionsOf(fixtureGroups())
  assert.deepEqual(
    sections.map((s) => s.name),
    ['科幻', '文学', '未分组'],
  )
  assert.deepEqual(
    sections.map((s) => s.items.map((g) => g.source.bookSourceName)),
    [
      ['源 A', '源 B'],
      ['源 C', '源 D'],
      ['源 E'],
    ],
  )
  assert.deepEqual(exploreSectionsOf(null), [])
  assert.deepEqual(exploreSectionsOf([]), [])
})

test('exploreSectionsOf:分组 trim 后同名合并', () => {
  const sections = exploreSectionsOf([
    group('A', 'https://a.example', '科幻'),
    group('B', 'https://b.example', ' 科幻 '),
    group('C', 'https://c.example', '  '),
  ])
  assert.deepEqual(
    sections.map((s) => s.name),
    ['科幻', '未分组'],
  )
  assert.equal(sections[0].items.length, 2)
  assert.equal(sections[1].items.length, 1)
})

test('exploreFilterSections:源名/分类名小写子串、trim、去空 section', () => {
  const sections = exploreSectionsOf(fixtureGroups())
  // 空 query → 原样。
  assert.equal(exploreFilterSections(sections, '').length, 3)
  assert.equal(exploreFilterSections(sections, '   ').length, 3)
  // 源名命中(小写子串;「站内源 A」含「源 a」)。
  assert.deepEqual(
    exploreFilterSections(sections, '源 A').map((s) => s.name),
    ['科幻'],
  )
  // 分类名命中:「b1」只有源 B(科幻组);「c1」只有源 C(文学组)。
  assert.deepEqual(
    exploreFilterSections(sections, 'b1').map((s) => s.name),
    ['科幻'],
  )
  assert.deepEqual(
    exploreFilterSections(sections, 'C1').map((s) => s.name),
    ['文学'],
  )
  // 分组名(bookSourceGroup)不参与过滤(旧口径只查源名/分类名)。
  assert.deepEqual(exploreFilterSections(sections, '科幻'), [])
  // 大小写不敏感。
  assert.equal(exploreFilterSections(sections, 'A1').length, 1)
  // 无命中 → 空数组。
  assert.deepEqual(exploreFilterSections(sections, '不存在的词'), [])
  // 命中后去空 section:「源 C」只留文学组。
  const c = exploreFilterSections(sections, '源 C')
  assert.deepEqual(
    c.map((s) => s.name),
    ['文学'],
  )
  assert.deepEqual(
    c[0].items.map((g) => g.source.bookSourceName),
    ['源 C'],
  )
})

test('exploreTotalSources:「共 N 个源」求和(过滤后)', () => {
  const sections = exploreSectionsOf(fixtureGroups())
  assert.equal(exploreTotalSources(sections), 5)
  // 「b1」只命中源 B → 1;「源 」(带空格)命中「站内源 A~E」全部 5 个。
  assert.equal(exploreTotalSources(exploreFilterSections(sections, 'b1')), 1)
  assert.equal(exploreTotalSources(exploreFilterSections(sections, '源 ')), 5)
  assert.equal(exploreTotalSources(null), 0)
})

test('页头/计数文案逐字', () => {
  assert.equal(exploreSubtitle(5), '5 个书源可发现')
  assert.equal(exploreCountLabel(5), '共 5 个源')
  assert.equal(exploreSectionCountLabel(2), '2 个源')
})

test('卡标题/分组名:bookSourceName||bookSourceUrl、bookSourceGroup||未分组', () => {
  assert.equal(exploreSourceTitle(group('源 A', 'https://a.example', '科幻')), '源 A')
  assert.equal(exploreSourceTitle(group('', 'https://a.example', '科幻')), 'https://a.example')
  assert.equal(exploreGroupName(group('源 A', 'https://a.example', '科幻')), '科幻')
  assert.equal(exploreGroupName(group('源 E', 'https://e.example', '')), '未分组')
  // 旧口径 || 不 trim:空白原样显示(仅空串/undefined →「未分组」)。
  assert.equal(exploreGroupName(group('源 E', 'https://e.example', '   ')), '   ')
})

test('exploreVisibleCategories:前 8 / 展开全部 / 不改动原数组', () => {
  const g = group('源 B', 'https://b.example', '科幻', cats(10))
  assert.equal(exploreVisibleCategories(g, false).length, 8)
  assert.equal(exploreVisibleCategories(g, true).length, 10)
  const vis = exploreVisibleCategories(g, false)
  vis.push({ name: 'x', url: 'x' })
  assert.equal(g.categories.length, 10, '返回值应是副本')
  assert.deepEqual(exploreVisibleCategories(null, false), [])
})

test('exploreMoreLabel:≤8 → null;>8 → 更多 n-8 / 收起', () => {
  assert.equal(exploreMoreLabel(group('A', 'https://a.example', '', cats(8)), false), null)
  assert.equal(exploreMoreLabel(group('A', 'https://a.example', '', cats(8)), true), null)
  assert.equal(exploreMoreLabel(group('A', 'https://a.example', '', cats(10)), false), '更多 2')
  assert.equal(exploreMoreLabel(group('A', 'https://a.example', '', cats(10)), true), '收起')
  assert.equal(exploreMoreLabel(null, false), null)
})

test('exploreIsActiveCategory:sourceUrl+url 双匹配', () => {
  const g = group('源 A', 'https://a.example', '科幻', cats(1))
  const c = g.categories[0]
  assert.equal(exploreIsActiveCategory({ sourceUrl: 'https://a.example', name: 'c1', url: c.url }, g, c), true)
  assert.equal(exploreIsActiveCategory({ sourceUrl: 'https://other.example', name: 'c1', url: c.url }, g, c), false)
  assert.equal(exploreIsActiveCategory({ sourceUrl: 'https://a.example', name: 'c1', url: 'https://other' }, g, c), false)
  assert.equal(exploreIsActiveCategory(null, g, c), false)
})

test('按钮文案逐字(刷新/重试/空态重试/加载更多)', () => {
  assert.equal(exploreRefreshLabel(false), '刷新分类')
  assert.equal(exploreRefreshLabel(true), '加载中…')
  assert.equal(exploreRetryLabel(false), '重试')
  assert.equal(exploreRetryLabel(true), '重试中…')
  assert.equal(exploreEmptyRetryLabel(false), '重新检查')
  assert.equal(exploreEmptyRetryLabel(true), '重试中…')
  assert.equal(exploreLoadMoreLabel(false), '加载更多')
  assert.equal(exploreLoadMoreLabel(true), '加载中…')
})

test('结果书目文案逐字(副标/元信息/最新章全角冒号/来源/aria/封面首字)', () => {
  assert.equal(exploreBooksSubLabel(4, 0), '4 本')
  assert.equal(exploreBooksSubLabel(4, 1), '4 本 · 第 1 页')
  assert.equal(exploreBooksSubLabel(0, 2), '0 本 · 第 2 页')
  const book = { name: '三体', author: '刘慈欣', kind: '小说', origin: 'https://a.example', lastChapter: '第 10 章' }
  assert.equal(exploreBookMeta(book), '刘慈欣 · 小说')
  assert.equal(exploreBookMeta({ name: 'x' }), '未知作者 · 小说')
  assert.equal(exploreBookLastLabel(book), '最新：第 10 章')
  assert.equal(exploreBookLastLabel({ name: 'x' }), '')
  assert.equal(exploreBookLastLabel({ name: 'x', lastChapter: '' }), '')
  assert.equal(exploreBookSourceLabel(book), 'https://a.example')
  assert.equal(exploreBookSourceLabel({ origin: 'o', originName: '站内源' }), '站内源')
  assert.equal(exploreBookAriaLabel(book), '三体、刘慈欣、https://a.example')
  assert.equal(exploreBookAriaLabel({ name: 'x' }), 'x、未知作者')
  assert.equal(exploreCoverGlyph(book), '三')
  assert.equal(exploreCoverGlyph({}), '书')
})

test('状态面板文案逐字(全角标点)', () => {
  assert.equal(exploreNoCategoryText, '这个源没有分类')
  assert.equal(EXPLORE_LOAD_ERROR_TITLE, '发现加载失败')
  assert.equal(EXPLORE_EMPTY_TITLE, '还没有可发现的源')
  assert.equal(EXPLORE_EMPTY_MESSAGE, '书源开启「发现」并填写发现地址后，这里就能按分类找书。')
  assert.equal(EXPLORE_FILTER_EMPTY_TITLE, '没有匹配的书源')
  assert.equal(EXPLORE_FILTER_EMPTY_MESSAGE, '换个关键词，或清空筛选看看全部分类。')
  assert.equal(EXPLORE_BOOKS_ERROR_TITLE, '书目加载失败')
  assert.equal(EXPLORE_BOOKS_EMPTY_TITLE, '这个分类暂时没有书')
  assert.equal(EXPLORE_BOOKS_EMPTY_MESSAGE, '换个分类，或稍后再试。')
})

test('exploreHasLoadError:分支①(error && sources>0 && !active)', () => {
  assert.equal(exploreHasLoadError({ error: 'boom', sources: [{ bookSourceUrl: 'a' }] }), true)
  assert.equal(exploreHasLoadError({ error: 'boom', sources: [{ bookSourceUrl: 'a' }], active: { sourceUrl: 'a', name: 'n', url: 'u' } }), false)
  assert.equal(exploreHasLoadError({ error: 'boom', sources: [] }), false)
  assert.equal(exploreHasLoadError({ error: '', sources: [{ bookSourceUrl: 'a' }] }), false)
  assert.equal(exploreHasLoadError(null), false)
})

test('exploreMainBranch:分支链顺序(loading > error-empty > no-sources > list > results)', () => {
  assert.equal(exploreMainBranch({ loading: true, groups: [], sources: [{ bookSourceUrl: 'a' }] }), 'loading')
  // loading 但 groups 已有 → 不进 loading 分支。
  assert.equal(
    exploreMainBranch({ loading: true, groups: [{ source: { bookSourceUrl: 'a' }, categories: [], error: '' }], sources: [{ bookSourceUrl: 'a' }] }),
    'list',
  )
  assert.equal(exploreMainBranch({ sources: [], error: 'boom' }), 'error-empty')
  assert.equal(exploreMainBranch({ sources: [] }), 'no-sources')
  assert.equal(exploreMainBranch({ sources: [{ bookSourceUrl: 'a' }], active: null }), 'list')
  assert.equal(
    exploreMainBranch({ sources: [{ bookSourceUrl: 'a' }], active: { sourceUrl: 'a', name: 'n', url: 'u' } }),
    'results',
  )
  assert.equal(exploreMainBranch(null), 'no-sources')
})

test('exploreBookRows:行堆叠/封面在行内/endY/常量', () => {
  assert.equal(EXPLORE_BOOK_ROW_HEIGHT, 88)
  assert.equal(EXPLORE_BOOK_ROW_GAP, 8)
  assert.equal(EXPLORE_BOOK_COVER_WIDTH, 56)
  const { rows, endY } = exploreBookRows({ width: 700, startY: 100, count: 3 })
  assert.equal(rows.length, 3)
  assert.equal(rows[0].rect.y, 100)
  assert.equal(rows[1].rect.y, 100 + 88 + 8)
  assert.equal(rows[2].rect.y, 100 + 2 * (88 + 8))
  assert.equal(endY, 100 + 3 * 88 + 2 * 8)
  const r = rows[0]
  assert.equal(r.rect.height, 88)
  assert.equal(r.cover.width, 56)
  assert.equal(r.cover.height, 80)
  assert.equal(r.cover.x, r.rect.x + 12)
  assert.equal(r.cover.y, r.rect.y + 4) // (88-80)/2 = 4
  assert.equal(r.textX, r.rect.x + 80)
  assert.equal(r.textWidth, 700 - 12 - 56 - 12 - 20)
  const zero = exploreBookRows({ width: 700, startY: 50, count: 0 })
  assert.deepEqual(zero.rows, [])
  assert.equal(zero.endY, 50)
})

test('exploreBookRows:x 原点平移(#t208a-fix:rect/cover/textX 随 originX)', () => {
  const cx = 354 // desktop 1280×800 内容列左缘
  const { rows } = exploreBookRows({ width: 780, startY: 0, count: 2, x: cx })
  assert.equal(rows[0].rect.x, cx)
  assert.equal(rows[0].cover.x, cx + 12)
  assert.equal(rows[0].textX, cx + 80)
  const zero = exploreBookRows({ width: 780, startY: 0, count: 1 })
  assert.equal(zero.rows[0].rect.x, 0, '缺省原点 0')
})

test('hitTestControls:发现页 home 控件命中(滚动平移/主区裁剪)', () => {
  assert.equal(typeof shellMod.hitTestControls, 'function', 'hitTestControls 应导出(单测 seam)')
  // main 区(1280×800 side nav:main.x=208, y=55)。
  const main = { x: 208, y: 55, width: 1072, height: 685 }
  const controls = [
    { id: 'explore-chip-0-0', region: 'home', rect: { x: 354, y: 300, width: 96, height: 32 } },
    { id: 'explore-book-0', region: 'home', rect: { x: 354, y: 400, width: 780, height: 88 } },
  ]
  // 未滚动:chip 中心命中。
  assert.equal(shellMod.hitTestControls(controls, main, 0, 402, 316)?.id, 'explore-chip-0-0')
  // 滚动 200:chip 视觉 y=100,命中点随平移。
  assert.equal(shellMod.hitTestControls(controls, main, 200, 402, 116)?.id, 'explore-chip-0-0')
  // 滚出主区上方 → 不命中。
  assert.equal(shellMod.hitTestControls(controls, main, 400, 402, 316), null)
  // 结果行命中。
  assert.equal(shellMod.hitTestControls(controls, main, 0, 400, 444)?.id, 'explore-book-0')
  // main=null → 永不命中。
  assert.equal(shellMod.hitTestControls(controls, null, 0, 402, 316), null)
})

// ---- #194/t208c:buildExploreView 宿主接线纯函数 ----

test('buildExploreView:null 入参 → 全字段 undefined、active 归 null(缺省安全)', () => {
  const v = buildExploreView(null)
  assert.equal(v.sources, undefined)
  assert.equal(v.loading, undefined)
  assert.equal(v.books, undefined)
  assert.equal(v.active, null)
  assert.equal(v.query, undefined)
  // 归一函数消费不炸(场景挂载路径)。
  const n = normalizeExploreView(v)
  assert.deepEqual(n.sources, [])
  assert.equal(n.active, null)
})

test('buildExploreView:字段 1:1 映射(旧 refs 口径)', () => {
  const sources = [{ bookSourceUrl: 'https://a.test', bookSourceName: '源A' }]
  const groups = [{ source: sources[0], categories: [{ name: '玄幻', url: 'https://a.test/cat/1' }], error: '' }]
  const active = { sourceUrl: 'https://a.test', sourceName: '源A', name: '玄幻', url: 'https://a.test/cat/1' }
  const books = [{ name: '测试书', bookUrl: 'https://a.test/book/1', lastChapter: '第 1 章' }]
  const v = buildExploreView({
    sources,
    loading: true,
    groups,
    active,
    books,
    page: 2,
    hasMore: true,
    busy: true,
    error: '错误文案',
    query: '玄幻',
    expanded: ['https://a.test'],
  })
  assert.equal(v.sources, sources)
  assert.equal(v.loading, true)
  assert.equal(v.groups, groups)
  assert.equal(v.active, active)
  assert.equal(v.books, books)
  assert.equal(v.page, 2)
  assert.equal(v.hasMore, true)
  assert.equal(v.busy, true)
  assert.equal(v.error, '错误文案')
  assert.equal(v.query, '玄幻')
  assert.deepEqual(v.expanded, ['https://a.test'])
})

test('buildExploreView:active 缺省归 null(未选分类口径)', () => {
  const v = buildExploreView({ query: '词' })
  assert.equal(v.active, null)
  assert.equal(v.query, '词')
})
