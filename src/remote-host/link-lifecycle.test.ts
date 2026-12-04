// A device link's lifecycle around `stop()` and the host's own stops: a link stopped while it
// connects never becomes connected and leaves no connection behind, stopping fails whatever waits
// on it, a route whose handshake never ends counts as failed, and a stop the host gave for a reason
// that may pass (another account, an update) is tried again on a wake, while `removed` is final.

import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  failedUnsent,
  HANDSHAKE_TIMEOUT_MS,
  hello,
  HostLink,
  type LinkRoute,
  type LinkState,
} from '@shared/remote/link'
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

/** A host with this key that knows `phone`, signed in to the account `account.now` names. */
async function host(key: KeyPair, phone: KeyPair, account: { now: string | null }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kettu-link-lifecycle-'))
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
    // An agent port that never answers, so a request stays in flight.
    openAgentPort: async () => memoryPorts()[0],
    changed: () => {},
    account: () => account.now,
    log,
  })
  cleanups.push(() => server.stop('stopping'))
  return server
}

interface Dialed {
  /** The device's end as the link got it. */
  transport: Transport
  closed: boolean
  /** Messages the device heard: the handshake's answer first, then the welcome. */
  heard: number
}

/**
 * A phone's link to a real host. `hold` keeps every message after the handshake's answer from the
 * device until it is let go, so a test can stop the link between the handshake and the welcome.
 */
async function setup(options: { account?: string } = {}) {
  const hostKey = await generateKeyPair()
  const phone = await generateKeyPair()
  const account = { now: options.account ?? null }
  const server = await host(hostKey, phone, account)
  const dialed: Dialed[] = []
  const t = { hold: false, release: [] as (() => void)[] }
  const route: LinkRoute = {
    key: 'host',
    relay: false,
    dial: async () => {
      const [device, far] = memoryTransports()
      server.accept(far)
      const entry: Dialed = { transport: device, closed: false, heard: 0 }
      device.onClose(() => (entry.closed = true))
      dialed.push(entry)
      entry.transport = {
        ...device,
        onMessage: (listener) =>
          device.onMessage((message) => {
            entry.heard++
            if (t.hold && entry.heard > 1) t.release.push(() => listener(message))
            else listener(message)
          }),
      }
      return entry.transport
    },
  }
  const link = new HostLink({
    dial: route.dial,
    routes: () => [route],
    hostKey: hostKey.publicKey,
    key: phone,
    hello: hello({ kind: 'ios', version: '1.0.0', platform: 'iOS 26' }, undefined, 'account-a'),
    retryDelay: () => 5,
    keepalive: { quietMs: 60_000, answerMs: 60_000 },
  })
  cleanups.push(() => link.stop())
  const states: LinkState[] = []
  link.onState((state) => states.push(state))
  return Object.assign(t, { link, states, dialed, account })
}

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What a promise settled to within `ms`, or 'pending'. */
function within<T>(promise: Promise<T>, ms: number): Promise<unknown> {
  return Promise.race([
    promise.then(
      () => 'resolved',
      (error: unknown) => error,
    ),
    settle(ms).then(() => 'pending'),
  ])
}

describe('a link stopped while it connects', () => {
  it('closes the connection whose handshake finishes after the stop', async () => {
    const t = await setup()
    t.link.start()
    await expect.poll(() => t.dialed.length, { timeout: 5_000 }).toBe(1)
    t.link.stop()
    await settle(200)
    expect(t.states.some((state) => state.kind === 'connected')).toBe(false)
    expect(t.dialed[0]!.closed).toBe(true)
  })

  it('never takes the welcome that comes after the stop', async () => {
    const t = await setup()
    t.hold = true
    t.link.start()
    // The handshake is answered; the welcome waits.
    await expect.poll(() => t.release.length, { timeout: 5_000 }).toBeGreaterThan(0)
    t.link.stop()
    for (const go of t.release.splice(0)) go()
    t.hold = false
    await settle(200)
    expect(t.states.some((state) => state.kind === 'connected')).toBe(false)
    expect(t.dialed[0]!.closed).toBe(true)
  })
})

