/**
 * TTS 引擎契约（#164）：纯逻辑，不碰 speechSynthesis / 网络。
 *
 * 三条路径共用一份设置：
 * - system-default：浏览器默认音色，不指定 voice；
 * - system：按设置里的音色（或第一个中文音色）念；
 * - http：服务端按用户配置的规则请求第三方接口，返回音频。
 *
 * HTTP 规则只保存契约数据，请求模板里的变量由这里渲染；服务端负责真正发请求，
 * 页面不直接访问第三方地址。规则里的 token 需要下发给设置页编辑，但备份/导出会清空。
 */

export type TtsEngine = 'system-default' | 'system' | 'http'

export const TTS_ENGINES: readonly TtsEngine[] = ['system-default', 'system', 'http']

export const TTS_ENGINE_LABELS: Record<TtsEngine, string> = {
  'system-default': '系统默认',
  system: '系统引擎',
  http: 'HTTP 接口',
}

/** 语速范围：低于 0.1 听不清，高于 2.0 多数引擎会拒绝。 */
export const TTS_RATE_MIN = 0.1
export const TTS_RATE_MAX = 2
export const TTS_RATE_STEP = 0.1

/** 单条规则最多处理的文本长度；客户端按句切块，服务端再按 280 字分片合成。 */
export const TTS_TEXT_MAX = 3000

/** 第三方接口普遍限制单次几百字；按句末标点切成安全块再拼接音频。 */
export const TTS_CHUNK_CHARS = 280

export const TTS_RULE_MAX = 8
export const TTS_RULE_NAME_MAX = 40
export const TTS_RULE_URL_MAX = 500
export const TTS_RULE_BODY_MAX = 4000
export const TTS_RULE_TOKEN_MAX = 400
export const TTS_RULE_PATH_MAX = 200
export const TTS_RULE_HEADERS_MAX = 20

export type TtsBodyType = 'form' | 'json'
export type TtsResponseType = 'audio' | 'json'
export type TtsAudioValue = 'base64' | 'url'
export type TtsMethod = 'GET' | 'POST'

export interface TtsHeader {
  name: string
  value: string
}

export interface TtsHttpRule {
  id: string
  name: string
  url: string
  method: TtsMethod
  headers: TtsHeader[]
  /** form：application/x-www-form-urlencoded；json：application/json */
  bodyType: TtsBodyType
  /** 请求模板；可用的 {{变量}} 见 TTS_TEMPLATE_VARS */
  body: string
  /** 第三方接口的令牌，模板里用 {{token}} 引用 */
  token: string
  responseType: TtsResponseType
  /** JSON 响应的取值路径（点号 + 数字下标），留空表示响应本身 */
  audioPath: string
  /** JSON 取值是 base64 音频还是音频地址 */
  audioValue: TtsAudioValue
  /** 返回音频的 MIME，如 audio/mpeg */
  mime: string
  enabled: boolean
}

export const TTS_TEMPLATE_VARS = ['text', 'rate', 'spd', 'speechRate', 'token'] as const
export type TtsTemplateVar = (typeof TTS_TEMPLATE_VARS)[number]

export class TtsRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TtsRuleError'
  }
}

/** 归一语速到 0.1–2.0，步进 0.1；坏值回落 1。 */
export function normalizeTtsRate(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return 1
  const clamped = Math.min(TTS_RATE_MAX, Math.max(TTS_RATE_MIN, numeric))
  return Math.round(clamped * 10) / 10
}

/** 百度短文本合成的 spd：0–15，默认 5，1.0× 对应 5。 */
export function baiduSpeed(rate: number): number {
  return Math.min(15, Math.max(0, Math.round(normalizeTtsRate(rate) * 5)))
}

/** 阿里云 speech_rate：-500–500，1.0× 对应 0。 */
export function aliyunSpeechRate(rate: number): number {
  const normalized = normalizeTtsRate(rate)
  return Math.min(500, Math.max(-500, Math.round((normalized - 1) * 500)))
}

