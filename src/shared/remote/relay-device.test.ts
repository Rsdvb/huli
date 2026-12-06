// Huli: the device's relay dial races the address an sslip.io name spells beside the name, and
// opens a fresh socket beside one that has not joined in a while; the first to join wins, and the
// join always reports the relay as the caller named it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { relayIpAlias } from './relay'
import { dialRelay, RELAY_ALIAS_MS, RELAY_HEDGE_MS } from './relay-device'

const NAME = 'https://huli.132-145-200-0.sslip.io'
const ADDRESS = 'https://132.145.200.0'
const ID = 'a'.repeat(26)

/** A WebSocket the test opens, joins and closes by hand. */
class FakeSocket {
  readonly OPEN = 1
  readyState = 0
  readonly sent: string[] = []
  closed = false
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(
    readonly url: string,
    readonly pin: string | undefined,
  ) {}

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.listeners.get(type)
    if (!set) this.listeners.set(type, (set = new Set()))
    set.add(listener)
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  send(text: string): void {
    this.sent.push(text)
  }

  close(): void {
    if (this.closed) return
    this.end(1000)
  }

  open(): void {
    this.readyState = 1
    this.emit('open', {})
  }

  join(): void {
    this.emit('message', { data: JSON.stringify({ type: 'joined' }) })
  }

  end(code: number): void {
    this.closed = true
    this.readyState = 3
    this.emit('close', { code })
  }

  private emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }
}

function sockets() {
  const opened: FakeSocket[] = []
  return {
    opened,
    openSocket: (url: string, pin?: string) => {
      const socket = new FakeSocket(url, pin)
      opened.push(socket)
      return socket as unknown as WebSocket
    },
    to: (origin: string) =>
      opened.filter((socket) => socket.url.startsWith(origin.replace(/^http/, 'ws'))),
  }
}

describe("the relay's address beside its name", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('spells the address of an sslip.io name, and of nothing else', () => {
    expect(relayIpAlias(NAME)).toBe(ADDRESS)
    expect(relayIpAlias('https://132-145-200-0.sslip.io:8443')).toBe('https://132.145.200.0:8443')
    expect(relayIpAlias('http://huli.132-145-200-0.sslip.io')).toBeNull()
    expect(relayIpAlias('https://huli.example.com')).toBeNull()
    expect(relayIpAlias('https://huli.300-1-1-1.sslip.io')).toBeNull()
    expect(relayIpAlias('https://huli.01-1-1-1.sslip.io')).toBeNull()
    expect(relayIpAlias('https://huli.1-1-1-1.sslip.io.evil.com')).toBeNull()
  })

  it('joins through the address when the name stalls, reporting the relay by its name', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    expect(s.to(NAME)).toHaveLength(1)
    expect(s.to(ADDRESS)).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(RELAY_ALIAS_MS)
    const address = s.to(ADDRESS)
    expect(address).toHaveLength(1)
    address[0]!.open()
    expect(JSON.parse(address[0]!.sent[0]!)).toMatchObject({ type: 'connect', token: 't' })
    address[0]!.join()
    await expect(result).resolves.toMatchObject({ kind: 'joined', relay: NAME, entry: 'address' })
    // The name's socket that never answered goes.
    expect(s.to(NAME)[0]!.closed).toBe(true)
  })

  it('dials the address at once when the name fails before its turn', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    // As a DNS failure: closed without ever opening.
    s.to(NAME)[0]!.end(1006)
    expect(s.to(ADDRESS)).toHaveLength(1)
    s.to(ADDRESS)[0]!.open()
    s.to(ADDRESS)[0]!.join()
    await expect(result).resolves.toMatchObject({ kind: 'joined', relay: NAME, entry: 'address' })
  })

  it('takes the name when it joins first, and closes the address', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    await vi.advanceTimersByTimeAsync(RELAY_ALIAS_MS)
    s.to(NAME)[0]!.open()
    s.to(NAME)[0]!.join()
    await expect(result).resolves.toMatchObject({ kind: 'joined', relay: NAME, entry: 'name' })
    expect(s.to(ADDRESS)[0]!.closed).toBe(true)
  })

  it('settles on a refusal without waiting for the address, which would hear the same', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    await vi.advanceTimersByTimeAsync(RELAY_ALIAS_MS)
    s.to(NAME)[0]!.open()
    s.to(NAME)[0]!.end(4403)
    await expect(result).resolves.toEqual({ kind: 'forbidden' })
    expect(s.to(ADDRESS)[0]!.closed).toBe(true)
  })

  it('fails only once both ways failed', async () => {
    const s = sockets()
    let settled = false
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    void result.then(() => (settled = true))
    s.to(NAME)[0]!.end(1006)
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    s.to(ADDRESS)[0]!.end(1006)
    await expect(result).resolves.toEqual({ kind: 'unreachable' })
  })

  it("checks the address by the signed list's pin when it gives one", async () => {
    const s = sockets()
    void dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
      addressPin: (relay) => (relay === NAME ? 'P'.repeat(43) : undefined),
    })
    await vi.advanceTimersByTimeAsync(RELAY_ALIAS_MS)
    expect(s.to(NAME)[0]!.pin).toBeUndefined()
    expect(s.to(ADDRESS)[0]!.pin).toBe('P'.repeat(43))
  })

  it('never dials an address for an own relay, an IP region, or when turned off', async () => {
    for (const relays of [
      [{ url: NAME, token: null }],
      [{ url: 'https://203.0.113.7:7443', pin: 'P'.repeat(43) }],
    ]) {
      const s = sockets()
      void dialRelay({
        relays,
        id: ID,
        token: 't',
        openSocket: s.openSocket,
        timeoutMs: 15_000,
        hedgeMs: 0,
      })
      await vi.advanceTimersByTimeAsync(RELAY_ALIAS_MS * 4)
      expect(s.opened).toHaveLength(1)
    }
    const s = sockets()
    void dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
      addressPin: null,
      hedgeMs: 0,
    })
    await vi.advanceTimersByTimeAsync(RELAY_ALIAS_MS * 4)
    expect(s.opened).toHaveLength(1)
  })
})

