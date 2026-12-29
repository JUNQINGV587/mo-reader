// WebGL2 上下文与程序层:上下文探测 + solid/textured 双程序(GLSL ES 3.00)。
// 所有 GL 对象随上下文死亡:webglcontextrestored 后由渲染器用 createGLLayer 整层重建
// (同一画布、同一上下文对象——getContext 不再调用,资源全部重建)。

export interface ProgramUniforms {
  u_mvp: WebGLUniformLocation | null
  u_color?: WebGLUniformLocation | null
  u_tex?: WebGLUniformLocation | null
  u_alpha?: WebGLUniformLocation | null
  /** 场景级亮度乘法(0..1),用于无全屏 pass 的亮度压暗。 */
  u_dim?: WebGLUniformLocation | null
}

export interface GLProgram {
  program: WebGLProgram
  uniforms: ProgramUniforms
}

/** 一层 GL 资源:上下文 + 两个程序。上下文丢失即整层作废,恢复时重建。 */
export interface GLLayer {
  gl: WebGL2RenderingContext
  solid: GLProgram
  textured: GLProgram
}

export interface ContextOptions {
  /** 测试/冒烟场景需要任意时刻 readPixels;产品默认 false。 */
  preserveDrawingBuffer?: boolean
}

const SOLID_VERT = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform mat3 u_mvp;
void main() {
  gl_Position = vec4((u_mvp * vec3(a_pos, 1.0)).xy, 0.0, 1.0);
}
`

const SOLID_FRAG = `#version 300 es
precision mediump float;
uniform vec4 u_color;
uniform float u_dim;
out vec4 outColor;
void main() {
  outColor = vec4(u_color.rgb * u_dim, u_color.a);
}
`

const TEXTURED_VERT = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
uniform mat3 u_mvp;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4((u_mvp * vec3(a_pos, 1.0)).xy, 0.0, 1.0);
}
`

const TEXTURED_FRAG = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform float u_dim;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  outColor = vec4(c.rgb * u_dim, c.a * u_alpha);
}
`

/**
 * 探测 WebGL2:拿不到上下文返回 null(严格支持面 → 渲染器出错误页)。
 * 只此一处调用 getContext('webgl2');恢复后不再调用(上下文对象延续)。
 */
export function probeWebGL2(canvas: HTMLCanvasElement, opts: ContextOptions = {}): WebGL2RenderingContext | null {
  try {
    return canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: opts.preserveDrawingBuffer === true,
      powerPreference: 'default',
      failIfMajorPerformanceCaveat: false,
    })
  } catch {
    return null
  }
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('createShader 失败')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`着色器编译失败: ${log ?? '(无日志)'}`)
  }
  return shader
}

function linkProgram(gl: WebGL2RenderingContext, vertSource: string, fragSource: string, uniformNames: string[]): GLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSource)
  const program = gl.createProgram()
  if (!program) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    throw new Error('createProgram 失败')
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program)
    gl.deleteProgram(program)
    throw new Error(`程序链接失败: ${log ?? '(无日志)'}`)
  }
  const uniforms: ProgramUniforms = { u_mvp: gl.getUniformLocation(program, 'u_mvp') }
  for (const name of uniformNames) {
    if (name === 'u_color') uniforms.u_color = gl.getUniformLocation(program, name)
    if (name === 'u_tex') uniforms.u_tex = gl.getUniformLocation(program, name)
    if (name === 'u_alpha') uniforms.u_alpha = gl.getUniformLocation(program, name)
    if (name === 'u_dim') uniforms.u_dim = gl.getUniformLocation(program, name)
  }
  return { program, uniforms }
}

/** 建一层 GL 资源(两个程序)。编译/链接失败抛错,由渲染器兜底为错误页。 */
export function createGLLayer(gl: WebGL2RenderingContext): GLLayer {
  return {
    gl,
    solid: linkProgram(gl, SOLID_VERT, SOLID_FRAG, ['u_color', 'u_dim']),
    textured: linkProgram(gl, TEXTURED_VERT, TEXTURED_FRAG, ['u_tex', 'u_alpha', 'u_dim']),
  }
}
