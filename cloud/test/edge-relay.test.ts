import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountApi, DESKTOP_CLIENT } from '@shared/account-api'
import { MOBILE_CLIENT } from '@shared/huli-cloud'
import {
  connectSocketPath,
  encodeRelayBytes,
  hostProfile,
  importRelayKey,
  newRelaySeed,
  relayHostId,
  relaySocketUrl,
  RELAY_CLOSE,
} from '@shared/remote/relay'
import { dialRelay } from '@shared/remote/relay-device'
import { RelayHost } from '@shared/remote/relay-host'
import { REGION_LIST_CONTEXT, verifyRegionList } from '@shared/remote/relay-regions'
import { loadConfig, type EdgeConfig } from '../src/config'
import { makeEdgeServer } from '../src/edge'
import { makeEdgeApi, type EdgeSnapshot } from '../src/edge-api'
import { EdgeMirror } from '../src/edge-mirror'
import { loadRelayTokenKey } from '../src/relay-tokens'
import {
  base32Decode,
  hashPassword,
  hotp,
  newTotpSecret,
  pkceChallenge,
  randomToken,
  sha256Hex,
  TOTP_PERIOD_S,
} from '../src/secrets'
import { makeServer, type ServerParts } from '../src/server'
import { makeMember, makeOwner, signInSteps } from './accounts'

const loopback = '127.0.0.1'
const secret = randomToken()
const auth = (token: string) => ({ authorization: `Bearer ${token}` })
const origin = (server: Server) => `http://${loopback}:${(server.address() as AddressInfo).port}`
const listen = (server: Server, port = 0) =>
  new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, loopback, resolve)
  })
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()))

async function signedList(url: string, serial = 1): Promise<string> {
  const key = await importRelayKey(await newRelaySeed())
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      serial,
      issuedAt: Date.now(),
      regions: [{ id: 'hk', url, name: 'Hong Kong', country: 'HK', state: 'active' }],
    }),
  ).toString('base64url')
  const signature = await key.sign(new TextEncoder().encode(REGION_LIST_CONTEXT + payload))
  const list = { key: 'test', payload, signature: encodeRelayBytes(signature) }
  const verified = await verifyRegionList(list, url, { test: encodeRelayBytes(key.publicKey) })
  expect(verified?.regions[0]?.id).toBe('hk')
  return JSON.stringify(list)
}

async function login(base: string, password: string, totp: string) {
  const redirectUri = 'http://127.0.0.1:5555/callback'
  const verifier = randomToken(48)
  const url = new URL('/signin/app/', base)
  url.search = new URLSearchParams({
    client_id: DESKTOP_CLIENT,
    redirect_uri: redirectUri,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: 'S256',
    state: 'test',
  }).toString()
  const html = await (await fetch(url)).text()
  const ticket = /name="ticket" value="([^"]+)"/.exec(html)![1]!
  const answer = await signInSteps(
    (fields) =>
      fetch(base + '/signin/app/', {
        method: 'POST',
        body: new URLSearchParams(fields),
        redirect: 'manual',
      }),
    { ticket, password, action: 'allow' },
    hotp(base32Decode(totp), Math.floor(Date.now() / 1000 / TOTP_PERIOD_S)),
  )
  expect(answer.status).toBe(302)
  const code = new URL(answer.headers.get('location')!).searchParams.get('code')!
  return new AccountApi(base, fetch).exchangeCode({ code, redirectUri, verifier })
}

function closed(socket: WebSocket) {
  return new Promise<number>((resolve) => {
    socket.addEventListener('close', (event) => resolve(event.code), { once: true })
  })
}

async function exchange(pair: { device: WebSocket; host: WebSocket }) {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  for (const [from, to] of [
    [pair.device, pair.host],
    [pair.host, pair.device],
  ] as const) {
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) },
      key,
      new TextEncoder().encode('through the edge'),
    )
    const received = new Promise<ArrayBuffer>((resolve) => {
      to.addEventListener('message', (event) => resolve(event.data), { once: true })
    })
    from.send(ciphertext)
    expect(new Uint8Array(await received)).toEqual(new Uint8Array(ciphertext))
  }
}

