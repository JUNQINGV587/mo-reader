// #194 t215b:GPU 视频阅读器挂载控制器(原生 <video> 叠层)。
// 参照 gpu-audio-reader.ts / gpu-pdf-reader.ts:createRenderer + SemanticRegistry +
// SemanticDomLayer + VideoShell,挂载 token 竞态,首帧 15s 兜底,外部回调 try/catch 隔离,
// 不写死 window 全局。本卡视频无原生字段(旧 MediaControls 无 select),不建 NativeInputLayer。
//
// 与旧 VideoReader.vue 的行为口径一致(逐字文案见 render/video-scene.ts 与本文件);
// 本卡**不落盘**:onProgress 由 App(t215c)接旧 300ms 防抖,控制器只回 onProgress。
//
// hls.js 只允许出现在本文件(渲染层 video-scene/video-shell 不得 import;冒烟 esbuild 会打包本文件)。
//
// 原生 <video> 叠层机制(卡片核心):
// - root 内唯一一个 <video>:playsInline、preload='metadata'、无 controls、position:absolute、
//   z-index:1(canvas 之下为渲染画布,语义层 pointer-events:none 不可见)、background:#000、
//   object-fit:contain、pointer-events:auto;E2E 用 elementFromPoint(视频中心)===video 证明叠放。
// - 摆放:VideoShell 在 mount/setState/draw 重算布局后,video 矩形签名变化即回调
//   onVideoRectChange → 本控制器把 rect 写成 left/top/width/height px;null → display:none
//   (external/empty)。窗口尺寸变化由 renderer 的 ResizeObserver → requestFrame → draw →
//   重算 → 回调;aspect 变化(loadedmetadata)经 shell.setState 触发同一链路。

import Hls from 'hls.js'
import { createRenderer, SemanticDomLayer } from '../render/index'
import type { SharedRenderer } from '../render/index'
import { SemanticRegistry } from '../render/ui-semantic'
import {
  VideoScene,
  videoExternalOnly,
  videoIsM3u8,
  VIDEO_DEFAULT_ASPECT,
  type VideoSceneState,
} from '../render/video-scene'
import { VideoShell, type VideoShellAction } from '../render/video-shell'
import type { ReaderStatusSpec } from '../render/ui-reader-status'
import type { VideoRect } from '../render/video-scene'
import { mediaErrorInfo, hlsErrorInfo, type MediaErrorPayload } from './media-error'

const FIRST_FRAME_TIMEOUT_MS = 15000

export interface GpuVideoReaderMountOptions {
  src: string
  title?: string
  bookName?: string
  initialPosition?: number
  local?: boolean
  onPrev?: () => void
  onNext?: () => void
  onProgress?: (seconds: number) => void
  onEnded?: () => void
  onMediaError?: (payload: MediaErrorPayload) => void
  /** 顶条返回/video-back/Escape(#t216e;透传 VideoShell.onBack,App 接 leaveReader)。 */
  onBack?: () => void
}

export interface GpuVideoReaderStateView extends VideoSceneState {
  rendererStatus: string
}

export interface GpuVideoReaderHandle {
  readonly root: HTMLElement
  /** 原生 <video> 叠层元素(控制器创建的唯一一个;E2E 几何/叠放断言用)。 */
  readonly video: HTMLVideoElement
  /** 壳层(控件绘制/语义节点/输入路由);冒烟与 E2E 读取语义节点/叠层矩形用。 */
  readonly shell: VideoShell
  rendererState(): { webgl2: boolean; status: string } | null
  statePublic(): GpuVideoReaderStateView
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
  setMuted(muted: boolean): void
  setSrc(src: string): void
  toggleFullscreen(): void
  getMedia(): HTMLVideoElement | null
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })

