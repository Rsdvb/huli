import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IsolationRequest, IsolationResult } from '@shared/isolation'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { Segmented, SetButton, SetInput, LoadingDots } from './controls'
import { GroupNote } from './rows'

export function IsolationPanel() {
  const { t } = useTranslation('settings')
  const [data, setData] = useState<IsolationResult | null>(null)
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'single' | 'shared'>('single')
  const [stopping, setStopping] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef<'refresh' | 'user' | null>(null)
  const sequence = useRef(0)
  const run = useCallback(async (request: IsolationRequest, quiet = false) => {
    const call = window.kettu.app.isolation
    if (!call || pending.current === 'user' || (quiet && pending.current)) return
    // A refresh may take several seconds. It must never eat the next click.
    const ticket = ++sequence.current
    pending.current = quiet ? 'refresh' : 'user'
    if (!quiet) setBusy(true)
    try {
      const result = await call(request)
      if (sequence.current !== ticket) return
      setData((old) => (quiet && old?.error ? { ...result, error: old.error } : result))
      if (request.action === 'create' && !result.error) {
        setName('')
        setMode('single')
      }
    } catch {
      if (sequence.current !== ticket) return
      setData((old) => ({ spaces: old?.spaces ?? [], error: 'failed' }))
    } finally {
      if (sequence.current === ticket) {
        pending.current = null
        setBusy(false)
      }
    }
  }, [])
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void run({ action: 'list' }, true)
    }
    const start = window.setTimeout(refresh, 0)
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, 15000)
    return () => {
      window.clearTimeout(start)
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [run])
  return (
    <div className="flex flex-col gap-3 p-4">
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
      <GroupNote>{mode === 'single' ? t('isolation.hint') : t('isolation.sharedHint')}</GroupNote>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim())
            void run({
              action: 'create',
              name,
              ...(mode === 'shared' ? { shared: true as const } : {}),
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
            void window.kettu.agents
              .request('agents.refreshOptions', { agentId: ISOLATION_AGENT_ID })
              .catch(() => {})
          }}
        >
          {t('isolation.refresh')}
        </SetButton>
      </form>
      <GroupNote>{t('isolation.rule')}</GroupNote>
      {!data && <LoadingDots />}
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
              {space.state !== 'invalid' && (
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
              {(space.opened || (space.state !== 'offline' && space.state !== 'invalid')) && (
                <SetButton variant="ghost" disabled={busy} onClick={() => setStopping(space.id)}>
                  {t('isolation.stop')}
                </SetButton>
              )}
              <SetButton
                disabled={busy || space.state === 'invalid'}
                onClick={() => void run({ action: 'open', id: space.id })}
              >
                {space.opened ? t('isolation.focus') : t('isolation.open')}
              </SetButton>
            </>
          )}
          {space.state === 'ready' && stopping !== space.id && (
            <div className="flex w-full flex-wrap gap-2">
              {(['browser', 'terminal', 'project', 'settings'] as const).map((action) => (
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
      <GroupNote>{t('isolation.notice')}</GroupNote>
    </div>
  )
}
