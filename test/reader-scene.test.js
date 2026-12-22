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

// ---------- #t202h-fix 手柄重叠归属 + 不可见簇判定:纯函数单测(新增,不改旧断言) ----------

const { resolveHandleHit, isVisibleCluster } = await import('../dist/test/reader-scene.js')

test('t202h-fix resolveHandleHit:无手柄/盒外 → null;仅单盒内 → 该盒归属(多簇远距零回归)', () => {
  assert.equal(resolveHandleHit(null, 100, 50), null)
  // 多簇宽选区:两盒相距远,不重叠 → 与旧「start 先判」行为完全一致。
  const wide = selectionHandlesFromRects([{ x: 100, y: 50, w: 300, h: 22 }])
  assert.equal(resolveHandleHit(wide, 110, 50), 'start', '仅 start 盒内(左端)')
  assert.equal(resolveHandleHit(wide, 410, 50), 'end', '仅 end 盒内(右端)')
  assert.equal(resolveHandleHit(wide, 250, 50), null, '两盒之间 → null')
  assert.equal(resolveHandleHit(wide, 110, 200), null, '盒外(垂直远离)→ null')
})

test('t202h-fix resolveHandleHit:窄选区(单簇 17px)重叠区——end 中心归 end(旧代码被 start 盒吞掉)', () => {
  // 复现 review-202h-online FAIL K17:单簇「乙」fontSize 17,rect w=17;
  // start 盒中心 (100,50)、end 盒中心 (117,50),两 44×44 盒重叠 27px。
  const narrow = selectionHandlesFromRects([{ x: 100, y: 50, w: 17, h: 22 }])
  assert.deepEqual(narrow.start, { x: 78, y: 28, w: 44, h: 44 })
  assert.deepEqual(narrow.end, { x: 95, y: 28, w: 44, h: 44 })
  // end 手柄视觉圆心 (117,50) 同时落在两盒内:旧实现先判 start → 'start'(bug);
  // 新实现按距离最近 → 距 end 中心 0px → 'end'。
  assert.equal(resolveHandleHit(narrow, 117, 50), 'end', 'end 手柄中心必须可拖 end')
  // 对称:start 手柄视觉圆心 (100,50) 距 start 中心 0px → 'start'。
  assert.equal(resolveHandleHit(narrow, 100, 50), 'start', 'start 手柄中心仍归 start')
  // 仅单盒内的点不受重叠规则影响。
  assert.equal(resolveHandleHit(narrow, 80, 50), 'start', '仅 start 盒内')
  assert.equal(resolveHandleHit(narrow, 135, 50), 'end', '仅 end 盒内')
})

test('t202h-fix resolveHandleHit:重叠区距离最近者胜;差 <0.5px 确定性优先 end', () => {
  const narrow = selectionHandlesFromRects([{ x: 100, y: 50, w: 17, h: 22 }])
  // 中点偏 start 侧 0.5px 以上:start 中心距更近(8.0 < 9.0)→ 'start'。
  assert.equal(resolveHandleHit(narrow, 108, 50), 'start')
  // 中点偏 end 侧:de 更近(8.2 < 8.8)→ 'end'。
  assert.equal(resolveHandleHit(narrow, 108.8, 50), 'end')
  // 精确中点(距离相等)→ 确定性优先 end。
  assert.equal(resolveHandleHit(narrow, 108.5, 50), 'end', '浮点相等 → end')
  // 差 <0.5px 的近 tie(108.4:ds=8.4 de=8.6,虽 start 更近 0.2px)→ 仍确定性 end。
  assert.equal(resolveHandleHit(narrow, 108.4, 50), 'end', '差 <0.5px → end')
  // 垂直方向的重叠区同理:纵向偏移后仍按距离最近归属。
  assert.equal(resolveHandleHit(narrow, 90, 60), 'start', '偏 start 侧下方')
  assert.equal(resolveHandleHit(narrow, 110, 60), 'end', '偏 end 侧下方')
})

