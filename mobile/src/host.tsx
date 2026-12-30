// The paired computers, shared by every screen: the one the app shows (the active one), its kept
// link and state, and the sessions, agents and projects it lists, kept current by its events.
// Only the active computer has a link; switching closes one link and opens the other. What the
// active computer listed last is kept in the cache (cache.ts) and shown at once on the next start.
//
// The data lives in a small external store rather than in a React context, so a screen subscribes
// through a selector (`useSession(id)`, `useHostState()`, `useLink()`...) and re-renders only when
// what it selected changed. A summary that comes in unchanged keeps its object, and so does the map
// that holds it, so rows compare by reference. `useHost()` still returns everything, for screens
// that want it all; it re-renders on any change, as the context did.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Alert, AppState } from 'react-native'
import { router } from 'expo-router'
import type { AgentStatus, HostEvent, Project, SessionSummary } from '@shared/agent-host'
import {
  DEFAULT_FEATURES,
  entryOn,
  featuresFromOff,
  type FeatureEntry,
  type FeatureSettings,
} from '@shared/features'
import { sharedOf, sharedTakes } from '@shared/remote/guest'
import { guestMay, type GuestKind } from '@shared/remote/guest-may'
import { NETWORK_ANSWER_MS, type HostLink, type LinkState } from '@shared/remote/link'
import {
  agentListParams,
  applyKnownItems,
  applySessionList,
  sessionListParams,
  type SessionListCursor,
} from '@shared/remote/host-lists'
import type { SessionFolder } from '@shared/session-folders'
import type { KeyPair } from '@shared/remote/noise'
import type { Paired } from '@shared/remote/pair'
import { admin } from './admin'
import { clearComputer, dropThread, readLists, writeLists } from './cache'
import { currentAddress, deviceKey, followAppPace, linkTo } from './connection'
import { dropDrafts } from './drafts'
import { relayUpdate, welcomePatch } from './hostRecord'
import { dropSeen } from './seen'
import { liftMuted } from './push/muted'
import { dropOutbox } from './outbox'
import { watchWakeups, type WakeReason } from './reconnect'
import { createStore, sameFields, sameItems, useSelector } from './select'
import { pushTokenOf, stopPush, syncPush } from './push/sync'
import { addPendingRemoval, cancelPendingRemoval, finishPendingRemovals } from './pendingRemovals'
import { markPaired, markRemoved } from './removedComputers'
import { fleetLink, rerouteFleet } from './fleet'
import { showLimitAlert } from './usage/limitAlert'
import {
  computerName,
  InvalidPairing,
  loadPairing,
  saveComputers,
  type RoutePick,
  type SavedComputers,
  type SavedHost,
} from './store'
import { readsFiles } from './answers'

interface Ready {
  host: SavedHost
  key: KeyPair
  link: HostLink
}

/** What the store holds; `useHost()` and the selectors read it. */
export interface HostData {
  phase: 'loading' | 'pair' | 'ready'
  notice: string | null
  computers: SavedComputers
  ready: Ready | null
  state: LinkState
  sessions: Map<string, SessionSummary>
  agents: Map<string, AgentStatus>
  projects: Project[]
  /** The user's folders of sessions on the computer; none from a computer without them. */
  folders: SessionFolder[]
  loaded: boolean
  fromCache: boolean
  syncedAt: number | null
  unreachable: boolean
  /** The link has not been up for DOWN_AFTER, so what says it is down may show. */
  down: boolean
  /** The last refresh of the lists failed or timed out; while `fromCache`, they are still old. */
  syncFailed: boolean
  /**
   * Where `sessions` stands on the computer, for the next read to ask only what changed since; null
   * reads the whole list. It never runs ahead of `sessions`, so it is cached beside them.
   */
  listCursor: SessionListCursor | null
  /**
   * The link's connection to the computer, numbered by the link, kept while the link is down: a
   * connection the computer resumes keeps its number, as it sends again every event it missed.
   * Null until the link first connects.
   */
  linkSession: number | null
  /**
   * Huli: which optional features the computer's owner has on in Settings > Features, from the
   * welcome and each `features` message; all on until a computer says otherwise.
   */
  features: FeatureSettings
}

export interface HostActions {
  /** Tries the computer again now. */
  retry(): void
  retryRead(): void
  paired(host: SavedHost, key: KeyPair, paired: Paired): Promise<void>
  /** Forgets the active computer without asking it anything, as when it removed this phone. */
  forget(notice: string | null): Promise<void>
  /** Unpairs a computer: tells it when it can be reached, then forgets it and its cache. */
  unpair(id: string): Promise<void>
  switchTo(id: string): void
  /** The name this phone shows for a computer; null goes back to the computer's own. */
  rename(id: string, label: string | null): void
  /** The way the phone reaches a computer from now on; null takes every way. */
  setRoute(id: string, route: RoutePick | null): void
  setRelayRegion(id: string, relayRegion: string | null): void
  /**
   * Reads the lists again; settles within REFRESH_LIMIT, connected or not. One read runs at a time:
   * asked while one runs, it reads again after it, or with `join` takes the one under way.
   */
  refresh(options?: RefreshOptions): Promise<void>
  /** The computer took a new name for this phone; kept until its next welcome says so too. */
  renamedDevice(name: string): void
  /**
   * The id the active computer's notifications carry, which says which computer sent one, and the
   * push token it now has; a token the other paired computers lack goes to them too.
   */
  notePushId(pushId: string, token?: string | null): void
}

