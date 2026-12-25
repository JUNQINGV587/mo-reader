// #t211a GPU 我的页(profile)统计场景冒烟页入口:window.__PROFILE__ API + 阅读足迹夹具。
// 仅供 test/e2e/host/gpu-profile-smoke.html 使用;不是生产 App 路径。
// 夹具口径(卡 §5):默认 hasStats 全卡(热力 ≥70 天含 0/多档、近 7 天、时段 24 值、
// 排行 55 本含 1 条 deleted 触发 stats-more、会话 9 条触发 slice 8、快捷 4 钮、摘要 3 格)。
// 变体经 open/updateProfile 覆盖(busy 加载态 / error 错误态 / 空态);动作回显 events()
// (宿主回写=updateProfile 推送)。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
} from './gpu-app-shell'
import type {
  GpuProfileView,
  ProfileBook,
  ProfileDay,
  ProfileHeatDay,
  ProfileSettingsState,
  ProfileAutoTaskState,
  NoteItem,
  ProfileSession,
} from './gpu-profile-bindings'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-profile-host')
if (!hostEl) throw new Error('gpu-profile-smoke: 缺少 #gpu-profile-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六']

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 本地 Date → YYYY-MM-DD(避免 UTC 偏移)。 */
function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 基准「今天」:2026-12-25(本地),夹具日期均相对它生成,保证确定性。 */
function baseDate(offsetDays = 0): Date {
  const d = new Date(2026, 11, 25)
  d.setDate(d.getDate() + offsetDays)
  return d
}

const fixtureHome = (): GpuHomeView => ({
  phase: 'ready',
  todayLabel: '12 月 25 日 · 周五',
  greeting: '晚上好',
  readPrompt: '今晚读点什么',
  continueBook: null,
  updates: [],
  shelfCount: 7,
  stats: null,
  links: { rssUnread: 4, notesCount: 0, sourcesCount: 5 },
})

/** 近 7 天(oldest→newest,末日=今天);ms 含 0 日。 */
function fixtureLast7Days(): ProfileDay[] {
  const ms = [3600000, 0, 5400000, 7200000, 0, 9000000, 4500000]
  const out: ProfileDay[] = []
  for (let i = 6; i >= 0; i--) {
    const d = baseDate(-i)
    out.push({ date: fmtDate(d), label: WEEK_LABELS[d.getDay()], ms: ms[6 - i] })
  }
  return out
}

/** 热力 ≥70 天(含 0 与 1–4 档);level=(i*7+3)%5 循环铺满 5 档。 */
function fixtureHeat(): ProfileHeatDay[] {
  const levels = [0, 300000, 1200000, 2400000, 4200000]
  const out: ProfileHeatDay[] = []
  for (let i = 69; i >= 0; i--) {
    out.push({ date: fmtDate(baseDate(-i)), ms: levels[(i * 7 + 3) % 5] })
  }
  return out
}

/** 时段 24 值(晚间高峰;全 0 时时段卡走空态文案)。 */
function fixtureHours(): number[] {
  return [0, 0, 0, 0, 0, 0, 0, 1200000, 600000, 300000, 900000, 600000,
    1800000, 2400000, 900000, 600000, 1200000, 1800000, 2400000, 3600000,
    5400000, 7200000, 4800000, 1200000]
}

/** 排行 55 本(readMs 降序;i===2 为 deleted;部分 chapterTitle/lastReadAt 空)。 */
function fixtureBooks(): ProfileBook[] {
  const out: ProfileBook[] = []
  for (let i = 0; i < 55; i++) {
    out.push({
      bookId: `bk-${i}`,
      name: `测试书目 ${i + 1}`,
      readMs: 3600000 * (55 - i),
      percent: (i * 7) % 101,
      chapterTitle: i % 3 === 0 ? '' : `第 ${(i % 20) + 1} 章 夜航`,
      chapterIndex: i % 20,
      lastReadAt: i % 5 === 0 ? '' : fmtDate(baseDate(-(i % 20))),
      deleted: i === 2,
    })
  }
  return out
}

