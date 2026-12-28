// #194 #216 t216c 壳层状态条接线单测(audio/video/comic/pdf 四壳)。
// 从 dist/test/*.js 导入(build 产物,与 gpu-video.test.js 同口径);stub scene + fake env,
// 不触 DOM/WebGL;draw() 仅在无状态行时调用(绘制像素由 E2E 冒烟覆盖)。
// 文字壳(ReaderShell)接线由 gpu-text-reader-smoke-gpu E2E 步骤覆盖(无 dist/test 产物)。
import assert from 'node:assert/strict'
import test from 'node:test'

const { AudioShell } = await import('../dist/test/audio-shell.js')
const { VideoShell } = await import('../dist/test/video-shell.js')
const { ComicShell } = await import('../dist/test/comic-shell.js')
const { PdfShell } = await import('../dist/test/pdf-shell.js')

const VW = 1280
const VH = 800

/** 假 SceneEnv(mount/draw 只用 width/height/cache/requestFrame/draw;draw 桩防状态条绘制触真渲染)。 */
const fakeEnv = (width = VW, height = VH) => ({
  width,
  height,
  cache: {},
  requestFrame: () => {},
  draw: { rect: () => {}, line: () => {} },
})

/** stub scene:statePublic/setState/mount/unmount/draw/onInput 最小面;onInput 记录调用。 */
const stubScene = (state) => {
  const s = {
    _state: { ...state },
    sceneInputs: [],
    statePublic() {
      return { ...this._state }
    },
    setState(partial) {
      Object.assign(this._state, partial)
    },
    mount() {},
    unmount() {},
    draw() {},
    onInput(ev) {
      this.sceneInputs.push(ev)
    },
    isAnimating() {
      return false
    },
    // #t216c-fix:视频壳 relayoutStatus 写状态区预留(VideoScene.setStatusInset 同签名);
    // stub 记录入参即可(其余三壳不调此方法,入参断言在 gpu-video.test.js)。
    statusInsets: [],
    setStatusInset(inset) {
      this.statusInsets.push(inset)
    },
    // comic/pdf 场景激活路径用不到的方法位:激活状态条动作不应触达。
    retryAllBroken() {
      throw new Error('stub: 不应触达 retryAllBroken')
    },
    retryPage() {
      throw new Error('stub: 不应触达 retryPage')
    },
    scrollToPage() {
      throw new Error('stub: 不应触达 scrollToPage')
    },
    stepPage() {
      throw new Error('stub: 不应触达 stepPage')
    },
    stepZoom() {
      throw new Error('stub: 不应触达 stepZoom')
    },
    toggleFitWidth() {
      throw new Error('stub: 不应触达 toggleFitWidth')
    },
    retry() {
      throw new Error('stub: 不应触达 retry')
    },
  }
  return s
}

const audioState = () => ({
  phase: 'ready',
  playing: false,
  current: 0,
  duration: 120,
  rate: 1,
  stopChoice: 'off',
  timerActive: false,
  remaining: '',
  timerNotice: '',
  errorText: '',
  sourceHref: 'https://example.test/audio/tone.wav',
  local: false,
  title: '测试章节',
  bookName: '有声·测试',
  focused: null,
})

const videoState = () => ({
  phase: 'ready',
  playing: false,
  current: 0,
  duration: 120,
  fullscreen: false,
  videoAspect: 16 / 9,
  src: 'https://example.test/video/clip.webm',
  local: false,
  title: '测试章节',
  bookName: '视频·测试',
  focused: null,
  errorText: '',
})

const comicState = () => ({
  title: '第三章 云端漫步',
  local: true,
  qualityOpen: false,
  broken: 0,
  total: 1,
  failed: [],
  quality: { brightness: 100, contrast: 100, grayscale: false, inkMode: false },
  scrollTop: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  pages: [{ index: 0, top: 0, height: 800 }],
})

