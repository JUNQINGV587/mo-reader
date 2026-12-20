// #199b 原生输入叠层:真实 <input>/<textarea>/<select> 元素 + IME 组合、选区与
// 剪贴板事件分发。DOM 只承担原生输入/IME(及 #199a 语义层),正文仍全部由 WebGL2 绘制。
//
// 设计约束(卡 spec194-t199b):
// - 容器 position:absolute 叠层,容器 pointer-events:none,字段 pointer-events:auto;
//   包装元素带 data-native-input-layer,每字段 data-native-field=<id>、稳定 DOM id、
//   aria-label 用字段 name。
// - 字段几何 = 宿主坐标系 CSS px;getBoundingClientRect 与规格一致(高度不低于触控基准)。
// - 任何事件都不 preventDefault:浏览器原生 IME 候选窗、光标、选区、粘贴默认行为全部保留。
// - 组合输入期间不用外部 value 覆盖用户正在组合的文本;compositionend 后提交最终值。
// - 字段样式全部来自 UiTokens(纸色/墨色/描边/圆角/字号/触控高度),不硬编码主题色。
// - 字段不进 SemanticRegistry(避免语义层复制 ghost 节点)。

import { rgbToHex, resolveUiTheme, type UiTokens } from './ui-tokens'
import { SYSTEM_FONT_STACK } from './text-fonts'

/* ---------- 规格与事件类型 ---------- */

export type NativeFieldKind = 'input' | 'textarea' | 'select'

export interface NativeFieldOption {
  value: string
  label: string
}

/** 字段规格:逻辑坐标(宿主坐标系 CSS px)。 */
export interface NativeFieldSpec {
  id: string
  /** 可访问名(aria-label)。 */
  name: string
  kind: NativeFieldKind
  x: number
  y: number
  width: number
  height: number
  value?: string
  placeholder?: string
  /** 仅 select:选项列表。 */
  options?: readonly NativeFieldOption[]
}

export type NativeFieldType =
  | 'input'
  | 'change'
  | 'focus'
  | 'blur'
  | 'select'
  | 'compositionstart'
  | 'compositionupdate'
  | 'compositionend'
  | 'copy'
  | 'cut'
  | 'paste'

/** 事件记录:fieldId/type/value/selectionStart/selectionEnd/composing/data。 */
export interface NativeFieldEventRecord {
  fieldId: string
  type: NativeFieldType
  value: string
  selectionStart: number | null
  selectionEnd: number | null
  composing: boolean
  /** 仅剪贴板事件:copy/cut 为当前选区文本,paste 为 clipboardData 的 text/plain。 */
  data?: string
}

export type NativeFieldEventHandler = (record: NativeFieldEventRecord) => void

export interface NativeInputLayerOptions {
  /** 宿主容器(如 #controls-host);叠层以 absolute 挂入。 */
  container: HTMLElement
  onEvent?: NativeFieldEventHandler
  /** 初始主题令牌;缺省 light。setTokens 可随主题刷新。 */
  tokens?: UiTokens
  /** 事件日志上限(环形保留最近 N 条),缺省 200。 */
  maxEvents?: number
}

/* ---------- 纯辅助(可单测,不触 DOM) ---------- */

/** 稳定 DOM id:字段 id 消毒后加前缀,避免与页面既有 id 冲突。 */
export function nativeFieldDomId(fieldId: string): string {
  return `mo-native-${fieldId.replace(/[^A-Za-z0-9_-]+/g, '_')}`
}

/** 字段实际高度:不低于触控基准(44px 口径),其余按规格。 */
export function effectiveFieldHeight(tokens: UiTokens, spec: Pick<NativeFieldSpec, 'height'>): number {
  return Math.max(spec.height, tokens.tap)
}

const NATIVE_FONT_FAMILY = `${SYSTEM_FONT_STACK.map((f) => `'${f}'`).join(', ')}`

