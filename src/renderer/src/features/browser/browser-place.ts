// Huli: which computer's browser a session's agent uses. A session on another computer's desktop
// app uses that computer's own browser (`HostInfo.ownBrowser`), which this window cannot show and
// whose pages must not open in this computer's browser; a daemon's session, an older host's and
// this computer's own use this window's browser.

import { hostScope, LOCAL_SCOPE } from '@renderer/stores/host-scope'
import { useSessionsStore } from '@renderer/stores/sessions'
import { hostOfPath } from '@renderer/lib/host-paths'

/**
 * Whether `hostId`'s sessions use the host's own browser: as its info says, null until it has;
 * false for this computer (`hostId` null), whose browser this window shows.
 */
export function useHostOwnBrowser(hostId: string | null): boolean | null {
  const scope = hostId === null ? LOCAL_SCOPE : hostScope(hostId)
  const known = scope.useInfoStore((s) => (s.info ? s.info.ownBrowser === true : null))
  return hostId === null ? false : known
}

/** `useHostOwnBrowser` outside a component. */
export function hostOwnBrowser(hostId: string | null): boolean | null {
  if (hostId === null) return false
  const info = hostScope(hostId).useInfoStore.getState().info
  return info ? info.ownBrowser === true : null
}

/**
 * The other host whose own browser the session's agent uses, or null when it uses this window's.
 * A host that has not said yet counts as its own, so nothing opens here meanwhile.
 */
export function useBrowserHostOf(sessionId: string | null): string | null {
  const hostId = useSessionsStore((s) =>
    sessionId ? hostOfPath(s.byId[sessionId]?.projectPath ?? '') : null,
  )
  const own = useHostOwnBrowser(hostId)
  return hostId !== null && own !== false ? hostId : null
}
