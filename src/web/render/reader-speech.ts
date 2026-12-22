// #t203d1 朗读播放控制器:状态机 / 朗读计划 / 游标 / utterance 生命周期。
// 纯控制器:不碰 DOM、不绘制;GPU 绘制/命中/焦点归 reader-shell,几何/滚动归 reader-scene。
// 契约类型(ReaderSpeechBridge/ReaderSpeechView 等)声明在 reader-shell.ts(卡片 §7.2 grep 验收),
// 本文件只以 import type 引入(编译期擦除,无运行时循环依赖)。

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
import { normalizeTtsRate, type TtsEngine } from '../../core/reader/tts'
import type { ParagraphAnchor } from '../../core/reader/scroll-session'
import type { AutoScrollPauseReason } from '../../core/reader/auto-scroll'
import type { ReaderSpeechHighlight, ReaderSpeechSource } from './reader-scene'
import type {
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
    currentAnchor(): ParagraphAnchor | null
  }
  /** 任何可观察状态变化都走这里(壳层实现为 requestFrame)。 */
  onSpeechChanged(): void
  /** 清壳层朗读焦点(focusId 为 speech-* 时;停止/销毁路径用)。 */
  clearSpeechFocus(): void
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
  private settings: { engine: TtsEngine; voice: string; rate: number } = {
    engine: 'system-default',
    voice: '',
    rate: 1,
  }
  /** 自动滚动 'tts' 暂停原因是否由本控制器持有(幂等开关)。 */
  private ttsPaused = false
  /** 当前段 audio-busy 重试是否已用过(换段/恢复时复位)。 */
  private busyRetried = false

  constructor(bridge: ReaderSpeechBridge, host: SpeechControllerHost) {
    this.bridge = bridge
    this.host = host
    this.synth = bridge.synth ?? resolveGlobalSynth()
    this.utteranceFactory =
      typeof bridge.createUtterance === 'function'
        ? (text) => bridge.createUtterance!(text)
        : resolveGlobalUtteranceFactory()
    this.supported = this.synth !== null && this.utteranceFactory !== null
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

  /** 入口禁用原因('' = 可用):不支持 → UNSUPPORTED;无中文音色 → NO_VOICE。 */
  private blockedMessage(): string {
    return speechBlockedMessage({
      supported: this.supported,
      loaded: true,
      voiceLangs: this.voices.map((v) => (v && typeof v.lang === 'string' ? v.lang : '')),
    })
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

  /** more「开始朗读」/ 朗读条 toggle(idle)入口;blocked 时只给提示,不建计划。 */
  start(): void {
    if (this.starting || this.status !== 'idle') return
    const msg = this.blockedMessage()
    if (msg !== '') {
      this.notice = msg
      this.host.onSpeechChanged()
      return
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
        this.settings = { engine, voice: typeof s.ttsVoice === 'string' ? s.ttsVoice : '', rate: normalizeTtsRate(s.ttsRate) }
        if (engine === 'http') {
          // HTTP 引擎本卡不实现合成:明确提示并保持 idle,不建计划、不产生 utterance。
          this.notice = 'HTTP 朗读暂未接入'
          this.status = 'idle'
          this.host.onSpeechChanged()
          return
        }
        this.beginSession()
      })
      .catch(() => {
        if (token !== this.token) return
        this.starting = false
        this.notice = '朗读设置加载失败'
        this.status = 'idle'
        this.host.onSpeechChanged()
      })
  }

  /** 建计划:当前锚点章 → 段落映射 → 起点段 → speaking + speakCurrent。 */
  private beginSession(): void {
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
    }
    this.busyRetried = false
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

  /** 当前段剩余文本的 utterance;token 守卫所有回调(过期一律忽略)。 */
  private speakCurrent(): void {
    const s = this.session
    if (!s || this.status !== 'speaking') return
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

  /** 暂停:仅 speaking;取消 utterance、保留游标/高亮/段;不重念前缀由 resume 保证。 */
  pause(): void {
    if (this.status !== 'speaking') return
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    this.status = 'paused'
    this.notice = null
    // 自动滚动 'tts' 暂停保持(暂停期间不自动滚动)。
    this.host.onSpeechChanged()
  }

  /** 继续:仅 paused;从当前 charOffset 的剩余文本继续(不重念前缀)。 */
  resume(): void {
    if (this.status !== 'paused' || !this.session) return
    this.status = 'speaking'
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

  /** 停止:取消 utterance、清高亮、移除 'tts' 暂停、游标/计划清空、idle;notice 供朗读条显示。 */
  stop(notice: string | null = null): void {
    this.token++
    this.starting = false
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    this.host.scene.setSpeechHighlight(null)
    this.setTtsPause(false)
    this.session = null
    this.status = 'idle'
    this.notice = notice
    this.busyRetried = false
    this.host.clearSpeechFocus()
    this.host.onSpeechChanged()
  }

  /** 下一段:仅 active 且非末尾;paused 时只更新高亮不产生新 utterance。 */
  nextSegment(): void {
    const s = this.session
    if (!s || (this.status !== 'speaking' && this.status !== 'paused')) return
    if (s.cursor.isLast) return
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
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
    const s = this.session
    if (!s || (this.status !== 'speaking' && this.status !== 'paused')) return
    if (s.cursor.index <= 0) return
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
    if (!s.cursor.prev()) return
    this.busyRetried = false
    this.updateHighlight()
    if (this.status === 'speaking') {
      this.speakCurrent()
      return
    }
    this.host.onSpeechChanged()
  }

  /** 章末:等价 stop('已读完本章')。 */
  finishChapter(): void {
    this.stop('已读完本章')
  }

  /** 清 notice(idle notice 态的关闭按钮 / Escape);条随 notice=null 隐藏。 */
  dismissNotice(): void {
    this.notice = null
    this.host.onSpeechChanged()
  }

  /** 销毁:token++、cancel、移除 voiceschanged 监听;不抛异常。 */
  destroy(): void {
    this.token++
    try {
      this.synth?.cancel()
    } catch {
      /* 容错 */
    }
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
  }
}