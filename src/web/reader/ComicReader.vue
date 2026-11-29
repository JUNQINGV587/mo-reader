<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  COMIC_BRIGHTNESS_MAX,
  COMIC_BRIGHTNESS_MIN,
  clampComicPan,
  clampComicZoom,
  comicFilterStyle,
  doubleTapComicZoom,
  pinchComicZoom,
  touchCenter,
  touchDistance,
  type ComicPoint,
} from '../../core/reader/comic-zoom'

const props = withDefaults(
  defineProps<{
    images: string[]
    title?: string
    initialPage?: number
    /** 当前读的是本地离线文件还是在线代理。 */
    local?: boolean
    brightness?: number
    contrast?: number
    grayscale?: boolean
    inkMode?: boolean
  }>(),
  {
    brightness: 100,
    contrast: 100,
    grayscale: false,
    inkMode: false,
  },
)

const emit = defineEmits<{
  (e: 'page', payload: { page: number; total: number }): void
  (e: 'mediaError', payload?: { reason?: string; permanent?: boolean }): void
  (e: 'quality', payload: {
    brightness: number
    contrast: number
    grayscale: boolean
    inkMode: boolean
  }): void
  (e: 'adjacent', delta: number): void
}>()

const scroller = ref<HTMLElement | null>(null)
const current = ref(0)
const broken = ref(0)
/** 一批图片只上报一次错误，避免一张坏图触发多次在线回退。 */
let reported = false
const pageEls = ref<(HTMLElement | null)[]>([])

