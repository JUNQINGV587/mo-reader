import assert from 'node:assert/strict'
import test from 'node:test'

/**
 * 阅读设置底座（#124）：默认值、校验、全局与每书覆盖合并、预设补丁。
 * 只测纯模块的对外行为，不碰存储与界面。
 */
const {
  defaultReaderSettings,
  normalizeReaderSettings,
  normalizeReaderSettingsPatch,
  normalizeBookOverrides,
  mergeReaderSettings,
  diffReaderSettings,
  presetSettingsPatch,
  hasBookOverrides,
  READER_SETTING_GROUPS,
  READER_PRESETS,
} = await import('../dist/core/reader/settings.js')

test('默认阅读设置与规格一致', () => {
  const settings = defaultReaderSettings()
  assert.equal(settings.fontId, '')
  assert.equal(settings.fontMode, 'sans')
  assert.equal(settings.fontSize, 17)
  assert.equal(settings.letterSpacing, 0)
  assert.equal(settings.lineSpacing, 1.8)
  assert.equal(settings.paragraphSpacing, 18)
  assert.equal(settings.indent, 0)
  assert.equal(settings.bold, false)
  assert.equal(settings.titleMode, 0)
  assert.equal(settings.titleSize, 4)
  assert.equal(settings.align, 'justify')
  assert.equal(settings.compressPunctuation, true)
  assert.equal(settings.kinsoku, true)
  assert.equal(settings.theme, 'light')
  assert.deepEqual(settings.padding, { left: 24, top: 6, right: 24, bottom: 6 })
  assert.deepEqual(settings.headerSlots, [0, 0, 0])
  assert.deepEqual(settings.footerSlots, [0, 0, 0])
  assert.equal(settings.headerMode, 1)
  assert.equal(settings.footerMode, 0)
  assert.equal(settings.titleFontId, '')
  assert.equal(settings.coverFontId, '')
  assert.equal(settings.presetPalette, '')
  assert.equal(settings.replaceEnabled, true)
  assert.deepEqual(settings.topMenuItems, ['bookmark', 'bookmarks', 'notes', 'review', 'search', 'edit', 'toc', 'pdf'])
  assert.equal(settings.showHeaderLine, false)
  assert.equal(settings.showFooterLine, true)
  assert.equal(settings.dualColumn, false)
  assert.equal(settings.inkMode, false)
  assert.equal(settings.comicBrightness, 100)
  assert.equal(settings.comicContrast, 100)
  assert.equal(settings.comicGrayscale, false)
  assert.equal(settings.comicInkMode, false)
  assert.equal(settings.pageAnimation, 'scroll')
  assert.equal(normalizeReaderSettings({ pageAnimation: 'paragraph' }).pageAnimation, 'paragraph')
  // 旧翻页动画值一律迁到滚动
  for (const legacy of ['cover', 'slide', 'simulate', 'none']) {
    assert.equal(normalizeReaderSettings({ pageAnimation: legacy }).pageAnimation, 'scroll')
  }
  assert.equal(settings.tapZones.length, 9)
  assert.deepEqual(settings.menuItems, ['settings', 'toc'])
  assert.equal(settings.autoPageSeconds, 10)
  assert.equal(settings.ttsEngine, 'system-default')
  assert.equal(settings.ttsVoice, '')
  assert.equal(settings.ttsHttpRuleId, '')
  assert.deepEqual(settings.ttsHttpRules, [])
  assert.equal(settings.ttsRate, 1)
  assert.equal(settings.ttsContinuous, true)
  assert.deepEqual(settings.txtTocRules, [])
  assert.deepEqual(settings.replaceRules, [])
})

test('默认值是独立副本，改一份不影响另一份', () => {
  const first = defaultReaderSettings()
  first.tapZones[4] = 1
  first.padding.left = 40
  first.replaceRules.push({ id: 'r1', pattern: 'a', replacement: 'b', regex: false, enabled: true })
  const second = defaultReaderSettings()
  assert.equal(second.tapZones[4], 0)
  assert.equal(second.padding.left, 24)
  assert.equal(second.replaceRules.length, 0)
})

