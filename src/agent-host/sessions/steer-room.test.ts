import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ForegroundTaskView, ThreadEntry } from '@shared/thread'
import { SteerRoom } from './steer-room'

beforeEach(() => void vi.useFakeTimers({ now: 100_000 }))
afterEach(() => void vi.useRealTimers())

const tool = (id: string, status: string): ThreadEntry =>
  ({ kind: 'tool', id, status }) as ThreadEntry
const message = { kind: 'user', id: 'steer' } as ThreadEntry
const task = (toolCallId: string, more: Partial<ForegroundTaskView> = {}): ForegroundTaskView => ({
  toolCallId,
  taskId: toolCallId,
  kind: 'shell',
  title: 'build',
  startedAt: Date.now(),
  ...more,
})

function room(before: ThreadEntry[]) {
  const state = {
    entries: [...before, message],
    held: [] as ForegroundTaskView[] | null,
    moved: [] as string[],
    answers: [] as (boolean | Error)[],
  }
  const way = new SteerRoom({
    entryId: 'steer',
    thread: () => ({
      order: state.entries.map((entry) => entry.id),
      byId: Object.fromEntries(state.entries.map((entry) => [entry.id, entry])),
    }),
    held: () => state.held,
    move: async (id) => {
      state.moved.push(id)
      const answer = state.answers.shift() ?? true
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  return { state, room: way }
}

it('moves a command that ran as the message came, and leaves what the agent starts after it', async () => {
  const { state, room: way } = room([tool('done', 'completed'), tool('build', 'in_progress')])
  state.held = [task('build')]
  way.check()
  way.check()
  await vi.advanceTimersByTimeAsync(0)
  expect(state.moved).toEqual(['build'])
  state.entries = [tool('build', 'completed'), message, tool('next', 'in_progress')]
  state.held = [task('next')]
  way.check()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(state.moved).toEqual(['build'])
})

it('moves the first call that comes of a message sent while the agent was writing', async () => {
  const { state, room: way } = room([tool('done', 'completed')])
  way.check()
  state.entries.push(tool('first', 'in_progress'))
  state.held = [task('first')]
  way.check()
  await vi.advanceTimersByTimeAsync(0)
  expect(state.moved).toEqual(['first'])
  state.entries = [message, tool('first', 'completed'), tool('answer', 'in_progress')]
  state.held = [task('answer')]
  way.check()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(state.moved).toEqual(['first'])
})

it('gives a subagent a moment to end by itself', async () => {
  const { state, room: way } = room([tool('agent', 'in_progress'), tool('quick', 'in_progress')])
  state.held = [task('agent', { kind: 'subagent' }), task('quick', { kind: 'subagent' })]
  way.check()
  await vi.advanceTimersByTimeAsync(2900)
  expect(state.moved).toEqual([])
  state.held = [state.held[0]!]
  await vi.advanceTimersByTimeAsync(200)
  expect(state.moved).toEqual(['agent'])
})

it('asks again while the agent cannot move it yet, and stops with the turn', async () => {
  const { state, room: way } = room([tool('build', 'in_progress')])
  state.answers = [false, new Error('not yet'), true]
  state.held = [task('build')]
  way.check()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(state.moved).toHaveLength(3)

  const other = room([tool('build', 'in_progress')])
  other.state.answers = [false, false, false]
  other.state.held = [task('build')]
  other.room.check()
  await vi.advanceTimersByTimeAsync(0)
  other.state.held = null
  await vi.advanceTimersByTimeAsync(60_000)
  expect(other.state.moved).toHaveLength(1)
})
