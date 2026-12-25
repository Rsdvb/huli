import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionProgress } from '@shared/host-control'
import { DEFAULT_CHOICES, type DevicePush, type NotificationChoices } from '@shared/remote/push'
import {
  AWAY_CATCHUP_MAX_AGE_MS,
  Notifier,
  STALE_TURN_ALERT_MS,
  type Attention,
  type PushJob,
} from './notifier'
import { parseAttention } from './notifications'

const APNS = 'a1'.repeat(32)
const START = 'c3'.repeat(32)
const FOLLOW = 'd4'.repeat(32)

const running = (overrides: Partial<SessionProgress> = {}): SessionProgress => ({
  title: 'Fix the login form',
  agent: 'Claude Code',
  phase: 'thinking',
  step: null,
  plan: { done: 1, total: 4, current: 'Write the test' },
  startedAt: 1_000,
  endedAt: null,
  subagents: 0,
  waiting: 0,
  ...overrides,
})

function setup(
  options: {
    choices?: Partial<NotificationChoices>
    activity?: NonNullable<DevicePush['target']>['activity']
    inFront?: boolean
  } = {},
) {
  let now = 10_000
  const jobs: PushJob[] = []
  const front = { value: options.inFront ?? false }
  const push: DevicePush = {
    target: {
      apns: { token: APNS, environment: 'sandbox' },
      ...(options.activity ? { activity: options.activity } : {}),
    },
    choices: { ...DEFAULT_CHOICES, ...options.choices },
  }
  const notifier = new Notifier({
    devices: () => [{ id: 'phone', push }],
    showing: () => false,
    inFront: () => front.value,
    send: (job) => jobs.push(job),
    now: () => now,
  })
  const progressJobs = () =>
    jobs.filter((job): job is Extract<PushJob, { type: 'progress' }> => job.type === 'progress')
  const advance = (ms: number) => {
    now += ms
    vi.advanceTimersByTime(ms)
  }
  return { notifier, jobs, progressJobs, push, front, advance, now: () => now }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("a turn's Live Activity", () => {
  it('stays the device own while it is in front, and follows the turn once it is away', () => {
    const t = setup({ activity: { progress: { token: FOLLOW, sessionId: 's1' } }, inFront: true })
    t.notifier.setProgress({ s1: running() })
    expect(t.progressJobs()).toEqual([])
    // Leaving, the device showed the turn as it was: only what changes after is sent.
    t.front.value = false
    t.notifier.frontChanged('phone')
    expect(t.progressJobs()).toEqual([])
    t.advance(30_000)
    t.notifier.setProgress({ s1: running({ phase: 'command', step: 'pnpm test' }) })
    expect(t.progressJobs()).toMatchObject([
      {
        action: 'update',
        low: true,
        state: {
          sessionId: 's1',
          title: 'Fix the login form',
          agent: 'Claude Code',
          phase: 'command',
          step: 'pnpm test',
          plan: { done: 1, total: 4, current: 'Write the test' },
          startedAt: 1_000,
          subagents: 0,
          running: 1,
          waiting: 0,
        },
      },
    ])
  })

  it('sends what needs the user at once and spaces the rest out', () => {
    const t = setup({ activity: { progress: { token: FOLLOW, sessionId: 's1' } } })
    t.notifier.setProgress({ s1: running() })
    expect(t.progressJobs()).toHaveLength(1)
    expect(t.progressJobs()[0]).toMatchObject({ action: 'update', low: false })

    // Another phase waits for its gap, and only the latest goes.
    t.advance(2_000)
    t.notifier.setProgress({ s1: running({ phase: 'command', step: 'ls' }) })
    t.notifier.setProgress({ s1: running({ phase: 'edit', step: 'src/app.ts' }) })
    expect(t.progressJobs()).toHaveLength(1)
    t.advance(8_000)
    expect(t.progressJobs()).toHaveLength(2)
    expect(t.progressJobs()[1]).toMatchObject({ low: true, state: { phase: 'edit' } })

    // Another detail of the same phase waits longer.
    t.notifier.setProgress({ s1: running({ phase: 'edit', step: 'src/other.ts' }) })
    t.advance(10_000)
    expect(t.progressJobs()).toHaveLength(2)
    t.advance(10_000)
    expect(t.progressJobs()).toHaveLength(3)

    // A request that waits does not wait.
    t.notifier.setProgress({
      s1: running({ phase: 'approval', step: 'rm -rf build', waiting: 1 }),
    })
    expect(t.progressJobs()).toHaveLength(4)
    expect(t.progressJobs()[3]).toMatchObject({
      low: false,
      state: { phase: 'approval', running: 0, waiting: 1 },
    })
  })

  it('renews a state that did not change before it goes stale', () => {
    const t = setup({ activity: { progress: { token: FOLLOW, sessionId: 's1' } } })
    t.notifier.setProgress({ s1: running() })
    expect(t.progressJobs()).toHaveLength(1)
    t.advance(15 * 60_000)
    expect(t.progressJobs()).toHaveLength(2)
    expect(t.progressJobs()[1]).toMatchObject({ action: 'update', low: true, staleS: 1800 })
  })

  it('says only the phase and the counts to a device without details', () => {
    const t = setup({
      activity: { progress: { token: FOLLOW, sessionId: 's1' } },
      choices: { details: false },
    })
    t.notifier.setProgress({ s1: running({ phase: 'question', step: 'Tabs or spaces?' }) })
    const [job] = t.progressJobs()
    expect(job!.state).not.toHaveProperty('title')
    expect(job!.state).not.toHaveProperty('step')
    expect(job!.state.plan).toEqual({ done: 1, total: 4 })
    expect(job!.state).toMatchObject({ phase: 'question', agent: 'Claude Code' })
  })

  it('ends with how the turn ended and lets the token go', () => {
    const t = setup({ activity: { progress: { token: FOLLOW, sessionId: 's1' } } })
    t.notifier.setProgress({ s1: running() })
    t.advance(60_000)
    t.notifier.setProgress({ s1: running({ phase: 'error', endedAt: 70_000 }) })
    const last = t.progressJobs().at(-1)!
    expect(last).toMatchObject({
      action: 'end',
      low: false,
      lingerS: 900,
      state: { phase: 'error', endedAt: 70_000, running: 0 },
    })
    // The spent token, still in the target for a moment, is not followed again.
    const count = t.jobs.length
    t.notifier.setProgress({ s2: running() })
    t.advance(60_000)
    expect(t.progressJobs().slice(count)).toEqual([])
  })

  it('moves to the session that needs the user, and keeps a muted one off it', () => {
    const t = setup({
      activity: { progress: { token: FOLLOW, sessionId: 's1' } },
      choices: { muted: ['s3'] },
    })
    t.notifier.setProgress({
      s1: running(),
      s2: running({ title: 'Other', phase: 'approval', waiting: 1, startedAt: 500 }),
      s3: running({ title: 'Muted', phase: 'approval', waiting: 2, startedAt: 2_000 }),
    })
    expect(t.progressJobs()[0]!.state).toMatchObject({ sessionId: 's2', running: 1, waiting: 2 })
  })
})

describe("a turn's Live Activity started by push", () => {
  it('starts once per turn while the device is away, for a device that asked', () => {
    const t = setup({ activity: { start: START }, choices: { liveProgress: true } })
    t.notifier.setProgress({ s1: running({ startedAt: 10_000 }) })
    expect(t.progressJobs()).toMatchObject([{ action: 'start', state: { sessionId: 's1' } }])
    t.advance(2 * 60_000)
    t.notifier.setProgress({ s1: running({ startedAt: 10_000, phase: 'command' }) })
    expect(t.progressJobs()).toHaveLength(1)

    // Its token arrives: it carries on from what it started with.
    t.push.target!.activity = { start: START, progress: { token: FOLLOW, sessionId: 's1' } }
    t.notifier.deviceChanged()
    expect(t.progressJobs().at(-1)).toMatchObject({ action: 'update', state: { phase: 'command' } })
  })

  it('starts none for an older device, for a user at the computer or for a turn begun in front', () => {
    const old = setup({ activity: { start: START } })
    old.notifier.setProgress({ s1: running({ startedAt: 10_000 }) })
    expect(old.jobs).toEqual([])

    const present = setup({ activity: { start: START }, choices: { liveProgress: true } })
    present.notifier.setPresent(true)
    present.notifier.setProgress({ s1: running({ startedAt: 10_000 }) })
    expect(present.progressJobs()).toEqual([])

    const front = setup({
      activity: { start: START },
      choices: { liveProgress: true },
      inFront: true,
    })
    front.notifier.setProgress({ s1: running({ startedAt: 9_000 }) })
    front.advance(1_000)
    front.front.value = false
    front.notifier.frontChanged('phone')
    expect(front.progressJobs()).toEqual([])
    front.advance(120_000)
    front.notifier.setProgress({
      s1: running({ startedAt: 9_000 }),
      s2: running({ startedAt: front.now() }),
    })
    expect(front.progressJobs()).toMatchObject([{ action: 'start', state: { sessionId: 's2' } }])
  })

  it('starts none for a turn whose activity the user removed', () => {
    const t = setup({
      activity: { start: START, progress: { token: FOLLOW, sessionId: 's1' } },
      choices: { liveProgress: true },
    })
    t.notifier.setProgress({ s1: running({ startedAt: 10_000 }) })
    expect(t.progressJobs()).toMatchObject([{ action: 'update' }])
    t.notifier.progressGone('phone')
    t.push.target!.activity = { start: START }
    t.notifier.deviceChanged()
    t.advance(120_000)
    t.notifier.setProgress({ s1: running({ startedAt: 10_000, phase: 'edit' }) })
    expect(t.progressJobs()).toHaveLength(1)
  })

  it('keeps the activity of what waits from starting beside it', () => {
    const t = setup({ activity: { start: START }, choices: { liveProgress: true } })
    t.notifier.setProgress({ s1: running({ startedAt: 10_000, phase: 'approval', waiting: 1 }) })
    t.notifier.setWaiting({ s1: ['r1'] })
    t.notifier.attention({
      kind: 'permission',
      sessionId: 's1',
      requestId: 'r1',
      title: 'Fix',
      body: 'Wants to run ls',
      inFront: false,
      devices: [],
    })
    t.advance(5_000)
    expect(t.jobs.filter((job) => job.type === 'activity')).toEqual([])
    expect(t.progressJobs()).toHaveLength(1)
  })
})

describe('the Live Activity of what waits', () => {
  const OLD = 'e5'.repeat(32)
  const NEW = 'f6'.repeat(32)

  function waits(t: ReturnType<typeof setup>, sessions: Record<string, string[]>): void {
    t.notifier.setWaiting(sessions)
    t.advance(1_000)
  }
  const activityJobs = (t: ReturnType<typeof setup>) =>
    t.jobs.filter((job): job is Extract<PushJob, { type: 'activity' }> => job.type === 'activity')

  it('goes stale by itself, since one started by push cannot be ended before its token comes', () => {
    const t = setup({ activity: { start: START } })
    waits(t, { s1: ['r1'] })
    expect(activityJobs(t)).toMatchObject([{ action: 'start', count: 1, staleS: 300 }])
    // Answered at the computer: no token reaches the activity, so it is left to go stale.
    waits(t, {})
    expect(activityJobs(t)).toHaveLength(1)
  })

  it('reaches only the activity it started, never an earlier one the target still names', () => {
    const t = setup({ activity: { start: START, update: OLD } })
    waits(t, { s1: ['r1'] })
    expect(activityJobs(t)).toMatchObject([{ action: 'start', count: 1 }])
    // The target's token is the earlier activity's: the new one's count cannot go to it.
    waits(t, { s1: ['r1', 'r2'] })
    expect(activityJobs(t)).toHaveLength(1)

    // The device hands over the new activity's token, which then hears what changed.
    t.push.target!.activity = { start: START, update: NEW }
    t.notifier.deviceChanged()
    t.advance(1_000)
    expect(activityJobs(t).at(-1)).toMatchObject({ action: 'update', count: 2 })
    waits(t, {})
    expect(activityJobs(t).at(-1)).toMatchObject({ action: 'end', count: 0 })
  })

  it('starts another once the device ended the one it had', () => {
    const t = setup({ activity: { start: START } })
    waits(t, { s1: ['r1'] })
    t.push.target!.activity = { start: START, update: NEW }
    t.notifier.deviceChanged()
    t.advance(1_000)
    // The app, in front with nothing waiting, ended it and took its token back.
    t.push.target!.activity = { start: START }
    t.notifier.deviceChanged()
    waits(t, { s1: ['r1', 'r2'] })
    expect(activityJobs(t).map((job) => job.action)).toEqual(['start', 'start'])
  })

  it('renews one that did not change before it goes stale, at the low priority', () => {
    const t = setup({ activity: { start: START } })
    waits(t, { s1: ['r1'] })
    t.push.target!.activity = { start: START, update: NEW }
    t.notifier.deviceChanged()
    t.advance(4 * 60_000)
    expect(activityJobs(t)).toMatchObject([
      { action: 'start' },
      { action: 'update', count: 1, low: true, staleS: 300 },
    ])
  })
})

function catchUpDevice(
  overrides: Partial<DevicePush> = {},
  id = 'phone',
): { id: string; push: DevicePush } {
  return {
    id,
    push: {
      target: { apns: { token: APNS, environment: 'sandbox' } },
      choices: { ...DEFAULT_CHOICES, onlyAway: false },
      ...overrides,
    },
  }
}

describe('Notifier reminders', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('follows the switch of requests, waits while the user is away long, and goes once handled', () => {
    vi.useFakeTimers()
    const base = { ...DEFAULT_CHOICES, turnEnded: false, onlyAway: false }
    const on = catchUpDevice({ choices: { ...base, permission: true } }, 'on')
    const off = catchUpDevice({ choices: { ...base, permission: false, turnEnded: true } }, 'off')
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [on, off],
      showing: () => false,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })
    notifier.attention(
      parseAttention({
        kind: 'turn-ended',
        sessionId: 's1',
        reminder: { id: 'r1' },
        title: 'Time to look',
        body: '',
        front: { any: true, local: true, devices: [] },
      })!,
    )
    vi.advanceTimersByTime(20)
    expect(jobs).toMatchObject([{ deviceId: 'on', subject: 'reminder:s1', type: 'alert' }])
    vi.advanceTimersByTime(STALE_TURN_ALERT_MS + 1)
    expect(notifier.isJobValid(jobs[0]!)).toBe(true)
    notifier.seen('s1')
    expect(jobs.at(-1)).toMatchObject({ event: { kind: 'withdraw', sessionId: 's1' } })
    expect(notifier.isJobValid(jobs[0]!)).toBe(false)
  })
})

