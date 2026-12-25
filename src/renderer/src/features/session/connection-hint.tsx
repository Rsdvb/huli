import { useTranslation } from 'react-i18next'
import { useAgentNetworkStore } from '@renderer/stores/agent-network'
import { hostOfSession, useSessionsStore } from '@renderer/stores/sessions'
import { connectionIssue } from '@shared/connection-issue'

export function ConnectionHint({ sessionId, error }: { sessionId: string; error: string }) {
  const { t } = useTranslation('session')
  const localAgent = useSessionsStore((s) => {
    const session = s.byId[sessionId]
    return session && hostOfSession(session) === null ? session.agentId : null
  })
  const issue = useAgentNetworkStore((s) => connectionIssue(error, localAgent, s.status))
  if (!issue) return null
  return (
    <span className="block wrap-anywhere text-meta text-secondary">
      {t(`thread.connection.${issue}`)}
    </span>
  )
}
