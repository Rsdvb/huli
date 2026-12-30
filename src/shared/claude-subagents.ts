// Huli: what the sub-agents of a Claude Code session may use. Each of them spends the plan on its
// own, and Claude Code lets 64 run at once, three layers deep, so a few minutes of them can take a
// good part of a five-hour window. Kite starts from fewer; Settings › Agents changes each part.

export const SUBAGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type SubagentEffort = (typeof SUBAGENT_EFFORTS)[number]

/** How many run at once while the settings say nothing. */
export const SUBAGENTS_AT_ONCE = 3
export const SUBAGENTS_AT_ONCE_MAX = 64
/** The counts Settings offers; null, no limit of Kite's, comes after them. */
export const SUBAGENTS_AT_ONCE_STEPS = [1, 2, 3, 5, 8, 16] as const

/** The model names Claude Code takes for the newest of each family, which Settings offers first. */
export const SUBAGENT_MODEL_ALIASES: readonly { id: string; name: string }[] = [
  { id: 'haiku', name: 'Haiku' },
  { id: 'sonnet', name: 'Sonnet' },
  { id: 'opus', name: 'Opus' },
]

/** The part of a Claude Code agent's run settings about its sub-agents; absent means the default. */
export interface SubagentSettings {
  /** The model every sub-agent runs on; null leaves it to Claude Code. */
  subagentModel?: string | null
  /** The effort they start at; null leaves it to Claude Code. */
  subagentEffort?: SubagentEffort | null
  /** How many run at once; null leaves Claude Code's own limit, absent is `SUBAGENTS_AT_ONCE`. */
  subagentsAtOnce?: number | null
  /** Whether a sub-agent may start more of its own; absent is no. */
  subagentsNest?: boolean
}

export const SUBAGENT_KEYS = [
  'subagentModel',
  'subagentEffort',
  'subagentsAtOnce',
  'subagentsNest',
] as const satisfies readonly (keyof SubagentSettings)[]

const EFFORTS: readonly unknown[] = SUBAGENT_EFFORTS

export function isSubagentEffort(value: unknown): value is SubagentEffort {
  return EFFORTS.includes(value)
}

export function isSubagentsAtOnce(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= SUBAGENTS_AT_ONCE_MAX
  )
}

/** What a stored setting may not be, as `key" must be …`; null when each is one or left out. */
export function subagentProblem(run: { [key in keyof SubagentSettings]?: unknown }): string | null {
  const { subagentModel, subagentEffort, subagentsAtOnce, subagentsNest } = run
  if (
    subagentModel != null &&
    (typeof subagentModel !== 'string' || !/^[^\s,]{1,256}$/.test(subagentModel))
  ) {
    return 'subagentModel" must be null or a model id without spaces or commas'
  }
  if (subagentEffort != null && !isSubagentEffort(subagentEffort)) {
    return `subagentEffort" must be null or one of ${SUBAGENT_EFFORTS.join(', ')}`
  }
  if (subagentsAtOnce != null && !isSubagentsAtOnce(subagentsAtOnce)) {
    return `subagentsAtOnce" must be null or a whole number from 1 to ${SUBAGENTS_AT_ONCE_MAX}`
  }
  if (subagentsNest !== undefined && typeof subagentsNest !== 'boolean') {
    return 'subagentsNest" must be a boolean'
  }
  return null
}

/** How many run at once under the settings; null for Claude Code's own limit. */
export function subagentsAtOnce(settings: SubagentSettings | null | undefined): number | null {
  const value = settings?.subagentsAtOnce
  return value === undefined ? SUBAGENTS_AT_ONCE : value
}

/** The settings without what says no more than the default does. */
export function withoutSubagentDefaults<T extends SubagentSettings>(settings: T): T {
  const next = { ...settings }
  if (!next.subagentModel) delete next.subagentModel
  if (!next.subagentEffort) delete next.subagentEffort
  if (next.subagentsAtOnce === SUBAGENTS_AT_ONCE) delete next.subagentsAtOnce
  if (next.subagentsAtOnce === undefined) delete next.subagentsAtOnce
  if (!next.subagentsNest) delete next.subagentsNest
  return next
}

const AT_ONCE_VAR = 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS'
const DEPTH_VAR = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH'
const MODEL_VAR = 'CLAUDE_CODE_SUBAGENT_MODEL'
const FORCE_VAR = 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE'
const EFFORT_VAR = 'CLAUDE_CODE_SUBAGENT_EFFORT'

/**
 * The settings as Claude Code's variables: `chosen` holds what the user picked in Kite, and
 * `defaults` what Kite starts from, which gives way to the same variable of the user's own.
 */
export function subagentEnv(settings: SubagentSettings | null | undefined): {
  chosen: Record<string, string>
  defaults: Record<string, string>
} {
  const chosen: Record<string, string> = {}
  const defaults: Record<string, string> = {}
  const count = settings?.subagentsAtOnce
  if (count === undefined) defaults[AT_ONCE_VAR] = String(SUBAGENTS_AT_ONCE)
  else if (count !== null) chosen[AT_ONCE_VAR] = String(count)
  if (settings?.subagentsNest === undefined) defaults[DEPTH_VAR] = '1'
  else if (!settings.subagentsNest) chosen[DEPTH_VAR] = '1'
  if (settings?.subagentModel) {
    chosen[MODEL_VAR] = settings.subagentModel
    // Or a model Claude names as it starts one, or the agent's definition names, goes first.
    chosen[FORCE_VAR] = '1'
  }
  if (settings?.subagentEffort) chosen[EFFORT_VAR] = settings.subagentEffort
  return { chosen, defaults }
}

/** The variables that name a model, which a session on another provider takes from that provider. */
export const SUBAGENT_MODEL_VARS: readonly string[] = [MODEL_VAR, FORCE_VAR]

/** What Kite tells a VM's Claude Code of the owner's settings, as the prompt's `kite/claude`. */
export interface VmClaudeSettings extends SubagentSettings {
  /** The auto-compact window for every model, in tokens. */
  autoCompactWindow?: number
  /** And of single models, by their canonical name. */
  modelWindows?: Record<string, number>
  promptCacheTtl?: '5m' | '1h'
}
