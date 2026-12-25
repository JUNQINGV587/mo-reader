import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 我的页(profile)绑定纯函数单测(#194/t211a,卡 §要求4):
 * - formatReadingDuration:与共享层 src/core/reader/stats.ts 同源(再导出);
 * - formatStatDate 同年/跨年/无效/空;
 * - shortDuration/compactDuration/formatBytes 边界逐字对齐旧 App.vue;
 * - heatWeeks 补位/周切(周日开头);heatLevel 4 档阈值;heatTitle 没读/有读;
 * - profileBarPercent(周柱/时段柱高);profileStatsHours 24 补 0;profileStatsHoursMax;
 * - profileVisibleBooks 55 本可见 50/展开 55;profileSessionList slice 8;
 * - profileStreak/profileLast7TotalMs/profileLast7MaxMs/profileLast7DailyAvgMs;
 * - profileSessionRange 无效/正常;profileHourTitle/profileWeekTrackTitle;
 * - buildProfileView 缺省安全/类型归一/hasStats 推导/幂等;
 * - PROFILE_ACTIONS 穷尽(7 动作);
 * - 空 name 守卫:列表项/热力/摘要名恒非空(空 name 会使整帧语义中断)。
 *
 * 导入自 dist/test/gpu-profile-bindings.js(build:profile-bindings 产出,ESM)。
 */
const {
  formatReadingDuration,
  PROFILE_PAGE_TITLE,
  PROFILE_PAGE_SUBTITLE,
  PROFILE_RANK_LIMIT,
  PROFILE_SESSION_LIMIT,
  PROFILE_ACTIONS,
  PROFILE_LOADING_TEXT,
  PROFILE_RETRY_LABEL,
  PROFILE_HEAT_TITLE,
  PROFILE_HEAT_ARIA_PREFIX,
  PROFILE_WEEK_TITLE,
  PROFILE_HOURS_TITLE,
  PROFILE_HOURS_SUB,
  PROFILE_HOURS_EMPTY,
  PROFILE_HOURS_ARIA,
  PROFILE_BOOKS_TITLE,
  PROFILE_BOOKS_EMPTY,
  PROFILE_SESSIONS_TITLE,
  PROFILE_SESSIONS_SUB,
  PROFILE_SESSIONS_EMPTY,
  profileStatDate,
  profileShortDuration,
  profileCompactDuration,
  profileFormatBytes,
  profileHeatWeeks,
  profileHeatLevel,
  profileHeatTitle,
  profileHeatAria,
  profileBarPercent,
  profileStatsHours,
  profileStatsHoursMax,
  profileVisibleBooks,
  profileSessionList,
  profileStreak,
  profileLast7TotalMs,
  profileLast7MaxMs,
  profileLast7DailyAvgMs,
  profileSessionRange,
  profileHourTitle,
  profileWeekTrackTitle,
  profileMoreAriaLabel,
  profileMoreText,
  profileShortcutNames,
  profileSummaryTileName,
  profileBookItemName,
  profileSessionItemName,
  buildProfileView,
  // #t211b 新增(笔记与划线/设置入口/自动任务/清空统计)
  PROFILE_NOTES_TITLE,
  PROFILE_NOTES_EMPTY,
  PROFILE_NOTE_EDIT_TITLE,
  PROFILE_NOTE_SAVE_LABEL,
  PROFILE_NOTE_CANCEL_LABEL,
  PROFILE_ENTRIES_TITLE,
  PROFILE_ENTRIES_SUB,
  PROFILE_AUTO_TASK_TITLE,
  PROFILE_AUTO_TASK_SUB,
  PROFILE_STATS_CLEAR_TITLE,
  PROFILE_STATS_CLEAR_SUB,
  PROFILE_STATS_CLEAR_CONFIRM_TEXT,
  PROFILE_STORAGE_LOADING,
  profileStorageQuotaWarning,
  profileStorageSummary,
  profileNoteLabel,
  profileNoteQuote,
  profileNoteBody,
  profileNoteMeta,
  profileNoteItemName,
  profileAutoTaskIntervalOptions,
  profileAutoTaskTargetOptions,
  profileAutoTaskIntervalLabel,
  profileAutoTaskLastText,
  profileAboutLine,
  profileFieldEmitsValue,
  profileNotesRefreshText,
  profileAutoTaskRunText,
  profileNoteEditorSaveDisabled,
  profileStatsClearConfirmText,
  profileThemeName,
  PROFILE_NODE,
} = await import('../dist/test/gpu-profile-bindings.js')

// ---------- 常量逐字(旧 App.vue @c46d098 L10817–10971) ----------

test('文案常量逐字对齐旧 DOM', () => {
  assert.equal(PROFILE_PAGE_TITLE, '阅读足迹')
  assert.equal(PROFILE_PAGE_SUBTITLE, '读了多久、读了哪本，都在这里')
  assert.equal(PROFILE_RANK_LIMIT, 50)
  assert.equal(PROFILE_SESSION_LIMIT, 8)
  assert.equal(PROFILE_LOADING_TEXT, '统计加载中…')
  assert.equal(PROFILE_RETRY_LABEL, '重试')
  assert.equal(PROFILE_HEAT_TITLE, '读过的日子')
  assert.equal(PROFILE_WEEK_TITLE, '近 7 天')
  assert.equal(PROFILE_HOURS_TITLE, '一天里什么时候读')
  assert.equal(PROFILE_HOURS_SUB, '0–23 点')
  assert.equal(PROFILE_HOURS_EMPTY, '读一会儿，这里会按时段亮起来。')
  assert.equal(PROFILE_HOURS_ARIA, '按小时统计的阅读时长')
  assert.equal(PROFILE_BOOKS_TITLE, '按书排行')
  assert.equal(PROFILE_BOOKS_EMPTY, '还没有阅读时长，去书架挑一本吧。')
  assert.equal(PROFILE_SESSIONS_TITLE, '最近的阅读')
  assert.equal(PROFILE_SESSIONS_SUB, '按开始时间倒序')
  assert.equal(PROFILE_SESSIONS_EMPTY, '还没有阅读记录，翻开一本书就有了。')
})

// ---------- formatReadingDuration(共享层同源) ----------

test('formatReadingDuration 与 core/reader/stats 同口径', () => {
  assert.equal(formatReadingDuration(0), '0 分')
  assert.equal(formatReadingDuration(-5), '0 分')
  assert.equal(formatReadingDuration(Number.NaN), '0 分')
  assert.equal(formatReadingDuration(30_000), '<1 分')
  assert.equal(formatReadingDuration(125_000), '2 分')
  assert.equal(formatReadingDuration(3_600_000), '1 小时')
  assert.equal(formatReadingDuration(3_720_000), '1 小时 2 分')
})

// ---------- formatStatDate(旧 App.vue L3663) ----------

test('profileStatDate 同年 M月D日/跨年 YYYY年M月D日/无效与空 —', () => {
  const year = new Date().getFullYear()
  assert.equal(profileStatDate(`${year}-06-15`), '6月15日')
  assert.equal(profileStatDate(`${year}-12-01`), '12月1日')
  assert.equal(profileStatDate('2020-03-05'), '2020年3月5日')
  assert.equal(profileStatDate(''), '—')
  assert.equal(profileStatDate('not-a-date'), '—')
})

// ---------- shortDuration/compactDuration/formatBytes(旧口径) ----------

test('profileShortDuration 边界', () => {
  assert.equal(profileShortDuration(0), '0 分')
  assert.equal(profileShortDuration(-100), '0 分')
  assert.equal(profileShortDuration(30_000), '1 分')
  assert.equal(profileShortDuration(90_000), '2 分')
  assert.equal(profileShortDuration(59 * 60_000), '59 分')
  assert.equal(profileShortDuration(3_600_000), '1.0 时')
  assert.equal(profileShortDuration(9.5 * 3_600_000), '9.5 时')
  assert.equal(profileShortDuration(10 * 3_600_000), '10 时')
})

test('profileCompactDuration 边界', () => {
  assert.equal(profileCompactDuration(0), '')
  assert.equal(profileCompactDuration(30_000), '1 分')
  assert.equal(profileCompactDuration(90 * 60_000), '1.5 时')
  assert.equal(profileCompactDuration(600 * 60_000), '10 时')
  // #t211a-fix:小时分母与旧 App.vue@c46d098 L3397 逐字一致(ms / 3_600_000),
  // 不是 minutes / 60—— minutes 先取整再除 60 会在 9.75/9.99 时这类值上偏出旧口径。
  assert.equal(profileCompactDuration(35_070_000), '9.7 时')
  assert.equal(profileCompactDuration(35_970_000), '10.0 时')
})

test('profileFormatBytes 边界', () => {
  assert.equal(profileFormatBytes(0), '0 B')
  assert.equal(profileFormatBytes(512), '512 B')
  assert.equal(profileFormatBytes(1024), '1.0 KB')
  assert.equal(profileFormatBytes(1536), '1.5 KB')
  assert.equal(profileFormatBytes(1024 * 1024), '1.0 MB')
  assert.equal(profileFormatBytes(1024 ** 3), '1.0 GB')
  assert.equal(profileFormatBytes(1024 ** 4), '1.00 TB')
})

// ---------- heatWeeks(旧 App.vue L3612:周日开头补空位,按 7 切周) ----------

test('profileHeatWeeks 空数组→空', () => {
  assert.deepEqual(profileHeatWeeks([]), [])
})

test('profileHeatWeeks 周日起点无空位', () => {
  // 2026-12-27 是周日(2026-12-25 周五 +2)。
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(2026, 11, 27 + i)
    return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, ms: i }
  })
  const weeks = profileHeatWeeks(days)
  assert.equal(weeks.length, 1)
  assert.equal(weeks[0].length, 7)
  assert.ok(weeks[0].every((c) => c !== null))
  assert.equal(weeks[0][0].date, '2026-12-27')
})