/** 会话 9 条(i===3 bookName 空 → 未知书目回退;触发 slice 8)。 */
function fixtureSessions(): ProfileSession[] {
  const out: ProfileSession[] = []
  for (let i = 0; i < 9; i++) {
    const day = fmtDate(baseDate(-i))
    const startH = 20 - i
    out.push({
      bookId: `bk-${i}`,
      bookName: i === 3 ? '' : `测试书目 ${i + 1}`,
      start: `${day}T${pad2(Math.max(0, startH))}:15:00`,
      end: `${day}T${pad2(Math.max(0, startH))}:45:00`,
      ms: 1800000 + i * 60000,
      chapterTitle: i % 2 === 0 ? `第 ${i + 1} 章` : '',
    })
  }
  return out
}

/** #t211b 笔记 3 条:underline 带 quote;note 有 quote+content(bookName/chapterTitle
 * 空 → meta 回退未知书目/第 N 章);note 空 quote+content → 「（空）」分支。 */
function fixtureNotes(): NoteItem[] {
  return [
    {
      id: 'n-1', type: 'underline', quote: '夜航段落里的划线摘录',
      bookName: '测试书目 1', chapterTitle: '第 3 章 夜航', chapterIndex: 2,
      updatedAt: '2026-12-24T21:15:00',
    },
    {
      id: 'n-2', type: 'note', quote: '另一段引文', content: '已有笔记正文',
      bookName: '', chapterTitle: '', chapterIndex: 4,
      createdAt: '2026-12-23T08:00:00',
    },
    {
      id: 'n-3', type: 'note', quote: '', content: '',
      bookName: '测试书目 55', chapterTitle: '第 55 章', chapterIndex: 54,
      updatedAt: '2026-12-22T19:40:00',
    },
  ]
}

/** #t211b 设置入口卡数据(五字段全有值;theme=sepia 验证选中态)。 */
function fixtureSettings(): ProfileSettingsState {
  return {
    storageSummary: '存储占用 1.2 GB（媒体缓存 300 MB）',
    quotaWarning: '媒体缓存已用 92%，接近配额，建议按书清理',
    version: 'v0.3.0-e2e',
    dataDir: '/data/reader-data',
    theme: 'sepia',
  }
}

/** #t211b 自动任务卡数据(enabled/60 分钟/shelf;notice 空 → last 态显示)。 */
function fixtureAutoTask(): ProfileAutoTaskState {
  return {
    enabled: true,
    intervalMinutes: 60,
    target: 'shelf',
    busy: false,
    notice: '',
    lastAt: '2026-12-25 12:30',
    lastMessage: '书架目录已更新',
  }
}

/** #t211d WebDAV 卡夹具(缺省=已配置空闲;各态经 setWebdav 增量合并)。 */
function fixtureWebdav(): NonNullable<GpuProfileView['webdav']> {
  return {
    config: { url: 'https://dav.example.com/remote.php/dav/files/mo/', username: 'mo', hasPassword: true, allowPrivate: false },
    draft: { url: 'https://dav.example.com/remote.php/dav/files/mo/', username: 'mo', password: null, allowPrivate: false },
    saving: false,
    busy: false,
    message: '',
    error: '',
    clearOpen: false,
    test: null,
    latestBackup: { status: 'done', fileName: 'mo-reader-backup.tar.gz', id: 'bk-1' },
    transfer: { job: null, busy: false, message: '' },
    downloadName: '',
    downloadPassword: '',
  }
}

