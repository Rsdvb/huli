// Huli: Settings › Remote access › 允许其他账号使用: who the owner lets use this computer, a Kite
// Cloud account by its username or a LAN guest by a guest pairing code, and removing them. Main
// keeps the list and checks what this page sends (src/main/computer-guests.ts).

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
import { ControlError, DangerButton, Pill, SetButton, SetInput } from './controls'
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
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [lanOpen, setLanOpen] = useState(false)
  const [pairing, setPairing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ComputerGuest | null>(null)

  const load = (): void => {
    api.remote.guests().then(setResult, (caught: unknown) => setError(errorMessage(caught)))
  }
  useEffect(load, [api])

  const add = (event: FormEvent): void => {
    event.preventDefault()
    const name = username.trim()
    if (!name || busy) return
    setBusy(true)
    setError(null)
    api.remote
      .addGuest(name)
      .then((next) => {
        setResult(next)
        if (next.error) setError(t(`remote.guests.errors.${next.error}`))
        else if (next.cloud === 'ok') {
          setUsername('')
          toast(t('remote.guests.added', { name: name.toLowerCase() }))
        }
      })
      .catch((caught: unknown) => setError(errorMessage(caught)))
      .finally(() => setBusy(false))
  }

  const remove = (guest: ComputerGuest): void => {
    setRemoving(null)
    api.remote.removeGuest(guest.id).then(
      (next) => {
        setResult(next)
        toast(t('remote.guests.removed', { name: guest.name }))
      },
      (caught: unknown) => setError(errorMessage(caught)),
    )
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
      <form className="ui-sg-row" onSubmit={add}>
        <span className="ui-sg-label">
          <SetInput
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder={t('remote.guests.username')}
            aria-label={t('remote.guests.username')}
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
          />
          {cloudNote && <small>{cloudNote}</small>}
        </span>
        <span className="ui-sg-control">
          <ControlError error={error} />
          <SetButton
            type="submit"
            variant="primary"
            icon={<Icon icon={Add01Icon} size={14} />}
            disabled={!username.trim() || busy}
          >
            {t('remote.guests.add')}
          </SetButton>
          <SetButton disabled={!enabled} onClick={() => setLanOpen(true)}>
            {t('remote.guests.addLan')}
          </SetButton>
        </span>
      </form>
      <LanGuestDialog
        open={lanOpen}
        onOpenChange={setLanOpen}
        onName={(name) => {
          setLanOpen(false)
          setPairing(name)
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

/** Names a LAN guest before its pairing code is made. */
function LanGuestDialog({
  open,
  onOpenChange,
  onName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onName: (name: string) => void
}) {
  const { t } = useTranslation(['settings', 'common'])
  const [name, setName] = useState('')
  const trimmed = name.trim()
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!trimmed) return
    onName(trimmed)
    setName('')
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <SettingsDialogContent className="sm:max-w-110">
        <form onSubmit={submit}>
          <SettingsDialogHeader title={t('remote.guests.lanTitle')}>
            {t('remote.guests.lanDescription')}
          </SettingsDialogHeader>
          <SettingsDialogBody>
            <SettingsField label={t('remote.guests.lanName')} htmlFor="lan-guest-name">
              <input
                id="lan-guest-name"
                className={DIALOG_FIELD}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('remote.guests.lanPlaceholder')}
                maxLength={GUEST_NAME_CHARS}
                autoFocus
              />
            </SettingsField>
          </SettingsDialogBody>
          <SettingsDialogFooter>
            <DialogClose render={<SetButton size="md" variant="ghost" />}>
              {t('common:actions.cancel')}
            </DialogClose>
            <SetButton size="md" variant="primary" type="submit" disabled={!trimmed}>
              {t('remote.guests.next')}
            </SetButton>
          </SettingsDialogFooter>
        </form>
      </SettingsDialogContent>
    </Dialog>
  )
}
