import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 视频阅读渲染层纯逻辑单测(#194 规格 #215 第二张卡 t215b)。
 * 只测 video-scene.ts / video-shell.ts 导出的纯函数(格式化/媒体判定/文案/布局/命中/焦点/
 * 语义节点)与 VideoShell 的 videoRect()(假 env,构造与 mount 不触 DOM);
 * VideoScene/VideoShell 绘制与控制器(依赖渲染器/DOM/hls)由 E2E gpu-video-reader-smoke-gpu 覆盖。
 * 从 dist/test/video-{scene,shell}.js 导入(build:video-reader 的 esm 产物,与 gpu-audio.test.js 同口径)。
 * 状态组件纯函数(readerStatusRows 等)直接引源码 .ts(node 24 类型剥离,与
 * gpu-reader-status.test.js 同口径;ui-reader-status 只允许 import type)。
 *
 * 口径约定(实现与测试共同遵守):
 * - 时间格式与 MediaControls 一致:m:ss / h:mm:ss,非有限或负 → '0:00',floor 夹整秒。
 * - 媒体判定正则与旧 VideoReader.vue 逐字一致(m3u8/mp4/webm/ogg/flv/mkv;externalOnly
 *   先判 looksLikeMedia 再判 /player? / jx. / vodplay)。
 * - error 相位:视频区保留(黑底,同旧)、控件矩形在但 controlsDisabled(不在焦点/命中里)。
 * - external/empty:video=null、控件不布局;进度条 role=status(SemanticRole 无 slider)。
 * - videoRect():壳层当前布局的视频矩形;external/empty → null;aspect 变化经 setState 重排。
 */
import { readerStatusRows } from '../src/web/render/ui-reader-status.ts'

const V = await import('../dist/test/video-scene.js')
const S = await import('../dist/test/video-shell.js')

const {
  videoFormatTime,
  videoSourceLabel,
  videoLooksLikeMedia,
  videoIsM3u8,
  videoExternalOnly,
  videoErrorText,
  videoLayout,
  videoTextAnchor,
  videoShellHit,
  videoSeekRatio,
  videoSeekStep,
  videoShellFocusOrder,
  videoShellNextFocus,
  VIDEO_ERROR_PREFIX,
  VIDEO_EXTERNAL_TEXT,
  VIDEO_OPEN_TEXT,
  VIDEO_OPEN_PAGE_TEXT,
  VIDEO_EMPTY_TEXT,
  VIDEO_LOADING_TEXT,
  VIDEO_FULLSCREEN_TEXT,
  VIDEO_EXIT_FULLSCREEN_TEXT,
  VIDEO_DEFAULT_ASPECT,
  videoStatusInset,
  VIDEO_AVAIL_TOP,
} = V
const { videoShellNodes, VideoShell } = S

const LEGAL_ROLES = new Set([
  'button', 'tablist', 'tab', 'list', 'listitem', 'grid', 'griditem', 'dialog',
  'alert', 'status', 'image', 'icon', 'heading', 'scrollbox',
])

/** 默认就绪状态(与 E2E 冒烟一致:clip.webm、在线、未播)。 */
const makeState = (over = {}) => ({
  phase: 'ready',
  playing: false,
  current: 0,
  duration: 120,
  fullscreen: false,
  videoAspect: VIDEO_DEFAULT_ASPECT,
  src: 'https://example.test/video/clip.webm',
  local: false,
  title: '测试章节',
  bookName: '视频·测试',
  focused: null,
  errorText: '',
  ...over,
})

const VW = 1280
const VH = 800

/** 矩形两两相交面积>0 即重叠。 */
function intersects(a, b) {
  if (!a || !b) return false
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return x * y > 0.5
}

/** 假 SceneEnv(mount 只用 width/height/cache/requestFrame;构造链 FontManager/UiTextRenderer 不触 DOM)。 */
const fakeEnv = (width, height) => ({
  width,
  height,
  cache: {},
  requestFrame: () => {},
})

// ---------------------------------------------------------------------------
// 1. videoFormatTime 边界
// ---------------------------------------------------------------------------

test('videoFormatTime:m:ss 段内(<1h)', () => {
  assert.equal(videoFormatTime(0), '0:00')
  assert.equal(videoFormatTime(5.9), '0:05')
  assert.equal(videoFormatTime(65), '1:05')
  assert.equal(videoFormatTime(599), '9:59')
})

test('videoFormatTime:h:mm:ss 段(≥1h)', () => {
  assert.equal(videoFormatTime(3600), '1:00:00')
  assert.equal(videoFormatTime(3661.7), '1:01:01')
  assert.equal(videoFormatTime(7325), '2:02:05')
})

test('videoFormatTime:非有限/负 → 0:00,floor 夹整秒', () => {
  assert.equal(videoFormatTime(NaN), '0:00')
  assert.equal(videoFormatTime(Infinity), '0:00')
  assert.equal(videoFormatTime(-3), '0:00')
  assert.equal(videoFormatTime(12.9), '0:12')
})

// ---------------------------------------------------------------------------
// 2. 媒体判定(逐字旧 VideoReader 正则)
// ---------------------------------------------------------------------------

test('videoIsM3u8:m3u8 + query/hash/大小写容错', () => {
  assert.equal(videoIsM3u8('https://x.test/a/b.m3u8'), true)
  assert.equal(videoIsM3u8('https://x.test/a/b.m3u8?token=1'), true)
  assert.equal(videoIsM3u8('https://x.test/a/b.m3u8#frag'), true)
  assert.equal(videoIsM3u8('https://x.test/A/B.M3U8'), true)
  assert.equal(videoIsM3u8('https://x.test/a/b.mp4'), false)
  assert.equal(videoIsM3u8(''), false)
  assert.equal(videoIsM3u8(null), false)
})

test('videoLooksLikeMedia:六种扩展名 + query/hash', () => {
  for (const ext of ['m3u8', 'mp4', 'webm', 'ogg', 'flv', 'mkv']) {
    assert.equal(videoLooksLikeMedia(`https://x.test/a/v.${ext}`), true, ext)
    assert.equal(videoLooksLikeMedia(`https://x.test/a/v.${ext}?t=1`), true, ext + '?')
    assert.equal(videoLooksLikeMedia(`https://x.test/a/v.${ext}#f`), true, ext + '#')
    assert.equal(videoLooksLikeMedia(`https://x.test/a/v.${ext.toUpperCase()}`), true, ext + ' 大写')
  }
  assert.equal(videoLooksLikeMedia('https://example.com/player?vid=1'), false)
  assert.equal(videoLooksLikeMedia('https://x.test/page.html'), false)
  assert.equal(videoLooksLikeMedia(''), false)
})

test('videoExternalOnly:player?/jx./vodplay 命中,媒体地址优先', () => {
  assert.equal(videoExternalOnly('https://example.com/player?vid=1'), true)
  assert.equal(videoExternalOnly('https://jx.example.com/?url=x'), true)
  assert.equal(videoExternalOnly('https://x.test/vodplay/123'), true)
  assert.equal(videoExternalOnly('https://x.test/a.mp4'), false)
  assert.equal(videoExternalOnly('https://x.test/normal-page'), false)
  assert.equal(videoExternalOnly(''), false)
  assert.equal(videoExternalOnly(null), false)
})

// ---------------------------------------------------------------------------
// 3. 文案函数与常量(逐字)
// ---------------------------------------------------------------------------

test('videoErrorText:前缀 + src 拼接', () => {
  assert.equal(
    videoErrorText('https://x.test/a.webm'),
    '视频加载失败（代理播放失败或网络异常）：https://x.test/a.webm',
  )
  assert.equal(videoErrorText(''), VIDEO_ERROR_PREFIX)
  assert.equal(videoErrorText(null), VIDEO_ERROR_PREFIX)
})

test('文案常量逐字(旧 VideoReader/MediaControls 口径)', () => {
  assert.equal(VIDEO_ERROR_PREFIX, '视频加载失败（代理播放失败或网络异常）：')
  assert.equal(VIDEO_EXTERNAL_TEXT, '该源返回的是网页播放器，无法内嵌播放。')
  assert.equal(VIDEO_OPEN_TEXT, '在浏览器打开')
  assert.equal(VIDEO_OPEN_PAGE_TEXT, '在浏览器打开播放页')
  assert.equal(VIDEO_EMPTY_TEXT, '没有可用的视频地址')
  assert.equal(VIDEO_LOADING_TEXT, '加载中…')
  assert.equal(VIDEO_FULLSCREEN_TEXT, '全屏')
  assert.equal(VIDEO_EXIT_FULLSCREEN_TEXT, '退出全屏')
  assert.equal(VIDEO_DEFAULT_ASPECT, 16 / 9)
})

test('videoSourceLabel:本地/在线', () => {
  assert.equal(videoSourceLabel(true), '本地')
  assert.equal(videoSourceLabel(false), '在线')
})

// ---------------------------------------------------------------------------
// 4. 布局:宽屏
// ---------------------------------------------------------------------------

test('布局宽屏 1280×800:视频宽 ≤960、16:9 高、矩形都在视口内', () => {
  const l = videoLayout(VW, VH, makeState())
  assert.ok(l.video, 'ready 态 video 矩形应存在')
  assert.equal(l.video.width, Math.min(VW - 32, 960))
  assert.equal(l.video.height, Math.round(l.video.width / (16 / 9)))
  const all = [l.back, l.head, l.bookName, l.title, l.sourceBadge, l.video, l.controls, l.prev, l.toggle, l.next, l.timeCurrent, l.timeTotal, l.progress, l.fullscreen].filter(Boolean)
  for (const r of all) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= VW + 0.01 && r.y + r.height <= VH + 0.01, `矩形应在视口内:${JSON.stringify(r)}`)
  }
})

