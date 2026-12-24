// #t208a GPU 搜索页冒烟页入口:window.__SEARCH__ API + 搜索夹具。
// 仅供 test/e2e/host/gpu-search-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §测试):空落地、已输入、搜索中+进度+取消、有结果(多来源/无封面/
// 封面失败)、searchFailure、searchAllFailed、searchEmpty、errors+skipped 展开/收起、
// 历史 chips、scope 选项。变体经 open/updateSearch 覆盖。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import type { GpuSearchBook, GpuSearchView } from './gpu-search-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-search-host')
if (!hostEl) throw new Error('gpu-search-smoke: 缺少 #gpu-search-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

const fixtureHome = (): GpuHomeView => ({
  phase: 'ready',
  todayLabel: '12 月 25 日 · 周四',
  greeting: '晚上好',
  readPrompt: '今晚读点什么',
  continueBook: null,
  updates: [],
  shelfCount: 7,
  stats: null,
  links: { rssUnread: 0, notesCount: 0, sourcesCount: 2 },
})

/** 结果书目(卡 §测试):多来源、无封面、封面失败、常规封面各一。 */
function fixtureBooks(): GpuSearchBook[] {
  return [
    {
      name: '三体',
      author: '刘慈欣',
      kind: '小说',
      coverUrl: '',
      bookUrl: '/book/1',
      origin: 'https://src-a.example',
      originName: '站内源 A',
      sourceCount: 3,
    },
    {
      name: '三体II·黑暗森林',
      author: '刘慈欣',
      kind: '小说',
      bookUrl: '/book/2',
      origin: 'https://src-b.example',
      originName: '站内源 B',
    },
    {
      name: '球状闪电',
      author: '刘慈欣',
      kind: '小说',
      // 封面失败态:同源 /missing-cover.png → E2E 临时服务 404(两浏览器同格式资源噪声,
      // 端口 9 会被 WebKit 报「restricted network port」独立文案,不用)。
      coverUrl: '/missing-cover.png',
      bookUrl: '/book/3',
      origin: 'https://src-c.example',
      originName: '站内源 C',
    },
    {
      name: '朝闻道',
      author: '刘慈欣',
      kind: '小说',
      // 同源成功封面:E2E 临时服务供给 /fixture-cover.png(小 PNG),无跨网噪声。
      coverUrl: '/fixture-cover.png',
      bookUrl: '/book/4',
      origin: 'https://src-a.example',
      originName: '站内源 A',
    },
  ]
}

/** 搜索视图夹具(缺省=空落地;各态经 overrides 覆盖)。 */
function fixtureSearch(overrides?: Partial<GpuSearchView>): GpuSearchView {
  const base: GpuSearchView = {
    key: '',
    searching: false,
    searchFinished: false,
    failure: '',
    job: null,
    books: [],
    errors: [],
    failuresOpen: false,
    skipped: [],
    scope: '',
    exact: false,
    history: ['三体', '黑暗森林'],
    retryableCount: 0,
    scopeGroups: ['科幻', '文学'],
    scopeSources: [
      { bookSourceUrl: 'https://src-a.example', bookSourceName: '站内源 A' },
      { bookSourceUrl: 'https://src-b.example', bookSourceName: '站内源 B' },
    ],
    enabledSourceCount: 2,
    sourceNames: {
      'https://src-a.example': '站内源 A',
      'https://src-b.example': '站内源 B',
    },
  }
  return { ...base, ...(overrides ?? {}) }
}

// ---------- 事件记录 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuAppShellOptions> & { search?: Partial<GpuSearchView> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  const searchOverrides = overrides?.search
  lastSearchView = fixtureSearch(searchOverrides ?? undefined)
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.search
  // 具体回调内联(卡契约:onNavigate/onHomeAction/onSearchAction)——Partial 展开会把
  // 必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    search: fixtureSearch(searchOverrides ?? undefined),
    version: 'v0.3.0-e2e',
    initialRoute: 'search',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onSearchAction: (action, payload) =>
      eventLog.push({ type: 'search-action', action, payload: payload ?? null }),
  }
  const options: GpuAppShellOptions = { ...base, ...(rest as Partial<GpuAppShellOptions>) }
  try {
    handle = await mountGpuAppShell(host, options)
    return state()
  } catch (err) {
    openError = err instanceof Error ? err.message : String(err)
    handle = null
    throw err
  }
}

function state(): Record<string, unknown> {
  const rootEl = handle ? handle.root : lastRoot
  const out: Record<string, unknown> = {
    opened: handle !== null,
    rootExists: rootEl?.isConnected ?? false,
    error: openError,
  }
  if (handle) Object.assign(out, handle.statePublic())
  return out
}

function rendererState(): Record<string, unknown> | null {
  if (!handle) return null
  const rs = handle.statePublic().rendererState
  return rs
    ? {
        status: rs.status,
        webgl2: rs.webgl2,
        glLost: rs.glLost,
        contextGeneration: rs.contextGeneration,
        frameCount: rs.frameCount,
        canvasWidth: rs.canvasWidth,
        canvasHeight: rs.canvasHeight,
        errorReason: rs.errorReason,
      }
    : null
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
  canvas: { width: number; height: number; ariaLabel: string | null; role: string | null } | null
} {
  const cont = document.getElementById(SEMANTIC_CONTAINER_ID)
  const canvas = host.querySelector('canvas')
  const canvasInfo = canvas
    ? {
        width: (canvas as HTMLCanvasElement).width,
        height: (canvas as HTMLCanvasElement).height,
        ariaLabel: canvas.getAttribute('aria-label'),
        role: canvas.getAttribute('role'),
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

function events(): EventEntry[] {
  return eventLog.slice()
}

function clearEvents(): void {
  eventLog = []
}

/** 最近一次推送的搜索视图(updateSearch 增量合并的基;open 时重置为夹具)。 */
let lastSearchView: GpuSearchView | null = null

/** 宿主推送视图(增量合并到上一次视图,同宿主全量推送语义;显式 null/[] 即清除)。 */
function updateSearch(view?: Partial<GpuSearchView>): void {
  const prev = lastSearchView ?? fixtureSearch()
  lastSearchView = { ...prev, ...(view ?? {}) }
  handle?.updateSearch(lastSearchView)
}

function setRoute(route: 'home' | 'shelf' | 'detail' | 'search'): void {
  handle?.setRoute(route)
}

function setStatus(text: string, alert = false): void {
  handle?.setStatus(text, alert)
}

function scrollTo(offset: number): void {
  handle?.scrollTo(offset)
}

async function flush(): Promise<void> {
  if (handle) await handle.flush()
}

// ---------- window.__SEARCH__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateSearch,
  setRoute,
  setStatus,
  scrollTo,
  fixtureSearch,
  fixtureBooks,
  rendererState,
  flush,
  destroy: close,
}

;(window as unknown as { __SEARCH__: typeof api }).__SEARCH__ = api