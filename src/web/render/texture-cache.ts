// 纹理/图片缓存:同一 key+url 只加载一次、每代上下文只上传一次。
// 上下文丢失:句柄作废、图像源保留;恢复后下次绘制懒重传(stats.uploads 每代 +1)。
// 缓存由渲染器持有、跨场景共享——场景卸载不逐出条目(复用不重传)。

export interface TextureEntry {
  readonly key: string
  readonly url: string
  /** 图像源(图片或离屏 canvas):非 GL 对象,跨上下文丢失存活。 */
  source: HTMLImageElement | HTMLCanvasElement | null
  texture: WebGLTexture | null
  /** 该纹理上传时的 GL 代;与当前代不一致 → 需重传。 */
  uploadedGeneration: number
  loadError: boolean
}

export interface TextureCacheStats {
  entries: number
  uploads: number
  glGeneration: number
}

function waitForImageLoad(img: HTMLImageElement): Promise<void> {
  return new Promise((resolve, reject) => {
    // 同步快路径:图像已完成加载(成功或失败)。decode() 的 reject 是微任务、error 事件是宏任务,
    // 坏地址的 error 可能先于 catch 派发而被漏听;complete=true 时按 naturalWidth 立即判定,避免悬挂。
    // complete=false 时 error 尚未派发(单线程,判定与挂监听之间无任务插入),再挂 onload/onerror 兜底。
    if (img.complete) {
      if (img.naturalWidth > 0) resolve()
      else reject(new Error(`图片加载失败: ${img.src}`))
      return
    }
    img.onload = () => resolve()
    img.onerror = () => reject(new Error(`图片加载失败: ${img.src}`))
  })
}

export interface TextureCacheOptions {
  /**
   * 图片地址解析钩子:返回替代的图片地址(如服务端代取后的 data: URL);返回空/抛错按原 url 加载。
   * DSH 宿主里封面与页面跨源,直接 <img> 上传会污染画布 → 由宿主经 remote 代取。
   */
  resolveSrc?(url: string): Promise<string | null>
}

/** 跨源 http(s) 图片需显式 CORS(否则 texImage2D 会因画布被污染抛 SecurityError)。 */
function needsCrossOrigin(url: string): boolean {
  if (!/^https?:/i.test(url)) return false
  if (typeof location === 'undefined') return false
  try {
    return new URL(url, location.href).origin !== location.origin
  } catch {
    return false
  }
}

export class TextureCache {
  private entries = new Map<string, TextureEntry>()
  private inFlight = new Map<string, Promise<TextureEntry>>()
  private uploads = 0
  private glGeneration = 1
  private glGetter: () => WebGL2RenderingContext | null
  private resolveSrc: ((url: string) => Promise<string | null>) | null
  private disposed = false

  constructor(glGetter: () => WebGL2RenderingContext | null, options: TextureCacheOptions = {}) {
    this.glGetter = glGetter
    this.resolveSrc = options.resolveSrc ?? null
  }

  /** 加载(key, url):同 key 同 url 复用;同 key 并发加载合并;失败置 loadError。 */
  async load(key: string, url: string): Promise<TextureEntry> {
    const existing = this.entries.get(key)
    if (existing && existing.url === url) return existing
    const flying = this.inFlight.get(key)
    if (flying) return flying
    const promise = this.loadImage(key, url)
    this.inFlight.set(key, promise)
    try {
      return await promise
    } finally {
      this.inFlight.delete(key)
    }
  }

  private async loadImage(key: string, url: string): Promise<TextureEntry> {
    const entry: TextureEntry = { key, url, source: null, texture: null, uploadedGeneration: -1, loadError: false }
    this.entries.set(key, entry)
    try {
      let src = url
      if (this.resolveSrc) {
        try {
          const resolved = await this.resolveSrc(url)
          if (resolved) src = resolved
        } catch {
          // 解析失败按原 url 加载(失败也只影响这一张图)
        }
      }
      const img = new Image()
      // 跨源图片显式带 CORS:能过就正常显示;服务器没给 CORS 头则加载失败、回退首字封面,
      // 不再在 texImage2D 处抛 SecurityError 打断整帧绘制。
      if (needsCrossOrigin(src)) img.crossOrigin = 'anonymous'
      img.src = src
      if (typeof img.decode === 'function') {
        try {
          await img.decode()
        } catch {
          await waitForImageLoad(img)
        }
      } else {
        await waitForImageLoad(img)
      }
      entry.source = img
    } catch {
      entry.loadError = true
      entry.source = null
    }
    return entry
  }

  get(key: string): TextureEntry | null {
    return this.entries.get(key) ?? null
  }

  /**
   * 同步注册离屏 canvas 源(#197 字形图集):同一 key 重复注册即覆盖;
   * 已有纹理直接作废(下帧按新源重传),旧 generation 不复用。
   */
  putCanvas(key: string, source: HTMLCanvasElement): TextureEntry {
    const existing = this.entries.get(key)
    if (existing) {
      if (existing.source === source) return existing
      const gl = this.glGetter()
      if (gl && !gl.isContextLost() && existing.texture) gl.deleteTexture(existing.texture)
      this.entries.delete(key)
    }
    const entry: TextureEntry = { key, url: `canvas://${key}`, source, texture: null, uploadedGeneration: -1, loadError: false }
    this.entries.set(key, entry)
    return entry
  }

  /** 逐出条目(释放纹理与源引用;#197 场景卸载/图集重建时清理旧代)。 */
  remove(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const gl = this.glGetter()
    if (gl && !gl.isContextLost() && entry.texture) gl.deleteTexture(entry.texture)
    this.entries.delete(key)
  }

  /** 取条目的 GL 纹理:每代上下文上传一次;上下文不可用或加载失败返回 null。 */
  ensureTexture(entry: TextureEntry): WebGLTexture | null {
    if (this.disposed || entry.loadError || !entry.source) return null
    if (entry.texture && entry.uploadedGeneration === this.glGeneration) return entry.texture
    const gl = this.glGetter()
    if (!gl || gl.isContextLost()) return null
    let tex = entry.texture
    if (!tex) {
      tex = gl.createTexture()
      if (!tex) return null
      entry.texture = tex
    }
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // 不翻转:v=0 对应图像顶行,与 texturedQuad 的 uv 布局一致。
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.source)
    } catch {
      // 坏图/跨源污染:作废这张纹理并标记失败(调用方回退首字封面),绝不打断整帧。
      try {
        gl.deleteTexture(tex)
      } catch {
        // 忽略释放失败
      }
      entry.texture = null
      entry.uploadedGeneration = -1
      entry.loadError = true
      return null
    }
    entry.uploadedGeneration = this.glGeneration
    this.uploads++
    return tex
  }

  stats(): TextureCacheStats {
    return { entries: this.entries.size, uploads: this.uploads, glGeneration: this.glGeneration }
  }

  /** 上下文丢失:作废全部 GL 句柄(保留图像源),代 +1;恢复后 ensureTexture 懒重传。 */
  invalidateGL(): void {
    this.glGeneration++
    for (const entry of this.entries.values()) {
      entry.texture = null
      entry.uploadedGeneration = -1
    }
  }

  dispose(): void {
    const gl = this.glGetter()
    if (gl && !gl.isContextLost()) {
      for (const entry of this.entries.values()) {
        if (entry.texture) gl.deleteTexture(entry.texture)
      }
    }
    this.entries.clear()
    this.inFlight.clear()
    this.disposed = true
  }
}
