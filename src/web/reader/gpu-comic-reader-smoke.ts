// #t213a 漫画冒烟页(卡片 /tmp/cards/t213a.md §3):window.__GPU_COMIC__ 测试 API。
// 夹具:2 张竖图(480×640)+ 1 张横图(800×480)+ 1 个必 404 的 URL(/media/does-not-exist.png)。
// 只挂载不自动操作:E2E(run.mjs 场景)驱动 open/scrollTo/gesture/pixel 等 API。

import { mountGpuComicReader } from './gpu-comic-reader'
import type { GpuComicCall, GpuComicReaderHandle } from './gpu-comic-reader'
import type { ComicQuality } from '../render/comic-scene'

interface SmokeCall {
  method: string
  params: Record<string, unknown>
}

interface SmokeEvent {
  type: string
  [key: string]: unknown
}

const FIXTURE_BOOK = { id: 'gpu-comic-smoke-book', name: '漫画冒烟', origin: 'https://smoke.example.test' }
const FIXTURE_CHAPTER = { index: 2, title: '第三章 云端漫步', url: 'https://smoke.example.test/c3' }
/** 竖图 comic-1(红)/横图 landscape(黄)/竖图 comic-2(蓝)/必 404(does-not-exist)。 */
const FIXTURE_IMAGES = [
  '/media/comic-1.png',
  '/media/landscape.png',
  '/media/comic-2.png',
  '/media/does-not-exist.png',
]

const callLog: SmokeCall[] = []
const eventLog: SmokeEvent[] = []
let hostEl: HTMLElement | null = null
let handle: GpuComicReaderHandle | null = null
let currentImages: readonly string[] = FIXTURE_IMAGES
let mountCount = 0
let backCount = 0
let ready = false
let smokeError: string | null = null

/** 假 RPC:只记录 saveProgress 等调用并 resolve undefined(漫画链路只落进度)。 */
const call: GpuComicCall = async (method, params) => {
  callLog.push({ method, params: params ?? {} })
  return undefined as never
}

const state = (): Record<string, unknown> => {
  const st = handle?.statePublic() ?? null
  return {
    ready,
    error: smokeError,
    scene: st,
    rendererStatus: st?.rendererStatus ?? null,
    webgl2: handle?.rendererState()?.webgl2 ?? null,
    rootExists: !!hostEl && hostEl.children.length > 0,
    canvasCount: document.querySelectorAll('canvas').length,
    imgCount: document.querySelectorAll('img').length,
    bodyText: (document.body.textContent ?? '').trim(),
    semanticNodeCount: document.querySelectorAll('#mo-semantic-dom [data-semantic-id]').length,
    mountCount,
  }
}

/** 语义节点观测口径(#t213b):id/label/role/focusable/checked/disabled/rect。 */
interface SmokeNode {
  id: string
  label: string
  role: string
  focusable: boolean
  checked: boolean | null
  disabled: boolean | null
  rect: { x: number; y: number; width: number; height: number } | null
}

const nodes = (): SmokeNode[] => {
  const focusable = new Set(handle?.shell.focusOrder() ?? [])
  return (handle?.shell.nodes() ?? []).map((n) => ({
    id: n.id,
    label: n.name,
    role: n.role,
    focusable: focusable.has(n.id),
    checked: n.states?.checked ?? null,
    disabled: n.states?.disabled ?? null,
    rect: n.bounds ? { x: n.bounds.x, y: n.bounds.y, width: n.bounds.width, height: n.bounds.height } : null,
  }))
}

/** 读画布单像素(默认帧缓冲,preserveDrawingBuffer 下可读);y 为逻辑 CSS px(左上原点)。 */
const pixel = (x: number, y: number): { r: number; g: number; b: number; a: number } | null => {
  const canvas = hostEl?.querySelector('canvas') as HTMLCanvasElement | null
  if (!canvas) return null
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null
  if (!gl) return null
  const dpr = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1
  const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x * dpr)))
  const py = Math.max(0, Math.min(canvas.height - 1, canvas.height - 1 - Math.round(y * dpr)))
  const buf = new Uint8Array(4)
  gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
  return { r: buf[0], g: buf[1], b: buf[2], a: buf[3] }
}

