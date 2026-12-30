// 手机发虚修复:字形图集按设备 DPR 光栅化。
// DPR 3 设备的 canvas backing 是 CSS×3,但旧实现按 CSS px 光栅字形,NEAREST 放大 3× → 发虚。
// 本测试用 fake canvas 驱动真实 GlyphAtlas.build:逻辑几何仍按 CSS px(排版不变),
// 物理光栅盒按 fontSize×scale,装不下时倍率 3→2→1 降级。
import test from 'node:test'
import assert from 'node:assert/strict'
import { GlyphAtlas, glyphScaleForDpr } from '../dist/test/text-atlas.js'

function makeFakeCtx() {
  return {
    font: '16px fake-serif',
    textBaseline: 'alphabetic',
    fillStyle: '#000000',
    measureText(text) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font)
      const size = m ? Number(m[1]) : 16
      const n = Array.from(text).length
      const width = n * size * 0.5
      return {
        width,
        actualBoundingBoxLeft: 1,
        actualBoundingBoxRight: Math.max(0, width - 1),
        actualBoundingBoxAscent: size * 0.5,
        actualBoundingBoxDescent: size * 0.25,
      }
    },
    fillText() {},
    clearRect() {},
    getImageData(_x, _y, w, h) {
      const width = Math.max(0, Math.floor(w))
      const height = Math.max(0, Math.floor(h))
      return { width, height, data: new Uint8ClampedArray(width * height * 4) }
    },
  }
}

function makeFakeCanvas() {
  const canvas = { width: 0, height: 0 }
  let ctx = null
  canvas.getContext = (type) => {
    if (type !== '2d') return null
    if (!ctx) ctx = makeFakeCtx()
    return ctx
  }
  return canvas
}

function withFakeDocument(fn) {
  const had = 'document' in globalThis
  const prev = globalThis.document
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') {
        throw new Error(`fake document: 本测试只预期 createElement('canvas'),收到 ${tag}`)
      }
      return makeFakeCanvas()
    },
  }
  try {
    return fn()
  } finally {
    if (had) globalThis.document = prev
    else delete globalThis.document
  }
}

function makeFakeFonts() {
  return {
    stackSpec: (sizePx, weight = 400) => `${weight} ${sizePx}px fake-serif`,
    attributionOf: () => 'stack',
  }
}

test('glyphScaleForDpr: 规范到 [1,3],非有限值按 1', () => {
  assert.equal(glyphScaleForDpr(0.5), 1)
  assert.equal(glyphScaleForDpr(1), 1)
  assert.equal(glyphScaleForDpr(2), 2)
  assert.equal(glyphScaleForDpr(2.625), 2.63)
  assert.equal(glyphScaleForDpr(3), 3)
  assert.equal(glyphScaleForDpr(3.5), 3.5)
  assert.equal(glyphScaleForDpr(4), 4)
  assert.equal(glyphScaleForDpr(5), 5)
  assert.equal(glyphScaleForDpr(8), 8)
  assert.equal(glyphScaleForDpr(9), 8)
  assert.equal(glyphScaleForDpr(Number.NaN), 1)
  assert.equal(glyphScaleForDpr(Number.POSITIVE_INFINITY), 1)
})

test('GlyphAtlas: scale 3 按物理像素光栅,逻辑几何除以倍率', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    const r = atlas.build([{ cluster: '永', fontSize: 16 }], fonts, '#1a1a1a', 3)
    assert.equal(r.scale, 3)
    const g = r.glyphs.get('16|永')
    assert.ok(g, '字形应在结果里')
    // 物理 ink: fontSize*scale=48 → 宽 24、高 ceil(24+12)=36;逻辑几何应除以 3。
    assert.equal(g.width, 8)
    assert.equal(g.height, 12)
    assert.ok(Math.abs(g.dx - -1 / 3) < 1e-9, `dx 应 = -aL/scale,实际 ${g.dx}`)
    assert.ok(Math.abs(g.dy - -8) < 1e-9, `dy 应 = -aA/scale,实际 ${g.dy}`)
    // 图集 UV 是物理尺寸:u 跨度 = 物理 inkW / atlasW。
    assert.ok(Math.abs(g.u1 - g.u0 - 24 / r.width) < 1e-9, 'u 跨度应是物理 inkW/atlasW')
    assert.ok(Math.abs(g.v1 - g.v0 - 36 / r.height) < 1e-9, 'v 跨度应是物理 inkH/atlasHeight')
  })
})

