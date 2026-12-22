import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 生产文字阅读纯适配模块(#204b1)单测:可读章序、替换规则、拼音字符收集、
 * 章节加载器(getContent/简繁/拼音管线)与进度参数映射。
 * 模块从 dist/test/gpu-text-reader-adapter.js 导入(build:adapter 产出),
 * 全部用注入的假 call,不触网络/DOM。
 */
const {
  createGpuTextChapterLoader,
  readableChapterOrder,
  applyGpuTextReplaceRules,
  collectPinyinChars,
  buildSaveProgressParams,
} = await import('../dist/test/gpu-text-reader-adapter.js')

// ---------- 测试工具 ----------

/** 假 RPC:记录每次调用;handlers[method] 缺省时抛错(未预期的 RPC 即失败)。 */
function makeCallRig(handlers = {}) {
  const calls = []
  const call = async (method, params) => {
    calls.push({ method, params })
    if (!(method in handlers)) throw new Error(`unexpected RPC: ${method}`)
    return handlers[method](params, calls)
  }
  return { call, calls }
}

const BOOK = { id: 'book-1', name: '测试书', origin: 'https://src.example' }
const CHAPTERS = [
  { title: '第一章', url: '/c1' },
  { title: '第二章', url: '/c2' },
]

/** 组装加载器;onPinyinMap 回调收到的 map 记进 pinyinCallbacks。 */
function setupLoader({
  book = BOOK,
  chapters = CHAPTERS,
  settings = {},
  handlers = {},
  initialPinyinMap,
  pinyinLimit,
} = {}) {
  const { call, calls } = makeCallRig(handlers)
  const pinyinCallbacks = []
  const options = {
    call,
    getBook: () => book,
    getChapters: () => chapters,
    getSettings: () => settings,
    onPinyinMap: (map) => pinyinCallbacks.push(map),
  }
  if (initialPinyinMap !== undefined) options.initialPinyinMap = initialPinyinMap
  if (pinyinLimit !== undefined) options.pinyinLimit = pinyinLimit
  const loader = createGpuTextChapterLoader(options)
  return { loader, calls, pinyinCallbacks }
}

// ---------- readableChapterOrder ----------

test('readableChapterOrder: 跳过卷/无 url/空 url,保留原下标与顺序', () => {
  const chapters = [
    { title: 'A', url: '/a' },
    { title: '卷一', isVolume: true, url: '/vol' },
    { title: 'B' },
    { title: 'C', url: '' },
    { title: 'D', url: '/d' },
  ]
  assert.deepEqual(readableChapterOrder(chapters), [0, 4])
})

test('readableChapterOrder: 全无效与空数组都返回 []', () => {
  assert.deepEqual(readableChapterOrder([]), [])
  assert.deepEqual(
    readableChapterOrder([{ isVolume: true }, { title: 'X' }, { url: '' }]),
    [],
  )
})

// ---------- applyGpuTextReplaceRules ----------

test('applyGpuTextReplaceRules: replaceEnabled=false 直接返回原文', () => {
  const settings = {
    replaceEnabled: false,
    replaceRules: [{ pattern: 'a', replacement: 'b', enabled: true }],
  }
  assert.equal(applyGpuTextReplaceRules('abc', 'content', settings), 'abc')
})

test('applyGpuTextReplaceRules: replaceEnabled 缺省视为关(与旧 !replaceEnabled 一致)', () => {
  const settings = { replaceRules: [{ pattern: 'a', replacement: 'b', enabled: true }] }
  assert.equal(applyGpuTextReplaceRules('abc', 'content', settings), 'abc')
})

test('applyGpuTextReplaceRules: scope=title 只作用标题,不进正文', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '第', replacement: 'dz', enabled: true, scope: 'title' }],
  }
  assert.equal(applyGpuTextReplaceRules('第一章', 'title', settings), 'dz一章')
  assert.equal(applyGpuTextReplaceRules('第一章', 'content', settings), '第一章')
})

