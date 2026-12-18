import type { Patch, ThreadState } from '@shared/thread'

// Associate a patch batch with its output without retaining a chain of older
// snapshots. Skipped renders, page loads and replacements use the normal scan.
const changes = new WeakMap<ThreadState, { from: ThreadState['byId']; ids: string[] }>()

export function noteToolChanges(
  before: ThreadState,
  after: ThreadState,
  patches: readonly Patch[],
) {
  if (before === after) return
  const ids: string[] = []
  for (const patch of patches) {
    const id =
      patch.op === 'entry.add' ? patch.entry.id : patch.op === 'entry.update' ? patch.id : null
    if (id && after.byId[id]?.kind === 'tool') ids.push(id)
  }
  changes.set(after, { from: before.byId, ids })
}

export function changedTools(before: ThreadState, after: ThreadState): readonly string[] | null {
  if (before.byId === after.byId) return []
  const change = changes.get(after)
  return change?.from === before.byId ? change.ids : null
}
