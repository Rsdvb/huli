// Huli: guests on the owner's computer, the remote host's side (tools/huli/README.md, Guests on the
// owner's computer). Who a device is comes from the host alone: the account the official relay
// named while a guest's device asks to be added, or the guest code the owner opened, bound to the
// device's key from then on, so a direct connection carries it as a relay one does and no hello
// makes a guest the owner. A guest is refused the owner's calls before they leave, and removing a
// guest forgets its devices and ends their sessions at once.

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deviceId, type DeviceGuest, type PortDevice } from '@shared/remote/device'
import type { DiscoveryRequestEvent } from '@shared/remote/discovery'
import type { GuestLimit } from '@shared/remote/guest-limit'
import { generateKeyPair, type KeyPair } from '@shared/remote/noise'
import { pairWithAccountHost } from '@shared/remote/pair-account'
import { parsePairingLink, type PairingState } from '@shared/remote/pairing'
import type { RelayDeviceAccount } from '@shared/remote/relay'
import { partsTotal } from '@shared/usage'
import { startTestHost, type TestHost } from '../agent-host/testing/harness'
import { ActivityLog } from './activity'
import { DeviceStore } from './devices'
import { DiscoveryRequests } from './discovery'
import { PairingCodes } from './pairing'
import { DeviceDevices } from './device-devices'
import { DeviceTerminal } from './device-terminal'
import { RemoteServer } from './server'
import { connectDevice } from './testing/device'
import { memoryPorts, memoryTransports } from './testing/memory'

vi.setConfig({ testTimeout: 60_000 })

const OWNER = 'owner-account'
const LABMATE: RelayDeviceAccount = { id: 'labmate-account', name: 'labmate' }
const STRANGER: RelayDeviceAccount = { id: 'stranger-account', name: 'stranger' }
const PHONE = {
  client: { kind: 'ios', version: '1.0.0', platform: 'iOS 26.1' },
  device: { name: 'iPhone', model: 'iPhone 17' },
}

let agent: TestHost | null = null
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  await agent?.stop()
  agent = null
})

async function setup() {
  agent = await startTestHost()
  const log = (): void => {}
  const devices = await DeviceStore.load(agent.dir, log)
  const activity = await ActivityLog.load(agent.dir, log)
  await mkdir(path.join(agent.dir, 'remote', 'uploads'), { recursive: true })
  const hostKey = await generateKeyPair()
  const heard = new Map<number, PairingState[]>()
  const pairing = new PairingCodes({
    hostKey: hostKey.publicKey,
    addresses: () => [],
    send: (codeId, state) => heard.set(codeId, [...(heard.get(codeId) ?? []), state]),
  })
  const asked: DiscoveryRequestEvent[] = []
  const discovery = new DiscoveryRequests({ send: (event) => asked.push(event) })
  let guests: DeviceGuest[] = [{ id: LABMATE.id, name: 'labmate' }]
  const ports: PortDevice[] = []
  const admin: string[] = []
  const host = agent.host
  const server = new RemoteServer({
    staticKey: hostKey,
    devices,
    activity,
    pairing,
    discovery,
    host: { name: 'Lab PC', platform: 'win32', version: '0.0.0-test' },
    uploads: path.join(agent.dir, 'remote', 'uploads'),
    openAgentPort: async (device) => {
      ports.push(device)
      const [remoteEnd, agentEnd] = memoryPorts()
      host.connect(agentEnd as Parameters<typeof host.connect>[0], device)
      return remoteEnd
    },
    admin: async (_deviceId, method) => {
      admin.push(method)
      return { result: null }
    },
    account: () => OWNER,
    guests: () => guests,
    changed: () => {},
    log,
  })
  cleanups.push(() => server.stop('stopping'))

  /** A device connecting: over the relay naming `account`, or directly when it names none. */
  const connect = (key: KeyPair, account: RelayDeviceAccount | null, hello?: object) => {
    const [deviceEnd, hostEnd] = memoryTransports()
    if (account) server.accept(hostEnd, 'official-relay', null, account)
    else server.accept(hostEnd, 'direct', '192.168.1.20')
    return connectDevice({
      transport: deviceEnd,
      hostKey: hostKey.publicKey,
      key,
      ...(hello ? { hello } : {}),
    })
  }

  /** A device asking to be added as one of `account`'s, through the relay; true once added. */
  const ask = async (key: KeyPair, account: RelayDeviceAccount): Promise<boolean> => {
    const pairing = pairWithAccountHost(
      {
        dial: async () => {
          const [deviceEnd, hostEnd] = memoryTransports()
          server.accept(hostEnd, 'official-relay', null, account)
          return deviceEnd
        },
        hostKey: hostKey.publicKey,
        key,
        client: PHONE.client,
        device: PHONE.device,
      },
      (state) => {
        if (state.state === 'compare' && !state.matched) pairing.match(true)
      },
    )
    const paired = await pairing.result
    paired?.opened.transport.close()
    return paired !== null
  }

  /**
   * Opens a pairing code, as a guest's when `guest` is given; pairs `key` with it. `asked` runs
   * while the owner is asked about the device.
   */
  const pairWithCode = async (
    key: KeyPair,
    guest: DeviceGuest | null,
    codeId = 1,
    asked?: () => Promise<unknown>,
    hello: object = PHONE,
  ) => {
    pairing.open(codeId, guest)
    const waiting = heard.get(codeId)!.at(-1)!
    if (waiting.state !== 'waiting') throw new Error('The code is not waiting')
    const [deviceEnd, hostEnd] = memoryTransports()
    server.accept(hostEnd, 'direct', '192.168.1.20')
    const device = await connectDevice({
      transport: deviceEnd,
      hostKey: hostKey.publicKey,
      key,
      psk: parsePairingLink(waiting.link)!.secret,
      hello,
    })
    if (hello !== PHONE && !guest) return device
    await expect.poll(() => heard.get(codeId)!.at(-1)!.state).toBe('confirm')
    const confirm = heard.get(codeId)!.at(-1)!
    if (confirm.state !== 'confirm' || !confirm.attempt) throw new Error('Expected confirm attempt')
    await asked?.()
    pairing.answer(codeId, { add: true, name: 'Lab phone', attempt: confirm.attempt })
    return device
  }

  return {
    server,
    devices,
    discovery,
    asked,
    ports,
    admin,
    connect,
    ask,
    pairWithCode,
    heard,
    setGuests: (next: DeviceGuest[]) => {
      guests = next
      server.guestsChanged()
    },
  }
}

