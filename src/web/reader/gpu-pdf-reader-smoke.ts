// #194 t214a PDF 冒烟页:window.__GPU_PDF__ 测试 API。
// 夹具:3 页 PDF(run.mjs 场景内生成,含 1 横 2 竖)+ 必 404 一次后恢复的 /missing.pdf。
// 只挂载不自动操作:E2E(run.mjs 场景)驱动 open/setPage/setZoom/pixel 等 API。

import { mountGpuPdfReader } from './gpu-pdf-reader'
import type { GpuPdfCall, GpuPdfReaderHandle } from './gpu-pdf-reader'

interface SmokeCall {
  method: string
  params: Record<string, unknown>
}

interface SmokeEvent {
  type: string
  [key: string]: unknown
}

const FIXTURE_BOOK = { id: 'gpu-pdf-smoke-book', name: 'PDF冒烟', origin: 'https://smoke.example.test' }
const FIXTURE_SRC = '/fixture.pdf'

const callLog: SmokeCall[] = []
const eventLog: SmokeEvent[] = []
let hostEl: HTMLElement | null = null
let handle: GpuPdfReaderHandle | null = null
let currentSrc = FIXTURE_SRC
let mountCount = 0
let ready = false
let smokeError: string | null = null
// t214b:壳层回调计数(E2E 用真实点击/键盘驱动后核对)。
let backCalls = 0
let switchCalls = 0

/** 假 RPC:只记录 saveProgress 等调用并 resolve undefined(PDF 链路只落进度)。 */
const call: GpuPdfCall = async (method, params) => {
  callLog.push({ method, params: params ?? {} })
  return undefined as never
}

/** worker 工厂:E2E 服务器直接供 pdfjs worker(ESM module worker)。 */
const createWorker = (): Worker => new Worker('/pdf.worker.min.mjs', { type: 'module' })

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
    inputCount: document.querySelectorAll('input').length,
    // #t214b: body 文本度量排除原生字段层(卡片 L26 原生跳页字段必带的 <style>
    // 焦点环样式);其余 UI 仍 canvas-only,bodyText==='' 断言口径不变。
    bodyText: (() => {
      const b = document.body.cloneNode(true) as HTMLElement;
      b.querySelectorAll('[data-native-input-layer]').forEach((n) => n.remove());
      return (b.textContent ?? '').trim();
    })(),
    semanticNodeCount: document.querySelectorAll('#mo-semantic-dom [data-semantic-id]').length,
    mountCount,
    // t214b 壳层观测:焦点/行数/跳页字段值/原生字段数/回调计数。
    focus: st?.focus ?? null,
    rows: st?.rows ?? 0,
    pageInput: st?.pageInput ?? null,
    nativeFieldCount: document.querySelectorAll('[data-native-field]').length,
    backCalls,
    switchCalls,
  }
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

const open = async (src?: string): Promise<Record<string, unknown>> => {
  if (handle) {
    handle.destroy()
    handle = null
  }
  callLog.length = 0
  eventLog.length = 0
  if (src !== undefined) currentSrc = src
  if (!hostEl) hostEl = document.getElementById('gpu-pdf-host')
  if (!hostEl) throw new Error('冒烟页缺少 #gpu-pdf-host')
  backCalls = 0
  switchCalls = 0
  handle = await mountGpuPdfReader(hostEl, {
    call,
    createWorker,
    book: FIXTURE_BOOK,
    src: currentSrc,
    onPage: (p) => eventLog.push({ type: 'page', page: p.page, total: p.total, zoom: p.zoom, fitWidth: p.fitWidth }),
    onError: (message) => eventLog.push({ type: 'error', message }),
    onBack: () => {
      backCalls += 1
    },
    onSwitchText: () => {
      switchCalls += 1
    },
  })
  mountCount++
  return state()
}

const boot = async (): Promise<void> => {
  hostEl = document.getElementById('gpu-pdf-host')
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
  /** 原始场景句柄(冒烟页调试用;E2E 一般走 state())。 */
  get scene() {
    return handle?.scene ?? null
  },
  /** 原始挂载句柄(冒烟页调试用)。 */
  get handle() {
    return handle
  },
  open,
  state,
  pixel,
  /** 切页(命令式;页号越界由 scene 夹取)。 */
  setPage: (page: number): Record<string, unknown> => {
    handle?.scene.setPage(page)
    return state()
  },
  stepPage: (delta: number): Record<string, unknown> => {
    handle?.scene.stepPage(delta)
    return state()
  },
  /** 设缩放(50..300 夹取;退出适应宽度)。 */
  setZoom: (zoom: number): Record<string, unknown> => {
    handle?.scene.setZoom(zoom)
    return state()
  },
  stepZoom: (delta: number): Record<string, unknown> => {
    handle?.scene.stepZoom(delta)
    return state()
  },
  toggleFitWidth: (): Record<string, unknown> => {
    handle?.scene.toggleFitWidth()
    return state()
  },
  retry: (): Record<string, unknown> => {
    handle?.scene.retry()
    return state()
  },
  saved: (): Record<string, unknown>[] => callLog.filter((c) => c.method === 'saveProgress').map((c) => c.params),
  pending: (): boolean => handle?.statePublic().pendingSave ?? false,
  calls: (): SmokeCall[] => [...callLog],
  mountCalls: (): number => mountCount,
  events: (): SmokeEvent[] => [...eventLog],
  flush: (): void => {
    handle?.flush()
  },
  destroy: (): Record<string, unknown> => {
    if (handle) {
      handle.destroy()
      handle = null
    }
    return state()
  },
}

;(window as unknown as Record<string, unknown>).__GPU_PDF__ = api
void boot()
