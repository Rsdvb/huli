import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { Bridge } from '../../../tools/isolation/adapter.mjs'

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'kite-steer-'))
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => proc.emit('close', 1)),
  })
  const messages: { uuid: string; priority?: string }[] = []
  proc.stdin.on('data', (line) => {
    const message = JSON.parse(line.toString())
    if (message.request?.sdkMcpServers?.length !== 0) messages.push(message)
  })
  const profile = join(dir, 'config.json')
  const send = vi.fn()
  const bridge = new Bridge({
    cli: join(dir, 'cli'),
    profile,
    runtime: dir,
    collection: dir,
    send,
    start: (() => proc) as never,
  })
  const turn = { cancelled: false, abort: new AbortController() }
  const session = {
    id: 's',
    dir,
    choice: 'cage-' + 'a'.repeat(24),
    model: 'default',
    effort: 'auto',
    turn,
  }
  bridge.sessions.set(session.id, session)
  const steer = (text: string, id = 's') =>
    bridge.request('_session/steering', { sessionId: id, prompt: [{ type: 'text', text }] })
  const start = () => bridge.run(session, turn, [], [{ type: 'text', text: 'initial' }], profile)
  const result = (extra: object) =>
    proc.stdout.write(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        session_id: 's',
        usage: { input_tokens: 2, output_tokens: 1 },
        ...extra,
      }) + '\n',
    )
  return {
    turn,
    proc,
    send,
    messages,
    bridge,
    steer,
    start,
    result,
    cleanup: async () => {
      bridge.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
test('the VM bridge takes messages at the next step without cancelling the tool or parking on an older result', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  expect(await f.bridge.request('initialize', {})).toMatchObject({
    _meta: { steering: { supported: true } },
  })
  expect(await f.steer('early')).toEqual({ outcome: 'promptRequired' })
  const done = f.start()
  await expect(f.steer('foreign', 'no-session')).rejects.toThrow()
  expect(await f.steer('/access off')).toEqual({ outcome: 'promptRequired' })
  expect(await f.steer('first')).toEqual({ outcome: 'injected' })
  expect(await f.steer('second')).toEqual({ outcome: 'injected' })
  expect(f.messages).toHaveLength(3)
  const [a, b, c] = f.messages
  expect(b).toMatchObject({
    priority: 'next',
    session_id: 's',
    message: { content: [{ type: 'text', text: 'first' }] },
  })
  expect(new Set(f.messages.map((x) => x.uuid)).size).toBe(3)
  f.result({ user_message_uuid: a!.uuid })
  expect(f.proc.stdin.writable).toBe(true)
  f.result({ user_message_uuids: [b!.uuid, c!.uuid] })
  expect(await f.steer('late')).toEqual({ outcome: 'promptRequired' })
  f.proc.emit('close', 0)
  expect(await done).toMatchObject({
    stopReason: 'end_turn',
    usage: { inputTokens: 4, outputTokens: 2 },
  })
  expect(f.proc.kill).not.toHaveBeenCalled()
})
test('a report about ended background tasks is not taken for the reply', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  const done = f.start()
  // Claude Code 2.1.358 sends this ahead of the reply when it resumes such a chat.
  f.result({ result: '', num_turns: 0, origin: { kind: 'task-notification' } })
  expect(f.proc.stdin.writable).toBe(true)
  expect(f.proc.kill).not.toHaveBeenCalled()
  f.result({ result: 'the reply', user_message_uuids: [f.messages[0]!.uuid] })
  f.proc.emit('close', 0)
  expect(await done).toMatchObject({ stopReason: 'end_turn' })
  expect(JSON.stringify(f.send.mock.calls)).toContain('the reply')
})
// As Claude Code 2.1.358 ends a turn whose stream was reset, after its own tries.
const lost = {
  is_error: true,
  terminal_reason: 'api_error',
  api_error: 'connection_failed',
  api_error_status: null,
  result: 'API Error: Connection to the API was lost (ECONNRESET). This is usually temporary.',
}
const errorLine = {
  type: 'assistant',
  message: { id: 'x', model: '<synthetic>', content: [{ type: 'text', text: lost.result }] },
}
afterEach(() => vi.useRealTimers())

