// #194 t215a:GPU 音频阅读器挂载控制器。
// 参照 gpu-pdf-reader.ts / gpu-comic-reader.ts:createRenderer + SemanticRegistry +
// SemanticDomLayer + NativeInputLayer + AudioShell,挂载 token 竞态,首帧 15s 兜底,
// 外部回调 try/catch 隔离,不写死 window 全局。
//
// 与旧 AudioReader.vue 的行为口径一致(逐字文案见 render/audio-scene.ts 与本文件);
// 本卡**不落盘**:saveProgress 由 App(t215c)接 onProgress 复用旧 300ms 防抖,控制器只回 onProgress。
//
// hls.js 只允许出现在本文件(渲染层 audio-scene/audio-shell 不得 import;冒烟 esbuild 会打包本文件)。

import Hls from 'hls.js'
import { createRenderer, SemanticDomLayer } from '../render/index'
import type { SharedRenderer } from '../render/index'
import { SemanticRegistry } from '../render/ui-semantic'
import { NativeInputLayer } from '../render/native-input'
import type { NativeFieldSpec } from '../render/native-input'
import {
  AudioScene,
  AUDIO_ERROR_PREFIX,
  audioExternalOnly,
  audioIsM3u8,
  audioRemainingText,
  type AudioSceneState,
} from '../render/audio-scene'
import { AudioShell, type AudioShellAction } from '../render/audio-shell'
import type { ReaderStatusSpec } from '../render/ui-reader-status'
import { mediaErrorInfo, hlsErrorInfo, type MediaErrorPayload } from './media-error'
import {
  AudioStopTimer,
  normalizeAudioRate,
  type AudioClock,
  type AudioStopChoice,
} from '../../core/reader/audio-timer'

const FIRST_FRAME_TIMEOUT_MS = 15000
const RATE_STORAGE_KEY = 'mo-reader-audio-rate'

/** 旧 AudioReader 的提示文案(逐字),集中在此便于核对。 */
const NOTICE_AUTOPLAY_BLOCKED = '浏览器阻止了自动连播，点播放继续'
const NOTICE_TIMER_START = '定时停止已开始'
const NOTICE_CHAPTER = '到本章结束自动停止，不会进入下一章'
const NOTICE_TIMER_EXPIRED = '定时停止：已暂停，播放进度已保留'
const NOTICE_CHAPTER_ENDED = '本章已结束，已按定时设置停止'
const NOTICE_BG_HIDDEN = '页面在后台，浏览器可能暂停播放；回到页面会检查播放状态'
const NOTICE_BG_PLAYING = '后台仍在播放'
const NOTICE_BG_PAUSED = '后台期间播放被浏览器暂停，点播放继续（进度已保留）'

export interface GpuAudioReaderMountOptions {
  src: string
  title?: string
  bookName?: string
  initialPosition?: number
  local?: boolean
  autoPlay?: boolean
  /** 旧接口保留位;本卡控制器**不**调用 saveProgress(由 App t215c 接 onProgress),故仅占位。
   * #t217 R4:RPC 缝 any → unknown(params 由实现侧自行收窄;返回值消费方需显式收窄)。 */
  call?: (method: string, params?: unknown) => Promise<unknown>
  /** 备用 book(本卡不落盘)。 */
  book?: { id: string }
  onPrev?: (continuePlay: boolean) => void
  onNext?: (continuePlay: boolean) => void
  onProgress?: (seconds: number) => void
  onEnded?: () => void
  onAutoplayHandled?: () => void
  onPlayState?: (playing: boolean) => void
  onMediaError?: (payload: MediaErrorPayload) => void
  /** 渲染层首帧超时(15s)兜底回调;媒体/HLS 错误走 onMediaError。 */
  onError?: (message: string) => void
  /** 定时停止时钟注入位(默认 Date.now);冒烟/E2E 传可控时钟快进到点。 */
  clock?: AudioClock
  /** 顶条返回/audio-back/Escape(#t216e;透传 AudioShell.onBack,App 接 leaveReader)。 */
  onBack?: () => void
}

export interface GpuAudioReaderStateView extends AudioSceneState {
  rendererStatus: string
}

