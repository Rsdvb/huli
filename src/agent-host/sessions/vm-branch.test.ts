import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { agent, methods } from '@agentclientprotocol/sdk/unstable'
import { afterEach, expect, it, vi } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { ConfigOption } from '@shared/thread'
import { AcpConnection, inProcessTransport } from '../acp/connection'
import type { AgentManager } from '../agents'
import {
  AgentRequestError,
  type AgentConnection,
  type PromptResult,
  type RewindPoint,
  type SessionTarget,
} from '../connection'
import { Diagnostics } from '../diagnostics'
import type { Projects } from '../projects'
import type { ScratchFolders } from '../scratch'
import { SessionManager } from '../sessions'
import { returnedFile, sessionsFile } from '../storage'
import { ThreadStore } from '../threads/store'
import { inThreadWorker } from '../testing/thread-worker'
import type { SessionEvents } from './deps'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const run of cleanup.splice(0)) await run()
})

/** An isolated chat whose VM knows the replies in `known`. */
async function chat(config: ConfigOption[] = [], readConfig = vi.fn()) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kite-vm-branch-'))
  const known = new Set<string>()
  const calls: string[] = []
  const prompts: { sessionId: string; text: string }[] = []
  let target: SessionTarget | undefined
  let count = 0
  /** Whether the VM can be reached and has a record of the chat, and the options set since. */
  const state: { off: boolean; gone: boolean; config: ConfigOption[]; set: string[] } = {
    off: false,
    gone: false,
    config,
    set: [],
  }
  const connection = {
    isClosed: false,
    newSession: async () => {
      state.config = config
      return { sessionId: `new-${++count}`, config }
    },
    resumeSession: async (sessionId: string) => {
      if (state.off) throw new AgentRequestError('agent_error', '隔离虚拟机没有启动', -32602)
      if (state.gone)
        throw new AgentRequestError(
          'agent_error',
          '此目录或隔离环境没有该会话，请新建会话',
          -32002,
          { sessionId },
        )
      return { config: state.config }
    },
    loadSession: async () => ({ config: [] }),
    forkSession: async (id: string, _cwd: string, _options: unknown, point?: unknown) => {
      calls.push(`fork ${id} ${(point as { messageId?: string })?.messageId ?? 'end'}`)
      return { sessionId: `fork-${++count}`, config: [] }
    },
    rewindSession: async (id: string, _cwd: string, point: RewindPoint) => {
      if (point.isFirst) return { sessionId: '' }
      calls.push(`rewind ${id} ${point.previousForkPoint!.messageId}`)
      return { sessionId: `cut-${++count}` }
    },
    isolationHolds: async ({ messageId }: { messageId?: string }) => ({
      holds: messageId ? known.has(messageId) : known.size > 0,
    }),
    setConfigOption: async (_id: string, id: string, value: string) => {
      state.set.push(`${id} ${value}`)
      return (state.config = state.config.map((o) => (o.id === id ? { ...o, value } : o)))
    },
    prompt: async (sessionId: string, blocks: { text?: string }[]): Promise<PromptResult> => {
      const text = blocks.map((b) => b.text ?? '').join('')
      prompts.push({ sessionId, text })
      const id = `msg_${++count}`
      known.add(id)
      target!.apply({
        patches: [
          {
            op: 'entry.add',
            entry: {
              kind: 'agent',
              id: `m:${id}`,
              markdown: `reply ${text.slice(-6)}`,
              attachments: [],
              streaming: false,
            },
          },
        ],
        effects: [],
      })
      return { stopReason: 'end_turn', tokens: null, models: [] }
    },
    cancel: async () => {},
    register: (_id: string, to: SessionTarget) => (target = to),
    unregister: () => {},
    reopen: () => {},
    closeSession: async () => {},
  } as unknown as AgentConnection
  const capabilities = {
    resumeSession: true,
    closeSession: true,
    forkSession: true,
    forkAtMessage: true,
    rewind: true,
    mcpHttp: true,
  }
  const runtime = {
    agentId: ISOLATION_AGENT_ID,
    kettu: true,
    init: { name: '纸鸢虚拟机', version: '0.3.1', capabilities },
    connection,
  }
  const threads = new ThreadStore({
    file: path.join(dir, 'threads.db'),
    createWorker: (data) => inThreadWorker(data),
    log: () => {},
  })
  await threads.ready
  const sessions = new SessionManager({
    platform: 'win32',
    agents: {
      has: () => true,
      name: () => '纸鸢虚拟机',
      isDisabled: () => false,
      assertEnabled: () => {},
      runningConfig: () => null,
      environmentConfig: () => null,
      sessionsChanged: () => {},
      restoreConfig: (_id: string, config: unknown[]) => config,
      offersFullAccess: () => false,
      status: () => ({ capabilities, signIn: 'signed-in' }),
      whileOpening: (_id: string, start: Promise<unknown>) => start,
      runtime: () => runtime,
      ensureReady: async () => runtime,
      authRequired: () => {},
      signedIn: () => {},
      readConfig,
    } as unknown as AgentManager,
    projects: {
      list: () => [],
      find: () => null,
      findPrimary: () => null,
      resolveDirectory: async (folder: string) => folder,
      add: async () => {},
    } as unknown as Projects,
    scratch: { contains: () => false } as unknown as ScratchFolders,
    worktrees: undefined as never,
    mcp: {
      servers: () => [],
      library: async () => [],
      detached: () => {},
      turnEnded: () => {},
      guide: () => '',
    },
    folderDeclared: async () => ({
      servers: [],
      harnessServers: [],
      harnessDigests: [],
      turnsOff: false,
      settings: null,
      notice: null,
    }),
    projectMcp: { load: async () => {}, flush: async () => {}, allowed: () => true } as never,
    file: sessionsFile(dir, () => {}),
    returned: returnedFile(dir, () => {}),
    portOpen: () => true,
    threads,
    reportsDir: path.join(dir, 'reports'),
    diagnostics: new Diagnostics(),
    git: () => null,
    events: new Proxy({}, { get: () => () => {} }) as SessionEvents,
    settings: () => ({ startModes: {}, promptSuggestions: false }) as never,
  })
  cleanup.push(async () => {
    sessions.shutdown()
    await sessions.flush()
    await threads.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  await sessions.load()
  const settled = (id: string) =>
    vi.waitFor(async () => {
      const { session, entries } = await sessions.snapshot(id)
      expect(session.status).toBe('ready')
      return entries
    })
  const { id } = await sessions.create({
    agentId: ISOLATION_AGENT_ID,
    projectPath: dir,
    prompt: [{ type: 'text', text: 'first' }],
  })
  await settled(id)
  const say = async (to: string, text: string) => {
    await sessions.prompt(to, [{ type: 'text', text }])
    return settled(to)
  }
  await say(id, 'second')
  const entries = await say(id, 'third')
  const ids = (kind: string) => entries.filter((e) => e.kind === kind).map((e) => e.id)
  const all = { sessions, id, say, known, calls, prompts, state }
  return { ...all, users: ids('user'), replies: ids('agent') }
}

it('an isolated chat forks and goes back inside its VM', async () => {
  const c = await chat()
  await c.sessions.fork(c.id, c.replies[0])
  await c.sessions.fork(c.id)
  expect(c.calls).toEqual([`fork new-1 ${c.replies[0]!.slice(2)}`, 'fork new-1 end'])
  await c.sessions.rewind(c.id, c.users[2]!, [])
  await c.say(c.id, 'instead')
  expect(c.calls.at(-1)).toBe(`rewind new-1 ${c.replies[1]!.slice(2)}`)
  expect(c.prompts.at(-1)).toMatchObject({ sessionId: expect.stringMatching(/^cut-/) })
  expect(c.prompts.at(-1)!.text).not.toContain('reply second')
})

it('opening the model menu keeps the list of the VM', async () => {
  const listing = (...names: string[]): ConfigOption[] => [
    {
      id: 'model',
      name: '模型',
      category: 'model',
      type: 'select',
      value: 'opus',
      choices: names.map((name) => ({ value: name.split(' ')[0]!.toLowerCase(), name })),
    },
  ]
  const readConfig = vi.fn(async () => listing('Opus（预设）', 'Haiku（预设）'))
  const own = listing('Opus 5.6', 'Fable 5.2')
  const { sessions, id } = await chat(own, readConfig)
  await sessions.refreshModels(id)
  await sessions.refreshAgentModels(ISOLATION_AGENT_ID)
  expect(readConfig).not.toHaveBeenCalled()
  expect((await sessions.snapshot(id)).session.config).toEqual(own)
})

it('a chat the VM has no record of goes on in a new one there, in the VM it was in', async () => {
  const vm = 'cage-' + 'a'.repeat(24)
  const c = await chat([
    {
      id: 'cage-environment',
      name: '纸鸢隔离环境',
      category: 'model_config',
      type: 'select',
      value: 'cage-default',
      choices: ['cage-default', vm].map((value) => ({ value, name: value })),
    },
  ])
  await c.sessions.setConfigOption(c.id, 'cage-environment', vm)
  await c.sessions.close(c.id)
  Object.assign(c.state, { gone: true, set: [] })
  await c.say(c.id, 'again')
  expect(c.prompts.at(-1)!.sessionId).toMatch(/^new-/)
  expect(c.prompts.at(-1)!.sessionId).not.toBe('new-1')
  expect(c.prompts.at(-1)!.text).toContain('reply second')
  expect(c.state.set).toEqual([`cage-environment ${vm}`])
})

it('a message that did not reach the VM waits, and goes with Retry once the VM is connected', async () => {
  const c = await chat()
  await c.sessions.close(c.id)
  c.state.off = true
  const failed = () =>
    vi.waitFor(async () => expect((await c.sessions.snapshot(c.id)).session.status).toBe('failed'))
  await c.sessions.prompt(c.id, [{ type: 'text', text: 'lost' }])
  await failed()
  c.state.off = false
  await c.sessions.isolationTask(c.id, 'p', async () => {})
  await c.sessions.retry(c.id)
  await vi.waitFor(() => expect(c.prompts.at(-1)).toMatchObject({ text: 'lost' }))
})

it('replies the VM does not know are carried over instead, as before', async () => {
  const c = await chat()
  c.known.clear()
  const fork = await c.sessions.fork(c.id, c.replies[0])
  await c.say(fork.id, 'forked')
  expect(c.prompts.at(-1)!.text).toContain('reply first')
  await c.sessions.rewind(c.id, c.users[2]!, [])
  await c.say(c.id, 'instead')
  expect(c.calls).toEqual([])
  expect(c.prompts.at(-1)!.sessionId).toMatch(/^new-/)
  expect(c.prompts.at(-1)!.text).toContain('reply second')
})

it('the connection of an isolated chat offers what the adapter declares', async () => {
  const forks: unknown[] = []
  const app = agent({ name: 'cage-direct' })
    .onRequest(methods.agent.initialize, () => ({
      protocolVersion: 1,
      agentCapabilities: {
        sessionCapabilities: { resume: {}, close: {}, fork: { _meta: { atMessage: true } } },
        _meta: { 'kite/tasks': true },
      },
      agentInfo: { name: 'cage-direct', version: '0.3.1' },
      authMethods: [],
    }))
    .onRequest(methods.agent.session.fork, (ctx) => {
      forks.push(ctx.params)
      return { sessionId: 'copy', configOptions: [] }
    })
    .onRequest(methods.agent.session.close, () => ({}))
  const connection = AcpConnection.connect(inProcessTransport(app), {
    traffic: () => {},
    account: () => {},
    ignored: () => {},
    log: () => {},
    agentId: ISOLATION_AGENT_ID,
  })
  const { capabilities } = await connection.initialize('1.0.0')
  expect(capabilities).toMatchObject({ forkSession: true, forkAtMessage: true, rewind: true })
  expect(connection.stopTask).toBeTypeOf('function')
  const previousForkPoint = { messageId: 'msg_1', text: 'reply', occurrence: 1 }
  const point = { ref: null, text: 'x', occurrence: 1, isFirst: false, previousForkPoint }
  expect(await connection.rewindSession!('s', '/work', point, null)).toEqual({ sessionId: 'copy' })
  expect(forks).toMatchObject([
    { sessionId: 's', _meta: { jetbrains: { air: { fork: { messageId: 'msg_1' } } } } },
  ])
  connection.close()
})

it('a chat started by an isolated one runs in the same VM', async () => {
  const value = `cage-${'a'.repeat(24)}`
  const vm = (id: string, category: ConfigOption['category'], value: string): ConfigOption => ({
    ...{ id, name: id, category, type: 'select', value, choices: [{ value, name: value }] },
  })
  const { sessions, id } = await chat([
    vm('model', 'model', 'opus'),
    vm('cage-environment', 'model_config', value),
  ])
  expect(sessions.carriedOptions(id, ISOLATION_AGENT_ID)).toEqual({
    model: 'opus',
    'cage-environment': value,
  })
  expect(sessions.carriedOptions(id, 'codex')).not.toHaveProperty('cage-environment')
  // A chat without a choice has none to hand on.
  const draft = await chat([vm('cage-environment', 'model_config', 'cage-default')])
  expect(draft.sessions.carriedOptions(draft.id, ISOLATION_AGENT_ID)).toEqual({})
})
