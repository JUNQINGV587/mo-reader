<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Hls from 'hls.js'
import MediaControls from './MediaControls.vue'
import { hlsErrorInfo, mediaErrorInfo, type MediaErrorPayload } from './media-error'
import {
  AUDIO_RATES,
  AUDIO_STOP_CHOICES,
  AudioStopTimer,
  audioRemainingLabel,
  normalizeAudioRate,
  type AudioStopChoice,
} from '../../core/reader/audio-timer'

const props = defineProps<{
  src: string
  title?: string
  bookName?: string
  initialPosition?: number
  /** 当前播放的是本地离线文件还是在线代理。 */
  local?: boolean
  /** 上一章播完自动进入下一章时为 true；浏览器可能拦截自动播放。 */
  autoPlay?: boolean
}>()

const emit = defineEmits<{
  (e: 'progress', seconds: number): void
  (e: 'ended'): void
  (e: 'mediaError', payload?: MediaErrorPayload): void
  (e: 'prev', continuePlay?: boolean): void
  (e: 'next', continuePlay?: boolean): void
  /** 自动连播只尝试一次，处理完通知外层清掉标记。 */
  (e: 'autoplayHandled'): void
  (e: 'playState', playing: boolean): void
}>()

const audio = ref<HTMLAudioElement | null>(null)
const failed = ref(false)
const playing = ref(false)
const currentSeconds = ref(0)
const durationSeconds = ref(0)
let hls: Hls | null = null
/** 一次播放只上报一次错误，避免在线回退也失败时反复触发。 */
let reported = false
const stopChoice = ref<AudioStopChoice>('off')
const remaining = ref('')
const timerActive = ref(false)
const timerNotice = ref('')
const rate = ref(normalizeAudioRate(readStoredRate()))
let remainingTicker: ReturnType<typeof setInterval> | null = null
let hiddenWhilePlaying = false

const stopTimer = new AudioStopTimer(() => {
  const el = audio.value
  el?.pause()
  stopChoice.value = 'off'
  remaining.value = ''
  timerActive.value = false
  stopRemainingTicker()
  timerNotice.value = '定时停止：已暂停，播放进度已保留'
  if (el) emit('progress', Math.floor(el.currentTime || 0))
})

function readStoredRate(): number {
  try {
    return normalizeAudioRate(globalThis.localStorage?.getItem('mo-reader-audio-rate'))
  } catch {
    return 1
  }
}

function persistRate(value: number) {
  try {
    globalThis.localStorage?.setItem('mo-reader-audio-rate', String(value))
  } catch {
    // 隐私模式下写不进去就只在本次会话生效
  }
}

function markFailed(payload: MediaErrorPayload = { reason: '播放器报错', permanent: false }) {
  failed.value = true
  if (!reported) {
    reported = true
    emit('mediaError', payload)
  }
}

function onMediaError() {
  markFailed(mediaErrorInfo(audio.value))
}

function stopRemainingTicker() {
  if (remainingTicker !== null) clearInterval(remainingTicker)
  remainingTicker = null
}

function startRemainingTicker() {
  stopRemainingTicker()
  remaining.value = audioRemainingLabel(stopTimer.remainingMs())
  remainingTicker = setInterval(() => {
    if (!stopTimer.active) {
      stopRemainingTicker()
      return
    }
    remaining.value = audioRemainingLabel(stopTimer.remainingMs())
  }, 500)
}

function applyStopChoice(value: string) {
  stopTimer.cancel()
  timerActive.value = false
  stopRemainingTicker()
  remaining.value = ''
  const choice = value as AudioStopChoice
  stopChoice.value = AUDIO_STOP_CHOICES.some((item) => item.value === choice) ? choice : 'off'
  if (stopChoice.value === 'chapter') {
    timerNotice.value = '到本章结束自动停止，不会进入下一章'
    return
  }
  if (stopChoice.value === 'off') {
    timerNotice.value = ''
    return
  }
  stopTimer.start(Number(stopChoice.value))
  timerActive.value = true
  timerNotice.value = '定时停止已开始'
  startRemainingTicker()
}

function applyRate(value: string) {
  rate.value = normalizeAudioRate(value)
  persistRate(rate.value)
  const el = audio.value
  if (el) el.playbackRate = rate.value
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    hiddenWhilePlaying = playing.value
    if (hiddenWhilePlaying) timerNotice.value = '页面在后台，浏览器可能暂停播放；回到页面会检查播放状态'
    return
  }
  if (!hiddenWhilePlaying) return
  hiddenWhilePlaying = false
  timerNotice.value = playing.value
    ? '后台仍在播放'
    : '后台期间播放被浏览器暂停，点播放继续（进度已保留）'
}

