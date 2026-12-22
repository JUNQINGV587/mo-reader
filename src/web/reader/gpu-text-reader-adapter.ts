// #204b1 生产文字阅读纯适配模块:把旧 App.vue 的文字章节管线抽成无 UI、无 WebGL、
// 无 Vue 依赖的可测试模块:章节内容获取(getContent)、替换规则、简繁转换、
// 拼音字符收集与缓存、可读章序、进度保存参数映射。
// 宿主(阅读页/App)负责把本模块接到 RPC 与 UI;本模块不触 DOM、不直接发请求
// (一切 RPC 都走注入的 call),也不碰 Vue 响应式。

import { isHanChar } from '../../core/reader/chinese'
import type { ParagraphAnchor, ScrollChapter } from '../../core/reader/scroll-session'

/** 书籍摘要:取内容至少需要 id 与 origin。 */
export interface GpuTextBook {
  id?: string
  name?: string
  origin?: string
}

/** 目录里的一条;isVolume 卷分隔条目没有正文。 */
export interface GpuTextChapter {
  title?: string
  url?: string
  isVolume?: boolean
}

/** 注入的 RPC 通道:与宿主的 call(method, params) 同形。 */
export type GpuTextCall = <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>

/** 适配模块用到的阅读设置子集(对应 ReaderSettings 的相关字段)。 */
export interface GpuTextReaderSettings {
  /** 简繁模式;缺省/'off'/空串表示不转换。 */
  chineseMode?: string
  showPinyin?: boolean
  replaceEnabled?: boolean
  replaceRules?: Array<{
    pattern?: string
    replacement?: string
    regex?: boolean
    enabled?: boolean
    scope?: 'content' | 'title' | 'both'
  }>
}

export interface GpuTextChapterLoaderOptions {
  call: GpuTextCall
  getBook: () => GpuTextBook | null
  getChapters: () => readonly GpuTextChapter[]
  getSettings: () => GpuTextReaderSettings
  /** 拼音缓存合并后的回调;载荷是当前缓存的浅拷贝。 */
  onPinyinMap?: (map: Record<string, string>) => void
  /** 预置拼音缓存(如本地恢复);loader 内部拷贝,不引用原对象。 */
  initialPinyinMap?: Record<string, string>
  /** 单次请求缺字上限;默认 2000,与旧 App.vue watcher 的 slice(0, 2000) 一致。 */
  pinyinLimit?: number
}

export interface GpuTextChapterLoader {
  loadChapter(index: number): Promise<ScrollChapter | null>
  getPinyinMap(): Record<string, string>
  dispose(): void
}

/** 拼音缺字单次请求的默认上限。 */
const DEFAULT_PINYIN_LIMIT = 2000

/**
 * 可读章序:返回既非卷分隔、又有非空 url 的章的原始下标,保持原顺序;
 * 全无效返回空数组。与 ReaderSceneOptions.order 的口径一致。
 */
export function readableChapterOrder(chapters: readonly GpuTextChapter[]): number[] {
  const order: number[] = []
  chapters.forEach((chapter, index) => {
    if (!chapter.isVolume && typeof chapter.url === 'string' && chapter.url.length > 0) order.push(index)
  })
  return order
}

/**
 * 对一段文本应用替换规则;与旧 App.vue applyReaderReplaceRules 等价:
 * replaceEnabled 非真直接返回原文;规则须 enabled 且有 pattern;
 * scope 缺省 'content';kind='title' 只跑 title/both,kind='content' 只跑 content/both;
 * regex 为真用 new RegExp(pattern,'g') 全局替换,否则字面 split/join;
 * 非法正则逐条跳过。不修改传入的 settings 与规则。
 */
export function applyGpuTextReplaceRules(
  text: string,
  kind: 'title' | 'content',
  settings: GpuTextReaderSettings,
): string {
  if (!settings.replaceEnabled) return text
  let result = text
  for (const rule of settings.replaceRules ?? []) {
    if (!rule.enabled || !rule.pattern) continue
    const scope = rule.scope ?? 'content'
    if (kind === 'title' ? scope === 'content' : scope === 'title') continue
    try {
      result = rule.regex
        ? result.replace(new RegExp(rule.pattern, 'g'), rule.replacement ?? '')
        : result.split(rule.pattern).join(rule.replacement ?? '')
    } catch {
      // 非法正则跳过,与旧行为一致。
    }
  }
  return result
}

/**
 * 按出现顺序收集还没有拼音的汉字,去重后最多 limit 个(默认 2000)。
 * 非汉字与已有非空拼音的字跳过;口径与旧 App.vue 拼音 watcher 一致。
 */
export function collectPinyinChars(
  text: string,
  existing?: Record<string, string>,
  limit?: number,
): string[] {
  const max = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_PINYIN_LIMIT
  const seen = new Set<string>()
  const chars: string[] = []
  for (const char of text) {
    if (!isHanChar(char)) continue
    if (existing?.[char]) continue
    if (seen.has(char)) continue
    seen.add(char)
    chars.push(char)
    if (chars.length >= max) break
  }
  return chars
}

