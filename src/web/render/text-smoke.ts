// #197 文字排版/命中/重排引擎的最小验收场景(测试专用入口:经 build:text 独立打包为
// dist/client/text-smoke.js,不进产品包;产品侧只复用 src/web/render 渲染底座)。
// 由 test/e2e/run.mjs 的 text-* 用例经 window.__TEXTSMOKE__ 测试 API 驱动。
// 可见文字只有 WebGL2 纹理 quad(Canvas2D 仅离屏测量/光栅化),无 WebGL2 时渲染器
// 出自支持面错误页,与 #196 同口径。

import { createRenderer } from './index'
import { TextScene } from './text-scene'
import type { TextSceneConfig, TextThemeConfig } from './text-scene'

const MULTILANG_TITLE = '山海经拾零'

const PINYIN_MAP = new Map<string, string>([
  ['中', 'zhōng'],
  ['文', 'wén'],
  ['国', 'guó'],
  ['学', 'xué'],
  ['重', 'chóng'],
  ['排', 'pái'],
  ['字', 'zì'],
  ['形', 'xíng'],
  ['图', 'tú'],
  ['集', 'jí'],
])

const MULTILANG_TEXT = [
  '拼音篇:中文方块字,hello world 12345!',
  '简繁同堂:国学院体与國學院體,说说话与說說話。',
  '标点样本:他说:"走吧!"——然后离开了……,真的吗?;是的。《山海经》与「诗经」、『左传』,圆括号 (), 方括号 [], 花括号 {} 俱在。',
  'emoji:🌏📖✨🚀😀',
  '重排重锚:命中、选区、句段与字形图集,纹理上传与上下文恢复。',
].join('\n\n')

const THEME_DAY: TextThemeConfig = { paper: [247, 241, 227, 255], text: [42, 36, 30, 255] }
const THEME_NIGHT: TextThemeConfig = { paper: [24, 26, 31, 255], text: [214, 210, 200, 255] }

const BASE_CONFIG: TextSceneConfig = {
  text: MULTILANG_TEXT,
  title: MULTILANG_TITLE,
  titleMode: 0,
  fontSize: 22,
  lineHeight: 34,
  paragraphSpacing: 14,
  width: 560,
  theme: THEME_DAY,
  pinyinMap: PINYIN_MAP,
  marginX: 32,
}

/** 滚动性能采样文本:300 段 CJK+拉丁混排(约 300 行,版心内一行一段)。 */
function longText(): string {
  const cjk = '山川水火风雷草木鸟兽虫鱼天地玄黄宇宙洪荒寒暑往来秋收冬藏闰余成岁律吕调阳云腾致雨露结为霜金生丽水玉出昆冈'
  const latin = [
    'the', 'quick', 'brown', 'fox', 'jumps', 'over', 'lazy', 'dog',
    'webgl', 'glyph', 'atlas', 'scroll', 'perf', 'text', 'layout',
  ]
  const paras: string[] = []
  for (let i = 0; i < 300; i++) {
    let body = ''
    for (let j = 0; j < 10; j++) body += cjk[(i * 7 + j * 13) % cjk.length]
    for (let j = 0; j < 4; j++) body += ' ' + latin[(i + j * 3) % latin.length]
    body += '。'
    if (i % 10 === 0) body += '✨'
    paras.push(`第${i + 1}段 ${body}`)
  }
  return paras.join('\n\n')
}

// ---------- 场景与渲染器 ----------
const hostOrNull = document.getElementById('text-host')
if (!hostOrNull) throw new Error('#text-host 缺失:text-smoke.html 结构不对')
const host: HTMLElement = hostOrNull

let ready = false
const scene = new TextScene({ ...BASE_CONFIG })
const renderer = createRenderer({
  clearColor: [15, 18, 23, 255],
  preserveDrawingBuffer: true, // 验收任意时刻 readPixels
  onFirstFrame: () => {
    ready = true
  },
})
renderer.setScene(scene)
renderer.mount(host)

