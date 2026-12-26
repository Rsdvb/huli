import { afterEach, expect, it, vi } from 'vitest'
import { rowBuilder, threadRows } from '../src/ui/session/turns'
import {
  applyPatches,
  type Patch,
  sameEntries,
  type ThreadEntry,
  type ThreadState,
} from '@shared/thread'
import { changedTools, noteToolChanges } from '../src/threadChanges'
import { pageEncoder } from '../src/threadPage'
import { distanceFromEnd } from '../src/scrollPosition'
import { forgetTools, observeTools, toolTime } from '../src/ui/session/work'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  forgetTools('s')
})

it('compares the complete ordered request including nested answers without serializing', () => {
  const a = [
    { id: 'a', kind: 'question', options: [{ title: 'x', value: 1 }] },
    { id: 'b' },
  ] as unknown as ThreadEntry[]
  const b = [
    { options: [{ value: 1, title: 'x' }], kind: 'question', id: 'a' },
    { id: 'b' },
  ] as unknown as ThreadEntry[]
  const stringify = vi.spyOn(JSON, 'stringify')
  const result = [
    sameEntries(a, a),
    sameEntries(a, b),
    sameEntries(a, b.slice(1)),
    sameEntries(a, [...b].reverse()),
    sameEntries(a, [{ ...b[0], options: [{ value: 2, title: 'x' }] }, b[1]] as ThreadEntry[]),
  ]
  const calls = stringify.mock.calls.length
  stringify.mockRestore()
  expect(result).toEqual([true, true, false, false, false])
  expect(calls).toBe(0)
})

function thread(count = 100) {
  const order = Array.from({ length: count }, (_, i) => String(i))
  return {
    session: { id: 's' },
    order,
    byId: Object.fromEntries(order.map((id) => [id, { kind: 'agent', id, markdown: 'first' }])),
  } as ThreadState
}

it('does no tool scan for text, tracks an old tool update and falls back on skipped renders', () => {
  vi.useFakeTimers()
  const empty = thread()
  observeTools('s', empty)
  const tool = { kind: 'tool', id: '0', status: 'pending' } as ThreadEntry
  const start: ThreadState = { ...empty, byId: { ...empty.byId, '0': tool } }
  noteToolChanges(empty, start, [{ op: 'entry.add', entry: tool }])
  observeTools('s', start)
  const output = {
    ...start,
    byId: { ...start.byId, '99': { ...start.byId['99'], markdown: 'more' } as ThreadEntry },
  }
  noteToolChanges(start, output, [{ op: 'entry.appendText', id: '99', text: 'more' }])
  expect(changedTools(start, output)).toEqual([])
  expect(changedTools(empty, output)).toBeNull()
  observeTools('s', output)
  vi.advanceTimersByTime(320)
  const end = {
    ...output,
    byId: { ...output.byId, '0': { ...tool, status: 'completed' } as ThreadEntry },
  }
  noteToolChanges(output, end, [{ op: 'entry.update', id: '0', changes: { status: 'completed' } }])
  observeTools('s', end)
  expect(toolTime('s', '0').durationMs).toBe(320)
})

it('writes the same bounded JSON page and re-encodes only the header and the single changed entry', () => {
  const state = thread()
  const encode = pageEncoder()
  const header = { v: 1, session: state.session, savedAt: 123 }
  state.byId['98'] = { ...state.byId['98'], markdown: 'x'.repeat(65536) } as ThreadEntry
  const page = JSON.parse(encode(state, header))
  const entries = state.order
    .filter((id) => id !== '98')
    .slice(-60)
    .map((id) => state.byId[id])
  expect(page).toEqual({ ...header, entries })
  const changed = {
    ...state,
    byId: { ...state.byId, '99': { ...state.byId['99'], markdown: '"new"\n中文' } as ThreadEntry },
  }
  const stringify = vi.spyOn(JSON, 'stringify')
  const result = encode(changed, header)
  const calls = stringify.mock.calls.length
  stringify.mockRestore()
  expect(calls).toBe(2)
  expect(JSON.parse(result).entries.at(-1)).toEqual(changed.byId['99'])
})

it('uses Legend List padding on Android, native insets on iOS and clamps bottom overscroll', () => {
  const event = (bottom: number, y: number) =>
    ({
      contentInset: { bottom },
      contentOffset: { y },
      contentSize: { height: 1400 },
      layoutMeasurement: { height: 600 },
    }) as Parameters<typeof distanceFromEnd>[0]
  expect(distanceFromEnd(event(0, 800), 320)).toBe(320)
  expect(distanceFromEnd(event(320, 800))).toBe(320)
  expect(distanceFromEnd(event(0, 1120), 0)).toBe(0)
  expect(distanceFromEnd(event(320, 1130))).toBe(0)
})

it('reads only the last turn for contiguous reply appends and rescans after missed updates', () => {
  const initial = thread(2000)
  for (let i = 0; i < initial.order.length; i += 2) {
    const id = initial.order[i]!
    initial.byId[id] = { kind: 'user', id, content: [{ type: 'text', text: 'ask' }] }
  }
  const last = '1999'
  initial.byId[last] = { ...initial.byId[last], streaming: true } as ThreadEntry
  const build = rowBuilder()
  const first = build(initial, true)
  let reads = 0
  const patched = (before: ThreadState, ...patches: Patch[]) => {
    const next = applyPatches(before, patches)
    next.byId = new Proxy(next.byId, {
      get(target, key, receiver) {
        reads++
        return Reflect.get(target, key, receiver)
      },
    })
    noteToolChanges(before, next, patches)
    return next
  }
  const add: Patch = { op: 'entry.appendText', id: last, text: ' more' }
  const next = patched(initial, add, { op: 'session.update', changes: { title: 'streaming' } }, add)
  reads = 0
  const fast = build(next, true)
  expect(reads).toBeLessThan(20)
  expect(fast[0]).toBe(first[0])
  expect(fast).toEqual(threadRows(next, true))
  const changed: Patch = { op: 'entry.appendText', id: '1', text: ' earlier' }
  const skipped = patched(next, changed)
  const resumed = patched(skipped, add)
  expect(build(resumed, true)).toEqual(threadRows(resumed, true))
  const mixed = patched(resumed, changed, add)
  expect(build(mixed, true)).toEqual(threadRows(mixed, true))
  const done = patched(mixed, { op: 'entry.update', id: last, changes: { streaming: false } })
  expect(build(done, false)).toEqual(threadRows(done))
  const truncated = patched(done, { op: 'thread.truncate', id: '1998' })
  expect(build(truncated, false)).toEqual(threadRows(truncated))
})
