import { useState } from 'react'
import { Clock01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import { retryableTurn, trailingRetryableNotice, type UserContent } from '@shared/thread'
import { continueWith, retryTurn } from '@renderer/app/actions'
import { AgentMark } from '@renderer/components/agents/agent-mark'
import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { toast } from '@renderer/components/ui/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useLimitView } from '@renderer/hooks/use-limit-view'
import { limitPhrase, resetTime } from '@renderer/lib/format'
import { errorMessage, host } from '@renderer/lib/host'
import { limitPercent } from '@renderer/lib/plan-limit'
import { useNow } from '@renderer/lib/use-now'
import { hostOfSession, useSessionsStore } from '@renderer/stores/sessions'
import { useThreadsStore } from '@renderer/stores/threads'
import { useFallback } from '../plan-quota'
import { FailedActions } from '../session-states'

const EMPTY_CONTENT: readonly UserContent[] = []

/**
 * Retry and Report a problem under the notice of a failed turn, while it ends the latest turn and
 * the session is free. Retry sends the turn's message again under its own entry (or continues in
 * place when the loaded page was cut after the turn's opening prompt). A turn the plan limit
 * stopped also offers to go on with the agent whose plan has the most room.
 */
export function FailedTurnActions({
  sessionId,
  entryId,
  error,
  planLimit = false,
}: {
  sessionId: string
  entryId: string
  /** What the report carries as the error. */
  error: string
  /** The agent's plan refused the turn. */
  planLimit?: boolean
}) {
  const { t } = useTranslation('session')
  const content = useThreadsStore((s) => {
    const replica = s.replicas[sessionId]
    const state = replica?.state
    if (!state || state.session.origin === 'subagent') return null
    const { status } = state.session
    // Checked first, so a streaming turn never walks the thread here.
    if (status !== 'ready' && status !== 'closed') return null
    const turn = retryableTurn(state)
    if (turn) return turn.notice.id === entryId ? turn.prompt.content : null
    if (replica.older !== null && trailingRetryableNotice(state)?.id === entryId) {
      return EMPTY_CONTENT
    }
    return null
  })
  const agentId = useThreadsStore((s) => s.replicas[sessionId]?.state?.session.agentId)
  const hostId = useSessionsStore((s) => {
    const summary = s.byId[sessionId]
    return summary ? hostOfSession(summary) : null
  })
  const now = useNow()
  const view = useLimitView()
  const fallback = useFallback(
    hostId,
    agentId ?? null,
    planLimit && !!content && content.length > 0,
    now,
  )
  const [retrying, setRetrying] = useState(false)
  const [continuing, setContinuing] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  if (!content) return null
  const retry = () => {
    setRetrying(true)
    setFailed(null)
    // Held after a success: the actions go once the turn that starts reaches the replica.
    retryTurn(sessionId, content).catch((e: unknown) => {
      setFailed(errorMessage(e))
      setRetrying(false)
    })
  }
  const carryOn = () => {
    if (!fallback || content.length === 0) return
    setContinuing(true)
    setFailed(null)
    continueWith(sessionId, fallback.agentId, content).catch((e: unknown) => {
      setFailed(errorMessage(e))
      setContinuing(false)
    })
  }
  const busy = retrying || continuing
  return (
    <>
      <FailedActions
        className="col-start-2 mt-2"
        onRetry={retry}
        retrying={busy}
        report={{ hostId, sessionId, ...(agentId ? { agentId } : {}) }}
        origin="turn"
        error={error}
        action={
          fallback && (
            <Tooltip>
              <TooltipTrigger render={<Button size="compact" disabled={busy} onClick={carryOn} />}>
                {continuing ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <AgentMark agent={fallback.agentId} size={12} />
                )}
                {t('quota.continueWith', { agent: fallback.name })}
              </TooltipTrigger>
              <TooltipContent>
                {t(view === 'left' ? 'quota.continueHintLeft' : 'quota.continueHint', {
                  agent: fallback.name,
                  percent: limitPercent(fallback, view),
                })}
              </TooltipContent>
            </Tooltip>
          )
        }
      />
      {failed && <p className="col-start-2 mt-1 text-small text-danger">{failed}</p>}
    </>
  )
}

/**
 * Under the notice of a turn that a used-up plan window stopped: when Kettu sends the session a
 * message to carry on, or that the user stopped it. Only the thread's last error notice shows it.
 */
export function LimitContinueLine({ sessionId, entryId }: { sessionId: string; entryId: string }) {
  const { t } = useTranslation('session')
  const lastTurn = useSessionsStore((s) => s.byId[sessionId]?.lastTurn)
  const latest = useThreadsStore((s) => {
    const state = s.replicas[sessionId]?.state
    if (!state) return false
    if (state.session.status !== 'ready' && state.session.status !== 'closed') return false
    const { order, byId } = state
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const entry = byId[order[i]!]
      if (entry?.kind === 'notice' && entry.severity === 'error') return entry.id === entryId
    }
    return false
  })
  const [stopping, setStopping] = useState(false)
  const at = lastTurn?.reason === 'limit' ? lastTurn.continuesAt : undefined
  if (!latest || at === undefined) return null
  const limit = lastTurn?.limit ? limitPhrase(lastTurn.limit) : ''
  const stop = (): void => {
    setStopping(true)
    host('sessions.cancelContinue', { sessionId })
      .catch(() => toast(t('continueLimit.cancelFailed')))
      .finally(() => setStopping(false))
  }
  return (
    <div className="ks-settings-line col-start-2 mt-1" data-selectable="">
      <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.9} aria-hidden className="size-3 shrink-0" />
      {typeof at === 'number' ? (
        <>
          <span className="min-w-0 truncate">
            {t('continueLimit.planned', { time: resetTime(at), limit })}
          </span>
          <Button variant="quiet" size="xs" disabled={stopping} onClick={stop}>
            {t('continueLimit.cancel')}
          </Button>
        </>
      ) : (
        <span className="min-w-0 truncate">{t('continueLimit.off')}</span>
      )}
    </div>
  )
}
