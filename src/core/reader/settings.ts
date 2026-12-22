/**
 * 阅读设置：默认值、校验、全局与每书覆盖、预设补丁。
 *
 * 这里只有纯函数，不碰存储与界面；服务端、阅读页和设置面板共用同一份契约。
 * 设置分两层：全局设置（storage 的 global）与每书覆盖（read_configs 表，只存改过的字段）。
 */
import {
  DEFAULT_MENU_ITEMS,
  DEFAULT_TAP_ZONES,
  MENU_ITEMS,
  TOP_MENU_ITEMS,
  READER_PRESETS,
  sanitizeTapZones,
  type ReaderPreset,
} from './reader-config.js'
import { createCustomTheme, isKnownTheme, type CustomTheme } from './theme.js'
import { normalizeTxtTocRules, type TxtTocRule } from '../import/txt-rules.js'
import {
  CHINESE_MODE_IDS,
  PROGRESS_MODE_IDS,
  UNDERLINE_STYLE_IDS,
  brightnessOverlay,
  clampNumber as clampReaderNumber,
  normalizeAnimationSpeed,
  normalizeChineseMode,
  normalizeGestureThreshold,
  normalizeProgressMode,
  normalizeUnderlineStyle,
  type ChineseMode,
  type ProgressMode,
  type UnderlineStyleId,
} from './reader-details.js'
import {
  TTS_ENGINES,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  TTS_RATE_STEP,
  normalizeTtsHttpRules,
  type TtsEngine,
  type TtsHttpRule,
} from './tts.js'
import { COMIC_BRIGHTNESS_MAX, COMIC_BRIGHTNESS_MIN } from './comic-zoom.js'

export type ReaderAlign = 'left' | 'justify'

/** 阅读方式：连续滚动 / 段落间距加大；翻页动画已删除（#184）。旧值由 enumOr 回落迁移。 */
export type ReaderPageAnimation = 'scroll' | 'paragraph'

/** 书架皮肤：封面网格 / 简洁列表；只保存在全局层。 */
export type ShelfSkin = 'grid' | 'list'

/** 内置正文字型：黑体 / 宋体；自定义字体优先于它。 */
export type ReaderFontMode = 'sans' | 'serif'

export const READER_FONT_MODES: readonly ReaderFontMode[] = ['sans', 'serif']

