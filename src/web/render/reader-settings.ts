/**
 * reader-settings.ts —— #201b1 阅读设置面板(排版组)与全局/本书持久化。
 *
 * 无 Vue/React:面板是纯状态机 + GPU 绘制(共享 WebGL2 原语 / UiTextRenderer /
 * UiTokens)+ 语义节点(settings-* 经 shell.registry 注册)。宿主 ReaderShell
 * 负责把输入转发进来;面板打开时背景 ReaderScene 不接收任何输入。
 *
 * 持久化走宿主注入的 ReaderSettingsCall(与 src/server/service.ts 的
 * getSettings/saveSettings/resetBookSettings/resetSettingsGroup 契约一致);
 * 本文件只做归一/差异/合并,不直接碰存储。
 */

import type { RGBA, SceneEnv } from './types'
import type { SemanticNode, SemanticRect } from './ui-semantic'
import type { UiTextRenderer } from './ui-text'
import type { UiRgb, UiTokens } from './ui-tokens'
import {
  diffReaderSettings,
  normalizeBookOverrides,
  normalizeReaderSettings,
  normalizeReaderSettingsPatch,
  presetSettingsPatch,
  READER_PRESETS,
} from '../../core/reader/settings'
import type { ReaderAlign, ReaderFontMode, ReaderPreset, ReaderReplaceRule, ReaderSettings, SettingsGroupKey } from '../../core/reader/settings'
import { TTS_ENGINES, TTS_ENGINE_LABELS, TTS_RATE_MAX, TTS_RATE_MIN, TTS_RATE_STEP } from '../../core/reader/tts'
import type { TtsEngine } from '../../core/reader/tts'
import { BUILTIN_THEME_NAMES, BUILTIN_THEMES, resolveThemeColors } from '../../core/reader/theme'
import type { CustomTheme } from '../../core/reader/theme'
// #204a 中文简繁模式(仅全局字段):枚举与标签来自核心 reader-details。
import { CHINESE_MODES } from '../../core/reader/reader-details'
import type { ChineseMode } from '../../core/reader/reader-details'
import { readerFontFamily } from './text-fonts'
import { NativeInputLayer, pickNativeFile } from './native-input'
import type { NativeFieldEventRecord, NativeFieldSpec } from './native-input'

// #201b3a 自定义字体家族名口径(面板/探针/场景共用);从 text-fonts 重新导出。
export { readerFontFamily }

// ---------- 对外类型 ----------

/** 设置作用域:全局(所有书共用)/ 本书(每书覆盖,只存改动字段)。 */
export type ReaderSettingsScope = 'global' | 'book'

/** 宿主注入的持久化调用(方法名 + 参数对象),返回服务端原始结果。 */
export type ReaderSettingsCall = (
  method: string,
  args?: Record<string, unknown>,
) => Promise<unknown>

/** #201b6 自动滚动按钮文字:idle→开始、running→暂停、paused→继续(纯函数;绘制与语义名共用)。 */
export function autoScrollControlLabel(status: 'idle' | 'running' | 'paused'): string {
  if (status === 'running') return '暂停'
  if (status === 'paused') return '继续'
  return '开始'
}

/** #t201b8 替换作用域语义标签:content→正文 / title→标题 / both→正文与标题(缺失按 content)。 */
function replaceScopeLabel(scope: ReaderReplaceRule['scope']): string {
  if (scope === 'title') return '标题'
  if (scope === 'both') return '正文与标题'
  return '正文'
}

/** statePublic() 透出的面板视图(实时)。 */
export interface ReaderSettingsView {
  open: boolean
  scope: ReaderSettingsScope
  bookOverridden: boolean
  loading: boolean
  saving: boolean
  error: string | null
  fontSize: number
  lineSpacing: number
  paragraphSpacing: number
  indent: number
  /** #201b4 字距(0..4 步 0.5)。 */
  letterSpacing: number
  /** #201b4 标题位置(0 靠左/1 居中/2 隐藏/3 靠右)。 */
  titleMode: number
  /** #201b4 标题字号增量(0..8)。 */
  titleSize: number
  /** #201b4 正文对齐。 */
  align: ReaderAlign
  /** #201b4 标点压缩。 */
  compressPunctuation: boolean
  /** #201b4 避头尾。 */
  kinsoku: boolean
  /** #204a 中文简繁模式(仅全局字段;off/simplified/traditional)。 */
  chineseMode: ChineseMode
  /** #204a 拼音注音开关(仅全局字段)。 */
  showPinyin: boolean
  /** #201b5 页面边距(左右各 8..48,默认 24/24;上下分量不在本面板)。 */
  padding: { left: number; right: number }
  /** #201b5 阅读亮度(20..100,默认 100)。 */
  readerBrightness: number
  /** #201b2 当前选中主题 id(内置 light/sepia/dark 或自定义主题 id)。 */
  theme: string
  /** #201b3a 当前字型模式(sans=黑体/serif=宋体)。 */
  fontMode: ReaderFontMode
  /** #201b3a 当前选中自定义字体 id(''=用基础栈)。 */
  fontId: string
  /** #201b3a 自定义字体列表(listFonts 归一副本)。 */
  fonts: Array<{ id: string; name: string; fileName: string; size: number }>
  /** #201b3a 字体区状态提示(加载失败/已删除/列表加载失败;''=无提示)。 */
  fontStatus: string
  /** #201b3b 字体上传进行中(上传按钮禁用;等待文件选择器时不置位)。 */
  fontUploading: boolean
  /** #201b6 自动滚动时长(1..60;当前作用域生效值)。 */
  autoPageSeconds: number
  /** #201b6 当前自动滚动状态(由 deps.getAutoScrollStatus 读取;未注入缺省 'idle')。 */
  autoScrollStatus: 'idle' | 'running' | 'paused'
  /** #201b7 朗读引擎(当前作用域生效值)。 */
  ttsEngine: TtsEngine
  /** #201b7 朗读音色(''=自动选中文音色)。 */
  ttsVoice: string
  /** #201b7 选中的 HTTP 朗读规则 id(''=未选)。 */
  ttsHttpRuleId: string
  /** #201b7 朗读语速(0.1..2)。 */
  ttsRate: number
  /** #201b7 连续朗读。 */
  ttsContinuous: boolean
  /** #201b7 注入的音色列表(deps.getTtsVoices;缺省 [])。 */
  ttsVoices: Array<{ voiceURI: string; name: string; lang: string }>
  /** #t201b8 是否启用替换(当前作用域生效值)。 */
  replaceEnabled: boolean
  /** #t201b8 替换规则列表(当前作用域的归一副本;不暴露可变内部引用)。 */
  replaceRules: ReaderReplaceRule[]
}

/** 一次 load/save 归一后的结果。 */
export interface ReaderSettingsLoadResult {
  settings: ReaderSettings
  bookOverridden: boolean
  bookOverrides: Partial<ReaderSettings>
}

export interface ReaderSettingsStore {
  load(scope: ReaderSettingsScope): Promise<ReaderSettingsLoadResult>
  save(scope: ReaderSettingsScope, patch: Partial<ReaderSettings>): Promise<ReaderSettingsLoadResult>
  resetGroup(scope: ReaderSettingsScope, group: SettingsGroupKey): Promise<ReaderSettingsLoadResult>
  resetBook(): Promise<ReaderSettingsLoadResult>
}

function normalizeLoadResult(raw: unknown): ReaderSettingsLoadResult {
  const rec = (raw ?? {}) as Record<string, unknown>
  const settings = normalizeReaderSettings(rec.settings)
  const overrides = normalizeBookOverrides(rec.bookOverrides)
  const bookOverridden = rec.bookOverridden === true || Object.keys(overrides).length > 0
  return { settings, bookOverridden, bookOverrides: overrides }
}

function requireBookId(scope: ReaderSettingsScope, bookId: string): void {
  if (scope === 'book' && !bookId) throw new Error('本书作用域需要 bookId')
}

/**
 * 用宿主注入的 call 组装 store:
 * - load(scope):getSettings(book 带 {bookId});无 bookId 时 book 作用域抛错(UI 禁用);
 * - save(scope, patch):先 normalizeReaderSettingsPatch 只发合法差异字段,
 *   saveSettings 后再 load(scope) 返回服务端合并结果;
 * - resetGroup(scope, group):resetSettingsGroup 后 load(scope);
 * - resetBook():resetBookSettings({bookId}) 后 load('book')。
 */
export function createReaderSettingsStore(call: ReaderSettingsCall, bookId?: string): ReaderSettingsStore {
  const bid = bookId ?? ''
  const load = async (scope: ReaderSettingsScope): Promise<ReaderSettingsLoadResult> => {
    requireBookId(scope, bid)
    const raw = await call('getSettings', scope === 'book' ? { bookId: bid } : undefined)
    return normalizeLoadResult(raw)
  }
  return {
    load,
    async save(scope, patch) {
      requireBookId(scope, bid)
      const normalized = normalizeReaderSettingsPatch(patch)
      await call('saveSettings', scope === 'book' ? { settings: normalized, bookId: bid } : { settings: normalized })
      return load(scope)
    },
    async resetGroup(scope, group) {
      requireBookId(scope, bid)
      await call('resetSettingsGroup', scope === 'book' ? { group, bookId: bid } : { group })
      return load(scope)
    },
    async resetBook() {
      if (!bid) throw new Error('本书作用域需要 bookId')
      await call('resetBookSettings', { bookId: bid })
      return load('book')
    },
  }
}

// ---------- 面板内部常量 ----------

const PANEL_W = 420
const PANEL_PAD_X = 16
const BTN = 44
const ROW_H = 44
const HEADER_H = 48
const GAP = 8
const ERR_H = 48
const DRAG_SLOP = 8
const FONT_TITLE = 17
const FONT_TAB = 14
const FONT_BODY = 14
const FONT_PRESET = 13
const FONT_SMALL = 12
const SCOPE_KEY_DEFAULT = 'mo-reader-settings-scope'
// #201b3b 字体上传:客户端大小上限(20MB,与服务端 28MB base64 口径一致的明文字节流)与原生选择器 accept。
const FONT_MAX_BYTES = 20 * 1024 * 1024
const FONT_UPLOAD_ACCEPT = '.ttf,.otf,.woff,.woff2'

/** Tab 循环顺序(仅注册且未禁用的节点可聚焦)。 */
const FOCUS_ORDER: readonly string[] = [
  'settings-close',
  'settings-scope-global',
  'settings-scope-book',
  'settings-preset-paper',
  'settings-preset-wechat',
  'settings-preset-p1',
  'settings-preset-p2',
  'settings-preset-p3',
  'settings-preset-p4',
  'settings-preset-p5',
  'settings-font-size-minus',
  'settings-font-size-plus',
  'settings-line-spacing-minus',
  'settings-line-spacing-plus',
  'settings-paragraph-spacing-minus',
  'settings-paragraph-spacing-plus',
  'settings-indent-toggle',
  'settings-reset-layout',
  'settings-font-sans',
  'settings-font-serif',
  'settings-font-upload',
  'settings-theme-light',
  'settings-theme-sepia',
  'settings-theme-dark',
  // #201b4 更多排版区(自定义主题按钮由 focusOrder 插在 theme-dark 之后、这些之前)。
  'settings-letter-spacing-minus',
  'settings-letter-spacing-plus',
  'settings-title-mode-0',
  'settings-title-mode-1',
  'settings-title-mode-2',
  'settings-title-mode-3',
  'settings-title-size-minus',
  'settings-title-size-plus',
  'settings-align-left',
  'settings-align-justify',
  'settings-compress-punctuation',
  'settings-kinsoku',
  // #201b5 页面区(更多排版之下):左距/右距/亮度步进 + 恢复页面默认(标题行不可聚焦)。
  'settings-page-left-minus',
  'settings-page-left-plus',
  'settings-page-right-minus',
  'settings-page-right-plus',
  'settings-page-brightness-minus',
  'settings-page-brightness-plus',
  // #204a 中文简繁(循环按钮)+ 拼音注音(开关):仅全局字段,本书作用域禁用。
  'settings-chinese-mode',
  'settings-pinyin-toggle',
  'settings-reset-page',
  // #201b6 操作区(页面区之下):自动滚动时长步进 ±1 + 开始/暂停/继续按钮(标题行不可聚焦)。
  'settings-auto-page-minus',
  'settings-auto-page-plus',
  'settings-auto-page',
  // #201b7 朗读区(操作区之下):引擎 3 按钮 + 音色/规则行(互斥)+ 语速步进 + 连续朗读 + 恢复朗读默认(标题行不可聚焦)。
  'settings-tts-engine-system-default',
  'settings-tts-engine-system',
  'settings-tts-engine-http',
  'settings-tts-voice',
  'settings-tts-rule',
  'settings-tts-rate-minus',
  'settings-tts-rate-plus',
  'settings-tts-continuous',
  'settings-reset-speak',
  // #t201b8 替换区(朗读区之下):启用替换 + 加规则 + 每条规则 6 控件(focusOrder 按 settings.replaceRules
  // 顺序插在「加规则」之后)+ 恢复替换默认(标题/摘要行不可聚焦)。
  'settings-replace-enabled',
  'settings-replace-add',
  'settings-reset-replace',
  'settings-retry',
  'settings-reload',
]

function css(rgb: UiRgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}

function rgba(rgb: UiRgb, a = 255): RGBA {
  return [rgb[0], rgb[1], rgb[2], a]
}

function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message
  return String(e)
}

/**
 * #201b3b 字节转 base64:分块(每 0x8000 字节)拼二进制串再 btoa,避免一次性
 * String.fromCharCode(...bytes) 展开大数组爆栈。浏览器与 Node(≥16)均有全局 btoa。
 */
function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let out = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, bytes.length)
    let chunk = ''
    for (let j = i; j < end; j += 4096) {
      chunk += String.fromCharCode(...bytes.subarray(j, Math.min(j + 4096, end)))
    }
    out += chunk
  }
  return btoa(out)
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

// ---------- #201b2 主题 id → 阅读场景 RGBA ----------

/** 阅读场景主题色(RGBA 0..255):paper=纸色(背景),text=字色(图集光栅化)。 */
export interface SceneThemeColors {
  paper: RGBA
  text: RGBA
}

/**
 * #201b2 主题 id → 场景 RGBA。颜色解析复用 resolveThemeColors(内置 light/sepia/dark;
 * 'system' 与未知 id 回落 light;自定义主题按 id 在 customThemes 里查),
 * 支持 #rgb/#rgba/#rrggbb/#rrggbbaa 与 rgb()/rgba();alpha 缺省 255,
 * rgba 的 alpha 0..1 四舍五入到 0..255。纯函数,单测/壳层共用。
 */
export function themeToSceneTheme(themeId: string, customThemes: CustomTheme[] = []): SceneThemeColors {
  const colors = resolveThemeColors(themeId, customThemes)
  return { paper: parseColorToRGBA(colors.bg), text: parseColorToRGBA(colors.text) }
}

/** CSS 颜色 → RGBA(0..255)。无法解析时回落 light 纸色 #fbfbf8(与 resolveThemeColors 同口径)。 */
function parseColorToRGBA(input: string): RGBA {
  const s = String(input ?? '').trim()
  const hex = /^#([0-9a-fA-F]+)$/.exec(s)
  if (hex) {
    let h = hex[1]
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('')
    if (h.length === 6 || h.length === 8) {
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a]
    }
  }
  const fn = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9]*\.?[0-9]+)\s*)?\)$/.exec(s)
  if (fn) {
    const alpha = fn[4] === undefined ? 255 : clampNum(Math.round(parseFloat(fn[4]) * 255), 0, 255)
    return [clampNum(parseInt(fn[1], 10), 0, 255), clampNum(parseInt(fn[2], 10), 0, 255), clampNum(parseInt(fn[3], 10), 0, 255), alpha]
  }
  return [251, 251, 248, 255]
}

/** #201b2 主题区每行按钮数(与预设区同款网格口径)。 */
const THEME_PER_ROW = 3

/** #t201b8 替换规则上限(与 core normalizeReplaceRules 的 slice(0, 500) 同口径)。 */
const REPLACE_MAX_RULES = 500

// ---------- 面板 ----------

/** #201b3b 字体上传所需的最小文件句柄(File 接口的子集,便于测试注入桩)。 */
export interface FontFilePick {
  name: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface ReaderSettingsPanelDeps {
  /** 持久化调用(注入)。 */
  call: ReaderSettingsCall
  /** #t201b9 原生输入叠层宿主(如 #shell-host,position:relative):GPU 面板在其上叠加真实「查找内容/替换为」输入框。
   *  未注入时无任何原生字段,行为与 base 完全一致。 */
  nativeHost?: HTMLElement
  /** 本书 id;缺省则只有全局作用域。 */
  bookId?: string
  /** 初始作用域(优先于 localStorage);无 bookId 强制 global。 */
  initialScope?: ReaderSettingsScope
  /** 作用域持久化 key(默认 'mo-reader-settings-scope')。 */
  scopeStorageKey?: string
  /** 作用域切换回调(写回 localStorage 之后)。 */
  onScopeChange?: (scope: ReaderSettingsScope) => void
  /** 设置变化应用回调(乐观修改/加载/重载/重置成功都会调;壳层转发给 ReaderScene.setSettings)。 */
  onApply: (settings: ReaderSettings) => void
  /** #201b3a 应用自定义字体到 GPU 阅读(getFont 成功 → 场景注册 + 保锚重排);返回 false 按失败处理(回退+提示)。 */
  onApplyCustomFont?: (input: { id: string; family: string; dataBase64: string }) => Promise<boolean> | boolean
  /** #201b3a 清除自定义字体(场景回落基础栈);切字型/加载失败/删除当前字体/设置清空 fontId 时调用。 */
  onClearCustomFont?: () => void
  /** #201b3b 字体文件选择器(注入;缺省用原生 pickNativeFile)。返回 null 表示用户取消。 */
  pickFontFile?: () => Promise<FontFilePick | null>
  /** 任何影响视图的状态变化(壳层 requestFrame)。 */
  onStateChange: () => void
  /** 面板实际关闭时回调(壳层恢复焦点到 shell-settings)。 */
  onClosed?: () => void
  /** #201b6 读取当前自动滚动状态(壳层接场景 statePublic().autoScroll.status);未注入缺省 'idle'。 */
  getAutoScrollStatus?: () => 'idle' | 'running' | 'paused'
  /** #201b6 自动滚动动作(按状态派发:idle→start/running→pause/paused→resume);未注入时按钮无动作。 */
  onAutoScrollAction?: (action: 'start' | 'pause' | 'resume') => void
  /** #201b7 注入浏览器音色列表(壳层接 settingsBridge.ttsVoices);缺省 [](音色按钮只有「自动」)。 */
  getTtsVoices?: () => Array<{ voiceURI: string; name: string; lang: string }>
}

/** 一次按压:控件激活 或 空白拖拽滚动。 */
interface PanelPress {
  id: string | null
  x0: number
  y0: number
  moved: boolean
  scroll0: number
}

/**
 * 模态设置面板。状态机要点:
 * - 串行化 IO:所有 load/save/reset 走同一条 Promise 链,同一时刻只有一个在飞;
 * - epoch:打开/关闭/切换作用域即 +1,在飞结果的完成回调按 epoch 丢弃陈旧;
 * - rev:每次本地修改 +1;保存完成时若 rev 已前进,保留本地值并再排一次保存,
 *   服务端结果只更新 baseline/bookOverridden,不覆盖更新的本地修改;
 * - saveGeneration:还原/重置/切换作用域/关闭时作废已排队但未跑的保存;
 *   作废路径(switch/close/reload/reset/restore/open)一律复位 saving,
 *   在飞保存的完成/失败回调按 epoch+generation 作废后静默丢弃,
 *   不改新作用域状态、不重弹旧作用域错误(#t201b1-fix saving 竞态);
 * - 保存失败:保留乐观 UI,error + failedPatch 进状态;重试重发 failedPatch;
 *   还原 load 当前作用域,丢弃本地未保存修改并清错。
 */
export class ReaderSettingsPanel {
  /** 本帧控件/状态语义 rect(绘制时填充并过滤到可见裁剪区;命中/语义/焦点共用)。 */
  readonly rects = new Map<string, SemanticRect>()
  /** #t201b1-fix:已绘制控件的内容空间行范围(可见过滤前;Tab 焦点滚动定位用)。 */
  private readonly rowBounds = new Map<string, { y0: number; y1: number }>()

