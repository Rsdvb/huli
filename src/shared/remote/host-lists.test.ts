import { describe, expect, it } from 'vitest'
import type { AgentStatus, SessionListDelta, SessionSummary } from '../agent-host'
import {
  AGENT_LIST_KNOWN_FEATURE,
  SESSION_LIST_DELTA_FEATURE,
  SESSION_LIST_EPOCH_FEATURE,
} from './protocol'
import {
  agentListParams,
  applyKnownItems,
  applySessionList,
  itemHash,
  sessionListParams,
} from './host-lists'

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

describe('agentListParams', () => {
  const statuses = [{ id: 'one', enabled: true }] as unknown as AgentStatus[]

  it('names nothing to an older host, whose agents.list takes no params', () => {
    expect(agentListParams([SESSION_LIST_EPOCH_FEATURE], statuses)).toBeUndefined()
  })

  it('names the hash of each status held', () => {
    expect(agentListParams([AGENT_LIST_KNOWN_FEATURE], statuses)).toEqual({
      known: { one: itemHash(statuses[0]) },
    })
    expect(agentListParams([AGENT_LIST_KNOWN_FEATURE], [])).toEqual({ known: {} })
  })
})

describe('itemHash', () => {
  it('follows the JSON, as the phone holds what the host sent', () => {
    const status = { id: 'one', limits: { used: 0.25, at: 1_765_000_000_000 }, name: '代理' }
    expect(itemHash(status)).toMatch(/^[0-9a-f]{24}$/)
    expect(itemHash(JSON.parse(JSON.stringify(status)))).toBe(itemHash(status))
    expect(itemHash({ ...status, name: '代理 2' })).not.toBe(itemHash(status))
  })
})

describe('applyKnownItems', () => {
  const one = { id: 'one', v: 1 }
  const two = { id: 'two', v: 1 }
  const held = new Map([
    ['one', one],
    ['two', two],
  ])

  it("takes an older host's array whole", () => {
    expect(applyKnownItems(held, [two])).toEqual([two])
  })

  it('keeps what was held, in the order sent, with what changed', () => {
    const newer = { id: 'two', v: 2 }
    const three = { id: 'three', v: 1 }
    const list = applyKnownItems(held, { order: ['three', 'two', 'one'], changed: [newer, three] })
    expect(list).toEqual([three, newer, one])
    expect(list![2]).toBe(one)
  })

  it('reads none for an id neither sent nor held', () => {
    expect(applyKnownItems(held, { order: ['one', 'nine'], changed: [] })).toBeNull()
  })

  it('refuses an answer that is neither', () => {
    for (const bad of [null, 'x', { order: [] }, { changed: [] }]) {
      expect(() => applyKnownItems(held, bad)).toThrow()
    }
  })
})
