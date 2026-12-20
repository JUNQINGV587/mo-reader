/**
 * #201a 阅读器壳层(ReaderShell):墨读规格 #194 / 实施票 #201。
 *
 * 把 ReaderScene 包进共享 WebGL2 渲染层,在其上绘制并管理三块壳层 UI:
 * - bars:触屏/窄视口的上下横条(顶条 返回/搜索/更多 + 书名章题,底条 目录/设置 + 全书进度);
 * - rail:电脑宽视口的右侧竖排工具条(返回/目录/搜索/设置/夜间/全屏/更多);
 * - more:「更多」面板(条目来自 morePanelEntries,纯逻辑在 reader-more.ts)。
 *
 * 壳层只画 UI 与语义节点,不改正文渲染:ReaderScene 原样 mount/draw/input;
 * 点按动作码 0(菜单)由壳层吞掉并切换 bars 显隐,其余动作码原样转发。
 * 模式判定复用 reader-bar.ts(usesReaderBarChrome/usesReaderRailChrome),
 * 标题/进度文案复用 readerBarTitle/formatBookPercent,不另造语义。
 */

import { ReaderScene } from './reader-scene'
import type { ReaderSceneOptions, ReaderSceneStateView } from './reader-scene'
import type { RenderInputEvent, RenderScene, RGBA, SceneEnv } from './types'
import { SemanticRegistry } from './ui-semantic'
import type { SemanticNode, SemanticRect } from './ui-semantic'
import { UiTextRenderer } from './ui-text'
import { FontManager, fontSpec, SYSTEM_FONT_STACK } from './text-fonts'
import { resolveUiTheme } from './ui-tokens'
import type { UiRgb, UiTokens } from './ui-tokens'
import {
  clampBookPercent,
  formatBookPercent,
  readerBarTitle,
  usesReaderBarChrome,
  usesReaderRailChrome,
} from '../../core/reader/reader-bar'
import { morePanelEntries } from '../../core/reader/reader-more'
import type { ReaderMoreAction, ReaderMoreEntry, ReaderMoreState } from '../../core/reader/reader-more'
import { ReaderSettingsPanel, themeToSceneTheme } from './reader-settings'
import type { ReaderSettingsCall, ReaderSettingsScope, ReaderSettingsView } from './reader-settings'

// ---------- 布局常量(逻辑 CSS px) ----------

/** 上/下横条高度。 */
const BAR_H = 48
/** 按钮命中区(44px 最小触点)。 */
const BTN = 44
/** rail 竖条宽度。 */
const RAIL_W = 52
/** rail 按钮纵向间距(按钮顶边依次 +48)。 */
const RAIL_STEP = 48
/** 更多面板宽、行高、内边距。 */
const PANEL_W = 320
const PANEL_ROW_H = 48
const PANEL_PAD = 8
/** 拖动取消阈值(与 ReaderScene 同口径):超过即视为拖动,不触发点按。 */
const DRAG_SLOP = 8

const FONT_TITLE = 16
const FONT_PROGRESS = 12
const FONT_ENTRY = 15

// ---------- 颜色工具(与 ui-controls 同口径,未导出故本地重写) ----------

function css(rgb: UiRgb): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}
function rgba(rgb: UiRgb, a = 255): RGBA {
  return [rgb[0], rgb[1], rgb[2], a]
}

// ---------- 对外类型 ----------

export interface ReaderShellOptions extends ReaderSceneOptions {
  /** 书名(顶条标题 = 书名 · 章题)。 */
  bookName: string
  /** 全书进度百分比 0..100(底条右侧「全书 NN%」)。 */
  bookPercent?: number
  /** 粗指针(触屏)判定;缺省 false。 */
  pointerCoarse?: boolean
  /** bars 模式初始是否显示壳层;缺省 false(首点/点按切换出现)。 */
  initialChromeVisible?: boolean
  /** 夜间模式当前态(外部状态,壳层只上报不改动)。 */
  nightActive?: boolean
  /** more 面板初始状态(缺省字段由壳层按 reader 状态推导)。 */
  moreState?: Partial<ReaderMoreState>
  /** UI 主题令牌(默认 light)。 */
  uiTheme?: 'light' | 'sepia' | 'dark'
  /** 顶条返回。 */
  onBack?: () => void
  /** 顶条搜索。 */
  onSearch?: () => void
  /** 底条目录。 */
  onToc?: () => void
  /** 底条设置。 */
  onOpenSettings?: () => void
  /** rail 全屏(只上报,不调 fullscreen API)。 */
  onFullscreen?: () => void
  /** rail 夜间切换(只上报,不改内部状态)。 */
  onNightToggle?: () => void
  /** more 面板条目动作。 */
  onMoreAction?: (action: ReaderMoreAction) => void
  /**
   * #201b1 设置桥:给了则点 shell-settings 在壳层内打开 GPU 绘制的设置面板
   * (模态,输入全给面板);没给则 shell-settings 只调用 onOpenSettings(t201a 行为不变)。
   */
  settingsBridge?: {
    call: ReaderSettingsCall
    bookId?: string
    initialScope?: ReaderSettingsScope
    scopeStorageKey?: string
    onScopeChange?: (scope: ReaderSettingsScope) => void
    /** #201b7 注入浏览器音色列表(面板音色按钮循环用);缺省 [](只剩「自动」)。 */
    ttsVoices?: Array<{ voiceURI: string; name: string; lang: string }>
    /** #t201b9 原生输入叠层宿主(如 #shell-host,position:relative);透传给设置面板。未注入时无原生字段。 */
    nativeHost?: HTMLElement
  }
}

