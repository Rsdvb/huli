// Huli: which sessions guests started, as kept on disk, and what each port sees of the sessions:
// a guest's device only its own, in lists, deltas, search and events, and naming no other in a
// request; the owner's windows and devices every session, a guest's marked.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentOptions,
  AgentStatus,
  HostEvent,
  SessionListDelta,
  SessionSummary,
} from '@shared/agent-host'
import type { ArtifactSummary } from '@shared/artifacts'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { ModelProvider } from '@shared/providers'
import type { PortDevice } from '@shared/remote/device'
import { waitsOnOwner } from '@shared/remote/guest'
import type { GuestLimit } from '@shared/remote/guest-limit'
import type { SessionFolder } from '@shared/session-folders'
import type { SshAccessLease } from '@shared/ssh-vault'
import { GuestSessions, guestAgentStatus, limitedOptions } from './guests'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const LABMATE = { id: 'labmate-account', name: 'labmate' }
const OTHER = { id: 'lan-0123456789abcdef01234567', name: 'Alice' }
const guestPhone: PortDevice = { id: 'a'.repeat(32), name: 'iPhone', guest: LABMATE }
const otherPhone: PortDevice = { id: 'b'.repeat(32), name: 'Pixel', guest: OTHER }
const ownerPhone: PortDevice = { id: 'c'.repeat(32), name: 'Owner phone' }

const summary = (id: string): SessionSummary => ({ id }) as SessionSummary

async function setup(dir = mkdtempSync(path.join(os.tmpdir(), 'kite-guests-'))) {
  dirs.push(dir)
  // `sub` is a subagent of `mine`; `started` was started by `sub`'s agent.
  // `child` is a subagent of the owner's `owners`, and `aside` a side chat of it.
  const starters: Record<string, string> = { sub: 'mine', started: 'sub', child: 'owners' }
  const artifacts: Record<string, string> = { a1: 'owners', a2: 'mine', a3: 'private' }
  const told: Record<string, string>[] = []
  const guests = new GuestSessions({
    userDataPath: dir,
    log: () => {},
    starterOf: (id) => starters[id] ?? (id === 'aside' ? 'owners' : null),
    sideOf: (id) => (id === 'aside' ? 'owners' : null),
    isQuestion: (_, requestId) => requestId === 'question',
    answersOnce: (_, requestId, optionId) => requestId === 'tool' && optionId === 'allow',
    // Of what waits in every session, a question and a plain request; what else does is a plan's.
    guestWaits: (_, approves) => (approves ? 2 : 1),
    artifactSession: (id) => Promise.resolve(artifacts[id] ?? null),
    suggestionSession: (id) => Promise.resolve(id === 'card' ? 'owners' : null),
    changed: (sessions) => told.push(sessions),
  })
  await guests.ready
  return { guests, dir, told }
}

describe('Huli: guest sessions', () => {
  it('keeps who started what across a restart, and its descendants with it', async () => {
    const t = await setup()
    expect(t.guests.any).toBe(false)
    t.guests.mark('mine', LABMATE)
    expect(t.told.at(-1)).toEqual({ mine: LABMATE.id })
    for (const id of ['mine', 'sub', 'started']) expect(t.guests.guestOf(id)).toEqual(LABMATE)
    expect(t.guests.guestOf('owners')).toBeNull()
    expect(['mine', 'sub', 'started', 'owners'].filter(t.guests.searchFilter(guestPhone)!)).toEqual(
      ['mine', 'sub', 'started'],
    )
    expect(t.guests.searchFilter(null)).toBeUndefined()

    await t.guests.flush()
    const again = await setup(t.dir)
    expect(again.guests.guestOf('started')).toEqual(LABMATE)
    expect(again.told.at(-1)).toEqual({ mine: LABMATE.id })
  })

  it('shows a guest only its own sessions, and the owner all, marked', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    t.guests.mark('theirs', OTHER)
    const list = [summary('owners'), summary('mine'), summary('sub'), summary('theirs')]
    const ids = (value: unknown) => (value as SessionSummary[]).map((s) => s.id)
    expect(ids(t.guests.viewResult('sessions.list', list, guestPhone))).toEqual(['mine', 'sub'])
    expect(ids(t.guests.viewResult('sessions.list', list, otherPhone))).toEqual(['theirs'])
    const forOwner = t.guests.viewResult('sessions.list', list, ownerPhone) as SessionSummary[]
    expect(forOwner.map((s) => s.guest?.name ?? null)).toEqual([
      null,
      'labmate',
      'labmate',
      'Alice',
    ])
    expect(t.guests.viewResult('sessions.list', list, null)).toEqual(forOwner)

    const delta: SessionListDelta = {
      revision: 2,
      full: false,
      changed: list,
      removed: ['mine', 'theirs', 'gone'],
    }
    const viewed = t.guests.viewResult('sessions.list', delta, guestPhone) as SessionListDelta
    expect(viewed.changed.map((s) => s.id)).toEqual(['mine', 'sub'])
    // Another guest's removal is none of its business; one never marked says nothing of anyone.
    expect(viewed.removed).toEqual(['mine', 'gone'])

    const hits = { hits: [{ sessionId: 'owners' }, { sessionId: 'started' }] }
    expect(t.guests.viewResult('sessions.search', hits, guestPhone)).toEqual({
      hits: [{ sessionId: 'started' }],
    })
    expect(t.guests.viewResult('sessions.search', hits, ownerPhone)).toEqual(hits)
  })

  it('sends a guest only the events of its own sessions', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    const events: HostEvent[] = [
      { type: 'session.summary', summary: summary('owners') },
      { type: 'session.patches', batch: { sessionId: 'owners', seq: 1, patches: [] } },
      { type: 'session.removed', sessionId: 'owners' },
      { type: 'session.viewers', sessionId: 'owners', viewers: [] },
      { type: 'session.summary', summary: summary('sub') },
      { type: 'session.patches', batch: { sessionId: 'mine', seq: 1, patches: [] } },
      { type: 'files.changed', projectPath: '/repo' },
    ]
    const seen = events.flatMap((event) => {
      const viewed = t.guests.viewEvent(event, guestPhone)
      return viewed ? [viewed.type] : []
    })
    expect(seen).toEqual(['session.summary', 'session.patches', 'files.changed'])
    expect(events.every((event) => t.guests.viewEvent(event, ownerPhone) !== null)).toBe(true)
    const marked = t.guests.viewEvent(events[4]!, null) as Extract<
      HostEvent,
      { type: 'session.summary' }
    >
    expect(marked.summary.guest).toEqual(LABMATE)
  })

  it('refuses a guest the owner’s methods and any session not its own', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    const refuses = (method: string, params: unknown, device: PortDevice = guestPhone) =>
      t.guests.refuses(device, method, params)
    for (const [method, params] of [
      ['sessions.open', { sessionId: 'owners' }],
      ['sessions.prompt', { sessionId: 'owners', content: [] }],
      ['sessions.cancel', { sessionId: 'owners' }],
      ['sessions.allowDenied', { sessionId: 'owners' }],
      ['sessions.stats', { sessionIds: ['mine', 'owners'] }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: '/repo', parentId: 'owners' }],
      ['sessions.isolationAccess', { sessionId: 'owners', choice: 'cage-1' }],
      ['sessions.isolationConnect', { sessionId: 'owners', choice: 'cage-1' }],
      ['sessions.toolSend', { sessionId: 'mine', text: 'x', from: { sessionId: 'owners' } }],
      ['settings.setDefaultAgent', {}],
      ['agents.setApiKey', {}],
      ['agents.listSessions', {}],
      ['sessions.import', {}],
      ['sessions.removeAll', undefined],
      ['bin.list', undefined],
      ['routines.create', {}],
    ] as const) {
      expect(refuses(method, params), method).toBe(true)
    }
    for (const [method, params] of [
      ['sessions.open', { sessionId: 'sub' }],
      ['sessions.prompt', { sessionId: 'mine', content: [] }],
      ['sessions.create', { agentId: 'fake-agent', projectPath: '/repo' }],
      ['sessions.isolationAccess', { sessionId: 'mine', choice: 'cage-1' }],
      ['sessions.isolationConnect', { sessionId: 'mine', choice: 'cage-1' }],
      ['sessions.list', {}],
      ['files.read', { projectPath: '/repo', path: 'a.txt' }],
      ['git.status', { projectPath: '/repo' }],
    ] as const) {
      expect(refuses(method, params), method).toBe(false)
    }
    // The owner's devices and windows are refused nothing here.
    expect(refuses('sessions.open', { sessionId: 'mine' }, ownerPhone)).toBe(false)
    expect(t.guests.refuses(null, 'settings.setDefaultAgent', {})).toBe(false)
  })

  it('notes a session a guest starts as the guest’s', async () => {
    const t = await setup()
    const created = t.guests.viewResult('sessions.create', summary('new'), guestPhone)
    // All a guest sees is its own, so nothing of it is marked.
    expect((created as SessionSummary).guest).toBeUndefined()
    expect(t.guests.guestOf('new')).toEqual(LABMATE)
    const listed = t.guests.viewResult('sessions.list', [summary('new')], null) as SessionSummary[]
    expect(listed[0]!.guest).toEqual(LABMATE)
    // The owner's own start notes nothing.
    t.guests.viewResult('sessions.create', summary('owners-new'), ownerPhone)
    expect(t.guests.guestOf('owners-new')).toBeNull()
  })
})