test('applyGpuTextReplaceRules: scope=content 只作用正文,不进标题', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '第', replacement: 'dz', enabled: true, scope: 'content' }],
  }
  assert.equal(applyGpuTextReplaceRules('第一章', 'content', settings), 'dz一章')
  assert.equal(applyGpuTextReplaceRules('第一章', 'title', settings), '第一章')
})

test('applyGpuTextReplaceRules: scope=both 标题正文都作用', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '第', replacement: 'dz', enabled: true, scope: 'both' }],
  }
  assert.equal(applyGpuTextReplaceRules('第一章', 'title', settings), 'dz一章')
  assert.equal(applyGpuTextReplaceRules('第一章', 'content', settings), 'dz一章')
})

test('applyGpuTextReplaceRules: scope 缺省按 content 处理', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '第', replacement: 'dz', enabled: true }],
  }
  assert.equal(applyGpuTextReplaceRules('第一章', 'content', settings), 'dz一章')
  assert.equal(applyGpuTextReplaceRules('第一章', 'title', settings), '第一章')
})

test('applyGpuTextReplaceRules: enabled=false / enabled 缺省 / pattern 为空都跳过', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [
      { pattern: 'a', replacement: 'X', enabled: false },
      { pattern: 'b', replacement: 'X' },
      { pattern: '', replacement: 'X', enabled: true },
      { pattern: 'c', replacement: 'X', enabled: true },
    ],
  }
  // 前三条被跳过,只有第四条 enabled 且有 pattern 的规则生效:'abc' → 'abX'。
  assert.equal(applyGpuTextReplaceRules('abc', 'content', settings), 'abX')
})

test('applyGpuTextReplaceRules: regex 用全局正则替换', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '\\d+', replacement: 'N', enabled: true, regex: true }],
  }
  assert.equal(applyGpuTextReplaceRules('a1b22c333', 'content', settings), 'aNbNcN')
})

test('applyGpuTextReplaceRules: 非 regex 按字面 split/join(特殊字符不当正则)', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '.', replacement: '!', enabled: true, regex: false }],
  }
  assert.equal(applyGpuTextReplaceRules('a.b', 'content', settings), 'a!b')
})

test('applyGpuTextReplaceRules: replacement 缺省替换为空串', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: '哼', enabled: true }, { pattern: '\\s+', replacement: '', enabled: true, regex: true }],
  }
  // 先删「哼」(replacement 缺省 → ''),再删所有空白:「哈 哼 嘿」→「哈  嘿」→「哈嘿」。
  assert.equal(applyGpuTextReplaceRules('哈 哼 嘿', 'content', settings), '哈嘿')
})

test('applyGpuTextReplaceRules: 非法正则跳过,不抛错', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [
      { pattern: '[', replacement: 'X', enabled: true, regex: true },
      { pattern: 'a', replacement: 'b', enabled: true },
    ],
  }
  assert.equal(applyGpuTextReplaceRules('abc', 'content', settings), 'bbc')
})

test('applyGpuTextReplaceRules: 不修改传入的 settings 与规则', () => {
  const settings = {
    replaceEnabled: true,
    replaceRules: [{ pattern: 'a', replacement: 'b', enabled: true, scope: 'both' }],
  }
  const snapshot = JSON.parse(JSON.stringify(settings))
  applyGpuTextReplaceRules('aaa', 'content', settings)
  assert.deepEqual(settings, snapshot)
})

// ---------- collectPinyinChars ----------

test('collectPinyinChars: 只收未见汉字,去重保序', () => {
  assert.deepEqual(collectPinyinChars('你你好,a你1b!'), ['你', '好'])
})

test('collectPinyinChars: 已有非空拼音的字跳过', () => {
  assert.deepEqual(collectPinyinChars('你好世界', { 你: 'ni3' }), ['好', '世', '界'])
})

