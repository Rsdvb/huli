// Huli: a device's `clientId` on `sessions.queue` and `sessions.create`. A phone sends a message
// again when a dropped connection lost the answer, though the host may have read the request; the
// same id must run once, so the agent never gets the prompt twice and no second session appears.

import { rm } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '@shared/agent-host'
import type { ThreadEntry } from '@shared/thread'
import { ClientIds } from './client-ids'
import { startTestHost, type TestHost } from './testing/harness'
import { tempFolder } from './testing/temp'

vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []
let dir: string | null = null

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  dir = null
})

const PHONE = { id: 'b'.repeat(32), name: 'Phone', imageRefs: true as const }
const OTHER = { id: 'c'.repeat(32), name: 'Other phone', imageRefs: true as const }

const userTexts = (entries: readonly ThreadEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.kind === 'user'
      ? entry.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
      : [],
  )

describe('a device request sent again under its client id', () => {
  it('makes one session and queues one message', async () => {
    dir = await tempFolder('kite-client-ids-')
    const host = await startTestHost({
      userDataPath: dir,
      agentEnv: { FAKE_AGENT_DELAY_SCALE: '0' },
    })
    hosts.push(host)
    const window = host.connect()
    const phone = host.connect(PHONE)
    const other = host.connect(OTHER)
    const create = {
      agentId: 'fake-agent' as const,
      projectPath: host.project,
      clientId: 'o-create-1',
    }
    const [first, again] = (await Promise.all([
      phone.request('sessions.create', create),
      phone.request('sessions.create', create),
    ])) as SessionSummary[]
    const later = (await phone.request('sessions.create', create)) as SessionSummary
    expect(again!.id).toBe(first!.id)
    expect(later.id).toBe(first!.id)
    // Another device's ids are its own.
    const theirs = (await other.request('sessions.create', create)) as SessionSummary
    expect(theirs.id).not.toBe(first!.id)
    const listed = (await window.request('sessions.list', {})) as SessionSummary[]
    expect(listed.map((s) => s.id).sort()).toEqual([first!.id, theirs.id].sort())

    const id = first!.id
    await window.open(id)
    await window.untilStatus(id, 'ready')
    const message = { sessionId: id, content: [{ type: 'text' as const, text: 'hello once' }] }
    await phone.request('sessions.queue', { ...message, clientId: 'o-msg-1' })
    await phone.request('sessions.queue', { ...message, clientId: 'o-msg-1' })
    await window.untilStatus(id, 'running')
    await window.untilStatus(id, 'ready')
    // Without an id, as an older phone sends, each request runs.
    await phone.request('sessions.queue', {
      ...message,
      content: [{ type: 'text' as const, text: 'no id' }],
    })
    await window.untilStatus(id, 'running')
    await window.untilStatus(id, 'ready')
    const snapshot = (await window.request('sessions.snapshot', { sessionId: id, from: 0 })) as {
      entries: ThreadEntry[]
    }
    expect(userTexts(snapshot.entries)).toEqual(['hello once', 'no id'])
  })

  it('rejects a client id that is not a short string', async () => {
    dir = await tempFolder('kite-client-ids-')
    const host = await startTestHost({ userDataPath: dir })
    hosts.push(host)
    const phone = host.connect(PHONE)
    await expect(
      phone.request('sessions.create', {
        agentId: 'fake-agent',
        projectPath: host.project,
        clientId: 'x'.repeat(500),
      }),
    ).rejects.toMatchObject({ code: 'invalid_params' })
    await expect(
      phone.request('sessions.queue', {
        sessionId: 'missing',
        content: [{ type: 'text', text: 'x' }],
        clientId: 42 as unknown as string,
      }),
    ).rejects.toMatchObject({ code: 'invalid_params' })
  })
})

describe('the ids kept', () => {
  it('forgets a request that failed, so a retry runs it anew', async () => {
    const ids = new ClientIds()
    let runs = 0
    const failing = () => {
      runs++
      throw new Error('busy')
    }
    await expect(ids.once('a', 'x', failing)).rejects.toThrow('busy')
    await expect(ids.once('a', 'x', () => ++runs)).resolves.toBe(2)
    await expect(ids.once('a', 'x', () => ++runs)).resolves.toBe(2)
  })

  it('stays within its window and its count', async () => {
    let now = 0
    const ids = new ClientIds({ windowMs: 1_000, limit: 3, now: () => now })
    for (const id of ['1', '2', '3', '4']) await ids.once('a', id, () => id)
    expect(ids.size).toBe(3)
    // The oldest went to make room, so it runs again.
    await expect(ids.once('a', '1', () => 'again')).resolves.toBe('again')
    now = 5_000
    await ids.once('a', '5', () => '5')
    expect(ids.size).toBe(1)
  })
})