/** statePublic() 返回形状;reader 为内层 ReaderScene 的状态原样透出。 */
export interface ReaderShellStateView {
  chromeMode: 'bars' | 'rail'
  chromeVisible: boolean
  moreOpen: boolean
  title: string
  chapterIndex: number | null
  bookPercent: number
  nightActive: boolean
  moreEntries: ReaderMoreEntry[]
  /** 设置面板视图(实时);无 settingsBridge 为 null。 */
  settings: ReaderSettingsView | null
  reader: ReaderSceneStateView
}

/** 壳层内部按钮 id(语义节点同名)。 */
type ShellButtonId =
  | 'shell-back'
  | 'shell-search'
  | 'shell-more'
  | 'shell-toc'
  | 'shell-settings'
  | 'shell-night'
  | 'shell-fullscreen'

/** 一次按压的跟踪(同一控件按下→释放才触发)。 */
interface ShellPress {
  id: string
  x0: number
  y0: number
  moved: boolean
}

export class ReaderShell implements RenderScene {
  readonly id = 'reader-shell'
  readonly registry = new SemanticRegistry()
  /** 内层阅读场景(只读持有;壳层不改其设置、不重排正文)。 */
  readonly reader: ReaderScene

  private readonly options: ReaderShellOptions
  private env: SceneEnv | null = null
  private text: UiTextRenderer | null = null
  private fonts: FontManager | null = null
  private tokens: UiTokens

  /** 当前模式('bars' | 'rail');null 表示尚未按真实视口判定过(首帧前)。 */
  private lastMode: 'bars' | 'rail' | null = null
  private chromeVisible: boolean
  private moreOpen = false
  private focusId: string | null = null
  private press: ShellPress | null = null

  private bookName: string
  private bookPercentRaw: number
  private pointerCoarse: boolean
  private nightActive: boolean
  private moreStateUser: Partial<ReaderMoreState>

  /** 本帧布局:按钮/面板/条目/标题/进度的语义边界,与绘制逐一对应。 */
  private layoutButtons = new Map<string, SemanticRect>()
  private layoutPanel: SemanticRect | null = null
  private layoutEntries = new Map<string, SemanticRect>()
  private layoutTitle: SemanticRect | null = null
  private layoutProgress: SemanticRect | null = null

  /** 语义同步签名:chrome/面板/标题/进度/焦点/环境宽高/布局几何变化才重建节点。 */
  private semSig = ''

  /** 设置面板(给了 settingsBridge 才创建)。 */
  private settingsPanel: ReaderSettingsPanel | null = null

  constructor(options: ReaderShellOptions) {
    this.options = options
    this.bookName = options.bookName ?? ''
    this.bookPercentRaw = clampBookPercent(options.bookPercent ?? 0)
    this.pointerCoarse = options.pointerCoarse ?? false
    this.nightActive = options.nightActive ?? false
    this.moreStateUser = { ...(options.moreState ?? {}) }
    this.chromeVisible = options.initialChromeVisible ?? false
    this.tokens = resolveUiTheme(options.uiTheme)
    // 点按动作码 0(菜单)由壳层吞掉并切换 bars 显隐;其余原样转发。
    this.reader = new ReaderScene({
      ...options,
      onTapAction: (code) => {
        if (code === 0) {
          this.onCenterTapAction()
        } else {
          options.onTapAction?.(code)
        }
      },
    })
    if (options.settingsBridge) {
      const bridge = options.settingsBridge
      this.settingsPanel = new ReaderSettingsPanel({
        call: bridge.call,
        // #t201b9 原生输入叠层宿主透传(未注入时面板无原生字段,行为与 base 一致)。
        nativeHost: bridge.nativeHost,
        bookId: bridge.bookId,
        initialScope: bridge.initialScope,
        scopeStorageKey: bridge.scopeStorageKey,
        onScopeChange: bridge.onScopeChange,
        // 应用设置:转发内层 ReaderScene(保锚重排);load/乐观修改/重载/重置成功都会回调。
        onApply: (settings) => {
          this.reader.setSettings({
            fontSize: settings.fontSize,
            lineHeight: Math.round(settings.fontSize * settings.lineSpacing),
            paragraphSpacing: settings.paragraphSpacing,
            // #201b4 更多排版字段:同一 setSettings 调用下发(保锚重排路径不变)。
            letterSpacing: settings.letterSpacing,
            indent: settings.indent > 0,
            align: settings.align,
            titleMode: settings.titleMode,
            titleSize: settings.titleSize,
            compressPunctuation: settings.compressPunctuation,
            kinsoku: settings.kinsoku,
            // #201b5 页面字段:左右边距(核心 padding 的 left/right 分量)+ 阅读亮度。
            // 边距变化走 setSettings 保锚重排;仅亮度变化时场景只重绘不跳锚。
            padding: { left: settings.padding.left, right: settings.padding.right },
            readerBrightness: settings.readerBrightness,
          })
          // #201b2 主题:themeToSceneTheme 把主题 id 解析成 RGBA(paper/text),
          // setReaderTheme 同锚重排并重建字形图集(与当前主题相同即 no-op)。
          this.reader.setReaderTheme(themeToSceneTheme(settings.theme, settings.customThemes))
          // #201b3a 字型:sans/serif 基础栈切换(与当前模式相同即 no-op;保锚重排)。
          this.reader.setReaderFontMode(settings.fontMode)
          // #201b6 自动滚动时长:设置变化即下发生效(运行中重新计时,暂停中改值也即时保存)。
          this.reader.setAutoScrollSeconds(settings.autoPageSeconds)
        },
        // #201b3a 自定义字体:应用到 GPU 阅读(FontFace 注册 + 保锚重排);false → 面板回退默认并提示。
        onApplyCustomFont: async ({ id, family, dataBase64 }) => this.reader.setReaderCustomFont(id, family, dataBase64),
        // #201b3a 清除自定义字体:场景回落基础栈(从无自定义 → no-op)。
        onClearCustomFont: () => this.reader.clearReaderCustomFont(),
        onStateChange: () => this.requestFrame(),
        onClosed: () => {
          // #201b6 关闭面板清除 settings 暂停原因(无其它暂停原因且非 userPaused 时自动恢复)。
          this.reader.setAutoScrollPause('settings', false)
          // 关闭后恢复壳层焦点到 shell-settings。
          this.focusId = 'shell-settings'
          this.requestFrame()
        },
        // #201b6 自动滚动接通:面板读场景自动滚动状态;按钮动作由壳层派发(start/resume 先关面板清 settings 暂停原因)。
        getAutoScrollStatus: () => this.reader.statePublic().autoScroll.status,
        onAutoScrollAction: (action) => this.handleAutoScrollAction(action),
        // #201b7 音色列表:桥注入 settingsBridge.ttsVoices(缺省 []);面板只做设置 UI,不调 speechSynthesis。
        getTtsVoices: () => bridge.ttsVoices ?? [],
      })
    }
  }

