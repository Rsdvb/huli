import { mergeIsolationPlan } from '../acp/isolation-usage'
import type { UsageLimitsHost } from './limits'
import type { Slot } from './slot'

// Keep VM accounts out of slot.limits: one plugin runs many unrelated subscriptions.
// Share one in-flight read between the sidebar, usage view and paired devices.
export function refreshIsolationPlans(
  host: UsageLimitsHost,
  slot: Slot,
  options?: { force?: boolean; ask?: boolean },
): Promise<void> {
  if (slot.limitsRun) return slot.limitsRun
  const current = () =>
    host.slots.get(slot.id) === slot &&
    !host.stopped() &&
    !host.isDisabled(slot.id) &&
    !host.isOfficialDisabled(slot.id)
  const gap = options?.force || options?.ask ? 5000 : 60000
  if (!current() || (slot.limitsReadAt && Date.now() - slot.limitsReadAt < gap))
    return Promise.resolve()

  const run = Promise.resolve()
    .then(async () => {
      if (!current()) return
      slot.limitsError = null
      slot.limitsPending = true
      host.emit(slot)
      const runtime = await host.ensureReady(slot.id)
      if (!current() || slot.runtime !== runtime) return
      if (!runtime.connection.readIsolationPlans) throw Error('Missing isolation quota reader')
      const { plans } = await runtime.connection.readIsolationPlans()
      if (!current() || slot.runtime !== runtime || runtime.connection.isClosed) return
      const now = Date.now()
      // The adapter's roster is authoritative. Drop revoked accounts and keep
      // any newer in-turn measurements that arrived while Cage was answering.
      slot.isolationPlans = plans.map((plan) => {
        const previous = slot.isolationPlans?.find((p) => p.key === plan.key)
        const merged = mergeIsolationPlan(previous, plan, now)
        if (merged.limits.length && !plan.limits.length) merged.notice = 'cached'
        return merged
      })
      slot.limitsReadAt = now
    })
    .catch((error: unknown) => {
      if (!current() || slot.limitsRun !== run) return
      slot.limitsError = '无法读取隔离 Claude 额度，请检查隔离引擎后重试。'
      throw error
    })
    .finally(() => {
      if (slot.limitsRun !== run) return
      slot.limitsRun = null
      slot.limitsPending = false
      if (current()) host.emit(slot)
    })
  slot.limitsRun = run
  return run
}
