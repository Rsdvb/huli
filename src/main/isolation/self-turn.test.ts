import { expect, onTestFinished, test, vi } from 'vitest'
import {
  contextOf,
  contextRequest,
  guestControl,
  readContext,
} from '../../../tools/isolation/guest-control.mjs'
import { guestCommands } from '../../../tools/isolation/offers.mjs'
import { joinSelf, wake, withNews } from '../../../tools/isolation/self-turn.mjs'
import { boardRequest } from '../../../tools/isolation/task-board.mjs'

type Told = { phase: string; response?: unknown; message?: string }

/** A chat with one ended command the model has not heard of, and a bridge that notes its turns. */
function chat() {
  const told: Told[] = []
  const boards: boolean[] = []
  const prompts: string[] = []
  const state = {
    up: true,
    news: 'h1 · 已结束 · 构建',
    finish: (() => {}) as (value: unknown) => void,
  }
  const s: Record<string, unknown> = {
    id: 's',
  }
  s.hostTasks = {
    due: () => state.news,
    tell: () => {
      const { news } = state
      state.news = ''
      return () => (state.news = news)
    },
    rows: (handing: boolean) => (boards.push(handing), []),
    held: () => [],
  }
  const bridge = {
    sessions: new Map([['s', s]]),
    emit: (m: { method: string; params: Told }) => {
      if (m.method === '_kite/turn') told.push(m.params)
    },
    reachable: async () => state.up,
    dropIdle: () => {},
    prompt: async (_s: unknown, blocks: { text: string }[]) => {
      prompts.push(blocks[0]!.text)
      return new Promise((done, fail) => {
        state.finish = (value) => (value instanceof Error ? fail(value) : done(value))
      })
    },
  }
  onTestFinished(() => clearTimeout(s.waking as never))
  const phases = () => told.map((t) => t.phase)
  return { s, bridge, state, told, boards, prompts, phases }
}

test('an idle chat goes on by itself once, with what ended', async () => {
  const f = chat()
  wake(f.bridge, f.s, 1)
  await vi.waitFor(() => expect(f.prompts).toHaveLength(1))
  expect(f.prompts[0]).toContain('h1 · 已结束 · 构建')
  // The board lets go of the command once the turn began.
  expect(f.phases()).toEqual(['started'])
  expect(f.boards).toEqual([false])
  const response = { stopReason: 'end_turn' }
  f.state.finish(response)
  await vi.waitFor(() => expect(f.phases()).toEqual(['started', 'ended']))
  expect(f.told[1]).toMatchObject({ response })
  expect(f.s.self).toBeUndefined()
  wake(f.bridge, f.s, 1)
  await new Promise((done) => setTimeout(done, 20))
  expect(f.prompts).toHaveLength(1)
})

test('a stopped VM stays stopped, and a closed chat stays quiet', async () => {
  const f = chat()
  f.state.up = false
  wake(f.bridge, f.s, 1)
  await new Promise((done) => setTimeout(done, 20))
  expect(f.s.handing).toBe(false)
  expect(f.boards).toEqual([false])
  f.state.up = true
  f.bridge.sessions.clear()
  wake(f.bridge, f.s, 1)
  await new Promise((done) => setTimeout(done, 20))
  expect(f.told).toEqual([])
  // Nobody was told, so the next command still reports it.
  expect(f.state.news).not.toBe('')
})

test('a running reply hears of it at its next step instead', async () => {
  const f = chat()
  const steer = vi.fn<(blocks: unknown[]) => boolean>(() => false)
  f.s.turn = { cancelled: false, steer }
  wake(f.bridge, f.s, 1)
  await vi.waitFor(() => expect(steer.mock.calls.length).toBeGreaterThan(1))
  expect(f.state.news).not.toBe('')
  steer.mockReturnValue(true)
  await vi.waitFor(() => expect(f.state.news).toBe(''))
  expect(JSON.stringify(steer.mock.lastCall)).toContain('h1')
  expect(f.told).toEqual([])
})

