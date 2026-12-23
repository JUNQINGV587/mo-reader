import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 升级到 GPU 文字阅读后的一次性旧阅读数据清理（#204 / t204e1）单元测试。
 * 全部使用假表/可注入失败的假 db，不联网、不依赖真实 DSH。
 * 前置：npm run build:server（测试 import 的是 dist/server/*）。
 */

const CLEANUP_ID = 'legacy-reading-data-cleared'

/** 保留表清单：清理前后键与值都必须原样不动。 */
const KEPT_TABLES = [
  'books',
  'chapters',
  'sources',
  'dictRules',
  'groups',
  'sourceGroups',
  'readConfigs',
  'subscriptions',
  'jobs',
  'downloadEntries',
  'mediaEntries',
  'autoTasks',
  'appLogs',
]

/**
 * 假表：Map + get/entries/keys/put/delete/deleteMany。
 * - failKeys：删除这些 key 时抛错（模拟后端失败），可事后增删来「恢复」；
 * - noDeleteMany：不提供 deleteMany，覆盖逐 key delete 分支。
 */
function fakeTable(options = {}) {
  const map = new Map()
  const failKeys = options.failKeys ?? new Set()
  const table = {
    map,
    failKeys,
    get: (key) => map.get(key),
    entries: () => map.entries(),
    keys: () => map.keys(),
    put: async (key, value) => {
      map.set(key, value)
    },
    delete: async (key) => {
      if (failKeys.has(key)) throw new Error(`模拟删除失败: ${key}`)
      return map.delete(key)
    },
  }
  if (!options.noDeleteMany) {
    table.deleteMany = async (keys) => {
      let count = 0
      for (const key of keys) {
        if (failKeys.has(key)) throw new Error(`模拟批量删除失败: ${key}`)
        if (map.delete(key)) count += 1
      }
      return count
    }
  }
  return table
}

/** 假 meta 标记表：只需 get/put。 */
function fakeMeta() {
  const map = new Map()
  return {
    map,
    get: (key) => map.get(key),
    put: async (key, value) => {
      map.set(key, value)
    },
  }
}

/** 完整假 db：三张待清表 + 全部保留表 + 假 settings（记录 set 调用次数）。 */
function fakeDb() {
  const meta = fakeMeta()
  const cleared = { notes: fakeTable(), bookmarks: fakeTable(), readRecords: fakeTable() }
  const kept = {}
  for (const name of KEPT_TABLES) kept[name] = fakeTable()
  const settingsState = {
    value: { theme: 'dark', webdavUrl: 'https://dav.example.com/dav', webdavUsername: 'user' },
    setCalls: 0,
  }
  const settings = {
    get: () => settingsState.value,
    set: async (next) => {
      settingsState.setCalls += 1
      settingsState.value = next
    },
  }
  const db = { ...cleared, ...kept, meta, settings }
  return { db, meta, cleared, kept, settingsState }
}

/** 往三张待清表塞旧数据：notes 2 条、bookmarks 3 条、readRecords 4 条。 */
async function seedCleared(tables) {
  await tables.notes.put('n1', { id: 'n1', bookId: 'b1', text: '旧笔记一' })
  await tables.notes.put('n2', { id: 'n2', bookId: 'b1', text: '旧笔记二' })
  await tables.bookmarks.put('k1', { id: 'k1', bookId: 'b1', chapterIndex: 0 })
  await tables.bookmarks.put('k2', { id: 'k2', bookId: 'b1', chapterIndex: 5 })
  await tables.bookmarks.put('k3', { id: 'k3', bookId: 'b2', chapterIndex: 1 })
  await tables.readRecords.put('r1', { id: 'r1', bookId: 'b1', chapterIndex: 3, readMs: 1000 })
  await tables.readRecords.put('r2', { id: 'r2', bookId: 'b1', pdfPage: 7, pdfZoom: 1.2 })
  await tables.readRecords.put('r3', { id: 'r3', bookId: 'b2', dailyMs: 500 })
  await tables.readRecords.put('r4', { id: 'r4', bookId: 'b3', deleted: true })
}

/** 往每张保留表塞两条可辨认记录。 */
async function seedKept(kept) {
  for (const [name, table] of Object.entries(kept)) {
    await table.put(`${name}-1`, { id: `${name}-1`, keep: name })
    await table.put(`${name}-2`, { id: `${name}-2`, keep: name, extra: 42 })
  }
}

const snapshot = (table) => Array.from(table.entries())

