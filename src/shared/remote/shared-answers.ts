// Huli: which of a shared session's requests the guest it is shared with may answer
// (tools/huli/README.md, Sessions the owner shares with a guest). The computer refuses the rest
// whatever an app shows, so each app says that the owner answers those instead of offering buttons
// that fail, and leaves the agent's turn where it waits.

import { plainRequest } from '../permission-queue'
import type { PermissionOption, ThreadEntry } from '../thread'
import type { SharedAccess } from './guest'

/** The options a guest that may approve picks from: those that answer the one time alone. */
export function onceOptions(options: readonly PermissionOption[]): PermissionOption[] {
  return options.filter(({ kind }) => kind === 'allow_once' || kind === 'reject_once')
}

/** Whether the guest may answer what the entry asks, where it asks anything. */
export function sharedAnswers(entry: ThreadEntry, shared: SharedAccess): boolean {
  if (shared === 'view' || entry.kind !== 'tool' || !entry.permission) return false
  const { permission } = entry
  if (permission.questions?.length) return true
  return (
    shared === 'approve' &&
    plainRequest({ ...entry, permission }) &&
    onceOptions(permission.options).length > 0
  )
}