test('a message that crosses such a turn follows it, unless it was stopped', async () => {
  const f = chat()
  for (const cancelled of [false, true]) {
    f.state.news = 'h1 · 已结束'
    f.told.length = 0
    wake(f.bridge, f.s, 1)
    await vi.waitFor(() => expect(f.s.self).toBeDefined())
    const joined = joinSelf(f.bridge, f.s)
    ;(f.s.self as { cancelled: boolean }).cancelled = cancelled
    f.state.finish(cancelled ? new Error('private path') : { stopReason: 'end_turn' })
    expect(await joined).toBe(!cancelled)
    // The end of the message's own turn ends both.
    expect(f.phases()).toEqual(['started', 'joined'])
  }
  f.state.news = 'h1 · 已结束'
  wake(f.bridge, f.s, 1)
  await vi.waitFor(() => expect(f.s.self).toBeDefined())
  f.state.finish(new Error('private path'))
  await vi.waitFor(() => expect(f.phases().at(-1)).toBe('failed'))
  expect(JSON.stringify(f.told)).not.toContain('private')
  // What it could not say goes with the next message, and stays when that fails too.
  const turn: { untell?: () => void } = {}
  const typed = (text: string) => withNews(f.s, turn, [{ type: 'text', text }])
  expect(typed('/compact')).toHaveLength(1)
  expect(typed('接着做').map((b: { text: string }) => b.text)).toEqual([
    expect.stringContaining('h1 · 已结束'),
    '接着做',
  ])
  expect(typed('接着做')).toHaveLength(1)
  turn.untell!()
  expect(typed('接着做')).toHaveLength(2)
})

const usage = {
  categories: [
    { name: 'Messages', tokens: 900, color: 'x' },
    { name: 'System tools (deferred)', tokens: 50, isDeferred: true },
    { name: 'Free space', tokens: -1 },
  ],
  totalTokens: 900,
  maxTokens: 1000,
  gridRows: [['x']],
  mcpTools: [{ name: 'a', serverName: 'kite_direct', tokens: 4 }],
}

test('questions to the CLI end with their answer, a refusal or its end', async () => {
  const sent: { request_id: string; request: { subtype: string; task_id?: string } }[] = []
  const guest = guestControl((message: never) => sent.push(message))
  const answer = (subtype: string, response?: unknown) =>
    guest.take({
      type: 'control_response',
      response: { request_id: sent.at(-1)!.request_id, subtype, response },
    })
  const s: Record<string, unknown> = { turn: {}, guest }
  const live = contextRequest(s)
  expect(guest.take({ type: 'control_response', response: { request_id: 'other' } })).toBe(false)
  expect(answer('success', usage)).toBe(true)
  const { context } = await live
  expect(context).toMatchObject({
    maxTokens: 1000,
    categories: [{ tokens: 900 }, { isDeferred: true }, { tokens: 0 }],
    mcpTools: [{ serverName: 'kite_direct', isLoaded: true }],
  })
  expect(JSON.stringify(context)).not.toMatch(/gridRows|color/)
  // A CLI that cannot say keeps what was read, which an idle chat shows too.
  const failed = readContext(s, guest, 1000)
  answer('error')
  await failed
  delete s.turn
  expect(await contextRequest(s)).toEqual({ context })
  expect(await contextRequest(undefined)).toEqual({ context: null })
  expect(contextOf({ categories: [] })).toBeNull()

  s.guestTasks = [{ id: 'h1', status: 'running' }]
  const board = (method: string) =>
    boardRequest({ emit: () => {} }, s, '_kite/tasks/' + method, { taskId: 'vm:h1' })
  const stop = board('stop')
  expect(sent.at(-1)!.request).toEqual({ subtype: 'stop_task', task_id: 'h1' })
  answer('success')
  expect(await stop).toEqual({ stopped: true })
  const output = board('output')
  answer('success', { output: '一行', truncated: true })
  expect(await output).toEqual({ output: '一行', truncated: true })
  const late = board('output')
  guest.close()
  await expect(late).rejects.toThrow('不再保留')
  expect(guest.hear('not json')).toBe(false)
})

test("the VM's commands leave out those Kite replaces and what is no command", () => {
  const listed = guestCommands([
    { name: 'code-review', description: 'Review\nthe diff', argumentHint: ['[pr]', '[path]'] },
    { name: 'code-review', description: 'again' },
    { name: 'mine:deploy', description: 'x', argumentHint: '' },
    ...['clear', 'config', '__internal', 'a b', 'a/b', 7].map((name) => ({ name })),
  ])
  expect(listed).toEqual([
    { name: 'code-review', description: 'Review the diff', input: { hint: '[pr] [path]' } },
    { name: 'mine:deploy', description: 'x' },
  ])
  expect(guestCommands('nothing')).toEqual([])
})
