// #201a 阅读器壳层验收夹具:静态页 reader-shell-smoke.html 加载本文件,暴露 window.__SHELL__ 测试接口。
// 只承担 DOM/装配:建 host、开 renderer、把 E2E 的章节数据喂给 ReaderShell,并挂不可见语义 DOM 层;
// 所有壳层逻辑都在 ReaderShell 内(本文件不绘制、不排版权限)。

import { createRenderer } from './index'
import type { SharedRenderer } from './index'
import { SemanticDomLayer } from './semantic-dom'
import { ReaderShell } from './reader-shell'
import type { ReaderShellOptions } from './reader-shell'
import type { ParagraphAnchor, ScrollChapter } from '../../core/reader/scroll-session'
import type { ReaderSettings } from './reader-scene'
import type { ReaderMoreState, ReaderMoreAction } from '../../core/reader/reader-more'

export interface ShellOpenOptions {
  order: number[]
  startChapter: number
  chapters: Array<{ index: number; title: string; text: string }>
  bookName: string
  bookPercent?: number
  pointerCoarse?: boolean
  initialChromeVisible?: boolean
  nightActive?: boolean
  moreState?: Partial<ReaderMoreState>
  uiTheme?: 'light' | 'sepia' | 'dark'
  tapZones?: number[]
  settings?: Partial<ReaderSettings>
  theme?: { paper: [number, number, number, number]; text: [number, number, number, number] }
  anchor?: ParagraphAnchor | null
  maxChapters?: number
  maxChars?: number
  /** E2E 用:loadChapter 对存在章节延迟该毫秒数后返回(默认 0)。 */
  loadDelayMs?: number
}

/** 壳层回调事件日志(供 E2E 断言按钮/条目动作确实转发)。 */
export interface ShellEvent {
  type: 'back' | 'search' | 'toc' | 'settings' | 'fullscreen' | 'night' | 'more-action' | 'tap-action'
  action?: ReaderMoreAction
  code?: number
}

const hostNode = document.getElementById('shell-host')
if (!hostNode) throw new Error('reader-shell-smoke: 缺少 #shell-host')
const host: HTMLElement = hostNode

let shell: ReaderShell | null = null
let renderer: SharedRenderer | null = null
let semantic: SemanticDomLayer | null = null
let eventLog: ShellEvent[] = []
let openError: string | null = null

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

async function open(options: ShellOpenOptions): Promise<void> {
  // 重开前先彻底销毁旧实例(画布、纹理缓存、场景、语义层),保证宿主内永远只有一张画布。
  if (semantic) {
    semantic.destroy()
    semantic = null
  }
  if (renderer) {
    renderer.destroy()
    renderer = null
  }
  shell = null
  host.innerHTML = ''
  eventLog = []
  openError = null

  const chapterMap = new Map<number, ScrollChapter>(options.chapters.map((c) => [c.index, c]))
  const loadDelayMs = Number.isFinite(options.loadDelayMs) ? (options.loadDelayMs as number) : 0
  const shellOptions: ReaderShellOptions = {
    order: options.order,
    startChapter: options.startChapter,
    initialChapter: chapterMap.get(options.startChapter) ?? null,
    loadChapter: async (index: number) => {
      const ch = chapterMap.get(index) ?? null
      if (ch && loadDelayMs > 0) await new Promise((r) => setTimeout(r, loadDelayMs))
      return ch
    },
    maxChapters: options.maxChapters,
    maxChars: options.maxChars,
    anchor: options.anchor ?? null,
    settings: options.settings,
    theme: options.theme,
    tapZones: options.tapZones,
    bookName: options.bookName,
    bookPercent: options.bookPercent,
    pointerCoarse: options.pointerCoarse,
    initialChromeVisible: options.initialChromeVisible,
    nightActive: options.nightActive,
    moreState: options.moreState,
    uiTheme: options.uiTheme,
    // 回调全部进事件日志;动作码 0 由 ReaderShell 吞掉,不会出现在这里。
    onBack: () => eventLog.push({ type: 'back' }),
    onSearch: () => eventLog.push({ type: 'search' }),
    onToc: () => eventLog.push({ type: 'toc' }),
    onOpenSettings: () => eventLog.push({ type: 'settings' }),
    onFullscreen: () => eventLog.push({ type: 'fullscreen' }),
    onNightToggle: () => eventLog.push({ type: 'night' }),
    onMoreAction: (action) => eventLog.push({ type: 'more-action', action }),
    onTapAction: (code) => eventLog.push({ type: 'tap-action', code }),
  }
  shell = new ReaderShell(shellOptions)

  let firstFrameResolve: () => void = () => {}
  const firstFrame = new Promise<void>((resolve) => {
    firstFrameResolve = resolve
  })
  renderer = createRenderer({
    clearColor: [15, 18, 23, 255],
    preserveDrawingBuffer: true,
    onFirstFrame: () => firstFrameResolve(),
  })
  renderer.setScene(shell)
  renderer.mount(host)
  // 语义 DOM 层:有 WebGL2 时随画布存在;错误页路径无 canvas,层照常可用(canvas 为 null)。
  semantic = new SemanticDomLayer(shell.registry, { container: host, canvasLabel: '阅读器壳层' })
  await Promise.race([
    firstFrame,
    new Promise((_, reject) => setTimeout(() => reject(new Error('首帧超时')), 15000)),
  ])
  await nextFrame()
  await nextFrame()
  await shell.flush()
}

