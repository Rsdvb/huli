import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectionRoutes, dialPair } from '../src/connectionRoutes'
import { routeName } from '../src/linkInfo'
import type { Transport } from '@shared/remote/transport'
import { RELAY_URL } from '@shared/remote/relay'
import { afterGrace, relayTokens, RELAY_GRACE_MS } from '../src/relay'
import type { SavedHost } from '../src/savedHost'

const saved: SavedHost = {
  id: 'a',
  hostKey: 'key',
  name: 'desktop',
  deviceName: 'phone',
  addresses: [
    { host: '100.64.0.1', port: 1234 },
    { host: '192.168.0.1', port: 1234 },
  ],
  relay: { id: 'b2ydzmmtqcr7m66ylx5ohdilui', urls: [RELAY_URL] },
}
function options(extra: Partial<SavedHost> = {}) {
  return connectionRoutes(() => ({ ...saved, ...extra }), vi.fn(), true)
}
const sockets: Socket[] = []
class Socket extends EventTarget {
  CONNECTING = 0
  OPEN = 1
  readyState = 0
  constructor(readonly url: string) {
    super()
    sockets.push(this)
  }
  fail() {
    this.dispatchEvent(new Event('error'))
  }
  close = vi.fn(() => {
    this.readyState = 3
  }) // Android may deliver close much later.
}

beforeEach(() => {
  vi.useFakeTimers()
  sockets.length = 0
  vi.stubGlobal('WebSocket', Socket)
})
afterEach(() => {
  relayTokens(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('mobile connection races', () => {
  it('displays route and region separately', () => {
    expect(routeName({ kind: 'direct', address: saved.addresses[1]! })).toBe('直连 · 局域网')
    expect(routeName({ kind: 'relay', region: '香港' })).toBe('中转 · 香港')
  })
  it('starts the relay at the last refusal in both pairing and HostLink', async () => {
    for (const pairing of [false, true]) {
      sockets.length = 0
      const token = vi.fn(async () => null)
      relayTokens(token)
      const link = options()
      const start = Date.now()
      const settled = Promise.allSettled(
        pairing ? [link.dial()] : link.routes().map((r) => r.dial()),
      )
      expect(sockets).toHaveLength(2)
      sockets[0]!.fail()
      await vi.advanceTimersByTimeAsync(35)
      expect(token).not.toHaveBeenCalled()
      sockets[1]!.fail()
      await vi.advanceTimersByTimeAsync(0)
      expect(token).toHaveBeenCalledOnce()
      expect(Date.now() - start).toBe(35)
      await settled
      expect(vi.getTimerCount()).toBe(0)
    }
  })
  it('does not let an unrelated open direct link suppress pairing over relay', async () => {
    const token = vi.fn(async () => null)
    relayTokens(token)
    const connected = dialPair([saved.addresses[0]!])
    sockets[0]!.readyState = 1
    sockets[0]!.dispatchEvent(new Event('open'))
    const other = await connected
    try {
      await expect(dialPair([], saved.relay)).rejects.toMatchObject({ reason: 'signed_out' })
      expect(token).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      other.close()
    }
  })
  it('counts only routes actually dialed and reacts to a failed direct handshake', async () => {
    const token = vi.fn(async () => null)
    relayTokens(token)
    const routes = options().routes()
    const direct = routes[0]!.dial()
    const relay = routes[2]!.dial().catch(() => null)
    sockets[0]!.readyState = 1
    sockets[0]!.dispatchEvent(new Event('open'))
    await direct
    expect(token).not.toHaveBeenCalled()
    sockets[0]!.dispatchEvent(new Event('close'))
    await relay
    expect(token).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('aborts direct timeouts and grace without waiting for a native close', async () => {
    const controller = new AbortController()
    const dialing = Promise.allSettled(
      options()
        .routes()
        .map((r) => r.dial(controller.signal)),
    )
    controller.abort()
    expect((await dialing).every((r) => r.status === 'rejected')).toBe(true)
    expect(sockets.every((s) => s.close.mock.calls.length === 1)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('preserves grace for slow addresses and cancels late relay starts', async () => {
    const dial = vi.fn(async () => ({}) as Transport)
    const grace = afterGrace(dial, { now: false, direct: () => false })
    const pending = grace()
    await vi.advanceTimersByTimeAsync(RELAY_GRACE_MS - 1)
    expect(dial).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    const controller = new AbortController()
    const canceled = grace(controller.signal)
    controller.abort()
    await expect(canceled).rejects.toMatchObject({ reason: 'aborted' })
    await expect(grace(controller.signal)).rejects.toMatchObject({ reason: 'aborted' })
    expect(dial).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('keeps preferences separate and honors manual picks and remembered direct address', async () => {
    const token = vi.fn(async () => null)
    relayTokens(token)
    const a = options({ lastRoute: 'relay' })
    const b = options({ id: 'b', lastAddress: saved.addresses[1] })
    expect(b.routes()[0]!.key).toBe('192.168.0.1:1234')
    const controller = new AbortController()
    const pending = Promise.allSettled(
      [...a.routes(), ...b.routes()].map((r) => r.dial(controller.signal)),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(token).toHaveBeenCalledOnce()
    controller.abort()
    await pending
    expect(
      options({ route: 'direct', lastRoute: 'relay' })
        .routes()
        .map((r) => r.relay),
    ).toEqual([false, false])
    expect(
      options({ route: 'relay' })
        .routes()
        .map((r) => r.relay),
    ).toEqual([true])
    expect(vi.getTimerCount()).toBe(0)
  })
})
