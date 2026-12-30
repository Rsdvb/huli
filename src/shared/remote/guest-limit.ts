// Huli: the guests the owner lets use less of the computer than a full one (tools/huli/README.md,
// Guests on the owner's computer). A `folder` guest works in one folder alone, with sessions that
// run in the one VM the owner picked and never on the computer itself; a `watch` guest reads the
// sessions the owner shared with it and starts none. Where `guest.ts` lists what a full guest may
// not do, this lists what a limited one may: a method, event or field added later is refused until
// it is named here. The remote host checks it before a request leaves it, and the agent host again,
// which alone knows the sessions and follows the folder's links.

import { ISOLATION_AGENT_ID } from '../isolation'
import { MESSAGE_METHODS, sharedContent, type SharedAccess } from './guest'

/** What a guest is held to; a guest without one is a full guest. */
export type GuestLimit =
  | {
      kind: 'folder'
      /** The one folder it works in, absolute and as the owner's computer names it. */
      path: string
      /** The VM its sessions run in, as `cage-environment` names it. */
      environment: string
    }
  | { kind: 'watch' }

/** The folder and the VM a session is held to for as long as it lives. */
export interface Confinement {
  path: string
  environment: string
}

const MAX_PATH_CHARS = 1024
const GUEST_ENVIRONMENT = /^cage-[a-f0-9]{24}$/

const isWindowsPath = (value: string): boolean => /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(value)

/** The folder in one spelling, or null for what is no absolute path without `.` and `..`. */
function folderKey(value: string): string | null {
  const windows = isWindowsPath(value)
  if (!windows && !value.startsWith('/')) return null
  const plain = windows ? value.replace(/\//g, '\\') : value
  const sep = windows ? '\\' : '/'
  if (plain.split(sep).some((part) => part === '.' || part === '..')) return null
  const cut = plain.replace(windows ? /\\+$/ : /\/+$/, '')
  return windows ? cut.toLowerCase() : cut
}

/** Whether both name one folder: whatever their case on Windows, exactly elsewhere. */
export function sameFolder(a: unknown, b: string): boolean {
  if (typeof a !== 'string') return false
  const key = folderKey(a)
  return key !== null && key === folderKey(b)
}

/** Whether `file` is the folder or lies in it, by their names alone. */
export function inFolderOf(file: unknown, folder: string): boolean {
  if (typeof file !== 'string') return false
  const key = folderKey(file)
  const top = folderKey(folder)
  if (key === null || top === null || top === '') return false
  return key === top || key.startsWith(top + (isWindowsPath(folder) ? '\\' : '/'))
}

/** The folder a guest may be held to: absolute, and neither a drive nor the root of the disk. */
export function isGuestFolder(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_CHARS) return false
  if ([...value].some((char) => char < ' ')) return false
  const key = folderKey(value)
  return key !== null && key !== '' && !/^[a-z]:$/.test(key)
}

/** A limit as it was stored or sent; null for one that does not read, which must never widen. */
export function parseGuestLimit(value: unknown): GuestLimit | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { kind, path, environment } = value as Record<string, unknown>
  if (kind === 'watch') return { kind }
  if (kind !== 'folder' || !isGuestFolder(path)) return null
  if (typeof environment !== 'string' || !GUEST_ENVIRONMENT.test(environment)) return null
  return { kind, path, environment }
}

export function parseConfinement(value: unknown): Confinement | null {
  if (typeof value !== 'object' || value === null) return null
  const limit = parseGuestLimit({ ...value, kind: 'folder' })
  return limit?.kind === 'folder' ? { path: limit.path, environment: limit.environment } : null
}

/** Whether both hold a guest to the same: a full guest's is none. */
export function sameLimit(a: GuestLimit | undefined, b: GuestLimit | undefined): boolean {
  if (a?.kind === 'folder' && b?.kind === 'folder') {
    return a.path === b.path && a.environment === b.environment
  }
  return a?.kind === b?.kind
}

/** Whether a session held to `confined` is one a guest of `limit` works in. */
export function withinLimit(confined: Confinement | null, limit: GuestLimit): boolean {
  return (
    confined !== null &&
    limit.kind === 'folder' &&
    confined.environment === limit.environment &&
    sameFolder(confined.path, limit.path)
  )
}

// ---- What a limited guest may ask ---------------------------------------------------------------

type Fields = Record<string, unknown>
type Folder = Extract<GuestLimit, { kind: 'folder' }>
type Check = (params: Fields, limit: Folder) => boolean

const only = (params: Fields, keys: readonly string[]): boolean =>
  Object.keys(params).every((key) => params[key] === undefined || keys.includes(key))

/** What both kinds may ask of the computer; the answers hold what is theirs alone. */
const COMMON: ReadonlySet<string> = new Set([
  'agents.list',
  'agents.options',
  'projects.list',
  'folders.list',
  'sessions.list',
  'sessions.search',
  'cards.list',
  'cards.page',
  'artifacts.list',
])

/**
 * What both may ask of a session they see: the thread with its pictures, and none of the files it
 * names, which a full guest reads as any of the computer's.
 */