describe('Huli: who a device is', () => {
  it('adds a Kite Cloud guest’s device without asking, even with discovery off', async () => {
    const t = await setup()
    expect(t.discovery.on).toBe(false)
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    const added = t.devices.get(await deviceId(key.publicKey))
    expect(added?.guest).toEqual({ id: LABMATE.id, name: 'labmate' })
    // The owner's windows were never asked.
    expect(t.asked).toEqual([])
  })

  it('turns away a device of an account the owner did not let in', async () => {
    const t = await setup()
    expect(await t.ask(await generateKeyPair(), STRANGER)).toBe(false)
    expect(t.devices.list()).toEqual([])
    // With discovery on, a stranger is asked about as before, never added as a guest.
    t.discovery.setEnabled(true)
    const stranger = await generateKeyPair()
    void t.ask(stranger, STRANGER)
    await expect.poll(() => t.asked.length).toBeGreaterThan(0)
    expect(t.devices.list()).toEqual([])
  })

  it('carries the guest on a direct connection, whatever its hello claims', async () => {
    const t = await setup()
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    // Over the LAN, with no relay to name it, and a hello naming the owner's account.
    const direct = await t.connect(key, null, { ...PHONE, account: OWNER })
    expect(await direct.first).toMatchObject({ type: 'welcome' })
    expect(t.ports.at(-1)?.guest).toEqual({ id: LABMATE.id, name: 'labmate' })
    direct.close()
  })

  it('holds a device to the account it was paired under over the relay', async () => {
    const t = await setup()
    const guestKey = await generateKeyPair()
    expect(await t.ask(guestKey, LABMATE)).toBe(true)
    // The guest's device under the owner's token, and under another account's.
    for (const account of [{ id: OWNER, name: 'owner' }, STRANGER]) {
      const wrong = await t.connect(guestKey, account)
      expect(await wrong.closing).toEqual({ type: 'closing', reason: 'other_account' })
    }
    const right = await t.connect(guestKey, LABMATE)
    expect(await right.first).toMatchObject({ type: 'welcome' })
    right.close()

    // The owner's own device, paired with a code, under a guest's token.
    const ownKey = await generateKeyPair()
    const own = await t.pairWithCode(ownKey, null)
    expect(await own.first).toMatchObject({ type: 'welcome' })
    own.close()
    expect(t.devices.get(await deviceId(ownKey.publicKey))?.guest).toBeUndefined()
    const borrowed = await t.connect(ownKey, LABMATE)
    expect(await borrowed.closing).toEqual({ type: 'closing', reason: 'other_account' })
    const mine = await t.connect(ownKey, { id: OWNER, name: 'owner' })
    expect(await mine.first).toMatchObject({ type: 'welcome' })
    expect(t.ports.at(-1)?.guest).toBeUndefined()
    mine.close()
  })

  it('pairs a LAN guest with the owner’s guest code, by the name the owner gave', async () => {
    const t = await setup()
    const key = await generateKeyPair()
    const guest = { id: 'lan-0123456789abcdef01234567', name: 'Alice' }
    const phone = await t.pairWithCode(key, guest)
    expect(await phone.first).toMatchObject({ type: 'welcome' })
    phone.close()
    expect(t.devices.get(await deviceId(key.publicKey))?.guest).toEqual(guest)
    // Later, directly: still the guest, and Kite Cloud's list does not decide it.
    t.setGuests([])
    const again = await t.connect(key, null)
    expect(await again.first).toMatchObject({ type: 'welcome' })
    expect(t.ports.at(-1)?.guest).toEqual(guest)
    again.close()
    // And over the relay, which joins it only where the computer is shared with its account too.
    const relayed = await t.connect(key, LABMATE)
    expect(await relayed.first).toMatchObject({ type: 'welcome' })
    expect(t.ports.at(-1)?.guest).toEqual(guest)
    relayed.close()
  })

  it('names its account to the owner’s devices alone, as a guest’s app leaves another’s', async () => {
    const t = await setup()
    const guestKey = await generateKeyPair()
    expect(await t.ask(guestKey, LABMATE)).toBe(true)
    const guest = await t.connect(guestKey, LABMATE, { ...PHONE, account: LABMATE.id })
    expect(await guest.first).not.toHaveProperty('account')
    guest.close()
    const own = await t.pairWithCode(await generateKeyPair(), null)
    expect(await own.first).toMatchObject({ type: 'welcome', account: OWNER })
    own.close()
  })
})

