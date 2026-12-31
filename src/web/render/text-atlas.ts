// #197 字形图集:shelf 打包(纯函数,Node 单测可跑)+ Canvas2D 离屏光栅化 → WebGL2 纹理。
// 可见文字路径只有 WebGL2 纹理 quad(uv 采图集,经共享 TextureCache 上传);
// Canvas2D 仅离屏测量/光栅化,不进可见渲染路径、不回退、不做 DOM 排版。
// 图集源是脱离 DOM 的 canvas(非 GL 对象,跨上下文丢失存活);上下文丢失后
// TextureCache 按代懒重传(源不丢)。
// 缺字策略:按字体栈光栅化后与 U+FFFF 哨兵逐像素比对(同字号同栈,墨迹盒一致且
// 像素相同即缺字),计数经 state() 暴露;可见 quad 仍是栈回退的 notdef 盒,不静默空白。

import type { FontManager } from './text-fonts'
import type { TextLayoutResult } from '../../core/reader/text-layout'

export const ATLAS_PAD = 2
/** 初始图集宽度(窄图集先试;装不下再换更宽的候选)。 */
export const ATLAS_WIDTH = 1024
/** 旧实现的高度上限(仅保留导出兼容;现按设备纹理上限自适应,见 ATLAS_MAX_SIZE)。 */
export const ATLAS_MAX_HEIGHT = 2048
/** 图集单边上限默认值:8192(iPhone 新系统 canvas 上限 8192²;实际按设备 GL MAX_TEXTURE_SIZE
 * 与 canvas 可用上限收窄;旧设备上限 4096 / 2048 仍会自动贴合)。 */
export const ATLAS_MAX_SIZE = 8192
/** 宽度候选:从窄到宽,取第一个能装下的(窄图集内存小,宽图集能装更多字)。 */
export const ATLAS_WIDTH_CANDIDATES = [ATLAS_WIDTH, 2048, 4096, ATLAS_MAX_SIZE] as const
/** 缺字哨兵:不在任何正常字体映射里,栈回退时各引擎统一画 notdef 盒。 */
export const MISSING_SENTINEL = '\uFFFF'
/** 哨兵光栅画布(足够容纳任意字号的 notdef)。 */
const SENTINEL_CANVAS = 256

export interface AtlasPackInput {
  id: string
  width: number
  height: number
}

export interface AtlasPackCell {
  x: number
  y: number
  width: number
  height: number
}

export interface AtlasPackResult {
  cells: Map<string, AtlasPackCell | null>
  /** 已用高度(超出 ATLAS_MAX_HEIGHT 即需加宽重打)。 */
  height: number
}

/**
 * shelf 打包:按输入顺序逐行摆放,行满换行;padding 为单元四周留白。
 * 单件宽于画布 → 该件 cell=null(装不下,调用方按缺字处理)。纯函数,无 DOM。
 */
export function packShelf(
  inputs: readonly AtlasPackInput[],
  atlasWidth: number,
  padding: number,
): AtlasPackResult {
  const cells = new Map<string, AtlasPackCell | null>()
  let shelfY = 0
  let shelfRowH = 0
  let cursorX = 0
  let usedH = 0
  for (const it of inputs) {
    const w = Math.max(1, Math.ceil(it.width))
    const h = Math.max(1, Math.ceil(it.height))
    const rw = w + padding * 2
    const rh = h + padding * 2
    if (cursorX > 0 && cursorX + rw > atlasWidth) {
      shelfY += shelfRowH
      cursorX = 0
      shelfRowH = 0
    }
    if (rw > atlasWidth) {
      cells.set(it.id, null)
      continue
    }
    if (shelfRowH === 0) shelfRowH = rh
    cells.set(it.id, { x: cursorX + padding, y: shelfY + padding, width: w, height: h })
    cursorX += rw
    usedH = Math.max(usedH, shelfY + shelfRowH)
  }
  return { cells, height: usedH }
}

/** 图集单元 key:字号 + 字重 + 字素(400 保持旧 key 形态,兼容既有测试与纹理指纹)。 */
export function glyphKey(cluster: string, fontSize: number, weight: number = 400): string {
  return weight === 400 ? `${fontSize}|${cluster}` : `${fontSize}|${weight}|${cluster}`
}

/** 图集光栅化倍率上限:与设备 DPR 对齐;封顶 8 仅防异常 dpr 值把图集撑爆。 */
export const MAX_GLYPH_SCALE = 8

