import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { PromptResponse } from '@agentclientprotocol/sdk/unstable'
import { expect, it } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { mapModelUsage, mapTokenTotals } from '../../agent-host/acp/mapper'
import { completionUsage } from '../../agent-host/acp/usage-wire'
import { recordRows } from '../../agent-host/usage/record'
import { Bridge } from '../../../tools/isolation/adapter.mjs'
import { readPlans, turnMeter } from '../../../tools/isolation/usage.mjs'

it('keeps a valid first snapshot if the quota poll loses its connection, but drops a replaced identity', async () => {
  const now = Math.floor(Date.now() / 1000)
  const row = {
    id: 'a'.repeat(24),
    status: 'ready',
    usage_status: 'reported',
    quota: {
      five_hour: { used_percentage: 29, resets_at: now + 60, observed_at: now },
    },
  }
  const roster = () => [
    { profile: 'vm', value: 'cage-' + 'a'.repeat(24), selector: row.id, name: 'Work' },
  ]
  const bridge = {
    call: async (_cli: string, _config: string, method: string) => {
      if (method === 'status')
        return {
          ready: true,
          vm_running: true,
          network_open: true,
          safety: {
            gate: {
              mode: 'open',
              policy_verified: true,
              until: new Date(Date.now() + 60000).toISOString(),
            },
          },
        }
      if (method === 'claude-accounts.change')
        return { usage_panel_running: row.usage_status === 'reported', accounts: [row] }
      throw Error('offline')
    },
  }
  expect(await readPlans(bridge, roster)).toMatchObject([
    { notice: 'cached', limits: [{ usedPercent: 29 }] },
  ])
  row.usage_status = 'identity_changed'
  expect(await readPlans(bridge, roster)).toEqual([])
})

it('reads only authorized account windows, skips locks and ignores a revoked choice', async () => {
  const now = Math.floor(Date.now() / 1000)
  const quota = {
    five_hour: { used_percentage: 30, resets_at: now + 60, observed_at: now },
    seven_day: { used_percentage: 99, resets_at: now - 1, observed_at: now - 2 },
    private_data: 'secret',
  }
  const roster = ['shared', 'locked', 'removed', 'manual'].map((name, i) => ({
    profile: name,
    name,
    shared: i === 0,
    value: 'cage-' + String(i).repeat(24),
    selector: 'a'.repeat(24),
  }))
  let approved = roster
  const calls: string[] = []
  const bridge = {
    call: async (_cli: string, profile: string, method: string) => {
      calls.push(profile + ':' + method)
      if (method === 'status')
        return {
          ready: true,
          vm_running: true,
          account_locked: profile === 'locked',
          network_open: true,
          safety: {
            gate: {
              mode: 'open',
              policy_verified: true,
              until: new Date(Date.now() + 60000).toISOString(),
            },
          },
        }
      if (profile === 'removed') approved = approved.filter((a) => a.name !== 'removed')
      return {
        scheduling: { manual_usage_only: profile === 'manual' },
        accounts: [
          { id: 'a'.repeat(24), status: 'ready', quota: profile === 'manual' ? undefined : quota },
          {
            id: 'b'.repeat(24),
            status: 'ready',
            quota: { five_hour: { used_percentage: 78, resets_at: 0, observed_at: now } },
          },
        ],
      }
    },
  }
  const plans = await readPlans(bridge, () => approved)
  expect(calls).toContain('shared:claude-accounts.get')
  expect(calls).not.toContain('shared:claude-accounts.change')
  expect(calls.filter((s) => s.startsWith('locked:'))).toEqual(['locked:status'])
  expect(plans).toMatchObject([
    { name: 'shared', notice: 'cached', limits: [{ window: 'five_hour', usedPercent: 30 }] },
    { name: 'locked', notice: 'offline', limits: [] },
    { name: 'manual', notice: 'manual', limits: [] },
  ])
  expect(JSON.stringify(plans)).not.toMatch(/secret|selector|profile|private_data/)
})

