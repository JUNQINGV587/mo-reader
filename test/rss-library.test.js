import assert from 'node:assert/strict'
import test from 'node:test'

const lib = await import('../dist/core/rss/library.js')

function article(overrides = {}) {
  return {
    id: 'a1',
    title: '标题',
    link: 'https://example.com/1',
    date: '2026-01-01T00:00:00Z',
    summary: '摘要',
    author: '',
    image: '',
    read: false,
    favorite: false,
    content: '',
    contentFetchedAt: '',
    ...overrides,
  }
}

test('合并刷新结果时保留已读、收藏与正文缓存', () => {
  const existing = [
    article({ id: 'old', read: true, favorite: true, content: '旧正文', contentFetchedAt: '2026-01-02' }),
  ]
  const incoming = [
    { title: '新标题', link: 'https://example.com/1', date: '2026-01-03', summary: '', author: '', image: '' },
  ]
  const merged = lib.mergeRssArticles(existing, incoming, () => 'generated')
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 'old')
  assert.equal(merged[0].title, '新标题')
  assert.equal(merged[0].summary, '摘要')
  assert.equal(merged[0].read, true)
  assert.equal(merged[0].favorite, true)
  assert.equal(merged[0].content, '旧正文')
})

test('筛选与排序：未读优先、最早在前、收藏与搜索', () => {
  const list = [
    article({ id: '1', title: '甲', date: '2026-01-01', read: true, favorite: true }),
    article({ id: '2', title: '乙', date: '2026-01-03', read: false }),
    article({ id: '3', title: '丙', date: '2026-01-02', read: false }),
  ]
  assert.deepEqual(lib.filterRssArticles(list, { sort: 'oldest' }).map((item) => item.id), ['1', '3', '2'])
  assert.deepEqual(lib.filterRssArticles(list, { sort: 'newest' }).map((item) => item.id), ['2', '3', '1'])
  assert.deepEqual(lib.filterRssArticles(list, { filter: 'unread', sort: 'unread' }).map((item) => item.id), ['2', '3'])
  assert.deepEqual(lib.filterRssArticles(list, { filter: 'favorite' }).map((item) => item.id), ['1'])
  assert.deepEqual(lib.filterRssArticles(list, { query: '丙' }).map((item) => item.id), ['3'])
})

test('分组名去空、截断并按中文排序', () => {
  assert.equal(lib.normalizeRssGroup('  技术  '), '技术')
  assert.equal(lib.normalizeRssGroup('x'.repeat(60)).length, lib.RSS_GROUP_NAME_MAX)
  assert.equal(lib.normalizeRssGroup(null), '')
  assert.deepEqual(lib.rssGroups([{ sourceGroup: '阅读' }, { sourceGroup: '技术' }, { sourceGroup: ' ' }]), ['技术', '阅读'])
})
