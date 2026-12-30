// Huli: a session shared with this guest waits on its computer's owner: the line that says so in
// place of a request's buttons, which would fail (`@shared/remote/shared-answers`).

import type { ReactNode } from 'react'
import { UserIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { plainRequest } from '@shared/permission-queue'
import type { SharedAccess } from '@shared/remote/guest'
import { sharedAnswers } from '@shared/remote/shared-answers'
import type { ThreadEntry } from '@shared/thread'
import { Glyph } from '@renderer/features/shell/glyph'
import { useThreadsStore } from '@renderer/stores/threads'

/** Whether the entry asks the user something, as a card with buttons that answer it. */
function asks(entry: ThreadEntry): boolean {
  if (entry.kind === 'tool' || entry.kind === 'bot_work_request') return !!entry.permission
  if (entry.kind === 'memory') return entry.status === 'proposed'
  if (entry.kind === 'genui' || entry.kind === 'decision') return entry.status === 'waiting'
  return (
    ('decision' in entry && entry.decision === null) ||
    ('outcome' in entry && entry.outcome === null) ||
    ('phase' in entry && String(entry.phase).startsWith('pending_'))
  )
}

/** Whether the card says by itself that the owner answers, and keeps its other parts to open. */
function saysSo(entry: ThreadEntry): boolean {
  if (entry.kind !== 'tool' || !entry.permission) return false
  return !!entry.permission.plan || plainRequest({ ...entry, permission: entry.permission })
}

/** The line in place of a request's buttons. */
export function OwnerAnswers() {
  const { t } = useTranslation('session')
  return (
    <p className="ks-owner-answers">
      <Glyph icon={UserIcon} className="size-3.5 shrink-0" />
      <span>{t('share.ownerAnswers')}</span>
    </p>
  )
}

/**
 * An entry of a shared session: while it asks what only the owner may answer, its card is there to
 * read, with nothing in it to press and the line under it. A tool's plain request and a plan say
 * so on their own cards, whose parts a guest still opens.
 */
export function SharedEntry({
  sessionId,
  entryId,
  shared,
  children,
}: {
  sessionId: string
  entryId: string
  shared: SharedAccess
  children: ReactNode
}) {
  const held = useThreadsStore((s) => {
    const entry = s.replicas[sessionId]?.state?.byId[entryId]
    return !!entry && asks(entry) && !sharedAnswers(entry, shared) && !saysSo(entry)
  })
  return (
    <div className="ks-shared-entry" data-held={held || undefined}>
      <div inert={held}>{children}</div>
      {held && <OwnerAnswers />}
    </div>
  )
}
