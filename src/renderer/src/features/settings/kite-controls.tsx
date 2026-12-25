import { SIDEBAR_PINS_MODES, type SidebarPinsMode } from '@shared/settings'
import { Segmented } from './controls'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isPortBase, PORT_BASE_MAX, PORT_BASE_MIN } from '@shared/worktree-ports'
import { DEFAULT_IDLE_TERMINAL_MINUTES, IDLE_TERMINAL_MINUTES } from '@shared/terminal-idle'
import {
  DEFAULT_WEBHOOK_PORT,
  isWebhookPort,
  WEBHOOK_PORT_MAX,
  WEBHOOK_PORT_MIN,
} from '@shared/routines'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { useHostScope } from '@renderer/stores/host-scope'
import { GeneralSwitch } from './general-controls'
import { ControlError, SetInput, SettingSelect, SettingSwitch } from './controls'
import { useSettings } from './use-settings'
import { useApply } from './use-apply'

export function OtherAgentSuggestions({ label }: { label: string }) {
  const main = useHostScope().useSettingsStore(
    (s) => s.settings.general.promptSuggestions ?? DEFAULT_SETTINGS.general.promptSuggestions,
  )
  return <GeneralSwitch field="otherAgentSuggestions" label={label} disabled={!main} />
}

export function SidebarQuickAllow({ label }: { label: string }) {
  const checked = useSettings().appearance.sidebarQuickAllow
  const [apply, error] = useApply()
  return (
    <>
      <ControlError error={error} />
      <SettingSwitch
        label={label}
        checked={checked}
        onChange={(v) => apply({ appearance: { sidebarQuickAllow: v } })}
      />
    </>
  )
}

export function IdleAgentTerminals({ label }: { label: string }) {
  const { t } = useTranslation('settings')
  const minutes = useSettings().terminal.idleAgentMinutes ?? DEFAULT_IDLE_TERMINAL_MINUTES
  const [apply, error] = useApply()
  return (
    <>
      <ControlError error={error} />
      <SettingSelect
        label={label}
        value={String(minutes)}
        options={IDLE_TERMINAL_MINUTES.map((each) => ({
          value: String(each),
          label:
            each === 0
              ? t('terminal.idleAgent.off')
              : t('terminal.idleAgent.after', { count: each }),
        }))}
        onChange={(next) => {
          const chosen = IDLE_TERMINAL_MINUTES.find((each) => String(each) === next)
          if (chosen !== undefined) apply({ terminal: { idleAgentMinutes: chosen } })
        }}
      />
    </>
  )
}

export function WorktreePorts() {
  const { t } = useTranslation('settings')
  const base = useSettings().git.portBase
  const [apply, error] = useApply()
  const [draft, setDraft] = useState<string | null>(null)
  const next = draft === null ? base : Number(draft.trim())
  const invalid = draft !== null && !isPortBase(next)
  const commit = () => {
    if (draft !== null && isPortBase(next) && next !== base) apply({ git: { portBase: next } })
    if (!invalid) setDraft(null)
  }
  return (
    <>
      <ControlError
        error={
          invalid
            ? t('git.worktreePorts.invalid', { min: PORT_BASE_MIN, max: PORT_BASE_MAX })
            : error
        }
      />
      <span className="k-value">{t('git.worktreePorts.from')}</span>
      <SetInput
        aria-label={t('git.worktreePorts.name')}
        aria-invalid={invalid || undefined}
        value={draft ?? String(base)}
        inputMode="numeric"
        maxLength={5}
        spellCheck={false}
        autoComplete="off"
        className="k-input--short"
        onFocus={() => setDraft((current) => current ?? String(base))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter') event.currentTarget.blur()
          else if (event.key === 'Escape') {
            event.stopPropagation()
            setDraft(null)
          }
        }}
      />
    </>
  )
}

export function WebhookPort() {
  const { t } = useTranslation('settings')
  // A host from before routines' webhooks keeps the default.
  const port = useSettings().webhooks?.port ?? DEFAULT_WEBHOOK_PORT
  const [apply, error] = useApply()
  const [draft, setDraft] = useState<string | null>(null)
  const next = draft === null ? port : Number(draft.trim())
  const invalid = draft !== null && !isWebhookPort(next)
  const commit = () => {
    if (draft !== null && isWebhookPort(next) && next !== port) apply({ webhooks: { port: next } })
    if (!invalid) setDraft(null)
  }
  return (
    <>
      <ControlError
        error={
          invalid
            ? t('advanced.webhookPort.invalid', { min: WEBHOOK_PORT_MIN, max: WEBHOOK_PORT_MAX })
            : error
        }
      />
      <span className="k-value">127.0.0.1:</span>
      <SetInput
        aria-label={t('advanced.webhookPort.name')}
        aria-invalid={invalid || undefined}
        value={draft ?? String(port)}
        inputMode="numeric"
        maxLength={5}
        spellCheck={false}
        autoComplete="off"
        className="k-input--short"
        onFocus={() => setDraft((current) => current ?? String(port))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter') event.currentTarget.blur()
          else if (event.key === 'Escape') {
            event.stopPropagation()
            setDraft(null)
          }
        }}
      />
    </>
  )
}

export function SidebarPins({ label }: { label: string }) {
  const { t } = useTranslation('settings')
  const value = useSettings().appearance.sidebarPins
  const [apply, error] = useApply()
  return (
    <>
      <ControlError error={error} />
      <Segmented<SidebarPinsMode>
        label={label}
        size="md"
        value={value}
        options={SIDEBAR_PINS_MODES.map((mode) => ({
          value: mode,
          label: t(`appearance.sidebarPins.${mode}`),
        }))}
        onChange={(next) => apply({ appearance: { sidebarPins: next } })}
      />
    </>
  )
}
