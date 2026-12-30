import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BrowserIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import {
  acceleratorKeys,
  defaultStopShortcut,
  isStopShortcut,
  normalizeComputerAppId,
  type ComputerApp,
  type ComputerPermission,
  type ComputerPermissionKind,
  ELEVATED_MODES,
  type ElevatedHelperChange,
  type ElevatedHelperState,
  type ElevatedMode,
} from '@shared/computer-use'
import type { Platform } from '@shared/platform'
import { Icon } from '@renderer/components/affect/app-shell'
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
import { Kbd, KbdGroup } from '@renderer/components/ui/kbd'
import { SheetInput } from '@renderer/components/ui/themed-field'
import { errorMessage, host } from '@renderer/lib/host'
import { useHostContext } from '@renderer/lib/host-features'
import { platform } from '@renderer/lib/platform'
import { cn } from '@renderer/lib/utils'
import { useHostScope } from '@renderer/stores/host-scope'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  ControlError,
  LoadingDots,
  Pill,
  SetButton,
  SettingSelect,
  SettingSwitch,
} from './controls'
import { BlockLine, EmptyCard, ItemLine, PendingCard, Thing } from './rows'

/**
 * Huli: whether agents may drive programs run as administrator: off (the default) or always.
 * Turning it on waits on a dialog that says what an agent outside a sandbox could do with it, and
 * nothing changes until the user confirms. The helper's install in Program Files is its own
 * step, only when the user chooses Install while it is on; Remove stays here whatever the setting,
 * since turning it off leaves the helper installed, so Settings asks the helper how the install
 * stands whatever the setting.
 */
export function ElevatedChoice({ text }: { text: ReactNode }) {
  const { t } = useTranslation('settings')
  const mode = useSettingsStore((s) => s.settings.computerUse.elevated)
  const [asking, setAsking] = useState<ElevatedMode | null>(null)
  const [state, setState] = useState<ElevatedHelperState | null>(null)
  const [busy, setBusy] = useState<'install' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Asked again after each change of the setting, so turning it off offers removal.
  const [looked, setLooked] = useState(0)
  useEffect(() => {
    let gone = false
    host('computer.elevatedStatus', undefined).then(
      (answer) => !gone && setState(answer.state),
      () => !gone && setState(null),
    )
    return () => {
      gone = true
    }
  }, [looked])
  const save = (next: ElevatedMode) => {
    setError(null)
    useSettingsStore
      .getState()
      .update({ computerUse: { elevated: next } })
      .then(() => setLooked((n) => n + 1))
      .catch((caught: unknown) => setError(errorMessage(caught)))
  }
  const choose = (next: ElevatedMode) => {
    if (ELEVATED_MODES.indexOf(next) > ELEVATED_MODES.indexOf(mode)) setAsking(next)
    else save(next)
  }
  const change = async (what: 'install' | 'remove') => {
    setBusy(what)
    setError(null)
    try {
      const answer: ElevatedHelperChange = await host(
        what === 'install' ? 'computer.installElevated' : 'computer.uninstallElevated',
        undefined,
      )
      setState(answer.state)
      const done = what === 'install' ? answer.state === 'current' : answer.state === 'missing'
      if (done) return
      if (answer.cancelled) setError(t('computer.elevated.cancelled'))
      else if (answer.state !== 'tampered') {
        setError(t('computer.elevated.failed', { code: answer.exitCode ?? '?' }))
      }
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(null)
    }
  }
  const installed = state === 'current' || state === 'outdated' || state === 'tampered'
  const canInstall = mode !== 'off' && (state === 'missing' || state === 'outdated')
  const note =
    state === 'tampered'
      ? t('computer.elevated.tampered')
      : mode === 'off' && installed
        ? t('computer.elevated.leftInstalled')
        : state === 'outdated'
          ? t('computer.elevated.outdated')
          : state === 'missing' && mode !== 'off'
            ? t('computer.elevated.install.note')
            : null
  return (
    <>
      <BlockLine text={text}>
        <ControlError error={error} />
        <SettingSelect
          label={t('computer.elevated.name')}
          value={mode}
          disabled={busy !== null}
          options={ELEVATED_MODES.map((value) => ({
            value,
            label: t(`computer.elevated.mode.${value}`),
            hint: t(`computer.elevated.hint.${value}`),
            danger: value === 'always',
          }))}
          onChange={choose}
        />
      </BlockLine>
      {(note || installed || canInstall) && (
        <div className="k-block-note flex flex-wrap items-center gap-2">
          {note && <span className="min-w-0 flex-1">{note}</span>}
          {busy ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <LoadingDots decorative className="size-3.5" />
              {t('computer.elevated.waiting')}
            </span>
          ) : (
            <>
              {canInstall && (
                <SetButton size="sm" onClick={() => void change('install')}>
                  {state === 'missing'
                    ? t('computer.elevated.install.action')
                    : t('computer.elevated.reinstall')}
                </SetButton>
              )}
              {installed && (
                <SetButton size="sm" variant="ghost" onClick={() => void change('remove')}>
                  {t('computer.elevated.remove')}
                </SetButton>
              )}
            </>
          )}
        </div>
      )}
      <ElevatedConfirm
        mode={asking}
        onAnswer={(confirmed) => {
          const next = asking
          setAsking(null)
          if (confirmed && next) save(next)
        }}
      />
    </>
  )
}

