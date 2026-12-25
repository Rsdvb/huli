import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@renderer/components/ui/toast'
import type { Target } from './dock-state'
import { panelSession } from '@renderer/stores/view'
import { hostOfPath } from '@renderer/lib/host-paths'
import { useSessionsStore } from '@renderer/stores/sessions'
import { useSessionBotWorkReadOnly } from '@renderer/stores/bots'
import type { IsolationResult } from '@shared/isolation'

export function BrowserAccess({ target }: { target: Target }) {
  const { t } = useTranslation('settings')
  const { id, key, panel } = target
  const idInPanel = panel ? panelSession(panel) : null
  const readOnly = useSessionBotWorkReadOnly(idInPanel)
  const local = useSessionsStore((s) => {
    const entry = idInPanel ? s.byId[idInPanel] : undefined
    return !!entry && hostOfPath(entry.projectPath) === null
  })
  const session = local && !readOnly ? idInPanel : null
  const [mode, setMode] = useState<IsolationResult['browserMode']>()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!session) return
    let live = true
    const read = () =>
      void window.kettu.app
        .isolation?.({ action: 'browserMode', session, key })
        .then((res) => {
          if (live) setMode(res.browserMode)
        })
        .catch(() => {})
    read()
    window.addEventListener('focus', read)
    return () => {
      live = false
      window.removeEventListener('focus', read)
    }
  }, [session, key])
  if (!session || !mode) return null
  const active = mode === 'guest'
  const toggle = async () => {
    setBusy(true)
    try {
      const result = await window.kettu.app.isolation?.(
        active
          ? { action: 'browserHost', session, confirmed: true }
          : { action: 'browserGuest', session, id, key, confirmed: true },
      )
      if (!result?.browserMode) {
        toast(t(`isolation.error.${result?.error ?? 'failed'}`), undefined, { tone: 'warning' })
        return
      }
      setMode(result.browserMode)
    } catch {
      toast(t('isolation.error.failed'), undefined, { tone: 'warning' })
    } finally {
      setConfirm(false)
      setBusy(false)
    }
  }
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs"
      data-browser-route={mode}
    >
      <span className="min-w-24 flex-1 text-muted-foreground">
        {confirm
          ? t(active ? 'isolation.toolHostHint' : 'isolation.toolGuestHint')
          : t(`isolation.route.${mode}`)}
      </span>
      {confirm && (
        <button
          type="button"
          className="rounded px-2 py-1 hover:bg-muted"
          disabled={busy}
          onClick={() => setConfirm(false)}
        >
          {t('isolation.cancel')}
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        className="rounded-md border px-2 py-1 font-medium hover:bg-muted disabled:opacity-50"
        onClick={() => (confirm ? void toggle() : setConfirm(true))}
      >
        {confirm
          ? t('isolation.changeTools')
          : t(active ? 'isolation.hostTools' : 'isolation.guestTools')}
      </button>
    </div>
  )
}
