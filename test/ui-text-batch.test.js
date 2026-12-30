// #201b4 / t201b4-glyph-repro 红测试:同帧跨图集批次混用(串字)。复现卡,只断言缺陷、不修复。
//
// 缺陷(src/web/render/ui-text.ts,基线 c2e6532):
//   drawText 按 groupKey(fontSize|color) 把顶点累积进 this.batch(L115-121);
//   同帧出现新字形时 collect() 重建图集并整体替换 g.entry/g.glyphs(L173-189),
//   但已在 this.batch 里的旧字符串顶点仍持旧代图集 UV;
//   flushQuads(L127-137) 只按 groups.get(k).entry 取最新纹理整批提交
//   → 旧代顶点用新代纹理采样旧 UV → 串字。
//
// 不变量(本卡断言):旧字符串顶点必须仍以第1代纹理提交
// (等价口径:两代字符串分属不同纹理批次,各用自己的纹理)。
// 当前实现把两代顶点混进同一批次、全部绑定第2代纹理 → 断言必须失败。
//
// 运行:node --test test/ui-text-batch.test.js
// 无浏览器依赖:esbuild(devDependency)把 src/web/render/ui-text.ts 与 text-atlas.ts
// 即时打包为 CJS 到临时目录后 require;伪图集/伪字体/伪缓存/伪 env 全部确定性。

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

const FONT_SIZE = 20
const COLOR = '#333333'
const GEN1_KEY = 'atlas-gen-1' // 第1代图集纹理 key(只含 A)
const GEN2_KEY = 'atlas-gen-2' // 第2代图集纹理 key(含 A+B,且 A 的 UV 已变)

// 伪图集 UV 表:(u0,v0) → 图集代。只有带该 UV 的顶点才能在对应代纹理上被正确采样。
// A:第1代 (0,0);第2代重建后 A 移到 (0.25,0.25)(模拟 shelf 重排);B 只在第2代存在。
// 取值均为二进制精确小数,Float32Array 往返不漂移,签名匹配确定性。
const UV_TO_GEN = new Map([
  ['0,0', 1],
  ['0.25,0.25', 2],
  ['0.5,0.5', 2],
])

function makeGlyph(cluster, fontSize, gen) {
  let u0, v0, u1, v1
  if (cluster === 'A') {
    // A 的 UV 随代际变化——旧顶点串进新纹理采样的根源。
    if (gen === 1) {
      u0 = 0; v0 = 0; u1 = 0.0625; v1 = 0.0625
    } else {
      u0 = 0.25; v0 = 0.25; u1 = 0.3125; v1 = 0.3125
    }
  } else {
    u0 = 0.5; v0 = 0.5; u1 = 0.5625; v1 = 0.5625
  }
  return {
    cluster, fontSize, family: 'fake',
    dx: 0, dy: 0, width: fontSize, height: fontSize, advance: fontSize,
    missing: false, u0, v0, u1, v1,
  }
}

