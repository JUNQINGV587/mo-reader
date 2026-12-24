/**
 * #t206d 选择管理模式补全 + 书籍信息弹窗 纯逻辑(规格 #194 / issue #206 第四张)。
 *
 * 契约全部照抄旧 DOM src/web/app/App.vue:
 * - applyGroupToSelected(L5660):无空名守卫,group=trim(输入),status=`已分组 ${n} 本`,
 *   失败 `分组失败：${msg}`,busy 期间禁用其余批处理钮,成功后退出选择模式。
 * - saveBookEdit(L6424):name trim 后空 → notice「书名不能为空」;patch={name trim, author trim,
 *   intro 原样, coverUrl 原样};成功 → 关弹窗 + status「书籍信息已保存」。
 * - copyBookInfo(L6447):五元组 filter(Boolean).join('\n'),成功 status「已复制书籍信息」,
 *   失败 `复制失败：${msg}`。
 * - pickBookCover/onBookCoverPicked(L6409/L6416):>1_500_000 字节 →「封面图不能超过 1.5MB」;
 *   读成功 → coverUrl +「封面已选好，保存后生效」。
 *
 * 稳定 id 约定(语义节点 / 原生输入 / E2E 与宿主对接共用,不得改名):
 * - 批处理条:分组设置输入 `shelf-batch-group-input` + 按钮 `shelf-batch-group`;
 *   既有置頂/取消置頂/更新目录/移出书架 `shelf-batch-pin|unpin|toc|remove`(t206a);
 *   新增书籍信息 `shelf-book-edit` / 复制信息 `shelf-book-copy`(继承旧 DOM testid)。
 * - 书籍信息弹窗(继承旧 DOM testid):遮罩 `book-edit-mask`、关闭 ✕ `book-edit-close`、
 *   面板 `book-edit-panel`(role dialog)、字段 `book-edit-name` / `book-edit-author` /
 *   `book-edit-intro` / `book-edit-cover`(原生输入;SemanticRole 无 textbox,与 t206b/c
 *   URL 字段同口径)、选封面按钮 `book-edit-cover-pick`、保存 `book-edit-save`、
 *   取消 `book-edit-cancel`、通知 `book-edit-notice`(role status,仅有文案时注册)。
 */

/** 批处理条 / 书籍信息弹窗新增动作(与 gpu-app-shell.ts GpuShelfAction 新增值一致)。 */
export const SHELF_BATCH_ACTIONS = {
  /** 设分组:payload = 分组名(trim 后;旧 DOM 无空名守卫,空名即清空分组)。 */
  batchGroup: 'batch-group',
  /** 书籍信息:恰好选中 1 本;bookId = 该书 id。 */
  batchEdit: 'batch-edit',
  /** 复制信息:恰好选中 1 本;bookId = 该书 id(宿主写剪贴板)。 */
  batchCopy: 'batch-copy',
  /** 保存书籍信息:payload = JSON BookEditSavePayload(name/author 已 trim 由宿主做,场景发原值)。 */
  saveBookEdit: 'save-book-edit',
  /** 关闭书籍信息弹窗(遮罩 / ✕ / 取消 / Escape 四路)。 */
  closeBookEdit: 'close-book-edit',
  /** 选封面(生产宿主接原生文件选择;冒烟模拟选图成功)。 */
  pickBookCover: 'pick-book-cover',
} as const

/** 批处理条「设分组」原生输入框 id(稳定)。 */
export const SHELF_BATCH_GROUP_FIELD = 'shelf-batch-group-input'

/** 书籍信息弹窗原生输入框 id(稳定;继承旧 DOM testid)。 */
export const BOOK_EDIT_NAME_FIELD = 'book-edit-name'
export const BOOK_EDIT_AUTHOR_FIELD = 'book-edit-author'
export const BOOK_EDIT_INTRO_FIELD = 'book-edit-intro'
export const BOOK_EDIT_COVER_FIELD = 'book-edit-cover'

/**
 * 批处理条 / 书籍信息弹窗宿主回传字段(GpuShelfView 扩展,全部可选;
 * 缺省 = 关闭 / 空,即不传新字段时旧行为不变)。
 */
export interface ShelfBatchFields {
  /** 设分组输入框当前值(宿主回传;选择模式内输入先落场景本地镜像)。 */
  batchGroupInput?: string
  /** 批处理(分组)进行中:置頂/取消置頂/更新目录/移出书架/设分组禁用(旧 DOM busy)。 */
  batchBusy?: boolean
  /** 书籍信息弹窗展开态(缺省关)。 */
  bookEditOpen?: boolean
  /** 正在编辑的书 id(宿主打开时填;恰好选中 1 本才可点)。 */
  bookEditBookId?: string
  /** 草稿:书名。 */
  bookEditName?: string
  /** 草稿:作者。 */
  bookEditAuthor?: string
  /** 草稿:简介。 */
  bookEditIntro?: string
  /** 草稿:封面 URL。 */
  bookEditCover?: string
  /** 弹窗通知 / 校验文案(可空;空时不注册 book-edit-notice 节点)。 */
  bookEditNotice?: string
}

/** 解析后的批处理 / 弹窗字段(全键齐备)。 */
export interface ResolvedShelfBatch {
  batchGroupInput: string
  batchBusy: boolean
  bookEditOpen: boolean
  bookEditBookId: string
  bookEditName: string
  bookEditAuthor: string
  bookEditIntro: string
  bookEditCover: string
  bookEditNotice: string
}

