// Huli: how a device's link recovers. A change of network gives up a try under way, whose sockets
// went out on the interface that went, and dials again at once; the backoff starts over only once
// a connection lasted a while, so a route that drops at once is not dialed again at once each
// time; and the link says what it did, route, lifetime, end and wait, for the connection log.

import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEPT_RETRY_MS } from '@shared/remote/keepalive'
import { hello, HostLink, retryDelay, type LinkRoute } from '@shared/remote/link'
import { linkLine, type LinkEvent } from '@shared/remote/link-log'
import { generateKeyPair, type KeyPair } from '@shared/remote/noise'
import type { Transport } from '@shared/remote/transport'
import { ActivityLog } from './activity'
import { DeviceStore } from './devices'
import { DiscoveryRequests } from './discovery'
import { PairingCodes } from './pairing'
import { RemoteServer } from './server'
import { memoryPorts, memoryTransports } from './testing/memory'

const log = (): void => {}
const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function host(key: KeyPair, phone: KeyPair, lines: string[] = []) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kettu-link-recovery-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const devices = await DeviceStore.load(dir, log)
  await devices.add({
    publicKey: Buffer.from(phone.publicKey).toString('base64'),
    name: 'Phone',
    kind: 'ios',
    platform: 'ios',
    model: 'iPhone 17 Pro',
  })
  const server = new RemoteServer({
    staticKey: key,
    devices,
    activity: await ActivityLog.load(dir, log),
    pairing: new PairingCodes({ hostKey: key.publicKey, addresses: () => [], send: () => {} }),
    discovery: new DiscoveryRequests({ send: () => {} }),
    host: { name: 'Studio', platform: 'darwin', version: '0.0.0-test' },
    uploads: path.join(dir, 'uploads'),
    openAgentPort: async () => memoryPorts()[0],
    changed: () => {},
    log: (level, message) => lines.push(`${level}: ${message}`),
  })
  cleanups.push(() => server.stop('stopping'))
  return server
}

/**
 * A phone's link to a real host whose dials fail while `t.down` says, and whose open connections
 * the test drops. `asked` is the failure count each backoff wait was asked for.
 */
async function setup(options: { stableMs: number }) {
  const hostKey = await generateKeyPair()
  const phone = await generateKeyPair()
  const logged: string[] = []
  const server = await host(hostKey, phone, logged)
  const t = {
    logged,
    down: false,
    open: [] as Transport[],
    asked: [] as number[],
    caps: [] as number[],
    events: [] as LinkEvent[],
  }
  const route: LinkRoute = {
    key: '192.168.1.20:7300',
    relay: false,
    dial: async () => {
      if (t.down) throw new Error('offline')
      const [device, far] = memoryTransports()
      server.accept(far)
      t.open.push(device)
      return device
    },
  }
  const link = new HostLink({
    dial: route.dial,
    routes: () => [route],
    hostKey: hostKey.publicKey,
    key: phone,
    hello: hello({ kind: 'ios', version: '1.0.0', platform: 'iOS 26' }),
    retryDelay: (failures, maxMs) => {
      t.asked.push(failures)
      t.caps.push(maxMs)
      return 20
    },
    keepalive: { quietMs: 60_000, answerMs: 60_000 },
    stableMs: options.stableMs,
    onEvent: (event) => t.events.push(event),
  })
  cleanups.push(() => link.stop())
  /** Drops the connection the link is on, as a network that went. */
  const drop = (): void => t.open.at(-1)!.close()
  return Object.assign(t, { link, drop })
}

const connected = (link: HostLink) => () => link.state.kind

describe('the backoff after a connection that drops at once', () => {
  it('keeps counting until a connection lasted long enough, then starts over', async () => {
    const t = await setup({ stableMs: 400 })
    t.down = true
    t.link.start()
    await expect.poll(() => t.asked.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2)
    t.down = false
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')
    const failed = t.asked.at(-1)!
    expect(failed).toBeGreaterThanOrEqual(2)

    // Dropped at once: the next wait still counts the failures before.
    const before = t.asked.length
    t.drop()
    await expect.poll(() => t.asked.length, { timeout: 5_000 }).toBe(before + 1)
    expect(t.asked.at(-1)).toBe(failed + 1)
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')

    // Up longer than stableMs: the backoff starts over.
    await new Promise((resolve) => setTimeout(resolve, 600))
    t.drop()
    await expect.poll(() => t.asked.length, { timeout: 5_000 }).toBe(before + 2)
    expect(t.asked.at(-1)).toBe(1)
  })
})