/** profile 视图夹具(缺省=hasStats 全卡;各态经 overrides 覆盖)。 */
function fixtureProfile(overrides?: Partial<GpuProfileView>): GpuProfileView {
  const base: GpuProfileView = {
    busy: false,
    error: '',
    hasStats: true,
    todayMs: 9000000,
    totalMs: 169200000,
    last30Ms: 648000000,
    streak: 12,
    hours: fixtureHours(),
    last7Days: fixtureLast7Days(),
    heat: fixtureHeat(),
    books: fixtureBooks(),
    booksExpanded: false,
    sessions: fixtureSessions(),
    shortcuts: { sourcesCount: 5, storageBytes: 1288490188, rssUnread: 4 },
    // -- #t211b 四卡缺省 --
    notes: { list: fixtureNotes(), busy: false, error: '' },
    noteEditor: { open: false, noteId: '', text: '', quote: '', busy: false },
    settings: fixtureSettings(),
    autoTask: fixtureAutoTask(),
    statsClear: { open: false, busy: false },
    // -- #t211c 备份卡 + 导入预览缺省(空闲:无 job/无下载;fontCount=2 有自定义字体) --
    backup: { job: null, busy: false, message: null, password: null, download: null, fontCount: 2 },
    backupImport: { job: null, busy: false, uploading: false, message: null, password: null },
    // -- #t211d WebDAV 卡缺省(已配置空闲;两态经 setWebdav 覆盖) --
    webdav: fixtureWebdav(),
  }
  return { ...base, ...(overrides ?? {}) }
}

// ---------- 事件记录 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null
/** 最近一次推送的 profile 视图(updateProfile 增量合并的基;open 时重置为夹具)。 */
let lastProfileView: GpuProfileView | null = null

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuAppShellOptions> & { profile?: Partial<GpuProfileView> | null },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  const profileOverrides = overrides?.profile
  lastProfileView = fixtureProfile(profileOverrides ?? undefined)
  const rest = { ...(overrides ?? {}) } as Record<string, unknown>
  delete rest.profile
  // 具体回调内联(卡契约:onNavigate/onProfileAction)——Partial 展开会把
  // 必选回调类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    profile: lastProfileView,
    version: 'v0.3.0-e2e',
    initialRoute: 'profile',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    // #t211b 动作记录带 payload(note-jump/edit/remove {id}、note-edit-text {value}、
    // profile-theme {name}、auto-task-enabled {checked}、interval/target {value})。
    onProfileAction: (action, payload) =>
      eventLog.push({ type: 'profile-action', action, payload: payload ?? null }),
  }
  const options: GpuAppShellOptions = { ...base, ...(rest as Partial<GpuAppShellOptions>) }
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

/** 像素采样(CSS 像素坐标;preserveDrawingBuffer:true 下 readPixels 最近一帧)。 */
function samplePixel(x: number, y: number): number[] | null {
  const canvas = host.querySelector('canvas') as HTMLCanvasElement | null
  if (!canvas) return null
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null
  if (!gl) return null
  const dpr = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1
  const dx = Math.round(x * dpr)
  // WebGL y 原点左下;CSS y 原点左上。
  const dy = Math.round((canvas.clientHeight - y) * dpr)
  if (dx < 0 || dy < 0 || dx >= canvas.width || dy >= canvas.height) return null
  const pix = new Uint8Array(4)
  gl.readPixels(dx, dy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pix)
  return [pix[0], pix[1], pix[2], pix[3]]
}

/** 区域墨迹计数(CSS 像素矩形;与纸色 #f8f5ee 差 > 8 计为墨迹)。 */
function regionInk(x: number, y: number, w: number, h: number): number | null {
  const canvas = host.querySelector('canvas') as HTMLCanvasElement | null
  if (!canvas) return null
  const box = canvas.getBoundingClientRect()
  if (box.width <= 0) return null
  const scale = canvas.width / box.width
  const c2 = document.createElement('canvas')
  c2.width = canvas.width
  c2.height = canvas.height
  const ctx = c2.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(canvas, 0, 0)
  const sx = Math.max(0, Math.round(x * scale))
  const sy = Math.max(0, Math.round(y * scale))
  const sw = Math.min(canvas.width - sx, Math.round(w * scale))
  const sh = Math.min(canvas.height - sy, Math.round(h * scale))
  if (sw <= 0 || sh <= 0) return null
  const img = ctx.getImageData(sx, sy, sw, sh).data
  let ink = 0
  for (let i = 0; i < img.length; i += 4) {
    const r = img[i]
    const g = img[i + 1]
    const b = img[i + 2]
    if (Math.abs(r - 248) > 8 || Math.abs(g - 245) > 8 || Math.abs(b - 238) > 8) ink++
  }
  return ink
}