test('首次运行：清空 notes/bookmarks/readRecords 并写标记，保留表与设置原样不动', async () => {
  const { clearLegacyReadingDataOnce, LEGACY_READING_DATA_CLEARED_ID } = await import(
    '../dist/server/legacy-reading-cleanup.js'
  )
  assert.equal(LEGACY_READING_DATA_CLEARED_ID, CLEANUP_ID)
  const { db, meta, cleared, kept, settingsState } = fakeDb()
  await seedCleared(cleared)
  await seedKept(kept)
  const keptBefore = Object.fromEntries(Object.entries(kept).map(([name, table]) => [name, snapshot(table)]))
  const settingsBefore = settingsState.value

  const result = await clearLegacyReadingDataOnce(db)

  assert.equal(result.cleared, true)
  assert.deepEqual(result.removed, { notes: 2, bookmarks: 3, readRecords: 4 })
  for (const [name, table] of Object.entries(cleared)) {
    assert.equal(table.map.size, 0, `清空表 ${name} 应为空`)
  }
  const marker = meta.map.get(LEGACY_READING_DATA_CLEARED_ID)
  assert.ok(marker, '应在 meta 写入清理标记')
  assert.equal(marker.id, LEGACY_READING_DATA_CLEARED_ID)
  assert.equal(typeof marker.clearedAt, 'string')
  assert.ok(!Number.isNaN(Date.parse(marker.clearedAt)), 'clearedAt 应为可解析的 ISO 时间')
  for (const [name, table] of Object.entries(kept)) {
    assert.deepEqual(snapshot(table), keptBefore[name], `保留表 ${name} 的键与值应原样不动`)
  }
  assert.equal(settingsState.value, settingsBefore, '全局 settings 不应被改动')
  assert.equal(settingsState.setCalls, 0, '不应调用 settings.set')
})

test('空表也返回准确计数 0 并写标记', async () => {
  const { clearLegacyReadingDataOnce, LEGACY_READING_DATA_CLEARED_ID } = await import(
    '../dist/server/legacy-reading-cleanup.js'
  )
  const { db, meta } = fakeDb()

  const result = await clearLegacyReadingDataOnce(db)

  assert.equal(result.cleared, true)
  assert.deepEqual(result.removed, { notes: 0, bookmarks: 0, readRecords: 0 })
  assert.ok(meta.map.has(LEGACY_READING_DATA_CLEARED_ID), '空数据也应写标记，避免每次启动重复扫描')
})

test('二次运行幂等：升级后新建的数据全部保留、返回 cleared:false、标记不被改写', async () => {
  const { clearLegacyReadingDataOnce, LEGACY_READING_DATA_CLEARED_ID } = await import(
    '../dist/server/legacy-reading-cleanup.js'
  )
  const { db, meta, cleared } = fakeDb()
  await seedCleared(cleared)
  const first = await clearLegacyReadingDataOnce(db)
  assert.equal(first.cleared, true)
  const markerFirst = { ...meta.map.get(LEGACY_READING_DATA_CLEARED_ID) }

  // 升级后用户新建的笔记/书签/进度绝不能被再次清空。
  await db.notes.put('n-new', { id: 'n-new', text: '升级后的新笔记' })
  await db.bookmarks.put('k-new', { id: 'k-new', chapterIndex: 9 })
  await db.readRecords.put('r-new', { id: 'r-new', bookId: 'b9', readMs: 1234 })

  const second = await clearLegacyReadingDataOnce(db)

  assert.equal(second.cleared, false)
  assert.deepEqual(second.removed, { notes: 0, bookmarks: 0, readRecords: 0 })
  assert.deepEqual([...db.notes.entries()], [['n-new', { id: 'n-new', text: '升级后的新笔记' }]])
  assert.deepEqual([...db.bookmarks.entries()], [['k-new', { id: 'k-new', chapterIndex: 9 }]])
  assert.deepEqual([...db.readRecords.entries()], [['r-new', { id: 'r-new', bookId: 'b9', readMs: 1234 }]])
  assert.deepEqual(meta.map.get(LEGACY_READING_DATA_CLEARED_ID), markerFirst, '标记不应被改写（clearedAt 不变）')
})