test('布局宽屏:视频水平居中(左右偏移差 ≤2)', () => {
  const l = videoLayout(VW, VH, makeState())
  const left = l.video.x
  const right = VW - (l.video.x + l.video.width)
  assert.ok(Math.abs(left - right) <= 2, `左右偏移差应 ≤2(左 ${left} 右 ${right})`)
})

test('布局宽屏:head 与 controls 不重叠,视频在两者之间', () => {
  const l = videoLayout(VW, VH, makeState())
  assert.equal(intersects(l.head, l.controls), false)
  assert.ok(l.video.y >= l.head.y + l.head.height, '视频应在顶条下方')
  assert.ok(l.controls.y + l.controls.height <= VH, '控件条应在视口内')
  assert.ok(l.video.y + l.video.height <= l.controls.y + 0.01, '视频底不应压过控件条')
})

test('布局宽屏:aspect 4:3 与 16:9 高度不同且夹进可用高度', () => {
  const a = videoLayout(VW, VH, makeState({ videoAspect: 16 / 9 }))
  const b = videoLayout(VW, VH, makeState({ videoAspect: 4 / 3 }))
  assert.notEqual(a.video.height, b.video.height)
  assert.ok(b.video.height > a.video.height, '4:3 更高')
  // 4:3 原始高 960*3/4=720;可用高度不足时夹紧(视频高 ≤ 顶条下~控件上)。
  const avail = VH - 16 - 32 - 48 - 16
  assert.ok(b.video.height <= avail + 0.01, `4:3 视频高应夹进可用高度 ${avail}(实际 ${b.video.height})`)
})

// ---------------------------------------------------------------------------
// 5. 布局:窄屏 / 各相位
// ---------------------------------------------------------------------------

test('布局窄屏 390×844:视频占满宽、无溢出、控件不重叠', () => {
  const l = videoLayout(390, 844, makeState())
  assert.equal(l.video.width, 390 - 32)
  const all = [l.back, l.head, l.bookName, l.title, l.sourceBadge, l.video, l.controls, l.prev, l.toggle, l.next, l.timeCurrent, l.timeTotal, l.progress, l.fullscreen].filter(Boolean)
  for (const r of all) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 390.01 && r.y + r.height <= 844.01, `窄屏矩形应在视口内:${JSON.stringify(r)}`)
  }
  assert.equal(intersects(l.head, l.controls), false)
  assert.ok(l.progress && l.progress.width > 0, '窄屏进度条应有宽度')
})

test('布局 external/empty:video=null 且控件不布局', () => {
  for (const phase of ['external', 'empty']) {
    const l = videoLayout(VW, VH, makeState({ phase }))
    assert.equal(l.video, null, `${phase} video 应为 null`)
    for (const k of ['controls', 'prev', 'toggle', 'next', 'progress', 'fullscreen', 'timeCurrent', 'timeTotal']) {
      assert.equal(l[k], null, `${phase} ${k} 应为 null`)
    }
  }
  const ext = videoLayout(VW, VH, makeState({ phase: 'external' }))
  assert.ok(ext.externalText && ext.externalLink, 'external 应有文案与链接矩形')
  const emp = videoLayout(VW, VH, makeState({ phase: 'empty' }))
  assert.ok(emp.message, 'empty 应有消息矩形')
})

