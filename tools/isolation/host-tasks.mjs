// Host work that outlives one call, and how much of it runs at once.
import { randomUUID } from 'node:crypto'

const RUNNING = 8
const KEPT = 20
// As long as a timer can wait. A task ends by itself, on request, or with its chat.
const LONGEST = 2 ** 31 - 1
const CHECK_MS = 3000

export const taskSchema = {
  name: 'host_task',
  description:
    'Follow background commands on this computer. Without id, lists them. With id, returns the output since the last read and whether it ended. Use wait to wait up to that many seconds for it to end, instead of polling. stop ends it with the programs it started.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 1, maxLength: 12, description: 'Such as h1.' },
      wait: { type: 'integer', minimum: 1, maximum: 600 },
      stop: { type: 'boolean' },
    },
    required: [],
    additionalProperties: false,
  },
}
/** @param {unknown} args */
export function taskArgs(args = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  const { id, wait, stop, ...rest } = args
  if (
    Object.keys(rest).length ||
    (id !== undefined && !(typeof id === 'string' && /^h\d{1,9}$/.test(id))) ||
    (wait !== undefined && !(Number.isInteger(wait) && wait >= 1 && wait <= 600)) ||
    (stop !== undefined && typeof stop !== 'boolean') ||
    (id === undefined && (wait !== undefined || stop !== undefined))
  )
    return null
  return args
}

/**
 * Calls run side by side, up to `most`. Calls in the same lane follow one another, so two edits
 * or two clicks never overlap. The promise gives the function that lets the next one in.
 */
export function createQueue(most = RUNNING) {
  const lanes = new Map()
  const waiting = []
  let running = 0
  return async (lane) => {
    let leave
    if (lane) {
      const before = lanes.get(lane)
      lanes.set(lane, new Promise((done) => (leave = done)))
      if (before) await before
    }
    if (running < most) running++
    else await new Promise((done) => waiting.push(done))
    let left = false
    return () => {
      if (left) return
      left = true
      // A waiting call takes over the place, so the count stays.
      if (waiting.length) waiting.shift()()
      else running--
      leave?.()
    }
  }
}

const seconds = (ms) =>
  ms < 60_000 ? Math.round(ms / 1000) + ' 秒' : Math.floor(ms / 60_000) + ' 分钟'