describe('Huli: what else a guest sees and may do', () => {
  const agent = (email: string | null): AgentStatus =>
    ({
      id: 'claude-code',
      account: { kind: 'account', label: 'Claude Max', email, tier: '5x' },
      limits: [
        {
          window: 'five_hour',
          label: '5-hour',
          usedPercent: 40,
          resetsAt: 1,
          state: 'ok',
          observedAt: 1,
        },
      ],
    }) as AgentStatus

  it('refuses a guest the owner’s usage record, storage, tasks and device allows', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    for (const [method, params] of [
      ['usage.sync', undefined],
      ['usage.reimport', { agentId: 'claude-code' }],
      ['usage.clearRecord', undefined],
      ['storage.usage', undefined],
      ['storage.clearImages', { scope: 'archived', days: 0, dryRun: true }],
      ['tasks.list', undefined],
      ['tasks.get', { taskId: 't' }],
      ['tasks.sessions', { taskId: 't' }],
      ['devices.allowed', {}],
      ['devices.forget', { deviceId: 'emulator-5554' }],
      // Another's session, by any of the methods that read what it runs or shows.
      ['sessions.stats', { sessionIds: ['owners'] }],
      ['sessions.usages', { sessionIds: ['owners'] }],
      ['sessions.runningWork', { sessionIds: ['owners'] }],
      ['sessions.processes', { sessionId: 'owners' }],
      ['sessions.taskOutput', { sessionId: 'owners', taskId: 'x' }],
      ['sessions.taskLog', { sessionId: 'owners', taskId: 'x' }],
      ['browser.tabs', { sessionId: 'owners' }],
      ['ssh.listLeases', { sessionId: 'owners' }],
      ['terminals.revokeAccess', { sessionId: 'owners', terminalId: 'x' }],
      ['devices.revokeAccess', { sessionId: 'owners', deviceId: 'x' }],
      ['sessions.rewindPreview', { sessionId: 'owners' }],
      ['sessions.copyMessage', { sessionId: 'owners' }],
      ['workflows.suggestions', { sessionId: 'owners' }],
    ] as const) {
      expect(t.guests.refuses(guestPhone, method, params), method).toBe(true)
      expect(t.guests.refuses(ownerPhone, method, params), method).toBe(false)
    }
    for (const [method, params] of [
      ['usage.summary', { dayStarts: [], from: 0, to: 1, scope: 'kettu' }],
      ['usage.total', { from: 0, to: 1 }],
      ['usage.status', undefined],
      ['agents.list', undefined],
      ['artifacts.list', {}],
      ['ssh.listLeases', undefined],
      ['folders.list', undefined],
      ['sessions.stats', { sessionIds: ['mine', 'sub'] }],
      ['sessions.processes', { sessionId: 'mine' }],
      ['browser.tabs', { sessionId: 'sub' }],
    ] as const) {
      expect(t.guests.refuses(guestPhone, method, params), method).toBe(false)
    }
  })

  it('lists a guest its own sessions’ artifacts, leases and folder rows alone', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    const artifacts = [
      { id: 'a1', sessionId: 'owners' },
      { id: 'a2', sessionId: 'sub' },
    ] as ArtifactSummary[]
    const ids = (value: unknown) => (value as { id: string }[]).map((item) => item.id)
    expect(ids(t.guests.viewResult('artifacts.list', artifacts, guestPhone))).toEqual(['a2'])
    expect(ids(t.guests.viewResult('artifacts.list', artifacts, otherPhone))).toEqual([])
    expect(t.guests.viewResult('artifacts.list', artifacts, ownerPhone)).toEqual(artifacts)

    const leases = [
      { id: 'l1', sessionId: 'owners' },
      { id: 'l2', sessionId: 'mine' },
    ] as SshAccessLease[]
    expect(ids(t.guests.viewResult('ssh.listLeases', leases, guestPhone))).toEqual(['l2'])
    expect(t.guests.viewResult('ssh.listLeases', leases, ownerPhone)).toEqual(leases)

    const folders = [{ id: 'f', sessionIds: ['owners', 'mine', 'theirs'] }] as SessionFolder[]
    expect(t.guests.viewResult('folders.list', folders, guestPhone)).toEqual([
      { id: 'f', sessionIds: ['mine'] },
    ])
    expect(t.guests.viewResult('folders.list', folders, ownerPhone)).toEqual(folders)
  })

  it('shows a guest the plan’s limits of the owner’s agents, never the account’s email', async () => {
    const t = await setup()
    const owners = agent('owner@example.com')
    const seen = guestAgentStatus(owners)
    expect(seen.account).toEqual({ kind: 'account', label: 'Claude Max', email: null, tier: '5x' })
    expect(seen.limits).toEqual(owners.limits)
    for (const method of ['agents.list', 'agents.check', 'agents.reloadEnvironment']) {
      expect(t.guests.viewResult(method, [owners], guestPhone)).toEqual([seen])
      expect(t.guests.viewResult(method, [owners], ownerPhone)).toEqual([owners])
    }
    const event: HostEvent = { type: 'agent.status', status: owners }
    expect(t.guests.viewEvent(event, guestPhone)).toEqual({ type: 'agent.status', status: seen })
    expect(t.guests.viewEvent(event, ownerPhone)).toBe(event)
  })

  it('tells a guest nothing of the owner’s tasks, routines, Bots, sign-ins or others’ leases', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    const dropped = [
      { type: 'task.changed', task: {} },
      { type: 'task.removed', taskId: 't' },
      { type: 'routine.changed', routine: {} },
      { type: 'routine.run', run: {} },
      { type: 'bot.changed', bot: {} },
      { type: 'bot.request', request: {} },
      { type: 'agents.signInLink', agentId: 'claude-code', url: 'https://example.com/x' },
      { type: 'agents.signInImage', agentId: 'claude-code' },
      { type: 'projectConfig.consentsChanged', projectId: 'p' },
      { type: 'protocolBridge.changed' },
      { type: 'agentInbox.changed' },
      { type: 'plugins.projectAddAsked', request: {} },
      { type: 'plugins.projectAddSettled', requestId: 'r' },
    ] as unknown as HostEvent[]
    for (const event of dropped) {
      expect(t.guests.viewEvent(event, guestPhone), event.type).toBeNull()
      expect(t.guests.viewEvent(event, ownerPhone), event.type).toBe(event)
    }
    const leases = {
      type: 'ssh.leases',
      leases: [
        { id: 'l1', sessionId: 'owners' },
        { id: 'l2', sessionId: 'sub' },
      ],
    } as HostEvent
    expect(t.guests.viewEvent(leases, guestPhone)).toEqual({
      type: 'ssh.leases',
      leases: [{ id: 'l2', sessionId: 'sub' }],
    })
    const folders = {
      type: 'folders.changed',
      folders: [{ id: 'f', sessionIds: ['owners', 'started'] }],
    } as HostEvent
    expect(t.guests.viewEvent(folders, guestPhone)).toEqual({
      type: 'folders.changed',
      folders: [{ id: 'f', sessionIds: ['started'] }],
    })
    expect(t.guests.viewEvent(folders, ownerPhone)).toBe(folders)
  })

  it('names the agents’ own sessions of a guest’s sessions for its usage page', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    t.guests.mark('theirs', OTHER)
    const records = [
      { id: 'owners', agentId: 'codex', acpSessionId: 'o-1' },
      {
        id: 'mine',
        agentId: 'claude-code',
        acpSessionId: 'm-2',
        earlier: [{ agentId: 'codex', acpSessionId: 'm-1' }],
      },
      { id: 'sub', agentId: 'claude-code', acpSessionId: 's-1' },
      // Not started yet: the agent has no session of its own to count.
      { id: 'started', agentId: 'claude-code', acpSessionId: '' },
      { id: 'theirs', agentId: 'codex', acpSessionId: 't-1' },
    ]
    expect(t.guests.usageKeys(LABMATE.id, records)).toEqual([
      { agentId: 'claude-code', agentSessionId: 'm-2' },
      { agentId: 'codex', agentSessionId: 'm-1' },
      { agentId: 'claude-code', agentSessionId: 's-1' },
    ])
    expect(t.guests.usageKeys(OTHER.id, records)).toEqual([
      { agentId: 'codex', agentSessionId: 't-1' },
    ])
  })
})

