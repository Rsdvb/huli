import type { PlanLimit } from '@shared/agent-host'
import { evenPacePercent, type LimitLevel } from '@shared/plan-limits'

export { limitLevel, type LimitLevel } from '@shared/plan-limits'

/** From this whole percentage used, compact lines say when a window resets beside its figure. */
export const RESET_SHOWN_AT = 80

/** A window used up: reached, or at 100% by the whole percentage shown. */
export function isUsedUp(limit: Pick<PlanLimit, 'usedPercent' | 'state'>): boolean {
  return limit.state === 'reached' || Math.round(limit.usedPercent ?? 0) >= 100
}

/**
 * Whether a compact line says when the window resets: from 80% used, or used up, while its reset
 * is still ahead. Under that, the reset stays in the details.
 */
export function showsReset(
  limit: Pick<PlanLimit, 'usedPercent' | 'state' | 'resetsAt'>,
  now: number,
): boolean {
  if (limit.resetsAt === null || limit.resetsAt <= now) return false
  return isUsedUp(limit) || Math.round(limit.usedPercent ?? 0) >= RESET_SHOWN_AT
}

/** Whether plan limits show the share used or the share left. */
export type LimitView = 'used' | 'left'

/** The percentage a window shows, from its whole percentage used; used and left add up to 100. */
export function shownPercent(used: number, view: LimitView): number {
  return view === 'left' ? Math.max(0, 100 - used) : used
}

/** A window's percentage as the view shows it; null when the window reports none. */
export function limitPercent(
  limit: Pick<PlanLimit, 'usedPercent'>,
  view: LimitView,
): number | null {
  return limit.usedPercent === null ? null : shownPercent(Math.round(limit.usedPercent), view)
}

/**
 * A model group's name as a card line shows it: without the "Models" every group of Antigravity's
 * ends in, and its "and" in the interface's language, e.g. "Claude 和 GPT".
 */
export function groupName(model: string, and: string): string {
  return model.replace(/\s+models?$/i, '').replace(/\s+and\s+/i, ` ${and.trim()} `)
}

/** A limit bar's fill at each level. */
export const LIMIT_FILL: Record<LimitLevel, string> = {
  ok: 'bg-limit-ok',
  warn: 'bg-limit-warn',
  bad: 'bg-limit-bad',
}

/** A limit ring's color at each level, drawn with `currentColor`. */
export const LIMIT_STROKE: Record<LimitLevel, string> = {
  ok: 'text-limit-ok',
  warn: 'text-limit-warn',
  bad: 'text-limit-bad',
}

/** A limit's percentage at each level: the bar colors are too light for text. */
export const LIMIT_TEXT: Record<LimitLevel, string> = {
  ok: 'text-tertiary',
  warn: 'text-warning',
  bad: 'text-danger',
}

/**
 * Huli: where a window's bar marks the even pace, 0 to 100 in the view's terms: the share used by
 * now were the window's use spread evenly, or the share that would be left. Null where none.
 */
export function paceMark(
  limit: Pick<PlanLimit, 'window' | 'label' | 'resetsAt'>,
  view: LimitView,
  now: number,
): number | null {
  const pace = evenPacePercent(limit, now)
  if (pace === null) return null
  return Math.round(view === 'left' ? 100 - pace : pace)
}

/** Input item for ordering plan-limit windows from outermost ring / top row downward. */
export interface PlanWindowOrderEntry<T> {
  item: T
  /** The model or model group this window scopes; null for a plan-wide window. */
  scope: string | null
  /** Duration rank where larger values sit further out (outermost first); -1 when unknown. */
  length: number
  /** Whether the window narrows a per-model slice of a plan window (defaults to scope !== null). */
  perModel?: boolean
}

/**
 * Orders plan-limit windows for display (top-to-bottom list and outermost-to-innermost rings).
 *
 * When a card has no timed plan-wide base pool and contains at least one multi-window model group
 * (such as Google Antigravity's Gemini Models and Claude and GPT models), windows are grouped in
 * upstream first-seen model-group order with longer periods before shorter ones inside each group
 * (e.g. Weekly before 5-hour), leaving any untimed unscoped entries (e.g. overage) at the end.
 *
 * Otherwise (single base-pool accounts such as Codex or Claude Code), windows are ordered from
 * longest period to shortest, with plan-wide windows outside per-model windows of the same length,
 * preserving upstream order on ties.
 */
export function orderPlanWindows<T>(entries: readonly PlanWindowOrderEntry<T>[]): T[] {
  const indexed = entries.map((entry, index) => {
    const scopeKey = entry.scope?.trim().toLowerCase() || null
    return {
      item: entry.item,
      scopeKey,
      length: entry.length,
      perModel: entry.perModel ?? scopeKey !== null,
      index,
    }
  })

  const scopeCounts = new Map<string, number>()
  let hasBasePool = false
  for (const entry of indexed) {
    if (entry.scopeKey !== null) {
      scopeCounts.set(entry.scopeKey, (scopeCounts.get(entry.scopeKey) ?? 0) + 1)
    } else if (entry.length >= 0) {
      hasBasePool = true
    }
  }

  const hasMultiWindowGroup = [...scopeCounts.values()].some((count) => count > 1)
  if (!hasBasePool && hasMultiWindowGroup) {
    const groupOrder = new Map<string, number>()
    for (const entry of indexed) {
      if (entry.scopeKey !== null && !groupOrder.has(entry.scopeKey)) {
        groupOrder.set(entry.scopeKey, groupOrder.size)
      }
    }
    const groupRank = (scopeKey: string | null): number =>
      scopeKey === null ? groupOrder.size : groupOrder.get(scopeKey)!
    return [...indexed]
      .sort(
        (a, b) =>
          groupRank(a.scopeKey) - groupRank(b.scopeKey) || b.length - a.length || a.index - b.index,
      )
      .map((entry) => entry.item)
  }

  return [...indexed]
    .sort(
      (a, b) => b.length - a.length || Number(a.perModel) - Number(b.perModel) || a.index - b.index,
    )
    .map((entry) => entry.item)
}
