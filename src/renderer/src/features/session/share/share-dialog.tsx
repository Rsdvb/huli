// Huli: the dialog of 共享给访客… in a session's menu: each guest of the session's computer, and
// whether the session is not shared with it, to read alone, or to send in as well. A choice takes
// effect at once. Mounted once for the window.

import { useEffect, useState } from 'react'
import { UserIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { SessionSummary } from '@shared/agent-host'
import type { SessionShare, SharedAccess } from '@shared/remote/guest'
import { SegmentedControl } from '@renderer/components/affect/segmented-control'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { Spinner } from '@renderer/components/ui/spinner'
import { Glyph } from '@renderer/features/shell/glyph'
import { errorCode, errorMessage, host } from '@renderer/lib/host'
import { sessionTitle } from '@renderer/stores/sessions'
import { openSettings } from '@renderer/stores/view'
import { closeShare, useShareStore } from './share'

export function SessionShareDialog() {
  const summary = useShareStore((s) => s.summary)
  return (
    <Dialog open={summary !== null} onOpenChange={(open) => !open && closeShare()}>
      <DialogContent className="sm:max-w-lg">
        {summary && <ShareForm key={summary.id} summary={summary} />}
      </DialogContent>
    </Dialog>
  )
}

type Choice = SharedAccess | 'off'

function ShareForm({ summary }: { summary: SessionSummary }) {
  const { t } = useTranslation('session')
  const [guests, setGuests] = useState<SessionShare[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const sessionId = summary.id

  useEffect(() => {
    let gone = false
    host('sessions.shares', { sessionId }).then(
      (result) => !gone && setGuests(result.guests),
      (caught: unknown) => {
        if (gone) return
        const code = errorCode(caught)
        setError(
          code === 'unknown_method'
            ? t('share.old')
            : code === 'forbidden'
              ? t('share.ownerOnly')
              : errorMessage(caught),
        )
      },
    )
    return () => {
      gone = true
    }
  }, [sessionId, t])

  const choose = async (guest: SessionShare, choice: Choice) => {
    if (choice === (guest.access ?? 'off')) return
    setBusy(guest.id)
    setError(null)
    try {
      const access = choice === 'off' ? null : choice
      const result = await host('sessions.share', { sessionId, guestId: guest.id, access })
      setGuests(result.guests)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('share.title')}</DialogTitle>
        <DialogDescription>
          {t('share.description', { title: sessionTitle(summary) })}
        </DialogDescription>
      </DialogHeader>
      {guests === null && !error && (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      )}
      {guests?.length === 0 && (
        <div className="flex flex-col items-start gap-3 py-2">
          <p className="text-ui text-muted-foreground">{t('share.none')}</p>
          <Button
            variant="outline"
            onClick={() => {
              closeShare()
              openSettings('remote')
            }}
          >
            {t('share.openSettings')}
          </Button>
        </div>
      )}
      {guests !== null && guests.length > 0 && (
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
          {guests.map((guest) => (
            <li key={guest.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5">
              <Glyph icon={UserIcon} className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-24 flex-1 truncate text-ui" title={guest.name}>
                {guest.name}
              </span>
              <SegmentedControl<Choice>
                aria-label={t('share.accessOf', { name: guest.name })}
                variant="tray"
                size="sm"
                disabled={busy !== null}
                value={guest.access ?? 'off'}
                onChange={(choice) => void choose(guest, choice)}
                options={[
                  { value: 'off', label: t('share.off') },
                  { value: 'view', label: t('share.view') },
                  ...(guest.watch ? [] : [{ value: 'send' as const, label: t('share.send') }]),
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      {guests !== null && guests.length > 0 && (
        <p className="text-xs leading-relaxed text-muted-foreground">{t('share.note')}</p>
      )}
      {error && (
        <p role="alert" className="text-xs wrap-anywhere text-danger">
          {error}
        </p>
      )}
    </>
  )
}