/** 一层深合并(卡对象 notes/noteEditor/settings/autoTask/statsClear 补丁只改点名键;
 *  数组整体替换;显式 null/undefined 跳过;其余同宿主全量推送语义)。 */
function mergeProfilePatch(prev: GpuProfileView, patch: Partial<GpuProfileView>): GpuProfileView {
  const isObj = (v: unknown): v is Record<string, unknown> =>
    v != null && typeof v === 'object' && !Array.isArray(v)
  const out: Record<string, unknown> = { ...(prev as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (v === undefined) continue
    out[k] = isObj(out[k]) && isObj(v)
      ? { ...(out[k] as Record<string, unknown>), ...(v as Record<string, unknown>) }
      : v
  }
  return out as GpuProfileView
}

/** 宿主推送视图(增量合并到上一次视图;显式 null 即清除)。 */
function updateProfile(view?: Partial<GpuProfileView>): void {
  const prev = lastProfileView ?? fixtureProfile()
  lastProfileView = mergeProfilePatch(prev, view ?? {})
  handle?.updateProfile(lastProfileView)
}

/** #t211c 设置备份卡状态(增量合并进当前 backup;job:null 清 job,download:null 清下载链接)。 */
function setBackup(backup: Partial<NonNullable<GpuProfileView['backup']>>): void {
  updateProfile({ backup })
}

/** #t211c 设置导入状态(增量合并进当前 backupImport;uploading 分块进度、previewOpen 随 job.status+preview)。 */
function setBackupImport(backupImport: Partial<NonNullable<GpuProfileView['backupImport']>>): void {
  updateProfile({ backupImport })
}

/** #t211d 设置 WebDAV 卡状态(增量合并进当前 webdav;config:null/draft:null 清配置,
 *  transfer:{job:null} 清传输 job,job 整体替换)。 */
function setWebdav(webdav: Partial<NonNullable<GpuProfileView['webdav']>>): void {
  updateProfile({ webdav })
}

/** #t211b 已挂载原生字段 id 清单(读真实 DOM data-native-field;模态门控核对用)。 */
function nativeFieldIds(): string[] {
  if (!handle) return []
  return Array.from(handle.root.querySelectorAll('[data-native-field]'))
    .map((e) => e.getAttribute('data-native-field') ?? '')
}

/** #t211b 原生字段镜像值(textarea 预填/输入回读;同 handle.getShelfFieldValue)。 */
function toolFieldValue(fieldId: string): string {
  return handle ? handle.getShelfFieldValue(fieldId) : ''
}

/** #t211b 原生 select 当前值与选项(读真实 DOM;change 前后核对)。 */
function nativeSelectState(fieldId: string): { value: string | null; options: Array<{ value: string; label: string }> } | null {
  if (!handle) return null
  const el = handle.root.querySelector(`[data-native-field="${fieldId}"]`)
  if (!(el instanceof HTMLSelectElement)) return null
  return {
    value: el.value,
    options: Array.from(el.options).map((o) => ({ value: o.value, label: o.textContent ?? '' })),
  }
}

function setRoute(route: 'home' | 'shelf' | 'detail' | 'search' | 'explore' | 'sources' | 'rss' | 'profile'): void {
  handle?.setRoute(route)
}

function setStatus(text: string, alert = false): void {
  handle?.setStatus(text, alert)
}

function scrollTo(offset: number): void {
  handle?.scrollTo(offset)
}

async function flush(): Promise<void> {
  if (handle) await handle.flush()
}

// ---------- window.__PROFILE__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  clearEvents,
  updateProfile,
  setBackup,
  setBackupImport,
  setWebdav,
  setRoute,
  setStatus,
  scrollTo,
  fixtureProfile,
  fixtureLast7Days,
  fixtureHeat,
  fixtureBooks,
  fixtureSessions,
  fixtureNotes,
  fixtureSettings,
  fixtureAutoTask,
  fixtureWebdav,
  nativeFieldIds,
  nativeSelectState,
  toolFieldValue,
  rendererState,
  samplePixel,
  regionInk,
  flush,
  destroy: close,
}

;(window as unknown as Record<string, unknown>).__PROFILE__ = api
