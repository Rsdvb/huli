import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Bridge, choices } from '../../../tools/isolation/adapter.mjs'
import { Rooms } from '../../../tools/isolation/rooms.mjs'
import { wake } from '../../../tools/isolation/self-turn.mjs'

type Run = { cwd: string; text: string; answer: () => void; finish: () => void }

/** A VM that shares the folder a CLI starts in, as the engine does, once the CLI speaks. */
function vm(full = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite 多开 ')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  const base = join(root, 'Kite-Isolation')
  const dir = join(base, 'clones', 'd86acf3dc6')
  const home = join(root, 'home')
  const profile = join(base, 'config.json')
  for (const folder of [dir, home]) mkdirSync(folder, { recursive: true })
  const project = (name: string) => {
    mkdirSync(join(root, name), { recursive: true })
    return join(root, name)
  }
  const save = (name: string, data: unknown) =>
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data))
  save('config', {})
  save('clone', { id: 'd86acf3dc6', name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })
  const shares = new Set<string>()
  const runs: Run[] = []
  const titles: string[] = []
  const removed: string[] = []
  const labels: (string | undefined)[] = []
  const notices: string[] = []
  const vmState = { asleep: '', unlocks: true, starts: 0 }
  const state = { answer: true, open: '' }
  const options = {
    cli: join(dir, 'config.json'),
    profile,
    runtime: join(base, 'acp'),
    workspaceHome: home,
    collection: root,
    hostAvailable: true,
    discover: (async () => null) as never,
    authorize: async () => ({
      ...{
        vm: false,
        ssh: false,
        windows: full,
        browser: full,
        apps: full ? '*' : null,
        strict: false,
      },
      ...{ ticket: undefined, target: '-' },
    }),
    send: (msg: { method?: string; id?: string; params?: { toolCall?: { title: string } } }) => {
      const update = (msg.params as { update?: { sessionUpdate: string; title: string } })?.update
      if (update?.sessionUpdate === 'notice') notices.push(update.title)
      if (msg.method !== 'session/request_permission') return
      titles.push(msg.params!.toolCall!.title)
      if (!state.answer) return
      const result = { outcome: { outcome: 'selected', optionId: 'allow' } }
      void bridge.receive({ jsonrpc: '2.0', id: msg.id, result })
    },
    call: async (_cli: string, _profile: string, action: string, data?: { workspace: string }) => {
      if (action === 'project.remove') {
        expect(runs.some((run) => run.cwd === data!.workspace)).toBe(false)
        if (state.open === data!.workspace) throw Error('in use')
        shares.delete(data!.workspace)
        removed.push(data!.workspace)
      }
      const until = new Date(Date.now() + 60_000).toISOString()
      if (vmState.asleep === 'offline') throw Error('no service')
      if (vmState.asleep) return { account_locked: true, ready: true, vm_running: true }
      return {
        ...{ ready: true, vm_running: true, network_open: true, projects: [...shares] },
        safety: { gate: { mode: 'open', policy_verified: true, until } },
      }
    },
    power: async () => {
      vmState.starts++
      if (vmState.unlocks) vmState.asleep = ''
      return vmState.unlocks
    },
    start: ((
      _exe: string,
      _args: string[],
      { cwd, env }: { cwd: string; env: Record<string, string> },
    ) => {
      labels.push(env.CAGE_CLIENT_LABEL)
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        exitCode: null,
        kill: () => {
          end()
          queueMicrotask(() => proc.emit('close', 1))
        },
      })
      const send = (data: object) => proc.stdout.write(JSON.stringify(data) + '\n')
      const run: Run = {
        cwd,
        text: '',
        answer: () => {
          shares.add(cwd)
          send({ type: 'system', subtype: 'init' })
        },
        finish: () => {
          end()
          send({ type: 'result', subtype: 'success', result: '好' })
          queueMicrotask(() => proc.emit('close', 0))
        },
      }
      const end = () => void (runs.includes(run) && runs.splice(runs.indexOf(run), 1))
      proc.stdin.on('data', (chunk) => {
        for (const line of String(chunk).trim().split('\n')) {
          const msg = JSON.parse(line)
          if (msg.request?.subtype === 'initialize' && msg.request.sdkMcpServers.length) {
            shares.add(cwd)
            const response = { request_id: msg.request_id, subtype: 'success' }
            send({ type: 'control_response', response })
          }
          if (msg.type !== 'user') continue
          run.text = msg.message.content.at(-1).text
          runs.push(run)
        }
      })
      return proc
    }) as never,
  }
  let bridge = new Bridge(options)
  onTestFinished(() => bridge.close())
  /** Kite opened anew, with nothing in memory. */
  const again = () => {
    const before = bridge
    bridge = new Bridge(options)
    return before
  }
  const say = (sessionId: string, text: string, _meta?: object) =>
    bridge.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }], _meta })
  const open = async (cwd: string) => {
    const { sessionId } = await bridge.request('session/new', { cwd })
    const value = choices(profile)[0].value
    const configId = 'cage-environment'
    await bridge.request('session/set_config_option', { sessionId, configId, value })
    if (full) await say(sessionId, '/access')
    return sessionId as string
  }
  const running = async (...texts: string[]) => {
    await vi.waitFor(() => expect(runs.map((run) => run.text)).toEqual(texts))
    return runs.at(-1)!
  }
  return {
    ...{ bridge, again, project, shares, runs, titles },
    ...{ notices, vmState, removed, labels, state, say, open, running },
    ...{ profile, current: () => bridge },
  }
}
const pause = () => new Promise((done) => setTimeout(done, 20))
const end = { stopReason: 'end_turn' }