describe('Notifier away catch-up window and stale alert guards', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('replays recent unseen turn-ended notices within the 5-minute handoff window with original occurredAt', () => {
    vi.useFakeTimers()
    const start = 1_762_560_000_000
    vi.setSystemTime(start)
    const device = catchUpDevice({ choices: { ...DEFAULT_CHOICES, onlyAway: true } })
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [device],
      showing: () => false,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    notifier.setPresent(true)
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-recent',
      title: 'Recent session',
      body: 'Finished cleanly',
      inFront: false,
      devices: [],
    })
    vi.advanceTimersByTime(20)
    expect(jobs).toEqual([])

    // Stepping away 3 minutes later still catches up with the original occurredAt timestamp.
    vi.advanceTimersByTime(3 * 60_000)
    notifier.setPresent(false)
    vi.advanceTimersByTime(20)

    const alerts = jobs.filter((job) => job.type === 'alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      type: 'alert',
      subject: 's-recent',
      event: { kind: 'turn-ended', sessionId: 's-recent' },
      occurredAt: start,
    })
    notifier.stop()
  })

  it('does not replay hours-old unseen turn-ended/error/routine-ended notices when leaving, while still replaying waiting permissions', () => {
    vi.useFakeTimers()
    const start = 1_762_560_000_000
    vi.setSystemTime(start)
    const device = catchUpDevice({
      choices: { ...DEFAULT_CHOICES, onlyAway: true, routines: true },
    })
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [device],
      showing: () => false,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    notifier.setPresent(true)
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-old-turn',
      title: 'Old finished session',
      body: 'Done hours ago',
      inFront: false,
      devices: [],
    })
    notifier.attention({
      kind: 'error',
      sessionId: 's-old-err',
      title: 'Old errored session',
      body: 'Failed hours ago',
      inFront: false,
      devices: [],
    })
    notifier.attention({
      kind: 'routine-ended',
      sessionId: 's-old-routine',
      title: 'Old routine',
      body: 'Routine done hours ago',
      inFront: false,
      devices: [],
    })
    notifier.attention({
      kind: 'permission',
      sessionId: 's-waiting',
      title: 'Still waiting',
      body: 'Wants to run pnpm test',
      requestId: 'req-wait',
      inFront: false,
      devices: [],
    })
    notifier.setWaiting({ 's-waiting': ['req-wait'] })
    vi.advanceTimersByTime(20)
    expect(jobs).toEqual([])

    // Two hours later the user leaves the desktop: only the still-waiting permission replays.
    vi.advanceTimersByTime(2 * 60 * 60_000)
    notifier.setPresent(false)
    vi.advanceTimersByTime(20)

    const alerts = jobs.filter((job) => job.type === 'alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      type: 'alert',
      subject: 's-waiting',
      event: { kind: 'permission', sessionId: 's-waiting', requestId: 'req-wait' },
      occurredAt: start,
    })
    notifier.stop()
  })

  it('replays the request of a session that still waits once a later one was answered', () => {
    vi.useFakeTimers()
    const device = catchUpDevice({ choices: { ...DEFAULT_CHOICES, onlyAway: true } })
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [device],
      showing: () => false,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    notifier.setPresent(true)
    for (const requestId of ['req-1', 'req-2']) {
      notifier.attention({
        kind: 'permission',
        sessionId: 's-1',
        title: 'Two requests',
        body: `Wants to run ${requestId}`,
        requestId,
        inFront: false,
        devices: [],
      })
    }
    notifier.setWaiting({ 's-1': ['req-1', 'req-2'] })
    // The later request is answered at the desktop; the earlier one still waits.
    notifier.setWaiting({ 's-1': ['req-1'] })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toEqual([])

    notifier.setPresent(false)
    vi.advanceTimersByTime(20)
    const alerts = jobs.filter((job) => job.type === 'alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      subject: 's-1',
      event: { kind: 'permission', sessionId: 's-1', requestId: 'req-1' },
    })
    notifier.stop()
  })

  it('drops stale turn-ended and routine-ended jobs in isJobValid after STALE_TURN_ALERT_MS', () => {
    vi.useFakeTimers()
    const start = 1_762_560_000_000
    vi.setSystemTime(start)
    const device = catchUpDevice({ choices: { ...DEFAULT_CHOICES, onlyAway: false } })
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [device],
      showing: () => false,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Build',
      body: 'Done',
      inFront: false,
      devices: [],
    })
    vi.advanceTimersByTime(20)
    const alertJob = jobs.find((job) => job.type === 'alert')!
    expect(notifier.isJobValid(alertJob)).toBe(true)

    // Still valid inside the away catch-up window.
    vi.advanceTimersByTime(AWAY_CATCHUP_MAX_AGE_MS)
    expect(notifier.isJobValid(alertJob)).toBe(true)

    // Dropped once older than STALE_TURN_ALERT_MS.
    vi.advanceTimersByTime(STALE_TURN_ALERT_MS)
    expect(notifier.isJobValid(alertJob)).toBe(false)

    // Marking the session seen clears open state and withdraws previously sent notices.
    notifier.seen('s-1')
    expect(jobs.some((job) => job.type === 'background' && job.subject === 's-1')).toBe(true)
    notifier.stop()
  })
})

