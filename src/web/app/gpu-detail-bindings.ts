/**
 * GPU 详情页纯函数与视图类型(卡 t207a,规格 #194 #207 第一张卡)。
 *
 * 本文件只做纯计算:不 import DOM / WebGL / Vue。可见绘制与命中在
 * gpu-app-shell.ts 的 detail 路由分支;动作上抛经 GpuAppShellOptions.onDetailAction。
 *
 * 旧 DOM 口径对照(App.vue 详情模板,禁改仅参照):
 * - hero 操作文案 read-start:isPdfReadable ? (hasPdfProgress ? '继续原版' : '原版阅读')
 *   : (progress ? '继续阅读' : '开始阅读');
 * - meta 行:`作者 · 分类` + 评分;第二行 `来源 · N 章 · 字数` + 状态标签 +
 *   已在书架(仅书架内) + PDF · 原版(PDF 书);
 * - readtime:`累计 <时长>` + `最后阅读 <日期>`(readMs/updatedAt 任一存在才显示);
 * - 更多菜单四项:模拟阅读 / 缓存 20 章(缓存中…) / 导出 TXT(导出中…) / 导出 EPUB(导出中…);
 * - 目录:标题 + `共 N 章`、当前章 aria-current=page、卷标记行不可点、
 *   分页(查看全部 N 章 / 加载更多 还有 N 章)、toc-loading、chapter-error + 重试;
 * - 底栏:书名 + (第 N 章 · 已读 X% | 还没开始) + 继续阅读按钮。
 *
 * 动作命名说明:导出动作本卡用 'export-txt'/'export-epub'(语义直白);
 * 旧 DOM 的 testid 是 detail-export-start(按钮承载两种格式),接线卡(后续)做映射。
 */

// ---------------------------------------------------------------------------
// 视图类型(全字段可选,缺省安全;宿主只传得到的部分)
// ---------------------------------------------------------------------------

export type GpuDetailPhase = 'loading' | 'ready' | 'empty' | 'error'

export interface GpuDetailProgress {
  /** 已读百分比 0–100。 */
  percent?: number
  chapterTitle?: string
  /** 当前章在目录中的绝对索引(与 tocCurrentIndex 同口径)。 */
  chapterIndex?: number
}

export interface GpuDetailBook {
  id?: string
  name: string
  author?: string
  /** 分类(旧 DOM kind,缺省 '小说')。 */
  category?: string
  /** 评分文本(旧 DOM rating,空则不画)。 */
  rating?: string
  originName?: string
  /** 章节数(旧 DOM chapters.length || totalChapterNum || '…');缺省画 '…'。 */
  chapterCount?: number
  wordCount?: string
  /** 状态标签(旧 DOM bookStatus 文本)。 */
  statusLabel?: string
  coverUrl?: string
  intro?: string
  /** 已在书架(旧 DOM currentBook.id 存在 → 显示「已在书架」标签)。 */
  inShelf?: boolean
  /** PDF 书(旧 DOM isPdfBook → 显示「PDF · 原版」标签)。 */
  isPdf?: boolean
  /** PDF 原版可读(read-text 按钮显示、read-start 走原版口径)。 */
  isPdfReadable?: boolean
  /** 已有 PDF 阅读进度(read-start 文案「继续原版」vs「原版阅读」)。 */
  hasPdfProgress?: boolean
  /** 累计阅读毫秒(readtime)。 */
  readMs?: number
  /** 最后阅读时间戳(ms;场景内格式化为「M月D日」)。 */
  lastReadAt?: number
  /** 最后阅读文本(宿主已格式化时直传;优先于 lastReadAt)。 */
  lastReadLabel?: string
  simulateEnabled?: boolean
  simulatedChapters?: number
  /** 本地来源(不显示「换源」)。 */
  isLocal?: boolean
  progress?: GpuDetailProgress | null
}

export interface GpuDetailChapter {
  id: string
  title: string
  /** 卷标记行(不可点、无章节节点)。 */
  isVolume?: boolean
}

/** 下载/导出任务(#t207b;旧 DOM downloadJob/mediaJob/exportJob 同构)。 */
export interface GpuDetailJob {
  /** queued/running/paused/done/cancelled/failed 或宿主自定义文案。 */
  status?: string
  completed?: number
  total?: number
  failed?: number
  skipped?: number
  bytes?: number
  /** 暂停/失败原因(paused 且 error==='宿主重启' 时文案特殊)。 */
  error?: string
  /** 导出失败章标题列表(超过 8 条截断展示)。 */
  failedChapters?: string[]
  /** 导出格式(export-retry/重新导出口径)。 */
  format?: 'txt' | 'epub' | 'pdf'
  /** 导出所选字体(重新导出口径)。 */
  fontId?: string
}

