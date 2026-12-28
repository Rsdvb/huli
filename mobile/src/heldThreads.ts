// Huli: the threads whose screens closed latest in this run, as the computer last sent them, with
// where they stood there. Going back to one names that place in `sessions.open`, and a computer
// with nothing newer answers without entries, so switching between sessions does not send the
// same page again. In memory only, and React-free, for the phone's tests.

import { applyPatches, type PatchBatch, type PlanEntry, type ThreadState } from '@shared/thread'

export interface HeldThread {
  thread: ThreadState
  /** The copy of the thread on the computer that `seq` counts in. */
  epoch: string
  seq: number
  /** The cursor for the page before the oldest entry held. */
  older: number | null
  plan: PlanEntry | null
}

const KEPT = 6
/** A thread read further back than this is not kept: it would hold memory for a rare return. */
const ENTRIES = 1000
const threads = new Map<string, HeldThread>()

/** Keeps a thread as its screen closes, with the batches `seq` counts that were not applied yet. */
export function holdThread(
  computer: string,
  held: HeldThread,
  queued: readonly PatchBatch[] = [],
): void {
  const key = `${computer}/${held.thread.session.id}`
  threads.delete(key)
  if (held.thread.order.length > ENTRIES) return
  const patches = queued.flatMap((batch) => batch.patches)
  const thread =
    patches.length > 0 ? applyPatches(held.thread, patches, { partial: true }) : held.thread
  // A predicted prompt is for the moment it came; the computer sends it again if it holds.
  const session = { ...thread.session, suggestion: undefined }
  threads.set(key, { ...held, thread: { ...thread, session } })
  for (const old of threads.keys()) {
    if (threads.size <= KEPT) break
    threads.delete(old)
  }
}

export function heldThread(computer: string, sessionId: string): HeldThread | null {
  return threads.get(`${computer}/${sessionId}`) ?? null
}

/** Forgets one session's thread, a computer's, or all of them. */
export function dropHeld(computer?: string, sessionId?: string): void {
  for (const key of [...threads.keys()]) {
    if (computer !== undefined && !key.startsWith(`${computer}/`)) continue
    if (sessionId !== undefined && key !== `${computer}/${sessionId}`) continue
    threads.delete(key)
  }
}
