// Huli: the owner shares a session with a guest of the computer on a whole host: the guest's device
// lists, reads and, when it may, writes in it, never answers the owner's approvals, and loses it the
// moment the share is taken back, also when its device was away then.

import { afterEach, expect, it } from 'vitest'
import type { SessionListDelta, SessionSummary } from '@shared/agent-host'
import type { DeviceGuest } from '@shared/remote/device'
import { startTestHost, type TestHost, type TestPort } from '../testing/harness'

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const LABMATE: DeviceGuest = { id: 'labmate-account', name: 'labmate' }
const ALICE: DeviceGuest = { id: 'lan-0123456789abcdef01234567', name: 'Alice' }
const labmatePhone = { id: 'a'.repeat(32), name: 'iPhone', guest: LABMATE }
const alicePhone = { id: 'b'.repeat(32), name: 'Pixel', guest: ALICE }

const forbidden = expect.objectContaining({ code: 'forbidden' }) as Error
const text = (value: string) => [{ type: 'text' as const, text: value }]

async function setup() {
  const host = await startTestHost()
  hosts.push(host)
  host.host.setGuests([LABMATE, ALICE])
  const window = host.connect()
  const { id } = await window.request('sessions.create', {
    agentId: 'fake-agent',
    projectPath: host.project,
  })
  await window.open(id)
  await window.untilStatus(id, 'ready')
  return { host, window, id }
}

const share = (
  port: TestPort,
  sessionId: string,
  access: 'view' | 'send' | null,
  guest = LABMATE,
) => port.request('sessions.share', { sessionId, guestId: guest.id, access })

const listed = async (port: TestPort): Promise<SessionSummary[]> =>
  (await port.request('sessions.list', {})) as SessionSummary[]

it('lets a guest read a shared session and nothing more, and no other guest see it', async () => {
  const { host, window, id } = await setup()
  const labmate = host.connect(labmatePhone)
  const alice = host.connect(alicePhone)
  expect(await listed(labmate)).toEqual([])
  await expect(labmate.request('sessions.open', { sessionId: id })).rejects.toEqual(forbidden)

  expect((await window.request('sessions.shares', { sessionId: id })).guests).toEqual([
    { ...LABMATE, access: null },
    { ...ALICE, access: null },
  ])
  expect((await share(window, id, 'view')).guests[0]).toEqual({ ...LABMATE, access: 'view' })
  // Its open device hears of it at once, and the owner's window sees with whom it is shared.
  await labmate.until(() => labmate.summary(id)?.shared === 'view')
  await window.until(() => window.summary(id)?.sharedWith?.[0]?.name === 'labmate')
  expect(labmate.summary(id)?.sharedWith).toBeUndefined()
  expect((await listed(labmate)).map((s) => [s.id, s.shared])).toEqual([[id, 'view']])
  await labmate.open(id)

  await window.request('sessions.prompt', { sessionId: id, content: text('hello there') })
  await labmate.untilEntry(id, (entry) => entry.kind === 'user')
  for (const [method, params] of [
    ['sessions.prompt', { sessionId: id, content: text('mine') }],
    ['sessions.cancel', { sessionId: id }],
    ['sessions.rename', { sessionId: id, title: 'x' }],
    ['sessions.delete', { sessionId: id }],
    ['sessions.share', { sessionId: id, guestId: ALICE.id, access: 'send' }],
    ['sessions.shares', { sessionId: id }],
  ] as const) {
    await expect(labmate.request(method, params as never), method).rejects.toEqual(forbidden)
  }

  expect(await listed(alice)).toEqual([])
  expect(alice.events.some((event) => event.type.startsWith('session.'))).toBe(false)
  await expect(alice.request('sessions.open', { sessionId: id })).rejects.toEqual(forbidden)
})