test('collectPinyinChars: 已有空串拼音视为缺失,仍收集', () => {
  assert.deepEqual(collectPinyinChars('你好', { 你: '' }), ['你', '好'])
})

test('collectPinyinChars: limit 截断', () => {
  assert.deepEqual(collectPinyinChars('你好世界', {}, 2), ['你', '好'])
  assert.deepEqual(collectPinyinChars('你好世界', {}, 0), ['你', '好', '世', '界'])
})

test('collectPinyinChars: 默认上限 2000', () => {
  const chars = Array.from({ length: 2500 }, (_, i) => String.fromCodePoint(0x3400 + i)).join('')
  assert.equal(collectPinyinChars(chars).length, 2000)
})

test('collectPinyinChars: 非汉字全部忽略', () => {
  assert.deepEqual(collectPinyinChars('abc123!@#  ,.。\n'), [])
})

// ---------- loader:getContent 管线 ----------

test('loader: getContent 参数逐字断言,成功返回 ScrollChapter', async () => {
  const { loader, calls } = setupLoader({
    handlers: { getContent: () => ({ kind: 'text', content: '你好世界' }) },
  })
  const chapter = await loader.loadChapter(0)
  assert.deepEqual(calls, [
    {
      method: 'getContent',
      params: {
        sourceUrl: 'https://src.example',
        chapterUrl: '/c1',
        bookId: 'book-1',
        chapterIndex: 0,
        chapterTitle: '第一章',
      },
    },
  ])
  assert.deepEqual(chapter, { index: 0, title: '第一章', text: '你好世界' })
})

test('loader: 章标题缺省时 chapterTitle 传空串', async () => {
  const { loader, calls } = setupLoader({
    chapters: [{ url: '/x' }],
    handlers: { getContent: () => ({ kind: 'text', content: 't' }) },
  })
  await loader.loadChapter(0)
  assert.equal(calls[0].params.chapterTitle, '')
})

test('loader: kind 非 text 返回 null', async () => {
  const { loader } = setupLoader({ handlers: { getContent: () => ({ kind: 'images', content: 'x' }) } })
  assert.equal(await loader.loadChapter(0), null)
})

test('loader: content 非字符串(数字/缺失)返回 null', async () => {
  const rig1 = setupLoader({ handlers: { getContent: () => ({ kind: 'text', content: 42 }) } })
  assert.equal(await rig1.loader.loadChapter(0), null)
  const rig2 = setupLoader({ handlers: { getContent: () => ({ kind: 'text' }) } })
  assert.equal(await rig2.loader.loadChapter(0), null)
})

test('loader: getContent 抛错返回 null', async () => {
  const { loader } = setupLoader({
    handlers: { getContent: () => { throw new Error('network down') } },
  })
  assert.equal(await loader.loadChapter(0), null)
})

test('loader: 缺 book id / origin 返回 null 且不发 RPC', async () => {
  const noId = setupLoader({ book: { origin: 'https://src.example' }, handlers: {} })
  assert.equal(await noId.loader.loadChapter(0), null)
  assert.deepEqual(noId.calls, [])
  const noOrigin = setupLoader({ book: { id: 'book-1' }, handlers: {} })
  assert.equal(await noOrigin.loader.loadChapter(0), null)
  assert.deepEqual(noOrigin.calls, [])
  const noBook = setupLoader({ book: null, handlers: {} })
  assert.equal(await noBook.loader.loadChapter(0), null)
  assert.deepEqual(noBook.calls, [])
})

test('loader: 章缺 url / 下标越界返回 null 且不发 RPC', async () => {
  const rig = setupLoader({
    chapters: [{ title: '卷', isVolume: true }, { title: '第二章', url: '/c2' }],
    handlers: {},
  })
  assert.equal(await rig.loader.loadChapter(0), null)
  assert.equal(await rig.loader.loadChapter(9), null)
  assert.deepEqual(rig.calls, [])
})

