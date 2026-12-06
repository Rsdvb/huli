// When a session's thread is read again after a read failed. React-free, for the phone's tests.

/** How long after a failed read it is tried again, doubling with each failure up to the most. */
export const RETRY_FIRST = 2000
export const RETRY_MOST = 30_000

/** What the session screen says of a session the computer no longer has. */
export const GONE_TEXT = '电脑上找不到这个会话了，它可能已被删除或移到回收站。'

/**
 * The wait before the next read after `failures` earlier ones, or null when the failure is final:
 * a session the computer does not have (deleted, or in the recycle bin) is not there a moment
 * later, so reading it again every 30 s only kept a dead screen looking alive.
 */
export function readRetryWait(failure: unknown, failures: number): number | null {
  if ((failure as { code?: unknown } | null)?.code === 'not_found') return null
  return Math.min(RETRY_MOST, RETRY_FIRST * 2 ** Math.max(0, failures))
}