test('profileHeatWeeks 周三起点补 3 空位,补满整周', () => {
  // 2026-12-23 是周三(getDay()=3)。
  const days = [
    { date: '2026-12-23', ms: 1 },
    { date: '2026-12-24', ms: 2 },
    { date: '2026-12-25', ms: 3 },
    { date: '2026-12-26', ms: 4 },
  ]
  const weeks = profileHeatWeeks(days)
  assert.equal(weeks.length, 1)
  assert.equal(weeks[0].length, 7)
  assert.equal(weeks[0][0], null)
  assert.equal(weeks[0][1], null)
  assert.equal(weeks[0][2], null)
  assert.equal(weeks[0][3].date, '2026-12-23')
  assert.equal(weeks[0][6].date, '2026-12-26')
})

test('profileHeatWeeks 10 天(周三起)切 2 周', () => {
  const start = new Date(2026, 11, 23) // 周三
  const days = Array.from({ length: 10 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    return { date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, ms: 0 }
  })
  const weeks = profileHeatWeeks(days)
  assert.equal(weeks.length, 2)
  assert.equal(weeks[0].length, 7)
  assert.equal(weeks[1].length, 7)
})

// ---------- heatLevel 4 档阈值(旧 App.vue L3634) ----------

test('profileHeatLevel 阈值', () => {
  assert.equal(profileHeatLevel(0), 0)
  assert.equal(profileHeatLevel(1), 1)
  assert.equal(profileHeatLevel(10 * 60_000 - 1), 1)
  assert.equal(profileHeatLevel(10 * 60_000), 2)
  assert.equal(profileHeatLevel(30 * 60_000 - 1), 2)
  assert.equal(profileHeatLevel(30 * 60_000), 3)
  assert.equal(profileHeatLevel(60 * 60_000 - 1), 3)
  assert.equal(profileHeatLevel(60 * 60_000), 4)
})