const open = async (): Promise<Record<string, unknown>> => {
  if (handle) {
    handle.destroy()
    handle = null
  }
  callLog.length = 0
  eventLog.length = 0
  backCount = 0
  if (!hostEl) hostEl = document.getElementById('gpu-comic-host')
  if (!hostEl) throw new Error('冒烟页缺少 #gpu-comic-host')
  handle = await mountGpuComicReader(hostEl, {
    call,
    book: FIXTURE_BOOK,
    chapterIndex: FIXTURE_CHAPTER.index,
    chapterTitle: FIXTURE_CHAPTER.title,
    chapterUrl: FIXTURE_CHAPTER.url,
    images: currentImages,
    title: FIXTURE_CHAPTER.title,
    settings: { comicBrightness: 100, comicContrast: 100, comicGrayscale: false, comicInkMode: false },
    onPage: (p) => eventLog.push({ type: 'page', page: p.page, total: p.total }),
    onMediaError: (info) => eventLog.push({ type: 'media-error', reason: info.reason }),
    onAdjacent: (delta) => eventLog.push({ type: 'adjacent', delta }),
    onGesture: (name) => eventLog.push({ type: 'gesture', name }),
    onBack: () => {
      backCount++
    },
    onQuality: (patch) => eventLog.push({ type: 'quality', patch }),
  })
  mountCount++
  return state()
}

const boot = async (): Promise<void> => {
  hostEl = document.getElementById('gpu-comic-host')
  try {
    await open()
  } catch (err) {
    smokeError = err instanceof Error ? err.message : String(err)
  } finally {
    ready = true
  }
}

const api = {
  get ready() {
    return ready
  },
  get error() {
    return smokeError
  },
  open,
  state,
  pixel,
  /** 壳层语义节点(与 registry/绘制同源;未挂载回 [])。 */
  nodes,
  /** 壳层当前焦点节点 id(无焦点回 null)。 */
  focus: (): string | null => handle?.shell.focus ?? null,
  /** 开/关画质面板(缺省取反);走壳层 API。 */
  openQuality: (open?: boolean): Record<string, unknown> => {
    handle?.toggleQualityPanel(open)
    return state()
  },
  /**
   * 用语义 DOM 节点的真实 rect 中心向画布派发 pointerdown/up(经 input.ts →
   * 壳层命中逻辑;不直接调方法绕过命中)。节点不存在/画布缺失回 false。
   */
  clickNode: (id: string): boolean => {
    const el = document.querySelector(`#mo-semantic-dom [data-semantic-id="${id}"]`)
    const canvas = hostEl?.querySelector('canvas')
    if (!(el instanceof HTMLElement) || !(canvas instanceof HTMLCanvasElement)) return false
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    const base = { pointerType: 'touch', bubbles: true, cancelable: true, isPrimary: true }
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: cx, clientY: cy, pointerId: 7, button: 0, buttons: 1 }))
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: cx, clientY: cy, pointerId: 7, button: -1, buttons: 0 }))
    return true
  },
  /** 返回钮被点次数(open 时清零)。 */
  backCalls: (): number => backCount,
  /** 空 images 夹具开关(等价 setImages([]));空态归壳层 t213b。 */
  empty: async (): Promise<Record<string, unknown>> => {
    currentImages = []
    return await open()
  },
  scrollTo: (page: number): Record<string, unknown> => {
    handle?.scene.scrollToPage(page)
    return state()
  },
  setQuality: (quality: Partial<ComicQuality>): Record<string, unknown> => {
    // #t213b 起走壳层:归一合并 + onQuality 回调(事件进 eventLog)。
    handle?.setQuality(quality)
    return state()
  },
  retryPage: (index: number): Record<string, unknown> => {
    handle?.scene.retryPage(index)
    return state()
  },
  retryAll: (): Record<string, unknown> => {
    handle?.scene.retryAllBroken()
    return state()
  },
  saved: (): Record<string, unknown>[] => callLog.filter((c) => c.method === 'saveProgress').map((c) => c.params),
  pending: (): boolean => handle?.statePublic().pendingSave ?? false,
  calls: (): SmokeCall[] => [...callLog],
  mountCalls: (): number => mountCount,
  events: (): SmokeEvent[] => [...eventLog],
  setImages: async (images: readonly string[]): Promise<Record<string, unknown>> => {
    currentImages = images
    return await open()
  },
  flush: async (): Promise<void> => {
    await handle?.flush()
  },
  destroy: (): Record<string, unknown> => {
    if (handle) {
      handle.destroy()
      handle = null
    }
    return state()
  },
}

;(window as unknown as Record<string, unknown>).__GPU_COMIC__ = api
void boot()