  private readonly deps: ReaderSettingsPanelDeps
  private readonly store: ReaderSettingsStore
  private readonly bookId: string
  private readonly scopeKey: string
  private scope: ReaderSettingsScope
  private settings: ReaderSettings
  private baseline: ReaderSettings | null = null
  private bookOverridden = false
  private openFlag = false
  private loading = false
  private saving = false
  private error: string | null = null
  /** #201b3a 上一帧是否已显示错误条(首次出现时把错误条滚进可见窗口)。 */
  private errorWasShown = false
  /** #201b3a 错误条出现前的滚动位置;错误清除后还原(顶部关闭按钮回可见窗口)。 */
  private scrollTopBeforeError = 0
  /** #201b3a-fix 已做过自动滚动的错误文本:新错误(文本变化)按新展示更新状态,不沿用旧布尔边沿。 */
  private errorTextShown: string | null = null
  private failedPatch: Partial<ReaderSettings> | null = null
  /** 作用域/开闭世代:在飞结果按它丢弃。 */
  private epoch = 0
  /** 本地修改世代:保存完成时比较,防覆盖更新的本地修改。 */
  private rev = 0
  private saveQueued = false
  /** 排队保存的作废世代:还原/重置/切换/关闭时 +1。 */
  private saveGeneration = 0
  private ioTail: Promise<void> = Promise.resolve()
  private focusId: string | null = null
  /** #201b3a 自定义字体列表(listFonts 归一副本;空 = 未加载或无自定义字体)。 */
  private fontList: Array<{ id: string; name: string; fileName: string; size: number }> = []
  /** #201b3a 字体区状态提示('' = 无提示)。 */
  private fontStatus = ''
  /** #201b3a 字体请求序号:关闭/切字型/删除/新选择使旧 getFont/listFonts 结果作废。 */
  private fontReqSeq = 0
  /** #201b3b 字体上传进行中(上传阶段为 true;等待文件选择器不置位)。 */
  private fontUploading = false
  /** #201b3b 文件选择器在飞(防重复弹选择器)。 */
  private fontPickInFlight = false
  /** #201b3b 上传世代:关闭/切作用域/重置/切字型/删除时 +1,在飞 picker/upload 结果按它丢弃。 */
  private uploadSeq = 0
  private press: PanelPress | null = null
  private scrollTop = 0
  private maxScroll = 0
  private dialogRect: SemanticRect | null = null
  /** #t201b9 原生输入叠层(替换区「查找内容/替换为」真实输入框);null=未注入 nativeHost 或未创建。 */
  private nativeLayer: NativeInputLayer | null = null
  /** #t201b9 叠层已应用的主题 token(引用比较,主题变化时 setTokens 刷新输入样式)。 */
  private nativeTokens: UiTokens | null = null
  /** #t201b9 宿主滚轮转发监听(字段上滚轮 → 面板滚动;passive:false 以允许 preventDefault)。 */
  private nativeWheelHandler: ((ev: WheelEvent) => void) | null = null
  /** #t201b9 宿主键盘监听(输入聚焦时 Escape → 关闭面板)。 */
  private nativeKeyHandler: ((ev: KeyboardEvent) => void) | null = null

  constructor(deps: ReaderSettingsPanelDeps) {
    this.deps = deps
    this.store = createReaderSettingsStore(deps.call, deps.bookId)
    this.bookId = deps.bookId ?? ''
    this.scopeKey = deps.scopeStorageKey ?? SCOPE_KEY_DEFAULT
    this.settings = normalizeReaderSettings(undefined)
    this.scope = this.resolveInitialScope()
  }

  get isOpen(): boolean {
    return this.openFlag
  }

  /** 当前焦点 id(语义签名用)。 */
  focusIdRaw(): string | null {
    return this.focusId
  }

  private resolveInitialScope(): ReaderSettingsScope {
    if (!this.bookId) return 'global'
    if (this.deps.initialScope === 'global' || this.deps.initialScope === 'book') return this.deps.initialScope
    try {
      const stored = globalThis.localStorage?.getItem(this.scopeKey)
      if (stored === 'global' || stored === 'book') return stored
    } catch {
      // localStorage 不可用(隐私模式等):回落 global。
    }
    return 'global'
  }

  // ---------- 开闭 ----------

  /** 打开面板(幂等):重置滚动/错误,焦点落第一个可聚焦控件,异步 load 当前作用域。 */
  open(): void {
    if (this.openFlag) return
    this.openFlag = true
    this.epoch++
    this.scrollTop = 0
    this.error = null
    this.failedPatch = null
    // #201b3a-fix 错误滚动状态复位:旧错误展示残留不得在重开后第一帧 draw 还原告旧滚动位置。
    this.errorWasShown = false
    this.scrollTopBeforeError = 0
    this.errorTextShown = null
    // #t201b1-fix: open 只在关闭态可达(resetRuntime 已复位 saving);显式复位,
    // 保证「任何作废路径后 state.saving 反映当前真实保存」。
    this.saving = false
    this.focusId = this.firstFocusable()
    this.enqueueLoad()
    this.deps.onStateChange()
  }

  /** 关闭面板(幂等):作废在飞/排队 IO,清错误;实际关闭才回调 onClosed。 */
  close(): void {
    if (!this.openFlag) return
    this.resetRuntime()
    this.deps.onClosed?.()
  }

  /** 卸载清理(不触发 onClosed)。 */
  dispose(): void {
    this.resetRuntime()
    // #t201b9 卸载:摘除宿主监听并销毁原生输入叠层。
    const host = this.deps.nativeHost
    if (this.nativeWheelHandler && host) host.removeEventListener('wheel', this.nativeWheelHandler)
    if (this.nativeKeyHandler && host) host.removeEventListener('keydown', this.nativeKeyHandler)
    this.nativeWheelHandler = null
    this.nativeKeyHandler = null
    this.nativeTokens = null
    this.nativeLayer?.destroy()
    this.nativeLayer = null
  }

  // ---------- #t201b9 原生输入叠层(替换区「查找内容/替换为」字段) ----------

  /**
   * 惰性创建原生输入叠层并挂载宿主级滚轮/Escape 转发(幂等)。
   * 未注入 nativeHost 时直接返回(行为与 base 完全一致)。宿主容器被重建
   * (叠层根已不在容器内)时丢弃旧叠层重建;监听器留在宿主上,不重复挂载。
   */
  private ensureNativeLayer(tokens: UiTokens): void {
    const host = this.deps.nativeHost
    if (!host) return
    if (this.nativeLayer && this.nativeLayer.root.parentNode !== host) {
      this.nativeLayer.destroy()
      this.nativeLayer = null
    }
    if (!this.nativeLayer) {
      this.nativeLayer = new NativeInputLayer({
        container: host,
        tokens,
        onEvent: (rec) => this.onNativeFieldEvent(rec),
      })
      this.nativeTokens = tokens
      if (!this.nativeWheelHandler) {
        this.nativeWheelHandler = (ev: WheelEvent): void => {
          if (!this.openFlag) return
          const root = this.nativeLayer?.root
          if (!root || !(ev.target instanceof Node) || !root.contains(ev.target)) return
          // 字段上的滚轮:阻止原生滚动/过滚动回弹,转发给面板滚动(dialog 中心滚轮仍可用)。
          ev.preventDefault()
          this.onWheel({ deltaY: ev.deltaY })
        }
        host.addEventListener('wheel', this.nativeWheelHandler, { passive: false })
      }
      if (!this.nativeKeyHandler) {
        this.nativeKeyHandler = (ev: KeyboardEvent): void => {
          if (!this.openFlag || ev.key !== 'Escape') return
          const ae = document.activeElement
          if (!(ae instanceof HTMLElement) || !ae.hasAttribute('data-native-field')) return
          // 输入聚焦时 Escape:关闭面板(resetRuntime 清字段,blur 掉聚焦元素),壳层恢复焦点到 shell-settings。
          ev.preventDefault()
          ev.stopPropagation()
          this.close()
        }
        host.addEventListener('keydown', this.nativeKeyHandler)
      }
    } else if (this.nativeTokens !== tokens) {
      // 主题刷新:输入样式(背景/文字/边框/占位符/焦点环)随 UiTokens。
      this.nativeLayer.setTokens(tokens)
      this.nativeTokens = tokens
    }
  }

  /**
   * 字段事件 → 写规则 pattern/replacement:仅处理非组合的 input/change/blur/compositionend
   * (blur/change/compositionend 提交最终值);组合期间 input 不写(IME 未提交),
   * 异步 load 由 rev 检查丢弃,不会覆盖用户输入。值未变化不写(blur 与 change 去重,避免重复保存);
   * 无效正则不影响保存(这里不编译)。
   */
  private onNativeFieldEvent(rec: NativeFieldEventRecord): void {
    if (!this.openFlag) return
    if (rec.type === 'input' && rec.composing) return
    if (rec.type !== 'input' && rec.type !== 'change' && rec.type !== 'blur' && rec.type !== 'compositionend') return
    const m = /^settings-replace-(pattern|replacement)-(.+)$/.exec(rec.fieldId)
    if (!m) return
    const isPattern = m[1] === 'pattern'
    const rules = this.settings.replaceRules
    const idx = rules.findIndex((r) => r.id === m[2])
    if (idx < 0) return
    const rule = rules[idx]
    const nextValue = rec.value
    if (isPattern ? rule.pattern === nextValue : rule.replacement === nextValue) return
    const next = rules.slice()
    next[idx] = isPattern ? { ...rule, pattern: nextValue } : { ...rule, replacement: nextValue }
    this.mutate({ replaceRules: next })
  }

  private resetRuntime(): void {
    this.openFlag = false
    this.epoch++
    this.saveGeneration++
    this.saveQueued = false
    this.loading = false
    this.saving = false
    this.error = null
    this.failedPatch = null
    this.focusId = null
    this.press = null
    this.scrollTop = 0
    this.maxScroll = 0
    // #201b3a-fix 错误滚动状态复位:关闭/卸载后重开不得被旧值还原滚动位置。
    this.errorWasShown = false
    this.scrollTopBeforeError = 0
    this.errorTextShown = null
    // #201b3a 作废字体请求并清列表/状态(在飞 getFont/listFonts 按 seq+epoch 丢弃)。
    this.fontReqSeq++
    this.fontList = []
    this.fontStatus = ''
    // #201b3b 作废在飞字体上传并复位 busy(在飞 picker/upload 按 epoch+uploadSeq 丢弃)。
    this.cancelFontUpload()
    this.rects.clear()
    this.rowBounds.clear()
    this.dialogRect = null
    // #t201b9 清空原生字段(关闭/切作用域/重置/卸载 → [data-native-field] 计数归 0;叠层与宿主监听保留)。
    this.nativeLayer?.setFields([])
  }

  view(): ReaderSettingsView {
    return {
      open: this.openFlag,
      scope: this.scope,
      bookOverridden: this.bookOverridden,
      loading: this.loading,
      saving: this.saving,
      error: this.error,
      fontSize: this.settings.fontSize,
      lineSpacing: this.settings.lineSpacing,
      paragraphSpacing: this.settings.paragraphSpacing,
      indent: this.settings.indent,
      letterSpacing: this.settings.letterSpacing,
      titleMode: this.settings.titleMode,
      titleSize: this.settings.titleSize,
      align: this.settings.align,
      compressPunctuation: this.settings.compressPunctuation,
      kinsoku: this.settings.kinsoku,
      // #204a 中文简繁/拼音注音(仅全局字段,本书作用域下显示当前全局值但禁用)。
      chineseMode: this.settings.chineseMode,
      showPinyin: this.settings.showPinyin,
      // #201b5 页面字段(视图只露 left/right,核心 padding 的 top/bottom 不进面板)。
      padding: { left: this.settings.padding.left, right: this.settings.padding.right },
      readerBrightness: this.settings.readerBrightness,
      theme: this.settings.theme,
      fontMode: this.settings.fontMode,
      fontId: this.settings.fontId,
      fonts: this.fontList.map((f) => ({ ...f })),
      fontStatus: this.fontStatus,
      fontUploading: this.fontUploading,
      // #201b6 操作区:自动滚动时长 + 当前自动滚动状态(未注入 deps 缺省 idle)。
      autoPageSeconds: this.settings.autoPageSeconds,
      autoScrollStatus: this.autoScrollStatus(),
      // #201b7 朗读区:引擎/音色/规则/语速/连续 + 注入音色列表(缺省 [])。
      ttsEngine: this.settings.ttsEngine,
      ttsVoice: this.settings.ttsVoice,
      ttsHttpRuleId: this.settings.ttsHttpRuleId,
      ttsRate: this.settings.ttsRate,
      ttsContinuous: this.settings.ttsContinuous,
      ttsVoices: this.deps.getTtsVoices ? this.deps.getTtsVoices().map((v) => ({ ...v })) : [],
      // #t201b8 替换区:开关 + 规则列表(每条按值拷贝,视图不暴露可变内部引用)。
      replaceEnabled: this.settings.replaceEnabled,
      replaceRules: this.settings.replaceRules.map((rule) => ({ ...rule })),
    }
  }

  // ---------- 串行 IO 链 ----------

  private enqueue(fn: () => Promise<void>): void {
    this.ioTail = this.ioTail.then(fn, fn)
  }

  private enqueueLoad(): void {
    this.loading = true
    const epoch = this.epoch
    const rev = this.rev
    this.enqueue(() => this.runLoad(epoch, rev))
  }

  private async runLoad(epoch: number, revAtStart: number): Promise<void> {
    if (epoch !== this.epoch) return
    try {
      const result = await this.store.load(this.scope)
      if (epoch !== this.epoch) return
      this.baseline = result.settings
      this.bookOverridden = result.bookOverridden
      // 加载期间没有更新的本地修改:服务端结果直接成为显示值。
      if (this.rev === revAtStart) {
        this.settings = result.settings
        this.deps.onApply(this.settings)
      }
      this.loading = false
      this.error = null
      // #201b3a 设置加载完成:刷新自定义字体列表并应用当前 fontId。
      this.refreshFonts()
    } catch (e) {
      if (epoch !== this.epoch) return
      this.loading = false
      this.error = errorMessage(e)
    } finally {
      if (epoch === this.epoch) this.deps.onStateChange()
    }
  }

  // ---------- 自定义字体(#201b3a) ----------

  /** listFonts 结果归一为面板字体列表(id/name 缺失的项丢弃;size/fileName 容错)。 */
  private normalizeFontList(raw: unknown): Array<{ id: string; name: string; fileName: string; size: number }> {
    const rec = (raw ?? {}) as { fonts?: unknown }
    if (!Array.isArray(rec.fonts)) return []
    const out: Array<{ id: string; name: string; fileName: string; size: number }> = []
    for (const item of rec.fonts) {
      const it = (item ?? {}) as Record<string, unknown>
      const id = typeof it.id === 'string' ? it.id : ''
      const name = typeof it.name === 'string' ? it.name : ''
      if (!id || !name) continue
      out.push({
        id,
        name,
        fileName: typeof it.fileName === 'string' ? it.fileName : '',
        size: typeof it.size === 'number' && Number.isFinite(it.size) ? it.size : 0,
      })
    }
    return out
  }

  /** #201b3a 设置加载/重置完成后:刷新自定义字体列表,再应用当前 fontId(空 → 清场景自定义字体)。 */
  private refreshFonts(): void {
    const seq = ++this.fontReqSeq
    const epoch = this.epoch
    this.enqueue(async () => {
      let raw: unknown
      try {
        raw = await this.deps.call('listFonts')
      } catch (e) {
        if (seq !== this.fontReqSeq || epoch !== this.epoch) return
        // #201b3a-fix listFonts 失败同样清掉旧列表,并按当前 settings.fontId 同步场景
        // (空 → 清场景自定义字体;非空 → 尝试 getFont/应用或失败回退提示),不得跳过场景同步。
        this.fontList = []
        this.fontStatus = `字体列表加载失败：${errorMessage(e)}`
        this.deps.onStateChange()
        await this.applyCurrentFont(seq)
        return
      }
      if (seq !== this.fontReqSeq || epoch !== this.epoch) return
      this.fontList = this.normalizeFontList(raw)
      this.fontStatus = ''
      this.deps.onStateChange()
      await this.applyCurrentFont(seq)
    })
  }

  /** #201b3a 应用当前 fontId:非空 → getFont+场景注册;空 → 清场景自定义字体。 */
  private async applyCurrentFont(seq: number): Promise<void> {
    const fontId = this.settings.fontId
    if (!fontId) {
      this.deps.onClearCustomFont?.()
      return
    }
    await this.loadCustomFontById(fontId, seq)
  }

