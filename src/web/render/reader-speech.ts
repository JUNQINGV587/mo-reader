// #t203d1 朗读播放控制器:状态机 / 朗读计划 / 游标 / utterance 生命周期。
// 纯控制器:不碰 DOM、不绘制;GPU 绘制/命中/焦点归 reader-shell,几何/滚动归 reader-scene。
// 契约类型(ReaderSpeechBridge/ReaderSpeechView 等)声明在 reader-shell.ts(卡片 §7.2 grep 验收),
// 本文件只以 import type 引入(编译期擦除,无运行时循环依赖)。
// #t203d2a:新增 HTTP 朗读引擎(合成请求/分块播放/失败恢复);系统引擎路径零改。

import {
  buildSpeechPlan,
  classifySpeechError,
  isChineseVoiceLang,
  speechBlockedMessage,
  speechErrorNotice,
  SPEECH_NOT_ALLOWED_NOTICE,
  SpeechCursor,
  type SpeechPlan,
} from '../../core/reader/speech'
import {
  normalizeTtsHttpRules,
  normalizeTtsRate,
  resolveTtsEngine,
  splitTtsText,
  TTS_CHUNK_CHARS,
  TTS_TEXT_MAX,
  type TtsEngine,
  type TtsHttpRule,
  type TtsSettingsView,
} from '../../core/reader/tts'
import type { ParagraphAnchor } from '../../core/reader/scroll-session'
import type { AutoScrollPauseReason } from '../../core/reader/auto-scroll'
import type { ReaderSpeechHighlight, ReaderSpeechSource } from './reader-scene'
import type {
  ReaderSpeechAudioLike,
  ReaderSpeechBridge,
  ReaderSpeechSynthLike,
  ReaderSpeechUtteranceLike,
  ReaderSpeechView,
  ReaderSpeechVoiceLike,
} from './reader-shell'

/** 控制器依赖的场景/壳层能力(全部经 reader-scene 公开方法,不触内部)。 */
export interface SpeechControllerHost {
  scene: {
    chapterSpeechSource(chapterIndex?: number): ReaderSpeechSource | null
    setSpeechHighlight(range: ReaderSpeechHighlight | null): void
    revealSpeechHighlight(): void
    setAutoScrollPause(reason: AutoScrollPauseReason, paused: boolean): void
    /** #t203d2b 跨章连续朗读:自动滚动当前是否 active(openChapter 会重置自动滚动;控制器据此决定是否恢复滚动会话)。 */
    isAutoScrollActive(): boolean
    /** #t203d2b 跨章连续朗读:重启自动滚动(保持当前速率);start 会清暂停原因,控制器恢复后再补 'tts'。 */
    startAutoScroll(): void
    currentAnchor(): ParagraphAnchor | null
  }
  /** 任何可观察状态变化都走这里(壳层实现为 requestFrame)。 */
  onSpeechChanged(): void
  /** 清壳层朗读焦点(focusId 为 speech-* 时;停止/销毁路径用)。 */
  clearSpeechFocus(): void
  /** #t203d2b 书序中给定章之后的下一章;最后一章/不在书序 → null(壳层按 order 定位)。 */
  nextChapterIndex(afterChapter: number): number | null
  /** #t203d2b 打开给定章(壳层转发 reader.openChapter);false = 加载失败/章不存在。 */
  openChapter(chapterIndex: number): Promise<boolean>
}

/** 一次朗读会话:计划 + 游标 + 段映射 + 本次会话设置快照。 */
interface SpeechSession {
  plan: SpeechPlan
  cursor: SpeechCursor
  chapterIndex: number
  /** plan 段 index → 章内段落 index(title 段不入表)。 */
  segOfPara: Map<number, number>
  engine: TtsEngine
  voice: string
  rate: number
  /** #t203d2a:engine==='http' 的会话规则快照(start() 经 resolveTtsEngine 解析);system 引擎 = null。 */
  httpRule: TtsHttpRule | null
}

type SpeechStatus = 'idle' | 'speaking' | 'paused'

/** 解析全局 speechSynthesis(缺省/能力不全 = null,不抛)。 */
function resolveGlobalSynth(): ReaderSpeechSynthLike | null {
  try {
    const g = (globalThis as { speechSynthesis?: unknown }).speechSynthesis as ReaderSpeechSynthLike | undefined
    if (
      g &&
      typeof g.getVoices === 'function' &&
      typeof g.speak === 'function' &&
      typeof g.cancel === 'function'
    ) {
      return g
    }
  } catch {
    /* 容错:全局对象不可读视同不支持 */
  }
  return null
}

