// ui-reader-status.ts — 共享 GPU 阅读器状态/提示组件(#194 #216 t216c)。
//
// 规格 #194:DOM 只保留不可见的语义/选区层;阅读页 App 级状态(提示 toast、媒体回退
// 提示+重下按钮、低对比提示、加载/空/章节错误+重试)全部迁到 GPU 呈现。本模块是五个
// 阅读器壳(reader/comic/pdf/audio/video-shell)共用的状态条/提示组件:
// - 纯函数:文本折行、状态行布局、命中、语义节点(单测直接 import,不依赖 DOM/WebGL);
// - ReaderStatusStack:三槽状态栈(loading/常驻列表/toast)+ toast 自动消失定时;
// - drawReaderStatusRows:经 SceneEnv.draw(实心矩形)+ UiTextRenderer 绘制,画在阅读器
//   内容之上、不遮壳层顶条(insets 由各壳传入);命中仅在可见区域(布局行)消费。
//
// 视频特别说明:状态条画在 WebGL2 画布上,位于原生 <video> 叠层**之下**(叠层是 DOM
// 元素,永远压在画布之上)。#t216c-fix:视频壳不再假设「重叠也无妨」——壳层把状态行
// 底缘经 videoStatusInset 算成 videoLayout 的 statusInset,视频 availTop 下移到状态行
// 之下(视频下移/缩小),状态条整体落在视频矩形之外:既不被不透明叠层遮盖,动作按钮
// 也能经画布命中点击(叠层 pointer-events:auto 只吞视频矩形内的点击)。
//
// 硬约束:本文件被 esbuild 打进各壳 bundle(单测经 node 24 类型剥离直接 import 源码);
// **只允许 import type**(与 render-core 同口径),不得 import DOM 专有/运行时时模块。

import type { RGBA, SceneEnv } from './types'
import type { SemanticNode, SemanticRect, SemanticStates } from './ui-semantic'
import type { UiTextRenderer } from './ui-text'

// ---------------------------------------------------------------------------
// 类型契约
// ---------------------------------------------------------------------------

/** 状态色调:info=普通提示/加载,notice=回退/警告,error=错误(语义 alert)。 */
export type ReaderStatusTone = 'info' | 'notice' | 'error'

/** 状态条可选动作按钮(label + 回调;可禁用/忙碌)。 */
export interface ReaderStatusAction {
  label: string
  /** 激活回调(壳层异常隔离后调用)。 */
  onActivate?: () => void
  /** 禁用:不进焦点循环、命中不激活。 */
  disabled?: boolean
  /** 忙碌:按钮文案由调用方给(如「重下中…」),语义节点带 busy 态。 */
  busy?: boolean
}

/** 一条状态/提示规格。 */
export interface ReaderStatusSpec {
  tone: ReaderStatusTone
  /** 提示文本(空/空白 = 该槽不出现)。 */
  text: string
  /** 可选动作按钮(最多一个)。 */
  action?: ReaderStatusAction
  /** 忙碌态(加载中等;语义节点 busy)。 */
  busy?: boolean
  /** 自动消失毫秒(toast 槽;缺省用栈的 defaultToastMs;0 = 不自动消失)。 */
  autoDismissMs?: number
}

/** 状态行几何(绘制/命中/语义共用同一布局)。 */
export interface ReaderStatusRow {
  spec: ReaderStatusSpec
  /** 整条背景矩形。 */
  banner: SemanticRect
  /** 折行后的每行文本矩形(与 lineTexts 一一对应)。 */
  lines: SemanticRect[]
  /** 折行后的每行文本内容。 */
  lineTexts: string[]
  /** 动作按钮矩形(无动作为 null)。 */
  action: SemanticRect | null
}

/** 壳层内边距(状态条避开壳层顶条/底条/侧 rail 的 insets,CSS px)。 */
export interface ReaderStatusInsets {
  top: number
  bottom: number
  left: number
  right: number
}