  /**
   * #201b3a 拉取并应用指定自定义字体:getFont 失败/无数据/场景注册失败 → 回退默认字体
   * (onClearCustomFont)+提示「字体加载失败，已回退默认字体」;已保存的 fontId 选择保持不变
   * (不额外改写设置,重试同一按钮即重新走本路径)。seq 为字体请求序号:切字型/删除/关闭/
   * 新选择使其作废后,本请求结果静默丢弃。
   */
  private async loadCustomFontById(id: string, seq: number): Promise<boolean> {
    const epoch = this.epoch
    const fail = (): false => {
      if (seq !== this.fontReqSeq || epoch !== this.epoch) return false
      this.fontStatus = '字体加载失败，已回退默认字体'
      this.deps.onClearCustomFont?.()
      this.deps.onStateChange()
      return false
    }
    let raw: unknown
    try {
      raw = await this.deps.call('getFont', { id })
    } catch {
      return fail()
    }
    if (seq !== this.fontReqSeq || epoch !== this.epoch) return false
    const rec = (raw ?? {}) as { dataBase64?: unknown }
    const dataBase64 = typeof rec.dataBase64 === 'string' ? rec.dataBase64 : ''
    if (!dataBase64) return fail()
    let ok = false
    try {
      ok = (await this.deps.onApplyCustomFont?.({ id, family: readerFontFamily(id), dataBase64 })) === true
    } catch {
      ok = false
    }
    if (seq !== this.fontReqSeq || epoch !== this.epoch) return ok
    if (!ok) return fail()
    this.fontStatus = ''
    this.deps.onStateChange()
    return true
  }

  /** #201b3a 删除自定义字体:成功重拉列表;删的是当前 fontId → 清空选择并回退;失败不改列表/设置。 */
  private async deleteCustomFont(id: string, seq: number): Promise<void> {
    const epoch = this.epoch
    this.cancelFontUpload() // #201b3b 删除字体作废在飞上传并复位 busy(避免上传/删除竞态)。
    try {
      await this.deps.call('deleteFont', { id })
    } catch (e) {
      if (seq !== this.fontReqSeq || epoch !== this.epoch) return
      this.fontStatus = `字体删除失败：${errorMessage(e)}`
      this.deps.onStateChange()
      return
    }
    if (seq !== this.fontReqSeq || epoch !== this.epoch) return
    try {
      const raw = await this.deps.call('listFonts')
      if (seq !== this.fontReqSeq || epoch !== this.epoch) return
      this.fontList = this.normalizeFontList(raw)
    } catch {
      // 列表重拉失败:保留旧列表,不影响删除结果提示。
    }
    if (this.settings.fontId === id) {
      this.mutate({ fontId: '' })
      this.deps.onClearCustomFont?.()
    }
    this.fontStatus = '字体已删除'
    this.deps.onStateChange()
  }

  /** #201b3a 字型切换:设置模式并清空自定义字体(与旧 App 一致)+ 场景清除 + 清状态 + 作废在飞字体请求。 */
  private setFontMode(mode: ReaderFontMode): void {
    this.fontReqSeq++
    this.cancelFontUpload()
    this.mutate({ fontMode: mode, fontId: '' })
    this.deps.onClearCustomFont?.()
    this.fontStatus = ''
    this.deps.onStateChange()
  }

  // ---------- #201b3b 字体上传 ----------

  /**
   * #201b3b 作废在飞字体上传/选择:上传世代 +1、busy 与 picker 标志复位。
   * 关闭/切作用域/还原/重置/切字型/删除等路径都会调用,保证 busy 不卡死、过期结果不落地;
   * picker 标志复位后,旧 picker 晚到不会阻塞新会话(其返回按世代丢弃,也不清新会话标志)。
   */
  private cancelFontUpload(): void {
    this.uploadSeq++
    this.fontUploading = false
    this.fontPickInFlight = false
  }

  /**
   * #201b3b 字体上传入口(点击「上传字体」):弹原生文件选择器 → 校验大小 → 读字节转 base64
   * → uploadFont → 刷新列表、选中新字体 id 并应用到 GPU 场景。
   * 等待选择器期间不置 busy(此时用户无法操作面板);取消/无文件 → 不改任何状态;
   * 超限 → 提示且不调 uploadFont;上传中按钮禁用并防重入。
   */
  private async startFontUpload(): Promise<void> {
    if (this.fontUploading || this.fontPickInFlight) return
    this.fontPickInFlight = true
    const epoch = this.epoch
    const seq = this.uploadSeq
    let file: FontFilePick | null = null
    try {
      const pick = this.deps.pickFontFile ?? (() => pickNativeFile(FONT_UPLOAD_ACCEPT))
      file = await pick()
    } catch {
      file = null
    }
    // 选择器等待期间面板已关闭/切作用域/被重置:cancelFontUpload 已复位 picker 标志并提高世代,
    // 此处只在世代未变时清标志(旧 picker 晚到不得清新会话标志);世代已变则结果整体丢弃。
    if (seq === this.uploadSeq) this.fontPickInFlight = false
    if (epoch !== this.epoch || seq !== this.uploadSeq) return
    if (!file) return // 用户取消:不改 fontStatus/fontId/列表,fontUploading 保持 false。
    if (file.size > FONT_MAX_BYTES) {
      this.fontStatus = '字体文件不能超过 20MB'
      this.deps.onStateChange()
      return
    }
    // 大小检查通过、世代有效:先置 busy 并通知(防重入并发上传),再进入异步读字节/上传;
    // 成功/失败路径在 runFontUpload 内复位 busy,过期路径由 cancelFontUpload 复位。
    this.fontUploading = true
    this.deps.onStateChange()
    void this.runFontUpload(file, epoch, seq)
  }

  /**
   * #201b3b 上传执行:读字节(base64 分块编码)→ uploadFont → 刷新列表(listFonts 失败则合并
   * 本次字体,不把成功上传变失败)→ mutate({fontId}) 选中 → 用刚读的 base64 应用到场景。
   * 场景应用失败按 t201b3a 口径:回退默认字体 + 提示,保留已保存的 fontId 选择;成功后清旧错误。
   * 所有落地步骤都先按 epoch+uploadSeq 校验世代,过期结果静默丢弃(不碰 busy/状态/列表)。
   */
  private async runFontUpload(file: FontFilePick, epoch: number, seq: number): Promise<void> {
    const stale = (): boolean => epoch !== this.epoch || seq !== this.uploadSeq
    let dataBase64: string
    try {
      const buf = await file.arrayBuffer()
      dataBase64 = bytesToBase64(new Uint8Array(buf))
    } catch (e) {
      if (stale()) return
      this.fontUploading = false
      this.fontStatus = `字体上传失败：${errorMessage(e)}`
      this.deps.onStateChange()
      return
    }
    if (stale()) return
    // busy(fontUploading) 已由 startFontUpload 在大小检查后置位,此处不重复置位;
    // 失败路径复位 busy,过期路径由 cancelFontUpload 复位。
    let font: { id: string; name: string; fileName: string; size: number }
    let created: boolean
    try {
      const raw = (await this.deps.call('uploadFont', { fileName: file.name, dataBase64 })) as {
        font?: unknown
        created?: unknown
      }
      // 返回的 font 按 normalizeFontList 同口径校验(id/name 必填)。
      const normalized = this.normalizeFontList({ fonts: [raw.font] })[0]
      if (!normalized) throw new Error('服务端返回的字体信息无效')
      font = normalized
      created = raw.created === true
    } catch (e) {
      if (stale()) return
      this.fontUploading = false
      this.fontStatus = `字体上传失败：${errorMessage(e)}`
      this.deps.onStateChange()
      return
    }
    if (stale()) return
    // 刷新字体列表:成功上传后以服务端列表为准;listFonts 失败则把本次字体并入旧列表(不失败化)。
    try {
      const raw = await this.deps.call('listFonts')
      if (stale()) return
      this.fontList = this.normalizeFontList(raw)
      if (!this.fontList.some((f) => f.id === font.id)) this.fontList = [...this.fontList, font]
    } catch {
      if (stale()) return
      if (!this.fontList.some((f) => f.id === font.id)) this.fontList = [...this.fontList, font]
    }
    if (stale()) return
    // 选中新字体(乐观修改 + 持久化管线),并用刚读的 base64 应用到 GPU 场景。
    this.mutate({ fontId: font.id })
    let applied = false
    try {
      applied =
        (await this.deps.onApplyCustomFont?.({ id: font.id, family: readerFontFamily(font.id), dataBase64 })) === true
    } catch {
      applied = false
    }
    if (stale()) return
    this.fontUploading = false
    if (!applied) {
      // t201b3a 失败口径:场景回退默认字体 + 提示;保留已保存的 fontId 选择(不额外改写)。
      this.fontStatus = '字体加载失败，已回退默认字体'
      this.deps.onClearCustomFont?.()
    } else {
      this.fontStatus = created ? `已上传并应用「${font.name}」` : `字体已存在，直接应用「${font.name}」`
    }
    this.deps.onStateChange()
  }

  // ---------- 本地修改与保存 ----------

  private mutate(patch: Partial<ReaderSettings>): void {
    this.rev++
    this.settings = { ...this.settings, ...patch }
    this.deps.onApply(this.settings)
    this.scheduleSave()
    this.deps.onStateChange()
  }

  private scheduleSave(): void {
    if (this.saveQueued) return
    this.saveQueued = true
    const epoch = this.epoch
    const gen = this.saveGeneration
    this.enqueue(() => this.runSave(epoch, gen))
  }

  private async runSave(epoch: number, gen: number): Promise<void> {
    if (epoch !== this.epoch) return // 关闭/切换作用域后作废(标志已被复位)。
    if (gen !== this.saveGeneration) return // 被还原/重置作废(标志已被复位)。
    this.saveQueued = false
    if (!this.baseline) return
    const patch = diffReaderSettings(this.baseline, this.settings)
    if (Object.keys(patch).length === 0) return
    // #201b2-fix:diffReaderSettings 只保留变化字段——customThemes 未变时被丢出补丁,
    // 而 store.save 的 normalizeReaderSettingsPatch 未传 knownThemeIds,自定义主题 id
    // 认不出来被剥掉,saveSettings 发 {settings:{}} 后回落 light(永不持久化)。
    // patch.theme 是自定义主题 id 时,随补丁附带完整 customThemes 列表,使归一化能从
    // source.customThemes 识别该 id(真实服务端同样以该列表作 knownThemeIds 校验);
    // 失败路径 failedPatch/retrySave 复用这份增强补丁,重试不会被再次剥掉。
    if (typeof patch.theme === 'string' && this.settings.customThemes.some((theme) => theme.id === patch.theme)) {
      patch.customThemes = this.settings.customThemes
    }
    const capturedRev = this.rev
    this.saving = true
    this.deps.onStateChange()
    try {
      const result = await this.store.save(this.scope, patch)
      // #t201b1-fix saving 竞态:epoch/saveGeneration 作废后静默丢弃完成回调——
      // 不改新作用域状态、不重弹旧作用域错误;作废路径已复位 saving,此处不留残余。
      if (epoch !== this.epoch || gen !== this.saveGeneration) return
      this.baseline = result.settings
      this.bookOverridden = result.bookOverridden
      if (this.rev === capturedRev) {
        // 在飞期间没有更新的本地修改:服务端结果成为显示值。
        this.settings = result.settings
        this.deps.onApply(this.settings)
      } else {
        // 在飞期间用户又改了:保留本地值,再排一次保存(只发新差异)。
        this.scheduleSave()
      }
      this.error = null
      this.failedPatch = null
      this.saving = false
    } catch (e) {
      if (epoch !== this.epoch || gen !== this.saveGeneration) return
      this.saving = false
      this.error = errorMessage(e)
      this.failedPatch = patch
    } finally {
      if (epoch === this.epoch) this.deps.onStateChange()
    }
  }

  /** 重试:重新提交上次失败的 patch,成功后清错。 */
  private retrySave(): void {
    const patch = this.failedPatch
    if (!patch || !this.baseline) return
    const epoch = this.epoch
    const gen = this.saveGeneration
    const capturedRev = this.rev
    this.saving = true
    this.deps.onStateChange()
    this.enqueue(async () => {
      if (epoch !== this.epoch || gen !== this.saveGeneration) return
      try {
        const result = await this.store.save(this.scope, patch)
        // #t201b1-fix saving 竞态:重试在飞期间被作废同样静默丢弃。
        if (epoch !== this.epoch || gen !== this.saveGeneration) return
        this.baseline = result.settings
        this.bookOverridden = result.bookOverridden
        if (this.rev === capturedRev) {
          this.settings = result.settings
          this.deps.onApply(this.settings)
        } else {
          this.scheduleSave()
        }
        this.error = null
        this.failedPatch = null
        this.saving = false
      } catch (e) {
        if (epoch !== this.epoch || gen !== this.saveGeneration) return
        this.saving = false
        this.error = errorMessage(e)
      } finally {
        if (epoch === this.epoch) this.deps.onStateChange()
      }
    })
  }

  /** 还原:作废排队保存,load 当前作用域,丢弃本地未保存修改并清错。 */
  private reloadScope(): void {
    this.saveGeneration++
    this.saveQueued = false
    this.saving = false // #t201b1-fix: 作废在飞/排队保存后, saving 复位。
    this.cancelFontUpload() // #201b3b 还原作废在飞字体上传并复位 busy。
    this.error = null
    this.failedPatch = null
    this.enqueueLoad()
  }

  /** 恢复本节默认:resetGroup(当前作用域,'layout') 后加载应用。 */
  private resetLayout(): void {
    this.saveGeneration++
    this.saveQueued = false
    this.saving = false // #t201b1-fix: 作废在飞/排队保存后, saving 复位。
    this.cancelFontUpload() // #201b3b 重置作废在飞字体上传并复位 busy。
    this.loading = true
    const epoch = this.epoch
    this.deps.onStateChange()
    this.enqueue(() => this.runReset(epoch, 'layout'))
  }

  /** #201b5 恢复页面默认:resetGroup(当前作用域,'page') 后加载应用(只重置 page 组,不动 layout)。 */
  private resetPage(): void {
    this.saveGeneration++
    this.saveQueued = false
    this.saving = false // 作废在飞/排队保存后, saving 复位(与 resetLayout 同口径)。
    this.cancelFontUpload() // 重置作废在飞字体上传并复位 busy。
    this.loading = true
    const epoch = this.epoch
    this.deps.onStateChange()
    this.enqueue(() => this.runReset(epoch, 'page'))
  }

  /** #201b7 恢复朗读默认:resetGroup(当前作用域,'speak') 后加载应用(本书只清本书 speak 覆盖,不动全局)。 */
  private resetSpeak(): void {
    this.saveGeneration++
    this.saveQueued = false
    this.saving = false // 作废在飞/排队保存后, saving 复位(与 resetPage 同口径)。
    this.cancelFontUpload() // 重置作废在飞字体上传并复位 busy。
    this.loading = true
    const epoch = this.epoch
    this.deps.onStateChange()
    this.enqueue(() => this.runReset(epoch, 'speak'))
  }

  /** #t201b8 恢复替换默认:resetGroup(当前作用域,'replace') 后加载应用(本书只清本书 replace 覆盖,不动全局)。 */
  private resetReplace(): void {
    this.saveGeneration++
    this.saveQueued = false
    this.saving = false // 作废在飞/排队保存后, saving 复位(与 resetSpeak 同口径)。
    this.cancelFontUpload() // 重置作废在飞字体上传并复位 busy。
    this.loading = true
    const epoch = this.epoch
    this.deps.onStateChange()
    this.enqueue(() => this.runReset(epoch, 'replace'))
  }

  /** 恢复全局(仅本书作用域):resetBook 后加载应用,回到跟随全局。 */
  private restoreBook(): void {
    if (!this.bookId || this.scope !== 'book') return
    this.saveGeneration++
    this.saveQueued = false
    this.saving = false // #t201b1-fix: 作废在飞/排队保存后, saving 复位。
    this.cancelFontUpload() // #201b3b 恢复全局作废在飞字体上传并复位 busy。
    this.loading = true
    const epoch = this.epoch
    this.deps.onStateChange()
    this.enqueue(() => this.runReset(epoch, 'book'))
  }

  private async runReset(epoch: number, kind: 'layout' | 'page' | 'book' | 'speak' | 'replace'): Promise<void> {
    if (epoch !== this.epoch) return
    try {
      const result =
        kind === 'book'
          ? await this.store.resetBook()
          : kind === 'page'
            ? await this.store.resetGroup(this.scope, 'page')
            : kind === 'speak'
              ? await this.store.resetGroup(this.scope, 'speak')
            : kind === 'replace'
              ? await this.store.resetGroup(this.scope, 'replace')
            : await this.store.resetGroup(this.scope, 'layout')
      if (epoch !== this.epoch) return
      this.settings = result.settings
      this.baseline = result.settings
      this.bookOverridden = result.bookOverridden
      this.deps.onApply(this.settings)
      this.error = null
      this.failedPatch = null
      this.loading = false
      // #201b3a 恢复默认可能清掉 fontId/fontMode(layout 组含字体字段):同步刷新字体区。
      this.refreshFonts()
    } catch (e) {
      if (epoch !== this.epoch) return
      this.loading = false
      this.error = errorMessage(e)
    } finally {
      if (epoch === this.epoch) this.deps.onStateChange()
    }
  }

  /** 切换作用域:写回 localStorage、回调 onScopeChange、作废在飞、load 新作用域。 */
  private switchScope(next: ReaderSettingsScope): void {
    if (next === this.scope) return
    if (next === 'book' && !this.bookId) return
    this.scope = next
    this.epoch++
    this.saveGeneration++
    this.saveQueued = false
    // #t201b1-fix saving 竞态:切换作用域即作废旧作用域在飞保存——必须同时复位
    // saving,否则旧保存完成回调按 epoch 丢弃后 saving 永久卡 true。
    this.saving = false
    this.error = null
    this.failedPatch = null
    this.scrollTop = 0
    // #201b3a-fix 错误滚动状态复位:切作用域后第一帧 draw 不得被旧错误展示还原告旧滚动位置。
    this.errorWasShown = false
    this.scrollTopBeforeError = 0
    this.errorTextShown = null
    // #201b3a-fix 切作用域即作废旧字体请求并清列表/状态:旧作用域的列表/提示不得残留;
    // 新作用域 load 完成后 refreshFonts 重建列表并同步场景。
    this.fontReqSeq++
    this.fontList = []
    this.fontStatus = ''
    // #201b3b 切作用域作废在飞字体上传并复位 busy。
    this.cancelFontUpload()
    try {
      globalThis.localStorage?.setItem(this.scopeKey, next)
    } catch {
      // 存不下也不阻塞切换。
    }
    this.deps.onScopeChange?.(next)
    this.enqueueLoad()
    this.deps.onStateChange()
  }

