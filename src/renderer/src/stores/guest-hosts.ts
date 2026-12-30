// Huli: the computers this one is a guest on, and what a guest may ask of them
// (`@shared/remote/guest-may`). Much of what this window reads of its owner's other computers, such
// as their updates, Bots, tasks and devices, a computer keeps from a guest, so it is not asked for
// there and nothing offers it.

import { create } from 'zustand'
import { guestKindOf, guestMay, type GuestKind } from '@shared/remote/guest-may'
import type { HostStatus } from '@shared/remote/hosts'
import { useWebHostStore } from './web-host'

interface GuestHostsStore {
  /** By host id, the kind of guest this computer is there; absent where it is the owner's. */
  kinds: Readonly<Record<string, GuestKind>>
}

/** Mirrored from `useHostsStore`, which imports more than those who ask here can. */
export const useGuestHostsStore = create<GuestHostsStore>()(() => ({ kinds: {} }))

export function syncGuestHosts(hosts: readonly Pick<HostStatus, 'id' | 'connection'>[]): void {
  const before = useGuestHostsStore.getState().kinds
  const kinds: Record<string, GuestKind> = {}
  for (const { id, connection } of hosts) {
    // One that is away stays what it last said.
    const kind =
      connection.state === 'online' ? guestKindOf(connection.features ?? []) : (before[id] ?? null)
    if (kind) kinds[id] = kind
  }
  const ids = Object.keys(kinds)
  if (ids.length === Object.keys(before).length && ids.every((id) => kinds[id] === before[id])) {
    return
  }
  useGuestHostsStore.setState({ kinds })
}

/** The guest this device is on a computer, `null` for the window's own; null where it is none. */
export function guestKindAt(hostId: string | null): GuestKind | null {
  if (hostId !== null) return useGuestHostsStore.getState().kinds[hostId] ?? null
  const connection = useWebHostStore.getState().host?.connection
  return connection?.state === 'online' ? guestKindOf(connection.features ?? []) : null
}

/** Whether a computer takes any request of the method from this device. */
export function mayAsk(hostId: string | null, method: string): boolean {
  return guestMay(guestKindAt(hostId), method)
}

/** The computers that are this one's owner's too, not another's this one is a guest on. */
export function ownHosts<T extends { id: string }>(hosts: readonly T[]): T[] {
  const { kinds } = useGuestHostsStore.getState()
  return hosts.filter(({ id }) => !kinds[id])
}
