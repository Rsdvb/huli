// Huli: whether an isolated chat goes back or forks inside its VM. Where it cannot, Kite starts a
// new conversation there with the thread so far, as for an agent that cannot fork at all.

import { ISOLATION_AGENT_ID } from '@shared/isolation'
import type { AgentConnection, ForkPoint, RewindPoint } from '../connection'
import type { SessionRecord } from '../storage'
import { workDir } from './worktree-records'

type Agents = {
  ensureReady(agentId: SessionRecord['agentId']): Promise<{ connection: AgentConnection }>
}

async function holds(
  connection: AgentConnection,
  record: SessionRecord,
  messageId?: string,
): Promise<boolean> {
  if (record.acpSessionId === '' || !connection.isolationHolds) return false
  const asked = { sessionId: record.acpSessionId, cwd: workDir(record) }
  return connection.isolationHolds({ ...asked, ...(messageId ? { messageId } : {}) }).then(
    (answer) => answer.holds,
    () => false,
  )
}

/** Whether a fork copies the agent's own session. True for every agent that is not in a VM. */
export async function forksInside(
  connection: AgentConnection,
  record: SessionRecord,
  cut: { point: ForkPoint | null } | null,
  worktree: 'new' | 'same',
): Promise<boolean> {
  if (record.agentId !== ISOLATION_AGENT_ID) return true
  // The VM finds a conversation by its folder, which another worktree does not have.
  if ((record.worktree && worktree === 'new') || (cut && !cut.point)) return false
  return holds(connection, record, cut?.point?.messageId)
}

/** Whether a rewind to `point` cuts the agent's own session. True for agents outside a VM. */
export async function cutsInside(
  agents: Agents,
  record: SessionRecord,
  point: RewindPoint,
): Promise<boolean> {
  if (record.agentId !== ISOLATION_AGENT_ID || point.isFirst) return true
  // An earlier step back already decided to carry the thread over.
  if (record.rewound?.carry?.rewound || !point.previousForkPoint) return false
  const { messageId } = point.previousForkPoint
  return agents.ensureReady(record.agentId).then(
    ({ connection }) => holds(connection, record, messageId),
    () => false,
  )
}

/** Whether a rewind that is waiting to be applied was decided to carry the thread over. */
export const carriesRewind = (record: SessionRecord): boolean =>
  record.agentId === ISOLATION_AGENT_ID && record.rewound?.carry?.rewound === true
