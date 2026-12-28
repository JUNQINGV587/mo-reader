/**
 * GPU 音频阅读器 E2E 冒烟 —— test/e2e/gpu-audio-reader-smoke-gpu。
 *
 * 把控制器挂进 #gpu-audio-host,暴露句柄/事件/状态。
 * 不 import App.vue(App.vue 无 gpu-audio-reader-smoke / __GPU_AUDIO__)。
 * 事件收集:progress/ended/prev/next/autoplay/playState/mediaError/loadedmetadata。
 */
import {
  mountGpuAudioReader,
  type GpuAudioReaderHandle,
  type GpuAudioReaderMountOptions,
} from './gpu-audio-reader'
import type { ReaderStatusSpec } from '../render/ui-reader-status'

interface SmokeView {
  rendererStatus: string
  phase: string
  local: boolean
  errorText: string
  playing: boolean
  duration: number
  current: number
  rate: number
  stopChoice: string
  remaining: string
  timerNotice: string
  canvasCount: number
  semanticNodeCount: number
  imgCount: number
  inputCount: number
  buttonCount: number
  selectCount: number
  nativeFieldCount: number
  bodyText: string
  mountCount: number
  lastSrc: string
}

const events: string[] = []
let handle: GpuAudioReaderHandle | null = null
let mountCount = 0
let lastSrc = ''

function pushEvent(name: string, detail?: string): void {
  events.push(detail === undefined ? name : `${name}:${detail}`)
}

// #t216c-fix2 状态条冒烟:动作回调包一层 statusAction 事件(E2E 点按钮/Enter 后断言回调触发;
// 与 gpu-video-reader-smoke.ts 同口径)。
function wrapStatusSpec(spec: ReaderStatusSpec | null | undefined): ReaderStatusSpec | null | undefined {
  if (!spec || !spec.action) return spec
  const inner = spec.action.onActivate
  const label = spec.action.label
  return { ...spec, action: { ...spec.action, onActivate: () => { pushEvent('statusAction', label); inner?.() } } }
}

// #t216c-fix2 状态条文字像素证据:音频渲染器不设 preserveDrawingBuffer(t215a 卡要求,
// gpu-audio-reader.ts 白名单外),帧外 readPixels 不可靠 → 包一层 shell.draw,在帧内
//(渲染器 clear+场景绘制之后、合成器取缓冲之前)回读给定视口矩形,数亮色文字像素
//(状态文字 #ffd580 / 动作文字 #ffe9bd;条背景/动作背景/清屏色均为暗色,阈值可分)。
// 采样矩形缺省 null → 包装零开销、行为零变化;设值后每帧采一次(最新帧覆盖)。
let inkCaptureRect: { x: number; y: number; w: number; h: number } | null = null
let inkCaptureResult: { inkPixels: number; totalPixels: number } | null = null

