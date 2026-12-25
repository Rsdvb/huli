// A message or a new session sent straight from a screen, as the outbox sends its own: with a
// client id, so a computer that keeps ids (CLIENT_IDS_FEATURE) runs it once however often it is
// asked. When a dropped connection loses the answer, it is asked again under the same id once the
// link is back; an older computer would run it twice, so the user is told it may have gone instead
// of finding it back in the box to send again.

import { failedUnsent, type HostLink } from '@shared/remote/link'
import type { UserContent } from '@shared/thread'
import { UNSURE_TEXT } from './outboxPolicy'
import { keepsClientIds, newClientId, sendIds } from './requestPolicy'

/** How long a send waits for the link to come back before it gives up on asking again. */
const BACK_WITHIN_MS = 15_000

/** The request went and its answer was lost; it may have run on the computer. */
export class MaybeSent extends Error {
  readonly code = 'maybe_sent'
  constructor(readonly requestId: string) {
    super(UNSURE_TEXT)
  }
}

function lostAnswer(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'host_restarted' && !failedUnsent(error)
}

/**
 * Whether the link is connected on a host session after `session` within `ms`. An answer is lost
 * only with the host session it went on, so the request goes again on a later one, never on the
 * connection that lost it, whose drop the link may not have noticed yet.
 */
function connectedAfter(link: Pick<HostLink, 'onState'>, session: number, ms: number) {
  return new Promise<boolean>((resolve) => {
    let off: (() => void) | null = null
    let done = false
    const finish = (value: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      off?.()
      resolve(value)
    }
    const timer = setTimeout(() => finish(false), ms)
    off = link.onState((state) => {
      if (state.kind === 'connected' && state.session > session) finish(true)
      else if (state.kind === 'stopped') finish(false)
    })
    if (done) off()
  })
}

/** `link.request(method, params)` with a client id, asked again once if its answer was lost. */
export async function requestOnce<T>(
  link: Pick<HostLink, 'request' | 'onState' | 'state'>,
  method: string,
  params: Record<string, unknown>,
): Promise<T> {
  const requestId = newClientId()
  const withId = { ...params, ...sendIds(requestId) }
  // The host session the request goes on: the one now, or the first the link connects on.
  let sentOn: number | null = null
  let firstKeepsIds = false
  const offState = link.onState((state) => {
    if (sentOn === null && state.kind === 'connected') {
      sentOn = state.session
      firstKeepsIds = keepsClientIds(state)
    }
  })
  try {
    return (await link.request(method, withId)) as T
  } catch (error) {
    if (!lostAnswer(error) || sentOn === null) throw error
    // A reconnect to a new host cannot give an old host a receipt retroactively.
    if (!firstKeepsIds || (!keepsClientIds(link.state) && link.state.kind === 'connected')) {
      throw new MaybeSent(requestId)
    }
    if (!(await connectedAfter(link, sentOn, BACK_WITHIN_MS))) throw new MaybeSent(requestId)
    // The computer it reached again may be an older one, which would run it twice.
    if (!keepsClientIds(link.state)) throw new MaybeSent(requestId)
    try {
      return (await link.request(method, withId)) as T
    } catch (again) {
      // The first send may have arrived even if the second never left the phone.
      if (lostAnswer(again) || failedUnsent(again)) throw new MaybeSent(requestId)
      throw again
    }
  } finally {
    offState()
  }
}

/** For an ordinary message only a confirmed receipt is needed. A create or a
 * send-now also needs the real session or queue item id, so it uses requestOnce. */
export async function queueOnce(
  link: Pick<HostLink, 'request' | 'onState' | 'state'>,
  params: { sessionId: string; content: UserContent[] },
): Promise<void> {
  try {
    await requestOnce(link, 'sessions.queue', params)
  } catch (error) {
    if (!(error instanceof MaybeSent) || link.state.kind !== 'connected') throw error
    // Never add a round trip to a normal send. An absent receipt (including an
    // older host with no checkSend) is not evidence that a send failed.
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 1_500)
    try {
      const receipt = (await link
        .request(
          'sessions.checkSend',
          { scope: params.sessionId, requestId: error.requestId },
          abort.signal,
        )
        .catch(() => null)) as { sent?: boolean } | null
      if (receipt?.sent !== true) throw error
    } finally {
      clearTimeout(timer)
    }
  }
}
