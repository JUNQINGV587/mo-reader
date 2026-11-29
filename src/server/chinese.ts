/** 简繁转换与拼音表：词典留在服务端，客户端只在开启对应功能时按需取用。 */
// @ts-ignore opencc-js 无类型声明，但有稳定的 Converter 导出
import { Converter as CnToTw } from 'opencc-js/cn2t'
// @ts-ignore
import { Converter as TwToCn } from 'opencc-js/t2cn'
import { pinyin } from 'pinyin-pro'
import { CHINESE_MODE_IDS, normalizeChineseMode, type ChineseMode } from '../core/reader/reader-details.js'
import { isHanChar } from '../core/reader/chinese.js'

export const CHINESE_TEXT_MAX = 2_000_000
export const PINYIN_CHAR_MAX = 5_000

let cnToTw: ((text: string) => string) | null = null
let twToCn: ((text: string) => string) | null = null
const pinyinCache = new Map<string, string>()

function converter(mode: Exclude<ChineseMode, 'off'>): (text: string) => string {
  if (mode === 'traditional') {
    cnToTw ??= CnToTw({ from: 'cn', to: 'tw' }) as (text: string) => string
    return cnToTw
  }
  twToCn ??= TwToCn({ from: 'tw', to: 'cn' }) as (text: string) => string
  return twToCn
}

export function convertChineseText(text: unknown, mode: unknown): string {
  if (typeof text !== 'string') throw new Error('缺少要转换的正文')
  if (text.length > CHINESE_TEXT_MAX) throw new Error('正文太长，无法一次转换')
  if (!CHINESE_MODE_IDS.includes(mode as ChineseMode)) throw new Error('简繁转换方式不正确')
  const target = normalizeChineseMode(mode)
  if (target === 'off' || !text) return text
  return converter(target)(text)
}

export function pinyinEntries(chars: unknown): Record<string, string> {
  if (!Array.isArray(chars)) throw new Error('缺少要注音的字')
  if (chars.length > PINYIN_CHAR_MAX) throw new Error('一次最多查询 5000 个字的拼音')
  const entries: Record<string, string> = {}
  for (const item of chars) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 2) continue
    for (const char of Array.from(item)) {
      if (!isHanChar(char)) continue
      const cached = pinyinCache.get(char)
      if (cached !== undefined) {
        if (cached) entries[char] = cached
        continue
      }
      const result = pinyin(char, { toneType: 'symbol', type: 'string' }).trim()
      const value = result === char ? '' : result
      pinyinCache.set(char, value)
      if (value) entries[char] = value
    }
  }
  return entries
}