test('chats of one VM run at the same time, in one project and in others', async () => {
  const f = vm()
  const [a, b, c] = [f.project('甲'), f.project('乙'), f.project('丙')]
  const [one, two, three] = [await f.open(a), await f.open(a), await f.open(b)]
  const said = [f.say(one, '一')]
  const first = await f.running('一')
  said.push(f.say(two, '二'), f.say(three, '三'))
  await pause()
  // The next start waits until the engine has shared the folder of this one.
  expect(f.runs).toHaveLength(1)
  first.answer()
  ;(await f.running('一', '二')).answer()
  const third = await f.running('一', '二', '三')
  third.answer()
  // The second chat in the first project had nothing to ask.
  expect(f.titles).toHaveLength(2)
  expect(f.titles[1]).toContain('其他对话正在使用 ' + a)
  expect([...f.shares]).toEqual([a, b])
  expect(f.removed).toEqual([])
  for (const run of [...f.runs]) run.finish()
  expect(await Promise.all(said)).toMatchObject([end, end, end])
  expect(f.bridge.rooms.busy).toBe(false)

  // Both stay shared, so going on in either asks for nothing.
  const asked = f.titles.length
  const more = f.say(one, '四')
  ;(await f.running('四')).answer()
  expect(f.titles).toHaveLength(asked)
  // A third project takes back what no running chat uses, and only that.
  const last = f.say(await f.open(c), '五')
  ;(await f.running('四', '五')).answer()
  expect(f.titles.at(-1)).toContain('解除空闲项目 ' + b)
  expect(f.removed).toEqual([b])
  for (const run of [...f.runs]) run.finish()
  await Promise.all([more, last])
})

test('Claude Code in the VM starts with the label the host gives for that message', async () => {
  const f = vm()
  const chat = await f.open(f.project('甲'))
  for (const meta of [
    undefined,
    { 'kite/client': 'kite-dev' },
    { 'kite/client': '纸鸢 dev' },
    { 'kite/client': 'a\nb' },
    { 'kite/client': 7 },
  ]) {
    const said = f.say(chat, '一', meta)
    const run = await f.running('一')
    run.answer()
    run.finish()
    expect(await said).toMatchObject(end)
  }
  expect(f.labels).toEqual(['kettu', 'kite-dev', '纸鸢 dev', 'kettu', 'kettu'])
})

