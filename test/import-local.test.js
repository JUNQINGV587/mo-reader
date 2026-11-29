import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import iconv from 'iconv-lite'
import JSZip from 'jszip'
import { decodeText, parseTxt } from '../dist/core/import/txt.js'
import { parseEpub } from '../dist/core/import/epub.js'
import { parseMobi } from '../dist/core/import/mobi.js'
import { parsePdf } from '../dist/core/import/pdf.js'
import { createTestMobi } from './fixtures/mobi.js'

const LOCAL_ROOT = await mkdtemp(join(tmpdir(), 'mo-reader-local-'))
process.env.MO_READER_LOCAL_ROOT = LOCAL_ROOT
const { ReaderService } = await import('../dist/server/service.js')

const TXT = `版权信息：本书仅供测试

第一章 开始
夜里很安静。
第二段。

第二章 继续
白天很吵。
`

function fakeTable() {
  const map = new Map()
  return {
    map,
    get: (key) => map.get(key),
    entries: () => map.entries(),
    keys: () => map.keys(),
    put: async (key, value) => {
      map.set(key, value)
    },
    delete: async (key) => map.delete(key),
    deleteMany: async (keys) => {
      let count = 0
      for (const key of keys) if (map.delete(key)) count += 1
      return count
    },
  }
}

async function makeService() {
  const books = fakeTable()
  const readRecords = fakeTable()
  let settingsValue = { theme: 'light' }
  const settings = {
    get: () => settingsValue,
    set: async (value) => {
      settingsValue = value
    },
  }
  const service = Object.create(ReaderService.prototype)
  service.db = { sources: fakeTable(), books, readRecords, settings }
  return { service, books, readRecords, settings }
}

