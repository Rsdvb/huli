// Huli: Whether a message may be asked of other agents too, and asking one of them.

import type { SessionSummary } from '@shared/agent-host'
import type { AgentId } from '@shared/thread'
import { host, hostAt } from '@renderer/lib/host'
import { i18n } from '@renderer/lib/i18n'
import type { OptionValues } from '@renderer/stores/agent-options'
import { hostOfSession, sessionArchived, useSessionsStore } from '@renderer/stores/sessions'

/** Whether the message may be asked of others: the user's own, in a session of theirs. */
export function useAlsoAsk(sessionId: string, eligible: boolean): boolean {
  return useSessionsStore((s) => {
    const summary = s.byId[sessionId]
    return (
      eligible &&
      summary?.origin === 'user' &&
      !summary.shared &&
      !sessionArchived(s.byId, sessionId)
    )
  })
}

/**
 * Starts a session of the agent with the message, where the one it was sent in works; with a
 * `base`, in a new worktree cut from it.
 */
export async function askAnother(
  summary: SessionSummary,
  entryId: string,
  ask: { id: string; agentId: AgentId; values: OptionValues },
  base: string | null,
): Promise<SessionSummary> {
  const { content } = await host('sessions.copyMessage', { sessionId: summary.id, entryId })
  const { scratch, projectPath, projectOwner, sandbox } = summary
  const language = i18n.language || undefined
  const params = {
    agentId: ask.agentId,
    projectPath: scratch ? null : projectPath,
    ...(projectOwner && !scratch ? { projectOwner } : {}),
    ...(Object.keys(ask.values).length > 0 ? { options: ask.values } : {}),
    prompt: content,
    ...(language ? { language } : {}),
    ...(base !== null ? { worktree: { base } } : {}),
    ...(sandbox ? { sandbox } : {}),
    // A second try of the same start gets the session the first one made.
    requestId: ask.id,
  }
  const created = await (scratch
    ? hostAt(hostOfSession(summary), 'sessions.create', params)
    : host('sessions.create', params))
  useSessionsStore.getState().upsert(created)
  return created
}