export interface ReaderPadding {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ReaderReplaceRule {
  id: string
  pattern: string
  replacement: string
  regex: boolean
  enabled: boolean
  /** 作用域：正文、书名/章节标题，或两者。旧规则没有该字段时按正文。 */
  scope?: 'content' | 'title' | 'both'
}

/** 阅读页可用到的全部设置；全局层存全量，每书覆盖层只存子集。 */
export interface ReaderSettings {
  fontId: string
  fontFamily: string
  /** 未选自定义字体时使用的内置字型，默认黑体。 */
  fontMode: ReaderFontMode
  fontSize: number
  letterSpacing: number
  lineSpacing: number
  paragraphSpacing: number
  indent: number
  bold: boolean
  titleMode: number
  titleSize: number
  align: ReaderAlign
  compressPunctuation: boolean
  kinsoku: boolean
  theme: string
  customThemes: CustomTheme[]
  padding: ReaderPadding
  /** 页眉/页脚各 3 个槽位；0 表示空，其余对齐 TIP_MODES。 */
  headerSlots: number[]
  footerSlots: number[]
  /** 旧单槽字段保留，读取时用第一槽同步，兼容旧备份与旧阅读组件。 */
  headerMode: number
  footerMode: number
  /** 标题/封面字体独立于正文；空表示跟默认字体。 */
  titleFontId: string
  coverFontId: string
  showHeaderLine: boolean
  showFooterLine: boolean
  dualColumn: boolean
  inkMode: boolean
  /** 漫画亮度（%）；只影响漫画图片。 */
  comicBrightness: number
  /** 漫画对比度（%）；只影响漫画图片。 */
  comicContrast: number
  comicGrayscale: boolean
  /** 墨水屏：黑白高对比，避免彩色干扰。 */
  comicInkMode: boolean
  pageAnimation: ReaderPageAnimation
  tapZones: number[]
  menuItems: string[]
  topMenuItems: string[]
  /** 预设自带纸色 key；空表示不用预设配色。 */
  presetPalette: string
  autoPageSeconds: number
  ttsEngine: TtsEngine
  ttsVoice: string
  /** 选中的 HTTP 朗读规则 id；空表示还没选 */
  ttsHttpRuleId: string
  /** HTTP 朗读规则（含密钥）；只保存在全局层 */
  ttsHttpRules: TtsHttpRule[]
  ttsRate: number
  ttsContinuous: boolean
  /** TXT 目录正则规则；只保存在全局层，导入 TXT 时生效。 */
  txtTocRules: TxtTocRule[]
  replaceRules: ReaderReplaceRule[]
  /** 替换规则总开关；九宫格「替换开关」动作也改它。 */
  replaceEnabled: boolean
  themeBgImage: string
  themeBgBlur: number
  themeAccent: string
  nightThemeId: string
  autoNightTheme: boolean
  underlineStyle: UnderlineStyleId
  underlineWidth: number
  underlineOffset: number
  animationSpeed: number
  progressMode: ProgressMode
  readerBrightness: number
  chineseMode: ChineseMode
  showPinyin: boolean
  textShadow: boolean
  gestureThreshold: number
  /** 媒体缓存配额（字节）；只保存在全局层。 */
  mediaQuotaBytes: number
  /** 书架皮肤；只保存在全局层，默认封面网格。 */
  shelfSkin: ShelfSkin
}

/** 每书覆盖层可以改的字段；主题只存 id，自定义主题列表与媒体配额属于全局。 */
/** 背景图只收 http(s) 或 data:image，且限制大小，避免把任意串写进 CSS。 */
export function normalizeBgImage(value: unknown): string {
  if (typeof value !== 'string') return ''
  const input = value.trim()
  if (!input || input.length > 2_000_000) return ''
  if (/^https?:\/\//i.test(input)) return input
  if (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(input)) return input
  return ''
}

/** 强调色只接受十六进制，空串表示跟随正文色。 */
export function normalizeThemeColor(value: unknown): string {
  if (typeof value !== 'string') return ''
  const input = value.trim()
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(input) ? input : ''
}

export const BOOK_OVERRIDE_FIELDS = [
  'fontId', 'fontFamily', 'fontMode', 'fontSize', 'letterSpacing', 'lineSpacing',
  'paragraphSpacing', 'indent', 'bold', 'titleMode', 'titleSize', 'align',
  'compressPunctuation', 'kinsoku', 'theme', 'padding', 'headerSlots', 'footerSlots',
  'headerMode', 'footerMode', 'titleFontId', 'coverFontId',
  'showHeaderLine', 'showFooterLine', 'dualColumn', 'inkMode',
  'comicBrightness', 'comicContrast', 'comicGrayscale', 'comicInkMode', 'pageAnimation',
  'tapZones', 'menuItems', 'topMenuItems', 'presetPalette', 'autoPageSeconds',
  'ttsEngine', 'ttsVoice', 'ttsHttpRuleId', 'ttsRate',
  'ttsContinuous', 'replaceRules', 'replaceEnabled',
] as const satisfies readonly (keyof ReaderSettings)[]

export const READER_SETTING_FIELDS = [
  ...BOOK_OVERRIDE_FIELDS,
  // animationSpeed 已无界面入口，但保留在归一化白名单里，旧备份/旧进度仍按原规则读入
  'customThemes', 'ttsHttpRules', 'txtTocRules', 'mediaQuotaBytes', 'shelfSkin', 'themeBgImage', 'themeBgBlur', 'themeAccent', 'nightThemeId', 'autoNightTheme', 'underlineStyle', 'underlineWidth', 'underlineOffset', 'animationSpeed', 'progressMode', 'readerBrightness', 'chineseMode', 'showPinyin', 'textShadow', 'gestureThreshold',
] as const satisfies readonly (keyof ReaderSettings)[]

export type SettingsGroupKey = 'layout' | 'page' | 'operate' | 'speak' | 'replace'

export interface SettingsGroup {
  key: SettingsGroupKey
  label: string
  fields: readonly (keyof ReaderSettings)[]
}

/** 设置面板分区：顺序即面板里的展示顺序。 */
export const READER_SETTING_GROUPS: SettingsGroup[] = [
  {
    key: 'layout',
    label: '排版',
    fields: [
      'fontId', 'fontFamily', 'fontMode', 'titleFontId', 'coverFontId', 'fontSize',
      'letterSpacing', 'lineSpacing', 'paragraphSpacing', 'indent', 'bold',
      'titleMode', 'titleSize', 'align', 'compressPunctuation', 'kinsoku', 'presetPalette',
    ],
  },
  {
    key: 'page',
    label: '页面',
    fields: [
      'theme', 'customThemes', 'padding', 'headerSlots', 'footerSlots',
      'showHeaderLine', 'showFooterLine', 'dualColumn', 'inkMode',
      'comicBrightness', 'comicContrast', 'comicGrayscale', 'comicInkMode', 'pageAnimation',
      'themeBgImage', 'themeBgBlur', 'themeAccent', 'nightThemeId', 'autoNightTheme',
      'underlineStyle', 'underlineWidth', 'underlineOffset', 'progressMode',
      'readerBrightness', 'chineseMode', 'showPinyin', 'textShadow', 'gestureThreshold',
    ],
  },
  { key: 'operate', label: '操作', fields: ['tapZones', 'menuItems', 'topMenuItems', 'autoPageSeconds'] },
  {
    key: 'speak',
    label: '朗读',
    fields: ['ttsEngine', 'ttsVoice', 'ttsHttpRuleId', 'ttsRate', 'ttsContinuous'],
  },
  { key: 'replace', label: '替换', fields: ['replaceRules', 'replaceEnabled'] },
]

export const READER_ALIGNS: ReaderAlign[] = ['left', 'justify']

/** 只剩滚动与段落：旧值 none/cover/slide/simulate 读取时回落成 scroll。 */
export const READER_PAGE_ANIMATIONS: ReaderPageAnimation[] = ['scroll', 'paragraph']

export const SHELF_SKINS: ShelfSkin[] = ['grid', 'list']

/** 一套全新的默认设置；每次返回独立副本，调用方可放心修改。 */
export function defaultReaderSettings(): ReaderSettings {
  const fallbackPreset = READER_PRESETS[0]!
  return {
    fontId: '',
    fontFamily: '',
    fontMode: 'sans',
    fontSize: fallbackPreset.fontSize,
    letterSpacing: 0,
    lineSpacing: fallbackPreset.lineSpacing,
    paragraphSpacing: fallbackPreset.paragraphSpacing,
    indent: fallbackPreset.indent,
    bold: false,
    titleMode: 0,
    titleSize: 4,
    align: 'justify',
    compressPunctuation: true,
    kinsoku: true,
    theme: 'light',
    customThemes: [],
    padding: { ...fallbackPreset.padding },
    headerSlots: [0, 0, 0],
    footerSlots: [0, 0, 0],
    headerMode: 1,
    footerMode: 0,
    titleFontId: '',
    coverFontId: '',
    showHeaderLine: false,
    showFooterLine: true,
    dualColumn: false,
    inkMode: false,
    comicBrightness: 100,
    comicContrast: 100,
    comicGrayscale: false,
    comicInkMode: false,
    pageAnimation: 'scroll',
    tapZones: [...DEFAULT_TAP_ZONES],
    menuItems: [...DEFAULT_MENU_ITEMS],
    topMenuItems: TOP_MENU_ITEMS.map((item) => item.key),
    presetPalette: '',
    autoPageSeconds: 10,
    ttsEngine: 'system-default',
    ttsVoice: '',
    ttsHttpRuleId: '',
    ttsHttpRules: [],
    ttsRate: 1,
    ttsContinuous: true,
    txtTocRules: [],
    replaceRules: [],
    replaceEnabled: true,
    themeBgImage: '',
    themeBgBlur: 0,
    themeAccent: '',
    nightThemeId: 'dark',
    autoNightTheme: false,
    underlineStyle: 'solid',
    underlineWidth: 2,
    underlineOffset: 3,
    animationSpeed: 1,
    progressMode: 'footer',
    readerBrightness: 100,
    chineseMode: 'off',
    showPinyin: false,
    textShadow: false,
    gestureThreshold: 60,
    mediaQuotaBytes: 0,
    shelfSkin: 'grid',
  }
}

export function defaultGroupSettings(group: SettingsGroupKey): Partial<ReaderSettings> {
  const defaults = defaultReaderSettings()
  const fields = READER_SETTING_GROUPS.find((item) => item.key === group)?.fields ?? []
  const patch: Record<string, unknown> = {}
  for (const field of fields) {
    // 自定义主题是用户资产，不属于「恢复本节默认」的重置范围
    if (field === 'customThemes') continue
    ;(patch as Record<string, unknown>)[field] = (defaults as unknown as Record<string, unknown>)[field]
  }
  return patch as Partial<ReaderSettings>
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  const raw = numberOr(value, Number.NaN)
  if (!Number.isFinite(raw)) return fallback
  return Math.min(max, Math.max(min, Math.round(raw)))
}

const clampStep = (value: unknown, min: number, max: number, step: number, fallback: number): number => {
  const raw = numberOr(value, Number.NaN)
  if (!Number.isFinite(raw)) return fallback
  const bounded = Math.min(max, Math.max(min, raw))
  return Number((Math.round(bounded / step) * step).toFixed(2))
}

const stringOr = (value: unknown, fallback: string, maxLength: number): string =>
  typeof value === 'string' ? value.slice(0, maxLength) : fallback

const boolOr = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback

const enumOr = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback

const indentOr = (value: unknown, fallback: number): number => {
  const raw = numberOr(value, Number.NaN)
  if (!Number.isFinite(raw)) return fallback
  return raw >= 1 ? 2 : 0
}

const normalizePadding = (value: unknown, fallback: ReaderPadding): ReaderPadding => {
  const source = isPlainObject(value) ? value : {}
  return {
    left: clampInt(source.left, 8, 48, fallback.left),
    top: clampInt(source.top, 0, 32, fallback.top),
    right: clampInt(source.right, 8, 48, fallback.right),
    bottom: clampInt(source.bottom, 0, 32, fallback.bottom),
  }
}

const normalizeTapZones = (value: unknown, fallback: number[]): number[] => {
  if (!Array.isArray(value) || value.length !== 9) return [...fallback]
  return value.map((zone, index) =>
    typeof zone === 'number' && Number.isInteger(zone)
      ? Math.min(13, Math.max(-1, zone))
      : fallback[index]!,
  )
}

const MENU_KEYS: Set<string> = new Set(MENU_ITEMS.map((item) => item.key))
const TOP_MENU_KEYS: Set<string> = new Set(TOP_MENU_ITEMS.map((item) => item.key))

const normalizeMenuItems = (value: unknown, fallback: string[], keys: Set<string> = MENU_KEYS): string[] => {
  if (!Array.isArray(value)) return [...fallback]
  const known: string[] = []
  for (const item of value) {
    if (typeof item === 'string' && keys.has(item) && !known.includes(item)) known.push(item)
  }
  return known.length > 0 ? known : [...fallback]
}

/**
 * 三槽页眉/页脚：越界回 0；旧配置只有单槽时放进第一槽。
 * 4（页码）与 6（页码/总页）随分页路径删除，旧备份里的值回落为 0。
 */
/**
 * 旧版默认在正文顶上放章名 + 画一条页眉线（headerSlots [1,0,0] + 页眉开）。
 * 原样没改过的配置跟着新默认走（#188：顶端不要页头页眉），改过的不动。
 */
const isLegacyDefaultHeader = (slots: unknown, showLine: unknown): boolean =>
  Array.isArray(slots) &&
  slots.length === 3 &&
  slots.every((value, index) => clampInt(value, 0, 11, 0) === [1, 0, 0][index]) &&
  showLine !== false

const normalizeTipSlots = (value: unknown, legacy: unknown, fallback: number[]): number[] => {
  const source = Array.isArray(value) ? value : [typeof legacy === 'number' ? legacy : fallback[0], 0, 0]
  return Array.from({ length: 3 }, (_, index) => {
    const code = clampInt(source[index], 0, 11, 0)
    return code === 4 || code === 6 ? 0 : code
  })
}

const normalizeReplaceRules = (value: unknown): ReaderReplaceRule[] => {
  if (!Array.isArray(value)) return []
  const rules: ReaderReplaceRule[] = []
  for (const item of value.slice(0, 500)) {
    if (!isPlainObject(item)) continue
    const id = typeof item.id === 'string' ? item.id : ''
    if (!id) continue
    rules.push({
      id,
      pattern: typeof item.pattern === 'string' ? item.pattern : '',
      replacement: typeof item.replacement === 'string' ? item.replacement : '',
      regex: boolOr(item.regex, false),
      enabled: boolOr(item.enabled, true),
      scope: item.scope === 'title' || item.scope === 'both' ? item.scope : 'content',
    })
  }
  return rules
}

const normalizeCustomThemeList = (value: unknown): CustomTheme[] => {
  if (!Array.isArray(value)) return []
  const themes: CustomTheme[] = []
  const ids = new Set<string>()
  for (const item of value.slice(0, 100)) {
    if (!isPlainObject(item)) continue
    try {
      const theme = createCustomTheme(
        { name: item.name, bg: item.bg, text: item.text, muted: item.muted, line: item.line },
        { id: item.id, createdAt: item.createdAt },
      )
      if (ids.has(theme.id)) continue
      ids.add(theme.id)
      themes.push(theme)
    } catch {
      // 单个坏主题跳过，不让整份设置失效
    }
  }
  return themes
}

const withUnknownFields = <T extends object>(
  known: T,
  source: Record<string, unknown>,
  knownKeys: readonly string[],
): T => {
  const extra: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    if (!knownKeys.includes(key)) extra[key] = value
  }
  return Object.assign({}, known, extra) as T
}

export interface NormalizeReaderSettingsOptions {
  /** 额外认可的主题 id；内置主题与 system 始终认可。 */
  knownThemeIds?: readonly string[]
}

/** 把任意来源的设置归一成完整契约：缺的补默认、越界钳制、坏值回落，未知字段保留。 */
export function normalizeReaderSettings(
  input: unknown,
  options: NormalizeReaderSettingsOptions = {},
): ReaderSettings {
  const source = isPlainObject(input) ? input : {}
  const defaults = defaultReaderSettings()
  const customThemes = normalizeCustomThemeList(source.customThemes)
  const themeAllowed = (id: string): boolean =>
    options.knownThemeIds?.includes(id) === true || isKnownTheme(id, customThemes)
  const requestedTheme = stringOr(source.theme, defaults.theme, 80)
  const settings: ReaderSettings = {
    fontId: stringOr(source.fontId, defaults.fontId, 80),
    fontFamily: stringOr(source.fontFamily, defaults.fontFamily, 200),
    fontMode: enumOr(source.fontMode, READER_FONT_MODES, defaults.fontMode),
    fontSize: clampInt(source.fontSize, 12, 48, defaults.fontSize),
    letterSpacing: clampStep(source.letterSpacing, 0, 4, 0.5, defaults.letterSpacing),
    lineSpacing: clampStep(source.lineSpacing, 1.2, 2.6, 0.1, defaults.lineSpacing),
    paragraphSpacing: clampInt(source.paragraphSpacing, 0, 24, defaults.paragraphSpacing),
    indent: indentOr(source.indent, defaults.indent),
    bold: boolOr(source.bold, defaults.bold),
    titleMode: clampInt(source.titleMode, 0, 3, defaults.titleMode),
    titleSize: clampInt(source.titleSize, 0, 8, defaults.titleSize),
    align: enumOr(source.align, READER_ALIGNS, defaults.align),
    compressPunctuation: boolOr(source.compressPunctuation, defaults.compressPunctuation),
    kinsoku: boolOr(source.kinsoku, defaults.kinsoku),
    theme: themeAllowed(requestedTheme) ? requestedTheme : defaults.theme,
    customThemes,
    padding: normalizePadding(source.padding, defaults.padding),
    headerSlots: isLegacyDefaultHeader(source.headerSlots, source.showHeaderLine)
      ? [0, 0, 0]
      : normalizeTipSlots(source.headerSlots, source.headerMode, defaults.headerSlots),
    footerSlots: normalizeTipSlots(source.footerSlots, source.footerMode, defaults.footerSlots),
    headerMode: normalizeTipSlots(source.headerSlots, source.headerMode, defaults.headerSlots)[0]!,
    footerMode: normalizeTipSlots(source.footerSlots, source.footerMode, defaults.footerSlots)[0]!,
    titleFontId: stringOr(source.titleFontId, defaults.titleFontId, 80),
    coverFontId: stringOr(source.coverFontId, defaults.coverFontId, 80),
    showHeaderLine: isLegacyDefaultHeader(source.headerSlots, source.showHeaderLine)
      ? false
      : boolOr(source.showHeaderLine, defaults.showHeaderLine),
    showFooterLine: boolOr(source.showFooterLine, defaults.showFooterLine),
    dualColumn: boolOr(source.dualColumn, defaults.dualColumn),
    inkMode: boolOr(source.inkMode, defaults.inkMode),
    comicBrightness: clampInt(
      source.comicBrightness,
      COMIC_BRIGHTNESS_MIN,
      COMIC_BRIGHTNESS_MAX,
      defaults.comicBrightness,
    ),
    comicContrast: clampInt(
      source.comicContrast,
      COMIC_BRIGHTNESS_MIN,
      COMIC_BRIGHTNESS_MAX,
      defaults.comicContrast,
    ),
    comicGrayscale: boolOr(source.comicGrayscale, defaults.comicGrayscale),
    comicInkMode: boolOr(source.comicInkMode, defaults.comicInkMode),
    pageAnimation: enumOr(source.pageAnimation, READER_PAGE_ANIMATIONS, defaults.pageAnimation),
    tapZones: normalizeTapZones(source.tapZones, defaults.tapZones),
    menuItems: normalizeMenuItems(source.menuItems, defaults.menuItems),
    topMenuItems: normalizeMenuItems(source.topMenuItems, defaults.topMenuItems, TOP_MENU_KEYS),
    presetPalette: stringOr(source.presetPalette, defaults.presetPalette, 40),
    autoPageSeconds: clampInt(source.autoPageSeconds, 1, 60, defaults.autoPageSeconds),
    ttsEngine: enumOr(source.ttsEngine, TTS_ENGINES, defaults.ttsEngine),
    ttsVoice: stringOr(source.ttsVoice, defaults.ttsVoice, 400),
    ttsHttpRuleId: stringOr(source.ttsHttpRuleId, defaults.ttsHttpRuleId, 40),
    ttsHttpRules: normalizeTtsHttpRules(source.ttsHttpRules),
    ttsRate: clampStep(source.ttsRate, TTS_RATE_MIN, TTS_RATE_MAX, TTS_RATE_STEP, defaults.ttsRate),
    ttsContinuous: boolOr(source.ttsContinuous, defaults.ttsContinuous),
    txtTocRules: normalizeTxtTocRules(source.txtTocRules),
    replaceRules: normalizeReplaceRules(source.replaceRules),
    replaceEnabled: boolOr(source.replaceEnabled, defaults.replaceEnabled),
    themeBgImage: normalizeBgImage(source.themeBgImage),
    themeBgBlur: clampReaderNumber(source.themeBgBlur, 0, 30, defaults.themeBgBlur),
    themeAccent: normalizeThemeColor(source.themeAccent),
    nightThemeId: stringOr(source.nightThemeId, defaults.nightThemeId, 80),
    autoNightTheme: boolOr(source.autoNightTheme, defaults.autoNightTheme),
    underlineStyle: normalizeUnderlineStyle(source.underlineStyle),
    underlineWidth: clampReaderNumber(source.underlineWidth, 0, 10, defaults.underlineWidth),
    underlineOffset: clampReaderNumber(source.underlineOffset, 0, 30, defaults.underlineOffset),
    animationSpeed: normalizeAnimationSpeed(source.animationSpeed),
    progressMode: normalizeProgressMode(source.progressMode),
    readerBrightness: Math.round(clampReaderNumber(source.readerBrightness, 20, 100, defaults.readerBrightness)),
    chineseMode: normalizeChineseMode(source.chineseMode),
    showPinyin: boolOr(source.showPinyin, defaults.showPinyin),
    textShadow: boolOr(source.textShadow, defaults.textShadow),
    gestureThreshold: normalizeGestureThreshold(source.gestureThreshold),
    mediaQuotaBytes: clampInt(source.mediaQuotaBytes, 0, Number.MAX_SAFE_INTEGER, defaults.mediaQuotaBytes),
    shelfSkin: enumOr(source.shelfSkin, SHELF_SKINS, defaults.shelfSkin),
  }
  return withUnknownFields(settings, source, READER_SETTING_FIELDS)
}

const STRING_SETTING_FIELDS = [
  'fontId', 'fontFamily', 'titleFontId', 'coverFontId', 'theme', 'ttsVoice', 'ttsHttpRuleId', 'presetPalette',
  // #204a 夜间主题 id:与全量归一一致(stringOr,不校验主题表存在性),坏类型不覆盖旧值。
  'nightThemeId',
]
const BOOLEAN_SETTING_FIELDS = [
  'bold', 'compressPunctuation', 'kinsoku', 'showHeaderLine', 'showFooterLine',
  'dualColumn', 'inkMode', 'comicGrayscale', 'comicInkMode', 'ttsContinuous', 'replaceEnabled',
  // #204a 拼音注音/文字阴影/自动夜间主题:布尔开关,补进白名单后补丁可保存。
  'showPinyin', 'textShadow', 'autoNightTheme',
]
const NUMBER_SETTING_FIELDS = [
  'fontSize', 'letterSpacing', 'lineSpacing', 'paragraphSpacing', 'indent', 'titleMode',
  'titleSize', 'headerMode', 'footerMode', 'autoPageSeconds', 'ttsRate', 'mediaQuotaBytes',
  'comicBrightness', 'comicContrast', 'readerBrightness',
  // #204a 背景模糊/划线宽高偏移/动画速度/手势阈值:数值字段,补进白名单后补丁可保存。
  'themeBgBlur', 'underlineWidth', 'underlineOffset', 'animationSpeed', 'gestureThreshold',
]
const ENUM_SETTING_FIELDS: Record<string, readonly string[]> = {
  align: READER_ALIGNS,
  fontMode: READER_FONT_MODES,
  pageAnimation: READER_PAGE_ANIMATIONS,
  shelfSkin: SHELF_SKINS,
  ttsEngine: TTS_ENGINES,
}

/** 校验 patch 里某个字段是否可归一；不可归一的字段直接不写，避免坏值覆盖旧值。 */
const canNormalizePatchField = (
  key: string,
  value: unknown,
  customThemeIds: ReadonlySet<string>,
): boolean => {
  if (STRING_SETTING_FIELDS.includes(key)) {
    if (key !== 'theme') return typeof value === 'string'
    return typeof value === 'string' && (isKnownTheme(value, []) || customThemeIds.has(value))
  }
  if (BOOLEAN_SETTING_FIELDS.includes(key)) return typeof value === 'boolean'
  if (NUMBER_SETTING_FIELDS.includes(key)) return typeof value === 'number' && Number.isFinite(value)
  if (key in ENUM_SETTING_FIELDS) {
    return typeof value === 'string' && (ENUM_SETTING_FIELDS[key] as readonly string[]).includes(value)
  }
  if (key === 'padding') return isPlainObject(value)
  // 九宫格只接受本切片支持的动作；隐藏动作与越界值一律不写入，旧值保留。
  if (key === 'tapZones') return Array.isArray(value) && value.length === 9 && !sanitizeTapZones(value).changed
  if (key === 'menuItems') {
    return Array.isArray(value) && value.some((item) => typeof item === 'string' && MENU_KEYS.has(item))
  }
  if (key === 'topMenuItems') {
    return Array.isArray(value) && value.some((item) => typeof item === 'string' && TOP_MENU_KEYS.has(item))
  }
  if (key === 'headerSlots' || key === 'footerSlots') {
    return Array.isArray(value) && value.length === 3
  }
  if (key === 'replaceRules' || key === 'customThemes') return Array.isArray(value)
  if (key === 'themeBgImage') return typeof value === 'string' && value.length <= 2_000_000
  if (key === 'themeAccent') return typeof value === 'string' && (value === '' || /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value))
  if (key === 'underlineStyle') return UNDERLINE_STYLE_IDS.includes(value as UnderlineStyleId)
  if (key === 'progressMode') return PROGRESS_MODE_IDS.includes(value as ProgressMode)
  if (key === 'chineseMode') return CHINESE_MODE_IDS.includes(value as ChineseMode)
  if (key === 'ttsHttpRules') return Array.isArray(value)
  if (key === 'txtTocRules') return Array.isArray(value)
  return false
}

