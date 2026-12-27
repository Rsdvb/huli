import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@renderer/components/affect/app-shell'
import { Bar } from '@renderer/components/ui/bar'
import type {
  ClipboardMode,
  Installation,
  IsolationAccount,
  IsolationAction,
  IsolationSpace,
} from '@shared/isolation'
import { DangerButton, Segmented, SetButton } from './controls'
import { VMTransfer } from './vm-transfer'
import { RowLine, RowShell, RowText } from './rows'

type Run = (request: IsolationAction) => Promise<void>

function SetupMeter({ job }: { job: Installation }) {
  const { t } = useTranslation('settings')
  const percent =
    job.total && job.received !== undefined ? Math.floor((100 * job.received) / job.total) : null
  const format = (n: number) => (n / 1048576).toFixed(1) + ' MiB'
  const phase = t(job.verifying ? 'isolation.verify' : `isolation.phase.${job.phase}`)
  return (
    <div className="grid gap-1.5 px-4 pb-3 text-xs" data-install-phase={job.phase}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span>
          {phase} · {t(`isolation.install.${job.mode}`)}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {job.received !== undefined && format(job.received)}
          {!!job.total && ' / ' + format(job.total)}
          {!!job.speed && ' · ' + format(job.speed) + '/s'}
          {percent !== null && ' · ' + percent + '%'}
        </span>
      </div>
      <Bar value={percent} label={phase} className="w-full [--bar-height:4px]" />
    </div>
  )
}

const DOT: Partial<Record<IsolationSpace['state'], string>> = {
  ready: 'bg-success',
  running: 'bg-warning',
  setup: 'bg-warning',
  locked: 'bg-warning',
  blocked: 'bg-danger',
  invalid: 'bg-danger',
  diskMissing: 'bg-danger',
}

function Account({
  account,
  space,
  busy,
  run,
}: {
  account: IsolationAccount
  space: IsolationSpace
  busy: boolean
  run: Run
}) {
  const { t } = useTranslation('settings')
  const [asking, setAsking] = useState(false)
  const blocked = busy || (!account.enabled && space.state !== 'ready')
  const label = t(account.enabled ? 'isolation.revoke' : 'isolation.grant')
  return (
    <RowLine
      text={
        <RowText
          name={t('isolation.account', { number: account.number })}
          description={
            asking
              ? t(account.enabled ? 'isolation.revokeHint' : 'isolation.grantHint')
              : t(account.enabled ? 'isolation.enabled' : 'isolation.disabled')
          }
        />
      }
    >
      {asking && (
        <SetButton size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
          {t('isolation.cancel')}
        </SetButton>
      )}
      <SetButton
        size="sm"
        disabled={blocked}
        onClick={() => {
          setAsking(!asking)
          if (asking)
            void run({
              action: 'chatAccess',
              id: space.id,
              token: account.token,
              allow: !account.enabled,
              confirmed: true,
            })
        }}
      >
        {label}
      </SetButton>
    </RowLine>
  )
}

