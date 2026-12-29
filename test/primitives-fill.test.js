// BUG #217 回归:整屏背景应从清屏进入而不是把纸面画成全屏 quad;
// 不透明实心填充不需要 GL 混合(混合状态按绘制按需切换)。
// 无浏览器依赖:esbuild 把 primitives.ts 即时打包为 CJS,用记录调用的伪 GL 驱动。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..')
const nodeRequire = createRequire(import.meta.url)

const GL = {
  BLEND: 0x0be2,
  SCISSOR_TEST: 0x0c11,
  DEPTH_TEST: 0x0b71,
  CULL_FACE: 0x0b44,
  COLOR_BUFFER_BIT: 0x4000,
  FLOAT: 0x1406,
  ARRAY_BUFFER: 0x8892,
  TRIANGLES: 0x0004,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
}

function makeFakeGl() {
  const calls = []
  const gl = {
    ...GL,
    calls,
    createBuffer: () => ({}),
    createVertexArray: () => ({}),
    bindVertexArray: (v) => calls.push(['bindVertexArray', v]),
    bindBuffer: (t, b) => calls.push(['bindBuffer', t, b]),
    enableVertexAttribArray: (i) => calls.push(['enableVertexAttribArray', i]),
    vertexAttribPointer: (...a) => calls.push(['vertexAttribPointer', ...a]),
    useProgram: (p) => calls.push(['useProgram', p]),
    uniformMatrix3fv: (loc, t, v) => calls.push(['uniformMatrix3fv', loc, t, v]),
    uniform4f: (loc, ...v) => calls.push(['uniform4f', loc, ...v]),
    uniform1i: (loc, v) => calls.push(['uniform1i', loc, v]),
    uniform1f: (loc, v) => calls.push(['uniform1f', loc, v]),
    activeTexture: (t) => calls.push(['activeTexture', t]),
    bindTexture: (t, tex) => calls.push(['bindTexture', t, tex]),
    bufferData: (t, v, u) => calls.push(['bufferData', t, v, u]),
    drawArrays: (mode, first, count) => calls.push(['drawArrays', mode, first, count]),
    enable: (cap) => calls.push(['enable', cap]),
    disable: (cap) => calls.push(['disable', cap]),
    blendFunc: (a, b) => calls.push(['blendFunc', a, b]),
    clearColor: (...v) => calls.push(['clearColor', ...v]),
    clear: (mask) => calls.push(['clear', mask]),
    scissor: (...v) => calls.push(['scissor', ...v]),
    viewport: (...v) => calls.push(['viewport', ...v]),
  }
  return gl
}

function makePrimitives() {
  const dir = mkdtempSync(join(tmpdir(), 'mo-prim-217-'))
  const outfile = join(dir, 'primitives.cjs')
  buildSync({
    entryPoints: [resolve(REPO_ROOT, 'src/web/render/primitives.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
  })
  const mod = nodeRequire(outfile)
  const gl = makeFakeGl()
  const layer = {
    gl,
    solid: { program: { id: 'solid' }, uniforms: { u_mvp: { id: 's_mvp' }, u_color: { id: 's_color' }, u_dim: { id: 's_dim' } } },
    textured: {
      program: { id: 'textured' },
      uniforms: { u_mvp: { id: 't_mvp' }, u_tex: { id: 't_tex' }, u_alpha: { id: 't_alpha' }, u_dim: { id: 't_dim' } },
    },
  }
  const prim = new mod.Primitives(layer)
  return { prim, gl, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('BUG #217: 整屏背景走 clear(设纸色并清屏),不产生全屏 quad', () => {
  const { prim, gl, cleanup } = makePrimitives()
  try {
    prim.beginFrame(1280, 800, 1)
    prim.pushClip(10, 10, 100, 100)
    gl.calls.length = 0
    prim.clear([251, 245, 233, 255], 1)
    assert.ok(gl.calls.some((c) => c[0] === 'disable' && c[1] === GL.SCISSOR_TEST), 'clear 应关闭裁剪')
    const cc = gl.calls.find((c) => c[0] === 'clearColor')
    assert.ok(cc, 'clear 应设置清屏颜色')
    assert.ok(Math.abs(cc[1] - 251 / 255) < 1e-6 && Math.abs(cc[2] - 245 / 255) < 1e-6)
    assert.ok(gl.calls.some((c) => c[0] === 'clear' && c[1] === GL.COLOR_BUFFER_BIT), '应调用 gl.clear')
    assert.ok(!gl.calls.some((c) => c[0] === 'drawArrays'), '清屏不得退化成绘制 quad')
  } finally {
    cleanup()
  }
})

test('BUG #217: 不透明实心填充关闭混合,透明填充与纹理绘制重新开启混合', () => {
  const { prim, gl, cleanup } = makePrimitives()
  try {
    prim.beginFrame(1280, 800, 1)
    gl.calls.length = 0
    prim.rect(0, 0, 1280, 800, [251, 245, 233, 255], 1)
    const opaqueDisable = gl.calls.findIndex((c) => c[0] === 'disable' && c[1] === GL.BLEND)
    assert.ok(opaqueDisable >= 0, '不透明纸面应关闭 BLEND')
    gl.calls.length = 0
    prim.rect(0, 0, 10, 10, [0, 0, 0, 255], 0.5)
    assert.ok(gl.calls.some((c) => c[0] === 'enable' && c[1] === GL.BLEND), '半透明填充应开启 BLEND')
    gl.calls.length = 0
    prim.texturedQuad({ id: 'tex' }, 0, 0, 10, 10, 1)
    assert.ok(gl.calls.some((c) => c[0] === 'enable' && c[1] === GL.BLEND), '纹理字形应开启 BLEND')
  } finally {
    cleanup()
  }
})

test('BUG #217: 亮度用 u_dim 着色器乘法，不在每帧叠全屏遮罩', () => {
  const { prim, gl, cleanup } = makePrimitives()
  try {
    prim.beginFrame(1280, 800, 1)
    gl.calls.length = 0
    prim.setDim(0.8)
    prim.rect(0, 0, 10, 10, [255, 255, 255, 255], 1)
    assert.ok(gl.calls.some((c) => c[0] === 'uniform1f' && c[1].id === 's_dim' && Math.abs(c[2] - 0.8) < 1e-6), '实心绘制应带 u_dim=0.8')
    gl.calls.length = 0
    prim.texturedQuad({ id: 'tex' }, 0, 0, 10, 10, 1)
    assert.ok(gl.calls.some((c) => c[0] === 'uniform1f' && c[1].id === 't_dim' && Math.abs(c[2] - 0.8) < 1e-6), '纹理绘制应带 u_dim=0.8')
    gl.calls.length = 0
    prim.beginFrame(1280, 800, 1)
    prim.rect(0, 0, 10, 10, [255, 255, 255, 255], 1)
    assert.ok(gl.calls.some((c) => c[0] === 'uniform1f' && c[1].id === 's_dim' && c[2] === 1), '新一帧应从 u_dim=1 开始')
  } finally {
    cleanup()
  }
})
