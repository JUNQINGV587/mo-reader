// 共享 WebGL2 渲染器(唯一共享渲染层):单画布、单 WebGL2 上下文,场景在其中切换。
// 严格支持面(ADR-0002):无 WebGL2 或上下文恢复失败 → 明确错误页;
// 不做 DOM 内容回退、不切 Canvas2D、不设第二绘制路径。术语见同目录 GLOSSARY.md。

import { attachInput } from './input'
import { createGLLayer, probeWebGL2, type GLLayer } from './gl'
import { clearErrorPage, showErrorPage } from './error-page'
import { FrameScheduler } from './scheduler'
import { Primitives } from './primitives'
import { TextureCache } from './texture-cache'
import type {
  RenderErrorReason,
  RenderScene,
  RendererState,
  RendererStatus,
  RGBA,
  SceneEnv,
} from './types'

/** 探测 canvas 某方向可用的最大像素(超限画布会被浏览器作废成空白,如 iOS Safari 4096/8192 上限)。 */
function canvasDimUsable(dim: number, horizontal: boolean): boolean {
  try {
    const probe = document.createElement('canvas')
    probe.width = horizontal ? dim : 16
    probe.height = horizontal ? 16 : dim
    const ctx = probe.getContext('2d')
    if (!ctx) return false
    ctx.fillStyle = '#ff0000'
    ctx.fillRect(0, 0, 1, 1)
    const d = ctx.getImageData(0, 0, 1, 1).data
    probe.width = 0
    probe.height = 0
    return d[3] === 255 && d[0] === 255
  } catch {
    return false
  }
}

/** 贴图图集同时受 GL 纹理上限与 canvas 尺寸上限约束:取两者较小值。 */
function probeMaxCanvasDim(): number {
  for (const dim of [8192, 4096, 2048, 1024]) {
    if (canvasDimUsable(dim, true) && canvasDimUsable(dim, false)) return dim
  }
  return 1024
}

export interface RendererOptions {
  /** 清屏色(RGBA 0..255),默认近黑。 */
  clearColor?: RGBA
  /** 冒烟/测试场景需任意时刻 readPixels;产品默认 false。 */
  preserveDrawingBuffer?: boolean
  /** 上下文丢失后的恢复超时(ms),超时 → 错误页。默认 8000。 */
  contextLossTimeoutMs?: number
  /** 首帧完成(或错误页就绪)后回调一次——测试就绪信号。 */
  onFirstFrame?: () => void
  /** 图片地址解析钩子(跨源封面经宿主代取,见 TextureCacheOptions.resolveSrc)。 */
  resolveImageSrc?(url: string): Promise<string | null>
}

export interface SharedRenderer {
  mount(host: HTMLElement): void
  /** 切换场景:卸载旧场景、挂载新场景并请求重画;挂载前调用则排队,挂载时生效。 */
  setScene(scene: RenderScene | null): void
  /** 请求重画一帧(输入、异步资源就绪后调用);非 ready 状态忽略。 */
  requestFrame(): void
  state(): RendererState
  /** 当前 WebGL2 上下文对象(从未取得为 null);丢失/恢复期间对象延续,用 isContextLost() 查态。 */
  getGL(): WebGL2RenderingContext | null
  /** 最近帧的 rAF 时间差样本(ms,环形保留)。 */
  dtSamples(): number[]
  destroy(): void
  readonly textureCache: TextureCache
}

const DEFAULT_CLEAR: RGBA = [15, 18, 23, 255]
const DT_RING_SIZE = 64
const DEFAULT_LOSS_TIMEOUT_MS = 8000

class SharedRendererImpl implements SharedRenderer {
  private options: RendererOptions
  private host: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private gl: WebGL2RenderingContext | null = null
  private layer: GLLayer | null = null
  private prim: Primitives | null = null
  private cache: TextureCache
  private scheduler: FrameScheduler
  private detachInput: (() => void) | null = null
  private resizeObserver: ResizeObserver | null = null
  private dprQuery: MediaQueryList | null = null
  private dprHandler: (() => void) | null = null
  private lossTimer: ReturnType<typeof setTimeout> | null = null

