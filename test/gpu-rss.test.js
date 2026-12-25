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
 * - rssModalFieldGate:editor > article > import > null;
 * - #t210b 宿主接线:buildRssView(缺省安全/字段映射/幂等)、parseRssPayload/decodeRss*
 *   payload 解码、RSS_ACTION_PAYLOAD_KIND(30 动作 payload 形状表)。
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
  buildRssView,
  rssShellArticle,
  // #t210b-fix 壳侧语义节点空名兜底(红阶段先引用,助手实现在 bindings 追加)
  rssArticleDateText,
  rssArticleMetaText,
  rssMainTitleText,
  parseRssPayload,
  decodeRssValue,
  decodeRssId,
  decodeRssGroup,
  decodeRssGroupDraft,
  decodeRssFilePayload,
  RSS_ACTION_PAYLOAD_KIND,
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

// ---------------------------------------------------------------------------
// #t210b 宿主接线:buildRssView + payload 解码(App.vue rssBindingsInput/runRssAction 同源契约)
// ---------------------------------------------------------------------------

test('buildRssView:缺省安全——null/undefined/非对象入参给全缺省归一视图', () => {
  const v = buildRssView(null)
  assert.deepEqual(v.sources, [])
  assert.equal(v.activeSourceId, null)
  assert.deepEqual(v.articles, [])
  assert.equal(v.feedTitle, '')
  assert.equal(v.group, '')
  assert.equal(v.query, '')
  assert.equal(v.sourceSort, RSS_SOURCE_SORT_FALLBACK)
  assert.equal(v.filter, RSS_FILTER_FALLBACK)
  assert.equal(v.sort, RSS_SORT_FALLBACK)
  assert.equal(v.groupPanelOpen, false)
  assert.deepEqual(v.groupDrafts, {})
  assert.deepEqual(v.importSheet, { open: false, text: '', message: '' })
  assert.deepEqual(v.articleSheet, { open: false, loading: false, error: '', article: null })
  assert.equal(v.editor, null)
  assert.equal(v.message, '')
  assert.equal(v.busy, false)
  // 幂等:产物是 normalizeRssView 的不动点;undefined/非对象入参同结果。
  assert.deepEqual(v, normalizeRssView(v))
  assert.deepEqual(buildRssView(undefined), v)
  assert.deepEqual(buildRssView('nope'), v)
})

test('buildRssView:字段映射——sources 原样透传;articles 经 rssShellArticle 归一(date 优先/publishedAt 回退)', () => {
  const sources = sampleSources()
  // a1=后端契约口径(RssArticle.date);a2=E2E mock 口径(publishedAt,无 date)。
  const articles = [
    { id: 'a1', title: '一', link: 'https://e2e.rss.test/a1', date: '2026-12-14', summary: 's1', author: '甲', read: false, favorite: false, content: 'c1' },
    { id: 'a2', title: '二', link: 'https://e2e.rss.test/a2', publishedAt: '2026-12-13', read: true },
  ]
  const v = buildRssView({
    sources,
    activeSourceId: 's1',
    articles,
    feedTitle: '科幻 feed',
    group: '科幻',
    query: '星',
    sourceSort: 'unread',
    filter: 'unread',
    sort: 'oldest',
    groupPanelOpen: true,
    groupDrafts: { 科幻: '草稿' },
    importSheet: { open: true, text: 'json', message: 'm' },
    articleSheet: { open: true, loading: true, error: 'e', article: articles[0] },
    editor: { id: 's1', sourceName: '科幻世界', sourceGroup: '科幻', sourceUrl: 'https://a.example/rss', enabled: true },
    message: 'msg',
    busy: true,
  })
  assert.deepEqual(v.sources, sources, 'sources 不预过滤/不归一,原样透传')
  assert.equal(v.activeSourceId, 's1')
  assert.deepEqual(v.articles, [
    { id: 'a1', title: '一', link: 'https://e2e.rss.test/a1', date: '2026-12-14', summary: 's1', author: '甲', read: false, favorite: false, content: 'c1' },
    { id: 'a2', title: '二', link: 'https://e2e.rss.test/a2', date: '2026-12-13', summary: '', author: '', read: true, favorite: false, content: '' },
  ], 'articles 归一:date 优先、publishedAt 回退、缺省字段补空;不重复过滤(两篇都在)')
  assert.equal(v.feedTitle, '科幻 feed')
  assert.equal(v.group, '科幻')
  assert.equal(v.query, '星')
  assert.equal(v.sourceSort, 'unread')
  assert.equal(v.filter, 'unread')
  assert.equal(v.sort, 'oldest')
  assert.equal(v.groupPanelOpen, true)
  assert.deepEqual(v.groupDrafts, { 科幻: '草稿' })
  assert.deepEqual(v.importSheet, { open: true, text: 'json', message: 'm' })
  assert.deepEqual(v.articleSheet, { open: true, loading: true, error: 'e', article: v.articles[0] }, '弹层文章同口径归一')
  assert.deepEqual(v.editor, { id: 's1', sourceName: '科幻世界', sourceGroup: '科幻', sourceUrl: 'https://a.example/rss', enabled: true, error: '' })
  assert.equal(v.message, 'msg')
  assert.equal(v.busy, true)
  assert.deepEqual(v, normalizeRssView(v))
  // 非数组 sources/articles → [];activeSourceId 空串 → null(normalize 口径)。
  const bad = buildRssView({ sources: 'nope', articles: 42, activeSourceId: '' })
  assert.deepEqual(bad.sources, [])
  assert.deepEqual(bad.articles, [])
  assert.equal(bad.activeSourceId, null)
})

