import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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
  // #t211c 新增(备份卡/导入预览弹窗)
  PROFILE_BACKUP_TITLE,
  PROFILE_BACKUP_SUB,
  PROFILE_BACKUP_NOTE,
  PROFILE_BACKUP_NO_FONT,
  PROFILE_BACKUP_LINK_NOTE,
  PROFILE_BACKUP_PASSWORD_PLACEHOLDER,
  PROFILE_BACKUP_PASSWORD_HINT,
  PROFILE_BACKUP_FULL_LABEL,
  PROFILE_BACKUP_FULL_BUSY,
  PROFILE_BACKUP_LIGHT_LABEL,
  PROFILE_BACKUP_LIGHT_HINT,
  PROFILE_BACKUP_RETRY_LABEL,
  PROFILE_BACKUP_DOWNLOAD_LABEL,
  PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL,
  PROFILE_BACKUP_ERROR_FALLBACK,
  PROFILE_BACKUP_IMPORT_LABEL,
  PROFILE_BACKUP_IMPORT_HINT,
  PROFILE_BACKUP_IMPORT_PASSWORD_PLACEHOLDER,
  PROFILE_BACKUP_IMPORT_ERROR_FALLBACK,
  PROFILE_BACKUP_IMPORT_PREVIEW_TITLE,
  PROFILE_BACKUP_IMPORT_PREVIEW_HEAD,
  PROFILE_BACKUP_IMPORT_PREVIEW_NOTE,
  PROFILE_BACKUP_IMPORT_CONFIRM_LABEL,
  PROFILE_BACKUP_IMPORT_CONFIRM_BUSY,
  PROFILE_BACKUP_IMPORT_CANCEL_LABEL,
  PROFILE_BACKUP_IMPORT_CLOSE_TITLE,
  PROFILE_BACKUP_IMPORT_NOT_INCLUDED_PREFIX,
  BACKUP_IMPORT_SETTING_LABELS,
  profileIsBackupRunning,
  profileBackupStatusText,
  profileBackupStageText,
  profileBackupPercent,
  profileIsBackupImportRunning,
  profileBackupImportStatusText,
  profileBackupImportStageText,
  profileBackupImportPercent,
  profileBackupImportRows,
  profileBackupImportSettingLabels,
  profileBackupCoverNote,
  // #t211d WebDAV 纯助手(卡 §6)
  profileWebdavTestText,
  profileIsWebdavTransferRunning,
  profileWebdavTransferStatusText,
  profileWebdavTransferPercent,
  profileWebdavTransferBytesText,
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