const normalizeHeaderName = (value: unknown): string => {
  if (typeof value !== 'string') return ''
  const name = value.trim()
  return /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,80}$/.test(name) ? name : ''
}

const normalizeHeaders = (value: unknown): TtsHeader[] => {
  const entries: Array<[unknown, unknown]> = Array.isArray(value)
    ? value.map((item) => {
        if (!item || typeof item !== 'object') return ['', '']
        const record = item as Record<string, unknown>
        return [record.name, record.value]
      })
    : value && typeof value === 'object'
      ? Object.entries(value as Record<string, unknown>)
      : []
  const headers: TtsHeader[] = []
  for (const [rawName, rawValue] of entries) {
    if (headers.length >= TTS_RULE_HEADERS_MAX) break
    const name = normalizeHeaderName(rawName)
    if (!name) continue
    const headerValue = typeof rawValue === 'string' ? rawValue.trim().slice(0, 1000) : ''
    if (!headerValue) continue
    if (headers.some((header) => header.name.toLowerCase() === name.toLowerCase())) continue
    headers.push({ name, value: headerValue })
  }
  return headers
}

/** 模板里引用的变量名（去重、按出现顺序）。 */
export function templateVariables(template: string): string[] {
  const found: string[] = []
  const pattern = /\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(template)) !== null) {
    const name = match[1]!
    if (!found.includes(name)) found.push(name)
  }
  return found
}

/** 规则是否用到了 {{token}}（界面据此决定是否提示填密钥）。 */
export function ruleUsesToken(rule: TtsHttpRule): boolean {
  if (templateVariables(rule.body).includes('token')) return true
  return rule.headers.some((header) => templateVariables(header.value).includes('token'))
}

const jsonEscape = (value: string): string => JSON.stringify(value).slice(1, -1)
const rawEscape = (value: string): string => value

function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g, (_whole, name: string) => values[name] ?? '')
}

export interface TtsRequestInput {
  text: string
  rate?: number
}

export interface TtsRequestPlan {
  url: string
  method: TtsMethod
  headers: Record<string, string>
  body?: string
}

/**
 * 由规则和文本生成请求。form 模板按 URL 编码；JSON 模板里的文本按 JSON 字符串转义。
 * GET 规则把表单参数拼到 query 上（JSON 请求体不能用 GET）。
 */
export function buildTtsRequest(rule: TtsHttpRule, input: TtsRequestInput): TtsRequestPlan {
  const rate = normalizeTtsRate(input.rate)
  const text = typeof input.text === 'string' ? input.text : ''
  const json = rule.bodyType === 'json'
  const escape = json ? jsonEscape : encodeURIComponent
  const values: Record<string, string> = {
    text: escape(text),
    rate: String(rate),
    spd: String(baiduSpeed(rate)),
    speechRate: String(aliyunSpeechRate(rate)),
    token: escape(rule.token),
  }
  const headers: Record<string, string> = {}
  // 请求头里的 token 用原值，不做 URL/JSON 转义。
  const headerValues = { ...values, token: rule.token }
  for (const header of rule.headers) {
    const value = renderTemplate(header.value, headerValues).trim()
    if (!value) continue
    headers[header.name] = value
  }
  const body = rule.body ? renderTemplate(rule.body, values) : ''
  if (rule.method === 'POST') {
    if (body && !Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = json ? 'application/json' : 'application/x-www-form-urlencoded'
    }
    return { url: rule.url, method: 'POST', headers, ...(body ? { body } : {}) }
  }
  if (json && body) throw new TtsRuleError('GET 规则不能用 JSON 请求体，请改用表单参数')
  if (!body) return { url: rule.url, method: 'GET', headers }
  let url: URL
  try {
    url = new URL(rule.url)
  } catch {
    throw new TtsRuleError('HTTP 朗读规则的地址不是合法 URL')
  }
  const query = body.startsWith('?') ? body.slice(1) : body
  url.search = url.search ? `${url.search}&${query}` : `?${query}`
  return { url: url.toString(), method: 'GET', headers }
}

function stringOr(value: unknown, fallback: string, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
  } catch {
    return false
  }
}

