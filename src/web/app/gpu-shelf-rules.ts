/**
 * TXT 目录规则 / 分组管理子块的纯逻辑(卡 t206c,spec #194 / issue #206 第三张)。
 *
 * 与 gpu-shelf-tools.ts 同一契约:本文件只做纯函数与常量,不触 DOM/WebGL;
 * 场景(gpu-app-shell.ts)持有宿主 view 的镜像,控件动作经 onShelfAction 把
 * 动作值 + 完整草稿 JSON(payload)交回宿主,宿主改完后回传新 view。
 *
 * 规则切分复用 src/core/import/txt-rules.ts 的 previewTxtTocRules(内置
 * 兜底 matcher 用 txt-detect.ts 的 isBuiltinTxtTocLine),不重写规则引擎。
 *
 * 语义 id 约定(卡 §交付 固定 id + 行级后缀):
 * - 规则行字段 shelf-txt-rule-<ruleId>-name|-pattern|-flags(原生输入);
 * - 分组行字段 shelf-group-name-<rowId>(原生输入,新建分组名固定
 *   shelf-group-new);
 * - 行内开关/按钮 shelf-txt-rule-<ruleId>-enabled|-up|-down|-remove、
 *   shelf-group-<norefresh|readonly|save|up|down|remove>-<rowId>。
 * 行级按钮 id 带行后缀保证同刻唯一(草稿增删后规则 id 会变,字段/按钮
 * id 随之换,场景按 id 重建,不残留)。
 *
 * 借角色说明(沿 t206b 先例):语义树无 checkbox 角色,行内开关用
 * role='button' + checked 状态(aria-checked);「组」容器用 role='group'
 * (SemanticRole 无 group 时借 scrollbox→group 映射,见 gpu-app-shell 注释)。
 */

import {
  TXT_TOC_RULE_MAX,
  previewTxtTocRules,
  type TxtTocPreview,
  type TxtTocRule,
} from '../../core/import/txt-rules'
import { isBuiltinTxtTocLine } from '../../core/import/txt-detect'

export type { TxtTocPreview, TxtTocRule }
export { TXT_TOC_RULE_MAX }

// ---------------------------------------------------------------------------
// 动作值(宿主 handler 名;E2E 语义断言同源)
// ---------------------------------------------------------------------------

export const SHELF_RULE_ACTIONS = {
  toggleTxtRules: 'toggle-txt-rules',
  addTxtRule: 'add-txt-rule',
  removeTxtRule: 'remove-txt-rule',
  moveTxtRule: 'move-txt-rule',
  toggleTxtRuleEnabled: 'toggle-txt-rule-enabled',
  testTxtRules: 'test-txt-rules',
  saveTxtRules: 'save-txt-rules',
  toggleGroupManager: 'toggle-group-manager',
  saveGroup: 'save-group',
  toggleGroupFlag: 'toggle-group-flag',
  moveGroup: 'move-group',
  removeGroup: 'remove-group',
  createGroup: 'create-group',
} as const

export const SHELF_RULE_ALL_ACTIONS: readonly string[] = Object.values(SHELF_RULE_ACTIONS)

// ---------------------------------------------------------------------------
// 原生输入字段 id(场景 getShelfToolFields / mount 层 Enter 提交同源)
// ---------------------------------------------------------------------------

/** TXT 规则示例文本 textarea。 */
export const SHELF_TXT_RULE_SAMPLE_FIELD = 'shelf-txt-rules-sample'
/** 分组管理「新建分组名」输入。 */
export const SHELF_GROUP_NEW_NAME_FIELD = 'shelf-group-new'

/** 规则行字段 id:name/pattern/flags 三个原生输入。 */
export function shelfTxtRuleFieldId(ruleId: string, part: 'name' | 'pattern' | 'flags'): string {
  return `shelf-txt-rule-${ruleId}-${part}`
}

/** 分组行「名称」原生输入 id。 */
export function shelfGroupNameFieldId(rowId: string): string {
  return `shelf-group-name-${rowId}`
}

// ---------------------------------------------------------------------------
// TXT 目录规则块
// ---------------------------------------------------------------------------

