import { afterEach, describe, expect, it, vi } from 'vitest'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import { hostRegions, verifyRegionList } from '@shared/remote/relay-regions'
import { RelayRegions, regionUrls, officialRegions } from '../src/relayRegions'
import { configureRegions, dialRelayTo, relayTokens, relayUrls } from '../src/relay'
import { relayRuleHosts, relayNodeLabel, relayChoices } from '../src/routeDiag'
import type { PinnedSockets } from '../src/pinnedSocket'
import signed from './regions-hk.json'
import deployment from '../../cloud/deploy/regions.signed.json'
import { planRelay } from '../src/relayPlan'

// Public /v1/regions responses. These must verify under the actual built-in keys.
const older = {
  key: 'r1',
  payload:
    'eyJ2IjoxLCJzZXJpYWwiOjEsImlzc3VlZEF0IjoxNzk0OTU2MjY4NDg0LCJwbGFjZSI6eyJjb3VudHJ5IjpudWxsLCJhc24iOm51bGx9LCJyZWdpb25zIjpbeyJpZCI6ImFzaCIsIm5hbWUiOiJBc2hidXJuIiwiY291bnRyeSI6IlVTIiwidXJsIjoiaHR0cHM6Ly9odWxpLjEzMi0xNDUtMjAwLTAuc3NsaXAuaW8iLCJzdGF0ZSI6ImFjdGl2ZSJ9XSwic3R1biI6W119',
  signature:
    '3E9mST3WQGQOamtXWCjM744XTFR5UsWT-eOU1QjwZ0KyuAMSQZNIJU1jR12KHagX2SZGcfwnOS8-PiDF5y2PBw',
}
const hk = 'https://23.145.92.222:9443'
const relay: HostRelay = {
  id: 'b2ydzmmtqcr7m66ylx5ohdilui',
  urls: [RELAY_URL, 'https://evil.132-145-200-0.sslip.io', 'https://unlisted.example'],
  pin: 'host-supplied',
}

function setup(initial = '', payload: unknown = signed) {
  const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  const fetch = vi.fn(async () => new Response(JSON.stringify(payload)))
  vi.stubGlobal('fetch', fetch)
  const catalog = new RelayRegions({ read: async () => initial, write })
  return { catalog, write, fetch }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  relayTokens(null)
  configureRegions(undefined, null)
})

describe('Kite Cloud region interoperability', () => {
  const common: HostRelay = {
    ...relay,
    groups: ['community'],
    policy: { mode: 'priority', order: ['community'] },
  }
  const message = (list: unknown) => ({
    type: 'relay.regions',
    list,
    regions: [{ id: 'hk', rtt: 42 }],
  })

  it('joins the same pinned Hong Kong edge as a desktop on the default community pool', async () => {
    const list = await verifyRegionList(deployment, RELAY_URL)
    expect(list?.serial).toBeGreaterThan(2)
    const desktop = hostRegions({ main: RELAY_URL, own: list!, group: 'community', preferred: [] })
    const { catalog } = setup('', deployment)
    const regions = await catalog.ready()
    const endpoints = planRelay(common, regions, new Map(), 'hk').endpoints
    expect(desktop.map((r) => r.url)).toEqual([RELAY_URL, hk])
    expect(endpoints.map((r) => r.url)).toEqual([hk, RELAY_URL])
    expect(endpoints[0]?.pin).toBe(desktop[1]?.pin)
    expect(endpoints[0]?.pin).toBeTruthy()
    expect(relayChoices(common, regions).map((r) => r.id)).toContain('hk')
    expect(planRelay({ ...common, groups: [] }, regions, new Map(), 'hk').endpoints).toEqual([])
    expect(
      planRelay({ ...common, groups: ['official'] }, regions, new Map(), 'hk').endpoints,
    ).toEqual([])
    const unmarked = regions.map((r) => {
      const copy = { ...r }
      delete copy.operator
      return copy
    })
    expect(planRelay(common, unmarked, new Map(), 'hk').endpoints.map((e) => e.url)).toEqual([
      RELAY_URL,
    ])
  })

  it('accepts only verified, newer lists from a paired host and rejects a stale web response', async () => {
    const { catalog, write } = setup(JSON.stringify({ signed, checked: Date.now() }), signed)
    await catalog.forwarded(message({ ...deployment, signature: 'not-a-signature' }))
    expect(write).not.toHaveBeenCalled()
    expect(relayChoices(common, catalog.current()).map((r) => r.id)).not.toContain('hk')
    await catalog.forwarded(message(deployment))
    await catalog.forwarded(message(deployment))
    await catalog.refresh()
    await catalog.forwarded(message(signed))
    expect(write).toHaveBeenCalledOnce()
    expect(relayChoices(common, catalog.current()).map((r) => r.id)).toContain('hk')
  })

  it('does not let a host refresh an expired list by replaying it', async () => {
    const { catalog, write } = setup(
      JSON.stringify({ signed: deployment, checked: Date.now() - 25 * 3600_000 }),
    )
    await catalog.forwarded(message(deployment))
    expect(catalog.current()).toEqual([])
    expect(write).not.toHaveBeenCalled()
  })

  it('checks the main IP with system TLS and no credentials when DNS fails', async () => {
    const { catalog, fetch } = setup('', deployment)
    fetch.mockRejectedValueOnce(new Error('DNS'))
    await catalog.refresh()
    expect(fetch).toHaveBeenLastCalledWith(
      'https://132.145.200.0/v1/regions',
      expect.objectContaining({ credentials: 'omit' }),
    )
    expect(catalog.current().map((r) => r.id)).toContain('hk')
  })
})

