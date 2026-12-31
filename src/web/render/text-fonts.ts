// #197 字体管理:系统字体栈 + FontFace 自定义字体;离屏 Canvas2D 只做测量/光栅化,
// 不进可见渲染路径(可见文字只有 WebGL2 纹理 quad,见 text-scene/text-atlas)。
// 字体栈策略:恢复 GPU 迁移前 DOM/CSS 的系统字体栈(旧 App.vue --mo-sans / --mo-serif)。
// iOS/macOS 上 -apple-system 先命中苹方/系统 sans(与旧 DOM 一致);Noto 只作 Linux/Android 回退,
// 不能排在首位——否则真机字形/字面全部换掉,看起来就"发虚"。
// 测量/度量全部走离屏 canvas 缓存(同 key 只量一次);字体注册后清缓存重测。

import type { TextShaper } from '../../core/reader/text-layout'

export const SYSTEM_FONT_STACK = [
  '-apple-system',
  'BlinkMacSystemFont',
  'PingFang SC',
  'Noto Sans SC',
  'Noto Sans CJK SC',
  'Microsoft YaHei',
  'Noto Color Emoji',
  'DejaVu Sans',
  'sans-serif',
] as const
/** #201b3a 宋体(衬线)基础栈(旧 ScrollReader 默认 SERIF 口径):iOS 命中宋体/思源宋,Linux 命中 Noto。 */
export const SERIF_FONT_STACK = [
  'Noto Serif SC',
  'Songti SC',
  'Noto Serif CJK SC',
  'Source Han Serif SC',
  'Noto Sans SC',
  'Noto Color Emoji',
  'DejaVu Serif',
  'serif',
] as const

/**
 * 自定义字体的 CSS 家族名(#201b3a):`MoReaderFont_<去非字母数字>`。
 * 与旧 App 一致(如 'font-e2e' → 'MoReaderFont_foonte2e');注册名会进 FontFace/字体栈,
 * 去掉引号/空格/标点等 CSS 家族名危险字符,面板/GPU 阅读共用同一口径。
 */
export function readerFontFamily(id: string): string {
  return `MoReaderFont_${String(id ?? '').replace(/[^a-zA-Z0-9]/g, '')}`
}

/** 不能加引号的 CSS 通用族/系统关键字(加引号浏览器会当成普通字族名而失效)。 */
const UNQUOTED_FAMILIES = new Set([
  'sans-serif',
  'serif',
  'system-ui',
  '-apple-system',
  'BlinkMacSystemFont',
  'ui-monospace',
])

/** CSS font 简写:families 除通用族/系统关键字外逐一带引号,sizePx 为 px。 */
export function fontSpec(families: readonly string[], sizePx: number, weight: string | number = 400): string {
  const list = families.map((f) => (UNQUOTED_FAMILIES.has(f) ? f : `"${f}"`)).join(', ')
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
  /** #201b3a 基础栈(黑体/宋体切换):自定义族已加载时优先于它入栈首位。 */
  private baseStack: readonly string[] = SYSTEM_FONT_STACK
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
    if (this.customFamily === family) return
    this.customFamily = family
    // #201b3a:切自定义族必须清测量缓存——宽度/度量按旧字体栈算的值全部失效。
    this.widthCache.clear()
    this.metricsCache.clear()
  }

  getCustomFamily(): string | null {
    return this.customFamily
  }

  /** #201b3a 当前基础栈(黑体/宋体)副本。 */
  getBaseStack(): readonly string[] {
    return this.baseStack
  }

  /** #201b3a 切换基础栈(黑体 SYSTEM_FONT_STACK / 宋体 SERIF_FONT_STACK);同值 no-op。 */
  setBaseStack(stack: readonly string[]): void {
    if (stack === this.baseStack) return
    const same =
      stack.length === this.baseStack.length && stack.every((f, i) => f === this.baseStack[i])
    if (same) return
    this.baseStack = stack
    this.widthCache.clear()
    this.metricsCache.clear()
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

  /**
   * #201b3a 注册 FontFace(自定义字体,直接给字节数据——E2E/宿主 getFont 的 dataBase64 通道)。
   * 成功:加载、入 document.fonts、记入 loadedCustom、清测量缓存;失败(格式错/非法数据)返回 false。
   */
  async loadCustomFontData(family: string, data: ArrayBuffer): Promise<boolean> {
    try {
      const face = new FontFace(family, data)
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
    return custom && this.loadedCustom.has(custom) ? [custom, ...this.baseStack] : [...this.baseStack]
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

  /** 簇宽(px,按生效字体栈与字重实测;含 letterSpacing 由排版层另加)。 */
  widthOf(cluster: string, fontSize: number, weight: number = 400): number {
    const key = `${fontSize}|${weight}|${cluster}`
    const hit = this.widthCache.get(key)
    if (hit !== undefined) return hit
    const ctx = this.context()
    ctx.font = this.stackSpec(fontSize, weight)
    const w = ctx.measureText(cluster).width
    this.widthCache.set(key, w)
    return w
  }

  /** 栈的基线度量(fontBoundingBoxAscent/Descent;缺失时按 0.88/0.12 字号估计)。 */
  metrics(fontSize: number, weight: number = 400): FontMetrics {
    const key = `${fontSize}|${weight}`
    const hit = this.metricsCache.get(key)
    if (hit) return hit
    const ctx = this.context()
    ctx.font = this.stackSpec(fontSize, weight)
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
  attributionOf(cluster: string, fontSize: number, weight: number = 400): string {
    const custom = this.customFamily
    if (custom && this.loadedCustom.has(custom)) {
      try {
        if (document.fonts.check(fontSpec([custom], fontSize, weight), cluster)) return custom
      } catch {
        /* 非法 spec 按未覆盖处理 */
      }
    }
    return 'stack'
  }
}
