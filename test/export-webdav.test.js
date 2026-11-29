import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * #171：把已完成的导出成品上传到 WebDAV。
 * 假数据表 + 假 fetch，不联网；只验证请求方法、文件名与二进制流不被改动。
 */
const EXPORT_ROOT = await mkdtemp(join(tmpdir(), 'mo-reader-export-webdav-'))
process.env.MO_READER_EXPORT_ROOT = EXPORT_ROOT

const { ReaderService } = await import('../dist/server/service.js')
const { EXPORT_KIND } = await import('../dist/server/exports.js')

function fakeTable(records = []) {
  const map = new Map()
  for (const record of records) map.set(record.id, record)
  return {
    map,
    get: (key) => map.get(key),
    entries: () => map.entries(),
    put: async (key, value) => map.set(key, value),
    delete: async (key) => map.delete(key),
  }
}

function fakeFetch(responses) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: String(init.method ?? 'GET').toUpperCase(), init })
    const next = responses[Math.min(calls.length - 1, responses.length - 1)]
    return new Response(next.body ?? null, { status: next.status })
  }
  return { fetchImpl, calls }
}

async function makeService() {
  const jobs = fakeTable()
  const db = {
    books: fakeTable(),
    chapters: fakeTable(),
    sources: fakeTable(),
    groups: fakeTable(),
    notes: fakeTable(),
    bookmarks: fakeTable(),
    readRecords: fakeTable(),
    readConfigs: fakeTable(),
    dictRules: fakeTable(),
    subscriptions: fakeTable(),
    downloadEntries: fakeTable(),
    mediaEntries: fakeTable(),
    jobs,
    settings: {
      get: () => ({
        webdavUrl: 'https://dav.example/dav/',
        webdavUsername: 'user',
        webdavPassword: 'pass',
        webdavAllowPrivate: true,
      }),
      set: async () => undefined,
    },
  }
  const service = Object.create(ReaderService.prototype)
  service.db = db
  return { service, jobs }
}

test.after(async () => {
  await rm(EXPORT_ROOT, { recursive: true, force: true })
})

test('导出成品上传到 WebDAV：PUT 二进制、Content-Type 按格式、同名先拒绝', async () => {
  await mkdir(EXPORT_ROOT, { recursive: true })
  await writeFile(join(EXPORT_ROOT, 'artifact.txt'), '第一章\n正文\n')
  const { service, jobs } = await makeService()
  jobs.put('job-1', {
    id: 'job-1',
    kind: EXPORT_KIND,
    status: 'done',
    bookId: 'book-1',
    format: 'txt',
    fileName: '我的书.txt',
    filePath: 'artifact.txt',
    bytes: 13,
  })
  const fake = fakeFetch([{ status: 207 }, { status: 404 }, { status: 201 }])
  service.webdavFetch = fake.fetchImpl

  const result = await service.uploadExportToWebdav({ jobId: 'job-1' })
  assert.equal(result.fileName, '我的书.txt')
  assert.equal(result.bytes, 17)
  const put = fake.calls.find((call) => call.method === 'PUT')
  assert.ok(put)
  assert.match(put.url, /\/dav\/%E6%88%91%E7%9A%84%E4%B9%A6\.txt$/)
  assert.equal(put.init.headers['Content-Type'], 'text/plain')
  assert.equal(put.init.headers['Content-Length'], '17')

  // 远端已有同名文件时不再 PUT，避免覆盖用户上一份成品。
  const second = fakeFetch([{ status: 207 }, { status: 200 }, { status: 200 }])
  service.webdavFetch = second.fetchImpl
  await assert.rejects(() => service.uploadExportToWebdav({ jobId: 'job-1' }), /远端已有同名文件/)
  assert.equal(second.calls.some((call) => call.method === 'PUT'), false)
})


test('真实 WebDAV 服务：PUT 收到的字节与导出文件完全一致', async () => {
  await mkdir(EXPORT_ROOT, { recursive: true })
  const body = '第一章\n正文\n'
  await writeFile(join(EXPORT_ROOT, 'artifact-real.txt'), body)
  const received = []
  const server = createServer((req, res) => {
    if (req.method === 'PROPFIND') {
      res.writeHead(207)
      res.end()
      return
    }
    if (req.method === 'HEAD') {
      res.writeHead(404)
      res.end()
      return
    }
    if (req.method === 'PUT') {
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        received.push({ path: req.url, data: Buffer.concat(chunks) })
        res.writeHead(201)
        res.end()
      })
      return
    }
    res.writeHead(405)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const { service, jobs } = await makeService()
    service.db.settings.get = () => ({
      webdavUrl: `http://127.0.0.1:${port}/dav/`,
      webdavUsername: 'user',
      webdavPassword: 'pass',
      webdavAllowPrivate: true,
    })
    jobs.put('job-real', {
      id: 'job-real',
      kind: EXPORT_KIND,
      status: 'done',
      format: 'txt',
      fileName: '真实.txt',
      filePath: 'artifact-real.txt',
    })
    const result = await service.uploadExportToWebdav({ jobId: 'job-real' })
    assert.equal(result.fileName, '真实.txt')
    assert.equal(received.length, 1)
    assert.equal(decodeURIComponent(received[0].path), '/dav/真实.txt')
    assert.equal(received[0].data.toString('utf8'), body)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
