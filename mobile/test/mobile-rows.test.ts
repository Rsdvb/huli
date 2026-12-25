import { expect, it } from 'vitest'
import type { Row } from '../src/ui/session/rowTypes'
import { rowOf, zenRowBuilder } from '../src/ui/session/zenRows'

const open = new Set<string>()
const user = { type: 'entry', key: 'u', entry: { id: 'u', kind: 'user' } } as Row
const run = (id: string): Row =>
  ({
    type: 'run',
    key: 'run',
    latest: true,
    entries: [{ id, kind: 'tool', status: 'completed', permission: null }],
  }) as Row
const reply = (id: string): Row =>
  ({ type: 'reply', key: id, entry: { id, kind: 'agent' }, part: { index: 0 } }) as Row

it.each(['hideSuccessful', 'conclusions'] as const)(
  'makes hidden hits reachable during find in %s',
  (view) => {
    const project = zenRowBuilder()
    const rows = [user, reply('early'), run('diff'), reply('last')]
    expect(rowOf(project(rows, view, open, false), 'diff')).toBe(-1)
    const searching = project(rows, view, open, true)
    expect(rowOf(searching, 'early')).toBe(1)
    expect(rowOf(searching, 'diff')).toBe(2)
    expect(rowOf(project(rows, view, open, false), 'diff')).toBe(-1)
    expect(open.size).toBe(0)
  },
)

it('keeps the visible list and collapsed row stable while hidden steps stream', () => {
  const project = zenRowBuilder()
  const a = project([user, run('step'), reply('partial')], 'conclusions', open, false)
  const b = project([user, run('step'), reply('partial')], 'conclusions', open, false)
  expect(b).toBe(a)
  expect(b[1]).toMatchObject({ type: 'hidden', count: 2 })
  const more = [user, run('step'), reply('partial'), run('later')]
  const c = project(more, 'conclusions', open, false)
  expect(c).not.toBe(b)
  expect(c[1]).toMatchObject({ type: 'hidden', count: 3 })
  expect(project(more, 'conclusions', new Set(['u']), false)).toEqual(more)
})

it('rechecks the id after prepending history or removing a match', () => {
  const rows = [user, reply('target')]
  expect(rowOf(rows, 'target')).toBe(1)
  expect(rowOf([run('earlier'), ...rows], 'target')).toBe(2)
  expect(rowOf([user], 'target')).toBe(-1)
  expect(rowOf([], 'target')).toBe(-1)
})
