import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 手机/平板底栏与中央点按（#182）：只测纯逻辑。
 * 断点、点按判定、百分比格式化、目录落点锚点与顶栏标题。
 */
const {
  READER_BAR_BREAKPOINT,
  chapterShortLabel,
  chapterStartAnchor,
  clampBookPercent,
  formatBookPercent,
  isBarToggleTap,
  readerBarTitle,
  usesReaderBarChrome,
  usesReaderRailChrome,
  fullscreenToggleState,
  isNightTheme,
  nextNightTheme,
} = await import('../dist/core/reader/reader-bar.js')

test('断点与票面一致：精确指针 1024 宽起走电脑工具条', () => {
  assert.equal(READER_BAR_BREAKPOINT, 1024)
})

test('触屏或窄屏走底栏，宽屏精确指针留给电脑工具条', () => {
  assert.equal(usesReaderBarChrome({ coarsePointer: true, viewportWidth: 1440 }), true, '触屏大屏仍用底栏')
  assert.equal(usesReaderBarChrome({ coarsePointer: true, viewportWidth: 390 }), true)
  assert.equal(usesReaderBarChrome({ coarsePointer: false, viewportWidth: 390 }), true, '窄屏用底栏')
  assert.equal(usesReaderBarChrome({ coarsePointer: false, viewportWidth: 1023 }), true)
  assert.equal(usesReaderBarChrome({ coarsePointer: false, viewportWidth: 1024 }), false, '1024 起交电脑工具条')
  assert.equal(usesReaderBarChrome({ coarsePointer: false, viewportWidth: 1440 }), false)
  assert.equal(usesReaderBarChrome({ coarsePointer: false, viewportWidth: 0 }), true, '还没量到宽度按窄屏处理')
})

test('只有正文正中间呼出/收起，其余位置无动作', () => {
  assert.equal(isBarToggleTap(0.5, 0.5), true)
  assert.equal(isBarToggleTap(1 / 3, 1 / 3), true, '中间格左上角')
  assert.equal(isBarToggleTap(0.6, 0.6), true)
  assert.equal(isBarToggleTap(1 / 3 - 0.001, 0.5), false, '左中格不算')
  assert.equal(isBarToggleTap(2 / 3, 0.5), false, '右中格不算')
  assert.equal(isBarToggleTap(0.5, 1 / 3 - 0.001), false, '上中格不算')
  assert.equal(isBarToggleTap(0.5, 2 / 3), false, '下中格不算')
  assert.equal(isBarToggleTap(0.1, 0.1), false)
  assert.equal(isBarToggleTap(0.9, 0.9), false)
})

test('全书百分比夹到 0~100 并四舍五入', () => {
  assert.equal(clampBookPercent(0), 0)
  assert.equal(clampBookPercent(-12), 0)
  assert.equal(clampBookPercent(62.4), 62)
  assert.equal(clampBookPercent(62.5), 63)
  assert.equal(clampBookPercent(100), 100)
  assert.equal(clampBookPercent(140), 100)
  assert.equal(clampBookPercent(Number.NaN), 0)
  assert.equal(clampBookPercent(Number.POSITIVE_INFINITY), 100)
})

test('底栏百分比只显示整数', () => {
  assert.equal(formatBookPercent(0), '0%')
  assert.equal(formatBookPercent(62.4), '62%')
  assert.equal(formatBookPercent(62.5), '63%')
  assert.equal(formatBookPercent(100), '100%')
  assert.equal(formatBookPercent(-3), '0%')
  assert.equal(formatBookPercent(120), '100%')
  assert.equal(formatBookPercent(Number.NaN), '0%')
})

