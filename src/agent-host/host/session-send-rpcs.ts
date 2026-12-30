// Host RPC handlers for session send methods with optional atomic unarchive.
// Huli: a guest's message in a chat the owner shares is signed as theirs and leaves the owner's
// unread mark alone (`sender`, `isShared`).

import type { HostParams } from '@shared/agent-host'
import type { PortDevice } from '@shared/remote/device'
import type { AgentId, FromDevice, UserContent } from '@shared/thread'
import type { SessionManager } from '../sessions'

export interface SessionSendRpcDeps {
  sessions: SessionManager
  shareSurfaces(sessionId: string, content: readonly UserContent[]): void
  runUserSend<T>(sessionId: string, fn: () => Promise<T>): Promise<T>
  /** Huli: whom the message is from. */
  sender(device: PortDevice | null, sessionId: string): FromDevice | undefined
  /** Huli: whether the device belongs to a guest and the owner shares this chat with them. */
  isShared(device: PortDevice | null, sessionId: string): boolean
  isCommentBatchStopped(batchId: string): boolean
  noteAgentUsed(agentId: AgentId): void
}

export function runSessionPromptRpc(
  deps: SessionSendRpcDeps,
  { sessionId, content, language, requestId, unarchive }: HostParams<'sessions.prompt'>,
  { portId, device }: { portId: string; device: PortDevice | null },
): Promise<void> {
  const { sessions } = deps
  sessions.assertUserWritable(sessionId)
  deps.shareSurfaces(sessionId, content)
  if (!deps.isShared(device, sessionId)) sessions.dropUnreadMark(sessionId)
  const send = () =>
    sessions.sendWithOptionalUnarchive(sessionId, unarchive, () =>
      sessions.prompt(sessionId, content, portId, deps.sender(device, sessionId), language),
    )
  return sessions.sends.onceVoid(sessionId, requestId, () => deps.runUserSend(sessionId, send))
}

export function runSessionSendRpc(
  deps: SessionSendRpcDeps,
  { sessionId, content, language, requestId, unarchive }: HostParams<'sessions.send'>,
  { portId, device }: { portId: string; device: PortDevice | null },
): Promise<{ itemId: string | null }> {
  const { sessions } = deps
  sessions.assertUserWritable(sessionId)
  deps.shareSurfaces(sessionId, content)
  if (!deps.isShared(device, sessionId)) sessions.dropUnreadMark(sessionId)
  const queueOptions =
    language !== undefined || requestId !== undefined
      ? {
          ...(language !== undefined ? { language } : {}),
          ...(requestId !== undefined ? { requestId } : {}),
        }
      : undefined
  return deps.runUserSend(sessionId, () =>
    sessions.sendWithOptionalUnarchive(sessionId, unarchive, () =>
      sessions.queue(
        sessionId,
        content,
        portId,
        deps.sender(device, sessionId),
        undefined,
        queueOptions,
      ),
    ),
  )
}

export function runSessionQueueRpc(
  deps: SessionSendRpcDeps,
  {
    sessionId,
    content,
    comments,
    commentBatch,
    language,
    requestId,
    unarchive,
  }: HostParams<'sessions.queue'>,
  { portId, device }: { portId: string; device: PortDevice | null },
): Promise<{ itemId: string | null }> {
  const { sessions } = deps
  sessions.assertUserWritable(sessionId)
  deps.shareSurfaces(sessionId, content)
  const queueOptions =
    language !== undefined || requestId !== undefined || commentBatch !== undefined
      ? {
          ...(language !== undefined ? { language } : {}),
          ...(requestId !== undefined ? { requestId } : {}),
          ...(commentBatch !== undefined ? { commentBatch } : {}),
        }
      : undefined
  if (!deps.isShared(device, sessionId)) sessions.dropUnreadMark(sessionId)
  return deps.runUserSend(sessionId, () => {
    if (commentBatch && deps.isCommentBatchStopped(commentBatch.batchId)) {
      return Promise.resolve({ itemId: null })
    }
    return sessions.sendWithOptionalUnarchive(sessionId, unarchive, () =>
      sessions.queue(
        sessionId,
        content,
        portId,
        deps.sender(device, sessionId),
        comments,
        queueOptions,
      ),
    )
  })
}

export async function runSessionSwitchAgentRpc(
  deps: SessionSendRpcDeps,
  { requestId, unarchive, ...params }: HostParams<'sessions.switchAgent'>,
  { portId, device }: { portId: string; device: PortDevice | null },
): Promise<void> {
  const { sessions } = deps
  sessions.assertUserWritable(params.sessionId)
  deps.shareSurfaces(params.sessionId, params.content)
  const send = () =>
    sessions.sendWithOptionalUnarchive(
      params.sessionId,
      unarchive,
      () => sessions.switchAgent(params, portId, deps.sender(device, params.sessionId)),
      { skipAgentEnabledCheck: true },
    )
  await sessions.sends.onceVoid(params.sessionId, requestId, () =>
    deps.runUserSend(params.sessionId, send),
  )
  if (sessions.isOwnSession(params.sessionId)) deps.noteAgentUsed(params.agentId)
}
