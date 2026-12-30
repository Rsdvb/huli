// Huli: which sessions guests of the computer started, kept in `state/guest-sessions.json`, and how
// each client sees the sessions by it (tools/huli/README.md, Guests on the owner's computer). A
// session a guest's device starts is that guest's, and so is every session started from it (its
// subagents, the sessions its agent starts); every other session, all those from before, is the
// owner's. A guest's port gets only its own sessions, in lists, events and search, and may name no
// other in a request; the owner's windows and devices get every session, a guest's marked with the
// guest. The remote host checks the owner-only methods first (`@shared/remote/guest`); this is the
// agent host's own check of them and the only check of the sessions, which only it knows.
//
// The owner may share a session with a guest, to read or to send in as well: one of its own, or one
// another guest started. The share is kept here too, by session and guest, and reaches what was
// started from the session but not its side chats. A share taken back stays as `none`, so a device
// that was away hears the session went. One kept for the guest that started the session is what the
// owner left it of its own, side chats included; without one the session is that guest's whole.
//
// A guest may be held to less than all this (`@shared/remote/guest-limit`): a `watch` guest reads
// what is shared with it, a `folder` guest also starts sessions in one folder and one VM. A
// session keeps what its guest was held to when it started, whatever the guest is held to later.

import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type {
  AgentOptions,
  AgentStatus,
  HostEvent,
  Project,
  SessionListDelta,
  SessionSummary,
  SessionSummaryResult,
} from '@shared/agent-host'
import type { ArtifactSummary } from '@shared/artifacts'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { ModelProvider } from '@shared/providers'
import type { SessionFolder } from '@shared/session-folders'
import type { SshAccessLease, SshPortForward } from '@shared/ssh-vault'
import { parseDeviceGuest, type DeviceGuest, type PortDevice } from '@shared/remote/device'
import {
  eventSession,
  guestRefusesRequest,
  isSharedAccess,
  sessionsNamed,
  sharedAllows,
  sharedHears,
  sharedMarks,
  sharedReadsArtifact,
  type GuestAccess,
  type SessionShare,
  type SharedAccess,
} from '@shared/remote/guest'
import {
  inFolderOf,
  isGuestFolder,
  limitAllows,
  limitAllowsSession,
  limitHears,
  sameFolder,
  withinLimit,
  type GuestLimit,
} from '@shared/remote/guest-limit'
import { JsonFile, type LogFn } from './storage'

/** One guest's share of a session; `none` once it was taken back. */
interface StoredShare {
  name: string
  access: SharedAccess | 'none'
}

/**
 * A share as the file keeps it: `approve` as a mark beside `send`. A version from before it reads
 * the `send` alone, where an access it does not know would drop the share, and with it what the
 * owner left the guest of a session that guest started.
 */
interface FiledShare {
  name: string
  access: 'view' | 'send' | 'none'
  approves?: true
}

function filedShare({ name, access }: StoredShare): FiledShare {
  return access === 'approve' ? { name, access: 'send', approves: true } : { name, access }
}

interface GuestSessionsFile {
  version: 1
  /** By session id, the guest that started it. */
  sessions: Record<string, DeviceGuest>
  /** By session id and guest id, what the owner lets guests do there; absent from older files. */
  shares: Record<string, Record<string, FiledShare>>
  /** The folders guests were given, until the owner takes them back; absent from older files. */
  folders: string[]
}

const MAX_SESSIONS = 100_000
const MAX_SESSION_GUESTS = 256
const MAX_FOLDERS = 256
/** How far up the starters of a session are followed to find its guest. */
const MAX_DEPTH = 16

function parseGuestSessionsFile(data: Record<string, unknown>): GuestSessionsFile | string {
  const sessions = data.sessions
  if (typeof sessions !== 'object' || sessions === null || Array.isArray(sessions)) {
    return '"sessions" must be an object'
  }
  const kept: Record<string, DeviceGuest> = {}
  for (const [id, value] of Object.entries(sessions).slice(0, MAX_SESSIONS)) {
    const guest = parseDeviceGuest(value) ?? parseHeldGuest(value)
    if (guest && id.length <= 128) kept[id] = guest
  }
  const folders = Array.isArray(data.folders) ? data.folders.filter(isGuestFolder) : []
  return {
    version: 1,
    sessions: kept,
    shares: parseShares(data.shares),
    folders: folders.slice(0, MAX_FOLDERS),
  }
}