/** 把设备 DPR 规范成图集光栅倍率([1, MAX_GLYPH_SCALE],保留两位小数)。 */
export function glyphScaleForDpr(dpr: number): number {
  if (!Number.isFinite(dpr) || dpr <= 1) return 1
  return Math.min(MAX_GLYPH_SCALE, Math.round(dpr * 100) / 100)
}

export interface GlyphQuadMetrics {
  dx: number
  dy: number
  width: number
  height: number
  u0: number
  v0: number
  u1: number
  v1: number
}

export interface TextQuadFontMetrics {
  ascent: number
  descent: number
}

export interface TextQuadOptions {
  originX: number
  originY: number
  scrollY: number
  /** 内容坐标可见窗(含余量);窗外行跳过。 */
  viewTop: number
  viewBottom: number
  metricsOf(fontSize: number): TextQuadFontMetrics
  glyphs: ReadonlyMap<string, GlyphQuadMetrics>
  /** 可选:设备像素/逻辑像素倍率;给出时把 quad 左上角对齐到设备像素网格(避免亚像素采样发虚)。 */
  snap?: number
  /** 字重(默认 400)。 */
  weight?: number
}

/**
 * 布局结果 → 可见 quad 顶点(x,y,u,v 交错,每 quad 6 顶点,与 primitives.quadVerts 同布局)。
 * 纯函数:字形度量与字体度量注入,Node 单测可跑(无 DOM)。
 * 基线定位:行文字盒顶 textTop,基线 = textTop + (lineHeight - (ascent+descent))/2 + ascent
 * (行内垂直居中;含拼音带的行 textTop 已下移);字形 dx/dy 为墨迹盒左上相对基线原点的偏移。
 */
export class TextQuadWriter {
  /** 复用的顶点缓冲:避免每帧为可见簇分配数万个 JS 数字/数组(滚动卡顿/GC 源头,#217)。 */
  private verts = new Float32Array(4096)

  build(result: TextLayoutResult, opts: TextQuadOptions): Float32Array {
    let written = 0
    const snap = opts.snap && opts.snap > 0 ? opts.snap : 0
    const snapX = (v: number) => (snap ? Math.round(v * snap) / snap : v)
    const weight = opts.weight ?? 400
    const pushQuad = (
      x: number,
      y: number,
      w: number,
      h: number,
      u0: number,
      v0: number,
      u1: number,
      v1: number,
    ) => {
      if (written + 24 > this.verts.length) {
        const next = new Float32Array(Math.max(written + 24, this.verts.length * 2))
        next.set(this.verts.subarray(0, written))
        this.verts = next
      }
      const b = this.verts
      const x1 = x + w
      const y1 = y + h
      b[written++] = x; b[written++] = y; b[written++] = u0; b[written++] = v0
      b[written++] = x1; b[written++] = y; b[written++] = u1; b[written++] = v0
      b[written++] = x; b[written++] = y1; b[written++] = u0; b[written++] = v1
      b[written++] = x1; b[written++] = y1; b[written++] = u1; b[written++] = v1
      b[written++] = x; b[written++] = y1; b[written++] = u0; b[written++] = v1
      b[written++] = x1; b[written++] = y; b[written++] = u1; b[written++] = v0
    }
    for (const line of result.lines) {
      if (line.blank || line.clusters.length === 0) continue
      if (line.top + line.height < opts.viewTop || line.top > opts.viewBottom) continue
      const fm = opts.metricsOf(line.fontSize)
      const baselineY = line.textTop + (line.lineHeight - (fm.ascent + fm.descent)) / 2 + fm.ascent
      for (const cluster of line.clusters) {
        if (cluster.text.trim() === '') continue
        const m = opts.glyphs.get(glyphKey(cluster.text, line.fontSize, weight))
        if (m) {
          pushQuad(
            snapX(opts.originX + cluster.x + m.dx),
            snapX(opts.originY + baselineY + m.dy - opts.scrollY),
            m.width,
            m.height,
            m.u0,
            m.v0,
            m.u1,
            m.v1,
          )
        }
        const py = cluster.pinyin
        if (py) {
          const pm = opts.glyphs.get(glyphKey(py.text, py.fontSize, weight))
          if (pm) {
            const pfm = opts.metricsOf(py.fontSize)
            const pyBaseline =
              line.top + (line.pinyinBand - (pfm.ascent + pfm.descent)) / 2 + pfm.ascent
            pushQuad(
              snapX(opts.originX + py.x + pm.dx),
              snapX(opts.originY + pyBaseline + pm.dy - opts.scrollY),
              pm.width,
              pm.height,
              pm.u0,
              pm.v0,
              pm.u1,
              pm.v1,
            )
          }
        }
      }
    }
    return this.verts.subarray(0, written)
  }
}