describe('Huli: pacing what a device hears', () => {
  const turnEnded = (sessionId: string, extra: Partial<Attention> = {}): Attention => ({
    kind: 'turn-ended',
    sessionId,
    title: `${sessionId} done`,
    body: 'Done',
    inFront: false,
    devices: [],
    ...extra,
  })

  function paced(options: { foreground?: boolean } = {}) {
    let now = 50_000
    const jobs: PushJob[] = []
    const push: DevicePush = {
      target: { apns: { token: APNS, environment: 'production' } },
      choices: { ...DEFAULT_CHOICES, onlyAway: false },
    }
    const notifier = new Notifier({
      devices: () => [{ id: 'phone', push }],
      showing: () => false,
      foreground: () => options.foreground ?? false,
      send: (job) => jobs.push(job),
      mergeMs: 10,
      pacing: { cooldownMs: 60_000, perWindow: 3, windowMs: 60_000, quietTurnMs: 90_000 },
      now: () => now,
    })
    const advance = (ms: number) => {
      now += ms
      vi.advanceTimersByTime(ms)
    }
    const alerts = () => jobs.filter((job) => job.type === 'alert')
    return { notifier, advance, alerts }
  }

  it('tells no turn of a sub-session or sub-agent', () => {
    const t = paced()
    t.notifier.attention(turnEnded('child', { subtask: true }))
    t.advance(100)
    expect(t.alerts()).toEqual([])
  })

  it('merges the turns of one session that end within the cooldown into one notice after it', () => {
    const t = paced()
    t.notifier.attention(turnEnded('s1'))
    t.advance(20)
    expect(t.alerts()).toHaveLength(1)
    t.advance(5_000)
    t.notifier.attention(turnEnded('s1', { body: 'Second' }))
    t.advance(10_000)
    t.notifier.attention(turnEnded('s1', { body: 'Third' }))
    t.advance(20_000)
    expect(t.alerts()).toHaveLength(1)
    t.advance(30_000)
    expect(t.alerts()).toHaveLength(2)
    expect(t.alerts()[1]).toMatchObject({ body: 'Third' })
  })

  it('holds what passes the per-minute limit until there is room, but never a request', () => {
    const t = paced()
    for (const id of ['a', 'b', 'c', 'd']) t.notifier.attention(turnEnded(id))
    t.advance(20)
    expect(t.alerts().map((job) => job.subject)).toEqual(['a', 'b', 'c'])
    t.notifier.setWaiting({ p: ['r1'] })
    t.notifier.attention({
      kind: 'permission',
      sessionId: 'p',
      requestId: 'r1',
      title: 'Run tests?',
      body: 'pnpm test',
      inFront: false,
      devices: [],
    })
    t.advance(20)
    expect(t.alerts().map((job) => job.subject)).toEqual(['a', 'b', 'c', 'p'])
    t.advance(60_000)
    expect(t.alerts().map((job) => job.subject)).toEqual(['a', 'b', 'c', 'p', 'd'])
  })

  it('keeps quiet about a short turn the device started while its app is still open', () => {
    const open = paced({ foreground: true })
    open.notifier.promptedBy('phone', 's1')
    open.advance(20_000)
    open.notifier.attention(turnEnded('s1'))
    open.advance(20)
    expect(open.alerts()).toEqual([])
    // A long turn, or a turn the app left for, is told.
    open.advance(120_000)
    open.notifier.attention(turnEnded('s1'))
    open.advance(20)
    expect(open.alerts()).toHaveLength(1)

    const away = paced({ foreground: false })
    away.notifier.promptedBy('phone', 's1')
    away.notifier.attention(turnEnded('s1'))
    away.advance(20)
    expect(away.alerts()).toHaveLength(1)
  })
})

