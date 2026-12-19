/**
 * Tracks foreground `sessions.show` synchronization with local and remote hosts.
 *
 * Key invariants:
 * - The deduplication key is only committed after the `sessions.show` RPC resolves, so a transient
 *   remote disconnect never permanently suppresses retries.
 * - While a request is in flight, identical non-forced syncs are coalesced, except when a visible
 *   session became unread (which must re-send immediately to beat race conditions), or when the
 *   desired key switches back to a previously acknowledged key while another key is still in flight
 *   (A -> B -> A race).
 * - Transient RPC failures schedule a bounded retry for the latest desired state; any newer sync
 *   or `reset()` cancels pending retries immediately.
 * - Out-of-order completions from superseded requests are ignored via a monotonic sequence number.
 */
export interface FrontSessionsSyncInput {
  sessionIds: string[]
  key: string
  unreadSessionIds?: readonly string[]
  force?: boolean
  send: (sessionIds: string[]) => Promise<unknown>
  onClearUnread?: (sessionIds: readonly string[]) => void
}

const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [800, 2_000, 5_000]

export class FrontSessionsTracker {
  private acknowledgedKey: string | null = ''
  private inFlightKey: string | null = null
  private seq = 0
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private readonly retryDelaysMs: readonly number[]

  constructor(options?: { retryDelaysMs?: readonly number[] }) {
    this.retryDelaysMs = options?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private dispatch(input: FrontSessionsSyncInput, attempt: number): void {
    this.clearRetryTimer()
    const seq = ++this.seq
    this.inFlightKey = input.key
    void input.send(input.sessionIds).then(
      () => {
        if (seq !== this.seq) return
        this.acknowledgedKey = input.key
        this.inFlightKey = null
      },
      () => {
        if (seq !== this.seq) return
        this.inFlightKey = null
        if (this.acknowledgedKey === input.key) {
          this.acknowledgedKey = null
        }
        const delayMs = this.retryDelaysMs[attempt]
        if (delayMs === undefined) return
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null
          if (seq !== this.seq) return
          this.dispatch(input, attempt + 1)
        }, delayMs)
      },
    )
  }

  sync(input: FrontSessionsSyncInput): boolean {
    const unread = input.unreadSessionIds ?? []
    const hasUnread = unread.length > 0
    // Compare against the latest in-flight key when one exists so an A -> B -> A switch while B is
    // still in flight always sends A instead of matching the stale acknowledgedKey.
    const effectiveKey = this.inFlightKey ?? this.acknowledgedKey
    const shouldSend = input.force === true || hasUnread || input.key !== effectiveKey
    // Any newer sync supersedes pending failure retries for earlier states.
    this.clearRetryTimer()
    if (!shouldSend) return false

    if (hasUnread) {
      input.onClearUnread?.(unread)
    }

    this.dispatch(input, 0)
    return true
  }

  reset(): void {
    this.clearRetryTimer()
    this.acknowledgedKey = null
    this.inFlightKey = null
    this.seq++
  }
}