const zoom = ref(1)
const pan = reactive<ComicPoint>({ x: 0, y: 0 })
const viewport = reactive({ width: 0, height: 0 })
/** 缩放原点固定在“进入缩放时视口中心”对应的内容位置，避免围绕整章中点缩放。 */
const originY = ref(0)
const canvasStyle = computed(() => ({
  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom.value})`,
  transformOrigin: `50% ${originY.value}px`,
}))
const zoomed = computed(() => zoom.value > 1.01)

const qualityOpen = ref(false)
const quality = reactive({
  brightness: props.brightness,
  contrast: props.contrast,
  grayscale: props.grayscale,
  inkMode: props.inkMode,
})
const filterStyle = computed(() => comicFilterStyle(quality))

watch(
  () => [props.brightness, props.contrast, props.grayscale, props.inkMode] as const,
  ([brightness, contrast, grayscale, inkMode]) => {
    quality.brightness = brightness
    quality.contrast = contrast
    quality.grayscale = grayscale
    quality.inkMode = inkMode
  },
)

function patchQuality(patch: Partial<typeof quality>) {
  Object.assign(quality, patch)
  emit('quality', { ...quality })
}

function resetQuality() {
  patchQuality({ brightness: 100, contrast: 100, grayscale: false, inkMode: false })
}

/** 失败重试：只给这一张加一次性参数，不动其它图片。 */
const retryNonce = reactive<Record<number, number>>({})
const failed = reactive(new Set<number>())
let preloaded = new Set<string>()

function imageSrc(src: string, index: number): string {
  const nonce = retryNonce[index]
  if (!nonce || !/^https?:/i.test(src)) return src
  return `${src}${src.includes('?') ? '&' : '?'}mo_retry=${nonce}`
}

function setPageEl(index: number, el: unknown) {
  pageEls.value[index] = (el as HTMLElement | null) ?? null
}

function clamp(value: number): number {
  return Math.max(0, Math.min(props.images.length - 1, value))
}

function resetZoom() {
  zoom.value = 1
  pan.x = 0
  pan.y = 0
  pinchDistance = 0
  dragStart = null
  touchStart = null
}

function scrollToPage(page: number) {
  const box = scroller.value
  const target = pageEls.value[clamp(page)]
  if (box && target) box.scrollTop = target.offsetTop
}

function syncPage() {
  const box = scroller.value
  if (!box || !props.images.length) return
  const middle = box.scrollTop + box.clientHeight / 2
  let index = 0
  for (let i = 0; i < pageEls.value.length; i += 1) {
    const el = pageEls.value[i]
    if (el && el.offsetTop <= middle) index = i
    else if (el) break
  }
  if (index !== current.value) {
    current.value = index
    emit('page', { page: index, total: props.images.length })
  }
}

function preloadAround(index: number) {
  for (const next of [index + 1, index + 2]) {
    const src = props.images[next]
    if (!src || preloaded.has(src) || failed.has(next)) continue
    preloaded.add(src)
    const img = new Image()
    img.src = src
  }
}

function markLoaded(index: number) {
  failed.delete(index)
  preloadAround(index)
}

function markBroken(index: number, event: Event) {
  const el = event.target as HTMLImageElement
  el.style.opacity = '0.2'
  failed.add(index)
  broken.value = failed.size
  if (!reported) {
    reported = true
    emit('mediaError', { reason: `${failed.size} 张图片加载失败` })
  }
}

function retryImage(index: number) {
  retryNonce[index] = (retryNonce[index] ?? 0) + 1
  failed.delete(index)
  broken.value = failed.size
  reported = false
}

function retryAllBroken() {
  for (const index of [...failed]) retryImage(index)
}

let pinchBase = 1
let pinchDistance = 0
let dragStart: { x: number; y: number; panX: number; panY: number } | null = null
let touchStart: { x: number; y: number; time: number } | null = null
let lastTapAt = 0

function measureViewport() {
  const box = scroller.value
  if (!box) return
  viewport.width = box.clientWidth
  viewport.height = box.clientHeight
  if (zoom.value <= 1.01) originY.value = box.scrollTop + box.clientHeight / 2
}

function onTouchStart(event: TouchEvent) {
  measureViewport()
  if (event.touches.length >= 2) {
    const [a, b] = [event.touches[0]!, event.touches[1]!]
    pinchBase = zoom.value
    pinchDistance = touchDistance({ x: a.clientX, y: a.clientY }, { x: b.clientX, y: b.clientY })
    dragStart = null
    touchStart = null
    return
  }
  const touch = event.touches[0]
  if (!touch) return
  touchStart = { x: touch.clientX, y: touch.clientY, time: Date.now() }
  if (zoomed.value) {
    dragStart = { x: touch.clientX, y: touch.clientY, panX: pan.x, panY: pan.y }
  }
}

function onTouchMove(event: TouchEvent) {
  if (event.touches.length >= 2) {
    event.preventDefault()
    const [a, b] = [event.touches[0]!, event.touches[1]!]
    const distance = touchDistance({ x: a.clientX, y: a.clientY }, { x: b.clientX, y: b.clientY })
    zoom.value = pinchComicZoom(pinchBase, pinchDistance, distance)
    const center = touchCenter({ x: a.clientX, y: a.clientY }, { x: b.clientX, y: b.clientY })
    const box = scroller.value
    if (box && zoom.value > 1 && viewport.width > 0) {
      const rect = box.getBoundingClientRect()
      const point = { x: center.x - rect.left, y: center.y - rect.top }
      const next = clampComicPan(
        {
          x: pan.x + (point.x - viewport.width / 2) * 0.15,
          y: pan.y + (point.y - viewport.height / 2) * 0.15,
        },
        zoom.value,
        viewport,
      )
      pan.x = next.x
      pan.y = next.y
    }
    if (zoom.value <= 1.01) {
      pan.x = 0
      pan.y = 0
    }
    return
  }
  const touch = event.touches[0]
  if (!touch || !dragStart || !zoomed.value) return
  event.preventDefault()
  const next = clampComicPan(
    {
      x: dragStart.panX + (touch.clientX - dragStart.x),
      y: dragStart.panY + (touch.clientY - dragStart.y),
    },
    zoom.value,
    viewport,
  )
  pan.x = next.x
  pan.y = next.y
}

function onTouchEnd(event: TouchEvent) {
  if (event.touches.length > 0) return
  if (pinchDistance > 0) {
    pinchDistance = 0
    if (zoom.value < 1.05) resetZoom()
  }
  const touch = event.changedTouches[0]
  if (touch && touchStart) {
    const moved = Math.hypot(touch.clientX - touchStart.x, touch.clientY - touchStart.y)
    const held = Date.now() - touchStart.time
    if (moved < 12 && held < 320) {
      const now = Date.now()
      if (now - lastTapAt < 320) {
        const box = scroller.value
        if (box) {
          const rect = box.getBoundingClientRect()
          const next = doubleTapComicZoom(
            zoom.value,
            { x: touch.clientX - rect.left, y: touch.clientY - rect.top },
            { width: rect.width, height: rect.height },
          )
          zoom.value = next.zoom
          pan.x = next.pan.x
          pan.y = next.pan.y
        }
        lastTapAt = 0
      } else {
        lastTapAt = now
      }
    } else if (!zoomed.value && Math.abs(touch.clientX - touchStart.x) > 70) {
      const dx = touch.clientX - touchStart.x
      const dy = touch.clientY - touchStart.y
      if (Math.abs(dx) > Math.abs(dy) * 1.6) emit('adjacent', dx < 0 ? 1 : -1)
    }
  }
  dragStart = null
  touchStart = null
}

onMounted(() => {
  nextTick(() => {
    measureViewport()
    scrollToPage(props.initialPage ?? 0)
    syncPage()
  })
})

onBeforeUnmount(() => {
  preloaded.clear()
})

watch(
  () => props.images,
  () => {
    current.value = 0
    broken.value = 0
    reported = false
    failed.clear()
    preloaded = new Set<string>()
    resetZoom()
    nextTick(() => {
      scrollToPage(0)
      emit('page', { page: 0, total: props.images.length })
    })
  },
)

watch(
  () => props.initialPage,
  (page) => {
    if (typeof page === 'number') scrollToPage(page)
  },
)
</script>

<template>
  <div class="mo-comic-wrap">
    <div class="mo-comic-bar">
      <span class="mo-comic-badge" data-testid="media-source-label">{{ local ? '本地' : '在线' }}</span>
      <button class="mo-comic-quality-btn" data-testid="comic-quality-toggle" @click="qualityOpen = !qualityOpen">
        画质
      </button>
    </div>
    <div v-if="qualityOpen" class="mo-comic-quality" data-testid="comic-quality-panel">
      <label>
        <span>亮度 {{ quality.brightness }}%</span>
        <input
          v-model.number="quality.brightness"
          type="range"
          :min="COMIC_BRIGHTNESS_MIN"
          :max="COMIC_BRIGHTNESS_MAX"
          step="1"
          @input="patchQuality({ brightness: quality.brightness })"
        />
      </label>
      <label>
        <span>对比度 {{ quality.contrast }}%</span>
        <input
          v-model.number="quality.contrast"
          type="range"
          :min="COMIC_BRIGHTNESS_MIN"
          :max="COMIC_BRIGHTNESS_MAX"
          step="1"
          @input="patchQuality({ contrast: quality.contrast })"
        />
      </label>
      <label class="mo-comic-check">
        <input v-model="quality.grayscale" type="checkbox" @change="patchQuality({ grayscale: quality.grayscale })" />
        灰度
      </label>
      <label class="mo-comic-check">
        <input v-model="quality.inkMode" type="checkbox" @change="patchQuality({ inkMode: quality.inkMode })" />
        墨水屏
      </label>
      <button class="mo-comic-quality-btn" data-testid="comic-quality-reset" @click="resetQuality">复位</button>
    </div>
    <p v-if="broken" class="mo-comic-error" data-testid="comic-error" role="alert">
      部分图片加载失败（{{ broken }} / {{ images.length }} 页）
      <button class="mo-comic-retry" data-testid="comic-retry" @click="retryAllBroken">重试</button>
    </p>
    <div
      ref="scroller"
      class="mo-comic"
      :class="{ 'is-zoomed': zoomed }"
      data-testid="comic-reader"
      @scroll.passive="syncPage"
      @touchstart.passive="onTouchStart"
      @touchmove="onTouchMove"
      @touchend="onTouchEnd"
      @touchcancel="onTouchEnd"
    >
      <div class="mo-comic-canvas" :style="canvasStyle">
        <div v-if="title" class="mo-comic-title">{{ title }}</div>
        <div v-for="(src, index) in images" :key="`${index}-${src}`" :ref="(el) => setPageEl(index, el)" class="mo-comic-page">
          <img
            v-if="!failed.has(index)"
            :src="imageSrc(src, index)"
            :alt="`第 ${index + 1} 页`"
            loading="lazy"
            decoding="async"
            @load="markLoaded(index)"
            @error="markBroken(index, $event)"
          />
          <button v-else class="mo-comic-page-error" @click="retryImage(index)">
            第 {{ index + 1 }} 页加载失败，点重试
          </button>
        </div>
        <p v-if="!images.length" class="mo-comic-empty">（本章没有图片）</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mo-comic-wrap {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
}
.mo-comic-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 16px;
  font-size: 12px;
  color: #9a958c;
  background: #101114;
}
.mo-comic-badge {
  padding: 1px 8px;
  border: 1px solid #3a3d44;
  border-radius: 999px;
}
.mo-comic-quality-btn {
  min-height: 32px;
  padding: 2px 10px;
  font-size: 12px;
  color: #c9c4b8;
  background: #1b1d22;
  border: 1px solid #3a3d44;
  border-radius: 6px;
}
.mo-comic-quality {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 12px;
  padding: 8px 16px;
  font-size: 12px;
  color: #c9c4b8;
  background: #17191e;
  border-bottom: 1px solid #2a2d34;
}
.mo-comic-quality label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mo-comic-quality label span {
  flex: 0 0 auto;
  min-width: 66px;
}
.mo-comic-quality input[type='range'] {
  flex: 1 1 auto;
  min-width: 0;
}
.mo-comic-check {
  gap: 4px !important;
}
.mo-comic-error {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 0;
  padding: 8px 16px;
  font-size: 13px;
  color: #ffb4a2;
  text-align: center;
  background: #3a1d1f;
}
.mo-comic-retry {
  min-height: 32px;
  padding: 2px 10px;
  color: #ffd8cf;
  background: #58292b;
  border: 1px solid #7d3a3d;
  border-radius: 6px;
}
.mo-comic {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: #101114;
  scrollbar-width: thin;
  touch-action: pan-y;
}
.mo-comic.is-zoomed {
  overflow: hidden;
  touch-action: none;
}
.mo-comic-canvas {
  transform-origin: 50% 50%;
  transition: transform 0.12s ease-out;
  will-change: transform;
}
.mo-comic.is-zoomed .mo-comic-canvas {
  transition: none;
}
.mo-comic-title {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 10px 16px;
  font-size: 13px;
  color: #f2efe8;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.65), rgba(0, 0, 0, 0));
  pointer-events: none;
}
.mo-comic-page {
  content-visibility: auto;
  contain-intrinsic-size: auto 800px;
}
.mo-comic-page img {
  display: block;
  width: 100%;
  max-width: 900px;
  margin: 0 auto 2px;
  background: #1b1d22;
  transition: opacity 0.2s;
}
.mo-comic-page-error {
  display: block;
  width: calc(100% - 32px);
  max-width: 868px;
  min-height: 88px;
  margin: 2px auto;
  color: #ffb4a2;
  background: #1b1d22;
  border: 1px dashed #7d3a3d;
  border-radius: 8px;
}
.mo-comic-empty {
  padding: 48px 16px;
  color: #9a958c;
  text-align: center;
}
</style>
