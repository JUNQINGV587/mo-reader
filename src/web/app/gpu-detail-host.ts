/**
 * #194 t207c:GPU 详情宿主映射(纯函数;单测 test/gpu-detail-host.test.js)。
 *
 * 旧 App.vue 详情模板(L10194–10692)的每个绑定 → GpuDetailView(gpu-detail-bindings.ts 契约)。
 * App 接线层(runDetailAction)负责调宿主函数;本模块只做无副作用映射。
 *
 * 口径约定:
 * - src/core 禁止 import(同 gpu-detail-bindings.ts 头注释规则);模拟章数、
 *   时间格式化等 core 依赖由宿主算好放进 input(simulatedChapters/lastReadLabel)。
 * - view.busy 保持缺省:旧 DOM 详情动作从不被全局 busy 禁用(只有 cacheBusy/
 *   exportBusy/chapterRetrying 与面板内 busy 各自点名),全局 busy 仅驱动 tocLoading。
 * - tocCurrentIndex 入参已是显示序(App computed 各分支都过 tocDisplayIndex),
 *   原样透传;非数字 → undefined 交壳缺省。
 * - open-chapter 反查:壳上抛的 index 是显示序索引,宿主用 detailTocDisplayOrder
 *   的 sourceIndex 反查原 chapters 数组。
 */
import type {
  GpuDetailView,
  GpuDetailBook,
  GpuDetailChapter,
  GpuDetailJob,
  GpuDetailSummary,
  GpuDetailSwitchCandidate,
  GpuDetailSwitchError,
  GpuDetailSwitchPreview,
} from './gpu-detail-bindings'

/**
 * #t217 R4:远程载荷最小记录类型(App.vue refs 透传)。字段一律 unknown——
 * 形状由本模块运行时收窄保证(str/num/Boolean/typeof),不靠编译期 any;
 * 任务/汇总/换源载荷直接复用 gpu-detail-bindings 的视图契约类型。
 */
interface GpuDetailBookRecord {
  id?: unknown
  name?: unknown
  author?: unknown
  kind?: unknown
  rating?: unknown
  origin?: unknown
  originName?: unknown
  wordCount?: unknown
  coverUrl?: unknown
  totalChapterNum?: unknown
  simulateEnabled?: unknown
}

interface GpuDetailChapterRecord {
  id?: unknown
  title?: unknown
  isVolume?: unknown
}

interface GpuDetailProgressRecord {
  readMs?: unknown
  chapterTitle?: unknown
  chapterIndex?: unknown
}

interface GpuDetailLocalPdfStatusRecord {
  isPdf?: unknown
  needsReimport?: unknown
}