export async function mountGpuVideoReader(
  host: HTMLElement,
  options: GpuVideoReaderMountOptions,
): Promise<GpuVideoReaderHandle> {
  const src = (options.src ?? '').trim()
  // 阶段判定:空地址 / 仅外部播放器 / 加载媒体。
  const initialPhase: VideoSceneState['phase'] =
    src === '' ? 'empty' : videoExternalOnly(src) ? 'external' : 'loading'

  let destroyed = false
  let shellInstance: VideoShell | null = null
  let rendererInstance: SharedRenderer | null = null
  let semanticInstance: SemanticDomLayer | null = null
  let el: HTMLVideoElement | null = null
  let hls: Hls | null = null
  let reported = false

  // 状态镜像(事件回调里读取;经 shell.setState 同步进场景)。
  let playing = false
  let duration = 0
  let currentSrc = src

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

  // ---- 原生 <video> 叠层(root 内第一个子元素;z-index:1 在 canvas 之上)----
  const video = document.createElement('video')
  const videoEl = video // 稳定引用(destroy 后 el 置 null,句柄仍可交出被移除的元素)
  el = video
  video.playsInline = true
  video.preload = 'metadata'
  video.setAttribute('data-role', 'gpu-video-overlay')
  video.setAttribute('aria-hidden', 'true')
  video.style.position = 'absolute'
  video.style.left = '0px'
  video.style.top = '0px'
  video.style.width = '100%'
  video.style.height = '100%'
  video.style.zIndex = '1'
  video.style.background = '#000'
  video.style.objectFit = 'contain'
  video.style.pointerEvents = 'auto'
  root.appendChild(video)

  /** 叠层摆放:VideoShell 回调 videoRect → left/top/width/height px;null → 隐藏。 */
  const placeVideo = (rect: VideoRect | null): void => {
    if (destroyed || !el) return
    if (!rect) {
      el.style.display = 'none'
      return
    }
    el.style.display = 'block'
    el.style.left = `${rect.x}px`
    el.style.top = `${rect.y}px`
    el.style.width = `${rect.width}px`
    el.style.height = `${rect.height}px`
  }

  const durationOf = (): number =>
    el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration
  const clampSeek = (seconds: number): number => {
    if (!Number.isFinite(seconds)) return 0
    return Math.max(0, Math.min(durationOf(), seconds))
  }

  // ---- 失败上报(只一次)----
  const markFailed = (payload: MediaErrorPayload): void => {
    if (destroyed || reported) return
    reported = true
    playing = false
    // 错误文案默认口径 videoErrorText(src)(场景内计算);不写 errorText 覆盖。
    shellInstance?.setState({ phase: 'error', errorText: '', playing: false })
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

  // ---- 全屏(针对 <video> 元素;headless 可能不支持,catch 静默,不硬要求成功)----
  const toggleFullscreen = (): void => {
    if (destroyed || !el) return
    const doc = globalThis.document
    if (!doc) return
    if (doc.fullscreenElement) {
      void doc.exitFullscreen?.().catch(() => {
        /* 静默。 */
      })
      return
    }
    const req = el.requestFullscreen?.bind(el)
    if (req) {
      void req().catch(() => {
        /* headless/无手势支持时静默;场景不因全屏失败。 */
      })
    }
  }
  const onFullscreenChange = (): void => {
    if (destroyed) return
    const doc = globalThis.document
    const isFs = !!doc && doc.fullscreenElement === el
    shellInstance?.setState({ fullscreen: isFs })
  }

  // ---- 壳层动作映射 ----
  const onAction = (action: VideoShellAction): void => {
    if (destroyed) return
    switch (action.type) {
      case 'prev':
        fireVoid(options.onPrev)
        break
      case 'next':
        fireVoid(options.onNext)
        break
      case 'toggle':
        doToggle()
        break
      case 'seek':
        doSeek(action.seconds)
        break
      case 'fullscreen':
        toggleFullscreen()
        break
      case 'open-link':
      case 'external-link':
        openExternal(currentSrc)
        break
    }
  }
  const openExternal = (href: string): void => {
    if (!href || destroyed) return
    const opener = (globalThis as unknown as { open?: (url: string, target: string, features: string) => unknown }).open
    if (opener) opener(href, '_blank', 'noopener,noreferrer')
  }

  // ---- 媒体事件 ----
  const onLoadedMetadata = (): void => {
    if (destroyed || !el) return
    duration = Number.isFinite(el.duration) ? el.duration : 0
    // aspect 变化 → shell 重新布局 → onVideoRectChange → 叠层重排(卡片「aspect 变化重排」)。
    const vw = el.videoWidth
    const vh = el.videoHeight
    const aspect = Number.isFinite(vw) && Number.isFinite(vh) && vw > 0 && vh > 0 ? vw / vh : VIDEO_DEFAULT_ASPECT
    const pos = options.initialPosition
    if (Number.isFinite(pos) && (pos as number) > 0 && duration > 0) {
      el.currentTime = Math.max(0, Math.min(duration, pos as number))
    }
    shellInstance?.setState({ phase: 'ready', duration, current: el.currentTime || 0, videoAspect: aspect })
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
  }
  const onPauseEvent = (): void => {
    if (destroyed) return
    playing = false
    shellInstance?.setState({ playing: false })
  }
  const onEnded = (): void => {
    if (destroyed) return
    playing = false
    shellInstance?.setState({ playing: false })
    fireVoid(options.onEnded)
  }
  const onMediaElError = (): void => {
    markFailed(mediaErrorInfo(el))
  }

  // ---- 媒体加载 / 卸载 ----
  const attach = (source: string): void => {
    if (!el) return
    if (videoIsM3u8(source) && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data?.fatal) markFailed(hlsErrorInfo(data as { details?: string; response?: { code?: number } }))
      })
      hls.loadSource(source)
      hls.attachMedia(el)
    } else {
      el.src = source
    }
  }
  const detachHls = (): void => {
    if (hls) {
      try {
        hls.destroy()
      } catch {
        /* 幂等 */
      }
      hls = null
    }
  }
  const resetMedia = (): void => {
    detachHls()
    if (el) {
      try {
        el.pause()
        el.removeAttribute('src')
        el.load()
      } catch {
        /* 幂等 */
      }
    }
  }

  /** setSrc:换源重挂(旧 attach 口径:destroyHls、重置 failed/reported/playing/current/duration)。 */
  const setSrc = (nextSrc: string): void => {
    if (destroyed) return
    const s = (nextSrc ?? '').trim()
    resetMedia()
    reported = false
    playing = false
    duration = 0
    currentSrc = s
    const phase: VideoSceneState['phase'] =
      s === '' ? 'empty' : videoExternalOnly(s) ? 'external' : 'loading'
    shellInstance?.setState({ phase, src: s, playing: false, current: 0, duration: 0, errorText: '' })
    if (phase === 'loading') attach(s)
  }

  const teardown = (): void => {
    destroyed = true
    globalThis.document?.removeEventListener('fullscreenchange', onFullscreenChange)
    resetMedia()
    if (el) {
      el.removeEventListener('loadedmetadata', onLoadedMetadata)
      el.removeEventListener('durationchange', onDurationChange)
      el.removeEventListener('timeupdate', onTimeUpdate)
      el.removeEventListener('play', onPlayEvent)
      el.removeEventListener('pause', onPauseEvent)
      el.removeEventListener('ended', onEnded)
      el.removeEventListener('error', onMediaElError)
      el.remove()
      el = null
    }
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
  const initial: VideoSceneState = {
    phase: initialPhase,
    playing: false,
    current: 0,
    duration: 0,
    fullscreen: false,
    videoAspect: VIDEO_DEFAULT_ASPECT,
    src,
    local: options.local === true,
    title: options.title ?? '',
    bookName: options.bookName ?? '',
    focused: null,
    errorText: '',
  }

  let shellRef: VideoShell | null = null
  const scene = new VideoScene(initial, {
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

  // ---- 渲染挂载:renderer → shell → 语义层(无原生字段层)----
  const registry = new SemanticRegistry()
  let resolveFirstFrame: () => void = () => undefined
  const firstFrame = new Promise<void>((resolve) => {
    resolveFirstFrame = resolve
  })
  const renderer = createRenderer({
    clearColor: [16, 17, 20, 255], // 旧 .mo-video #101114
    // 不设 preserveDrawingBuffer(卡片要求)。
    onFirstFrame: () => resolveFirstFrame(),
  })
  rendererInstance = renderer

  const shell = new VideoShell(scene, {
    registry,
    onAction,
    onVideoRectChange: placeVideo,
    // #t216e 顶条返回透传(壳层 callVoid 隔离异常)。
    onBack: options.onBack,
  })
  shellRef = shell
  shellInstance = shell
  renderer.setScene(shell)
  renderer.mount(root)

  const semantic = new SemanticDomLayer(registry, {
    container: root,
    canvasLabel: 'GPU 视频阅读',
  })
  semanticInstance = semantic

  // 全屏监听 + 媒体事件 + 媒体加载(空/外部态不挂 src)。
  globalThis.document?.addEventListener('fullscreenchange', onFullscreenChange)
  if (el) {
    el.addEventListener('loadedmetadata', onLoadedMetadata)
    el.addEventListener('durationchange', onDurationChange)
    el.addEventListener('timeupdate', onTimeUpdate)
    el.addEventListener('play', onPlayEvent)
    el.addEventListener('pause', onPauseEvent)
    el.addEventListener('ended', onEnded)
    el.addEventListener('error', onMediaElError)
  }
  if (initialPhase !== 'empty' && initialPhase !== 'external') attach(src)

  // 等首帧或无 WebGL2 状态(≤15s;超时清理 + 错误态 + reject 中文错误)。
  // 口径(写清):首帧超时只置错误态文案「视频加载超时」并走 onMediaError 上报一次,
  // 与媒体错误同路(本卡 options 无 onError 位)。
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
    shellInstance?.setState({ phase: 'error', errorText: '视频加载超时' })
    fire(options.onMediaError, { reason: '视频加载超时', permanent: false })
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

  const handle: GpuVideoReaderHandle = {
    root,
    get video(): HTMLVideoElement {
      return videoEl
    },
    get shell(): VideoShell {
      return shell
    },
    rendererState: () => {
      const state = rendererInstance?.state()
      if (!state) return null
      return { webgl2: state.webgl2, status: state.status }
    },
    statePublic: (): GpuVideoReaderStateView => {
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
    setMuted: (muted: boolean) => {
      if (destroyed || !el) return
      el.muted = muted
    },
    setSrc: (nextSrc: string) => setSrc(nextSrc),
    toggleFullscreen: () => toggleFullscreen(),
    getMedia: () => el,
  }
  return handle
}