test('删除失败不写标记，恢复后重试清掉剩余并写标记', async () => {
  const { clearLegacyReadingDataOnce, LEGACY_READING_DATA_CLEARED_ID } = await import(
    '../dist/server/legacy-reading-cleanup.js'
  )
  const meta = fakeMeta()
  const notes = fakeTable()
  const bookmarks = fakeTable({ failKeys: new Set(['k2']) })
  const readRecords = fakeTable()
  const db = { meta, notes, bookmarks, readRecords }
  await seedCleared({ notes, bookmarks, readRecords })

  await assert.rejects(() => clearLegacyReadingDataOnce(db), /模拟批量删除失败/)
  // 失败不写标记。
  assert.equal(meta.map.has(LEGACY_READING_DATA_CLEARED_ID), false, '删除失败不得写标记')
  // 部分删除后的中间态：notes 已清空，bookmarks 剩 k2/k3，readRecords 尚未触碰。
  assert.equal(notes.map.size, 0)
  assert.deepEqual([...bookmarks.map.keys()], ['k2', 'k3'])
  assert.equal(readRecords.map.size, 4)

  // 恢复（撤掉失败注入）后重跑：已清的不再计数，剩余清完并写标记。
  bookmarks.failKeys.clear()
  const retry = await clearLegacyReadingDataOnce(db)

  assert.equal(retry.cleared, true)
  assert.deepEqual(retry.removed, { notes: 0, bookmarks: 2, readRecords: 4 })
  assert.equal(bookmarks.map.size, 0)
  assert.equal(readRecords.map.size, 0)
  const marker = meta.map.get(LEGACY_READING_DATA_CLEARED_ID)
  assert.ok(marker, '重试成功后应写标记')
  assert.equal(marker.id, LEGACY_READING_DATA_CLEARED_ID)
})

test('表无 deleteMany 时逐 key 删除，单 key 失败同样可重试', async () => {
  const { clearLegacyReadingDataOnce, LEGACY_READING_DATA_CLEARED_ID } = await import(
    '../dist/server/legacy-reading-cleanup.js'
  )
  const meta = fakeMeta()
  const notes = fakeTable({ noDeleteMany: true, failKeys: new Set(['n2']) })
  assert.equal(notes.deleteMany, undefined, '该假表不应提供 deleteMany')
  const bookmarks = fakeTable()
  const readRecords = fakeTable()
  const db = { meta, notes, bookmarks, readRecords }
  await notes.put('n1', { id: 'n1' })
  await notes.put('n2', { id: 'n2' })
  await notes.put('n3', { id: 'n3' })

  await assert.rejects(() => clearLegacyReadingDataOnce(db), /模拟删除失败/)
  assert.equal(meta.map.has(LEGACY_READING_DATA_CLEARED_ID), false, '删除失败不得写标记')
  // n1 已逐 key 删除，n2/n3 剩余。
  assert.deepEqual([...notes.map.keys()], ['n2', 'n3'])

  notes.failKeys.clear()
  const retry = await clearLegacyReadingDataOnce(db)

  assert.equal(retry.cleared, true)
  assert.deepEqual(retry.removed, { notes: 2, bookmarks: 0, readRecords: 0 })
  assert.equal(notes.map.size, 0)
  assert.ok(meta.map.has(LEGACY_READING_DATA_CLEARED_ID))
})

test('ReaderDomain：新增 meta 表，域名/版本与原有表不变', async () => {
  const { ReaderDomain } = await import('../dist/server/storage.js')
  assert.equal(ReaderDomain.name, 'mo_reader')
  assert.equal(ReaderDomain.version, 1)
  assert.ok(ReaderDomain.tables.meta, 'ReaderDomain.tables.meta 应存在')
  for (const name of [
    'books',
    'chapters',
    'sources',
    'dict_rules',
    'groups',
    'source_groups',
    'notes',
    'bookmarks',
    'read_records',
    'read_configs',
    'jobs',
    'download_entries',
    'media_entries',
    'subscriptions',
    'auto_tasks',
    'app_logs',
  ]) {
    assert.ok(ReaderDomain.tables[name], `原有表 ${name} 应保留`)
  }
})

test('openReaderStorage 暴露 meta 表句柄', async () => {
  const { openReaderStorage, ReaderDomain } = await import('../dist/server/storage.js')
  const requested = []
  const fakeDomain = {
    table: (name) => {
      requested.push(name)
      return { name }
    },
    global: { get: () => ({}), set: async () => {} },
  }
  const ctx = {
    storageDomain: {
      open: async (spec) => {
        assert.equal(spec, ReaderDomain, '应以 ReaderDomain 规格打开域')
        return fakeDomain
      },
    },
  }

  const db = await openReaderStorage(ctx)

  assert.ok(db.meta, 'openReaderStorage 应返回 meta 表')
  assert.equal(db.meta.name, 'meta')
  assert.ok(requested.includes('meta'), '应以 meta 名请求表句柄')
})