describe('Huli: a code and a device of another account', () => {
  const theirs = { ...PHONE, account: STRANGER.id }

  it('turns it away from the owner’s own code, and tells whoever shows the code', async () => {
    const t = await setup()
    const device = await t.pairWithCode(await generateKeyPair(), null, 1, undefined, theirs)
    expect(await device.closing).toEqual({ type: 'closing', reason: 'other_account' })
    await expect
      .poll(() => t.heard.get(1)!.at(-1))
      .toMatchObject({ state: 'waiting', otherAccount: true })
    expect(t.devices.list()).toEqual([])
  })

  it('takes it with a guest’s code', async () => {
    const t = await setup()
    const guest: DeviceGuest = { id: 'lan-aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Bob' }
    const device = await t.pairWithCode(await generateKeyPair(), guest, 1, undefined, theirs)
    expect(await device.first).toMatchObject({ type: 'welcome' })
    expect(t.devices.list().map((d) => d.guest)).toEqual([guest])
    device.close()
  })
})

describe('Huli: one more device of a pairing-code guest', () => {
  const BOB: DeviceGuest = { id: 'lan-aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Bob' }
  const EVE: DeviceGuest = { id: 'lan-bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Eve' }
  type Paired = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['pairWithCode']>>
  const sessionsOf = async (device: Paired) =>
    ((await device.port.request('sessions.list', {})) as { id: string }[]).map(({ id }) => id)
  const start = async (device: Paired) =>
    (
      (await device.port.request('sessions.create', {
        agentId: 'fake-agent',
        projectPath: agent!.project,
      })) as { id: string }
    ).id

  it('sees and works in the same sessions as the others, and another guest in none', async () => {
    const t = await setup()
    const phone = await t.pairWithCode(await generateKeyPair(), BOB)
    const computer = await t.pairWithCode(await generateKeyPair(), BOB, 2)
    const other = await t.pairWithCode(await generateKeyPair(), EVE, 3)
    for (const device of [phone, computer, other]) {
      expect(await device.first).toMatchObject({ type: 'welcome' })
    }
    const [onPhone, onComputer] = [await start(phone), await start(computer)]
    for (const device of [phone, computer]) {
      expect((await sessionsOf(device)).sort()).toEqual([onPhone, onComputer].sort())
    }
    await computer.port.request('sessions.rename', { sessionId: onPhone, title: 'From the PC' })
    expect(await sessionsOf(other)).toEqual([])

    // Removing the guest takes every device of theirs, and nobody else's.
    expect(await t.server.removeGuest(BOB.id)).toHaveLength(2)
    expect(t.devices.list().map((d) => d.guest?.name)).toEqual(['Eve'])
    other.close()
  })

  it('is held as the others are by the time it is added', async () => {
    const t = await setup()
    await (
      await t.pairWithCode(await generateKeyPair(), BOB)
    ).first
    const computer = await t.pairWithCode(await generateKeyPair(), BOB, 2, () =>
      t.server.limitGuest(BOB.id, { kind: 'watch' }),
    )
    expect(await computer.first).toMatchObject({
      features: expect.arrayContaining(['guest-watch']),
    })
    expect(t.devices.list().map((d) => d.guest?.limit)).toEqual([
      { kind: 'watch' },
      { kind: 'watch' },
    ])
    computer.close()
  })

  it('is not added once the guest was removed, and the code says why it is void', async () => {
    const t = await setup()
    await (
      await t.pairWithCode(await generateKeyPair(), BOB)
    ).first
    const late = await t.pairWithCode(await generateKeyPair(), BOB, 2, () =>
      t.server.removeGuest(BOB.id),
    )
    expect(await late.closing).toMatchObject({ type: 'closing' })
    expect(t.heard.get(2)!.at(-1)).toEqual({ state: 'void', reason: 'guest' })
    expect(t.devices.list()).toEqual([])
    // Removing one guest leaves a code for another alone.
    const eve = await t.pairWithCode(await generateKeyPair(), EVE, 3, () =>
      t.server.removeGuest(BOB.id),
    )
    expect(await eve.first).toMatchObject({ type: 'welcome' })
    eve.close()
  })

  it('moves a device paired as another guest over, ending what it had open as that one', async () => {
    const t = await setup()
    const key = await generateKeyPair()
    const before = await t.pairWithCode(key, EVE)
    await before.first
    const own = await start(before)
    const after = await t.pairWithCode(key, BOB, 2)
    expect(await before.closing).toMatchObject({ reason: 'unavailable' })
    expect(await after.first).toMatchObject({ type: 'welcome' })
    expect(t.devices.list().map((d) => d.guest?.name)).toEqual(['Bob'])
    expect(await sessionsOf(after)).not.toContain(own)

    // Its owner's device paired again as the owner's keeps what it has open.
    const mine = await generateKeyPair()
    const first = await t.pairWithCode(mine, null, 3)
    await first.first
    const again = await t.pairWithCode(mine, null, 4)
    expect(await again.first).toMatchObject({ type: 'welcome' })
    expect(await first.port.request('sessions.list', {})).toHaveLength(1)
    again.close()
    after.close()
  })
})

