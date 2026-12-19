import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 章滚动窗（#178）：纯状态机，负责追加、去重、在飞去重、距底触发与书末停止。
 * 不碰 DOM、不 sleep；宿主只负责按它给出的章序号取内容再 append 回来。
 */
const { createScrollSession, pickLoadBranches, resolveReadingAnchor, resolveLegacyOpenAnchor, bookProgressOf } = await import(
  '../dist/core/reader/scroll-session.js'
)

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

test('旧页码迁移接线：仅宿主带着旧进度首次打开时折算一次，其余情况不接管', () => {
  const base = { chapterIndex: 2, chapterText: '开头\n中间段也不短\n结尾' }

  const migrated = resolveLegacyOpenAnchor({
    ...base,
    fromSavedProgress: true,
    legacyPosition: 1,
    legacyTotalPages: 4,
  })
  assert.equal(migrated?.migrated, true)
  assert.equal(migrated?.anchor.chapterIndex, 2)
  assert.equal(migrated?.anchor.paragraphIndex, 1)

  // 已有锚点：不再读旧页码（幂等）。
  assert.equal(
    resolveLegacyOpenAnchor({
      ...base,
      anchor: migrated.anchor,
      fromSavedProgress: true,
      legacyPosition: 1,
      legacyTotalPages: 4,
    }),
    null,
  )

  // 不是从已存进度打开的（例如目录跳转）不接管。
  assert.equal(
    resolveLegacyOpenAnchor({ ...base, fromSavedProgress: false, legacyPosition: 1, legacyTotalPages: 4 }),
    null,
  )

  // 旧进度没有有效页码或总页数时不接管，交给原路径。
  assert.equal(
    resolveLegacyOpenAnchor({ ...base, fromSavedProgress: true, legacyPosition: 0, legacyTotalPages: 4 }),
    null,
  )
  assert.equal(
    resolveLegacyOpenAnchor({ ...base, fromSavedProgress: true, legacyPosition: 1, legacyTotalPages: 0 }),
    null,
  )
  assert.equal(
    resolveLegacyOpenAnchor({ ...base, fromSavedProgress: true, legacyPosition: NaN, legacyTotalPages: 4 }),
    null,
  )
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

// ---------------------------------------------------------------------------
// #180 向上回补与窗口上限
// ---------------------------------------------------------------------------

test('回补触发：距顶部两屏内请求上一章，在飞不重复，首章不再请求', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 2,
    chapter: chapter(2),
  })

  let snap = session.snapshot()
  assert.equal(snap.canPrepend, true)
  assert.equal(snap.previous, 1)
  assert.equal(snap.prependPhase, 'idle')
  assert.equal(snap.prependPending, null)

  // 视口 800、阈值 2 屏 = 1600px：scrollTop 在 1600 以内才算进入触发区。
  assert.equal(session.shouldRequestPrevious(metrics(1601)), false)
  assert.equal(session.shouldRequestPrevious(metrics(1600)), true)
  assert.equal(session.shouldRequestPrevious(metrics(0)), true)

  assert.equal(session.requestPrevious(), 1)
  snap = session.snapshot()
  assert.equal(snap.prependPhase, 'loading')
  assert.equal(snap.prependPending, 1)
  // 在飞时不再发第二次，也不自动触发。
  assert.equal(session.requestPrevious(), null)
  assert.equal(session.shouldRequestPrevious(metrics(0)), false)

  // 视口无效时不做边界判断。
  const fresh = createScrollSession({ order: [0, 1], startChapter: 1, chapter: chapter(1) })
  assert.equal(fresh.shouldRequestPrevious(metrics(0, 0)), false)
  assert.equal(fresh.shouldRequestPrevious(metrics(0, Number.NaN)), false)

  // 首章：没有上一章，到顶也不请求。
  const first = createScrollSession({ order: [0, 1], startChapter: 0, chapter: chapter(0) })
  const firstSnap = first.snapshot()
  assert.equal(firstSnap.canPrepend, false)
  assert.equal(firstSnap.previous, null)
  assert.equal(first.shouldRequestPrevious(metrics(0)), false)
  assert.equal(first.requestPrevious(), null)
})

