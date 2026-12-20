import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'

/**
 * 笔记多段 ranges（#t202c，规格 #194）的服务端测试：批注 ranges 的规范化/保存/去重/
 * 兼容旧记录。用假数据表直接调 ReaderService。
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

const sha1 = (s) => createHash('sha1').update(s).digest('hex').slice(0, 24)

test('多段 ranges 保存保留,顶层镜像首段,listNotes/listAllNotes 原样返回 ranges', async () => {
  const { service, db } = await makeService()
  const ranges = [
    { paragraphIndex: 5, start: 1, end: 9 },
    { paragraphIndex: 6, start: 0, end: 4 },
  ]
  const { note } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'underline',
    quote: '引文',
    content: '内容',
    anchor: { chapterIndex: 2, ranges },
  })
  assert.deepEqual(note.anchor.ranges, ranges, 'anchor.ranges 应原样保留全部段')
  assert.equal(note.anchor.paragraphIndex, 5, '顶层镜像应为第一段的段号')
  assert.equal(note.anchor.start, 1, '顶层镜像应为第一段 start')
  assert.equal(note.anchor.end, 9, '顶层镜像应为第一段 end')
  assert.equal(note.anchor.chapterIndex, 2, 'anchor.chapterIndex 保留')
  const listed = await service.listNotes({ bookId: 'b1' })
  assert.equal(listed.notes.length, 1)
  assert.deepEqual(listed.notes[0].anchor.ranges, ranges, 'listNotes 应返回 ranges')
  const all = await service.listAllNotes()
  assert.equal(all.notes.length, 1)
  assert.deepEqual(all.notes[0].anchor.ranges, ranges, 'listAllNotes 应返回 ranges')
  assert.equal(all.notes[0].bookName, '测试书')
  // 库内记录与返回一致(保存路径不做读出合成)。
  const stored = db.notes.map.get(note.id)
  assert.deepEqual(stored.anchor.ranges, ranges)
})

test('非法段丢弃:非有限数值/end<=start/负数钳 0', async () => {
  const { service } = await makeService()
  const { note } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 0,
    type: 'note',
    anchor: {
      ranges: [
        { paragraphIndex: 1, start: Number.NaN, end: 5 },
        { paragraphIndex: 1, start: 2, end: 2 },
        { paragraphIndex: 1, start: 5, end: 3 },
        { paragraphIndex: 1, start: 'x', end: 5 },
        { paragraphIndex: -2, start: -3, end: 4 },
        null,
        'nope',
        { paragraphIndex: 2, start: 0, end: 6 },
      ],
    },
  })
  assert.deepEqual(
    note.anchor.ranges,
    [
      { paragraphIndex: 0, start: 0, end: 4 },
      { paragraphIndex: 2, start: 0, end: 6 },
    ],
    '非法段应丢弃,负数应钳 0,保序',
  )
})

test('超过 64 段截断到 64', async () => {
  const { service } = await makeService()
  const ranges = []
  for (let i = 0; i < 70; i++) ranges.push({ paragraphIndex: i, start: 0, end: 3 })
  const { note } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 0,
    type: 'note',
    anchor: { ranges },
  })
  assert.equal(note.anchor.ranges.length, 64, 'ranges 应截断到 64 段')
  assert.deepEqual(note.anchor.ranges[63], { paragraphIndex: 63, start: 0, end: 3 }, '保留前 64 段')
})

test('相同区间去重保序', async () => {
  const { service } = await makeService()
  const { note } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 0,
    type: 'note',
    anchor: {
      ranges: [
        { paragraphIndex: 0, start: 2, end: 6 },
        { paragraphIndex: 0, start: 2, end: 6 },
        { paragraphIndex: 0, start: 8, end: 10 },
        { paragraphIndex: 0, start: 2, end: 6 },
      ],
    },
  })
  assert.deepEqual(note.anchor.ranges, [
    { paragraphIndex: 0, start: 2, end: 6 },
    { paragraphIndex: 0, start: 8, end: 10 },
  ])
})

test('ranges 缺失/全无效时回退旧单段锚点并合成 ranges 镜像;顶层无效则无 anchor', async () => {
  const { service } = await makeService()
  // 旧调用:只有顶层单段字段 → 回退旧语义,且单段有效时合成 ranges:[single]。
  const { note: legacy } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 1,
    type: 'note',
    anchor: { paragraphIndex: 1, start: 0, end: 2 },
  })
  assert.equal(legacy.anchor.paragraphIndex, 1)
  assert.equal(legacy.anchor.start, 0)
  assert.equal(legacy.anchor.end, 2)
  assert.deepEqual(legacy.anchor.ranges, [{ paragraphIndex: 1, start: 0, end: 2 }], '应合成单段 ranges 镜像')
  // ranges 全部无效但顶层单段有效 → 同样回退。
  const { note: allInvalid } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 1,
    type: 'note',
    anchor: { paragraphIndex: 4, start: 1, end: 5, ranges: [{ start: 2, end: 2 }, { paragraphIndex: 0, start: 3, end: 1 }] },
  })
  assert.equal(allInvalid.anchor.paragraphIndex, 4)
  assert.deepEqual(allInvalid.anchor.ranges, [{ paragraphIndex: 4, start: 1, end: 5 }])
  // 顶层无 paragraphIndex(非有限)且无有效 ranges → 无 anchor(旧语义)。
  const { note: noAnchor } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 1,
    type: 'note',
    anchor: { ranges: [{ paragraphIndex: 0, start: 2, end: 2 }] },
  })
  assert.equal(noAnchor.anchor, undefined, '无有效锚点时不应带 anchor 字段')
  // 顶层 paragraphIndex 存在但 end<=start(旧实现仍建 anchor,start/end 原样)→ 无 ranges 镜像。
  const { note: degenerate } = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 1,
    type: 'note',
    anchor: { paragraphIndex: 2 },
  })
  assert.equal(degenerate.anchor.paragraphIndex, 2)
  assert.equal(degenerate.anchor.start, 0)
  assert.equal(degenerate.anchor.end, 0)
  assert.equal(degenerate.anchor.ranges, undefined, '单段无效时不生成 ranges 镜像')
})

test('单段去重 id 与旧公式逐字一致;多段同输入去重、任一段不同即不同记录', async () => {
  const { service, db } = await makeService()
  // 单段(旧调用只带顶层字段):id = sha1(`b1|c2|p3|2-6|underline`) 前 24 位(旧公式)。
  const first = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'underline',
    anchor: { paragraphIndex: 3, start: 2, end: 6 },
  })
  assert.equal(first.note.id, sha1('b1|c2|p3|2-6|underline'), '单段 id 应与旧公式一致')
  const second = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'underline',
    anchor: { paragraphIndex: 3, start: 2, end: 6 },
  })
  assert.equal(second.note.id, first.note.id, '同区间重复保存应去重')
  assert.equal(db.notes.map.size, 1)
  const third = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'underline',
    anchor: { paragraphIndex: 3, start: 8, end: 12 },
  })
  assert.notEqual(third.note.id, first.note.id, '不同区间应是不同记录')
  assert.equal(db.notes.map.size, 2)
  // 多段 ranges:同输入去重;任一段不同即不同记录。
  const multiA = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'note',
    anchor: { ranges: [{ paragraphIndex: 0, start: 2, end: 6 }, { paragraphIndex: 1, start: 0, end: 4 }] },
  })
  const multiAgain = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'note',
    anchor: { ranges: [{ paragraphIndex: 0, start: 2, end: 6 }, { paragraphIndex: 1, start: 0, end: 4 }] },
  })
  assert.equal(multiAgain.note.id, multiA.note.id, '多段同输入应去重')
  assert.equal(multiA.note.id, sha1('b1|c2|r0:2-6,1:0-4|note'), '多段 id 公式:全部区间参与哈希')
  const multiB = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'note',
    anchor: { ranges: [{ paragraphIndex: 0, start: 2, end: 6 }, { paragraphIndex: 1, start: 0, end: 5 }] },
  })
  assert.notEqual(multiB.note.id, multiA.note.id, '任一段不同应是不同记录')
  // 单段 ranges(仅一个 range)仍走旧单段公式。
  const oneRange = await service.saveNote({
    bookId: 'b1',
    chapterIndex: 2,
    type: 'note',
    anchor: { ranges: [{ paragraphIndex: 3, start: 2, end: 6 }] },
  })
  assert.equal(oneRange.note.id, sha1('b1|c2|p3|2-6|note'), '单 range 应与旧单段公式一致')
})

test('旧记录(无 ranges)读出时合成 ranges;updateNote 只改 content 且 anchor/ranges 保留', async () => {
  const { service, db } = await makeService()
  // 直接落库的旧格式记录(无 ranges 字段)。
  const legacyRecord = {
    id: 'legacy1',
    bookId: 'b1',
    type: 'note',
    chapterIndex: 0,
    chapterTitle: '',
    chapterUrl: '',
    page: 0,
    quote: '旧引文',
    content: '旧内容',
    anchor: { chapterIndex: 0, paragraphIndex: 1, start: 0, end: 2 },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  await db.notes.put('legacy1', legacyRecord)
  const listed = await service.listNotes({ bookId: 'b1' })
  assert.equal(listed.notes.length, 1)
  assert.deepEqual(
    listed.notes[0].anchor.ranges,
    [{ paragraphIndex: 1, start: 0, end: 2 }],
    '旧记录读出应合成单段 ranges',
  )
  assert.equal(listed.notes[0].content, '旧内容', '旧记录仍可读')
  assert.equal(db.notes.map.get('legacy1').anchor.ranges, undefined, '合成不应改动库内记录')
  const all = await service.listAllNotes()
  assert.deepEqual(all.notes[0].anchor.ranges, [{ paragraphIndex: 1, start: 0, end: 2 }], 'listAllNotes 同样合成')
  // updateNote:只改 content/updatedAt,anchor(含 ranges)原样保留。
  const { note } = await service.updateNote({ id: 'legacy1', content: '新内容' })
  assert.equal(note.content, '新内容')
  assert.equal(note.quote, '旧引文', 'quote 不动')
  assert.deepEqual(note.anchor, legacyRecord.anchor, 'anchor 原样保留')
  const listedAfter = await service.listNotes({ bookId: 'b1' })
  assert.deepEqual(
    listedAfter.notes[0].anchor.ranges,
    [{ paragraphIndex: 1, start: 0, end: 2 }],
    '更新后读出仍合成 ranges',
  )
})