import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * HTTP TTS 契约（#164）：纯逻辑测试，不起服务、不发网络请求。
 * 前置：npm run build:server（测试 import 的是 dist/core/*）。
 */

const tts = await import('../dist/core/reader/tts.js')

const rule = (patch = {}) => ({
  id: 'r1',
  name: '测试',
  url: 'https://tts.example.com/api',
  method: 'POST',
  headers: [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
  bodyType: 'form',
  body: 'tex={{text}}&tok={{token}}&spd={{spd}}',
  token: 'abc',
  responseType: 'audio',
  audioPath: '',
  audioValue: 'base64',
  mime: 'audio/mpeg',
  enabled: true,
  ...patch,
})

test('语速归一到 0.1–2.0，步进 0.1', () => {
  assert.equal(tts.normalizeTtsRate(0.5), 0.5)
  assert.equal(tts.normalizeTtsRate(0.04), 0.1)
  assert.equal(tts.normalizeTtsRate(9), 2)
  assert.equal(tts.normalizeTtsRate('1.54'), 1.5)
  assert.equal(tts.normalizeTtsRate(Number.NaN), 1)
  assert.equal(tts.normalizeTtsRate(undefined), 1)
})

test('百度 spd 与阿里云 speech_rate 随语速换算', () => {
  assert.equal(tts.baiduSpeed(1), 5)
  assert.equal(tts.baiduSpeed(0.5), 3)
  assert.equal(tts.baiduSpeed(2), 10)
  assert.equal(tts.aliyunSpeechRate(1), 0)
  assert.equal(tts.aliyunSpeechRate(0.5), -250)
  assert.equal(tts.aliyunSpeechRate(1.5), 250)
})

test('表单模板做 URL 编码，请求头里的 token 不转义', () => {
  const plan = tts.buildTtsRequest(
    rule({ headers: [...rule().headers, { name: 'X-Token', value: '{{token}}' }] }),
    { text: '你好 & 世界', rate: 1 },
  )
  assert.equal(plan.method, 'POST')
  assert.equal(plan.headers['Content-Type'], 'application/x-www-form-urlencoded')
  assert.equal(plan.headers['X-Token'], 'abc')
  assert.ok(plan.body.includes('tex=%E4%BD%A0%E5%A5%BD%20%26%20%E4%B8%96%E7%95%8C'))
  assert.ok(plan.body.includes('spd=5'))
  assert.ok(plan.body.includes('tok=abc'))
})

test('JSON 模板按 JSON 字符串转义，没写 Content-Type 时自动补', () => {
  const plan = tts.buildTtsRequest(
    rule({
      bodyType: 'json',
      headers: [],
      body: '{"text":"{{text}}","speech_rate":{{speechRate}},"token":"{{token}}"}',
    }),
    { text: '他说："好"\n下一行', rate: 1.5 },
  )
  assert.equal(plan.headers['Content-Type'], 'application/json')
  const payload = JSON.parse(plan.body)
  assert.equal(payload.text, '他说："好"\n下一行')
  assert.equal(payload.speech_rate, 250)
  assert.equal(payload.token, 'abc')
})

test('GET 规则把表单参数拼到已有 query 之后', () => {
  const plan = tts.buildTtsRequest(
    rule({ method: 'GET', url: 'https://tts.example.com/api?lang=zh', body: 'tex={{text}}' }),
    { text: '你好', rate: 1 },
  )
  assert.equal(plan.method, 'GET')
  const url = new URL(plan.url)
  assert.equal(url.searchParams.get('lang'), 'zh')
  assert.equal(url.searchParams.get('tex'), '你好')
  assert.throws(
    () => tts.buildTtsRequest(rule({ method: 'GET', bodyType: 'json', body: '{}' }), { text: 'x' }),
    /GET 规则不能用 JSON/,
  )
})

test('严格模式超过 8 条规则直接报错，不静默丢弃', () => {
  const rules = Array.from({ length: 9 }, (_, index) => ({
    id: `r${index}`,
    name: `规则${index}`,
    url: 'https://example.com/tts',
    method: 'POST',
    headers: [],
    bodyType: 'form',
    body: 'text={{text}}',
    token: '',
    responseType: 'audio',
    audioPath: '',
    audioValue: 'base64',
    mime: 'audio/mpeg',
    enabled: true,
  }))
  assert.throws(() => tts.normalizeTtsHttpRules(rules, { strict: true }), /最多保存 8 条/)
  assert.equal(tts.normalizeTtsHttpRules(rules).length, 8)
})

test('规则校验：坏地址、未知变量、JSON 无取值路径都报可读错误', () => {
  assert.throws(
    () => tts.normalizeTtsHttpRules([rule({ url: 'ftp://x/y' })], { strict: true }),
    /http\/https/,
  )
  assert.throws(
    () => tts.normalizeTtsHttpRules([rule({ body: '{{who}}' })], { strict: true }),
    /不认识的变量 \{\{who\}\}/,
  )
  assert.throws(
    () => tts.normalizeTtsHttpRules([rule({ responseType: 'json', audioPath: '' })], { strict: true }),
    /取值路径/,
  )
  const lenient = tts.normalizeTtsHttpRules([rule({ url: 'ftp://x/y' }), rule({ id: 'ok' })])
  assert.deepEqual(lenient.map((item) => item.id), ['ok'])
})

test('规则 id 去重，规则条数封顶', () => {
  const rules = tts.normalizeTtsHttpRules([
    rule({ id: 'dup' }),
    rule({ id: 'dup' }),
    ...Array.from({ length: 9 }, (_, index) => rule({ id: `n${index}` })),
  ])
  assert.equal(rules.length, 8)
  assert.equal(rules[0].id, 'dup')
  assert.notEqual(rules[1].id, 'dup')
})

test('百度/阿里云预设都是合法规则，模板变量可用', () => {
  const presets = tts.ttsHttpRulePresets()
  assert.deepEqual(presets.map((item) => item.id), ['baidu', 'aliyun'])
  const normalized = tts.normalizeTtsHttpRules(presets, { strict: true })
  assert.equal(normalized.length, 2)
  assert.equal(normalized[0].method, 'POST')
  assert.equal(normalized[1].bodyType, 'json')
  // 两条预设都需要用户填 token，界面据此提示
  assert.ok(tts.ruleUsesToken(normalized[0]))
  assert.ok(tts.ruleUsesToken(normalized[1]))
  assert.match(tts.ttsRuleProblem(normalized[0]), /密钥/)
})

test('引擎解析：三种模式、缺规则、无中文音色、浏览器不支持', () => {
  const base = {
    ttsEngine: 'system-default',
    ttsVoice: '',
    ttsHttpRuleId: '',
    ttsHttpRules: [],
  }
  const voices = { supported: true, loaded: true, voiceLangs: ['zh-CN', 'en-US'] }
  assert.deepEqual(tts.resolveTtsEngine(base, voices), { kind: 'system', mode: 'default', voiceUri: '' })
  assert.deepEqual(
    tts.resolveTtsEngine({ ...base, ttsEngine: 'system', ttsVoice: 'zh-voice' }, voices),
    { kind: 'system', mode: 'voice', voiceUri: 'zh-voice' },
  )
  assert.match(
    tts.resolveTtsEngine({ ...base, ttsEngine: 'system' }, { supported: true, loaded: true, voiceLangs: ['en-US'] }).message,
    /没有中文音色/,
  )
  // 系统默认同样不能拿英文音色念中文
  assert.match(
    tts.resolveTtsEngine(base, { supported: true, loaded: true, voiceLangs: ['en-US'] }).message,
    /没有中文音色/,
  )
  assert.match(
    tts.resolveTtsEngine({ ...base, ttsEngine: 'system' }, { supported: false, loaded: true, voiceLangs: [] }).message,
    /不支持系统朗读/,
  )
  assert.match(tts.resolveTtsEngine({ ...base, ttsEngine: 'http' }, voices).message, /还没有选择 HTTP/)
  const httpRule = rule()
  assert.equal(
    tts.resolveTtsEngine(
      { ...base, ttsEngine: 'http', ttsHttpRuleId: 'r1', ttsHttpRules: [httpRule] },
      voices,
    ).kind,
    'http',
  )
  assert.match(
    tts.resolveTtsEngine(
      { ...base, ttsEngine: 'http', ttsHttpRuleId: 'r1', ttsHttpRules: [rule({ token: '' })] },
      voices,
    ).message,
    /密钥/,
  )
})

test('音频响应直接收下；HTML 报错页不当音频播', () => {
  const decoded = tts.decodeTtsResponse(rule(), {
    contentType: 'audio/mpeg',
    data: Buffer.from([1, 2, 3]),
    text: '',
  })
  assert.equal(decoded.kind, 'audio')
  assert.deepEqual([...decoded.data], [1, 2, 3])
  assert.throws(
    () => tts.decodeTtsResponse(rule(), { contentType: 'text/html', data: Buffer.from('<html>'), text: '<html>' }),
    /非音频内容/,
  )
  assert.throws(
    () => tts.decodeTtsResponse(rule(), { contentType: 'audio/mpeg', data: Buffer.alloc(0), text: '' }),
    /空响应/,
  )
})

test('第三方 JSON 报错带出原因；base64 与音频地址都能取', () => {
  assert.throws(
    () =>
      tts.decodeTtsResponse(rule(), {
        contentType: 'application/json',
        data: Buffer.from('{"err_no":500,"err_msg":"token 无效"}'),
        text: '{"err_no":500,"err_msg":"token 无效"}',
      }),
    /token 无效/,
  )
  const base64 = tts.decodeTtsResponse(rule({ responseType: 'json', audioPath: 'data.audio' }), {
    contentType: 'application/json',
    data: Buffer.from(JSON.stringify({ data: { audio: Buffer.from('abc').toString('base64') } })),
    text: JSON.stringify({ data: { audio: Buffer.from('abc').toString('base64') } }),
  })
  assert.equal(base64.kind, 'audio')
  assert.equal(base64.data.toString(), 'abc')
  assert.throws(
    () =>
      tts.decodeTtsResponse(rule({ responseType: 'json', audioPath: 'data.audio' }), {
        contentType: 'application/json',
        data: Buffer.from('{"data":{}}'),
        text: '{"data":{}}',
      }),
    /取值路径/,
  )
  const url = tts.decodeTtsResponse(
    rule({ responseType: 'json', audioPath: 'data[0].url', audioValue: 'url' }),
    {
      contentType: 'application/json',
      data: Buffer.from('{"data":[{"url":"https://cdn.example.com/a.mp3"}]}'),
      text: '{"data":[{"url":"https://cdn.example.com/a.mp3"}]}',
    },
  )
  assert.deepEqual(url, { kind: 'url', url: 'https://cdn.example.com/a.mp3' })
})

test('点号/下标取值路径', () => {
  const payload = { data: [{ url: 'a' }], nested: { value: 2 } }
  assert.equal(tts.pickByPath(payload, 'data[0].url'), 'a')
  assert.equal(tts.pickByPath(payload, 'nested.value'), 2)
  assert.equal(tts.pickByPath(payload, 'nested.missing'), undefined)
  assert.equal(tts.pickByPath(payload, ''), payload)
})

test('长文本按标点分片，拼回去不丢字', () => {
  const text = `${'第一句。'.repeat(80)}${'第二句！'.repeat(80)}`
  const chunks = tts.splitTtsText(text, 100)
  assert.ok(chunks.length > 1)
  assert.equal(chunks.join(''), text)
  assert.ok(chunks.every((chunk) => chunk.length <= 100))
  assert.equal(tts.splitTtsText('短句', 100).length, 1)
  assert.deepEqual(tts.splitTtsText('', 100), [])
  // 没有标点也要硬切，不能超限
  const hard = tts.splitTtsText('字'.repeat(500), 100)
  assert.ok(hard.every((chunk) => chunk.length <= 100))
  assert.equal(hard.join(''), '字'.repeat(500))
})