describe('Huli: what a guest may not change of the computer', () => {
  it('refuses a guest every change to the model providers, and keeps the reads it picks from', async () => {
    const t = await setup()
    for (const method of [
      'providers.create',
      'providers.update',
      'providers.setKey',
      'providers.clearKey',
      'providers.remove',
      'providers.test',
      'providers.refreshBalance',
      'providers.syncModels',
      'providers.applyModelSync',
      'providers.discover',
      'providers.import',
      'agentProviders.setSelected',
      'agentProviders.updateBinding',
      'agentProviders.disconnect',
      'agentProviders.setDefault',
      'agentProviders.discover',
      'agentProviders.import',
    ]) {
      expect(t.guests.refuses(guestPhone, method, { providerId: 'p' }), method).toBe(true)
      expect(t.guests.refuses(ownerPhone, method, { providerId: 'p' }), method).toBe(false)
    }
    for (const method of [
      'providers.list',
      'providers.get',
      'providers.presets',
      'agentProviders.listAll',
      'agentProviders.get',
    ]) {
      expect(t.guests.refuses(guestPhone, method, {}), method).toBe(false)
    }
  })

  it('gives a guest the providers and profiles without any of their key material', async () => {
    const t = await setup()
    const provider = {
      id: 'p',
      name: 'Proxy',
      headers: { 'X-Token': 'secret' },
      key: { set: true, last4: 'abcd' },
      models: [{ id: 'm' }],
    } as unknown as ModelProvider
    const shown = { ...provider, headers: {}, key: { set: true, last4: null } }
    expect(t.guests.viewResult('providers.list', [provider], guestPhone)).toEqual([shown])
    expect(t.guests.viewResult('providers.get', provider, guestPhone)).toEqual(shown)
    expect(t.guests.viewResult('providers.list', [provider], ownerPhone)).toEqual([provider])
    const status = {
      id: 'claude-code',
      account: null,
      limits: [],
      profiles: {
        defaultId: 'x',
        items: [{ id: 'x', name: 'X', baseUrl: 'https://x', keyEnd: 'wxyz' }],
      },
    } as unknown as AgentStatus
    expect(guestAgentStatus(status).profiles?.items[0]?.keyEnd).toBeNull()
    expect(guestAgentStatus(status).profiles?.defaultId).toBe('x')
  })

  it('refuses a guest any change to the sidebar folders, and keeps their list', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    for (const [method, params] of [
      ['folders.create', { name: 'Mine', sessionIds: ['mine'] }],
      ['folders.rename', { folderId: 'f', name: 'x' }],
      ['folders.update', { folderId: 'f', pinned: true }],
      ['folders.delete', { folderId: 'f' }],
      ['folders.reorder', { folderIds: ['f'] }],
      ['folders.move', { sessionIds: ['mine'], folderId: 'f' }],
      ['folders.order', { folderId: 'f', sessionIds: ['mine'] }],
    ] as const) {
      expect(t.guests.refuses(guestPhone, method, params), method).toBe(true)
      expect(t.guests.refuses(ownerPhone, method, params), method).toBe(false)
    }
    expect(t.guests.refuses(guestPhone, 'folders.list', undefined)).toBe(false)
  })

  it('refuses a guest starting a workflow’s task and changing the workflow library', async () => {
    const t = await setup()
    const answer = (value: string) => ({ id: 's', answer: value })
    for (const [method, params] of [
      ['workflows.answerSuggestion', answer('start')],
      ['workflows.answerSuggestion', answer('save')],
      ['workflows.answerSuggestion', {}],
      ['workflows.add', {}],
      ['workflows.save', {}],
      ['workflows.update', { workflowId: 'w' }],
      ['workflows.approve', { workflowId: 'w', hash: 'h' }],
      ['workflows.remove', { workflowId: 'w' }],
      ['workflows.pin', { workflowId: 'w' }],
      ['workflows.setEnabled', { workflowId: 'w', enabled: true }],
      ['workflows.setSettings', {}],
      ['workflows.cancelPlan', { sessionId: 'mine' }],
      ['agents.pinModel', { agentId: 'claude-code', model: 'opus', pinned: true }],
      ['plugins.logs', { pluginId: 'p' }],
      ['plugins.clearLogs', { pluginId: 'p' }],
      ['plugins.pendingProjectAdds', undefined],
      ['plugins.answerProjectAdd', { requestId: 'r', approved: true }],
      ['tasks.start', {}],
      ['tasks.retry', { taskId: 't' }],
      ['tasks.runLocal', { taskId: 't' }],
    ] as const) {
      expect(t.guests.refuses(guestPhone, method, params), method).toBe(true)
    }
    expect(t.guests.refuses(ownerPhone, 'workflows.answerSuggestion', answer('start'))).toBe(false)
    for (const [method, params] of [
      ['workflows.answerSuggestion', answer('decline')],
      ['workflows.answerSuggestion', answer('another')],
      ['workflows.answerSuggestion', answer('not_save')],
      ['workflows.list', undefined],
      ['workflows.read', { workflowId: 'w' }],
    ] as const) {
      expect(t.guests.refuses(guestPhone, method, params), method).toBe(false)
    }
  })
})

