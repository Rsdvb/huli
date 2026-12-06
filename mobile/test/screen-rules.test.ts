// The phone's screen rules, apart from React and the device: when a failed thread read is tried
// again, and the order of the home list's running sessions.

import { describe, expect, it } from 'vitest'
import type { SessionSummary } from '@shared/agent-host'
import { homeItems, type HomeInput, type Placed } from '../src/homeList'
import { RETRY_FIRST, RETRY_MOST, readRetryWait } from '../src/threadRetry'

function running(id: string, turnStartedAt: number, updatedAt: number): Placed {
  const session = {
    id,
    title: id,
    status: 'running',
    phase: null,
    permissionCount: 0,
    attention: null,
    archivedAt: null,
    pinnedAt: null,
    createdAt: 1,
    updatedAt,
    turnStartedAt,
    projectPath: '/p',
  } as unknown as SessionSummary
  return { computer: 'c', session }
}

function runningOrder(sessions: Placed[]): string[] {
  const input: HomeInput = {
    sessions,
    folders: new Map(),
    projectNames: new Map(),
    tasks: [],
    taskIds: new Set(),
    grouping: 'time',
    collapsed: new Set(),
    expanded: new Set(),
    showEmptyFolders: false,
  }
  const items = homeItems(input)
  const start = items.findIndex((i) => i.kind === 'section' && i.key === '__running')
  const out: string[] = []
  for (const item of items.slice(start + 1)) {
    if (item.kind !== 'session') break
    out.push(item.placed.session.id)
  }
  return out
}

describe('the home list', () => {
  it('keeps running sessions still while they stream, newest turn first', () => {
    const before = runningOrder([running('a', 100, 500), running('b', 200, 400)])
    // a streams a step: its updatedAt passes b's, and the rows stay where they were.
    const after = runningOrder([running('a', 100, 900), running('b', 200, 400)])
    expect(before).toEqual(['b', 'a'])
    expect(after).toEqual(before)
  })
})

describe('a thread read that failed', () => {
  it('is tried again, waiting longer each time up to the most', () => {
    const lost = { code: 'host_restarted' }
    expect(readRetryWait(lost, 0)).toBe(RETRY_FIRST)
    expect(readRetryWait(lost, 1)).toBe(RETRY_FIRST * 2)
    expect(readRetryWait(new TypeError('Network request failed'), 3)).toBe(RETRY_FIRST * 8)
    expect(readRetryWait(lost, 20)).toBe(RETRY_MOST)
  })

  it('is not tried again for a session the computer does not have', () => {
    expect(readRetryWait({ code: 'not_found', message: 'Unknown session' }, 0)).toBeNull()
    expect(readRetryWait({ code: 'not_found' }, 5)).toBeNull()
  })
})
