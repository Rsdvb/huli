import type { HostLink } from '@shared/remote/link'
import type { HostParams, SessionSummary } from '@shared/agent-host'

/**
 * Start an empty agent session on typing or when a chosen model needs discovery. The first message still
 * uses sessions.create with the latest options and its own deduplication key.
 * The host can adopt an in-flight prepare on the same port. An explicit preparedId
 * would bypass any choices made since typing began.
 */
export function newSessionWarmup(
  link: Pick<HostLink, 'request'>,
  ready?: (summary: SessionSummary) => void,
) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let active: Promise<unknown> | null = null
  let stopped = false
  function cancelTimer() {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  return {
    type(params: () => HostParams<'sessions.prepare'>) {
      if (stopped || timer !== null || active) return
      timer = setTimeout(() => {
        timer = null
        active = link
          .request('sessions.prepare', params())
          .then((value) => {
            const summary = value as SessionSummary
            if (!stopped && summary?.prepared) ready?.(summary)
            return summary
          })
          .catch(() => null)
      }, 200)
    },
    cancelTimer,
    dispose() {
      if (stopped) return
      stopped = true
      cancelTimer()
      void active?.then((value) => {
        const summary = value as SessionSummary | null
        // Discard is a no-op for adopted sessions, including adoption in progress.
        if (summary?.prepared) {
          void link.request('sessions.discard', { sessionId: summary.id }).catch(() => {})
        }
      })
    },
  }
}
