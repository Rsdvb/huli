// What the phone saves of a computer from a pairing and from each welcome, apart from React and
// the Keychain. A welcome without a relay never takes away the relay the phone knows: the computer
// leaves it out while its relay sign-in is not up yet (just started, signing in again, a region
// list it could not read), and a phone that dropped it then would never dial the relay again until
// a later welcome happened to carry it.

import type { DirectAddress, Welcome } from '@shared/remote/protocol'
import type { HostRelay } from '@shared/remote/relay'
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
    ...(reached ? { lastAddress: reached } : {}),
  }
}
