// #198 控件库:画布文字渲染(字形图集按 字号|颜色 分组 + 批量 quad)。
// 复用 FontManager / GlyphAtlas / TextureCache;图集 canvas 是纹理源,
// 可见绘制一律走共享渲染层的 texturedBatch/texturedQuadUV,无 Canvas2D 可见路径。
import type { SceneEnv } from './types'
import type { FontManager } from './text-fonts'
import type { TextureCache, TextureEntry } from './texture-cache'
import { GlyphAtlas, glyphKey, glyphScaleForDpr, type AtlasGlyph } from './text-atlas'

interface TextGroup {
  fontSize: number
  color: string
  weight: number
  /** 上次建图集时的光栅倍率(DPR 变化需整组重建,否则按旧 dpr 字形放大发虚)。 */
  scale: number
  entry: TextureEntry | null
  glyphs: Map<string, AtlasGlyph>
  /** 已请求但尚未入图集的簇;非空即 dirty。 */
  pending: Set<string>
  /** 历史上请求过的全部簇(主题切换重建用)。 */
  requested: Set<string>
}

function groupKey(fontSize: number, color: string, weight: number): string {
  return `${fontSize}|${weight}|${color}`
}

export class UiTextRenderer {
  private groups = new Map<string, TextGroup>()
  private atlas = new GlyphAtlas()
  private fonts: FontManager
  private cache: TextureCache
  /** 本帧批量累积:groupKey → 交错 x,y,u,v 顶点。 */
  private batch = new Map<string, number[]>()
  /** 图集构建次数(观测:主题切换/新增文字才会增长,滚动帧不增长)。 */
  builds = 0
  /**
   * 字形光栅的额外倍率(默认 1)。壳层做整体 UI 等比放大(布局按 1/zoom 排 + 变换放大)时,
   * 字形要按 dpr×zoom 光栅才能 1:1 清晰;只影响图集光栅倍率,逻辑字号/布局不变。
   */
  glyphZoom = 1

  constructor(fonts: FontManager, cache: TextureCache) {
    this.fonts = fonts
    this.cache = cache
  }

  /** 文本实测宽度(排版口径;用于居中/截断)。 */
  measure(text: string, fontSize: number, weight: number = 400): number {
    let w = 0
    for (const cluster of this.fonts.shape(text)) w += this.fonts.widthOf(cluster, fontSize, weight)
    return w
  }

  /** 基线 y(给定文本框顶边与行高):与 buildTextQuads 同口径。 */
  baseline(yTop: number, fontSize: number, lineHeight?: number, weight: number = 400): number {
    const fm = this.fonts.metrics(fontSize, weight)
    const lh = lineHeight ?? fontSize * 1.4
    return yTop + (lh - (fm.ascent + fm.descent)) / 2 + fm.ascent
  }

  /**
   * 画一行文本(左上角定位)。alpha<1 立即逐字绘制(toast 淡入淡出);
   * alpha=1 累积进本帧批量,由 flushQuads 一次提交。返回文本宽度。
   */
  drawText(
    env: SceneEnv,
    text: string,
    x: number,
    yTop: number,
    fontSize: number,
    color: string,
    opts?: {
      alpha?: number
      lineHeight?: number
      align?: 'left' | 'center' | 'right'
      maxWidth?: number
      /** 字重(默认 400);标题/关键数字恢复旧 DOM 的 600/700。 */
      weight?: number
    },
  ): number {
    const alpha = opts?.alpha ?? 1
    const weight = opts?.weight ?? 400
    let pen = x
    const clusters = this.fonts.shape(text)
    if (opts?.align && opts.align !== 'left') {
      const w = this.measure(text, fontSize, weight)
      if (opts.align === 'center') pen = x - w / 2
      else pen = x - w
    }
    if (opts?.maxWidth && opts.maxWidth > 0 && this.measure(text, fontSize, weight) > opts.maxWidth) {
      // 超宽按字符截断加省略号(单行口径)
      let acc = 0
      let cut = clusters.length
      for (let i = 0; i < clusters.length; i++) {
        acc += this.fonts.widthOf(clusters[i], fontSize, weight)
        if (acc > opts.maxWidth - this.fonts.widthOf('…', fontSize, weight)) {
          cut = i
          break
        }
      }
      if (cut < clusters.length) {
        const clipped = clusters.slice(0, cut).join('') + '…'
        // 截断串宽 ≤ maxWidth,已收口;递归时关闭 maxWidth 复查。否则「截断串+省略号」的宽
        // 再次 > maxWidth-widthOf('…'),截断得到同一串 → 无限自递归(webkit 上表现为打开弹窗挂死)。
        return this.drawText(env, clipped, x, yTop, fontSize, color, { ...opts, maxWidth: 0 })
      }
    }
    const g = this.ensureGroup(fontSize, color, weight)
    this.collect(env, g, clusters)
    const baseline = this.baseline(yTop, fontSize, opts?.lineHeight, weight)
    const entry = g.entry
    if (!entry) return this.measure(text, fontSize, weight)
    const tex = this.cache.ensureTexture(entry)
    if (!tex) return this.measure(text, fontSize, weight)
    const verts: number[] = []
    // 字形 quad 对齐到设备像素网格(含壳层整体放大倍率):避免亚像素采样造成的边缘发虚。
    const snap = env.dpr * this.glyphZoom
    let cx = pen
    for (const cluster of clusters) {
      const m = g.glyphs.get(glyphKey(cluster, fontSize, weight))
      if (m && !m.missing) {
        const qx = Math.round((cx + m.dx) * snap) / snap
        const qy = Math.round((baseline + m.dy) * snap) / snap
        if (alpha >= 1) {
          pushGlyphQuad(verts, qx, qy, m)
        } else {
          env.draw.texturedQuadUV(tex, qx, qy, m.width, m.height, m.u0, m.v0, m.u1, m.v1, alpha)
        }
      }
      cx += m ? m.advance : this.fonts.widthOf(cluster, fontSize, weight)
    }
    if (verts.length > 0) {
      const k = groupKey(fontSize, color, weight)
      let acc = this.batch.get(k)
      if (!acc) {
        acc = []
        this.batch.set(k, acc)
      }
      // 逐项追加：verts 随文本长度增长，展开传参会撞引擎参数上限（长文本分类名 → RangeError）。
      for (const v of verts) acc.push(v)
    }
    return this.measure(text, fontSize, weight)
  }