test('回补去重与顺序：只接受紧接首章的上一章，重复或跳章不收', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 2,
    chapter: chapter(2),
  })

  // 中间夹着 1 时 0 不是「紧接首章的上一章」。
  assert.equal(session.prependChapter(chapter(0)), false)
  assert.equal(session.prependChapter(chapter(2)), false)
  assert.equal(session.prependChapter(chapter(3)), false)

  assert.equal(session.prependChapter(chapter(1)), true)
  assert.deepEqual(session.snapshot().chapters.map((item) => item.index), [1, 2])
  assert.equal(session.snapshot().start, 1)
  assert.equal(session.snapshot().previous, 0)

  assert.equal(session.prependChapter(chapter(1)), false)
  assert.equal(session.prependChapter(chapter(0)), true)
  assert.deepEqual(session.snapshot().chapters.map((item) => item.index), [0, 1, 2])
  assert.equal(session.snapshot().canPrepend, false)

  // 回补后向后追加照常工作。
  assert.equal(session.appendChapter(chapter(3)), true)
  assert.deepEqual(session.snapshot().chapters.map((item) => item.index), [0, 1, 2, 3])
})

test('回补失败与重试：不影响向后追加的在飞位，窗口不清空', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 2,
    chapter: chapter(2),
  })

  assert.equal(session.requestPrevious(), 1)
  assert.equal(session.failPrevious(), true)
  let snap = session.snapshot()
  assert.equal(snap.prependPhase, 'failed')
  assert.equal(snap.prependPending, 1)
  assert.deepEqual(snap.chapters.map((item) => item.index), [2])

  // 回补失败不影响追加：两个方向各自一个在飞位。
  assert.equal(session.requestNext(), 3)
  snap = session.snapshot()
  assert.equal(snap.phase, 'loading')
  assert.equal(snap.pending, 3)
  assert.equal(snap.prependPhase, 'failed')

  // 追加在飞时仍可重试回补。
  assert.equal(session.retryPrevious(), 1)
  snap = session.snapshot()
  assert.equal(snap.prependPhase, 'loading')
  assert.equal(snap.phase, 'loading')

  assert.equal(session.prependChapter(chapter(1)), true)
  snap = session.snapshot()
  assert.equal(snap.prependPhase, 'idle')
  assert.equal(snap.prependPending, null)
  // 回补成功没有动追加的在飞状态。
  assert.equal(snap.phase, 'loading')
  assert.equal(snap.pending, 3)

  assert.equal(session.appendChapter(chapter(3)), true)
  snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [1, 2, 3])
  assert.equal(snap.phase, 'idle')
  assert.equal(snap.append, undefined)
})

test('插入上方章：锚点仍指向同一段，窗口偏移整体后移', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 1,
    chapter: chapter(1, '第二章', '六七八'),
  })
  session.appendChapter(chapter(2, '第三章', '九十'))

  const anchor = { chapterIndex: 2, paragraphIndex: 0, charOffset: 1 }
  assert.equal(session.anchorToOffset(anchor), 3 + 1)
  assert.equal(session.chapterOffsetOf(anchor), 1)

  assert.equal(session.prependChapter(chapter(0, '第一章', '一二三四五')), true)
  // 同一锚点：绝对偏移后移前一章的长度，章内偏移与反向换算都不变。
  assert.equal(session.anchorToOffset(anchor), 5 + 3 + 1)
  assert.equal(session.chapterOffsetOf(anchor), 1)
  assert.deepEqual(session.offsetToAnchor(5 + 3 + 1), anchor)
  assert.equal(session.streamOffsetOf(2), 5 + 3)
})

test('章数上限：追加超限从首部裁掉，报告被裁章与长度', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3, 4],
    startChapter: 0,
    chapter: chapter(0, '一章', '正文零'),
    maxChapters: 3,
  })
  assert.equal(session.snapshot().maxChapters, 3)

  assert.equal(session.appendChapter(chapter(1, '二章', '正文一')), true)
  assert.equal(session.appendChapter(chapter(2, '三章', '正文二')), true)
  const before = session.snapshot()
  assert.deepEqual(before.chapters.map((item) => item.index), [0, 1, 2])
  assert.equal(before.lastChange.inserted, 'end')
  assert.deepEqual([...before.lastChange.trim.droppedStart], [])

  // 第 4 章进来后超章数：从远端（首部）裁掉最老的一章。
  assert.equal(session.appendChapter(chapter(3, '四章', '正文三')), true)
  const snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [1, 2, 3])
  assert.equal(snap.start, 1)
  assert.equal(snap.lastChange.inserted, 'end')
  assert.equal(snap.lastChange.chapter, 3)
  assert.deepEqual([...snap.lastChange.trim.droppedStart], [0])
  assert.deepEqual([...snap.lastChange.trim.droppedEnd], [])
  assert.equal(snap.lastChange.trim.droppedStartChars, 3)
  assert.equal(snap.version, before.version + 1)

  // 被裁掉的章不再能换算锚点。
  assert.equal(session.anchorToOffset({ chapterIndex: 0, paragraphIndex: 0, charOffset: 0 }), null)
  assert.equal(session.streamOffsetOf(0), null)
})

