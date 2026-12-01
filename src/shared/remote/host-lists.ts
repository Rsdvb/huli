// Huli: how a device reads a computer's session list. From a host whose welcome names
// SESSION_LIST_EPOCH_FEATURE it reads the whole list once, then only what changed since the
// revision it holds (`sessions.list` with `since` and `epoch`), which for a list that did not change
// is a few bytes rather than the whole list again; any other host gets the plain request and answers
// the whole list, as before.

import type { SessionListDelta, SessionSummary } from '../agent-host'
import { SESSION_LIST_EPOCH_FEATURE } from './protocol'

/** Where a reader's copy of the list stands: the host's run and the revision in it. */
export interface SessionListCursor {
  epoch: string
  revision: number
}

export interface SessionListRead {
  /** The list as it is now: newest first when anything changed, else as it was held. */
  list: SessionSummary[]
  /** What the next read names; null reads the whole list again. */
  cursor: SessionListCursor | null
}

/** The params of `sessions.list` for a host with `features`, reading on from `cursor`. */
export function sessionListParams(
  features: readonly string[],
  cursor: SessionListCursor | null,
): { since?: number; epoch?: string } {
  if (!features.includes(SESSION_LIST_EPOCH_FEATURE)) return {}
  return cursor ? { since: cursor.revision, epoch: cursor.epoch } : { since: 0 }
}

function isDelta(value: unknown): value is SessionListDelta {
  if (typeof value !== 'object' || value === null) return false
  const delta = value as Partial<SessionListDelta>
  return (
    typeof delta.full === 'boolean' &&
    Number.isSafeInteger(delta.revision) &&
    Array.isArray(delta.changed) &&
    Array.isArray(delta.removed)
  )
}

/**
 * The list after `answer`: an array or a whole delta replaces what was held, a delta changes it.
 * Throws on an answer that is neither.
 */
export function applySessionList(held: Iterable<SessionSummary>, answer: unknown): SessionListRead {
  if (Array.isArray(answer)) return { list: answer as SessionSummary[], cursor: null }
  if (!isDelta(answer)) throw new Error('Not a session list')
  const cursor =
    typeof answer.epoch === 'string' ? { epoch: answer.epoch, revision: answer.revision } : null
  if (answer.full) return { list: answer.changed, cursor }
  const before = [...held]
  if (answer.changed.length === 0 && answer.removed.length === 0) return { list: before, cursor }
  const byId = new Map(before.map((s) => [s.id, s]))
  for (const summary of answer.changed) byId.set(summary.id, summary)
  for (const id of answer.removed) byId.delete(id)
  const list = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  return { list, cursor }
}
