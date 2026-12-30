// The guest's task list lives across prompts in this session only. Never use a
// child agent's list as the main plan, or treat an attempted change as success.
export const planInstruction =
  ' For work of several steps, keep a short plan in your built-in task tools (TaskCreate and TaskUpdate, or TodoWrite). Kite shows it to the user as live progress on the phone and the computer. If those tools are deferred, load them with ToolSearch first. Use the user’s language. Mark the current step in progress before you start it and completed as soon as it is done. When you go on with an existing task list, read it with TaskList first.'

// Newer versions of Claude Code leave these tools out unless asked, and then there is no plan.
export const planSettings = { env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' } }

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
/**
 * The title of a call that is none of Kite's own. Kite tells its own tools by the title and shows
 * no row for some, so the words of the model must not pass for one of them.
 */
export const plainTitle = (title) => title.replace(/^(?:mcp__kettu__)+/i, '') || '工具调用'
const SHOWN = 20_000
/** Output as it is, whatever characters it holds. The card needs less of it than the model. */
export function fenced(text) {
  const body =
    text.length > SHOWN ? text.slice(0, SHOWN / 2) + '\n…\n' + text.slice(-SHOWN / 2) : text
  const fence = '`'.repeat(Math.max(2, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length)) + 1)
  return fence + '\n' + body.replace(/\n$/, '') + '\n' + fence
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

/** `turn` is any object of the running turn's own. */
export function planResult(session, name, input, block, result, publish, turn) {
  const before = sessions.get(session)
  const previous = before?.choice === session.choice ? before : undefined
  const tasks = previous?.tasks ?? new Map()
  // Finished lists of earlier turns, which the CLI still counts among its tasks.
  const past = previous?.past ?? new Set()
  let changed = previous?.changed
  if (name === 'TodoWrite') {
    if (!Array.isArray(input?.todos)) return
    const entries = input.todos
      .slice(0, maxItems)
      .map((t) => step(label(t?.content), t?.status))
      .filter((t) => t.content)
    if (!entries.length && input.todos.length) return
    tasks.clear()
    sessions.set(session, { choice: session.choice, tasks, past, changed: turn })
    publish({ sessionUpdate: 'plan', entries })
    return
  }
  if (name === 'TaskCreate' || name === 'TaskGet') {
    const task = result?.task
    const text = Array.isArray(block.content) ? block.content[0]?.text : block.content
    const id = taskId(task?.id) || (name === 'TaskCreate' && /#(\d+)/.exec(label(text))?.[1])
    const subject = label(task?.subject) || label(input?.subject)
    if (!id || !subject) return
    // New work after a finished list starts a list of its own.
    if (
      name === 'TaskCreate' &&
      changed !== turn &&
      [...tasks.values()].every((t) => t.status === 'completed')
    ) {
      for (const old of tasks.keys()) past.add(old)
      tasks.clear()
    }
    if (tasks.size >= maxItems && !tasks.has(id)) return
    if (name === 'TaskCreate') changed = turn
    past.delete(id)
    tasks.set(id, step(subject, task?.status))
  } else if (name === 'TaskUpdate') {
    const id = taskId(input?.taskId)
    if (!id) return
    changed = turn
    past.delete(id)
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
      if (past.has(id) && task.status === 'completed') continue
      fresh.set(id, step(subject, task.status))
    }
    tasks.clear()
    for (const [id, item] of fresh) tasks.set(id, item)
  } else return
  sessions.set(session, { choice: session.choice, tasks, past, changed })
  publish({ sessionUpdate: 'plan', entries: [...tasks.values()] })
}

const agentTasks = new Set(['local_agent', 'local_workflow', 'workflow'])

// Publish real CLI background tasks over Kite's task notification. The CLI stops them and gives
// their output for as long as it runs, which is until the turn ends.
export function backgroundTasks(report) {
  const rows = new Map()
  // The subagents and workflows among them, once the CLI has listed what runs.
  let agents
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
      outputReadable: old?.outputReadable ?? (kind === 'shell' || kind === 'monitor'),
    })
    return id
  }
  return {
    observe(msg) {
      if (msg.type !== 'system' || msg.parent_tool_use_id) return
      if (msg.subtype === 'background_tasks_changed' && Array.isArray(msg.tasks)) {
        agents = msg.tasks.filter((t) => agentTasks.has(t?.task_type ?? t?.type)).length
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
    /** How many subagents and workflows run, or undefined from a CLI that does not list them. */
    get agents() {
      return agents
    },
    close() {
      // A closed stream cannot tell us the outcome. Drop running indicators
      // rather than pinning this session forever or inventing a completion.
      let changed = false
      for (const [id, row] of rows) {
        if (row.status !== 'running' && !row.outputReadable) continue
        changed = true
        if (row.status === 'running') rows.delete(id)
        else rows.set(id, { ...row, outputReadable: false })
      }
      if (changed) send()
    },
  }
}
