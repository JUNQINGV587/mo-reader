// #196 最小验收场景(测试专用入口:经 build:smoke 独立打包为 dist/client/render-smoke.js,
// 不进产品包;产品侧只复用 src/web/render 渲染底座)。
// 两个静态场景:shapes(基础图元)/ texture(纹理缓存 + aspect-fit),
// 由 test/e2e/run.mjs 的 renderer-* 用例经 window.__SMOKE__ 测试 API 驱动。

import { createRenderer } from './index'
import type { RenderInputEvent, RenderScene, SceneEnv } from './types'

const SHAPES_ID = 'shapes'
const TEXTURE_ID = 'texture'
const COMIC_URL = '/media/comic-1.png'

// ---------- 场景侧状态 ----------
const inputLog: Array<{ type: string; x: number; y: number; key?: string }> = []
let lastInput: { x: number; y: number } | null = null
let pulseUntil = 0
let pulseProgress = 0
const sceneMounts: Record<string, number> = { shapes: 0, texture: 0 }
const sceneUnmounts: Record<string, number> = { shapes: 0, texture: 0 }

function isPulsing(): boolean {
  return performance.now() < pulseUntil
}

function recordInput(ev: RenderInputEvent): void {
  if (ev.type === 'keydown') inputLog.push({ type: ev.type, x: ev.x, y: ev.y, key: ev.key })
  else inputLog.push({ type: ev.type, x: ev.x, y: ev.y })
  if (inputLog.length > 500) inputLog.shift()
  if (
    ev.type === 'pointerdown' ||
    ev.type === 'pointermove' ||
    ev.type === 'touchstart' ||
    ev.type === 'touchmove'
  ) {
    lastInput = { x: ev.x, y: ev.y }
  }
}

// ---------- 场景 A:基础图元 ----------
const shapesScene: RenderScene = {
  id: SHAPES_ID,
  mount() {
    sceneMounts.shapes++
  },
  unmount() {
    sceneUnmounts.shapes++
  },
  isAnimating: isPulsing,
  onInput: recordInput,
  draw(env: SceneEnv, dtMs: number) {
    const { draw, width, height } = env
    draw.rect(0, 0, width * 0.5, height, [255, 0, 0, 255])
    draw.roundRect(width * 0.55, height * 0.15, width * 0.3, height * 0.3, 24, [40, 110, 255, 255])
    draw.line(width * 0.125, height * 0.8, width * 0.875, height * 0.8, 12, [255, 200, 40, 255])
    if (isPulsing()) pulseProgress += dtMs
    // 动画点:仅 pulse 期间随 dt 位移(演示 rAF 时间差调度),静态时位置冻结。
    const dotX = width * 0.5 + Math.sin(pulseProgress / 240) * width * 0.18
    draw.rect(dotX - 14, height * 0.55 - 14, 28, 28, [255, 140, 60, 255])
    if (lastInput) draw.rect(lastInput.x - 8, lastInput.y - 8, 16, 16, [255, 255, 255, 255])
  },
}

// ---------- 场景 B:纹理缓存 ----------
const textureScene: RenderScene = {
  id: TEXTURE_ID,
  mount(env: SceneEnv) {
    sceneMounts.texture++
    env.cache
      .load('comic', COMIC_URL)
      .then((entry) => {
        if (!entry.loadError) env.requestFrame() // 纹理就绪 → 重画
      })
      .catch(() => {
        /* 加载失败:本场景无纹理可画;错误页是渲染器职责,场景不伪造内容 */
      })
  },
  unmount() {
    sceneUnmounts.texture++
  },
  draw(env: SceneEnv) {
    const { draw, width, height, cache } = env
    draw.rect(0, height - 60, width, 60, [60, 190, 90, 255])
    const entry = cache.get('comic')
    if (!entry || entry.loadError || !entry.source) return
    const tex = cache.ensureTexture(entry)
    if (!tex) return
    // 等比居中:目标区 60% 宽 × 80% 高,1280×800 下恰好 480×640 原尺寸、左上 (400,80)。
    // source 类型放宽后(图片 | 离屏 canvas)按实际类型取尺寸;本场景只加载图片。
    const src = entry.source
    const nw = src instanceof HTMLImageElement ? src.naturalWidth || 480 : src.width || 480
    const nh = src instanceof HTMLImageElement ? src.naturalHeight || 640 : src.height || 640
    const scale = Math.min((width * 0.6) / nw, (height * 0.8) / nh)
    const qw = nw * scale
    const qh = nh * scale
    draw.texturedQuad(tex, (width - qw) / 2, (height - qh) / 2, qw, qh, 1)
  },
}

