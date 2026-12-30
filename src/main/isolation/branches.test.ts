import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Bridge, choices } from '../../../tools/isolation/adapter.mjs'

type Update = { sessionUpdate: string; messageId?: string; content?: { text: string } }
type Message = { type: string; request?: { subtype: string; settings?: object } }

/** A VM whose CLI keeps conversations by id, as Claude Code does, and refuses an id it has. */
function vm() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kite 分支 ')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  const base = join(root, 'Kite-Isolation')
  const project = join(root, '项目')
  const other = join(root, '别处')
  const dir = join(base, 'clones', 'd86acf3dc6')
  const profile = join(base, 'config.json')
  for (const folder of [dir, project, other]) mkdirSync(folder, { recursive: true })
  const save = (name: string, data: unknown) =>
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data))
  save('config', {})
  save('clone', { id: 'd86acf3dc6', name: 'WorkA', single_account: true })
  save('account-space', { version: 1, subject: '1'.repeat(64) })
  save('claude-accounts', { accounts: [{ id: 'a'.repeat(24), number: 1, status: 'ready' }] })

  const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const saved = new Map<string, { uuid: string; text: string }[]>()
  const updates: Update[] = []
  const settings: unknown[] = []
  const sent: { id?: string; error?: { code: number } }[] = []
  let count = 0
  /** What the CLI does with a message: answers, or waits with or without having begun to. */
  const state = { mode: 'answer' as 'answer' | 'begin' | 'silent' }
  const bridge = new Bridge({
    cli: join(dir, 'config.json'),
    profile,
    runtime: join(base, 'acp'),
    collection: root,
    hostAvailable: true,
    discover: (async () => null) as never,
    send: (msg: { method?: string; id?: string; params?: { update?: Update } }) => {
      sent.push(msg)
      if (msg.params?.update) updates.push(msg.params.update)
      if (msg.method === 'session/request_permission')
        void bridge.receive({
          jsonrpc: '2.0',
          id: msg.id,
          result: { outcome: { outcome: 'selected', optionId: 'allow' } },
        })
    },
    call: async () => ({
      ready: true,
      vm_running: true,
      network_open: true,
      projects: [project],
      workspace: project,
      safety: {
        gate: {
          mode: 'open',
          policy_verified: true,
          until: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    }),
    start: ((_exe: string, args: string[]) => {
      const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1]! : '')
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        exitCode: null,
        kill: () => queueMicrotask(() => proc.emit('close', 1)),
      })
      const id = arg('--session-id') || arg('--resume')
      let going = false
      const send = (data: object) => proc.stdout.write(JSON.stringify(data) + '\n')
      const quit = (errors: string[]) =>
        send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors })
      proc.stdin.on('data', (line) => {
        const msg = JSON.parse(String(line)) as Message & { message: { content: [Update] } }
        if (msg.request) return void settings.push(msg.request.settings)
        let rows = saved.get(id)
        if (arg('--session-id') && rows && !going) return quit(['already in use'])
        if (arg('--resume') && !going) {
          const from = saved.get(arg('--resume'))
          if (!from) return quit(['No conversation found'])
          const at = arg('--resume-session-at')
          const end = at ? from.findIndex((row) => row.uuid === at) + 1 : from.length
          if (at && !end) return quit(['No message found with message.uuid of: ' + at])
          rows = from.slice(0, end)
        }
        rows ??= []
        going = true
        const text = (msg.message.content[0] as unknown as { text: string }).text
        saved.set(id, [...rows, { uuid: uuid(++count), text }])
        if (state.mode === 'silent') return
        const message = { id: 'msg_' + ++count, content: [{ type: 'text', text: '答' + text }] }
        const partial = (event: object) => send({ type: 'stream_event', session_id: id, event })
        partial({ type: 'message_start', message: { ...message, content: [] } })
        partial({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '想' } })
        partial({ type: 'content_block_delta', delta: { type: 'text_delta', text: '答' } })
        if (state.mode === 'begin') return
        const row = { uuid: uuid(++count), text: '答' + text }
        saved.get(id)!.push(row)
        send({ type: 'assistant', uuid: row.uuid, session_id: id, message })
        send({ type: 'result', subtype: 'success', result: row.text, session_id: id })
      })
      return proc
    }) as never,
  })
  onTestFinished(() => bridge.close())
  const say = (sessionId: string, text: string) =>
    bridge.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
  const open = async () => {
    const { sessionId } = await bridge.request('session/new', { cwd: project })
    await bridge.request('session/set_config_option', {
      sessionId,
      configId: 'cage-environment',
      value: choices(profile)[0].value,
    })
    return sessionId as string
  }
  /** What the model has before it, by the conversation that ends with this message. */
  const told = (text: string) =>
    [...saved.values()].find((rows) => rows.some((r) => r.text === text))?.map((r) => r.text)
  const replyIds = () => [
    ...new Set(
      updates.flatMap((u) => (u.sessionUpdate === 'agent_message_chunk' ? u.messageId : [])),
    ),
  ]
  return {
    bridge,
    project,
    other,
    base,
    say,
    open,
    told,
    replyIds,
    updates,
    settings,
    saved,
    sent,
    state,
  }
}
const point = (messageId: string) => ({ jetbrains: { air: { fork: { messageId } } } })

