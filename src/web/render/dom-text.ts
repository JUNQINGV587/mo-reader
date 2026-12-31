// 试验:可见文字层改用 DOM/CSS 排版绘制(系统字体光栅/字重/行盒完全走浏览器原生的文字管线),
// WebGL 继续负责背景、图形、封面图片与滚动。API 与 UiTextRenderer 对齐(drawText/measure/flushQuads/
// glyphZoom),壳层可在"DOM 文字"与"字形图集"之间整帧切换。
//
// 约束:
// - 根节点 pointer-events:none / aria-hidden,不拦截指针、不参与无障碍语义(语义层仍是 #mo-semantic-dom);
// - 插入在 canvas 之后、原生输入层之前,输入框始终在最上;
// - 文字按"未裁剪 / 主区裁剪"两类容器分层,主区容器 overflow:hidden,裁剪矩形与窗口缩放同步;
// - 只负责忠实呈现调用方的文字、位置、字号、字重、颜色;排版决策仍由场景/布局层给出。
import type { SceneEnv } from './types'
import type { FontManager } from './text-fonts'

export interface DomTextClip {
  x: number
  y: number
  width: number
  height: number
}

export interface DomTextDrawOptions {
  alpha?: number
  lineHeight?: number
  align?: 'left' | 'center' | 'right'
  maxWidth?: number
  weight?: number
}

interface TextOp {
  text: string
  x: number
  yTop: number
  fontSize: number
  color: string
  alpha: number
  lineHeight: number
  weight: number
  clip: DomTextClip | null
}

interface Layer {
  el: HTMLDivElement
  clip: DomTextClip | null
}

interface NodeStyleCache {
  left: string
  top: string
  display: string
  font: string
  lineHeight: string
  color: string
  opacity: string
  text: string
}

const LAYER_CHROME = 'chrome'

export class DomTextRenderer {
  /** 与 UiTextRenderer.glyphZoom 同义:壳层整体等比放大倍率(布局按 1/zoom 排,这里乘回来)。 */
  glyphZoom = 1
  /** 观测位(与 UiTextRenderer.stats 对应;DOM 模式不建图集)。 */
  builds = 0

  private fonts: FontManager
  private root: HTMLDivElement
  private layers = new Map<string, Layer>()
  private nodes: HTMLDivElement[] = []
  private nodeStyles: NodeStyleCache[] = []
  private ops: TextOp[] = []
  private clip: DomTextClip | null = null
  private destroyed = false

  constructor(fonts: FontManager, opts: { container: HTMLElement; canvas?: HTMLElement | null }) {
    this.fonts = fonts
    // 绝对定位需要宿主是定位容器(宿主默认可能 static);relative 不改布局只建包含块。
    if (typeof getComputedStyle === 'function' && getComputedStyle(opts.container).position === 'static') {
      opts.container.style.position = 'relative'
    }
    const root = document.createElement('div')
    root.setAttribute('data-mo-dom-text', '')
    root.setAttribute('aria-hidden', 'true')
    const s = root.style
    s.position = 'absolute'
    s.left = '0'
    s.top = '0'
    s.width = '100%'
    s.height = '100%'
    s.overflow = 'hidden'
    s.pointerEvents = 'none'
    s.userSelect = 'none'
    s.webkitUserSelect = 'none'
    // 外层容器(宿主)若没有定位,绝对定位会相对更外层;由调用方保证 host 是定位容器。
    if (opts.canvas && opts.canvas.parentNode === opts.container) {
      opts.container.insertBefore(root, opts.canvas.nextSibling)
    } else {
      opts.container.appendChild(root)
    }
    this.root = root
  }

  get element(): HTMLDivElement {
    return this.root
  }

  /** 一帧开始:清空本帧待渲染的文字操作(不立即动 DOM,由 flushQuads 统一同步)。 */
  beginFrame(): void {
    this.ops = []
    this.clip = null
  }

  /** 帧内裁剪区(主区滚动内容);null 表示屏幕固定层(顶栏/导航)。 */
  setClip(clip: DomTextClip | null): void {
    this.clip = clip ? { x: clip.x, y: clip.y, width: clip.width, height: clip.height } : null
  }

