import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 音频阅读渲染层纯逻辑单测(#194 规格 #215 第一张卡 t215a)。
 * 只测 audio-scene.ts / audio-shell.ts 导出的纯函数(格式化/媒体判定/布局/命中/焦点/
 * 语义节点/原生字段规格),不碰 DOM;AudioScene/AudioShell 类(依赖渲染器/DOM)由
 * E2E gpu-audio-reader-smoke-gpu 覆盖。从 dist/test/audio-{scene,shell}.js 导入
 * (build:audio-reader 的 esm 产物,与 gpu-pdf-reader.test.js 同口径)。
 *
 * 口径约定(实现与测试共同遵守):
 * - 时间格式与 MediaControls 一致:m:ss / h:mm:ss,非有限或负 → '0:00',夹整秒(floor)。
 * - 媒体判定正则与旧 AudioReader.vue 逐字一致。
 * - 错误/外部/空态:播放控件隐藏(layout 传输矩形为 null、语义节点不含 audio-prev/toggle/next)。
 * - 定时/倍速原生字段(error/external/empty 不供给)由 NativeInputLayer 叠加,命中返回 null。
 * - 进度条 role=status(SemanticRole 无 slider),name 含「播放进度 m:ss / m:ss」。
 */
const A = await import('../dist/test/audio-scene.js')
const S = await import('../dist/test/audio-shell.js')

const {
  audioFormatTime,
  audioRateLabel,
  audioStopLabel,
  audioSourceLabel,
  audioRemainingText,
  AUDIO_ERROR_PREFIX,
  AUDIO_EXTERNAL_TEXT,
  AUDIO_OPEN_LINK,
  AUDIO_OPEN_EXTERNAL_LINK,
  AUDIO_EMPTY_TEXT,
  AUDIO_LOADING_TEXT,
  audioLooksLikeMedia,
  audioExternalOnly,
  audioIsM3u8,
  audioLayout,
  audioTextAnchor,
  audioShellHit,
  audioSeekRatio,
  audioShellFocusOrder,
  audioShellNextFocus,
  audioSeekStep,
} = A
const { audioFieldSpecs, audioShellNodes } = S

const LEGAL_ROLES = new Set([
  'button', 'tablist', 'tab', 'list', 'listitem', 'grid', 'griditem', 'dialog',
  'alert', 'status', 'image', 'icon', 'heading', 'scrollbox',
])

/** 默认就绪状态(与 E2E 冒烟一致:tone.wav、在线、未播、无定时)。 */
const makeState = (over = {}) => ({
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
  ...over,
})

const VW = 1280
const VH = 800
const rect = (l, key) => l[key]

/** 矩形两两相交面积>0 即重叠。 */
function intersects(a, b) {
  if (!a || !b) return false
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return x * y > 0.5
}
function inViewport(r, vw, vh, eps = 1.5) {
  if (!r) return true
  return r.x >= -eps && r.y >= -eps && r.x + r.width <= vw + eps && r.y + r.height <= vh + eps
}
const center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

// ---------- 1. audioFormatTime 边界 ----------
test('audioFormatTime:m:ss 与 h:mm:ss 边界、非有限/负→0:00、夹整秒', () => {
  assert.equal(audioFormatTime(0), '0:00')
  assert.equal(audioFormatTime(9), '0:09')
  assert.equal(audioFormatTime(59), '0:59')
  assert.equal(audioFormatTime(60), '1:00')
  assert.equal(audioFormatTime(61), '1:01')
  assert.equal(audioFormatTime(3599), '59:59')
  assert.equal(audioFormatTime(3600), '1:00:00')
  assert.equal(audioFormatTime(3665), '1:01:05')
  assert.equal(audioFormatTime(36000), '10:00:00')
  assert.equal(audioFormatTime(3599.9), '59:59') // floor 夹整秒
  assert.equal(audioFormatTime(NaN), '0:00')
  assert.equal(audioFormatTime(-5), '0:00')
  assert.equal(audioFormatTime(Infinity), '0:00')
  assert.equal(audioFormatTime(undefined), '0:00')
})

// ---------- 2. audioRateLabel ----------
test('audioRateLabel:`${r}×` 全档位', () => {
  assert.equal(audioRateLabel(0.5), '0.5×')
  assert.equal(audioRateLabel(0.75), '0.75×')
  assert.equal(audioRateLabel(1), '1×')
  assert.equal(audioRateLabel(1.25), '1.25×')
  assert.equal(audioRateLabel(1.5), '1.5×')
  assert.equal(audioRateLabel(1.75), '1.75×')
  assert.equal(audioRateLabel(2), '2×')
})

// ---------- 3. audioStopLabel ----------
test('audioStopLabel:AUDIO_STOP_CHOICES label,未知档回退非空', () => {
  assert.equal(audioStopLabel('off'), '不定时')
  assert.equal(audioStopLabel('1'), '1 分钟')
  assert.equal(audioStopLabel('5'), '5 分钟')
  assert.equal(audioStopLabel('15'), '15 分钟')
  assert.equal(audioStopLabel('chapter'), '本章结束')
  assert.ok(typeof audioStopLabel('nope') === 'string' && audioStopLabel('nope').length > 0)
})

// ---------- 4. audioSourceLabel ----------
test('audioSourceLabel:本地/在线', () => {
  assert.equal(audioSourceLabel(true), '本地')
  assert.equal(audioSourceLabel(false), '在线')
})

// ---------- 5. audioRemainingText + 常量 ----------
test('audioRemainingText:剩余 mm:ss;文案常量逐字', () => {
  assert.equal(audioRemainingText(0), '剩余 00:00')
  assert.equal(audioRemainingText(60000), '剩余 01:00')
  assert.equal(audioRemainingText(65000), '剩余 01:05')
  assert.equal(audioRemainingText(-1000), '剩余 00:00')
  // 逐字口径:与旧 AudioReader 一致(全角括号冒号)
  assert.equal(AUDIO_ERROR_PREFIX, '音频加载失败（代理播放失败或网络异常）：')
  assert.equal(AUDIO_EXTERNAL_TEXT, '该源返回的是网页播放器，无法内嵌播放。')
  assert.equal(AUDIO_OPEN_LINK, '在浏览器打开')
  assert.equal(AUDIO_OPEN_EXTERNAL_LINK, '在浏览器打开播放页')
  assert.equal(AUDIO_EMPTY_TEXT, '没有可用的音频地址')
  assert.equal(AUDIO_LOADING_TEXT, '加载中…')
})

// ---------- 6. 媒体判定:looksLikeMedia ----------
test('audioLooksLikeMedia:扩展名正则逐字(大小写/query/hash)', () => {
  for (const s of ['a.m3u8', 'a.mp3', 'a.wav', 'a.flac', 'a.m4a', 'a.aac', 'a.ogg',
    'x.m3u8?t=1', 'x.mp3#frag', 'T.MP3', 'path/to/song.WAV']) {
    assert.equal(audioLooksLikeMedia(s), true, `应判定为媒体:${s}`)
  }
  for (const s of ['page.html', 'https://x.com/page', 'https://x.com/player?vid=1', '', 'readme.txt']) {
    assert.equal(audioLooksLikeMedia(s), false, `不应判定为媒体:${s}`)
  }
  assert.equal(audioLooksLikeMedia(null), false)
  assert.equal(audioLooksLikeMedia(undefined), false)
})

// ---------- 7. 媒体判定:m3u8 流 ----------
test('audioIsM3u8:.m3u8(query/hash)', () => {
  assert.equal(audioIsM3u8('a.m3u8'), true)
  assert.equal(audioIsM3u8('https://x.com/live.m3u8?token=abc'), true)
  assert.equal(audioIsM3u8('https://x.com/live.m3u8#frag'), true)
  assert.equal(audioIsM3u8('a.mp3'), false)
  assert.equal(audioIsM3u8('a.wav'), false)
  assert.equal(audioIsM3u8('https://x.com/page'), false)
  assert.equal(audioIsM3u8(''), false)
})

// ---------- 8. 媒体判定:externalOnly ----------
test('audioExternalOnly:player/jx./vodplay 且非媒体', () => {
  assert.equal(audioExternalOnly('https://x.com/player?vid=1'), true)
  assert.equal(audioExternalOnly('https://x.com/jx.play?a=1'), true)
  assert.equal(audioExternalOnly('https://x.com/vodplay/123'), true)
  assert.equal(audioExternalOnly('https://x.com/a.mp3'), false) // 是媒体
  assert.equal(audioExternalOnly('https://x.com/live.m3u8'), false) // 是媒体
  assert.equal(audioExternalOnly('https://x.com/normal-page'), false)
  assert.equal(audioExternalOnly(''), false)
  assert.equal(audioExternalOnly(null), false)
})

// ---------- 9. 布局:宽屏 ----------
test('audioLayout 宽屏:卡片居中、矩形在视口内、传输控件齐备、进度条宽>0', () => {
  const l = audioLayout(VW, VH, makeState())
  assert.ok(l.card, 'card 矩形应存在')
  // 卡片水平居中
  assert.ok(Math.abs(l.card.x - (VW - l.card.width) / 2) <= 2, `card 应居中(x=${l.card.x})`)
  // 所有非空矩形在视口内
  for (const key of Object.keys(l)) {
    assert.ok(inViewport(l[key], VW, VH), `矩形 ${key} 越界:${JSON.stringify(l[key])}`)
  }
  // 就绪态传输控件齐备
  for (const key of ['cover', 'bookName', 'title', 'sourceBadge', 'prev', 'toggle', 'next',
    'timeCurrent', 'timeTotal', 'progress', 'stopField', 'rateField']) {
    assert.ok(l[key], `就绪态应有矩形 ${key}`)
  }
  assert.ok(l.progress.width > 0, '进度条宽度应>0')
  assert.ok(l.toggle.width >= 40, '播放按钮应够大(tap)')
})

// ---------- 10. 布局:窄屏(390×844) ----------
test('audioLayout 窄屏:无水平溢出、纵向堆叠、进度条宽>0', () => {
  const l = audioLayout(390, 844, makeState())
  for (const key of Object.keys(l)) {
    const r = l[key]
    if (!r) continue
    assert.ok(r.x >= -1.5 && r.x + r.width <= 390 + 1.5, `窄屏 ${key} 水平溢出:${JSON.stringify(r)}`)
    assert.ok(r.y >= -1.5 && r.y + r.height <= 844 + 1.5, `窄屏 ${key} 垂直溢出:${JSON.stringify(r)}`)
  }
  // 纵向堆叠:封面在传输控件之上,传输在进度之上,进度在定时字段之上
  assert.ok(l.cover.y < l.prev.y, '封面应在传输控件上方')
  assert.ok(l.prev.y < l.progress.y, '传输应在进度上方')
  assert.ok(l.progress.y < l.stopField.y, '进度应在定时字段上方')
  assert.ok(l.progress.width > 0, '窄屏进度条宽度应>0')
})

// ---------- 11. 控件不重叠 ----------
test('audioLayout:关键控件两两不重叠(宽屏与窄屏)', () => {
  for (const [vw, vh] of [[VW, VH], [390, 844], [720, 900], [600, 800]]) {
    const l = audioLayout(vw, vh, makeState())
    // #t216e back(视口左上顶条返回)入两两不重叠清单:与卡片信息头/传输/字段均不重叠。
    const keys = ['back', 'cover', 'bookName', 'title', 'sourceBadge', 'prev', 'toggle', 'next',
      'timeCurrent', 'timeTotal', 'progress', 'stopField', 'rateField']
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        // cover 与 bookName/title/sourceBadge 在宽屏左右分列;信息块彼此不重叠
        assert.ok(!intersects(l[keys[i]], l[keys[j]]), `${vw}×${vh}:${keys[i]} 与 ${keys[j]} 重叠`)
      }
    }
  }
})

