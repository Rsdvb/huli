import { useState } from 'react'
import { PlugSocketIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import { harnessOf } from '@shared/agents'
import { AlertDescription } from '@renderer/components/ui/alert'
import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { toast } from '@renderer/components/ui/toast'
import { useEntry as useFeatureEntry } from '@renderer/lib/features'
import { errorMessage, host } from '@renderer/lib/host'
import { useSessionsStore } from '@renderer/stores/sessions'
import { askMcpPanel } from '../mcp/mcp-panel'
import { useMayHere } from '../share/use-shared'
import { ConnectionHint } from '../connection-hint'

export function RecoveredMcp({
  names,
  title,
  description,
}: {
  names: string[]
  title: string
  description?: string | null
}) {
  const { t } = useTranslation('session')
  return (
    <details className="text-meta text-secondary wrap-anywhere">
      <summary className="cursor-pointer">
        {t('mcp.notice.recovered', { name: names.join(', ') })}
      </summary>
      <div className="whitespace-pre-wrap" data-selectable="">
        {[title, description].filter(Boolean).join('\n')}
      </div>
    </details>
  )
}

export function AppsTimeout({
  sessionId,
  seconds,
  error,
}: {
  sessionId: string
  seconds: string
  error: string
}) {
  const { t } = useTranslation('session')
  return (
    <AlertDescription className="wrap-anywhere">
      <span>{t('mcp.notice.appsTimeout', { seconds })}</span>
      <ConnectionHint sessionId={sessionId} error={error} />
      <details className="text-meta">
        <summary className="cursor-pointer">{t('mcp.notice.details')}</summary>
        <div className="whitespace-pre-wrap" data-selectable="">
          {error}
        </div>
      </details>
    </AlertDescription>
  )
}

/**
 * Huli: a notice of an MCP server that failed or needs a sign-in opens the panel at it, and goes
 * once dismissed; the server is told of again only once its state changes.
 */
export function McpNoticeActions({
  sessionId,
  entryId,
  server,
  appsFailed,
}: {
  sessionId: string
  entryId: string
  server: string
  appsFailed: boolean
}) {
  const { t } = useTranslation('session')
  const on = useFeatureEntry('notice.mcp')
  const canReconnect = useSessionsStore((s) => {
    const agent = s.byId[sessionId]?.agentId
    return on && appsFailed && !!agent && harnessOf(agent) === 'codex'
  })
  const [reconnecting, setReconnecting] = useState(false)
  const reconnect = async () => {
    if (reconnecting) return
    setReconnecting(true)
    try {
      // Codex reloads MCP configuration as a whole. Only its ready notification
      // marks the notice recovered. This never submits the user's prompt again.
      const view = await host('sessions.mcpAct', { sessionId, action: 'reconnect', server: null })
      const apps = view.servers.find((s) => s.name === server)
      if (view.error || apps?.state === 'failed') {
        toast(view.error ?? apps?.error ?? t('mcp.notice.open'), undefined, { tone: 'warning' })
      } else {
        toast(t('mcp.notice.requested'))
      }
    } catch (error) {
      toast(errorMessage(error), undefined, { tone: 'warning' })
    } finally {
      setReconnecting(false)
    }
  }
  const [dismissing, setDismissing] = useState(false)
  // Huli: the servers of a shared session are its owner's.
  const may = useMayHere(sessionId, 'sessions.dismissNotice')
  if (!may) return null
  const open = () => {
    const summary = useSessionsStore.getState().byId[sessionId]
    if (summary) askMcpPanel(summary, server)
  }
  const dismiss = () => {
    setDismissing(true)
    host('sessions.dismissNotice', { sessionId, entryId }).catch((e: unknown) => {
      setDismissing(false)
      toast(errorMessage(e), undefined, { tone: 'warning' })
    })
  }
  return (
    <div className="col-start-2 mt-2 flex flex-wrap gap-1.5">
      {canReconnect && (
        <Button
          size="compact"
          variant="outline"
          disabled={reconnecting}
          onClick={() => void reconnect()}
        >
          {reconnecting && <Spinner />}
          {t('mcp.notice.reconnect')}
        </Button>
      )}
      {on && (
        <Button size="compact" variant="outline" onClick={open}>
          <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={1.9} data-icon="inline-start" />
          {t('mcp.notice.open')}
        </Button>
      )}
      <Button size="compact" variant="ghost" disabled={dismissing} onClick={dismiss}>
        {t('mcp.notice.dismiss')}
      </Button>
    </div>
  )
}