test('a message unlocks or starts its VM by itself, and says why when it cannot', async () => {
  const f = vm()
  const chat = await f.open(f.project('甲'))
  for (const asleep of ['locked', 'offline']) {
    f.vmState.asleep = asleep
    const said = f.say(chat, '一')
    await vi.waitFor(() => expect(f.runs).toHaveLength(1), 5000)
    f.runs[0]!.answer()
    f.runs[0]!.finish()
    expect(await said).toMatchObject(end)
  }
  expect(f.vmState.starts).toBe(2)
  expect(f.notices).toEqual(['正在解锁虚拟机…', '正在启动虚拟机，就绪后自动发送…'])
  // The user's own lock stays.
  Object.assign(f.vmState, { asleep: 'locked', unlocks: false })
  await expect(f.say(chat, '二')).rejects.toThrow('记住登录')
  expect(f.runs).toHaveLength(0)
  expect(f.bridge.rooms.busy).toBe(false)
})

test('Stop ends the wait for another start, and an open question holds up nobody', async () => {
  const f = vm()
  const [one, two, three] = [
    await f.open(f.project('甲')),
    await f.open(f.project('甲')),
    await f.open(f.project('乙')),
  ]
  const first = f.say(one, '一')
  const run = await f.running('一')
  const waiting = f.say(two, '二')
  await pause()
  await f.bridge.request('session/cancel', { sessionId: two })
  expect(await waiting).toEqual({ stopReason: 'cancelled' })
  run.answer()
  f.state.answer = false
  const asking = f.say(three, '三')
  await vi.waitFor(() => expect(f.titles.at(-1)).toContain('乙'))
  const again = f.say(two, '二')
  ;(await f.running('一', '二')).answer()
  await f.bridge.request('session/cancel', { sessionId: three })
  expect(await asking).toEqual({ stopReason: 'cancelled' })
  for (const each of [...f.runs]) each.finish()
  expect(await Promise.all([first, again])).toMatchObject([end, end])
  expect(f.bridge.rooms.busy).toBe(false)
})

test('chats with host access never ask for each other or for a share of the workbench', async () => {
  const f = vm(true)
  const [one, two] = [await f.open(f.project('甲')), await f.open(f.project('乙'))]
  const said = [f.say(one, '一'), f.say(two, '二')]
  await vi.waitFor(() => expect(f.runs).toHaveLength(2))
  expect(new Set(f.runs.map((run) => run.cwd)).size).toBe(2)
  expect(f.shares.size).toBe(2)
  for (const run of [...f.runs]) run.finish()
  expect(await Promise.all(said)).toMatchObject([end, end])
  expect(f.titles).toEqual([])
  const kept = f.project('工作台的')
  f.shares.add(kept)
  const more = f.say(one, '三')
  ;(await f.running('三')).finish()
  expect(await more).toMatchObject(end)
  expect(f.titles).toEqual([])
  expect(f.removed).not.toContain(kept)
  expect(f.bridge.rooms.busy).toBe(false)
})

test('a share the workbench made or still has open stays, after one question', async () => {
  const f = vm()
  const [a, b, theirs] = [f.project('甲'), f.project('乙'), f.project('工作台的')]
  const one = await f.open(a)
  const go = async (id: string, text: string) => {
    const said = f.say(id, text)
    const run = await f.running(text)
    run.answer()
    run.finish()
    expect(await said).toMatchObject(end)
  }
  f.shares.add(theirs)
  await go(one, '一')
  await go(one, '二')
  expect(f.titles).toHaveLength(1)
  expect(f.titles[0]).toContain('工作台里还共享着 ' + theirs)
  f.state.open = a
  await go(await f.open(b), '三')
  expect(f.titles).toHaveLength(2)
  expect(f.titles[1]).toContain('仍被占用时保留')
  expect([...f.shares].sort()).toEqual([a, b, theirs].sort())
  expect(f.removed).toEqual([])
})

test('a turn that Kite did not live to finish leaves a share the next one can take back', async () => {
  const f = vm()
  const [a, b] = [f.project('甲'), f.project('乙')]
  const lost = f.say(await f.open(a), '一').catch(() => {})
  ;(await f.running('一')).answer()
  f.runs.length = 0
  const before = f.again()
  const said = f.say(await f.open(b), '二')
  const run = await f.running('二')
  run.answer()
  run.finish()
  expect(await said).toMatchObject(end)
  expect(f.titles.at(-1)).toContain('解除空闲项目 ' + a)
  expect(f.removed).toEqual([a])
  before.close()
  await lost
})