const THREAD_READS: ReadonlySet<string> = new Set([
  'sessions.summary',
  'sessions.open',
  'sessions.snapshot',
  'sessions.page',
  'sessions.pageWindow',
  'sessions.entry',
  'sessions.stats',
  'sessions.requests',
  'sessions.outline',
  'sessions.outlineTitles',
  'sessions.find',
  'sessions.blob',
  'sessions.watch',
  'sessions.unwatch',
  'sessions.show',
  'sessions.setSeen',
  'sessions.usages',
  'sessions.context',
  'sessions.contextEstimates',
  'sessions.runningWork',
])

/** What a guest sends in a session shared to send in, or in one of its own. */
const SENDS: ReadonlySet<string> = new Set([
  ...MESSAGE_METHODS,
  'sessions.attachEarly',
  'sessions.cancel',
  'sessions.unqueue',
  'sessions.restoreUnqueued',
  'sessions.discardUnqueued',
  'sessions.steer',
  'sessions.interruptSteer',
  'sessions.sendNow',
  'sessions.retry',
  'sessions.retryEmpty',
  'sessions.resumeQueue',
  'sessions.stall',
  'permissions.respond',
])

/** What a `folder` guest may ask of a session of its own beyond reading and sending in it. */
const OWN: Readonly<Record<string, Check | true>> = {
  'sessions.outputs': true,
  'sessions.processes': true,
  'sessions.taskOutput': true,
  'sessions.taskLog': true,
  'sessions.stopTask': true,
  'sessions.toBackground': true,
  'sessions.cleanTasks': true,
  'sessions.rename': true,
  'sessions.pin': true,
  'sessions.snooze': true,
  'sessions.settle': true,
  'sessions.setBoardStatus': true,
  'sessions.setMuted': true,
  'sessions.markUnread': true,
  'sessions.archive': true,
  'sessions.unarchive': true,
  'sessions.delete': true,
  'sessions.discard': true,
  'sessions.cancelContinue': true,
  'sessions.planContinue': true,
  'sessions.goalAction': true,
  'sessions.dismissNotice': true,
  'sessions.limitPause': true,
  'permissions.respondAll': true,
  // The model, the effort and the mode. The VM is the owner's choice.
  'sessions.setConfigOption': (params, limit) =>
    params.optionId !== 'cage-environment' || params.value === limit.environment,
}

const isPlain = (content: unknown): boolean =>
  sharedContent(content) &&
  // One that says it was sent before is taken as it is, whatever file it then names.
  (content as { ref?: { attachment?: { sent?: unknown } } }[]).every(
    (part) => (part.ref?.attachment?.sent ?? null) === null,
  )

const inFolder: Check = (params, limit) => sameFolder(params.projectPath, limit.path)

/**
 * A new session of a `folder` guest: Kite's VM, in the folder, and nothing more. One that names no
 * VM, as a draft before a choice, starts in the guest's own.
 */
const starts: Check = (params, limit) => {
  const options = (params.options ?? {}) as Fields
  const environment = options['cage-environment'] ?? 'cage-default'
  return (
    inFolder(params, limit) &&
    params.agentId === ISOLATION_AGENT_ID &&
    (environment === 'cage-default' || environment === limit.environment) &&
    (params.profileId ?? null) === null &&
    (params.prompt === undefined || isPlain(params.prompt))
  )
}
const START_KEYS = ['agentId', 'projectPath', 'projectOwner', 'options', 'profileId']
// `routable` lets a plugin start it on another agent, which a held session never is.
const CREATE_KEYS = ['prompt', 'preparedId', 'language', 'clientId', 'requestId', 'routable']

/** What a `folder` guest may ask beyond the sessions that are there. */
const FOLDER: Readonly<Record<string, Check | true>> = {
  'agents.readOptions': (params, limit) =>
    params.agentId === ISOLATION_AGENT_ID &&
    ((params.projectPath ?? null) === null || inFolder(params, limit)),
  'agents.readFirstOptions': (params) => params.agentId === ISOLATION_AGENT_ID,
  'commands.list': true,
  'usage.summary': true,
  'usage.total': true,
  'usage.status': true,
  'sessions.checkSend': true,
  'sessions.create': (params, limit) =>
    only(params, [...START_KEYS, ...CREATE_KEYS]) && starts(params, limit),
  'sessions.prepare': (params, limit) =>
    only(params, [...START_KEYS, 'replace']) && starts(params, limit),
  // What the device sent, or a file of the folder.
  'attachments.add': ({ source }, limit) => {
    if (typeof source !== 'object' || source === null) return false
    const from = source as Fields
    if ('grantId' in from || 'folderPath' in from || 'filePath' in from) return false
    return 'projectPath' in from ? inFolder(from, limit) : 'bytes' in from || 'upload' in from
  },
  'attachments.read': true,
  'attachments.update': true,
  'attachments.remove': true,
  'attachments.held': true,
  // Reading the folder. Its agent writes there from the VM; nothing of the computer's does.
  'files.list': inFolder,
  'files.watch': inFolder,
  'files.unwatch': inFolder,
  'files.listFolder': inFolder,
  'files.stat': inFolder,
  'files.read': inFolder,
  'files.search': inFolder,
  // With a session it reads what that one's agent keeps outside the folder.
  'files.readBytes': (params, limit) => inFolder(params, limit) && params.sessionId === undefined,
  'media.authorize': inFolder,
}