/** One VM: what it is and does now, its main action, and everything else behind Manage. */
export function SpaceRow({
  space,
  busy,
  stopFirst,
  run,
}: {
  space: IsolationSpace
  busy: boolean
  /** The last action asked for this VM to be stopped, although no window of it is known. */
  stopFirst: boolean
  run: Run
}) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const { state } = space
  const faulty = ['invalid', 'external', 'diskMissing'].includes(state)
  const away = busy || space.opened || state !== 'offline'
  const act = (action: 'browser' | 'terminal' | 'project') => () =>
    void run({ action, id: space.id })
  if (stopping)
    return (
      <RowShell>
        <RowLine
          text={
            <RowText
              name={t('isolation.stopQuestion', { name: space.name })}
              description={t('isolation.confirm')}
            />
          }
        >
          <SetButton variant="ghost" onClick={() => setStopping(false)}>
            {t('isolation.cancel')}
          </SetButton>
          <DangerButton
            disabled={busy}
            onClick={() => {
              setStopping(false)
              void run({ action: 'stop', id: space.id })
            }}
          >
            {t('isolation.stopConfirm')}
          </DangerButton>
        </RowLine>
      </RowShell>
    )
  return (
    <RowShell>
      <RowLine
        text={
          <RowText
            name={
              <span className="flex items-center gap-2">
                <i
                  aria-hidden
                  className={'size-2 shrink-0 rounded-full ' + (DOT[state] ?? 'bg-border-strong')}
                />
                {space.name}
              </span>
            }
            description={[
              ...(state === 'invalid' || state === 'diskMissing'
                ? []
                : [t(space.shared ? 'isolation.shared' : 'isolation.single')]),
              t(`isolation.state.${state}`),
            ].join(' · ')}
          />
        }
      >
        <SetButton
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          icon={
            <span className={'inline-flex transition-transform ' + (open ? 'rotate-180' : '')}>
              <Icon icon={ArrowDown01Icon} size={14} />
            </span>
          }
        >
          {t('isolation.menu')}
        </SetButton>
        {(space.opened ||
          (stopFirst && state === 'offline') ||
          !(faulty || state === 'offline')) && (
          <SetButton variant="ghost" disabled={busy} onClick={() => setStopping(true)}>
            {t('isolation.stop')}
          </SetButton>
        )}
        {space.opened && state === 'stopped' && !space.installation && (
          <SetButton disabled={busy} onClick={() => void run({ action: 'power', id: space.id })}>
            {t('isolation.power')}
          </SetButton>
        )}
        <SetButton
          disabled={busy || faulty}
          onClick={() => void run({ action: 'open', id: space.id })}
        >
          {space.installation && space.installation.mode !== 'active'
            ? t('isolation.resume')
            : space.opened
              ? t('isolation.focus')
              : t('isolation.open')}
        </SetButton>
      </RowLine>
      {space.installation && <SetupMeter job={space.installation} />}
      {open && (
        <div
          data-isolation-actions={space.id}
          className="mx-3 mb-3 rounded-lg bg-muted/50 shadow-outline"
        >
          {state === 'ready' && (
            <RowLine text={<RowText name={t('isolation.browserLabel')} />}>
              {(['browser', 'terminal', 'project'] as const).map((action) => (
                <SetButton key={action} size="sm" disabled={busy} onClick={act(action)}>
                  {t(`isolation.actions.${action}`)}
                </SetButton>
              ))}
            </RowLine>
          )}
          {space.accounts?.map((account) => (
            <Account key={account.token} account={account} space={space} busy={busy} run={run} />
          ))}
          {space.clipboard && (
            <RowLine
              text={
                <RowText
                  name={t('isolation.clipboard')}
                  description={t('isolation.clipboardHint')}
                />
              }
            >
              <Segmented<ClipboardMode>
                size="md"
                label={t('isolation.clipboard')}
                value={space.clipboard.mode}
                disabled={busy}
                onChange={(mode) => {
                  if (space.clipboard)
                    void run({
                      action: 'clipboard',
                      id: space.id,
                      mode,
                      token: space.clipboard.token,
                    })
                }}
                options={[
                  { value: 'ask', label: t('isolation.clipboardAsk') },
                  { value: 'allow', label: t('isolation.clipboardAllow') },
                  { value: 'deny', label: t('isolation.clipboardDeny') },
                ]}
              />
            </RowLine>
          )}
          <div className="ui-sg-row">
            <div className="grid gap-2.5">
              <RowText
                name={t('isolation.vmSettings')}
                description={t('isolation.vmSettingsHint')}
              />
              <div className="flex flex-wrap gap-2">
                {(['network', 'storage', 'recovery', 'settings', 'reset'] as const).map(
                  (action) => (
                    <SetButton
                      key={action}
                      size="sm"
                      disabled={busy || faulty}
                      onClick={() => void run({ action, id: space.id })}
                    >
                      {t(`isolation.actions.${action}`)}
                    </SetButton>
                  ),
                )}
              </div>
            </div>
          </div>
          {!space.id.startsWith('legacy') && (
            <>
              <VMTransfer run={run} id={space.id} disabled={away} />
              <RowLine
                text={
                  <RowText
                    name={t('isolation.remove')}
                    description={t(
                      space.opened || state !== 'offline'
                        ? 'isolation.mustStop'
                        : 'isolation.removeHint',
                    )}
                  />
                }
              >
                <DangerButton
                  disabled={away}
                  onClick={() => void run({ action: 'remove', id: space.id })}
                >
                  {t('isolation.removeAction')}
                </DangerButton>
              </RowLine>
            </>
          )}
        </div>
      )}
    </RowShell>
  )
}
