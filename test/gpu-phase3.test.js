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

test('#t216c App.vue 无任何 .vue import（StatePanel 已删，t216a 断言翻转）', () => {
  const vueImports = [...APP_VUE_SOURCE.matchAll(/import\s+\w+\s+from\s+'([^']+\.vue)'/g)].map((m) => m[1])
  assert.deepEqual(vueImports, [], 'StatePanel.vue 删除后 App.vue 不应再 import 任何 .vue')
  assert.ok(
    !existsSync(fileURLToPath(new URL('../src/web/app/StatePanel.vue', import.meta.url))),
    'src/web/app/StatePanel.vue 应已删除',
  )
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

// ---- 6. 允许的 DOM 例外（t216b 已翻转 about/confirm；其余 t216c 迁移后翻转）----

test('#t216c 阅读页状态 DOM 已迁 GPU（t216a 例外清单翻转；reader-hint-live 保留）', () => {
  // t216c 翻转：可见状态 DOM（hint toast/媒体回退提示/对比度提示/章节错误卡/加载/空章节/reader-bg）
  // 已迁 GPU 状态条（ui-reader-status），模板与全文不得再出现这些锚点。
  for (const id of [
    'reader-hint"',
    'media-fallback-notice',
    'media-retry-current',
    'reader-contrast-notice',
    'chapter-error',
    'reader-bg',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(id).length - 1,
      0,
      `App.vue 全文不应再出现已迁移 testid 锚点 ${id}`,
    )
  }
  for (const cls of ['mo-reader-hint', 'mo-media-notice', 'mo-media-retry', 'mo-reader-contrast', 'mo-reader-loading', 'mo-reader-bg', 'mo-reader-chapter-error']) {
    assert.equal(APP_VUE_SOURCE.split(cls).length - 1, 0, `App.vue 全文不应再出现死类名 ${cls}`)
  }
  // 死状态/死计算：readerHint/readerHintTimer/readerBgStyle 已删；sr-only live 区与提示链保留。
  for (const sym of ['readerHint ', 'readerHintTimer', 'readerBgStyle', 'themeBgImage']) {
    assert.equal(APP_VUE_SOURCE.split(sym).length - 1, 0, `App.vue 不应再出现死符号 ${sym.trim()}`)
  }
  // reader-hint-live（.mo-sr-only role=status aria-live）保留——读屏语义层例外。
  assert.match(TEMPLATE, /data-testid="reader-hint-live"/, 'sr-only live region 应保留')
  assert.match(TEMPLATE, /role="status" aria-live="polite"/, 'live region 的 role/aria-live 应保留')
  // t216b 翻转（原断言为「应保留」，迁移完成后按本测试自注翻转）：
  // about / pendingConfirm DOM 已迁 GPU 应用壳对话框，模板不得再出现。
  assert.doesNotMatch(TEMPLATE, /v-if="aboutOpen"/, 'aboutOpen 面板应已迁 GPU 壳（t216b 翻转）')
  assert.doesNotMatch(TEMPLATE, /v-if="pendingConfirm"/, 'pendingConfirm 弹层应已迁 GPU 壳（t216b 翻转）')
})

test('#t216c GPU 状态组件与 5 阅读器句柄存在', () => {
  // 共享状态组件文件存在且导出核心契约。
  const statusSource = readFileSync(
    fileURLToPath(new URL('../src/web/render/ui-reader-status.ts', import.meta.url)),
    'utf8',
  )
  for (const sym of [
    'ReaderStatusSpec',
    'ReaderStatusStack',
    'readerStatusRows',
    'readerStatusHit',
    'readerStatusNodes',
    'drawReaderStatusRows',
    'reader-status',
    'reader-status-action',
  ]) {
    assert.ok(statusSource.includes(sym), `ui-reader-status.ts 应包含 ${sym}`)
  }
  // 5 个 GPU 阅读器控制器句柄都提供 setStatus。
  for (const f of ['gpu-text-reader.ts', 'gpu-comic-reader.ts', 'gpu-pdf-reader.ts', 'gpu-audio-reader.ts', 'gpu-video-reader.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`../src/web/reader/${f}`, import.meta.url)), 'utf8')
    assert.ok(src.includes('setStatus('), `${f} 句柄应提供 setStatus`)
    assert.ok(src.includes('showToast('), `${f} 句柄应提供 showToast`)
  }
  // 5 个壳层都接入状态组件。
  for (const f of ['reader-shell.ts', 'comic-shell.ts', 'pdf-shell.ts', 'audio-shell.ts', 'video-shell.ts']) {
    const src = readFileSync(fileURLToPath(new URL(`../src/web/render/${f}`, import.meta.url)), 'utf8')
    assert.ok(src.includes('ui-reader-status'), `${f} 应接入 ui-reader-status`)
    assert.ok(src.includes('setStatus('), `${f} 应提供 setStatus`)
  }
  // App.vue 接线：活跃句柄 + 常驻状态同步 + toast。
  for (const sym of ['activeReaderHandle', 'syncReaderStatuses', 'flushPendingReaderHint', 'showToast(', 'setStatuses(']) {
    assert.ok(APP_VUE_SOURCE.includes(sym), `App.vue 应包含接线符号 ${sym}`)
  }
  // gpuTextActive 已去 !!content 门（加载/空/错误态由 GPU 状态条承载）。
  assert.match(
    APP_VUE_SOURCE,
    /const gpuTextActive = computed\(\s*\(\) => view\.value === 'reader' && readerKind\.value === 'text',\s*\)/,
    'gpuTextActive 不应再含 !!content 门',
  )
})

// ---- 7. #t216b 确认/关于 DOM 零残留 + GPU 壳对话框契约 ----

test('#t216b 确认/关于 testid 与类名全文 0 命中', () => {
  // 旧确认弹层/关于弹层的 DOM 测试锚点（模板删除后应 0 命中）。
  for (const id of [
    'confirm-mask',
    'confirm-message',
    'confirm-ok',
    'confirm-cancel',
    'confirm-error',
    'mo-confirm-title',
    'about-password-note',
    'about-error-row',
    'about-no-errors',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(id).length - 1,
      0,
      `App.vue 全文不应再出现旧 testid ${id}`,
    )
  }
  for (const cls of [
    'mo-confirm-mask',
    'mo-confirm-sheet',
    'mo-confirm-message',
    'mo-confirm-error',
    'mo-confirm-actions',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(cls).length - 1,
      0,
      `App.vue 全文不应再出现旧类名 ${cls}`,
    )
  }
  // 共享 sheet 类随两弹层删除后无模板使用者（查过：grep mo-sheet 模板仅这两块）。
  for (const cls of ['mo-sheet-mask', 'mo-sheet-scroll', 'mo-sheet-head']) {
    assert.equal(
      APP_VUE_SOURCE.split(cls).length - 1,
      0,
      `App.vue 全文不应再出现共享 sheet 类 ${cls}（t216b 后无使用者）`,
    )
  }
})

test('#t216b 确认/关于死符号已删（引用分析）', () => {
  // 状态/函数/模板 ref：只服务已删 DOM 与旧 inert 机制（activeDialogPanel 唯一候选
  // 'confirm'，keepPanelFieldVisible 的 .mo-sheet/.mo-drawer 目标随迁移消失）。
  // 大小写说明：PendingConfirm 类型名（大写 P）仍服务 requestConfirm/acceptConfirm
  // 签名，不在此列（split 大小写敏感，'PendingConfirm' 不含 'pendingConfirm'）。
  for (const sym of [
    'pendingConfirm',
    'confirmBusy',
    'confirmError',
    'confirmCancelButton',
    'confirmReturnFocus',
    'confirmPanelRef',
    'closeConfirm',
    'restoreConfirmFocus',
    'aboutOpen',
    'aboutBusy',
    'syncDialogInert',
    'clearDialogInert',
    'activeDialogPanel',
    'dialogInerted',
    'keepPanelFieldVisible',
    'panelFocusTimer',
  ]) {
    assert.equal(
      APP_VUE_SOURCE.split(sym).length - 1,
      0,
      `App.vue 不应再出现已迁移死符号 ${sym}`,
    )
  }
})

test('#t216b 数据与 RPC 保留（getAboutInfo/listAppErrors/clearAppErrors）', () => {
  for (const rpc of ["call('getAboutInfo')", "call('listAppErrors')", "call('clearAppErrors')"]) {
    assert.ok(APP_VUE_SOURCE.includes(rpc), `App.vue 应保留 RPC ${rpc}`)
  }
  for (const sym of ['aboutInfo', 'appErrors']) {
    assert.ok(APP_VUE_SOURCE.includes(sym), `App.vue 应保留数据符号 ${sym}`)
  }
})

test('#t216b App.vue 走 GPU 壳对话框句柄（openDialog/updateDialog/closeDialog）', () => {
  for (const sym of ['homeShellHandle', 'openDialog(', 'updateDialog(', 'closeDialog(']) {
    assert.ok(APP_VUE_SOURCE.includes(sym), `App.vue 应包含 ${sym}`)
  }
})

test('#t216b GPU 壳对话框符号存在（gpu-app-shell.ts）', () => {
  const shellSource = readFileSync(
    fileURLToPath(new URL('../src/web/app/gpu-app-shell.ts', import.meta.url)),
    'utf8',
  )
  for (const sym of [
    'openDialog',
    'closeDialog',
    'updateDialog',
    'getDialog',
    'shell-dialog',
    'dialog-confirm',
    'dialog-cancel',
    'dialog-extra',
    'dialog-error',
    'dialog-body',
    'computeGpuAppDialogBodyLines',
    'computeGpuAppDialogPanelHeight',
    'ellipsizeGpuAppDialogLine',
  ]) {
    assert.ok(shellSource.includes(sym), `gpu-app-shell.ts 应包含对话框符号 ${sym}`)
  }
})

// ---- 8. #t216d E2E 用例数与基线一致性（纯文本读文件；动态计数，不写死数字）----

test('#t216d run.mjs CASES 数与 browser-e2e.md 文档数一致', () => {
  const runSrc = readFileSync(
    fileURLToPath(new URL('../test/e2e/run.mjs', import.meta.url)),
    'utf8',
  )
  // CASES 顶层 name 计数（单/双引号都算——reader-203-acceptance-gpu 用双引号定义，§4.2 验收命令要求）。
  const cases = [...runSrc.matchAll(/^    name: ['"]([^'"]+)['"],/gm)].map((m) => m[1])
  assert.ok(cases.length > 0, 'run.mjs 应有 CASES')
  assert.equal(new Set(cases).size, cases.length, 'CASES 名不应重复')
  assert.ok(
    cases.includes('gpu-phase3-acceptance-gpu'),
    '第三期阶段验收场景 gpu-phase3-acceptance-gpu 应存在',
  )
  // browser-e2e.md 的计数句必须与 run.mjs 实际 CASES 数一致（防文档漂移；来源句见该文件「用例与断言面」节）。
  const docSrc = readFileSync(
    fileURLToPath(new URL('../docs/agents/browser-e2e.md', import.meta.url)),
    'utf8',
  )
  const m = docSrc.match(/共 \*\*(\d+) 个 CASES\*\*/)
  assert.ok(m, 'browser-e2e.md 应有「共 **N 个 CASES**」计数句')
  assert.equal(
    Number(m[1]),
    cases.length,
    `browser-e2e.md 记载 CASES 数(${m[1]})应与 run.mjs 实际(${cases.length})一致`,
  )
})

test('#t216d chromium/webkit 基线条目数 >= CASES 数', () => {
  const runSrc = readFileSync(
    fileURLToPath(new URL('../test/e2e/run.mjs', import.meta.url)),
    'utf8',
  )
  const cases = [...runSrc.matchAll(/^    name: ['"]([^'"]+)['"],/gm)].map((m) => m[1])
  // 来源：t216d 首录（--update 增量追加口径，browser-e2e.md「基线语义」节）。chromium/webkit 与
  // CASES 同步录制（t216d 时点均 94=94）；后续新增用例必须同步 --update 录制，否则此断言失败提醒录制。
  // firefox 基线不入本断言（维持 chromium/webkit 范围）：t216d 时点本机曾无 firefox 引擎、基线 84 条
  // 落后 CASES；其后环境补回三引擎（firefox-1586，验收报告 §6.3），firefox 已补录至 94 条并零漂移
  // 复跑（pass=94 fail=0，验收报告 §3；#t216e 定向复跑确认无 WebGL2 守卫路径快照零变化）。
  // firefox 与 CASES 的同步性由 §3 终跑与定向复跑记录覆盖，不在此断言硬编码。
  for (const b of ['chromium', 'webkit']) {
    const r = JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../test/e2e/baseline/${b}/results.json`, import.meta.url)),
        'utf8',
      ),
    )
    assert.ok(
      r.cases.length >= cases.length,
      `${b} 基线条目数(${r.cases.length})应 >= CASES 数(${cases.length})`,
    )
  }
})