// ---------------------------------------------------------------------------
// 几何常量(单测锁定)
// ---------------------------------------------------------------------------

export const STATUS_FONT = 14
export const STATUS_LINE_H = 20
export const STATUS_PAD_X = 14
export const STATUS_PAD_Y = 8
export const STATUS_MARGIN = 12
export const STATUS_TOP_GAP = 8
export const STATUS_ROW_GAP = 8
export const STATUS_MAX_W = 560
export const STATUS_MAX_LINES = 2
export const STATUS_ACTION_H = 32
export const STATUS_ACTION_PAD_X = 12
export const STATUS_ACTION_PAD_Y = 6
export const STATUS_ACTION_GAP = 10
export const STATUS_ACTION_MIN_W = 88
/** toast 缺省存在时长(毫秒;旧 reader-hint 口径 4000)。 */
export const READER_TOAST_MS = 4000

/** 语义节点 id:第 0 行 = reader-status / reader-status-action;第 n(>0)行带 -<n+1> 后缀。 */
export function readerStatusNodeIds(rowIndex: number): { status: string; action: string } {
  return rowIndex === 0
    ? { status: 'reader-status', action: 'reader-status-action' }
    : { status: `reader-status-${rowIndex + 1}`, action: `reader-status-action-${rowIndex + 1}` }
}

/** 动作按钮 id → 行号(解析失败回 -1)。 */
export function readerStatusActionRowId(actionId: string): number {
  if (actionId === 'reader-status-action') return 0
  const prefix = 'reader-status-action-'
  if (!actionId.startsWith(prefix)) return -1
  const n = Number(actionId.slice(prefix.length))
  return Number.isInteger(n) && n >= 2 ? n - 1 : -1
}

// ---------------------------------------------------------------------------
// 纯函数:宽度估算/折行
// ---------------------------------------------------------------------------

/**
 * measure 适配:探测一次真实测量(FontManager 上下文需要 DOM);
 * 失败(node 单测无 DOM 环境)回退 undefined → readerStatusRows 用估算宽度。
 * 浏览器恒成功;单测几何断言基于同一布局源,命中/语义一致性不受影响。
 */
export function makeReaderStatusMeasure(
  realMeasure: ((s: string) => number) | null | undefined,
): ((s: string) => number) | undefined {
  if (!realMeasure) return undefined
  try {
    realMeasure('测')
    return realMeasure
  } catch {
    return undefined
  }
}

/**
 * 无 UiTextRenderer 时的宽度估算(布局回退口径;有实测注入时不用):
 * CJK/全角(>=U+2E80)按 1em,空格 0.3em,其余 0.55em。
 */
export function estimateReaderStatusWidth(text: string, fontSize: number): number {
  let w = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x2e80) w += fontSize
    else if (ch === ' ') w += fontSize * 0.3
    else w += fontSize * 0.55
  }
  return w
}

function inRect(r: SemanticRect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
}

/**
 * 文本折行(贪心,按码点;CJK 友好):超过 maxWidth 断行,最多 maxLines 行;
 * 仍超出时最后一行截断加「…」。measure 注入实测宽度(缺省估算)。
 */
export function wrapReaderStatusText(
  text: string,
  maxWidth: number,
  measure: (s: string) => number = (s) => estimateReaderStatusWidth(s, STATUS_FONT),
  maxLines: number = STATUS_MAX_LINES,
): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (maxWidth <= 0) return [trimmed]
  const chars = Array.from(trimmed)
  const lines: string[] = []
  let cur = ''
  for (const ch of chars) {
    const next = cur + ch
    if (cur && measure(next) > maxWidth) {
      lines.push(cur)
      cur = ch
      if (lines.length === maxLines) break
    } else {
      cur = next
    }
  }
  if (lines.length < maxLines && cur) lines.push(cur)
  // 行数到顶仍有剩余文本:最后一行截断加「…」(单行口径,与 ui-text maxWidth 截断同形)。
  if (lines.length === maxLines) {
    const consumed = lines.join('').length
    if (consumed < chars.length) {
      // 从末行尾部回砍,给省略号让位(含省略号不超 maxWidth)。
      let last = lines[maxLines - 1]
      while (last.length > 0 && measure(last) + measure('…') > maxWidth) {
        last = Array.from(last).slice(0, -1).join('')
      }
      lines[maxLines - 1] = last + '…'
    }
  }
  return lines
}

