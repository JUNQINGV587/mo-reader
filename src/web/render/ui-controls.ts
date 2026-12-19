/**
 * #198 共享 WebGL2 渲染层上的基础控件库。
 *
 * 纯 canvas 绘制:按钮/页签/列表/网格/弹窗/提示(toast)/加载/空/错误占位、图标、
 * 图片纹理缓存复用、主题令牌、带虚拟化 + 滚轮/指针/触摸手势的滚动容器。
 *
 * 不做:#199 的 DOM 语义层 / 原生输入 / IME;不做 DOM/Canvas2D 可见回退。
 * 语义树只写 SemanticRegistry(ui-semantic),供 #199 与验收消费。
 *
 * 绘制性能:primitives 每次调用即一次 draw call,故面板边框用「外底色+内填色」两枚
 * roundRect 而非描边圆角;网格单元不逐格描边;文本经 UiTextRenderer 批量提交。
 */

import type { RenderInputEvent, RGBA, SceneEnv } from './types'
import { UiTextRenderer } from './ui-text'
import type { FontManager } from './text-fonts'
import type { TextureCache, TextureEntry } from './texture-cache'
import type { UiRgb, UiThemeName, UiTokens } from './ui-tokens'
import { resolveUiTheme } from './ui-tokens'
import { hitTest } from './ui-hit'
import type { HitCandidate } from './ui-hit'
import { coverCrop, imagePhase } from './ui-image'
import type { ImagePhase } from './ui-image'
import {
  createFocusModel,
  focusId,
  moveFocus,
  navigateFocus,
  popModal,
  pushModal,
  setFocus,
} from './ui-focus'
import type { ArrowDirection, FocusableItem, FocusModel } from './ui-focus'
import { SemanticRegistry } from './ui-semantic'
import type { SemanticRect } from './ui-semantic'
import {
  SCROLL,
  clampOffset,
  clampVelocity,
  dragOffset,
  dragVelocity,
  gridVisibleRange,
  stepInertia,
  stepSpring,
  visibleRange,
  wheelImpulse,
} from './ui-scroll'
import type { ScrollState } from './ui-scroll'

/* ---------- 颜色工具 ---------- */

function css(rgb: UiRgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}
function rgba(rgb: UiRgb, a = 255): RGBA {
  return [rgb[0], rgb[1], rgb[2], a]
}
function mix(a: UiRgb, b: UiRgb, t: number): UiRgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ]
}

/* ---------- 规格类型 ---------- */

export type UiButtonVariant = 'primary' | 'secondary' | 'ghost'
export type UiIconName =
  | 'check'
  | 'close'
  | 'menu'
  | 'plus'
  | 'search'
  | 'chevron-left'
  | 'chevron-right'
  | 'info'

export interface UiButtonSpec {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  variant?: UiButtonVariant
  disabled?: boolean
  icon?: UiIconName
  onTap?: () => void
}

export interface UiIconSpec {
  id: string
  name: string
  icon: UiIconName
  x: number
  y: number
  size: number
}

export interface UiTab {
  id: string
  name: string
}

export interface UiTablistSpec {
  id: string
  name: string
  x: number
  y: number
  tabs: readonly UiTab[]
  selectedId: string
  onSelect?: (tabId: string) => void
}

export interface UiListSpec {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  itemCount: number
  itemHeight?: number
  overscan?: number
  labelOf: (index: number) => string
}

export interface UiImageRef {
  key: string
  url: string
}

export interface UiGridSpec {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  columns: number
  itemCount: number
  rowHeight: number
  gap?: number
  overscanRows?: number
  labelOf?: (index: number) => string
  imageKeyOf?: (index: number) => UiImageRef | null
}

export interface UiImageSpec {
  id: string
  name: string
  url: string
  x: number
  y: number
  width: number
  height: number
}

export interface UiStatusSpec {
  id: string
  name: string
  kind: 'loading' | 'empty' | 'error'
  x: number
  y: number
  width: number
  height: number
  message?: string
}

export interface UiDialogSpec {
  id: string
  name: string
  body: string
  width?: number
  height?: number
}

/* ---------- 常量 ---------- */

const TOAST_LIFE_MS = 1600
const TOAST_FADE_MS = 250
const TOAST_HEIGHT = 44
const TOAST_BOTTOM = 40
const TAB_HEIGHT = 44
const MIN_TAB_WIDTH = 72
const DRAG_SAMPLE_WINDOW_MS = 90
const GRID_LABEL_H = 28

interface Toast {
  id: string
  text: string
  bornAt: number
}

interface BoxState {
  id: string
  kind: 'list' | 'grid'
  x: number
  y: number
  width: number
  height: number
  contentH: number
  viewportH: number
  state: ScrollState
  mode: 'idle' | 'drag' | 'inertia' | 'spring'
  dragStartOffset: number
  dragStartY: number
  samples: Array<{ t: number; y: number }>
  winFirst: number
  winLast: number
}

/* ---------- UiLayer ---------- */

export class UiLayer {
  readonly registry = new SemanticRegistry()

  private fonts: FontManager
  private cache: TextureCache
  private text: UiTextRenderer
  private themeName: UiThemeName
  private tokens: UiTokens

  private envRef: SceneEnv | null = null
  private vw = 0
  private vh = 0

  private titleText = ''
  private buttons: UiButtonSpec[] = []
  private pressedId: string | null = null
  private hoverId: string | null = null
  private icons: UiIconSpec[] = []
  private statuses: UiStatusSpec[] = []
  private images: UiImageSpec[] = []
  private imagePhaseCache = new Map<string, ImagePhase>()
  private tablist: UiTablistSpec | null = null
  private listSpec: UiListSpec | null = null
  private gridSpec: UiGridSpec | null = null
  private dialogSpec: UiDialogSpec | null = null
  private dialogRects: { panel: SemanticRect; closeIcon: SemanticRect; close: SemanticRect } | null = null
  private toasts: Toast[] = []
  private toastSeq = 0

  private boxes = new Map<string, BoxState>()
  private focus: FocusModel = createFocusModel([], 0)
  private focusItems = new Map<string, FocusableItem>()
  private lastFocusedId: string | null = null
  private touchDrag: { boxId: string } | null = null
  private pendingLoads = 0

  private _layoutCount = 0
  private lastWin = new Map<string, { first: number; last: number; off: number }>()

  constructor(fonts: FontManager, cache: TextureCache, theme: UiThemeName = 'light') {
    this.fonts = fonts
    this.cache = cache
    this.text = new UiTextRenderer(fonts, cache)
    this.themeName = theme
    this.tokens = resolveUiTheme(theme)
  }

  /* ---------- 只读观测 ---------- */

  get theme(): UiThemeName {
    return this.themeName
  }
  get themeTokens(): UiTokens {
    return this.tokens
  }
  get layoutCount(): number {
    return this._layoutCount
  }
  selectedTabId(): string | null {
    return this.tablist?.selectedId ?? null
  }
  toastCount(): number {
    return this.toasts.length
  }
  isDialogOpen(): boolean {
    return this.dialogSpec !== null
  }
  getFocusId(): string | null {
    return focusId(this.focus)
  }
  textStats() {
    return this.text.stats()
  }
  visibleItemCount(): number {
    let n = 0
    for (const box of this.boxes.values()) {
      if (box.winLast >= box.winFirst) n += box.winLast - box.winFirst + 1
    }
    return n
  }