test('a line keeps its order past one that gave up or waited too long', async () => {
  const rooms = new Rooms()
  const abort = new AbortController()
  const leave = await rooms.enter('a')
  expect(await rooms.enter('b')).toBeTypeOf('function')
  const gone = rooms.enter('a', { signal: abort.signal })
  const late = rooms.enter('a', { most: 5 })
  const next = rooms.enter('a')
  abort.abort()
  expect(await gone).toBeNull()
  expect(await late).toBeNull()
  leave!()
  leave!()
  const mine = await next
  const after = rooms.enter('a', { most: 5 })
  expect(await after).toBeNull()
  mine!()
  expect(await rooms.enter('a', { signal: abort.signal })).toBeNull()
  expect(await rooms.enter('a')).toBeTypeOf('function')
})

test('a chat goes on by itself once a command ended, and a message then waits its turn', async () => {
  const f = vm()
  const id = await f.open(f.project('甲'))
  const first = f.say(id, '一')
  const run = await f.running('一')
  run.answer()
  run.finish()
  expect(await first).toMatchObject(end)
  const s = f.bridge.sessions.get(id)
  let news = 'h1 · 已结束，退出码 0'
  const tell = () => {
    const last = news
    news = ''
    return () => (news = last)
  }
  s.hostTasks = { due: () => news, tell, rows: () => [], held: () => [] }
  s.hostTasks.close = () => {}
  // A VM that was locked meanwhile is left alone.
  f.vmState.asleep = 'locked'
  wake(f.bridge, s, 1)
  await pause()
  expect(f.runs).toHaveLength(0)
  expect(f.vmState.starts).toBe(0)
  f.vmState.asleep = ''
  wake(f.bridge, s, 1)
  await vi.waitFor(() => expect(f.runs).toHaveLength(1))
  const own = f.runs[0]!
  expect(own.text).toContain('h1 · 已结束，退出码 0')
  own.answer()
  const second = f.say(id, '二')
  await pause()
  expect(f.runs).toHaveLength(1)
  own.finish()
  const next = await f.running('二')
  next.answer()
  next.finish()
  expect(await second).toMatchObject(end)
  expect(s.self).toBeUndefined()

  // Stop ends the turn of the chat's own, and the message that waited for it.
  news = 'h2 · 已结束'
  wake(f.bridge, s, 1)
  await vi.waitFor(() => expect(f.runs).toHaveLength(1))
  f.runs[0]!.answer()
  const third = f.say(id, '三')
  await pause()
  await f.bridge.request('session/cancel', { sessionId: id })
  expect(await third).toEqual({ stopReason: 'cancelled' })
  expect(f.runs).toHaveLength(0)
})

/** A chat Kite holds to one VM, as it opens one for a guest that may use one folder alone. */
async function guest(f: ReturnType<typeof vm>, name = '访客的') {
  const cwd = f.project(name)
  const value = choices(f.profile)[0].value
  const opened = await f.bridge.request('session/new', {
    cwd,
    mcpServers: [{ name: 'kite', url: 'http://127.0.0.1:1/', headers: [] }],
    _meta: { 'kite/confined': value },
  })
  return { cwd, value, opened, id: opened.sessionId as string }
}