/**
 * 布局结果 → 可见 quad 顶点(x,y,u,v 交错,每 quad 6 顶点,与 primitives.quadVerts 同布局)。
 * 纯函数:字形度量与字体度量注入,Node 单测可跑(无 DOM)。
 * 基线定位:行文字盒顶 textTop,基线 = textTop + (lineHeight - (ascent+descent))/2 + ascent
 * (行内垂直居中;含拼音带的行 textTop 已下移);字形 dx/dy 为墨迹盒左上相对基线原点的偏移。
 * 逐帧热路径请用 TextQuadWriter 复用缓冲;本函数保留给一次性/测试调用。
 */
export function buildTextQuads(result: TextLayoutResult, opts: TextQuadOptions): Float32Array {
  return new TextQuadWriter().build(result, opts)
}

export interface AtlasGlyph extends GlyphQuadMetrics {
  cluster: string
  fontSize: number
  /** 字重(400/600/700…)。 */
  weight: number
  /** 栈实测推进宽度(排版口径;图集墨迹盒可能更窄)。 */
  advance: number
  missing: boolean
  family: string
}

export interface AtlasBuildResult {
  key: string
  canvas: HTMLCanvasElement
  width: number
  height: number
  /** 实际生效的光栅倍率(≤ 请求倍率;装不下时按 3→2→1 降级)。 */
  scale: number
  glyphs: Map<string, AtlasGlyph>
  glyphCount: number
  missingGlyphs: number
  missingClusters: string[]
  /** 家族归属计数(自定义家族名 / 'stack')。 */
  attribution: Map<string, number>
}

interface SentinelRaster {
  width: number
  height: number
  aL: number
  aA: number
  data: Uint8ClampedArray
}

