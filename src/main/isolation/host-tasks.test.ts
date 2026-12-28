import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import {
  clippedOutput,
  directRequest,
  runWindows,
  shellTool,
} from '../../../tools/isolation/direct-ssh.mjs'
import { callLane, hostCall } from '../../../tools/isolation/host-calls.mjs'
import {
  createQueue,
  HostTasks,
  taskArgs,
  trackFolder,
} from '../../../tools/isolation/host-tasks.mjs'
import { boardRequest, publishTasks } from '../../../tools/isolation/task-board.mjs'
import { kiteTasks } from '../../agent-host/acp/kite-tasks'

const onWindows = test.runIf(process.platform === 'win32')
const live = () => new AbortController().signal
const folder = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kite 任务 ')))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  return dir
}
const settle = () => new Promise((done) => setTimeout(done, 0))

type Run = {
  command: string
  dir: string
  signal: AbortSignal
  onOutput?: (chunk: string) => void
}
/** Commands that run until the test ends them. */
function commands() {
  const runs: (Run & { finish: (code: number) => void })[] = []
  const run = (options: Run) =>
    new Promise((resolve) => {
      const finish = (code: number) => resolve({ code, failed: !!code, text: '' })
      options.signal.addEventListener('abort', () => resolve({ failed: true, text: '' }))
      runs.push({ ...options, finish })
    })
  return { runs, run }
}

test('calls run side by side up to the limit, and one lane keeps its order', async () => {
  const enter = createQueue(2)
  const order: string[] = []
  const go = async (name: string, lane: string | null) => {
    const leave = await enter(lane)
    order.push(name)
    return leave
  }
  const a = go('a', 'write')
  const b = go('b', 'write')
  const c = go('c', null)
  const d = go('d', null)
  await settle()
  expect(order).toEqual(['a', 'c'])
  ;(await c)()
  await settle()
  expect(order).toEqual(['a', 'c', 'd'])
  const leave = await a
  leave()
  leave()
  await settle()
  expect(order).toEqual(['a', 'c', 'd', 'b'])
  ;(await b)()
  ;(await d)()
  expect(await enter(null)).toBeTypeOf('function')
})

test('only changes, windows and remote commands wait for their own kind', () => {
  const local = { local: true, surface: false }
  expect(callLane(shellTool, local)).toBeNull()
  expect(callLane('read_host_file', local)).toBeNull()
  expect(callLane('edit_host_file', local)).toBe(callLane('write_host_file', local))
  expect(callLane('exec', { local: false, surface: false })).toBe('remote')
  expect(callLane('computer_click', { local: false, surface: true })).toBe('window')
})

test('a background command reports only new output, is waited for and is announced once', async () => {
  const { runs, run } = commands()
  const tasks = new HostTasks({ run, output: clippedOutput })
  onTestFinished(() => tasks.close())
  const holds = () => true
  expect(tasks.start({ command: 'serve', dir: '.', title: 'serve', holds }).text).toContain('h1')
  runs[0]!.onOutput!('one')
  expect((await tasks.read({ id: 'h1' }, live())).text).toMatch(/运行中[\s\S]*one$/)
  runs[0]!.onOutput!('two')
  const waiting = tasks.read({ id: 'h1', wait: 600 }, live())
  runs[0]!.finish(3)
  const ended = (await waiting).text
  expect(ended).toContain('退出码 3')
  expect(ended).toContain('two')
  expect(ended).not.toContain('one')
  expect(tasks.news()).toBe('')
  tasks.start({ command: 'build', dir: '.', title: 'build', holds })
  runs[1]!.finish(0)
  await settle()
  expect(tasks.news()).toContain('h2')
  expect(tasks.news()).toBe('')
  expect((await tasks.read({}, live())).text.split('\n')).toHaveLength(2)
  expect(await tasks.read({ id: 'h9' }, live())).toMatchObject({ failed: true })
})

test('background commands end when stopped, when the chat stops and when the grant is gone', async () => {
  const { runs, run } = commands()
  const tasks = new HostTasks({ run, output: clippedOutput, check: 5 })
  onTestFinished(() => tasks.close())
  let granted = true
  const start = (holds = () => true) =>
    tasks.start({ command: 'serve', dir: '.', title: 'serve', holds })
  start()
  start(() => granted)
  start()
  expect((await tasks.read({ id: 'h1', stop: true }, live())).text).toContain('已按要求停止')
  expect(runs.map((r) => r.signal.aborted)).toEqual([true, false, false])
  granted = false
  await vi.waitFor(() => expect(runs[1]!.signal.aborted).toBe(true))
  expect(runs[2]!.signal.aborted).toBe(false)
  tasks.close()
  expect(runs[2]!.signal.aborted).toBe(true)
  await settle()
  for (let i = 0; i < 8; i++) expect(start()).not.toHaveProperty('failed')
  expect(start()).toMatchObject({ failed: true })
})

