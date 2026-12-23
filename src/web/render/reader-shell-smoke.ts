// #201a 阅读器壳层验收夹具:静态页 reader-shell-smoke.html 加载本文件,暴露 window.__SHELL__ 测试接口。
// 只承担 DOM/装配:建 host、开 renderer、把 E2E 的章节数据喂给 ReaderShell,并挂不可见语义 DOM 层;
// 所有壳层逻辑都在 ReaderShell 内(本文件不绘制、不排版权限)。

import { createRenderer } from './index'
import type { SharedRenderer } from './index'
import { SemanticDomLayer } from './semantic-dom'
import { ReaderShell } from './reader-shell'
import type { ReaderShellOptions } from './reader-shell'
import type { ParagraphAnchor, ScrollChapter } from '../../core/reader/scroll-session'
import type { ReaderSettings, ReaderSelectionView } from './reader-scene'
import type { ReaderMoreState, ReaderMoreAction } from '../../core/reader/reader-more'
import type {
  ReaderSpeechAudioLike,
  ReaderSpeechBridge,
  ReaderSpeechSynthLike,
  ReaderSpeechUtteranceLike,
  ReaderSpeechVoiceLike,
} from './reader-shell'
import {
  BOOK_OVERRIDE_FIELDS,
  defaultGroupSettings,
  mergeReaderSettings,
  normalizeBookOverrides,
  normalizeReaderSettings,
  normalizeReaderSettingsPatch,
  settingsGroup,
} from '../../core/reader/settings'
import type { SettingsGroupKey } from '../../core/reader/settings'
// #t202e-fix B2:规范化函数透传给 E2E(经 __SHELL__.bookmarksNormalize 断言未知字段不丢)。
import { normalizeBookmarkRecord } from './reader-bookmarks'

export interface ShellOpenOptions {
  order: number[]
  startChapter: number
  chapters: Array<{ index: number; title: string; text: string }>
  bookName: string
  bookPercent?: number
  pointerCoarse?: boolean
  initialChromeVisible?: boolean
  nightActive?: boolean
  moreState?: Partial<ReaderMoreState>
  uiTheme?: 'light' | 'sepia' | 'dark'
  tapZones?: number[]
  settings?: Partial<ReaderSettings>
  /** #204a E2E:初始拼音表(透传 ReaderSceneOptions.pinyinMap;注音表按汉字给读音)。 */
  pinyinMap?: Record<string, string>
  theme?: { paper: [number, number, number, number]; text: [number, number, number, number] }
  anchor?: ParagraphAnchor | null
  maxChapters?: number
  maxChars?: number
  /** E2E 用:loadChapter 对存在章节延迟该毫秒数后返回(默认 0)。 */
  loadDelayMs?: number
  /** E2E 用:#201b1 设置桥(假存储 + scope-change 事件记录)。 */
  settingsBridge?: {
    bookId?: string
    initialScope?: 'global' | 'book'
    /** #201b7 注入面板的假音色列表(音色按钮循环用;缺省 undefined → 壳层回落 [])。 */
    ttsVoices?: Array<{ voiceURI: string; name: string; lang: string }>
  }
  /** #t202d E2E:注入笔记桥(假存储 + nativeHost);不注入时壳层保持旧 2 按钮行为。 */
  notesBridge?: {
    bookId?: string
    chapterUrl?: string
    page?: number
  }
  /** #t202e E2E:注入书签桥(假存储 + 调用记录 + 失败/延迟注入);不注入时壳层保持旧 more 行为。 */
  bookmarksBridge?: {
    bookId?: string
    chapterUrl?: string
    page?: number
  }
  /** #t203a E2E:注入搜索桥(假存储 + 调用记录 + 失败/延迟/分页/响应形态注入);不注入时壳层保持旧 onSearch 行为。 */
  searchBridge?: {
    bookId?: string
  }
  /** #t203c E2E:注入词典桥(假字典存储 + 调用记录 + 失败/延迟/形态注入 + openUrl 记录);不注入时壳层动作条无查词按钮(旧行为)。 */
  dictBridge?: {
    bookId?: string
  }
  /** #t204c1 E2E:注入目录桥(假章节表 + nativeHost);不注入时壳层保持旧 onToc 行为。 */
  tocBridge?: {
    /** 假目录(打开面板时快照);缺省空表(共 0 章/还没有打开章节路径)。 */
    chapters?: Array<{ index: number; title: string; isVolume?: boolean; url?: string }>
  }
  /**
   * #t203d1 E2E:注入朗读桥(假合成器 + 假设置存储 getSettings + 调用记录);
   * 不注入时壳层保持旧无朗读行为(无朗读条/speech-* 语义,more speech 走旧 onMoreAction)。
   * unsupported=true 模拟浏览器不支持朗读:壳层构造期间临时移除全局
   * speechSynthesis/SpeechSynthesisUtterance(构造后立即恢复),控制器解析为不支持。
   * withVoicesChanged=false 时假合成器不带 voiceschanged 监听 API(缺省 true)。
   */
  speechBridge?: {
    bookId?: string
    unsupported?: boolean
    withVoicesChanged?: boolean
  }
}

/** 壳层回调事件日志(供 E2E 断言按钮/条目动作确实转发)。 */
export interface ShellEvent {
  type: 'back' | 'search' | 'toc' | 'settings' | 'fullscreen' | 'night' | 'more-action' | 'tap-action' | 'scope-change'
  action?: ReaderMoreAction
  code?: number
  scope?: 'global' | 'book'
}

const hostNode = document.getElementById('shell-host')
if (!hostNode) throw new Error('reader-shell-smoke: 缺少 #shell-host')
const host: HTMLElement = hostNode

let shell: ReaderShell | null = null
let renderer: SharedRenderer | null = null
let semantic: SemanticDomLayer | null = null
let eventLog: ShellEvent[] = []
// #204a 设置应用日志(独立数组,不写 events()):onSettingsApplied 每次应用追加一条。
const settingsAppliedLog: Array<{ chineseMode: string; showPinyin: boolean; fontSize: number }> = []
let openError: string | null = null

// ---- #201b1 设置假存储:镜像 src/server/service.ts 的设置契约(纯函数 + localStorage 持久化)。----
const FAKE_GLOBAL_KEY = 'mo-e2e-fake-settings-global'
const fakeBookKey = (bookId: string): string => `mo-e2e-fake-settings-book-${bookId}`
let failNextMethod: string | null = null
/** #t201b1-fix: setSettingsDelayNext 注入的「下一次调用延迟」;命中一次即清除。 */
let delayNext: { method: string; ms: number } | null = null

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fakeRead(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function fakeWrite(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 写不进(隐私模式等)静默忽略:E2E 每引擎独立 context,不依赖跨页持久。
  }
}

function fakeSettingsCall(method: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // #t201b1-fix: 延迟注入只作用一次(自动清除);与 setSettingsFailNext 可叠加,
    // 失败优先——延迟结束后仍按 failNextMethod 走 reject。
    let delayMs = 16
    if (delayNext !== null && delayNext.method === method) {
      delayMs += Math.max(0, delayNext.ms)
      delayNext = null
    }
    setTimeout(() => {
      if (failNextMethod === method) {
        failNextMethod = null
        reject(new Error('设置保存失败（E2E 注入）'))
        return
      }
      try {
        resolve(fakeDispatch(method, args))
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }, delayMs)
  })
}

// ---- #t202b 假剪贴板:记录每次 writeText 的文本与成败;注入(失败/延迟)只作用一次,与假存储同款风格。----
/** 一次假剪贴板调用的记录:text 为调用瞬间传入的文本(复制文本取激活瞬间,记录即该瞬间的实参)。 */
export interface FakeClipboardCall {
  text: string
  ok: boolean
}
const clipboardCallLog: FakeClipboardCall[] = []
/** #t202b 注入:下一次剪贴板写入失败一次(命中即清除)。 */
let clipboardFailNext = false
/** #t202b 注入:下一次剪贴板写入延迟 ms 后返回(只作用一次,命中即清除;null 清除注入)。 */
let clipboardDelayNextMs: number | null = null

function fakeClipboardWrite(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const delayMs = clipboardDelayNextMs !== null ? Math.max(0, clipboardDelayNextMs) : 0
    clipboardDelayNextMs = null
    setTimeout(() => {
      if (clipboardFailNext) {
        clipboardFailNext = false
        clipboardCallLog.push({ text, ok: false })
        reject(new Error('剪贴板写入失败（E2E 注入）'))
        return
      }
      clipboardCallLog.push({ text, ok: true })
      resolve()
    }, delayMs)
  })
}

/** #t202b 返回假剪贴板调用记录副本(调用顺序;text 为各次调用瞬间的实参)。 */
function clipboardCalls(): FakeClipboardCall[] {
  return clipboardCallLog.map((c) => ({ ...c }))
}

/** #t202b 注入:下一次剪贴板写入失败一次。 */
function setClipboardFailNext(fail: boolean): void {
  clipboardFailNext = !!fail
}

/** #t202b 注入:下一次剪贴板写入延迟 ms 毫秒后返回;传 null 清除注入。 */
function setClipboardDelayNext(ms: number | null): void {
  clipboardDelayNextMs = ms === null ? null : Number.isFinite(ms) ? Math.max(0, Math.floor(Number(ms))) : 0
}

// ---- #t202d 笔记假存储:镜像 listNotes/saveNote/updateNote 契约(localStorage 持久化 + 调用记录 + 失败/延迟注入)。----
const fakeNotesKey = (bookId: string): string => `mo-e2e-fake-notes-${bookId}`
/** 一次假笔记调用的记录(调用顺序;params 为调用瞬间的实参)。 */
export interface FakeNotesCall {
  method: string
  params: Record<string, unknown>
  ok: boolean
}
const notesCallLog: FakeNotesCall[] = []
/** #t202d 注入:下一次指定笔记方法失败一次(命中即清除)。 */
let notesFailNextMethod: string | null = null
/** #t202d 注入:下一次指定笔记方法延迟 ms 后返回(只作用一次,命中即清除)。 */
let notesDelayNext: { method: string; ms: number } | null = null

function fakeNotesCall<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    // 与假设置存储同款:延迟叠加、失败优先;调用记录成功失败都记。
    let delayMs = 16
    if (notesDelayNext !== null && notesDelayNext.method === method) {
      delayMs += Math.max(0, notesDelayNext.ms)
      notesDelayNext = null
    }
    setTimeout(() => {
      if (notesFailNextMethod === method) {
        notesFailNextMethod = null
        notesCallLog.push({ method, params: { ...params }, ok: false })
        reject(new Error('笔记操作失败（E2E 注入）'))
        return
      }
      try {
        const res = fakeNotesDispatch(method, params)
        notesCallLog.push({ method, params: { ...params }, ok: true })
        resolve(res as T)
      } catch (err) {
        notesCallLog.push({ method, params: { ...params }, ok: false })
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }, delayMs)
  })
}

