// Huli: 一键允许 from the sidebar's rows. A row answers its session's oldest request with allow
// once, and only when that request is a plain one the host does not judge high; 全部允许 answers
// as the thread's 全部同意 does (`permissions.respondAll`), leaving the rest for the user, in one
// session or across a parent's tree and Needs you.

import { bulkOption, bulkSplit, type QueuedRequest } from '@shared/permission-queue'

/** What a row's 允许 and 全部允许 would answer in one session, read from its waiting entries. */
export interface QuickAllow {
  sessionId: string
  /** The session's queue, oldest first. */
  queue: readonly QueuedRequest[]
  /** The oldest request, which 允许 allows once with `optionId`. */
  head: QueuedRequest
  optionId: string
  /** What 全部允许 allows once, oldest first, and what it leaves for the user. */
  answered: QueuedRequest[]
  skipped: QueuedRequest[]
}

/** The session's quick allow, or null when its oldest request is not one a click may allow. */
export function quickAllowOf(
  sessionId: string,
  queue: readonly QueuedRequest[],
): QuickAllow | null {
  const head = queue[0]
  const optionId = head ? bulkOption(head, 'allow') : null
  if (!head || !optionId) return null
  return { sessionId, queue, head, optionId, ...bulkSplit(queue, 'allow') }
}

/** One session's requests as read for a 全部允许 over several sessions. */
export interface SessionQueue {
  sessionId: string
  /** Its queue, oldest first, as read. */
  queue: readonly QueuedRequest[]
  /** What its row counts as waiting when read, waits outside the queue included. */
  count: number
}

/** One session's part of a 全部允许 over several sessions. */
export interface AllowPart {
  sessionId: string
  answered: QueuedRequest[]
  skipped: QueuedRequest[]
  /** Its waits outside the queue, such as a site's, a device's or a suggestion, left too. */
  others: number
}

/** What a 全部允许 over several sessions answers and leaves, the sessions with nothing left out. */
export interface AllowAll {
  parts: AllowPart[]
  /** The requests it allows once, across the sessions. */
  total: number
  /** The requests it leaves for the user: high or not plain ones, and waits outside a queue. */
  left: number
}

/**
 * 全部允许 over several sessions, each as the thread's 全部同意 answers it, with the requests
 * answered from here (`done`) taken out.
 */
export function allowAllOf(
  queues: readonly SessionQueue[],
  done: ReadonlySet<string> = new Set(),
): AllowAll {
  const parts: AllowPart[] = []
  let total = 0
  let left = 0
  for (const { sessionId, queue, count } of queues) {
    const open = queue.filter((entry) => !done.has(entry.permission.requestId))
    const { answered, skipped } = bulkSplit(open, 'allow')
    const others = Math.max(0, count - queue.length)
    if (answered.length + skipped.length + others === 0) continue
    parts.push({ sessionId, answered, skipped, others })
    total += answered.length
    left += skipped.length + others
  }
  return { parts, total, left }
}
