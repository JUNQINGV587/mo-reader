import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// #194 #216 t216a 第三期静态验收：旧 DOM 阅读器路径（旧 chrome/底栏/工具条、朗读条、自动滚动条、
// 旧设置/目录/搜索/词典/更多/书签/笔记/划线/段评/章节编辑/全部书签/替换规则面板、sprite 符号表）
// 已删除；GPU 宿主与语义层不受影响。纯文本断言：期望值取自删除后的契约，非自算。
const APP_VUE_SOURCE = readFileSync(
  fileURLToPath(new URL('../src/web/app/App.vue', import.meta.url)),
  'utf8',
)
const styleAt = APP_VUE_SOURCE.indexOf('<style')
assert.notEqual(styleAt, -1, 'App.vue 应有 style 区')
const TEMPLATE = APP_VUE_SOURCE.slice(0, styleAt)
const STYLES = APP_VUE_SOURCE.slice(styleAt)

// ---- 1. 旧阅读器 DOM 类名/testid 全文 0 命中（模板+CSS+脚本）----

test('#t216a 旧阅读器 DOM 类名全文 0 命中', () => {
  for (const cls of [
    'mo-chrome',
    'mo-reader-bars',
    'mo-bar-title',
    'mo-reader-rail',
    'mo-reader-rail-progress',
    'mo-speech-bar',
    'mo-auto-page',
    'mo-settings-sheet',
    'mo-chapter-edit',
    'mo-replace-rule',
    'mo-dict-',
    'mo-sprite',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(cls).length - 1,
      0,
      `App.vue 全文不应再出现旧类名 ${cls}`,
    )
  }
  // mo-reader-toc 口径：只查 DOM class/CSS 选择器形态。
  // 排除项（查过）：TOC_CACHE_KEY='mo-reader-toc-cache-v1' 与 TOC_REVERSED_KEY='mo-reader-toc-reversed'
  // 是活的 localStorage 键（目录缓存/倒序状态），不是 DOM 类名。
  assert.doesNotMatch(APP_VUE_SOURCE, /class="[^"]*\bmo-reader-toc\b/, 'mo-reader-toc 不得再作 class')
  assert.doesNotMatch(APP_VUE_SOURCE, /\.mo-reader-toc\b/, 'mo-reader-toc 不得再作 CSS 选择器')
})

test('#t216a 旧阅读器 testid 全文 0 命中', () => {
  for (const id of [
    'chapter-edit-mask',
    'speech-bar',
    'auto-page-bar',
    'reader-rail',
    'reader-bars',
    'reader-bookmark',
    'reader-dict-',
    'reader-more-',
    'settings-mask',
    'settings-panel',
    'bookmarks-open',
    'notes-open',
    'underline-open',
    'review-open',
    'toc-jump-input',
    'all-bookmark-row',
    'replace-sheet-',
    'reader-toc-drawer',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(id).length - 1,
      0,
      `App.vue 全文不应再出现旧 testid ${id}`,
    )
  }
  // reader-toc / reader-search- / toc-reverse / reader-back 口径：只查 data-testid 属性值。
  // 排除项（查过）：'mo-reader-toc-cache-v1'/'mo-reader-toc-reversed'（TOC_CACHE_KEY/TOC_REVERSED_KEY）
  // 与 'mo-reader-search-job'/'mo-reader-search-history'（SEARCH_JOB_KEY/SEARCH_HISTORY_KEY）
  // 是活的 localStorage 键；'mo-reader-backup.zip' 是备份下载文件名——都不是 testid。
  for (const id of ['reader-toc', 'reader-search-', 'toc-reverse', 'reader-back']) {
    assert.doesNotMatch(
      APP_VUE_SOURCE,
      new RegExp(`data-testid="[^"]*${id.replace(/-/g, '\\-')}`),
      `旧 testid ${id} 不得再出现在 data-testid`,
    )
  }
})

// ---- 2. 旧阅读器组件文件不存在；App.vue 只 import 一个 .vue ----

test('#t216a 旧阅读器组件文件已删除', () => {
  for (const f of [
    'AudioReader.vue',
    'VideoReader.vue',
    'MediaControls.vue',
    'ComicReader.vue',
    'PdfReader.vue',
    'CanvasReader.vue',
    'ScrollReader.vue',
  ]) {
    assert.ok(
      !existsSync(fileURLToPath(new URL(`../src/web/reader/${f}`, import.meta.url))),
      `src/web/reader/${f} 应已删除`,
    )
  }
})

