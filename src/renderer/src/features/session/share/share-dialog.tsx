// Huli: the dialog of 共享给访客… in a session's menu: each guest of the session's computer, and
// whether the session is not shared with it, to read alone, or to send in as well. One a guest
// started is its creator's whole until the owner says less here, and once that guest is gone the
// owner gives it to another; the same goes for all of that guest's sessions at once. A choice takes
// effect at once. Mounted once for the window.

import { useEffect, useState } from 'react'
import { UserIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { SessionSummary } from '@shared/agent-host'
import type { GuestAccess, SessionShare, SessionShares } from '@shared/remote/guest'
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
      <DialogContent className="sm:max-w-xl">
        {summary && <ShareForm key={summary.id} summary={summary} />}
      </DialogContent>
    </Dialog>
  )
}

type Choice = GuestAccess | 'off'
type Scope = 'one' | 'all'

function ShareForm({ summary }: { summary: SessionSummary }) {
  const { t } = useTranslation('session')
  const [shares, setShares] = useState<SessionShares | null>(null)
  const [scope, setScope] = useState<Scope>('one')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sessionId = summary.id
  const ofGuest = summary.guest !== undefined

  useEffect(() => {
    let gone = false
    host('sessions.shares', { sessionId, ...(scope === 'all' ? { all: true } : {}) }).then(
      (result) => {
        if (gone) return
        // A host from before a guest's own sessions could be shared does not say who started it.
        if (ofGuest && result.creator === undefined) setError(t('share.oldGuest'))
        else setShares(result)
      },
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
  }, [sessionId, scope, ofGuest, t])

  const choose = async (guest: SessionShare, choice: Choice) => {
    setBusy(true)
    setError(null)
    try {
      const access = choice === 'off' ? null : choice
      setShares(
        await host('sessions.share', {
          sessionId,
          guestId: guest.id,
          access,
          ...(scope === 'all' ? { all: true } : {}),
        }),
      )
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const title = sessionTitle(summary)
  const creator = shares?.creator
  const guests = shares?.guests
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('share.title')}</DialogTitle>
        <DialogDescription>
          {creator
            ? t(creator.here ? 'share.ofGuest' : 'share.ofGone', { title, name: creator.name })
            : t('share.description', { title })}
        </DialogDescription>
      </DialogHeader>
      {!shares && !error && (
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
      {guests && guests.length > 0 && creator && creator.sessions > 1 && (
        <SegmentedControl<Scope>
          aria-label={t('share.scope')}
          className="justify-self-start"
          variant="tray"
          size="sm"
          disabled={busy}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'one', label: t('share.scopeOne') },
            {
              value: 'all',
              label: t('share.scopeAll', { name: creator.name, count: creator.sessions }),
            },
          ]}
        />
      )}
      {guests && guests.length > 0 && (
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
          {guests.map((guest) => (
            <li key={guest.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5">
              <Glyph icon={UserIcon} className="size-4 shrink-0 text-muted-foreground" />
              <div className="flex min-w-24 flex-1 flex-col">
                <span className="truncate text-ui" title={guest.name}>
                  {guest.name}
                </span>
                {(guest.creator || guest.mixed) && (
                  <span className="text-xs text-muted-foreground">
                    {t(guest.mixed ? 'share.mixed' : 'share.creator')}
                  </span>
                )}
              </div>
              <SegmentedControl<Choice | 'mixed'>
                aria-label={t('share.accessOf', { name: guest.name })}
                variant="tray"
                size="sm"
                disabled={busy}
                value={guest.mixed ? 'mixed' : (guest.access ?? 'off')}
                onChange={(choice) => choice !== 'mixed' && void choose(guest, choice)}
                options={[
                  { value: 'off', label: t('share.off') },
                  { value: 'view', label: t('share.view') },
                  ...(guest.watch ? [] : [{ value: 'send' as const, label: t('share.send') }]),
                  // Whole holds this too; a host from before it does not offer it.
                  ...((guest.approves && !guest.whole) || guest.access === 'approve'
                    ? [{ value: 'approve' as const, label: t('share.approve') }]
                    : []),
                  ...(guest.whole ? [{ value: 'own' as const, label: t('share.own') }] : []),
                ]}
              />
            </li>
          ))}
        </ul>
      )}
      {guests && guests.length > 0 && (
        <div className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
          {guests.some((guest) => guest.whole) && <p>{t('share.ownNote')}</p>}
          {guests.some((guest) => guest.approves && !guest.whole) && (
            <p>{t('share.approveNote')}</p>
          )}
          <p>{t('share.note')}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs wrap-anywhere text-danger">
          {error}
        </p>
      )}
    </>
  )
}
