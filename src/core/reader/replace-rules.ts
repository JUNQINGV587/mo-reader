import type { ReaderReplaceRule } from './settings.js'

/** 试替换的硬上限：超过 3000ms 就报超时，避免一条坏正则把界面卡死。 */
export const REPLACE_SAMPLE_TIMEOUT_MS = 3000
export const REPLACE_SAMPLE_MAX_CHARS = 200_000

export interface ReplaceSampleResult {
  output: string
  elapsedMs: number
  timedOut: boolean
  error: string
}

/** 在样本上按顺序试跑规则；只用于设置页，不参与正式阅读渲染。 */
export function testReplaceRules(
  rules: readonly ReaderReplaceRule[],
  sample: string,
  now: () => number = Date.now,
): ReplaceSampleResult {
  if (sample.length > REPLACE_SAMPLE_MAX_CHARS) {
    return { output: '', elapsedMs: 0, timedOut: false, error: `样本太长（上限 ${REPLACE_SAMPLE_MAX_CHARS} 字）` }
  }
  const started = now()
  let output = sample
  for (const rule of rules) {
    if (now() - started > REPLACE_SAMPLE_TIMEOUT_MS) {
      return { output: '', elapsedMs: now() - started, timedOut: true, error: '试替换超过 3 秒，已中止' }
    }
    if (!rule.enabled || !rule.pattern) continue
    try {
      output = rule.regex
        ? output.replace(new RegExp(rule.pattern, 'g'), rule.replacement ?? '')
        : output.split(rule.pattern).join(rule.replacement ?? '')
    } catch (error) {
      return {
        output: '',
        elapsedMs: now() - started,
        timedOut: false,
        error: `规则「${rule.pattern}」不是合法正则：${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }
  return { output, elapsedMs: Math.max(0, now() - started), timedOut: false, error: '' }
}