test('a turn goes on by itself after the connection dropped', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const line = (data: object) => f.proc.stdout.write(JSON.stringify(data) + '\n')
  const done = f.start()
  line({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 600 })
  line({
    type: 'assistant',
    message: { id: 'm', content: [{ type: 'tool_use', id: 'cut', name: 'Read', input: {} }] },
  })
  line(errorLine)
  f.result(lost)
  const sent = () => JSON.stringify(f.send.mock.calls)
  await vi.waitFor(() => expect(sent()).toContain('"error":"ECONNRESET"'))
  expect(sent()).toContain('"sessionUpdate":"api_retry","attempt":1,"maxRetries":10')
  expect(sent()).toContain('kite/cut')
  expect(f.messages).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(f.messages).toHaveLength(2)
  expect(JSON.stringify(f.messages[1])).toContain('Go on with the task')
  f.result({ result: 'the rest' })
  f.proc.emit('close', 0)
  // Both parts count.
  expect(await done).toMatchObject({ stopReason: 'end_turn', usage: { inputTokens: 4 } })
  expect(sent()).toContain('the rest')
  expect(sent()).not.toContain('API Error')
})

test('a connection that stays lost ends the turn with its reason, and stop ends the wait', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const failed = expect(f.start()).rejects.toThrow(/网络连接中断（ECONNRESET），自动续接 3 次/)
  for (let i = 1; i <= 4; i++) {
    f.result(lost)
    await vi.waitFor(() => expect(f.messages).toHaveLength(i))
    await vi.advanceTimersByTimeAsync(i < 4 ? 20_000 : 0)
  }
  f.proc.emit('close', 1)
  await failed
  expect(f.messages).toHaveLength(4)

  const g = await fixture()
  t.onTestFinished(g.cleanup)
  const stopped = g.start()
  g.result(lost)
  await vi.waitFor(() => expect(g.send).toHaveBeenCalled())
  await g.bridge.request('session/cancel', { sessionId: 's' })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(await stopped).toEqual({ stopReason: 'cancelled' })
  expect(g.messages).toHaveLength(1)
})

test('what a retry cannot help is reported at once, by what it is', async (t) => {
  const cases = [
    [{ api_error_status: 401, api_error: 'authentication_failed' }, /登录已失效/],
    [{ api_error_status: 429 }, /额度已用完/],
    [{ api_error_status: 529 }, /服务暂时不可用（529）/],
    [{ api_error_status: null, api_error: 'invalid_request' }, /未完成本轮/],
  ] as const
  for (const [extra, reason] of cases) {
    const f = await fixture()
    t.onTestFinished(f.cleanup)
    const failed = expect(f.start()).rejects.toThrow(reason)
    f.proc.stdout.write(JSON.stringify(errorLine) + '\n')
    f.result({ ...lost, ...extra })
    f.proc.emit('close', 1)
    await failed
    expect(f.messages).toHaveLength(1)
    expect(JSON.stringify(f.send.mock.calls)).toContain('API Error')
  }
})

test('only explicit stop aborts a pending steer and no input follows it', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  const done = f.start()
  expect(await f.steer('more')).toEqual({ outcome: 'injected' })
  f.result({ terminal_reason: 'aborted_tools' })
  expect(f.proc.stdin.writable).toBe(true)
  await f.bridge.request('session/cancel', { sessionId: 's' })
  expect(await done).toEqual({ stopReason: 'cancelled' })
  expect(await f.steer('stale')).toEqual({ outcome: 'promptRequired' })
  expect(f.messages).toHaveLength(2)
})

test('inline images use the current turn while binary transfers stay queued', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  const done = f.start()
  const send = (block: unknown) =>
    f.bridge.request('_session/steering', { sessionId: 's', prompt: [block] })
  expect(
    await send({ type: 'resource', resource: { uri: 'kite-file:///file.bin', blob: 'YQ==' } }),
  ).toEqual({ outcome: 'promptRequired' })
  expect(
    await send({
      type: 'image',
      mimeType: 'image/png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    }),
  ).toEqual({ outcome: 'injected' })
  expect(f.messages).toHaveLength(2)
  expect(f.messages[1]).toMatchObject({
    priority: 'next',
    message: { content: [{ type: 'image' }] },
  })
  f.result({})
  f.proc.emit('close', 0)
  expect(await done).toMatchObject({ stopReason: 'end_turn' })
})

test('guest task and permission streams share a live turn with steering', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  const done = f.start()
  const emit = (msg: object) => f.proc.stdout.write(JSON.stringify(msg) + '\n')
  const todos = [{ content: '核对图片', status: 'in_progress' }]
  emit({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id: 'todo', name: 'TodoWrite', input: { todos } }] },
  })
  emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'todo' }] } })
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'session/update',
      params: {
        sessionId: 's',
        update: { sessionUpdate: 'plan', entries: [{ ...todos[0], priority: 'medium' }] },
      },
    }),
  )
  emit({
    type: 'system',
    subtype: 'task_started',
    task_id: 'bg',
    task_type: 'local_bash',
    description: '处理图片',
  })
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      method: '_kite/tasks',
      params: {
        sessionId: 's',
        tasks: [expect.objectContaining({ id: 'vm:bg', status: 'running' })],
      },
    }),
  )
  await expect(f.steer('one more')).resolves.toEqual({ outcome: 'injected' })
  emit({ type: 'system', subtype: 'task_notification', task_id: 'bg', status: 'completed' })
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      method: '_kite/tasks',
      params: {
        sessionId: 's',
        tasks: [expect.objectContaining({ id: 'vm:bg', status: 'completed' })],
      },
    }),
  )
  f.result({ user_message_uuids: f.messages.map((m) => m.uuid) })
  f.proc.emit('close', 0)
  await expect(done).resolves.toMatchObject({ stopReason: 'end_turn' })
})