test('a chat held to one VM offers it alone, and nothing of this computer', async () => {
  const f = vm(true)
  const { value, opened, id, cwd } = await guest(f)
  const vms = opened.configOptions.find((o: { id: string }) => o.id === 'cage-environment')
  expect(vms).toMatchObject({ currentValue: value })
  expect(vms.options.map((o: { value: string }) => o.value)).toEqual([value])
  for (const other of ['default', 'cage-' + '0'.repeat(24)]) {
    const params = { sessionId: id, configId: 'cage-environment', value: other }
    await expect(f.bridge.request('session/set_config_option', params)).rejects.toThrow(
      '指定的虚拟机',
    )
  }
  for (const text of ['/access', '/access off', '/host-ssh a', '/direct-ssh a']) {
    await expect(f.say(id, text), text).rejects.toThrow('指定的虚拟机')
  }
  const panel = { sessionId: id, action: 'status' }
  await expect(f.bridge.request('_kite/isolation/access', panel)).rejects.toThrow('指定的虚拟机')
  expect(f.bridge.mayUseHost(f.bridge.sessions.get(id))).toBe(false)

  // Its folder is shared without a question, and is where the VM works.
  const said = f.say(id, '一')
  const run = await f.running('一')
  expect(run.cwd).toBe(cwd)
  run.answer()
  run.finish()
  expect(await said).toMatchObject(end)
  expect(f.titles).toEqual([])
  expect([...f.shares]).toEqual([cwd])
})

test('nothing lets go a chat held to one VM: not a restart, a copy or a later request', async () => {
  const f = vm()
  const { cwd, value, id } = await guest(f)
  const said = f.say(id, '一')
  const run = await f.running('一')
  run.answer()
  run.finish()
  await said
  const reply = '01234567-89ab-cdef-0123-456789abcdef'
  Object.assign(f.bridge.sessions.get(id), { points: new Map([['m1', reply]]), loose: false })
  const copy = await f.bridge.request('session/fork', { sessionId: id, cwd })
  await expect(f.say(copy.sessionId, '/access')).rejects.toThrow('指定的虚拟机')
  expect(f.bridge.sessions.get(copy.sessionId).confined).toBe(value)
  const before = f.again()
  await before.close()
  const bridge = f.current()
  // Taken up without a word of it, as by a Kite that forgot.
  await bridge.request('session/resume', { sessionId: id, cwd })
  await expect(f.say(id, '/access')).rejects.toThrow('指定的虚拟机')
  const other = { 'kite/confined': 'cage-' + '0'.repeat(24) }
  await expect(f.say(id, '二', other)).rejects.toThrow('指定的虚拟机')
  expect(bridge.sessions.get(id).confined).toBe(value)
  // One that worked elsewhere before cannot be held after the fact.
  const owners = await f.open(f.project('主人的'))
  bridge.sessions.get(owners).used = true
  await expect(f.say(owners, '一', other)).rejects.toThrow('指定的虚拟机')
})

test('the VM of a held chat has its folder and no other, and no other chat of the owner', async () => {
  const f = vm()
  const owners = await f.open(f.project('主人的'))
  const { cwd, value, id } = await guest(f)
  // The owner's chat still works there, in its own folder.
  const working = f.say(owners, '一')
  const run = await f.running('一')
  run.answer()
  await vi.waitFor(() => expect(f.shares.size).toBe(1))
  await expect(f.say(id, '二')).rejects.toThrow('还共享着别的文件夹')
  run.finish()
  await working
  // Idle, its folder is taken back first.
  const said = f.say(id, '二')
  const mine = await f.running('二')
  mine.answer()
  mine.finish()
  expect(await said).toMatchObject(end)
  expect([...f.shares]).toEqual([cwd])
  // From then on the owner keeps off that VM, whatever a guest left there.
  const kept = { 'kite/guest-vms': [value] }
  await expect(f.say(owners, '三', kept)).rejects.toThrow('留给访客')
  const more = f.say(id, '三', kept)
  ;(await f.running('三')).finish()
  expect(await more).toMatchObject(end)
  // Nor does it start beside a folder the workbench shared.
  f.shares.add(f.project('工作台的'))
  await expect(f.say(id, '四')).rejects.toThrow('还共享着别的文件夹')
  expect(f.runs).toHaveLength(0)
  expect(f.bridge.rooms.busy).toBe(false)
})

test('a folder of many projects is no folder for a held chat', async () => {
  const f = vm()
  const { cwd, id } = await guest(f)
  writeFileSync(join(cwd, '整理清单.md'), '')
  await expect(f.say(id, '一')).rejects.toThrow('不能直接共享')
})
