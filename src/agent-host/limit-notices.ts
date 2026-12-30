// Plan limit notices: a window of an agent's account reaching 90%, used up, or reset after it was
// used up, each said once. Windows are followed by account, so two agents signed in to the same
// account say it once, and every host words the key alike, so main can drop another host's copy.
// Huli: a window running out well before its reset is said too, and so are the windows of the
// accounts Kite's VMs use, once with an agent of this computer on the same account.

import { createHash } from 'node:crypto'
import type { AgentStatus, PlanLimit } from '@shared/agent-host'
import type { IsolationPlan } from '@shared/isolation'
import { planAccountKey, sharesEmailAcrossWorkspaces } from '@shared/plan-accounts'
import {
  isLimitExhausted,
  limitLevel,
  shownPercent,
  type LimitView,
  type PlanLimitNoticeLevel,
} from '@shared/plan-limits'
import { runsOutEarly, windowLength } from '@shared/plan-quota'
import { harnessOf, type AgentId } from '@shared/thread'
import { t } from './i18n'
import { resetTime, windowName } from './routines/limit-text'

export interface LimitNotice {
  agentId: AgentId
  level: PlanLimitNoticeLevel
  key: string
  limit: PlanLimit
  /** The account as the agent names it, or the agent's name without one. */
  account: string
  /** Huli: when the window runs out at its pace, for `soon`. */
  outAt?: number
  /** Huli: the account is one a VM of Kite's uses, so no session of the agent stands for it. */
  inVm?: true
}

type Level = 'ok' | 'near' | 'reached'

interface Seen {
  level: Level
  resetsAt: number | null
  /** Said in this period of the window: near, reached, or both. */
  said: Set<Level>
  /** Huli: the reset of the period it was last seen running out early in. */
  early: number | null
}

/** Huli: whose windows are read, and how a notice of them is keyed. */
interface Source {
  agentId: AgentId
  account: string
  /** What the windows are followed under. */
  seenKey(window: string): string
  /** What the notice says it is of, alike wherever the same account is read. */
  noticeKey(window: string): string
  inVm: boolean
}

// A reset reported within this of the one before belongs to the same period of the window.
const SAME_PERIOD_MS = 60_000

function levelOf(limit: PlanLimit, now: number): Level {
  if (limit.state === 'reached' || isLimitExhausted(limit, now)) return 'reached'
  return limitLevel(limit) === 'bad' ? 'near' : 'ok'
}

/**
 * The account the agent is signed in to, the same text on every host when the vendor's id for it
 * or its email, plan & tier are known; hashes above 200 chars (full raw key if `window` overflows).
 */
function noticeKey(status: AgentStatus, window: string): string {
  const account = planAccountKey(status) ?? `${harnessOf(status.id)}:${status.id}`
  const raw = `${account}:${window}`
  if (raw.length <= 200) return raw
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 32)
  const compact = `${harnessOf(status.id)}\nh:${sha(account)}:${window}`
  return compact.length <= 200 ? compact : `${harnessOf(status.id)}\nh:${sha(raw)}`
}

/**
 * Huli: whether a window still runs in the period that resets at `early`. Some agents count the
 * reset from the reading, so it moves a little each time; a new period moves it by about its length.
 */
function sameWindow(limit: PlanLimit, early: number | null): boolean {
  if (early === null || limit.resetsAt === null) return false
  return limit.resetsAt - early < (windowLength(limit) ?? 0) / 2
}

/** Huli: how many windows two readings share, by when they reset; readings past theirs say nothing. */
function sharedResets(a: readonly PlanLimit[], b: readonly PlanLimit[], now: number): number {
  return a.filter(
    (limit) =>
      limit.resetsAt !== null &&
      limit.resetsAt > now &&
      b.some(
        (other) =>
          other.window === limit.window &&
          other.resetsAt !== null &&
          Math.abs(other.resetsAt - limit.resetsAt!) <= SAME_PERIOD_MS,
      ),
  ).length
}

