// #t211e GPU 存储页(storage)场景冒烟页入口:window.__STORAGE__ API + 存储夹具。
// 仅供 test/e2e/host/gpu-storage-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §5):默认全量 usage(total 12345678/42 文件;text 3456789/17;
// media 7890123/35 章 4 本;exports 1000000/6;quota settings 2GB;books 3 本含 1 pinned
// 与 1 空名 fallback)、exportFiles 3 个(普通可删/不可删+reason「正在导出」/0 时间戳)、
// quotaDraft=2。变体经 open/updateStorage/setVariant 覆盖(空态/loading/错误/警告/
// 各确认态/保存态/超长/0 字节);动作回显 events()(宿主回写=updateStorage 推送)。
// 注:卡 §5 夹具同时要求「quota settings 2GB」与「warning 触发(media/quota>=0.8)」,
// 两者数值互斥(7890123/2GB≈0.4%),故缺省夹具不触发警告,警告态由 setVariant('warning')
// 提供(quota 缩到 8MB,7890123/8388608≈94%)。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import {
  buildStorageView,
  type GpuStorageView,
  type StorageViewInput,
} from './gpu-storage-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-storage-host')
if (!hostEl) throw new Error('gpu-storage-smoke: 缺少 #gpu-storage-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

const fixtureHome = (): GpuHomeView => ({
  phase: 'ready',
  todayLabel: '12 月 25 日 · 周五',
  greeting: '晚上好',
  readPrompt: '今晚读点什么',
  continueBook: null,
  updates: [],
  shelfCount: 7,
  stats: null,
  links: { rssUnread: 4, notesCount: 0, sourcesCount: 5 },
})

/** 确定性 mtime:本地 2026-12-24 21:15 → formatExportTime 恒「12-24 21:15」(同时区生成)。 */
function exportTimeMs(): number {
  return new Date(2026, 11, 24, 21, 15).getTime()
}

/** 缺省全量夹具(卡 §5 数值;books 3 本:b-1 pinned、b-3 空名 fallback(未命名))。 */
function fixtureStorageInput(): StorageViewInput {
  return {
    busy: false,
    message: '',
    quotaDraft: 2,
    usage: {
      total: { bytes: 12345678, files: 42 },
      text: { bytes: 3456789, files: 17 },
      media: { bytes: 7890123, entries: 35, books: 4 },
      exports: { bytes: 1000000, files: 6 },
      quota: { source: 'settings', settingsBytes: 2 * 1024 ** 3, bytes: 2 * 1024 ** 3 },
      books: [
        { bookId: 'bk-1', name: '测试书目 1', pinned: true, textBytes: 1200000, textCount: 12, mediaBytes: 2400000, mediaCount: 8 },
        { bookId: 'bk-2', name: '测试书目 2', pinned: false, textBytes: 2256789, textCount: 5, mediaBytes: 5490123, mediaCount: 27 },
        { bookId: 'bk-3', name: '', pinned: false, textBytes: 0, textCount: 0, mediaBytes: 0, mediaCount: 0 },
      ],
    },
    exportFiles: [
      { name: 'export-a.md', displayName: '导出 A.md', size: 400000, mtimeMs: exportTimeMs(), deletable: true, reason: '' },
      { name: 'export-b.md', displayName: '导出 B.md', size: 500000, mtimeMs: exportTimeMs(), deletable: false, reason: '正在导出' },
      { name: 'export-c.md', displayName: '导出 C.md', size: 100000, mtimeMs: 0, deletable: true, reason: '' },
    ],
  }
}

/** 变体表(卡 §5:空态/loading/错误/警告/各确认态/保存态/超长/0 字节)。 */
const STORAGE_VARIANTS: Record<string, Partial<StorageViewInput>> = {
  default: {},
  empty: { usage: null, exportFiles: [], quotaDraft: 0 },
  loading: { busy: true, usage: null },
  error: { message: '统计失败：网络错误' },
  // media/quota>=0.8 → quota-warning「媒体缓存已用 94%,接近配额,建议按书清理」。
  // usage 整对象替换会丢 media/total/books,故给全量 usage 仅缩 quota 到 8MB:7890123/8388608≈94%。
  warning: {
    usage: {
      total: { bytes: 12345678, files: 42 },
      text: { bytes: 3456789, files: 17 },
      media: { bytes: 7890123, entries: 35, books: 4 },
      exports: { bytes: 1000000, files: 6 },
      quota: { source: 'settings', settingsBytes: 8 * 1024 * 1024, bytes: 8 * 1024 * 1024 },
      books: [
        { bookId: 'bk-1', name: '测试书目 1', pinned: true, textBytes: 1200000, textCount: 12, mediaBytes: 2400000, mediaCount: 8 },
        { bookId: 'bk-2', name: '测试书目 2', pinned: false, textBytes: 2256789, textCount: 5, mediaBytes: 5490123, mediaCount: 27 },
        { bookId: 'bk-3', name: '', pinned: false, textBytes: 0, textCount: 0, mediaBytes: 0, mediaCount: 0 },
      ],
    },
  },
  'confirm-delete': { deleteTarget: 'export-a.md' },
  deleting: { deleteTarget: 'export-a.md', deleting: 'export-a.md' },
  'confirm-book': { clearBook: 'bk-2' },
  clearing: { clearBook: 'bk-2', clearing: 'bk-2' },
  'caches-open': { clearAllCachesOpen: true },
  'caches-busy': { clearAllCachesOpen: true, clearAllCachesBusy: true },
  'media-open': { clearAllOpen: true },
  'media-busy': { clearAllOpen: true, clearAllBusy: true },
  'quota-saving': { quotaSaving: true },
  long: {
    usage: {
      total: { bytes: 12345678, files: 42 },
      text: { bytes: 3456789, files: 17 },
      media: { bytes: 7890123, entries: 35, books: 4 },
      exports: { bytes: 1000000, files: 6 },
      quota: { source: 'settings', settingsBytes: 2 * 1024 ** 3, bytes: 2 * 1024 ** 3 },
      books: [
        { bookId: 'bk-long', name: '测试超长书名-'.repeat(20), pinned: false, textBytes: 1200000, textCount: 12, mediaBytes: 2400000, mediaCount: 8 },
      ],
    },
    exportFiles: [
      { name: 'export-超长文件名测试-'.repeat(10) + '.md', displayName: '导出-超长文件名测试-'.repeat(10) + '.md', size: 400000, mtimeMs: exportTimeMs(), deletable: true, reason: '' },
    ],
  },
  zero: {
    quotaDraft: 0,
    usage: {
      total: { bytes: 0, files: 0 },
      text: { bytes: 0, files: 0 },
      media: { bytes: 0, entries: 0, books: 0 },
      exports: { bytes: 0, files: 0 },
      quota: { source: 'env', settingsBytes: 0, bytes: 0 },
      books: [],
    },
    exportFiles: [
      { name: 'zero.md', displayName: 'zero.md', size: 0, mtimeMs: 0, deletable: true, reason: '' },
    ],
  },
}

// ---------- 事件记录 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null
/** 最近一次推送的原始输入(updateStorage/setVariant 增量合并的基;open 时重置为夹具)。 */
let lastStorageInput: StorageViewInput | null = null

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuAppShellOptions> & { storage?: Partial<StorageViewInput> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  const storageOverrides = overrides?.storage
  lastStorageInput = { ...fixtureStorageInput(), ...(storageOverrides ?? {}) }
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.storage
  // 具体回调内联(卡契约:onNavigate/onStorageAction)——Partial 展开会把
  // 必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    storage: buildStorageView(lastStorageInput),
    version: 'v0.3.0-e2e',
    initialRoute: 'storage',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    // 动作回显 {type:'storage-action', action, payload}(payload JSON 或 null)。
    onStorageAction: (action, payload) =>
      eventLog.push({ type: 'storage-action', action, payload: payload ?? null }),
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

/** 一层深合并(补丁只改点名键;数组整体替换;显式 null 即清除;undefined 跳过)。 */
function mergeStoragePatch(prev: StorageViewInput, patch: Partial<StorageViewInput>): StorageViewInput {
  const isObj = (v: unknown): v is Record<string, unknown> =>
    v != null && typeof v === 'object' && !Array.isArray(v)
  const out: Record<string, unknown> = { ...(prev as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === undefined) continue
    out[k] = isObj(out[k]) && isObj(v)
      ? { ...(out[k] as Record<string, unknown>), ...(v as Record<string, unknown>) }
      : v
  }
  return out as StorageViewInput
}

/** 宿主推送视图(增量合并到上一次原始输入;经 buildStorageView 归一后推给壳)。 */
function updateStorage(view?: Partial<StorageViewInput>): void {
  const prev = lastStorageInput ?? fixtureStorageInput()
  lastStorageInput = mergeStoragePatch(prev, view ?? {})
  handle?.updateStorage(buildStorageView(lastStorageInput))
}

/** 变体切换(在缺省夹具上整表替换:先回夹具再合并变体补丁)。 */
function setVariant(name: string): void {
  const patch = STORAGE_VARIANTS[name]
  if (!patch) throw new Error(`未知变体 ${name}(可用:${Object.keys(STORAGE_VARIANTS).join(', ')})`)
  lastStorageInput = { ...fixtureStorageInput(), ...patch }
  handle?.updateStorage(buildStorageView(lastStorageInput))
}

/** 已挂载原生字段 id 清单(读真实 DOM data-native-field)。 */
function nativeFieldIds(): string[] {
  if (!handle) return []
  return Array.from(handle.root.querySelectorAll('[data-native-field]'))
    .map((e) => e.getAttribute('data-native-field') ?? '')
}

/** 原生字段镜像值(同 handle.getShelfFieldValue)。 */
function toolFieldValue(fieldId: string): string {
  return handle ? handle.getShelfFieldValue(fieldId) : ''
}

/** 设置原生字段值并派发事件(默认 input;镜像由 onNativeFieldEvent 同步)。 */
function setFieldInput(fieldId: string, value: string, eventName = 'input'): void {
  const el = handle?.root.querySelector(`[data-native-field="${fieldId}"]`)
  if (!el) throw new Error(`原生字段 ${fieldId} 未挂载`)
  ;(el as HTMLInputElement).value = value
  el.dispatchEvent(new Event(eventName, { bubbles: true }))
}

function setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile' | 'storage'): void {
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

// ---------- window.__STORAGE__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateStorage,
  setVariant,
  setRoute,
  setStatus,
  scrollTo,
  fixtureStorageInput,
  STORAGE_VARIANTS,
  nativeFieldIds,
  toolFieldValue,
  setFieldInput,
  rendererState,
  samplePixel,
  regionInk,
  flush,
  destroy: close,
}

;(window as unknown as Record<string, unknown>).__STORAGE__ = api