it('takes a guest’s message as an outsider’s, and leaves approvals to the owner', async () => {
  const { host, window, id } = await setup()
  await share(window, id, 'send')
  const labmate = host.connect(labmatePhone)
  await labmate.open(id)
  await labmate.request('sessions.prompt', {
    sessionId: id,
    content: text('/parallel-permissions'),
  })
  await window.until(() => window.summary(id)?.permissionCount === 3)
  expect(window.entries(id).find((entry) => entry.kind === 'user')).toMatchObject({
    device: { id: labmatePhone.id, name: 'labmate \u00b7 iPhone', guest: true },
  })
  // Kite's own confirmations then treat the turn as they do any that is not the owner's.
  expect(host.host.sessions.turnOrigin(id)).toBe('outside')

  const waiting = window
    .entries(id)
    .flatMap((entry) => (entry.kind === 'tool' && entry.permission ? [entry.permission] : []))
  const requestId = waiting[0]!.requestId
  const answer = { sessionId: id, requestId, optionId: 'allow-once' }
  await expect(labmate.request('permissions.respond', answer)).rejects.toEqual(forbidden)
  await expect(
    labmate.request('permissions.respondAll', {
      sessionId: id,
      requestIds: [requestId],
      decision: 'allow',
    }),
  ).rejects.toEqual(forbidden)
  await window.request('permissions.respond', answer)
  await window.until(() => window.summary(id)?.permissionCount === 2)

  // Nothing the guest did not write itself goes along with its message.
  await expect(
    labmate.request('sessions.queue', {
      sessionId: id,
      content: [{ type: 'ref', ref: { kind: 'session', sessionId: 'other', name: 'x' } }],
    }),
  ).rejects.toEqual(forbidden)
  await labmate.request('sessions.cancel', { sessionId: id })
  await window.untilStatus(id, 'ready')

  await window.request('sessions.prompt', { sessionId: id, content: text('hi') })
  expect(host.host.sessions.turnOrigin(id)).toBe('owner')
})

it('takes a share back at once, on an open device and on one that was away', async () => {
  const { host, window, id } = await setup()
  await share(window, id, 'send')
  await share(window, id, 'view', ALICE)
  const labmate = host.connect(labmatePhone)
  const alice = host.connect(alicePhone)
  await labmate.open(id)
  const before = (await alice.request('sessions.list', {
    since: 0,
  })) as unknown as SessionListDelta
  expect(before.changed.map((s) => s.id)).toEqual([id])

  await share(window, id, null)
  await labmate.until(() =>
    labmate.events.some((event) => event.type === 'session.removed' && event.sessionId === id),
  )
  await share(window, id, null, ALICE)
  await window.until(() => window.summary(id)?.sharedWith === undefined)
  const heard = labmate.events.length
  await window.request('sessions.prompt', { sessionId: id, content: text('for me alone') })
  await window.untilStatus(id, 'ready')
  expect(labmate.events.slice(heard).filter((event) => event.type.startsWith('session.'))).toEqual(
    [],
  )
  await expect(
    labmate.request('sessions.prompt', { sessionId: id, content: text('still here?') }),
  ).rejects.toEqual(forbidden)

  // A device that asks what changed since then is told the session went.
  const after = (await alice.request('sessions.list', {
    since: before.revision,
  })) as unknown as SessionListDelta
  expect(after.full).toBe(false)
  expect(after.changed).toEqual([])
  expect(after.removed).toEqual([id])
  expect(await listed(alice)).toEqual([])
})

it('drops the shares of a guest who was removed, and shares only the owner’s own sessions', async () => {
  const { host, window, id } = await setup()
  await share(window, id, 'send')
  await host.host.stopGuest(LABMATE.id)
  await window.until(() => window.summary(id)?.sharedWith === undefined)

  const labmate = host.connect(labmatePhone)
  expect(await listed(labmate)).toEqual([])
  const theirs = await labmate.request('sessions.create', {
    agentId: 'fake-agent',
    projectPath: host.project,
  })
  await expect(share(window, theirs.id, 'view', ALICE)).rejects.toMatchObject({
    code: 'restricted',
  })
  await expect(
    window.request('sessions.share', { sessionId: id, guestId: 'nobody', access: 'view' }),
  ).rejects.toMatchObject({ code: 'not_found' })
})