test('loader: 标题与正文分别按各自 scope 替换', async () => {
  const { loader } = setupLoader({
    settings: {
      replaceEnabled: true,
      replaceRules: [
        { pattern: '第一章', replacement: '序章', enabled: true, scope: 'title' },
        { pattern: '世界', replacement: '宇宙', enabled: true, scope: 'content' },
      ],
    },
    handlers: { getContent: () => ({ kind: 'text', content: '你好世界' }) },
  })
  const chapter = await loader.loadChapter(0)
  assert.equal(chapter.title, '序章')
  assert.equal(chapter.text, '你好宇宙')
})

// ---------- loader:简繁转换 ----------

test('loader: chineseMode 缺省/off 不调 convertChinese', async () => {
  const rig1 = setupLoader({ handlers: { getContent: () => ({ kind: 'text', content: '内容' }) } })
  await rig1.loader.loadChapter(0)
  assert.deepEqual(rig1.calls.map((c) => c.method), ['getContent'])
  const rig2 = setupLoader({
    settings: { chineseMode: 'off' },
    handlers: { getContent: () => ({ kind: 'text', content: '内容' }) },
  })
  const chapter = await rig2.loader.loadChapter(0)
  assert.equal(chapter.text, '内容')
  assert.deepEqual(rig2.calls.map((c) => c.method), ['getContent'])
})

test("loader: chineseMode='s' 调 convertChinese 并返回转换文", async () => {
  const { loader, calls } = setupLoader({
    settings: { chineseMode: 's' },
    handlers: {
      getContent: () => ({ kind: 'text', content: '替换后内容' }),
      convertChinese: (params) => {
        assert.equal(params.mode, 's')
        return { text: '转换后内容' }
      },
    },
  })
  const chapter = await loader.loadChapter(0)
  assert.equal(chapter.text, '转换后内容')
  assert.deepEqual(calls[1], {
    method: 'convertChinese',
    params: { text: '替换后内容', mode: 's' },
  })
})

test('loader: convertChinese 返回空串/非字符串回退替换文', async () => {
  const rig1 = setupLoader({
    settings: { chineseMode: 't' },
    handlers: {
      getContent: () => ({ kind: 'text', content: '原文' }),
      convertChinese: () => ({ text: '' }),
    },
  })
  assert.equal((await rig1.loader.loadChapter(0)).text, '原文')
  const rig2 = setupLoader({
    settings: { chineseMode: 't' },
    handlers: {
      getContent: () => ({ kind: 'text', content: '原文' }),
      convertChinese: () => ({ text: 42 }),
    },
  })
  assert.equal((await rig2.loader.loadChapter(0)).text, '原文')
})

test('loader: convertChinese 抛错回退替换文', async () => {
  const { loader } = setupLoader({
    settings: { chineseMode: 's' },
    handlers: {
      getContent: () => ({ kind: 'text', content: '原文' }),
      convertChinese: () => { throw new Error('convert failed') },
    },
  })
  const chapter = await loader.loadChapter(0)
  assert.equal(chapter.text, '原文')
})

// ---------- loader:拼音 ----------

test('loader: showPinyin 假时不调 getPinyinMap', async () => {
  const { loader, calls } = setupLoader({
    settings: { showPinyin: false },
    handlers: { getContent: () => ({ kind: 'text', content: '你好' }) },
  })
  await loader.loadChapter(0)
  assert.deepEqual(calls.map((c) => c.method), ['getContent'])
})