test('PROFILE_ACTIONS 穷尽 55 动作且无重复', () => {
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
    // t211c 新增 13 个(备份卡 + 导入预览弹窗)
    'backup-start-full', 'backup-start-light', 'backup-cancel', 'backup-retry',
    'backup-download', 'backup-download-retry',
    'backup-import-start', 'backup-import-retry', 'backup-import-cancel',
    'backup-import-confirm', 'backup-import-dismiss',
    'backup-password', 'backup-import-password',
    // t211d 新增 17 个(WebDAV 卡:字段 6 + 交互 11)
    'webdav-url', 'webdav-username', 'webdav-password',
    'webdav-download-name', 'webdav-download-password', 'webdav-allow-private',
    'webdav-save', 'webdav-test',
    'webdav-clear-open', 'webdav-clear-confirm', 'webdav-clear-cancel',
    'webdav-upload', 'webdav-download',
    'webdav-transfer-cancel', 'webdav-transfer-confirm',
    'webdav-transfer-dismiss', 'webdav-transfer-retry',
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
  // #t211d WebDAV 文本字段只认 input(防 blur 派生幽灵动作)。
  for (const id of ['webdav-url', 'webdav-username', 'webdav-password', 'webdav-download-name', 'webdav-download-password']) {
    assert.equal(profileFieldEmitsValue(id, 'input'), true, id)
    assert.equal(profileFieldEmitsValue(id, 'change'), false, id)
    assert.equal(profileFieldEmitsValue(id, 'blur'), false, id)
  }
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
  // #t211c 备份卡节点
  assert.equal(PROFILE_NODE.backup, 'profile-backup')
  assert.equal(PROFILE_NODE.backupNote, 'backup-note')
  assert.equal(PROFILE_NODE.backupNoFont, 'backup-no-font')
  assert.equal(PROFILE_NODE.backupPassword, 'backup-password')
  assert.equal(PROFILE_NODE.backupStartFull, 'backup-start-full')
  assert.equal(PROFILE_NODE.backupStartLight, 'backup-start-light')
  assert.equal(PROFILE_NODE.backupMessage, 'backup-message')
  assert.equal(PROFILE_NODE.backupProgress, 'backup-progress')
  assert.equal(PROFILE_NODE.backupStatus, 'backup-status')
  assert.equal(PROFILE_NODE.backupStage, 'backup-stage')
  assert.equal(PROFILE_NODE.backupSkippedCovers, 'backup-skipped-covers')
  assert.equal(PROFILE_NODE.backupError, 'backup-error')
  assert.equal(PROFILE_NODE.backupRetry, 'backup-retry')
  assert.equal(PROFILE_NODE.backupCancel, 'backup-cancel')
  assert.equal(PROFILE_NODE.backupDownload, 'backup-download')
  assert.equal(PROFILE_NODE.backupDownloadRetry, 'backup-download-retry')
  assert.equal(PROFILE_NODE.backupFileName, 'backup-file-name')
  assert.equal(PROFILE_NODE.backupImportStart, 'backup-import-start')
  assert.equal(PROFILE_NODE.backupImportPassword, 'backup-import-password')
  assert.equal(PROFILE_NODE.backupImportMessage, 'backup-import-message')
  assert.equal(PROFILE_NODE.backupImportProgress, 'backup-import-progress')
  assert.equal(PROFILE_NODE.backupImportStatus, 'backup-import-status')
  assert.equal(PROFILE_NODE.backupImportStage, 'backup-import-stage')
  assert.equal(PROFILE_NODE.backupImportError, 'backup-import-error')
  assert.equal(PROFILE_NODE.backupImportRetry, 'backup-import-retry')
  assert.equal(PROFILE_NODE.backupImportCancel, 'backup-import-cancel')
  // #t211c 导入预览弹窗节点
  assert.equal(PROFILE_NODE.backupImportMask, 'backup-import-mask')
  assert.equal(PROFILE_NODE.backupImportPreview, 'backup-import-preview')
  assert.equal(PROFILE_NODE.backupImportClose, 'backup-import-close')
  assert.equal(PROFILE_NODE.backupImportRowPrefix, 'backup-import-row-')
  assert.equal(PROFILE_NODE.backupImportTheme, 'backup-import-theme')
  assert.equal(PROFILE_NODE.backupImportCover, 'backup-import-cover')
  assert.equal(PROFILE_NODE.backupImportFont, 'backup-import-font')
  assert.equal(PROFILE_NODE.backupImportSettings, 'backup-import-settings')
  assert.equal(PROFILE_NODE.backupNotIncluded, 'backup-not-included')
  assert.equal(PROFILE_NODE.backupImportWarningPrefix, 'backup-import-warning-')
  assert.equal(PROFILE_NODE.backupImportDismiss, 'backup-import-dismiss')
  assert.equal(PROFILE_NODE.backupImportConfirm, 'backup-import-confirm')
  // #t211d WebDAV 卡节点(卡 §4:39 个)
  assert.equal(PROFILE_NODE.profileWebdav, 'profile-webdav')
  assert.equal(PROFILE_NODE.webdavStatus, 'webdav-status')
  assert.equal(PROFILE_NODE.webdavNote, 'webdav-note')
  assert.equal(PROFILE_NODE.webdavUrl, 'webdav-url')
  assert.equal(PROFILE_NODE.webdavUsername, 'webdav-username')
  assert.equal(PROFILE_NODE.webdavPassword, 'webdav-password')
  assert.equal(PROFILE_NODE.webdavAllowPrivate, 'webdav-allow-private')
  assert.equal(PROFILE_NODE.webdavPrivateNote, 'webdav-private-note')
  assert.equal(PROFILE_NODE.webdavSave, 'webdav-save')
  assert.equal(PROFILE_NODE.webdavTest, 'webdav-test')
  assert.equal(PROFILE_NODE.webdavClearOpen, 'webdav-clear-open')
  assert.equal(PROFILE_NODE.webdavClearConfirm, 'webdav-clear-confirm')
  assert.equal(PROFILE_NODE.webdavClearCancel, 'webdav-clear-cancel')
  assert.equal(PROFILE_NODE.webdavTestResult, 'webdav-test-result')
  assert.equal(PROFILE_NODE.webdavError, 'webdav-error')
  assert.equal(PROFILE_NODE.webdavMessage, 'webdav-message')
  assert.equal(PROFILE_NODE.webdavTransfer, 'webdav-transfer')
  assert.equal(PROFILE_NODE.webdavTransferNote, 'webdav-transfer-note')
  assert.equal(PROFILE_NODE.webdavUpload, 'webdav-upload')
  assert.equal(PROFILE_NODE.webdavUploadNote, 'webdav-upload-note')
  assert.equal(PROFILE_NODE.webdavDownloadName, 'webdav-download-name')
  assert.equal(PROFILE_NODE.webdavDownload, 'webdav-download')
  assert.equal(PROFILE_NODE.webdavDownloadPassword, 'webdav-download-password')
  assert.equal(PROFILE_NODE.webdavDownloadNote, 'webdav-download-note')
  assert.equal(PROFILE_NODE.webdavTransferProgress, 'webdav-transfer-progress')
  assert.equal(PROFILE_NODE.webdavTransferStatus, 'webdav-transfer-status')
  assert.equal(PROFILE_NODE.webdavTransferDirection, 'webdav-transfer-direction')
  assert.equal(PROFILE_NODE.webdavTransferStage, 'webdav-transfer-stage')
  assert.equal(PROFILE_NODE.webdavTransferBytes, 'webdav-transfer-bytes')
  assert.equal(PROFILE_NODE.webdavTransferPercent, 'webdav-transfer-percent')
  assert.equal(PROFILE_NODE.webdavTransferCancel, 'webdav-transfer-cancel')
  assert.equal(PROFILE_NODE.webdavTransferCancelNote, 'webdav-transfer-cancel-note')
  assert.equal(PROFILE_NODE.webdavTransferConfirmRow, 'webdav-transfer-confirm-row')
  assert.equal(PROFILE_NODE.webdavTransferConfirmNote, 'webdav-transfer-confirm-note')
  assert.equal(PROFILE_NODE.webdavTransferConfirm, 'webdav-transfer-confirm')
  assert.equal(PROFILE_NODE.webdavTransferDismiss, 'webdav-transfer-dismiss')
  assert.equal(PROFILE_NODE.webdavTransferError, 'webdav-transfer-error')
  assert.equal(PROFILE_NODE.webdavTransferRetry, 'webdav-transfer-retry')
  assert.equal(PROFILE_NODE.webdavTransferMessage, 'webdav-transfer-message')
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

// ---------- #t211c 备份卡(旧 DOM @ed34732 L11002–11163 逐字) ----------

test('备份卡文案常量逐字对齐旧 DOM', () => {
  assert.equal(PROFILE_BACKUP_TITLE, '备份')
  assert.equal(PROFILE_BACKUP_SUB, '整包导出 · 一次性下载')
  assert.equal(PROFILE_BACKUP_NOTE, '打包书目、进度、书签、笔记、书源、订阅历史与收藏、分组、设置（含朗读与 TXT 目录规则）、主题、替换规则、字典规则、封面和自定义字体。')
  assert.equal(PROFILE_BACKUP_NO_FONT, '本机没有自定义字体，这次备份不会包含字体文件。')
  assert.equal(PROFILE_BACKUP_LINK_NOTE, '备份生成后提供一次性下载链接，10 分钟内有效，只能下载一次。')
  assert.equal(PROFILE_BACKUP_PASSWORD_PLACEHOLDER, '加密密码（留空不加密）')
  assert.equal(PROFILE_BACKUP_PASSWORD_HINT, '书源含登录 Cookie 时必须设密码')
  assert.equal(PROFILE_BACKUP_FULL_LABEL, '完整备份')
  assert.equal(PROFILE_BACKUP_FULL_BUSY, '处理中…')
  assert.equal(PROFILE_BACKUP_LIGHT_LABEL, '轻量备份')
  assert.equal(PROFILE_BACKUP_LIGHT_HINT, '轻量备份只含书目与阅读进度')
  assert.equal(PROFILE_BACKUP_RETRY_LABEL, '重试')
  assert.equal(PROFILE_BACKUP_DOWNLOAD_LABEL, '下载备份')
  assert.equal(PROFILE_BACKUP_DOWNLOAD_RETRY_LABEL, '重新生成下载链接')
  assert.equal(PROFILE_BACKUP_ERROR_FALLBACK, '备份失败，请重试')
  assert.equal(PROFILE_BACKUP_IMPORT_LABEL, '导入备份')
  assert.equal(PROFILE_BACKUP_IMPORT_HINT, '支持墨读备份、阅读备份与旧书架 JSON')
  assert.equal(PROFILE_BACKUP_IMPORT_PASSWORD_PLACEHOLDER, '加密备份密码（未加密留空）')
  assert.equal(PROFILE_BACKUP_IMPORT_ERROR_FALLBACK, '导入失败')
  assert.equal(PROFILE_BACKUP_IMPORT_PREVIEW_TITLE, '导入备份预览')
  assert.equal(PROFILE_BACKUP_IMPORT_PREVIEW_HEAD, '导入预览')
  assert.equal(PROFILE_BACKUP_IMPORT_PREVIEW_NOTE, '先核对账目，点「开始导入」才会写进本机；取消不会改动任何数据。')
  assert.equal(PROFILE_BACKUP_IMPORT_CONFIRM_LABEL, '开始导入')
  assert.equal(PROFILE_BACKUP_IMPORT_CONFIRM_BUSY, '导入中…')
  assert.equal(PROFILE_BACKUP_IMPORT_CANCEL_LABEL, '取消')
  assert.equal(PROFILE_BACKUP_IMPORT_CLOSE_TITLE, '取消')
  assert.equal(PROFILE_BACKUP_IMPORT_NOT_INCLUDED_PREFIX, '未包含：')
})

test('BACKUP_IMPORT_SETTING_LABELS 34 键逐字对齐旧 DOM', () => {
  const keys = Object.keys(BACKUP_IMPORT_SETTING_LABELS)
  assert.equal(keys.length, 34)
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.theme, '主题')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.customThemes, '自定义主题')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.fontId, '字体')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.fontSize, '字号')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.lineSpacing, '行距')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.indent, '首行缩进')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.kinsoku, '避头尾')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.padding, '页边距')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.dualColumn, '双栏')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.inkMode, '墨水屏')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.pageAnimation, '阅读方式')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.autoPageSeconds, '自动滚动')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.ttsVoice, '朗读音色')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.replaceRules, '替换规则')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.mediaQuotaBytes, '缓存上限')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.webdavUrl, 'WebDAV 地址')
  assert.equal(BACKUP_IMPORT_SETTING_LABELS.webdavAllowPrivate, '允许内网地址')
})

