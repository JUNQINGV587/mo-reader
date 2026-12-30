// 纹理缓存:跨源封面解析钩子、texImage2D 失败不抛错(双保险,见 #218)。
import test from 'node:test'
import assert from 'node:assert/strict'
import { TextureCache } from '../src/web/render/texture-cache.ts'

function withFakeImage(fn) {
  const created = []
  class FakeImage {
    constructor() {
      this.complete = false
      this.naturalWidth = 16
      this.naturalHeight = 16
      this.crossOrigin = null
      this._src = ''
      created.push(this)
    }
    set src(value) {
      this._src = value
      this.complete = true
    }
    get src() {
      return this._src
    }
    decode() {
      return Promise.resolve()
    }
  }
  const prev = globalThis.Image
  globalThis.Image = FakeImage
  return Promise.resolve()
    .then(() => fn(created))
    .finally(() => {
      if (prev === undefined) delete globalThis.Image
      else globalThis.Image = prev
    })
}

function fakeGl(options = {}) {
  const calls = { deleted: 0, uploaded: 0 }
  const gl = {
    TEXTURE_2D: 3553,
    RGBA: 6408,
    UNSIGNED_BYTE: 5121,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    NEAREST: 9728,
    CLAMP_TO_EDGE: 33071,
    isContextLost: () => false,
    createTexture: () => ({ id: 1 }),
    bindTexture: () => {},
    texParameteri: () => {},
    deleteTexture: () => { calls.deleted++ },
    texImage2D: () => {
      if (options.throwOnUpload) throw new Error('SecurityError: tainted canvas')
      calls.uploaded++
    },
  }
  return { gl, calls }
}

test('texture-cache: resolveSrc 钩子替换图片地址', async () => {
  await withFakeImage(async (created) => {
    const cache = new TextureCache(() => null, {
      resolveSrc: async (url) => (url === 'https://x.test/a.jpg' ? 'data:image/png;base64,AAAA' : null),
    })
    const entry = await cache.load('k1', 'https://x.test/a.jpg')
    assert.equal(entry.loadError, false)
    assert.equal(created[0].src, 'data:image/png;base64,AAAA')
  })
})

test('texture-cache: 解析失败回退原地址', async () => {
  await withFakeImage(async (created) => {
    const cache = new TextureCache(() => null, {
      resolveSrc: async () => {
        throw new Error('remote 未就绪')
      },
    })
    const entry = await cache.load('k1', 'https://x.test/a.jpg')
    assert.equal(entry.loadError, false)
    assert.equal(created[0].src, 'https://x.test/a.jpg')
  })
})

test('texture-cache: texImage2D 抛错时标记 loadError 返回 null,不向外抛', async () => {
  await withFakeImage(async () => {
    const { gl, calls } = fakeGl({ throwOnUpload: true })
    const cache = new TextureCache(() => gl)
    const entry = await cache.load('k1', 'https://x.test/a.jpg')
    const tex = cache.ensureTexture(entry)
    assert.equal(tex, null)
    assert.equal(entry.loadError, true)
    assert.equal(calls.deleted, 1)
    assert.equal(cache.ensureTexture(entry), null) // 失败后不再重试上传
  })
})
