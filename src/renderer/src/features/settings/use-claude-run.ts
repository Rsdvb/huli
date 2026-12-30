// Huli: how a Claude Code agent's sessions run, read from its host's settings by agent, and a write
// that keeps nothing for an agent left at the defaults.

import { withoutSubagentDefaults } from '@shared/claude-subagents'
import { CLAUDE_RUN_DEFAULTS, isDefaultClaudeRun, type ClaudeRunSettings } from '@shared/settings'
import type { AgentId } from '@shared/thread'
import { useHostScope } from '@renderer/stores/host-scope'

export function useClaudeRun(
  agentId: AgentId,
): [ClaudeRunSettings, (change: Partial<ClaudeRunSettings>) => Promise<void>] {
  const { useSettingsStore } = useHostScope()
  // An older host sends none.
  const run =
    useSettingsStore((s) => s.settings.general.claudeRuns?.[agentId]) ?? CLAUDE_RUN_DEFAULTS
  const write = (change: Partial<ClaudeRunSettings>): Promise<void> => {
    const store = useSettingsStore.getState()
    const runs = { ...store.settings.general.claudeRuns }
    const next = withoutSubagentDefaults({ ...CLAUDE_RUN_DEFAULTS, ...runs[agentId], ...change })
    if (isDefaultClaudeRun(next)) delete runs[agentId]
    else runs[agentId] = next
    return store.update({ general: { claudeRuns: runs } })
  }
  return [run, write]
}
