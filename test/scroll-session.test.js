import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 章滚动窗（#178）：纯状态机，负责追加、去重、在飞去重、距底触发与书末停止。
 * 不碰 DOM、不 sleep；宿主只负责按它给出的章序号取内容再 append 回来。
 */
const { createScrollSession, resolveReadingAnchor, bookProgressOf } = await import('../dist/core/reader/scroll-session.js')

function chapter(index, title = `第${index + 1}章`, text = `正文${index}`) {
  return { index, title, text }
}

function metrics(scrollTop, viewportHeight = 800, contentHeight = 4000) {
  return { scrollTop, viewportHeight, contentHeight }
}

test('追加：窗口从起始章开始，向后逐章追加并给出下一章', () => {
  const session = createScrollSession({
    order: [0, 2, 5],
    startChapter: 0,
    chapter: chapter(0),
  })

  let snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0])
  assert.equal(snap.start, 0)
  assert.equal(snap.end, 0)
  assert.equal(snap.next, 2)
  assert.equal(snap.canAppend, true)
  assert.equal(snap.phase, 'idle')
  assert.equal(snap.pending, null)

  assert.equal(session.appendChapter(chapter(2)), true)
  snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 2])
  assert.equal(snap.end, 2)
  assert.equal(snap.next, 5)
  assert.equal(snap.canAppend, true)

  assert.equal(session.appendChapter(chapter(5)), true)
  snap = session.snapshot()
  assert.equal(snap.end, 5)
  assert.equal(snap.next, null)
  assert.equal(snap.canAppend, false)
})

test('在飞：一次只有一个请求，加载中不重复登记', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0),
  })

  assert.equal(session.requestNext(), 1)
  let snap = session.snapshot()
  assert.equal(snap.phase, 'loading')
  assert.equal(snap.pending, 1)

  // 快速再滑一次：仍在飞，不能再发一个。
  assert.equal(session.requestNext(), null)
  snap = session.snapshot()
  assert.equal(snap.phase, 'loading')
  assert.equal(snap.pending, 1)
  assert.equal(snap.chapters.length, 1)
})

test('失败后重试成功：窗口不清空，重试仍请求同一章，成功后原位接上', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0),
  })

  assert.equal(session.requestNext(), 1)
  assert.equal(session.failNext(), true)
  let snap = session.snapshot()
  assert.equal(snap.phase, 'failed')
  assert.equal(snap.pending, 1)
  assert.deepEqual(snap.chapters.map((item) => item.index), [0])

  // 失败态不能自动再发，必须走显式重试。
  assert.equal(session.requestNext(), null)
  assert.equal(session.retryNext(), 1)
  snap = session.snapshot()
  assert.equal(snap.phase, 'loading')
  assert.equal(snap.pending, 1)

  assert.equal(session.appendChapter(chapter(1)), true)
  snap = session.snapshot()
  assert.equal(snap.phase, 'idle')
  assert.equal(snap.pending, null)
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 1])
  assert.equal(snap.end, 1)
})

test('去重：重复章不插入，乱序或跳章也不收', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 0,
    chapter: chapter(0),
  })

  assert.equal(session.appendChapter(chapter(0)), false)
  assert.equal(session.appendChapter(chapter(2)), false)
  assert.equal(session.appendChapter(chapter(1)), true)
  assert.equal(session.appendChapter(chapter(1)), false)
  assert.deepEqual(session.snapshot().chapters.map((item) => item.index), [0, 1])
})

test('距底两屏：进入触发区才请求；在飞与失败时不自动触发', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0),
  })

  // 视口 800、内容 4000：距底 = 4000 - scrollTop - 800，阈值 2 屏 = 1600。
  assert.equal(session.shouldRequestNext(metrics(0)), false)
  assert.equal(session.shouldRequestNext(metrics(1599)), false)
  assert.equal(session.shouldRequestNext(metrics(1600)), true)
  assert.equal(session.shouldRequestNext(metrics(3200)), true)

  session.requestNext()
  assert.equal(session.shouldRequestNext(metrics(3200)), false)
  session.failNext()
  assert.equal(session.shouldRequestNext(metrics(3200)), false)

  // 视口无效时不做边界判断，避免 0 高把全书误判为「已到底」。
  const fresh = createScrollSession({ order: [0, 1], startChapter: 0, chapter: chapter(0) })
  assert.equal(fresh.shouldRequestNext(metrics(0, 0)), false)
  assert.equal(fresh.shouldRequestNext(metrics(0, Number.NaN)), false)
})

