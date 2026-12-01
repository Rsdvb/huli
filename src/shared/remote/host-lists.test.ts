import { describe, expect, it } from 'vitest'
import type { SessionListDelta, SessionSummary } from '../agent-host'
import { SESSION_LIST_DELTA_FEATURE, SESSION_LIST_EPOCH_FEATURE } from './protocol'
import { applySessionList, sessionListParams } from './host-lists'

const summary = (id: string, updatedAt: number, title = id) =>
  ({ id, title, updatedAt }) as unknown as SessionSummary

const delta = (fields: Partial<SessionListDelta>): SessionListDelta => ({
  revision: 7,
  epoch: 'run-a',
  full: false,
  changed: [],
  removed: [],
  ...fields,
})

describe('sessionListParams', () => {
  it('asks an older host for the whole list, as before', () => {
    const cursor = { epoch: 'run-a', revision: 3 }
    expect(sessionListParams([], cursor)).toEqual({})
    // Kettu's deltas alone count revisions from each run's start: no since for them.
    expect(sessionListParams([SESSION_LIST_DELTA_FEATURE], cursor)).toEqual({})
  })

  it('asks a host that names epochs for what changed since the cursor', () => {
    const features = [SESSION_LIST_DELTA_FEATURE, SESSION_LIST_EPOCH_FEATURE]
    expect(sessionListParams(features, null)).toEqual({ since: 0 })
    expect(sessionListParams(features, { epoch: 'run-a', revision: 3 })).toEqual({
      since: 3,
      epoch: 'run-a',
    })
  })
})

describe('applySessionList', () => {
  const a = summary('a', 30)
  const b = summary('b', 20)
  const c = summary('c', 10)

  it("takes an older host's array whole, with no cursor", () => {
    const read = applySessionList([a, b], [c, a])
    expect(read).toEqual({ list: [c, a], cursor: null })
  })

  it('takes a whole list and its cursor', () => {
    const read = applySessionList([a], delta({ full: true, changed: [b, c], revision: 2 }))
    expect(read.list).toEqual([b, c])
    expect(read.cursor).toEqual({ epoch: 'run-a', revision: 2 })
  })

  it('keeps what did not change, newest first, and drops what went', () => {
    const renamed = summary('b', 40, 'B renamed')
    const added = summary('d', 35)
    const read = applySessionList([a, b, c], delta({ changed: [renamed, added], removed: ['c'] }))
    expect(read.list.map((s) => s.id)).toEqual(['b', 'd', 'a'])
    expect(read.list[0]).toBe(renamed)
    expect(read.list[2]).toBe(a)
    expect(read.cursor).toEqual({ epoch: 'run-a', revision: 7 })
  })

  it('leaves the list as it was when nothing changed', () => {
    const held = [b, a, c]
    const read = applySessionList(held, delta({}))
    expect(read.list).toEqual(held)
    expect(read.list.every((s, i) => s === held[i])).toBe(true)
  })

  it('gives no cursor for a delta without an epoch, so the next read is whole', () => {
    const plain = { ...delta({ full: true, changed: [a] }), epoch: undefined }
    expect(applySessionList([], plain)).toEqual({ list: [a], cursor: null })
  })

  it('refuses an answer that is neither', () => {
    for (const bad of [null, 'x', { full: true }, delta({ changed: 'a' as never })]) {
      expect(() => applySessionList([a], bad)).toThrow()
    }
  })
})