/** Huli: how long a notice said of an account by one source holds back the same of another. */
const RESET_REPEAT_MS = 30 * 60_000

export class LimitNotices {
  private readonly seen = new Map<string, Seen>()
  /** Each agent's last status, to tell when one email has several workspaces. */
  private readonly agents = new Map<AgentId, AgentStatus>()
  /** Huli: the agent signed in to the account of a VM, by the VM's plan. */
  private readonly twins = new Map<string, AgentId>()
  /** Huli: what was said last under each key and level, by which source. */
  private readonly told = new Map<string, { by: string; at: number; resetsAt: number | null }>()

  /**
   * What changed in an agent's windows since its last status. A window seen for the first time
   * says nothing, so starting Kettu with a window already full stays quiet.
   */
  observe(status: AgentStatus, now: number): LimitNotice[] {
    if (status.officialDisabled === true) return []
    this.agents.set(status.id, status)
    const label = status.account?.label || status.name
    const account = [...this.agents.values()].some((other) =>
      sharesEmailAcrossWorkspaces(status, other),
    )
      ? `${label} · ${status.name}`
      : label
    const ofAgent = (window: string): string => noticeKey(status, window)
    const notices = this.windows(
      status.limits,
      { agentId: status.id, account, seenKey: ofAgent, noticeKey: ofAgent, inVm: false },
      now,
    )
    for (const plan of status.isolationPlans ?? []) {
      // One with a notice was not read now: the VM is off, or this is what it said before.
      if (plan.notice) continue
      const twin = this.twinOf(plan, now)
      const ofVm = (window: string): string => `isolation:${plan.key}:${window}`
      notices.push(
        ...this.windows(
          plan.limits,
          {
            agentId: status.id,
            account: plan.name,
            seenKey: ofVm,
            noticeKey: twin ? (window) => noticeKey(twin, window) : ofVm,
            inVm: true,
          },
          now,
        ),
      )
    }
    return notices
  }

  /**
   * Huli: the agent of this computer on the account a VM uses, which only their windows tell: two
   * of them reset together. One that still does keeps an agent found before, since a window that
   * just reset is read again by one of the two first.
   */
  private twinOf(plan: IsolationPlan, now: number): AgentStatus | null {
    const before = this.twins.get(plan.key)
    let kept: AgentStatus | null = null
    for (const agent of this.agents.values()) {
      const shared = sharedResets(agent.limits, plan.limits, now)
      if (shared >= 2) {
        this.twins.set(plan.key, agent.id)
        return agent
      }
      if (shared === 1 && agent.id === before) kept = agent
    }
    if (!kept) this.twins.delete(plan.key)
    return kept
  }

  /** Huli: whether another source on the same account said this already, in this period. */
  private toldByOther(notice: LimitNotice, by: string, now: number): boolean {
    const key = `${notice.key}\n${notice.level}`
    const last = this.told.get(key)
    const resetsAt = notice.limit.resetsAt
    if (last && last.by !== by) {
      const samePeriod =
        last.resetsAt !== null &&
        resetsAt !== null &&
        Math.abs(last.resetsAt - resetsAt) <= SAME_PERIOD_MS
      if (samePeriod || (notice.level === 'reset' && now - last.at < RESET_REPEAT_MS)) return true
    }
    this.told.set(key, { by, at: now, resetsAt })
    return false
  }

