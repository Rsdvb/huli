// One session's thread as the phone shows it: the latest page from `sessions.open`, kept current
// by the host's patches while the screen watches it, with older pages read on demand. A gap in
// the patches, or a new connection, reads the snapshot again.
//
// Huli: pages are lean (`lean`): a tool call carries what its folded step shows, and its card reads
// the rest when it opens (fullEntry.ts). A read again names the thread the phone holds (`known`),
// which a computer that has nothing new for it answers without entries; an older computer ignores
// both and sends the page whole. So does the first read of a session gone back to (heldThreads.ts).
//
// The thread lives in a store, not in the screen's state: the screen selects what it needs (its
// session, the turn's phase, what waits) and only the conversation list follows every patch.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { useIsFocused } from 'expo-router'
import type { HostEvent } from '@shared/agent-host'
import type { HostLink, LinkState } from '@shared/remote/link'
import {
  applyPatches,
  prependEntries,
  shareEntries,
  sameEntries,
  threadFromSnapshot,
  type OlderPage,
  type PatchBatch,
  type PlanEntry,
  type KnownThread,
  type SessionSnapshot,
  type ThreadEntry,
  type ThreadState,
} from '@shared/thread'
import { dropThread, readThread, recentThread, writeThread } from './cache'
import { useComputerId } from './host'
import { heldThread, holdThread } from './heldThreads'
import { hostErrorText } from './hostErrors'
import { createStore, useSelector, type Store } from './select'
import { viewsOf } from './sessionViews'
import { noteToolChanges } from './threadChanges'
import { keepOlderPages } from './threadMerge'
import { GONE_TEXT, readRetryWait } from './threadRetry'

export interface ThreadView {
  /** The thread, null until there is one; read it with `useThreadSelector`. */
  store: Store<ThreadState | null>
  /** The thread is the cache's copy from an earlier visit; the computer has not sent it yet. */
  cached: boolean
  /** The cache was looked in, whether or not it held the thread. */
  cacheRead: boolean
  /** Why the computer's copy could not be read; the cache's, if any, still shows. */
  error: string | null
  /** The computer has no such session (deleted, or in the recycle bin): it is not read again. */
  gone: boolean
  /**
   * How many times the computer's copy has been read: one read after the app comes back to the
   * front holds what happened while it was away, even when the thread came out the same.
   */
  reads: number
  /** Reads the computer's copy again now, as it does by itself a while after a failure. */
  retry(): void
  hasOlder: boolean
  loadingOlder: boolean
  /** Why the last read of an older page failed, until one succeeds. */
  olderError: string | null
  loadOlder(): void
  /**
   * Reads back to the turn holding the thread position `pos` in one page, for a jump to a message
   * not read yet; resolves once it is in (or could not be read).
   */
  loadThrough?(pos: number): Promise<void>
  /** What waits for the user, which may lie on a page not read yet. */
  requests: ThreadEntry[]
  reloadRequests(): void
  /** The latest plan when it lies on a page not read yet, for the plan above the composer. */
  plan: PlanEntry | null
}

/** How often at most a watched thread is written to the cache while it changes. */
const SAVE_EVERY = 5000
/**
 * How often at most patches reach the screen while they stream in: a reply's tokens come in many
 * small batches, and each one applied alone would copy the thread and redraw the conversation.
 */
const APPLY_EVERY = 50
/**
 * How long the requests' read waits, so a stream of batches that may change them reads them once
 * rather than once a batch.
 */
const REQUESTS_AFTER = 250
/**
 * How long a session keeps its watch after moving to the background so brief app switches do not
 * unwatch and re-open the thread on return. `sessions.show` still drops immediately for pushes.
 */
const WATCH_BACKGROUND_GRACE_MS = 25_000

