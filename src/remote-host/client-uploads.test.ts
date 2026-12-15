// This computer streaming an attachment's file from its own disk to another host, as main asks
// for a window: the file goes a part at a time, never whole in memory, and arrives intact; main
// hears how far it got and may give it up, which deletes what the host received; a dropped
// connection starts it over; an older host's limit, a full disk and a forged file ref each fail
// as they should. Before a large upload on the relay, the session moves to a direct address that
// answers, and stays on the relay when none does.

import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ATTACHMENT_BYTES } from '@shared/attachments'
import { FakeRelays } from '@shared/remote/fake-relay'
import type { HostAdminEvent } from '@shared/remote/host-admin'
import { generateKeyPair, type KeyPair } from '@shared/remote/noise'
import type { DirectAddress } from '@shared/remote/protocol'
import { importRelayKey, newRelaySeed, relayHostId } from '@shared/remote/relay'
import { RelayHost } from '@shared/remote/relay-host'
import type { Transport } from '@shared/remote/transport'
import type { UploadProgress } from '@shared/remote/upload-progress'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import { startTestHost, type TestHost } from '../agent-host/testing/harness'
import { ActivityLog } from './activity'
import { HostClient, type HostClientOptions, type UploadFile } from './client'
import { DeviceStore } from './devices'
import { DiscoveryRequests } from './discovery'
import { HostStore } from './hosts'
import { LinkRequests, type RequestWire } from './link-requests'
import { PairingCodes } from './pairing'
import { RemoteServer, type RemoteServerOptions } from './server'
import { memoryPorts, memoryTransports, slowTransports } from './testing/memory'

const LAN: DirectAddress = { host: '192.168.1.8', port: 47821 }
const MB = 1024 * 1024
/** The most a streamed file is read at a time. */
const PART = 256 * 1024
const log = (): void => {}
const cleanups: (() => Promise<void> | void)[] = []
let agent: TestHost | null = null

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  await agent?.stop()
  agent = null
})

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kettu-client-uploads-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** A file of `size` bytes no two parts of which are alike, and its SHA-256. */
async function bigFile(size: number): Promise<{ path: string; hash: string }> {
  const file = path.join(tempDir(), 'big.zip')
  const handle = await open(file, 'w')
  const hash = createHash('sha256')
  for (let at = 0; at < size; at += MB) {
    const part = randomBytes(Math.min(MB, size - at))
    hash.update(part)
    await handle.write(part)
  }
  await handle.close()
  return { path: file, hash: hash.digest('hex') }
}

async function sha256(file: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
}

/** Every file under `dir`, at any depth. */
async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
}

/**
 * Opens files as the client would, and records each read: where it started, how long it was, and
 * how many bytes the device's connection had carried by then. Reads past a count can be held.
 */
function watchedFiles() {
  const reads: { at: number; length: number; carried: number }[] = []
  let carried = 0
  let open = 0
  let gate: { at: number; open: Promise<void>; release: () => void } | null = null
  let waiting = 0
  const openUpload = async (file: string): Promise<UploadFile> => {
    const handle = await (await import('node:fs/promises')).open(file, 'r')
    const { size } = await handle.stat()
    let at = 0
    open++
    return {
      size,
      read: async (length) => {
        while (gate && reads.length >= gate.at) {
          waiting++
          await gate.open
          waiting--
        }
        reads.push({ at, length, carried })
        const buffer = new Uint8Array(length)
        const { bytesRead } = await handle.read(buffer, 0, length, at)
        at += bytesRead
        return buffer.subarray(0, bytesRead)
      },
      close: async () => {
        open--
        await handle.close()
      },
    }
  }
  return {
    openUpload,
    reads,
    carry: (bytes: number) => (carried += bytes),
    open: () => open,
    /** Reads held at the gate. */
    waiting: () => waiting,
    /** Reads wait once `more` reads past those made so far were made. */
    holdAfter: (more: number) => {
      let release = (): void => {}
      const open = new Promise<void>((resolve) => (release = resolve))
      gate?.release()
      gate = { at: reads.length + more, open, release }
    },
    go: () => {
      const held = gate
      gate = null
      held?.release()
    },
  }
}

/** The device's end of a connection, whose sends are counted and which the test can close. */
function counted(transport: Transport, carry: (bytes: number) => void): Transport {
  return {
    ...transport,
    send: (message) => {
      carry(message.length)
      transport.send(message)
    },
  }
}