test('末章：canAppend 为 false，到底也不触发、不给下一章', () => {
  const session = createScrollSession({
    order: [0, 1],
    startChapter: 1,
    chapter: chapter(1),
  })

  const snap = session.snapshot()
  assert.equal(snap.canAppend, false)
  assert.equal(snap.next, null)
  assert.equal(session.shouldRequestNext(metrics(3200)), false)
  assert.equal(session.requestNext(), null)
})

test('章界偏移：按前面各章正文长度累计，不在窗口内返回 null', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0, '第一章', '甲乙丙'),
  })

  assert.equal(session.streamOffsetOf(0), 0)
  session.appendChapter(chapter(1, '第二章', '丁戊'))
  assert.equal(session.streamOffsetOf(1), 3)
  session.appendChapter(chapter(2, '第三章', '己'))
  assert.equal(session.streamOffsetOf(2), 5)

  // 章界字符偏移只算窗口内的章，不读全书的未加载章。
  assert.equal(session.streamOffsetOf(3), null)
})

test('段落锚点：章序号 + 段落序号 + 段内偏移与窗口绝对偏移双向换算', () => {
  const session = createScrollSession({
    order: [0, 1],
    startChapter: 0,
    chapter: chapter(0, '第一章', '甲段\n乙段文字'),
  })
  session.appendChapter(chapter(1, '第二章', '丙段\n丁段'))

  // 段落范围按章内绝对偏移：ch0 = [0,2)、[3,7)；ch1 = [0,2)、[3,5)。
  assert.deepEqual(
    session.paragraphRangesOf(0).map((range) => [range.start, range.end]),
    [[0, 2], [3, 7]],
  )
  assert.deepEqual(
    session.paragraphRangesOf(1).map((range) => [range.start, range.end]),
    [[0, 2], [3, 5]],
  )

  const anchor = { chapterIndex: 1, paragraphIndex: 1, charOffset: 2 }
  const offset = session.anchorToOffset(anchor)
  // 窗口绝对偏移 = 前面各章长度 + 本章段首 + 段内偏移
  assert.equal(offset, session.streamOffsetOf(1) + 3 + 2)
  assert.deepEqual(session.offsetToAnchor(offset), anchor)

  assert.deepEqual(session.anchorOfChapterStart(1), { chapterIndex: 1, paragraphIndex: 0, charOffset: 0 })
  assert.equal(session.anchorToOffset({ chapterIndex: 1, paragraphIndex: 0, charOffset: 0 }), session.streamOffsetOf(1))
})

test('段落锚点：段尾钳制与章前空段', () => {
  const session = createScrollSession({
    order: [0],
    startChapter: 0,
    chapter: chapter(0, '', '\n\n第一段\n\n第二段'),
  })

  // 段内偏移超长 → 钳到段尾；反向换算落回同一段。
  assert.deepEqual(session.offsetToAnchor(session.anchorToOffset({ chapterIndex: 0, paragraphIndex: 2, charOffset: 999 })), {
    chapterIndex: 0,
    paragraphIndex: 2,
    charOffset: 3,
  })
  // 章前空段：章首锚点与偏移 0 都落在第一个空段。
  assert.deepEqual(session.anchorOfChapterStart(0), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  assert.deepEqual(session.offsetToAnchor(0), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  // 正文末尾之后 → 末段段尾。
  const end = session.offsetToAnchor(Number.MAX_SAFE_INTEGER)
  assert.equal(end.chapterIndex, 0)
  assert.equal(end.paragraphIndex, 4)
  assert.equal(end.charOffset, 3)
})

test('段落锚点：窗口插入/裁掉前缀章后偏移平移，锚点不变', () => {
  const full = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0, '第一章', '一二三四五'),
  })
  full.appendChapter(chapter(1, '第二章', '六七八'))
  full.appendChapter(chapter(2, '第三章', '九十'))

  const anchor = { chapterIndex: 2, paragraphIndex: 0, charOffset: 1 }
  assert.equal(full.anchorToOffset(anchor), 5 + 3 + 1)

  // 裁掉前面的第一章：同一锚点的绝对偏移整体前移 5。
  const clipped = createScrollSession({
    order: [1, 2],
    startChapter: 1,
    chapter: chapter(1, '第二章', '六七八'),
  })
  clipped.appendChapter(chapter(2, '第三章', '九十'))
  assert.equal(clipped.anchorToOffset(anchor), 3 + 1)
  assert.deepEqual(clipped.offsetToAnchor(clipped.anchorToOffset(anchor)), anchor)

  // 反过来加回前缀章：偏移整体后移同样的长度。
  const expanded = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0, '第一章', '一二三四五'),
  })
  expanded.appendChapter(chapter(1, '第二章', '六七八'))
  expanded.appendChapter(chapter(2, '第三章', '九十'))
  assert.equal(expanded.anchorToOffset(anchor), full.anchorToOffset(anchor))
})

