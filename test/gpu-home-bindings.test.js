import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * #t205b 首页数据/动作映射纯逻辑（gpu-home-bindings）。
 */
const {
  buildHomeView,
  mapHomeAction,
  homeShellStatus,
  homeGreeting,
  homeReadPrompt,
  homeTodayLabel,
  homeShortDuration,
  homeVersionLabel,
} = await import('../dist/test/gpu-home-bindings.js')

const BASE_INPUT = {
  hasSnapshot: false,
  homeReady: false,
  shelfError: '',
  shelfBookCount: 0,
}

test('buildHomeView 阶段规则', () => {
  // 无数据、无错误 → loading
  assert.equal(buildHomeView({ ...BASE_INPUT }).phase, 'loading')
  // 无数据、有错误 → error + 错误文案
  const err = buildHomeView({ ...BASE_INPUT, shelfError: '书架加载失败' })
  assert.equal(err.phase, 'error')
  assert.equal(err.error, '书架加载失败')
  // homeReady 且有书 → ready
  const ready = buildHomeView({ ...BASE_INPUT, homeReady: true, shelfBookCount: 5 })
  assert.equal(ready.phase, 'ready')
  assert.equal(ready.error, undefined)
  // homeReady 且 0 本 → empty
  const empty = buildHomeView({ ...BASE_INPUT, homeReady: true, shelfBookCount: 0 })
  assert.equal(empty.phase, 'empty')
  // 有快照（未 homeReady）→ ready（快照先行）
  const snap = buildHomeView({ ...BASE_INPUT, hasSnapshot: true, shelfBookCount: 0 })
  assert.equal(snap.phase, 'ready')
  // 有快照但 homeReady 且 0 本 → empty（真实数据为准）
  const snapEmpty = buildHomeView({ ...BASE_INPUT, hasSnapshot: true, homeReady: true, shelfBookCount: 0 })
  assert.equal(snapEmpty.phase, 'empty')
  // 有数据时 shelfError 不降级为 error
  const withErr = buildHomeView({ ...BASE_INPUT, homeReady: true, shelfBookCount: 2, shelfError: '刷新失败' })
  assert.equal(withErr.phase, 'ready')
})

test('buildHomeView 文案纯函数（固定时间注入）', () => {
  const morning = new Date(2026, 11, 24, 8, 30) // 2026-12-24 是周四
  const view = buildHomeView({ ...BASE_INPUT, homeReady: true, shelfBookCount: 1, now: morning })
  assert.equal(view.greeting, '早上好')
  assert.equal(view.readPrompt, '今天读点什么')
  assert.equal(view.todayLabel, '12 月 24 日 · 周四')

  assert.equal(homeGreeting(new Date(2026, 0, 1, 3)), '夜深了')
  assert.equal(homeGreeting(new Date(2026, 0, 1, 12)), '中午好')
  assert.equal(homeGreeting(new Date(2026, 0, 1, 15)), '下午好')
  assert.equal(homeGreeting(new Date(2026, 0, 1, 19)), '晚上好')
  assert.equal(homeReadPrompt(new Date(2026, 0, 1, 19)), '今晚读点什么')
  assert.equal(homeReadPrompt(new Date(2026, 0, 1, 1)), '今晚读点什么')
  assert.equal(homeReadPrompt(new Date(2026, 0, 1, 9)), '今天读点什么')
  assert.equal(homeTodayLabel(new Date(2026, 0, 1, 9)), '1 月 1 日 · 周四')
})

