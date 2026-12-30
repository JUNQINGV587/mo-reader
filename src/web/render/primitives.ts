// 基础图元:实心矩形、圆角矩形、线、纹理 quad、裁剪(scissor 栈)、变换(mat3 栈)、透明度。
// 几何按 draw 调用瞬态生成(bufferData DYNAMIC_DRAW,逐三角形展开)——底座规模下以此
// 避免场景持有持久 GL 对象:上下文恢复后只需重建程序层与纹理缓存,场景代码原样重画。
// 坐标系:逻辑坐标(CSS px,左上原点 y 向下);u_mvp = 投影 ∘ 变换栈积。

import type { GLLayer } from './gl'
import { mat3Identity, mat3Multiply, mat3ProjectToClip, mat3ToGLArray, type Mat3 } from './mat3'
import type { RGBA } from './types'

/** 交错顶点:x, y, u, v(4 float = 16 字节)。 */
const STRIDE_BYTES = 16
const ROUND_RECT_CORNER_SEGMENTS = 6

interface ClipRect {
  x: number
  y: number
  w: number
  h: number
}

/** 四边形(左上 + 宽高)展开为两个三角形(6 顶点);uv 可选。 */
function quadVerts(x: number, y: number, w: number, h: number, uv: boolean): Float32Array {
  // v0 左上, v1 右上, v2 左下, v3 右下;三角形 (v0,v1,v2) + (v2,v1,v3)
  const out = new Float32Array(6 * 4)
  const put = (i: number, px: number, py: number, u: number, v: number) => {
    out[i * 4] = px
    out[i * 4 + 1] = py
    out[i * 4 + 2] = uv ? u : 0
    out[i * 4 + 3] = uv ? v : 0
  }
  put(0, x, y, 0, 0)
  put(1, x + w, y, 1, 0)
  put(2, x, y + h, 0, 1)
  put(3, x + w, y + h, 1, 1)
  put(4, x, y + h, 0, 1)
  put(5, x + w, y, 1, 0)
  return out
}

/** 四边形 + 子矩形 uv 区间(字形图集):顶点序与 quadVerts 一致。 */
function quadVertsUV(
  x: number,
  y: number,
  w: number,
  h: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): Float32Array {
  const out = new Float32Array(6 * 4)
  const put = (i: number, px: number, py: number, u: number, v: number) => {
    out[i * 4] = px
    out[i * 4 + 1] = py
    out[i * 4 + 2] = u
    out[i * 4 + 3] = v
  }
  put(0, x, y, u0, v0)
  put(1, x + w, y, u1, v0)
  put(2, x, y + h, u0, v1)
  put(3, x + w, y + h, u1, v1)
  put(4, x, y + h, u0, v1)
  put(5, x + w, y, u1, v0)
  return out
}

export class Primitives {
  private gl: WebGL2RenderingContext
  private solidProgram: WebGLProgram
  private texturedProgram: WebGLProgram
  private solidUMvp: WebGLUniformLocation | null
  private solidUColor: WebGLUniformLocation | null
  private solidUDim: WebGLUniformLocation | null
  private texturedUDim: WebGLUniformLocation | null
  private dim = 1
  private texturedUMvp: WebGLUniformLocation | null
  private texturedUTex: WebGLUniformLocation | null
  private texturedUAlpha: WebGLUniformLocation | null
  private vaoSolid: WebGLVertexArrayObject
  private vaoTextured: WebGLVertexArrayObject
  private vbo: WebGLBuffer

  private projection: Mat3 = mat3Identity()
  private logicalWidth = 0
  private logicalHeight = 0
  private dpr = 1
  private modelStack: Mat3[] = []
  private clipStack: ClipRect[] = []

