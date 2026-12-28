import type { MainToRemoteHost as Request, RemoteHostToMain as Reply } from '../host-control'
import type { ComputerGuestsResult } from '../computer-guests'
import type { GuestLimit } from './guest-limit'

/** The daemon may still send a removal without requesting a receipt. */
export type MainToRemoteHost =
  | Exclude<Request, { type: 'remote-host:remove-device' }>
  | { type: 'remote-host:remove-device'; id: string; requestId?: number }
  | { type: 'remote-host:remove-guest'; id: string; requestId: number }
  // What a guest is held to from now, null for a full one; answered by remote-host:removed, whose
  // `removed` says that it is so for every device of the guest.
  | {
      type: 'remote-host:limit-guest'
      id: string
      limit: GuestLimit | null
      requestId: number
    }

export type RemoteHostToMain =
  | Exclude<Reply, { type: 'remote-host:relay-measured' }>
  | { type: 'remote-host:relay-measured'; requestId: number; probe?: RelayProbe }
  | { type: 'remote-host:removed'; requestId: number; removed: boolean }

export interface RelayProbe {
  total: number
  succeeded: number
}

export interface GuestRemoval extends ComputerGuestsResult {
  local: boolean
  cloudRemoved: boolean
}

/** A partial discovery may know the host and projects but have no session count. */
export type DiscoveredTarget<T extends { load: object | null }> = Omit<T, 'load'> & {
  load:
    (Omit<NonNullable<T['load']>, 'workingSessions'> & { workingSessions: number | null }) | null
}