// ---------------------------------------------------------------------------
// 纯函数:布局/命中/语义/焦点
// ---------------------------------------------------------------------------

/**
 * 状态行布局:specs 顺序自上而下堆叠(顶条之下),行距 STATUS_ROW_GAP;
 * 视口放不下(触底 insets.bottom)即丢弃剩余行(至少第一行;第一行都放不下回 [])。
 * measure 注入 UiTextRenderer.measure(缺省估算);banner 水平居中,宽
 * min(可用宽, STATUS_MAX_W);动作按钮右锚在条内、垂直居中。
 */
export function readerStatusRows(
  vw: number,
  vh: number,
  insets: ReaderStatusInsets,
  specs: readonly (ReaderStatusSpec | null | undefined)[],
  measure?: (s: string) => number,
): ReaderStatusRow[] {
  const m = measure ?? ((s: string) => estimateReaderStatusWidth(s, STATUS_FONT))
  const valid = specs.filter((s): s is ReaderStatusSpec => Boolean(s && s.text && s.text.trim().length > 0))
  if (valid.length === 0) return []
  const availW = vw - insets.left - insets.right - STATUS_MARGIN * 2
  const availH = vh - insets.top - insets.bottom
  if (availW <= 40 || availH <= 20) return []
  const bannerW = Math.min(availW, STATUS_MAX_W)
  const bannerX = insets.left + STATUS_MARGIN + (availW - bannerW) / 2
  const rows: ReaderStatusRow[] = []
  let y = insets.top + STATUS_TOP_GAP
  for (const spec of valid) {
    const action = spec.action && spec.action.label.trim() ? spec.action : null
    const actionW = action ? Math.max(STATUS_ACTION_MIN_W, Math.ceil(m(action.label)) + STATUS_ACTION_PAD_X * 2) : 0
    const textMaxW = bannerW - STATUS_PAD_X * 2 - (actionW ? actionW + STATUS_ACTION_GAP : 0)
    const lineTexts = wrapReaderStatusText(spec.text, textMaxW, m)
    const textH = lineTexts.length * STATUS_LINE_H
    const actionH = actionW ? STATUS_ACTION_H : 0
    const bannerH = Math.max(STATUS_PAD_Y * 2 + textH, actionH + STATUS_ACTION_PAD_Y * 2)
    if (rows.length > 0 && y + bannerH > vh - insets.bottom) break
    if (rows.length === 0 && y + bannerH > vh) break
    const lines: SemanticRect[] = lineTexts.map((_, i) => ({
      x: bannerX + STATUS_PAD_X,
      y: y + STATUS_PAD_Y + i * STATUS_LINE_H,
      width: textMaxW,
      height: STATUS_LINE_H,
    }))
    const actionRect: SemanticRect | null = actionW
      ? {
          x: bannerX + bannerW - STATUS_PAD_X - actionW,
          y: y + (bannerH - actionH) / 2,
          width: actionW,
          height: actionH,
        }
      : null
    rows.push({ spec, banner: { x: bannerX, y, width: bannerW, height: bannerH }, lines, lineTexts, action: actionRect })
    y += bannerH + STATUS_ROW_GAP
  }
  return rows
}

/** 命中:动作按钮优先于条背景;返回行号与部位,未命中/无行回 null。 */
export function readerStatusHit(
  rows: readonly ReaderStatusRow[],
  x: number,
  y: number,
): { rowIndex: number; part: 'action' | 'banner' } | null {
  for (const row of rows) {
    if (row.action && inRect(row.action, x, y)) return { rowIndex: rows.indexOf(row), part: 'action' }
  }
  for (let i = 0; i < rows.length; i++) {
    if (inRect(rows[i].banner, x, y)) return { rowIndex: i, part: 'banner' }
  }
  return null
}