/** 已下载汇总(旧 DOM downloadSummary/mediaSummary)。 */
export interface GpuDetailSummary {
  downloaded?: number
  total?: number
  bytes?: number
  failed?: number
  skipped?: number
  job?: GpuDetailJob | null
}

/** 离线下载面板视图(download 面板)。 */
export interface GpuDetailDownloadView {
  /** rest=从当前章到末尾 / all=整本 / range=指定起止。 */
  scope?: 'rest' | 'all' | 'range'
  from?: number
  to?: number
  job?: GpuDetailJob | null
  summary?: GpuDetailSummary | null
  /** 面板内忙(开始/取消等动作进行中;旧 downloadBusy)。 */
  busy?: boolean
  /** 删除进行中(旧 downloadDeleting)。 */
  deleting?: boolean
  /** 删除确认态展开。 */
  confirmOpen?: boolean
}

/** 离线媒体面板视图(media 面板)。 */
export interface GpuDetailMediaView {
  /** current=当前章 / all=整本 / range=指定起止。 */
  scope?: 'current' | 'all' | 'range'
  from?: number
  to?: number
  job?: GpuDetailJob | null
  summary?: GpuDetailSummary | null
  /** 配额警告文案(非空才显示)。 */
  quotaWarning?: string
  /** 媒体类型(单位口径:image→章,其余→个)。 */
  kind?: 'image' | 'audio' | 'video'
  busy?: boolean
  deleting?: boolean
  confirmOpen?: boolean
}

/** 导出面板字体选项(旧 customFonts)。 */
export interface GpuDetailExportFont {
  id: string
  name: string
}

/** 导出产物链接(旧 exportDownload/exportFailedDownload)。 */
export interface GpuDetailExportDownload {
  url?: string
  fileName?: string
}

/** 导出面板视图(export 面板)。 */
export interface GpuDetailExportView {
  job?: GpuDetailJob | null
  download?: GpuDetailExportDownload | null
  failedDownload?: GpuDetailExportDownload | null
  fonts?: GpuDetailExportFont[]
  /** 当前选中字体 id(空=未选择)。 */
  fontId?: string
  message?: string
  webdavMessage?: string
  busy?: boolean
}

export interface GpuDetailView {
  /** 缺省 'ready'。 */
  phase?: GpuDetailPhase
  /** phase='error' 时的可读文案。 */
  error?: string
  /** phase='ready' 时的书;缺省按空态处理。 */
  book?: GpuDetailBook | null
  toc?: GpuDetailChapter[]
  /** 目录已加载页数(× DETAIL_PAGE_SIZE = 已显示行数;宿主回声优先)。 */
  tocLoadedPages?: number
  /** 目录展开全部(宿主回声优先)。 */
  tocExpanded?: boolean
  /** 当前章绝对索引(aria-current=page 口径)。 */
  tocCurrentIndex?: number
  tocLoading?: boolean
  tocError?: string
  /** 全局忙(所有动作禁用)。 */
  busy?: boolean
  /** 按动作禁用(如 cache-book / retry-chapters / export-*)。 */
  busyActions?: string[]
  /** 文件 sheet 开(宿主回声;场景点击时本地乐观开合并上抛 open-files/close-files)。 */
  filesOpen?: boolean
  /** 「缓存 20 章」忙(sheet 内按钮文案「缓存中…」并禁用;旧 cacheBusy)。 */
  cacheBusy?: boolean
  /** 旧版 PDF 缺原文件提示文案(非空才画;详情页正文)。 */
  pdfReimportHint?: string
  /** 离线下载面板。 */
  download?: GpuDetailDownloadView | null
  /** 离线媒体面板。 */
  media?: GpuDetailMediaView | null
  /** 导出面板。 */
  export?: GpuDetailExportView | null
  /** 换源弹窗(宿主回声驱动;缺省 null=不渲染,#t207d)。 */
  switch?: GpuDetailSwitchView | null
  /** 模拟阅读弹窗(宿主回声驱动;缺省 null=不渲染,#t207d)。 */
  simulate?: GpuDetailSimulateView | null
}

/** 换源候选行(旧 switchCandidates 元素口径,App.vue@2101219 L13548–13562)。 */
export interface GpuDetailSwitchCandidate {
  sourceUrl: string
  bookUrl: string
  name: string
  author?: string
  sourceName?: string
  latestChapter?: string
  sameAuthor?: boolean
  possiblyNotSameBook?: boolean
  chapterCount?: number
}

/** 换源单源失败(旧 switchErrors 元素口径)。 */
export interface GpuDetailSwitchError {
  sourceUrl: string
  message: string
}

/** 换源预览书目(旧 switchPreview.book 口径)。 */
export interface GpuDetailSwitchPreviewBook {
  name: string
  author?: string
  sourceName?: string
  intro?: string
}

