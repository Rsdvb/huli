// Huli: in the session's top bar, for the owner alone: the guest who started the session, or that it
// is shared with some. A click opens 共享给访客, where what each may do is changed.

import { UserMultipleIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { SessionSummary } from '@shared/agent-host'
import { Glyph } from '@renderer/features/shell/glyph'
import { askShare, showsShare } from './share'
import { useShareTitle } from './share-title'

export function ShareChip({ summary }: { summary: SessionSummary }) {
  const { t } = useTranslation('sidebar')
  const title = useShareTitle(summary)
  if (!showsShare(summary)) return null
  const { guest, sharedWith } = summary
  return (
    <button
      type="button"
      title={title}
      aria-label={`${title} · ${t('row.share')}`}
      onClick={() => askShare(summary)}
      className="ks-chip app-region-no-drag"
    >
      <Glyph icon={UserMultipleIcon} size={13} />
      <span className="max-w-28 truncate">
        {guest ? guest.name : t('row.sharedCount', { count: sharedWith?.length ?? 0 })}
      </span>
    </button>
  )
}
