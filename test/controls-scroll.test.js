// #198 滚动容器:钳制/橡皮筋/惯性/弹簧/窗口化单测(纯函数)。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SCROLL,
  clampOffset,
  rubberOffset,
  wheelImpulse,
  clampVelocity,
  stepInertia,
  stepSpring,
  isSettled,
  dragOffset,
  dragVelocity,
  visibleRange,
  gridVisibleRange,
} from '../src/web/render/ui-scroll.ts'

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

test('钳制:偏移限制在 [0, max];max≤0 归零', () => {
  assert.equal(clampOffset(-5, 100), 0)
  assert.equal(clampOffset(50, 100), 50)
  assert.equal(clampOffset(150, 100), 100)
  assert.equal(clampOffset(50, 0), 0)
  assert.equal(clampOffset(-50, -10), 0)
})

test('橡皮筋:越界部分按阻力压缩并封顶', () => {
  assert.equal(rubberOffset(50, 100), 50)
  assert.ok(near(rubberOffset(-10, 100), -3.5), '越上界 10px → 视觉 3.5px')
  assert.ok(near(rubberOffset(110, 100), 103.5), '越下界 10px → 视觉 max+3.5px')
  assert.equal(rubberOffset(-300, 100), -SCROLL.ELASTIC_MAX, '封顶 -72')
  assert.equal(rubberOffset(400, 100), 100 + SCROLL.ELASTIC_MAX, '封顶 max+72')
  assert.equal(rubberOffset(5, 0), 0)
})

test('滚轮冲量:方向与增益;速度限幅', () => {
  assert.equal(wheelImpulse(120), 120 * SCROLL.WHEEL_GAIN)
  assert.ok(wheelImpulse(120) > 0, '向下滚(deltaY>0)为正速度')
  assert.ok(wheelImpulse(-120) < 0)
  assert.equal(clampVelocity(1e9), SCROLL.MAX_VELOCITY)
  assert.equal(clampVelocity(-1e9), -SCROLL.MAX_VELOCITY)
})

test('惯性:单调推进、速度指数衰减、最终停稳;越界转弹簧', () => {
  let s = { offset: 0, velocity: 1080 }
  let steps = 0
  let settled = false
  while (!settled && steps < 1000) {
    const r = stepInertia(s, 100000, 16.7)
    s = r.state
    settled = r.settled
    steps++
    if (steps > 3 && steps < 990) assert.ok(s.offset >= 0)
  }
  assert.ok(settled, '惯性应停稳')
  assert.ok(steps < 200, `停稳过快/过慢: ${steps} 步`)
  assert.equal(s.velocity, 0)
  // 越界时立即转弹簧回位
  const r2 = stepInertia({ offset: -20, velocity: 0 }, 100, 16.7)
  assert.ok(!r2.settled || near(r2.state.offset, 0), '越界应朝 0 回位')
  assert.ok(r2.state.offset > -20, '回位方向正确')
})

test('弹簧:收敛到目标并判定停稳', () => {
  let s = { offset: -40, velocity: 0 }
  let steps = 0
  let settled = false
  while (!settled && steps < 2000) {
    const r = stepSpring(s, 0, 16.7)
    s = r.state
    settled = r.settled
    steps++
  }
  assert.ok(settled, '弹簧应收敛')
  assert.ok(near(s.offset, 0, SCROLL.SETTLE_DIST))
  assert.equal(s.velocity, 0)
  assert.ok(steps < 300)
  assert.ok(isSettled({ offset: 0, velocity: 0 }, 0))
  assert.ok(!isSettled({ offset: 10, velocity: 0 }, 0))
  assert.ok(!isSettled({ offset: 0, velocity: 500 }, 0))
})

test('拖动:1:1 跟随(越界走橡皮筋)', () => {
  assert.equal(dragOffset(120, 1000), 120)
  assert.ok(near(dragOffset(-10, 1000), -3.5))
  assert.ok(near(dragOffset(1010, 1000), 1003.5))
})

test('拖动速度:按时间窗估计 px/s', () => {
  const samples = [
    { t: 0, y: 0 },
    { t: 30, y: -40 },
    { t: 60, y: -90 },
  ]
  const v = dragVelocity(samples)
  assert.ok(v < 0, '向上拖为负速度')
  assert.ok(near(v, -1500, 1), '(−90−0)/0.06 = −1500')
  assert.equal(dragVelocity([{ t: 0, y: 0 }]), 0, '单样本无速度')
  assert.equal(dragVelocity([]), 0)
})

test('列表窗口化:可见范围含 overscan,边界不越界', () => {
  // 640 高视口 / 44 行高 / overscan 2 / 300 行
  assert.deepEqual(visibleRange(0, 640, 44, 2, 300), { first: 0, last: 16 })
  assert.deepEqual(visibleRange(440, 640, 44, 2, 300), { first: 8, last: 26 })
  // 滚到底:不得越过 itemCount-1
  const bottom = visibleRange(13200 - 640, 640, 44, 2, 300)
  assert.ok(bottom.last <= 299)
  assert.ok(bottom.first >= 0)
  // 窗口化收益:可见项 ≪ 总项数
  assert.ok(bottom.last - bottom.first + 1 < 30)
  // 空列表
  assert.deepEqual(visibleRange(0, 640, 44, 2, 0), { first: 0, last: -1 })
})

test('网格窗口化:按行计算', () => {
  // 640 高 / 236 行高 / overscan 1 / 60 行
  assert.deepEqual(gridVisibleRange(0, 640, 236, 1, 60), { firstRow: 0, lastRow: 3 })
  const mid = gridVisibleRange(1000, 640, 236, 1, 60)
  assert.ok(mid.firstRow > 0 && mid.firstRow <= 5)
  assert.ok(mid.lastRow <= 59)
  assert.deepEqual(gridVisibleRange(0, 640, 236, 1, 0), { firstRow: 0, lastRow: -1 })
})