test('a chat goes back to a reply or forks there with what the VM remembers', async () => {
  const f = vm()
  const init = await f.bridge.request('initialize', {})
  expect(init.agentCapabilities.sessionCapabilities.fork).toEqual({ _meta: { atMessage: true } })
  const id = await f.open()
  const holds = async (messageId?: string, cwd = f.project) =>
    (await f.bridge.request('_kite/isolation/holds', { sessionId: id, cwd, messageId })).holds
  expect(await holds()).toBe(false)
  for (const text of ['一', '二', '三']) await f.say(id, text)
  const [first, second] = f.replyIds() as string[]
  expect(f.replyIds()).toHaveLength(3)
  expect(await holds()).toBe(true)
  expect(await holds(first)).toBe(true)
  expect(await holds('msg_unknown')).toBe(false)
  expect(await holds(first, f.other)).toBe(false)

  const fork = async (sessionId: string, messageId?: string) =>
    (
      await f.bridge.request('session/fork', {
        sessionId,
        cwd: f.project,
        ...(messageId ? { _meta: point(messageId) } : {}),
      })
    ).sessionId as string
  await expect(fork(id, 'msg_unknown')).rejects.toThrow('没有这条回复')
  const back = await fork(id, first)
  const whole = await fork(id)
  const nested = await fork(whole, second)
  // Closed before its first message, as a rewind does, and opened again from the record.
  await f.bridge.request('session/close', { sessionId: back })
  await f.bridge.request('session/resume', { sessionId: back, cwd: f.project })
  await f.say(id, '原来的')
  await f.say(back, '回到一')
  await f.say(back, '再说')
  await f.say(whole, '全部')
  await f.say(nested, '回到二')
  expect(f.told('再说')).toEqual(['一', '答一', '回到一', '答回到一', '再说', '答再说'])
  // The first chat went on in the meantime, which the copy does not take over.
  expect(f.told('全部')).toEqual(['一', '答一', '二', '答二', '三', '答三', '全部', '答全部'])
  expect(f.told('回到二')).toEqual(['一', '答一', '二', '答二', '回到二', '答回到二'])
})

test('a chat goes on after its first message was stopped, begun or not', async () => {
  for (const mode of ['begin', 'silent'] as const) {
    const f = vm()
    const id = await f.open()
    f.state.mode = mode
    const stopped = f.say(id, '停下')
    await vi.waitFor(() => expect(f.saved.size).toBe(1))
    await new Promise((done) => setTimeout(done, 20))
    await f.bridge.request('session/cancel', { sessionId: id })
    expect(await stopped).toEqual({ stopReason: 'cancelled' })
    f.state.mode = 'answer'
    expect(await f.say(id, '继续')).toMatchObject({ stopReason: 'end_turn' })
    expect(f.told('继续')).toEqual([...(mode === 'begin' ? ['停下'] : []), '继续', '答继续'])
    await f.bridge.request('session/close', { sessionId: id })
    await f.bridge.request('session/resume', { sessionId: id, cwd: f.project })
    await f.say(id, '还在')
    expect(f.told('还在')?.slice(-3)).toEqual(['答继续', '还在', '答还在'])
  }
})

test('a chat that never reached the VM is told apart from one that could not go on', async () => {
  const f = vm()
  const sessionId = '00000000-0000-4000-8000-000000000404'
  const answer = async (params: object) => {
    f.sent.length = 0
    await f.bridge.receive({ jsonrpc: '2.0', id: 'q', method: 'session/resume', params })
    return f.sent.find((msg) => msg.id === 'q')?.error
  }
  // The host opens another chat in its place for this alone.
  expect(await answer({ sessionId, cwd: f.project })).toMatchObject({
    code: -32002,
    data: { sessionId },
  })
  const elsewhere = await answer({ sessionId, cwd: join(f.project, 'missing') })
  expect(elsewhere).toMatchObject({ code: -32602 })
  expect(elsewhere).not.toHaveProperty('data')
})

test('thinking is asked for and shown apart, and the index holds no text', async () => {
  const f = vm()
  const id = await f.open()
  await f.say(id, '私密的话')
  // Without the variable, Claude Code has no task tools and the chat never shows a plan.
  expect(f.settings).toContainEqual({
    showThinkingSummaries: true,
    env: {
      CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
      // A Kite that sends no settings for sub-agents gets its defaults.
      CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '3',
      CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1',
    },
  })
  expect(f.updates.find((u) => u.sessionUpdate === 'agent_thought_chunk')?.content?.text).toBe('想')
  const { readdirSync } = await import('node:fs')
  const index = join(f.base, 'acp', 'sessions')
  const record = readFileSync(join(index, readdirSync(index)[0]!, id), 'utf8')
  expect(JSON.parse(record).points).toHaveLength(1)
  expect(record).not.toMatch(/私密|答/)
})

test('a stopped turn is never left out of a copy without a word', async () => {
  const f = vm()
  const id = await f.open()
  const holds = async (messageId?: string) =>
    (
      await f.bridge.request('_kite/isolation/holds', {
        ...{ sessionId: id, cwd: f.project, messageId },
      })
    ).holds
  await f.say(id, '一')
  expect(await holds()).toBe(true)
  f.state.mode = 'begin'
  const stopped = f.say(id, '二')
  await vi.waitFor(() => expect(f.replyIds()).toHaveLength(2))
  await f.bridge.request('session/cancel', { sessionId: id })
  await stopped
  const [first, partial] = f.replyIds() as string[]
  // Kite then carries the text over itself.
  expect(await holds()).toBe(false)
  expect(await holds(partial)).toBe(false)
  expect(await holds(first)).toBe(true)
  await f.bridge.request('session/close', { sessionId: id })
  await f.bridge.request('session/resume', { sessionId: id, cwd: f.project })
  expect(await holds()).toBe(false)
  f.state.mode = 'answer'
  await f.say(id, '三')
  expect(await holds()).toBe(true)
  expect(await holds(partial)).toBe(false)
})
