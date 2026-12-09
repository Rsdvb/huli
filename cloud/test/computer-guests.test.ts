// A computer shared with another account: only the computer's own account lists, adds and removes
// its guests; a guest's devices see it in their list and reach it on the relay for control
// connections alone, the host told which account each device is; removing the guest (or the
// computer changing hands) cuts its devices at once; and the push gateway reaches a guest's phone
// as the guest's only from a computer shared with it. Driven by the clients' own code over real
// sockets.

import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AccountApi, DESKTOP_CLIENT } from '@shared/account-api'
import { HuliCloudApi, MOBILE_CLIENT, type HuliClientInfo } from '@shared/huli-cloud'
import { pushRequestHeaders } from '@shared/remote/push'
import vectors from '@shared/remote/push-vectors.json'
import {
  hostProfile,
  importRelayKey,
  newRelaySeed,
  parseRelayHosts,
  RELAY_CLOSE,
  relayHostId,
  type RelayDeviceAccount,
  type RelayKey,
} from '@shared/remote/relay'
import { dialRelay } from '@shared/remote/relay-device'
import { RelayHost } from '@shared/remote/relay-host'
import { generateKeyPair } from '@shared/remote/noise'
import { randomToken } from '../src/secrets'
import { makeServer, type ServerParts } from '../src/server'
import { Store, type Account } from '../src/store'
import { makeMember, makeOwner } from './accounts'

const PC: HuliClientInfo = { kind: 'desktop', name: 'PC', os: 'win32', arch: 'x64', version: '1' }
const PHONE: HuliClientInfo = {
  kind: 'mobile',
  name: 'iPhone',
  os: 'iOS',
  arch: 'arm64',
  version: '1',
}

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'huli-guests-'))
  dirs.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

