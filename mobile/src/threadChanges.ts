import type { Patch, ThreadState } from '@shared/thread'

// Associate a patch batch with its output without retaining a chain of older
// snapshots. Skipped renders, page loads and replacements use the normal scan.
const changes = new WeakMap<
  ThreadState,
  { from: ThreadState['byId']; ids: string[]; replyOnly: boolean }
>()

export function noteToolChanges(
  before: ThreadState,
  after: ThreadState,
  patches: readonly Patch[],
) {
  if (before === after) return
  const ids: string[] = []
  const last = after.order.at(-1)
  let replyOnly =
    before.byId !== after.byId &&
    before.order === after.order &&
    !!last &&
    after.byId[last]?.kind === 'agent'
  for (const patch of patches) {
    // Session telemetry can arrive alongside every reply delta. It never changes an entry.
    if (patch.op === 'session.update') continue
    if (patch.op !== 'entry.appendText' || patch.id !== last) replyOnly = false
    const id =
      patch.op === 'entry.add' ? patch.entry.id : patch.op === 'entry.update' ? patch.id : null
    if (id && after.byId[id]?.kind === 'tool') ids.push(id)
  }
  changes.set(after, { from: before.byId, ids, replyOnly })
}

/** A direct step that only extends the final reply, never a skipped batch or a replacement. */
export function appendedReplyOnly(from: ThreadState['byId'], after: ThreadState): boolean {
  const change = changes.get(after)
  return change?.from === from && change.replyOnly
}

export function changedTools(before: ThreadState, after: ThreadState): readonly string[] | null {
  if (before.byId === after.byId) return []
  const change = changes.get(after)
  return change?.from === before.byId ? change.ids : null
}
