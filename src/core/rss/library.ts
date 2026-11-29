/**
 * 订阅库的纯逻辑：文章状态合并、筛选排序、分组名归一。
 * 不做网络与存储，服务端和设置面板共用同一套规则。
 */

export interface RssArticle {
  id: string
  title: string
  link: string
  date: string
  summary: string
  author: string
  image: string
  read: boolean
  favorite: boolean
  content: string
  contentFetchedAt: string
}

export type RssArticleFilter = 'all' | 'unread' | 'read' | 'favorite'
export type RssArticleSort = 'newest' | 'oldest' | 'unread'

export const RSS_GROUP_NAME_MAX = 40
export const RSS_ARTICLES_MAX = 200
export const RSS_CONTENT_MAX = 1_000_000

export function normalizeRssGroup(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, RSS_GROUP_NAME_MAX) : ''
}

/** 抓回来的文章合并进已有状态：按链接保留已读、收藏与正文缓存。 */
export function mergeRssArticles(
  existing: readonly RssArticle[],
  incoming: readonly Omit<RssArticle, 'id' | 'read' | 'favorite' | 'content' | 'contentFetchedAt'>[],
  idOf: (article: Omit<RssArticle, 'id' | 'read' | 'favorite' | 'content' | 'contentFetchedAt'>, index: number) => string,
): RssArticle[] {
  const byLink = new Map<string, RssArticle>()
  for (const article of existing) {
    if (article.link) byLink.set(article.link, article)
  }
  const merged: RssArticle[] = []
  incoming.slice(0, RSS_ARTICLES_MAX).forEach((article, index) => {
    const old = article.link ? byLink.get(article.link) : undefined
    merged.push({
      ...article,
      summary: article.summary || old?.summary || '',
      id: old?.id || idOf(article, index),
      read: old?.read === true,
      favorite: old?.favorite === true,
      content: old?.content || '',
      contentFetchedAt: old?.contentFetchedAt || '',
    })
  })
  return merged
}

function articleTime(article: RssArticle): number {
  const time = Date.parse(article.date)
  return Number.isFinite(time) ? time : 0
}

export function filterRssArticles(
  articles: readonly RssArticle[],
  options: { filter?: RssArticleFilter; sort?: RssArticleSort; query?: string } = {},
): RssArticle[] {
  const filter = options.filter ?? 'all'
  const sort = options.sort ?? 'newest'
  const query = (options.query ?? '').trim().toLowerCase()
  const filtered = articles.filter((article) => {
    if (filter === 'unread' && article.read) return false
    if (filter === 'read' && !article.read) return false
    if (filter === 'favorite' && !article.favorite) return false
    if (!query) return true
    return `${article.title} ${article.summary} ${article.author}`.toLowerCase().includes(query)
  })
  return filtered.sort((a, b) => {
    if (sort === 'unread') {
      if (a.read !== b.read) return a.read ? 1 : -1
    }
    const delta = articleTime(a) - articleTime(b)
    return sort === 'oldest' ? delta : -delta
  })
}

/** 分组标签：按名称排序，空分组名由界面显示成「未分组」。 */
export function rssGroups(sources: readonly { sourceGroup?: string }[]): string[] {
  const names = new Set<string>()
  for (const source of sources) {
    const name = normalizeRssGroup(source.sourceGroup)
    if (name) names.add(name)
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'zh'))
}
