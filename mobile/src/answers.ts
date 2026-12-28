// Huli: which of a session's requests this phone may answer, by the kind of guest it is and by how
// the session is shared with it. The computer refuses the rest whatever the phone shows
// (tools/huli/README.md, Guests on the owner's computer), so their cards say who answers instead
// of offering buttons that fail.

import type { SharedAccess } from '@shared/remote/guest'
import { guestMay, type GuestKind } from '@shared/remote/guest-may'
import type { ThreadEntry } from '@shared/thread'

/** The method that answers each kind; a kind without one is answered on the computer alone. */
const ANSWERED_BY: Partial<Record<ThreadEntry['kind'], string>> = {
  tool: 'permissions.respond',
  browser_origin: 'browser.answerOrigin',
  computer_app: 'computer.answerApp',
  computer_setup: 'computer.declineSetup',
  control_ask: 'control.answerAsk',
  device_access: 'devices.answerAccess',
  project_mcp: 'sessions.answerProjectMcp',
  project_hooks: 'sessions.answerProjectHooks',
  // Answering yes sends the report from the computer, which only its owner may.
  problem_report: 'host.report',
  memory: 'sessions.answerMemory',
  market_publish: 'market.answerPublish',
  secret_request: 'secrets.answer',
  theme_change: 'theme.answerChange',
  routine_change: 'routines.answerChange',
  settings_change: 'settings.answerChange',
  mcp_change: 'market.answerMcpChange',
  surface_access: 'surfaces.answerAccess',
  genui: 'genui.submit',
}

/**
 * Whether the phone reads the files of a session's folder: a guest held to a folder those of its
 * own sessions alone, which all work there, and one who may only watch none.
 */
export function readsFiles(guest: GuestKind | null, shared: SharedAccess | undefined): boolean {
  return guest === null || guest === 'full' || (guest === 'folder' && !shared)
}

/** Whether the phone may answer the entry; a kind it has no buttons for says so on its own card. */
export function answersHere(
  entry: ThreadEntry,
  guest: GuestKind | null,
  shared: SharedAccess | undefined,
): boolean {
  const method = ANSWERED_BY[entry.kind]
  if (!method) return true
  if (!guestMay(guest, method, shared)) return false
  // A guest the owner lets send answers what the agent asks it, never what the agent may do.
  return !shared || (entry.kind === 'tool' && (entry.permission?.questions?.length ?? 0) > 0)
}