test('buildHomeView 计数 max(snapshot, real) 规则', () => {
  // 快照期（未就绪）：取较大值
  const snapPhase = buildHomeView({
    ...BASE_INPUT,
    hasSnapshot: true,
    shelfBookCount: 2,
    snapshotBookCount: 5,
    snapshotRss: 3,
    snapshotNotes: 9,
    snapshotSources: 1,
    rssUnread: 1,
    notesCount: 0,
    sourcesCount: 1,
  })
  assert.equal(snapPhase.shelfCount, 5)
  assert.equal(snapPhase.links.rssUnread, 3)
  assert.equal(snapPhase.links.notesCount, 9)
  assert.equal(snapPhase.links.sourcesCount, 1)

  // 就绪后：取真实值（即使快照更大）
  const readyView = buildHomeView({
    ...BASE_INPUT,
    hasSnapshot: true,
    homeReady: true,
    rssReady: true,
    notesReady: true,
    shelfBookCount: 2,
    snapshotBookCount: 5,
    snapshotRss: 3,
    snapshotNotes: 9,
    snapshotSources: 4,
    rssUnread: 1,
    notesCount: 0,
    sourcesCount: 1,
  })
  assert.equal(readyView.shelfCount, 2)
  assert.equal(readyView.links.rssUnread, 1)
  assert.equal(readyView.links.notesCount, 0)
  assert.equal(readyView.links.sourcesCount, 1)
})

test('buildHomeView stats 六字段（旧口径）', () => {
  // 未加载 → null（壳层渲染 …/正在统计）
  assert.equal(buildHomeView({ ...BASE_INPUT, homeReady: true, shelfBookCount: 1 }).stats, null)

  // mock 实际值：{todayMs:0, streak:0}
  const mock = buildHomeView({
    ...BASE_INPUT,
    homeReady: true,
    shelfBookCount: 1,
    stats: { todayMs: 0, streak: 0 },
  })
  assert.deepEqual(mock.stats, {
    today: '0 分',
    todayDelta: '昨天没读',
    streak: '0 天',
    streakFootnote: '累计 0 天有记录',
    total: '0 分',
    totalFootnote: '近 30 天 0 分',
  })

  // 富数据：45 分 / 连续 6 天 / 9.5 时
  const rich = buildHomeView({
    ...BASE_INPUT,
    homeReady: true,
    shelfBookCount: 1,
    stats: {
      todayMs: 45 * 60000,
      streak: 6,
      heat: [{ ms: 1 }, { ms: 0 }, { ms: 5 }],
      // 旧口径（App.vue yesterdayMs）取「倒数第二项」为昨天:days[days.length-2]。
      // 用三项数组让「倒数第二」与首/末项区分开——两项数组里首项即倒数第二项,测不出下标规则。
      last7Days: [{ ms: 3600000 }, { ms: 30 * 60000 }, { ms: 45 * 60000 }],
      totalMs: 9.5 * 3600000,
      last30Ms: 9.5 * 3600000,
    },
  })
  assert.deepEqual(rich.stats, {
    today: '45 分',
    todayDelta: '昨天 30 分',
    streak: '6 天',
    streakFootnote: '累计 2 天有记录',
    total: '9.5 时',
    totalFootnote: '近 30 天 9.5 时',
  })
})

