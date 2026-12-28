// Host work that outlives one call, and how much of it runs at once.
import { randomUUID } from 'node:crypto'

const RUNNING = 8
const KEPT = 20
// As long as a timer can wait. A task ends by itself, on request, or with its chat.
const LONGEST = 2 ** 31 - 1
const CHECK_MS = 3000
// A command that ends sooner is not worth a button.
const SHOWN_MS = 2000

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
  #held = new Set()
  #waits = new Set()
  /**
   * `changed` hears of every start and end, for the list the user sees, and `over` of a command
   * that ended by itself.
   */
  constructor({
    run,
    output,
    changed = () => {},
    over = () => {},
    check = CHECK_MS,
    longest = LONGEST,
    shown = SHOWN_MS,
  }) {
    Object.assign(this, { run, output, changed, over, check, longest, shown })
  }
  get #live() {
    return [...this.#tasks.values()].filter((t) => !t.ended)
  }
  #task(about) {
    return { ...about, since: Date.now(), fresh: this.output(), shown: this.output() }
  }
  /** Lists a command among the background ones, new or already running. */
  #keep(task) {
    task.id = 'h' + ++this.#count
    this.#tasks.set(task.id, task)
    for (const old of this.#tasks.values())
      if (this.#tasks.size > KEPT && old.ended) this.#tasks.delete(old.id)
    this.#timer ??= setInterval(() => this.#verify(), this.check)
    this.changed()
  }
  #finished(task, { failed, code } = { failed: true }) {
    task.failed = !!failed
    task.code = code
    task.ended = Date.now()
    if (!task.id) return
    if (!this.#live.length) this.#timer = clearInterval(this.#timer)
    if (!task.reason) this.over()
    this.changed()
  }
  /** `holds` says whether the owner still allows this. It is asked for as long as it runs. */
  start({ command, dir, title, holds, ...how }) {
    if (this.#live.length >= RUNNING)
      return {
        failed: true,
        text: '已有 ' + RUNNING + ' 个后台任务在运行。请先等待或停止其中一个。',
      }
    const abort = new AbortController()
    const task = this.#task({ title, command, holds, abort })
    task.done = (async () => {
      let result
      try {
        result = await this.run({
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
      } catch {
        // It could not start, or the owner no longer allows it.
      }
      this.#finished(task, result)
    })()
    this.#keep(task)
    return { text: '后台任务 ' + task.id + ' 已启动。用 host_task 查看输出、等待结束或停止。' }
  }
  /**
   * Runs a command the reply waits for. The user can still send it to the background, and the
   * reply then goes on without it. `call` is the tool call that asked for it.
   */
  async attend({ call, command, dir, title, holds, signal, validate, ...how }) {
    const abort = new AbortController()
    const task = this.#task({ title, command, holds, abort })
    const stop = () => abort.abort()
    if (signal.aborted) stop()
    signal.addEventListener('abort', stop, { once: true })
    let leave
    const left = new Promise((done) => (leave = done))
    const held = {
      call,
      task,
      move: () => {
        if (task.id || task.ended || !task.lift || this.#live.length >= RUNNING) return false
        signal.removeEventListener('abort', stop)
        task.lift()
        this.#held.delete(held)
        this.#keep(task)
        leave()
        return true
      },
    }
    const running = this.run({
      ...how,
      command,
      dir,
      signal: abort.signal,
      validate,
      tap: (chunk) => {
        task.fresh.add(chunk)
        task.shown.add(chunk)
      },
      started: (controls) => Object.assign(task, controls),
    })
    task.done = running.then(
      (result) => this.#finished(task, result),
      () => this.#finished(task),
    )
    const show = setTimeout(() => {
      this.#held.add(held)
      this.changed()
    }, this.shown)
    try {
      const output = await Promise.race([running, left])
      if (output) return output
      return {
        moved: true,
        text:
          '这条命令已转到后台，仍在运行，编号 ' +
          task.id +
          '。先做别的事，需要时用 host_task 查看输出、等待结束或停止。',
      }
    } finally {
      clearTimeout(show)
      signal.removeEventListener('abort', stop)
      if (this.#held.delete(held)) this.changed()
    }
  }
  /** The commands replies wait for, as Kite's board takes them. */
  held() {
    return [...this.#held]
      .filter(({ call, task }) => call && task.lift)
      .map(({ call, task }) => ({
        toolCallId: call,
        taskId: call,
        kind: 'shell',
        title: task.title,
        startedAt: task.since,
      }))
  }
  /** Sends the command of one call to the background, or all of them. */
  move(call) {
    const chosen = [...this.#held].filter((held) => call === undefined || held.call === call)
    return chosen.map((held) => held.move()).includes(true)
  }
  /** Ends the waits for a command, so the model reads what the user just sent. */
  hurry() {
    for (const done of this.#waits) done()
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
          this.#waits.add(done)
          signal.addEventListener('abort', done, { once: true })
        }),
      ])
      clearTimeout(timer)
      this.#waits.delete(stopWaiting)
      signal.removeEventListener('abort', stopWaiting)
      signal.throwIfAborted()
    }
    const text = this.#text(task.fresh, task)
    task.fresh = this.output()
    if (task.ended) task.told = true
    return { text: id + ' · ' + this.#state(task) + '\n' + (text || '没有新的输出。') }
  }
  /** Without the line that says in which folder a command ended. */
  #text(output, task) {
    return task.clean ? task.clean(output.text()) : output.text()
  }
  get #untold() {
    return [...this.#tasks.values()].filter((t) => t.ended && !t.told)
  }
  /** Takes them as heard. The answer takes that back, for a message that did not arrive. */
  tell() {
    const told = this.#untold
    for (const task of told) task.told = true
    return () => {
      for (const task of told) task.told = false
    }
  }
  /** Tasks that ended since the model last heard of them, for the end of another reply. */
  news() {
    const lines = this.#untold.map((t) => '[后台任务 ' + t.id + ' ' + this.#state(t) + ']')
    this.tell()
    return lines.join('\n')
  }
  /** What the model has yet to hear, once a command ended that nobody stopped. */
  due() {
    const ended = this.#untold
    if (ended.every((t) => t.reason)) return ''
    return ended.map((t) => t.id + ' · ' + this.#state(t) + ' · ' + t.title).join('\n')
  }
  /**
   * The tasks as Kite's board takes them. While the chat is about to go on with one that ended,
   * `handing`, that one still counts as running, or the chat would seem done in between.
   */
  rows(handing = false) {
    const over = (t) => t.ended && !(handing && !t.told && !t.reason)
    const shown = [...this.#tasks.values()].filter((t) => !t.cleared)
    return shown.map((t) => ({
      id: t.id,
      kind: 'shell',
      title: t.title,
      command: t.command,
      startedAt: t.since,
      endedAt: over(t) ? t.ended : null,
      status: !over(t) ? 'running' : t.reason ? 'stopped' : t.failed ? 'failed' : 'completed',
      summary: over(t) ? this.#state(t) : null,
    }))
  }
  /** All of the output so far, apart from what the model already read. */
  peek(id) {
    const task = this.#tasks.get(id)
    return task && this.#text(task.shown, task)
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