/** 语义节点集合:reader-status*(role status/alert,name=文本)+ reader-status-action*(role button)。 */
export function readerStatusNodes(rows: readonly ReaderStatusRow[], focusId: string | null): SemanticNode[] {
  const nodes: SemanticNode[] = []
  rows.forEach((row, i) => {
    const ids = readerStatusNodeIds(i)
    const states: SemanticStates = {}
    if (row.spec.tone === 'error') states.error = true
    if (row.spec.busy) states.busy = true
    nodes.push({
      id: ids.status,
      role: row.spec.tone === 'error' ? 'alert' : 'status',
      name: row.spec.text,
      states: Object.keys(states).length > 0 ? states : undefined,
      bounds: row.banner,
    })
    const action = row.spec.action
    if (row.action && action && action.label.trim()) {
      const ast: SemanticStates = {}
      if (action.disabled) ast.disabled = true
      if (action.busy) ast.busy = true
      if (focusId === ids.action) ast.focused = true
      nodes.push({
        id: ids.action,
        role: 'button',
        name: action.label,
        states: Object.keys(ast).length > 0 ? ast : undefined,
        bounds: row.action,
      })
    }
  })
  return nodes
}

/** 可聚焦动作 id(可见、未禁用、未忙碌;顺序同布局)。 */
export function readerStatusFocusIds(rows: readonly ReaderStatusRow[]): string[] {
  const out: string[] = []
  rows.forEach((row, i) => {
    const a = row.spec.action
    if (row.action && a && a.label.trim() && !a.disabled && !a.busy) out.push(readerStatusNodeIds(i).action)
  })
  return out
}

/** 焦点 id → 焦点矩形(动作按钮;无则 null)。 */
export function readerStatusFocusRect(rows: readonly ReaderStatusRow[], focusId: string | null): SemanticRect | null {
  if (!focusId) return null
  const rowIndex = readerStatusActionRowId(focusId)
  if (rowIndex < 0 || rowIndex >= rows.length) return null
  return rows[rowIndex].action
}

// ---------------------------------------------------------------------------
// 绘制
// ---------------------------------------------------------------------------

interface ToneStyle {
  bg: RGBA
  text: string
  actionBg: RGBA
  actionText: string
  actionTextDisabled: string
}

const TONE_STYLES: Record<ReaderStatusTone, ToneStyle> = {
  info: { bg: [30, 34, 42, 255], text: '#eceef2', actionBg: [56, 62, 76, 255], actionText: '#ffffff', actionTextDisabled: '#9aa0ac' },
  notice: { bg: [70, 54, 16, 255], text: '#ffd580', actionBg: [104, 80, 24, 255], actionText: '#ffe9bd', actionTextDisabled: '#b09a6a' },
  error: { bg: [82, 26, 26, 255], text: '#ffa69e', actionBg: [126, 40, 40, 255], actionText: '#ffd9d4', actionTextDisabled: '#b07a74' },
}

/**
 * 绘制状态行:条背景(tone 色,alpha 0.96)+ 折行文本 + 动作按钮(禁用半透明)。
 * 文字经 uiText.drawText 批量累积(壳层负责本帧末 flushQuads)。
 */
