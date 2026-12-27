import { EventEmitter } from 'node:events'
import net from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StreamCancel, StreamEnd } from '@shared/remote/streams'
import { ClientForwards } from './client-forwards'
import { HostForwards } from './forwards'

class FakeSocket extends EventEmitter {
  writableLength = 0
  destroyed = false
  ended = false
  paused = false
  writeReturns = true
  readonly written: Buffer[] = []

  write(data: Uint8Array | Buffer): boolean {
    this.written.push(Buffer.from(data))
    return this.writeReturns
  }

  end(): this {
    this.ended = true
    return this
  }

  pause(): this {
    this.paused = true
    return this
  }

  resume(): this {
    this.paused = false
    return this
  }

  destroy(): this {
    if (this.destroyed) return this
    this.destroyed = true
    this.emit('close')
    return this
  }
}

function createHarness(
  options: {
    max?: number
    highWater?: number
    halfCloseTimeoutMs?: number
    buffered?: () => number
    drained?: () => Promise<void>
  } = {},
) {
  const sockets: FakeSocket[] = []
  const sent: (StreamEnd | StreamCancel)[] = []
  const sentBytes: Array<{ stream: number; data: Uint8Array }> = []
  const host = new HostForwards({
    send: (msg) => sent.push(msg),
    sendBytes: (stream, data) => sentBytes.push({ stream, data: new Uint8Array(data) }),
    transport: {
      buffered: options.buffered ?? (() => 0),
      drained: options.drained ?? (() => Promise.resolve()),
    },
    ...(options.max !== undefined ? { max: options.max } : {}),
    ...(options.highWater !== undefined ? { highWater: options.highWater } : {}),
    ...(options.halfCloseTimeoutMs !== undefined
      ? { halfCloseTimeoutMs: options.halfCloseTimeoutMs }
      : {}),
    connect: () => {
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket as unknown as net.Socket
    },
    log: () => {},
  })
  host.observe({
    type: 'event',
    event: {
      type: 'browser.call',
      call: { sessionId: 's1', forward: { host: '127.0.0.1', port: 5173 } },
    },
  })
  const open = (stream: number) =>
    host.open(stream, { sessionId: 's1', host: '127.0.0.1', port: 5173 })
  return { host, sockets, sent, sentBytes, open }
}

