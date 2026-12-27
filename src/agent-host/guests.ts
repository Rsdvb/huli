// Huli: which sessions guests of the computer started, kept in `state/guest-sessions.json`, and how
// each client sees the sessions by it (tools/huli/README.md, Guests on the owner's computer). A
// session a guest's device starts is that guest's, and so is every session started from it (its
// subagents, the sessions its agent starts); every other session, all those from before, is the
// owner's. A guest's port gets only its own sessions, in lists, events and search, and may name no
// other in a request; the owner's windows and devices get every session, a guest's marked with the
// guest. The remote host checks the owner-only methods first (`@shared/remote/guest`); this is the
// agent host's own check of them and the only check of the sessions, which only it knows.

import path from 'node:path'
import type { AgentStatus, HostEvent, SessionListDelta, SessionSummary } from '@shared/agent-host'
import type { ArtifactSummary } from '@shared/artifacts'
import type { ModelProvider } from '@shared/providers'
import type { SessionFolder } from '@shared/session-folders'
import type { SshAccessLease, SshPortForward } from '@shared/ssh-vault'
import { parseDeviceGuest, type DeviceGuest, type PortDevice } from '@shared/remote/device'
import { eventSession, guestRefusesRequest, sessionsNamed } from '@shared/remote/guest'
import { JsonFile, type LogFn } from './storage'

interface GuestSessionsFile {
  version: 1
  /** By session id, the guest that started it. */
  sessions: Record<string, DeviceGuest>
}

const MAX_SESSIONS = 100_000
/** How far up the starters of a session are followed to find its guest. */
const MAX_DEPTH = 16

function parseGuestSessionsFile(data: Record<string, unknown>): GuestSessionsFile | string {
  const sessions = data.sessions
  if (typeof sessions !== 'object' || sessions === null || Array.isArray(sessions)) {
    return '"sessions" must be an object'
  }
  const kept: Record<string, DeviceGuest> = {}
  for (const [id, value] of Object.entries(sessions).slice(0, MAX_SESSIONS)) {
    const guest = parseDeviceGuest(value)
    if (guest && id.length <= 128) kept[id] = guest
  }
  return { version: 1, sessions: kept }
}

/** Methods whose answer is a new session the asking guest started. */
const STARTS: ReadonlySet<string> = new Set([
  'sessions.create',
  'sessions.prepare',
  'sessions.fork',
  // A side chat made a listed session; while it is a side chat it goes by the session it is of.
  'sessions.sideKeep',
  'sessions.sideApart',
])

/** Methods that start sessions a guest could not be told it started: the owner's alone. */
const STARTS_UNMARKED: ReadonlySet<string> = new Set([
  'sessions.handoff',
  'sessions.delegate',
  'sessions.dispatchRemote',
  'sessions.botSend',
  'sessions.copyBotWork',
  'tasks.start',
])

/**
 * Events of what is the owner's alone that a guest never hears: its tasks, routines and Bots, and
 * the links and codes an agent's sign-in shows, which a guest may not start.
 */
const OWNER_EVENT_GROUPS: readonly string[] = [
  'task.',
  'routine.',
  'bot.',
  'projectConfig.',
  'protocolBridge.',
  // What every session's agents asked or reported.
  'agentInbox.',
]
const OWNER_EVENTS: ReadonlySet<string> = new Set([
  'agents.signInLink',
  'agents.signInImage',
  'plugins.projectAddAsked',
  'plugins.projectAddSettled',
])

/** Methods whose answer is a list of agents' statuses. */
const AGENT_LISTS: ReadonlySet<string> = new Set([
  'agents.list',
  'agents.check',
  'agents.reloadEnvironment',
  'agents.checkUpdates',
])

/**
 * An agent's status as a guest gets it: the plan's limits and the account's label stay, since a
 * guest uses the owner's agents and may see how much is left, but never the account's email.
 */
export function guestAgentStatus(status: AgentStatus): AgentStatus {
  const shown = { ...status }
  if (status.account?.email) shown.account = { ...status.account, email: null }
  // Its provider profiles without even the end of their keys.
  if (status.profiles) {
    shown.profiles = {
      ...status.profiles,
      items: status.profiles.items.map((item) => ({ ...item, keyEnd: null })),
    }
  }
  return shown
}

/**
 * A model provider as a guest gets it: its endpoints and models to pick from, never the key's last
 * characters or the request headers, which may carry a token of their own.
 */
export function guestProvider(provider: ModelProvider): ModelProvider {
  return { ...provider, headers: {}, key: { ...provider.key, last4: null } }
}

export interface GuestSessionsOptions {
  userDataPath: string
  log: LogFn
  /** The session that started a session (its parent, or the one whose agent started it). */
  starterOf(sessionId: string): string | null
  /** The sessions guests started changed: the remote host hears it for their notifications. */
  changed?(sessions: Record<string, string>): void
  /** A session was noted as a guest's: its summary goes out again, now that the guest may see it. */
  marked?(sessionId: string): void
}