test('profileIsBackupRunning 仅 running/queued', () => {
  assert.equal(profileIsBackupRunning({ status: 'running' }), true)
  assert.equal(profileIsBackupRunning({ status: 'queued' }), true)
  assert.equal(profileIsBackupRunning({ status: 'done' }), false)
  assert.equal(profileIsBackupRunning({ status: 'failed' }), false)
  assert.equal(profileIsBackupRunning({ status: 'cancelled' }), false)
  assert.equal(profileIsBackupRunning(null), false)
  assert.equal(profileIsBackupRunning(undefined), false)
  assert.equal(profileIsBackupRunning('x'), false)
})

test('profileBackupStatusText 全枚举与兜底', () => {
  assert.equal(profileBackupStatusText(null), '')
  assert.equal(profileBackupStatusText(undefined), '')
  assert.equal(profileBackupStatusText({}), '')
  assert.equal(profileBackupStatusText({ status: 'queued' }), '排队中')
  assert.equal(profileBackupStatusText({ status: 'running' }), '备份中')
  assert.equal(profileBackupStatusText({ status: 'done' }), '已完成')
  assert.equal(profileBackupStatusText({ status: 'cancelled' }), '已取消')
  assert.equal(profileBackupStatusText({ status: 'failed' }), '失败')
  assert.equal(profileBackupStatusText({ status: 'weird' }), 'weird')
  assert.equal(profileBackupStatusText({ status: null }), '')
})

test('profileBackupStageText stageText 优先/stage 兜底/空', () => {
  assert.equal(profileBackupStageText(null), '')
  assert.equal(profileBackupStageText({}), '')
  assert.equal(profileBackupStageText({ stageText: '自定义阶段', stage: 'collecting' }), '自定义阶段')
  assert.equal(profileBackupStageText({ stage: 'collecting' }), '整理数据')
  assert.equal(profileBackupStageText({ stage: 'covers' }), '打包封面')
  assert.equal(profileBackupStageText({ stage: 'manifest' }), '写入清单')
  assert.equal(profileBackupStageText({ stage: 'packing' }), '压缩文件')
  assert.equal(profileBackupStageText({ stage: 'unknown' }), '')
  assert.equal(profileBackupStageText({ stage: '' }), '')
})

test('profileBackupPercent 边界(0/负/NaN/超量)', () => {
  assert.equal(profileBackupPercent(null), 0)
  assert.equal(profileBackupPercent({}), 0)
  assert.equal(profileBackupPercent({ total: 0, completed: 5 }), 0)
  assert.equal(profileBackupPercent({ total: 'x', completed: 5 }), 0)
  assert.equal(profileBackupPercent({ total: -10, completed: 5 }), 0)
  assert.equal(profileBackupPercent({ total: 100, completed: 30 }), 30)
  assert.equal(profileBackupPercent({ total: 100, completed: '40' }), 40)
  assert.equal(profileBackupPercent({ total: 3, completed: 1 }), 33)
  assert.equal(profileBackupPercent({ total: 100, completed: 150 }), 100)
  assert.equal(profileBackupPercent({ total: 100 }), 0)
})

test('profileIsBackupImportRunning 与导入状态文案全枚举', () => {
  assert.equal(profileIsBackupImportRunning({ status: 'running' }), true)
  assert.equal(profileIsBackupImportRunning({ status: 'queued' }), true)
  assert.equal(profileIsBackupImportRunning({ status: 'paused' }), false)
  assert.equal(profileIsBackupImportRunning(null), false)
  assert.equal(profileBackupImportStatusText(null), '')
  assert.equal(profileBackupImportStatusText({}), '')
  assert.equal(profileBackupImportStatusText({ status: 'queued' }), '排队中')
  assert.equal(profileBackupImportStatusText({ status: 'running', stage: 'upload' }), '上传中')
  assert.equal(profileBackupImportStatusText({ status: 'running', stage: 'preview' }), '校验中')
  assert.equal(profileBackupImportStatusText({ status: 'running', stage: 'apply' }), '导入中')
  assert.equal(profileBackupImportStatusText({ status: 'running' }), '导入中')
  assert.equal(profileBackupImportStatusText({ status: 'paused' }), '待确认')
  assert.equal(profileBackupImportStatusText({ status: 'done' }), '已完成')
  assert.equal(profileBackupImportStatusText({ status: 'cancelled' }), '已取消')
  assert.equal(profileBackupImportStatusText({ status: 'failed' }), '失败')
  assert.equal(profileBackupImportStatusText({ status: 'weird' }), 'weird')
})

test('profileBackupImportStageText 与导入 percent', () => {
  assert.equal(profileBackupImportStageText(null), '')
  assert.equal(profileBackupImportStageText({}), '')
  assert.equal(profileBackupImportStageText({ stageText: '服务端文案', stage: 'preview' }), '服务端文案')
  assert.equal(profileBackupImportStageText({ stage: 'preview' }), '正在校验备份')
  assert.equal(profileBackupImportStageText({ stage: 'apply' }), '正在写入数据')
  assert.equal(profileBackupImportStageText({ stage: 'upload' }), '')
  assert.equal(profileBackupImportPercent(null), 0)
  assert.equal(profileBackupImportPercent({ total: 0 }), 0)
  assert.equal(profileBackupImportPercent({ total: 200, completed: 50 }), 25)
  assert.equal(profileBackupImportPercent({ total: 200, completed: 260 }), 100)
})

