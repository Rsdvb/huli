import { test, expect } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { Bridge, choices } from '../../../tools/isolation/adapter.mjs'
import { isPanelRequest, type PanelChange } from '@shared/isolation-panel'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { inProcessTransport, type InProcessAgentConnector } from '../../agent-host/acp/connection'
import { DualAcpConnection } from '../../agent-host/acp/negotiate'
import type { AgentConnection } from '../../agent-host/connection'

test('only a fresh owner decision for this project, account and session can change a grant', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite panel ')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'isolation', 'clones', 'd86acf3dc6')
  const cwd = join(root, 'work')
  mkdirSync(dir, { recursive: true })
  mkdirSync(cwd)
  const save = (key: string, data: unknown) =>
    writeFileSync(join(dir, key + '.json'), JSON.stringify(data))
  save('config', {})
  save('clone', { id: 'd86acf3dc6', name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })
  const profile = join(root, 'isolation', 'config.json')
  const choice = choices(profile)[0].value
  const agent: InProcessAgentConnector = {
    connect(stream) {
      const writer = stream.writable.getWriter()
      const bridge = new Bridge({
        cli: join(dir, 'unused'),
        runtime: join(root, 'isolation', 'acp'),
        collection: root,
        hostAvailable: true,
        profile,
        send: (msg: Parameters<typeof writer.write>[0]) => {
          void writer.write(msg)
        },
        discover: async () => [],
        call: async (_cli: string, _profile: string, action: string, payload?: unknown) => {
          if (action === 'status')
            return {
              ready: true,
              vm_running: true,
              network_open: true,
              safety: {
                gate: {
                  mode: 'open',
                  policy_verified: true,
                  until: new Date(Date.now() + 60000).toISOString(),
                },
              },
            }
          expect(action).toBe('claude-accounts.change')
          expect(payload).toEqual({ action: 'usage_panel' })
          return {
            accounts: [
              {
                id: 'a'.repeat(24),
                status: 'ready',
                email: 'private',
                quota: {
                  observed_at: Math.floor(Date.now() / 1000),
                  five_hour: { used_percentage: 0, resets_at: 0 },
                  seven_day: {
                    used_percentage: 72,
                    resets_at: Math.floor(Date.now() / 1000) + 3600,
                  },
                },
              },
            ],
          }
        },
      })
      const closed = stream.readable
        .pipeTo(new WritableStream({ write: (msg) => bridge.receive(msg) }))
        .finally(async () => {
          bridge.close()
          await writer.close().catch(() => {})
        })
      return { closed }
    },
  }
  // Follow the same negotiation and forwarding path as a real desktop or phone.
  const conn: AgentConnection = DualAcpConnection.connect(inProcessTransport(agent), {
    agentId: ISOLATION_AGENT_ID,
    name: 'Isolation',
    account: () => {},
    traffic: () => {},
    ignored: () => {},
    log: () => {},
  })
  t.onTestFinished(() => conn.close())
  await conn.initialize('1.0.0')
  const { plans } = await conn.readIsolationPlans!()
  expect(plans).toMatchObject([
    {
      key: choice,
      name: 'WorkA',
      limits: [
        { window: 'five_hour', usedPercent: 0, resetsAt: null },
        { window: 'seven_day', usedPercent: 72 },
      ],
    },
  ])
  expect(JSON.stringify(plans)).not.toContain('private')
  const { sessionId } = await conn.newSession(cwd, {})
  expect(conn.isolationAccess).toBeTypeOf('function')
  const read = (change?: PanelChange) => conn.isolationAccess!({ sessionId, choice, change })
  await expect(read()).rejects.toThrow()
  await conn.setConfigOption(sessionId, 'cage-environment', choice)
  const first = await read()
  const change = {
    revision: first.revision,
    flags: 1,
    apps: [],
    all: false,
    target: '',
    remember: false,
  }
  expect(isPanelRequest({ sessionId, choice, change })).toBe(true)
  expect(isPanelRequest({ sessionId, choice, change: { ...change, flags: 32 } })).toBe(false)
  expect(isPanelRequest({ sessionId, choice, change: { ...change, remember: 'true' } })).toBe(false)
  await expect(read({ ...change, flags: 2 })).rejects.toThrow()
  await expect(read({ ...change, flags: 8 })).rejects.toThrow()
  await expect(read({ ...change, flags: 16, apps: ['a'.repeat(64)] })).rejects.toThrow()
  const snapshot = await read()
  const ok = { ...change, revision: snapshot.revision }
  const grant = await read(ok)
  expect(grant.flags).toBe(1)
  expect(grant.remember).toBe(false)
  await expect(read(ok)).rejects.toThrow()
  const strict = await read({ ...change, revision: grant.revision, flags: 0 })
  expect(strict.flags).toBe(0)
  save('account-space', { version: 1, subject: '2'.repeat(64) })
  await expect(read({ ...change, revision: strict.revision })).rejects.toThrow()
})