describe('mobile official relay catalog', () => {
  it('verifies without WebCrypto, coalesces refreshes, and supplements a domain-only welcome', async () => {
    const desktop = await verifyRegionList(signed, RELAY_URL)
    vi.stubGlobal('crypto', {})
    const { catalog, write, fetch } = setup()
    await Promise.all([catalog.refresh(), catalog.refresh(), catalog.ready()])
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      RELAY_URL + '/v1/regions',
      expect.objectContaining({ credentials: 'omit' }),
    )
    expect(write).toHaveBeenCalledTimes(1)
    expect(catalog.current()).toEqual(desktop!.regions)
    expect(regionUrls(relay, catalog.current(), new Map())).toEqual([hk, RELAY_URL])
    expect(regionUrls({ ...relay, groups: ['community'] }, catalog.current(), new Map())).toEqual([
      RELAY_URL,
    ])
    expect(
      regionUrls(
        relay,
        catalog.current(),
        new Map([
          [hk, 350],
          [RELAY_URL, 60],
        ]),
      ),
    ).toEqual([RELAY_URL, hk])
  })
  it('prefers a signed active official id over latency while keeping fallback routes', async () => {
    const { catalog } = setup()
    const regions = await catalog.ready()
    const times = new Map([
      [hk, 900],
      [RELAY_URL, 10],
    ])
    expect(regionUrls(relay, regions, times, 'hk')).toEqual([hk, RELAY_URL])
    expect(regionUrls(relay, regions, new Map(), 'ash')).toEqual([RELAY_URL, hk])
    expect(regionUrls(relay, regions, times, 'unknown')).toEqual([RELAY_URL, hk])
    expect(regionUrls(relay, regions, times, 'https://attacker.test')).toEqual([RELAY_URL, hk])
    expect(regionUrls({ ...relay, groups: ['community'] }, regions, times, 'hk')).toEqual([
      RELAY_URL,
    ])
    expect(officialRegions(regions).map((r) => r.id)).toEqual(['ash', 'hk'])
    const probe = { ...regions[1]!, state: 'probe' as const }
    expect(regionUrls(relay, [probe], times, 'hk')).toEqual([RELAY_URL])
    expect(relayRuleHosts([probe])).not.toContain('23.145.92.222')
    expect(relayRuleHosts(regions)).toEqual([
      new URL(RELAY_URL).hostname,
      '132.145.200.0',
      '23.145.92.222',
    ])
    expect(relayNodeLabel(hk, regions)).toBe('香港（23.145.92.222:9443）')
    expect(relayNodeLabel(RELAY_URL, regions)).toContain('阿什本')
    expect(relayNodeLabel('https://132.145.200.0', regions)).toBe('阿什本（132.145.200.0）')
  })
  it('keeps a verified list in memory on a failed asynchronous cache write', async () => {
    const { catalog, write } = setup()
    write.mockRejectedValueOnce(new Error('disk full'))
    await catalog.refresh()
    expect(catalog.current().map((r) => r.id)).toEqual(['ash', 'hk'])
  })
  it('rejects probe and community entries, even when advertised first', async () => {
    const { catalog } = setup()
    const edge = (await catalog.ready()).find((r) => r.url === hk)!
    for (const override of [
      { state: 'probe' as const },
      { group: 'community' as const },
      { group: undefined },
    ]) {
      expect(regionUrls({ ...relay, urls: [hk] }, [{ ...edge, ...override }], new Map())).toEqual([
        RELAY_URL,
      ])
    }
  })
  it.each([
    { ...signed, key: 'unknown' },
    { ...signed, signature: 'A' + signed.signature.slice(1) },
    { ...signed, payload: older.payload },
    {},
    null,
  ])('rejects forged cached and remote lists %#', async (bad) => {
    const { catalog, write } = setup(JSON.stringify({ signed: bad, checked: Date.now() }), bad)
    expect(await catalog.ready()).toEqual([])
    expect(write).not.toHaveBeenCalled()
  })
  it('restores and rechecks a cached list, rejects rollback even after expiry', async () => {
    vi.useFakeTimers()
    const first = setup('invalid JSON')
    await first.catalog.refresh()
    const cached = first.write.mock.calls[0]![0]
    const second = setup(cached, older)
    await second.catalog.refresh()
    expect(second.catalog.current().map((r) => r.id)).toEqual(['ash', 'hk'])
    vi.advanceTimersByTime(24 * 3600_000)
    await second.catalog.refresh()
    expect(second.catalog.current()).toEqual([])
    expect(second.write).not.toHaveBeenCalled()
    const cold = setup(cached, older)
    expect(await cold.catalog.ready()).toEqual([])
  })
  it('does not block a cached dial on a fetch; caps the cold wait and aborts a hung fetch', async () => {
    vi.useFakeTimers()
    for (const cached of [true, false]) {
      const { catalog, fetch } = setup(
        cached ? JSON.stringify({ signed, checked: Date.now() }) : '',
      )
      fetch.mockImplementation(
        () =>
          new Promise((_, reject) => {
            const signal = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].signal!
            signal.addEventListener('abort', () => reject(new Error('timeout')))
          }),
      )
      const start = Date.now()
      const available = catalog.ready()
      if (!cached) await vi.advanceTimersByTimeAsync(650)
      expect((await available).length).toBe(cached ? 2 : 0)
      expect(Date.now() - start).toBe(cached ? 0 : 650)
      await vi.advanceTimersByTimeAsync(5000)
      expect(vi.getTimerCount()).toBe(0)
    }
  })
})

