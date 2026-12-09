// Huli: data lanes through the relay, a device's connection with `role: 'data'` (port tunnels, the
// file inbox, peer sync), driven by the clients' own code (RelayHost, dialRelay) over real
// WebSockets: who gets one, that it reaches the host it names and carries ciphertext alone, its
// slots, how it ends, and that the control pairs never wait for it.

import { mkdtempSync, rmSync } from 'node:fs'
import {
  connect,
  createServer as createNetServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MOBILE_CLIENT } from '@shared/huli-cloud'
import {
  MAX_DEVICE_CONNECTIONS,
  MAX_RELAY_MESSAGE,
  RELAY_CLOSE,
  RELAY_DATA_LANE_FEATURE,
  importRelayKey,
  newRelaySeed,
  parseRelayInfo,
  relayHostId,
} from '@shared/remote/relay'
import { dialRelay, type RelayDialResult } from '@shared/remote/relay-device'
import { RelayHost } from '@shared/remote/relay-host'
import type { RelayLimits } from '../src/relay'
import { makeServer, type ServerParts } from '../src/server'
import type { Account } from '../src/store'
import { makeMember, makeOwner } from './accounts'

const INFO = {
  kind: 'desktop' as const,
  name: 'Test PC',
  os: 'win32',
  arch: 'x64',
  version: '0.1.0',
}

interface Cloud {
  parts: ServerParts
  base: string
  port: number
  dir: string
  owner: Account
  lines: string[]
}