  private status: RendererStatus = 'idle'
  private webgl2 = false
  private glLost = false
  private contextGeneration = 0
  private errorReason: RenderErrorReason | null = null
  private activeScene: RenderScene | null = null
  private pendingScene: RenderScene | null = null
  private logicalWidth = 0
  private logicalHeight = 0
  private dpr = 1
  /** 图集最大边:GL MAX_TEXTURE_SIZE 与 canvas 可用上限的较小值(手机常 4096/8192)。 */
  private maxTextureSize = 8192
  private firstFrameDone = false
  private dtRing: number[] = []

  constructor(options: RendererOptions = {}) {
    this.options = options
    this.cache = new TextureCache(() => (this.glLost ? null : this.gl), {
      resolveSrc: options.resolveImageSrc,
    })
    this.scheduler = new FrameScheduler({
      requestFrame: (cb) => requestAnimationFrame(cb),
      cancelFrame: (handle) => cancelAnimationFrame(handle),
    })
    this.scheduler.configure({
      isAnimating: () =>
        this.status === 'ready' && !this.glLost && (this.activeScene?.isAnimating?.() ?? false),
      onFrame: (dt) => this.renderFrame(dt),
    })
  }

  get textureCache(): TextureCache {
    return this.cache
  }

  mount(host: HTMLElement): void {
    if (this.host) throw new Error('渲染器已挂载(单画布/单上下文:一个渲染器只 mount 一次)')
    this.host = host
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none;touch-action:none;'
    canvas.tabIndex = 0 // 键盘可达:点击聚焦后 keydown 落到画布
    host.appendChild(canvas)
    this.canvas = canvas

    const gl = probeWebGL2(canvas, { preserveDrawingBuffer: this.options.preserveDrawingBuffer })
    if (!gl) {
      // 严格支持面:无 WebGL2 → 错误页;不留画布、不排帧、无任何回退渲染面。
      canvas.remove()
      this.canvas = null
      this.status = 'no-webgl2'
      this.errorReason = 'webgl2-unavailable'
      showErrorPage(host, 'webgl2-unavailable')
      this.options.onFirstFrame?.()
      return
    }

    this.gl = gl
    this.webgl2 = true
    this.contextGeneration = 1
    try {
      const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE)
      const glMax = typeof maxTex === 'number' && Number.isFinite(maxTex) && maxTex > 0 ? maxTex : 8192
      this.maxTextureSize = Math.min(glMax, probeMaxCanvasDim())
    } catch {
      // 查询失败按默认 8192
    }
    try {
      this.layer = createGLLayer(gl)
      this.prim = new Primitives(this.layer)
    } catch (err) {
      // 上下文取得但程序构建失败:等同不可恢复 → 错误页(不降级)。
      console.error('[render] GL 层构建失败:', err)
      canvas.remove()
      this.canvas = null
      this.gl = null
      this.status = 'unrecoverable'
      this.errorReason = 'context-lost-unrecoverable'
      showErrorPage(host, 'context-lost-unrecoverable')
      this.options.onFirstFrame?.()
      return
    }