/** 锚点键(同锚点同 type → 幂等更新):章|段:start-end|ranges 序列。 */
function fakeNotesAnchorKey(anchor: unknown): string {
  if (!anchor || typeof anchor !== 'object') return ''
  const a = anchor as { chapterIndex?: unknown; paragraphIndex?: unknown; start?: unknown; end?: unknown; ranges?: unknown }
  const ranges = Array.isArray(a.ranges) ? a.ranges : []
  const rs = ranges.map((g) => {
    const r = (g ?? {}) as { paragraphIndex?: unknown; start?: unknown; end?: unknown }
    return `${r.paragraphIndex}:${r.start}-${r.end}`
  })
  return `${a.chapterIndex ?? ''}|${a.paragraphIndex ?? ''}:${a.start ?? ''}-${a.end ?? ''}|${rs.join(',')}`
}

/**
 * saveNote 假:按 service 口径规范化(只取 paragraphIndex/start/end、镜像首段),
 * 同锚点同 type 幂等更新(沿用原 id,壳层按 id 去重不重复计数),localStorage 持久化,返回 {note}。
 */
function fakeNotesSaveNote(params: Record<string, unknown>): unknown {
  if (params.type !== 'underline' && params.type !== 'note') throw new Error('saveNote 需要 type')
  const bookId = typeof params.bookId === 'string' && params.bookId.length > 0 ? params.bookId : 'default'
  const src = fakeRead(fakeNotesKey(bookId))
  const list: Array<Record<string, unknown>> = Array.isArray(src) ? (src as Array<Record<string, unknown>>) : []
  const rawAnchor = (params.anchor ?? null) as Record<string, unknown> | null
  const rawRanges = rawAnchor && Array.isArray(rawAnchor.ranges) ? (rawAnchor.ranges as Array<Record<string, unknown>>) : []
  // ranges 规范化:只留 paragraphIndex/start/end(丢弃 chapterIndex 等多余字段),无效区间丢弃。
  const ranges = rawRanges
    .map((g) => ({ paragraphIndex: g.paragraphIndex, start: g.start, end: g.end }))
    .filter(
      (g) =>
        Number.isInteger(g.paragraphIndex) &&
        (g.paragraphIndex as number) >= 0 &&
        Number.isFinite(g.start) &&
        Number.isFinite(g.end) &&
        (g.end as number) > (g.start as number),
    )
  const anchor = rawAnchor
    ? {
        chapterIndex: rawAnchor.chapterIndex,
        paragraphIndex: rawAnchor.paragraphIndex,
        start: rawAnchor.start,
        end: rawAnchor.end,
        ranges,
      }
    : null
  const record: Record<string, unknown> = {
    type: params.type,
    chapterIndex: params.chapterIndex,
    chapterTitle: typeof params.chapterTitle === 'string' ? params.chapterTitle : '',
    chapterUrl: typeof params.chapterUrl === 'string' ? params.chapterUrl : '',
    page: typeof params.page === 'number' ? params.page : 0,
    quote: typeof params.quote === 'string' ? params.quote : '',
    content: typeof params.content === 'string' ? params.content : '',
    anchor,
  }
  const key = fakeNotesAnchorKey(anchor)
  const idx = key === '' ? -1 : list.findIndex((r) => r.type === record.type && fakeNotesAnchorKey(r.anchor) === key)
  if (idx >= 0) {
    record.id = list[idx].id // 幂等更新:沿用原 id。
    list[idx] = record
  } else {
    record.id = `note-fake-${list.length + 1}`
    list.push(record)
  }
  fakeWrite(fakeNotesKey(bookId), list)
  return { note: record }
}

/**
 * #t202f deleteNote 假:按 id 删除(参数不带 bookId → 扫描全部笔记假存储键)。
 * 服务契约(卡 A.9):{deleted:number} —— 删到返回 1,未找到返回 0(幂等,均 resolve)。
 */
function fakeNotesDelete(params: Record<string, unknown>): unknown {
  const id = typeof params.id === 'string' ? params.id : ''
  const explicitBookId = typeof params.bookId === 'string' && params.bookId.length > 0 ? params.bookId : null
  const keys: string[] = []
  if (explicitBookId !== null) keys.push(fakeNotesKey(explicitBookId))
  else {
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i)
        if (k !== null && k.startsWith('mo-e2e-fake-notes-')) keys.push(k)
      }
    } catch {
      // 隐私模式等读不到存储:按未找到处理(幂等)。
    }
  }
  for (const key of keys) {
    const src = fakeRead(key)
    if (!Array.isArray(src)) continue
    const list = src as Array<Record<string, unknown>>
    const next = list.filter((r) => r.id !== id)
    if (next.length !== list.length) {
      fakeWrite(key, next)
      return { deleted: 1 }
    }
  }
  return { deleted: 0 }
}

/**
 * #t202g updateNote 假:按 id 只改 content(参数不带 bookId → 扫描全部笔记假存储键)。
 * 服务契约(src/server/service.ts updateNote):未找到 reject('笔记不存在');
 * 找到返回 {note}(原记录全字段保留 + content + updatedAt ISO)。
 * #t202g-fix C1:params.content 非 string 时沿用原 existing.content(String(existing.content ?? '')),
 * 与 service 同口径(旧假写 '' 属契约偏差,已修;其余字段与 updatedAt 保留、id 不存在仍 reject 不变)。
 */
function fakeNotesUpdate(params: Record<string, unknown>): unknown {
  const id = typeof params.id === 'string' ? params.id : ''
  const keys: string[] = []
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i)
      if (k !== null && k.startsWith('mo-e2e-fake-notes-')) keys.push(k)
    }
  } catch {
    // 隐私模式等读不到存储:按未找到处理(与 reject 同口径)。
  }
  for (const key of keys) {
    const src = fakeRead(key)
    if (!Array.isArray(src)) continue
    const list = src as Array<Record<string, unknown>>
    const idx = list.findIndex((r) => r.id === id)
    if (idx >= 0) {
      const existing = list[idx] as Record<string, unknown>
      // #t202g-fix C1:与 service 一致——content 非 string 时沿用原 existing.content。
      const content = typeof params.content === 'string' ? params.content : String(existing.content ?? '')
      const updated: Record<string, unknown> = {
        ...existing,
        content,
        updatedAt: new Date().toISOString(),
      }
      list[idx] = updated
      fakeWrite(key, list)
      return { note: updated }
    }
  }
  throw new Error('笔记不存在')
}

function fakeNotesDispatch(method: string, params: Record<string, unknown>): unknown {
  if (method === 'listNotes') {
    const bookId = typeof params.bookId === 'string' && params.bookId.length > 0 ? params.bookId : 'default'
    const src = fakeRead(fakeNotesKey(bookId))
    return { notes: Array.isArray(src) ? src : [] }
  }
  if (method === 'saveNote') return fakeNotesSaveNote(params)
  if (method === 'updateNote') return fakeNotesUpdate(params)
  if (method === 'deleteNote') return fakeNotesDelete(params)
  throw new Error(`未知笔记方法: ${method}`)
}

/** #t202d 返回笔记调用记录副本(调用顺序;params 为各次调用瞬间的实参)。 */
function notesCalls(): FakeNotesCall[] {
  return notesCallLog.map((c) => ({ ...c }))
}

/** #t202d 注入:让下一次指定笔记方法失败一次(传 null 清除)。 */
function setNotesFailNext(method: string | null): void {
  notesFailNextMethod = method
}

/** #t202d 注入:让下一次指定笔记方法延迟 ms 返回(只一次;传 null 清除)。 */
function setNotesDelayNext(method: string | null, ms: number): void {
  notesDelayNext = method === null ? null : { method, ms: Number.isFinite(ms) ? Number(ms) : 0 }
}

/** #t202d 测试缝:读笔记假存储(验 localStorage 持久化)。 */
function notesStore(bookId: string): unknown {
  return fakeRead(fakeNotesKey(bookId))
}

// ---- #t202e 书签假存储:镜像 listBookmarks/saveBookmark/deleteBookmark 契约(localStorage 持久化 + 调用记录 + 失败/延迟注入)。----
const fakeBookmarksKey = (bookId: string): string => `mo-e2e-fake-bookmarks-${bookId}`
/** 一次假书签调用的记录(调用顺序;params 为调用瞬间的实参)。 */
export interface FakeBookmarksCall {
  method: string
  params: Record<string, unknown>
  ok: boolean
}
const bookmarksCallLog: FakeBookmarksCall[] = []
/** #t202e 注入:让下一次指定书签方法失败一次(命中即清除)。 */
let bookmarksFailNextMethod: string | null = null
/** #t202e 注入:让下一次指定书签方法延迟 ms 后返回(只作用一次,命中即清除)。 */
let bookmarksDelayNext: { method: string; ms: number } | null = null

function fakeBookmarksCall<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    // 与假笔记存储同款:延迟叠加、失败优先;调用记录成功失败都记。
    let delayMs = 16
    if (bookmarksDelayNext !== null && bookmarksDelayNext.method === method) {
      delayMs += Math.max(0, bookmarksDelayNext.ms)
      bookmarksDelayNext = null
    }
    setTimeout(() => {
      if (bookmarksFailNextMethod === method) {
        bookmarksFailNextMethod = null
        bookmarksCallLog.push({ method, params: { ...params }, ok: false })
        reject(new Error('书签操作失败（E2E 注入）'))
        return
      }
      try {
        const res = fakeBookmarksDispatch(method, params)
        bookmarksCallLog.push({ method, params: { ...params }, ok: true })
        resolve(res as T)
      } catch (err) {
        bookmarksCallLog.push({ method, params: { ...params }, ok: false })
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }, delayMs)
  })
}

/** 书签幂等键(同锚点/同页同 type → 幂等更新沿用原 id):锚点键 章|段:偏移|type,无锚 页|type。 */
function fakeBookmarksIdKey(rec: Record<string, unknown>): string {
  const a = (rec.anchor ?? null) as Record<string, unknown> | null
  const type = typeof rec.type === 'string' && rec.type.length > 0 ? rec.type : 'bookmark'
  if (a && Number.isInteger(a.paragraphIndex)) {
    return `anchor|${a.chapterIndex ?? 0}|${a.paragraphIndex}:${a.charOffset ?? 0}|${type}`
  }
  return `page|${Number.isFinite(rec.page) ? rec.page : 0}|${type}`
}

/**
 * saveBookmark 假:按幂等键 upsert(同锚点沿用原 id),localStorage 持久化,返回 {bookmark}。
 * 字段按 service 契约:id/chapterIndex/chapterTitle/chapterUrl/page/type/anchor/createdAt。
 */
function fakeBookmarksSave(params: Record<string, unknown>): unknown {
  const bookId = typeof params.bookId === 'string' && params.bookId.length > 0 ? params.bookId : 'default'
  const src = fakeRead(fakeBookmarksKey(bookId))
  const list: Array<Record<string, unknown>> = Array.isArray(src) ? (src as Array<Record<string, unknown>>) : []
  const rawAnchor = (params.anchor ?? null) as Record<string, unknown> | null
  const anchor =
    rawAnchor && Number.isInteger(rawAnchor.paragraphIndex)
      ? {
          chapterIndex: Number.isInteger(rawAnchor.chapterIndex) ? rawAnchor.chapterIndex : 0,
          paragraphIndex: rawAnchor.paragraphIndex,
          charOffset: Number.isFinite(rawAnchor.charOffset) ? rawAnchor.charOffset : 0,
        }
      : null
  const record: Record<string, unknown> = {
    chapterIndex: Number.isInteger(params.chapterIndex) ? params.chapterIndex : 0,
    chapterTitle: typeof params.chapterTitle === 'string' ? params.chapterTitle : '',
    chapterUrl: typeof params.chapterUrl === 'string' ? params.chapterUrl : '',
    page: Number.isFinite(params.page) ? params.page : 0,
    type: typeof params.type === 'string' && params.type.length > 0 ? params.type : 'bookmark',
    anchor,
    createdAt: new Date().toISOString(),
  }
  const key = fakeBookmarksIdKey({ ...params, anchor })
  const idx = list.findIndex((r) => fakeBookmarksIdKey(r) === key)
  if (idx >= 0) {
    record.id = list[idx].id // 幂等更新:沿用原 id。
    list[idx] = record
  } else {
    record.id = `bm-fake-${bookId}-${list.length + 1}`
    list.push(record)
  }
  fakeWrite(fakeBookmarksKey(bookId), list)
  return { bookmark: record }
}

