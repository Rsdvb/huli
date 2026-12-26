import type { AgentStatus } from '@shared/agent-host'
import { ISOLATION_AGENT_ID, type IsolationPlan } from '@shared/isolation'
import { limitHolds } from '@shared/plan-limits'

export type PlanAccount = AgentStatus & { guest?: IsolationPlan }

export function currentPlan(plan: IsolationPlan, now: number): IsolationPlan {
  const limits = plan.limits.filter((l) => limitHolds(l, now))
  if (limits.length || (plan.notice && plan.notice !== 'cached')) return { ...plan, limits }
  return { ...plan, limits, notice: 'unavailable' }
}

export function planAccounts(agent: AgentStatus, now: number): PlanAccount[] {
  if (agent.id !== ISOLATION_AGENT_ID || !agent.isolationPlans?.length) return [agent]
  if (agent.disabled || agent.officialDisabled) return []
  return agent.isolationPlans.map((plan) => {
    const guest = currentPlan(plan, now)
    return { ...agent, name: '隔离 Claude · ' + plan.name, limits: guest.limits, guest }
  })
}
