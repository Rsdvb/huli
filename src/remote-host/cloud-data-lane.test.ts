// Huli: the data lane end to end through Kite Cloud's relay, in one process: Huli Cloud as it is
// deployed (makeServer), the host's RemoteServer behind its RelayHost with the real port tunnel and
// inbox services, and another computer's HostClient with no direct path, so a port tunnel and a
// file sent to the inbox go through the relay alone. Also that a relay which does not say it
// carries data lanes gets none, so an older Kite Cloud hides them cleanly.
//
// E2E_CLOUD_BUNDLE=1 runs the same tunnel and inbox against the built bundle as its own process
// on 127.0.0.1, after `npx vite build -c vite.cloud.config.mts` (cloud/dist/huli-cloud.mjs).

import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { generateKeyPair } from '@shared/remote/noise'
import {
  RELAY_DATA_LANE_FEATURE,
  importRelayKey,
  newRelaySeed,
  parseRelayInfo,
  relayHostId,
} from '@shared/remote/relay'
import { RelayHost } from '@shared/remote/relay-host'
import type { MuxStream } from '@shared/remote/stream-mux'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import { DEFAULT_INBOX_MIN_FREE_BYTES, type RemoteInboxSettings } from '@shared/settings'
import { makeServer, type ServerParts } from '../../cloud/src/server'
import { Store, type Account } from '../../cloud/src/store'
import { ActivityLog } from './activity'
import { HostClient } from './client'
import { DataLaneRouter } from './data-lane'
import { DeviceStore } from './devices'
import { HostStore } from './hosts'
import { HostInboxService, sendFileToInbox } from './inbox'
import { PairingCodes } from './pairing'
import { RemoteServer } from './server'
import { UserForwardsService } from './user-forwards'

const INFO = { kind: 'desktop' as const, name: 'PC', os: 'win32', arch: 'x64', version: '0.1.0' }

let parts: ServerParts
let base: string
let dir: string
let owner: Account
const lines: string[] = []
const cleanups: (() => Promise<void> | void)[] = []

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'huli-cloud-lane-'))
  const probe = net.createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as net.AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  base = `http://127.0.0.1:${port}`
  parts = makeServer({ origin: base, dataDir: dir, trustProxy: false }, null, {
    log: (line) => lines.push(line),
  })
  owner = parts.store.setOwner({
    username: 'owner',
    email: 'me@example.com',
    name: 'Me',
    credentials: { password: 'scrypt$unused', totp: 'unused', totpLastStep: -1, recovery: [] },
  })
  await new Promise<void>((resolve) => parts.server.listen(port, '127.0.0.1', resolve))
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

afterAll(async () => {
  parts.relay.close()
  parts.server.close()
  await new Promise((resolve) => setTimeout(resolve, 200))
  rmSync(dir, { recursive: true, force: true })
})

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
let signedIn = (): string => parts.store.issue(owner.id, 'kettu-desktop', INFO)!.access_token

function openSocket(url: string): WebSocket {
  const socket = new WebSocket(url)
  socket.binaryType = 'arraybuffer'
  return socket
}

/** What the relay says it offers, as the desktop reads it. */
async function relayCarries(): Promise<boolean> {
  const info = parseRelayInfo(await (await fetch(`${base}/v1`)).json())
  return info?.features.includes(RELAY_DATA_LANE_FEATURE) === true
}

