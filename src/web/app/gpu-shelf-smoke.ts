// #t206a GPU 书库场景冒烟页入口:window.__SHELF__ API + 书库夹具。
// 仅供 test/e2e/host/gpu-shelf-smoke.html 使用;不是生产 App 路径。
// 夹具(卡 §3.3):8 本书(≥7)——data URL 纯色 SVG 封面×3(加载成功)、非法 data URL×1
// (加载失败→回退)、无封面×2(回退首字)、reading 部分进度/未读/done(100%)/localMissing/
// metadataOnly/不同组(科幻/言情/工具)/置顶/更新标签/下载量;stats 完整;todayLabel 固定。

import {
  mountGpuAppShell,
  type GpuAppShellHandle,
  type GpuAppShellOptions,
  type GpuHomeView,
  type GpuShelfAction,
} from './gpu-app-shell'
import {
  buildShelfView,
  cycleShelfGroup,
  nextShelfSkin,
  nextShelfSort,
  shelfGroupsFrom,
  type GpuShelfBookInput,
  type GpuShelfInput,
  type GpuShelfStateFilter,
} from './gpu-shelf-bindings'
import type { ShelfToolsFields } from './gpu-shelf-tools'
import {
  bookEditCopiedNotice,
  bookEditSavedNotice,
  coverPickedNotice,
  coverTooLargeNotice,
  copyBookInfoText,
  defaultShelfBatch,
  batchGroupedNotice,
  validateBookEditName,
  type BookEditSavePayload,
  type ShelfBatchFields,
} from './gpu-shelf-batch'
import {
  groupCreatedNotice,
  groupOrderSavedNotice,
  groupRemovedNotice,
  groupSavedNotice,
  moveGroupRowAt,
  runTxtRulesPreview,
  txtRulesSavedNotice,
  validateTxtRuleDraft,
  type ShelfGroupFields,
  type ShelfGroupRow,
  type ShelfRulesFields,
  type TxtTocRule,
} from './gpu-shelf-rules'
import { FOCUSED_ATTR, SEMANTIC_CONTAINER_ID, SEMANTIC_ID_ATTR } from '../render/index'

const hostEl = document.getElementById('gpu-shelf-host')
if (!hostEl) throw new Error('gpu-shelf-smoke: 缺少 #gpu-shelf-host')
const host: HTMLElement = hostEl

// ---------- 夹具 ----------

