import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, test, vi, type TestContext } from 'vitest'
import { Bridge, validateStatus } from '../../../tools/isolation/adapter.mjs'
import { patiently } from '../../../tools/isolation/engine.mjs'
import { shellTool } from '../../../tools/isolation/direct-ssh.mjs'
import { savingSettings } from '../../../tools/isolation/saving.mjs'
import { UserError } from '../../../tools/isolation/workspaces.mjs'

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }))
afterEach(() => vi.useRealTimers())

const unsure = () => Object.assign(new UserError('没有答复'), { unsure: true })

/** One turn of a chat that may use this computer, with the VM's answers given by `validate`. */
async function fixture(
  t: TestContext,
  validate = async () => Date.now() + 90_000,
  sent?: Record<string, unknown>,
) {
  const dir = await mkdtemp(join(tmpdir(), 'kite-outlast-'))
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => proc.emit('close', 1)),
  })
  const line = async (data: object) => {
    proc.stdout.write(JSON.stringify(data) + '\n')
    await vi.advanceTimersByTimeAsync(0)
  }
  const replies: Record<string, unknown>[] = []
  const flags: Record<string, unknown>[] = []
  proc.stdin.on('data', (chunk) => {
    for (const text of String(chunk).trim().split('\n')) {
      const msg = JSON.parse(text)
      if (msg.type === 'control_response') replies.push(msg.response)
      if (msg.request?.subtype === 'apply_flag_settings') flags.push(msg.request.settings)
      if (msg.request?.subtype === 'initialize')
        void line({
          type: 'control_response',
          response: { request_id: msg.request_id, subtype: 'success' },
        })
    }
  })
  const send = vi.fn()
  const run = Promise.withResolvers<{ text: string }>()
  const stopped = vi.fn()
  const bridge = new Bridge({
    cli: join(dir, 'cli'),
    profile: join(dir, 'config.json'),
    runtime: dir,
    collection: dir,
    send,
    windowsRun: async (how: { validate: () => Promise<unknown>; signal: AbortSignal }) => {
      await how.validate()
      how.signal.addEventListener('abort', () => {
        stopped()
        run.reject(Error('aborted'))
      })
      return run.promise
    },
    start: (() => proc) as never,
  })
  if (sent) bridge.saving = savingSettings(sent)
  const turn = {
    thoughts: Boolean(sent),
    cancelled: false,
    abort: new AbortController(),
    extra: { windows: true },
    validate,
    confirm: () => patiently(validate),
    holds: () => true,
  }
  const session = {
    id: 's',
    dir,
    choice: 'cage-' + 'a'.repeat(24),
    model: 'default',
    effort: 'auto',
    turn,
  }
  bridge.sessions.set(session.id, session)
  t.onTestFinished(async () => {
    bridge.close()
    await rm(dir, { recursive: true, force: true })
  })
  const done = bridge.run(session, turn, [], [{ type: 'text', text: 'go' }], join(dir, 'c.json'))
  const ended = vi.fn()
  done.then(ended, ended)
  await vi.advanceTimersByTimeAsync(0)
  return {
    proc,
    send,
    line,
    replies,
    flags,
    run,
    stopped,
    done,
    ended,
    result: (text: string, more = {}) =>
      line({
        type: 'result',
        subtype: 'success',
        session_id: 's',
        result: text,
        usage: { input_tokens: 2, output_tokens: 1 },
        ...more,
      }),
    system: (subtype: string, more = {}) => line({ type: 'system', subtype, ...more }),
    say: (text: string) =>
      line({ type: 'assistant', message: { id: text, content: [{ type: 'text', text }] } }),
    call: () =>
      line({
        type: 'control_request',
        request_id: 'c1',
        request: {
          subtype: 'mcp_message',
          server_name: 'kite_direct',
          message: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: shellTool, arguments: { command: 'pwd' } },
          },
        },
      }),
    said: () =>
      send.mock.calls
        .map(([m]) => m.params?.update)
        .filter((u) => u?.sessionUpdate === 'agent_message_chunk')
        .map((u) => u.content.text),
  }
}

const agent = { task_id: 't1', task_type: 'local_agent' }
const list = (...tasks: object[]) => ({ tasks })

test('a turn waits for the subagents it left in the background and ends with the last reply', async (t) => {
  const f = await fixture(t)
  await f.system('background_tasks_changed', list(agent))
  await f.say('started them')
  await f.result('started them')
  await vi.advanceTimersByTimeAsync(60_000)
  expect(f.ended).not.toHaveBeenCalled()
  expect(f.proc.stdin.writable).toBe(true)
  // Another chat's tool of the subagent goes on as before the reply.
  await f.call()
  f.run.resolve({ text: 'done here' })
  await vi.advanceTimersByTimeAsync(0)
  expect(JSON.stringify(f.replies)).toContain('done here')

  await f.system('background_tasks_changed', list())
  await f.system('task_notification', { task_id: 't1', status: 'completed' })
  // The model takes a while to answer once it was told.
  await f.system('init')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(f.ended).not.toHaveBeenCalled()
  await f.say('all done')
  await f.result('all done', { origin: { kind: 'task-notification' } })
  await vi.advanceTimersByTimeAsync(3000)
  expect(f.proc.stdin.writable).toBe(false)
  f.proc.emit('close', 0)
  expect(await f.done).toMatchObject({
    stopReason: 'end_turn',
    usage: { inputTokens: 4, outputTokens: 2 },
  })
  expect(f.said()).toEqual(['started them', 'all done'])
})

