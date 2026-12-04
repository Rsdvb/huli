// The outbox's rules, apart from its files and its store so the phone's tests read them: which
// waiting message goes next, what a failed send means, and when one that may go later is tried
// again.

import { failedUnsent } from '@shared/remote/link'

/** What the outbox needs of an item to order it. */
export interface Queued {
  id: string
  sessionId: string | null
  failed?: string
}

/**
 * The next item to send: the oldest not failed, not tried this round and not waiting for its
 * retry, and never one behind an earlier message of its session that has not gone, so a session's
 * messages arrive in the order they were written.
 */
export function pickNext<T extends Queued>(
  items: readonly T[],
  tried: ReadonlySet<string>,
  waiting: ReadonlyMap<string, number>,
  now: number,
): T | null {
  const blocked = new Set<string>()
  for (const item of items) {
    const held =
      item.failed !== undefined || tried.has(item.id) || (waiting.get(item.id) ?? 0) > now
    if (held) {
      if (item.sessionId !== null) blocked.add(item.sessionId)
      continue
    }
    if (item.sessionId === null || !blocked.has(item.sessionId)) return item
  }
  return null
}

/**
 * - `retry`: the send may work later (the connection went before the message did, the computer was
 *   busy), or it went and the computer keeps its client id, so sending it again runs it once.
 * - `unsure`: it went and the answer was lost, and an older computer would run it again: the user
 *   decides, rather than the agent getting it twice.
 * - `refused`: the computer said no.
 */
export type Failure = 'retry' | 'unsure' | 'refused'

/** Codes a later try may get past. */
const TRANSIENT = new Set(['host_restarted', 'busy', 'unavailable', 'host_offline', 'timeout'])

/** `keepsIds`: the computer the item went to runs a request sent again under its id once. */
export function classifyFailure(error: unknown, keepsIds: boolean): Failure {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code !== 'string') return 'retry'
  if (!TRANSIENT.has(code)) return 'refused'
  if (code === 'host_restarted' && !failedUnsent(error) && !keepsIds) return 'unsure'
  return 'retry'
}

/** How long an item waits before its next try after `attempts` failures: 2 s doubling to 2 min. */
export function retryAfter(attempts: number): number {
  return Math.min(120_000, 2_000 * 2 ** Math.max(0, attempts - 1))
}

/** What the composer shows on an item that may have gone. */
export const UNSURE_TEXT = '连接中断，这条可能已经送达。先看看会话里有没有，再决定是否重试。'