test('t202h-fix resolveHandleHit:窄拉丁 i(fontSize 22,簇宽 ~6px)end 中心不被吞(FAIL J)', () => {
  // 拉丁小写 i 簇宽约 6px(探针实测 6.05):两盒重叠 38px,end 中心深在 start 盒内。
  const latin = selectionHandlesFromRects([{ x: 100, y: 50, w: 6.05, h: 22 }])
  assert.equal(resolveHandleHit(latin, 106.05, 50), 'end', 'i 簇 end 手柄中心必须归 end')
  assert.equal(resolveHandleHit(latin, 100, 50), 'start', 'i 簇 start 手柄中心仍归 start')
  // 重叠区内近中点(103.02):ds≈3.02、de≈3.03,差 <0.5px → 确定性 end。
  assert.equal(resolveHandleHit(latin, 103.02, 50), 'end')
  // 明确偏 start 侧(101):ds=1、de=5.05 → start。
  assert.equal(resolveHandleHit(latin, 101, 50), 'start')
})

test('t202h-fix isVisibleCluster:纯空白/零宽格式簇 → false(空格/全角空格/制表/换行/ZWSP/ZWJ/词连接符/BOM/软连字符)', () => {
  assert.equal(isVisibleCluster(' '), false, '半角空格(FAIL I 的 " ")')
  assert.equal(isVisibleCluster('\u3000'), false, '全角空格')
  assert.equal(isVisibleCluster('\t'), false)
  assert.equal(isVisibleCluster('\n'), false)
  assert.equal(isVisibleCluster('  '), false, '多空格簇')
  assert.equal(isVisibleCluster('\u200B'), false, 'ZWSP')
  assert.equal(isVisibleCluster('\u200B\u200C\u200D'), false, '零宽连写')
  assert.equal(isVisibleCluster('\u2060'), false, '词连接符')
  assert.equal(isVisibleCluster('\uFEFF'), false, 'BOM/ZWNBSP')
  assert.equal(isVisibleCluster('\u00AD'), false, '软连字符')
  assert.equal(isVisibleCluster(' \u3000\u200B'), false, '空白+零宽混合仍纯不可见')
  assert.equal(isVisibleCluster(''), false, '空串')
})

test('t202h-fix isVisibleCluster:含可见字形的簇 → true(CJK/拉丁/数字/标点/emoji/ZWJ 组合)', () => {
  assert.equal(isVisibleCluster('甲'), true, 'CJK 单字')
  assert.equal(isVisibleCluster('i'), true, '窄拉丁 i')
  assert.equal(isVisibleCluster('1'), true, '数字')
  assert.equal(isVisibleCluster(','), true, '拉丁逗号')
  assert.equal(isVisibleCluster('。'), true, '全角句号')
  assert.equal(isVisibleCluster('👍'), true, 'emoji')
  assert.equal(isVisibleCluster('👨‍👩‍👧'), true, 'ZWJ 家庭组合 emoji:ZWJ 不可见但含可见基字符,不得误杀')
  assert.equal(isVisibleCluster('👩‍💻'), true, 'ZWJ 职业组合 emoji')
  assert.equal(isVisibleCluster('a '), true, '混合簇(字母+空格):含可见字符即 true,不用 trim 误杀')
  assert.equal(isVisibleCluster('\u200B甲'), true, '零宽前缀+CJK')
  assert.equal(isVisibleCluster('\u2060\na'), true, '词连接符+换行+字母混合')
})

// ---------- findSearchHitRanges(#t203b:逐段命中区间纯函数) ----------
const { findSearchHitRanges } = await import('../dist/test/reader-scene.js')

test('findSearchHitRanges:大小写敏感(关键词不匹配大小写变体)', () => {
  const paras = [{ text: 'Hello world' }, { text: 'hello again' }]
  assert.deepEqual(findSearchHitRanges(paras, 'Hello'), [{ paragraphIndex: 0, start: 0, end: 5 }])
  assert.deepEqual(findSearchHitRanges(paras, 'hello'), [{ paragraphIndex: 1, start: 0, end: 5 }])
  assert.deepEqual(findSearchHitRanges(paras, 'HELLO'), [], '全大写无命中')
  assert.deepEqual(findSearchHitRanges(paras, 'h'), [{ paragraphIndex: 1, start: 0, end: 1 }], '小写 h 只命中全小写段(大小写敏感)')
})

