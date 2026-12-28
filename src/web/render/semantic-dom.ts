/**
 * #199a 不可见 DOM 语义层:把 SemanticRegistry 的节点逐一镜像成
 * 不可见但可被无障碍树/role 查询访问的真实 DOM 节点,让读屏与
 * role/aria 查询能触达 canvas 内控件的语义。
 *
 * 不可见性约定(每条都是硬约束,验收逐条检查):
 * - 容器与节点用 opacity:0 + pointer-events:none——绝不用
 *   display:none / visibility:hidden / aria-hidden(那会把你逐出无障碍树);
 * - 不拦截 canvas 指针事件(容器 pointer-events:none),不改变截图像素(opacity:0);
 * - 节点 position:absolute,left/top/width/height 与 SemanticRect 一一对齐(约 1px 容差);
 * - 无边界的节点(toast 等)照常建节点承载 role/name,只是不定位。
 *
 * 同步:订阅 SemanticRegistry.onChange,增/改/删与 registry 一致;
 * 列表/网格窗口化滚动进出、弹窗开关、toast 过期都不留陈旧节点。
 *
 * 生命周期:随场景 mount 创建、unmount 销毁;renderer 无 WebGL2 错误页
 * 路径下场景从不激活 → 语义层从不创建,天然无残留。
 */

import type { SemanticNode, SemanticRect, SemanticRole, SemanticStates } from './ui-semantic'
import type { SemanticRegistry } from './ui-semantic'

/** 语义容器 DOM id(测试与销毁都按它找)。 */
export const SEMANTIC_CONTAINER_ID = 'mo-semantic-dom'
/** 每个语义节点携带的稳定 id 属性(值 = SemanticNode.id,同时就是 DOM id)。 */
export const SEMANTIC_ID_ATTR = 'data-semantic-id'
/** 聚焦标记属性(聚焦不是 ARIA 状态,用 data 属性;canvas 侧用 aria-activedescendant 指向它)。 */
export const FOCUSED_ATTR = 'data-focused'

/**
 * 语义角色 → ARIA role。griditem→gridcell、image/icon→img、scrollbox→group、
 * dialog/alert/status→同名,均为卡面映射表里最近的合法 ARIA 映射。
 * #t217 R2:textbox→textbox(ARIA 1.2 同名合法角色;目录查询/跳转输入框);
 * text→generic(ARIA 1.2 无独立 text 角色;卷行是分隔标签而非散文段落,不取 paragraph;
 * 显式映射保持既有「卷行非 button generic」契约,不再是 ?? 兜底)。
 * Record<SemanticRole,string> 由类型检查强制全角色覆盖;单测
 * test/controls-semantic.test.js 锁定完整性。
 */
export const SEMANTIC_ROLE_MAP: Readonly<Record<SemanticRole, string>> = {
  button: 'button',
  tablist: 'tablist',
  tab: 'tab',
  list: 'list',
  listitem: 'listitem',
  grid: 'grid',
  griditem: 'gridcell',
  dialog: 'dialog',
  alert: 'alert',
  status: 'status',
  image: 'img',
  icon: 'img',
  heading: 'heading',
  scrollbox: 'group',
  textbox: 'textbox',
  text: 'generic',
}

/** states → ARIA 属性:error→aria-invalid,其余同名;focused 走 data-focused(见 FOCUSED_ATTR)。 */
const STATE_ATTRS: ReadonlyArray<readonly [keyof SemanticStates, string]> = [
  ['disabled', 'aria-disabled'],
  ['selected', 'aria-selected'],
  ['expanded', 'aria-expanded'],
  ['checked', 'aria-checked'],
  ['busy', 'aria-busy'],
  ['error', 'aria-invalid'],
  ['modal', 'aria-modal'],
]

interface SemNodeRec {
  el: HTMLElement
  appliedRole: string
  appliedName: string
  appliedRect: SemanticRect | null
}

export interface SemanticDomOptions {
  /** canvas 所在容器(host);语义层容器挂在它下面,坐标即容器内坐标。 */
  container: HTMLElement
  /** aria-activedescendant/role 的管理目标;缺省取容器内第一个 canvas。 */
  canvas?: HTMLElement | null
  /** canvas 的 aria-label(应用名)。 */
  canvasLabel?: string
}

export class SemanticDomLayer {
  private readonly registry: SemanticRegistry
  private readonly container: HTMLElement
  private readonly hostEl: HTMLElement
  private readonly canvas: HTMLElement | null
  private readonly canvasLabel: string
  private readonly nodes = new Map<string, SemNodeRec>()
  private readonly offRegistry: () => void
  private focusedId: string | null = null
  private destroyed = false

