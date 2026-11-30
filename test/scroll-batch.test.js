import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 长章按段分块渲染的窗口计算（#189）。
 *
 * 整章一次性挂 DOM 在十万字级会卡住首屏；这里只算「这一章挂哪一段」，
 * 由阅读器按视口位置向上/向下扩窗，切段解析仍是整章一次完成（很便宜）。
 */
const {
  PARAGRAPH_BUDGET,
  PARAGRAPH_MARGIN,
  PARAGRAPH_STEP,
  clampParagraphWindow,
  ensureParagraphVisible,
  expandParagraphWindow,
  initialParagraphWindow,
  nearParagraphEdge,
  windowIsComplete,
} = await import('../dist/core/reader/scroll-batch.js')

test('clampParagraphWindow：空章、越界、颠倒都收敛到合法区间', () => {
  assert.deepEqual(clampParagraphWindow({ start: 0, end: 0 }, 0), { start: 0, end: 0 })
  assert.deepEqual(clampParagraphWindow({ start: 0, end: 130 }, 1000), { start: 0, end: 130 })
  assert.deepEqual(clampParagraphWindow({ start: 990, end: 1200 }, 1000), { start: 990, end: 1000 })
  assert.deepEqual(clampParagraphWindow({ start: 900, end: 200 }, 1000), { start: 900, end: 900 })
  assert.deepEqual(clampParagraphWindow({ start: -5, end: 10 }, 1000), { start: 0, end: 10 })
  assert.deepEqual(clampParagraphWindow({ start: 0, end: 50 }, -1), { start: 0, end: 0 })
  assert.deepEqual(clampParagraphWindow({ start: NaN, end: NaN }, 20), { start: 0, end: 0 })
})

test('initialParagraphWindow：从头挂起，预算够时整章挂满', () => {
  assert.deepEqual(initialParagraphWindow(1000), { start: 0, end: PARAGRAPH_BUDGET })
  assert.deepEqual(initialParagraphWindow(1000, 0), { start: 0, end: PARAGRAPH_BUDGET })
  assert.deepEqual(initialParagraphWindow(40), { start: 0, end: 40 })
  assert.deepEqual(initialParagraphWindow(0), { start: 0, end: 0 })
})

test('initialParagraphWindow：锚点段必须落在窗口里', () => {
  const middle = initialParagraphWindow(1000, 500)
  assert.ok(middle.start <= 500 && 500 < middle.end, '锚点在窗口内')
  assert.equal(middle.end - middle.start, PARAGRAPH_BUDGET)

  const last = initialParagraphWindow(1000, 999)
  assert.ok(last.start <= 999 && 999 < last.end)
  assert.equal(last.end, 1000)

  // 锚点越界按合法段号算，不抛错
  assert.deepEqual(initialParagraphWindow(1000, -3), { start: 0, end: PARAGRAPH_BUDGET })
  const over = initialParagraphWindow(1000, 5000)
  assert.ok(over.start <= 999 && 999 < over.end)
})

test('expandParagraphWindow：向指定一侧扩，到头返回 null', () => {
  const win = { start: 200, end: 320 }
  assert.deepEqual(expandParagraphWindow(win, 1000, 'bottom'), { start: 200, end: 400 })
  assert.deepEqual(expandParagraphWindow(win, 1000, 'top'), { start: 120, end: 320 })
  assert.deepEqual(expandParagraphWindow(win, 1000, 'bottom', 500), { start: 200, end: 820 })
  assert.deepEqual(expandParagraphWindow({ start: 900, end: 1000 }, 1000, 'bottom'), null)
  assert.deepEqual(expandParagraphWindow({ start: 0, end: 120 }, 1000, 'top'), null)
  assert.deepEqual(expandParagraphWindow({ start: 0, end: 1000 }, 1000, 'bottom'), null)
})

test('windowIsComplete：只有头顶到尾才算挂满', () => {
  assert.equal(windowIsComplete({ start: 0, end: 1000 }, 1000), true)
  assert.equal(windowIsComplete({ start: 0, end: 999 }, 1000), false)
  assert.equal(windowIsComplete({ start: 1, end: 1000 }, 1000), false)
  assert.equal(windowIsComplete({ start: 0, end: 0 }, 0), true)
})

test('nearParagraphEdge：只看还能扩的那一侧，整章挂满时给 null', () => {
  const win = { start: 200, end: 320 }
  assert.equal(nearParagraphEdge(win, 205, 1000), 'top')
  assert.equal(nearParagraphEdge(win, 315, 1000), 'bottom')
  assert.equal(nearParagraphEdge(win, 260, 1000), null)
  // 顶部已到 0 时向上无可扩，靠近也不报 top
  assert.equal(nearParagraphEdge({ start: 0, end: 120 }, 3, 1000), null)
  // 尾部已到尾时同理
  assert.equal(nearParagraphEdge({ start: 880, end: 1000 }, 997, 1000), null)
  assert.equal(nearParagraphEdge({ start: 0, end: 1000 }, 5, 1000), null)
  assert.equal(nearParagraphEdge({ start: 200, end: 320 }, 205, 1000, PARAGRAPH_MARGIN), 'top')
})

test('ensureParagraphVisible：目标已在窗口里就不动，否则把目标包进来', () => {
  const win = { start: 400, end: 520 }
  assert.deepEqual(ensureParagraphVisible(win, 1000, 450), win)

  const below = ensureParagraphVisible(win, 1000, 700)
  assert.ok(below.start <= 700 && 700 < below.end)
  assert.equal(below.end - below.start, PARAGRAPH_BUDGET)

  const above = ensureParagraphVisible(win, 1000, 100)
  assert.ok(above.start <= 100 && 100 < above.end)

  const clipped = ensureParagraphVisible(win, 1000, 999)
  assert.equal(clipped.end, 1000)
  assert.ok(clipped.start <= 999)

  // 空章与非法段号不抛错
  assert.deepEqual(ensureParagraphVisible({ start: 0, end: 0 }, 0, 5), { start: 0, end: 0 })
})

test('常量的关系是自洽的：扩窗步长小于预算，余量小于步长', () => {
  assert.ok(PARAGRAPH_STEP < PARAGRAPH_BUDGET)
  assert.ok(PARAGRAPH_MARGIN < PARAGRAPH_STEP)
  assert.ok(PARAGRAPH_BUDGET > 0)
})
