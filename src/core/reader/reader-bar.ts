/**
 * 手机/平板阅读页底栏（#182）：断点、中央点按、全书百分比、目录落点与顶栏标题。
 * 纯逻辑，DOM 与样式留在 App.vue。
 */
import { tapZoneIndex } from './reader-config.js'

/** 达到这个宽度且指针精确时交给电脑工具条（#183）；更窄或触屏都用底栏。 */
export const READER_BAR_BREAKPOINT = 1024

export interface ReaderBarOptions {
  coarsePointer: boolean
  viewportWidth: number
}

/** 手机/平板（触屏或窄屏）用底栏；宽屏精确指针留给电脑工具条。 */
export function usesReaderBarChrome(options: ReaderBarOptions): boolean {
  return options.coarsePointer || !(options.viewportWidth >= READER_BAR_BREAKPOINT)
}

/** 只有正文正中间（九宫格中心）呼出/收起，其余位置无动作。 */
export function isBarToggleTap(xRatio: number, yRatio: number): boolean {
  return tapZoneIndex(xRatio, yRatio) === 4
}

/** 全书百分比夹到 0~100 并四舍五入；非数字按 0 处理。 */
export function clampBookPercent(percent: number): number {
  const value = Number(percent)
  if (Number.isNaN(value) || value <= 0) return 0
  if (value >= 100) return 100
  return Math.round(value)
}

/** 底栏只读滑杆右侧的整百分比。 */
export function formatBookPercent(percent: number): string {
  return `${clampBookPercent(percent)}%`
}

/** 目录选章落点：该章第一段开头。 */
export function chapterStartAnchor(chapterIndex: number): {
  chapterIndex: number
  paragraphIndex: number
  charOffset: number
} {
  const value = Number(chapterIndex)
  const index = Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
  return { chapterIndex: index, paragraphIndex: 0, charOffset: 0 }
}

const ARABIC_CHAPTER = /第\s*(\d+)\s*([章回节卷])/
const CHINESE_CHAPTER = /第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章回节卷]/

/**
 * 顶栏章名：能认出「第 X 章」就只留这一截（阿拉伯数字统一成「第 13 章」），
 * 否则退回章节标题；标题也没有时按章号补一个。
 */
export function chapterShortLabel(title: string, chapterIndex: number): string {
  const text = String(title ?? '').trim()
  if (text) {
    const arabic = ARABIC_CHAPTER.exec(text)
    if (arabic) return `第 ${arabic[1]} ${arabic[2]}`
    const chinese = CHINESE_CHAPTER.exec(text)
    if (chinese) return chinese[0].trim()
    return text
  }
  const value = Number(chapterIndex)
  const index = Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
  return `第 ${index + 1} 章`
}

/** 顶栏整行：书名 · 第 X 章；没有书名时只留章名。 */
export function readerBarTitle(bookName: string, chapterTitle: string, chapterIndex: number): string {
  const label = chapterShortLabel(chapterTitle, chapterIndex)
  const name = String(bookName ?? '').trim()
  return name ? `${name} · ${label}` : label
}
