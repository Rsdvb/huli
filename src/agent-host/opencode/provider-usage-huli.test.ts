// Huli: Kite's own cases of where an OpenCode provider's key may go, kept when Kettu trimmed
// provider-usage.test.ts: each balance read goes to the vendor's documented address alone, with
// redirects refused, and no key comes back in a result.

import { describe, expect, it, vi } from 'vitest'
import deepSeekBalance from '../vendor-usage/fixtures/deepseek-user-balance.json'
import openRouterKey from '../vendor-usage/fixtures/openrouter-key.json'
import siliconFlowUser from '../vendor-usage/fixtures/siliconflow-user-info.json'
import zaiQuota from '../vendor-usage/fixtures/zai-quota-limit.json'
import { readProviderUsage } from './provider-usage'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function fetchOnce(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => json(body, status)) as unknown as typeof fetch
}

describe('provider balances and key limits', () => {
  const NOW = Date.parse('2026-11-21T04:30:00Z')
  const KEY = 'sk-provider-key-secret-0123456789'

  function asked(fetch: typeof globalThis.fetch): [string, RequestInit][] {
    return (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit][]
  }

  it("reads an ordinary OpenRouter key's own limit from /api/v1/key, never /credits", async () => {
    const fetch = fetchOnce(openRouterKey)
    const usage = await readProviderUsage({ providerId: 'openrouter', key: KEY, now: NOW, fetch })
    expect(usage).toEqual({
      state: 'ready',
      limits: [
        {
          window: 'monthly',
          label: 'Monthly',
          usedPercent: 26.25,
          resetsAt: Date.parse('2026-12-01T00:00:00Z'),
          state: 'ok',
          observedAt: NOW,
          amount: { used: 5.25, total: 20, unit: 'USD' },
        },
      ],
      balances: [],
      observedAt: NOW,
      error: null,
    })
    const [[url, init]] = asked(fetch)
    expect(url).toBe('https://openrouter.ai/api/v1/key')
    expect(init.redirect).toBe('error')
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
  })

  it("reads SiliconFlow's balance on each site from /v1/user/info, its granted part apart", async () => {
    for (const [providerId, host, currency] of [
      ['siliconflow-cn', 'api.siliconflow.cn', 'CNY'],
      ['siliconflow', 'api.siliconflow.com', 'USD'],
    ] as const) {
      const fetch = fetchOnce(siliconFlowUser)
      const usage = await readProviderUsage({ providerId, key: KEY, now: NOW, fetch })
      expect(usage.balances).toEqual([{ label: 'Balance', amount: 88.88, currency, granted: 0.88 }])
      const [[url, init]] = asked(fetch)
      expect(url).toBe(`https://${host}/v1/user/info`)
      expect(init.redirect).toBe('error')
    }
  })

  it('reads the granted part of an OpenCode DeepSeek key as DeepSeek Harness does', async () => {
    const fetch = fetchOnce(deepSeekBalance)
    const usage = await readProviderUsage({ providerId: 'deepseek', key: KEY, now: NOW, fetch })
    expect(usage.balances).toEqual([
      { label: 'Balance', amount: 110, currency: 'CNY', granted: 10 },
      { label: 'Balance', amount: 5, currency: 'USD' },
    ])
    expect(asked(fetch)[0]![0]).toBe('https://api.deepseek.com/user/balance')
  })

  it("reads Z.AI's credit windows for the coding plan providers, the key sent bare", async () => {
    for (const [providerId, host] of [
      ['zai-coding-plan', 'api.z.ai'],
      ['zhipuai-coding-plan', 'open.bigmodel.cn'],
    ] as const) {
      const fetch = fetchOnce(zaiQuota)
      const usage = await readProviderUsage({ providerId, key: KEY, now: NOW, fetch })
      expect(usage.limits.map((limit) => limit.window)).toEqual([
        'five_hour',
        'seven_day',
        'tool_calls',
      ])
      const [[url, init]] = asked(fetch)
      expect(url).toBe(`https://${host}/api/monitor/usage/quota/limit`)
      expect((init.headers as Record<string, string>).authorization).toBe(KEY)
      expect(init.redirect).toBe('error')
    }
  })

  it('never puts a key into a result, whatever the vendor answers', async () => {
    for (const providerId of ['openrouter', 'siliconflow', 'siliconflow-cn', 'deepseek', 'zai']) {
      for (const body of [{ error: { message: `bad key ${KEY}` } }, { data: { label: KEY } }]) {
        for (const status of [200, 401, 500]) {
          const usage = await readProviderUsage({
            providerId,
            key: KEY,
            now: NOW,
            fetch: fetchOnce(body, status),
          })
          expect(JSON.stringify(usage)).not.toContain(KEY)
        }
      }
    }
  })
})
