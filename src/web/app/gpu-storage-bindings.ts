/**
 * GPU 存储页(storage)绑定纯函数(#194 #211 t211e,卡 §2/§3)。
 *
 * 旧 DOM 口径:`src/web/app/App.vue@cb276c2` L11411–11630(storage-pane);
 * 宿主函数逐字同源:L3386 storagePercent、L3401 formatBytes、L3427 exportFilesTotal、
 * L3431 storageBooks、L3435 quotaSourceText、L3460 formatExportTime、L2350 storageQuotaWarning。
 * 本模块只做「原始宿主 refs → 归一视图」的纯变换与文案常量;壳(gpu-app-shell.ts)只读视图,
 * 不改状态(卡 §2:清理/保存等副作用由宿主回写 view 表达)。
 *
 * 与 profile 的关系:gpu-profile-bindings.ts:1190 的 profileFormatBytes 与旧 formatBytes 同源,
 * 但按卡要求不复用不修改(避免 profile 基线变动),此处自定义 formatStorageBytes 自足。
 */

/* ------------------------------------------------------------------ */
/* 动作全集(卡 §3)                                                      */
/* ------------------------------------------------------------------ */

/**
 * 存储页动作全集(14 个)。payload 约定:
 * - export-delete-open/confirm/cancel:JSON `{name}`
 * - quota-save:JSON `{value}`(文本字段输入值,字符串;宿主 Number() 解析)
 * - clear-book-open/confirm/cancel:JSON `{bookId}`
 * - 其余无 payload。
 */
export const STORAGE_ACTIONS = [
  'storage-refresh',
  'export-delete-open',
  'export-delete-confirm',
  'export-delete-cancel',
  'quota-save',
  'clear-book-open',
  'clear-book-confirm',
  'clear-book-cancel',
  'clear-all-caches-open',
  'clear-all-caches-confirm',
  'clear-all-caches-cancel',
  'clear-all-media-open',
  'clear-all-media-confirm',
  'clear-all-media-cancel',
] as const

export type GpuStorageAction = (typeof STORAGE_ACTIONS)[number]


/* ------------------------------------------------------------------ */
/* 文案常量(旧 DOM 逐字,卡 §1/§4)                                      */
/* ------------------------------------------------------------------ */

export const STORAGE_PAGE_TITLE = '空间去哪了'
export const STORAGE_PAGE_SUBTITLE = '文字缓存 · 媒体缓存 · 导出文件'
export const STORAGE_REFRESH_LABEL = '刷新'
export const STORAGE_LOADING_TEXT = '统计中…'

export const STORAGE_OVERVIEW_TITLE = '占用总览'
export const STORAGE_OVERVIEW_TEXT_LABEL = '文字缓存'
export const STORAGE_OVERVIEW_MEDIA_LABEL = '媒体缓存'
export const STORAGE_OVERVIEW_EXPORTS_LABEL = '导出文件'

export const STORAGE_EXPORTS_TITLE = '导出文件'
export const STORAGE_EXPORTS_EMPTY = '还没有导出文件。导出完成后会出现在这里。'
export const STORAGE_DELETE_HINT = '删后不能恢复'

export const STORAGE_QUOTA_TITLE = '媒体配额'
export const STORAGE_QUOTA_HINT = '填 0 用默认或环境变量'
export const STORAGE_QUOTA_UNIT = 'GB'
export const STORAGE_QUOTA_ARIA = '媒体配额（GB）'

export const STORAGE_BOOKS_TITLE = '按书清理'
export const STORAGE_BOOKS_EMPTY = '还没有缓存内容。'
export const STORAGE_PINNED_LABEL = '置顶'
export const STORAGE_BOOK_NAME_FALLBACK = '（未命名）'

export const STORAGE_CLEAR_ALL_TITLE = '全部缓存'
export const STORAGE_CLEAR_ALL_NOTE = '文字与媒体一起清空，书架不受影响'
export const STORAGE_CLEAR_ALL_WARN = '会删掉全部文字与媒体缓存，包括没有索引的旧文件，确认吗？'
export const STORAGE_CLEAR_ALL_LABEL = '清空全部'

export const STORAGE_CLEAR_MEDIA_TITLE = '清空媒体'
export const STORAGE_CLEAR_MEDIA_NOTE = '文字缓存与书架不受影响'
export const STORAGE_CLEAR_MEDIA_WARN = '会删掉全部媒体文件与索引，确认吗？'
export const STORAGE_CLEAR_MEDIA_LABEL = '清空媒体'