it('requires explicit private endpoints and strong bearer tokens, without reading edge files', () => {
  const env = { HULI_ORIGIN: 'https://hk.example', HULI_EDGE_SECRET: secret }
  expect(loadConfig({ ...env, HULI_DATA_DIR: 'unused' })).not.toHaveProperty('edgeListen')
  const primary = { ...env, HULI_DATA_DIR: 'unused', HULI_EDGE_LISTEN: '100.110.64.99:3011' }
  expect(loadConfig(primary)).toMatchObject({ edgeListen: { host: '100.110.64.99', port: 3011 } })
  for (const address of ['0.0.0.0:3011', '[::]:3011', '8.8.8.8:3011', 'example.org:3011']) {
    expect(() => loadConfig({ ...primary, HULI_EDGE_LISTEN: address })).toThrow(/LISTEN/)
  }
  const edge = { ...env, HULI_EDGE_PRIMARY: 'http://100.110.64.99:3011' }
  for (const config of [primary, edge]) {
    for (const key of ['', 'x'.repeat(31)]) {
      expect(() => loadConfig({ ...config, HULI_EDGE_SECRET: key })).toThrow(/SECRET/)
    }
  }
  expect(() => loadConfig({ ...edge, HULI_EDGE_PRIMARY: 'http://example.org' })).toThrow(/PRIMARY/)
  expect(() => loadConfig({ ...edge, HULI_EDGE_POLL_MS: '0' })).toThrow(/POLL/)
  for (const value of ['0', '-1', '1.5', 'NaN', 'Infinity', '9007199254740992']) {
    expect(() => loadConfig({ ...edge, HULI_EDGE_MAX_STALE_MS: value })).toThrow(/MAX_STALE/)
  }
  expect(loadConfig({ ...edge, HULI_EDGE_MAX_STALE_MS: '50' })).toMatchObject({ maxStaleMs: 50 })
  const loaded = loadConfig({ ...edge, HULI_REGIONS_FILE: 'missing', APNS_KEY_FILE: 'missing' })
  expect(loaded).toMatchObject({
    primary: edge.HULI_EDGE_PRIMARY,
    pollMs: 5000,
    maxStaleMs: 15 * 60_000,
  })
  expect(loaded).not.toHaveProperty('dataDir')
  expect(loaded).not.toHaveProperty('apns')
})

