// A message or a new session sent straight from a screen, as the outbox sends its own: with a
// client id, so a computer that keeps ids (CLIENT_IDS_FEATURE) runs it once however often it is
// asked. When a dropped connection loses the answer, it is asked again under the same id once the
// link is back; an older computer would run it twice, so the user is told it may have gone instead
// of finding it back in the box to send again.

import { failedUnsent, type HostLink } from '@shared/remote/link'
import { UNSURE_TEXT } from './outboxPolicy'
import { keepsClientIds, newClientId } from './requestPolicy'

/** How long a send waits for the link to come back before it gives up on asking again. */
const BACK_WITHIN_MS = 15_000

/** The request went and its answer was lost; it may have run on the computer. */
export class MaybeSent extends Error {
  readonly code = 'maybe_sent'
  constructor() {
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
  const withId = { ...params, clientId: newClientId() }
  // The host session the request goes on: the one now, or the first the link connects on.
  let sentOn: number | null = null
  const offState = link.onState((state) => {
    if (sentOn === null && state.kind === 'connected') sentOn = state.session
  })
  try {
    return (await link.request(method, withId)) as T
  } catch (error) {
    if (!lostAnswer(error) || sentOn === null) throw error
    if (!keepsClientIds(link.state) && link.state.kind === 'connected') throw new MaybeSent()
    if (!(await connectedAfter(link, sentOn, BACK_WITHIN_MS))) throw new MaybeSent()
    // The computer it reached again may be an older one, which would run it twice.
    if (!keepsClientIds(link.state)) throw new MaybeSent()
    return (await link.request(method, withId)) as T
  } finally {
    offState()
  }
}
