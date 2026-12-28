/**
 * GPU 视频阅读器 E2E 冒烟 —— test/e2e/gpu-video-reader-smoke-gpu。
 *
 * 把控制器挂进 #gpu-video-host,暴露句柄/事件/状态。
 * 不 import App.vue(App.vue 无 gpu-video-reader-smoke / __GPU_VIDEO__)。
 * 事件收集:progress/ended/prev/next/mediaError。
 * boot 从 ?src= 查询参数取初始视频地址(跨源媒体元素播放无需 CORS),缺省空地址。
 */
import {
  mountGpuVideoReader,
  type GpuVideoReaderHandle,
  type GpuVideoReaderMountOptions,
} from './gpu-video-reader'
import type { VideoRect } from '../render/video-scene'
import type { ReaderStatusSpec } from '../render/ui-reader-status'

interface SmokeView {
  rendererStatus: string
  phase: string
  playing: boolean
  duration: number
  current: number
  fullscreen: boolean
  videoAspect: number
  src: string
  local: boolean
  title: string
  bookName: string
  errorText: string
  focused: string | null
  canvasCount: number
  videoCount: number
  semanticNodeCount: number
  imgCount: number
  inputCount: number
  buttonCount: number
  selectCount: number
  bodyText: string
  /** 壳层当前布局的视频矩形(root 内逻辑坐标;external/empty 为 null)。 */
  videoRect: VideoRect | null
  mountCount: number
  lastSrc: string
}

const events: string[] = []
let handle: GpuVideoReaderHandle | null = null
let mountCount = 0
let lastSrc = ''

function pushEvent(name: string, detail?: string): void {
  events.push(detail === undefined ? name : `${name}:${detail}`)
}

function snapshot(): SmokeView {
  const state = handle?.statePublic()
  const root = handle?.root ?? null
  const semantic = root?.querySelectorAll('#mo-semantic-dom [data-semantic-id]') ?? []
  return {
    rendererStatus: handle?.rendererState()?.status ?? 'unmounted',
    phase: state?.phase ?? '',
    playing: state?.playing ?? false,
    duration: state?.duration ?? 0,
    current: state?.current ?? 0,
    fullscreen: state?.fullscreen ?? false,
    videoAspect: state?.videoAspect ?? 0,
    src: state?.src ?? '',
    local: state?.local ?? false,
    title: state?.title ?? '',
    bookName: state?.bookName ?? '',
    errorText: state?.errorText ?? '',
    focused: state?.focused ?? null,
    canvasCount: root?.querySelectorAll('canvas').length ?? 0,
    videoCount: root?.querySelectorAll('video').length ?? 0,
    semanticNodeCount: semantic.length,
    imgCount: root?.querySelectorAll('img').length ?? 0,
    inputCount: root?.querySelectorAll('input').length ?? 0,
    buttonCount: root?.querySelectorAll('button').length ?? 0,
    selectCount: root?.querySelectorAll('select').length ?? 0,
    bodyText: root?.innerText ?? '',
    videoRect: handle?.shell.videoRect() ?? null,
    mountCount,
    lastSrc,
  }
}

async function mount(opts: GpuVideoReaderMountOptions): Promise<void> {
  await destroy()
  lastSrc = opts.src ?? ''
  mountCount += 1
  handle = await mountGpuVideoReader(host(), {
    ...opts,
    onProgress: (sec) => {
      pushEvent('progress', String(Math.round(sec * 10) / 10))
      opts.onProgress?.(sec)
    },
    onEnded: () => {
      pushEvent('ended')
      opts.onEnded?.()
    },
    onPrev: () => {
      pushEvent('prev')
      opts.onPrev?.()
    },
    onNext: () => {
      pushEvent('next')
      opts.onNext?.()
    },
    onMediaError: (payload) => {
      pushEvent('mediaError', payload.reason)
      opts.onMediaError?.(payload)
    },
    // #t216e 返回回调计数(E2E 点 video-back/Enter/Escape 后断言 back 事件)。
    onBack: () => {
      pushEvent('back')
      opts.onBack?.()
    },
  })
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
  const el = document.getElementById('gpu-video-host')
  if (!el) throw new Error('#gpu-video-host not found')
  return el
}

function bootSrc(): string {
  try {
    return new URLSearchParams(window.location.search).get('src') ?? ''
  } catch {
    return ''
  }
}

// #t216c-fix 状态条冒烟:动作回调包一层 statusAction 事件(E2E 点按钮/Enter 后断言回调触发)。
function wrapStatusSpec(spec: ReaderStatusSpec | null | undefined): ReaderStatusSpec | null | undefined {
  if (!spec || !spec.action) return spec
  const inner = spec.action.onActivate
  const label = spec.action.label
  return { ...spec, action: { ...spec.action, onActivate: () => { pushEvent('statusAction', label); inner?.() } } }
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
  setSrc: (src: string) => {
    handle?.setSrc(src)
  },
  // ---- #t216c-fix 状态条注入(媒体回退提示+重下动作等;E2E 几何不重叠/可点断言用)----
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
  toggleFullscreen: () => {
    handle?.toggleFullscreen()
  },
  destroy,
  getMedia: () => handle?.getMedia() ?? null,
}

;(window as unknown as { __GPU_VIDEO__: typeof api }).__GPU_VIDEO__ = api

const boot = async (): Promise<void> => {
  try {
    await mount({
      src: bootSrc(),
      title: '测试章节',
      bookName: '视频·测试',
      local: false,
    })
    api.ready = true
  } catch (error) {
    api.bootError = error instanceof Error ? error.message : String(error)
    ;(window as unknown as { __GPU_VIDEO_BOOT_ERROR__: string }).__GPU_VIDEO_BOOT_ERROR__ =
      api.bootError
    api.ready = true
  }
}

void boot()