/** 换源预览章节行(旧 switchPreview.chapters 元素口径)。 */
export interface GpuDetailSwitchPreviewChapter {
  url?: string
  title: string
}

/** 换源预览(旧 switchPreview 口径;previewKey 命中哪行候选)。 */
export interface GpuDetailSwitchPreview {
  book: GpuDetailSwitchPreviewBook
  chapterCount?: number
  latestChapter?: string
  chapters?: GpuDetailSwitchPreviewChapter[]
}

/** 换源弹窗视图(全可选;open=false 或缺省=不渲染)。 */
export interface GpuDetailSwitchView {
  open: boolean
  /** 搜索中(头部「搜索中…」+正文「正在搜索其他书源…」、候选隐藏)。 */
  loading?: boolean
  /** 确认换源中(确认键禁用+「切换中…」、取消禁用)。 */
  busy?: boolean
  /** 预览加载中(预览栏「加载预览…」、确认键禁用)。 */
  previewBusy?: boolean
  candidates?: GpuDetailSwitchCandidate[]
  errors?: GpuDetailSwitchError[]
  preview?: GpuDetailSwitchPreview | null
  /** 选中候选 key(`${sourceUrl}|${bookUrl}`;命中行画选中态)。 */
  previewKey?: string
  /** 整板错误文案(switch-error;旧 switchError)。 */
  error?: string
}

/** 模拟阅读草稿(旧 simulateDraft 口径;宿主回声优先)。 */
export interface GpuDetailSimulateDraft {
  enabled?: boolean
  startDate?: string
  startChapter?: number
  dailyChapters?: number
}

/** 模拟阅读弹窗视图(open=false 或缺省=不渲染)。 */
export interface GpuDetailSimulateView {
  open: boolean
  /** 保存中(保存键禁用;字段只读口径同卡)。 */
  busy?: boolean
  draft?: GpuDetailSimulateDraft
}

/**
 * 详情动作(上抛 onDetailAction)。命名稳定,改动需同步 e2e 断言与接线卡:
 * - read-start / read-text / add-shelf / switch-source:hero 主操作;
 * - simulate / cache-book / export-txt / export-epub:更多菜单四项;
 * - open-files:顶栏「文件」;
 * - open-chapter:目录章节行,payload=JSON.stringify({id,index})(GpuDetailChapterPayload);
 * - toc-more / toc-expand:目录分页(场景内乐观推进本地页数/展开态,再上抛);
 * - retry-chapters:目录错误卡重试;
 * - intro-toggle:简介开合(场景内本地开合,同时上抛);
 * - back:顶栏返回(宿主决定去向);nav-shelf:回书架(宿主侧导航);
 * - retry-detail:详情加载失败/空态重试。
 *
 * #t207b 新增(文件 sheet + 三面板;payload 约定见各项):
 * - close-files:遮罩/✕/Escape 关 sheet(无 payload;宿主回声 filesOpen=false);
 * - download-scope-change / media-scope-change:payload=scope 字符串('rest'|'all'|'range'|'current');
 * - download-range-change / media-range-change:payload=JSON.stringify({which:'from'|'to',value})(已钳 1..chapterCount);
 * - download-start / media-start:payload=JSON.stringify({scope,from,to})(from/to 非 range 时为 null);
 * - download-pause / download-resume / download-cancel / download-retry:无 payload;
 * - delete-downloads-open / delete-downloads-cancel / delete-downloads-confirm:无 payload;
 * - media-pause / media-resume / media-cancel / media-retry:无 payload;
 * - media-delete-open / media-delete-cancel / media-delete-confirm:无 payload;
 * - export-start:payload=JSON.stringify({format:'txt'|'epub'|'pdf',fontId});
 * - export-font-change:payload=fontId 字符串(原生 select 选择);
 * - export-cancel / export-webdav:无 payload;
 * - export-retry:「重新导出」,payload=JSON.stringify({format,fontId})(取当前 job);
 * - export-download / export-failed-download:payload=JSON.stringify({url,fileName})。
 *
 * #t207d 新增(换源/模拟阅读弹窗;已有 switch-source/simulate 是「请求打开」,
 * 下列是弹窗内的交互,弹窗开合以视图 switch.open/simulate.open 回声为准):
 * - close-switch:遮罩/✕/取消/Escape 关换源弹窗(无 payload);
 * - switch-candidate:候选行点击(预览),payload=JSON.stringify({sourceUrl,bookUrl});
 * - switch-confirm:确认换源,无 payload(宿主取当前 previewKey 对应候选);
 * - close-simulate:遮罩/✕/Escape 关模拟弹窗(无 payload);
 * - simulate-toggle:复选框切换,payload='on'|'off' 字符串(勾选上抛 'on';
 *   不用布尔字面量避免 JSON/事件通道口径歧义);
 * - simulate-field:表单字段改值,payload=JSON.stringify({field:'startDate'|'startChapter'|'dailyChapters',value:string})(value 为输入框原始字符串,钳制在宿主 saveSimulate 口径);
 * - simulate-save:保存,无 payload(宿主取当前 draft)。
 */