test('videoTextAnchor:锚点语义 + external 文案绘制范围落在视口内', () => {
  // 纯函数锚点语义:drawText 的 x 是「对齐边」(left=左缘/center=中心/right=右缘),不是矩形左缘。
  const r = { x: 16, y: 100, width: 200, height: 20 }
  assert.equal(videoTextAnchor(r, 'left'), 16)
  assert.equal(videoTextAnchor(r, 'center'), 116)
  assert.equal(videoTextAnchor(r, 'right'), 216)
  // external 态:clamp 后矩形 + 中心锚点 + 文本宽度上界(drawText maxWidth=rect.width 截断口径)
  // → 绘制范围 [anchor-w/2, anchor+w/2] ⊆ [rect.x, rect.x+width] ⊆ [0, vw]。
  for (const [vw, vh] of [[1280, 800], [390, 844], [320, 480], [240, 320]]) {
    const l = videoLayout(vw, vh, makeState({ phase: 'external' }))
    const rect = l.externalText
    assert.ok(rect && rect.width > 0, `${vw}x${vh} external 应有文案矩形`)
    assert.ok(rect.x >= 0 && rect.x + rect.width <= vw, `${vw}x${vh} externalText 应夹在视口内`)
    const anchor = videoTextAnchor(rect, 'center')
    assert.ok(anchor - rect.width / 2 >= 0, `${vw}x${vh} 居中断言:绘制左缘应 ≥0`)
    assert.ok(anchor + rect.width / 2 <= vw, `${vw}x${vh} 居中断言:绘制右缘应 ≤vw`)
    // 反证旧 bug:锚点传矩形左缘 rect.x 居中时,文本宽 > 2*rect.x 即左半出屏
    // (VIDEO_EXTERNAL_TEXT 18 个全角字 15px 约 270px,rect.x=16 必然出屏)。
    assert.ok(rect.x - rect.width / 2 < 0, `${vw}x${vh} 旧锚点应出屏,证明中心锚点必须取矩形中心`)
  }
})

test('videoTextAnchor:总时长文本右锚点=矩形右缘,绘制范围不压进度条', () => {
  // #215 t215d:align:'right' 必须锚到矩形右缘 rect.x+width。传左缘 rect.x 时 pen=rect.x-w,
  // 文本整体左移压进度条右缘(旧 bug)。绘制范围按 rect.width 上界(drawText maxWidth 截断口径):
  // [anchor-w, anchor] ⊆ [rect.x, rect.x+width],且左缘 ≥ 进度条右缘(两者之间隔 rowGap)。
  for (const [vw, vh] of [[1280, 800], [720, 900], [600, 800], [390, 844]]) {
    const l = videoLayout(vw, vh, makeState())
    const rect = l.timeTotal
    assert.ok(rect && rect.width > 0, `${vw}x${vh} 就绪态应有 timeTotal 矩形`)
    const anchor = videoTextAnchor(rect, 'right')
    assert.equal(anchor, rect.x + rect.width, `${vw}x${vh} 右锚点应等于矩形右缘`)
    assert.ok(anchor - rect.width >= rect.x - 1e-9, `${vw}x${vh} 时长文本绘制左缘不应越过矩形左缘`)
    assert.ok(anchor <= rect.x + rect.width + 1e-9, `${vw}x${vh} 时长文本绘制右缘不应越过矩形右缘`)
    assert.ok(anchor - rect.width >= l.progress.x + l.progress.width, `${vw}x${vh} 时长文本不应压进度条右缘`)
    // 反证旧 bug:旧锚点 rect.x + align:'right' 绘制右缘=rect.x,落进进度条(压宽=rect.width-rowGap>0)。
    assert.ok(rect.x - rect.width < l.progress.x + l.progress.width, `${vw}x${vh} 旧锚点绘制范围应压进度条,证明必须用右缘`)
  }
})

test('布局 loading/error:视频区保留,loading 有消息,error 控件禁用', () => {
  const ld = videoLayout(VW, VH, makeState({ phase: 'loading' }))
  assert.ok(ld.video && ld.video.width > 0 && ld.video.height > 0, 'loading 视频矩形应存在且面积>0')
  assert.ok(ld.message, 'loading 应有消息矩形(加载中)')
  assert.ok(ld.controls, 'loading 控件条应布局')
  const er = videoLayout(VW, VH, makeState({ phase: 'error' }))
  assert.ok(er.video && er.video.width > 0, 'error 保留黑底视频区(同旧)')
  assert.ok(er.errorText && er.openLink, 'error 应有错误文案与打开链接矩形')
  assert.equal(er.controlsDisabled, true, 'error 控件应禁用')
  const rd = videoLayout(VW, VH, makeState())
  assert.equal(rd.controlsDisabled, false)
})

// ---------------------------------------------------------------------------
// 6. 命中 / 进度比例 / 步进
// ---------------------------------------------------------------------------

test('命中:ready 态按钮/全屏/空白', () => {
  const l = videoLayout(VW, VH, makeState())
  const c = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
  // #t216e 返回钮命中(常驻;命中表首位)
  assert.ok(l.back, '返回钮矩形应存在')
  assert.equal(videoShellHit(l, c(l.back).x, c(l.back).y), 'back')
  assert.equal(videoShellHit(l, c(l.prev).x, c(l.prev).y), 'prev')
  assert.equal(videoShellHit(l, c(l.toggle).x, c(l.toggle).y), 'toggle')
  assert.equal(videoShellHit(l, c(l.next).x, c(l.next).y), 'next')
  assert.equal(videoShellHit(l, c(l.fullscreen).x, c(l.fullscreen).y), 'fullscreen')
  assert.equal(videoShellHit(l, c(l.video).x, c(l.video).y), null, '视频区空白不命中')
})

test('命中:进度条 seek + videoSeekRatio 夹 0..1', () => {
  const l = videoLayout(VW, VH, makeState())
  const p = l.progress
  assert.equal(videoShellHit(l, p.x + p.width / 2, p.y + p.height / 2), 'seek')
  assert.equal(videoSeekRatio(l, p.x), 0)
  assert.equal(videoSeekRatio(l, p.x + p.width), 1)
  assert.equal(videoSeekRatio(l, p.x + p.width / 2), 0.5)
  assert.equal(videoSeekRatio(l, p.x - 100), 0)
  assert.equal(videoSeekRatio(l, p.x + p.width + 100), 1)
})

test('命中:error 态控件不命中,只有 open-link', () => {
  const st = makeState({ phase: 'error' })
  const l = videoLayout(VW, VH, st)
  const c = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
  assert.equal(videoShellHit(l, c(l.toggle).x, c(l.toggle).y), null, 'error 控件区不命中')
  assert.equal(videoShellHit(l, c(l.prev).x, c(l.prev).y), null)
  assert.equal(videoShellHit(l, c(l.openLink).x, c(l.openLink).y), 'open-link')
  assert.equal(videoShellHit(l, c(l.back).x, c(l.back).y), 'back', 'error 态返回钮仍可命中(#t216e,控件禁用不挡返回)')
})

test('命中:external 态只有 external-link', () => {
  const l = videoLayout(VW, VH, makeState({ phase: 'external' }))
  const c = { x: l.externalLink.x + l.externalLink.width / 2, y: l.externalLink.y + l.externalLink.height / 2 }
  assert.equal(videoShellHit(l, c.x, c.y), 'external-link')
})

