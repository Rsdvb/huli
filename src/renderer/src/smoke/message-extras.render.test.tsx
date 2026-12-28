// Under the messages of a thread: asking other agents the same, and reading a reply aloud.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentId, ThreadEntry, UserContent } from '@shared/thread'
import { TooltipProvider } from '@renderer/components/ui/tooltip'
import { askAnother } from '@renderer/features/session/entries/also-ask-start'
import { UserActions } from '@renderer/features/session/entries/message-actions'
import { toggleReadAloud, useReadAloud } from '@renderer/features/session/read-aloud'
import { applyLanguage } from '@renderer/lib/i18n'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useThreadsStore } from '@renderer/stores/threads'
import { openSession } from '@renderer/stores/view'
import { seedStores, settle } from './fixtures'

MotionGlobalConfig.skipAnimations = true

const SESSION = 'finished'
const CONTENT: UserContent[] = [{ type: 'text', text: 'Fix the login' }]

const { kettu } = window
let calls: { method: string; params: Record<string, unknown> }[]
let created: number
const provided: string[] = []

/** happy-dom has no voices. */
function provide(key: string, value: unknown): void {
  provided.push(key)
  Object.defineProperty(window, key, { value, configurable: true })
}

beforeEach(async () => {
  applyLanguage('en')
  calls = []
  created = 0
  const request = (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params })
    if (method === 'sessions.copyMessage') return Promise.resolve({ content: CONTENT })
    if (method !== 'sessions.create') return new Promise(() => {})
    const source = useSessionsStore.getState().byId[SESSION]!
    return Promise.resolve({ ...source, id: `new-${++created}`, agentId: params.agentId })
  }
  Object.defineProperty(window, 'kettu', {
    configurable: true,
    value: new Proxy(kettu, {
      get: (known, key) => (key === 'agents' ? { request } : Reflect.get(known, key)),
    }),
  })
  seedStores()
  await settle()
  const entries: ThreadEntry[] = [
    { kind: 'user', id: 'u1', content: CONTENT },
    {
      kind: 'agent',
      id: 'a1',
      markdown: 'Fixed. See `login.ts`.',
      attachments: [],
      streaming: false,
    },
  ]
  const { projectPath } = useSessionsStore.getState().byId[SESSION]!
  useThreadsStore.setState({
    replicas: {
      [SESSION]: {
        status: 'ready',
        older: null,
        gap: null,
        state: {
          order: entries.map((entry) => entry.id),
          byId: Object.fromEntries(entries.map((entry) => [entry.id, entry])),
          session: {
            id: SESSION,
            agentId: 'codex',
            projectPath,
            status: 'ready',
            origin: 'user',
            parentId: null,
            commands: [],
            config: [],
            queue: [],
          },
        },
      },
    } as never,
  })
  act(() => openSession(SESSION, projectPath))
  await settle()
  calls = []
})

afterEach(() => {
  cleanup()
  useThreadsStore.setState({ replicas: {} })
  for (const key of provided.splice(0)) Reflect.deleteProperty(window, key)
  Object.defineProperty(window, 'kettu', { value: kettu, configurable: true })
})

const message = (first: boolean) =>
  render(
    <TooltipProvider>
      <UserActions sessionId={SESSION} entryId="u1" content={CONTENT} first={first} />
    </TooltipProvider>,
  )

it('asks another agent the same, and is not sent before one is chosen', async () => {
  message(true)
  fireEvent.click(screen.getByRole('button', { name: 'Ask other agents too' }))
  const go = await screen.findByRole<HTMLButtonElement>('button', { name: 'Send' })
  expect(go.disabled).toBe(true)

  const summary = useSessionsStore.getState().byId[SESSION]!
  const ask = { id: 'try', agentId: 'claude-code' as AgentId, values: { model: 'opus' } }
  await act(async () => void (await askAnother(summary, 'u1', ask, 'main')))
  expect(calls.filter((call) => call.method.startsWith('sessions.c'))).toMatchObject([
    { method: 'sessions.copyMessage', params: { sessionId: SESSION, entryId: 'u1' } },
    {
      method: 'sessions.create',
      params: {
        agentId: 'claude-code',
        projectPath: summary.projectPath,
        prompt: CONTENT,
        options: { model: 'opus' },
        worktree: { base: 'main' },
        requestId: 'try',
      },
    },
  ])
  expect(useSessionsStore.getState().byId['new-1']?.agentId).toBe('claude-code')
})

it('is offered on the message a session starts with alone', () => {
  message(false)
  expect(screen.queryByRole('button', { name: 'Ask other agents too' })).toBeNull()
})

it('reads a reply aloud with a voice of this computer, and stops when pressed again', async () => {
  const voice = (name: string, lang: string, localService: boolean) => ({
    name,
    lang,
    localService,
  })
  const spoken: { text: string; voice: { name: string }; onend: () => void }[] = []
  const cancel = vi.fn()
  provide('speechSynthesis', {
    getVoices: () => [voice('Cloud', 'en-US', false), voice('David', 'en-US', true)],
    speak: (piece: (typeof spoken)[number]) => spoken.push(piece),
    cancel,
  })
  provide(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {}
    },
  )

  await toggleReadAloud('r1', SESSION, 'Fixed. See `login.ts`.')
  expect(spoken.map((piece) => [piece.text, piece.voice.name])).toEqual([
    ['Fixed. See login.ts.', 'David'],
  ])
  expect(useReadAloud.getState().key).toBe('r1')
  await toggleReadAloud('r1', SESSION, 'Fixed.')
  expect(useReadAloud.getState().key).toBeNull()
  expect(cancel).toHaveBeenCalled()

  await toggleReadAloud('r2', SESSION, 'One.')
  spoken.at(-1)!.onend()
  expect(useReadAloud.getState().key).toBeNull()
})
