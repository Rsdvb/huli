// Huli: the owner shares a session with a guest of the computer on a whole host: the guest's device
// lists, reads and, when it may, writes in it, never answers the owner's approvals, and loses it the
// moment the share is taken back, also when its device was away then. One a guest started is that
// guest's whole until the owner says less, and another's once that guest is gone.

import { afterEach, expect, it } from 'vitest'
import type { SessionListDelta, SessionSummary } from '@shared/agent-host'
import type { DeviceGuest } from '@shared/remote/device'
import type { GuestAccess } from '@shared/remote/guest'
import { startTestHost, type TestHost, type TestPort } from '../testing/harness'

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const LABMATE: DeviceGuest = { id: 'labmate-account', name: 'labmate' }
const ALICE: DeviceGuest = { id: 'lan-0123456789abcdef01234567', name: 'Alice' }
/** Alice as the owner's list of guests holds one held to nothing. */
const ALICE_ROW = { ...ALICE, approves: true }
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
  access: GuestAccess | null,
  guest = LABMATE,
  all?: boolean,
) =>
  port.request('sessions.share', {
    sessionId,
    guestId: guest.id,
    access,
    ...(all ? { all } : {}),
  })

const listed = async (port: TestPort): Promise<SessionSummary[]> =>
  (await port.request('sessions.list', {})) as SessionSummary[]

