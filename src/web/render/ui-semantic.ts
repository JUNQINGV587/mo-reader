/**
 * 控件语义描述(纯数据 + 注册表,无 DOM)。
 *
 * 供 #199 构建语义/选区 DOM 层消费:控件库为每个控件产出语义节点,
 * 场景经 SemanticRegistry 查询当前活动语义集合,变更可订阅通知。
 * 本卡不创建任何 DOM 语义层。
 */

export type SemanticRole =
  | 'button'
  | 'tablist'
  | 'tab'
  | 'list'
  | 'listitem'
  | 'grid'
  | 'griditem'
  | 'dialog'
  | 'alert'
  | 'status'
  | 'image'
  | 'icon'
  | 'heading'
  | 'scrollbox'
  // #t217 R2:目录查询/跳转输入框与卷行(原 reader-shell 用 as unknown as 强塞的私造值;
  // 并入联合后为一级角色,ROLE_MAP 显式映射,不再走兜底)。
  | 'textbox'
  | 'text'

export interface SemanticStates {
  disabled?: boolean
  selected?: boolean
  expanded?: boolean
  checked?: boolean
  focused?: boolean
  /** 加载中(状态占位/图片加载中)。 */
  busy?: boolean
  /** 加载失败/错误。 */
  error?: boolean
  /** 模态弹窗打开。 */
  modal?: boolean
}

export interface SemanticRect {
  x: number
  y: number
  width: number
  height: number
}

export interface SemanticNode {
  id: string
  role: SemanticRole
  /** 必填非空:无障碍名称(gallery 验收逐条检查)。 */
  name: string
  states?: SemanticStates
  /** 逻辑 CSS px 边界;不可见/未布局控件可为 undefined。 */
  bounds?: SemanticRect
  parent?: string
}

function cloneNode(n: SemanticNode): SemanticNode {
  return { ...n, states: { ...(n.states ?? {}) }, bounds: n.bounds ? { ...n.bounds } : undefined }
}

export class SemanticRegistry {
  private nodes = new Map<string, SemanticNode>()
  private listeners = new Set<() => void>()
  private version = 0
  private batchDepth = 0
  private batchDirty = false

  /** 写入/更新一个节点。name 为空即抛错——语义 name 必填。 */
  upsert(node: SemanticNode): void {
    if (!node.name || node.name.trim().length === 0) {
      throw new Error(`semantic node "${node.id}" requires a non-empty name`)
    }
    const prev = this.nodes.get(node.id)
    const bounds = node.bounds ? { ...node.bounds } : undefined
    this.nodes.set(node.id, { ...node, bounds, states: { ...(prev?.states ?? {}), ...(node.states ?? {}) } })
    this.bump()
  }

  /** 只更新状态字段(焦点/选中/加载相等高频小变更)。 */
  setStates(id: string, states: SemanticStates): void {
    const prev = this.nodes.get(id)
    if (!prev) return
    const merged: SemanticStates = { ...prev.states }
    for (const [k, v] of Object.entries(states)) {
      if (v === undefined) delete (merged as Record<string, unknown>)[k]
      else (merged as Record<string, unknown>)[k] = v
    }
    this.nodes.set(id, { ...prev, states: merged })
    this.bump()
  }

  remove(id: string): boolean {
    const had = this.nodes.delete(id)
    if (had) this.bump()
    return had
  }

  /** 按 id 前缀移除(列表窗口化:只保留可见窗口的 listitem)。 */
  removePrefix(prefix: string): number {
    let n = 0
    for (const id of [...this.nodes.keys()]) {
      if (id.startsWith(prefix)) {
        this.nodes.delete(id)
        n++
      }
    }
    if (n) this.bump()
    return n
  }

  get(id: string): SemanticNode | undefined {
    const n = this.nodes.get(id)
    return n ? cloneNode(n) : undefined
  }

  has(id: string): boolean {
    return this.nodes.has(id)
  }

  size(): number {
    return this.nodes.size
  }

  /** 当前活动语义节点集合(插入序)。 */
  all(): SemanticNode[] {
    return [...this.nodes.values()].map(cloneNode)
  }

  /** 语义集合变更通知;返回取消订阅。控件场景据此 requestFrame/通知 #199。 */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 合并多次写入为一次变更通知:批内 bump 延迟,批结束后至多发一次。
   *  窗口同步(每帧)用它避免逐节点 bump 触发监听器风暴。 */
  batch(fn: () => void): void {
    this.batchDepth++
    try {
      fn()
    } finally {
      this.batchDepth--
      if (this.batchDepth === 0 && this.batchDirty) {
        this.batchDirty = false
        this.bump()
      }
    }
  }

  /** 每次变更自增;#199 可据此判断集合是否更新。 */
  revision(): number {
    return this.version
  }

  reset(): void {
    this.nodes.clear()
    this.bump()
  }

  private bump(): void {
    if (this.batchDepth > 0) {
      this.batchDirty = true
      return
    }
    this.version++
    for (const l of [...this.listeners]) l()
  }
}