// ---------- 测试 API ----------
interface SmokeState {
  status: string
  webgl2: boolean
  glLost: boolean
  contextGeneration: number
  dpr: number
  frameCount: number
  activeScene: string | null
  canvasWidth: number
  canvasHeight: number
  errorReason: string | null
  textureStats: { entries: number; uploads: number; glGeneration: number }
  sceneMounts: Record<string, number>
  sceneUnmounts: Record<string, number>
}

interface LoseContextExt {
  loseContext(): void
  restoreContext(): void
}

const hostOrNull = document.getElementById('smoke-host')
if (!hostOrNull) throw new Error('#smoke-host 缺失:render-smoke.html 结构不对')
const host: HTMLElement = hostOrNull // 非空绑定:函数声明会被提升,收窄不进其中

let ready = false
const renderer = createRenderer({
  clearColor: [15, 18, 23, 255],
  preserveDrawingBuffer: true, // 验收任意时刻 readPixels
  contextLossTimeoutMs: 1200, // 加快「恢复失败 → 错误页」验收路径
  onFirstFrame: () => {
    ready = true
  },
})
renderer.setScene(shapesScene) // 挂载前排队:首帧即画 shapes
renderer.mount(host)

function getCanvas(): HTMLCanvasElement | null {
  return host.querySelector('canvas')
}

let loseExtCache: LoseContextExt | null = null
function getLoseExt(): LoseContextExt | null {
  const gl = renderer.getGL()
  if (!gl) return null
  const ext = (gl.getExtension('WEBGL_lose_context') as LoseContextExt | null) ?? loseExtCache
  if (ext) loseExtCache = ext
  return ext
}

const smokeApi = {
  get ready(): boolean {
    return ready
  },
  state(): SmokeState {
    const rs = renderer.state()
    return {
      status: rs.status,
      webgl2: rs.webgl2,
      glLost: rs.glLost,
      contextGeneration: rs.contextGeneration,
      dpr: rs.dpr,
      frameCount: rs.frameCount,
      activeScene: rs.activeScene,
      canvasWidth: rs.canvasWidth,
      canvasHeight: rs.canvasHeight,
      errorReason: rs.errorReason,
      textureStats: renderer.textureCache.stats(),
      sceneMounts: { ...sceneMounts },
      sceneUnmounts: { ...sceneUnmounts },
    }
  },
  contextIsStable(): boolean {
    const canvas = getCanvas()
    const gl = renderer.getGL()
    if (!canvas || !gl) return false
    return canvas.getContext('webgl2') === gl
  },
  setHostSize(w: number, h: number): void {
    host.style.width = `${w}px`
    host.style.height = `${h}px`
  },
  samplePixel(x: number, y: number): number[] | null {
    const gl = renderer.getGL()
    if (!gl || gl.isContextLost()) return null
    const dpr = window.devicePixelRatio || 1
    const px = Math.max(0, Math.min(gl.drawingBufferWidth - 1, Math.round(x * dpr)))
    const py = Math.max(0, Math.min(gl.drawingBufferHeight - 1, gl.drawingBufferHeight - 1 - Math.round(y * dpr)))
    const buf = new Uint8Array(4)
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    return Array.from(buf)
  },
  inputLog(): Array<{ type: string; x: number; y: number; key?: string }> {
    return inputLog.map((e) => ({ ...e }))
  },
  dtSamples(): number[] {
    return renderer.dtSamples()
  },
  switchScene(id: string): void {
    renderer.setScene(id === TEXTURE_ID ? textureScene : shapesScene)
  },
  pulse(ms: number): void {
    pulseUntil = performance.now() + ms
    renderer.requestFrame()
  },
  requestFrame(): void {
    renderer.requestFrame()
  },
  loseContext(): boolean {
    const ext = getLoseExt()
    if (!ext) return false
    ext.loseContext()
    return true
  },
  restoreContext(): boolean {
    const ext = getLoseExt()
    if (!ext) return false
    ext.restoreContext()
    return true
  },
  destroy(): void {
    renderer.destroy()
  },
}

declare global {
  interface Window {
    __SMOKE__: typeof smokeApi
  }
}

window.__SMOKE__ = smokeApi
