// What the phone keeps of each computer it is paired with, as plain types: Node's tests and the
// modules they reach import these without the Keychain's Expo module that store.ts needs.

import type { GuestKind } from '@shared/remote/guest-may'
import type { DirectAddress } from '@shared/remote/protocol'
import type { HostRelay } from '@shared/remote/relay'

export interface SavedHost {
  /** Short and stable, from the computer's key: links (`?host=`) and the cache name it by. */
  id: string
  /** The computer's X25519 public key, in base64. */
  hostKey: string
  name: string
  /** This phone's name there. */
  deviceName: string
  addresses: DirectAddress[]
  /** The computer's OS as Node.js names it ('win32', 'darwin', 'linux'), once a welcome said. */
  platform?: string
  /** The name the user gave it on this phone, shown over the computer's own. */
  label?: string
  /** When the phone last heard from it. */
  lastSeen?: number
  /** The address the link last connected on, tried first the next time. */
  lastAddress?: DirectAddress
  /** Last welcomed route, independent of the manual pick. */
  lastRoute?: RoutePick
  /** The id its notifications carry (its relay host id), once it said. */
  pushId?: string
  /** The APNs token it was last given, so a new token reaches it while another computer shows. */
  pushToken?: string
  /** Its id on Huli Cloud's relay and the relays it signs in to, once a code or a welcome said. */
  relay?: HostRelay
  /** The way the user picked to reach it: its addresses alone or the relay alone; else both. */
  route?: RoutePick
  /** A signed region id or own:<origin>. Null follows the host's routing policy. */
  relayRegion?: string | null
  /** Huli: the guest this phone is on it, as its last welcome said; none on the owner's. */
  guest?: GuestKind
}

export type RoutePick = 'direct' | 'relay'

export interface SavedComputers {
  active: string | null
  hosts: SavedHost[]
}
