// A Claude Code session's options: its permission mode, model, effort and fast mode, with the ids
// and values the ACP adapter gave them, so the values a thread stored still apply.

import { canonicalClaudeModel } from '@shared/agents'
import type { ConfigOption } from '@shared/thread'
import { effortLevelName } from '../effort'
import { t } from '../i18n'
import { isBuiltInStyle, styleDescription, styleName } from './output-styles'
import type { ModelInfo, PermissionMode } from './sdk'

export const OPTION_IDS = {
  mode: 'mode',
  model: 'model',
  effort: 'effort',
  fast: 'fast',
  ultracode: '__ultracode',
  outputStyle: '__outputStyle',
} as const

export const DEFAULT_MODEL = 'default'
export const DEFAULT_EFFORT = 'default'

const MODES = [
  'default',
  'acceptEdits',
  'plan',
  'auto',
  'bypassPermissions',
] as const satisfies readonly PermissionMode[]

type KnownMode = (typeof MODES)[number]

function known(mode: string): mode is KnownMode {
  return (MODES as readonly string[]).includes(mode)
}

/** The mode's name in the host's language, or in English where `translate` is `tEnglish`. */
export function modeName(mode: string, translate: typeof t = t): string {
  return known(mode) ? translate(`claude.mode.${mode}.name`) : mode
}

/** What a mode does, as the mode menu says it. */
export function modeDescription(mode: string, translate: typeof t = t): string | undefined {
  return known(mode) ? translate(`claude.mode.${mode}.description`) : undefined
}

/**
 * Whether Claude Code accepts `--allow-dangerously-skip-permissions` in `env`: always for non-root
 * processes, and for root only when `IS_SANDBOX=1` is set (matching Claude Code CLI's root check).
 */
export function allowsBypassPermissions(
  env: Readonly<Record<string, string | undefined>> = process.env,
  uid: number | undefined = process.getuid?.(),
): boolean {
  return uid !== 0 || env.IS_SANDBOX === '1'
}

/** The modes a session offers; bypass only where Claude Code allows it. */
export function availableModes(allowBypass: boolean): PermissionMode[] {
  return MODES.filter((id) => allowBypass || id !== 'bypassPermissions')
}

/** The permission mode resolved from Claude Code's settings values, falling back to `default`. */
export function defaultModeFromSettings(
  values: Record<string, unknown>,
  allowBypass: boolean = allowsBypassPermissions(),
): PermissionMode {
  const modes = availableModes(allowBypass)
  const permissions = (values.permissions ?? {}) as { defaultMode?: unknown }
  const wanted = typeof permissions.defaultMode === 'string' ? permissions.defaultMode : 'default'
  return modes.includes(wanted as PermissionMode) ? (wanted as PermissionMode) : 'default'
}

export interface SessionChoices {
  mode: string
  model: string
  effort: string
  fast: boolean
  ultracode: boolean | 'default'
  /** Huli: the output style in use; null while Claude Code has named none. */
  outputStyle?: string | null
}

/**
 * Huli: Claude Code's output styles as an option of the session's menu, the one in use among the
 * ones it lists; null when it lists none.
 */
export function outputStyleOption(
  styles: readonly string[],
  value: string | null | undefined,
): ConfigOption | null {
  if (styles.length === 0 || !value) return null
  const listed = styles.includes(value) ? styles : [...styles, value]
  return {
    id: OPTION_IDS.outputStyle,
    name: t('claude.option.outputStyle'),
    description: t('claude.option.outputStyleDescription'),
    category: 'other',
    type: 'select',
    value,
    choices: listed.map((name) => {
      const description = styleDescription(name)
      return {
        value: name,
        name: styleName(name),
        ...(description ? { description } : {}),
        ...(isBuiltInStyle(name) ? {} : { group: t('claude.outputStyle.custom') }),
      }
    }),
    place: 'menu',
  }
}