function state(): Record<string, unknown> {
  const rs = renderer ? renderer.state() : null
  const base: Record<string, unknown> = {
    webgl2: rs?.webgl2 ?? false,
    status: rs?.status ?? 'idle',
    hostWidth: host.clientWidth,
    hostHeight: host.clientHeight,
  }
  if (!shell) return { ...base, reader: null }
  return { ...base, ...shell.statePublic() }
}

/** 语义 DOM 层快照(与 controls-smoke 同口径)。 */
function semanticDom(): unknown {
  const cont = document.getElementById('mo-semantic-dom')
  const canvas = document.querySelector('canvas')
  const readNodes = (): unknown[] => {
    if (!cont) return []
    return [...cont.querySelectorAll('[data-semantic-id]')].map((el) => {
      const e = el as HTMLElement
      const px = (v: string): number | null => (v === '' ? null : Number.parseFloat(v))
      return {
        id: e.id,
        role: e.getAttribute('role'),
        name: e.getAttribute('aria-label'),
        disabled: e.getAttribute('aria-disabled'),
        selected: e.getAttribute('aria-selected'),
        expanded: e.getAttribute('aria-expanded'),
        checked: e.getAttribute('aria-checked'),
        busy: e.getAttribute('aria-busy'),
        invalid: e.getAttribute('aria-invalid'),
        modal: e.getAttribute('aria-modal'),
        focused: e.getAttribute('data-focused'),
        left: px(e.style.left),
        top: px(e.style.top),
        width: px(e.style.width),
        height: px(e.style.height),
      }
    })
  }
  return {
    active: !!semantic,
    container: cont
      ? {
          opacity: getComputedStyle(cont).opacity,
          pointerEvents: getComputedStyle(cont).pointerEvents,
          display: getComputedStyle(cont).display,
          visibility: getComputedStyle(cont).visibility,
          ariaHidden: cont.getAttribute('aria-hidden'),
          nodeCount: cont.querySelectorAll('[data-semantic-id]').length,
          nodes: readNodes(),
        }
      : null,
    canvas: canvas
      ? {
          role: canvas.getAttribute('role'),
          activedescendant: canvas.getAttribute('aria-activedescendant'),
        }
      : null,
  }
}

function events(): ShellEvent[] {
  return [...eventLog]
}

/** 改 host 尺寸并等渲染器把画布 backing 跟上新 css 尺寸(ResizeObserver 生效)。 */
async function setHostSize(width: number, height: number): Promise<void> {
  host.style.width = `${width}px`
  host.style.height = `${height}px`
  const t0 = performance.now()
  while (performance.now() - t0 < 3000) {
    await nextFrame()
    const rs = renderer ? renderer.state() : null
    if (rs && rs.webgl2 && Math.abs(rs.dpr * width - rs.canvasWidth) < 2) break
  }
  await nextFrame()
  await nextFrame()
}

function setPointerCoarse(coarse: boolean): void {
  shell?.setPointerCoarse(coarse)
}

function setBookInfo(info: { name?: string; percent?: number }): void {
  shell?.setBookInfo(info)
}

function setMoreState(partial: Partial<ReaderMoreState>): void {
  shell?.setMoreState(partial)
}

function setNightActive(active: boolean): void {
  shell?.setNightActive(active)
}

function setUiTheme(theme: 'light' | 'sepia' | 'dark'): void {
  shell?.setUiTheme(theme)
}

async function flush(): Promise<void> {
  await shell?.flush()
}

function openMore(): void {
  shell?.openMore()
}

function closeMore(): void {
  shell?.closeMore()
}

function destroy(): void {
  if (semantic) {
    semantic.destroy()
    semantic = null
  }
  if (renderer) {
    renderer.destroy()
    renderer = null
  }
  shell = null
  host.innerHTML = ''
  eventLog = []
}

const api = {
  get openError() {
    return openError
  },
  open,
  state,
  semanticDom,
  events,
  setHostSize,
  setPointerCoarse,
  setBookInfo,
  setMoreState,
  setNightActive,
  setUiTheme,
  flush,
  openMore,
  closeMore,
  destroy,
}

;(window as unknown as { __SHELL__: typeof api }).__SHELL__ = api

// 页面级未捕获错误如实暴露给 E2E(不静默)。
window.addEventListener('error', (e) => {
  openError = e.message
})