import { ISOLATION_AGENT_ID, type IsolationPlan } from '@shared/isolation'
import { laterReading, limitHolds } from '@shared/plan-limits'
import type { SessionView, ToolDenial } from '@shared/thread'
import { mapRateLimits } from '../session-updates'

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1e12
    ? value
    : null
}

/** Combine separate window announcements without ever joining two accounts. */
export function mergeIsolationPlan(
  previous: IsolationPlan | undefined,
  next: IsolationPlan,
  now: number,
): IsolationPlan {
  const windows = new Map<string, IsolationPlan['limits'][number]>()
  if (previous?.key === next.key) {
    for (const limit of previous.limits)
      if (limitHolds(limit, now)) windows.set(limit.window, limit)
  }
  for (const limit of next.limits) {
    if (limitHolds(limit, now))
      windows.set(limit.window, laterReading(windows.get(limit.window), limit))
  }
  return { ...next, limits: [...windows.values()].slice(-20) }
}

export function updateIsolationPlans(
  plans: IsolationPlan[] = [],
  plan: IsolationPlan,
  now: number,
) {
  const next = mergeIsolationPlan(
    plans.find((p) => p.key === plan.key),
    plan,
    now,
  )
  const other = plans.filter(
    (p) => p.key !== plan.key && (p.notice || p.limits.some((l) => limitHolds(l, now))),
  )
  return (next.limits.length ? [next, ...other] : other).slice(0, 64)
}

/** Keep a VM's measurements on the bound session. All VM accounts share one ACP agent id. */
export function isolationUsage(
  session: SessionView,
  meta: Record<string, unknown> | null | undefined,
  now: number,
): Partial<SessionView> {
  const changes: Partial<SessionView> = {}
  if (session.agentId !== ISOLATION_AGENT_ID || !meta) return changes
  const reading = mapRateLimits(meta['kite/limits'], now)
  const account = meta['kite/account'] as { key?: unknown; name?: unknown } | undefined
  if (
    reading?.limits.length &&
    typeof account?.key === 'string' &&
    /^cage-[a-f0-9]{24}$/.test(account.key) &&
    typeof account.name === 'string' &&
    account.name.trim()
  ) {
    changes.isolationPlan = mergeIsolationPlan(
      session.isolationPlan,
      {
        key: account.key,
        name: account.name.trim().slice(0, 100),
        limits: reading.limits,
      },
      now,
    )
  }
  const raw = meta['kite/request']
  if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>
    const input = count(r.inputTokens)
    if (input !== null)
      changes.lastRequest = {
        at: now,
        input,
        output: count(r.outputTokens),
        cacheRead: count(r.cachedReadTokens),
        cacheWrite: count(r.cachedWriteTokens),
        ms: null,
      }
  }
  return changes
}

const DENIERS: ReadonlySet<string> = new Set(['user', 'review', 'mode', 'rule', 'hook'])

/** Who refused a call of the VM's Claude, from the bridge's `kite/denied`; undefined when unread. */
export function isolationDenial(raw: unknown): ToolDenial | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { by, reason } = raw as Record<string, unknown>
  if (typeof by !== 'string' || !DENIERS.has(by)) return undefined
  return {
    by: by as ToolDenial['by'],
    ...(typeof reason === 'string' && reason !== '' ? { reason: reason.slice(0, 2000) } : {}),
  }
}