describe('Huli: a session the owner shares with a guest', () => {
  const content = [{ type: 'text', text: 'hi' }]

  it('reaches what was started from it, not its side chats, and lasts a restart', async () => {
    const t = await setup()
    expect(t.guests.share('owners', LABMATE, 'view')).toBe(true)
    expect(t.guests.share('owners', LABMATE, 'view')).toBe(false)
    const levels = (guests: GuestSessions) =>
      ['owners', 'child', 'aside', 'private'].map((id) => guests.accessOf(LABMATE, id))
    expect(levels(t.guests)).toEqual(['view', 'view', null, null])
    expect(t.guests.accessOf(OTHER, 'owners')).toBeNull()
    expect(t.guests.reach('owners', ['owners', 'child', 'aside', 'mine'])).toEqual([
      'owners',
      'child',
    ])
    // Sharing makes nobody its starter: it stays the owner's.
    expect(t.guests.guestOf('owners')).toBeNull()
    expect(t.told).toEqual([])
    await t.guests.flush()
    const again = await setup(t.dir)
    expect(levels(again.guests)).toEqual(['view', 'view', null, null])
    expect(again.guests.sharedWith(LABMATE.id)).toEqual(['owners'])
  })

  it('lets a guest read, and send only when it may, and refuses all else by default', async () => {
    const t = await setup()
    t.guests.share('owners', LABMATE, 'view')
    t.guests.share('owners', OTHER, 'send')
    const allowed = (device: PortDevice, method: string, params: object = {}) =>
      !t.guests.refuses(device, method, { sessionId: 'owners', ...params })
    for (const method of ['sessions.open', 'sessions.page', 'sessions.watch', 'media.authorize']) {
      expect(allowed(guestPhone, method), method).toBe(true)
      expect(allowed(otherPhone, method), method).toBe(true)
    }
    for (const [method, params] of [
      ['sessions.prompt', { content }],
      ['sessions.send', { content }],
      ['sessions.queue', { content }],
      ['sessions.interruptSteer', { entryId: 'e' }],
      ['sessions.cancel', {}],
      ['sessions.retry', {}],
      ['sessions.retryEmpty', {}],
      ['sessions.resumeQueue', {}],
      ['sessions.stall', { action: 'wait' }],
      ['permissions.respond', { requestId: 'question', answers: [] }],
    ] as const) {
      expect(allowed(guestPhone, method, params), method).toBe(false)
      expect(allowed(otherPhone, method, params), method).toBe(true)
    }
    for (const [method, params] of [
      ['permissions.respond', { requestId: 'tool', optionId: 'allow' }],
      ['permissions.respondAll', { requestIds: ['question'], decision: 'allow' }],
      ['sessions.retry', { switchAgent: { agentId: 'codex' } }],
      ['sessions.retry', { startOver: true }],
      ['sessions.setConfigOption', { optionId: 'mode', value: 'bypass' }],
      ['sessions.isolationAccess', {}],
      ['sessions.fork', {}],
      ['sessions.archive', {}],
      ['sessions.delete', {}],
      ['sessions.runCommand', { command: 'ls' }],
      ['sessions.somethingAddedLater', {}],
      ['sessions.share', { guestId: OTHER.id, access: 'send' }],
      ['decisions.answer', {}],
      ['terminals.revokeAccess', {}],
      ['sessions.create', { parentId: 'owners' }],
      ['sessions.queue', { content, commentBatch: {} }],
      ['sessions.prompt', { content, unarchive: true }],
      ['sessions.send', { content, unarchive: true }],
      ['sessions.goalAction', { action: 'pause' }],
      ['sessions.planContinue', {}],
      ...(['terminal', 'page', 'device', 'session', 'plugin'] as const).map(
        (kind) =>
          ['sessions.prompt', { content: [...content, { type: 'ref', ref: { kind } }] }] as const,
      ),
      ['sessions.send', { content: [...content, { type: 'ref', ref: { kind: 'terminal' } }] }],
    ] as const) {
      expect(allowed(otherPhone, method, params), method).toBe(false)
    }
    // Both named sessions have to allow it.
    expect(
      t.guests.refuses(otherPhone, 'sessions.stats', { sessionIds: ['owners', 'private'] }),
    ).toBe(true)
  })

  it('lets a guest the owner lets approve answer a request once, and nothing that lasts', async () => {
    const t = await setup()
    t.guests.share('owners', LABMATE, 'send')
    expect(t.guests.share('owners', LABMATE, 'approve')).toBe(true)
    const allowed = (method: string, params: object) =>
      !t.guests.refuses(guestPhone, method, { sessionId: 'owners', ...params })
    expect(allowed('sessions.prompt', { content })).toBe(true)
    expect(allowed('permissions.respond', { requestId: 'question', answers: [] })).toBe(true)
    expect(allowed('permissions.respond', { requestId: 'tool', optionId: 'allow' })).toBe(true)
    expect(allowed('permissions.respondAll', { requestIds: ['tool'], decision: 'allow' })).toBe(
      true,
    )
    for (const params of [
      { requestId: 'tool', optionId: 'always' },
      { requestId: 'tool', values: {} },
      { requestId: 'plan', optionId: 'allow' },
      { optionId: 'allow' },
    ]) {
      expect(allowed('permissions.respond', params), JSON.stringify(params)).toBe(false)
    }
    for (const method of ['sessions.setConfigOption', 'sessions.archive', 'sessions.fork']) {
      expect(allowed(method, {}), method).toBe(false)
    }
    // A guest held to a folder or to watching gets no more than that.
    const folder = { kind: 'folder', path: 'C:\\lab', environment: 'vm' } as unknown as GuestLimit
    expect(t.guests.accessOf({ ...LABMATE, limit: folder }, 'owners')).toBe('send')
    expect(t.guests.accessOf({ ...LABMATE, limit: { kind: 'watch' } }, 'owners')).toBe('view')

    const event = { type: 'session.summary', summary: summary('owners') } as HostEvent
    expect(t.guests.viewEvent(event, guestPhone)).toMatchObject({
      summary: { shared: 'send', sharedApproves: true },
    })
    expect(t.guests.viewEvent(event, ownerPhone)).toMatchObject({
      summary: { sharedWith: [{ ...LABMATE, access: 'approve' }] },
    })
    // The file keeps it as sending with a mark, so a version from before it reads that much.
    await t.guests.flush()
    const file = path.join(t.dir, 'state', 'guest-sessions.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      shares: { owners: { [LABMATE.id]: { name: 'labmate', access: 'send', approves: true } } },
    })
    const again = await setup(t.dir)
    expect(again.guests.accessOf(LABMATE, 'child')).toBe('approve')
    expect(again.guests.share('owners', LABMATE, 'send')).toBe(true)
    expect(again.guests.accessOf(LABMATE, 'owners')).toBe('send')
  })

  it('shows the guest the session without the owner’s arrangement of it', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    t.guests.share('owners', LABMATE, 'send')
    const owners = {
      id: 'owners',
      pinnedAt: 5,
      attention: 'unread',
      manualUnread: true,
      muted: true,
      snooze: {},
      seen: {},
    } as unknown as SessionSummary
    const all = [owners, summary('child'), summary('mine'), summary('private')]
    const forGuest = t.guests.viewResult('sessions.list', all, guestPhone)
    expect(forGuest).toEqual([
      { id: 'owners', pinnedAt: null, attention: 'none', shared: 'send' },
      { id: 'child', pinnedAt: null, shared: 'send' },
      { id: 'mine' },
    ])
    const forOwner = t.guests.viewResult('sessions.list', all, ownerPhone) as SessionSummary[]
    expect(forOwner[0]).toEqual({ ...owners, sharedWith: [{ ...LABMATE, access: 'send' }] })
    expect(forOwner[1]!.sharedWith).toBeUndefined()
    const family = { summary: owners, related: [summary('child'), summary('private')] }
    const read = t.guests.viewResult('sessions.summary', family, guestPhone) as typeof family
    expect(read.summary.shared).toBe('send')
    expect(read.related.map((s) => s.id)).toEqual(['child'])

    const hears = (event: object) => t.guests.viewEvent(event as HostEvent, guestPhone) !== null
    const batch = { sessionId: 'owners', seq: 1, patches: [] }
    expect(hears({ type: 'session.patches', batch })).toBe(true)
    expect(hears({ type: 'session.side', summary: owners })).toBe(false)
    expect(hears({ type: 'browser.tabs', sessionId: 'owners', tabs: [] })).toBe(false)
    expect(hears({ type: 'reminder.changed', reminder: { sessionId: 'owners' } })).toBe(false)
    expect(hears({ type: 'reminder.changed', reminder: { sessionId: 'mine' } })).toBe(true)
  })

  it('counts for a guest what waits on that guest, and leaves the rest to the owner', async () => {
    const t = await setup()
    const waiting = {
      id: 'owners',
      status: 'awaiting_permission',
      attention: 'permission',
      permissionCount: 3,
      folderAsk: 'C:\\lab',
    } as unknown as SessionSummary
    const seen = () =>
      (t.guests.viewResult('sessions.list', [waiting], guestPhone) as SessionSummary[])[0]!
    t.guests.share('owners', LABMATE, 'view')
    expect(seen()).toMatchObject({ permissionCount: 0, attention: 'none' })
    expect(waitsOnOwner(seen())).toBe(true)
    expect(seen().folderAsk).toBeUndefined()
    t.guests.share('owners', LABMATE, 'send')
    expect(seen()).toMatchObject({ permissionCount: 1, attention: 'permission' })
    expect(waitsOnOwner(seen())).toBe(false)
    t.guests.share('owners', LABMATE, 'approve')
    expect(seen()).toMatchObject({ permissionCount: 2, attention: 'permission' })
    const [owner] = t.guests.viewResult('sessions.list', [waiting], ownerPhone) as SessionSummary[]
    expect(owner).toMatchObject({ permissionCount: 3, attention: 'permission' })
    expect(waitsOnOwner(owner!)).toBe(false)
  })

  it('keeps a turn a guest set off to what is shared, also once that is taken back', async () => {
    const t = await setup()
    expect(t.guests.apart('owners', 'private')).toBe(false)
    t.guests.share('owners', LABMATE, 'send')
    expect(t.guests.apart('owners', 'child')).toBe(false)
    expect(t.guests.apart('child', 'owners')).toBe(false)
    expect(t.guests.apart('owners', 'private')).toBe(true)
    expect(t.guests.apart('private', 'owners')).toBe(false)
    t.guests.share('owners', LABMATE, null)
    expect(t.guests.apart('child', 'private')).toBe(true)
  })

  it('tells a guest of a share taken back, and nothing more of the session', async () => {
    const t = await setup()
    t.guests.share('owners', LABMATE, 'send')
    t.guests.share('owners', LABMATE, null)
    expect(t.guests.refuses(guestPhone, 'sessions.open', { sessionId: 'owners' })).toBe(true)
    const removed: HostEvent = { type: 'session.removed', sessionId: 'owners' }
    expect(t.guests.viewEvent(removed, guestPhone)).toBe(removed)
    expect(t.guests.viewEvent(removed, otherPhone)).toBeNull()
    const update: HostEvent = { type: 'session.summary', summary: summary('owners') }
    expect(t.guests.viewEvent(update, guestPhone)).toBeNull()
    const delta: SessionListDelta = {
      revision: 3,
      full: false,
      changed: [summary('owners'), summary('child'), summary('private')],
      removed: [],
    }
    expect(t.guests.viewResult('sessions.list', delta, guestPhone)).toMatchObject({
      changed: [],
      removed: ['owners', 'child'],
    })
    expect(t.guests.viewResult('sessions.list', delta, otherPhone)).toMatchObject({ removed: [] })
  })

  it('checks an artifact or a workflow card by the session it is of', async () => {
    const t = await setup()
    t.guests.mark('mine', LABMATE)
    t.guests.share('owners', LABMATE, 'send')
    const refused = (method: string, params: object, device = guestPhone) =>
      Promise.resolve(t.guests.refusesHeld(device, method, params))
    expect(await refused('artifacts.read', { id: 'a1' })).toBe(false)
    expect(await refused('artifacts.rename', { id: 'a1', title: 'x' })).toBe(true)
    expect(await refused('artifacts.runtime', { artifactId: 'a1' })).toBe(true)
    expect(await refused('artifacts.rename', { id: 'a2', title: 'x' })).toBe(false)
    expect(await refused('artifacts.read', { id: 'a3' })).toBe(true)
    expect(await refused('artifacts.read', { id: 'a1' }, otherPhone)).toBe(true)
    expect(await refused('workflows.suggestionFile', { id: 'card' })).toBe(false)
    expect(await refused('workflows.answerSuggestion', { id: 'card', answer: 'decline' })).toBe(
      true,
    )
    expect(t.guests.refusesHeld(ownerPhone, 'artifacts.rename', { id: 'a1' })).toBeNull()
  })
})