test('字符上限：追加与回补各自触发裁剪，报告被裁端长度', () => {
  const text = (length) => '字'.repeat(length)
  const appendSide = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: { index: 0, title: '一章', text: text(5) },
    maxChars: 12,
  })
  assert.equal(appendSide.snapshot().maxChars, 12)
  assert.equal(appendSide.appendChapter({ index: 1, title: '二章', text: text(5) }), true)
  assert.equal(appendSide.snapshot().windowChars, 10)

  assert.equal(appendSide.appendChapter({ index: 2, title: '三章', text: text(5) }), true)
  let snap = appendSide.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [1, 2])
  assert.equal(snap.windowChars, 10)
  assert.equal(snap.lastChange.trim.droppedStartChars, 5)
  assert.deepEqual([...snap.lastChange.trim.droppedStart], [0])
  assert.deepEqual([...snap.lastChange.trim.droppedEnd], [])

  // 回补：超限从尾部裁，保护刚回补的阅读位置。
  const prependSide = createScrollSession({
    order: [0, 1, 2],
    startChapter: 2,
    chapter: { index: 2, title: '三章', text: text(5) },
    maxChars: 10,
  })
  assert.equal(prependSide.prependChapter({ index: 1, title: '二章', text: text(5) }), true)
  assert.equal(prependSide.snapshot().windowChars, 10)
  assert.equal(prependSide.prependChapter({ index: 0, title: '一章', text: text(5) }), true)
  snap = prependSide.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 1])
  assert.equal(snap.windowChars, 10)
  assert.equal(snap.lastChange.inserted, 'start')
  assert.deepEqual([...snap.lastChange.trim.droppedEnd], [2])
  assert.equal(snap.lastChange.trim.droppedEndChars, 5)
  assert.equal(snap.start, 0)
})

test('裁剪后锚点仍可换算：窗口内偏移整体前移，已裁章返回 null', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0, '第一章', '一二三四五'),
    maxChapters: 2,
  })
  assert.equal(session.appendChapter(chapter(1, '第二章', '六七八')), true)
  assert.equal(session.appendChapter(chapter(2, '第三章', '九十')), true)

  const anchor = { chapterIndex: 2, paragraphIndex: 0, charOffset: 1 }
  const snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [1, 2])
  // 前缀从 5 变成 3：绝对偏移整体前移 2，锚点本身与反向换算不变。
  assert.equal(session.anchorToOffset(anchor), 3 + 1)
  assert.deepEqual(session.offsetToAnchor(3 + 1), anchor)
  assert.equal(session.chapterOffsetOf(anchor), 1)
  assert.equal(session.chapterLengthOf(2), 2)
  assert.deepEqual(session.anchorOfChapterStart(2), { chapterIndex: 2, paragraphIndex: 0, charOffset: 0 })
  // 被裁掉的首章：锚点与章长都不可换算。
  assert.equal(session.anchorToOffset({ chapterIndex: 0, paragraphIndex: 0, charOffset: 0 }), null)
  assert.equal(session.streamOffsetOf(0), null)
})

test('窗口上限参数可调可读，默认 7 章 / 12 万字符，未插入前无变化报告', () => {
  const session = createScrollSession({ order: [0], startChapter: 0, chapter: chapter(0) })
  const snap = session.snapshot()
  assert.equal(snap.maxChapters, 7)
  assert.equal(snap.maxChars, 120000)
  assert.equal(snap.lastChange, null)
  assert.equal(snap.version, 0)
  assert.equal(snap.windowChars, chapter(0).text.length)
})

test('章界偏移与锚点同一把尺：CRLF 按归一化长度累计', () => {
  const session = createScrollSession({
    order: [0, 1],
    startChapter: 0,
    chapter: { index: 0, title: '一', text: '甲\r\n乙' },
  })
  assert.equal(session.appendChapter({ index: 1, title: '二', text: '丙' }), true)
  // 归一化后首章是 3 个字符（甲、\n、乙），章界偏移与锚点口径一致。
  assert.equal(session.streamOffsetOf(1), 3)
  assert.equal(session.chapterLengthOf(0), 3)
})

