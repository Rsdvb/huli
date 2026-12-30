// Session configuration options shared between the agent host and all clients.

/** What a pending configuration switch is waiting for before restarting or applying. */
export type PendingConfigWait = 'turn' | 'background' | 'restarting'

/** Scheduled target value for an option switch that takes effect after the current turn. */
export interface PendingConfig {
  value: string
  wait: PendingConfigWait
}

export interface ConfigOption {
  id: string
  name: string
  description?: string
  category: 'mode' | 'model' | 'model_config' | 'thought_level' | 'other'
  type: 'select' | 'boolean'
  value: string | boolean
  choices?: {
    value: string
    name: string
    description?: string
    group?: string
    /** An earlier version the agent still offers, which menus fold under More models. */
    older?: true
    /** Part of the agent's primary model scope (such as Pi's enabledModels), kept ahead of other models. */
    featured?: true
    /** The value of the choice this one is shown as, the same model under another name. */
    shownAs?: string
    /** The model id the choice stands for, as Claude Code's settings key models. */
    modelId?: string
    /** Upstream canonical vendor/model id (e.g. `xiaomi/mimo-v2.6-flash`) when reported. */
    canonicalId?: string
    /** Upstream model family id (e.g. `mimo-flash-free`) when reported. */
    family?: string
    /** Its context window in tokens, for a model of the gateway the agent's configuration names. */
    contextWindow?: number
    /** That gateway began to list it within the last week. */
    isNew?: true
  }[]
  idleOnly?: boolean // can change only while no turn runs
  /** True when the option is fixed for the rest of this session (such as a started DSH agent preset). */
  locked?: boolean
  /** Short explanation shown when `locked` is true. */
  lockedReason?: string
  /** A boolean's inherited value; null until the agent has resolved its settings. */
  defaultValue?: boolean | null
  /** Show the option's name beside the model while it is enabled. */
  indicator?: boolean
  /** Huli: offered in the session's menu rather than beside the composer, as an output style is. */
  place?: 'menu'
  /** Pending switch target not yet applied (e.g. awaiting turn/background completion). */
  pending?: PendingConfig
}

export function booleanConfigValue(option: ConfigOption): boolean | undefined {
  return typeof option.value === 'boolean'
    ? option.value
    : option.value === 'default'
      ? (option.defaultValue ?? undefined)
      : undefined
}

export function isConfigValue(option: ConfigOption, value: string | boolean): boolean {
  if (option.type === 'boolean') {
    return typeof value === 'boolean' || (value === 'default' && 'defaultValue' in option)
  }
  return typeof value === 'string' && !!option.choices?.some((choice) => choice.value === value)
}

/** A choice of a select option. */
export type ConfigChoice = NonNullable<ConfigOption['choices']>[number]

// Claude Code's Default runs whichever model it resolves to at the time, so it is never the same
// model as a choice that names one.
const FLOATING_MODEL = 'default'

/** The model id `value` stands for among `choices`: its choice's `modelId`, else `value` itself. */
function modelIdIn(choices: readonly ConfigChoice[], value: string): string {
  return choices.find((choice) => choice.value === value)?.modelId ?? value
}

/**
 * Whether two values of a model option name the same model: one is the model id the other stands
 * for, as `choices` say, as the alias `fable` and its full id `claude-fable-5-2` are. Claude Code
 * lists a model under the name its session runs it by, so either can be the one listed.
 */
export function sameModelValue(choices: readonly ConfigChoice[], a: string, b: string): boolean {
  if (a === b) return true
  if (a === FLOATING_MODEL || b === FLOATING_MODEL) return false
  return modelIdIn(choices, a) === b || modelIdIn(choices, b) === a
}

/**
 * The value `option` takes for `value`: `value` itself when it is one, else, for a model, the
 * choice of the same model under another name, a visible one first. `known` are choices from
 * another list of the option, which may say which model `value` is. Null when it takes neither.
 */
export function configValueFor(
  option: ConfigOption,
  value: string | boolean,
  known: readonly ConfigChoice[] = [],
): string | boolean | null {
  if (isConfigValue(option, value)) return value
  if (option.category !== 'model' || typeof value !== 'string' || !option.choices) return null
  const choices = [...option.choices, ...known]
  const same = option.choices.filter((choice) => sameModelValue(choices, choice.value, value))
  return (same.find((choice) => !choice.shownAs) ?? same[0])?.value ?? null
}

/** The choice `option` lists for `value`, under that name or another of the same model's. */
export function configChoiceFor(
  option: ConfigOption,
  value: string | boolean,
): ConfigChoice | undefined {
  const listed = configValueFor(option, value)
  return typeof listed === 'string'
    ? option.choices?.find((choice) => choice.value === listed)
    : undefined
}

/** Whether `a` and `b` are the same value of `option`, a model under either of its names alike. */
export function sameConfigValue(
  option: ConfigOption,
  a: string | boolean,
  b: string | boolean,
  known: readonly ConfigChoice[] = [],
): boolean {
  if (a === b) return true
  if (option.category !== 'model' || typeof a !== 'string' || typeof b !== 'string') return false
  return sameModelValue([...(option.choices ?? []), ...known], a, b)
}

/**
 * The level option kept for `model`, or for the same model under another name of `option`'s, as
 * the levels are kept by the name a session ran the model under.
 */
export function levelsFor(
  levels: Readonly<Record<string, ConfigOption>>,
  option: ConfigOption | undefined,
  model: string,
): ConfigOption | undefined {
  const own = levels[model]
  if (own || !option) return own
  const key = Object.keys(levels).find((name) => sameConfigValue(option, name, model))
  return key === undefined ? undefined : levels[key]
}