async function freePort(): Promise<number> {
  const probe = createNetServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

interface TestHost {
  id: string
  key: RelayKey
  host: RelayHost
  /** The access token it signed in with. */
  token: string
  /** The accounts the relay named for the devices it joined, in order. */
  accounts: (RelayDeviceAccount | undefined)[]
}

describe('computers shared with guests', () => {
  let parts: ServerParts
  let base: string
  let cloud: HuliCloudApi
  let owner: Account
  let guest: Account
  let stranger: Account
  const hosts: RelayHost[] = []
  const accepted: WebSocket[] = []

  beforeAll(async () => {
    const port = await freePort()
    base = `http://127.0.0.1:${port}`
    parts = makeServer(
      { origin: base, dataDir: tempDir(), trustProxy: false },
      { topic: 'com.example.huli', send: async () => ({ ok: true }) },
      { log: () => {}, relayLimits: { tokenCheckMs: 10 * 60_000 } },
    )
    owner = makeOwner(parts.store)
    guest = makeMember(parts.store, 'labmate')
    stranger = makeMember(parts.store, 'stranger')
    cloud = new HuliCloudApi(base, fetch)
    await new Promise<void>((resolve) => parts.server.listen(port, '127.0.0.1', resolve))
  })

  afterEach(() => {
    for (const socket of accepted.splice(0)) socket.close()
    for (const host of hosts.splice(0)) host.stop()
    for (const computer of parts.store.computers(owner.id)) {
      for (const g of parts.store.computerGuests(computer.id, owner.id)) {
        parts.store.unshareComputer(computer.id, owner.id, g.id)
      }
    }
  })

  afterAll(async () => {
    parts.relay.close()
    parts.server.close()
    // The sockets' last writes land before the data folder goes.
    for (let i = 0; i < 100 && parts.relay.counts().sockets > 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  })

  const issue = (account: Account, client: string, info: HuliClientInfo | null = null) =>
    parts.store.issue(account.id, client, info)!.access_token

  async function startHost(token: string, key?: RelayKey): Promise<TestHost> {
    const relayKey = key ?? (await importRelayKey(await newRelaySeed()))
    const id = await relayHostId(relayKey.publicKey)
    const channel = await generateKeyPair()
    const accounts: (RelayDeviceAccount | undefined)[] = []
    const host = new RelayHost({
      main: base,
      id,
      key: relayKey,
      openSocket: (url) => new WebSocket(url),
      fetchInfo: async (url) => (await fetch(url)).json(),
      accepted: (socket, _relay, account) => {
        accounts.push(account)
        accepted.push(socket)
      },
      // Not discoverable to the owner's own devices: a guest may still ask to be added.
      profile: () => hostProfile(channel.publicKey, 'Lab PC', 'win32', false),
      changed: () => {},
      log: () => {},
      timings: { retryMs: 50, maxRetryMs: 200, refusedMs: 200 },
    })
    host.setToken(token)
    host.start()
    hosts.push(host)
    return { id, key: relayKey, host, token, accounts }
  }

  const connected = (t: TestHost) => () => t.host.status[0]?.connection.state
  const dial = (id: string, token: string, role?: 'data') =>
    dialRelay({
      relays: [base],
      id,
      token,
      openSocket: (url) => new WebSocket(url),
      timeoutMs: 5000,
      ...(role ? { role } : {}),
    })
  const relayList = async (token: string) => {
    const answer = await fetch(`${base}/v1/hosts`, {
      headers: { authorization: `Bearer ${token}` },
    })
    return parseRelayHosts(await answer.json())?.map((h) => h.id) ?? []
  }

  it('lets only the computer’s own account list, add and remove its guests', async () => {
    const pc = await startHost(issue(owner, DESKTOP_CLIENT, PC))
    await expect.poll(connected(pc)).toBe('connected')
    const ownerToken = issue(owner, DESKTOP_CLIENT, PC)
    const guestToken = issue(guest, DESKTOP_CLIENT, PC)

    expect(await cloud.guests(ownerToken, pc.id)).toEqual([])
    const added = await cloud.addGuest(ownerToken, pc.id, 'labmate')
    expect(added).toMatchObject({ id: guest.id, username: 'labmate' })
    // Adding again keeps the one there was.
    expect(await cloud.addGuest(ownerToken, pc.id, 'LabMate')).toEqual(added)
    expect(await cloud.guests(ownerToken, pc.id)).toEqual([added])

    // No such account, the owner's own, an address or nothing: refused.
    for (const [name, code] of [
      ['nobody', 'no_account'],
      ['owner', 'own_account'],
      ['me@example.com', 'no_account'],
      ['', 'no_account'],
    ] as const) {
      await expect(cloud.addGuest(ownerToken, pc.id, name)).rejects.toMatchObject({ code })
    }
    // The guest, or anyone else, can neither see nor change the computer's guests.
    await expect(cloud.guests(guestToken, pc.id)).rejects.toMatchObject({ status: 404 })
    await expect(cloud.addGuest(guestToken, pc.id, 'stranger')).rejects.toMatchObject({
      status: 404,
    })
    expect(await cloud.removeGuest(guestToken, pc.id, guest.id)).toBe(false)
    expect(parts.store.sharedWith(pc.id, guest.id)).toBe(true)

    expect(await cloud.removeGuest(ownerToken, pc.id, guest.id)).toBe(true)
    expect(await cloud.removeGuest(ownerToken, pc.id, guest.id)).toBe(false)
    expect(parts.store.sharedWith(pc.id, guest.id)).toBe(false)
  })

  it('lists the shared computer to the guest alone, marked with who shares it', async () => {
    const pc = await startHost(issue(owner, DESKTOP_CLIENT, PC))
    await expect.poll(connected(pc)).toBe('connected')
    await expect
      .poll(
        async () => (await cloud.devices(issue(owner, MOBILE_CLIENT, PHONE))).computers[0]?.name,
      )
      .toBe('Lab PC')
    const guestPhone = issue(guest, MOBILE_CLIENT, PHONE)
    const strangerPhone = issue(stranger, MOBILE_CLIENT, PHONE)
    expect((await cloud.devices(guestPhone)).computers).toEqual([])

    await cloud.addGuest(issue(owner, DESKTOP_CLIENT, PC), pc.id, 'labmate')
    const [shared] = (await cloud.devices(guestPhone)).computers
    expect(shared).toMatchObject({
      id: pc.id,
      name: 'Lab PC',
      online: true,
      pairable: true,
      current: false,
      sharedBy: 'owner',
    })
    expect(await relayList(guestPhone)).toEqual([pc.id])
    const listed = await fetch(`${base}/v1/hosts`, {
      headers: { authorization: `Bearer ${guestPhone}` },
    })
    expect(parseRelayHosts(await listed.json())?.[0]?.sharedBy).toBe('owner')
    expect((await cloud.devices(strangerPhone)).computers).toEqual([])
    expect(await relayList(strangerPhone)).toEqual([])
    // The owner's own list is unmarked.
    const own = (await cloud.devices(issue(owner, MOBILE_CLIENT, PHONE))).computers
    expect(own.length).toBeGreaterThan(0)
    expect(own.every((c) => c.sharedBy === undefined)).toBe(true)
  })

  it('joins a guest’s device for control alone, naming its account to the host', async () => {
    const pc = await startHost(issue(owner, DESKTOP_CLIENT, PC))
    await expect.poll(connected(pc)).toBe('connected')
    const api = new AccountApi(base, fetch)
    const guestPhone = issue(guest, MOBILE_CLIENT, PHONE)
    const guestPc = issue(guest, DESKTOP_CLIENT, PC)
    expect((await dial(pc.id, guestPhone)).kind).toBe('forbidden')

    await cloud.addGuest(issue(owner, DESKTOP_CLIENT, PC), pc.id, 'labmate')
    for (const token of [guestPhone, (await api.relayToken(guestPhone)).token]) {
      const joined = await dial(pc.id, token)
      expect(joined.kind).toBe('joined')
    }
    // Port tunnels, the inbox and sync stay the owner's.
    expect((await dial(pc.id, guestPc, 'data')).kind).toBe('forbidden')
    // The stranger, shared nothing, stays out.
    expect((await dial(pc.id, issue(stranger, MOBILE_CLIENT, PHONE))).kind).toBe('forbidden')
    const ownJoined = await dial(pc.id, issue(owner, MOBILE_CLIENT, PHONE))
    expect(ownJoined.kind).toBe('joined')
    await expect.poll(() => pc.accounts.length).toBe(3)
    expect(pc.accounts).toEqual([
      { id: guest.id, name: 'labmate' },
      { id: guest.id, name: 'labmate' },
      { id: owner.id, name: 'owner' },
    ])
  })

  it('cuts a guest’s joined device the moment the computer is no longer shared', async () => {
    const pc = await startHost(issue(owner, DESKTOP_CLIENT, PC))
    await expect.poll(connected(pc)).toBe('connected')
    const ownerToken = issue(owner, DESKTOP_CLIENT, PC)
    await cloud.addGuest(ownerToken, pc.id, 'labmate')
    const joined = await dial(pc.id, issue(guest, MOBILE_CLIENT, PHONE))
    if (joined.kind !== 'joined') throw new Error(joined.kind)
    const ownJoined = await dial(pc.id, issue(owner, MOBILE_CLIENT, PHONE))
    if (ownJoined.kind !== 'joined') throw new Error(ownJoined.kind)
    let ownClosed = false
    ownJoined.socket.addEventListener('close', () => (ownClosed = true))
    const closed = new Promise<number>((resolve) =>
      joined.socket.addEventListener('close', (event) => resolve(event.code), { once: true }),
    )
    expect(await cloud.removeGuest(ownerToken, pc.id, guest.id)).toBe(true)
    expect(await closed).toBe(RELAY_CLOSE.forbidden)
    expect(ownClosed).toBe(false)
    expect((await dial(pc.id, issue(guest, MOBILE_CLIENT, PHONE))).kind).toBe('forbidden')
    ownJoined.socket.close()
  })

  it('keeps no guest of a computer that moved to another account', async () => {
    const first = await startHost(issue(owner, DESKTOP_CLIENT, PC))
    await expect.poll(connected(first)).toBe('connected')
    await cloud.addGuest(issue(owner, DESKTOP_CLIENT, PC), first.id, 'labmate')
    first.host.stop()
    const moved = await startHost(issue(stranger, DESKTOP_CLIENT, PC), first.key)
    await expect.poll(connected(moved)).toBe('connected')
    expect(parts.store.sharedWith(moved.id, guest.id)).toBe(false)
    expect((await dial(moved.id, issue(guest, MOBILE_CLIENT, PHONE))).kind).toBe('forbidden')
    expect((await cloud.devices(issue(guest, MOBILE_CLIENT, PHONE))).computers).toEqual([])
  })

  it('pushes to a guest’s phone as the guest’s, from a shared computer alone', async () => {
    const pc = await startHost(issue(owner, DESKTOP_CLIENT, PC))
    await expect.poll(connected(pc)).toBe('connected')
    const token = 'e5'.repeat(32)
    const push = async (accessToken: string, key: RelayKey, account?: string) => {
      const id = await relayHostId(key.publicKey)
      const body = JSON.stringify({
        time: Date.now(),
        token,
        environment: 'sandbox',
        push: { type: 'alert', sealed: vectors.sealed[0]!.envelope, collapse: randomToken(8) },
        ...(account ? { account } : {}),
      })
      const headers = await pushRequestHeaders(key, base, id, body, accessToken)
      return fetch(`${base}/v1/push`, { method: 'POST', headers, body })
    }
    // An unregistered computer of the owner's naming the guest: refused.
    const loose = await importRelayKey(await newRelaySeed())
    expect((await push(issue(owner, DESKTOP_CLIENT, PC), loose, guest.id)).status).toBe(401)
    expect(parts.store.pushAccount(`sandbox:${token}`)).toBeNull()

    // The registered computer, under its own sign-in, before and after it is shared.
    const signIn = pc.token
    expect((await push(signIn, pc.key, guest.id)).status).toBe(401)
    await cloud.addGuest(issue(owner, DESKTOP_CLIENT, PC), pc.id, 'labmate')
    expect((await push(signIn, pc.key, guest.id)).status).toBe(200)
    expect(parts.store.pushAccount(`sandbox:${token}`)).toBe(guest.id)
    // The guest's own computer still reaches its phone; the owner's, not as the owner's.
    const guestKey = await importRelayKey(await newRelaySeed())
    expect((await push(issue(guest, DESKTOP_CLIENT, PC), guestKey, undefined)).status).toBe(200)
    expect((await push(signIn, pc.key, undefined)).status).toBe(401)
  })
})

describe('the store’s shares', () => {
  it('outlive a restart and go with either account', () => {
    const dir = tempDir()
    const store = new Store(dir)
    const owner = makeOwner(store)
    const guest = makeMember(store, 'labmate')
    const family = store.issue(owner.id, DESKTOP_CLIENT, PC)!
    const familyId = store.checkAccess(family.access_token)!.id
    const id = 'a'.repeat(26)
    expect(store.registerComputer(id, familyId, 'k'.repeat(43))).not.toBeNull()
    expect(store.shareComputer(id, owner.id, 'labmate')).toMatchObject({ ok: true })
    expect(store.shareComputer(id, guest.id, 'owner')).toEqual({ ok: false, reason: 'computer' })

    const again = new Store(dir)
    expect(again.sharedWith(id, guest.id)).toBe(true)
    expect(again.sharedComputers(guest.id).map((s) => s.ownerName)).toEqual(['owner'])
    // A disabled guest reaches nothing; enabled again, it does.
    again.setDisabled(guest.id, true)
    expect(again.sharedWith(id, guest.id)).toBe(false)
    again.setDisabled(guest.id, false)
    expect(again.sharedWith(id, guest.id)).toBe(true)
    expect(again.removeAccount(guest.id)).toBe(true)
    expect(new Store(dir).computerGuests(id, owner.id)).toEqual([])
  })
})