const isHls = computed(() => /\.m3u8(\?|#|$)/i.test(props.src || ''))
const looksLikeMedia = computed(() => /\.(m3u8|mp3|m4a|aac|ogg|wav|flac)(\?|#|$)/i.test(props.src || ''))
const externalOnly = computed(() => !!props.src && !looksLikeMedia.value && /\/player\?|jx\.|vodplay/i.test(props.src))

function destroyHls() {
  if (hls) {
    hls.destroy()
    hls = null
  }
}

function syncDuration() {
  const el = audio.value
  const total = el?.duration ?? 0
  durationSeconds.value = Number.isFinite(total) && total > 0 ? total : 0
}

function seekToStart() {
  const el = audio.value
  if (!el) return
  const start = Number(props.initialPosition ?? 0)
  if (start > 0 && Number.isFinite(start)) {
    try {
      el.currentTime = start
      currentSeconds.value = el.currentTime
    } catch {
      // 元数据未就绪时忽略
    }
  }
}

function attach() {
  const el = audio.value
  if (!el) return
  destroyHls()
  failed.value = false
  reported = false
  playing.value = false
  currentSeconds.value = 0
  durationSeconds.value = 0
  timerNotice.value = ''
  el.removeAttribute('src')
  el.load()
  const src = props.src || ''
  if (!src || externalOnly.value) return
  if (isHls.value && Hls.isSupported()) {
    hls = new Hls({ enableWorker: true })
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data?.fatal) markFailed(hlsErrorInfo(data))
    })
    hls.loadSource(src)
    hls.attachMedia(el)
  } else {
    el.src = src
  }
}

function onLoadedMetadata() {
  syncDuration()
  seekToStart()
  const el = audio.value
  if (el) el.playbackRate = rate.value
  if (props.autoPlay && el && el.paused) {
    void el.play().catch(() => {
      timerNotice.value = '浏览器阻止了自动连播，点播放继续'
    })
  }
  if (props.autoPlay) emit('autoplayHandled')
}

function onTimeUpdate() {
  const el = audio.value
  if (!el) return
  currentSeconds.value = el.currentTime || 0
  emit('progress', Math.floor(el.currentTime || 0))
}

function onPlay() {
  playing.value = true
  emit('playState', true)
}

function onPause() {
  playing.value = false
  emit('playState', false)
}

function onEnded() {
  playing.value = false
  emit('playState', false)
  if (stopChoice.value === 'chapter') {
    stopChoice.value = 'off'
    stopTimer.cancel()
    timerActive.value = false
    stopRemainingTicker()
    remaining.value = ''
    timerNotice.value = '本章已结束，已按定时设置停止'
    return
  }
  emit('ended')
}

function togglePlay() {
  const el = audio.value
  if (!el) return
  if (el.paused) {
    void el.play().catch(() => {
      // 自动播放策略或源不可用时保持暂停，不当作媒体错误
    })
  } else {
    el.pause()
  }
}

function seekTo(seconds: number) {
  const el = audio.value
  if (!el) return
  const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0
  const target = Math.max(0, total > 0 ? Math.min(seconds, total) : seconds)
  try {
    el.currentTime = target
    currentSeconds.value = el.currentTime
  } catch {
    // 元数据未就绪时忽略
  }
}

onMounted(() => {
  attach()
  document.addEventListener('visibilitychange', onVisibilityChange)
})

watch(
  () => props.src,
  () => {
    attach()
    seekToStart()
  },
)

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  stopTimer.cancel()
  stopRemainingTicker()
  destroyHls()
})
</script>