test('profileBackupImportRows 顺序/total>0 过滤/缺键归零/怪 preview', () => {
  assert.deepEqual(profileBackupImportRows(null), [])
  assert.deepEqual(profileBackupImportRows({}), [])
  assert.deepEqual(profileBackupImportRows({ preview: null }), [])
  assert.deepEqual(profileBackupImportRows({ preview: 'x' }), [])
  const rows = profileBackupImportRows({
    preview: {
      notes: { added: 1, updated: 2, skipped: 3, total: 6 },
      books: { added: 5, updated: 0, skipped: 0, total: 5 },
      sources: { added: '1', updated: 0, skipped: 0, total: '1' },
      groups: { added: 0, updated: 0, skipped: 0, total: 0 },
      bookmarks: { total: 2 },
    },
  })
  assert.deepEqual(rows.map((r) => r.key), ['books', 'sources', 'bookmarks', 'notes'])
  assert.deepEqual(rows.map((r) => r.label), ['书目', '书源', '书签', '笔记'])
  assert.deepEqual(rows[0], { key: 'books', label: '书目', added: 5, updated: 0, skipped: 0, total: 5 })
  assert.deepEqual(rows[1], { key: 'sources', label: '书源', added: 1, updated: 0, skipped: 0, total: 1 })
  assert.deepEqual(rows[2], { key: 'bookmarks', label: '书签', added: 0, updated: 0, skipped: 0, total: 2 })
  assert.deepEqual(rows[3], { key: 'notes', label: '笔记', added: 1, updated: 2, skipped: 3, total: 6 })
})

test('profileBackupImportSettingLabels 已知映射/未知回退键/空', () => {
  assert.deepEqual(profileBackupImportSettingLabels(null), [])
  assert.deepEqual(profileBackupImportSettingLabels({}), [])
  assert.deepEqual(profileBackupImportSettingLabels({ preview: { settings: { added: ['theme', 'unknownKey'] } } }), ['主题', 'unknownKey'])
  assert.deepEqual(profileBackupImportSettingLabels({ preview: { settings: { added: [] } } }), [])
  assert.deepEqual(profileBackupImportSettingLabels({ preview: { settings: {} } }), [])
})

test('profileBackupCoverNote 逐字与 0 值', () => {
  assert.equal(profileBackupCoverNote(null), '')
  assert.equal(profileBackupCoverNote({}), '')
  assert.equal(profileBackupCoverNote({ skippedCovers: 0 }), '')
  assert.equal(profileBackupCoverNote({ skippedCovers: 'x' }), '')
  assert.equal(profileBackupCoverNote({ skippedCovers: 3 }), '有 3 张封面因超过 2MB 或取不到未打包')
})

// ---------- buildProfileView 备份归一(#t211c) ----------

test('buildProfileView 备份缺省安全', () => {
  for (const input of [null, undefined, {}]) {
    const v = buildProfileView(input)
    assert.equal(v.backup.hasJob, false)
    assert.equal(v.backup.job, null)
    assert.equal(v.backup.busy, false)
    assert.equal(v.backup.message, '')
    assert.equal(v.backup.password, '')
    assert.equal(v.backup.download, null)
    assert.equal(v.backup.fontCount, 0)
    assert.equal(v.backup.running, false)
    assert.equal(v.backup.statusText, '')
    assert.equal(v.backup.stageText, '')
    assert.equal(v.backup.percent, 0)
    assert.equal(v.backup.skippedNote, '')
    assert.equal(v.backup.error, '')
    assert.equal(v.backup.fileName, '')
    assert.equal(v.backup.light, false)
    assert.equal(v.backupImport.hasJob, false)
    assert.equal(v.backupImport.job, null)
    assert.equal(v.backupImport.preview, null)
    assert.equal(v.backupImport.previewOpen, false)
    assert.deepEqual(v.backupImport.rows, [])
    assert.equal(v.backupImport.themeRow, null)
    assert.equal(v.backupImport.coverCount, 0)
    assert.equal(v.backupImport.fontCount, 0)
    assert.deepEqual(v.backupImport.settingLabels, [])
    assert.deepEqual(v.backupImport.notIncluded, [])
    assert.deepEqual(v.backupImport.warnings, [])
  }
})

test('buildProfileView 备份 job 归一与派生文案', () => {
  const v = buildProfileView({
    backup: {
      job: { status: 'running', stage: 'packing', stageText: '压缩中', total: 100, completed: 60, light: true, skippedCovers: 2 },
      busy: true,
      message: '已开始备份',
      password: 'secret',
      fontCount: 0,
    },
  })
  assert.equal(v.backup.hasJob, true)
  assert.equal(v.backup.running, true)
  assert.equal(v.backup.statusText, '备份中')
  assert.equal(v.backup.stageText, '压缩中')
  assert.equal(v.backup.percent, 60)
  assert.equal(v.backup.skippedNote, '有 2 张封面因超过 2MB 或取不到未打包')
  assert.equal(v.backup.error, '')
  assert.equal(v.backup.light, true)
  assert.equal(v.backup.busy, true)
  assert.equal(v.backup.message, '已开始备份')
  assert.equal(v.backup.password, 'secret')
  assert.equal(v.backup.fontCount, 0)
  // failed 态错误文案兜底。
  const f = buildProfileView({ backup: { job: { status: 'failed' } } })
  assert.equal(f.backup.error, PROFILE_BACKUP_ERROR_FALLBACK)
  const f2 = buildProfileView({ backup: { job: { status: 'failed', error: '磁盘满' } } })
  assert.equal(f2.backup.error, '磁盘满')
  // done 态下载链接。
  const dl = { url: 'https://x/y.zip', fileName: 'b.zip', expiresAt: 123 }
  const dv = buildProfileView({ backup: { job: { status: 'done', fileName: 'b.zip' }, download: dl } })
  assert.equal(dv.backup.download.url, 'https://x/y.zip')
  assert.equal(dv.backup.fileName, 'b.zip')
})

test('buildProfileView 备份怪值防御(非对象 job/非布尔 busy/字符串 password)', () => {
  const v = buildProfileView({
    backup: {
      job: 'not-an-object', busy: 'yes', message: 42, password: null, download: { url: 7 }, fontCount: '3',
    },
    backupImport: { job: 12, busy: undefined, password: { x: 1 } },
  })
  assert.equal(v.backup.hasJob, false)
  assert.equal(v.backup.job, null)
  assert.equal(v.backup.busy, false)
  assert.equal(v.backup.message, '')
  assert.equal(v.backup.password, '')
  assert.deepEqual(v.backup.download, { url: '7', fileName: '', expiresAt: 0 })
  assert.equal(v.backup.fontCount, 3)
  assert.equal(v.backupImport.hasJob, false)
  assert.equal(v.backupImport.job, null)
  assert.equal(v.backupImport.password, '')
})

