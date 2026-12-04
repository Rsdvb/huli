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

function connectedWithin(link: HostLink, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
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
      if (state.kind === 'connected') finish(true)
      else if (state.kind === 'stopped') finish(false)
    })
    if (done) off()
  })
}

/** `link.request(method, params)` with a client id, asked again once if its answer was lost. */
export async function requestOnce<T>(
  link: HostLink,
  method: string,
  params: Record<string, unknown>,
): Promise<T> {
  const withId = { ...params, clientId: newClientId() }
  const keepsIds = keepsClientIds(link.state)
  try {
    return (await link.request(method, withId)) as T
  } catch (error) {
    if (!lostAnswer(error)) throw error
    if (!keepsIds) throw new MaybeSent()
    // The link reports the drop before it reconnects; wait for the next connection.
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (!(await connectedWithin(link, BACK_WITHIN_MS))) throw new MaybeSent()
    return (await link.request(method, withId)) as T
  }
}
