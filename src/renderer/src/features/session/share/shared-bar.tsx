// Huli: in place of the composer of a session the computer's owner shared with this guest to read
// alone.

import { ViewIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { Glyph } from '@renderer/features/shell/glyph'

export function SharedBar() {
  const { t } = useTranslation('session')
  return (
    <div className="ks-bar">
      <Glyph icon={ViewIcon} className="ks-bar__icon size-4 shrink-0" />
      <p>{t('share.viewOnly')}</p>
    </div>
  )
}
