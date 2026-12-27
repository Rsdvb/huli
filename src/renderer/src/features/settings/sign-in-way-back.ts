// Huli: a terminal sign-in started on an agent's page closes Settings; this offers the way back.

import type { AgentStatus } from '@shared/agent-host'
import { onAppEvent } from '@renderer/app/events'
import { toast } from '@renderer/components/ui/toast'
import { i18n } from '@renderer/lib/i18n'
import { useAgentsStore } from '@renderer/stores/agents'
import { openAgentSettings } from '@renderer/stores/view'

/** How long a terminal sign-in is followed for the way back. */
const WAY_BACK_MS = 10 * 60_000

let stopLast: (() => void) | null = null

/**
 * Once this computer's agent is found signed in, or its terminal is done without that, a toast
 * says so with the way back to its page. Only the last sign-in started is followed.
 */
export function offerWayBack({ id, name }: Pick<AgentStatus, 'id' | 'name'>): void {
  stopLast?.()
  const signedIn = (): boolean => useAgentsStore.getState().byId[id]?.signIn === 'signed-in'
  const before = signedIn()
  const finish = (ok: boolean): void => {
    stop()
    toast(
      i18n.t(ok ? 'settings:agents.signInDone' : 'settings:agents.signInNotDone', { name }),
      { label: i18n.t('settings:agents.backToAgent'), onClick: () => openAgentSettings(id) },
      { tone: ok ? 'success' : 'warning' },
    )
  }
  const unsubscribe = useAgentsStore.subscribe(() => {
    if (!before && signedIn()) finish(true)
  })
  const unlisten = onAppEvent((event) => {
    // The account was read again after the terminal's command ended.
    if (event.kind === 'sign-in-checked' && event.agentId === id && event.hostId === null) {
      finish(signedIn())
    }
  })
  const timer = setTimeout(() => stop(), WAY_BACK_MS)
  const stop = (): void => {
    unsubscribe()
    unlisten()
    clearTimeout(timer)
    if (stopLast === stop) stopLast = null
  }
  stopLast = stop
}