const usage = {
  input_tokens: 10,
  output_tokens: 4,
  cache_read_input_tokens: 80,
  cache_creation_input_tokens: 6,
}
const reading = (outputTokens: number) => ({
  inputTokens: 10,
  outputTokens,
  cachedReadTokens: 80,
  cachedWriteTokens: 6,
  totalTokens: 96 + outputTokens,
})
const primary = {
  inputTokens: 10,
  outputTokens: 4,
  cacheReadInputTokens: 80,
  cacheCreationInputTokens: 6,
  contextWindow: 200000,
}
const data = {
  type: 'result',
  subtype: 'success',
  total_cost_usd: 0.12,
  usage,
  modelUsage: {
    'claude-opus-4-6': primary,
    'claude-haiku-4-5': { inputTokens: 2, outputTokens: 1 },
  },
}
const assistant = {
  type: 'assistant',
  message: { role: 'assistant', model: 'claude-opus-4-6', id: 'msg', usage, content: [] },
}
const rate = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    unifiedWindows: {
      five_hour: { status: 'allowed', utilization: 0.31, resetsAt: 1900000000, secret: 'private' },
      seven_day: { utilization: 0.83 },
    },
    token: 'private',
  },
}

it('delivers real ACP updates and usage rows, without the raw guest messages', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kite-usage-'))
  t.onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const updates: unknown[] = []
  const bridge = new Bridge({
    cli: join(dir, 'cli'),
    profile: join(dir, 'config.json'),
    runtime: dir,
    collection: dir,
    send: (message: { params: { update: unknown } }) => updates.push(message.params.update),
    start: (() => {
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      })
      proc.stdin.once('data', () =>
        queueMicrotask(() => {
          for (const msg of [
            assistant,
            assistant,
            rate,
            rate,
            { ...assistant, parent_tool_use_id: 'child' },
            data,
          ])
            proc.stdout.write(JSON.stringify(msg) + '\n')
          proc.emit('close', 0)
        }),
      )
      return proc
    }) as never,
  })
  const session = {
    id: 's',
    dir,
    choice: 'cage-' + 'a'.repeat(24),
    model: 'default',
    effort: 'auto',
    used: false,
  }
  const answer = (await bridge.run(
    session,
    {},
    [],
    [],
    join(dir, 'config.json'),
    'Alpha',
  )) as PromptResponse
  expect(updates).toMatchObject([
    { sessionUpdate: 'usage_update', used: 96 },
    {
      sessionUpdate: 'usage_update',
      _meta: {
        'kite/account': { key: session.choice, name: 'Alpha' },
        'kite/limits': {
          unifiedWindows: { five_hour: { utilization: 0.31 }, seven_day: { utilization: 0.83 } },
        },
      },
    },
    { sessionUpdate: 'usage_update', size: 200000, cost: { amount: 0.12, currency: 'USD' } },
  ])
  const saved = await readFile(bridge.record(session), 'utf8')
  expect(JSON.stringify([answer, updates, saved])).not.toContain('private')
  const tokens = mapTokenTotals(completionUsage(answer))
  expect(tokens).toMatchObject({ total: 100, input: 10, output: 4, cacheRead: 80, cacheWrite: 6 })
  const rows = recordRows({
    agentId: ISOLATION_AGENT_ID,
    sessionId: 's',
    acpSessionId: 's',
    at: 42,
    project: dir,
    turnEntryId: '1',
    tokens,
    models: mapModelUsage(answer._meta),
    model: null,
  })
  expect(rows).toMatchObject([
    { input: 10, output: 4, cacheRead: 80, cacheWrite: 6, turn: 1 },
    { input: 2, output: 1, turn: 0 },
  ])
  const resumed = { ...JSON.parse(saved), used: true, id: 's' }
  const meter = turnMeter(resumed, () => {})
  meter.observe(assistant)
  const next = meter.finish({
    ...data,
    usage: { input_tokens: 2, output_tokens: 3 },
    modelUsage: {
      ...data.modelUsage,
      'claude-opus-4-6': { ...primary, inputTokens: 12, outputTokens: 7 },
    },
  }) as PromptResponse
  expect(mapModelUsage(next._meta)).toMatchObject([
    { tokens: { total: 5, input: 2, output: 3, cacheRead: 0, cacheWrite: 0 } },
  ])
})

