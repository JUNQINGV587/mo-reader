// #t204b2 GPU 文字阅读冒烟页入口:window.__GPU_READER__ API + 假 RPC 夹具。
// 仅供 test/e2e/host/gpu-text-reader-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §5.1):≥3 章含 1 卷分隔/无 url 章;正文含替换规则与简繁转换可观察文本;
// 假 call 实现 getContent/convertChinese/getPinyinMap/getSettings/saveSettings/
// resetSettingsGroup/resetBookSettings/listNotes/listBookmarks/searchInBook/listDictRules/
// lookupDict/saveProgress 并记录;初始设置 replaceEnabled:true + content/title 规则 +
// chineseMode 非 off + showPinyin:true;getPinyinMap 返回可断言拼音项。

import type { ReaderSettings } from '../../core/reader/settings'
import { normalizeReaderSettings } from '../../core/reader/settings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'
import { mountGpuTextReader } from './gpu-text-reader'
import type { GpuTextReaderHandle, GpuTextReaderMountOptions } from './gpu-text-reader'
import type { GpuTextBook, GpuTextChapter } from './gpu-text-reader-adapter'

const hostEl = document.getElementById('gpu-reader-host')
if (!hostEl) throw new Error('gpu-text-reader-smoke: 缺少 #gpu-reader-host')
const host: HTMLElement = hostEl

// ---------- 假书籍/目录 ----------

const FIXTURE_BOOK: GpuTextBook = {
  id: 'gpu-smoke-book',
  name: 'GPU 冒烟测试书',
  origin: 'https://smoke.example.test',
}

// 下标 0 是卷分隔(无 url),下标 4 无 url:两者都必须被 readableChapterOrder 跳过。
const FIXTURE_CHAPTERS: GpuTextChapter[] = [
  { title: '第一卷 云端之上', isVolume: true },
  { title: '第一章 云计算', url: 'https://smoke.example.test/c1' },
  { title: '第二章 大数据', url: 'https://smoke.example.test/c2' },
  { title: '第三章 人工智能', url: 'https://smoke.example.test/c3' },
  { title: '附录:术语表' },
]

// ---------- 假正文(确定性;替换规则与简繁转换的可观察来源) ----------

const SENTENCES = [
  '云计算把算力变成像水电一样的公共服务。',
  '分布式存储技术让数据拥有更高的可靠性。',
  '人工智能模型需要在大规模数据上训练。',
  '网络协议决定了数据如何到达目的地。',
  '云计算平台上的容器技术改变了部署方式。',
  '边缘计算技术把计算推近数据源头。',
  '数据库技术经历了从单机到分布式的演进。',
  '机器学习算法依赖高质量的训练数据。',
  '虚拟化技术提高了服务器资源的利用率。',
  '流式计算技术让实时数据处理成为可能。',
]

const FILLERS = [
  '这一段是填充文字,用来撑开章节高度,便于滚动验证阅读进度的防抖落盘。',
  '阅读进度会在停止滚动后经过防抖窗口保存,快速滚动时只保留最后的锚点。',
  '替换规则与简繁转换都会作用在这一段上,方便断言生产管线真正生效。',
]

function chapterText(index: number, paragraphs: number): string {
  const parts: string[] = []
  for (let i = 0; i < paragraphs; i++) {
    const a = SENTENCES[(i * 3 + index) % SENTENCES.length]
    const b = SENTENCES[(i * 3 + index + 4) % SENTENCES.length]
    parts.push(a + b + FILLERS[i % FILLERS.length])
  }
  return parts.join('\n')
}

// ---------- 假简繁转换/拼音 ----------

const CONVERT_MAP: Record<string, string> = {
  云: '雲', 计: '計', 学: '學', 数: '數', 据: '據', 术: '術',
  网: '網', 络: '絡', 机: '機', 时: '時', 间: '間', 质: '質',
  务: '務', 让: '讓', 变: '變', 决: '決', 达: '達', 练: '練',
  协: '協', 议: '議', 资: '資', 虚: '虛', 拟: '擬',
}

function applyConvert(text: string): string {
  let out = ''
  for (const ch of text) out += CONVERT_MAP[ch] ?? ch
  return out
}

const PINYIN_DICT: Record<string, string> = {
  雲: 'yún', 端: 'duān', 計: 'jì', 算: 'suàn', 科: 'kē', 學: 'xué',
  數: 'shù', 據: 'jù', 術: 'shù', 網: 'wǎng', 絡: 'luò', 機: 'jī',
  時: 'shí', 間: 'jiān', 質: 'zhì', 務: 'wù', 讓: 'ràng', 變: 'biàn',
  決: 'jué', 達: 'dá', 練: 'liàn', 協: 'xié', 議: 'yì', 資: 'zī',
  虛: 'xū', 擬: 'nǐ', 智: 'zhì', 能: 'néng', 数: 'shù', 术: 'shù',
}

