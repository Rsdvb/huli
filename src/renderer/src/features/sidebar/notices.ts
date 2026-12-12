import { useEffect, useState, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AgentId } from '@shared/thread'
import type { AgentStatus } from '@shared/agent-host'
import type { SignInEnd } from '@shared/sign-in-end'
import { usesModelProviders } from '@renderer/features/agents/readiness'
import { agentSignInEnd, signInEndNotice } from '@renderer/features/agents/sign-in-end'
import { updateCardLabel, type UpdateCard } from '@renderer/features/updates/card-model'
import { useUpdates } from '@renderer/features/updates/use-updates'
import { i18n } from '@renderer/lib/i18n'
import { readJson, writeJson } from '@renderer/lib/storage'
import { useClock } from '@renderer/lib/use-now'
import { useAgentsStore } from '@renderer/stores/agents'
import { useFleetSidebarSummary, type FleetSidebarState } from '@renderer/stores/fleet-updates'
import { dismissalOf, useSignInEndNotice } from '@renderer/stores/sign-in-end-notice'
import { clearSignInDismissed, useSignInNotice } from '@renderer/stores/sign-in-notice'

/** An agent whose sign-in ends soon or probably ended, and what its card says. */
export interface SignInEndCard {
  status: AgentStatus
  end: SignInEnd
  text: string
}

/** What the footer's notices show, each empty while it has nothing to say. */
export interface Notices {
  /** The agents that need sign-in and have not been dismissed (nor, Huli, folded away). */
  signIn: AgentStatus[]
  /** The sign-in that ends first, of those that end soon or probably ended and are not dismissed. */
  signInEnd: SignInEndCard | null
  /** The one update card, for Kettu and the harnesses alike. */
  update: UpdateCard | null
  /** Active multi-host fleet update label when remote clients or harnesses participate. */
  fleetLabel?: string | null
}

/** What the collapsed sidebar's toggle says of the notices it hides. */
export interface NoticeSummary {
  /** Each notice's words, in the footer's order. */
  labels: string[]
  /** The notices in one sentence, which lists them. */
  name: string
}

/** "Codex needs you to sign in"、模型厂商配置提示，或汇总需要登录的智能体数量。 */
export function signInLabel(
  agents: readonly Pick<AgentStatus, 'name' | 'modelProviders'>[],
): string {
  if (agents.length === 1) {
    const agent = agents[0]!
    return i18n.t(
      usesModelProviders(agent) ? 'sidebar:footer.signInProviderOne' : 'sidebar:footer.signInOne',
      { name: agent.name },
    )
  }
  return i18n.t('sidebar:footer.signInMany', { count: agents.length })
}

/** The notices' words and their sentence; null while no notice shows. */
export function noticeSummary({
  signIn,
  signInEnd,
  update,
  fleetLabel,
}: Notices): NoticeSummary | null {
  const labels = [
    signIn.length > 0 ? signInLabel(signIn) : null,
    signInEnd?.text ?? null,
    fleetLabel ?? (update ? updateCardLabel(update) : null),
  ].filter((label) => label !== null)
  if (labels.length === 0) return null
  return {
    labels,
    name: i18n.t('sidebar:footer.noticesName', {
      list: labels.join(i18n.t('sidebar:footer.listSeparator')),
    }),
  }
}

/** Huli: how long an agent's sign-in notice shows before it folds away. */
export const SIGN_IN_NOTICE_MS = 30 * 60_000
const SIGN_IN_SEEN_KEY = 'notices.signInSeen'

// Huli: when each agent's sign-in notice first showed, kept across restarts.
let seenCache: Record<string, number> | null = null
const seenListeners = new Set<() => void>()

function seenNotices(): Record<string, number> {
  seenCache ??= readJson<Record<string, number>>(SIGN_IN_SEEN_KEY, {})
  return seenCache
}

function subscribeSeen(listener: () => void): () => void {
  seenListeners.add(listener)
  return () => {
    seenListeners.delete(listener)
  }
}

/**
 * Notes the agents whose notice shows now, a new one from now; agents signed in since drop out, so
 * their next notice shows its full time.
 */
function noteSeen(ids: string[]): void {
  const seen = seenNotices()
  const at = Date.now()
  const next: Record<string, number> = {}
  for (const id of ids) next[id] = seen[id] ?? at
  const same = Object.keys(seen).length === ids.length && ids.every((id) => seen[id] === next[id])
  if (same) return
  seenCache = next
  writeJson(SIGN_IN_SEEN_KEY, next)
  for (const listener of seenListeners) listener()
}

/**
 * Huli: the agents of `ids` whose sign-in notice is still fresh. Each shows for SIGN_IN_NOTICE_MS
 * from when it first appeared, across restarts, and again once the agent was signed in and needs
 * sign-in anew; its agent page and New session still say it.
 */
