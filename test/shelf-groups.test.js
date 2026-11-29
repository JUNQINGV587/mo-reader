import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

import {
  groupRefreshAllowed,
  mergeBookGroups,
  normalizeBookGroup,
  normalizeBookGroupName,
} from '../dist/core/reader/shelf-groups.js'

test('分组名折叠空白、截断与空值', () => {
  assert.equal(normalizeBookGroupName('  科幻\u3000 小说  '), '科幻 小说')
  assert.equal(normalizeBookGroupName(''), '')
  assert.equal(normalizeBookGroupName('x'.repeat(80)).length, 40)
  assert.equal(normalizeBookGroupName(null), '')
})

test('分组记录归一：名字缺省取 id，未知布尔不冒充 true', () => {
  const group = normalizeBookGroup({ id: '科幻', order: '3', noRefresh: 'yes', readOnly: true })
  assert.deepEqual(group, { id: '科幻', name: '科幻', order: 3, noRefresh: false, readOnly: true })
  assert.equal(normalizeBookGroup({ name: '   ' }), null)
})

test('合并显式分组与书上的旧字符串：显式按 order 在前，旧分组补末尾且去重', () => {
  const groups = mergeBookGroups(
    [
      { id: 'b', name: 'b', order: 2 },
      { id: 'a', name: 'a', order: 1 },
      { id: 'dup', name: 'a', order: 9 },
    ],
    ['c', 'b', '  ', 'd'],
  )
  assert.deepEqual(groups.map((group) => group.name), ['a', 'b', 'c', 'd'])
  assert.deepEqual(groups[2], { id: 'c', name: 'c', order: 2, noRefresh: false, readOnly: false })
})

test('刷新策略：禁刷优先，只更新已读跳过没进度的书', () => {
  assert.equal(groupRefreshAllowed(null, false), true)
  assert.equal(groupRefreshAllowed({ noRefresh: true, readOnly: false }, true), false)
  assert.equal(groupRefreshAllowed({ noRefresh: false, readOnly: true }, false), false)
  assert.equal(groupRefreshAllowed({ noRefresh: false, readOnly: true }, true), true)
})

function fakeTable() {
  const map = new Map()
  return {
    map,
    get: (key) => map.get(key),
    entries: () => map.entries(),
    put: async (key, value) => {
      map.set(key, value)
    },
    delete: async (key) => map.delete(key),
  }
}

async function makeService() {
  const { ReaderService } = await import('../dist/server/service.js')
  const db = {
    books: fakeTable(),
    groups: fakeTable(),
    sources: fakeTable(),
    notes: fakeTable(),
    bookmarks: fakeTable(),
    readRecords: fakeTable(),
    readConfigs: fakeTable(),
    jobs: fakeTable(),
    downloadEntries: fakeTable(),
    subscriptions: fakeTable(),
  }
  const service = Object.create(ReaderService.prototype)
  service.db = db
  await db.books.put('1', { id: '1', name: '甲', group: '旧组', origin: 'x', bookUrl: 'u1' })
  await db.books.put('2', { id: '2', name: '乙', group: '', origin: 'x', bookUrl: 'u2' })
  await db.groups.put('旧组', { id: '旧组', name: '旧组', order: 0 })
  return { service, db }
}

test('分组实体：列出、改名搬书、删除回未分组、排序', async () => {
  const { service, db } = await makeService()
  const listed = await service.listBookGroups()
  assert.deepEqual(listed.groups.map((group) => group.name), ['旧组'])

  const created = await service.saveBookGroup({ name: '科幻', noRefresh: true, readOnly: true })
  assert.deepEqual(created.groups.map((group) => group.name), ['旧组', '科幻'])
  assert.deepEqual(created.groups[1], { id: '科幻', name: '科幻', order: 1, noRefresh: true, readOnly: true })

  await db.books.put('1', { ...(await db.books.get('1')), group: '科幻' })
  const renamed = await service.saveBookGroup({ id: '科幻', name: '科幻小说' })
  assert.deepEqual((await db.books.get('1')).group, '科幻小说')
  assert.equal(renamed.groups.some((group) => group.name === '科幻'), false)

  const removed = await service.removeBookGroup({ id: '科幻小说' })
  assert.deepEqual((await db.books.get('1')).group, '')
  assert.deepEqual(removed.groups.map((group) => group.name), ['旧组'])

  await service.saveBookGroup({ name: '甲组' })
  await service.saveBookGroup({ name: '乙组' })
  const reordered = await service.reorderBookGroups({ ids: ['乙组', '旧组', '甲组'] })
  assert.deepEqual(reordered.groups.map((group) => group.name), ['乙组', '旧组', '甲组'])
})

test('分组重名与不存在删除都给可读错误', async () => {
  const { service } = await makeService()
  await service.saveBookGroup({ name: '科幻' })
  await assert.rejects(service.saveBookGroup({ id: '旧组', name: '科幻' }), /已经存在/)
  await assert.rejects(service.removeBookGroup({ id: '不存在' }), /分组不存在/)
})

test('远程书单：自带地址直接入库，只有书名作者的书走匹配，匹配不到逐条报错', async (t) => {
  const { service, db } = await makeService()
  await db.sources.put('s1', { id: 's1', bookSourceUrl: 'https://source.example', bookSourceName: '源', enabled: true })
  const payload = JSON.stringify([
    { name: '直连书', author: '甲', origin: 'https://source.example', bookUrl: 'https://source.example/book/1' },
    { name: '匹配书', author: '乙' },
    { name: '找不到', author: '丙' },
  ])
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
    res.end(payload)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections?.()
    return new Promise((resolve) => server.close(resolve))
  })
  const previous = process.env.MO_READER_INSECURE_ALLOW_PRIVATE
  process.env.MO_READER_INSECURE_ALLOW_PRIVATE = '1'
  t.after(() => {
    if (previous === undefined) delete process.env.MO_READER_INSECURE_ALLOW_PRIVATE
    else process.env.MO_READER_INSECURE_ALLOW_PRIVATE = previous
  })

  service.searchBooks = async () => ({
    books: [{ name: '匹配书', author: '乙', kind: '', wordCount: '', lastChapter: '', intro: '', coverUrl: '', bookUrl: 'https://source.example/book/2', origin: 'https://source.example', originName: '源', type: 0 }],
    errors: [],
  })
  const { port } = server.address()
  const result = await service.importRemoteBookList({ url: `http://127.0.0.1:${port}/books.json` })
  assert.equal(result.total, 3)
  assert.equal(result.added, 2)
  assert.equal(result.failed.length, 1)
  assert.match(result.failed[0].reason, /没有书源能按书名/)
  const names = [...db.books.map.values()].map((book) => book.name)
  assert.ok(names.includes('匹配书') && names.includes('直连书'))
})
