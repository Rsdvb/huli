import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar } from '@renderer/components/ui/bar'
import { isMac } from '@renderer/lib/platform'
import { openInKite } from '@renderer/features/isolation/dock-state'
import { refreshPreparedForAgent } from '@renderer/features/session/new-session/prepared'
import { refreshAgentOptions } from '@renderer/stores/agent-options'
import type { Installation, IsolationAction, IsolationResult } from '@shared/isolation'
import { ISOLATION_AGENT_ID, supportsDedicatedVM } from '@shared/isolation'
import { Segmented, SetButton, SetInput, SettingSwitch, LoadingDots } from './controls'
import { VMTransfer } from './vm-transfer'
import { IsolationConversationSettings } from './isolation-conversation-settings'
import { GroupNote } from './rows'

async function refreshAccounts() {
  if ((await refreshAgentOptions(null, ISOLATION_AGENT_ID)) === 'read')
    refreshPreparedForAgent(null, ISOLATION_AGENT_ID)
}

function SetupMeter({ job }: { job: Installation }) {
  const { t } = useTranslation('settings')
  const percent =
    job.total && job.received !== undefined ? Math.floor((100 * job.received) / job.total) : null
  const format = (n: number) => (n / 1048576).toFixed(1) + ' MiB'
  const phase = t(job.verifying ? 'isolation.verify' : `isolation.phase.${job.phase}`)
  return (
    <div className="flex w-full flex-col gap-1.5 py-1 text-xs" data-install-phase={job.phase}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span>
          {phase} · {t(`isolation.install.${job.mode}`)}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {job.received !== undefined && format(job.received)}
          {!!job.total && job.received !== undefined && ' / ' + format(job.total)}
          {!!job.speed && ' · ' + format(job.speed) + '/s'}
          {percent !== null && ' · ' + percent + '%'}
        </span>
      </div>
      <Bar value={percent} label={phase} className="w-full [--bar-height:6px]" />
    </div>
  )
}