function installInkCapture(shell: GpuAudioReaderHandle['shell']): void {
  const origDraw = shell.draw.bind(shell)
  shell.draw = (env, dtMs) => {
    origDraw(env, dtMs)
    const cap = inkCaptureRect
    if (!cap) return
    const canvas = handle?.root.querySelector('canvas')
    const gl = (canvas?.getContext('webgl2') ?? null) as WebGL2RenderingContext | null
    if (!canvas || !gl || gl.isContextLost()) return
    const bw = gl.drawingBufferWidth
    const bh = gl.drawingBufferHeight
    if (!bw || !bh) return
    const cssW = canvas.clientWidth || bw
    const cssH = canvas.clientHeight || bh
    const sx = bw / cssW
    const sy = bh / cssH
    // 传入矩形为视口坐标(语义节点 boundingBox);换算画布局部 CSS px 再换算设备像素。
    const cr = canvas.getBoundingClientRect()
    const x0 = cap.x - cr.left
    const y0 = cap.y - cr.top
    const dx0 = Math.max(0, Math.min(bw, Math.floor(x0 * sx)))
    const dx1 = Math.max(dx0, Math.min(bw, Math.ceil((x0 + cap.w) * sx)))
    const dt0 = Math.max(0, Math.min(bh, Math.floor(y0 * sy)))
    const dt1 = Math.max(dt0, Math.min(bh, Math.ceil((y0 + cap.h) * sy)))
    const rw = dx1 - dx0
    const rh = dt1 - dt0
    if (!rw || !rh) {
      inkCaptureResult = { inkPixels: 0, totalPixels: 0 }
      return
    }
    const buf = new Uint8Array(rw * rh * 4)
    // GL 缓冲 y 轴向上、视口 y 轴向下:矩形底边换算缓冲左上(与 reader-smoke inkStats 同口径)。
    gl.readPixels(dx0, bh - dt1, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    let ink = 0
    for (let i = 0; i < buf.length; i += 4) {
      if (buf[i] > 150 && buf[i + 1] > 120 && buf[i + 2] > 60) ink++
    }
    inkCaptureResult = { inkPixels: ink, totalPixels: rw * rh }
  }
}

function snapshot(): SmokeView {
  const state = handle?.statePublic()
  const root = handle?.root ?? null
  const semantic = root?.querySelectorAll('#mo-semantic-dom [data-semantic-id]') ?? []
  const layer = root?.querySelector('[data-native-input-layer]')
  return {
    rendererStatus: handle?.rendererState()?.status ?? 'unmounted',
    phase: state?.phase ?? '',
    local: state?.local ?? false,
    errorText: state?.errorText ?? '',
    playing: state?.playing ?? false,
    duration: state?.duration ?? 0,
    current: state?.current ?? 0,
    rate: state?.rate ?? 1,
    stopChoice: state?.stopChoice ?? 'off',
    remaining: state?.remaining ?? '',
    timerNotice: state?.timerNotice ?? '',
    canvasCount: root?.querySelectorAll('canvas').length ?? 0,
    semanticNodeCount: semantic.length,
    imgCount: root?.querySelectorAll('img').length ?? 0,
    inputCount: root?.querySelectorAll('input').length ?? 0,
    buttonCount: root?.querySelectorAll('button').length ?? 0,
    selectCount: root?.querySelectorAll('select').length ?? 0,
    nativeFieldCount: layer?.querySelectorAll('[data-native-field]').length ?? 0,
    bodyText: root?.innerText ?? '',
    mountCount,
    lastSrc,
  }
}

async function mount(opts: GpuAudioReaderMountOptions): Promise<void> {
  await destroy()
  lastSrc = opts.src ?? ''
  mountCount += 1
  handle = await mountGpuAudioReader(host(), {
    ...opts,
    onProgress: (sec) => {
      pushEvent('progress', String(Math.round(sec * 10) / 10))
      opts.onProgress?.(sec)
    },
    onEnded: () => {
      pushEvent('ended')
      opts.onEnded?.()
    },
    onPrev: (continuePlay) => {
      pushEvent('prev', continuePlay ? 'continue' : 'paused')
      opts.onPrev?.(continuePlay)
    },
    onNext: (continuePlay) => {
      pushEvent('next', continuePlay ? 'continue' : 'paused')
      opts.onNext?.(continuePlay)
    },
    onAutoplayHandled: () => {
      pushEvent('autoplay')
      opts.onAutoplayHandled?.()
    },
    onPlayState: (playing) => {
      pushEvent('playState', playing ? 'play' : 'pause')
      opts.onPlayState?.(playing)
    },
    onMediaError: (payload) => {
      pushEvent('mediaError', payload.reason)
      opts.onMediaError?.(payload)
    },
    onError: (message) => {
      pushEvent('error', message)
      opts.onError?.(message)
    },
    // #t216e 返回回调计数(E2E 点 audio-back/Enter/Escape 后断言 back 事件)。
    onBack: () => {
      pushEvent('back')
      opts.onBack?.()
    },
  })
  // #t216c-fix2 每次重挂都是新壳,包装随壳安装(旧壳包装随旧壳失效)。
  installInkCapture(handle.shell)
}

async function destroy(): Promise<void> {
  if (!handle) return
  try {
    handle.destroy()
  } catch {
    // destroy 幂等,二次调用可能抛,吞掉。
  }
  handle = null
}

function host(): HTMLElement {
  const el = document.getElementById('gpu-audio-host')
  if (!el) throw new Error('#gpu-audio-host not found')
  return el
}

const api = {
  ready: false,
  bootError: null as string | null,
  mount,
  get handle() {
    return handle
  },
  events,
  state: snapshot,
  setMuted: (value: boolean) => {
    handle?.setMuted(value)
  },
  play: () => {
    handle?.play()
  },
  pause: () => {
    handle?.pause()
  },
  seek: (sec: number) => {
    handle?.seek(sec)
  },
  setRate: (value: number) => {
    handle?.setRate(value)
  },
  setStop: (choice: string) => {
    handle?.setStop(choice as 'off' | '1' | '5' | '15' | 'chapter')
  },
  // ---- #t216c-fix2 状态条注入 + 文字像素采样(E2E 步骤⑬用)----
  setStatus: (spec: ReaderStatusSpec | null) => {
    handle?.setStatus(wrapStatusSpec(spec) ?? null)
  },
  setStatuses: (specs: readonly (ReaderStatusSpec | null | undefined)[]) => {
    handle?.setStatuses(specs.map(wrapStatusSpec))
  },
  showToast: (spec: ReaderStatusSpec) => {
    handle?.showToast(wrapStatusSpec(spec) as ReaderStatusSpec)
  },
  statusView: () => handle?.statusView() ?? { loading: null, persistent: [], toast: null },
  /**
   * 设/清帧内像素采样矩形(视口坐标)。设值时重放当前常驻状态强制排一帧——
   * 音频壳 isAnimating=false,setStatus 之后若不再排帧,inkResult 会空等;
   * setStatuses 内部无条件 relayout + requestFrame,重放幂等、不改变状态内容。
   */
  captureStatusInk: (rect: { x: number; y: number; w: number; h: number } | null) => {
    inkCaptureRect = rect
    inkCaptureResult = null
    if (!rect || !handle) return
    const view = handle.statusView()
    if (view.persistent.length > 0) handle.setStatuses(view.persistent)
    else if (view.toast) handle.showToast(view.toast)
  },
  inkResult: () => inkCaptureResult,
  destroy,
  getMedia: () => handle?.getMedia() ?? null,
}

;(window as unknown as { __GPU_AUDIO__: typeof api }).__GPU_AUDIO__ = api

const boot = async (): Promise<void> => {
  try {
    await mount({
      src: '/audio/tone.wav',
      title: '测试章节',
      bookName: '有声·测试',
      local: false,
    })
    api.ready = true
  } catch (error) {
    api.bootError = error instanceof Error ? error.message : String(error)
    ;(window as unknown as { __GPU_AUDIO_BOOT_ERROR__: string }).__GPU_AUDIO_BOOT_ERROR__ =
      api.bootError
    api.ready = true
  }
}

void boot()