test('profileHeatTitle 没读/有读/无效日期', () => {
  assert.equal(profileHeatTitle({ date: '2026-06-15', ms: 0 }), '6月15日 · 没读')
  assert.equal(profileHeatTitle({ date: '2026-06-15', ms: 125_000 }), '6月15日 · 2 分')
  assert.equal(profileHeatTitle({ date: '', ms: 0 }), '— · 没读')
})

test('profileHeatAria 连续天数', () => {
  assert.equal(PROFILE_HEAT_ARIA_PREFIX, '近一年阅读热力，连续')
  assert.equal(profileHeatAria(7), '近一年阅读热力，连续 7 天')
  assert.equal(profileHeatAria(0), '近一年阅读热力，连续 0 天')
})

// ---------- 柱高百分比(旧 statsBarHeight/hourBarHeight 同口径) ----------

test('profileBarPercent 百分比/钳制', () => {
  assert.equal(profileBarPercent(0, 100), 0)
  assert.equal(profileBarPercent(50, 100), 50)
  assert.equal(profileBarPercent(100, 100), 100)
  assert.equal(profileBarPercent(-20, 100), 0)
  assert.equal(profileBarPercent(0, 0), 0)
  assert.equal(profileBarPercent(1, 1), 100)
  assert.equal(profileBarPercent(33, 99), 33)
  // maxMs 为 0 时按 1 计(旧 last7MaxMs/statsHoursMax 均 max(1,...);不钳上界,与旧 statsBarHeight 同口径)。
  assert.equal(profileBarPercent(5, 0), 500)
})

// ---------- 时段 24 补 0(旧 App.vue L3626/L3630) ----------

test('profileStatsHours 24 补 0/非法归 0', () => {
  const h = profileStatsHours(undefined)
  assert.equal(h.length, 24)
  assert.ok(h.every((v) => v === 0))
  const h2 = profileStatsHours([5, Number.NaN, -2, '3'])
  assert.equal(h2.length, 24)
  assert.equal(h2[0], 5)
  assert.equal(h2[1], 0)
  assert.equal(h2[2], 0)
  assert.equal(h2[3], 3)
  assert.equal(h2[23], 0)
})

test('profileStatsHoursMax 至少 1', () => {
  assert.equal(profileStatsHoursMax([]), 1)
  assert.equal(profileStatsHoursMax([0, 0, 0]), 1)
  assert.equal(profileStatsHoursMax([0, 5, 2]), 5)
})

// ---------- 可见书目/会话切片 ----------

function mkBooks(n) {
  return Array.from({ length: n }, (_, i) => ({
    bookId: `b${i}`, name: `书${i}`, readMs: i, percent: i % 100,
    chapterTitle: '', chapterIndex: 0, lastReadAt: '', deleted: false,
  }))
}

test('profileVisibleBooks 55 本:收起 50/展开 55;不足 50 全给', () => {
  const books = mkBooks(55)
  assert.equal(profileVisibleBooks(books, false).length, 50)
  assert.equal(profileVisibleBooks(books, true).length, 55)
  assert.equal(profileVisibleBooks(mkBooks(30), false).length, 30)
  assert.equal(profileVisibleBooks(mkBooks(30), true).length, 30)
})

test('profileSessionList slice 8', () => {
  const sessions = Array.from({ length: 9 }, (_, i) => ({ bookId: `b${i}`, bookName: '', start: '', end: '', ms: 0, chapterTitle: '' }))
  assert.equal(profileSessionList(sessions).length, 8)
  assert.equal(profileSessionList(sessions.slice(0, 3)).length, 3)
  assert.equal(profileSessionList(undefined).length, 0)
})

test('profileStreak 缺省安全', () => {
  assert.equal(profileStreak(undefined), 0)
  assert.equal(profileStreak({}), 0)
  assert.equal(profileStreak({ streak: 5 }), 5)
  assert.equal(profileStreak({ streak: -3 }), 0)
  assert.equal(profileStreak({ streak: '7' }), 7)
})

test('profileLast7 合计/最大/日均', () => {
  assert.equal(profileLast7TotalMs([]), 0)
  assert.equal(profileLast7TotalMs([{ ms: 1 }, { ms: 2 }]), 3)
  assert.equal(profileLast7TotalMs([{ ms: undefined }, { ms: 5 }]), 5)
  assert.equal(profileLast7MaxMs([]), 1)
  assert.equal(profileLast7MaxMs([{ ms: 3 }, { ms: 9 }]), 9)
  assert.equal(profileLast7MaxMs([{ ms: 0 }, { ms: 0 }]), 1)
  assert.equal(profileLast7DailyAvgMs(0), 0)
  assert.equal(profileLast7DailyAvgMs(7000), 1000)
  assert.equal(profileLast7DailyAvgMs(10_000), 1429)
})

// ---------- sessionRange(旧 App.vue L3650) ----------