export const STORAGE_CONFIRM_EMPTY_LABEL = '确认清空'
export const STORAGE_CONFIRM_DELETE_LABEL = '确认删除'
export const STORAGE_DELETE_LABEL = '删除'
export const STORAGE_CANCEL_LABEL = '取消'
export const STORAGE_SAVE_LABEL = '保存'
export const STORAGE_CLEAR_LABEL = '清理'
export const STORAGE_CONFIRM_CLEAR_LABEL = '确认清理'

/** busy 态按钮文案(旧 DOM:quotaSaving?'保存中…':'保存' 等) */
export const STORAGE_SAVING_LABEL = '保存中…'
export const STORAGE_DELETING_LABEL = '删除中…'
export const STORAGE_CLEANING_LABEL = '清理中…'

/* ------------------------------------------------------------------ */
/* 语义节点 id(旧 data-testid 口径,卡 §4)                               */
/* ------------------------------------------------------------------ */

export const STORAGE_NODE = {
  heading: 'storage-heading',
  sub: 'storage-sub',
  refresh: 'storage-refresh',
  loading: 'storage-loading',
  message: 'storage-message',
  quotaWarning: 'quota-warning',
  overview: 'storage-overview',
  overviewTotal: 'storage-overview-total',
  overviewText: 'storage-overview-text',
  overviewMedia: 'storage-overview-media',
  overviewExports: 'storage-overview-exports',
  exports: 'storage-exports',
  exportsCount: 'storage-exports-count',
  exportsEmpty: 'storage-exports-empty',
  exportFilePrefix: 'export-file-',
  exportConfirmPrefix: 'export-file-confirm-',
  exportCancelPrefix: 'export-file-cancel-',
  exportDeletePrefix: 'export-file-delete-',
  exportReasonPrefix: 'export-file-reason-',
  exportDeleteHint: 'export-delete-hint',
  quota: 'storage-quota',
  quotaSource: 'quota-source',
  quotaNote: 'quota-note',
  quotaInput: 'quota-input',
  quotaUnit: 'quota-unit',
  quotaSave: 'quota-save',
  quotaHint: 'quota-hint',
  books: 'storage-books',
  booksCount: 'storage-books-count',
  booksEmpty: 'storage-books-empty',
  bookPrefix: 'storage-book-',
  bookPinnedSuffix: '-pinned',
  bookTextSuffix: '-text',
  bookMediaSuffix: '-media',
  clearBookPrefix: 'clear-book-',
  clearBookConfirmPrefix: 'clear-book-confirm-',
  clearBookCancelPrefix: 'clear-book-cancel-',
  clearAll: 'storage-clear-all',
  clearAllNote: 'storage-clear-all-note',
  clearAllCaches: 'clear-all-caches',
  clearAllCachesConfirm: 'clear-all-caches-confirm',
  clearAllCachesCancel: 'clear-all-caches-cancel',
  clearAllCachesWarn: 'clear-all-caches-warn',
  clearMedia: 'storage-clear-media',
  clearMediaNote: 'storage-clear-media-note',
  clearAllMedia: 'clear-all-media',
  clearAllMediaConfirm: 'clear-all-media-confirm',
  clearAllMediaCancel: 'clear-all-media-cancel',
  clearAllMediaWarn: 'clear-all-media-warn',
} as const

/* ------------------------------------------------------------------ */
/* 输入 / 归一视图类型(卡 §3:字段可增不可缺)                            */
/* ------------------------------------------------------------------ */

/**
 * 输入:旧宿主 refs 的原始形状(全可选,缺省安全)。
 * 注意 busy 映射(旧 DOM L11563–11595):
 * - 输出 clearAll(「全部缓存」卡)← 输入 clearAllCachesOpen/clearAllCachesBusy(旧 storageClearAllCachesOpen/Busy)
 * - 输出 clearMedia(「清空媒体」卡)← 输入 clearAllOpen/clearAllBusy(旧 storageClearAllOpen/Busy)
 */
