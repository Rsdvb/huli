// Huli: a session its computer's owner shared with this guest, whole on its page: what the owner's
// computer would refuse has no button, and what the guest may do keeps its own.

import { cleanup, render, screen } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '@shared/agent-host'
import type { AgentId, ThreadEntry } from '@shared/thread'
import { TooltipProvider } from '@renderer/components/ui/tooltip'
import { SessionView } from '@renderer/features/session/session-view'
import { applyLanguage } from '@renderer/lib/i18n'
import { useAgentsStore } from '@renderer/stores/agents'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useThreadsStore } from '@renderer/stores/threads'
import { mountGuard, seedStores, settle } from './fixtures'

MotionGlobalConfig.skipAnimations = true

const SESSION = 'shared-one'
const AGENT = 'claude-code' as AgentId
const PROJECT = '/Users/me/code/app'
const NOW = 1_770_000_000_000

const { kettu } = window
let guard: ReturnType<typeof mountGuard>
let request: ReturnType<typeof vi.fn>

const entries: ThreadEntry[] = [
  { kind: 'user', id: 'u1', at: NOW, content: [{ type: 'text', text: 'First question' }] },
  { kind: 'agent', id: 'a1', at: NOW, markdown: 'First reply', streaming: false, attachments: [] },
  { kind: 'turn_end', id: 'e1', stopReason: 'end_turn', durationMs: 1_500 },
  { kind: 'user', id: 'u2', at: NOW, content: [{ type: 'text', text: 'Second question' }] },
  { kind: 'notice', id: 'n1', severity: 'error', title: 'It stopped', cause: 'turn_failed' },
] as ThreadEntry[]

async function open(marks: Partial<SessionSummary>): Promise<void> {
  const base = useSessionsStore.getState().byId['running']!
  const common = { id: SESSION, agentId: AGENT, projectPath: PROJECT, title: 'Shared one' }
  const summary = {
    ...base,
    ...common,
    status: 'ready',
    attention: 'none',
    permissionCount: 0,
    origin: 'user',
    parentId: null,
    ...marks,
  } as SessionSummary
  useSessionsStore.setState((s) => ({ byId: { ...s.byId, [SESSION]: summary } }))
  const session = {
    ...common,
    status: 'ready',
    origin: 'user',
    parentId: null,
    commands: [],
    config: [],
    usage: null,
    error: null,
    queue: [],
    queuePaused: false,
    turnStartedAt: null,
    turnStartUsed: null,
    createdAt: NOW,
    updatedAt: NOW,
    subagent: null,
    routine: null,
  }
  const replica = {
    status: 'ready',
    error: null,
    older: null,
    loadingOlder: false,
    olderFailure: null,
    gap: null,
    plan: null,
    state: {
      order: entries.map(({ id }) => id),
      byId: Object.fromEntries(entries.map((entry) => [entry.id, entry])),
      session,
    },
  }
  useThreadsStore.setState({ replicas: { [SESSION]: replica } as never })
  render(
    <TooltipProvider>
      <SessionView sessionId={SESSION} />
    </TooltipProvider>,
    guard.rootOptions,
  )
  await settle()
  guard.expectNoCrash('The session')
  expect(screen.getByText('First reply')).toBeTruthy()
}

const has = (name: string) => screen.queryAllByRole('button', { name, hidden: true }).length > 0
const asked = () => request.mock.calls.map(([method]) => method as string)

beforeEach(async () => {
  applyLanguage('en')
  request = vi.fn(() => new Promise(() => {}))
  Object.defineProperty(window, 'kettu', {
    configurable: true,
    value: new Proxy(kettu, {
      get: (known, key) =>
        key === 'agents'
          ? { ...Reflect.get(known, key), request, onEvent: () => () => {} }
          : Reflect.get(known, key),
    }),
  })
  seedStores()
  // Any of its replies can be forked from, as a copy of the thread up to it.
  useAgentsStore.setState((s) => {
    const agent = s.byId[AGENT]!
    const capabilities = { ...agent.capabilities, forkSession: false }
    return { byId: { ...s.byId, [AGENT]: { ...agent, capabilities } as typeof agent } }
  })
  await settle()
  guard = mountGuard()
})

afterEach(() => {
  cleanup()
  guard.restore()
  useThreadsStore.setState({ replicas: {} })
  Object.defineProperty(window, 'kettu', { value: kettu, configurable: true })
})

describe('Huli: the page of a session shared with this guest', () => {
  it('offers the owner all of it', async () => {
    await open({})
    expect(has('Edit from here')).toBe(true)
    expect(has('Fork from here')).toBe(true)
    expect(has('Side chat')).toBe(true)
    expect(has('Retry')).toBe(true)
    expect(asked()).toContain('sessions.sides')
  })

  it('offers a guest that may send only what its owner’s computer takes', async () => {
    await open({ shared: 'send' })
    expect(has('Copy reply')).toBe(true)
    expect(has('Retry')).toBe(true)
    expect(has('Edit from here')).toBe(false)
    expect(has('Fork from here')).toBe(false)
    expect(has('Side chat')).toBe(false)
    expect(asked()).not.toContain('sessions.sides')
    expect(asked()).not.toContain('browser.tabs')
  })

  it('offers a guest that may only read nothing to go on with', async () => {
    await open({ shared: 'view' })
    expect(has('Copy reply')).toBe(true)
    for (const name of ['Retry', 'Edit from here', 'Fork from here']) expect(has(name)).toBe(false)
  })
})
