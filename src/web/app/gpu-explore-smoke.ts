// #t208b GPU 发现页冒烟页入口:window.__EXPLORE__ API + 发现夹具。
// 仅供 test/e2e/host/gpu-explore-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §测试):加载分类中、加载失败(有源/无源)、无可发现源、
// 源列表(多分组/错误源/无分类/超过 8 分类折叠与展开/激活 chip)、筛选无结果、
// 分类结果加载中、书目列表(无封面/最新章/多来源)、书目错误、书目空、
// 加载更多可用/没有更多了。变体经 open/updateExplore 覆盖;动作回显 events()。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import type {
  GpuExploreBook,
  GpuExploreGroup,
  GpuExploreSource,
  GpuExploreView,
} from './gpu-explore-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-explore-host')
if (!hostEl) throw new Error('gpu-explore-smoke: 缺少 #gpu-explore-host')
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

/** 可发现书源(5 源:科幻 A/B、文学 C/D、未分组 E)。 */
function fixtureSources(): GpuExploreSource[] {
  return [
    { bookSourceUrl: 'https://src-a.example', bookSourceName: '站内源 A', bookSourceGroup: '科幻' },
    { bookSourceUrl: 'https://src-b.example', bookSourceName: '站内源 B', bookSourceGroup: '科幻' },
    { bookSourceUrl: 'https://src-c.example', bookSourceName: '站内源 C', bookSourceGroup: '文学' },
    { bookSourceUrl: 'https://src-d.example', bookSourceName: '站内源 D', bookSourceGroup: '文学' },
    { bookSourceUrl: 'https://src-e.example', bookSourceName: '站内源 E', bookSourceGroup: '' },
  ]
}

const cats = (n: number, prefix: string): Array<{ name: string; url: string }> =>
  Array.from({ length: n }, (_, i) => ({
    name: `${prefix}${i + 1}`,
    url: `https://cat.example/${prefix}${i + 1}`,
  }))

/** 每源分类(卡 §测试):多分组、错误源(D)、无分类(E)、超过 8 分类折叠(B)。 */
function fixtureGroups(): GpuExploreGroup[] {
  return [
    { source: fixtureSources()[0], categories: cats(3, 'a'), error: '' },
    { source: fixtureSources()[1], categories: cats(10, 'b'), error: '' },
    { source: fixtureSources()[2], categories: cats(2, 'c'), error: '' },
    {
      source: fixtureSources()[3],
      categories: [],
      error: '站内源 D:发现地址拉取失败',
    },
    { source: fixtureSources()[4], categories: [], error: '' },
  ]
}

/** 结果书目(卡 §测试):无封面、封面失败、封面成功、常规+最新章。 */
function fixtureBooks(): GpuExploreBook[] {
  return [
    {
      name: '三体',
      author: '刘慈欣',
      kind: '小说',
      coverUrl: '',
      bookUrl: '/book/1',
      origin: 'https://src-a.example',
      originName: '站内源 A',
      lastChapter: '第 1 章 科学边界',
    },
    {
      name: '球状闪电',
      author: '刘慈欣',
      kind: '小说',
      // 封面失败态:E2E 临时服务 404(两浏览器同格式资源噪声)。
      coverUrl: '/missing-cover.png',
      bookUrl: '/book/2',
      origin: 'https://src-b.example',
      originName: '站内源 B',
    },
    {
      name: '朝闻道',
      author: '刘慈欣',
      kind: '小说',
      // 同源成功封面:E2E 临时服务供给 /fixture-cover.png(小 PNG),无跨网噪声。
      coverUrl: '/fixture-cover.png',
      bookUrl: '/book/3',
      origin: 'https://src-c.example',
      originName: '站内源 C',
    },
    {
      name: '山',
      kind: '诗歌',
      coverUrl: '/fixture-cover.png',
      bookUrl: '/book/4',
      origin: 'https://src-d.example',
    },
  ]
}

/** 发现视图夹具(缺省=源列表;各态经 overrides 覆盖)。 */
function fixtureExplore(overrides?: Partial<GpuExploreView>): GpuExploreView {
  const base: GpuExploreView = {
    sources: fixtureSources(),
    loading: false,
    groups: fixtureGroups(),
    active: null,
    books: [],
    page: 0,
    hasMore: false,
    busy: false,
    error: '',
    query: '',
    expanded: [],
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
  overrides?: Partial<GpuAppShellOptions> & { explore?: Partial<GpuExploreView> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  const exploreOverrides = overrides?.explore
  lastExploreView = fixtureExplore(exploreOverrides ?? undefined)
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.explore
  // 具体回调内联(卡契约:onNavigate/onHomeAction/onExploreAction)——Partial 展开会把
  // 必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    explore: fixtureExplore(exploreOverrides ?? undefined),
    version: 'v0.3.0-e2e',
    initialRoute: 'explore',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onExploreAction: (action, payload) =>
      eventLog.push({ type: 'explore-action', action, payload: payload ?? null }),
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

/** 像素采样(CSS 像素坐标;preserveDrawingBuffer:true 下 readPixels 最近一帧)。
 *  #t208b E2E 像素断言用:t208a 同根因(坐标停相对 0/被裁剪)时采样点必为纸色。 */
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
  const px = new Uint8Array(4)
  gl.readPixels(dx, dy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
  return [px[0], px[1], px[2], px[3]]
}

/** 区域墨迹计数(CSS 像素矩形;与纸色 #f8f5ee 差 > 8 计为墨迹)。
 *  #t208b E2E:t208a 同根因防线——内容列内必有墨迹、内容列外(相对 0 泄漏带)必无。
 *  口径同 run.mjs 既有 samplePixel:drawImage 到 2D canvas → getImageData(左上原点,无 GL y 翻转)。 */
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

/** 最近一次推送的发现视图(updateExplore 增量合并的基;open 时重置为夹具)。 */
let lastExploreView: GpuExploreView | null = null

/** 宿主推送视图(增量合并到上一次视图,同宿主全量推送语义;显式 null/[] 即清除)。 */
function updateExplore(view?: Partial<GpuExploreView>): void {
  const prev = lastExploreView ?? fixtureExplore()
  lastExploreView = { ...prev, ...(view ?? {}) }
  handle?.updateExplore(lastExploreView)
}

function setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore'): void {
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

// ---------- window.__EXPLORE__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateExplore,
  setRoute,
  setStatus,
  scrollTo,
  fixtureExplore,
  fixtureBooks,
  fixtureGroups,
  rendererState,
  samplePixel,
  regionInk,
  flush,
  destroy: close,
}

;(window as unknown as Record<string, unknown>).__EXPLORE__ = api
