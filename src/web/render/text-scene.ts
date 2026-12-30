// #197 文字场景:排版(core/text-layout)+ 字形图集(text-atlas)+ WebGL2 批量 quad。
// 可见文字只有 WebGL2 纹理 quad;Canvas2D 仅离屏测量/光栅化(经 FontManager/GlyphAtlas),
// 不进可见渲染路径、不回退、不做 DOM 排版。
// 滚动由场景自身 scrollY 驱动(rAF 时间差调度):滚动中 isAnimating=true → 调度器连续排帧;
// 停止后 isAnimating=false → 自停(静态帧不重绘,renderer-static-no-redraw 同款口径)。

import { layoutText } from '../../core/reader/text-layout'
import type { TextLayoutResult } from '../../core/reader/text-layout'
import { buildTextQuads, GlyphAtlas, glyphScaleForDpr } from './text-atlas'
import type { AtlasBuildResult } from './text-atlas'
import { FontManager } from './text-fonts'
import type { RenderScene, SceneEnv, RGBA } from './types'
import type { TextureEntry } from './texture-cache'

export interface TextThemeConfig {
  paper: RGBA
  text: RGBA
}

export type TextAlign = 'left' | 'justify'

export interface TextSceneConfig {
  text: string
  title?: string
  /** 0 左对齐 / 1 居中 / 2 隐藏 / 3 右对齐;缺省随 title 有无(有则 1,无则 2)。 */
  titleMode?: number
  fontSize: number
  lineHeight: number
  paragraphSpacing: number
  /** 版心宽(逻辑 px);渲染时按画布宽与 marginX 求 originX。 */
  width: number
  letterSpacing?: number
  indent?: boolean
  align?: TextAlign
  theme: TextThemeConfig
  pinyinMap?: ReadonlyMap<string, string> | null
  customFontFamily?: string | null
  customFontUrl?: string | null
  marginX?: number
  originY?: number
  /** 滚动速度(px/s);缺省 150。 */
  scrollSpeed?: number
}