/** 宿主回传字段 → 全键解析(缺省关 / 空)。 */
export function resolveShelfBatch(fields?: ShelfBatchFields | null): ResolvedShelfBatch {
  return {
    batchGroupInput: fields?.batchGroupInput ?? '',
    batchBusy: fields?.batchBusy ?? false,
    bookEditOpen: fields?.bookEditOpen ?? false,
    bookEditBookId: fields?.bookEditBookId ?? '',
    bookEditName: fields?.bookEditName ?? '',
    bookEditAuthor: fields?.bookEditAuthor ?? '',
    bookEditIntro: fields?.bookEditIntro ?? '',
    bookEditCover: fields?.bookEditCover ?? '',
    bookEditNotice: fields?.bookEditNotice ?? '',
  }
}

/** 全缺省初值(冒烟 / 宿主复位用)。 */
export function defaultShelfBatch(): ShelfBatchFields {
  return resolveShelfBatch(null)
}

/** 书籍信息 / 复制信息按钮仅恰好选中 1 本可点(旧 DOM selectedBookCount !== 1 disabled)。 */
export function canBookEdit(selectedCount: number): boolean {
  return selectedCount === 1
}

/**
 * 批处理条按钮禁用规则(旧 DOM 口径):
 * - 设分组 / 置頂 / 取消置頂 / 更新目录 / 移出书架:0 选中或 busy 禁用;
 * - 书籍信息:选中数 !== 1 禁用(与 busy 无关,旧 DOM 同);
 * - 复制信息:无 disabled(旧 DOM 该钮无 disabled,显隐由 isBatchButtonVisible 控制)。
 */
export function isBatchButtonDisabled(
  buttonId: string,
  ctx: { selectedCount: number; batchBusy?: boolean },
): boolean {
  if (buttonId === 'shelf-book-edit') return ctx.selectedCount !== 1
  if (buttonId === 'shelf-book-copy') return false
  return ctx.selectedCount === 0 || !!ctx.batchBusy
}

/** 批处理条按钮显隐(旧 DOM v-if):取消置顶非紧凑才显;复制信息恰好 1 本且非紧凑;其余常显(选择模式内)。 */
export function isBatchButtonVisible(
  buttonId: string,
  ctx: { selectedCount: number; compact?: boolean },
): boolean {
  if (buttonId === 'shelf-batch-unpin') return !ctx.compact
  if (buttonId === 'shelf-book-copy') return ctx.selectedCount === 1 && !ctx.compact
  return true
}

/** 书名校验:trim 后空 → 通知文案(旧 DOM saveBookEdit);非空 → null。 */
export function validateBookEditName(name?: string | null): string | null {
  return String(name ?? '').trim() ? null : '书名不能为空'
}

/** 分组成功状态(旧 DOM:``已分组 ${ids.length} 本``)。 */
export function batchGroupedNotice(count: number): string {
  return `已分组 ${count} 本`
}

/** 分组失败状态(旧 DOM:``分组失败：${msg}``)。 */
export function batchGroupFailedNotice(message: string): string {
  return `分组失败：${message}`
}

/** 复制失败状态(旧 DOM:``复制失败：${msg}``)。 */
export function bookEditCopyFailedNotice(message: string): string {
  return `复制失败：${message}`
}

/** 书籍信息保存成功状态(旧 DOM status)。 */
export function bookEditSavedNotice(): string {
  return '书籍信息已保存'
}

/** 复制书籍信息成功状态(旧 DOM status)。 */
export function bookEditCopiedNotice(): string {
  return '已复制书籍信息'
}

/** 封面图大小上限(字节;旧 DOM 1_500_000)。 */
export const COVER_MAX_BYTES = 1_500_000

/** 封面超限通知(旧 DOM onBookCoverPicked)。 */
export function coverTooLargeNotice(): string {
  return '封面图不能超过 1.5MB'
}

/** 选封面成功通知(旧 DOM:取稿后生效)。 */
export function coverPickedNotice(): string {
  return '封面已选好，保存后生效'
}

/**
 * 复制书籍信息文本(旧 DOM copyBookInfo 逐字):五元组,filter(Boolean) 截断空行;
 * author 缺省「未知作者」;intro 空省略该行;originName 空走 origin;bookUrl 空省略。
 */
export function copyBookInfoText(book?: {
  name?: unknown
  author?: unknown
  intro?: unknown
  originName?: unknown
  origin?: unknown
  bookUrl?: unknown
} | null): string {
  const b = book ?? {}
  return [
    `《${String(b.name ?? '')}》`,
    `作者：${String(b.author ?? '未知作者')}`,
    b.intro ? `简介：${String(b.intro)}` : '',
    `来源：${String(b.originName ?? b.origin ?? '')}`,
    String(b.bookUrl ?? ''),
  ]
    .filter(Boolean)
    .join('\n')
}

/** save-book-edit 动作 payload(旧 DOM updateBook patch 口径)。 */
export interface BookEditSavePayload {
  id: string
  name: string
  author: string
  intro: string
  coverUrl: string
}

/** 批处理条 / 书籍信息弹窗全部新增动作(宿主 onShelfAction 分派核对用)。 */
export const SHELF_BATCH_ALL_ACTIONS: readonly string[] = [
  SHELF_BATCH_ACTIONS.batchGroup,
  SHELF_BATCH_ACTIONS.batchEdit,
  SHELF_BATCH_ACTIONS.batchCopy,
  SHELF_BATCH_ACTIONS.saveBookEdit,
  SHELF_BATCH_ACTIONS.closeBookEdit,
  SHELF_BATCH_ACTIONS.pickBookCover,
]