test('findSearchHitRanges:重叠非重叠语义(aa 在 aaa 中只命中 1 个,end 不含)', () => {
  assert.deepEqual(findSearchHitRanges([{ text: 'aaa' }], 'aa'), [{ paragraphIndex: 0, start: 0, end: 2 }])
  assert.deepEqual(findSearchHitRanges([{ text: 'aaaa' }], 'aa'), [
    { paragraphIndex: 0, start: 0, end: 2 },
    { paragraphIndex: 0, start: 2, end: 4 },
  ])
  assert.deepEqual(findSearchHitRanges([{ text: 'abcabc' }], 'abc'), [
    { paragraphIndex: 0, start: 0, end: 3 },
    { paragraphIndex: 0, start: 3, end: 6 },
  ])
})

test('findSearchHitRanges:跨多段命中,paragraphIndex 为绝对段号', () => {
  const paras = [
    { text: '前置段落无命中' },
    { text: '山雨欲来' },
    { text: '无命中' },
    { text: '山径斜阳,青山依旧' },
  ]
  assert.deepEqual(findSearchHitRanges(paras, '山'), [
    { paragraphIndex: 1, start: 0, end: 1 },
    { paragraphIndex: 3, start: 0, end: 1 },
    { paragraphIndex: 3, start: 6, end: 7 },
  ])
  assert.equal(findSearchHitRanges(paras, '山').every((r) => r.paragraphIndex >= 0 && r.paragraphIndex < 4), true)
})

test('findSearchHitRanges:空 query / 纯空白 query → []', () => {
  const paras = [{ text: '甲乙丙' }, { text: '' }]
  assert.deepEqual(findSearchHitRanges(paras, ''), [])
  assert.deepEqual(findSearchHitRanges(paras, '   '), [])
  assert.deepEqual(findSearchHitRanges(paras, '\t\n '), [])
  assert.deepEqual(findSearchHitRanges([], '甲'), [], '空段落数组')
})

test('findSearchHitRanges:引号/中文/标点/全角字符按字面量命中', () => {
  const paras = [{ text: '他说:"山雨欲来风满楼。",然后走了。' }]
  assert.deepEqual(findSearchHitRanges(paras, '"'), [
    { paragraphIndex: 0, start: 3, end: 4 },
    { paragraphIndex: 0, start: 12, end: 13 },
  ], '英文双引号字面命中(前后引号各一)')
  assert.deepEqual(findSearchHitRanges(paras, '。'), [
    { paragraphIndex: 0, start: 11, end: 12 },
    { paragraphIndex: 0, start: 18, end: 19 },
  ], '全角句号逐处命中,end 不含')
  assert.deepEqual(findSearchHitRanges(paras, '山雨欲来'), [{ paragraphIndex: 0, start: 4, end: 8 }])
  assert.deepEqual(findSearchHitRanges([{ text: 'αβγ' }], 'β'), [{ paragraphIndex: 0, start: 1, end: 2 }], '希腊字母')
  assert.deepEqual(findSearchHitRanges([{ text: 'emoji👍end' }], '👍'), [{ paragraphIndex: 0, start: 5, end: 7 }], 'emoji(BMP 外按码元计)')
})

test('findSearchHitRanges:end 不含(end-start === query 长度)', () => {
  const r = findSearchHitRanges([{ text: '关键词在中间' }], '关键词')
  assert.deepEqual(r, [{ paragraphIndex: 0, start: 0, end: 3 }])
  assert.equal(r[0].end - r[0].start, '关键词'.length)
  assert.equal('关键词在中间'.slice(r[0].start, r[0].end), '关键词', '切片精确还原命中词')
})

// ---------- #204a setPinyinMap:拼音表动态更新(未挂载实例,纯状态路径) ----------
// 以下状态路径仅覆盖 pinyinVisible / normalizePinyinMap / 更新与清空不崩;
// 真实 layoutText 布局变化与锚点映射验证见文件末尾「#204a-fix 真实 layoutText」断言,
// 带渲染的真实保锚由 E2E reader-settings-chinese-gpu 验收。
const { ReaderScene, normalizePinyinMap } = await import('../dist/test/reader-scene.js')