test('设置分组覆盖排版、页面、操作、朗读、替换', () => {
  assert.deepEqual(
    READER_SETTING_GROUPS.map((group) => group.label),
    ['排版', '页面', '操作', '朗读', '替换'],
  )
  const fields = READER_SETTING_GROUPS.flatMap((group) => group.fields)
  assert.ok(fields.includes('fontSize'))
  assert.ok(fields.includes('pageAnimation'))
  assert.ok(fields.includes('tapZones'))
  assert.ok(fields.includes('ttsRate'))
  assert.ok(fields.includes('replaceRules'))
})
test('旧版默认页眉（章名 + 页眉线）跟着新默认关掉，改过的配置不动', () => {
  const legacy = normalizeReaderSettings({ headerSlots: [1, 0, 0], showHeaderLine: true })
  assert.deepEqual(legacy.headerSlots, [0, 0, 0])
  assert.equal(legacy.showHeaderLine, false)
  const custom = normalizeReaderSettings({ headerSlots: [3, 2, 1], showHeaderLine: true })
  assert.deepEqual(custom.headerSlots, [3, 2, 1])
  assert.equal(custom.showHeaderLine, true)
})

test('旧记录缺字段时补齐默认值，旧值原样保留', () => {
  const settings = normalizeReaderSettings({
    fontSize: 22,
    lineSpacing: 1.9,
    theme: 'sepia',
    headerMode: 3,
    padding: { left: 18, top: 2, right: 20, bottom: 6 },
  })
  const defaults = defaultReaderSettings()
  assert.equal(settings.fontSize, 22)
  assert.equal(settings.lineSpacing, 1.9)
  assert.equal(settings.theme, 'sepia')
  assert.equal(settings.headerMode, 3)
  assert.deepEqual(settings.padding, { left: 18, top: 2, right: 20, bottom: 6 })
  assert.equal(settings.letterSpacing, defaults.letterSpacing)
  assert.equal(settings.titleMode, defaults.titleMode)
  assert.equal(settings.ttsRate, defaults.ttsRate)
  assert.deepEqual(settings.tapZones, defaults.tapZones)
})

test('数字越界钳到边界，缩进只取 0 或 2 字', () => {
  const settings = normalizeReaderSettings({
    fontSize: 999,
    letterSpacing: 12,
    lineSpacing: 0.1,
    paragraphSpacing: 99,
    indent: 5,
    titleMode: 9,
    titleSize: 99,
    headerMode: 20,
    autoPageSeconds: 0,
    ttsRate: 9,
    padding: { left: 0, top: 99, right: 99, bottom: -5 },
  })
  assert.equal(settings.fontSize, 48)
  assert.equal(settings.letterSpacing, 4)
  assert.equal(settings.lineSpacing, 1.2)
  assert.equal(settings.paragraphSpacing, 24)
  assert.equal(settings.indent, 2)
  assert.equal(settings.titleMode, 3)
  assert.equal(settings.titleSize, 8)
  assert.equal(settings.headerMode, 11)
  assert.equal(settings.autoPageSeconds, 1)
  assert.equal(settings.ttsRate, 2)
  assert.deepEqual(settings.padding, { left: 8, top: 32, right: 48, bottom: 0 })

  const small = normalizeReaderSettings({ fontSize: -30, lineSpacing: 9, autoPageSeconds: 600, ttsRate: 0, indent: 0 })
  assert.equal(small.fontSize, 12)
  assert.equal(small.lineSpacing, 2.6)
  assert.equal(small.autoPageSeconds, 60)
  assert.equal(small.ttsRate, 0.1)
  assert.equal(small.indent, 0)
})

