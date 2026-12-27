import { describe, expect, it, vi } from 'vitest'
import * as requestLog from '@shared/log/requests'
import { currentPrimitives } from '@shared/remote/primitives'
import {
  DEFAULT_CHOICES,
  decodeSealed,
  openPush,
  parsePushRequest,
  pushRequestText,
  pushTag,
  type DevicePush,
  type PushContent,
} from '@shared/remote/push'
import {
  importRelayKey,
  newRelaySeed,
  relayHostId,
  verifyRelaySignature,
} from '@shared/remote/relay'
import type { PushJob } from './notifier'
import {
  DEFERRED_END_TTL_MS,
  IMPORTANT_ALERT_TTL_S,
  MAX_DEFERRED_ENDS,
  PushSender,
  TURN_ALERT_TTL_S,
  type DeferredEndDropReason,
} from './push-sender'

const URL = 'https://push.example.test'
const DEVICE_TOKEN = 'a1'.repeat(32)
const ACCESS_TOKEN = 'secret-access-token'

async function setup(answers: (number | Error)[], push: Partial<DevicePush> = {}) {
  const key = await importRelayKey(await newRelaySeed())
  const hostId = await relayHostId(key.publicKey)
  const device = await currentPrimitives().generateKeyPair(false)
  const devicePush: DevicePush = {
    target: { apns: { token: DEVICE_TOKEN, environment: 'sandbox' } },
    choices: DEFAULT_CHOICES,
    ...push,
  }
  const requests: { url: string; headers: Record<string, string>; body: string }[] = []
  const logs: string[] = []
  let done: () => void = () => {}
  const finished = new Promise<void>((resolve) => (done = resolve))
  const sender = new PushSender({
    url: URL,
    key,
    hostId,
    hostName: () => 'Studio',
    token: () => ACCESS_TOKEN,
    device: (id) =>
      id === 'phone'
        ? { publicKey: Buffer.from(device.publicKey).toString('base64'), push: devicePush }
        : null,
    unregistered: () => {},
    log: (level, message) => logs.push(`${level}: ${message}`),
    retry: { firstMs: 1, maxMs: 5, attempts: 3 },
    fetch: async (input, init) => {
      requests.push({
        url: String(input),
        headers: init!.headers as Record<string, string>,
        body: init!.body as string,
      })
      const answer = answers.shift() ?? 200
      if (answers.length === 0) done()
      if (answer instanceof Error) throw answer
      const error = answer === 410 ? 'unregistered' : answer === 502 ? 'apns' : 'malformed'
      return Response.json(answer === 200 ? { ok: true } : { error }, { status: answer })
    },
  })
  return { sender, key, hostId, device, requests, logs, finished }
}

const job: PushJob = {
  deviceId: 'phone',
  subject: 's1',
  type: 'alert',
  event: {
    kind: 'permission',
    sessionId: 's1',
    requestId: 'r1',
    actions: { allow: { optionId: 'allow', label: 'Allow' } },
  },
  title: 'Fix the login form',
  body: 'Wants to run pnpm test',
}

async function opened(t: Awaited<ReturnType<typeof setup>>, body: string): Promise<PushContent> {
  const request = parsePushRequest(body)!
  const envelope = decodeSealed(request.push.sealed)!
  const content = (await openPush(envelope, t.device))!
  expect(await verifyRelaySignature(t.key.publicKey, content.signature, content.signed)).toBe(true)
  return JSON.parse(new TextDecoder().decode(content.body)) as PushContent
}

