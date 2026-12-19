// #198 图片资源:cover 裁切几何与加载相位单测(纯函数)。
import assert from 'node:assert/strict'
import test from 'node:test'
import { coverCrop, containRect, imagePhase } from '../src/web/render/ui-image.ts'

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

test('cover 裁切:宽图居中裁上下(等比、填满、不拉伸)', () => {
  // 400×200 源 → 200×200 框:scale=1,裁掉左右各 100
  const c = coverCrop(400, 200, 200, 200)
  assert.ok(c)
  assert.ok(near(c.sx, 100) && near(c.sy, 0))
  assert.ok(near(c.sw, 200) && near(c.sh, 200))
  assert.ok(near(c.u0, 0.25) && near(c.u1, 0.75))
  assert.ok(near(c.v0, 0) && near(c.v1, 1))
})

test('cover 裁切:高图居中裁左右', () => {
  const c = coverCrop(200, 400, 200, 200)
  assert.ok(c)
  assert.ok(near(c.sx, 0) && near(c.sy, 100))
  assert.ok(near(c.v0, 0.25) && near(c.v1, 0.75))
})

test('cover 裁切:同比例时完整映射', () => {
  const c = coverCrop(320, 240, 160, 120)
  assert.ok(c)
  assert.ok(near(c.sx, 0) && near(c.sy, 0) && near(c.sw, 320) && near(c.sh, 240))
  assert.ok(near(c.u0, 0) && near(c.u1, 1) && near(c.v0, 0) && near(c.v1, 1))
})

test('cover 裁切:任意尺寸裁区为绘制框比例,uv 与像素区域一致且在 [0,1]', () => {
  for (const [sw, sh, bw, bh] of [[1600, 1200, 280, 200], [100, 999, 333, 200], [999, 100, 200, 333]]) {
    const c = coverCrop(sw, sh, bw, bh)
    assert.ok(c)
    assert.ok(near(c.sw / c.sh, bw / bh, 1e-9), '裁切区域 = 绘制框比例(填满不拉伸)')
    assert.ok(c.u0 >= 0 && c.u1 <= 1 + 1e-9 && c.v0 >= 0 && c.v1 <= 1 + 1e-9)
    assert.ok(c.u1 > c.u0 && c.v1 > c.v0)
    assert.ok(near((c.u1 - c.u0) * sw, c.sw, 1e-6), 'u 窗口 × 源宽 = 裁切宽')
    assert.ok(near((c.v1 - c.v0) * sh, c.sh, 1e-6), 'v 窗口 × 源高 = 裁切高')
    assert.ok(c.sx >= -1e-9 && c.sy >= -1e-9 && c.sx + c.sw <= sw + 1e-9 && c.sy + c.sh <= sh + 1e-9)
  }
})

test('cover 裁切:非法尺寸返回 null', () => {
  assert.equal(coverCrop(0, 100, 50, 50), null)
  assert.equal(coverCrop(100, -5, 50, 50), null)
  assert.equal(coverCrop(100, 100, 0, 50), null)
})

test('contain 对照:完整放入留白(非默认)', () => {
  const r = containRect(400, 200, 200, 200)
  assert.ok(r)
  assert.ok(near(r.dw, 200) && near(r.dh, 100))
  assert.ok(near(r.dx, 0) && near(r.dy, 50))
})

test('imagePhase:loading/loaded/error 三态判定', () => {
  assert.equal(imagePhase(null), 'loading')
  assert.equal(imagePhase(undefined), 'loading')
  assert.equal(imagePhase({ source: null, loadError: false }), 'loading')
  assert.equal(imagePhase({ source: { width: 10 }, loadError: false }), 'loaded')
  assert.equal(imagePhase({ source: null, loadError: true }), 'error', '失败优先于加载中')
  assert.equal(imagePhase({ source: { width: 10 }, loadError: true }), 'error')
})