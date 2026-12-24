// #194 t207c 红测试:GPU 详情宿主映射纯函数(src/web/app/gpu-detail-host.ts)。
//
// 映射契约(旧 App.vue 详情模板 L10194–10692 的每个绑定 → GpuDetailView):
// - book 字段:kind→category、originName||origin、chapters.length||totalChapterNum、
//   bookStatus 文本、currentBook.id→inShelf、isPdfBook/isPdfReadable/hasPdfProgress、
//   progress.readMs→readMs、progress.updatedAt→lastReadLabel(宿主 formatStatDate 预格式化)、
//   simulatedChapterCount→simulatedChapters、origin==='local'→isLocal;
// - progress:shelfProgress(currentBook).percent + progress ref 的 chapterTitle/chapterIndex;
//   shelfPercent===null(无进度记录)→ view.progress=null(dock「还没开始」);
// - 目录:显示序(tocReversed 反转)+ sourceIndex 反查;id 缺省空串(detailTocPage 回退索引);
//   tocCurrentIndex/tocLoadedPages/tocExpanded 透传;tocError=chapterError||tocError(壳单卡);
//   tocLoading=busy&&无章节;
// - 面板:isLocal → download/media/export 不渲染(旧 v-if origin!=='local');
//   media 还要求 mediaSummary?.kind 非空;
// - busyActions:cacheBusy→cache-book;exportBusy→export-txt/export-epub;chapterRetrying→retry-chapters;
// - filesOpen 回声;simulate draft 透传;switch 全字段;pdfReimportHint 仅 isPdf&&needsReimport。
//
// 运行:node --test test/gpu-detail-host.test.js
// 无浏览器依赖:esbuild(devDependency)即时打包 src/web/app/gpu-detail-host.ts 为 CJS 后 require。

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..')
const nodeRequire = createRequire(import.meta.url)