test('buildProfileView 导入预览归一(rows/themes/covers/fonts/settings/notIncluded/warnings/previewOpen)', () => {
  const v = buildProfileView({
    backupImport: {
      job: {
        status: 'paused',
        fileName: 'backup.zip',
        preview: {
          books: { added: 10, updated: 2, skipped: 1, total: 13 },
          notes: { added: 0, updated: 0, skipped: 0, total: 0 },
          themes: { total: 3, added: 2, skipped: 1 },
          covers: 5,
          fonts: 2,
          settings: { added: ['theme', 'fontSize', 'mystery'] },
          notIncluded: ['书签', '分组'],
          warnings: ['有 1 个书源不可用', ''],
        },
      },
      busy: false,
      password: 'pw',
    },
  })
  const bi = v.backupImport
  assert.equal(bi.hasJob, true)
  assert.equal(bi.status, 'paused')
  assert.equal(bi.previewOpen, true)
  assert.equal(bi.fileName, 'backup.zip')
  assert.equal(bi.password, 'pw')
  assert.deepEqual(bi.rows.map((r) => r.key), ['books'])
  assert.deepEqual(bi.themeRow, { total: 3, added: 2, skipped: 1 })
  assert.equal(bi.coverCount, 5)
  assert.equal(bi.fontCount, 2)
  assert.deepEqual(bi.settingLabels, ['主题', '字号', 'mystery'])
  assert.deepEqual(bi.notIncluded, ['书签', '分组'])
  assert.deepEqual(bi.warnings, ['有 1 个书源不可用'])
  // running 态不弹预览(status 非 paused)。
  const r = buildProfileView({ backupImport: { job: { status: 'running', preview: { covers: 1 } } } })
  assert.equal(r.backupImport.previewOpen, false)
  // paused 但无 preview 不弹。
  const p = buildProfileView({ backupImport: { job: { status: 'paused' } } })
  assert.equal(p.backupImport.previewOpen, false)
  assert.equal(p.backupImport.preview, null)
  // themes.total=0 不成行;covers=0 不计。
  const z = buildProfileView({ backupImport: { job: { status: 'paused', preview: { themes: { total: 0, added: 0, skipped: 0 }, covers: 0 } } } })
  assert.equal(z.backupImport.themeRow, null)
  assert.equal(z.backupImport.coverCount, 0)
})

test('buildProfileView 备份归一幂等', () => {
  const input = {
    hasStats: true,
    backup: {
      job: { status: 'done', total: 10, completed: 10, fileName: 'b.zip', light: false, skippedCovers: 1 },
      busy: false, message: '好了', password: '', download: { url: 'u', fileName: 'b.zip', expiresAt: 5 }, fontCount: 2,
    },
    backupImport: {
      job: { status: 'paused', preview: { books: { added: 1, updated: 0, skipped: 0, total: 1 }, settings: { added: ['theme'] }, covers: 3 } },
      busy: false, uploading: false, message: '', password: 'p',
    },
  }
  const once = buildProfileView(input)
  const twice = buildProfileView(once)
  assert.deepEqual(twice, once)
})

// ---------- #t211d WebDAV 卡纯助手(旧 App.vue@5a3c335 L3119–3230) ----------

test('profileWebdavTestText 逐字对齐旧 webdavTestText', () => {
  // 有 message + status + elapsedMs。
  assert.equal(profileWebdavTestText({ ok: true, status: 207, elapsedMs: 123, message: 'ok' }), 'ok · HTTP 207 · 123 ms')
  // 无 status(undefined 假值跳过);elapsedMs 0 → '0 ms'。
  assert.equal(profileWebdavTestText({ ok: true, elapsedMs: 0 }), '0 ms')
  // status 0 同样假值跳过(旧 `if (result.status)`)。
  assert.equal(profileWebdavTestText({ ok: false, status: 0, elapsedMs: 5 }), '5 ms')
  // 缺省 message → String(undefined ?? '') = ''(被 filter(Boolean) 滤掉)。
  assert.equal(profileWebdavTestText({ ok: true, status: 200, elapsedMs: 10 }), 'HTTP 200 · 10 ms')
  // elapsedMs NaN → Number(NaN)||0 = 0。
  assert.equal(profileWebdavTestText({ message: 'x', elapsedMs: Number.NaN }), 'x · 0 ms')
  // elapsedMs 数字字符串也收(Number())。
  assert.equal(profileWebdavTestText({ message: 'x', elapsedMs: '150' }), 'x · 150 ms')
  // 全空对象:elapsedMs 支恒在 → '0 ms'(旧 filter(Boolean) 只滤掉空 message)。
  assert.equal(profileWebdavTestText({}), '0 ms')
  // 非对象/null 不抛错(旧 !result 早退;壳层怪值安全)。
  assert.equal(profileWebdavTestText(null), '')
  assert.equal(profileWebdavTestText('yes'), '')
})

test('profileIsWebdavTransferRunning 对齐旧 isWebdavTransferRunning', () => {
  assert.equal(profileIsWebdavTransferRunning({ status: 'running' }), true)
  assert.equal(profileIsWebdavTransferRunning({ status: 'queued' }), true)
  assert.equal(profileIsWebdavTransferRunning({ status: 'paused' }), false)
  assert.equal(profileIsWebdavTransferRunning({ status: 'done' }), false)
  assert.equal(profileIsWebdavTransferRunning({ status: 'failed' }), false)
  assert.equal(profileIsWebdavTransferRunning({ status: 'cancelled' }), false)
  assert.equal(profileIsWebdavTransferRunning(null), false)
  assert.equal(profileIsWebdavTransferRunning({}), false)
})

test('profileWebdavTransferStatusText 全枚举(含 upload/download 两个 running)', () => {
  assert.equal(profileWebdavTransferStatusText(null), '')
  assert.equal(profileWebdavTransferStatusText({ status: 'queued' }), '排队中')
  assert.equal(profileWebdavTransferStatusText({ status: 'running', direction: 'upload' }), '上传中')
  assert.equal(profileWebdavTransferStatusText({ status: 'running', direction: 'download' }), '取回中')
  // direction 缺失/其它 → 取回中(旧三元的 else 支)。
  assert.equal(profileWebdavTransferStatusText({ status: 'running' }), '取回中')
  assert.equal(profileWebdavTransferStatusText({ status: 'paused' }), '待确认')
  assert.equal(profileWebdavTransferStatusText({ status: 'done' }), '已完成')
  assert.equal(profileWebdavTransferStatusText({ status: 'cancelled' }), '已取消')
  assert.equal(profileWebdavTransferStatusText({ status: 'failed' }), '失败')
  // 未知 status 兜底 String(status ?? '')。
  assert.equal(profileWebdavTransferStatusText({ status: 'weird' }), 'weird')
  assert.equal(profileWebdavTransferStatusText({}), '')
})

test('profileWebdavTransferPercent 对齐旧 webdavTransferPercent', () => {
  assert.equal(profileWebdavTransferPercent(null), 0)
  assert.equal(profileWebdavTransferPercent({}), 0)
  assert.equal(profileWebdavTransferPercent({ completed: 5, total: 0 }), 0)
  assert.equal(profileWebdavTransferPercent({ completed: 0, total: 100 }), 0)
  assert.equal(profileWebdavTransferPercent({ completed: 50, total: 100 }), 50)
  assert.equal(profileWebdavTransferPercent({ completed: 100, total: 100 }), 100)
  // 负数钳 0;超 100 钳 100。
  assert.equal(profileWebdavTransferPercent({ completed: -5, total: 100 }), 0)
  assert.equal(profileWebdavTransferPercent({ completed: 150, total: 100 }), 100)
  // 四舍五入:1/3 → 33.33 → 33;2/3 → 66.67 → 67。
  assert.equal(profileWebdavTransferPercent({ completed: 1, total: 3 }), 33)
  assert.equal(profileWebdavTransferPercent({ completed: 2, total: 3 }), 67)
  // 小数值字符串(Number())。
  assert.equal(profileWebdavTransferPercent({ completed: '50', total: '100' }), 50)
  // completed 缺省 → 0。
  assert.equal(profileWebdavTransferPercent({ total: 100 }), 0)
})