export function IsolationPanel() {
  const { t } = useTranslation('settings')
  const [data, setData] = useState<IsolationResult | null>(null)
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'single' | 'shared'>('single')
  const [managing, setManaging] = useState<string | null>(null)
  const [stopping, setStopping] = useState<string | null>(null)
  const [confirmLink, setConfirmLink] = useState<'link' | 'unlink' | null>(null)
  const [access, setAccess] = useState<string | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const tracking =
    !!data?.installing ||
    data?.engine?.checking ||
    data?.spaces.some((item) => item.state === 'running' || item.installation?.mode === 'active')
  const linked = data?.spaces.some((space) => space.id === 'legacy')
  const [busy, setBusy] = useState(false)
  const [operation, setOperation] = useState<IsolationAction['action'] | null>(null)
  const pending = useRef<'refresh' | 'user' | null>(null)
  const sequence = useRef(0)
  const run = useCallback(async (request: IsolationAction, quiet = false) => {
    const call = window.kettu.app.isolation
    if (!call || pending.current === 'user' || (quiet && pending.current)) return
    // A refresh may take several seconds. It must never eat the next click.
    const ticket = ++sequence.current
    pending.current = quiet ? 'refresh' : 'user'
    if (!quiet) {
      setBusy(true)
      setOperation(request.action)
    }
    const poll =
      request.action === 'activation'
        ? window.setInterval(() => {
            void call({ action: 'list' })
              .then((view) => {
                if (ticket === sequence.current && pending.current === 'user' && view.installing)
                  setData(view)
              })
              .catch(() => {})
          }, 1000)
        : undefined
    try {
      const result = [
        'create',
        'open',
        'browser',
        'terminal',
        'project',
        'settings',
        'network',
        'recovery',
        'storage',
        'reset',
      ].includes(request.action)
        ? await openInKite(request)
        : await call(request)
      if (sequence.current !== ticket) return
      setData((old) => (quiet && old?.error ? { ...result, error: old.error } : result))
      if (
        request.action === 'remove' &&
        !result.error &&
        !result.spaces.some((s) => s.id === request.id)
      ) {
        setManaging(null)
        setAccess(null)
      }
      if (
        (request.action === 'chatAccess' ||
          request.action === 'remove' ||
          result.vmTransfer === 'imported') &&
        !result.error
      ) {
        void refreshAccounts().catch(() => {})
      }
      if (request.action === 'create' && !result.error) {
        setName('')
        setMode('single')
      }
    } catch {
      if (sequence.current !== ticket) return
      setData((old) => ({ spaces: old?.spaces ?? [], error: 'failed' }))
    } finally {
      window.clearInterval(poll)
      if (sequence.current === ticket) {
        pending.current = null
        setOperation(null)
        setBusy(false)
      }
    }
  }, [])
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void run({ action: 'list', checkAlerts: true }, true)
    }
    const start = window.setTimeout(refresh, 0)
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, tracking ? 2500 : 15000)
    return () => {
      window.clearTimeout(start)
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [run, tracking])
  const change = (source: Extract<IsolationAction, { action: 'activation' }>['source']) =>
    void run({ action: 'activation', source, confirmed: true })
  if (!data)
    return (
      <div className="p-4">
        <LoadingDots />
      </div>
    )
  if (data.activation === 'mac') {
    return (
      <div className="flex flex-col items-start gap-3 p-4" data-isolation-setup="mac">
        <div className="font-medium">{t('isolation.optional')}</div>
        <GroupNote>{t(data.macBuiltin ? 'isolation.macIncluded' : 'isolation.macHint')}</GroupNote>
        {data.installing && <div role="status">{t('isolation.macPreparing')}</div>}
        {data.error && (
          <div role="alert" className="text-destructive">
            {t(data.error === 'socketPath' ? 'isolation.error.socketPath' : 'isolation.macError')}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {data.macBuiltin && (
            <SetButton
              loading={busy}
              disabled={busy || !!data.installing}
              onClick={() => change('enable')}
            >
              {t('isolation.enable')}
            </SetButton>
          )}
          <SetButton
            variant={data.macBuiltin ? 'ghost' : undefined}
            loading={!data.macBuiltin && busy}
            disabled={busy || !!data.installing}
            onClick={() => change('file')}
          >
            {t('isolation.macChoose')}
          </SetButton>
        </div>
      </div>
    )
  }
  if (data.activation) {
    const installing = data.installing
    const available = data.activation === 'available'
    const disabled = busy || !!installing
    const percent =
      installing?.total && installing.current
        ? Math.min(100, Math.floor((100 * installing.current) / installing.total))
        : null
    return (
      <div className="flex flex-col gap-3 p-4" data-isolation-setup={data.activation}>
        <div className="font-medium">{t('isolation.optional')}</div>
        <GroupNote>{t('isolation.optionalHint')}</GroupNote>
        <GroupNote>{t(available ? 'isolation.included' : 'isolation.obtain')}</GroupNote>
        {installing && (
          <div className="flex flex-col gap-2 text-xs">
            <span>
              {t(`isolation.component.${installing.phase}`)}
              {percent !== null && ' · ' + percent + '%'}
            </span>
            <Bar value={percent} label={t(`isolation.component.${installing.phase}`)} />
          </div>
        )}
        {data.error && (
          <div role="alert" className="text-destructive">
            {t(`isolation.error.${data.error}`)}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <SetButton
            disabled={disabled}
            loading={busy}
            onClick={() => change(available ? 'enable' : 'download')}
          >
            {t(available ? 'isolation.enable' : 'isolation.download')}
          </SetButton>
          {!available && (
            <SetButton variant="ghost" disabled={disabled} onClick={() => change('file')}>
              {t('isolation.fromFile')}
            </SetButton>
          )}
        </div>
      </div>
    )
  }
  const standard = !supportsDedicatedVM(data.macEngine)
  return (
    <div className="flex flex-col gap-3 p-4">
      <IsolationConversationSettings />
      {data.macEngine && (
        <GroupNote>{t(standard ? 'isolation.macStandard' : 'isolation.macDirect')}</GroupNote>
      )}
      {!standard && (
        <>
          <Segmented<'single' | 'shared'>
            label={t('isolation.mode')}
            value={mode}
            onChange={setMode}
            disabled={busy}
            options={[
              { value: 'single', label: t('isolation.single') },
              { value: 'shared', label: t('isolation.shared') },
            ]}
          />
          <GroupNote>
            {mode === 'single' ? t('isolation.hint') : t('isolation.sharedHint')}
          </GroupNote>
        </>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim())
            void run({
              action: 'create',
              name,
              ...(standard || mode === 'shared' ? { shared: true as const } : {}),
            })
        }}
      >
        <SetInput
          className="min-w-32 flex-1"
          maxLength={32}
          aria-label={t('isolation.label')}
          placeholder={t('isolation.placeholder')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <SetButton type="submit" disabled={busy || !name.trim() || data?.error === 'unavailable'}>
          {t('isolation.create')}
        </SetButton>
        <SetButton
          type="button"
          variant="ghost"
          disabled={busy}
          loading={busy}
          onClick={() => {
            void run({ action: 'list' })
            void refreshAccounts().catch(() => {})
          }}
        >
          {t('isolation.refresh')}
        </SetButton>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <GroupNote>{t('isolation.rule')}</GroupNote>
        {!standard && <VMTransfer run={run} disabled={busy} />}
      </div>
      {data?.vmTransfer && (
        <div role="status" className="text-sm">
          {t(`isolation.${data.vmTransfer}`)}
        </div>
      )}
      {operation && operation !== 'list' && (
        <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <LoadingDots />
          {t(
            operation === 'exportVM'
              ? 'isolation.packing'
              : operation === 'importVM'
                ? 'isolation.unpacking'
                : 'isolation.working',
          )}
        </div>
      )}
      {data?.error && (
        <div role="alert" className="text-destructive">
          {t(`isolation.error.${data.error}`)}
        </div>
      )}
      {data && !data.error && !data.spaces.length && <GroupNote>{t('isolation.empty')}</GroupNote>}
      {data?.spaces.map((space) => (
        <div key={space.id} className="flex flex-wrap items-center gap-2 border-t pt-3">
          <div className="min-w-32 flex-1">
            <div className="break-all font-medium">{space.name}</div>
            <GroupNote>
              {!['invalid', 'diskMissing'].includes(space.state) && (
                <>{space.shared ? t('isolation.shared') : t('isolation.single')} · </>
              )}
              {t(`isolation.state.${space.state}`)}
            </GroupNote>
          </div>
          {stopping === space.id ? (
            <>
              <GroupNote>{t('isolation.confirm')}</GroupNote>
              <SetButton variant="ghost" onClick={() => setStopping(null)}>
                {t('isolation.cancel')}
              </SetButton>
              <SetButton
                disabled={busy}
                onClick={() => {
                  setStopping(null)
                  void run({ action: 'stop', id: space.id })
                }}
              >
                {t('isolation.stopConfirm')}
              </SetButton>
            </>
          ) : (
            <>
              {space.opened && space.state === 'stopped' && !space.installation && (
                <SetButton
                  disabled={busy}
                  onClick={() => void run({ action: 'power', id: space.id })}
                >
                  {t('isolation.power')}
                </SetButton>
              )}
              <SetButton
                variant="ghost"
                aria-expanded={managing === space.id}
                onClick={() => setManaging((id) => (id === space.id ? null : space.id))}
              >
                {t('isolation.menu')}
              </SetButton>
              {(space.opened ||
                (data.error === 'stopFirst' && space.state === 'offline') ||
                !['offline', 'invalid', 'external', 'diskMissing'].includes(space.state)) && (
                <SetButton variant="ghost" disabled={busy} onClick={() => setStopping(space.id)}>
                  {t('isolation.stop')}
                </SetButton>
              )}
              <SetButton
                disabled={busy || ['invalid', 'external', 'diskMissing'].includes(space.state)}
                onClick={() => void run({ action: 'open', id: space.id })}
              >
                {space.installation && space.installation.mode !== 'active'
                  ? t('isolation.resume')
                  : space.opened
                    ? t('isolation.focus')
                    : t('isolation.open')}
              </SetButton>
            </>
          )}
          {managing === space.id && stopping !== space.id && (
            <div
              data-isolation-actions={space.id}
              className="flex w-full flex-col gap-2 rounded-lg border bg-muted/30 p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                {(['settings', 'network', 'storage', 'recovery', 'reset'] as const).map(
                  (action) => (
                    <SetButton
                      key={action}
                      size="sm"
                      disabled={
                        busy || ['external', 'invalid', 'diskMissing'].includes(space.state)
                      }
                      onClick={() => void run({ action, id: space.id })}
                    >
                      {t(`isolation.actions.${action}`)}
                    </SetButton>
                  ),
                )}
              </div>
              <GroupNote>{t('isolation.nativeHint')}</GroupNote>
              <GroupNote>{t('isolation.networkHint')}</GroupNote>
              {!space.id.startsWith('legacy') && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <VMTransfer
                    run={run}
                    id={space.id}
                    disabled={busy || space.opened || space.state !== 'offline'}
                  />
                  <GroupNote>
                    {t(
                      space.opened || space.state !== 'offline'
                        ? 'isolation.mustStop'
                        : 'isolation.removeHint',
                    )}
                  </GroupNote>
                  <SetButton
                    variant="ghost"
                    size="sm"
                    className="shrink-0 text-destructive"
                    disabled={busy || space.opened || space.state !== 'offline'}
                    onClick={() => void run({ action: 'remove', id: space.id })}
                  >
                    {t('isolation.remove')}
                  </SetButton>
                </div>
              )}
            </div>
          )}
          {space.installation && <SetupMeter job={space.installation} />}
          {space.accounts?.map((account) => (
            <div
              key={account.token}
              className="flex w-full flex-wrap items-center gap-2 rounded-md bg-muted/40 px-3 py-2"
            >
              <div className="min-w-36 flex-1 text-sm">
                {t('isolation.account', { number: account.number })}
                <GroupNote>
                  {t(account.enabled ? 'isolation.enabled' : 'isolation.disabled')}
                </GroupNote>
              </div>
              {access !== account.token ? (
                <SetButton
                  variant="ghost"
                  disabled={busy || (!account.enabled && space.state !== 'ready')}
                  onClick={() => setAccess(account.token)}
                >
                  {t(account.enabled ? 'isolation.revoke' : 'isolation.grant')}
                </SetButton>
              ) : (
                <div className="flex w-full flex-wrap items-center justify-end gap-2">
                  <GroupNote>
                    {t(account.enabled ? 'isolation.revokeHint' : 'isolation.grantHint')}
                  </GroupNote>
                  <SetButton variant="ghost" disabled={busy} onClick={() => setAccess(null)}>
                    {t('isolation.cancel')}
                  </SetButton>
                  <SetButton
                    disabled={busy || (!account.enabled && space.state !== 'ready')}
                    onClick={() => {
                      setAccess(null)
                      void run({
                        action: 'chatAccess',
                        id: space.id,
                        token: account.token,
                        allow: !account.enabled,
                        confirmed: true,
                      })
                    }}
                  >
                    {t(account.enabled ? 'isolation.revoke' : 'isolation.grant')}
                  </SetButton>
                </div>
              )}
            </div>
          ))}
          {space.state === 'ready' && stopping !== space.id && (
            <div className="flex w-full flex-wrap gap-2">
              {(['browser', 'terminal', 'project'] as const).map((action) => (
                <SetButton
                  key={action}
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void run({ action, id: space.id })}
                >
                  {t(`isolation.actions.${action}`)}
                </SetButton>
              ))}
            </div>
          )}
        </div>
      ))}
      <GroupNote>
        {t(
          isMac
            ? data.macNative
              ? standard
                ? 'isolation.macSharedNotice'
                : 'isolation.macNativeNotice'
              : 'isolation.macNotice'
            : 'isolation.notice',
        )}
      </GroupNote>
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <div className="min-w-40 flex-1">
          <div className="font-medium">{t('isolation.legacy')}</div>
          <GroupNote>{t(linked ? 'isolation.linked' : 'isolation.legacyHint')}</GroupNote>
        </div>
        {!confirmLink ? (
          <SetButton
            variant="ghost"
            disabled={busy || !data || data.error === 'unavailable'}
            onClick={() => setConfirmLink(linked ? 'unlink' : 'link')}
          >
            {t(linked ? 'isolation.unlink' : 'isolation.link')}
          </SetButton>
        ) : (
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <GroupNote>
              {t(confirmLink === 'link' ? 'isolation.linkConsent' : 'isolation.unlinkConsent')}
            </GroupNote>
            <SetButton variant="ghost" onClick={() => setConfirmLink(null)}>
              {t('isolation.cancel')}
            </SetButton>
            <SetButton
              disabled={busy}
              onClick={() => {
                void run({ action: confirmLink, confirmed: true })
                setConfirmLink(null)
              }}
            >
              {t(confirmLink === 'link' ? 'isolation.acceptLink' : 'isolation.acceptUnlink')}
            </SetButton>
          </div>
        )}
      </div>
      {data?.engine && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <div className="min-w-40 flex-1">
            <div className="font-medium">
              {t('isolation.engine', { version: data.engine.active })}
            </div>
            <GroupNote>
              {data.engine.rejected
                ? t('isolation.rejected')
                : data.engine.next
                  ? t('isolation.pending', { version: data.engine.next })
                  : data.engine.checking
                    ? t('isolation.checking')
                    : data.engine.available
                      ? t('isolation.available', { version: data.engine.available })
                      : data.engine.failed
                        ? t('isolation.error.release')
                        : data.update === 'current'
                          ? t('isolation.current')
                          : t('isolation.engineHint')}
            </GroupNote>
          </div>
          {(data.engine.active > 3 || data.engine.rejected || (data.engine.next ?? 0) > 3) &&
            data.engine.next !== 3 && (
              <SetButton
                variant="ghost"
                disabled={busy}
                onClick={() => void run({ action: 'rollbackEngine' })}
              >
                {t('isolation.rollback')}
              </SetButton>
            )}
          <SetButton
            variant="ghost"
            disabled={busy || data.engine.checking || !!data.engine.next}
            onClick={() => void run({ action: 'checkEngine' })}
          >
            {t('isolation.check')}
          </SetButton>
          <div className="flex w-full items-center justify-between gap-3">
            <GroupNote>{t('isolation.engineAlerts')}</GroupNote>
            <SettingSwitch
              label={t('isolation.engineAlerts')}
              checked={data.engine.alerts}
              disabled={busy || data.engine.checking}
              onChange={(enabled) => void run({ action: 'engineAlerts', enabled })}
            />
          </div>
        </div>
      )}
      {(data?.engine || data?.macEngine) && (
        <div className="flex w-full flex-wrap items-center justify-end gap-2 border-t pt-3">
          <div className="min-w-36 flex-1">
            <GroupNote>{t('isolation.offHint')}</GroupNote>
          </div>
          {confirmOff && (
            <SetButton variant="ghost" onClick={() => setConfirmOff(false)}>
              {t('isolation.cancel')}
            </SetButton>
          )}
          <SetButton
            disabled={busy || data.engine?.checking || data.spaces.some((s) => s.opened)}
            variant="ghost"
            onClick={() => {
              if (confirmOff) change('disable')
              setConfirmOff(!confirmOff)
            }}
          >
            {t(confirmOff ? 'isolation.confirmOff' : 'isolation.turnOff')}
          </SetButton>
        </div>
      )}
    </div>
  )
}