test('videoSeekStep:±5s 夹紧 0..duration', () => {
  assert.equal(videoSeekStep(10, 5, 120), 15)
  assert.equal(videoSeekStep(10, -5, 120), 5)
  assert.equal(videoSeekStep(118, 5, 120), 120, '上夹 duration')
  assert.equal(videoSeekStep(2, -5, 120), 0, '下夹 0')
  assert.equal(videoSeekStep(50, 5, 0), 0, 'duration≤0 → 0')
  assert.equal(videoSeekStep(NaN, 5, 120), 5, 'current 非有限 → 0+delta')
})

// ---------------------------------------------------------------------------
// 7. 焦点顺序与 Tab 循环
// ---------------------------------------------------------------------------

test('焦点顺序:ready/loading 六件(返回首位),error/external/empty 特例', () => {
  assert.deepEqual(
    videoShellFocusOrder(videoLayout(VW, VH, makeState()), makeState()),
    ['video-back', 'video-prev', 'video-toggle', 'video-next', 'video-progress', 'video-fullscreen'],
  )
  assert.deepEqual(videoShellFocusOrder(videoLayout(VW, VH, makeState({ phase: 'error' })), makeState({ phase: 'error' })), ['video-back', 'video-link'])
  assert.deepEqual(videoShellFocusOrder(videoLayout(VW, VH, makeState({ phase: 'external' })), makeState({ phase: 'external' })), ['video-back', 'video-external-link'])
  assert.deepEqual(videoShellFocusOrder(videoLayout(VW, VH, makeState({ phase: 'empty' })), makeState({ phase: 'empty' })), ['video-back'])
})

test('videoShellNextFocus:Tab/Shift+Tab 循环,非移焦键 null', () => {
  const order = ['video-prev', 'video-toggle', 'video-next', 'video-progress', 'video-fullscreen']
  assert.equal(videoShellNextFocus(null, 'Tab', order), 'video-prev')
  assert.equal(videoShellNextFocus('video-prev', 'Tab', order), 'video-toggle')
  assert.equal(videoShellNextFocus('video-fullscreen', 'Tab', order), 'video-prev', '尾 → 头循环')
  assert.equal(videoShellNextFocus(null, 'Shift+Tab', order), 'video-fullscreen', 'null 后退 → 尾')
  assert.equal(videoShellNextFocus('video-prev', 'Shift+Tab', order), 'video-fullscreen', '头后退 → 尾循环')
  assert.equal(videoShellNextFocus('video-toggle', 'ArrowRight', order), null, '非移焦键 null')
  assert.equal(videoShellNextFocus(null, 'Tab', []), null, '空序 null')
})

// ---------------------------------------------------------------------------
// 8. 语义节点集合
// ---------------------------------------------------------------------------

test('语义节点:ready 常驻集合与名称', () => {
  const st = makeState()
  const nodes = videoShellNodes(videoLayout(VW, VH, st), st)
  const ids = nodes.map((n) => n.id).sort()
  assert.deepEqual(ids, [
    'video-back', 'video-book', 'video-fullscreen', 'video-next', 'video-prev', 'video-progress',
    'video-source-label', 'video-time', 'video-title', 'video-toggle',
  ])
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  // #t216e 返回节点:首位、button、「返回」、bounds=布局矩形
  assert.equal(nodes[0].id, 'video-back', '返回节点应排节点序首位(焦点序首位)')
  assert.equal(byId['video-back'].role, 'button')
  assert.equal(byId['video-back'].name, '返回')
  const lb = videoLayout(VW, VH, st)
  assert.deepEqual(byId['video-back'].bounds, { x: lb.back.x, y: lb.back.y, width: lb.back.width, height: lb.back.height })
  assert.equal(byId['video-book'].name, '视频·测试')
  assert.equal(byId['video-title'].name, '测试章节')
  assert.equal(byId['video-source-label'].name, '在线')
  assert.equal(byId['video-toggle'].name, '播放')
  assert.equal(byId['video-fullscreen'].name, '全屏')
  assert.equal(byId['video-prev'].name, '上一章')
  assert.equal(byId['video-next'].name, '下一章')
  assert.match(byId['video-progress'].name, /^播放进度 \d+:\d{2} \/ \d+:\d{2}$/)
})

test('语义节点:播放中 toggle=暂停,全屏态 fullscreen=退出全屏', () => {
  const st = makeState({ playing: true, fullscreen: true })
  const byId = Object.fromEntries(videoShellNodes(videoLayout(VW, VH, st), st).map((n) => [n.id, n]))
  assert.equal(byId['video-toggle'].name, '暂停')
  assert.equal(byId['video-fullscreen'].name, '退出全屏')
})

test('语义节点:loading 追加 video-loading(busy)', () => {
  const st = makeState({ phase: 'loading' })
  const nodes = videoShellNodes(videoLayout(VW, VH, st), st)
  const loading = nodes.find((n) => n.id === 'video-loading')
  assert.ok(loading, 'loading 态应有 video-loading')
  assert.equal(loading.role, 'status')
  assert.equal(loading.name, '加载中…')
  assert.equal(loading.states?.busy, true)
})

test('语义节点:error 态 alert+link+控件 disabled', () => {
  const st = makeState({ phase: 'error' })
  const nodes = videoShellNodes(videoLayout(VW, VH, st), st)
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['video-error'].role, 'alert')
  assert.match(byId['video-error'].name, /^视频加载失败（代理播放失败或网络异常）：/)
  assert.equal(byId['video-error'].states?.error, true)
  assert.equal(byId['video-link'].role, 'button')
  assert.equal(byId['video-link'].name, '在浏览器打开')
  for (const id of ['video-prev', 'video-toggle', 'video-next', 'video-progress', 'video-fullscreen']) {
    assert.equal(byId[id]?.states?.disabled, true, `${id} 应 disabled`)
  }
})

test('语义节点:external/empty 不提供播放控件', () => {
  const ext = makeState({ phase: 'external' })
  const extNodes = videoShellNodes(videoLayout(VW, VH, ext), ext)
  const extIds = extNodes.map((n) => n.id)
  assert.ok(extIds.includes('video-external') && extIds.includes('video-external-link'))
  for (const id of ['video-prev', 'video-toggle', 'video-next', 'video-progress', 'video-fullscreen']) {
    assert.equal(extIds.includes(id), false, `external 不应有 ${id}`)
  }
  const emp = makeState({ phase: 'empty' })
  const empNodes = videoShellNodes(videoLayout(VW, VH, emp), emp)
  const empIds = empNodes.map((n) => n.id)
  assert.ok(empIds.includes('video-empty'))
  assert.equal(empNodes.find((n) => n.id === 'video-empty').role, 'alert')
  assert.equal(empNodes.find((n) => n.id === 'video-empty').name, '没有可用的视频地址')
  for (const id of ['video-prev', 'video-toggle', 'video-next', 'video-progress', 'video-fullscreen']) {
    assert.equal(empIds.includes(id), false, `empty 不应有 ${id}`)
  }
})