test('#t216a App.vue 只 import StatePanel.vue 一个 .vue', () => {
  const vueImports = [...APP_VUE_SOURCE.matchAll(/import\s+\w+\s+from\s+'([^']+\.vue)'/g)].map((m) => m[1])
  assert.deepEqual(vueImports, ['./StatePanel.vue'])
})

// ---- 3. 旧路径死符号 0 命中（脚本区；这些符号只服务已删 DOM）----

test('#t216a 旧 chrome/工具条/底栏死符号已删', () => {
  for (const sym of [
    'showTouchReaderBar',
    'showDesktopRail',
    'touchReaderChrome',
    'desktopReaderRail',
    'readerRailProgress',
    'readerFullscreenState',
    'readerNightActive',
    'isReaderFullscreen',
    'toggleNightTheme',
    'toggleReaderFullscreen',
    'readerBarAnchorIndex',
    'readerBarText',
    'readerBarPercent',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(sym).length - 1,
      0,
      `App.vue 不应再出现旧 chrome 死符号 ${sym}`,
    )
  }
  // chrome 状态量：词边界匹配，避免误伤普通词汇
  assert.doesNotMatch(APP_VUE_SOURCE, /\bchrome\.value\b/, 'chrome 状态量应已删')
})

test('#t216a 旧朗读条(TTS)死符号已删', () => {
  for (const sym of [
    'speechStatus',
    'startSpeech(',
    'pauseSpeech(',
    'resumeSpeech(',
    'stopSpeech(',
    'toggleSpeechPlay',
    'moveSpeechSegment',
    // speechVoices/loadSpeechVoices 不在死符号列：t216a-fix 按 base 1bc27e9 恢复了
    // speechBlockedReason 提示链（复核 blocking），见下方「提示链保留」测试。
    'speechAudioSource',
    'testTtsHttpRule',
    'ttsTestNotice',
    'speechSegmentIndex',
    'speechSegmentTotal',
    'speechStopChoice',
    'speechStopMinutes',
    'applySpeechStopChoice',
    'speechNotice',
    'speechChapterTitle',
    'SPEECH_NO_VOICE_MESSAGE',
    'SPEECH_NOT_ALLOWED_NOTICE',
    'SPEECH_UNSUPPORTED_MESSAGE',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(sym).length - 1,
      0,
      `App.vue 不应再出现旧朗读条死符号 ${sym}`,
    )
  }
})

test('#t216a-fix 朗读不可用提示链保留（speechBlockedReason → reader-hint）', () => {
  // 复核 blocking 修复：base 1bc27e9:7504-7527 的 speechBlockedReason watch 及依赖链
  // （speechEnginePlan/speechVoices/loadSpeechVoices/pickSpeechVoice）已按原文最小恢复；
  // 不恢复旧 DOM 朗读条与旧 TTS 播放引擎。
  for (const sym of [
    'speechBlockedReason',
    'speechEnginePlan',
    'loadSpeechVoices',
    'pickSpeechVoice',
    'showReaderHint',
    'reader-hint-live',
  ]) {
    assert.ok(APP_VUE_SOURCE.includes(sym), `App.vue 应保留朗读提示链符号 ${sym}`)
  }
  assert.ok(
    APP_VUE_SOURCE.includes('watch([view, readerKind, speechBlockedReason]'),
    'App.vue 应保留进入阅读页的一次性提示 watch',
  )
  // 查过：文案「系统没有中文音色，暂时不能朗读」由 resolveTtsEngine 产生、computed 原样透传，
  // 字面不在 App.vue（base 亦然），故文案断在产生处 tts.ts；E2E 基线快照另行锁定逐字文案。
  const ttsSource = readFileSync(
    fileURLToPath(new URL('../src/core/reader/tts.ts', import.meta.url)),
    'utf8',
  )
  assert.ok(
    ttsSource.includes('系统没有中文音色，暂时不能朗读'),
    'resolveTtsEngine 的无中文音色文案应逐字保留',
  )
})

test('#t216a 旧自动滚动条死符号已删', () => {
  for (const sym of [
    'startAutoScroll',
    'stopAutoScroll',
    'pauseAutoScroll',
    'resumeAutoScroll',
    'toggleAutoScroll',
    'autoScrollStatus',
    'autoScrollNotice',
    'autoScrollLabel',
    'autoScrollPauseLabel',
    'autoScrollAvailable',
    'setAutoScrollPause',
    'refreshAutoScrollState',
    'AutoScrollController',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(sym).length - 1,
      0,
      `App.vue 不应再出现旧自动滚动死符号 ${sym}`,
    )
  }
})

