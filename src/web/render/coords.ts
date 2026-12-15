// 输入坐标映射:视口客户坐标 → 画布逻辑坐标(CSS px)。
// 纯函数、零运行时依赖(test/render-core.test.js 直接引用,只允许可剥离语法)。

export interface ClientRectLike {
  left: number
  top: number
  width: number
  height: number
}

export interface LogicalPoint {
  x: number
  y: number
}

/**
 * 比例式映射:兼容画布被显示缩放(rect.width ≠ logicalWidth)的情形。
 * rect 零尺寸时回退原点,避免除零。
 */
export function mapClientToLogical(
  rect: ClientRectLike,
  clientX: number,
  clientY: number,
  logicalWidth: number,
  logicalHeight: number,
): LogicalPoint {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 }
  return {
    x: ((clientX - rect.left) / rect.width) * logicalWidth,
    y: ((clientY - rect.top) / rect.height) * logicalHeight,
  }
}
