/**
 * 应用 UI 令牌与基础主题解析(纯函数,无 DOM)。
 *
 * 色板沿用 App.vue 的 --mo-* 令牌(纸白 light),sepia/dark 与阅读页
 * BUILTIN_THEMES 的 bg/text/muted 对齐;44px 触控基准 = --mo-tap。
 * 令牌是控件库唯一颜色来源:控件不得内嵌硬编码颜色。
 */

export type UiThemeName = 'light' | 'sepia' | 'dark'

/** RGB 三元组,0..255;透明度经 draw 的 alpha 参数单独传。 */
export type UiRgb = [number, number, number]

export interface UiTokens {
  theme: UiThemeName
  /** 页面/画廊纸底。 */
  paper: UiRgb
  /** 卡片/面板/页眉等次级面。 */
  paper2: UiRgb
  /** 主文字。 */
  ink: UiRgb
  /** 次级文字。 */
  ink2: UiRgb
  /** 弱化文字/占位。 */
  ink3: UiRgb
  /** 分隔线/描边。 */
  line: UiRgb
  /** 强调色(主按钮、选中页签、焦点环)。 */
  accent: UiRgb
  /** 强调色软底(选中页签底、hover)。 */
  accentSoft: UiRgb
  /** 错误前景。 */
  danger: UiRgb
  /** 错误软底(错误占位)。 */
  dangerSoft: UiRgb
  /** 触控目标最小边长(逻辑 px,--mo-tap 口径)。 */
  tap: number
  /** 间距刻度(逻辑 px)。 */
  spacing: { xs: number; sm: number; md: number; lg: number; xl: number }
  /** 圆角(逻辑 px)。 */
  radius: { sm: number; md: number; lg: number; pill: number }
  /** 字号(逻辑 px)。 */
  font: { xs: number; sm: number; md: number; lg: number; xl: number }
}

export const UI_THEME_NAMES: readonly UiThemeName[] = ['light', 'sepia', 'dark']

const BASE_SPACING = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const
const BASE_RADIUS = { sm: 4, md: 8, lg: 12, pill: 999 } as const
const BASE_FONT = { xs: 12, sm: 14, md: 16, lg: 20, xl: 24 } as const
const TAP = 44

function theme(
  name: UiThemeName,
  paper: UiRgb,
  paper2: UiRgb,
  ink: UiRgb,
  ink2: UiRgb,
  ink3: UiRgb,
  line: UiRgb,
  accent: UiRgb,
  accentSoft: UiRgb,
  danger: UiRgb,
  dangerSoft: UiRgb,
): UiTokens {
  return {
    theme: name,
    paper,
    paper2,
    ink,
    ink2,
    ink3,
    line,
    accent,
    accentSoft,
    danger,
    dangerSoft,
    tap: TAP,
    spacing: { ...BASE_SPACING },
    radius: { ...BASE_RADIUS },
    font: { ...BASE_FONT },
  }
}

/**
 * 三套基础主题的完整令牌映射。
 * light = App.vue --mo-* 纸白;sepia = 阅读米黄 #f1e5c9 系;dark = 阅读夜读 #131417 系。
 */
export const UI_THEMES: Record<UiThemeName, UiTokens> = {
  light: theme('light',
    [248, 245, 238], [255, 253, 247], [38, 35, 29], [111, 103, 89], [154, 146, 127],
    [231, 224, 209], [61, 107, 83], [233, 239, 233], [179, 66, 58], [246, 227, 224]),
  sepia: theme('sepia',
    [241, 229, 201], [247, 238, 215], [74, 59, 40], [114, 95, 63], [156, 138, 104],
    [216, 201, 165], [122, 92, 52], [236, 224, 194], [156, 74, 46], [238, 221, 208]),
  dark: theme('dark',
    [19, 20, 23], [28, 30, 35], [201, 196, 184], [143, 138, 126], [107, 103, 94],
    [42, 44, 50], [111, 161, 132], [36, 49, 42], [208, 135, 112], [51, 36, 31]),
}

export function isUiThemeName(value: unknown): value is UiThemeName {
  return value === 'light' || value === 'sepia' || value === 'dark'
}

/** 解析主题令牌;未知名字回落 light(与 resolveThemeColors 同口径)。 */
export function resolveUiTheme(name: string | undefined): UiTokens {
  return isUiThemeName(name) ? UI_THEMES[name] : UI_THEMES.light
}

/** #rrggbb / #rgb → RGB 0..255;非法输入抛错(令牌都应是合法 hex)。 */
export function hexToRgb(hex: string): UiRgb {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) throw new Error(`invalid hex color: ${hex}`)
  const v = parseInt(m[1], 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

export function rgbToHex(rgb: UiRgb): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`
}

/** 相对亮度(WCAG 2.x),用于对比度断言。 */
export function relativeLuminance(rgb: UiRgb): number {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG 对比度,1..21。 */
export function contrastRatio(a: UiRgb, b: UiRgb): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}