export class GuestSessions {
  private readonly file: JsonFile<GuestSessionsFile>
  private sessions = new Map<string, DeviceGuest>()
  /** What `changed` was last told, by session id: the guest's id. */
  private told = new Map<string, string>()
  readonly ready: Promise<void>

  constructor(private readonly options: GuestSessionsOptions) {
    this.file = new JsonFile<GuestSessionsFile>({
      file: path.join(options.userDataPath, 'state', 'guest-sessions.json'),
      version: 1,
      migrations: {},
      parse: parseGuestSessionsFile,
      empty: () => ({ version: 1, sessions: {} }),
      log: options.log,
    })
    this.ready = this.file.load().then(
      (data) => {
        this.sessions = new Map(Object.entries(data.sessions))
        this.tell()
      },
      () => undefined,
    )
  }

  /** Whether any session is a guest's; while none is, nothing needs looking at. */
  get any(): boolean {
    return this.sessions.size > 0
  }

  /** Notes a session a guest's device started. */
  mark(sessionId: string, guest: DeviceGuest): void {
    const kept = this.sessions.get(sessionId)
    if (kept?.id === guest.id && kept.name === guest.name) return
    this.sessions.set(sessionId, { id: guest.id, name: guest.name })
    this.save()
    this.tell()
    this.options.marked?.(sessionId)
  }

  /** The guest whose session it is, by itself or the session it was started from; null: the owner's. */
  guestOf(sessionId: string): DeviceGuest | null {
    let id: string | null = sessionId
    for (let depth = 0; id !== null && depth < MAX_DEPTH; depth++) {
      const guest = this.sessions.get(id)
      if (guest) return guest
      id = this.options.starterOf(id)
    }
    return null
  }

  /** The sessions of a guest, as a removal stops their turns. */
  sessionsOf(guestId: string, all: Iterable<string>): string[] {
    const owned: string[] = []
    for (const id of all) if (this.guestOf(id)?.id === guestId) owned.push(id)
    return owned
  }

  /** Whether the session is `guest`'s, or with no guest the owner's. */
  owns(guest: DeviceGuest | null | undefined, sessionId: string): boolean {
    const owner = this.guestOf(sessionId)
    return guest ? owner?.id === guest.id : owner === null
  }

  /** Restrict candidates before the search limit and snippet reads. */
  searchFilter(device: PortDevice | null): ((id: string) => boolean) | undefined {
    const guest = device?.guest
    return guest ? (id) => this.owns(guest, id) : undefined
  }

  // ---- What each port sees ----------------------------------------------------------------------

  /** Whether a guest's device is refused a request: the owner's methods, or another's session. */
  refuses(device: PortDevice | null, method: string, params: unknown): boolean {
    const guest = device?.guest
    if (!guest) return false
    if (guestRefusesRequest(method, params) || STARTS_UNMARKED.has(method)) return true
    return sessionsNamed(params).some((id) => !this.owns(guest, id))
  }

  /**
   * An event as `device` gets it: a guest's only of its own sessions (null drops it), unmarked,
   * since all it sees is its own; everyone else's with a guest's session marked.
   */
  viewEvent(event: HostEvent, device: PortDevice | null): HostEvent | null {
    const guest = device?.guest
    if (!guest && !this.any) return event
    if (guest) {
      if (
        OWNER_EVENTS.has(event.type) ||
        OWNER_EVENT_GROUPS.some((g) => event.type.startsWith(g))
      ) {
        return null
      }
      const keep = (id: string): boolean => this.owns(guest, id)
      switch (event.type) {
        case 'agent.status':
          return { ...event, status: guestAgentStatus(event.status) }
        case 'ssh.leases':
          return { ...event, leases: event.leases.filter((lease) => keep(lease.sessionId)) }
        case 'ssh.forwards':
          return {
            ...event,
            forwards: event.forwards.filter((forward) => keep(forward.sessionId)),
          }
        case 'folders.changed':
          return { ...event, folders: ownFolders(event.folders, keep) }
      }
    }
    const sessionId = eventSession(event as HostEvent & Record<string, unknown>)
    if (sessionId === null) return event
    if (guest) return this.owns(guest, sessionId) ? event : null
    if (event.type === 'session.summary' || event.type === 'session.side') {
      return { ...event, summary: this.marked(event.summary) }
    }
    return event
  }