// ---------- 性能采样(longtask + rAF 帧间隔) ----------
let perfT0 = 0
const longtasks: Array<{ startTime: number; duration: number }> = []
if (typeof PerformanceObserver !== 'undefined') {
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        longtasks.push({ startTime: e.startTime, duration: e.duration })
      }
      if (longtasks.length > 500) longtasks.splice(0, longtasks.length - 500)
    })
    po.observe({ entryTypes: ['longtask'] })
  } catch {
    /* 引擎不支持 longtask:采样退化为仅帧间隔 */
  }
}

function perfRead(warmupMs: number): {
  frames: number
  durationMs: number
  p50: number
  p95: number
  max: number
  longtasks: number
  maxLongtask: number
} {
  const rec = scene.frameRecorder ?? []
  const from = perfT0 + warmupMs
  const now = performance.now()
  const intervals: number[] = []
  for (let i = 1; i < rec.length; i++) {
    if (rec[i].t < from || rec[i - 1].t < perfT0) continue
    intervals.push(rec[i].t - rec[i - 1].t)
  }
  intervals.sort((a, b) => a - b)
  const q = (p: number): number =>
    intervals.length === 0 ? 0 : intervals[Math.min(intervals.length - 1, Math.floor(p * intervals.length))]
  const lt = longtasks.filter((e) => e.startTime >= from && e.startTime <= now)
  return {
    frames: intervals.length,
    durationMs: now - from,
    p50: q(0.5),
    p95: q(0.95),
    max: intervals.length === 0 ? 0 : intervals[intervals.length - 1],
    longtasks: lt.length,
    maxLongtask: lt.reduce((m, e) => Math.max(m, e.duration), 0),
  }
}

function countPinyin(): number {
  const layout = scene.getLayout()
  if (!layout) return 0
  let n = 0
  for (const line of layout.lines) for (const c of line.clusters) if (c.pinyin) n++
  return n
}

