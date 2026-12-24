// #t207b (#194 #207 第二张卡) 详情面板纯函数单测:
// 任务/进度/文案纯函数 + 范围载荷解析/钳制 + 文件 sheet 布局 + dialog 命中优先级。
// 旧 DOM 口径(App.vue 禁改参照):downloadStatusText L3807/exportStatusText L2365/
// downloadPercent L3815/exportPercent L2399/formatBytes L3435/exportFailedChapters L2374。
import test from 'node:test'
import assert from 'node:assert/strict'

const b = await import('../dist/test/gpu-detail-bindings.js')
const shell = await import('../dist/test/gpu-app-shell.js')

test('detailJobRunning:queued/running 才算运行中', () => {
  assert.equal(b.detailJobRunning({ status: 'queued' }), true)
  assert.equal(b.detailJobRunning({ status: 'running' }), true)
  assert.equal(b.detailJobRunning({ status: 'paused' }), false)
  assert.equal(b.detailJobRunning({ status: 'done' }), false)
  assert.equal(b.detailJobRunning({ status: 'cancelled' }), false)
  assert.equal(b.detailJobRunning({ status: 'failed' }), false)
  assert.equal(b.detailJobRunning(null), false)
  assert.equal(b.detailJobRunning(undefined), false)
})

test('detailDownloadStatusText:旧 downloadStatusText 口径', () => {
  assert.equal(b.detailDownloadStatusText(null), '')
  assert.equal(b.detailDownloadStatusText(undefined), '')
  assert.equal(b.detailDownloadStatusText({ status: 'paused', error: '宿主重启' }), '已暂停（宿主重启）')
  assert.equal(b.detailDownloadStatusText({ status: 'paused' }), '已暂停')
  assert.equal(b.detailDownloadStatusText({ status: 'queued' }), '排队中')
  assert.equal(b.detailDownloadStatusText({ status: 'running' }), '下载中')
  assert.equal(b.detailDownloadStatusText({ status: 'done' }), '已完成')
  assert.equal(b.detailDownloadStatusText({ status: 'cancelled' }), '已取消')
  assert.equal(b.detailDownloadStatusText({ status: 'failed' }), '失败')
  assert.equal(b.detailDownloadStatusText({ status: 'weird' }), 'weird')
})

test('detailExportStatusText:running 文案为「导出中」,其余同下载', () => {
  assert.equal(b.detailExportStatusText(null), '')
  assert.equal(b.detailExportStatusText({ status: 'paused', error: '宿主重启' }), '已暂停（宿主重启）')
  assert.equal(b.detailExportStatusText({ status: 'paused' }), '已暂停')
  assert.equal(b.detailExportStatusText({ status: 'queued' }), '排队中')
  assert.equal(b.detailExportStatusText({ status: 'running' }), '导出中')
  assert.equal(b.detailExportStatusText({ status: 'done' }), '已完成')
  assert.equal(b.detailExportStatusText({ status: 'cancelled' }), '已取消')
  assert.equal(b.detailExportStatusText({ status: 'failed' }), '失败')
})

test('detailDownloadPercent/detailExportPercent:同式 (completed+failed+skipped)/total 钳 0..100', () => {
  for (const fn of [b.detailDownloadPercent, b.detailExportPercent]) {
    assert.equal(fn(null), 0)
    assert.equal(fn({}), 0)
    assert.equal(fn({ total: 0, completed: 3 }), 0)
    assert.equal(fn({ total: 8, completed: 2, failed: 1, skipped: 1 }), 50)
    assert.equal(fn({ total: 4, completed: 10 }), 100)
    assert.equal(fn({ total: 4, completed: 1 }), 25)
    // Number() 口径:字符串数字也认(旧 DOM Number(job?.total))
    assert.equal(fn({ total: '4', completed: '1' }), 25)
  }
})