  // ---------- 生命周期 ----------

  mount(env: SceneEnv): void {
    this.env = env
    if (this.lastMode === null) {
      const mode = this.currentMode()
      this.lastMode = mode
      // rail 恒显;bars 跟随 initialChromeVisible(构造已置,这里仅纠正 rail)。
      if (mode === 'rail') this.chromeVisible = true
    }
    this.fonts = new FontManager()
    this.text = new UiTextRenderer(this.fonts, env.cache)
    this.reader.mount(env)
    this.semSig = ''
    env.requestFrame()
  }

  unmount(): void {
    this.settingsPanel?.dispose()
    this.reader.unmount()
    for (const node of this.registry.all()) this.registry.remove(node.id)
    this.focusId = null
    this.moreOpen = false
    this.press = null
    this.layoutButtons.clear()
    this.layoutEntries.clear()
    this.layoutPanel = null
    this.layoutTitle = null
    this.layoutProgress = null
    this.env = null
    this.text = null
    this.fonts = null
    this.lastMode = null
    this.semSig = ''
  }

  isAnimating(): boolean {
    return this.reader.isAnimating()
  }

  /** 等内层场景排空(渲染器调度空闲);壳层绘制随帧一并完成。 */
  async flush(): Promise<void> {
    await this.reader.flush()
  }

  // ---------- 状态与外部设置 ----------

  statePublic(): ReaderShellStateView {
    const rs = this.reader.statePublic()
    const mode = this.currentMode()
    const chapterIndex = rs.anchor ? rs.anchor.chapterIndex : rs.start >= 0 ? rs.start : null
    const chapterTitle =
      chapterIndex === null ? '' : (rs.chapterGeometry.find((g) => g.index === chapterIndex)?.title ?? '')
    return {
      chromeMode: mode,
      chromeVisible: this.chromeVisibleNow(),
      moreOpen: this.moreOpen,
      title: readerBarTitle(this.bookName, chapterTitle, chapterIndex ?? 0),
      chapterIndex,
      bookPercent: this.bookPercentRaw,
      nightActive: this.nightActive,
      moreEntries: this.moreEntries(),
      settings: this.settingsPanel ? this.settingsPanel.view() : null,
      reader: rs,
    }
  }

  /** bars 显隐切换(点按动作 0 或宿主调用);rail 模式恒显,置了也无效。 */
  setChromeVisible(visible: boolean): void {
    this.chromeVisible = visible
    if (!visible) this.moreOpen = false
    this.focusId = null
    this.requestFrame()
  }

  /** 触屏判定变化(宿主侧媒体查询/UA 探测后调用)。 */
  setPointerCoarse(coarse: boolean): void {
    this.pointerCoarse = coarse
    this.requestFrame()
  }

  /** 书名/进度更新。 */
  setBookInfo(info: { name?: string; percent?: number }): void {
    if (info.name !== undefined) this.bookName = info.name
    if (info.percent !== undefined) this.bookPercentRaw = clampBookPercent(info.percent)
    this.requestFrame()
  }

  /** more 面板状态增量更新(未给字段维持原推导)。 */
  setMoreState(partial: Partial<ReaderMoreState>): void {
    this.moreStateUser = { ...this.moreStateUser, ...partial }
    this.requestFrame()
  }

  setNightActive(active: boolean): void {
    this.nightActive = active
    this.requestFrame()
  }

  setUiTheme(theme: 'light' | 'sepia' | 'dark'): void {
    this.tokens = resolveUiTheme(theme)
    this.requestFrame()
  }

  /** 打开 more 面板(幂等);bars 壳层隐藏时先显示壳层再打开。 */
  openMore(): void {
    if (this.moreOpen) return
    // bars 模式壳层隐藏时先显示:面板只画在可见 chrome 上,
    // 避免 chromeVisible=false + moreOpen=true 的死输入态(面板不可见、输入被吞)。
    if (this.currentMode() === 'bars') this.chromeVisible = true
    this.moreOpen = true
    this.focusId = null
    this.requestFrame()
  }

  /** 关闭 more 面板(幂等)。 */
  closeMore(): void {
    if (!this.moreOpen) return
    this.moreOpen = false
    // 同步清掉面板布局 rect:面板布局命中只在面板打开期间有效,
    // 不得让上一帧的旧矩形在下一帧前吞掉滚轮/点按(hitChromeBackdrop 在 moreOpen=false 时可达)。
    this.layoutPanel = null
    this.focusId = null
    this.requestFrame()
  }

