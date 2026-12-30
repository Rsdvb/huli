// Huli: who the owner lets use this computer, as Settings › Remote access lists them (see
// src/main/computer-guests.ts).

import type { GuestLimit } from './remote/guest-limit'

/** Whether Kite Cloud could be brought in line: signed out, unreachable, or no relay identity. */
export type GuestCloudState = 'ok' | 'signed_out' | 'unavailable' | 'no_relay'

/** Why a Kite Cloud account could not be added. */
export type GuestAddError = 'no_account' | 'own_account' | 'too_many'

/**
 * Why a guest cannot be held to a folder and a VM: the folder is gone, holds the owner's own files
 * or Kite's, or is one of many projects; or another guest's folder has the VM.
 */
export type GuestLimitError = 'folder_missing' | 'folder_refused' | 'folder_collection' | 'vm_taken'

export interface ComputerGuest {
  /** A Kite Cloud account's id, or a LAN guest's `lan-…`. */
  id: string
  name: string
  kind: 'cloud' | 'lan'
  /** What it is held to; absent for a full guest. */
  limit?: GuestLimit
  addedAt: number
  /** The guest's devices paired with this computer. */
  devices: { id: string; name: string; kind: string }[]
}

export interface ComputerGuestsResult {
  cloud: GuestCloudState
  guests: ComputerGuest[]
  /** Folders guests had, in which Kite runs no git until the owner has looked through them. */
  leftFolders: string[]
  /** Set when an account to add, or what a guest was to be held to, was refused. */
  error?: GuestAddError | GuestLimitError
}

/** What Settings asks main of the guests; a pairing code's progress comes as `remote:pairing`. */
export interface GuestInvokes {
  'guests:list': { args: []; result: ComputerGuestsResult }
  'guests:add': { args: [username: string, limit: GuestLimit | null]; result: ComputerGuestsResult }
  // Why a guest (`id`, or null for one still to be added) cannot be held to `limit`, or null.
  'guests:check-limit': {
    args: [limit: GuestLimit | null, id: string | null]
    result: GuestLimitError | null
  }
  'guests:limit': { args: [id: string, limit: GuestLimit | null]; result: ComputerGuestsResult }
  // Kite may run git again in a folder a guest had.
  'guests:release-folder': { args: [folder: string]; result: ComputerGuestsResult }
  'guests:remove': { args: [id: string]; result: ComputerGuestsResult }
  // A pairing code for a LAN guest of that name.
  'guests:pair': { args: [name: string, limit: GuestLimit | null]; result: number | null }
  // A pairing code for one more device of a LAN guest there is, or `gone`.
  'guests:pair-device': { args: [id: string]; result: number | null | 'gone' }
}

/** The same as the page calls them, among `remote`'s. */
export interface GuestsPart {
  /**
   * Opens a pairing code that pairs a LAN guest named `name`, held to `limit` unless it is null;
   * as `pair` otherwise.
   */
  pairGuest(name: string, limit: GuestLimit | null): Promise<number | null>
  /**
   * Opens a pairing code for one more device of the LAN guest `id`, held to what the guest is;
   * `gone` once there is no such guest.
   */
  pairGuestDevice(id: string): Promise<number | null | 'gone'>
  /** Who the owner lets use this computer. */
  guests(): Promise<ComputerGuestsResult>
  addGuest(username: string, limit: GuestLimit | null): Promise<ComputerGuestsResult>
  /** Why the guest, null for a new one, cannot be held to `limit`; null when it can. */
  checkGuestLimit(limit: GuestLimit | null, id: string | null): Promise<GuestLimitError | null>
  /** Holds a guest to something else from now; null for a full guest. */
  limitGuest(id: string, limit: GuestLimit | null): Promise<ComputerGuestsResult>
  /** Lets Kite run git again in a folder a guest had. */
  releaseGuestFolder(folder: string): Promise<ComputerGuestsResult>
  removeGuest(id: string): Promise<ComputerGuestsResult>
}
