import { afterEach, describe, expect, it, vi } from 'vitest'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import { verifyRegionList } from '@shared/remote/relay-regions'
import { relayUpdate } from '../src/hostRecord'
import type { PinnedSockets } from '../src/pinnedSocket'
import { configureRegions, dialRelayTo, relayTokens, testRelay } from '../src/relay'
import { ownNodes, planRelay } from '../src/relayPlan'
import { RelayRegions } from '../src/relayRegions'
import { relayChoices, relayReadiness, relayRuleHosts, relayTokenText } from '../src/routeDiag'
import signed from './regions-hk.json'

const id = 'b2ydzmmtqcr7m66ylx5ohdilui'
const home = { url: 'https://home.example:9443', name: '家里' }
const spare = { url: 'https://spare.example', pin: 'A'.repeat(43) }
const own: HostRelay = { id, urls: [], own: home, owns: [home, spare], groups: [] }
const mixed: HostRelay = {
  ...own,
  urls: [RELAY_URL, 'https://not-listed.example'],
  groups: ['official', 'community'],
  policy: {
    mode: 'priority',
    order: ['own:' + spare.url, 'official', 'own:' + home.url, 'community'],
  },
}

function bridge(fail: string[] = []) {
  type Listener = Parameters<PinnedSockets['addListener']>[1]
  const listeners = new Set<Listener>()
  const emit = (event: Parameters<Listener>[0]) => {
    for (const listener of listeners) listener(event)
  }
  const calls: { origin: string; pin: string; connect?: Record<string, unknown> }[] = []
  const sockets = new Map<string, (typeof calls)[number]>()
  const native: PinnedSockets = {
    systemTrust: true,
    addListener(_, listener) {
      listeners.add(listener)
      return { remove: () => listeners.delete(listener) }
    },
    async open(key, url, pin) {
      const origin = new URL(url).origin.replace('wss:', 'https:')
      const entry = { origin, pin }
      calls.push(entry)
      sockets.set(key, entry)
      queueMicrotask(() => emit({ id: key, type: 'open' }))
    },
    async close(key) {
      sockets.delete(key)
    },
    async send(key, text) {
      const socket = sockets.get(key)!
      socket.connect = JSON.parse(text)
      queueMicrotask(() =>
        emit(
          fail.includes(socket.origin)
            ? { id: key, type: 'close', code: 4404 }
            : { id: key, type: 'message', text: '{"type":"joined"}' },
        ),
      )
    },
  }
  return { native, calls, listeners }
}

afterEach(() => {
  configureRegions(undefined, null)
  relayTokens(null)
})