function loadHostModule() {
  const outDir = mkdtempSync(join(tmpdir(), 'gpu-detail-host-'))
  try {
    buildSync({
      entryPoints: [join(REPO_ROOT, 'src', 'web', 'app', 'gpu-detail-host.ts')],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      target: 'node22',
      outfile: join(outDir, 'gpu-detail-host.cjs'),
      logLevel: 'silent',
    })
    return nodeRequire(join(outDir, 'gpu-detail-host.cjs'))
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

const mod = loadHostModule()
const { buildDetailView, detailTocDisplayOrder } = mod

/** 完整宿主输入缺省(非本地书、有进度、3 章目录)。可逐项覆盖。 */
function makeInput(overrides = {}) {
  return {
    currentBook: {
      id: 'b1',
      name: '三体',
      author: '刘慈欣',
      kind: '小说',
      rating: '9.2',
      originName: '本站书源',
      origin: 'https://example.invalid/src1',
      coverUrl: 'https://example.invalid/cover.jpg',
      intro: '文明的存续。',
      totalChapterNum: 3,
      wordCount: '18 万字',
      simulateEnabled: false,
      simulateStartDate: '',
      simulateStartChapter: 0,
      simulateDailyChapters: 3,
    },
    chapters: [
      { id: 'c1', title: '第一章 坠落', url: 'https://example.invalid/c1', isVolume: false },
      { id: 'c2', title: '第二章 红岸', url: 'https://example.invalid/c2', isVolume: false },
      { id: 'c3', title: '第三章 三体问题', url: 'https://example.invalid/c3', isVolume: false },
    ],
    progress: { chapterIndex: 1, chapterTitle: '第二章 红岸', readMs: 3_720_000, updatedAt: '2026-12-20T08:00:00.000Z' },
    localPdfStatus: null,
    introText: '文明的存续。',
    isPdfBook: false,
    isPdfReadable: false,
    hasPdfProgress: false,
    bookStatusLabel: '连载中',
    shelfPercent: 50,
    simulatedChapters: 3,
    lastReadLabel: '12月20日',
    tocReversed: false,
    tocLoadedPages: 1,
    tocExpanded: false,
    tocCurrentIndex: 1,
    chapterError: '',
    tocError: '',
    busy: false,
    cacheBusy: false,
    chapterRetrying: false,
    filesOpen: false,
    downloadScope: 'rest',
    downloadFrom: 2,
    downloadTo: 3,
    downloadJob: null,
    downloadSummary: { downloaded: 1, total: 3, bytes: 2048, failed: 0, skipped: 0 },
    downloadBusy: false,
    downloadDeleting: false,
    deleteConfirmOpen: false,
    mediaScope: 'current',
    mediaFrom: 1,
    mediaTo: 1,
    mediaJob: null,
    mediaSummary: null,
    mediaQuotaWarning: '',
    mediaBusy: false,
    mediaDeleting: false,
    mediaDeleteConfirmOpen: false,
    exportJob: null,
    exportDownload: null,
    exportFailedDownload: null,
    customFonts: [{ id: 'font-1', name: '思源黑体' }],
    exportFontId: '',
    exportMessage: '',
    exportWebdavMessage: '',
    exportBusy: false,
    switchOpen: false,
    switchLoading: false,
    switchBusy: false,
    switchPreviewBusy: false,
    switchCandidates: [],
    switchErrors: [],
    switchPreview: null,
    switchPreviewKey: '',
    switchError: '',
    simulateOpen: false,
    simulateDraft: { enabled: false, startDate: '', startChapter: 0, dailyChapters: 3 },
    ...overrides,
  }
}

test('book 为 null → phase=empty、book=null(空卡 + 重试)', () => {
  const view = buildDetailView(makeInput({ currentBook: null, chapters: [], progress: null, shelfPercent: null }))
  assert.equal(view.phase, 'empty')
  assert.equal(view.book, null)
})

test('ready:book 全字段映射(旧模板 hero 绑定口径)', () => {
  const view = buildDetailView(makeInput())
  assert.equal(view.phase, 'ready')
  const book = view.book
  assert.equal(book.name, '三体')
  assert.equal(book.author, '刘慈欣')
  assert.equal(book.category, '小说', 'kind→category')
  assert.equal(book.rating, '9.2')
  assert.equal(book.originName, '本站书源')
  assert.equal(book.chapterCount, 3, 'chapters.length 优先于 totalChapterNum')
  assert.equal(book.wordCount, '18 万字')
  assert.equal(book.statusLabel, '连载中')
  assert.equal(book.inShelf, true, 'currentBook.id 存在→已在书架')
  assert.equal(book.isPdf, false)
  assert.equal(book.isPdfReadable, false)
  assert.equal(book.hasPdfProgress, false)
  assert.equal(book.readMs, 3_720_000, 'progress.readMs')
  assert.equal(book.lastReadLabel, '12月20日', '宿主预格式化直传')
  assert.equal(book.simulateEnabled, false)
  assert.equal(book.isLocal, false)
  assert.equal(book.coverUrl, 'https://example.invalid/cover.jpg')
  assert.equal(book.intro, '文明的存续。')
})

test('chapterCount:chapters 空 → totalChapterNum 兜底;两者皆无 → 缺省(壳画 …)', () => {
  const byTotal = buildDetailView(makeInput({ chapters: [], currentBook: { id: 'b1', name: 'x', totalChapterNum: 7 } }))
  assert.equal(byTotal.book.chapterCount, 7)
  const none = buildDetailView(makeInput({ chapters: [], currentBook: { id: 'b1', name: 'x' } }))
  assert.equal(none.book.chapterCount, undefined)
})

test('originName 缺省 → origin 兜底(旧 p2 originName||origin)', () => {
  const view = buildDetailView(makeInput({ currentBook: { id: 'b', name: 'x', origin: 'src-a' } }))
  assert.equal(view.book.originName, 'src-a')
})

test('progress:percent=shelfPercent、chapterTitle/chapterIndex 来自进度记录;无记录 → null', () => {
  const view = buildDetailView(makeInput())
  assert.deepEqual(view.book.progress, { percent: 50, chapterTitle: '第二章 红岸', chapterIndex: 1 })
  const none = buildDetailView(makeInput({ progress: null, shelfPercent: null }))
  assert.equal(none.book.progress, null, 'dock「还没开始」口径')
})

test('readMs/lastReadLabel:progress 记录缺省 → 0/undefined(readtime 不显示)', () => {
  const view = buildDetailView(makeInput({ progress: { chapterIndex: 0 }, lastReadLabel: '' }))
  assert.equal(view.book.readMs, 0)
  assert.ok(view.book.lastReadLabel === undefined || view.book.lastReadLabel === '')
})

test('isLocal → download/media/export 均不渲染(旧 v-if origin!==local)', () => {
  const view = buildDetailView(makeInput({
    currentBook: { id: 'b1', name: '本地书', origin: 'local' },
    mediaSummary: { kind: 'image', downloaded: 1, total: 3 },
    exportJob: { status: 'done' },
  }))
  assert.equal(view.book.isLocal, true)
  assert.equal(view.download, undefined)
  assert.equal(view.media, undefined)
  assert.equal(view.export, undefined)
})

test('download 面板:scope/from/to/job/summary/busy/deleting/confirmOpen 全映射', () => {
  const job = { status: 'running', completed: 1, total: 3 }
  const view = buildDetailView(makeInput({
    downloadScope: 'range',
    downloadFrom: 2,
    downloadTo: 3,
    downloadJob: job,
    downloadBusy: true,
    downloadDeleting: false,
    deleteConfirmOpen: true,
  }))
  assert.deepEqual(view.download, {
    scope: 'range',
    from: 2,
    to: 3,
    job,
    summary: { downloaded: 1, total: 3, bytes: 2048, failed: 0, skipped: 0 },
    busy: true,
    deleting: false,
    confirmOpen: true,
  })
})

test('media 面板:mediaSummary.kind 缺省 → 不渲染;有 kind → 全映射(含 quotaWarning)', () => {
  const hidden = buildDetailView(makeInput({ mediaSummary: null }))
  assert.equal(hidden.media, undefined)
  const job = { status: 'paused', error: '配额不足' }
  const view = buildDetailView(makeInput({
    mediaScope: 'all',
    mediaJob: job,
    mediaSummary: { kind: 'image', downloaded: 2, total: 3, bytes: 4096 },
    mediaQuotaWarning: '磁盘配额不足',
    mediaBusy: true,
    mediaDeleteConfirmOpen: true,
  }))
  assert.equal(view.media.scope, 'all')
  assert.equal(view.media.kind, 'image')
  assert.equal(view.media.job, job)
  assert.equal(view.media.quotaWarning, '磁盘配额不足')
  assert.equal(view.media.busy, true)
  assert.equal(view.media.confirmOpen, true)
})

test('export 面板:fonts/fontId/message/webdavMessage/busy/download/failedDownload 全映射', () => {
  const job = { status: 'failed', failed: 2, failedChapters: ['第五章'], format: 'pdf', fontId: 'font-1' }
  const view = buildDetailView(makeInput({
    exportJob: job,
    exportDownload: { url: 'https://x/e.pdf', fileName: 'e.pdf' },
    exportFailedDownload: { url: 'https://x/failed.json', fileName: 'failed.json' },
    customFonts: [{ id: 'font-1', name: '思源黑体' }, { id: 'font-2', name: '霞鹜文楷' }],
    exportFontId: 'font-1',
    exportMessage: '导出失败',
    exportWebdavMessage: 'WebDAV 已上传',
    exportBusy: true,
  }))
  assert.equal(view.export.job, job)
  assert.deepEqual(view.export.fonts, [{ id: 'font-1', name: '思源黑体' }, { id: 'font-2', name: '霞鹜文楷' }])
  assert.equal(view.export.fontId, 'font-1')
  assert.equal(view.export.message, '导出失败')
  assert.equal(view.export.webdavMessage, 'WebDAV 已上传')
  assert.equal(view.export.busy, true)
  assert.deepEqual(view.export.download, { url: 'https://x/e.pdf', fileName: 'e.pdf' })
  assert.deepEqual(view.export.failedDownload, { url: 'https://x/failed.json', fileName: 'failed.json' })
})

test('busyActions:cacheBusy/exportBusy/chapterRetrying 各自上对应动作', () => {
  const cache = buildDetailView(makeInput({ cacheBusy: true }))
  assert.ok(cache.busyActions.includes('cache-book'))
  const exportBusy = buildDetailView(makeInput({ exportBusy: true }))
  assert.ok(exportBusy.busyActions.includes('export-txt'))
  assert.ok(exportBusy.busyActions.includes('export-epub'))
  const retry = buildDetailView(makeInput({ chapterRetrying: true }))
  assert.ok(retry.busyActions.includes('retry-chapters'))
  const idle = buildDetailView(makeInput())
  assert.ok(!idle.busyActions || idle.busyActions.length === 0)
})

test('目录:显示序透传(正序/反转)、tocCurrentIndex/tocLoadedPages/tocExpanded 透传', () => {
  const view = buildDetailView(makeInput({ tocCurrentIndex: 2, tocLoadedPages: 2, tocExpanded: true }))
  assert.equal(view.toc.length, 3)
  assert.equal(view.toc[0].title, '第一章 坠落')
  assert.equal(view.tocCurrentIndex, 2)
  assert.equal(view.tocLoadedPages, 2)
  assert.equal(view.tocExpanded, true)
  const reversed = buildDetailView(makeInput({ tocReversed: true }))
  assert.deepEqual(reversed.toc.map((c) => c.title), ['第三章 三体问题', '第二章 红岸', '第一章 坠落'])
})

test('目录:id 缺省空串(detailTocPage 回退索引);isVolume 透传', () => {
  const view = buildDetailView(makeInput({
    chapters: [
      { title: '第一卷', isVolume: true },
      { title: '第一章', url: 'u1' },
    ],
  }))
  assert.equal(view.toc[0].id, '', '无 id 章节 → 空串')
  assert.equal(view.toc[0].isVolume, true)
  assert.equal(view.toc[1].id, '', '无 id 有 url 章节 → 空串(不拿 url 当 id)')
})

test('tocError 合并:chapterError 优先,否则 tocError;皆空 → 空串', () => {
  assert.equal(buildDetailView(makeInput({ chapterError: '章失败', tocError: '目录失败' })).tocError, '章失败')
  assert.equal(buildDetailView(makeInput({ chapterError: '', tocError: '目录失败' })).tocError, '目录失败')
  assert.equal(buildDetailView(makeInput()).tocError, '')
})

test('tocLoading:busy 且无章节 → true;有章节或闲置 → false', () => {
  assert.equal(buildDetailView(makeInput({ busy: true, chapters: [] })).tocLoading, true)
  assert.equal(buildDetailView(makeInput({ busy: true })).tocLoading, false)
  assert.equal(buildDetailView(makeInput({ busy: false, chapters: [] })).tocLoading, false)
})

test('filesOpen 回声透传(壳以视图为准)', () => {
  assert.equal(buildDetailView(makeInput({ filesOpen: true })).filesOpen, true)
  assert.equal(buildDetailView(makeInput({ filesOpen: false })).filesOpen, false)
})

test('simulate:draft 透传(enabled/startDate/startChapter/dailyChapters)、open 透传', () => {
  const view = buildDetailView(makeInput({
    simulateOpen: true,
    simulateDraft: { enabled: true, startDate: '2026-12-25', startChapter: 4, dailyChapters: 2 },
  }))
  assert.equal(view.simulate.open, true)
  assert.deepEqual(view.simulate.draft, { enabled: true, startDate: '2026-12-25', startChapter: 4, dailyChapters: 2 })
})

test('simulate 草稿钳制:负章数→0、每日<1→1(与 saveSimulate 口径一致)', () => {
  const view = buildDetailView(makeInput({
    simulateDraft: { enabled: true, startDate: '', startChapter: -3, dailyChapters: 0 },
  }))
  assert.equal(view.simulate.draft.startChapter, 0)
  assert.equal(view.simulate.draft.dailyChapters, 1)
})

test('switch:open/loading/busy/previewBusy/candidates/errors/preview/previewKey/error 全映射', () => {
  const candidates = [{ sourceUrl: 's1', bookUrl: 'b1', name: '三体(备选)' }]
  const preview = { book: { name: '三体' }, chapterCount: 3, chapters: [{ url: 'c1', title: '第一章' }] }
  const view = buildDetailView(makeInput({
    switchOpen: true,
    switchLoading: true,
    switchBusy: false,
    switchPreviewBusy: true,
    switchCandidates: candidates,
    switchErrors: [{ sourceUrl: 's2', message: '超时' }],
    switchPreview: preview,
    switchPreviewKey: 's1|b1',
    switchError: '部分书源失败',
  }))
  assert.equal(view.switch.open, true)
  assert.equal(view.switch.loading, true)
  assert.equal(view.switch.previewBusy, true)
  assert.equal(view.switch.candidates, candidates)
  assert.deepEqual(view.switch.errors, [{ sourceUrl: 's2', message: '超时' }])
  assert.equal(view.switch.preview, preview)
  assert.equal(view.switch.previewKey, 's1|b1')
  assert.equal(view.switch.error, '部分书源失败')
})

test('pdfReimportHint:仅 localPdfStatus.isPdf && needsReimport 时给出旧文案', () => {
  const on = buildDetailView(makeInput({ localPdfStatus: { isPdf: true, needsReimport: true } }))
  assert.equal(on.pdfReimportHint, '这是旧版本导入的 PDF，缺少原文件；重新导入同一文件即可补齐，文字与阅读进度不受影响')
  const off = buildDetailView(makeInput({ localPdfStatus: { isPdf: true, needsReimport: false } }))
  assert.equal(off.pdfReimportHint, undefined)
  const none = buildDetailView(makeInput({ localPdfStatus: null }))
  assert.equal(none.pdfReimportHint, undefined)
})

test('intro:introText 非空 → book.intro;空 → undefined(壳不画简介)', () => {
  assert.equal(buildDetailView(makeInput({ introText: '简介文本' })).book.intro, '简介文本')
  assert.equal(buildDetailView(makeInput({ introText: '' })).book.intro, undefined)
})

test('detailTocDisplayOrder:正序=原序;反转=逆序;sourceIndex 指回原数组下标', () => {
  const chapters = [{ title: 'a' }, { title: 'b' }, { title: 'c' }]
  const forward = detailTocDisplayOrder(chapters, false)
  assert.deepEqual(forward.map((e) => e.sourceIndex), [0, 1, 2])
  const reversed = detailTocDisplayOrder(chapters, true)
  assert.deepEqual(reversed.map((e) => e.chapter.title), ['c', 'b', 'a'])
  assert.deepEqual(reversed.map((e) => e.sourceIndex), [2, 1, 0])
  // 反转不得改动原数组
  assert.deepEqual(chapters.map((c) => c.title), ['a', 'b', 'c'])
})

test('tocCurrentIndex:入参已是显示序(App computed 口径),原样透传;非数字→undefined', () => {
  // 正序:原样透传
  const forward = buildDetailView(makeInput({ tocCurrentIndex: 1, tocReversed: false }))
  assert.equal(forward.tocCurrentIndex, 1)
  // 反转:入参本身就是显示序索引(App 的 tocCurrentIndex computed 各分支都过 tocDisplayIndex),不再换算
  const reversed = buildDetailView(makeInput({ tocCurrentIndex: 2, tocReversed: true }))
  assert.equal(reversed.tocCurrentIndex, 2)
  // -1(无当前章)原样透传
  const none = buildDetailView(makeInput({ tocCurrentIndex: -1, tocReversed: true }))
  assert.equal(none.tocCurrentIndex, -1)
  // 非数字 → undefined(交壳缺省)
  const undef = buildDetailView(makeInput({ tocCurrentIndex: undefined, tocReversed: true }))
  assert.equal(undef.tocCurrentIndex, undefined)
})

test('open-chapter 反查:反转目录下显示位 index → 原数组下标(宿主分派口径)', () => {
  const chapters = [{ id: 'x', title: 'a' }, { id: 'y', title: 'b' }, { id: 'z', title: 'c' }]
  const display = detailTocDisplayOrder(chapters, true)
  // 反转后显示位 0 = 原数组第 2 项
  assert.equal(display[0].sourceIndex, 2)
  assert.equal(chapters[display[0].sourceIndex].id, 'z')
})