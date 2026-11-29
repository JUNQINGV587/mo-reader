/** 自动任务只在前台页面打开时跑，不引入后台常驻进程。 */
export type AutoTaskTarget = 'shelf' | 'sources'

export interface AutoTaskConfig {
  enabled: boolean
  intervalMinutes: number
  target: AutoTaskTarget
  lastAt: string
  lastMessage: string
}

export const AUTO_TASK_INTERVALS = [15, 30, 60, 180, 360, 720, 1440] as const
export const AUTO_TASK_TARGETS: Array<{ value: AutoTaskTarget; label: string }> = [
  { value: 'shelf', label: '更新书架目录' },
  { value: 'sources', label: '刷新订阅源' },
]
export const AUTO_TASK_MIN_INTERVAL = 15
export const AUTO_TASK_MAX_INTERVAL = 1440

export const DEFAULT_AUTO_TASK: AutoTaskConfig = {
  enabled: false,
  intervalMinutes: 60,
  target: 'shelf',
  lastAt: '',
  lastMessage: '',
}

export function normalizeAutoTask(value: unknown): AutoTaskConfig {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const raw = Number(source.intervalMinutes)
  const interval = Number.isFinite(raw) ? Math.min(AUTO_TASK_MAX_INTERVAL, Math.max(AUTO_TASK_MIN_INTERVAL, Math.round(raw))) : DEFAULT_AUTO_TASK.intervalMinutes
  return {
    enabled: source.enabled === true,
    intervalMinutes: interval,
    target: source.target === 'sources' ? 'sources' : 'shelf',
    lastAt: typeof source.lastAt === 'string' ? source.lastAt.slice(0, 40) : '',
    lastMessage: typeof source.lastMessage === 'string' ? source.lastMessage.slice(0, 300) : '',
  }
}

/** 上次执行时间缺失或已超过间隔则到期。 */
export function autoTaskDue(task: AutoTaskConfig, now = Date.now()): boolean {
  if (!task.enabled) return false
  const last = Date.parse(task.lastAt)
  if (!Number.isFinite(last)) return true
  return now - last >= task.intervalMinutes * 60_000
}

export function autoTaskNextAt(task: AutoTaskConfig): number {
  const last = Date.parse(task.lastAt)
  if (!Number.isFinite(last)) return 0
  return last + task.intervalMinutes * 60_000
}
