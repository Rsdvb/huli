// Huli: in a session shared with this guest, the mode and the model it runs with, to read alone:
// the computer's owner sets them, so the composer has no menus that would fail.

import { useTranslation } from 'react-i18next'
import type { SelectOption } from '../composer/levels'
import { shownChoice } from '../composer/model-list'
import { useOptionNames } from '../composer/option-names'

export function OwnerSettings({
  mode,
  model,
}: {
  mode: SelectOption | undefined
  model: SelectOption | undefined
}) {
  const { t } = useTranslation('session')
  const names = useOptionNames()
  const shown = [mode, model].flatMap((option) => {
    if (option?.value === undefined) return []
    const value = String(option.value)
    return [names.choice(shownChoice(option.choices, value)?.name ?? value)]
  })
  if (shown.length === 0) return null
  return (
    <span
      className="max-w-56 min-w-0 truncate px-1.5 text-xs text-tertiary"
      title={t('share.ownerSets')}
    >
      {shown.join(' · ')}
    </span>
  )
}
