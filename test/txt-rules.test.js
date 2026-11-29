import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import JSZip from 'jszip'
import SevenZip from '7z-wasm'
import {
  ARCHIVE_MAX_DEPTH,
  extractArchiveEntries,
  isArchiveName,
  safeArchivePath,
} from '../dist/core/import/archive.js'
import {
  compileTxtTocRules,
  normalizeTxtTocRules,
  previewTxtTocRules,
} from '../dist/core/import/txt-rules.js'
import { isBuiltinTxtTocLine, splitTxt } from '../dist/core/import/txt.js'

test('TXT 目录规则：宽松模式丢弃坏规则，严格模式报可读错误', () => {
  const rules = normalizeTxtTocRules([
    { id: 'a', name: '卷', pattern: '^第.+卷', flags: 'i', enabled: true },
    { id: 'a', pattern: '(', flags: '' },
    { pattern: '', flags: '' },
    { pattern: '^序', flags: 'g' },
    { pattern: '^章', flags: '' },
  ])
  assert.equal(rules.length, 2)
  assert.equal(rules[0].id, 'a')
  assert.equal(rules[1].name, '规则 2')

  assert.throws(
    () => normalizeTxtTocRules([{ pattern: '(' }], { strict: true }),
    /第 1 条目录规则：正则无效/,
  )
  const many = Array.from({ length: 21 }, (_, index) => ({ pattern: `^第${index + 1}节` }))
  assert.throws(() => normalizeTxtTocRules(many, { strict: true }), /最多保存 20 条/)
  assert.equal(normalizeTxtTocRules(many).length, 20)
})

test('TXT 目录规则：启停、排序与示例试切', () => {
  const rules = normalizeTxtTocRules([
    { id: 'a', name: '节', pattern: '^第\\d+节', enabled: true },
    { id: 'b', name: '幕', pattern: '^第.幕', enabled: false },
  ])
  assert.equal(compileTxtTocRules(rules).patterns.length, 1)
  const preview = previewTxtTocRules(
    rules,
    '第一章 开始\n第1节 小节\n第2幕 不启用\n普通正文',
    isBuiltinTxtTocLine,
  )
  assert.deepEqual(preview.titles, ['第一章 开始', '第1节 小节'])
  assert.deepEqual(preview.matchedRules, [0, 1])
  assert.equal(preview.error, '')
  assert.equal(previewTxtTocRules(rules, '   ').error, '先粘贴一段示例文本')
})

test('TXT 目录规则：自定义规则真正参与切章并保持顺序', () => {
  const text = ['版权', '', '【一】起点', '正文一', '【二】终点', '正文二'].join('\n')
  const rules = normalizeTxtTocRules([{ pattern: '^【.+】' }])
  const chapters = splitTxt(text, rules)
  assert.deepEqual(chapters.map((chapter) => chapter.title), ['开始', '【一】起点', '【二】终点'])
  assert.match(chapters[1].content, /正文一/)

  const disabled = splitTxt(text, normalizeTxtTocRules([{ pattern: '^【.+】', enabled: false }]))
  assert.equal(disabled.length, 1)
  assert.equal(disabled[0].title, '第1节')
})

test('压缩包路径规范化：拒绝绝对路径与 ../', () => {
  assert.equal(safeArchivePath('./小说/卷一/01.txt'), '小说/卷一/01.txt')
  assert.equal(safeArchivePath('小说\\卷一\\01.txt'), '小说/卷一/01.txt')
  assert.equal(safeArchivePath('../etc/passwd'), null)
  assert.equal(safeArchivePath('/etc/passwd'), null)
  assert.equal(safeArchivePath('C:/secret.txt'), null)
  assert.equal(isArchiveName('a.ZIP'), true)
  assert.equal(isArchiveName('a.epub'), false)
})

test('ZIP：递归解包、按目录保留路径、跳过目录项', async () => {
  const inner = new JSZip()
  inner.file('卷二/03.txt', 'inner')
  const innerBuffer = await inner.generateAsync({ type: 'uint8array' })

  const outer = new JSZip()
  outer.file('卷一/01.txt', 'one')
  outer.file('卷一/02.txt', 'two')
  outer.file('嵌套/包.zip', innerBuffer)
  outer.file('封面.jpg', Buffer.from([1, 2, 3]))
  const entries = await extractArchiveEntries('合集.zip', await outer.generateAsync({ type: 'uint8array' }))
  const paths = entries.map((entry) => entry.path).sort()
  assert.deepEqual(paths, ['卷一/01.txt', '卷一/02.txt', '封面.jpg', '嵌套/包/卷二/03.txt'])
  assert.equal(Buffer.from(entries.find((entry) => entry.path.endsWith('03.txt')).data).toString(), 'inner')
})

test('ZIP：超过嵌套深度保留为文件，坏压缩包报可读错误', async () => {
  const deep = new JSZip()
  deep.file('leaf.txt', 'leaf')
  let buffer = await deep.generateAsync({ type: 'uint8array' })
  for (let level = 0; level < ARCHIVE_MAX_DEPTH + 1; level += 1) {
    const wrap = new JSZip()
    wrap.file(`层${level}.zip`, buffer)
    buffer = await wrap.generateAsync({ type: 'uint8array' })
  }
  const entries = await extractArchiveEntries('deep.zip', buffer)
  assert.equal(entries.length, 1)
  assert.match(entries[0].path, /\.zip$/)
  await assert.rejects(
    () => extractArchiveEntries('bad.zip', Buffer.from('not a zip')),
    /解包失败/,
  )
})

test('7Z：能解出文本文件', async () => {
  const module = await SevenZip({ print: () => {}, printErr: () => {} })
  module.FS.writeFile('book.txt', '七z内容')
  module.callMain(['a', 'book.7z', 'book.txt'])
  const archive = module.FS.readFile('book.7z')
  const entries = await extractArchiveEntries('book.7z', archive)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].path, 'book.txt')
  assert.equal(Buffer.from(entries[0].data).toString(), '七z内容')
})

test('压缩包限制：条目数、单文件与总大小', async () => {
  const zip = new JSZip()
  zip.file('a.txt', 'aaaa')
  zip.file('b.txt', 'bbbb')
  const buffer = await zip.generateAsync({ type: 'uint8array' })
  await assert.rejects(() => extractArchiveEntries('x.zip', buffer, { maxEntries: 1 }), /文件太多/)
  await assert.rejects(() => extractArchiveEntries('x.zip', buffer, { maxFileBytes: 2 }), /超过/)
  await assert.rejects(() => extractArchiveEntries('x.zip', buffer, { maxTotalBytes: 3 }), /总大小/)
})


test('RAR：能解出中文路径与嵌套目录（fixture 来自 node-unrar-js 测试集）', async () => {
  const buffer = await readFile(new URL('./fixtures/sample.rar', import.meta.url))
  const entries = await extractArchiveEntries('sample.rar', buffer)
  assert.deepEqual(
    entries.map((entry) => entry.path).sort(),
    ['Folder1/Folder Space/long.txt', 'Folder1/Folder 中文/2中文.txt'],
  )
  assert.equal(Buffer.from(entries.find((entry) => entry.path.endsWith('2中文.txt')).data).toString(), '\ufeff中文中文')
})
