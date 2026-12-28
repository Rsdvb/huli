// Huli: an agent reads what the user sends into a running turn once the tool call under way ends,
// which for a build or a subagent takes minutes. Such a call moves to the background instead, as
// the user can move it by hand, so the message is read at once and the work goes on.

import type { ForegroundTaskView, ThreadEntry, ThreadState } from '@shared/thread'

/** A subagent is told of as it starts; a command only once it has run for a while. */
const SUBAGENT_GRACE_MS = 3000
/** An agent may tell of a task before it can move it. */
const RETRY_MS = 1000
const TRIES = 15

export interface SteerRoomOptions {
  /** The entry the message became. */
  entryId: string
  /** The thread now, the message in it. */
  thread(): Pick<ThreadState, 'order' | 'byId'>
  /** What holds up the turn; null once the turn the message went into is over. */
  held(): readonly ForegroundTaskView[] | null
  move(toolCallId: string): Promise<boolean>
  now?(): number
}

const running = (entry: ThreadEntry | undefined): boolean =>
  entry?.kind === 'tool' && (entry.status === 'pending' || entry.status === 'in_progress')

export class SteerRoom {
  /** The tool calls the message waits for: those under way as it was sent. */
  private readonly waitsFor: ReadonlySet<string>
  private readonly moving = new Set<string>()

  constructor(private readonly options: SteerRoomOptions) {
    const { order, byId } = options.thread()
    this.waitsFor = new Set(order.filter((id) => running(byId[id])))
  }

  /** Called as the message goes in, and whenever what holds up the turn changes. */
  check(): void {
    for (const task of this.options.held() ?? []) {
      if (this.moving.has(task.toolCallId) || !this.unreadBehind(task.toolCallId)) continue
      this.moving.add(task.toolCallId)
      const ran = (this.options.now ?? Date.now)() - task.startedAt
      this.later(
        task.toolCallId,
        TRIES,
        task.kind === 'subagent' ? Math.max(0, SUBAGENT_GRACE_MS - ran) : 0,
      )
    }
  }

  /**
   * Whether the message waits for this call. Sent while the agent was writing, it waits for the
   * calls that came of that; once one of them ended the agent has read it, and what it starts then
   * is its answer.
   */
  private unreadBehind(toolCallId: string): boolean {
    if (this.waitsFor.size > 0) return this.waitsFor.has(toolCallId)
    const { order, byId } = this.options.thread()
    for (let i = order.length - 1; i >= 0; i--) {
      if (order[i] === this.options.entryId) return true
      const entry = byId[order[i]!]
      if (entry?.kind === 'tool' && !running(entry)) return false
    }
    return false
  }

  private later(toolCallId: string, tries: number, delay: number): void {
    const timer = setTimeout(() => void this.move(toolCallId, tries), delay)
    timer.unref?.()
  }

  private async move(toolCallId: string, tries: number): Promise<void> {
    if (!this.options.held()?.some((task) => task.toolCallId === toolCallId)) return
    const moved = await this.options.move(toolCallId).catch(() => false)
    if (!moved && tries > 1) this.later(toolCallId, tries - 1, RETRY_MS)
  }
}