/** A host with an agent host, reached directly at LAN by this computer's client. */
async function setup(
  options: Pick<RemoteServerOptions, 'uploadFreeSpace' | 'uploadMaxBytes'> = {},
  /** How fast this computer's sends leave, in bytes a second; at once when absent. */
  rate?: number,
) {
  agent = await startTestHost()
  const uploads = path.join(agent.dir, 'remote', 'uploads')
  await mkdir(uploads, { recursive: true })
  const devices = await DeviceStore.load(agent.dir, log)
  const hostKey = await generateKeyPair()
  const laptopKey = await generateKeyPair()
  await devices.add({
    publicKey: Buffer.from(laptopKey.publicKey).toString('base64'),
    name: 'Laptop',
    kind: 'desktop',
    platform: 'win32',
    model: '',
  })
  const agentHost = agent.host
  const server = new RemoteServer({
    staticKey: hostKey,
    devices,
    activity: await ActivityLog.load(agent.dir, log),
    pairing: new PairingCodes({ hostKey: hostKey.publicKey, addresses: () => [], send: () => {} }),
    discovery: new DiscoveryRequests({ send: () => {} }),
    host: { name: 'Studio', platform: 'win32', version: '0.0.0-test' },
    uploads,
    openAgentPort: async (device) => {
      const [remoteEnd, agentEnd] = memoryPorts()
      agentHost.connect(agentEnd as Parameters<typeof agentHost.connect>[0], device)
      return remoteEnd
    },
    changed: () => {},
    log,
    ...options,
  })
  cleanups.push(() => server.stop('stopping'))
  const files = watchedFiles()
  const transports: Transport[] = []
  const t = await client(hostKey, laptopKey, [LAN], {
    connect: async () => {
      let [deviceEnd, hostEnd] = memoryTransports()
      // The slow way of a pair is its host end's sends, so this computer takes that end.
      if (rate) ({ host: deviceEnd, device: hostEnd } = slowTransports(rate))
      server.accept(hostEnd)
      transports.push(deviceEnd)
      return counted(deviceEnd, files.carry)
    },
    openUpload: files.openUpload,
  })
  await expect.poll(() => t.via(), { timeout: 15_000 }).toBe('direct')
  await expect.poll(() => t.port() !== null, { timeout: 15_000 }).toBe(true)
  return {
    ...t,
    server,
    files,
    transports,
    uploads,
    attachments: path.join(agent.dir, 'attachments'),
  }
}

/** This computer's client of the host, with main's port to its session. */
async function client(
  hostKey: KeyPair,
  laptopKey: KeyPair,
  addresses: DirectAddress[],
  options: Partial<HostClientOptions>,
  relay?: { id: string; urls: string[] },
) {
  const hosts = await HostStore.load(tempDir(), log)
  const host = (await hosts.add({
    publicKey: Buffer.from(hostKey.publicKey).toString('base64'),
    name: 'Studio',
    platform: 'win32',
    version: '0.0.0-test',
    addresses,
    deviceName: 'Laptop',
    ...(relay ? { relay } : {}),
  }))!
  const main: Record<string, unknown>[] = []
  let port: ReturnType<typeof memoryPorts>[1] | null = null
  const hostClient = new HostClient({
    key: laptopKey,
    hosts,
    client: { kind: 'desktop', version: '1.0.0', platform: 'Windows 11' },
    name: () => 'Laptop',
    openMainPort: async () => {
      const [ours, theirs] = memoryPorts()
      theirs.onMessage((message) => main.push(message as Record<string, unknown>))
      port = theirs
      return ours
    },
    changed: () => {},
    pairing: () => {},
    log,
    timeoutMs: 5000,
    networkCheckMs: null,
    retryDelay: () => 0,
    ...options,
  })
  cleanups.push(() => hostClient.stop())
  hostClient.start()
  const connection = () => hostClient.list().find((known) => known.id === host.id)!.connection
  const via = (): string => {
    const current = connection()
    if (current.state !== 'online') return current.state
    return 'relay' in current ? 'relay' : 'direct'
  }
  /** Main asks the host to add `file` as an attachment, streamed from disk. */
  const add = (id: number, file: string) =>
    port!.send({
      type: 'request',
      id,
      method: 'attachments.add',
      params: {
        source: { bytes: { $file: 0 }, mimeType: 'application/zip', name: 'big.zip' },
        thumb: null,
      },
      files: [file],
    })
  const answer = (id: number) =>
    main.find((message) => message.id === id && message.type !== 'progress')
  const progress = (id: number): UploadProgress[] =>
    main
      .filter((message) => message.id === id && message.type === 'progress')
      .map((message) => message.progress as UploadProgress)
  return {
    client: hostClient,
    hostId: host.id,
    main,
    via,
    port: () => port,
    add,
    answer,
    progress,
    cancel: (id: number) => port!.send({ type: 'cancel', id }),
  }
}