describe('HostForwards half-close timeout', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('reclaims half-closed forwards after device end and frees slots for new forwards', () => {
    const { host, sockets, sent, open } = createHarness({ max: 2 })
    open(1)
    open(2)
    expect(host.has(1)).toBe(true)
    expect(host.has(2)).toBe(true)

    // Device sends stream.end on both forwards, while the dev server stays silent.
    expect(host.end(1)).toBe(true)
    expect(host.end(2)).toBe(true)
    expect(sockets[0]!.ended).toBe(true)
    expect(sockets[1]!.ended).toBe(true)

    // 3rd forward is busy before grace expires.
    open(3)
    expect(host.has(3)).toBe(false)
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: 'stream.cancel',
        stream: 3,
        error: expect.objectContaining({ code: 'busy' }),
      }),
    )

    // Still open just before 60s.
    vi.advanceTimersByTime(59_999)
    expect(host.has(1)).toBe(true)
    expect(host.has(2)).toBe(true)

    // At 60s both silent half-closed forwards are torn down and reported to the device.
    vi.advanceTimersByTime(1)
    expect(host.has(1)).toBe(false)
    expect(host.has(2)).toBe(false)
    expect(sockets[0]!.destroyed).toBe(true)
    expect(sockets[1]!.destroyed).toBe(true)
    expect(sent).toContainEqual(expect.objectContaining({ type: 'stream.cancel', stream: 1 }))
    expect(sent).toContainEqual(expect.objectContaining({ type: 'stream.cancel', stream: 2 }))

    // Slots are free again.
    open(4)
    expect(host.has(4)).toBe(true)
    host.close()
  })

  it('reclaims half-closed forwards after dev server end when device stays silent', () => {
    const { host, sockets, sent, open } = createHarness({ max: 1 })
    open(1)
    sockets[0]!.emit('end')
    expect(sent).toEqual([{ type: 'stream.end', stream: 1 }])

    vi.advanceTimersByTime(60_000)
    expect(host.has(1)).toBe(false)
    expect(sockets[0]!.destroyed).toBe(true)
    expect(sent).toContainEqual(expect.objectContaining({ type: 'stream.cancel', stream: 1 }))

    open(2)
    expect(host.has(2)).toBe(true)
    host.close()
  })

  it('resets the half-close timer whenever data flows on the remaining open direction', () => {
    const { host, sockets, sent, open } = createHarness()

    // Direction A: gotEnd -> dev server keeps streaming chunks every 40s.
    open(1)
    host.end(1)
    vi.advanceTimersByTime(40_000)
    sockets[0]!.emit('data', Buffer.from('chunk-1'))
    vi.advanceTimersByTime(40_000)
    expect(host.has(1)).toBe(true)
    sockets[0]!.emit('data', Buffer.from('chunk-2'))
    vi.advanceTimersByTime(40_000)
    expect(host.has(1)).toBe(true)
    // Goes silent for a full 60s -> reclaimed.
    vi.advanceTimersByTime(20_000)
    expect(host.has(1)).toBe(false)
    expect(sent).toContainEqual(expect.objectContaining({ type: 'stream.cancel', stream: 1 }))

    // Direction B: sentEnd -> device keeps sending bytes every 40s.
    open(2)
    sockets[1]!.emit('end')
    vi.advanceTimersByTime(40_000)
    host.bytes(2, new Uint8Array([1, 2, 3]))
    vi.advanceTimersByTime(40_000)
    expect(host.has(2)).toBe(true)
    vi.advanceTimersByTime(20_000)
    expect(host.has(2)).toBe(false)
    expect(sent).toContainEqual(expect.objectContaining({ type: 'stream.cancel', stream: 2 }))
    host.close()
  })

  it('does not count time paused for slow-reader backpressure as silence', async () => {
    let buffered = 0
    let resolveDrain: (() => void) | null = null
    const { host, sockets, open } = createHarness({
      highWater: 10,
      buffered: () => buffered,
      drained: () =>
        new Promise<void>((resolve) => {
          resolveDrain = resolve
        }),
    })

    // Direction A: gotEnd, then transport backpressure pauses the socket for 5 minutes.
    open(1)
    host.end(1)
    buffered = 100
    sockets[0]!.emit('data', Buffer.from('payload'))
    expect(sockets[0]!.paused).toBe(true)
    vi.advanceTimersByTime(300_000)
    expect(host.has(1)).toBe(true)

    // Transport drains: timer starts fresh from resume, so 59.9s later it is still alive.
    buffered = 0
    resolveDrain!()
    await Promise.resolve()
    expect(sockets[0]!.paused).toBe(false)
    vi.advanceTimersByTime(59_999)
    expect(host.has(1)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(host.has(1)).toBe(false)

    // Direction B: sentEnd, then socket.write returns false (dev server reading slowly) for 5 minutes.
    open(2)
    sockets[1]!.emit('end')
    sockets[1]!.writeReturns = false
    host.bytes(2, new Uint8Array([9, 8, 7]))
    vi.advanceTimersByTime(300_000)
    expect(host.has(2)).toBe(true)

    // Once socket drains, the grace window begins.
    sockets[1]!.writeReturns = true
    sockets[1]!.emit('drain')
    vi.advanceTimersByTime(59_999)
    expect(host.has(2)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(host.has(2)).toBe(false)

    host.close()
  })

  it('never times out an open connection where neither side has ended', () => {
    const { host, sent, open } = createHarness()
    open(1)
    vi.advanceTimersByTime(3_600_000)
    expect(host.has(1)).toBe(true)
    expect(sent).toEqual([])
    host.close()
  })

  it('sends no cancel when both sides end cleanly and clears timers on drop/close', () => {
    const { host, sockets, sent, open } = createHarness()
    open(1)
    host.end(1)
    vi.advanceTimersByTime(30_000)
    sockets[0]!.emit('end')
    sockets[0]!.emit('close')
    expect(host.has(1)).toBe(false)
    expect(sent).toEqual([{ type: 'stream.end', stream: 1 }])

    // Advancing past original deadline must not send a stray cancel.
    vi.advanceTimersByTime(60_000)
    expect(sent).toEqual([{ type: 'stream.end', stream: 1 }])

    // Pending half-close timer is cleared on cancel / dropConnections / close.
    open(2)
    host.end(2)
    expect(vi.getTimerCount()).toBe(1)
    host.cancel(2)
    expect(vi.getTimerCount()).toBe(0)

    open(3)
    host.end(3)
    expect(vi.getTimerCount()).toBe(1)
    host.dropConnections()
    expect(vi.getTimerCount()).toBe(0)

    open(4)
    host.end(4)
    expect(vi.getTimerCount()).toBe(1)
    host.close()
    expect(vi.getTimerCount()).toBe(0)
  })
})