  constructor(registry: SemanticRegistry, options: SemanticDomOptions) {
    this.registry = registry
    this.container = options.container
    this.canvas = options.canvas ?? options.container.querySelector('canvas')
    this.canvasLabel = options.canvasLabel ?? '阅读界面'
    this.hostEl = document.createElement('div')
    this.hostEl.id = SEMANTIC_CONTAINER_ID
    const s = this.hostEl.style
    s.position = 'absolute'
    s.left = '0px'
    s.top = '0px'
    s.width = '100%'
    s.height = '100%'
    // 硬约束:透明且不拦截指针;不得换成 display:none/visibility:hidden/aria-hidden。
    s.pointerEvents = 'none'
    s.opacity = '0'
    s.overflow = 'hidden'
    this.container.appendChild(this.hostEl)
    if (this.canvas) {
      this.canvas.setAttribute('role', 'application')
      this.canvas.setAttribute('aria-label', this.canvasLabel)
    }
    this.offRegistry = this.registry.onChange(() => this.sync())
    this.sync()
  }

  /** 语义容器(测试查询用)。 */
  get element(): HTMLElement {
    return this.hostEl
  }

  /** 当前聚焦节点 id(无焦点为 null);与 registry 的 focused 状态一致。 */
  getFocusedId(): string | null {
    return this.focusedId
  }

  /** 全量同步:registry.all() 与 DOM 节点一一对应(新增/更新/删除)。 */
  sync(): void {
    if (this.destroyed) return
    const seen = new Set<string>()
    let focusedId: string | null = null
    for (const node of this.registry.all()) {
      seen.add(node.id)
      if (node.states && node.states.focused === true) focusedId = node.id
      let rec = this.nodes.get(node.id)
      if (!rec) {
        const el = document.createElement('div')
        el.id = node.id
        el.setAttribute(SEMANTIC_ID_ATTR, node.id)
        const s = el.style
        s.position = 'absolute'
        s.pointerEvents = 'none'
        s.opacity = '0'
        this.hostEl.appendChild(el)
        rec = { el, appliedRole: '', appliedName: '', appliedRect: null }
        this.nodes.set(node.id, rec)
      }
      this.applyNode(rec, node)
    }
    // 陈旧节点清理:窗口滚出、弹窗关闭、toast 过期、场景换内容。
    for (const [id, rec] of this.nodes) {
      if (!seen.has(id)) {
        rec.el.remove()
        this.nodes.delete(id)
      }
    }
    if (focusedId !== this.focusedId) {
      this.focusedId = focusedId
      if (this.canvas) {
        if (focusedId) this.canvas.setAttribute('aria-activedescendant', focusedId)
        else this.canvas.removeAttribute('aria-activedescendant')
      }
    }
  }

  private applyNode(rec: SemNodeRec, node: SemanticNode): void {
    // SEMANTIC_ROLE_MAP 已覆盖全部联合角色(类型强制);?? 仅防御联合外运行时值。
    const role = SEMANTIC_ROLE_MAP[node.role] ?? 'generic'
    if (role !== rec.appliedRole) {
      rec.el.setAttribute('role', role)
      rec.appliedRole = role
    }
    if (node.name !== rec.appliedName) {
      rec.el.setAttribute('aria-label', node.name)
      rec.appliedName = node.name
    }
    const states: SemanticStates = node.states ?? {}
    for (const [key, attr] of STATE_ATTRS) {
      const on = states[key] === true
      const had = rec.el.hasAttribute(attr)
      if (on && !had) rec.el.setAttribute(attr, 'true')
      else if (!on && had) rec.el.removeAttribute(attr)
    }
    const focused = states.focused === true
    const hadFocused = rec.el.hasAttribute(FOCUSED_ATTR)
    if (focused && !hadFocused) rec.el.setAttribute(FOCUSED_ATTR, 'true')
    else if (!focused && hadFocused) rec.el.removeAttribute(FOCUSED_ATTR)
    const rect = node.bounds ?? null
    const prev = rec.appliedRect
    if (
      !prev !== !rect ||
      (rect && prev && (prev.x !== rect.x || prev.y !== rect.y || prev.width !== rect.width || prev.height !== rect.height))
    ) {
      rec.appliedRect = rect ? { ...rect } : null
      const s = rec.el.style
      if (rect) {
        s.left = `${rect.x}px`
        s.top = `${rect.y}px`
        s.width = `${rect.width}px`
        s.height = `${rect.height}px`
      } else {
        s.left = ''
        s.top = ''
        s.width = ''
        s.height = ''
      }
    }
  }

  /** 销毁:移除全部节点与容器、退订 registry、还原 canvas 上由本层设置的属性。 */
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.offRegistry()
    for (const rec of this.nodes.values()) rec.el.remove()
    this.nodes.clear()
    this.hostEl.remove()
    if (this.canvas) {
      this.canvas.removeAttribute('role')
      this.canvas.removeAttribute('aria-label')
      this.canvas.removeAttribute('aria-activedescendant')
    }
    this.focusedId = null
  }
}
