import { agent, methods } from '@agentclientprotocol/sdk/unstable'
import { expect, it } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { AcpConnection, inProcessTransport } from './connection'
import { CallTotals } from './call-totals'
import { completionUsage, retainUsage } from './usage-wire'

it('reads legacy results and streamed token_usage once, including mixed-version turns', async () => {
  const usage = { totalTokens: 12, inputTokens: 9, outputTokens: 3 }
  let turn = 0
  const app = agent()
    .onRequest(methods.agent.initialize, (ctx) => {
      expect(ctx.params.clientCapabilities?.session?.tokenUsage).toEqual({})
      return { protocolVersion: 1, agentCapabilities: {} }
    })
    .onRequest(methods.agent.session.new, () => ({ sessionId: 's1' }))
    .onRequest(methods.agent.session.prompt, async (ctx) => {
      turn++
      if (turn !== 1) {
        for (const model of ['a', 'b'])
          await ctx.client.notify(methods.client.session.update, {
            sessionId: 's1',
            update: { sessionUpdate: 'token_usage', usage, model },
          })
      }
      return {
        stopReason: 'end_turn',
        ...(turn === 1
          ? { usage }
          : turn === 3
            ? { usage: { totalTokens: 24, inputTokens: 18, outputTokens: 6 } }
            : {}),
      }
    })
  const connection = AcpConnection.connect(inProcessTransport(app), {
    name: 'Claude',
    agentId: ISOLATION_AGENT_ID,
    traffic: () => {},
    account: () => {},
    ignored: () => {},
    log: () => {},
  })
  try {
    await connection.initialize('0.1.108')
    await connection.newSession('/repo')
    const ask = () => connection.prompt('s1', [{ type: 'text', text: 'go' }])
    expect((await ask()).tokens).toMatchObject({ total: 12, input: 9, output: 3 })
    for (const result of [await ask(), await ask()]) {
      expect(result.tokens).toMatchObject({ total: 24, input: 18, output: 6 })
      expect(result.models).toMatchObject([
        { model: 'a', tokens: { total: 12 } },
        { model: 'b', tokens: { total: 12 } },
      ])
    }
  } finally {
    connection.close()
  }
})

it('keeps only numeric legacy counters and isolates live session call totals', () => {
  const usage = { totalTokens: 7, private: 'not a counter' }
  const saved = retainUsage({
    result: { stopReason: 'end_turn', usage, _meta: { marker: 'kept' } },
  })
  expect(completionUsage(saved.result)).toEqual({ totalTokens: 7 })
  expect(saved.result._meta.marker).toBe('kept')
  expect(JSON.stringify(saved)).not.toContain('not a counter')
  const calls = new CallTotals()
  calls.add('a', { usage, model: 'm' }, 'standard')
  calls.add('b', { usage: { totalTokens: 1 } }, 'standard')
  expect(calls.take('a').tokens?.total).toBe(7)
  expect(calls.take('a').tokens).toBeNull()
  expect(calls.take('b').tokens?.total).toBe(1)
})

it("shows a turn an isolated chat's agent runs by itself, and what fills its context", async () => {
  const usage = { totalTokens: 12, inputTokens: 9, outputTokens: 3 }
  let tell: (params: object) => Promise<void> = async () => {}
  const app = agent()
    .onRequest(methods.agent.initialize, (ctx) => {
      tell = (params) => ctx.client.notify('_kite/turn', params)
      return { protocolVersion: 1, agentCapabilities: {} }
    })
    .onRequest(methods.agent.session.new, () => ({ sessionId: 's1' }))
    .onRequest(
      '_kite/isolation/context',
      (params: unknown) => params,
      () => ({ context: { categories: [{ name: 'Messages', tokens: 5 }], maxTokens: 10 } }),
    )
  const connection = AcpConnection.connect(inProcessTransport(app), {
    name: 'Claude',
    agentId: ISOLATION_AGENT_ID,
    traffic: () => {},
    account: () => {},
    ignored: () => {},
    log: () => {},
  })
  try {
    await connection.initialize('0.1.108')
    await connection.newSession('/repo')
    const effects: { kind: string; phase?: string }[] = []
    connection.register('s1', {
      apply: (out: { effects: typeof effects }) => effects.push(...out.effects),
    } as never)
    const sessionId = 's1'
    // One that ends without having started belongs to a message, which ends its own turn.
    await tell({ sessionId, phase: 'ended', response: { stopReason: 'end_turn' } })
    await tell({ sessionId, phase: 'started' })
    await tell({ sessionId, phase: 'ended', response: { stopReason: 'end_turn', usage } })
    await tell({ sessionId, phase: 'started' })
    await tell({ sessionId, phase: 'failed', message: '虚拟机没有响应' })
    expect(await connection.readContext!('s1', '/repo', {} as never)).toMatchObject({ size: 10 })
    expect(effects).toMatchObject([
      { phase: 'started' },
      { phase: 'ended', result: { stopReason: 'end_turn', tokens: { total: 12 } } },
      { phase: 'started' },
      { phase: 'failed', error: { message: '虚拟机没有响应' } },
    ])
    await tell({ sessionId, phase: 'started' })
  } finally {
    connection.close()
  }
})
