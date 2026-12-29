// #t204b2 生产文字阅读挂载控制器:纯 TS 模块(卡片 /tmp/cards/t204b2.md §4)。
// 职责:ReaderShell + GpuTextChapterLoader + 六桥接线 + 阅读进度 600ms 防抖落盘 +
// 首帧/无 WebGL2 不挂起 + 外部回调异常隔离。
// 约束:不写死任何 window 全局挂载(mountGpuTextReader 是纯函数式入口);
// 不改 ReaderShell/Render 层/适配模块;不新增全局键盘/输入监听(输入全由现有层处理)。

import type { ReaderMoreAction } from '../../core/reader/reader-more'
import type { ParagraphAnchor, ScrollChapter } from '../../core/reader/scroll-session'
import type { ReaderSettings } from '../../core/reader/settings'
import { createRenderer, SemanticDomLayer } from '../render/index'
import type { SharedRenderer } from '../render/index'
import type { ReaderReadingProgress } from '../render/reader-scene'
import { ReaderShell } from '../render/reader-shell'
import type { ReaderShellOptions, ReaderShellStateView } from '../render/reader-shell'
import type { ReaderStatusSpec } from '../render/ui-reader-status'
import { themeToSceneTheme } from '../render/reader-settings'
import {
  buildSaveProgressParams,
  createGpuTextChapterLoader,
  readableChapterOrder,
} from './gpu-text-reader-adapter'
import type {
  GpuTextBook,
  GpuTextCall,
  GpuTextChapter,
  GpuTextChapterLoader,
} from './gpu-text-reader-adapter'

/** 进度落盘防抖窗口(卡 §4 条目5:600ms)。 */
const SAVE_DEBOUNCE_MS = 600
/** 首帧等待上限(卡 §4 条目6:≤15s;超时清理并 reject)。 */
const FIRST_FRAME_TIMEOUT_MS = 15000

/** 挂载选项:书籍/目录/设置/RPC 通道 + 初始状态 + 外部回调(全部异常隔离)。 */
export interface GpuTextReaderMountOptions {
  /** 注入的 RPC 通道(与宿主 call(method, params) 同形);六桥与章节加载全走它。 */
  call: GpuTextCall
  /** 书籍摘要;必须含 id 与 origin,否则挂载 reject。 */
  book: GpuTextBook
  /** 目录(可含卷分隔/无 url 条目;可读章序由 readableChapterOrder 计算)。 */
  chapters: readonly GpuTextChapter[]
  /** 完整阅读设置(载入 loader 与 shell;设置变化经 onSettingsApplied 更新)。 */
  settings: ReaderSettings
  /** 起始章序号(须在可读章序内;缺省取可读章序首章)。 */
  initialChapter?: number
  /** 打开时的段落锚点(须在可读章序内;优先级高于 initialChapter;原样传场景)。 */
  initialAnchor?: ParagraphAnchor | null
  /** 全书进度百分比 0..100(底条「全书 NN%」)。 */
  initialBookPercent?: number
  /** 粗指针(触屏)判定;缺省 false。 */
  pointerCoarse?: boolean
  /** 初始是否显示壳层;缺省 false。 */
  initialChromeVisible?: boolean
  /** 注入浏览器音色列表(设置面板音色按钮循环用);缺省 []。 */
  ttsVoices?: Array<{ voiceURI: string; name: string; lang: string }>
  /** 顶条返回。 */
  onBack?: () => void
  /** 底条目录(始终回调外部)。 */
  onToc?: () => void
  /** rail 全屏(只上报)。 */
  onFullscreen?: () => void
  /** rail 夜间切换(只上报)。 */
  onNightToggle?: () => void
  /** 顶条设置(无 settingsBridge 时的旧行为;本模块恒有桥,仅透传)。 */
  onOpenSettings?: () => void
  /** 顶条搜索(有 searchBridge 时壳层内开面板;仅透传)。 */
  onSearch?: () => void
  /** more 面板中无桥接处理的条目动作(如 review/edit)。 */
  onMoreAction?: (action: ReaderMoreAction) => void
  /** 阅读进度回调(先于防抖落盘转发;异常隔离)。 */
  onReadingProgress?: (progress: ReaderReadingProgress) => void
  /** 设置应用完成(先更新内部 currentSettings 再转发;异常隔离)。 */
  onSettingsApplied?: (settings: ReaderSettings) => void
}

