import type { AgentStatus, HostEvent, Project, SessionSummary } from '@shared/agent-host'
import { NETWORK_ANSWER_MS, type HostLink } from '@shared/remote/link'
import type { KeyPair } from '@shared/remote/noise'
import {
  applySessionList,
  sessionListParams,
  type SessionListCursor,
} from '@shared/remote/host-lists'
import type { SessionFolder } from '@shared/session-folders'
import type { SavedHost } from './savedHost'
import type { WakeReason } from './wakeups'

export interface CachedLists {
  savedAt: number
  sessions: SessionSummary[]
  agents: AgentStatus[]
  projects: Project[]
  /** Missing in a cache written before folders. */
  folders?: SessionFolder[]
  /** Where `sessions` stood on the computer; missing in a cache written before cursors. */
  listCursor?: SessionListCursor | null
}

export type FleetState = 'connecting' | 'connected' | 'offline'

export interface FleetComputer {
  id: string
  state: FleetState
  sessions: ReadonlyMap<string, SessionSummary>
  projects: Project[]
  folders: SessionFolder[]
  /** Something to show: the computer's answer or its cache. */
  loaded: boolean
}

interface Running {
  link: HostLink | null
  open(): void
  stop(): void
}

type FleetMap = ReadonlyMap<string, FleetComputer>
interface FleetSources {
  store: { get(): FleetMap; set(update: (old: FleetMap) => FleetMap): void }
  saved(id: string): SavedHost | undefined
  deviceKey(allowCreate: false): Promise<KeyPair>
  linkTo(
    host: SavedHost,
    key: KeyPair,
    adopt: undefined,
    current: () => SavedHost,
    side: true,
  ): HostLink
  followAppPace(link: HostLink): () => void
  readFolders(link: HostLink, signal: AbortSignal): Promise<SessionFolder[]>
  readLists(id: string): Promise<CachedLists | null>
  writeLists(id: string, lists: CachedLists): Promise<void>
  watchWakeups(listener: (reason: WakeReason) => void): () => void
  offlineAfter: number
}