/** 解析 utterance 工厂(缺省 new SpeechSynthesisUtterance;不存在 = null,不抛)。 */
function resolveGlobalUtteranceFactory(): ((text: string) => ReaderSpeechUtteranceLike) | null {
  try {
    const C = (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance as
      | (new (text: string) => ReaderSpeechUtteranceLike)
      | undefined
    if (typeof C === 'function') return (text) => new C(text)
  } catch {
    /* 容错 */
  }
  return null
}

/** #t203d2a ttsSynthesize 返回 → 音频源:audio → data URL;url → 直链;形状非法/空 = null(按音频播放失败处理)。 */
function httpAudioSrc(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (
    r.kind === 'audio' &&
    typeof r.mime === 'string' &&
    r.mime !== '' &&
    typeof r.base64 === 'string' &&
    r.base64 !== ''
  ) {
    return `data:${r.mime};base64,${r.base64}`
  }
  if (r.kind === 'url' && typeof r.url === 'string' && r.url !== '') return r.url
  return null
}

/** #t203d2a 错误 → notice 文案:去「Error:」前缀(桥序列化惯例);空串 = 调用方用默认文案。 */
function httpErrorMessage(err: unknown): string {
  const raw =
    err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
      ? (err as { message: string }).message
      : typeof err === 'string'
        ? err
        : ''
  return raw.replace(/^Error:\s*/, '').trim()
}

export class SpeechController {
  private readonly bridge: ReaderSpeechBridge
  private readonly host: SpeechControllerHost
  private readonly synth: ReaderSpeechSynthLike | null
  private readonly utteranceFactory: ((text: string) => ReaderSpeechUtteranceLike) | null
  private readonly supported: boolean
  private voices: ReaderSpeechVoiceLike[] = []
  private voicesChangedListener: (() => void) | null = null

  private token = 0
  private status: SpeechStatus = 'idle'
  private notice: string | null = null
  private session: SpeechSession | null = null
  private starting = false
  private settings: {
    engine: TtsEngine
    voice: string
    rate: number
    /** #t203d2a:设置里选中的 http 规则 id('' = 无)。 */
    httpRuleId: string
    /** #t203d2a:规范化后的规则列表(坏规则已被丢弃)。 */
    httpRules: readonly TtsHttpRule[]
    /** #t203d2b 跨章连续朗读开关(章末边界重拉;缺省 true)。 */
    ttsContinuous: boolean
  } = {
    engine: 'system-default',
    voice: '',
    rate: 1,
    httpRuleId: '',
    httpRules: [],
    ttsContinuous: true,
  }
  /** #t203d2a:构造期设置在飞标志(在飞期间 start() 跳过入口守卫,重取后按 resolveTtsEngine 判定)。 */
  private settingsLoadInFlight = false
  /** #t203d2a:构造期设置拉取代际(destroy 作废在飞;与 start() 的 token 互不交叉作废)。 */
  private settingsGen = 0
  /** #t203d2a:音频对象工厂(bridge.createAudio 优先,否则全局 Audio;都无 = null → 播放失败走统一失败路径)。 */
  private readonly audioFactory: (() => ReaderSpeechAudioLike) | null
  /** #t203d2a:HTTP 当前段文本块(null = 未分块/段未开始;暂停/继续期间保留)。 */
  private httpChunks: string[] | null = null
  /** #t203d2a:当前块索引(0 基;换段/新会话复位)。 */
  private httpChunkIndex = 0
  /** #t203d2a:当前 HTTP 音频对象(未播放 = null)。 */
  private httpAudio: ReaderSpeechAudioLike | null = null
  /** 自动滚动 'tts' 暂停原因是否由本控制器持有(幂等开关)。 */
  private ttsPaused = false
  /** 当前段 audio-busy 重试是否已用过(换段/恢复时复位)。 */
  private busyRetried = false
  /** #t203d2b 跨章切换代际:stop/destroy 立即作废在飞切换;pause/resume/toggle 不作废。 */
  private switchToken = 0
  /** #t203d2b 跨章切换在飞(prev/next 禁用;toggle/stop 可操作)。 */
  private transitioning = false

  constructor(bridge: ReaderSpeechBridge, host: SpeechControllerHost) {
    this.bridge = bridge
    this.host = host
    this.synth = bridge.synth ?? resolveGlobalSynth()
    this.utteranceFactory =
      typeof bridge.createUtterance === 'function'
        ? (text) => bridge.createUtterance!(text)
        : resolveGlobalUtteranceFactory()
    this.supported = this.synth !== null && this.utteranceFactory !== null
    this.audioFactory = this.resolveAudioFactory()
    this.refreshVoices()
    if (this.synth && typeof this.synth.addEventListener === 'function') {
      this.voicesChangedListener = () => {
        this.refreshVoices()
        this.host.onSpeechChanged()
      }
      try {
        this.synth.addEventListener('voiceschanged', this.voicesChangedListener)
      } catch {
        /* 容错:监听失败不影响主流程 */
      }
    }
    // #t203d2a:构造期拉取一次设置(异步、失败静默),使 view().blocked/blockedMessage
    // 尽早反映 HTTP 规则有效性(有效规则时系统不支持/无中文音色也不 blocked)。
    this.loadSettingsOnce()
  }

  // ---------- 可用性 / 视图 ----------

  private refreshVoices(): void {
    try {
      const vs = this.synth?.getVoices()
      this.voices = Array.isArray(vs) ? (vs as ReaderSpeechVoiceLike[]) : []
    } catch {
      this.voices = []
    }
  }

  /**
   * 入口禁用原因('' = 可用)。
   * #t203d2a:http 引擎走 resolveTtsEngine(规则有效性与系统合成/中文音色无关);
   * system/system-default 保持 t203d1 文案口径(speechBlockedMessage)。
   */
  private blockedMessage(): string {
    const voiceLangs = this.voices.map((v) => (v && typeof v.lang === 'string' ? v.lang : ''))
    if (this.settings.engine === 'http') {
      const plan = resolveTtsEngine(this.settingsView(), {
        supported: this.supported,
        loaded: true,
        voiceLangs,
      })
      return plan.kind === 'blocked' ? plan.message : ''
    }
    return speechBlockedMessage({
      supported: this.supported,
      loaded: true,
      voiceLangs,
    })
  }

  /** 当前缓存设置 → TtsSettingsView(resolveTtsEngine 输入)。 */
  private settingsView(): TtsSettingsView {
    return {
      ttsEngine: this.settings.engine,
      ttsVoice: this.settings.voice,
      ttsHttpRuleId: this.settings.httpRuleId,
      ttsHttpRules: this.settings.httpRules,
    }
  }

  view(): ReaderSpeechView {
    const s = this.session
    const active = s !== null && this.status !== 'idle'
    const msg = this.blockedMessage()
    return {
      status: this.status,
      segmentIndex: active ? s!.cursor.index : 0,
      segmentTotal: active ? s!.cursor.total : 0,
      chapterIndex: active ? s!.chapterIndex : null,
      notice: this.notice,
      blocked: msg !== '',
      blockedMessage: msg === '' ? null : msg,
      transitioning: this.transitioning,
    }
  }

  /** 高亮是否指向当前章(壳层/场景一致性防御)。 */
  isActive(): boolean {
    return this.status !== 'idle' && this.session !== null
  }

  // ---------- 自动滚动联动 ----------

  private setTtsPause(paused: boolean): void {
    if (paused === this.ttsPaused) return
    this.ttsPaused = paused
    this.host.scene.setAutoScrollPause('tts' as AutoScrollPauseReason, paused)
  }

  // ---------- 启动 ----------

  /** more「开始朗读」/ 朗读条 toggle(idle)入口;system blocked 只给提示,不建计划。 */
  start(): void {
    if (this.starting || this.status !== 'idle') return
    // system 引擎入口守卫(t203d1 行为不变)。#t203d2a:http 引擎不在这里守卫——
    // 缓存可能未加载/已过期,重取设置后按 resolveTtsEngine 判定(blocked → notice 保持 null,
    // 禁用状态由 view().blocked/blockedMessage 承载,卡片 §6.2 i5)。构造期设置在飞期间同样不守卫。
    if (this.settings.engine !== 'http' && !this.settingsLoadInFlight) {
      const msg = this.blockedMessage()
      if (msg !== '') {
        this.notice = msg
        this.host.onSpeechChanged()
        return
      }
    }
    this.starting = true
    const token = ++this.token
    const params = this.bridge.bookId ? { bookId: this.bridge.bookId } : {}
    let call: Promise<unknown>
    try {
      call = Promise.resolve(this.bridge.call('getSettings', params))
    } catch (e) {
      call = Promise.reject(e)
    }
    call
      .then((raw) => {
        if (token !== this.token) return
        this.starting = false
        // 真实服务 getSettings 返回 { settings, ... } 包裹形态;扁平形态(直接给设置字段)也接受。
        this.applySettings(raw)
        const plan = resolveTtsEngine(this.settingsView(), {
          supported: this.supported,
          loaded: true,
          voiceLangs: this.voices.map((v) => (v && typeof v.lang === 'string' ? v.lang : '')),
        })
        if (plan.kind === 'blocked') {
          if (this.settings.engine === 'http') {
            // #t203d2a:http blocked → 保持 idle + notice null;禁用文案由 view().blockedMessage 承载。
            this.status = 'idle'
            this.notice = null
          } else {
            // system 引擎防御(入口守卫通常已先拦截;文案保持 speechBlockedMessage 口径)。
            this.notice = this.blockedMessage() || plan.message
            this.status = 'idle'
          }
          this.host.onSpeechChanged()
          return
        }
        this.beginSession(plan.kind === 'http' ? plan.rule : null)
      })
      .catch(() => {
        if (token !== this.token) return
        this.starting = false
        this.notice = '朗读设置加载失败'
        this.status = 'idle'
        this.host.onSpeechChanged()
      })
  }

  /** 建计划:当前锚点章 → 段落映射 → 起点段 → speaking + speakCurrent。httpRule = #t203d2a http 会话规则快照。 */
  private beginSession(httpRule: TtsHttpRule | null): void {
    const src = this.host.scene.chapterSpeechSource()
    if (!src) {
      this.notice = '本章没有可朗读的内容'
      this.host.onSpeechChanged()
      return
    }
    const body = src.paragraphs.join('\n')
    const plan = buildSpeechPlan(src.title, body)
    if (plan.segments.length === 0) {
      this.notice = '本章没有可朗读的内容'
      this.host.onSpeechChanged()
      return
    }
    // 段映射:plan 正文段按非空段落顺序对应章内非空段(trim 后文本相等;禁子串匹配)。
    const segOfPara = new Map<number, number>()
    const paras = src.paragraphs
    let k = 0
    for (const seg of plan.segments) {
      if (seg.kind !== 'paragraph') continue
      let found = -1
      while (k < paras.length) {
        const raw = paras[k]
        k++
        if (typeof raw !== 'string' || raw.trim() === '') continue
        if (raw.trim() === seg.text) {
          found = k - 1
          break
        }
      }
      if (found < 0) break
      segOfPara.set(seg.index, found)
    }
    const cursor = new SpeechCursor(plan)
    cursor.setIndex(this.startSegmentIndex(this.host.scene.currentAnchor(), segOfPara))
    this.session = {
      plan,
      cursor,
      chapterIndex: src.chapterIndex,
      segOfPara,
      engine: this.settings.engine,
      voice: this.settings.voice,
      rate: this.settings.rate,
      httpRule,
    }
    this.busyRetried = false
    // #t203d2a:HTTP 块状态复位(新会话一律从新段块 0 开始)。
    this.httpStopAudio()
    this.httpChunks = null
    this.httpChunkIndex = 0
    this.status = 'speaking'
    this.notice = null
    this.setTtsPause(true)
    this.host.onSpeechChanged()
    this.speakCurrent()
  }

  /** 起点段:锚点段 >0 → 该(或其后最近)非空段对应 plan 段;否则段 0(标题,如有)。 */
  private startSegmentIndex(
    anchor: ParagraphAnchor | null,
    segOfPara: Map<number, number>,
  ): number {
    const pi = anchor ? anchor.paragraphIndex : -1
    if (!Number.isFinite(pi) || pi <= 0) return 0
    // segOfPara 的键是 plan 段号(值=章段号,单调递增),不能拿章段号当键 get。
    // 按段号升序取首个「章段号 >= 锚点段号」的正文段:即锚点段本身,或其后最近非空段。
    for (const [segIdx, paraIdx] of segOfPara) {
      if (paraIdx >= pi) return segIdx
    }
    return 0
  }

  // ---------- 说话 ----------

  private pickVoice(): ReaderSpeechVoiceLike | null | undefined {
    if (this.session?.engine !== 'system') return undefined
    const target = this.session.voice
    if (target) {
      const byUri = this.voices.find((v) => v && v.voiceURI === target)
      if (byUri) return byUri
      const byName = this.voices.find((v) => v && v.name === target)
      if (byName) return byName
    }
    return this.voices.find((v) => v && isChineseVoiceLang(v.lang)) ?? null
  }

  /** 播放当前段:http 引擎 → 合成/分块;system 引擎 → utterance;token 守卫所有回调(过期一律忽略)。 */
  private speakCurrent(): void {
    const s = this.session
    if (!s || this.status !== 'speaking') return
    if (s.engine === 'http') {
      // 暂停后继续且有未播完的块 → 续合成当前块;否则新段开始分块。
      if (this.httpChunks && this.httpChunkIndex < this.httpChunks.length) {
        this.synthesizeCurrentChunk()
        return
      }
      this.httpBeginSegment()
      return
    }
    const synth = this.synth
    const factory = this.utteranceFactory
    if (!synth || !factory) {
      this.stop(speechErrorNotice('synthesis-unavailable'))
      return
    }
    const seg = s.cursor.segment
    if (!seg) {
      this.finishChapter()
      return
    }
    const text = s.cursor.remainingText()
    if (text === '') {
      // 空剩余(防御):有下一段则前进,否则章末。
      if (s.cursor.next()) {
        this.speakCurrent()
        return
      }
      this.finishChapter()
      return
    }
    const voice = this.pickVoice()
    if (this.session?.engine === 'system' && voice === null) {
      // 理论上已 blocked(无中文音色);防御:不 speak,给出提示并停止。
      this.stop(this.blockedMessage() || speechErrorNotice('voice-unavailable'))
      return
    }
    const token = ++this.token
    let u: ReaderSpeechUtteranceLike
    try {
      u = factory(text)
    } catch {
      this.stop(speechErrorNotice('synthesis-failed'))
      return
    }
    if (!u || typeof u !== 'object') {
      this.stop(speechErrorNotice('synthesis-failed'))
      return
    }
    u.text = text
    u.lang = (voice && typeof voice.lang === 'string' && voice.lang !== '' ? voice.lang : 'zh-CN')
    u.rate = normalizeTtsRate(s.rate)
    if (voice !== undefined) u.voice = voice
    const baseOffset = s.cursor.charOffset
    // 立即更新高亮/状态并请求重绘(标题段 highlight=null;正文段=已读位置到段尾)。
    this.updateHighlight()
    u.onstart = () => {
      if (token !== this.token) return
      this.host.onSpeechChanged()
    }
    u.onboundary = (ev) => {
      if (token !== this.token || this.session !== s) return
      const charIndex = ev && Number.isFinite(ev.charIndex) ? ev.charIndex : 0
      s.cursor.setBoundary(baseOffset + charIndex)
      this.updateHighlight()
    }
    u.onend = () => {
      if (token !== this.token || this.session !== s) return
      if (s.cursor.next()) {
        this.busyRetried = false
        this.speakCurrent()
      } else {
        this.finishChapter()
      }
    }
    u.onerror = (ev) => {
      if (token !== this.token || this.session !== s) return
      const code = ev && typeof ev.error === 'string' ? ev.error : ''
      const action = classifySpeechError(code, false)
      if (action === 'ignore') return
      if (action === 'not-allowed') {
        // 暂停并提示;保留游标/高亮/段位置/自动滚动 'tts' 暂停。
        this.token++
        try {
          synth.cancel()
        } catch {
          /* 容错 */
        }
        this.status = 'paused'
        this.notice = SPEECH_NOT_ALLOWED_NOTICE
        this.host.onSpeechChanged()
        return
      }
      if (action === 'retry') {
        // 同一段最多重试一次(从当前 charOffset);第二次失败按停止处理。
        if (!this.busyRetried) {
          this.busyRetried = true
          this.token++
          try {
            synth.cancel()
          } catch {
            /* 容错 */
          }
          this.speakCurrent()
          return
        }
        this.stop(speechErrorNotice('audio-busy'))
        return
      }
      this.stop(speechErrorNotice(code))
    }
    this.status = 'speaking'
    this.notice = null
    this.setTtsPause(true)
    this.host.onSpeechChanged()
    try {
      synth.speak(u)
    } catch {
      // speak 抛错:按停止处理,不产生 pageerror。
      this.stop(speechErrorNotice('synthesis-failed'))
    }
  }

  // ---------- #t203d2a HTTP 合成/播放(分块/块推进/失败恢复) ----------

  /** 解析 getSettings 返回({settings} 包裹或扁平)入缓存;坏值按字段回落默认。 */
  private applySettings(raw: unknown): void {
    const rawObj = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const s =
      rawObj.settings !== null && typeof rawObj.settings === 'object'
        ? (rawObj.settings as Record<string, unknown>)
        : rawObj
    const engineRaw = s.ttsEngine
    const engine: TtsEngine =
      engineRaw === 'system-default' || engineRaw === 'system' || engineRaw === 'http'
        ? engineRaw
        : 'system-default'
    this.settings = {
      engine,
      voice: typeof s.ttsVoice === 'string' ? s.ttsVoice : '',
      rate: normalizeTtsRate(s.ttsRate),
      httpRuleId: typeof s.ttsHttpRuleId === 'string' ? s.ttsHttpRuleId : '',
      httpRules: normalizeTtsHttpRules(s.ttsHttpRules),
      ttsContinuous: typeof s.ttsContinuous === 'boolean' ? s.ttsContinuous : true,
    }
  }

  /** 构造期拉取一次设置:更新缓存 + 重绘;失败静默(不抛、不置 notice、保留默认)。 */
  private loadSettingsOnce(): void {
    const gen = ++this.settingsGen
    this.settingsLoadInFlight = true
    const params = this.bridge.bookId ? { bookId: this.bridge.bookId } : {}
    let call: Promise<unknown>
    try {
      call = Promise.resolve(this.bridge.call('getSettings', params))
    } catch {
      this.settingsLoadInFlight = false
      return
    }
    call
      .then((raw) => {
        this.settingsLoadInFlight = false
        if (gen !== this.settingsGen) return
        this.applySettings(raw)
        this.host.onSpeechChanged()
      })
      .catch(() => {
        this.settingsLoadInFlight = false
        /* 静默:保留默认,不置 notice */
      })
  }

  /** 音频对象工厂:bridge.createAudio 优先;否则全局 Audio(适配);都无 = null。不抛错。 */
  private resolveAudioFactory(): (() => ReaderSpeechAudioLike) | null {
    if (typeof this.bridge.createAudio === 'function') {
      return () => this.bridge.createAudio!()
    }
    try {
      const C = (globalThis as { Audio?: unknown }).Audio as (new () => HTMLAudioElement) | undefined
      if (typeof C === 'function') {
        return () => {
          const el = new C()
          const like: ReaderSpeechAudioLike = {
            src: el.src,
            onended: null,
            onerror: null,
            play: () => el.play(),
            pause: () => el.pause(),
            load: () => el.load(),
          }
          Object.defineProperty(like, 'src', {
            get: () => el.src,
            set: (v: string) => {
              el.src = v
            },
            configurable: true,
          })
          el.addEventListener('ended', () => {
            if (like.onended) like.onended()
          })
          el.addEventListener('error', () => {
            if (like.onerror) like.onerror()
          })
          return like
        }
      }
    } catch {
      /* 容错:视同不可用 */
    }
    return null
  }

  /** HTTP 段开始:剩余文本分块(json 规则每块 ≤280 字,其他按 3000 字上限)→ 合成首块。 */
  private httpBeginSegment(): void {
    const s = this.session
    if (!s || this.status !== 'speaking') return
    const rule = s.httpRule
    if (!rule) {
      // 防御:会话无规则快照(理论不可达——start() 已按 blocked 拦截)。
      this.httpFail(this.blockedMessage() || 'HTTP 朗读失败')
      return
    }
    const remaining = s.cursor.remainingText()
    if (remaining === '') {
      // 空剩余(防御):有下一段则前进,否则章末。
      if (s.cursor.next()) {
        this.httpBeginSegment()
        return
      }
      this.finishChapter()
      return
    }
    const limit = rule.responseType === 'json' ? TTS_CHUNK_CHARS : TTS_TEXT_MAX
    this.httpChunks = splitTtsText(remaining, limit)
    this.httpChunkIndex = 0
    this.updateHighlight()
    this.synthesizeCurrentChunk()
  }

  /** 合成当前块:notice=「正在合成语音…」→ ttsSynthesize → 音频源 → 播放;token 守卫迟到响应。 */
  private synthesizeCurrentChunk(): void {
    const s = this.session
    if (!s || this.status !== 'speaking') return
    const chunks = this.httpChunks
    const rule = s.httpRule
    if (!chunks || !rule) {
      this.httpFail('HTTP 朗读失败')
      return
    }
    if (this.httpChunkIndex >= chunks.length) {
      this.httpChunkEnded()
      return
    }
    const text = chunks[this.httpChunkIndex]
    const token = ++this.token
    this.notice = '正在合成语音…'
    this.updateHighlight()
    this.host.onSpeechChanged()
    const params: Record<string, unknown> = {
      ruleId: rule.id,
      text,
      rate: normalizeTtsRate(s.rate),
    }
    let call: Promise<unknown>
    try {
      call = Promise.resolve(this.bridge.call('ttsSynthesize', params))
    } catch (e) {
      call = Promise.reject(e)
    }
    call
      .then((raw) => {
        if (token !== this.token) return
        const src = httpAudioSrc(raw)
        if (src === null) {
          this.httpFail('音频播放失败，检查网络或接口返回格式')
          return
        }
        this.playAudioChunk(token, src)
      })
      .catch((err: unknown) => {
        if (token !== this.token) return
        this.httpFail(httpErrorMessage(err) || 'HTTP 朗读失败')
      })
  }

  /** 挂回调 → 设源 → 播放;play() 兼容同步抛错与 Promise 拒绝(NotAllowedError → 自动播放拦截提示)。 */
  private playAudioChunk(token: number, src: string): void {
    if (token !== this.token || !this.session || this.status !== 'speaking') return
    const factory = this.audioFactory
    if (!factory) {
      this.httpFail('音频播放失败，检查网络或接口返回格式')
      return
    }
    let audio: ReaderSpeechAudioLike
    try {
      audio = factory()
    } catch {
      this.httpFail('音频播放失败，检查网络或接口返回格式')
      return
    }
    if (!audio || typeof audio !== 'object') {
      this.httpFail('音频播放失败，检查网络或接口返回格式')
      return
    }
    this.httpAudio = audio
    audio.onended = () => {
      if (token !== this.token) return
      this.httpChunkEnded()
    }
    audio.onerror = () => {
      if (token !== this.token) return
      this.httpFail('音频播放失败，检查网络或接口返回格式')
    }
    audio.src = src
    let result: Promise<void> | void
    try {
      result = audio.play()
    } catch {
      this.httpFail('音频播放失败，检查网络或接口返回格式')
      return
    }
    const clearNotice = () => {
      if (token !== this.token) return
      this.notice = null
      this.host.onSpeechChanged()
    }
    if (result && typeof (result as Promise<void>).then === 'function') {
      const p = result as Promise<void>
      p.then(clearNotice, (err: unknown) => {
        if (token !== this.token) return
        const name =
          err && typeof err === 'object' && typeof (err as { name?: unknown }).name === 'string'
            ? (err as { name: string }).name
            : ''
        this.httpFail(
          name === 'NotAllowedError'
            ? '浏览器拦住了自动播放，点「继续」重试'
            : '音频播放失败，检查网络或接口返回格式',
        )
      })
    } else {
      clearNotice()
    }
  }

  /** 当前块播完:还有块 → 合成下一块;末块 → 段末(游标推进,下一段或章末)。 */
  private httpChunkEnded(): void {
    const s = this.session
    if (!s || this.status !== 'speaking') return
    const chunks = this.httpChunks
    if (chunks && this.httpChunkIndex < chunks.length - 1) {
      this.httpChunkIndex++
      this.synthesizeCurrentChunk()
      return
    }
    // 末块(或无块):段末——清块状态,游标推进,播下一段或章末。
    this.httpChunks = null
    this.httpChunkIndex = 0
    if (s.cursor.next()) {
      this.busyRetried = false
      this.speakCurrent()
      return
    }
    this.finishChapter()
  }

  /** 停止并清理当前音频对象:清回调、暂停、空源、load(每步容错)。 */
  private httpStopAudio(): void {
    const audio = this.httpAudio
    this.httpAudio = null
    if (!audio) return
    try {
      audio.onended = null
    } catch {
      /* 容错 */
    }
    try {
      audio.onerror = null
    } catch {
      /* 容错 */
    }
    try {
      audio.pause()
    } catch {
      /* 容错 */
    }
    try {
      audio.src = ''
    } catch {
      /* 容错 */
    }
    try {
      audio.load?.()
    } catch {
      /* 容错 */
    }
  }

  /** HTTP 失败:paused + notice(点「继续」重试);游标/高亮/块索引/自动滚动 'tts' 全保留。 */
  private httpFail(notice: string): void {
    this.token++
    this.httpStopAudio()
    this.status = 'paused'
    this.notice = notice
    this.host.onSpeechChanged()
  }

  /** 当前游标高亮 → 场景(段内坐标 = plan 绝对偏移 - 段首偏移)。 */
  private updateHighlight(): void {
    const s = this.session
    if (!s || this.status === 'idle') {
      this.host.scene.setSpeechHighlight(null)
      return
    }
    const range = s.cursor.highlightRange()
    const seg = s.cursor.segment
    if (!range || !seg) {
      this.host.scene.setSpeechHighlight(null)
      return
    }
    const paraIndex = s.segOfPara.get(seg.index)
    if (paraIndex === undefined) {
      this.host.scene.setSpeechHighlight(null)
      return
    }
    this.host.scene.setSpeechHighlight({
      chapterIndex: s.chapterIndex,
      paragraphIndex: paraIndex,
      start: range.start - seg.start,
      end: range.end - seg.start,
    })
    this.host.scene.revealSpeechHighlight()
  }

  // ---------- 播放控制 ----------

  /** 暂停:仅 speaking;取消 utterance/音频、保留游标/高亮/段/块;不重念前缀由 resume 保证。 */
  pause(): void {
    if (this.status !== 'speaking') return
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    // #t203d2a:停在飞合成(token 已作废)与当前音频;迟到结果/旧回调全忽略。
    this.httpStopAudio()
    this.status = 'paused'
    // #t203d2b:跨章切换在飞时保留加载 notice;不作废切换。
    if (!this.transitioning) this.notice = null
    // 自动滚动 'tts' 暂停保持(暂停期间不自动滚动)。
    this.host.onSpeechChanged()
  }

  /** 继续:仅 paused;system 从当前 charOffset 剩余文本继续;#t203d2a http 重新合成当前块。 */
  resume(): void {
    if (this.status !== 'paused' || !this.session) return
    this.status = 'speaking'
    // #t203d2b:跨章切换在飞时保留加载 notice,不 speakCurrent(加载成功后按 speaking 启动新章)。
    if (this.transitioning) {
      this.host.onSpeechChanged()
      return
    }
    this.notice = null
    this.busyRetried = false
    this.host.onSpeechChanged()
    this.speakCurrent()
  }

  toggle(): void {
    if (this.status === 'speaking') this.pause()
    else if (this.status === 'paused') this.resume()
    else this.start()
  }

  /** 停止:取消 utterance/音频、清高亮、移除 'tts' 暂停、游标/计划清空、idle;notice 供朗读条显示。 */
  stop(notice: string | null = null): void {
    this.token++
    // #t203d2b:stop 作废在飞跨章切换(迟到的 openChapter 结果必须静默忽略)。
    this.switchToken++
    this.starting = false
    this.transitioning = false
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    // #t203d2a:停止并清理音频、清块状态。
    this.httpStopAudio()
    this.httpChunks = null
    this.httpChunkIndex = 0
    this.host.scene.setSpeechHighlight(null)
    this.setTtsPause(false)
    this.session = null
    this.status = 'idle'
    this.notice = notice
    this.busyRetried = false
    this.host.clearSpeechFocus()
    this.host.onSpeechChanged()
  }

  /** 下一段:仅 active 且非末尾;paused 时只更新高亮不产生新合成。 */
  nextSegment(): void {
    // #t203d2b:跨章切换在飞时段级导航 no-op。
    if (this.transitioning) return
    const s = this.session
    if (!s || (this.status !== 'speaking' && this.status !== 'paused')) return
    if (s.cursor.isLast) return
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    // #t203d2a:取消在飞合成/音频,块索引复位(新段从块 0 开始)。
    this.httpStopAudio()
    this.httpChunks = null
    this.httpChunkIndex = 0
    if (!s.cursor.next()) return
    this.busyRetried = false
    this.updateHighlight()
    if (this.status === 'speaking') {
      this.speakCurrent()
      return
    }
    this.host.onSpeechChanged()
  }

  /** 上一段:仅 active 且非首段;语义同 nextSegment。 */
  prevSegment(): void {
    // #t203d2b:跨章切换在飞时段级导航 no-op。
    if (this.transitioning) return
    const s = this.session
    if (!s || (this.status !== 'speaking' && this.status !== 'paused')) return
    if (s.cursor.index <= 0) return
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    // #t203d2a:取消在飞合成/音频,块索引复位(新段从块 0 开始)。
    this.httpStopAudio()
    this.httpChunks = null
    this.httpChunkIndex = 0
    if (!s.cursor.prev()) return
    this.busyRetried = false
    this.updateHighlight()
    if (this.status === 'speaking') {
      this.speakCurrent()
      return
    }
    this.host.onSpeechChanged()
  }

  /**
   * 章末(#t203d2b):按边界重拉的最新 ttsContinuous 决定跨章续读或停止。
   * 重入/非 active(idle)直接返回;实际状态迁移在 beginChapterSwitch 异步完成。
   */
  finishChapter(): void {
    if (this.status === 'idle' || this.session === null || this.transitioning) return
    void this.beginChapterSwitch()
  }

  /**
   * #t203d2b 跨章连续朗读切换(章末异步):
   * 旧章回调作废(保留会话对象)→ transitioning=true + 加载 notice → 边界重拉设置
   * → ttsContinuous=false:stop('已读完本章');无下一章:stop('已到全书末尾');
   * openChapter 失败:stop('下一章加载失败，朗读已停止');新章无正文:stop('下一章没有可朗读的正文');
   * 成功:新会话定位第一个正文段(跳过标题),speaking 立即起播,paused 保持暂停。
   * switchToken 守卫:stop/destroy 作废后所有后续步骤(含迟到 openChapter)静默返回。
   */
  private async beginChapterSwitch(): Promise<void> {
    const from = this.session
    if (!from || this.status === 'idle') return
    const gen = ++this.switchToken
    const alive = (): boolean => gen === this.switchToken && this.status !== 'idle'
    // 1) 旧章播放回调作废(token++),停当前音频/块;会话对象保留(旧段信息可见)。
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    this.httpStopAudio()
    this.httpChunks = null
    this.httpChunkIndex = 0
    // 2) 切换态:status/段信息保持;清旧章高亮;保留自动滚动 'tts' 暂停;加载 notice。
    this.transitioning = true
    this.host.scene.setSpeechHighlight(null)
    this.notice = '正在加载下一章…'
    this.host.onSpeechChanged()
    // 3) 边界重拉最新设置(§2.3:失败保留当前缓存继续决策,不停朗读、不置错误 notice)。
    const params = this.bridge.bookId ? { bookId: this.bridge.bookId } : {}
    try {
      const raw = await Promise.resolve(this.bridge.call('getSettings', params))
      if (!alive()) return
      this.applySettings(raw)
    } catch {
      /* 保留缓存 */
    }
    if (!alive()) return
    // 4) 按最新设置决策。
    if (!this.settings.ttsContinuous) {
      this.stop('已读完本章')
      return
    }
    const next = this.host.nextChapterIndex(from.chapterIndex)
    if (next === null) {
      this.stop('已到全书末尾')
      return
    }
    // 5) 加载下一章(false/异常都按失败处理)。
    // openChapter 会把自动滚动置 idle(active=false 后 addPauseReason 被守卫),先记录跨章前状态,成功后恢复。
    const autoScrollWasActive = this.host.scene.isAutoScrollActive()
    let opened = false
    try {
      opened = await Promise.resolve(this.host.openChapter(next))
    } catch {
      opened = false
    }
    if (!alive()) return
    if (opened !== true) {
      this.stop('下一章加载失败，朗读已停止')
      return
    }
    // 6) 新章会话:第一个正文段起(跳过标题);引擎/规则用边界最新设置快照。
    const src = this.host.scene.chapterSpeechSource(next)
    const plan = src ? buildSpeechPlan(src.title, src.paragraphs.join('\n')) : null
    const firstPara = plan ? plan.segments.find((seg) => seg.kind === 'paragraph') : undefined
    if (!src || !plan || !firstPara) {
      this.stop('下一章没有可朗读的正文')
      return
    }
    const enginePlan = resolveTtsEngine(this.settingsView(), {
      supported: this.supported,
      loaded: true,
      voiceLangs: this.voices.map((v) => (v && typeof v.lang === 'string' ? v.lang : '')),
    })
    if (enginePlan.kind === 'blocked') {
      this.stop(enginePlan.message)
      return
    }
    // 段映射与 beginSession 同口径(逐段 trim 精确匹配非空段落)。
    const segOfPara = new Map<number, number>()
    const paras = src.paragraphs
    let k = 0
    for (const seg of plan.segments) {
      if (seg.kind !== 'paragraph') continue
      let found = -1
      while (k < paras.length) {
        const raw = paras[k]
        k++
        if (typeof raw !== 'string' || raw.trim() === '') continue
        if (raw.trim() === seg.text) {
          found = k - 1
          break
        }
      }
      if (found < 0) break
      segOfPara.set(seg.index, found)
    }
    const cursor = new SpeechCursor(plan)
    cursor.setIndex(firstPara.index)
    this.session = {
      plan,
      cursor,
      chapterIndex: next,
      segOfPara,
      engine: this.settings.engine,
      voice: this.settings.voice,
      rate: this.settings.rate,
      httpRule: enginePlan.kind === 'http' ? enginePlan.rule : null,
    }
    this.busyRetried = false
    this.httpChunks = null
    this.httpChunkIndex = 0
    this.transitioning = false
    this.notice = null
    // 强制重同步自动滚动 'tts' 暂停原因(openChapter 重置了自动滚动;勿被 ttsPaused 缓存短路)。
    // openChapter 同时把自动滚动置 idle;跨章前 active 则先恢复滚动会话(start 清原因),再补 'tts'。
    if (autoScrollWasActive) this.host.scene.startAutoScroll()
    this.ttsPaused = false
    this.setTtsPause(true)
    this.updateHighlight()
    this.host.onSpeechChanged()
    // 加载中暂停 → 保持 paused(只保留新会话/高亮);加载中 speaking → 立即起播新章。
    if (this.status === 'speaking') {
      this.speakCurrent()
    }
  }

  /** 清 notice(idle notice 态的关闭按钮 / Escape);条随 notice=null 隐藏。 */
  dismissNotice(): void {
    this.notice = null
    this.host.onSpeechChanged()
  }

  /** 销毁:token++、cancel、移除 voiceschanged 监听、作废在飞设置拉取;不抛异常。 */
  destroy(): void {
    this.token++
    this.settingsGen++
    // #t203d2b:作废在飞跨章切换;清切换态与高亮(迟到回调不得 pageerror)。
    this.switchToken++
    this.transitioning = false
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    // #t203d2a:停止并清理音频、清块状态;迟到合成结果/回调被 token/settingsGen 作废。
    this.httpStopAudio()
    this.httpChunks = null
    this.httpChunkIndex = 0
    if (this.synth && this.voicesChangedListener && typeof this.synth.removeEventListener === 'function') {
      try {
        this.synth.removeEventListener('voiceschanged', this.voicesChangedListener)
      } catch {
        /* 容错 */
      }
    }
    this.voicesChangedListener = null
    this.session = null
    this.status = 'idle'
    this.notice = null
    this.starting = false
    this.host.scene.setSpeechHighlight(null)
  }
}