/** 字段基础样式(全部来自 UiTokens;box-sizing:border-box 保证几何=规格宽高)。 */
export function nativeFieldStyle(tokens: UiTokens): Record<string, string> {
  return {
    'box-sizing': 'border-box',
    background: rgbToHex(tokens.paper2),
    color: rgbToHex(tokens.ink),
    border: `1px solid ${rgbToHex(tokens.line)}`,
    'border-radius': `${tokens.radius.sm}px`,
    'font-size': `${tokens.font.md}px`,
    'font-family': NATIVE_FONT_FAMILY,
    'line-height': `${tokens.font.md + 4}px`,
    margin: '0',
    padding: `${Math.round(tokens.spacing.xs)}px ${Math.round(tokens.spacing.sm)}px`,
    'caret-color': rgbToHex(tokens.accent),
  }
}

/** select 专用:去掉系统默认外观差异,保留原生下拉(不自定义候选窗)。 */
export function nativeSelectStyle(): Record<string, string> {
  return { 'padding-right': `${8}px` }
}

/** 选区索引规整:null→0、负数/越界夹紧到 [0,length];end 不早于 start。 */
export function clampSelectionIndices(
  start: number | null | undefined,
  end: number | null | undefined,
  length: number,
): { start: number; end: number } {
  const clamp = (v: number | null | undefined, fallback: number): number =>
    v == null || Number.isNaN(v) ? fallback : Math.min(Math.max(0, Math.trunc(v)), length)
  const s = clamp(start, 0)
  const e = Math.max(s, clamp(end, s))
  return { start: s, end: e }
}

/**
 * setFields 是否采纳外部 value:组合输入期间绝不覆盖;字段正被聚焦(光标/选区在动)
 * 时也不覆盖,保留正在输入的内容;值相同不写(避免无谓的 DOM 变更)。
 */
export function shouldAdoptExternalValue(opts: {
  composing: boolean
  focused: boolean
  currentValue: string
  nextValue: string
}): boolean {
  if (opts.composing) return false
  if (opts.focused) return false
  return opts.currentValue !== opts.nextValue
}

/** select 选项的稳定键:用于判断是否需要重建 option 列表。 */
export function optionsKey(options: readonly NativeFieldOption[] | undefined): string {
  return (options ?? []).map((o) => `${o.value}\u0000${o.label}`).join('\u0001')
}

/** setFields 差分:需要创建的字段与需要移除的字段 id。 */
export function diffNativeFields(
  prevIds: readonly string[],
  next: readonly NativeFieldSpec[],
): { create: NativeFieldSpec[]; remove: string[] } {
  const prev = new Set(prevIds)
  const nextIds = new Set(next.map((s) => s.id))
  return {
    create: next.filter((s) => !prev.has(s.id)),
    remove: prevIds.filter((id) => !nextIds.has(id)),
  }
}

/* ---------- #201b3b 原生文件选择(字体上传) ---------- */

/**
 * #201b3b 弹出原生文件选择器:临时 input[type=file] 设 accept、挂到 document.body、click。
 * change 时取第一个文件,否则 null;监听 cancel(用户取消选择)同样返回 null。
 * 无论结果如何,最终都移除临时 input 并释放引用;不进语义层(无 ghost 节点)。
 * 仅供宿主(阅读设置面板字体上传)调用,不参与 NativeInputLayer 字段管理。
 */
export function pickNativeFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    // 不进语义层/不参与布局:透明、零尺寸、绝对定位,避免视觉与语义副作用。
    input.setAttribute('aria-hidden', 'true')
    input.style.position = 'fixed'
    input.style.left = '0'
    input.style.top = '0'
    input.style.width = '1px'
    input.style.height = '1px'
    input.style.opacity = '0'
    input.style.pointerEvents = 'none'
    let settled = false
    const settle = (file: File | null): void => {
      if (settled) return
      settled = true
      resolve(file)
    }
    input.addEventListener('change', () => {
      const file = input.files && input.files.length > 0 ? input.files[0] : null
      input.remove()
      settle(file)
    })
    input.addEventListener('cancel', () => {
      input.remove()
      settle(null)
    })
    document.body.appendChild(input)
    try {
      input.click()
    } catch (e) {
      // 极端环境 click 抛错(如沙箱限制):移除临时 input 并按取消处理。
      input.remove()
      settle(null)
    }
  })
}

