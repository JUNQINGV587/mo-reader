/**
 * 漫画阅读的缩放/拖动/画质纯逻辑。
 *
 * 手势只改缩放与平移，不碰页码；切章时由组件复位，避免放大状态带进下一章。
 */

export const COMIC_ZOOM_MIN = 1
export const COMIC_ZOOM_MAX = 4
export const COMIC_DOUBLE_TAP_SCALE = 2
export const COMIC_BRIGHTNESS_MIN = 50
export const COMIC_BRIGHTNESS_MAX = 150

export interface ComicPoint {
  x: number
  y: number
}

export interface ComicPan {
  x: number
  y: number
}

export interface ComicViewport {
  width: number
  height: number
}

export interface ComicQuality {
  brightness: number
  contrast: number
  grayscale: boolean
  inkMode: boolean
}

/** 缩放下限 1（整页适配），上限 4；坏值回到 1。 */
export function clampComicZoom(value: unknown): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return COMIC_ZOOM_MIN
  return Math.max(COMIC_ZOOM_MIN, Math.min(COMIC_ZOOM_MAX, Math.round(num * 100) / 100))
}

export function touchDistance(a: ComicPoint, b: ComicPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function touchCenter(a: ComicPoint, b: ComicPoint): ComicPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** 双指缩放：按两指距离变化比例放大，结果夹在 1–4。 */
export function pinchComicZoom(base: number, previousDistance: number, distance: number): number {
  if (!Number.isFinite(previousDistance) || previousDistance <= 0) return clampComicZoom(base)
  return clampComicZoom(base * (distance / previousDistance))
}

/**
 * 放大后允许的平移范围：缩放为 1 时不能拖，放大 n 倍时最多拖出 (n-1)/2 个视口。
 */
export function clampComicPan(pan: ComicPan, zoom: number, viewport: ComicViewport): ComicPan {
  const scale = clampComicZoom(zoom)
  const maxX = (Math.max(0, viewport.width) * (scale - 1)) / 2
  const maxY = (Math.max(0, viewport.height) * (scale - 1)) / 2
  const x = Math.max(-maxX, Math.min(maxX, pan.x))
  const y = Math.max(-maxY, Math.min(maxY, pan.y))
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y }
}

/**
 * 双击切换：已放大则复位；未放大则围绕双击点放大到 2 倍。
 * 触点相对视口中心的偏移经缩放放大后，用平移把它拉回触点位置。
 */
export function doubleTapComicZoom(
  zoom: number,
  point: ComicPoint,
  viewport: ComicViewport,
): { zoom: number; pan: ComicPan } {
  if (zoom > 1.01) return { zoom: COMIC_ZOOM_MIN, pan: { x: 0, y: 0 } }
  const target = COMIC_DOUBLE_TAP_SCALE
  const centerX = viewport.width / 2
  const centerY = viewport.height / 2
  return {
    zoom: target,
    pan: clampComicPan(
      {
        x: (centerX - point.x) * (target - 1),
        y: (centerY - point.y) * (target - 1),
      },
      target,
      viewport,
    ),
  }
}

/** 亮度/对比度 50–150，灰度与墨水屏互不冲突；墨水屏直接压成黑白并略提对比。 */
export function comicFilterStyle(quality: ComicQuality): string {
  const brightness = normalizePercent(quality.brightness)
  const contrast = normalizePercent(quality.contrast)
  if (quality.inkMode) return 'grayscale(1) contrast(1.12) brightness(0.96)'
  const parts = [`brightness(${brightness}%)`, `contrast(${contrast}%)`]
  if (quality.grayscale) parts.push('grayscale(1)')
  return parts.join(' ')
}

/** 画质持久化用：亮度/对比度取整并夹在 50–150，避免滑杆外的脏值进设置。 */
export function normalizeComicQuality(input: Partial<ComicQuality>): ComicQuality {
  return {
    brightness: normalizePercent(input.brightness),
    contrast: normalizePercent(input.contrast),
    grayscale: input.grayscale === true,
    inkMode: input.inkMode === true,
  }
}

function normalizePercent(value: unknown): number {
  const num = Number(value)
  if (!Number.isFinite(num)) return 100
  return Math.max(COMIC_BRIGHTNESS_MIN, Math.min(COMIC_BRIGHTNESS_MAX, Math.round(num)))
}