export function useThread(link: HostLink, sessionId: string, state: LinkState): ThreadView {
  const computer = useComputerId()
  // A copy still in memory shows on the first frame; the file's, a moment later.
  // Huli: one left in this run shows as it was, and its first read names where it stood.
  const [left] = useState(() => (computer ? heldThread(computer, sessionId) : null))
  const [first] = useState(() => {
    if (left) return left.thread
    const copy = computer ? recentThread(computer, sessionId) : null
    return copy
      ? threadFromSnapshot({ session: copy.session, entries: copy.entries, seq: -1 })
      : null
  })
  const store = useMemo(() => createStore<ThreadState | null>(first), [first])
  const setThread = store.set
  const [cached, setCached] = useState(first !== null)
  const [cacheRead, setCacheRead] = useState(first !== null || !computer)
  const cachedRef = useRef(first !== null)
  const [error, setError] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [older, setOlderState] = useState<number | null>(null)
  // The cursor as it is now, for answers that come after it may have moved.
  const olderRef = useRef<number | null>(null)
  const setOlder = useCallback((next: number | null) => {
    olderRef.current = next
    setOlderState(next)
  }, [])
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderError, setOlderError] = useState<string | null>(null)
  const [requests, setRequests] = useState<ThreadEntry[]>([])
  const [plan, setPlan] = useState<PlanEntry | null>(null)
  const [reads, setReads] = useState(0)
  const seq = useRef(-1)
  // Huli: the copy of the thread `seq` counts in on the computer, from the last page it sent.
  const epoch = useRef<string | null>(null)
  const pending = useRef<PatchBatch[] | null>(null)
  const generation = useRef(0)
  const live = useRef(false)
  const inFrontRef = useRef(AppState.currentState !== 'background')
  const needsOpen = useRef(false)
  /** Batches taken in but not yet applied, and the timer that applies them together. */
  const queued = useRef<PatchBatch[]>([])
  const applyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const appliedAt = useRef(0)
  // After a failed read, until it is tried again: patches meanwhile go unread, as the next read
  // has them, rather than each starting a read of its own.
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const failures = useRef(0)
  const openRef = useRef<() => Promise<void>>(async () => {})
  // A new session on the computer watches nothing yet, as after a move it could not resume: the
  // thread is watched and read afresh there. While the link is down the last one counts, so a
  // session the computer resumes, which sends again the patches it missed, reads nothing again.
  const lastSession = useRef<{ link: HostLink; session: number } | null>(null)
  if (state.kind === 'connected') lastSession.current = { link, session: state.session }
  const hostSession = lastSession.current?.link === link ? lastSession.current.session : 0

  // Until the computer sends the thread, the cache's copy from an earlier visit shows, read-only.
  // The copy in memory is already shown, and the file holds no more than it.
  useEffect(() => {
    if (!computer || first) return
    let current = true
    void readThread(computer, sessionId)
      .then((copy) => {
        if (!current || !copy || live.current) return
        cachedRef.current = true
        setCached(true)
        setThread(threadFromSnapshot({ session: copy.session, entries: copy.entries, seq: -1 }))
      })
      .catch(() => {})
      .finally(() => {
        if (current) setCacheRead(true)
      })
    return () => {
      current = false
    }
  }, [computer, sessionId, first, setThread])

  // The thread the computer sent goes to the cache now and then, and when the screen closes.
  const latest = useRef<ThreadState | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A session deleted on the computer is dropped from the cache (host.tsx); this screen's last
  // write must not put it back.
  const dropped = useRef(false)
  const idle = useRef<number | null>(null)
  const cancelSave = useCallback(() => {
    if (idle.current !== null) cancelIdleCallback(idle.current)
    idle.current = null
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
  }, [])
  const stopSaving = useCallback(() => {
    dropped.current = true
    latest.current = null
    cancelSave()
  }, [cancelSave])
  useEffect(
    () =>
      link.onHostEvent((raw) => {
        const event = raw as HostEvent
        if (event.type === 'session.removed' && event.sessionId === sessionId) stopSaving()
      }),
    [link, sessionId, stopSaving],
  )
  useEffect(() => {
    if (!computer) return
    const save = () => {
      const thread = store.get()
      if (cachedRef.current || dropped.current || !thread) return
      latest.current = thread
      if (saveTimer.current || idle.current !== null) return
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null
        idle.current = requestIdleCallback(
          () => {
            idle.current = null
            if (latest.current) void writeThread(computer, latest.current)
            latest.current = null
          },
          { timeout: 1000 },
        )
      }, SAVE_EVERY)
    }
    save()
    return store.subscribe(save)
  }, [computer, store])
  useEffect(
    () => () => {
      cancelSave()
      if (computer && latest.current) void writeThread(computer, latest.current)
      latest.current = null
    },
    [computer, cancelSave],
  )

  // Huli: before the effects below let go of the batches not applied yet, which `seq` counts.
  const planRef = useRef(plan)
  planRef.current = plan
  useEffect(
    () => () => {
      const thread = store.get()
      if (!computer || !live.current || dropped.current || !thread || !epoch.current) return
      holdThread(
        computer,
        {
          thread,
          epoch: epoch.current,
          seq: seq.current,
          older: olderRef.current,
          plan: planRef.current,
        },
        queued.current,
      )
    },
    [computer, store],
  )

  const requestsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadRequests = useCallback(() => {
    if (requestsTimer.current) return
    requestsTimer.current = setTimeout(() => {
      requestsTimer.current = null
      void (link.request('sessions.requests', { sessionId }) as Promise<{ entries: ThreadEntry[] }>)
        .then((answer) =>
          setRequests((was) => (sameEntries(was, answer.entries) ? was : answer.entries)),
        )
        .catch(() => {})
    }, REQUESTS_AFTER)
  }, [link, sessionId])
  useEffect(
    () => () => {
      if (requestsTimer.current) clearTimeout(requestsTimer.current)
      requestsTimer.current = null
    },
    [link, sessionId],
  )

  const applyQueued = useCallback(() => {
    applyTimer.current = null
    appliedAt.current = Date.now()
    const batches = queued.current
    if (batches.length === 0) return
    queued.current = []
    const patches = batches.length === 1 ? batches[0]!.patches : batches.flatMap((b) => b.patches)
    setThread((current) => {
      if (!current) return current
      const next = applyPatches(current, patches, { partial: true })
      noteToolChanges(current, next, patches)
      return next
    })
    if (patches.some((p) => p.op === 'entry.add' || p.op === 'entry.update')) reloadRequests()
  }, [reloadRequests, setThread])

  // Whatever waits to be applied belongs to the thread as it was; a new snapshot replaces it.
  const dropQueued = () => {
    queued.current = []
    if (applyTimer.current) clearTimeout(applyTimer.current)
    applyTimer.current = null
  }

  const open = useCallback(async () => {
    const mine = ++generation.current
    needsOpen.current = false
    if (retryTimer.current) clearTimeout(retryTimer.current)
    retryTimer.current = null
    // Batches taken in already count in `seq`, which the read names as held: they are applied
    // now, or a thread the computer answers as unchanged would miss them.
    if (applyTimer.current) clearTimeout(applyTimer.current)
    applyQueued()
    pending.current = []
    try {
      // Only the computer's own copy is named, never the cache's.
      const held = live.current && store.get() !== null && epoch.current !== null
      const back = live.current ? null : left
      const known: KnownThread | undefined = held
        ? { epoch: epoch.current!, seq: seq.current }
        : back
          ? { epoch: back.epoch, seq: back.seq }
          : undefined
      await viewsOf(link).ensureWatched(sessionId)
      const snapshot = (await link.request('sessions.open', {
        sessionId,
        lean: true,
        ...(known ? { known } : {}),
      })) as SessionSnapshot
      if (mine !== generation.current) return
      epoch.current = snapshot.epoch ?? null
      const current = store.get()
      if (snapshot.unchanged && known && current) {
        // Nothing new: the thread stays, with what came in since the computer answered.
        let kept = current
        seq.current = snapshot.seq
        for (const batch of pending.current ?? []) {
          if (batch.seq <= seq.current) continue
          kept = applyPatches(kept, batch.patches, { partial: true })
          seq.current = batch.seq
        }
        pending.current = null
        if (back) {
          live.current = true
          cachedRef.current = false
          setCached(false)
          setOlder(back.older)
          setPlan(back.plan)
        }
        setThread({ ...kept, session: { ...kept.session, ...snapshot.session } })
        setError(null)
        setGone(false)
        dropped.current = false
        setReads((count) => count + 1)
        failures.current = 0
        reloadRequests()
        return
      }
      // Pages read before this one stay when the snapshot reaches back to them.
      const merged =
        live.current || back
          ? keepOlderPages(
              current,
              threadFromSnapshot(snapshot),
              back ? back.older : olderRef.current,
              snapshot.older,
            )
          : { thread: threadFromSnapshot(snapshot), older: snapshot.older }
      let next = merged.thread
      seq.current = snapshot.seq
      for (const batch of pending.current ?? []) {
        if (batch.seq <= seq.current) continue
        next = applyPatches(next, batch.patches, { partial: true })
        seq.current = batch.seq
      }
      pending.current = null
      live.current = true
      cachedRef.current = false
      setCached(false)
      // The entries the screen shows already keep their objects, so only what changed redraws.
      setThread((current) => shareEntries(current, next))
      setOlder(merged.older)
      setPlan(snapshot.plan ?? null)
      setError(null)
      setGone(false)
      dropped.current = false
      setReads((count) => count + 1)
      failures.current = 0
      reloadRequests()
    } catch (failure) {
      if (mine !== generation.current) return
      // What came in while it was read is not kept: the next read has it.
      pending.current = null
      const wait = readRetryWait(failure, failures.current)
      if (wait === null) {
        stopSaving()
        if (computer) void dropThread(computer, sessionId)
        setGone(true)
        setError(GONE_TEXT)
        return
      }
      setError(hostErrorText(failure, '打不开这个会话。'))
      failures.current++
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null
        void openRef.current()
      }, wait)
    }
  }, [
    link,
    sessionId,
    computer,
    left,
    reloadRequests,
    setThread,
    store,
    applyQueued,
    setOlder,
    stopSaving,
  ])
  openRef.current = open

  useEffect(() => {
    const off = link.onHostEvent((raw) => {
      const event = raw as HostEvent
      if (event.type !== 'session.patches' || event.batch.sessionId !== sessionId) return
      if (retryTimer.current) return
      const batch = event.batch
      if (pending.current) {
        pending.current.push(batch)
        return
      }
      if (batch.seq <= seq.current) return
      if ((batch.from ?? batch.seq) > seq.current + 1) {
        // Patches went missing, as across a dropped connection: read the snapshot again once in front.
        if (inFrontRef.current) void open()
        else needsOpen.current = true
        return
      }
      seq.current = batch.seq
      // A patch applies to the computer's thread only, never to the cache's copy.
      if (!live.current) return
      queued.current.push(batch)
      if (!inFrontRef.current || applyTimer.current) return
      // The first batch after a pause shows at once; the rest wait for the next slot.
      const wait = Math.max(0, appliedAt.current + APPLY_EVERY - Date.now())
      applyTimer.current = setTimeout(applyQueued, wait)
    })
    return () => {
      off()
      // A new link or session reads its snapshot afresh, which has these.
      dropQueued()
    }
  }, [link, sessionId, open, applyQueued])

  // Short background switches keep the watch warm (while `sessions.show` drops immediately so
  // pushes and Live Activity stay accurate); longer stays release the watch so background turns
  // cost the phone no work and re-read on return.
  const inFront = useInFront()
  const { watchActive, longAway } = useWatchWindow(inFront)
  const longAwayRef = useRef(longAway)
  longAwayRef.current = longAway
  const handledLongAway = useRef(0)

  useEffect(() => {
    if (!hostSession || !watchActive) return
    failures.current = 0
    handledLongAway.current = longAwayRef.current
    // A counter, not a node: the cleanup moves on whatever value it holds by then.
    const generations = generation
    const letGo = viewsOf(link).holdWatch(sessionId)
    void open()
    return () => {
      generations.current++
      if (retryTimer.current) clearTimeout(retryTimer.current)
      retryTimer.current = null
      letGo()
    }
  }, [hostSession, watchActive, open, link, sessionId])

  useEffect(() => {
    inFrontRef.current = inFront
    if (!inFront) return
    const staleReturn = longAway !== handledLongAway.current
    if (staleReturn) handledLongAway.current = longAway
    if ((needsOpen.current || staleReturn) && watchActive && hostSession) {
      needsOpen.current = false
      void openRef.current()
      return
    }
    if (queued.current.length > 0 && !applyTimer.current) {
      applyQueued()
    }
  }, [inFront, longAway, watchActive, hostSession, applyQueued])

  // Shown while this is the session screen focused last (sessionViews.ts) and the app is in front.
  const focused = useIsFocused()
  const [screen] = useState(() => ({}))
  useEffect(() => {
    if (!inFront) return
    return viewsOf(link).holdShown(screen, sessionId)
  }, [inFront, link, sessionId, screen])
  useEffect(() => {
    if (focused && inFront) viewsOf(link).focusShown(screen)
  }, [focused, inFront, link, screen])

  // The computer dropped patches this phone fell behind on: the thread is read again.
  useEffect(
    () =>
      link.onMessage((message) => {
        if (message.type === 'resync' && live.current) {
          if (inFrontRef.current) void openRef.current()
          else needsOpen.current = true
        }
      }),
    [link],
  )

  // The list and a search can reach the same page before React has rendered
  // loadingOlder. Share that read; a search still outside it continues from the
  // new cursor in Conversation. A reconnect invalidates the previous generation.
  const readingPage = useRef<{ generation: number; done: Promise<void> } | null>(null)
  const readPage = useCallback(
    (from?: number): Promise<void> => {
      const mine = generation.current
      if (readingPage.current?.generation === mine) return readingPage.current.done
      const before = olderRef.current
      if (before === null || (from !== undefined && from >= before) || !store.get()) {
        return Promise.resolve()
      }
      setLoadingOlder(true)
      const read = async () => {
        try {
          const page = (await link.request('sessions.page', {
            sessionId,
            before,
            ...(from !== undefined ? { from } : {}),
            lean: true,
          })) as OlderPage
          if (generation.current !== mine || olderRef.current !== before) return
          setThread((current) => (current ? prependEntries(current, page.entries) : current))
          setOlder(page.older)
          setOlderError(null)
        } catch (failure) {
          if (generation.current === mine && olderRef.current === before) {
            setOlderError(hostErrorText(failure, '没能读取更早的内容。'))
          }
        }
      }
      const done = read().finally(() => {
        if (readingPage.current?.done !== done) return
        readingPage.current = null
        setLoadingOlder(false)
      })
      readingPage.current = { generation: mine, done }
      return done
    },
    [link, sessionId, store, setThread, setOlder],
  )
  const loadOlder = useCallback(() => {
    if (older !== null && olderRef.current === older) void readPage()
  }, [older, readPage])

  const retry = useCallback(() => {
    failures.current = 0
    void openRef.current()
  }, [])

  return {
    store,
    cached,
    cacheRead,
    error,
    gone,
    reads,
    retry,
    hasOlder: older !== null && !cached,
    loadingOlder,
    olderError,
    loadOlder,
    loadThrough: readPage,
    requests,
    reloadRequests,
    plan,
  }
}