  // ---------- 控件动作 ----------

  private stepFontSize(delta: number): void {
    this.mutate({ fontSize: clampNum(Math.round(this.settings.fontSize) + delta, 12, 48) })
  }

  private stepLineSpacing(delta: number): void {
    const next = Number((this.settings.lineSpacing + delta).toFixed(1))
    this.mutate({ lineSpacing: clampNum(next, 1.2, 2.6) })
  }

  private stepParagraphSpacing(delta: number): void {
    this.mutate({ paragraphSpacing: clampNum(Math.round(this.settings.paragraphSpacing) + delta, 0, 24) })
  }

  /** #201b4 字距步进:±0.5,clamp 0..4(乘 2 取整再除,避免 0.1 型浮点误差)。 */
  private stepLetterSpacing(delta: number): void {
    this.mutate({ letterSpacing: clampNum(Math.round((this.settings.letterSpacing + delta) * 2) / 2, 0, 4) })
  }

  /** #201b4 标题字号步进:±1,clamp 0..8。 */
  private stepTitleSize(delta: number): void {
    this.mutate({ titleSize: clampNum(this.settings.titleSize + delta, 0, 8) })
  }

  /** #201b5 左右边距步进:±2,两侧各 clamp 8..48(同动;单侧到界时另一侧仍动)。 */
  /** #201b5 左/右边距步进:单侧 ±2,clamp 8..48(另一侧不动)。 */
  private stepPagePadding(side: 'left' | 'right', delta: number): void {
    const p = this.settings.padding
    this.mutate({ padding: { ...p, [side]: clampNum(p[side] + delta, 8, 48) } })
  }

  /** #201b5 阅读亮度步进:±5,clamp 20..100。 */
  private stepReaderBrightness(delta: number): void {
    this.mutate({ readerBrightness: clampNum(this.settings.readerBrightness + delta, 20, 100) })
  }

  /** #201b5 亮度值标签:本书作用域追加「仅全局」提示(绘制与语义节点共用)。 */
  private brightnessLabel(): string {
    return `亮度 ${this.settings.readerBrightness}%${this.scope === 'book' ? ' · 仅全局' : ''}`
  }

  /** #201b6 当前自动滚动状态:未注入 deps 缺省 'idle'(按钮仍显示但无动作,老构造调用兼容)。 */
  private autoScrollStatus(): 'idle' | 'running' | 'paused' {
    return this.deps.getAutoScrollStatus ? this.deps.getAutoScrollStatus() : 'idle'
  }

  /** #201b6 自动滚动时长步进:±1,clamp 1..60(与核心 clampInt 1..60 同口径)。 */
  private stepAutoPageSeconds(delta: number): void {
    this.mutate({ autoPageSeconds: clampNum(this.settings.autoPageSeconds + delta, 1, 60) })
  }

  /** #201b6 自动滚动按钮激活:按当前状态派发 start/pause/resume;未注入 deps 时无动作。 */
  private activateAutoScroll(): void {
    const status = this.autoScrollStatus()
    const action = status === 'running' ? 'pause' : status === 'paused' ? 'resume' : 'start'
    this.deps.onAutoScrollAction?.(action)
  }

  /** #201b7 音色选项序列:自动(voiceURI='')+ 注入音色(deps.getTtsVoices;缺省 [] 只剩「自动」)。 */
  private ttsVoiceOptions(): Array<{ voiceURI: string; name: string }> {
    const voices = this.deps.getTtsVoices ? this.deps.getTtsVoices() : []
    return [{ voiceURI: '', name: '自动选中文音色' }, ...voices.map((v) => ({ voiceURI: v.voiceURI, name: v.name }))]
  }

  /** #201b7 音色按钮文字:当前 ttsVoice 不在选项列表时回落「自动选中文音色」。 */
  private ttsVoiceLabel(): string {
    const cur = this.ttsVoiceOptions().find((o) => o.voiceURI === this.settings.ttsVoice)
    return cur ? cur.name : '自动选中文音色'
  }

  /** #201b7 音色循环:点按取下一项(末项回「自动」);当前不在列表时回到「自动」。 */
  private cycleTtsVoice(): void {
    const opts = this.ttsVoiceOptions()
    if (opts.length === 0) return
    const idx = opts.findIndex((o) => o.voiceURI === this.settings.ttsVoice)
    const next = opts[(idx + 1) % opts.length]!
    this.mutate({ ttsVoice: next.voiceURI })
  }

  /** #201b7 规则选项序列:请选择(id='')+ settings.ttsHttpRules(名字 rule.name || rule.id)。 */
  private ttsRuleOptions(): Array<{ id: string; name: string }> {
    return [{ id: '', name: '请选择' }, ...this.settings.ttsHttpRules.map((rule) => ({ id: rule.id, name: rule.name || rule.id }))]
  }

  /** #201b7 规则按钮当前名字(未选/失配显示「请选择」)。 */
  private ttsRuleName(): string {
    const cur = this.ttsRuleOptions().find((o) => o.id === this.settings.ttsHttpRuleId)
    return cur ? cur.name : '请选择'
  }

  /** #201b7 规则循环:点按取下一项(末项回「请选择」);无规则时按钮禁用,不进这里。 */
  private cycleTtsHttpRule(): void {
    const opts = this.ttsRuleOptions()
    const idx = opts.findIndex((o) => o.id === this.settings.ttsHttpRuleId)
    const next = opts[(idx + 1) % opts.length]!
    this.mutate({ ttsHttpRuleId: next.id })
  }

  /** #201b7 语速步进:±TTS_RATE_STEP,clamp 0.1..2(toFixed(1) 消浮点尾差)。 */
  private stepTtsRate(delta: number): void {
    const next = Number((this.settings.ttsRate + delta).toFixed(1))
    this.mutate({ ttsRate: clampNum(next, TTS_RATE_MIN, TTS_RATE_MAX) })
  }

  // ---------- #t201b8 替换区:规则列表操作(全部经 mutate 写新数组,不原地改 settings) ----------

  /** 替换规则只读摘要文本:序号 + pattern → replacement(空值显「空」)。 */
  private replaceRuleSummary(index: number, rule: ReaderReplaceRule): string {
    const pattern = rule.pattern === '' ? '空' : rule.pattern
    const replacement = rule.replacement === '' ? '空' : rule.replacement
    return `${index + 1}. ${pattern} → ${replacement}`
  }

  private replaceRuleIndex(ruleId: string): number {
    return this.settings.replaceRules.findIndex((r) => r.id === ruleId)
  }

  /** 作用域循环:content→title→both→content(写回 scope;缺失按 content)。 */
  private cycleReplaceRuleScope(ruleId: string): void {
    const rules = this.settings.replaceRules
    const i = this.replaceRuleIndex(ruleId)
    if (i < 0) return
    const cycle = ['content', 'title', 'both'] as const
    const current = rules[i].scope ?? 'content'
    const next = cycle[(cycle.indexOf(current) + 1) % cycle.length]
    this.mutate({ replaceRules: rules.map((r, j) => (j === i ? { ...r, scope: next } : r)) })
  }

  /** 切换规则布尔字段(regex/enabled):写新数组。 */
  private toggleReplaceRuleFlag(ruleId: string, field: 'regex' | 'enabled'): void {
    const rules = this.settings.replaceRules
    const i = this.replaceRuleIndex(ruleId)
    if (i < 0) return
    this.mutate({
      replaceRules: rules.map((r, j) => {
        if (j !== i) return r
        return field === 'regex' ? { ...r, regex: !r.regex } : { ...r, enabled: !r.enabled }
      }),
    })
  }

  /** 规则上移/下移一位(边界 no-op——边界按钮已 disabled,此处兜底)。 */
  private moveReplaceRule(ruleId: string, delta: -1 | 1): void {
    const rules = this.settings.replaceRules
    const i = this.replaceRuleIndex(ruleId)
    const j = i + delta
    if (i < 0 || j < 0 || j >= rules.length) return
    const next = rules.slice()
    const [moved] = next.splice(i, 1)
    next.splice(j, 0, moved)
    this.mutate({ replaceRules: next })
  }

  /** 删除规则(写新数组)。 */
  private deleteReplaceRule(ruleId: string): void {
    const rules = this.settings.replaceRules
    if (!rules.some((r) => r.id === ruleId)) return
    this.mutate({ replaceRules: rules.filter((r) => r.id !== ruleId) })
  }

  /** 加规则:末尾追加(唯一非空 id:纯数字/安全字符;默认 pattern/replacement 空、regex=false、enabled=true、scope='content')。 */
  private addReplaceRule(): void {
    if (this.settings.replaceRules.length >= REPLACE_MAX_RULES) return
    const existing = new Set(this.settings.replaceRules.map((r) => r.id))
    let n = 1
    let id = `r${n}`
    while (existing.has(id)) id = `r${++n}`
    this.mutate({
      replaceRules: [
        ...this.settings.replaceRules,
        { id, pattern: '', replacement: '', regex: false, enabled: true, scope: 'content' },
      ],
    })
  }

  private activateId(id: string): void {
    // #201b5 禁用控件不响应激活(鼠标点击/键盘 Enter/Space 共用此入口)。
    // 既有禁用项本就靠 clamp/switch guard 空转,此处统一收紧,不改变原有行为。
    if (this.isDisabled(id)) return
    switch (id) {
      case 'settings-close':
        this.close()
        return
      case 'settings-scope-global':
        this.switchScope('global')
        return
      case 'settings-scope-book':
        this.switchScope('book')
        return
      case 'settings-indent-toggle':
        this.mutate({ indent: this.settings.indent > 0 ? 0 : 2 })
        return
      case 'settings-reset-layout':
        this.resetLayout()
        return
      case 'settings-restore-global':
        this.restoreBook()
        return
      case 'settings-retry':
        this.retrySave()
        return
      case 'settings-reload':
        this.reloadScope()
        return
      case 'settings-font-size-minus':
        this.stepFontSize(-1)
        return
      case 'settings-font-size-plus':
        this.stepFontSize(1)
        return
      case 'settings-line-spacing-minus':
        this.stepLineSpacing(-0.1)
        return
      case 'settings-line-spacing-plus':
        this.stepLineSpacing(0.1)
        return
      case 'settings-paragraph-spacing-minus':
        this.stepParagraphSpacing(-1)
        return
      case 'settings-paragraph-spacing-plus':
        this.stepParagraphSpacing(1)
        return
      // #201b3a 字型(黑体/宋体):切模式并清空自定义字体(与旧 App 一致),作废在飞字体请求。
      case 'settings-font-sans':
      case 'settings-font-serif':
        this.setFontMode(id === 'settings-font-sans' ? 'sans' : 'serif')
        return
      // #201b3b 上传字体:弹原生文件选择器;上传中按钮禁用,activateId 重入被 startFontUpload 防住。
      case 'settings-font-upload':
        void this.startFontUpload()
        return
      // #201b2 内置主题:只改 theme 字段(乐观保存管线;本书作用域 theme 在 BOOK_OVERRIDE_FIELDS)。
      case 'settings-theme-light':
      case 'settings-theme-sepia':
      case 'settings-theme-dark':
        this.mutate({ theme: id.slice('settings-theme-'.length) })
        return
      // #201b4 更多排版:字距 ±0.5(0..4,按 0.5 步取整避免浮点误差)。
      case 'settings-letter-spacing-minus':
        this.stepLetterSpacing(-0.5)
        return
      case 'settings-letter-spacing-plus':
        this.stepLetterSpacing(0.5)
        return
      // #201b4 标题位置:0 靠左/1 居中/2 隐藏/3 靠右。
      case 'settings-title-mode-0':
      case 'settings-title-mode-1':
      case 'settings-title-mode-2':
      case 'settings-title-mode-3':
        this.mutate({ titleMode: Number(id.slice('settings-title-mode-'.length)) })
        return
      // #201b4 标题字号 ±1(0..8)。
      case 'settings-title-size-minus':
        this.stepTitleSize(-1)
        return
      case 'settings-title-size-plus':
        this.stepTitleSize(1)
        return
      // #201b4 对齐:左齐/两端。
      case 'settings-align-left':
        this.mutate({ align: 'left' })
        return
      case 'settings-align-justify':
        this.mutate({ align: 'justify' })
        return
      // #201b4 标点压缩/避头尾开关。
      case 'settings-compress-punctuation':
        this.mutate({ compressPunctuation: !this.settings.compressPunctuation })
        return
      case 'settings-kinsoku':
        this.mutate({ kinsoku: !this.settings.kinsoku })
        return
      // #201b5 页面区:左距/右距各 ±2(8..48,单侧)、亮度 ±5(20..100)、恢复页面默认。
      case 'settings-page-left-minus':
        this.stepPagePadding('left', -2)
        return
      case 'settings-page-left-plus':
        this.stepPagePadding('left', 2)
        return
      case 'settings-page-right-minus':
        this.stepPagePadding('right', -2)
        return
      case 'settings-page-right-plus':
        this.stepPagePadding('right', 2)
        return
      case 'settings-page-brightness-minus':
        this.stepReaderBrightness(-5)
        return
      case 'settings-page-brightness-plus':
        this.stepReaderBrightness(5)
        return
      // #204a 中文简繁:整行循环按钮 off→simplified→traditional→off(仅全局字段)。
      case 'settings-chinese-mode': {
        const order: ChineseMode[] = ['off', 'simplified', 'traditional']
        const idx = order.indexOf(this.settings.chineseMode)
        const next = order[(idx + 1) % order.length] ?? 'off'
        this.mutate({ chineseMode: next })
        return
      }
      // #204a 拼音注音开关(仅全局字段)。
      case 'settings-pinyin-toggle':
        this.mutate({ showPinyin: !this.settings.showPinyin })
        return
      case 'settings-reset-page':
        this.resetPage()
        return
      // #201b6 操作区:时长 ±1(1..60)+ 开始/暂停/继续(按状态派发)。
      case 'settings-auto-page-minus':
        this.stepAutoPageSeconds(-1)
        return
      case 'settings-auto-page-plus':
        this.stepAutoPageSeconds(1)
        return
      case 'settings-auto-page':
        this.activateAutoScroll()
        return
      // #201b7 朗读区:引擎选择 / 音色循环 / HTTP 规则循环 / 语速步进 / 连续开关 / 恢复朗读默认。
      case 'settings-tts-engine-system-default':
        this.mutate({ ttsEngine: 'system-default' })
        return
      case 'settings-tts-engine-system':
        this.mutate({ ttsEngine: 'system' })
        return
      case 'settings-tts-engine-http':
        this.mutate({ ttsEngine: 'http' })
        return
      case 'settings-tts-voice':
        this.cycleTtsVoice()
        return
      case 'settings-tts-rule':
        this.cycleTtsHttpRule()
        return
      case 'settings-tts-rate-minus':
        this.stepTtsRate(-TTS_RATE_STEP)
        return
      case 'settings-tts-rate-plus':
        this.stepTtsRate(TTS_RATE_STEP)
        return
      case 'settings-tts-continuous':
        this.mutate({ ttsContinuous: !this.settings.ttsContinuous })
        return
      case 'settings-reset-speak':
        this.resetSpeak()
        return
      // #t201b8 替换区:启用替换 / 加规则 / 恢复替换默认。
      case 'settings-replace-enabled':
        this.mutate({ replaceEnabled: !this.settings.replaceEnabled })
        return
      case 'settings-replace-add':
        this.addReplaceRule()
        return
      case 'settings-reset-replace':
        this.resetReplace()
        return
      default:
        break
    }
    if (id.startsWith('settings-preset-')) {
      const key = id.slice('settings-preset-'.length)
      const preset = READER_PRESETS.find((p) => p.key === key)
      if (preset) this.mutate(presetSettingsPatch(preset))
      return
    }
    if (id.startsWith('settings-theme-custom-')) {
      // #201b2 自定义主题按钮:选中对应 customThemes[i].id;patch 必须同时带完整 customThemes,
      // 否则 normalizeReaderSettingsPatch 的已知 id 校验会丢弃自定义 id 回落 light。
      const index = Number(id.slice('settings-theme-custom-'.length))
      const custom = this.settings.customThemes[index]
      if (custom) this.mutate({ theme: custom.id, customThemes: this.settings.customThemes })
      return
    }
    // #201b3a 自定义字体按钮:选中 + (重)加载——失败后重试同一字体也走这里(mutate 幂等,
    // 保存 diff 为空时 runSave 直接返回;getFont → onApplyCustomFont 必然重跑)。
    if (id.startsWith('settings-font-custom-')) {
      const fontId = id.slice('settings-font-custom-'.length)
      if (this.fontList.some((f) => f.id === fontId)) {
        this.mutate({ fontId })
        void this.loadCustomFontById(fontId, ++this.fontReqSeq)
      }
      return
    }
    // #201b3a 删除自定义字体按钮。
    if (id.startsWith('settings-font-delete-')) {
      void this.deleteCustomFont(id.slice('settings-font-delete-'.length), ++this.fontReqSeq)
    }
    // #t201b8 替换区每条规则控件:作用域循环 / 正则切换 / 启用切换 / 上移 / 下移 / 删除。
    if (id.startsWith('settings-replace-scope-')) {
      this.cycleReplaceRuleScope(id.slice('settings-replace-scope-'.length))
      return
    }
    if (id.startsWith('settings-replace-regex-')) {
      this.toggleReplaceRuleFlag(id.slice('settings-replace-regex-'.length), 'regex')
      return
    }
    if (id.startsWith('settings-replace-rule-enabled-')) {
      this.toggleReplaceRuleFlag(id.slice('settings-replace-rule-enabled-'.length), 'enabled')
      return
    }
    if (id.startsWith('settings-replace-up-')) {
      this.moveReplaceRule(id.slice('settings-replace-up-'.length), -1)
      return
    }
    if (id.startsWith('settings-replace-down-')) {
      this.moveReplaceRule(id.slice('settings-replace-down-'.length), 1)
      return
    }
    if (id.startsWith('settings-replace-delete-')) {
      this.deleteReplaceRule(id.slice('settings-replace-delete-'.length))
    }
  }

  // ---------- 焦点 ----------

