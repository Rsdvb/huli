// The phone's sync rules, apart from React and the device: the outbox's order, failures and retry
// waits; which requests are changes with a send deadline; the thread's merge of a re-read with the
// older pages it holds; the counted watches and the one shown list; and where a session's screen
// stands on the stack.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LinkState } from '@shared/remote/link'
import { threadFromSnapshot, type ThreadEntry, type ThreadState } from '@shared/thread'
import { classifyFailure, pickNext, retryAfter } from '../src/outboxPolicy'
import {
  CHANGE_SEND_MS,
  keepsClientIds,
  newClientId,
  READ_SEND_MS,
  sendDeadline,
} from '../src/requestPolicy'
import { MaybeSent, queueOnce, requestOnce } from '../src/sendOnce'
import { SessionViews, type ViewsLink } from '../src/sessionViews'
import { stackPlan } from '../src/sessionStack'
import { keepOlderPages } from '../src/threadMerge'

describe('the outbox', () => {
  const items = [
    { id: 'a', sessionId: 's1' },
    { id: 'b', sessionId: 's1' },
    { id: 'c', sessionId: 's2' },
    { id: 'd', sessionId: null },
  ]

  it('sends the oldest first, never a session message past an earlier one', () => {
    expect(pickNext(items, new Set(), new Map(), 0)?.id).toBe('a')
    // a waits for its retry: b of the same session waits behind it, s2 goes.
    expect(pickNext(items, new Set(), new Map([['a', 5_000]]), 1_000)?.id).toBe('c')
    expect(pickNext(items, new Set(['c']), new Map([['a', 5_000]]), 1_000)?.id).toBe('d')
    // Its wait over, a goes again.
    expect(pickNext(items, new Set(), new Map([['a', 5_000]]), 6_000)?.id).toBe('a')
    const failed = [{ ...items[0]!, failed: 'no' }, ...items.slice(1)]
    expect(pickNext(failed, new Set(), new Map(), 0)?.id).toBe('c')
  })

  it('tries again what never went, or what a computer keeping ids would run once', () => {
    const unsent = { code: 'host_restarted', data: { unsent: true } }
    const lost = { code: 'host_restarted' }
    expect(classifyFailure(unsent, false)).toBe('retry')
    expect(classifyFailure({ code: 'timeout', data: { unsent: true } }, false)).toBe('retry')
    expect(classifyFailure({ code: 'busy' }, false)).toBe('retry')
    expect(classifyFailure(lost, true)).toBe('retry')
    // It may have run on an older computer, which would run it again.
    expect(classifyFailure(lost, false)).toBe('unsure')
    expect(classifyFailure({ code: 'not_found' }, true)).toBe('refused')
    expect(classifyFailure(new TypeError('Network request failed'), false)).toBe('retry')
  })

  it('waits longer after each failure, up to two minutes', () => {
    expect([1, 2, 3, 4].map(retryAfter)).toEqual([2_000, 4_000, 8_000, 16_000])
    expect(retryAfter(20)).toBe(120_000)
  })
})

describe('requests', () => {
  it('gives changes a send deadline, and reads a longer one', () => {
    expect(sendDeadline('sessions.archive')).toBe(CHANGE_SEND_MS)
    expect(sendDeadline('permissions.respond')).toBe(CHANGE_SEND_MS)
    expect(sendDeadline('sessions.queue')).toBe(CHANGE_SEND_MS)
    expect(sendDeadline('sessions.list')).toBe(READ_SEND_MS)
    expect(sendDeadline('sessions.open')).toBe(READ_SEND_MS)
    expect(sendDeadline('sessions.watch')).toBe(READ_SEND_MS)
    expect(sendDeadline('git.status')).toBe(READ_SEND_MS)
    expect(READ_SEND_MS).toBeGreaterThan(CHANGE_SEND_MS)
  })

  it('names client ids apart and reads whether the computer keeps them', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newClientId('o')))
    expect(ids.size).toBe(1000)
    const welcome = (features: string[]): LinkState =>
      ({ kind: 'connected', session: 1, welcome: { features } }) as unknown as LinkState
    expect(keepsClientIds(welcome(['client-ids']))).toBe(true)
    expect(keepsClientIds(welcome([]))).toBe(false)
    expect(keepsClientIds({ kind: 'connecting' })).toBe(false)
  })
})

