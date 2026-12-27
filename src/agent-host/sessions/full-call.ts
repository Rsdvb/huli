// A tool call from an isolated session whose owner gave it full access to this computer. While it
// runs, Kettu's gates treat that session as a local one in Full access. Nothing outlives the call.
import { AsyncLocalStorage } from 'node:async_hooks'
import { FULL_ACCESS_RANK } from '@shared/permission-modes'

const current = new AsyncLocalStorage<{ sessionId: string; live: boolean }>()

export async function asFullAccess<T>(sessionId: string, call: () => Promise<T>): Promise<T> {
  const held = { sessionId, live: true }
  try {
    return await current.run(held, call)
  } finally {
    held.live = false
  }
}

/** The rank such a call holds for its own session, null for any other session or call. */
export function fullCallRank(sessionId: string) {
  const held = current.getStore()
  return held?.live && held.sessionId === sessionId
    ? { rank: FULL_ACCESS_RANK, planning: false }
    : null
}