/** Kettu's ultracode switch; `default` inherits the value Claude Code resolves. */
export function ultracodeOption(
  value: boolean | 'default' = 'default',
  defaultValue: boolean | null = null,
): ConfigOption {
  return {
    id: OPTION_IDS.ultracode,
    name: 'Ultracode',
    description: t('session.ultracodeDescription'),
    category: 'other',
    type: 'boolean',
    value,
    defaultValue,
    indicator: true,
    idleOnly: true,
  }
}

/**
 * The model a value names: exact `value` match first, else matching `resolvedModel` or canonical
 * Claude model id (preferring a concrete alias over `default`).
 */
export function modelInfo(models: readonly ModelInfo[], value: string): ModelInfo | undefined {
  const exact = models.find((model) => model.value === value)
  if (exact) return exact
  if (value === DEFAULT_MODEL) return undefined
  const byResolved =
    models.find((model) => model.value !== DEFAULT_MODEL && model.resolvedModel === value) ??
    models.find((model) => model.resolvedModel === value)
  if (byResolved) return byResolved
  const target = canonicalClaudeModel(value)
  return (
    models.find(
      (model) =>
        model.value !== DEFAULT_MODEL &&
        canonicalClaudeModel(model.resolvedModel ?? model.value) === target,
    ) ?? models.find((model) => canonicalClaudeModel(model.resolvedModel ?? model.value) === target)
  )
}

/** Whether a row names a model by an alias, such as `fable`, that stands for another id. */
function isAlias(model: ModelInfo): boolean {
  return (
    model.value !== DEFAULT_MODEL && !!model.resolvedModel && model.resolvedModel !== model.value
  )
}

/** Keeps the aliases a list names, by alias, so a later list that leaves one out can name it. */
export function rememberAliases(models: readonly ModelInfo[], into: Map<string, ModelInfo>): void {
  for (const model of models) if (isAlias(model)) into.set(model.value, model)
}

/**
 * The list with each alias it once had back in its place. Claude Code lists the model a session
 * runs under the name it runs it by, so a session resumed on Fable 5.2 lists `claude-fable-5-2`
 * where a new session lists `fable`. The alias goes back to its row, and the full id follows it
 * as a row of its own, shown as the alias, so every session lists the model under both names.
 */
export function restoreAliases(
  models: readonly ModelInfo[],
  aliases: ReadonlyMap<string, ModelInfo>,
): ModelInfo[] {
  let list: ModelInfo[] = [...models]
  for (const alias of aliases.values()) {
    if (list.some((model) => model.value === alias.value)) continue
    if (list.some((model) => isAlias(model) && model.resolvedModel === alias.resolvedModel))
      continue
    const at = list.findIndex(
      (model) =>
        model.value !== DEFAULT_MODEL &&
        model.value === alias.resolvedModel &&
        (model.resolvedModel ?? model.value) === model.value,
    )
    if (at < 0) continue
    const row = list[at]!
    list = [
      ...list.slice(0, at),
      { ...row, value: alias.value, resolvedModel: row.value },
      ...list.slice(at + 1),
      row,
    ]
  }
  return list
}

/**
 * The row of the model an alias the list leaves out stands for, when no row says so: the first
 * whose name starts with the alias's word, as `Fable 5.2` does for `fable`, since Claude Code puts
 * the model it lists under its full id in its alias's place.
 */
function namedBy(models: readonly ModelInfo[], alias: string): ModelInfo | undefined {
  if (!/^[a-z]+$/i.test(alias)) return undefined
  const word = alias.toLowerCase()
  return models.find(
    (model) =>
      model.value !== DEFAULT_MODEL && model.displayName.split(/\s+/)[0]?.toLowerCase() === word,
  )
}

/** Where a session at its default effort takes the level from, before the model's own default. */
export interface InheritedEffort {
  /** `CLAUDE_CODE_EFFORT_LEVEL`. */
  env?: string
  /** The settings' `modelSettings`, whose entries may save a level per model. */
  modelSettings?: unknown
}

