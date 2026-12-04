// Unpairing a computer the phone cannot reach leaves this phone on it: still a device there, still
// its notifications' target. The computer is forgotten here at once, and what it was not told waits
// in the Keychain beside the computers: on each start and return to the front, the phone tries it
// again until it hears the computer, stops its notifications and removes itself, or a month passed.

import * as SecureStore from 'expo-secure-store'
import type { HostLink } from '@shared/remote/link'
import type { KeyPair } from '@shared/remote/noise'
import { NOTIFICATIONS_SET } from '@shared/remote/push'
import { admin } from './admin'
import type { SavedHost } from './store'

const ITEM = 'huli.pendingRemovals'
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
}
/** How long the phone keeps trying a computer it unpaired. */
const KEEP_MS = 30 * 24 * 60 * 60_000
/** How long one try waits for the computer. */
const REACH_MS = 6_000

interface Pending {
  host: SavedHost
  at: number
}

async function load(): Promise<Pending[]> {
  try {
    const text = await SecureStore.getItemAsync(ITEM, OPTIONS)
    const value: unknown = text ? JSON.parse(text) : []
    if (!Array.isArray(value)) return []
    return value.filter(
      (p): p is Pending =>
        typeof p === 'object' &&
        p !== null &&
        typeof (p as Pending).at === 'number' &&
        typeof (p as Pending).host?.hostKey === 'string' &&
        typeof (p as Pending).host?.id === 'string',
    )
  } catch {
    return []
  }
}

let writing: Promise<void> = Promise.resolve()

/** Changes the list, one change after another. */
function change(edit: (list: Pending[]) => Pending[]): Promise<void> {
  writing = writing.then(async () => {
    const next = edit(await load())
    if (next.length === 0) await SecureStore.deleteItemAsync(ITEM, OPTIONS).catch(() => {})
    else await SecureStore.setItemAsync(ITEM, JSON.stringify(next), OPTIONS).catch(() => {})
  })
  return writing
}

/** Keeps a computer the phone unpaired without telling it, to tell it later. */
export function addPendingRemoval(host: SavedHost): Promise<void> {
  return change((list) => [...list.filter((p) => p.host.id !== host.id), { host, at: Date.now() }])
}

/** The computer was paired again, which it heard of; nothing waits for it any more. */
export function cancelPendingRemoval(id: string): Promise<void> {
  return change((list) => list.filter((p) => p.host.id !== id))
}

function connectedWithin(link: HostLink, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    let off: (() => void) | null = null
    const finish = (value: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      off?.()
      resolve(value)
    }
    const timer = setTimeout(() => finish(false), ms)
    off = link.onState((state) => {
      if (state.kind === 'connected') finish(true)
      else if (state.kind === 'stopped') finish(state.reason === 'removed')
    })
    if (done) off()
  })
}

/** Tells one computer, true once it no longer has this phone. */
async function tell(link: HostLink): Promise<boolean> {
  link.start()
  if (!(await connectedWithin(link, REACH_MS))) return false
  // Removed on the computer meanwhile: nothing more to say.
  if (link.state.kind !== 'connected') return true
  const { welcome } = link.state
  await link.request(NOTIFICATIONS_SET, { target: null }).catch(() => {})
  await admin(link, 'remote.removeDevice', { id: welcome.device.id })
  return true
}

let running: Promise<void> | null = null

/**
 * Tries every computer that waits, one at a time; `paired` names those paired again, which are
 * dropped, and `linkTo` opens a link of its own to one.
 */
export function finishPendingRemovals(
  key: KeyPair,
  paired: readonly string[],
  linkTo: (host: SavedHost, key: KeyPair) => HostLink,
): Promise<void> {
  running ??= (async () => {
    const now = Date.now()
    for (const pending of await load()) {
      const stale = now - pending.at > KEEP_MS || paired.includes(pending.host.id)
      if (stale) {
        await cancelPendingRemoval(pending.host.id)
        continue
      }
      const link = linkTo(pending.host, key)
      try {
        if (await tell(link)) await cancelPendingRemoval(pending.host.id)
      } catch {
        // Tried again next time.
      } finally {
        link.stop()
      }
    }
  })().finally(() => {
    running = null
  })
  return running
}