test('profileSessionRange 正常/无效', () => {
  assert.equal(
    profileSessionRange({ start: '2026-06-15T08:30:00', end: '2026-06-15T09:45:00' }),
    '6月15日 08:30–09:45',
  )
  assert.equal(profileSessionRange({ start: 'bad', end: '2026-06-15T09:45:00' }), '')
  assert.equal(profileSessionRange({ start: '2026-06-15T08:30:00', end: 'bad' }), '')
  // 跨午夜:旧口径不做翻日,起止各自格式化。
  assert.equal(
    profileSessionRange({ start: '2026-06-15T23:50:00', end: '2026-06-16T00:10:00' }),
    '6月15日 23:50–00:10',
  )
})

test('profileHourTitle/profileWeekTrackTitle', () => {
  assert.equal(profileHourTitle(0, 0), '0 点 没读')
  assert.equal(profileHourTitle(13, 3_600_000), '13 点 1 小时')
  assert.equal(profileHourTitle(23, 125_000), '23 点 2 分')
  // 周柱 track title 用原始 date(旧 `${day.date} ${formatReadingDuration(day.ms)}`)。
  assert.equal(profileWeekTrackTitle({ date: '2026-06-15', ms: 125_000 }), '2026-06-15 2 分')
})

// ---------- 展开钮文案(旧 aria-label/text 口径,卡 §stats-books) ----------

test('profileMoreAriaLabel/profileMoreText', () => {
  assert.equal(profileMoreAriaLabel(55, false), '展开其余 5 本')
  assert.equal(profileMoreAriaLabel(50, false), '展开其余 0 本')
  assert.equal(profileMoreAriaLabel(55, true), '收起其余书目')
  assert.equal(profileMoreText(false), '展开')
  assert.equal(profileMoreText(true), '收起')
})

// ---------- 快捷入口名(可见文字) ----------

test('profileShortcutNames 可见文字含数字/单位', () => {
  const names = profileShortcutNames({ sourcesCount: 5, storageBytes: 2048, rssUnread: 3 })
  assert.deepEqual(names, {
    sources: '书源 5 个',
    storage: '存储 2.0 KB',
    search: '搜索 找一本书',
    rss: '订阅 3 未读',
  })
})

test('profileSummaryTileName 拼可读摘要', () => {
  assert.equal(profileSummaryTileName('今日', '12 分', '只算今天翻过的页'), '今日 12 分 只算今天翻过的页')
})

// ---------- 列表项语义名(拼可读摘要,恒非空) ----------

test('profileBookItemName 全要素', () => {
  const name = profileBookItemName({
    bookId: 'b1', name: '三体', readMs: 7_325_000, percent: 45,
    chapterTitle: '黑暗森林', chapterIndex: 8, lastReadAt: '2026-06-15', deleted: true,
  })
  assert.ok(name.includes('三体'))
  assert.ok(name.includes('已删除'))
  assert.ok(name.includes('2 小时 2 分'))
  assert.ok(name.includes('45%'))
  assert.ok(name.includes('黑暗森林'))
  assert.ok(name.includes('最后阅读 6月15日'))
})

test('profileBookItemName 无章节名→第 N 章;未删除无标签', () => {
  const name = profileBookItemName({
    bookId: 'b2', name: '书籍', readMs: 0, percent: 0,
    chapterTitle: '', chapterIndex: 8, lastReadAt: '', deleted: false,
  })
  assert.ok(name.includes('第 9 章'))
  assert.ok(!name.includes('已删除'))
  assert.ok(name.includes('0 分'))
})

test('profileSessionItemName 全要素/未知书目', () => {
  const name = profileSessionItemName({
    bookId: 'b1', bookName: '三体', ms: 125_000,
    start: '2026-06-15T08:30:00', end: '2026-06-15T09:45:00', chapterTitle: '黑暗森林',
  })
  assert.equal(name, '三体，2 分，6月15日 08:30–09:45 · 黑暗森林')
  const noName = profileSessionItemName({
    bookId: 'b2', ms: 0, start: 'bad', end: 'bad', chapterTitle: '',
  })
  assert.ok(noName.includes('未知书目'))
})

// ---------- 空 name 守卫(>=2 条;空 name 会使整帧语义中断) ----------

test('空 name 守卫:列表项/热力名在极小输入下恒非空', () => {
  const book = profileBookItemName({
    bookId: '', name: '', readMs: 0, percent: 0,
    chapterTitle: '', chapterIndex: 0, lastReadAt: '', deleted: false,
  })
  assert.ok(book.length > 0, `bookItemName 不得为空(实际 ${JSON.stringify(book)})`)
  const session = profileSessionItemName({ bookId: '', start: '', end: '', ms: 0, chapterTitle: '' })
  assert.ok(session.length > 0, `sessionItemName 不得为空(实际 ${JSON.stringify(session)})`)
  const heat = profileHeatTitle({ date: '', ms: 0 })
  assert.ok(heat.length > 0, `heatTitle 不得为空(实际 ${JSON.stringify(heat)})`)
})

// ---------- actions 穷尽 ----------

test('PROFILE_ACTIONS 穷尽 25 动作且无重复', () => {
  const expected = [
    // t211a 既有 7 个(不变)
    'profile-refresh', 'stats-retry', 'stats-more',
    'profile-shortcut-sources', 'profile-shortcut-storage',
    'profile-shortcut-search', 'profile-shortcut-rss',
    // t211b 新增 18 个
    'notes-refresh',
    'note-jump', 'note-edit', 'note-remove',
    'note-edit-text', 'note-edit-save', 'note-edit-cancel',
    'profile-storage', 'profile-auto-task', 'profile-about', 'profile-theme',
    'auto-task-enabled', 'auto-task-interval', 'auto-task-target', 'auto-task-run',
    'stats-clear-open', 'stats-clear-confirm', 'stats-clear-cancel',
  ]
  assert.equal(PROFILE_ACTIONS.length, expected.length)
  assert.deepEqual([...PROFILE_ACTIONS].sort(), [...expected].sort())
  assert.equal(new Set(PROFILE_ACTIONS).size, PROFILE_ACTIONS.length)
})

