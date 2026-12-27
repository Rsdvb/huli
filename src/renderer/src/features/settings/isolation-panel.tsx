import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Add01Icon, ArrowDown01Icon, RefreshIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@renderer/components/affect/app-shell'
import { Bar } from '@renderer/components/ui/bar'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@renderer/components/ui/collapsible'
import { isMac } from '@renderer/lib/platform'
import { openInKite } from '@renderer/features/isolation/dock-state'
import { PANEL } from '@renderer/features/session/entries/helpers'
import { refreshPreparedForAgent } from '@renderer/features/session/new-session/prepared'
import { refreshAgentOptions } from '@renderer/stores/agent-options'
import type { IsolationAction, IsolationResult } from '@shared/isolation'
import { ISOLATION_AGENT_ID, supportsDedicatedVM } from '@shared/isolation'
import {
  DangerButton,
  IconAction,
  LoadingDots,
  Segmented,
  SetButton,
  SetInput,
  SettingSwitch,
} from './controls'
import { VMTransfer } from './vm-transfer'
import { IsolationConversationSettings } from './isolation-conversation-settings'
import { SpaceRow } from './isolation-space'
import {
  Group,
  GroupNote,
  Notice,
  PendingCard,
  RowFrame,
  RowGroup,
  RowLine,
  RowShell,
  RowText,
} from './rows'

type ActivationSource = Extract<IsolationAction, { action: 'activation' }>['source']

async function refreshAccounts() {
  if ((await refreshAgentOptions(null, ISOLATION_AGENT_ID)) === 'read')
    refreshPreparedForAgent(null, ISOLATION_AGENT_ID)
}

/** The components are not set up on this computer yet: what they are, and how to get them. */
function Setup({
  data,
  busy,
  change,
}: {
  data: IsolationResult
  busy: boolean
  change: (source: ActivationSource) => void
}) {
  const { t } = useTranslation('settings')
  const mac = data.activation === 'mac'
  const ready = mac ? data.macBuiltin : data.activation === 'available'
  const { installing } = data
  const disabled = busy || !!installing
  const percent =
    installing?.total && installing.current
      ? Math.min(100, Math.floor((100 * installing.current) / installing.total))
      : null
  const phase =
    installing && t(mac ? 'isolation.macPreparing' : `isolation.component.${installing.phase}`)
  const error =
    data.error &&
    t(mac && data.error !== 'socketPath' ? 'isolation.macError' : `isolation.error.${data.error}`)
  return (
    <div data-isolation-setup={data.activation}>
      <Group
        note={
          <GroupNote>
            {t(
              mac
                ? ready
                  ? 'isolation.macIncluded'
                  : 'isolation.macHint'
                : ready
                  ? 'isolation.included'
                  : 'isolation.obtain',
            )}
          </GroupNote>
        }
      >
        <RowFrame
          text={
            <RowText name={t('isolation.optional')} description={t('isolation.optionalHint')} />
          }
        >
          {mac === !!ready && (
            <SetButton variant="ghost" disabled={disabled} onClick={() => change('file')}>
              {t(mac ? 'isolation.macChoose' : 'isolation.fromFile')}
            </SetButton>
          )}
          <SetButton
            variant="primary"
            loading={busy}
            disabled={disabled}
            onClick={() => change(ready ? 'enable' : mac ? 'file' : 'download')}
          >
            {t(ready ? 'isolation.enable' : mac ? 'isolation.macChoose' : 'isolation.download')}
          </SetButton>
        </RowFrame>
        {phase && (
          <div role="status" className="grid gap-2 px-4 pb-3 text-xs">
            <span>
              {phase}
              {percent !== null && ' · ' + percent + '%'}
            </span>
            <Bar value={percent} label={phase} className="w-full [--bar-height:4px]" />
          </div>
        )}
      </Group>
      {error && <Notice variant="error" title={error} />}
    </div>
  )
}