  private isDisabled(id: string): boolean {
    // #t201b8 替换区动态控件:首条规则的上移、末条规则的下移禁用。
    if (id.startsWith('settings-replace-up-')) {
      const rules = this.settings.replaceRules
      return rules.length > 0 && rules[0].id === id.slice('settings-replace-up-'.length)
    }
    if (id.startsWith('settings-replace-down-')) {
      const rules = this.settings.replaceRules
      return rules.length > 0 && rules[rules.length - 1].id === id.slice('settings-replace-down-'.length)
    }
    switch (id) {
      case 'settings-scope-book':
        return !this.bookId
      case 'settings-font-size-minus':
        return this.settings.fontSize <= 12
      case 'settings-font-size-plus':
        return this.settings.fontSize >= 48
      case 'settings-line-spacing-minus':
        return this.settings.lineSpacing <= 1.2
      case 'settings-line-spacing-plus':
        return this.settings.lineSpacing >= 2.6
      case 'settings-paragraph-spacing-minus':
        return this.settings.paragraphSpacing <= 0
      case 'settings-paragraph-spacing-plus':
        return this.settings.paragraphSpacing >= 24
      case 'settings-letter-spacing-minus':
        return this.settings.letterSpacing <= 0
      case 'settings-letter-spacing-plus':
        return this.settings.letterSpacing >= 4
      case 'settings-title-size-minus':
        return this.settings.titleSize <= 0
      case 'settings-title-size-plus':
        return this.settings.titleSize >= 8
      // #201b5 页面区:左/右各自到边界才禁用;亮度 20..100。
      // 亮度为仅全局设置(BOOK_OVERRIDE_FIELDS 不含 readerBrightness):
      // 本书作用域直接禁用加减(activateId 守卫兜底,见上)。
      case 'settings-page-left-minus':
        return this.settings.padding.left <= 8
      case 'settings-page-left-plus':
        return this.settings.padding.left >= 48
      case 'settings-page-right-minus':
        return this.settings.padding.right <= 8
      case 'settings-page-right-plus':
        return this.settings.padding.right >= 48
      case 'settings-page-brightness-minus':
        return this.scope === 'book' || this.settings.readerBrightness <= 20
      case 'settings-page-brightness-plus':
        return this.scope === 'book' || this.settings.readerBrightness >= 100
      // #204a 中文简繁/拼音注音为仅全局字段(不在 BOOK_OVERRIDE_FIELDS):本书作用域禁用置灰。
      case 'settings-chinese-mode':
      case 'settings-pinyin-toggle':
        return this.scope === 'book'
      // #201b6 操作区:时长到 1..60 边界才禁用;开始/暂停/继续按钮永不禁用。
      case 'settings-auto-page-minus':
        return this.settings.autoPageSeconds <= 1
      case 'settings-auto-page-plus':
        return this.settings.autoPageSeconds >= 60
      // #201b7 朗读区:语速到 0.1..2 边界才禁用;规则按钮仅 HTTP 引擎且无规则时禁用(引擎非 http 时不绘制)。
      case 'settings-tts-rate-minus':
        return this.settings.ttsRate <= TTS_RATE_MIN
      case 'settings-tts-rate-plus':
        return this.settings.ttsRate >= TTS_RATE_MAX
      case 'settings-tts-rule':
        return this.settings.ttsEngine === 'http' && this.settings.ttsHttpRules.length === 0
      case 'settings-font-upload':
        // #201b3b 上传进行中禁用(等待文件选择器不置 busy,不在此禁用)。
        return this.fontUploading
      // #t201b8 替换区:规则数到 500 上限禁用「加规则」。
      case 'settings-replace-add':
        return this.settings.replaceRules.length >= REPLACE_MAX_RULES
      default:
        return false
    }
  }

  /** #t201b1-fix: 可聚焦全集 = 已绘制控件(rowBounds)去掉禁用项——含已滚出可见区的
   *  控件(Tab 会先把它滚回可见区再聚焦);retry/reload 仅错误条绘制时存在。
   *  首帧尚未绘制(rowBounds 为空)时回落静态顺序。 */
  private focusableIds(): string[] {
    if (this.rowBounds.size === 0) return this.focusOrder().filter((id) => !this.isDisabled(id))
    return this.focusOrder().filter((id) => this.rowBounds.has(id) && !this.isDisabled(id))
  }

  /** #201b2 完整焦点顺序:FOCUS_ORDER + 自定义主题按钮(内置主题之后)。#201b4 自定义主题
   *  插在 theme-dark 之后(新排版控件之前),不再挂 retry。 */
  private focusOrder(): string[] {
    const customs = this.settings.customThemes.map((_, i) => `settings-theme-custom-${i}`)
    // #201b3a 自定义字体选择/删除按钮(每字体一对,插在黑体/宋体之后、主题区之前)。
    const fontIds = this.fontList.flatMap((f) => [`settings-font-custom-${f.id}`, `settings-font-delete-${f.id}`])
    const order: string[] = []
    for (const id of FOCUS_ORDER) {
      if (id === 'settings-theme-light') order.push(...fontIds)
      if (id === 'settings-theme-dark') order.push(...customs)
      // #t201b8 替换区:每条规则 6 控件(作用域/正则/启用/上移/下移/删除)按 settings.replaceRules
      // 顺序插在「加规则」之后、「恢复替换默认」之前。
      if (id === 'settings-replace-add') {
        for (const rule of this.settings.replaceRules) {
          order.push(
            `settings-replace-scope-${rule.id}`,
            `settings-replace-regex-${rule.id}`,
            `settings-replace-rule-enabled-${rule.id}`,
            `settings-replace-up-${rule.id}`,
            `settings-replace-down-${rule.id}`,
            `settings-replace-delete-${rule.id}`,
          )
        }
      }
      order.push(id)
    }
    return order
  }

  /** #201b2 主题区按钮清单:内置三枚(固定 id/settings-theme-<name>)+ customThemes 按序追加。 */
  private themeEntries(): Array<{ id: string; name: string; themeId: string }> {
    const entries: Array<{ id: string; name: string; themeId: string }> = BUILTIN_THEME_NAMES.map((name) => ({
      id: `settings-theme-${name}`,
      name: BUILTIN_THEMES[name].name,
      themeId: name,
    }))
    this.settings.customThemes.forEach((custom, i) => {
      entries.push({ id: `settings-theme-custom-${i}`, name: custom.name, themeId: custom.id })
    })
    return entries
  }

  private firstFocusable(): string | null {
    const list = this.focusableIds()
    return list.length > 0 ? list[0] : null
  }

  focusNext(dir: 1 | -1): void {
    const list = this.focusableIds()
    if (list.length === 0) return
    const idx = this.focusId !== null ? list.indexOf(this.focusId) : -1
    const next = dir > 0 ? (idx + 1) % list.length : idx <= 0 ? list.length - 1 : idx - 1
    const id = list[next]
    // #t201b1-fix: 下一焦点控件不在可见区时先滚动使其完整进入可见窗口,
    // 下一帧 draw 按新 scrollTop 过滤语义——Tab 后恒恰有一个 focused 节点。
    this.scrollIntoView(id)
    this.focusId = id
    this.deps.onStateChange()
  }

  /** 把控件的内容空间行范围滚进可见窗口 [scrollTop, scrollTop+panelH](#t201b1-fix)。 */
  private scrollIntoView(id: string): void {
    const b = this.rowBounds.get(id)
    const dlg = this.dialogRect
    if (!b || !dlg || this.maxScroll <= 0) return
    let st = this.scrollTop
    if (b.y0 < st) st = b.y0
    else if (b.y1 > st + dlg.height) st = b.y1 - dlg.height
    st = this.clampScroll(st)
    if (st !== this.scrollTop) this.scrollTop = st
  }

  activateFocused(): void {
    if (this.focusId !== null && this.rects.has(this.focusId)) this.activateId(this.focusId)
  }

  /** #t201b1-fix2 焦点不变量:draw() 裁剪后 focusId 不在 rects(null/被裁剪/节点已删)时,
   *  重定位到当前可见(rects 内)且未禁用的 settings-* 控件:原焦点有行范围时取内容位置
   *  最近者(rowBounds 中点距离,同距按 FOCUS_ORDER 取靠前),否则(节点已删,如错误清除后
   *  的 retry/reload)取首个可见可聚焦控件。一个可见可聚焦控件都没有时不伪造焦点(置 null,
   *  已为 null 则不动)。重定位经 onStateChange 触发一帧同步焦点环;focus 已有效即直接返回,
   *  不会反复触发形成死循环。 */
  private ensureFocusInView(): void {
    if (!this.openFlag) return
    if (this.focusId !== null && this.rects.has(this.focusId)) return
    const candidates = this.focusOrder().filter((id) => this.rects.has(id) && !this.isDisabled(id))
    if (candidates.length === 0) {
      // 无可见可聚焦控件:不伪造焦点;仅当焦点悬空时清一次(已为 null 不重复触发)。
      if (this.focusId !== null) {
        this.focusId = null
        this.deps.onStateChange()
      }
      return
    }
    let next = candidates[0]
    const old = this.focusId !== null ? this.rowBounds.get(this.focusId) : undefined
    if (old) {
      const oldMid = (old.y0 + old.y1) / 2
      let bestDist = Infinity
      for (const id of candidates) {
        const b = this.rowBounds.get(id)
        if (!b) continue
        const dist = Math.abs((b.y0 + b.y1) / 2 - oldMid)
        if (dist < bestDist) {
          bestDist = dist
          next = id
        }
      }
    }
    if (next === this.focusId) return
    this.focusId = next
    this.deps.onStateChange()
  }

  // ---------- 输入(全部由壳层在面板打开时转发) ----------

  /** 键盘:Escape 关 / Tab 循环 / Enter、Space 激活;一律消费。返回 true=已消费。 */
  handleKey(ev: { key: string; shiftKey?: boolean }): boolean {
    if (ev.key === 'Escape') {
      this.close()
      return true
    }
    if (ev.key === 'Tab') {
      this.focusNext(ev.shiftKey ? -1 : 1)
      return true
    }
    if (ev.key === 'Enter' || ev.key === ' ') {
      this.activateFocused()
      return true
    }
    return true
  }

  onPointerDown(ev: { x: number; y: number }): void {
    const hit = this.hitControl(ev.x, ev.y)
    if (hit) {
      this.press = { id: hit, x0: ev.x, y0: ev.y, moved: false, scroll0: this.scrollTop }
      return
    }
    if (!this.dialogRect) {
      // 面板已开但尚未绘制:消费,不关面板。
      this.press = null
      return
    }
    if (this.rectHit(this.dialogRect, ev.x, ev.y)) {
      // 面板内空白:拖拽滚动起点。
      this.press = { id: null, x0: ev.x, y0: ev.y, moved: false, scroll0: this.scrollTop }
      return
    }
    // 遮罩点击 = 关面板。
    this.close()
  }

  onPointerMove(ev: { x: number; y: number }): void {
    const press = this.press
    if (!press) return
    const dx = ev.x - press.x0
    const dy = ev.y - press.y0
    if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) press.moved = true
    if (press.id === null && press.moved) {
      this.scrollTop = this.clampScroll(press.scroll0 - dy)
      this.deps.onStateChange()
    }
  }

  onPointerUp(ev: { x: number; y: number }): void {
    const press = this.press
    this.press = null
    if (!press || press.moved) return
    if (press.id === null) return
    if (this.hitControl(ev.x, ev.y) === press.id) this.activateId(press.id)
  }

  onWheel(ev: { deltaY: number }): void {
    this.scrollTop = this.clampScroll(this.scrollTop + ev.deltaY)
    this.deps.onStateChange()
  }

  private hitControl(x: number, y: number): string | null {
    // 倒序遍历:后插入(后绘制)的矩形在上层,命中优先——错误条整行矩形
    // 先于其内的 重试/还原 按钮插入,正序会让按钮永远被整行截获。
    const entries = Array.from(this.rects.entries())
    for (let i = entries.length - 1; i >= 0; i--) {
      const [id, rect] = entries[i]
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    }
    return null
  }

  private rectHit(r: SemanticRect, x: number, y: number): boolean {
    return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
  }

  private clampScroll(v: number): number {
    return clampNum(v, 0, this.maxScroll)
  }

  // ---------- 绘制 ----------