test('loader: showPinyin 真时只请求缺字(简繁转换后文本),合并 entries 并回调', async () => {
  const { loader, calls, pinyinCallbacks } = setupLoader({
    settings: { showPinyin: true, chineseMode: 't' },
    handlers: {
      getContent: () => ({ kind: 'text', content: '你好你好' }),
      convertChinese: () => ({ text: '你好世界' }),
      getPinyinMap: (params) => {
        assert.deepEqual(params.chars, ['你', '好', '世', '界'])
        return { entries: { 你: 'ni3', 好: 'hao3', 世: 'shi4', 界: 'jie4', 坏: 'huai4' } }
      },
    },
  })
  const chapter = await loader.loadChapter(0)
  assert.equal(chapter.text, '你好世界')
  assert.deepEqual(calls.map((c) => c.method), ['getContent', 'convertChinese', 'getPinyinMap'])
  assert.deepEqual(loader.getPinyinMap(), { 你: 'ni3', 好: 'hao3', 世: 'shi4', 界: 'jie4', 坏: 'huai4' })
  assert.equal(pinyinCallbacks.length, 1)
  assert.deepEqual(pinyinCallbacks[0], loader.getPinyinMap())
  // 回调载荷是拷贝:改动它不影响内部缓存。
  pinyinCallbacks[0].你 = 'MUTATED'
  assert.equal(loader.getPinyinMap().你, 'ni3')
})

test('loader: 二次加载不重复请求已有字,只补缺字', async () => {
  const { loader, calls } = setupLoader({
    settings: { showPinyin: true },
    handlers: {
      getContent: (params) => (params.chapterIndex === 0 ? { kind: 'text', content: '你好' } : { kind: 'text', content: '你好世界' }),
      getPinyinMap: (params) => ({ entries: Object.fromEntries(params.chars.map((c) => [c, `pin-${c}`])) }),
    },
  })
  await loader.loadChapter(0)
  const pinyinCalls = calls.filter((c) => c.method === 'getPinyinMap')
  assert.equal(pinyinCalls.length, 1)
  assert.deepEqual(pinyinCalls[0].params.chars, ['你', '好'])
  await loader.loadChapter(1)
  const pinyinCalls2 = calls.filter((c) => c.method === 'getPinyinMap')
  assert.equal(pinyinCalls2.length, 2)
  assert.deepEqual(pinyinCalls2[1].params.chars, ['世', '界'])
})

test('loader: 全部字已有缓存时不再请求 getPinyinMap', async () => {
  const { loader, calls } = setupLoader({
    settings: { showPinyin: true },
    initialPinyinMap: { 你: 'ni3', 好: 'hao3' },
    handlers: { getContent: () => ({ kind: 'text', content: '你好' }) },
  })
  const chapter = await loader.loadChapter(0)
  assert.equal(chapter.text, '你好')
  assert.deepEqual(calls.map((c) => c.method), ['getContent'])
})

test('loader: getPinyinMap 抛错仍返回正文,不回调', async () => {
  const { loader, pinyinCallbacks } = setupLoader({
    settings: { showPinyin: true },
    handlers: {
      getContent: () => ({ kind: 'text', content: '你好' }),
      getPinyinMap: () => { throw new Error('pinyin down') },
    },
  })
  const chapter = await loader.loadChapter(0)
  assert.deepEqual(chapter, { index: 0, title: '第一章', text: '你好' })
  assert.deepEqual(pinyinCallbacks, [])
  assert.deepEqual(loader.getPinyinMap(), {})
})

test('loader: 无 entries 静默忽略,仍返回章节且不回调', async () => {
  const { loader, pinyinCallbacks } = setupLoader({
    settings: { showPinyin: true },
    handlers: {
      getContent: () => ({ kind: 'text', content: '你好' }),
      getPinyinMap: () => ({}),
    },
  })
  const chapter = await loader.loadChapter(0)
  assert.equal(chapter.text, '你好')
  assert.deepEqual(pinyinCallbacks, [])
})

test('loader: entries 里的非字符串/空值不合并', async () => {
  const { loader } = setupLoader({
    settings: { showPinyin: true },
    handlers: {
      getContent: () => ({ kind: 'text', content: '你好' }),
      getPinyinMap: () => ({ entries: { 你: 'ni3', 好: '', 世: 42 } }),
    },
  })
  await loader.loadChapter(0)
  assert.deepEqual(loader.getPinyinMap(), { 你: 'ni3' })
})