test('语义节点:全相位 id 唯一/name 非空/role 合法/bounds 有', () => {
  for (const phase of ['loading', 'ready', 'error', 'external', 'empty']) {
    const st = makeState({ phase })
    const nodes = videoShellNodes(videoLayout(VW, VH, st), st)
    const ids = nodes.map((n) => n.id)
    assert.equal(new Set(ids).size, ids.length, `${phase} id 应唯一`)
    for (const n of nodes) {
      assert.ok(n.name && n.name.length > 0, `${phase} ${n.id} name 应非空`)
      assert.ok(LEGAL_ROLES.has(n.role), `${phase} ${n.id} role 非法:${n.role}`)
      assert.ok(n.bounds && n.bounds.width > 0 && n.bounds.height > 0, `${phase} ${n.id} bounds 应有`)
    }
  }
})

test('语义节点 bounds 与布局矩形一致', () => {
  const st = makeState()
  const l = videoLayout(VW, VH, st)
  const byId = Object.fromEntries(videoShellNodes(l, st).map((n) => [n.id, n]))
  assert.deepEqual(byId['video-book'].bounds, { x: l.bookName.x, y: l.bookName.y, width: l.bookName.width, height: l.bookName.height })
  assert.deepEqual(byId['video-progress'].bounds, { x: l.progress.x, y: l.progress.y, width: l.progress.width, height: l.progress.height })
  assert.deepEqual(byId['video-fullscreen'].bounds, { x: l.fullscreen.x, y: l.fullscreen.y, width: l.fullscreen.width, height: l.fullscreen.height })
})

// ---------------------------------------------------------------------------
// 9. VideoShell.videoRect()(假 env,不触 DOM)
// ---------------------------------------------------------------------------

test('VideoShell.videoRect():与布局一致,external/empty → null,aspect 变化重排', () => {
  const scene = new V.VideoScene(makeState())
  const rects = []
  const shell = new VideoShell(scene, { onVideoRectChange: (r) => rects.push(r) })
  shell.mount(fakeEnv(VW, VH))
  const st = shell.statePublic()
  assert.deepEqual(shell.videoRect(), videoLayout(VW, VH, st).video, 'videoRect 应与布局 video 矩形一致')
  assert.deepEqual(rects[rects.length - 1], shell.videoRect(), 'mount 应回调 onVideoRectChange')
  // aspect 变化(loadedmetadata 口径)→ 矩形重排并回调。
  shell.setState({ videoAspect: 4 / 3, phase: 'ready' })
  const st2 = shell.statePublic()
  assert.deepEqual(shell.videoRect(), videoLayout(VW, VH, st2).video, 'aspect 变化后 videoRect 应重排')
  assert.notDeepEqual(shell.videoRect(), rects.find((r) => r && r.width === 960 && r.height === 540) ?? null)
  // external/empty → null。
  shell.setState({ phase: 'external' })
  assert.equal(shell.videoRect(), null)
  shell.setState({ phase: 'empty' })
  assert.equal(shell.videoRect(), null)
  // 回 ready → 恢复。
  shell.setState({ phase: 'ready' })
  assert.ok(shell.videoRect() && shell.videoRect().width > 0)
  shell.unmount()
})

test('VideoShell.nodes():与 videoShellNodes 纯函数一致', () => {
  const scene = new V.VideoScene(makeState())
  const shell = new VideoShell(scene)
  shell.mount(fakeEnv(VW, VH))
  const st = shell.statePublic()
  assert.deepEqual(shell.nodes(), videoShellNodes(videoLayout(VW, VH, st), st))
  shell.unmount()
})

// ---------------------------------------------------------------------------
// 10. VideoShell 焦点同步:Tab/pointer 移焦 → scene state focused 透传
//     (statePublic().focused;冒烟/E2E 经控制器 statePublic 读取)
// ---------------------------------------------------------------------------

test('VideoShell:Tab/Shift+Tab 移焦同步到 scene state focused', () => {
  const scene = new V.VideoScene(makeState())
  const shell = new VideoShell(scene)
  shell.mount(fakeEnv(VW, VH))
  assert.equal(shell.statePublic().focused, null, '初始 focused 应为 null')
  const st0 = shell.statePublic()
  const order = videoShellFocusOrder(videoLayout(VW, VH, st0), st0)
  assert.deepEqual(order, ['video-back', 'video-prev', 'video-toggle', 'video-next', 'video-progress', 'video-fullscreen'], 'ready 态焦点顺序(#t216e 返回首位)')
  const tab = (shift = false) => shell.onInput({ type: 'keydown', key: 'Tab', x: 0, y: 0, shiftKey: shift })
  tab()
  assert.equal(shell.statePublic().focused, 'video-back', 'Tab×1 焦点应为首项(返回)并同步到 scene state')
  tab(); tab(); tab()
  assert.equal(shell.statePublic().focused, 'video-next', 'Tab×4 焦点应为 video-next(back→prev→toggle→next)')
  tab(true)
  assert.equal(shell.statePublic().focused, 'video-toggle', 'Shift+Tab 应回退一步')
  shell.unmount()
})

test('VideoShell:pointerdown 命中控件同步焦点;error/external/empty 焦点序随相位', () => {
  const scene = new V.VideoScene(makeState())
  let backs = 0
  const shell = new VideoShell(scene, { onBack: () => (backs += 1) })
  shell.mount(fakeEnv(VW, VH))
  const st = shell.statePublic()
  const nodes = videoShellNodes(videoLayout(VW, VH, st), st)
  const toggle = nodes.find((n) => n.id === 'video-toggle')
  assert.ok(toggle, 'ready 态应有 video-toggle 节点')
  const b = toggle.bounds
  shell.onInput({ type: 'pointerdown', x: b.x + b.width / 2, y: b.y + b.height / 2 })
  assert.equal(shell.statePublic().focused, 'video-toggle', 'pointer 点 video-toggle 应同步焦点')
  // #t216e 返回命中 → onBack + 焦点镜像(video-back focused)
  const backNode = nodes.find((n) => n.id === 'video-back')
  assert.ok(backNode && backNode.bounds, 'ready 态应有 video-back 节点')
  shell.onInput({ type: 'pointerdown', x: backNode.bounds.x + backNode.bounds.width / 2, y: backNode.bounds.y + backNode.bounds.height / 2 })
  assert.equal(backs, 1, 'pointer 点 video-back 应调 onBack')
  assert.equal(shell.statePublic().focused, 'video-back', 'pointer 点 video-back 应同步焦点')
  assert.equal(shell.nodes().find((n) => n.id === 'video-back')?.states?.focused, true, '焦点镜像:video-back 应写 focused')
  // error:焦点序不含控件(仅 open-link,若有)。
  shell.setState({ phase: 'error', errorText: '视频加载失败' })
  const stE = shell.statePublic()
  const orderE = videoShellFocusOrder(videoLayout(VW, VH, stE), stE)
  assert.ok(!orderE.includes('video-toggle') && !orderE.includes('video-progress'), `error 态焦点序不应含控件(实际 ${JSON.stringify(orderE)})`)
  assert.deepEqual(orderE, ['video-back', 'video-link'], 'error 态焦点序=back+link(#t216e 返回常驻)')
  // external:back + external-link;empty:仅 back。
  shell.setState({ phase: 'external' })
  const stX = shell.statePublic()
  const orderX = videoShellFocusOrder(videoLayout(VW, VH, stX), stX)
  assert.deepEqual(orderX, ['video-back', 'video-external-link'], `external 态焦点序应 back+external-link(实际 ${JSON.stringify(orderX)})`)
  shell.setState({ phase: 'empty' })
  const stM = shell.statePublic()
  assert.deepEqual(videoShellFocusOrder(videoLayout(VW, VH, stM), stM), ['video-back'], 'empty 态焦点序应仅 back(#t216e)')
  shell.unmount()
})

