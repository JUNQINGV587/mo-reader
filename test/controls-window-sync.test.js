// #198 控件库:语义窗口化同步回归(批量合并 + 增量同步等价性)。
// 覆盖 controls-scroll-perf 周期性长任务/监听器风暴的两项修复:
// 1) SemanticRegistry.batch:每帧窗口写入合并为至多一次变更通知;
// 2) syncListWindow/syncGridWindow 增量同步(只移除离开窗口的条目):
//    结果必须与「removePrefix + 全窗口重建」逐节点一致(id 集合 + name/parent/bounds)。
// 参考实现(oracle)按可见窗口公式独立重算应有节点集;另用强制全量重建做同层对照。
import assert from 'node:assert/strict'
import test from 'node:test'
import { SemanticRegistry } from '../src/web/render/ui-semantic.ts'
import { visibleRange, gridVisibleRange, clampOffset } from '../src/web/render/ui-scroll.ts'
import { FontManager } from '../src/web/render/text-fonts.ts'
import { TextureCache } from '../src/web/render/texture-cache.ts'
// UiLayer 走 esm 测试包:src 模块图用无扩展名相对导入(浏览器 bundler 解析),
// node ESM 加载器无法直接 import;与 text-render.test.js 用 dist/test/text-atlas.js 同法。
// 产物由 npm run build(build:text)生成,验收命令先 build 后 test。
import { UiLayer } from '../dist/test/ui-controls.js'

const node = (id, role, name, extra = {}) => ({ id, role, name, ...extra })

const makeLayer = () => new UiLayer(new FontManager(), new TextureCache(() => null))

/** 注册表内指定前缀的活动节点快照(只取比对字段,克隆对象可直接深比较)。 */
const snap = (layer, prefix) => {
  const out = {}
  for (const n of layer.registry.all()) {
    if (!n.id.startsWith(prefix)) continue
    out[n.id] = { role: n.role, name: n.name, parent: n.parent, bounds: n.bounds }
  }
  return out
}

/** 列表 oracle:按窗口公式独立重算 offset 处应有的全部 listitem 节点。 */
function listOracle(spec, offset) {
  const itemH = spec.itemHeight ?? 44
  const max = Math.max(0, spec.itemCount * itemH - spec.height)
  const off = clampOffset(offset, max)
  const win = visibleRange(off, spec.height, itemH, spec.overscan ?? 3, spec.itemCount)
  const out = {}
  if (win.last >= win.first) {
    for (let i = win.first; i <= win.last; i++) {
      out[`listitem:${spec.id}:${i}`] = {
        role: 'listitem',
        name: spec.labelOf(i),
        parent: spec.id,
        bounds: { x: spec.x + 12, y: spec.y + i * itemH - off, width: spec.width - 24, height: itemH },
      }
    }
  }
  return out
}

/** 网格 oracle:按行窗口公式独立重算(含末行部分列与 itemCount 截断)。 */
function gridOracle(spec, offset) {
  const gap = spec.gap ?? 12
  const stride = spec.rowHeight + gap
  const rows = Math.max(1, Math.ceil(spec.itemCount / spec.columns))
  const contentH = Math.max(0, rows * stride - gap)
  const max = Math.max(0, contentH - spec.height)
  const off = clampOffset(offset, max)
  const win = gridVisibleRange(off, spec.height, stride, spec.overscanRows ?? 2, rows)
  const cellW = (spec.width - 16 - (spec.columns - 1) * gap) / spec.columns
  const out = {}
  if (win.lastRow >= win.firstRow) {
    for (let r = win.firstRow; r <= win.lastRow; r++) {
      for (let c = 0; c < spec.columns; c++) {
        const i = r * spec.columns + c
        if (i >= spec.itemCount) break
        out[`griditem:${spec.id}:${i}`] = {
          role: 'griditem',
          name: spec.labelOf ? spec.labelOf(i) : `条目 ${i + 1}`,
          parent: spec.id,
          bounds: { x: spec.x + 8 + c * (cellW + gap), y: spec.y + r * stride - off, width: cellW, height: spec.rowHeight },
        }
      }
    }
  }
  return out
}