/* ---------- NativeInputLayer ---------- */

interface FieldEntry {
  spec: NativeFieldSpec
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  composing: boolean
  unbinders: Array<() => void>
}

function isTextField(el: unknown): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
}

export class NativeInputLayer {
  /** 包装元素:[data-native-input-layer],absolute 叠层,pointer-events:none。 */
  readonly root: HTMLElement

  private fields = new Map<string, FieldEntry>()
  private tokens: UiTokens
  private onEvent: NativeFieldEventHandler | undefined
  private log: NativeFieldEventRecord[] = []
  private maxEvents: number
  private destroyed = false
  private styleEl: HTMLStyleElement | null = null

  constructor(opts: NativeInputLayerOptions) {
    this.tokens = opts.tokens ?? resolveUiTheme('light')
    this.onEvent = opts.onEvent
    this.maxEvents = Math.max(1, opts.maxEvents ?? 200)
    this.root = document.createElement('div')
    this.root.setAttribute('data-native-input-layer', '')
    const rs = this.root.style
    rs.position = 'absolute'
    rs.left = '0'
    rs.top = '0'
    rs.width = '100%'
    rs.height = '100%'
    rs.pointerEvents = 'none'
    // 焦点环可见性:原生 outline 在深纸色上对比不足,用令牌 accent 补一条。
    this.styleEl = document.createElement('style')
    this.root.appendChild(this.styleEl)
    this.refreshStyleEl()
    opts.container.appendChild(this.root)
  }

  /* ---------- 主题 ---------- */

  setTokens(tokens: UiTokens): void {
    if (this.destroyed) return
    this.tokens = tokens
    this.refreshStyleEl()
    for (const entry of this.fields.values()) this.applyStyle(entry)
  }

  private refreshStyleEl(): void {
    if (!this.styleEl) return
    const focus = rgbToHex(this.tokens.accent)
    this.styleEl.textContent =
      `[data-native-field]:focus{outline:2px solid ${focus};outline-offset:1px}` +
      `[data-native-field]::placeholder{color:${rgbToHex(this.tokens.ink3)};opacity:1}`
  }

  /* ---------- 字段生命周期 ---------- */

  setFields(specs: readonly NativeFieldSpec[]): void {
    if (this.destroyed) return
    const { remove } = diffNativeFields([...this.fields.keys()], specs)
    for (const id of remove) this.removeField(id)
    for (const spec of specs) {
      const existing = this.fields.get(spec.id)
      if (!existing) {
        this.createField(spec)
      } else if (existing.spec.kind !== spec.kind) {
        // kind 变化:重建(元素类型不同)。
        this.removeField(spec.id)
        this.createField(spec)
      } else {
        existing.spec = spec
        this.syncField(existing)
      }
    }
  }

  private createField(spec: NativeFieldSpec): void {
    const el =
      spec.kind === 'input'
        ? document.createElement('input')
        : spec.kind === 'textarea'
          ? document.createElement('textarea')
          : document.createElement('select')
    el.id = nativeFieldDomId(spec.id)
    el.setAttribute('data-native-field', spec.id)
    el.setAttribute('aria-label', spec.name)
    if (spec.placeholder && spec.kind !== 'select') el.setAttribute('placeholder', spec.placeholder)
    const st = el.style
    st.position = 'absolute'
    st.pointerEvents = 'auto'
    if (spec.kind === 'textarea') st.resize = 'none'
    const entry: FieldEntry = { spec, el, composing: false, unbinders: [] }
    this.fields.set(spec.id, entry)
    this.root.appendChild(el)
    this.bind(entry)
    this.syncField(entry)
  }