export type GpuDetailAction =
  | 'read-start'
  | 'read-text'
  | 'add-shelf'
  | 'switch-source'
  | 'simulate'
  | 'cache-book'
  | 'export-txt'
  | 'export-epub'
  | 'open-files'
  | 'close-files'
  | 'open-chapter'
  | 'toc-more'
  | 'toc-expand'
  | 'toc-load-more'
  | 'retry-chapters'
  | 'intro-toggle'
  | 'back'
  | 'nav-shelf'
  | 'retry-detail'
  | 'download-scope-change'
  | 'download-range-change'
  | 'download-start'
  | 'download-pause'
  | 'download-resume'
  | 'download-cancel'
  | 'download-retry'
  | 'delete-downloads-open'
  | 'delete-downloads-cancel'
  | 'delete-downloads-confirm'
  | 'media-scope-change'
  | 'media-range-change'
  | 'media-start'
  | 'media-pause'
  | 'media-resume'
  | 'media-cancel'
  | 'media-retry'
  | 'media-delete-open'
  | 'media-delete-cancel'
  | 'media-delete-confirm'
  | 'export-start'
  | 'export-font-change'
  | 'export-cancel'
  | 'export-retry'
  | 'export-webdav'
  | 'export-download'
  | 'export-failed-download'
  | 'close-switch'
  | 'switch-candidate'
  | 'switch-confirm'
  | 'close-simulate'
  | 'simulate-toggle'
  | 'simulate-field'
  | 'simulate-save'

/** open-chapter 动作 payload 结构(序列化后上抛)。 */
export interface GpuDetailChapterPayload {
  id: string
  index: number
}

/** 目录搜索原生输入字段 id(场景镜像 tocQueryMirror;mount 层接 NativeInputLayer)。 */
export const DETAIL_TOC_SMART_FIELD = 'detail-toc-smart'

/** #t207b 文件 sheet 原生字段 id(范围起止 ×2、导出字体 select)。 */
export const DETAIL_DOWNLOAD_FROM_FIELD = 'detail-download-from'
export const DETAIL_DOWNLOAD_TO_FIELD = 'detail-download-to'
export const DETAIL_MEDIA_FROM_FIELD = 'detail-media-from'
export const DETAIL_MEDIA_TO_FIELD = 'detail-media-to'
export const DETAIL_EXPORT_FONT_FIELD = 'detail-export-font'

/** #t207d 模拟阅读表单原生字段 id(NativeFieldKind 只有 input/textarea/select;
 *  日期字段用 kind:'input',值口径 'YYYY-MM-DD'(旧 input type=date 的 value 格式);
 *  两个数字字段用 kind:'input',值口径十进制整数字符串(min=0 / min=1 钳制在宿主)。 */
export const DETAIL_SIMULATE_DATE_FIELD = 'detail-simulate-date'
export const DETAIL_SIMULATE_START_CHAPTER_FIELD = 'detail-simulate-start-chapter'
export const DETAIL_SIMULATE_DAILY_FIELD = 'detail-simulate-daily'

/** simulate-field 载荷 field 名(与旧 simulateDraft 键一致)。 */
export type GpuDetailSimulateField = 'startDate' | 'startChapter' | 'dailyChapters'

/** 字段 id → draft 字段名(simulate-field payload 用;未收录 id 不分派)。 */
export const DETAIL_SIMULATE_FIELD_MAP: Readonly<Record<string, GpuDetailSimulateField>> = {
  [DETAIL_SIMULATE_DATE_FIELD]: 'startDate',
  [DETAIL_SIMULATE_START_CHAPTER_FIELD]: 'startChapter',
  [DETAIL_SIMULATE_DAILY_FIELD]: 'dailyChapters',
}

/** 目录每页行数(旧 DOM 分页口径)。 */
export const DETAIL_PAGE_SIZE = 20

/** #t207b 文件 sheet 头部高度(标题行 + 关闭按钮;布局纯函数口径)。 */
export const SHEET_HEADER_H = 56

// ---------------------------------------------------------------------------
// 纯函数
// ---------------------------------------------------------------------------

