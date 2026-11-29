/** 简繁转换与拼音注音；转换器懒加载，默认 off 时不初始化词典。 */
// @ts-ignore opencc-js 无类型声明，但有稳定的 Converter 导出
import { Converter as CnToTw } from 'opencc-js/cn2t'
// @ts-ignore
import { Converter as TwToCn } from 'opencc-js/t2cn'
import { pinyin } from 'pinyin-pro'
import type { ChineseMode } from './reader-details.js'

let cnToTw: ((text: string) => string) | null = null
let twToCn: ((text: string) => string) | null = null
const pinyinCache = new Map<string, string>()

export function convertChinese(text: string, mode: ChineseMode): string {
  if (!text || mode === 'off') return text
  if (mode === 'traditional') {
    cnToTw ??= CnToTw({ from: 'cn', to: 'tw' }) as (text: string) => string
    return cnToTw(text)
  }
  twToCn ??= TwToCn({ from: 'tw', to: 'cn' }) as (text: string) => string
  return twToCn(text)
}

export function isHanChar(char: string): boolean {
  return /[\u3400-\u9fff]/.test(char)
}

/** 单个汉字的带调拼音；非汉字返回空串，结果缓存。 */
export function pinyinForChar(char: string): string {
  if (!isHanChar(char)) return ''
  const cached = pinyinCache.get(char)
  if (cached !== undefined) return cached
  const result = pinyin(char, { toneType: 'symbol', type: 'string' }).trim()
  const value = result === char ? '' : result
  pinyinCache.set(char, value)
  return value
}
