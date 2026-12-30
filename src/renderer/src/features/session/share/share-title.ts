// Huli: what a session's guest and share marks say in full, on its row and in its top bar.

import { useTranslation } from 'react-i18next'
import type { SessionSummary } from '@shared/agent-host'

const LEFT = {
  view: 'row.guestLeftView',
  send: 'row.guestLeftSend',
  approve: 'row.guestLeftApprove',
  none: 'row.guestLeftNone',
} as const

/** For the owner: who started the session, what is left that guest of it, and who else has it. */
export function useShareTitle({
  guest,
  sharedWith,
}: Pick<SessionSummary, 'guest' | 'sharedWith'>): string {
  const { t } = useTranslation('sidebar')
  return [
    guest && t(guest.access ? LEFT[guest.access] : 'row.guestTitle', { name: guest.name }),
    sharedWith &&
      t('row.sharedWithTitle', {
        names: sharedWith.map(({ name }) => name).join(t('row.nameJoin')),
      }),
  ]
    .filter(Boolean)
    .join(t('row.titleJoin'))
}