  /** 打开设置面板(幂等):先关 more;bars 壳层隐藏时先显示,避免面板不可见的死输入态。 */
  private openSettings(): void {
    if (!this.settingsPanel || this.settingsPanel.isOpen) return
    if (this.moreOpen) this.closeMore()
    if (this.currentMode() === 'bars') this.chromeVisible = true
    // #201b6 设置面板打开期间暂停自动滚动(settings 为暂停原因之一;关闭时清除后自动恢复)。
    this.reader.setAutoScrollPause('settings', true)
    this.settingsPanel.open()
    this.requestFrame()
  }

  /** 关闭设置面板(幂等);实际关闭后面板回调恢复壳层焦点。 */
  private closeSettings(): void {
    this.settingsPanel?.close()
    this.requestFrame()
  }

  /**
   * #201b6 自动滚动动作(设置面板「操作」区按钮派发):
   * - start:以当前生效设置时长启动;先关面板(onClosed 清 settings 暂停原因)再 startAutoScroll;
   *   bars 模式隐藏壳层使阅读区最大化。
   * - pause:直接暂停(面板保持打开,settings 暂停原因仍在)。
   * - resume:先关面板(清 settings 暂停原因)再 resumeAutoScroll。
   */
  private handleAutoScrollAction(action: 'start' | 'pause' | 'resume'): void {
    if (action === 'pause') {
      this.reader.pauseAutoScroll()
      this.requestFrame()
      return
    }
    // 以当前生效设置为准(面板乐观值;start/resume 均先关面板——close → onClosed 清 settings 原因)。
    const seconds = this.settingsPanel ? this.settingsPanel.view().autoPageSeconds : undefined
    if (this.settingsPanel && this.settingsPanel.isOpen) this.closeSettings()
    if (action === 'start') {
      this.reader.startAutoScroll(seconds)
      // bars 模式隐藏壳层,阅读区最大化(rail 恒显,无需处理)。
      if (this.currentMode() === 'bars') this.setChromeVisible(false)
    } else {
      this.reader.resumeAutoScroll()
    }
    this.requestFrame()
  }

  // ---------- 输入 ----------