// ---------- 12. 命中 ----------
test('audioShellHit:按钮/进度命中,字段区与空白返回 null', () => {
  const lt = audioLayout(VW, VH, makeState({ timerActive: true, remaining: '剩余 00:59', timerNotice: '定时停止已开始' }))
  // #t216e 返回钮命中(常驻;命中表首位——与 prev/toggle 等无重叠,命中优先口径不变)
  assert.ok(lt.back, '返回钮矩形应存在')
  assert.equal(audioShellHit(lt, center(lt.back).x, center(lt.back).y), 'back')
  assert.equal(audioShellHit(lt, center(lt.prev).x, center(lt.prev).y), 'prev')
  assert.equal(audioShellHit(lt, center(lt.toggle).x, center(lt.toggle).y), 'toggle')
  assert.equal(audioShellHit(lt, center(lt.next).x, center(lt.next).y), 'next')
  assert.equal(audioShellHit(lt, center(lt.progress).x, center(lt.progress).y), 'seek')
  assert.ok(lt.stopCancel, '定时激活应有取消按钮矩形')
  assert.equal(audioShellHit(lt, center(lt.stopCancel).x, center(lt.stopCancel).y), 'stop-cancel')
  // 原生 select 字段区不算命中
  assert.equal(audioShellHit(lt, center(lt.stopField).x, center(lt.stopField).y), null)
  assert.equal(audioShellHit(lt, center(lt.rateField).x, center(lt.rateField).y), null)
  // 视口角落空白 → null
  assert.equal(audioShellHit(lt, 3, 3), null)
  // 错误态:open-link 命中
  const le = audioLayout(VW, VH, makeState({ phase: 'error', errorText: AUDIO_ERROR_PREFIX + 'x' }))
  assert.ok(le.openLink, '错误态应有打开链接矩形')
  assert.equal(audioShellHit(le, center(le.openLink).x, center(le.openLink).y), 'open-link')
  assert.equal(audioShellHit(le, center(le.back).x, center(le.back).y), 'back', '错误态返回钮仍可命中(#t216e)')
  assert.equal(audioShellHit(le, 3, 3), null, '错误态空白不命中')
  // 外部态:external-link 命中
  const lx = audioLayout(VW, VH, makeState({ phase: 'external' }))
  assert.ok(lx.externalLink, '外部态应有播放页链接矩形')
  assert.equal(audioShellHit(lx, center(lx.externalLink).x, center(lx.externalLink).y), 'external-link')
})