export interface StorageViewInput {
  busy?: boolean
  message?: string
  /** #t217 R4:远程 usage 载荷(形状由 isObj 收窄链保证,不用 any)。 */
  usage?: unknown
  /** #t217 R4:远程导出文件列表(逐项 isObj 收窄)。 */
  exportFiles?: unknown[]
  deleteTarget?: string
  deleting?: string
  quotaDraft?: number | string
  quotaSaving?: boolean
  clearBook?: string
  clearing?: string
  clearAllOpen?: boolean
  clearAllBusy?: boolean
  clearAllCachesOpen?: boolean
  clearAllCachesBusy?: boolean
}

export interface GpuStorageOverviewItem {
  key: 'text' | 'media' | 'exports'
  label: string
  valueText: string
  metaText: string
  percent: number
}

export interface GpuStorageView {
  busy: boolean
  message: string
  quotaWarning: string
  /** busy 且无 usage(旧 DOM v-if="storageBusy && !storageUsage") */
  loading: boolean
  overview: {
    totalText: string
    items: GpuStorageOverviewItem[]
  }
  exports: {
    countText: string
    empty: boolean
    rows: {
      name: string
      displayName: string
      metaText: string
      deletable: boolean
      reason: string
      confirming: boolean
      deleting: boolean
    }[]
  }
  quota: {
    sourceText: string
    currentText: string
    draft: number
    saving: boolean
  }
  books: {
    countText: string
    empty: boolean
    rows: {
      bookId: string
      name: string
      pinned: boolean
      textText: string
      mediaText: string
      confirming: boolean
      clearing: boolean
    }[]
  }
  clearAll: { open: boolean; busy: boolean }
  clearMedia: { open: boolean; busy: boolean }
}

/* ------------------------------------------------------------------ */
/* 纯函数助手(与旧宿主逐字同源,卡 §2)                                   */
/* ------------------------------------------------------------------ */

// #t217 R4:any → unknown:收窄后的字段仍由消费点 str/num/Number/isObj 显式收窄。
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown): string =>
  typeof v === 'string' ? v : v == null ? '' : String(v)

/** Number(v)||0 语义的有限数兜底(怪值 'yes'/NaN → 0) */
const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * 旧 formatBytes(App.vue L3401)逐字同源:
 * <1024 → `${size} B`;<1024² → KB(1 位);<1024³ → MB(1 位);<1024⁴ → GB(1 位);否则 TB(2 位)。
 * 入参兜底 Number(value)||0(旧行为:NaN/undefined → 0)。
 */
