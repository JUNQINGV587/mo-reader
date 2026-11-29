/** 客户端只保留拼音缓存与汉字判断；简繁词典和拼音表由服务端按需提供。 */
const pinyinCache = new Map<string, string>()

export function isHanChar(char: string): boolean {
  return /[\u3400-\u9fff]/.test(char)
}

/** 写入服务端返回的拼音表；只覆盖有拼音的字。 */
export function setPinyinEntries(entries: Record<string, string>): void {
  for (const [char, value] of Object.entries(entries)) {
    if (typeof value === 'string' && value) pinyinCache.set(char, value)
  }
}

/** 单个汉字的带调拼音；非汉字或尚未取到拼音时返回空串。 */
export function pinyinForChar(char: string): string {
  if (!isHanChar(char)) return ''
  return pinyinCache.get(char) ?? ''
}