test('VideoShell:external/empty 相位直接挂载也回调一次 onVideoRectChange(null)(叠层隐藏)', () => {
  // lastRectSig 初值不得与 rectSig(null)='null' 相撞,否则 external/empty 直接挂载时
  // 首次 syncVideoRect 被签名去重吞掉,控制器收不到 null → <video> 叠层停留在可见态。
  const scene = new V.VideoScene(makeState({ phase: 'external' }))
  const rects = []
  const shell = new VideoShell(scene, { onVideoRectChange: (r) => rects.push(r) })
  shell.mount(fakeEnv(VW, VH))
  assert.deepEqual(rects, [null], 'external 相位挂载应回调一次 onVideoRectChange(null)')
  assert.equal(shell.videoRect(), null)
  shell.unmount()
  const scene2 = new V.VideoScene(makeState({ phase: 'empty' }))
  const rects2 = []
  const shell2 = new VideoShell(scene2, { onVideoRectChange: (r) => rects2.push(r) })
  shell2.mount(fakeEnv(VW, VH))
  assert.deepEqual(rects2, [null], 'empty 相位挂载应回调一次 onVideoRectChange(null)')
  shell2.unmount()
  // ready → external 转移(签名变化路径)不回归:仍恰一次 null 回调。
  const scene3 = new V.VideoScene(makeState())
  const rects3 = []
  const shell3 = new VideoShell(scene3, { onVideoRectChange: (r) => rects3.push(r) })
  shell3.mount(fakeEnv(VW, VH))
  assert.equal(rects3.length, 1, 'ready 挂载应回调一次(非 null)')
  assert.ok(rects3[0], 'ready 挂载回调应为矩形')
  shell3.setState({ phase: 'external' })
  assert.equal(rects3.length, 2, '转 external 应再回调一次')
  assert.equal(rects3[1], null, '转 external 回调应为 null')
  shell3.unmount()
})

// ---------------------------------------------------------------------------
// 11. #t216c-fix 状态条与视频避让几何(复核 blocking:状态条曾被不透明 <video> 叠层遮盖)
//     口径:壳层 relayoutStatus = 状态行(topInset=信息头底+8)→ videoStatusInset(状态行底缘)
//     → videoLayout(w,h,state,inset)(视频 availTop 下移/缩小)。无状态行 inset=0,旧布局逐字不变。
// ---------------------------------------------------------------------------

const FALLBACK_TEXT = '本地文件已失效，请重新下载后阅读本章内容'
const LONG_TEXT = '本地文件已失效，请重新下载后阅读本章内容后再继续阅读当前章节的正文内容'
const fallbackSpec = () => ({ tone: 'notice', text: FALLBACK_TEXT, action: { label: '重下本章' } })

/** 壳层 relayoutStatus 算法复刻(测试同口径):状态行 → 避让 inset → 最终布局。 */
function shellAvoidLayout(vw, vh, state, specs) {
  const base = videoLayout(vw, vh, state)
  const head = base.bookName
  // #t216e 顶条返回钮比信息头高(44 > HEAD_H 32):状态行顶缘取两者下缘的更大者 + 8(与壳层同口径)。
  const backBottom = base.back ? base.back.y + base.back.height : 0
  const topInset = Math.max(head ? head.y + head.height : 0, backBottom) + 8
  const rows = readerStatusRows(vw, vh, { top: topInset, bottom: 0, left: 0, right: 0 }, specs)
  const statusBottom = rows.length > 0 ? Math.max(...rows.map((r) => r.banner.y + r.banner.height)) : 0
  const inset = videoStatusInset(statusBottom)
  return { base, rows, inset, statusBottom, layout: videoLayout(vw, vh, state, inset) }
}

test('#t216c-fix:无状态行 → 旧布局逐字不变(videoStatusInset 边界 + 第4参 0 ≡ 缺省)', () => {
  assert.equal(videoStatusInset(0), 0)
  assert.equal(videoStatusInset(-5), 0)
  assert.equal(videoStatusInset(VIDEO_AVAIL_TOP - 20), 0, '状态区未超默认 availTop → 0(视频本就在其下)')
  const i60 = videoStatusInset(VIDEO_AVAIL_TOP)
  assert.ok(i60 > 0, '恰在 availTop → 仍下推一个间距(视频不得贴状态条)')
  assert.equal(videoStatusInset(VIDEO_AVAIL_TOP + 1), i60 + 1, 'inset 随状态行底缘线性增长')
  assert.equal(videoStatusInset(108), 108 + i60 - VIDEO_AVAIL_TOP)
  for (const [vw, vh, st] of [
    [1280, 700, makeState()],
    [1280, 800, makeState({ videoAspect: 4 / 3 })],
    [390, 844, makeState()],
    [1280, 700, makeState({ phase: 'loading' })],
    [1280, 700, makeState({ phase: 'error' })],
    [1280, 700, makeState({ phase: 'external' })],
    [1280, 700, makeState({ phase: 'empty' })],
  ]) {
    assert.deepEqual(videoLayout(vw, vh, st, 0), videoLayout(vw, vh, st), `${vw}x${vh} ${st.phase}: 第4参 0 应与旧调用逐字一致`)
    assert.deepEqual(videoLayout(vw, vh, st, videoStatusInset(0)), videoLayout(vw, vh, st), `${vw}x${vh} ${st.phase}: inset 0 应逐字一致`)
  }
})

