// #t207a GPU 详情页冒烟页入口:window.__DETAIL__ API + 详情夹具。
// 仅供 test/e2e/host/gpu-detail-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §测试):默认书=PDF 原版可读、非书架、有进度、有阅读记录、
// 可模拟;长目录 27 行(2 卷标记 + 25 章,第 1 页 20 行 → 还有更多)。
// 变体(封面有/无/失败、有/无进度、纯文本书、书架内)经 open/updateDetail 覆盖。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import type { GpuDetailView } from './gpu-detail-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-detail-host')
if (!hostEl) throw new Error('gpu-detail-smoke: 缺少 #gpu-detail-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

const fixtureHome = (): GpuHomeView => ({
  phase: 'ready',
  todayLabel: '12 月 23 日 · 周二',
  greeting: '晚上好',
  readPrompt: '今晚读点什么',
  continueBook: null,
  updates: [],
  shelfCount: 7,
  stats: null,
  links: { rssUnread: 0, notesCount: 0, sourcesCount: 2 },
})

/** 长目录:2 卷标记 + 25 章(绝对索引 0..26;第 1 页 20 行 → hasMore)。 */
function fixtureToc(): Array<{ id: string; title: string; isVolume?: boolean }> {
  const rows: Array<{ id: string; title: string; isVolume?: boolean }> = [
    { id: 'vol-1', title: '第一卷 · 地球往事', isVolume: true },
  ]
  for (let i = 1; i <= 13; i++) rows.push({ id: `ch-${i}`, title: `第 ${i} 章` })
  rows.push({ id: 'vol-2', title: '第二卷 · 黑暗森林', isVolume: true })
  for (let i = 14; i <= 25; i++) rows.push({ id: `ch-${i}`, title: `第 ${i} 章` })
  return rows
}

function fixtureDetail(overrides?: Partial<GpuDetailView>): GpuDetailView {
  const base: GpuDetailView = {
    phase: 'ready',
    book: {
      id: 'b1',
      name: '三体',
      author: '刘慈欣',
      category: '科幻',
      rating: '9.1',
      originName: '站内源',
      chapterCount: 25,
      wordCount: '约 51 万字',
      statusLabel: '完结',
      coverUrl: '',
      intro:
        '文化大革命期间，红卫兵学生叶文洁在林场遭遇父亲遭批斗的惨剧，自身也被关进核物理实验室。' +
        '在红岸基地，她向宇宙发出信息，引来三体世界的注意。此后一个文明与另一个文明的博弈，' +
        '在两个世界之间缓缓展开——直到黑暗森林的另一端，有人扣动了扳机。',
      inShelf: false,
      isLocal: false,
      isPdf: true,
      isPdfReadable: true,
      hasPdfProgress: true,
      simulateEnabled: true,
      simulatedChapters: 12,
      readMs: 3_720_000,
      lastReadAt: Date.parse('2026-12-23T21:00:00+08:00'),
      progress: { percent: 42, chapterTitle: '第 11 章', chapterIndex: 11 },
    },
    toc: fixtureToc(),
    tocLoadedPages: 1,
    tocCurrentIndex: 11,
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
  overrides?: Partial<GpuAppShellOptions> & { detail?: Partial<GpuDetailView> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  const detailOverrides = overrides?.detail
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.detail
  // 具体回调内联(卡契约:onNavigate/onHomeAction 必选)——Partial 展开会把必选回调
  // 类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    detail: fixtureDetail(detailOverrides ?? undefined),
    version: 'v0.3.0-e2e',
    initialRoute: 'detail',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onDetailAction: (action, payload) =>
      eventLog.push({ type: 'detail-action', action, payload: payload ?? null }),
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

function updateDetail(view?: Partial<GpuDetailView>): void {
  handle?.updateDetail(fixtureDetail(view))
}

function setRoute(route: 'home' | 'shelf' | 'detail'): void {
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

// ---------- window.__DETAIL__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateDetail,
  setRoute,
  setStatus,
  scrollTo,
  rendererState,
  flush,
  destroy: close,
}

;(window as unknown as { __DETAIL__: typeof api }).__DETAIL__ = api