/** The artifact methods either kind may call, on artifacts of the sessions it sees. */
const ARTIFACT_READS: ReadonlySet<string> = new Set([
  'artifacts.read',
  'artifacts.file',
  'artifacts.content',
  'artifacts.versions',
  'artifacts.changes',
  'artifacts.watch',
  'artifacts.unwatch',
  'artifacts.view',
  'artifacts.position',
  'artifacts.comments',
])

const passes = (check: Check | true, params: Fields, limit: Folder): boolean =>
  check === true || check(params, limit)

/** The fields of a request, or null for params that are none. */
function fieldsOf(params: unknown): Fields | null {
  if (params === undefined || params === null) return {}
  return typeof params === 'object' && !Array.isArray(params) ? (params as Fields) : null
}

/** Whether a limited guest may ask this of a session: of its own (`own`), or one shared with it. */
export function limitAllowsSession(
  limit: GuestLimit,
  access: 'own' | SharedAccess,
  method: string,
  params: unknown,
): boolean {
  const fields = fieldsOf(params)
  if (!fields) return false
  if (THREAD_READS.has(method)) return true
  if (access === 'view') return false
  if (SENDS.has(method)) {
    // The same agent again: another one would run on the computer.
    if (method === 'sessions.retry') {
      return only(fields, access === 'own' ? ['sessionId', 'startOver'] : ['sessionId'])
    }
    if (!MESSAGE_METHODS.has(method)) return true
    const keys = ['sessionId', 'content', 'language', 'clientId', 'requestId']
    // Its own it may bring back from the archive with a message, as it may without one.
    return only(fields, access === 'own' ? [...keys, 'unarchive'] : keys) && isPlain(fields.content)
  }
  if (access !== 'own' || limit.kind !== 'folder') return false
  if (Object.hasOwn(OWN, method)) return passes(OWN[method]!, fields, limit)
  // Reading a file of the folder may name the session it is read beside.
  return /^(?:files|media)\./.test(method) && Object.hasOwn(FOLDER, method)
    ? passes(FOLDER[method]!, fields, limit)
    : false
}

/**
 * Whether a limited guest may make this agent host request at all, leaving aside which sessions
 * and artifacts it names (`limitAllowsSession`, and the session that holds the artifact). A method
 * about sessions goes through only when it names some.
 */
export function limitAllows(
  limit: GuestLimit,
  method: string,
  params: unknown,
  namesSessions: boolean,
): boolean {
  const fields = fieldsOf(params)
  if (!fields) return false
  if (COMMON.has(method) || ARTIFACT_READS.has(method)) return true
  if (namesSessions) {
    // The most a session gives; the agent host asks again with what this one does.
    return limitAllowsSession(limit, limit.kind === 'folder' ? 'own' : 'view', method, fields)
  }
  if (limit.kind !== 'folder' || !Object.hasOwn(FOLDER, method)) return false
  return passes(FOLDER[method]!, fields, limit)
}

/**
 * What the remote host answers itself for a limited guest: the media of a thread and its own
 * notifications. No terminal, mobile device, port, preview or artifact frame.
 */
const REMOTE: ReadonlySet<string> = new Set([
  'media.read',
  'notifications.get',
  'notifications.set',
])

export function limitAllowsRemote(method: string): boolean {
  return REMOTE.has(method)
}

/**
 * The calls beyond sessions a limited guest may make: reads its own screens are drawn by. Not an
 * artifact's picture, which is drawn for an id without asking whose session it is of.
 */
const ADMIN: ReadonlySet<string> = new Set([
  'host.info',
  'themes.get',
  'themes.path',
  'themes.css',
  'themes.asset',
  'themes.readTweakCss',
])

export function limitAllowsAdmin(method: string): boolean {
  return ADMIN.has(method)
}

/**
 * Whether any request of this method goes through for a guest held to this kind: for a session
 * `shared` with it, or else for its own and for none.
 */
export function limitTakes(
  kind: GuestLimit['kind'],
  method: string,
  shared?: SharedAccess,
): boolean {
  if (THREAD_READS.has(method) || ARTIFACT_READS.has(method)) return true
  if (shared) return shared !== 'view' && SENDS.has(method)
  if (COMMON.has(method) || REMOTE.has(method) || ADMIN.has(method)) return true
  if (kind !== 'folder') return false
  return SENDS.has(method) || Object.hasOwn(OWN, method) || Object.hasOwn(FOLDER, method)
}

/** The events about no session a limited guest hears, each as far as it is the guest's. */
const EVENTS: ReadonlySet<string> = new Set([
  'agent.status',
  'agent.options',
  'projects.changed',
  'folders.changed',
  'cards.changed',
  'files.changed',
  'artifacts.changed',
  'artifacts.version',
  'artifacts.comments',
  'usage.changed',
  'usage.status',
])

export function limitHears(type: string): boolean {
  return EVENTS.has(type)
}
