import assert from 'node:assert/strict'
import test from 'node:test'
import { ReaderService } from '../dist/server/service.js'

function table(rows = {}) {
  const map = new Map(Object.entries(rows))
  return {
    get: (key) => map.get(key),
    entries: () => map.entries(),
    put: async (key, value) => { map.set(key, value) },
    delete: async (key) => map.delete(key),
  }
}

function service() {
  const s = Object.create(ReaderService.prototype)
  s.db = {
    books: table({
      b1: { id: 'b1', name: '书一', origin: 'http://a.test', bookUrl: 'http://a.test/b1' },
      b2: { id: 'b2', name: '书二', origin: 'http://a.test', bookUrl: 'http://a.test/b2' },
    }),
    bookmarks: table({
      k1: { id: 'k1', bookId: 'b1', chapterIndex: 1, page: 2, chapterTitle: '第一章', createdAt: '2026-01-01T00:00:00Z' },
      k2: { id: 'k2', bookId: 'b2', chapterIndex: 0, page: 0, chapterTitle: '序', createdAt: '2026-01-02T00:00:00Z' },
    }),
    autoTasks: table(),
    appLogs: table(),
    settings: { get: () => ({}) },
  }
  return s
}

test('跨书书签带书名并按时间倒序', async () => {
  const result = await service().listAllBookmarks()
  assert.deepEqual(result.bookmarks.map((item) => item.id), ['k2', 'k1'])
  assert.equal(result.bookmarks[0].bookName, '书二')
})

test('自动任务保存、读取与到期状态', async () => {
  const s = service()
  const saved = await s.saveAutoTask({ task: { enabled: true, intervalMinutes: 30, target: 'sources' } })
  assert.equal(saved.task.target, 'sources')
  assert.equal(saved.task.intervalMinutes, 30)
  assert.equal(saved.due, true)
  const read = await s.getAutoTask()
  assert.equal(read.task.enabled, true)
  assert.equal(read.task.target, 'sources')
})

test('关于信息与最近错误可记录、清空', async () => {
  const s = service()
  const about = await s.getAboutInfo()
  assert.ok(about.version)
  assert.match(about.note, /Web 版/)
  await s.logAppError({ message: '网络失败', source: 'reader' })
  const logs = await s.listAppErrors()
  assert.equal(logs.errors.length, 1)
  assert.equal(logs.errors[0].message, '网络失败')
  const cleared = await s.clearAppErrors()
  assert.equal(cleared.cleared, 1)
})