// ---------- 测试 API ----------
const textSmokeApi = {
  get ready(): boolean {
    return ready
  },
  state() {
    const rs = renderer.state()
    const b = scene.getBuild()
    const layout = scene.getLayout()
    const cfg = scene.getConfig()
    return {
      status: rs.status,
      webgl2: rs.webgl2,
      glLost: rs.glLost,
      contextGeneration: rs.contextGeneration,
      dpr: rs.dpr,
      frameCount: rs.frameCount,
      canvasWidth: rs.canvasWidth,
      canvasHeight: rs.canvasHeight,
      errorReason: rs.errorReason,
      textureStats: renderer.textureCache.stats(),
      missingGlyphs: b?.missingGlyphs ?? 0,
      missingClusters: b ? [...b.missingClusters] : [],
      glyphCount: b?.glyphCount ?? 0,
      atlasKey: b?.key ?? null,
      atlasWidth: b?.width ?? 0,
      atlasHeight: b?.height ?? 0,
      lineCount: layout?.lines.length ?? 0,
      paragraphCount: layout?.paragraphs.length ?? 0,
      pinyinCount: countPinyin(),
      attribution: b ? Object.fromEntries(b.attribution) : {},
      customFontLoaded: scene.getFonts().isCustomLoaded(cfg.customFontFamily ?? ''),
      layoutWidth: layout?.width ?? 0,
      layoutHeight: layout?.height ?? 0,
      fontSize: cfg.fontSize,
      lineHeight: cfg.lineHeight,
      paragraphSpacing: cfg.paragraphSpacing,
      width: cfg.width,
      theme: { paper: [...cfg.theme.paper], text: [...cfg.theme.text] },
      scrollY: scene.scrollYValue(),
      scrolling: scene.isScrolling(),
    }
  },
  async loadCustomFont(family: string, url: string): Promise<boolean> {
    return scene.loadCustomFont(family, url)
  },
  fontsCheck(family: string, text: string): boolean {
    try {
      return document.fonts.check(`400 20px "${family}"`, text)
    } catch {
      return false
    }
  },
  applyConfig(partial: Record<string, unknown>): void {
    scene.applyConfig(partial as Partial<TextSceneConfig>)
  },
  setTheme(preset: 'day' | 'night'): void {
    scene.applyConfig({ theme: preset === 'night' ? THEME_NIGHT : THEME_DAY })
  },
  loadLongText(): void {
    scene.applyConfig({ text: longText(), title: '', titleMode: 2 })
  },
  startScroll(): void {
    scene.startScroll()
  },
  stopScroll(): void {
    scene.stopScroll()
  },
  perf: {
    start(): void {
      perfT0 = performance.now()
      scene.frameRecorder = []
    },
    read(warmupMs: number) {
      return perfRead(warmupMs)
    },
  },
  samplePixel(x: number, y: number): number[] | null {
    const gl = renderer.getGL()
    if (!gl || gl.isContextLost()) return null
    const dpr = window.devicePixelRatio || 1
    const px = Math.max(0, Math.min(gl.drawingBufferWidth - 1, Math.round(x * dpr)))
    const py = Math.max(0, Math.min(gl.drawingBufferHeight - 1, gl.drawingBufferHeight - 1 - Math.round(y * dpr)))
    const buf = new Uint8Array(4)
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    return Array.from(buf)
  },
  /** 全画布墨迹统计(整缓冲 readPixels):非纸色像素计数 + 版心带内外分布。真实可见性证据。 */
  inkStats(): {
    total: number
    inColumn: number
    outColumn: number
    columnX0: number
    columnX1: number
    width: number
    height: number
  } | null {
    const gl = renderer.getGL()
    if (!gl || gl.isContextLost()) return null
    const w = gl.drawingBufferWidth
    const h = gl.drawingBufferHeight
    const buf = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    const cfg = scene.getConfig()
    const layout = scene.getLayout()
    const marginX = cfg.marginX ?? 24
    const originX = Math.max(marginX, (w / (window.devicePixelRatio || 1) - (layout?.width ?? cfg.width)) / 2) * (window.devicePixelRatio || 1)
    const originX1 = originX + (layout?.width ?? cfg.width) * (window.devicePixelRatio || 1)
    const paper = cfg.theme.paper
    let total = 0
    let inColumn = 0
    let outColumn = 0
    for (let i = 0; i < w * h; i++) {
      const r = buf[i * 4]
      const g = buf[i * 4 + 1]
      const b = buf[i * 4 + 2]
      if (Math.abs(r - paper[0]) <= 12 && Math.abs(g - paper[1]) <= 12 && Math.abs(b - paper[2]) <= 12) continue
      total++
      const x = i % w
      if (x >= originX && x < originX1) inColumn++
      else outColumn++
    }
    return { total, inColumn, outColumn, columnX0: originX, columnX1: originX1, width: w, height: h }
  },
  /** 离屏图集导出(data URL):诊断用,人眼/脚本可直接看图集内容。 */
  atlasDataURL(): string | null {
    const b = scene.getBuild()
    return b ? b.canvas.toDataURL('image/png') : null
  },
  /** 某行的簇位置(诊断用):簇字素 + x + 宽 + 是否拼音。 */
  debugClusters(lineIndex: number): Array<{ text: string; x: number; width: number; pinyin: string | null }> | null {
    const layout = scene.getLayout()
    if (!layout || !layout.lines[lineIndex]) return null
    return layout.lines[lineIndex].clusters.map((c) => ({
      text: c.text,
      x: c.x,
      width: c.width,
      pinyin: c.pinyin ? c.pinyin.text : null,
    }))
  },
  requestFrame(): void {
    renderer.requestFrame()
  },
  setHostSize(w: number, h: number): void {
    host.style.width = `${w}px`
    host.style.height = `${h}px`
  },
  destroy(): void {
    renderer.destroy()
  },
}

declare global {
  interface Window {
    __TEXTSMOKE__: typeof textSmokeApi
  }
}

window.__TEXTSMOKE__ = textSmokeApi
