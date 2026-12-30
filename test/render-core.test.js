// #196 共享 WebGL2 渲染层:纯模块单测(node --test,不需要浏览器)。
// 只测无运行时依赖的模块(mat3/coords/scheduler);GL 相关能力由 test/e2e 的
// 三引擎验收覆盖(renderer-single-canvas / renderer-scenes-input 等)。
// 直接引源码 .ts:node 24 原生类型剥离;这三个模块只允许 import type。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  mat3Identity,
  mat3Multiply,
  mat3Translate,
  mat3Scale,
  mat3Rotate,
  mat3ProjectToClip,
} from '../src/web/render/mat3.ts'
import { mapClientToLogical } from '../src/web/render/coords.ts'
import { FrameScheduler } from '../src/web/render/scheduler.ts'

// 把仿射矩阵作用于点(着色器 u_mvp * vec3(p,1) 的测试侧对应物)
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps
const pointNear = (p, x, y) => near(p[0], x) && near(p[1], y)

test('mat3: 单位矩阵乘法不改变点', () => {
  const i = mat3Identity()
  assert.ok(pointNear(apply(mat3Multiply(i, mat3Translate(3, 4)), 1, 1), 4, 5))
  assert.ok(pointNear(apply(mat3Multiply(mat3Translate(3, 4), i), 1, 1), 4, 5))
})

test('mat3: 平移∘缩放先缩放后平移', () => {
  const m = mat3Multiply(mat3Translate(10, 20), mat3Scale(2, 3))
  assert.ok(pointNear(apply(m, 1, 1), 12, 23)) // (1*2+10, 1*3+20)
  const m2 = mat3Multiply(mat3Scale(2, 3), mat3Translate(10, 20))
  assert.ok(pointNear(apply(m2, 1, 1), 22, 63)) // ((1+10)*2, (1+20)*3)
})

test('mat3: 旋转 90° 把 (1,0) 映到 (0,1)', () => {
  const p = apply(mat3Rotate(Math.PI / 2), 1, 0)
  assert.ok(near(p[0], 0) && near(p[1], 1))
})

test('mat3: 投影把逻辑左上角映到裁剪 (-1,1)、右下角映到 (1,-1)', () => {
  const w = 1280
  const h = 800
  const proj = mat3ProjectToClip(w, h)
  const tl = apply(proj, 0, 0)
  const br = apply(proj, w, h)
  const mid = apply(proj, w / 2, h / 2)
  assert.ok(near(tl[0], -1) && near(tl[1], 1))
  assert.ok(near(br[0], 1) && near(br[1], -1))
  assert.ok(near(mid[0], 0) && near(mid[1], 0))
})

test('coords: 客户坐标经偏移与缩放映射到逻辑坐标', () => {
  const rect = { left: 100, top: 50, width: 640, height: 400 }
  const p0 = mapClientToLogical(rect, 100, 50, 1280, 800)
  assert.ok(pointNear([p0.x, p0.y], 0, 0))
  const p1 = mapClientToLogical(rect, 420, 250, 1280, 800)
  assert.ok(pointNear([p1.x, p1.y], 640, 400))
  const p2 = mapClientToLogical(rect, 740, 450, 1280, 800)
  assert.ok(pointNear([p2.x, p2.y], 1280, 800))
})

// 假 rAF/时钟:调度器不依赖真实环境(与 test/auto-scroll.test.js 的注入时钟同风格)
function makeFakeClock() {
  let now = 0
  let nextId = 1
  const pending = new Map() // id -> cb
  return {
    pending,
    advance(ms) {
      now += ms
    },
    tick() {
      const batch = [...pending.entries()]
      pending.clear()
      for (const [, cb] of batch) cb(now)
    },
    hooks: {
      requestFrame: (cb) => {
        const id = nextId++
        pending.set(id, cb)
        return id
      },
      cancelFrame: (id) => {
        pending.delete(id)
      },
      now: () => now,
    },
  }
}