  private windows(limits: readonly PlanLimit[], source: Source, now: number): LimitNotice[] {
    const notices: LimitNotice[] = []
    for (const limit of limits) {
      const key = source.seenKey(limit.window)
      if (limit.extraUsage) {
        // Extra usage covers this window: suppress "reached" notices without falsely announcing "reset".
        const before = this.seen.get(key)
        if (before) {
          before.level = 'near'
          before.resetsAt = limit.resetsAt
          before.said.delete('reached')
          before.said.add('near')
        } else {
          this.seen.set(key, {
            level: 'near',
            resetsAt: limit.resetsAt,
            said: new Set(['near']),
            early: null,
          })
        }
        continue
      }
      const level = levelOf(limit, now)
      const outAt = level === 'ok' ? runsOutEarly(limit, now) : null
      const before = this.seen.get(key)
      if (!before) {
        const early = outAt === null ? null : limit.resetsAt
        this.seen.set(key, { level, resetsAt: limit.resetsAt, said: new Set(), early })
        continue
      }
      const newPeriod =
        before.resetsAt !== null &&
        limit.resetsAt !== null &&
        limit.resetsAt - before.resetsAt > SAME_PERIOD_MS
      // A period that ended without a report of the window's own is over once its reset passed.
      const passed = before.resetsAt !== null && before.resetsAt <= now && level !== 'reached'
      const say = (level: PlanLimitNoticeLevel): void => {
        const notice: LimitNotice = {
          agentId: source.agentId,
          level,
          key: source.noticeKey(limit.window),
          limit,
          account: source.account,
          ...(level === 'soon' && outAt !== null ? { outAt } : {}),
          ...(source.inVm ? { inVm: true } : {}),
        }
        if (!this.toldByOther(notice, key, now)) notices.push(notice)
      }
      if (before.level === 'reached' && level !== 'reached') say('reset')
      if (newPeriod || passed || (before.level === 'reached' && level !== 'reached')) {
        before.said.clear()
      }
      if (level === 'reached' && before.level !== 'reached' && !before.said.has('reached')) {
        say('reached')
        before.said.add('reached')
      } else if (level === 'near' && before.level === 'ok' && before.said.size === 0) {
        say('near')
        before.said.add('near')
      } else if (outAt !== null && before.said.size === 0 && !sameWindow(limit, before.early)) {
        say('soon')
        before.early = limit.resetsAt
      }
      before.level = level
      before.resetsAt = limit.resetsAt
    }
    return notices
  }
}

// A pace tells the time to no better than this.
const TEN_MIN = 10 * 60_000

/**
 * A notice's title and line. One about the session the window stopped is titled with the session,
 * since it stands in for that session's own notice.
 */
export function limitNoticeText(
  notice: LimitNotice,
  sessionTitle: string | null,
  now: number,
  limitView: LimitView = 'used',
): { title: string; body: string } {
  const { limit, account } = notice
  const used = Math.min(100, Math.max(0, Math.round(limit.usedPercent ?? 100)))
  const params = {
    limit: windowName(limit),
    percent: String(shownPercent(used, limitView)),
    account,
    time: limit.resetsAt !== null ? resetTime(limit.resetsAt, now) : '',
  }
  const until = limit.resetsAt !== null
  if (notice.level === 'soon' && notice.outAt !== undefined) {
    const out = { ...params, out: resetTime(Math.ceil(notice.outAt / TEN_MIN) * TEN_MIN, now) }
    return {
      title: t('planLimitNotice.soon', out),
      body: t(limitView === 'left' ? 'planLimitNotice.soonLeft' : 'planLimitNotice.soonUsed', out),
    }
  }
  if (sessionTitle !== null) {
    return {
      title: sessionTitle,
      body:
        notice.level === 'reset'
          ? t('planLimitNotice.sessionReset', params)
          : t(
              until ? 'planLimitNotice.sessionReached' : 'planLimitNotice.sessionReachedNoReset',
              params,
            ),
    }
  }
  const title =
    notice.level === 'near'
      ? t(limitView === 'left' ? 'planLimitNotice.nearLeft' : 'planLimitNotice.near', params)
      : notice.level === 'reached'
        ? t('planLimitNotice.reached', params)
        : t('planLimitNotice.reset', params)
  const body =
    notice.level === 'reset'
      ? t('planLimitNotice.goOn', params)
      : until
        ? t('planLimitNotice.resets', params)
        : account
  return { title, body }
}