describe('a thread read again', () => {
  const entry = (id: string): ThreadEntry =>
    ({ kind: 'agent', id, content: [], after: null }) as unknown as ThreadEntry
  const thread = (ids: string[]): ThreadState =>
    threadFromSnapshot({
      session: { id: 's' } as ThreadState['session'],
      entries: ids.map(entry),
      seq: 1,
    })

  it('keeps the older pages it overlaps, with their cursor', () => {
    const held = thread(['e1', 'e2', 'e3', 'e4', 'e5'])
    const snapshot = thread(['e3', 'e4', 'e5', 'e6'])
    const merged = keepOlderPages(held, snapshot, 10, 30)
    expect(merged.thread.order).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6'])
    expect(merged.older).toBe(10)
  })

  it('stands alone when it does not reach back to what is held, or starts the thread', () => {
    const held = thread(['e1', 'e2'])
    expect(keepOlderPages(held, thread(['e5', 'e6']), 10, 30)).toMatchObject({ older: 30 })
    expect(keepOlderPages(held, thread(['e5', 'e6']), 10, 30).thread.order).toEqual(['e5', 'e6'])
    expect(keepOlderPages(held, thread(['e2', 'e3']), 10, null).thread.order).toEqual(['e2', 'e3'])
    expect(keepOlderPages(null, thread(['e2']), null, 5).older).toBe(5)
  })
})

/** A link that records its requests and whose state a test sets. */
function fakeLink() {
  const sent: { method: string; params: unknown }[] = []
  const listeners = new Set<(state: LinkState) => void>()
  let state: LinkState = { kind: 'connecting' }
  const link: ViewsLink = {
    request: (method: string, params: unknown) => {
      sent.push({ method, params })
      return Promise.resolve(undefined)
    },
    onState: (listener: (state: LinkState) => void) => {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
  }
  const connect = (session: number) => {
    state = { kind: 'connected', session, welcome: {} } as unknown as LinkState
    for (const listener of listeners) listener(state)
  }
  const drop = () => {
    state = { kind: 'reconnecting', reason: null, kept: true }
    for (const listener of listeners) listener(state)
  }
  return { link, sent, connect, drop }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the sessions watched and shown', () => {
  it('unwatches only when the last screen on a session lets go', async () => {
    const t = fakeLink()
    t.connect(1)
    const views = new SessionViews(t.link)
    const first = views.holdWatch('s1')
    const second = views.holdWatch('s1')
    await views.ensureWatched('s1')
    await views.ensureWatched('s1')
    expect(t.sent.filter((r) => r.method === 'sessions.watch')).toHaveLength(1)
    first()
    first()
    expect(t.sent.some((r) => r.method === 'sessions.unwatch')).toBe(false)
    second()
    expect(t.sent.filter((r) => r.method === 'sessions.unwatch')).toEqual([
      { method: 'sessions.unwatch', params: { sessionId: 's1' } },
    ])
  })

  it('watches again on a new host session, not on one it resumed', async () => {
    const t = fakeLink()
    t.connect(1)
    const views = new SessionViews(t.link)
    views.holdWatch('s1')
    await views.ensureWatched('s1')
    t.drop()
    t.connect(1)
    await views.ensureWatched('s1')
    expect(t.sent.filter((r) => r.method === 'sessions.watch')).toHaveLength(1)
    t.drop()
    t.connect(2)
    await views.ensureWatched('s1')
    expect(t.sent.filter((r) => r.method === 'sessions.watch')).toHaveLength(2)
  })

  it('shows the screen focused last, and again on a new host session', async () => {
    const t = fakeLink()
    t.connect(1)
    const views = new SessionViews(t.link)
    const parentScreen = {}
    const childScreen = {}
    const parent = views.holdShown(parentScreen, 'parent')
    const child = views.holdShown(childScreen, 'child')
    await tick()
    const shown = () =>
      t.sent.filter((r) => r.method === 'sessions.show').map((r) => r.params as object)
    // One list for the moment both mounted: the child, in front.
    expect(shown()).toEqual([{ sessionIds: ['child'] }])
    // Back from the child: the parent is shown again, never an empty list in between.
    child()
    views.focusShown(parentScreen)
    await tick()
    expect(shown().at(-1)).toEqual({ sessionIds: ['parent'] })
    expect(shown()).toHaveLength(2)
    t.drop()
    t.connect(1)
    await tick()
    expect(shown()).toHaveLength(2)
    t.drop()
    t.connect(2)
    await tick()
    expect(shown()).toHaveLength(3)
    parent()
    await tick()
    expect(shown().at(-1)).toEqual({ sessionIds: [] })
  })

  it('stamps host session and unwatches cleanly when ensureWatched starts while disconnected', async () => {
    const pending: (() => void)[] = []
    const sent: { method: string; params: unknown }[] = []
    const listeners = new Set<(state: LinkState) => void>()
    let state: LinkState = { kind: 'reconnecting', reason: null, kept: true }
    const link: ViewsLink = {
      request: (method: string, params: unknown) => {
        sent.push({ method, params })
        if (method === 'sessions.watch') {
          return new Promise<void>((resolve) => void pending.push(resolve))
        }
        return Promise.resolve(undefined)
      },
      onState: (listener: (s: LinkState) => void) => {
        listeners.add(listener)
        listener(state)
        return () => listeners.delete(listener)
      },
    }
    const views = new SessionViews(link)
    const release = views.holdWatch('s1')
    const watching = views.ensureWatched('s1')
    // Link connects while the queued watch request is still in flight.
    state = { kind: 'connected', session: 1, welcome: {} } as unknown as LinkState
    for (const listener of listeners) listener(state)
    pending.shift()!()
    await watching
    expect(views.isWatched('s1')).toBe(true)
    // A second ensureWatched reuses the resolved watch rather than sending a duplicate.
    await views.ensureWatched('s1')
    expect(sent.filter((r) => r.method === 'sessions.watch')).toHaveLength(1)
    // Releasing now properly sends sessions.unwatch.
    release()
    expect(sent.filter((r) => r.method === 'sessions.unwatch')).toEqual([
      { method: 'sessions.unwatch', params: { sessionId: 's1' } },
    ])
  })

  it('sends sessions.unwatch if all holders leave before an in-flight watch resolves', async () => {
    const pending: (() => void)[] = []
    const sent: { method: string; params: unknown }[] = []
    const listeners = new Set<(state: LinkState) => void>()
    const state = { kind: 'connected', session: 1, welcome: {} } as unknown as LinkState
    const link: ViewsLink = {
      request: (method: string, params: unknown) => {
        sent.push({ method, params })
        if (method === 'sessions.watch') {
          return new Promise<void>((resolve) => void pending.push(resolve))
        }
        return Promise.resolve(undefined)
      },
      onState: (listener: (s: LinkState) => void) => {
        listeners.add(listener)
        listener(state)
        return () => listeners.delete(listener)
      },
    }
    const views = new SessionViews(link)
    const release = views.holdWatch('s1')
    const watching = views.ensureWatched('s1')
    release()
    pending.shift()!()
    await watching
    expect(sent.filter((r) => r.method === 'sessions.unwatch')).toEqual([
      { method: 'sessions.unwatch', params: { sessionId: 's1' } },
    ])
  })
})

