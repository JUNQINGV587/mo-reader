/** 书源排序：7 种顺序集中在这里，界面只负责选 key，测试直接覆盖每一种。 */

import { hasExplore } from './filter.js'

export type SourceSort = 'name' | 'url' | 'updated' | 'enabled' | 'group' | 'type' | 'explore'

interface SortableSource {
  bookSourceName?: unknown
  bookSourceUrl?: unknown
  bookSourceGroup?: unknown
  bookSourceType?: unknown
  enabled?: unknown
  enabledExplore?: unknown
  exploreUrl?: unknown
  lastUpdateTime?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function sortSources<T extends SortableSource>(sources: readonly T[], sort: SourceSort): T[] {
  const sorted = [...sources]
  const byName = (a: T, b: T) => text(a.bookSourceName).localeCompare(text(b.bookSourceName), 'zh')
  switch (sort) {
    case 'url':
      sorted.sort((a, b) => text(a.bookSourceUrl).localeCompare(text(b.bookSourceUrl)))
      break
    case 'updated':
      sorted.sort((a, b) => Number(b.lastUpdateTime ?? 0) - Number(a.lastUpdateTime ?? 0))
      break
    case 'enabled':
      sorted.sort((a, b) => Number(b.enabled !== false) - Number(a.enabled !== false) || byName(a, b))
      break
    case 'group':
      sorted.sort((a, b) => text(a.bookSourceGroup).localeCompare(text(b.bookSourceGroup), 'zh') || byName(a, b))
      break
    case 'type':
      sorted.sort((a, b) => Number(a.bookSourceType ?? 0) - Number(b.bookSourceType ?? 0) || byName(a, b))
      break
    case 'explore':
      sorted.sort((a, b) => Number(hasExplore(b)) - Number(hasExplore(a)) || byName(a, b))
      break
    default:
      sorted.sort(byName)
  }
  return sorted
}