test('#t216c-fix:状态行与视频不相交(7 组视口/相位:1 行/2 行 + 动作按钮)', () => {
  const cases = [
    { vw: 1280, vh: 700, aspect: 16 / 9, phase: 'ready', two: false }, // 复核实算:旧布局重叠 100%
    { vw: 1280, vh: 720, aspect: 16 / 9, phase: 'ready', two: true }, // 默认视口,2 行
    { vw: 1280, vh: 800, aspect: 4 / 3, phase: 'ready', two: false }, // E2E 视口/4:3 内容(旧布局 22.7%)
    { vw: 390, vh: 844, aspect: 16 / 9, phase: 'ready', two: true }, // 窄屏分支,2 行
    { vw: 1280, vh: 700, aspect: 9 / 16, phase: 'ready', two: false }, // 竖屏视频(旧布局 51.8%)
    { vw: 1280, vh: 700, aspect: 16 / 9, phase: 'loading', two: false }, // loading(底部预留含消息槽)
    { vw: 1280, vh: 700, aspect: 16 / 9, phase: 'error', two: true }, // error(视频区保留,2 行)
  ]
  for (const c of cases) {
    const state = makeState({ phase: c.phase, videoAspect: c.aspect })
    const specs = c.two
      ? [{ tone: 'notice', text: LONG_TEXT, action: { label: '重下本章' } }, { tone: 'info', text: '低对比度提示：可调整背景色阅读' }]
      : [fallbackSpec()]
    const { rows, inset, statusBottom, layout } = shellAvoidLayout(c.vw, c.vh, state, specs)
    const tag = `${c.vw}x${c.vh} ${c.phase} aspect=${c.aspect.toFixed(2)} ${c.two ? '2行' : '1行'}`
    assert.ok(rows.length >= 1, `${tag}: 状态行应存在`)
    assert.equal(rows.length, c.two ? 2 : 1, `${tag}: 行数应 ${c.two ? 2 : 1}(实际 ${rows.length})`)
    assert.ok(inset > 0, `${tag}: 有状态行 inset 应 >0(实际 ${inset})`)
    assert.equal(statusBottom, Math.max(...rows.map((r) => r.banner.y + r.banner.height)), `${tag}: statusBottom 口径`)
    for (const row of rows) {
      assert.equal(intersects(row.banner, layout.video), false, `${tag}: 状态行 banner 不应与 video 相交(banner=${JSON.stringify(row.banner)} video=${JSON.stringify(layout.video)})`)
      assert.ok(row.banner.x >= 0 && row.banner.x + row.banner.width <= c.vw + 0.01, `${tag}: banner 水平应在视口内`)
      assert.ok(row.banner.y >= 0 && row.banner.y + row.banner.height <= c.vh + 0.01, `${tag}: banner 垂直应在视口内`)
      if (row.action) {
        assert.ok(row.action.x >= row.banner.x && row.action.x + row.action.width <= row.banner.x + row.banner.width + 0.01, `${tag}: 动作按钮应水平在 banner 内`)
        assert.ok(row.action.y >= row.banner.y && row.action.y + row.action.height <= row.banner.y + row.banner.height + 0.01, `${tag}: 动作按钮应垂直在 banner 内`)
      }
    }
    // 视频区自身不回归:存在、在视口内、状态行之下、不压控件条。
    assert.ok(layout.video && layout.video.width > 0 && layout.video.height > 0, `${tag}: video 矩形应存在且面积>0`)
    assert.ok(layout.video.y >= statusBottom, `${tag}: 视频顶不应高于状态行底(实际 video.y=${layout.video.y} statusBottom=${statusBottom})`)
    assert.ok(layout.video.y + layout.video.height <= layout.controls.y + 0.01, `${tag}: 视频底不应压过控件条`)
    assert.ok(layout.video.x >= 0 && layout.video.x + layout.video.width <= c.vw + 0.01 && layout.video.y >= 0 && layout.video.y + layout.video.height <= c.vh + 0.01, `${tag}: video 矩形应在视口内`)
    // 收敛性:状态行几何只依赖信息头(与 inset 无关)→ 二次重排逐字相同(一次即不动点)。
    const head2 = layout.bookName
    const backBottom2 = layout.back ? layout.back.y + layout.back.height : 0
    const rows2 = readerStatusRows(c.vw, c.vh, { top: Math.max(head2.y + head2.height, backBottom2) + 8, bottom: 0, left: 0, right: 0 }, specs)
    assert.deepEqual(rows2.map((r) => r.banner), rows.map((r) => r.banner), `${tag}: 二次重排状态行几何应相同(收敛)`)
  }
})

test('#t216c-fix:VideoShell 实接线—setStatus 后状态/动作节点与 videoRect 不相交,动作可点激活', () => {
  const scene = new V.VideoScene(makeState())
  const shell = new VideoShell(scene, {})
  shell.mount(fakeEnv(1280, 700))
  let hits = 0
  shell.setStatus({ tone: 'notice', text: FALLBACK_TEXT, action: { label: '重下本章', onActivate: () => (hits += 1) } })
  const byId = Object.fromEntries(shell.nodes().map((n) => [n.id, n]))
  assert.ok(byId['reader-status'] && byId['reader-status'].bounds, '应有 reader-status 节点')
  assert.ok(byId['reader-status-action'] && byId['reader-status-action'].bounds, '应有动作节点')
  assert.equal(byId['reader-status'].role, 'status', 'notice 态应为 status')
  assert.equal(byId['reader-status-action'].role, 'button')
  const v = shell.videoRect()
  assert.ok(v, 'ready 态 videoRect 应存在')
  assert.equal(intersects(byId['reader-status'].bounds, v), false, '状态条 banner 不应与 videoRect 相交')
  assert.equal(intersects(byId['reader-status-action'].bounds, v), false, '动作按钮不应与 videoRect 相交')
  assert.ok(byId['reader-status'].bounds.y + byId['reader-status'].bounds.height <= v.y + 0.01, '状态条应在视频上方')
  assert.ok(byId['reader-status'].bounds.y >= 0 && byId['reader-status'].bounds.y + byId['reader-status'].bounds.height <= 700, '状态条应在视口内')
  // 点动作按钮 → 回调激活(状态条命中优先,不透传场景)。
  const ac = byId['reader-status-action'].bounds
  shell.onInput({ type: 'pointerdown', x: ac.x + ac.width / 2, y: ac.y + ac.height / 2, pointerId: 1, button: 0 })
  assert.equal(hits, 1, '点动作按钮应激活回调')
  // 点视频区中心 → 不激活状态动作(状态条已避开视频矩形)。
  shell.onInput({ type: 'pointerdown', x: v.x + v.width / 2, y: v.y + v.height / 2, pointerId: 1, button: 0 })
  assert.equal(hits, 1, '点视频区不应激活状态动作')
  // 清空状态 → 视频回到旧布局顶(availTop=60 口径,1280×700 16:9 视频撑满)。
  shell.setStatus(null)
  const v0 = shell.videoRect()
  assert.ok(v0 && v0.y <= 60 + 0.01, `清空状态后视频应回旧布局(实际 y=${v0?.y})`)
  shell.unmount()
})

