/**
 * 加密备份（#171）：外层仍是墨读 zip，真正的数据放在 backup.enc 里。
 *
 * 这样旧版导入仍能认出 manifest.json 并给出「这是加密备份」的可读提示；
 * 新版读出 crypto.json 后用密码解开内层 zip，再走原来的 manifest/合并逻辑。
 * 只跑在服务端，所以直接用 node:crypto，不需要把 WebCrypto 差异带进客户端。
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

export const BACKUP_ENCRYPTED_FORMAT = 'mo-reader-backup-encrypted'
export const BACKUP_CRYPTO_FILE = 'crypto.json'
export const BACKUP_CIPHER_FILE = 'backup.enc'
export const BACKUP_CRYPTO_VERSION = 1
export const BACKUP_PASSWORD_MIN = 4
export const BACKUP_PASSWORD_MAX = 128

const SALT_BYTES = 16
const IV_BYTES = 12
const KEY_BYTES = 32
const TAG_BYTES = 16
/** scrypt 参数固定写进 header，导入时按 header 解，不依赖运行环境默认值。 */
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1

export interface BackupCryptoHeader {
  format: typeof BACKUP_ENCRYPTED_FORMAT
  version: number
  kdf: 'scrypt'
  n: number
  r: number
  p: number
  salt: string
  iv: string
  tag: string
}

export function normalizeBackupPassword(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 导出前先校验密码：空串表示不加密；非空至少 4 位，避免用户以为加密了其实没设。 */
export function backupPasswordError(password: string): string {
  if (!password) return ''
  if (password.length < BACKUP_PASSWORD_MIN) return `密码至少 ${BACKUP_PASSWORD_MIN} 位`
  if (password.length > BACKUP_PASSWORD_MAX) return `密码不能超过 ${BACKUP_PASSWORD_MAX} 位`
  return ''
}

function base64(value: Buffer): string {
  return value.toString('base64')
}

function bytesOf(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !value) return null
  try {
    const decoded = Buffer.from(value, 'base64')
    return decoded.length ? decoded : null
  } catch {
    return null
  }
}

function deriveKey(password: string, salt: Buffer, n: number, r: number, p: number): Buffer {
  return scryptSync(password, salt, KEY_BYTES, { N: n, r, p, maxmem: 64 * 1024 * 1024 })
}

/** 校验导入端读到的 crypto.json；字段缺失/版本过高都给出可读原因。 */
export function parseBackupCryptoHeader(value: unknown): BackupCryptoHeader {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('加密备份缺少 crypto.json')
  }
  const record = value as Record<string, unknown>
  if (record.format !== BACKUP_ENCRYPTED_FORMAT) throw new Error('不是墨读加密备份')
  const version = Number(record.version)
  if (!Number.isInteger(version) || version < 1) throw new Error('加密备份版本无效')
  if (version > BACKUP_CRYPTO_VERSION) throw new Error('加密备份来自更新版本的墨读，请先升级')
  const salt = bytesOf(record.salt)
  const iv = bytesOf(record.iv)
  const tag = bytesOf(record.tag)
  if (!salt || salt.length < 8 || !iv || iv.length !== IV_BYTES || !tag || tag.length !== TAG_BYTES) {
    throw new Error('加密备份的密钥参数不完整')
  }
  return {
    format: BACKUP_ENCRYPTED_FORMAT,
    version,
    kdf: 'scrypt',
    n: Number(record.n) || SCRYPT_N,
    r: Number(record.r) || SCRYPT_R,
    p: Number(record.p) || SCRYPT_P,
    salt: base64(salt),
    iv: base64(iv),
    tag: base64(tag),
  }
}

/**
 * 把明文 zip 流式加密成 backup.enc。
 * 返回的 header 需要写进 crypto.json；tag 在流结束后才由 cipher 给出。
 */
export async function encryptBackupFile(
  inputPath: string,
  outputPath: string,
  password: string,
): Promise<BackupCryptoHeader> {
  if (!password) throw new Error('请先设置备份密码')
  const salt = randomBytes(SALT_BYTES)
  const iv = randomBytes(IV_BYTES)
  const key = deriveKey(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  await pipeline(createReadStream(inputPath), cipher, createWriteStream(outputPath))
  return {
    format: BACKUP_ENCRYPTED_FORMAT,
    version: BACKUP_CRYPTO_VERSION,
    kdf: 'scrypt',
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    salt: base64(salt),
    iv: base64(iv),
    tag: base64(cipher.getAuthTag()),
  }
}

/** 解密内层 zip；密码错（GCM 校验失败）统一成一句人话，不把底层错误抛给用户。 */
export function decryptBackupBuffer(
  ciphertext: Buffer,
  password: string,
  header: BackupCryptoHeader,
): Buffer {
  if (!password) throw new Error('这是加密备份，请输入导出时设置的密码')
  const salt = Buffer.from(header.salt, 'base64')
  const iv = Buffer.from(header.iv, 'base64')
  const tag = Buffer.from(header.tag, 'base64')
  const key = deriveKey(password, salt, header.n, header.r, header.p)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    throw new Error('密码不对，无法解密备份')
  }
}

/** 加密过程中断时删掉半成品，避免导出目录留下打不开的 .enc。 */
export async function removeQuietly(path: string): Promise<void> {
  await unlink(path).catch(() => undefined)
}
