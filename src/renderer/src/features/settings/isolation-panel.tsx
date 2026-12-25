import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IsolationRequest, IsolationResult } from '@shared/isolation'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { SetButton, SetInput } from './controls'
import { GroupNote } from './rows'

export function IsolationPanel() {
  const { t } = useTranslation('settings')
  const [data, setData] = useState<IsolationResult | null>(null)
  const [name, setName] = useState('')
  const [stopping, setStopping] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const run = useCallback(async (request: IsolationRequest, quiet = false) => {
    const call = window.kettu.app.isolation
    if (!call || pending.current) return
    pending.current = true
    if (!quiet) setBusy(true)
    try {
      const result = await call(request)
      setData((old) => (quiet && old?.error ? { ...result, error: old.error } : result))
      if (request.action === 'create' && !result.error) setName('')
    } catch {
      setData((old) => ({ spaces: old?.spaces ?? [], error: 'failed' }))
    } finally {
      pending.current = false
      setBusy(false)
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
    <div className="flex flex-col gap-4 p-4">
      <GroupNote>{t('isolation.hint')}</GroupNote>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) void run({ action: 'create', name })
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
            <GroupNote>{t(`isolation.state.${space.state}`)}</GroupNote>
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
        </div>
      ))}
      <GroupNote>{t('isolation.notice')}</GroupNote>
    </div>
  )
}
