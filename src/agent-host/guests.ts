// Huli: which sessions guests of the computer started, kept in `state/guest-sessions.json`, and how
// each client sees the sessions by it (tools/huli/README.md, Guests on the owner's computer). A
// session a guest's device starts is that guest's, and so is every session started from it (its
// subagents, the sessions its agent starts); every other session, all those from before, is the
// owner's. A guest's port gets only its own sessions, in lists, events and search, and may name no
// other in a request; the owner's windows and devices get every session, a guest's marked with the
// guest. The remote host checks the owner-only methods first (`@shared/remote/guest`); this is the
// agent host's own check of them and the only check of the sessions, which only it knows.

import path from 'node:path'
import type { HostEvent, SessionListDelta, SessionSummary } from '@shared/agent-host'
import { parseDeviceGuest, type DeviceGuest, type PortDevice } from '@shared/remote/device'
import { eventSession, guestRefusesMethod, sessionsNamed } from '@shared/remote/guest'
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

  // ---- What each port sees ----------------------------------------------------------------------

  /** Whether a guest's device is refused a request: the owner's methods, or another's session. */
  refuses(device: PortDevice | null, method: string, params: unknown): boolean {
    const guest = device?.guest
    if (!guest) return false
    if (guestRefusesMethod(method) || STARTS_UNMARKED.has(method)) return true
    return sessionsNamed(params).some((id) => !this.owns(guest, id))
  }

  /**
   * An event as `device` gets it: a guest's only of its own sessions (null drops it), unmarked,
   * since all it sees is its own; everyone else's with a guest's session marked.
   */
  viewEvent(event: HostEvent, device: PortDevice | null): HostEvent | null {
    const guest = device?.guest
    if (!guest && !this.any) return event
    const sessionId = eventSession(event as HostEvent & Record<string, unknown>)
    if (sessionId === null) return event
    if (guest) return this.owns(guest, sessionId) ? event : null
    if (event.type === 'session.summary') return { ...event, summary: this.marked(event.summary) }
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
        return this.summaries(result, keep, !guest)
      case 'sessions.search': {
        if (!guest) return result
        const answer = result as { hits?: { sessionId: string }[] } | null
        if (!answer || !Array.isArray(answer.hits)) return result
        return { ...answer, hits: answer.hits.filter((hit) => keep(hit.sessionId)) }
      }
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