/** 视图归一:全字段补安全缺省(宿主传 null/undefined 也不崩)。 */
export function normalizeDetailView(view: GpuDetailView | null | undefined): GpuDetailView {
  const v = view ?? {}
  return {
    phase: v.phase ?? 'ready',
    error: v.error ?? '',
    book: v.book ?? null,
    toc: Array.isArray(v.toc) ? v.toc : [],
    tocLoadedPages: typeof v.tocLoadedPages === 'number' && v.tocLoadedPages >= 1 ? Math.floor(v.tocLoadedPages) : 1,
    tocExpanded: !!v.tocExpanded,
    tocCurrentIndex: typeof v.tocCurrentIndex === 'number' ? v.tocCurrentIndex : undefined,
    tocLoading: !!v.tocLoading,
    tocError: v.tocError ?? '',
    busy: !!v.busy,
    busyActions: Array.isArray(v.busyActions) ? v.busyActions : [],
    filesOpen: !!v.filesOpen,
    cacheBusy: !!v.cacheBusy,
    pdfReimportHint: v.pdfReimportHint ?? '',
    download: v.download ?? null,
    media: v.media ?? null,
    export: v.export ?? null,
    // #t207d 换源/模拟弹窗:缺省 null=不渲染;有值补全布尔/数组/串缺省。
    switch: v.switch
      ? {
          open: !!v.switch.open,
          loading: !!v.switch.loading,
          busy: !!v.switch.busy,
          previewBusy: !!v.switch.previewBusy,
          candidates: Array.isArray(v.switch.candidates) ? v.switch.candidates : [],
          errors: Array.isArray(v.switch.errors) ? v.switch.errors : [],
          preview: v.switch.preview ?? null,
          previewKey: v.switch.previewKey ?? '',
          error: v.switch.error ?? '',
        }
      : null,
    simulate: v.simulate
      ? {
          open: !!v.simulate.open,
          busy: !!v.simulate.busy,
          draft: v.simulate.draft ?? {},
        }
      : null,
  }
}

/** 动作禁用判定:全局 busy 或 busyActions 点名该动作。 */
export function detailActionBusy(view: GpuDetailView | null | undefined, action: string): boolean {
  const v = view ?? null
  if (!v) return false
  if (v.busy) return true
  return Array.isArray(v.busyActions) && v.busyActions.includes(action)
}

/** read-start 文案(旧 DOM 口径,见文件头)。 */
export function detailReadStartLabel(book: GpuDetailBook): string {
  if (book.isPdfReadable) return book.hasPdfProgress ? '继续原版' : '原版阅读'
  return book.progress ? '继续阅读' : '开始阅读'
}

/** meta 第一行:`作者 · 分类`(评分单独画芯片)。 */
export function detailMeta1Label(book: GpuDetailBook): string {
  return `${book.author || '未知作者'} · ${book.category || '小说'}`
}

/** meta 第二行:`来源 · N 章 · 字数`(字数缺省省略;章节数缺省 '…')。 */
export function detailMeta2Label(book: GpuDetailBook): string {
  const parts = [book.originName || '—', `${book.chapterCount ?? '…'} 章`]
  if (book.wordCount) parts.push(book.wordCount)
  return parts.join(' · ')
}

/**
 * 标签行(旧 DOM mo-tag 序列):状态标签、已在书架(仅书架内)、PDF · 原版(PDF 书)。
 * 返回 [{id,text}],id 供语义节点固定命名。
 */
export function detailPills(book: GpuDetailBook): Array<{ id: string; text: string }> {
  const pills: Array<{ id: string; text: string }> = []
  if (book.statusLabel) pills.push({ id: 'detail-status-tag', text: book.statusLabel })
  if (book.inShelf) pills.push({ id: 'detail-in-shelf', text: '已在书架' })
  if (book.isPdf) pills.push({ id: 'pdf-tag', text: 'PDF · 原版' })
  return pills
}

/** formatReadingDuration 纯函数副本(src/core 禁 import;口径逐行对齐 stats.ts)。 */
export function detailFormatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 分'
  if (ms < 60_000) return '<1 分'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} 分`
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
}

/** formatStatDate 纯函数副本(App.vue 口径:本年「M月D日」,跨年「Y年M月D日」;空/NaN→'—')。 */
export function detailFormatStatDate(value: number | string | undefined, now?: number): string {
  if (value === undefined || value === null || value === '') return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const nowDate = now === undefined ? new Date() : new Date(now)
  const prefix = date.getFullYear() === nowDate.getFullYear() ? '' : `${date.getFullYear()}年`
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日`
}

/** readtime 文本:`累计 <时长>` + `最后阅读 <日期>`(两者皆无 → null,不显示)。 */
export function detailReadtimeLabel(book: GpuDetailBook, now?: number): string | null {
  const hasReadMs = typeof book.readMs === 'number' && book.readMs > 0
  const hasLast = book.lastReadLabel != null && book.lastReadLabel !== '' || (typeof book.lastReadAt === 'number' && book.lastReadAt > 0)
  if (!hasReadMs && !hasLast) return null
  const parts: string[] = []
  if (hasReadMs) parts.push(`累计 ${detailFormatDuration(book.readMs as number)}`)
  if (hasLast) {
    const label = book.lastReadLabel || detailFormatStatDate(book.lastReadAt, now)
    parts.push(`最后阅读 ${label}`)
  }
  return parts.join(' · ')
}