describe('Huli: a session a guest started, as the owner shares it', () => {
  it('is its creator’s whole until the owner leaves it less, side chats and all', async () => {
    const t = await setup()
    t.guests.mark('owners', LABMATE)
    const levels = () => ['owners', 'child', 'aside'].map((id) => t.guests.accessOf(LABMATE, id))
    expect(levels()).toEqual(['own', 'own', 'own'])
    expect(t.guests.owns(LABMATE, 'aside')).toBe(true)

    expect(t.guests.share('owners', LABMATE, 'send')).toBe(true)
    expect(levels()).toEqual(['send', 'send', 'send'])
    expect(t.guests.owns(LABMATE, 'aside')).toBe(false)
    // Its terminals and notifications go by what the remote host was told.
    expect(t.told.at(-1)).toEqual({})
    const refused = (method: string, params: object = {}) =>
      t.guests.refuses(guestPhone, method, { sessionId: 'owners', ...params })
    expect(refused('sessions.prompt', { content: [{ type: 'text', text: 'hi' }] })).toBe(false)
    expect(refused('permissions.respond', { requestId: 'tool', optionId: 'allow' })).toBe(true)
    expect(refused('sessions.setConfigOption', { optionId: 'mode', value: 'x' })).toBe(true)
    expect(refused('sessions.archive')).toBe(true)
    expect(t.guests.apart('owners', 'mine')).toBe(true)

    // Taken back whole, its devices hear it went, also one that was away.
    expect(t.guests.share('owners', LABMATE, null)).toBe(true)
    expect(t.guests.share('owners', LABMATE, null)).toBe(false)
    expect(levels()).toEqual([null, null, null])
    const removed: HostEvent = { type: 'session.removed', sessionId: 'owners' }
    expect(t.guests.viewEvent(removed, guestPhone)).toBe(removed)
    const patches = { type: 'session.patches', batch: { sessionId: 'aside', seq: 1, patches: [] } }
    expect(t.guests.viewEvent(patches as unknown as HostEvent, guestPhone)).toBeNull()
    const delta = { revision: 2, full: false, changed: [summary('owners')], removed: [] }
    expect(t.guests.viewResult('sessions.list', delta, guestPhone)).toMatchObject({
      changed: [],
      removed: ['owners'],
    })
    const seen = () =>
      (t.guests.viewResult('sessions.list', [summary('owners')], null) as object[])[0]
    expect(seen()).toEqual({ id: 'owners', guest: { ...LABMATE, access: 'none' } })

    // It lasts a restart, and is told again once who started what is known.
    await t.guests.flush()
    const again = await setup(t.dir)
    expect(again.guests.accessOf(LABMATE, 'aside')).toBeNull()

    expect(t.guests.give('owners', LABMATE)).toBe(true)
    expect(t.guests.give('owners', LABMATE)).toBe(false)
    expect(levels()).toEqual(['own', 'own', 'own'])
    expect(t.told.at(-1)).toEqual({ owners: LABMATE.id })
    expect(seen()).toEqual({ id: 'owners', guest: LABMATE })
  })

  it('is shared with another guest, not its side chats, and stays its creator’s', async () => {
    const t = await setup()
    t.guests.mark('owners', LABMATE)
    expect(t.guests.share('owners', OTHER, 'send')).toBe(true)
    const levels = (guest: typeof OTHER) =>
      ['owners', 'child', 'aside'].map((id) => t.guests.accessOf(guest, id))
    expect(levels(OTHER)).toEqual(['send', 'send', null])
    expect(levels(LABMATE)).toEqual(['own', 'own', 'own'])
    expect(t.guests.isShared(otherPhone, 'owners')).toBe(true)
    expect(t.guests.isShared(guestPhone, 'owners')).toBe(false)
    expect(t.told.at(-1)).toEqual({ owners: LABMATE.id })
    const list = (device: PortDevice | null) =>
      t.guests.viewResult('sessions.list', [summary('owners')], device)
    expect(list(otherPhone)).toEqual([{ id: 'owners', pinnedAt: null, shared: 'send' }])
    expect(list(guestPhone)).toEqual([{ id: 'owners' }])
    expect(list(null)).toEqual([
      { id: 'owners', guest: LABMATE, sharedWith: [{ ...OTHER, access: 'send' }] },
    ])
    // Its creator is no guest it is shared with, whom a removal takes shares back from.
    t.guests.share('owners', LABMATE, 'view')
    expect(t.guests.sharedWith(LABMATE.id)).toEqual([])
    expect(t.guests.sharesOf('owners').map(({ id }) => id)).toEqual([OTHER.id])
  })

  it('goes to another guest with all that was started from it, held as it was', async () => {
    const t = await setup()
    const limit: GuestLimit = {
      kind: 'folder',
      path: path.resolve('/lab/paper'),
      environment: `cage-${'a'.repeat(24)}`,
    }
    t.guests.mark('owners', { ...LABMATE, limit })
    t.guests.mark('aside', { ...LABMATE, limit })
    t.guests.mark('mine', LABMATE)
    t.guests.share('owners', LABMATE, 'view')
    t.guests.share('owners', OTHER, 'view')
    expect(t.guests.give('owners', OTHER)).toBe(true)
    for (const id of ['owners', 'child', 'aside']) {
      expect(t.guests.accessOf(OTHER, id), id).toBe('own')
      expect(t.guests.accessOf(LABMATE, id), id).toBeNull()
      expect(t.guests.heldTo(id), id).toEqual(limit)
    }
    expect(t.guests.accessOf(LABMATE, 'mine')).toBe('own')
    expect(t.guests.give('private', OTHER)).toBe(false)
    await t.guests.flush()
    const again = await setup(t.dir)
    expect(again.guests.accessOf(OTHER, 'aside')).toBe('own')
    expect(again.guests.heldTo('owners')).toEqual(limit)
  })
})