test('未知枚举回落默认，主题仍校验存在', () => {
  const settings = normalizeReaderSettings({ align: 'center', pageAnimation: 'flip', theme: 'nope' })
  assert.equal(settings.align, 'justify')
  assert.equal(settings.pageAnimation, 'scroll')
  assert.equal(normalizeReaderSettings({ pageAnimation: 'paragraph' }).pageAnimation, 'paragraph')
  // 旧翻页动画值一律迁到滚动
  for (const legacy of ['cover', 'slide', 'simulate', 'none']) {
    assert.equal(normalizeReaderSettings({ pageAnimation: legacy }).pageAnimation, 'scroll')
  }
  assert.equal(settings.theme, 'light')

  const custom = { id: 'theme-abc12345', name: '夜蓝', bg: '#000', text: '#fff', muted: '#888', line: '#333', createdAt: '2026-01-01' }
  const withCustom = normalizeReaderSettings({ theme: 'theme-abc12345', customThemes: [custom] })
  assert.equal(withCustom.theme, 'theme-abc12345')
  assert.equal(withCustom.customThemes.length, 1)
})

test('非法类型不抛错，逐项回落且不丢其他设置', () => {
  const settings = normalizeReaderSettings({
    fontSize: 'abc',
    bold: 'yes',
    showHeaderLine: 0,
    tapZones: 'x',
    menuItems: {},
    replaceRules: 5,
    padding: null,
    headerMode: 4,
  })
  const defaults = defaultReaderSettings()
  assert.equal(settings.fontSize, defaults.fontSize)
  assert.equal(settings.bold, defaults.bold)
  assert.equal(settings.showHeaderLine, defaults.showHeaderLine)
  assert.deepEqual(settings.tapZones, defaults.tapZones)
  assert.deepEqual(settings.menuItems, defaults.menuItems)
  assert.deepEqual(settings.replaceRules, [])
  assert.deepEqual(settings.padding, defaults.padding)
  // 4（页码）已随分页路径删除，旧值回落为「无」
  assert.equal(settings.headerMode, 0)
})

test('tapZones 不是 9 项回落默认，越界项钳制', () => {
  assert.deepEqual(normalizeReaderSettings({ tapZones: [2, 2, 1] }).tapZones, defaultReaderSettings().tapZones)
  const clamped = normalizeReaderSettings({ tapZones: [99, -9, 3, 7, 0, 1, 2, 13, -1] }).tapZones
  assert.deepEqual(clamped, [13, -1, 3, 7, 0, 1, 2, 13, -1])
})

test('保存九宫格接受正文编辑/替换/搜索，只拒绝同步进度与越界值', () => {
  const valid = [2, 2, 1, 2, 0, 1, 2, 1, 2]
  assert.deepEqual(normalizeReaderSettingsPatch({ fontSize: 26, tapZones: valid }), {
    fontSize: 26,
    tapZones: valid,
  })
  assert.deepEqual(normalizeReaderSettingsPatch({ fontSize: 26, tapZones: [8, 2, 1, 2, 0, 1, 2, 1, 2] }), {
    fontSize: 26,
    tapZones: [8, 2, 1, 2, 0, 1, 2, 1, 2],
  })
  assert.deepEqual(normalizeReaderSettingsPatch({ tapZones: [99, 2, 1, 2, 0, 1, 2, 1, 2] }), {})
  assert.deepEqual(normalizeReaderSettingsPatch({ tapZones: [9, 11, 12, 2, 0, 1, 2, 1, 2] }), {})
})

test('readerBrightness 在补丁白名单内：数值按 20..100 钳制写入，非法值不覆盖旧值', () => {
  assert.equal(normalizeReaderSettingsPatch({ readerBrightness: 50 }).readerBrightness, 50)
  assert.equal(normalizeReaderSettingsPatch({ readerBrightness: 1 }).readerBrightness, 20)
  assert.equal(normalizeReaderSettingsPatch({ readerBrightness: 999 }).readerBrightness, 100)
  assert.equal('readerBrightness' in normalizeReaderSettingsPatch({ readerBrightness: 'x' }), false)
})