function cssColor(c: RGBA): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3] / 255})`
}

const FRAME_RECORDER_MAX = 6000

export class TextScene implements RenderScene {
  readonly id = 'text'
  private config: TextSceneConfig
  private fonts = new FontManager()
  private atlas = new GlyphAtlas()
  private build: AtlasBuildResult | null = null
  private entry: TextureEntry | null = null
  private layout: TextLayoutResult | null = null
  private env: SceneEnv | null = null
  private scrollY = 0
  private scrolling = false
  /** 上次建图集时的光栅倍率(DPR 变化 → 重建图集)。 */
  private builtDpr = 0
  /** E2E 性能采样:rAF 时间戳环(场景自记,smoke 读取;上限 FRAME_RECORDER_MAX)。 */
  frameRecorder: Array<{ t: number; dt: number }> | null = null

  constructor(config: TextSceneConfig) {
    this.config = { ...config }
  }

  getConfig(): TextSceneConfig {
    return this.config
  }

  getLayout(): TextLayoutResult | null {
    return this.layout
  }

  getBuild(): AtlasBuildResult | null {
    return this.build
  }

  getFonts(): FontManager {
    return this.fonts
  }

  scrollYValue(): number {
    return this.scrollY
  }

  isScrolling(): boolean {
    return this.scrolling
  }

  async mount(env: SceneEnv): Promise<void> {
    this.env = env
    const { customFontFamily, customFontUrl } = this.config
    this.fonts.setCustomFamily(customFontFamily ?? null)
    if (customFontFamily && customFontUrl) {
      await this.fonts.loadCustomFont(customFontFamily, customFontUrl)
    }
    this.rebuild(env)
  }

  unmount(): void {
    if (this.env && this.entry) this.env.cache.remove(this.entry.key)
    this.entry = null
    this.env = null
  }

  /** 排版 + 图集重建(字体/主题/版心变化后调用);旧图集条目逐出。 */
  private rebuild(env: SceneEnv): void {
    const c = this.config
    this.layout = layoutText(c.text, {
      width: c.width,
      fontSize: c.fontSize,
      lineHeight: c.lineHeight,
      letterSpacing: c.letterSpacing,
      paragraphSpacing: c.paragraphSpacing,
      indent: c.indent,
      align: c.align,
      title: c.title,
      titleMode: c.titleMode,
      pinyinMap: c.pinyinMap ?? null,
      shaper: this.fonts,
    })
    const requests: Array<{ cluster: string; fontSize: number }> = []
    for (const line of this.layout.lines) {
      for (const cluster of line.clusters) {
        requests.push({ cluster: cluster.text, fontSize: line.fontSize })
        if (cluster.pinyin) requests.push({ cluster: cluster.pinyin.text, fontSize: cluster.pinyin.fontSize })
      }
    }
    const oldKey = this.entry?.key ?? null
    this.build = this.atlas.build(requests, this.fonts, cssColor(c.theme.text), glyphScaleForDpr(env.dpr), env.maxTextureSize)
    this.builtDpr = env.dpr
    this.entry = env.cache.putCanvas(this.build.key, this.build.canvas)
    if (oldKey && oldKey !== this.build.key) env.cache.remove(oldKey)
  }

  draw(env: SceneEnv, dtMs: number): void {
    const c = this.config
    if (this.builtDpr !== 0 && this.builtDpr !== env.dpr && this.env) {
      this.rebuild(env)
    }
    const layout = this.layout
    const build = this.build
    const entry = this.entry
    env.draw.rect(0, 0, env.width, env.height, c.theme.paper)
    if (!layout || !build || !entry) return
    const tex = env.cache.ensureTexture(entry)
    if (!tex) return
    const marginX = c.marginX ?? 24
    const originX = Math.max(marginX, (env.width - layout.width) / 2)
    const originY = c.originY ?? 0
    const maxScroll = Math.max(0, originY + layout.height - env.height)
    if (this.scrollY > maxScroll) this.scrollY = maxScroll
    const verts = buildTextQuads(layout, {
      originX,
      originY,
      scrollY: this.scrollY,
      viewTop: this.scrollY - 48,
      viewBottom: this.scrollY + env.height + 48,
      glyphs: build.glyphs,
      metricsOf: (s) => this.fonts.metrics(s),
    })
    if (verts.length > 0) env.draw.texturedBatch(tex, verts)
    if (this.frameRecorder) {
      this.frameRecorder.push({ t: performance.now(), dt: dtMs })
      if (this.frameRecorder.length > FRAME_RECORDER_MAX) {
        this.frameRecorder.splice(0, this.frameRecorder.length - FRAME_RECORDER_MAX)
      }
    }
    if (this.scrolling) {
      const speed = c.scrollSpeed ?? 150
      this.scrollY += (speed * dtMs) / 1000
      if (this.scrollY >= maxScroll) this.scrollY = 0
      env.requestFrame()
    }
  }

  isAnimating(): boolean {
    return this.scrolling
  }

  startScroll(): void {
    this.scrolling = true
    this.env?.requestFrame()
  }

  stopScroll(): void {
    this.scrolling = false
    this.env?.requestFrame()
  }

  /** 注册自定义字体(成功后重建+重排);失败返回 false,字体栈回退继续可用。 */
  async loadCustomFont(family: string, url: string): Promise<boolean> {
    const ok = await this.fonts.loadCustomFont(family, url)
    if (!ok) return false
    this.fonts.setCustomFamily(family)
    this.config = { ...this.config, customFontFamily: family, customFontUrl: url }
    if (this.env) {
      this.rebuild(this.env)
      this.env.requestFrame()
    }
    return true
  }

  /** 配置变更(主题/字号/行距/段距/版心/文本):重建排版与图集;自定义字体走异步加载。 */
  applyConfig(partial: Partial<TextSceneConfig>): void {
    const fontChanged = 'customFontFamily' in partial || 'customFontUrl' in partial
    this.config = { ...this.config, ...partial }
    if (!this.env) return
    if (fontChanged) {
      const { customFontFamily, customFontUrl } = this.config
      this.fonts.setCustomFamily(customFontFamily ?? null)
      if (customFontFamily && customFontUrl) {
        void this.fonts.loadCustomFont(customFontFamily, customFontUrl).then(() => {
          if (this.env) {
            this.rebuild(this.env)
            this.env.requestFrame()
          }
        })
        return
      }
    }
    this.rebuild(this.env)
    this.env.requestFrame()
  }
}
