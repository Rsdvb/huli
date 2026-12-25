// What the phone asks of its requests beyond the link's defaults: how long a request may wait to be
// sent while the computer cannot be reached, and whether the computer runs a request sent again
// under the same client id once. React-free, so the phone's tests read it.

import type { LinkState } from '@shared/remote/link'
import { CLIENT_IDS_FEATURE } from '@shared/remote/protocol'

/**
 * How long a change (archive, mute, an answer...) may wait to go while the computer is away. Past
 * it the change fails without having gone, rather than happening minutes later on a reconnect
 * after the user moved on. The outbox keeps what must wait longer, and sends it again itself.
 */
export const CHANGE_SEND_MS = 30_000

/**
 * How long a read may wait to go while the computer is away. Past it the read fails with `timeout`,
 * never having gone, so the screen that asked shows that it could not reach the computer and asks
 * again (on its retry, or on the next connection) rather than spinning for as long as the link is
 * down. Longer than a change's: a read harms nothing by going late, and most drops are back within
 * it. A read that went waits for its answer as before; a connection that went is noticed and its
 * session resumed, which sends again what the computer did not read.
 */
export const READ_SEND_MS = 45_000

/** The actions of requests that only read. Everything else counts as a change. */
const READS = new Set([
  'allowed',
  'attach',
  'blob',
  'branches',
  'changes',
  'check',
  'checkUpdates',
  'claudeSettings',
  'comments',
  'connections',
  'consents',
  'context',
  'currentPullRequest',
  'details',
  'deviceStatus',
  'entry',
  'environment',
  'export',
  'file',
  'fileDiff',
  'frameRuntime',
  'get',
  'held',
  'importScan',
  'incoming',
  'info',
  'inspect',
  'launchConfigs',
  'list',
  'mcp',
  'open',
  'options',
  'outputs',
  'overview',
  'page',
  'places',
  'processes',
  'read',
  'readSignIn',
  'requests',
  'resetPreview',
  'rewindPreview',
  'runningWork',
  'runs',
  'search',
  'setupLog',
  'show',
  'skillRepository',
  'skills',
  'snapshot',
  'stats',
  'status',
  'suggestFolders',
  'taskOutput',
  'thumbnail',
  'tools',
  'unwatch',
  'versions',
  'view',
  'watch',
  'worktreeSettings',
])

/** Whether a host method only reads, by its action (`sessions.list` reads, `sessions.archive` changes). */
export function readsOnly(method: string): boolean {
  const action = method.slice(method.lastIndexOf('.') + 1)
  return READS.has(action)
}

/** The link's send deadline for a method: READ_SEND_MS for reads, CHANGE_SEND_MS for changes. */
export function sendDeadline(method: string): number {
  return readsOnly(method) ? READ_SEND_MS : CHANGE_SEND_MS
}

/** Whether the computer the link is connected to runs a request sent again under its id once. */
export function keepsClientIds(state: LinkState): boolean {
  return state.kind === 'connected' && state.welcome.features.includes(CLIENT_IDS_FEATURE)
}

let counter = 0

/** A new client id, unique on this phone; the computer keeps each device's ids apart. */
export function newClientId(prefix = 'c'): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}${random}`
}

/** Kite's in-memory client id and the host's persisted send receipt name the same
 * operation. Outbox items retain this id even across a phone or host restart. */
export function sendIds(id: string) {
  return { clientId: id, requestId: id }
}