test('旧本书覆盖里的同步进度动作读取时收敛为无动作', () => {
  const overrides = normalizeBookOverrides({
    id: 'b1',
    bookId: 'b1',
    fontSize: 26,
    tapZones: [12, 2, 1, 2, 0, 1, 2, 1, 2],
  })
  assert.deepEqual(overrides.tapZones, [-1, 2, 1, 2, 0, 1, 2, 1, 2])
  assert.equal(overrides.fontSize, 26)
})

test('fontFamily 超长按 200 截断', () => {
  const settings = normalizeReaderSettings({ fontFamily: 'A'.repeat(260) })
  assert.equal(settings.fontFamily.length, 200)
})

test('menuItems 只保留已知项，全未知时回落默认', () => {
  assert.deepEqual(normalizeReaderSettings({ menuItems: ['toc', 'nope', 'toc', 'prev'] }).menuItems, ['toc', 'prev'])
  assert.deepEqual(normalizeReaderSettings({ menuItems: ['nope'] }).menuItems, defaultReaderSettings().menuItems)
  assert.deepEqual(normalizeReaderSettings({ menuItems: [] }).menuItems, defaultReaderSettings().menuItems)
})

test('未知字段原样保留', () => {
  const settings = normalizeReaderSettings({ fontSize: 26, futureFlag: { a: 1 } })
  assert.equal(settings.fontSize, 26)
  assert.deepEqual(settings.futureFlag, { a: 1 })
})

test('替换规则保留合法项并补齐缺省字段', () => {
  const settings = normalizeReaderSettings({
    replaceRules: [{ id: 'r1', pattern: '甲', replacement: '乙' }, { pattern: '没有 id' }, 'bad'],
  })
  assert.deepEqual(settings.replaceRules, [{ id: 'r1', pattern: '甲', replacement: '乙', regex: false, enabled: true, scope: 'content' }])
  assert.deepEqual(normalizeReaderSettings({ replaceRules: 'x' }).replaceRules, [])
})
test('本书只覆盖改过的字段，其他继承全局', () => {
  const global = normalizeReaderSettings({ fontSize: 24, lineSpacing: 1.8, theme: 'dark', paragraphSpacing: 6 })
  const merged = mergeReaderSettings(global, { fontSize: 30 })
  assert.equal(merged.fontSize, 30)
  assert.equal(merged.lineSpacing, 1.8)
  assert.equal(merged.paragraphSpacing, 6)
  assert.equal(merged.theme, 'dark')
})

test('本书覆盖的边距与全局深合并', () => {
  const merged = mergeReaderSettings(
    { fontSize: 24, padding: { left: 22, top: 5, right: 22, bottom: 4 } },
    { padding: { left: 30 } },
  )
  assert.deepEqual(merged.padding, { left: 30, top: 6, right: 24, bottom: 6 })
})

test('本书覆盖不落全局专属字段，主题按全局主题表校验', () => {
  const custom = { id: 'theme-abc12345', name: '夜蓝', bg: '#000', text: '#fff', muted: '#888', line: '#333', createdAt: '2026-01-01' }
  const global = normalizeReaderSettings({ theme: 'light', customThemes: [custom] })
  const overrides = normalizeBookOverrides({
    id: 'b1', bookId: 'b1', updatedAt: 't', createdAt: 't',
    theme: 'theme-abc12345', customThemes: [custom], mediaQuotaBytes: 123, fontSize: 26, futureFlag: 1,
  })
  assert.deepEqual(overrides, { theme: 'theme-abc12345', fontSize: 26, futureFlag: 1 })
  const merged = mergeReaderSettings(global, overrides)
  assert.equal(merged.theme, 'theme-abc12345')
  assert.equal(merged.customThemes.length, 1)
  assert.equal(merged.mediaQuotaBytes, 0)
  assert.equal(merged.fontSize, 26)
  assert.equal(merged.futureFlag, 1)

  const invalid = mergeReaderSettings({ theme: 'dark' }, { theme: 'theme-missing' })
  assert.equal(invalid.theme, 'dark')
})

