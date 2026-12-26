import { expect, it, vi } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { UsageLimits, type UsageLimitsHost } from './limits'

it('coalesces phone and desktop reads and never replaces a newer turn or publishes revoked accounts', async () => {
  const now = Date.now()
  const reading = (name: string, usedPercent: number, observedAt: number) => ({
    key: name,
    name,
    limits: [
      {
        window: 'five_hour',
        label: '5h',
        usedPercent,
        observedAt,
        state: 'ok' as const,
        resetsAt: now + 60000,
      },
    ],
  })
  const readIsolationPlans = vi.fn(async () => ({ plans: [reading('VM', 21, now - 1000)] }))
  const runtime = { connection: { readIsolationPlans, isClosed: false } }
  const id = ISOLATION_AGENT_ID
  const slot = {
    id,
    runtime,
    limitsPending: false,
    limitsReadAt: 0,
    limitsRun: null,
    isolationPlans: [reading('VM', 30, now), reading('revoked', 89, now)],
  }
  const slots = new Map([[id, slot]])
  const host = {
    slots,
    slot: () => slot,
    stopped: () => false,
    has: () => true,
    isDisabled: () => false,
    isOfficialDisabled: () => false,
    emit: vi.fn(),
    ensureReady: async () => runtime,
  }
  const service = new UsageLimits(host as unknown as UsageLimitsHost)
  expect(service.hasLimits(id)).toBe(true)
  await Promise.all([service.refreshLimits(id), service.refreshLimits(id, { ask: true })])
  expect(readIsolationPlans).toHaveBeenCalledTimes(1)
  expect(slot.isolationPlans).toEqual([reading('VM', 30, now)])
  expect(slot.limitsRun).toBeNull()
  expect(slot.limitsPending).toBe(false)
  await service.refreshLimits(id, { force: true })
  expect(readIsolationPlans).toHaveBeenCalledTimes(1)
  slot.limitsReadAt = 0
  readIsolationPlans.mockRejectedValueOnce(new Error('connection closed'))
  await expect(service.refreshLimits(id)).rejects.toThrow('connection closed')
  expect(slot).toMatchObject({
    limitsPending: false,
    limitsRun: null,
    limitsError: expect.stringContaining('隔离 Claude'),
  })
  readIsolationPlans.mockImplementationOnce(async () => {
    slots.clear()
    return { plans: [] }
  })
  await service.refreshLimits(id)
  expect(slot.isolationPlans).toEqual([reading('VM', 30, now)])
})