it('never imports old lifetime totals, unknown credentials, or foreign readings', () => {
  const updates: unknown[] = []
  const meter = turnMeter({ id: 's', used: true }, (x: unknown) => updates.push(x))
  meter.observe({ ...rate, session_id: 'other' })
  meter.observe({ ...rate, parent_tool_use_id: 'child' })
  meter.observe({
    type: 'rate_limit_event',
    rate_limit_info: { status: 'allowed', rateLimitType: 'secret', utilization: 2 },
  })
  expect(updates).toEqual([])
  meter.observe(assistant)
  const answer = meter.finish({
    ...data,
    modelUsage: { ...data.modelUsage, 'claude-opus-4-6': { ...primary, inputTokens: 999999 } },
  }) as PromptResponse
  expect(mapModelUsage(answer._meta)).toMatchObject([{ tokens: { total: 100 } }])
  expect(
    turnMeter({ used: false }, () => {}).finish({
      usage: { input_tokens: -1, output_tokens: 1 },
      total_cost_usd: NaN,
    }),
  ).toEqual({ stopReason: 'end_turn' })
})

it('reports each streamed request as it starts and ends, and asks for the window once', () => {
  const session = { id: 's', choice: 'cage-1', model: 'opus', used: true, metering: {} as unknown }
  const sizes = new Map<string, number>()
  const seen: Record<string, unknown>[] = []
  const asked: { request_id: string; request: { subtype: string } }[] = []
  const open = () =>
    turnMeter(
      session,
      (x: Record<string, unknown>) => seen.push(x),
      '',
      (x) => asked.push(x as (typeof asked)[number]),
      sizes,
    )
  const stream = (event: object) => ({ type: 'stream_event', event })
  const start = { ...assistant.message, usage: { ...usage, output_tokens: 8 } }
  const request = (meter: ReturnType<typeof open>) => {
    meter.observe(stream({ type: 'message_start', message: start }))
    meter.observe({
      type: 'assistant',
      message: { ...start, usage: { ...usage, output_tokens: 9 } },
    })
    meter.observe(stream({ type: 'message_delta', usage: { output_tokens: 700 } }))
    meter.observe(stream({ type: 'message_stop' }))
  }
  const meter = open()
  request(meter)
  expect(seen).toEqual([
    {
      sessionUpdate: 'usage_update',
      used: 96,
      _meta: { 'kite/request': { ...reading(0), outputTokens: undefined, totalTokens: 104 } },
    },
    { sessionUpdate: 'token_usage', model: 'claude-opus-4-6', usage: reading(700) },
  ])
  expect(asked.map((a) => a.request.subtype)).toEqual(['get_context_usage'])

  const answer = (request_id: string, rawMaxTokens: unknown) => ({
    type: 'control_response',
    response: { request_id, subtype: 'success', response: { rawMaxTokens, secret: 'private' } },
  })
  meter.observe(answer('other', 5))
  meter.observe(answer(asked[0]!.request_id, 'x'))
  expect(seen).toHaveLength(2)
  meter.observe(answer(asked[0]!.request_id, 1_000_000))
  expect(seen[2]).toEqual({ sessionUpdate: 'usage_update', size: 1_000_000 })

  const next = open()
  request(next)
  expect(asked).toHaveLength(1)
  expect(seen[3]).toMatchObject({ used: 96, size: 1_000_000 })
  // Its totals never came, so the turn after it must not count them again.
  next.stopped()
  expect(session.metering).toBeUndefined()
})

it('finds the window under a name with the suffix of the 1M context', () => {
  const seen: unknown[] = []
  const meter = turnMeter({ id: 's', model: 'default' }, (x: unknown) => seen.push(x))
  meter.observe(assistant)
  meter.finish({
    ...data,
    modelUsage: { 'claude-opus-4-6[1m]': { ...primary, contextWindow: 1_000_000 } },
  })
  expect(seen.at(-1)).toMatchObject({ size: 1_000_000 })
})