const EFFORT_ORDER: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']
const ALL_CLAUDE_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const CLAUDE_4_6_EFFORT_LEVELS = ['low', 'medium', 'high', 'max'] as const
const FALLBACK_SUPPORTED_EFFORT_LEVELS = ['low', 'medium', 'high'] as const

const LEGACY_CLAUDE_3_RE =
  /(?:^|[^a-z0-9])claude-3(?:[.-]\d{1,2})?-(?:opus|sonnet|haiku)(?=$|[^a-z0-9])/
const VERSIONED_CLAUDE_MODEL_RE =
  /(?:^|[^a-z0-9])(fable|opus|sonnet|haiku)[\s_-]+(\d{1,2})(?:[.-](\d{1,2})(?=$|[^0-9]))?(?=$|[^0-9])/

// Claude Code's documented default effort per model (code.claude.com/docs/en/model-config).
const MODEL_DEFAULT_EFFORT: [pattern: RegExp, level: string][] = [
  [/(opus|sonnet|haiku)-5-5/, 'medium'],
  [/fable-5-2/, 'medium'],
  [/opus-4-7/, 'xhigh'],
]
const DOCUMENTED_DEFAULT_EFFORT = 'high'

type ClaudeFamily = 'fable' | 'opus' | 'sonnet' | 'haiku'

