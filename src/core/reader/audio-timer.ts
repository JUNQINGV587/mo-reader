/**
 * 音频定时停止：纯逻辑，时钟可注入，便于单测。
 *
 * 定时到点只暂停播放，不销毁播放器，当前进度留在 audio.currentTime 里。
 */

export type AudioStopChoice = 'off' | '1' | '5' | '15' | 'chapter'

export const AUDIO_STOP_CHOICES: { value: AudioStopChoice; label: string }[] = [
  { value: 'off', label: '不定时' },
  { value: '1', label: '1 分钟' },
  { value: '5', label: '5 分钟' },
  { value: '15', label: '15 分钟' },
  { value: 'chapter', label: '本章结束' },
]

/** 倍速档位：0.5–2.0，切换只改 playbackRate，不动 currentTime。 */
export const AUDIO_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const

export function normalizeAudioRate(value: unknown, fallback = 1): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(0.5, Math.min(2, Math.round(num * 100) / 100))
}

export interface AudioClock {
  now: () => number
  setTimeout: (handler: () => void, ms: number) => number
  clearTimeout: (handle: number) => void
}

const defaultClock: AudioClock = {
  now: () => Date.now(),
  setTimeout: (handler, ms) => globalThis.setTimeout(handler, ms) as unknown as number,
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
}

export class AudioStopTimer {
  private handle: number | null = null
  private deadline = 0

  constructor(
    private readonly onExpire: () => void,
    private readonly clock: AudioClock = defaultClock,
  ) {}

  get active(): boolean {
    return this.handle !== null
  }

  remainingMs(): number {
    if (this.handle === null) return 0
    return Math.max(0, this.deadline - this.clock.now())
  }

  /** 分钟数由调用方从档位换算；重复 start 会先取消旧定时。 */
  start(minutes: number): void {
    this.cancel()
    const ms = Math.max(1, Math.round(minutes * 60_000))
    this.deadline = this.clock.now() + ms
    this.handle = this.clock.setTimeout(() => {
      this.handle = null
      this.deadline = 0
      this.onExpire()
    }, ms)
  }

  cancel(): void {
    if (this.handle !== null) this.clock.clearTimeout(this.handle)
    this.handle = null
    this.deadline = 0
  }
}

/** 剩余时间显示成 mm:ss，供定时条实时更新。 */
export function audioRemainingLabel(ms: number): string {
  const total = Math.max(0, Math.ceil(Number(ms) / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}