// ---------- 13. audioSeekRatio ----------
test('audioSeekRatio:夹 0..1,中点≈0.5', () => {
  const l = audioLayout(VW, VH, makeState())
  const p = l.progress
  assert.equal(audioSeekRatio(l, p.x), 0)
  assert.equal(audioSeekRatio(l, p.x + p.width), 1)
  assert.ok(Math.abs(audioSeekRatio(l, p.x + p.width / 2) - 0.5) < 0.02, '中点应≈0.5')
  assert.equal(audioSeekRatio(l, p.x - 100), 0, '左侧夹 0')
  assert.equal(audioSeekRatio(l, p.x + p.width + 100), 1, '右侧夹 1')
})

// ---------- 14. audioSeekStep ----------
test('audioSeekStep:±5s 夹紧 0..duration', () => {
  assert.equal(audioSeekStep(10, 5, 120), 15)
  assert.equal(audioSeekStep(10, -5, 120), 5)
  assert.equal(audioSeekStep(118, 5, 120), 120, '上夹 duration')
  assert.equal(audioSeekStep(3, -5, 120), 0, '下夹 0')
  assert.equal(audioSeekStep(10, 5, 0), 0, 'duration=0→0')
  assert.equal(audioSeekStep(NaN, 5, 120), 5, 'current 非有限→0+delta')
})