/** 宿主详情状态快照(App.vue refs / computed);缺省字段按安全值回退。 */
export interface GpuDetailHostInput {
  /** currentBook ref;null/undefined → phase=empty。 */
  currentBook: GpuDetailBookRecord | null
  /** chapters ref(原序,含卷行)。 */
  chapters?: GpuDetailChapterRecord[] | null
  /** progress ref(阅读进度记录)。 */
  progress?: GpuDetailProgressRecord | null
  /** localPdfStatus ref(旧版 PDF 重导入提示)。 */
  localPdfStatus?: GpuDetailLocalPdfStatusRecord | null
  /** introText computed(去头 emoji 的纯文本简介)。 */
  introText?: string
  /** isPdfBook / isPdfReadable / hasPdfProgress computed。 */
  isPdfBook?: boolean
  isPdfReadable?: boolean
  hasPdfProgress?: boolean
  /** bookStatus(currentBook) 文本(已完结/连载中/空)。 */
  bookStatusLabel?: string
  /** shelfProgress(currentBook).percent;null=无进度记录(dock「还没开始」)。 */
  shelfPercent?: number | null
  /** simulatedChapterCount(currentBook)(core 依赖,宿主算好)。 */
  simulatedChapters?: number
  /** 最后阅读文本(宿主 formatStatDate 预格式化;空=不传)。 */
  lastReadLabel?: string
  /** tocReversed(目录倒序)。 */
  tocReversed?: boolean
  /** tocLoadedPages(× DETAIL_PAGE_SIZE=已显示行数;宿主回声优先)。 */
  tocLoadedPages?: number
  /** tocExpanded(查看全部后;宿主回声优先)。 */
  tocExpanded?: boolean
  /** tocCurrentIndex(显示序;-1=无;非数字→undefined 交壳缺省)。 */
  tocCurrentIndex?: number
  /** chapterError(单章打开失败)/ tocError(目录抓取失败);view.tocError=chapterError||tocError(壳单卡)。 */
  chapterError?: string
  tocError?: string
  /** App 全局 busy(仅驱动 tocLoading=busy&&无章节;不映射 view.busy)。 */
  busy?: boolean
  /** cacheBusy(「缓存 20 章」忙)。 */
  cacheBusy?: boolean
  /** chapterRetrying(章节错误卡重试中)。 */
  chapterRetrying?: boolean
  /** filesOpen(宿主回声;壳以视图为准)。 */
  filesOpen?: boolean
  /** 下载面板(旧 download* refs)。 */
  downloadScope?: 'rest' | 'all' | 'range'
  downloadFrom?: number
  downloadTo?: number
  downloadJob?: GpuDetailJob | null
  downloadSummary?: GpuDetailSummary | null
  downloadBusy?: boolean
  downloadDeleting?: boolean
  deleteConfirmOpen?: boolean
  /** 媒体面板(旧 media* refs)。 */
  mediaScope?: 'current' | 'all' | 'range'
  mediaFrom?: number
  mediaTo?: number
  mediaJob?: GpuDetailJob | null
  /** 旧 mediaSummary ref:下载统计字段 + kind(宿主读 kind 定媒体面板;视图契约里 kind 独立)。 */
  mediaSummary?: (GpuDetailSummary & { kind?: unknown }) | null
  mediaQuotaWarning?: string
  mediaBusy?: boolean
  mediaDeleting?: boolean
  mediaDeleteConfirmOpen?: boolean
  /** 导出面板(旧 export* refs)。 */
  exportJob?: GpuDetailJob | null
  exportDownload?: { url?: string; fileName?: string } | null
  exportFailedDownload?: { url?: string; fileName?: string } | null
  customFonts?: Array<{ id: string; name: string }> | null
  exportFontId?: string
  exportMessage?: string
  exportWebdavMessage?: string
  exportBusy?: boolean
  /** 换源弹窗(旧 switch* refs)。 */
  switchOpen?: boolean
  switchLoading?: boolean
  switchBusy?: boolean
  switchPreviewBusy?: boolean
  switchCandidates?: GpuDetailSwitchCandidate[] | null
  switchErrors?: GpuDetailSwitchError[] | null
  switchPreview?: GpuDetailSwitchPreview | null
  switchPreviewKey?: string
  switchError?: string
  /** 模拟阅读弹窗(旧 simulateDraft ref;钳制口径与 saveSimulate 一致)。 */
  simulateOpen?: boolean
  simulateDraft?: { enabled?: boolean; startDate?: string; startChapter?: number; dailyChapters?: number } | null
}

/** 目录显示序条目(sourceIndex 指回原 chapters 数组下标,open-chapter 反查用)。 */
export interface GpuDetailTocDisplayEntry {
  chapter: GpuDetailChapterRecord
  sourceIndex: number
}

/** 旧版 PDF 缺原文件提示(旧 DOM pdf-reimport-hint 原文,一字不改)。 */
export const DETAIL_PDF_REIMPORT_HINT =
  '这是旧版本导入的 PDF，缺少原文件；重新导入同一文件即可补齐，文字与阅读进度不受影响'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * 目录显示序(旧 tocOrdered/tocReversed 口径):正序=原序;反转=逆序。
 * 不改动入参数组;sourceIndex 恒指回原数组下标(open-chapter 反查共用)。
 */