test('buildHomeView 接着读与更新书映射', () => {
  const view = buildHomeView({
    ...BASE_INPUT,
    homeReady: true,
    shelfBookCount: 3,
    continueBook: {
      id: 'b1',
      name: '三体',
      chapterIndex: 0,
      timeLabel: '1 小时',
      percent: 0,
      updateLabel: '更新 第三章 三体问题',
      chapterLabel: '第三章 三体问题',
    },
    updatesBooks: [
      { id: 'b1', name: '三体', chapterLabel: '第三章 三体问题', timeLabel: '1 时', percent: 0, updateLabel: '更新 第三章 三体问题', chapterIndex: 0, totalChapterNum: 3 },
      { id: 'b2', name: '漫画·测试', chapterLabel: '', timeLabel: '', percent: null, updateLabel: '', chapterIndex: 3, totalChapterNum: 7 },
      { id: 'b5', name: 'PDF·本地', chapterLabel: '全文', timeLabel: '', percent: 0, updateLabel: '更新 全文' },
    ],
  })
  // 接着读：chapterIndex 0 基透传（壳层显示「第 1 章」），percent 兜底 0
  assert.deepEqual(view.continueBook, {
    id: 'b1',
    name: '三体',
    chapterIndex: 0,
    timeLabel: '1 小时',
    percent: 0,
  })
  // 更新书 0：chapterLabel 优先，updateLabel 透传
  assert.equal(view.updates[0].chapterLabel, '第三章 三体问题')
  assert.equal(view.updates[0].updateLabel, '更新 第三章 三体问题')
  // 更新书 1：无 chapterLabel/无 updateLabel → 「本地书」；不带 chapterIndex（避免壳层回退「更新 N 章」口径漂移）
  assert.equal(view.updates[1].updateLabel, '本地书')
  assert.equal(view.updates[1].chapterLabel, undefined)
  assert.equal(view.updates[1].chapterIndex, undefined)
  assert.equal(view.updates[1].percent, 0)
  // 接着读无 timeLabel → 「刚开始读」
  const noTime = buildHomeView({
    ...BASE_INPUT,
    homeReady: true,
    shelfBookCount: 1,
    continueBook: { id: 'x', name: '书', chapterIndex: 2, timeLabel: '', percent: null },
  })
  assert.equal(noTime.continueBook.timeLabel, '刚开始读')
  assert.equal(noTime.continueBook.chapterIndex, 2)
  // 无接着读书 → null
  assert.equal(buildHomeView({ ...BASE_INPUT, homeReady: true, shelfBookCount: 1 }).continueBook, null)
})

test('buildHomeView 透传封面地址（接着读 + 书架更新卡片）', () => {
  const view = buildHomeView({
    ...BASE_INPUT,
    homeReady: true,
    shelfBookCount: 2,
    continueBook: {
      id: 'b1',
      name: '三体',
      coverUrl: '  https://example.com/cover.jpg  ',
      chapterIndex: 0,
      timeLabel: '1 小时',
      percent: 0,
    },
    updatesBooks: [
      { id: 'b1', name: '三体', coverUrl: 'https://example.com/cover.jpg', updateLabel: '更新 第三章' },
      { id: 'b2', name: '本地书', coverUrl: '', updateLabel: '本地书' },
    ],
  })
  assert.equal(view.continueBook.coverUrl, 'https://example.com/cover.jpg')
  assert.equal(view.updates[0].coverUrl, 'https://example.com/cover.jpg')
  assert.equal('coverUrl' in view.updates[1], false)
  assert.equal('coverUrl' in buildHomeView({
    ...BASE_INPUT,
    homeReady: true,
    shelfBookCount: 1,
    continueBook: { id: 'x', name: '书', chapterIndex: 2, timeLabel: '', percent: null },
  }).continueBook, false)
})

test('mapHomeAction 动作表', () => {
  assert.deepEqual(mapHomeAction('continue', 'b1'), { kind: 'continue', bookId: 'b1' })
  assert.deepEqual(mapHomeAction('book', 'b2'), { kind: 'open-book', bookId: 'b2' })
  assert.deepEqual(mapHomeAction('stats'), { kind: 'navigate', view: 'profile' })
  assert.deepEqual(mapHomeAction('notes'), { kind: 'navigate', view: 'profile' })
  assert.deepEqual(mapHomeAction('all-books'), { kind: 'navigate', view: 'shelf' })
  assert.deepEqual(mapHomeAction('rss'), { kind: 'navigate', view: 'rss' })
  assert.deepEqual(mapHomeAction('sources'), { kind: 'navigate', view: 'sources' })
  assert.deepEqual(mapHomeAction('empty-sources'), { kind: 'navigate', view: 'sources' })
  assert.deepEqual(mapHomeAction('retry'), { kind: 'refresh' })
  // 缺 bookId 兜底空串
  assert.deepEqual(mapHomeAction('book'), { kind: 'open-book', bookId: '' })
})

test('homeShellStatus 顶栏状态口径', () => {
  assert.equal(homeShellStatus(false, '已同步', '出错啦'), '出错啦')
  assert.equal(homeShellStatus(false, '已同步', '  '), '已同步')
  assert.equal(homeShellStatus(true, '', ''), '加载中…')
  assert.equal(homeShellStatus(false, '', ''), '')
})