test('approval restores the action and a cancelled request does not leave a running tool', async (t) => {
  const f = await fixture()
  t.onTestFinished(f.cleanup)
  const done = f.start()
  const emit = (msg: object) => f.proc.stdout.write(JSON.stringify(msg) + '\n')
  const ask = (id: string) =>
    emit({
      type: 'control_request',
      request_id: id,
      request: {
        subtype: 'can_use_tool',
        tool_name: 'Read',
        input: { file_path: '/vm/' + id },
        tool_use_id: id,
      },
    })
  ask('one')
  const approval = f.send.mock.calls.find(
    ([event]) => event.method === 'session/request_permission',
  )?.[0]
  expect(approval?.id).toBeTruthy()
  await f.bridge.receive({
    jsonrpc: '2.0',
    id: approval.id,
    result: { outcome: { outcome: 'selected', optionId: 'allow' } },
  })
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      params: {
        sessionId: 's',
        update: expect.objectContaining({
          toolCallId: 'one',
          sessionUpdate: 'tool_call_update',
          kind: 'read',
          title: '读取 /vm/one',
          status: 'in_progress',
        }),
      },
    }),
  )
  emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'one' }] } })
  ask('two')
  emit({ type: 'control_cancel_request', request_id: 'two' })
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      params: {
        sessionId: 's',
        update: expect.objectContaining({ toolCallId: 'two', status: 'failed' }),
      },
    }),
  )
  f.result({})
  f.proc.emit('close', 0)
  await expect(done).resolves.toMatchObject({ stopReason: 'end_turn' })
})

test('with full access to the computer no VM tool asks, while questions to the person still wait', async (t) => {
  const grants = {
    full: { vm: true, windows: true, browser: true, apps: '*' },
    less: { vm: true, windows: true, browser: false, apps: '*' },
  }
  for (const [name, extra] of Object.entries(grants)) {
    const f = await fixture()
    t.onTestFinished(f.cleanup)
    const validate = async () => Date.now() + 60000
    Object.assign(f.turn, { extra, validate, confirm: validate })
    const done = f.start()
    done.catch(() => {})
    const emit = (msg: object) => f.proc.stdout.write(JSON.stringify(msg) + '\n')
    const sent = f.messages as unknown as { request_id?: string; response?: unknown }[]
    await vi.waitFor(() => expect(sent[0]?.request_id).toBeTruthy())
    emit({
      type: 'control_response',
      response: { request_id: sent[0]!.request_id, subtype: 'success' },
    })
    for (const tool of ['Read', 'KillShell', 'AskUserQuestion'])
      emit({
        type: 'control_request',
        request_id: tool,
        request: { subtype: 'can_use_tool', tool_name: tool, input: {}, tool_use_id: tool },
      })
    const command = 'type C:\\a.txt; cat /Users/a/b'
    for (const id of ['first', 'second'])
      emit({
        type: 'control_request',
        request_id: id,
        request: {
          subtype: 'can_use_tool',
          tool_name: 'Bash',
          input: { command },
          tool_use_id: id,
        },
      })
    const asked = () =>
      f.send.mock.calls
        .filter(([event]) => event.method === 'session/request_permission')
        .map(([event]) => event.params.toolCall.title)
    await vi.waitFor(() => expect(asked()).toContain('AskUserQuestion'))
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('"request_id":"Read"'))
    // A VM command that names a host path is turned back once, to use the host tools.
    await vi.waitFor(() => expect(JSON.stringify(sent)).toContain('"request_id":"second"'))
    const verdict = (id: string) =>
      JSON.stringify(sent.find((m) => JSON.stringify(m).includes('"request_id":"' + id + '"')))
    expect(verdict('first')).toContain('"behavior":"deny"')
    expect(verdict('second')).toContain('"behavior":"allow"')
    expect(asked().includes('KillShell'), name).toBe(name === 'less')
    f.turn.cancelled = true
    f.proc.emit('close', 1)
    await done.catch(() => {})
  }
})