/**
 * 只归一 patch 里出现、且值可用的字段；用于保存，避免把未提交的字段一起写回，
 * 也避免一个坏值把已有设置改成默认值。
 */
export function normalizeReaderSettingsPatch(
  input: unknown,
  options: NormalizeReaderSettingsOptions = {},
): Partial<ReaderSettings> {
  const source = isPlainObject(input) ? input : {}
  const full = normalizeReaderSettings(source, options)
  const customThemeIds = new Set(
    (options.knownThemeIds ?? []).concat(normalizeCustomThemeList(source.customThemes).map((theme) => theme.id)),
  )
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    if (!(READER_SETTING_FIELDS as readonly string[]).includes(key)) {
      patch[key] = value
      continue
    }
    if (!canNormalizePatchField(key, value, customThemeIds)) continue
    patch[key] =
      key === 'theme'
        ? value
        : (full as unknown as Record<string, unknown>)[key]
  }
  return patch as Partial<ReaderSettings>
}

const BOOK_RECORD_META = new Set(['id', 'bookId', 'createdAt', 'updatedAt'])

/** 读取每书覆盖记录：去掉记录元信息，只留改过的字段和未知字段。 */
export function normalizeBookOverrides(
  record: unknown,
  options: NormalizeReaderSettingsOptions = {},
): Partial<ReaderSettings> {
  const source = isPlainObject(record) ? record : {}
  const patchSource: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    if (!BOOK_RECORD_META.has(key)) patchSource[key] = value
  }
  const patch = normalizeReaderSettingsPatch(patchSource, options)
  // 旧覆盖记录里的九宫格可能含已隐藏动作：读取时收敛为「无动作」，避免意外翻页。
  if (Array.isArray(patchSource.tapZones) && patchSource.tapZones.length === 9) {
    patch.tapZones = sanitizeTapZones(patchSource.tapZones).zones
  }
  // 自定义主题列表、朗读/TXT 规则、媒体配额与书架皮肤只存在全局层，旧覆盖记录里出现的也丢弃
  delete (patch as Record<string, unknown>).customThemes
  delete (patch as Record<string, unknown>).ttsHttpRules
  delete (patch as Record<string, unknown>).txtTocRules
  delete (patch as Record<string, unknown>).mediaQuotaBytes
  delete (patch as Record<string, unknown>).shelfSkin
  return patch
}