/** Names a new VM and, where the engine offers it, chooses who can sign in to it. */
function CreateForm({
  standard,
  busy,
  run,
  onClose,
}: {
  standard: boolean
  busy: boolean
  run: (request: IsolationAction) => Promise<void>
  onClose?: () => void
}) {
  const { t } = useTranslation('settings')
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'single' | 'shared'>('single')
  const shared = standard || mode === 'shared'
  return (
    <RowShell>
      <div className={onClose && 'm-3 rounded-lg bg-muted/50 shadow-outline'}>
        {!standard && (
          <RowLine
            text={
              <RowText
                name={t('isolation.mode')}
                description={t(mode === 'single' ? 'isolation.hint' : 'isolation.sharedHint')}
              />
            }
          >
            <Segmented<'single' | 'shared'>
              size="md"
              label={t('isolation.mode')}
              value={mode}
              onChange={setMode}
              disabled={busy}
              options={[
                { value: 'single', label: t('isolation.singleShort') },
                { value: 'shared', label: t('isolation.sharedShort') },
              ]}
            />
          </RowLine>
        )}
        <form
          className="ui-sg-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim())
              void run({ action: 'create', name, ...(shared ? { shared: true as const } : {}) })
          }}
        >
          <RowText name={t('isolation.label')} description={t('isolation.rule')} />
          <span className="ui-sg-control">
            <SetInput
              autoFocus={!!onClose}
              maxLength={32}
              aria-label={t('isolation.label')}
              placeholder={t('isolation.placeholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {onClose && (
              <SetButton type="button" variant="ghost" onClick={onClose}>
                {t('isolation.cancel')}
              </SetButton>
            )}
            <SetButton type="submit" variant="primary" disabled={busy || !name.trim()}>
              {t('isolation.create')}
            </SetButton>
          </span>
        </form>
        {!standard && <VMTransfer run={run} disabled={busy} />}
      </div>
    </RowShell>
  )
}