export interface RefreshOptions {
  /**
   * Takes a read already under way rather than one after it: for a read that needs the lists in
   * step with the computer, not with a change just made there.
   */
  join?: boolean
  /** The session list alone, as the other lists keep up by their events while the link is up. */
  sessionsOnly?: boolean
}

export interface HostContextValue extends HostActions {
  phase: 'loading' | 'pair' | 'ready'
  notice: string | null
  /** The active computer. */
  host: SavedHost | null
  /** Every paired computer, the active one included, in the order they were paired. */
  computers: SavedHost[]
  link: HostLink | null
  state: LinkState
  sessions: Map<string, SessionSummary>
  agents: Map<string, AgentStatus>
  projects: Project[]
  /** The lists hold something to show: the computer's answer, or the cache's copy of it. */
  loaded: boolean
  /** The lists are the cache's copy; the computer has not answered since the app started. */
  fromCache: boolean
  /** When the lists were last current with the computer; null when never. */
  syncedAt: number | null
  /**
   * The link has not been up for UNREACHABLE_AFTER (or has stopped): the computer is likely off,
   * Huli is not running there, or the networks differ. The link keeps retrying with backoff.
   */
  unreachable: boolean
}

const EMPTY: SavedComputers = { active: null, hosts: [] }

// ---- The store ----

const store = createStore<HostData>({
  phase: 'loading',
  notice: null,
  computers: EMPTY,
  ready: null,
  state: { kind: 'connecting' },
  sessions: new Map(),
  agents: new Map(),
  projects: [],
  folders: [],
  loaded: false,
  fromCache: false,
  syncedAt: null,
  unreachable: false,
  down: false,
  syncFailed: false,
  listCursor: null,
  linkSession: null,
  features: DEFAULT_FEATURES,
})
const subscribe = store.subscribe

/** Huli: the features the computer says are off; the store changes only when they do. */
function takeFeatures(off: readonly unknown[]): void {
  const next = featuresFromOff(off)
  setHost((d) => (JSON.stringify(d.features) === JSON.stringify(next) ? {} : { features: next }))
}

/** The store as it is now, for code outside React or inside callbacks. */
export function getHost(): HostData {
  return store.get()
}

function setHost(change: Partial<HostData> | ((was: HostData) => Partial<HostData>)): void {
  store.set((data) => {
    const patch = typeof change === 'function' ? change(data) : change
    for (const key in patch) {
      if (patch[key as keyof HostData] !== data[key as keyof HostData]) return { ...data, ...patch }
    }
    return data
  })
}

/**
 * Part of the store: re-renders only when `select`'s answer changes by `equal` (reference by
 * default). A new answer equal to the last keeps the last's reference.
 */
export function useHostSelector<T>(
  select: (d: HostData) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): T {
  return useSelector(store, select, equal)
}

export { sameFields, sameItems }
const activeOf = (d: HostData): SavedHost | null =>
  d.computers.hosts.find((h) => h.id === d.computers.active) ?? null

const selectSessions = (d: HostData) => d.sessions
const selectAgents = (d: HostData) => d.agents
const selectProjects = (d: HostData) => d.projects
const selectFolders = (d: HostData) => d.folders
const selectState = (d: HostData) => d.state
const selectLink = (d: HostData) => d.ready?.link ?? null
const selectConnected = (d: HostData) => d.state.kind === 'connected'
const selectComputerId = (d: HostData) => activeOf(d)?.id ?? null
const selectLoaded = (d: HostData) => d.loaded
const selectDown = (d: HostData) => d.down
const selectStale = (d: HostData) => d.fromCache || (d.down && d.state.kind !== 'connected')
const selectLinkSession = (d: HostData) => d.linkSession
const selectGuest = (d: HostData) => activeOf(d)?.guest ?? null

/** Every session; changes when any does. */
export function useSessions(): Map<string, SessionSummary> {
  return useHostSelector(selectSessions)
}

/** One session's summary; changes only when that one does. */
export function useSession(id: string | null | undefined): SessionSummary | undefined {
  return useHostSelector(useCallback((d: HostData) => (id ? d.sessions.get(id) : undefined), [id]))
}

const selectHasSessions = (d: HostData) => d.sessions.size > 0

/** Whether the lists hold any session, without following each one's changes. */
export function useHasSessions(): boolean {
  return useHostSelector(selectHasSessions)
}

export function useAgents(): Map<string, AgentStatus> {
  return useHostSelector(selectAgents)
}

export function useAgent(id: string | null | undefined): AgentStatus | undefined {
  return useHostSelector(useCallback((d: HostData) => (id ? d.agents.get(id) : undefined), [id]))
}

export function useProjects(): Project[] {
  return useHostSelector(selectProjects)
}

/** The active computer's folders of sessions, in the user's order. */
export function useFolders(): SessionFolder[] {
  return useHostSelector(selectFolders)
}

export function useHostState(): LinkState {
  return useHostSelector(selectState)
}

export function useConnected(): boolean {
  return useHostSelector(selectConnected)
}