test('profileWebdavTransferBytesText 对齐旧 webdavTransferBytesText', () => {
  assert.equal(profileWebdavTransferBytesText(null), '')
  // done=0 → ''(旧 !done 早退)。
  assert.equal(profileWebdavTransferBytesText({ completed: 0, total: 100 }), '')
  assert.equal(profileWebdavTransferBytesText({}), '')
  // 有 total:`fmt(done) / fmt(total)`(<1024 → `N B`)。
  assert.equal(profileWebdavTransferBytesText({ completed: 5, total: 10 }), '5 B / 10 B')
  // 无 total:仅 fmt(done)。
  assert.equal(profileWebdavTransferBytesText({ completed: 5 }), '5 B')
  // total=0 → 无 total 支。
  assert.equal(profileWebdavTransferBytesText({ completed: 5, total: 0 }), '5 B')
  // KB 格式(与 profileFormatBytes 同口径:toFixed(1) → 1.5/3.0)。
  assert.equal(profileWebdavTransferBytesText({ completed: 1536, total: 3072 }), '1.5 KB / 3.0 KB')
  // completed 数字字符串。
  assert.equal(profileWebdavTransferBytesText({ completed: '5', total: '10' }), '5 B / 10 B')
})

// ---------- #t211d buildProfileView webdav 归一 ----------

test('buildProfileView webdav 缺省安全', () => {
  const v = buildProfileView({})
  const w = v.webdav
  assert.ok(w, 'webdav 恒在')
  assert.equal(w.configured, false)
  assert.equal(w.statusText, '未配置')
  assert.equal(w.config, null)
  assert.deepEqual(w.draft, { url: '', username: '', password: '', allowPrivate: false })
  assert.equal(w.saving, false)
  assert.equal(w.busy, false)
  assert.equal(w.message, '')
  assert.equal(w.error, '')
  assert.equal(w.clearOpen, false)
  assert.equal(w.test, null)
  assert.equal(w.latestBackup, null)
  assert.equal(w.downloadName, '')
  assert.equal(w.downloadPassword, '')
  assert.equal(w.saveLabel, '保存')
  assert.equal(w.testLabel, '测试连通')
  assert.equal(w.saveDisabled, false)
  assert.equal(w.testDisabled, true, '草稿 url 空 → 测试禁用')
  assert.equal(w.uploadNote, '先在上方做一次备份，再上传')
  assert.equal(w.uploadDisabled, true, '无备份 → 上传禁用')
  assert.equal(w.downloadDisabled, false)
  assert.equal(w.transfer.hasJob, false)
  assert.equal(w.transfer.statusText, '')
  assert.equal(w.transfer.directionText, '')
  assert.equal(w.transfer.error, '')
  assert.equal(w.transfer.confirmNote, '')
  // 空 name 守卫:关键 name 恒非空。
  assert.ok(w.statusText.length > 0)
})

test('buildProfileView webdav configured/hasPassword/草稿归一', () => {
  // 已配置:config.url 非空。
  const a = buildProfileView({ webdav: { config: { url: 'https://n.example/dav/files/u/mo/', username: 'u', hasPassword: true, allowPrivate: true } } })
  assert.equal(a.webdav.configured, true)
  assert.equal(a.webdav.statusText, '已配置')
  assert.equal(a.webdav.hasPassword, true)
  assert.equal(a.webdav.passwordPlaceholder, '已设置，留空不改')
  assert.equal(a.webdav.config?.allowPrivate, true)
  // url 空串 → 未配置。
  const b = buildProfileView({ webdav: { config: { url: '', hasPassword: false } } })
  assert.equal(b.webdav.configured, false)
  assert.equal(b.webdav.hasPassword, false)
  assert.equal(b.webdav.passwordPlaceholder, '网盘密码')
  // config 非对象 → null。
  const c = buildProfileView({ webdav: { config: 'yes' } })
  assert.equal(c.webdav.config, null)
  assert.equal(c.webdav.configured, false)
  // draft 归一(草稿独立于 config;password 恒 '' 由宿主 reset 决定,壳只透传)。
  const d = buildProfileView({ webdav: { draft: { url: 'u1', username: 'n1', password: 'p1', allowPrivate: true } } })
  assert.deepEqual(d.webdav.draft, { url: 'u1', username: 'n1', password: 'p1', allowPrivate: true })
  // draft 怪值 → 缺省。
  const e = buildProfileView({ webdav: { draft: 'yes' } })
  assert.deepEqual(e.webdav.draft, { url: '', username: '', password: '', allowPrivate: false })
})

test('buildProfileView webdav busy/文案/disabled 联动', () => {
  const a = buildProfileView({ webdav: { saving: true, draft: { url: 'u' } } })
  assert.equal(a.webdav.saveLabel, '保存中…')
  assert.equal(a.webdav.saveDisabled, true)
  assert.equal(a.webdav.testDisabled, false, 'url 非空且非 busy → 可测')
  const b = buildProfileView({ webdav: { busy: true, draft: { url: 'u' } } })
  assert.equal(b.webdav.testLabel, '测试中…')
  assert.equal(b.webdav.testDisabled, true)
  // clearOpen 透传。
  const c = buildProfileView({ webdav: { clearOpen: true } })
  assert.equal(c.webdav.clearOpen, true)
})

test('buildProfileView webdav test 归一(ok/不可用/怪值)', () => {
  const a = buildProfileView({ webdav: { test: { ok: true, code: 'OK', status: 207, elapsedMs: 123, message: 'ok' } } })
  assert.deepEqual(a.webdav.test, { ok: true, code: 'OK', status: 207, elapsedMs: 123, message: 'ok', text: 'ok · HTTP 207 · 123 ms' })
  // ok 非 true → false;status 非有限数 → null。
  const b = buildProfileView({ webdav: { test: { ok: 'yes', status: 'x', elapsedMs: 'abc' } } })
  assert.equal(b.webdav.test?.ok, false)
  assert.equal(b.webdav.test?.status, null)
  assert.equal(b.webdav.test?.elapsedMs, 0)
  assert.equal(b.webdav.test?.text, '0 ms')
  // 非对象 → null。
  const c = buildProfileView({ webdav: { test: 'yes' } })
  assert.equal(c.webdav.test, null)
})