export function detailTocDisplayOrder(
  chapters: GpuDetailChapterRecord[] | null | undefined,
  reversed: boolean,
): GpuDetailTocDisplayEntry[] {
  const list = Array.isArray(chapters) ? chapters : []
  const out: GpuDetailTocDisplayEntry[] = []
  if (reversed) {
    for (let i = list.length - 1; i >= 0; i -= 1) out.push({ chapter: list[i], sourceIndex: i })
  } else {
    for (let i = 0; i < list.length; i += 1) out.push({ chapter: list[i], sourceIndex: i })
  }
  return out
}

/** 宿主详情状态 → GpuDetailView(旧模板 L10194–10692 绑定逐项映射)。 */
export function buildDetailView(input: GpuDetailHostInput): GpuDetailView {
  const currentBook = input.currentBook ?? null
  const chapters = Array.isArray(input.chapters) ? input.chapters : []
  if (!currentBook) {
    return { phase: 'empty', book: null }
  }

  const record = input.progress ?? null
  const isLocal = str(currentBook.origin) === 'local'

  // -- book(hero 绑定口径;可选字段空值回退 undefined,缺省语义交给 normalizeDetailView) --
  const chapterCount = chapters.length > 0 ? chapters.length : num(currentBook.totalChapterNum)
  const readMs = num(record?.readMs)
  let progress: GpuDetailBook['progress'] = null
  if (input.shelfPercent !== null && input.shelfPercent !== undefined) {
    progress = { percent: num(input.shelfPercent) }
    const chapterTitle = str(record?.chapterTitle)
    if (chapterTitle) progress.chapterTitle = chapterTitle
    if (typeof record?.chapterIndex === 'number') progress.chapterIndex = record.chapterIndex
  }
  const book: GpuDetailBook = {
    id: str(currentBook.id) || undefined,
    name: str(currentBook.name),
    author: str(currentBook.author) || undefined,
    category: str(currentBook.kind) || undefined,
    rating: str(currentBook.rating) || undefined,
    originName: str(currentBook.originName) || str(currentBook.origin) || undefined,
    chapterCount: chapterCount > 0 ? chapterCount : undefined,
    wordCount: str(currentBook.wordCount) || undefined,
    statusLabel: str(input.bookStatusLabel) || undefined,
    coverUrl: str(currentBook.coverUrl) || undefined,
    intro: str(input.introText) || undefined,
    inShelf: Boolean(currentBook.id),
    isPdf: Boolean(input.isPdfBook),
    isPdfReadable: Boolean(input.isPdfReadable),
    hasPdfProgress: Boolean(input.hasPdfProgress),
    readMs: readMs > 0 ? readMs : 0,
    lastReadLabel: str(input.lastReadLabel) || undefined,
    simulateEnabled: Boolean(currentBook.simulateEnabled),
    simulatedChapters: num(input.simulatedChapters),
    isLocal,
    progress,
  }

  // -- 目录(显示序;id 缺省空串 → detailTocPage 回退索引当 key) --
  const display = detailTocDisplayOrder(chapters, Boolean(input.tocReversed))
  const toc: GpuDetailChapter[] = display.map(({ chapter }) => ({
    id: str(chapter?.id),
    title: str(chapter?.title),
    isVolume: Boolean(chapter?.isVolume),
  }))
  // 入参 tocCurrentIndex 已是显示序(App computed 各分支都过 tocDisplayIndex),原样透传。
  const tocCurrentIndex = typeof input.tocCurrentIndex === 'number' ? input.tocCurrentIndex : undefined

  // -- 动作禁用(旧 DOM 各按钮 :disabled 口径;view.busy 保持缺省) --
  const busyActions: string[] = []
  if (input.cacheBusy) busyActions.push('cache-book')
  if (input.exportBusy) busyActions.push('export-txt', 'export-epub')
  if (input.chapterRetrying) busyActions.push('retry-chapters')

  // -- 离线下载面板(旧 v-if origin!=='local') --
  let download: GpuDetailView['download']
  if (!isLocal) {
    download = {
      scope: input.downloadScope ?? 'rest',
      from: num(input.downloadFrom) || 1,
      to: num(input.downloadTo) || 1,
      job: input.downloadJob ?? null,
      summary: input.downloadSummary ?? null,
      busy: Boolean(input.downloadBusy),
      deleting: Boolean(input.downloadDeleting),
      confirmOpen: Boolean(input.deleteConfirmOpen),
    }
  }

  // -- 离线媒体面板(旧 v-if origin!=='local' && mediaSummary?.kind) --
  let media: GpuDetailView['media']
  const mediaKind = str(input.mediaSummary?.kind)
  if (!isLocal && mediaKind) {
    media = {
      scope: input.mediaScope ?? 'current',
      from: num(input.mediaFrom) || 1,
      to: num(input.mediaTo) || 1,
      job: input.mediaJob ?? null,
      summary: input.mediaSummary ?? null,
      quotaWarning: str(input.mediaQuotaWarning) || undefined,
      kind: mediaKind === 'audio' || mediaKind === 'video' ? mediaKind : 'image',
      busy: Boolean(input.mediaBusy),
      deleting: Boolean(input.mediaDeleting),
      confirmOpen: Boolean(input.mediaDeleteConfirmOpen),
    }
  }

  // -- 导出面板(旧 v-if origin!=='local') --
  let exportPanel: GpuDetailView['export']
  if (!isLocal) {
    exportPanel = {
      job: input.exportJob ?? null,
      download: input.exportDownload ?? null,
      failedDownload: input.exportFailedDownload ?? null,
      fonts: (Array.isArray(input.customFonts) ? input.customFonts : []).map((f) => ({
        id: str(f?.id),
        name: str(f?.name),
      })),
      fontId: str(input.exportFontId),
      message: str(input.exportMessage) || undefined,
      webdavMessage: str(input.exportWebdavMessage) || undefined,
      busy: Boolean(input.exportBusy),
    }
  }

  const view: GpuDetailView = {
    phase: 'ready',
    book,
    toc,
    tocLoadedPages: Math.max(1, Math.floor(num(input.tocLoadedPages) || 1)),
    tocExpanded: Boolean(input.tocExpanded),
    tocCurrentIndex,
    tocLoading: Boolean(input.busy) && chapters.length === 0,
    tocError: str(input.chapterError) || str(input.tocError),
    busyActions,
    filesOpen: Boolean(input.filesOpen),
    cacheBusy: Boolean(input.cacheBusy),
    download,
    media,
    export: exportPanel,
    // -- 换源/模拟弹窗(#t207d 契约:open 由宿主回声驱动) --
    switch: {
      open: Boolean(input.switchOpen),
      loading: Boolean(input.switchLoading),
      busy: Boolean(input.switchBusy),
      previewBusy: Boolean(input.switchPreviewBusy),
      candidates: Array.isArray(input.switchCandidates) ? input.switchCandidates : [],
      errors: Array.isArray(input.switchErrors) ? input.switchErrors : [],
      preview: input.switchPreview ?? null,
      previewKey: str(input.switchPreviewKey),
      error: str(input.switchError),
    },
    simulate: {
      open: Boolean(input.simulateOpen),
      busy: false,
      draft: {
        enabled: Boolean(input.simulateDraft?.enabled),
        startDate: typeof input.simulateDraft?.startDate === 'string' ? input.simulateDraft.startDate : '',
        startChapter: Math.max(0, num(input.simulateDraft?.startChapter) || 0),
        dailyChapters: Math.max(1, num(input.simulateDraft?.dailyChapters) || 1),
      },
    },
  }
  if (input.localPdfStatus?.isPdf && input.localPdfStatus?.needsReimport) {
    view.pdfReimportHint = DETAIL_PDF_REIMPORT_HINT
  }
  return view
}