function hostForwards() {
  const sent: unknown[] = []
  const connected: string[] = []
  const sockets: FakeSocket[] = []
  const forwards = new HostForwards({
    send: (message) => sent.push(message),
    sendBytes: () => {},
    transport: { buffered: () => 0, drained: async () => {} },
    connect: (host, port) => {
      connected.push(`${host}:${port}`)
      const socket = new FakeSocket()
      sockets.push(socket)
      return socket as unknown as net.Socket
    },
    log: () => {},
  })
  return { forwards, sent, connected, sockets }
}

describe('HostForwards grants', () => {
  it('opens only a port the owner forwarded, for its scope', () => {
    const t = hostForwards()
    t.forwards.open(1, { sessionId: 's1', host: 'localhost', port: 5173 })
    expect(t.connected).toEqual([])
    expect(t.sent).toEqual([
      { type: 'stream.cancel', stream: 1, error: expect.objectContaining({ code: 'forbidden' }) },
    ])
    expect(t.forwards.grant('s1', 5173)).toBe(true)
    t.forwards.open(3, { sessionId: 's1', host: 'localhost', port: 5173 })
    // Another scope, or another address of the loopback, is no grant of it.
    t.forwards.open(5, { sessionId: 's2', host: 'localhost', port: 5173 })
    t.forwards.open(7, { sessionId: 's1', host: '127.0.0.1', port: 5173 })
    expect(t.connected).toEqual(['localhost:5173'])
    expect(t.forwards.has(3)).toBe(true)
    expect(t.forwards.has(5)).toBe(false)
  })

  it('takes a grant back with its connections', () => {
    const t = hostForwards()
    t.forwards.grant('', 3000)
    t.forwards.open(1, { sessionId: '', host: 'localhost', port: 3000 })
    t.forwards.revoke('', 3000)
    expect(t.sockets[0]!.destroyed).toBe(true)
    expect(t.forwards.has(1)).toBe(false)
    t.forwards.open(3, { sessionId: '', host: 'localhost', port: 3000 })
    expect(t.connected).toEqual(['localhost:3000'])
  })

  it('keeps as many grants as it may, and drops them with the session', () => {
    const t = hostForwards()
    for (let port = 2000; port < 2256; port++) expect(t.forwards.grant('', port)).toBe(true)
    expect(t.forwards.grant('', 3000)).toBe(false)
    expect(t.forwards.grant('', 2000)).toBe(true)
    t.forwards.close()
    t.forwards.open(1, { sessionId: '', host: 'localhost', port: 2000 })
    expect(t.connected).toEqual([])
  })
})

describe('ClientForwards listeners', () => {
  const servers: net.Server[] = []
  const clients: ClientForwards[] = []
  afterEach(async () => {
    for (const client of clients.splice(0)) client.closeAll()
    await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))))
  })

  const client = () => {
    const forwards = new ClientForwards({
      send: () => true,
      sendBytes: () => Promise.resolve(),
      nextStream: () => 1,
      log: () => {},
    })
    clients.push(forwards)
    return forwards
  }

  const freePort = async (): Promise<number> => {
    const server = net.createServer()
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as net.AddressInfo
    await new Promise((done) => server.close(done))
    return port
  }

  it('listens at the host’s own port when it is free, and at another when it is not', async () => {
    const forwards = client()
    const port = await freePort()
    expect(await forwards.listen('', { host: 'localhost', port })).toBe(port)
    const taken = net.createServer()
    servers.push(taken)
    await new Promise<void>((done) => taken.listen(0, '127.0.0.1', done))
    const busy = (taken.address() as net.AddressInfo).port
    const other = await forwards.listen('', { host: 'localhost', port: busy })
    expect(other).not.toBeNull()
    expect(other).not.toBe(busy)
  })

  it('stops one listener, which listens again when asked', async () => {
    const forwards = client()
    const port = await freePort()
    expect(await forwards.listen('s1', { host: 'localhost', port })).toBe(port)
    forwards.stopOne('s1', { host: 'localhost', port })
    await new Promise((done) => setTimeout(done, 20))
    expect(await forwards.listen('s1', { host: 'localhost', port })).toBe(port)
  })
})