test('buildProfileView webdav uploadNote 两态 + uploadDisabled 三条件 + downloadDisabled', () => {
  // 有备份 done + fileName → note 带文件名,上传可点。
  const a = buildProfileView({ webdav: { latestBackup: { status: 'done', fileName: 'b.zip', id: '1' }, backup: { job: { status: 'done', fileName: 'b.zip' } } } })
  assert.equal(a.webdav.uploadNote, '当前备份：b.zip')
  assert.equal(a.webdav.uploadDisabled, false)
  // latestBackup 非 done(即便 backup job done)→ 禁用 + 缺省 note。
  const b = buildProfileView({ webdav: { latestBackup: { status: 'running', fileName: 'b.zip' } } })
  assert.equal(b.webdav.uploadNote, '先在上方做一次备份，再上传')
  assert.equal(b.webdav.uploadDisabled, true)
  // done 但无 fileName → 禁用(旧 `latestBackup?.fileName` 真值才显示 note,且 uploadDisabled 以 status==='done' 为准……见下)。
  const c = buildProfileView({ webdav: { latestBackup: { status: 'done' } } })
  assert.equal(c.webdav.uploadNote, '先在上方做一次备份，再上传', 'done 但无 fileName → 缺省 note')
  // transfer busy → 上传/取回均禁用。
  const d = buildProfileView({ webdav: { transfer: { busy: true, job: { status: 'done', fileName: 'b.zip' } }, latestBackup: { status: 'done', fileName: 'b.zip' } } })
  assert.equal(d.webdav.uploadDisabled, true)
  assert.equal(d.webdav.downloadDisabled, true)
  // transfer job running → 禁用(即便 busy false)。
  const e = buildProfileView({ webdav: { transfer: { job: { status: 'running', direction: 'upload' } }, latestBackup: { status: 'done', fileName: 'b.zip' } } })
  assert.equal(e.webdav.uploadDisabled, true)
  assert.equal(e.webdav.downloadDisabled, true)
  // latestBackup 缺省 + job done → 取回可点(取回不依赖本地备份)。
  const f = buildProfileView({ webdav: { transfer: { job: { status: 'done', fileName: 'b.zip' } } } })
  assert.equal(f.webdav.downloadDisabled, false)
  assert.equal(f.webdav.uploadDisabled, true, '无 latestBackup → 上传禁用')
})

test('buildProfileView webdav transfer 派生(running/paused/failed/cancelled/done)', () => {
  // running upload:状态/方向/阶段/字节/百分比/进度。
  const a = buildProfileView({ webdav: { transfer: { job: { status: 'running', direction: 'upload', total: 100, completed: 50, stageText: '打包中' } } } })
  const t = a.webdav.transfer
  assert.equal(t.hasJob, true)
  assert.equal(t.running, true)
  assert.equal(t.isRunning, true)
  assert.equal(t.statusText, '上传中')
  assert.equal(t.directionText, '上传到 WebDAV')
  assert.equal(t.stageText, '打包中')
  assert.equal(t.bytesText, '50 B / 100 B')
  assert.equal(t.percent, 50)
  assert.equal(t.hasTotal, true)
  assert.equal(t.error, '')
  assert.equal(t.paused, false)
  assert.equal(t.failed, false)
  assert.equal(t.cancelled, false)
  assert.equal(t.done, false)
  assert.equal(t.confirmNote, '')
  // paused:确认行文案带 fileName;方向取回。
  const b = buildProfileView({ webdav: { transfer: { job: { status: 'paused', direction: 'download', fileName: 'r.zip' } } } })
  assert.equal(b.webdav.transfer.paused, true)
  assert.equal(b.webdav.transfer.directionText, '从 WebDAV 取回')
  assert.equal(b.webdav.transfer.confirmNote, '远端已有 r.zip，覆盖会替换旧备份。')
  // failed:缺省错误兜底;带 error 用原值。
  const c = buildProfileView({ webdav: { transfer: { job: { status: 'failed' } } } })
  assert.equal(c.webdav.transfer.failed, true)
  assert.equal(c.webdav.transfer.error, '上传下载失败，请重试')
  const d = buildProfileView({ webdav: { transfer: { job: { status: 'failed', error: '连不上' } } } })
  assert.equal(d.webdav.transfer.error, '连不上')
  // cancelled / done。
  const e = buildProfileView({ webdav: { transfer: { job: { status: 'cancelled' } } } })
  assert.equal(e.webdav.transfer.cancelled, true)
  assert.equal(e.webdav.transfer.retryAvailable, true)
  const f = buildProfileView({ webdav: { transfer: { job: { status: 'done', direction: 'download', fileName: 'r.zip' } } } })
  assert.equal(f.webdav.transfer.done, true)
  assert.equal(f.webdav.transfer.fileName, 'r.zip')
  // queued:排队中。
  const g = buildProfileView({ webdav: { transfer: { job: { status: 'queued' } } } })
  assert.equal(g.webdav.transfer.statusText, '排队中')
  assert.equal(g.webdav.transfer.isRunning, true)
  // 怪值:job 非对象 → 无 job;job 无 status → 空文案不抛错。
  const h = buildProfileView({ webdav: { transfer: { job: 'yes' } } })
  assert.equal(h.webdav.transfer.hasJob, false)
  assert.equal(h.webdav.transfer.statusText, '')
  const i = buildProfileView({ webdav: { transfer: { job: {} } } })
  assert.equal(i.webdav.transfer.hasJob, true)
  assert.equal(i.webdav.transfer.statusText, '')
  // transfer 容器怪值。
  const j = buildProfileView({ webdav: { transfer: 'yes' } })
  assert.equal(j.webdav.transfer.hasJob, false)
  // transfer message 透传。
  const k = buildProfileView({ webdav: { transfer: { message: '已取消，临时文件已清理' } } })
  assert.equal(k.webdav.transfer.message, '已取消，临时文件已清理')
})

test('buildProfileView webdav 归一幂等', () => {
  const input = {
    hasStats: true,
    webdav: {
      config: { url: 'https://n/dav/', username: 'u', hasPassword: true, allowPrivate: true },
      draft: { url: 'https://n/dav/', username: 'u', password: '', allowPrivate: false },
      saving: false, busy: true, message: 'm', error: 'e', clearOpen: true,
      test: { ok: true, code: 'OK', status: 207, elapsedMs: 12, message: 'ok' },
      latestBackup: { status: 'done', fileName: 'b.zip', id: '1' },
      transfer: { job: { status: 'running', direction: 'upload', total: 100, completed: 50 }, busy: true, message: 'tm' },
      downloadName: 'r.zip', downloadPassword: 'pw',
    },
  }
  const once = buildProfileView(input)
  const twice = buildProfileView(once)
  assert.deepEqual(twice, once)
})

// ---------- #t211f1 App 源与壳契约同源(纯文本断言;期望值取自 bindings PROFILE_ACTIONS,非自算) ----------

const APP_VUE_SOURCE = readFileSync(
  fileURLToPath(new URL('../src/web/app/App.vue', import.meta.url)),
  'utf8',
)

/** 提取顶层函数体:从 `function <name>` 起到列 0 的 `}`(本仓库顶层函数收尾口径)。 */
function appVueFunctionBody(name) {
  const start = APP_VUE_SOURCE.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `App.vue 应有 function ${name}`)
  const end = APP_VUE_SOURCE.indexOf('\n}\n', start)
  assert.notEqual(end, -1, `function ${name} 应有列 0 收尾`)
  return APP_VUE_SOURCE.slice(start, end)
}

test('#t211f1 App.vue:isShellRoute 含 profile 且不含 storage(storage 归 t211f2)', () => {
  const body = appVueFunctionBody('isShellRoute')
  assert.match(body, /'profile'/)
  assert.doesNotMatch(body, /'storage'/)
})

