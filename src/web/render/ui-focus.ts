/**
 * 画布内键盘焦点模型(纯函数,无 DOM)。
 *
 * Tab 顺序 = order 数组顺序;禁用项跳过;首尾循环。
 * 弹窗打开时压入模态焦点环(焦点约束在弹窗内),关闭时弹回原焦点。
 * #199 的语义 DOM 层可复用同一模型映射真实 DOM 焦点。
 */

import type { SemanticRect } from './ui-semantic'

export interface FocusableItem {
  id: string
  rect?: SemanticRect
  disabled?: boolean
}

export interface FocusModel {
  /** 当前焦点环(id 序列)。 */
  order: string[]
  /** 当前焦点在 order 中的下标;-1 = 无焦点。 */
  index: number
  /** 无焦点时 Tab 的落点(通常 0)。 */
  entryIndex: number
  /** 模态栈:压入前的 order+index。 */
  saved: Array<{ order: string[]; index: number }>
}

export function createFocusModel(order: readonly string[], entryIndex = 0): FocusModel {
  return { order: [...order], index: -1, entryIndex, saved: [] }
}

export function focusId(model: FocusModel): string | null {
  return model.index >= 0 && model.index < model.order.length ? model.order[model.index] : null
}

function isUsable(model: FocusModel, items: ReadonlyMap<string, FocusableItem>, id: string): boolean {
  const it = items.get(id)
  return !!it && it.disabled !== true
}

/** 朝 dir(+1 Tab / -1 Shift+Tab)移动焦点;跳过禁用项,首尾循环。返回是否移动了。 */
export function moveFocus(
  model: FocusModel,
  dir: 1 | -1,
  items: ReadonlyMap<string, FocusableItem>,
): boolean {
  const n = model.order.length
  if (n === 0) return false
  if (model.index < 0) {
    // 无焦点:从入口落点开始,向前找第一个可用项
    for (let step = 0; step < n; step++) {
      const i = (model.entryIndex + dir * step + n * 2) % n
      if (isUsable(model, items, model.order[i])) {
        model.index = i
        return true
      }
    }
    return false
  }
  for (let step = 1; step <= n; step++) {
    const i = (model.index + dir * step + n * 2) % n
    if (isUsable(model, items, model.order[i])) {
      model.index = i
      return true
    }
  }
  return false
}

/** 直接聚焦某 id(点击/编程聚焦);不在环内或禁用则返回 false。 */
export function setFocus(model: FocusModel, id: string, items: ReadonlyMap<string, FocusableItem>): boolean {
  const i = model.order.indexOf(id)
  if (i < 0) return false
  if (!isUsable(model, items, id)) return false
  model.index = i
  return true
}

export function clearFocus(model: FocusModel): void {
  model.index = -1
}

/** 压入模态焦点环(弹窗打开):保存当前环与焦点。 */
export function pushModal(model: FocusModel, order: readonly string[], entryIndex = 0): void {
  model.saved.push({ order: [...model.order], index: model.index })
  model.order = [...order]
  model.index = -1
  model.entryIndex = entryIndex
}

/** 弹出模态焦点环(弹窗关闭):恢复焦点到打开前;返回恢复到的 id。 */
export function popModal(model: FocusModel): string | null {
  const prev = model.saved.pop()
  if (!prev) return null
  model.order = prev.order
  model.index = prev.index
  return model.index >= 0 ? model.order[model.index] : null
}

export function modalDepth(model: FocusModel): number {
  return model.saved.length
}