describe('pinned mobile socket', () => {
  it('takes the pin only from the signed list, sends after open, carries binary messages and detaches', async () => {
    vi.useFakeTimers()
    const { catalog } = setup()
    const remove = vi.fn()
    let emit!: (e: Record<string, unknown>) => void
    let socket = ''
    const open = vi.fn(async (id: string) => {
      socket = id
    })
    const send = vi.fn(async () => {})
    const close = vi.fn(async () => {})
    const bridge = {
      addListener: (_name: string, listener: typeof emit) => {
        emit = listener
        return { remove }
      },
      open,
      send,
      close,
    }
    configureRegions(catalog, bridge as unknown as PinnedSockets)
    relayTokens(async () => 'short-lived-token')
    const joined = dialRelayTo(relay)
    await vi.advanceTimersByTimeAsync(0)
    expect(open).toHaveBeenCalledWith(
      socket,
      hk.replace('https', 'wss') + '/v1/hosts/' + relay.id + '/connect',
      catalog.current()[1]!.pin,
    )
    expect(send).not.toHaveBeenCalled()
    emit({ id: socket, type: 'open' })
    expect(send).toHaveBeenCalledWith(socket, expect.stringContaining('short-lived-token'), false)
    emit({ id: socket, type: 'message', text: '{"type":"joined"}' })
    const transport = await joined
    expect(transport.region).toBe('香港')
    const message = vi.fn()
    transport.onMessage(message)
    transport.send(new Uint8Array([0, 255, 1]))
    expect(send).toHaveBeenLastCalledWith(socket, 'AP8B', true)
    emit({ id: socket, type: 'message', binary: 'AP8B' })
    expect(message).toHaveBeenCalledWith(new Uint8Array([0, 255, 1]))
    transport.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(remove).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('never opens an ordinary socket for a pinned IP when the native module is missing', async () => {
    vi.useFakeTimers()
    const { catalog } = setup()
    configureRegions(catalog, null)
    relayTokens(async () => 'token')
    const tried: string[] = []
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor(url: string) {
          tried.push(new URL(url).host)
          throw Error('offline')
        }
      },
    )
    await expect(dialRelayTo(relay)).rejects.toMatchObject({ reason: 'unreachable' })
    expect(tried).toEqual([new URL(RELAY_URL).host, '132.145.200.0'])
    expect(relayUrls(relay)).toContain(hk)
  })
})
