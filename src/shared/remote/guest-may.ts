// Huli: what a guest's own device shows by the kind of guest it is (tools/huli/README.md, Guests on
// the owner's computer). The welcome says the kind, and a screen leaves out what every request of a
// method would be refused for. It is drawn from the lists the computer refuses by, and grants
// nothing: the computer checks each request, with its params and the sessions it names.

import { demoTakes } from './demo'
import { guestAllowsAdmin, guestRefusesMethod, sharedTakes, type SharedAccess } from './guest'
import { limitTakes, type GuestLimit } from './guest-limit'
import { isHostAdminMethod } from './host-admin'
import { DEMO_FEATURE, GUEST_FEATURE, GUEST_FOLDER_FEATURE, GUEST_WATCH_FEATURE } from './protocol'

/** A full guest, what a limited one is held to, or a phone on the review demo computer. */
export type GuestKind = 'full' | GuestLimit['kind'] | 'demo'

/** The guest a computer takes this device for, from its welcome; null for an owner's device. */
export function guestKindOf(features: readonly string[]): GuestKind | null {
  if (features.includes(DEMO_FEATURE)) return 'demo'
  if (features.includes(GUEST_WATCH_FEATURE)) return 'watch'
  if (features.includes(GUEST_FOLDER_FEATURE)) return 'folder'
  return features.includes(GUEST_FEATURE) ? 'full' : null
}

/**
 * Whether a device of this kind gets any request of the method through, for a session `shared` with
 * it or else for its own and for none; an owner's gets all.
 */
export function guestMay(kind: GuestKind | null, method: string, shared?: SharedAccess): boolean {
  if (shared && !sharedTakes(shared, method)) return false
  if (kind === null) return true
  if (kind === 'demo') return demoTakes(method)
  if (kind !== 'full') return limitTakes(kind, method, shared)
  return isHostAdminMethod(method) ? guestAllowsAdmin(method) : !guestRefusesMethod(method)
}
