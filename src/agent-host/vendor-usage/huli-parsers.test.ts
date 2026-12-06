// Huli: replies of the agents' usage commands Kite reads that the shared parser tests leave out.

import { describe, expect, it } from 'vitest'
import { parseAntigravityUsage } from './antigravity'
import { parseCopilotQuota } from './copilot'
import agyUsage1524 from './fixtures/agy-usage-1.5.24.json'
import quota from './fixtures/copilot-get-quota.json'

describe('Google Antigravity plan', () => {
  it('reads the reply of agy 1.5.24 usage --json, its untouched bucket without a reset', () => {
    const now = Date.UTC(2026, 11, 4, 18, 0, 0)
    const parsed = parseAntigravityUsage(agyUsage1524, now)
    const gemini = ['Gemini 4 Neon', 'Gemini 4 Carbon', 'Orchestrator (Neon)']
    const claude = ['Claude Opus 5.5', 'Claude Sonnet 5.5']
    expect(parsed?.balances).toEqual([])
    expect(
      parsed?.limits.map(({ window, label, usedPercent, resetsAt, models }) => ({
        window,
        label,
        usedPercent: Math.round(usedPercent ?? -1),
        resetsAt,
        models,
      })),
    ).toEqual([
      {
        window: 'seven_day_gemini_models',
        label: 'Weekly · Gemini Models',
        usedPercent: 40,
        resetsAt: Date.parse('2026-12-08T06:00:00Z'),
        models: gemini,
      },
      {
        window: 'five_hour_gemini_models',
        label: '5-hour · Gemini Models',
        usedPercent: 10,
        resetsAt: Date.parse('2026-12-04T20:00:00Z'),
        models: gemini,
      },
      {
        window: 'seven_day_claude_and_gpt_models',
        label: 'Weekly · Claude and GPT models',
        usedPercent: 20,
        resetsAt: Date.parse('2026-12-06T12:00:00Z'),
        models: claude,
      },
      {
        window: 'five_hour_claude_and_gpt_models',
        label: '5-hour · Claude and GPT models',
        usedPercent: 0,
        resetsAt: null,
        models: claude,
      },
    ])
  })
})

describe('Copilot quota reply', () => {
  it("reads the CLI's typed quota snapshots with the date the month resets", () => {
    expect(parseCopilotQuota(quota, 10)?.limits).toEqual([
      {
        window: 'monthly',
        label: 'Monthly',
        usedPercent: 4,
        resetsAt: Date.parse('2026-12-01T00:00:00.000Z'),
        state: 'ok',
        observedAt: 10,
        amount: { used: 12, total: 300, unit: 'requests' },
      },
    ])
  })

  it("takes GitHub's own quota_reset_date when a snapshot names none", () => {
    const result = parseCopilotQuota(
      {
        quota_reset_date: '2026-12-01',
        quota_snapshots: { premium_interactions: { entitlement: 300, quota_remaining: 0 } },
      },
      10,
    )
    expect(result?.limits[0]).toMatchObject({
      resetsAt: Date.parse('2026-12-01T00:00:00Z'),
      state: 'reached',
    })
  })

  it('gives no window for an unlimited entitlement, and nothing for another reply', () => {
    const unlimited = {
      quotaSnapshots: {
        premium_interactions: {
          ...quota.quotaSnapshots.premium_interactions,
          isUnlimitedEntitlement: true,
        },
      },
    }
    expect(parseCopilotQuota(unlimited, 10)).toEqual({ limits: [], balances: [] })
    expect(
      parseCopilotQuota({ quotaSnapshots: { chat: quota.quotaSnapshots.chat } }, 10),
    ).toBeNull()
  })
})