  /**
   * A request's answer as `device` gets it: a guest's lists and searches hold its own sessions
   * alone, and a session it started is noted as its own; everyone else's lists mark a guest's.
   */
  viewResult(method: string, result: unknown, device: PortDevice | null): unknown {
    const guest = device?.guest
    if (guest && STARTS.has(method)) {
      const id = (result as { id?: unknown } | null)?.id
      if (typeof id === 'string') this.mark(id, guest)
    }
    if (!guest && !this.any) return result
    const keep = (id: string): boolean => !guest || this.owns(guest, id)
    switch (method) {
      case 'sessions.list':
      case 'sessions.create':
      case 'sessions.prepare':
      case 'sessions.fork':
      case 'sessions.sideKeep':
      case 'sessions.sideApart':
        return this.summaries(result, keep, !guest)
      case 'sessions.search': {
        if (!guest) return result
        const answer = result as { hits?: { sessionId: string }[] } | null
        if (!answer || !Array.isArray(answer.hits)) return result
        return { ...answer, hits: answer.hits.filter((hit) => keep(hit.sessionId)) }
      }
      default:
        return guest ? this.guestResult(method, result, keep) : result
    }
  }

  /**
   * The answers beyond the session lists that hold every session's: a guest gets those of its own
   * sessions alone, and the agents' statuses without the owner's account email.
   */
  private guestResult(method: string, result: unknown, keep: (id: string) => boolean): unknown {
    if (AGENT_LISTS.has(method) && Array.isArray(result)) {
      return (result as AgentStatus[]).map(guestAgentStatus)
    }
    if (method === 'providers.get' && result !== null && typeof result === 'object') {
      return guestProvider(result as ModelProvider)
    }
    if (!Array.isArray(result)) return result
    switch (method) {
      case 'providers.list':
        return (result as ModelProvider[]).map(guestProvider)
      case 'artifacts.list':
        return (result as ArtifactSummary[]).filter((artifact) => keep(artifact.sessionId))
      case 'ssh.listLeases':
        return (result as SshAccessLease[]).filter((lease) => keep(lease.sessionId))
      case 'ssh.listForwards':
        return (result as SshPortForward[]).filter((forward) => keep(forward.sessionId))
      case 'folders.list':
        return ownFolders(result as SessionFolder[], keep)
      default:
        return result
    }
  }

  private summaries(result: unknown, keep: (id: string) => boolean, mark: boolean): unknown {
    const marked = (s: SessionSummary): SessionSummary => (mark ? this.marked(s) : s)
    if (Array.isArray(result)) {
      return (result as SessionSummary[]).filter((s) => keep(s.id)).map(marked)
    }
    if (typeof result !== 'object' || result === null) return result
    if ('changed' in result && Array.isArray((result as SessionListDelta).changed)) {
      const delta = result as SessionListDelta
      return {
        ...delta,
        changed: delta.changed.filter((s) => keep(s.id)).map(marked),
        removed: delta.removed.filter((id) => !this.sessions.has(id) || keep(id)),
      }
    }
    const summary = result as SessionSummary
    return typeof summary.id === 'string' ? marked(summary) : result
  }

  private marked(summary: SessionSummary): SessionSummary {
    const guest = this.guestOf(summary.id)
    return guest ? { ...summary, guest: { ...guest } } : summary
  }

  /**
   * The agents' own ids of a guest's sessions, now and as each earlier agent of a session knew it,
   * as `agentId` and the agent's session id: the rows of the usage record that are the guest's.
   */
  usageKeys(
    guestId: string,
    records: Iterable<{
      id: string
      agentId: string
      acpSessionId: string
      earlier?: readonly { agentId: string; acpSessionId: string }[]
    }>,
  ): { agentId: string; agentSessionId: string }[] {
    const keys = new Map<string, { agentId: string; agentSessionId: string }>()
    const add = (agentId: string, agentSessionId: string): void => {
      if (agentSessionId) keys.set(`${agentId}\n${agentSessionId}`, { agentId, agentSessionId })
    }
    for (const record of records) {
      if (this.guestOf(record.id)?.id !== guestId) continue
      add(record.agentId, record.acpSessionId)
      for (const item of record.earlier ?? []) add(item.agentId, item.acpSessionId)
    }
    return [...keys.values()]
  }

  /** Settles once what was noted is on disk. */
  flush(): Promise<void> {
    return this.file.flush()
  }

  private save(): void {
    this.file.save({ version: 1, sessions: Object.fromEntries(this.sessions) })
  }

  /** Tells the remote host the sessions guests started directly, when they changed. */
  private tell(): void {
    const next = new Map([...this.sessions].map(([id, guest]) => [id, guest.id]))
    if (next.size === this.told.size && [...next].every(([id, g]) => this.told.get(id) === g)) {
      return
    }
    this.told = next
    this.options.changed?.(Object.fromEntries(next))
  }
}

/** The folders with only the sessions `keep` lets through; their names are the sidebar's. */
function ownFolders(folders: SessionFolder[], keep: (id: string) => boolean): SessionFolder[] {
  return folders.map((folder) => ({ ...folder, sessionIds: folder.sessionIds.filter(keep) }))
}