  scrollInfo(): Record<string, { offset: number; velocity: number; mode: string; contentH: number; viewportH: number }> {
    const out: Record<string, { offset: number; velocity: number; mode: string; contentH: number; viewportH: number }> = {}
    for (const [id, box] of this.boxes) {
      out[id] = {
        offset: Math.round(box.state.offset * 100) / 100,
        velocity: Math.round(box.state.velocity),
        mode: box.mode,
        contentH: box.contentH,
        viewportH: box.viewportH,
      }
    }
    return out
  }
  imageStates(): Record<string, { phase: ImagePhase; loaded: boolean; error: boolean }> {
    const out: Record<string, { phase: ImagePhase; loaded: boolean; error: boolean }> = {}
    for (const spec of this.images) {
      const phase = this.imagePhaseOf(spec.url)
      out[spec.id] = { phase, loaded: phase === 'loaded', error: phase === 'error' }
    }
    return out
  }
  rects(): Record<string, SemanticRect> {
    const out: Record<string, SemanticRect> = {}
    for (const node of this.registry.all()) {
      if (node.bounds) out[node.id] = { ...node.bounds }
    }
    return out
  }
  semanticAll() {
    return this.registry.all()
  }
  focusRingRect(): SemanticRect | null {
    const id = this.getFocusId()
    if (!id) return null
    const item = this.focusItems.get(id)
    return item?.rect ? { ...item.rect } : null
  }

  /* ---------- 生命周期 ---------- */

  mount(env: SceneEnv): void {
    this.envRef = env
    this.setViewport(env.width, env.height)
    this._layoutCount++
    this.rebuildFocus()
    this.syncFocusStates()
  }

  setViewport(width: number, height: number): void {
    if (width === this.vw && height === this.vh) return
    this.vw = width
    this.vh = height
    this._layoutCount++
  }

  requestFrame(): void {
    this.envRef?.requestFrame()
  }

  isAnimating(): boolean {
    if (this.pendingLoads > 0) return true
    for (const box of this.boxes.values()) if (box.mode !== 'idle') return true
    return this.toasts.length > 0
  }

  /* ---------- 内容 setter(结构变化 → layoutCount+1) ---------- */

  setTitle(text: string): void {
    if (this.titleText === text) return
    this.titleText = text
    this._layoutCount++
    this.requestFrame()
  }

  addButton(spec: UiButtonSpec): void {
    const old = this.buttons.findIndex((b) => b.id === spec.id)
    if (old >= 0) this.buttons[old] = spec
    else this.buttons.push(spec)
    this.syncButtonSemantics(spec)
    this._layoutCount++
    this.rebuildFocus()
    this.requestFrame()
  }

  removeButton(id: string): void {
    const before = this.buttons.length
    this.buttons = this.buttons.filter((b) => b.id !== id)
    if (this.buttons.length === before) return
    this.registry.remove(id)
    if (this.pressedId === id) this.pressedId = null
    if (this.hoverId === id) this.hoverId = null
    this._layoutCount++
    this.rebuildFocus()
    this.requestFrame()
  }

  private syncButtonSemantics(spec: UiButtonSpec): void {
    this.registry.upsert({
      id: spec.id,
      role: 'button',
      name: spec.name,
      states: { disabled: spec.disabled === true },
      bounds: { x: spec.x, y: spec.y, width: spec.width, height: spec.height },
    })
  }

  setTablist(spec: UiTablistSpec | null): void {
    const old = this.tablist
    if (old) {
      this.registry.remove(old.id)
      for (const tab of old.tabs) this.registry.remove(this.tabItemId(old.id, tab.id))
    }
    this.tablist = spec
    if (spec) {
      const totalW = this.tablistWidth(spec)
      this.registry.upsert({
        id: spec.id,
        role: 'tablist',
        name: spec.name,
        bounds: { x: spec.x, y: spec.y, width: totalW, height: TAB_HEIGHT },
      })
      let tx = spec.x
      for (const tab of spec.tabs) {
        const tw = this.tabWidth(spec, tab.id)
        this.registry.upsert({
          id: this.tabItemId(spec.id, tab.id),
          role: 'tab',
          name: tab.name,
          parent: spec.id,
          states: { selected: spec.selectedId === tab.id },
          bounds: { x: tx, y: spec.y, width: tw, height: TAB_HEIGHT },
        })
        tx += tw
      }
    }
    this._layoutCount++
    this.rebuildFocus()
    this.requestFrame()
  }

  private tabItemId(listId: string, tabId: string): string {
    return `tab:${listId}:${tabId}`
  }

  selectTab(tabId: string): void {
    const t = this.tablist
    if (!t) return
    if (!t.tabs.some((x) => x.id === tabId)) return
    if (t.selectedId === tabId) return
    this.tablist = { ...t, selectedId: tabId }
    this.syncSelectedTabStates()
    this._layoutCount++
    this.rebuildFocus()
    this.requestFrame()
  }

  private syncSelectedTabStates(): void {
    if (!this.tablist) return
    for (const tab of this.tablist.tabs) {
      this.registry.setStates(this.tabItemId(this.tablist.id, tab.id), {
        selected: this.tablist.selectedId === tab.id,
      })
    }
  }

  setList(spec: UiListSpec | null): void {
    const old = this.listSpec
    if (old && (!spec || old.id !== spec.id)) {
      this.registry.remove(old.id)
      this.registry.removePrefix(`listitem:${old.id}:`)
      this.lastWin.delete(old.id)
      const ob = this.boxes.get(`box:${old.id}`)
      if (ob) {
        ob.winFirst = -1
        ob.winLast = -1
      }
    }
    this.listSpec = spec
    if (spec) {
      // 规格重建(含同 id 换参):清窗口缓存,强制下次全量同步,防止旧参数残留节点。
      this.lastWin.delete(spec.id)
      const box = this.ensureBox(`box:${spec.id}`, 'list', spec.x, spec.y, spec.width, spec.height)
      const itemH = spec.itemHeight ?? 44
      box.contentH = spec.itemCount * itemH
      box.viewportH = spec.height
      this.registry.upsert({
        id: spec.id,
        role: 'list',
        name: spec.name,
        bounds: { x: spec.x, y: spec.y, width: spec.width, height: spec.height },
      })
    }
    this.syncListWindow()
    this._layoutCount++
    this.requestFrame()
  }

