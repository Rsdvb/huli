// Huli: which sessions guests started, as kept on disk, and what each port sees of the sessions:
// a guest's device only its own, in lists, deltas, search and events, and naming no other in a
// request; the owner's windows and devices every session, a guest's marked.

import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { HostEvent, SessionListDelta, SessionSummary } from '@shared/agent-host'
import type { PortDevice } from '@shared/remote/device'
import { GuestSessions } from './guests'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const LABMATE = { id: 'labmate-account', name: 'labmate' }
const OTHER = { id: 'lan-0123456789abcdef01234567', name: 'Alice' }
const guestPhone: PortDevice = { id: 'a'.repeat(32), name: 'iPhone', guest: LABMATE }
const otherPhone: PortDevice = { id: 'b'.repeat(32), name: 'Pixel', guest: OTHER }
const ownerPhone: PortDevice = { id: 'c'.repeat(32), name: 'Owner phone' }

const summary = (id: string): SessionSummary => ({ id }) as SessionSummary

async function setup(dir = mkdtempSync(path.join(os.tmpdir(), 'kite-guests-'))) {
  dirs.push(dir)
  // `sub` is a subagent of `mine`; `started` was started by `sub`'s agent.
  const starters: Record<string, string> = { sub: 'mine', started: 'sub' }
  const told: Record<string, string>[] = []
  const guests = new GuestSessions({
    userDataPath: dir,
    log: () => {},
    starterOf: (id) => starters[id] ?? null,
    changed: (sessions) => told.push(sessions),
  })
  await guests.ready
  return { guests, dir, told }
}

describe('Huli: guest sessions', () => {
  it('keeps who started what across a restart, and its descendants with it', async () => {
    const t = await setup()
    expect(t.guests.any).toBe(false)
    t.guests.mark('mine', LABMATE)
    expect(t.told.at(-1)).toEqual({ mine: LABMATE.id })
    for (const id of ['mine', 'sub', 'started']) expect(t.guests.guestOf(id)).toEqual(LABMATE)
    expect(t.guests.guestOf('owners')).toBeNull()

    await t.guests.flush()
    const again = await setup(t.dir)
    expect(again.guests.guestOf('started')).toEqual(LABMATE)
    expect(again.told.at(-1)).toEqual({ mine: LABMATE.id })
  })

  it('shows a guest only its own sessions, and the owner all, marked', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    t.guests.mark('theirs', OTHER)
    const list = [summary('owners'), summary('mine'), summary('sub'), summary('theirs')]
    const ids = (value: unknown) => (value as SessionSummary[]).map((s) => s.id)
    expect(ids(t.guests.viewResult('sessions.list', list, guestPhone))).toEqual(['mine', 'sub'])
    expect(ids(t.guests.viewResult('sessions.list', list, otherPhone))).toEqual(['theirs'])
    const forOwner = t.guests.viewResult('sessions.list', list, ownerPhone) as SessionSummary[]
    expect(forOwner.map((s) => s.guest?.name ?? null)).toEqual([
      null,
      'labmate',
      'labmate',
      'Alice',
    ])
    expect(t.guests.viewResult('sessions.list', list, null)).toEqual(forOwner)

    const delta: SessionListDelta = {
      revision: 2,
      full: false,
      changed: list,
      removed: ['mine', 'theirs', 'gone'],
    }
    const viewed = t.guests.viewResult('sessions.list', delta, guestPhone) as SessionListDelta
    expect(viewed.changed.map((s) => s.id)).toEqual(['mine', 'sub'])
    // Another guest's removal is none of its business; one never marked says nothing of anyone.
    expect(viewed.removed).toEqual(['mine', 'gone'])

    const hits = { hits: [{ sessionId: 'owners' }, { sessionId: 'started' }] }
    expect(t.guests.viewResult('sessions.search', hits, guestPhone)).toEqual({
      hits: [{ sessionId: 'started' }],
    })
    expect(t.guests.viewResult('sessions.search', hits, ownerPhone)).toEqual(hits)
  })

  it('sends a guest only the events of its own sessions', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    const events: HostEvent[] = [
      { type: 'session.summary', summary: summary('owners') },
      { type: 'session.patches', batch: { sessionId: 'owners', seq: 1, patches: [] } },
      { type: 'session.removed', sessionId: 'owners' },
      { type: 'session.viewers', sessionId: 'owners', viewers: [] },
      { type: 'session.summary', summary: summary('sub') },
      { type: 'session.patches', batch: { sessionId: 'mine', seq: 1, patches: [] } },
      { type: 'files.changed', projectPath: '/repo' },
    ]
    const seen = events.flatMap((event) => {
      const viewed = t.guests.viewEvent(event, guestPhone)
      return viewed ? [viewed.type] : []
    })
    expect(seen).toEqual(['session.summary', 'session.patches', 'files.changed'])
    expect(events.every((event) => t.guests.viewEvent(event, ownerPhone) !== null)).toBe(true)
    const marked = t.guests.viewEvent(events[4]!, null) as Extract<
      HostEvent,
      { type: 'session.summary' }
    >
    expect(marked.summary.guest).toEqual(LABMATE)
  })

  it('refuses a guest the owner’s methods and any session not its own', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    const refuses = (method: string, params: unknown, device: PortDevice = guestPhone) =>
      t.guests.refuses(device, method, params)
    for (const [method, params] of [
      ['sessions.open', { sessionId: 'owners' }],
      ['sessions.prompt', { sessionId: 'owners', content: [] }],
      ['sessions.cancel', { sessionId: 'owners' }],
      ['sessions.allowDenied', { sessionId: 'owners' }],
      ['sessions.stats', { sessionIds: ['mine', 'owners'] }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: '/repo', parentId: 'owners' }],
      ['sessions.toolSend', { sessionId: 'mine', text: 'x', from: { sessionId: 'owners' } }],
      ['settings.setDefaultAgent', {}],
      ['agents.setApiKey', {}],
      ['agents.listSessions', {}],
      ['sessions.import', {}],
      ['sessions.removeAll', undefined],
      ['bin.list', undefined],
      ['routines.create', {}],
    ] as const) {
      expect(refuses(method, params), method).toBe(true)
    }
    for (const [method, params] of [
      ['sessions.open', { sessionId: 'sub' }],
      ['sessions.prompt', { sessionId: 'mine', content: [] }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: '/repo' }],
      ['sessions.list', {}],
      ['files.read', { projectPath: '/repo', path: 'a.txt' }],
      ['git.status', { projectPath: '/repo' }],
    ] as const) {
      expect(refuses(method, params), method).toBe(false)
    }
    // The owner's devices and windows are refused nothing here.
    expect(refuses('sessions.open', { sessionId: 'mine' }, ownerPhone)).toBe(false)
    expect(t.guests.refuses(null, 'settings.setDefaultAgent', {})).toBe(false)
  })

  it('notes a session a guest starts as the guest’s', async () => {
    const t = await setup()
    const created = t.guests.viewResult('sessions.create', summary('new'), guestPhone)
    // All a guest sees is its own, so nothing of it is marked.
    expect((created as SessionSummary).guest).toBeUndefined()
    expect(t.guests.guestOf('new')).toEqual(LABMATE)
    const listed = t.guests.viewResult('sessions.list', [summary('new')], null) as SessionSummary[]
    expect(listed[0]!.guest).toEqual(LABMATE)
    // The owner's own start notes nothing.
    t.guests.viewResult('sessions.create', summary('owners-new'), ownerPhone)
    expect(t.guests.guestOf('owners-new')).toBeNull()
  })
})
