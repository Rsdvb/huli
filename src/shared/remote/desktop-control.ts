import type { MainToRemoteHost as Request, RemoteHostToMain as Reply } from '../host-control'
import type { ComputerGuestsResult } from '../computer-guests'

/** The daemon may still send a removal without requesting a receipt. */
export type MainToRemoteHost =
  | Exclude<Request, { type: 'remote-host:remove-device' }>
  | { type: 'remote-host:remove-device'; id: string; requestId?: number }
  | { type: 'remote-host:remove-guest'; id: string; requestId: number }

export type RemoteHostToMain =
  Reply | { type: 'remote-host:removed'; requestId: number; removed: boolean }

export interface GuestRemoval extends ComputerGuestsResult {
  local: boolean
  cloudRemoved: boolean
}