describe('opening a session', () => {
  const stack = (ids: (string | null)[], index = ids.length - 1) => ({
    index,
    routes: ids.map((id) =>
      id === null ? { name: '(tabs)' } : { name: 'session/[id]', params: { id } },
    ),
  })

  it('goes back to a screen already showing it rather than pushing another', () => {
    expect(stackPlan(stack([null, 'a', 'b']), 'b')).toEqual({ kind: 'front' })
    expect(stackPlan(stack([null, 'a', 'b']), 'a')).toEqual({ kind: 'back', count: 1 })
    expect(stackPlan(stack([null, 'a', 'b', 'c']), 'a')).toEqual({ kind: 'back', count: 2 })
    expect(stackPlan(stack([null, 'a']), 'z')).toEqual({ kind: 'push' })
    expect(stackPlan(null, 'a')).toEqual({ kind: 'push' })
  })

  it("reads the app's stack under Expo Router's root route", () => {
    const root = (inner: ReturnType<typeof stack>) => ({
      index: 0,
      routes: [{ name: '__root', state: inner }],
    })
    expect(stackPlan(root(stack([null, 'a', 'search'])), 'a')).toEqual({ kind: 'back', count: 1 })
    expect(stackPlan(root(stack([null, 'a'])), 'a')).toEqual({ kind: 'front' })
    expect(stackPlan(root(stack([null])), 'a')).toEqual({ kind: 'push' })
  })
})