/** 未挂载 ReaderScene:setPinyinMap 走 setSettings({pinyinMap}),空章集重排为空操作,Node 下安全。 */
function mkPinyinScene(showPinyin, pinyinMap) {
  return new ReaderScene({
    order: [0],
    startChapter: 0,
    loadChapter: async () => null,
    pinyinMap,
    settings: { showPinyin },
  })
}

test('#204a normalizePinyinMap:null/undefined → {},只保留字符串键值,恒为新对象', () => {
  assert.deepEqual(normalizePinyinMap(null), {})
  assert.deepEqual(normalizePinyinMap(undefined), {})
  const src = { 云: 'yún', 岚: 'lán', bad: 42, alsoBad: null }
  const out = normalizePinyinMap(src)
  assert.deepEqual(out, { 云: 'yún', 岚: 'lán' })
  // 恒为新对象:setSettings 的 Object.is 引用比较才能识别为变化并走保锚重排。
  assert.notEqual(out, src)
  // '__proto__' 键跳过,不污染原型。
  const polluted = normalizePinyinMap(JSON.parse('{"__proto__":{"x":1},"a":"b"}'))
  assert.deepEqual(polluted, { a: 'b' })
  assert.equal({}.x, undefined)
})

test('#204a setPinyinMap:showPinyin 开时 pinyinVisible 为 true;更新/清空 map 不崩', () => {
  const scene = mkPinyinScene(true, { 云: 'yún' })
  assert.equal(scene.statePublic().pinyinVisible, true)
  // 动态更新:归一为新 map(过滤非字符串值),场景不崩、注音态保持。
  scene.setPinyinMap({ 云: 'yún', 岚: 'lán', 山: 'shān', bad: 42 })
  assert.equal(scene.statePublic().pinyinVisible, true)
  // null/undefined 清空 map 不崩;pinyinVisible 仍随 showPinyin(与表空否无关)。
  scene.setPinyinMap(null)
  assert.equal(scene.statePublic().pinyinVisible, true)
  scene.setPinyinMap(undefined)
  assert.equal(scene.statePublic().pinyinVisible, true)
})

test('#204a setPinyinMap:showPinyin 关时 pinyinVisible 恒 false,与 map 存在无关', () => {
  const scene = mkPinyinScene(false, { 云: 'yún' })
  assert.equal(scene.statePublic().pinyinVisible, false)
  scene.setPinyinMap({ 岚: 'lán' })
  assert.equal(scene.statePublic().pinyinVisible, false)
  // 开关翻转即生效(setSettings 路径)。
  scene.setSettings({ showPinyin: true })
  assert.equal(scene.statePublic().pinyinVisible, true)
  scene.setSettings({ showPinyin: false })
  assert.equal(scene.statePublic().pinyinVisible, false)
})

test('#204a setPinyinMap:构造期 pinyinMap 行为不变(options.pinyinMap 直入 settings)', () => {
  const scene = mkPinyinScene(true, { 云: 'yún', 岚: 'lán' })
  scene.setSettings({ showPinyin: false })
  scene.setSettings({ showPinyin: true })
  assert.equal(scene.statePublic().pinyinVisible, true)
})

// ---------- #204a-fix 真实 layoutText:拼音表变化 → 真实布局变化 + 锚点映射(非未挂载空章实例) ----------
// 本节直接调用真实 layoutText(选项与 ReaderScene.baseLayoutOpts() 同口径:
// width/fontSize/lineHeight/paragraphSpacing/pinyinFontSizeRatio/pinyinMap + 确定性 shaper),
// 验证部分拼音表确实改变布局高度/拼音簇/行高,且同锚点在重排前后 anchorYOf 位置变化、
// mapViewportYToAnchor 往返一致——布局若不变(no-op)这些断言必失败。
const { layoutText } = await import('../dist/core/reader/text-layout.js')

const CJK_WIDE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/
const isWide = (ch) => CJK_WIDE.test(ch) || ch.codePointAt(0) >= 0x1f000
/** 确定性 shaper:与 test/text-layout.test.js 同口径(grapheme 切分 + CJK 全宽/半角 0.5)。 */
function makeShaper() {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
  return {
    shape: (text) => Array.from(segmenter.segment(text), (s) => s.segment),
    widthOf: (cluster, fontSize) => {
      let width = 0
      for (const ch of cluster) width += isWide(ch) ? fontSize : fontSize * 0.5
      return width
    },
  }
}

