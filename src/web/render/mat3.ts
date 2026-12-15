// 2D 仿射矩阵:列主序 [a,b,c,d,e,f](与 canvas setTransform 同布局):
//   x' = a*x + c*y + e
//   y' = b*x + d*y + f
// 纯函数、零运行时依赖——test/render-core.test.js 经 node 类型剥离直接引用,
// 因此本文件只允许可剥离语法(无 enum/参数属性/命名空间)。

export type Mat3 = [number, number, number, number, number, number]

export function mat3Identity(): Mat3 {
  return [1, 0, 0, 1, 0, 0]
}

/** A∘B:先应用 B,再应用 A(与 canvas 变换叠加顺序一致)。 */
export function mat3Multiply(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

export function mat3Translate(tx: number, ty: number): Mat3 {
  return [1, 0, 0, 1, tx, ty]
}

export function mat3Scale(sx: number, sy: number): Mat3 {
  return [sx, 0, 0, sy, 0, 0]
}

export function mat3Rotate(rad: number): Mat3 {
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return [c, s, -s, c, 0, 0]
}

/** 逻辑坐标(CSS px,左上原点 y 向下)→ 裁剪空间(-1..1,y 向上)。 */
export function mat3ProjectToClip(width: number, height: number): Mat3 {
  return [2 / width, 0, 0, -2 / height, -1, 1]
}

/** 展开为 uniformMatrix3fv 需要的 9 元列主序数组(z 行/列为单位阵)。 */
export function mat3ToGLArray(m: Mat3): Float32Array {
  return new Float32Array([m[0], m[1], 0, m[2], m[3], 0, m[4], m[5], 1])
}