describe('a file this computer streams to another host', () => {
  it(
    'goes from disk a part at a time, never whole in memory, and arrives intact',
    { timeout: 120_000 },
    async () => {
      const t = await setup()
      const file = await bigFile(50 * MB)
      t.add(1, file.path)
      await expect.poll(() => t.answer(1), { timeout: 90_000 }).toBeDefined()
      expect(t.answer(1)).toMatchObject({
        type: 'response',
        result: { type: 'file', name: 'big.zip', size: 50 * MB },
      })
      // The host keeps it whole, as it was here.
      const stored = await filesUnder(t.attachments)
      const sizes = await Promise.all(stored.map(async (each) => (await stat(each)).size))
      const kept = stored.filter((_, i) => sizes[i] === 50 * MB)
      expect(kept).toHaveLength(1)
      expect(await sha256(kept[0]!)).toBe(file.hash)
      expect(await readdir(t.uploads)).toEqual([])
      // Read a part at a time, each only once the one before had gone on the connection.
      expect(t.files.reads.length).toBeGreaterThanOrEqual((50 * MB) / PART)
      for (const read of t.files.reads) {
        expect(read.length).toBeLessThanOrEqual(PART)
        expect(read.at - read.carried).toBeLessThanOrEqual(PART)
      }
      expect(t.files.open()).toBe(0)
      // Main heard it go, over the direct address, to the end.
      const heard = t.progress(1)
      expect(heard[0]).toEqual({ sent: 0, size: 50 * MB, route: 'lan', restarts: 0 })
      expect(heard.at(-1)).toEqual({ sent: 50 * MB, size: 50 * MB, route: 'lan', restarts: 0 })
      expect(heard.every((each, i) => i === 0 || each.sent >= heard[i - 1]!.sent)).toBe(true)
    },
  )

  it(
    'stops when main gives it up, and the host deletes what came',
    { timeout: 60_000 },
    async () => {
      const t = await setup()
      const file = await bigFile(8 * MB)
      t.files.holdAfter(3)
      t.add(1, file.path)
      await expect.poll(() => t.files.reads.length, { timeout: 15_000 }).toBe(3)
      // The host has the upload's file by now.
      await expect.poll(() => readdir(t.uploads), { timeout: 15_000 }).toHaveLength(1)
      t.cancel(1)
      await expect
        .poll(() => t.answer(1), { timeout: 15_000 })
        .toMatchObject({
          type: 'error',
          error: { data: { upload: 'cancelled' } },
        })
      t.files.go()
      await expect.poll(() => readdir(t.uploads), { timeout: 15_000 }).toEqual([])
      await expect.poll(() => t.files.open(), { timeout: 15_000 }).toBe(0)
      expect(await filesUnder(t.attachments)).toEqual([])
    },
  )

  it('starts over after a drop, says so, and arrives intact', { timeout: 90_000 }, async () => {
    const t = await setup()
    const file = await bigFile(12 * MB)
    t.files.holdAfter(8)
    t.add(1, file.path)
    await expect.poll(() => t.files.reads.length, { timeout: 15_000 }).toBe(8)
    t.transports.at(-1)!.close()
    await expect.poll(() => t.transports.length, { timeout: 15_000 }).toBe(2)
    t.files.go()
    await expect.poll(() => t.answer(1), { timeout: 60_000 }).toMatchObject({ type: 'response' })
    expect(t.answer(1)).toMatchObject({ result: { type: 'file', size: 12 * MB } })
    expect(t.transports.length).toBeGreaterThan(1)
    expect(t.progress(1).at(-1)).toMatchObject({ sent: 12 * MB, restarts: 1 })
    const stored = await filesUnder(t.attachments)
    const hashes = await Promise.all(stored.map(sha256))
    expect(hashes).toContain(file.hash)
    expect(await readdir(t.uploads)).toEqual([])
  })

  it('fails after dropping again and again, saying why', { timeout: 90_000 }, async () => {
    const t = await setup()
    const file = await bigFile(8 * MB)
    t.files.holdAfter(3)
    t.add(1, file.path)
    for (let drop = 1; drop <= 4; drop++) {
      await expect.poll(() => t.files.waiting(), { timeout: 15_000 }).toBe(1)
      expect(t.answer(1)).toBeUndefined()
      t.transports.at(-1)!.close()
      await expect.poll(() => t.transports.length, { timeout: 15_000 }).toBe(drop + 1)
      t.files.holdAfter(3)
    }
    t.files.go()
    await expect
      .poll(() => t.answer(1), { timeout: 30_000 })
      .toMatchObject({
        type: 'error',
        error: { data: { upload: 'dropped' } },
      })
  })

  it('is refused by an older host past 20 MB before it goes', { timeout: 60_000 }, async () => {
    // A host from before streamed files takes an upload no larger than it holds in memory.
    const t = await setup({ uploadMaxBytes: ATTACHMENT_BYTES })
    const file = await bigFile(30 * MB)
    t.add(1, file.path)
    await expect
      .poll(() => t.answer(1), { timeout: 15_000 })
      .toMatchObject({
        type: 'error',
        error: { data: { upload: 'older_host', max: ATTACHMENT_BYTES } },
      })
    expect(t.files.reads.length).toBeLessThan(20)
    expect(await readdir(t.uploads)).toEqual([])
    expect(t.files.open()).toBe(0)
  })

  it(
    "leaves room for the host's events and other requests while it goes over a slow link",
    { timeout: 60_000 },
    async () => {
      const t = await setup({}, 2 * MB)
      const file = await bigFile(6 * MB)
      t.add(1, file.path)
      await expect.poll(() => t.progress(1).length, { timeout: 15_000 }).toBeGreaterThan(1)
      const events = () => t.main.filter((message) => message.type === 'event').length
      let sent = 0
      const sending = setInterval(() => {
        t.server.adminEvent({ type: 'test', n: ++sent } as unknown as HostAdminEvent, null)
      }, 100)
      cleanups.push(() => clearInterval(sending))
      const askedAt = Date.now()
      t.port()!.send({ type: 'request', id: 2, method: 'attachments.held', params: { ids: [] } })
      await expect.poll(() => t.answer(2), { timeout: 5_000 }).toMatchObject({ type: 'response' })
      // Behind no more than the bytes the link lets wait, while the file still goes.
      expect(Date.now() - askedAt).toBeLessThan(1_000)
      expect(t.answer(1)).toBeUndefined()
      await expect.poll(() => events(), { timeout: 5_000 }).toBeGreaterThan(5)
      expect(t.answer(1)).toBeUndefined()
      await expect.poll(() => t.answer(1), { timeout: 30_000 }).toMatchObject({ type: 'response' })
    },
  )

  it('fails when the host has no room for it, saying so', { timeout: 60_000 }, async () => {
    const t = await setup({ uploadFreeSpace: async () => 1024 })
    const file = await bigFile(30 * MB)
    t.add(1, file.path)
    await expect
      .poll(() => t.answer(1), { timeout: 15_000 })
      .toMatchObject({
        type: 'error',
        error: { data: { upload: 'no_space' } },
      })
    expect(t.files.reads.length).toBeLessThan(40)
    expect(await readdir(t.uploads)).toEqual([])
  })
})

