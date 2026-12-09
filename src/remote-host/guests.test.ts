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
import { generateKeyPair, type KeyPair } from '@shared/remote/noise'
import { pairWithAccountHost } from '@shared/remote/pair-account'
import { parsePairingLink, type PairingState } from '@shared/remote/pairing'
import type { RelayDeviceAccount } from '@shared/remote/relay'
import { startTestHost, type TestHost } from '../agent-host/testing/harness'
import { ActivityLog } from './activity'
import { DeviceStore } from './devices'
import { DiscoveryRequests } from './discovery'
import { PairingCodes } from './pairing'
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
    if (account) server.accept(hostEnd, 'relay', null, account)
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
          server.accept(hostEnd, 'relay', null, account)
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

  /** Opens a pairing code, as a guest's when `guest` is given; pairs `key` with it. */
  const pairWithCode = async (key: KeyPair, guest: DeviceGuest | null, codeId = 1) => {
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
      hello: PHONE,
    })
    await expect.poll(() => heard.get(codeId)!.at(-1)!.state).toBe('confirm')
    pairing.answer(codeId, { add: true, name: 'Lab phone' })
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
    expect(mine.guest).toEqual({ id: LABMATE.id, name: 'labmate' })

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
