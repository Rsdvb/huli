// Huli: Settings › 远程与电脑 › 访客: who the owner lets use this computer, a Kite Cloud account by
// its username or a guest by the same pairing code as the owner's devices, made for a named guest,
// and removing them. Main keeps the list and checks what this page sends
// (src/main/computer-guests.ts).

import { useEffect, useState, type FormEvent } from 'react'
import { Add01Icon, UserIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { ComputerGuest, ComputerGuestsResult } from '@shared/computer-guests'
import { GUEST_NAME_CHARS } from '@shared/remote/device'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@renderer/components/ui/alert-dialog'
import { Icon } from '@renderer/components/affect/app-shell'
import { Dialog, DialogClose } from '@renderer/components/ui/dialog'
import { toast } from '@renderer/components/ui/toast'
import { errorMessage } from '@renderer/lib/host'
import { useHostScope } from '@renderer/stores/host-scope'
import { useSessionsStore } from '@renderer/stores/sessions'
import { ControlError, DangerButton, Pill, Segmented, SetButton } from './controls'
import { PairDialog } from './remote-pairing'
import { PendingItemRow, Thing } from './rows'
import {
  DIALOG_FIELD,
  SettingsDialogBody,
  SettingsDialogContent,
  SettingsDialogFooter,
  SettingsDialogHeader,
  SettingsField,
} from './settings-dialog'

/** The guests, the form to add one and the LAN guest's code, as one block of rows. */
export function GuestsPanel({ enabled }: { enabled: boolean }) {
  const { api } = useHostScope()
  const { t } = useTranslation(['settings', 'common'])
  const [result, setResult] = useState<ComputerGuestsResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [pairing, setPairing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ComputerGuest | null>(null)

  const load = (): void => {
    api.remote.guests().then(setResult, (caught: unknown) => setError(errorMessage(caught)))
  }
  useEffect(load, [api])

  /** Adds a Kite Cloud account; resolves to what went wrong, or null once added. */
  const addAccount = (name: string): Promise<string | null> => {
    setBusy(true)
    setError(null)
    return api.remote
      .addGuest(name)
      .then((next) => {
        setResult(next)
        if (next.error) return t(`remote.guests.errors.${next.error}`)
        if (next.cloud !== 'ok') return t(`remote.guests.cloudState.${next.cloud}`)
        toast(t('remote.guests.added', { name: name.toLowerCase() }))
        return null
      })
      .catch((caught: unknown) => errorMessage(caught))
      .finally(() => setBusy(false))
  }

  const remove = (guest: ComputerGuest): void => {
    setRemoving(null)
    setBusy(true)
    setError(null)
    api.remote
      .removeGuest(guest.id)
      .then(
        (next) => {
          setResult(next)
          if (!('local' in next) || next.local !== true) {
            setError(t('remote.device.failed.not_removed'))
            return
          }
          if (next.cloud !== 'ok' || !('cloudRemoved' in next) || next.cloudRemoved !== true) {
            setError(
              t(`remote.guests.cloudState.${next.cloud === 'ok' ? 'unavailable' : next.cloud}`),
            )
            return
          }
          toast(t('remote.guests.removed', { name: guest.name }))
        },
        (caught: unknown) => setError(errorMessage(caught)),
      )
      .finally(() => setBusy(false))
  }

  const cloudNote =
    result && result.cloud !== 'ok' ? t(`remote.guests.cloudState.${result.cloud}`) : null
  return (
    <div className="k-guests">
      <div className="ui-sg-row">
        <span className="ui-sg-label">
          <small>{t('remote.guests.description')}</small>
        </span>
      </div>
      {result === null && !error ? (
        <PendingItemRow label={t('remote.guests.loading')} />
      ) : result && result.guests.length === 0 ? (
        <div className="ui-sg-row">
          <span className="ui-sg-label">
            <small>{t('remote.guests.none')}</small>
          </span>
        </div>
      ) : (
        result?.guests.map((guest) => (
          <GuestRow key={guest.id} guest={guest} onRemove={() => setRemoving(guest)} />
        ))
      )}
      <div className="ui-sg-row">
        <span className="ui-sg-label">{cloudNote && <small>{cloudNote}</small>}</span>
        <span className="ui-sg-control">
          <ControlError error={error} />
          <SetButton
            variant="primary"
            icon={<Icon icon={Add01Icon} size={14} />}
            onClick={() => setAdding(true)}
          >
            {t('remote.guests.addButton')}
          </SetButton>
        </span>
      </div>
      <AddGuestDialog
        open={adding}
        onOpenChange={setAdding}
        codeReady={enabled}
        busy={busy}
        onCode={(name) => {
          setAdding(false)
          setPairing(name)
        }}
        onAccount={async (name) => {
          const problem = await addAccount(name)
          if (!problem) setAdding(false)
          return problem
        }}
      />
      <PairDialog
        open={pairing !== null}
        onOpenChange={(open) => {
          if (open) return
          setPairing(null)
          load()
        }}
        {...(pairing ? { guestName: pairing } : {})}
      />
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('remote.guests.removeTitle', { name: removing?.name ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('remote.guests.removeBody', { name: removing?.name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove(removing)}>
              {t('remote.guests.removeConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function GuestRow({ guest, onRemove }: { guest: ComputerGuest; onRemove: () => void }) {
  const { t } = useTranslation('settings')
  // The guest's sessions as the owner's list holds them, marked with the guest.
  const sessions = useSessionsStore(
    (s) => Object.values(s.byId).filter((session) => session.guest?.id === guest.id).length,
  )
  const devices =
    guest.devices.length > 0
      ? `${t('remote.guests.devices', { count: guest.devices.length })} · ${guest.devices
          .map((device) => device.name)
          .join('、')}`
      : t('remote.guests.noDevices')
  return (
    <div className="ui-sg-row" data-guest={guest.id}>
      <Thing
        mark={<Icon icon={UserIcon} size={16} />}
        name={
          <>
            {guest.name}{' '}
            <Pill tone={guest.kind === 'cloud' ? 'primary' : 'neutral'}>
              {t(guest.kind === 'cloud' ? 'remote.guests.cloud' : 'remote.guests.lan')}
            </Pill>
          </>
        }
      >
        <small>
          {devices}
          {sessions > 0 ? ` · ${t('remote.guests.sessions', { count: sessions })}` : ''}
        </small>
      </Thing>
      <span className="ui-sg-control">
        <DangerButton onClick={onRemove}>{t('remote.guests.remove')}</DangerButton>
      </span>
    </div>
  )
}

type GuestWay = 'code' | 'account'

/**
 * 添加访客: the guest's name and a pairing code, the same code as for the owner's own devices but
 * pairing the device as this guest; or a Kite Cloud account by its username.
 */
function AddGuestDialog({
  open,
  onOpenChange,
  codeReady,
  busy,
  onCode,
  onAccount,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Remote access is on, so a pairing code can be made. */
  codeReady: boolean
  busy: boolean
  onCode: (name: string) => void
  onAccount: (username: string) => Promise<string | null>
}) {
  const { t } = useTranslation(['settings', 'common'])
  const [way, setWay] = useState<GuestWay>('code')
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const trimmed = name.trim()
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!trimmed || busy) return
    setProblem(null)
    if (way === 'code') {
      onCode(trimmed)
      setName('')
      return
    }
    void onAccount(trimmed).then((next) => {
      setProblem(next)
      if (!next) setName('')
    })
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <SettingsDialogContent className="sm:max-w-115">
        <form onSubmit={submit}>
          <SettingsDialogHeader title={t('remote.guests.addButton')}>
            {t('remote.guests.addDescription')}
          </SettingsDialogHeader>
          <SettingsDialogBody>
            <Segmented
              label={t('remote.guests.addButton')}
              value={way}
              onChange={(next) => {
                setWay(next)
                setProblem(null)
              }}
              options={[
                { value: 'code', label: t('remote.guests.lan') },
                { value: 'account', label: t('remote.guests.cloud') },
              ]}
            />
            <p className="kettu-sd__text">
              {t(way === 'code' ? 'remote.guests.wayCodeHint' : 'remote.guests.wayAccountHint')}
            </p>
            <SettingsField
              label={t(way === 'code' ? 'remote.guests.lanName' : 'remote.guests.username')}
              htmlFor="guest-name"
            >
              <input
                id="guest-name"
                className={DIALOG_FIELD}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t(
                  way === 'code' ? 'remote.guests.lanPlaceholder' : 'remote.guests.username',
                )}
                maxLength={way === 'code' ? GUEST_NAME_CHARS : 32}
                autoComplete="off"
                spellCheck={false}
                autoFocus
              />
            </SettingsField>
            {way === 'code' && !codeReady && (
              <p className="kettu-sd__error">{t('remote.guests.codeNeedsRemote')}</p>
            )}
            {problem && (
              <p role="alert" className="kettu-sd__error">
                {problem}
              </p>
            )}
          </SettingsDialogBody>
          <SettingsDialogFooter>
            <DialogClose render={<SetButton size="md" variant="ghost" />}>
              {t('common:actions.cancel')}
            </DialogClose>
            <SetButton
              size="md"
              variant="primary"
              type="submit"
              loading={busy}
              disabled={!trimmed || busy || (way === 'code' && !codeReady)}
            >
              {t(way === 'code' ? 'remote.guests.next' : 'remote.guests.add')}
            </SetButton>
          </SettingsDialogFooter>
        </form>
      </SettingsDialogContent>
    </Dialog>
  )
}
