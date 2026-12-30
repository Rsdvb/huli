// Huli: how many sub-agents a Claude Code session may run at once, on what model and how deep, put
// in the environment its process starts with. What Kite starts from gives way to the same variable
// of the user's own; what the user picked in Kite goes before one in Claude Code's settings.json.

import { SUBAGENT_MODEL_VARS, subagentEnv, type SubagentSettings } from '@shared/claude-subagents'
import type { Platform } from '@shared/platform'
import { deleteEnv, getEnv, type Env } from '../find-command'

/** Sets the variables in `env`, and gives those the flag settings must say again. */
export function limitSubagents(
  env: Env,
  settings: SubagentSettings | null,
  about: {
    /** Another provider's models: the user's choice is of Anthropic's. */
    ownModels: boolean
    /** The `env` of Claude Code's own settings, which goes before the process's. */
    ownNames: object
    platform: Platform
  },
): Record<string, string> {
  const { chosen, defaults } = subagentEnv(settings)
  for (const [name, value] of Object.entries(defaults)) {
    if (getEnv(env, name, about.platform) === undefined) env[name] = value
  }
  const over: Record<string, string> = {}
  for (const [name, value] of Object.entries(chosen)) {
    if (about.ownModels && SUBAGENT_MODEL_VARS.includes(name)) continue
    deleteEnv(env, name, about.platform)
    env[name] = value
    if (name in about.ownNames) over[name] = value
  }
  return over
}