test('旧页码迁移：有锚点直接用、缺锚点按章内比例折算一次、再迁移不再读页码', () => {
  const chapterText = '开头\n第二段也不短\n第三段收尾'
  const base = { chapterIndex: 3, chapterText }

  // 没有锚点，只有旧页码：章内比例 1/4 → 章内 25% 处在第二段。
  const migrated = resolveReadingAnchor({ ...base, legacyPosition: 1, legacyTotalPages: 4 })
  assert.equal(migrated.migrated, true)
  assert.equal(migrated.anchor.chapterIndex, 3)
  assert.equal(migrated.anchor.paragraphIndex, 1)

  // 第二次：锚点已在，页码即使对不上也不再被读取，结果稳定且 migrated=false。
  const again = resolveReadingAnchor({ ...base, anchor: migrated.anchor, legacyPosition: 0, legacyTotalPages: 40 })
  assert.equal(again.migrated, false)
  assert.deepEqual(again.anchor, migrated.anchor)

  // 合法锚点原样返回（只做钳制）。
  const kept = resolveReadingAnchor({
    ...base,
    anchor: { chapterIndex: 3, paragraphIndex: 2, charOffset: 999 },
  })
  assert.equal(kept.migrated, false)
  assert.deepEqual(kept.anchor, { chapterIndex: 3, paragraphIndex: 2, charOffset: 5 })

  // 旧页码越界 → 钳到章首/章尾，仍是合法锚点。
  const clamped = resolveReadingAnchor({ ...base, legacyPosition: 99, legacyTotalPages: 4 })
  assert.equal(clamped.migrated, true)
  assert.equal(clamped.anchor.chapterIndex, 3)
  assert.equal(clamped.anchor.paragraphIndex, 2)
  assert.equal(clamped.anchor.charOffset, 5)

  // 页码信息不可用（无 position 或总页数非法）→ 章首。
  const fallback = resolveReadingAnchor({ ...base, legacyPosition: 7, legacyTotalPages: 0 })
  assert.equal(fallback.migrated, false)
  assert.deepEqual(fallback.anchor, { chapterIndex: 3, paragraphIndex: 0, charOffset: 0 })
})

test('全书进度：按目录字数累计，章界单调不减，末章末尾正好 100%', () => {
  const lengths = [10, 10, 10]

  assert.deepEqual(bookProgressOf({ chapterLengths: lengths, chapterIndex: 0, offsetInChapter: 0 }), {
    bookPercent: 0,
    chapterPercent: 0,
  })
  assert.deepEqual(bookProgressOf({ chapterLengths: lengths, chapterIndex: 1, offsetInChapter: 5 }), {
    bookPercent: (15 / 30) * 100,
    chapterPercent: 50,
  })
  assert.deepEqual(bookProgressOf({ chapterLengths: lengths, chapterIndex: 2, offsetInChapter: 10 }), {
    bookPercent: 100,
    chapterPercent: 100,
  })

  // 跨章界单调不减：章末 → 下一章首，百分比只前进不后退。
  const samples = [
    [0, 10], [1, 0], [1, 10], [2, 0], [2, 10],
  ].map(([chapterIndex, offsetInChapter]) =>
    bookProgressOf({ chapterLengths: lengths, chapterIndex, offsetInChapter }).bookPercent,
  )
  for (let i = 1; i < samples.length; i += 1) assert.ok(samples[i] >= samples[i - 1], `${i}: ${samples}`)
  assert.equal(samples[samples.length - 1], 100)

  // 越界偏移被钳住，全书百分比不会超过 100。
  assert.equal(
    bookProgressOf({ chapterLengths: lengths, chapterIndex: 2, offsetInChapter: 999 }).bookPercent,
    100,
  )
})