test('a turn ends by itself when its subagent was stopped and nothing more is said', async (t) => {
  const f = await fixture(t)
  await f.system('background_tasks_changed', list(agent))
  await f.result('started it')
  await vi.advanceTimersByTimeAsync(10_000)
  await f.system('background_tasks_changed', list())
  await vi.advanceTimersByTimeAsync(3000)
  f.proc.emit('close', 0)
  expect(await f.done).toMatchObject({ stopReason: 'end_turn', usage: { inputTokens: 2 } })
  expect(f.said()).toEqual(['started it'])
})

test('a command or a monitor in the background does not keep a turn open', async (t) => {
  const f = await fixture(t)
  await f.system('background_tasks_changed', list({ task_id: 'b', task_type: 'local_bash' }))
  await f.result('the server runs')
  expect(f.proc.stdin.writable).toBe(false)
  f.proc.emit('close', 0)
  expect(await f.done).toMatchObject({ stopReason: 'end_turn' })
})

test('the end of a reply is not taken for a lost grant while a command still runs', async (t) => {
  let answer: (() => void) | undefined
  let asked = 0
  const f = await fixture(t, async () => {
    // The third question is still open when the reply ends.
    if (++asked === 3) await new Promise<void>((done) => (answer = done))
    return Date.now() + 90_000
  })
  await f.call()
  await vi.advanceTimersByTimeAsync(3000)
  expect(asked).toBe(3)
  await f.result('bye')
  answer!()
  await vi.advanceTimersByTimeAsync(0)
  f.proc.emit('close', 0)
  expect(await f.done).toMatchObject({ stopReason: 'end_turn' })
})

test('one missing answer of the VM stops nothing, a lasting one does once the last has run out', async (t) => {
  let answers = true
  const f = await fixture(t, async () => {
    if (!answers) throw unsure()
    return Date.now() + 90_000
  })
  await f.call()
  answers = false
  await vi.advanceTimersByTimeAsync(20_000)
  expect(f.stopped).not.toHaveBeenCalled()
  answers = true
  await vi.advanceTimersByTimeAsync(3000)
  answers = false
  await vi.advanceTimersByTimeAsync(55_000)
  expect(f.stopped).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5000)
  expect(f.stopped).toHaveBeenCalled()
  await expect(f.done).rejects.toThrow('没有答复')
})

test('a grant that is taken back stops the command at the next look and says why', async (t) => {
  let granted = true
  const f = await fixture(t, async () => {
    if (!granted) throw new UserError('共享目录已变化')
    return Date.now() + 90_000
  })
  await f.call()
  granted = false
  await vi.advanceTimersByTimeAsync(3000)
  expect(f.stopped).toHaveBeenCalled()
  await expect(f.done).rejects.toThrow('共享目录已变化')
})

test('only a download of the subscriptions leaves a chat alone among the jobs of the engine', () => {
  const gate = {
    mode: 'open',
    policy_verified: true,
    until: new Date(Date.now() + 60_000).toISOString(),
  }
  const state = {
    ready: true,
    vm_running: true,
    network_open: true,
    safety: { gate },
    projects: [],
  }
  const job = (kind: string) => ({ ...state, job: { kind, running: true } })
  const look = (data: object) => {
    try {
      return validateStatus(data, process.cwd())
    } catch (error) {
      return (error as { unsure?: boolean }).unsure ? 'unsure' : 'no'
    }
  }
  expect(look(job('proxy-update'))).toEqual([])
  // It does not hide that the way out is closed.
  expect(look({ ...job('proxy-update'), network_open: false })).toBe('unsure')
  for (const kind of ['stop', 'proxy', 'network-recovery', 'project'])
    expect(look(job(kind))).toBe('no')
  expect(look({ ...state, network_open: false })).toBe('unsure')
  expect(look({ ...state, network_open: false, network_paused: true })).toBe('no')
  expect(look({ ...state, safety: { gate: { ...gate, fault: 'x' } } })).toBe('no')
  expect(look({ ...state, account_locked: true })).toBe('no')
})

test('a question to the VM is put again only while the answer is not final', async () => {
  const ask = vi.fn().mockRejectedValueOnce(unsure()).mockResolvedValue('yes')
  const answer = patiently(ask)
  await vi.advanceTimersByTimeAsync(1500)
  expect(await answer).toBe('yes')
  const no = vi.fn().mockRejectedValue(new UserError('no'))
  await expect(patiently(no)).rejects.toThrow('no')
  expect(no).toHaveBeenCalledTimes(1)
  const never = vi.fn().mockRejectedValue(unsure())
  const failed = expect(patiently(never)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(60_000)
  await failed
})

test("gives the CLI the owner's settings for its sub-agents and long chats as it starts", async (t) => {
  const f = await fixture(t, undefined, { subagentsAtOnce: 2, autoCompactWindow: 200_000 })
  await f.system('init')
  expect(f.flags).toHaveLength(1)
  expect(f.flags[0]).toMatchObject({
    showThinkingSummaries: true,
    autoCompactWindow: 200_000,
    env: {
      CLAUDE_CODE_ENABLE_TODO_TOOLS: '1',
      CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '2',
      CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1',
    },
  })
  await f.result('好了')
  f.proc.emit('close', 0)
  await f.done
})
