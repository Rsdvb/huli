// Huli: how a device reads a computer's lists. From a host whose welcome names
// SESSION_LIST_EPOCH_FEATURE it reads the whole session list once, then only what changed since the
// revision it holds (`sessions.list` with `since` and `epoch`), which for a list that did not change
// is a few bytes rather than the whole list again. From one that names AGENT_LIST_KNOWN_FEATURE it
// names the hash of each agent's status it holds (`agents.list` with `known`) and gets only the
// statuses that are not as it holds them. Any other host gets the plain requests and answers the
// whole lists, as before.

import { sha256 } from '@noble/hashes/sha2.js'
import type { AgentStatus, KnownItems, SessionListDelta, SessionSummary } from '../agent-host'
import { AGENT_LIST_KNOWN_FEATURE, SESSION_LIST_EPOCH_FEATURE } from './protocol'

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

/** An item's hash as `agents.list`'s `known` names it: the start of the SHA-256 of its JSON. */
export function itemHash(item: unknown): string {
  const digest = sha256(new TextEncoder().encode(JSON.stringify(item)))
  let hex = ''
  for (const byte of digest.subarray(0, 12)) hex += byte.toString(16).padStart(2, '0')
  return hex
}

/** The params of `agents.list` for a host with `features`, naming the statuses held. */
export function agentListParams(
  features: readonly string[],
  held: Iterable<AgentStatus>,
): { known: Record<string, string> } | undefined {
  if (!features.includes(AGENT_LIST_KNOWN_FEATURE)) return undefined
  const known: Record<string, string> = {}
  for (const status of held) known[status.id] = itemHash(status)
  return { known }
}

/**
 * The list after `answer`: an array is the list, KnownItems takes the held items it did not send.
 * Null when it names one neither sent nor held, which a read naming none settles.
 */
export function applyKnownItems<T extends { id: string }>(
  held: ReadonlyMap<string, T>,
  answer: unknown,
): T[] | null {
  if (Array.isArray(answer)) return answer as T[]
  const known = answer as Partial<KnownItems<T>> | null
  if (typeof known !== 'object' || known === null) throw new Error('Not a list')
  if (!Array.isArray(known.order) || !Array.isArray(known.changed)) throw new Error('Not a list')
  const changed = new Map(known.changed.map((item) => [item.id, item]))
  const list: T[] = []
  for (const id of known.order) {
    const item = changed.get(id) ?? held.get(id)
    if (!item) return null
    list.push(item)
  }
  return list
}