// 夹具:三段正文,首段含 云岚山风;第三段 16 字在 width=320 下折两行,提供真实锚点段。
const PINYIN_FIXTURE_TEXT = '云岚山风。\n山间的风。\n风起于青萍之末，浪成于微澜之间。'
const PINYIN_FIXTURE_BASE = {
  width: 320,
  fontSize: 22,
  lineHeight: 34,
  paragraphSpacing: 14,
  indent: false,
  pinyinFontSizeRatio: 0.42,
  shaper: makeShaper(),
}
// 全表(云岚山风)vs 部分表(仅 云/岚,去 山/风——与 E2E 步骤 3 的 newMap 去掉 山/风 同思路)。
const PINYIN_FIXTURE_MAP_FULL = { 云: 'yún', 岚: 'lán', 山: 'shān', 风: 'fēng' }
const PINYIN_FIXTURE_MAP_PARTIAL = { 云: 'yún', 岚: 'lán' }

function layoutWithMap(map) {
  return layoutText(PINYIN_FIXTURE_TEXT, { ...PINYIN_FIXTURE_BASE, pinyinMap: new Map(Object.entries(map)) })
}

// 拼音带高 = fontSize × pinyinFontSizeRatio × 1.3 = 22 × 0.42 × 1.3 = 12.012(text-layout 实测口径)。
const PINYIN_BAND = PINYIN_FIXTURE_BASE.fontSize * PINYIN_FIXTURE_BASE.pinyinFontSizeRatio * 1.3

function countPinyinClusters(layout) {
  return layout.lines.reduce((sum, l) => sum + l.clusters.filter((c) => c.pinyin).length, 0)
}

/** 镜像 ReaderScene.rebuildAnchorGeoms:layout → 锚点几何(章内局部坐标,firstOffset=首个非空白簇)。 */
function chaptersFromLayout(layout) {
  const paragraphs = []
  for (const p of layout.paragraphs) {
    if (p.index < 0) continue
    const lines = []
    for (let li = p.firstLineIndex; li <= p.lastLineIndex; li++) {
      const line = layout.lines[li]
      if (!line || line.blank) continue
      let firstOffset = 0
      for (const cl of line.clusters) {
        if (cl.text.trim() !== '') { firstOffset = cl.offset - p.start; break }
      }
      lines.push({ top: line.top, bottom: line.top + line.height, firstOffset })
    }
    paragraphs.push({ paragraphIndex: p.index, firstOffset: 0, lastOffset: p.end - p.start, lines })
  }
  return [{ index: 0, blockTop: 0, titleBottom: 0, contentBottom: layout.height, paragraphs }]
}

test('#204a-fix 真实 layoutText:部分拼音表 → 真实布局高度/拼音簇/行高变化(no-op 必失败)', () => {
  const layoutFull = layoutWithMap(PINYIN_FIXTURE_MAP_FULL)
  const layoutPartial = layoutWithMap(PINYIN_FIXTURE_MAP_PARTIAL)
  const layoutHeightWithPinyinFull = layoutFull.height
  const layoutHeightWithPinyin = layoutPartial.height
  // ① 数值变化:全表高于部分表(setPinyinMap 若为 no-op 则两者相等,本断言失败)。
  assert.ok(layoutHeightWithPinyinFull > layoutHeightWithPinyin,
    `全表高度 ${layoutHeightWithPinyinFull} 应大于部分表高度 ${layoutHeightWithPinyin}`)
  // ② 变化量恰为两条失去注音带的行(第二段「山间的风。」行、第三段首行):2 × 带高。
  assert.ok(Math.abs((layoutHeightWithPinyinFull - layoutHeightWithPinyin) - 2 * PINYIN_BAND) < 1e-9,
    `高度差应为 2 × ${PINYIN_BAND}`)
  // ③ 拼音簇数:全表 7 簇(首段 云岚山风 4 + 第二段 山/风 2 + 第三段 风 1),部分表仅 云/岚 共 2 簇。
  assert.equal(countPinyinClusters(layoutFull), 7)
  assert.equal(countPinyinClusters(layoutPartial), 2)
  // ④ 行高:第二段行在全表带注音带(lineHeight + 带高),部分表无注音带(纯 lineHeight)。
  const lineFull = layoutFull.lines[1]
  const linePartial = layoutPartial.lines[1]
  assert.equal(lineFull.text, '山间的风。')
  assert.equal(lineFull.hasPinyin, true)
  assert.ok(Math.abs(lineFull.height - (34 + PINYIN_BAND)) < 1e-9)
  assert.equal(linePartial.hasPinyin, false)
  assert.equal(linePartial.height, 34)
  // ⑤ 单字簇:山 在全表有拼音 'shān'、部分表为 null;云 两边都保持 'yún'。
  const clusterBy = (layout, ch) => layout.lines.flatMap((l) => l.clusters).find((c) => c.text === ch)
  assert.equal(clusterBy(layoutFull, '山').pinyin.text, 'shān')
  assert.equal(clusterBy(layoutPartial, '山').pinyin, null)
  assert.equal(clusterBy(layoutFull, '云').pinyin.text, 'yún')
  assert.equal(clusterBy(layoutPartial, '云').pinyin.text, 'yún')
})