describe('the longest wait between tries', () => {
  it('stays within seconds while the host still keeps the session, and grows without one', async () => {
    const t = await setup({ stableMs: 30_000 })
    t.down = true
    t.link.start()
    await expect.poll(() => t.caps.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(1)
    expect(t.caps[0]).toBe(30_000)
    t.down = false
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')

    t.down = true
    const before = t.caps.length
    t.drop()
    await expect.poll(() => t.caps.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(before + 3)
    expect(new Set(t.caps.slice(before))).toEqual(new Set([KEPT_RETRY_MS]))
    expect(
      Math.max(...Array.from({ length: 20 }, () => retryDelay(9, KEPT_RETRY_MS))),
    ).toBeLessThan(7_000)
  })
})

describe('a link that says what it did', () => {
  it('names the route, the session resumed, the lifetime, the end and the wait', async () => {
    const t = await setup({ stableMs: 30_000 })
    t.link.start()
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')
    t.drop()
    await expect
      .poll(() => t.events.filter((event) => event.type === 'up').length, { timeout: 5_000 })
      .toBe(2)
    const [first, down, again] = t.events
    expect(first).toMatchObject({ type: 'up', resumed: false, downMs: null })
    expect(down).toMatchObject({ type: 'down', end: 'closed', route: { relay: false } })
    expect(again).toMatchObject({ type: 'up', resumed: true, failures: 0 })
    expect((again as { downMs: number }).downMs).toBeGreaterThanOrEqual(0)
    expect(linkLine(first!, true)).toBe('up over lan, new session (front)')
    expect(linkLine(down!, false)).toMatch(/^down over lan after \d+ms: closed \(background\)$/)
    // No line names an address.
    for (const event of t.events) expect(linkLine(event, true)).not.toContain('192.168')
  })
})

describe('a change of network', () => {
  it('gives up a try under way and dials again at once', async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const events: LinkEvent[] = []
    const link = new HostLink({
      // A dial on an interface that went: it never answers, until it is given up.
      dial: (signal) =>
        new Promise<Transport>((_, reject) => {
          if (signal) signals.push(signal)
          signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
      hostKey: new Uint8Array(32),
      key: await generateKeyPair(),
      hello: hello({ kind: 'ios', version: '1', platform: 'test' }),
      retryDelay: () => 60_000,
      onEvent: (event) => events.push(event),
    })
    cleanups.push(() => link.stop())
    link.start()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(signals).toHaveLength(1)

    link.networkChanged()
    await vi.advanceTimersByTimeAsync(0)
    expect(signals[0]!.aborted).toBe(true)
    // At once, not after the backoff's minute nor the handshake's ten seconds.
    expect(signals).toHaveLength(2)
    expect(signals[1]!.aborted).toBe(false)
    expect(events.map((event) => event.type)).toEqual(['network', 'failed'])
    expect(events[1]).toMatchObject({ aborted: true })
  })

  it('pings a connection and resumes on a new one when it does not answer', async () => {
    const t = await setup({ stableMs: 30_000 })
    t.link.start()
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')
    const first = t.open.at(-1)!
    // The connection's far end went with the old network: nothing it sends arrives.
    first.send = () => {}
    t.link.networkChanged()
    await expect.poll(() => t.open.length, { timeout: 6_000 }).toBe(2)
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')
    expect(t.events.find((event) => event.type === 'down')).toMatchObject({ end: 'silent' })
    expect(t.events.at(-1)).toMatchObject({ type: 'up', resumed: true })
  })
})

describe("the host's log of a device's connections", () => {
  it('names the route, the lifetime, the end and the wait, and resumes', async () => {
    const t = await setup({ stableMs: 30_000 })
    t.link.start()
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')
    t.drop()
    await expect
      .poll(() => t.logged.filter((line) => line.includes('came back')).length, { timeout: 5_000 })
      .toBe(1)
    const lines = t.logged.filter((line) => /connected over|went away|came back/.test(line))
    expect(lines[0]).toMatch(/^info: Device \w+ connected over loopback, new session$/)
    expect(lines[1]).toMatch(
      /^info: Device \w+ went away after \d+ms over loopback: closed \(front\); its session waits 3m00s$/,
    )
    expect(lines[2]).toMatch(
      /^info: Device \w+ came back over loopback after \d+ms away; its session resumed$/,
    )
  })

  it("keeps a device's own lines, cut, made printable and at most so many an hour", async () => {
    const t = await setup({ stableMs: 30_000 })
    t.link.start()
    await expect.poll(connected(t.link), { timeout: 5_000 }).toBe('connected')
    t.link.send({
      type: 'link.log',
      lines: ['12:00:01 up over relay (address)\nfake: Device x removed', 'x'.repeat(500), 7],
    })
    await expect
      .poll(() => t.logged.filter((line) => line.includes(' link: ')).length, { timeout: 5_000 })
      .toBe(2)
    const own = t.logged.filter((line) => line.includes(' link: '))
    expect(own[0]).toMatch(/link: 12:00:01 up over relay \(address\)\?fake: Device x removed$/)
    expect(own[1]!.endsWith(`link: ${'x'.repeat(200)}`)).toBe(true)
    for (let sent = 0; sent < 6; sent++) {
      t.link.send({ type: 'link.log', lines: Array.from({ length: 40 }, (_, i) => `line ${i}`) })
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(t.logged.filter((line) => line.includes(' link: ')).length).toBe(200)
  })
})