test('parseRssPayload:只认 JSON 对象;非法输入安全空对象', () => {
  assert.deepEqual(parseRssPayload('{"a":1}'), { a: 1 })
  assert.deepEqual(parseRssPayload(''), {})
  assert.deepEqual(parseRssPayload(null), {})
  assert.deepEqual(parseRssPayload(undefined), {})
  assert.deepEqual(parseRssPayload('nope'), {})
  assert.deepEqual(parseRssPayload('[1,2]'), {}, '数组不是对象')
  assert.deepEqual(parseRssPayload('null'), {})
  assert.deepEqual(parseRssPayload('"str"'), {})
  assert.deepEqual(parseRssPayload('123'), {})
})

test('decodeRssValue/decodeRssId/decodeRssGroup:文本/id/分组解码(非法安全忽略)', () => {
  assert.equal(decodeRssValue(rssValuePayload('星')), '星')
  assert.equal(decodeRssValue('{"value":5}'), null, '非字符串值忽略')
  assert.equal(decodeRssValue('{"other":1}'), null)
  assert.equal(decodeRssValue(null), null)
  assert.equal(decodeRssId(rssRowPayload('s1')), 's1')
  assert.equal(decodeRssId(rssRowPayload('')), null, '空 id 忽略')
  assert.equal(decodeRssId('{"id":5}'), null)
  assert.equal(decodeRssId(null), null)
  // 分组选择/改名:字符串即采('' 合法=全部/未分组口径,与 rssGroupSelectPayload 构造器一致)。
  assert.equal(decodeRssGroup(rssGroupSelectPayload('')), '')
  assert.equal(decodeRssGroup(rssGroupRenamePayload('科幻')), '科幻')
  assert.equal(decodeRssGroup('{"group":5}'), null)
  assert.equal(decodeRssGroup(null), null)
})

test('decodeRssGroupDraft/decodeRssFilePayload:双字段 payload(缺字段 → null)', () => {
  assert.deepEqual(decodeRssGroupDraft(rssGroupDraftPayload('科幻', '草稿')), { group: '科幻', value: '草稿' })
  assert.equal(decodeRssGroupDraft('{"group":"科幻"}'), null, '缺 value')
  assert.equal(decodeRssGroupDraft('{"value":"草稿"}'), null, '缺 group')
  assert.equal(decodeRssGroupDraft('{"group":5,"value":"草稿"}'), null)
  assert.equal(decodeRssGroupDraft(null), null)
  assert.deepEqual(decodeRssFilePayload('{"name":"sub.json","text":"[]"}'), { name: 'sub.json', text: '[]' })
  assert.equal(decodeRssFilePayload('{"name":"","text":"[]"}'), null, '空 name 忽略')
  assert.equal(decodeRssFilePayload('{"name":"sub.json"}'), null, '缺 text')
  assert.equal(decodeRssFilePayload('{"text":"[]"}'), null, '缺 name')
  assert.equal(decodeRssFilePayload(null), null)
})