// ---------- 15. 焦点顺序 ----------
test('audioShellFocusOrder:可见控件顺序 + 条件项', () => {
  const ready = audioLayout(VW, VH, makeState())
  const order = audioShellFocusOrder(ready, makeState())
  // #t216e 返回节点首位(与 comic-back/pdf-back 一致)
  assert.deepEqual(order, ['audio-back', 'audio-prev', 'audio-toggle', 'audio-next', 'audio-progress', 'audio-stop', 'audio-rate'])
  // 定时激活 → 追加 audio-stop-cancel
  const tl = audioLayout(VW, VH, makeState({ timerActive: true, remaining: '剩余 00:59', timerNotice: '定时停止已开始' }))
  const torder = audioShellFocusOrder(tl, makeState({ timerActive: true, remaining: '剩余 00:59', timerNotice: '定时停止已开始' }))
  assert.ok(torder.includes('audio-stop-cancel'), '定时激活焦点序应含取消')
  assert.equal(torder[0], 'audio-back', '定时态返回仍在首位')
  assert.equal(torder[torder.length - 1], 'audio-stop-cancel', '取消在尾(Shift+Tab 回绕落点)')
  // 错误 → back + audio-link;外部 → back + audio-external-link;空 → 仅 back(#t216e 返回常驻)
  const el = audioLayout(VW, VH, makeState({ phase: 'error', errorText: 'x' }))
  assert.deepEqual(audioShellFocusOrder(el, makeState({ phase: 'error' })), ['audio-back', 'audio-link'])
  const xl = audioLayout(VW, VH, makeState({ phase: 'external' }))
  assert.deepEqual(audioShellFocusOrder(xl, makeState({ phase: 'external' })), ['audio-back', 'audio-external-link'])
  const sl = audioLayout(VW, VH, makeState({ phase: 'empty' }))
  assert.deepEqual(audioShellFocusOrder(sl, makeState({ phase: 'empty' })), ['audio-back'])
})