// ---- 视口锚点章保护(修复卡 spec194-t200a-fix 阻断 2) ----

test('锚点章保护:裁剪不裁锚点章;窗口暂超限,锚点离开后回收', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 0,
    chapter: chapter(0),
    maxChapters: 2,
  })
  // 未上报锚点、未超限时:setAnchorChapter 只记账,不裁剪。
  assert.equal(session.setAnchorChapter(0), null)
  assert.equal(session.appendChapter(chapter(1)), true)
  assert.equal(session.setAnchorChapter(0), null) // 窗口 [0,1] 未超限
  // 追加第 3 章:窗口 [0,1,2] 超限,但首章 0 是锚点章,裁剪不得裁它。
  assert.equal(session.appendChapter(chapter(2)), true)
  let snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 1, 2])
  assert.deepEqual(snap.lastChange.trim.droppedStart, [])
  assert.deepEqual(snap.lastChange.trim.droppedEnd, [])
  // 锚点离开章 0 移到章 1:立即从章数多的一侧(末尾)回收,窗口回到上限内。
  const reclaim = session.setAnchorChapter(1)
  assert.ok(reclaim)
  assert.deepEqual(reclaim.droppedStart, [])
  assert.deepEqual(reclaim.droppedEnd, [2])
  snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 1])
  // 锚点未变:重复上报返回 null,不重复裁剪。
  assert.equal(session.setAnchorChapter(1), null)
})

test('prepend 侧同样不裁锚点章,锚点离开后从末尾回收', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 1,
    chapter: chapter(1),
    maxChapters: 1,
  })
  assert.equal(session.setAnchorChapter(1), null) // 窗口 [1] 未超限
  // 回补上一章 0:窗口 [0,1] 超限,但旧首章 1 是保护章、也是锚点章,末尾无可裁。
  assert.equal(session.prependChapter(chapter(0)), true)
  let snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 1])
  assert.deepEqual(snap.lastChange.trim.droppedEnd, [])
  // 锚点移到章 0:回收裁掉末尾的章 1,窗口回到 [0]。
  const reclaim = session.setAnchorChapter(0)
  assert.ok(reclaim)
  assert.deepEqual(reclaim.droppedStart, [])
  assert.deepEqual(reclaim.droppedEnd, [1])
  snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0])
})

test('未上报锚点时默认裁剪行为不变(向后兼容)', () => {
  const session = createScrollSession({
    order: [0, 1, 2],
    startChapter: 0,
    chapter: chapter(0),
    maxChapters: 2,
  })
  assert.equal(session.appendChapter(chapter(1)), true)
  assert.equal(session.appendChapter(chapter(2)), true)
  // 没有锚点保护:远端裁剪照旧裁掉首章 0,窗口 [1,2]。
  const snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [1, 2])
  assert.deepEqual(snap.lastChange.trim.droppedStart, [0])
  // 从未上报过锚点(null → null):返回 null,不裁剪。
  assert.equal(session.setAnchorChapter(null), null)
})

test('连续 append/prepend:保护章不裁、窗口升序、回收收敛', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 1,
    chapter: chapter(1),
    maxChapters: 2,
  })
  assert.equal(session.setAnchorChapter(1), null)
  assert.equal(session.appendChapter(chapter(2)), true)
  assert.equal(session.appendChapter(chapter(3)), true)
  // 窗口 [1,2,3] 超限,首章 1 是锚点章:不裁,允许暂超限。
  let snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [1, 2, 3])
  assert.deepEqual(snap.lastChange.trim.droppedStart, [])
  // 回补章 0:prepend 从末尾回收,锚点章 1 与章 0 留下,窗口升序 [0,1]。
  assert.equal(session.prependChapter(chapter(0)), true)
  snap = session.snapshot()
  assert.deepEqual(snap.chapters.map((item) => item.index), [0, 1])
  assert.deepEqual(snap.lastChange.trim.droppedEnd, [2, 3])
})

// ---------- 方向触发互斥(修复卡 spec194-t200a-fix2 阻断 1) ----------

