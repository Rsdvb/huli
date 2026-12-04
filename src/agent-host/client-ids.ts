// Huli: the requests a device names with a `clientId` (`sessions.queue`, `sessions.create`), so one
// sent again under the same id runs once. A phone sends a message again when a dropped connection
// lost the answer, though the host may have read the request; without this the agent ran the same
// prompt twice, or a second session appeared. Kept in memory for a while and up to a count, per
// device: a device's ids are its own, so two devices never collide. A request that failed is
// forgotten, so the device's retry runs it anew.

/** How long an id is remembered: longer than any phone keeps retrying one send. */
export const CLIENT_ID_WINDOW_MS = 30 * 60_000

/** How many ids are remembered at most, the oldest forgotten first. */
export const CLIENT_ID_LIMIT = 2_000

interface Seen {
  at: number
  result: Promise<unknown>
}

export class ClientIds {
  private readonly seen = new Map<string, Seen>()

  constructor(
    private readonly options: { windowMs?: number; limit?: number; now?: () => number } = {},
  ) {}

  /**
   * Runs `run`, unless the same `scope` ran it under `clientId` before and it did not fail: then
   * the first's result, the same promise while it still runs.
   */
  once<T>(scope: string, clientId: string | undefined, run: () => T | Promise<T>): Promise<T> {
    if (clientId === undefined) return Promise.resolve().then(run)
    const now = (this.options.now ?? Date.now)()
    this.prune(now)
    const key = `${scope}\u0000${clientId}`
    const known = this.seen.get(key)
    if (known) return known.result as Promise<T>
    const result = Promise.resolve().then(run)
    const entry: Seen = { at: now, result }
    this.seen.set(key, entry)
    result.catch(() => {
      if (this.seen.get(key) === entry) this.seen.delete(key)
    })
    return result
  }

  /** How many ids it remembers now. */
  get size(): number {
    return this.seen.size
  }

  private prune(now: number): void {
    const windowMs = this.options.windowMs ?? CLIENT_ID_WINDOW_MS
    const limit = this.options.limit ?? CLIENT_ID_LIMIT
    // In the order they came, so the oldest go first.
    for (const [key, entry] of this.seen) {
      if (now - entry.at < windowMs && this.seen.size < limit) break
      this.seen.delete(key)
    }
  }
}