function normalizeRule(raw: unknown, index: number, strict: boolean, seen: Set<string>): TtsHttpRule | null {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const fallbackId = `rule-${index + 1}`
  let id = stringOr(source.id, fallbackId, 40)
  if (!/^[A-Za-z0-9_-]+$/.test(id)) id = fallbackId
  if (seen.has(id)) id = fallbackId
  while (seen.has(id)) id = `${id}-${index + 1}`
  const name = stringOr(source.name, '', TTS_RULE_NAME_MAX) || `规则 ${index + 1}`
  const url = stringOr(source.url, '', TTS_RULE_URL_MAX)
  const method: TtsMethod = source.method === 'GET' ? 'GET' : 'POST'
  const bodyType: TtsBodyType = source.bodyType === 'json' ? 'json' : 'form'
  const body = stringOr(source.body, '', TTS_RULE_BODY_MAX)
  const token = stringOr(source.token, '', TTS_RULE_TOKEN_MAX)
  const responseType: TtsResponseType = source.responseType === 'json' ? 'json' : 'audio'
  const audioPath = stringOr(source.audioPath, '', TTS_RULE_PATH_MAX)
  const audioValue: TtsAudioValue = source.audioValue === 'url' ? 'url' : 'base64'
  const mime = stringOr(source.mime, 'audio/mpeg', 80) || 'audio/mpeg'
  const enabled = source.enabled === undefined ? true : source.enabled !== false
  const headers = normalizeHeaders(source.headers)
  const rule: TtsHttpRule = {
    id,
    name,
    url,
    method,
    headers,
    bodyType,
    body,
    token,
    responseType,
    audioPath,
    audioValue,
    mime,
    enabled,
  }
  const fail = (message: string): null => {
    if (strict) throw new TtsRuleError(message)
    return null
  }
  if (!isHttpUrl(url)) return fail(`「${name}」的请求地址必须是 http/https URL`)
  if (method === 'GET' && bodyType === 'json' && body) {
    return fail(`「${name}」是 GET 规则，请求体不能用 JSON`)
  }
  for (const template of [body, ...headers.map((header) => header.value)]) {
    const unknown = templateVariables(template).filter(
      (variable) => !(TTS_TEMPLATE_VARS as readonly string[]).includes(variable),
    )
    if (unknown.length > 0) {
      return fail(`「${name}」的模板里有不认识的变量 {{${unknown[0]}}}`)
    }
  }
  if (responseType === 'json' && !audioPath) {
    return fail(`「${name}」是 JSON 响应，必须填写取值路径`)
  }
  seen.add(id)
  return rule
}

/**
 * 归一 HTTP 规则列表：宽松模式丢弃坏规则（读旧设置时用），
 * 严格模式抛出可读错误（保存时用，避免静默丢配置）。
 */
export function normalizeTtsHttpRules(
  value: unknown,
  options: { strict?: boolean } = {},
): TtsHttpRule[] {
  if (!Array.isArray(value)) {
    if (options.strict && value !== undefined && value !== null) throw new TtsRuleError('HTTP 朗读规则必须是数组')
    return []
  }
  if (options.strict && value.length > TTS_RULE_MAX) {
    throw new TtsRuleError(`最多保存 ${TTS_RULE_MAX} 条 HTTP 朗读规则`)
  }
  const seen = new Set<string>()
  const rules: TtsHttpRule[] = []
  for (const [index, item] of value.slice(0, TTS_RULE_MAX).entries()) {
    const rule = normalizeRule(item, index, options.strict === true, seen)
    if (rule) rules.push(rule)
  }
  return rules
}

