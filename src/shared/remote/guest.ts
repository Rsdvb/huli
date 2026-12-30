// Huli: what a guest's device may do on the computer it was let use (tools/huli/README.md, Guests
// on the owner's computer). A guest works as the owner's own devices do, with the owner's agents,
// files, terminals and git, but sees and drives only the sessions it started, and changes nothing
// of the computer as a whole: its settings, the agents' sign-ins and keys, pairing, sharing, the
// Kite Cloud sign-in, plugins, the Marketplace, Bots, routines, sync and the recycle bin stay the
// owner's. The remote host checks this list before a request leaves it, and the agent host again,
// so one part that misbehaves cannot widen it.
//
// The owner may also share a session of its own with a guest, to read it alone or to send in it
// too. Such a session stays the owner's: only what the lists below name goes through for it, and
// everything else is refused, so a method added later is refused until it is listed.

import type { HostAdminMethod } from './host-admin'

/** The owner's calls beyond sessions a guest may make: reads that change nothing. */
const GUEST_ADMIN: ReadonlySet<string> = new Set<HostAdminMethod>([
  'settings.get',
  'host.info',
  'themes.get',
  'themes.path',
  'themes.css',
  'themes.asset',
  'themes.readTweakCss',
  'artifacts.png',
  'artifacts.thumbnail',
  'artifacts.partThumbnail',
  'artifacts.printPdf',
  'computer.status',
  'updates.status',
  'updates.releaseNotes',
  'updates.releaseNotesRange',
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
  // The model providers, their keys and the agents' bindings to them, the reads below aside.
  'providers.',
  'agentProviders.',
  // The sidebar's folders hold the owner's sessions; a guest reads its own rows of them alone.
  'folders.',
  // The host-wide file browser beyond any project, and the macOS file access prompts and pickers
  // shown on the computer itself.
  'fs.',
  'fileAccess.',
  // Trusting a project's own MCP servers, hooks and config for every session of it, the owner's
  // too; `sessions.allowProjectConfig` (below) records the same trust from one session.
  'projectConfig.',
  // Downloading and running the protocol bridge for the whole computer.
  'protocolBridge.',
  // The agents' inbox gathers what every session's agents asked or reported.
  'agentInbox.',
  // Reading other apps' sessions and settings on the computer, and taking them over into Kite.
  'migration.',
  // The cards every session's replies may use, the reads below aside.
  'cards.',
  // Seeing and driving the computer's whole screen, which the remote host gives its owner alone.
  'remoteDesktop.',
]

/**
 * The reads of an owner's group a guest needs: the providers and bindings to pick a model for a
 * session of its own (without their key material), the folders, its own rows of them, and the
 * cards that draw its sessions' replies.
 */
const GROUP_READS: ReadonlySet<string> = new Set([
  'providers.list',
  'providers.get',
  'providers.presets',
  'agentProviders.listAll',
  'agentProviders.get',
  'folders.list',
  'cards.list',
  'cards.page',
])

/** Methods of a group a guest otherwise uses that read or change the owner's own. */
const OWNER_METHODS: ReadonlySet<string> = new Set([
  // Hands a session every New session terminal of its project, the owner's too.
  'terminals.assign',
  // The agents' sign-ins, keys, installs and computer-wide settings.
  'agents.authenticate',
  'agents.cancelSignIn',
  'agents.startAgyLogin',
  'agents.finishAgyLogin',
  'agents.cancelAgyLogin',
  'agents.probeAgyFolder',
  'agents.logout',
  'agents.clearCredentials',
  // Records the folder's MCP servers and hooks as trusted for every session of it.
  'sessions.allowProjectConfig',
  // Trusts a folder for Gemini CLI, for every session of it.
  'sessions.trustGeminiFolder',
  // Every session's archived rows and their counts, which the agent host does not filter by guest.
  'sessions.listArchived',
  'sessions.archivedStats',
  // A Bot's work, the owner's.
  'sessions.setBotWorkVisibility',
  // Another computer's agent using this computer's screen, keyboard and mouse.
  'computer.remoteCall',
  'computer.remoteControl',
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
  // The gateway an agent's own settings name, and which of its models the menu shows.
  'agents.gatewayModels',
  'agents.refreshGateway',
  'agents.updateGateway',
  'agents.readSignIn',
  'agents.pinModel',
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
  // The sidebar's project groups, the owner's arrangement; a guest reads them alone.
  'projects.createGroup',
  'projects.renameGroup',
  'projects.deleteGroup',
  'projects.reorderGroups',
  'projects.pinGroup',
  'projects.setPinnedProjectSort',
  'projects.setPinnedBotOrder',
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
  'plugins.logs',
  'plugins.clearLogs',
  'plugins.pendingProjectAdds',
  'plugins.answerProjectAdd',
  // The workflow library and its settings, which every session's suggestions and tasks use.
  'workflows.add',
  'workflows.save',
  'workflows.update',
  'workflows.approve',
  'workflows.remove',
  'workflows.pin',
  'workflows.setEnabled',
  'workflows.setSettings',
  // Plans a workflow with the owner's agent, for a task a guest cannot start.
  'workflows.plan',
  'workflows.cancelPlan',
  // The owner's own roles, with their whole instructions and where they lie on the computer; a
  // guest picks from `roles.list`.
  'roles.listEditable',
  'roles.save',
  'roles.delete',
  // Who a session is shared with is the owner's to see and to say.
  'sessions.shares',
  'sessions.share',
  // These start sessions a guest could not be told it started.
  'sessions.handoff',
  'sessions.delegate',
  'sessions.dispatchRemote',
  'sessions.botSend',
  'sessions.copyBotWork',
])

/**
 * Answers of `workflows.answerSuggestion` a guest may not give: Start runs a task, whose step
 * sessions it could not be told it started, and Save adds to the owner's workflow library.
 */
const OWNER_SUGGESTION_ANSWERS: ReadonlySet<string> = new Set(['start', 'save'])

/** Whether a guest is refused an agent host method outright, whatever its params. */
export function guestRefusesMethod(method: string): boolean {
  if (OWNER_METHODS.has(method)) return true
  return !GROUP_READS.has(method) && OWNER_GROUPS.some((group) => method.startsWith(group))
}

/** Whether a guest is refused an agent host request: the method, or what its params ask. */
export function guestRefusesRequest(method: string, params: unknown): boolean {
  if (guestRefusesMethod(method)) return true
  if (method === 'workflows.answerSuggestion') {
    const answer = (params as { answer?: unknown } | null)?.answer
    return typeof answer !== 'string' || OWNER_SUGGESTION_ANSWERS.has(answer)
  }
  return false
}

/** The keys of a request's params that name a session the guest must own. */
const SESSION_KEYS = [
  'sessionId',
  'parentId',
  'sourceSessionId',
  'targetSessionId',
  'grantSessionId',
] as const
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

/**
 * How a guest may use a session of the owner's: read it, send messages in it too, or also answer
 * what its agent asks to do, once each time.
 */
export type SharedAccess = 'view' | 'send' | 'approve'

export function isSharedAccess(value: unknown): value is SharedAccess {
  return value === 'view' || value === 'send' || value === 'approve'
}

/**
 * A share as a guest's summary carries it. `approve` goes as a mark of its own beside `send`, which
 * is all an app from before it knows.
 */
export interface SharedMarks {
  shared?: 'view' | 'send'
  sharedApproves?: true
}

export function sharedMarks(access: SharedAccess): SharedMarks {
  return access === 'approve' ? { shared: 'send', sharedApproves: true } : { shared: access }
}

/** What the guest may do in the session shared with it; undefined for one that is not. */
export function sharedOf(summary: SharedMarks | null | undefined): SharedAccess | undefined {
  return summary?.shared === 'send' && summary.sharedApproves ? 'approve' : summary?.shared
}

/**
 * Whether a session shared with this guest waits on its owner alone. Its host counts for a guest
 * only what that guest may answer, so the agent waits with nothing here for the guest to see to.
 */
export function waitsOnOwner(
  summary: SharedMarks & { status: string; permissionCount: number },
): boolean {
  return (
    summary.shared !== undefined &&
    summary.status === 'awaiting_permission' &&
    summary.permissionCount === 0
  )
}

/** What a guest may do in a session: all of its own, or what the owner lets it. */
export type GuestAccess = 'own' | SharedAccess

/** A guest of the computer and what the owner lets it do in one session; null: not shared. */
export interface SessionShare {
  id: string
  name: string
  access: GuestAccess | null
  /** A guest who may only watch, whatever a share says. */
  watch?: true
  /** The guest who started the session. */
  creator?: true
  /** The guest may have the session whole (`own`): its creator, or anyone once that one is gone. */
  whole?: true
  /** The guest may be let answer the agent's requests (`approve`): one held to nothing. */
  approves?: true
  /** Asked of all the creator's sessions: what the guest may do is not the same in each. */
  mixed?: true
}

/** Who may do what in a session, as `sessions.shares` and `sessions.share` answer the owner. */
export interface SessionShares {
  guests: SessionShare[]
  /**
   * The guest who started it, whether that is a guest of the computer still, and how many sessions
   * in the lists it started; null for the owner's own. Absent from hosts that share those alone.
   */
  creator?: { id: string; name: string; here: boolean; sessions: number } | null
}

/** Who started a session, and what the owner left that guest of it when that is not all. */
export interface SessionGuest {
  id: string
  name: string
  access?: SharedAccess | 'none'
}

/** The methods that name a shared session a guest may call to read it. */
const SHARED_READS: ReadonlySet<string> = new Set([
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
  'sessions.outputs',
  'sessions.blob',
  'sessions.watch',
  'sessions.unwatch',
  // These two mark what the owner has read, so the agent host drops a shared session from them.
  'sessions.show',
  'sessions.setSeen',
  'sessions.usages',
  'sessions.context',
  'sessions.contextEstimates',
  'sessions.taskOutput',
  'sessions.taskLog',
  'sessions.workflowAgent',
  'sessions.runningWork',
  'sessions.branches',
  'sessions.review',
  'workflows.suggestions',
  'workflows.suggestionFile',
  // Files the thread names, read alone.
  'files.listFolder',
  'files.stat',
  'files.read',
  'files.agentFolder',
  'files.readAgentFile',
  'files.preview',
  'media.open',
  'media.authorize',
])

/** The methods that carry a message to a session, whose content is checked for a guest. */
export const MESSAGE_METHODS: ReadonlySet<string> = new Set([
  'sessions.prompt',
  'sessions.send',
  'sessions.queue',
])

/** What a guest that may send can call beyond the reads. */
const SHARED_SENDS: ReadonlySet<string> = new Set([
  ...MESSAGE_METHODS,
  'sessions.attachEarly',
  'sessions.cancel',
  'sessions.unqueue',
  'sessions.restoreUnqueued',
  'sessions.discardUnqueued',
  'sessions.steer',
  'sessions.interruptSteer',
  'sessions.sendNow',
  // What stopped, gone on with by the same agent: no more than sending the message again.
  'sessions.retry',
  'sessions.retryEmpty',
  'sessions.resumeQueue',
  'sessions.stall',
  // Its agent's questions, and with `approve` what a plain request offers for the one time; the
  // agent host refuses an answer to anything else that waits.
  'permissions.respond',
])

/** What a guest that may approve can call beyond that: 全部同意, which never lasts either. */
const SHARED_APPROVALS: ReadonlySet<string> = new Set(['permissions.respondAll'])

/** The artifact methods that read one of a shared session's; the rest change it or run its page. */
const SHARED_ARTIFACT_READS: ReadonlySet<string> = new Set([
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
  'artifacts.commentBatches',
  'artifacts.edits',
  'artifacts.canvas',
  'artifacts.embeddedDiagrams',
  'artifacts.export',
])

export function sharedReadsArtifact(method: string): boolean {
  return SHARED_ARTIFACT_READS.has(method)
}

/** Whether a guest gets any request of the method through for a session shared with it. */
export function sharedTakes(access: SharedAccess, method: string): boolean {
  if (SHARED_READS.has(method) || SHARED_ARTIFACT_READS.has(method)) return true
  return sharedDoes(access, method)
}

/** Whether what the guest may do in the session, beyond reading it, holds the method. */
function sharedDoes(access: SharedAccess, method: string): boolean {
  if (SHARED_SENDS.has(method)) return access !== 'view'
  return access === 'approve' && SHARED_APPROVALS.has(method)
}

/** What a message may hold: what the guest wrote and added, never a session, terminal or page. */
const SHARED_REFS: ReadonlySet<string> = new Set(['image', 'attachment', 'link'])

export function sharedContent(content: unknown): boolean {
  return (
    Array.isArray(content) &&
    content.every((part: { type?: unknown; ref?: { kind?: unknown } | null } | null) => {
      if (part?.type === 'text') return true
      const kind = part?.type === 'ref' ? part.ref?.kind : null
      return typeof kind === 'string' && SHARED_REFS.has(kind)
    })
  )
}

/** Whether a request that names a session shared with the guest may go through. */
export function sharedAllows(access: SharedAccess, method: string, params: unknown): boolean {
  if (SHARED_READS.has(method)) return true
  if (!sharedDoes(access, method)) return false
  if (method === 'sessions.retry') {
    // Another agent, or a new conversation of this one, is the owner's choice.
    const { switchAgent, startOver } = params as { switchAgent?: unknown; startOver?: unknown }
    return switchAgent === undefined && startOver !== true
  }
  if (!MESSAGE_METHODS.has(method)) return true
  const { content, commentBatch, unarchive } = params as Record<string, unknown>
  // Bringing it back from the archive is the owner's to do, also along with a message.
  return commentBatch === undefined && unarchive !== true && sharedContent(content)
}

/** The events about a shared session its guest hears. */
const SHARED_EVENTS: ReadonlySet<string> = new Set([
  'session.summary',
  'session.patches',
  'session.removed',
  'session.viewers',
  'workflows.suggestion',
])

export function sharedHears(type: string): boolean {
  return SHARED_EVENTS.has(type)
}

/** The session an event to clients is about, or null for one about none. */
export function eventSession(event: { type: string } & Record<string, unknown>): string | null {
  if (typeof event.sessionId === 'string') return event.sessionId
  const summary = event.summary as { id?: unknown } | undefined
  if (
    (event.type === 'session.summary' || event.type === 'session.side') &&
    typeof summary?.id === 'string'
  ) {
    return summary.id
  }
  // A thread's patches, or the comments of an artifact sent to a session together.
  const batch = event.batch as { sessionId?: unknown } | undefined
  if (
    (event.type === 'session.patches' || event.type === 'artifacts.commentBatch') &&
    typeof batch?.sessionId === 'string'
  ) {
    return batch.sessionId
  }
  // A reminder set on a session, or a workflow card in it.
  const held = (event.type === 'reminder.changed' ? event.reminder : event.suggestion) as
    { sessionId?: unknown } | undefined
  if (
    (event.type === 'reminder.changed' || event.type === 'workflows.suggestion') &&
    typeof held?.sessionId === 'string'
  ) {
    return held.sessionId
  }
  return null
}
