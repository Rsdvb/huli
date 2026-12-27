// Background work as Kite's board shows it: what the VM reported, and commands on this computer,
// which the board can also stop and read.

const running = (row) => row.status === 'running'

export function publishTasks(bridge, s) {
  const tasks = [...(s.guestTasks ?? []), ...(s.hostTasks?.rows() ?? [])]
  // Running ones first, since the board takes only so many.
  tasks.sort((a, b) => running(b) - running(a))
  bridge.emit({ method: '_kite/tasks', params: { sessionId: s.id, tasks } })
}

export async function boardRequest(bridge, s, method, { taskId }) {
  const id = String(taskId ?? '')
  if (method === '_kite/tasks/stop') return { stopped: (await s.hostTasks?.stop(id)) === true }
  if (method === '_kite/tasks/output') return { output: s.hostTasks?.peek(id) ?? '' }
  if (method === '_kite/tasks/clean') {
    s.guestTasks = (s.guestTasks ?? []).filter(running)
    s.hostTasks?.clean()
    publishTasks(bridge, s)
    return {}
  }
  // The VM's CLI decides itself what runs in the background.
  return { moved: false }
}
