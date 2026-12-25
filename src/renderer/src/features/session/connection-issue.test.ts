import { describe, expect, it } from 'vitest'
import type { AgentId } from '@shared/thread'
import { connectionIssue, mcpNoticeStatus } from './connection-issue'

const agent = 'codex' as AgentId
const offline = {
  agents: [{ agentId: agent, port: 9019, node: null, interface: null }],
  enabled: true,
  state: 'error' as const,
  problem: 'start' as const,
  detail: 'spawn EFTYPE',
}

describe('connection hints', () => {
  it('uses a local diagnosis only for the affected agent and transport errors', () => {
    expect(connectionIssue('request failed: EOF', agent, offline)).toBe('executable')
    expect(
      connectionIssue('timed out after 30 seconds', agent, { ...offline, problem: 'interface' }),
    ).toBe('interface')
    expect(connectionIssue('request failed: EOF', null, offline)).toBe('interrupted')
    expect(connectionIssue('request failed: EOF', 'claude-code' as AgentId, offline)).toBe(
      'interrupted',
    )
    expect(connectionIssue('invalid API key', agent, offline)).toBeNull()
  })

  it('distinguishes refusal, timeout and interrupted streams without assuming which end failed', () => {
    expect(connectionIssue('os error 10061', agent, null)).toBe('refused')
    expect(connectionIssue('MCP client timed out after 30 seconds', agent, null)).toBe('timeout')
    expect(connectionIssue('stream disconnected before completion', agent, null)).toBe(
      'interrupted',
    )
  })
})

describe('MCP startup notices', () => {
  const failure = {
    mcpServers: ['codex_apps'],
    mcpState: 'failed' as const,
    description:
      'MCP client for `codex_apps` timed out after 30 seconds. Add or adjust startup_timeout_sec',
  }
  it('identifies the reported timeout only on the failed apps connector', () => {
    expect(mcpNoticeStatus(failure)).toEqual({ recovered: null, appsFailed: true, seconds: '30' })
    expect(mcpNoticeStatus({ ...failure, mcpState: 'needs-auth' }).appsFailed).toBe(false)
    expect(mcpNoticeStatus({ ...failure, mcpServers: ['other'] }).seconds).toBeNull()
  })
  it('folds a warning only once all its servers recovered', () => {
    const ready = { ...failure, mcpRecovered: ['codex_apps'] }
    expect(mcpNoticeStatus(ready)).toEqual({
      recovered: ['codex_apps'],
      appsFailed: false,
      seconds: null,
    })
    expect(mcpNoticeStatus({ ...ready, mcpServers: ['codex_apps', 'other'] }).recovered).toBeNull()
  })
})