/** 挂载句柄:shell/root/loader 只读透出 + 渲染器状态 + flush/destroy。 */
export interface GpuTextReaderHandle {
  readonly shell: ReaderShell
  readonly root: HTMLElement
  readonly loader: GpuTextChapterLoader
  /** 渲染器实时状态(webgl2/status);destroy 后为 null。 */
  rendererState(): { webgl2: boolean; status: string } | null
  /** 壳层+场景状态视图(同 ReaderShell.statePublic)。 */
  statePublic(): ReaderShellStateView
  /** #t216c 状态条:常驻状态(null = 清空;多条同显用 setStatuses)。 */
  setStatus(status: ReaderStatusSpec | null): void
  /** #t216c 常驻状态整批替换(章节错误/媒体回退/低对比/空章节可同显)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void
  /** #t216c 瞬时提示 toast(showReaderHint;autoDismissMs 到期自动消失)。 */
  showToast(status: ReaderStatusSpec): void
  /** #t216c 加载占位槽(挂载期控制器自绘「加载中…」;App 一般不碰)。 */
  setLoading(status: ReaderStatusSpec | null): void
  /** #t216c 状态观测(冒烟/E2E 断言用;副本)。 */
  statusView(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null }
  /** 等壳层绘制 flush,并把待存进度立即落盘一次(发完清防抖定时器)。 */
  flush(): Promise<void>
  /** 幂等销毁:立即发待存进度→清定时器→loader/shell/semantic/renderer 释放→移除 root。 */
  destroy(): void
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })

/**
 * 把生产文字阅读挂进 host:创建子 root、装配 ReaderShell/章节加载器/六桥、
 * 等首帧(或无 WebGL2 状态)后 resolve;无 WebGL2 也正常 resolve(错误页由渲染器
 * 显示,statePublic 正常可读)。host 既有子节点不被覆盖(只追加);销毁时只移除自己的 root。
 */
