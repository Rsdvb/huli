// How a thread read whole again (a reconnect, a gap in the patches, back from the background)
// meets the thread the screen holds. The snapshot is the latest page only; the older pages the
// user scrolled up to read are kept when the snapshot overlaps them, with the cursor for the page
// before them, so they do not vanish and the list does not jump. React-free, for the phone's tests.

import { prependEntries, type ThreadState } from '@shared/thread'

/**
 * `next`, the snapshot's thread, with the entries `current` holds before the snapshot's first
 * entry put back in front, and the cursor for the page before those (`heldOlder`). When the
 * snapshot does not reach back to what `current` holds, or starts the thread, it stands alone with
 * its own cursor (`snapshotOlder`).
 */
export function keepOlderPages(
  current: ThreadState | null,
  next: ThreadState,
  heldOlder: number | null,
  snapshotOlder: number | null,
): { thread: ThreadState; older: number | null } {
  const alone = { thread: next, older: snapshotOlder }
  if (!current || snapshotOlder === null || next.order.length === 0) return alone
  const at = current.order.indexOf(next.order[0]!)
  if (at <= 0) return alone
  const before = current.order
    .slice(0, at)
    .filter((id) => !(id in next.byId))
    .map((id) => current.byId[id]!)
  return { thread: prependEntries(next, before), older: heldOlder }
}