function useFreshSignIns(ids: AgentId[]): AgentId[] {
  const key = ids.join(',')
  const seen = useSyncExternalStore(subscribeSeen, seenNotices)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => noteSeen(key ? key.split(',') : []), [key])
  // Folds each away when its time is up.
  useEffect(() => {
    const ends = (key ? key.split(',') : [])
      .map((id) => seen[id])
      .filter((at) => at !== undefined)
      .map((at) => at + SIGN_IN_NOTICE_MS)
      .filter((end) => end > now)
    if (ends.length === 0) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(...ends) - now + 50)
    return () => clearTimeout(timer)
  }, [key, seen, now])
  return ids.filter((id) => seen[id] === undefined || now - seen[id] < SIGN_IN_NOTICE_MS)
}

const MINUTE = 60_000

/** The card of the sign-in that ends first, skipping those dismissed for this date and phase. */
function firstSignInEnd(
  statuses: readonly AgentStatus[],
  now: number,
  dismissed: readonly string[],
): SignInEndCard | null {
  let first: { status: AgentStatus; end: SignInEnd } | null = null
  for (const status of statuses) {
    const end = agentSignInEnd(status, now)
    if (!end || end.phase === 'later') continue
    if (dismissed.includes(dismissalOf(status.id, end.latest, end.phase))) continue
    if (!first || end.latest < first.end.latest) first = { status, end }
  }
  return first && { ...first, text: signInEndNotice(first.status.name, first.end, now) }
}

function fleetNoticeLabel(fleet: FleetSidebarState | null): string | null {
  if (!fleet) return null
  const { summary, harnesses, combined } = fleet
  switch (combined.overallPhase) {
    case 'available':
      if (summary.counts.triggerable > 0 && harnesses.counts.triggerable > 0) {
        return i18n.t('updates:fleet.sidebarTitleMixedAvailable', {
          count: combined.totalTriggerable,
        })
      }
      if (summary.counts.triggerable > 0) {
        return i18n.t('updates:fleet.sidebarTitleAvailable', { count: summary.counts.triggerable })
      }
      if (harnesses.counts.triggerable > 0) {
        return i18n.t('updates:fleet.sidebarTitleHarnessesAvailable', {
          count: harnesses.counts.triggerable,
        })
      }
      return i18n.t('updates:fleet.sidebarTitleManualHarnesses', { count: harnesses.counts.manual })
    case 'running':
      return i18n.t('updates:fleet.sidebarTitleRunningMixed', {
        done: combined.totalUpdated,
        total: combined.totalScope,
      })
    case 'attention':
      return i18n.t('updates:fleet.sidebarTitleAttentionMixed', { count: combined.totalAttention })
    case 'self_ready':
      return i18n.t('updates:fleet.sidebarTitleSelfReady')
    case 'done':
      return i18n.t('updates:fleet.sidebarTitleDoneMixed', { count: combined.totalUpdated })
    default:
      return null
  }
}

/** The sign-in and update notices, from the agents and the updater, and their summary. */
export function useNotices(): Notices & { summary: NoticeSummary | null } {
  const requiredSignIn = useAgentsStore(
    useShallow((s) =>
      s.order.flatMap((id) => {
        const status = s.byId[id]
        return status &&
          status.registered !== false &&
          !status.disabled &&
          status.signIn === 'required'
          ? [status]
          : []
      }),
    ),
  )
  const dismissedSignIn = useSignInNotice((s) => s.dismissed)
  const signedInAgain = useAgentsStore(
    useShallow((s) => dismissedSignIn.filter((id) => s.byId[id]?.signIn === 'signed-in')),
  )
  useEffect(() => {
    if (signedInAgain.length > 0) clearSignInDismissed(signedInAgain)
  }, [signedInAgain])
  const undismissed = requiredSignIn.filter((status) => !dismissedSignIn.includes(status.id))
  // Huli: a notice nobody dismissed still folds away by itself after SIGN_IN_NOTICE_MS.
  const fresh = useFreshSignIns(undismissed.map((status) => status.id))
  const signIn = undismissed.filter((status) => fresh.includes(status.id))
  // An agent that needs sign-in already has its card.
  const ending = useAgentsStore(
    useShallow((s) =>
      s.order.flatMap((id) => {
        const status = s.byId[id]
        return status?.account?.signInEnds !== undefined && status.signIn !== 'required'
          ? [status]
          : []
      }),
    ),
  )
  const dismissed = useSignInEndNotice((s) => s.dismissed)
  // The phases and days change by the day, so the minute is enough.
  const now = useClock((at) => Math.floor(at / MINUTE)) * MINUTE
  const fleet = useFleetSidebarSummary()
  const notices: Notices = {
    signIn,
    signInEnd: firstSignInEnd(ending, now, dismissed),
    update: useUpdates().card,
    fleetLabel: fleetNoticeLabel(fleet),
  }
  return { ...notices, summary: noticeSummary(notices) }
}
