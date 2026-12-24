// 书库工具菜单/工具折纯逻辑单测(卡 t206b)。运行前提:npm run build:shelf-tools
// 产出 dist/test/gpu-shelf-tools.js(ESM bundle)。与 gpu-shelf-bindings.test.js 同模式。
import test from 'node:test'
import assert from 'node:assert/strict'

const M = await import('../dist/test/gpu-shelf-tools.js')

test('SHELF_TOOL_ACTIONS 九个新动作齐备且值稳定', () => {
  const a = M.SHELF_TOOL_ACTIONS
  assert.deepEqual(
    [a.importLocal, a.importMeta, a.exportLegado, a.exportFull, a.importFolder, a.addUrl, a.importRemoteList, a.toggleTools, a.toggleToolbox],
    ['import-local', 'import-meta', 'export-legado', 'export-full', 'import-folder', 'add-url', 'import-remote-list', 'toggle-tools', 'toggle-toolbox'],
  )
})

test('SHELF_TOOL_MENU_ITEMS:导入本地→import-local,管理→复用 enter-select', () => {
  const items = M.SHELF_TOOL_MENU_ITEMS
  assert.equal(items.length, 2)
  assert.equal(items[0].id, 'shelf-tool-import-local')
  assert.equal(items[0].label, '导入本地')
  assert.equal(items[0].action, 'import-local')
  assert.equal(items[1].id, 'shelf-tool-manage')
  assert.equal(items[1].label, '管理')
  assert.equal(items[1].action, 'enter-select')
})

test('resolveShelfTools:缺省全收起/不忙/空串/空列表;显式值透传', () => {
  const d = M.resolveShelfTools(undefined)
  assert.equal(d.toolsOpen, false)
  assert.equal(d.toolboxOpen, false)
  assert.equal(d.busy, false)
  assert.equal(d.importUrl, '')
  assert.equal(d.remoteListUrl, '')
  assert.equal(d.transferStatus, '')
  assert.equal(d.remoteMessage, '')
  assert.deepEqual(d.remoteErrors, [])
  assert.equal(d.localImportMessage, '')
  assert.deepEqual(d.localImportErrors, [])

  const f = M.resolveShelfTools({
    toolsOpen: true, toolboxOpen: true, busy: true,
    importUrl: 'https://a.example/1', remoteListUrl: 'https://b.example/books.json',
    transferStatus: '已导入 3 本', remoteMessage: '远程书单 12 本',
    remoteErrors: ['地址无效'], localImportMessage: '导入 2 个文件', localImportErrors: ['太大'],
  })
  assert.equal(f.toolsOpen, true)
  assert.equal(f.toolboxOpen, true)
  assert.equal(f.busy, true)
  assert.equal(f.importUrl, 'https://a.example/1')
  assert.equal(f.remoteListUrl, 'https://b.example/books.json')
  assert.equal(f.transferStatus, '已导入 3 本')
  assert.equal(f.remoteMessage, '远程书单 12 本')
  assert.deepEqual(f.remoteErrors, ['地址无效'])
  assert.equal(f.localImportMessage, '导入 2 个文件')
  assert.deepEqual(f.localImportErrors, ['太大'])
})

test('resolveShelfTools:数组字段复制而非共享引用', () => {
  const src = { remoteErrors: ['e1'] }
  const r = M.resolveShelfTools(src)
  r.remoteErrors.push('e2')
  assert.deepEqual(src.remoteErrors, ['e1'])
})

test('canSubmitUrl:trim 后非空才可提交', () => {
  assert.equal(M.canSubmitUrl('https://a.example/1'), true)
  assert.equal(M.canSubmitUrl('  https://a.example/1  '), true)
  assert.equal(M.canSubmitUrl(''), false)
  assert.equal(M.canSubmitUrl('   '), false)
  assert.equal(M.canSubmitUrl(undefined), false)
  assert.equal(M.canSubmitUrl(null), false)
})

test('isShelfToolButtonDisabled:空 URL 禁用 add-url / import-remote-list', () => {
  assert.equal(M.isShelfToolButtonDisabled('add-url', {}), true)
  assert.equal(M.isShelfToolButtonDisabled('add-url', { importUrl: '   ' }), true)
  assert.equal(M.isShelfToolButtonDisabled('add-url', { importUrl: 'https://a' }), false)
  assert.equal(M.isShelfToolButtonDisabled('import-remote-list', {}), true)
  assert.equal(M.isShelfToolButtonDisabled('import-remote-list', { remoteListUrl: 'https://b' }), false)
  // 其余动作不受空 URL 影响
  assert.equal(M.isShelfToolButtonDisabled('import-meta', {}), false)
  assert.equal(M.isShelfToolButtonDisabled('toggle-tools', {}), false)
  assert.equal(M.isShelfToolButtonDisabled('enter-select', {}), false)
})

test('isShelfToolButtonDisabled:busy 禁用导入/迁移类按钮,放行开关与管理', () => {
  const busy = { busy: true }
  for (const a of ['import-local', 'import-meta', 'export-legado', 'export-full', 'import-folder', 'add-url', 'import-remote-list']) {
    assert.equal(M.isShelfToolButtonDisabled(a, busy), true, `busy 应禁用 ${a}`)
  }
  // 开关必须可用(否则 busy 时收不回面板);「管理」是视图态切换,不禁用
  assert.equal(M.isShelfToolButtonDisabled('toggle-tools', busy), false)
  assert.equal(M.isShelfToolButtonDisabled('toggle-toolbox', busy), false)
  assert.equal(M.isShelfToolButtonDisabled('enter-select', busy), false)
  // busy 时即使 URL 非空也禁用
  assert.equal(M.isShelfToolButtonDisabled('add-url', { busy: true, importUrl: 'https://a' }), true)
})

test('SHELF_TOOL_ALL_ACTIONS 与九个动作一致', () => {
  assert.deepEqual([...M.SHELF_TOOL_ALL_ACTIONS].sort(), [
    'add-url', 'export-full', 'export-legado', 'import-folder', 'import-local',
    'import-meta', 'import-remote-list', 'toggle-toolbox', 'toggle-tools',
  ].sort())
})

test('稳定 id 常量:原生输入字段名', () => {
  assert.equal(M.SHELF_TOOL_URL_FIELD, 'shelf-tool-url-input')
  assert.equal(M.SHELF_TOOL_REMOTE_URL_FIELD, 'shelf-tool-remote-url-input')
})