test('homeShortDuration 与旧 shortDuration 同口径', () => {
  assert.equal(homeShortDuration(0), '0 分')
  assert.equal(homeShortDuration(-5), '0 分')
  assert.equal(homeShortDuration(30000), '1 分') // max(1, round(0.5))
  assert.equal(homeShortDuration(45 * 60000), '45 分')
  assert.equal(homeShortDuration(59 * 60000), '59 分')
  assert.equal(homeShortDuration(9.5 * 3600000), '9.5 时')
  assert.equal(homeShortDuration(12.5 * 3600000), '13 时') // ≥10 时取整
})

// #t205b-fix2 B1：旧 shortDuration（App.vue）逐值复刻的边界断言。
// 旧口径：<1h 分支先取整且 Math.max(1, …)（1–29 秒也是「1 分」）；59.5–60 分钟仍走
// 「分」分支（round(59.5)=60 → 「60 分」，不进小时分支）；=1h 起才进小时分支。
test('homeShortDuration 边界与旧 shortDuration 逐值一致（t205b-fix2 B1）', () => {
  // <=0 → '0 分'
  assert.equal(homeShortDuration(1), '1 分') // 旧 max(1, round(1/60000))；旧实现此前误出 '0 分'
  assert.equal(homeShortDuration(-5), '0 分')
  // <1h：取整分钟且至少 1
  assert.equal(homeShortDuration(15000), '1 分') // round(0.25)=0 → max(1,0)=1
  assert.equal(homeShortDuration(29999), '1 分') // round(0.49998)=0 → max(1,0)=1
  assert.equal(homeShortDuration(30000), '1 分') // round(0.5)=1
  assert.equal(homeShortDuration(89999), '1 分') // round(1.49998)=1
  assert.equal(homeShortDuration(90000), '2 分') // round(1.5)=2
  assert.equal(homeShortDuration(59 * 60000), '59 分')
  // 59.5–60 分钟：仍 <1h 分支 → round 到 60「分」（旧实现此前误出 '1.0 时'）
  assert.equal(homeShortDuration(3570000), '60 分') // 59.5 分 → round=60
  assert.equal(homeShortDuration(3599000), '60 分') // 59.98 分 → round=60
  assert.equal(homeShortDuration(3599999), '60 分') // 59.99998 分 → round=60
  // =1h 整：进小时分支，1.0 <10 → 一位小数
  assert.equal(homeShortDuration(3600000), '1.0 时')
  // <10h：一位小数
  assert.equal(homeShortDuration(9.5 * 3600000), '9.5 时')
  assert.equal(homeShortDuration(35999999), '10.0 时') // 9.99999…时 toFixed(1)='10.0'（旧口径仍是一位小数分支）
  // ≥10h：四舍五入整小时
  assert.equal(homeShortDuration(10 * 3600000), '10 时')
  assert.equal(homeShortDuration(12.5 * 3600000), '13 时')
})

// #t205b-fix2 B2：顶栏版本胶囊展示标签。约定（卡 §3.3）：数据源（App version ref）必须是
// 裸版本号；本函数按旧顶栏 `v{{ version }}` 模板恒加 `v` 前缀——传入已带 v 的值会得到双前缀。
test('homeVersionLabel 版本胶囊标签（t205b-fix2 B2）', () => {
  // 裸版本 → 加 v 前缀（与旧顶栏 `v{{ version }}` 一致）
  assert.equal(homeVersionLabel('0.3.0'), 'v0.3.0')
  assert.equal(homeVersionLabel('e2e-mock'), 've2e-mock')
  // 空/空白 → ''（壳层 options.version 为空时不绘制胶囊）
  assert.equal(homeVersionLabel(''), '')
  assert.equal(homeVersionLabel('   '), '')
  // 恒加 v（旧模板口径）：数据源必须裸版本；已带 v 前缀会得到双前缀（约定测试，防口径漂移）
  assert.equal(homeVersionLabel('v0.3.0'), 'vv0.3.0')
})