    this.status = 'ready'
    this.wireContextLoss()
    this.wireDpi()
    this.detachInput = attachInput({
      canvas,
      logicalSize: () => ({ width: this.logicalWidth, height: this.logicalHeight }),
      onInput: (ev) => {
        this.activeScene?.onInput?.(ev)
        this.requestFrame() // 有输入 → 重画一帧(之后若无动画/请求仍自停)
      },
      onInputPrevent: (ev) => this.activeScene?.onInputPrevent?.(ev) ?? false,
    })
    this.syncSize()
    // 挂载前排队的场景在此生效:保证首帧就画真实内容。
    if (this.pendingScene) {
      const queued = this.pendingScene
      this.pendingScene = null
      this.activateScene(queued)
    }
    this.scheduler.requestFrame()
  }

  setScene(scene: RenderScene | null): void {
    if (this.status === 'no-webgl2' || this.status === 'unrecoverable' || this.status === 'destroyed') return
    if (this.status === 'idle') {
      this.pendingScene = scene // 挂载前排队
      return
    }
    this.activateScene(scene)
  }

  requestFrame(): void {
    if (this.status !== 'ready' || this.glLost) return
    this.scheduler.requestFrame()
  }

  state(): RendererState {
    return {
      status: this.status,
      webgl2: this.webgl2,
      glLost: this.glLost,
      contextGeneration: this.contextGeneration,
      dpr: this.dpr,
      frameCount: this.scheduler.frameCount,
      activeScene: this.activeScene ? this.activeScene.id : null,
      canvasWidth: this.canvas ? this.canvas.width : 0,
      canvasHeight: this.canvas ? this.canvas.height : 0,
      errorReason: this.errorReason,
    }
  }

  getGL(): WebGL2RenderingContext | null {
    return this.gl
  }

  dtSamples(): number[] {
    return [...this.dtRing]
  }

  destroy(): void {
    if (this.status === 'destroyed') return
    this.status = 'destroyed'
    this.scheduler.stop()
    if (this.lossTimer !== null) {
      clearTimeout(this.lossTimer)
      this.lossTimer = null
    }
    if (this.detachInput) {
      this.detachInput()
      this.detachInput = null
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = null
    }
    this.clearDprQuery()
    const canvas = this.canvas
    if (canvas) {
      canvas.removeEventListener('webglcontextlost', this.onContextLost)
      canvas.removeEventListener('webglcontextrestored', this.onContextRestored)
      canvas.remove()
      this.canvas = null
    }
    this.activeScene?.unmount?.()
    this.activeScene = null
    this.pendingScene = null
    this.cache.dispose()
    if (this.host) clearErrorPage(this.host)
    this.gl = null
    this.layer = null
    this.prim = null
  }

  // ---------- 内部 ----------

  private activateScene(scene: RenderScene | null): void {
    const previous = this.activeScene
    if (previous === scene) return
    if (previous) previous.unmount?.()
    this.activeScene = scene
    if (scene && this.prim) {
      const env = this.makeEnv()
      const result = scene.mount?.(env)
      if (result instanceof Promise) {
        result
          .then(() => this.requestFrame()) // 异步资源就绪 → 重画
          .catch((err) => console.error('[render] 场景挂载失败:', err))
      }
    }
    this.scheduler.requestFrame()
  }

  private makeEnv(): SceneEnv {
    return {
      width: this.logicalWidth,
      height: this.logicalHeight,
      dpr: this.dpr,
      maxTextureSize: this.maxTextureSize,
      draw: this.prim as Primitives, // 调用方保证 ready 态非空
      cache: this.cache,
      requestFrame: () => this.requestFrame(),
    }
  }

  private renderFrame(dt: number): void {
    const gl = this.gl
    const prim = this.prim
    if (!gl || !prim || this.glLost) return
    this.dtRing.push(dt)
    if (this.dtRing.length > DT_RING_SIZE) this.dtRing.shift()
    const clear = this.options.clearColor ?? DEFAULT_CLEAR
    gl.clearColor(clear[0] / 255, clear[1] / 255, clear[2] / 255, clear[3] / 255)
    gl.clear(gl.COLOR_BUFFER_BIT)
    prim.beginFrame(this.logicalWidth, this.logicalHeight, this.dpr)
    this.activeScene?.draw(this.makeEnv(), dt)
    if (!this.firstFrameDone) {
      this.firstFrameDone = true
      this.options.onFirstFrame?.()
    }
  }

  private wireContextLoss(): void {
    this.canvas?.addEventListener('webglcontextlost', this.onContextLost)
    this.canvas?.addEventListener('webglcontextrestored', this.onContextRestored)
  }

  private onContextLost = (event: Event): void => {
    // preventDefault 是浏览器允许随后派发 restored 的前提。
    event.preventDefault()
    if (this.status === 'destroyed') return
    this.glLost = true
    this.status = 'context-lost'
    this.scheduler.stop()
    this.cache.invalidateGL() // GL 句柄作废,图像源保留
    if (this.lossTimer !== null) clearTimeout(this.lossTimer)
    this.lossTimer = setTimeout(() => {
      this.lossTimer = null
      if (!this.glLost || this.status === 'destroyed') return
      // 恢复失败:错误页,不回落、不降级。
      this.status = 'unrecoverable'
      this.errorReason = 'context-lost-unrecoverable'
      this.detachUiForErrorPage()
    }, this.options.contextLossTimeoutMs ?? DEFAULT_LOSS_TIMEOUT_MS)
  }

  private onContextRestored = (): void => {
    if (this.status === 'destroyed' || this.status === 'unrecoverable' || this.status === 'no-webgl2') return
    if (this.lossTimer !== null) {
      clearTimeout(this.lossTimer)
      this.lossTimer = null
    }
    const gl = this.gl
    if (!gl) return
    this.glLost = false
    try {
      // 同一画布、同一上下文对象:程序层整层重建,纹理缓存懒重传。
      this.layer = createGLLayer(gl)
      this.prim = new Primitives(this.layer)
    } catch (err) {
      console.error('[render] 恢复后 GL 层重建失败:', err)
      this.status = 'unrecoverable'
      this.errorReason = 'context-lost-unrecoverable'
      this.detachUiForErrorPage()
      return
    }
    this.status = 'ready'
    this.contextGeneration++
    this.syncSize(true) // 恢复后 GL 状态全默认:强制重设 viewport 并重画
    this.scheduler.requestFrame() // 场景重画 → 回到当前场景
  }

  private detachUiForErrorPage(): void {
    this.scheduler.stop()
    if (this.detachInput) {
      this.detachInput()
      this.detachInput = null
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
      this.resizeObserver = null
    }
    this.clearDprQuery()
    if (this.canvas) {
      this.canvas.remove()
      this.canvas = null
    }
    if (this.host) showErrorPage(this.host, this.errorReason ?? 'context-lost-unrecoverable')
  }

  /** 宿主/DPI → 画布 backing 尺寸;force 用于恢复后重设 viewport。 */
  private syncSize(force = false): void {
    const host = this.host
    const canvas = this.canvas
    if (!host || !canvas) return
    const cssWidth = host.clientWidth || canvas.clientWidth || 0
    const cssHeight = host.clientHeight || canvas.clientHeight || 0
    const dpr = window.devicePixelRatio || 1
    this.dpr = dpr
    this.logicalWidth = cssWidth
    this.logicalHeight = cssHeight
    const backingWidth = Math.max(1, Math.round(cssWidth * dpr))
    const backingHeight = Math.max(1, Math.round(cssHeight * dpr))
    const changed = canvas.width !== backingWidth || canvas.height !== backingHeight
    if (changed) {
      canvas.width = backingWidth
      canvas.height = backingHeight
    }
    const gl = this.gl
    if (gl && !this.glLost) gl.viewport(0, 0, backingWidth, backingHeight)
    if (changed || force) this.scheduler.requestFrame()
  }

  private wireDpi(): void {
    const host = this.host
    if (!host) return
    this.resizeObserver = new ResizeObserver(() => this.syncSize())
    this.resizeObserver.observe(host)
    this.watchDpr()
  }

  private watchDpr(): void {
    this.clearDprQuery()
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
    const onChange = (): void => {
      this.syncSize()
      this.watchDpr() // 重新挂到新 dpr 的媒体查询
    }
    query.addEventListener('change', onChange)
    this.dprQuery = query
    this.dprHandler = onChange
  }

  private clearDprQuery(): void {
    if (this.dprQuery && this.dprHandler) this.dprQuery.removeEventListener('change', this.dprHandler)
    this.dprQuery = null
    this.dprHandler = null
  }
}

/** 建一个共享渲染器实例(未挂载)。产品与验收场景共用同一实现。 */
export function createRenderer(options: RendererOptions = {}): SharedRenderer {
  return new SharedRendererImpl(options)
}
