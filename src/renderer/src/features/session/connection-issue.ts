import type { AgentNetworkStatus } from '@shared/agent-network'
import type { AgentId, McpNoticeState } from '@shared/thread'

/** A local proxy diagnosis is relevant only to agents using it on this computer.
 * A transport error by itself cannot tell which end closed the stream. */
export function connectionIssue(
  error: string,
  localAgent: AgentId | null,
  network: Pick<AgentNetworkStatus, 'enabled' | 'state' | 'problem' | 'agents' | 'detail'> | null,
) {
  if (
    !/\b(?:eof|econnreset|econnrefused|etimedout|10061)\b|stream disconnected|connection (?:reset|refused|closed)|timed? out|http request failed|error sending request|网络连接中断|拒绝连接/i.test(
      error,
    )
  ) {
    return null
  }
  if (localAgent && network?.enabled && network.agents.some((a) => a.agentId === localAgent)) {
    if (network.state === 'starting') return 'starting'
    if (network.state === 'error') {
      if (network.problem === 'interface') return 'interface'
      if (network.problem === 'missing') return 'missing'
      if (network.problem === 'start' && /\bEFTYPE\b/i.test(network.detail ?? ''))
        return 'executable'
      return 'unavailable'
    }
  }
  if (/\b(?:econnrefused|10061)\b|connection refused|拒绝连接/i.test(error)) return 'refused'
  if (
    /\b(?:eof|econnreset)\b|stream disconnected|connection (?:reset|closed)|网络连接中断/i.test(
      error,
    )
  )
    return 'interrupted'
  return 'timeout'
}

/** Recovery is reported by the host. A failed startup is distinct from needing a sign-in. */
export function mcpNoticeStatus(entry: {
  mcpServers?: string[]
  mcpState?: McpNoticeState
  mcpRecovered?: string[]
  description?: string | null
}) {
  const servers = entry.mcpServers
  if (servers?.length && servers.every((server) => entry.mcpRecovered?.includes(server))) {
    return { recovered: servers, appsFailed: false, seconds: null }
  }
  const appsFailed =
    entry.mcpState === 'failed' && servers?.length === 1 && servers[0] === 'codex_apps'
  const seconds = appsFailed
    ? (entry.description?.match(/timed out after (\d+(?:\.\d+)?) seconds?\b/i)?.[1] ?? null)
    : null
  return { recovered: null, appsFailed, seconds }
}
