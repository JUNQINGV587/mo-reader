/**
 * 阅读页「更多」面板（#185）：触屏底栏与电脑工具条共用的次级入口清单。
 * 底栏只留 目录｜只读滑杆｜设置；书签、笔记、段评、朗读、换源、上下章都从这里进。
 * 纯逻辑，DOM 与样式留在 App.vue。
 */

export type ReaderMoreAction =
  | 'bookmark'
  | 'bookmarks'
  | 'notes'
  | 'review'
  | 'edit'
  | 'speech'
  | 'speech-stop'
  | 'switch-source'
  | 'prev-chapter'
  | 'next-chapter'

export interface ReaderMoreState {
  /** 只有文字阅读有这些入口；漫画、PDF、音视频仍用旧工具条。 */
  readerKind: string
  /** 本地书没有在线来源可换。 */
  canSwitchSource: boolean
  chapterIndex: number
  chapterCount: number
  /** 当前位置已有书签。 */
  bookmarked: boolean
  speechStatus: 'idle' | 'speaking' | 'paused'
  /** 朗读引擎不可用（缺音色、缺规则或密钥）。 */
  speechBlocked: boolean
}

export interface ReaderMoreEntry {
  action: ReaderMoreAction
  label: string
  disabled: boolean
  /** 正在生效的开关，例如朗读进行中。 */
  active?: boolean
}

function clampIndex(value: number, max: number): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  const index = Math.trunc(number)
  if (index < 0) return 0
  return max >= 0 && index > max ? max : index
}

/** 朗读入口文案：没开始、正在念、暂停中三种。 */
export function speechEntryLabel(status: ReaderMoreState['speechStatus']): string {
  if (status === 'speaking') return '暂停朗读'
  if (status === 'paused') return '继续朗读'
  return '开始朗读'
}

/**
 * 更多面板的入口清单：顺序固定，便于手指形成记忆。
 * 入口不做自定义裁剪——每个能力必须始终可达，禁用只表示当前章界或引擎状态。
 */
export function morePanelEntries(state: ReaderMoreState): ReaderMoreEntry[] {
  if (state.readerKind !== 'text') return []

  const chapterCount = Math.max(0, Math.trunc(Number(state.chapterCount) || 0))
  const chapterIndex = clampIndex(state.chapterIndex, Math.max(0, chapterCount - 1))
  const speechActive = state.speechStatus !== 'idle'

  const entries: ReaderMoreEntry[] = [
    { action: 'bookmark', label: state.bookmarked ? '取消书签' : '加书签', disabled: false },
    { action: 'bookmarks', label: '书签列表', disabled: false },
    { action: 'notes', label: '笔记', disabled: false },
    { action: 'review', label: '段评', disabled: false },
    { action: 'edit', label: '编辑本章', disabled: false },
    {
      action: 'speech',
      label: speechEntryLabel(state.speechStatus),
      disabled: !speechActive && state.speechBlocked,
      active: speechActive,
    },
  ]

  if (speechActive) {
    entries.push({ action: 'speech-stop', label: '停止朗读', disabled: false })
  }
  if (state.canSwitchSource) {
    entries.push({ action: 'switch-source', label: '换源', disabled: false })
  }
  entries.push(
    { action: 'prev-chapter', label: '上一章', disabled: chapterCount === 0 || chapterIndex <= 0 },
    {
      action: 'next-chapter',
      label: '下一章',
      disabled: chapterCount === 0 || chapterIndex >= chapterCount - 1,
    },
  )
  return entries
}