/**
 * deleteBookmark 假:按 id 删除(参数不带 bookId → 扫描全部书签假存储键)。
 * 返回 {deleted:true};未找到也返回 {deleted:true}(幂等删除,与常见 service 口径一致)。
 */
function fakeBookmarksDelete(params: Record<string, unknown>): unknown {
  const id = typeof params.id === 'string' ? params.id : ''
  const explicitBookId = typeof params.bookId === 'string' && params.bookId.length > 0 ? params.bookId : null
  const keys: string[] = []
  if (explicitBookId !== null) keys.push(fakeBookmarksKey(explicitBookId))
  else {
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i)
        if (k !== null && k.startsWith('mo-e2e-fake-bookmarks-')) keys.push(k)
      }
    } catch {
      // 隐私模式等读不到存储:按未找到处理(幂等)。
    }
  }
  for (const key of keys) {
    const src = fakeRead(key)
    if (!Array.isArray(src)) continue
    const list = src as Array<Record<string, unknown>>
    const next = list.filter((r) => r.id !== id)
    if (next.length !== list.length) {
      fakeWrite(key, next)
      return { deleted: true }
    }
  }
  return { deleted: true }
}

function fakeBookmarksDispatch(method: string, params: Record<string, unknown>): unknown {
  if (method === 'listBookmarks') {
    const bookId = typeof params.bookId === 'string' && params.bookId.length > 0 ? params.bookId : 'default'
    const src = fakeRead(fakeBookmarksKey(bookId))
    return { bookmarks: Array.isArray(src) ? src : [] }
  }
  if (method === 'saveBookmark') return fakeBookmarksSave(params)
  if (method === 'deleteBookmark') return fakeBookmarksDelete(params)
  throw new Error(`未知书签方法: ${method}`)
}

/** #t202e 返回书签调用记录副本(调用顺序;params 为各次调用瞬间的实参)。 */
function bookmarksCalls(): FakeBookmarksCall[] {
  return bookmarksCallLog.map((c) => ({ ...c }))
}

/** #t202e 注入:让下一次指定书签方法失败一次(传 null 清除)。 */
function setBookmarksFailNext(method: string | null): void {
  bookmarksFailNextMethod = method
}

/** #t202e 注入:让下一次指定书签方法延迟 ms 返回(只一次;传 null 清除)。 */
function setBookmarksDelayNext(method: string | null, ms: number): void {
  bookmarksDelayNext = method === null ? null : { method, ms: Number.isFinite(ms) ? Number(ms) : 0 }
}

/** #t202e 测试缝:读书签假存储(验 localStorage 持久化)。 */
function bookmarksStore(bookId: string): unknown {
  return fakeRead(fakeBookmarksKey(bookId))
}

/** #t202e 测试缝:预置书签假存储(E2E 摆 10+ 条用);缺 id 自动补,bm-seed-N。 */
function seedBookmarks(bookId: string, records: Array<Record<string, unknown>>): void {
  const list = records.map((r, i) => ({
    id: typeof r.id === 'string' && r.id.length > 0 ? r.id : `bm-seed-${i + 1}`,
    chapterIndex: Number.isFinite(r.chapterIndex) ? r.chapterIndex : 0,
    chapterTitle: typeof r.chapterTitle === 'string' ? r.chapterTitle : '',
    chapterUrl: typeof r.chapterUrl === 'string' ? r.chapterUrl : '',
    page: Number.isFinite(r.page) ? r.page : 0,
    type: typeof r.type === 'string' && r.type.length > 0 ? r.type : 'bookmark',
    anchor: r.anchor ?? null,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
  }))
  fakeWrite(fakeBookmarksKey(bookId), list)
}

/** #t202f 测试缝:预置笔记假存储(E2E 摆记录用);id 非字符串时自动补,note-seed-N;
 *  #t202g:空字符串 id 原样保留(「无 id 行」测试缝——面板对这类行不得出编辑按钮);anchor 透传(含 ranges)。 */
function seedNotes(bookId: string, records: Array<Record<string, unknown>>): void {
  const list = records.map((r, i) => ({
    id: typeof r.id === 'string' ? r.id : `note-seed-${i + 1}`,
    type: typeof r.type === 'string' && r.type.length > 0 ? r.type : 'underline',
    chapterIndex: Number.isFinite(r.chapterIndex) ? r.chapterIndex : 0,
    chapterTitle: typeof r.chapterTitle === 'string' ? r.chapterTitle : '',
    chapterUrl: typeof r.chapterUrl === 'string' ? r.chapterUrl : '',
    page: Number.isFinite(r.page) ? r.page : 0,
    quote: typeof r.quote === 'string' ? r.quote : '',
    content: typeof r.content === 'string' ? r.content : '',
    anchor: r.anchor ?? null,
  }))
  fakeWrite(fakeNotesKey(bookId), list)
}

/** #t202d 测试缝:给壳层注入假选区视图(跨章选区禁用验证;传 null 恢复真实选区)。 */
function setTestSelection(sv: ReaderSelectionView | null): void {
  shell?.setTestSelection(sv)
}

// ---- #t203a 搜索假存储:镜像 src/server/service.ts 的 searchInBook 契约(章表切片分页)。----
// 存储形态:模块级内存 store(搜索无需跨页持久;每个 E2E 用例 seedSearch 预置,clearSearch 收尾)。
// 调用记录 searchCallLog:按调用顺序记每次 searchInBook 的实参(bookId/key/fromIndex/maxChapters),成功失败都记。
/** 一章假数据:hits 为该章命中段(空数组=该章无命中;count 为各命中 count 之和,0 不进 results);fail=搜索该章时失败。 */
export interface FakeSearchChapter {
  index: number
  title: string
  hits?: Array<{ count: number; snippet: string; pageHint?: number }>
  fail?: boolean
}
/** 搜索假存储:bookId 定书,chapters 为全书章表(searchInBook 按 fromIndex/maxChapters 切片)。 */
export interface FakeSearchStore {
  bookId: string
  chapters: FakeSearchChapter[]
}
/** 一次假搜索调用的记录(params 为调用瞬间的实参原样;壳层固定传 bookId/key/fromIndex/maxChapters)。 */
export interface FakeSearchCall {
  method: string
  params: Record<string, unknown>
  ok: boolean
}
const searchCallLog: FakeSearchCall[] = []
let searchStoreData: FakeSearchStore | null = null
/** #t203a 注入:下一次 searchInBook 延迟 ms(基础 16ms 之上叠加;只作用一次,命中即清除)。 */
let searchDelayNextMs: number | null = null
/** #t203a 注入:下一次 searchInBook 失败一次(reject;只作用一次,命中即清除)。 */
let searchFailNext = false
/** #t203a 注入:分页大小覆盖;null=按请求 maxChapters(真实契约),number=强制切片宽(分页测试用)。 */
let searchPageSize: number | null = null
/** #t203a 注入:响应形态;normal=按契约分页,empty=空结果+done,errors-only=切片内章节全进 errors,
 *  malformed=非对象响应(壳层应提示「响应格式异常」),bad-fields=对象但字段全非法(壳层应安全缺省)。粘滞至改变。 */
let searchResponseMode: 'normal' | 'empty' | 'errors-only' | 'malformed' | 'bad-fields' = 'normal'
/** #t203b 注入:一次 loadChapter 对存在章节延迟毫秒数(跳转竞态测试用一次性缝;null = 无延迟)。 */
let chapterLoadDelayNextMs: number | null = null

/**
 * searchInBook 假:参数校验与 service 同口径(bookId/key 必填,fromIndex 缺省 0,maxChapters 1..200 缺省 200),
 * 按 fromIndex/maxChapters 切章表,返回 {results,nextIndex,done,errors};无命中章不进 results,失败章进 errors。
 */
function fakeSearchSearchInBook(params: Record<string, unknown>): unknown {
  const bookId = typeof params.bookId === 'string' ? params.bookId : ''
  const key = typeof params.key === 'string' ? params.key : ''
  if (!bookId) throw new Error('缺少 bookId')
  if (!key) throw new Error('缺少 key')
  const rawFrom = params.fromIndex
  const fromIndex = typeof rawFrom === 'number' && Number.isFinite(rawFrom) ? Math.max(0, Math.trunc(rawFrom)) : 0
  const rawMax = params.maxChapters
  const maxChapters = typeof rawMax === 'number' && Number.isFinite(rawMax) ? Math.min(200, Math.max(1, Math.trunc(rawMax))) : 200
  const store = searchStoreData
  if (store === null || store.bookId !== bookId) throw new Error(`书籍不存在: ${bookId}`)
  const chapters = store.chapters
  const size = searchPageSize === null ? maxChapters : Math.min(maxChapters, Math.max(1, searchPageSize))
  const slice = chapters.slice(fromIndex, fromIndex + size)
  // 形态注入在切片之后、命中统计之前:malformed/bad-fields 不依赖章内容。
  if (searchResponseMode === 'malformed') return 'not-an-object'
  if (searchResponseMode === 'bad-fields') {
    return { results: [null, 'x', 42, { chapterTitle: 5 }], errors: 'nope', nextIndex: -3, done: 'yes' }
  }
  const results: Array<Record<string, unknown>> = []
  const errors: Array<Record<string, unknown>> = []
  for (const ch of slice) {
    if (searchResponseMode === 'empty') continue // empty 形态:纯空结果(无 results、无 errors);done/nextIndex 仍由章表切片决定。
    if (searchResponseMode === 'errors-only' || ch.fail === true) {
      errors.push({ chapterIndex: ch.index, chapterTitle: ch.title, message: '章节内容加载失败(E2E 注入)' })
      continue
    }
    const hits = Array.isArray(ch.hits) ? ch.hits : []
    const count = hits.reduce((s, h) => s + (Number.isFinite(h.count) ? h.count : 0), 0)
    if (count > 0) {
      const first = hits[0]
      const rec: Record<string, unknown> = {
        chapterIndex: ch.index,
        chapterTitle: ch.title,
        count,
        snippet: first && typeof first.snippet === 'string' ? first.snippet : '',
      }
      if (first && Number.isFinite(first.pageHint)) rec.pageHint = first.pageHint
      results.push(rec)
    }
  }
  const nextIndex = Math.min(chapters.length, fromIndex + slice.length)
  return { results, nextIndex, done: nextIndex >= chapters.length, errors }
}