export function drawReaderStatusRows(env: SceneEnv, rows: readonly ReaderStatusRow[], uiText: UiTextRenderer): void {
  for (const row of rows) {
    const tone = TONE_STYLES[row.spec.tone]
    env.draw.rect(row.banner.x, row.banner.y, row.banner.width, row.banner.height, tone.bg, 0.96)
    for (let i = 0; i < row.lineTexts.length; i++) {
      const lr = row.lines[i]
      uiText.drawText(env, row.lineTexts[i], lr.x, lr.y + (lr.height - STATUS_FONT) / 2, STATUS_FONT, tone.text, {
        lineHeight: lr.height,
      })
    }
    const action = row.spec.action
    if (row.action && action && action.label.trim()) {
      const disabled = action.disabled === true
      env.draw.rect(row.action.x, row.action.y, row.action.width, row.action.height, tone.actionBg, disabled ? 0.45 : 1)
      uiText.drawText(
        env,
        action.label,
        row.action.x + row.action.width / 2,
        row.action.y + (row.action.height - STATUS_FONT) / 2,
        STATUS_FONT,
        disabled ? tone.actionTextDisabled : tone.actionText,
        { align: 'center', lineHeight: row.action.height },
      )
    }
  }
}

// ---------------------------------------------------------------------------
// ReaderStatusStack:三槽状态栈(loading/常驻列表/toast)+ toast 定时
// ---------------------------------------------------------------------------

export interface ReaderStatusStackOptions {
  /** 任一槽变化回调(壳层据此 requestFrame/同步语义)。 */
  onChange?: () => void
  /** toast 缺省存在时长(毫秒;spec.autoDismissMs 优先;0 = 不自动消失)。 */
  defaultToastMs?: number
}

/**
 * 状态栈:三个独立槽互不覆盖——
 * - loading:加载占位(gpu-text-reader 挂载期自绘「加载中…」);
 * - persistent:常驻状态列表(章节错误/媒体回退/低对比,可多条同显,顺序即布局顺序);
 * - toast:瞬时提示(showReaderHint;autoDismissMs 到期自动清空,新 toast 替换旧 toast)。
 * dispose 清定时器与全部槽(壳层 unmount 用)。
 */
export class ReaderStatusStack {
  private loading: ReaderStatusSpec | null = null
  private persistent: ReaderStatusSpec[] = []
  private toast: ReaderStatusSpec | null = null
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  private toastGen = 0
  private readonly opts: ReaderStatusStackOptions

  constructor(opts: ReaderStatusStackOptions = {}) {
    this.opts = opts
  }

  setLoading(spec: ReaderStatusSpec | null | undefined): void {
    this.loading = spec && spec.text && spec.text.trim() ? { ...spec } : null
    this.opts.onChange?.()
  }

  /** 常驻槽单条(替换):spec 空/空白文本 = 清空。 */
  setStatus(spec: ReaderStatusSpec | null | undefined): void {
    this.persistent = spec && spec.text && spec.text.trim() ? [{ ...spec }] : []
    this.opts.onChange?.()
  }

  /** 常驻槽整批替换(多条同显;空条目过滤)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void {
    this.persistent = specs
      .filter((s): s is ReaderStatusSpec => Boolean(s && s.text && s.text.trim()))
      .map((s) => ({ ...s }))
    this.opts.onChange?.()
  }

  /** toast 槽:替换旧 toast;autoDismissMs(缺省 defaultToastMs/READER_TOAST_MS)>0 定时自动消失。 */
  showToast(spec: ReaderStatusSpec | null | undefined): void {
    if (!spec || !spec.text || !spec.text.trim()) return
    this.toast = { ...spec }
    this.clearToastTimer()
    const ms = spec.autoDismissMs ?? this.opts.defaultToastMs ?? READER_TOAST_MS
    if (ms > 0) {
      const gen = ++this.toastGen
      this.toastTimer = setTimeout(() => {
        this.toastTimer = null
        if (gen !== this.toastGen) return // 已被新 toast/dismiss 替换:不清。
        this.toast = null
        this.opts.onChange?.()
      }, ms)
    }
    this.opts.onChange?.()
  }

  /** 立即收起 toast(换 toast/手动关闭;作废在飞定时器)。 */
  dismissToast(): void {
    this.toastGen++
    this.clearToastTimer()
    if (this.toast === null) return
    this.toast = null
    this.opts.onChange?.()
  }