test('diff 只返回变化字段，padding 需要整块更新', () => {
  const before = defaultReaderSettings()
  assert.deepEqual(diffReaderSettings(before, before), {})
  const changed = diffReaderSettings(before, { ...before, fontSize: 30 })
  assert.deepEqual(changed, { fontSize: 30 })
  const padding = diffReaderSettings(before, { ...before, padding: { ...before.padding, left: 30 } })
  assert.deepEqual(padding, { padding: { left: 30, top: 6, right: 24, bottom: 6 } })
})

test('hasBookOverrides 判断是否存在覆盖', () => {
  assert.equal(hasBookOverrides(undefined), false)
  assert.equal(hasBookOverrides({ id: 'b1', bookId: 'b1', updatedAt: 't' }), false)
  assert.equal(hasBookOverrides({ id: 'b1', fontSize: 30 }), true)
})

test('预设只写排版与页面字段，不改操作、朗读、替换', () => {
  assert.equal(READER_PRESETS.length, 7)
  for (const preset of READER_PRESETS) {
    const patch = presetSettingsPatch(preset)
    assert.deepEqual(Object.keys(patch).sort(), ['fontSize', 'indent', 'lineSpacing', 'padding', 'paragraphSpacing', 'presetPalette'])
    assert.equal(patch.presetPalette, preset.key)
    assert.equal(patch.fontSize, preset.fontSize)
    assert.deepEqual(patch.padding, preset.padding)
    assert.notEqual(patch.padding, preset.padding, '补丁里的边距应是独立副本')
  }
  const before = defaultReaderSettings()
  const applied = diffReaderSettings(before, { ...before, ...presetSettingsPatch(READER_PRESETS[4]) })
  assert.ok('fontSize' in applied, '预设字号应写入')
})
test('恢复本节默认不含自定义主题（页面分区也不清空主题资产）', async () => {
  const { defaultGroupSettings } = await import('../dist/core/reader/settings.js')
  const page = defaultGroupSettings('page')
  assert.equal('customThemes' in page, false)
  assert.equal(page.theme, 'light')
  const speak = defaultGroupSettings('speak')
  assert.deepEqual(
    Object.keys(speak).sort(),
    ['ttsContinuous', 'ttsEngine', 'ttsHttpRuleId', 'ttsRate', 'ttsVoice'],
  )
})

test('书架皮肤默认网格，只认 grid/list，非法值回落', () => {
  assert.equal(defaultReaderSettings().shelfSkin, 'grid')
  assert.equal(normalizeReaderSettings({}).shelfSkin, 'grid')
  assert.equal(normalizeReaderSettings({ shelfSkin: 'list' }).shelfSkin, 'list')
  assert.equal(normalizeReaderSettings({ shelfSkin: 'cover' }).shelfSkin, 'grid')
  assert.equal(normalizeReaderSettings({ shelfSkin: 3 }).shelfSkin, 'grid')
  assert.equal(normalizeReaderSettingsPatch({ shelfSkin: 'list' }).shelfSkin, 'list')
  assert.equal('shelfSkin' in normalizeReaderSettingsPatch({ shelfSkin: 'wall' }), false)
  // 书架皮肤是全局字段：本书覆盖层不认，旧覆盖记录里的也丢弃
  assert.equal('shelfSkin' in normalizeBookOverrides({ shelfSkin: 'list' }), false)
  assert.equal(mergeReaderSettings({ shelfSkin: 'list' }, { shelfSkin: 'grid' }).shelfSkin, 'list')
  assert.deepEqual(diffReaderSettings({ shelfSkin: 'grid' }, { shelfSkin: 'list' }), { shelfSkin: 'list' })
  assert.deepEqual(diffReaderSettings({ shelfSkin: 'grid' }, { shelfSkin: 'grid' }), {})
})