describe('Huli: what a guest may call', () => {
  it('refuses the owner’s calls before they leave, and passes the reads', async () => {
    const t = await setup()
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    const phone = await t.connect(key, LABMATE)
    await phone.first
    for (const method of [
      'settings.update',
      'remote.pair',
      'remote.removeDevice',
      'sharing.setAccess',
      'account.attach',
      'profiles.save',
    ]) {
      await expect(phone.port.request(method as never, {} as never)).rejects.toMatchObject({
        code: 'forbidden',
      })
    }
    for (const method of [
      'settings.setDefaultAgent',
      'agents.setApiKey',
      'bin.list',
      'market.addMcp',
    ]) {
      await expect(phone.port.request(method as never, {} as never)).rejects.toMatchObject({
        code: 'forbidden',
      })
    }
    expect(t.admin).toEqual([])
    await phone.port.request('settings.get' as never, {} as never)
    expect(t.admin).toEqual(['settings.get'])
    phone.close()
  })

  it('lets a guest’s device end its own pairing, and no other’s', async () => {
    const t = await setup()
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    const phone = await t.connect(key, LABMATE)
    await phone.first
    const remove = (id: string) =>
      phone.port.request('remote.removeDevice' as never, { id } as never)
    await expect(remove('another')).rejects.toMatchObject({ code: 'forbidden' })
    expect(t.admin).toEqual([])
    await remove(await deviceId(key.publicKey))
    expect(t.admin).toEqual(['remote.removeDevice'])
    phone.close()
  })
})