it('lets a guest read a shared session and nothing more, and no other guest see it', async () => {
  const { host, window, id } = await setup()
  const labmate = host.connect(labmatePhone)
  const alice = host.connect(alicePhone)
  expect(await listed(labmate)).toEqual([])
  await expect(labmate.request('sessions.open', { sessionId: id })).rejects.toEqual(forbidden)

  expect((await window.request('sessions.shares', { sessionId: id })).guests).toEqual([
    { ...LABMATE, access: null, approves: true },
    { ...ALICE_ROW, access: null },
  ])
  expect((await share(window, id, 'view')).guests[0]).toMatchObject({ ...LABMATE, access: 'view' })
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
  // None of them is this guest's to answer, so its list does not ask it to.
  await labmate.until(() => labmate.summary(id)?.status === 'awaiting_permission')
  expect(labmate.summary(id)).toMatchObject({ permissionCount: 0, attention: 'none' })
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

it('lets a guest the owner lets approve allow once or deny, and the agent goes on', async () => {
  const { host, window, id } = await setup()
  expect((await share(window, id, 'approve')).guests[0]).toMatchObject({ access: 'approve' })
  const labmate = host.connect(labmatePhone)
  await labmate.open(id)
  expect(await listed(labmate)).toMatchObject([{ id, shared: 'send', sharedApproves: true }])
  await labmate.request('sessions.prompt', {
    sessionId: id,
    content: text('/parallel-permissions'),
  })
  await labmate.until(() => labmate.summary(id)?.permissionCount === 3)
  const waiting = window
    .entries(id)
    .flatMap((entry) => (entry.kind === 'tool' && entry.permission ? [entry.permission] : []))
  const [first, ...rest] = waiting.map(({ requestId }) => requestId)
  const lasting = waiting[0]!.options.find(({ kind }) => kind === 'allow_always')
  if (lasting) {
    await expect(
      labmate.request('permissions.respond', {
        sessionId: id,
        requestId: first!,
        optionId: lasting.id,
      }),
    ).rejects.toEqual(forbidden)
  }
  await labmate.request('permissions.respond', {
    sessionId: id,
    requestId: first!,
    optionId: 'allow-once',
  })
  await window.until(() => window.summary(id)?.permissionCount === 2)
  await labmate.request('permissions.respondAll', {
    sessionId: id,
    requestIds: rest,
    decision: 'deny',
  })
  await window.untilStatus(id, 'ready')

  // Less again: what waits then is the owner's to answer.
  await share(window, id, 'send')
  await labmate.until(() => {
    const now = labmate.summary(id)
    return now?.shared === 'send' && now.sharedApproves === undefined
  })
})

it('lets no guest held to a folder approve', async () => {
  const { host, window, id } = await setup()
  host.host.setGuests([{ ...LABMATE, limit: { kind: 'watch' } }, ALICE])
  const { guests } = await window.request('sessions.shares', { sessionId: id })
  expect(guests.map(({ approves }) => approves)).toEqual([undefined, true])
  await expect(share(window, id, 'approve')).rejects.toMatchObject({ code: 'restricted' })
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

it('drops the shares of a guest who was removed', async () => {
  const { host, window, id } = await setup()
  await share(window, id, 'send')
  await host.host.stopGuest(LABMATE.id)
  await window.until(() => window.summary(id)?.sharedWith === undefined)

  const labmate = host.connect(labmatePhone)
  expect(await listed(labmate)).toEqual([])
  await expect(
    window.request('sessions.share', { sessionId: id, guestId: 'nobody', access: 'view' }),
  ).rejects.toMatchObject({ code: 'not_found' })
  // One of the owner's own is nobody else's whole.
  await expect(share(window, id, 'own')).rejects.toMatchObject({ code: 'restricted' })
})

/** Sessions labmate's phone started, open in the owner's window. */
async function startedByLabmate(count: number) {
  const { host, window } = await setup()
  const labmate = host.connect(labmatePhone)
  const ids: string[] = []
  for (let n = 0; n < count; n++) {
    const { id } = await labmate.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: host.project,
    })
    await labmate.open(id)
    await labmate.untilStatus(id, 'ready')
    ids.push(id)
  }
  return { host, window, labmate, ids }
}

it('lets the owner say what a guest may do in a session it started, and share it', async () => {
  const { host, window, labmate, ids } = await startedByLabmate(1)
  const id = ids[0]!
  const alice = host.connect(alicePhone)
  const mine = { ...LABMATE, creator: true, whole: true, approves: true }
  expect(await window.request('sessions.shares', { sessionId: id })).toEqual({
    guests: [
      { ...mine, access: 'own' },
      { ...ALICE_ROW, access: null },
    ],
    creator: { ...LABMATE, here: true, sessions: 1 },
  })

  // Another guest sends in it, as in one of the owner's.
  await share(window, id, 'send', ALICE)
  await alice.until(() => alice.summary(id)?.shared === 'send')
  await alice.open(id)
  await alice.request('sessions.prompt', { sessionId: id, content: text('from alice') })
  await labmate.untilEntry(id, (entry) => entry.kind === 'user')
  expect(host.host.sessions.turnOrigin(id)).toBe('outside')
  await window.untilStatus(id, 'ready')
  await window.until(() => window.summary(id)?.sharedWith?.[0]?.name === 'Alice')
  expect(window.summary(id)?.guest).toEqual(LABMATE)
  await expect(share(window, id, 'own', ALICE)).rejects.toMatchObject({ code: 'restricted' })

  // Its creator is left to read it, then to see nothing of it, then has it whole again.
  await share(window, id, 'view')
  await labmate.until(() => labmate.summary(id)?.shared === 'view')
  await expect(
    labmate.request('sessions.prompt', { sessionId: id, content: text('mine') }),
  ).rejects.toEqual(forbidden)
  await expect(labmate.request('sessions.rename', { sessionId: id, title: 'x' })).rejects.toEqual(
    forbidden,
  )
  await window.until(() => window.summary(id)?.guest?.access === 'view')
  await share(window, id, null)
  await labmate.until(() =>
    labmate.events.some((event) => event.type === 'session.removed' && event.sessionId === id),
  )
  expect(await listed(labmate)).toEqual([])
  expect((await listed(alice)).map((s) => s.id)).toEqual([id])
  expect((await share(window, id, 'own')).guests[0]).toEqual({ ...mine, access: 'own' })
  await labmate.until(() => labmate.summary(id)?.shared === undefined)
  await labmate.request('sessions.rename', { sessionId: id, title: 'Mine again' })
})

it('changes all sessions of a guest at once, and gives them to another once it is gone', async () => {
  const { host, window, ids } = await startedByLabmate(3)
  const [first, second] = ids as [string, string, string]
  await share(window, first, 'view', ALICE)
  const all = await window.request('sessions.shares', { sessionId: first, all: true })
  expect(all.creator?.sessions).toBe(3)
  expect(all.guests[1]).toEqual({ ...ALICE_ROW, access: null, mixed: true })
  expect((await share(window, second, 'send', ALICE, true)).guests[1]).toEqual({
    ...ALICE_ROW,
    access: 'send',
  })
  const alice = host.connect(alicePhone)
  expect((await listed(alice)).map((s) => s.shared)).toEqual(['send', 'send', 'send'])

  // The creator was removed: nobody has them whole, so the owner gives them to a guest there is.
  host.host.setGuests([ALICE])
  await host.host.stopGuest(LABMATE.id)
  const gone = await window.request('sessions.shares', { sessionId: first })
  expect(gone).toEqual({
    guests: [{ ...ALICE_ROW, access: 'send', whole: true }],
    creator: { ...LABMATE, here: false, sessions: 3 },
  })
  expect((await share(window, first, 'own', ALICE, true)).creator).toEqual({
    ...ALICE,
    here: true,
    sessions: 3,
  })
  expect((await listed(alice)).map((s) => s.shared)).toEqual([undefined, undefined, undefined])
  await alice.request('sessions.rename', { sessionId: second, title: 'Alice’s now' })
  await window.until(() => window.summary(second)?.guest?.name === 'Alice')
})
