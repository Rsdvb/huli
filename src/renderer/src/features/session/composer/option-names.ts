import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { isFastModeOption, namedEffortLevel } from '@shared/effort'
import { vmReading } from '@shared/isolation-connect'
import type { ConfigOption } from '@shared/thread'
import { levelsTranslate } from './level-name'
import type { SelectOption } from './levels'

// What agents call the options and choices the interface has a name for, in lower case. A name
// matches whole, so one that says more than these, such as "Default (Opus)", stays the agent's.
const OPTIONS = {
  effort: 'effort',
  reasoning: 'effort',
  'reasoning effort': 'effort',
  'thinking effort': 'effort',
  'thinking level': 'effort',
  mode: 'optionNames.mode',
  'permission mode': 'permissionMode',
  model: 'model',
  agent: 'optionNames.agent',
  speed: 'speed',
  verbosity: 'optionNames.verbosity',
  'context window': 'optionNames.contextWindow',
} as const

const CHOICES = {
  default: 'default',
  auto: 'auto',
  automatic: 'auto',
  standard: 'standard',
  normal: 'normal',
  fast: 'fast',
  none: 'none',
  on: 'on',
  enabled: 'on',
  disabled: 'off',
} as const

function known<T extends object>(names: T, name: string): T[keyof T] | null {
  const key = name.trim().toLowerCase()
  return Object.hasOwn(names, key) ? names[key as keyof T] : null
}

/**
 * The names the composer's controls and the model menus show for an agent's options, in the
 * interface's language where Kettu knows them, else the agent's own. Only for showing: what is
 * stored, sent or searched keeps the agent's names. An effort level's own name comes from
 * `useLevelName`, which a setting of its own governs, and never from `choice`.
 */
export function useOptionNames() {
  const { t, i18n } = useTranslation('composer')
  const translates = levelsTranslate(i18n.language)
  return useMemo(() => {
    const names = {
      effort: t('controls.effort'),
      option: (option: Pick<ConfigOption, 'id' | 'category' | 'name'>): string => {
        if (isFastModeOption(option)) return t('controls.fastMode')
        const key = translates ? known(OPTIONS, option.name) : null
        return key ? t(`controls.${key}`) : option.name
      },
      choice: (name: string, optionId?: string): string => {
        // A VM name is chosen by the user, even when it looks like a reasoning level.
        if (!translates || optionId === 'cage-environment') return name
        const key = known(CHOICES, name)
        if (key) return t(`controls.choices.${key}`)
        const level = namedEffortLevel(name)
        return level ? t(`controls.effortLevels.${level}`) : name
      },
      choices: ({ id, choices }: Pick<SelectOption, 'id' | 'choices'>) =>
        choices.map((c) => ({ value: c.value, label: names.choice(c.name, id) })),
      /** The line that explains an option, or one of its choices. */
      hint: (option: ConfigOption, config: readonly ConfigOption[], choice?: string): string => {
        // The VM reports its state as a code, for the interface to put in words.
        if (option.id === 'cage-environment')
          return vmReading(config, option.value, i18n.language.startsWith('zh')).message
        return (
          option.description ??
          (choice === undefined ? names.option(option) : names.choice(choice, option.id))
        )
      },
    }
    return names
  }, [t, translates, i18n.language])
}
