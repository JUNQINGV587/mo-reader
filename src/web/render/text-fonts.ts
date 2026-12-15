// #197 字体管理:系统字体栈 + FontFace 自定义字体;离屏 Canvas2D 只做测量/光栅化,
// 不进可见渲染路径(可见文字只有 WebGL2 纹理 quad,见 text-scene/text-atlas)。
// 字体栈策略:[自定义字体?, 'Noto Sans CJK SC', 'Noto Color Emoji', 'DejaVu Sans', sans-serif]
// —— Canvas2D 按栈逐字回退(拉丁/数字/符号进 DejaVu 或系统 sans,彩色 emoji 进 Noto Color Emoji,
// CJK 进 Noto Sans CJK SC);自定义字体归属用 document.fonts.check(仅对已注册 FontFace 家族可判)。
// 测量/度量全部走离屏 canvas 缓存(同 key 只量一次);字体注册后清缓存重测。

import type { TextShaper } from '../../core/reader/text-layout'

export const SYSTEM_FONT_STACK = ['Noto Sans CJK SC', 'Noto Color Emoji', 'DejaVu Sans', 'sans-serif'] as const

/** CSS font 简写:families 逐一带引号(通用族 sans-serif 除外),sizePx 为 px。 */
export function fontSpec(families: readonly string[], sizePx: number, weight: string | number = 400): string {
  const list = families.map((f) => (f === 'sans-serif' ? 'sans-serif' : `"${f}"`)).join(', ')
  return `${weight} ${sizePx}px ${list}`
}

export interface FontMetrics {
  ascent: number
  descent: number
}

export class FontManager implements TextShaper {
  private ctx: CanvasRenderingContext2D | null = null
  private customFamily: string | null = null
  private loadedCustom = new Set<string>()
  private widthCache = new Map<string, number>()
  private metricsCache = new Map<string, FontMetrics>()
  private segmenter: { segment(text: string): Iterable<{ segment: string }> } | null = null
  private segmenterReady = false

  /** 离屏测量上下文(willReadFrequently:缺字判定要 getImageData 逐像素比对)。 */
  private context(): CanvasRenderingContext2D {
    if (!this.ctx) {
      const canvas = document.createElement('canvas')
      canvas.width = 8
      canvas.height = 8
      this.ctx = canvas.getContext('2d', { willReadFrequently: true })!
    }
    return this.ctx
  }

  setCustomFamily(family: string | null): void {
    this.customFamily = family
  }

  getCustomFamily(): string | null {
    return this.customFamily
  }

  isCustomLoaded(family: string): boolean {
    return this.loadedCustom.has(family)
  }

  /** 注册 FontFace(自定义字体);失败(404/格式错)返回 false,字体栈回退继续可用。 */
  async loadCustomFont(family: string, url: string): Promise<boolean> {
    try {
      const face = new FontFace(family, `url(${JSON.stringify(url)})`)
      const loaded = await face.load()
      document.fonts.add(loaded)
      this.loadedCustom.add(family)
      this.widthCache.clear()
      this.metricsCache.clear()
      return true
    } catch {
      return false
    }
  }

  /** 生效的字体家族列表(自定义已注册才入栈)。 */
  stack(family?: string | null): string[] {
    const custom = family ?? this.customFamily
    return custom && this.loadedCustom.has(custom) ? [custom, ...SYSTEM_FONT_STACK] : [...SYSTEM_FONT_STACK]
  }

  stackSpec(sizePx: number, weight: string | number = 400): string {
    return fontSpec(this.stack(), sizePx, weight)
  }

  /** 字素切分(Intl.Segmenter grapheme;不可用时逐码点)。 */
  shape(text: string): string[] {
    if (!this.segmenterReady) {
      this.segmenterReady = true
      const Seg = (Intl as { Segmenter?: new (locale?: string, opts?: object) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter
      if (typeof Seg === 'function') {
        try {
          this.segmenter = new Seg('zh', { granularity: 'grapheme' })
        } catch {
          this.segmenter = null
        }
      }
    }
    if (this.segmenter) return Array.from(this.segmenter.segment(text), (s) => s.segment)
    return Array.from(text)
  }

  /** 簇宽(px,按生效字体栈实测;含 letterSpacing 由排版层另加)。 */
  widthOf(cluster: string, fontSize: number): number {
    const key = `${fontSize}|${cluster}`
    const hit = this.widthCache.get(key)
    if (hit !== undefined) return hit
    const ctx = this.context()
    ctx.font = this.stackSpec(fontSize)
    const w = ctx.measureText(cluster).width
    this.widthCache.set(key, w)
    return w
  }

  /** 栈的基线度量(fontBoundingBoxAscent/Descent;缺失时按 0.88/0.12 字号估计)。 */
  metrics(fontSize: number): FontMetrics {
    const key = String(fontSize)
    const hit = this.metricsCache.get(key)
    if (hit) return hit
    const ctx = this.context()
    ctx.font = this.stackSpec(fontSize)
    const m = ctx.measureText('国Ag')
    const out: FontMetrics = {
      ascent: m.fontBoundingBoxAscent || fontSize * 0.88,
      descent: m.fontBoundingBoxDescent || fontSize * 0.12,
    }
    this.metricsCache.set(key, out)
    return out
  }

  /**
   * 字形归属:自定义字体已注册且 document.fonts.check 覆盖该簇 → 自定义家族名;
   * 否则 'stack'(系统栈回退命中,含缺字 notdef 场景)。
   */
  attributionOf(cluster: string, fontSize: number): string {
    const custom = this.customFamily
    if (custom && this.loadedCustom.has(custom)) {
      try {
        if (document.fonts.check(fontSpec([custom], fontSize), cluster)) return custom
      } catch {
        /* 非法 spec 按未覆盖处理 */
      }
    }
    return 'stack'
  }
}