/** 底栏副文案:progress ? `第 N 章 · 已读 X%` : '还没开始'。 */
export function detailDockLabel(book: GpuDetailBook): string {
  const p = book.progress
  if (!p) return '还没开始'
  const idx = typeof p.chapterIndex === 'number' ? p.chapterIndex : 0
  const pct = typeof p.percent === 'number' ? p.percent : 0
  return `第 ${idx + 1} 章 · 已读 ${pct}%`
}

/** 进度文本:`已读 X%` + 章节名(chapterTitle 优先,缺省「第 N 章」);无进度 → null。 */
export function detailProgressText(book: GpuDetailBook): string | null {
  const p = book.progress
  if (!p) return null
  const pct = typeof p.percent === 'number' ? p.percent : 0
  const chapterText = p.chapterTitle || `第 ${(typeof p.chapterIndex === 'number' ? p.chapterIndex : 0) + 1} 章`
  return `已读 ${pct}% · ${chapterText}`
}

export interface DetailTocRow {
  /** 章节 id(节点命名 detail-chapter-<key>;空 id 回退索引)。 */
  key: string
  title: string
  isVolume: boolean
  /** 在未过滤 chapters 中的绝对索引(open-chapter payload、当前章判定)。 */
  index: number
  current: boolean
}

export interface DetailTocPage {
  rows: DetailTocRow[]
  /** 未过滤总章数。 */
  total: number
  /** 本次可见行数(过滤后分页)。 */
  shown: number
  /** 过滤后还有未显示的行。 */
  hasMore: boolean
}

/**
 * 目录分页纯函数(旧 DOM tocRows/tocLoadedPages/tocFilter 口径):
 * query 非空 → 按标题子串过滤(卷行同样参与过滤);否则全量。
 * 行数恒为 loadedPages × pageSize(旧 DOM filteredChapters 口径:「查看全部」只切
 * 按钮形态不放开全部,「加载更多」逐页递增 loadedPages);expanded 只影响按钮形态
 * 与 meta「已显示」后缀(见 gpu-app-shell.ts 几何)。
 * current = 非卷行且绝对索引 === currentIndex。
 */
export function detailTocPage(input: {
  chapters?: GpuDetailChapter[]
  loadedPages?: number
  expanded?: boolean
  pageSize?: number
  query?: string
  currentIndex?: number
}): DetailTocPage {
  const chapters = Array.isArray(input.chapters) ? input.chapters : []
  const total = chapters.length
  const q = (input.query ?? '').trim()
  const withIdx = chapters
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !q || c.title.includes(q))
  const pageSize = input.pageSize && input.pageSize > 0 ? input.pageSize : DETAIL_PAGE_SIZE
  const pages = Math.max(1, Math.floor(input.loadedPages ?? 1))
  const visible = Math.min(withIdx.length, pages * pageSize)
  const rows: DetailTocRow[] = withIdx.slice(0, visible).map(({ c, i }) => ({
    key: c.id || String(i),
    title: c.title,
    isVolume: !!c.isVolume,
    index: i,
    current: !c.isVolume && input.currentIndex !== undefined && i === input.currentIndex,
  }))
  return { rows, total, shown: visible, hasMore: visible < withIdx.length }
}

// ---------------------------------------------------------------------------
// #t207b 文件 sheet / 三面板纯函数(旧 DOM 口径见各项注释)
// ---------------------------------------------------------------------------

/** 任务运行中(旧 isDownloadRunning/isExportRunning:queued|running)。 */
export function detailJobRunning(job: GpuDetailJob | null | undefined): boolean {
  return job?.status === 'running' || job?.status === 'queued'
}

/** 下载状态文案(旧 downloadStatusText L3807 口径)。 */
export function detailDownloadStatusText(job: GpuDetailJob | null | undefined): string {
  if (!job) return ''
  if (job.status === 'paused') return job.error === '宿主重启' ? '已暂停（宿主重启）' : '已暂停'
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') return '下载中'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status)
}

/** 导出状态文案(旧 exportStatusText L2365 口径;running→「导出中」)。 */
export function detailExportStatusText(job: GpuDetailJob | null | undefined): string {
  if (!job) return ''
  if (job.status === 'paused') return job.error === '宿主重启' ? '已暂停（宿主重启）' : '已暂停'
  if (job.status === 'queued') return '排队中'
  if (job.status === 'running') return '导出中'
  if (job.status === 'done') return '已完成'
  if (job.status === 'cancelled') return '已取消'
  return job.status === 'failed' ? '失败' : String(job.status)
}