test('following a task needs the host grant and exact arguments', async () => {
  for (const bad of [
    null,
    [],
    { id: '1' },
    { id: 'h1', wait: 0 },
    { id: 'h1', wait: 601 },
    { wait: 5 },
    { stop: true },
    { id: 'h1', path: 'x' },
  ])
    expect(taskArgs(bad)).toBeNull()
  expect(taskArgs({ id: 'h1', wait: 60 })).toEqual({ id: 'h1', wait: 60 })
  const execute = vi.fn(async () => ({ text: 'ok' }))
  const ask = (name: string, args: unknown, windows: boolean) =>
    directRequest(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      async () => true,
      execute,
      { ssh: true, windows },
    )
  expect(await ask('host_task', {}, false)).toHaveProperty('error')
  expect(execute).not.toHaveBeenCalled()
  await ask('host_task', { id: 'h1' }, true)
  expect(execute).toHaveBeenLastCalledWith({ id: 'h1' }, 'host_task')
  await ask(shellTool, { command: 'npm run dev', background: true }, true)
  expect(execute).toHaveBeenLastCalledWith('npm run dev', 'background')
  await ask(shellTool, { command: 'pwd', background: false }, true)
  expect(execute).toHaveBeenLastCalledWith('pwd')
  await ask(shellTool, { command: 'pwd', description: ' 查看\n目录 ' }, true)
  expect(execute).toHaveBeenLastCalledWith('pwd', undefined, '查看 目录')
  expect(await ask(shellTool, { command: 'pwd', description: 1 }, true)).toHaveProperty('error')
  // SSH has no background and keeps its single argument.
  expect(await ask('exec', { command: 'uptime', background: true }, true)).toHaveProperty('error')
})

test('the next command starts where the last one ended, unless that folder is gone', async () => {
  const dir = folder()
  const sub = join(dir, 'sub')
  mkdirSync(sub)
  const starts: string[] = []
  let ends: string | undefined = sub
  const run = async ({ dir: at }: Run) => {
    starts.push(at)
    return { code: 0, text: 'ok', folder: ends ?? at }
  }
  const s: Record<string, unknown> = { dir }
  onTestFinished(() => (s.hostTasks as HostTasks | undefined)?.close())
  const ops = {
    update: () => {},
    monitor: async () => {},
    settle: async () => {},
    holds: () => true,
  }
  const call = () =>
    hostCall(s, { name: shellTool, input: 'pwd', background: false, run, signal: live(), ops })
  expect((await call()).text).toContain(sub)
  ends = undefined
  expect((await call()).text).toBe('ok')
  rmSync(sub, { recursive: true })
  await call()
  expect(starts).toEqual([dir, sub, dir])
})

test('the folder mark is found once and never shown', () => {
  const track = trackFolder(false)
  const mark = /'(@@[0-9a-f-]{36} )'/.exec(track.prefix)![1]
  expect(track.read('out\r\n' + mark + 'C:\\a b\r\n')).toEqual({ text: 'out', folder: 'C:\\a b' })
  expect(track.read('@@other C:\\x')).toEqual({ text: '@@other C:\\x' })
})

onWindows('PowerShell keeps its folder across calls without changing the result', async () => {
  const dir = folder()
  mkdirSync(join(dir, '子 目录'))
  const run = (command: string) =>
    runWindows({ command, dir, signal: live(), validate: async () => {} })
  const moved = await run("'一'; Set-Location '子 目录'; '二'")
  expect(moved.folder).toBe(join(dir, '子 目录'))
  expect(moved.text.trim().split(/\r?\n/)).toEqual(['一', '二'])
  const left = await run("Set-Location '子 目录'; exit 3")
  expect(left).toMatchObject({ code: 3, failed: true, folder: join(dir, '子 目录') })
  const thrown = await run("Set-Location '子 目录'; throw '原因'")
  expect(thrown.failed).toBe(true)
  expect(thrown.text).toContain('原因')
  expect(thrown.text).not.toContain('@@')
  // A registry location is no folder to start the next command in.
  expect((await run("Set-Location 'HKLM:\\'; 'ok'")).folder).toBe(dir)
})

