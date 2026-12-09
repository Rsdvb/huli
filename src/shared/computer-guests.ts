// Huli: who the owner lets use this computer, as Settings › Remote access lists them (see
// src/main/computer-guests.ts).

/** Whether Kite Cloud could be brought in line: signed out, unreachable, or no relay identity. */
export type GuestCloudState = 'ok' | 'signed_out' | 'unavailable' | 'no_relay'

/** Why a Kite Cloud account could not be added. */
export type GuestAddError = 'no_account' | 'own_account' | 'too_many'

export interface ComputerGuest {
  /** A Kite Cloud account's id, or a LAN guest's `lan-…`. */
  id: string
  name: string
  kind: 'cloud' | 'lan'
  addedAt: number
  /** The guest's devices paired with this computer. */
  devices: { id: string; name: string; kind: string }[]
}

export interface ComputerGuestsResult {
  cloud: GuestCloudState
  guests: ComputerGuest[]
  /** Set when an account to add was refused. */
  error?: GuestAddError
}