function fakeSearchDispatch(method: string, params: Record<string, unknown>): unknown {
  if (method === 'searchInBook') return fakeSearchSearchInBook(params)
  throw new Error(`未知搜索方法: ${method}`)
}

function fakeSearchCall<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    // 与假书签/笔记存储同款:延迟叠加、失败优先;调用记录成功失败都记。
    let delayMs = 16
    if (searchDelayNextMs !== null) {
      delayMs += Math.max(0, searchDelayNextMs)
      searchDelayNextMs = null
    }
    setTimeout(() => {
      if (searchFailNext) {
        searchFailNext = false
        searchCallLog.push({ method, params: { ...params }, ok: false })
        reject(new Error('搜索服务暂不可用(E2E 注入)'))
        return
      }
      try {
        const res = fakeSearchDispatch(method, params)
        searchCallLog.push({ method, params: { ...params }, ok: true })
        resolve(res as T)
      } catch (err) {
        searchCallLog.push({ method, params: { ...params }, ok: false })
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }, delayMs)
  })
}

/** #t203a 返回搜索调用记录副本(调用顺序;params 为各次调用瞬间的实参)。 */
function searchCalls(): FakeSearchCall[] {
  return searchCallLog.map((c) => ({ ...c, params: { ...c.params } }))
}

/** #t203a 测试缝:预置搜索假存储(E2E 摆章表/命中/失败章用);字段非法时安全缺省。 */
function seedSearch(store: FakeSearchStore): void {
  searchStoreData = {
    bookId: typeof store.bookId === 'string' ? store.bookId : '',
    chapters: (Array.isArray(store.chapters) ? store.chapters : []).map((ch) => ({
      index: Number.isFinite(ch.index) ? ch.index : 0,
      title: typeof ch.title === 'string' ? ch.title : '',
      hits: (Array.isArray(ch.hits) ? ch.hits : []).map((h) => ({
        count: Number.isFinite(h.count) ? h.count : 0,
        snippet: typeof h.snippet === 'string' ? h.snippet : '',
        ...(Number.isFinite(h.pageHint) ? { pageHint: h.pageHint } : {}),
      })),
      fail: ch.fail === true,
    })),
  }
}

/** #t203a 测试缝:让下一次 searchInBook 延迟 ms(只一次;传 null 清除)。 */
function setSearchDelayNext(ms: number | null): void {
  searchDelayNextMs = ms === null ? null : Number.isFinite(ms) ? Number(ms) : 0
}

/** #t203a 测试缝:让下一次 searchInBook 失败一次(传 false 清除)。 */
function setSearchFailNext(fail: boolean): void {
  searchFailNext = fail === true
}

/** #t203a 测试缝:覆盖分页大小(传 null 回到按请求 maxChapters;分页测试用小页)。 */
function setSearchPageSize(n: number | null): void {
  searchPageSize = n === null ? null : Number.isFinite(n) ? Math.max(1, Math.trunc(n)) : null
}

/** #t203a 测试缝:注入响应形态(normal/empty/errors-only/malformed/bad-fields;粘滞至改变)。 */
function setSearchResponseMode(mode: 'normal' | 'empty' | 'errors-only' | 'malformed' | 'bad-fields'): void {
  searchResponseMode = mode
}

/** #t203b 测试缝:让下一次 loadChapter(存在章)延迟 ms(只一次;传 null 清除;跳转竞态测试用)。 */
function setChapterLoadDelayNext(ms: number | null): void {
  chapterLoadDelayNextMs = ms === null ? null : Number.isFinite(ms) ? Math.max(0, Number(ms)) : 0
}

/** #t203a 测试缝:清空搜索假存储、调用记录与全部注入(用例收尾用,避免污染后续用例)。 */
function clearSearch(): void {
  searchStoreData = null
  searchCallLog.length = 0
  searchDelayNextMs = null
  searchFailNext = false
  searchPageSize = null
  searchResponseMode = 'normal'
  chapterLoadDelayNextMs = null
}

// ---- #t203c 词典假存储:镜像 listDictRules/lookupDict 契约(规则表 + 按规则查询)。----
// 存储形态:模块级内存 store(词典无需跨页持久;每个 E2E 用例独立 page,天然隔离;clearDict 收尾)。
// 调用记录 dictCallLog:按调用顺序记每次 listDictRules/lookupDict 的实参,成功失败都记。
/** 一条假字典规则(id/name 必填;enabled 缺省视为启用,与 core enabledDictRules 同口径)。 */
export interface FakeDictRule {
  id: string
  name: string
  enabled?: boolean
}
/** 一次假词典调用的记录(params 为调用瞬间的实参原样;壳层固定传 listDictRules({}) / lookupDict({ruleId,key}))。 */
export interface FakeDictCall {
  method: string
  params: Record<string, unknown>
  ok: boolean
}
/** #t203c 默认规则表:dict-a 汉语字典(启用)/dict-b 古汉语(启用)/dict-off 停用字典(停用,查询不应触达)。 */
const DICT_DEFAULT_RULES: FakeDictRule[] = [
  { id: 'dict-a', name: '汉语字典', enabled: true },
  { id: 'dict-b', name: '古汉语', enabled: true },
  { id: 'dict-off', name: '停用字典', enabled: false },
]
const dictCallLog: FakeDictCall[] = []
/** 规则表:null = 用 DICT_DEFAULT_RULES;setDictRules 覆盖(空数组=无规则;全停用=空态)。 */
let dictRulesData: FakeDictRule[] | null = null
/** #t203c 注入:下一次 listDictRules 失败一次(reject;只作用一次,命中即清除)。 */
let dictRulesFailNext = false
/** #t203c 注入:lookupDict 延迟 ms(基础 16ms 之上叠加;只作用一次,命中即清除;竞态测试用)。 */
let dictLookupDelayMs: number | null = null
/** #t203c 注入:指定 ruleId 的 lookupDict 失败(reject;单本失败隔离测试用);null = 不注入失败。 */
let dictLookupFailRules: string[] | null = null
/** #t203c 注入:lookupDict 释义行数(>0 时生成多行长文,滚动裁剪测试用);只作用一次,命中后归 0。 */
let dictLookupLongLines = 0
/** #t203c 注入:指定 ruleId 的 lookupDict 返回空释义(text:'');null = 不注入。 */
let dictLookupNoTextRules: string[] | null = null
/** #t203c 注入:指定 ruleId 的 lookupDict 不返回原页 url;null = 不注入。 */
let dictLookupNoUrlRules: string[] | null = null
/** #t203c openUrl 桥记录:E2E 点「打开原页」后壳层转给 bridge.openUrl 的 url 列表。 */
const dictOpenUrlLog: string[] = []

function fakeDictRules(): FakeDictRule[] {
  return dictRulesData === null ? DICT_DEFAULT_RULES.map((r) => ({ ...r })) : dictRulesData.map((r) => ({ ...r }))
}

/**
 * listDictRules/lookupDict 假:参数校验与契约同口径(ruleId/key 必填),
 * listDictRules 返回 {rules:[...]}(含停用规则,过滤是壳层职责);
 * lookupDict 按规则表取名,返回 {name,text,url}(单本失败经 dictLookupFailRules 注入 reject)。
 */
function fakeDictDispatch(method: string, params: Record<string, unknown>): unknown {
  if (method === 'listDictRules') return { rules: fakeDictRules() }
  if (method === 'lookupDict') {
    const ruleId = typeof params.ruleId === 'string' ? params.ruleId : ''
    const key = typeof params.key === 'string' ? params.key : ''
    if (!ruleId) throw new Error('缺少 ruleId')
    if (!key) throw new Error('缺少 key')
    if (dictLookupFailRules !== null && dictLookupFailRules.includes(ruleId)) {
      throw new Error(`字典「${ruleId}」查询失败(E2E 注入)`)
    }
    const rule = fakeDictRules().find((r) => r.id === ruleId)
    const name = rule?.name ?? ruleId
    const noText = dictLookupNoTextRules !== null && dictLookupNoTextRules.includes(ruleId)
    if (noText) {
      dictLookupNoTextRules = dictLookupNoTextRules!.filter((id) => id !== ruleId)
      const rec: Record<string, unknown> = { name, text: '' }
      if (!(dictLookupNoUrlRules !== null && dictLookupNoUrlRules.includes(ruleId))) {
        rec.url = `https://dict.example.com/${ruleId}/${encodeURIComponent(key)}`
      }
      return rec
    }
    const text =
      dictLookupLongLines > 0
        ? `【${name}】${key}:\n` +
          Array.from({ length: dictLookupLongLines }, (_, i) => `第${i + 1}行:${key}的释义内容示例,用于滚动裁剪验证。`).join('\n')
        : `【${name}】${key}:释义正文示例。`
    dictLookupLongLines = 0
    const rec: Record<string, unknown> = { name, text }
    if (!(dictLookupNoUrlRules !== null && dictLookupNoUrlRules.includes(ruleId))) {
      rec.url = `https://dict.example.com/${ruleId}/${encodeURIComponent(key)}`
    }
    return rec
  }
  throw new Error(`未知词典方法: ${method}`)
}

function fakeDictCall<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    // 与假搜索存储同款:延迟叠加、失败优先;调用记录成功失败都记。
    let delayMs = 16
    if (method === 'lookupDict' && dictLookupDelayMs !== null) {
      delayMs += Math.max(0, dictLookupDelayMs)
      dictLookupDelayMs = null
    }
    setTimeout(() => {
      if (method === 'listDictRules' && dictRulesFailNext) {
        dictRulesFailNext = false
        dictCallLog.push({ method, params: { ...params }, ok: false })
        reject(new Error('字典服务暂不可用(E2E 注入)'))
        return
      }
      try {
        const res = fakeDictDispatch(method, params)
        dictCallLog.push({ method, params: { ...params }, ok: true })
        resolve(res as T)
      } catch (err) {
        dictCallLog.push({ method, params: { ...params }, ok: false })
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    }, delayMs)
  })
}

/** #t203c 返回词典调用记录副本(调用顺序;params 为各次调用瞬间的实参)。 */
function dictCalls(): FakeDictCall[] {
  return dictCallLog.map((c) => ({ ...c, params: { ...c.params } }))
}

/** #t203c 返回 openUrl 桥记录副本(「打开原页」点击转给 bridge.openUrl 的 url 顺序)。 */
function openUrlCalls(): string[] {
  return dictOpenUrlLog.slice()
}

/** #t203c 测试缝:覆盖规则表(传 null 回到默认三规则;数组逐项规范化,非法项安全缺省)。 */
function setDictRules(rules: Array<Record<string, unknown>> | null): void {
  if (rules === null) {
    dictRulesData = null
    return
  }
  dictRulesData = (Array.isArray(rules) ? rules : []).map((r) => ({
    id: typeof r.id === 'string' ? r.id : '',
    name: typeof r.name === 'string' ? r.name : '',
    ...(typeof r.enabled === 'boolean' ? { enabled: r.enabled } : {}),
  }))
}

/** #t203c 测试缝:让下一次 listDictRules 失败一次(传 false 清除)。 */
function setDictRulesFailNext(fail: boolean): void {
  dictRulesFailNext = fail === true
}

/** #t203c 测试缝:让下一次 lookupDict 延迟 ms(只一次;传 null 清除;竞态测试用)。 */
function setDictLookupDelay(ms: number | null): void {
  dictLookupDelayMs = ms === null ? null : Number.isFinite(ms) ? Math.max(0, Number(ms)) : 0
}

