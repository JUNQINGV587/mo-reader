/**
 * 命中测试(纯函数,无 DOM)。
 *
 * 控件命中 = 逻辑坐标点与控件矩形;触控目标不足 44 逻辑 px 时
 * 命中盒按中心扩到 tap 尺寸(绘制不受影响),--mo-tap 口径。
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export function pointInRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height
}

export function expandRect(r: Rect, pad: number): Rect {
  return { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 }
}

/** 触控目标:不足 minTap 的边按中心扩到 minTap。 */
export function tapTargetRect(r: Rect, minTap = 44): Rect {
  const w = Math.max(r.width, minTap)
  const h = Math.max(r.height, minTap)
  return {
    x: r.x - (w - r.width) / 2,
    y: r.y - (h - r.height) / 2,
    width: w,
    height: h,
  }
}

export interface HitCandidate {
  id: string
  rect: Rect
  /** 是否参与命中(禁用/隐藏控件返回 false)。 */
  enabled?: boolean
}

/**
 * 自上而下命中:entries 按绘制序(后画的在上层),返回最上层命中 id。
 * 触控盒 = tapTargetRect(rect, minTap);命中判定用触控盒。
 */
export function hitTest<T extends HitCandidate>(
  x: number,
  y: number,
  entries: readonly T[],
  minTap = 44,
): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e.enabled === false) continue
    if (pointInRect(x, y, tapTargetRect(e.rect, minTap))) return e.id
  }
  return null
}

/** 严格矩形命中(不做触控扩展):用于「点到的确实是该控件」类断言。 */
export function hitTestExact<T extends HitCandidate>(x: number, y: number, entries: readonly T[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]
    if (e.enabled === false) continue
    if (pointInRect(x, y, e.rect)) return e.id
  }
  return null
}