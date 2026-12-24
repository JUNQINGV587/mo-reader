import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 书库绑定纯函数单测(#194/t206a,卡 §3.3):
 * - shelfCardProgress:localMissing/metadataOnly/无 progress/total>1 公式/total≤1 模拟/文案;
 * - shelfUpdateLabel / shelfBookTimeLabel:旧 App 口径;
 * - shelfGroupsFrom:去重 trim 保序;cycle 辅助函数;
 * - buildShelfView:phase 四态(error 优先)、tabs 计数、state/group/query 过滤、
 *   recent/name/progress 排序 + pinned 稳定置顶、continueBook 跳过不可读、
 *   inProgress 排序排除 done、stats 六字段、selected/selectedCount、过滤后空仍 ready。
 *
 * 导入自 dist/test/gpu-shelf-bindings.js(build:shelf-bindings 产出,ESM)。
 */
const {
  buildShelfView,
  shelfCardProgress,
  shelfUpdateLabel,
  shelfBookTimeLabel,
  shelfGroupsFrom,
  nextShelfSort,
  nextShelfSkin,
  cycleShelfGroup,
} = await import('../dist/test/gpu-shelf-bindings.js')

const NOW = new Date(2026, 11, 23, 20, 0, 0)

function book(overrides = {}) {
  return { id: 'x', name: '书', ...overrides }
}

function baseInput(overrides = {}) {
  return {
    books: [],
    groups: [],
    selecting: false,
    selectedIds: [],
    state: 'all',
    sort: 'recent',
    group: '',
    query: '',
    skin: 'grid',
    error: '',
    loaded: true,
    stats: null,
    now: NOW,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// shelfCardProgress:旧 App shelfProgress 口径
// ---------------------------------------------------------------------------

test('shelfCardProgress:localMissing/metadataOnly/无 progress', () => {
  assert.deepEqual(shelfCardProgress(book({ localMissing: true, progress: { chapterIndex: 3 } }), NOW), {
    percent: 0,
    text: '本地文件缺失',
  })
  assert.deepEqual(shelfCardProgress(book({ metadataOnly: true }), NOW), { percent: 0, text: '仅书目' })
  assert.equal(shelfCardProgress(book({}), NOW), null)
})

test('shelfCardProgress:total>1 用 index/(total-1),chapterTitle → 读至 X', () => {
  // 42/113 = 37.17% → 37
  assert.deepEqual(
    shelfCardProgress(book({ progress: { chapterIndex: 42, chapterTitle: '黑暗森林' }, totalChapterNum: 114 }), NOW),
    { percent: 37, text: '读至 黑暗森林' },
  )
  // 无 chapterTitle → 第 N 章
  assert.deepEqual(
    shelfCardProgress(book({ progress: { chapterIndex: 11 }, totalChapterNum: 30 }), NOW),
    { percent: 38, text: '第 12 章' },
  )
  // 越界 clamp:index>total-1 → 100
  assert.equal(shelfCardProgress(book({ progress: { chapterIndex: 200 }, totalChapterNum: 12 }), NOW).percent, 100)
})

test('shelfCardProgress:total≤1 走模拟进度;模拟 10 天×1 章 → 4/9=44%', () => {
  const start = new Date(2026, 10, 14) // 2026-11-14 → daysPassed(至 12-23)=10
  const p = shelfCardProgress(
    book({
      progress: { chapterIndex: 4 },
      totalChapterNum: 10,
      simulateEnabled: true,
      simulateStartDate: '2026-11-14',
      simulateDailyChapters: 1,
    }),
    NOW,
  )
  assert.equal(p.percent, 44)
  assert.equal(p.text, '第 5 章')
  // total=1 无模拟:count=1 → simulatedProgress=1 → 100%
  assert.equal(shelfCardProgress(book({ progress: { chapterIndex: 0 }, totalChapterNum: 1 }), NOW).percent, 100)
})

// ---------------------------------------------------------------------------
// shelfUpdateLabel / shelfBookTimeLabel
// ---------------------------------------------------------------------------

test('shelfUpdateLabel:最新章节名 > 章数 > 空串', () => {
  assert.equal(shelfUpdateLabel(book({ latestChapterTitle: '深空更新', totalChapterNum: 99 })), '更新 深空更新')
  assert.equal(shelfUpdateLabel(book({ totalChapterNum: 50 })), '更新 50 章')
  assert.equal(shelfUpdateLabel(book({})), '')
})

test('shelfBookTimeLabel:小时→时;0/无 → 空串', () => {
  assert.equal(shelfBookTimeLabel(book({ progress: { readMs: 90 * 60e3 } })), '1 时 30 分')
  assert.equal(shelfBookTimeLabel(book({ progress: { readMs: 45 * 60e3 } })), '45 分')
  assert.equal(shelfBookTimeLabel(book({})), '')
  assert.equal(shelfBookTimeLabel(book({ progress: { readMs: 0 } })), '')
})

// ---------------------------------------------------------------------------
// shelfGroupsFrom / cycle 辅助
// ---------------------------------------------------------------------------

test('shelfGroupsFrom:去重 trim 保序(bookGroups 先于 books.group)', () => {
  assert.deepEqual(
    shelfGroupsFrom([' 科幻 ', '科幻', '', '言情'], [book({ group: '科幻' }), book({ group: ' 工具 ' }), book({ group: '' })]),
    ['科幻', '言情', '工具'],
  )
  assert.deepEqual(shelfGroupsFrom([], []), [])
})

test('nextShelfSort / nextShelfSkin / cycleShelfGroup', () => {
  assert.equal(nextShelfSort('recent'), 'name')
  assert.equal(nextShelfSort('name'), 'progress')
  assert.equal(nextShelfSort('progress'), 'recent')
  assert.equal(nextShelfSkin('grid'), 'list')
  assert.equal(nextShelfSkin('list'), 'grid')
  const groups = ['科幻', '言情']
  assert.equal(cycleShelfGroup('', groups), '科幻')
  assert.equal(cycleShelfGroup('科幻', groups), '言情')
  assert.equal(cycleShelfGroup('言情', groups), '')
  assert.equal(cycleShelfGroup('', []), '')
})

// ---------------------------------------------------------------------------
// buildShelfView:phase 四态
// ---------------------------------------------------------------------------

test('buildShelfView:phase error 优先于 empty;loading;empty;ready', () => {
  assert.equal(buildShelfView(baseInput({ error: 'boom', books: [], loaded: true })).phase, 'error')
  assert.equal(buildShelfView(baseInput({ loaded: false })).phase, 'loading')
  assert.equal(buildShelfView(baseInput({ books: [] })).phase, 'empty')
  assert.equal(buildShelfView(baseInput({ books: [book()] })).phase, 'ready')
  // error 非空但 trim 后为空 → 不算 error
  assert.equal(buildShelfView(baseInput({ error: '   ', books: [book()] })).phase, 'ready')
})

// ---------------------------------------------------------------------------
// buildShelfView:tabs / 过滤 / 排序 / pinned
// ---------------------------------------------------------------------------

const FIXTURE = [
  // id, group, progress, total, lastReadAt, pinned
  book({ id: 'r1', name: 'alpha', group: '科幻', progress: { chapterIndex: 5 }, totalChapterNum: 10, lastReadAt: 300 }),
  book({ id: 'r2', name: 'beta', group: '言情', progress: { chapterIndex: 2 }, totalChapterNum: 10, lastReadAt: 100 }),
  book({ id: 'd1', name: 'gamma', group: '科幻', progress: { chapterIndex: 9 }, totalChapterNum: 10, lastReadAt: 400 }),
  book({ id: 'u1', name: 'delta', group: '工具' }),
  book({ id: 'm1', name: 'epsilon', group: '工具', localMissing: true }),
]

test('buildShelfView:tabs 计数按全部书籍(不受过滤影响)', () => {
  const v = buildShelfView(baseInput({ books: FIXTURE, state: 'reading', group: '科幻' }))
  const byId = Object.fromEntries(v.tabs.map((t) => [t.id, t]))
  assert.equal(byId.all.count, 5)
  assert.equal(byId.reading.count, 2) // r1/r2(r3 done 不计)
  assert.equal(byId.unread.count, 2) // u1/m1(无 progress)
  assert.equal(byId.done.count, 1) // d1 percent=100
  // 过滤后 books 只剩科幻在读 1 本,但 tabs 计数不变
  assert.equal(v.books.length, 1)
  assert.equal(v.books[0].id, 'r1')
})

test('buildShelfView:group/query 过滤(小写 includes name/author/group/originName)', () => {
  const books = [
    book({ id: 'q1', name: '三体', author: '刘慈欣', originName: '书源A' }),
    book({ id: 'q2', name: '其他书', author: '某作者', originName: '书源B' }),
  ]
  assert.deepEqual(buildShelfView(baseInput({ books, query: ' 三体 ' })).books.map((b) => b.id), ['q1'])
  assert.deepEqual(buildShelfView(baseInput({ books, query: '书源b' })).books.map((b) => b.id), ['q2'])
  assert.deepEqual(buildShelfView(baseInput({ books, query: '刘慈欣' })).books.map((b) => b.id), ['q1'])
  assert.equal(buildShelfView(baseInput({ books, group: '不存在' })).books.length, 0)
})

test('buildShelfView:排序 recent/name/progress + pinned 稳定置顶', () => {
  // recent:lastReadAt 降序 d1(400) r1(300) r2(100) u1(0) m1(0)
  assert.deepEqual(
    buildShelfView(baseInput({ books: FIXTURE, sort: 'recent' })).books.map((b) => b.id),
    ['d1', 'r1', 'r2', 'u1', 'm1'],
  )
  // name:localeCompare('zh') 升序
  const byName = buildShelfView(baseInput({ books: FIXTURE, sort: 'name' })).books.map((b) => b.id)
  assert.deepEqual(byName, ['alpha', 'beta', 'delta', 'epsilon', 'gamma'].map((n) => FIXTURE.find((b) => b.name === n).id))
  // progress:chapterIndex 降序(无 progress 按 -1 垫底)
  assert.deepEqual(
    buildShelfView(baseInput({ books: FIXTURE, sort: 'progress' })).books.map((b) => b.id),
    ['d1', 'r1', 'r2', 'u1', 'm1'],
  )
  // pinned 置顶:u1 置顶后即使 recent 最旧也排第一
  const pinnedFixture = FIXTURE.map((b) => (b.id === 'u1' ? { ...b, pinned: true } : b))
  assert.deepEqual(
    buildShelfView(baseInput({ books: pinnedFixture, sort: 'recent' })).books.map((b) => b.id),
    ['u1', 'd1', 'r1', 'r2', 'm1'],
  )
})

// ---------------------------------------------------------------------------
// buildShelfView:continueBook / inProgress
// ---------------------------------------------------------------------------

test('buildShelfView:continueBook 跳过 localMissing/metadataOnly,优先有 progress 的可读书', () => {
  const books = [
    book({ id: 'lm', localMissing: true, progress: { chapterIndex: 3 }, totalChapterNum: 10, lastReadAt: 900 }),
    book({ id: 'mo', metadataOnly: true, progress: { chapterIndex: 4 }, totalChapterNum: 10, lastReadAt: 800 }),
    book({ id: 'np', progress: null, lastReadAt: 700 }),
    book({ id: 'rp', progress: { chapterIndex: 1 }, totalChapterNum: 10, lastReadAt: 600 }),
  ]
  // recent 排序后首个 readable 且有 progress → rp(np 无 progress 但 readable,且 rp 有 progress 优先)
  assert.equal(buildShelfView(baseInput({ books })).continueBook.id, 'rp')
  // 全部无 progress → 首个 readable
  const books2 = [book({ id: 'a', localMissing: true }), book({ id: 'b' }), book({ id: 'c' })]
  assert.equal(buildShelfView(baseInput({ books: books2 })).continueBook.id, 'b')
  // 全不可读 → null
  assert.equal(buildShelfView(baseInput({ books: [book({ id: 'z', localMissing: true })] })).continueBook, null)
})

test('buildShelfView:continueBook 在 pinned 置顶重排后仍指向正确的书(书籍索引≠显示位置回归)', () => {
  // 输入 [a(300), b(pinned,200), c(100)] 均可读、均无 progress:
  // recent 排序 [a,b,c],b pinned 置顶 → 显示序 [b,a,c](书籍索引 [1,0,2])。
  // 旧版 App.vue continueBook=排序后首个 readable → b;若误把书籍索引当显示位置下标会取到 a。
  const books = [
    book({ id: 'a', lastReadAt: 300 }),
    book({ id: 'b', pinned: true, lastReadAt: 200 }),
    book({ id: 'c', lastReadAt: 100 }),
  ]
  const v = buildShelfView(baseInput({ books }))
  assert.deepEqual(v.books.map((b) => b.id), ['b', 'a', 'c'])
  assert.equal(v.continueBook.id, 'b')
  // a 有 progress → readable 中首个有 progress 的是 a(不是重排后位置 0 的 b)
  const books2 = [
    book({ id: 'a', lastReadAt: 300, progress: { chapterIndex: 1 }, totalChapterNum: 10 }),
    book({ id: 'b', pinned: true, lastReadAt: 200 }),
    book({ id: 'c', lastReadAt: 100, progress: { chapterIndex: 2 }, totalChapterNum: 10 }),
  ]
  assert.equal(buildShelfView(baseInput({ books: books2 })).continueBook.id, 'a')
})

test('buildShelfView:inProgress 取全部书(不过滤)、排除 done、按 sortTime 降序', () => {
  const books = [
    book({ id: 'p1', progress: { chapterIndex: 1 }, totalChapterNum: 10, lastReadAt: 100, group: '科幻' }),
    book({ id: 'p2', progress: { chapterIndex: 5 }, totalChapterNum: 10, lastReadAt: 500, group: '言情' }),
    book({ id: 'pd', progress: { chapterIndex: 9 }, totalChapterNum: 10, lastReadAt: 900 }), // done
    book({ id: 'pu', lastReadAt: 999 }), // 无 progress
  ]
  const v = buildShelfView(baseInput({ books, state: 'reading', group: '科幻' }))
  assert.deepEqual(v.inProgress.map((b) => b.id), ['p2', 'p1'])
  // 过滤 state=reading 不影响 inProgress(仍含言情书)
  assert.equal(v.inProgress.length, 2)
})

// ---------------------------------------------------------------------------
// buildShelfView:stats / selected / 边界
// ---------------------------------------------------------------------------

test('buildShelfView:stats 六字段与 home 同口径;null → null', () => {
  const stats = {
    todayMs: 45 * 60e3,
    streak: 6,
    heat: [{ ms: 1 }, { ms: 0 }, { ms: 2 }, { ms: 3 }, { ms: 0 }, { ms: 0 }, { ms: 0 }],
    last7Days: [{ ms: 0 }, { ms: 0 }, { ms: 0 }, { ms: 0 }, { ms: 0 }, { ms: 25 * 60e3 }, { ms: 45 * 60e3 }],
    totalMs: 12.5 * 3600e3,
    last30Ms: 30 * 3600e3,
  }
  const v = buildShelfView(baseInput({ books: [book()], stats }))
  assert.deepEqual(v.stats, {
    today: '45 分',
    todayDelta: '昨天 25 分',
    streak: '6 天',
    // 卡 §3.1:streakFootnote=累计 ${heat>0 天数} 天有记录(夹具 3 天 >0);total=homeShortDuration(totalMs),12.5h ≥10h → 四舍五入 '13 时'
    streakFootnote: '累计 3 天有记录',
    total: '13 时',
    totalFootnote: '近 30 天 30 时',
  })
  assert.equal(buildShelfView(baseInput({ books: [book()], stats: null })).stats, null)
  // 昨天无记录 → '昨天没读'
  const v2 = buildShelfView(baseInput({ books: [book()], stats: { ...stats, last7Days: [{ ms: 0 }, { ms: 0 }] } }))
  assert.equal(v2.stats.todayDelta, '昨天没读')
})

test('buildShelfView:selected 标记与 selectedCount;total/readingCount', () => {
  const v = buildShelfView(
    baseInput({ books: FIXTURE, selectedIds: ['r1', 'u1', '不存在'] }),
  )
  assert.equal(v.selectedCount, 3)
  assert.equal(v.books.find((b) => b.id === 'r1').selected, true)
  assert.equal(v.books.find((b) => b.id === 'r2').selected, false)
  assert.equal(v.total, 5)
  assert.equal(v.readingCount, 2)
})

test('buildShelfView:过滤后无书但原始有书 → phase 仍 ready;labels 口径', () => {
  const v = buildShelfView(baseInput({ books: FIXTURE, state: 'done', group: '言情' }))
  assert.equal(v.phase, 'ready')
  assert.equal(v.books.length, 0)
  assert.equal(v.sortLabel, '最近阅读')
  // groupLabel 反映当前分组筛选(过滤为空也不重置):group='言情' → '言情'
  assert.equal(v.groupLabel, '言情')
  assert.equal(v.skinLabel, '网格视图')
  assert.equal(buildShelfView(baseInput({ books: FIXTURE, sort: 'name', skin: 'list', group: '科幻' })).groupLabel, '科幻')
  assert.equal(buildShelfView(baseInput({ books: FIXTURE, sort: 'progress', skin: 'list' })).skinLabel, '列表视图')
  assert.equal(buildShelfView(baseInput({ books: FIXTURE, sort: 'progress' })).sortLabel, '进度')
  // todayLabel:input 优先,否则 homeTodayLabel(now)
  assert.equal(buildShelfView(baseInput({ books: [book()], todayLabel: '固定标签' })).todayLabel, '固定标签')
})

test('buildShelfView:todayLabel 默认与 coverUrl 空串透传', () => {
  const v = buildShelfView(baseInput({ books: [book({ coverUrl: '  ' })] }))
  assert.equal(v.todayLabel, '12 月 23 日 · 周三')
  assert.equal(v.books[0].coverUrl, undefined)
  const v2 = buildShelfView(baseInput({ books: [book({ coverUrl: ' https://x/c.png ' })] }))
  assert.equal(v2.books[0].coverUrl, 'https://x/c.png')
})
