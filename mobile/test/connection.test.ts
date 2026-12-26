import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectionRoutes, dialPair } from '../src/connectionRoutes'
import { routeName } from '../src/linkInfo'
import type { Transport } from '@shared/remote/transport'
import { RELAY_URL } from '@shared/remote/relay'
import { RouteDiagnostics } from '../src/routeDiag'
import { RelayRegions } from '../src/relayRegions'
import signed from './regions-hk.json'
import { configureRegions, testRelay, afterGrace, relayTokens, RELAY_GRACE_MS } from '../src/relay'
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
  send = vi.fn()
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
  configureRegions(undefined, null)
  relayTokens(null)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('mobile connection races', () => {
  it('changes relay route identity for one computer and falls back with separate node timings', async () => {
    const catalog = new RelayRegions({ read: async () => '', write: async () => {} })
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(signed)))
    const open = vi.fn(async () => {})
    let fail!: () => void
    let id = ''
    configureRegions(catalog, {
      open: async (key) => {
        id = key
        await open()
      },
      send: async () => {},
      close: async () => {},
      addListener: (_, listener) => {
        fail = () => listener({ id, type: 'close', code: 1006 })
        return { remove() {} }
      },
    })
    relayTokens(async () => 'token')
    const host: SavedHost = { ...saved, route: 'relay', relayRegion: 'ash' }
    const note = vi.fn()
    const link = connectionRoutes(() => host, note, true)
    const first = link.routes()[0]!
    const second = options({ route: 'relay', relayRegion: 'hk' }).routes()[0]!
    expect(first.key).not.toBe(second.key)
    const dialing = first.dial()
    await vi.advanceTimersByTimeAsync(30)
    expect(new URL(sockets[0]!.url).origin).toBe(RELAY_URL.replace('https:', 'wss:'))
    expect(open).not.toHaveBeenCalled()
    sockets[0]!.dispatchEvent(new CloseEvent('close', { reason: 'DNS' }))
    await vi.advanceTimersByTimeAsync(8)
    sockets[1]!.dispatchEvent(new CloseEvent('close', { reason: 'connection refused' }))
    await vi.advanceTimersByTimeAsync(12)
    expect(open).toHaveBeenCalledOnce()
    fail()
    await expect(dialing).rejects.toMatchObject({ reason: 'unreachable' })
    expect(note.mock.calls[0]![0].entries).toEqual([
      expect.objectContaining({ label: expect.stringContaining('阿什本'), failure: 'dns', ms: 30 }),
      expect.objectContaining({ label: '阿什本（132.145.200.0）', failure: 'conn_refused', ms: 8 }),
      expect.objectContaining({ label: '香港（23.145.92.222:9443）', failure: 'tls', ms: 12 }),
    ])
    host.relayRegion = 'hk'
    expect(link.routes()[0]!.key).toBe(second.key)
    const diagnostics = new RouteDiagnostics()
    diagnostics.record(host.id, note.mock.calls[0]![0])
    expect(diagnostics.get(host.id).attempts.size).toBe(4)
    const fallback = link.routes()[0]!.dial()
    await vi.advanceTimersByTimeAsync(0)
    expect(open).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(2)
    fail()
    await vi.advanceTimersByTimeAsync(1)
    const main = sockets[2]!
    main.readyState = 1
    main.dispatchEvent(new Event('open'))
    main.dispatchEvent(new MessageEvent('message', { data: '{"type":"joined"}' }))
    const transport = await fallback
    expect(transport).toMatchObject({ region: '阿什本' })
    diagnostics.record(host.id, note.mock.calls[1]![0])
    expect(diagnostics.get(host.id).attempts.get('https://132.145.200.0')).toMatchObject({
      ms: 8,
      failure: 'conn_refused',
    })
    expect(diagnostics.get(host.id).attempts.get(RELAY_URL)?.ok).toBe(true)
    transport.close()
    main.dispatchEvent(new CloseEvent('close'))
    host.relayRegion = null
    expect(link.routes()[0]!.key).toBe('relay')
    const testing = testRelay(host.relay!, 'hk')
    await vi.advanceTimersByTimeAsync(4)
    fail()
    for (const socket of sockets.slice(3)) socket.dispatchEvent(new CloseEvent('close'))
    const results = (await testing).entries
    expect(results.map((r) => r.label)).toEqual([
      '香港（23.145.92.222:9443）',
      expect.stringContaining('阿什本'),
      '阿什本（132.145.200.0）',
    ])
  })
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
  it('tries the relay if the socket opens but the local handshake stalls on another network', async () => {
    const token = vi.fn(async () => null)
    relayTokens(token)
    const routes = options().routes()
    const direct = routes[0]!.dial()
    const relay = routes[2]!.dial().catch(() => null)
    sockets[0]!.readyState = 1
    sockets[0]!.dispatchEvent(new Event('open'))
    const local = await direct
    expect(token).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(600)
    expect(token).toHaveBeenCalledOnce()
    await relay
    local.close()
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
