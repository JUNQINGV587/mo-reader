import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 笔记锚点与阅读足迹（#212）的服务端测试：用假数据表直接调 ReaderService。
 * 前置：npm run build:server。
 */

function fakeTable() {
  const map = new Map()
  return {
    map,
    get: (key) => map.get(key),
    has: (key) => map.has(key),
    entries: () => map.entries(),
    keys: () => map.keys(),
    put: async (key, value) => {
      map.set(key, value)
    },
    delete: async (key) => map.delete(key),
  }
}

async function makeService() {
  const { ReaderService } = await import('../dist/server/service.js')
  const books = fakeTable()
  const readRecords = fakeTable()
  const bookmarks = fakeTable()
  const db = {
    books,
    readRecords,
    bookmarks,
    chapters: fakeTable(),
    sources: fakeTable(),
    notes: fakeTable(),
    jobs: fakeTable(),
    downloadEntries: fakeTable(),
    mediaEntries: fakeTable(),
    subscriptions: fakeTable(),
    bookSourceGroups: fakeTable(),
    bookGroups: fakeTable(),
    sourceOverrides: fakeTable(),
    mediaPlayback: fakeTable(),
    stats: fakeTable(),
  }
  const service = Object.create(ReaderService.prototype)
  service.db = db
  await books.put('b1', { id: 'b1', name: '测试书', origin: 'x', bookUrl: 'u', kind: '小说' })
  return { service, db }
}

test('saveNote 按段落区间去重，同段不同区间各留一条', async () => {
  const { service } = await makeService()
  const base = {
    bookId: 'b1',
    chapterIndex: 2,
    chapterTitle: '第二章',
    page: 0,
    type: 'underline',
    quote: '一句话',
    content: '',
    anchor: { chapterIndex: 2, paragraphIndex: 3, start: 2, end: 6, ranges: [{ paragraphIndex: 3, start: 2, end: 6 }] },
  }
  await service.saveNote(base)
  await service.saveNote(base)
  assert.equal([...service.db.notes.keys()].length, 1, '同一区间只留一条')

  await service.saveNote({ ...base, anchor: { ...base.anchor, start: 8, end: 12, ranges: [{ paragraphIndex: 3, start: 8, end: 12 }] } })
  assert.equal([...service.db.notes.keys()].length, 2, '同段不同区间可以各留一条')
})

test('listAllNotes 带书名并按创建时间倒序，updateNote 只改内容', async () => {
  const { service } = await makeService()
  await service.saveNote({ bookId: 'b1', chapterIndex: 0, chapterTitle: '第一章', type: 'note', quote: 'a', content: '旧内容', anchor: { paragraphIndex: 1, start: 0, end: 2 } })
  const [first] = (await service.listAllNotes()).notes
  await service.updateNote({ id: first.id, content: '新内容' })
  const rows = (await service.listAllNotes()).notes
  assert.equal(rows[0].content, '新内容')
  assert.equal(rows[0].bookName, '测试书')
  assert.equal(rows[0].chapterTitle, '第一章')
})

test('saveReadingTime 记录小时分布与会话，getReadingStats 聚合成足迹', async () => {
  const { service } = await makeService()
  const at = new Date()
  const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
  const hour = at.getHours()
  const start = at.getTime()
  await service.saveReadingTime({ bookId: 'b1', daily: { [key]: 60000 }, at: at.toISOString(), hour, sessionStart: start, chapterIndex: 1, chapterTitle: '第一章' })
  await service.saveReadingTime({ bookId: 'b1', daily: { [key]: 120000 }, at: at.toISOString(), hour, sessionStart: start, chapterIndex: 1, chapterTitle: '第一章' })
  const stats = await service.getReadingStats()
  assert.equal(stats.hours[hour], 180000, '同一小时切片累加')
  assert.equal(stats.sessions.length, 1, '同一开始时间合并为一条会话')
  assert.equal(stats.sessions[0].ms, 180000)
  assert.ok(stats.streak >= 1)
})