const pdfState = () => ({
  phase: 'ready',
  page: 0,
  total: 3,
  zoom: 100,
  fitWidth: false,
  message: '',
  scrollY: 0,
  maxScroll: 1000,
  scale: 1,
  drawing: false,
  title: '测试 PDF',
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const nodesById = (nodes) => Object.fromEntries(nodes.map((n) => [n.id, n]))

/** registry 桩(ComicShell/PdfShell 构造必需;只用 reset/upsert/batch 三方法)。 */
const stubRegistry = () => {
  const nodes = new Map()
  return {
    reset() {
      nodes.clear()
    },
    upsert(n) {
      nodes.set(n.id, n)
    },
    batch(fn) {
      fn()
    },
    removePrefix(p) {
      for (const id of [...nodes.keys()]) if (id.startsWith(p)) nodes.delete(id)
    },
    all() {
      return [...nodes.values()]
    },
  }
}

/** 动作按钮中心点(命中测试用)。 */
const actionCenter = (shell) => {
  const rows = shell.statusView()
  assert.ok(rows, 'statusView 应存在')
  // 通过语义节点拿动作矩形(bounds 与布局同源)。
  const node = shell.nodes().find((n) => n.id === 'reader-status-action')
  assert.ok(node && node.bounds, '动作节点应有 bounds')
  return { x: node.bounds.x + node.bounds.width / 2, y: node.bounds.y + node.bounds.height / 2 }
}

const bannerPoint = (shell) => {
  const node = shell.nodes().find((n) => n.id === 'reader-status')
  assert.ok(node && node.bounds, '状态节点应有 bounds')
  // 条背景取左侧文本区(避开动作按钮)。
  return { x: node.bounds.x + 10, y: node.bounds.y + node.bounds.height / 2 }
}

/** 四壳通用接线断言工厂:makeShell(env 挂载后返回 shell)。 */
async function shellWiring(t, name, makeShell) {
  const { shell, scene } = await makeShell()
  t.after(() => shell.unmount())

  // 1) setStatus → 状态节点 + 动作节点;命中动作激活回调;条背景/外部不激活。
  let hits = 0
  shell.setStatus({
    tone: 'notice',
    text: '第 1 章本地文件已失效，已改用在线内容。',
    action: { label: '重下本章', onActivate: () => (hits += 1) },
  })
  const view = shell.statusView()
  assert.equal(view.persistent.length, 1, `${name}: 常驻槽应 1 条`)
  assert.equal(view.persistent[0].text, '第 1 章本地文件已失效，已改用在线内容。')
  const byId = nodesById(shell.nodes())
  assert.ok(byId['reader-status'], `${name}: 应有 reader-status 节点`)
  assert.equal(byId['reader-status'].role, 'status')
  assert.equal(byId['reader-status'].name, view.persistent[0].text)
  assert.ok(byId['reader-status-action'], `${name}: 应有动作节点`)
  assert.equal(byId['reader-status-action'].role, 'button')
  assert.equal(byId['reader-status-action'].name, '重下本章')

  const ac = actionCenter(shell)
  scene.sceneInputs.length = 0
  shell.onInput({ type: 'pointerdown', x: ac.x, y: ac.y, pointerId: 1, button: 0 })
  assert.equal(hits, 1, `${name}: 点击动作按钮应激活回调`)
  assert.equal(scene.sceneInputs.length, 0, `${name}: 状态条命中不应透传场景`)

  const bp = bannerPoint(shell)
  shell.onInput({ type: 'pointerdown', x: bp.x, y: bp.y, pointerId: 1, button: 1 })
  assert.equal(hits, 1, `${name}: 点击条背景不应激活`)
  assert.equal(scene.sceneInputs.length, 0, `${name}: 条背景命中不应透传场景(吞掉)`)

  shell.onInput({ type: 'pointerdown', x: VW - 3, y: VH - 3, pointerId: 1, button: 0 })
  assert.equal(scene.sceneInputs.length, 1, `${name}: 状态条外命中应透传场景`)

  // 2) setStatuses 多条同显:reader-status / reader-status-2。
  shell.setStatuses([
    { tone: 'error', text: '本章加载失败', action: { label: '重试', onActivate: () => (hits += 10) } },
    { tone: 'notice', text: '低对比提示' },
  ])
  const multi = nodesById(shell.nodes())
  assert.equal(multi['reader-status'].role, 'alert', `${name}: error 态应为 alert`)
  assert.equal(multi['reader-status'].states.error, true)
  assert.ok(multi['reader-status-2'], `${name}: 第二条常驻状态应有节点`)
  assert.equal(multi['reader-status-2'].name, '低对比提示')
  assert.equal(multi['reader-status-action'].name, '重试')

  // 3) 禁用/忙碌动作:不激活,语义态透传。
  hits = 0 // 计数复位(步骤 1 已激活过 1 次)。
  shell.setStatus({ tone: 'info', text: ' busy 测试', action: { label: '重下中…', busy: true, onActivate: () => (hits += 100) } })
  let byId2 = nodesById(shell.nodes())
  assert.equal(byId2['reader-status-action'].states.busy, true)
  const ac2 = actionCenter(shell)
  shell.onInput({ type: 'pointerdown', x: ac2.x, y: ac2.y, pointerId: 1, button: 0 })
  assert.equal(hits, 0, `${name}: 忙碌动作不应激活`)
  shell.setStatus({ tone: 'info', text: '禁用测试', action: { label: '重试', disabled: true, onActivate: () => (hits += 100) } })
  byId2 = nodesById(shell.nodes())
  assert.equal(byId2['reader-status-action'].states.disabled, true)
  const ac3 = actionCenter(shell)
  shell.onInput({ type: 'pointerdown', x: ac3.x, y: ac3.y, pointerId: 1, button: 0 })
  assert.equal(hits, 0, `${name}: 禁用动作不应激活`)

  // 4) toast:showToast → toast 节点;短时长到期自动消失。
  shell.showToast({ tone: 'info', text: '部分点击区域的功能未开放，已改为无动作', autoDismissMs: 30 })
  assert.ok(shell.statusView().toast, `${name}: toast 应在`)
  assert.ok(nodesById(shell.nodes())['reader-status'], `${name}: toast 也应有状态节点`)
  await sleep(80)
  assert.equal(shell.statusView().toast, null, `${name}: toast 应到期自动消失`)

  // 5) 键盘:点击聚焦动作后 Enter 再激活(焦点激活路径)。
  shell.setStatus({ tone: 'info', text: '键盘测试', action: { label: '重试', onActivate: () => (hits += 1) } })
  const ac4 = actionCenter(shell)
  shell.onInput({ type: 'pointerdown', x: ac4.x, y: ac4.y, pointerId: 1, button: 0 })
  const before = hits
  shell.onInput({ type: 'keydown', key: 'Enter', x: 0, y: 0 })
  assert.equal(hits, before + 1, `${name}: 聚焦动作按钮 Enter 应激活`)

  // 6) unmount 后状态清空。
  shell.unmount()
  assert.deepEqual(shell.statusView(), { loading: null, persistent: [], toast: null }, `${name}: unmount 后状态应清空`)
  assert.ok(!shell.nodes().some((n) => n.id.startsWith('reader-status')), `${name}: unmount 后不应有状态节点`)
}

test('AudioShell 状态条接线(setStatus/setStatuses/toast/命中/键盘/unmount)', async (t) => {
  await shellWiring(t, 'AudioShell', async () => {
    const scene = stubScene(audioState())
    const shell = new AudioShell(scene, { registry: undefined })
    shell.mount(fakeEnv())
    return { shell, scene }
  })
})

test('VideoShell 状态条接线(setStatus/setStatuses/toast/命中/键盘/unmount)', async (t) => {
  await shellWiring(t, 'VideoShell', async () => {
    const scene = stubScene(videoState())
    const shell = new VideoShell(scene, {})
    shell.mount(fakeEnv())
    return { shell, scene }
  })
})

test('ComicShell 状态条接线(画质面板模态隐藏)', async (t) => {
  await shellWiring(t, 'ComicShell', async () => {
    const scene = stubScene(comicState())
    const shell = new ComicShell(scene, { registry: stubRegistry() })
    await shell.mount(fakeEnv())
    return { shell, scene }
  })
})

test('PdfShell 状态条接线(工具栏之下)', async (t) => {
  await shellWiring(t, 'PdfShell', async () => {
    const scene = stubScene(pdfState())
    const shell = new PdfShell(scene, { registry: stubRegistry() })
    await shell.mount(fakeEnv())
    return { shell, scene }
  })
})

test('PdfShell 状态条在工具栏之下(banner.y ≥ 顶条+工具栏)', async (t) => {
  const scene = stubScene(pdfState())
  const shell = new PdfShell(scene, { registry: stubRegistry() })
  await shell.mount(fakeEnv())
  shell.setStatus({ tone: 'info', text: '没有可读文本，请先缓存或重新导入' })
  const node = shell.nodes().find((n) => n.id === 'reader-status')
  assert.ok(node && node.bounds, '应有状态节点')
  // 顶条 48 + 工具栏(桌面 60)+ 8 间距 = 116 以下。
  assert.ok(node.bounds.y >= 116, `PDF 状态条应在工具栏之下(y=${node.bounds.y})`)
  shell.unmount()
})

test('ComicShell 画质面板打开时状态条模态隐藏', async (t) => {
  const scene = stubScene(comicState())
  const shell = new ComicShell(scene, { registry: stubRegistry() })
  await shell.mount(fakeEnv())
  shell.setStatus({ tone: 'info', text: '提示' })
  assert.ok(shell.nodes().some((n) => n.id === 'reader-status'), '面板关时应显示')
  shell.toggleQualityPanel(true)
  // toggleQualityPanel 即时重算(relayoutStatus):模态打开 → 行清空,不等下一帧。
  assert.ok(!shell.nodes().some((n) => n.id === 'reader-status'), '画质面板打开时状态节点应隐藏')
  shell.toggleQualityPanel(false)
  assert.ok(shell.nodes().some((n) => n.id === 'reader-status'), '面板关后状态节点应恢复')
  shell.unmount()
})

// #t216c-fix2 结构断言:audio-shell draw() 的状态行分支必须在 drawReaderStatusRows 之后
// 有 this.uiText.flushQuads(env)(文字经 uiText.drawText 批量累积、壳层负责本帧末 flush,
// 见 ui-reader-status.ts:338 注释;pdf/comic/reader/video 壳同口径)。缺失 → 状态文字只靠
// collect() 新字形的偶然 flush 画出:横幅仅首帧可见、动作按钮标签永不可见、批量每帧泄漏。
// 行为证据以 E2E gpu-audio-reader-smoke-gpu 步骤⑬为准(帧内 readPixels 文字像素计数 +
// 点击/Enter 激活 + 状态截图);本单测用 fake env 不触像素,只做源码级结构守卫,防回删。
test('AudioShell draw() 状态行分支 drawReaderStatusRows 后有 flushQuads(源码结构断言,t216c-fix2)', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/web/render/audio-shell.ts', import.meta.url), 'utf8')
  const m = src.match(/drawReaderStatusRows\(env, this\.statusRows, this\.uiText\)([\s\S]*?)this\.drawFocusRing\(env\)/)
  assert.ok(m, 'audio-shell.ts draw() 应有 drawReaderStatusRows 与 drawFocusRing 的先后段')
  assert.ok(
    /this\.uiText\.flushQuads\(env\)/.test(m[1]),
    'audio-shell.ts draw() 状态行分支应在 drawReaderStatusRows 后有 this.uiText.flushQuads(env)(缺失 → 状态文字不可见/批量泄漏,t216c-fix2)',
  )
})

// ---------------------------------------------------------------------------
// #t216e 顶条返回接线(t216d 复核 gap3:AudioShell/VideoShell 返回节点 + onBack/Escape/Enter/命中)
// 壳层行为断言(fake env/stub scene,不触 DOM/像素;绘制像素与读屏镜像由 E2E 冒烟覆盖)。
// ---------------------------------------------------------------------------

test('AudioShell 顶条返回接线:命中/Enter/Escape → onBack;焦点镜像 audio-back focused', () => {
  const scene = stubScene(audioState())
  let backs = 0
  const shell = new AudioShell(scene, { onBack: () => (backs += 1) })
  shell.mount(fakeEnv())
  const byId = Object.fromEntries(shell.nodes().map((n) => [n.id, n]))
  assert.ok(byId['audio-back'] && byId['audio-back'].bounds, '应有 audio-back 节点')
  assert.equal(byId['audio-back'].role, 'button')
  assert.equal(byId['audio-back'].name, '返回')
  assert.equal(shell.nodes()[0].id, 'audio-back', '返回节点应排节点序首位')
  // 命中 → onBack + 焦点镜像
  const b = byId['audio-back'].bounds
  shell.onInput({ type: 'pointerdown', x: b.x + b.width / 2, y: b.y + b.height / 2, pointerId: 1, button: 0 })
  assert.equal(backs, 1, '命中 audio-back 应调 onBack')
  assert.equal(shell.nodes().find((n) => n.id === 'audio-back')?.states?.focused, true, '命中后 audio-back 应镜像焦点')
  // Enter(焦点仍在 audio-back)→ onBack
  shell.onInput({ type: 'keydown', key: 'Enter', x: 0, y: 0 })
  assert.equal(backs, 2, 'Enter 在 audio-back 上应调 onBack')
  // Escape → onBack(无需焦点)
  shell.onInput({ type: 'keydown', key: 'Escape', x: 0, y: 0 })
  assert.equal(backs, 3, 'Escape 应调 onBack')
  assert.equal(shell.onInputPrevent({ type: 'keydown', key: 'Escape' }), true, 'Escape 应 prevent')
  // onBack 缺省(未传)时命中/Escape 不抛
  const shell2 = new AudioShell(stubScene(audioState()), {})
  shell2.mount(fakeEnv())
  const b2 = shell2.nodes().find((n) => n.id === 'audio-back').bounds
  shell2.onInput({ type: 'pointerdown', x: b2.x + b2.width / 2, y: b2.y + b2.height / 2, pointerId: 1, button: 0 })
  shell2.onInput({ type: 'keydown', key: 'Escape', x: 0, y: 0 })
  shell2.unmount()
  shell.unmount()
})

test('VideoShell 顶条返回接线:命中/Enter/Escape → onBack;error 态仍可返回;焦点镜像 video-back focused', () => {
  const scene = stubScene(videoState())
  let backs = 0
  const shell = new VideoShell(scene, { onBack: () => (backs += 1) })
  shell.mount(fakeEnv())
  const byId = Object.fromEntries(shell.nodes().map((n) => [n.id, n]))
  assert.ok(byId['video-back'] && byId['video-back'].bounds, '应有 video-back 节点')
  assert.equal(byId['video-back'].role, 'button')
  assert.equal(byId['video-back'].name, '返回')
  assert.equal(shell.nodes()[0].id, 'video-back', '返回节点应排节点序首位')
  // 命中 → onBack + 焦点镜像 + scene state focused 同步(setFocus 口径)
  const b = byId['video-back'].bounds
  shell.onInput({ type: 'pointerdown', x: b.x + b.width / 2, y: b.y + b.height / 2, pointerId: 1, button: 0 })
  assert.equal(backs, 1, '命中 video-back 应调 onBack')
  assert.equal(scene.statePublic().focused, 'video-back', '命中后 scene state focused 应同步')
  assert.equal(shell.nodes().find((n) => n.id === 'video-back')?.states?.focused, true, '命中后 video-back 应镜像焦点')
  // Tab 移焦:Tab→prev 镜像;Shift+Tab 从头回绕到尾项 fullscreen;Tab 回绕回首位 back
  shell.onInput({ type: 'keydown', key: 'Tab', x: 0, y: 0, shiftKey: false })
  assert.equal(shell.nodes().find((n) => n.id === 'video-prev')?.states?.focused, true, 'Tab 后 video-prev 应镜像焦点')
  shell.onInput({ type: 'keydown', key: 'Tab', x: 0, y: 0, shiftKey: true })
  assert.equal(scene.statePublic().focused, 'video-back', 'Shift+Tab 应回退到 video-back')
  shell.onInput({ type: 'keydown', key: 'Tab', x: 0, y: 0, shiftKey: true })
  assert.equal(scene.statePublic().focused, 'video-fullscreen', 'Shift+Tab 在首位应回绕到尾项 video-fullscreen')
  shell.onInput({ type: 'keydown', key: 'Tab', x: 0, y: 0, shiftKey: false })
  assert.equal(scene.statePublic().focused, 'video-back', 'Tab 在尾项应回绕到首位 video-back')
  const backsBefore = backs
  shell.onInput({ type: 'keydown', key: 'Enter', x: 0, y: 0 })
  assert.equal(backs, backsBefore + 1, 'Enter 在 video-back 上应调 onBack')
  shell.onInput({ type: 'keydown', key: 'Escape', x: 0, y: 0 })
  assert.equal(backs, backsBefore + 2, 'Escape 应调 onBack')
  assert.equal(shell.onInputPrevent({ type: 'keydown', key: 'Escape' }), true, 'Escape 应 prevent')
  // error 态:控件禁用但返回仍可命中 + onBack(命中优先在 videoShellHit 首位)
  shell.setState({ phase: 'error', errorText: '视频加载失败' })
  const bE = shell.nodes().find((n) => n.id === 'video-back').bounds
  const backsE = backs
  shell.onInput({ type: 'pointerdown', x: bE.x + bE.width / 2, y: bE.y + bE.height / 2, pointerId: 1, button: 0 })
  assert.equal(backs, backsE + 1, 'error 态命中 video-back 仍应调 onBack')
  shell.unmount()
})