/** 纯色 SVG data URL 封面(120×180,2:3);E2E 像素采样命中 fill 色。 */
function svgCover(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"><rect width="120" height="180" fill="${color}"/></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const NOW = Date.parse('2026-12-23T20:00:00+08:00')
const HOUR = 3600e3

function fixtureBooks(): GpuShelfBookInput[] {
  return [
    {
      id: 'b1', name: '三体', author: '刘慈欣', group: '科幻', originName: '书源A',
      coverUrl: svgCover('#c0392b'), pinned: true,
      progress: { chapterIndex: 42, chapterTitle: '黑暗森林', readMs: 45 * 60e3 },
      totalChapterNum: 114, lastReadAt: NOW - 2 * HOUR,
      download: { downloaded: 12 },
    },
    {
      id: 'b2', name: '球形闪电', author: '刘慈欣', group: '科幻', originName: '书源A',
      coverUrl: svgCover('#2980b9'),
      progress: { chapterIndex: 11, readMs: 20 * 60e3 },
      totalChapterNum: 30, lastReadAt: NOW - 26 * HOUR,
    },
    {
      // 非法 data URL → TextureCache loadError → coverTone 回退
      id: 'b3', name: '带上她的眼睛', author: '刘慈欣', group: '言情', originName: '书源B',
      coverUrl: 'data:image/svg+xml;utf8,<<<not-xml',
    },
    {
      // 无封面 → 回退首字;progress 100%(11/11 → index/(total-1)=1)→ done
      id: 'b4', name: '朝闻道', author: '刘慈欣', group: '科幻', originName: '书源A',
      progress: { chapterIndex: 11, readMs: 90 * 60e3 },
      totalChapterNum: 12, lastReadAt: NOW - 3 * 24 * HOUR,
    },
    {
      id: 'b5', name: '本地缺失书', author: '某作者', group: '工具', originName: '本地',
      coverUrl: svgCover('#27ae60'), localMissing: true,
    },
    {
      id: 'b6', name: '仅书目书', author: '某作者', group: '工具', originName: '书源C',
      metadataOnly: true,
    },
    {
      id: 'b7', name: '未读长篇', author: '某作者', group: '言情', originName: '书源B',
      totalChapterNum: 50,
    },
    {
      id: 'b8', name: '更新最快的书', author: '某作者', group: '科幻', originName: '书源A',
      coverUrl: svgCover('#8e44ad'),
      progress: { chapterIndex: 5, readMs: 5 * 60e3 },
      totalChapterNum: 100, latestChapterTitle: '深空更新',
      lastReadAt: NOW - 5 * HOUR, download: { downloaded: 3 },
    },
  ]
}

function fixtureStats(): NonNullable<GpuShelfInput['stats']> {
  const days = (n: number) => Array.from({ length: n }, (_, i) => ({ ms: i === 0 ? 45 * 60e3 : (i % 3) * 10 * 60e3 }))
  return {
    todayMs: 45 * 60e3,
    streak: 6,
    heat: days(7),
    last7Days: [
      { ms: 30 * 60e3 }, { ms: 20 * 60e3 }, { ms: 15 * 60e3 }, { ms: 50 * 60e3 },
      { ms: 0 }, { ms: 25 * 60e3 }, { ms: 45 * 60e3 },
    ],
    totalMs: 12.5 * HOUR,
    last30Ms: 30 * HOUR,
  }
}

function fixtureHome(): GpuHomeView {
  return {
    phase: 'ready',
    todayLabel: '12 月 23 日 · 周二',
    greeting: '晚上好',
    readPrompt: '今晚读点什么',
    continueBook: { id: 'b1', name: '三体', chapterIndex: 42, timeLabel: '今天', percent: 37 },
    updates: [],
    shelfCount: 8,
    stats: null,
    links: { rssUnread: 0, notesCount: 0, sourcesCount: 0 },
  }
}

// ---------- 输入状态与动作 ----------

type EventEntry = Record<string, unknown>
let handle: GpuAppShellHandle | null = null
let lastRoot: HTMLElement | null = null
let eventLog: EventEntry[] = []
let openError: string | null = null
let input: GpuShelfInput = {
  books: fixtureBooks(),
  groups: ['科幻', '言情', '工具'],
  selecting: false,
  selectedIds: [],
  state: 'all',
  sort: 'recent',
  group: '',
  query: '',
  skin: 'grid',
  error: '',
  loaded: true,
  stats: fixtureStats(),
  todayLabel: '12 月 23 日 · 周二',
  now: new Date(NOW),
}
let currentView = buildShelfView(input)

/** #t206b 宿主侧工具菜单/工具折状态(默认全收起;开关动作翻转后随视图回传)。 */
function defaultTools(): ShelfToolsFields {
  return {
    toolsOpen: false,
    toolboxOpen: false,
    busy: false,
    importUrl: '',
    remoteListUrl: '',
    transferStatus: '',
    remoteMessage: '',
    remoteErrors: [],
    localImportMessage: '',
    localImportErrors: [],
  }
}
let tools: ShelfToolsFields = defaultTools()

/** #t206c 宿主侧 TXT 规则子块状态(默认收起/空草稿;动作处理后随视图回传)。 */
function defaultRules(): ShelfRulesFields {
  return {
    txtRulesOpen: false,
    txtRuleBusy: false,
    txtRuleDraft: [],
    txtRuleSample: '',
    txtRulePreview: null,
    txtRuleNotice: '',
  }
}
let rules: ShelfRulesFields = defaultRules()

/** #t206c 宿主侧分组管理状态(默认收起;3 个夹具分组与书架 input.groups 对齐)。 */
function fixtureGroups(): ShelfGroupRow[] {
  return [
    { id: 'g1', name: '科幻', order: 0, noRefresh: false, readOnly: false },
    { id: 'g2', name: '言情', order: 1, noRefresh: false, readOnly: false },
    { id: 'g3', name: '工具', order: 2, noRefresh: false, readOnly: false },
  ]
}
function defaultGroups(): ShelfGroupFields {
  return {
    groupManagerOpen: false,
    groupRows: fixtureGroups(),
    groupDrafts: {},
    groupNotice: '',
  }
}
let groups: ShelfGroupFields = defaultGroups()

/** #t206d 宿主侧批处理条 / 书籍信息弹窗状态(默认全关/空;动作处理后随视图回传)。 */
let batch: ShelfBatchFields = defaultShelfBatch()
/** 最近一次「复制信息」动作组装的文本(E2E 核对五元组用;冒烟不写系统剪贴板)。 */
let lastCopyText: string | null = null

/** #t206c 规则动作 payload 解析(草稿类动作带 {draft, sample?});坏 payload 返回 null。 */
function parseRulePayload(payload?: string): { draft: TxtTocRule[]; sample?: unknown } | null {
  try {
    const p = JSON.parse(payload ?? '{}') as { draft?: unknown; sample?: unknown }
    if (!Array.isArray(p.draft)) return null
    return { draft: p.draft as TxtTocRule[], sample: p.sample }
  } catch {
    return null
  }
}

/** 宿主侧动作分发(卡 §3.3:常规动作更新本地输入/视图,其余记录即可)。 */
function onShelfAction(action: GpuShelfAction, payload?: string, bookId?: string): void {
  eventLog.push({ type: 'shelf-action', action, payload: payload ?? null, bookId: bookId ?? null })
  switch (action) {
    case 'cycle-sort':
      input = { ...input, sort: nextShelfSort(input.sort) }
      break
    case 'cycle-group':
      input = { ...input, group: cycleShelfGroup(input.group, currentView.groups) }
      break
    case 'toggle-skin':
      input = { ...input, skin: nextShelfSkin(input.skin) }
      break
    case 'set-state':
      if (payload) input = { ...input, state: payload as GpuShelfStateFilter }
      break
    case 'enter-select':
      // 标题区「管理」或菜单项「管理」都进选择态;菜单开着则顺带收起(宿主关菜单)。
      input = { ...input, selecting: true }
      tools = { ...tools, toolsOpen: false }
      break
    case 'exit-select':
      input = { ...input, selecting: false, selectedIds: [] }
      break
    case 'select-book': {
      if (!bookId) break
      const ids = input.selectedIds.includes(bookId)
        ? input.selectedIds.filter((x) => x !== bookId)
        : [...input.selectedIds, bookId]
      input = { ...input, selectedIds: ids }
      break
    }
    case 'select-all': {
      const all = currentView.books.map((b) => b.id)
      const full = all.length > 0 && all.every((id) => input.selectedIds.includes(id))
      input = { ...input, selectedIds: full ? [] : all }
      break
    }
    case 'reset-filters':
      input = { ...input, state: 'all', group: '', query: '' }
      break
    // #t206b 工具菜单/工具折开关:场景纯渲染,宿主翻转后回传。
    case 'toggle-tools':
      tools = { ...tools, toolsOpen: !tools.toolsOpen }
      break
    case 'toggle-toolbox':
      tools = { ...tools, toolboxOpen: !tools.toolboxOpen }
      break
    case 'import-local':
      // 菜单项「导入本地」:宿主处理完关菜单(与本卡 default 分支不同,需改 tools)。
      tools = { ...tools, toolsOpen: false }
      break
    // #t206c TXT 规则子块:草稿类动作采纳 payload.draft;保存做校验+busy+通知(旧 DOM 口径)。
    case 'toggle-txt-rules':
      rules = { ...rules, txtRulesOpen: !rules.txtRulesOpen }
      break
    case 'add-txt-rule':
    case 'remove-txt-rule':
    case 'move-txt-rule':
    case 'toggle-txt-rule-enabled': {
      const p = parseRulePayload(payload)
      if (p) rules = { ...rules, txtRuleDraft: p.draft }
      break
    }
    case 'test-txt-rules': {
      const p = parseRulePayload(payload)
      if (p) {
        const sample = typeof p.sample === 'string' ? p.sample : ''
        rules = {
          ...rules,
          txtRuleDraft: p.draft,
          txtRuleSample: sample,
          txtRulePreview: runTxtRulesPreview(p.draft, sample),
        }
      }
      break
    }
    case 'save-txt-rules': {
      const p = parseRulePayload(payload)
      const draft = p?.draft ?? []
      const err = validateTxtRuleDraft(draft)
      if (err) {
        // 校验失败:只回通知,不动草稿/不 busy(旧 DOM throw 前 notice='')。
        rules = { ...rules, txtRuleNotice: err }
      } else {
        rules = { ...rules, txtRuleBusy: true, txtRuleNotice: '' }
        update()
        // busy 循环模拟旧 DOM saving 态;E2E 断言 busy 禁用也可直接用 setRuleBusy。
        setTimeout(() => {
          rules = {
            ...rules,
            txtRuleBusy: false,
            txtRuleDraft: draft,
            txtRuleNotice: txtRulesSavedNotice(draft.length),
          }
          update()
        }, 30)
      }
      break
    }
    // #t206c 分组管理子块:行保存/切标志/移动/删除/新建(通知文案与旧 DOM 一致)。
    case 'toggle-group-manager':
      groups = { ...groups, groupManagerOpen: !groups.groupManagerOpen }
      break
    case 'save-group': {
      try {
        const p = JSON.parse(payload ?? '{}') as { rowId?: string; name?: string }
        const rowId = String(p.rowId ?? '')
        const name = String(p.name ?? '').trim()
        if (rowId && name) {
          const rows = (groups.groupRows ?? []).map((r) => (r.id === rowId ? { ...r, name } : r))
          const drafts = { ...(groups.groupDrafts ?? {}), [rowId]: name }
          groups = { ...groups, groupRows: rows, groupDrafts: drafts, groupNotice: groupSavedNotice(name) }
        }
      } catch {
        /* 坏 payload 忽略(事件已记录) */
      }
      break
    }
    case 'toggle-group-flag': {
      try {
        const p = JSON.parse(payload ?? '{}') as { rowId?: string; flag?: string }
        const rowId = String(p.rowId ?? '')
        const flag = p.flag === 'noRefresh' || p.flag === 'readOnly' ? p.flag : null
        if (rowId && flag) {
          let savedName = ''
          const rows = (groups.groupRows ?? []).map((r) => {
            if (r.id !== rowId) return r
            savedName = r.name
            return flag === 'noRefresh' ? { ...r, noRefresh: !r.noRefresh } : { ...r, readOnly: !r.readOnly }
          })
          groups = {
            ...groups,
            groupRows: rows,
            groupNotice: savedName ? groupSavedNotice(savedName) : (groups.groupNotice ?? ''),
          }
        }
      } catch {
        /* 坏 payload 忽略 */
      }
      break
    }
    case 'move-group': {
      try {
        const p = JSON.parse(payload ?? '{}') as { index?: number; delta?: number }
        const index = Number(p.index)
        const delta = Number(p.delta)
        if (Number.isInteger(index) && Number.isInteger(delta)) {
          groups = {
            ...groups,
            groupRows: moveGroupRowAt(groups.groupRows ?? [], index, delta),
            groupNotice: groupOrderSavedNotice(),
          }
        }
      } catch {
        /* 坏 payload 忽略 */
      }
      break
    }
    case 'remove-group': {
      try {
        const p = JSON.parse(payload ?? '{}') as { rowId?: string }
        const rowId = String(p.rowId ?? '')
        const row = (groups.groupRows ?? []).find((r) => r.id === rowId)
        if (row) {
          const rows = (groups.groupRows ?? []).filter((r) => r.id !== rowId)
          const drafts = { ...(groups.groupDrafts ?? {}) }
          delete drafts[rowId]
          groups = { ...groups, groupRows: rows, groupDrafts: drafts, groupNotice: groupRemovedNotice(row.name) }
        }
      } catch {
        /* 坏 payload 忽略 */
      }
      break
    }
    case 'create-group': {
      // payload = 分组名(纯字符串;旧 DOM createBookGroup{name})。
      const name = String(payload ?? '').trim()
      if (name) {
        const rows = groups.groupRows ?? []
        const id = `g-${Date.now().toString(36)}-${rows.length}`
        const drafts = { ...(groups.groupDrafts ?? {}), [id]: name }
        groups = {
          ...groups,
          groupRows: [...rows, { id, name, order: rows.length, noRefresh: false, readOnly: false }],
          groupDrafts: drafts,
          groupNotice: groupCreatedNotice(name),
        }
      }
      break
    }
    // #t206d 批处理条扩展 + 书籍信息弹窗(契约照抄旧 DOM;冒烟不写系统剪贴板)。
    case 'batch-group': {
      // payload = 分组名(场景已 trim);旧 DOM applyGroupToSelected:无空名守卫,
      // busy → 逐本更新 group → 退出选择模式 → status「已分组 n 本」。
      const ids = input.selectedIds
      if (ids.length === 0) break
      const name = String(payload ?? '').trim()
      batch = { ...batch, batchBusy: true }
      update()
      setTimeout(() => {
        input = {
          ...input,
          books: input.books.map((b) => (ids.includes(b.id) ? { ...b, group: name } : b)),
          selecting: false,
          selectedIds: [],
        }
        batch = { ...batch, batchBusy: false }
        update()
        handle?.setStatus(batchGroupedNotice(ids.length))
      }, 30)
      break
    }
    case 'batch-edit': {
      // 恰好选中 1 本才可点(场景已按 canBookEdit 禁用);草稿 = 该书四字段(旧 DOM beginBookEdit)。
      if (!bookId) break
      const book = input.books.find((b) => b.id === bookId)
      if (!book) break
      batch = {
        ...batch,
        bookEditOpen: true,
        bookEditBookId: bookId,
        bookEditName: book.name ?? '',
        bookEditAuthor: book.author ?? '',
        bookEditIntro: (book as { intro?: string }).intro ?? '',
        bookEditCover: book.coverUrl ?? '',
        bookEditNotice: '',
      }
      break
    }
    case 'batch-copy': {
      // 复制信息:冒烟只组装文本 + status(旧 DOM 写剪贴板;E2E 用 getCopyText 核对)。
      const book = bookId ? input.books.find((b) => b.id === bookId) : undefined
      lastCopyText = copyBookInfoText(book)
      update()
      handle?.setStatus(bookEditCopiedNotice())
      break
    }
    case 'save-book-edit': {
      try {
        const p = JSON.parse(payload ?? '{}') as Partial<BookEditSavePayload>
        const name = String(p.name ?? '').trim()
        const err = validateBookEditName(name)
        if (err) {
          // 校验失败:只回通知,不关弹窗(旧 DOM saveBookEdit 同口径)。
          batch = { ...batch, bookEditNotice: err }
          break
        }
        const id = String(p.id ?? '')
        input = {
          ...input,
          books: input.books.map((b) =>
            b.id === id
              ? ({
                  ...b,
                  name,
                  author: String(p.author ?? '').trim(),
                  coverUrl: String(p.coverUrl ?? ''),
                  intro: String(p.intro ?? ''),
                } as GpuShelfBookInput)
              : b,
          ),
        }
        batch = { ...batch, bookEditOpen: false, bookEditNotice: '' }
        update()
        handle?.setStatus(bookEditSavedNotice())
      } catch {
        /* 坏 payload 忽略(事件已记录) */
      }
      break
    }
    case 'close-book-edit':
      batch = { ...batch, bookEditOpen: false, bookEditNotice: '' }
      break
    case 'pick-book-cover': {
      // 冒烟模拟选图成功(payload='oversize' 走超限通知分支);生产宿主接原生文件选择。
      if (!batch.bookEditOpen) break
      if (payload === 'oversize') {
        batch = { ...batch, bookEditNotice: coverTooLargeNotice() }
      } else {
        batch = { ...batch, bookEditCover: svgCover('#16a085'), bookEditNotice: coverPickedNotice() }
      }
      break
    }
    default:
      // continue/open-book/stats/retry/empty-sources/import-meta/export-*/
      // import-folder/add-url/import-remote-list:记录即可。
      break
  }
  update()
}

function update(): void {
  // #t206b/#t206c/#t206d tools/rules/groups/batch 字段并入视图(宿主回传契约;
  // 缺省值由场景 resolve 兜底)。
  currentView = { ...buildShelfView(input), ...tools, ...rules, ...groups, ...batch }
  handle?.updateShelf(currentView)
}

// ---------- 生命周期 ----------

function close(): { rootExists: boolean } {
  if (handle) {
    lastRoot = handle.root
    handle.destroy()
    handle = null
  }
  return { rootExists: lastRoot?.isConnected ?? false }
}

async function open(
  overrides?: Partial<GpuShelfInput> & { options?: Partial<GpuAppShellOptions> },
): Promise<Record<string, unknown>> {
  close()
  eventLog = []
  openError = null
  tools = defaultTools()
  rules = defaultRules()
  groups = defaultGroups()
  batch = defaultShelfBatch()
  lastCopyText = null
  input = { ...input, ...(overrides ?? {}) }
  currentView = buildShelfView(input)
  // 具体回调内联(契约:onNavigate/onHomeAction 必选)——Partial 展开会把必选回调
  // 类型化成 fn|undefined,tsc 拒绝。
  const base: GpuAppShellOptions = {
    home: fixtureHome(),
    shelf: currentView,
    initialRoute: 'shelf',
    version: 'v0.3.0-e2e',
    onNavigate: (view) => eventLog.push({ type: 'navigate', view }),
    onHomeAction: (action, bookId) =>
      eventLog.push({ type: 'home-action', action, bookId: bookId ?? null }),
    onShelfAction: (action, payload, bookId) => onShelfAction(action, payload, bookId),
    onRefresh: () => eventLog.push({ type: 'refresh' }),
  }
  const options: GpuAppShellOptions = { ...base, ...(overrides?.options ?? {}) }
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

function actions(): EventEntry[] {
  return eventLog.filter((e) => e.type === 'shelf-action')
}

function clearEvents(): void {
  eventLog = []
}

function setInput(patch: Partial<GpuShelfInput>): void {
  input = { ...input, ...patch }
  update()
}

/** #t206b 工具菜单/工具折状态 patch(E2E 用:busy/消息/错误列表注入)。 */
function setTools(patch: ShelfToolsFields): void {
  tools = { ...tools, ...patch }
  update()
}

function getTools(): ShelfToolsFields {
  return { ...tools }
}

/** 复位工具状态(E2E 新步骤结束后恢复,保证后续步骤/截图零漂移)。 */
function resetTools(): void {
  tools = defaultTools()
  update()
}

/** #t206c 规则/分组子块状态 patch(E2E 断言 busy 禁用等用)。 */
function setRules(patch: ShelfRulesFields): void {
  rules = { ...rules, ...patch }
  update()
}

/** #t206c 分组子块状态 patch。 */
function setGroupsState(patch: ShelfGroupFields): void {
  groups = { ...groups, ...patch }
  update()
}

function getRules(): ShelfRulesFields {
  return { ...rules }
}

function getGroups(): ShelfGroupFields {
  return { ...groups }
}

/** 复位规则/分组子块状态(E2E 步骤结束后恢复,零漂移)。 */
function resetRulesGroups(): void {
  rules = defaultRules()
  groups = defaultGroups()
  update()
}

/** #t206d 批处理/弹窗状态 patch(E2E:busy 注入、直接开弹窗等)。 */
function setBatch(patch: ShelfBatchFields): void {
  batch = { ...batch, ...patch }
  update()
}

function getBatch(): ShelfBatchFields {
  return { ...batch }
}

/** 复位批处理/弹窗状态(E2E 步骤结束后恢复,零漂移)。 */
function resetBatch(): void {
  batch = defaultShelfBatch()
  update()
}

/** 最近一次复制信息动作的文本(E2E 核对五元组;冒烟不写系统剪贴板)。 */
function getCopyText(): string | null {
  return lastCopyText
}

/** 恢复初始夹具输入(E2E 四态测试后复位用)。 */
function resetInput(): void {
  input = {
    books: fixtureBooks(),
    groups: ['科幻', '言情', '工具'],
    selecting: false,
    selectedIds: [],
    state: 'all',
    sort: 'recent',
    group: '',
    query: '',
    skin: 'grid',
    error: '',
    loaded: true,
    stats: fixtureStats(),
    todayLabel: '12 月 23 日 · 周二',
    now: new Date(NOW),
  }
  update()
}

function getInput(): GpuShelfInput {
  return { ...input, books: input.books.map((b) => ({ ...b })) }
}

function setStatus(text: string, alert = false): void {
  handle?.setStatus(text, alert)
}

function showToast(text: string): void {
  handle?.showToast(text)
}

function scrollTo(offset: number): void {
  handle?.scrollTo(offset)
}

async function flush(): Promise<void> {
  if (handle) await handle.flush()
}

function getHandle(): GpuAppShellHandle | null {
  return handle
}

// ---------- window.__SHELF__ ----------

const api = {
  ready: true,
  open,
  state,
  semanticDom,
  events,
  actions,
  clearEvents,
  setInput,
  setTools,
  getTools,
  resetTools,
  setRules,
  setGroupsState,
  getRules,
  getGroups,
  resetRulesGroups,
  setBatch,
  getBatch,
  resetBatch,
  getCopyText,
  resetInput,
  getInput,
  update,
  setStatus,
  showToast,
  scrollTo,
  rendererState,
  handle: getHandle,
  flush,
  destroy: close,
}

;(window as unknown as { __SHELF__: typeof api }).__SHELF__ = api