test('RSS_ACTION_PAYLOAD_KIND:30 动作各就其 payload 形状(与壳 emit 点逐一对照)', () => {
  const kinds = RSS_ACTION_PAYLOAD_KIND
  assert.equal(Object.keys(kinds).length, 30)
  // value 类(文本/枚举字段,合法值由宿主分派再校验)。
  for (const a of ['rss-search', 'rss-source-sort', 'rss-filter', 'rss-sort',
    'rss-import-text', 'rss-edit-name', 'rss-edit-group', 'rss-edit-url']) {
    assert.equal(kinds[a], 'value', `${a} 应为 value`)
  }
  // group 类({group};rss-group-select 的 '' 合法)。
  assert.equal(kinds['rss-group-select'], 'group')
  assert.equal(kinds['rss-group-rename'], 'group')
  // group-draft 类({group,value})。
  assert.equal(kinds['rss-group-draft'], 'group-draft')
  // row 类({id})。
  for (const a of ['rss-open-source', 'rss-toggle-enabled', 'rss-edit-open',
    'rss-remove', 'rss-article-open', 'rss-article-favorite']) {
    assert.equal(kinds[a], 'row', `${a} 应为 row`)
  }
  // file 类({name,text};壳读文件内容后上抛)。
  assert.equal(kinds['rss-import-file'], 'file')
  // 纯动作(无 payload)。
  for (const a of ['rss-refresh-all', 'rss-group-toggle', 'rss-open-import', 'rss-import-close',
    'rss-mark-all-read', 'rss-article-close', 'rss-article-retry', 'rss-import-submit',
    'rss-edit-enabled', 'rss-edit-save', 'rss-edit-cancel', 'rss-placeholder-import']) {
    assert.equal(kinds[a], 'none', `${a} 应为 none`)
  }
})

// ---------------------------------------------------------------------------
// #t210b rssShellArticle:文章口径归一(后端 date / E2E mock publishedAt)
// 壳语义节点以 date 文本作节点名(gpu-app-shell.ts rss-article-date-* 与弹层
// rss-article-meta);空 name 会中断整批 upsert(ui-semantic.ts 校验),故宿主
// 侧统一口径:date 优先、publishedAt 回退、双缺不造日期。
// ---------------------------------------------------------------------------

test('rssShellArticle:date 优先、publishedAt 回退、双缺不造日期', () => {
  assert.equal(rssShellArticle({ id: 'a', date: '2026-01-01', publishedAt: '2020-01-01' }).date, '2026-01-01', 'date 优先')
  assert.equal(rssShellArticle({ id: 'a', publishedAt: '2026-12-13', read: true }).date, '2026-12-13', '无 date 回退 publishedAt')
  assert.equal(rssShellArticle({ id: 'a', read: true }).date, '', '双缺不造日期(保持空,由壳侧口径处理)')
  assert.equal(rssShellArticle({ id: 'a', date: '' , publishedAt: '' }).date, '', '空串同缺省')
})

test('rssShellArticle:缺省安全——非对象入参给全空契约字段,不抛', () => {
  const empty = { id: '', title: '', link: '', date: '', summary: '', author: '', read: false, favorite: false, content: '' }
  assert.deepEqual(rssShellArticle(null), empty)
  assert.deepEqual(rssShellArticle(undefined), empty)
  assert.deepEqual(rssShellArticle('nope'), empty)
  assert.deepEqual(rssShellArticle(42), empty)
})

test('rssShellArticle:只留契约字段;read/favorite 严格 true;未知字段(image/contentFetchedAt)不进壳', () => {
  const out = rssShellArticle({
    id: 'a1', title: '一', link: 'l', date: '2026-12-14', summary: 's', author: '甲',
    read: true, favorite: 'yes', image: 'img.png', contentFetchedAt: 'x', extra: 1,
  })
  assert.deepEqual(out, { id: 'a1', title: '一', link: 'l', date: '2026-12-14', summary: 's', author: '甲', read: true, favorite: false, content: '' },
    'favorite 非 true 一律 false;契约外字段丢弃')
  assert.equal(rssShellArticle({ read: 1 }).read, false, 'read 非 true 一律 false')
})

test('buildRssView:articleSheet.article 同口径归一;null 文章保持 null', () => {
  const v = buildRssView({ articleSheet: { open: true, article: { id: 'a2', publishedAt: '2026-12-13' } } })
  assert.equal(v.articleSheet.article.date, '2026-12-13')
  const w = buildRssView({ articleSheet: { open: true, article: null } })
  assert.equal(w.articleSheet.article, null)
  const u = buildRssView({})
  assert.equal(u.articleSheet.article, null)
})

