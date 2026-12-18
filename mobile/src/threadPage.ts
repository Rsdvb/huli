import type { ThreadEntry, ThreadState } from '@shared/thread'

const ENTRY_MAX = 64 * 1024
const ENTRIES_KEPT = 60

// applyPatches and shareEntries preserve unchanged entry objects. Keep
// only the previous page's encodings. A long, live thread can otherwise keep
// every entry it ever streamed in memory twice.
export function pageEncoder() {
  let encoded = new WeakMap<ThreadEntry, string | null>()
  return (
    thread: ThreadState,
    header: { v: number; savedAt: number; session: ThreadState['session'] },
  ): string => {
    const next = new WeakMap<ThreadEntry, string | null>()
    const entries: string[] = []
    for (let i = thread.order.length - 1; i >= 0 && entries.length < ENTRIES_KEPT; i--) {
      const entry = thread.byId[thread.order[i]!]
      if (!entry) continue
      let text = encoded.get(entry)
      if (text === undefined) {
        text = JSON.stringify(entry)
        if (text.length > ENTRY_MAX) text = null
      }
      next.set(entry, text)
      if (text !== null) entries.push(text)
    }
    encoded = next
    // All fragments come from JSON.stringify, including the fields in header.
    return JSON.stringify(header).slice(0, -1) + ',"entries":[' + entries.reverse().join(',') + ']}'
  }
}