describe('Notifier foreground and background suppression', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('pushes approval alerts to a backgrounded device even when stale attention.devices still lists it', () => {
    vi.useFakeTimers()
    let inForeground = true
    const shown = new Set(['s-1'])
    const device = catchUpDevice()
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [device],
      showing: (id, sessionId) => id === device.id && inForeground && shown.has(sessionId),
      foreground: (id) => id === device.id && inForeground,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    // While foregrounded on `s-1`, the device sees the approval inline and gets no push alert.
    notifier.attention({
      kind: 'permission',
      sessionId: 's-1',
      title: 'Deploy server',
      body: 'Wants to run whoami',
      requestId: 'req-fg-before-bg',
      inFront: true,
      devices: [device.id],
    })
    notifier.setWaiting({ 's-1': ['req-fg-before-bg'] })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toEqual([])

    // Simulates iOS entering background with `pace`: `foreground` and `showing` become false,
    // while `shown` stays retained for Live Activity and agent-host still reports stale `devices`.
    inForeground = false
    notifier.attention({
      kind: 'permission',
      sessionId: 's-1',
      title: 'Deploy server',
      body: 'Wants to run ssh prod',
      requestId: 'req-bg-1',
      inFront: true,
      devices: [device.id],
    })
    notifier.setWaiting({ 's-1': ['req-fg-before-bg', 'req-bg-1'] })
    vi.advanceTimersByTime(20)

    const alerts = jobs.filter((job) => job.type === 'alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      deviceId: device.id,
      subject: 's-1',
      type: 'alert',
      title: 'Deploy server',
      body: 'Wants to run ssh prod',
      event: { kind: 'permission', sessionId: 's-1', requestId: 'req-bg-1' },
    })

    // Also verifies away catch-up delivers to a backgrounded device with stale attention.devices.
    const awayDevice = catchUpDevice(
      { choices: { ...DEFAULT_CHOICES, onlyAway: true } },
      'phone-away',
    )
    const awayJobs: PushJob[] = []
    const awayNotifier = new Notifier({
      devices: () => [awayDevice],
      showing: () => false,
      foreground: () => false,
      send: (job) => awayJobs.push(job),
      mergeMs: 10,
    })
    awayNotifier.setPresent(true)
    awayNotifier.attention({
      kind: 'permission',
      sessionId: 's-2',
      title: 'Run migration',
      body: 'Wants to run pnpm migrate',
      requestId: 'req-bg-2',
      inFront: true,
      devices: [awayDevice.id],
    })
    awayNotifier.setWaiting({ 's-2': ['req-bg-2'] })
    vi.advanceTimersByTime(20)
    expect(awayJobs.filter((job) => job.type === 'alert')).toEqual([])

    awayNotifier.setPresent(false)
    vi.advanceTimersByTime(20)
    expect(awayJobs.filter((job) => job.type === 'alert')).toMatchObject([
      {
        deviceId: awayDevice.id,
        subject: 's-2',
        type: 'alert',
        event: { kind: 'permission', sessionId: 's-2', requestId: 'req-bg-2' },
      },
    ])

    notifier.stop()
    awayNotifier.stop()
  })

  it('suppresses approval alerts while a device is foregrounded and viewing the session', () => {
    vi.useFakeTimers()
    const inForeground = true
    const shown = new Set(['s-1'])
    const phone = catchUpDevice({}, 'phone')
    const tablet = catchUpDevice({}, 'tablet')
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [phone, tablet],
      showing: (id, sessionId) => id === phone.id && inForeground && shown.has(sessionId),
      foreground: (id) => (id === phone.id || id === tablet.id) && inForeground,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    // `phone` is foregrounded and showing `s-1` (both `showing()` and `attention.devices` match);
    // `tablet` is foregrounded and present in `attention.devices` (e.g. viewing via `bots.show`).
    notifier.attention({
      kind: 'permission',
      sessionId: 's-1',
      title: 'Deploy server',
      body: 'Wants to run ssh prod',
      requestId: 'req-fg-1',
      inFront: true,
      devices: [phone.id, tablet.id],
    })
    notifier.setWaiting({ 's-1': ['req-fg-1'] })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toEqual([])

    // Live `showing()` also suppresses even when `attention.devices` has not caught up yet.
    notifier.attention({
      kind: 'permission',
      sessionId: 's-1',
      title: 'Deploy server',
      body: 'Wants to run ls',
      requestId: 'req-fg-2',
      inFront: false,
      devices: [],
    })
    notifier.setWaiting({ 's-1': ['req-fg-1', 'req-fg-2'] })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toMatchObject([
      {
        deviceId: tablet.id,
        subject: 's-1',
        type: 'alert',
        event: { kind: 'permission', sessionId: 's-1', requestId: 'req-fg-2' },
      },
    ])

    notifier.stop()
  })

  it('pushes turn-ended alerts to a backgrounded device even when stale attention.inFront/devices are true (#5024)', () => {
    vi.useFakeTimers()
    let inForeground = true
    const shown = new Set(['s-1'])
    const phone = catchUpDevice({}, 'phone')
    const jobs: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [phone],
      showing: (id, sessionId) => id === phone.id && inForeground && shown.has(sessionId),
      foreground: (id) => id === phone.id && inForeground,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    // While foregrounded on `s-1`, turn-ended is seen inline and suppressed.
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Fix auth bug',
      body: 'Done',
      inFront: true,
      localInFront: false,
      devices: [phone.id],
    })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toEqual([])

    // iOS backgrounds/locks and sends `pace`: `foreground`/`showing` become false, while
    // `agent-host` keeps the port open so `front` still reports `any: true, local: false, devices: [phone]`.
    inForeground = false
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Fix auth bug',
      body: 'Turn completed while locked',
      inFront: true,
      localInFront: false,
      devices: [phone.id],
    })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toMatchObject([
      {
        deviceId: phone.id,
        subject: 's-1',
        type: 'alert',
        title: 'Fix auth bug',
        body: 'Turn completed while locked',
        event: { kind: 'turn-ended', sessionId: 's-1' },
      },
    ])

    // Legacy `front` without explicit `localInFront` also delivers when only backgrounded devices are listed.
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-2',
      title: 'Legacy front payload',
      body: 'Done',
      inFront: true,
      devices: [phone.id],
    })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert' && job.subject === 's-2')).toMatchObject([
      {
        deviceId: phone.id,
        subject: 's-2',
        type: 'alert',
        event: { kind: 'turn-ended', sessionId: 's-2' },
      },
    ])

    // Away catch-up also works for `onlyAway` devices when a turn ends while backgrounded.
    const awayPhone = catchUpDevice(
      { choices: { ...DEFAULT_CHOICES, onlyAway: true } },
      'phone-away',
    )
    const awayJobs: PushJob[] = []
    const awayNotifier = new Notifier({
      devices: () => [awayPhone],
      showing: () => false,
      foreground: () => false,
      send: (job) => awayJobs.push(job),
      mergeMs: 10,
    })
    awayNotifier.setPresent(true)
    awayNotifier.attention({
      kind: 'turn-ended',
      sessionId: 's-3',
      title: 'Refactor',
      body: 'Completed',
      inFront: true,
      localInFront: false,
      devices: [awayPhone.id],
    })
    vi.advanceTimersByTime(20)
    expect(awayJobs.filter((job) => job.type === 'alert')).toEqual([])

    awayNotifier.setPresent(false)
    vi.advanceTimersByTime(20)
    expect(awayJobs.filter((job) => job.type === 'alert')).toMatchObject([
      {
        deviceId: awayPhone.id,
        subject: 's-3',
        type: 'alert',
        event: { kind: 'turn-ended', sessionId: 's-3' },
      },
    ])

    notifier.stop()
    awayNotifier.stop()
  })

  it('suppresses turn-ended alerts when a local window or another foreground device is viewing the session (#5024)', () => {
    vi.useFakeTimers()
    const phone = catchUpDevice({}, 'phone')
    const tablet = catchUpDevice({}, 'tablet')
    const jobs: PushJob[] = []
    let tabletForeground = false
    let tabletShowing = false
    const notifier = new Notifier({
      devices: () => [phone, tablet],
      showing: (id, sessionId) => id === tablet.id && tabletShowing && sessionId === 's-1',
      foreground: (id) => id === tablet.id && tabletForeground,
      send: (job) => jobs.push(job),
      mergeMs: 10,
    })

    // 1. Local desktop window is viewing the session (even if a backgrounded phone is also in `devices`).
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Local window active',
      body: 'Done',
      inFront: true,
      localInFront: true,
      devices: [phone.id],
    })
    // 2. Legacy local-only payload (`inFront: true`, no `localInFront`, empty `devices`).
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-2',
      title: 'Legacy local window',
      body: 'Done',
      inFront: true,
      devices: [],
    })
    // 3. Another device (`tablet`) is actively foregrounded and listed in `attention.devices`.
    tabletForeground = true
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-3',
      title: 'Tablet active',
      body: 'Done',
      inFront: true,
      localInFront: false,
      devices: [phone.id, tablet.id],
    })
    // 4. Another device (`tablet`) is live-showing `s-1` even before `attention.devices` catches up.
    tabletShowing = true
    notifier.attention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Tablet live showing',
      body: 'Done',
      inFront: false,
      localInFront: false,
      devices: [],
    })
    vi.advanceTimersByTime(20)
    expect(jobs.filter((job) => job.type === 'alert')).toEqual([])

    notifier.stop()
  })

  it('says a turn that left background tasks has replied, not that it is done (#9931)', () => {
    const ended = { kind: 'turn-ended', sessionId: 's-1', title: 'Build', body: 'Started it.' }
    expect(parseAttention({ ...ended, backgroundTasks: 2 })?.body).toBe(
      'Replied, 2 background tasks still running \u00b7 Started it.',
    )
    expect(parseAttention(ended)?.body).toBe('Started it.')
  })

  it('takes what a text is made of only as it knows it, and only for its own kind', () => {
    const parsed = (kind: string, parts: unknown) =>
      parseAttention({ kind, sessionId: 's-1', title: 'Build', body: 'Text', parts })?.parts
    const run = { kind: 'run', command: 'ls', moreLines: 2 }
    const ended = {
      kind: 'turn-ended',
      session: 'Build',
      done: true,
      reply: 'Started it.',
      changedFiles: 3,
      backgroundTasks: 1,
    }
    expect(parsed('permission', run)).toEqual(run)
    expect(parsed('turn-ended', ended)).toEqual(ended)
    expect(parsed('turn-ended', { ...ended, reply: undefined, reason: 'refusal' })).toMatchObject({
      reason: 'refusal',
    })
    expect(parsed('permission', ended)).toBeUndefined()
    expect(parsed('turn-ended', run)).toBeUndefined()
    expect(parsed('error', run)).toBeUndefined()
    expect(parsed('permission', { ...run, moreLines: -1, extra: 'x' })).toEqual({
      kind: 'run',
      command: 'ls',
    })
    expect(parsed('permission', { kind: 'run', command: 'x'.repeat(401) })).toEqual({ kind: 'run' })
    for (const bad of [null, 'run', [], { kind: 'other' }, { kind: 'use' }, { kind: 'ask' }]) {
      expect(parsed('permission', bad)).toBeUndefined()
    }
    expect(parsed('turn-ended', { kind: 'turn-ended', reason: 'toString' })).toBeUndefined()
  })

  it('parses front.local into Attention.localInFront (#5024)', () => {
    const withLocalFalse = parseAttention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Done',
      body: 'Finished',
      front: { any: true, local: false, devices: ['phone'] },
    })
    expect(withLocalFalse).toMatchObject({
      kind: 'turn-ended',
      sessionId: 's-1',
      inFront: true,
      localInFront: false,
      devices: ['phone'],
    })

    const withLocalTrue = parseAttention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Done',
      body: 'Finished',
      front: { any: true, local: true, devices: [] },
    })
    expect(withLocalTrue).toMatchObject({
      inFront: true,
      localInFront: true,
      devices: [],
    })

    const legacy = parseAttention({
      kind: 'turn-ended',
      sessionId: 's-1',
      title: 'Done',
      body: 'Finished',
      front: { any: true, devices: ['phone'] },
    })
    expect(legacy).toMatchObject({ inFront: true, devices: ['phone'] })
    expect(legacy?.localInFront).toBeUndefined()
  })
})