export function IsolationPanel() {
  const { t } = useTranslation('settings')
  const [data, setData] = useState<IsolationResult | null>(null)
  const [creating, setCreating] = useState(false)
  const [confirmLink, setConfirmLink] = useState<'link' | 'unlink' | null>(null)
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
        (request.action === 'chatAccess' ||
          request.action === 'remove' ||
          result.vmTransfer === 'imported') &&
        !result.error
      ) {
        void refreshAccounts().catch(() => {})
      }
      if ((request.action === 'create' || result.vmTransfer === 'imported') && !result.error)
        setCreating(false)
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
  const change = (source: ActivationSource) =>
    void run({ action: 'activation', source, confirmed: true })
  if (!data) return <PendingCard label={t('isolation.working')} />
  if (data.activation) return <Setup data={data} busy={busy} change={change} />
  const standard = !supportsDedicatedVM(data.macEngine)
  const { engine } = data
  const unavailable = data.error === 'unavailable'
  const empty = !data.spaces.length
  const confirmAction = confirmLink && (confirmLink === 'link' ? 'acceptLink' : 'acceptUnlink')
  return (
    // Its groups bring their own space above them.
    <div className="-mt-5 grid">
      {data.error && <Notice variant="error" title={t(`isolation.error.${data.error}`)} />}
      {data.vmTransfer && <Notice variant="success" title={t(`isolation.${data.vmTransfer}`)} />}
      {operation && operation !== 'list' && (
        <div role="status">
          <Notice
            variant="info"
            icon={<LoadingDots decorative />}
            title={t(
              operation === 'exportVM'
                ? 'isolation.packing'
                : operation === 'importVM'
                  ? 'isolation.unpacking'
                  : 'isolation.working',
            )}
          />
        </div>
      )}
      <Group
        label={t('isolation.group')}
        count={empty ? undefined : data.spaces.length}
        actions={
          <>
            <IconAction
              label={t('isolation.refresh')}
              icon={RefreshIcon}
              disabled={busy}
              busy={operation === 'list'}
              onClick={() => {
                void run({ action: 'list' })
                void refreshAccounts().catch(() => {})
              }}
            />
            {!empty && !creating && (
              <SetButton
                icon={<Icon icon={Add01Icon} size={14} />}
                disabled={unavailable}
                onClick={() => setCreating(true)}
              >
                {t('isolation.new')}
              </SetButton>
            )}
          </>
        }
        note={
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
        }
      >
        {empty && (
          <RowFrame
            text={<RowText name={t('isolation.emptyTitle')} description={t('isolation.empty')} />}
          />
        )}
        {(creating || empty) && !unavailable && (
          <CreateForm
            standard={standard}
            busy={busy}
            run={run}
            onClose={empty ? undefined : () => setCreating(false)}
          />
        )}
        {data.spaces.map((space) => (
          <SpaceRow
            key={space.id}
            space={space}
            busy={busy}
            stopFirst={data.error === 'stopFirst'}
            run={run}
          />
        ))}
      </Group>
      <IsolationConversationSettings />
      <Collapsible className="k-group">
        <CollapsibleTrigger className="ui-sg-head k-disclosure">
          <Icon icon={ArrowDown01Icon} size={14} />
          {t('isolation.advanced')}
        </CollapsibleTrigger>
        <CollapsibleContent className={PANEL}>
          <div className="k-disclosure__body">
            <RowGroup>
              {data.macEngine && (
                <RowFrame
                  text={
                    <RowText
                      name="Cage"
                      description={t(standard ? 'isolation.macStandard' : 'isolation.macDirect')}
                    />
                  }
                />
              )}
              {engine && (
                <RowFrame
                  text={
                    <RowText
                      name={t('isolation.engine', { version: engine.active })}
                      description={
                        engine.rejected
                          ? t('isolation.rejected')
                          : engine.next
                            ? t('isolation.pending', { version: engine.next })
                            : engine.checking
                              ? t('isolation.checking')
                              : engine.available
                                ? t('isolation.available', { version: engine.available })
                                : engine.failed
                                  ? t('isolation.error.release')
                                  : data.update === 'current'
                                    ? t('isolation.current')
                                    : t('isolation.engineHint')
                      }
                    />
                  }
                >
                  {(engine.active > 3 || engine.rejected || (engine.next ?? 0) > 3) &&
                    engine.next !== 3 && (
                      <SetButton
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void run({ action: 'rollbackEngine' })}
                      >
                        {t('isolation.rollback')}
                      </SetButton>
                    )}
                  <SetButton
                    disabled={busy || engine.checking || !!engine.next}
                    onClick={() => void run({ action: 'checkEngine' })}
                  >
                    {t('isolation.check')}
                  </SetButton>
                </RowFrame>
              )}
              {engine && (
                <RowFrame
                  text={
                    <RowText
                      name={t('isolation.engineAuto')}
                      description={t('isolation.engineAlerts')}
                    />
                  }
                >
                  <SettingSwitch
                    label={t('isolation.engineAuto')}
                    checked={engine.alerts}
                    disabled={busy || engine.checking}
                    onChange={(enabled) => void run({ action: 'engineAlerts', enabled })}
                  />
                </RowFrame>
              )}
              <RowFrame
                text={
                  <RowText
                    name={t('isolation.legacy')}
                    description={t(
                      confirmLink
                        ? `isolation.${confirmLink}Consent`
                        : linked
                          ? 'isolation.linked'
                          : 'isolation.legacyHint',
                    )}
                  />
                }
              >
                {confirmLink && confirmAction ? (
                  <>
                    <SetButton variant="ghost" onClick={() => setConfirmLink(null)}>
                      {t('isolation.cancel')}
                    </SetButton>
                    <SetButton
                      variant="primary"
                      disabled={busy}
                      onClick={() => {
                        void run({ action: confirmLink, confirmed: true })
                        setConfirmLink(null)
                      }}
                    >
                      {t(`isolation.${confirmAction}`)}
                    </SetButton>
                  </>
                ) : (
                  <SetButton
                    disabled={busy || unavailable}
                    onClick={() => setConfirmLink(linked ? 'unlink' : 'link')}
                  >
                    {t(linked ? 'isolation.unlink' : 'isolation.link')}
                  </SetButton>
                )}
              </RowFrame>
              {(engine || data.macEngine) && (
                <RowFrame
                  text={
                    <RowText name={t('isolation.turnOff')} description={t('isolation.offHint')} />
                  }
                >
                  {confirmOff && (
                    <SetButton variant="ghost" onClick={() => setConfirmOff(false)}>
                      {t('isolation.cancel')}
                    </SetButton>
                  )}
                  <DangerButton
                    disabled={busy || engine?.checking || data.spaces.some((s) => s.opened)}
                    onClick={() => {
                      if (confirmOff) change('disable')
                      setConfirmOff(!confirmOff)
                    }}
                  >
                    {t(confirmOff ? 'isolation.confirmOff' : 'isolation.off')}
                  </DangerButton>
                </RowFrame>
              )}
            </RowGroup>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
