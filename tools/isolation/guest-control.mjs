// Questions to the CLI in the VM while it runs, and what fills its context.
import { randomUUID } from 'node:crypto'
import { check } from './workspaces.mjs'

/** Asks over `write`. The answer is null when the CLI declines, does not know it or is gone. */
export function guestControl(write) {
  const waiting = new Map()
  /** Takes the answer to a question asked here. */
  const take = (msg) => {
    const { request_id, subtype, response } = msg?.type === 'control_response' ? msg.response : {}
    const done = waiting.get(request_id)
    if (!done) return false
    done(subtype === 'success' ? (response ?? {}) : null)
    return true
  }
  return {
    ask(subtype, more = {}, ms = 10_000) {
      return new Promise((resolve) => {
        const request_id = randomUUID()
        const done = (answer) => {
          clearTimeout(timer)
          waiting.delete(request_id)
          resolve(answer)
        }
        const timer = setTimeout(() => done(null), ms)
        timer.unref?.()
        waiting.set(request_id, done)
        write({ type: 'control_request', request_id, request: { subtype, ...more } })
      })
    },
    take,
    /** Takes a line that came after the turn's result. */
    hear(line) {
      try {
        return take(JSON.parse(line))
      } catch {
        return false
      }
    },
    close() {
      for (const done of [...waiting.values()]) done(null)
    },
  }
}

const tokens = (value) => (Number.isFinite(value) && value >= 0 ? value : 0)
const name = (value) => (typeof value === 'string' ? value.slice(0, 300) : '')
const rows = (list, read) => (Array.isArray(list) ? list.slice(0, 300).map(read) : [])

/** What `get_context_usage` answered, without the picture the terminal draws of it. */
export function contextOf(answer) {
  const size = answer?.rawMaxTokens ?? answer?.maxTokens
  if (!Array.isArray(answer?.categories) || !tokens(size)) return null
  return {
    categories: rows(answer.categories, (c) => ({
      name: name(c?.name),
      tokens: tokens(c?.tokens),
      ...(c?.isDeferred === true ? { isDeferred: true } : {}),
    })),
    totalTokens: tokens(answer.totalTokens),
    maxTokens: size,
    ...(typeof answer.model === 'string' ? { model: name(answer.model) } : {}),
    memoryFiles: rows(answer.memoryFiles, (f) => ({
      path: name(f?.path),
      tokens: tokens(f?.tokens),
    })),
    mcpTools: rows(answer.mcpTools, (t) => ({
      name: name(t?.name),
      serverName: name(t?.serverName),
      tokens: tokens(t?.tokens),
      isLoaded: t?.isLoaded !== false,
    })),
    agents: rows(answer.agents, (a) => ({
      agentType: name(a?.agentType),
      source: name(a?.source),
      tokens: tokens(a?.tokens),
    })),
    skills: {
      skillFrontmatter: rows(answer.skills?.skillFrontmatter, (k) => ({
        name: name(k?.name),
        source: name(k?.source),
        tokens: tokens(k?.tokens),
      })),
    },
  }
}

/** Reads what fills the context, which a chat keeps for when its CLI no longer runs. */
export async function readContext(s, guest, ms) {
  const context = contextOf(await guest.ask('get_context_usage', { detail: 'summary' }, ms))
  if (context) s.breakdown = context
}

export async function contextRequest(s) {
  if (s?.turn && s.guest) await readContext(s, s.guest, 5000)
  return { context: s?.breakdown ?? null }
}

/** Stops or reads background work of the VM, for as long as its CLI runs. */
export async function guestTask(s, taskId, stop) {
  const answer = await s.guest?.ask(stop ? 'stop_task' : 'get_task_output', { task_id: taskId })
  check(answer, stop ? '这个任务已经结束，或虚拟机没有响应。' : '虚拟机已不再保留这个任务的输出。')
  if (stop) return { stopped: true }
  return {
    output: typeof answer.output === 'string' ? answer.output : '',
    truncated: answer.truncated === true,
  }
}