test('目录选章落在该章第一段', () => {
  assert.deepEqual(chapterStartAnchor(4), { chapterIndex: 4, paragraphIndex: 0, charOffset: 0 })
  assert.deepEqual(chapterStartAnchor(0), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  assert.deepEqual(chapterStartAnchor(-2), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  assert.deepEqual(chapterStartAnchor(Number.NaN), { chapterIndex: 0, paragraphIndex: 0, charOffset: 0 })
  assert.deepEqual(chapterStartAnchor(3.7), { chapterIndex: 3, paragraphIndex: 0, charOffset: 0 })
})

test('顶栏章名优先取「第 X 章」，没有就退回标题或章号', () => {
  assert.equal(chapterShortLabel('第13章 夜行', 12), '第 13 章')
  assert.equal(chapterShortLabel('第 13 章 夜行', 12), '第 13 章')
  assert.equal(chapterShortLabel('第十三章 夜行', 12), '第十三章')
  assert.equal(chapterShortLabel('序章', 0), '序章')
  assert.equal(chapterShortLabel('', 5), '第 6 章')
  assert.equal(chapterShortLabel('   ', 2), '第 3 章')
})

test('顶栏拼成「书名 · 第 X 章」', () => {
  assert.equal(readerBarTitle('夜行', '第13章 夜行', 12), '夜行 · 第 13 章')
  assert.equal(readerBarTitle('夜行', '第十三章 夜行', 12), '夜行 · 第十三章')
  assert.equal(readerBarTitle('', '第十三章', 12), '第十三章', '没有书名只留章名')
  assert.equal(readerBarTitle('夜行', '', 5), '夜行 · 第 6 章')
})

/**
 * 电脑右侧工具条（#183）：媒体组合、全屏状态与夜间切换都走纯函数。
 */
test('宽屏精确指针走电脑工具条，窄屏或触屏不算', () => {
  assert.equal(usesReaderRailChrome({ coarsePointer: false, viewportWidth: 1024 }), true, '1024 起是电脑')
  assert.equal(usesReaderRailChrome({ coarsePointer: false, viewportWidth: 1280 }), true)
  assert.equal(usesReaderRailChrome({ coarsePointer: false, viewportWidth: 1023 }), false, '窄屏回底栏')
  assert.equal(usesReaderRailChrome({ coarsePointer: false, viewportWidth: 0 }), false)
  assert.equal(usesReaderRailChrome({ coarsePointer: true, viewportWidth: 1440 }), false, '触屏大屏仍回底栏')
  for (const viewportWidth of [390, 768, 1023, 1024, 1280, 1440]) {
    for (const coarsePointer of [true, false]) {
      assert.notEqual(
        usesReaderRailChrome({ coarsePointer, viewportWidth }),
        usesReaderBarChrome({ coarsePointer, viewportWidth }),
        `两种元件在 ${viewportWidth}/${coarsePointer ? '触屏' : '精确'} 下互斥且必有其一`,
      )
    }
  }
})

test('全屏按钮给出进入/退出动作与文案，状态只认 fullscreenElement', () => {
  assert.deepEqual(fullscreenToggleState(null), { active: false, action: 'enter', label: '全屏' })
  assert.deepEqual(fullscreenToggleState(undefined), { active: false, action: 'enter', label: '全屏' })
  const element = { tagName: 'HTML' }
  assert.deepEqual(fullscreenToggleState(element), { active: true, action: 'exit', label: '退出全屏' })
})

test('夜间切换复用现有主题设置：进夜间用夜间主题，退出回上一主题', () => {
  assert.equal(isNightTheme('dark', 'dark'), true)
  assert.equal(isNightTheme('light', 'dark'), false)
  assert.equal(isNightTheme('', 'dark'), false, '空主题不算夜间')
  assert.equal(isNightTheme('night-custom', 'night-custom'), true, '自定义夜间主题也算')
  assert.equal(isNightTheme('light', ''), false, '夜间主题缺省按 dark，light 不算')

  assert.equal(nextNightTheme('light', 'dark', 'sepia'), 'dark', '白天进夜间')
  assert.equal(nextNightTheme('sepia', 'dark', 'light'), 'dark')
  assert.equal(nextNightTheme('dark', 'dark', 'sepia'), 'sepia', '夜间退回上一主题')
  assert.equal(nextNightTheme('dark', 'dark', ''), 'light', '没有上一主题就回纸白')
  assert.equal(nextNightTheme('dark', 'dark', 'dark'), 'light', '上一主题也是夜间时回纸白，不能原地打转')
  assert.equal(nextNightTheme('theme-abc', 'night-custom', 'light'), 'night-custom', '自定义主题也能进夜间')
  assert.equal(nextNightTheme('night-custom', 'night-custom', 'theme-abc'), 'theme-abc')
  assert.equal(nextNightTheme('light', '', 'light'), 'dark', '夜间主题缺省用 dark')
  assert.equal(nextNightTheme('dark', '  ', 'sepia'), 'sepia', '空白夜间主题也按 dark 处理')
})
