// Huli: the VM's plan limits, asked for as a session in the VM shows. Each read starts work in the
// VM and sends every paired device the agents again, and a turn brings its own numbers, so going
// back and forth between sessions asks once in a while rather than each time.

import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { HostLink } from '@shared/remote/link'

const EVERY_MS = 5 * 60_000
const asked = new WeakMap<HostLink, number>()

export function readVmLimits(link: HostLink): void {
  if (Date.now() - (asked.get(link) ?? 0) < EVERY_MS) return
  asked.set(link, Date.now())
  link
    .request('agents.refreshLimits', { agentId: ISOLATION_AGENT_ID })
    // Not read: the next session that shows asks again.
    .catch(() => asked.delete(link))
}
