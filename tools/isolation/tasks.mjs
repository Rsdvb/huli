// The guest's task list lives across prompts in this session only. Never use a
// child agent's list as the main plan, or treat an attempted change as success.
export const planInstruction =
  ' For multi-step work, keep a short user-visible plan in your built-in task tools (TaskCreate and TaskUpdate, or TodoWrite) when available. Use the user’s language. Mark the current step in progress and update steps as you finish them. When resuming an existing task list, read it first.'

const sessions = new WeakMap()
const planTools = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TodoWrite'])
const statuses = new Set(['pending', 'in_progress', 'completed'])
const maxItems = 100
export const isPlanTool = (name) => planTools.has(name)

export function label(value, max = 300) {
  if (typeof value !== 'string') return ''
  const text = value
    .slice(0, max + 1)
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}
function taskId(id) {
  return (
    (typeof id === 'string' && id.length <= 256 && id.trim()) ||
    (Number.isSafeInteger(id) ? String(id) : '')
  )
}
function step(content, status) {
  return { content, status: statuses.has(status) ? status : 'pending', priority: 'medium' }
}

export function planResult(session, name, input, block, result, publish) {
  const previous = sessions.get(session)
  const tasks = previous?.choice === session.choice ? (previous?.tasks ?? new Map()) : new Map()
  if (name === 'TodoWrite') {
    if (!Array.isArray(input?.todos)) return
    const entries = input.todos
      .slice(0, maxItems)
      .map((t) => step(label(t?.content), t?.status))
      .filter((t) => t.content)
    if (!entries.length && input.todos.length) return
    tasks.clear()
    sessions.set(session, { choice: session.choice, tasks })
    publish({ sessionUpdate: 'plan', entries })
    return
  }
  if (name === 'TaskCreate' || name === 'TaskGet') {
    const task = result?.task
    const text = Array.isArray(block.content) ? block.content[0]?.text : block.content
    const id = taskId(task?.id) || (name === 'TaskCreate' && /#(\d+)/.exec(label(text))?.[1])
    const subject = label(task?.subject) || label(input?.subject)
    if (!id || !subject || (tasks.size >= maxItems && !tasks.has(id))) return
    tasks.set(id, step(subject, task?.status))
  } else if (name === 'TaskUpdate') {
    const id = taskId(input?.taskId)
    if (!id) return
    const old = tasks.get(id)
    if (input.status === 'deleted') {
      if (!tasks.delete(id)) return
    } else {
      const subject = label(input.subject) || old?.content
      if (!subject || (!old && tasks.size >= maxItems)) return
      tasks.set(id, step(subject, statuses.has(input.status) ? input.status : old?.status))
    }
  } else if (name === 'TaskList') {
    if (!Array.isArray(result?.tasks)) return
    const fresh = new Map()
    for (const task of result.tasks.slice(0, maxItems)) {
      const id = taskId(task?.id)
      const subject = label(task?.subject)
      if (!id || !subject) return
      fresh.set(id, step(subject, task.status))
    }
    tasks.clear()
    for (const [id, item] of fresh) tasks.set(id, item)
  } else return
  sessions.set(session, { choice: session.choice, tasks })
  publish({ sessionUpdate: 'plan', entries: [...tasks.values()] })
}

// Publish real CLI background tasks over Kite's existing read-only notification.
// The isolated CLI cannot service host task control requests or tail guest files.
export function backgroundTasks(report) {
  const rows = new Map()
  const send = () => report([...rows.values()])
  const upsert = (msg, listed) => {
    const id = taskId(msg?.task_id)
    if (
      !id ||
      msg.ambient ||
      msg.skip_transcript ||
      (!listed &&
        msg.is_backgrounded !== true &&
        (msg.is_backgrounded === false || msg.task_type === 'local_agent' || msg.subagent_type))
    )
      return
    const old = rows.get(id)
    if (old && old.status !== 'running') return
    if (!old && rows.size >= 50) {
      const ended = [...rows.values()].find((row) => row.status !== 'running')
      if (!ended) return
      rows.delete(ended.id)
    }
    const type = msg.task_type ?? msg.type
    const kind =
      type === 'local_bash' || type === 'shell'
        ? 'shell'
        : type === 'monitor'
          ? 'monitor'
          : type === 'workflow'
            ? 'workflow'
            : 'other'
    rows.set(id, {
      id,
      kind: old?.kind ?? kind,
      title: label(msg.description) || label(msg.title) || old?.title || '隔离环境后台任务',
      startedAt: old?.startedAt ?? Date.now(),
      endedAt: null,
      status: 'running',
      summary: null,
      ...(old?.progress ? { progress: old.progress } : {}),
      stopCapability: 'none',
      outputReadable: false,
    })
    return id
  }
  return {
    observe(msg) {
      if (msg.type !== 'system' || msg.parent_tool_use_id) return
      if (msg.subtype === 'background_tasks_changed' && Array.isArray(msg.tasks)) {
        const live = new Set(msg.tasks.map((t) => upsert(t, true)).filter(Boolean))
        for (const [id, row] of rows) if (row.status === 'running' && !live.has(id)) rows.delete(id)
        send()
        return
      }
      const id = taskId(msg.task_id)
      if (!id) return
      if (msg.subtype === 'task_started') {
        if (upsert(msg, false)) send()
        return
      }
      const row = rows.get(id)
      if (!row || row.status !== 'running') return
      const progress = label(msg.summary)
      if (msg.subtype === 'task_progress' && progress && progress !== row.progress) {
        rows.set(id, { ...row, progress })
        send()
      }
      if (msg.subtype === 'task_notification' || msg.subtype === 'task_updated') {
        const state = msg.subtype === 'task_notification' ? msg.status : msg.patch?.status
        const status = state === 'killed' ? 'stopped' : state
        if (!['completed', 'failed', 'stopped'].includes(status)) return
        rows.set(id, { ...row, status, summary: progress || null, endedAt: Date.now() })
        send()
      }
    },
    close() {
      // A closed stream cannot tell us the outcome. Drop running indicators
      // rather than pinning this session forever or inventing a completion.
      let changed = false
      for (const [id, row] of rows)
        if (row.status === 'running') {
          rows.delete(id)
          changed = true
        }
      if (changed) send()
    },
  }
}
