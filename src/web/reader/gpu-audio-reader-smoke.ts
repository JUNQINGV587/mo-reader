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