/** 百度 / 阿里云两条预设；返回独立副本，改一条不会污染另一条。 */
export function ttsHttpRulePresets(): TtsHttpRule[] {
  return [
    {
      id: 'baidu',
      name: '百度短文本',
      url: 'https://tsn.baidu.com/text2audio',
      method: 'POST',
      headers: [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
      bodyType: 'form',
      body: 'tex={{text}}&tok={{token}}&cuid=mo-reader&ctp=1&lan=zh&spd={{spd}}&pit=5&vol=5&per=0&aue=3',
      token: '',
      responseType: 'audio',
      audioPath: '',
      audioValue: 'base64',
      mime: 'audio/mpeg',
      enabled: true,
    },
    {
      id: 'aliyun',
      name: '阿里云智能语音',
      url: 'https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/tts',
      method: 'POST',
      headers: [{ name: 'Content-Type', value: 'application/json' }],
      bodyType: 'json',
      body: '{"appkey":"填阿里云 Appkey","token":"{{token}}","text":"{{text}}","format":"mp3","sample_rate":16000,"voice":"xiaoyun","volume":50,"speech_rate":{{speechRate}},"pitch_rate":0}',
      token: '',
      responseType: 'audio',
      audioPath: '',
      audioValue: 'base64',
      mime: 'audio/mpeg',
      enabled: true,
    },
  ]
}

/** 规则缺什么才能用：返回可读原因，空串表示可用。 */
export function ttsRuleProblem(rule: TtsHttpRule): string {
  if (!rule.enabled) return '这条 HTTP 规则已停用'
  if (!rule.url) return 'HTTP 规则还没填请求地址'
  if (ruleUsesToken(rule) && !rule.token) return 'HTTP 规则还没填密钥'
  return ''
}

export interface TtsEngineAvailability {
  supported: boolean
  /** 是否已拿到音色列表结论（含等过 voiceschanged 仍为空） */
  loaded: boolean
  voiceLangs: readonly string[]
}

export interface TtsSettingsView {
  ttsEngine: TtsEngine
  ttsVoice: string
  ttsHttpRuleId: string
  ttsHttpRules: readonly TtsHttpRule[]
}

export type TtsEnginePlan =
  | { kind: 'system'; mode: 'default' | 'voice'; voiceUri: string }
  | { kind: 'http'; rule: TtsHttpRule }
  | { kind: 'blocked'; message: string }

/** 系统 TTS 有没有中文音色；与 speech.ts 的 speechBlockedMessage 同一判据。 */
function hasChineseVoice(langs: readonly string[]): boolean {
  return langs.some((lang) => typeof lang === 'string' && lang.toLowerCase().startsWith('zh'))
}

/**
 * 由「本书生效设置」和语音环境解析引擎。书级覆盖已经合并进 settings，
 * 所以换书后重新取 effectiveSettings 就不会串用上一本的引擎。
 */
export function resolveTtsEngine(
  settings: TtsSettingsView,
  availability: TtsEngineAvailability,
): TtsEnginePlan {
  if (settings.ttsEngine === 'http') {
    const rule = settings.ttsHttpRules.find((item) => item.id === settings.ttsHttpRuleId)
    if (!rule) return { kind: 'blocked', message: '还没有选择 HTTP 朗读规则' }
    const problem = ttsRuleProblem(rule)
    if (problem) return { kind: 'blocked', message: problem }
    return { kind: 'http', rule }
  }
  if (!availability.supported) return { kind: 'blocked', message: '当前浏览器不支持系统朗读' }
  // 系统默认也要求有中文音色：否则会拿英文音色念中文，等于「不能朗读」。
  if (availability.loaded && !hasChineseVoice(availability.voiceLangs)) {
    return { kind: 'blocked', message: '系统没有中文音色，暂时不能朗读' }
  }
  if (settings.ttsEngine === 'system-default') {
    return { kind: 'system', mode: 'default', voiceUri: '' }
  }
  return { kind: 'system', mode: 'voice', voiceUri: settings.ttsVoice }
}

/** 备份/导出前去掉规则里的密钥：规则本身可以随包走，token 不能。 */
export function withoutTtsSecrets(rules: unknown): unknown {
  if (!Array.isArray(rules)) return rules
  return rules.map((item) =>
    item && typeof item === 'object'
      ? { ...(item as Record<string, unknown>), token: '' }
      : item,
  )
}

/** 点号 + 数字下标的取值路径；缺失返回 undefined。 */
export function pickByPath(value: unknown, path: string): unknown {
  const trimmed = path.trim()
  if (!trimmed) return value
  const segments = trimmed
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((segment) => segment.trim())
    .filter(Boolean)
  let current: unknown = value
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined
      current = current[index]
      continue
    }
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

export interface TtsResponseInput {
  contentType: string
  data: Buffer
  text: string
}

export type TtsDecodedResponse =
  | { kind: 'audio'; data: Buffer; mime: string }
  | { kind: 'url'; url: string }

function jsonErrorMessage(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const record = payload as Record<string, unknown>
  if (typeof record.err_no === 'number' && record.err_no !== 0) {
    return typeof record.err_msg === 'string' ? record.err_msg : `错误码 ${record.err_no}`
  }
  for (const key of ['err_msg', 'Message', 'message', 'error_msg']) {
    if (typeof record[key] === 'string' && record[key]) return record[key] as string
  }
  if (typeof record.code === 'string' && record.code) return record.code
  return ''
}

/**
 * 解析第三方响应：音频直接收下；JSON 按路径取值，值可以是 base64 或音频地址。
 * 第三方出错时把 JSON 里的错误信息带出来，页面才能给出可读原因。
 */
export function decodeTtsResponse(rule: TtsHttpRule, input: TtsResponseInput): TtsDecodedResponse {
  const contentType = (input.contentType || '').toLowerCase()
  const looksJson = contentType.includes('json') || contentType.includes('javascript')
  if (rule.responseType === 'audio' && !looksJson) {
    if (input.data.length === 0) throw new TtsRuleError('语音接口返回了空响应')
    // 没有 Content-Type 时按规则信任；明确是 HTML/文本则是接口报错页，不能当音频播。
    const isAudio =
      !contentType || contentType.startsWith('audio/') || contentType.includes('octet-stream')
    if (!isAudio) {
      throw new TtsRuleError(`语音接口返回了非音频内容（${input.contentType || '未知类型'}）`)
    }
    return { kind: 'audio', data: input.data, mime: rule.mime }
  }
  let payload: unknown
  try {
    payload = JSON.parse(input.text)
  } catch {
    throw new TtsRuleError(`语音接口返回的内容无法解析（${input.contentType || '未知类型'}）`)
  }
  const message = jsonErrorMessage(payload)
  if (message) throw new TtsRuleError(`语音接口报错：${message}`)
  const picked = pickByPath(payload, rule.audioPath)
  if (typeof picked !== 'string' || !picked.trim()) {
    throw new TtsRuleError('语音接口没有返回音频，检查取值路径')
  }
  const value = picked.trim()
  if (rule.audioValue === 'url') {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw new TtsRuleError('语音接口返回的音频地址不合法')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new TtsRuleError('语音接口返回的音频地址不是 http/https')
    }
    return { kind: 'url', url: url.toString() }
  }
  const base64 = value.startsWith('data:') ? value.slice(value.indexOf(',') + 1) : value
  return { kind: 'audio', data: Buffer.from(base64, 'base64'), mime: rule.mime }
}

/**
 * 把长文本切成第三方接口能接受的块：优先句末标点，其次逗号/空格，最后硬切。
 * 不丢字符，拼接回去与原文一致。
 */
export function splitTtsText(text: string, limit = TTS_CHUNK_CHARS): string[] {
  const source = typeof text === 'string' ? text : ''
  if (!source) return []
  const max = Math.min(1000, Math.max(20, Math.floor(limit) || TTS_CHUNK_CHARS))
  if (source.length <= max) return [source]
  const chunks: string[] = []
  let rest = source
  while (rest.length > max) {
    let cut = -1
    for (const mark of ['。', '！', '？', '；', '…', '\n', '.', '!', '?', ';', '，', ',', ' ']) {
      const index = rest.lastIndexOf(mark, max)
      if (index >= Math.floor(max / 3)) {
        cut = index + mark.length
        break
      }
    }
    if (cut <= 0) cut = max
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) chunks.push(rest)
  return chunks
}