  /** 当前全部状态(布局顺序:loading → 常驻列表 → toast)。 */
  specs(): ReaderStatusSpec[] {
    const out: ReaderStatusSpec[] = []
    if (this.loading) out.push(this.loading)
    out.push(...this.persistent)
    if (this.toast) out.push(this.toast)
    return out
  }

  /** 观测视图(单测/冒烟断言用;副本)。 */
  view(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null } {
    return {
      loading: this.loading ? { ...this.loading } : null,
      persistent: this.persistent.map((s) => ({ ...s })),
      toast: this.toast ? { ...this.toast } : null,
    }
  }

  private clearToastTimer(): void {
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer)
      this.toastTimer = null
    }
  }

  /** 释放:清定时器与全部槽(幂等)。 */
  dispose(): void {
    this.toastGen++
    this.clearToastTimer()
    this.loading = null
    this.persistent = []
    this.toast = null
  }
}

// ---------------------------------------------------------------------------
// #t217 R3 ReaderStatusHost:壳侧共享组合类(三壳状态接线去重)
// ---------------------------------------------------------------------------

export interface ReaderStatusHostOptions {
  /** 变更驱动的重排回调(壳层 relayoutStatus:重算状态行布局)。先于 requestFrame。 */
  onLayout?: () => void
  /** 变更驱动的重绘请求回调(壳层 requestFrame)。 */
  requestFrame?: () => void
  /** toast 缺省存在时长(透传 ReaderStatusStack;缺省 READER_TOAST_MS)。 */
  defaultToastMs?: number
}

/**
 * #t217 R3:壳侧状态条共享组合类——持有 ReaderStatusStack,统一 audio/video/comic
 * 三壳此前逐字节相同的 setStatus/setStatuses/showToast/statusView/specs/dispose 接线。
 * 任一槽变更:先 onLayout(壳层重排状态行)再 requestFrame(壳层请求重绘)——与旧壳层
 * 内联接线「栈更新→重排→请求重绘」终态一致(调度器合并帧请求),公共行为零漂移。
 * 壳层仍保留各自的 relayoutStatus/绘制/命中/语义拼装(各壳 insets/避让不同,不抽象)。
 */
export class ReaderStatusHost {
  private readonly stack: ReaderStatusStack
  private readonly opts: ReaderStatusHostOptions

  constructor(opts: ReaderStatusHostOptions = {}) {
    this.opts = opts
    this.stack = new ReaderStatusStack({
      onChange: () => {
        this.opts.onLayout?.()
        this.opts.requestFrame?.()
      },
      ...(opts.defaultToastMs !== undefined ? { defaultToastMs: opts.defaultToastMs } : {}),
    })
  }

  /** 常驻状态单槽(替换);null/空白文本 = 清空。 */
  setStatus(status: ReaderStatusSpec | null | undefined): void {
    this.stack.setStatus(status)
  }

  /** 常驻状态整批替换(多条同显;空条目过滤;顺序即布局顺序)。 */
  setStatuses(specs: readonly (ReaderStatusSpec | null | undefined)[]): void {
    this.stack.setStatuses(specs)
  }

  /** 瞬时提示 toast(autoDismissMs 到期自动消失;新 toast 替换旧 toast)。 */
  showToast(spec: ReaderStatusSpec | null | undefined): void {
    this.stack.showToast(spec)
  }

  /** 观测视图(单测/冒烟/E2E 断言用;副本)。 */
  view(): { loading: ReaderStatusSpec | null; persistent: ReaderStatusSpec[]; toast: ReaderStatusSpec | null } {
    return this.stack.view()
  }

  /** 当前全部槽 specs(壳层 relayoutStatus 布局用;loading → 常驻 → toast)。 */
  specs(): ReaderStatusSpec[] {
    return this.stack.specs()
  }

  /** 释放:清定时器与全部槽(壳层 unmount 用;幂等;不触发回调)。 */
  dispose(): void {
    this.stack.dispose()
  }
}
