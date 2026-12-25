import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * GPU 存储页(storage)绑定纯函数单测(#194/t211e,卡 §2/§3):
 * - formatStorageBytes:与旧 App.vue formatBytes(L3401)逐字同源(B/KB/MB/GB/TB,1 位/2 位小数);
 * - storagePercent:旧 storagePercent(L3386)逐字(0 兜底、2 下限、100 上限、四舍五入);
 * - formatExportTime:旧 formatExportTime(L3460)逐字(0/无效→'',MM-DD HH:mm 本地时区);
 * - quotaSourceTextOf:env→环境变量/settings→设置/其它→默认;
 * - storageQuotaWarningOf:旧 storageQuotaWarning(L2350)逐字(无配额/低于 80%→'',80% 触发);
 * - exportFilesTotalOf/storageBooksOf:reduce 求和/books 数组守卫;
 * - buildStorageView:缺省安全(0/空/空态)、幂等(深等价)、怪值('yes'/NaN/null)不抛、
 *   exportFiles 项无 name 安全、book name 缺省「（未命名）」、确认态/忙碌态映射、
 *   clearAll(全部缓存)←clearAllCachesOpen/Busy、clearMedia(清空媒体)←clearAllOpen/Busy;
 * - STORAGE_ACTIONS 穷尽枚举(14 动作);STORAGE_NODE 键值非空且唯一;
 * - 空 name 守卫:列表项/摘要名恒非空(空 name 会使整帧语义中断)。
 *
 * 导入自 dist/test/gpu-storage-bindings.js(build:storage-bindings 产出,ESM)。
 */
const {
  STORAGE_ACTIONS,
  STORAGE_NODE,
  STORAGE_PAGE_TITLE,
  STORAGE_PAGE_SUBTITLE,
  STORAGE_REFRESH_LABEL,
  STORAGE_LOADING_TEXT,
  STORAGE_OVERVIEW_TITLE,
  STORAGE_EXPORTS_TITLE,
  STORAGE_EXPORTS_EMPTY,
  STORAGE_QUOTA_TITLE,
  STORAGE_QUOTA_HINT,
  STORAGE_QUOTA_UNIT,
  STORAGE_QUOTA_ARIA,
  STORAGE_BOOKS_TITLE,
  STORAGE_BOOKS_EMPTY,
  STORAGE_CLEAR_ALL_TITLE,
  STORAGE_CLEAR_ALL_NOTE,
  STORAGE_CLEAR_ALL_WARN,
  STORAGE_CLEAR_MEDIA_TITLE,
  STORAGE_CLEAR_MEDIA_NOTE,
  STORAGE_CLEAR_MEDIA_WARN,
  STORAGE_DELETE_HINT,
  formatStorageBytes,
  storagePercent,
  formatExportTime,
  quotaSourceTextOf,
  storageQuotaWarningOf,
  exportFilesTotalOf,
  storageBooksOf,
  buildStorageView,
  storageQuotaNoteOf,
  STORAGE_SAVING_LABEL,
  STORAGE_DELETING_LABEL,
  STORAGE_CLEANING_LABEL,
} = await import('../dist/test/gpu-storage-bindings.js')

/** 固定本地时间戳,避免时区漂移:new Date(2026, 11, 26, 9, 5) → '12-26 09:05' */
const TS_MORNING = new Date(2026, 11, 26, 9, 5, 0).getTime()
const TS_MIDNIGHT = new Date(2026, 0, 5, 0, 3, 0).getTime()

/** 卡 §1 口径全量夹具:total 12345678/42;text 3456789/17;media 7890123/35 章/4 本;exports 1000000/6;quota 2GB settings;books 3 本含 1 pinned */
function fullUsage() {
  return {
    total: { bytes: 12345678, files: 42 },
    text: { bytes: 3456789, files: 17 },
    media: { bytes: 7890123, entries: 35, books: 4 },
    exports: { bytes: 1000000, files: 6 },
    quota: { bytes: 2147483648, source: 'settings', settingsBytes: 2147483648 },
    books: [
      { bookId: 'b1', name: '测试书一', pinned: true, textBytes: 1024, textCount: 3, mediaBytes: 2048, mediaCount: 5 },
      { bookId: 'b2', name: '测试书二', textBytes: 512, textCount: 1, mediaBytes: 0, mediaCount: 0 },
      { bookId: 'b3', name: '测试书三', textBytes: 0, textCount: 0, mediaBytes: 100, mediaCount: 1 },
    ],
  }
}

function fullExportFiles() {
  return [
    { name: 'a.epub', displayName: 'A 书.epub', size: 12345, mtimeMs: TS_MORNING, deletable: true },
    { name: 'b.pdf', displayName: 'B 报告.pdf', size: 678, mtimeMs: 0, deletable: true },
    { name: 'c.mp3', displayName: 'C 音频.mp3', size: 999999, mtimeMs: TS_MORNING, deletable: false, reason: '正在导出' },
  ]
}

test('formatStorageBytes 与旧 formatBytes 逐字同源', () => {
  assert.equal(formatStorageBytes(0), '0 B')
  assert.equal(formatStorageBytes(512), '512 B')
  assert.equal(formatStorageBytes(1023), '1023 B')
  assert.equal(formatStorageBytes(1024), '1.0 KB')
  assert.equal(formatStorageBytes(1536), '1.5 KB')
  assert.equal(formatStorageBytes(1048575), '1024.0 KB')
  assert.equal(formatStorageBytes(1048576), '1.0 MB')
  assert.equal(formatStorageBytes(3456789), '3.3 MB')
  assert.equal(formatStorageBytes(12345678), '11.8 MB')
  assert.equal(formatStorageBytes(1073741824), '1.0 GB')
  assert.equal(formatStorageBytes(2147483648), '2.0 GB')
  assert.equal(formatStorageBytes(1099511627776), '1.00 TB')
  assert.equal(formatStorageBytes(5 * 1099511627776), '5.00 TB')
  // 怪值兜底(Number(x)||0)
  assert.equal(formatStorageBytes('yes'), '0 B')
  assert.equal(formatStorageBytes(null), '0 B')
  assert.equal(formatStorageBytes(undefined), '0 B')
  assert.equal(formatStorageBytes(NaN), '0 B')
  assert.equal(formatStorageBytes(-5), '-5 B')
  assert.equal(formatStorageBytes('2048'), '2.0 KB')
})

test('storagePercent 与旧 storagePercent 逐字(0 兜底/2 下限/100 上限/四舍五入)', () => {
  assert.equal(storagePercent(3456789, 12345678), 28)
  assert.equal(storagePercent(7890123, 12345678), 64)
  assert.equal(storagePercent(1000000, 12345678), 8)
  assert.equal(storagePercent(0, 12345678), 0)
  assert.equal(storagePercent(3456789, 0), 0)
  assert.equal(storagePercent(0, 0), 0)
  assert.equal(storagePercent(1, 1000), 2) // 0.1% 四舍五入为 0,取下限 2
  assert.equal(storagePercent(100, 50), 100) // 超总量封顶 100
  assert.equal(storagePercent('yes', 1000), 0)
  assert.equal(storagePercent(5, null), 0)
  assert.equal(storagePercent(5, undefined), 0)
})

test('formatExportTime 与旧 formatExportTime 逐字(0/无效→空,MM-DD HH:mm)', () => {
  assert.equal(formatExportTime(TS_MORNING), '12-26 09:05')
  assert.equal(formatExportTime(TS_MIDNIGHT), '01-05 00:03')
  assert.equal(formatExportTime(0), '')
  assert.equal(formatExportTime(null), '')
  assert.equal(formatExportTime(undefined), '')
  assert.equal(formatExportTime('yes'), '')
  assert.equal(formatExportTime(NaN), '')
})

test('quotaSourceTextOf:env→环境变量/settings→设置/其它→默认', () => {
  assert.equal(quotaSourceTextOf('env'), '环境变量')
  assert.equal(quotaSourceTextOf('settings'), '设置')
  assert.equal(quotaSourceTextOf('weird'), '默认')
  assert.equal(quotaSourceTextOf(undefined), '默认')
  assert.equal(quotaSourceTextOf(null), '默认')
  assert.equal(quotaSourceTextOf(42), '默认')
})

test('storageQuotaWarningOf 与旧 storageQuotaWarning 逐字(80% 触发)', () => {
  assert.equal(storageQuotaWarningOf(null), '')
  assert.equal(storageQuotaWarningOf({}), '')
  assert.equal(storageQuotaWarningOf({ media: { bytes: 900 }, quota: { bytes: 1000 } }), '媒体缓存已用 90%，接近配额，建议按书清理')
  assert.equal(storageQuotaWarningOf({ media: { bytes: 800 }, quota: { bytes: 1000 } }), '媒体缓存已用 80%，接近配额，建议按书清理')
  assert.equal(storageQuotaWarningOf({ media: { bytes: 790 }, quota: { bytes: 1000 } }), '')
  assert.equal(storageQuotaWarningOf({ quota: { bytes: 0 } }), '') // 无配额不提示
  assert.equal(storageQuotaWarningOf({ media: { bytes: 1500 }, quota: { bytes: 1000 } }), '媒体缓存已用 150%，接近配额，建议按书清理')
})

test('exportFilesTotalOf/storageBooksOf 守卫', () => {
  assert.equal(exportFilesTotalOf(null), 0)
  assert.equal(exportFilesTotalOf(undefined), 0)
  assert.equal(exportFilesTotalOf('yes'), 0)
  assert.equal(exportFilesTotalOf([]), 0)
  assert.equal(exportFilesTotalOf([{ size: 100 }, { size: '200' }, null, { size: 'yes' }]), 300)
  assert.deepEqual(storageBooksOf(null), [])
  assert.deepEqual(storageBooksOf({}), [])
  assert.deepEqual(storageBooksOf({ books: 'x' }), [])
  assert.deepEqual(storageBooksOf({ books: [{ bookId: 'b1' }] }), [{ bookId: 'b1' }])
})

test('buildStorageView 缺省安全:无 usage → 0/空/空态', () => {
  const v = buildStorageView({})
  assert.equal(v.busy, false)
  assert.equal(v.message, '')
  assert.equal(v.quotaWarning, '')
  assert.equal(v.loading, false)
  assert.equal(v.overview.totalText, '0 B · 0 个文件')
  assert.equal(v.overview.items.length, 3)
  assert.deepEqual(v.overview.items.map((i) => i.key), ['text', 'media', 'exports'])
  for (const item of v.overview.items) {
    assert.equal(item.valueText, '0 B')
    assert.equal(item.percent, 0)
    assert.notEqual(item.label, '')
    assert.notEqual(item.metaText, '')
  }
  assert.equal(v.exports.countText, '0 个 · 0 B')
  assert.equal(v.exports.empty, true)
  assert.deepEqual(v.exports.rows, [])
  assert.equal(v.quota.sourceText, '默认')
  assert.equal(v.quota.currentText, '0 B')
  assert.equal(v.quota.draft, 0)
  assert.equal(v.quota.saving, false)
  assert.equal(v.books.countText, '0 本有缓存')
  assert.equal(v.books.empty, true)
  assert.deepEqual(v.books.rows, [])
  assert.deepEqual(v.clearAll, { open: false, busy: false })
  assert.deepEqual(v.clearMedia, { open: false, busy: false })
})

test('buildStorageView 全量夹具:总览/导出/配额/按书清理逐字口径', () => {
  const v = buildStorageView({ busy: false, message: '统计完成', usage: fullUsage(), exportFiles: fullExportFiles(), quotaDraft: 2 })
  assert.equal(v.busy, false)
  assert.equal(v.message, '统计完成')
  assert.equal(v.loading, false)
  assert.equal(v.quotaWarning, '') // 7890123/2147483648 远低于 80%
  // 占用总览
  assert.equal(v.overview.totalText, '11.8 MB · 42 个文件')
  assert.deepEqual(v.overview.items[0], { key: 'text', label: '文字缓存', valueText: '3.3 MB', metaText: '17 个文件', percent: 28 })
  assert.deepEqual(v.overview.items[1], { key: 'media', label: '媒体缓存', valueText: '7.5 MB', metaText: '35 章 · 4 本', percent: 64 })
  assert.deepEqual(v.overview.items[2], { key: 'exports', label: '导出文件', valueText: '976.6 KB', metaText: '6 个文件', percent: 8 })
  // 导出文件
  assert.equal(v.exports.countText, '3 个 · 989.3 KB')
  assert.equal(v.exports.empty, false)
  assert.equal(v.exports.rows.length, 3)
  assert.deepEqual(v.exports.rows[0], { name: 'a.epub', displayName: 'A 书.epub', metaText: '12.1 KB · 12-26 09:05', deletable: true, reason: '', confirming: false, deleting: false })
  assert.equal(v.exports.rows[1].metaText, '678 B · ') // mtime 0 → 空时间,保留「 · 」与旧 DOM 一致
  assert.equal(v.exports.rows[1].deletable, true)
  assert.equal(v.exports.rows[2].deletable, false)
  assert.equal(v.exports.rows[2].reason, '正在导出')
  // 媒体配额
  assert.equal(v.quota.sourceText, '设置')
  assert.equal(v.quota.currentText, '2.0 GB')
  assert.equal(v.quota.draft, 2)
  assert.equal(v.quota.saving, false)
  // 按书清理
  assert.equal(v.books.countText, '3 本有缓存')
  assert.equal(v.books.empty, false)
  assert.equal(v.books.rows.length, 3)
  assert.equal(v.books.rows[0].bookId, 'b1')
  assert.equal(v.books.rows[0].name, '测试书一')
  assert.equal(v.books.rows[0].pinned, true)
  assert.equal(v.books.rows[0].textText, '文字 1.0 KB · 3 章')
  assert.equal(v.books.rows[0].mediaText, '媒体 2.0 KB · 5 章')
  assert.equal(v.books.rows[1].pinned, false)
  assert.equal(v.books.rows[1].textText, '文字 512 B · 1 章')
  assert.equal(v.books.rows[1].mediaText, '媒体 0 B · 0 章')
  assert.deepEqual(v.clearAll, { open: false, busy: false })
  assert.deepEqual(v.clearMedia, { open: false, busy: false })
})

test('buildStorageView 幂等:buildStorageView(buildStorageView(x)) 深等价', () => {
  const inputs = [
    {},
    { busy: true },
    { busy: false, message: 'x', usage: fullUsage(), exportFiles: fullExportFiles(), quotaDraft: '3.5' },
    { usage: { media: { bytes: 900 }, quota: { bytes: 1000 } } },
    { usage: fullUsage(), exportFiles: fullExportFiles(), deleteTarget: 'a.epub', deleting: 'a.epub', clearBook: 'b2', clearing: 'b2', clearAllCachesOpen: true, clearAllCachesBusy: true, clearAllOpen: true, clearAllBusy: true, quotaSaving: true },
  ]
  for (const input of inputs) {
    const once = buildStorageView(input)
    const twice = buildStorageView(once)
    assert.deepEqual(twice, once, '幂等失败: ' + JSON.stringify(input).slice(0, 80))
  }
})

test('buildStorageView 怪值兜底不抛', () => {
  // usage 非对象
  const v1 = buildStorageView({ usage: 'yes' })
  assert.equal(v1.overview.totalText, '0 B · 0 个文件')
  assert.equal(v1.books.empty, true)
  // exportFiles 非数组
  const v2 = buildStorageView({ exportFiles: 'yes' })
  assert.equal(v2.exports.empty, true)
  assert.deepEqual(v2.exports.rows, [])
  // exportFiles 项无 name/size/mtime → name 兜底 file-N,deletable=false
  const v3 = buildStorageView({ exportFiles: [{ size: 5 }, {}, null] })
  assert.equal(v3.exports.rows.length, 3)
  assert.equal(v3.exports.rows[0].name, 'file-0')
  assert.equal(v3.exports.rows[0].displayName, 'file-0')
  assert.equal(v3.exports.rows[0].metaText, '5 B · ')
  assert.equal(v3.exports.rows[0].deletable, false)
  assert.equal(v3.exports.rows[1].name, 'file-1')
  assert.equal(v3.exports.rows[2].name, 'file-2')
  for (const row of v3.exports.rows) assert.notEqual(row.name, '')
  // book 项缺 bookId/name → book-N /（未命名）,name 非空
  const v4 = buildStorageView({ usage: { books: [{}, { name: '' }, null] } })
  assert.equal(v4.books.rows.length, 3)
  assert.equal(v4.books.rows[0].bookId, 'book-0')
  assert.equal(v4.books.rows[0].name, '（未命名）')
  assert.equal(v4.books.rows[1].name, '（未命名）')
  assert.equal(v4.books.rows[2].name, '（未命名）')
  for (const row of v4.books.rows) assert.notEqual(row.name, '')
  // busy 无 usage → loading;busy 有 usage → 非 loading
  assert.equal(buildStorageView({ busy: true }).loading, true)
  assert.equal(buildStorageView({ busy: true, usage: {} }).loading, false)
  // message 非字符串兜底
  assert.equal(buildStorageView({ message: 42 }).message, '42')
  assert.equal(buildStorageView({ message: null }).message, '')
})

test('buildStorageView 确认态/忙碌态映射(含 clearAll/clearMedia 旧 ref 对应)', () => {
  const v = buildStorageView({
    usage: fullUsage(),
    exportFiles: fullExportFiles(),
    deleteTarget: 'a.epub',
    deleting: 'a.epub',
    clearBook: 'b2',
    clearing: 'b2',
    clearAllCachesOpen: true,
    clearAllCachesBusy: true,
    clearAllOpen: true,
    clearAllBusy: true,
    quotaSaving: true,
  })
  assert.equal(v.exports.rows[0].confirming, true)
  assert.equal(v.exports.rows[0].deleting, true)
  assert.equal(v.exports.rows[1].confirming, false)
  assert.equal(v.books.rows[1].confirming, true)
  assert.equal(v.books.rows[1].clearing, true)
  assert.equal(v.books.rows[0].confirming, false)
  assert.deepEqual(v.clearAll, { open: true, busy: true }) // storageClearAllCachesOpen/Busy → 全部缓存卡
  assert.deepEqual(v.clearMedia, { open: true, busy: true }) // storageClearAllOpen/Busy → 清空媒体卡
  assert.equal(v.quota.saving, true)
  // 只开不忙
  const v2 = buildStorageView({ clearAllCachesOpen: true })
  assert.deepEqual(v2.clearAll, { open: true, busy: false })
  assert.deepEqual(v2.clearMedia, { open: false, busy: false })
})

test('buildStorageView quotaDraft 归一:number/数字串/怪值', () => {
  assert.equal(buildStorageView({ quotaDraft: 2 }).quota.draft, 2)
  assert.equal(buildStorageView({ quotaDraft: '3.5' }).quota.draft, 3.5)
  assert.equal(buildStorageView({ quotaDraft: 0 }).quota.draft, 0)
  assert.equal(buildStorageView({ quotaDraft: 'yes' }).quota.draft, 0)
  assert.equal(buildStorageView({ quotaDraft: null }).quota.draft, 0)
  assert.equal(buildStorageView({ quotaDraft: undefined }).quota.draft, 0)
  assert.equal(buildStorageView({}).quota.draft, 0)
})

test('STORAGE_ACTIONS 穷尽枚举 14 动作', () => {
  const expected = [
    'storage-refresh',
    'export-delete-open', 'export-delete-confirm', 'export-delete-cancel',
    'quota-save',
    'clear-book-open', 'clear-book-confirm', 'clear-book-cancel',
    'clear-all-caches-open', 'clear-all-caches-confirm', 'clear-all-caches-cancel',
    'clear-all-media-open', 'clear-all-media-confirm', 'clear-all-media-cancel',
  ]
  assert.deepEqual([...STORAGE_ACTIONS].sort(), [...expected].sort())
  assert.equal(STORAGE_ACTIONS.length, 14)
  assert.equal(new Set(STORAGE_ACTIONS).size, 14)
  for (const a of STORAGE_ACTIONS) assert.equal(typeof a, 'string')
})

test('STORAGE_NODE 键值非空且唯一;页面常量逐字', () => {
  const values = Object.values(STORAGE_NODE)
  assert.ok(values.length > 0)
  for (const v of values) assert.equal(typeof v, 'string')
  assert.equal(new Set(values).size, values.length, 'STORAGE_NODE 值必须唯一')
  assert.equal(STORAGE_PAGE_TITLE, '空间去哪了')
  assert.equal(STORAGE_PAGE_SUBTITLE, '文字缓存 · 媒体缓存 · 导出文件')
  assert.equal(STORAGE_REFRESH_LABEL, '刷新')
  assert.equal(STORAGE_LOADING_TEXT, '统计中…')
  assert.equal(STORAGE_OVERVIEW_TITLE, '占用总览')
  assert.equal(STORAGE_EXPORTS_TITLE, '导出文件')
  assert.equal(STORAGE_EXPORTS_EMPTY, '还没有导出文件。导出完成后会出现在这里。')
  assert.equal(STORAGE_QUOTA_TITLE, '媒体配额')
  assert.equal(STORAGE_QUOTA_HINT, '填 0 用默认或环境变量')
  assert.equal(STORAGE_QUOTA_UNIT, 'GB')
  assert.equal(STORAGE_QUOTA_ARIA, '媒体配额（GB）')
  assert.equal(STORAGE_BOOKS_TITLE, '按书清理')
  assert.equal(STORAGE_BOOKS_EMPTY, '还没有缓存内容。')
  assert.equal(STORAGE_CLEAR_ALL_TITLE, '全部缓存')
  assert.equal(STORAGE_CLEAR_ALL_NOTE, '文字与媒体一起清空，书架不受影响')
  assert.equal(STORAGE_CLEAR_ALL_WARN, '会删掉全部文字与媒体缓存，包括没有索引的旧文件，确认吗？')
  assert.equal(STORAGE_CLEAR_MEDIA_TITLE, '清空媒体')
  assert.equal(STORAGE_CLEAR_MEDIA_NOTE, '文字缓存与书架不受影响')
  assert.equal(STORAGE_CLEAR_MEDIA_WARN, '会删掉全部媒体文件与索引，确认吗？')
  assert.equal(STORAGE_DELETE_HINT, '删后不能恢复')
  assert.equal(STORAGE_SAVING_LABEL, '保存中…')
  assert.equal(STORAGE_DELETING_LABEL, '删除中…')
  assert.equal(STORAGE_CLEANING_LABEL, '清理中…')
  assert.equal(storageQuotaNoteOf('2.0 GB'), '当前生效 2.0 GB，超过后按最久未读整本清理。')
  assert.equal(storageQuotaNoteOf('0 B'), '当前生效 0 B，超过后按最久未读整本清理。')
})

test('buildStorageView 空态与 warning 夹具', () => {
  // 空态:无 usage、无导出、无书
  const empty = buildStorageView({})
  assert.equal(empty.exports.empty, true)
  assert.equal(empty.books.empty, true)
  // warning 触发
  const w = buildStorageView({ usage: { media: { bytes: 900 }, quota: { bytes: 1000 } } })
  assert.equal(w.quotaWarning, '媒体缓存已用 90%，接近配额，建议按书清理')
  // 空 usage 对象 → overview 仍渲染 0(旧 DOM:usage 为 0 时 overview 仍渲染)
  const zero = buildStorageView({ usage: { total: { bytes: 0, files: 0 } } })
  assert.equal(zero.overview.totalText, '0 B · 0 个文件')
  assert.equal(zero.overview.items.every((i) => i.percent === 0), true)
})