  constructor(layer: GLLayer) {
    const gl = layer.gl
    this.gl = gl
    this.solidProgram = layer.solid.program
    this.texturedProgram = layer.textured.program
    this.solidUMvp = layer.solid.uniforms.u_mvp
    this.solidUColor = layer.solid.uniforms.u_color ?? null
    this.solidUDim = layer.solid.uniforms.u_dim ?? null
    this.texturedUDim = layer.textured.uniforms.u_dim ?? null
    this.texturedUMvp = layer.textured.uniforms.u_mvp
    this.texturedUTex = layer.textured.uniforms.u_tex ?? null
    this.texturedUAlpha = layer.textured.uniforms.u_alpha ?? null

    // 两个 VAO 共享同一 VBO:solid 只取 a_pos,textured 取 a_pos+a_uv。
    this.vbo = gl.createBuffer() as WebGLBuffer
    this.vaoSolid = gl.createVertexArray() as WebGLVertexArrayObject
    this.vaoTextured = gl.createVertexArray() as WebGLVertexArrayObject
    gl.bindVertexArray(this.vaoSolid)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, STRIDE_BYTES, 0)
    gl.bindVertexArray(this.vaoTextured)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, STRIDE_BYTES, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE_BYTES, 8)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
  }

  /** 每帧开始:重置变换/裁剪栈与设备状态(上下文恢复后的新实例也走这里)。 */
  beginFrame(width: number, height: number, dpr: number): void {
    this.logicalWidth = width
    this.logicalHeight = height
    this.dpr = dpr
    this.modelStack.length = 0
    this.clipStack.length = 0
    this.projection = mat3ProjectToClip(Math.max(width, 1), Math.max(height, 1))
    const gl = this.gl
    this.dim = 1
    gl.disable(gl.SCISSOR_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
  }

  /**
   * 用指定颜色清空整个颜色缓冲(忽略裁剪)。整屏背景应走这里而不是画一个全屏 quad:
   * 清屏不产生整屏片段着色与混合(BUG #217:阅读页每帧纸面曾占 ~2-4ms)。
   */
  clear(color: RGBA, alpha = 1): void {
    const gl = this.gl
    gl.disable(gl.SCISSOR_TEST)
    gl.clearColor(color[0] / 255, color[1] / 255, color[2] / 255, (color[3] / 255) * alpha)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  /**
   * 设置场景级亮度乘法(0..1):实心/纹理片元在着色器里乘上它,替代整屏暗色遮罩
   * (全屏混合在软件/移动 GPU 上每帧多一次整屏 pass,BUG #217 亮度变体实测超标)。
   * 只影响随后由本对象绘制的场景内容;调用方须在壳层 UI 之前恢复为 1。
   */
  setDim(factor: number): void {
    this.dim = Number.isFinite(factor) ? Math.max(0, Math.min(1, factor)) : 1
  }

  /** 实心矩形(左上 + 宽高,逻辑坐标)。 */
  rect(x: number, y: number, w: number, h: number, color: RGBA, alpha = 1): void {
    this.emitSolid(quadVerts(x, y, w, h, false), color, alpha)
  }

  /** 圆角矩形:轮廓多边形 + 扇形三角化(凸多边形,任取一点为扇心)。 */
  roundRect(x: number, y: number, w: number, h: number, radius: number, color: RGBA, alpha = 1): void {
    const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2))
    const corners: Array<[number, number, number, number]> = [
      // [圆心x, 圆心y, 起始角, 终止角](y 向下,顺时针)
      [x + w - r, y + r, -Math.PI / 2, 0],
      [x + w - r, y + h - r, 0, Math.PI / 2],
      [x + r, y + h - r, Math.PI / 2, Math.PI],
      [x + r, y + r, Math.PI, (3 * Math.PI) / 2],
    ]
    const points: number[] = []
    const segs = ROUND_RECT_CORNER_SEGMENTS
    for (const [cx, cy, a0, a1] of corners) {
      for (let i = 0; i <= segs; i++) {
        const angle = a0 + ((a1 - a0) * i) / segs
        points.push(cx + r * Math.cos(angle), cy + r * Math.sin(angle))
      }
    }
    const n = points.length / 2
    const verts = new Float32Array((n - 2) * 3 * 4)
    let o = 0
    for (let i = 1; i + 1 < n; i++) {
      for (const vi of [0, i, i + 1]) {
        verts[o++] = points[vi * 2]
        verts[o++] = points[vi * 2 + 1]
        verts[o++] = 0
        verts[o++] = 0
      }
    }
    this.emitSolid(verts, color, alpha)
  }

  /** 线:沿方向的矩形 quad(宽 width,逻辑坐标)。零长线段跳过。 */
  line(x1: number, y1: number, x2: number, y2: number, width: number, color: RGBA, alpha = 1): void {
    const dx = x2 - x1
    const dy = y2 - y1
    const len = Math.hypot(dx, dy)
    if (len === 0) return
    const nx = (-dy / len) * (width / 2)
    const ny = (dx / len) * (width / 2)
    // 四边形四角:a(x1+nx,y1+ny) b(x1-nx,y1-ny) c(x2+nx,y2+ny) d(x2-nx,y2-ny)
    const out = new Float32Array(6 * 4)
    const put = (i: number, px: number, py: number) => {
      out[i * 4] = px
      out[i * 4 + 1] = py
    }
    put(0, x1 + nx, y1 + ny)
    put(1, x1 - nx, y1 - ny)
    put(2, x2 + nx, y2 + ny)
    put(3, x2 - nx, y2 - ny)
    put(4, x2 + nx, y2 + ny)
    put(5, x1 - nx, y1 - ny)
    // 三角形 (a,b,c) + (c,b,d)
    this.emitSolid(out, color, alpha)
  }

  /** 纹理 quad:单位 quad 铺 uv(v=0 在顶边,与未翻转上传的图像顶行对应)。 */
  texturedQuad(texture: WebGLTexture, x: number, y: number, w: number, h: number, alpha = 1): void {
    this.emitTextured(quadVerts(x, y, w, h, true), texture, alpha)
  }

  /** 子矩形 uv 的纹理 quad(#197 字形图集):uv 区间 [u0,u1]×[v0,v1],v=0 在图集顶行。 */
  texturedQuadUV(
    texture: WebGLTexture,
    x: number,
    y: number,
    w: number,
    h: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    alpha = 1,
  ): void {
    this.emitTextured(quadVertsUV(x, y, w, h, u0, v0, u1, v1), texture, alpha)
  }

  /**
   * 批量纹理 quad:verts 为交错 x,y,u,v(每 quad 6 顶点,与 quadVerts 同布局),
   * 一次 bufferData+drawArrays(#197 文字批量绘制;同一图集纹理一帧一批)。
   */
  texturedBatch(texture: WebGLTexture, verts: Float32Array, alpha = 1): void {
    this.emitTextured(verts, texture, alpha)
  }

  /** 裁剪栈:推入逻辑坐标矩形;绘制时取栈内交集为 scissor。 */
  pushClip(x: number, y: number, w: number, h: number): void {
    this.clipStack.push({ x, y, w, h })
  }

  popClip(): void {
    this.clipStack.pop()
  }

  /** 变换栈:推入 mat3(逻辑坐标);绘制时 model = 自底向顶的积。 */
  pushTransform(m: Mat3): void {
    this.modelStack.push(m)
  }

  popTransform(): void {
    this.modelStack.pop()
  }

  /** 当前变换栈积(空栈 = 单位阵)。 */
  currentModel(): Mat3 {
    let model = mat3Identity()
    for (const m of this.modelStack) model = mat3Multiply(m, model)
    return model
  }

  private activeClip(): ClipRect | null {
    if (this.clipStack.length === 0) return null
    let x0 = -Infinity
    let y0 = -Infinity
    let x1 = Infinity
    let y1 = Infinity
    for (const c of this.clipStack) {
      x0 = Math.max(x0, c.x)
      y0 = Math.max(y0, c.y)
      x1 = Math.min(x1, c.x + c.w)
      y1 = Math.min(y1, c.y + c.h)
    }
    if (x1 <= x0 || y1 <= y0) return null
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }

  private applyScissor(): void {
    const gl = this.gl
    const clip = this.activeClip()
    if (!clip) {
      gl.disable(gl.SCISSOR_TEST)
      return
    }
    // 裁剪矩形是逻辑坐标,和顶点一样要过当前变换栈(壳层整体放大时等比例放大裁剪区);
    // 变换为轴对齐仿射(scale/translate),取四角包围盒即可。
    const m = this.currentModel()
    const tx0 = m[0] * clip.x + m[2] * clip.y + m[4]
    const ty0 = m[1] * clip.x + m[3] * clip.y + m[5]
    const tx1 = m[0] * (clip.x + clip.w) + m[2] * clip.y + m[4]
    const ty1 = m[1] * (clip.x + clip.w) + m[3] * clip.y + m[5]
    const tx2 = m[0] * clip.x + m[2] * (clip.y + clip.h) + m[4]
    const ty2 = m[1] * clip.x + m[3] * (clip.y + clip.h) + m[5]
    const tx3 = m[0] * (clip.x + clip.w) + m[2] * (clip.y + clip.h) + m[4]
    const ty3 = m[1] * (clip.x + clip.w) + m[3] * (clip.y + clip.h) + m[5]
    const minX = Math.min(tx0, tx1, tx2, tx3)
    const maxX = Math.max(tx0, tx1, tx2, tx3)
    const minY = Math.min(ty0, ty1, ty2, ty3)
    const maxY = Math.max(ty0, ty1, ty2, ty3)
    const dpr = this.dpr
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(
      Math.round(minX * dpr),
      Math.round((this.logicalHeight - maxY) * dpr),
      Math.max(1, Math.round((maxX - minX) * dpr)),
      Math.max(1, Math.round((maxY - minY) * dpr)),
    )
  }

  private uploadAndDraw(vao: WebGLVertexArrayObject, verts: Float32Array): void {
    const gl = this.gl
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW)
    gl.drawArrays(gl.TRIANGLES, 0, verts.length / 4)
  }

  private emitSolid(verts: Float32Array, color: RGBA, alpha: number): void {
    const gl = this.gl
    // 不透明实心填充(如阅读页整屏纸面)不需要混合:整屏混合在软件/移动 GPU 上
    // 会多一次读回与混色(BUG #217:无头 60Hz 判据下整屏纸面把帧间隔从 16.7 拖到 ~21ms)。
    // 透明填充与纹理字形仍开启混合;每次绘制按需切换,不依赖上一笔的状态。
    if (alpha >= 1 && color[3] >= 255) gl.disable(gl.BLEND)
    else gl.enable(gl.BLEND)
    gl.useProgram(this.solidProgram)
    this.applyScissor()
    if (this.solidUMvp) {
      gl.uniformMatrix3fv(this.solidUMvp, false, mat3ToGLArray(mat3Multiply(this.projection, this.currentModel())))
    }
    if (this.solidUColor) {
      gl.uniform4f(this.solidUColor, color[0] / 255, color[1] / 255, color[2] / 255, (color[3] / 255) * alpha)
    }
    if (this.solidUDim) gl.uniform1f(this.solidUDim, this.dim)
    this.uploadAndDraw(this.vaoSolid, verts)
  }

  private emitTextured(verts: Float32Array, texture: WebGLTexture | null, alpha: number): void {
    if (!texture) return
    const gl = this.gl
    gl.enable(gl.BLEND)
    gl.useProgram(this.texturedProgram)
    this.applyScissor()
    if (this.texturedUMvp) {
      gl.uniformMatrix3fv(this.texturedUMvp, false, mat3ToGLArray(mat3Multiply(this.projection, this.currentModel())))
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    if (this.texturedUTex) gl.uniform1i(this.texturedUTex, 0)
    if (this.texturedUAlpha) gl.uniform1f(this.texturedUAlpha, alpha)
    if (this.texturedUDim) gl.uniform1f(this.texturedUDim, this.dim)
    this.uploadAndDraw(this.vaoTextured, verts)
  }
}
