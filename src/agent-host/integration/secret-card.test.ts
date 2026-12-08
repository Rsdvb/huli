// Huli: a request for secrets outlives the turn that asked. Claude Code may end its turn once
// request_secrets says the user has not answered yet; the card then still waits, counted as
// waiting, and a paired phone's answer delivers the values and settles it.

import { afterEach, expect, it, vi } from 'vitest'
import type { ThreadEntry } from '@shared/thread'
import { startTestHost, type TestHost } from '../testing/harness'

vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const PHONE = { id: 'b'.repeat(32), name: 'Phone' }
const VALUE = 'demo_0123456789abcdef'

it('keeps a secret card waiting past the turn, for the phone to answer', async () => {
  const host = await startTestHost({ agentEnv: { FAKE_AGENT_DELAY_SCALE: '0' } })
  hosts.push(host)
  const window = host.connect()
  const phone = host.connect(PHONE)
  const { id } = await window.request('sessions.create', {
    agentId: 'fake-agent',
    projectPath: host.project,
  })
  await window.open(id)
  await phone.open(id)
  await window.untilStatus(id, 'ready')
  await window.request('sessions.prompt', {
    sessionId: id,
    content: [{ type: 'text', text: '/secret-wait --end' }],
  })
  await window.untilStatus(id, 'running')
  await window.untilStatus(id, 'ready')

  const waiting = async (): Promise<ThreadEntry[]> =>
    (await phone.request('sessions.requests', { sessionId: id })).entries
  const [card] = await waiting()
  expect(card).toMatchObject({ kind: 'secret_request', outcome: null })
  expect(window.summary(id)?.permissionCount).toBe(1)

  await phone.request('secrets.answer', {
    sessionId: id,
    entryId: card!.id,
    decision: 'provide',
    values: { DEMO_API_KEY: VALUE },
  })
  expect(await waiting()).toEqual([])
  await window.until(() => window.summary(id)?.permissionCount === 0)
  const thread = await window.request('sessions.snapshot', { sessionId: id })
  const settled = thread.entries.find((entry) => entry.id === card!.id)
  expect(settled).toMatchObject({
    kind: 'secret_request',
    outcome: { kind: 'provided', names: ['DEMO_API_KEY'] },
    device: { id: PHONE.id },
  })
  // The value went to the session's file alone, never into the thread.
  expect(JSON.stringify(thread)).not.toContain(VALUE)
})
