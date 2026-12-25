// #t210a GPU 订阅(RSS)冒烟页入口:window.__RSS__ API + RSS 夹具。
// 仅供 test/e2e/host/gpu-rss-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §测试):默认列表 4 源(分组×2/未分组/禁用/未读)、选中源文章
// (未读/已读/收藏)、筛选/排序状态、分组面板、导入弹层、文章弹层(载入/错误)、
// 编辑弹层、消息行、busy。变体经 open/updateRss 覆盖;动作回显 events()
// (宿主回写=updateRss 推送)。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import type { GpuRssView } from './gpu-rss-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-rss-host')
if (!hostEl) throw new Error('gpu-rss-smoke: 缺少 #gpu-rss-host')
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
  links: { rssUnread: 4, notesCount: 0, sourcesCount: 5 },
})

/** 订阅源夹具(4 源:分组×2/未分组/禁用/未读)。 */
function fixtureRssSources(): Array<Record<string, unknown>> {
  return [
    { id: 'rs-a', sourceName: '科幻世界', sourceGroup: '科幻', sourceUrl: 'https://rss-a.example/feed', enabled: true, unreadCount: 3, articleCount: 12, updatedAt: '2026-12-25' },
    { id: 'rs-b', sourceName: '诗歌选辑', sourceGroup: '文学', sourceUrl: 'https://rss-b.example/feed', enabled: true, unreadCount: 0, articleCount: 5, updatedAt: '2026-12-24' },
    { id: 'rs-c', sourceName: '科技观察', sourceGroup: '科幻', sourceUrl: 'https://rss-c.example/feed', enabled: false, unreadCount: 0, articleCount: 0, updatedAt: '' },
    { id: 'rs-d', sourceName: '未分类源', sourceGroup: '', sourceUrl: 'https://rss-d.example/feed', enabled: true, unreadCount: 1, articleCount: 2, updatedAt: '2026-12-23' },
  ]
}

/** 文章夹具(选中源 rs-a 的 3 篇:未读/已读收藏/未读)。 */
function fixtureRssArticles(): Array<Record<string, unknown>> {
  return [
    { id: 'ar-1', title: '三体与黑暗森林', link: 'https://rss-a.example/1', date: '2026-12-25', author: '作者甲', read: false, favorite: false },
    { id: 'ar-2', title: '星际探索文化漫谈', link: 'https://rss-a.example/2', date: '2026-12-24', author: '作者乙', read: true, favorite: true },
    { id: 'ar-3', title: '光帆推进:从概念到工程', link: 'https://rss-a.example/3', date: '2026-12-23', read: false },
  ]
}

/** RSS 视图夹具(缺省=默认列表+选中 rs-a;各态经 overrides 覆盖)。 */
function fixtureRss(overrides?: Partial<GpuRssView>): GpuRssView {
  const base: GpuRssView = {
    sources: fixtureRssSources() as GpuRssView['sources'],
    activeSourceId: 'rs-a',
    articles: fixtureRssArticles() as GpuRssView['articles'],
    feedTitle: '科幻世界',
    group: '',
    query: '',
    sourceSort: 'updated',
    filter: 'all',
    sort: 'newest',
    groupPanelOpen: false,
    groupDrafts: {},
    importSheet: { open: false, text: '', message: '' },
    articleSheet: { open: false, loading: false, error: '', article: null },
    editor: null,
    message: '',
    busy: false,
  }
  return { ...base, ...(overrides ?? {}) }
}

// ---------- 事件记录 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null

/** #t210a 文件选择夹具:点击导入弹层「选择文件」时 onPickFile 返回此 File(模拟用户选择)。
 *  text=UTF-8 文本内容(OPML/JSON 导入)。 */
export interface PickFileSpec {
  name: string
  text?: string
  type?: string
}
let pickFileSpec: PickFileSpec | null = null

/** 注入下一次文件选择结果(null=取消/无文件);在 open 或点击前调用。 */
function setPickFile(spec: PickFileSpec | null): void {
  pickFileSpec = spec
}