async function makeEpub() {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip')
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  )
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>测试 EPUB</dc:title><dc:creator>作者甲</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>`,
  )
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">第一章 开端</a></li><li><a href="ch2.xhtml">第二章 发展</a></li></ol></nav></body></html>`,
  )
  zip.file('OEBPS/ch1.xhtml', `<html><body><h1>第一章</h1><p>正文一。</p><p>第二段。</p></body></html>`)
  zip.file('OEBPS/ch2.xhtml', `<html><body><h1>第二章</h1><p>正文二。</p></body></html>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

function pdfLiteral(value) {
  return value.replace(/([\\()])/g, '\\$1')
}

function makePdf(pages, { title = 'PDF Fixture', author = 'Author A' } = {}) {
  const objects = []
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] >>`
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  pages.forEach((text, index) => {
    const pageObject = 4 + index * 2
    const contentObject = pageObject + 1
    const stream = text ? `BT /F1 12 Tf 72 720 Td (${pdfLiteral(text)}) Tj ET` : ''
    objects[pageObject] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObject} 0 R >>`
    objects[contentObject] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  })
  const infoObject = 4 + pages.length * 2
  objects[infoObject] = `<< /Title (${pdfLiteral(title)}) /Author (${pdfLiteral(author)}) /Subject (Local import test) >>`

  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (let index = 1; index <= infoObject; index += 1) {
    offsets[index] = Buffer.byteLength(pdf)
    pdf += `${index} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${infoObject + 1}\n0000000000 65535 f \n`
  for (let index = 1; index <= infoObject; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${infoObject + 1} /Root 1 0 R /Info ${infoObject} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'ascii')
}

function makeCjkPdf({ withLatin = true } = {}) {
  // CID 编码、字体不嵌入：文本提取与字形都依赖 pdfjs 的 cmaps。
  // withLatin=false 时整页只有中文，旧实现会把它当扫描件拒收。
  const content = [
    ...(withLatin ? ['BT /F1 12 Tf 72 720 Td (Hello Reader) Tj ET'] : []),
    'BT /F2 36 Tf 72 660 Td <4F60597D> Tj ET',
  ].join('\n')
  const objects = []
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[2] = '<< /Type /Pages /Count 1 /Kids [3 0 R] >>'
  objects[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 7 0 R >>'
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  objects[5] = '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>'
  objects[6] = '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 >>'
  objects[7] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`

  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  for (let index = 1; index <= 7; index += 1) {
    offsets[index] = Buffer.byteLength(pdf)
    pdf += `${index} 0 obj\n${objects[index]}\nendobj\n`
  }
  const xref = Buffer.byteLength(pdf)
  pdf += 'xref\n0 8\n0000000000 65535 f \n'
  for (let index = 1; index <= 7; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}
test('TXT 解码与章节切分', () => {
  const chaptered = parseTxt(Buffer.from(TXT, 'utf8'), '测试书.txt')
  assert.equal(chaptered.name, '测试书')
  assert.equal(chaptered.chapters.length, 3)
  assert.equal(chaptered.chapters[0].title, '开始')
  assert.match(chaptered.chapters[1].content, /夜里很安静/)

  const gbk = parseTxt(iconv.encode(TXT, 'gb18030'), 'gbk.txt')
  assert.equal(gbk.chapters.length, 3)
  assert.match(gbk.chapters[2].content, /白天很吵/)
})

test('TXT 无章节标题时按段落兜底', () => {
  const text = Array.from(
    { length: 120 },
    (_, i) => `第${i + 1}段正文。${'这是用来凑长度的正文内容，。'.repeat(2)}`,
  ).join('\n\n')
  const parsed = parseTxt(Buffer.from(text, 'utf8'), '无标题.txt')
  assert.ok(parsed.chapters.length >= 2)
  assert.equal(parsed.chapters[0].title, '第1节')
})

test('EPUB 解析与本地导入 Remote', async () => {
  const epub = await makeEpub()
  const parsed = await parseEpub(epub, '测试.epub')
  assert.equal(parsed.name, '测试 EPUB')
  assert.equal(parsed.author, '作者甲')
  assert.equal(parsed.chapters.length, 2)
  assert.equal(parsed.chapters[0].title, '第一章 开端')
  assert.equal(parsed.chapters[0].content, '第一章\n正文一。\n第二段。')

  const { service } = await makeService()
  const buffer = Buffer.from(TXT, 'utf8')
  const imported = await service.importLocalBook({
    fileName: '测试书.txt',
    dataBase64: buffer.toString('base64'),
  })
  assert.equal(imported.book.name, '测试书')
  assert.equal(imported.book.origin, 'local')
  assert.equal(imported.chapters, 3)

  const toc = await service.getToc({ tocUrl: imported.book.bookUrl })
  assert.equal(toc.chapters.length, 3)
  const content = await service.getContent({ chapterUrl: toc.chapters[1].url })
  assert.match(content.content, /夜里很安静/)

  const listed = await service.listBooks()
  assert.equal(listed.books.length, 1)
  assert.equal(listed.books[0].id, imported.book.id)

  const removed = await service.removeBooks({ ids: [imported.book.id] })
  assert.equal(removed.deleted, 1)
  await rm(join(LOCAL_ROOT, imported.book.id), { recursive: true, force: true })
})

test('未嵌入字体的 CID 中文 PDF 能提取文字', async () => {
  const parsed = await parsePdf(makeCjkPdf(), 'cjk.pdf')
  const text = parsed.chapters.map((chapter) => chapter.content).join('\n')
  assert.match(text, /Hello Reader/)
  assert.match(text, /你好/)
})

test('纯 CID 中文 PDF 不再被当成扫描件拒收', async () => {
  const parsed = await parsePdf(makeCjkPdf({ withLatin: false }), 'cjk-only.pdf')
  const text = parsed.chapters.map((chapter) => chapter.content).join('\n')
  assert.equal(text.trim(), '你好')
})

test('PDF 解析与本地导入 Remote', async () => {
  const pdf = makePdf(['First page text.', 'Second page text.'])
  const original = Buffer.from(pdf)
  const parsed = await parsePdf(pdf, 'fallback.pdf')
  assert.equal(parsed.name, 'PDF Fixture')
  assert.equal(parsed.author, 'Author A')
  assert.equal(parsed.intro, 'Local import test')
  assert.deepEqual(parsed.chapters, [
    { title: '第 1 页', content: 'First page text.' },
    { title: '第 2 页', content: 'Second page text.' },
  ])
  assert.deepEqual(Buffer.from(pdf), original)

  const { service } = await makeService()
  const imported = await service.importLocalBook({
    fileName: '测试.pdf',
    dataBase64: pdf.toString('base64'),
  })
  assert.equal(imported.book.name, 'PDF Fixture')
  assert.equal(imported.book.author, 'Author A')
  assert.equal(imported.chapters, 2)

  const toc = await service.getToc({ tocUrl: imported.book.bookUrl })
  assert.equal(toc.chapters[0].title, '第 1 页')
  const content = await service.getContent({ chapterUrl: toc.chapters[1].url })
  assert.equal(content.content, 'Second page text.')

  const removed = await service.removeBooks({ ids: [imported.book.id] })
  assert.equal(removed.deleted, 1)
  await rm(join(LOCAL_ROOT, imported.book.id), { recursive: true, force: true })
})

test('MOBI 解析与本地导入 Remote', async () => {
  const mobi = Buffer.from(
    createTestMobi({
      title: '合成 MOBI 样本',
      author: '墨读测试',
      description: '一本用于验收的小书',
    }),
  )
  const original = Buffer.from(mobi)
  const parsed = await parseMobi(mobi, 'fallback.mobi')
  assert.equal(parsed.name, '合成 MOBI 样本')
  assert.equal(parsed.author, '墨读测试')
  assert.equal(parsed.intro, '一本用于验收的小书')
  assert.equal(parsed.chapters.length, 2)
  assert.equal(parsed.chapters[0].title, '第一章')
  assert.equal(parsed.chapters[0].content, '第一章\n\n第一段正文。')
  assert.equal(parsed.chapters[1].title, '第二章')
  assert.equal(parsed.chapters[1].content, '第二章\n\n第二段正文。')
  assert.deepEqual(Buffer.from(mobi), original)

  const { service } = await makeService()
  const imported = await service.importLocalBook({
    fileName: '合成.mobi',
    dataBase64: mobi.toString('base64'),
  })
  assert.equal(imported.book.name, '合成 MOBI 样本')
  assert.equal(imported.book.author, '墨读测试')
  assert.equal(imported.chapters, 2)

  const toc = await service.getToc({ tocUrl: imported.book.bookUrl })
  assert.equal(toc.chapters[0].title, '第一章')
  const content = await service.getContent({ chapterUrl: toc.chapters[1].url })
  assert.equal(content.content, '第二章\n\n第二段正文。')

  const removed = await service.removeBooks({ ids: [imported.book.id] })
  assert.equal(removed.deleted, 1)
  await rm(join(LOCAL_ROOT, imported.book.id), { recursive: true, force: true })
})

test('MOBI 正文清理软连字符与不换行空格', async () => {
  const mobi = Buffer.from(
    createTestMobi({
      sections: ['<html><body><h1>特殊字符</h1><p>soft\u00adhyphen\u00a0ok</p></body></html>'],
    }),
  )
  const parsed = await parseMobi(mobi, 'special.mobi')
  assert.equal(parsed.chapters[0].content, '特殊字符\n\nsofthyphen ok')
})

test('MOBI 与未知格式的失败导入不写书架', async () => {
  const { service, books } = await makeService()
  await assert.rejects(
    service.importLocalBook({ fileName: 'fake.mobi', dataBase64: Buffer.from('not mobi').toString('base64') }),
    /不是有效的 MOBI 文件/,
  )
  const blank = createTestMobi({ sections: ['<html><body><p>  </p></body></html>'] })
  await assert.rejects(
    service.importLocalBook({ fileName: 'blank.mobi', dataBase64: Buffer.from(blank).toString('base64') }),
    /MOBI 中没有可读取的正文/,
  )
  await assert.rejects(
    service.importLocalBook({ fileName: 'notes.md', dataBase64: Buffer.from('# notes').toString('base64') }),
    /暂不支持的本地格式：\.md/,
  )
  assert.equal(books.map.size, 0)
})

test('PDF 与未知格式的失败导入不写书架', async () => {
  const { service, books } = await makeService()
  await assert.rejects(
    service.importLocalBook({ fileName: 'fake.pdf', dataBase64: Buffer.from('not a pdf').toString('base64') }),
    /不是有效的 PDF 文件/,
  )
  await assert.rejects(
    service.importLocalBook({ fileName: 'blank.pdf', dataBase64: makePdf(['']).toString('base64') }),
    /暂不支持纯扫描件/,
  )
  await assert.rejects(
    service.importLocalBook({ fileName: 'notes.md', dataBase64: Buffer.from('# notes').toString('base64') }),
    /暂不支持的本地格式：\.md/,
  )
  assert.equal(books.map.size, 0)
})

test.after(async () => {
  await rm(LOCAL_ROOT, { recursive: true, force: true })
})


test('TXT 目录规则随设置参与本地导入', async () => {
  const { service, settings } = await makeService()
  settings.patch = null
  const global = settings.get()
  global.txtTocRules = [{ id: 'bracket', name: '方括号', pattern: '^【.+】', flags: '', enabled: true }]
  await settings.set(global)
  const text = ['版权', '', '【一】起点', '正文一', '【二】终点', '正文二'].join('\n')
  const imported = await service.importLocalBook({
    fileName: '规则书.txt',
    dataBase64: Buffer.from(text).toString('base64'),
  })
  assert.equal(imported.chapters, 3)
  const toc = await service.getToc({ tocUrl: imported.book.bookUrl })
  assert.deepEqual(toc.chapters.map((chapter) => chapter.title), ['开始', '【一】起点', '【二】终点'])
  await rm(join(LOCAL_ROOT, imported.book.id), { recursive: true, force: true })
})

test('ZIP 批量导入：按目录分组、坏条目逐条跳过', async () => {
  const { service } = await makeService()
  const zip = new JSZip()
  zip.file('小说/甲.txt', '第一章 甲\n甲正文')
  zip.file('小说/乙.txt', '第一章 乙\n乙正文')
  zip.file('小说/说明.pdf', 'not really a pdf')
  zip.file('封面.jpg', Buffer.from([1, 2, 3]))
  const buffer = await zip.generateAsync({ type: 'nodebuffer' })
  const result = await service.importLocalArchive({
    fileName: '合集.zip',
    dataBase64: buffer.toString('base64'),
  })
  assert.equal(result.total, 4)
  assert.equal(result.books.length, 2)
  assert.deepEqual(result.books.map((item) => item.book.name).sort(), ['乙', '甲'])
  assert.equal(result.books[0].book.group, '小说')
  assert.equal(result.skipped.length, 2)
  assert.match(result.skipped.map((item) => item.name).join(','), /说明\.pdf/)
  assert.match(result.skipped.map((item) => item.name).join(','), /封面\.jpg/)
  const listed = await service.listBooks()
  assert.equal(listed.books.length, 2)
  for (const item of result.books) {
    await rm(join(LOCAL_ROOT, item.book.id), { recursive: true, force: true })
  }
})

test('网址加书：启用书源解析详情页并返回可入库字段', async () => {
  const { service } = await makeService()
  const server = createServer((request, response) => {
    if (request.url === '/book/1') {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.end(
        '<html><body><h1 class="title">网址之书</h1><span class="author">路人</span><p class="intro">简介</p><img class="cover" src="/cover.jpg"><a class="toc" href="/toc/1">目录</a></body></html>',
      )
      return
    }
    response.statusCode = 404
    response.end('missing')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const previous = process.env.MO_READER_INSECURE_ALLOW_PRIVATE
  process.env.MO_READER_INSECURE_ALLOW_PRIVATE = '1'
  try {
    service.db.sources.put('demo', {
      bookSourceUrl: 'https://demo.test',
      bookSourceName: '演示源',
      enabled: true,
      ruleBookInfo: {
        name: '@css:h1.title',
        author: '@css:.author',
        intro: '@css:.intro',
        coverUrl: '@css:.cover@src',
        tocUrl: '@css:a.toc@href',
      },
    })
    const result = await service.resolveBookUrl({ url: `http://127.0.0.1:${port}/book/1` })
    assert.equal(result.book.name, '网址之书')
    assert.equal(result.book.author, '路人')
    assert.equal(result.book.originName, '演示源')
    assert.equal(result.book.tocUrl, `http://127.0.0.1:${port}/toc/1`)
    await assert.rejects(
      () => service.resolveBookUrl({ url: `http://127.0.0.1:${port}/missing` }),
      /详情页没有解析到书名/,
    )
  } finally {
    server.close()
    if (previous === undefined) delete process.env.MO_READER_INSECURE_ALLOW_PRIVATE
    else process.env.MO_READER_INSECURE_ALLOW_PRIVATE = previous
  }
})

test('本地书改章节标题与正文：写回书档并刷新目录/正文', async () => {
  const { service } = await makeService()
  const imported = await service.importLocalBook({
    fileName: 'edit.txt',
    dataBase64: Buffer.from(TXT).toString('base64'),
  })
  const bookUrl = imported.book.bookUrl
  assert.ok(imported.book.totalChapterNum >= 2)
  await service.updateLocalChapter({ bookUrl, index: 0, title: '改名后的第一章', content: '改过的正文。' })
  const toc = await service.getToc({ tocUrl: bookUrl })
  assert.equal(toc.chapters[0].title, '改名后的第一章')
  const content = await service.getContent({ chapterUrl: toc.chapters[0].url })
  assert.equal(content.content, '改过的正文。')
  await assert.rejects(() => service.updateLocalChapter({ bookUrl: 'https://x.test', index: 0, title: 'x' }), /不是本地书/)
})

test('在线书正文只写本地缓存：不改源站，重读命中缓存', async () => {
  const { service } = await makeService()
  const cacheRoot = await mkdtemp(join(tmpdir(), 'mo-reader-cache-'))
  const previous = process.env.MO_READER_CACHE_ROOT
  process.env.MO_READER_CACHE_ROOT = cacheRoot
  const { readCachedChapter } = await import('../dist/server/cache.js')
  try {
    const sourceUrl = 'https://source.test'
    const chapterUrl = 'https://source.test/ch/1'
    await service.updateCachedChapter({ sourceUrl, chapterUrl, content: '只改缓存的正文。' })
    assert.equal(await readCachedChapter(sourceUrl, chapterUrl), '只改缓存的正文。')
    await assert.rejects(() => service.updateCachedChapter({ sourceUrl, chapterUrl, content: '   ' }), /正文不能为空/)
  } finally {
    if (previous === undefined) delete process.env.MO_READER_CACHE_ROOT
    else process.env.MO_READER_CACHE_ROOT = previous
    await rm(cacheRoot, { recursive: true, force: true })
  }
})