describe('Huli: removing a guest', () => {
  it('forgets its devices and ends their sessions at once, and only theirs', async () => {
    const t = await setup()
    const guestKey = await generateKeyPair()
    expect(await t.ask(guestKey, LABMATE)).toBe(true)
    const ownKey = await generateKeyPair()
    const own = await t.pairWithCode(ownKey, null)
    await own.first
    const phone = await t.connect(guestKey, LABMATE)
    await phone.first

    expect(await t.server.removeGuest(LABMATE.id)).toEqual([await deviceId(guestKey.publicKey)])
    expect(await phone.closing).toEqual({ type: 'closing', reason: 'removed' })
    expect(t.devices.list().map((d) => d.id)).toEqual([await deviceId(ownKey.publicKey)])
    const back = await t.connect(guestKey, LABMATE)
    expect(await back.closing).toEqual({ type: 'closing', reason: 'removed' })
    own.close()
  })

  it('lets a guest dropped from the list go, but keeps LAN guests', async () => {
    const t = await setup()
    const cloudKey = await generateKeyPair()
    expect(await t.ask(cloudKey, LABMATE)).toBe(true)
    const lanKey = await generateKeyPair()
    const lan = await t.pairWithCode(lanKey, { id: 'lan-aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Bob' })
    await lan.first
    lan.close()
    t.setGuests([])
    await expect.poll(() => t.devices.list().map((d) => d.guest?.name)).toEqual(['Bob'])
  })
})

describe('Huli: a guest held to less', () => {
  const VM = `cage-${'a'.repeat(24)}`
  const features = (phone: { first: Promise<unknown> }) =>
    phone.first.then((message) => (message as { features?: string[] }).features ?? [])

  it('is told what it is held to, and refused the rest before it leaves', async () => {
    const t = await setup()
    const limit: GuestLimit = { kind: 'folder', path: agent!.project, environment: VM }
    t.setGuests([{ id: LABMATE.id, name: 'labmate', limit }])
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    const phone = await t.connect(key, LABMATE)
    expect(await features(phone)).toEqual(expect.arrayContaining(['guest', 'guest-folder']))
    expect(t.ports.at(-1)?.guest).toEqual({ id: LABMATE.id, name: 'labmate', limit })
    for (const [method, params] of [
      ['settings.get', {}],
      ['host.load', {}],
      ['terminal.open', { sessionId: 's' }],
      ['ports.open', { port: 80 }],
      ['git.status', { projectPath: agent!.project }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: agent!.project }],
      ['somethingAddedLater', {}],
    ] as const) {
      await expect(phone.port.request(method as never, params as never), method).rejects.toThrow()
    }
    expect(t.admin).toEqual([])
    expect(await phone.port.request('sessions.list', {})).toEqual([])
    phone.close()
  })

  it('ends its sessions once that changes, and comes back as what it is then', async () => {
    const t = await setup()
    const lan: DeviceGuest = { id: 'lan-aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Bob' }
    const [lanKey, cloudKey] = [await generateKeyPair(), await generateKeyPair()]
    const paired = await t.pairWithCode(lanKey, lan)
    expect(await features(paired)).not.toContain('guest-watch')
    expect(await t.ask(cloudKey, LABMATE)).toBe(true)
    const cloud = await t.connect(cloudKey, LABMATE)
    expect(await features(cloud)).not.toContain('guest-watch')

    await t.server.limitGuest(lan.id, { kind: 'watch' })
    expect(await paired.closing).toMatchObject({ reason: 'unavailable' })
    expect(t.devices.list().map((device) => device.guest?.limit)).toContainEqual({ kind: 'watch' })
    const back = await t.connect(lanKey, null)
    expect(await features(back)).toContain('guest-watch')
    await expect(
      back.port.request('sessions.create', {
        agentId: 'fake-agent',
        projectPath: agent!.project,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' })

    // A Kite Cloud guest goes by the owner's list, and nobody else's session ends for it.
    t.setGuests([{ id: LABMATE.id, name: 'labmate', limit: { kind: 'watch' } }])
    expect(await cloud.closing).toMatchObject({ reason: 'unavailable' })
    expect(await features(await t.connect(cloudKey, LABMATE))).toContain('guest-watch')
    expect(await back.port.request('sessions.list', {})).toEqual([])

    // Let use everything again.
    await t.server.limitGuest(lan.id, null)
    expect(await back.closing).toMatchObject({ reason: 'unavailable' })
    expect(await features(await t.connect(lanKey, null))).not.toContain('guest-watch')
  })
})

describe('Huli: a guest’s sessions, through the agent host', () => {
  it('lists, opens and hears of its own sessions alone; the owner sees all, marked', async () => {
    const t = await setup()
    const project = agent!.project
    const guestKey = await generateKeyPair()
    expect(await t.ask(guestKey, LABMATE)).toBe(true)
    const guest = await t.connect(guestKey, LABMATE)
    await guest.first
    const window = agent!.connect()
    const owners = (await window.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: project,
    })) as { id: string }
    const mine = (await guest.port.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: project,
    })) as { id: string; guest?: unknown }
    expect(mine.guest).toBeUndefined()

    const listed = (await guest.port.request('sessions.list', {})) as { id: string }[]
    expect(listed.map((s) => s.id)).toEqual([mine.id])
    const all = (await window.request('sessions.list', {})) as {
      id: string
      guest?: { name: string }
    }[]
    expect(all.find((s) => s.id === mine.id)?.guest?.name).toBe('labmate')
    expect(all.find((s) => s.id === owners.id)?.guest).toBeUndefined()

    for (const method of ['sessions.open', 'sessions.cancel', 'sessions.rename']) {
      await expect(
        guest.port.request(method as never, { sessionId: owners.id, title: 'x' } as never),
      ).rejects.toMatchObject({ code: 'forbidden' })
    }
    await guest.port.request('sessions.open', { sessionId: mine.id })
    await window.request('sessions.open', { sessionId: mine.id })

    // A change to the owner's session reaches the owner's window, never the guest.
    await window.request('sessions.rename', { sessionId: owners.id, title: 'Owner only' })
    await expect
      .poll(() =>
        window.events.some((e) => e.type === 'session.summary' && e.summary.title === 'Owner only'),
      )
      .toBe(true)
    const heard = JSON.stringify(guest.port.events)
    expect(heard).not.toContain(owners.id)
    expect(heard).toContain(mine.id)
    guest.close()
  })
})