// ---------- #t211b 笔记与划线卡(旧 L10973–11000) ----------

test('笔记卡文案常量逐字对齐旧 DOM', () => {
  assert.equal(PROFILE_NOTES_TITLE, '笔记与划线')
  assert.equal(PROFILE_NOTES_EMPTY, '还没有笔记。阅读时长按选中文字，就能划线或写笔记。')
  assert.equal(PROFILE_NOTE_EDIT_TITLE, '编辑笔记')
  assert.equal(PROFILE_NOTE_SAVE_LABEL, '保存')
  assert.equal(PROFILE_NOTE_CANCEL_LABEL, '取消')
})

test('profileNoteLabel 划线/笔记', () => {
  assert.equal(profileNoteLabel({ id: 'a', type: 'underline' }), '划线')
  assert.equal(profileNoteLabel({ id: 'b', type: 'note' }), '笔记')
  assert.equal(profileNoteLabel({ id: 'c', type: 'whatever' }), '笔记')
  assert.equal(profileNoteLabel(null), '笔记')
})

test('profileNoteQuote quote||content||（空）', () => {
  assert.equal(profileNoteQuote({ id: 'a', type: 'note', quote: '引文', content: '正文' }), '引文')
  assert.equal(profileNoteQuote({ id: 'a', type: 'note', content: '正文' }), '正文')
  assert.equal(profileNoteQuote({ id: 'a', type: 'note' }), '（空）')
  assert.equal(profileNoteQuote(null), '（空）')
})

test('profileNoteBody 仅 note 且 content 非空', () => {
  assert.equal(profileNoteBody({ id: 'a', type: 'note', content: '正文' }), '正文')
  assert.equal(profileNoteBody({ id: 'a', type: 'underline', content: '正文' }), '')
  assert.equal(profileNoteBody({ id: 'a', type: 'note' }), '')
})

test('profileNoteMeta 书目 · 章节 · 日期(formatStatDate 口径)', () => {
  const meta = profileNoteMeta({
    id: 'a', type: 'note', bookName: '测试书 A', chapterTitle: '第一章',
    updatedAt: '2025-12-20T08:00:00',
  })
  assert.ok(meta.includes('测试书 A'), meta)
  assert.ok(meta.includes('第一章'), meta)
  assert.ok(meta.includes('12月20日'), meta)
  assert.ok(meta.split(' · ').length === 3, meta)
})

test('profileNoteMeta 缺省:未知书目/第 N 章/updatedAt||createdAt/—', () => {
  const meta = profileNoteMeta({ id: 'a', type: 'note', createdAt: '2025-12-20T08:00:00' })
  assert.ok(meta.startsWith('未知书目 · 第 1 章 · '), meta)
  const noDate = profileNoteMeta({ id: 'a', type: 'note' })
  assert.ok(noDate.endsWith('· —'), noDate)
  // chapterIndex 数字 → 第 N+1 章(旧 Number(chapterIndex)+1)
  const ch = profileNoteMeta({ id: 'a', type: 'note', chapterIndex: 3 })
  assert.ok(ch.includes('第 4 章'), ch)
  // 非法 chapterIndex 防御:不出 NaN
  const bad = profileNoteMeta({ id: 'a', type: 'note', chapterIndex: 'x' })
  assert.ok(bad.includes('第 1 章') && !bad.includes('NaN'), bad)
})

test('profileNoteItemName tag+quote+meta 恒非空', () => {
  const name = profileNoteItemName({ id: 'a', type: 'underline', quote: '划线原文', bookName: '测试书 A', chapterTitle: '第一章', updatedAt: '2025-12-20T08:00:00' })
  assert.ok(name.startsWith('划线，划线原文，'), name)
  assert.ok(name.length > 0)
  assert.ok(profileNoteItemName({ id: 'b', type: 'note' }).length > 0)
})

// ---------- #t211b 设置入口卡(旧 L11346–11368) ----------

test('设置卡文案常量逐字', () => {
  assert.equal(PROFILE_ENTRIES_TITLE, '设置')
  assert.equal(PROFILE_ENTRIES_SUB, '存储 · 主题 · 关于')
  assert.equal(PROFILE_STORAGE_LOADING, '存储占用统计中…')
})

test('profileStorageQuotaWarning 旧 quota.bytes 口径', () => {
  // quota 为 0 → 空
  assert.equal(profileStorageQuotaWarning(100, 0), '')
  // used/quota < 0.8 → 空
  assert.equal(profileStorageQuotaWarning(79, 100), '')
  // ≥ 0.8 → 百分比文案
  const warn = profileStorageQuotaWarning(85, 100)
  assert.equal(warn, '媒体缓存已用 85%，接近配额，建议按书清理')
  assert.equal(profileStorageQuotaWarning(950, 1000), '媒体缓存已用 95%，接近配额，建议按书清理')
  // 非法值兜底
  assert.equal(profileStorageQuotaWarning('x', 'y'), '')
})