describe('sending a push', () => {
  it('posts the content sealed to the device, the request signed with the host key', async () => {
    const t = await setup([200])
    t.sender.send(job)
    await t.finished
    const [request] = t.requests
    expect(request!.url).toBe(`${URL}/v1/push`)
    expect(request!.headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`)
    const signature = Buffer.from(request!.headers['Kettu-Signature']!, 'base64url')
    const signed = pushRequestText(URL, t.hostId, request!.body)
    expect(await verifyRelaySignature(t.key.publicKey, signature, signed)).toBe(true)
    const parsed = parsePushRequest(request!.body)!
    const tag = await pushTag(t.device.publicKey, t.hostId, 's1')
    expect(parsed).toMatchObject({
      token: DEVICE_TOKEN,
      environment: 'sandbox',
      push: { type: 'alert', collapse: tag },
    })
    expect(await opened(t, request!.body)).toMatchObject({
      v: 1,
      host: t.hostId,
      hostName: 'Studio',
      tag,
      title: 'Fix the login form',
      body: 'Wants to run pnpm test',
      kind: 'permission',
      sessionId: 's1',
      requestId: 'r1',
      actions: { allow: { optionId: 'allow', label: 'Allow' } },
    })
  })

  it('Huli: pushes nothing more to a token Apple refused, and logs which token and why', async () => {
    const t = await setup([410])
    t.sender.send(job)
    await t.finished
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(t.logs.some((line) => line.includes('device token (sandbox) of device phone'))).toBe(
      true,
    )
    expect(t.sender.isRefused(DEVICE_TOKEN)).toBe(true)
    t.sender.send({ ...job, subject: 's2' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(t.requests).toHaveLength(1)
  })

  it('leaves out the title, the text and the answers for a device without details', async () => {
    const t = await setup([200], { choices: { ...DEFAULT_CHOICES, details: false } })
    t.sender.send(job)
    await t.finished
    const content = await opened(t, t.requests[0]!.body)
    expect(content).not.toHaveProperty('title')
    expect(content).not.toHaveProperty('body')
    expect(content).not.toHaveProperty('actions')
    expect(content).toMatchObject({ kind: 'permission', sessionId: 's1', requestId: 'r1' })
  })

  it('carries a question to answer only to a device that wants details', async () => {
    const asks: PushJob = {
      ...job,
      event: {
        kind: 'permission',
        sessionId: 's1',
        requestId: 'r1',
        question: { choices: ['Tabs', 'Spaces'], text: true },
      },
    }
    const t = await setup([200])
    t.sender.send(asks)
    await t.finished
    expect(await opened(t, t.requests[0]!.body)).toMatchObject({
      question: { choices: ['Tabs', 'Spaces'], text: true },
    })
    const quiet = await setup([200], { choices: { ...DEFAULT_CHOICES, details: false } })
    quiet.sender.send(asks)
    await quiet.finished
    const content = await opened(quiet, quiet.requests[0]!.body)
    expect(content).not.toHaveProperty('question')
    expect(content).toMatchObject({ kind: 'permission', requestId: 'r1' })
  })

  it("seals a turn's activity state to its own token, timed as the notifier asks", async () => {
    const FOLLOW = 'd4'.repeat(32)
    const START = 'c3'.repeat(32)
    const target = {
      apns: { token: DEVICE_TOKEN, environment: 'sandbox' as const },
      activity: { start: START, progress: { token: FOLLOW, sessionId: 's1' } },
    }
    const progress = (
      action: 'start' | 'update' | 'end',
      low: boolean,
    ): Extract<PushJob, { type: 'progress' }> => ({
      deviceId: 'phone',
      subject: 'progress',
      type: 'progress',
      action,
      low,
      staleS: 1800,
      lingerS: 900,
      state: {
        title: 'Fix the login form',
        sessionId: 's1',
        phase: 'command',
        agent: 'Claude Code',
        step: 'pnpm test',
        plan: { done: 1, total: 3, current: 'Write the test' },
        startedAt: 1000,
        subagents: 2,
        running: 1,
        waiting: 0,
      },
    })
    const t = await setup([200, 200, 200], { target })
    t.sender.send(progress('update', true))
    await expect.poll(() => t.requests.length).toBe(1)
    t.sender.send(progress('end', false))
    await expect.poll(() => t.requests.length).toBe(2)
    t.sender.send(progress('start', false))
    await t.finished
    const [update, end, start] = t.requests.map((request) => parsePushRequest(request.body)!)
    expect(update).toMatchObject({
      token: FOLLOW,
      push: { type: 'liveactivity', event: 'update', stale: 1800, low: true },
    })
    expect(end).toMatchObject({ token: FOLLOW, push: { event: 'end', dismiss: 900 } })
    expect(end!.push).not.toHaveProperty('low')
    expect(start).toMatchObject({ token: START, push: { event: 'start', stale: 1800 } })
    expect(await opened(t, t.requests[0]!.body)).toMatchObject({
      v: 1,
      kind: 'progress',
      format: 1,
      title: 'Fix the login form',
      sessionId: 's1',
      phase: 'command',
      step: 'pnpm test',
      plan: { done: 1, total: 3, current: 'Write the test' },
      subagents: 2,
    })
    const envelope = decodeSealed((start!.push as { attributes: string }).attributes)!
    const attributes = (await openPush(envelope, t.device))!
    expect(JSON.parse(new TextDecoder().decode(attributes.body))).toMatchObject({
      kind: 'activity',
      progress: true,
      sessionId: 's1',
    })
  })

  it('gives the activity of what waits a stale date, and ends it at once', async () => {
    const START = 'c3'.repeat(32)
    const UPDATE = 'e5'.repeat(32)
    const target = {
      apns: { token: DEVICE_TOKEN, environment: 'sandbox' as const },
      activity: { start: START, update: UPDATE },
    }
    const waiting = (
      action: 'start' | 'update' | 'end',
      low: boolean,
    ): Extract<PushJob, { type: 'activity' }> => ({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action,
      count: 1,
      sessionId: 's1',
      title: 'Fix the login form',
      staleS: 300,
      low,
    })
    const t = await setup([200, 200, 200], { target })
    t.sender.send(waiting('start', false))
    await expect.poll(() => t.requests.length).toBe(1)
    t.sender.send(waiting('update', true))
    await expect.poll(() => t.requests.length).toBe(2)
    t.sender.send(waiting('end', false))
    await t.finished
    const [start, update, end] = t.requests.map((request) => parsePushRequest(request.body)!)
    expect(start).toMatchObject({ token: START, push: { event: 'start', stale: 300 } })
    expect(update).toMatchObject({
      token: UPDATE,
      push: { event: 'update', stale: 300, low: true },
    })
    expect(end).toMatchObject({ token: UPDATE, push: { event: 'end' } })
    expect(end!.push).not.toHaveProperty('stale')
    expect(end!.push).not.toHaveProperty('dismiss')
  })

  it('tries again after the gateway or the network fails, and logs nothing of the push', async () => {
    const t = await setup([502, new TypeError('fetch failed'), 200])
    t.sender.send(job)
    await t.finished
    await expect.poll(() => t.requests.length).toBe(3)
    expect(t.logs).toEqual([])
    const t2 = await setup([502, 502, 502])
    t2.sender.send(job)
    await expect.poll(() => t2.logs.length).toBe(1)
    expect(t2.logs).toEqual(['warn: Gave up a notification for device phone after 3 tries: apns'])
  })

  it('记录推送从入队到网关接收的总耗时、网关耗时与重试次数', async () => {
    let clock = 5000
    const spy = vi.spyOn(requestLog, 'logDevicePush')
    try {
      const key = await importRelayKey(await newRelaySeed())
      const hostId = await relayHostId(key.publicKey)
      const device = await currentPrimitives().generateKeyPair(false)
      let done: () => void = () => {}
      const finished = new Promise<void>((resolve) => (done = resolve))
      let call = 0
      const sender = new PushSender({
        url: URL,
        key,
        hostId,
        hostName: () => 'Studio',
        token: () => ACCESS_TOKEN,
        device: () => ({
          publicKey: Buffer.from(device.publicKey).toString('base64'),
          push: {
            target: { apns: { token: DEVICE_TOKEN, environment: 'sandbox' } },
            choices: DEFAULT_CHOICES,
          },
        }),
        unregistered: () => {},
        log: () => {},
        now: () => clock,
        retry: { firstMs: 1, maxMs: 5, attempts: 3 },
        fetch: async () => {
          call++
          if (call === 1) {
            clock += 120
            return Response.json({ error: 'apns' }, { status: 502 })
          }
          clock += 85
          done()
          return Response.json({ ok: true }, { status: 200 })
        },
      })
      sender.send(job)
      await finished
      // 等待 attempt 返回后记录完成
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(spy).toHaveBeenCalledWith({
        device: 'phone',
        kind: 'alert',
        ms: 205,
        gatewayMs: 85,
        attempts: 2,
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('passes alert metadata on, and leaves it out without details', async () => {
    const t = await setup([200])
    t.sender.send({
      deviceId: 'phone',
      subject: 's-meta',
      type: 'alert',
      title: '导出格式确认',
      body: '需要同时导出 CSV 吗？',
      event: {
        kind: 'permission',
        sessionId: 's-meta',
        agentId: 'codex',
        requestId: 'req-meta',
        actionKind: 'question',
      },
    })
    await t.finished
    const shown = await opened(t, t.requests[0]!.body)
    expect(shown).toMatchObject({
      kind: 'permission',
      agentId: 'codex',
      actionKind: 'question',
    })

    const tPrivate = await setup([200], { choices: { ...DEFAULT_CHOICES, details: false } })
    tPrivate.sender.send({
      deviceId: 'phone',
      subject: 's-meta',
      type: 'alert',
      title: '机密标题',
      body: '机密正文',
      event: {
        kind: 'turn-ended',
        sessionId: 's-meta',
        agentId: 'claude-code',
        changedFiles: 4,
      },
    })
    await tPrivate.finished
    const redacted = await opened(tPrivate, tPrivate.requests[0]!.body)
    expect(redacted).toMatchObject({ kind: 'turn-ended', sessionId: 's-meta' })
    expect(redacted).not.toHaveProperty('title')
    expect(redacted).not.toHaveProperty('agentId')
    expect(redacted).not.toHaveProperty('changedFiles')
  })

  it('新推送取代正在退避重试中的同键旧推送时，立即中止旧重试并直接发送最新推送', async () => {
    const key = await importRelayKey(await newRelaySeed())
    const hostId = await relayHostId(key.publicKey)
    const device = await currentPrimitives().generateKeyPair(false)
    const sent: string[] = []
    let firstAttemptDone: () => void = () => {}
    const waitedFirst = new Promise<void>((resolve) => (firstAttemptDone = resolve))
    let secondSent: () => void = () => {}
    const finished = new Promise<void>((resolve) => (secondSent = resolve))

    const sender = new PushSender({
      url: URL,
      key,
      hostId,
      hostName: () => 'Studio',
      token: () => ACCESS_TOKEN,
      device: () => ({
        publicKey: Buffer.from(device.publicKey).toString('base64'),
        push: {
          target: {
            apns: { token: DEVICE_TOKEN, environment: 'sandbox' },
            activity: { start: 'b2'.repeat(32), update: 'c3'.repeat(32) },
          },
          choices: DEFAULT_CHOICES,
        },
      }),
      unregistered: () => {},
      log: () => {},
      // 设长退避，验证新推送无需等旧退避超时即可立即中断并发送。
      retry: { firstMs: 30_000, maxMs: 60_000, attempts: 3 },
      fetch: async (_input, init) => {
        const body = init!.body as string
        sent.push(body)
        if (sent.length === 1) {
          firstAttemptDone()
          return Response.json({ error: 'apns' }, { status: 502 })
        }
        secondSent()
        return Response.json({ ok: true }, { status: 200 })
      },
    })

    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'update',
      count: 1,
      sessionId: 's1',
      title: 'Old waiting',
      staleS: 300,
      low: false,
    })
    await waitedFirst
    // 稍微让出事件循环，使旧任务进入 30s 退避等待。
    await new Promise((resolve) => setTimeout(resolve, 10))

    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'end',
      count: 0,
      sessionId: null,
      title: null,
      staleS: 300,
      low: false,
    })
    await finished
    sender.stop()

    expect(sent).toHaveLength(2)
    expect(parsePushRequest(sent[0]!)!.push).toMatchObject({
      type: 'liveactivity',
      event: 'update',
    })
    expect(parsePushRequest(sent[1]!)!.push).toMatchObject({ type: 'liveactivity', event: 'end' })
  })

  it('发送前 shouldSend 返回 false 时放弃重试，且密文 at 保留入队时刻不被重试刷新', async () => {
    let clock = 10_000
    let stillValid = true
    const key = await importRelayKey(await newRelaySeed())
    const hostId = await relayHostId(key.publicKey)
    const device = await currentPrimitives().generateKeyPair(false)
    const bodies: string[] = []
    let firstDone: () => void = () => {}
    const waitedFirst = new Promise<void>((resolve) => (firstDone = resolve))

    const sender = new PushSender({
      url: URL,
      key,
      hostId,
      hostName: () => 'Studio',
      token: () => ACCESS_TOKEN,
      device: () => ({
        publicKey: Buffer.from(device.publicKey).toString('base64'),
        push: {
          target: { apns: { token: DEVICE_TOKEN, environment: 'sandbox' } },
          choices: DEFAULT_CHOICES,
        },
      }),
      unregistered: () => {},
      shouldSend: () => stillValid,
      log: () => {},
      now: () => clock,
      retry: { firstMs: 5, maxMs: 10, attempts: 3 },
      fetch: async (_input, init) => {
        bodies.push(init!.body as string)
        clock += 5000
        stillValid = false
        firstDone()
        return Response.json({ error: 'apns' }, { status: 502 })
      },
    })

    sender.send(job)
    await waitedFirst
    await new Promise((resolve) => setTimeout(resolve, 30))
    sender.stop()

    // 第一次失败后请求已失效，不应发起第二次重试。
    expect(bodies).toHaveLength(1)
    const envelope = decodeSealed(parsePushRequest(bodies[0]!)!.push.sealed)!
    const openedBody = (await openPush(envelope, device))!
    const parsed = JSON.parse(new TextDecoder().decode(openedBody.body)) as PushContent
    expect(parsed.at).toBe(10_000)
  })

  it('does not abort an in-flight Live Activity end when a new start arrives, and delivers end before start', async () => {
    const startToken = 'b2'.repeat(32)
    const oldUpdateToken = 'c3'.repeat(32)
    const key = await importRelayKey(await newRelaySeed())
    const hostId = await relayHostId(key.publicKey)
    const device = await currentPrimitives().generateKeyPair(false)
    const push: DevicePush = {
      target: {
        apns: { token: DEVICE_TOKEN, environment: 'sandbox' },
        activity: { start: startToken, update: oldUpdateToken },
      },
      choices: DEFAULT_CHOICES,
    }

    const events: { token: string; event: string; aborted: boolean }[] = []
    let releaseEnd: () => void = () => {}
    const endInFlight = new Promise<void>((resolve) => {
      releaseEnd = resolve
    })
    let endStarted: () => void = () => {}
    const waitEndStarted = new Promise<void>((resolve) => {
      endStarted = resolve
    })
    let startCompleted: () => void = () => {}
    const waitStartCompleted = new Promise<void>((resolve) => {
      startCompleted = resolve
    })

    const sender = new PushSender({
      url: URL,
      key,
      hostId,
      hostName: () => 'Studio',
      token: () => ACCESS_TOKEN,
      device: () => ({
        publicKey: Buffer.from(device.publicKey).toString('base64'),
        push,
      }),
      unregistered: () => {},
      log: () => {},
      retry: { firstMs: 5, maxMs: 10, attempts: 3 },
      fetch: async (_input, init) => {
        const parsed = parsePushRequest(init!.body as string)!
        const signal = init!.signal!
        const pushEvent = parsed.push.type === 'liveactivity' ? parsed.push.event : parsed.push.type
        if (pushEvent === 'end') {
          endStarted()
          await endInFlight
          events.push({ token: parsed.token, event: pushEvent, aborted: signal.aborted })
          return Response.json({ ok: true }, { status: 200 })
        }
        events.push({ token: parsed.token, event: pushEvent, aborted: signal.aborted })
        startCompleted()
        return Response.json({ ok: true }, { status: 200 })
      },
    })

    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'end',
      count: 0,
      sessionId: null,
      title: null,
      staleS: 300,
      low: false,
    })
    await waitEndStarted

    // Simulate dropActivityToken clearing update while `end` is still in flight, then a new `start`.
    push.target = {
      apns: { token: DEVICE_TOKEN, environment: 'sandbox' },
      activity: { start: startToken },
    }
    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'start',
      count: 1,
      sessionId: 's2',
      title: 'New request',
      staleS: 300,
      low: false,
    })

    // Give the event loop a tick to verify `start` stays queued behind the in-flight `end`.
    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(events).toEqual([])

    releaseEnd()
    await waitStartCompleted
    sender.stop()

    expect(events).toEqual([
      { token: oldUpdateToken, event: 'end', aborted: false },
      { token: startToken, event: 'start', aborted: false },
    ])
  })

  it('keeps in-flight end alive when cancel("activity") drops a queued start and reports activityStartNotSent', async () => {
    const startToken = 'b2'.repeat(32)
    const oldUpdateToken = 'c3'.repeat(32)
    const key = await importRelayKey(await newRelaySeed())
    const hostId = await relayHostId(key.publicKey)
    const device = await currentPrimitives().generateKeyPair(false)
    const delivered: string[] = []
    const notSent: PushJob[] = []
    let releaseEnd: () => void = () => {}
    const endGate = new Promise<void>((resolve) => {
      releaseEnd = resolve
    })
    let endStarted: () => void = () => {}
    const waitEndStarted = new Promise<void>((resolve) => {
      endStarted = resolve
    })
    let endDone: () => void = () => {}
    const waitEndDone = new Promise<void>((resolve) => {
      endDone = resolve
    })

    const sender = new PushSender({
      url: URL,
      key,
      hostId,
      hostName: () => 'Studio',
      token: () => ACCESS_TOKEN,
      device: () => ({
        publicKey: Buffer.from(device.publicKey).toString('base64'),
        push: {
          target: {
            apns: { token: DEVICE_TOKEN, environment: 'sandbox' },
            activity: { start: startToken, update: oldUpdateToken },
          },
          choices: DEFAULT_CHOICES,
        },
      }),
      unregistered: () => {},
      activityStartNotSent: (dropped) => notSent.push(dropped),
      log: () => {},
      fetch: async (_input, init) => {
        const parsed = parsePushRequest(init!.body as string)!
        const event = parsed.push.type === 'liveactivity' ? parsed.push.event : parsed.push.type
        if (event === 'end') {
          endStarted()
          await endGate
          expect(init!.signal!.aborted).toBe(false)
          delivered.push(`${event}:${parsed.token}`)
          endDone()
          return Response.json({ ok: true }, { status: 200 })
        }
        delivered.push(`${event}:${parsed.token}`)
        return Response.json({ ok: true }, { status: 200 })
      },
    })

    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'end',
      count: 0,
      sessionId: null,
      title: null,
      staleS: 300,
      low: false,
    })
    await waitEndStarted

    const queuedStart: PushJob = {
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'start',
      count: 1,
      sessionId: 's-cancel',
      title: 'Brief wait',
      staleS: 300,
      low: false,
    }
    sender.send(queuedStart)
    sender.cancel('phone', 'activity')
    expect(notSent).toEqual([queuedStart])

    releaseEnd()
    await waitEndDone
    await new Promise((resolve) => setTimeout(resolve, 15))
    sender.stop()

    expect(delivered).toEqual([`end:${oldUpdateToken}`])
  })

  it('coalesces a newer update over an in-flight update while preserving distinct end tokens', async () => {
    const startToken = 'b2'.repeat(32)
    const tokenA = 'c3'.repeat(32)
    const tokenB = 'd4'.repeat(32)
    const key = await importRelayKey(await newRelaySeed())
    const hostId = await relayHostId(key.publicKey)
    const device = await currentPrimitives().generateKeyPair(false)
    let currentUpdateToken = tokenA
    const delivered: { event: string; token: string; count?: number }[] = []
    let releaseFirst: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let firstStarted: () => void = () => {}
    const waitFirstStarted = new Promise<void>((resolve) => {
      firstStarted = resolve
    })
    let allDone: () => void = () => {}
    const waitAllDone = new Promise<void>((resolve) => {
      allDone = resolve
    })

    const sender = new PushSender({
      url: URL,
      key,
      hostId,
      hostName: () => 'Studio',
      token: () => ACCESS_TOKEN,
      device: () => ({
        publicKey: Buffer.from(device.publicKey).toString('base64'),
        push: {
          target: {
            apns: { token: DEVICE_TOKEN, environment: 'sandbox' },
            activity: { start: startToken, update: currentUpdateToken },
          },
          choices: DEFAULT_CHOICES,
        },
      }),
      unregistered: () => {},
      log: () => {},
      retry: { firstMs: 5, maxMs: 10, attempts: 2 },
      fetch: async (_input, init) => {
        const parsed = parsePushRequest(init!.body as string)!
        const event = parsed.push.type === 'liveactivity' ? parsed.push.event : parsed.push.type
        if (delivered.length === 0 && event === 'update') {
          firstStarted()
          await firstGate
          if (init!.signal!.aborted) throw new DOMException('Aborted', 'AbortError')
        }
        const envelope = decodeSealed(parsed.push.sealed)!
        const openedBody = (await openPush(envelope, device))!
        const content = JSON.parse(new TextDecoder().decode(openedBody.body)) as PushContent
        delivered.push({
          event,
          token: parsed.token,
          ...(content.kind === 'waiting' ? { count: content.count } : {}),
        })
        if (delivered.length === 3) allDone()
        return Response.json({ ok: true }, { status: 200 })
      },
    })

    // First update gets superseded by a newer update before it completes.
    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'update',
      count: 1,
      sessionId: 's1',
      title: 'One',
      staleS: 300,
      low: false,
    })
    await waitFirstStarted
    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'update',
      count: 2,
      sessionId: 's1',
      title: 'Two',
      staleS: 300,
      low: false,
    })
    releaseFirst()

    // Wait for update(count: 2) to finish, then queue two distinct `end` tokens back-to-back.
    await expect.poll(() => delivered.length).toBe(1)
    expect(delivered[0]).toEqual({ event: 'update', token: tokenA, count: 2 })

    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'end',
      count: 0,
      sessionId: null,
      title: null,
      staleS: 300,
      low: false,
    })
    // Duplicate end for tokenA is deduplicated without aborting.
    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'end',
      count: 0,
      sessionId: null,
      title: null,
      staleS: 300,
      low: false,
    })
    // A second end for tokenB is preserved alongside tokenA's end.
    currentUpdateToken = tokenB
    sender.send({
      deviceId: 'phone',
      subject: 'activity',
      type: 'activity',
      action: 'end',
      count: 0,
      sessionId: null,
      title: null,
      staleS: 300,
      low: false,
    })

    await waitAllDone
    sender.stop()
    expect(delivered).toEqual([
      { event: 'update', token: tokenA, count: 2 },
      { event: 'end', token: tokenA, count: 0 },
      { event: 'end', token: tokenB, count: 0 },
    ])
  })

  it('sets per-event alert TTL and seals original occurredAt while keeping gateway request time current', async () => {
    const key = await importRelayKey(await newRelaySeed())
    const hostId = await relayHostId(key.publicKey)
    const device = await currentPrimitives().generateKeyPair(false)
    const requests: string[] = []
    let allDone: () => void = () => {}
    const finished = new Promise<void>((resolve) => (allDone = resolve))
    const sendNow = 1_762_560_180_000
    const occurredAt = sendNow - 3 * 60_000

    const sender = new PushSender({
      url: URL,
      key,
      hostId,
      hostName: () => 'Studio',
      token: () => ACCESS_TOKEN,
      device: () => ({
        publicKey: Buffer.from(device.publicKey).toString('base64'),
        push: {
          target: { apns: { token: DEVICE_TOKEN, environment: 'sandbox' } },
          choices: DEFAULT_CHOICES,
        },
      }),
      unregistered: () => {},
      log: () => {},
      now: () => sendNow,
      fetch: async (_input, init) => {
        requests.push(init!.body as string)
        if (requests.length === 2) allDone()
        return Response.json({ ok: true }, { status: 200 })
      },
    })

    sender.send({
      deviceId: 'phone',
      subject: 's-turn',
      type: 'alert',
      event: { kind: 'turn-ended', sessionId: 's-turn' },
      title: 'Refactor',
      body: 'Done',
      occurredAt,
    })
    sender.send({
      deviceId: 'phone',
      subject: 's-perm',
      type: 'alert',
      event: { kind: 'permission', sessionId: 's-perm', requestId: 'r-1' },
      title: 'Approve',
      body: 'Wants to run test',
      occurredAt,
    })

    await finished
    sender.stop()

    const turnReq = parsePushRequest(requests[0]!)!
    const permReq = parsePushRequest(requests[1]!)!
    expect(turnReq.time).toBe(sendNow)
    expect(turnReq.push).toMatchObject({ type: 'alert', ttl: TURN_ALERT_TTL_S })
    expect(permReq.time).toBe(sendNow)
    expect(permReq.push).toMatchObject({ type: 'alert', ttl: IMPORTANT_ALERT_TTL_S })

    const openedTurn = await openPush(decodeSealed(turnReq.push.sealed)!, device)
    const contentTurn = JSON.parse(new TextDecoder().decode(openedTurn!.body)) as PushContent
    expect(contentTurn.at).toBe(occurredAt)
  })

  it('sends the answers that allow a request only with its whole text', async () => {
    const quickOptions = {
      target: 'permission' as const,
      total: 3,
      questionCount: 1,
      multiSelect: false,
      items: [{ id: 'allow', label: 'Allow', style: 'allow' as const }],
    }
    const actions = { allow: { optionId: 'allow', label: 'Allow' } }
    const sent = async (body: string) => {
      const t = await setup([200])
      t.sender.send({
        deviceId: 'phone',
        subject: 's1',
        type: 'alert',
        title: 'Build',
        body,
        event: { kind: 'permission', sessionId: 's1', requestId: 'r1', actions, quickOptions },
      })
      await t.finished
      return opened(t, t.requests[0]!.body)
    }
    expect(await sent('Wants to run ls')).toMatchObject({ requestId: 'r1', actions, quickOptions })
    const cut = await sent(`Wants to run ${'x'.repeat(500)}`)
    expect(cut).toMatchObject({ requestId: 'r1' })
    expect(cut).not.toHaveProperty('actions')
    expect(cut).not.toHaveProperty('quickOptions')
  })

  it('sends what a text is made of beside it, and leaves that out before any of the text', async () => {
    const actions = { allow: { optionId: 'allow', label: 'Allow' } }
    const sent = async (
      event: Extract<PushJob, { type: 'alert' }>['event'],
      body: string,
      details = true,
    ) => {
      const t = await setup([200], { choices: { ...DEFAULT_CHOICES, details } })
      t.sender.send({
        deviceId: 'phone',
        subject: 's1',
        type: 'alert',
        title: 'Build',
        body,
        event,
      })
      await t.finished
      return opened(t, t.requests[0]!.body)
    }
    const asks = (command: string) => ({
      kind: 'permission' as const,
      sessionId: 's1',
      requestId: 'r1',
      actions,
      parts: { kind: 'run' as const, command },
    })
    expect(await sent(asks('ls'), 'Wants to run ls')).toMatchObject({
      body: 'Wants to run ls',
      actions,
      parts: { kind: 'run', command: 'ls' },
    })
    expect(await sent(asks('ls'), 'Wants to run ls', false)).not.toHaveProperty('parts')

    // Three bytes a character: the text fits once, not twice.
    const long = '\u4e2d'.repeat(380)
    const asked = await sent(asks(long), `Wants to run ${long}`)
    expect(asked).toMatchObject({ body: `Wants to run ${long}`, actions })
    expect(asked).not.toHaveProperty('parts')

    const ended = await sent(
      {
        kind: 'turn-ended',
        sessionId: 's1',
        parts: { kind: 'turn-ended', session: 'Build', done: true, reply: long, changedFiles: 2 },
      },
      `${long} 2 files changed.`,
    )
    expect(ended).toMatchObject({ body: `${long} 2 files changed.` })
    expect(ended).toHaveProperty('parts', {
      kind: 'turn-ended',
      session: 'Build',
      done: true,
      changedFiles: 2,
    })
  })
})

describe('ends of activities while the host has no access token', () => {
  const NOW = 1_762_560_000_000
  const WAITING = 'c3'.repeat(32)
  const TURN = 'd4'.repeat(32)

  async function deferring() {
    const key = await importRelayKey(await newRelaySeed())
    const device = await currentPrimitives().generateKeyPair(false)
    const publicKey = Buffer.from(device.publicKey).toString('base64')
    const t = {
      now: NOW,
      token: null as string | null,
      signedOut: false,
      progress: TURN as string | null,
      requests: [] as { token: string; event: string }[],
      queued: [] as string[],
      dropped: [] as { deviceId: string; reason: DeferredEndDropReason }[],
      logs: [] as string[],
    }
    const sender = new PushSender({
      url: URL,
      key,
      hostId: await relayHostId(key.publicKey),
      hostName: () => 'Studio',
      token: () => t.token,
      signedOut: () => t.signedOut,
      device: () => ({
        publicKey,
        push: {
          target: {
            apns: { token: DEVICE_TOKEN, environment: 'sandbox' },
            activity: {
              update: WAITING,
              ...(t.progress ? { progress: { token: t.progress, sessionId: 's1' } } : {}),
            },
          },
          choices: DEFAULT_CHOICES,
        },
      }),
      unregistered: () => {},
      deferredEndQueued: (_, token) => t.queued.push(token),
      deferredEndDropped: ({ deviceId }, _, reason) => t.dropped.push({ deviceId, reason }),
      log: (_, message) => t.logs.push(message),
      now: () => t.now,
      fetch: async (_, init) => {
        const { token, push } = parsePushRequest(init!.body as string)!
        t.requests.push({ token, event: push.type === 'liveactivity' ? push.event : push.type })
        return Response.json({ ok: true })
      },
    })
    return { t, sender }
  }

  const waiting = (action: 'update' | 'end', deviceId = 'phone'): PushJob => ({
    deviceId,
    subject: 'activity',
    type: 'activity',
    action,
    count: action === 'end' ? 0 : 1,
    sessionId: null,
    title: null,
    staleS: 300,
    low: false,
  })
  const turn = (action: 'update' | 'end'): PushJob => ({
    deviceId: 'phone',
    subject: 'progress',
    type: 'progress',
    action,
    low: false,
    staleS: 1800,
    lingerS: 900,
    state: { sessionId: 's1', phase: 'done', subagents: 0, running: 0, waiting: 0 },
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('sends the ends of both activities once when the token is back', async () => {
    const { t, sender } = await deferring()
    expect(sender.send(job)).toBe('no-token')
    expect(sender.send(waiting('end'))).toBe('deferred')
    expect(sender.send(turn('end'))).toBe('deferred')
    expect(sender.send(turn('end'))).toBe('deferred')
    sender.tokenChanged()
    expect(t.queued).toEqual([])
    t.token = ACCESS_TOKEN
    sender.tokenChanged()
    sender.tokenChanged()
    await expect.poll(() => t.requests.length).toBe(2)
    await settle()
    expect(t.requests).toEqual([
      { token: WAITING, event: 'end' },
      { token: TURN, event: 'end' },
    ])
    expect(t.queued).toEqual([WAITING, TURN])
    expect(t.logs.join('\n')).not.toMatch(new RegExp(`${WAITING}|${TURN}|${ACCESS_TOKEN}`))
    sender.stop()
  })

  it('lets an end go when its activity goes on, is replaced, or its device is removed', async () => {
    const { t, sender } = await deferring()
    sender.send(waiting('end'))
    sender.send(turn('end'))
    expect(sender.send(waiting('update'))).toBe('no-token')
    t.progress = 'e5'.repeat(32)
    sender.pruneDeviceDeferred('phone')
    sender.send(turn('end'))
    sender.forget('phone')
    t.token = ACCESS_TOKEN
    sender.tokenChanged()
    await settle()
    expect(t.requests).toEqual([])
    expect(t.dropped).toEqual([])
    sender.stop()
  })

  it('keeps ends 8 hours, so many of them, and none once signed out', async () => {
    const { t, sender } = await deferring()
    sender.send(waiting('end'))
    t.now += DEFERRED_END_TTL_MS
    sender.tokenChanged()
    expect(t.dropped).toEqual([{ deviceId: 'phone', reason: 'expired' }])
    for (let i = 0; i <= MAX_DEFERRED_ENDS; i++) sender.send(waiting('end', `phone-${i}`))
    expect(t.dropped.slice(1)).toEqual([{ deviceId: 'phone-0', reason: 'evicted' }])
    t.signedOut = true
    sender.accountChanged()
    expect(t.dropped.filter(({ reason }) => reason === 'signed-out')).toHaveLength(
      MAX_DEFERRED_ENDS,
    )
    expect(sender.send(waiting('end'))).toBe('signed-out')
    t.signedOut = false
    t.token = ACCESS_TOKEN
    sender.tokenChanged()
    await settle()
    expect(t.requests).toEqual([])
    sender.stop()
  })
})
