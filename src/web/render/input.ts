// 输入分发:画布 DOM 事件(指针/触摸/滚轮/键盘)→ 逻辑坐标映射 → 当前场景 onInput。
// 一律不 preventDefault:不拦截页面行为,也不阻断画布点击聚焦(键盘输入依赖焦点)。

import { mapClientToLogical } from './coords'
import type { RenderInputEvent } from './types'

export interface InputTarget {
  canvas: HTMLCanvasElement
  /** 当前逻辑尺寸(CSS px):按事件读取,与 resize 保持同步。 */
  logicalSize(): { width: number; height: number }
  onInput(ev: RenderInputEvent): void
  /** 场景是否阻止默认行为(可选;仅 keydown 使用,见 RenderScene.onInputPrevent)。 */
  onInputPrevent?(ev: RenderInputEvent): boolean
}

/** 挂接监听;返回拆卸函数。 */
export function attachInput(target: InputTarget): () => void {
  const { canvas } = target
  let lastX = 0
  let lastY = 0

  const toLogical = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect()
    const size = target.logicalSize()
    return mapClientToLogical(rect, clientX, clientY, size.width, size.height)
  }

  // #202a 指针设备类型映射:原生 PointerEvent.pointerType 透传,非 mouse/touch/pen 回落 'mouse'。
  const toPointerType = (e: PointerEvent): 'mouse' | 'touch' | 'pen' =>
    e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse'

  const onPointerDown = (e: PointerEvent) => {
    const p = toLogical(e.clientX, e.clientY)
    lastX = p.x
    lastY = p.y
    // 指针捕获:按下后指针移出画布(如把列表拖出窗口上缘)时 move/up 仍派发到画布;
    // 否则 pointerup 丢失 → 场景拖动态悬挂 → isAnimating 恒真、永不停帧。
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      /* pointerId 已失效等:不捕获,行为退回按下即失 */
    }
    target.onInput({ type: 'pointerdown', x: p.x, y: p.y, pointerId: e.pointerId, button: e.button, pointerType: toPointerType(e) })
  }
  const onPointerMove = (e: PointerEvent) => {
    const p = toLogical(e.clientX, e.clientY)
    lastX = p.x
    lastY = p.y
    target.onInput({ type: 'pointermove', x: p.x, y: p.y, pointerId: e.pointerId, button: e.button, pointerType: toPointerType(e) })
  }
  const onPointerUp = (e: PointerEvent) => {
    const p = toLogical(e.clientX, e.clientY)
    target.onInput({ type: 'pointerup', x: p.x, y: p.y, pointerId: e.pointerId, button: e.button, pointerType: toPointerType(e) })
  }
  const onPointerCancel = (e: PointerEvent) => {
    // 指针被浏览器取消(原生手势抢占/设备丢失):按 up 收尾,防止拖动态悬挂。
    const p = toLogical(e.clientX, e.clientY)
    target.onInput({ type: 'pointerup', x: p.x, y: p.y, pointerId: e.pointerId, button: e.button, pointerType: toPointerType(e) })
  }

  const touchPoint = (e: TouchEvent) => e.touches[0] ?? e.changedTouches[0] ?? null
  const onTouchStart = (e: TouchEvent) => {
    const t = touchPoint(e)
    if (!t) return
    const p = toLogical(t.clientX, t.clientY)
    lastX = p.x
    lastY = p.y
    target.onInput({ type: 'touchstart', x: p.x, y: p.y, touchCount: e.touches.length })
  }
  const onTouchMove = (e: TouchEvent) => {
    const t = touchPoint(e)
    if (!t) return
    const p = toLogical(t.clientX, t.clientY)
    lastX = p.x
    lastY = p.y
    target.onInput({ type: 'touchmove', x: p.x, y: p.y, touchCount: e.touches.length })
  }
  const onTouchEnd = (e: TouchEvent) => {
    const t = touchPoint(e)
    if (!t) return
    const p = toLogical(t.clientX, t.clientY)
    target.onInput({ type: 'touchend', x: p.x, y: p.y, touchCount: e.touches.length })
  }

  const onWheel = (e: WheelEvent) => {
    const p = toLogical(e.clientX, e.clientY)
    target.onInput({ type: 'wheel', x: p.x, y: p.y, deltaX: e.deltaX, deltaY: e.deltaY })
  }
  const onKeyDown = (e: KeyboardEvent) => {
    // 键盘坐标取最近指针位置(无指针事件时为原点);键名原样分发。
    const ev: RenderInputEvent = { type: 'keydown', key: e.key, x: lastX, y: lastY, shiftKey: e.shiftKey }
    if (target.onInputPrevent?.(ev)) e.preventDefault()
    target.onInput(ev)
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerCancel)
  canvas.addEventListener('touchstart', onTouchStart)
  canvas.addEventListener('touchmove', onTouchMove)
  canvas.addEventListener('touchend', onTouchEnd)
  canvas.addEventListener('wheel', onWheel)
  canvas.addEventListener('keydown', onKeyDown)

  return () => {
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('pointercancel', onPointerCancel)
    canvas.removeEventListener('touchstart', onTouchStart)
    canvas.removeEventListener('touchmove', onTouchMove)
    canvas.removeEventListener('touchend', onTouchEnd)
    canvas.removeEventListener('wheel', onWheel)
    canvas.removeEventListener('keydown', onKeyDown)
  }
}