test('profileStorageSummary 无数据/有数据', () => {
  assert.equal(profileStorageSummary(null), PROFILE_STORAGE_LOADING)
  assert.equal(profileStorageSummary(undefined), PROFILE_STORAGE_LOADING)
  const s = profileStorageSummary({ total: { bytes: 5 * 1024 * 1024 }, media: { bytes: 1024 } })
  assert.equal(s, '存储占用 5.0 MB（媒体缓存 1.0 KB）')
})

test('profileThemeName 三主题名(纸白/米黄/夜读)', () => {
  assert.equal(profileThemeName('light'), '纸白')
  assert.equal(profileThemeName('sepia'), '米黄')
  assert.equal(profileThemeName('dark'), '夜读')
  assert.equal(profileThemeName('unknown'), '')
})

test('profileAboutLine 墨读 v版本 · GPL-3.0 · 数据目录', () => {
  assert.equal(profileAboutLine('0.3.0', '/data/books'), '墨读 v0.3.0 · GPL-3.0 · 数据目录 /data/books')
  assert.equal(profileAboutLine('0.3.0', ''), '墨读 v0.3.0 · GPL-3.0 · 数据目录 —')
})

// ---------- #t211b 自动任务卡(旧 L11369–11393) ----------

test('自动任务卡文案常量逐字', () => {
  assert.equal(PROFILE_AUTO_TASK_TITLE, '自动任务')
  assert.equal(PROFILE_AUTO_TASK_SUB, '页面打开时在前台检查，不常驻后台')
})

test('profileAutoTaskIntervalOptions 7 项逐字', () => {
  const opts = profileAutoTaskIntervalOptions()
  assert.deepEqual(opts, [
    { value: 15, label: '每 15 分钟' },
    { value: 30, label: '每 30 分钟' },
    { value: 60, label: '每 1 小时' },
    { value: 180, label: '每 3 小时' },
    { value: 360, label: '每 6 小时' },
    { value: 720, label: '每 12 小时' },
    { value: 1440, label: '每天' },
  ])
})

test('profileAutoTaskTargetOptions 2 项逐字', () => {
  assert.deepEqual(profileAutoTaskTargetOptions(), [
    { value: 'shelf', label: '更新书架目录' },
    { value: 'sources', label: '刷新订阅源' },
  ])
})

test('profileAutoTaskIntervalLabel 命中/未命中', () => {
  assert.equal(profileAutoTaskIntervalLabel(60), '每 1 小时')
  assert.equal(profileAutoTaskIntervalLabel(1440), '每天')
  assert.equal(profileAutoTaskIntervalLabel(45), '45 分钟')
})

test('profileAutoTaskLastText 上次 时间：消息', () => {
  assert.equal(profileAutoTaskLastText({ lastAt: '20:00', lastMessage: '完成' }), '上次 20:00：完成')
  assert.equal(profileAutoTaskLastText(null), '上次 ：')
})

test('profileAutoTaskRunText / profileNotesRefreshText busy 两态', () => {
  assert.equal(profileAutoTaskRunText(false), '立即执行')
  assert.equal(profileAutoTaskRunText(true), '执行中…')
  assert.equal(profileNotesRefreshText(false), '刷新')
  assert.equal(profileNotesRefreshText(true), '加载中…')
})

// ---------- #t211b 清空统计卡(旧 L11394–11409) ----------

test('清空统计卡文案常量逐字', () => {
  assert.equal(PROFILE_STATS_CLEAR_TITLE, '清空统计')
  assert.equal(PROFILE_STATS_CLEAR_SUB, '只清空阅读时长，进度和书签都保留')
  assert.equal(PROFILE_STATS_CLEAR_CONFIRM_TEXT, '确认后会清空全部阅读时长记录。')
})

test('profileStatsClearConfirmText busy 两态', () => {
  assert.equal(profileStatsClearConfirmText(false), '确认清空')
  assert.equal(profileStatsClearConfirmText(true), '清空中…')
})

test('profileNoteEditorSaveDisabled busy 门控', () => {
  assert.equal(profileNoteEditorSaveDisabled({ busy: true }), true)
  assert.equal(profileNoteEditorSaveDisabled({ busy: false }), false)
  assert.equal(profileNoteEditorSaveDisabled(null), false)
})

// ---------- #t211b 字段事件门控(防失焦幽灵动作) ----------

test('profileFieldEmitsValue select 认 change/文本认 input', () => {
  assert.equal(profileFieldEmitsValue('auto-task-interval', 'change'), true)
  assert.equal(profileFieldEmitsValue('auto-task-interval', 'input'), false)
  assert.equal(profileFieldEmitsValue('auto-task-interval', 'blur'), false)
  assert.equal(profileFieldEmitsValue('auto-task-target', 'change'), true)
  assert.equal(profileFieldEmitsValue('note-edit-text', 'input'), true)
  assert.equal(profileFieldEmitsValue('note-edit-text', 'change'), false)
  assert.equal(profileFieldEmitsValue('note-edit-text', 'blur'), false)
  assert.equal(profileFieldEmitsValue('note-edit-text', 'focus'), false)
})

// ---------- #t211b buildProfileView 五段新状态归一 ----------

test('buildProfileView 缺省:五段新状态全兜底', () => {
  for (const input of [null, undefined, {}]) {
    const v = buildProfileView(input)
    assert.deepEqual(v.notes, { list: [], busy: false, error: '' })
    assert.deepEqual(v.noteEditor, { open: false, noteId: '', text: '', quote: '', busy: false })
    assert.deepEqual(v.settings, { storageSummary: '', quotaWarning: '', version: '', dataDir: '', theme: '' })
    assert.deepEqual(v.autoTask, { enabled: false, intervalMinutes: 0, target: '', busy: false, notice: '', lastAt: '', lastMessage: '' })
    assert.deepEqual(v.statsClear, { open: false, busy: false })
  }
})