function pinyinFor(ch: string): string {
  return PINYIN_DICT[ch] ?? 'a'
}

// ---------- 假设置(初始 replaceEnabled + 规则 + 非 off 简繁 + 拼音) ----------

function fixtureSettings(): ReaderSettings {
  return normalizeReaderSettings({
    chineseMode: 'traditional',
    showPinyin: true,
    replaceEnabled: true,
    replaceRules: [
      { id: 'smoke-title', pattern: '云计算', replacement: '云端计算', regex: false, enabled: true, scope: 'both' },
      { id: 'smoke-content', pattern: '技术', replacement: '科学', regex: false, enabled: true, scope: 'content' },
    ],
  })
}

// ---------- 假 RPC(全方法记录;未知方法回 {ok:true}) ----------

type CallLogEntry = { method: string; params: Record<string, unknown> | null }
const callLog: CallLogEntry[] = []
const eventLog: Array<Record<string, unknown>> = []

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function dispatchFake(method: string, params: Record<string, unknown> | null): unknown {
  switch (method) {
    case 'getContent': {
      const index = typeof params?.chapterIndex === 'number' ? params.chapterIndex : -1
      if (index === 1) return { kind: 'text', content: chapterText(1, 48) }
      if (index === 2) return { kind: 'text', content: chapterText(2, 10) }
      if (index === 3) return { kind: 'text', content: chapterText(3, 10) }
      return null
    }
    case 'convertChinese': {
      const text = typeof params?.text === 'string' ? params.text : ''
      return { text: applyConvert(text) }
    }
    case 'getPinyinMap': {
      const chars = Array.isArray(params?.chars) ? (params.chars as unknown[]) : []
      const entries: Record<string, string> = {}
      for (const ch of chars) if (typeof ch === 'string') entries[ch] = pinyinFor(ch)
      return { entries }
    }
    case 'getSettings':
      return { settings: fixtureSettings(), bookOverridden: false, bookOverrides: {} }
    case 'saveSettings':
    case 'resetSettingsGroup':
    case 'resetBookSettings':
    case 'saveProgress':
    case 'saveBookmark':
    case 'deleteBookmark':
    case 'saveNote':
      return { ok: true }
    case 'listNotes':
      return { notes: [] }
    case 'listBookmarks':
      return { bookmarks: [] }
    case 'searchInBook':
      return {
        results: [{ chapterIndex: 1, chapterTitle: '第一章 云计算', count: 1, snippet: '命中:云计算' }],
        errors: [],
        nextIndex: null,
        done: true,
      }
    case 'listDictRules':
      return { rules: [] }
    case 'lookupDict':
      return { results: [] }
    default:
      return { ok: true }
  }
}

async function fakeCall<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
  callLog.push({ method, params: params ?? null })
  await sleep(8)
  return dispatchFake(method, params ?? null) as T
}

// ---------- 挂载与状态 ----------

let handle: GpuTextReaderHandle | null = null
let lastRoot: HTMLElement | null = null
let openError: string | null = null

function mountEventOptions(): Pick<
  GpuTextReaderMountOptions,
  | 'onBack'
  | 'onToc'
  | 'onFullscreen'
  | 'onNightToggle'
  | 'onOpenSettings'
  | 'onSearch'
  | 'onMoreAction'
  | 'onReadingProgress'
  | 'onSettingsApplied'
> {
  return {
    onBack: () => eventLog.push({ type: 'back' }),
    onToc: () => eventLog.push({ type: 'toc' }),
    onFullscreen: () => eventLog.push({ type: 'fullscreen' }),
    onNightToggle: () => eventLog.push({ type: 'night-toggle' }),
    onOpenSettings: () => eventLog.push({ type: 'open-settings' }),
    onSearch: () => eventLog.push({ type: 'search' }),
    onMoreAction: (action) => eventLog.push({ type: 'more-action', action }),
    onReadingProgress: (progress) =>
      eventLog.push({
        type: 'reading-progress',
        chapterIndex: progress.anchor.chapterIndex,
        paragraphIndex: progress.anchor.paragraphIndex,
        charOffset: progress.anchor.charOffset,
        chapterTitle: progress.chapterTitle,
      }),
    onSettingsApplied: (settings) =>
      eventLog.push({
        type: 'settings-applied',
        chineseMode: settings.chineseMode,
        showPinyin: settings.showPinyin,
      }),
  }
}

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuTextReaderMountOptions>,
): Promise<Record<string, unknown>> {
  close()
  callLog.length = 0
  eventLog.length = 0
  openError = null
  const mountOptions: GpuTextReaderMountOptions = {
    call: fakeCall,
    book: FIXTURE_BOOK,
    chapters: FIXTURE_CHAPTERS,
    settings: fixtureSettings(),
    initialChromeVisible: false,
    ...mountEventOptions(),
  }
  if (overrides) Object.assign(mountOptions, overrides)
  try {
    handle = await mountGpuTextReader(host, mountOptions)
    return state()
  } catch (err) {
    openError = err instanceof Error ? err.message : String(err)
    handle = null
    throw err
  }
}