/**
 * The link's connection, which changes only with a new one: what a connection may have missed is
 * read again when this changes, not on every reconnect, as a resumed one missed nothing.
 */
export function useLinkSession(): number | null {
  return useHostSelector(selectLinkSession)
}

export function useListsLoaded(): boolean {
  return useHostSelector(selectLoaded)
}

/**
 * The link has been down a moment: what says so (正在重新连接…) shows only then, so a quick
 * reconnect, as on coming back to the front, never flickers.
 */
export function useLinkDown(): boolean {
  return useHostSelector(selectDown)
}

/**
 * The lists may be behind the computer: they are the cache's copy, or the link has been down a
 * while. What they say runs is then only what ran when last heard of.
 */
export function useListsStale(): boolean {
  return useHostSelector(selectStale)
}

/**
 * Huli: whether an entry point of an optional feature shows, as the computer's Settings > Features
 * has it; it changes only when that feature is switched.
 */
export function useEntryOn(entry: FeatureEntry): boolean {
  return useHostSelector(useCallback((d: HostData) => entryOn(d.features, entry), [entry]))
}

/** The same outside React. */
export function entryShownOnPhone(entry: FeatureEntry): boolean {
  return entryOn(store.get().features, entry)
}

/**
 * Huli: the guest this phone is on the active computer, or null on the owner's own. It is kept with
 * the computer, so what a guest has no use for stays away while the link is down too.
 */
export function useGuestKind(): GuestKind | null {
  return useHostSelector(selectGuest)
}

/** Huli: whether the computer takes such requests from this phone, which a guest's not always is. */
export function useMay(method: string): boolean {
  return useHostSelector(useCallback((d: HostData) => guestMay(selectGuest(d), method), [method]))
}

/** The same outside React, of another paired computer when `computer` names one. */
export function mayAsk(method: string, computer?: string): boolean {
  const data = store.get()
  const host = computer ? data.computers.hosts.find((h) => h.id === computer) : activeOf(data)
  return guestMay(host?.guest ?? null, method)
}

/** Huli: `mayAsk` about a session, which its owner may have shared to read or to send in alone. */
export function maySession(
  session: Pick<SessionSummary, 'shared' | 'sharedApproves'> | null | undefined,
  method: string,
  computer?: string,
): boolean {
  const shared = sharedOf(session)
  return mayAsk(method, computer) && (!shared || sharedTakes(shared, method))
}

/** Huli: whether this phone may read the files of a session's folder on the active computer. */
export function mayReadFiles(sessionId: string): boolean {
  const data = store.get()
  return readsFiles(selectGuest(data), data.sessions.get(sessionId)?.shared)
}

/** `maySession` for a screen that shows a session of the active computer. */
export function useMaySession(id: string | null | undefined, method: string): boolean {
  return useHostSelector(
    useCallback(
      (d: HostData) =>
        guestMay(selectGuest(d), method, sharedOf(id ? d.sessions.get(id) : undefined)),
      [id, method],
    ),
  )
}

/** The active computer's id, which the caches are kept under. */
export function useComputerId(): string | null {
  return useHostSelector(selectComputerId)
}

/** The active computer as saved. */
export function useActiveHost(): SavedHost | null {
  return useHostSelector(activeOf)
}

/** The link, or null while there is none. */
export function useMaybeLink(): HostLink | null {
  return useHostSelector(selectLink)
}

/**
 * The link the app had last, stopped since its computer went (removed or unpaired), until another
 * computer's link starts.
 */
let retired: HostLink | null = null

/**
 * The link, for a screen that only shows while one is up. Such a screen still renders for the
 * moment it takes to close after its computer went; it then gets the stopped link it had, whose
 * requests fail in words, rather than throwing.
 */
export function useLink(): HostLink {
  const link = useMaybeLink() ?? retired
  if (!link) throw new Error('No link to the computer')
  return link
}

const ActionsContext = createContext<HostActions | null>(null)

/** What can be done with the computers; the same functions for the life of the app. */
export function useHostActions(): HostActions {
  const actions = useContext(ActionsContext)
  if (!actions) throw new Error('useHostActions outside HostProvider')
  return actions
}

const selectComputers = (d: HostData) => ({
  computers: d.computers,
  state: d.state,
  unreachable: d.unreachable,
})

/** The paired computers and the link, without the lists: for the sheets that manage computers. */
export function useComputers(): Pick<
  HostContextValue,
  'host' | 'computers' | 'state' | 'unreachable'
> &
  HostActions {
  const actions = useHostActions()
  const d = useHostSelector(selectComputers, sameFields)
  return useMemo(
    () => ({
      ...actions,
      host: d.computers.hosts.find((h) => h.id === d.computers.active) ?? null,
      computers: d.computers.hosts,
      state: d.state,
      unreachable: d.unreachable,
    }),
    [actions, d],
  )
}

const selectAll = (d: HostData) => d

/** Everything at once; re-renders on any change. Prefer a narrower hook in hot screens. */
export function useHost(): HostContextValue {
  const actions = useHostActions()
  const d = useHostSelector(selectAll)
  return useMemo(
    () => ({
      ...actions,
      phase: d.phase,
      notice: d.notice,
      host: activeOf(d),
      computers: d.computers.hosts,
      link: d.ready?.link ?? null,
      state: d.state,
      sessions: d.sessions,
      agents: d.agents,
      projects: d.projects,
      loaded: d.loaded,
      fromCache: d.fromCache,
      syncedAt: d.syncedAt,
      unreachable: d.unreachable,
    }),
    [actions, d],
  )
}