const QUARTER = 900_000

describe('Huli: a guest’s usage page', () => {
  it('counts the guest’s own sessions alone, and refuses it the owner’s record', async () => {
    const t = await setup()
    const host = agent!
    const window = host.connect()
    const guest = host.connect({ id: 'd'.repeat(32), name: 'Lab laptop', guest: LABMATE })
    const run = async (port: typeof window): Promise<string> => {
      const { id } = await port.request('sessions.create', {
        agentId: 'fake-agent',
        projectPath: host.project,
      })
      await port.open(id)
      await port.untilStatus(id, 'ready')
      await port.request('sessions.prompt', {
        sessionId: id,
        content: [{ type: 'text', text: 'hi' }],
      })
      await port.untilEntry(id, (entry) => entry.kind === 'turn_end')
      await port.untilStatus(id, 'ready')
      return id
    }
    const owners = await run(window)
    const mine = await run(guest)

    const from = Math.floor((Date.now() - 3_600_000) / QUARTER) * QUARTER
    const to = from + 4 * 3_600_000
    const params = { dayStarts: [from, to], from, to, scope: 'kettu' as const }
    let all = await window.request('usage.summary', params)
    for (let i = 0; i < 200 && (all.sessions ?? []).length < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      all = await window.request('usage.summary', params)
    }
    expect((all.sessions ?? []).map((s) => s.sessionId).sort()).toEqual([owners, mine].sort())

    const seen = await guest.request('usage.summary', params)
    const own = all.sessions!.find((s) => s.sessionId === mine)!
    expect(seen.sessions!.map((s) => s.sessionId)).toEqual([mine])
    const tokens = (rows: readonly { input: number; output: number }[]) =>
      rows.reduce((sum, row) => sum + row.input + row.output, 0)
    // The days, models and projects sum the guest's session alone.
    for (const rows of [seen.days, seen.models, seen.projects]) {
      expect(tokens(rows)).toBe(own.input + own.output)
    }
    expect(tokens(all.days)).toBeGreaterThan(tokens(seen.days))
    expect(seen.agents).toEqual(['fake-agent'])
    const total = await guest.request('usage.total', { from, to })
    expect(total.total).toBe(seen.days.reduce((sum, day) => sum + partsTotal(day), 0))
    expect((await window.request('usage.total', { from, to })).total).toBeGreaterThan(total.total)

    // Another guest has no session, so nothing to count.
    const other = host.connect({ id: 'e'.repeat(32), name: 'Pixel', guest: { id: 'x', name: 'x' } })
    expect((await other.request('usage.summary', params)).days).toEqual([])
    expect((await other.request('usage.total', { from, to })).total).toBe(0)

    // The record is the owner's to scan, re-import and clear, at the agent host and before it.
    for (const method of ['usage.sync', 'usage.reimport', 'usage.clearRecord'] as const) {
      const params = (method === 'usage.reimport' ? { agentId: 'fake-agent' } : undefined) as never
      await expect(guest.request(method, params)).rejects.toMatchObject({ code: 'forbidden' })
    }
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    const phone = await t.connect(key, LABMATE)
    await phone.first
    for (const method of ['usage.sync', 'usage.clearRecord', 'storage.clearImages', 'tasks.list']) {
      await expect(phone.port.request(method as never, {} as never)).rejects.toMatchObject({
        code: 'forbidden',
      })
    }
    // Nor the computer's providers, folders or workflow tasks, before the agent host is asked.
    for (const [method, params] of [
      ['providers.setKey', { providerId: 'p', apiKey: 'k' }],
      ['agentProviders.setDefault', { agentId: 'fake-agent', choice: null }],
      ['folders.rename', { folderId: 'f', name: 'x' }],
      ['workflows.answerSuggestion', { id: 's', answer: 'start' }],
    ] as const) {
      await expect(
        phone.port.request(method as never, params as never),
        method,
      ).rejects.toMatchObject({ code: 'forbidden' })
    }
    await phone.port.request('providers.list' as never, undefined as never)
    phone.close()
  })
})

