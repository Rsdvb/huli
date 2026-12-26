import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { AgentOptions, SessionSummary } from '@shared/agent-host'
import { isStartMode } from '@shared/agents'
import { carriedLevel, modelHasNoLevels } from '@shared/effort'
import { configValueFor, isConfigValue, levelsFor, type ConfigOption } from '@shared/thread'

type Choice = NonNullable<ConfigOption['choices']>[number]
export type SelectOption = ConfigOption & { type: 'select'; choices: Choice[] }

export const isSelect = (o: ConfigOption | undefined): o is SelectOption =>
  !!o && o.type === 'select' && !!o.choices?.length

export function optionOf(
  config: readonly ConfigOption[],
  category: ConfigOption['category'],
): SelectOption | undefined {
  return config.find((o): o is SelectOption => o.category === category && isSelect(o))
}

// An API profile has its own models. The host deliberately does not put those options
// into the shared agent cache, but the prepared session reports them to its own caller.
export function preparedOptions(
  cached: AgentOptions | undefined,
  live: Pick<SessionSummary, 'agentId' | 'prepared'> | undefined,
  profileId: string | null | undefined,
): AgentOptions | undefined {
  const prepared = live?.prepared
  if (!live || !prepared?.config.length)
    return cached?.agentId === ISOLATION_AGENT_ID ? undefined : cached
  const model = optionOf(prepared.config, 'model')
  const level = optionOf(prepared.config, 'thought_level')
  const key = typeof model?.value === 'string' ? model.value : undefined
  if (
    live.agentId === ISOLATION_AGENT_ID ||
    profileId ||
    !cached ||
    !optionOf(cached.config, 'model')
  ) {
    return {
      agentId: live.agentId,
      config: prepared.config,
      levels: key && level ? { [key]: level } : {},
      remembered: {},
      observedAt: prepared.openedAt,
    }
  }
  if (!level || !key || cached.levels[key]) return cached
  return {
    ...cached,
    levels: { ...cached.levels, [key]: level },
    noLevels: cached.noLevels?.filter((id) => id !== key),
  }
}

// The categories whose last chosen values carry over to the next session, as the host keeps them.
export const REMEMBERED: ReadonlySet<ConfigOption['category']> = new Set([
  'model',
  'model_config',
  'thought_level',
])

/** The mode option the agent's start mode is set on, and that mode, when it offers it. */
function startModeOf(entry: AgentOptions): { optionId: string; value: string } | null {
  if (!isStartMode(entry.agentId, entry.startMode)) return null
  const option = optionOf(entry.config, 'mode')
  return option && isConfigValue(option, entry.startMode)
    ? { optionId: option.id, value: entry.startMode }
    : null
}

/**
 * The options a new session with the agent starts with, as the desktop's New session works them out
 * (features/session/new-session/start-options.ts): the agent's own values, then those remembered
 * from earlier sessions, then the start mode, then what the user picked here. The effort is the one
 * the chosen model offered when last seen.
 */
export function startConfig(
  entry: AgentOptions,
  picks: Record<string, string | boolean>,
): ConfigOption[] {
  const start = startModeOf(entry)
  // A model kept under another of its names takes the name the list has it by.
  const valueOf = (option: ConfigOption): string | boolean => {
    const resolve = (value: string | boolean | undefined) =>
      value === undefined
        ? null
        : (configValueFor(option, value) ??
          (option.category === 'thought_level' && typeof value === 'string'
            ? carriedLevel(option, value)
            : null))
    const pick = picks[option.id]
    const picked = resolve(pick)
    if (picked !== null) return picked
    if (start?.optionId === option.id) return start.value
    const remembered = REMEMBERED.has(option.category) ? entry.remembered[option.id] : undefined
    const kept = resolve(remembered)
    return kept ?? option.value
  }
  const model = optionOf(entry.config, 'model')
  const modelValue = model ? valueOf(model) : null
  const withoutEffort = modelHasNoLevels(
    entry.noLevels,
    typeof modelValue === 'string' ? modelValue : null,
  )
  const level =
    !withoutEffort && typeof modelValue === 'string'
      ? levelsFor(entry.levels, model, modelValue)
      : undefined
  const resolved = entry.config.flatMap((option) => {
    if (option.category === 'thought_level' && withoutEffort) return []
    const base = option.category === 'thought_level' ? (level ?? option) : option
    return [{ ...base, value: valueOf(base) }]
  })
  // The last session may have used a model with no effort selector at all.
  if (level && !resolved.some((o) => o.category === 'thought_level')) {
    resolved.splice(resolved.findIndex((o) => o.category === 'model') + 1, 0, {
      ...level,
      value: valueOf(level),
    })
  }
  return resolved
}

/** What `sessions.create` takes: the start values that differ from the agent's own. */
export function startValues(
  entry: AgentOptions,
  picks: Record<string, string | boolean>,
): Record<string, string | boolean> {
  const defaults = new Map(
    entry.agentId === ISOLATION_AGENT_ID || entry.provisional
      ? []
      : entry.config.map((o) => [o.id, o.value]),
  )
  const values: Record<string, string | boolean> = {}
  for (const option of startConfig(entry, picks)) {
    // A prepared session may already have received an earlier pick, including
    // a toggle that the user has since returned to its original value.
    if (picks[option.id] !== undefined || defaults.get(option.id) !== option.value) {
      values[option.id] = option.value
    }
  }
  return values
}