/** The guest of a session held to what does not read, as a newer version's: it runs nowhere. */
function parseHeldGuest(value: unknown): DeviceGuest | null {
  if (typeof value !== 'object' || value === null || !('limit' in value)) return null
  return parseDeviceGuest({ ...value, limit: { kind: 'watch' } })
}

function parseShares(value: unknown): GuestSessionsFile['shares'] {
  const kept: GuestSessionsFile['shares'] = {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return kept
  for (const [sessionId, guests] of Object.entries(value).slice(0, MAX_SESSIONS)) {
    if (sessionId.length > 128 || typeof guests !== 'object' || guests === null) continue
    const shares: Record<string, FiledShare> = {}
    for (const [id, share] of Object.entries(guests).slice(0, MAX_SESSION_GUESTS)) {
      const { name, access, approves } = (share ?? {}) as Record<string, unknown>
      const guest = parseDeviceGuest({ id, name })
      if (!guest || (access !== 'none' && !isSharedAccess(access))) continue
      const kept = access === 'send' && approves === true ? 'approve' : access
      shares[guest.id] = filedShare({ name: guest.name, access: kept })
    }
    if (Object.keys(shares).length > 0) kept[sessionId] = shares
  }
  return kept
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
  // How far taking over another app's sessions got.
  'migration.',
]
const OWNER_EVENTS: ReadonlySet<string> = new Set([
  'agents.signInLink',
  'agents.signInImage',
  'plugins.projectAddAsked',
  'plugins.projectAddSettled',
])

/** Methods that name a workflow card by its id alone. */
const SUGGESTION_METHODS: ReadonlySet<string> = new Set([
  'workflows.suggestionFile',
  'workflows.answerSuggestion',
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
export function guestAgentStatus(status: AgentStatus, limit?: GuestLimit): AgentStatus {
  if (limit) return limitedAgentStatus(status, limit)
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
 * An agent's status as a limited guest gets it: what names it beside a session, and for the one
 * agent a `folder` guest starts sessions with what its composer shows. Named field by field, so
 * one added later stays the owner's.
 */
function limitedAgentStatus(status: AgentStatus, limit: GuestLimit): AgentStatus {
  const own = limit.kind === 'folder' && status.id === ISOLATION_AGENT_ID
  const plans = own
    ? status.isolationPlans?.filter((plan) => plan.key === limit.environment)
    : undefined
  return {
    id: status.id,
    name: status.name,
    harnessId: status.harnessId,
    harnessName: status.harnessName,
    isDefault: status.isDefault,
    ...(status.plugin ? { plugin: status.plugin } : {}),
    ...(status.registered !== undefined ? { registered: status.registered } : {}),
    ...(status.uninstalled !== undefined ? { uninstalled: status.uninstalled } : {}),
    hidden: !own || status.hidden,
    ...(status.disabled !== undefined ? { disabled: status.disabled } : {}),
    ...(status.color ? { color: status.color } : {}),
    apiKey: null,
    state: status.state,
    version: status.version,
    package: null,
    signIn: status.signIn,
    authMethods: [],
    canLogout: false,
    account: null,
    limits: [],
    ...(plans ? { isolationPlans: plans } : {}),
    detail: own ? status.detail : null,
    installUrl: null,
    progress: [],
    launchCommand: '',
    binaryOverride: null,
    binaryCommand: null,
    update: null,
    updateCheckedAt: null,
    updateSkipped: false,
    task: null,
    installMethods: [],
    cli: null,
    configDir: null,
    kettuServer: status.kettuServer,
    capabilities: status.capabilities,
  }
}

/** What a `folder` guest picks a new session's options from: its own VM's; null for other agents. */
export function limitedOptions(options: AgentOptions, limit: GuestLimit): AgentOptions | null {
  if (limit.kind !== 'folder' || options.agentId !== ISOLATION_AGENT_ID) return null
  const shown = { ...options }
  // By folder, the owner's among them.
  delete shown.defaults
  return {
    ...shown,
    config: options.config.map((option) =>
      option.id === 'cage-environment'
        ? {
            ...option,
            value: limit.environment,
            choices: (option.choices ?? []).filter(({ value }) => value === limit.environment),
          }
        : option,
    ),
    remembered: { ...options.remembered, 'cage-environment': limit.environment },
  }
}

/**
 * The projects as a limited guest gets them: its folder alone, which it can start sessions in
 * whether or not the owner has it among theirs, and nothing of the folders and repositories
 * beside it.
 */
function limitedProjects(projects: Project[], limit: GuestLimit): Project[] {
  if (limit.kind !== 'folder') return []
  const kept = projects.find((project) => sameFolder(project.path, limit.path))
  const name = limit.path.split(/[\\/]+/).findLast((part) => part !== '') ?? limit.path
  return [
    {
      path: kept?.path ?? limit.path,
      name: kept?.name ?? name,
      ...(kept?.customName ? { customName: kept.customName } : {}),
      ...(kept?.icon ? { icon: kept.icon } : {}),
      missing: kept?.missing ?? false,
      lastOpenedAt: kept?.lastOpenedAt ?? 0,
    },
  ]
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
  /** The folders guests were given changed: the owner's settings list them. */
  foldersChanged?(folders: readonly string[]): void
  /** A session was noted as a guest's: its summary goes out again, now that the guest may see it. */
  marked?(sessionId: string): void
  /** The session a side chat belongs to; a shared session's side chats are not shared. */
  sideOf?(sessionId: string): string | null
  /** Whether what waits under a request's id is a question, which a guest that may send answers. */
  isQuestion?(sessionId: string, requestId: string): boolean
  /** Whether the option allows once or denies a plain request, as a guest that may approve can. */
  answersOnce?(sessionId: string, requestId: string, optionId: string): boolean
  /** How many of what waits there a guest may answer: the questions, and plain requests too. */
  guestWaits?(sessionId: string, approves: boolean): number
  /** The session an artifact, or a workflow card, is of; null when it is of none that is here. */
  artifactSession?(id: string): Promise<string | null>
  suggestionSession?(id: string): Promise<string | null>
}

export class GuestSessions {
  private readonly file: JsonFile<GuestSessionsFile>
  private sessions = new Map<string, DeviceGuest>()
  private shares = new Map<string, Map<string, StoredShare>>()
  /** The folders guests were given, whose files may be theirs. */
  private folders: string[] = []
  /** What `changed` was last told, by session id: the guest's id. */
  private told = new Map<string, string>()
  readonly ready: Promise<void>

  constructor(private readonly options: GuestSessionsOptions) {
    this.file = new JsonFile<GuestSessionsFile>({
      file: path.join(options.userDataPath, 'state', 'guest-sessions.json'),
      version: 1,
      migrations: {},
      parse: parseGuestSessionsFile,
      empty: () => ({ version: 1, sessions: {}, shares: {}, folders: [] }),
      log: options.log,
    })
    this.ready = this.file.load().then(
      (data) => {
        this.sessions = new Map(Object.entries(data.sessions))
        this.shares = new Map(
          Object.entries(data.shares).map(([id, guests]) => [
            id,
            new Map(
              Object.entries(guests).map(([guestId, { name, access, approves }]) => [
                guestId,
                { name, access: approves ? 'approve' : access },
              ]),
            ),
          ]),
        )
        // Kept beside those the owner's list named while the file was read.
        for (const folder of data.folders) this.addFolder(folder)
        if (this.folders.length > 0) this.options.foldersChanged?.(this.folders)
        this.tell()
      },
      () => undefined,
    )
  }

  /** Whether any session is a guest's or shared; while none is, nothing needs looking at. */
  get any(): boolean {
    return this.sessions.size > 0 || this.shares.size > 0
  }

  /** Notes a session a guest's device started, held for good to what the guest is held to now. */
  mark(sessionId: string, guest: DeviceGuest): void {
    const kept = this.sessions.get(sessionId)
    if (kept?.id === guest.id && kept.name === guest.name) return
    const limit = kept ? kept.limit : guest.limit
    this.sessions.set(sessionId, {
      id: guest.id,
      name: guest.name,
      ...(limit ? { limit: { ...limit } } : {}),
    })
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

  /**
   * What a session is held to for good: a `folder` guest's runs in its VM and folder alone, and
   * one held to `watch` runs nowhere. Null for the owner's and a full guest's.
   */
  heldTo(sessionId: string): GuestLimit | null {
    return this.guestOf(sessionId)?.limit ?? null
  }

  // ---- The folders guests were given -------------------------------------------------------------

  /** Notes a folder a guest was given; `releaseFolder` alone takes it off again. */
  holdFolder(folder: string): void {
    if (!this.addFolder(folder)) return
    this.options.foldersChanged?.(this.folders)
    void this.ready.then(() => this.save())
  }

  /** The owner looked through a folder no guest has any more. */
  releaseFolder(folder: string): void {
    const left = this.folders.filter((held) => !sameFolder(folder, held))
    if (left.length === this.folders.length) return
    this.folders = left
    this.options.foldersChanged?.(this.folders)
    this.save()
  }

  heldFolders(): readonly string[] {
    return this.folders
  }

  /**
   * Whether `folder` lies in one a guest was given, by its name or where it leads. Such a folder's
   * `.git/config` may be the guest's work, and git runs the programs that names.
   */
  async holdsFolder(folder: string): Promise<boolean> {
    await this.ready
    if (this.folders.length === 0) return false
    const real = await realpath(folder).catch(() => folder)
    return this.folders.some((held) => inFolderOf(folder, held) || inFolderOf(real, held))
  }

  private addFolder(folder: string): boolean {
    if (this.folders.some((held) => sameFolder(folder, held))) return false
    this.folders.push(folder)
    return true
  }

  /** The sessions of a guest, as a removal stops their turns. */
  sessionsOf(guestId: string, all: Iterable<string>): string[] {
    const owned: string[] = []
    for (const id of all) if (this.guestOf(id)?.id === guestId) owned.push(id)
    return owned
  }

  /** Whether the session is `guest`'s, whole, or with no guest the owner's. */
  owns(guest: DeviceGuest | null | undefined, sessionId: string): boolean {
    const owner = this.guestOf(sessionId)
    if (!guest) return owner === null
    return owner?.id === guest.id && this.shareOf(guest.id, sessionId) === null
  }

  /** Restrict candidates before the search limit and snippet reads. */
  searchFilter(device: PortDevice | null): ((id: string) => boolean) | undefined {
    const guest = device?.guest
    return guest ? (id) => this.accessOf(guest, id) !== null : undefined
  }

  // ---- The sessions the owner shares with guests ------------------------------------------------

  /** What `guest` may do in a session; null for one it does not see. */
  accessOf(guest: DeviceGuest, sessionId: string): GuestAccess | null {
    const access = this.shareOf(guest.id, sessionId)
    if (access === null && this.guestOf(sessionId)?.id === guest.id) {
      return this.fits(guest, sessionId) ? 'own' : 'view'
    }
    if (guest.limit?.kind === 'watch' && access !== null && access !== 'none') return 'view'
    // What an agent asks may lead out of a guest's folder, so one held to it approves nothing.
    if (guest.limit && access === 'approve') return 'send'
    return access === 'none' ? null : access
  }

  /**
   * Whether what `guest` is held to lets it work in a guest's session: one from before it was held
   * to this, on the computer or in another folder, it only reads.
   */
  fits(guest: DeviceGuest, sessionId: string): boolean {
    const held = this.heldTo(sessionId)
    return !guest.limit || withinLimit(held?.kind === 'folder' ? held : null, guest.limit)
  }

  /** Whether the device is a guest's and has no more of the session than the owner lets it. */
  isShared(device: PortDevice | null, sessionId: string): boolean {
    if (!device?.guest) return false
    const access = this.accessOf(device.guest, sessionId)
    return access !== null && access !== 'own'
  }

  /**
   * The nearest share up the starters of the session, none past a side chat unless the guest
   * started it; null without one.
   */
  private shareOf(guestId: string, sessionId: string): StoredShare['access'] | null {
    if (this.shares.size === 0) return null
    const creator = this.guestOf(sessionId)?.id === guestId
    let id: string | null = sessionId
    for (let depth = 0; id !== null && depth < MAX_DEPTH; depth++) {
      const share = this.shares.get(id)?.get(guestId)
      if (share) return share.access
      if (!creator && this.options.sideOf?.(id)) return null
      id = this.options.starterOf(id)
    }
    return null
  }

  /**
   * Whether `target` lies outside the shared session `caller` belongs to: a turn a guest's message
   * set off there may not read or drive the owner's other sessions with Kite's tools. One whose
   * share was taken back counts still, as such a turn may run on.
   */
  apart(caller: string, target: string): boolean {
    const root = this.sharedRoot(caller)
    return root !== null && this.sharedRoot(target) !== root
  }

  private sharedRoot(sessionId: string): string | null {
    let id: string | null = sessionId
    for (let depth = 0; id !== null && depth < MAX_DEPTH; depth++) {
      if (this.shares.has(id)) return id
      id = this.options.starterOf(id)
    }
    return null
  }

  /** The guests a session itself is shared with now, the one who started it aside. */
  sharesOf(sessionId: string): (SessionShare & { access: SharedAccess })[] {
    const creator = this.guestOf(sessionId)?.id
    return [...(this.shares.get(sessionId) ?? [])].flatMap(([id, { name, access }]) =>
      access === 'none' || id === creator ? [] : [{ id, name, access }],
    )
  }

  /** The sessions of others shared with a guest directly. */
  sharedWith(guestId: string): string[] {
    return [...this.shares].flatMap(([id, guests]) => {
      const share = guests.get(guestId)
      return share && share.access !== 'none' && this.guestOf(id)?.id !== guestId ? [id] : []
    })
  }

  /**
   * Shares a session with a guest, or takes that back with null; of its own, what is left it. False
   * when nothing changed.
   */
  share(sessionId: string, guest: DeviceGuest, access: SharedAccess | null): boolean {
    const guests = this.shares.get(sessionId) ?? new Map<string, StoredShare>()
    const kept = guests.get(guest.id)
    const next = access ?? 'none'
    const now = kept?.access ?? (this.guestOf(sessionId)?.id === guest.id ? 'own' : 'none')
    if (now === next && (!kept || kept.name === guest.name)) return false
    guests.set(guest.id, { name: guest.name, access: next })
    this.shares.set(sessionId, guests)
    this.save()
    this.tell()
    return true
  }

  /**
   * Gives a guest a session one started whole: back to that one, or in its place to another, with
   * all the first started from it and its side chats. What the session is held to stays. False
   * when nothing changed.
   */
  give(sessionId: string, guest: DeviceGuest): boolean {
    const creator = this.guestOf(sessionId)
    if (!creator) return false
    const guests = this.shares.get(sessionId)
    const shared = guests?.delete(guest.id) ?? false
    if (creator.id === guest.id && !shared) return false
    if (creator.id !== guest.id) {
      guests?.delete(creator.id)
      const theirs = [...this.sessions].filter(
        ([id, each]) => each.id === creator.id && this.startedFrom(id, sessionId),
      )
      for (const [id, each] of [...theirs, [sessionId, creator] as const]) {
        this.sessions.set(id, { ...each, id: guest.id, name: guest.name })
      }
    }
    if (guests?.size === 0) this.shares.delete(sessionId)
    this.save()
    this.tell()
    return true
  }

  /** Whether the session is `root` or was started from it, its side chats' too. */
  private startedFrom(sessionId: string, root: string): boolean {
    let id: string | null = sessionId
    for (let depth = 0; id !== null && depth < MAX_DEPTH; depth++) {
      if (id === root) return true
      id = this.options.starterOf(id)
    }
    return false
  }

  /** The session and what was started from it, which a share of it reaches, among `all`. */
  reach(sessionId: string, all: Iterable<string>): string[] {
    const reached = new Set([sessionId])
    for (const each of all) {
      let id: string | null = each
      for (let depth = 0; id !== null && depth < MAX_DEPTH; depth++) {
        if (id === sessionId) {
          reached.add(each)
          break
        }
        if (this.options.sideOf?.(id)) break
        id = this.options.starterOf(id)
      }
    }
    return [...reached]
  }

  // ---- What each port sees ----------------------------------------------------------------------

  /** Whether a guest's device is refused a request: the owner's methods, or another's session. */
  refuses(device: PortDevice | null, method: string, params: unknown): boolean {
    const guest = device?.guest
    if (!guest) return false
    if (guestRefusesRequest(method, params)) return true
    const { limit } = guest
    const named = sessionsNamed(params)
    if (limit && !limitAllows(limit, method, params, named.length > 0)) return true
    return named.some((id) => {
      const access = this.accessOf(guest, id)
      if (limit && access !== null && !limitAllowsSession(limit, access, method, params)) {
        return true
      }
      if (access === 'own') return false
      if (access === null || !sharedAllows(access, method, params)) return true
      if (method !== 'permissions.respond') return false
      const { requestId, optionId } = params as { requestId?: unknown; optionId?: unknown }
      if (typeof requestId !== 'string') return true
      if (this.options.isQuestion?.(id, requestId) === true) return false
      return (
        access !== 'approve' ||
        typeof optionId !== 'string' ||
        this.options.answersOnce?.(id, requestId, optionId) !== true
      )
    })
  }

  /** Whether a refused request named a session shared with the guest, which its error then says. */
  refusedShared(device: PortDevice | null, params: unknown): boolean {
    return sessionsNamed(params).some((id) => this.isShared(device, id))
  }

  /**
   * Whether a guest's device is refused a request that names an artifact or a workflow card, whose
   * session is only known once it is read; null for a request that names none.
   */
  refusesHeld(device: PortDevice | null, method: string, params: unknown): Promise<boolean> | null {
    const guest = device?.guest
    if (!guest) return null
    const artifact = method.startsWith('artifacts.')
    if (!artifact && !SUGGESTION_METHODS.has(method)) return null
    const { id, fromId, artifactId, ids } = (params ?? {}) as Record<string, unknown>
    const named = [id, fromId, artifactId, ...(Array.isArray(ids) ? (ids as unknown[]) : [])]
    const held = named.filter((each): each is string => typeof each === 'string')
    if (held.length === 0) return null
    const sessionOf = artifact ? this.options.artifactSession : this.options.suggestionSession
    if (!sessionOf) return null
    return Promise.all(held.map((each) => sessionOf(each))).then((sessions) =>
      sessions.some((sessionId) => {
        // One of no session, such as a file of the project opened as an artifact, is the project's.
        if (sessionId === null) return guest.limit !== undefined
        const access = this.accessOf(guest, sessionId)
        if (access === null) return true
        if (access === 'own') return false
        return artifact ? !sharedReadsArtifact(method) : !sharedAllows(access, method, params)
      }),
    )
  }

  /**
   * An event as `device` gets it: a guest's only of its own sessions (null drops it), unmarked,
   * and of those shared with it, marked so; everyone else's with a guest's session marked.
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
      if (guest.limit && eventSession(event as HostEvent & Record<string, unknown>) === null) {
        return limitedEvent(event, guest.limit, keep)
      }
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
    if (guest) {
      const access = this.accessOf(guest, sessionId)
      if (access === 'own') return event
      // The host tells a guest that a session went which the owner took back from it.
      if (event.type === 'session.removed') {
        return this.shareOf(guest.id, sessionId) === null ? null : event
      }
      if (access === null || !sharedHears(event.type)) return null
      return event.type === 'session.summary'
        ? { ...event, summary: this.shown(event.summary, access) }
        : event
    }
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
    const keep = (id: string): boolean => !guest || this.accessOf(guest, id) !== null
    switch (method) {
      case 'sessions.summary': {
        const answer = result as SessionSummaryResult
        return {
          ...answer,
          summary: answer.summary && this.seen(answer.summary, guest),
          ...(answer.related
            ? {
                related: answer.related.filter((s) => keep(s.id)).map((s) => this.seen(s, guest)),
              }
            : {}),
        }
      }
      case 'sessions.list':
      case 'sessions.create':
      case 'sessions.prepare':
      case 'sessions.fork':
      case 'sessions.sideKeep':
      case 'sessions.sideApart':
        return this.summaries(result, keep, guest)
      case 'sessions.search': {
        if (!guest) return result
        const answer = result as { hits?: { sessionId: string }[] } | null
        if (!answer || !Array.isArray(answer.hits)) return result
        return { ...answer, hits: answer.hits.filter((hit) => keep(hit.sessionId)) }
      }
      default:
        return guest
          ? this.guestResult(method, result, keep, (id) => this.owns(guest, id), guest.limit)
          : result
    }
  }

  /**
   * The answers beyond the session lists that hold every session's: a guest gets those of its own
   * sessions alone (`own`), artifacts of the shared ones too (`keep`), and the agents' statuses
   * without the owner's account email.
   */
  private guestResult(
    method: string,
    result: unknown,
    keep: (id: string) => boolean,
    own: (id: string) => boolean,
    limit: GuestLimit | undefined,
  ): unknown {
    if (AGENT_LISTS.has(method) && Array.isArray(result)) {
      return (result as AgentStatus[]).map((status) => guestAgentStatus(status, limit))
    }
    if (method === 'providers.get' && result !== null && typeof result === 'object') {
      return guestProvider(result as ModelProvider)
    }
    if (method === 'reminders.list') {
      const { reminders } = result as { reminders: { sessionId: string }[] }
      return { ...(result as object), reminders: reminders.filter((r) => own(r.sessionId)) }
    }
    if (!Array.isArray(result)) return result
    if (limit && method === 'projects.list') return limitedProjects(result as Project[], limit)
    if (limit && method === 'agents.options') {
      return (result as AgentOptions[]).flatMap((each) => limitedOptions(each, limit) ?? [])
    }
    switch (method) {
      case 'providers.list':
        return (result as ModelProvider[]).map(guestProvider)
      case 'artifacts.list':
        return (result as ArtifactSummary[]).filter((artifact) => keep(artifact.sessionId))
      case 'ssh.listLeases':
        return (result as SshAccessLease[]).filter((lease) => own(lease.sessionId))
      case 'ssh.listForwards':
        return (result as SshPortForward[]).filter((forward) => own(forward.sessionId))
      case 'folders.list':
        return ownFolders(result as SessionFolder[], own, limit)
      default:
        return result
    }
  }

  private summaries(
    result: unknown,
    keep: (id: string) => boolean,
    guest: DeviceGuest | undefined,
  ): unknown {
    const marked = (s: SessionSummary): SessionSummary => this.seen(s, guest)
    if (Array.isArray(result)) {
      return (result as SessionSummary[]).filter((s) => keep(s.id)).map(marked)
    }
    if (typeof result !== 'object' || result === null) return result
    if ('changed' in result && Array.isArray((result as SessionListDelta).changed)) {
      const delta = result as SessionListDelta
      return {
        ...delta,
        changed: delta.changed.filter((s) => keep(s.id)).map(marked),
        removed: [
          ...delta.removed.filter((id) => !this.sessions.has(id) || keep(id)),
          // Sessions whose share was taken back since the device last asked.
          ...(guest
            ? delta.changed.flatMap((s) =>
                !keep(s.id) && this.shareOf(guest.id, s.id) === 'none' ? [s.id] : [],
              )
            : []),
        ],
      }
    }
    const summary = result as SessionSummary
    return typeof summary.id === 'string' ? marked(summary) : result
  }

  /** A summary as a guest sees it, or without one as the owner does. */
  private seen(summary: SessionSummary, guest: DeviceGuest | undefined): SessionSummary {
    if (!guest) return this.marked(summary)
    const access = this.accessOf(guest, summary.id)
    return access === null || access === 'own' ? summary : this.shown(summary, access)
  }

  /** A session of the owner's as the guest it is shared with sees it, with what waits on them. */
  private shown(summary: SessionSummary, access: SharedAccess): SessionSummary {
    const waits =
      access === 'view' || summary.permissionCount === 0
        ? 0
        : (this.options.guestWaits?.(summary.id, access === 'approve') ?? summary.permissionCount)
    return sharedSummary(summary, access, waits)
  }

  /** The owner's view: a guest's session marked with the guest, a shared one with whom. */
  private marked(summary: SessionSummary): SessionSummary {
    const guest = this.guestOf(summary.id)
    const left = guest && this.shares.get(summary.id)?.get(guest.id)?.access
    const sharedWith = this.sharesOf(summary.id)
    if (!guest && sharedWith.length === 0) return summary
    return {
      ...summary,
      ...(guest
        ? { guest: { id: guest.id, name: guest.name, ...(left ? { access: left } : {}) } }
        : {}),
      ...(sharedWith.length > 0 ? { sharedWith } : {}),
    }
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
    this.file.save({
      version: 1,
      sessions: Object.fromEntries(this.sessions),
      shares: Object.fromEntries(
        [...this.shares].map(([id, guests]) => [
          id,
          Object.fromEntries([...guests].map(([guestId, share]) => [guestId, filedShare(share)])),
        ]),
      ),
      folders: [...this.folders],
    })
  }

  /**
   * Tells the remote host the sessions guests started directly and have whole, when they changed.
   * Asked for once more when the sessions are read, as what was started from which is known then.
   */
  tell(): void {
    const next = new Map(
      [...this.sessions].flatMap(([id, guest]) =>
        this.shareOf(guest.id, id) === null ? [[id, guest.id] as const] : [],
      ),
    )
    if (next.size === this.told.size && [...next].every(([id, g]) => this.told.get(id) === g)) {
      return
    }
    this.told = next
    this.options.changed?.(Object.fromEntries(next))
  }
}

/**
 * A session of the owner's as a guest it is shared with sees it: with what the guest may do, and
 * without the owner's own arrangement of it (its pin, board column, snooze, read marks and mutes)
 * or its links to other sessions, which the guest has none of. `waits` is how much of what waits
 * the guest may answer: the rest is the owner's to see to, and `status` still says that it waits.
 */
export function sharedSummary(
  summary: SessionSummary,
  access: SharedAccess,
  waits = summary.permissionCount,
): SessionSummary {
  const shown: SessionSummary = { ...summary, pinnedAt: null, ...sharedMarks(access) }
  if (waits < shown.permissionCount) shown.permissionCount = waits
  if (shown.attention === 'unread') shown.attention = 'none'
  if (shown.attention === 'permission' && shown.permissionCount === 0) shown.attention = 'none'
  delete shown.folderAsk
  delete shown.manualUnread
  delete shown.pinScope
  delete shown.board
  delete shown.snooze
  delete shown.settled
  delete shown.neverSettle
  delete shown.muted
  delete shown.seen
  delete shown.movedTo
  delete shown.handedOffTo
  delete shown.handedOffFrom
  delete shown.sharedWith
  return shown
}

/**
 * The folders with only the sessions `keep` lets through; their names are the sidebar's. A limited
 * guest gets those alone that hold one of its sessions.
 */
function ownFolders(
  folders: SessionFolder[],
  keep: (id: string) => boolean,
  limit?: GuestLimit,
): SessionFolder[] {
  const own = folders.map((folder) => ({
    ...folder,
    sessionIds: folder.sessionIds.filter(keep),
  }))
  return limit ? own.filter((folder) => folder.sessionIds.length > 0) : own
}

/** An event about no session as a limited guest gets it, or null for one that is not its own. */
function limitedEvent(
  event: HostEvent,
  limit: GuestLimit,
  own: (id: string) => boolean,
): HostEvent | null {
  if (!limitHears(event.type)) return null
  switch (event.type) {
    case 'agent.status':
      return { ...event, status: guestAgentStatus(event.status, limit) }
    case 'agent.options': {
      const options = limitedOptions(event.options, limit)
      return options && { ...event, options }
    }
    case 'projects.changed':
      return { type: event.type, projects: limitedProjects(event.projects, limit) }
    case 'folders.changed':
      return { ...event, folders: ownFolders(event.folders, own, limit) }
    case 'files.changed':
      return limit.kind === 'folder' && sameFolder(event.projectPath, limit.path) ? event : null
    default:
      return event
  }
}