describe('Huli: a guest’s terminals and mobile devices', () => {
  /** A terminal host's end that answers each request with `answer`. */
  function terminalHost(answer: (method: string, params: Record<string, unknown>) => unknown) {
    const [remoteEnd, hostEnd] = memoryPorts()
    const asked: string[] = []
    hostEnd.onMessage((data) => {
      const { id, method, params } = data as {
        id: number
        method: string
        params: Record<string, unknown>
      }
      asked.push(method)
      hostEnd.send({ type: 'response', id, result: answer(method, params ?? {}) })
    })
    return { remoteEnd, hostEnd, asked }
  }

  const info = (id: string, sessionId: string | null) => ({
    id,
    projectPath: '/repo',
    sessionId,
    title: 'npm run dev',
  })

  it('shows and reaches only the guest’s own sessions’ terminals', async () => {
    const list = [info('t-owner', 'owners'), info('t-mine', 'mine'), info('t-new', null)]
    const host = terminalHost((method, params) =>
      method === 'terminals.list'
        ? list
        : method === 'terminals.create'
          ? info('t-made', null)
          : method === 'terminals.attach'
            ? { replay: `screen of ${String(params.id)}` }
            : null,
    )
    const sent: Record<string, unknown>[] = []
    const terminal = new DeviceTerminal({
      device: { id: 'a'.repeat(32), name: 'iPhone', guest: LABMATE },
      allowed: () => true,
      open: async () => host.remoteEnd,
      send: (value) => sent.push(value as Record<string, unknown>),
      opened: () => {},
      closed: () => {},
      owns: (sessionId) => sessionId === 'mine',
      log: () => {},
    })
    const answer = async (id: number) => {
      await expect.poll(() => sent.some((m) => m.id === id)).toBe(true)
      return sent.find((m) => m.id === id)!
    }
    terminal.request({ type: 'request', id: 1, method: 'terminals.list', params: {} })
    expect(((await answer(1)).result as { id: string }[]).map((t) => t.id)).toEqual(['t-mine'])

    terminal.request({
      type: 'request',
      id: 2,
      method: 'terminals.attach',
      params: { id: 't-owner' },
    })
    expect(await answer(2)).toMatchObject({ type: 'error', error: { code: 'forbidden' } })
    terminal.request({
      type: 'request',
      id: 3,
      method: 'terminals.input',
      params: { id: 't-new', data: 'x' },
    })
    expect(await answer(3)).toMatchObject({ type: 'error', error: { code: 'forbidden' } })
    terminal.request({
      type: 'request',
      id: 4,
      method: 'terminals.attach',
      params: { id: 't-mine' },
    })
    expect(await answer(4)).toMatchObject({
      type: 'response',
      result: { replay: 'screen of t-mine' },
    })
    expect(host.asked).not.toContain('terminals.input')

    // A New session terminal the guest made itself is its own.
    terminal.request({ type: 'request', id: 5, method: 'terminals.create', params: {} })
    await answer(5)
    terminal.request({
      type: 'request',
      id: 6,
      method: 'terminals.attach',
      params: { id: 't-made' },
    })
    expect(await answer(6)).toMatchObject({ type: 'response' })

    // The host's news of others' terminals never reaches it.
    const before = sent.length
    host.hostEnd.send({
      type: 'event',
      event: { type: 'terminal.info', info: info('t-2', 'owners') },
    })
    host.hostEnd.send({
      type: 'event',
      event: { type: 'terminal.data', id: 't-owner', data: 'pw' },
    })
    host.hostEnd.send({ type: 'event', event: { type: 'terminal.removed', id: 't-owner' } })
    host.hostEnd.send({
      type: 'event',
      event: { type: 'terminal.info', info: info('t-3', 'mine') },
    })
    await expect.poll(() => sent.length).toBe(before + 1)
    expect(sent.at(-1)).toMatchObject({ event: { type: 'terminal.info', info: { id: 't-3' } } })
    terminal.close(null)
  })

  it('tells a guest of no mobile device another session holds', async () => {
    const devices = [
      { id: 'emulator-1', sessionId: 'owners' },
      { id: 'emulator-2', sessionId: 'mine' },
      { id: 'emulator-3', sessionId: null },
    ]
    const host = terminalHost(() => devices)
    const sent: Record<string, unknown>[] = []
    const phone = new DeviceDevices({
      device: { id: 'a'.repeat(32), name: 'iPhone', guest: LABMATE },
      open: async () => host.remoteEnd,
      send: (value) => sent.push(value as Record<string, unknown>),
      owns: (sessionId) => sessionId === 'mine',
      log: () => {},
    })
    phone.request({ type: 'request', id: 1, method: 'devices.list', params: {} })
    await expect.poll(() => sent.length).toBe(1)
    expect((sent[0]!.result as { id: string }[]).map((d) => d.id)).toEqual([
      'emulator-2',
      'emulator-3',
    ])
    host.hostEnd.send({ type: 'event', event: { type: 'devices.changed', devices } })
    await expect.poll(() => sent.length).toBe(2)
    expect((sent[1]!.event as { devices: { id: string }[] }).devices.map((d) => d.id)).toEqual([
      'emulator-2',
      'emulator-3',
    ])
    phone.close(null)
  })

  it('refuses a guest the terminals and mobile devices of sessions not its own', async () => {
    const t = await setup()
    const window = agent!.connect()
    const owners = (await window.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: agent!.project,
    })) as { id: string }
    const key = await generateKeyPair()
    expect(await t.ask(key, LABMATE)).toBe(true)
    const phone = await t.connect(key, LABMATE)
    await phone.first
    const mine = (await phone.port.request('sessions.create', {
      agentId: 'fake-agent',
      projectPath: agent!.project,
    })) as { id: string }
    await phone.port.request('sessions.list', {})
    for (const [method, params] of [
      [
        'terminals.create',
        { projectPath: agent!.project, sessionId: owners.id, cols: 80, rows: 24 },
      ],
      ['terminals.activity', { sessionId: owners.id }],
      ['terminals.closeIdle', { sessionId: owners.id }],
      ['terminals.assign', { projectPath: agent!.project, sessionId: mine.id }],
      ['devices.open', { deviceId: 'emulator-5554', sessionId: owners.id }],
      ['devices.input', { deviceId: 'emulator-5554', sessionId: owners.id, input: {} }],
    ] as const) {
      await expect(
        phone.port.request(method as never, params as never),
        method,
      ).rejects.toMatchObject({ code: 'forbidden' })
    }
    // Its own session's go on to their hosts, which this test has none of.
    await expect(
      phone.port.request('terminals.activity' as never, { sessionId: mine.id } as never),
    ).rejects.not.toMatchObject({ code: 'forbidden' })
    phone.close()
  })
})
