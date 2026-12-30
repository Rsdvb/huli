// Huli: the review demo computer (tools/huli/README.md, Review demo computer). A daemon on the
// server runs the fake agent alone for App Review's phones, which pair with a long-lived code and
// are let in without anyone asking. What such a device may ask is a short list, checked by the
// remote host and again by the agent host and the daemon, so that one part that misbehaves cannot
// widen it: everything else, and anything that names a folder but the demo project, is refused.

import type { HostMethod } from '../agent-host'
import type { HostAdminMethod } from './host-admin'

/** The one agent the demo computer runs. */
export const DEMO_AGENT_ID = 'fake-agent'

/** Paired demo devices at most; past it the one used least recently that is away goes. */
export const DEMO_MAX_DEVICES = 20
/** Days a demo device stays paired, from its pairing. */
export const DEMO_DEVICE_DAYS = 14

/** How many devices the demo code adds in a window, in a day, and pairs at once. */
export const DEMO_PAIR_LIMITS = {
  perWindow: 10,
  windowMs: 10 * 60_000,
  perDay: 60,
  atOnce: 4,
} as const

export type DemoPairLimits = { [K in keyof typeof DEMO_PAIR_LIMITS]: number }

/** What the remote host takes the demo code with. */
export interface DemoInit {
  /** The code's 32-byte secret, in base64; never logged. */
  secret: string
  maxDevices: number
  deviceDays: number
}

/** The agent host's methods a demo device may call, each with the check its params pass. */
const ANY = (): boolean => true

type Check = (params: Record<string, unknown>, project: string) => boolean

const inProject: Check = (params, project) => params.projectPath === project

/** A message of text and pictures only: no files, terminals, pages, sessions or plugins. */
function plainContent(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 64) return false
  return value.every((item: unknown) => {
    if (typeof item !== 'object' || item === null) return false
    const { type, ref, command } = item as Record<string, unknown>
    if (type === 'text') return command === undefined
    if (type !== 'ref' || typeof ref !== 'object' || ref === null) return false
    const kind = (ref as { kind?: unknown }).kind
    return kind === 'image' || kind === 'attachment'
  })
}

function only(params: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(params).every((key) => keys.includes(key))
}

/**
 * The ids a phone sends with a message or a new session, so that one asked again after a dropped
 * connection runs once (`mobile/src/sendOnce.ts`); they name nothing on the computer.
 */
const SEND_IDS = ['clientId', 'requestId'] as const

function sends(params: Record<string, unknown>, keys: readonly string[]): boolean {
  return (
    only(params, [...keys, ...SEND_IDS]) &&
    SEND_IDS.every((key) => {
      const id = params[key]
      return id === undefined || (typeof id === 'string' && id.length <= 128)
    })
  )
}

const messages: Check = (params) =>
  sends(params, ['sessionId', 'content', 'unarchive']) && plainContent(params.content)