describe('a primary and a regional edge on loopback', () => {
  let cloud: ServerParts
  let sync: Server
  let base: string
  let dir: string
  let config: EdgeConfig
  let regions: string
  let edge: ReturnType<typeof makeEdgeServer> | undefined
  let lines: string[]
  const hosts: RelayHost[] = []
  const sockets: WebSocket[] = []
  const log = (line: string) => lines.push(line)

  beforeEach(async () => {
    lines = []
    const probe = createServer()
    await listen(probe)
    const url = origin(probe)
    const port = (probe.address() as AddressInfo).port
    regions = await signedList(url)
    dir = mkdtempSync(path.join(tmpdir(), 'huli-edge-'))
    cloud = makeServer(
      {
        origin: 'http://127.0.0.1',
        dataDir: dir,
        trustProxy: false,
        regions,
        edgeListen: { host: loopback, port: 0, secret },
      },
      null,
      { adminSocket: null, log },
    )
    await listen(cloud.server)
    base = origin(cloud.server)
    sync = cloud.edgeServer!
    config = {
      origin: url,
      host: loopback,
      port,
      webOrigin: null,
      trustProxy: false,
      primary: origin(sync),
      secret,
      pollMs: 45,
      maxStaleMs: 15 * 60_000,
    }
    await close(probe)
  })

  afterEach(async () => {
    for (const host of hosts.splice(0)) host.stop()
    for (const socket of sockets.splice(0)) socket.close()
    if (edge) {
      edge.close()
      await close(edge.server)
      edge = undefined
    }
    await close(cloud.server)
    rmSync(dir, { recursive: true, force: true })
  })

  const snapshot = async () =>
    (await (
      await fetch(config.primary + '/_edge/snapshot', {
        headers: auth(secret),
      })
    ).json()) as EdgeSnapshot
  const health = () => fetch(config.origin + '/healthz')
  async function start(ready = true, now = Date.now) {
    edge = makeEdgeServer(config, log, now)
    await listen(edge.server, config.port)
    if (ready) await expect.poll(async () => (await health()).status).toBe(200)
  }

  async function connectHost(token: string) {
    const key = await importRelayKey(await newRelaySeed())
    const id = await relayHostId(key.publicKey)
    const accepted: WebSocket[] = []
    const openSocket = (url: string) => new WebSocket(url)
    const host = new RelayHost({
      main: config.origin,
      id,
      key,
      openSocket,
      fetchInfo: async (url) => (await fetch(url)).json(),
      profile: () => hostProfile(key.publicKey, 'Studio', 'win32'),
      accepted: (socket) => {
        socket.binaryType = 'arraybuffer'
        accepted.push(socket)
        sockets.push(socket)
      },
      changed: () => {},
      log,
    })
    hosts.push(host)
    host.setToken(token)
    host.start()
    await expect.poll(() => host.status[0]?.connection.state).toBe('connected')
    const dial = (token: string, role?: 'data') =>
      dialRelay({ relays: [config.origin], id, token, role, openSocket, timeoutMs: 5000 })
    async function join(token: string, role?: 'data') {
      const before = accepted.length
      const result = await dial(token, role)
      if (result.kind !== 'joined') throw new Error(result.kind)
      sockets.push(result.socket)
      result.socket.binaryType = 'arraybuffer'
      await expect.poll(() => accepted.length).toBe(before + 1)
      return { device: result.socket, host: accepted[before]! }
    }
    return { host, id, dial, join }
  }

  it('keeps the sync routes off both public ports and all account and push routes off the edge', async () => {
    await start()
    for (const [method, route] of [
      ['GET', '/_edge/snapshot'],
      ['POST', '/_edge/registry'],
    ]) {
      for (const headers of [undefined, auth(randomToken())]) {
        expect((await fetch(config.primary + route, { method, headers })).status).toBe(401)
      }
      for (const origin of [base, config.origin]) {
        expect((await fetch(origin + route, { method, headers: auth(secret) })).status).toBe(404)
      }
    }
    for (const route of ['/', '/signin/app/', '/account/admin/', '/device', '/api/v1/me']) {
      expect((await fetch(config.origin + route)).status).toBe(404)
    }
    for (const route of ['/web/login', '/api/oauth/token', '/api/v1/relay/token', '/v1/push']) {
      expect((await fetch(config.origin + route, { method: 'POST' })).status).toBe(404)
    }
    expect(await (await health()).json()).toEqual({
      ok: true,
      mode: 'edge',
      region: 'hk',
      syncedAt: expect.any(Number),
      lastSyncAgeMs: expect.any(Number),
      consecutiveFailures: 0,
      snapshotSerial: 1,
      stale: false,
    })
    expect(await (await fetch(config.origin + '/v1')).json()).toMatchObject({
      regions: [{ id: 'hk', url: config.origin }],
    })
    const response = await fetch(config.origin + '/v1/regions')
    expect(await response.text()).toBe(regions)
    expect(response.headers.get('etag')).toBe(
      (await fetch(base + '/v1/regions')).headers.get('etag'),
    )
    expect(await (await fetch(base + '/healthz')).text()).toBe('ok')
  })

  it('projects only relay fields and rejects registrations with a phone family or the wrong key', async () => {
    const store = cloud.store
    const owner = makeOwner(store, {
      password: await hashPassword(randomToken()),
      totp: newTotpSecret(),
      recovery: [sha256Hex(randomToken())],
      totpLastStep: -1,
    })
    const guest = makeMember(store, 'guest')
    const desktop = store.issue(owner.id, DESKTOP_CLIENT, null)!
    const phone = store.issue(guest.id, MOBILE_CLIENT, null)!
    const family = store.checkAccess(desktop.access_token)!
    const mobile = store.checkAccess(phone.access_token)!
    const key = await importRelayKey(await newRelaySeed())
    const id = await relayHostId(key.publicKey)
    const signKey = encodeRelayBytes(key.publicKey)
    const register = async (family: string, signKey: string) =>
      (
        await fetch(config.primary + '/_edge/registry', {
          method: 'POST',
          headers: auth(secret),
          body: JSON.stringify({ action: 'register', id, family, signKey }),
        })
      ).json()
    expect(await register(mobile.id, signKey)).toEqual({ ok: false })
    expect(await register(family.id, randomToken())).toEqual({ ok: false })
    expect(store.computer(id)).toBeNull()
    expect(await register(family.id, signKey)).toEqual({ ok: true })
    expect(store.shareComputer(id, owner.id, guest.username).ok).toBe(true)
    const data = await snapshot()
    expect(data).toEqual({
      relayTokenKey: expect.stringMatching(/^[\w-]{43}$/),
      accounts: [
        { id: owner.id, username: owner.username, disabled: false },
        { id: guest.id, username: guest.username, disabled: false },
      ],
      families: [
        { id: family.id, account: owner.id, clientId: DESKTOP_CLIENT },
        { id: mobile.id, account: guest.id, clientId: MOBILE_CLIENT },
      ],
      accessTokens: [
        { hash: sha256Hex(desktop.access_token), family: family.id, expiresAt: expect.any(Number) },
        { hash: sha256Hex(phone.access_token), family: mobile.id, expiresAt: expect.any(Number) },
      ],
      computers: [{ id, account: owner.id, family: family.id, signKey }],
      shares: { [id]: [guest.id] },
      demoAccounts: ['kite-demo'],
      regions,
    })
    for (const value of [
      secret,
      owner.password,
      owner.totp,
      ...owner.recovery,
      family.refresh,
      desktop.access_token,
      desktop.refresh_token,
      phone.access_token,
      phone.refresh_token,
    ]) {
      expect(JSON.stringify(data)).not.toContain(value)
    }
    store.setDisabled(guest.id, true)
    const disabled = await snapshot()
    expect(disabled.accounts[1]?.disabled).toBe(true)
    expect(disabled.families).toHaveLength(1)
    expect(disabled.shares).toEqual({})
  })

  it('relays ciphertext on both lanes after primary sign-in and enforces unsharing and logout', async () => {
    const store = cloud.store
    const password = randomToken()
    const totp = newTotpSecret()
    const owner = makeOwner(store, {
      password: await hashPassword(password),
      totp,
      recovery: [],
      totpLastStep: -1,
    })
    const api = new AccountApi(base, fetch)
    const loginTokens = await login(base, password, totp)
    const { token } = await api.relayToken(loginTokens.accessToken)
    expect(token).toMatch(/^hr1\./)
    const device = store.issue(owner.id, DESKTOP_CLIENT, null)!
    const guest = makeMember(store, 'guest')
    const visitor = store.issue(guest.id, DESKTOP_CLIENT, null)!.access_token
    await start()
    const pc = await connectHost(token)
    const control = await pc.join(device.access_token)
    const lane = await pc.join((await api.relayToken(device.access_token)).token, 'data')
    await Promise.all([exchange(control), exchange(lane)])
    await expect.poll(() => store.computer(pc.id)?.name).toBe('Studio')
    expect(store.computer(pc.id)?.family).toBe(store.checkAccess(loginTokens.accessToken)?.id)
    expect((await pc.dial(visitor)).kind).toBe('forbidden')
    expect(store.shareComputer(pc.id, owner.id, guest.username).ok).toBe(true)
    const visible = async () =>
      (await fetch(config.origin + '/v1/hosts', { headers: auth(visitor) })).json()
    await expect
      .poll(visible)
      .toMatchObject({ hosts: [{ id: pc.id, name: 'Studio', sharedBy: 'owner' }] })
    const guestControl = await pc.join(visitor)
    await exchange(guestControl)
    expect((await pc.dial(visitor, 'data')).kind).toBe('forbidden')
    const revoked = closed(guestControl.device)
    expect(store.unshareComputer(pc.id, owner.id, guest.id)).toBe(true)
    expect(await revoked).toBe(RELAY_CLOSE.forbidden)
    await exchange(control)
    const kicked = [closed(control.device), closed(lane.device)]
    await api.revoke(DESKTOP_CLIENT, device.refresh_token)
    expect(await Promise.all(kicked)).toEqual([RELAY_CLOSE.unauthorized, RELAY_CLOSE.unauthorized])
    const seen = store.computer(pc.id)!.lastSeen
    pc.host.stop()
    await expect.poll(() => store.computer(pc.id)!.lastSeen).toBeGreaterThan(seen)
  })

  it('starts unready, serves through an outage and applies a disable on recovery', async () => {
    const port = (sync.address() as AddressInfo).port
    await close(sync)
    await start(false)
    expect((await health()).status).toBe(503)
    expect(await (await health()).json()).toMatchObject({
      ok: false,
      syncedAt: null,
      lastSyncAgeMs: null,
      snapshotSerial: null,
      stale: true,
    })
    const demo = makeMember(cloud.store, 'kite-demo')
    const access = cloud.store.issue(demo.id, DESKTOP_CLIENT, null)!.access_token
    await listen(sync, port)
    await expect.poll(async () => (await health()).status).toBe(200)
    const pc = await connectHost(access)
    const control = await pc.join(access)
    expect((await pc.dial(access, 'data')).kind).toBe('forbidden')
    await expect.poll(() => cloud.store.computer(pc.id)?.name).toBe('Studio')
    await close(sync)
    await expect
      .poll(() => lines.filter((line) => line.includes('keeping last snapshot')).length)
      .toBeGreaterThan(1)
    const last = (await (await health()).json()) as { syncedAt: number }
    expect(last).toMatchObject({ ok: true, region: 'hk', stale: false })
    cloud.store.setDisabled(demo.id, true)
    await exchange(control)
    const second = await pc.join(access)
    await exchange(second)
    expect(await (await health()).json()).toMatchObject({ ok: true, syncedAt: last.syncedAt })
    const kicked = closed(control.device)
    await listen(sync, port)
    expect(await kicked).toBe(RELAY_CLOSE.unauthorized)
    expect(lines.join('\n')).not.toContain(secret)
  })

  it('stops granting access only past the stale limit and resumes on the first good poll', async () => {
    const owner = makeOwner(cloud.store)
    const access = cloud.store.issue(owner.id, DESKTOP_CLIENT, null)!.access_token
    const port = (sync.address() as AddressInfo).port
    const initial = Date.now()
    let now = initial
    config.maxStaleMs = 100
    await start(true, () => now)
    const pc = await connectHost(access)
    const control = await pc.join(access)
    await close(sync)
    await expect.poll(() => lines.some((s) => s.includes('keeping last snapshot'))).toBe(true)
    now += config.maxStaleMs
    const warm = await health()
    expect(warm.status).toBe(200)
    expect(await warm.json()).toMatchObject({
      ok: true,
      stale: false,
      lastSyncAgeMs: 100,
      syncedAt: initial,
    })
    await exchange(control)
    await exchange(await pc.join(access))

    // A device can finish its upgrade before the deadline and present the token afterwards.
    const url = relaySocketUrl(config.origin, connectSocketPath(pc.id))
    const pending = new WebSocket(url)
    sockets.push(pending)
    await new Promise<void>((resolve, reject) => {
      pending.onopen = () => resolve()
      pending.onerror = reject
    })
    now++
    const stale = await health()
    expect(stale.status).toBe(503)
    const body = (await stale.json()) as { consecutiveFailures: number }
    expect(body).toMatchObject({
      ok: false,
      stale: true,
      lastSyncAgeMs: 101,
      syncedAt: initial,
      snapshotSerial: 1,
    })
    expect(body.consecutiveFailures).toBeGreaterThan(0)
    const refused = closed(pending)
    pending.send(JSON.stringify({ type: 'connect', token: access }))
    expect(await refused).toBe(RELAY_CLOSE.offline)
    const hosts = () => fetch(config.origin + '/v1/hosts', { headers: auth(access) })
    expect((await hosts()).status).toBe(503)
    const { WebSocket: Ws } = await import('ws')
    const blocked = new Ws(url)
    await expect(
      new Promise<number>((resolve, reject) => {
        blocked.on('unexpected-response', (_, response) => {
          response.resume()
          resolve(response.statusCode ?? 0)
        })
        blocked.on('open', () => {
          blocked.close()
          resolve(101)
        })
        blocked.on('error', reject)
      }),
    ).resolves.toBe(503)
    await exchange(control)

    await listen(sync, port)
    await expect.poll(async () => (await health()).status).toBe(200)
    expect(await (await health()).json()).toMatchObject({
      ok: true,
      syncedAt: now,
      lastSyncAgeMs: 0,
      consecutiveFailures: 0,
      stale: false,
    })
    expect((await hosts()).status).toBe(200)
    await exchange(await pc.join(access))
  })

  it('replays offline registration and refreshes the signed list without disturbing either lane', async () => {
    const owner = makeOwner(cloud.store)
    const access = cloud.store.issue(owner.id, DESKTOP_CLIENT, null)!.access_token
    await start()
    const etag = (await fetch(config.origin + '/v1/regions')).headers.get('etag')!
    const port = (sync.address() as AddressInfo).port
    await close(sync)
    const pc = await connectHost(access)
    const control = await pc.join(access)
    const lane = await pc.join(access, 'data')
    await expect.poll(() => lines.some((line) => line.includes('registry unavailable'))).toBe(true)
    expect(cloud.store.computer(pc.id)).toBeNull()
    await Promise.all([exchange(control), exchange(lane)])

    const updated = await signedList(config.origin, 2)
    const restarted = makeEdgeApi(cloud.store, secret, loadRelayTokenKey(dir), [], updated)
    await listen(restarted, port)
    try {
      await expect.poll(() => cloud.store.computer(pc.id)?.name).toBe('Studio')
      const list = await fetch(config.origin + '/v1/regions', {
        headers: { 'if-none-match': etag },
      })
      expect(list.status).toBe(200)
      expect(list.headers.get('etag')).not.toBe(etag)
      expect(await list.text()).toBe(updated)
      expect(await (await health()).json()).toMatchObject({ snapshotSerial: 2 })
      await Promise.all([exchange(control), exchange(lane)])
    } finally {
      await close(restarted)
    }
  })

  it('serializes a replacement sign-in behind an in-flight registration and coalesces pings', async () => {
    const owner = makeOwner(cloud.store)
    const signIn = () => cloud.store.issue(owner.id, DESKTOP_CLIENT, null)!.access_token
    const first = signIn()
    const second = signIn()
    const events: string[] = []
    const pending = Promise.withResolvers<boolean>()
    const mirror = new EdgeMirror(
      await snapshot(),
      async (event) => {
        events.push(`${event.action}:${event.family}`)
        return pending.promise
      },
      log,
    )
    const a = mirror.tokens.check(first)!.family
    const b = mirror.tokens.check(second)!.family
    expect(mirror.register('pc', a, 'key')).toBe(true)
    mirror.seen('pc', false)
    expect(mirror.register('pc', b, 'key')).toBe(true)
    for (let i = 0; i < 50; i++) mirror.seen('pc', false)
    expect(mirror.owner('pc')?.family).toBe(b)
    expect(events).toEqual([`register:${a}`])
    pending.resolve(true)
    await expect.poll(() => events).toEqual([`register:${a}`, `register:${b}`, `seen:${b}`])
  })

  it('preserves a local registration across an older poll and discards malformed snapshots atomically', async () => {
    const owner = makeOwner(cloud.store)
    const desktop = cloud.store.issue(owner.id, DESKTOP_CLIENT, null)!
    const phone = cloud.store.issue(owner.id, MOBILE_CLIENT, null)!
    const data = await snapshot()
    const mirror = new EdgeMirror(data, async () => true, log)
    const before = mirror.revision
    const family = mirror.tokens.check(desktop.access_token)!.family
    expect(mirror.register('pc', mirror.tokens.check(phone.access_token)!.family, 'key')).toBe(
      false,
    )
    expect(mirror.register('pc', family, 'key')).toBe(true)
    expect(mirror.owner('pc')?.account).toBe(owner.id)
    await expect.poll(() => mirror.revision).toBeGreaterThan(before)
    mirror.refresh(data, before)
    expect(mirror.owner('pc')?.family).toBe(family)
    expect(() =>
      mirror.refresh({ ...data, families: [], relayTokenKey: '' }, mirror.revision),
    ).toThrow()
    expect(mirror.tokens.check(desktop.access_token)?.family).toBe(family)
    mirror.refresh(data, mirror.revision)
    expect(mirror.owner('pc')).toBeNull()
  })
})
