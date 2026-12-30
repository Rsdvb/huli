// Huli: who a paired device is, the owner's or a guest's, as the remote host goes by it
// (tools/huli/README.md, Guests on the owner's computer).

import { isLanGuest, type DeviceGuest, type PairedDevice } from '@shared/remote/device'
import { sameLimit } from '@shared/remote/guest-limit'
import type { RelayDeviceAccount } from '@shared/remote/relay'

/** The Kite Cloud guests, as the owner's list has them; undefined without one. */
type CloudGuests = readonly DeviceGuest[] | undefined

/**
 * The guest a paired device is now: a Kite Cloud guest as the owner's list has it, one paired with
 * a code as its device does. Undefined for the owner's own devices.
 */
export function guestNow(
  device: Pick<PairedDevice, 'guest'>,
  guests: CloudGuests,
): DeviceGuest | undefined {
  if (!device.guest || isLanGuest(device.guest.id)) return device.guest
  return guests?.find((guest) => guest.id === device.guest!.id) ?? device.guest
}

/** Whether both are the owner's, or one guest's held to the same. */
export function sameUser(a: PairedDevice, b: PairedDevice, guests: CloudGuests): boolean {
  if (a.guest?.id !== b.guest?.id) return false
  return sameLimit(guestNow(a, guests)?.limit, guestNow(b, guests)?.limit)
}

/**
 * Whether the account the official relay named, if any, is the one the device was paired under:
 * the guest's, or the host's for the owner's own devices. A LAN guest was paired under none, so its
 * key alone says who it is; the relay joins it only where the computer is shared with its account.
 */
export function ofItsAccount(
  device: PairedDevice,
  named: RelayDeviceAccount | null,
  host: string | null,
): boolean {
  if (!named) return true
  if (device.guest) return isLanGuest(device.guest.id) || named.id === device.guest.id
  return host === null || named.id === host
}