  onInput(ev: RenderInputEvent): void {
    // 设置面板打开:输入全给面板,背景 ReaderScene 不接收(touch* 也吞掉,激活走指针事件)。
    if (this.settingsPanel && this.settingsPanel.isOpen) {
      if (ev.type === 'pointerdown') this.settingsPanel.onPointerDown(ev)
      else if (ev.type === 'pointermove') this.settingsPanel.onPointerMove(ev)
      else if (ev.type === 'pointerup') this.settingsPanel.onPointerUp(ev)
      else if (ev.type === 'wheel') this.settingsPanel.onWheel(ev)
      else if (ev.type === 'keydown') this.settingsPanel.handleKey(ev)
      return
    }
    switch (ev.type) {
      case 'pointerdown':
        this.onPointerDown(ev)
        return
      case 'pointermove':
        this.onPointerMove(ev)
        return
      case 'pointerup':
        this.onPointerUp(ev)
        return
      case 'wheel':
        if (this.moreOpen || (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y))) return
        this.reader.onInput(ev)
        return
      case 'touchstart':
      case 'touchmove':
      case 'touchend':
        // 触摸只做「命中壳层则吞掉」;激活走 pointer 事件,避免双触发。
        if (this.moreOpen || (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y))) return
        this.reader.onInput(ev)
        return
      case 'keydown':
        this.onKeyDown(ev)
        return
      default:
        this.reader.onInput(ev)
    }
  }

  /** 纯状态判定(无副作用):壳层已消费的输入返回 true,供宿主 preventDefault。 */
  onInputPrevent(ev: RenderInputEvent): boolean {
    // 设置面板打开:全部 prevent(面板自己处理;Escape/Tab 等不得漏给背景)。
    if (this.settingsPanel && this.settingsPanel.isOpen) return true
    if (ev.type === 'keydown') {
      if (ev.key === 'Escape' && this.moreOpen) return true
      if (ev.key === 'Tab' && this.focusableButtons().length > 0) return true
      if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) return true
      return this.reader.onInputPrevent?.(ev) ?? false
    }
    if (this.moreOpen) return true
    if (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y)) return true
    return this.reader.onInputPrevent?.(ev) ?? false
  }

  private onPointerDown(ev: RenderInputEvent): void {
    const x = ev.x
    const y = ev.y
    if (this.moreOpen) {
      const hit = this.hitEntry(x, y)
      if (hit) {
        this.press = { id: hit, x0: x, y0: y, moved: false }
        return
      }
      // 面板内任意位置(含内边距/条目间空白)点击:消费事件,面板保持打开。
      if (this.layoutPanel && this.rectHit(this.layoutPanel, x, y)) {
        this.press = null
        return
      }
      // 面板打开时点击面板外 = 关面板;事件一律吞掉。
      this.closeMore()
      return
    }
    if (!this.chromeVisibleNow()) {
      this.press = null
      this.reader.onInput(ev)
      return
    }
    const button = this.hitButton(x, y)
    if (button) {
      this.press = { id: button, x0: x, y0: y, moved: false }
      return
    }
    if (this.hitChromeBackdrop(x, y)) {
      // 命中条/rail/面板底色:吞掉,不给 ReaderScene(避免误触九宫格点按)。
      this.press = null
      return
    }
    this.press = null
    this.reader.onInput(ev)
  }

  private onPointerMove(ev: RenderInputEvent): void {
    if (this.press) {
      const dx = ev.x - this.press.x0
      const dy = ev.y - this.press.y0
      if (dx * dx + dy * dy > DRAG_SLOP * DRAG_SLOP) this.press.moved = true
      return
    }
    this.reader.onInput(ev)
  }

  private onPointerUp(ev: RenderInputEvent): void {
    const press = this.press
    this.press = null
    if (!press) {
      // 未按在壳层控件上:保持转发语义(pointerup 也转发,ReaderScene 自己判 tap)。
      if (this.moreOpen) return
      if (this.chromeVisibleNow() && this.hitChromeBackdrop(ev.x, ev.y)) return
      this.reader.onInput(ev)
      return
    }
    if (press.moved) return // 拖动不误触。
    if (this.hitAt(press.id, ev.x, ev.y) === null) return // 释放点不在原控件上。
    this.activate(press.id)
  }

  private onKeyDown(ev: RenderInputEvent & { type: 'keydown' }): void {
    if (ev.key === 'Escape') {
      if (this.moreOpen) {
        this.closeMore()
        return
      }
      this.reader.onInput(ev)
      return
    }
    if (ev.key === 'Tab') {
      const list = this.focusableButtons()
      if (list.length === 0) {
        this.reader.onInput(ev)
        return
      }
      const idx = this.focusId !== null ? list.indexOf(this.focusId) : -1
      const next = ev.shiftKey ? (idx <= 0 ? list.length - 1 : idx - 1) : (idx + 1) % list.length
      this.focusId = list[next]
      this.requestFrame()
      return
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && this.focusId !== null) {
      this.activate(this.focusId)
      return
    }
    this.reader.onInput(ev)
  }

  // ---------- 激活与动作 ----------

  private activate(id: string): void {
    switch (id) {
      case 'shell-back':
        this.options.onBack?.()
        return
      case 'shell-search':
        this.options.onSearch?.()
        return
      case 'shell-toc':
        this.options.onToc?.()
        return
      case 'shell-settings':
        // 有设置桥:打开 GPU 绘制设置面板;无桥:只打事件(t201a 行为不变)。
        if (this.settingsPanel) this.openSettings()
        else this.options.onOpenSettings?.()
        return
      case 'shell-night':
        this.options.onNightToggle?.()
        return
      case 'shell-fullscreen':
        this.options.onFullscreen?.()
        return
      case 'shell-more':
        if (this.moreOpen) this.closeMore()
        else this.openMore()
        return
      default:
        break
    }
    if (id.startsWith('shell-more-')) {
      const action = id.slice('shell-more-'.length) as ReaderMoreAction
      const entry = this.moreEntries().find((e) => e.action === action)
      if (!entry || entry.disabled) return // 禁用条目:不响应、不关面板。
      this.options.onMoreAction?.(entry.action)
      this.closeMore()
    }
  }

  /** 九宫格点按动作 0:bars 模式切换壳层显隐;rail 恒显,吞掉。 */
  private onCenterTapAction(): void {
    if (this.currentMode() === 'bars') this.setChromeVisible(!this.chromeVisible)
  }

  // ---------- 命中测试(与绘制共用同一布局) ----------

  private hitAt(id: string, x: number, y: number): string | null {
    const rect = this.layoutButtons.get(id) ?? this.layoutEntries.get(id)
    if (rect && x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    return null
  }

  private hitButton(x: number, y: number): string | null {
    for (const [id, rect] of this.layoutButtons) {
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    }
    return null
  }

  private hitEntry(x: number, y: number): string | null {
    for (const [id, rect] of this.layoutEntries) {
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) return id
    }
    return null
  }

  /** 条/rail/面板底色区(命中即吞,不触发九宫格)。 */
  private hitChromeBackdrop(x: number, y: number): boolean {
    // 面板底色区只在面板打开期间有效:调用点均在 moreOpen=false 时才走到这里,
    // 无此守卫时残留的 layoutPanel 旧矩形会在下一帧前吞掉输入(面板已关,矩形未清)。
    if (this.moreOpen && this.layoutPanel && this.rectHit(this.layoutPanel, x, y)) return true
    const mode = this.currentMode()
    if (mode === 'bars') return y < BAR_H || y >= this.envHeight() - BAR_H
    return x >= this.envWidth() - RAIL_W
  }

  private envWidth(): number {
    return this.env?.width ?? 0
  }
  private envHeight(): number {
    return this.env?.height ?? 0
  }

  private rectHit(r: SemanticRect, x: number, y: number): boolean {
    return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
  }

  /** Tab 循环集:当前可见且未禁用的壳层按钮(按卡片固定顺序)。 */
  private focusableButtons(): string[] {
    if (!this.chromeVisibleNow()) return []
    return this.currentMode() === 'bars'
      ? ['shell-back', 'shell-search', 'shell-more', 'shell-toc', 'shell-settings']
      : ['shell-back', 'shell-toc', 'shell-search', 'shell-settings', 'shell-night', 'shell-fullscreen', 'shell-more']
  }

  // ---------- 绘制 ----------

  private requestFrame(): void {
    this.env?.requestFrame()
  }

  private currentMode(): 'bars' | 'rail' {
    return usesReaderBarChrome({ coarsePointer: this.pointerCoarse, viewportWidth: this.envWidth() })
      ? 'bars'
      : 'rail'
  }

  private chromeVisibleNow(): boolean {
    return this.currentMode() === 'rail' ? true : this.chromeVisible
  }

  /** 每帧:先画内层 ReaderScene,再叠壳层(条/rail/面板),最后同步语义节点。 */
  draw(env: SceneEnv, dtMs: number): void {
    // 渲染器每帧传新 env(尺寸随宿主变化);壳层尺寸判定一律用最新一帧的 env。
    this.env = env
    // 模式切换:进 bars 隐藏壳层(首点/点按出现),进 rail 恒显。
    const mode = this.currentMode()
    if (this.lastMode !== null && mode !== this.lastMode) {
      this.chromeVisible = mode === 'rail'
      this.moreOpen = false
      // 模式切换强制关闭设置面板(close() 的 onClosed 会恢复 shell-settings 焦点,
      // 随后统一清掉,避免残留状态)。
      this.settingsPanel?.close()
      this.focusId = null
    }
    this.lastMode = mode

    this.reader.draw(env, dtMs)

    this.layoutButtons.clear()
    this.layoutEntries.clear()
    this.layoutPanel = null
    this.layoutTitle = null
    this.layoutProgress = null

    if (this.chromeVisibleNow()) {
      this.drawChrome(env, mode)
    }
    if (this.moreOpen && this.chromeVisibleNow()) {
      this.drawPanel(env)
    }
    // 设置面板(#201b1):模态,盖在壳层/正文之上;面板打开时输入全给面板。
    if (this.settingsPanel && this.settingsPanel.isOpen) {
      this.settingsPanel.draw(env, this.tokens, this.text)
    }
    this.text?.flushQuads(env)
    this.syncSemantics(mode)
  }

  private drawChrome(env: SceneEnv, mode: 'bars' | 'rail'): void {
    const tokens = this.tokens
    const W = env.width
    const H = env.height
    const barBg = rgba(tokens.paper2)
    const barLine = rgba(tokens.line)
    if (mode === 'bars') {
      // 顶条与底条。
      env.draw.rect(0, 0, W, BAR_H, barBg)
      env.draw.line(0, BAR_H - 1, W, BAR_H - 1, 1, barLine)
      env.draw.rect(0, H - BAR_H, W, BAR_H, barBg)
      env.draw.line(0, H - BAR_H, W, H - BAR_H, 1, barLine)
      // 顶条:返回 / 搜索 / 更多 + 标题。
      this.layoutButtons.set('shell-back', { x: 4, y: 2, width: BTN, height: BTN })
      this.layoutButtons.set('shell-search', { x: 52, y: 2, width: BTN, height: BTN })
      this.layoutButtons.set('shell-more', { x: W - 48, y: 2, width: BTN, height: BTN })
      this.drawButton(env, 'shell-back', tokens)
      this.drawButton(env, 'shell-search', tokens)
      this.drawButton(env, 'shell-more', tokens)
      this.drawTitle(env, tokens, W)
      // 底条:目录 / 设置 + 全书进度。
      this.layoutButtons.set('shell-toc', { x: 4, y: H - 46, width: BTN, height: BTN })
      this.layoutButtons.set('shell-settings', { x: 52, y: H - 46, width: BTN, height: BTN })
      this.drawButton(env, 'shell-toc', tokens)
      this.drawButton(env, 'shell-settings', tokens)
      this.drawProgress(env, tokens, W, H)
    } else {
      // rail:右侧竖条,自上而下 返回/目录/搜索/设置/夜间/全屏/更多。
      env.draw.rect(W - RAIL_W, 0, RAIL_W, H, barBg)
      env.draw.line(W - RAIL_W, 0, W - RAIL_W, H, 1, barLine)
      const railIds: ShellButtonId[] = [
        'shell-back',
        'shell-toc',
        'shell-search',
        'shell-settings',
        'shell-night',
        'shell-fullscreen',
        'shell-more',
      ]
      const bx = W - RAIL_W + (RAIL_W - BTN) / 2
      railIds.forEach((id, i) => {
        const rect = { x: bx, y: 8 + i * RAIL_STEP, width: BTN, height: BTN }
        this.layoutButtons.set(id, rect)
        this.drawButton(env, id, tokens)
      })
    }
  }

  private drawButton(env: SceneEnv, id: ShellButtonId, tokens: UiTokens): void {
    const rect = this.layoutButtons.get(id)
    if (!rect) return
    const cx = rect.x + rect.width / 2
    const cy = rect.y + rect.height / 2
    if (this.focusId === id) {
      env.draw.roundRect(rect.x, rect.y, rect.width, rect.height, 8, rgba(tokens.accentSoft))
      env.draw.roundRect(rect.x + 1, rect.y + 1, rect.width - 2, rect.height - 2, 7, rgba(tokens.paper2))
    }
    this.drawIcon(env, id, cx, cy, tokens)
  }

  /** 极简线稿图标(原语只有 rect/roundRect/line,无弧线)。 */
  private drawIcon(env: SceneEnv, id: ShellButtonId, cx: number, cy: number, tokens: UiTokens): void {
    const d = env.draw
    const ink = rgba(tokens.ink)
    const bg = rgba(tokens.paper2)
    switch (id) {
      case 'shell-back':
        d.line(cx - 5, cy - 7, cx + 3, cy, 2, ink)
        d.line(cx + 3, cy, cx - 5, cy + 7, 2, ink)
        break
      case 'shell-search':
        d.line(cx - 8, cy - 8, cx + 2, cy - 8, 2, ink)
        d.line(cx + 2, cy - 8, cx + 2, cy + 2, 2, ink)
        d.line(cx + 2, cy + 2, cx - 8, cy + 2, 2, ink)
        d.line(cx - 8, cy + 2, cx - 8, cy - 8, 2, ink)
        d.line(cx + 2, cy + 2, cx + 8, cy + 8, 2, ink)
        break
      case 'shell-more':
        d.rect(cx - 8, cy - 2, 4, 4, ink)
        d.rect(cx - 2, cy - 2, 4, 4, ink)
        d.rect(cx + 4, cy - 2, 4, 4, ink)
        break
      case 'shell-toc':
        d.line(cx - 8, cy - 6, cx + 8, cy - 6, 2, ink)
        d.line(cx - 8, cy, cx + 8, cy, 2, ink)
        d.line(cx - 8, cy + 6, cx + 8, cy + 6, 2, ink)
        break
      case 'shell-settings':
        d.line(cx - 8, cy - 6, cx + 8, cy - 6, 2, ink)
        d.line(cx - 8, cy, cx + 8, cy, 2, ink)
        d.line(cx - 8, cy + 6, cx + 8, cy + 6, 2, ink)
        d.rect(cx - 4, cy - 8, 4, 4, ink)
        d.rect(cx + 1, cy - 2, 4, 4, ink)
        d.rect(cx - 6, cy + 4, 4, 4, ink)
        break
      case 'shell-night':
        // 月牙:实心圆角块 + 底色圆角块错位覆盖。
        d.roundRect(cx - 7, cy - 7, 14, 14, 7, ink)
        d.roundRect(cx - 1, cy - 9, 12, 12, 6, bg)
        break
      case 'shell-fullscreen':
        d.line(cx - 8, cy - 8, cx - 3, cy - 8, 2, ink)
        d.line(cx - 8, cy - 8, cx - 8, cy - 3, 2, ink)
        d.line(cx + 8, cy - 8, cx + 3, cy - 8, 2, ink)
        d.line(cx + 8, cy - 8, cx + 8, cy - 3, 2, ink)
        d.line(cx - 8, cy + 8, cx - 3, cy + 8, 2, ink)
        d.line(cx - 8, cy + 8, cx - 8, cy + 3, 2, ink)
        d.line(cx + 8, cy + 8, cx + 3, cy + 8, 2, ink)
        d.line(cx + 8, cy + 8, cx + 8, cy + 3, 2, ink)
        break
    }
  }

  private drawTitle(env: SceneEnv, tokens: UiTokens, W: number): void {
    const text = this.text
    if (!text) return
    const title = this.currentTitle()
    if (!title) return
    const left = 104
    const maxWidth = Math.max(0, W - left - RAIL_W - 8)
    if (maxWidth < FONT_TITLE) return
    const yTop = (BAR_H - FONT_TITLE) / 2
    const drawn = text.drawText(env, title, left, yTop, FONT_TITLE, css(tokens.ink), {
      align: 'left',
      maxWidth,
    })
    this.layoutTitle = { x: left, y: yTop, width: drawn, height: FONT_TITLE }
  }

  private drawProgress(env: SceneEnv, tokens: UiTokens, W: number, H: number): void {
    const text = this.text
    if (!text) return
    const label = `全书 ${formatBookPercent(this.bookPercentRaw)}`
    const x = W - 16
    const yTop = H - BAR_H + (BAR_H - FONT_PROGRESS) / 2
    const drawn = text.drawText(env, label, x, yTop, FONT_PROGRESS, css(tokens.ink2), {
      align: 'right',
      maxWidth: W - 120,
    })
    this.layoutProgress = { x: x - drawn, y: yTop, width: drawn, height: FONT_PROGRESS }
  }

  private drawPanel(env: SceneEnv): void {
    const tokens = this.tokens
    const W = env.width
    const H = env.height
    const entries = this.moreEntries()
    const panelH = entries.length * PANEL_ROW_H + PANEL_PAD * 2
    const px = Math.round((W - PANEL_W) / 2)
    const py = H - BAR_H - 8 - panelH
    const rect: SemanticRect = { x: px, y: py, width: PANEL_W, height: panelH }
    this.layoutPanel = rect
    env.draw.roundRect(px, py, PANEL_W, panelH, 10, rgba(tokens.paper2))
    env.draw.roundRect(px + 1, py + 1, PANEL_W - 2, panelH - 2, 9, rgba(tokens.paper))
    const text = this.text
    entries.forEach((entry, i) => {
      const rowRect: SemanticRect = { x: px + PANEL_PAD, y: py + PANEL_PAD + i * PANEL_ROW_H, width: PANEL_W - PANEL_PAD * 2, height: PANEL_ROW_H }
      this.layoutEntries.set(`shell-more-${entry.action}`, rowRect)
      if (!text) return
      const color = entry.disabled ? css(tokens.ink3) : entry.active ? css(tokens.accent) : css(tokens.ink)
      const yTop = rowRect.y + (PANEL_ROW_H - FONT_ENTRY) / 2
      text.drawText(env, entry.label, rowRect.x + 12, yTop, FONT_ENTRY, color, { align: 'left', maxWidth: PANEL_W - 40 })
    })
  }

  // ---------- 语义节点 ----------

  private currentTitle(): string {
    const rs = this.reader.statePublic()
    const chapterIndex = rs.anchor ? rs.anchor.chapterIndex : rs.start >= 0 ? rs.start : null
    const chapterTitle =
      chapterIndex === null ? '' : (rs.chapterGeometry.find((g) => g.index === chapterIndex)?.title ?? '')
    return readerBarTitle(this.bookName, chapterTitle, chapterIndex ?? 0)
  }

  private moreEntries(): ReaderMoreEntry[] {
    return morePanelEntries(this.effectiveMoreState())
  }

  /** 宿主给的 moreState 覆盖推导值;chapterIndex 未给时跟 reader 当前章。 */
  private effectiveMoreState(): ReaderMoreState {
    const rs = this.reader.statePublic()
    const readerChapter = rs.anchor ? rs.anchor.chapterIndex : rs.start >= 0 ? rs.start : 0
    const base: ReaderMoreState = {
      readerKind: 'text',
      canSwitchSource: false,
      chapterIndex: readerChapter,
      chapterCount: this.options.order.length,
      bookmarked: false,
      speechStatus: 'idle',
      speechBlocked: true,
    }
    const merged: ReaderMoreState = { ...base, ...this.moreStateUser }
    if (this.moreStateUser.chapterIndex === undefined) merged.chapterIndex = readerChapter
    return merged
  }

  private buttonName(id: ShellButtonId): string {
    switch (id) {
      case 'shell-back':
        return '返回'
      case 'shell-search':
        return '搜索'
      case 'shell-more':
        return '更多'
      case 'shell-toc':
        return '目录'
      case 'shell-settings':
        return '设置'
      case 'shell-night':
        return '夜间'
      case 'shell-fullscreen':
        return '全屏'
    }
  }

  private syncSemantics(mode: 'bars' | 'rail'): void {
    const visible = this.chromeVisibleNow()
    const entries = this.moreEntries()
    const title = visible ? this.currentTitle() : ''
    const percentLabel = `全书 ${formatBookPercent(this.bookPercentRaw)}`
    const focus = this.focusId ?? ''
    // 签名含环境宽高与本帧全部布局几何:同模式 resize 后布局变了,
    // 语义节点必须随最新 rect 重建(否则语义 rect 永久停留旧布局,与绘制/命中脱节)。
    const rectSig = (r: SemanticRect | null | undefined): number[] | null =>
      r ? [r.x, r.y, r.width, r.height] : null
    const mapSig = (m: Map<string, SemanticRect>): Array<[string, number[] | null]> =>
      Array.from(m.entries())
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([id, r]) => [id, rectSig(r)])

    // 设置面板打开:语义注册表只保留 settings-* 节点(旧壳层 shell-* 全部移除)。
    if (this.settingsPanel && this.settingsPanel.isOpen) {
      const settingsSig = JSON.stringify([
        'settings-panel',
        this.settingsPanel.view(),
        this.settingsPanel.focusIdRaw(),
        mapSig(this.settingsPanel.rects),
        this.envWidth(),
        this.envHeight(),
      ])
      if (settingsSig === this.semSig) return
      this.semSig = settingsSig
      const nodes = this.settingsPanel.nodes()
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        // 面板节点同样全量重建:状态行/错误条等节点随状态出现或消失,
        // 只 upsert 不删除会让上一状态的 settings-* 节点永久残留。
        this.registry.removePrefix('settings-')
        for (const node of nodes) this.registry.upsert(node)
      })
      return
    }

    const sig = JSON.stringify([
      mode,
      visible,
      this.moreOpen,
      title,
      percentLabel,
      this.nightActive,
      focus,
      entries.map((e) => [e.action, e.label, e.disabled, e.active ?? false]),
      this.envWidth(),
      this.envHeight(),
      mapSig(this.layoutButtons),
      mapSig(this.layoutEntries),
      rectSig(this.layoutPanel),
      rectSig(this.layoutTitle),
      rectSig(this.layoutProgress),
    ])
    if (sig === this.semSig) return
    this.semSig = sig

    const nodes: SemanticNode[] = []
    if (!visible) {
      this.registry.batch(() => {
        this.registry.removePrefix('shell-')
        this.registry.removePrefix('settings-')
      })
      return
    }

    const titleRect = this.layoutTitle
    nodes.push({
      id: 'shell-title',
      role: 'heading',
      name: title || '阅读器',
      bounds: mode === 'bars' && titleRect ? titleRect : undefined,
    })
    const order: ShellButtonId[] =
      mode === 'bars'
        ? ['shell-back', 'shell-search', 'shell-more', 'shell-toc', 'shell-settings']
        : ['shell-back', 'shell-toc', 'shell-search', 'shell-settings', 'shell-night', 'shell-fullscreen', 'shell-more']
    for (const id of order) {
      const rect = this.layoutButtons.get(id)
      nodes.push({
        id,
        role: 'button',
        name: this.buttonName(id),
        bounds: rect,
        states: {
          focused: this.focusId === id,
          ...(id === 'shell-more' ? { expanded: this.moreOpen } : {}),
          ...(id === 'shell-night' && this.nightActive ? { selected: true } : {}),
        },
      })
    }
    const progressRect = this.layoutProgress
    nodes.push({
      id: 'shell-progress',
      role: 'status',
      name: percentLabel,
      bounds: mode === 'bars' && progressRect ? progressRect : undefined,
    })
    if (this.moreOpen && this.layoutPanel) {
      nodes.push({
        id: 'shell-more-panel',
        role: 'dialog',
        name: '更多',
        bounds: this.layoutPanel,
        states: { modal: true, expanded: true },
      })
      entries.forEach((entry) => {
        nodes.push({
          id: `shell-more-${entry.action}`,
          role: 'button',
          name: entry.label,
          bounds: this.layoutEntries.get(`shell-more-${entry.action}`),
          states: {
            disabled: entry.disabled,
            selected: entry.active === true,
            focused: this.focusId === `shell-more-${entry.action}`,
          },
        })
      })
    }

    this.registry.batch(() => {
      this.registry.removePrefix('shell-')
      // 面板已关:上一轮打开时的 settings-* 节点不得残留。
      this.registry.removePrefix('settings-')
      for (const node of nodes) this.registry.upsert(node)
    })
  }
}