describe('stopping a link', () => {
  it('fails a request in flight and one never sent', async () => {
    const away = await setup()
    away.hold = true
    away.link.start()
    const unsent = away.link.request('sessions.list', undefined)
    unsent.catch(() => {})
    await expect.poll(() => away.release.length, { timeout: 5_000 }).toBeGreaterThan(0)
    away.link.stop()

    const t = await setup()
    t.link.start()
    await expect.poll(() => t.link.state.kind, { timeout: 5_000 }).toBe('connected')
    const sent = t.link.request('sessions.list', undefined)
    await settle(50)
    t.link.stop()
    const never = await within(unsent, 500)
    const maybe = await within(sent, 500)
    expect(never).toMatchObject({ code: 'host_restarted' })
    expect(maybe).toMatchObject({ code: 'host_restarted' })
    // Only the one that never went is safe to send again without an id the host keeps.
    expect(failedUnsent(never)).toBe(true)
    expect(failedUnsent(maybe)).toBe(false)
  })
})

describe('a send deadline', () => {
  it('fails a request that could not go in time, as never sent, and spares the others', async () => {
    vi.useFakeTimers()
    const link = new HostLink({
      dial: () => Promise.reject(new Error('offline')),
      hostKey: new Uint8Array(32),
      key: await generateKeyPair(),
      hello: hello({ kind: 'ios', version: '1', platform: 'test' }),
      retryDelay: () => 60 * 60_000,
      sendDeadline: (method) => (method === 'sessions.archive' ? 30_000 : null),
    })
    cleanups.push(() => link.stop())
    link.start()
    const change = link.request('sessions.archive', { sessionId: 's' })
    const read = link.request('sessions.list', undefined)
    let error: unknown = null
    change.catch((e: unknown) => (error = e))
    read.catch(() => {})
    await vi.advanceTimersByTimeAsync(29_000)
    expect(error).toBeNull()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(error).toMatchObject({ code: 'timeout' })
    expect(failedUnsent(error)).toBe(true)
    expect(await Promise.race([read.then(() => 'answered'), Promise.resolve('waiting')])).toBe(
      'waiting',
    )
  })
})

describe('a route whose handshake never ends', () => {
  it('counts as failed once the deadline passes', async () => {
    vi.useFakeTimers()
    const asked: number[] = []
    const link = new HostLink({
      // The far end takes the handshake and never answers it.
      dial: async () => memoryTransports()[0],
      hostKey: new Uint8Array(32),
      key: await generateKeyPair(),
      hello: hello({ kind: 'ios', version: '1', platform: 'test' }),
      retryDelay: (failures) => {
        asked.push(failures)
        return 60 * 60_000
      },
    })
    cleanups.push(() => link.stop())
    link.start()
    await vi.advanceTimersByTimeAsync(HANDSHAKE_TIMEOUT_MS - 100)
    expect(asked).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    expect(asked).toEqual([1])
  })
})

describe('a stop the host gave', () => {
  it('is tried again on a wake once it may have passed', async () => {
    const t = await setup({ account: 'account-b' })
    t.link.start()
    await expect
      .poll(() => t.link.state, { timeout: 5_000 })
      .toEqual({ kind: 'stopped', reason: 'other_account' })
    // Refused before it went, which the outbox may send again elsewhere.
    const refused = await t.link.request('sessions.list', undefined).catch((e: unknown) => e)
    expect(refused).toMatchObject({ code: 'host_restarted' })
    expect(failedUnsent(refused)).toBe(true)
    t.account.now = 'account-a'
    t.link.reconnectNow()
    await expect.poll(() => t.link.state.kind, { timeout: 5_000 }).toBe('connected')
  })

  it('stays final after the owner stopped the link', async () => {
    const t = await setup({ account: 'account-b' })
    t.link.start()
    await expect.poll(() => t.link.state.kind, { timeout: 5_000 }).toBe('stopped')
    t.link.stop()
    t.account.now = 'account-a'
    const dials = t.dialed.length
    t.link.reconnectNow()
    t.link.wake()
    await settle(100)
    expect(t.dialed.length).toBe(dials)
  })
})
