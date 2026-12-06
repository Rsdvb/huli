// Find in the session on screen: the computer's `sessions.find` names the messages that hold every
// word, and the conversation jumps to one at a time, reading back to its turn when it is on a page
// not read yet. A computer without it, or one out of reach, is searched in what the phone holds.
// The message shown is marked through a store the rows select from, so moving to the next match
// redraws only the two rows it concerns.

import { createContext, useContext } from 'react'
import type { SessionFindMatch } from '@shared/agent-host'
import type { HostLink } from '@shared/remote/link'
import type { ThreadState } from '@shared/thread'
import { createStore, useSelector, type Store, type WritableStore } from '../../select'

/** The fewest characters a find searches for, as the computer counts them. */
export const FIND_MIN = 2

export interface FindTarget {
  entryId: string
  /** Its position in the thread, from the computer, to read back to it in one page. */
  pos?: number
}

export interface FindResult {
  /** The matches, oldest first, one per message. */
  matches: FindTarget[]
  /** More than the computer sends: these are the newest. */
  capped: boolean
  /** Searched in what the phone holds, not on the computer. */
  local: boolean
}

function userText(entry: Extract<ThreadState['byId'][string], { kind: 'user' }>): string {
  return entry.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ')
}

/** The messages of what the phone holds that hold every word, oldest first. */
export function findLoaded(thread: ThreadState | null, query: string): FindTarget[] {
  if (!thread) return []
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const found: FindTarget[] = []
  for (const id of thread.order) {
    const entry = thread.byId[id]
    if (!entry) continue
    const text =
      entry.kind === 'user' && !entry.approval
        ? userText(entry)
        : entry.kind === 'agent'
          ? entry.markdown
          : null
    if (text === null) continue
    const lower = text.toLowerCase()
    if (words.every((word) => lower.includes(word))) found.push({ entryId: id })
  }
  return found
}

/** Asks the computer, and searches what the phone holds when it cannot answer. */
export async function findInSession(
  link: HostLink | null,
  sessionId: string,
  query: string,
  thread: ThreadState | null,
): Promise<FindResult> {
  const words = query.trim()
  if (words.length < FIND_MIN) return { matches: [], capped: false, local: false }
  if (link?.state.kind === 'connected') {
    try {
      const found = (await link.request('sessions.find', { sessionId, query: words })) as {
        matches: SessionFindMatch[]
        capped: boolean
      }
      const seen = new Set<string>()
      const matches = found.matches
        .filter((match) => !seen.has(match.entryId) && seen.add(match.entryId))
        .map((match) => ({ entryId: match.entryId, pos: match.pos }))
      return { matches, capped: found.capped, local: false }
    } catch {
      // An older computer has no find; what the phone holds is searched instead.
    }
  }
  return { matches: findLoaded(thread, words), capped: false, local: true }
}

/** The message the find shows now, which its row marks; null while no find is open. */
export type FindMarkStore = Store<string | null>

export const FindMarkContext = createContext<FindMarkStore | null>(null)

const NO_MARK: FindMarkStore = createStore<string | null>(null)

/** Whether the find shows this message now. */
export function useFindMarked(entryId: string): boolean {
  const store = useContext(FindMarkContext) ?? NO_MARK
  return useSelector(store, (marked) => marked === entryId)
}

/** Where the session screen asks its conversation to go: a new object for each jump. */
export type FindJumpStore = WritableStore<FindTarget | null>
