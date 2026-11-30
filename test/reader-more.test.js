import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 阅读页「更多」面板（#185）：触屏底栏与电脑工具条共用的次级入口清单。
 * 只测纯逻辑：入口集合、朗读状态文案、章界禁用、换源可见性。
 */
const { morePanelEntries } = await import('../dist/core/reader/reader-more.js')

const base = {
  readerKind: 'text',
  canSwitchSource: true,
  chapterIndex: 2,
  chapterCount: 10,
  bookmarked: false,
  speechStatus: 'idle',
  speechBlocked: false,
}

const actionsOf = (patch = {}) => morePanelEntries({ ...base, ...patch }).map((entry) => entry.action)
const entryOf = (action, patch = {}) => morePanelEntries({ ...base, ...patch }).find((entry) => entry.action === action)

test('文字阅读的更多面板一个不少：书签、列表、笔记、段评、编辑、朗读、换源、上下章', () => {
  assert.deepEqual(actionsOf(), [
    'bookmark',
    'bookmarks',
    'notes',
    'review',
    'edit',
    'speech',
    'switch-source',
    'prev-chapter',
    'next-chapter',
  ])
})

test('书签按钮跟当前位置：没书签是加，已有书签是取消', () => {
  assert.equal(entryOf('bookmark').label, '加书签')
  assert.equal(entryOf('bookmark', { bookmarked: true }).label, '取消书签')
})

test('朗读按钮跟状态走，进行中多一个停止入口', () => {
  assert.equal(entryOf('speech').label, '开始朗读')
  assert.equal(entryOf('speech-stop'), undefined, '没在朗读时不给停止')
  assert.equal(entryOf('speech', { speechStatus: 'speaking' }).label, '暂停朗读')
  assert.equal(entryOf('speech', { speechStatus: 'speaking' }).active, true)
  assert.equal(entryOf('speech', { speechStatus: 'paused' }).label, '继续朗读')
  const speaking = morePanelEntries({ ...base, speechStatus: 'speaking' })
  assert.equal(speaking.filter((entry) => entry.action === 'speech-stop').length, 1)
})

test('朗读引擎不可用时开始朗读置灰，入口不消失', () => {
  const entry = entryOf('speech', { speechBlocked: true })
  assert.equal(entry.disabled, true)
  assert.equal(entry.label, '开始朗读')
  assert.equal(entryOf('speech', { speechBlocked: true, speechStatus: 'speaking' }).disabled, false, '已经在念就还能暂停')
})

test('章界禁用：第一章没上一章，最后一章没下一章，单章书两个都禁用', () => {
  assert.equal(entryOf('prev-chapter', { chapterIndex: 0 }).disabled, true)
  assert.equal(entryOf('next-chapter', { chapterIndex: 0 }).disabled, false)
  assert.equal(entryOf('prev-chapter', { chapterIndex: 9 }).disabled, false)
  assert.equal(entryOf('next-chapter', { chapterIndex: 9 }).disabled, true)
  assert.equal(entryOf('prev-chapter', { chapterIndex: 0, chapterCount: 1 }).disabled, true)
  assert.equal(entryOf('next-chapter', { chapterIndex: 0, chapterCount: 1 }).disabled, true)
  assert.equal(entryOf('next-chapter', { chapterIndex: 0, chapterCount: 0 }).disabled, true)
  assert.equal(entryOf('prev-chapter', { chapterIndex: -3 }).disabled, true, '越界按第一章算')
  assert.equal(entryOf('next-chapter', { chapterIndex: 99 }).disabled, true, '越界按最后一章算')
})

test('换源只在有在线来源的书里出现，本地书不占位', () => {
  assert.equal(entryOf('switch-source', { canSwitchSource: false }), undefined)
  assert.equal(entryOf('switch-source').label, '换源')
})

test('非文字阅读器走旧工具条，不给更多面板', () => {
  assert.deepEqual(actionsOf({ readerKind: 'pdf' }), [])
  assert.deepEqual(actionsOf({ readerKind: 'images' }), [])
  assert.deepEqual(actionsOf({ readerKind: 'audio' }), [])
})