// ---- Keeping unchanged items ----

/** Plain data equal all the way down, as JSON would see it. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  for (const k of ka) {
    if (!same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false
  }
  return true
}

/** A map of `list` by id that keeps `was`'s objects, and `was` itself, where nothing changed. */
function reconcile<T extends { id: string }>(was: Map<string, T>, list: T[]): Map<string, T> {
  const next = new Map<string, T>()
  let kept = list.length === was.size
  for (const item of list) {
    const old = was.get(item.id)
    if (old && same(old, item)) next.set(item.id, old)
    else {
      next.set(item.id, item)
      kept = false
    }
  }
  if (kept) {
    // Same items: keep the map unless the order changed.
    const a = was.keys()
    for (const id of next.keys()) if (a.next().value !== id) return next
    return was
  }
  return next
}

/** `map` with `item` set, or `map` itself when it holds an equal one. */
function withItem<T extends { id: string }>(map: Map<string, T>, item: T): Map<string, T> {
  const old = map.get(item.id)
  if (old && same(old, item)) return map
  return new Map(map).set(item.id, item)
}

/** Resolves true once the link connects, false when it stops or the time runs out. */
function connectedWithin(link: HostLink, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    let off: () => void = () => {}
    const finish = (value: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      off()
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

function timeout(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** A computer's folders of sessions; none from a computer older than folders, or on a failure. */
export function readFolders(link: HostLink, signal?: AbortSignal): Promise<SessionFolder[]> {
  return (link.request('folders.list', undefined, signal) as Promise<SessionFolder[]>).then(
    (list) => (Array.isArray(list) ? list : []),
    () => [],
  )
}

/** How long the link may try before the app says the computer cannot be reached. */
export const UNREACHABLE_AFTER = 8000

/** How long the link may be down before the app says it reconnects. */
const DOWN_AFTER = 600
/**
 * How long a foreground return waits before showing "正在重新连接…", so a session resuming
 * after a background switch settles silently instead of flashing a reconnect banner.
 */
const FOREGROUND_DOWN_AFTER = 1500
/** Window after returning from background during which a delayed drop still gets foreground grace. */
const WAKE_GRACE_WINDOW_MS = 5_000
/** Short background pause on the same network: ping the live socket without probing all routes. */
const BRIEF_BACKGROUND_MS = 15_000

/**
 * How long a refresh of the lists may take. A request waits for the link to come back rather than
 * failing, so without a limit a refresh made while the computer is away never settles, and a
 * pull-to-refresh spinner waiting on it stays on the home screen until the app is killed.
 */
const REFRESH_LIMIT = 15_000

/**
 * Runs a read of a list with a signal that aborts after REFRESH_LIMIT, so whatever waits on it, such
 * as a pull-to-refresh spinner, always settles, even when the read does not pass the signal on. A
 * read cut off by the limit fails in words.
 */
export async function withinRefreshLimit<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      limit.abort()
      reject(new Error('电脑没有及时回应。'))
    }, REFRESH_LIMIT)
  })
  try {
    return await Promise.race([read(limit.signal), expired])
  } catch (error) {
    throw limit.signal.aborted ? new Error('电脑没有及时回应。') : error
  } finally {
    clearTimeout(timer)
  }
}

const selectReady = (d: HostData) => d.ready
const selectStateKind = (d: HostData) => d.state.kind

/** A read of the lists: for which start of a computer, whether of all four, and its end. */
interface ListsRead {
  mine: number
  all: boolean
  done: Promise<void>
}