  private removeField(id: string): void {
    const entry = this.fields.get(id)
    if (!entry) return
    for (const unbind of entry.unbinders) unbind()
    if (document.activeElement === entry.el) entry.el.blur()
    entry.el.remove()
    this.fields.delete(id)
  }

  /** 几何 + 值 + 选项同步;保留焦点字段的焦点、光标与选区。 */
  private syncField(entry: FieldEntry): void {
    const { spec, el } = entry
    // #t201b9:可访问名(含序号)随规格同步——上移/下移/增删规则后位置变化,aria-label 须跟随;
    // 仅在变化时写,避免每帧无谓属性写(创建路径已设同名,这里不重复触发)。
    if (el.getAttribute('aria-label') !== spec.name) el.setAttribute('aria-label', spec.name)
    const h = effectiveFieldHeight(this.tokens, spec)
    el.style.left = `${spec.x}px`
    el.style.top = `${spec.y}px`
    el.style.width = `${spec.width}px`
    el.style.height = `${h}px`
    this.applyStyle(entry)
    if (el instanceof HTMLSelectElement) {
      const key = optionsKey(spec.options)
      if (el.dataset.optsKey !== key) {
        const prevValue = el.value
        el.textContent = ''
        for (const opt of spec.options ?? []) {
          const o = document.createElement('option')
          o.value = opt.value
          o.textContent = opt.label
          el.appendChild(o)
        }
        el.dataset.optsKey = key
        // 重建选项后尽量保留原选择;原值不存在则回落规格值/首项。
        const values = (spec.options ?? []).map((o) => o.value)
        el.value = values.includes(prevValue) ? prevValue : this.selectValueFor(spec)
      }
    }
    const nextValue = spec.value ?? this.selectValueFor(spec)
    if (shouldAdoptExternalValue({
      composing: entry.composing,
      focused: document.activeElement === el,
      currentValue: el.value,
      nextValue,
    })) {
      el.value = nextValue
    }
  }

  private selectValueFor(spec: NativeFieldSpec): string {
    if (spec.kind !== 'select') return spec.value ?? ''
    return spec.value ?? spec.options?.[0]?.value ?? ''
  }

  private applyStyle(entry: FieldEntry): void {
    const base = nativeFieldStyle(this.tokens)
    const extra = entry.spec.kind === 'select' ? nativeSelectStyle() : {}
    for (const [k, v] of Object.entries({ ...base, ...extra })) {
      ;(entry.el.style as unknown as Record<string, string>)[k] = v
    }
  }

  /* ---------- 事件绑定与记录 ---------- */

  private bind(entry: FieldEntry): void {
    const { el } = entry
    const fieldId = entry.spec.id
    const on = <K extends string>(type: K, handler: (ev: Event) => void): void => {
      el.addEventListener(type, handler)
      entry.unbinders.push(() => el.removeEventListener(type, handler))
    }
    on('focus', () => this.record(fieldId, 'focus'))
    on('blur', () => this.record(fieldId, 'blur'))
    on('input', () => this.record(fieldId, 'input'))
    on('change', () => this.record(fieldId, 'change'))
    on('select', () => this.record(fieldId, 'select'))
    on('compositionstart', (ev) => {
      entry.composing = true
      this.record(fieldId, 'compositionstart', this.compositionData(ev))
    })
    on('compositionupdate', (ev) => {
      entry.composing = true
      this.record(fieldId, 'compositionupdate', this.compositionData(ev))
    })
    on('compositionend', (ev) => {
      // 组合结束:浏览器已提交最终值;先清 composing 再记录(记录里 composing=false、value=最终值)。
      entry.composing = false
      this.record(fieldId, 'compositionend', this.compositionData(ev))
    })
    on('copy', (ev) => this.recordClipboard(fieldId, 'copy', ev, /* useSelection */ true))
    on('cut', (ev) => this.recordClipboard(fieldId, 'cut', ev, /* useSelection */ true))
    on('paste', (ev) => this.recordClipboard(fieldId, 'paste', ev, /* useSelection */ false))
  }