  setGrid(spec: UiGridSpec | null): void {
    const old = this.gridSpec
    if (old && (!spec || old.id !== spec.id)) {
      this.registry.remove(old.id)
      this.registry.removePrefix(`griditem:${old.id}:`)
      this.lastWin.delete(old.id)
      const ob = this.boxes.get(`box:${old.id}`)
      if (ob) {
        ob.winFirst = -1
        ob.winLast = -1
      }
    }
    this.gridSpec = spec
    if (spec) {
      // 规格重建(含同 id 换参):清窗口缓存,强制下次全量同步,防止旧参数残留节点。
      this.lastWin.delete(spec.id)
      const gap = spec.gap ?? 12
      const stride = spec.rowHeight + gap
      const rows = Math.max(1, Math.ceil(spec.itemCount / spec.columns))
      const box = this.ensureBox(`box:${spec.id}`, 'grid', spec.x, spec.y, spec.width, spec.height)
      box.contentH = Math.max(0, rows * stride - gap)
      box.viewportH = spec.height
      this.registry.upsert({
        id: spec.id,
        role: 'grid',
        name: spec.name,
        bounds: { x: spec.x, y: spec.y, width: spec.width, height: spec.height },
      })
      // 网格图片全部预加载(滚动到任何行都不应触发加载长任务)。
      for (let i = 0; i < spec.itemCount; i++) {
        const ref = spec.imageKeyOf?.(i)
        if (ref) this.preloadImage(ref.url)
      }
    }
    this.syncGridWindow()
    this._layoutCount++
    this.requestFrame()
  }

  setImages(specs: readonly UiImageSpec[]): void {
    const oldIds = new Set(this.images.map((s) => s.id))
    const newIds = new Set(specs.map((s) => s.id))
    this.images = [...specs]
    for (const id of oldIds) if (!newIds.has(id)) this.registry.remove(id)
    for (const spec of this.images) {
      this.registry.upsert({
        id: spec.id,
        role: 'image',
        name: spec.name,
        bounds: { x: spec.x, y: spec.y, width: spec.width, height: spec.height },
      })
      this.preloadImage(spec.url)
    }
    this._layoutCount++
    this.requestFrame()
  }

  setStatuses(specs: readonly UiStatusSpec[]): void {
    const oldIds = new Set(this.statuses.map((s) => s.id))
    const newIds = new Set(specs.map((s) => s.id))
    this.statuses = [...specs]
    for (const id of oldIds) if (!newIds.has(id)) this.registry.remove(id)
    for (const spec of this.statuses) {
      this.registry.upsert({
        id: spec.id,
        role: 'status',
        name: spec.name,
        states: { busy: spec.kind === 'loading', error: spec.kind === 'error' },
        bounds: { x: spec.x, y: spec.y, width: spec.width, height: spec.height },
      })
    }
    this._layoutCount++
    this.requestFrame()
  }

  setIcons(specs: readonly UiIconSpec[]): void {
    const oldIds = new Set(this.icons.map((s) => s.id))
    const newIds = new Set(specs.map((s) => s.id))
    this.icons = [...specs]
    for (const id of oldIds) if (!newIds.has(id)) this.registry.remove(id)
    for (const spec of this.icons) {
      this.registry.upsert({
        id: spec.id,
        role: 'icon',
        name: spec.name,
        bounds: { x: spec.x, y: spec.y, width: spec.size, height: spec.size },
      })
    }
    this._layoutCount++
    this.requestFrame()
  }

  /* ---------- 主题 ---------- */

  setTheme(name: UiThemeName): void {
    if (name === this.themeName) return
    this.themeName = name
    this.tokens = resolveUiTheme(name)
    // 文字颜色随主题变 → 逐出旧图集,下帧按新色重建;图片纹理不受影响。
    if (this.envRef) this.text.discardAll(this.envRef)
    this._layoutCount++
    this.requestFrame()
  }

  /* ---------- 弹窗 ---------- */

  openDialog(spec: UiDialogSpec): void {
    if (this.dialogSpec) this.closeDialog()
    this.dialogSpec = spec
    const rects = this.dialogLayout()
    if (!rects) return
    this.dialogRects = rects
    pushModal(this.focus, [`${spec.id}:close-icon`, `${spec.id}:close`], 0)
    this.registry.upsert({
      id: spec.id,
      role: 'dialog',
      name: spec.name,
      states: { modal: true },
      bounds: rects.panel,
    })
    this.registry.upsert({
      id: `${spec.id}:close-icon`,
      role: 'button',
      name: '关闭图标',
      parent: spec.id,
      bounds: rects.closeIcon,
    })
    this.registry.upsert({
      id: `${spec.id}:close`,
      role: 'button',
      name: '关闭',
      parent: spec.id,
      bounds: rects.close,
    })
    this._layoutCount++
    this.rebuildFocus()
    moveFocus(this.focus, 1, this.focusItems)
    this.syncFocusStates()
    this.requestFrame()
  }

  closeDialog(): void {
    const spec = this.dialogSpec
    if (!spec) return
    this.dialogSpec = null
    this.dialogRects = null
    this.registry.remove(spec.id)
    this.registry.remove(`${spec.id}:close-icon`)
    this.registry.remove(`${spec.id}:close`)
    this.pressedId = null
    popModal(this.focus)
    this._layoutCount++
    this.rebuildFocus()
    this.syncFocusStates()
    this.requestFrame()
  }

  private dialogLayout(): { panel: SemanticRect; closeIcon: SemanticRect; close: SemanticRect } | null {
    const spec = this.dialogSpec
    if (!spec) return null
    const w = spec.width ?? 480
    const h = spec.height ?? 280
    const x = Math.round((this.vw - w) / 2)
    const y = Math.round((this.vh - h) / 2)
    return {
      panel: { x, y, width: w, height: h },
      closeIcon: { x: x + w - 52, y: y + 10, width: 32, height: 32 },
      close: { x: x + w - 112, y: y + h - 68, width: 88, height: 44 },
    }
  }

  /* ---------- toast ---------- */

  showToast(text: string): void {
    this.toastSeq++
    const id = `toast-${this.toastSeq}`
    this.toasts.push({ id, text, bornAt: performance.now() })
    this.registry.upsert({ id, role: 'alert', name: text, states: {} })
    this.requestFrame()
  }

  /* ---------- 图片 ---------- */

  private preloadImage(url: string): void {
    const key = `img:${url}`
    if (this.cache.get(key)) return
    this.pendingLoads++
    const done = (): void => {
      this.pendingLoads--
      this.requestFrame()
    }
    void this.cache.load(key, url).then(done).catch(done)
  }

  private imageEntry(url: string): TextureEntry | null {
    return this.cache.get(`img:${url}`)
  }

  private imagePhaseOf(url: string): ImagePhase {
    return imagePhase(this.imageEntry(url))
  }

  /** 预加载一组图片并等待全部完成(测试等待用)。 */
  preloadImages(urls: readonly string[]): Promise<void[]> {
    return Promise.all(
      urls.map((url) => {
        const key = `img:${url}`
        const existing = this.cache.get(key)
        if (existing && (existing.source || existing.loadError)) return Promise.resolve()
        return this.cache
          .load(key, url)
          .then(() => undefined)
          .catch(() => undefined)
      }),
    )
  }

  /* ---------- 焦点 ---------- */

  private baseFocusOrder(): string[] {
    const order: string[] = []
    for (const b of this.buttons) if (b.disabled !== true) order.push(b.id)
    if (this.tablist) for (const tab of this.tablist.tabs) order.push(this.tabItemId(this.tablist.id, tab.id))
    return order
  }