// ---------- 16. Tab 循环 ----------
test('audioShellNextFocus:Tab/Shift+Tab 循环,非移焦键 null', () => {
  const order = ['a', 'b', 'c']
  assert.equal(audioShellNextFocus('a', 'Tab', order), 'b')
  assert.equal(audioShellNextFocus('c', 'Tab', order), 'a', 'Tab 到尾回头')
  assert.equal(audioShellNextFocus('a', 'Shift+Tab', order), 'c', 'Shift+Tab 到头回尾')
  assert.equal(audioShellNextFocus(null, 'Tab', order), 'a')
  assert.equal(audioShellNextFocus(null, 'Shift+Tab', order), 'c')
  assert.equal(audioShellNextFocus('b', 'Enter', order), null)
  assert.equal(audioShellNextFocus('b', 'ArrowRight', order), null, '方向键不在移焦键集合')
  assert.deepEqual(audioShellNextFocus('a', 'Tab', []), null, '空序 null')
})

// ---------- 17. 语义节点:就绪态集合 ----------
test('audioShellNodes 就绪:常驻节点齐备,定时/错误/外部/空/加载节点不含', () => {
  const l = audioLayout(VW, VH, makeState())
  const st = makeState()
  const nodes = audioShellNodes(l, st)
  const ids = nodes.map((n) => n.id)
  for (const id of ['audio-back', 'audio-book', 'audio-title', 'audio-source-label', 'audio-prev', 'audio-toggle',
    'audio-next', 'audio-time', 'audio-progress']) {
    assert.ok(ids.includes(id), `就绪态应含节点 ${id}`)
  }
  for (const id of ['audio-remaining', 'audio-stop-cancel', 'audio-timer-notice', 'audio-error',
    'audio-link', 'audio-external', 'audio-external-link', 'audio-empty', 'audio-loading']) {
    assert.ok(!ids.includes(id), `就绪(无定时/无错)不应含 ${id}`)
  }
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  // #t216e 返回节点:首位、button、「返回」、bounds=布局矩形
  assert.equal(ids[0], 'audio-back', '返回节点应排节点序首位(焦点序首位)')
  assert.equal(byId['audio-back'].role, 'button')
  assert.equal(byId['audio-back'].name, '返回')
  assert.deepEqual(byId['audio-back'].bounds, { x: l.back.x, y: l.back.y, width: l.back.width, height: l.back.height })
  assert.equal(byId['audio-book'].role, 'heading')
  assert.equal(byId['audio-book'].name, '有声·测试')
  assert.equal(byId['audio-title'].name, '测试章节')
  assert.equal(byId['audio-source-label'].role, 'status')
  assert.equal(byId['audio-source-label'].name, '在线')
  assert.equal(byId['audio-prev'].role, 'button')
  assert.equal(byId['audio-prev'].name, '上一章')
  assert.equal(byId['audio-toggle'].name, '播放', '未播 → 播放')
  assert.equal(byId['audio-next'].name, '下一章')
  assert.ok(byId['audio-progress'].name.includes('播放进度'), '进度 name 含「播放进度」')
  assert.ok(/\d+:\d\d/.test(byId['audio-progress'].name), '进度 name 含 m:ss')
  assert.ok(byId['audio-time'].name.includes('/'), '时间 name 含 /')
})

// ---------- 18. 节点合法性(name 非空/role 合法/id 唯一/bounds 有限) ----------
test('audioShellNodes:所有节点 name 非空、role 合法、id 唯一、bounds 有限', () => {
  const states = [
    makeState(),
    makeState({ phase: 'loading' }),
    makeState({ phase: 'error', errorText: AUDIO_ERROR_PREFIX + 'x' }),
    makeState({ phase: 'external' }),
    makeState({ phase: 'empty' }),
    makeState({ timerActive: true, remaining: '剩余 00:59', timerNotice: '定时停止已开始', stopChoice: '5' }),
  ]
  for (const st of states) {
    const l = audioLayout(VW, VH, st)
    const nodes = audioShellNodes(l, st)
    const seen = new Set()
    for (const n of nodes) {
      assert.ok(typeof n.name === 'string' && n.name.trim().length > 0, `节点 ${n.id} name 非空`)
      assert.ok(LEGAL_ROLES.has(n.role), `节点 ${n.id} role 合法(实际 ${n.role})`)
      assert.ok(!seen.has(n.id), `节点 id 唯一:${n.id}`)
      seen.add(n.id)
      assert.ok(n.bounds && Number.isFinite(n.bounds.x) && Number.isFinite(n.bounds.y) &&
        Number.isFinite(n.bounds.width) && Number.isFinite(n.bounds.height), `节点 ${n.id} bounds 有限`)
    }
  }
})

// ---------- 19. 播放中 toggle name ----------
test('audioShellNodes:playing→toggle name 暂停', () => {
  const st = makeState({ playing: true, current: 5 })
  const nodes = audioShellNodes(audioLayout(VW, VH, st), st)
  const t = nodes.find((n) => n.id === 'audio-toggle')
  assert.equal(t.name, '暂停')
})

