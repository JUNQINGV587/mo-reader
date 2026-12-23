/**
 * 升级到 GPU 文字阅读后的一次性旧阅读数据清理（Issue #204 / 规格 #194 决策）。
 *
 * 只清空 notes、bookmarks、read_records（含文本/PDF 阅读进度与阅读时长统计）；
 * books、chapters、sources、dict_rules、groups、source_groups、read_configs、
 * 全局 settings（含登录态/WebDAV 凭据）、subscriptions、jobs、download_entries、
 * media_entries、auto_tasks、app_logs 全部原样保留。
 *
 * 清理只发生一次：三表全部删除成功后向 meta 表写持久标记；删除过程中任何一步
 * 抛错都向上抛出且不写标记，下次启动重试（已删部分不会重复处理，剩余继续清）。
 */

/** meta 表里的持久标记 id：存在即代表旧数据已清理，之后绝不再清空用户新数据。 */
export const LEGACY_READING_DATA_CLEARED_ID = 'legacy-reading-data-cleared'

/** 本次清理从各表删除的记录数（删除前的计数）。 */
export interface LegacyReadingCleanupCounts {
  notes: number
  bookmarks: number
  readRecords: number
}

export interface LegacyReadingCleanupResult {
  /** 标记已存在（此前清过）时为 false，此时 removed 全 0 且未触碰任何数据。 */
  cleared: boolean
  removed: LegacyReadingCleanupCounts
}

/** 清理依赖的表行为子集：优先 deleteMany 一批删；表没有 deleteMany 时逐 key delete。 */
interface CleanupTable {
  keys(): IterableIterator<string>
  delete(key: string): Promise<boolean>
  deleteMany?(keys: readonly string[]): Promise<number>
}

/** 清理依赖的 db 子集：三张待清表 + meta 标记表；其余表与全局 settings 一律不碰。 */
export interface LegacyReadingCleanupDb {
  meta: {
    get(key: string): unknown
    put(key: string, value: unknown): Promise<void>
  }
  notes: CleanupTable
  bookmarks: CleanupTable
  readRecords: CleanupTable
}

/** 清空一张表：返回删除前的记录数；任何一步抛错都向上传播（由调用方决定不写标记）。 */
async function clearTable(table: CleanupTable): Promise<number> {
  const keys = [...table.keys()]
  if (keys.length === 0) return 0
  if (typeof table.deleteMany === 'function') {
    await table.deleteMany(keys)
  } else {
    for (const key of keys) await table.delete(key)
  }
  return keys.length
}

/**
 * 一次性清空旧阅读数据。
 *
 * - meta 里已有标记：直接返回 `{ cleared: false, removed: 全 0 }`，不做任何删除/写入；
 * - 无标记：依次清空 notes、bookmarks、readRecords，三表全部成功后才把
 *   `{ id, clearedAt }` 写入 db.meta（持久），返回 `{ cleared: true, removed: 实际计数 }`；
 * - 中途任何删除抛错：标记保持缺失，下次启动重试。
 */
export async function clearLegacyReadingDataOnce(db: LegacyReadingCleanupDb): Promise<LegacyReadingCleanupResult> {
  if (db.meta.get(LEGACY_READING_DATA_CLEARED_ID) != null) {
    return { cleared: false, removed: { notes: 0, bookmarks: 0, readRecords: 0 } }
  }
  const notes = await clearTable(db.notes)
  const bookmarks = await clearTable(db.bookmarks)
  const readRecords = await clearTable(db.readRecords)
  // 三表全部成功才写标记；meta.put 走域写链，落盘持久。
  await db.meta.put(LEGACY_READING_DATA_CLEARED_ID, {
    id: LEGACY_READING_DATA_CLEARED_ID,
    clearedAt: new Date().toISOString(),
  })
  return { cleared: true, removed: { notes, bookmarks, readRecords } }
}