test('朗读引擎与 HTTP 规则：全局保存、本书只覆盖引擎选择', async () => {
  const {
    mergeReaderSettings,
    normalizeBookOverrides,
    normalizeReaderSettings,
    normalizeReaderSettingsPatch,
  } = await import('../dist/core/reader/settings.js')
  const rule = {
    id: 'baidu',
    name: '百度',
    url: 'https://tsn.baidu.com/text2audio',
    method: 'POST',
    headers: [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
    bodyType: 'form',
    body: 'tex={{text}}&tok={{token}}',
    token: 'secret',
    responseType: 'audio',
    audioPath: '',
    audioValue: 'base64',
    mime: 'audio/mpeg',
    enabled: true,
  }
  const global = normalizeReaderSettings({ ttsEngine: 'http', ttsHttpRuleId: 'baidu', ttsHttpRules: [rule], ttsRate: 1.5 })
  assert.equal(global.ttsEngine, 'http')
  assert.equal(global.ttsHttpRuleId, 'baidu')
  assert.equal(global.ttsHttpRules.length, 1)
  assert.equal(global.ttsHttpRules[0].token, 'secret')
  assert.equal(global.ttsRate, 1.5)

  // 引擎与规则 id 可以按书覆盖，规则本体是全局资产，不进入覆盖层
  const overrides = normalizeBookOverrides({ ttsEngine: 'system', ttsHttpRuleId: '', ttsHttpRules: [rule], ttsRate: 0.5 })
  assert.deepEqual(overrides, { ttsEngine: 'system', ttsHttpRuleId: '', ttsRate: 0.5 })
  const merged = mergeReaderSettings(global, overrides)
  assert.equal(merged.ttsEngine, 'system')
  assert.equal(merged.ttsRate, 0.5)
  assert.equal(merged.ttsHttpRules.length, 1, '换书后仍能读到全局规则')

  // 非法引擎回落默认，语速只到 0.1
  assert.equal(normalizeReaderSettings({ ttsEngine: 'magic' }).ttsEngine, 'system-default')
  assert.equal(normalizeReaderSettings({ ttsRate: 0.01 }).ttsRate, 0.1)
  assert.equal('ttsHttpRules' in normalizeReaderSettingsPatch({ ttsHttpRules: 'bad' }), false)
  assert.equal(normalizeReaderSettingsPatch({ ttsHttpRules: [rule] }).ttsHttpRules.length, 1)
})

test('TXT 目录规则：全局归一化、坏规则丢弃、不进入每书覆盖', async () => {
  const {
    mergeReaderSettings,
    normalizeBookOverrides,
    normalizeReaderSettings,
    normalizeReaderSettingsPatch,
  } = await import('../dist/core/reader/settings.js')
  const rules = [
    { id: 'bracket', name: '方括号', pattern: '^【.+】', flags: '', enabled: true },
    { id: 'bad', pattern: '(', flags: '' },
    { id: 'badflag', pattern: '^第', flags: 'g' },
  ]
  const global = normalizeReaderSettings({ txtTocRules: rules })
  assert.equal(global.txtTocRules.length, 1)
  assert.equal(global.txtTocRules[0].id, 'bracket')

  const overrides = normalizeBookOverrides({ txtTocRules: rules, ttsVoice: 'zh' })
  assert.deepEqual(overrides, { ttsVoice: 'zh' })
  assert.equal(mergeReaderSettings(global, overrides).txtTocRules.length, 1)

  assert.equal('txtTocRules' in normalizeReaderSettingsPatch({ txtTocRules: 'bad' }), false)
  assert.equal(normalizeReaderSettingsPatch({ txtTocRules: rules }).txtTocRules.length, 1)
})

test('漫画画质：默认值、越界钳制与按书覆盖', async () => {
  const {
    defaultReaderSettings,
    normalizeReaderSettings,
    normalizeBookOverrides,
    mergeReaderSettings,
  } = await import('../dist/core/reader/settings.js')
  const defaults = defaultReaderSettings()
  assert.equal(defaults.comicBrightness, 100)
  assert.equal(defaults.comicContrast, 100)

  const settings = normalizeReaderSettings({
    comicBrightness: 10,
    comicContrast: 999,
    comicGrayscale: true,
    comicInkMode: 1,
  })
  assert.equal(settings.comicBrightness, 50)
  assert.equal(settings.comicContrast, 150)
  assert.equal(settings.comicGrayscale, true)
  assert.equal(settings.comicInkMode, false)

  const overrides = normalizeBookOverrides({
    comicBrightness: 120,
    comicContrast: 90,
    comicInkMode: true,
  })
  const merged = mergeReaderSettings(settings, overrides)
  assert.equal(merged.comicBrightness, 120)
  assert.equal(merged.comicContrast, 90)
  assert.equal(merged.comicInkMode, true)
  assert.equal(merged.comicGrayscale, true)
})


test('页眉页脚三槽位：旧单槽迁到第一槽，页码模式归零', () => {
  const six = normalizeReaderSettings({ headerSlots: [1, 2, 3], footerSlots: [6, 5, 4] })
  assert.deepEqual(six.headerSlots, [1, 2, 3])
  // 6（页码/总页）、4（页码）已随分页路径删除，回落到「无」；其余模式保留
  assert.deepEqual(six.footerSlots, [0, 5, 0])
  const legacy = normalizeReaderSettings({ headerMode: 3, footerMode: 4 })
  assert.deepEqual(legacy.headerSlots, [3, 0, 0])
  assert.deepEqual(legacy.footerSlots, [0, 0, 0])
  assert.equal(legacy.headerMode, 3)
  assert.equal(legacy.footerMode, 0)
  const bad = normalizeReaderSettings({ headerSlots: [99, -2], footerSlots: 'x' })
  assert.deepEqual(bad.headerSlots, [11, 0, 0])
  assert.deepEqual(bad.footerSlots, [0, 0, 0])
})

test('标题/封面字体、顶栏菜单与替换开关按书覆盖', () => {
  const overrides = normalizeBookOverrides({
    id: 'b1',
    bookId: 'b1',
    titleFontId: 'font-1',
    coverFontId: 'font-2',
    topMenuItems: ['toc', 'bookmark', 'bad-key'],
    replaceEnabled: false,
  })
  assert.equal(overrides.titleFontId, 'font-1')
  assert.equal(overrides.coverFontId, 'font-2')
  assert.deepEqual(overrides.topMenuItems, ['toc', 'bookmark'])
  assert.equal(overrides.replaceEnabled, false)
  const merged = mergeReaderSettings(defaultReaderSettings(), overrides)
  assert.equal(merged.titleFontId, 'font-1')
  assert.equal(merged.replaceEnabled, false)
})

test('章题默认 28px：标题字号 = 正文字号 + 档位 px，仍可增档放大', async () => {
  const { titleFontSizeOf } = await import('../dist/core/reader/paginate.js')
  assert.equal(titleFontSizeOf(24, 4), 28)
  assert.equal(titleFontSizeOf(24, 5), 29)
  assert.equal(titleFontSizeOf(24, 8), 32)
  assert.equal(titleFontSizeOf(28, 0), 28)
})

// ---------- #204a 补丁白名单补齐:中文简繁/拼音注音与页面数值字段可保存 ----------

test('#204a 补丁白名单:showPinyin/textShadow/autoNightTheme 布尔字段可保存,坏类型不覆盖旧值', () => {
  assert.equal(normalizeReaderSettingsPatch({ showPinyin: true }).showPinyin, true)
  assert.equal(normalizeReaderSettingsPatch({ showPinyin: false }).showPinyin, false)
  assert.equal(normalizeReaderSettingsPatch({ textShadow: true }).textShadow, true)
  assert.equal(normalizeReaderSettingsPatch({ autoNightTheme: false }).autoNightTheme, false)
  // 坏类型直接丢弃(补丁无该键),旧值保留,不被坏值覆盖。
  assert.equal('showPinyin' in normalizeReaderSettingsPatch({ showPinyin: 'yes' }), false)
  assert.equal('textShadow' in normalizeReaderSettingsPatch({ textShadow: 1 }), false)
  assert.equal('autoNightTheme' in normalizeReaderSettingsPatch({ autoNightTheme: null }), false)
})

test('#204a 补丁白名单:themeBgBlur/underlineWidth/underlineOffset/animationSpeed/gestureThreshold 数值可保存', () => {
  // 补丁输出与全量归一一致(越界钳制同口径)。
  assert.equal(normalizeReaderSettingsPatch({ themeBgBlur: 99 }).themeBgBlur, 30)
  assert.equal(
    normalizeReaderSettingsPatch({ themeBgBlur: 99 }).themeBgBlur,
    normalizeReaderSettings({ themeBgBlur: 99 }).themeBgBlur,
  )
  assert.equal(normalizeReaderSettingsPatch({ underlineWidth: 99 }).underlineWidth, 10)
  assert.equal(normalizeReaderSettingsPatch({ underlineOffset: 99 }).underlineOffset, 30)
  assert.equal(normalizeReaderSettingsPatch({ animationSpeed: 1 }).animationSpeed, 1)
  assert.equal(normalizeReaderSettingsPatch({ gestureThreshold: 80 }).gestureThreshold, 80)
  // 坏类型丢弃,不覆盖旧值。
  assert.equal('gestureThreshold' in normalizeReaderSettingsPatch({ gestureThreshold: '60' }), false)
  assert.equal('animationSpeed' in normalizeReaderSettingsPatch({ animationSpeed: 'x' }), false)
  assert.equal('themeBgBlur' in normalizeReaderSettingsPatch({ themeBgBlur: null }), false)
})

test('#204a 补丁白名单:nightThemeId 字符串可保存(与全量归一一致),坏类型丢弃', () => {
  assert.equal(normalizeReaderSettingsPatch({ nightThemeId: 'dark' }).nightThemeId, 'dark')
  assert.equal(
    normalizeReaderSettingsPatch({ nightThemeId: 'midnight' }).nightThemeId,
    normalizeReaderSettings({ nightThemeId: 'midnight' }).nightThemeId,
  )
  assert.equal('nightThemeId' in normalizeReaderSettingsPatch({ nightThemeId: 42 }), false)
  assert.equal('nightThemeId' in normalizeReaderSettingsPatch({ nightThemeId: null }), false)
})

test('#204a chineseMode 补丁白名单仍收 off/simplified/traditional,坏值丢弃', () => {
  for (const mode of ['off', 'simplified', 'traditional']) {
    assert.equal(normalizeReaderSettingsPatch({ chineseMode: mode }).chineseMode, mode)
  }
  assert.equal('chineseMode' in normalizeReaderSettingsPatch({ chineseMode: 'bad' }), false)
  assert.equal('chineseMode' in normalizeReaderSettingsPatch({ chineseMode: 42 }), false)
})

test('#204a chineseMode/showPinyin 为仅全局字段:不在 BOOK_OVERRIDE_FIELDS(写路径被服务端/夹具过滤)', async () => {
  const { BOOK_OVERRIDE_FIELDS } = await import('../dist/core/reader/settings.js')
  assert.equal(BOOK_OVERRIDE_FIELDS.includes('chineseMode'), false)
  assert.equal(BOOK_OVERRIDE_FIELDS.includes('showPinyin'), false)
  // 但它们是合法的全局补丁字段(归一白名单内)。
  assert.equal(normalizeReaderSettingsPatch({ chineseMode: 'simplified' }).chineseMode, 'simplified')
  assert.equal(normalizeReaderSettingsPatch({ showPinyin: true }).showPinyin, true)
})
