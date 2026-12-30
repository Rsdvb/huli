// Huli: what the user may do in a session its computer's owner shared with them as a guest, and
// whether it waits on that owner (`@shared/remote/shared-answers`).

import { sharedOf, sharedTakes, type SharedAccess } from '@shared/remote/guest'
import { sharedAnswers } from '@shared/remote/shared-answers'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useThreadsStore } from '@renderer/stores/threads'
import { waitingIn } from '../waiting-card'

/** What the user, as a guest, may do in the session; undefined for one that is the user's own. */
export function useShared(sessionId: string): SharedAccess | undefined {
  return useSessionsStore((s) => sharedOf(s.byId[sessionId]))
}

/** Whether the session takes the method from the user: any in one of their own. */
export function useMayHere(sessionId: string, method: string): boolean {
  const shared = useShared(sessionId)
  return shared === undefined || sharedTakes(shared, method)
}

/** Whether all the session waits on is the owner's to answer, none of it this guest's. */
export function useWaitsOnOwner(sessionId: string): boolean {
  const shared = useShared(sessionId)
  return useThreadsStore((s) => {
    const state = s.replicas[sessionId]?.state
    if (!shared || state?.session.status !== 'awaiting_permission') return false
    const waiting = waitingIn(state)
    return waiting.length > 0 && !waiting.some((entry) => sharedAnswers(entry, shared))
  })
}