describe('own relay authorization and routing', () => {
  it.each([own, { id, urls: [home.url] }, { id, urls: [], own: home }])(
    'connects and tests without consulting cloud credentials or regions %#',
    async (relay) => {
      const { native, calls, listeners } = bridge()
      const read = vi.fn(async () => '')
      const tokens = vi.fn(async () => 'never-send-this')
      configureRegions(new RelayRegions({ read, write: async () => {} }), native)
      relayTokens(tokens)
      expect(relayReadiness({ relay }, false)).toBe('ready')
      expect(relayReadiness({ relay, route: 'direct' }, false)).toBe('direct_only')
      const transport = await dialRelayTo(relay)
      expect(transport.region).toContain('自建中转')
      transport.close()
      const tested = await testRelay(relay)
      expect(tested.token).toBe('not_required')
      expect(relayTokenText(tested.token)).toContain('不需要')
      expect(tested.entries.map((entry) => entry.key)).toEqual(ownNodes(relay).map((e) => e.url))
      expect(tested.entries.every((e) => e.ok && e.label?.includes('自建中转'))).toBe(true)
      expect(tokens).not.toHaveBeenCalled()
      expect(read).not.toHaveBeenCalled()
      expect(calls.every((e) => e.connect?.type === 'connect' && !('token' in e.connect))).toBe(
        true,
      )
      expect(listeners.size).toBe(0)
    },
  )

  it('skips only cloud while signed out, tries a preferred own node first and falls back', async () => {
    const { native, calls } = bridge([home.url])
    configureRegions(undefined, native)
    const notes = vi.fn()
    const transport = await dialRelayTo(mixed, undefined, notes, 'own:' + home.url)
    expect(calls.map((e) => [e.origin, e.pin])).toEqual([
      [home.url, ''],
      [spare.url, spare.pin],
    ])
    expect(transport.region).toContain('spare.example')
    expect(notes.mock.calls[0]![0].entries[0].label).toContain('自建中转 · 家里')
    transport.close()
    const result = await testRelay(mixed)
    expect(result.token).toBe('signed_out')
    expect(result.entries.map((e) => e.ok)).toEqual([true, false])
  })

  it('uses the token only for cloud, even when both kinds are dialed in one race', async () => {
    const { native, calls } = bridge([home.url, spare.url])
    configureRegions(undefined, native)
    relayTokens(async () => 'cloud-only')
    const transport = await dialRelayTo(mixed)
    expect(calls.map((e) => [e.origin, e.connect?.token])).toEqual([
      [spare.url, undefined],
      [home.url, undefined],
      [RELAY_URL, 'cloud-only'],
    ])
    transport.close()
  })

  it('orders signed regions and own slots by priority or timings, respecting groups', async () => {
    const regions = (await verifyRegionList(signed, RELAY_URL))!.regions
    const hk = regions.find((r) => r.id === 'hk')!
    const times = new Map([
      [home.url, 5],
      [hk.url, 20],
      [RELAY_URL, 90],
      [spare.url, 800],
    ])
    const urls = (relay: HostRelay, pref?: string) =>
      planRelay(relay, regions, times, pref).endpoints.map((e) => e.url)
    expect(urls(mixed)).toEqual([spare.url, hk.url, home.url, RELAY_URL])
    expect(urls(mixed, 'ash')[0]).toBe(RELAY_URL)
    expect(urls({ ...mixed, groups: ['official'] })).toEqual([spare.url, hk.url, home.url])
    expect(urls({ ...mixed, groups: ['community'] })).toEqual([spare.url, home.url, RELAY_URL])
    expect(urls({ ...mixed, policy: { mode: 'auto', order: [] } })).toEqual([
      home.url,
      hk.url,
      RELAY_URL,
      spare.url,
    ])
    expect(relayChoices(mixed, regions).map((e) => e.title)).toEqual([
      '自建中转 · spare.example',
      '官方中转 · 香港',
      '自建中转 · 家里',
      '官方中转 · 阿什本',
    ])
    expect(relayRuleHosts(regions, own)).toEqual(['home.example', 'spare.example'])
  })

  it('never trusts slots, preferences, bad origins, or new endpoints and pins in live updates', async () => {
    const slot = 'own:https://unapproved.example'
    const relay = { ...own, policy: { mode: 'priority' as const, order: [slot] } }
    expect(planRelay(relay, [], new Map(), slot).endpoints.map((e) => e.url)).toEqual([
      home.url,
      spare.url,
    ])
    for (const url of [
      'http://plain.example',
      'https://user@home.example',
      'https://home.example/path',
      RELAY_URL,
      'https://132.145.200.0',
    ]) {
      expect(ownNodes({ id, urls: [], own: { url } })).toEqual([])
    }
    const live = relayUpdate(own, {
      type: 'relay.own',
      own: null,
      owns: [
        { ...spare, rtt: 20 },
        { url: 'https://unapproved.example', rtt: null },
        { ...home, pin: spare.pin, rtt: null },
      ],
      groups: [],
      policy: relay.policy,
    })
    expect(live?.owns).toEqual([spare])
    expect(live?.policy).toEqual(relay.policy)
    expect(relayUpdate(own, { type: 'relay', relay: null })).toBeNull()
    expect(
      relayUpdate(own, { type: 'relay', relay: { id, urls: ['https://unapproved.example'] } }),
    ).toBeNull()
    await expect(dialRelayTo(own)).rejects.toMatchObject({ reason: 'unreachable' })
  })
})
