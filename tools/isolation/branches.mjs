// Which conversation inside the VM a chat goes on in, and the replies it can be cut or copied at.
// Only identifiers of messages are kept here, never what they say.
import { randomUUID } from 'node:crypto'
import { UserError } from './workspaces.mjs'

const KEPT = 1000
const messageID = /^[\w-]{1,100}$/
const transcriptID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The CLI's own session, which is the chat's id until a first turn left nothing usable there. */
export const guestID = (s) => s.thread ?? s.id

/** How the CLI finds the conversation: a new one, the same one, or a copy up to a reply. */
export function conversationArgs(s) {
  const id = guestID(s)
  if (!s.from) return [s.used ? '--resume' : '--session-id', id]
  return [
    ...['--resume', s.from.id, '--fork-session', '--session-id', id],
    ...['--resume-session-at', s.from.at],
  ]
}

/** What the session index keeps of this. */
export const savedBranch = (s) => ({
  ...(s.thread ? { thread: s.thread } : {}),
  ...(s.from ? { from: s.from } : {}),
  ...(s.points?.size ? { points: [...s.points].slice(-KEPT) } : {}),
  ...(s.loose ? { loose: true } : {}),
})
export function restoreBranch(s, saved) {
  if (transcriptID.test(saved.thread)) s.thread = saved.thread
  if (transcriptID.test(saved.from?.id) && transcriptID.test(saved.from.at)) s.from = saved.from
  // The chat goes on after its last known reply, with a turn that was stopped or failed.
  s.loose = saved.loose === true
  s.points = new Map(
    (Array.isArray(saved.points) ? saved.points : []).filter(
      (row) => messageID.test(row?.[0]) && transcriptID.test(row?.[1]),
    ),
  )
}

/** Whether the VM can copy this chat up to `messageId`, or up to its end without one. */
export function holdsReply(s, messageId) {
  if (!s.used || !s.points?.size) return false
  return messageId == null ? !s.loose : s.points.has(messageId)
}

/** A chat that goes on from this one. The CLI makes the copy with its first message. */
export function branchOf(s, messageId) {
  if (!holdsReply(s, messageId))
    throw new UserError('虚拟机里没有这条回复的记录，无法从这里分出对话。')
  const rows = [...s.points]
  const end = messageId == null ? rows.length : rows.findIndex(([id]) => id === messageId) + 1
  const points = new Map(rows.slice(0, end))
  const { dir, choice, model, effort, separate, hint, metering, confined } = s
  return {
    id: randomUUID(),
    ...{ dir, choice, model, effort, separate, hint, metering },
    ...(confined ? { confined } : {}),
    points,
    // Pinned to that reply, since the first chat may go on before this one starts. A copy that
    // was not made yet still starts from the conversation it was to be made of.
    from: { id: s.from?.id ?? guestID(s), at: rows[end - 1][1] },
  }
}

/** Follows one turn: whose message the text belongs to, and what the CLI calls it. */
export function trackReplies(s) {
  s.points ??= new Map()
  let started = false
  let current
  const stored = []
  return {
    /** The id for the text that is arriving. */
    get id() {
      return current
    },
    observe(msg) {
      if (msg.parent_tool_use_id) return
      const message =
        msg.type === 'assistant'
          ? msg.message
          : msg.type === 'stream_event' && msg.event?.type === 'message_start'
            ? msg.event.message
            : null
      if (!message) return
      started = true
      current = messageID.test(message.id) ? message.id : undefined
      if (msg.type !== 'assistant') return
      if (
        current &&
        transcriptID.test(msg.uuid) &&
        message.content?.some((b) => b?.type === 'text' && b.text)
      )
        stored.splice(0, 1, [current, msg.uuid])
    },
    /**
     * Keeps where the turn ended. Without any reply the CLI may or may not hold the message, so
     * the next try gets a conversation of its own instead of an id that is already taken.
     * A command of the CLI itself succeeds without a reply. Returns whether the chat now has a
     * conversation in the VM.
     */
    end(success = false) {
      if (!success) s.loose = true
      if (!started && !success) {
        if (!s.used || s.from) s.thread = randomUUID()
        return false
      }
      delete s.from
      for (const [id, at] of stored) {
        s.points.delete(id)
        s.points.set(id, at)
      }
      // A command of the CLI itself says nothing and changes nothing here.
      if (success && started) s.loose = !stored.length
      return true
    },
  }
}
