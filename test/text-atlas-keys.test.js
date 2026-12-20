// #194 t201b4 复现(红测试):GlyphAtlas 多实例共享 TextureCache 键碰撞串字。
// 根因:每个 GlyphAtlas 实例独立 generation=0 起计数(src/web/render/text-atlas.ts:215),
// build key = `text-atlas-${this.generation}`(:403)。多个渲染者各自 new GlyphAtlas()
// (reader-scene.ts:387、text-scene.ts:55、ui-text.ts:26)却共享同一 env.cache
// (Renderer 的 TextureCache):两实例首次 build 都产 text-atlas-1,后者 putCanvas
// 覆盖/取走前者同名纹理,随后 cache.remove(oldKey) 还会 deleteTexture 另一实例
// 在用纹理 → 串字。
// 本卡是复现卡:只断言 build key 的唯一性关系(当前实现必失败),不改 src、不修 bug。
// 纯 Node:fake document/canvas 2D ctx + fake FontManager 驱动真实 GlyphAtlas.build
// (导入编译产物 ../dist/test/text-atlas.js,与 text-render.test.js 同口径)。
// 确定性:度量是文本/字号的纯函数,无时序/随机/外部字体;测试结束恢复 globalThis.document。
import test from 'node:test'
import assert from 'node:assert/strict'
import { GlyphAtlas } from '../dist/test/text-atlas.js'

// ---------- fake DOM ----------
// 2D ctx:measureText 返回固定线性度量(宽 = 字符数 × 字号 × 0.5,墨迹盒固定比例),
// fillText/clearRect no-op,getImageData 全零像素,font/textBaseline/fillStyle 可写。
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

// 装入 fake document 执行 fn,结束后恢复原值(原本不存在则删除),不污染其他测试。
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

// ---------- fake FontManager ----------
// GlyphAtlas.build 只调 stackSpec / attributionOf(见 text-atlas.ts:252/304/342/376),
// 其余 FontManager 能力(度量/切分/document.fonts)不在本测试路径上。
function makeFakeFonts() {
  return {
    stackSpec: (sizePx, weight = 400) => `${weight} ${sizePx}px fake-serif`,
    attributionOf: () => 'stack',
  }
}

const REQUESTS = [
  { cluster: 'A', fontSize: 16 },
  { cluster: '永', fontSize: 16 },
]

// ---------- 红断言 ----------
test('GlyphAtlas: 两独立实例各 build 一次,与第三次同实例 build 的 key 必须两两不同', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const a = new GlyphAtlas()
    const b = new GlyphAtlas()
    const a1 = a.build(REQUESTS, fonts, '#1a1a1a')
    const b1 = b.build(REQUESTS, fonts, '#1a1a1a')
    const a2 = a.build(REQUESTS, fonts, '#1a1a1a') // 第三次:同实例第二次 build
    // 健全性:三次 build 都正常产出 key(排除导入/构建错伪装成断言失败)
    for (const r of [a1, b1, a2]) assert.match(r.key, /^text-atlas-/)
    // 核心红断言:共享 env.cache 时同名 key 会互相覆盖/删除纹理 → 串字。
    // 当前实现两实例首次 build 都返回 text-atlas-1,此处必失败。
    assert.notEqual(
      a1.key,
      b1.key,
      `两独立实例首次 build 键碰撞(${a1.key} === ${b1.key}):共享 TextureCache 将覆盖/删除对方在用纹理 → 串字`,
    )
    assert.notEqual(a1.key, a2.key, `同实例前后两次 build 键相同(${a1.key}),generation 未递增`)
    assert.notEqual(b1.key, a2.key, `实例 b 首次键与实例 a 第二次键相同(${b1.key})`)
  })
})

test('GlyphAtlas: 同实例连续 build,key 逐次递增互不相同', () => {
  withFakeDocument(() => {
    const fonts = makeFakeFonts()
    const atlas = new GlyphAtlas()
    const r1 = atlas.build(REQUESTS, fonts, '#1a1a1a')
    const r2 = atlas.build(REQUESTS, fonts, '#1a1a1a')
    const r3 = atlas.build(REQUESTS, fonts, '#1a1a1a')
    for (const r of [r1, r2, r3]) assert.match(r.key, /^text-atlas-/)
    assert.notEqual(r1.key, r2.key, `同实例第 1/2 次 build 键相同(${r1.key})`)
    assert.notEqual(r2.key, r3.key, `同实例第 2/3 次 build 键相同(${r2.key})`)
    assert.notEqual(r1.key, r3.key, `同实例第 1/3 次 build 键相同(${r1.key})`)
  })
})
