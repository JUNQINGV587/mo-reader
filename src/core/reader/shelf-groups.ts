/**
 * 书架分组的纯逻辑：分组实体、旧字符串分组迁移、排序与刷新策略。
 * 分组名就是用户看到的名字；id 与名字相同，改名时服务端把书上的字符串一起搬过去。
 */

export const BOOK_GROUP_NAME_MAX = 40
export const BOOK_GROUP_MAX = 200

export interface BookGroup {
  id: string
  name: string
  order: number
  /** 整个分组跳过「更新目录」。 */
  noRefresh: boolean
  /** 只更新读过（有进度）的书。 */
  readOnly: boolean
}

/** 全角空格、连续空白收成一个；空名返回空串。 */
export function normalizeBookGroupName(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\s\u3000]+/g, ' ').trim().slice(0, BOOK_GROUP_NAME_MAX)
}

export function normalizeBookGroup(value: unknown): BookGroup | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const name = normalizeBookGroupName(record.name ?? record.id)
  if (!name) return null
  const order = Number(record.order)
  return {
    id: name,
    name,
    order: Number.isFinite(order) ? Math.max(0, Math.trunc(order)) : Number.MAX_SAFE_INTEGER,
    noRefresh: record.noRefresh === true,
    readOnly: record.readOnly === true,
  }
}

/**
 * 合并显式分组与书上的旧字符串分组：
 * 显式分组按 order/名字排前面；只在书里出现过的分组补在末尾，保证升级后 Tab 不丢。
 */
export function mergeBookGroups(records: Iterable<unknown>, bookGroupNames: Iterable<string>): BookGroup[] {
  const explicit: BookGroup[] = []
  const seen = new Set<string>()
  for (const record of records) {
    const group = normalizeBookGroup(record)
    if (!group || seen.has(group.name)) continue
    seen.add(group.name)
    explicit.push(group)
  }
  explicit.sort((a, b) => (a.order === b.order ? a.name.localeCompare(b.name, 'zh') : a.order - b.order))

  const discovered: string[] = []
  for (const raw of bookGroupNames) {
    const name = normalizeBookGroupName(raw)
    if (!name || seen.has(name)) continue
    seen.add(name)
    discovered.push(name)
  }
  discovered.sort((a, b) => a.localeCompare(b, 'zh'))

  return [...explicit, ...discovered.map((name, index) => ({
    id: name,
    name,
    order: explicit.length + index,
    noRefresh: false,
    readOnly: false,
  }))].slice(0, BOOK_GROUP_MAX)
}

/** 分组刷新策略：禁刷整组跳过；「只更新已读」没有进度的书跳过。 */
export function groupRefreshAllowed(
  group: Pick<BookGroup, 'noRefresh' | 'readOnly'> | null | undefined,
  hasProgress: boolean,
): boolean {
  if (!group) return true
  if (group.noRefresh) return false
  if (group.readOnly && !hasProgress) return false
  return true
}