test('detailFormatBytes:旧 formatBytes 口径(B/KB/MB/GB/TB)', () => {
  assert.equal(b.detailFormatBytes(0), '0 B')
  assert.equal(b.detailFormatBytes(undefined), '0 B')
  assert.equal(b.detailFormatBytes(NaN), '0 B')
  assert.equal(b.detailFormatBytes(1023), '1023 B')
  assert.equal(b.detailFormatBytes(1024), '1.0 KB')
  assert.equal(b.detailFormatBytes(1536), '1.5 KB')
  assert.equal(b.detailFormatBytes(1024 * 1024), '1.0 MB')
  assert.equal(b.detailFormatBytes(1024 * 1024 * 1.5), '1.5 MB')
  assert.equal(b.detailFormatBytes(1024 ** 3), '1.0 GB')
  assert.equal(b.detailFormatBytes(1024 ** 4), '1.00 TB')
})

test('detailMediaUnit:image→章,其余→个', () => {
  assert.equal(b.detailMediaUnit('image'), '章')
  assert.equal(b.detailMediaUnit('audio'), '个')
  assert.equal(b.detailMediaUnit('video'), '个')
  assert.equal(b.detailMediaUnit(undefined), '个')
})

test('detailExportFailedChapters:旧 exportFailedChapters 口径', () => {
  assert.equal(b.detailExportFailedChapters(null), '')
  assert.equal(b.detailExportFailedChapters({ failed: 0 }), '')
  assert.equal(b.detailExportFailedChapters({ failed: 3 }), '共 3 章')
  assert.equal(
    b.detailExportFailedChapters({ failed: 2, failedChapters: ['第 1 章', '第 2 章'] }),
    '第 1 章、第 2 章',
  )
  const ten = Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 章`)
  assert.equal(
    b.detailExportFailedChapters({ failed: 10, failedChapters: ten }),
    `${ten.slice(0, 8).join('、')} 等 10 章`,
  )
  // 总数以 failed 为准:列表被截断时仍报真实失败数
  assert.equal(b.detailExportFailedChapters({ failed: 12, failedChapters: ten.slice(0, 8) }), `${ten.slice(0, 8).join('、')} 等 12 章`)
})

test('parseDetailRangePayload:合法/非法载荷', () => {
  assert.deepEqual(b.parseDetailRangePayload('{"which":"from","value":3}'), { which: 'from', value: 3 })
  assert.deepEqual(b.parseDetailRangePayload('{"which":"to","value":20}'), { which: 'to', value: 20 })
  assert.equal(b.parseDetailRangePayload(null), null)
  assert.equal(b.parseDetailRangePayload('not json'), null)
  assert.equal(b.parseDetailRangePayload('{"which":"middle","value":3}'), null)
  assert.equal(b.parseDetailRangePayload('{"which":"from"}'), null)
  assert.equal(b.parseDetailRangePayload('{"which":"from","value":"x"}'), null)
})

test('clampDetailRangeValue:钳到 [1,max] 整数', () => {
  assert.equal(b.clampDetailRangeValue(3, 25), 3)
  assert.equal(b.clampDetailRangeValue(0, 25), 1)
  assert.equal(b.clampDetailRangeValue(-5, 25), 1)
  assert.equal(b.clampDetailRangeValue(999, 25), 25)
  assert.equal(b.clampDetailRangeValue(NaN, 25), 1)
  assert.equal(b.clampDetailRangeValue(2.7, 25), 2)
  assert.equal(b.clampDetailRangeValue(25, 25), 25)
  assert.equal(b.clampDetailRangeValue(5, 0), 1)
})

test('detailSheetLayout:居中、钳高、maxScroll', () => {
  // 桌面 1280×800,内容 400:面板 560 宽居中,高=头+内容,无滚动
  const a = b.detailSheetLayout({ width: 1280, height: 800, contentHeight: 400 })
  assert.equal(a.panel.width, 560)
  assert.equal(a.panel.height, b.SHEET_HEADER_H + 400)
  assert.equal(a.panel.x, (1280 - 560) / 2)
  assert.equal(a.panel.y, (800 - (b.SHEET_HEADER_H + 400)) / 2)
  assert.equal(a.maxScroll, 0)
  // 内容超高:钳到 H-32,maxScroll=内容-可视区
  const tall = b.detailSheetLayout({ width: 1280, height: 800, contentHeight: 2000 })
  assert.equal(tall.panel.height, 800 - 32)
  assert.equal(tall.maxScroll, 2000 - (800 - 32 - b.SHEET_HEADER_H))
  // 移动 375×667,内容 300:宽=375-32,居中
  const m = b.detailSheetLayout({ width: 375, height: 667, contentHeight: 300 })
  assert.equal(m.panel.width, 375 - 32)
  assert.equal(m.panel.x, 16)
  assert.equal(m.panel.height, b.SHEET_HEADER_H + 300)
  assert.equal(m.maxScroll, 0)
  // 极矮视口:面板钳到 H-32,maxScroll 随内容增长
  const tiny = b.detailSheetLayout({ width: 375, height: 200, contentHeight: 900 })
  assert.equal(tiny.panel.height, 200 - 32)
  assert.equal(tiny.maxScroll, 900 - (200 - 32 - b.SHEET_HEADER_H))
})

test('hitTestControls:sheet 遮罩/面板/按钮命中(dialog 逆序优先)', () => {
  const main = { x: 0, y: 54, width: 1280, height: 746 }
  const mask = { id: 'files-mask', role: 'button', name: '关闭', focusable: false, rect: { x: 0, y: 0, width: 1280, height: 800 }, region: 'dialog', action: () => 'mask' }
  const panel = { id: 'files-sheet', role: 'dialog', name: '文件', focusable: false, rect: { x: 360, y: 172, width: 560, height: 456 }, region: 'dialog', action: null }
  const close = { id: 'files-close', role: 'button', name: '关闭', focusable: true, rect: { x: 880, y: 180, width: 40, height: 40 }, region: 'dialog', action: () => 'close' }
  const homeRow = { id: 'detail-chapter-ch-3', role: 'button', name: '第 3 章', focusable: true, rect: { x: 100, y: 300, width: 400, height: 40 }, region: 'home', action: () => 'row' }
  // sheet 打开时(controls 顺序:遮罩→面板→按钮→home 行),任何视口点都先命中 dialog 层
  const list = [mask, panel, close, homeRow]
  // 遮罩区(面板外、home 行上):遮罩命中,home 行被盖
  const hitMask = shell.hitTestControls(list, main, 0, 100, 310)
  assert.equal(hitMask?.id, 'files-mask')
  // 面板内非按钮区:面板本身(action null)
  const hitPanel = shell.hitTestControls(list, main, 0, 500, 400)
  assert.equal(hitPanel?.id, 'files-sheet')
  // 关闭按钮:后注册逆序优先
  const hitClose = shell.hitTestControls(list, main, 0, 900, 200)
  assert.equal(hitClose?.id, 'files-close')
  // 无 dialog 控件时 home 行照常命中(回归:不破坏 t207a 口径)
  const hitHome = shell.hitTestControls([panel, homeRow], main, 0, 100, 310)
  assert.equal(hitHome?.id, 'detail-chapter-ch-3')
  // main 外不命中 home(dialog 遮罩除外)
  assert.equal(shell.hitTestControls([homeRow], main, 0, 100, 10)?.id, undefined)
})

test('normalizeDetailView:新字段安全缺省', () => {
  const v = b.normalizeDetailView(null)
  assert.equal(v.filesOpen, false)
  assert.equal(v.cacheBusy, false)
  assert.equal(v.pdfReimportHint, '')
  assert.equal(v.download, null)
  assert.equal(v.media, null)
  assert.equal(v.export, null)
  const w = b.normalizeDetailView({
    filesOpen: true, cacheBusy: true, pdfReimportHint: '旧版 PDF',
    download: { scope: 'range', from: 3, to: 20 },
    media: { kind: 'image', quotaWarning: '配额不足' },
    export: { fonts: [{ id: 'f1', name: '字库' }] },
  })
  assert.equal(w.filesOpen, true)
  assert.equal(w.cacheBusy, true)
  assert.equal(w.pdfReimportHint, '旧版 PDF')
  assert.deepEqual(w.download, { scope: 'range', from: 3, to: 20 })
  assert.equal(w.media.kind, 'image')
  assert.equal(w.export.fonts[0].id, 'f1')
})

test('detailActionBusy:回归(全局 busy/busyActions 点名)', () => {
  assert.equal(b.detailActionBusy(null, 'read-start'), false)
  assert.equal(b.detailActionBusy({ busy: true }, 'download-start'), true)
  assert.equal(b.detailActionBusy({ busyActions: ['cache-book'] }, 'cache-book'), true)
  assert.equal(b.detailActionBusy({ busyActions: ['cache-book'] }, 'download-start'), false)
})
// ---- #t207b-fix2 复核 blocking:summary 语义节点挂正文摘要段落(旧 DOM <p class="mo-download-summary")----
test('detailPanelTextNodes:status=头部 tag、summary=正文摘要段落文本与条件(旧 DOM v-if 口径)', () => {
  // download 节:status 需 job;summary 文本与 shell summaryText 同式(含 · 失败/跳过 后缀)
  let nodes = b.detailPanelTextNodes({
    download: { job: { status: 'running' }, summary: { downloaded: 8, total: 25, bytes: 6_400_000, failed: 2, skipped: 1 } },
  })
  assert.deepEqual(nodes.map((n) => n.id), ['download-status', 'download-summary'])
  assert.equal(nodes[0].role, 'status')
  assert.equal(nodes[0].name, '下载中')
  assert.equal(nodes[1].name, '已下载 8/25 章 · 占用 6.1 MB · 失败 2 · 跳过 1')
  // summary.job 条件后缀(旧 DOM 同式)
  nodes = b.detailPanelTextNodes({
    download: { summary: { downloaded: 8, total: 25, bytes: 0, job: { status: 'paused' } } },
  })
  assert.deepEqual(nodes.map((n) => n.id), ['download-summary'])
  assert.equal(nodes[0].name, '已下载 8/25 章 · 占用 0 B · 已暂停')
  // 无 job → 仅 summary;空汇总文案
  nodes = b.detailPanelTextNodes({ download: { job: null, summary: { downloaded: 0, total: 0, bytes: 0 } } })
  assert.deepEqual(nodes.map((n) => n.id), ['download-summary'])
  assert.equal(nodes[0].name, '已下载 0/0 章 · 占用 0 B')
  // media 节:status 同下载文案口径;summary 单位随 kind(image=章/audio=个)
  nodes = b.detailPanelTextNodes({
    media: { kind: 'image', job: { status: 'paused' }, summary: { downloaded: 2, total: 5, bytes: 1_200_000 } },
  })
  assert.deepEqual(nodes.map((n) => n.id), ['media-download-status', 'media-download-summary'])
  assert.equal(nodes[0].name, '已暂停')
  assert.equal(nodes[1].name, '已离线 2/5 章 · 占用 1.1 MB')
  nodes = b.detailPanelTextNodes({
    media: { kind: 'audio', job: null, summary: { downloaded: 3, total: 5, bytes: 1_200_000 } },
  })
  assert.deepEqual(nodes.map((n) => n.id), ['media-download-summary'])
  assert.equal(nodes[0].name, '已离线 3/5 个 · 占用 1.1 MB')
  // export 节:仅 status(running=导出中/done=已完成),无 summary 节点
  nodes = b.detailPanelTextNodes({ export: { job: { status: 'running' } } })
  assert.deepEqual(nodes.map((n) => n.id), ['export-status'])
  assert.equal(nodes[0].name, '导出中')
  nodes = b.detailPanelTextNodes({ export: { job: { status: 'done' } } })
  assert.equal(nodes[0].name, '已完成')
  nodes = b.detailPanelTextNodes({ export: { job: null } })
  assert.deepEqual(nodes, [])
  // 节不存在/视图空 → 空
  assert.deepEqual(b.detailPanelTextNodes(null), [])
  assert.deepEqual(b.detailPanelTextNodes({}), [])
})
