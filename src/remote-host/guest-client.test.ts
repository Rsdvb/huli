// Huli: a computer shared with somebody's Kite Cloud account, as their own Kite sees it, end to end
// over the test relay (tools/huli/README.md, Guests on the owner's computer). Kettu's clients fold
// away a computer of another account than the one they are signed in to, which a guest's always is:
// it has to stay on their list, connected, and one folded away before has to come back.

import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DeviceGuest } from '@shared/remote/device'
import { FakeRelays } from '@shared/remote/fake-relay'
import type { HostPairingState } from '@shared/remote/hosts'
import { generateKeyPair } from '@shared/remote/noise'
import { hostProfile, importRelayKey, newRelaySeed, relayHostId } from '@shared/remote/relay'
import { RelayHost } from '@shared/remote/relay-host'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import { ActivityLog } from './activity'
import { HostClient } from './client'
import { DeviceStore } from './devices'
import { DiscoveryRequests } from './discovery'
import { HostStore } from './hosts'
import { PairingCodes } from './pairing'
import { RemoteServer } from './server'
import { memoryPorts } from './testing/memory'

const MAIN = 'https://relay.test'
const OWNER = 'owner-account'
const FRIEND = { id: 'friend-account', name: 'friend' }
const POLL = { timeout: 15_000 }

const log = (): void => {}
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kite-guest-client-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** The owner's computer, shared with the friend's account, and the friend's own Kite. */
async function setup() {
  const relays = new FakeRelays()
  relays.accounts.set('owner-token', OWNER)
  relays.accounts.set('friend-token', FRIEND.id)
  const relayKey = await importRelayKey(await newRelaySeed())
  const relayId = await relayHostId(relayKey.publicKey)
  relays.relay(MAIN).shares.push({ host: relayId, account: FRIEND, owner: 'owner' })

  const dir = tempDir()
  const hostKey = await generateKeyPair()
  const devices = await DeviceStore.load(dir, log)
  let guests: DeviceGuest[] = [{ ...FRIEND }]
  // The owner's own devices may not find it, which a guest's may whatever they may.
  const server = new RemoteServer({
    staticKey: hostKey,
    devices,
    activity: await ActivityLog.load(dir, log),
    pairing: new PairingCodes({ hostKey: hostKey.publicKey, addresses: () => [], send: () => {} }),
    discovery: new DiscoveryRequests({ send: () => {} }),
    host: { name: 'Lab PC', platform: 'win32', version: '0.0.0-test' },
    uploads: path.join(dir, 'uploads'),
    openAgentPort: async () => memoryPorts()[0],
    admin: async () => ({ result: null }),
    account: () => OWNER,
    guests: () => guests,
    relay: () => ({ id: relayId, urls: [MAIN] }),
    relayId: () => relayId,
    changed: () => {},
    log,
  })
  const relay = new RelayHost({
    main: MAIN,
    id: relayId,
    key: relayKey,
    openSocket: relays.openSocket,
    fetchInfo: relays.fetchInfo,
    accepted: (socket, _relay, account) =>
      void webSocketTransport(socket, true).then((transport) =>
        server.accept(transport, 'official-relay', null, account ?? null),
      ),
    profile: () => hostProfile(hostKey.publicKey, 'Lab PC', 'win32'),
    changed: () => {},
    log,
  })
  relay.start()
  relay.setToken('owner-token')
  relay.profileChanged()
  cleanups.push(async () => {
    relay.stop()
    await server.stop('stopping')
  })

  const states: HostPairingState[] = []
  const hosts = await HostStore.load(tempDir(), log)
  const key = await generateKeyPair()
  /** The friend's Kite, launched: the same key and hosts each time. */
  const launch = (): HostClient => {
    const launched = new HostClient({
      key,
      hosts,
      client: { kind: 'desktop', version: '1.0.0', platform: 'Windows 11' },
      name: () => 'Friend PC',
      changed: () => {},
      pairing: (_, state) => states.push(state),
      log,
      account: () => FRIEND.id,
      relay: {
        main: MAIN,
        token: () => 'friend-token',
        openSocket: relays.openSocket,
        fetchJson: relays.fetchJson,
      },
      timeoutMs: 15_000,
    })
    cleanups.push(() => launched.stop())
    return launched
  }
  const client = launch()
  await expect.poll(() => relays.relay(MAIN).hosts.get(relayId)?.profile, POLL).toBeTruthy()

  /** Connects from the list, as 连接 does; the computer's id once it was added. */
  const connect = async (pairId: number): Promise<string> => {
    states.length = 0
    client.pairDiscovered(pairId, relayId, null, 'PC')
    await expect.poll(() => states.at(-1)?.state, POLL).toBe('compare')
    client.matchPairing(pairId, true)
    await expect.poll(() => states.at(-1)?.state, POLL).toBe('added')
    const added = states.at(-1)!
    if (added.state !== 'added') throw new Error('Not added')
    return added.host.id
  }
  const listed = async () => {
    const found = await client.discover(null)
    return found.state === 'ok' ? found.hosts.map(({ name, sharedBy }) => ({ name, sharedBy })) : []
  }
  return {
    server,
    devices,
    hosts,
    client,
    launch,
    /** How often a device asked the relay for the owner's computer. */
    dials: () => relays.relay(MAIN).deviceTokens.length,
    connect,
    listed,
    setGuests: (next: DeviceGuest[]) => {
      guests = next
      server.guestsChanged()
    },
  }
}