  private rebuildFocus(): void {
    this.focusItems.clear()
    for (const b of this.buttons) {
      this.focusItems.set(b.id, {
        id: b.id,
        disabled: b.disabled === true,
        rect: { x: b.x, y: b.y, width: b.width, height: b.height },
      })
    }
    if (this.tablist) {
      let tx = this.tablist.x
      for (const tab of this.tablist.tabs) {
        const tw = this.tabWidth(this.tablist, tab.id)
        const id = this.tabItemId(this.tablist.id, tab.id)
        this.focusItems.set(id, { id, rect: { x: tx, y: this.tablist.y, width: tw, height: TAB_HEIGHT } })
        tx += tw
      }
    }
    if (this.dialogSpec && this.dialogRects) {
      const cid = `${this.dialogSpec.id}:close-icon`
      const bid = `${this.dialogSpec.id}:close`
      this.focusItems.set(cid, { id: cid, rect: this.dialogRects.closeIcon })
      this.focusItems.set(bid, { id: bid, rect: this.dialogRects.close })
      this.focus.order = [cid, bid]
      return
    }
    this.focus.order = this.baseFocusOrder()
  }

  private syncFocusStates(): void {
    const cur = this.getFocusId()
    if (cur === this.lastFocusedId) return
    if (this.lastFocusedId) this.registry.setStates(this.lastFocusedId, { focused: undefined })
    if (cur) this.registry.setStates(cur, { focused: true })
    this.lastFocusedId = cur
  }

  private activate(id: string): void {
    if (this.dialogSpec && this.dialogRects) {
      if (id === `${this.dialogSpec.id}:close` || id === `${this.dialogSpec.id}:close-icon`) {
        this.closeDialog()
      }
      return
    }
    if (id.startsWith('tab:')) {
      const parts = id.split(':')
      const tabId = parts[parts.length - 1]
      const listId = parts[1]
      if (this.tablist && this.tablist.id === listId) {
        this.tablist.onSelect?.(tabId)
        this.selectTab(tabId)
      }
      return
    }
    const btn = this.buttons.find((b) => b.id === id)
    if (btn && btn.disabled !== true) btn.onTap?.()
  }

  /* ---------- 输入 ---------- */

  onInputPrevent(ev: RenderInputEvent): boolean {
    if (ev.type !== 'keydown') return false
    return (
      ev.key === 'Tab' ||
      ev.key === ' ' ||
      ev.key === 'Enter' ||
      ev.key === 'Escape' ||
      ev.key === 'ArrowLeft' ||
      ev.key === 'ArrowRight' ||
      ev.key === 'ArrowUp' ||
      ev.key === 'ArrowDown'
    )
  }

  onInput(ev: RenderInputEvent): void {
    switch (ev.type) {
      case 'pointerdown':
        this.onPointerDown(ev.x, ev.y)
        break
      case 'pointermove':
        this.onPointerMove(ev.x, ev.y)
        break
      case 'pointerup':
        this.onPointerUp(ev.x, ev.y)
        break
      case 'wheel':
        this.onWheel(ev.x, ev.y, ev.deltaY)
        break
      case 'touchstart':
        this.onTouchStart(ev.x, ev.y)
        break
      case 'touchmove':
        this.onTouchMove(ev.y)
        break
      case 'touchend':
        this.onTouchEnd()
        break
      case 'keydown':
        this.onKeyDown(ev)
        break
    }
  }

  private hitControls(x: number, y: number): string | null {
    const candidates: HitCandidate[] = []
    if (this.dialogSpec && this.dialogRects) {
      candidates.push({ id: `${this.dialogSpec.id}:close`, rect: this.dialogRects.close })
      candidates.push({ id: `${this.dialogSpec.id}:close-icon`, rect: this.dialogRects.closeIcon })
      return hitTest(x, y, candidates, this.tokens.tap)
    }
    for (const b of this.buttons) {
      candidates.push({
        id: b.id,
        rect: { x: b.x, y: b.y, width: b.width, height: b.height },
        enabled: b.disabled !== true,
      })
    }
    if (this.tablist) {
      let tx = this.tablist.x
      for (const tab of this.tablist.tabs) {
        const tw = this.tabWidth(this.tablist, tab.id)
        candidates.push({ id: this.tabItemId(this.tablist.id, tab.id), rect: { x: tx, y: this.tablist.y, width: tw, height: TAB_HEIGHT } })
        tx += tw
      }
    }
    return hitTest(x, y, candidates, this.tokens.tap)
  }

  private boxAt(x: number, y: number): BoxState | null {
    if (this.listSpec) {
      const s = this.listSpec
      if (x >= s.x && x <= s.x + s.width && y >= s.y && y <= s.y + s.height) {
        const box = this.boxes.get(`box:${s.id}`)
        if (box) return box
      }
    }
    if (this.gridSpec) {
      const s = this.gridSpec
      if (x >= s.x && x <= s.x + s.width && y >= s.y && y <= s.y + s.height) {
        const box = this.boxes.get(`box:${s.id}`)
        if (box) return box
      }
    }
    return null
  }

  private onPointerDown(x: number, y: number): void {
    if (this.touchDrag) return
    const hit = this.hitControls(x, y)
    if (hit) {
      this.pressedId = hit
      setFocus(this.focus, hit, this.focusItems)
      this.syncFocusStates()
      this.requestFrame()
      return
    }
    const box = this.boxAt(x, y)
    if (box) {
      this.startDrag(box, y)
      return
    }
    if (this.hoverId) {
      this.hoverId = null
      this.requestFrame()
    }
  }

  private onPointerMove(x: number, y: number): void {
    if (this.touchDrag) return
    const dragging = this.boxes.get(this.dragBoxId() ?? '')
    if (dragging) {
      this.moveDrag(dragging, y)
      return
    }
    const hit = this.hitControls(x, y)
    if (hit !== this.hoverId) {
      this.hoverId = hit
      this.requestFrame()
    }
  }

  private onPointerUp(x: number, y: number): void {
    if (this.touchDrag) return
    const hit = this.hitControls(x, y)
    const pressed = this.pressedId
    this.pressedId = null
    if (pressed && hit === pressed) {
      this.activate(pressed)
      this.requestFrame()
      return
    }
    const boxId = this.dragBoxId()
    if (boxId) {
      const box = this.boxes.get(boxId)
      if (box) this.endDrag(box)
    }
    this.requestFrame()
  }

  private onWheel(x: number, y: number, deltaY: number): void {
    if (this.dialogSpec) return
    const box = this.boxAt(x, y)
    if (!box || box.mode === 'drag') return
    box.state.velocity = clampVelocity(box.state.velocity + wheelImpulse(deltaY))
    box.mode = 'inertia'
    this.requestFrame()
  }

  private onTouchStart(x: number, y: number): void {
    if (this.dragBoxId() || this.dialogSpec) return
    if (this.hitControls(x, y)) return
    const box = this.boxAt(x, y)
    if (!box) return
    this.touchDrag = { boxId: box.id }
    this.startDrag(box, y)
  }

  private onTouchMove(y: number): void {
    if (!this.touchDrag) return
    const box = this.boxes.get(this.touchDrag.boxId)
    if (box) this.moveDrag(box, y)
  }

