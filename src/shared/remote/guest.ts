// Huli: what a guest's device may do on the computer it was let use (tools/huli/README.md, Guests
// on the owner's computer). A guest works as the owner's own devices do, with the owner's agents,
// files, terminals and git, but sees and drives only the sessions it started, and changes nothing
// of the computer as a whole: its settings, the agents' sign-ins and keys, pairing, sharing, the
// Kite Cloud sign-in, plugins, the Marketplace, Bots, routines, sync and the recycle bin stay the
// owner's. The remote host checks this list before a request leaves it, and the agent host again,
// so one part that misbehaves cannot widen it.

import type { HostAdminMethod } from './host-admin'

/** The owner's calls beyond sessions a guest may make: reads that change nothing. */
const GUEST_ADMIN: ReadonlySet<string> = new Set<HostAdminMethod>([
  'settings.get',
  'host.info',
  'themes.get',
  'themes.catalog',
  'themes.path',
  'artifacts.png',
  'artifacts.thumbnail',
  'artifacts.partThumbnail',
  'artifacts.printPdf',
  'computer.status',
  'updates.status',
  'updates.releaseNotes',
])

export function guestAllowsAdmin(method: string): boolean {
  return GUEST_ADMIN.has(method)
}

/**
 * What the host tells a guest of itself unasked: its settings and themes; never the paired
 * devices, pairing requests or the activity of the owner's devices.
 */
const GUEST_EVENTS: ReadonlySet<string> = new Set(['settings.changed', 'themes.changed'])

export function guestAllowsEvent(type: string): boolean {
  return GUEST_EVENTS.has(type)
}

/** Groups of the agent host's methods that are the owner's alone, whole. */
const OWNER_GROUPS: readonly string[] = [
  'settings.',
  'theme.',
  'sync.',
  'market.',
  'bots.',
  'routines.',
  'bin.',
  'environment.',
  'memory.',
  'mcp.rotateExternalToken',
  // Tasks a guest cannot start (`tasks.start` is refused), so every one is the owner's.
  'tasks.',
  // The host's data folder and clearing the pictures of every session's thread.
  'storage.',
]

/** Methods of a group a guest otherwise uses that read or change the owner's own. */
const OWNER_METHODS: ReadonlySet<string> = new Set([
  // The agents' sign-ins, keys, installs and computer-wide settings.
  'agents.authenticate',
  'agents.cancelSignIn',
  'agents.startAgyLogin',
  'agents.finishAgyLogin',
  'agents.cancelAgyLogin',
  'agents.probeAgyFolder',
  'agents.probeAgyKeychain',
  'agents.importAgyToken',
  'agents.logout',
  'agents.providerAction',
  'agents.reinstall',
  'agents.skipUpdate',
  'agents.unskipUpdate',
  'agents.update',
  'agents.updateCli',
  'agents.setApiKey',
  'agents.clearApiKey',
  'agents.resetPreview',
  'agents.reset',
  'agents.removalPreview',
  'agents.removeFromComputer',
  'agents.install',
  'agents.uninstall',
  'agents.cancelTask',
  'agents.spendReset',
  'agents.setClaudeSetting',
  'agents.setAutoCompact',
  'agents.setCompactChoice',
  'agents.setCodebuddySite',
  'agents.setCodexSetting',
  'agents.refreshAccount',
  'agents.readSignIn',
  'agents.setPinnedModels',
  // The agents' own session lists, the owner's conversations outside Kite.
  'agents.listSessions',
  'sessions.import',
  // Every session at once.
  'sessions.removeAll',
  'sessions.removeEmpty',
  // The usage record of every session: scanning, re-importing or clearing it.
  'usage.sync',
  'usage.reimport',
  'usage.clearRecord',
  // The mobile devices agents may use on this computer without asking.
  'devices.allowed',
  'devices.forget',
  // Plugins beyond reading them.
  'plugins.install',
  'plugins.discard',
  'plugins.uninstall',
  'plugins.setEnabled',
  'plugins.setSetting',
  'plugins.setSecret',
  'plugins.setChannelKinds',
  'plugins.setToolAgents',
  'plugins.reload',
  'plugins.applyUpdate',
  'plugins.declineUpdate',
  'plugins.rollBack',
])

/** Whether a guest is refused an agent host method outright, whatever its params. */
export function guestRefusesMethod(method: string): boolean {
  return OWNER_METHODS.has(method) || OWNER_GROUPS.some((group) => method.startsWith(group))
}

/** The keys of a request's params that name a session the guest must own. */
const SESSION_KEYS = ['sessionId', 'parentId', 'sourceSessionId', 'targetSessionId'] as const
const SESSION_LIST_KEYS = ['sessionIds'] as const

/**
 * The sessions a request names in its params, at the top level and one level down (as `from`), so
 * each can be checked against the guest; empty for a request that names none.
 */
export function sessionsNamed(params: unknown): string[] {
  const named: string[] = []
  const visit = (value: unknown, depth: number): void => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const record = value as Record<string, unknown>
    for (const key of SESSION_KEYS) {
      if (typeof record[key] === 'string') named.push(record[key])
    }
    for (const key of SESSION_LIST_KEYS) {
      const list = record[key]
      if (Array.isArray(list)) for (const id of list) if (typeof id === 'string') named.push(id)
    }
    if (depth === 0) for (const nested of Object.values(record)) visit(nested, 1)
  }
  visit(params, 0)
  return named
}

/** The session an event to clients is about, or null for one about none. */
export function eventSession(event: { type: string } & Record<string, unknown>): string | null {
  if (typeof event.sessionId === 'string') return event.sessionId
  const summary = event.summary as { id?: unknown } | undefined
  if (event.type === 'session.summary' && typeof summary?.id === 'string') return summary.id
  const batch = event.batch as { sessionId?: unknown } | undefined
  if (event.type === 'session.patches' && typeof batch?.sessionId === 'string') {
    return batch.sessionId
  }
  return null
}
