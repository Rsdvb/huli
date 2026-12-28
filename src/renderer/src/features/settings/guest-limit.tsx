// Huli: what a guest may use, as Settings › 远程与电脑 › 访客 asks and says it: one folder with a VM of
// its own, the sessions shared with it to read, or as much as the owner. Main checks what is picked
// (src/main/computer-guests.ts); the limits themselves are in `@shared/remote/guest-limit`.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { ENVIRONMENT_OPTION } from '@shared/isolation-connect'
import { RadioGroup } from '@renderer/components/ui/radio-group'
import { readFirstOptions } from '@renderer/features/session/new-session/prepared'
import { errorMessage } from '@renderer/lib/host'
import { optionsLoaded, optionsOn, useAgentOptionsStore } from '@renderer/stores/agent-options'
import { useHostScope } from '@renderer/stores/host-scope'
import { PathText, SetButton, SettingSelect } from './controls'
import { useGuestVms, type LimitDraft } from './guest-limit-draft'
import { Choice, SettingsField } from './settings-dialog'

export function LimitFields({
  draft,
  onChange,
  disabled,
}: {
  draft: LimitDraft
  onChange: (next: LimitDraft) => void
  disabled?: boolean
}) {
  const { t } = useTranslation('settings')
  const { api, hostId } = useHostScope()
  const loaded = useAgentOptionsStore((s) => optionsLoaded(s, hostId))
  const known = useAgentOptionsStore((s) =>
    Boolean(
      optionsOn(s, hostId)[ISOLATION_AGENT_ID]?.config.some((o) => o.id === ENVIRONMENT_OPTION),
    ),
  )
  const vms = useGuestVms()
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (loaded && !known) void readFirstOptions(hostId, ISOLATION_AGENT_ID)
  }, [hostId, loaded, known])

  const choose = async (): Promise<void> => {
    setError(null)
    try {
      const path = await api.dialogs.choosePath('folder', draft.path || null)
      if (path !== null) onChange({ ...draft, path })
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  const choice = (kind: LimitDraft['kind']) => ({
    value: kind,
    checked: draft.kind === kind,
    title: t(`remote.guests.limit.${kind}`),
    description: t(`remote.guests.limit.${kind}Hint`),
  })
  return (
    <RadioGroup
      aria-label={t('remote.guests.limit.label')}
      value={draft.kind}
      disabled={disabled}
      onValueChange={(kind) => onChange({ ...draft, kind: kind as LimitDraft['kind'] })}
      className="grid gap-2"
    >
      <Choice
        {...choice('folder')}
        extra={
          draft.kind === 'folder' && (
            <div className="grid gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1 text-small">
                  {draft.path ? (
                    <PathText path={draft.path} />
                  ) : (
                    <span className="text-muted-foreground">{t('remote.guests.limit.noPath')}</span>
                  )}
                </span>
                <SetButton size="md" type="button" disabled={disabled} onClick={choose}>
                  {t(
                    draft.path ? 'remote.guests.limit.changePath' : 'remote.guests.limit.pickPath',
                  )}
                </SetButton>
              </div>
              {error && (
                <p role="alert" className="kettu-sd__error">
                  {error}
                </p>
              )}
              {vms.length > 0 ? (
                <SettingsField
                  label={t('remote.guests.limit.vm')}
                  hint={t('remote.guests.limit.vmHint')}
                >
                  <SettingSelect
                    fullWidth
                    label={t('remote.guests.limit.vm')}
                    placeholder={t('remote.guests.limit.pickVm')}
                    disabled={disabled}
                    value={draft.environment}
                    options={vms.map(({ value, name }) => ({ value, label: name }))}
                    onChange={(environment) => onChange({ ...draft, environment })}
                  />
                </SettingsField>
              ) : (
                <p role="status" className="kettu-sd__hint">
                  {t(known ? 'remote.guests.limit.noVms' : 'remote.guests.limit.readingVms')}
                </p>
              )}
              <p className="kettu-sd__hint">{t('remote.guests.limit.folderNote')}</p>
            </div>
          )
        }
      />
      <Choice {...choice('watch')} />
      <Choice {...choice('full')} />
    </RadioGroup>
  )
}