const SHARED = [{ name: 'Lab PC', sharedBy: 'owner' }]

describe('Huli: a computer shared with this account', { timeout: 60_000 }, () => {
  it('stays connected once added, though it is another account’s', async () => {
    const t = await setup()
    expect(await t.listed()).toEqual(SHARED)
    const id = await t.connect(1)
    expect(t.devices.list()[0]?.guest).toEqual(FRIEND)
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('online')
    // Not folded away as the owner's, now or when this computer's account is looked at again.
    expect(t.hosts.get(id)).toMatchObject({ account: null })
    t.client.accountChanged()
    expect(t.client.statusOf(id)?.connection.state).toBe('online')
    // Connected, it is no longer one to connect.
    expect(await t.listed()).toEqual([])
  })

  it('is offered again when an earlier version folded it away, and comes back', async () => {
    const t = await setup()
    const id = await t.connect(1)
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('online')
    // As a version up to 0.20261230.167 kept it: the owner's, and so left.
    t.hosts.update(id, { account: OWNER })
    t.client.accountChanged()
    expect(t.client.statusOf(id)?.connection).toMatchObject({
      state: 'stopped',
      reason: 'other_account',
    })
    expect(await t.listed()).toEqual(SHARED)
    expect(await t.connect(2)).toBe(id)
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('online')
    expect(t.devices.list()).toHaveLength(1)
  })

  it('comes back by itself on the next launch, and is let go where it is no guest’s', async () => {
    const t = await setup()
    const id = await t.connect(1)
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('online')
    t.client.stop()
    // As a version up to 0.20261230.167 kept it.
    t.hosts.update(id, { account: OWNER })
    const next = t.launch()
    next.start()
    await expect.poll(() => next.statusOf(id)?.connection.state, POLL).toBe('online')
    expect(t.hosts.get(id)).toMatchObject({ account: null })
    next.stop()

    // One whose owner no longer lets this account in is asked once, and then left alone.
    t.hosts.update(id, { account: OWNER })
    t.setGuests([])
    const last = t.launch()
    last.start()
    await expect.poll(() => t.hosts.get(id)?.otherAccount, POLL).toBe(FRIEND.id)
    expect(t.hosts.get(id)).toMatchObject({ account: OWNER })
    last.stop()
    const asked = t.dials()
    const after = t.launch()
    after.start()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(after.statusOf(id)?.connection).toMatchObject({
      state: 'stopped',
      reason: 'other_account',
    })
    expect(t.dials()).toBe(asked)
  })

  it('can be connected again after the owner took it back and shared it anew', async () => {
    const t = await setup()
    const id = await t.connect(1)
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('online')
    t.setGuests([])
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('stopped')
    t.setGuests([{ ...FRIEND }])
    expect(await t.listed()).toEqual(SHARED)
    await t.connect(2)
    await expect.poll(() => t.client.statusOf(id)?.connection.state, POLL).toBe('online')
  })
})