export interface GpuAudioReaderHandle {
  readonly root: HTMLElement
  /** 壳层(控件绘制/语义节点/输入路由);冒烟与 E2E 读取语义节点用。 */
  readonly shell: AudioShell
  rendererState(): { webgl2: boolean; status: string } | null
  statePublic(): GpuAudioReaderStateView
  /** #t216c 状态条:常驻状态(null = 清空;多条同显用 setStatuses;媒体回退提示+重下按钮走这里)。 */
  setStatus(status: ReaderStatusSpec | null): void
  /** #t216c 常驻状态整批替换。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void
  /** #t216c 瞬时提示 toast(showReaderHint;autoDismissMs 到期自动消失)。 */
  showToast(status: ReaderStatusSpec): void
  /** #t216c 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null }
  /** 本卡不落盘:触发一次 onProgress(转发当前进度)。 */
  flush(): void
  destroy(): void
  // ---- 冒烟 / E2E 控制面(生产 App 经 GPU 控件交互,不用这些) ----
  play(): void
  pause(): void
  toggle(): void
  seek(seconds: number): void
  setRate(rate: number): void
  setStop(choice: AudioStopChoice): void
  setMuted(muted: boolean): void
  getMedia(): HTMLAudioElement | null
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })

export async function mountGpuAudioReader(
  host: HTMLElement,
  options: GpuAudioReaderMountOptions,
): Promise<GpuAudioReaderHandle> {
  const src = (options.src ?? '').trim()
  // 阶段判定:空地址 / 仅外部播放器 / 加载媒体。
  const initialPhase: AudioSceneState['phase'] =
    src === '' ? 'empty' : audioExternalOnly(src) ? 'external' : 'loading'

  let destroyed = false
  let shellInstance: AudioShell | null = null
  let rendererInstance: SharedRenderer | null = null
  let semanticInstance: SemanticDomLayer | null = null
  let nativeLayer: NativeInputLayer | null = null
  let el: HTMLAudioElement | null = null
  let hls: Hls | null = null
  let reported = false

  // 状态镜像(事件回调里读取;经 shell.setState 同步进场景)。
  let playing = false
  let duration = 0
  let rate = normalizeAudioRate(globalThis.localStorage?.getItem(RATE_STORAGE_KEY), 1)
  let stopChoice: AudioStopChoice = 'off'
  let hiddenAt = false

  const root = document.createElement('div')
  root.style.position = 'relative'
  root.style.width = '100%'
  root.style.height = '100%'
  root.style.overflow = 'hidden'
  host.appendChild(root)

  const fire = <T>(fn: ((arg: T) => void) | undefined, arg: T): void => {
    if (!fn) return
    try {
      fn(arg)
    } catch {
      // 异常隔离。
    }
  }
  const fireVoid = (fn: (() => void) | undefined): void => {
    if (!fn) return
    try {
      fn()
    } catch {
      // 异常隔离。
    }
  }

  const durationOf = (): number =>
    el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration
  const clampSeek = (seconds: number): number => {
    if (!Number.isFinite(seconds)) return 0
    return Math.max(0, Math.min(durationOf(), seconds))
  }

  // ---- 定时停止 ----
  const stopTimer = new AudioStopTimer(() => {
    if (destroyed) return
    clearRemainingInterval()
    if (el) el.pause() // 触发 pause 事件 → playing=false + onPlayState(false)
    stopChoice = 'off'
    shellInstance?.setState({ stopChoice: 'off', timerActive: false, remaining: '', timerNotice: NOTICE_TIMER_EXPIRED })
    if (el) fire(options.onProgress, Math.floor(el.currentTime || 0))
  }, options.clock)
  let remainingInterval: ReturnType<typeof globalThis.setInterval> | null = null
  const clearRemainingInterval = (): void => {
    if (remainingInterval !== null) {
      globalThis.clearInterval(remainingInterval)
      remainingInterval = null
    }
  }
  const startRemainingInterval = (): void => {
    clearRemainingInterval()
    remainingInterval = globalThis.setInterval(() => {
      if (destroyed) return
      shellInstance?.setState({ remaining: audioRemainingText(stopTimer.remainingMs()) })
    }, 1000)
  }

  // ---- 失败上报(只一次) ----
  const markFailed = (payload: MediaErrorPayload): void => {
    if (destroyed || reported) return
    reported = true
    playing = false
    shellInstance?.setState({ phase: 'error', errorText: AUDIO_ERROR_PREFIX + src, playing: false })
    fire(options.onMediaError, payload)
  }

  // ---- 播放控制 ----
  const doPlay = (): void => {
    if (destroyed || !el) return
    void el.play().catch(() => {
      /* toggle 失败静默,不当媒体错误(旧口径)。 */
    })
  }
  const doPause = (): void => {
    if (destroyed || !el) return
    el.pause()
  }
  const doToggle = (): void => {
    if (destroyed || !el) return
    if (el.paused) doPlay()
    else doPause()
  }
  const doSeek = (seconds: number): void => {
    if (destroyed || !el) return
    const target = clampSeek(seconds)
    el.currentTime = target
    shellInstance?.setState({ current: target })
    fire(options.onProgress, Math.floor(target))
  }
  const doRate = (value: number): void => {
    if (destroyed) return
    rate = normalizeAudioRate(value, 1)
    if (el) el.playbackRate = rate
    try {
      globalThis.localStorage?.setItem(RATE_STORAGE_KEY, String(rate))
    } catch {
      /* 隐私模式等写入失败忽略。 */
    }
    shellInstance?.setState({ rate })
  }
  const doStop = (value: string): void => {
    if (destroyed) return
    stopTimer.cancel()
    clearRemainingInterval()
    const choice = (value === '1' || value === '5' || value === '15' || value === 'chapter' ? value : 'off') as AudioStopChoice
    stopChoice = choice
    if (choice === 'off') {
      shellInstance?.setState({ stopChoice: 'off', timerActive: false, remaining: '', timerNotice: '' })
      return
    }
    if (choice === 'chapter') {
      shellInstance?.setState({ stopChoice: 'chapter', timerActive: true, remaining: '', timerNotice: NOTICE_CHAPTER })
      return
    }
    stopTimer.start(Number(choice))
    shellInstance?.setState({
      stopChoice: choice,
      timerActive: true,
      remaining: audioRemainingText(stopTimer.remainingMs()),
      timerNotice: NOTICE_TIMER_START,
    })
    startRemainingInterval()
  }
  const openExternal = (href: string): void => {
    if (!href || destroyed) return
    const opener = (globalThis as unknown as { open?: (url: string, target: string, features: string) => unknown }).open
    if (opener) opener(href, '_blank', 'noopener,noreferrer')
  }

  // ---- 壳层动作映射 ----
  const onAction = (action: AudioShellAction): void => {
    if (destroyed) return
    switch (action.type) {
      case 'prev':
        fire(options.onPrev, playing)
        break
      case 'next':
        fire(options.onNext, playing)
        break
      case 'toggle':
        doToggle()
        break
      case 'seek':
        doSeek(action.seconds)
        break
      case 'stop':
        doStop(action.value)
        break
      case 'rate':
        doRate(action.value)
        break
      case 'stop-cancel':
        doStop('off')
        break
      case 'open-link':
      case 'external-link':
        openExternal(src)
        break
    }
  }

  // ---- 媒体事件 ----
  const onLoadedMetadata = (): void => {
    if (destroyed || !el) return
    duration = Number.isFinite(el.duration) ? el.duration : 0
    el.playbackRate = rate
    const pos = options.initialPosition
    if (Number.isFinite(pos) && (pos as number) > 0 && duration > 0) {
      el.currentTime = Math.max(0, Math.min(duration, pos as number))
    }
    shellInstance?.setState({ phase: 'ready', duration, current: el.currentTime || 0 })
    if (options.autoPlay) {
      if (el.paused) {
        void el.play().catch(() => {
          shellInstance?.setState({ timerNotice: NOTICE_AUTOPLAY_BLOCKED })
        })
      }
      fireVoid(options.onAutoplayHandled)
    }
  }
  const onDurationChange = (): void => {
    if (destroyed || !el) return
    duration = Number.isFinite(el.duration) ? el.duration : 0
    shellInstance?.setState({ duration })
  }
  const onTimeUpdate = (): void => {
    if (destroyed || !el) return
    const cur = el.currentTime || 0
    shellInstance?.setState({ current: cur })
    fire(options.onProgress, Math.floor(cur))
  }
  const onPlayEvent = (): void => {
    if (destroyed) return
    playing = true
    shellInstance?.setState({ playing: true })
    fire(options.onPlayState, true)
  }
  const onPauseEvent = (): void => {
    if (destroyed) return
    playing = false
    shellInstance?.setState({ playing: false })
    fire(options.onPlayState, false)
  }
  const onEnded = (): void => {
    if (destroyed) return
    playing = false
    shellInstance?.setState({ playing: false })
    fire(options.onPlayState, false)
    if (stopChoice === 'chapter') {
      // 本章定时:复位,不 emit ended(旧口径)。
      stopChoice = 'off'
      stopTimer.cancel()
      clearRemainingInterval()
      shellInstance?.setState({ stopChoice: 'off', timerActive: false, remaining: '', timerNotice: NOTICE_CHAPTER_ENDED })
      return
    }
    fireVoid(options.onEnded)
  }
  const onMediaElError = (): void => {
    markFailed(mediaErrorInfo(el))
  }

  // ---- 后台可见性 ----
  const onVisibilityChange = (): void => {
    if (destroyed) return
    const hidden = globalThis.document?.hidden === true
    if (hidden) {
      if (playing) {
        hiddenAt = true
        shellInstance?.setState({ timerNotice: NOTICE_BG_HIDDEN })
      }
    } else if (hiddenAt) {
      hiddenAt = false
      if (el && !el.paused) shellInstance?.setState({ timerNotice: NOTICE_BG_PLAYING })
      else shellInstance?.setState({ timerNotice: NOTICE_BG_PAUSED })
    }
  }

  // ---- 媒体加载 ----
  const startLoad = (): void => {
    el = document.createElement('audio')
    el.preload = 'metadata'
    el.setAttribute('data-role', 'gpu-audio-engine')
    el.setAttribute('aria-hidden', 'true')
    el.style.position = 'absolute'
    el.style.left = '-9999px'
    el.style.top = '0'
    el.style.width = '1px'
    el.style.height = '1px'
    el.style.opacity = '0'
    el.style.pointerEvents = 'none'
    root.appendChild(el)
    el.addEventListener('loadedmetadata', onLoadedMetadata)
    el.addEventListener('durationchange', onDurationChange)
    el.addEventListener('timeupdate', onTimeUpdate)
    el.addEventListener('play', onPlayEvent)
    el.addEventListener('pause', onPauseEvent)
    el.addEventListener('ended', onEnded)
    el.addEventListener('error', onMediaElError)
    if (audioIsM3u8(src) && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data?.fatal) markFailed(hlsErrorInfo(data as { details?: string; response?: { code?: number } }))
      })
      hls.loadSource(src)
      hls.attachMedia(el)
    } else {
      el.src = src
    }
  }

  const detachMedia = (): void => {
    if (hls) {
      try {
        hls.destroy()
      } catch {
        /* 幂等 */
      }
      hls = null
    }
    if (el) {
      el.removeEventListener('loadedmetadata', onLoadedMetadata)
      el.removeEventListener('durationchange', onDurationChange)
      el.removeEventListener('timeupdate', onTimeUpdate)
      el.removeEventListener('play', onPlayEvent)
      el.removeEventListener('pause', onPauseEvent)
      el.removeEventListener('ended', onEnded)
      el.removeEventListener('error', onMediaElError)
      try {
        el.pause()
        el.removeAttribute('src')
        el.load()
      } catch {
        /* 幂等 */
      }
      el.remove()
      el = null
    }
  }

  const detachNative = (): void => {
    try {
      nativeLayer?.destroy()
    } catch {
      /* 幂等 */
    }
    nativeLayer = null
  }

  const teardown = (): void => {
    destroyed = true
    stopTimer.cancel()
    clearRemainingInterval()
    globalThis.document?.removeEventListener('visibilitychange', onVisibilityChange)
    detachNative()
    detachMedia()
    try {
      if (shellInstance) shellInstance.unmount()
    } catch {
      /* 幂等 */
    }
    try {
      semanticInstance?.destroy()
    } catch {
      /* 幂等 */
    }
    try {
      rendererInstance?.destroy()
    } catch {
      /* 幂等 */
    }
    root.remove()
  }

  // ---- 初始状态 + 场景/壳层 ----
  const initial: AudioSceneState = {
    phase: initialPhase,
    playing: false,
    current: 0,
    duration: 0,
    rate,
    stopChoice: 'off',
    timerActive: false,
    remaining: '',
    timerNotice: '',
    errorText: '',
    sourceHref: src,
    local: options.local === true,
    title: options.title ?? '',
    bookName: options.bookName ?? '',
    focused: null,
  }

  let shellRef: AudioShell | null = null
  const scene = new AudioScene(initial, {
    onSeek: (seconds) => {
      if (!destroyed && shellRef) shellRef.setState({ current: clampSeek(seconds) })
    },
    onSeekEnd: (seconds) => {
      if (destroyed) return
      const target = clampSeek(seconds)
      if (el) el.currentTime = target
      shellRef?.setState({ current: target })
      fire(options.onProgress, Math.floor(target))
    },
  })

  // ---- 渲染挂载:renderer → shell → 语义层 → 原生字段层 ----
  const registry = new SemanticRegistry()
  let resolveFirstFrame: () => void = () => undefined
  const firstFrame = new Promise<void>((resolve) => {
    resolveFirstFrame = resolve
  })
  const renderer = createRenderer({
    clearColor: [30, 30, 34, 255], // 卡片 [45,45,51] 之外的画布底色(略深)
    // 不设 preserveDrawingBuffer(卡片要求)。
    onFirstFrame: () => resolveFirstFrame(),
  })
  rendererInstance = renderer

  const shell = new AudioShell(scene, {
    registry,
    onAction,
    onFieldsChange: (specs: NativeFieldSpec[]) => nativeLayer?.setFields(specs),
    // #t216e 顶条返回透传(壳层 callVoid 隔离异常)。
    onBack: options.onBack,
  })
  shellRef = shell
  shellInstance = shell
  renderer.setScene(shell)
  renderer.mount(root)

  const semantic = new SemanticDomLayer(registry, {
    container: root,
    canvasLabel: 'GPU 音频阅读',
  })
  semanticInstance = semantic

  nativeLayer = new NativeInputLayer({
    container: root,
    onEvent: (record) => {
      if (destroyed) return
      if (record.type !== 'change') return
      if (record.fieldId === 'audio-stop') doStop(String(record.value ?? 'off'))
      else if (record.fieldId === 'audio-rate') doRate(Number(record.value))
    },
  })

  // 后台可见性 + 媒体加载(空/外部态不建 <audio>)。
  globalThis.document?.addEventListener('visibilitychange', onVisibilityChange)
  if (initialPhase !== 'empty' && initialPhase !== 'external') startLoad()

  // 等首帧或无 WebGL2 状态(≤15s;超时清理 + onError + reject 中文错误)。
  // #t217 M2:首帧超时 timer 句柄——race settle(成功/失败)后 finally 清 pending 超时
  // (与同文件 remainingInterval 清理口径一致);回调 firing 后自 null,clearTimeout 幂等。
  let firstFrameTimer: ReturnType<typeof globalThis.setTimeout> | null = null
  try {
    await Promise.race([
      firstFrame,
      new Promise<never>((_resolve, reject) => {
        firstFrameTimer = globalThis.setTimeout(() => {
          firstFrameTimer = null
          reject(new Error(`首帧超时:${FIRST_FRAME_TIMEOUT_MS / 1000}s 内渲染器未出帧也未报告无 WebGL2 状态`))
        }, FIRST_FRAME_TIMEOUT_MS)
      }),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // 首帧超时兜底:置错误态文案(供状态查询)→ onError → 清理 → reject。
    shellInstance?.setState({ phase: 'error', errorText: '音频加载超时' })
    fire(options.onError ?? (() => undefined), message)
    teardown()
    throw err instanceof Error ? err : new Error(message)
  } finally {
    if (firstFrameTimer !== null) {
      globalThis.clearTimeout(firstFrameTimer)
      firstFrameTimer = null
    }
  }

  // 挂载竞态 token:await 期间被 destroy → 自毁,不交句柄。
  if (destroyed) {
    teardown()
    throw new Error('挂载已取消')
  }

  await nextFrame()
  await nextFrame()

  const handle: GpuAudioReaderHandle = {
    root,
    get shell(): AudioShell {
      return shell
    },
    rendererState: () => {
      const state = rendererInstance?.state()
      if (!state) return null
      return { webgl2: state.webgl2, status: state.status }
    },
    statePublic: (): GpuAudioReaderStateView => {
      const state = rendererInstance?.state()
      return { ...shell.statePublic(), rendererStatus: state?.status ?? 'destroyed' }
    },
    setStatus: (status) => shell.setStatus(status),
    setStatuses: (specs) => shell.setStatuses(specs),
    showToast: (status) => shell.showToast(status),
    statusView: () => shell.statusView(),
    flush: () => {
      if (destroyed) return
      // 本卡不落盘:转发一次当前进度。
      if (el) fire(options.onProgress, Math.floor(el.currentTime || 0))
    },
    destroy: () => {
      if (destroyed) return
      teardown()
    },
    play: () => doPlay(),
    pause: () => doPause(),
    toggle: () => doToggle(),
    seek: (seconds: number) => doSeek(seconds),
    setRate: (value: number) => doRate(value),
    setStop: (choice: AudioStopChoice) => doStop(choice),
    setMuted: (muted: boolean) => {
      if (destroyed || !el) return
      el.muted = muted
    },
    getMedia: () => el,
  }
  return handle
}
