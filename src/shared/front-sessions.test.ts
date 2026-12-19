import { describe, expect, it, vi } from 'vitest'
import { FrontSessionsTracker } from './front-sessions'

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('FrontSessionsTracker', () => {
  it('commits the dedupe key only after sessions.show succeeds and retries after transient failure', async () => {
    const tracker = new FrontSessionsTracker()
    const first = deferred()
    const second = deferred()
    const send = vi
      .fn<(ids: string[]) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)

    // Identical non-forced sync while in flight is coalesced.
    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)

    // Transient remote disconnect rejects the first call -> key must NOT be committed.
    first.reject(new Error('remote host disconnected'))
    await Promise.resolve()
    await Promise.resolve()

    // Subsequent sync with the same key retries immediately.
    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)

    second.resolve()
    await Promise.resolve()

    // Once acknowledged, identical non-forced sync is deduplicated.
    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(false)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('re-sends on force (e.g. remote host resync) and when a visible foreground session becomes unread', async () => {
    const tracker = new FrontSessionsTracker()
    const cleared: string[][] = []
    const send = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue(undefined)

    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(true)
    await Promise.resolve()

    // Forced sync (resync/opened) bypasses the acknowledged dedupe cache.
    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        force: true,
        send,
      }),
    ).toBe(true)
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(2)

    // Foreground session receives unread -> self-heals by re-sending sessions.show and clearing locally.
    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        unreadSessionIds: ['s-remote'],
        send,
        onClearUnread: (ids) => cleared.push([...ids]),
      }),
    ).toBe(true)
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(3)
    expect(cleared).toEqual([['s-remote']])
  })

  it('re-sends when unread arrives while an earlier sessions.show with the same key is still in flight', async () => {
    const tracker = new FrontSessionsTracker()
    const first = deferred()
    const second = deferred()
    const send = vi
      .fn<(ids: string[]) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(true)

    // Unread arrives before first RPC resolves -> must send a fresh sessions.show to beat the race.
    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        unreadSessionIds: ['s-remote'],
        send,
      }),
    ).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)

    // Stale first rejection must not overwrite the newer in-flight/acknowledged state.
    first.reject(new Error('stale'))
    second.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(
      tracker.sync({
        sessionIds: ['s-remote'],
        key: 'host-a\0s-remote',
        send,
      }),
    ).toBe(false)
  })

  it('re-sends A when switching A -> B -> A before B resolves', async () => {
    const tracker = new FrontSessionsTracker({ retryDelaysMs: [] })
    const firstA = deferred()
    const inFlightB = deferred()
    const secondA = deferred()
    const send = vi
      .fn<(ids: string[]) => Promise<void>>()
      .mockReturnValueOnce(firstA.promise)
      .mockReturnValueOnce(inFlightB.promise)
      .mockReturnValueOnce(secondA.promise)

    expect(tracker.sync({ sessionIds: ['A'], key: 'A', send })).toBe(true)
    firstA.resolve()
    await Promise.resolve()

    // Switch to B while B remains in flight.
    expect(tracker.sync({ sessionIds: ['B'], key: 'B', send })).toBe(true)

    // Quickly return to A before B resolves -> must send A instead of matching acknowledgedKey.
    expect(tracker.sync({ sessionIds: ['A'], key: 'A', send })).toBe(true)
    expect(send).toHaveBeenCalledTimes(3)
    expect(send).toHaveBeenLastCalledWith(['A'])

    // Stale B resolution must not overwrite the newer A sync.
    inFlightB.resolve()
    secondA.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(tracker.sync({ sessionIds: ['A'], key: 'A', send })).toBe(false)
  })

  it('schedules bounded automatic retry on failure and cancels retry on newer sync or reset', async () => {
    vi.useFakeTimers()
    try {
      const tracker = new FrontSessionsTracker({ retryDelaysMs: [50, 100] })
      const send = vi
        .fn<(ids: string[]) => Promise<void>>()
        .mockRejectedValueOnce(new Error('offline-1'))
        .mockRejectedValueOnce(new Error('offline-2'))
        .mockResolvedValueOnce(undefined)

      expect(tracker.sync({ sessionIds: ['s1'], key: 's1', send })).toBe(true)
      expect(send).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(50)
      expect(send).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(100)
      expect(send).toHaveBeenCalledTimes(3)

      // After succeeding, deduped again and no extra retries fire.
      await vi.advanceTimersByTimeAsync(500)
      expect(send).toHaveBeenCalledTimes(3)
      expect(tracker.sync({ sessionIds: ['s1'], key: 's1', send })).toBe(false)

      // Failure retry is cancelled when a newer sync arrives.
      send.mockRejectedValueOnce(new Error('offline-3'))
      expect(tracker.sync({ sessionIds: ['s2'], key: 's2', send })).toBe(true)
      await Promise.resolve()
      await Promise.resolve()
      // Returning to already-acknowledged s1 supersedes s2 and cancels its retry timer.
      expect(tracker.sync({ sessionIds: ['s1'], key: 's1', send })).toBe(false)
      await vi.advanceTimersByTimeAsync(500)
      expect(send).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })
})