/**
 * 宿主可透传的规则块字段(全部可选,缺省即收起/空;见 resolveShelfRules)。
 * 草稿/预览/通知都由宿主拥有,场景只做镜像——折叠再展开不丢未保存草稿
 * (与旧 DOM 收起即重置不同,记入 proof gap)。
 */
export interface ShelfRulesFields {
  txtRulesOpen?: boolean
  /** 保存中:禁用「保存/试切」按钮(旧 DOM saving 态)。 */
  txtRuleBusy?: boolean
  /** 当前编辑草稿(未保存);保存成功后宿主应回传新持久化规则。 */
  txtRuleDraft?: readonly TxtTocRule[]
  txtRuleSample?: string
  /** 最近一次试切结果(标题命中 + 规则序号);null=还没试切过。 */
  txtRulePreview?: TxtTocPreview | null
  txtRuleNotice?: string
}

export interface ResolvedShelfRules extends Required<ShelfRulesFields> {}

export function resolveShelfRules(fields?: ShelfRulesFields | null): ResolvedShelfRules {
  return {
    txtRulesOpen: fields?.txtRulesOpen ?? false,
    txtRuleBusy: fields?.txtRuleBusy ?? false,
    // 深拷贝一层:场景镜像独立于宿主数组,防止互相污染。
    txtRuleDraft: fields?.txtRuleDraft ? fields.txtRuleDraft.map((r) => ({ ...r })) : [],
    txtRuleSample: fields?.txtRuleSample ?? '',
    txtRulePreview: fields?.txtRulePreview ?? null,
    txtRuleNotice: fields?.txtRuleNotice ?? '',
  }
}

/** 新规则草稿项:id 唯一、名称按当前条数编号、默认启用(旧 DOM 同构)。 */
export function newTxtRuleDraft(count: number): TxtTocRule {
  return {
    id: `rule-${Date.now().toString(36)}-${count}`,
    name: `规则 ${count + 1}`,
    pattern: '',
    flags: '',
    enabled: true,
  }
}

export function canAddTxtRule(draft: readonly TxtTocRule[]): boolean {
  return draft.length < TXT_TOC_RULE_MAX
}

export function txtRuleLimitNotice(): string {
  return `最多 ${TXT_TOC_RULE_MAX} 条规则`
}

/** 追加一条草稿;满上限时原样返回并给提示(不动原数组)。 */
export function addTxtRuleToDraft(
  draft: readonly TxtTocRule[],
): { draft: TxtTocRule[]; notice: string } {
  if (!canAddTxtRule(draft)) return { draft: [...draft], notice: txtRuleLimitNotice() }
  return { draft: [...draft, newTxtRuleDraft(draft.length)], notice: '' }
}

/** 删除第 index 条;越界原样返回拷贝。 */
export function removeTxtRuleAt(draft: readonly TxtTocRule[], index: number): TxtTocRule[] {
  if (!Number.isInteger(index) || index < 0 || index >= draft.length) return [...draft]
  const next = [...draft]
  next.splice(index, 1)
  return next
}

/** 第 index 条移动 delta 位(下移 +1/上移 -1);目标越界原样返回拷贝。 */
export function moveTxtRuleAt(
  draft: readonly TxtTocRule[],
  index: number,
  delta: number,
): TxtTocRule[] {
  const target = index + delta
  if (!Number.isInteger(index) || index < 0 || index >= draft.length) return [...draft]
  if (target < 0 || target >= draft.length) return [...draft]
  const next = [...draft]
  const [rule] = next.splice(index, 1)
  next.splice(target, 0, rule)
  return next
}

/** 翻转第 index 条 enabled;越界原样返回。 */
export function toggleTxtRuleEnabledAt(draft: readonly TxtTocRule[], index: number): TxtTocRule[] {
  if (!Number.isInteger(index) || index < 0 || index >= draft.length) return [...draft]
  const next = [...draft]
  next[index] = { ...next[index], enabled: !next[index].enabled }
  return next
}

/** 示例文本非空白才可试切(旧 DOM canTestTxtRules 同语义)。 */
export function canTestTxtRules(sample?: string | null): boolean {
  return (sample ?? '').trim().length > 0
}

/**
 * 保存前校验:任一条正则未填即拒(1 基文案,与旧 DOM 一致);
 * 正则合法性交给 normalizeTxtTocRules(strict) 在宿主保存路径处理。
 */