test('ui-text 同帧跨图集批次:旧字符串顶点必须仍以第1代纹理提交(红测试)', () => {
  // ---- 打包 ui-text.ts(+text-atlas.ts)为 CJS 到临时目录 ----
  const outDir = mkdtempSync(join(tmpdir(), 'ui-text-batch-'))
  try {
    for (const name of ['ui-text', 'text-atlas']) {
      buildSync({
        entryPoints: [join(REPO_ROOT, 'src', 'web', 'render', `${name}.ts`)],
        bundle: true,
        format: 'cjs',
        platform: 'node',
        target: 'node22',
        outfile: join(outDir, `${name}.cjs`),
        logLevel: 'silent',
      })
    }
    const { UiTextRenderer } = nodeRequire(join(outDir, 'ui-text.cjs'))
    const { glyphKey } = nodeRequire(join(outDir, 'text-atlas.cjs'))

    // ---- 伪 fonts / cache / env.draw ----
    const fakeFonts = {
      shape: (text) => [...text],
      widthOf: (cluster, fontSize) => fontSize,
      metrics: (fontSize) => ({ ascent: fontSize * 0.8, descent: fontSize * 0.2 }),
      stackSpec: () => 'fake',
    }
    const removedKeys = []
    const fakeCache = {
      putCanvas: (key) => ({ key }),
      ensureTexture: (entry) => ({ key: entry.key }),
      remove: (key) => { removedKeys.push(key) },
    }
    const batchCalls = [] // { textureKey, verts: number[] } —— flushQuads 的实际提交记录
    const fakeEnv = {
      draw: {
        texturedBatch(tex, verts) {
          batchCalls.push({ textureKey: tex.key, verts: Array.from(verts) })
        },
      },
    }

    // ---- 伪图集:每次 build 代号递增,返回固定字形表(第1代含 A;第2代含 A+B 且 A 的 UV 改变) ----
    const builds = []
    let buildSeq = 0
    const fakeAtlas = {
      build(requests) {
        buildSeq += 1
        const gen = buildSeq
        const glyphs = new Map()
        for (const r of requests) {
          const k = glyphKey(r.cluster, r.fontSize)
          if (!glyphs.has(k)) glyphs.set(k, makeGlyph(r.cluster, r.fontSize, gen))
        }
        const key = `atlas-gen-${gen}`
        builds.push({ gen, key, clusters: [...glyphs.keys()] })
        return {
          key,
          canvas: { __fakeCanvasGen: gen },
          width: 64,
          height: 64,
          glyphs,
          glyphCount: glyphs.size,
          missingGlyphs: 0,
          missingClusters: [],
          attribution: new Map(),
        }
      },
    }

    const renderer = new UiTextRenderer(fakeFonts, fakeCache)
    renderer.atlas = fakeAtlas // TS private 仅编译期;JS 可改写实例属性

    // ---- 同帧场景:同一字号/颜色,先画旧串,再画引入新字形的串触发同帧重建 ----
    // y=0 行画旧串 'A'(顶点按第1代 UV 累积);y=200 行 'AB' 引入 B → collect 重建第2代图集(A 的 UV 变化)。
    renderer.drawText(fakeEnv, 'A', 0, 0, FONT_SIZE, COLOR)
    renderer.drawText(fakeEnv, 'AB', 0, 200, FONT_SIZE, COLOR)
    renderer.flushQuads(fakeEnv)

    // ---- 场景前提:同帧确实重建了一次图集(否则本测试不构成复现) ----
    assert.equal(renderer.builds, 2, `前提:同帧应构建图集两次(第1代→第2代),实际 ${renderer.builds}`)
    assert.deepEqual(builds.map((b) => b.key), [GEN1_KEY, GEN2_KEY], '前提:两代图集 key 顺序')
    assert.deepEqual(removedKeys, [GEN1_KEY], '前提:第1代图集条目应被逐出')

    // ---- 诊断输出:批次数量 / 绑定纹理代号 / 各批次顶点代际构成 ----
    const quadGen = (verts, quadIndex) => {
      const base = quadIndex * 24 // pushGlyphQuad:6 顶点 × (x,y,u,v)
      const sig = `${verts[base + 2]},${verts[base + 3]}`
      const gen = UV_TO_GEN.get(sig)
      assert.ok(gen, `未知顶点 UV 签名 ${sig}(测试伪图集表被破坏)`)
      return gen
    }
    const diag = []
    diag.push(`atlas builds=${builds.length}: ` + builds.map((b) => `${b.key}[${b.clusters.join(',')}]`).join(' -> '))
    diag.push(`flushQuads -> texturedBatch calls: ${batchCalls.length}`)
    batchCalls.forEach((c, i) => {
      const n = c.verts.length / 24
      const gens = []
      for (let q = 0; q < n; q++) gens.push(quadGen(c.verts, q))
      diag.push(`  call${i}: texture=${c.textureKey} quads=${n} vertexGenerations=[${gens.join(',')}]`)
    })
    console.log(`[ui-text-batch]\n${diag.join('\n')}`)

    // ---- 红断言 1(当前实现必须在此失败):每个批次绑定的纹理必须与其顶点的图集代一致。
    // 正确行为:旧串(第1代 UV)顶点以 atlas-gen-1 提交(或两代分属不同批次各用各的纹理);
    // 当前实现:两代顶点混进同一批次、全部绑定 atlas-gen-2 → 此处失败。
    for (let i = 0; i < batchCalls.length; i++) {
      const c = batchCalls[i]
      const n = c.verts.length / 24
      const gens = new Set()
      for (let q = 0; q < n; q++) gens.add(quadGen(c.verts, q))
      if (gens.has(1)) {
        assert.equal(
          c.textureKey,
          GEN1_KEY,
          `跨图集批次混用(串字):call${i} 含第1代图集 UV 顶点,却绑定纹理 ${c.textureKey}(期望 ${GEN1_KEY}）。` +
            `批次数量=${batchCalls.length}。${diag.join('; ')}`,
        )
      }
      if (gens.has(2)) {
        assert.equal(
          c.textureKey,
          GEN2_KEY,
          `跨图集批次混用(串字):call${i} 含第2代图集 UV 顶点,却绑定纹理 ${c.textureKey}(期望 ${GEN2_KEY}）。` +
            `批次数量=${batchCalls.length}。${diag.join('; ')}`,
        )
      }
    }

    // ---- 红断言 2(防「丢顶点」式假修复):3 个 quad(旧A + 新A + 新B)必须全部提交。 ----
    let totalQuads = 0
    let gen1Quads = 0
    for (const c of batchCalls) {
      const n = c.verts.length / 24
      for (let q = 0; q < n; q++) {
        totalQuads += 1
        if (quadGen(c.verts, q) === 1) gen1Quads += 1
      }
    }
    assert.equal(totalQuads, 3, `应提交 3 个 quad(旧A+新A+新B),实际 ${totalQuads}。${diag.join('; ')}`)
    assert.equal(gen1Quads, 1, `旧串的第1代 A quad 应出现在提交里(不得丢弃),实际 ${gen1Quads}`)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
})
test('ui-text 超长文本:顶点追加不因展开传参爆栈', () => {
  // 发现页曾把脚本残片当分类名(数千字),drawText 用 acc.push(...verts) 展开传参爆栈。
  const outDir = mkdtempSync(join(tmpdir(), 'ui-text-long-'))
  try {
    for (const name of ['ui-text', 'text-atlas']) {
      buildSync({
        entryPoints: [join(REPO_ROOT, 'src', 'web', 'render', `${name}.ts`)],
        bundle: true,
        format: 'cjs',
        platform: 'node',
        target: 'node22',
        outfile: join(outDir, `${name}.cjs`),
        logLevel: 'silent',
      })
    }
    const { UiTextRenderer } = nodeRequire(join(outDir, 'ui-text.cjs'))
    const { glyphKey } = nodeRequire(join(outDir, 'text-atlas.cjs'))
    const fakeFonts = {
      shape: (text) => [...text],
      widthOf: (cluster, fontSize) => fontSize,
      metrics: (fontSize) => ({ ascent: fontSize * 0.8, descent: fontSize * 0.2 }),
      stackSpec: () => 'fake',
    }
    const fakeCache = {
      putCanvas: (key) => ({ key }),
      ensureTexture: (entry) => ({ key: entry.key }),
      remove: () => {},
    }
    let submitted = 0
    const fakeEnv = {
      draw: {
        texturedBatch: (_tex, verts) => { submitted += verts.length },
        texturedQuadUV: () => {},
      },
    }
    let buildSeq = 0
    const fakeAtlas = {
      build(requests) {
        buildSeq += 1
        const glyphs = new Map()
        for (const r of requests) {
          const k = glyphKey(r.cluster, r.fontSize)
          if (!glyphs.has(k)) glyphs.set(k, makeGlyph(r.cluster, r.fontSize, buildSeq))
        }
        return {
          key: `atlas-long-${buildSeq}`,
          canvas: { __fakeCanvasGen: buildSeq },
          width: 64,
          height: 64,
          glyphs,
          glyphCount: glyphs.size,
          missingGlyphs: 0,
          missingClusters: [],
          attribution: new Map(),
        }
      },
    }
    const renderer = new UiTextRenderer(fakeFonts, fakeCache)
    renderer.atlas = fakeAtlas
    const LONG = 20000
    renderer.drawText(fakeEnv, 'A'.repeat(LONG), 0, 0, FONT_SIZE, COLOR)
    renderer.flushQuads(fakeEnv)
    assert.equal(submitted, LONG * 24, `应提交 ${LONG} 个 quad,实际顶点数 ${submitted}`)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
})