/** Whether the app is in front or about to be: not while it is in the background. */
function useInFront(): boolean {
  const [inFront, setInFront] = useState(AppState.currentState !== 'background')
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setInFront(next !== 'background'),
    )
    return () => subscription.remove()
  }, [])
  return inFront
}

/**
 * Holds `watchActive` through brief background stays (up to `WATCH_BACKGROUND_GRACE_MS`). If iOS
 * suspends timers past the grace window while away, `longAway` signals the foreground return to
 * re-read even if `watchActive` stayed true.
 */
function useWatchWindow(inFront: boolean): { watchActive: boolean; longAway: number } {
  const [watchActive, setWatchActive] = useState(inFront)
  const [longAway, setLongAway] = useState(0)
  const watchActiveRef = useRef(inFront)
  const awayAt = useRef<number | null>(inFront ? null : Date.now())

  useEffect(() => {
    if (inFront) {
      const elapsed = awayAt.current === null ? 0 : Date.now() - awayAt.current
      awayAt.current = null
      if (watchActiveRef.current && elapsed >= WATCH_BACKGROUND_GRACE_MS) {
        setLongAway((n) => n + 1)
      }
      watchActiveRef.current = true
      setWatchActive(true)
      return
    }
    awayAt.current ??= Date.now()
    const timer = setTimeout(() => {
      watchActiveRef.current = false
      setWatchActive(false)
    }, WATCH_BACKGROUND_GRACE_MS)
    return () => clearTimeout(timer)
  }, [inFront])

  return { watchActive, longAway }
}

/** Part of a session's thread: redraws only when it changes by `equal`, and not while `paused`. */
export function useThreadSelector<S>(
  view: Pick<ThreadView, 'store'>,
  select: (thread: ThreadState | null) => S,
  equal?: (a: S, b: S) => boolean,
  paused?: boolean,
): S {
  return useSelector(view.store, select, equal, paused)
}
