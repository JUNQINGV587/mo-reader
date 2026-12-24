import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 详情绑定纯函数单测(#194/t207a,卡 §测试):
 * - normalizeDetailView:全字段缺省安全、null 入参、tocLoadedPages 取整下限、busyActions 数组化;
 * - detailActionBusy:全局 busy / busyActions 点名 / 空视图;
 * - detailReadStartLabel:PDF 原版口径(继续原版/原版阅读)与文本书口径(继续阅读/开始阅读);
 * - detailMeta1Label / detailMeta2Label:作者·分类缺省、来源·章数·字数拼接与缺省;
 * - detailPills:状态/已在书架/PDF 标签序列;
 * - detailFormatDuration / detailFormatStatDate:旧 App 口径(时长分档、本年/跨年日期);
 * - detailReadtimeLabel:两者皆无 → null;累计/最后阅读拼接;
 * - detailDockLabel / detailProgressText:底栏副文案与进度文本;
 * - detailTocPage:分页(20/页)、展开全部、查询过滤、当前章判定、卷行、id 缺省回退索引。
 *
 * 导入自 dist/test/gpu-detail-bindings.js(build:detail-bindings 产出,ESM)。
 */
const {
  normalizeDetailView,
  detailActionBusy,
  detailReadStartLabel,
  detailMeta1Label,
  detailMeta2Label,
  detailPills,
  detailFormatDuration,
  detailFormatStatDate,
  detailReadtimeLabel,
  detailDockLabel,
  detailProgressText,
  detailTocPage,
  DETAIL_PAGE_SIZE,
  DETAIL_TOC_SMART_FIELD,
} = await import('../dist/test/gpu-detail-bindings.js')

const NOW = new Date(2026, 11, 25, 20, 0, 0)

test('DETAIL_PAGE_SIZE / DETAIL_TOC_SMART_FIELD 常量', () => {
  assert.equal(DETAIL_PAGE_SIZE, 20)
  assert.equal(DETAIL_TOC_SMART_FIELD, 'detail-toc-smart')
})

test('normalizeDetailView:缺省安全', () => {
  const v = normalizeDetailView(null)
  assert.equal(v.phase, 'ready')
  assert.equal(v.error, '')
  assert.equal(v.book, null)
  assert.deepEqual(v.toc, [])
  assert.equal(v.tocLoadedPages, 1)
  assert.equal(v.tocExpanded, false)
  assert.equal(v.tocLoading, false)
  assert.equal(v.busy, false)
  assert.deepEqual(v.busyActions, [])
})

test('normalizeDetailView:字段归一', () => {
  const v = normalizeDetailView({
    phase: 'error',
    error: '崩了',
    tocLoadedPages: 2.7,
    tocExpanded: true,
    busyActions: 'nope',
    toc: 'nope',
  })
  assert.equal(v.phase, 'error')
  assert.equal(v.error, '崩了')
  assert.equal(v.tocLoadedPages, 2)
  assert.equal(v.tocExpanded, true)
  assert.deepEqual(v.busyActions, [])
  assert.deepEqual(v.toc, [])
  const v2 = normalizeDetailView({ tocLoadedPages: 0 })
  assert.equal(v2.tocLoadedPages, 1)
})

test('detailActionBusy:全局/点名/空', () => {
  assert.equal(detailActionBusy(null, 'read-start'), false)
  assert.equal(detailActionBusy({ busy: true }, 'read-start'), true)
  assert.equal(detailActionBusy({ busyActions: ['cache-book'] }, 'cache-book'), true)
  assert.equal(detailActionBusy({ busyActions: ['cache-book'] }, 'read-start'), false)
})

test('detailReadStartLabel:四种口径', () => {
  assert.equal(detailReadStartLabel({ name: 'x', isPdfReadable: true, hasPdfProgress: true }), '继续原版')
  assert.equal(detailReadStartLabel({ name: 'x', isPdfReadable: true }), '原版阅读')
  assert.equal(detailReadStartLabel({ name: 'x', progress: { percent: 42 } }), '继续阅读')
  assert.equal(detailReadStartLabel({ name: 'x' }), '开始阅读')
})

test('detailMeta1Label:作者·分类与缺省', () => {
  assert.equal(detailMeta1Label({ name: 'x', author: '刘慈欣', category: '科幻' }), '刘慈欣 · 科幻')
  assert.equal(detailMeta1Label({ name: 'x' }), '未知作者 · 小说')
})

test('detailMeta2Label:来源·章数·字数', () => {
  assert.equal(
    detailMeta2Label({ name: 'x', originName: '站内源', chapterCount: 25, wordCount: '约 51 万字' }),
    '站内源 · 25 章 · 约 51 万字',
  )
  assert.equal(detailMeta2Label({ name: 'x' }), '— · … 章')
  assert.equal(detailMeta2Label({ name: 'x', originName: '本地', chapterCount: 3 }), '本地 · 3 章')
})

test('detailPills:序列与条件', () => {
  assert.deepEqual(detailPills({ name: 'x', statusLabel: '完结', inShelf: true, isPdf: true }), [
    { id: 'detail-status-tag', text: '完结' },
    { id: 'detail-in-shelf', text: '已在书架' },
    { id: 'pdf-tag', text: 'PDF · 原版' },
  ])
  assert.deepEqual(detailPills({ name: 'x' }), [])
  assert.deepEqual(detailPills({ name: 'x', inShelf: true }), [{ id: 'detail-in-shelf', text: '已在书架' }])
})

test('detailFormatDuration:分档', () => {
  assert.equal(detailFormatDuration(0), '0 分')
  assert.equal(detailFormatDuration(-5), '0 分')
  assert.equal(detailFormatDuration(30_000), '<1 分')
  assert.equal(detailFormatDuration(5 * 60_000), '5 分')
  assert.equal(detailFormatDuration(3_720_000), '1 小时 2 分')
  assert.equal(detailFormatDuration(7_200_000), '2 小时')
})

test('detailFormatStatDate:本年/跨年/无效', () => {
  assert.equal(detailFormatStatDate(Date.parse('2026-12-23T21:00:00+08:00'), NOW.getTime()), '12月23日')
  assert.equal(detailFormatStatDate(Date.parse('2025-06-01T12:00:00+08:00'), NOW.getTime()), '2025年6月1日')
  assert.equal(detailFormatStatDate(undefined), '—')
  assert.equal(detailFormatStatDate('not-a-date'), '—')
})

test('detailReadtimeLabel:拼接与缺省', () => {
  assert.equal(detailReadtimeLabel({ name: 'x' }), null)
  assert.equal(detailReadtimeLabel({ name: 'x', readMs: 0 }), null)
  assert.match(detailReadtimeLabel({ name: 'x', readMs: 3_720_000 }), /^累计 1 小时 2 分$/)
  assert.match(detailReadtimeLabel({ name: 'x', lastReadLabel: '昨天' }), /^最后阅读 昨天$/)
  const both = detailReadtimeLabel({ name: 'x', readMs: 3_720_000, lastReadLabel: '昨天' })
  assert.equal(both, '累计 1 小时 2 分 · 最后阅读 昨天')
})

test('detailDockLabel / detailProgressText', () => {
  assert.equal(detailDockLabel({ name: 'x' }), '还没开始')
  assert.equal(detailDockLabel({ name: 'x', progress: { percent: 42, chapterIndex: 11 } }), '第 12 章 · 已读 42%')
  assert.equal(detailProgressText({ name: 'x' }), null)
  assert.equal(detailProgressText({ name: 'x', progress: { percent: 42, chapterTitle: '第 11 章' } }), '已读 42% · 第 11 章')
  assert.equal(detailProgressText({ name: 'x', progress: { chapterIndex: 3 } }), '已读 0% · 第 4 章')
  assert.equal(detailProgressText({ name: 'x', progress: {} }), '已读 0% · 第 1 章')
})

test('detailTocPage:分页/展开/过滤/当前章', () => {
  const chapters = [
    { id: 'vol-1', title: '第一卷', isVolume: true },
    ...Array.from({ length: 13 }, (_, i) => ({ id: `ch-${i + 1}`, title: `第 ${i + 1} 章` })),
    { id: 'vol-2', title: '第二卷', isVolume: true },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `ch-${i + 14}`, title: `第 ${i + 14} 章` })),
  ]
  // 第 1 页:20 行(含 2 卷),hasMore
  const p1 = detailTocPage({ chapters, loadedPages: 1, currentIndex: 11 })
  assert.equal(p1.total, 27)
  assert.equal(p1.rows.length, 20)
  assert.equal(p1.shown, 20)
  assert.equal(p1.hasMore, true)
  assert.equal(p1.rows[0].isVolume, true)
  assert.equal(p1.rows[0].key, 'vol-1')
  assert.equal(p1.rows[1].key, 'ch-1')
  const cur = p1.rows.find((r) => r.current)
  assert.ok(cur)
  assert.equal(cur.key, 'ch-11')
  assert.equal(cur.index, 11)
  // 卷行永不 current
  assert.equal(p1.rows[0].current, false)
  // 展开全部(旧 DOM 口径:行数不变仍 loadedPages×20;「加载更多」才递增页数)
  const all = detailTocPage({ chapters, expanded: true })
  assert.equal(all.rows.length, 20)
  assert.equal(all.hasMore, true)
  const all2 = detailTocPage({ chapters, expanded: true, loadedPages: 2 })
  assert.equal(all2.rows.length, 27)
  assert.equal(all2.hasMore, false)
  // 查询过滤(标题子串)
  const q = detailTocPage({ chapters, query: '第 1 章', expanded: true })
  assert.equal(q.rows.length, 1)
  assert.equal(q.rows[0].key, 'ch-1')
  assert.equal(q.total, 27)
  // id 缺省回退索引
  const noId = detailTocPage({ chapters: [{ title: '甲' }, { title: '乙' }] })
  assert.equal(noId.rows[1].key, '1')
  // 空目录
  const empty = detailTocPage({ chapters: [] })
  assert.equal(empty.total, 0)
  assert.equal(empty.rows.length, 0)
  assert.equal(empty.hasMore, false)
})