/** #t203c 测试缝:指定 ruleId 的 lookupDict 失败(单本失败隔离;传 null 清除全部注入)。 */
function setDictLookupFailRules(ruleIds: string[] | null): void {
  dictLookupFailRules = ruleIds === null ? null : (Array.isArray(ruleIds) ? ruleIds : []).filter((id) => typeof id === 'string')
}

/** #t203c 测试缝:下一次 lookupDict 生成长释义(行数;滚动裁剪测试用;命中后归 0)。 */
function setDictLookupLongText(lines: number): void {
  dictLookupLongLines = Number.isFinite(lines) ? Math.max(0, Math.trunc(lines)) : 0
}

/** #t203c 测试缝:指定 ruleId 的 lookupDict 返回空释义(复制按钮禁用;命中后该项移除)。 */
function setDictLookupNoTextRules(ruleIds: string[] | null): void {
  dictLookupNoTextRules = ruleIds === null ? null : (Array.isArray(ruleIds) ? ruleIds : []).filter((id) => typeof id === 'string')
}

/** #t203c 测试缝:指定 ruleId 的 lookupDict 不返回原页 url(打开按钮禁用;粘滞至改变)。 */
function setDictLookupNoUrlRules(ruleIds: string[] | null): void {
  dictLookupNoUrlRules = ruleIds === null ? null : (Array.isArray(ruleIds) ? ruleIds : []).filter((id) => typeof id === 'string')
}

/** #t203c 测试缝:清空词典假存储、调用记录、openUrl 记录与全部注入(用例收尾用)。 */
function clearDict(): void {
  dictRulesData = null
  dictCallLog.length = 0
  dictOpenUrlLog.length = 0
  dictRulesFailNext = false
  dictLookupDelayMs = null
  dictLookupFailRules = null
  dictLookupLongLines = 0
  dictLookupNoTextRules = null
  dictLookupNoUrlRules = null
}

/** #t202d 测试缝:场景当前可见区的批注矩形(underline/note 分类 + 几何)。 */
function annotationRects(): unknown {
  return shell ? shell.reader.annotationRects() : []
}

/** #t203b 测试缝:搜索命中矩形视口视图(与绘制同源;无高亮/未就绪 = [])。 */
function searchHighlightRects(): unknown {
  return shell ? shell.reader.searchHighlightRects() : []
}

/** #t203d1 朗读高亮矩形(与绘制/命中同源的视口坐标;无高亮 = 空数组)。 */
function speechHighlightRects(): unknown {
  return shell ? shell.reader.speechHighlightRects() : []
}

/** #t202b 返回段落内某 offset 处字符中心的视口坐标矩形(未排版/不在视口返回 null);供 E2E 真实拖选。 */
function readerSelectionPoint(point: { chapterIndex: number; paragraphIndex: number; offset: number }): { x: number; y: number; w: number; h: number } | null {
  if (!shell) return null
  const rect = shell.reader.selectionPoint(point)
  return rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null
}

// ---- #201b3a 自定义字体假 API(镜像 src/server/service.ts 的 listFonts/getFont/deleteFont 契约)----
/** 模块级字体列表:删除从中移除;每个 E2E 用例独立 page(goto 重载文档),天然隔离。 */
let fakeFonts: Array<{ id: string; name: string; fileName: string; size: number }> = [
  { id: 'font-e2e', name: 'E2E 自定义字体', fileName: 'DejaVuSans.ttf', size: 757000 },
]
/** font-data 缓存:首次 getFont 拉 /host/font-data.json(真 DejaVuSans.ttf base64;缺失时 null)。 */
let fakeFontDataPromise: Promise<{ dataBase64?: string } | null> | null = null

function fakeFontData(): Promise<{ dataBase64?: string } | null> {
  if (fakeFontDataPromise === null) {
    fakeFontDataPromise = fetch('/host/font-data.json')
      .then((r) => (r.ok ? (r.json() as Promise<{ dataBase64?: string }>) : null))
      .catch(() => null)
  }
  return fakeFontDataPromise
}

// ---- #201b3b 上传字体假 API(镜像 src/server/service.ts uploadFont/getFont/deleteFont 契约)----
/** 上传字体数据:id → dataBase64(getFont 对上传字体返回真实保存的 base64;删除时清理)。 */
const fakeUploadedFontData = new Map<string, string>()

/** #201b3b 按内容生成确定性 id(FNV-1a over dataBase64):同一文件重复上传得同一 id(去重)。 */
function fakeFontIdFromContent(dataBase64: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < dataBase64.length; i++) {
    h ^= dataBase64.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `font-upload-${(h >>> 0).toString(16)}`
}

/** 异步分发:getFont 需 fetch,返回 Promise 由 fakeSettingsCall 的 resolve() 采纳;
 *  同步抛错也经 Promise 采纳转为 reject,失败注入(failNextMethod)语义不变。 */
async function fakeDispatch(method: string, args: Record<string, unknown>): Promise<unknown> {
  const bookId = typeof args.bookId === 'string' && args.bookId.length > 0 ? args.bookId : null
  if (method === 'getSettings') {
    const global = normalizeReaderSettings(fakeRead(FAKE_GLOBAL_KEY))
    if (bookId === null) return { settings: global }
    const overrides = normalizeBookOverrides(fakeRead(fakeBookKey(bookId)))
    return {
      settings: mergeReaderSettings(global, overrides),
      bookOverridden: Object.keys(overrides).length > 0,
      bookOverrides: overrides,
    }
  }
  if (method === 'saveSettings') {
    if (!isPlain(args.settings)) throw new Error('saveSettings 需要 settings')
    const normalized = normalizeReaderSettingsPatch(args.settings)
    const global = normalizeReaderSettings(fakeRead(FAKE_GLOBAL_KEY))
    if (bookId === null) {
      const next = normalizeReaderSettings({ ...global, ...normalized })
      fakeWrite(FAKE_GLOBAL_KEY, next)
      return { settings: next }
    }
    const overrides = normalizeBookOverrides(fakeRead(fakeBookKey(bookId)))
    for (const field of BOOK_OVERRIDE_FIELDS) {
      if (field in normalized) (overrides as Record<string, unknown>)[field] = (normalized as Record<string, unknown>)[field]
    }
    if (Object.keys(overrides).length === 0) {
      return { settings: mergeReaderSettings(global, overrides), bookOverridden: false, bookOverrides: {} }
    }
    fakeWrite(fakeBookKey(bookId), overrides)
    return { settings: mergeReaderSettings(global, overrides), bookOverridden: true, bookOverrides: overrides }
  }
  if (method === 'resetBookSettings') {
    if (bookId === null) throw new Error('resetBookSettings 需要 bookId')
    try {
      window.localStorage.removeItem(fakeBookKey(bookId))
    } catch {
      // 忽略
    }
    return { settings: normalizeReaderSettings(fakeRead(FAKE_GLOBAL_KEY)), bookOverridden: false, bookOverrides: {} }
  }
  if (method === 'resetSettingsGroup') {
    const group = typeof args.group === 'string' ? args.group : ''
    const groupDef = settingsGroup(group as SettingsGroupKey)
    if (!groupDef) throw new Error(`未知设置分组: ${group}`)
    const global = normalizeReaderSettings(fakeRead(FAKE_GLOBAL_KEY))
    // #t201b1-fix: 对齐 src/server/service.ts resetSettingsGroup 的真实契约——
    // 无 bookId:把全局该 group 恢复默认并写回;
    // 带 bookId:只从本书覆盖里删该 group 字段,全局层完全不变,
    // 返回 merge(全局, 剩余本书覆盖)。旧实现误把全局也重置,属假存储偏差。
    if (bookId === null) {
      const next = normalizeReaderSettings({ ...global, ...defaultGroupSettings(group as SettingsGroupKey) })
      fakeWrite(FAKE_GLOBAL_KEY, next)
      return { settings: next }
    }
    const overrides = normalizeBookOverrides(fakeRead(fakeBookKey(bookId)))
    for (const field of groupDef.fields) delete (overrides as Record<string, unknown>)[field]
    if (Object.keys(overrides).length === 0) {
      try {
        window.localStorage.removeItem(fakeBookKey(bookId))
      } catch {
        // 忽略
      }
      return { settings: mergeReaderSettings(global, overrides), bookOverridden: false, bookOverrides: overrides }
    }
    fakeWrite(fakeBookKey(bookId), overrides)
    return {
      settings: mergeReaderSettings(global, overrides),
      bookOverridden: true,
      bookOverrides: overrides,
    }
  }
  // #201b3b uploadFont:校验 fileName/dataBase64 非空、解码字节 ≤20MB;按内容生成确定性 id,
  // 同内容重复上传 created:false(列表不重复);新内容 created:true 入列表并存真实 base64。
  if (method === 'uploadFont') {
    const fileName = typeof args.fileName === 'string' ? args.fileName : ''
    const dataBase64 = typeof args.dataBase64 === 'string' ? args.dataBase64 : ''
    if (!fileName) throw new Error('uploadFont 需要 fileName')
    if (!dataBase64) throw new Error('uploadFont 需要 dataBase64')
    let byteLength = 0
    try {
      byteLength = atob(dataBase64).length
    } catch {
      throw new Error('uploadFont dataBase64 不是合法 base64')
    }
    if (byteLength > 20 * 1024 * 1024) throw new Error('字体文件不能超过 20MB')
    if (byteLength === 0) throw new Error('字体文件为空')
    const id = fakeFontIdFromContent(dataBase64)
    const existing = fakeFonts.find((f) => f.id === id)
    const name = fileName.replace(/\.[^.]+$/, '') || fileName
    fakeUploadedFontData.set(id, dataBase64)
    if (existing) return { font: { ...existing }, created: false }
    const font = { id, name, fileName, size: byteLength }
    fakeFonts = [...fakeFonts, font]
    return { font: { ...font }, created: true }
  }
  // #201b3a listFonts:模块级列表(删除从中移除);至少含 font-e2e 一条。
  if (method === 'listFonts') {
    return { fonts: fakeFonts.map((f) => ({ ...f })) }
  }
  // #201b3a getFont:/host/font-data.json 取真 TTF base64(缺失/为空时抛错);返回 font/mime/dataBase64。
  // #201b3b 上传过的字体直接返回保存的真实 base64(不依赖 host 字体文件)。
  if (method === 'getFont') {
    const id = typeof args.id === 'string' ? args.id : ''
    const entry = fakeFonts.find((f) => f.id === id)
    if (!entry) throw new Error(`字体不存在: ${id}`)
    const uploaded = fakeUploadedFontData.get(id)
    if (uploaded !== undefined) return { font: { ...entry }, mime: 'font/ttf', dataBase64: uploaded }
    const data = await fakeFontData()
    const dataBase64 = data && typeof data.dataBase64 === 'string' ? data.dataBase64 : ''
    if (dataBase64 === '') throw new Error('E2E 环境缺少字体文件(/host/font-data.json)')
    return { font: { ...entry }, mime: 'font/ttf', dataBase64 }
  }
  // #201b3a deleteFont:从列表移除并返回 deleted;#201b3b 同时清理上传字体数据。
  if (method === 'deleteFont') {
    const id = typeof args.id === 'string' ? args.id : ''
    fakeFonts = fakeFonts.filter((f) => f.id !== id)
    fakeUploadedFontData.delete(id)
    return { deleted: true }
  }
  throw new Error(`未知设置方法: ${method}`)
}