onWindows('a real background command streams output and stops with what it started', async () => {
  const dir = folder()
  const tasks = new HostTasks({ run: runWindows, output: clippedOutput })
  onTestFinished(() => tasks.close())
  const command =
    "node -e \"require('fs').writeFileSync('pid',String(process.pid));console.log('就绪');setInterval(()=>{},1000)\""
  tasks.start({ command, dir, title: 'node', holds: () => true })
  let seen = ''
  await vi.waitFor(async () => {
    seen += (await tasks.read({ id: 'h1' }, live())).text
    expect(seen).toContain('就绪')
  }, 15000)
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'))
  expect((await tasks.read({ id: 'h1', stop: true }, live())).text).toContain('已按要求停止')
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 5000)
})

test('a host call shows its command, output and changes on the card', async () => {
  const dir = folder()
  const s: Record<string, unknown> = { dir }
  const shown: Record<string, unknown>[] = []
  const ops = {
    update: (title: string, more: object) => shown.push({ title, ...more }),
    monitor: async () => {},
    settle: async () => {},
    holds: () => true,
  }
  const call = (name: string, input: unknown) =>
    hostCall(s, {
      name,
      input: input as string,
      background: false,
      run: async () => ({ code: 0, text: 'a ``` b' }),
      signal: live(),
      ops,
    })
  await call(shellTool, 'npm test')
  expect(shown[0]).toMatchObject({ kind: 'execute', rawInput: { command: 'npm test' } })
  expect(JSON.stringify(shown.at(-1))).toContain('````\\na ``` b\\n````')
  await call('write_host_file', { path: 'a.txt', content: '一' })
  expect(shown.at(-1)).toMatchObject({
    kind: 'edit',
    content: [{ type: 'diff', path: join(dir, 'a.txt'), oldText: null, newText: '一' }],
    locations: [{ path: join(dir, 'a.txt'), line: 1 }],
  })
  await call('read_host_file', { path: 'a.txt' })
  expect(shown.at(-1)).toEqual({ title: '读取本机文件 · a.txt', kind: 'read' })
})

test('the board lists host commands, reads all of their output and stops them', async () => {
  const lists: { id: string; status: string }[][] = []
  const stops: (() => void)[] = []
  const run = ({ onOutput, signal }: Run) =>
    new Promise<{ failed: boolean; text: string }>((done) => {
      onOutput!('第一行\n')
      stops.push(() => onOutput!('第二行\n'))
      signal.addEventListener('abort', () => done({ failed: true, text: '' }))
    })
  const s = { id: 's', hostTasks: undefined as HostTasks | undefined }
  const bridge = { emit: (m: { params: { tasks: never[] } }) => lists.push(m.params.tasks) }
  s.hostTasks = new HostTasks({
    run,
    output: clippedOutput,
    changed: () => publishTasks(bridge, s),
  })
  onTestFinished(() => s.hostTasks!.close())
  s.hostTasks.start({ command: 'npm run dev', dir: '.', title: '服务', holds: () => true })
  const effects = kiteTasks({ sessionId: 's', tasks: lists.at(-1) })!.effects
  expect(effects).toMatchObject([
    { tasks: [{ id: 'h1', command: 'npm run dev', status: 'running' }] },
    { kind: 'backgroundRunning', running: true },
  ])
  // What the model read is still there for the user.
  await s.hostTasks.read({ id: 'h1' }, live())
  stops[0]!()
  const ask = (method: string) => boardRequest(bridge, s, '_kite/tasks/' + method, { taskId: 'h1' })
  expect(await ask('output')).toEqual({ output: '第一行\n第二行\n' })
  expect(await ask('stop')).toEqual({ stopped: true })
  expect(lists.at(-1)).toMatchObject([{ status: 'stopped' }])
  await ask('clean')
  expect(lists.at(-1)).toEqual([])
  // The model still hears of it.
  expect(s.hostTasks.news()).toContain('用户已停止')
})

