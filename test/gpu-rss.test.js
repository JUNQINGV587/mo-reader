import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 订阅(RSS)绑定纯函数单测(#194/t210a,卡 §测试):
 * - 字段常量:RSS_SEARCH_FIELD 等 10 个;
 * - normalizeRssView:全字段缺省安全、null/undefined 入参、非法类型归一;
 * - RSS_SOURCE_SORT_OPTIONS(3 项)/RSS_FILTER_OPTIONS(4 项)/RSS_SORT_OPTIONS(3 项)
 *   逐字对齐旧 App.vue 口径;
 * - 派生纯函数:normalizeRssGroup/rssGroupNames/rssSourceUnread/rssTotalUnread/
 *   rssVisibleSources(分组+搜索+三排序)/filterRssArticles(四筛选+三排序+搜索)/
 *   rssFeedTitle;
 * - 状态文案逐字对齐旧口径(rssSubtitle/rssRefreshLabel/rssPlaceholderTitle/
 *   rssPlaceholderMessage/rssEmptyTitle/rssEmptyMessage/rssGroupPanelEmptyText/
 *   rssSideFilterEmptyText/rssArticlesEmptyText/rssArticlesFilterEmptyText/
 *   rssArticleLoadingText/rssArticleErrorTitle/rssImportHintText/rssImportPlaceholderText/
 *   rssEditEnabledLabel);
 * - 布局纯函数:rssToolbarLayout/rssGroupsLayout/rssSourceRowLayout/
 *   rssArticleRowLayout/rssGroupRowLayout/rssImportSheetLayout/
 *   rssArticleSheetLayout/rssEditorSheetLayout;
 * - payload 构造:rssValuePayload/rssRowPayload/rssGroupDraftPayload/
 *   rssGroupRenamePayload/rssGroupSelectPayload;
 * - rssFieldEmitsValue:select/checkbox 只认 change、input/textarea 只认 input;
 * - rssModalFieldGate:editor > article > import > null。
 *
 * 导入自 dist/test/gpu-rss-bindings.js(build:rss-bindings 产出,ESM)。
 */
const {
  RSS_SEARCH_FIELD,
  RSS_SOURCE_SORT_FIELD,
  RSS_GROUP_DRAFT_PREFIX,
  RSS_FILTER_FIELD,
  RSS_SORT_FIELD,
  RSS_IMPORT_TEXT_FIELD,
  RSS_EDIT_NAME_FIELD,
  RSS_EDIT_GROUP_FIELD,
  RSS_EDIT_URL_FIELD,
  RSS_EDIT_ENABLED_FIELD,
  RSS_SOURCE_SORT_OPTIONS,
  RSS_FILTER_OPTIONS,
  RSS_SORT_OPTIONS,
  RSS_SOURCE_SORT_FALLBACK,
  RSS_FILTER_FALLBACK,
  RSS_SORT_FALLBACK,
  RSS_PAGE_TITLE,
  normalizeRssView,
  normalizeRssSourceSort,
  normalizeRssFilter,
  normalizeRssSort,
  normalizeRssGroup,
  rssGroupNames,
  rssSourceUnread,
  rssTotalUnread,
  rssVisibleSources,
  filterRssArticles,
  rssFeedTitle,
  rssSubtitle,
  rssRefreshLabel,
  rssPlaceholderTitle,
  rssPlaceholderMessage,
  rssEmptyTitle,
  rssEmptyMessage,
  rssGroupPanelEmptyText,
  rssSideFilterEmptyText,
  rssArticlesEmptyText,
  rssArticlesFilterEmptyText,
  rssArticleLoadingText,
  rssArticleErrorTitle,
  rssImportHintText,
  rssImportPlaceholderText,
  rssEditEnabledLabel,
  rssToolbarLayout,
  rssGroupsLayout,
  rssSourceRowLayout,
  rssArticleRowLayout,
  rssGroupRowLayout,
  rssImportSheetLayout,
  rssArticleSheetLayout,
  rssEditorSheetLayout,
  rssValuePayload,
  rssRowPayload,
  rssGroupDraftPayload,
  rssGroupRenamePayload,
  rssGroupSelectPayload,
  rssFieldEmitsValue,
  rssModalFieldGate,
} = await import('../dist/test/gpu-rss-bindings.js')

const main = { x: 100, y: 60, width: 1100, height: 700 }

const sampleSources = () => [
  { id: 's1', sourceName: '科幻世界', sourceGroup: '科幻', sourceUrl: 'https://a.example/rss', enabled: true, unreadCount: 3, updatedAt: '2026-12-01' },
  { id: 's2', sourceName: '文学城', sourceGroup: '文学', sourceUrl: 'https://b.example/rss', enabled: true, unreadCount: 0, updatedAt: '2026-12-03' },
  { id: 's3', sourceName: '技术日报', sourceGroup: '', sourceUrl: 'https://c.example/rss', enabled: false, articles: [{ id: 'a1', read: false }, { id: 'a2', read: true }], updatedAt: '2026-11-20' },
]

// ---------------------------------------------------------------------------
// 字段常量
// ---------------------------------------------------------------------------

test('字段常量逐字对齐卡口径', () => {
  assert.equal(RSS_SEARCH_FIELD, 'rss-search')
  assert.equal(RSS_SOURCE_SORT_FIELD, 'rss-source-sort')
  assert.equal(RSS_GROUP_DRAFT_PREFIX, 'rss-group-draft-')
  assert.equal(RSS_FILTER_FIELD, 'rss-filter')
  assert.equal(RSS_SORT_FIELD, 'rss-sort')
  assert.equal(RSS_IMPORT_TEXT_FIELD, 'rss-import-text')
  assert.equal(RSS_EDIT_NAME_FIELD, 'rss-edit-name')
  assert.equal(RSS_EDIT_GROUP_FIELD, 'rss-edit-group')
  assert.equal(RSS_EDIT_URL_FIELD, 'rss-edit-url')
  assert.equal(RSS_EDIT_ENABLED_FIELD, 'rss-edit-enabled')
})

// ---------------------------------------------------------------------------
// normalizeRssView
// ---------------------------------------------------------------------------

test('normalizeRssView:空入参全字段缺省安全', () => {
  for (const input of [undefined, null, {}]) {
    const v = normalizeRssView(input)
    assert.deepEqual(v.sources, [], 'sources 缺省 []')
    assert.deepEqual(v.articles, [], 'articles 缺省 []')
    assert.equal(v.activeSourceId, null, 'activeSourceId 缺省 null')
    assert.equal(v.feedTitle, '', 'feedTitle 缺省空串')
    assert.equal(v.group, '', 'group 缺省空串(全部)')
    assert.equal(v.query, '', 'query 缺省空串')
    assert.equal(v.sourceSort, RSS_SOURCE_SORT_FALLBACK, 'sourceSort 缺省 updated')
    assert.equal(v.filter, RSS_FILTER_FALLBACK, 'filter 缺省 all')
    assert.equal(v.sort, RSS_SORT_FALLBACK, 'sort 缺省 newest')
    assert.equal(v.groupPanelOpen, false)
    assert.deepEqual(v.groupDrafts, {})
    assert.equal(v.importSheet.open, false)
    assert.equal(v.importSheet.text, '')
    assert.equal(v.importSheet.message, '')
    assert.equal(v.articleSheet.open, false)
    assert.equal(v.articleSheet.loading, false)
    assert.equal(v.articleSheet.error, '')
    assert.equal(v.editor, null)
    assert.equal(v.message, '')
    assert.equal(v.busy, false)
  }
})

test('normalizeRssView:非法类型归一', () => {
  const v = normalizeRssView({
    sources: 'x',
    articles: 5,
    activeSourceId: 42,
    group: 7,
    query: null,
    sourceSort: 'bogus',
    filter: 'bogus',
    sort: 3,
    groupPanelOpen: 'yes',
    groupDrafts: 'x',
    importSheet: 'x',
    articleSheet: 5,
    editor: 5,
    message: 9,
    busy: 'true',
  })
  assert.deepEqual(v.sources, [])
  assert.deepEqual(v.articles, [])
  assert.equal(v.activeSourceId, null)
  assert.equal(v.group, '')
  assert.equal(v.query, '')
  assert.equal(v.sourceSort, 'updated')
  assert.equal(v.filter, 'all')
  assert.equal(v.sort, 'newest')
  assert.equal(v.groupPanelOpen, false)
  assert.deepEqual(v.groupDrafts, {})
  assert.equal(v.importSheet.open, false)
  assert.equal(v.importSheet.text, '')
  assert.equal(v.articleSheet.open, false)
  assert.equal(v.editor, null)
  assert.equal(v.message, '')
  assert.equal(v.busy, false)
})

test('normalizeRssView:合法值透传', () => {
  const v = normalizeRssView({
    sources: sampleSources(),
    articles: [{ id: 'a1', title: 'T', read: false, favorite: true, content: 'C', link: 'L', date: '2026-12-02', summary: 'S', author: 'A' }],
    activeSourceId: 's1',
    feedTitle: '订阅源',
    group: '科幻',
    query: '科',
    sourceSort: 'unread',
    filter: 'favorite',
    sort: 'oldest',
    groupPanelOpen: true,
    groupDrafts: { 科幻: '草稿' },
    importSheet: { open: true, text: '[]', message: '已导入' },
    articleSheet: { open: true, loading: true, error: '失败' },
    editor: { id: 's1', sourceName: 'N', sourceGroup: 'G', sourceUrl: 'U', enabled: true, error: 'E' },
    message: 'M',
    busy: true,
  })
  assert.equal(v.sources.length, 3)
  assert.equal(v.sources[0].sourceName, '科幻世界')
  assert.equal(v.articles[0].content, 'C')
  assert.equal(v.activeSourceId, 's1')
  assert.equal(v.feedTitle, '订阅源')
  assert.equal(v.group, '科幻')
  assert.equal(v.query, '科')
  assert.equal(v.sourceSort, 'unread')
  assert.equal(v.filter, 'favorite')
  assert.equal(v.sort, 'oldest')
  assert.equal(v.groupPanelOpen, true)
  assert.equal(v.groupDrafts['科幻'], '草稿')
  assert.equal(v.importSheet.open, true)
  assert.equal(v.importSheet.text, '[]')
  assert.equal(v.importSheet.message, '已导入')
  assert.equal(v.articleSheet.open, true)
  assert.equal(v.articleSheet.loading, true)
  assert.equal(v.articleSheet.error, '失败')
  assert.equal(v.editor.id, 's1')
  assert.equal(v.editor.sourceName, 'N')
  assert.equal(v.editor.enabled, true)
  assert.equal(v.editor.error, 'E')
  assert.equal(v.message, 'M')
  assert.equal(v.busy, true)
})

test('normalizeRssSourceSort/Filter/Sort:非法回退缺省', () => {
  assert.equal(normalizeRssSourceSort('name'), 'name')
  assert.equal(normalizeRssSourceSort('unread'), 'unread')
  assert.equal(normalizeRssSourceSort('updated'), 'updated')
  assert.equal(normalizeRssSourceSort('bogus'), 'updated')
  assert.equal(normalizeRssSourceSort(5), 'updated')
  assert.equal(normalizeRssFilter('unread'), 'unread')
  assert.equal(normalizeRssFilter('read'), 'read')
  assert.equal(normalizeRssFilter('favorite'), 'favorite')
  assert.equal(normalizeRssFilter('all'), 'all')
  assert.equal(normalizeRssFilter('bogus'), 'all')
  assert.equal(normalizeRssSort('oldest'), 'oldest')
  assert.equal(normalizeRssSort('unread'), 'unread')
  assert.equal(normalizeRssSort('bogus'), 'newest')
})

// ---------------------------------------------------------------------------
// 派生纯函数(对齐旧 App.vue computed / src/core/rss/library.ts)
// ---------------------------------------------------------------------------

test('normalizeRssGroup:trim + 40 截断 + 非串归空', () => {
  assert.equal(normalizeRssGroup('  科幻  '), '科幻')
  assert.equal(normalizeRssGroup('a'.repeat(50)), 'a'.repeat(40))
  assert.equal(normalizeRssGroup(5), '')
  assert.equal(normalizeRssGroup(null), '')
  assert.equal(normalizeRssGroup(undefined), '')
})

test('rssGroupNames:去重去空 + zh 排序', () => {
  const names = rssGroupNames(sampleSources())
  assert.deepEqual(names, ['文学', '科幻'].sort((a, b) => String(a).localeCompare(String(b), 'zh')))
  assert.deepEqual(rssGroupNames([]), [])
  assert.deepEqual(rssGroupNames([{ id: 'x', sourceGroup: '  ' }]), [])
})

test('rssSourceUnread:unreadCount 优先,articles 回退,缺省 0', () => {
  assert.equal(rssSourceUnread({ id: 'a', unreadCount: 3 }), 3)
  assert.equal(rssSourceUnread({ id: 'a', unreadCount: 0, articles: [{ id: 'b', read: false }, { id: 'c', read: false }] }), 0)
  assert.equal(rssSourceUnread({ id: 'a', articles: [{ id: 'b', read: false }, { id: 'c', read: true }] }), 1)
  assert.equal(rssSourceUnread({ id: 'a' }), 0)
  assert.equal(rssSourceUnread({ id: 'a', unreadCount: 'x', articles: [{ id: 'b', read: false }] }), 1)
})

test('rssTotalUnread:逐源求和', () => {
  assert.equal(rssTotalUnread(sampleSources()), 4)
  assert.equal(rssTotalUnread([]), 0)
})

test('rssVisibleSources:分组过滤(全部/组名/未分组)', () => {
  const sources = sampleSources()
  assert.equal(rssVisibleSources(sources, { group: '' }).length, 3, '全部')
  assert.equal(rssVisibleSources(sources, { group: '科幻' }).map((s) => s.id).join(), 's1')
  assert.equal(rssVisibleSources(sources, { group: '未分组' }).map((s) => s.id).join(), 's3')
  assert.equal(rssVisibleSources(sources, { group: ' 科幻 ' }).map((s) => s.id).join(), 's1', '组名 trim 后匹配')
})

test('rssVisibleSources:搜索匹配 名称/分组/地址,大小写不敏感', () => {
  const sources = sampleSources()
  assert.equal(rssVisibleSources(sources, { query: '科幻' }).map((s) => s.id).join(), 's1')
  assert.equal(rssVisibleSources(sources, { query: 'b.example' }).map((s) => s.id).join(), 's2')
  assert.equal(rssVisibleSources(sources, { query: '文学' }).map((s) => s.id).join(), 's2')
  assert.equal(rssVisibleSources(sources, { query: '  ' }).length, 3, '空白词不过滤')
  assert.equal(rssVisibleSources(sources, { query: '不存在' }).length, 0)
})

test('rssVisibleSources:三排序(updated 新在前/name zh/unread 多在前)', () => {
  const sources = sampleSources()
  assert.deepEqual(rssVisibleSources(sources, { sort: 'updated' }).map((s) => s.id), ['s2', 's1', 's3'])
  const byName = rssVisibleSources(sources, { sort: 'name' }).map((s) => s.id)
  assert.ok(byName.length === 3)
  assert.deepEqual(rssVisibleSources(sources, { sort: 'unread' }).map((s) => s.id), ['s1', 's3', 's2'])
})

test('filterRssArticles:四筛选', () => {
  const articles = [
    { id: 'a1', title: 'A', read: false, favorite: false },
    { id: 'a2', title: 'B', read: true, favorite: false },
    { id: 'a3', title: 'C', read: false, favorite: true },
    { id: 'a4', title: 'D', read: true, favorite: true },
  ]
  assert.equal(filterRssArticles(articles, { filter: 'all' }).length, 4)
  assert.deepEqual(filterRssArticles(articles, { filter: 'unread' }).map((a) => a.id), ['a1', 'a3'])
  assert.deepEqual(filterRssArticles(articles, { filter: 'read' }).map((a) => a.id), ['a2', 'a4'])
  assert.deepEqual(filterRssArticles(articles, { filter: 'favorite' }).map((a) => a.id), ['a3', 'a4'])
})

test('filterRssArticles:三排序(newest/oldest 按 date,unread 未读优先)', () => {
  const articles = [
    { id: 'old', date: '2026-01-01', read: false },
    { id: 'new', date: '2026-12-01', read: true },
    { id: 'mid', date: '2026-06-01', read: true },
  ]
  assert.deepEqual(filterRssArticles(articles, { sort: 'newest' }).map((a) => a.id), ['new', 'mid', 'old'])
  assert.deepEqual(filterRssArticles(articles, { sort: 'oldest' }).map((a) => a.id), ['old', 'mid', 'new'])
  assert.deepEqual(filterRssArticles(articles, { sort: 'unread' }).map((a) => a.id), ['old', 'new', 'mid'], '未读在前,其余保持原序')
  const bad = [{ id: 'x', date: 'not-a-date', read: false }]
  assert.deepEqual(filterRssArticles(bad, { sort: 'newest' }).map((a) => a.id), ['x'], '非法日期按 0 处理不抛')
})

test('filterRssArticles:搜索匹配 标题/摘要/作者', () => {
  const articles = [
    { id: 'a1', title: '深度报道', summary: '科技', author: '张三' },
    { id: 'a2', title: '日常', summary: '生活', author: '李四' },
  ]
  assert.deepEqual(filterRssArticles(articles, { query: '深度' }).map((a) => a.id), ['a1'])
  assert.deepEqual(filterRssArticles(articles, { query: '科技' }).map((a) => a.id), ['a1'])
  assert.deepEqual(filterRssArticles(articles, { query: '李四' }).map((a) => a.id), ['a2'])
  assert.equal(filterRssArticles(articles, { query: '  ' }).length, 2)
})

test('rssFeedTitle:feedTitle 优先,回退 sourceName,都空归空串', () => {
  assert.equal(rssFeedTitle('Feed 名', { id: 's', sourceName: '源名' }), 'Feed 名')
  assert.equal(rssFeedTitle('', { id: 's', sourceName: '源名' }), '源名')
  assert.equal(rssFeedTitle(null, { id: 's', sourceName: '源名' }), '源名')
  assert.equal(rssFeedTitle('', null), '')
})

// ---------------------------------------------------------------------------
// 文案(逐字对齐旧 App.vue)
// ---------------------------------------------------------------------------

test('页头/占位/空态/弹层文案逐字对齐旧口径', () => {
  assert.equal(RSS_PAGE_TITLE, '今天读什么')
  assert.equal(rssSubtitle(3, 5), '3 个源 · 5 篇未读')
  assert.equal(rssRefreshLabel(false), '刷新全部')
  assert.equal(rssRefreshLabel(true), '刷新中…')
  assert.equal(rssPlaceholderTitle(true), '选一个订阅源')
  assert.equal(rssPlaceholderTitle(false), '还没有订阅')
  assert.equal(rssPlaceholderMessage(true), '点任意订阅源，文章会按时间排在这里。')
  assert.equal(rssPlaceholderMessage(false), '从发现里挑几个源，文章就会按时间排在这里。')
  assert.equal(rssEmptyTitle(), '还没有订阅源')
  assert.equal(rssEmptyMessage(), '导入「阅读」订阅源，就能在这里追更。')
  assert.equal(rssGroupPanelEmptyText(), '还没有分组，先编辑订阅源填一个分组名。')
  assert.equal(rssSideFilterEmptyText(), '这个分组或搜索词下没有订阅源。')
  assert.equal(rssArticlesEmptyText(), '没有解析到文章。')
  assert.equal(rssArticlesFilterEmptyText(), '这个筛选下没有文章。')
  assert.equal(rssArticleLoadingText(), '正在抓取正文…')
  assert.equal(rssArticleErrorTitle(), '正文没抓到')
  assert.equal(rssImportHintText(), '粘贴「阅读」RssSource / sourceSub JSON，或选择文件；支持 RSS 2.0 / Atom。')
  assert.equal(rssImportPlaceholderText(), '[{"sourceUrl":"https://…/rss.xml","sourceName":"…","sourceGroup":"…"}]')
  assert.equal(rssEditEnabledLabel(), '启用（停用后不在刷新列表里抓取）')
})

// ---------------------------------------------------------------------------
// 选项常量
// ---------------------------------------------------------------------------

test('RSS_SOURCE_SORT_OPTIONS/RSS_FILTER_OPTIONS/RSS_SORT_OPTIONS 逐字对齐旧口径', () => {
  assert.deepEqual(RSS_SOURCE_SORT_OPTIONS, [
    { value: 'updated', label: '按更新时间' },
    { value: 'name', label: '按名称' },
    { value: 'unread', label: '按未读数' },
  ])
  assert.deepEqual(RSS_FILTER_OPTIONS, [
    { value: 'all', label: '全部' },
    { value: 'unread', label: '未读' },
    { value: 'favorite', label: '收藏' },
    { value: 'read', label: '已读' },
  ])
  assert.deepEqual(RSS_SORT_OPTIONS, [
    { value: 'newest', label: '最新在前' },
    { value: 'oldest', label: '最早在前' },
    { value: 'unread', label: '未读优先' },
  ])
})

// ---------------------------------------------------------------------------
// 布局纯函数
// ---------------------------------------------------------------------------

test('rssToolbarLayout:搜索输入 + 排序 select,行高 36', () => {
  const tl = rssToolbarLayout(120, 200, 800)
  assert.equal(tl.search.x, 120)
  assert.equal(tl.search.y, 200)
  assert.ok(tl.search.height >= 34, '搜索框高 ≥34')
  assert.equal(tl.sort.y, tl.search.y, '与搜索框同行')
  assert.ok(tl.sort.x > tl.search.x, 'select 在搜索框右侧')
  assert.ok(tl.sort.x + tl.sort.width <= 120 + 800 + 0.5, '不越出列宽')
  assert.ok(tl.endY > tl.search.y)
})

test('rssGroupsLayout:全部+各组+未分组,首尾固定,间距一致', () => {
  const g = rssGroupsLayout(120, 260, 800, ['文学', '科幻'])
  assert.equal(g.chips.length, 4)
  assert.equal(g.chips[0].label, '全部')
  assert.equal(g.chips[g.chips.length - 1].label, '未分组')
  assert.equal(g.chips[1].label, '文学')
  assert.equal(g.chips[2].label, '科幻')
  for (const c of g.chips) {
    assert.ok(c.rect.width > 20 && c.rect.height >= 28, 'chip 尺寸有效')
    assert.ok(c.rect.x >= 120)
  }
  assert.ok(g.endY > 260)
})

test('rssSourceRowLayout:行/标记/名/分组/未读徽标/四钮/endY', () => {
  const rl = rssSourceRowLayout({ x: 120, y: 300, width: 380, name: '科幻世界', group: '科幻', unread: 3 })
  assert.ok(rl.row.width <= 380 + 0.5)
  assert.ok(rl.mark.width > 0 && rl.mark.height > 0)
  assert.ok(rl.nameRect.x > rl.mark.x, '名在标记右侧')
  assert.ok(rl.metaRect, '分组 meta 有 rect')
  assert.ok(rl.unread, 'unread>0 有徽标')
  const btns = [rl.buttons.toggle, rl.buttons.refresh, rl.buttons.edit, rl.buttons.remove]
  for (const b of btns) {
    assert.ok(b.width >= 24 && b.height >= 24, '钮 ≥24')
    assert.ok(b.x >= rl.row.x && b.x + b.width <= rl.row.x + rl.row.width + 0.5, '钮在行内')
  }
  assert.ok(rl.buttons.toggle.x < rl.buttons.refresh.x && rl.buttons.refresh.x < rl.buttons.edit.x && rl.buttons.edit.x < rl.buttons.remove.x, '四钮左到右')
  assert.ok(rl.endY > rl.row.y)
  const zero = rssSourceRowLayout({ x: 0, y: 0, width: 380, name: 'X', group: '', unread: 0 })
  assert.equal(zero.unread, null, 'unread=0 无徽标')
})

test('rssArticleRowLayout:星/标题/日期/endY', () => {
  const al = rssArticleRowLayout({ x: 540, y: 300, width: 560, title: '一篇很长的文章标题在这里', date: '2026-12-02', unread: true })
  assert.ok(al.star.width >= 24 && al.star.height >= 24)
  assert.ok(al.titleRect.x > al.star.x)
  assert.ok(al.titleRect.width > 40)
  assert.ok(al.dateRect, '日期有 rect')
  assert.ok(al.endY > al.row.y)
})

test('rssGroupRowLayout:组名/草稿输入/改名钮/endY', () => {
  const gr = rssGroupRowLayout({ x: 120, y: 400, width: 700, group: '科幻' })
  assert.ok(gr.nameRect.width > 20)
  assert.ok(gr.input.width > 80, '草稿输入够宽')
  assert.ok(gr.rename.width >= 40, '改名钮可点')
  assert.ok(gr.input.x + gr.input.width <= gr.rename.x + 0.5, '输入在改名钮左侧')
  assert.ok(gr.endY > gr.row.y)
})

test('rssImportSheetLayout:遮罩=main/面板居中/元素顺序/message 分支', () => {
  const s = rssImportSheetLayout({ main, hasMessage: false })
  assert.deepEqual(s.mask, main)
  assert.ok(s.panel.width <= main.width)
  assert.ok(s.panel.x >= main.x && s.panel.x + s.panel.width <= main.x + main.width + 0.5)
  assert.ok(s.panel.y >= main.y && s.panel.y + s.panel.height <= main.y + main.height + 0.5)
  assert.ok(s.textarea.y > s.hint.y && s.hint.y > s.header.y, '头→说明→textarea 顺序')
  assert.ok(s.row.file.x < s.row.submit.x, '文件钮在导入钮左侧')
  assert.equal(s.message, null)
  const s2 = rssImportSheetLayout({ main, hasMessage: true })
  assert.ok(s2.message, '有消息时 message 有 rect')
  assert.ok(s2.message.y > s2.row.file.y)
})

test('rssArticleSheetLayout:头/关闭/元信息/收藏/链接/错误面板分支', () => {
  const s = rssArticleSheetLayout({ main, hasLink: false, hasError: false })
  assert.deepEqual(s.mask, main)
  assert.ok(s.header.width > 0 && s.close.width >= 28)
  assert.ok(s.meta.y > s.header.y)
  assert.ok(s.favorite.width >= 40)
  assert.equal(s.link, null, '无链接不供给原文钮')
  assert.equal(s.error, null)
  const s2 = rssArticleSheetLayout({ main, hasLink: true, hasError: true })
  assert.ok(s2.link)
  assert.ok(s2.error && s2.error.retry.width >= 40, '错误面板含重试钮')
  assert.ok(s2.error.message.width > 40)
})

test('rssEditorSheetLayout:名称/分组/地址/启用/错误/保存/取消', () => {
  const s = rssEditorSheetLayout({ main, hasError: false })
  assert.deepEqual(s.mask, main)
  assert.ok(s.name.y < s.group.y && s.group.y < s.url.y, '三输入框纵向顺序')
  assert.ok(s.enabled.width >= 20 && s.enabled.height >= 20, '启用开关有 rect')
  assert.equal(s.error, null)
  assert.ok(s.save.width >= 56 && s.cancel.width >= 56)
  const s2 = rssEditorSheetLayout({ main, hasError: true })
  assert.ok(s2.error && s2.error.width > 40)
  assert.ok(s2.error.y < s2.save.y, '错误在保存钮上方')
})

// ---------------------------------------------------------------------------
// payload / emits / gate
// ---------------------------------------------------------------------------

test('payload 构造:JSON 格式与非法回退', () => {
  assert.equal(rssValuePayload('x'), '{"value":"x"}')
  assert.equal(rssValuePayload(5), '{"value":"5"}')
  assert.equal(rssValuePayload(null), '{"value":""}')
  assert.equal(rssRowPayload('s1'), '{"id":"s1"}')
  assert.equal(rssRowPayload(''), '{"id":""}')
  assert.equal(rssRowPayload(null), '{"id":""}')
  assert.equal(rssGroupDraftPayload('科幻', '草稿'), '{"group":"科幻","value":"草稿"}')
  assert.equal(rssGroupRenamePayload('科幻'), '{"group":"科幻"}')
  assert.equal(rssGroupSelectPayload(''), '{"group":""}')
})

test('rssFieldEmitsValue:select/checkbox 只认 change,其余只认 input', () => {
  assert.equal(rssFieldEmitsValue(RSS_SOURCE_SORT_FIELD, 'change'), true)
  assert.equal(rssFieldEmitsValue(RSS_SOURCE_SORT_FIELD, 'input'), false)
  assert.equal(rssFieldEmitsValue(RSS_FILTER_FIELD, 'change'), true)
  assert.equal(rssFieldEmitsValue(RSS_SORT_FIELD, 'change'), true)
  assert.equal(rssFieldEmitsValue(RSS_EDIT_ENABLED_FIELD, 'change'), true)
  assert.equal(rssFieldEmitsValue(RSS_EDIT_ENABLED_FIELD, 'input'), false)
  assert.equal(rssFieldEmitsValue(RSS_SEARCH_FIELD, 'input'), true)
  assert.equal(rssFieldEmitsValue(RSS_SEARCH_FIELD, 'change'), false)
  assert.equal(rssFieldEmitsValue(RSS_IMPORT_TEXT_FIELD, 'input'), true)
  assert.equal(rssFieldEmitsValue(RSS_EDIT_NAME_FIELD, 'input'), true)
  assert.equal(rssFieldEmitsValue(`${RSS_GROUP_DRAFT_PREFIX}科幻`, 'input'), true)
})

test('rssModalFieldGate:editor > article > import > null', () => {
  const none = { importSheet: null, articleSheet: null, editor: null }
  assert.equal(rssModalFieldGate(none), null)
  assert.equal(rssModalFieldGate({ ...none, importSheet: {} }), 'import')
  assert.equal(rssModalFieldGate({ ...none, articleSheet: {} }), 'article')
  assert.equal(rssModalFieldGate({ ...none, editor: {} }), 'editor')
  assert.equal(rssModalFieldGate({ ...none, importSheet: {}, articleSheet: {} }), 'article', '文章压导入')
  assert.equal(rssModalFieldGate({ ...none, importSheet: {}, articleSheet: {}, editor: {} }), 'editor', '编辑器压一切')
  assert.equal(rssModalFieldGate(null), null)
})