test('#t216a 旧面板死符号已删', () => {
  for (const sym of [
    'chapterEditOpen',
    'saveChapterEdit',
    'openChapterEdit',
    'closeChapterEdit',
    'dictPanelOpen',
    'runReaderLookup',
    'closeReaderDict',
    'copyReaderDict',
    'openDictManage',
    'openReaderSearch',
    'closeReaderSearch',
    'runReaderSearch',
    'stopReaderSearch',
    'jumpToSearchResult',
    'runReaderMore',
    'openReaderMore',
    'closeReaderMore',
    'readerMoreAnchor',
    'ReaderMoreAction',
    'morePanelEntries',
    'openSettings(',
    'closeSettings(',
    'rememberOverlayTrigger',
    'focusDialogPanel',
    'closeReaderOverlays',
    'onReaderEscape',
    'openBookmarks',
    'openNotes',
    'openUnderlines',
    'saveUnderlines',
    'openReview',
    'openAllBookmarks',
    'loadAllBookmarks',
    'removeAllBookmark',
    'openReplaceSheet',
    'runReplaceSample',
    'openToc(',
    'closeToc(',
    'scrollToCurrentChapter',
    'openChapterInReader',
    // buildScrollWindow 不在此列（查过）：openChapter（GPU 切章活路径）仍调用它维护滚动窗口状态，
    // 按「活路径引用必须保留」保留；详见 proof gap。
    'saveTocTitle',
    'toggleTocReversed',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(sym).length - 1,
      0,
      `App.vue 不应再出现旧面板死符号 ${sym}`,
    )
  }
})

// ---- 4. 无回退开关（已验证 App.vue 不含这些标识）----

test('#t216a 无「旧 DOM 回退」开关标识', () => {
  for (const sym of ['canvas2d', 'Canvas2D', 'domFallback', 'legacyDomReader', 'useLegacyReader']) {
    assert.equal(
      APP_VUE_SOURCE.split(sym).length - 1,
      0,
      `App.vue 不应出现回退开关标识 ${sym}`,
    )
  }
})

// ---- 5. 链分隔符与 5 个 GPU 宿主仍在（t212a 契约/基线快照依赖）----

test('#t216a 链分隔符与 5 个 GPU 宿主保留', () => {
  assert.match(TEMPLATE, /<div v-if="false"><\/div>/, '恒 false 链分隔符应保留')
  assert.match(TEMPLATE, /v-if="gpuTextActive"/, 'GPU 文字宿主应存在')
  for (const kind of ['pdf', 'images', 'audio', 'video']) {
    assert.match(
      TEMPLATE,
      new RegExp(`v-else-if="readerKind === '${kind}'"`),
      `GPU ${kind} 宿主分支应存在`,
    )
  }
})

// ---- 6. 允许的 DOM 例外（当前状态；t216b/t216c 迁移后翻转——届时删除这些断言或改为 doesNotMatch）----

test('#t216a 例外 DOM 当前保留（t216b/t216c 迁移后翻转）', () => {
  // reader-hint / sr-only live region：t216c 迁 hint。
  assert.match(TEMPLATE, /data-testid="reader-hint"/, 'reader-hint 应保留（t216c 迁移）')
  assert.match(TEMPLATE, /data-testid="reader-hint-live"/, 'sr-only live region 应保留')
  // 媒体回退提示与对比度提示：阅读区活路径。
  assert.match(TEMPLATE, /data-testid="media-fallback-notice"/, 'media-fallback-notice 应保留')
  assert.match(TEMPLATE, /data-testid="reader-contrast-notice"/, 'reader-contrast-notice 应保留')
  // 章节错误卡：StatePanel 活路径。
  assert.match(TEMPLATE, /data-testid="chapter-error"/, 'chapter-error 应保留')
  // about / pendingConfirm：t216b 迁 GPU。
  assert.match(TEMPLATE, /v-if="aboutOpen"/, 'aboutOpen 面板应保留（t216b 迁移）')
  assert.match(TEMPLATE, /v-if="pendingConfirm"/, 'pendingConfirm 弹层应保留（t216b 迁移）')
})
