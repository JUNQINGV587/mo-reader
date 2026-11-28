<script setup lang="ts">
import { computed } from 'vue'

/**
 * 播放器自绘控制条：播放/暂停、上一章/下一章、可拖动进度条与时间。
 * 控件最小可点区域统一走 --mo-tap（44 CSS px），不改变图标视觉尺寸。
 */
const props = defineProps<{
  /** 当前播放秒数。 */
  current: number
  /** 总时长秒数；未知（直播流、元数据未就绪）时为 0。 */
  duration: number
  playing: boolean
  /** 深色播放页（视频）用浅色控件，默认浅色。 */
  tone?: 'light' | 'dark'
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'prev'): void
  (e: 'next'): void
  (e: 'seek', seconds: number): void
}>()

const safeDuration = computed(() =>
  Number.isFinite(props.duration) && props.duration > 0 ? props.duration : 0,
)
const safeCurrent = computed(() => {
  const value = Number.isFinite(props.current) && props.current > 0 ? props.current : 0
  return safeDuration.value > 0 ? Math.min(value, safeDuration.value) : value
})
const percent = computed(() =>
  safeDuration.value > 0 ? Math.round((safeCurrent.value / safeDuration.value) * 1000) / 10 : 0,
)
const toneClass = computed(() => (props.tone === 'dark' ? 'tone-dark' : 'tone-light'))

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0:00'
  const total = Math.floor(value)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function onSeek(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(value)) emit('seek', Math.max(0, value))
}
</script>

<template>
  <div class="mo-controls" :class="toneClass" data-testid="media-controls">
    <p class="mo-controls-time" aria-hidden="true">
      <span data-testid="media-time-current">{{ formatTime(safeCurrent) }}</span>
      <span class="mo-controls-sep">/</span>
      <span data-testid="media-time-total">{{ formatTime(safeDuration) }}</span>
    </p>
    <input
      class="mo-controls-range"
      type="range"
      min="0"
      :max="safeDuration"
      step="1"
      :value="safeCurrent"
      :disabled="safeDuration <= 0"
      :style="{ '--mo-progress': percent + '%' }"
      aria-label="播放进度"
      :aria-valuetext="`${formatTime(safeCurrent)} / ${formatTime(safeDuration)}`"
      @input="onSeek"
    />
    <div class="mo-controls-buttons" role="group" aria-label="播放控制">
      <button
        type="button"
        class="mo-controls-btn"
        aria-label="上一章"
        title="上一章"
        data-testid="media-prev"
        @click="emit('prev')"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M6 5h2.4v14H6zM20 5.2v13.6L10 12z" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        class="mo-controls-btn mo-controls-toggle"
        :aria-label="playing ? '暂停' : '播放'"
        :title="playing ? '暂停' : '播放'"
        data-testid="media-toggle"
        @click="emit('toggle')"
      >
        <svg v-if="playing" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M8 5.2v13.6L19 12z" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        class="mo-controls-btn"
        aria-label="下一章"
        title="下一章"
        data-testid="media-next"
        @click="emit('next')"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M15.6 5H18v14h-2.4zM4 5.2v13.6L14 12z" fill="currentColor" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.mo-controls {
  --mo-player-ink: var(--mo-ink, #26231d);
  --mo-player-muted: var(--mo-muted, #8a8377);
  --mo-player-line: var(--mo-line, #e2dccf);
  --mo-player-accent: var(--mo-accent, #3d6b53);
  --mo-player-hover: rgba(61, 107, 83, 0.12);
  --mo-player-toggle-ink: #fffdf8;
  width: 100%;
  margin-top: 12px;
  color: var(--mo-player-ink);
}
.mo-controls.tone-dark {
  --mo-player-ink: #f2efe8;
  --mo-player-muted: #9a958c;
  --mo-player-line: #3a3d44;
  --mo-player-accent: #9ec7b0;
  --mo-player-hover: rgba(255, 255, 255, 0.14);
  --mo-player-toggle-ink: #101114;
}
.mo-controls-time {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin: 0 2px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--mo-player-muted);
  font-variant-numeric: tabular-nums;
}
.mo-controls-sep {
  opacity: 0.7;
}
.mo-controls-range {
  -webkit-appearance: none;
  appearance: none;
  display: block;
  width: 100%;
  height: var(--mo-tap, 44px);
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  touch-action: pan-y;
}
.mo-controls-range:disabled {
  cursor: default;
  opacity: 0.45;
}
.mo-controls-range:focus-visible {
  outline: 2px solid var(--mo-player-accent);
  outline-offset: 2px;
  border-radius: 999px;
}
.mo-controls-range::-webkit-slider-runnable-track {
  height: 6px;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    var(--mo-player-accent) 0,
    var(--mo-player-accent) var(--mo-progress, 0%),
    var(--mo-player-line) var(--mo-progress, 0%),
    var(--mo-player-line) 100%
  );
}
.mo-controls-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: var(--mo-tap, 44px);
  height: var(--mo-tap, 44px);
  margin-top: calc((6px - var(--mo-tap, 44px)) / 2);
  border: calc((var(--mo-tap, 44px) - 14px) / 2) solid transparent;
  border-radius: 50%;
  background: var(--mo-player-accent);
  background-clip: content-box;
  box-sizing: border-box;
  cursor: pointer;
}
.mo-controls-range::-moz-range-track {
  height: 6px;
  border: 0;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    var(--mo-player-accent) 0,
    var(--mo-player-accent) var(--mo-progress, 0%),
    var(--mo-player-line) var(--mo-progress, 0%),
    var(--mo-player-line) 100%
  );
}
.mo-controls-range::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: calc((var(--mo-tap, 44px) - 14px) / 2) solid transparent;
  border-radius: 50%;
  background: var(--mo-player-accent);
  background-clip: content-box;
  box-sizing: border-box;
  cursor: pointer;
}
.mo-controls-buttons {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 2px;
}
.mo-controls-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--mo-tap, 44px);
  height: var(--mo-tap, 44px);
  min-width: var(--mo-tap, 44px);
  min-height: var(--mo-tap, 44px);
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--mo-player-ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.mo-controls-btn:hover,
.mo-controls-btn:active {
  background: var(--mo-player-hover);
}
.mo-controls-btn:focus-visible {
  outline: 2px solid var(--mo-player-accent);
  outline-offset: 2px;
}
.mo-controls-toggle {
  background: var(--mo-player-accent);
  color: var(--mo-player-toggle-ink);
}
.mo-controls-toggle:hover,
.mo-controls-toggle:active {
  background: var(--mo-player-accent);
  filter: brightness(1.06);
}
@media (prefers-reduced-motion: reduce) {
  .mo-controls-btn {
    transition: none;
  }
}
</style>
