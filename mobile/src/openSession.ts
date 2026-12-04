// The one way to open a session's screen. A session already on the stack is gone back to rather
// than pushed again: two screens on one session fought over its watch and its draft. On a wide
// window (iPad) the session shows in the 会话 tab's pane, beside the list. A session of another
// computer goes through the link bridge, which switches to that computer first.

import { router, useNavigationContainerRef } from 'expo-router'
import { getHost } from './host'
import { openLink } from './links'
import { openInPane, type SessionPaneValue } from './components/SessionPane'
import { stackPlan } from './sessionStack'

let container: ReturnType<typeof useNavigationContainerRef> | null = null

/** Lets `openSession` read the stack; the root's link bridge calls it. */
export function useOpenSessionRoot(): void {
  container = useNavigationContainerRef()
}

export interface OpenSessionOptions {
  /** The computer the session is on (SavedHost.id or its push id); the active one when absent. */
  computer?: string | null
  /** The pane the caller is in, which shows the session in its place. */
  pane?: SessionPaneValue | null
  /** Replaces the screen in front, as New session does with the session it made. */
  replace?: boolean
}

export function openSession(sessionId: string, options: OpenSessionOptions = {}): void {
  const { computer, pane, replace } = options
  const { computers } = getHost()
  if (computer && computer !== computers.active) {
    const known = computers.hosts.find((h) => h.id === computer || h.pushId === computer)
    if (known && known.id !== computers.active) {
      openLink({ host: computer, target: { kind: 'session', id: sessionId } })
      return
    }
  }
  if (pane) return pane.open(sessionId)
  if (openInPane(sessionId)) {
    if (router.canDismiss()) router.dismissAll()
    router.navigate('/')
    return
  }
  const plan = stackPlan(container?.isReady() ? container.getRootState() : null, sessionId)
  if (plan.kind === 'front') return
  if (plan.kind === 'back') return router.dismiss(plan.count)
  const href = { pathname: '/session/[id]' as const, params: { id: sessionId } }
  if (replace) router.replace(href)
  else router.push(href)
}