function sanitizeEffortLevels(levels: readonly string[] | undefined): string[] {
  if (!Array.isArray(levels) || levels.length === 0) return []
  const out: string[] = []
  for (const level of levels) {
    if (typeof level !== 'string') continue
    const trimmed = level.trim()
    if (trimmed && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

function aliasFamilyOf(value: string): ClaudeFamily | null {
  switch (canonicalClaudeModel(value)) {
    case 'fable':
      return 'fable'
    case 'opus':
    case 'best':
      return 'opus'
    case 'sonnet':
    case 'opusplan':
      return 'sonnet'
    case 'haiku':
      return 'haiku'
    default:
      return null
  }
}

/**
 * Resolves documented Claude Code effort levels from a versioned Claude model id or label
 * (`code.claude.com/docs/en/model-config`). Returns `null` when `text` does not name a versioned
 * Claude model, `[]` when it names a known version that does not support effort (e.g. Haiku 4.5,
 * Sonnet 4.5, Opus 4.5, Claude 3.x), or the supported level list otherwise.
 */
function documentedVersionedLevels(
  text: string | undefined,
  restrictFamily?: ClaudeFamily,
): string[] | null {
  if (!text) return null
  const normalized = canonicalClaudeModel(text)
  if (LEGACY_CLAUDE_3_RE.test(normalized)) return []
  const match = VERSIONED_CLAUDE_MODEL_RE.exec(normalized)
  if (!match) return null
  const family = match[1] as ClaudeFamily
  if (restrictFamily && family !== restrictFamily) return null
  const major = Number(match[2])
  const minor = match[3] !== undefined ? Number(match[3]) : 0
  switch (family) {
    case 'fable':
      return [...ALL_CLAUDE_EFFORT_LEVELS]
    case 'opus':
      if (major >= 5 || (major === 4 && minor >= 7)) return [...ALL_CLAUDE_EFFORT_LEVELS]
      if (major === 4 && minor === 6) return [...CLAUDE_4_6_EFFORT_LEVELS]
      return []
    case 'sonnet':
      if (major >= 5 || (major === 4 && minor >= 7)) return [...ALL_CLAUDE_EFFORT_LEVELS]
      if (major === 4 && minor === 6) return [...CLAUDE_4_6_EFFORT_LEVELS]
      return []
    case 'haiku':
      if (major >= 6 || (major === 5 && minor >= 5)) return [...ALL_CLAUDE_EFFORT_LEVELS]
      return []
  }
}

export interface ClaudeModelDescriptor {
  value: string
  resolvedModel?: string
  displayName?: string
  description?: string
  supportsEffort?: boolean
  supportedEffortLevels?: readonly string[]
}

/**
 * Fallback effort levels derived from `canonicalClaudeModel` and official Claude Code model docs
 * when the SDK/CLI omits `supportsEffort` / `supportedEffortLevels`.
 */
export function fallbackClaudeEffortLevels(model: ClaudeModelDescriptor): string[] {
  const fromResolved = documentedVersionedLevels(model.resolvedModel)
  if (fromResolved !== null) return fromResolved

  const fromValue = documentedVersionedLevels(model.value)
  if (fromValue !== null) return fromValue

  const fromDisplay = documentedVersionedLevels(model.displayName)
  if (fromDisplay !== null) return fromDisplay

  // Description often names the active model for `default` ("Opus 5.5 · ...") or an alias's own
  // version; guard non-default aliases by their own family so comparative copy cannot misfire.
  const aliasFamily = aliasFamilyOf(model.value)
  if (model.value === DEFAULT_MODEL || aliasFamily !== null) {
    const fromDescription = documentedVersionedLevels(model.description, aliasFamily ?? undefined)
    if (fromDescription !== null) return fromDescription
  }

  // Bare aliases without version metadata: `fable`, `opus`/`best`, and `sonnet`/`opusplan` point
  // to effort-capable models in Claude Code; bare `haiku` is left unsupported because it still
  // resolves to Haiku 4.5 (no effort) on Bedrock/Vertex/Foundry/AWS and older CLIs.
  if (aliasFamily === 'fable' || aliasFamily === 'opus' || aliasFamily === 'sonnet') {
    return [...ALL_CLAUDE_EFFORT_LEVELS]
  }
  if (model.supportsEffort === true) return [...FALLBACK_SUPPORTED_EFFORT_LEVELS]
  return []
}

/**
 * Whether `model` is explicitly known to be a Claude generation that does not support effort
 * (such as Haiku 4.5, Sonnet 4.5, Opus 4.5, or Claude 3.x), distinguishing known unsupported (`[]`)
 * from unknown (`null`) in `list_agents`.
 */
export function isKnownUnsupportedClaudeModel(model: ClaudeModelDescriptor): boolean {
  if (model.supportsEffort === false) return true
  const fromResolved = documentedVersionedLevels(model.resolvedModel)
  if (fromResolved !== null) return fromResolved.length === 0
  const fromValue = documentedVersionedLevels(model.value)
  if (fromValue !== null) return fromValue.length === 0
  const fromDisplay = documentedVersionedLevels(model.displayName)
  if (fromDisplay !== null) return fromDisplay.length === 0
  return false
}

function peerExplicitEffortLevels(
  models: readonly ModelInfo[],
  target: ModelInfo | undefined,
  value: string,
): string[] | null {
  const rawKey = target?.resolvedModel ?? (value !== DEFAULT_MODEL ? value : undefined)
  if (!rawKey) return null
  const key = canonicalClaudeModel(rawKey)
  for (const candidate of models) {
    if (candidate === target) continue
    const candidateRaw =
      candidate.resolvedModel ?? (candidate.value !== DEFAULT_MODEL ? candidate.value : undefined)
    if (!candidateRaw || canonicalClaudeModel(candidateRaw) !== key) continue
    if (candidate.supportsEffort === false) return []
    const explicit = sanitizeEffortLevels(candidate.supportedEffortLevels)
    if (explicit.length > 0) return explicit
  }
  return null
}

/**
 * Effective effort levels for `value` in a Claude Code session:
 * 1. Explicit SDK metadata (`supportsEffort: false` or non-empty `supportedEffortLevels`);
 * 2. Explicit SDK metadata from a sibling entry resolving to the same canonical Claude model;
 * 3. Documented Claude model family fallback via `canonicalClaudeModel`.
 */
export function effortLevelsForModel(models: readonly ModelInfo[], value: string): string[] {
  const current = modelInfo(models, value)
  if (current) {
    if (current.supportsEffort === false) return []
    const explicit = sanitizeEffortLevels(current.supportedEffortLevels)
    if (explicit.length > 0) return explicit
  }
  const peer = peerExplicitEffortLevels(models, current, value)
  if (peer !== null) return peer
  return fallbackClaudeEffortLevels(current ?? { value })
}

function buildEffortOption(
  model: ModelInfo,
  levels: readonly string[],
  chosenEffort: string,
  inherited: InheritedEffort,
): ConfigOption {
  return {
    id: OPTION_IDS.effort,
    name: t('claude.option.effort'),
    description: t('claude.option.effortDescription'),
    category: 'thought_level',
    type: 'select',
    value: levels.includes(chosenEffort) ? chosenEffort : effortInEffect(model, levels, inherited),
    choices: levels.map((level) => ({ value: level, name: effortLevelName(level) })),
  }
}

/**
 * Builds the `thought_level` option for every listed Claude model (`null` when the model offers no
 * effort levels), so the host option cache and `list_agents` expose per-model efforts immediately
 * without requiring a session to switch to each alias first.
 */
export function buildModelLevels(
  models: readonly ModelInfo[],
  inherited: InheritedEffort = {},
): Record<string, ConfigOption | null> {
  const result: Record<string, ConfigOption | null> = {}
  for (const model of models) {
    const levels = effortLevelsForModel(models, model.value)
    result[model.value] =
      levels.length > 0 ? buildEffortOption(model, levels, DEFAULT_EFFORT, inherited) : null
  }
  return result
}

/**
 * Fallback `thought_level` option derived from a cached Claude model choice when `AgentOptions`
 * has not yet observed that alias's effort levels.
 */
export function fallbackClaudeEffortOption(choice: {
  value: string
  name?: string
  modelId?: string
  description?: string
}): ConfigOption | undefined {
  const model: ModelInfo = {
    value: choice.value,
    ...(choice.modelId ? { resolvedModel: choice.modelId } : {}),
    displayName: choice.name ?? choice.value,
    description: choice.description ?? '',
  }
  const levels = fallbackClaudeEffortLevels(model)
  if (levels.length === 0) return undefined
  return buildEffortOption(model, levels, DEFAULT_EFFORT, {})
}

function savedEffort(modelSettings: unknown, model: ModelInfo): string | undefined {
  if (!modelSettings || typeof modelSettings !== 'object') return undefined
  const wanted = new Set(
    [model.value, model.resolvedModel ?? model.value].map(canonicalClaudeModel),
  )
  for (const [key, entry] of Object.entries(modelSettings)) {
    if (!wanted.has(canonicalClaudeModel(key)) || !entry || typeof entry !== 'object') continue
    const level = (entry as { effortLevel?: unknown }).effortLevel
    if (typeof level === 'string') return level
  }
  return undefined
}

function modelDefaultEffort(model: ModelInfo): string {
  const aliasFamily = aliasFamilyOf(model.value)
  const candidates: [text: string | undefined, restrict?: ClaudeFamily][] = [
    [model.resolvedModel],
    [model.value],
    [model.displayName],
    model.value === DEFAULT_MODEL || aliasFamily !== null
      ? [model.description, aliasFamily ?? undefined]
      : [undefined],
  ]
  for (const [candidate, restrict] of candidates) {
    if (!candidate) continue
    if (documentedVersionedLevels(candidate, restrict) === null) continue
    const normalized = canonicalClaudeModel(candidate).replace(/[\s.]+/g, '-')
    return (
      MODEL_DEFAULT_EFFORT.find(([pattern]) => pattern.test(normalized))?.[1] ??
      DOCUMENTED_DEFAULT_EFFORT
    )
  }
  return DOCUMENTED_DEFAULT_EFFORT
}

/**
 * The level a session that picked none runs at, as Claude Code resolves it: the environment, then
 * the level saved for the model, then the model's documented default, run as the highest level
 * the model offers at or below it.
 */
export function effortInEffect(
  model: ModelInfo,
  levels: readonly string[],
  inherited: InheritedEffort,
): string {
  const wanted =
    [inherited.env, savedEffort(inherited.modelSettings, model)].find(
      (level) => level !== undefined && EFFORT_ORDER.includes(level),
    ) ?? modelDefaultEffort(model)
  if (levels.includes(wanted)) return wanted
  const rank = EFFORT_ORDER.indexOf(wanted)
  const below = levels.filter((level) => {
    const at = EFFORT_ORDER.indexOf(level)
    return at >= 0 && at <= rank
  })
  return below.at(-1) ?? levels[0]!
}

export function buildConfig(
  models: readonly ModelInfo[],
  choices: SessionChoices,
  modes: readonly string[],
  ultracodeDefault: boolean | null = null,
  inherited: InheritedEffort = {},
): ConfigOption[] {
  const options: ConfigOption[] = [
    {
      id: OPTION_IDS.mode,
      name: t('claude.option.mode'),
      description: t('claude.option.modeDescription'),
      category: 'mode',
      type: 'select',
      value: choices.mode,
      choices: MODES.filter((mode) => modes.includes(mode)).map((mode) => ({
        value: mode,
        name: modeName(mode),
        description: modeDescription(mode),
      })),
    },
  ]
  if (models.length > 0) {
    // Default, and a full id such as `claude-fable-5-2` that Claude Code lists beside its alias,
    // show as the alias, such as `opus` or `fable`, that resolves to the same model. Which models
    // are older is left to the menus, which compare versions within a family.
    const aliases = models.filter(
      (m) => m.value !== DEFAULT_MODEL && m.resolvedModel && m.resolvedModel !== m.value,
    )
    const aliasOf = (value: string) => aliases.find((a) => a.resolvedModel === value)
    const listed: NonNullable<ConfigOption['choices']> = models.map((model) => {
      const same =
        model.value === DEFAULT_MODEL
          ? aliases.find((a) => a.resolvedModel === model.resolvedModel)
          : aliasOf(model.value)
      const modelId =
        model.resolvedModel ?? (model.value === DEFAULT_MODEL ? undefined : model.value)
      return {
        value: model.value,
        name: model.displayName,
        ...(modelId ? { modelId } : {}),
        ...(model.description ? { description: model.description } : {}),
        ...(same ? { shownAs: same.value } : {}),
      }
    })
    // A model the settings name that the list leaves out still shows as the one in use, under the
    // name of the row of the same model: an alias for a full id, or a full id for an alias.
    if (!listed.some((choice) => choice.value === choices.model)) {
      const same = aliasOf(choices.model)
      const named = same ? undefined : namedBy(models, choices.model)
      const row = same ?? named
      listed.push({
        value: choices.model,
        name: row?.displayName ?? choices.model,
        ...(same ? { modelId: choices.model, shownAs: same.value } : {}),
        ...(named ? { modelId: named.resolvedModel ?? named.value, shownAs: named.value } : {}),
        ...(!row && choices.model !== DEFAULT_MODEL ? { modelId: choices.model } : {}),
      })
    }
    options.push({
      id: OPTION_IDS.model,
      name: t('claude.option.model'),
      description: t('claude.option.modelDescription'),
      category: 'model',
      type: 'select',
      value: choices.model,
      choices: listed,
    })
  }
  const current = modelInfo(models, choices.model)
  const levels = effortLevelsForModel(models, choices.model)
  if (levels.length > 0) {
    // A session at its default shows the level that default runs at; there is no Default level.
    const activeModel: ModelInfo = current ?? {
      value: choices.model,
      displayName: choices.model,
      description: '',
    }
    options.push(buildEffortOption(activeModel, levels, choices.effort, inherited))
  }
  if (current?.supportsFastMode) {
    options.push({
      id: OPTION_IDS.fast,
      name: t('claude.option.fast'),
      description: t('claude.option.fastDescription'),
      category: 'model_config',
      type: 'boolean',
      value: choices.fast,
    })
  }
  options.push(ultracodeOption(choices.ultracode, ultracodeDefault))
  return options
}

/** The settings' model, as the model option's value. */
export function settingsModel(models: readonly ModelInfo[], model: unknown): string {
  if (typeof model !== 'string' || model === '') return DEFAULT_MODEL
  return models.find((item) => item.value === model)?.value ?? model
}
