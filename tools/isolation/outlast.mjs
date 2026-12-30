// A reply that ends while subagents it started still work in the background. They live in the
// process of the turn, so the turn goes on until they are done. Claude Code then tells the model
// by itself, which replies once more.

// The CLI starts on what it has not told the model yet at once, so this much quiet means nothing.
const QUIET = 3000

const agents = new Set(['task_started', 'task_notification', 'background_tasks_changed'])

/**
 * `working` says whether subagents run, `asked` whether a message of the user is still unread.
 * `replaced` gets a result that another follows, and `done` the one the turn ends with.
 */
export function outlast({ working, asked, replaced, done, quiet = QUIET }) {
  let held
  let timer
  let replied = false
  // Whether this turn had any subagent in the background.
  let had = false
  const settle = () => {
    clearTimeout(timer)
    if (!held || working() || asked()) return
    timer = setTimeout(() => {
      const msg = held
      held = undefined
      done(msg)
    }, quiet)
  }
  return {
    /** Whether the turn has replied and waits. */
    get on() {
      return !!held
    },
    /** Whether a reply of this turn was held back before. */
    get replied() {
      return replied
    },
    /** Takes a result the turn does not end with yet. */
    take(msg) {
      had ||= working()
      if (!had || msg.subtype !== 'success' || msg.is_error || msg.stop_reason === 'refusal')
        return false
      if (held) replaced(held)
      held = msg
      replied = true
      settle()
      return true
    },
    /** True once the model starts to speak again. */
    observe(msg) {
      had ||= working()
      if (!held || msg.type === 'result') return false
      const speaks =
        !msg.parent_tool_use_id &&
        (['stream_event', 'assistant', 'user'].includes(msg.type) ||
          (msg.type === 'system' && msg.subtype === 'init'))
      if (!speaks) {
        if (agents.has(msg.subtype)) queueMicrotask(settle)
        return false
      }
      clearTimeout(timer)
      replaced(held)
      held = undefined
      return true
    },
    stop() {
      clearTimeout(timer)
      if (held) replaced(held)
      held = undefined
    },
  }
}