  /** 切回 WebGL 文字(弹层/对话框帧)时隐藏 DOM 文字,避免 DOM 文字盖住 WebGL 遮罩。 */
  clear(): void {
    this.ops = []
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.nodeStyles[i].display === 'none') continue
      this.nodes[i].style.display = 'none'
      this.nodeStyles[i].display = 'none'
    }
  }

  /** 文本实测宽度(与 UiTextRenderer 同口径:FontManager 测量,含字重)。 */
  measure(text: string, fontSize: number, weight: number = 400): number {
    let w = 0
    for (const cluster of this.fonts.shape(text)) w += this.fonts.widthOf(cluster, fontSize, weight)
    return w
  }

  /** 基线 y(与 UiTextRenderer 同口径)。 */
  baseline(yTop: number, fontSize: number, lineHeight?: number, weight: number = 400): number {
    const fm = this.fonts.metrics(fontSize, weight)
    const lh = lineHeight ?? fontSize * 1.4
    return yTop + (lh - (fm.ascent + fm.descent)) / 2 + fm.ascent
  }

  drawText(
    env: SceneEnv,
    text: string,
    x: number,
    yTop: number,
    fontSize: number,
    color: string,
    opts?: DomTextDrawOptions,
  ): number {
    void env
    if (this.destroyed) return this.measure(text, fontSize, opts?.weight ?? 400)
    const alpha = opts?.alpha ?? 1
    const weight = opts?.weight ?? 400
    let clusters = this.fonts.shape(text)
    let width = this.measure(text, fontSize, weight)
    if (opts?.maxWidth && opts.maxWidth > 0 && width > opts.maxWidth) {
      // 与 UiTextRenderer 同口径的截断加省略号(按字重测量)。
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
        clusters = this.fonts.shape(clipped)
        width = this.measure(clipped, fontSize, weight)
      }
    }
    let left = x
    if (opts?.align === 'center') left = x - width / 2
    else if (opts?.align === 'right') left = x - width
    this.ops.push({
      text: clusters.join('').replace(/\r?\n/g, ' '),
      x: left,
      yTop,
      fontSize,
      color,
      alpha,
      lineHeight: opts?.lineHeight ?? fontSize * 1.4,
      weight,
      clip: this.clip ? { ...this.clip } : null,
    })
    return width
  }

  /** 同步本帧已累积的文字到 DOM(与 UiTextRenderer.flushQuads 同调用点)。 */
  flushQuads(_env: SceneEnv): void {
    if (this.destroyed) return
    this.sync()
  }

  discardAll(_env: SceneEnv): void {
    this.clear()
  }

  stats(): { groups: number; glyphs: number; builds: number } {
    return { groups: this.layers.size, glyphs: 0, builds: this.builds }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.root.remove()
    this.nodes = []
    this.layers.clear()
    this.ops = []
  }

  // -- 内部 ----------------------------------------------------------------

  private layerFor(clip: DomTextClip | null): HTMLDivElement {
    const key = clip ? clipKey(clip) : LAYER_CHROME
    let layer = this.layers.get(key)
    if (!layer) {
      const el = document.createElement('div')
      el.setAttribute('data-mo-dom-text-layer', clip ? 'clip' : 'chrome')
      const s = el.style
      s.position = 'absolute'
      s.left = '0'
      s.top = '0'
      s.width = '100%'
      s.height = '100%'
      s.overflow = clip ? 'hidden' : 'visible'
      s.pointerEvents = 'none'
      // 固定层(顶栏/导航)在裁剪层之上;同一层内仍按操作顺序叠放。
      s.zIndex = clip ? '1' : '2'
      this.root.appendChild(el)
      layer = { el, clip }
      this.layers.set(key, layer)
    }
    // 裁剪区随布局/缩放变化时更新容器几何。
    if (clip) {
      const z = this.glyphZoom
      const s = layer.el.style
      s.left = `${clip.x * z}px`
      s.top = `${clip.y * z}px`
      s.width = `${clip.width * z}px`
      s.height = `${clip.height * z}px`
    }
    return layer.el
  }

  private sync(): void {
    const z = this.glyphZoom
    for (let i = 0; i < this.ops.length; i++) {
      const op = this.ops[i]
      let n = this.nodes[i]
      if (!n) {
        n = document.createElement('div')
        const st = n.style
        st.position = 'absolute'
        st.margin = '0'
        st.padding = '0'
        st.border = '0'
        st.whiteSpace = 'pre'
        st.textAlign = 'left'
        st.overflow = 'visible'
        this.nodes.push(n)
        this.nodeStyles.push({
          left: '', top: '', display: '', font: '', lineHeight: '', color: '', opacity: '', text: '',
        })
      }
      const layerEl = this.layerFor(op.clip)
      if (n.parentNode !== layerEl) layerEl.appendChild(n)
      const s = n.style
      const cs = this.nodeStyles[i]
      const left = (op.x - (op.clip?.x ?? 0)) * z
      const top = (op.yTop - (op.clip?.y ?? 0)) * z
      const leftPx = `${left}px`
      const topPx = `${top}px`
      const display = op.alpha > 0 ? 'block' : 'none'
      const font = this.fonts.stackSpec(op.fontSize * z, op.weight)
      const lineHeight = `${op.lineHeight * z}px`
      const opacity = op.alpha >= 1 ? '' : String(op.alpha)
      // 逐属性比较后再写 style:滚动时只有 left/top 变化,避免每帧重设字体/颜色触发大范围样式重算。
      if (cs.left !== leftPx) { s.left = leftPx; cs.left = leftPx }
      if (cs.top !== topPx) { s.top = topPx; cs.top = topPx }
      if (cs.display !== display) { s.display = display; cs.display = display }
      if (cs.font !== font) { s.font = font; cs.font = font }
      if (cs.lineHeight !== lineHeight) { s.lineHeight = lineHeight; cs.lineHeight = lineHeight }
      if (cs.color !== op.color) { s.color = op.color; cs.color = op.color }
      if (cs.opacity !== opacity) { s.opacity = opacity; cs.opacity = opacity }
      if (cs.text !== op.text) { n.textContent = op.text; cs.text = op.text }
    }
    for (let i = this.ops.length; i < this.nodes.length; i++) {
      const n = this.nodes[i]
      if (this.nodeStyles[i].display !== 'none') {
        n.style.display = 'none'
        this.nodeStyles[i].display = 'none'
      }
    }
    // 布局尺寸变化会产生新的裁剪层;回收本帧不再使用的旧层,避免层数随窗口缩放累积。
    const usedKeys = new Set<string>()
    for (const op of this.ops) usedKeys.add(op.clip ? clipKey(op.clip) : LAYER_CHROME)
    for (const [key, layer] of this.layers) {
      if (usedKeys.has(key)) continue
      layer.el.remove()
      this.layers.delete(key)
    }
  }
}

function clipKey(clip: DomTextClip): string {
  return `${clip.x}|${clip.y}|${clip.width}|${clip.height}`
}
