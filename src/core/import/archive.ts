import { extname } from 'node:path'
import JSZip from 'jszip'

/**
 * 压缩包解包：只把文件读进内存，不写临时目录。
 * 所有入口统一做路径规范化与数量/体积上限，避免 zip-slip 与压缩炸弹。
 */
export const ARCHIVE_EXTENSIONS = ['.zip', '.rar', '.7z'] as const

export const ARCHIVE_MAX_ENTRIES = 500
export const ARCHIVE_MAX_FILE_BYTES = 50 * 1024 * 1024
export const ARCHIVE_MAX_TOTAL_BYTES = 200 * 1024 * 1024
export const ARCHIVE_MAX_DEPTH = 2

export interface ArchiveEntry {
  /** 压缩包内的相对路径，已去掉 ./ 与前导斜杠。 */
  path: string
  data: Uint8Array
}

export interface ArchiveExtractOptions {
  maxEntries?: number
  maxFileBytes?: number
  maxTotalBytes?: number
  maxDepth?: number
}

export function isArchiveName(fileName: string): boolean {
  return (ARCHIVE_EXTENSIONS as readonly string[]).includes(extname(fileName).toLowerCase())
}

/** 返回安全相对路径；绝对路径、盘符、`..` 一律拒绝，返回 null。 */
export function safeArchivePath(name: string): string | null {
  const normalized = name.replace(/\\/g, '/').replace(/^\.\/+/, '').trim()
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null
  const parts = normalized.split('/').filter((part) => part && part !== '.')
  if (parts.length === 0 || parts.some((part) => part === '..')) return null
  return parts.join('/')
}

function limitMessage(kind: 'entries' | 'file' | 'total'): string {
  if (kind === 'entries') return `压缩包内的文件太多（上限 ${ARCHIVE_MAX_ENTRIES} 个）`
  if (kind === 'file') return `压缩包内有超过 ${Math.round(ARCHIVE_MAX_FILE_BYTES / 1024 / 1024)}MB 的文件`
  return `压缩包解压后总大小超过 ${Math.round(ARCHIVE_MAX_TOTAL_BYTES / 1024 / 1024)}MB`
}

async function extractZip(buffer: Uint8Array): Promise<ArchiveEntry[]> {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: false })
  const entries: ArchiveEntry[] = []
  for (const file of Object.values(zip.files)) {
    if (file.dir) continue
    const path = safeArchivePath(file.name)
    if (!path) continue
    const data = await file.async('uint8array')
    entries.push({ path, data })
  }
  return entries
}

interface SevenZipModule {
  FS: {
    writeFile(path: string, data: Uint8Array): void
    readFile(path: string): Uint8Array
    readdir(path: string): string[]
    stat(path: string): { mode: number }
    isDir(mode: number): boolean
    unlink(path: string): void
  }
  callMain(args: string[]): void
}

type SevenZipFactory = (options?: {
  print?: (text: string) => void
  printErr?: (text: string) => void
}) => Promise<SevenZipModule>

async function extractSevenZip(buffer: Uint8Array): Promise<ArchiveEntry[]> {
  const SevenZip = ((await import('7z-wasm')) as unknown as { default: SevenZipFactory }).default
  const module = await SevenZip({ print: () => {}, printErr: () => {} })
  const archiveName = 'archive.7z'
  try {
    module.FS.writeFile(archiveName, buffer)
    try {
      module.callMain(['x', archiveName, '-oout', '-y'])
    } catch (error) {
      throw new Error(`7Z 解压失败：${error instanceof Error ? error.message : String(error)}`)
    }
    const entries: ArchiveEntry[] = []
    const walk = (dir: string) => {
      for (const name of module.FS.readdir(dir)) {
        if (name === '.' || name === '..') continue
        const full = `${dir}/${name}`
        const stat = module.FS.stat(full)
        if (module.FS.isDir(stat.mode)) {
          walk(full)
          continue
        }
        const path = safeArchivePath(full.replace(/^\/?out\/?/, ''))
        if (!path) continue
        entries.push({ path, data: module.FS.readFile(full) })
      }
    }
    walk('/out')
    return entries
  } finally {
    // 模块实例随本次调用释放；不把 wasm 堆上的大文件留到下一次解包。
    try {
      module.FS.unlink(archiveName)
    } catch {
      /* 写入失败时文件可能不存在 */
    }
  }
}

