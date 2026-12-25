import { useEffect, useState, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AgentId } from '@shared/thread'
import type { AgentStatus } from '@shared/agent-host'
import { needsAgentSignInPrompt } from '@shared/agent-availability'
import { isAgentAffectedByProxyOutage, type ProxyHealthStatus } from '@shared/proxy-health'
import { usesModelProviders } from '@renderer/features/agents/readiness'
import { updateCardLabel, type UpdateCard } from '@renderer/features/updates/card-model'
import { deriveFleetViewModel } from '@renderer/features/updates/fleet-view-model'
import { useUpdates } from '@renderer/features/updates/use-updates'
import { i18n } from '@renderer/lib/i18n'
import { readJson, writeJson } from '@renderer/lib/storage'
import { useClock } from '@renderer/lib/use-now'
import { hostProviderStateOf, useAgentProvidersStore } from '@renderer/stores/agent-providers'
import { useAgentsStore } from '@renderer/stores/agents'
import { useFleetSidebarSummary, type FleetSidebarState } from '@renderer/stores/fleet-updates'
import { proxyNoticeKey, useProxyHealthStore } from '@renderer/stores/proxy-health'
import { useSettingsStore } from '@renderer/stores/settings'
import { clearSignInDismissed, useSignInNotice } from '@renderer/stores/sign-in-notice'

/** What the footer's notices show, each empty while it has nothing to say. */
export interface Notices {
  /** Unreachable active proxy notice, when an active proxy failed connectivity checks. */
  proxyUnreachable: ProxyHealthStatus | null
  /** The agents that need sign-in and have not been dismissed, suppressed by a proxy outage, or (Huli) folded away. */
  signIn: AgentStatus[]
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
  proxyUnreachable,
  signIn,
  update,
  fleetLabel,
}: Notices): NoticeSummary | null {
  const labels = [
    proxyUnreachable ? i18n.t('sidebar:footer.proxyUnreachableTitle') : null,
    signIn.length > 0 ? signInLabel(signIn) : null,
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

function fleetNoticeLabel(fleet: FleetSidebarState | null, now: number): string | null {
  if (!fleet) return null
  return deriveFleetViewModel(fleet, {
    now,
    t: i18n.getFixedT(null, 'updates'),
  }).sidebarTitle
}

/** The sign-in, proxy and update notices, from the agents and the updater, and their summary. */
export function useNotices(): Notices & { summary: NoticeSummary | null } {
  const localProviders = useAgentProvidersStore((s) => hostProviderStateOf(s.byHost, null))
  const proxyHealth = useProxyHealthStore((s) => s.status)
  const dismissedProxyKey = useProxyHealthStore((s) => s.dismissedKey)
  const proxySettings = useSettingsStore(
    useShallow((s) => ({ proxy: s.settings.proxy, agentProxies: s.settings.agentProxies })),
  )
  const requiredSignIn = useAgentsStore(
    useShallow((s) =>
      s.order.flatMap((id) => {
        const status = s.byId[id]
        return status &&
          needsAgentSignInPrompt(status, localProviders) &&
          !isAgentAffectedByProxyOutage(status.id, proxyHealth, proxySettings)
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
  const currentProxyKey = proxyNoticeKey(proxyHealth)
  const proxyUnreachable =
    proxyHealth && currentProxyKey !== null && dismissedProxyKey !== currentProxyKey
      ? proxyHealth
      : null
  const now = useClock((at) => Math.floor(at / MINUTE)) * MINUTE
  const fleet = useFleetSidebarSummary()
  const notices: Notices = {
    proxyUnreachable,
    signIn,
    update: useUpdates().card,
    fleetLabel: fleetNoticeLabel(fleet, now),
  }
  return { ...notices, summary: noticeSummary(notices) }
}
