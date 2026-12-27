import { agentsOn, useAgentsStore } from '@renderer/stores/agents'
import { isDelegatableAgentStatus } from './delegation'

/** Whether the host has no agent to delegate a message to, once its agents are known. */
export function useNoDelegates(hostId: string | null): boolean {
  return useAgentsStore((s) => {
    if (hostId === null && !s.loaded) return false
    const { order, byId } = agentsOn(s, hostId)
    return !order.some((id) => byId[id] && isDelegatableAgentStatus(byId[id]))
  })
}