  /** 提交本帧累积的文字批量(每图集一次 draw call)。 */
  flushQuads(env: SceneEnv): void {
    for (const [k, verts] of this.batch) {
      if (verts.length === 0) continue
      const g = this.groups.get(k)
      if (!g?.entry) continue
      const tex = this.cache.ensureTexture(g.entry)
      if (!tex) continue
      env.draw.texturedBatch(tex, Float32Array.from(verts))
    }
    this.batch.clear()
  }

  /**
   * 主题切换:全部文字颜色随主题变 → 逐出旧图集组与缓存条目,
   * 下帧按新颜色重建(构建次数 +组数;图片条目不受影响)。
   */
  discardAll(env: SceneEnv): void {
    for (const g of this.groups.values()) {
      if (g.entry) this.cache.remove(g.entry.key)
    }
    this.groups.clear()
    this.batch.clear()
  }

  /** 观测:图集组数/字形数/构建次数。 */
  stats(): { groups: number; glyphs: number; builds: number } {
    let glyphs = 0
    for (const g of this.groups.values()) glyphs += g.glyphs.size
    return { groups: this.groups.size, glyphs, builds: this.builds }
  }

  private ensureGroup(fontSize: number, color: string, weight: number): TextGroup {
    const k = groupKey(fontSize, color, weight)
    let g = this.groups.get(k)
    if (!g) {
      g = {
        fontSize,
        color,
        weight,
        scale: 0,
        entry: null,
        glyphs: new Map(),
        pending: new Set(),
        requested: new Set(),
      }
      this.groups.set(k, g)
    }
    return g
  }

  /**
   * 请求簇并(按需)重建图集;drawText 内部使用。
   * 重建必须重打全部已请求簇:新画布只含本次打包的字形,旧字形 UV 对新画布无效,
   * 所以 g.glyphs 整体替换为本次 build 的结果(与 text-scene 的整组重建同口径)。
   *
   * 重建前必须先提交本帧已累积的批量:cache.remove(oldKey) 会立即 deleteTexture,
   * 旧代纹理随条目逐出即失效;而 this.batch 里可能还压着同 groupKey 的旧代顶点
   * (同帧先画旧串、后画引入新字形的串)。若先重建再 flush,flushQuads 会把新纹理
   * 绑到旧 UV 上采样出错误字形(串字)。先 flush 再重建,旧顶点始终以旧纹理提交,
   * 绘制顺序保持「先累积先提交」。
   */
  private collect(env: SceneEnv, g: TextGroup, clusters: readonly string[]): void {
    const scale = glyphScaleForDpr(env.dpr) * this.glyphZoom
    // 设备 DPR 变化(外接屏/缩放/旋转):旧图集按旧倍率光栅化,必须整组重建。
    let dirty = g.entry !== null && g.scale !== scale
    for (const c of clusters) {
      g.requested.add(c)
      if (!g.glyphs.has(glyphKey(c, g.fontSize, g.weight))) dirty = true
    }
    if (!dirty) return
    this.flushQuads(env)
    g.pending.clear()
    const requests = [...g.requested].map((cluster) => ({
      cluster,
      fontSize: g.fontSize,
      weight: g.weight,
    }))
    const oldKey = g.entry?.key ?? null
    const build = this.atlas.build(requests, this.fonts, g.color, scale, env.maxTextureSize)
    g.entry = this.cache.putCanvas(build.key, build.canvas)
    if (oldKey && oldKey !== build.key) this.cache.remove(oldKey)
    g.glyphs = build.glyphs
    g.scale = scale
    this.builds++
  }
}

function pushGlyphQuad(out: number[], x: number, y: number, m: AtlasGlyph): void {
  out.push(
    x, y, m.u0, m.v0,
    x + m.width, y, m.u1, m.v0,
    x, y + m.height, m.u0, m.v1,
    x + m.width, y + m.height, m.u1, m.v1,
    x, y + m.height, m.u0, m.v1,
    x + m.width, y, m.u1, m.v0,
  )
}