// ---------- 20. 定时激活节点 ----------
test('audioShellNodes:定时激活→remaining/stop-cancel/timer-notice', () => {
  const st = makeState({ timerActive: true, remaining: '剩余 00:59', timerNotice: '定时停止已开始', stopChoice: '1' })
  const nodes = audioShellNodes(audioLayout(VW, VH, st), st)
  const ids = nodes.map((n) => n.id)
  assert.ok(ids.includes('audio-remaining'))
  assert.ok(ids.includes('audio-stop-cancel'))
  assert.ok(ids.includes('audio-timer-notice'))
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.ok(byId['audio-remaining'].name.startsWith('剩余'))
  assert.equal(byId['audio-stop-cancel'].name, '取消')
  assert.equal(byId['audio-stop-cancel'].role, 'button')
  assert.equal(byId['audio-timer-notice'].name, '定时停止已开始')
  assert.equal(byId['audio-timer-notice'].role, 'status')
})

// ---------- 21. 错误态节点 ----------
test('audioShellNodes 错误:audio-error(alert)+audio-link,传输隐藏', () => {
  const st = makeState({ phase: 'error', errorText: AUDIO_ERROR_PREFIX + 'https://x/a.mp3' })
  const l = audioLayout(VW, VH, st)
  const nodes = audioShellNodes(l, st)
  const ids = nodes.map((n) => n.id)
  assert.ok(ids.includes('audio-error'))
  assert.ok(ids.includes('audio-link'))
  for (const id of ['audio-prev', 'audio-toggle', 'audio-next', 'audio-progress']) {
    assert.ok(!ids.includes(id), `错误态传输隐藏:${id}`)
    assert.equal(l[id.slice('audio-'.length)], null, `错误态 layout 传输矩形为 null:${id}`)
  }
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['audio-error'].role, 'alert')
  assert.ok(byId['audio-error'].name.includes('音频加载失败'))
  assert.equal(byId['audio-link'].role, 'button')
  assert.equal(byId['audio-link'].name, '在浏览器打开')
})

// ---------- 22. 外部播放器态节点 ----------
test('audioShellNodes 外部:audio-external+audio-external-link,传输隐藏', () => {
  const st = makeState({ phase: 'external', sourceHref: 'https://x.com/player?vid=1' })
  const nodes = audioShellNodes(audioLayout(VW, VH, st), st)
  const ids = nodes.map((n) => n.id)
  assert.ok(ids.includes('audio-external'))
  assert.ok(ids.includes('audio-external-link'))
  assert.ok(!ids.includes('audio-toggle'))
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['audio-external'].name, AUDIO_EXTERNAL_TEXT)
  assert.equal(byId['audio-external-link'].name, '在浏览器打开播放页')
  assert.equal(byId['audio-external-link'].role, 'button')
})

// ---------- 23. 空态节点 ----------
test('audioShellNodes 空:audio-empty(没有可用的音频地址),传输隐藏', () => {
  const st = makeState({ phase: 'empty', sourceHref: '' })
  const nodes = audioShellNodes(audioLayout(VW, VH, st), st)
  const ids = nodes.map((n) => n.id)
  assert.ok(ids.includes('audio-empty'))
  assert.ok(!ids.includes('audio-toggle'))
  const e = nodes.find((n) => n.id === 'audio-empty')
  assert.equal(e.role, 'alert')
  assert.equal(e.name, AUDIO_EMPTY_TEXT)
})

// ---------- 24. 加载态节点 ----------
test('audioShellNodes 加载:audio-loading(status,busy),传输在', () => {
  const st = makeState({ phase: 'loading', duration: 0, current: 0 })
  const nodes = audioShellNodes(audioLayout(VW, VH, st), st)
  const ids = nodes.map((n) => n.id)
  assert.ok(ids.includes('audio-loading'))
  const ld = nodes.find((n) => n.id === 'audio-loading')
  assert.equal(ld.role, 'status')
  assert.equal(ld.name, AUDIO_LOADING_TEXT)
  assert.equal(ld.states?.busy, true, '加载态 busy=true')
})

