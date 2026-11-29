<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Hls from 'hls.js'
import MediaControls from './MediaControls.vue'
import { hlsErrorInfo, mediaErrorInfo, type MediaErrorPayload } from './media-error'

const props = defineProps<{
  src: string
  title?: string
  bookName?: string
  initialPosition?: number
  /** 当前播放的是本地离线文件还是在线代理。 */
  local?: boolean
}>()

const emit = defineEmits<{
  (e: 'progress', seconds: number): void
  (e: 'ended'): void
  (e: 'mediaError', payload?: MediaErrorPayload): void
  (e: 'prev'): void
  (e: 'next'): void
}>()

const video = ref<HTMLVideoElement | null>(null)
const fullscreen = ref(false)
const failed = ref(false)
const playing = ref(false)
const currentSeconds = ref(0)
const durationSeconds = ref(0)
let hls: Hls | null = null
/** 一次播放只上报一次错误，避免在线回退也失败时反复触发。 */
let reported = false

function markFailed(payload: MediaErrorPayload = { reason: '播放器报错', permanent: false }) {
  failed.value = true
  if (!reported) {
    reported = true
    emit('mediaError', payload)
  }
}

function onMediaError() {
  markFailed(mediaErrorInfo(video.value))
}

const isHls = computed(() => /\.m3u8(\?|#|$)/i.test(props.src || ''))
const looksLikeMedia = computed(() => /\.(m3u8|mp4|webm|ogg|flv|mkv)(\?|#|$)/i.test(props.src || ''))
const externalOnly = computed(() => !!props.src && !looksLikeMedia.value && /\/player\?|jx\.|vodplay/i.test(props.src))

function destroyHls() {
  if (hls) {
    hls.destroy()
    hls = null
  }
}

function syncDuration() {
  const el = video.value
  const total = el?.duration ?? 0
  durationSeconds.value = Number.isFinite(total) && total > 0 ? total : 0
}

function seekToStart() {
  const el = video.value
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
  const el = video.value
  if (!el) return
  destroyHls()
  failed.value = false
  reported = false
  playing.value = false
  currentSeconds.value = 0
  durationSeconds.value = 0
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
}

function onTimeUpdate() {
  const el = video.value
  if (!el) return
  currentSeconds.value = el.currentTime || 0
  emit('progress', Math.floor(el.currentTime || 0))
}

function onPlay() {
  playing.value = true
}

function onPause() {
  playing.value = false
}

function onEnded() {
  playing.value = false
  emit('ended')
}

function togglePlay() {
  const el = video.value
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
  const el = video.value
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

onMounted(attach)

watch(
  () => props.src,
  () => {
    attach()
    seekToStart()
  },
)

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      fullscreen.value = false
    } else if (video.value?.requestFullscreen) {
      await video.value.requestFullscreen()
      fullscreen.value = true
    }
  } catch {
    // 宿主不允许全屏时保持普通播放
  }
}

function onFullscreenChange() {
  fullscreen.value = document.fullscreenElement === video.value
}

onMounted(() => document.addEventListener('fullscreenchange', onFullscreenChange))
onUnmounted(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  destroyHls()
})
</script>

<template>
  <div class="mo-video" data-testid="video-reader">
    <div class="mo-video-head">
      <strong>{{ bookName || '视频' }}</strong>
      <span>{{ title || '当前章节' }}</span>
      <em class="mo-video-source" data-testid="media-source-label">{{ local ? '本地' : '在线' }}</em>
    </div>
    <div v-if="externalOnly" class="mo-video-external">
      <p>该源返回的是网页播放器，无法内嵌播放。</p>
      <a :href="src" target="_blank" rel="noreferrer">在浏览器打开播放页</a>
    </div>
    <div v-else class="mo-video-body">
      <video
        ref="video"
        class="mo-video-el"
        playsinline
        preload="metadata"
        @loadedmetadata="onLoadedMetadata"
        @durationchange="syncDuration"
        @timeupdate="onTimeUpdate"
        @play="onPlay"
        @pause="onPause"
        @ended="onEnded"
        @error="onMediaError"
      />
      <div class="mo-video-controls">
        <MediaControls
          :current="currentSeconds"
          :duration="durationSeconds"
          :playing="playing"
          tone="dark"
          @toggle="togglePlay"
          @seek="seekTo"
          @prev="emit('prev')"
          @next="emit('next')"
        />
        <button class="mo-btn tiny" data-testid="video-fullscreen" @click="toggleFullscreen">{{ fullscreen ? '退出全屏' : '全屏' }}</button>
      </div>
    </div>
    <p v-if="failed" class="mo-video-error" data-testid="video-error">视频加载失败（代理播放失败或网络异常）：{{ src }}</p>
    <a v-if="failed" class="mo-video-link" :href="src" target="_blank" rel="noreferrer">在浏览器打开</a>
  </div>
</template>

<style scoped>
.mo-video {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding: 16px 16px calc(16px + var(--mo-safe-bottom, env(safe-area-inset-bottom, 0px)));
  background: #101114;
}
.mo-video-head {
  display: flex;
  gap: 10px;
  align-items: baseline;
  align-self: stretch;
  padding: 0 4px 12px;
  color: #f2efe8;
}
.mo-video-head span {
  font-size: 12px;
  color: #9a958c;
}
.mo-video-source {
  margin-left: auto;
  padding: 1px 10px;
  border: 1px solid #3a3d44;
  border-radius: 999px;
  font-size: 12px;
  font-style: normal;
  color: #9a958c;
}
.mo-video-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  width: 100%;
  min-height: 0;
}
.mo-video-el {
  width: 100%;
  max-width: 960px;
  flex: 1 1 auto;
  min-height: 0;
  background: #000;
  object-fit: contain;
}
.mo-video-controls {
  flex: 0 0 auto;
  width: 100%;
  max-width: 960px;
}
.mo-video-external {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  margin-top: 64px;
  color: #d8d4c8;
}
.mo-video-external a,
.mo-video-link {
  color: #9ec7b0;
  font-size: 13px;
}
.mo-video-error {
  margin-top: 12px;
  font-size: 12px;
  color: #ff8a7a;
  word-break: break-all;
}
</style>
