import { describe, expect, it } from 'vitest'
import {
  countRoutinesByOwnership,
  effectiveRoutineReportPolicy,
  filterRoutinesByOwnership,
  isOnLimit,
  isRoutineReportPolicy,
  isRoutineRun,
  type RoutineRun,
} from './routines'

const run: RoutineRun = {
  id: 'run-0123456789ab',
  routineId: 'r-0123456789ab',
  trigger: 'schedule',
  scheduledFor: 1,
  count: 1,
  status: 'succeeded',
  reason: null,
  sessionId: 's',
  startedAt: 1,
  endedAt: 2,
  workingMs: 1,
  stopReason: 'end_turn',
  error: null,
  output: null,
  usage: null,
  changedFiles: [],
  seen: false,
}

describe('isRoutineRun', () => {
  it('reads a run with or without the agent it switched to', () => {
    expect(isRoutineRun(run)).toBe(true)
    expect(
      isRoutineRun({
        ...run,
        switched: { from: 'codex', to: 'claude-code', reason: 'plan_limit' },
      }),
    ).toBe(true)
    expect(
      isRoutineRun({
        ...run,
        switched: { from: 'codex', to: 'claude-code', reason: 'limit_stop' },
      }),
    ).toBe(true)
  })

  it('refuses a switch without its agents or its reason', () => {
    expect(isRoutineRun({ ...run, switched: { from: 'codex', reason: 'plan_limit' } })).toBe(false)
    expect(
      isRoutineRun({ ...run, switched: { from: 'codex', to: 'claude-code', reason: 'other' } }),
    ).toBe(false)
    expect(
      isRoutineRun({ ...run, switched: { from: 'codex', to: 'no agent!', reason: 'plan_limit' } }),
    ).toBe(false)
    expect(isRoutineRun({ ...run, switched: null })).toBe(false)
  })
})

describe('isOnLimit', () => {
  it('takes only wait and switch', () => {
    expect(isOnLimit('wait')).toBe(true)
    expect(isOnLimit('switch')).toBe(true)
    expect(isOnLimit('skip')).toBe(false)
    expect(isOnLimit(undefined)).toBe(false)
  })
})

function makeRun(overrides: Partial<RoutineRun> = {}): RoutineRun {
  return {
    id: 'run-1',
    routineId: 'r-0123456789ab',
    trigger: 'schedule',
    scheduledFor: 1_700_000_000_000,
    count: 1,
    status: 'skipped',
    reason: 'bot_limit',
    sessionId: null,
    startedAt: null,
    endedAt: 1_700_000_001_000,
    workingMs: 0,
    stopReason: null,
    error: { message: 'Bot reached daily limit' },
    output: null,
    usage: null,
    changedFiles: [],
    seen: false,
    ...overrides,
  }
}

describe('shared routines ownership helpers and validation', () => {
  it('filters and counts routines by standalone vs Bot ownership', () => {
    const items = [
      { id: 'r-1', botId: null },
      { id: 'r-2' },
      { id: 'r-3', botId: 'bot-a' },
      { id: 'r-4', botId: 'bot-b' },
      { id: 'r-5', botId: '' },
    ]
    expect(countRoutinesByOwnership(items)).toEqual({ all: 5, standalone: 3, bot: 2 })
    expect(filterRoutinesByOwnership(items, 'all').map((r) => r.id)).toEqual([
      'r-1',
      'r-2',
      'r-3',
      'r-4',
      'r-5',
    ])
    expect(filterRoutinesByOwnership(items, 'standalone').map((r) => r.id)).toEqual([
      'r-1',
      'r-2',
      'r-5',
    ])
    expect(filterRoutinesByOwnership(items, 'bot').map((r) => r.id)).toEqual(['r-3', 'r-4'])
  })

  it('accepts bot_limit and bot_unavailable skip reasons in isRoutineRun', () => {
    expect(isRoutineRun(makeRun({ reason: 'bot_limit' }))).toBe(true)
    expect(isRoutineRun(makeRun({ reason: 'bot_unavailable' }))).toBe(true)
    expect(isRoutineRun(makeRun({ reason: 'overlap' }))).toBe(true)
    expect(isRoutineRun(makeRun({ reason: 'plan_limit' }))).toBe(true)
    expect(isRoutineRun(makeRun({ reason: null }))).toBe(true)
    expect(isRoutineRun({ ...makeRun(), reason: 'unknown_reason' })).toBe(false)
  })

  it('validates and defaults routine reportPolicy (#7835)', () => {
    expect(isRoutineReportPolicy('always')).toBe(true)
    expect(isRoutineReportPolicy('on_error')).toBe(true)
    expect(isRoutineReportPolicy('never')).toBe(true)
    expect(isRoutineReportPolicy('silent')).toBe(false)
    expect(isRoutineReportPolicy(null)).toBe(false)
    expect(isRoutineReportPolicy(undefined)).toBe(false)
    expect(isRoutineReportPolicy(123)).toBe(false)

    expect(effectiveRoutineReportPolicy(undefined)).toBe('always')
    expect(effectiveRoutineReportPolicy('always')).toBe('always')
    expect(effectiveRoutineReportPolicy('on_error')).toBe('on_error')
    expect(effectiveRoutineReportPolicy('never')).toBe('never')
  })
})