// ---- #t203d1 假语音合成:记录 speak/cancel、手动触发 utterance 回调、设置 voices/触发 voiceschanged。----

/** 一次假 speak() 记录(控制器最终设在 utterance 上的 text/rate/lang/voiceURI)。 */
export interface FakeSpeechSpeakCall {
  text: string
  rate: number
  lang: string
  voiceURI: string | null
}

const speechFake = {
  voices: [] as ReaderSpeechVoiceLike[],
  speakCalls: [] as FakeSpeechSpeakCall[],
  cancelCount: 0,
  /** 最近一次创建的 utterance(控制器与假合成器共用同一对象;用例手动触发其回调模拟引擎事件)。 */
  current: null as ReaderSpeechUtteranceLike | null,
  /** voiceschanged 监听器(控制器构造时注册/销毁时移除)。 */
  listeners: [] as Array<() => void>,
  /** 桥 call 调用记录(方法 + 参数)。 */
  callLog: [] as Array<{ method: string; params: Record<string, unknown> }>,
}

function speechCreateUtterance(text: string): ReaderSpeechUtteranceLike {
  const u: ReaderSpeechUtteranceLike = {
    text,
    lang: '',
    rate: 1,
    voice: null,
    onstart: null,
    onboundary: null,
    onend: null,
    onerror: null,
  }
  speechFake.current = u
  return u
}

function speechFakeSynth(withVoicesChanged: boolean): ReaderSpeechSynthLike {
  const synth: ReaderSpeechSynthLike = {
    getVoices: () => speechFake.voices.map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang })),
    speak: (u) => {
      speechFake.speakCalls.push({
        text: u.text,
        rate: u.rate,
        lang: u.lang,
        voiceURI: u.voice ? u.voice.voiceURI : null,
      })
      speechFake.current = u
    },
    cancel: () => {
      speechFake.cancelCount++
    },
  }
  if (withVoicesChanged) {
    synth.addEventListener = (type, listener) => {
      if (type === 'voiceschanged') speechFake.listeners.push(listener)
    }
    synth.removeEventListener = (type, listener) => {
      const i = speechFake.listeners.indexOf(listener)
      if (i >= 0) speechFake.listeners.splice(i, 1)
    }
  }
  return synth
}

/** #t203d1 假朗读记录副本(speak 调用/取消次数/桥 call 调用)。 */
function speechCalls(): {
  speakCalls: FakeSpeechSpeakCall[]
  cancelCount: number
  callLog: Array<{ method: string; params: Record<string, unknown> }>
} {
  return {
    speakCalls: speechFake.speakCalls.map((c) => ({ ...c })),
    cancelCount: speechFake.cancelCount,
    callLog: speechFake.callLog.map((c) => ({ method: c.method, params: { ...c.params } })),
  }
}

/** #t203d1 设置音色列表并触发全部 voiceschanged 监听(模拟音色异步加载完成)。 */
function speechSetVoices(voices: Array<{ voiceURI: string; name: string; lang: string }>): void {
  speechFake.voices = voices.map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang }))
  for (const l of [...speechFake.listeners]) l()
}

/** #t203d1 只触发 voiceschanged(音色不变;断言监听路径用)。 */
function speechFireVoicesChanged(): void {
  for (const l of [...speechFake.listeners]) l()
}

/** #t203d1 手动触发当前(最近)utterance 的回调;无 utterance 返回 false。 */
function speechTrigger(kind: 'start' | 'boundary' | 'end' | 'error', arg?: number | string): boolean {
  const u = speechFake.current
  if (!u) return false
  if (kind === 'start') u.onstart?.()
  else if (kind === 'boundary') u.onboundary?.({ charIndex: typeof arg === 'number' && Number.isFinite(arg) ? arg : 0 })
  else if (kind === 'end') u.onend?.()
  else if (kind === 'error') u.onerror?.({ error: typeof arg === 'string' ? arg : '' })
  return true
}

/** #t203d1 清假朗读记录(音色列表保留,用例自管)。 */
function speechClear(): void {
  speechFake.speakCalls.length = 0
  speechFake.cancelCount = 0
  speechFake.current = null
  speechFake.callLog.length = 0
  // #t203d2a:HTTP 注入与假音频记录同清。
  speechHttpClear()
}

// ---------- #t203d2a HTTP 朗读测试缝(ttsSynthesize 注入 + 假音频对象) ----------

const speechHttp = {
  /** 一次性:下次 ttsSynthesize 拒绝。 */
  failNext: false,
  failNextMsg: null as string | null,
  /** 一次性:下次 ttsSynthesize 延迟 ms 毫秒返回(<=0 = 清除)。 */
  delayNextMs: null as number | null,
  /** 一次性:下次 ttsSynthesize 直接返回 result(null = 清除)。 */
  resultNext: false,
  resultNextValue: null as unknown,
  /** 假音频记录(srcs = 每次赋值追加,含清理时的空串)。 */
  audioSrcs: [] as string[],
  audioSrcValue: '',
  audioPlayCount: 0,
  audioPauseCount: 0,
  audioLoadCount: 0,
  /** 最近一次假音频对象(speechAudioTrigger 触发其当前回调)。 */
  audioCurrent: null as ReaderSpeechAudioLike | null,
  /** 一次性:下次 play() 以指定 name 拒绝。 */
  audioFailNextPlay: null as string | null,
}

/** #t203d2a 清 HTTP 注入与音频记录(speechClear/open 共用)。 */
function speechHttpClear(): void {
  speechHttp.failNext = false
  speechHttp.failNextMsg = null
  speechHttp.delayNextMs = null
  speechHttp.resultNext = false
  speechHttp.resultNextValue = null
  speechHttp.audioSrcs.length = 0
  speechHttp.audioSrcValue = ''
  speechHttp.audioPlayCount = 0
  speechHttp.audioPauseCount = 0
  speechHttp.audioLoadCount = 0
  speechHttp.audioCurrent = null
  speechHttp.audioFailNextPlay = null
}

/** #t203d2a 假音频对象:记录 src 赋值/播放/暂停/load 计数;回调由控制器每次播放前重挂、取消时清 null。 */
function speechCreateAudio(): ReaderSpeechAudioLike {
  const audio: ReaderSpeechAudioLike = {
    src: '',
    onended: null,
    onerror: null,
    play(): Promise<void> {
      speechHttp.audioPlayCount++
      if (speechHttp.audioFailNextPlay !== null) {
        const name = speechHttp.audioFailNextPlay
        speechHttp.audioFailNextPlay = null
        return Promise.reject(Object.assign(new Error(name), { name }))
      }
      return Promise.resolve()
    },
    pause(): void {
      speechHttp.audioPauseCount++
    },
    load(): void {
      speechHttp.audioLoadCount++
    },
  }
  Object.defineProperty(audio, 'src', {
    get: () => speechHttp.audioSrcValue,
    set: (v: string) => {
      speechHttp.audioSrcValue = String(v ?? '')
      speechHttp.audioSrcs.push(speechHttp.audioSrcValue)
    },
    configurable: true,
  })
  speechHttp.audioCurrent = audio
  return audio
}

/** #t203d2a 默认 ttsSynthesize 结果:当前规则 responseType==='json' → URL 结果;否则 → base64 音频结果(卡片 §6.1)。 */
function speechDefaultHttpResult(ruleId: unknown): unknown {
  try {
    const stored = fakeRead(FAKE_GLOBAL_KEY)
    const rules = isPlain(stored) && Array.isArray(stored.ttsHttpRules) ? stored.ttsHttpRules : []
    const rule = rules.find((r) => isPlain(r) && r.id === ruleId)
    if (rule && isPlain(rule) && rule.responseType === 'json') {
      return { kind: 'url', url: 'https://example.test/tts/sample.mp3' }
    }
  } catch {
    /* 容错:落默认音频结果 */
  }
  return { kind: 'audio', mime: 'audio/mpeg', base64: 'dGVzdA==' }
}

/** #t203d2a 桥 call 'ttsSynthesize':一次性失败/延迟/结果注入 + 默认成功;参数已由桥记入 callLog。 */
function speechHttpSynthesize(params: Record<string, unknown> | undefined): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const armed = speechHttp.delayNextMs
    const delayMs = armed !== null && armed > 0 ? armed : 0
    if (armed !== null) speechHttp.delayNextMs = null
    setTimeout(() => {
      if (speechHttp.failNext) {
        const msg = speechHttp.failNextMsg
        speechHttp.failNext = false
        speechHttp.failNextMsg = null
        reject(new Error(msg || 'HTTP 朗读失败'))
        return
      }
      if (speechHttp.resultNext) {
        const value = speechHttp.resultNextValue
        speechHttp.resultNext = false
        speechHttp.resultNextValue = null
        resolve(value)
        return
      }
      resolve(speechDefaultHttpResult(params ? params.ruleId : undefined))
    }, delayMs)
  })
}

/** #t203d2a 一次性:下次 ttsSynthesize 以 message 拒绝(缺省/空 = 'HTTP 朗读失败')。 */
function speechHttpFailNext(message?: string | null): void {
  speechHttp.failNext = true
  speechHttp.failNextMsg = message || null
}

/** #t203d2a 一次性:下次 ttsSynthesize 延迟 ms 毫秒返回(<=0 = 清除注入)。 */
function speechHttpDelayNext(ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) {
    speechHttp.delayNextMs = null
    return
  }
  speechHttp.delayNextMs = ms
}

/** #t203d2a 一次性:下次 ttsSynthesize 直接返回 result(null = 清除注入)。 */
function speechHttpResultNext(result: unknown): void {
  if (result === null || result === undefined) {
    speechHttp.resultNext = false
    speechHttp.resultNextValue = null
    return
  }
  speechHttp.resultNext = true
  speechHttp.resultNextValue = result
}

/** #t203d2a 已记录 ttsSynthesize 参数副本数组(ruleId/text/rate;与 callLog 同序)。 */
function speechHttpCalls(): Array<{ ruleId: unknown; text: unknown; rate: unknown }> {
  return speechFake.callLog
    .filter((e) => e.method === 'ttsSynthesize')
    .map((e) => ({ ruleId: e.params.ruleId, text: e.params.text, rate: e.params.rate }))
}

/** #t203d2a 假音频记录副本。 */
function speechAudioCalls(): { srcs: string[]; playCount: number; pauseCount: number; loadCount: number } {
  return {
    srcs: [...speechHttp.audioSrcs],
    playCount: speechHttp.audioPlayCount,
    pauseCount: speechHttp.audioPauseCount,
    loadCount: speechHttp.audioLoadCount,
  }
}

/** #t203d2a 手动触发当前假音频的 ended/error 回调;无音频或回调未挂(已被控制器清除)返回 false。 */
function speechAudioTrigger(kind: 'ended' | 'error'): boolean {
  const audio = speechHttp.audioCurrent
  if (!audio) return false
  const cb = kind === 'ended' ? audio.onended : audio.onerror
  if (typeof cb !== 'function') return false
  cb()
  return true
}