async function extractRar(buffer: Uint8Array): Promise<ArchiveEntry[]> {
  const { createExtractorFromData } = await import('node-unrar-js')
  const copy = new Uint8Array(buffer)
  const extractor = await createExtractorFromData({ data: copy.buffer })
  const list = extractor.getFileList()
  const names: string[] = []
  for (const header of list.fileHeaders) {
    if (header.flags.encrypted) throw new Error('暂不支持加密的 RAR 压缩包')
    if (header.flags.directory) continue
    const path = safeArchivePath(header.name)
    if (!path) continue
    if (header.unpSize > ARCHIVE_MAX_FILE_BYTES) throw new Error(limitMessage('file'))
    names.push(header.name)
  }
  const entries: ArchiveEntry[] = []
  const extracted = extractor.extract({ files: names })
  for (const file of extracted.files) {
    const path = safeArchivePath(file.fileHeader.name)
    if (!path || file.fileHeader.flags.directory) continue
    if (file.extraction) entries.push({ path, data: file.extraction })
  }
  return entries
}

async function extractOne(fileName: string, buffer: Uint8Array): Promise<ArchiveEntry[]> {
  const ext = extname(fileName).toLowerCase()
  if (ext === '.zip') return extractZip(buffer)
  if (ext === '.7z') return extractSevenZip(buffer)
  if (ext === '.rar') return extractRar(buffer)
  throw new Error(`暂不支持的压缩格式：${ext || '无扩展名'}（支持 ZIP、RAR、7Z）`)
}

/**
 * 递归解包：压缩包里的压缩包最多再展开 ARCHIVE_MAX_DEPTH 层。
 * 解包失败会带文件名抛可读错误，由调用方按单条失败处理。
 */
export async function extractArchiveEntries(
  fileName: string,
  buffer: Uint8Array,
  options: ArchiveExtractOptions = {},
): Promise<ArchiveEntry[]> {
  const maxEntries = options.maxEntries ?? ARCHIVE_MAX_ENTRIES
  const maxFileBytes = options.maxFileBytes ?? ARCHIVE_MAX_FILE_BYTES
  const maxTotalBytes = options.maxTotalBytes ?? ARCHIVE_MAX_TOTAL_BYTES
  const maxDepth = options.maxDepth ?? ARCHIVE_MAX_DEPTH
  const output: ArchiveEntry[] = []
  let total = 0

  const push = (entry: ArchiveEntry) => {
    if (output.length >= maxEntries) throw new Error(limitMessage('entries'))
    if (entry.data.byteLength > maxFileBytes) throw new Error(limitMessage('file'))
    total += entry.data.byteLength
    if (total > maxTotalBytes) throw new Error(limitMessage('total'))
    output.push(entry)
  }

  const visit = async (name: string, data: Uint8Array, depth: number, prefix: string) => {
    let entries: ArchiveEntry[]
    try {
      entries = await extractOne(name, data)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('暂不支持')) throw error
      throw new Error(`${name} 解包失败：${error instanceof Error ? error.message : String(error)}`)
    }
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.path}` : entry.path
      if (isArchiveName(entry.path) && depth < maxDepth) {
        await visit(entry.path, entry.data, depth + 1, path.replace(/\.[^.]+$/, ''))
      } else {
        push({ path, data: entry.data })
      }
    }
  }

  await visit(fileName, buffer, 0, '')
  return output
}
