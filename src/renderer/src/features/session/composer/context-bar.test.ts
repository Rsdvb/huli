import { describe, expect, it } from 'vitest'
import type { ContextBreakdown, ContextReport } from '@shared/context'
import { breakdownView, liveReport } from './context-bar'

const breakdown = (used: number, observedAt: number): ContextBreakdown => ({
  model: 'claude-opus',
  used,
  size: 1_000_000,
  categories: [
    { name: 'Messages', tokens: used, share: used / 1_000_000 },
    { name: 'Free space', tokens: 1_000_000 - used, share: null },
  ],
  lists: [],
  observedAt,
})

const report = (b: ContextBreakdown | null, changes: Partial<ContextReport> = {}) => ({
  key: b ? `${b.used}/${b.size}` : '',
  breakdown: b,
  loading: false,
  error: null,
  ...changes,
})

const IDLE = { reports: true, idle: true, live: false }

describe('breakdownView', () => {
  it('shows a settled breakdown counted otherwise than the usage instead of loading', () => {
    // The host kept an unchanged breakdown while the agent's usage moved on to 857,000.
    const view = breakdownView(report(breakdown(851_000, 1)), '857000/1000000', IDLE)
    expect(view).toMatchObject({ kind: 'rows', dimmed: false, stale: true })
  })

  it('still loads while nothing has been read', () => {
    expect(breakdownView(undefined, '857000/1000000', IDLE)).toEqual({ kind: 'loading' })
    expect(breakdownView(report(null, { loading: true }), '857000/1000000', IDLE)).toEqual({
      kind: 'loading',
    })
  })
})

describe('liveReport', () => {
  it('shows the answer when the push never settled', () => {
    const pushed = report(null, { loading: true })
    const answered = report(breakdown(857_000, 5))
    expect(liveReport(pushed, answered)).toBe(answered)
  })

  it('shows the answer when it is newer than the pushed breakdown', () => {
    const pushed = report(breakdown(851_000, 1))
    const answered = report(breakdown(857_000, 5))
    expect(liveReport(pushed, answered)).toBe(answered)
  })

  it('keeps a newer push, and the push while the answer is on its way', () => {
    const pushed = report(breakdown(857_000, 9))
    expect(liveReport(pushed, report(breakdown(851_000, 5)))).toBe(pushed)
    expect(liveReport(pushed, report(null, { loading: true }))).toBe(pushed)
    expect(liveReport(pushed, undefined)).toBe(pushed)
  })

  it('shows a failed read when the push has nothing to show', () => {
    const shown = liveReport(report(null, { loading: true }), report(null, { error: 'timed out' }))
    expect(shown).toMatchObject({ loading: false, error: 'timed out', breakdown: null })
  })

  it('falls back to the answer for a host that pushes none', () => {
    const answered = report(breakdown(857_000, 5))
    expect(liveReport(undefined, answered)).toBe(answered)
  })
})