test('a command a reply waits for can go to the background, where it is followed and announced', async () => {
  const { runs, run } = commands()
  const over = vi.fn()
  const lifted = vi.fn()
  const start = (options: Run & { started?: (controls: object) => void }) => {
    options.started?.({ lift: lifted, clean: (text: string) => text.replace('@@', '') })
    return run(options)
  }
  const s = { id: 's', dir: folder(), hostTasks: undefined as HostTasks | undefined }
  const lists: Record<string, unknown[]>[] = []
  const bridge = { emit: (m: { params: never }) => lists.push(m.params) }
  s.hostTasks = new HostTasks({
    run: start as never,
    output: clippedOutput,
    changed: () => publishTasks(bridge, s),
    over,
    shown: 1,
  })
  onTestFinished(() => s.hostTasks!.close())
  let turn = new AbortController()
  const ops = {
    call: 'tool-1',
    update: () => {},
    monitor: async () => {},
    settle: async () => {},
    holds: () => true,
  }
  const call = () =>
    hostCall(s, {
      name: shellTool,
      input: 'build',
      background: false,
      run,
      signal: turn.signal,
      ops,
    })
  const first = call()
  await vi.waitFor(() =>
    expect(lists.at(-1)!.foreground).toMatchObject([{ toolCallId: 'tool-1', kind: 'shell' }]),
  )
  ;(runs[0] as unknown as { tap: (chunk: string) => void }).tap('一@@')
  const move = (toolCallId?: string) =>
    boardRequest(bridge, s, '_kite/tasks/background', { taskId: undefined, toolCallId })
  expect(await move('other')).toEqual({ moved: false })
  expect(await move()).toEqual({ moved: true })
  expect((await first).text).toContain('h1')
  expect(lifted).toHaveBeenCalledOnce()
  expect(lists.at(-1)).toMatchObject({ foreground: [], tasks: [{ id: 'h1', status: 'running' }] })
  // It no longer ends with the reply.
  turn.abort()
  expect(runs[0]!.signal.aborted).toBe(false)
  expect(s.hostTasks.peek('h1')).toBe('一')
  expect(s.hostTasks.due()).toBe('')
  runs[0]!.finish(2)
  await vi.waitFor(() => expect(over).toHaveBeenCalledOnce())
  expect(s.hostTasks.due()).toContain('退出码 2')
  s.hostTasks.tell()
  expect(s.hostTasks.due()).toBe('')
  // One that was not moved still does.
  turn = new AbortController()
  const second = call()
  turn.abort()
  expect(runs[1]!.signal.aborted).toBe(true)
  expect(await second).toMatchObject({ failed: true })
  expect(await move()).toEqual({ moved: false })
})

test('the board keeps a command as running until the chat goes on, apart from those of the VM', async () => {
  const { runs, run } = commands()
  const lists: { id: string; status: string; endedAt: number | null }[][] = []
  const s: Record<string, unknown> = { id: 's', guestTasks: [{ id: 'h1', status: 'completed' }] }
  const bridge = { emit: (m: { params: { tasks: never[] } }) => lists.push(m.params.tasks) }
  const tasks = new HostTasks({
    run: run as never,
    output: clippedOutput,
    changed: () => publishTasks(bridge, s),
    over: () => (s.handing = true),
  })
  s.hostTasks = tasks
  onTestFinished(() => tasks.close())
  tasks.start({ command: 'build', dir: folder(), title: 'build', holds: () => true })
  runs[0]!.finish(0)
  await vi.waitFor(() => expect(s.handing).toBe(true))
  expect(lists.at(-1)).toMatchObject([
    { id: 'h1', status: 'running', endedAt: null, summary: null },
    { id: 'vm:h1' },
  ])
  // A task of the VM that calls itself h1 does not stand in for the command.
  expect(await boardRequest(bridge, s, '_kite/tasks/output', { taskId: 'h1' })).toEqual({
    output: tasks.peek('h1'),
  })
  const untell = tasks.tell()
  expect(tasks.due()).toBe('')
  untell()
  expect(tasks.due()).toContain('h1')
  s.handing = false
  publishTasks(bridge, s)
  expect(lists.at(-1)!.find((row) => row.id === 'h1')).toMatchObject({ status: 'completed' })
})

test('a wait for a command ends as the user sends something', async () => {
  const { run } = commands()
  const tasks = new HostTasks({ run: run as never, output: clippedOutput })
  onTestFinished(() => tasks.close())
  tasks.start({ command: 'build', dir: folder(), title: 'build', holds: () => true })
  const read = tasks.read({ id: 'h1', wait: 600 }, live())
  tasks.hurry()
  expect((await read).text).toContain('运行中')
})

onWindows('a real command goes on past its time limit once it is in the background', async () => {
  const dir = folder()
  let lift = () => {}
  let heard = ''
  const command = "'一'; Start-Sleep -Milliseconds 2500; '二'"
  const running = runWindows({
    ...{ command, dir, signal: live(), validate: async () => {}, limit: 2000 },
    tap: (chunk) => (heard += chunk),
    started: (controls) => (lift = controls.lift),
  })
  await vi.waitFor(() => expect(heard).toContain('一'), 1900)
  lift()
  expect(await running).toMatchObject({ code: 0 })
  expect(heard).toContain('二')
})
