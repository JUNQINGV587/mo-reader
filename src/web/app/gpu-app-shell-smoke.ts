// #t205a GPU 应用壳冒烟页入口:window.__APPSHELL__ API + 首页夹具。
// 仅供 test/e2e/host/gpu-app-shell-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §5):todayLabel='12 月 23 日 · 周二'、greeting='晚上好'、
// readPrompt='今晚读点什么'、continueBook{id:'b1',name:'三体',chapterIndex:2,
// timeLabel:'昨天',percent:42}、updates 3 本、shelfCount=7、stats 完整、
// links{rssUnread:3,notesCount:5,sourcesCount:2}、version='v0.3.0-e2e'。

import {
  mountGpuAppShell,
  type GpuAppDialog,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-app-shell-host')
if (!hostEl) throw new Error('gpu-app-shell-smoke: 缺少 #gpu-app-shell-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

function fixtureHome(overrides?: Partial<GpuHomeView>): GpuHomeView {
  return {
    phase: 'ready',
    todayLabel: '12 月 23 日 · 周二',
    greeting: '晚上好',
    readPrompt: '今晚读点什么',
    continueBook: { id: 'b1', name: '三体', chapterIndex: 2, timeLabel: '昨天', percent: 42 },
    updates: [
      // b1:有 chapterLabel → 『更新 黑暗森林』
      { id: 'b1', name: '三体', chapterIndex: 2, chapterLabel: '黑暗森林', timeLabel: '昨天', percent: 42 },
      // b2:只有 chapterIndex → 『更新 11 章』
      { id: 'b2', name: '球形闪电', chapterIndex: 11, timeLabel: '2 天前', percent: 18 },
      // b3:两者皆无 → 宿主 updateLabel 兜底
      { id: 'b3', name: '带上她的眼睛', timeLabel: '3 天前', percent: 8, updateLabel: '更新 第 9 章' },
    ],
    shelfCount: 7,
    stats: {
      today: '45 分',
      todayDelta: '比昨天多 12 分',
      streak: '6 天',
      streakFootnote: '再读 1 天破纪录',
      total: '12.5 时',
      totalFootnote: '共 23 本书',
    },
    links: { rssUnread: 3, notesCount: 5, sourcesCount: 2 },
    ...(overrides ?? {}),
  }
}

// ---------- 事件记录 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuAppShellOptions>,
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  // 具体回调内联(卡契约:onNavigate/onHomeAction 必选、onRefresh 可选)——
  // Partial 展开会把必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    version: 'v0.3.0-e2e',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onRefresh: () => eventLog.push({ type: 'refresh' }),
  }
  const options: GpuAppShellOptions = { ...base, ...(overrides ?? {}) }
  try {
    handle = await mountGpuAppShell(host, options)
    return state()
  } catch (err) {
    openError = err instanceof Error ? err.message : String(err)
    handle = null
    throw err
  }
}

function state(): Record<string, unknown> {
  const rootEl = handle ? handle.root : lastRoot
  const out: Record<string, unknown> = {
    opened: handle !== null,
    rootExists: rootEl?.isConnected ?? false,
    error: openError,
  }
  if (handle) Object.assign(out, handle.statePublic())
  return out
}

function rendererState(): Record<string, unknown> | null {
  if (!handle) return null
  const rs = handle.statePublic().rendererState
  return rs
    ? {
        status: rs.status,
        webgl2: rs.webgl2,
        glLost: rs.glLost,
        contextGeneration: rs.contextGeneration,
        frameCount: rs.frameCount,
        canvasWidth: rs.canvasWidth,
        canvasHeight: rs.canvasHeight,
        errorReason: rs.errorReason,
      }
    : null
}

const px = (v: string): number | null => (v === '' ? null : parseFloat(v))

