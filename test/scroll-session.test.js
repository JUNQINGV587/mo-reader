import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 章滚动窗（#178）：纯状态机，负责追加、去重、在飞去重、距底触发与书末停止。
 * 不碰 DOM、不 sleep；宿主只负责按它给出的章序号取内容再 append 回来。
 */
const { createScrollSession } = await import('../dist/core/reader/scroll-session.js')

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
