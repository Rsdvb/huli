// What the phone saves of a computer from a pairing and from each welcome, apart from React and
// the Keychain. A welcome without a relay never takes away the relay the phone knows: the computer
// leaves it out while its relay sign-in is not up yet (just started, signing in again, a region
// list it could not read), and a phone that dropped it then would never dial the relay again until
// a later welcome happened to carry it.

import { guestKindOf } from '@shared/remote/guest-may'
import { parseRelayMoved, type DirectAddress, type Welcome } from '@shared/remote/protocol'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import { parseRelayOwn } from '@shared/remote/relay-regions'
import { ownNodes } from './relayPlan'
import type { SavedHost } from './savedHost'

/** A computer just paired by its code: the welcome's addresses and relay, else the code's. */
export function pairedHost(input: {
  id: string
  hostKey: string
  welcome: Welcome
  addresses: DirectAddress[]
  relay?: HostRelay
  now: number
}): SavedHost {
  const { welcome } = input
  const relay = welcome.relay ?? input.relay
  return {
    id: input.id,
    relayRegion: null,
    hostKey: input.hostKey,
    name: welcome.host.name,
    deviceName: welcome.device.name,
    addresses: welcome.addresses.length > 0 ? welcome.addresses : input.addresses,
    platform: welcome.host.platform,
    lastSeen: input.now,
    ...(relay ? { relay } : {}),
    guest: guestKindOf(welcome.features) ?? undefined,
  }
}

/** What a welcome changes of a saved computer; the relay and addresses known stay without new ones. */
export function welcomePatch(
  saved: SavedHost,
  welcome: Welcome,
  reached: DirectAddress | null,
  now: number,
): Partial<SavedHost> {
  return {
    name: welcome.host.name,
    deviceName: welcome.device.name,
    platform: welcome.host.platform,
    addresses: welcome.addresses.length > 0 ? welcome.addresses : saved.addresses,
    ...(welcome.relay ? { relay: welcome.relay } : {}),
    lastSeen: now,
    lastRoute: reached ? 'direct' : 'relay',
    guest: guestKindOf(welcome.features) ?? undefined,
    ...(reached ? { lastAddress: reached } : {}),
  }
}

// Live updates may change ordering or withdraw a node. A new origin or
// changed pin needs a new authenticated welcome or pairing first.
export function relayUpdate(
  current: HostRelay | undefined,
  message: unknown,
): HostRelay | null | undefined {
  const moved = parseRelayMoved(message)
  if (moved === null) return null
  const live = parseRelayOwn(message, RELAY_URL)
  if (!moved && (!live || !current)) return undefined
  const approved = current ? ownNodes(current) : []
  const source = moved ?? current!
  const advertised = live ? (live.owns ?? (live.own ? [live.own] : [])) : ownNodes(source)
  const owns = advertised.flatMap((entry) => {
    const known = approved.find((e) => e.url === entry.url && e.pin === entry.pin)
    return known ? [known] : []
  })
  const groups = live?.groups ?? source.groups
  const policy = live?.policy ?? source.policy
  const urls = groups?.length === 0 ? [] : source.urls.filter((url) => url === RELAY_URL)
  if (!urls.length && !owns.length && !groups?.length) return null
  return {
    id: source.id,
    urls,
    ...(owns.length ? { own: owns[0], owns } : {}),
    ...(groups ? { groups } : {}),
    ...(policy ? { policy } : {}),
  }
}