/** #t203d2a 一次性:下次 audio.play() 以指定 name 拒绝(缺省 'NotAllowedError')。 */
function speechAudioFailNextPlay(name?: string): void {
  speechHttp.audioFailNextPlay = name || 'NotAllowedError'
}

/** #t203d1 自动滚动测试缝:启停场景自动滚动(组 g 'tts' 暂停原因断言用;不改旧 fake 行为)。 */
function autoScrollSeam(action: 'start' | 'stop', seconds?: number): void {
  if (!shell) return
  if (action === 'start') shell.reader.startAutoScroll(seconds ?? 60)
  else shell.reader.stopAutoScroll()
}

/** #t203d1 向假设置存储(全局 scope)种子 tts 字段(与现有值合并;normalize 补默认)。 */
function seedSpeechSettings(patch: {
  ttsEngine?: string
  ttsVoice?: string
  ttsRate?: number
  /** #t203d2a:HTTP 规则 id('' = 无)与规则列表(原样对象,写入假设置存储)。 */
  ttsHttpRuleId?: string
  ttsHttpRules?: unknown[]
  /** #t203d2b:跨章连续朗读开关(true/false;缺省不写,normalize 补默认 true)。 */
  ttsContinuous?: boolean
}): void {
  const cur = fakeRead(FAKE_GLOBAL_KEY)
  const base = isPlain(cur) ? cur : {}
  fakeWrite(FAKE_GLOBAL_KEY, { ...base, ...patch })
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

async function open(options: ShellOpenOptions): Promise<void> {
  // 重开前先彻底销毁旧实例(画布、纹理缓存、场景、语义层),保证宿主内永远只有一张画布。
  // #t203d1 先卸载旧壳层(朗读控制器/自动滚动/语义注册/场景,含代际++作废在飞桥回调);
  // 否则旧实例监听(如 voiceschanged)随重开累积,旧 shell 回调触碰已销毁 renderer。
  if (shell) {
    shell.unmount()
  }
  if (semantic) {
    semantic.destroy()
    semantic = null
  }
  if (renderer) {
    renderer.destroy()
    renderer = null
  }
  shell = null
  host.innerHTML = ''
  eventLog = []
  openError = null
  // #204a 设置应用日志随 open 重置(同页重复 open 也各自独立)。
  settingsAppliedLog.length = 0
  // #t202b 假剪贴板记录与注入随 open 重置(同页重复 open 也各自独立)。
  clipboardCallLog.length = 0
  clipboardFailNext = false
  clipboardDelayNextMs = null
  // #t202d 笔记调用记录随 open 重置;假存储本体在 localStorage,reload/重开仍读得回。
  // #t202f 失败/延迟注入不在 open 重置(同 #t202e 书签):构造期首次 listNotes 就要吃到
  // open 前注入的失败/延迟(初始加载错误态断言用),由用例自行 setNotesFailNext(null)/
  // setNotesDelayNext(null, 0) 收尾。
  notesCallLog.length = 0
  // #t202e 书签调用记录随 open 重置;假存储本体在 localStorage,reload/重开仍读得回。
  // 失败/延迟注入不在 open 重置:构造期首次 listBookmarks 就要吃到 open 前注入的延迟/失败
  // (加载态/错误态断言用),由用例自行 setBookmarksFailNext(null)/setBookmarksDelayNext(null) 收尾。
  bookmarksCallLog.length = 0
  // #t203a 搜索调用记录随 open 重置;失败/延迟/分页/形态注入同样不在 open 重置(搜索 RPC 只在
  // 用户点搜索/继续时发生,不在构造期),由用例自行 clearSearch() 收尾。
  searchCallLog.length = 0
  // #t203c 词典调用/openUrl 记录随 open 重置;规则/失败/延迟/形态注入不在 open 重置
  // (词典 RPC 只在用户点查词/查询时发生,不在构造期),由用例自行 clearDict() 收尾。
  dictCallLog.length = 0
  dictOpenUrlLog.length = 0
  // #t203d1 假朗读记录随 open 重置;音色列表跨 open 保留(用例自管),
  // voiceschanged 监听器随旧壳层 unmount(控制器 destroy)自动移除。
  speechFake.speakCalls.length = 0
  speechFake.cancelCount = 0
  speechFake.current = null
  speechFake.callLog.length = 0
  // #t203d2a HTTP 注入与假音频记录随 open 重置(与朗读记录同口径)。
  speechHttpClear()

  const chapterMap = new Map<number, ScrollChapter>(options.chapters.map((c) => [c.index, c]))
  const loadDelayMs = Number.isFinite(options.loadDelayMs) ? (options.loadDelayMs as number) : 0
  const shellOptions: ReaderShellOptions = {
    order: options.order,
    startChapter: options.startChapter,
    initialChapter: chapterMap.get(options.startChapter) ?? null,
    loadChapter: async (index: number) => {
      const ch = chapterMap.get(index) ?? null
      if (ch && loadDelayMs > 0) await new Promise((r) => setTimeout(r, loadDelayMs))
      // #t203b 测试缝:一次性延迟(存在章;跳转竞态测试:在飞 openChapter 期间做关闭/新搜索)。
      if (ch && chapterLoadDelayNextMs !== null) {
        const d = chapterLoadDelayNextMs
        chapterLoadDelayNextMs = null
        if (d > 0) await new Promise((r) => setTimeout(r, d))
      }
      return ch
    },
    maxChapters: options.maxChapters,
    maxChars: options.maxChars,
    anchor: options.anchor ?? null,
    settings: options.settings,
    // #204a 初始拼音表透传(注音开关关闭时不影响布局)。
    pinyinMap: options.pinyinMap,
    theme: options.theme,
    tapZones: options.tapZones,
    bookName: options.bookName,
    bookPercent: options.bookPercent,
    pointerCoarse: options.pointerCoarse,
    initialChromeVisible: options.initialChromeVisible,
    nightActive: options.nightActive,
    moreState: options.moreState,
    uiTheme: options.uiTheme,
    // #t202b 剪贴板注入点:不注入真实 navigator.clipboard,复制只落假记录。
    clipboard: fakeClipboardWrite,
    // 回调全部进事件日志;动作码 0 由 ReaderShell 吞掉,不会出现在这里。
    onBack: () => eventLog.push({ type: 'back' }),
    onSearch: () => eventLog.push({ type: 'search' }),
    onToc: () => eventLog.push({ type: 'toc' }),
    onOpenSettings: () => eventLog.push({ type: 'settings' }),
    onFullscreen: () => eventLog.push({ type: 'fullscreen' }),
    onNightToggle: () => eventLog.push({ type: 'night' }),
    onMoreAction: (action) => eventLog.push({ type: 'more-action', action }),
    onTapAction: (code) => eventLog.push({ type: 'tap-action', code }),
    // #204a 设置应用回调:记入独立日志数组(不进 events(),旧事件断言零影响)。
    onSettingsApplied: (settings) => {
      settingsAppliedLog.push({
        chineseMode: settings.chineseMode,
        showPinyin: settings.showPinyin,
        fontSize: settings.fontSize,
      })
    },
  }
  // #t202d 笔记桥注入点(与设置桥同宿主 nativeHost)。
  if (options.notesBridge) {
    shellOptions.notesBridge = {
      call: fakeNotesCall,
      nativeHost: host,
      bookId: options.notesBridge.bookId ?? 'e2e-book',
      chapterUrl: options.notesBridge.chapterUrl,
      page: options.notesBridge.page,
    }
  }
  // #t202e 书签桥注入点(假存储 + 调用记录;默认不注入,旧用例行为不变)。
  if (options.bookmarksBridge) {
    shellOptions.bookmarksBridge = {
      call: fakeBookmarksCall,
      bookId: options.bookmarksBridge.bookId ?? 'e2e-book',
      chapterUrl: options.bookmarksBridge.chapterUrl,
      page: options.bookmarksBridge.page,
    }
  }
  // #t203a 搜索桥注入点(假存储 + 调用记录 + nativeHost;默认不注入,旧用例保持旧 onSearch 行为)。
  if (options.searchBridge) {
    shellOptions.searchBridge = {
      call: fakeSearchCall,
      nativeHost: host,
      bookId: options.searchBridge.bookId ?? 'e2e-book',
    }
  }
  // #t203c 词典桥注入点(假字典存储 + 调用记录 + openUrl 记录 + nativeHost;默认不注入,旧用例动作条无查词按钮)。
  if (options.dictBridge) {
    shellOptions.dictBridge = {
      call: fakeDictCall,
      nativeHost: host,
      openUrl: (url: string) => {
        dictOpenUrlLog.push(url)
      },
    }
  }
  // #t204c1 目录桥注入点(假章节表 + nativeHost;默认不注入,旧用例保持旧 onToc 行为)。
  if (options.tocBridge) {
    const tocSeed = options.tocBridge.chapters ?? []
    shellOptions.tocBridge = {
      chapters: () =>
        tocSeed.map((c) => ({
          index: c.index,
          title: c.title,
          isVolume: c.isVolume === true,
          url: typeof c.url === 'string' ? c.url : undefined,
        })),
      nativeHost: host,
    }
  }
  // #t203d1 朗读桥注入点(假合成器 + 假设置存储;默认不注入,旧用例保持旧无朗读行为)。
  if (options.speechBridge) {
    const sb = options.speechBridge
    const unsupported = sb.unsupported === true
    const bridge: ReaderSpeechBridge = {
      call: <T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> => {
        const p = params ?? {}
        speechFake.callLog.push({ method, params: { ...p } })
        if (method === 'getSettings') return fakeSettingsCall('getSettings', p) as Promise<T>
        // #t203d2a HTTP 合成注入点(一次性失败/延迟/结果 + 默认成功;参数已记 callLog)。
        if (method === 'ttsSynthesize') return speechHttpSynthesize(p) as Promise<T>
        return Promise.reject(new Error(`未知朗读方法: ${method}`))
      },
      bookId: sb.bookId ?? 'e2e-book',
      // unsupported:不给 synth/utterance 工厂(全局在构造期被临时移除)→ 控制器解析为不支持。
      synth: unsupported ? null : speechFakeSynth(sb.withVoicesChanged !== false),
      createUtterance: unsupported ? undefined : speechCreateUtterance,
      // #t203d2a 假音频对象 unsupported 时也提供(HTTP 播放不依赖系统合成)。
      createAudio: speechCreateAudio,
    }
    shellOptions.speechBridge = bridge
  }
  if (options.settingsBridge) {
    shellOptions.settingsBridge = {
      call: fakeSettingsCall,
      // #t201b9 原生输入叠层宿主:#shell-host(position:relative 1280×800),替换区「查找内容/替换为」真实输入框叠加其上。
      nativeHost: host,
      bookId: options.settingsBridge.bookId,
      initialScope: options.settingsBridge.initialScope,
      onScopeChange: (scope) => eventLog.push({ type: 'scope-change', scope }),
      // #201b7 假音色列表透传给面板(ReaderShell 再经 deps.getTtsVoices 供给面板)。
      ttsVoices: options.settingsBridge.ttsVoices,
    }
  }
  // #t203d1 unsupported 模拟:壳层构造(控制器解析全局 synth/utterance)期间临时移除全局,构造后立即恢复。
  // window.speechSynthesis / SpeechSynthesisUtterance 是 getter-only 访问器(严格模式直接赋值抛 TypeError),
  // 必须用 defineProperty 覆盖为 own data 属性遮蔽;恢复时按原 descriptor 还原,原为原型链属性则删除 own 覆盖。
  const wLoose = window as unknown as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown }
  const savedSynthDesc = Object.getOwnPropertyDescriptor(window, 'speechSynthesis')
  const savedUtterDesc = Object.getOwnPropertyDescriptor(window, 'SpeechSynthesisUtterance')
  if (options.speechBridge?.unsupported === true) {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true, writable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: undefined, configurable: true, writable: true })
  }
  shell = new ReaderShell(shellOptions)
  if (options.speechBridge?.unsupported === true) {
    if (savedSynthDesc) Object.defineProperty(window, 'speechSynthesis', savedSynthDesc)
    else delete wLoose.speechSynthesis
    if (savedUtterDesc) Object.defineProperty(window, 'SpeechSynthesisUtterance', savedUtterDesc)
    else delete wLoose.SpeechSynthesisUtterance
  }

  let firstFrameResolve: () => void = () => {}
  const firstFrame = new Promise<void>((resolve) => {
    firstFrameResolve = resolve
  })
  renderer = createRenderer({
    clearColor: [15, 18, 23, 255],
    preserveDrawingBuffer: true,
    onFirstFrame: () => firstFrameResolve(),
  })
  renderer.setScene(shell)
  renderer.mount(host)
  // 语义 DOM 层:有 WebGL2 时随画布存在;错误页路径无 canvas,层照常可用(canvas 为 null)。
  semantic = new SemanticDomLayer(shell.registry, { container: host, canvasLabel: '阅读器壳层' })
  await Promise.race([
    firstFrame,
    new Promise((_, reject) => setTimeout(() => reject(new Error('首帧超时')), 15000)),
  ])
  await nextFrame()
  await nextFrame()
  await shell.flush()
}

