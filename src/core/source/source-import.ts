/**
 * 书源导入的纯解析：二维码文本、JS 变量包裹的 JSON。
 * 不执行任意脚本——只从文本里取第一个完整对象再按 JSON 解析，
 * 避免「导入书源」变成在本机执行陌生代码。
 */

export type QrSourcePayload = { kind: 'url'; value: string } | { kind: 'sources'; value: unknown }

/** 从 `var bookSource = {...}` / `const source = [...]` 这类文本里取出 JSON 本体。 */
export function extractJsonValue(text: string): string {
  const source = String(text ?? '').replace(/^\uFEFF/, '').trim()
  if (!source) throw new Error('内容为空')
  const start = source.search(/[[{]/)
  if (start < 0) throw new Error('没有找到书源对象，需要 {…} 或 […]')
  const open = source[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === open) depth += 1
    else if (char === close) {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error('书源对象不完整，括号没有闭合')
}

/** 解析 JS 导入文本：必须是 JSON 兼容的书源对象/数组。 */
export function parseSourceJs(text: string): unknown {
  const body = extractJsonValue(text)
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error('JS 导入需要 JSON 兼容的书源（键和字符串用双引号）')
  }
  if (!parsed || (typeof parsed !== 'object')) throw new Error('书源内容不是对象或数组')
  return parsed
}

/** 二维码内容：http(s) 当地址导入，其余按书源 JSON/JS 解析。 */
export function parseQrSource(text: string): QrSourcePayload {
  const value = String(text ?? '').trim()
  if (!value) throw new Error('二维码里没有内容')
  if (/^https?:\/\//i.test(value)) return { kind: 'url', value }
  return { kind: 'sources', value: parseSourceJs(value) }
}