test('#t211f1 App.vue:滚存变量与壳挂载 profile 分支存在', () => {
  assert.match(APP_VUE_SOURCE, /let savedProfileScroll = 0/)
  const mount = appVueFunctionBody('mountHomeShell')
  // startRoute 联合含 'profile';options 传 profile 视图与 onProfileAction;补偿 updateProfile。
  assert.match(mount, /view\.value === 'profile' \? 'profile'/)
  assert.match(mount, /profile: buildProfileView\(profileBindingsInput\(\)\)/)
  assert.match(mount, /onProfileAction: \(action: ProfileAction, payload\?: string\) => runProfileAction\(action, payload\)/)
  assert.match(mount, /handle\.updateProfile\(buildProfileView\(profileBindingsInput\(\)\)\)/)
  assert.match(mount, /startRoute === 'profile' \? savedProfileScroll/)
})

test('#t211f1 App.vue:profileShellView watch 推 updateProfile(仿 sourcesShellView)', () => {
  assert.match(APP_VUE_SOURCE, /const profileShellView = computed\(\(\) => buildProfileView\(profileBindingsInput\(\)\)\)/)
  const watchBlock = APP_VUE_SOURCE.slice(
    APP_VUE_SOURCE.indexOf('watch(profileShellView'),
    APP_VUE_SOURCE.indexOf('watch(profileShellView') + 400,
  )
  assert.match(watchBlock, /handle\.updateProfile\(nextView\)/)
})

test('#t211f1 App.vue:profileBindingsInput 喂全 ProfileViewInput 顶层字段', () => {
  const body = appVueFunctionBody('profileBindingsInput')
  // 顶层字段名逐项对照 bindings ProfileViewInput(t211a–t211d 契约),缺一项旧行就消失。
  for (const key of [
    'busy', 'error', 'hasStats', 'todayMs', 'totalMs', 'last30Ms', 'streak', 'hours',
    'last7Days', 'heat', 'books', 'booksExpanded', 'sessions', 'shortcuts', 'notes',
    'noteEditor', 'settings', 'autoTask', 'statsClear', 'backup', 'backupImport', 'webdav',
  ]) {
    assert.ok(new RegExp(`(^|[^A-Za-z])${key}:`).test(body), `profileBindingsInput 缺字段 ${key}`)
  }
  // 嵌套容器字段(壳渲染入口/镜像读取依赖)。
  for (const key of [
    'sourcesCount', 'storageBytes', 'rssUnread',           // shortcuts
    'list', 'noteId', 'quote',                              // notes/noteEditor
    'storageSummary', 'quotaWarning', 'version', 'dataDir', 'theme', // settings
    'intervalMinutes', 'lastAt', 'lastMessage', 'notice',   // autoTask
    'open', 'busy',                                         // statsClear
    'job', 'message', 'password', 'download', 'fontCount',  // backup
    'uploading',                                            // backupImport
    'config', 'draft', 'saving', 'clearOpen', 'test', 'latestBackup', 'transfer',
    'downloadName', 'downloadPassword',                     // webdav
  ]) {
    assert.ok(new RegExp(`(^|[^A-Za-z])${key}:`).test(body), `profileBindingsInput 缺嵌套字段 ${key}`)
  }
})

test('#t211f1 App.vue:runProfileAction switch 覆盖全部 55 个 PROFILE_ACTIONS 且无越界 case', () => {
  const body = appVueFunctionBody('runProfileAction')
  const cases = new Set([...body.matchAll(/case '([A-Za-z0-9-]+)':/g)].map((m) => m[1]))
  for (const action of PROFILE_ACTIONS) {
    assert.ok(cases.has(action), `runProfileAction 缺 case '${action}'`)
  }
  assert.equal(PROFILE_ACTIONS.length, 55, 'PROFILE_ACTIONS 应为 55(卡口径)')
  const known = new Set(PROFILE_ACTIONS)
  for (const c of cases) assert.ok(known.has(c), `runProfileAction 出现越界 case '${c}'`)
})

test('#t211f1 App.vue:旧 profile DOM/note-edit 弹窗已删,storage 段保留,t211f2 不越权', () => {
  assert.doesNotMatch(APP_VUE_SOURCE, /data-testid="profile-pane"/)
  assert.doesNotMatch(APP_VUE_SOURCE, /data-testid="profile-shortcuts"/)
  assert.doesNotMatch(APP_VUE_SOURCE, /data-testid="note-edit-mask"/)
  assert.doesNotMatch(APP_VUE_SOURCE, /data-testid="note-edit-text"/)
  assert.doesNotMatch(APP_VUE_SOURCE, /class="mo-pane mo-profile"/)
  // 旧 storage 段仍在(下一张卡 t211f2 处理)。
  assert.match(APP_VUE_SOURCE, /data-testid="storage-pane"/)
})

test('#t211f1 App.vue:backupImportInput 保留并移到根层(profile 路由隐藏区)', () => {
  assert.match(APP_VUE_SOURCE, /ref="backupImportInput"/)
  assert.match(APP_VUE_SOURCE, /@change="chooseBackupImport"/)
  // 根层隐藏输入区:与 shelf 隐藏输入同构(v-if="view === 'profile'" + display:none)。
  const idx = APP_VUE_SOURCE.indexOf('ref="backupImportInput"')
  assert.notEqual(idx, -1, 'backupImportInput 应存在')
  const window = APP_VUE_SOURCE.slice(Math.max(0, idx - 600), idx)
  assert.match(window, /v-if="view === 'profile'"/)
  assert.match(window, /style="display: none"/)
})

test('#t211f1 App.vue:旧头/旧壳容器条件排除 profile(壳接管后不再渲染)', () => {
  // 旧头 template 与 mo-shell div 的条件都要排除 profile(与 sources/rss 同口径)。
  const headCond = APP_VUE_SOURCE.match(/<template v-if="([^"]*)">\s*<header class="mo-head">/)
  assert.ok(headCond, '旧头 template 应存在')
  assert.match(headCond[1], /view !== 'profile'/)
  const shellCond = APP_VUE_SOURCE.match(/<div v-if="([^"]*)" class="mo-shell"/)
  assert.ok(shellCond, 'mo-shell 容器应存在')
  assert.match(shellCond[1], /view !== 'profile'/)
})

test('#t211f1 App.vue:watch(view)/watch(version) 滚存链含 profile 分支', () => {
  // 文件里有多个 watch(view,…);壳路由滚存 watch 的特征是 isShellRoute(prev)。
  const shellWatchAt = APP_VUE_SOURCE.indexOf('const prevShell = isShellRoute(prev)')
  assert.notEqual(shellWatchAt, -1, '应有壳路由滚存 watch(view)')
  const viewWatch = APP_VUE_SOURCE.slice(shellWatchAt - 200, shellWatchAt + 1400)
  assert.match(viewWatch, /prev === 'profile' && savedProfileScroll = homeShellHandle\.scrollOffset\(\)|prev === 'profile'\) savedProfileScroll = homeShellHandle\.scrollOffset\(\)/)
  const versionWatchAt = APP_VUE_SOURCE.indexOf('watch(version, () =>')
  assert.notEqual(versionWatchAt, -1, '应有 watch(version)')
  const versionWatch = APP_VUE_SOURCE.slice(versionWatchAt, versionWatchAt + 1200)
  assert.match(versionWatch, /view\.value === 'profile' && savedProfileScroll = homeShellHandle\.scrollOffset\(\)|view\.value === 'profile'\) savedProfileScroll = homeShellHandle\.scrollOffset\(\)/)
})
