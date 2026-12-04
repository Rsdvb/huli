// What the phone asks of its requests beyond the link's defaults: how long a change may wait to be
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
 * The actions of requests that only read, which wait for the computer as long as it takes: the
 * screen that asked is still waiting for them. Everything else counts as a change.
 */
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

/** The link's send deadline for a method: none for reads, CHANGE_SEND_MS for changes. */
export function sendDeadline(method: string): number | null {
  return readsOnly(method) ? null : CHANGE_SEND_MS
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