describe("main's requests naming files", () => {
  /** A wire that keeps what goes on it, to a host that takes byte streams. */
  function wire(): RequestWire & { sent: unknown[] } {
    const sent: unknown[] = []
    return {
      sent,
      send: (value) => sent.push(value),
      sendBytes: async () => {},
      buffered: () => 0,
      drained: async () => {},
      bytes: true,
    }
  }

  it('reads no file for a ref that main did not name, which goes as it is', async () => {
    const opened: string[] = []
    const requests = new LinkRequests({
      toMain: () => {},
      nextStream: () => 1,
      log,
      openUpload: async (file) => {
        opened.push(file)
        throw new Error('not here')
      },
    })
    const on = wire()
    requests.attach(on, 0)
    const params = {
      source: { bytes: { $file: 0 }, mimeType: 'text/plain', name: 'a' },
      thumb: null,
    }
    requests.request({ type: 'request', id: 1, method: 'attachments.add', params })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(opened).toEqual([])
    expect(on.sent).toEqual([{ type: 'request', id: 1, method: 'attachments.add', params }])
  })

  it('reads a file only where main named it, under the index it gave', async () => {
    const dir = tempDir()
    const file = path.join(dir, 'a.txt')
    await writeFile(file, 'hello')
    const opened: string[] = []
    const requests = new LinkRequests({
      toMain: () => {},
      nextStream: () => 1,
      log,
      openUpload: async (named) => {
        opened.push(named)
        return { size: 5, read: async () => new TextEncoder().encode('hello'), close: () => {} }
      },
    })
    const on = wire()
    requests.attach(on, 0)
    requests.request({
      type: 'request',
      id: 1,
      method: 'attachments.add',
      params: { source: { bytes: { $file: 1 }, mimeType: 'text/plain', name: 'a' }, thumb: null },
      files: [path.join(dir, 'other.txt'), file],
    })
    await expect.poll(() => on.sent.length).toBe(3)
    expect(opened).toEqual([file])
    expect(on.sent).toEqual([
      { type: 'stream.open', stream: 1, size: 5 },
      { type: 'stream.end', stream: 1 },
      {
        type: 'request',
        id: 1,
        method: 'attachments.add',
        params: {
          source: { bytes: { $stream: 1 }, mimeType: 'text/plain', name: 'a' },
          thumb: null,
        },
      },
    ])
  })
})