test('loader: initialPinyinMap 预置生效且不引用原对象', async () => {
  const initial = { 你: 'ni3' }
  const { loader, calls } = setupLoader({
    settings: { showPinyin: true },
    initialPinyinMap: initial,
    handlers: {
      getContent: () => ({ kind: 'text', content: '你好' }),
      getPinyinMap: (params) => {
        assert.deepEqual(params.chars, ['好'])
        return { entries: { 好: 'hao3' } }
      },
    },
  })
  await loader.loadChapter(0)
  assert.deepEqual(loader.getPinyinMap(), { 你: 'ni3', 好: 'hao3' })
  initial.你 = 'MUTATED'
  assert.equal(loader.getPinyinMap().你, 'ni3')
  assert.deepEqual(calls.map((c) => c.method), ['getContent', 'getPinyinMap'])
})

test('loader: pinyinLimit 限制单次缺字请求量', async () => {
  const text = Array.from({ length: 10 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('')
  const { loader, calls } = setupLoader({
    settings: { showPinyin: true },
    pinyinLimit: 3,
    handlers: {
      getContent: () => ({ kind: 'text', content: text }),
      getPinyinMap: (params) => {
        assert.equal(params.chars.length, 3)
        return { entries: Object.fromEntries(params.chars.map((c) => [c, 'pin'])) }
      },
    },
  })
  await loader.loadChapter(0)
  const pinyinCall = calls.find((c) => c.method === 'getPinyinMap')
  assert.deepEqual(pinyinCall.params.chars, text.slice(0, 3).split(''))
})

// ---------- loader:dispose ----------

test('dispose: 之后 loadChapter 返回 null,不再发 RPC、不回调', async () => {
  const { loader, calls, pinyinCallbacks } = setupLoader({
    settings: { showPinyin: true },
    handlers: {
      getContent: () => ({ kind: 'text', content: '你好' }),
      getPinyinMap: () => ({ entries: { 你: 'ni3', 好: 'hao3' } }),
    },
  })
  loader.dispose()
  assert.equal(await loader.loadChapter(0), null)
  assert.deepEqual(calls, [])
  assert.deepEqual(pinyinCallbacks, [])
})

test('dispose: 进行中 getContent 在 dispose 后 resolve,返回 null 且不回调', async () => {
  let resolveContent
  const gate = new Promise((resolve) => { resolveContent = resolve })
  const calls = []
  const pinyinCallbacks = []
  const loader = createGpuTextChapterLoader({
    call: async (method) => {
      calls.push(method)
      if (method === 'getContent') return gate
      if (method === 'getPinyinMap') return { entries: { 你: 'ni3', 好: 'hao3' } }
      throw new Error(`unexpected RPC: ${method}`)
    },
    getBook: () => BOOK,
    getChapters: () => CHAPTERS,
    getSettings: () => ({ showPinyin: true }),
    onPinyinMap: (map) => pinyinCallbacks.push(map),
  })
  const pending = loader.loadChapter(0)
  loader.dispose()
  resolveContent({ kind: 'text', content: '你好' })
  assert.equal(await pending, null)
  assert.deepEqual(calls, ['getContent'])
  assert.deepEqual(pinyinCallbacks, [])
})

test('dispose: 进行中 getPinyinMap 在 dispose 后 resolve,返回 null 且不回调', async () => {
  let resolvePinyin
  const gate = new Promise((resolve) => { resolvePinyin = resolve })
  const calls = []
  const pinyinCallbacks = []
  const loader = createGpuTextChapterLoader({
    call: async (method) => {
      calls.push(method)
      if (method === 'getContent') return { kind: 'text', content: '你好' }
      if (method === 'getPinyinMap') return gate
      throw new Error(`unexpected RPC: ${method}`)
    },
    getBook: () => BOOK,
    getChapters: () => CHAPTERS,
    getSettings: () => ({ showPinyin: true }),
    onPinyinMap: (map) => pinyinCallbacks.push(map),
  })
  const pending = loader.loadChapter(0)
  await new Promise((resolve) => setImmediate(resolve))
  loader.dispose()
  resolvePinyin({ entries: { 你: 'ni3', 好: 'hao3' } })
  assert.equal(await pending, null)
  assert.deepEqual(calls, ['getContent', 'getPinyinMap'])
  assert.deepEqual(pinyinCallbacks, [])
  assert.deepEqual(loader.getPinyinMap(), {})
})

// ---------- buildSaveProgressParams ----------

test('buildSaveProgressParams: 正常映射,anchor 记在锚点所在章且是拷贝', () => {
  const anchor = { chapterIndex: 1, paragraphIndex: 2, charOffset: 3 }
  const result = buildSaveProgressParams({
    bookId: 'book-1',
    chapters: CHAPTERS,
    progress: { anchor, chapterTitle: '进度章题' },
    currentChapter: { title: '当前章', url: '/cur' },
  })
  assert.deepEqual(result, {
    bookId: 'book-1',
    chapterIndex: 1,
    chapterTitle: '第二章',
    chapterUrl: '/c2',
    anchor: { chapterIndex: 1, paragraphIndex: 2, charOffset: 3 },
  })
  assert.notEqual(result.anchor, anchor)
  result.anchor.paragraphIndex = 99
  assert.equal(anchor.paragraphIndex, 2)
})

test('buildSaveProgressParams: 章无 title 回落 currentChapter,再回落 progress.chapterTitle', () => {
  const anchor = { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 }
  const chaptersNoTitle = [{ url: '/c1' }]
  const r1 = buildSaveProgressParams({
    bookId: 'b',
    chapters: chaptersNoTitle,
    progress: { anchor, chapterTitle: '进度章题' },
    currentChapter: { title: '当前章', url: '/cur' },
  })
  assert.equal(r1.chapterTitle, '当前章')
  assert.equal(r1.chapterUrl, '/c1')
  const r2 = buildSaveProgressParams({
    bookId: 'b',
    chapters: chaptersNoTitle,
    progress: { anchor, chapterTitle: '进度章题' },
    currentChapter: null,
  })
  assert.equal(r2.chapterTitle, '进度章题')
  const r3 = buildSaveProgressParams({
    bookId: 'b',
    chapters: [],
    progress: { anchor },
    currentChapter: { title: '当前章', url: '/cur' },
  })
  assert.equal(r3.chapterTitle, '当前章')
  assert.equal(r3.chapterUrl, '/cur')
  const r4 = buildSaveProgressParams({
    bookId: 'b',
    chapters: [{ url: '/c1' }],
    progress: { anchor },
    currentChapter: null,
  })
  assert.equal(r4.chapterTitle, '')
  assert.equal(r4.chapterUrl, '/c1')
})

test('buildSaveProgressParams: 章无 url 回落 currentChapter.url', () => {
  const result = buildSaveProgressParams({
    bookId: 'b',
    chapters: [{ title: '第一章' }],
    progress: { anchor: { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 } },
    currentChapter: { title: '当前章', url: '/cur' },
  })
  assert.equal(result.chapterTitle, '第一章')
  assert.equal(result.chapterUrl, '/cur')
})

test('buildSaveProgressParams: 缺 bookId 或 url 返回 null', () => {
  const anchor = { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 }
  assert.equal(
    buildSaveProgressParams({ bookId: null, chapters: CHAPTERS, progress: { anchor } }),
    null,
  )
  assert.equal(
    buildSaveProgressParams({ bookId: '', chapters: CHAPTERS, progress: { anchor } }),
    null,
  )
  assert.equal(
    buildSaveProgressParams({ chapters: CHAPTERS, progress: { anchor } }),
    null,
  )
  assert.equal(
    buildSaveProgressParams({ bookId: 'b', chapters: [{ title: '无址章' }], progress: { anchor }, currentChapter: null }),
    null,
  )
})