export async function mountGpuTextReader(
  host: HTMLElement,
  options: GpuTextReaderMountOptions,
): Promise<GpuTextReaderHandle> {
  const { call, book, chapters, settings } = options

  // ---- 1) 参数校验:清晰中文 Error,不抛在渲染循环 ----
  if (!book || !book.id || !book.origin) {
    throw new Error('挂载失败:书籍必须同时提供 id 与 origin')
  }
  const order = readableChapterOrder(chapters)
  if (order.length === 0) {
    throw new Error('挂载失败:目录中没有可读章节(卷分隔或无 url 的条目会被跳过)')
  }
  let startChapter = order[0]
  const anchorChapter = options.initialAnchor?.chapterIndex
  if (typeof anchorChapter === 'number' && order.includes(anchorChapter)) {
    startChapter = anchorChapter
  } else if (typeof options.initialChapter === 'number' && order.includes(options.initialChapter)) {
    startChapter = options.initialChapter
  }
  const startUrl = chapters[startChapter]?.url ?? ''

  // ---- 2) 子 root:host 内只追加,不清既有子节点 ----
  const root = document.createElement('div')
  root.style.position = 'relative'
  root.style.width = '100%'
  root.style.height = '100%'
  root.style.overflow = 'hidden'
  host.appendChild(root)

  let destroyed = false
  let shellInstance: ReaderShell | null = null
  let semanticInstance: SemanticDomLayer | null = null
  let rendererInstance: SharedRenderer | null = null
  let loaderInstance: GpuTextChapterLoader | null = null

  /** 仅首帧超时失败路径使用:释放已创建的一切并移除 root。 */
  const teardown = (): void => {
    destroyed = true
    try {
      loaderInstance?.dispose()
    } catch {
      /* dispose 幂等 */
    }
    try {
      shellInstance?.unmount()
    } catch {
      /* unmount 幂等 */
    }
    try {
      semanticInstance?.destroy()
    } catch {
      /* destroy 幂等 */
    }
    try {
      rendererInstance?.destroy()
    } catch {
      /* destroy 幂等 */
    }
    root.remove()
  }

  // ---- 5a) 进度:先转发外部回调(异常隔离),再入队最新参数,600ms 防抖落盘 ----
  let pendingSaveParams: Record<string, unknown> | null = null
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  const sendPendingSave = (): void => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    const params = pendingSaveParams
    pendingSaveParams = null
    if (params === null) return
    // RPC 失败不抛不卡(卡 §4 条目5);之后无未处理 rejection。
    void Promise.resolve(call('saveProgress', params)).catch(() => undefined)
  }

  const handleReadingProgress = (progress: ReaderReadingProgress): void => {
    if (destroyed) return
    if (options.onReadingProgress) {
      try {
        options.onReadingProgress(progress)
      } catch {
        // 异常隔离:外部回调抛错不影响进度落盘(卡 §4 条目7)。
      }
    }
    const params = buildSaveProgressParams({
      bookId: book.id,
      chapters,
      progress,
      currentChapter: { title: progress.chapterTitle, url: startUrl },
    })
    if (params === null) return
    // 队列只保留最新参数;防抖窗口内重复变化只重置定时器。
    pendingSaveParams = params
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      sendPendingSave()
    }, SAVE_DEBOUNCE_MS)
  }

  // ---- 3) 章节加载器:getSettings 读 currentSettings(设置变化即时生效) ----
  let currentSettings: ReaderSettings = { ...settings }
  let cachedPinyinMap: Record<string, string> | null = null

  const loader = createGpuTextChapterLoader({
    call,
    getBook: () => book,
    getChapters: () => chapters,
    getSettings: () => currentSettings,
    onPinyinMap: (map) => {
      if (shellInstance) shellInstance.setPinyinMap(map)
      else cachedPinyinMap = map
    },
  })
  loaderInstance = loader

  // #t216c 初始章加载不再阻塞壳层构造:canvas + 「加载中…」状态条先上屏,
  // 加载完成后 openChapter 落地内容/锚点(失败 → 常驻错误状态条)。
  // 预取与壳层装配并行;shellLoadChapter 对起始章复用预取结果(不二次 RPC)。
  let initialChapter: ScrollChapter | null = null
  let initialFetchDone = false
  const initialPromise = (async (): Promise<ScrollChapter | null> => {
    try {
      initialChapter = await loader.loadChapter(startChapter)
    } catch {
      initialChapter = null
    }
    initialFetchDone = true
    return initialChapter
  })()
  const shellLoadChapter = async (index: number): Promise<ScrollChapter | null> => {
    if (index === startChapter && initialFetchDone) return initialChapter
    return loader.loadChapter(index)
  }

  // ---- 4) 壳层选项:六桥全用 options.call;回调全部异常隔离 ----
  const fire = (fn: (() => void) | undefined): void => {
    if (!fn) return
    try {
      fn()
    } catch {
      // 异常隔离:外部回调抛错不破坏壳层(卡 §4 条目7)。
    }
  }

  const shellOptions: ReaderShellOptions = {
    // #t217 M5:宿主根(渲染器 canvas 为其直接子元素);focusCanvas 兜底聚焦本地查询用。
    canvasHost: root,
    order,
    startChapter,
    initialChapter: null,
    loadChapter: shellLoadChapter,
    anchor: null,
    pinyinMap: loader.getPinyinMap(),
    theme: themeToSceneTheme(currentSettings.theme, currentSettings.customThemes),
    // 亮度由场景内绘制(#217 去掉外层 CSS brightness);挂载时先交代已保存的亮度。
    // 其余排版字段的初始下发牵动锚点恢复,留待独立票处理,不在本性能修复里改布局初值。
    settings: { readerBrightness: currentSettings.readerBrightness },
    onReadingProgress: handleReadingProgress,
    bookName: book.name ?? '',
    bookPercent: options.initialBookPercent,
    pointerCoarse: options.pointerCoarse,
    initialChromeVisible: options.initialChromeVisible,
    onBack: () => fire(options.onBack),
    onSearch: () => fire(options.onSearch),
    onToc: () => fire(options.onToc),
    onOpenSettings: () => fire(options.onOpenSettings),
    onFullscreen: () => fire(options.onFullscreen),
    onNightToggle: () => fire(options.onNightToggle),
    onMoreAction: (action) => {
      if (!options.onMoreAction) return
      try {
        options.onMoreAction(action)
      } catch {
        // 异常隔离。
      }
    },
    onSettingsApplied: (next) => {
      // 先更新内部 currentSettings(loader 后续取内容即用新设置),再转发外部。
      currentSettings = next
      if (options.onSettingsApplied) {
        try {
          options.onSettingsApplied(next)
        } catch {
          // 异常隔离:不破坏设置应用。
        }
      }
    },
    settingsBridge: {
      call,
      bookId: book.id,
      ttsVoices: options.ttsVoices ?? [],
      nativeHost: root,
    },
    notesBridge: { call, bookId: book.id, chapterUrl: startUrl, nativeHost: root },
    bookmarksBridge: { call, bookId: book.id, chapterUrl: startUrl },
    searchBridge: { call, bookId: book.id, nativeHost: root },
    // openUrl 缺省实现即 window.open(url,'_blank','noopener'),无需注入(卡 §4 条目8)。
    dictBridge: { call, nativeHost: root },
    speechBridge: { call, bookId: book.id },
    // #t204c1 目录桥:shell-toc 打开 GPU 目录面板(打开面板时重读 chapters 快照;
    // 原生输入叠层宿主 root;index 为目录数组下标,与 readableChapterOrder 同口径)。
    tocBridge: {
      chapters: () =>
        chapters.map((c, i) => ({
          index: i,
          title: c.title ?? '',
          isVolume: c.isVolume === true,
          url: c.url,
        })),
      nativeHost: root,
    },
  }

  // ---- 6) 渲染挂载:renderer → shell → semantic(容器与桥宿主均 root) ----
  let resolveFirstFrame: () => void = () => undefined
  const firstFrame = new Promise<void>((resolve) => {
    resolveFirstFrame = resolve
  })

  const renderer = createRenderer({
    clearColor: [15, 18, 23, 255],
    preserveDrawingBuffer: true,
    // onFirstFrame 在成功首帧/无 WebGL2/不可恢复三条路径都会触发(渲染器契约),
    // 因此只等它就覆盖「首帧或 no-webgl2/unrecoverable」;超时由外层 race 负责。
    onFirstFrame: () => resolveFirstFrame(),
  })
  rendererInstance = renderer

  const shell = new ReaderShell(shellOptions)
  shellInstance = shell

  // 初始章加载期间可能已缓存拼音(onPinyinMap 早于 shell 构造);补推一次(幂等)。
  if (cachedPinyinMap) shell.setPinyinMap(cachedPinyinMap)

  renderer.setScene(shell)
  renderer.mount(root)

  // #t216c 加载占位:canvas 上屏即显示「加载中…」GPU 状态条(旧 DOM「加载中…」的迁移位)。
  shell.setLoading({ tone: 'info', text: '加载中…', busy: true })

  const semantic = new SemanticDomLayer(shell.registry, {
    container: root,
    canvasLabel: 'GPU 文字阅读',
  })
  semanticInstance = semantic

  // 等首帧或无 WebGL2 状态(≤15s;超时清理 + reject 中文错误)。
  // #t217 M2:首帧超时 timer 句柄——race settle(成功/失败)后 finally 清 pending 超时
  // (与同文件 saveTimer 清理口径一致);回调 firing 后自 null,clearTimeout 幂等。
  let firstFrameTimer: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      firstFrame,
      new Promise<never>((_resolve, reject) => {
        firstFrameTimer = setTimeout(() => {
          firstFrameTimer = null
          reject(new Error(`首帧超时:${FIRST_FRAME_TIMEOUT_MS / 1000}s 内渲染器未出帧也未报告无 WebGL2 状态`))
        }, FIRST_FRAME_TIMEOUT_MS)
      }),
    ])
  } catch (err) {
    teardown()
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    if (firstFrameTimer !== null) {
      clearTimeout(firstFrameTimer)
      firstFrameTimer = null
    }
  }

  // 首帧后两帧 + flush(卡 §3.2 样板;无 WebGL2 时同样走到底)。
  await nextFrame()
  await nextFrame()
  await shell.flush()

  // #t216c 初始章落地:等预取完成 → openChapter 落内容+锚点;失败 → 常驻错误状态条。
  // (openChapter 内部经 shellLoadChapter 复用预取结果,不二次 RPC;销毁竞态下空转无害。)
  await initialPromise
  if (!destroyed) {
    if (initialChapter) {
      await shell.reader.openChapter(startChapter, options.initialAnchor ?? null)
      shell.setLoading(null)
    } else {
      shell.setLoading(null)
      shell.setStatus({ tone: 'error', text: '本章加载失败，请重试' })
    }
    await shell.flush()
  }

  // ---- 句柄 ----
  const handle: GpuTextReaderHandle = {
    shell,
    root,
    loader,
    rendererState: () => {
      const state = rendererInstance?.state()
      if (!state) return null
      return { webgl2: state.webgl2, status: state.status }
    },
    statePublic: () => shell.statePublic(),
    setStatus: (status) => shell.setStatus(status),
    setStatuses: (specs) => shell.setStatuses(specs),
    showToast: (status) => shell.showToast(status),
    setLoading: (status) => shell.setLoading(status),
    statusView: () => shell.statusView(),
    flush: async () => {
      if (destroyed) return
      await shell.flush()
      // 待存进度立即落盘一次(若有);sendPendingSave 内部清防抖定时器。
      sendPendingSave()
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      // 先立即发待存进度(不等返回),再清定时器与释放各层。
      sendPendingSave()
      try {
        loader.dispose()
      } catch {
        /* 幂等 */
      }
      try {
        shell.unmount()
      } catch {
        /* 幂等 */
      }
      try {
        semantic.destroy()
      } catch {
        /* 幂等 */
      }
      try {
        renderer.destroy()
      } catch {
        /* 幂等 */
      }
      root.remove()
    },
  }
  return handle
}