// ---------- 25. 原生字段规格 ----------
test('audioFieldSpecs 就绪:audio-stop(5 项)/audio-rate(7 项),value 正确', () => {
  const st = makeState({ rate: 1.5, stopChoice: '5' })
  const l = audioLayout(VW, VH, st)
  const specs = audioFieldSpecs(l, st)
  assert.equal(specs.length, 2)
  const stop = specs.find((s) => s.id === 'audio-stop')
  const rate = specs.find((s) => s.id === 'audio-rate')
  assert.ok(stop && rate)
  assert.equal(stop.kind, 'select')
  assert.equal(stop.name, '定时')
  assert.equal(stop.value, '5')
  assert.equal(stop.options.length, 5)
  assert.deepEqual(stop.options.map((o) => o.value), ['off', '1', '5', '15', 'chapter'])
  assert.deepEqual(stop.options.map((o) => o.label), ['不定时', '1 分钟', '5 分钟', '15 分钟', '本章结束'])
  assert.equal(rate.kind, 'select')
  assert.equal(rate.name, '倍速')
  assert.equal(rate.value, '1.5')
  assert.equal(rate.options.length, 7)
  assert.deepEqual(rate.options.map((o) => o.value), ['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2'])
  assert.deepEqual(rate.options.map((o) => o.label), ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×'])
  // 字段 bounds 对齐 layout
  assert.equal(stop.x, l.stopField.x)
  assert.equal(rate.width, l.rateField.width)
})

// ---------- 26. 字段不供给(error/external/empty) ----------
test('audioFieldSpecs:error/external/empty 不供给字段', () => {
  for (const phase of ['error', 'external', 'empty']) {
    const st = makeState({ phase })
    const l = audioLayout(VW, VH, st)
    assert.equal(audioFieldSpecs(l, st).length, 0, `${phase} 态应 0 字段`)
  }
})

// ---------- 27. 字段与语义节点 id 不重复 ----------
test('audioFieldSpecs 与 audioShellNodes id 不重复', () => {
  const st = makeState({ timerActive: true, remaining: '剩余 00:59', timerNotice: 'x', stopChoice: '1' })
  const l = audioLayout(VW, VH, st)
  const nodeIds = new Set(audioShellNodes(l, st).map((n) => n.id))
  for (const f of audioFieldSpecs(l, st)) {
    assert.ok(!nodeIds.has(f.id), `字段 id 不应与节点重复:${f.id}`)
  }
})

// ---------- 28. 进度条与字段区不重叠 ----------
test('audioLayout:进度条与定时/倍速字段区不重叠', () => {
  for (const [vw, vh] of [[VW, VH], [390, 844]]) {
    const l = audioLayout(vw, vh, makeState())
    assert.ok(!intersects(l.progress, l.stopField), `${vw} 进度与 stopField 不重叠`)
    assert.ok(!intersects(l.progress, l.rateField), `${vw} 进度与 rateField 不重叠`)
    // 命中进度条中点得 seek,命中字段区得 null(已在 12 覆盖,此处复核矩形分离)
    assert.equal(audioShellHit(l, center(l.progress).x, center(l.progress).y), 'seek')
  }
})

// ---------- 29. 总时长文本右对齐锚点(#215 t215d) ----------
test('audioTextAnchor:总时长文本右锚点=矩形右缘,绘制范围不压进度条', () => {
  // 纯函数锚点语义(与 ui-text.ts drawText 配套):left=左缘/center=中心/right=右缘。
  const r = { x: 20, y: 100, width: 52, height: 20 }
  assert.equal(audioTextAnchor(r, 'left'), 20)
  assert.equal(audioTextAnchor(r, 'center'), 46)
  assert.equal(audioTextAnchor(r, 'right'), 72)
  // 就绪态 timeTotal 矩形在;右锚点=矩形右缘;绘制范围按 rect.width(TIME_W)上界:
  // [anchor-w, anchor] ⊆ [rect.x, rect.x+width],且不压进度条(进度条右缘=rect.x-PROGRESS_GAP)。
  for (const [vw, vh] of [[VW, VH], [390, 844]]) {
    const l = audioLayout(vw, vh, makeState())
    const rect = l.timeTotal
    assert.ok(rect && rect.width > 0, `${vw}x${vh} 就绪态应有 timeTotal 矩形`)
    const anchor = audioTextAnchor(rect, 'right')
    assert.equal(anchor, rect.x + rect.width, `${vw}x${vh} 右锚点应等于矩形右缘`)
    assert.ok(anchor - rect.width >= rect.x - 1e-9, `${vw}x${vh} 时长文本绘制左缘不应越过矩形左缘`)
    assert.ok(anchor <= rect.x + rect.width + 1e-9, `${vw}x${vh} 时长文本绘制右缘不应越过矩形右缘`)
    assert.ok(anchor - rect.width >= l.progress.x + l.progress.width, `${vw}x${vh} 时长文本不应压进度条右缘`)
    // 反证旧 bug:旧锚点 rect.x + align:'right' 绘制右缘=rect.x,落进进度条。
    assert.ok(rect.x - rect.width < l.progress.x + l.progress.width, `${vw}x${vh} 旧锚点绘制范围应压进度条,证明必须用右缘`)
  }
})

// ---------- 30. #t216e 顶条返回钮(t216d 复核 gap3:返回节点 + 焦点镜像) ----------
test('audioLayout:返回钮常驻 44×44、视口内、卡片让出顶部带(全相位 × 320/390/720/1280)', () => {
  for (const [vw, vh] of [[320, 568], [390, 844], [720, 900], [VW, VH]]) {
    for (const phase of ['loading', 'ready', 'error', 'external', 'empty']) {
      const st = makeState({ phase, errorText: phase === 'error' ? AUDIO_ERROR_PREFIX + 'x' : '' })
      const l = audioLayout(vw, vh, st)
      const tag = `${vw}×${vh} ${phase}`
      assert.ok(l.back, `${tag}: 返回钮矩形应存在(常驻,所有相位)`)
      assert.ok(l.back.width >= 44 && l.back.height >= 44, `${tag}: 命中面应 ≥44(${JSON.stringify(l.back)})`)
      assert.ok(inViewport(l.back, vw, vh), `${tag}: 返回钮应在视口内(窄屏不溢出)`)
      // 卡片整体让出顶部带:卡片顶 ≥ 返回钮底(不重叠、不遮卡片内容)
      assert.ok(l.card.y >= l.back.y + l.back.height, `${tag}: 卡片应在返回钮之下(card.y=${l.card.y} 返回底=${l.back.y + l.back.height})`)
      for (const k of ['cover', 'bookName', 'title', 'sourceBadge']) {
        assert.ok(!intersects(l.back, l[k]), `${tag}: 返回钮与 ${k} 重叠`)
      }
    }
  }
})

test('audioShellNodes:焦点镜像——仅焦点节点写 focused,合并既有 states,原生字段 id 不写', () => {
  const st = makeState()
  const l = audioLayout(VW, VH, st)
  // 焦点 audio-prev → 该节点 focused=true,其余节点不带 focused
  const nodes = audioShellNodes(l, st, 'audio-prev')
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['audio-prev'].states.focused, true, '焦点节点应写 focused')
  for (const n of nodes) {
    if (n.id !== 'audio-prev') assert.ok(!n.states || !n.states.focused, `${n.id} 不应带 focused`)
  }
  // 无焦点(null/缺省)→ 所有节点都不带 focused(不可聚焦节点永不被标)
  for (const n of audioShellNodes(l, st)) assert.ok(!n.states || !n.states.focused, '无焦点时不应有 focused')
  for (const n of audioShellNodes(l, st, null)) assert.ok(!n.states || !n.states.focused, 'null 焦点时不应有 focused')
  // 原生字段 id(audio-stop/audio-rate)不在节点集合 → find 落空,任何节点不写 focused
  for (const n of audioShellNodes(l, st, 'audio-stop')) assert.ok(!n.states || !n.states.focused, '原生字段 id 不应写任何节点')
  for (const n of audioShellNodes(l, st, 'audio-rate')) assert.ok(!n.states || !n.states.focused, '原生字段 id 不应写任何节点')
  // 错误态:audio-link(焦点序第二位)focused;audio-error 的 error:true 不被破坏
  const stE = makeState({ phase: 'error', errorText: AUDIO_ERROR_PREFIX + 'x' })
  const lE = audioLayout(VW, VH, stE)
  const nE = audioShellNodes(lE, stE, 'audio-link')
  assert.equal(nE.find((n) => n.id === 'audio-link')?.states?.focused, true, '错误态焦点链接应 focused')
  assert.equal(nE.find((n) => n.id === 'audio-error')?.states?.error, true, '错误节点 error 态保留')
  assert.ok(!nE.find((n) => n.id === 'audio-error')?.states?.focused, '非焦点节点不应被写 focused')
  // loading 态 busy 节点:focused 合并进既有 states(busy 保留;镜像函数对口径如实,焦点序不含它)
  const stL = makeState({ phase: 'loading' })
  const lL = audioLayout(VW, VH, stL)
  const load = audioShellNodes(lL, stL, 'audio-loading').find((n) => n.id === 'audio-loading')
  assert.equal(load?.states?.busy, true, 'busy 应保留')
  assert.equal(load?.states?.focused, true, 'focused 应合并进既有 states')
})