describe('a send asked again after a lost answer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const LOST = { code: 'host_restarted', message: 'The connection to the host ended' }
  const connected = (session: number, features = ['client-ids']): LinkState =>
    ({ kind: 'connected', session, welcome: { features } }) as unknown as LinkState

  /** A link the test moves between states, whose requests it answers in turn. */
  function fakeLink(first: LinkState) {
    const listeners = new Set<(state: LinkState) => void>()
    const asked: {
      method: string
      params: unknown
      resolve: (v: unknown) => void
      reject: (e: unknown) => void
    }[] = []
    const link = {
      state: first,
      onState(listener: (state: LinkState) => void) {
        listeners.add(listener)
        listener(link.state)
        return () => void listeners.delete(listener)
      },
      request(method: string, params: unknown, signal?: AbortSignal) {
        return new Promise((resolve, reject) => {
          asked.push({ method, params, resolve, reject })
          signal?.addEventListener('abort', () => reject(new Error('cancelled')))
        })
      },
      set(state: LinkState) {
        link.state = state
        for (const listener of [...listeners]) listener(state)
      },
    }
    return { link, asked }
  }

  it('sends one request on a healthy link, with both ids for queue and create', async () => {
    const { link, asked } = fakeLink(connected(1))
    const first = queueOnce(link, { sessionId: 's', content: [] })
    asked[0]!.resolve({ itemId: null })
    await first
    const second = requestOnce(link, 'sessions.create', {})
    asked[1]!.resolve({ id: 's2' })
    await expect(second).resolves.toEqual({ id: 's2' })
    expect(asked.map((q) => q.method)).toEqual(['sessions.queue', 'sessions.create'])
    const ids = asked.map((q) => q.params as { clientId: string; requestId: string })
    for (const pair of ids) {
      expect(pair.requestId).toBeTruthy()
      expect(pair.clientId).toBe(pair.requestId)
    }
    expect(ids[0]!.requestId).not.toBe(ids[1]!.requestId)
  })

  it('does not resend when only the second connection keeps ids', async () => {
    const { link, asked } = fakeLink(connected(1, []))
    const result = requestOnce(link, 'sessions.create', {})
    link.set(connected(2))
    asked[0]!.reject(LOST)
    await expect(result).rejects.toBeInstanceOf(MaybeSent)
    expect(asked).toHaveLength(1)
  })

  it.each(['yes', 'no', 'timeout', 'unsupported'])(
    'checks an ambiguous queue receipt only, %s',
    async (outcome) => {
      const { link, asked } = fakeLink(connected(1))
      const result = queueOnce(link, { sessionId: 's', content: [] })
      const done =
        outcome === 'yes'
          ? expect(result).resolves.toBeUndefined()
          : expect(result).rejects.toBeInstanceOf(MaybeSent)
      link.set(connected(2))
      asked[0]!.reject(LOST)
      await vi.advanceTimersByTimeAsync(0)
      const id = (asked[0]!.params as { requestId: string }).requestId
      expect(asked[1]!.params).toEqual(asked[0]!.params)
      asked[1]!.reject(LOST)
      await vi.advanceTimersByTimeAsync(0)
      expect(asked[2]).toMatchObject({
        method: 'sessions.checkSend',
        params: { scope: 's', requestId: id },
      })
      if (outcome === 'timeout') await vi.advanceTimersByTimeAsync(1_500)
      else if (outcome === 'unsupported') asked[2]!.reject({ code: 'unknown_method' })
      else asked[2]!.resolve({ sent: outcome === 'yes' })
      await done
      expect(asked).toHaveLength(3)
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('waits for a later host session, never resending on the connection that lost it', async () => {
    const { link, asked } = fakeLink(connected(1))
    const result = requestOnce<string>(link, 'sessions.queue', { sessionId: 's' })
    // The answer is lost while the link still says it is connected on the same session.
    asked[0]!.reject(LOST)
    await vi.advanceTimersByTimeAsync(100)
    expect(asked).toHaveLength(1)
    link.set({ kind: 'reconnecting', reason: null, kept: false } as LinkState)
    link.set(connected(2))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveLength(2)
    // Under the same id, which the computer runs once.
    expect(asked[1]!.params).toEqual(asked[0]!.params)
    asked[1]!.resolve('done')
    await expect(result).resolves.toBe('done')
  })

  it('resends at once when the link is on a later session already', async () => {
    const { link, asked } = fakeLink(connected(1))
    const result = requestOnce<string>(link, 'sessions.queue', { sessionId: 's' })
    link.set(connected(2))
    asked[0]!.reject(LOST)
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveLength(2)
    asked[1]!.resolve('done')
    await expect(result).resolves.toBe('done')
  })

  it('says it may have gone when the link is not back in time, or reaches an older computer', async () => {
    const away = fakeLink(connected(1))
    const late = requestOnce(away.link, 'sessions.queue', {})
    late.catch(() => {})
    away.asked[0]!.reject(LOST)
    await vi.advanceTimersByTimeAsync(15_000)
    await expect(late).rejects.toBeInstanceOf(MaybeSent)

    const older = fakeLink(connected(1))
    const twice = requestOnce(older.link, 'sessions.queue', {})
    twice.catch(() => {})
    older.asked[0]!.reject(LOST)
    older.link.set(connected(2, []))
    await vi.advanceTimersByTimeAsync(0)
    await expect(twice).rejects.toBeInstanceOf(MaybeSent)
    expect(older.asked).toHaveLength(1)
  })
})
