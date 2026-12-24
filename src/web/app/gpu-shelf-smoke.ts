// #t206a GPU 书库场景冒烟页入口:window.__SHELF__ API + 书库夹具。
// 仅供 test/e2e/host/gpu-shelf-smoke.html 使用;不是生产 App 路径。
// 夹具(卡 §3.3):8 本书(≥7)——data URL 纯色 SVG 封面×3(加载成功)、非法 data URL×1
// (加载失败→回退)、无封面×2(回退首字)、reading 部分进度/未读/done(100%)/localMissing/
// metadataOnly/不同组(科幻/言情/工具)/置顶/更新标签/下载量;stats 完整;todayLabel 固定。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
  type GpuShelfAction,
} from './gpu-app-shell'
import {
  buildShelfView,
  cycleShelfGroup,
  nextShelfSkin,
  nextShelfSort,
  shelfGroupsFrom,
  type GpuShelfBookInput,
  type GpuShelfInput,
  type GpuShelfStateFilter,
} from './gpu-shelf-bindings'
import type { ShelfToolsFields } from './gpu-shelf-tools'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-shelf-host')
if (!hostEl) throw new Error('gpu-shelf-smoke: 缺少 #gpu-shelf-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

/** 纯色 SVG data URL 封面(120×180,2:3);E2E 像素采样命中 fill 色。 */
function svgCover(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"><rect width="120" height="180" fill="${color}"/></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const NOW = Date.parse('2026-12-23T20:00:00+08:00')
const HOUR = 3600e3

function fixtureBooks(): GpuShelfBookInput[] {
  return [
    {
      id: 'b1', name: '三体', author: '刘慈欣', group: '科幻', originName: '书源A',
      coverUrl: svgCover('#c0392b'), pinned: true,
      progress: { chapterIndex: 42, chapterTitle: '黑暗森林', readMs: 45 * 60e3 },
      totalChapterNum: 114, lastReadAt: NOW - 2 * HOUR,
      download: { downloaded: 12 },
    },
    {
      id: 'b2', name: '球形闪电', author: '刘慈欣', group: '科幻', originName: '书源A',
      coverUrl: svgCover('#2980b9'),
      progress: { chapterIndex: 11, readMs: 20 * 60e3 },
      totalChapterNum: 30, lastReadAt: NOW - 26 * HOUR,
    },
    {
      // 非法 data URL → TextureCache loadError → coverTone 回退
      id: 'b3', name: '带上她的眼睛', author: '刘慈欣', group: '言情', originName: '书源B',
      coverUrl: 'data:image/svg+xml;utf8,<<<not-xml',
    },
    {
      // 无封面 → 回退首字;progress 100%(11/11 → index/(total-1)=1)→ done
      id: 'b4', name: '朝闻道', author: '刘慈欣', group: '科幻', originName: '书源A',
      progress: { chapterIndex: 11, readMs: 90 * 60e3 },
      totalChapterNum: 12, lastReadAt: NOW - 3 * 24 * HOUR,
    },
    {
      id: 'b5', name: '本地缺失书', author: '某作者', group: '工具', originName: '本地',
      coverUrl: svgCover('#27ae60'), localMissing: true,
    },
    {
      id: 'b6', name: '仅书目书', author: '某作者', group: '工具', originName: '书源C',
      metadataOnly: true,
    },
    {
      id: 'b7', name: '未读长篇', author: '某作者', group: '言情', originName: '书源B',
      totalChapterNum: 50,
    },
    {
      id: 'b8', name: '更新最快的书', author: '某作者', group: '科幻', originName: '书源A',
      coverUrl: svgCover('#8e44ad'),
      progress: { chapterIndex: 5, readMs: 5 * 60e3 },
      totalChapterNum: 100, latestChapterTitle: '深空更新',
      lastReadAt: NOW - 5 * HOUR, download: { downloaded: 3 },
    },
  ]
}

function fixtureStats(): NonNullable<GpuShelfInput['stats']> {
  const days = (n: number) => Array.from({ length: n }, (_, i) => ({ ms: i === 0 ? 45 * 60e3 : (i % 3) * 10 * 60e3 }))
  return {
    todayMs: 45 * 60e3,
    streak: 6,
    heat: days(7),
    last7Days: [
      { ms: 30 * 60e3 }, { ms: 20 * 60e3 }, { ms: 15 * 60e3 }, { ms: 50 * 60e3 },
      { ms: 0 }, { ms: 25 * 60e3 }, { ms: 45 * 60e3 },
    ],
    totalMs: 12.5 * HOUR,
    last30Ms: 30 * HOUR,
  }
}

function fixtureHome(): GpuHomeView {
  return {
    phase: 'ready',
    todayLabel: '12 月 23 日 · 周二',
    greeting: '晚上好',
    readPrompt: '今晚读点什么',
    continueBook: { id: 'b1', name: '三体', chapterIndex: 42, timeLabel: '今天', percent: 37 },
    updates: [],
    shelfCount: 8,
    stats: null,
    links: { rssUnread: 0, notesCount: 0, sourcesCount: 0 },
  }
}

// ---------- 输入状态与动作 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null
let input: GpuShelfInput = {
  books: fixtureBooks(),
  groups: ['科幻', '言情', '工具'],
  selecting: false,
  selectedIds: [],
  state: 'all',
  sort: 'recent',
  group: '',
  query: '',
  skin: 'grid',
  error: '',
  loaded: true,
  stats: fixtureStats(),
  todayLabel: '12 月 23 日 · 周二',
  now: new Date(NOW),
}
let currentView = buildShelfView(input)

/** #t206b 宿主侧工具菜单/工具折状态(默认全收起;开关动作翻转后随视图回传)。 */
function defaultTools(): ShelfToolsFields {
  return {
    toolsOpen: false,
    toolboxOpen: false,
    busy: false,
    importUrl: '',
    remoteListUrl: '',
    transferStatus: '',
    remoteMessage: '',
    remoteErrors: [],
    localImportMessage: '',
    localImportErrors: [],
  }
}
let tools: ShelfToolsFields = defaultTools()

/** 宿主侧动作分发(卡 §3.3:常规动作更新本地输入/视图,其余记录即可)。 */
function onShelfAction(action: GpuShelfAction, payload?: string, bookId?: string): void {
  eventLog.push({ type: 'shelf-action', action, payload: payload ?? null, bookId: bookId ?? null })
  switch (action) {
    case 'cycle-sort':
      input = { ...input, sort: nextShelfSort(input.sort) }
      break
    case 'cycle-group':
      input = { ...input, group: cycleShelfGroup(input.group, currentView.groups) }
      break
    case 'toggle-skin':
      input = { ...input, skin: nextShelfSkin(input.skin) }
      break
    case 'set-state':
      if (payload) input = { ...input, state: payload as GpuShelfStateFilter }
      break
    case 'enter-select':
      // 标题区「管理」或菜单项「管理」都进选择态;菜单开着则顺带收起(宿主关菜单)。
      input = { ...input, selecting: true }
      tools = { ...tools, toolsOpen: false }
      break
    case 'exit-select':
      input = { ...input, selecting: false, selectedIds: [] }
      break
    case 'select-book': {
      if (!bookId) break
      const ids = input.selectedIds.includes(bookId)
        ? input.selectedIds.filter((x) => x !== bookId)
        : [...input.selectedIds, bookId]
      input = { ...input, selectedIds: ids }
      break
    }
    case 'select-all': {
      const all = currentView.books.map((b) => b.id)
      const full = all.length > 0 && all.every((id) => input.selectedIds.includes(id))
      input = { ...input, selectedIds: full ? [] : all }
      break
    }
    case 'reset-filters':
      input = { ...input, state: 'all', group: '', query: '' }
      break
    // #t206b 工具菜单/工具折开关:场景纯渲染,宿主翻转后回传。
    case 'toggle-tools':
      tools = { ...tools, toolsOpen: !tools.toolsOpen }
      break
    case 'toggle-toolbox':
      tools = { ...tools, toolboxOpen: !tools.toolboxOpen }
      break
    case 'import-local':
      // 菜单项「导入本地」:宿主处理完关菜单(与本卡 default 分支不同,需改 tools)。
      tools = { ...tools, toolsOpen: false }
      break
    default:
      // continue/open-book/stats/batch-*/retry/empty-sources/import-meta/export-*/
      // import-folder/add-url/import-remote-list:记录即可。
      break
  }
  update()
}

function update(): void {
  // #t206b tools 字段并入视图(宿主回传契约;缺省值由场景 resolveShelfTools 兜底)。
  currentView = { ...buildShelfView(input), ...tools }
  handle?.updateShelf(currentView)
}

// ---------- 生命周期 ----------

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuShelfInput> & { options?: Partial<GpuAppShellOptions> },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  tools = defaultTools()
  input = { ...input, ...(overrides ?? {}) }
  currentView = buildShelfView(input)
  // 具体回调内联(契约:onNavigate/onHomeAction 必选)——Partial 展开会把必选回调
  // 类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    shelf: currentView,
    initialRoute: 'shelf',
    version: 'v0.3.0-e2e',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onShelfAction: (action, payload, bookId) => onShelfAction(action, payload, bookId),
    onRefresh: () => eventLog.push({ type: 'refresh' }),
  }
  const options: GpuAppShellOptions = { ...base, ...(overrides?.options ?? {}) }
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

function actions(): EventEntry[] {
  return eventLog.filter((e) => e.type === 'shelf-action')
}

function clearEvents(): void {
  eventLog = []
}

function setInput(patch: Partial<GpuShelfInput>): void {
  input = { ...input, ...patch }
  update()
}

/** #t206b 工具菜单/工具折状态 patch(E2E 用:busy/消息/错误列表注入)。 */
function setTools(patch: ShelfToolsFields): void {
  tools = { ...tools, ...patch }
  update()
}

function getTools(): ShelfToolsFields {
  return { ...tools }
}

/** 复位工具状态(E2E 新步骤结束后恢复,保证后续步骤/截图零漂移)。 */
function resetTools(): void {
  tools = defaultTools()
  update()
}

/** 恢复初始夹具输入(E2E 四态测试后复位用)。 */
function resetInput(): void {
  input = {
    books: fixtureBooks(),
    groups: ['科幻', '言情', '工具'],
    selecting: false,
    selectedIds: [],
    state: 'all',
    sort: 'recent',
    group: '',
    query: '',
    skin: 'grid',
    error: '',
    loaded: true,
    stats: fixtureStats(),
    todayLabel: '12 月 23 日 · 周二',
    now: new Date(NOW),
  }
  update()
}

function getInput(): GpuShelfInput {
  return { ...input, books: input.books.map((b) => ({ ...b })) }
}

function setStatus(text: string, alert = false): void {
  handle?.setStatus(text, alert)
}

function showToast(text: string): void {
  handle?.showToast(text)
}

function scrollTo(offset: number): void {
  handle?.scrollTo(offset)
}

async function flush(): Promise<void> {
  if (handle) await handle.flush()
}

function getHandle(): GpuAppShellHandle | null {
  return handle
}

// ---------- window.__SHELF__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  actions,
  clearEvents,
  setInput,
  setTools,
  getTools,
  resetTools,
  resetInput,
  getInput,
  update,
  setStatus,
  showToast,
  scrollTo,
  rendererState,
  handle: getHandle,
  flush,
  destroy: close,
}

;(window as unknown as { __SHELF__: typeof api }).__SHELF__ = api
