// Keep row data independent of the native modules used to build workflow cards.
import type { ThreadEntry, ToolEntry } from '@shared/thread'
import type { ReplyPart } from './markdown'

type TurnEnd = Extract<ThreadEntry, { kind: 'turn_end' }>
export type AgentEntry = Extract<ThreadEntry, { kind: 'agent' }>

export type Row =
  /**
   * `writing` marks the reply the agent is still writing. Its entry's own `streaming` is not
   * enough: an agent that never ends a message leaves each of its turn's messages streaming.
   */
  | { type: 'entry'; key: string; entry: ThreadEntry; writing?: true }
  /**
   * An agent's reply, or a part of a long one (splitReply): each part is a row of its own, so the
   * list mounts only the parts near the screen rather than the whole reply. `writing` marks every
   * part of the reply being written.
   */
  | { type: 'reply'; key: string; entry: AgentEntry; part: ReplyPart; writing?: true }
  /**
   * The work between messages, as the desktop folds it: thoughts, tool calls and project memory
   * writes in a row, one line that opens to a line per step. `latest` is the last thing in a
   * thread whose turn still runs.
   */
  | { type: 'run'; key: string; entries: ThreadEntry[]; latest: boolean }
  | { type: 'changes'; key: string; tools: ToolEntry[] }
  | {
      type: 'footer'
      key: string
      end: TurnEnd
      /** When the turn ended, when the thread knows when it began. */
      endedAt: number | null
      replies: AgentEntry[]
    }
