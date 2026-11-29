/**
 * 阅读细节：主题背景/强调色、划线样式、动画、进度条、亮度、中文排版与手势阈值。
 * 这里只放可测试的常量与纯函数，画布/滚动视图各自消费。
 */

export const THEME_BG_BLUR_MAX = 30
export const UNDERLINE_WIDTH_MAX = 10
export const UNDERLINE_OFFSET_MAX = 30
export const READER_BRIGHTNESS_MIN = 20
export const GESTURE_THRESHOLD_MIN = 30
export const GESTURE_THRESHOLD_MAX = 120

export type UnderlineStyleId = 'solid' | 'double' | 'dotted' | 'dashed' | 'wavy' | 'dash-dot' | 'long-dash'
export type ProgressMode = 'footer' | 'always' | 'hidden'
export type ChineseMode = 'off' | 'simplified' | 'traditional'

export const UNDERLINE_STYLES: { id: UnderlineStyleId; label: string }[] = [
  { id: 'solid', label: '实线' },
  { id: 'double', label: '双线' },
  { id: 'dotted', label: '点线' },
  { id: 'dashed', label: '虚线' },
  { id: 'wavy', label: '波浪' },
  { id: 'dash-dot', label: '点划线' },
  { id: 'long-dash', label: '长虚线' },
]
export const UNDERLINE_STYLE_IDS = UNDERLINE_STYLES.map((item) => item.id)

export const PROGRESS_MODES: { id: ProgressMode; label: string }[] = [
  { id: 'footer', label: '仅页脚' },
  { id: 'always', label: '常显' },
  { id: 'hidden', label: '隐藏' },
]
export const PROGRESS_MODE_IDS = PROGRESS_MODES.map((item) => item.id)

export const CHINESE_MODES: { id: ChineseMode; label: string }[] = [
  { id: 'off', label: '原文' },
  { id: 'simplified', label: '转简体' },
  { id: 'traditional', label: '转繁体' },
]
export const CHINESE_MODE_IDS = CHINESE_MODES.map((item) => item.id)

export const ANIMATION_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) return fallback
  return Math.min(max, Math.max(min, numeric))
}

export function normalizeUnderlineStyle(value: unknown): UnderlineStyleId {
  return UNDERLINE_STYLE_IDS.includes(value as UnderlineStyleId) ? (value as UnderlineStyleId) : 'solid'
}

export function normalizeProgressMode(value: unknown): ProgressMode {
  return PROGRESS_MODE_IDS.includes(value as ProgressMode) ? (value as ProgressMode) : 'footer'
}

export function normalizeChineseMode(value: unknown): ChineseMode {
  return CHINESE_MODE_IDS.includes(value as ChineseMode) ? (value as ChineseMode) : 'off'
}

export function normalizeAnimationSpeed(value: unknown): number {
  const numeric = Number(value)
  return ANIMATION_SPEEDS.includes(numeric as (typeof ANIMATION_SPEEDS)[number]) ? numeric : 1
}

/** 亮度遮罩透明度：100% 不遮，20% 最多遮 0.66，避免整页全黑。 */
export function brightnessOverlay(value: unknown): number {
  const brightness = clampNumber(value, READER_BRIGHTNESS_MIN, 100, 100)
  return Math.round(((100 - brightness) / 100) * 0.66 * 100) / 100
}

/** 手势距离阈值（px）：默认 60，范围 30–120。 */
export function normalizeGestureThreshold(value: unknown): number {
  return Math.round(clampNumber(value, GESTURE_THRESHOLD_MIN, GESTURE_THRESHOLD_MAX, 60))
}

function parseColor(value: string): [number, number, number, number] | null {
  const input = value.trim()
  const hex = /^#([0-9a-f]{3,8})$/i.exec(input)
  if (hex) {
    const raw = hex[1]
    if (raw.length === 3 || raw.length === 4) {
      const [r, g, b, a] = raw.split('').map((ch) => parseInt(ch + ch, 16))
      return [r, g, b, a === undefined ? 1 : a / 255]
    }
    if (raw.length === 6 || raw.length === 8) {
      const r = parseInt(raw.slice(0, 2), 16)
      const g = parseInt(raw.slice(2, 4), 16)
      const b = parseInt(raw.slice(4, 6), 16)
      const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1
      return [r, g, b, a]
    }
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/i.exec(input)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])]
  return null
}

function luminance([r, g, b]: [number, number, number, number]): number {
  const channel = (value: number) => {
    const v = value / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** 对比度（WCAG）：4.5 正常、3 大字。解析失败返回 null，不误报。 */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = parseColor(foreground)
  const bg = parseColor(background)
  if (!fg || !bg) return null
  const a = luminance(fg)
  const b = luminance(bg)
  const [light, dark] = a > b ? [a, b] : [b, a]
  return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100
}

export const LOW_CONTRAST_MESSAGE = '当前文字与背景对比度偏低，长时间阅读可能费力'

export function lowContrastWarning(foreground: string, background: string): string {
  const ratio = contrastRatio(foreground, background)
  return ratio !== null && ratio < 3 ? LOW_CONTRAST_MESSAGE : ''
}

/** 滚动视图的划线 CSS；点划线/长虚线用浏览器虚线近似，画布视图按 7 种原样绘制。 */
export function underlineCss(style: UnderlineStyleId, width: number, offset: number, color: string) {
  const thickness = clampNumber(width, 0, UNDERLINE_WIDTH_MAX, 2)
  const styleMap: Record<UnderlineStyleId, string> = {
    solid: 'solid',
    double: 'double',
    dotted: 'dotted',
    dashed: 'dashed',
    wavy: 'wavy',
    'dash-dot': 'dashed',
    'long-dash': 'dashed',
  }
  return {
    textDecorationLine: thickness > 0 ? 'underline' : 'none',
    textDecorationStyle: styleMap[style] ?? 'solid',
    textDecorationThickness: thickness > 0 ? `${thickness}px` : undefined,
    textDecorationColor: color,
    textUnderlineOffset: `${clampNumber(offset, 0, UNDERLINE_OFFSET_MAX, 3)}px`,
  }
}

/** 给颜色加透明度；背景图模式让正文底板半透明，图片仍可见。 */
export function withAlpha(color: string, alpha: number): string {
  const value = color.trim()
  const a = Math.min(1, Math.max(0, alpha))
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const raw = hex[1]
    const expand = raw.length === 3 ? raw.split('').map((ch) => ch + ch).join('') : raw
    const r = parseInt(expand.slice(0, 2), 16)
    const g = parseInt(expand.slice(2, 4), 16)
    const b = parseInt(expand.slice(4, 6), 16)
    return `rgba(${r},${g},${b},${a})`
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(value)
  if (rgb) return `rgba(${rgb[1]},${rgb[2]},${rgb[3]},${a})`
  return value
}