describe('a fresh socket beside a slow one', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const RELAY = 'https://relay.example.com'

  it('opens a second socket to a relay that has not joined in time, and takes whichever joins', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [RELAY],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    s.opened[0]!.open()
    await vi.advanceTimersByTimeAsync(RELAY_HEDGE_MS - 1)
    expect(s.opened).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(s.opened).toHaveLength(2)
    s.opened[1]!.open()
    s.opened[1]!.join()
    await expect(result).resolves.toMatchObject({ kind: 'joined', relay: RELAY, hedged: true })
    expect(s.opened[0]!.closed).toBe(true)
  })

  it('opens no second socket once the first joined or failed', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [RELAY],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    s.opened[0]!.open()
    s.opened[0]!.join()
    await expect(result).resolves.toMatchObject({ kind: 'joined', hedged: false })
    await vi.advanceTimersByTimeAsync(RELAY_HEDGE_MS * 2)
    expect(s.opened).toHaveLength(1)
  })

  it('opens at most two in one try, and still fails once every socket failed', async () => {
    const s = sockets()
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
    })
    await vi.advanceTimersByTimeAsync(RELAY_HEDGE_MS * 3)
    // The name, its address, and one fresh socket beside each.
    expect(s.opened).toHaveLength(4)
    for (const socket of s.opened) socket.end(1006)
    await expect(result).resolves.toEqual({ kind: 'unreachable' })
  })

  it('reports each relay once in the day’s report, however many sockets it took', async () => {
    const s = sockets()
    const attempts: string[] = []
    const result = dialRelay({
      relays: [NAME],
      id: ID,
      token: 't',
      openSocket: s.openSocket,
      timeoutMs: 15_000,
      attempted: (relay, outcome) => attempts.push(`${relay} ${outcome}`),
    })
    await vi.advanceTimersByTimeAsync(RELAY_HEDGE_MS * 3)
    for (const socket of s.opened) socket.end(1006)
    await result
    expect(attempts).toEqual([`${NAME} unreachable`])
  })
})
