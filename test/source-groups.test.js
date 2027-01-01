import assert from 'node:assert/strict'
import test from 'node:test'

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
    sourceGroups: fakeTable(),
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
  await db.sources.put('s1', { id: 's1', bookSourceUrl: 'https://a.example', bookSourceGroup: '旧组', enabled: true })
  await db.sourceGroups.put('旧组', { id: '旧组', name: '旧组', order: 0 })
  return { service, db }
}

test('书源分组：列出、改名搬源、删除回未分组、排序', async () => {
  const { service, db } = await makeService()
  const listed = await service.listSourceGroups()
  assert.deepEqual(listed.groups.map((group) => group.name), ['旧组'])

  const renamed = await service.saveSourceGroup({ id: '旧组', name: '小说' })
  assert.deepEqual((await db.sources.get('s1')).bookSourceGroup, '小说')
  assert.deepEqual(renamed.groups.map((group) => group.name), ['小说'])
  // 存储 key 必须是安全 ASCII（分组名是中文/emoji，不能直接当 key）
  assert.ok([...db.sourceGroups.map.keys()].every((key) => /^[a-zA-Z0-9_-]+$/.test(key)))
  assert.equal([...db.sourceGroups.map.values()][0].name, '小说')

  const removed = await service.removeSourceGroup({ id: '小说' })
  assert.deepEqual((await db.sources.get('s1')).bookSourceGroup, '')
  assert.deepEqual(removed.groups, [])
})

test('书源分组重名与不存在删除给可读错误', async () => {
  const { service } = await makeService()
  await service.saveSourceGroup({ name: '小说' })
  await assert.rejects(service.saveSourceGroup({ id: '旧组', name: '小说' }), /已经存在/)
  await assert.rejects(service.removeSourceGroup({ id: '不存在' }), /分组不存在/)
})

test('书源分组：只从书源派生（未登记记录）的分组也能改名与删除', async () => {
  const { service, db } = await makeService()
  await db.sources.put('s2', {
    id: 's2',
    bookSourceUrl: 'https://b.example',
    bookSourceGroup: '派生组',
    enabled: true,
  })
  const renamed = await service.saveSourceGroup({ id: '派生组', name: '新名' })
  assert.equal((await db.sources.get('s2')).bookSourceGroup, '新名')
  assert.ok(renamed.groups.some((group) => group.name === '新名'))
  assert.ok(!renamed.groups.some((group) => group.name === '派生组'))

  const removed = await service.removeSourceGroup({ id: '新名' })
  assert.equal((await db.sources.get('s2')).bookSourceGroup, '')
  assert.ok(!removed.groups.some((group) => group.name === '新名'))
})