/* ---------- SemanticRegistry.batch ---------- */

test('batch:批内多次写入合并为一次变更通知', () => {
  const reg = new SemanticRegistry()
  let hits = 0
  reg.onChange(() => hits++)
  const rev0 = reg.revision()
  reg.batch(() => {
    reg.upsert(node('a', 'button', '甲'))
    reg.upsert(node('b', 'button', '乙'))
    reg.upsert(node('c', 'button', '丙'))
    reg.remove('a')
    reg.setStates('b', { selected: true })
  })
  assert.equal(hits, 1, '5 次写入只允许 1 次通知')
  assert.equal(reg.revision(), rev0 + 1, 'revision 每批只自增一次')
  reg.upsert(node('d', 'button', '丁'))
  assert.equal(hits, 2, '批外写入照常逐次通知')
})

test('batch:批内抛异常后深度回退且待决通知仍发出', () => {
  const reg = new SemanticRegistry()
  let hits = 0
  reg.onChange(() => hits++)
  assert.throws(
    () => reg.batch(() => {
      reg.upsert(node('x', 'button', 'X'))
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.equal(hits, 1, '异常路径也要补发合并通知(finally 兜底)')
  assert.ok(reg.has('x'), '已发生的写入不回滚')
  reg.upsert(node('y', 'button', 'Y'))
  assert.equal(hits, 2, '批深归零后后续写入恢复正常通知')
})

test('batch:嵌套批次只在最外层通知一次', () => {
  const reg = new SemanticRegistry()
  let hits = 0
  reg.onChange(() => hits++)
  reg.batch(() => {
    reg.batch(() => {
      reg.upsert(node('a', 'button', '甲'))
      reg.upsert(node('b', 'button', '乙'))
    })
    reg.upsert(node('c', 'button', '丙'))
  })
  assert.equal(hits, 1)
})

test('batch:空批不产生通知', () => {
  const reg = new SemanticRegistry()
  let hits = 0
  reg.onChange(() => hits++)
  const rev0 = reg.revision()
  reg.batch(() => {})
  assert.equal(hits, 0)
  assert.equal(reg.revision(), rev0)
  // 批内只读不写(setStates 命中不存在 id)同样不算变更
  reg.batch(() => reg.setStates('nope', { selected: true }))
  assert.equal(hits, 0)
  assert.equal(reg.revision(), rev0)
})

/* ---------- UiLayer 列表/网格窗口增量同步 ---------- */

test('UiLayer 列表窗口化:增量同步与公式 oracle 及强制全量重建一致', () => {
  const layer = makeLayer()
  const spec = {
    id: 'lst', name: '列表', x: 12, y: 248, width: 320, height: 300,
    itemCount: 200, itemHeight: 44, overscan: 3, labelOf: (i) => `列表项 ${i + 1}`,
  }
  layer.setList(spec)
  const box = layer.boxes.get('box:lst')
  const prefix = 'listitem:lst:'
  const drive = (off) => {
    box.state.offset = off
    layer.syncListWindow()
    assert.deepStrictEqual(snap(layer, prefix), listOracle(spec, off), `增量 offset=${off}`)
    // 同层对照:清窗口缓存强制 removePrefix+全窗口重建,结果必须逐节点一致。
    layer.lastWin.delete(spec.id)
    layer.syncListWindow()
    assert.deepStrictEqual(snap(layer, prefix), listOracle(spec, off), `全量重建 offset=${off}`)
  }
  // 覆盖:跨窗、大跳、边界钳制、反向滚动(整数偏移;亚像素行为见下方守卫用例)。
  for (const off of [0, 13, 44, 100, 300, 501, 849, 850, 4000, 8500, 8600, 700, 50, 0]) drive(off)
  // 亚像素守卫(基线既有语义):同取整偏移 + 同窗口 → 不写注册表,bounds 停留在上次同步帧。
  box.state.offset = 50
  layer.syncListWindow()
  const still = snap(layer, prefix)
  box.state.offset = 50.4
  layer.syncListWindow()
  assert.deepStrictEqual(snap(layer, prefix), still, '亚像素偏移不重写 bounds')
})

test('UiLayer 窗口化通知:每次有效同步至多一次通知(监听器风暴回归)', () => {
  const layer = makeLayer()
  const spec = {
    id: 'lst2', name: '列表', x: 0, y: 0, width: 320, height: 300,
    itemCount: 500, itemHeight: 44, overscan: 3, labelOf: (i) => `条目 ${i + 1}`,
  }
  layer.setList(spec)
  const box = layer.boxes.get('box:lst2')
  let hits = 0
  layer.registry.onChange(() => hits++)
  for (const off of [10, 50, 90, 130, 170, 210]) {
    box.state.offset = off
    layer.syncListWindow()
  }
  assert.equal(hits, 6, '6 次有效同步应恰合并为 6 次通知(旧实现为窗口条目数 × 操作数)')
  const before = hits
  box.state.offset = 210.2 // 亚像素:同取整偏移 + 同窗口 → 守卫早退,不写注册表
  layer.syncListWindow()
  assert.equal(hits, before, '亚像素偏移抖动不触发窗口写入')
})

test('UiLayer 网格窗口化:增量同步与 oracle 一致(末行部分列/钳制/换参)', () => {
  const layer = makeLayer()
  const spec = {
    id: 'grd', name: '网格', x: 12, y: 40, width: 320, height: 300,
    columns: 3, itemCount: 20, rowHeight: 80, gap: 12, overscanRows: 2, labelOf: (i) => `图 ${i + 1}`,
  }
  layer.setGrid(spec)
  const box = layer.boxes.get('box:grd')
  const prefix = 'griditem:grd:'
  const drive = (off) => {
    box.state.offset = off
    layer.syncGridWindow()
    assert.deepStrictEqual(snap(layer, prefix), gridOracle(spec, off), `增量 offset=${off}`)
    layer.lastWin.delete(spec.id)
    layer.syncGridWindow()
    assert.deepStrictEqual(snap(layer, prefix), gridOracle(spec, off), `全量重建 offset=${off}`)
  }
  // max = contentH - viewportH = (7*92-12) - 300 = 332;400 触发钳制(与前一帧同偏移 → 守卫早退)。
  for (const off of [0, 51, 92, 200, 332, 400, 121, 0]) drive(off)
  // 同 id 换参(columns 3→4):强制全量重同步,不得残留旧列布局节点。
  const spec4 = { ...spec, columns: 4 }
  layer.setGrid(spec4)
  assert.deepStrictEqual(snap(layer, prefix), gridOracle(spec4, box.state.offset))
  // itemCount=0:无 griditem 节点,网格容器保留。
  layer.setGrid({ ...spec4, itemCount: 0 })
  assert.deepEqual(snap(layer, prefix), {})
  assert.ok(layer.registry.has('grd'))
})

test('UiLayer 空列表与规格撤除:无残留条目节点', () => {
  const layer = makeLayer()
  const spec = {
    id: 'lst3', name: '列表', x: 0, y: 0, width: 320, height: 300,
    itemCount: 50, itemHeight: 44, overscan: 3, labelOf: (i) => `条目 ${i + 1}`,
  }
  layer.setList(spec)
  assert.ok(Object.keys(snap(layer, 'listitem:lst3:')).length > 0)
  layer.setList({ ...spec, itemCount: 0 })
  assert.deepEqual(snap(layer, 'listitem:lst3:'), {}, 'itemCount=0 → 空窗口,前缀全清')
  layer.setList({ ...spec, itemCount: 50 })
  assert.ok(Object.keys(snap(layer, 'listitem:lst3:')).length > 0)
  layer.setList(null)
  assert.equal(layer.registry.has('lst3'), false, '撤除规格 → 容器节点移除')
  assert.deepEqual(snap(layer, 'listitem:lst3:'), {})
})