/**
 * 把阅读进度映射成 saveProgress 参数;口径与旧 App.vue saveReadingAnchor 一致:
 * 锚点可能已滚到下一章,进度记在锚点所在章(chapters[chapterIndex]),
 * 章标题/地址缺失时依次回落当前打开章与进度回调带的章标题。
 * bookId 或章地址缺失返回 null;返回的 anchor 是拷贝,调用方可安全复用。
 */
export function buildSaveProgressParams(args: {
  bookId?: string | null
  chapters: readonly GpuTextChapter[]
  progress: { anchor: ParagraphAnchor; chapterTitle?: string }
  currentChapter?: { title?: string; url?: string } | null
}): { bookId: string; chapterIndex: number; chapterTitle: string; chapterUrl: string; anchor: ParagraphAnchor } | null {
  const { bookId, chapters, progress, currentChapter } = args
  const target = chapters[progress.anchor.chapterIndex]
  const title = target?.title ?? currentChapter?.title ?? progress.chapterTitle ?? ''
  const url = target?.url ?? currentChapter?.url ?? ''
  if (!bookId || !url) return null
  return {
    bookId,
    chapterIndex: progress.anchor.chapterIndex,
    chapterTitle: title,
    chapterUrl: url,
    anchor: { ...progress.anchor },
  }
}

/**
 * 创建章节加载器:注入 RPC 与书/目录/设置 getter,负责
 * getContent → 替换规则(标题/正文分 scope)→ 简繁转换 → 拼音收集合并 → ScrollChapter。
 * dispose() 之后的 loadChapter 一律返回 null,不再发 RPC、不触发回调;
 * 任何 await 之后若已 dispose,同样返回 null 且不触发回调。
 */
export function createGpuTextChapterLoader(options: GpuTextChapterLoaderOptions): GpuTextChapterLoader {
  const { call, getBook, getChapters, getSettings, onPinyinMap } = options
  const pinyinLimit =
    typeof options.pinyinLimit === 'number' && Number.isFinite(options.pinyinLimit) && options.pinyinLimit > 0
      ? Math.floor(options.pinyinLimit)
      : DEFAULT_PINYIN_LIMIT
  let pinyinMap: Record<string, string> = { ...(options.initialPinyinMap ?? {}) }
  let disposed = false

  return {
    async loadChapter(index: number): Promise<ScrollChapter | null> {
      if (disposed) return null
      const book = getBook()
      if (!book?.id || !book.origin) return null
      const chapter = getChapters()[index]
      if (!chapter?.url) return null
      const settings = getSettings()
      let result: unknown
      try {
        result = await call('getContent', {
          sourceUrl: book.origin,
          chapterUrl: chapter.url,
          bookId: book.id,
          chapterIndex: index,
          chapterTitle: chapter.title ?? '',
        })
      } catch {
        return null
      }
      if (disposed) return null
      const payload = result as { kind?: unknown; content?: unknown } | null | undefined
      if (payload?.kind !== undefined && payload.kind !== 'text') return null
      const raw = payload?.content
      if (typeof raw !== 'string') return null
      const title = applyGpuTextReplaceRules(chapter.title ?? '', 'title', settings)
      let text = applyGpuTextReplaceRules(raw, 'content', settings)
      const mode = settings.chineseMode
      if (typeof mode === 'string' && mode !== '' && mode !== 'off') {
        try {
          const converted = await call<{ text?: unknown }>('convertChinese', { text, mode })
          if (disposed) return null
          const convertedText = converted?.text
          if (typeof convertedText === 'string' && convertedText) text = convertedText
        } catch {
          // 简繁转换失败回退替换后的原文,与旧 buildScrollDisplayText 一致。
        }
        if (disposed) return null
      }
      if (settings.showPinyin) {
        // 拼音收集在最终显示正文(简繁转换后)上做,与渲染口径一致。
        const missing = collectPinyinChars(text, pinyinMap, pinyinLimit)
        if (missing.length > 0) {
          try {
            const pinyin = await call<{ entries?: unknown }>('getPinyinMap', { chars: missing })
            if (disposed) return null
            const entries = pinyin?.entries
            if (entries !== null && typeof entries === 'object') {
              for (const [char, value] of Object.entries(entries as Record<string, unknown>)) {
                if (typeof value === 'string' && value) pinyinMap[char] = value
              }
              onPinyinMap?.({ ...pinyinMap })
            }
          } catch {
            // 取不到拼音时正文照常显示,只是不注音;与旧 watcher 一致。
          }
          if (disposed) return null
        }
      }
      return { index, title, text }
    },
    getPinyinMap(): Record<string, string> {
      return { ...pinyinMap }
    },
    dispose(): void {
      disposed = true
    },
  }
}