test('GlyphAtlas: 默认 scale=1 时几何保持原值', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    const r = atlas.build([{ cluster: '永', fontSize: 16 }], fonts, '#1a1a1a')
    assert.equal(r.scale, 1)
    const g = r.glyphs.get('16|永')
    assert.equal(g.width, 8)
    assert.equal(g.height, 12)
  })
})

test('GlyphAtlas: 设备纹理上限 2048 时 4000 字形仍按 3→2 降级,逻辑几何跟随实际倍率', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    // 4000 个单字符簇,设备 MAX_TEXTURE_SIZE=2048:scale3 单元 28×40,2048² 放不下
    // → 降级;scale2 单元 20×28,2048² 能装下。
    const requests = []
    for (let i = 0; i < 4000; i++) requests.push({ cluster: String.fromCodePoint(0xe000 + i), fontSize: 16 })
    const r = atlas.build(requests, fonts, '#1a1a1a', 3, 2048)
    assert.equal(r.scale, 2, `应降级到 2,实际 ${r.scale}`)
    const g = r.glyphs.get(`16|${requests[0].cluster}`)
    assert.ok(g, '降级后字形仍应在结果里')
    // scale2 物理 ink: 宽16、高24 → 逻辑宽8、高12;dy=-aA/2=-16/2=-8。
    assert.equal(g.width, 8)
    assert.equal(g.height, 12)
    assert.ok(Math.abs(g.dy - -8) < 1e-9, `dy 应 = -aA/scale,实际 ${g.dy}`)
    assert.ok(Math.abs(g.u1 - g.u0 - 16 / r.width) < 1e-9, 'u 跨度应是物理 inkW/atlasW')
  })
})

test('GlyphAtlas: 默认 8192 上限下 4000 字形保持 3 倍(高 DPR 多章不再静默降级发虚)', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    // 手机 DPR3 正文窗口(约 7 章,~1500 唯一字)或 UI 累计字形会超过旧 2048² 容量;
    // 新策略按设备上限放宽(默认 8192),3 倍光栅应能装下而不退回 2 倍。
    const requests = []
    for (let i = 0; i < 4000; i++) requests.push({ cluster: String.fromCodePoint(0xe000 + i), fontSize: 16 })
    const r = atlas.build(requests, fonts, '#1a1a1a', 3)
    assert.equal(r.scale, 3, `应保持 3 倍,实际 ${r.scale}`)
    assert.ok(r.width <= 8192 && r.height <= 8192, `图集尺寸应在 8192 内,实际 ${r.width}x${r.height}`)
    const g = r.glyphs.get(`16|${requests[0].cluster}`)
    assert.ok(g, '字形应在结果里')
    assert.equal(g.width, 8)
    assert.equal(g.height, 12)
  })
})

test('GlyphAtlas: 更高 DPR(4x/5x)大窗口保持目标倍率', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    // 1600 个字形 + 4096/8192 设备上限:DPR4/5 也应装下(旧 4 倍封顶/2048 上限会降级)。
    const requests = []
    for (let i = 0; i < 1600; i++) requests.push({ cluster: String.fromCodePoint(0xe000 + i), fontSize: 16 })
    const r4 = atlas.build(requests, fonts, '#1a1a1a', 4, 8192)
    assert.equal(r4.scale, 4, `DPR4 应保持 4 倍,实际 ${r4.scale}`)
    const r5 = atlas.build(requests, fonts, '#1a1a1a', 5, 8192)
    assert.equal(r5.scale, 5, `DPR5 应保持 5 倍,实际 ${r5.scale}`)
  })
})

test('GlyphAtlas: 单个字形物理尺寸超过图集上限时抛错', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    assert.throws(
      () => atlas.build([{ cluster: '永', fontSize: 4000 }], fonts, '#1a1a1a', 1, 2048),
      /字形超出图集上限/,
    )
  })
})
