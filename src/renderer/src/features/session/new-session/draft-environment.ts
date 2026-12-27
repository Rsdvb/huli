import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { AgentId, ConfigOption } from '@shared/thread'

// The adapter publishes an opaque choice per eligible account. The placeholder
// is not a VM, and even a single account needs an explicit selection.
export function draftEnvironment(agent: AgentId | null, config: readonly ConfigOption[] | null) {
  if (agent !== ISOLATION_AGENT_ID) return null
  const option = config?.find((o) => o.id === 'cage-environment' && o.type === 'select')
  const choices = option?.choices?.filter((c) => /^cage-[a-f0-9]{24}$/.test(c.value)) ?? []
  const selected = choices.find((c) => c.value === option?.value)?.value
  return { choices, selected }
}

/** Whether an isolated agent has VMs to choose from and none is chosen, so nothing can be sent. */
export function lacksEnvironment(agent: AgentId | null, config: readonly ConfigOption[] | null) {
  const environment = draftEnvironment(agent, config)
  return environment !== null && !environment.selected && environment.choices.length > 0
}
