// Only the paired host can supply an own origin. Neither a policy slot nor
// the saved preference can add an endpoint or change how it authenticates.
import { isRelayPin, ownRelayProblem } from '@shared/remote/own-relay'
import {
  hostOwnRelays,
  isOwnRelay,
  RELAY_URL,
  relayIpAlias,
  type HostRelay,
  type OwnRelayEndpoint,
} from '@shared/remote/relay'
import type { RelayEndpoint } from '@shared/remote/relay-device'
import type { ListedRegion } from '@shared/remote/relay-regions'
import { regionUrls } from './relayRegions'

export function ownNodes(relay: HostRelay): OwnRelayEndpoint[] {
  // Only the single-origin legacy form infers an own endpoint from urls.
  if (!relay.own && !relay.owns?.length && relay.urls.length !== 1) return []
  return hostOwnRelays(relay, RELAY_URL).filter(
    ({ url, pin }) =>
      url.startsWith('https://') &&
      ownRelayProblem(url) === null &&
      url !== relayIpAlias(RELAY_URL) &&
      (pin === undefined || isRelayPin(pin)),
  )
}

export function cloudEnabled(relay: HostRelay): boolean {
  if (relay.groups) return relay.groups.length > 0
  return !isOwnRelay(relay, RELAY_URL) && relay.urls.includes(RELAY_URL)
}

export interface RelayPlan {
  mode: 'priority' | 'auto'
  endpoints: RelayEndpoint[]
}

export function planRelay(
  relay: HostRelay,
  regions: readonly ListedRegion[],
  times: ReadonlyMap<string, number>,
  preferred?: string | null,
  withCloud = true,
): RelayPlan {
  const own = ownNodes(relay)
  const cloud = withCloud && cloudEnabled(relay) ? regionUrls(relay, regions, times, preferred) : []
  const endpoints: RelayEndpoint[] = []
  for (const url of cloud) {
    if (own.some((node) => node.url === url)) continue
    // The main fallback participates in the community slot on the desktop.
    if (url === RELAY_URL && relay.groups && !relay.groups.includes('community')) continue
    const region = regions.find((r) => r.url === url)
    endpoints.push({ url, ...(region?.pin ? { pin: region.pin } : {}) })
  }
  for (const { url, pin } of own) {
    if (regions.some((r) => r.url === url)) continue
    endpoints.push({ url, own: true, token: null, ...(pin ? { pin } : {}) })
  }
  const first =
    preferred &&
    endpoints.find((e) =>
      e.own
        ? preferred === 'own:' + e.url
        : regions.some((r) => r.url === e.url && r.id === preferred),
    )
  const mode = first ? 'priority' : (relay.policy?.mode ?? 'auto')
  const order = [
    ...new Set([
      ...(relay.policy?.order ?? []),
      ...own.map((e) => 'own:' + e.url),
      'official',
      'community',
    ]),
  ]
  if (mode === 'priority') {
    for (const e of endpoints) {
      const slot = e.own
        ? 'own:' + e.url
        : e.url === RELAY_URL
          ? 'community'
          : (regions.find((r) => r.url === e.url)?.group ?? 'official')
      e.tier = e === first ? 0 : 1 + order.indexOf(slot)
    }
    endpoints.sort((a, b) => a.tier! - b.tier!)
  } else {
    const score = (e: RelayEndpoint) =>
      (times.get(e.url) ?? 250) + (regions.find((r) => r.url === e.url)?.penaltyMs ?? 0)
    endpoints.sort((a, b) => score(a) - score(b))
  }
  return { mode, endpoints }
}