async function setup(carriesDataLanes: () => Promise<boolean>) {
  const work = mkdtempSync(path.join(os.tmpdir(), 'huli-cloud-lane-pair-'))
  cleanups.push(() => rmSync(work, { recursive: true, force: true }))
  const log = (level: string, message: string): void => void lines.push(`${level} ${message}`)
  const [devices, activity, hosts] = await Promise.all([
    DeviceStore.load(path.join(work, 'host'), log),
    ActivityLog.load(path.join(work, 'host'), log),
    HostStore.load(path.join(work, 'client'), log),
  ])
  const hostKey = await generateKeyPair()
  const deviceKey = await generateKeyPair()
  await devices.add({
    publicKey: b64(deviceKey.publicKey),
    name: 'Laptop',
    kind: 'desktop',
    platform: 'macOS',
    model: 'MacBook',
  })

  const router = new DataLaneRouter()
  const forwards = new UserForwardsService({ allowUserForwards: () => true, log })
  forwards.register(router)
  const inboxDir = path.join(work, 'inbox')
  await mkdir(inboxDir, { recursive: true })
  const inboxConfig: RemoteInboxSettings = {
    dir: inboxDir,
    requireConfirm: false,
    minFreeBytes: DEFAULT_INBOX_MIN_FREE_BYTES,
  }
  const inbox = new HostInboxService({
    getConfig: () => inboxConfig,
    checkDiskFreeBytes: async () => 10 * 1024 * 1024 * 1024,
    log,
  })
  inbox.register(router)

  const server = new RemoteServer({
    staticKey: hostKey,
    devices,
    activity,
    pairing: new PairingCodes({ hostKey: hostKey.publicKey, addresses: () => [], send: () => {} }),
    host: { name: 'Studio', platform: process.platform, version: '1.0.0-test' },
    uploads: path.join(work, 'uploads'),
    openAgentPort: async () => null,
    dataLaneRouter: router,
    changed: () => {},
    log,
  })
  const relayKey = await importRelayKey(await newRelaySeed())
  const relayId = await relayHostId(relayKey.publicKey)
  const relayHost = new RelayHost({
    id: relayId,
    key: relayKey,
    main: base,
    openSocket,
    fetchInfo: async (url) => (await fetch(url)).json(),
    accepted: (socket) => {
      void webSocketTransport(socket, true).then((transport) =>
        server.accept(transport, 'official-relay'),
      )
    },
    changed: () => {},
    log: () => {},
  })
  relayHost.setToken(signedIn())
  relayHost.start()
  await expect.poll(() => relayHost.status[0]?.connection.state).toBe('connected')

  const known = (await hosts.add({
    publicKey: b64(hostKey.publicKey),
    name: 'Studio',
    platform: process.platform,
    version: '1.0.0-test',
    addresses: [],
    relay: { id: relayId, urls: [base] },
    deviceName: 'Laptop',
  }))!
  const deviceToken = signedIn()
  const client = new HostClient({
    key: deviceKey,
    hosts,
    client: { kind: 'desktop', version: '1.0.0-test', platform: 'macOS' },
    name: () => 'Laptop',
    changed: () => {},
    pairing: () => {},
    log,
    networkCheckMs: null,
    relay: { main: base, token: () => deviceToken, openSocket, carriesDataLanes },
    connect: async () => {
      throw new Error('no direct path')
    },
  })
  cleanups.push(async () => {
    await client.stop()
    relayHost.stop()
    forwards.dropActive('stopping')
    await server.stop('stopping')
  })
  const openDataStream: Parameters<typeof sendFileToInbox>[0] = (id, target, meta, options) =>
    client.openDataStream(id, target, meta, options)
  return { client, server, known, inboxDir, work, openDataStream }
}

async function echoServer(): Promise<number> {
  const server = net.createServer((socket) => socket.pipe(socket))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  return (server.address() as net.AddressInfo).port
}

function readAll(stream: MuxStream, until: number): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  let total = 0
  return new Promise((resolve, reject) => {
    stream.onData((chunk) => {
      chunks.push(Buffer.from(chunk))
      total += chunk.length
      stream.consume(chunk.length)
      if (total >= until) resolve(Buffer.concat(chunks))
    })
    stream.onClose((error) => reject(error ?? new Error('closed early')))
  })
}

/** A port tunnel to the host's loopback echo server, then a file to its inbox, on one lane. */
async function tunnelAndInbox(env: Awaited<ReturnType<typeof setup>>): Promise<void> {
  const port = await echoServer()

  // A port tunnel to the host's loopback echo server.
  const tunnel = await env.client.openDataStream(
    env.known.id,
    { kind: 'core', service: 'forward' },
    { host: '127.0.0.1', port },
  )
  const lane = env.client.dataLane(env.known.id)!
  expect(lane.via).toMatchObject({ relay: base })
  // Kite Cloud's own relay, the main one included, has none of the limits of Kettu's groups.
  expect(env.client.cloudRelayGroup(base)).toBe('official')
  expect(lane).toMatchObject({ viaMainRelay: false, viaCommunityRelay: false })
  const payload = Buffer.alloc(300 * 1024)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 31 + 5) & 0xff
  const echoed = readAll(tunnel, payload.length)
  await tunnel.write(payload)
  expect(sha256(await echoed)).toBe(sha256(payload))
  await tunnel.end()

  // A file to the host's inbox, on the same lane.
  const file = path.join(env.work, 'notes.bin')
  const content = Buffer.alloc(200 * 1024, 7)
  await writeFile(file, content)
  const sent = await sendFileToInbox(env.openDataStream, env.known.id, file, {
    chunkBytes: 32 * 1024,
  })
  expect(sent.bytesWritten).toBe(content.length)
  expect(sha256(await readFile(path.join(env.inboxDir, sent.savedName)))).toBe(sha256(content))
  expect(env.client.dataLaneCount(env.known.id)).toBe(1)
}