export function formatStorageBytes(value: unknown): string {
  const size = Number(value) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 / 1024).toFixed(1)} MB`
  if (size < 1024 ** 4) return `${(size / 1024 ** 3).toFixed(1)} GB`
  return `${(size / 1024 ** 4).toFixed(2)} TB`
}

/**
 * 旧 storagePercent(App.vue L3386)逐字同源(旧版 total 由闭包捕获,此处显式传入):
 * total/value 任一为 0 → 0;否则 min(100, max(2, round(value/total*100)))。
 */
export function storagePercent(value: unknown, totalBytes: unknown): number {
  const total = Number(totalBytes || 0)
  const v = Number(value || 0)
  if (!total || !v) return 0
  return Math.min(100, Math.max(2, Math.round((v / total) * 100)))
}

/** 旧 formatExportTime(App.vue L3460)逐字同源:0/无效 → '';否则本地时区 MM-DD HH:mm(pad2)。 */
export function formatExportTime(ms: unknown): string {
  const value = Number(ms) || 0
  if (!value) return ''
  const date = new Date(value)
  const pad = (p: number) => String(p).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 旧 quotaSourceText(App.vue L3435)逐字同源:env→环境变量;settings→设置;其它→默认。 */
export function quotaSourceTextOf(source: unknown): string {
  if (source === 'env') return '环境变量'
  if (source === 'settings') return '设置'
  return '默认'
}

/**
 * 旧 storageQuotaWarning(App.vue L2350)逐字同源:
 * 无配额或 used/quota < 0.8 → '';否则「媒体缓存已用 N%，接近配额，建议按书清理」。
 */
export function storageQuotaWarningOf(usage: unknown): string {
  const u = isObj(usage) ? usage : {}
  const media = isObj(u.media) ? u.media : {}
  const quota = isObj(u.quota) ? u.quota : {}
  const used = Number(media.bytes ?? 0)
  const q = Number(quota.bytes ?? 0)
  if (!q || used / q < 0.8) return ''
  return `媒体缓存已用 ${Math.round((used / q) * 100)}%，接近配额，建议按书清理`
}

/** 旧 exportFilesTotal(App.vue L3427)逐字同源:reduce 求和,Number(f?.size)||0。 */
export function exportFilesTotalOf(files: unknown): number {
  const list = Array.isArray(files) ? files : []
  // #t217 R4:f?.size 的 any 直取改 isObj 收窄(非对象/数组/null → undefined,与 f?.size 同值)。
  return list.reduce((s: number, f: unknown) => s + (Number(isObj(f) ? f.size : undefined) || 0), 0)
}

/** 旧 storageBooks(App.vue L3431)逐字同源:Array.isArray(usage?.books) ? usage.books : []。 */
/** #t217 R4:返回 unknown[](消费点逐项 isObj 收窄),不用 any[]。 */
export function storageBooksOf(usage: unknown): unknown[] {
  const u = isObj(usage) ? usage : {}
  return Array.isArray(u.books) ? u.books : []
}

/** 媒体配额说明行(旧 DOM:「当前生效 X，超过后按最久未读整本清理。」) */
export function storageQuotaNoteOf(currentText: string): string {
  return `当前生效 ${currentText}，超过后按最久未读整本清理。`
}

/* ------------------------------------------------------------------ */
/* buildStorageView:缺省安全 + 幂等(卡 §3)                              */
/* ------------------------------------------------------------------ */

/** 是否已是归一视图(幂等入口判别:含归一特有的嵌套结构) */
function isGpuStorageView(v: unknown): v is GpuStorageView {
  if (!isObj(v)) return false
  const overview = v.overview
  const exports = v.exports
  const quota = v.quota
  const books = v.books
  return (
    isObj(overview) && Array.isArray(overview.items) &&
    isObj(exports) && Array.isArray(exports.rows) &&
    isObj(quota) &&
    isObj(books) && Array.isArray(books.rows) &&
    isObj(v.clearAll) && isObj(v.clearMedia)
  )
}

/** 归一视图上的恒等重建:值已归一,深等价不变(幂等保证) */
function rebuildFromView(v: GpuStorageView): GpuStorageView {
  return {
    busy: v.busy === true,
    message: str(v.message),
    quotaWarning: str(v.quotaWarning),
    loading: v.loading === true,
    overview: {
      totalText: str(v.overview.totalText),
      items: v.overview.items.map((it) => ({
        key: it.key === 'media' || it.key === 'exports' ? it.key : 'text',
        label: str(it.label),
        valueText: str(it.valueText),
        metaText: str(it.metaText),
        percent: Math.min(100, Math.max(0, Math.round(num(it.percent)))),
      })),
    },
    exports: {
      countText: str(v.exports.countText),
      empty: v.exports.empty === true,
      rows: v.exports.rows.map((r) => ({
        name: str(r.name),
        displayName: str(r.displayName),
        metaText: str(r.metaText),
        deletable: r.deletable === true,
        reason: str(r.reason),
        confirming: r.confirming === true,
        deleting: r.deleting === true,
      })),
    },
    quota: {
      sourceText: str(v.quota.sourceText),
      currentText: str(v.quota.currentText),
      draft: num(v.quota.draft),
      saving: v.quota.saving === true,
    },
    books: {
      countText: str(v.books.countText),
      empty: v.books.empty === true,
      rows: v.books.rows.map((r) => ({
        bookId: str(r.bookId),
        name: str(r.name),
        pinned: r.pinned === true,
        textText: str(r.textText),
        mediaText: str(r.mediaText),
        confirming: r.confirming === true,
        clearing: r.clearing === true,
      })),
    },
    clearAll: { open: v.clearAll.open === true, busy: v.clearAll.busy === true },
    clearMedia: { open: v.clearMedia.open === true, busy: v.clearMedia.busy === true },
  }
}

/** quotaDraft 归一:number/数字串 → number;'yes'/null/undefined/NaN → 0(宿主保存时仍 Number() 复验) */
function normalizeDraft(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * 原始宿主 refs → 归一视图。缺省安全(无 usage → 0/空/空态)、幂等
 * (buildStorageView(buildStorageView(x)) 深等价)、怪值兜底不抛。
 * 幂等:输入已是归一视图时走恒等重建分支。
 */
export function buildStorageView(input: StorageViewInput | null): GpuStorageView {
  if (isGpuStorageView(input)) return rebuildFromView(input)
  const src = isObj(input) ? input : {}
  const busy = src.busy === true
  const usage = isObj(src.usage) ? src.usage : null

  const total = isObj(usage?.total) ? usage!.total : {}
  const text = isObj(usage?.text) ? usage!.text : {}
  const media = isObj(usage?.media) ? usage!.media : {}
  const exportsU = isObj(usage?.exports) ? usage!.exports : {}
  const quota = isObj(usage?.quota) ? usage!.quota : {}

  const items: GpuStorageOverviewItem[] = [
    {
      key: 'text',
      label: STORAGE_OVERVIEW_TEXT_LABEL,
      valueText: formatStorageBytes(text.bytes),
      metaText: `${num(text.files)} 个文件`,
      percent: storagePercent(text.bytes, total.bytes),
    },
    {
      key: 'media',
      label: STORAGE_OVERVIEW_MEDIA_LABEL,
      valueText: formatStorageBytes(media.bytes),
      metaText: `${num(media.entries)} 章 · ${num(media.books)} 本`,
      percent: storagePercent(media.bytes, total.bytes),
    },
    {
      key: 'exports',
      label: STORAGE_OVERVIEW_EXPORTS_LABEL,
      valueText: formatStorageBytes(exportsU.bytes),
      metaText: `${num(exportsU.files)} 个文件`,
      percent: storagePercent(exportsU.bytes, total.bytes),
    },
  ]

  const exportFiles = Array.isArray(src.exportFiles) ? src.exportFiles : []
  const deleteTarget = str(src.deleteTarget)
  const deletingName = str(src.deleting)
  const exportRows = exportFiles.map((file, i) => {
    const f = isObj(file) ? file : {}
    // 无 name 时兜底 file-N(安全,不抛;旧 DOM 会渲染 undefined,壳语义节点 name 不得为空)
    const name = str(f.name) || `file-${i}`
    return {
      name,
      displayName: str(f.displayName) || name,
      metaText: `${formatStorageBytes(f.size)} · ${formatExportTime(f.mtimeMs)}`,
      deletable: Boolean(f.deletable),
      reason: str(f.reason),
      confirming: deleteTarget !== '' && deleteTarget === name,
      deleting: deletingName !== '' && deletingName === name,
    }
  })

  const books = storageBooksOf(usage)
  const clearBook = str(src.clearBook)
  const clearingId = str(src.clearing)
  const bookRows = books.map((book, i) => {
    const b = isObj(book) ? book : {}
    const bookId = str(b.bookId) || `book-${i}`
    return {
      bookId,
      name: str(b.name) || STORAGE_BOOK_NAME_FALLBACK,
      pinned: b.pinned === true,
      textText: `文字 ${formatStorageBytes(b.textBytes)} · ${num(b.textCount)} 章`,
      mediaText: `媒体 ${formatStorageBytes(b.mediaBytes)} · ${num(b.mediaCount)} 章`,
      confirming: clearBook !== '' && clearBook === bookId,
      clearing: clearingId !== '' && clearingId === bookId,
    }
  })

  return {
    busy,
    message: str(src.message),
    quotaWarning: storageQuotaWarningOf(usage),
    loading: busy && !usage,
    overview: {
      totalText: `${formatStorageBytes(total.bytes)} · ${num(total.files)} 个文件`,
      items,
    },
    exports: {
      countText: `${exportFiles.length} 个 · ${formatStorageBytes(exportFilesTotalOf(exportFiles))}`,
      empty: exportFiles.length === 0,
      rows: exportRows,
    },
    quota: {
      sourceText: quotaSourceTextOf(quota.source),
      currentText: formatStorageBytes(quota.bytes),
      draft: normalizeDraft(src.quotaDraft),
      saving: src.quotaSaving === true,
    },
    books: {
      countText: `${bookRows.length} 本有缓存`,
      empty: bookRows.length === 0,
      rows: bookRows,
    },
    // 卡 §3 busy 映射:clearAll(全部缓存)←clearAllCaches*;clearMedia(清空媒体)←clearAll*
    clearAll: { open: src.clearAllCachesOpen === true, busy: src.clearAllCachesBusy === true },
    clearMedia: { open: src.clearAllOpen === true, busy: src.clearAllBusy === true },
  }
}
