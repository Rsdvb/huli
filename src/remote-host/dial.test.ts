// Racing routes to a host: the hello, which may carry a resume token the host spends, goes on the
// winning connection alone.

import { describe, expect, it } from 'vitest'
import type { DeviceChannel } from '@shared/remote/device-channel'
import type { Transport } from '@shared/remote/transport'
import type { RouteTry } from '@shared/remote/route-diag'
import { dial, probe, RelayMissed } from './dial'

interface Route {
  transport: Transport
  sent: unknown[]
  closed: boolean
  answer(): void
}

function route(): Route {
  let answer!: () => void
  const answered = new Promise<void>((resolve) => (answer = resolve))
  const kept: Route = {
    sent: [],
    closed: false,
    answer: () => answer(),
    transport: {
      send: () => {},
      onMessage: () => {},
      onClose: () => {},
      close: () => (kept.closed = true),
      buffered: () => 0,
      drained: () => Promise.resolve(),
      pause: () => {},
      resume: () => {},
    },
  }
  ;(kept.transport as Transport & { answered: Promise<void> }).answered = answered
  return kept
}

function channelOf(kept: Route): DeviceChannel {
  return {
    handshakeHash: new Uint8Array(32),
    handshakeMs: 1,
    onMessage: () => {},
    onBytes: () => {},
    closed: new Promise(() => {}),
    send: async (value) => void kept.sent.push(value),
    sendBytes: async () => {},
    buffered: () => 0,
    drained: () => Promise.resolve(),
    close: () => (kept.closed = true),
  }
}

describe('probe', () => {
  it('closes open and pending transports without reporting failures on cancellation', async () => {
    const abort = new AbortController()
    const opened = route()
    const pending = route()
    const via = { relay: 'https://relay.example.test' }
    const result = probe(
      [opened, pending].map((item, i) => ({
        key: String(i),
        open: async () => ({ transport: item.transport, via }),
      })),
      async (transport) => ({
        opened:
          transport === opened.transport
            ? Promise.resolve(channelOf(opened))
            : new Promise<DeviceChannel>(() => {}),
      }),
      10000,
      abort.signal,
    )
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(opened.closed).toBe(false)
    abort.abort()
    expect(await result).toEqual([])
    expect(opened.closed).toBe(true)
    expect(pending.closed).toBe(true)
  })
})

describe('dial', () => {
  it('says hello on the winner alone when two handshakes finish together', async () => {
    const routes = { a: route(), b: route() }
    const hello = { type: 'hello', resume: { token: 'once', received: 3 } }
    const dialing = dial({
      addresses: [
        { host: 'a', port: 1 },
        { host: 'b', port: 1 },
      ],
      connect: async (address) => routes[address.host as 'a' | 'b'].transport,
      start: async (transport) => {
        const kept = Object.values(routes).find((candidate) => candidate.transport === transport)!
        const { answered } = transport as Transport & { answered: Promise<void> }
        return { opened: answered.then(() => channelOf(kept)) }
      },
      hello,
      timeoutMs: 1_000,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    routes.a.answer()
    routes.b.answer()
    const result = await dialing
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(result).toMatchObject({ kind: 'open', via: { address: { host: 'a', port: 1 } } })
    expect(routes.a.sent).toEqual([hello])
    expect(routes.a.closed).toBe(false)
    expect(routes.b.sent).toEqual([])
    expect(routes.b.closed).toBe(true)
  })
})

describe('dial routes', () => {
  const never = (): Promise<Transport> => new Promise(() => {})

  it('says how each route ended, with its cause', async () => {
    const seen = new Map<string, RouteTry>()
    const result = await dial({
      addresses: [
        { host: '192.168.1.5', port: 4567 },
        { host: '100.64.1.2', port: 4567 },
      ],
      connect: (address) =>
        address.host === '192.168.1.5'
          ? Promise.reject(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }))
          : never(),
      relay: () => Promise.reject(new RelayMissed('signed_out')),
      start: async () => ({ opened: new Promise<DeviceChannel>(() => {}) }),
      timeoutMs: 30,
      onRoute: (route) => seen.set(route.key, route),
    })
    expect(result).toEqual({ kind: 'unreachable', relay: 'signed_out' })
    expect(seen.get('192.168.1.5:4567')).toMatchObject({
      kind: 'lan',
      state: 'failed',
      failure: 'conn_refused',
    })
    expect(seen.get('100.64.1.2:4567')).toMatchObject({
      kind: 'tailscale',
      state: 'failed',
      failure: 'timeout',
    })
    expect(seen.get('relay')).toMatchObject({
      kind: 'relay',
      state: 'failed',
      failure: 'signed_out',
    })
  })

  it('waits past the timeout, up to the grace, while a route still tries', async () => {
    const kept = route()
    const dialing = dial({
      addresses: [{ host: '100.64.1.2', port: 1 }],
      connect: () => new Promise((resolve) => setTimeout(() => resolve(kept.transport), 60)),
      start: async () => ({ opened: Promise.resolve(channelOf(kept)) }),
      timeoutMs: 20,
      graceMs: 1_000,
    })
    await expect(dialing).resolves.toMatchObject({ kind: 'open' })
  })

  it('gives up at the timeout without a grace', async () => {
    const result = await dial({
      addresses: [{ host: '100.64.1.2', port: 1 }],
      connect: never,
      start: async () => ({ opened: new Promise<DeviceChannel>(() => {}) }),
      timeoutMs: 20,
    })
    expect(result).toEqual({ kind: 'unreachable' })
  })
})