export function createFleet(sources: FleetSources) {
  const {
    store,
    deviceKey,
    linkTo,
    followAppPace,
    readFolders,
    readLists,
    writeLists,
    watchWakeups,
    offlineAfter,
  } = sources
  const running = new Map<string, Running>()
  let key: Promise<KeyPair> | null = null
  let stopWakeups: (() => void) | undefined

  function savedKey() {
    // The overview has no authority to replace a missing pairing key.
    if (!key) {
      const reading = deviceKey(false)
      key = reading
      void reading.catch(() => {
        if (key === reading) key = null
      })
    }
    return key
  }

  function patch(id: string, change: Partial<FleetComputer>): void {
    store.set((was) => {
      const old = was.get(id)
      if (
        !old ||
        (Object.keys(change) as (keyof FleetComputer)[]).every((k) => old[k] === change[k])
      )
        return was
      return new Map(was).set(id, { ...old, ...change })
    })
  }

  function start(host: SavedHost): void {
    const id = host.id
    let stopped = false
    let fresh = false
    let opening = false
    let pending: {
      abort: AbortController
      sessions: Map<string, SessionSummary | null>
      projects?: Project[]
      folders?: SessionFolder[]
    } | null = null
    let agents: AgentStatus[] = []
    /** Where the sessions stand on the computer, as host.tsx keeps it for the active one. */
    let cursor: SessionListCursor | null = null
    /** The connection the lists were or are being read on; one the host resumed missed nothing. */
    let readOn: number | null = null
    let offTimer: ReturnType<typeof setTimeout> | null = null
    let saveTimer: ReturnType<typeof setTimeout> | null = null
    const offs: (() => void)[] = []
    const entry: Running = {
      link: null,
      open() {
        if (opening || stopped || entry.link) return
        opening = true
        void savedKey()
          .then(connect)
          .catch(() => {
            if (!stopped) patch(id, { state: 'offline' })
          })
          .finally(() => {
            opening = false
          })
      },
      stop() {
        stopped = true
        pending?.abort.abort()
        if (offTimer) clearTimeout(offTimer)
        if (saveTimer) clearTimeout(saveTimer)
        for (const off of offs) off()
        entry.link?.stop()
        store.set((was) => {
          if (!was.has(id)) return was
          const next = new Map(was)
          next.delete(id)
          return next
        })
      },
    }
    running.set(id, entry)
    store.set((was) =>
      new Map(was).set(id, {
        id,
        state: 'connecting',
        sessions: new Map(),
        projects: [],
        folders: [],
        loaded: false,
      }),
    )

    const save = () => {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => {
        const now = store.get().get(id)
        if (!now?.loaded || stopped) return
        void writeLists(id, {
          savedAt: Date.now(),
          sessions: [...now.sessions.values()],
          agents,
          projects: now.projects,
          folders: now.folders,
          listCursor: cursor,
        }).catch(() => {})
      }, 1500)
    }

    void readLists(id)
      .catch(() => null)
      .then((cached) => {
        if (!cached || stopped) return
        agents = cached.agents
        if (fresh || pending?.sessions.size || pending?.projects || pending?.folders) return
        cursor = cached.listCursor ?? null
        patch(id, {
          sessions: new Map(cached.sessions.map((s) => [s.id, s])),
          projects: cached.projects,
          folders: cached.folders ?? [],
          loaded: true,
        })
      })

    const refresh = async (link: HostLink, session: number, features: readonly string[]) => {
      pending?.abort.abort()
      const snapshot: NonNullable<typeof pending> = {
        abort: new AbortController(),
        sessions: new Map(),
      }
      pending = snapshot
      const { signal } = snapshot.abort
      readOn = session
      try {
        const [answer, projects, folders] = await Promise.all([
          link.request('sessions.list', sessionListParams(features, cursor), signal),
          link.request('projects.list', undefined, signal) as Promise<Project[]>,
          readFolders(link, signal),
        ])
        const now = store.get().get(id)
        if (stopped || pending !== snapshot || !now) return
        const read = applySessionList(now.sessions.values(), answer)
        const sessions = new Map(read.list.map((s) => [s.id, s]))
        // Events delivered after a list response must survive a slower sibling request.
        for (const [key, summary] of snapshot.sessions) {
          if (summary) sessions.set(key, summary)
          else sessions.delete(key)
        }
        fresh = true
        cursor = read.cursor
        patch(id, {
          sessions,
          projects: snapshot.projects ?? projects,
          folders: snapshot.folders ?? folders,
          loaded: true,
        })
        save()
      } catch {
        if (pending === snapshot) {
          readOn = null
          snapshot.abort.abort()
        }
      } finally {
        if (pending === snapshot) pending = null
      }
    }

    function connect(k: KeyPair) {
      if (stopped) return
      const saved = () => sources.saved(id) ?? host
      const link = linkTo(host, k, undefined, saved, true)
      entry.link = link
      const armOffline = () => {
        if (offTimer) clearTimeout(offTimer)
        offTimer = setTimeout(() => patch(id, { state: 'offline' }), offlineAfter)
      }
      armOffline()
      offs.push(
        link.onState((state) => {
          if (state.kind === 'connected') {
            if (offTimer) clearTimeout(offTimer)
            offTimer = null
            patch(id, { state: 'connected' })
            if (readOn !== state.session) {
              void refresh(link, state.session, state.welcome.features)
            }
          } else if (state.kind === 'stopped') {
            patch(id, { state: 'offline' })
          } else if (store.get().get(id)?.state === 'connected') {
            patch(id, { state: 'connecting' })
            armOffline()
          }
        }),
        link.onHostEvent((raw) => {
          const event = raw as HostEvent
          const now = store.get().get(id)
          if (!now) return
          switch (event.type) {
            case 'session.summary':
              pending?.sessions.set(event.summary.id, event.summary)
              patch(id, { sessions: new Map(now.sessions).set(event.summary.id, event.summary) })
              save()
              break
            case 'session.removed': {
              pending?.sessions.set(event.sessionId, null)
              if (!now.sessions.has(event.sessionId)) break
              const next = new Map(now.sessions)
              next.delete(event.sessionId)
              patch(id, { sessions: next })
              save()
              break
            }
            case 'projects.changed':
              if (pending) pending.projects = event.projects
              patch(id, { projects: event.projects })
              save()
              break
            case 'folders.changed':
              if (pending) pending.folders = event.folders
              patch(id, { folders: event.folders })
              save()
              break
          }
        }),
        followAppPace(link),
      )
      link.start()
    }
    entry.open()
  }

  /** Links to the paired computers other than the active one while `on`, and to none otherwise. */
  function syncFleet(hosts: readonly SavedHost[], activeId: string | null, on: boolean): void {
    const wanted = on ? hosts.filter((h) => h.id !== activeId) : []
    for (const [id, entry] of running) {
      if (wanted.some((h) => h.id === id)) continue
      running.delete(id)
      entry.stop()
    }
    for (const host of wanted) if (!running.has(host.id)) start(host)
    if (running.size) {
      stopWakeups ??= watchWakeups((reason) => {
        if (reason === 'network' || reason === 'foreground') wakeFleet(reason)
      })
    } else {
      stopWakeups?.()
      stopWakeups = undefined
      key = null
    }
  }

  /** Tries every computer of the fleet again now, as a pull to refresh does. */
  function wakeFleet(reason: 'foreground' | 'network' | 'retry' = 'retry'): void {
    for (const entry of running.values()) {
      const link = entry.link
      if (!link) entry.open()
      else if (reason === 'network') link.networkChanged()
      else
        link.reconnectNow(
          reason === 'foreground' ? { compare: false, answerMs: NETWORK_ANSWER_MS } : undefined,
        )
    }
  }

  /** A computer of the fleet takes the way the user picked for it now. */
  function rerouteFleet(computerId: string): void {
    const link = running.get(computerId)?.link
    if (link?.state.kind === 'connected') link.reroute()
    else link?.networkChanged()
  }

  /** A computer's light link while it is up, for an action on one of its sessions. */
  function fleetLink(computerId: string): HostLink | null {
    const link = running.get(computerId)?.link ?? null
    return link && link.state.kind === 'connected' ? link : null
  }

  return { syncFleet, wakeFleet, rerouteFleet, fleetLink }
}
