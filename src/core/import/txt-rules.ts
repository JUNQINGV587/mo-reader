/**
 * TXT 目录规则：用户自定义的正则行匹配器，按保存顺序生效。
 * 纯逻辑模块，不依赖 iconv，客户端可以直接用来做「示例试切」。
 */
export interface TxtTocRule {
  id: string
  name: string
  /** 正则源码；逐行匹配，不需要 ^ $ 也能命中整行。 */
  pattern: string
  /** 正则 flags，只允许 i/m/s/u。 */
  flags: string
  enabled: boolean
}

export const TXT_TOC_RULE_MAX = 20
export const TXT_TOC_PATTERN_MAX = 200
export const TXT_TOC_NAME_MAX = 40
export const TXT_TOC_SAMPLE_MAX = 100_000
const FLAG_RE = /^[imsu]*$/
const ID_RE = /^[a-z0-9-]{1,40}$/

function cleanString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 校验 pattern/flags 能否编译；返回 null 表示可用，否则是可读原因。 */
export function txtTocRuleError(rule: Pick<TxtTocRule, 'pattern' | 'flags'>): string | null {
  if (!rule.pattern.trim()) return '正则不能为空'
  if (!FLAG_RE.test(rule.flags)) return 'flags 只支持 i/m/s/u'
  try {
    new RegExp(rule.pattern, rule.flags)
    return null
  } catch (error) {
    return `正则无效：${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * 宽松模式丢弃坏规则、严格模式抛可读错误；id 缺失/重复时按位置回退，
 * 保证设置页保存的规则顺序稳定且可复用。
 */
export function normalizeTxtTocRules(value: unknown, options: { strict?: boolean } = {}): TxtTocRule[] {
  if (!Array.isArray(value)) return []
  if (options.strict && value.length > TXT_TOC_RULE_MAX) {
    throw new Error(`最多保存 ${TXT_TOC_RULE_MAX} 条 TXT 目录规则`)
  }
  const seen = new Set<string>()
  const rules: TxtTocRule[] = []
  for (const [index, raw] of value.entries()) {
    if (!raw || typeof raw !== 'object') {
      if (options.strict) throw new Error(`第 ${index + 1} 条目录规则格式不对`)
      continue
    }
    const source = raw as Record<string, unknown>
    const pattern = cleanString(source.pattern, TXT_TOC_PATTERN_MAX)
    const flags = cleanString(source.flags, 4) || ''
    const problem = txtTocRuleError({ pattern, flags })
    if (problem) {
      if (options.strict) throw new Error(`第 ${index + 1} 条目录规则：${problem}`)
      continue
    }
    const name = cleanString(source.name, TXT_TOC_NAME_MAX) || `规则 ${rules.length + 1}`
    let id = cleanString(source.id, 40)
    if (!ID_RE.test(id) || seen.has(id)) id = `rule-${index + 1}`
    seen.add(id)
    rules.push({ id, name, pattern, flags, enabled: source.enabled !== false })
  }
  return rules.slice(0, TXT_TOC_RULE_MAX)
}

export interface CompiledTxtTocRules {
  patterns: RegExp[]
  /** 与 patterns 一一对应的规则名，用于试切结果说明。 */
  names: string[]
}

/** 只编译启用中的规则；顺序即用户保存的顺序。 */
export function compileTxtTocRules(rules: readonly TxtTocRule[]): CompiledTxtTocRules {
  const patterns: RegExp[] = []
  const names: string[] = []
  for (const rule of rules) {
    if (!rule.enabled) continue
    if (txtTocRuleError(rule)) continue
    try {
      patterns.push(new RegExp(rule.pattern, rule.flags))
      names.push(rule.name)
    } catch {
      // normalize 已校验；这里兜住运行时被改坏的规则。
    }
  }
  return { patterns, names }
}

export interface TxtTocPreview {
  titles: string[]
  /** 每条标题命中的规则序号（从 1 开始）；内置规则为 0。 */
  matchedRules: number[]
  error: string
}

/**
 * 示例试切：只列出会被当作章节标题的行，不真正切正文。
 * sample 超长时截断，避免设置页输入巨量文本卡死。
 */
export function previewTxtTocRules(
  rules: readonly TxtTocRule[],
  sample: string,
  builtinMatcher?: (line: string) => boolean,
): TxtTocPreview {
  const text = sample.slice(0, TXT_TOC_SAMPLE_MAX)
  if (!text.trim()) return { titles: [], matchedRules: [], error: '先粘贴一段示例文本' }
  const { patterns } = compileTxtTocRules(rules)
  const titles: string[] = []
  const matchedRules: number[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.length > 48) continue
    const index = patterns.findIndex((pattern) => pattern.test(trimmed))
    if (index >= 0) {
      titles.push(trimmed)
      matchedRules.push(index + 1)
    } else if (builtinMatcher?.(trimmed)) {
      titles.push(trimmed)
      matchedRules.push(0)
    }
  }
  return { titles, matchedRules, error: '' }
}