/**
 * Asks before administrator use is turned on: an agent outside a sandbox runs as the user, so it can
 * take over the administrator prompt; what the design cannot fix; and that it is the user's call.
 */
export function ElevatedConfirm({
  mode,
  onAnswer,
}: {
  mode: ElevatedMode | null
  onAnswer: (confirmed: boolean) => void
}) {
  const { t } = useTranslation(['settings', 'common'])
  return (
    <AlertDialog open={mode !== null} onOpenChange={(next) => !next && onAnswer(false)}>
      <AlertDialogContent className="sm:max-w-[460px]">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('computer.elevated.confirm.title')}</AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            <span className="block">{t('computer.elevated.confirm.hijack')}</span>
            <span className="block">{t('computer.elevated.confirm.always')}</span>
            <span className="block">{t('computer.elevated.confirm.unfixed')}</span>
            <span className="block">{t('computer.elevated.confirm.yours')}</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => onAnswer(true)}>
            {t('computer.elevated.confirm.allowAlways')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 当前所选主机（本机或已配对远程桌面主机）的 Computer use 布尔开关 */
export function ComputerSwitch({
  label,
  setting = 'enabled',
  readOnly = false,
}: {
  label: string
  setting?: 'enabled' | 'pauseOnUse' | 'allowForeground' | 'allowRemoteAgentAutomation'
  /** Huli: a choice only the computer itself makes, shown as its state on a paired host's page. */
  readOnly?: boolean
}) {
  const { useSettingsStore: useScopedSettings } = useHostScope()
  // An older host sends no allowForeground, which reads as its default, on.
  const checked = useScopedSettings((s) => s.settings.computerUse[setting] ?? true)
  const [error, setError] = useState<string | null>(null)
  if (readOnly) return <ComputerBooleanPill value={checked} />
  return (
    <>
      <ControlError error={error} />
      <SettingSwitch
        label={label}
        checked={checked}
        onChange={(on) => {
          setError(null)
          useScopedSettings
            .getState()
            .update({ computerUse: { [setting]: on } })
            .catch((e: unknown) => setError(errorMessage(e)))
        }}
      />
    </>
  )
}

/** Local-only switch for allowing paired computers' Agents to automate this host; read-only remotely. */
export function RemoteAgentAutomationControl({
  label,
  remote,
}: {
  label: string
  remote: boolean
}) {
  const { useSettingsStore: useScopedSettings } = useHostScope()
  const checked = useScopedSettings((s) => s.settings.computerUse.allowRemoteAgentAutomation)
  if (remote) return <ComputerBooleanPill value={checked} />
  return <ComputerSwitch label={label} setting="allowRemoteAgentAutomation" />
}

/** Read-only on/off state of a host computer use boolean setting. */
export function ComputerBooleanPill({ value }: { value: boolean }) {
  const { t } = useTranslation('settings')
  return (
    <Pill tone={value ? 'success' : 'neutral'}>
      {t(value ? 'computer.state.on' : 'computer.state.off')}
    </Pill>
  )
}

/** Read-only macOS permission badge shown on paired devices. */
export function PermissionStatus({ state }: { state: ComputerPermission }) {
  const { t } = useTranslation('settings')
  if (state === 'granted') return <Pill tone="success">{t('computer.permission.granted')}</Pill>
  if (state === 'denied') return <Pill tone="warning">{t('computer.permission.denied')}</Pill>
  if (state === 'not-determined') {
    return <Pill tone="warning">{t('computer.permission.notAllowed')}</Pill>
  }
  return <Pill tone="neutral">{t('computer.permission.unknown')}</Pill>
}

export function PermissionRow({
  kind,
  state,
  onChanged,
}: {
  kind: ComputerPermissionKind
  state: ComputerPermission
  onChanged: () => void
}) {
  const { t } = useTranslation('settings')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = async () => {
    setBusy(true)
    setError(null)
    try {
      await window.kettu.computer.requestPermission(kind)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
      onChanged()
    }
  }
  if (state === 'granted') return <Pill tone="success">{t('computer.permission.granted')}</Pill>
  return (
    <>
      <ControlError error={error} />
      <SetButton loading={busy} onClick={() => void ask()}>
        {state === 'denied' ? t('computer.permission.open') : t('computer.permission.ask')}
      </SetButton>
    </>
  )
}

export function AllowedAppRow({ app, onRemove }: { app: ComputerApp; onRemove?: () => void }) {
  const { t } = useTranslation('settings')
  const detail = app.path ?? (app.installRoot ? `${app.id} · ${app.installRoot}` : app.id)
  return (
    <div className="ui-sg-row">
      <Thing mark={<Icon icon={BrowserIcon} size={20} />} name={app.name}>
        <ItemLine>{detail}</ItemLine>
      </Thing>
      {onRemove && <SetButton onClick={onRemove}>{t('computer.allowedApps.remove')}</SetButton>}
    </div>
  )
}

/** Inline input row for adding an app identifier to the user's blocked apps list. */
export function BlockedAppAdder({
  targetPlatform,
  disabled = false,
  onAdd,
}: {
  targetPlatform: Platform
  disabled?: boolean
  onAdd: (app: ComputerApp) => Promise<void>
}) {
  const { t } = useTranslation('settings')
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const placeholder =
    targetPlatform === 'darwin'
      ? t('computer.blockedApps.idPlaceholderMac')
      : targetPlatform === 'win32'
        ? t('computer.blockedApps.idPlaceholderWin')
        : t('computer.blockedApps.idPlaceholderLinux')

  const submit = async () => {
    const normalizedId = normalizeComputerAppId(id)
    if (!normalizedId || disabled || busy) return
    const displayName = name.trim() || normalizedId
    setBusy(true)
    setError(null)
    try {
      await onAdd({ id: normalizedId, name: displayName })
      setId('')
      setName('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    event.preventDefault()
    void submit()
  }

  return (
    <div className="ui-sg-row flex-col items-stretch gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <SheetInput
          aria-label={t('computer.blockedApps.idLabel')}
          placeholder={placeholder}
          value={id}
          disabled={disabled || busy}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setId(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
          className="min-w-44 flex-1"
        />
        <SheetInput
          aria-label={t('computer.blockedApps.nameLabel')}
          placeholder={t('computer.blockedApps.namePlaceholder')}
          value={name}
          disabled={disabled || busy}
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
          className="w-40"
        />
        <SetButton
          loading={busy}
          disabled={disabled || !normalizeComputerAppId(id)}
          onClick={() => void submit()}
        >
          {t('computer.blockedApps.add')}
        </SetButton>
      </div>
      <ControlError error={error} wrap />
    </div>
  )
}

/** Loading placeholder while waiting for host capabilities. */
export function ComputerPending() {
  return <PendingCard />
}

/** Shown on paired devices when a host lacks computer use (daemon) or is an older version. */
export function ComputerUnavailable({ reason }: { reason: 'unsupported' | 'older' }) {
  const { t } = useTranslation('settings')
  const host = useHostContext().host ?? ''
  const key = reason === 'unsupported' ? 'computer.none' : 'computer.older'
  return (
    <EmptyCard
      title={t(`${key}.title`)}
      hint={t(host ? `${key}.body` : `${key}.bodyGeneric`, { host })}
    />
  )
}

const KEY_NAMES: Record<string, string> = {
  Period: '.',
  Comma: ',',
  Semicolon: ';',
  Quote: "'",
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Equal: '=',
  Minus: '-',
  Space: 'Space',
  Tab: 'Tab',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Delete: 'Delete',
}

/** The pressed keys as an Electron accelerator, by the keys' places rather than what they type. */
function acceleratorOf(event: KeyboardEvent): string | null {
  const { code } = event
  const key = /^Key[A-Z]$/.test(code)
    ? code.slice(3)
    : /^Digit[0-9]$/.test(code)
      ? code.slice(5)
      : /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code)
        ? code
        : KEY_NAMES[code]
  if (!key) return null
  const parts = [
    event.ctrlKey && 'Control',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && (platform === 'darwin' ? 'Command' : 'Super'),
  ].filter((part): part is string => !!part)
  return [...parts, key].join('+')
}

/** Stop from anywhere: the shortcut's keys, read-only on paired devices or clickable locally. */
export function StopShortcut({
  readOnly = false,
  targetPlatform = platform,
}: {
  readOnly?: boolean
  targetPlatform?: Platform
}) {
  const { t } = useTranslation('settings')
  const { useSettingsStore: useScopedSettings } = useHostScope()
  const saved = useScopedSettings((s) => s.settings.computerUse.stopShortcut)
  const fallback = defaultStopShortcut(targetPlatform)
  const shortcut = saved || fallback
  const [recording, setRecording] = useState(false)
  const [hint, setHint] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (readOnly) {
    return (
      <KbdGroup>
        {acceleratorKeys(shortcut, targetPlatform).map((key, index) => (
          <Kbd key={index}>{key}</Kbd>
        ))}
      </KbdGroup>
    )
  }
  const save = (next: string) => {
    setError(null)
    useScopedSettings
      .getState()
      .update({ computerUse: { stopShortcut: next === fallback ? '' : next } })
      .catch((e: unknown) => setError(errorMessage(e)))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return
    event.preventDefault()
    event.stopPropagation()
    if (event.code === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey) {
      setRecording(false)
      setHint(false)
      return
    }
    const next = acceleratorOf(event)
    // Modifiers alone are on their way to a shortcut.
    if (!next) return
    if (!isStopShortcut(next)) {
      setHint(true)
      return
    }
    setRecording(false)
    setHint(false)
    save(next)
  }
  return (
    <>
      <ControlError
        error={
          error ??
          (hint
            ? t(
                targetPlatform === 'darwin'
                  ? 'computer.stopShortcut.invalidMac'
                  : 'computer.stopShortcut.invalid',
              )
            : null)
        }
      />
      <div className="flex items-center gap-2">
        {saved && saved !== fallback && !recording && (
          <SetButton variant="ghost" onClick={() => save(fallback)}>
            {t('computer.stopShortcut.reset')}
          </SetButton>
        )}
        <button
          type="button"
          data-shortcut-recorder={recording ? 'recording' : 'idle'}
          aria-label={t('computer.stopShortcut.change')}
          title={t('computer.stopShortcut.change')}
          onClick={() => {
            setRecording((now) => !now)
            setHint(false)
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setRecording(false)
            setHint(false)
          }}
          className={cn(
            'flex h-7 items-center rounded-md px-1 outline-none focus-ring',
            recording && 'bg-(--bg-selected)',
          )}
        >
          {recording ? (
            <span className="px-1.5 text-small text-secondary">
              {t('computer.stopShortcut.recording')}
            </span>
          ) : (
            <KbdGroup>
              {acceleratorKeys(shortcut, targetPlatform).map((key, index) => (
                <Kbd key={index}>{key}</Kbd>
              ))}
            </KbdGroup>
          )}
        </button>
      </div>
    </>
  )
}
