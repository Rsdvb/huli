// Background work as Kite's board shows it: what the VM reported, and commands on this computer.
// The board stops and reads both.
import { guestTask } from './guest-control.mjs'

const running = (row) => row.status === 'running'
// The VM names its own tasks, so none of them may pass for a command on this computer.
const VM = 'vm:'

export function publishTasks(bridge, s) {
  const guest = (s.guestTasks ?? []).map((row) => ({ ...row, id: VM + row.id }))
  const tasks = [...guest, ...(s.hostTasks?.rows(s.handing) ?? [])]
  // Running ones first, since the board takes only so many.
  tasks.sort((a, b) => running(b) - running(a))
  // Commands a reply waits for, which can still go to the background.
  const more = s.hostTasks ? { foreground: s.hostTasks.held() } : {}
  bridge.emit({ method: '_kite/tasks', params: { sessionId: s.id, tasks, ...more } })
}

export async function boardRequest(bridge, s, method, params) {
  const { taskId, toolCallId } = params
  const id = String(taskId ?? '')
  const stop = method === '_kite/tasks/stop'
  if ((stop || method === '_kite/tasks/output') && id.startsWith(VM))
    return guestTask(s, id.slice(VM.length), stop)
  if (stop) return { stopped: (await s.hostTasks?.stop(id)) === true }
  if (method === '_kite/tasks/output') return { output: s.hostTasks?.peek(id) ?? '' }
  if (method === '_kite/tasks/clean') {
    s.guestTasks = (s.guestTasks ?? []).filter(running)
    s.hostTasks?.clean()
    publishTasks(bridge, s)
    return {}
  }
  // A command of the VM would end with this reply, so only those of this computer can go there.
  return { moved: s.hostTasks?.move(toolCallId) === true }
}