async function freePort(): Promise<number> {
  const probe = createNetServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function serve(limits: Partial<RelayLimits>): Promise<Cloud> {
  const dir = mkdtempSync(path.join(tmpdir(), 'huli-lane-'))
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const lines: string[] = []
  const parts = makeServer({ origin: base, dataDir: dir, trustProxy: false }, null, {
    log: (line) => lines.push(line),
    relayLimits: { tokenCheckMs: 200, ...limits },
  })
  const owner = makeOwner(parts.store)
  await new Promise<void>((resolve) => parts.server.listen(port, '127.0.0.1', resolve))
  return { parts, base, port, dir, owner, lines }
}

async function shut(cloud: Cloud): Promise<void> {
  cloud.parts.relay.close()
  cloud.parts.server.close()
  await wait(200)
  rmSync(cloud.dir, { recursive: true, force: true })
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function openSocket(url: string): WebSocket {
  const socket = new WebSocket(url)
  socket.binaryType = 'arraybuffer'
  return socket
}

/** A computer's sign-in to the account, or another client's. */
function signedIn(cloud: Cloud, account = cloud.owner, client = 'kettu-desktop'): string {
  return cloud.parts.store.issue(account.id, client, INFO)!.access_token
}

interface TestHost {
  host: RelayHost
  id: string
  accepted: WebSocket[]
}

async function startHost(cloud: Cloud, token: string): Promise<TestHost> {
  const key = await importRelayKey(await newRelaySeed())
  const id = await relayHostId(key.publicKey)
  const accepted: WebSocket[] = []
  const host = new RelayHost({
    main: cloud.base,
    id,
    key,
    openSocket,
    fetchInfo: async (url) => (await fetch(url)).json(),
    accepted: (socket) => {
      socket.binaryType = 'arraybuffer'
      accepted.push(socket)
    },
    changed: () => {},
    log: () => {},
    timings: { retryMs: 50, maxRetryMs: 200, refusedMs: 200 },
  })
  host.setToken(token)
  host.start()
  await expect.poll(() => host.status[0]?.connection.state).toBe('connected')
  return { host, id, accepted }
}

function dial(base: string, id: string, token: string, role?: 'data'): Promise<RelayDialResult> {
  return dialRelay({
    relays: [base],
    id,
    token,
    openSocket,
    timeoutMs: 5000,
    addressPin: null,
    ...(role ? { role } : {}),
  })
}

/** A joined pair: the device's socket and the host's accept socket for it. */
async function pair(
  cloud: Cloud,
  t: TestHost,
  token: string,
  role?: 'data',
): Promise<{ device: WebSocket; host: WebSocket }> {
  const before = t.accepted.length
  const result = await dial(cloud.base, t.id, token, role)
  if (result.kind !== 'joined') throw new Error(`not joined: ${JSON.stringify(result)}`)
  result.socket.binaryType = 'arraybuffer'
  await expect.poll(() => t.accepted.length).toBe(before + 1)
  return { device: result.socket, host: t.accepted[before]! }
}

function nextMessage(socket: WebSocket): Promise<unknown> {
  return new Promise((resolve) =>
    socket.addEventListener('message', (event) => resolve(event.data), { once: true }),
  )
}

function closed(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => {
    if (socket.readyState === socket.CLOSED) return resolve(-1)
    socket.addEventListener('close', (event) => resolve(event.code), { once: true })
  })
}

/** Bytes a socket received, counted as they come. */
function counter(socket: WebSocket): { bytes: number } {
  const count = { bytes: 0 }
  socket.addEventListener('message', (event) => {
    if (event.data instanceof ArrayBuffer) count.bytes += event.data.byteLength
  })
  return count
}

/** The round trip of a message across a pair, device to host and back. */
async function roundTrip(p: { device: WebSocket; host: WebSocket }): Promise<number> {
  const started = performance.now()
  const echo = (event: MessageEvent): void => {
    if (event.data instanceof ArrayBuffer && event.data.byteLength === 3) p.host.send(event.data)
  }
  p.host.addEventListener('message', echo)
  const back = new Promise<void>((resolve) => {
    const seen = (event: MessageEvent): void => {
      if (!(event.data instanceof ArrayBuffer) || event.data.byteLength !== 3) return
      p.device.removeEventListener('message', seen)
      resolve()
    }
    p.device.addEventListener('message', seen)
  })
  p.device.send(new Uint8Array([1, 2, 3]))
  await back
  p.host.removeEventListener('message', echo)
  return performance.now() - started
}

describe('Huli: data lanes through the relay', () => {
  let cloud: Cloud

  beforeAll(async () => {
    cloud = await serve({})
  })

  afterAll(() => shut(cloud))

  it('says it carries them', async () => {
    const info = parseRelayInfo(await (await fetch(`${cloud.base}/v1`)).json())
    expect(info?.features).toContain(RELAY_DATA_LANE_FEATURE)
  })

  it("admits a computer's sign-in of the host's account, and no one else", async () => {
    const t = await startHost(cloud, signedIn(cloud))
    try {
      const lane = await pair(cloud, t, signedIn(cloud), 'data')
      expect(cloud.parts.relay.counts().lanes).toBe(1)
      lane.device.close()
      await expect.poll(() => cloud.parts.relay.counts().lanes).toBe(0)

      // A token that is none, and one of another account.
      expect(await dial(cloud.base, t.id, 'hat.not-a-token', 'data')).toEqual({
        kind: 'forbidden',
      })
      const other = makeMember(cloud.parts.store, 'lane-other')
      expect(await dial(cloud.base, t.id, signedIn(cloud, other), 'data')).toEqual({
        kind: 'forbidden',
      })
      // A phone's or a browser's sign-in reaches the host, but gets no data lane.
      const phone = signedIn(cloud, cloud.owner, MOBILE_CLIENT)
      expect(await dial(cloud.base, t.id, phone, 'data')).toEqual({ kind: 'forbidden' })
      const control = await pair(cloud, t, phone)
      control.device.close()
      // A host that is not signed in.
      expect(await dial(cloud.base, 'a'.repeat(26), signedIn(cloud), 'data')).toEqual({
        kind: 'offline',
      })
      expect(cloud.parts.relay.counts().lanes).toBe(0)
      expect(t.accepted).toHaveLength(2)
    } finally {
      t.host.stop()
    }
  })

  it("gives a demo account's hosts no data lane, and their control pairs as before", async () => {
    const demo = makeMember(cloud.parts.store, 'kite-demo')
    const t = await startHost(cloud, signedIn(cloud, demo))
    try {
      expect(await dial(cloud.base, t.id, signedIn(cloud, demo), 'data')).toEqual({
        kind: 'forbidden',
      })
      expect(t.accepted).toHaveLength(0)
      expect(
        cloud.lines.some((line) => line.includes('data lane') && line.includes('refused')),
      ).toBe(true)
      const control = await pair(cloud, t, signedIn(cloud, demo))
      const atHost = nextMessage(control.host)
      control.device.send(new Uint8Array([9]))
      expect(new Uint8Array((await atHost) as ArrayBuffer)).toEqual(new Uint8Array([9]))
      control.device.close()
    } finally {
      t.host.stop()
    }
  })

  it('reaches the host it names, and passes binary messages alone, unchanged', async () => {
    const a = await startHost(cloud, signedIn(cloud))
    const b = await startHost(cloud, signedIn(cloud))
    try {
      const token = signedIn(cloud)
      const lane = await pair(cloud, a, token, 'data')
      expect(b.accepted).toHaveLength(0)
      const bytes = Uint8Array.from({ length: MAX_RELAY_MESSAGE }, (_, i) => (i * 13) & 0xff)
      const atHost = nextMessage(lane.host)
      lane.device.send(bytes)
      expect(new Uint8Array((await atHost) as ArrayBuffer)).toEqual(bytes)
      const atDevice = nextMessage(lane.device)
      lane.host.send(bytes.slice(0, 100))
      expect(new Uint8Array((await atDevice) as ArrayBuffer)).toEqual(bytes.slice(0, 100))
      const pong = nextMessage(lane.device)
      lane.device.send('ping')
      expect(await pong).toBe('pong')

      // Text other than ping ends both sides.
      const ended = closed(lane.host)
      lane.device.send('{"type":"lane.open"}')
      expect(await ended).toBe(RELAY_CLOSE.malformed)

      // A message past the limit too.
      const big = await pair(cloud, a, token, 'data')
      const bigEnded = closed(big.host)
      big.device.send(new Uint8Array(MAX_RELAY_MESSAGE + 1))
      expect(await bigEnded).toBe(RELAY_CLOSE.tooBig)
      await expect.poll(() => cloud.parts.relay.counts().lanes).toBe(0)
    } finally {
      a.host.stop()
      b.host.stop()
    }
  })

  it('takes no device slot of the host, nor do control pairs take its slots', async () => {
    const t = await startHost(cloud, signedIn(cloud))
    const control: WebSocket[] = []
    try {
      const token = signedIn(cloud)
      for (let i = 0; i < MAX_DEVICE_CONNECTIONS; i++) {
        control.push((await pair(cloud, t, token)).device)
      }
      expect(await dial(cloud.base, t.id, token)).toEqual({ kind: 'refused', reason: 'too_many' })
      const lane = await pair(cloud, t, token, 'data')
      expect(cloud.parts.relay.counts().lanes).toBe(1)
      lane.device.close()
    } finally {
      for (const socket of control) socket.close()
      t.host.stop()
    }
  })

  it("ends with its sign-in, its host's, and either side, and frees what it held", async () => {
    const hostToken = signedIn(cloud)
    const t = await startHost(cloud, hostToken)
    try {
      // Either side closing closes the other.
      const first = await pair(cloud, t, signedIn(cloud), 'data')
      const deviceEnded = closed(first.device)
      first.host.close()
      expect(await deviceEnded).toBe(1000)
      await expect.poll(() => cloud.parts.relay.counts().lanes).toBe(0)

      // The device's sign-in going ends its lane, the host side too.
      const deviceToken = signedIn(cloud)
      const second = await pair(cloud, t, deviceToken, 'data')
      const hostSide = closed(second.host)
      cloud.parts.store.revokeToken(deviceToken)
      expect(await closed(second.device)).toBe(RELAY_CLOSE.unauthorized)
      expect(await hostSide).toBe(RELAY_CLOSE.unauthorized)

      // The host's sign-in going ends every data lane to it, as its control socket.
      const third = await pair(cloud, t, signedIn(cloud), 'data')
      const thirdHost = closed(third.host)
      cloud.parts.store.revokeToken(hostToken)
      expect(await closed(third.device)).toBe(RELAY_CLOSE.unauthorized)
      expect(await thirdHost).toBe(RELAY_CLOSE.unauthorized)
      await expect.poll(() => cloud.parts.relay.counts().lanes).toBe(0)
      expect(cloud.parts.relay.counts().dataQueued).toBe(0)
      expect(cloud.lines.join('\n')).not.toMatch(/hat\.|hr1\./)
    } finally {
      t.host.stop()
    }
  })
})

describe('Huli: data lanes within their limits', () => {
  let cloud: Cloud

  beforeAll(async () => {
    cloud = await serve({
      maxDataLanes: 5,
      maxDataLanesPerAccount: 4,
      maxDataLanesPerHost: 3,
      maxDataLanesPerDevice: 2,
      maxSocketsPerAddress: 256,
      opensPerMinute: 1000,
    })
  })

  afterAll(() => shut(cloud))

  it('keeps to the slots of a sign-in, a host, an account and all, and frees them', async () => {
    const a = await startHost(cloud, signedIn(cloud))
    const b = await startHost(cloud, signedIn(cloud))
    const open: WebSocket[] = []
    try {
      const device = signedIn(cloud)
      open.push((await pair(cloud, a, device, 'data')).device)
      open.push((await pair(cloud, a, device, 'data')).device)
      // Two of one sign-in to one host: the one in use and one being left.
      expect(await dial(cloud.base, a.id, device, 'data')).toEqual({
        kind: 'refused',
        reason: 'too_many',
      })
      // Its control pairs are not held back for it.
      const control = await pair(cloud, a, device)
      open.push(control.device)
      // Three to one host.
      open.push((await pair(cloud, a, signedIn(cloud), 'data')).device)
      expect(await dial(cloud.base, a.id, signedIn(cloud), 'data')).toEqual({
        kind: 'refused',
        reason: 'too_many',
      })
      // Four of one account, to any of its hosts.
      open.push((await pair(cloud, b, device, 'data')).device)
      expect(await dial(cloud.base, b.id, signedIn(cloud), 'data')).toEqual({
        kind: 'refused',
        reason: 'too_many',
      })
      // Five in all: another account still has the one left.
      const other = makeMember(cloud.parts.store, 'lane-pal')
      const c = await startHost(cloud, signedIn(cloud, other))
      try {
        const theirs = signedIn(cloud, other)
        open.push((await pair(cloud, c, theirs, 'data')).device)
        expect(await dial(cloud.base, c.id, theirs, 'data')).toEqual({
          kind: 'refused',
          reason: 'too_many',
        })
        expect(cloud.parts.relay.counts().lanes).toBe(5)

        // A lane that ends frees its slot.
        open.shift()!.close()
        await expect.poll(() => cloud.parts.relay.counts().lanes).toBe(4)
        open.push((await pair(cloud, a, device, 'data')).device)
      } finally {
        c.host.stop()
      }
    } finally {
      for (const socket of open) socket.close()
      a.host.stop()
      b.host.stop()
    }
  })
})

describe('Huli: data lanes and the control pairs', () => {
  let cloud: Cloud

  beforeAll(async () => {
    cloud = await serve({ dataBytesPerSecond: 256 * 1024, dataBurst: 64 * 1024 })
  })

  afterAll(() => shut(cloud))

  it("keeps a data lane to its account's pace while a control pair goes at once", async () => {
    const t = await startHost(cloud, signedIn(cloud))
    try {
      const token = signedIn(cloud)
      const lane = await pair(cloud, t, token, 'data')
      const control = await pair(cloud, t, token)
      const laneIn = counter(lane.device)
      const controlIn = counter(control.device)
      const chunk = new Uint8Array(16 * 1024)
      // 4 MiB each way into the relay at once.
      for (let sent = 0; sent < 4 * 1024 * 1024; sent += chunk.length) {
        lane.host.send(chunk)
        control.host.send(chunk)
      }
      await expect.poll(() => controlIn.bytes, { timeout: 5000 }).toBe(4 * 1024 * 1024)
      // Meanwhile the data lane carried about its pace: its burst and a quarter MiB a second.
      expect(laneIn.bytes).toBeLessThan(2 * 1024 * 1024)
      expect(await roundTrip(control)).toBeLessThan(500)
      const before = laneIn.bytes
      await wait(600)
      expect(laneIn.bytes).toBeGreaterThan(before)
      expect(laneIn.bytes - before).toBeLessThan(600 * 1024)
      lane.device.close()
      control.device.close()
      await expect.poll(() => cloud.parts.relay.counts().lanes).toBe(0)
      expect(cloud.parts.relay.counts().dataQueued).toBe(0)
    } finally {
      t.host.stop()
    }
  }, 20_000)
})

describe('Huli: a data lane whose device stops reading', () => {
  let cloud: Cloud

  beforeAll(async () => {
    cloud = await serve({ dataBacklog: 128 * 1024, dataBytesPerSecond: 1024 * 1024 * 1024 })
  })

  afterAll(() => shut(cloud))

  /** A TCP proxy in front of the relay for a device, which can stop reading from the relay. */
  async function stallingProxy(): Promise<{
    url: string
    stall(on: boolean): void
    close(): Promise<void>
  }> {
    const links: Socket[] = []
    let stalled = false
    const server: Server = createNetServer((device) => {
      const relay = connect(cloud.port, '127.0.0.1')
      links.push(relay)
      if (stalled) relay.pause()
      device.pipe(relay)
      relay.pipe(device)
      relay.on('close', () => device.destroy())
      device.on('close', () => relay.destroy())
      relay.on('error', () => {})
      device.on('error', () => {})
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    return {
      url: `http://127.0.0.1:${port}`,
      stall: (on) => {
        stalled = on
        for (const link of links) {
          if (on) link.pause()
          else link.resume()
        }
      },
      close: async () => {
        for (const link of links) link.destroy()
        await new Promise((resolve) => server.close(resolve))
      },
    }
  }

  it('holds back the data lanes, never the control pair, and lets all go once it reads', async () => {
    const t = await startHost(cloud, signedIn(cloud))
    const proxy = await stallingProxy()
    try {
      const token = signedIn(cloud)
      const before = t.accepted.length
      const stalledDial = await dialRelay({
        relays: [proxy.url],
        id: t.id,
        token,
        openSocket,
        timeoutMs: 5000,
        addressPin: null,
        role: 'data',
      })
      if (stalledDial.kind !== 'joined') throw new Error(stalledDial.kind)
      await expect.poll(() => t.accepted.length).toBe(before + 1)
      const stalled = { device: stalledDial.socket, host: t.accepted[before]! }
      stalled.device.binaryType = 'arraybuffer'
      const stalledIn = counter(stalled.device)
      const other = await pair(cloud, t, signedIn(cloud), 'data')
      const control = await pair(cloud, t, token)
      const otherIn = counter(other.device)

      proxy.stall(true)
      const chunk = new Uint8Array(32 * 1024)
      // Far more than the kernel's buffers and the relay's backlogs hold.
      for (let sent = 0; sent < 48 * 1024 * 1024; sent += chunk.length) stalled.host.send(chunk)
      await expect
        .poll(() => cloud.parts.relay.counts().dataQueued, { timeout: 10_000 })
        .toBeGreaterThan(128 * 1024)

      // Another data lane waits while all data lanes' backlog is high.
      for (let sent = 0; sent < 2 * 1024 * 1024; sent += chunk.length) other.host.send(chunk)
      await wait(500)
      expect(otherIn.bytes).toBeLessThan(2 * 1024 * 1024)
      // The control pair does not.
      expect(await roundTrip(control)).toBeLessThan(500)

      proxy.stall(false)
      await expect.poll(() => otherIn.bytes, { timeout: 15_000 }).toBe(2 * 1024 * 1024)
      await expect.poll(() => stalledIn.bytes, { timeout: 30_000 }).toBe(48 * 1024 * 1024)
      await expect.poll(() => cloud.parts.relay.counts().dataQueued).toBe(0)
      for (const p of [stalled, other, control]) p.device.close()
    } finally {
      t.host.stop()
      await proxy.close()
    }
  }, 60_000)
})