function state(): Record<string, unknown> {
  const rs = renderer ? renderer.state() : null
  const base: Record<string, unknown> = {
    webgl2: rs?.webgl2 ?? false,
    status: rs?.status ?? 'idle',
    hostWidth: host.clientWidth,
    hostHeight: host.clientHeight,
  }
  if (!shell) return { ...base, reader: null }
  return { ...base, ...shell.statePublic() }
}

/** 语义 DOM 层快照(与 controls-smoke 同口径)。 */
function semanticDom(): unknown {
  const cont = document.getElementById('mo-semantic-dom')
  const canvas = document.querySelector('canvas')
  const readNodes = (): unknown[] => {
    if (!cont) return []
    return [...cont.querySelectorAll('[data-semantic-id]')].map((el) => {
      const e = el as HTMLElement
      const px = (v: string): number | null => (v === '' ? null : Number.parseFloat(v))
      return {
        id: e.id,
        role: e.getAttribute('role'),
        name: e.getAttribute('aria-label'),
        disabled: e.getAttribute('aria-disabled'),
        selected: e.getAttribute('aria-selected'),
        expanded: e.getAttribute('aria-expanded'),
        checked: e.getAttribute('aria-checked'),
        busy: e.getAttribute('aria-busy'),
        invalid: e.getAttribute('aria-invalid'),
        modal: e.getAttribute('aria-modal'),
        focused: e.getAttribute('data-focused'),
        left: px(e.style.left),
        top: px(e.style.top),
        width: px(e.style.width),
        height: px(e.style.height),
      }
    })
  }
  return {
    active: !!semantic,
    container: cont
      ? {
          opacity: getComputedStyle(cont).opacity,
          pointerEvents: getComputedStyle(cont).pointerEvents,
          display: getComputedStyle(cont).display,
          visibility: getComputedStyle(cont).visibility,
          ariaHidden: cont.getAttribute('aria-hidden'),
          nodeCount: cont.querySelectorAll('[data-semantic-id]').length,
          nodes: readNodes(),
        }
      : null,
    canvas: canvas
      ? {
          role: canvas.getAttribute('role'),
          activedescendant: canvas.getAttribute('aria-activedescendant'),
        }
      : null,
  }
}

function events(): ShellEvent[] {
  return [...eventLog]
}

/** 改 host 尺寸并等渲染器把画布 backing 跟上新 css 尺寸(ResizeObserver 生效)。 */
async function setHostSize(width: number, height: number): Promise<void> {
  host.style.width = `${width}px`
  host.style.height = `${height}px`
  const t0 = performance.now()
  while (performance.now() - t0 < 3000) {
    await nextFrame()
    const rs = renderer ? renderer.state() : null
    if (rs && rs.webgl2 && Math.abs(rs.dpr * width - rs.canvasWidth) < 2) break
  }
  await nextFrame()
  await nextFrame()
}

function setPointerCoarse(coarse: boolean): void {
  shell?.setPointerCoarse(coarse)
}

function setBookInfo(info: { name?: string; percent?: number }): void {
  shell?.setBookInfo(info)
}

function setMoreState(partial: Partial<ReaderMoreState>): void {
  shell?.setMoreState(partial)
}

function setNightActive(active: boolean): void {
  shell?.setNightActive(active)
}

/**
 * #t203b 最小缝:直接改场景排版设置(字号/行距等),走场景既有保锚重排路径
 * (setSettings:存锚点几何 → relayoutAll → restoreAfterRelayout),E2E 重排用例
 * 不需要展开设置面板 UI。仅透传,不新增状态。
 */
function setReaderSettings(partial: Partial<ReaderSettings>): void {
  shell?.reader.setSettings(partial)
}

/**
 * #t203b 最小缝:主题切换(paper/text RGBA 0..255),走场景既有 setReaderTheme 保锚重排
 * +字形图集重建路径(E2E 重排类别「主题」用;与设置面板主题应用同源)。仅透传。
 */
function setReaderTheme(paper: number[], text: number[]): void {
  const rgba = (c: number[]): [number, number, number, number] => [c[0], c[1], c[2], c[3] ?? 255]
  shell?.reader.setReaderTheme({ paper: rgba(paper), text: rgba(text) })
}

/**
 * #t203b 最小缝:手动切章(与目录/点按切章同一场景入口 openChapter;切到其他章时
 * 场景清空搜索高亮)。返回场景 openChapter 的落地结果。仅透传。
 */
function openChapter(index: number): Promise<boolean> {
  return shell ? shell.reader.openChapter(index) : Promise.resolve(false)
}

/**
 * #t203b 最小缝:bars 模式壳层(顶/底 48px 横条)显隐透传。E2E 像素采样用:
 * 搜索跳转经顶栏 search 入口打开面板时 chrome 处于可见态,顶条(paper2 不透明)
 * 盖住视口顶部命中高亮;采样前隐藏 chrome 以隔离高亮像素(隐藏不改布局,rects 不变)。
 * 仅透传 setChromeVisible(rail 模式恒显,置了无效——与产品语义一致)。
 */
function setChromeVisible(visible: boolean): void {
  shell?.setChromeVisible(visible)
}

function setUiTheme(theme: 'light' | 'sepia' | 'dark'): void {
  shell?.setUiTheme(theme)
}

/** E2E 注入:让下一次指定设置方法失败一次(验保存失败/重试)。 */
function setSettingsFailNext(method: string | null): void {
  failNextMethod = method
}

/** #t201b1-fix: E2E 注入:让下一次指定设置方法延迟 ms 返回(只一次,自动清除;传 null 清除)。
 *  用于 saving 竞态验证:延迟在飞期间切作用域,断言旧保存不污染新作用域状态。 */
function setSettingsDelayNext(method: string | null, ms: number): void {
  delayNext = method === null ? null : { method, ms: Number.isFinite(ms) ? Number(ms) : 0 }
}

async function flush(): Promise<void> {
  await shell?.flush()
}

function openMore(): void {
  shell?.openMore()
}

function closeMore(): void {
  shell?.closeMore()
}

function destroy(): void {
  // #t203d1 收尾先卸载壳层(停朗读→对 speechSynthesis 发 cancel;自动滚动;语义注册),再销毁画布。
  if (shell) {
    shell.unmount()
  }
  if (semantic) {
    semantic.destroy()
    semantic = null
  }
  if (renderer) {
    renderer.destroy()
    renderer = null
  }
  shell = null
  host.innerHTML = ''
  eventLog = []
  // #204a-fix(N1):设置应用日志随 destroy 清空(同 open 的重置口径),避免跨 open 残留。
  settingsAppliedLog.length = 0
}

const api = {
  get openError() {
    return openError
  },
  open,
  state,
  semanticDom,
  events,
  setHostSize,
  setPointerCoarse,
  setBookInfo,
  setMoreState,
  setNightActive,
  setReaderSettings,
  setReaderTheme,
  openChapter,
  setChromeVisible,
  setUiTheme,
  setSettingsFailNext,
  setSettingsDelayNext,
  // #204a 动态更新拼音表(转发 ReaderShell.setPinyinMap)+ 设置应用日志浅拷贝。
  setPinyinMap: (map: Record<string, string> | null) => {
    shell?.setPinyinMap(map)
  },
  settingsAppliedLog: () => [...settingsAppliedLog],
  readerSelectionPoint,
  clipboardCalls,
  setClipboardFailNext,
  setClipboardDelayNext,
  notesCalls,
  setNotesFailNext,
  setNotesDelayNext,
  notesStore,
  seedNotes,
  bookmarksCalls,
  bookmarksNormalize: normalizeBookmarkRecord,
  setBookmarksFailNext,
  setBookmarksDelayNext,
  bookmarksStore,
  seedBookmarks,
  searchCalls,
  seedSearch,
  setSearchDelayNext,
  setSearchFailNext,
  setSearchPageSize,
  setSearchResponseMode,
  clearSearch,
  // #t203c 词典测试 API(假字典存储 + 调用/openUrl 记录 + 失败/延迟/形态注入)。
  dictCalls,
  openUrlCalls,
  setDictRules,
  setDictRulesFailNext,
  setDictLookupDelay,
  setDictLookupFailRules,
  setDictLookupLongText,
  setDictLookupNoTextRules,
  setDictLookupNoUrlRules,
  clearDict,
  setTestSelection,
  annotationRects,
  searchHighlightRects,
  // #t203d1 朗读测试 API(假合成器记录 + voices/voiceschanged 控制 + utterance 回调触发 + 设置种子 + 高亮矩形)。
  speechHighlightRects,
  speechCalls,
  speechSetVoices,
  speechFireVoicesChanged,
  speechTrigger,
  speechClear,
  seedSpeechSettings,
  // #t203d2a HTTP 朗读测试 API(ttsSynthesize 注入 + 假音频记录/回调触发)。
  speechHttpCalls,
  speechHttpFailNext,
  speechHttpDelayNext,
  speechHttpResultNext,
  speechAudioCalls,
  speechAudioTrigger,
  speechAudioFailNextPlay,
  autoScrollSeam,
  setChapterLoadDelayNext,
  flush,
  openMore,
  closeMore,
  destroy,
}

;(window as unknown as { __SHELL__: typeof api }).__SHELL__ = api

// 页面级未捕获错误如实暴露给 E2E(不静默)。
window.addEventListener('error', (e) => {
  openError = e.message
})
