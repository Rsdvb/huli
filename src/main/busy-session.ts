import type { BackgroundWork, BusySession } from '@shared/host-control'

export function isBusySession(value: unknown): value is BusySession {
  if (typeof value !== 'object' || value === null) return false
  const { sessionId, agentId, title, turnStartedAt, background } = value as Record<string, unknown>
  return (
    typeof sessionId === 'string' &&
    typeof agentId === 'string' &&
    (title === null || typeof title === 'string') &&
    (turnStartedAt === null || Number.isFinite(turnStartedAt)) &&
    (background === null || isBackgroundWork(background))
  )
}

function isBackgroundWork(value: unknown): value is BackgroundWork {
  if (typeof value !== 'object' || value === null) return false
  const { commands, tasks, subagents, scheduled, unnamed } = value as Record<string, unknown>
  const names = (list: unknown) =>
    Array.isArray(list) && list.every((name) => typeof name === 'string')
  return (
    names(commands) &&
    names(tasks) &&
    names(subagents) &&
    Number.isInteger(scheduled) &&
    typeof unnamed === 'boolean'
  )
}