describe('a large upload on the relay', () => {
  const MAIN = 'https://relay.test'

  /**
   * A host on the relay, reached by this computer through it, with a LAN address whose handshake
   * takes `lanLateMs` longer than the relay's, so the link alone would not move there; `lanUp`
   * says whether the address answers at all.
   */
  async function onRelay(lanUp: boolean, lanLateMs = 300) {
    const relays = new FakeRelays()
    relays.accounts.set('host-token', 'account')
    relays.accounts.set('laptop-token', 'account')
    const hostDir = tempDir()
    const hostKey = await generateKeyPair()
    const laptopKey = await generateKeyPair()
    const relayKey = await importRelayKey(await newRelaySeed())
    const relayId = await relayHostId(relayKey.publicKey)
    const devices = await DeviceStore.load(hostDir, log)
    await devices.add({
      publicKey: Buffer.from(laptopKey.publicKey).toString('base64'),
      name: 'Laptop',
      kind: 'desktop',
      platform: 'win32',
      model: '',
    })
    const server: RemoteServer = new RemoteServer({
      staticKey: hostKey,
      devices,
      activity: await ActivityLog.load(hostDir, log),
      pairing: new PairingCodes({
        hostKey: hostKey.publicKey,
        addresses: () => [],
        send: () => {},
      }),
      discovery: new DiscoveryRequests({ send: () => {} }),
      host: { name: 'Studio', platform: 'win32', version: '0.0.0-test' },
      uploads: path.join(hostDir, 'uploads'),
      openAgentPort: async () => memoryPorts()[0],
      relay: () => ({ id: relayId, urls: [MAIN] }),
      changed: () => {},
      log,
    })
    const relay = new RelayHost({
      main: MAIN,
      id: relayId,
      key: relayKey,
      openSocket: relays.openSocket,
      fetchInfo: relays.fetchInfo,
      accepted: (socket) =>
        void webSocketTransport(socket, true).then((transport) =>
          server.accept(transport, 'official-relay'),
        ),
      profile: () => null,
      changed: () => {},
      log,
    })
    relay.start()
    relay.setToken('host-token')
    cleanups.push(async () => {
      relay.stop()
      await server.stop('stopping')
    })
    await expect.poll(() => relays.relay(MAIN).hosts.has(relayId), { timeout: 15_000 }).toBe(true)
    const lan = { up: false, dials: 0 }
    const t = await client(
      hostKey,
      laptopKey,
      [LAN],
      {
        relay: {
          main: MAIN,
          token: () => 'laptop-token',
          openSocket: relays.openSocket,
          fetchJson: relays.fetchJson,
        },
        connect: async () => {
          lan.dials++
          if (!lan.up) throw new Error('No route to the host')
          const [deviceEnd, hostEnd] = memoryTransports()
          server.accept({
            ...hostEnd,
            onMessage: (listener) =>
              hostEnd.onMessage((message) => void setTimeout(() => listener(message), lanLateMs)),
          })
          return deviceEnd
        },
      },
      { id: relayId, urls: [MAIN] },
    )
    // The first try finds the LAN address down, so the session is on the relay.
    await expect.poll(() => t.via(), { timeout: 15_000 }).toBe('relay')
    lan.up = lanUp
    return { ...t, lan }
  }

  it(
    'moves first to a direct address that answers, however slower',
    { timeout: 60_000 },
    async () => {
      const t = await onRelay(true)
      const route = await t.client.uploadRoute(t.hostId)
      expect(route).toBe('lan')
      expect(t.via()).toBe('direct')
    },
  )

  it(
    'stays on the relay within a few seconds when no direct address answers',
    { timeout: 60_000 },
    async () => {
      const t = await onRelay(false)
      const started = Date.now()
      const route = await t.client.uploadRoute(t.hostId)
      expect(route).toBe('relay')
      expect(Date.now() - started).toBeLessThan(8_000)
      expect(t.via()).toBe('relay')
    },
  )
})
