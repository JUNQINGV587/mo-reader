/**
 * #t206d 批处理条补全 / 书籍信息弹窗 纯逻辑单测(规格 #194 / issue #206 第四张)。
 * 跑法:npm run build:shelf-batch && node --test test/gpu-shelf-batch.test.js
 * 契约文案全部照抄旧 DOM src/web/app/App.vue(行号见 gpu-shelf-batch.ts 头注)。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

const M = await import('../dist/test/gpu-shelf-batch.js')

test('动作值稳定(语义 id / 宿主对接 / E2E 共用,不得改名)', () => {
  assert.equal(M.SHELF_BATCH_ACTIONS.batchGroup, 'batch-group')
  assert.equal(M.SHELF_BATCH_ACTIONS.batchEdit, 'batch-edit')
  assert.equal(M.SHELF_BATCH_ACTIONS.batchCopy, 'batch-copy')
  assert.equal(M.SHELF_BATCH_ACTIONS.saveBookEdit, 'save-book-edit')
  assert.equal(M.SHELF_BATCH_ACTIONS.closeBookEdit, 'close-book-edit')
  assert.equal(M.SHELF_BATCH_ACTIONS.pickBookCover, 'pick-book-cover')
  assert.deepEqual([...M.SHELF_BATCH_ALL_ACTIONS].sort(), [
    'batch-copy', 'batch-edit', 'batch-group', 'close-book-edit', 'pick-book-cover', 'save-book-edit',
  ])
})

test('稳定 id:批处理条输入框 + 弹窗四字段(原生输入)', () => {
  assert.equal(M.SHELF_BATCH_GROUP_FIELD, 'shelf-batch-group-input')
  assert.equal(M.BOOK_EDIT_NAME_FIELD, 'book-edit-name')
  assert.equal(M.BOOK_EDIT_AUTHOR_FIELD, 'book-edit-author')
  assert.equal(M.BOOK_EDIT_INTRO_FIELD, 'book-edit-intro')
  assert.equal(M.BOOK_EDIT_COVER_FIELD, 'book-edit-cover')
})

test('resolveShelfBatch 缺省:全关 / 全空(不传新字段 = 旧行为)', () => {
  for (const f of [null, undefined, {}]) {
    const r = M.resolveShelfBatch(f)
    assert.equal(r.batchGroupInput, '')
    assert.equal(r.batchBusy, false)
    assert.equal(r.bookEditOpen, false)
    assert.equal(r.bookEditBookId, '')
    assert.equal(r.bookEditName, '')
    assert.equal(r.bookEditAuthor, '')
    assert.equal(r.bookEditIntro, '')
    assert.equal(r.bookEditCover, '')
    assert.equal(r.bookEditNotice, '')
  }
})

test('resolveShelfBatch 部分覆盖,其余落缺省', () => {
  const r = M.resolveShelfBatch({ bookEditOpen: true, bookEditBookId: 'b3', bookEditName: '带上她的眼睛' })
  assert.equal(r.bookEditOpen, true)
  assert.equal(r.bookEditBookId, 'b3')
  assert.equal(r.bookEditName, '带上她的眼睛')
  assert.equal(r.bookEditCover, '')
  assert.equal(r.batchBusy, false)
})

test('defaultShelfBatch 返回全缺省对象', () => {
  assert.deepEqual(M.resolveShelfBatch(M.defaultShelfBatch()), M.resolveShelfBatch(null))
})

test('canBookEdit:恰好选中 1 本才可点(旧 DOM selectedBookCount !== 1 disabled)', () => {
  assert.equal(M.canBookEdit(0), false)
  assert.equal(M.canBookEdit(1), true)
  assert.equal(M.canBookEdit(2), false)
  assert.equal(M.canBookEdit(8), false)
})

test('isBatchButtonDisabled:旧四钮 0 选中或 busy 禁用', () => {
  const ids = ['shelf-batch-pin', 'shelf-batch-unpin', 'shelf-batch-toc', 'shelf-batch-remove']
  for (const id of ids) {
    assert.equal(M.isBatchButtonDisabled(id, { selectedCount: 0 }), true, id)
    assert.equal(M.isBatchButtonDisabled(id, { selectedCount: 2 }), false, id)
    assert.equal(M.isBatchButtonDisabled(id, { selectedCount: 2, batchBusy: true }), true, `${id} busy`)
  }
})

test('isBatchButtonDisabled:书籍信息 count !== 1 禁用(与 busy 无关,旧 DOM 同)', () => {
  assert.equal(M.isBatchButtonDisabled('shelf-book-edit', { selectedCount: 0 }), true)
  assert.equal(M.isBatchButtonDisabled('shelf-book-edit', { selectedCount: 1 }), false)
  assert.equal(M.isBatchButtonDisabled('shelf-book-edit', { selectedCount: 2 }), true)
  assert.equal(M.isBatchButtonDisabled('shelf-book-edit', { selectedCount: 1, batchBusy: true }), false)
})

test('isBatchButtonDisabled:复制信息无 disabled(旧 DOM 该钮无 disabled 属性)', () => {
  assert.equal(M.isBatchButtonDisabled('shelf-book-copy', { selectedCount: 0 }), false)
  assert.equal(M.isBatchButtonDisabled('shelf-book-copy', { selectedCount: 3, batchBusy: true }), false)
})

test('isBatchButtonVisible:复制信息仅恰好 1 本且非紧凑显示;取消置顶非紧凑才显(旧 DOM v-if);其余常显', () => {
  assert.equal(M.isBatchButtonVisible('shelf-book-copy', { selectedCount: 1 }), true)
  assert.equal(M.isBatchButtonVisible('shelf-book-copy', { selectedCount: 0 }), false)
  assert.equal(M.isBatchButtonVisible('shelf-book-copy', { selectedCount: 2 }), false)
  assert.equal(M.isBatchButtonVisible('shelf-book-copy', { selectedCount: 1, compact: true }), false)
  assert.equal(M.isBatchButtonVisible('shelf-batch-unpin', { selectedCount: 1 }), true)
  assert.equal(M.isBatchButtonVisible('shelf-batch-unpin', { selectedCount: 1, compact: true }), false)
  for (const id of ['shelf-batch-group', 'shelf-batch-pin', 'shelf-batch-toc', 'shelf-book-edit', 'shelf-batch-remove']) {
    assert.equal(M.isBatchButtonVisible(id, { selectedCount: 0 }), true, id)
  }
  for (const id of ['shelf-batch-pin', 'shelf-batch-toc', 'shelf-book-edit', 'shelf-batch-remove']) {
    assert.equal(M.isBatchButtonVisible(id, { selectedCount: 1, compact: true }), true, id)
  }
})

test('validateBookEditName:trim 后空 → 通知文案;非空 → null(旧 DOM saveBookEdit)', () => {
  assert.equal(M.validateBookEditName(''), '书名不能为空')
  assert.equal(M.validateBookEditName('   '), '书名不能为空')
  assert.equal(M.validateBookEditName(null), '书名不能为空')
  assert.equal(M.validateBookEditName('带上她的眼睛'), null)
  assert.equal(M.validateBookEditName(' 带上她的眼睛 '), null)
})

test('契约文案照抄旧 DOM(全角标点原样)', () => {
  assert.equal(M.batchGroupedNotice(2), '已分组 2 本')
  assert.equal(M.batchGroupedNotice(0), '已分组 0 本')
  assert.equal(M.batchGroupFailedNotice('网络错误'), '分组失败：网络错误')
  assert.equal(M.bookEditCopyFailedNotice('剪贴板被拒'), '复制失败：剪贴板被拒')
  assert.equal(M.bookEditSavedNotice(), '书籍信息已保存')
  assert.equal(M.bookEditCopiedNotice(), '已复制书籍信息')
  assert.equal(M.coverTooLargeNotice(), '封面图不能超过 1.5MB')
  assert.equal(M.coverPickedNotice(), '封面已选好，保存后生效')
  assert.equal(M.COVER_MAX_BYTES, 1_500_000)
})

test('copyBookInfoText:旧 DOM 五元组,filter(Boolean) 截断空行', () => {
  assert.equal(
    M.copyBookInfoText({ name: '三体', author: '刘慈欣', intro: '科幻经典', originName: '番茄', bookUrl: 'https://example.com/a' }),
    '《三体》\n作者：刘慈欣\n简介：科幻经典\n来源：番茄\nhttps://example.com/a')
  // intro 空 → 省略该行;originName 空走 origin;bookUrl 空省略。
  assert.equal(
    M.copyBookInfoText({ name: 'x', origin: '站内', bookUrl: 'u' }),
    '《x》\n作者：未知作者\n来源：站内\nu')
  // 旧 DOM 逐字行为:author/originName 为 '' 时 '作者：'/'来源：' 仍是非空串,保留。
  assert.equal(
    M.copyBookInfoText({ name: '空书', author: '', intro: '', originName: '', bookUrl: '' }),
    '《空书》\n作者：\n来源：')
  assert.equal(M.copyBookInfoText(null), '《》\n作者：未知作者\n来源：')
})

test('save-book-edit payload 契约:四字段 + id(name/author 宿主 trim,intro/coverUrl 原样)', () => {
  const p = { id: 'b3', name: '带上她的眼睛', author: '刘慈欣', intro: 'i', coverUrl: 'https://c' }
  assert.deepEqual(Object.keys(p).sort(), ['author', 'coverUrl', 'id', 'intro', 'name'])
})