test('#204a-fix 真实 layoutText:重排前后锚点——anchorYOf 位置变化 + mapViewportYToAnchor 往返(no-op 必失败)', () => {
  const layoutFull = layoutWithMap(PINYIN_FIXTURE_MAP_FULL)
  const layoutPartial = layoutWithMap(PINYIN_FIXTURE_MAP_PARTIAL)
  const chsFull = chaptersFromLayout(layoutFull)
  const chsPartial = chaptersFromLayout(layoutPartial)
  // 同锚点:第三段段首(同段、同 charOffset,重排前后保持)。
  const anchor = { chapterIndex: 0, paragraphIndex: 2, charOffset: 0 }
  const yFull = anchorYOf(chsFull, anchor)
  const yPartial = anchorYOf(chsPartial, anchor)
  // ① 锚点行位置真实移动:部分表使上方两条注音行失去注音带,锚点下移恰一个带高(no-op 则相等,失败)。
  assert.ok(yFull > yPartial, `锚点位置应随布局变化:${yFull} vs ${yPartial}`)
  assert.ok(Math.abs((yFull - yPartial) - PINYIN_BAND) < 1e-9, '锚点位移 = 1 个带高(第二段失去注音带)')
  // ② 几何自洽:anchorYOf 返回值 = 真实布局中锚点行的 top。
  assert.equal(yFull, layoutFull.lines[2].top)
  assert.equal(yPartial, layoutPartial.lines[2].top)
  // ③ 往返一致:视口 y → 锚点,在两种布局下都还原出原锚点。
  assert.deepEqual(mapViewportYToAnchor(chsFull, yFull), anchor)
  assert.deepEqual(mapViewportYToAnchor(chsPartial, yPartial), anchor)
  // ④ 逻辑保锚:锚点行的字符区间(start/end)重排前后相同——动的是几何,不是逻辑位置。
  assert.equal(layoutFull.lines[2].start, layoutPartial.lines[2].start)
  assert.equal(layoutFull.lines[2].end, layoutPartial.lines[2].end)
  // ⑤ 行盒规则:段中锚点(charOffset 1)往返后落在该行行首 firstOffset(真实几何验证)。
  const midAnchor = { chapterIndex: 0, paragraphIndex: 1, charOffset: 1 }
  const yMidFull = anchorYOf(chsFull, midAnchor)
  const yMidPartial = anchorYOf(chsPartial, midAnchor)
  assert.equal(yMidFull, layoutFull.lines[1].top)
  assert.equal(yMidPartial, layoutPartial.lines[1].top)
  assert.deepEqual(mapViewportYToAnchor(chsFull, yMidFull), { chapterIndex: 0, paragraphIndex: 1, charOffset: 0 })
  assert.deepEqual(mapViewportYToAnchor(chsPartial, yMidPartial), { chapterIndex: 0, paragraphIndex: 1, charOffset: 0 })
})
