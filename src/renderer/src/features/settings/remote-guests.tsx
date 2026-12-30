// Huli: Settings › 远程与电脑 › 访客: who the owner lets use this computer, a Kite Cloud account by
// its username or a guest by the same pairing code as the owner's devices, made for a named guest,
// what each may use of it, and removing them. Main keeps the list and checks what this page sends
// (src/main/computer-guests.ts).

import { useEffect, useState, type FormEvent } from 'react'
import { Add01Icon, FolderLockedIcon, UserIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { ComputerGuest, ComputerGuestsResult } from '@shared/computer-guests'
import { GUEST_NAME_CHARS } from '@shared/remote/device'
import type { GuestLimit } from '@shared/remote/guest-limit'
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
import { ControlError, DangerButton, PathText, Pill, Segmented, SetButton } from './controls'
import { LimitFields } from './guest-limit'
import { limitDraft, NEW_LIMIT, pickedLimit, useGuestVms } from './guest-limit-draft'
import { PairDialog, type PairedGuest } from './remote-pairing'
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
  const [pairing, setPairing] = useState<PairedGuest | null>(null)
  const [editing, setEditing] = useState<ComputerGuest | null>(null)
  const [removing, setRemoving] = useState<ComputerGuest | null>(null)
  const [releasing, setReleasing] = useState<string | null>(null)

  const load = (): void => {
    api.remote.guests().then(setResult, (caught: unknown) => setError(errorMessage(caught)))
  }
  useEffect(load, [api])

  /** Adds a Kite Cloud account; resolves to what went wrong, or null once added. */
  const addAccount = (name: string, limit: GuestLimit | null): Promise<string | null> => {
    setBusy(true)
    setError(null)
    return api.remote
      .addGuest(name, limit)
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

  /** Holds the guest to something else; resolves to what went wrong, or null once it is. */
  const hold = (guest: ComputerGuest, limit: GuestLimit | null): Promise<string | null> => {
    setBusy(true)
    setError(null)
    return api.remote
      .limitGuest(guest.id, limit)
      .then((next) => {
        setResult(next)
        if (next.error) return t(`remote.guests.errors.${next.error}`)
        toast(t('remote.guests.limit.saved', { name: guest.name }))
        return null
      })
      .catch((caught: unknown) => errorMessage(caught))
      .finally(() => setBusy(false))
  }

  const release = (folder: string): void => {
    setReleasing(null)
    setError(null)
    api.remote
      .releaseGuestFolder(folder)
      .then(setResult, (caught: unknown) => setError(errorMessage(caught)))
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
          <GuestRow
            key={guest.id}
            guest={guest}
            codeReady={enabled}
            onAddDevice={() => setPairing({ id: guest.id, name: guest.name })}
            onEdit={() => setEditing(guest)}
            onRemove={() => setRemoving(guest)}
          />
        ))
      )}
      {result?.leftFolders.map((folder) => (
        <div key={folder} className="ui-sg-row">
          <Thing
            mark={<Icon icon={FolderLockedIcon} size={16} />}
            name={<PathText path={folder} />}
          >
            <small>{t('remote.guests.left.description')}</small>
          </Thing>
          <span className="ui-sg-control">
            <SetButton onClick={() => setReleasing(folder)}>
              {t('remote.guests.left.release')}
            </SetButton>
          </span>
        </div>
      ))}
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
        onCode={(guest) => {
          setAdding(false)
          setPairing(guest)
        }}
        onAccount={async (name, limit) => {
          const problem = await addAccount(name, limit)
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
        {...(pairing ? { guest: pairing } : {})}
      />
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SettingsDialogContent className="sm:max-w-115">
          {editing && (
            <LimitForm
              key={editing.id}
              guest={editing}
              busy={busy}
              onSave={async (limit) => {
                const problem = await hold(editing, limit)
                if (!problem) setEditing(null)
                return problem
              }}
            />
          )}
        </SettingsDialogContent>
      </Dialog>
      <AlertDialog open={releasing !== null} onOpenChange={(open) => !open && setReleasing(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('remote.guests.left.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('remote.guests.left.body', { folder: releasing ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => releasing && release(releasing)}>
              {t('remote.guests.left.release')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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

/** What the guest may use, in a line: its kind, and the folder and VM it is held to. */
function useLimitLine(limit: GuestLimit | undefined): string {
  const { t } = useTranslation('settings')
  const vms = useGuestVms()
  if (limit?.kind !== 'folder') return t(`remote.guests.limit.${limit?.kind ?? 'full'}`)
  const vm = vms.find(({ value }) => value === limit.environment)?.name
  return [t('remote.guests.limit.folderOf', { folder: limit.path }), vm].filter(Boolean).join(' · ')
}

function GuestRow({
  guest,
  codeReady,
  onAddDevice,
  onEdit,
  onRemove,
}: {
  guest: ComputerGuest
  /** Remote access is on, so a pairing code can be made. */
  codeReady: boolean
  onAddDevice: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation('settings')
  const limit = useLimitLine(guest.limit)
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
        <small title={limit}>{limit}</small>
        <small>
          {devices}
          {sessions > 0 ? ` · ${t('remote.guests.sessions', { count: sessions })}` : ''}
        </small>
      </Thing>
      <span className="ui-sg-control">
        {/* An account's devices join by themselves. */}
        {guest.kind === 'lan' && (
          <SetButton
            disabled={!codeReady}
            title={t(codeReady ? 'remote.guests.addDeviceHint' : 'remote.guests.codeNeedsRemote')}
            onClick={onAddDevice}
          >
            {t('remote.guests.addDevice')}
          </SetButton>
        )}
        <SetButton onClick={onEdit}>{t('remote.guests.limit.edit')}</SetButton>
        <DangerButton onClick={onRemove}>{t('remote.guests.remove')}</DangerButton>
      </span>
    </div>
  )
}

/** 修改: what a guest added before may use from now on. */
function LimitForm({
  guest,
  busy,
  onSave,
}: {
  guest: ComputerGuest
  busy: boolean
  onSave: (limit: GuestLimit | null) => Promise<string | null>
}) {
  const { t } = useTranslation(['settings', 'common'])
  const [draft, setDraft] = useState(() => limitDraft(guest.limit))
  const [problem, setProblem] = useState<string | null>(null)
  const limit = pickedLimit(draft)
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (limit === undefined || busy) return
    setProblem(null)
    void onSave(limit).then(setProblem)
  }
  return (
    <form onSubmit={submit}>
      <SettingsDialogHeader title={t('remote.guests.limit.editTitle', { name: guest.name })}>
        {t('remote.guests.limit.editDescription')}
      </SettingsDialogHeader>
      <SettingsDialogBody>
        <LimitFields
          draft={draft}
          disabled={busy}
          onChange={(next) => {
            setDraft(next)
            setProblem(null)
          }}
        />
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
          disabled={limit === undefined || busy}
        >
          {t('remote.guests.limit.save')}
        </SetButton>
      </SettingsDialogFooter>
    </form>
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
  onCode: (guest: PairedGuest) => void
  onAccount: (username: string, limit: GuestLimit | null) => Promise<string | null>
}) {
  const { api } = useHostScope()
  const { t } = useTranslation(['settings', 'common'])
  const [way, setWay] = useState<GuestWay>('code')
  const [name, setName] = useState('')
  const [draft, setDraft] = useState(NEW_LIMIT)
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const trimmed = name.trim()
  const limit = pickedLimit(draft)
  const waiting = busy || checking
  const done = (): void => {
    setName('')
    setDraft(NEW_LIMIT)
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (!trimmed || limit === undefined || waiting) return
    setProblem(null)
    if (way === 'code') {
      // Said here, since the code's own dialog has no way back to the folder.
      setChecking(true)
      api.remote
        .checkGuestLimit(limit, null)
        .then(
          (refused) => {
            if (refused) return setProblem(t(`remote.guests.errors.${refused}`))
            onCode({ name: trimmed, limit })
            done()
          },
          (caught: unknown) => setProblem(errorMessage(caught)),
        )
        .finally(() => setChecking(false))
      return
    }
    void onAccount(trimmed, limit).then((next) => {
      setProblem(next)
      if (!next) done()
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
            <LimitFields
              draft={draft}
              disabled={waiting}
              onChange={(next) => {
                setDraft(next)
                setProblem(null)
              }}
            />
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
              loading={waiting}
              disabled={
                !trimmed || limit === undefined || waiting || (way === 'code' && !codeReady)
              }
            >
              {t(way === 'code' ? 'remote.guests.next' : 'remote.guests.add')}
            </SetButton>
          </SettingsDialogFooter>
        </form>
      </SettingsDialogContent>
    </Dialog>
  )
}