<template>
  <div class="mo-audio" data-testid="audio-reader">
    <div class="mo-audio-card">
      <div class="mo-audio-cover" aria-hidden="true">♪</div>
      <div class="mo-audio-meta">
        <strong>{{ bookName || '音频' }}</strong>
        <span>{{ title || '当前章节' }}</span>
        <em class="mo-audio-source" data-testid="media-source-label">{{ local ? '本地' : '在线' }}</em>
      </div>
      <div v-if="externalOnly" class="mo-audio-external">
        <p>该源返回的是网页播放器，无法内嵌播放。</p>
        <a :href="src" target="_blank" rel="noreferrer">在浏览器打开播放页</a>
      </div>
      <template v-else>
        <audio
          ref="audio"
          class="mo-audio-el"
          preload="metadata"
          @loadedmetadata="onLoadedMetadata"
          @durationchange="syncDuration"
          @timeupdate="onTimeUpdate"
          @play="onPlay"
          @pause="onPause"
          @ended="onEnded"
          @error="onMediaError"
        />
        <MediaControls
          :current="currentSeconds"
          :duration="durationSeconds"
          :playing="playing"
          tone="light"
          @toggle="togglePlay"
          @seek="seekTo"
          @prev="emit('prev', playing)"
          @next="emit('next', playing)"
        />
        <div class="mo-audio-tools">
          <label class="mo-audio-tool">
            <span>定时</span>
            <select :value="stopChoice" data-testid="audio-stop" @change="applyStopChoice(($event.target as HTMLSelectElement).value)">
              <option v-for="item in AUDIO_STOP_CHOICES" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </label>
          <label class="mo-audio-tool">
            <span>倍速</span>
            <select :value="String(rate)" data-testid="audio-rate" @change="applyRate(($event.target as HTMLSelectElement).value)">
              <option v-for="item in AUDIO_RATES" :key="item" :value="String(item)">{{ item }}×</option>
            </select>
          </label>
          <span v-if="remaining" class="mo-audio-remaining" data-testid="audio-remaining">剩余 {{ remaining }}</span>
          <button v-if="timerActive" class="mo-audio-cancel" data-testid="audio-stop-cancel" @click="applyStopChoice('off')">取消</button>
        </div>
        <p v-if="timerNotice" class="mo-audio-timer-notice" data-testid="audio-timer-notice" role="status">{{ timerNotice }}</p>
      </template>
      <p v-if="failed" class="mo-audio-error" data-testid="audio-error">音频加载失败（代理播放失败或网络异常）：{{ src }}</p>
      <a v-if="failed" class="mo-audio-link" :href="src" target="_blank" rel="noreferrer">在浏览器打开</a>
    </div>
  </div>
</template>

<style scoped>
.mo-audio {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: 24px 24px calc(24px + var(--mo-safe-bottom, env(safe-area-inset-bottom, 0px)));
  background: var(--mo-paper, #f8f5ee);
}
.mo-audio-card {
  box-sizing: border-box;
  width: min(420px, 90%);
  padding: 24px;
  border: 1px solid var(--mo-line, #e2dccf);
  border-radius: 16px;
  background: #fffdf8;
  text-align: center;
}
.mo-audio-cover {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 96px;
  height: 96px;
  margin: 0 auto 16px;
  border-radius: 50%;
  background: #3d6b53;
  color: #f6f1e7;
  font-size: 40px;
}
.mo-audio-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 18px;
  color: var(--mo-ink, #26231d);
}
.mo-audio-meta span {
  font-size: 13px;
  color: var(--mo-muted, #8a8377);
}
.mo-audio-source {
  align-self: center;
  padding: 1px 10px;
  border: 1px solid #d8d2c4;
  border-radius: 999px;
  font-size: 12px;
  font-style: normal;
  color: #6d675c;
}
/* 隐藏原生 <audio>，只保留播放能力；不用 display:none，避免移动端暂停播放。 */
.mo-audio-el {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.mo-audio-external {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--mo-ink, #26231d);
}
.mo-audio-external a,
.mo-audio-link {
  color: #3d6b53;
  font-size: 13px;
}
.mo-audio-error {
  margin-top: 12px;
  font-size: 12px;
  color: #a8402e;
  word-break: break-all;
}
.mo-audio-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px 12px;
  margin-top: 12px;
  font-size: 12px;
  color: var(--mo-ink-soft, #6f6a5f);
}
.mo-audio-tool {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.mo-audio-tool select {
  min-height: 32px;
  padding: 2px 6px;
  font-size: 12px;
  color: var(--mo-ink, #26231d);
  background: #fffdf8;
  border: 1px solid var(--mo-line, #e2dccf);
  border-radius: 6px;
}
.mo-audio-remaining {
  font-variant-numeric: tabular-nums;
}
.mo-audio-cancel {
  min-height: 32px;
  padding: 2px 10px;
  font-size: 12px;
  color: #3d6b53;
  background: #f4f7f2;
  border: 1px solid #b9cbbd;
  border-radius: 6px;
}
.mo-audio-timer-notice {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #6f6a5f;
}
</style>
