/**
 * 图片资源几何(纯函数,无 DOM):等比 cover 裁切与加载状态。
 *
 * 纹理上传走现有 TextureCache(Image + decode),这里只计算
 * 「源图哪块区域映射到绘制框」的 uv 窗口,供 texturedQuadUV 使用。
 */

export type ImagePhase = 'loading' | 'loaded' | 'error'

export interface CoverCrop {
  /** 源图像素区域(等比裁切后)。 */
  sx: number
  sy: number
  sw: number
  sh: number
  /** 对应整幅源纹理的 uv 窗口(v=0 在顶)。 */
  u0: number
  v0: number
  u1: number
  v1: number
}

/**
 * 等比 cover 裁切:填满 box 且不拉伸,超出部分居中裁掉。
 * 源尺寸非法(≤0)时返回 null,由调用方画占位。
 */
export function coverCrop(srcW: number, srcH: number, boxW: number, boxH: number): CoverCrop | null {
  if (!(srcW > 0) || !(srcH > 0) || !(boxW > 0) || !(boxH > 0)) return null
  const scale = Math.max(boxW / srcW, boxH / srcH)
  const sw = boxW / scale
  const sh = boxH / scale
  const sx = (srcW - sw) / 2
  const sy = (srcH - sh) / 2
  return {
    sx, sy, sw, sh,
    u0: sx / srcW,
    v0: sy / srcH,
    u1: (sx + sw) / srcW,
    v1: (sy + sh) / srcH,
  }
}

/** contain(等比完整放入,留白):绘制框内区域;用于对照,非本卡默认。 */
export function containRect(srcW: number, srcH: number, boxW: number, boxH: number): { dx: number; dy: number; dw: number; dh: number } | null {
  if (!(srcW > 0) || !(srcH > 0) || !(boxW > 0) || !(boxH > 0)) return null
  const scale = Math.min(boxW / srcW, boxH / srcH)
  const dw = srcW * scale
  const dh = srcH * scale
  return { dx: (boxW - dw) / 2, dy: (boxH - dh) / 2, dw, dh }
}

/** 图片纹理条目相位:有 source 且未 loadError → loaded;loadError → error;否则 loading。 */
export function imagePhase(entry: { source: unknown; loadError: boolean } | null | undefined): ImagePhase {
  if (!entry) return 'loading'
  if (entry.loadError) return 'error'
  return entry.source ? 'loaded' : 'loading'
}