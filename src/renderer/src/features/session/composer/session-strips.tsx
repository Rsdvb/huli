// Huli: the notes at the top of the composer's box that follow the session and the clock by
// themselves, so a tick, a pause or another agent's plan never renders the composer.

import { AnimatePresence } from 'motion/react'
import type { PlanLimit } from '@shared/agent-host'
import { planQuota } from '@shared/plan-quota'
import type { AgentId, ContextImages } from '@shared/thread'
import { useNow } from '@renderer/lib/use-now'
import { agentsOn, useAgentsStore } from '@renderer/stores/agents'
import { useThreadsStore } from '@renderer/stores/threads'
import { useFallback } from '../plan-quota'
import { LimitPauseStrip } from './limit-pause-strip'
import { QuotaStrip } from './quota-strip'
import { StallStrip } from './stall-strip'
import { HandoffOfferStrip, TrafficHint } from './traffic-hint'

type SessionView = NonNullable<
  ReturnType<typeof useThreadsStore.getState>['replicas'][string]['state']
>['session']

function PauseNote({
  sessionId,
  pause,
}: {
  sessionId: string
  pause: NonNullable<SessionView['limitPause']>
}) {
  return <LimitPauseStrip sessionId={sessionId} pause={pause} now={useNow()} />
}

function StallNote({
  sessionId,
  stall,
}: {
  sessionId: string
  stall: NonNullable<SessionView['stall']>
}) {
  return <StallStrip sessionId={sessionId} stall={stall} now={useNow()} />
}

/** The session waits for its plan's window to reset, or its turn went quiet. */
export function PauseStrips({ sessionId }: { sessionId: string }) {
  const pause = useThreadsStore((s) => s.replicas[sessionId]?.state?.session.limitPause)
  const stall = useThreadsStore((s) => s.replicas[sessionId]?.state?.session.stall)
  return (
    <AnimatePresence initial={false}>
      {pause && <PauseNote key="limit-pause" sessionId={sessionId} pause={pause} />}
      {stall && <StallNote key="stall" sessionId={sessionId} stall={stall} />}
    </AnimatePresence>
  )
}

const usedOf = (sessionId: string) => (s: ReturnType<typeof useThreadsStore.getState>) =>
  s.replicas[sessionId]?.state?.session.usage?.used ?? 0

/** The card that offers a handoff, with the context as it is now. */
export function HandoffOffer({
  sessionId,
  images,
  onDismiss,
}: {
  sessionId: string
  images: ContextImages | null
  onDismiss: () => void
}) {
  const used = useThreadsStore(usedOf(sessionId))
  return (
    <HandoffOfferStrip sessionId={sessionId} used={used} images={images} onDismiss={onDismiss} />
  )
}

/** The line at the top of the composer's footer, with the context as it is now. */
export function TrafficNote({
  sessionId,
  images,
  compact,
  canHandoff,
  onDismiss,
}: {
  sessionId: string
  images: ContextImages | null
  compact: string | null
  canHandoff: boolean
  onDismiss: () => void
}) {
  const used = useThreadsStore(usedOf(sessionId))
  return (
    <TrafficHint
      sessionId={sessionId}
      used={used}
      images={images}
      compact={compact}
      canHandoff={canHandoff}
      onDismiss={onDismiss}
    />
  )
}

/**
 * Between turns, a used-up plan suggests an agent with room; picking it waits for the message.
 * Mounted only while the plan is out, as it follows every agent's plan and the clock.
 */
export function QuotaNote({
  agentId,
  hostId,
  agentName,
  limits,
  onSwitch,
  onDismiss,
}: {
  agentId: AgentId
  hostId: string | null
  agentName: string
  limits: readonly PlanLimit[]
  onSwitch: (agentId: AgentId) => void
  onDismiss: () => void
}) {
  const now = useNow()
  const agent = useAgentsStore((s) => agentsOn(s, hostId).byId[agentId])
  const quota = agent ? planQuota(agent, now, limits) : null
  const fallback = useFallback(hostId, agentId, quota?.kind === 'out', now)
  if (quota?.kind !== 'out' || !fallback) return null
  return (
    <QuotaStrip
      agentName={agentName}
      quota={quota}
      fallback={fallback}
      onSwitch={() => onSwitch(fallback.agentId)}
      onDismiss={onDismiss}
      now={now}
    />
  )
}