test('buildProfileView notes.list 归一:其余字段原样保留/type 非法归 note', () => {
  const v = buildProfileView({
    notes: {
      list: [
        { id: 'n1', type: 'underline', quote: '划线原文', bookName: '测试书 A', chapterTitle: '第一章', chapterIndex: 0, updatedAt: '2025-12-20T08:00:00', extraField: 42 },
        { id: 'n2', type: 'bogus', content: '正文', createdAt: '2025-12-21T09:00:00' },
        null, 'junk',
      ],
      busy: true,
      error: 42,
    },
  })
  assert.equal(v.notes.busy, true)
  assert.equal(v.notes.error, '42')
  assert.equal(v.notes.list.length, 2)
  assert.equal(v.notes.list[0].type, 'underline')
  assert.equal(v.notes.list[0].extraField, 42) // 其余字段原样保留
  assert.equal(v.notes.list[1].type, 'note') // 非法 type 归 note
  assert.equal(v.notes.list[1].chapterIndex, undefined)
})

test('buildProfileView noteEditor/settings/autoTask/statsClear 归一', () => {
  const v = buildProfileView({
    noteEditor: { open: true, noteId: 'n2', text: '正文', quote: '引文', busy: true },
    settings: { storageSummary: '存储占用 1.0 MB（媒体缓存 1.0 KB）', quotaWarning: 'x', version: '0.3.0', dataDir: '/d', theme: 'sepia' },
    autoTask: { enabled: true, intervalMinutes: '60', target: 'shelf', busy: false, notice: '', lastAt: '20:00', lastMessage: '完成' },
    statsClear: { open: true, busy: false },
  })
  assert.deepEqual(v.noteEditor, { open: true, noteId: 'n2', text: '正文', quote: '引文', busy: true })
  assert.equal(v.settings.theme, 'sepia')
  assert.equal(v.autoTask.enabled, true)
  assert.equal(v.autoTask.intervalMinutes, 60)
  assert.deepEqual(v.statsClear, { open: true, busy: false })
})

test('buildProfileView 幂等(含五段新状态)', () => {
  const input = {
    notes: { list: [{ id: 'n1', type: 'underline', quote: 'q', chapterIndex: 2 }], busy: true, error: 'e' },
    noteEditor: { open: true, noteId: 'n1', text: 't', quote: 'q', busy: true },
    settings: { version: '0.3.0', theme: 'dark' },
    autoTask: { enabled: true, intervalMinutes: 60, target: 'sources' },
    statsClear: { open: true },
  }
  const once = buildProfileView(input)
  const twice = buildProfileView(once)
  assert.deepEqual(twice, once)
})

test('PROFILE_NODE 新节点 id 前缀齐全且非空', () => {
  assert.equal(PROFILE_NODE.notes, 'profile-notes')
  assert.equal(PROFILE_NODE.notesCount, 'profile-notes-count')
  assert.equal(PROFILE_NODE.notesRefresh, 'notes-refresh')
  assert.equal(PROFILE_NODE.notesError, 'notes-error')
  assert.equal(PROFILE_NODE.notesEmpty, 'notes-empty')
  assert.equal(PROFILE_NODE.noteRowPrefix, 'note-row-')
  assert.equal(PROFILE_NODE.noteJumpPrefix, 'note-jump-')
  assert.equal(PROFILE_NODE.noteEditPrefix, 'note-edit-')
  assert.equal(PROFILE_NODE.noteRemovePrefix, 'note-remove-')
  assert.equal(PROFILE_NODE.noteEditMask, 'note-edit-mask')
  assert.equal(PROFILE_NODE.noteEditClose, 'note-edit-close')
  assert.equal(PROFILE_NODE.noteEditQuote, 'note-edit-quote')
  assert.equal(PROFILE_NODE.noteEditText, 'note-edit-text')
  assert.equal(PROFILE_NODE.noteEditSave, 'note-edit-save')
  assert.equal(PROFILE_NODE.noteEditCancel, 'note-edit-cancel')
  assert.equal(PROFILE_NODE.entries, 'profile-entries')
  assert.equal(PROFILE_NODE.storageSummary, 'profile-storage-summary')
  assert.equal(PROFILE_NODE.storageWarning, 'profile-storage-warning')
  assert.equal(PROFILE_NODE.profileStorage, 'profile-storage')
  assert.equal(PROFILE_NODE.profileAutoTaskBtn, 'profile-auto-task')
  assert.equal(PROFILE_NODE.profileAboutButton, 'profile-about-button')
  assert.equal(PROFILE_NODE.profileThemePrefix, 'profile-theme-')
  assert.equal(PROFILE_NODE.profileAbout, 'profile-about')
  assert.equal(PROFILE_NODE.autoTaskCard, 'auto-task-card')
  assert.equal(PROFILE_NODE.autoTaskEnabled, 'auto-task-enabled')
  assert.equal(PROFILE_NODE.autoTaskInterval, 'auto-task-interval')
  assert.equal(PROFILE_NODE.autoTaskTarget, 'auto-task-target')
  assert.equal(PROFILE_NODE.autoTaskRun, 'auto-task-run')
  assert.equal(PROFILE_NODE.autoTaskNotice, 'auto-task-notice')
  assert.equal(PROFILE_NODE.autoTaskLast, 'auto-task-last')
  assert.equal(PROFILE_NODE.statsClear, 'stats-clear')
  assert.equal(PROFILE_NODE.statsClearOpen, 'stats-clear-open')
  assert.equal(PROFILE_NODE.statsClearConfirm, 'stats-clear-confirm')
  assert.equal(PROFILE_NODE.statsClearCancel, 'stats-clear-cancel')
  for (const v of Object.values(PROFILE_NODE)) assert.ok(String(v).length > 0)
})