  private compositionData(ev: Event): string | undefined {
    return ev instanceof CompositionEvent ? ev.data ?? undefined : undefined
  }

  private recordClipboard(fieldId: string, type: 'copy' | 'cut' | 'paste', ev: Event, useSelection: boolean): void {
    const entry = this.fields.get(fieldId)
    let data: string | undefined
    if (useSelection) {
      // copy/cut:当前选区文本(不 preventDefault,默认行为照常执行)。
      if (entry && isTextField(entry.el)) {
        const { start, end } = this.selectionOf(entry.el)
        data = entry.el.value.slice(start, end)
      }
    } else {
      const dt = (ev as ClipboardEvent).clipboardData
      data = dt ? dt.getData('text/plain') : ''
    }
    this.record(fieldId, type, data)
  }

  private selectionOf(el: HTMLInputElement | HTMLTextAreaElement): { start: number; end: number } {
    let s: number | null = null
    let e: number | null = null
    try {
      s = el.selectionStart
      e = el.selectionEnd
    } catch {
      /* 个别引擎在特定控件上抛错:按无选区处理 */
    }
    return clampSelectionIndices(s, e, el.value.length)
  }

  private record(fieldId: string, type: NativeFieldType, data?: string): void {
    if (this.destroyed) return
    const entry = this.fields.get(fieldId)
    const el = entry?.el
    const value = el ? String(el.value ?? '') : ''
    let selectionStart: number | null = null
    let selectionEnd: number | null = null
    if (el && isTextField(el)) {
      try {
        selectionStart = el.selectionStart
        selectionEnd = el.selectionEnd
      } catch {
        /* 同上 */
      }
    }
    const rec: NativeFieldEventRecord = {
      fieldId,
      type,
      value,
      selectionStart,
      selectionEnd,
      composing: entry?.composing ?? false,
    }
    if (data !== undefined) rec.data = data
    this.log.push(rec)
    if (this.log.length > this.maxEvents) this.log.splice(0, this.log.length - this.maxEvents)
    this.onEvent?.(rec)
  }

  /* ---------- 查询与焦点 ---------- */

  /** 事件日志副本(最近 maxEvents 条)。 */
  events(): NativeFieldEventRecord[] {
    return [...this.log]
  }

  /** 清空事件日志(测试/产品重置用)。 */
  clearEvents(): void {
    this.log.length = 0
  }

  fieldElement(fieldId: string): HTMLElement | null {
    return this.fields.get(fieldId)?.el ?? null
  }

  count(): number {
    return this.fields.size
  }

  isComposing(fieldId: string): boolean {
    return this.fields.get(fieldId)?.composing ?? false
  }

  /** 可编程聚焦;字段不存在返回 false。 */
  focusField(fieldId: string): boolean {
    const el = this.fields.get(fieldId)?.el
    if (!el) return false
    el.focus({ preventScroll: true })
    return document.activeElement === el
  }

  /** 失焦当前聚焦的本层字段;无则无操作。 */
  blurField(): void {
    const ae = document.activeElement
    if (ae instanceof HTMLElement && this.root.contains(ae) && ae.hasAttribute('data-native-field')) {
      ae.blur()
    }
  }

  /** 当前聚焦的本层字段 id;无则 null。 */
  activeFieldId(): string | null {
    const ae = document.activeElement
    if (ae instanceof HTMLElement && this.root.contains(ae)) {
      const id = ae.getAttribute('data-native-field')
      if (id) return id
    }
    return null
  }

  /* ---------- 销毁 ---------- */

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.blurField()
    for (const id of [...this.fields.keys()]) this.removeField(id)
    this.fields.clear()
    this.root.remove()
    this.styleEl = null
  }
}