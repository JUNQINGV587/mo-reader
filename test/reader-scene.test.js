import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 阅读场景纯函数(#200a):章间留白、插入/裁章的滚动补偿、内容坐标→锚点映射。
 *
 * 这些函数不依赖 DOM/WebGL,是「锚点与重排保位」「章界无缝」验收的算术核心:
 * - interChapterGapPx:章间留白随视口高伸缩,任何视口下都 >0 且 ≤25% 视口高;
 * - compensateScrollTop:前插/尾插/裁章后 scrollTop 的补偿量(保位 = 锚点视口位置不变);
 * - mapViewportYToAnchor / anchorYOf:往返一致,且对内容坐标单调不减。
 *
 * 注意:AnchorLineGeom 的 top/bottom 是「章内局部坐标」(相对章 blockTop),
 * mapViewportYToAnchor 接收的是内容坐标 y,内部先减 blockTop 再比较。
 */
const {
  interChapterGapPx,
  compensateScrollTop,
  anchorYOf,
  mapViewportYToAnchor,
} = await import('../dist/test/reader-scene.js')

// ---------- interChapterGapPx ----------

test('interChapterGapPx: 常规视口 800 → 120px', () => {
  assert.equal(interChapterGapPx(800), 120)
})

test('interChapterGapPx: 任意视口高都 >0 且 ≤25% 视口高', () => {
  for (const vh of [100, 200, 320, 480, 600, 800, 900, 1200, 1600, 2000]) {
    const gap = interChapterGapPx(vh)
    assert.ok(gap > 0, `vh=${vh} 留白应 >0(实际 ${gap})`)
    assert.ok(gap <= 0.25 * vh, `vh=${vh} 留白 ${gap} 应 ≤25% 视口高 ${0.25 * vh}`)
  }
})

test('interChapterGapPx: 极端值收敛(小视口下限 24,大视口上限 160,非法输入回退 24)', () => {
  assert.equal(interChapterGapPx(2000), 160)
  assert.equal(interChapterGapPx(100), 24)
  assert.equal(interChapterGapPx(0), 24)
  assert.equal(interChapterGapPx(-50), 24)
})

// ---------- compensateScrollTop ----------

test('compensateScrollTop: 前插一章,scrollTop 增加插入高度 H0', () => {
  // 锚点原在内容 y=44,前插后移到 y=3488(H0=3444);scrollTop 0 → 3444
  assert.equal(compensateScrollTop(0, 44, 3488, 5000), 3444)
})

test('compensateScrollTop: 尾插一章(锚点位置不变),scrollTop 不动', () => {
  assert.equal(compensateScrollTop(100, 500, 500, 5000), 100)
})

test('compensateScrollTop: 裁掉上方一章,scrollTop 减少被裁高度', () => {
  // 裁章后锚点从 y=3488 移回 y=44;scrollTop 5968 → 2524
  assert.equal(compensateScrollTop(5968, 3488, 44, 5000), 2524)
})

test('compensateScrollTop: 补偿越界时钳制在 [0, maxTop]', () => {
  assert.equal(compensateScrollTop(0, 100, 50, 1000), 0)
  assert.equal(compensateScrollTop(4900, 100, 600, 5000), 5000)
})

// ---------- 合成几何:mapViewportYToAnchor / anchorYOf ----------
// 两章:chA(blockTop 0,标题 0..40,正文到 200),章间留白 120,chB(blockTop 320)。
// 行盒 top/bottom 为章内局部坐标(相对各章 blockTop)。

function syntheticChapters() {
  return [
    {
      index: 0, blockTop: 0, titleBottom: 40, contentBottom: 200,
      paragraphs: [
        { paragraphIndex: 0, firstOffset: 0, lastOffset: 20, lines: [
          { top: 40, bottom: 88, firstOffset: 0 },
          { top: 88, bottom: 136, firstOffset: 12 },
        ] },
        { paragraphIndex: 1, firstOffset: 0, lastOffset: 20, lines: [
          { top: 150, bottom: 198, firstOffset: 0 },
        ] },
      ],
    },
    {
      index: 1, blockTop: 320, titleBottom: 360, contentBottom: 500,
      paragraphs: [
        { paragraphIndex: 0, firstOffset: 0, lastOffset: 20, lines: [
          { top: 40, bottom: 88, firstOffset: 0 },
          { top: 88, bottom: 136, firstOffset: 12 },
        ] },
        { paragraphIndex: 1, firstOffset: 0, lastOffset: 20, lines: [
          { top: 150, bottom: 198, firstOffset: 0 },
        ] },
      ],
    },
  ]
}

test('mapViewportYToAnchor: 行盒内 → 该行行首偏移', () => {
  const chs = syntheticChapters()
  // chA 段 0 行 1(top 40..88,firstOffset 0)
  assert.deepEqual(mapViewportYToAnchor(chs, 60), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  // chA 段 0 行 2(top 88..136,firstOffset 12)
  assert.deepEqual(mapViewportYToAnchor(chs, 100), { chapterIndex: 0, paragraphIndex: 0, charOffset: 12 })
  // chB 行盒是局部坐标:内容 y=380 → 局部 60 → 行 1
  assert.deepEqual(mapViewportYToAnchor(chs, 380), { chapterIndex: 1, paragraphIndex: 0, charOffset: 0 })
})

test('mapViewportYToAnchor: 标题区/章前/章间留白 → 该章(下一章)首段段首', () => {
  const chs = syntheticChapters()
  // chA 标题区(0..40)→ 首段段首
  assert.deepEqual(mapViewportYToAnchor(chs, 10), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  // 首章前(y < blockTop)→ 首段段首
  assert.deepEqual(mapViewportYToAnchor(chs, -5), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  // 章间留白(200..320)→ 下一章首段段首
  assert.deepEqual(mapViewportYToAnchor(chs, 250), { chapterIndex: 1, paragraphIndex: 0, charOffset: 0 })
})

test('mapViewportYToAnchor: 段间空隙 → 下一段段首', () => {
  const chs = syntheticChapters()
  // chA 段 0 尾(136)与段 1 首(150)之间
  assert.deepEqual(mapViewportYToAnchor(chs, 143), { chapterIndex: 0, paragraphIndex: 1, charOffset: 0 })
})

test('mapViewportYToAnchor: 超出全部内容 → 末章末段段尾', () => {
  const chs = syntheticChapters()
  assert.deepEqual(mapViewportYToAnchor(chs, 600), { chapterIndex: 1, paragraphIndex: 1, charOffset: 20 })
})

test('anchorYOf ↔ mapViewportYToAnchor: 行首锚点往返一致', () => {
  const chs = syntheticChapters()
  for (const ch of chs) {
    for (const pg of ch.paragraphs) {
      for (const ln of pg.lines) {
        const anchor = { chapterIndex: ch.index, paragraphIndex: pg.paragraphIndex, charOffset: ln.firstOffset }
        const y = anchorYOf(chs, anchor)
        assert.equal(y, ch.blockTop + ln.top, `anchorYOf(${JSON.stringify(anchor)}) 应为 ${ch.blockTop + ln.top}(实际 ${y})`)
        assert.deepEqual(mapViewportYToAnchor(chs, y), anchor, `y=${y} 应映射回 ${JSON.stringify(anchor)}`)
      }
    }
  }
})

test('anchorYOf: 段中字符位 → 所在行行顶(按 firstOffset ≤ charOffset 取最后一行)', () => {
  const chs = syntheticChapters()
  // chA 段 0 charOffset=5 落在行 1(40..88)→ 行顶 40;charOffset=12 起移行 2(88..136)→ 行顶 88
  assert.equal(anchorYOf(chs, { chapterIndex: 0, paragraphIndex: 0, charOffset: 5 }), 40)
  assert.equal(anchorYOf(chs, { chapterIndex: 0, paragraphIndex: 0, charOffset: 12 }), 88)
  // 越界字符位钳到段尾所在行
  assert.equal(anchorYOf(chs, { chapterIndex: 0, paragraphIndex: 0, charOffset: 99 }), 88)
})

// ---------- 扩窗/裁章补偿场景:锚点视口位置不变 ----------

test('扩窗补偿:上方扩入 N 段后,锚点视口位置不变', () => {
  // 锚点 = 段 1 行首,原内容 y=48;上方扩入 10 段×48px=480 → yAfter=528;scrollTop 48 → 528;新视口 y = 0
  const yBefore = 48
  const yAfter = 528
  const scrollTopBefore = 48
  const scrollTopAfter = compensateScrollTop(scrollTopBefore, yBefore, yAfter, 100000)
  assert.equal(scrollTopAfter, 528)
  assert.equal(yAfter - scrollTopAfter, 0, '锚点视口位置应保持 0')
})

test('裁章补偿:裁掉上方章后,锚点视口位置不变', () => {
  // 裁掉章 0(高 3444 含留白):锚点 yBefore=3488 → yAfter=44;scrollTop 3488 → 44
  const scrollTopAfter = compensateScrollTop(3488, 3488, 44, 100000)
  assert.equal(scrollTopAfter, 44)
  assert.equal(44 - scrollTopAfter, 0, '锚点视口位置应保持 0')
})

// ---------- 单调性 ----------

test('mapViewportYToAnchor: 对内容坐标单调不减(章,段,偏移 字典序)', () => {
  const chs = syntheticChapters()
  const key = (a) => (a ? a.chapterIndex * 1000 + a.paragraphIndex * 100 + a.charOffset : -1)
  let prev = -1
  for (let y = -10; y <= 520; y += 7) {
    const k = key(mapViewportYToAnchor(chs, y))
    assert.ok(k >= prev, `y=${y} 处锚点键 ${k} 小于前一点 ${prev}(单调性破坏)`)
    prev = k
  }
})

// ---------- #t202h 触屏选区与选区手柄:纯函数单测(新增,不改旧断言) ----------

const {
  resolveLongPressSelection,
  isClusterHit,
  selectionHandleCorners,
  selectionHandleHitBox,
  selectionHandlesFromRects,
} = await import('../dist/test/reader-scene.js')

test('t202h resolveLongPressSelection:触屏 500ms 边界(499 none / 500 longpress / 501 longpress)', () => {
  assert.equal(resolveLongPressSelection('touch', 499, 0), 'none')
  assert.equal(resolveLongPressSelection('touch', 500, 0), 'longpress')
  assert.equal(resolveLongPressSelection('touch', 501, 0), 'longpress')
})

test('t202h resolveLongPressSelection:位移 10px 边界(9 longpress / 10 none / 11 none)', () => {
  assert.equal(resolveLongPressSelection('touch', 600, 9), 'longpress')
  assert.equal(resolveLongPressSelection('touch', 600, 10), 'none')
  assert.equal(resolveLongPressSelection('touch', 600, 11), 'none')
})

test('t202h resolveLongPressSelection:pen 与鼠标/空 pointerType(仅 touch/pen 可长按)', () => {
  assert.equal(resolveLongPressSelection('pen', 600, 3), 'longpress')
  assert.equal(resolveLongPressSelection('mouse', 5000, 0), 'none')
  assert.equal(resolveLongPressSelection(undefined, 5000, 0), 'none')
  assert.equal(resolveLongPressSelection(null, 5000, 0), 'none')
})

test('t202h resolveLongPressSelection:非法时长/位移(NaN)→ none', () => {
  assert.equal(resolveLongPressSelection('touch', NaN, 0), 'none')
  assert.equal(resolveLongPressSelection('touch', 600, NaN), 'none')
})

test('t202h isClusterHit:严格簇命中 true;标题行/行首尾兜底/null → false(空白不选)', () => {
  assert.equal(isClusterHit({ lineIndex: 0, clusterIndex: 3, offset: 12, fallback: false }), true)
  assert.equal(isClusterHit({ lineIndex: 0, clusterIndex: -1, offset: 0, fallback: true }), false)
  assert.equal(isClusterHit({ lineIndex: 0, clusterIndex: -1, offset: 48, fallback: true }), false)
  assert.equal(isClusterHit({ lineIndex: 0, clusterIndex: 2, offset: -1, fallback: false }), false)
  assert.equal(isClusterHit(null), false)
})

test('t202h selectionHandleCorners:start=首矩形左上角,end=末矩形右上角', () => {
  const corners = selectionHandleCorners(
    { x: 10, y: 20, w: 100, h: 34 },
    { x: 30, y: 60, w: 50, h: 34 },
  )
  assert.deepEqual(corners.start, { x: 10, y: 20 })
  assert.deepEqual(corners.end, { x: 80, y: 60 })
})

test('t202h selectionHandleHitBox:以角点锚为中心 44×44(≥44 命中区)', () => {
  const box = selectionHandleHitBox(100, 50)
  assert.deepEqual(box, { x: 78, y: 28, w: 44, h: 44 })
  assert.ok(box.w >= 44 && box.h >= 44, '命中盒应 ≥44×44')
})

test('t202h selectionHandlesFromRects:空选区/不可见 → null(无手柄);非空 → start/end 两盒', () => {
  assert.equal(selectionHandlesFromRects(null), null)
  assert.equal(selectionHandlesFromRects([]), null)
  const one = selectionHandlesFromRects([{ x: 10, y: 20, w: 100, h: 34 }])
  assert.ok(one, '单个矩形也应给出两枚手柄(首行首/尾)')
  assert.deepEqual(one.start, { x: -12, y: -2, w: 44, h: 44 })
  assert.deepEqual(one.end, { x: 88, y: -2, w: 44, h: 44 })
  const two = selectionHandlesFromRects(
    [
      { x: 10, y: 20, w: 100, h: 34 },
      { x: 30, y: 60, w: 50, h: 34 },
    ],
  )
  assert.deepEqual(two.start, { x: -12, y: -2, w: 44, h: 44 })
  assert.deepEqual(two.end, { x: 58, y: 38, w: 44, h: 44 })
})