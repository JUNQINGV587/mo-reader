import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

process.env.MO_READER_INSECURE_ALLOW_PRIVATE = '1'

function fakeTable() {
  const map = new Map()
  return {
    map,
    get: (key) => map.get(key),
    entries: () => map.entries(),
    put: async (key, value) => {
      map.set(key, value)
    },
    delete: async (key) => map.delete(key),
  }
}

async function makeService() {
  const { ReaderService } = await import('../dist/server/service.js')
  const subscriptions = fakeTable()
  const service = Object.create(ReaderService.prototype)
  service.db = { subscriptions }
  return { service, subscriptions }
}

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>示例 RSS</title>
    <link>https://example.com/</link>
    <description>频道说明</description>
    <item>
      <title>第一篇</title>
      <link>https://example.com/posts/1</link>
      <description><![CDATA[<p>第一段</p><p>第二段</p>]]></description>
      <pubDate>Mon, 16 Nov 2026 08:00:00 GMT</pubDate>
      <author>作者甲</author>
    </item>
    <item>
      <title>第二篇</title>
      <link>https://example.com/posts/2</link>
      <description>纯文本摘要</description>
    </item>
  </channel>
</rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>示例 Atom</title>
  <link rel="alternate" href="https://example.com/"/>
  <subtitle>Atom 说明</subtitle>
  <entry>
    <title>Atom 第一篇</title>
    <link rel="alternate" href="https://example.com/atom/1"/>
    <summary>Atom 摘要</summary>
    <updated>2026-11-16T08:00:00Z</updated>
    <author><name>作者乙</name></author>
  </entry>
</feed>`

test('RSS 2.0：频道与条目解析', async () => {
  const { parseFeed } = await import('../dist/core/rss/feed.js')
  const feed = parseFeed(RSS, 'https://example.com/rss.xml')
  assert.equal(feed.title, '示例 RSS')
  assert.equal(feed.link, 'https://example.com/')
  assert.equal(feed.articles.length, 2)
  assert.equal(feed.articles[0].title, '第一篇')
  assert.equal(feed.articles[0].link, 'https://example.com/posts/1')
  assert.equal(feed.articles[0].summary, '第一段\n第二段')
  assert.equal(feed.articles[1].summary, '纯文本摘要')
})

test('Atom：feed 与 entry 解析', async () => {
  const { parseFeed } = await import('../dist/core/rss/feed.js')
  const feed = parseFeed(ATOM, 'https://example.com/atom.xml')
  assert.equal(feed.title, '示例 Atom')
  assert.equal(feed.description, 'Atom 说明')
  assert.equal(feed.articles.length, 1)
  assert.equal(feed.articles[0].title, 'Atom 第一篇')
  assert.equal(feed.articles[0].link, 'https://example.com/atom/1')
  assert.equal(feed.articles[0].author, '作者乙')
})

test('订阅源：导入、列表、抓取文章、删除', async () => {
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/rss+xml; charset=utf-8')
    res.end(RSS)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const url = `http://127.0.0.1:${port}/rss.xml`
  try {
    const { service } = await makeService()
    const imported = await service.importRssSources({
      sources: [{ sourceUrl: url, sourceName: '测试订阅' }],
    })
    assert.equal(imported.added, 1)

    const list = await service.listRssSources()
    assert.equal(list.rssSources.length, 1)
    assert.equal(list.rssSources[0].sourceName, '测试订阅')
    const id = list.rssSources[0].id

    const result = await service.getRssArticles({ id })
    assert.equal(result.feed.title, '示例 RSS')
    assert.equal(result.feed.articles.length, 2)

    const removed = await service.deleteRssSource({ id })
    assert.equal(removed.deleted, 1)
    assert.equal((await service.listRssSources()).rssSources.length, 0)
  } finally {
    if (server.listening) server.close()
  }
})

test('sourceSub 备份可导入，源可编辑并批量改分组', async () => {
  const { service } = await makeService()
  const imported = await service.importRssSources({
    payload: {
      sourceSub: [
        { sourceUrl: 'https://example.com/a.xml', sourceName: 'A', sourceGroup: '技术' },
        { sourceUrl: 'https://example.com/b.xml', sourceName: 'B', sourceGroup: '技术', enabled: false },
      ],
    },
  })
  assert.equal(imported.added, 2)
  const sources = (await service.listRssSources()).rssSources
  const a = sources.find((item) => item.sourceName === 'A')
  assert.equal(a.enabled, true)
  assert.equal(sources.find((item) => item.sourceName === 'B').enabled, false)

  const edited = await service.updateRssSource({
    id: a.id,
    sourceName: 'A2',
    sourceGroup: '阅读',
    enabled: false,
  })
  assert.equal(edited.source.sourceName, 'A2')
  assert.equal(edited.source.sourceGroup, '阅读')
  assert.equal(edited.source.enabled, false)

  const renamed = await service.renameRssGroup({ from: '技术', to: '技术阅读' })
  assert.equal(renamed.updated, 1)
  const after = (await service.listRssSources()).rssSources
  assert.equal(after.find((item) => item.sourceName === 'B').sourceGroup, '技术阅读')
})

test('文章已读/收藏在刷新后保留，正文按规则抓取并缓存', async () => {
  let base = ''
  const server = http.createServer((req, res) => {
    if (req.url === '/post/1') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end('<html><body><h1>标题</h1><div id="content"><p>正文一</p><p>正文二</p></div></body></html>')
      return
    }
    res.setHeader('content-type', 'application/rss+xml; charset=utf-8')
    res.end(RSS.replace('https://example.com/posts/1', `${base}/post/1`))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  base = `http://127.0.0.1:${port}`
  try {
    const { service } = await makeService()
    await service.importRssSources({
      sources: [{ sourceUrl: `${base}/rss.xml`, sourceName: '正文订阅', ruleContent: 'id.content@text' }],
    })
    const source = (await service.listRssSources()).rssSources[0]
    const first = await service.getRssArticles({ id: source.id })
    const article = first.articles[0]
    assert.equal(first.hasContentRule, true)

    await service.markRssArticle({ id: source.id, articleId: article.id, read: true, favorite: true })
    const refreshed = await service.getRssArticles({ id: source.id })
    const again = refreshed.articles.find((item) => item.link === article.link)
    assert.equal(again.read, true)
    assert.equal(again.favorite, true)

    const content = await service.getRssArticleContent({ id: source.id, articleId: article.id })
    assert.equal(content.cached, false)
    assert.match(content.content, /正文一/)
    assert.match(content.content, /正文二/)
    const cached = await service.getRssArticleContent({ id: source.id, articleId: article.id })
    assert.equal(cached.cached, true)
    assert.equal(cached.content, content.content)
  } finally {
    if (server.listening) server.close()
  }
})

test('刷新失败保留上次文章；没有正文规则时给可读原因', async () => {
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/rss+xml; charset=utf-8')
    res.end(RSS)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  try {
    const { service } = await makeService()
    await service.importRssSources({
      sources: [{ sourceUrl: `http://127.0.0.1:${port}/rss.xml`, sourceName: '离线订阅' }],
    })
    const source = (await service.listRssSources()).rssSources[0]
    const first = await service.getRssArticles({ id: source.id })
    assert.equal(first.articles.length, 2)
    await assert.rejects(
      service.getRssArticleContent({ id: source.id, articleId: first.articles[0].id }),
      /没有正文规则/,
    )
    await new Promise((resolve) => server.close(resolve))
    const offline = await service.getRssArticles({ id: source.id })
    assert.equal(offline.articles.length, 2)
    assert.ok(offline.error)
  } finally {
    server.close()
  }
})
