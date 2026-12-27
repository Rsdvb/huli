import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentPrimitives } from '@shared/remote/primitives'
import { DEFAULT_CHOICES, parsePushRequest, type NotificationChoices } from '@shared/remote/push'
import { importRelayKey, newRelaySeed, relayHostId } from '@shared/remote/relay'
import { DeviceStore } from './devices'
import { DeviceNotifications, parseAttention, parseProgress } from './notifications'
import { Notifier, type PushJob } from './notifier'

describe('parseProgress', () => {
  const entry = {
    title: 'Fix the form',
    agent: 'Codex',
    phase: 'command',
    step: 'pnpm test',
    plan: { done: 1, total: 2, current: null },
    startedAt: 1000,
    endedAt: null,
    subagents: 1,
    waiting: 0,
  }

  it('takes the sessions at work as the agent host sends them', () => {
    expect(parseProgress({ s1: entry })).toEqual({ s1: entry })
    expect(parseProgress({})).toEqual({})
  })

  it('refuses a message with any entry that is not one', () => {
    for (const bad of [
      { ...entry, phase: 'dancing' },
      { ...entry, title: 'x'.repeat(4001) },
      { ...entry, startedAt: -1 },
      { ...entry, subagents: 1.5 },
      { ...entry, plan: { done: 3, total: 2, current: null } },
      { ...entry, plan: 'half' },
      { ...entry, waiting: undefined },
    ]) {
      expect(parseProgress({ s1: bad })).toBeNull()
    }
    expect(parseProgress({ '': entry })).toBeNull()
    expect(parseProgress([entry])).toBeNull()
    expect(parseProgress(null)).toBeNull()
  })

  it('keeps a session id a key, whatever it is', () => {
    const parsed = parseProgress(JSON.parse(`{"__proto__": ${JSON.stringify(entry)}}`))!
    expect(Object.getPrototypeOf(parsed)).toBeNull()
    expect(parsed['__proto__']).toEqual(entry)
  })
})

const base = { kind: 'permission', sessionId: 's1', title: 'Fix the form', body: 'Asks which' }

describe('parseAttention', () => {
  it('takes a question a notification may answer', () => {
    const attention = parseAttention({
      ...base,
      request: { id: 'r1', question: { choices: ['Tabs', 'Spaces'], text: true } },
    })
    expect(attention).toMatchObject({
      requestId: 'r1',
      question: { choices: ['Tabs', 'Spaces'], text: true },
    })
    expect(attention).not.toHaveProperty('actions')
  })

  it('drops a question that is not one, keeping the request', () => {
    const questions = [
      { choices: ['a', 'b', 'c', 'd', 'e'], text: false },
      { choices: ['x'.repeat(41)], text: false },
      { choices: [''], text: false },
      { choices: [1], text: false },
      { choices: [], text: false },
      { choices: ['a'] },
      'Tabs',
    ]
    for (const question of questions) {
      const attention = parseAttention({ ...base, request: { id: 'r1', question } })
      expect(attention).toMatchObject({ requestId: 'r1' })
      expect(attention).not.toHaveProperty('question')
    }
  })

  it('offers no question beside one-time answers', () => {
    const attention = parseAttention({
      ...base,
      request: {
        id: 'r1',
        allow: { optionId: 'allow', name: 'Allow' },
        question: { choices: ['Tabs'], text: false },
      },
    })
    expect(attention).toMatchObject({ actions: { allow: { optionId: 'allow', label: 'Allow' } } })
    expect(attention).not.toHaveProperty('question')
  })

  it("Huli: marks a sub-session's or sub-agent's turn, which no phone hears of", () => {
    const sub = parseAttention({ ...base, kind: 'turn-ended', soundScenario: 'subtask' })
    expect(sub).toMatchObject({ kind: 'turn-ended', subtask: true })
    const own = parseAttention({ ...base, kind: 'turn-ended', soundScenario: 'bot' })
    expect(own).not.toHaveProperty('subtask')
  })

  it('takes a plan limit by its agent and window, without a session', () => {
    const limit = { kind: 'plan-limit', title: 'Claude Code · 5-hour limit 92% used', body: 'Soon' }
    expect(parseAttention({ ...limit, agentId: 'claude-code', window: 'five_hour' })).toEqual({
      ...limit,
      agentId: 'claude-code',
      window: 'five_hour',
      inFront: false,
      devices: [],
    })
    expect(parseAttention({ ...limit, agentId: 'claude-code' })).toBeNull()
    expect(parseAttention({ ...limit, window: 'five_hour', sessionId: 's1' })).toBeNull()
    expect(parseAttention({ ...limit, agentId: 'claude-code', window: 'x'.repeat(201) })).toBeNull()
    // The host's notice, whose key names the account, then the window.
    const notice = { ...limit, agentId: 'claude-code', level: 'near', usedPercent: 92 }
    expect(
      parseAttention({ ...notice, key: 'claude-code:me@example.com:five_hour' }),
    ).toMatchObject({ agentId: 'claude-code', window: 'five_hour' })
    expect(parseAttention({ ...notice, key: 'claude-code:me@example.com:' })).toBeNull()
  })
})