  /** 每帧:scrim → 圆角面板 → 内容列(裁剪);同时填充 rects 供命中/语义。 */
  draw(env: SceneEnv, tokens: UiTokens, text: UiTextRenderer | null): void {
    this.rects.clear()
    this.rowBounds.clear()
    this.dialogRect = null
    if (!this.openFlag) return
    const t = tokens
    // #t201b9 原生输入叠层:打开后首帧创建;主题变化时 setTokens 刷新字段样式。
    this.ensureNativeLayer(t)
    /** #t201b9 本帧原生字段规格(仅可见规则的「查找内容/替换为」;由 setFields diff 进叠层)。 */
    const nativeSpecs: NativeFieldSpec[] = []
    const W = env.width
    const H = env.height

    // 遮罩:背景完全压暗,输入已由壳层全部截断。
    env.draw.rect(0, 0, W, H, rgba(t.ink), 0.45)

    const showStatus = this.scope === 'book'
    const showError = this.error !== null
    // 行高计划:内容高度与布局的唯一来源(绘制/命中/滚动共用,逐行加 GAP)。
    const rowHeights: number[] = [HEADER_H, ROW_H]
    if (showStatus) rowHeights.push(ROW_H)
    rowHeights.push(ROW_H, ROW_H)
    rowHeights.push(ROW_H, ROW_H, ROW_H)
    rowHeights.push(ROW_H)
    rowHeights.push(ROW_H)
    // #201b3a 字体区:标题行(含 #201b3b 上传按钮,不新增行)+ 黑体/宋体行 + 每自定义字体一行 + 状态行(仅有提示时)。
    rowHeights.push(ROW_H, ROW_H)
    for (let i = 0; i < this.fontList.length; i++) rowHeights.push(ROW_H)
    if (this.fontStatus !== '') rowHeights.push(ROW_H)
    // #201b2 主题区:标题行 + 按钮行(每行 3 枚,自定义主题按序追加)。
    const themeRowCount = this.themeEntries().length
    const themeRows = Math.max(1, Math.ceil(themeRowCount / THEME_PER_ROW))
    rowHeights.push(ROW_H)
    rowHeights.push(themeRows * ROW_H + (themeRows - 1) * GAP)
    // #201b4 更多排版区:标题行 + 字距 + 标题位置 + 标题字号 + 对齐/开关(共 5 行)。
    rowHeights.push(ROW_H, ROW_H, ROW_H, ROW_H, ROW_H)
    // #201b5/#204a 页面区:标题行 + 左距 + 右距 + 阅读亮度 + 中文简繁 + 拼音注音 + 恢复页面默认(共 7 行)。
    rowHeights.push(ROW_H, ROW_H, ROW_H, ROW_H, ROW_H, ROW_H, ROW_H)
    // #201b6 操作区:标题行 + 自动滚动时长步进 + 开始/暂停/继续按钮(共 3 行)。
    rowHeights.push(ROW_H, ROW_H, ROW_H)
    // #201b7 朗读区:标题行 + 引擎行 + 音色/规则行(互斥,恒占一行)+ 语速步进 + 连续朗读 + 恢复朗读默认(共 6 行)。
    rowHeights.push(ROW_H, ROW_H, ROW_H, ROW_H, ROW_H, ROW_H)
    // #t201b8/#t201b9 替换区:标题行 + 启用替换行 + 加规则行 + 每规则一个紧凑块(摘要行 + 查找/替换输入行 +
    // 两行控件,4 行共用一个 rowHeights 条目、块内零 GAP——3 规则时全区 752px ≤ 面板可见高 776px,旧断言「同帧全可见」仍成立)+
    // 恢复替换默认行(行数随规则数动态增长)。
    rowHeights.push(ROW_H, ROW_H, ROW_H)
    for (let i = 0; i < this.settings.replaceRules.length; i++) rowHeights.push(ROW_H * 4)
    rowHeights.push(ROW_H)
    if (showError) rowHeights.push(ERR_H)
    const contentH = rowHeights.reduce((a, b) => a + b, 0) + GAP * rowHeights.length

    const panelW = Math.min(PANEL_W, W - 24)
    const panelH = Math.min(contentH, H - 24)
    this.maxScroll = Math.max(0, contentH - panelH)
    this.scrollTop = this.clampScroll(this.scrollTop)
    // #201b3a: 错误条(retry/reload,内容最后一行)首次出现时滚进可见窗口——字体区加高后
    // 内容可能超出面板高度,错误条滚出可见裁剪区会被下方 rects 过滤删掉,语义树因此拿不到
    // retry 按钮。错误清除后还原出现前的滚动位置(顶部标题/关闭按钮回到可见窗口)。
    // #201b3a-fix2 scrollTopBeforeError 只在首次进入错误态时记录;展示期间错误文本变化只
    // 更新 errorTextShown 并把错误条保持在可见窗口,清除后还原的必须是首次错误前位置。
    if (showError) {
      if (!this.errorWasShown) {
        this.scrollTopBeforeError = this.scrollTop
        this.errorWasShown = true
      }
      if (this.errorTextShown !== this.error) {
        this.errorTextShown = this.error
        if (this.maxScroll > 0) this.scrollTop = this.maxScroll
      }
    } else if (this.errorWasShown) {
      this.scrollTop = this.clampScroll(this.scrollTopBeforeError)
      this.errorWasShown = false
      this.errorTextShown = null
    }
    const px = Math.round((W - panelW) / 2)
    const py = Math.round((H - panelH) / 2)
    this.dialogRect = { x: px, y: py, width: panelW, height: panelH }

    // 面板底:外圈描边 + 内底。
    env.draw.roundRect(px, py, panelW, panelH, t.radius.lg, rgba(t.line))
    env.draw.roundRect(px + 1, py + 1, panelW - 2, panelH - 2, Math.max(0, t.radius.lg - 1), rgba(t.paper))
    env.draw.pushClip(px + 1, py + 1, panelW - 2, panelH - 2)

    const cx = px + PANEL_PAD_X
    const cw = panelW - PANEL_PAD_X * 2
    const sy = (contentY: number): number => py + (contentY - this.scrollTop)
    let y = 0 // 内容空间行游标。

    // ---- 头部:标题 + 关闭 ----
    {
      const top = sy(y)
      if (text) {
        text.drawText(env, '阅读设置', cx, top + (HEADER_H - FONT_TITLE) / 2, FONT_TITLE, css(t.ink), { align: 'left' })
      }
      this.rects.set('settings-title', { x: cx, y: top, width: Math.max(0, cw - BTN - GAP), height: HEADER_H })
      const closeX = cx + cw - BTN
      const closeY = top + (HEADER_H - BTN) / 2
      const closeRect = { x: closeX, y: closeY, width: BTN, height: BTN }
      // #t201b1-fix:关闭按钮几何注册进 rects——语义/命中/焦点与绘制共用同一份
      // 裁剪后几何(此前未注册,nodes 的 bounds 恒 undefined)。
      this.rects.set('settings-close', closeRect)
      this.drawRectBg(env, 'settings-close', closeRect, t)
      const icx = closeX + BTN / 2
      const icy = closeY + BTN / 2
      const r = 7
      env.draw.line(icx - r, icy - r, icx + r, icy + r, 2, rgba(t.ink2))
      env.draw.line(icx - r, icy + r, icx + r, icy - r, 2, rgba(t.ink2))
      y += HEADER_H + GAP
    }

    // ---- 作用域 tabs ----
    {
      const top = sy(y)
      const tabW = (cw - GAP) / 2
      const tabG = { x: cx, y: top, width: tabW, height: ROW_H }
      const tabB = { x: cx + tabW + GAP, y: top, width: tabW, height: ROW_H }
      this.drawTab(env, text, 'settings-scope-global', tabG, '全局', this.scope === 'global', t)
      this.drawTab(env, text, 'settings-scope-book', tabB, '本书', this.scope === 'book', t, !this.bookId)
      this.rects.set('settings-scope-global', tabG)
      this.rects.set('settings-scope-book', tabB)
      y += ROW_H + GAP
    }

    // ---- 本书状态行(仅 book) ----
    if (showStatus) {
      const top = sy(y)
      const restoreW = 76
      const statusRect = { x: cx, y: top, width: Math.max(0, cw - restoreW - GAP), height: ROW_H }
      if (text) {
        text.drawText(env, this.bookOverridden ? '本书已自定义' : '本书跟随全局设置', cx + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(this.bookOverridden ? t.ink : t.ink2), { align: 'left' })
      }
      this.rects.set('settings-book-status', statusRect)
      if (this.bookOverridden) {
        const rect = { x: cx + cw - restoreW, y: top, width: restoreW, height: ROW_H }
        this.drawRectBg(env, 'settings-restore-global', rect, t)
        if (text) {
          text.drawText(env, '恢复全局', rect.x + rect.width / 2, top + (ROW_H - FONT_SMALL) / 2, FONT_SMALL, css(t.accent), { align: 'center' })
        }
        this.rects.set('settings-restore-global', rect)
      }
      y += ROW_H + GAP
    }

    // ---- 预设两行 ----
    {
      const top = sy(y)
      const cellW = (cw - GAP * 3) / 4
      READER_PRESETS.forEach((preset, i) => {
        const row = Math.floor(i / 4)
        const col = i % 4
        const rect = { x: cx + col * (cellW + GAP), y: top + row * (ROW_H + GAP), width: cellW, height: ROW_H }
        this.drawRectBg(env, `settings-preset-${preset.key}`, rect, t)
        if (text) {
          text.drawText(env, preset.name, rect.x + rect.width / 2, rect.y + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(t.ink), { align: 'center', maxWidth: rect.width - 8 })
        }
        this.rects.set(`settings-preset-${preset.key}`, rect)
      })
      y += ROW_H * 2 + GAP
    }

    // ---- 字号 / 行距 / 段间距 三行步进 ----
    y = this.drawStepperRow(env, text, 'settings-font-size-', `字号 ${this.settings.fontSize}`, y, cx, cw, sy, t)
    y = this.drawStepperRow(env, text, 'settings-line-spacing-', `行距 ${this.settings.lineSpacing.toFixed(1)}`, y, cx, cw, sy, t)
    y = this.drawStepperRow(env, text, 'settings-paragraph-spacing-', `段间距 ${this.settings.paragraphSpacing}`, y, cx, cw, sy, t)

    // ---- 首行缩进 ----
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const checked = this.settings.indent > 0
      this.drawRectBg(env, 'settings-indent-toggle', rect, t, checked ? rgba(t.accentSoft) : undefined)
      if (text) {
        text.drawText(env, '首行缩进', rect.x + 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink), { align: 'left' })
        text.drawText(env, checked ? '开' : '关', rect.x + rect.width - 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(checked ? t.accent : t.ink3), { align: 'right' })
      }
      this.rects.set('settings-indent-toggle', rect)
      y += ROW_H + GAP
    }

    // ---- 恢复本节默认 ----
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      this.drawRectBg(env, 'settings-reset-layout', rect, t)
      if (text) {
        text.drawText(env, '恢复本节默认', rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'center' })
      }
      this.rects.set('settings-reset-layout', rect)
      y += ROW_H + GAP
    }

    // ---- #201b3a 字体区:标题(右侧 #201b3b 上传字体按钮)+ 黑体/宋体 + 自定义字体列表(选择/删除)+ 状态 ----
    {
      const top = sy(y)
      // #201b3b 上传按钮放在标题行右侧:不新增行,面板内容总高度与旧版一致,
      // 主题区各行在 scrollTop=0 的可见性保持不变(旧主题用例不滚动直接点按)。
      const upW = 120
      const titleRect = { x: cx, y: top, width: Math.max(0, cw - upW - GAP), height: ROW_H }
      if (text) {
        text.drawText(env, '字体', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-font-title', titleRect)
      // 上传字体按钮:整按钮可点;上传中文字置灰(语义名恒为「上传字体」,禁用态走 isDisabled)。
      const upRect = { x: cx + cw - upW, y: top, width: upW, height: ROW_H }
      this.drawRectBg(env, 'settings-font-upload', upRect, t)
      if (text) {
        text.drawText(
          env,
          this.fontUploading ? '上传中…' : '上传字体',
          upRect.x + upRect.width / 2,
          top + (ROW_H - FONT_TAB) / 2,
          FONT_TAB,
          css(this.fontUploading ? t.ink3 : t.ink2),
          { align: 'center' },
        )
      }
      this.rects.set('settings-font-upload', upRect)
      y += ROW_H + GAP
    }
    {
      const top = sy(y)
      const modeW = (cw - GAP) / 2
      const sansRect = { x: cx, y: top, width: modeW, height: ROW_H }
      const serifRect = { x: cx + modeW + GAP, y: top, width: modeW, height: ROW_H }
      const sansSelected = this.settings.fontId === '' && this.settings.fontMode !== 'serif'
      const serifSelected = this.settings.fontId === '' && this.settings.fontMode === 'serif'
      this.drawRectBg(env, 'settings-font-sans', sansRect, t, sansSelected ? rgba(t.accentSoft) : undefined)
      this.drawRectBg(env, 'settings-font-serif', serifRect, t, serifSelected ? rgba(t.accentSoft) : undefined)
      if (text) {
        text.drawText(env, '黑体', sansRect.x + sansRect.width / 2, top + (ROW_H - FONT_TAB) / 2, FONT_TAB, css(sansSelected ? t.accent : t.ink2), { align: 'center' })
        text.drawText(env, '宋体', serifRect.x + serifRect.width / 2, top + (ROW_H - FONT_TAB) / 2, FONT_TAB, css(serifSelected ? t.accent : t.ink2), { align: 'center' })
      }
      this.rects.set('settings-font-sans', sansRect)
      this.rects.set('settings-font-serif', serifRect)
      y += ROW_H + GAP
    }
    for (const font of this.fontList) {
      const top = sy(y)
      const delW = 88
      const customRect = { x: cx, y: top, width: Math.max(0, cw - delW - GAP), height: ROW_H }
      const delRect = { x: cx + customRect.width + GAP, y: top, width: delW, height: ROW_H }
      const selected = this.settings.fontId === font.id
      this.drawRectBg(env, `settings-font-custom-${font.id}`, customRect, t, selected ? rgba(t.accentSoft) : undefined)
      this.drawRectBg(env, `settings-font-delete-${font.id}`, delRect, t)
      if (text) {
        text.drawText(env, font.name, customRect.x + 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(selected ? t.accent : t.ink), { align: 'left', maxWidth: Math.max(0, customRect.width - 24) })
        text.drawText(env, '删除', delRect.x + delRect.width / 2, top + (ROW_H - FONT_SMALL) / 2, FONT_SMALL, css(t.danger), { align: 'center' })
      }
      this.rects.set(`settings-font-custom-${font.id}`, customRect)
      this.rects.set(`settings-font-delete-${font.id}`, delRect)
      y += ROW_H + GAP
    }
    if (this.fontStatus !== '') {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, this.fontStatus, rect.x + 4, top + (ROW_H - FONT_SMALL) / 2, FONT_SMALL, css(t.ink2), { align: 'left', maxWidth: Math.max(0, cw - 8) })
      }
      this.rects.set('settings-font-status', rect)
      y += ROW_H + GAP
    }

    // ---- #201b2 主题区(排版区下方):标题 + 内置/自定义主题按钮 ----
    {
      const top = sy(y)
      const titleRect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, '主题', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-theme-title', titleRect)
      y += ROW_H + GAP
    }
    {
      const top = sy(y)
      const entries = this.themeEntries()
      entries.forEach((entry, i) => {
        const row = Math.floor(i / THEME_PER_ROW)
        const col = i % THEME_PER_ROW
        const cellW = (cw - GAP * (THEME_PER_ROW - 1)) / THEME_PER_ROW
        const rect = { x: cx + col * (cellW + GAP), y: top + row * (ROW_H + GAP), width: cellW, height: ROW_H }
        const selected = this.settings.theme === entry.themeId
        this.drawRectBg(env, entry.id, rect, t, selected ? rgba(t.accentSoft) : undefined)
        if (text) {
          text.drawText(env, entry.name, rect.x + rect.width / 2, rect.y + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(selected ? t.accent : t.ink), { align: 'center', maxWidth: rect.width - 8 })
        }
        this.rects.set(entry.id, rect)
      })
      const rows = Math.max(1, Math.ceil(entries.length / THEME_PER_ROW))
      y += rows * (ROW_H + GAP)
    }

    // ---- #201b4 更多排版区(主题区之下、错误条之上;旧控件几何/可见性不变) ----
    {
      const top = sy(y)
      const titleRect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, '更多排版', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-more-layout-title', titleRect)
      y += ROW_H + GAP
    }
    // 字距步进:±0.5,clamp 0..4(disabled 规则统一走 isDisabled)。
    y = this.drawStepperRow(env, text, 'settings-letter-spacing-', `字距 ${this.settings.letterSpacing.toFixed(1)}`, y, cx, cw, sy, t)
    // 标题位置:4 个等高按钮(绘制 靠左/居中/隐藏/靠右;语义名 标题靠左/标题居中/标题隐藏/标题靠右)。
    {
      const top = sy(y)
      const btnW = (cw - GAP * 3) / 4
      const modeLabels = ['靠左', '居中', '隐藏', '靠右'] as const
      modeLabels.forEach((label, i) => {
        const rect = { x: cx + i * (btnW + GAP), y: top, width: btnW, height: ROW_H }
        const selected = this.settings.titleMode === i
        this.drawRectBg(env, `settings-title-mode-${i}`, rect, t, selected ? rgba(t.accentSoft) : undefined)
        if (text) {
          text.drawText(env, label, rect.x + rect.width / 2, rect.y + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(selected ? t.accent : t.ink2), { align: 'center', maxWidth: rect.width - 8 })
        }
        this.rects.set(`settings-title-mode-${i}`, rect)
      })
      y += ROW_H + GAP
    }
    // 标题字号步进:±1,clamp 0..8。
    y = this.drawStepperRow(env, text, 'settings-title-size-', `标题字号 +${this.settings.titleSize}`, y, cx, cw, sy, t)
    // 对齐/开关行:4 个等高按钮均分宽(左齐/两端/标点/避头尾;开关选中=当前布尔值)。
    {
      const top = sy(y)
      const btnW = (cw - GAP * 3) / 4
      const cells: Array<{ id: string; label: string; active: boolean }> = [
        { id: 'settings-align-left', label: '左齐', active: this.settings.align === 'left' },
        { id: 'settings-align-justify', label: '两端', active: this.settings.align === 'justify' },
        { id: 'settings-compress-punctuation', label: '标点', active: this.settings.compressPunctuation },
        { id: 'settings-kinsoku', label: '避头尾', active: this.settings.kinsoku },
      ]
      cells.forEach((cell, i) => {
        const rect = { x: cx + i * (btnW + GAP), y: top, width: btnW, height: ROW_H }
        this.drawRectBg(env, cell.id, rect, t, cell.active ? rgba(t.accentSoft) : undefined)
        if (text) {
          text.drawText(env, cell.label, rect.x + rect.width / 2, rect.y + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(cell.active ? t.accent : t.ink2), { align: 'center', maxWidth: rect.width - 8 })
        }
        this.rects.set(cell.id, rect)
      })
      y += ROW_H + GAP
    }

    // ---- #201b5 页面区(更多排版之下、错误条之上;旧控件几何/可见性不变) ----
    {
      const top = sy(y)
      const titleRect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, '页面', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-page-title', titleRect)
      y += ROW_H + GAP
    }
    // 左距/右距步进:各 ±2,clamp 8..48(单侧动)。
    y = this.drawStepperRow(env, text, 'settings-page-left-', `左距 ${this.settings.padding.left}`, y, cx, cw, sy, t)
    y = this.drawStepperRow(env, text, 'settings-page-right-', `右距 ${this.settings.padding.right}`, y, cx, cw, sy, t)
    // 阅读亮度步进:±5,clamp 20..100。
    // 亮度仅全局:本书作用域按钮禁用置灰(dim),值标签带「仅全局」提示。
    y = this.drawStepperRow(env, text, 'settings-page-brightness-', this.brightnessLabel(), y, cx, cw, sy, t, this.scope === 'book')
    // #204a 中文简繁(整行循环按钮:原文→转简体→转繁体;仅全局,本书作用域禁用置灰)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const disabled = this.scope === 'book'
      this.drawRectBg(env, 'settings-chinese-mode', rect, t)
      if (text) {
        const label = CHINESE_MODES.find((m) => m.id === this.settings.chineseMode)?.label ?? '原文'
        text.drawText(
          env,
          `简繁 ${label}${disabled ? ' · 仅全局' : ''}`,
          rect.x + 12,
          top + (ROW_H - FONT_BODY) / 2,
          FONT_BODY,
          css(disabled ? t.ink3 : t.ink),
          { align: 'left' },
        )
      }
      this.rects.set('settings-chinese-mode', rect)
      y += ROW_H + GAP
    }
    // #204a 拼音注音(整行开关;开启 accentSoft 背景;仅全局,本书作用域禁用置灰)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const checked = this.settings.showPinyin
      const disabled = this.scope === 'book'
      this.drawRectBg(env, 'settings-pinyin-toggle', rect, t, checked && !disabled ? rgba(t.accentSoft) : undefined)
      if (text) {
        text.drawText(
          env,
          `拼音注音${disabled ? ' · 仅全局' : ''}`,
          rect.x + 12,
          top + (ROW_H - FONT_BODY) / 2,
          FONT_BODY,
          css(disabled ? t.ink3 : t.ink),
          { align: 'left' },
        )
        text.drawText(
          env,
          checked ? '开' : '关',
          rect.x + rect.width - 12,
          top + (ROW_H - FONT_BODY) / 2,
          FONT_BODY,
          css(disabled ? t.ink3 : checked ? t.accent : t.ink3),
          { align: 'right' },
        )
      }
      this.rects.set('settings-pinyin-toggle', rect)
      y += ROW_H + GAP
    }
    // 恢复页面默认(resetGroup 'page';与「恢复本节默认」同款整行按钮)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      this.drawRectBg(env, 'settings-reset-page', rect, t)
      if (text) {
        text.drawText(env, '恢复页面默认', rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'center' })
      }
      this.rects.set('settings-reset-page', rect)
      y += ROW_H + GAP
    }

    // ---- #201b6 操作区(页面区之下、错误条之上;旧控件几何/可见性不变) ----
    {
      const top = sy(y)
      const titleRect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, '操作', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-operate-title', titleRect)
      y += ROW_H + GAP
    }
    // 自动滚动时长步进:±1,clamp 1..60(走现有 mutate/乐观保存/作用域/onApply 管线)。
    y = this.drawStepperRow(env, text, 'settings-auto-page-', `自动滚动 ${this.settings.autoPageSeconds} 秒`, y, cx, cw, sy, t)
    // 开始/暂停/继续按钮:整行按钮,2 字文字由状态决定(开始/暂停/继续)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      this.drawRectBg(env, 'settings-auto-page', rect, t)
      if (text) {
        const label = autoScrollControlLabel(this.autoScrollStatus())
        text.drawText(env, label, rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.accent), { align: 'center' })
      }
      this.rects.set('settings-auto-page', rect)
      y += ROW_H + GAP
    }

    // ---- #201b7 朗读区(操作区之下、错误条之上;旧控件几何/可见性不变) ----
    {
      const top = sy(y)
      const titleRect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, '朗读', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-speak-title', titleRect)
      y += ROW_H + GAP
    }
    // 引擎行:3 个等高按钮(系统默认/系统引擎/HTTP 接口),当前引擎 selected 高亮。
    {
      const top = sy(y)
      const btnW = (cw - GAP * 2) / 3
      TTS_ENGINES.forEach((engine, i) => {
        const rect = { x: cx + i * (btnW + GAP), y: top, width: btnW, height: ROW_H }
        const id = `settings-tts-engine-${engine}`
        const selected = this.settings.ttsEngine === engine
        this.drawRectBg(env, id, rect, t, selected ? rgba(t.accentSoft) : undefined)
        if (text) {
          text.drawText(env, TTS_ENGINE_LABELS[engine], rect.x + rect.width / 2, rect.y + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(selected ? t.accent : t.ink2), { align: 'center', maxWidth: rect.width - 8 })
        }
        this.rects.set(id, rect)
      })
      y += ROW_H + GAP
    }
    // 音色/规则行(互斥):非 HTTP 引擎显示音色按钮;HTTP 引擎显示规则按钮(无规则 disabled「规则 未配置」)。
    if (this.settings.ttsEngine === 'http') {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const empty = this.settings.ttsHttpRules.length === 0
      this.drawRectBg(env, 'settings-tts-rule', rect, t)
      if (text) {
        const label = empty ? '规则 未配置' : `规则 ${this.ttsRuleName()}`
        text.drawText(env, label, rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(empty ? t.ink3 : t.ink2), { align: 'center', maxWidth: rect.width - 24 })
      }
      this.rects.set('settings-tts-rule', rect)
      y += ROW_H + GAP
    } else {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      this.drawRectBg(env, 'settings-tts-voice', rect, t)
      if (text) {
        text.drawText(env, `音色 ${this.ttsVoiceLabel()}`, rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'center', maxWidth: rect.width - 24 })
      }
      this.rects.set('settings-tts-voice', rect)
      y += ROW_H + GAP
    }
    // 语速步进:±0.1,clamp 0.1..2(边界 disabled 走 isDisabled)。
    y = this.drawStepperRow(env, text, 'settings-tts-rate-', `语速 ${this.settings.ttsRate.toFixed(1)}×`, y, cx, cw, sy, t)
    // 连续朗读:整行开关(左名右开/关,与首行缩进同款)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const checked = this.settings.ttsContinuous
      this.drawRectBg(env, 'settings-tts-continuous', rect, t, checked ? rgba(t.accentSoft) : undefined)
      if (text) {
        text.drawText(env, '连续朗读', rect.x + 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink), { align: 'left' })
        text.drawText(env, checked ? '开' : '关', rect.x + rect.width - 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(checked ? t.accent : t.ink3), { align: 'right' })
      }
      this.rects.set('settings-tts-continuous', rect)
      y += ROW_H + GAP
    }
    // 恢复朗读默认(resetGroup 'speak';与「恢复页面默认」同款整行按钮)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      this.drawRectBg(env, 'settings-reset-speak', rect, t)
      if (text) {
        text.drawText(env, '恢复朗读默认', rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'center' })
      }
      this.rects.set('settings-reset-speak', rect)
      y += ROW_H + GAP
    }

    // ---- #t201b8 替换区(朗读区之下、错误条之上;旧控件几何/可见性不变) ----
    {
      const top = sy(y)
      const titleRect = { x: cx, y: top, width: cw, height: ROW_H }
      if (text) {
        text.drawText(env, '替换', titleRect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'left' })
      }
      this.rects.set('settings-replace-title', titleRect)
      y += ROW_H + GAP
    }
    // 启用替换:整行开关(左名右开/关,与「连续朗读」同款)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const checked = this.settings.replaceEnabled
      this.drawRectBg(env, 'settings-replace-enabled', rect, t, checked ? rgba(t.accentSoft) : undefined)
      if (text) {
        text.drawText(env, '启用替换', rect.x + 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink), { align: 'left' })
        text.drawText(env, checked ? '开' : '关', rect.x + rect.width - 12, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(checked ? t.accent : t.ink3), { align: 'right' })
      }
      this.rects.set('settings-replace-enabled', rect)
      y += ROW_H + GAP
    }
    // 加规则:整行按钮(末尾追加;规则数到上限禁用置灰)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      const disabled = this.isDisabled('settings-replace-add')
      this.drawRectBg(env, 'settings-replace-add', rect, t)
      if (text) {
        text.drawText(env, '加规则', rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(disabled ? t.ink3 : t.ink2), { align: 'center' })
      }
      this.rects.set('settings-replace-add', rect)
      y += ROW_H + GAP
    }
    // 规则列表:每规则一个紧凑块(4 行,块内零 GAP)——摘要行 + 查找/替换输入行(两列,
    // GPU 背景/边框 + 真实原生输入)+ 控件第 1 行(作用域/正则/启用)+ 控件第 2 行(上移/下移/删除)。
    for (const [i, rule] of this.settings.replaceRules.entries()) {
      const blockTop = y
      {
        // 摘要行(块第 1 行;语义不变)。
        const top = sy(blockTop)
        const rect = { x: cx, y: top, width: cw, height: ROW_H }
        if (text) {
          text.drawText(env, this.replaceRuleSummary(i, rule), rect.x + 4, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink3), { align: 'left', maxWidth: Math.max(0, cw - 8) })
        }
        this.rects.set(`settings-replace-summary-${rule.id}`, rect)
      }
      {
        // #t201b9 查找/替换输入行(块第 2 行):GPU 画背景/边框,真实原生输入叠加(NativeInputLayer,几何严格重合)。
        const top = sy(blockTop + ROW_H)
        const inputW = (cw - GAP) / 2
        const patternRect = { x: cx, y: top, width: inputW, height: ROW_H }
        const replacementRect = { x: cx + inputW + GAP, y: top, width: inputW, height: ROW_H }
        this.drawInputBox(env, patternRect, t)
        this.drawInputBox(env, replacementRect, t)
        // 仅注册完整落在 dialog 内的字段(裁剪与 rects 一致);滚出裁剪区的字段由 setFields diff 移除。
        const dlgNow = this.dialogRect
        if (this.rectInsideDialog(patternRect, dlgNow)) {
          nativeSpecs.push({
            id: `settings-replace-pattern-${rule.id}`,
            name: `规则 ${i + 1} 查找内容`,
            kind: 'input',
            x: patternRect.x,
            y: patternRect.y,
            width: patternRect.width,
            height: patternRect.height,
            value: rule.pattern,
            placeholder: '查找内容',
          })
        }
        if (this.rectInsideDialog(replacementRect, dlgNow)) {
          nativeSpecs.push({
            id: `settings-replace-replacement-${rule.id}`,
            name: `规则 ${i + 1} 替换为`,
            kind: 'input',
            x: replacementRect.x,
            y: replacementRect.y,
            width: replacementRect.width,
            height: replacementRect.height,
            value: rule.replacement,
            placeholder: '替换为',
          })
        }
      }
      {
        // 控件第 1 行(块第 3 行):作用域/正则/启用(语义不变)。
        const top = sy(blockTop + ROW_H * 2)
        const btnW = (cw - GAP * 2) / 3
        const scopeId = `settings-replace-scope-${rule.id}`
        const scopeRect = { x: cx, y: top, width: btnW, height: ROW_H }
        this.drawRectBg(env, scopeId, scopeRect, t)
        if (text) {
          text.drawText(env, `作用域 ${replaceScopeLabel(rule.scope)}`, scopeRect.x + btnW / 2, top + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(t.ink2), { align: 'center', maxWidth: btnW - 8 })
        }
        this.rects.set(scopeId, scopeRect)
        const regexId = `settings-replace-regex-${rule.id}`
        const regexRect = { x: cx + btnW + GAP, y: top, width: btnW, height: ROW_H }
        this.drawRectBg(env, regexId, regexRect, t, rule.regex ? rgba(t.accentSoft) : undefined)
        if (text) {
          text.drawText(env, `正则 ${rule.regex ? '开' : '关'}`, regexRect.x + btnW / 2, top + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(rule.regex ? t.accent : t.ink2), { align: 'center', maxWidth: btnW - 8 })
        }
        this.rects.set(regexId, regexRect)
        const enId = `settings-replace-rule-enabled-${rule.id}`
        const enRect = { x: cx + (btnW + GAP) * 2, y: top, width: btnW, height: ROW_H }
        this.drawRectBg(env, enId, enRect, t, rule.enabled ? rgba(t.accentSoft) : undefined)
        if (text) {
          text.drawText(env, `启用 ${rule.enabled ? '开' : '关'}`, enRect.x + btnW / 2, top + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(rule.enabled ? t.accent : t.ink2), { align: 'center', maxWidth: btnW - 8 })
        }
        this.rects.set(enId, enRect)
      }
      {
        // 控件第 2 行(块第 4 行):上移/下移/删除(语义不变)。
        const top = sy(blockTop + ROW_H * 3)
        const btnW = (cw - GAP * 2) / 3
        const moveDefs: Array<[string, string, boolean]> = [
          [`settings-replace-up-${rule.id}`, '上移', this.isDisabled(`settings-replace-up-${rule.id}`)],
          [`settings-replace-down-${rule.id}`, '下移', this.isDisabled(`settings-replace-down-${rule.id}`)],
          [`settings-replace-delete-${rule.id}`, '删除', false],
        ]
        moveDefs.forEach(([id, label, disabled], k) => {
          const rect = { x: cx + k * (btnW + GAP), y: top, width: btnW, height: ROW_H }
          this.drawRectBg(env, id, rect, t)
          if (text) {
            text.drawText(env, label, rect.x + btnW / 2, top + (ROW_H - FONT_PRESET) / 2, FONT_PRESET, css(disabled ? t.ink3 : t.ink2), { align: 'center', maxWidth: btnW - 8 })
          }
          this.rects.set(id, rect)
        })
      }
      y = blockTop + ROW_H * 4 + GAP
    }
    // 恢复替换默认(resetGroup 'replace';与「恢复朗读默认」同款整行按钮)。
    {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ROW_H }
      this.drawRectBg(env, 'settings-reset-replace', rect, t)
      if (text) {
        text.drawText(env, '恢复替换默认', rect.x + rect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink2), { align: 'center' })
      }
      this.rects.set('settings-reset-replace', rect)
      y += ROW_H + GAP
    }

    // ---- 错误条 ----
    if (showError) {
      const top = sy(y)
      const rect = { x: cx, y: top, width: cw, height: ERR_H }
      env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, t.radius.md, rgba(t.dangerSoft))
      this.rects.set('settings-error', rect)
      if (text) {
        text.drawText(env, this.error ?? '', rect.x + 8, top + (ERR_H - FONT_SMALL) / 2, FONT_SMALL, css(t.danger), { align: 'left', maxWidth: Math.max(0, cw - BTN * 2 - GAP * 3) })
      }
      const retryRect = { x: rect.x + rect.width - BTN * 2 - GAP, y: top + (ERR_H - BTN) / 2, width: BTN, height: BTN }
      const reloadRect = { x: rect.x + rect.width - BTN, y: top + (ERR_H - BTN) / 2, width: BTN, height: BTN }
      this.drawRectBg(env, 'settings-retry', retryRect, t)
      this.drawRectBg(env, 'settings-reload', reloadRect, t)
      if (text) {
        text.drawText(env, '重试', retryRect.x + BTN / 2, retryRect.y + (BTN - FONT_SMALL) / 2, FONT_SMALL, css(t.danger), { align: 'center' })
        text.drawText(env, '还原', reloadRect.x + BTN / 2, reloadRect.y + (BTN - FONT_SMALL) / 2, FONT_SMALL, css(t.danger), { align: 'center' })
      }
      this.rects.set('settings-retry', retryRect)
      this.rects.set('settings-reload', reloadRect)
    }

    env.draw.popClip()

    // #t201b1-fix 滚动可见性与命中:先记录全部已绘制控件的内容空间行范围
    // (供 Tab 焦点滚动),再把 rects 过滤为「完整落在 dialogRect 内」——滚出
    // 可见裁剪区的控件(负坐标或超出)不再参与命中/语义/焦点注册,焦点、绘制、
    // 语义 rect、命中四处因此共用同一份裁剪后几何(都来自 this.rects)。
    for (const [id, rect] of this.rects) {
      const y0 = rect.y - py + this.scrollTop
      this.rowBounds.set(id, { y0, y1: y0 + rect.height })
    }
    const dlg = this.dialogRect
    for (const id of Array.from(this.rects.keys())) {
      const rect = this.rects.get(id)
      if (!rect || !this.rectInsideDialog(rect, dlg)) this.rects.delete(id)
    }
    // #t201b1-fix2 焦点不变量:rects 裁剪完成后校验 focusId 是否仍在 rects——
    // 滚轮/拖拽/宿主 resize 把焦点控件滚出裁剪区,或错误条清除删除 retry/reload
    // 节点,都会让 focusId 悬空,语义树 focused=[] 且 Enter/Space 失效。这里重定位
    // 到当前可见可聚焦控件;本帧随后的壳层 syncSemantics 与 rects 共用同一 focusId,
    // 语义树与重绘因此保持一致。
    this.ensureFocusInView()
    // #t201b9 原生字段 diff 同步:滚出裁剪区/删除规则/重置后字段自动移除(setFields diff);
    // 面板关闭时 resetRuntime 已 setFields([]),不会走到这里。
    this.nativeLayer?.setFields(nativeSpecs)
  }

  /** #t201b1-fix: rect 完整落在 dialogRect 内(含边界)才算可见。 */
  private rectInsideDialog(rect: SemanticRect, dlg: SemanticRect | null): boolean {
    if (!dlg) return false
    return (
      rect.x >= dlg.x &&
      rect.y >= dlg.y &&
      rect.x + rect.width <= dlg.x + dlg.width &&
      rect.y + rect.height <= dlg.y + dlg.height
    )
  }

  /** 一行步进控件:减号 | 状态值 | 加号。返回下一行内容 y。 */
  private drawStepperRow(
    env: SceneEnv,
    text: UiTextRenderer | null,
    idPrefix: string,
    valueLabel: string,
    yContent: number,
    cx: number,
    cw: number,
    sy: (contentY: number) => number,
    t: UiTokens,
    dim = false,
  ): number {
    const top = sy(yContent)
    const minusRect = { x: cx, y: top, width: BTN, height: ROW_H }
    const plusRect = { x: cx + cw - BTN, y: top, width: BTN, height: ROW_H }
    const valueRect = { x: minusRect.x + BTN + GAP, y: top, width: Math.max(0, cw - BTN * 2 - GAP * 2), height: ROW_H }
    this.drawRectBg(env, `${idPrefix}minus`, minusRect, t)
    this.drawRectBg(env, `${idPrefix}plus`, plusRect, t)
    // 图标:减号一条线;加号两条线。dim(如本书作用域的仅全局亮度)置灰绘制。
    const iconColor = rgba(dim ? t.ink3 : t.ink2)
    const mcy = minusRect.y + ROW_H / 2
    const mcx = minusRect.x + BTN / 2
    env.draw.line(mcx - 8, mcy, mcx + 8, mcy, 2, iconColor)
    const pcx = plusRect.x + BTN / 2
    const pcy = plusRect.y + ROW_H / 2
    env.draw.line(pcx - 8, pcy, pcx + 8, pcy, 2, iconColor)
    env.draw.line(pcx, pcy - 8, pcx, pcy + 8, 2, iconColor)
    if (text) {
      text.drawText(env, valueLabel, valueRect.x + valueRect.width / 2, top + (ROW_H - FONT_BODY) / 2, FONT_BODY, css(t.ink), { align: 'center', maxWidth: valueRect.width })
    }
    this.rects.set(`${idPrefix}value`, valueRect)
    this.rects.set(`${idPrefix}minus`, minusRect)
    this.rects.set(`${idPrefix}plus`, plusRect)
    return yContent + ROW_H + GAP
  }

  private drawTab(
    env: SceneEnv,
    text: UiTextRenderer | null,
    id: string,
    rect: SemanticRect,
    label: string,
    selected: boolean,
    t: UiTokens,
    disabled = false,
  ): void {
    if (this.focusId === id) {
      env.draw.roundRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6, t.radius.md + 2, rgba(t.accentSoft))
    }
    env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, t.radius.md, rgba(selected ? t.accentSoft : t.paper2))
    if (text) {
      text.drawText(env, label, rect.x + rect.width / 2, rect.y + (ROW_H - FONT_TAB) / 2, FONT_TAB, css(disabled ? t.ink3 : selected ? t.accent : t.ink2), { align: 'center' })
    }
  }

  /** 控件底(焦点环 + 圆角底)。 */
  /** #t201b9 原生输入框背景:GPU 画 paper2 底 + line 边框(真实输入以相同几何、相同 token 叠加,
   *  nativeFieldStyle 同底/边框/圆角,视觉无缝;draw 无圆角描边原语,边框用四边 1px 线)。 */
  private drawInputBox(env: SceneEnv, rect: SemanticRect, t: UiTokens): void {
    env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, t.radius.sm, rgba(t.paper2))
    const inset = t.radius.sm
    const b = rgba(t.line)
    env.draw.line(rect.x + inset, rect.y, rect.x + rect.width - inset, rect.y, 1, b)
    env.draw.line(rect.x + inset, rect.y + rect.height, rect.x + rect.width - inset, rect.y + rect.height, 1, b)
    env.draw.line(rect.x, rect.y + inset, rect.x, rect.y + rect.height - inset, 1, b)
    env.draw.line(rect.x + rect.width, rect.y + inset, rect.x + rect.width, rect.y + rect.height - inset, 1, b)
  }

  private drawRectBg(env: SceneEnv, id: string, rect: SemanticRect, t: UiTokens, fill?: RGBA): void {
    if (this.focusId === id) {
      env.draw.roundRect(rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6, t.radius.md + 2, rgba(t.accentSoft))
    }
    env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, t.radius.md, fill ?? rgba(t.paper2))
  }

  // ---------- 语义节点 ----------

  /** 面板打开时的语义节点(仅 settings-*;壳层据此整批替换注册表)。 */
  nodes(): SemanticNode[] {
    const nodes: SemanticNode[] = []
    if (!this.openFlag || !this.dialogRect) return nodes
    const r = (id: string): SemanticRect | undefined => this.rects.get(id)
    const st = (id: string): { focused: boolean } => ({ focused: this.focusId === id })
    // #t201b1-fix: rect 不在可见裁剪区内的控件/状态行(draw 已过滤掉)不注册——
    // 不出现负坐标或超出 dialogRect 的语义节点。
    const add = (node: SemanticNode): void => {
      if (node.bounds !== undefined) nodes.push(node)
    }
    nodes.push({
      id: 'settings-dialog',
      role: 'dialog',
      name: '阅读设置',
      bounds: this.dialogRect,
      states: { modal: true },
    })
    add({ id: 'settings-title', role: 'heading', name: '阅读设置', bounds: r('settings-title') })
    add({ id: 'settings-close', role: 'button', name: '关闭', bounds: r('settings-close'), states: st('settings-close') })
    add({
      id: 'settings-scope-global',
      role: 'tab',
      name: '全局',
      bounds: r('settings-scope-global'),
      states: { ...st('settings-scope-global'), selected: this.scope === 'global' },
    })
    add({
      id: 'settings-scope-book',
      role: 'tab',
      name: '本书',
      bounds: r('settings-scope-book'),
      states: { ...st('settings-scope-book'), selected: this.scope === 'book', disabled: !this.bookId },
    })
    if (this.scope === 'book') {
      add({
        id: 'settings-book-status',
        role: 'status',
        name: this.bookOverridden ? '本书已自定义' : '本书跟随全局设置',
        bounds: r('settings-book-status'),
      })
      if (this.bookOverridden) {
        add({ id: 'settings-restore-global', role: 'button', name: '恢复全局', bounds: r('settings-restore-global'), states: st('settings-restore-global') })
      }
    }
    for (const preset of READER_PRESETS) {
      add({
        id: `settings-preset-${preset.key}`,
        role: 'button',
        name: preset.name,
        bounds: r(`settings-preset-${preset.key}`),
        states: st(`settings-preset-${preset.key}`),
      })
    }
    add({ id: 'settings-font-size-value', role: 'status', name: `字号 ${this.settings.fontSize}`, bounds: r('settings-font-size-value') })
    add({
      id: 'settings-font-size-minus',
      role: 'button',
      name: '字号减小',
      bounds: r('settings-font-size-minus'),
      states: { ...st('settings-font-size-minus'), disabled: this.isDisabled('settings-font-size-minus') },
    })
    add({
      id: 'settings-font-size-plus',
      role: 'button',
      name: '字号增大',
      bounds: r('settings-font-size-plus'),
      states: { ...st('settings-font-size-plus'), disabled: this.isDisabled('settings-font-size-plus') },
    })
    add({ id: 'settings-line-spacing-value', role: 'status', name: `行距 ${this.settings.lineSpacing.toFixed(1)}`, bounds: r('settings-line-spacing-value') })
    add({
      id: 'settings-line-spacing-minus',
      role: 'button',
      name: '行距减小',
      bounds: r('settings-line-spacing-minus'),
      states: { ...st('settings-line-spacing-minus'), disabled: this.isDisabled('settings-line-spacing-minus') },
    })
    add({
      id: 'settings-line-spacing-plus',
      role: 'button',
      name: '行距增大',
      bounds: r('settings-line-spacing-plus'),
      states: { ...st('settings-line-spacing-plus'), disabled: this.isDisabled('settings-line-spacing-plus') },
    })
    add({ id: 'settings-paragraph-spacing-value', role: 'status', name: `段间距 ${this.settings.paragraphSpacing}`, bounds: r('settings-paragraph-spacing-value') })
    add({
      id: 'settings-paragraph-spacing-minus',
      role: 'button',
      name: '段间距减小',
      bounds: r('settings-paragraph-spacing-minus'),
      states: { ...st('settings-paragraph-spacing-minus'), disabled: this.isDisabled('settings-paragraph-spacing-minus') },
    })
    add({
      id: 'settings-paragraph-spacing-plus',
      role: 'button',
      name: '段间距增大',
      bounds: r('settings-paragraph-spacing-plus'),
      states: { ...st('settings-paragraph-spacing-plus'), disabled: this.isDisabled('settings-paragraph-spacing-plus') },
    })
    add({
      id: 'settings-indent-toggle',
      role: 'button',
      name: '首行缩进',
      bounds: r('settings-indent-toggle'),
      states: { ...st('settings-indent-toggle'), checked: this.settings.indent > 0 },
    })
    add({ id: 'settings-reset-layout', role: 'button', name: '恢复本节默认', bounds: r('settings-reset-layout'), states: st('settings-reset-layout') })
    // #201b3a 字体区:标题 + 黑体/宋体 + 上传字体(#201b3b) + 自定义字体(选择/删除)+ 状态(仅有提示时注册)。
    add({ id: 'settings-font-title', role: 'heading', name: '字体', bounds: r('settings-font-title') })
    add({
      id: 'settings-font-sans',
      role: 'button',
      name: '黑体',
      bounds: r('settings-font-sans'),
      states: { ...st('settings-font-sans'), selected: this.settings.fontId === '' && this.settings.fontMode !== 'serif' },
    })
    add({
      id: 'settings-font-serif',
      role: 'button',
      name: '宋体',
      bounds: r('settings-font-serif'),
      states: { ...st('settings-font-serif'), selected: this.settings.fontId === '' && this.settings.fontMode === 'serif' },
    })
    // #201b3b 上传字体按钮(上传中禁用并跳过焦点)。
    add({
      id: 'settings-font-upload',
      role: 'button',
      name: '上传字体',
      bounds: r('settings-font-upload'),
      states: { ...st('settings-font-upload'), disabled: this.fontUploading },
    })
    for (const font of this.fontList) {
      add({
        id: `settings-font-custom-${font.id}`,
        role: 'button',
        name: font.name,
        bounds: r(`settings-font-custom-${font.id}`),
        states: { ...st(`settings-font-custom-${font.id}`), selected: this.settings.fontId === font.id },
      })
      add({
        id: `settings-font-delete-${font.id}`,
        role: 'button',
        name: `删除字体：${font.name}`,
        bounds: r(`settings-font-delete-${font.id}`),
        states: st(`settings-font-delete-${font.id}`),
      })
    }
    if (this.fontStatus !== '') {
      add({ id: 'settings-font-status', role: 'status', name: this.fontStatus, bounds: r('settings-font-status') })
    }
    // #201b2 主题区:标题 + 内置/自定义主题按钮(selected = 当前选中主题)。
    add({ id: 'settings-theme-title', role: 'heading', name: '主题', bounds: r('settings-theme-title') })
    for (const entry of this.themeEntries()) {
      add({
        id: entry.id,
        role: 'button',
        name: entry.name,
        bounds: r(entry.id),
        states: { ...st(entry.id), selected: this.settings.theme === entry.themeId },
      })
    }
    // #201b4 更多排版区:标题 + 字距 + 标题位置 + 标题字号 + 对齐/开关。
    add({ id: 'settings-more-layout-title', role: 'heading', name: '更多排版', bounds: r('settings-more-layout-title') })
    add({ id: 'settings-letter-spacing-value', role: 'status', name: `字距 ${this.settings.letterSpacing.toFixed(1)}`, bounds: r('settings-letter-spacing-value') })
    add({
      id: 'settings-letter-spacing-minus',
      role: 'button',
      name: '字距减小',
      bounds: r('settings-letter-spacing-minus'),
      states: { ...st('settings-letter-spacing-minus'), disabled: this.isDisabled('settings-letter-spacing-minus') },
    })
    add({
      id: 'settings-letter-spacing-plus',
      role: 'button',
      name: '字距增大',
      bounds: r('settings-letter-spacing-plus'),
      states: { ...st('settings-letter-spacing-plus'), disabled: this.isDisabled('settings-letter-spacing-plus') },
    })
    const titleModeNames = ['标题靠左', '标题居中', '标题隐藏', '标题靠右'] as const
    titleModeNames.forEach((name, i) => {
      add({
        id: `settings-title-mode-${i}`,
        role: 'button',
        name,
        bounds: r(`settings-title-mode-${i}`),
        states: { ...st(`settings-title-mode-${i}`), selected: this.settings.titleMode === i },
      })
    })
    add({ id: 'settings-title-size-value', role: 'status', name: `标题字号 +${this.settings.titleSize}`, bounds: r('settings-title-size-value') })
    add({
      id: 'settings-title-size-minus',
      role: 'button',
      name: '标题字号减小',
      bounds: r('settings-title-size-minus'),
      states: { ...st('settings-title-size-minus'), disabled: this.isDisabled('settings-title-size-minus') },
    })
    add({
      id: 'settings-title-size-plus',
      role: 'button',
      name: '标题字号增大',
      bounds: r('settings-title-size-plus'),
      states: { ...st('settings-title-size-plus'), disabled: this.isDisabled('settings-title-size-plus') },
    })
    add({
      id: 'settings-align-left',
      role: 'button',
      name: '左对齐',
      bounds: r('settings-align-left'),
      states: { ...st('settings-align-left'), selected: this.settings.align === 'left' },
    })
    add({
      id: 'settings-align-justify',
      role: 'button',
      name: '两端对齐',
      bounds: r('settings-align-justify'),
      states: { ...st('settings-align-justify'), selected: this.settings.align === 'justify' },
    })
    add({
      id: 'settings-compress-punctuation',
      role: 'button',
      name: '标点压缩',
      bounds: r('settings-compress-punctuation'),
      states: { ...st('settings-compress-punctuation'), checked: this.settings.compressPunctuation },
    })
    add({
      id: 'settings-kinsoku',
      role: 'button',
      name: '避头尾',
      bounds: r('settings-kinsoku'),
      states: { ...st('settings-kinsoku'), checked: this.settings.kinsoku },
    })
    // #201b5 页面区:标题 + 左距 + 右距 + 阅读亮度 + 恢复页面默认。
    add({ id: 'settings-page-title', role: 'heading', name: '页面', bounds: r('settings-page-title') })
    add({ id: 'settings-page-left-value', role: 'status', name: `左距 ${this.settings.padding.left}`, bounds: r('settings-page-left-value') })
    add({
      id: 'settings-page-left-minus',
      role: 'button',
      name: '左距减小',
      bounds: r('settings-page-left-minus'),
      states: { ...st('settings-page-left-minus'), disabled: this.isDisabled('settings-page-left-minus') },
    })
    add({
      id: 'settings-page-left-plus',
      role: 'button',
      name: '左距增大',
      bounds: r('settings-page-left-plus'),
      states: { ...st('settings-page-left-plus'), disabled: this.isDisabled('settings-page-left-plus') },
    })
    add({ id: 'settings-page-right-value', role: 'status', name: `右距 ${this.settings.padding.right}`, bounds: r('settings-page-right-value') })
    add({
      id: 'settings-page-right-minus',
      role: 'button',
      name: '右距减小',
      bounds: r('settings-page-right-minus'),
      states: { ...st('settings-page-right-minus'), disabled: this.isDisabled('settings-page-right-minus') },
    })
    add({
      id: 'settings-page-right-plus',
      role: 'button',
      name: '右距增大',
      bounds: r('settings-page-right-plus'),
      states: { ...st('settings-page-right-plus'), disabled: this.isDisabled('settings-page-right-plus') },
    })
    add({ id: 'settings-page-brightness-value', role: 'status', name: this.brightnessLabel(), bounds: r('settings-page-brightness-value') })
    add({
      id: 'settings-page-brightness-minus',
      role: 'button',
      name: '亮度减小',
      bounds: r('settings-page-brightness-minus'),
      states: { ...st('settings-page-brightness-minus'), disabled: this.isDisabled('settings-page-brightness-minus') },
    })
    add({
      id: 'settings-page-brightness-plus',
      role: 'button',
      name: '亮度增大',
      bounds: r('settings-page-brightness-plus'),
      states: { ...st('settings-page-brightness-plus'), disabled: this.isDisabled('settings-page-brightness-plus') },
    })
    // #204a 中文简繁(循环按钮)+ 拼音注音(开关):仅全局字段;本书作用域禁用,名称带「 · 仅全局」。
    const chineseDisabled = this.isDisabled('settings-chinese-mode')
    const chineseLabel = CHINESE_MODES.find((m) => m.id === this.settings.chineseMode)?.label ?? '原文'
    add({
      id: 'settings-chinese-mode',
      role: 'button',
      name: `简繁 ${chineseLabel}${chineseDisabled ? ' · 仅全局' : ''}`,
      bounds: r('settings-chinese-mode'),
      states: { ...st('settings-chinese-mode'), disabled: chineseDisabled },
    })
    add({
      id: 'settings-pinyin-toggle',
      role: 'button',
      name: `拼音注音${this.isDisabled('settings-pinyin-toggle') ? ' · 仅全局' : ''}`,
      bounds: r('settings-pinyin-toggle'),
      states: {
        ...st('settings-pinyin-toggle'),
        checked: this.settings.showPinyin,
        disabled: this.isDisabled('settings-pinyin-toggle'),
      },
    })
    add({ id: 'settings-reset-page', role: 'button', name: '恢复页面默认', bounds: r('settings-reset-page'), states: st('settings-reset-page') })
    // #201b6 操作区:标题 + 时长步进 + 开始/暂停/继续按钮(name 含「自动滚动」+当前按钮文字)。
    add({ id: 'settings-operate-title', role: 'heading', name: '操作', bounds: r('settings-operate-title') })
    add({ id: 'settings-auto-page-value', role: 'status', name: `自动滚动 ${this.settings.autoPageSeconds} 秒`, bounds: r('settings-auto-page-value') })
    add({
      id: 'settings-auto-page-minus',
      role: 'button',
      name: '自动滚动时长减小',
      bounds: r('settings-auto-page-minus'),
      states: { ...st('settings-auto-page-minus'), disabled: this.isDisabled('settings-auto-page-minus') },
    })
    add({
      id: 'settings-auto-page-plus',
      role: 'button',
      name: '自动滚动时长增大',
      bounds: r('settings-auto-page-plus'),
      states: { ...st('settings-auto-page-plus'), disabled: this.isDisabled('settings-auto-page-plus') },
    })
    add({
      id: 'settings-auto-page',
      role: 'button',
      name: `自动滚动${autoScrollControlLabel(this.autoScrollStatus())}`,
      bounds: r('settings-auto-page'),
      states: st('settings-auto-page'),
    })
    // #201b7 朗读区:标题 + 引擎 3 按钮(selected)+ 音色/规则按钮(互斥)+ 语速 status/步进 + 连续(checked)+ 恢复朗读默认。
    add({ id: 'settings-speak-title', role: 'heading', name: '朗读', bounds: r('settings-speak-title') })
    for (const engine of TTS_ENGINES) {
      const id = `settings-tts-engine-${engine}`
      add({
        id,
        role: 'button',
        name: TTS_ENGINE_LABELS[engine],
        bounds: r(id),
        states: { ...st(id), selected: this.settings.ttsEngine === engine },
      })
    }
    if (this.settings.ttsEngine === 'http') {
      const empty = this.settings.ttsHttpRules.length === 0
      add({
        id: 'settings-tts-rule',
        role: 'button',
        name: empty ? '规则 未配置' : `规则 ${this.ttsRuleName()}`,
        bounds: r('settings-tts-rule'),
        states: { ...st('settings-tts-rule'), disabled: this.isDisabled('settings-tts-rule') },
      })
    } else {
      add({
        id: 'settings-tts-voice',
        role: 'button',
        name: `音色 ${this.ttsVoiceLabel()}`,
        bounds: r('settings-tts-voice'),
        states: st('settings-tts-voice'),
      })
    }
    add({ id: 'settings-tts-rate-value', role: 'status', name: `语速 ${this.settings.ttsRate.toFixed(1)}×`, bounds: r('settings-tts-rate-value') })
    add({
      id: 'settings-tts-rate-minus',
      role: 'button',
      name: '语速减小',
      bounds: r('settings-tts-rate-minus'),
      states: { ...st('settings-tts-rate-minus'), disabled: this.isDisabled('settings-tts-rate-minus') },
    })
    add({
      id: 'settings-tts-rate-plus',
      role: 'button',
      name: '语速增大',
      bounds: r('settings-tts-rate-plus'),
      states: { ...st('settings-tts-rate-plus'), disabled: this.isDisabled('settings-tts-rate-plus') },
    })
    add({
      id: 'settings-tts-continuous',
      role: 'button',
      name: '连续朗读',
      bounds: r('settings-tts-continuous'),
      states: { ...st('settings-tts-continuous'), checked: this.settings.ttsContinuous },
    })
    add({ id: 'settings-reset-speak', role: 'button', name: '恢复朗读默认', bounds: r('settings-reset-speak'), states: st('settings-reset-speak') })
    // #t201b8 替换区:标题 + 启用替换(checked)+ 加规则(满 500 disabled)+ 每条规则(摘要 status + 作用域/正则/启用 + 上移/下移/删除)+ 恢复替换默认。
    add({ id: 'settings-replace-title', role: 'heading', name: '替换', bounds: r('settings-replace-title') })
    add({
      id: 'settings-replace-enabled',
      role: 'button',
      name: '启用替换',
      bounds: r('settings-replace-enabled'),
      states: { ...st('settings-replace-enabled'), checked: this.settings.replaceEnabled },
    })
    add({
      id: 'settings-replace-add',
      role: 'button',
      name: '加规则',
      bounds: r('settings-replace-add'),
      states: { ...st('settings-replace-add'), disabled: this.isDisabled('settings-replace-add') },
    })
    for (const [i, rule] of this.settings.replaceRules.entries()) {
      add({ id: `settings-replace-summary-${rule.id}`, role: 'status', name: this.replaceRuleSummary(i, rule), bounds: r(`settings-replace-summary-${rule.id}`) })
      add({
        id: `settings-replace-scope-${rule.id}`,
        role: 'button',
        name: `作用域 ${replaceScopeLabel(rule.scope)}`,
        bounds: r(`settings-replace-scope-${rule.id}`),
        states: st(`settings-replace-scope-${rule.id}`),
      })
      add({
        id: `settings-replace-regex-${rule.id}`,
        role: 'button',
        name: '正则',
        bounds: r(`settings-replace-regex-${rule.id}`),
        states: { ...st(`settings-replace-regex-${rule.id}`), checked: rule.regex },
      })
      add({
        id: `settings-replace-rule-enabled-${rule.id}`,
        role: 'button',
        name: '启用',
        bounds: r(`settings-replace-rule-enabled-${rule.id}`),
        states: { ...st(`settings-replace-rule-enabled-${rule.id}`), checked: rule.enabled },
      })
      add({
        id: `settings-replace-up-${rule.id}`,
        role: 'button',
        name: '上移',
        bounds: r(`settings-replace-up-${rule.id}`),
        states: { ...st(`settings-replace-up-${rule.id}`), disabled: this.isDisabled(`settings-replace-up-${rule.id}`) },
      })
      add({
        id: `settings-replace-down-${rule.id}`,
        role: 'button',
        name: '下移',
        bounds: r(`settings-replace-down-${rule.id}`),
        states: { ...st(`settings-replace-down-${rule.id}`), disabled: this.isDisabled(`settings-replace-down-${rule.id}`) },
      })
      add({
        id: `settings-replace-delete-${rule.id}`,
        role: 'button',
        name: '删除',
        bounds: r(`settings-replace-delete-${rule.id}`),
        states: st(`settings-replace-delete-${rule.id}`),
      })
    }
    add({ id: 'settings-reset-replace', role: 'button', name: '恢复替换默认', bounds: r('settings-reset-replace'), states: st('settings-reset-replace') })
    if (this.error !== null) {
      add({ id: 'settings-error', role: 'alert', name: this.error, bounds: r('settings-error'), states: { error: true } })
      add({ id: 'settings-retry', role: 'button', name: '重试', bounds: r('settings-retry'), states: st('settings-retry') })
      add({ id: 'settings-reload', role: 'button', name: '还原', bounds: r('settings-reload'), states: st('settings-reload') })
    }
    return nodes
  }
}