// ---------- buildProfileView 归一 ----------

test('buildProfileView null/undefined 全缺省安全', () => {
  for (const input of [null, undefined]) {
    const v = buildProfileView(input)
    assert.equal(v.busy, false)
    assert.equal(v.error, '')
    assert.equal(v.hasStats, false)
    assert.equal(v.todayMs, 0)
    assert.equal(v.totalMs, 0)
    assert.equal(v.last30Ms, 0)
    assert.equal(v.streak, 0)
    assert.equal(v.hours.length, 24)
    assert.ok(v.hours.every((x) => x === 0))
    assert.deepEqual(v.last7Days, [])
    assert.deepEqual(v.heat, [])
    assert.deepEqual(v.books, [])
    assert.equal(v.booksExpanded, false)
    assert.deepEqual(v.sessions, [])
    assert.deepEqual(v.shortcuts, { sourcesCount: 0, storageBytes: 0, rssUnread: 0 })
  }
})

test('buildProfileView 非法类型归一', () => {
  const v = buildProfileView({
    busy: 'yes', error: 42, todayMs: '123', totalMs: 'abc', last30Ms: null,
    streak: '5', hours: 'x', last7Days: 'y', heat: 7, books: 5,
    booksExpanded: 'yes', sessions: [null, { ms: '9' }], shortcuts: 'z',
  })
  assert.equal(v.busy, false)
  assert.equal(v.error, '42')
  assert.equal(v.todayMs, 123)
  assert.equal(v.totalMs, 0)
  assert.equal(v.last30Ms, 0)
  assert.equal(v.streak, 5)
  assert.equal(v.hours.length, 24)
  assert.deepEqual(v.last7Days, [])
  assert.deepEqual(v.heat, [])
  assert.deepEqual(v.books, [])
  assert.equal(v.booksExpanded, false)
  // sessions:[null, {ms:'9'}] → null 丢弃,'9'→9,其余缺省。
  assert.equal(v.sessions.length, 1)
  assert.equal(v.sessions[0].ms, 9)
  assert.equal(v.sessions[0].bookId, '')
  assert.deepEqual(v.shortcuts, { sourcesCount: 0, storageBytes: 0, rssUnread: 0 })
})

test('buildProfileView hasStats 推导与显式优先', () => {
  assert.equal(buildProfileView({}).hasStats, false)
  assert.equal(buildProfileView({ totalMs: 100 }).hasStats, true)
  assert.equal(buildProfileView({ books: [{ bookId: 'b' }] }).hasStats, true)
  assert.equal(buildProfileView({ sessions: [{ bookId: 'b', start: '', end: '', ms: 0 }] }).hasStats, true)
  assert.equal(buildProfileView({ hasStats: true }).hasStats, true)
  assert.equal(buildProfileView({ hasStats: false, totalMs: 100 }).hasStats, false)
})

test('buildProfileView books/sessions/shortcuts 字段归一', () => {
  const v = buildProfileView({
    hasStats: true,
    books: [{
      bookId: 'b1', name: '书', readMs: '100', percent: '50',
      chapterTitle: undefined, chapterIndex: '2', lastReadAt: null, deleted: 'yes',
    }],
    sessions: [{ bookId: 'b1', bookName: '书', start: '2026-06-15T08:30:00', end: '2026-06-15T09:00:00', ms: '5', chapterTitle: null }],
    shortcuts: { sourcesCount: '5', storageBytes: '2048', rssUnread: '3' },
  })
  assert.deepEqual(v.books[0], {
    bookId: 'b1', name: '书', readMs: 100, percent: 50,
    chapterTitle: '', chapterIndex: 2, lastReadAt: '', deleted: false,
  })
  assert.deepEqual(v.sessions[0], {
    bookId: 'b1', bookName: '书', start: '2026-06-15T08:30:00', end: '2026-06-15T09:00:00',
    ms: 5, chapterTitle: '',
  })
  assert.deepEqual(v.shortcuts, { sourcesCount: 5, storageBytes: 2048, rssUnread: 3 })
})

test('buildProfileView 55 本:收起可见 50/展开 55(经 profileVisibleBooks)', () => {
  const books = mkBooks(55)
  const collapsed = buildProfileView({ hasStats: true, books })
  assert.equal(collapsed.books.length, 55)
  assert.equal(profileVisibleBooks(collapsed.books, collapsed.booksExpanded).length, 50)
  const expanded = buildProfileView({ hasStats: true, books, booksExpanded: true })
  assert.equal(profileVisibleBooks(expanded.books, expanded.booksExpanded).length, 55)
})

test('buildProfileView 幂等', () => {
  const input = {
    hasStats: true, busy: false, error: '', todayMs: 1000, totalMs: 2000, last30Ms: 1500,
    streak: 3, hours: [1, 2], last7Days: [{ date: '2026-06-15', label: '一', ms: 10 }],
    heat: [{ date: '2026-06-15', ms: 10 }], books: mkBooks(3), booksExpanded: false,
    sessions: [{ bookId: 'b1', bookName: '书', start: '2026-06-15T08:30:00', end: '2026-06-15T09:00:00', ms: 5, chapterTitle: 'x' }],
    shortcuts: { sourcesCount: 2, storageBytes: 1024, rssUnread: 1 },
  }
  const once = buildProfileView(input)
  const twice = buildProfileView(once)
  assert.deepEqual(twice, once)
})