test('pickLoadBranches:双侧阈值同时满足只发意图单侧;无意图两侧都不发', () => {
  assert.deepEqual(pickLoadBranches('next', true, true), { next: true, prev: false })
  assert.deepEqual(pickLoadBranches('prev', true, true), { next: false, prev: true })
  assert.deepEqual(pickLoadBranches(null, true, true), { next: false, prev: false })
  assert.deepEqual(pickLoadBranches('next', true, false), { next: true, prev: false })
  assert.deepEqual(pickLoadBranches('prev', false, true), { next: false, prev: true })
  assert.deepEqual(pickLoadBranches('next', false, true), { next: false, prev: false })
  assert.deepEqual(pickLoadBranches('prev', true, false), { next: false, prev: false })
})

test('振荡前提:短章时距底与距顶同时处于触发区(旧行为会双侧触发)', () => {
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 1,
    chapter: chapter(1),
    maxChapters: 3,
  })
  // 12 段短章 ≈636px 不足一屏(800):distanceToBottom<0,scrollTop=0,两阈值同时成立。
  const m = { scrollTop: 0, viewportHeight: 800, contentHeight: 636 }
  assert.equal(session.shouldRequestNext(m), true, '短章时距底应在触发区')
  assert.equal(session.shouldRequestPrevious(m), true, '短章时距顶应在触发区')
})

test('振荡回归:短章+maxChapters 双侧阈值同满足,方向互斥级联收敛且窗口不重复', () => {
  // 与红灯夹具同形:4 章短文、maxChapters=3、startChapter=1。旧行为双侧同发:
  // append/prepend 与 trim 交替,窗口 [0,1,2]↔[1,2,3] 永久振荡,微任务循环饿死宿主。
  // 模拟宿主闭环(triggerLoads+onChapterInserted):按意图单侧触发,append/prepend 后立即重算。
  const session = createScrollSession({
    order: [0, 1, 2, 3],
    startChapter: 1,
    chapter: chapter(1),
    maxChapters: 3,
  })
  const CH = 636 // 单短章内容高(12 段×48px+标题),不足一屏
  const seen = []
  function runCascade(intent) {
    let iterations = 0
    for (;;) {
      assert.ok(iterations++ < 30, '级联应在有限步内收敛(无活锁)')
      const snap = session.snapshot()
      const contentHeight = CH * snap.chapters.length
      // 补偿保位下视口锚点恒在第 1 章;scrollTop 恒 0(短章顶到不了距顶阈值之外)。
      session.setAnchorChapter(1)
      const branches = pickLoadBranches(
        intent,
        snap.phase === 'idle' && snap.canAppend && session.shouldRequestNext({ scrollTop: 0, viewportHeight: 800, contentHeight }),
        snap.prependPhase === 'idle' && snap.canPrepend && session.shouldRequestPrevious({ scrollTop: 0, viewportHeight: 800, contentHeight }),
      )
      assert.ok(!(branches.next && branches.prev), '两侧不得同时触发')
      if (!branches.next && !branches.prev) return
      seen.push(snap.chapters.map((c) => c.index).join(','))
      if (branches.next) {
        const idx = session.requestNext()
        assert.ok(idx !== null, 'next 侧触发时应有章号')
        assert.equal(session.appendChapter(chapter(idx)), true, 'append 应成功(模拟加载即时可用)')
      } else {
        const idx = session.requestPrevious()
        assert.ok(idx !== null, 'prev 侧触发时应有章号')
        assert.equal(session.prependChapter(chapter(idx)), true, 'prepend 应成功(模拟加载即时可用)')
      }
    }
  }
  runCascade('next')
  const afterNext = session.snapshot().chapters.map((c) => c.index)
  assert.deepEqual(afterNext, [1, 2, 3], 'scrollToEnd 等价级联后窗口应收敛到 [1,2,3]')
  runCascade('prev')
  const afterPrev = session.snapshot().chapters.map((c) => c.index)
  assert.deepEqual(afterPrev, [0, 1, 2], 'scrollToStart 等价级联后窗口应收敛到 [0,1,2] 且含第 0 章')
  assert.equal(new Set(seen).size, seen.length, '级联中窗口签名不得重复(无振荡)')
  for (const win of [afterNext, afterPrev]) {
    assert.ok(win.length <= 3, `窗口长度应 ≤maxChapters(实际 ${win.length})`)
    for (let i = 1; i < win.length; i += 1) assert.ok(win[i] > win[i - 1], '窗口应严格升序')
  }
})
