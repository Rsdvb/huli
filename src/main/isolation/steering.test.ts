import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, test, vi } from 'vitest'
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
  proc.stdin.on('data', (line) => messages.push(JSON.parse(line.toString())))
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
      params: { sessionId: 's', tasks: [expect.objectContaining({ id: 'bg', status: 'running' })] },
    }),
  )
  await expect(f.steer('one more')).resolves.toEqual({ outcome: 'injected' })
  emit({ type: 'system', subtype: 'task_notification', task_id: 'bg', status: 'completed' })
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      method: '_kite/tasks',
      params: {
        sessionId: 's',
        tasks: [expect.objectContaining({ id: 'bg', status: 'completed' })],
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
    Object.assign(f.turn, { extra, validate: async () => Date.now() + 60000 })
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