/** The background commands of one chat. They end with it, on Stop, or when the grant is gone. */
export class HostTasks {
  #tasks = new Map()
  #count = 0
  #timer
  /** `changed` hears of every start and end, for the list the user sees. */
  constructor({ run, output, changed = () => {}, check = CHECK_MS, longest = LONGEST }) {
    Object.assign(this, { run, output, changed, check, longest })
  }
  get #live() {
    return [...this.#tasks.values()].filter((t) => !t.ended)
  }
  /** `holds` says whether the owner still allows this. It is asked for as long as it runs. */
  start({ command, dir, title, holds, ...how }) {
    if (this.#live.length >= RUNNING)
      return {
        failed: true,
        text: '已有 ' + RUNNING + ' 个后台任务在运行。请先等待或停止其中一个。',
      }
    const id = 'h' + ++this.#count
    const abort = new AbortController()
    const task = { id, title, command, holds, abort, since: Date.now() }
    Object.assign(task, { fresh: this.output(), shown: this.output() })
    this.#tasks.set(id, task)
    for (const old of this.#tasks.values())
      if (this.#tasks.size > KEPT && old.ended) this.#tasks.delete(old.id)
    task.done = (async () => {
      try {
        const result = await this.run({
          ...how,
          command,
          dir,
          signal: abort.signal,
          validate: async () => {
            if (!holds()) throw Error()
          },
          limit: this.longest,
          onOutput: (chunk) => {
            task.fresh.add(chunk)
            task.shown.add(chunk)
          },
        })
        task.failed = !!result.failed
        task.code = result.code
      } catch {
        task.failed = true
      }
      task.ended = Date.now()
      if (!this.#live.length) this.#timer = clearInterval(this.#timer)
      this.changed()
    })()
    this.#timer ??= setInterval(() => this.#verify(), this.check)
    this.changed()
    return { text: '后台任务 ' + id + ' 已启动。用 host_task 查看输出、等待结束或停止。' }
  }
  #verify() {
    for (const task of this.#live)
      if (!task.holds()) this.#end(task, '本机授权已撤销或改变，已停止')
  }
  #end(task, reason) {
    if (task.ended || task.reason) return
    task.reason = reason
    task.abort.abort()
  }
  #state(task) {
    if (!task.ended) return '运行中，已 ' + seconds(Date.now() - task.since)
    const how =
      task.reason ??
      (Number.isInteger(task.code)
        ? '已结束，退出码 ' + task.code
        : task.failed
          ? '已中断'
          : '已结束')
    return how + '，用时 ' + seconds(task.ended - task.since)
  }
  /** @param {{ id?: string, wait?: number, stop?: boolean }} args @param {AbortSignal} signal */
  async read({ id, wait, stop }, signal) {
    if (!id)
      return {
        text:
          [...this.#tasks.values()]
            .map((t) => t.id + ' · ' + this.#state(t) + ' · ' + t.title)
            .join('\n') || '没有后台任务。',
      }
    const task = this.#tasks.get(id)
    if (!task) return { failed: true, text: '没有这个后台任务。' }
    if (stop) {
      this.#end(task, '已按要求停止')
      await task.done
    } else if (wait && !task.ended) {
      let timer, stopWaiting
      await Promise.race([
        task.done,
        new Promise((done) => {
          timer = setTimeout(done, wait * 1000)
          stopWaiting = done
          signal.addEventListener('abort', done, { once: true })
        }),
      ])
      clearTimeout(timer)
      signal.removeEventListener('abort', stopWaiting)
      signal.throwIfAborted()
    }
    const text = task.fresh.text()
    task.fresh = this.output()
    if (task.ended) task.told = true
    return { text: id + ' · ' + this.#state(task) + '\n' + (text || '没有新的输出。') }
  }
  /** Tasks that ended since the model last heard of them, for the end of another reply. */
  news() {
    const ended = [...this.#tasks.values()].filter((t) => t.ended && !t.told)
    for (const task of ended) task.told = true
    return ended.map((t) => '[后台任务 ' + t.id + ' ' + this.#state(t) + ']').join('\n')
  }
  /** The tasks as Kite's board takes them. */
  rows() {
    const shown = [...this.#tasks.values()].filter((t) => !t.cleared)
    return shown.map((t) => ({
      id: t.id,
      kind: 'shell',
      title: t.title,
      command: t.command,
      startedAt: t.since,
      endedAt: t.ended ?? null,
      status: !t.ended ? 'running' : t.reason ? 'stopped' : t.failed ? 'failed' : 'completed',
      summary: t.ended ? this.#state(t) : null,
    }))
  }
  /** All of the output so far, apart from what the model already read. */
  peek(id) {
    return this.#tasks.get(id)?.shown.text()
  }
  async stop(id) {
    const task = this.#tasks.get(id)
    if (!task) return false
    this.#end(task, '用户已停止')
    await task.done
    return true
  }
  /** Takes the ended ones off the board. The model may still have to hear of them. */
  clean() {
    for (const task of this.#tasks.values()) task.cleared = !!task.ended
    this.changed()
  }
  close(reason = '对话已停止') {
    for (const task of this.#live) this.#end(task, reason)
  }
}

/**
 * Lets a script say where it ended, the way a terminal keeps its folder. The mark is random, so
 * output cannot pose as one. It does not change the exit code.
 */
export function trackFolder(mac = process.platform === 'darwin', bash = false) {
  const mark = '@@' + randomUUID() + ' '
  return {
    prefix: bash
      ? 'trap \'printf "\\n%s%s\\n" "' + mark + '" "$(cygpath -w "$PWD")"\' EXIT\n'
      : mac
        ? 'trap \'print -r -- "' + mark + '$PWD"\' EXIT\n'
        : '$null=Register-EngineEvent PowerShell.Exiting -SupportEvent -Action {[Console]::Out.WriteLine(' +
          "[Environment]::NewLine+'" +
          mark +
          "'+(Get-Location -PSProvider FileSystem).ProviderPath)}; ",
    read(text) {
      const at = text.lastIndexOf(mark)
      if (at < 0) return { text }
      const end = text.indexOf('\n', at)
      const folder = text.slice(at + mark.length, end < 0 ? undefined : end).replace(/\r$/, '')
      const before = text.slice(0, at).replace(/\r?\n$/, '')
      return { text: before + (end < 0 ? '' : text.slice(end + 1)), folder }
    },
  }
}