  private onTouchEnd(): void {
    if (!this.touchDrag) return
    const box = this.boxes.get(this.touchDrag.boxId)
    this.touchDrag = null
    if (box) this.endDrag(box)
    this.requestFrame()
  }

  private onKeyDown(ev: Extract<RenderInputEvent, { type: 'keydown' }>): void {
    switch (ev.key) {
      case 'Tab':
        moveFocus(this.focus, ev.shiftKey ? -1 : 1, this.focusItems)
        this.syncFocusStates()
        this.requestFrame()
        break
      case ' ':
      case 'Enter': {
        const id = this.getFocusId()
        if (id) this.activate(id)
        this.requestFrame()
        break
      }
      case 'Escape':
        this.closeDialog()
        break
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        // #199a 方向键空间导航:环内按 rect 中心找最近候选;无候选保持不动。
        // 弹窗打开时环内只有弹窗项 → 不越出弹窗。
        const dir: ArrowDirection =
          ev.key === 'ArrowLeft' ? 'left' : ev.key === 'ArrowRight' ? 'right' : ev.key === 'ArrowUp' ? 'up' : 'down'
        const next = navigateFocus(this.focus, dir, this.focusItems)
        if (next && setFocus(this.focus, next, this.focusItems)) {
          this.syncFocusStates()
          this.requestFrame()
        }
        break
      }
    }
  }

  /* ---------- 拖拽与物理 ---------- */

  private dragBoxId(): string | null {
    for (const box of this.boxes.values()) if (box.mode === 'drag') return box.id
    return null
  }

  private ensureBox(id: string, kind: 'list' | 'grid', x: number, y: number, width: number, height: number): BoxState {
    let box = this.boxes.get(id)
    if (!box) {
      box = {
        id,
        kind,
        x,
        y,
        width,
        height,
        contentH: 0,
        viewportH: height,
        state: { offset: 0, velocity: 0 },
        mode: 'idle',
        dragStartOffset: 0,
        dragStartY: 0,
        samples: [],
        winFirst: -1,
        winLast: -1,
      }
      this.boxes.set(id, box)
    }
    box.x = x
    box.y = y
    box.width = width
    box.height = height
    box.viewportH = height
    return box
  }

  private startDrag(box: BoxState, y: number): void {
    box.mode = 'drag'
    box.state.velocity = 0
    box.dragStartOffset = box.state.offset
    box.dragStartY = y
    box.samples = [{ t: performance.now(), y }]
    this.requestFrame()
  }

  private moveDrag(box: BoxState, y: number): void {
    const max = Math.max(0, box.contentH - box.viewportH)
    box.state.offset = dragOffset(box.dragStartOffset + (box.dragStartY - y), max)
    const now = performance.now()
    box.samples.push({ t: now, y })
    while (box.samples.length > 2 && now - box.samples[0].t > DRAG_SAMPLE_WINDOW_MS) box.samples.shift()
    this.requestFrame()
  }

  private endDrag(box: BoxState): void {
    const max = Math.max(0, box.contentH - box.viewportH)
    const v = clampVelocity(-dragVelocity(box.samples, DRAG_SAMPLE_WINDOW_MS))
    const out = box.state.offset < 0 || box.state.offset > max
    box.samples = []
    if (out || Math.abs(v) < SCROLL.MIN_FLING) {
      box.state.velocity = 0
      box.mode = 'spring'
    } else {
      box.state.velocity = v
      box.mode = 'inertia'
    }
    this.requestFrame()
  }

  private stepPhysics(dtMs: number): void {
    for (const box of this.boxes.values()) {
      const max = Math.max(0, box.contentH - box.viewportH)
      if (box.mode === 'inertia') {
        const r = stepInertia(box.state, max, dtMs)
        box.state = r.state
        if (r.settled) {
          box.mode = 'idle'
          box.state.velocity = 0
        }
      } else if (box.mode === 'spring') {
        const target = clampOffset(box.state.offset, max)
        const r = stepSpring(box.state, target, dtMs)
        box.state = r.state
        if (r.settled) {
          box.mode = 'idle'
          box.state.offset = target
          box.state.velocity = 0
        }
      } else if (box.mode === 'idle') {
        const clamped = clampOffset(box.state.offset, max)
        if (clamped !== box.state.offset) {
          box.state.offset = clamped
          box.state.velocity = 0
        }
      }
    }
    const now = performance.now()
    if (this.toasts.length > 0) {
      const alive: Toast[] = []
      for (const t of this.toasts) {
        if (now - t.bornAt <= TOAST_LIFE_MS + TOAST_FADE_MS) alive.push(t)
        else this.registry.remove(t.id)
      }
      this.toasts = alive
    }
  }

  /* ---------- 绘制 ---------- */

  draw(env: SceneEnv, dtMs: number): void {
    this.envRef = env
    if (env.width !== this.vw || env.height !== this.vh) this.setViewport(env.width, env.height)
    this.stepPhysics(dtMs)
    this.syncListWindow()
    this.syncGridWindow()

    const t = this.tokens
    env.draw.rect(0, 0, env.width, env.height, rgba(t.paper))

    if (this.titleText) this.text.drawText(env, this.titleText, 24, 16, t.font.xl, css(t.ink))

    this.drawTablist(env)
    this.drawList(env)
    this.drawGrid(env)
    this.drawImages(env)
    this.drawStatuses(env)
    this.drawIcons(env)
    this.drawButtons(env)
    this.text.flushQuads(env)
    this.drawDialog(env)
    this.drawToasts(env)
    this.text.flushQuads(env)
    this.drawFocusRing(env)
    this.syncFocusStates()
  }

  private panel(env: SceneEnv, x: number, y: number, w: number, h: number, r: number, fill: UiRgb, border: UiRgb): void {
    env.draw.roundRect(x, y, w, h, r, rgba(border))
    env.draw.roundRect(x + 1, y + 1, w - 2, h - 2, Math.max(0, r - 1), rgba(fill))
  }

  private drawTablist(env: SceneEnv): void {
    const spec = this.tablist
    if (!spec) return
    const t = this.tokens
    const totalW = this.tablistWidth(spec)
    env.draw.rect(spec.x, spec.y + TAB_HEIGHT - 1, totalW, 1, rgba(t.line))
    let tx = spec.x
    for (const tab of spec.tabs) {
      const tw = this.tabWidth(spec, tab.id)
      const selected = spec.selectedId === tab.id
      if (selected) env.draw.roundRect(tx, spec.y, tw, TAB_HEIGHT, t.radius.sm, rgba(t.accentSoft))
      this.text.drawText(env, tab.name, tx + tw / 2, spec.y, t.font.md, css(selected ? t.accent : t.ink2), {
        align: 'center',
        lineHeight: TAB_HEIGHT,
      })
      if (selected) env.draw.rect(tx + 12, spec.y + TAB_HEIGHT - 3, tw - 24, 3, rgba(t.accent))
      tx += tw
    }
  }

  private drawScrollbar(env: SceneEnv, spec: { x: number; y: number; width: number; height: number }, box: BoxState): void {
    const max = Math.max(0, box.contentH - box.viewportH)
    if (max <= 0) return
    const t = this.tokens
    const trackH = spec.height
    const thumbH = Math.max(24, (spec.height / box.contentH) * trackH)
    const thumbY = spec.y + (clampOffset(box.state.offset, max) / max) * (trackH - thumbH)
    env.draw.roundRect(spec.x + spec.width - 10, thumbY, 4, thumbH, 2, rgba(t.ink3, 140))
  }

  private drawList(env: SceneEnv): void {
    const spec = this.listSpec
    if (!spec) return
    const t = this.tokens
    const box = this.boxes.get(`box:${spec.id}`)
    if (!box) return
    const itemH = spec.itemHeight ?? 44
    this.panel(env, spec.x, spec.y, spec.width, spec.height, t.radius.md, t.paper2, t.line)

    env.draw.pushClip(spec.x + 1, spec.y + 1, spec.width - 2, spec.height - 2)
    const first = Math.max(0, box.winFirst)
    const last = Math.min(spec.itemCount - 1, box.winLast)
    for (let i = first; i <= last; i++) {
      const rowY = spec.y + i * itemH - box.state.offset
      if (rowY + itemH < spec.y || rowY > spec.y + spec.height) continue
      this.text.drawText(env, spec.labelOf(i), spec.x + 20, rowY, t.font.sm, css(t.ink), {
        lineHeight: itemH,
        maxWidth: spec.width - 48,
      })
      if (i < spec.itemCount - 1) env.draw.rect(spec.x + 12, rowY + itemH - 1, spec.width - 24, 1, rgba(t.line))
    }
    env.draw.popClip()
    this.drawScrollbar(env, spec, box)
  }

  private gridCellW(spec: UiGridSpec): number {
    const gap = spec.gap ?? 12
    return (spec.width - 16 - (spec.columns - 1) * gap) / spec.columns
  }

  private drawGrid(env: SceneEnv): void {
    const spec = this.gridSpec
    if (!spec) return
    const t = this.tokens
    const box = this.boxes.get(`box:${spec.id}`)
    if (!box) return
    const gap = spec.gap ?? 12
    const cellW = this.gridCellW(spec)
    const stride = spec.rowHeight + gap
    const rows = Math.max(1, Math.ceil(spec.itemCount / spec.columns))
    this.panel(env, spec.x, spec.y, spec.width, spec.height, t.radius.md, t.paper2, t.line)

    env.draw.pushClip(spec.x + 1, spec.y + 1, spec.width - 2, spec.height - 2)
    const firstRow = Math.max(0, box.winFirst)
    const lastRow = Math.min(rows - 1, box.winLast)
    for (let r = firstRow; r <= lastRow; r++) {
      const rowY = spec.y + r * stride - box.state.offset
      if (rowY + spec.rowHeight < spec.y || rowY > spec.y + spec.height) continue
      for (let c = 0; c < spec.columns; c++) {
        const i = r * spec.columns + c
        if (i >= spec.itemCount) break
        const cx = spec.x + 8 + c * (cellW + gap)
        const imgH = spec.rowHeight - GRID_LABEL_H
        const ref = spec.imageKeyOf?.(i) ?? null
        if (ref) {
          this.drawImageContent(env, ref.url, cx, rowY, cellW, imgH)
        } else {
          env.draw.roundRect(cx, rowY, cellW, imgH, t.radius.sm, rgba(t.paper))
        }
        if (spec.labelOf) {
          this.text.drawText(env, spec.labelOf(i), cx + cellW / 2, rowY + spec.rowHeight - GRID_LABEL_H + 4, t.font.xs, css(t.ink2), {
            align: 'center',
          })
        }
      }
    }
    env.draw.popClip()
    this.drawScrollbar(env, spec, box)
  }

  private drawImageContent(env: SceneEnv, url: string, x: number, y: number, w: number, h: number): void {
    const t = this.tokens
    const entry = this.imageEntry(url)
    const phase = this.imagePhaseOf(url)
    if (phase === 'loaded' && entry && entry.source && !entry.loadError) {
      const crop = coverCrop(entry.source.width, entry.source.height, w, h)
      if (crop) {
        const tex = this.cache.ensureTexture(entry)
        if (tex) {
          env.draw.texturedQuadUV(tex, x, y, w, h, crop.u0, crop.v0, crop.u1, crop.v1)
          return
        }
      }
    }
    if (phase === 'error') {
      this.panel(env, x, y, w, h, t.radius.sm, t.dangerSoft, mix(t.dangerSoft, t.danger, 0.4))
      this.drawExclamation(env, x + w / 2, y + h / 2 - 16, t.danger, 11)
      this.text.drawText(env, '加载失败', x + w / 2, y + h / 2 + 10, t.font.xs, css(t.danger), { align: 'center' })
      return
    }
    this.panel(env, x, y, w, h, t.radius.sm, t.paper2, t.line)
    this.text.drawText(env, '加载中…', x + w / 2, y + h / 2 - 8, t.font.sm, css(t.ink3), { align: 'center' })
  }

  private drawImages(env: SceneEnv): void {
    const t = this.tokens
    for (const spec of this.images) {
      const phase = this.imagePhaseOf(spec.url)
      const prev = this.imagePhaseCache.get(spec.id)
      if (prev !== phase) {
        this.imagePhaseCache.set(spec.id, phase)
        if (this.registry.has(spec.id)) {
          this.registry.setStates(spec.id, { busy: phase === 'loading', error: phase === 'error' })
        }
      }
      this.drawImageContent(env, spec.url, spec.x, spec.y, spec.width, spec.height)
      void t
    }
  }

  private drawStatuses(env: SceneEnv): void {
    const t = this.tokens
    for (const spec of this.statuses) {
      const cx = spec.x + spec.width / 2
      const cy = spec.y + spec.height / 2
      if (spec.kind === 'loading') {
        this.panel(env, spec.x, spec.y, spec.width, spec.height, t.radius.md, t.paper2, t.line)
        for (let k = 0; k < 3; k++) this.fillCircle(env, cx - 24 + k * 24, cy - 16, 4, rgba(t.accent))
        this.text.drawText(env, spec.message ?? '加载中…', cx, cy + 12, t.font.sm, css(t.ink2), { align: 'center' })
      } else if (spec.kind === 'empty') {
        this.panel(env, spec.x, spec.y, spec.width, spec.height, t.radius.md, t.paper2, t.line)
        this.strokeRoundRect(env, cx - 28, cy - 34, 56, 40, 3, rgba(t.ink3), 1.5)
        env.draw.line(cx - 28, cy - 32, cx + 28, cy + 4, 1.5, rgba(t.ink3), 0.5)
        this.text.drawText(env, spec.message ?? '暂无内容', cx, cy + 16, t.font.sm, css(t.ink2), { align: 'center' })
      } else {
        this.panel(env, spec.x, spec.y, spec.width, spec.height, t.radius.md, t.dangerSoft, mix(t.dangerSoft, t.danger, 0.4))
        this.drawExclamation(env, cx, cy - 16, t.danger, 11)
        this.text.drawText(env, spec.message ?? '加载失败', cx, cy + 12, t.font.sm, css(t.danger), { align: 'center' })
      }
    }
  }

  private drawExclamation(env: SceneEnv, cx: number, cy: number, color: UiRgb, r: number): void {
    this.fillCircle(env, cx, cy, r, rgba(color))
    env.draw.rect(cx - r * 0.12, cy - r * 0.55, r * 0.24, r * 0.72, [255, 255, 255, 255])
    env.draw.rect(cx - r * 0.12, cy + r * 0.32, r * 0.24, r * 0.24, [255, 255, 255, 255])
  }

  private drawIcons(env: SceneEnv): void {
    const t = this.tokens
    for (const spec of this.icons) {
      this.drawIcon(env, spec.icon, spec.x + spec.size / 2, spec.y + spec.size / 2, spec.size, rgba(t.ink2))
    }
  }

  private drawIcon(env: SceneEnv, icon: UiIconName, cx: number, cy: number, size: number, color: RGBA): void {
    const s = size / 24
    const lw = Math.max(1.5, 2 * s)
    switch (icon) {
      case 'check':
        env.draw.line(cx - 7 * s, cy, cx - 2 * s, cy + 5 * s, lw, color)
        env.draw.line(cx - 2 * s, cy + 5 * s, cx + 7 * s, cy - 5 * s, lw, color)
        break
      case 'close':
        env.draw.line(cx - 6 * s, cy - 6 * s, cx + 6 * s, cy + 6 * s, lw, color)
        env.draw.line(cx + 6 * s, cy - 6 * s, cx - 6 * s, cy + 6 * s, lw, color)
        break
      case 'menu':
        env.draw.line(cx - 8 * s, cy - 5 * s, cx + 8 * s, cy - 5 * s, lw, color)
        env.draw.line(cx - 8 * s, cy, cx + 8 * s, cy, lw, color)
        env.draw.line(cx - 8 * s, cy + 5 * s, cx + 8 * s, cy + 5 * s, lw, color)
        break
      case 'plus':
        env.draw.line(cx - 7 * s, cy, cx + 7 * s, cy, lw, color)
        env.draw.line(cx, cy - 7 * s, cx, cy + 7 * s, lw, color)
        break
      case 'search':
        this.strokeCircle(env, cx - 2 * s, cy - 2 * s, 6 * s, color, lw)
        env.draw.line(cx + 2.5 * s, cy + 2.5 * s, cx + 8 * s, cy + 8 * s, lw, color)
        break
      case 'chevron-left':
        env.draw.line(cx + 3 * s, cy - 7 * s, cx - 4 * s, cy, lw, color)
        env.draw.line(cx - 4 * s, cy, cx + 3 * s, cy + 7 * s, lw, color)
        break
      case 'chevron-right':
        env.draw.line(cx - 3 * s, cy - 7 * s, cx + 4 * s, cy, lw, color)
        env.draw.line(cx + 4 * s, cy, cx - 3 * s, cy + 7 * s, lw, color)
        break
      case 'info':
        this.strokeCircle(env, cx, cy, 9 * s, color, lw)
        this.fillCircle(env, cx, cy - 4.5 * s, 1.4 * s, color)
        env.draw.line(cx, cy - 1.5 * s, cx, cy + 5 * s, lw, color)
        break
    }
  }

  private drawButtons(env: SceneEnv): void {
    const t = this.tokens
    for (const b of this.buttons) {
      const variant = b.variant ?? 'secondary'
      let bg: UiRgb
      let fg: UiRgb
      if (b.disabled) {
        bg = t.line
        fg = t.ink3
      } else if (variant === 'primary') {
        bg = t.accent
        fg = t.paper
      } else if (variant === 'secondary') {
        bg = t.paper2
        fg = t.ink
      } else {
        bg = t.paper
        fg = t.ink
      }
      let drawBg = bg
      if (b.disabled !== true) {
        if (this.pressedId === b.id) drawBg = mix(bg, t.ink, 0.18)
        else if (this.hoverId === b.id) drawBg = mix(bg, t.ink, 0.08)
      }
      if (variant === 'secondary' && !b.disabled) {
        this.panel(env, b.x, b.y, b.width, b.height, t.radius.md, drawBg, t.line)
      } else {
        env.draw.roundRect(b.x, b.y, b.width, b.height, t.radius.md, rgba(drawBg))
      }
      const tw = this.text.measure(b.name, t.font.md)
      if (b.icon) {
        const total = 18 + 8 + tw
        const startX = b.x + (b.width - total) / 2
        this.drawIcon(env, b.icon, startX + 9, b.y + b.height / 2, 18, rgba(fg))
        this.text.drawText(env, b.name, startX + 18 + 8, b.y, t.font.md, css(fg), { lineHeight: b.height })
      } else {
        this.text.drawText(env, b.name, b.x + b.width / 2, b.y, t.font.md, css(fg), {
          align: 'center',
          lineHeight: b.height,
        })
      }
    }
  }

  private drawDialog(env: SceneEnv): void {
    const spec = this.dialogSpec
    const rects = this.dialogRects
    if (!spec || !rects) return
    const t = this.tokens
    env.draw.rect(0, 0, this.vw, this.vh, rgba(t.ink, 115))
    const p = rects.panel
    this.panel(env, p.x, p.y, p.width, p.height, t.radius.lg, t.paper2, t.line)
    this.text.drawText(env, spec.name, p.x + 24, p.y + 18, t.font.lg, css(t.ink))
    this.text.drawText(env, spec.body, p.x + 24, p.y + 56, t.font.sm, css(t.ink2), { maxWidth: p.width - 48 })
    const ci = rects.closeIcon
    this.drawIcon(env, 'close', ci.x + ci.width / 2, ci.y + ci.height / 2, 18, rgba(t.ink2))
    const cb = rects.close
    env.draw.roundRect(cb.x, cb.y, cb.width, cb.height, t.radius.md, rgba(t.accent))
    this.text.drawText(env, '关闭', cb.x + cb.width / 2, cb.y, t.font.md, css(t.paper), {
      align: 'center',
      lineHeight: cb.height,
    })
  }

  private drawToasts(env: SceneEnv): void {
    const t = this.tokens
    const now = performance.now()
    let slot = 0
    for (let i = this.toasts.length - 1; i >= 0; i--) {
      const toast = this.toasts[i]
      const age = now - toast.bornAt
      let alpha = 1
      if (age < TOAST_FADE_MS) alpha = age / TOAST_FADE_MS
      else if (age > TOAST_LIFE_MS) alpha = Math.max(0, 1 - (age - TOAST_LIFE_MS) / TOAST_FADE_MS)
      if (alpha <= 0) continue
      const tw = this.text.measure(toast.text, t.font.sm)
      const w = tw + 36
      const y = this.vh - TOAST_BOTTOM - TOAST_HEIGHT - slot * (TOAST_HEIGHT + 10) - (1 - alpha) * 10
      const cx = this.vw / 2
      env.draw.roundRect(cx - w / 2, y, w, TOAST_HEIGHT, t.radius.pill, rgba(t.ink, Math.round(alpha * 235)))
      this.text.drawText(env, toast.text, cx, y, t.font.sm, css(t.paper), {
        align: 'center',
        lineHeight: TOAST_HEIGHT,
        alpha,
      })
      slot++
    }
  }

  private drawFocusRing(env: SceneEnv): void {
    const rect = this.focusRingRect()
    if (!rect) return
    const t = this.tokens
    const pad = 4
    const x = rect.x - pad
    const y = rect.y - pad
    const w = rect.width + pad * 2
    const h = rect.height + pad * 2
    const c = rgba(t.accent)
    env.draw.line(x, y, x + w, y, 2, c)
    env.draw.line(x, y + h, x + w, y + h, 2, c)
    env.draw.line(x, y, x, y + h, 2, c)
    env.draw.line(x + w, y, x + w, y + h, 2, c)
  }

  /* ---------- 窗口同步(语义节点) ---------- */

  private syncListWindow(): void {
    const spec = this.listSpec
    if (!spec) return
    const box = this.boxes.get(`box:${spec.id}`)
    if (!box) return
    const itemH = spec.itemHeight ?? 44
    const max = Math.max(0, box.contentH - box.viewportH)
    const off = clampOffset(box.state.offset, max)
    const win = visibleRange(off, box.viewportH, itemH, spec.overscan ?? 3, spec.itemCount)
    box.winFirst = win.first
    box.winLast = win.last
    const offR = Math.round(off)
    const prev = this.lastWin.get(spec.id)
    if (prev && prev.first === win.first && prev.last === win.last && prev.off === offR) return
    this.lastWin.set(spec.id, { first: win.first, last: win.last, off: offR })
    const prefix = `listitem:${spec.id}:`
    // 本帧窗口写入合并为一次语义变更通知(拖动时 offset 每帧变化,
    // 否则逐节点 bump 会每帧触发监听器风暴)。
    this.registry.batch(() => {
      if (win.last < win.first) {
        this.registry.removePrefix(prefix)
        return
      }
      if (prev) {
        // 增量:只移除离开窗口的条目,避免每帧 removePrefix + 全窗口清空。
        for (let i = prev.first; i < win.first; i++) this.registry.remove(prefix + i)
        for (let i = win.last + 1; i <= prev.last; i++) this.registry.remove(prefix + i)
      } else {
        this.registry.removePrefix(prefix)
      }
      // 进入窗口的条目 + 留在窗口内的条目(offset 变化,刷新 bounds/name)。
      for (let i = win.first; i <= win.last; i++) {
        this.registry.upsert({
          id: prefix + i,
          role: 'listitem',
          name: spec.labelOf(i),
          parent: spec.id,
          bounds: { x: spec.x + 12, y: spec.y + i * itemH - off, width: spec.width - 24, height: itemH },
        })
      }
    })
  }

  private syncGridWindow(): void {
    const spec = this.gridSpec
    if (!spec) return
    const box = this.boxes.get(`box:${spec.id}`)
    if (!box) return
    const gap = spec.gap ?? 12
    const stride = spec.rowHeight + gap
    const max = Math.max(0, box.contentH - box.viewportH)
    const off = clampOffset(box.state.offset, max)
    const rows = Math.max(1, Math.ceil(spec.itemCount / spec.columns))
    const win = gridVisibleRange(off, box.viewportH, stride, spec.overscanRows ?? 2, rows)
    box.winFirst = win.firstRow
    box.winLast = win.lastRow
    const offR = Math.round(off)
    const prev = this.lastWin.get(spec.id)
    if (prev && prev.first === win.firstRow && prev.last === win.lastRow && prev.off === offR) return
    this.lastWin.set(spec.id, { first: win.firstRow, last: win.lastRow, off: offR })
    const prefix = `griditem:${spec.id}:`
    // 本帧窗口写入合并为一次语义变更通知(见 syncListWindow 同注)。
    this.registry.batch(() => {
      if (win.lastRow < win.firstRow) {
        this.registry.removePrefix(prefix)
        return
      }
      if (prev) {
        // 增量:只移除离开窗口的行,避免每帧 removePrefix + 全窗口清空。
        const removeRow = (r: number): void => {
          for (let c = 0; c < spec.columns; c++) {
            const i = r * spec.columns + c
            if (i >= spec.itemCount) break
            this.registry.remove(prefix + i)
          }
        }
        for (let r = prev.first; r < win.firstRow; r++) removeRow(r)
        for (let r = win.lastRow + 1; r <= prev.last; r++) removeRow(r)
      } else {
        this.registry.removePrefix(prefix)
      }
      // 进入窗口的行 + 留在窗口内的行(offset 变化,刷新 bounds/name)。
      const cellW = this.gridCellW(spec)
      for (let r = win.firstRow; r <= win.lastRow; r++) {
        for (let c = 0; c < spec.columns; c++) {
          const i = r * spec.columns + c
          if (i >= spec.itemCount) break
          const cx = spec.x + 8 + c * (cellW + gap)
          this.registry.upsert({
            id: prefix + i,
            role: 'griditem',
            name: spec.labelOf ? spec.labelOf(i) : `条目 ${i + 1}`,
            parent: spec.id,
            bounds: { x: cx, y: spec.y + r * stride - off, width: cellW, height: spec.rowHeight },
          })
        }
      }
    })
  }

  /* ---------- 绘图小工具 ---------- */

  private fillCircle(env: SceneEnv, cx: number, cy: number, r: number, color: RGBA): void {
    env.draw.roundRect(cx - r, cy - r, r * 2, r * 2, r, color)
  }

  private strokeCircle(env: SceneEnv, cx: number, cy: number, r: number, color: RGBA, width: number): void {
    const steps = r < 6 ? 10 : 18
    for (let i = 0; i < steps; i++) {
      const a0 = (i / steps) * Math.PI * 2
      const a1 = ((i + 1) / steps) * Math.PI * 2
      env.draw.line(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, width, color)
    }
  }

  private strokeRoundRect(env: SceneEnv, x: number, y: number, w: number, h: number, r: number, color: RGBA, width: number): void {
    const rr = Math.min(r, w / 2, h / 2)
    env.draw.line(x + rr, y, x + w - rr, y, width, color)
    env.draw.line(x + rr, y + h, x + w - rr, y + h, width, color)
    env.draw.line(x, y + rr, x, y + h - rr, width, color)
    env.draw.line(x + w, y + rr, x + w, y + h - rr, width, color)
    this.strokeCircle(env, x + rr, y + rr, rr, color, width)
    this.strokeCircle(env, x + w - rr, y + rr, rr, color, width)
    this.strokeCircle(env, x + rr, y + h - rr, rr, color, width)
    this.strokeCircle(env, x + w - rr, y + h - rr, rr, color, width)
  }

  /* ---------- 内部布局计算 ---------- */

  private tabWidth(spec: UiTablistSpec, tabId: string): number {
    const tab = spec.tabs.find((t) => t.id === tabId)
    const name = tab?.name ?? ''
    return Math.max(MIN_TAB_WIDTH, Math.ceil(this.text.measure(name, this.tokens.font.md)) + 32)
  }

  private tablistWidth(spec: UiTablistSpec): number {
    let w = 0
    for (const tab of spec.tabs) w += this.tabWidth(spec, tab.id)
    return w
  }
}
