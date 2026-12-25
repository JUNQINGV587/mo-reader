// #t209a GPU 书源列表冒烟页入口:window.__SOURCES__ API + 书源夹具。
// 仅供 test/e2e/host/gpu-sources-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §测试):默认列表 5 源(分组/类型/发现/需登录/Cookie/禁用/已选)、
// 已选批量条、结构检查报告、在线检查报告、空态、分组管理器打开、筛选/排序状态。
// 变体经 open/updateSources 覆盖;动作回显 events()(宿主回写=updateSources 推送)。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import type { GpuDictView, GpuSourcesView } from './gpu-sources-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-sources-host')
if (!hostEl) throw new Error('gpu-sources-smoke: 缺少 #gpu-sources-host')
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
  links: { rssUnread: 0, notesCount: 0, sourcesCount: 5 },
})

/** 书源行夹具(5 源:分组×2/类型/发现/需登录/Cookie/禁用/未分组)。 */
function fixtureRows(): Array<Record<string, unknown>> {
  return [
    { id: 'src-a', name: '站内源 A', url: 'https://src-a.example', group: '科幻', typeName: '小说', hasExplore: true, enabled: true },
    { id: 'src-b', name: '站内源 B', url: 'https://src-b.example', group: '科幻', needsLogin: true, enabled: false },
    { id: 'src-c', name: '站内源 C', url: 'https://src-c.example', group: '文学', typeName: '诗歌', cookie: true, enabled: true },
    { id: 'src-d', name: '站内源 D', url: 'https://src-d.example', hasExplore: true, selected: true, enabled: true },
    { id: 'src-e', name: '站内源 E', url: 'https://src-e.example', selected: true, enabled: true },
  ]
}

/** 书源视图夹具(缺省=默认列表;各态经 overrides 覆盖)。 */
function fixtureSources(overrides?: Partial<GpuSourcesView>): GpuSourcesView {
  const base: GpuSourcesView = {
    tab: 'sources',
    sourcesCount: 5,
    enabledCount: 4,
    filteredCount: 5,
    dictCount: 3,
    filter: '',
    groupFilter: '',
    domainFilter: '',
    sort: 'name',
    loginFilter: 'all',
    exploreOnly: false,
    groups: ['科幻', '文学'],
    domains: ['src-a.example', 'src-b.example', 'src-c.example', 'src-d.example', 'src-e.example'],
    rows: fixtureRows(),
    page: 1,
    pageCount: 1,
    selectedCount: 0,
    allPageSelected: false,
    onlineCheckScope: '本页 5 个',
    onlineCheckBusy: false,
    onlineCheckTargetsCount: 5,
    message: '',
    checkReport: null,
    onlineCheckReport: null,
    groupManager: null,
    moreOpen: false,
    busy: false,
  }
  return { ...base, ...(overrides ?? {}) }
}

/** #t209c 字典视图夹具(缺省=3 规则/启用 2/试查 query 态;各态经 overrides 覆盖)。
 *  状态机支持:规则列表、开关、上移/下移、编辑、导入(text/file)、试查结果(ok/err)、
 *  编辑器开/字段改/保存/取消、导出 message、删除;动作经 onSourcesAction 回显 events()。 */
function fixtureDict(overrides?: Partial<GpuDictView>): GpuDictView {
  const base: GpuDictView = {
    rules: [
      { id: 'd1', name: '站内典 A', group: '科幻', url: 'https://dict-a.example/{{key}}', rule: 'class.a@text', header: '{}', enabled: true },
      { id: 'd2', name: '站内典 B', group: '文学', url: 'https://dict-b.example/{{key}}', rule: 'class.b@text', enabled: false },
      { id: 'd3', name: '', url: 'https://dict-c.example/{{key}}', rule: 'class.c@text', enabled: true },
    ],
    enabledCount: 2,
    message: '',
    importText: '',
    importEnabled: true,
    query: '',
    trialBusy: false,
    lookupDisabled: false,
    results: [],
    activeTab: '',
    activeResult: null,
    editing: null,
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

/** #t209b 文件选择夹具:点击「选择文件」/「选二维码图片」时 onPickFile 返回此 File(模拟用户选择)。
 *  text=UTF-8 文本内容(JSON 导入);dataUrl=base64 数据 URL(图片,二维码解码用);二选一。 */
export interface PickFileSpec {
  name: string
  text?: string
  type?: string
  dataUrl?: string
}
let pickFileSpec: PickFileSpec | null = null

/** #t209b 注入下一次文件选择结果(null=取消/无文件);在 open 或点击前调用。 */
function setPickFile(spec: PickFileSpec | null): void {
  pickFileSpec = spec
}

/** 按夹具 spec 构造 File(text 按 UTF-8;dataUrl 解 base64 为字节;E2E 经 page.evaluate 传 JSON-serializable spec)。 */
function buildPickFile(): File | null {
  if (!pickFileSpec) return null
  const { name, text, type, dataUrl } = pickFileSpec
  if (dataUrl) {
    const comma = dataUrl.indexOf(',')
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new File([bytes], name, { type: type ?? 'image/png' })
  }
  return new File([text ?? ''], name, { type: type ?? 'application/json' })
}

/** #t209b E2E 探针:验证夹具 File 是否就绪(构造但不消费 spec;供选图前置断言)。 */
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
  overrides?: Partial<GpuAppShellOptions> & { sources?: Partial<GpuSourcesView> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  pickFileSpec = null
  const sourcesOverrides = overrides?.sources
  lastSourcesView = fixtureSources(sourcesOverrides ?? undefined)
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.sources
  // 具体回调内联(卡契约:onNavigate/onSourcesAction)——Partial 展开会把
  // 必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    sources: fixtureSources(sourcesOverrides ?? undefined),
    version: 'v0.3.0-e2e',
    initialRoute: 'sources',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onSourcesAction: (action, payload) =>
      eventLog.push({ type: 'sources-action', action, payload: payload ?? null }),
    // #t209b 文件选择缝:点击「选择文件」/「选二维码图片」时返回夹具 File(模拟用户选择)。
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
  const px = new Uint8Array(4)
  gl.readPixels(dx, dy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
  return [px[0], px[1], px[2], px[3]]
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

/** 最近一次推送的书源视图(updateSources 增量合并的基;open 时重置为夹具)。 */
let lastSourcesView: GpuSourcesView | null = null

/** 宿主推送视图(增量合并到上一次视图,同宿主全量推送语义;显式 null 即清除)。 */
function updateSources(view?: Partial<GpuSourcesView>): void {
  const prev = lastSourcesView ?? fixtureSources()
  lastSourcesView = { ...prev, ...(view ?? {}) }
  handle?.updateSources(lastSourcesView)
}

function setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources'): void {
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

// ---------- window.__SOURCES__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateSources,
  setRoute,
  setStatus,
  scrollTo,
  setPickFile,
  probePickFile,
  fixtureSources,
  fixtureRows,
  fixtureDict,
  rendererState,
  samplePixel,
  regionInk,
  flush,
  destroy: close,
}

;(window as unknown as Record<string, unknown>).__SOURCES__ = api