test('#t216c-fix:VideoScene.setStatusInset—场景布局与壳层布局视频矩形同口径(边框对齐叠层)', () => {
  const scene = new V.VideoScene(makeState())
  const shell = new VideoShell(scene, {})
  shell.mount(fakeEnv(1280, 700))
  assert.equal(scene.getLayout().video.y, shell.videoRect().y, '无状态:场景/壳层视频矩形同口径')
  shell.setStatus({ tone: 'notice', text: FALLBACK_TEXT, action: { label: '重下本章' } })
  assert.equal(scene.getLayout().video.y, shell.videoRect().y, '有状态:场景/壳层视频矩形同口径(场景边框与原生叠层对齐)')
  assert.ok(scene.getLayout().video.y > 60, `视频应被状态行下推(旧口径顶 60;实际 ${scene.getLayout().video.y})`)
  shell.unmount()
})

// ---------------------------------------------------------------------------
// #t216e 顶条返回钮 + 焦点镜像(t216d 复核 gap3:返回节点 + 语义焦点镜像)
// ---------------------------------------------------------------------------

test('#t216e video 返回钮:常驻 44×44、顶条左、书名列/标题右移避让、视频/控件不重叠(全相位 × 窄屏)', () => {
  for (const [vw, vh] of [[320, 568], [390, 844], [600, 800], [VW, VH]]) {
    for (const phase of ['loading', 'ready', 'error', 'external', 'empty']) {
      const st = makeState({ phase, errorText: phase === 'error' ? VIDEO_ERROR_PREFIX + 'x' : '' })
      const l = videoLayout(vw, vh, st)
      const tag = `${vw}×${vh} ${phase}`
      assert.ok(l.back, `${tag}: 返回钮矩形应存在(常驻,所有相位)`)
      assert.ok(l.back.width >= 44 && l.back.height >= 44, `${tag}: 命中面应 ≥44(${JSON.stringify(l.back)})`)
      assert.ok(l.back.x >= 0 && l.back.y >= 0 && l.back.x + l.back.width <= vw && l.back.y + l.back.height <= vh, `${tag}: 返回钮应在视口内(窄屏不溢出)`)
      // 顶条左侧:书名列/标题/徽标在其右,两两不重叠
      assert.ok(l.back.x < l.bookName.x, `${tag}: 返回钮应在书名列左侧`)
      for (const k of ['bookName', 'title', 'sourceBadge']) {
        assert.ok(!intersects(l.back, l[k]), `${tag}: 返回钮与 ${k} 重叠`)
      }
      // 视频区/控件条不重叠(返回钮底 60 < 视频 availTop 62;控件在底部)
      for (const k of ['video', 'controls']) {
        if (l[k]) assert.ok(!intersects(l.back, l[k]), `${tag}: 返回钮与 ${k} 重叠`)
      }
    }
  }
})

test('#t216e videoShellNodes:焦点镜像——仅焦点节点写 focused,合并既有 states(disabled/busy/error),不可聚焦节点不写', () => {
  const st = makeState()
  const l = videoLayout(VW, VH, st)
  // 焦点 video-prev → 该节点 focused,其余不带
  const nodes = videoShellNodes(l, st, 'video-prev')
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
  assert.equal(byId['video-prev'].states.focused, true, '焦点节点应写 focused')
  for (const n of nodes) {
    if (n.id !== 'video-prev') assert.ok(!n.states || !n.states.focused, `${n.id} 不应带 focused`)
  }
  // 无焦点 → 全部不带
  for (const n of videoShellNodes(l, st)) assert.ok(!n.states || !n.states.focused, '无焦点时不应有 focused')
  for (const n of videoShellNodes(l, st, null)) assert.ok(!n.states || !n.states.focused, 'null 焦点时不应有 focused')
  // error 态:控件 disabled=true;焦点落在 video-link 时 disabled 节点不被写 focused,link 写 focused
  const stE = makeState({ phase: 'error', errorText: VIDEO_ERROR_PREFIX + 'x' })
  const lE = videoLayout(VW, VH, stE)
  const nE = videoShellNodes(lE, stE, 'video-link')
  assert.equal(nE.find((n) => n.id === 'video-link')?.states?.focused, true, 'error 态焦点链接应 focused')
  assert.equal(nE.find((n) => n.id === 'video-error')?.states?.error, true, '错误节点 error 态保留')
  assert.ok(!nE.find((n) => n.id === 'video-error')?.states?.focused, '非焦点节点不应被写 focused')
  // error 态焦点落在禁用控件(焦点序不含,防御性口径):focused 合并进 disabled,不丢 disabled
  const nE2 = videoShellNodes(lE, stE, 'video-toggle')
  const tg = nE2.find((n) => n.id === 'video-toggle')
  assert.equal(tg?.states?.disabled, true, 'disabled 应保留')
  assert.equal(tg?.states?.focused, true, 'focused 应合并进既有 states')
  // loading 态 busy 节点同口径(busy 保留 + focused 合并)
  const stL = makeState({ phase: 'loading' })
  const lL = videoLayout(VW, VH, stL)
  const load = videoShellNodes(lL, stL, 'video-loading').find((n) => n.id === 'video-loading')
  assert.equal(load?.states?.busy, true, 'busy 应保留')
  assert.equal(load?.states?.focused, true, 'focused 应合并进既有 states')
})

test('#t216e VideoShell:Escape → onBack;onInputPrevent(Escape)=true;Enter 激活返回', () => {
  const scene = new V.VideoScene(makeState())
  let backs = 0
  const shell = new VideoShell(scene, { onBack: () => (backs += 1) })
  shell.mount(fakeEnv(VW, VH))
  assert.equal(shell.onInputPrevent({ type: 'keydown', key: 'Escape' }), true, 'Escape 应 prevent(与 Tab 同列)')
  shell.onInput({ type: 'keydown', key: 'Escape', x: 0, y: 0 })
  assert.equal(backs, 1, 'Escape 应调 onBack')
  // Tab×1 焦点=video-back → Enter 激活
  shell.onInput({ type: 'keydown', key: 'Tab', x: 0, y: 0, shiftKey: false })
  shell.onInput({ type: 'keydown', key: 'Enter', x: 0, y: 0 })
  assert.equal(backs, 2, 'Enter 在 video-back 上应调 onBack')
  // Space 同口径
  shell.onInput({ type: 'keydown', key: ' ', x: 0, y: 0 })
  assert.equal(backs, 3, 'Space 在 video-back 上应调 onBack')
  shell.unmount()
})