test('scheduler: requestFrame 后恰画一帧,静态即自停', () => {
  const clock = makeFakeClock()
  const frames = []
  const s = new FrameScheduler(clock.hooks)
  s.configure({ isAnimating: () => false, onFrame: (dt) => frames.push(dt) })
  s.requestFrame()
  assert.equal(clock.pending.size, 1)
  clock.advance(16)
  clock.tick()
  assert.equal(frames.length, 1)
  assert.equal(s.frameCount, 1)
  assert.equal(clock.pending.size, 0) // 静态画面:不再排帧
  assert.ok(frames[0] >= 0 && frames[0] <= 250)
})

test('scheduler: 同窗多次 requestFrame 合并为一帧;dt 是时钟差', () => {
  const clock = makeFakeClock()
  const frames = []
  const s = new FrameScheduler(clock.hooks)
  s.configure({ isAnimating: () => false, onFrame: (dt) => frames.push(dt) })
  s.requestFrame()
  s.requestFrame() // 合并:回调仍只有一个
  assert.equal(clock.pending.size, 1)
  clock.advance(16)
  clock.tick()
  assert.equal(frames.length, 1)
  s.requestFrame()
  clock.advance(17)
  clock.tick()
  assert.equal(frames.length, 2)
  assert.ok(frames[1] >= 16 && frames[1] <= 18) // 上一 tick 起算 ≈17ms
})

test('scheduler: isAnimating 期间连续排帧,结束后停', () => {
  const clock = makeFakeClock()
  let animating = false
  const s = new FrameScheduler(clock.hooks)
  s.configure({ isAnimating: () => animating, onFrame: () => {} })
  animating = true
  s.requestFrame()
  for (let i = 0; i < 5; i++) {
    clock.advance(16)
    clock.tick()
  }
  assert.equal(s.frameCount, 5) // 每个 tick 恰一帧
  assert.equal(clock.pending.size, 1) // 仍在排帧
  animating = false
  clock.advance(16)
  clock.tick()
  assert.equal(s.frameCount, 5) // 动画结束:不再画
  assert.equal(clock.pending.size, 0) // 调度停止
})

test('scheduler: stop() 取消待决帧;dt 钳制在 0..250ms', () => {
  const clock = makeFakeClock()
  const frames = []
  const s = new FrameScheduler(clock.hooks)
  s.configure({ isAnimating: () => false, onFrame: (dt) => frames.push(dt) })
  s.requestFrame()
  s.stop()
  assert.equal(clock.pending.size, 0)
  clock.advance(9999)
  clock.tick()
  assert.equal(frames.length, 0) // 已停:一帧不画
  s.requestFrame()
  clock.advance(10000)
  clock.tick()
  assert.equal(frames.length, 1)
  assert.ok(frames[0] <= 250, `dt 应被钳制(实际 ${frames[0]})`)
  assert.ok(frames[0] >= 0)
})

test('scheduler: onFrame 抛错不打死调度(下一帧仍可排)', () => {
  const clock = makeFakeClock()
  const frames = []
  let fail = true
  const s = new FrameScheduler(clock.hooks)
  s.configure({
    isAnimating: () => false,
    onFrame: (dt) => {
      if (fail) throw new Error('texImage2D 炸了')
      frames.push(dt)
    },
  })
  const origError = console.error
  const errors = []
  console.error = (...args) => errors.push(args.join(' '))
  try {
    s.requestFrame()
    clock.advance(16)
    clock.tick() // 抛错,但捕获后静态自停
    assert.equal(clock.pending.size, 0)
    assert.equal(s.isRunning, false)
    assert.equal(errors.length, 1)
    fail = false
    s.requestFrame() // 下一帧请求仍能起跑
    clock.advance(16)
    clock.tick()
    assert.equal(frames.length, 1)
  } finally {
    console.error = origError
  }
})
