// A command left running on this computer ends after the reply did. Claude Code goes on by itself
// then in a chat that runs here, so the bridge starts such a turn for one in a VM.
import { steer } from './messages.mjs'
import { publishTasks } from './task-board.mjs'
import { UserError } from './workspaces.mjs'

const SOON = 1000

const ENDED =
  '[Kite: a background command on this computer ended. This message is automatic, the user did not write it.]\n'
const note = (lines) =>
  ENDED +
  lines +
  '\n[Read its output with host_task when you need it, then go on with the task. If nothing is left to do, say in short how it ended.]'

const tell = (bridge, s, phase, more) =>
  bridge.emit({ method: '_kite/turn', params: { sessionId: s.id, phase, ...more } })

/** Soon, since the model may be waiting for the command and hear of its end that way. */
export function wake(bridge, s, delay = SOON) {
  s.handing = true
  clearTimeout(s.waking)
  s.waking = setTimeout(() => void goOn(bridge, s, delay).catch(() => handed(bridge, s)), delay)
  s.waking.unref?.()
}

/** The board shows the command as ended only now, once the chat goes on or will not. */
function handed(bridge, s) {
  if (!s.handing) return
  s.handing = false
  if (bridge.sessions.get(s.id) === s) publishTasks(bridge, s)
}

/**
 * Puts what ended ahead of a message, when the chat could not go on by itself. `turn.untell` takes
 * it back if the message does not arrive either.
 */
export function withNews(s, turn, content) {
  const due = s.hostTasks?.due()
  const said = content.findLast((b) => b.type === 'text')?.text ?? ''
  if (!due || said.trimStart().startsWith('/')) return content
  turn.untell = s.hostTasks.tell()
  return [{ type: 'text', text: ENDED + due + '\n[The message of the user follows.]' }, ...content]
}

async function goOn(bridge, s, delay) {
  const due = () => (bridge.sessions.get(s.id) === s && s.hostTasks?.due()) || ''
  const again = () => wake(bridge, s, delay)
  if (!due()) return handed(bridge, s)
  if (!s.turn) {
    // The end of a command is no reason to start a VM the user has stopped.
    if (!(await bridge.reachable(s)) || !due()) return handed(bridge, s)
  }
  const prompt = [{ type: 'text', text: note(due()) }]
  if (s.turn) {
    if (steer(s, { prompt }).outcome !== 'injected') return again()
    s.hostTasks.tell()
    return handed(bridge, s)
  }
  const untell = s.hostTasks.tell()
  const self = { cancelled: false, joined: false }
  s.self = self
  self.done = (async () => {
    tell(bridge, s, 'started')
    handed(bridge, s)
    try {
      const response = await bridge.prompt(s, prompt)
      if (!self.joined) tell(bridge, s, 'ended', { response })
    } catch (error) {
      // The next message brings it instead.
      untell()
      bridge.dropIdle(s)
      const message = error instanceof UserError ? error.message : '后台任务结束后没能接着做'
      if (!self.joined) tell(bridge, s, 'failed', { message })
    } finally {
      delete s.self
    }
  })()
  await self.done
}

/** A message that crossed such a turn follows it. False when it was stopped in the meantime. */
export async function joinSelf(bridge, s) {
  const { self } = s
  if (!self.joined) tell(bridge, s, 'joined')
  self.joined = true
  await self.done
  return !self.cancelled
}