describe('Huli: the data lane through Kite Cloud', () => {
  it('carries a port tunnel and a file to the inbox through the relay alone', async () => {
    const env = await setup(relayCarries)
    await tunnelAndInbox(env)
    // The relay took it as a data lane, and logged that it joined, never what it carried.
    expect(parts.relay.counts().lanes).toBe(1)
    expect(lines.some((line) => line.includes('relay data lane to'))).toBe(true)
  }, 30_000)

  it('opens none through a relay that does not say it carries data lanes', async () => {
    const env = await setup(async () => false)
    const before = parts.relay.counts().sockets
    await expect(
      env.client.openDataStream(
        env.known.id,
        { kind: 'core', service: 'forward' },
        {
          host: '127.0.0.1',
          port: 1,
        },
      ),
    ).rejects.toMatchObject({ code: 'unavailable' })
    expect(parts.relay.counts().sockets).toBe(before)
    expect(parts.relay.counts().lanes).toBe(0)
  })
})

describe.runIf(process.env.E2E_CLOUD_BUNDLE)('Huli: the data lane through the built bundle', () => {
  let cloud: ChildProcess | null = null
  let output = ''
  let saved: { base: string; signedIn: () => string }

  beforeAll(async () => {
    saved = { base, signedIn }
    const data = mkdtempSync(path.join(os.tmpdir(), 'huli-cloud-bundle-'))
    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const { port } = probe.address() as net.AddressInfo
    await new Promise((resolve) => probe.close(resolve))
    base = `http://127.0.0.1:${port}`
    // The accounts and sign-ins go into its state before it starts, as `init` and a sign-in would.
    const store = new Store(data)
    const me = store.setOwner({
      username: 'owner',
      email: 'me@example.com',
      name: 'Me',
      credentials: { password: 'scrypt$unused', totp: 'unused', totpLastStep: -1, recovery: [] },
    })
    const tokens = Array.from({ length: 4 }, () => store.issue(me.id, 'kettu-desktop', INFO)!)
    signedIn = () => tokens.shift()!.access_token
    const bundle = path.join(import.meta.dirname, '..', '..', 'cloud', 'dist', 'huli-cloud.mjs')
    cloud = spawn(process.execPath, [bundle, 'serve'], {
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HULI_ORIGIN: base,
        HULI_HOST: '127.0.0.1',
        HULI_PORT: String(port),
        HULI_DATA_DIR: data,
      },
    })
    cloud.stdout!.on('data', (chunk: Buffer) => (output += chunk.toString()))
    cloud.stderr!.on('data', (chunk: Buffer) => (output += chunk.toString()))
    for (let waited = 0; !output.includes('listening'); waited += 100) {
      if (waited > 15_000) throw new Error(`the bundle did not start: ${output}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    cleanupBundle = () => rmSync(data, { recursive: true, force: true })
  })

  let cleanupBundle = (): void => {}

  afterAll(async () => {
    cloud?.kill()
    await new Promise((resolve) => setTimeout(resolve, 300))
    cleanupBundle()
    base = saved.base
    signedIn = saved.signedIn
    if (process.env.E2E_VERBOSE) console.log(output)
  })

  it('carries a port tunnel and a file to the inbox', async () => {
    expect(await relayCarries()).toBe(true)
    const env = await setup(relayCarries)
    await tunnelAndInbox(env)
    expect(output).toMatch(/relay data lane to [a-z2-7]{8} joined/)
    expect(output).not.toMatch(/hr1\.|failed/)
  }, 30_000)
})