function state(): Record<string, unknown> {
  const rs = handle ? handle.rendererState() : null
  const rootEl = handle ? handle.root : lastRoot
  const out: Record<string, unknown> = {
    opened: handle !== null,
    webgl2: rs?.webgl2 ?? false,
    status: rs?.status ?? 'idle',
    rendererStatus: rs?.status ?? 'idle',
    hostWidth: host.clientWidth,
    hostHeight: host.clientHeight,
    rootExists: rootEl?.isConnected ?? false,
    error: openError,
    pinyinMap: handle ? handle.loader.getPinyinMap() : {},
  }
  if (handle) Object.assign(out, handle.statePublic())
  return out
}

const px = (v: string): number | null => (v === '' ? null : parseFloat(v))

function semanticDom(): {
  active: boolean
  container: {
    opacity: string
    pointerEvents: string
    display: string
    visibility: string
    ariaHidden: string | null
    nodeCount: number
    nodes: Array<Record<string, unknown>>
  } | null
  canvas: { width: number; height: number; ariaLabel: string | null } | null
} {
  const cont = document.getElementById(SEMANTIC_CONTAINER_ID)
  const canvas = host.querySelector('canvas')
  const canvasInfo = canvas
    ? {
        width: (canvas as HTMLCanvasElement).width,
        height: (canvas as HTMLCanvasElement).height,
        ariaLabel: canvas.getAttribute('aria-label'),
      }
    : null
  if (!cont) return { active: false, container: null, canvas: canvasInfo }
  const style = getComputedStyle(cont)
  const nodes = Array.from(cont.querySelectorAll(`[${SEMANTIC_ID_ATTR}]`)).map((e) => {
    const el = e as HTMLElement
    return {
      id: el.id,
      role: el.getAttribute('role'),
      name: el.getAttribute('aria-label'),
      disabled: el.getAttribute('aria-disabled'),
      selected: el.getAttribute('aria-selected'),
      expanded: el.getAttribute('aria-expanded'),
      checked: el.getAttribute('aria-checked'),
      busy: el.getAttribute('aria-busy'),
      invalid: el.getAttribute('aria-invalid'),
      modal: el.getAttribute('aria-modal'),
      focused: el.getAttribute(FOCUSED_ATTR),
      left: px(el.style.left),
      top: px(el.style.top),
      width: px(el.style.width),
      height: px(el.style.height),
    }
  })
  return {
    active: true,
    container: {
      opacity: style.opacity,
      pointerEvents: style.pointerEvents,
      display: style.display,
      visibility: style.visibility,
      ariaHidden: cont.getAttribute('aria-hidden'),
      nodeCount: nodes.length,
      nodes,
    },
    canvas: canvasInfo,
  }
}

// ---------- window.__GPU_READER__ ----------

// ---- #t216c 状态条控制面:E2E 经 page.evaluate 传不了函数回调,动作激活统一计数 ----
let statusActionHits = 0
const wrapStatusSpec = (spec: unknown): unknown => {
  if (!spec || typeof spec !== 'object') return spec
  const out = { ...(spec as Record<string, unknown>) }
  const action = out.action as Record<string, unknown> | undefined
  if (action && typeof action === 'object') {
    // 回调替换为计数(E2E 断言激活次数;壳层异常隔离口径不变)。
    out.action = { ...action, onActivate: () => (statusActionHits += 1) }
  }
  return out
}

const api = {
  ready: false,
  open,
  state,
  semanticDom,
  calls: (): CallLogEntry[] => callLog.slice(),
  events: (): Array<Record<string, unknown>> => eventLog.slice(),
  flush: async (): Promise<void> => {
    if (handle) await handle.flush()
  },
  close,
  loadedChapter: async (index: number) => (handle ? handle.loader.loadChapter(index) : null),
  // #t216c:状态条(常驻/批量/toast/加载占位)+ 动作激活计数 + 状态观测。
  setStatus: (spec: unknown): void => {
    handle?.setStatus(wrapStatusSpec(spec) as never)
  },
  setStatuses: (specs: unknown): void => {
    handle?.setStatuses(Array.isArray(specs) ? (specs.map(wrapStatusSpec) as never[]) : [])
  },
  showToast: (spec: unknown): void => {
    handle?.showToast(wrapStatusSpec(spec) as never)
  },
  setLoading: (spec: unknown): void => {
    handle?.setLoading(wrapStatusSpec(spec) as never)
  },
  statusActionHits: (): number => statusActionHits,
  statusView: (): unknown => (handle ? handle.statusView() : null),
}

;(window as unknown as { __GPU_READER__: typeof api }).__GPU_READER__ = api
api.ready = true