describe('Huli: a guest held to one folder, or to watching', () => {
  const VM = `cage-${'a'.repeat(24)}`
  const PATH = path.resolve('/lab/paper')
  const limit: GuestLimit = { kind: 'folder', path: PATH, environment: VM }
  const held: PortDevice = { ...guestPhone, guest: { ...LABMATE, limit } }
  const watching: PortDevice = { ...guestPhone, guest: { ...LABMATE, limit: { kind: 'watch' } } }
  const content = [{ type: 'text', text: 'hi' }]

  it('holds a session for good to what its guest was held to when it began', async () => {
    const t = await setup()
    t.guests.mark('mine', held.guest!)
    // The guest got a new name, and everything: this session stays where it is.
    t.guests.mark('mine', { ...LABMATE, name: 'renamed' })
    expect(t.guests.heldTo('mine')).toEqual(limit)
    expect(t.guests.heldTo('started')).toEqual(limit)
    expect(t.guests.heldTo('owners')).toBeNull()
    await t.guests.flush()
    const again = await setup(t.dir)
    expect(again.guests.heldTo('sub')).toEqual(limit)
    // The owner's list names the guest, and not what it is held to.
    const [listed] = again.guests.viewResult('sessions.list', [summary('mine')], null) as object[]
    expect(listed).toEqual({ id: 'mine', guest: { id: LABMATE.id, name: 'renamed' } })
  })

  it('lets it work in the sessions of its folder and VM, and only read its earlier ones', async () => {
    const t = await setup()
    t.guests.mark('mine', held.guest!)
    t.guests.mark('private', LABMATE)
    const other: GuestLimit = { ...limit, environment: `cage-${'b'.repeat(24)}` }
    const access = (as: GuestLimit | undefined, id: string) =>
      t.guests.accessOf({ ...LABMATE, ...(as ? { limit: as } : {}) }, id)
    expect([access(limit, 'mine'), access(limit, 'private')]).toEqual(['own', 'view'])
    expect(access(other, 'mine')).toBe('view')
    expect(access({ kind: 'watch' }, 'mine')).toBe('view')
    expect(access(undefined, 'mine')).toBe('own')
    // What the owner shared to send in, one who only watches reads.
    t.guests.share('owners', LABMATE, 'send')
    expect([access(limit, 'owners'), access({ kind: 'watch' }, 'owners')]).toEqual(['send', 'view'])
    const prompts = (device: PortDevice, sessionId: string) =>
      !t.guests.refuses(device, 'sessions.prompt', { sessionId, content })
    expect(['mine', 'private', 'owners'].map((id) => prompts(held, id))).toEqual([
      true,
      false,
      true,
    ])
    expect(['mine', 'private', 'owners'].map((id) => prompts(watching, id))).toEqual([
      false,
      false,
      false,
    ])
    expect(t.guests.refuses(held, 'sessions.fork', { sessionId: 'mine' })).toBe(true)
    expect(t.guests.refuses(held, 'git.status', { projectPath: PATH })).toBe(true)
    expect(t.guests.refuses(held, 'files.list', { projectPath: PATH })).toBe(false)
    expect(t.guests.refuses(held, 'files.list', { projectPath: path.dirname(PATH) })).toBe(true)
    expect(t.guests.refuses(watching, 'sessions.list', {})).toBe(false)
    expect(await t.guests.refusesHeld(held, 'artifacts.read', { id: 'a2' })).toBe(false)
    // `private` is one of its earlier sessions, which it reads.
    expect(await t.guests.refusesHeld(held, 'artifacts.read', { id: 'a3' })).toBe(false)
    expect(await t.guests.refusesHeld(held, 'artifacts.rename', { id: 'a3' })).toBe(true)
    // An artifact of no session is a file of some project.
    expect(await t.guests.refusesHeld(held, 'artifacts.read', { id: 'loose' })).toBe(true)
  })

  it('shows it its own agent, VM and folder, and nothing else of the computer', async () => {
    const t = await setup()
    const status = (id: string) =>
      ({
        id,
        name: id,
        launchCommand: 'C:\\Users\\owner\\claude.exe',
        account: { email: 'owner@example.com', plan: 'Max' },
        limits: [{ id: 'five-hour' }],
        isolationPlans: [{ key: VM }, { key: 'cage-other' }],
        hidden: false,
        capabilities: {},
      }) as unknown as AgentStatus
    const agents = [status('claude-code'), status(ISOLATION_AGENT_ID)]
    const seen = t.guests.viewResult('agents.list', agents, held) as AgentStatus[]
    expect(seen.map((each) => [each.id, each.hidden, each.isolationPlans])).toEqual([
      ['claude-code', true, undefined],
      [ISOLATION_AGENT_ID, false, [{ key: VM }]],
    ])
    expect(JSON.stringify(seen)).not.toMatch(/owner|five-hour|cage-other/)
    const watched = t.guests.viewResult('agents.list', agents, watching) as AgentStatus[]
    expect(watched.every((each) => each.hidden && !each.isolationPlans)).toBe(true)

    const options = {
      agentId: ISOLATION_AGENT_ID,
      config: [
        {
          id: 'cage-environment',
          type: 'select',
          value: 'cage-other',
          choices: [
            { value: 'cage-other', name: 'Mine' },
            { value: VM, name: 'Guests' },
          ],
        },
      ],
      remembered: { 'cage-environment': 'cage-other' },
      defaults: { 'C:\\secret': {} },
    } as unknown as AgentOptions
    expect(limitedOptions(options, limit)).toEqual({
      agentId: ISOLATION_AGENT_ID,
      config: [
        {
          id: 'cage-environment',
          type: 'select',
          value: VM,
          choices: [{ value: VM, name: 'Guests' }],
        },
      ],
      remembered: { 'cage-environment': VM },
    })
    expect(limitedOptions({ ...options, agentId: 'claude-code' }, limit)).toBeNull()
    expect(limitedOptions(options, { kind: 'watch' })).toBeNull()

    const mine = { path: PATH, name: 'paper', missing: false, lastOpenedAt: 5 }
    const projects = [
      { ...mine, folders: ['C:\\secret'], suggestedFolders: [{ path: 'C:\\secret', name: 's' }] },
      { path: '/other' },
    ]
    expect(t.guests.viewResult('projects.list', projects, held)).toEqual([mine])
    expect(t.guests.viewResult('projects.list', projects, watching)).toEqual([])
    // A folder that is no project of the owner's is still the guest's to start in.
    expect(t.guests.viewResult('projects.list', [{ path: '/other' }], held)).toEqual([
      { ...mine, name: PATH.split(/[\\/]/).at(-1), lastOpenedAt: 0 },
    ])

    const hears = (event: object, device = held) => t.guests.viewEvent(event as HostEvent, device)
    expect(hears({ type: 'files.changed', projectPath: PATH })).not.toBeNull()
    expect(hears({ type: 'files.changed', projectPath: '/other' })).toBeNull()
    expect(hears({ type: 'files.changed', projectPath: PATH }, watching)).toBeNull()
    expect(hears({ type: 'projects.changed', projects })).toEqual({
      type: 'projects.changed',
      projects: [mine],
    })
    for (const type of ['ssh.leases', 'providers.changed', 'somethingAddedLater']) {
      expect(hears({ type, leases: [] }), type).toBeNull()
    }
  })

  it('keeps git out of a folder a guest had until the owner lets it back', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'kite-guest-git-')))
    dirs.push(root)
    const folder = path.join(root, 'paper')
    mkdirSync(path.join(folder, 'deep'), { recursive: true })
    symlinkSync(folder, path.join(root, 'link'), 'junction')
    const t = await setup()
    expect(await t.guests.holdsFolder(folder)).toBe(false)
    t.guests.holdFolder(folder)
    for (const each of ['paper', 'paper/deep', 'link', 'link/deep']) {
      expect(await t.guests.holdsFolder(path.join(root, each)), each).toBe(true)
    }
    expect(await t.guests.holdsFolder(root)).toBe(false)
    await t.guests.flush()
    const again = await setup(t.dir)
    expect(again.guests.heldFolders()).toEqual([folder])
    again.guests.releaseFolder(folder)
    expect(await again.guests.holdsFolder(folder)).toBe(false)
  })
})