/** 按夹具 spec 构造 File(text 按 UTF-8;E2E 经 page.evaluate 传 JSON-serializable spec)。 */
function buildPickFile(): File | null {
  if (!pickFileSpec) return null
  const { name, text, type } = pickFileSpec
  return new File([text ?? ''], name, { type: type ?? 'application/json' })
}

/** E2E 探针:验证夹具 File 是否就绪(构造但不消费 spec;供选文件前置断言)。 */
function probePickFile(): boolean {
  return buildPickFile() !== null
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
  overrides?: Partial<GpuAppShellOptions> & { rss?: Partial<GpuRssView> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  pickFileSpec = null
  const rssOverrides = overrides?.rss
  lastRssView = fixtureRss(rssOverrides ?? undefined)
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.rss
  // 具体回调内联(卡契约:onNavigate/onRssAction)——Partial 展开会把
  // 必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    rss: fixtureRss(rssOverrides ?? undefined),
    version: 'v0.3.0-e2e',
    initialRoute: 'rss',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onRssAction: (action, payload) =>
      eventLog.push({ type: 'rss-action', action, payload: payload ?? null }),
    // #t210a 文件选择缝:点击导入弹层「选择文件」时返回夹具 File(模拟用户选择)。
    onPickFile: async () => buildPickFile(),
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

/** 像素采样(CSS 像素坐标;preserveDrawingBuffer:true 下 readPixels 最近一帧)。 */
function samplePixel(x: number, y: number): number[] | null {
  const canvas = host.querySelector('canvas') as HTMLCanvasElement | null
  if (!canvas) return null
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null
  if (!gl) return null
  const dpr = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1
  const dx = Math.round(x * dpr)
  // WebGL y 原点左下;CSS y 原点左上。
  const dy = Math.round((canvas.clientHeight - y) * dpr)
  if (dx < 0 || dy < 0 || dx >= canvas.width || dy >= canvas.height) return null
  const pix = new Uint8Array(4)
  gl.readPixels(dx, dy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pix)
  return [pix[0], pix[1], pix[2], pix[3]]
}

/** 区域墨迹计数(CSS 像素矩形;与纸色 #f8f5ee 差 > 8 计为墨迹)。 */
function regionInk(x: number, y: number, w: number, h: number): number | null {
  const canvas = host.querySelector('canvas') as HTMLCanvasElement | null
  if (!canvas) return null
  const box = canvas.getBoundingClientRect()
  if (box.width <= 0) return null
  const scale = canvas.width / box.width
  const c2 = document.createElement('canvas')
  c2.width = canvas.width
  c2.height = canvas.height
  const ctx = c2.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(canvas, 0, 0)
  const sx = Math.max(0, Math.round(x * scale))
  const sy = Math.max(0, Math.round(y * scale))
  const sw = Math.min(canvas.width - sx, Math.round(w * scale))
  const sh = Math.min(canvas.height - sy, Math.round(h * scale))
  if (sw <= 0 || sh <= 0) return null
  const img = ctx.getImageData(sx, sy, sw, sh).data
  let ink = 0
  for (let i = 0; i < img.length; i += 4) {
    const r = img[i]
    const g = img[i + 1]
    const b = img[i + 2]
    if (Math.abs(r - 248) > 8 || Math.abs(g - 245) > 8 || Math.abs(b - 238) > 8) ink++
  }
  return ink
}

/** 最近一次推送的 RSS 视图(updateRss 增量合并的基;open 时重置为夹具)。 */
let lastRssView: GpuRssView | null = null

/** 宿主推送视图(增量合并到上一次视图,同宿主全量推送语义;显式 null 即清除)。 */
function updateRss(view?: Partial<GpuRssView>): void {
  const prev = lastRssView ?? fixtureRss()
  lastRssView = { ...prev, ...(view ?? {}) }
  handle?.updateRss(lastRssView)
}

function setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss'): void {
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

// ---------- window.__RSS__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateRss,
  setRoute,
  setStatus,
  scrollTo,
  setPickFile,
  probePickFile,
  fixtureRss,
  fixtureRssSources,
  fixtureRssArticles,
  rendererState,
  samplePixel,
  regionInk,
  flush,
  destroy: close,
}

;(window as unknown as Record<string, unknown>).__RSS__ = api