export function validateTxtRuleDraft(draft: readonly TxtTocRule[]): string | null {
  for (let i = 0; i < draft.length; i++) {
    if (!draft[i].pattern.trim()) return `第 ${i + 1} 条规则还没填正则`
  }
  return null
}

/**
 * 试切:直接复用 txt-rules 的 previewTxtTocRules;内置兜底 matcher 用
 * txt-detect 的 isBuiltinTxtTocLine(与导入检测同一判定)。
 */
export function runTxtRulesPreview(
  draft: readonly TxtTocRule[],
  sample: string,
): TxtTocPreview {
  return previewTxtTocRules(draft, sample, isBuiltinTxtTocLine)
}

export function txtRulesSavedNotice(count: number): string {
  return `已保存 ${count} 条规则，导入 TXT 时生效`
}

// ---------------------------------------------------------------------------
// 分组管理块
// ---------------------------------------------------------------------------

/** 分组管理行(宿主传入;场景/宿主共用的最小形状)。 */
export interface ShelfGroupRow {
  id: string
  name: string
  order: number
  /** 该分组书籍不自动刷新(旧 DOM bookGroupNoRefresh)。 */
  noRefresh: boolean
  /** 该分组书籍只读(旧 DOM bookGroupReadOnly)。 */
  readOnly: boolean
}

export interface ShelfGroupFields {
  groupManagerOpen?: boolean
  groupRows?: readonly ShelfGroupRow[]
  /** 行名草稿:id → 输入中值(未保存);场景按 id 键控镜像。 */
  groupDrafts?: Record<string, string>
  groupNotice?: string
}

export interface ResolvedShelfGroups extends Required<ShelfGroupFields> {}

function normalizeShelfGroupRow(value: Partial<ShelfGroupRow> | null | undefined): ShelfGroupRow | null {
  if (!value) return null
  const id = String(value.id ?? '').trim()
  if (!id) return null
  return {
    id,
    name: String(value.name ?? ''),
    order: Number(value.order) || 0,
    noRefresh: value.noRefresh === true,
    readOnly: value.readOnly === true,
  }
}

export function resolveShelfGroups(fields?: ShelfGroupFields | null): ResolvedShelfGroups {
  return {
    groupManagerOpen: fields?.groupManagerOpen ?? false,
    groupRows: fields?.groupRows
      ? fields.groupRows.map(normalizeShelfGroupRow).filter((r): r is ShelfGroupRow => r !== null)
      : [],
    groupDrafts: fields?.groupDrafts ? { ...fields.groupDrafts } : {},
    groupNotice: fields?.groupNotice ?? '',
  }
}

/** 行名显示值:草稿优先(键入中值),无草稿回退行名,未知 id 空串。 */
export function groupNameDraftOf(
  rows: readonly ShelfGroupRow[],
  drafts: Record<string, string> | undefined,
  id: string,
): string {
  const draft = drafts?.[id]
  if (typeof draft === 'string') return draft
  return rows.find((r) => r.id === id)?.name ?? ''
}

/** 新建分组名 trim 后非空才可提交(旧 DOM createBookGroup 同语义)。 */
export function canCreateGroup(name?: string | null): boolean {
  return (name ?? '').trim().length > 0
}

/** 行移动 delta 位;目标越界原样返回(与 moveTxtRuleAt 同构)。 */
export function moveGroupRowAt(
  rows: readonly ShelfGroupRow[],
  index: number,
  delta: number,
): ShelfGroupRow[] {
  const target = index + delta
  if (!Number.isInteger(index) || index < 0 || index >= rows.length) return [...rows]
  if (target < 0 || target >= rows.length) return [...rows]
  const next = [...rows]
  const [row] = next.splice(index, 1)
  next.splice(target, 0, row)
  return next
}

export function groupCreatedNotice(name: string): string {
  return `已新建分组「${name}」`
}

export function groupSavedNotice(name: string): string {
  return `已保存分组「${name}」`
}

export function groupRemovedNotice(name: string): string {
  return `已删除分组「${name}」，书回到未分组`
}

export function groupOrderSavedNotice(): string {
  return '分组顺序已保存'
}