// ---------------------------------------------------------------------------
// #t210b-fix 壳侧语义节点空名兜底(#210:真实订阅源无日期/无作者时,
// gpu-app-shell.ts rss 段生成空 name → SemanticRegistry.upsert 抛错,
// 该帧语义节点整批中断)。三个纯函数助手保证 name 非空:
// - rssArticleDateText(文章行 rss-article-date-* 日期文本);
// - rssArticleMetaText(文章弹层 rss-article-meta 元信息);
// - rssMainTitleText(主区 rss-main-title 标题)。
// 口径:有日期/有源名时与旧壳逐字一致(基线零变化);仅双空时兜底。
// 兜底文案约定(写死,改动需同步壳与单测):
// - 无日期:已读「无日期」,未读「无日期 · 未读」(保留「 · 未读」后缀口径);
// - 元信息双空:「无日期」;date/author 非空部分以「 · 」连接(无前导分隔符);
// - 主标题双空:「未命名订阅源」(rssFeedTitle 本身契约不变,都空仍归空串)。
// ---------------------------------------------------------------------------

test('rssArticleDateText:有日期口径逐字不变(已读=日期,未读=日期 · 未读)', () => {
  assert.equal(rssArticleDateText('2026-12-25', true), '2026-12-25', '已读只留日期')
  assert.equal(rssArticleDateText('2026-12-25', false), '2026-12-25 · 未读', '未读保留「 · 未读」后缀')
})

test('rssArticleDateText:无日期非空兜底(已读=无日期,未读=无日期 · 未读)', () => {
  assert.equal(rssArticleDateText('', true), '无日期')
  assert.equal(rssArticleDateText('', false), '无日期 · 未读')
  assert.equal(rssArticleDateText(null, true), '无日期', 'null 同空')
  assert.equal(rssArticleDateText(undefined, false), '无日期 · 未读', 'undefined 同空')
})

test('rssArticleMetaText:有 date 口径不变;date+author 以「 · 」连接', () => {
  assert.equal(rssArticleMetaText('2026-12-25', ''), '2026-12-25', '有 date 无 author=现口径')
  assert.equal(rssArticleMetaText('2026-12-25', '作者甲'), '2026-12-25 · 作者甲')
})

test('rssArticleMetaText:无 date 有 author → author(非空部分连接,无前导分隔符)', () => {
  assert.equal(rssArticleMetaText('', '作者甲'), '作者甲')
  assert.equal(rssArticleMetaText(null, '作者甲'), '作者甲')
})

test('rssArticleMetaText:双空非空兜底「无日期」', () => {
  assert.equal(rssArticleMetaText('', ''), '无日期')
  assert.equal(rssArticleMetaText(null, undefined), '无日期')
})

test('rssMainTitleText:双空兜底「未命名订阅源」;feedTitle/sourceName 口径不变', () => {
  assert.equal(rssMainTitleText('', null), '未命名订阅源', '双空兜底')
  assert.equal(rssMainTitleText('', { id: 's', sourceName: '' }), '未命名订阅源', 'sourceName 空同兜底')
  assert.equal(rssMainTitleText('Feed 名', { id: 's', sourceName: '源名' }), 'Feed 名', 'feedTitle 优先')
  assert.equal(rssMainTitleText('', { id: 's', sourceName: '源名' }), '源名', '回退 sourceName')
  assert.equal(rssMainTitleText(null, null), '未命名订阅源')
})

test('buildRssView 归一后无日期文章 + 助手仍非空(端到端兜底链)', () => {
  const v = buildRssView({
    sources: [{ id: 's1', sourceName: '源', sourceUrl: 'https://a.example/rss' }],
    activeSourceId: 's1',
    articles: [{ id: 'a1', title: '无日期文章' }],
  })
  assert.equal(v.articles[0].date, '', 'date/publishedAt 双缺 → 空串(t210b 口径)')
  const row = v.articles[0]
  assert.notEqual(rssArticleDateText(row.date, row.read === true).trim(), '', '行日期 name 非空')
  const sheet = buildRssView({ articleSheet: { open: true, article: { id: 'a2', title: 't' } } })
  const art = sheet.articleSheet.article
  assert.notEqual(rssArticleMetaText(art.date, art.author).trim(), '', '弹层元信息 name 非空')
  assert.notEqual(rssMainTitleText(v.feedTitle, null).trim(), '', '主标题 name 非空')
})