/** 进度百分比(旧 downloadPercent L3815 / exportPercent L2399 同式)。 */
function jobPercent(job: GpuDetailJob | null | undefined): number {
  const total = Number(job?.total) || 0
  if (!total) return 0
  const handled = (Number(job?.completed) || 0) + (Number(job?.failed) || 0) + (Number(job?.skipped) || 0)
  return Math.max(0, Math.min(100, Math.round((handled / total) * 100)))
}
export const detailDownloadPercent = jobPercent
export const detailExportPercent = jobPercent

/** 字节格式化(旧 formatBytes L3435 口径)。 */
export function detailFormatBytes(value: number | undefined | null): string {
  const size = Number(value) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 / 1024).toFixed(1)} MB`
  if (size < 1024 ** 4) return `${(size / 1024 ** 3).toFixed(1)} GB`
  return `${(size / 1024 ** 4).toFixed(2)} TB`
}

/** 媒体单位(旧 mediaUnit:kind==='image' ? '章' : '个')。 */
export function detailMediaUnit(kind: string | undefined | null): string {
  return kind === 'image' ? '章' : '个'
}

/** #t207b-fix2 面板语义文本节点(旧 DOM testid 口径;App.vue@4f60b58)。
 *  status=头部 tag(L10295/10402/10511),仅 job 存在;
 *  summary=正文摘要段落(L10299-10305 / L10406-10412 <p class="mo-download-summary">),
 *  文本与 shell summaryText 逐字同式(含 · 状态/失败/跳过 条件后缀;total 的
 *  book 回落属宿主侧,此函数只取 summary.total);export 节无 summary 节点。
 *  头部 hint(L10296/10403)本无 testid,不挂语义 id。 */
export function detailPanelTextNodes(
  view: GpuDetailView | null | undefined,
): Array<{ id: string; role: 'status'; name: string }> {
  const out: Array<{ id: string; role: 'status'; name: string }> = []
  const summarySuffix = (
    job: GpuDetailJob | null | undefined,
    failed: number | undefined,
    skipped: number | undefined,
  ): string =>
    (job ? ` · ${detailDownloadStatusText(job)}` : '') +
    (failed ? ` · 失败 ${failed}` : '') +
    (skipped ? ` · 跳过 ${skipped}` : '')
  const dl = view?.download
  if (dl) {
    if (dl.job) out.push({ id: 'download-status', role: 'status', name: detailDownloadStatusText(dl.job) })
    out.push({
      id: 'download-summary', role: 'status',
      name: `已下载 ${dl.summary?.downloaded ?? 0}/${dl.summary?.total || 0} 章 · 占用 ${detailFormatBytes(dl.summary?.bytes ?? 0)}` +
        summarySuffix(dl.summary?.job, dl.summary?.failed, dl.summary?.skipped),
    })
  }
  const md = view?.media
  if (md) {
    if (md.job) out.push({ id: 'media-download-status', role: 'status', name: detailDownloadStatusText(md.job) })
    out.push({
      id: 'media-download-summary', role: 'status',
      name: `已离线 ${md.summary?.downloaded ?? 0}/${md.summary?.total || 0} ${detailMediaUnit(md.kind)} · 占用 ${detailFormatBytes(md.summary?.bytes ?? 0)}` +
        summarySuffix(md.summary?.job, md.summary?.failed, md.summary?.skipped),
    })
  }
  const ex = view?.export
  if (ex && ex.job) out.push({ id: 'export-status', role: 'status', name: detailExportStatusText(ex.job) })
  return out
}

/** 导出失败章文案(旧 exportFailedChapters L2374 口径;总数以 failed 为准)。 */
export function detailExportFailedChapters(job: GpuDetailJob | null | undefined): string {
  const list = Array.isArray(job?.failedChapters) ? (job?.failedChapters as string[]) : []
  const total = Number(job?.failed) || list.length
  if (!total) return ''
  if (!list.length) return `共 ${total} 章`
  const shown = list.slice(0, 8).join('、')
  return total > 8 ? `${shown} 等 ${total} 章` : shown
}

/** 范围载荷解析(download-range-change / media-range-change 回声;非法 → null)。 */
export function parseDetailRangePayload(payload: unknown): { which: 'from' | 'to'; value: number } | null {
  if (typeof payload !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const rec = parsed as { which?: unknown; value?: unknown }
  if (rec.which !== 'from' && rec.which !== 'to') return null
  const value = Number(rec.value)
  if (!Number.isFinite(value)) return null
  return { which: rec.which, value }
}

/** 范围值钳制:floor 后钳 [1, max](max<1 → 1;NaN → 1)。 */
export function clampDetailRangeValue(value: number, max: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(1, Math.min(Math.floor(value), Math.max(1, max)))
}

/**
 * 文件 sheet 布局(纯函数;视口坐标):居中面板,高钳到 H-32;
 * contentHeight 为头部以下可滚内容高度,maxScroll = 内容 - (面板高 - 头部)。
 */
export function detailSheetLayout(input: { width: number; height: number; contentHeight: number }): {
  panel: { x: number; y: number; width: number; height: number }
  maxScroll: number
} {
  const panelW = Math.min(560, Math.max(0, input.width - 32))
  const maxH = Math.max(0, input.height - 32)
  const panelH = Math.min(SHEET_HEADER_H + Math.max(0, input.contentHeight), maxH)
  const viewportH = Math.max(0, panelH - SHEET_HEADER_H)
  return {
    panel: {
      x: Math.round((input.width - panelW) / 2),
      y: Math.round((input.height - panelH) / 2),
      width: panelW,
      height: panelH,
    },
    maxScroll: Math.max(0, Math.max(0, input.contentHeight) - viewportH),
  }
}

// ---------------------------------------------------------------------------
// #t207d 换源/模拟阅读弹窗纯函数(旧 DOM 口径对照见函数注释;全部缺省安全)
// ---------------------------------------------------------------------------

/** 部分失败文案(旧 switchErrorText L7188:`${sourceUrl}：${message}` join「；」)。 */
export function detailSwitchErrorText(errors: readonly GpuDetailSwitchError[] | null | undefined): string {
  if (!Array.isArray(errors) || errors.length === 0) return ''
  return errors.map((item) => `${item?.sourceUrl ?? ''}：${item?.message ?? ''}`).join('；')
}

/** 头部计数文案(旧 L13536:switchLoading?'搜索中…':candidates.length+' 个候选')。 */
export function detailSwitchHeadText(loading: boolean, candidateCount: number): string {
  return loading ? '搜索中…' : `${candidateCount} 个候选`
}

/** 候选 key(旧 switchCandidateKey L7192:`${sourceUrl}|${bookUrl}`;缺省空串)。 */
export function detailSwitchCandidateKey(
  candidate: { sourceUrl?: string; bookUrl?: string } | null | undefined,
): string {
  return `${candidate?.sourceUrl ?? ''}|${candidate?.bookUrl ?? ''}`
}

/** 确认键禁用(旧 L13594:disabled="switchBusy || !switchPreview")。 */
export function detailSwitchConfirmDisabled(sw: GpuDetailSwitchView | null | undefined): boolean {
  return !!sw?.busy || !sw?.preview
}

/** 确认键文案(旧 L13597:switchBusy?'切换中…':'确认换源')。 */
export function detailSwitchConfirmLabel(busy: boolean): string {
  return busy ? '切换中…' : '确认换源'
}

/**
 * 模拟草稿归一(旧 saveSimulate L2300 钳制口径):
 * enabled 布尔化;startDate 仅收字符串(旧 openSimulate typeof 判定,缺省空串);
 * startChapter=max(0, Number(x)||0);dailyChapters=max(1, Number(x)||1)。
 * 注意:「今天 YYYY-MM-DD」缺省属宿主 openSimulate 职责,场景不造日期。
 */
export function normalizeSimulateDraft(draft: GpuDetailSimulateDraft | null | undefined): {
  enabled: boolean
  startDate: string
  startChapter: number
  dailyChapters: number
} {
  const d = draft ?? {}
  return {
    enabled: !!d.enabled,
    startDate: typeof d.startDate === 'string' ? d.startDate : '',
    startChapter: Math.max(0, Number(d.startChapter) || 0),
    dailyChapters: Math.max(1, Number(d.dailyChapters) || 1),
  }
}

/** simulate-field 载荷(字段原始字符串值;钳制在宿主)。 */
export function detailSimulateFieldPayload(field: GpuDetailSimulateField, value: string): string {
  return JSON.stringify({ field, value })
}

/** simulate-toggle 载荷:勾选 'on'、取消 'off'(字符串口径,避免布尔序列化歧义)。 */
export function detailSimulateTogglePayload(checked: boolean): 'on' | 'off' {
  return checked ? 'on' : 'off'
}

/** 换源弹窗出现条件:视图显式 open 且详情场景已有书(hero 才有换源入口)。 */
export function detailSwitchVisible(view: GpuDetailView | null | undefined, hasBook: boolean): boolean {
  return hasBook && !!view?.switch?.open
}

/** 模拟阅读弹窗出现条件(同 detailSwitchVisible 口径)。 */
export function detailSimulateVisible(view: GpuDetailView | null | undefined, hasBook: boolean): boolean {
  return hasBook && !!view?.simulate?.open
}