function bytesEqual(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** 模块级 GlyphAtlas 实例序号:build key 含实例序号,多个实例(ReaderScene / TextScene /
 * UiTextRenderer 各自 new)共享同一 TextureCache 时键仍全局唯一,不会互相 putCanvas 覆盖、
 * 也不会被 cache.remove(oldKey) 误删对方在用纹理(串字根因)。 */
let atlasInstanceSeq = 0

export class GlyphAtlas {
  /** 实例序号(构造时从模块级序号取,全模块单调):与 generation 组合后键跨实例唯一。 */
  private readonly instanceId = ++atlasInstanceSeq
  private generation = 0

  /**
   * 构建图集:requests(去重后)→ 逐字测量/缺字判定 → shelf 打包 → 光栅化到离屏 canvas。
   * 返回的 canvas 即 TextureCache 的源;key 跨实例全局唯一(实例序号 + 本实例代际,
   * 旧条目由调用方逐出)。
   * textColor 烧进图集(纸色/字色主题切换 = 重建图集)。
   */
  build(
    requests: ReadonlyArray<{ cluster: string; fontSize: number; weight?: number }>,
    fonts: FontManager,
    textColor: string,
    scale = 1,
    maxTextureSize = ATLAS_MAX_SIZE,
  ): AtlasBuildResult {
    const uniq = new Map<string, { cluster: string; fontSize: number; weight: number }>()
    for (const r of requests) {
      // 纯空白簇(空格/换行)不画墨迹,但必须进图集(零墨迹单元):否则 collect 的
      // dirty 判定(glyphs.has)永远命中空格 → 每帧整组重建(滚动/静止都重建,长任务根源)。
      const norm = { cluster: r.cluster, fontSize: r.fontSize, weight: r.weight ?? 400 }
      const k = glyphKey(norm.cluster, norm.fontSize, norm.weight)
      if (!uniq.has(k)) uniq.set(k, norm)
    }
    const items = [...uniq.values()]
    const targetScale = Math.max(1, Number.isFinite(scale) ? scale : 1)

    let maxFontPx = 12
    for (const it of items) if (it.fontSize > maxFontPx) maxFontPx = it.fontSize
    const scratchSize = Math.min(1024, Math.max(SENTINEL_CANVAS, Math.ceil(maxFontPx * targetScale * 2)))

    const scratch = document.createElement('canvas')
    scratch.width = scratchSize
    scratch.height = scratchSize
    const sctx = scratch.getContext('2d', { willReadFrequently: true })!
    sctx.textBaseline = 'alphabetic'

    // 哨兵基准:同栈/字重/物理字号光栅 U+FFFF 的墨迹盒 + 像素(按 字号×字重×倍率 缓存)。
    const sentinels = new Map<string, SentinelRaster | null>()
    const sentinelOf = (fontSize: number, weight: number, s: number): SentinelRaster | null => {
      const sk = `${fontSize}|${weight}|${s}`
      const cached = sentinels.get(sk)
      if (cached !== undefined) return cached
      let out: SentinelRaster | null = null
      const phys = fontSize * s
      try {
        scratch.width = scratchSize
        scratch.height = scratchSize
        sctx.clearRect(0, 0, scratchSize, scratchSize)
        sctx.font = fonts.stackSpec(phys, weight)
        const m = sctx.measureText(MISSING_SENTINEL)
        const aL = Math.round(m.actualBoundingBoxLeft ?? 0)
        const aA = Math.round(m.actualBoundingBoxAscent ?? phys * 0.88)
        const aD = m.actualBoundingBoxDescent ?? phys * 0.12
        const w = Math.max(1, Math.ceil(aL + (m.actualBoundingBoxRight ?? m.width)))
        const h = Math.max(1, Math.ceil(aA + aD))
        if (w <= scratchSize && h <= scratchSize) {
          scratch.width = w
          scratch.height = h
          sctx.clearRect(0, 0, w, h)
          sctx.font = fonts.stackSpec(phys, weight)
          sctx.fillText(MISSING_SENTINEL, aL, aA)
          out = { width: w, height: h, aL, aA, data: sctx.getImageData(0, 0, w, h).data }
        }
      } catch {
        out = null
      }
      sentinels.set(sk, out)
      return out
    }

    interface Measured {
      cluster: string
      fontSize: number
      weight: number
      advance: number
      /** 物理像素墨迹盒尺寸与偏移(绘制几何时除以倍率换算回逻辑坐标)。 */
      inkW: number
      inkH: number
      aL: number
      aA: number
      missing: boolean
      family: string
    }

    // 1) 逐字:按倍率先测物理墨迹盒 + 缺字判定(与哨兵同尺寸逐像素比对);
    //    推进宽度仍按排版口径(CSS 字号)测,不受图集倍率影响。
    const measureAt = (s: number): Measured[] => {
      const measured: Measured[] = []
      for (const it of items) {
        const phys = it.fontSize * s
        scratch.width = scratchSize
        scratch.height = scratchSize
        sctx.clearRect(0, 0, scratchSize, scratchSize)
        sctx.font = fonts.stackSpec(it.fontSize, it.weight)
        const advance = sctx.measureText(it.cluster).width
        const family = fonts.attributionOf(it.cluster, it.fontSize, it.weight)
        // 纯空白簇:只取 advance(排版占位),不进哨兵比对/不画墨迹(零墨迹单元)。
        if (it.cluster.trim() === '') {
          measured.push({
            cluster: it.cluster,
            fontSize: it.fontSize,
            weight: it.weight,
            advance,
            inkW: 1,
            inkH: 1,
            aL: 0,
            aA: 0,
            missing: false,
            family,
          })
          continue
        }
        scratch.width = scratchSize
        scratch.height = scratchSize
        sctx.clearRect(0, 0, scratchSize, scratchSize)
        sctx.font = fonts.stackSpec(phys, it.weight)
        const m = sctx.measureText(it.cluster)
        // 字形在单元内按整数像素位置落笔:小数偏移会让 CoreText 走亚像素栅格,笔画边缘更发虚。
        const aL = Math.round(m.actualBoundingBoxLeft ?? 0)
        const aR = m.actualBoundingBoxRight ?? m.width
        const aA = Math.round(m.actualBoundingBoxAscent ?? phys * 0.88)
        const aD = m.actualBoundingBoxDescent ?? phys * 0.12
        const inkW = Math.max(1, Math.ceil(aL + aR))
        const inkH = Math.max(1, Math.ceil(aA + aD))
        let missing = false
        const sent = sentinelOf(it.fontSize, it.weight, s)
        if (sent && inkW === sent.width && inkH === sent.height) {
          try {
            scratch.width = inkW
            scratch.height = inkH
            sctx.clearRect(0, 0, inkW, inkH)
            sctx.font = fonts.stackSpec(phys, it.weight)
            sctx.fillText(it.cluster, aL, aA)
            missing = bytesEqual(sctx.getImageData(0, 0, inkW, inkH).data, sent.data)
          } catch {
            /* 读取失败按不缺字处理(宁可漏报不误报) */
          }
        }
        measured.push({
          cluster: it.cluster,
          fontSize: it.fontSize,
          weight: it.weight,
          advance,
          inkW,
          inkH,
          aL,
          aA,
          missing,
          family,
        })
      }
      return measured
    }

    // 2) 打包:按设备纹理上限挑宽度候选(1024 → 2048 → 4096),取第一个高度不超上限的;
    //    全装不下才降倍率重试(3→2→1,多章正文窗口在高 DPR 下最易撞上);1x 仍不够 → 抛错。
    const maxDimRaw = Number.isFinite(maxTextureSize) && maxTextureSize > 0 ? Math.floor(maxTextureSize) : ATLAS_MAX_SIZE
    const maxDim = Math.max(256, Math.min(ATLAS_MAX_SIZE, maxDimRaw))
    const widthCandidates: number[] = ATLAS_WIDTH_CANDIDATES.filter((w) => w <= maxDim)
    if (widthCandidates.length === 0) widthCandidates.push(maxDim)
    else if (widthCandidates[widthCandidates.length - 1] < maxDim) widthCandidates.push(maxDim)
    const tryPack = (measured: Measured[]): { pack: AtlasPackResult; atlasW: number } | null => {
      const packInputs = measured.map((m) => ({
        id: glyphKey(m.cluster, m.fontSize, m.weight),
        width: m.inkW,
        height: m.inkH,
      }))
      for (const atlasW of widthCandidates) {
        const pack = packShelf(packInputs, atlasW, ATLAS_PAD)
        if (pack.height > maxDim) continue
        if ([...pack.cells.values()].some((c) => c === null)) continue
        return { pack, atlasW }
      }
      return null
    }

    const scales: number[] = [targetScale]
    if (targetScale > 2) scales.push(2)
    if (targetScale > 1) scales.push(1)

    let s = targetScale
    let measured: Measured[] = []
    let packed: { pack: AtlasPackResult; atlasW: number } | null = null
    for (const cand of scales) {
      const candMeasured = measureAt(cand)
      const result = tryPack(candMeasured)
      if (result) {
        s = cand
        measured = candMeasured
        packed = result
        break
      }
    }
    if (!packed) throw new Error(`text-atlas: 字形超出图集上限(最大 ${maxDim}px)`)
    const { pack, atlasW } = packed

    // 3) 光栅化到图集 canvas(脱离 DOM)
    const canvas = document.createElement('canvas')
    canvas.width = atlasW
    canvas.height = Math.max(1, pack.height)
    const actx = canvas.getContext('2d')!
    actx.textBaseline = 'alphabetic'
    actx.fillStyle = textColor
    const glyphs = new Map<string, AtlasGlyph>()
    const attribution = new Map<string, number>()
    let missingGlyphs = 0
    const missingClusters: string[] = []
    for (const m of measured) {
      const cell = pack.cells.get(glyphKey(m.cluster, m.fontSize, m.weight))
      if (!cell) continue
      actx.font = fonts.stackSpec(m.fontSize * s, m.weight)
      actx.fillText(m.cluster, cell.x + m.aL, cell.y + m.aA)
      const key = glyphKey(m.cluster, m.fontSize, m.weight)
      glyphs.set(key, {
        cluster: m.cluster,
        fontSize: m.fontSize,
        weight: m.weight,
        dx: -m.aL / s,
        dy: -m.aA / s,
        width: m.inkW / s,
        height: m.inkH / s,
        u0: cell.x / atlasW,
        v0: cell.y / canvas.height,
        u1: (cell.x + m.inkW) / atlasW,
        v1: (cell.y + m.inkH) / canvas.height,
        advance: m.advance,
        missing: m.missing,
        family: m.family,
      })
      if (m.missing) {
        missingGlyphs++
        if (missingClusters.length < 20) missingClusters.push(m.cluster)
      }
      attribution.set(m.family, (attribution.get(m.family) ?? 0) + 1)
    }

    this.generation++
    return {
      // 键 = 实例序号 + 本实例代际:跨实例、跨代际都唯一(共享 TextureCache 不撞车)。
      key: `text-atlas-${this.instanceId}-${this.generation}`,
      canvas,
      width: atlasW,
      height: canvas.height,
      scale: s,
      glyphs,
      glyphCount: glyphs.size,
      missingGlyphs,
      missingClusters,
      attribution,
    }
  }
}