export function hasBookOverrides(record: unknown): boolean {
  return Object.keys(normalizeBookOverrides(record)).length > 0
}

export function mergeReaderSettings(globalInput: unknown, overridesInput: unknown): ReaderSettings {
  const base = normalizeReaderSettings(globalInput)
  const overrides = normalizeBookOverrides(overridesInput, {
    knownThemeIds: base.customThemes.map((theme) => theme.id),
  })
  const result: ReaderSettings = { ...base, padding: { ...base.padding } }
  for (const [key, value] of Object.entries(overrides)) {
    if (key === 'padding') {
      result.padding = normalizePadding(value, base.padding)
      continue
    }
    ;(result as unknown as Record<string, unknown>)[key] = value
  }
  return result
}

const deepEqual = (left: unknown, right: unknown): boolean => {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => deepEqual(item, right[index]))
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    return leftKeys.length === rightKeys.length && leftKeys.every((key) => deepEqual(left[key], right[key]))
  }
  return false
}

/** 逐字段比较两组设置，返回变化的字段；用于“本书只写改动字段”。 */
export function diffReaderSettings(
  previous: unknown,
  next: unknown,
): Partial<ReaderSettings> {
  const before = normalizeReaderSettings(previous)
  const after = normalizeReaderSettings(next)
  const patch: Partial<ReaderSettings> = {}
  for (const field of READER_SETTING_FIELDS) {
    if (!deepEqual(before[field], after[field])) {
      ;(patch as unknown as Record<string, unknown>)[field] = after[field]
    }
  }
  return patch
}

/** 预设只写排版与页面字段，不改点击区、底栏、朗读和替换。 */
export function presetSettingsPatch(preset: ReaderPreset): Partial<ReaderSettings> {
  return {
    fontSize: preset.fontSize,
    lineSpacing: preset.lineSpacing,
    paragraphSpacing: preset.paragraphSpacing,
    indent: preset.indent,
    padding: { ...preset.padding },
    presetPalette: preset.key,
  }
}

export function settingsGroup(key: SettingsGroupKey): SettingsGroup | undefined {
  return READER_SETTING_GROUPS.find((group) => group.key === key)
}

export { MENU_ITEMS, READER_PRESETS }
export type { ReaderPreset }