describe('a plan limit on the devices', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const target = { apns: { token: 'ab'.repeat(32), environment: 'sandbox' as const } }

  function device(choices: Partial<NotificationChoices>) {
    const sent: PushJob[] = []
    const notifier = new Notifier({
      devices: () => [
        { id: 'phone', push: { target, choices: { ...DEFAULT_CHOICES, ...choices } } },
      ],
      showing: () => false,
      send: (job) => sent.push(job),
      mergeMs: 10,
    })
    return { notifier, sent }
  }

  const attention = {
    kind: 'plan-limit' as const,
    agentId: 'claude-code',
    window: 'five_hour',
    title: 'Claude Code · 5-hour limit 92% used',
    body: 'Resets in 2 h',
    inFront: false,
    devices: [],
  }

  it('reaches a device that keeps the default choices, tagged by agent and window', () => {
    const { notifier, sent } = device({})
    notifier.attention(attention)
    vi.advanceTimersByTime(10)
    expect(sent).toEqual([
      {
        deviceId: 'phone',
        subject: 'limits:claude-code:five_hour',
        type: 'alert',
        event: { kind: 'plan-limit', agentId: 'claude-code', window: 'five_hour' },
        title: attention.title,
        body: attention.body,
        // When the limit was reached, which the alert's freshness is judged by.
        occurredAt: expect.any(Number),
      },
    ])
  })

  it('reaches no device that turned it off, nor one held back while the user is at the app', () => {
    const off = device({ limits: false })
    off.notifier.attention(attention)
    vi.advanceTimersByTime(10)
    expect(off.sent).toEqual([])

    const away = device({ onlyAway: true })
    away.notifier.setPresent(true)
    away.notifier.attention(attention)
    vi.advanceTimersByTime(10)
    expect(away.sent).toEqual([])
  })
})

describe('the end of an activity while the host has no access token', () => {
  const UPDATE = 'c3'.repeat(32)
  const dirs: string[] = []

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  async function setup() {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'kite-notifications-'))
    dirs.push(dir)
    const devices = await DeviceStore.load(dir, () => {})
    const key = await importRelayKey(await newRelaySeed())
    const deviceKey = await currentPrimitives().generateKeyPair(false)
    const { id } = (await devices.add({
      publicKey: Buffer.from(deviceKey.publicKey).toString('base64'),
      name: 'iPhone',
      kind: 'ios',
      platform: 'ios',
      model: 'iPhone 17 Pro',
    }))!
    const t = {
      token: 'access-token' as string | null,
      account: 'account-1' as string | null,
      events: [] as string[],
    }
    const notifications = new DeviceNotifications({
      devices,
      key,
      hostId: await relayHostId(key.publicKey),
      url: 'https://push.example.test',
      hostName: () => 'Studio',
      token: () => t.token,
      account: () => t.account,
      showing: () => false,
      foreground: () => false,
      tell: () => {},
      storeKey: randomBytes(32),
      log: () => {},
      fetch: async (_, init) => {
        const { push } = parsePushRequest(init!.body as string)!
        if (push.type === 'liveactivity') t.events.push(push.event)
        return Response.json({ ok: true })
      },
      mergeMs: 5,
    })
    const target = (update: string) => ({
      apns: { token: 'a1'.repeat(32), environment: 'production' as const },
      activity: { start: 'b2'.repeat(32), update },
    })
    // The activity the host starts, whose token the device then hands over.
    await notifications.update(id, { target: target('99'.repeat(32)) })
    notifications.setWaiting({ s1: ['r1'] })
    await expect.poll(() => t.events).toEqual(['start'])
    await notifications.update(id, { target: target(UPDATE) })
    const kept = () => devices.push(id)?.target?.activity?.update
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
    await settle()
    return { t, notifications, kept, settle }
  }

  it('keeps its token until the end goes, once the host is signed in again', async () => {
    const { t, notifications, kept, settle } = await setup()
    t.token = null
    notifications.setWaiting({})
    await settle()
    expect(kept()).toBe(UPDATE)
    expect(t.events).toEqual(['start'])
    t.token = 'access-token-2'
    notifications.tokenChanged()
    await expect.poll(() => t.events).toEqual(['start', 'end'])
    await expect.poll(kept).toBeUndefined()
    // The next request starts another.
    notifications.setWaiting({ s1: ['r2'] })
    await expect.poll(() => t.events).toEqual(['start', 'end', 'start'])
    notifications.stop()
  })

  it('goes on with the activity when a request waits again before the end went', async () => {
    const { t, notifications, kept, settle } = await setup()
    t.token = null
    notifications.setWaiting({})
    await settle()
    notifications.setWaiting({ s1: ['r2'] })
    await settle()
    t.token = 'access-token-2'
    notifications.tokenChanged()
    notifications.setWaiting({ s1: ['r2'], s2: ['r3'] })
    await expect.poll(() => t.events).toEqual(['start', 'update'])
    expect(kept()).toBe(UPDATE)
    notifications.stop()
  })

  it('lets the end and its token go when the user signs out', async () => {
    const { t, notifications, kept, settle } = await setup()
    t.token = null
    notifications.setWaiting({})
    await settle()
    t.account = null
    notifications.accountChanged()
    await expect.poll(kept).toBeUndefined()
    t.account = 'account-2'
    t.token = 'access-token-2'
    notifications.tokenChanged()
    await settle()
    expect(t.events).toEqual(['start'])
    notifications.stop()
  })
})