function semanticDom(): {
  active: boolean
  container: {
    opacity: string
    pointerEvents: string
    display: string
    visibility: string
    ariaHidden: string | null
    nodeCount: number
    nodes: Array<Record<string, unknown>>
  } | null
  canvas: { width: number; height: number; ariaLabel: string | null; role: string | null } | null
} {
  const cont = document.getElementById(SEMANTIC_CONTAINER_ID)
  const canvas = host.querySelector('canvas')
  const canvasInfo = canvas
    ? {
        width: (canvas as HTMLCanvasElement).width,
        height: (canvas as HTMLCanvasElement).height,
        ariaLabel: canvas.getAttribute('aria-label'),
        role: canvas.getAttribute('role'),
      }
    : null
  if (!cont) return { active: false, container: null, canvas: canvasInfo }
  const style = getComputedStyle(cont)
  const nodes = Array.from(cont.querySelectorAll(`[${SEMANTIC_ID_ATTR}]`)).map((e) => {
    const el = e as HTMLElement
    return {
      id: el.id,
      role: el.getAttribute('role'),
      name: el.getAttribute('aria-label'),
      disabled: el.getAttribute('aria-disabled'),
      selected: el.getAttribute('aria-selected'),
      expanded: el.getAttribute('aria-expanded'),
      checked: el.getAttribute('aria-checked'),
      busy: el.getAttribute('aria-busy'),
      invalid: el.getAttribute('aria-invalid'),
      modal: el.getAttribute('aria-modal'),
      focused: el.getAttribute(FOCUSED_ATTR),
      left: px(el.style.left),
      top: px(el.style.top),
      width: px(el.style.width),
      height: px(el.style.height),
    }
  })
  return {
    active: true,
    container: {
      opacity: style.opacity,
      pointerEvents: style.pointerEvents,
      display: style.display,
      visibility: style.visibility,
      ariaHidden: cont.getAttribute('aria-hidden'),
      nodeCount: nodes.length,
      nodes,
    },
    canvas: canvasInfo,
  }
}

function events(): EventEntry[] {
  return eventLog.slice()
}

function clearEvents(): void {
  eventLog = []
}

function updateHome(view?: Partial<GpuHomeView>): void {
  handle?.updateHome(fixtureHome(view))
}

function setStatus(text: string, alert = false): void {
  handle?.setStatus(text, alert)
}

function showToast(text: string): void {
  handle?.showToast(text)
}

function openDialog(overrides?: Partial<GpuAppDialog>): void {
  const spec: GpuAppDialog = {
    id: 'd1',
    name: '确认操作',
    body: '确定要刷新首页吗？',
    confirmLabel: '确定',
    cancelLabel: '取消',
    onConfirm: () => eventLog.push({ type: 'dialog-confirm', id: 'd1' }),
    ...(overrides ?? {}),
  }
  handle?.openDialog(spec)
}

function closeDialog(): void {
  handle?.closeDialog()
}

/** #t216b 原更新对话框(busy/error/正文/额外钮等);保留焦点。 */
function updateDialog(overrides?: Partial<GpuAppDialog>): void {
  handle?.updateDialog(overrides ?? {})
}

/** #t216b 关于样式对话框夹具:多行正文 + 额外按钮「清空」+ 隐藏取消
 *  (对应生产 openAbout 形态)。回调在 bundle 闭包内挂 eventLog——
 *  E2E 经 evaluate 传函数拿不到闭包变量,故用专用夹具而非 openDialog 覆盖。 */
function openAboutStyleDialog(): void {
  handle?.openDialog({
    id: 'd2',
    name: '关于与日志',
    body: '',
    lines: ['墨读 v0.3.0-e2e · Node test · linux', '最近错误', '暂无记录'],
    confirmLabel: '关闭',
    hideCancel: true,
    extraLabel: '清空',
    onConfirm: () => eventLog.push({ type: 'dialog-confirm', id: 'd2' }),
    onExtra: () => eventLog.push({ type: 'dialog-extra', id: 'd2' }),
  })
}

function scrollTo(offset: number): void {
  handle?.scrollTo(offset)
}

async function flush(): Promise<void> {
  if (handle) await handle.flush()
}

// ---------- window.__APPSHELL__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateHome,
  setStatus,
  showToast,
  openDialog,
  closeDialog,
  updateDialog,
  openAboutStyleDialog,
  scrollTo,
  rendererState,
  flush,
  destroy: close,
}

;(window as unknown as { __APPSHELL__: typeof api }).__APPSHELL__ = api