const DEMO_METHODS: Partial<Record<HostMethod, Check>> = {
  'agents.list': ANY,
  'agents.options': ANY,
  'agents.readOptions': (params, project) =>
    params.agentId === DEMO_AGENT_ID && (params.projectPath === null || inProject(params, project)),
  'agents.readFirstOptions': (params) => params.agentId === DEMO_AGENT_ID,
  'projects.list': ANY,
  'projects.touch': (params, project) => params.path === project,
  'folders.list': ANY,
  'sessions.list': (params, project) =>
    params.projectPath === undefined || inProject(params, project),
  // In the demo project, with the fake agent, and nothing more: no worktree, manager, sandbox,
  // profile, role or bot.
  'sessions.create': (params, project) =>
    sends(params, ['agentId', 'projectPath', 'options', 'prompt']) &&
    params.agentId === DEMO_AGENT_ID &&
    inProject(params, project) &&
    (params.prompt === undefined || plainContent(params.prompt)),
  'sessions.open': ANY,
  'sessions.snapshot': ANY,
  'sessions.page': ANY,
  'sessions.pageWindow': ANY,
  'sessions.entry': ANY,
  'sessions.stats': ANY,
  'sessions.requests': ANY,
  'sessions.outline': ANY,
  'sessions.outputs': ANY,
  'sessions.search': ANY,
  'sessions.find': ANY,
  'sessions.watch': ANY,
  'sessions.unwatch': ANY,
  'sessions.show': ANY,
  'sessions.context': ANY,
  'sessions.contextEstimates': ANY,
  'sessions.runningWork': ANY,
  'sessions.blob': ANY,
  'sessions.prompt': messages,
  'sessions.send': messages,
  'sessions.queue': messages,
  // Whether one of its own sends arrived.
  'sessions.checkSend': ANY,
  'sessions.unqueue': ANY,
  'sessions.steer': ANY,
  'sessions.interruptSteer': ANY,
  'sessions.sendNow': ANY,
  'sessions.resumeQueue': ANY,
  'sessions.cancel': ANY,
  'sessions.retry': ANY,
  'sessions.dismissNotice': ANY,
  'sessions.setConfigOption': ANY,
  'sessions.rename': ANY,
  'sessions.close': ANY,
  'sessions.pin': ANY,
  'sessions.setSeen': ANY,
  'sessions.markUnread': ANY,
  'sessions.setMuted': ANY,
  'sessions.archive': ANY,
  'sessions.unarchive': ANY,
  'sessions.delete': ANY,
  'host.load.watch': ANY,
  'host.load.unwatch': ANY,
  'permissions.respond': ANY,
  'permissions.respondAll': ANY,
  'bin.list': ANY,
  // Back where it was, never into another folder.
  'bin.restore': (params) => only(params, ['keys']),
  // A picture or a file the device sent, or a file of the demo project.
  'attachments.add': (params, project) => {
    const source = params.source
    if (typeof source !== 'object' || source === null) return false
    const fields = source as Record<string, unknown>
    if ('grantId' in fields || 'path' in fields) {
      return 'path' in fields && fields.projectPath === project && !('grantId' in fields)
    }
    return 'bytes' in fields || 'upload' in fields
  },
  'attachments.read': ANY,
  'attachments.update': ANY,
  'attachments.remove': ANY,
  'attachments.held': ANY,
  // Reading the demo project; nothing writes.
  'files.list': inProject,
  'files.watch': inProject,
  'files.unwatch': inProject,
  'files.listFolder': inProject,
  'files.read': inProject,
  'files.search': inProject,
  'files.readBytes': inProject,
  'git.status': inProject,
  'git.repositories': inProject,
  'git.unwatch': inProject,
  'git.changes': inProject,
  'git.fileDiff': inProject,
  'artifacts.list': ANY,
  'artifacts.read': ANY,
  'artifacts.file': ANY,
  'artifacts.versions': ANY,
  'artifacts.watch': ANY,
  'artifacts.unwatch': ANY,
  'artifacts.view': ANY,
  'artifacts.seen': ANY,
  'artifacts.comments': ANY,
  'commands.list': ANY,
  'usage.status': ANY,
}

/** Whether a demo device may make this agent host request; `project` is the demo project. */
export function demoAllows(method: string, params: unknown, project: string): boolean {
  if (!Object.hasOwn(DEMO_METHODS, method)) return false
  const check = DEMO_METHODS[method as HostMethod]!
  const fields =
    params === undefined || params === null
      ? {}
      : typeof params === 'object' && !Array.isArray(params)
        ? (params as Record<string, unknown>)
        : null
  return fields !== null && check(fields, project)
}

/** The owner's calls beyond sessions a demo device may make: reads that change nothing. */
const DEMO_ADMIN: ReadonlySet<string> = new Set<HostAdminMethod>([
  'settings.get',
  'host.info',
  'themes.get',
])

export function demoAllowsAdmin(method: string): boolean {
  return DEMO_ADMIN.has(method)
}

/**
 * What the remote host answers itself for a demo device: a picture of a thread and its own
 * notifications. Terminals, mobile devices, port forwards, previews and artifact frames are
 * refused.
 */
const DEMO_REMOTE: ReadonlySet<string> = new Set([
  'media.read',
  'notifications.get',
  'notifications.set',
])

export function demoAllowsRemote(method: string): boolean {
  return DEMO_REMOTE.has(method)
}

/** Whether a demo device gets any request of the method through; the phone hides the rest. */
export function demoTakes(method: string): boolean {
  return Object.hasOwn(DEMO_METHODS, method) || demoAllowsAdmin(method) || demoAllowsRemote(method)
}

/**
 * What the host tells a demo device of itself unasked: its settings and themes. Not the paired
 * devices, their pairing or joining, which would show one reviewer the names of the others'.
 */
const DEMO_EVENTS: ReadonlySet<string> = new Set(['settings.changed', 'themes.changed'])

export function demoAllowsEvent(type: string): boolean {
  return DEMO_EVENTS.has(type)
}