export function HostProvider(props: { children: ReactNode }) {
  const ready = useHostSelector(selectReady)
  const stateKind = useHostSelector(selectStateKind)
  const [attempt, setAttempt] = useState(0)
  const keyRef = useRef<KeyPair | null>(null)
  /** Counts the starts, so an answer meant for the computer before a switch is dropped. */
  const generation = useRef(0)
  /** The computer has answered since this start; the cache must not overwrite its lists. */
  const fresh = useRef(false)
  /** Computers being unpaired here, whose links stopping is no news to the user. */
  const unpairing = useRef(new Set<string>())

  const update = useCallback(
    (change: (hosts: SavedHost[]) => SavedHost[], active?: string | null) => {
      const current = getHost().computers
      const next: SavedComputers = {
        hosts: change(current.hosts),
        active: active === undefined ? current.active : active,
      }
      setHost({ computers: next })
      void saveComputers(next).catch(() => {})
    },
    [],
  )

  const patchHost = useCallback(
    (id: string, change: Partial<SavedHost>) =>
      update((hosts) => hosts.map((h) => (h.id === id ? { ...h, ...change } : h))),
    [update],
  )

  const clearLists = useCallback(() => {
    setHost({
      sessions: new Map(),
      agents: new Map(),
      projects: [],
      folders: [],
      loaded: false,
      fromCache: false,
      syncedAt: null,
      syncFailed: false,
      listCursor: null,
    })
  }, [])

  const start = useCallback(
    (host: SavedHost, key: KeyPair, adopt?: Paired) => {
      const mine = ++generation.current
      fresh.current = false
      clearLists()
      const saved = () => getHost().computers.hosts.find((h) => h.id === host.id) ?? host
      retired = null
      setHost({
        unreachable: false,
        state: { kind: 'connecting' },
        linkSession: null,
        ready: { host, key, link: linkTo(host, key, adopt, saved) },
        phase: 'ready',
      })
      void readLists(host.id).then((cached) => {
        if (!cached || mine !== generation.current || fresh.current) return
        setHost({
          sessions: new Map(cached.sessions.map((s) => [s.id, s])),
          agents: new Map(cached.agents.map((a) => [a.id, a])),
          projects: cached.projects,
          folders: cached.folders ?? [],
          loaded: true,
          fromCache: true,
          syncedAt: cached.savedAt,
          listCursor: cached.listCursor ?? null,
        })
      })
    },
    [clearLists],
  )

  const retryRead = useRef<(() => Promise<void>) | null>(null)
  // The Keychain cannot be read before the first unlock after a reboot, as when a push wakes the
  // app: the start then waits for the app to come to the front, and tries again each time.
  useEffect(() => {
    let disposed = false
    let done = false
    let trying = false
    const boot = async () => {
      if (disposed || done || trying) return
      trying = true
      try {
        setHost({ notice: null })
        const { saved, key } = await loadPairing(deviceKey)
        if (disposed) return
        keyRef.current = key
        setHost({ computers: saved })
        const active = saved.hosts.find((h) => h.id === saved.active)
        if (active) start(active, key)
        else setHost({ phase: 'pair' })
        done = true
        void finishPendingRemovals(
          key,
          saved.hosts.map((h) => h.id),
          (host, k) => linkTo(host, k, undefined, () => host, true),
        ).catch(() => {})
      } catch (error) {
        if (!disposed) {
          setHost({
            notice:
              error instanceof InvalidPairing
                ? '本机的配对记录或设备密钥不完整。原记录已保留，请重试读取。'
                : '暂时无法读取系统安全存储。请先解锁手机，再重试读取。原配对记录已保留。',
          })
        }
      } finally {
        trying = false
      }
    }
    retryRead.current = boot
    void boot()
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return
      if (!done) return void boot()
      const key = keyRef.current
      if (!key) return
      void finishPendingRemovals(
        key,
        getHost().computers.hosts.map((h) => h.id),
        (host, k) => linkTo(host, k, undefined, () => host, true),
      ).catch(() => {})
    })
    return () => {
      disposed = true
      retryRead.current = null
      app.remove()
    }
  }, [start])

  /** The read of the lists under way, and the one asked for after it. */
  const reading = useRef<ListsRead | null>(null)
  const nextRead = useRef<ListsRead | null>(null)

  const readOnce = useCallback(async (mine: number, all: boolean) => {
    const link = getHost().ready?.link
    if (!link) return
    setHost({ syncFailed: false })
    try {
      const [answer, agentList, projectList, folderList] = await withinRefreshLimit(
        async (signal) => {
          // What the computer can answer is known once it says so; a read asked while it is away
          // waits for it anyway.
          if (link.state.kind !== 'connected') await connectedWithin(link, REFRESH_LIMIT)
          const features = link.state.kind === 'connected' ? link.state.welcome.features : []
          const params = sessionListParams(features, getHost().listCursor)
          const agentParams = all ? agentListParams(features, getHost().agents.values()) : undefined
          const [sessionsAnswer, agentsAnswer, projects, folders] = await Promise.all([
            link.request('sessions.list', params, signal),
            all ? link.request('agents.list', agentParams, signal) : null,
            all ? (link.request('projects.list', undefined, signal) as Promise<Project[]>) : null,
            all ? readFolders(link, signal) : null,
          ])
          let agents =
            agentsAnswer === null ? null : applyKnownItems(getHost().agents, agentsAnswer)
          if (agentsAnswer !== null && agents === null) {
            // It named an agent this phone no longer holds: all of them, then.
            const whole = await link.request('agents.list', { known: {} }, signal)
            agents = applyKnownItems(new Map<string, AgentStatus>(), whole)
          }
          return [sessionsAnswer, agents, projects, folders] as const
        },
      )
      if (mine !== generation.current) return
      const { list, cursor } = applySessionList(getHost().sessions.values(), answer)
      fresh.current = true
      setHost((d) => ({
        sessions: reconcile(d.sessions, list),
        listCursor: cursor,
        ...(agentList ? { agents: reconcile(d.agents, agentList) } : {}),
        ...(projectList && !same(d.projects, projectList) ? { projects: projectList } : {}),
        ...(folderList && !same(d.folders, folderList) ? { folders: folderList } : {}),
        loaded: true,
        fromCache: false,
        syncedAt: Date.now(),
        syncFailed: false,
      }))
      // Sessions this phone muted on its own before the computer kept mutes go to the computer.
      void liftMuted(link, list).catch(() => {})
    } catch (error) {
      if (mine === generation.current) setHost({ syncFailed: true })
      throw error
    }
  }, [])

  const runRead = useCallback(
    (mine: number, all: boolean): Promise<void> => {
      const read: ListsRead = { mine, all, done: Promise.resolve() }
      reading.current = read
      read.done = readOnce(mine, all).finally(() => {
        if (reading.current === read) reading.current = null
      })
      return read.done
    },
    [readOnce],
  )

  const refresh = useCallback(
    (options: RefreshOptions = {}): Promise<void> => {
      const mine = generation.current
      // Lists the computer has not answered yet are read whole.
      const all = !options.sessionsOnly || getHost().fromCache || !getHost().loaded
      const now = reading.current?.mine === mine ? reading.current : null
      if (!now) return runRead(mine, all)
      if (options.join && (now.all || !all)) return now.done
      const queued = nextRead.current?.mine === mine ? nextRead.current : null
      if (queued && (queued.all || !all)) return queued.done
      const after: ListsRead = {
        mine,
        all,
        done: now.done
          .catch(() => {})
          .then(() => {
            if (nextRead.current === after) nextRead.current = null
            return runRead(mine, all)
          }),
      }
      nextRead.current = after
      return after.done
    },
    [runRead],
  )

  /** Forgets a computer here: its push keys, its cache, its place in the list. */
  const drop = useCallback(
    async (id: string, next: string | null) => {
      const gone = getHost().computers.hosts.find((h) => h.id === id)
      // Screens still closing write nothing of it again (drafts, threads, seen marks).
      markRemoved(id)
      await stopPush(null, gone?.pushId ?? null)
      void clearComputer(id)
      dropDrafts(id)
      dropSeen(id)
      dropOutbox(id)
      const rest = getHost().computers.hosts.filter((h) => h.id !== id)
      if (getHost().computers.active !== id) {
        update(() => rest)
        return
      }
      const successor = [...rest].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))[0] ?? null
      // The screens above the tabs show the computer that is going; none may outlive its link.
      try {
        if (router.canDismiss()) router.dismissAll()
      } catch {
        // Nothing is mounted yet to dismiss.
      }
      update(() => rest, successor?.id ?? null)
      generation.current++
      const leaving = getHost().ready?.link ?? null
      leaving?.stop()
      // The screens dismissed above still render while they close, and some read the link then.
      retired = leaving
      setHost({ ready: null })
      clearLists()
      if (successor && keyRef.current) {
        start(successor, keyRef.current)
        if (next) Alert.alert('已解除配对', next)
      } else {
        setHost({ notice: next, phase: 'pair' })
      }
    },
    [update, clearLists, start],
  )

  const forget = useCallback(
    async (next: string | null) => {
      const id = getHost().computers.active
      if (id) await drop(id, next)
    },
    [drop],
  )

  const unpair = useCallback(
    async (id: string) => {
      const host = getHost().computers.hosts.find((h) => h.id === id)
      const key = keyRef.current
      if (!host || !key) return
      unpairing.current.add(id)
      const active = getHost().computers.active === id ? (getHost().ready?.link ?? null) : null
      const link = active ?? linkTo(host, key, undefined, () => host, true)
      let told = false
      try {
        if (!active) link.start()
        if (await connectedWithin(link, active ? 0 : 5000)) {
          const welcome = link.state.kind === 'connected' ? link.state.welcome : null
          await stopPush(link, null)
          if (welcome) {
            told = await Promise.race([
              admin(link, 'remote.removeDevice', { id: welcome.device.id }).then(() => true),
              timeout(4000).then(() => false),
            ]).catch(() => false)
          }
        }
      } finally {
        if (!active) link.stop()
        // Out of reach now: it hears of it the next time the phone reaches it.
        if (!told) await addPendingRemoval(host).catch(() => {})
        await drop(id, null)
        unpairing.current.delete(id)
      }
    },
    [drop],
  )

  const switchTo = useCallback(
    (id: string) => {
      const key = keyRef.current
      const { computers } = getHost()
      const host = computers.hosts.find((h) => h.id === id)
      if (!host || !key || computers.active === id) return
      update((hosts) => hosts, id)
      start(host, key)
    },
    [update, start],
  )

  const [appState, setAppState] = useState(() => AppState.currentState)
  const backgroundAt = useRef<number | null>(
    AppState.currentState === 'background' ? Date.now() : null,
  )
  const wokeAt = useRef(0)
  const lastAwayMs = useRef(0)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      const now = Date.now()
      if (next === 'background') {
        backgroundAt.current ??= now
      } else if (next === 'active') {
        if (backgroundAt.current !== null) {
          lastAwayMs.current = now - backgroundAt.current
          backgroundAt.current = null
          wokeAt.current = now
        } else {
          lastAwayMs.current = 0
        }
      }
      setAppState(next)
    })
    return () => subscription.remove()
  }, [])

  // Not connected for a while: the screens say so plainly instead of waiting on a spinner.
  useEffect(() => {
    if (stateKind === 'connected') {
      setHost({ unreachable: false })
      return
    }
    if (stateKind === 'stopped') {
      setHost({ unreachable: true })
      return
    }
    if (appState !== 'active') return
    const timer = setTimeout(() => setHost({ unreachable: true }), UNREACHABLE_AFTER)
    return () => clearTimeout(timer)
  }, [stateKind, ready, attempt, appState])

  useEffect(() => {
    if (stateKind === 'connected') {
      setHost({ down: false })
      return
    }
    if (stateKind === 'stopped') {
      setHost({ down: true })
      return
    }
    if (appState !== 'active') return
    const recentWake = wokeAt.current > 0 && Date.now() - wokeAt.current < WAKE_GRACE_WINDOW_MS
    const grace = recentWake && stateKind === 'reconnecting' ? FOREGROUND_DOWN_AFTER : DOWN_AFTER
    if (recentWake && stateKind === 'reconnecting') {
      setHost({ down: false })
    }
    const timer = setTimeout(() => setHost({ down: true }), grace)
    return () => clearTimeout(timer)
  }, [stateKind, ready, appState])

  /** In development: what last set off a reconnect and when, for the time it took. */
  const reconnecting = useRef<{ reason: string; at: number } | null>(null)

  /** Tries the computer now, the backoff starting over, as when the app comes to the front. */
  const wake = useCallback((reason: WakeReason) => {
    const link = getHost().ready?.link
    if (!link) return
    if (__DEV__ && link.state.kind !== 'connected') {
      reconnecting.current = { reason, at: Date.now() }
    }
    setHost({ unreachable: false })
    setAttempt((n) => n + 1)
    // A new network gives up the tries on the one that went, rather than only skipping the wait.
    if (reason === 'network') link.networkChanged()
    else if (reason === 'foreground') {
      // A socket can survive a short suspension locally after its peer has gone.
      // Probe on the current route without interrupting a healthy connection.
      link.reconnectNow({
        compare: link.state.kind !== 'connected' || lastAwayMs.current >= BRIEF_BACKGROUND_MS,
        answerMs: NETWORK_ANSWER_MS,
      })
    } else link.reconnectNow()
  }, [])

  const retry = useCallback(() => wake('retry'), [wake])

  // The lists go to the cache a moment after they settle, never while they are the cache's own.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let seen: HostData | null = null
    const check = () => {
      const d = getHost()
      if (
        seen &&
        d.ready === seen.ready &&
        d.loaded === seen.loaded &&
        d.fromCache === seen.fromCache &&
        d.sessions === seen.sessions &&
        d.agents === seen.agents &&
        d.projects === seen.projects &&
        d.folders === seen.folders
      )
        return
      seen = d
      if (timer) clearTimeout(timer)
      timer = null
      const activeId = d.ready?.host.id ?? null
      if (!activeId || !d.loaded || d.fromCache) return
      timer = setTimeout(() => {
        timer = null
        void writeLists(activeId, {
          savedAt: Date.now(),
          sessions: [...d.sessions.values()],
          agents: [...d.agents.values()],
          projects: d.projects,
          folders: d.folders,
          listCursor: d.listCursor,
        })
      }, 1500)
    }
    const off = subscribe(check)
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    const { link } = ready
    const id = ready.host.id
    let wasConnected = false
    /**
     * The link's connection the lists were read on. A connection the host resumed, after a drop or
     * on a move to another route, got every event it missed: the lists are still current.
     */
    let readOn: number | null = null
    const offState = link.onState((next) => {
      setHost(
        next.kind === 'connected' ? { state: next, linkSession: next.session } : { state: next },
      )
      if (next.kind === 'connected') {
        wasConnected = true
        const { welcome } = next
        takeFeatures(welcome.featuresOff ?? [])
        const saved = getHost().computers.hosts.find((h) => h.id === id)
        if (saved) patchHost(id, welcomePatch(saved, welcome, currentAddress(), Date.now()))
        const woke = reconnecting.current
        reconnecting.current = null
        if (__DEV__ && woke) {
          console.log(`[link] reconnected in ${Date.now() - woke.at} ms (${woke.reason})`)
        }
        const session = next.session
        if (readOn !== session) {
          void refresh({ join: true })
            .then(() => {
              if (link.state.kind === 'connected' && link.state.session === session)
                readOn = session
            })
            .catch(() => {})
        }
      } else if (wasConnected) {
        // The lists were current until now: that is when they were last in step.
        wasConnected = false
        setHost({ syncedAt: Date.now() })
        patchHost(id, { lastSeen: Date.now() })
        if (__DEV__) reconnecting.current = { reason: 'drop', at: Date.now() }
      }
      if (next.kind === 'stopped' && next.reason === 'removed' && !unpairing.current.has(id)) {
        const name = computerName(getHost().computers.hosts.find((h) => h.id === id))
        void drop(id, `「${name}」已在电脑上移除这台手机，要用它请重新配对。`)
      }
    })
    const offEvents = link.onHostEvent((raw) => {
      const event = raw as HostEvent
      switch (event.type) {
        case 'session.summary':
          setHost((d) => ({ sessions: withItem(d.sessions, event.summary) }))
          break
        case 'session.removed':
          void dropThread(id, event.sessionId)
          setHost((d) => {
            if (!d.sessions.has(event.sessionId)) return {}
            const next = new Map(d.sessions)
            next.delete(event.sessionId)
            return { sessions: next }
          })
          break
        case 'agent.status':
          setHost((d) => ({ agents: withItem(d.agents, event.status) }))
          break
        case 'agent.removed':
          setHost((d) => {
            if (!d.agents.has(event.agentId)) return {}
            const next = new Map(d.agents)
            next.delete(event.agentId)
            return { agents: next }
          })
          // A harness's default agent comes back as an entry of the catalog, which only the
          // list says.
          void refresh().catch(() => {})
          break
        case 'projects.changed':
          setHost((d) => (same(d.projects, event.projects) ? {} : { projects: event.projects }))
          break
        case 'folders.changed':
          setHost((d) => (same(d.folders, event.folders) ? {} : { folders: event.folders }))
          break
        case 'agents.limitAlert':
          showLimitAlert(event.alert)
          break
      }
    })
    const offFeatures = link.onMessage((message) => {
      if (message.type === 'features' && Array.isArray(message.off)) takeFeatures(message.off)
      if (message.type === 'relay' || message.type === 'relay.own') {
        const saved = getHost().computers.hosts.find((h) => h.id === id)
        if (!saved) return
        const next = relayUpdate(saved.relay, message)
        if (next !== undefined && !same(saved.relay, next ?? undefined)) {
          patchHost(id, { relay: next ?? undefined })
        }
      }
    })
    // Back in front, on a new network or with a notification, the computer is tried at once
    // rather than when the backoff says.
    const offWakeups = watchWakeups(wake)
    const offPace = followAppPace(link)
    link.start()
    return () => {
      offPace()
      offState()
      offEvents()
      offFeatures()
      offWakeups()
      link.stop()
    }
  }, [ready, refresh, drop, patchHost, wake])

  const paired = useCallback(
    async (host: SavedHost, key: KeyPair, adopt: Paired) => {
      keyRef.current = key
      markPaired(host.id)
      void cancelPendingRemoval(host.id).catch(() => {})
      const before = getHost().computers.hosts.find((h) => h.id === host.id)
      const saved: SavedHost = {
        ...host,
        relayRegion: before?.relayRegion ?? null,
        ...(before?.label ? { label: before.label } : {}),
        ...(before?.pushId ? { pushId: before.pushId } : {}),
      }
      update(
        (hosts) => (before ? hosts.map((h) => (h.id === host.id ? saved : h)) : [...hosts, saved]),
        host.id,
      )
      setHost({ notice: null })
      start(saved, key, adopt)
    },
    [update, start],
  )

  /**
   * The paired computers other than the active one that were last given another push token, as
   * after iOS changed it: each is reached in turn and given the new one, or tried again the next
   * time the token is noted.
   */
  const spreading = useRef<Promise<void> | null>(null)
  const spreadPushToken = useCallback(
    (token: string): Promise<void> => {
      spreading.current ??= (async () => {
        const key = keyRef.current
        if (!key) return
        const stale = () =>
          getHost().computers.hosts.filter(
            (h) => h.id !== getHost().computers.active && h.pushToken !== token,
          )
        for (const host of stale()) {
          if (!getHost().computers.hosts.some((h) => h.id === host.id)) continue
          const shared = fleetLink(host.id)
          const link = shared ?? linkTo(host, key, undefined, () => host, true)
          try {
            if (!shared) link.start()
            if (!(await connectedWithin(link, 6000))) continue
            const pushId = await syncPush(link, { background: true })
            const now = pushTokenOf(link)
            if (now) {
              update((hosts) =>
                hosts.map((h) =>
                  h.id === host.id ? { ...h, pushToken: now, ...(pushId ? { pushId } : {}) } : h,
                ),
              )
            }
          } catch {
            // The next token noted tries it again.
          } finally {
            if (!shared) link.stop()
          }
        }
      })().finally(() => {
        spreading.current = null
      })
      return spreading.current
    },
    [update],
  )

  const actions = useMemo<HostActions>(
    () => ({
      retry,
      retryRead: () => void retryRead.current?.(),
      paired,
      forget,
      unpair,
      switchTo,
      rename: (id, label) => patchHost(id, { label: label?.trim() || undefined }),
      setRoute: (id, route) => {
        patchHost(id, { route: route ?? undefined })
        const ready = getHost().ready
        if (ready?.host.id === id) ready.link.reroute()
      },
      setRelayRegion: (id, relayRegion) => {
        patchHost(id, { relayRegion })
        const ready = getHost().ready
        if (ready?.host.id !== id) return rerouteFleet(id)
        if (ready.link.state.kind === 'connected') ready.link.reroute()
        else ready.link.networkChanged()
      },
      refresh,
      renamedDevice: (name) => {
        const active = getHost().computers.active
        if (active) patchHost(active, { deviceName: name })
      },
      notePushId: (pushId, token) => {
        const id = getHost().computers.active
        if (!id) return
        const known = getHost().computers.hosts.find((h) => h.id === id)
        if (known?.pushId !== pushId || (token && known.pushToken !== token)) {
          update((hosts) =>
            hosts.map((h) =>
              h.id === id
                ? { ...h, pushId, ...(token ? { pushToken: token } : {}) }
                : h.pushId === pushId
                  ? { ...h, pushId: undefined }
                  : h,
            ),
          )
        }
        if (token) void spreadPushToken(token)
      },
    }),
    [retry, paired, forget, unpair, switchTo, patchHost, refresh, update, spreadPushToken],
  )
  return <ActionsContext.Provider value={actions}>{props.children}</ActionsContext.Provider>
}
