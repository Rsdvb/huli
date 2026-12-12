import type { PlanLimit } from '@shared/agent-host'
import { backTime } from '@renderer/lib/format'
import {
  formatCountdown,
  formatPlanReset,
  formatPlanResetShort,
  type CountdownTextCatalog,
} from '@shared/plan-limits'
import { i18n } from '@renderer/lib/i18n'
import { isUsedUp, showsReset } from '@renderer/lib/plan-limit'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export type UsageTone = 'low' | 'medium' | 'high' | 'critical'

/**
 * A usage level, as the context's ring and percentage show it: below 50% used, 50 to 79%, 80 to
 * 94%, and from 95% or once the limit is reached. It goes by the whole percentage shown, so "80%"
 * never sits beside the level below. A plan limit's bar takes limitLevel instead.
 */
export function usageTone(limit: Pick<PlanLimit, 'usedPercent' | 'state'>): UsageTone {
  const used = Math.round(limit.usedPercent ?? 0)
  if (limit.state === 'reached' || used >= 95) return 'critical'
  if (used >= 80) return 'high'
  if (used >= 50) return 'medium'
  return 'low'
}

/** A percentage's text color at each usage level. */
export const USAGE_TONE_TEXT: Record<UsageTone, string> = {
  low: 'text-tertiary',
  medium: 'text-tertiary',
  high: 'text-warning',
  critical: 'text-danger',
}

const COUNTDOWN_CATALOG: CountdownTextCatalog & { resetsIn: (time: string) => string } = {
  minutes: (count) => i18n.t('sidebar:countdown.minutes', { count }),
  hours: (count) => i18n.t('sidebar:countdown.hours', { count }),
  hoursMinutes: (hours, minutes) => i18n.t('sidebar:countdown.hoursMinutes', { hours, minutes }),
  days: (count) => i18n.t('sidebar:countdown.days', { count }),
  daysHours: (days, hours) => i18n.t('sidebar:countdown.daysHours', { days, hours }),
  resetsIn: (time) => i18n.t('planReset.in', { time }),
}

/** Time left in its two largest units: "42m", "4h 46m", "5d 19h"; null once it has passed. */
export function countdown(ms: number): string | null {
  return formatCountdown(ms, COUNTDOWN_CATALOG)
}

/** Time left in its largest unit, rounded down, for a compact line: "40 min", "2 h", "3 d". */
function shortLeft(ms: number): string {
  if (ms < HOUR) return i18n.t('time.minutesShort', { count: Math.max(1, Math.floor(ms / MINUTE)) })
  if (ms < DAY) return i18n.t('time.hoursShort', { count: Math.floor(ms / HOUR) })
  return i18n.t('time.daysShort', { count: Math.floor(ms / DAY) })
}

/**
 * When a window near its end resets, for a compact line beside its figure: "resets in 2 h", or for
 * one used up, when it comes back, "back 2:40 AM". Null when the line says nothing of it: under
 * 80% used, or with no reset ahead.
 */
export function inlineReset(limit: PlanLimit, now: number): string | null {
  if (!showsReset(limit, now)) return null
  const at = limit.resetsAt!
  return isUsedUp(limit)
    ? i18n.t('planInline.back', { time: backTime(at, now) })
    : i18n.t('planInline.resets', { time: shortLeft(at - now) })
}

/**
 * Formats a plan limit window's reset time as a two-largest-unit relative countdown
 * (e.g. "Resets in 5d 19h" or "Resets in 4h 46m"); returns null once the reset has passed.
 */
export function planReset(at: number, now = Date.now()): string | null {
  return formatPlanReset(at, now, COUNTDOWN_CATALOG)
}

/** Compact reset countdown without the "Resets in" prefix ("5d 19h", "4h 46m"); null once passed. */
export function planResetShort(at: number, now = Date.now()): string | null {
  return formatPlanResetShort(at, now, COUNTDOWN_CATALOG)
}
