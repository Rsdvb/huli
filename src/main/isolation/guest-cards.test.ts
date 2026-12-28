import { expect, test } from 'vitest'
import { createActivity } from '../../../tools/isolation/activity.mjs'
import { askAnswer, askCard } from '../../../tools/isolation/guest-asks.mjs'
import { createNotices } from '../../../tools/isolation/guest-notices.mjs'
import { stopOf } from '../../../tools/isolation/turn-recovery.mjs'

type Update = { sessionUpdate: string; [key: string]: unknown }

function vm() {
  const sent: { room?: string; u: Update }[] = []
  const now: unknown[][] = []
  const activity = createActivity({
    session: { id: 'main', choice: 'a' },
    publish: (u: Update, room?: string) => sent.push({ room, u }),
    report: () => {},
    progress: (...about: unknown[]) => now.push(about),
    direct: null,
    windows: false,
    surface: null,
    authorized: false,
  })
  const tool = (id: string, name: string, input: object, parent?: string) =>
    activity.observe({
      type: 'assistant',
      parent_tool_use_id: parent,
      message: { content: [{ type: 'tool_use', id, name, input }] },
    })
  const result = (id: string, text: string, structured?: object, failed = false) =>
    activity.observe({
      type: 'user',
      tool_use_result: structured,
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: id,
            is_error: failed,
            content: [{ type: 'text', text }],
          },
        ],
      },
    })
  const task = (subtype: string, more: object) =>
    activity.observe({ type: 'system', subtype, tool_use_id: 'agent', task_id: 't1', ...more })
  const states = () =>
    sent.flatMap(({ u }) => (u.sessionUpdate === 'subagent_update' ? u.state : []))
  const said = () =>
    sent.flatMap(({ room, u }) =>
      u.sessionUpdate === 'agent_message_chunk'
        ? [[room, (u.content as { text: string }).text]]
        : [],
    )
  return { activity, sent, now, tool, result, task, states, said }
}
const ask = { description: '查资料', subagent_type: 'Explore', prompt: '去查' }
const running = { state: 'running' }
const ended = { state: 'idle', stopReason: 'end_turn' }

test('a subagent has a chat of its own, which ends with its result', () => {
  const f = vm()
  f.tool('agent', 'Agent', ask)
  f.task('task_started', { is_backgrounded: false })
  f.task('task_progress', { description: '读取文件' })
  expect(f.now).toEqual([['agent', '读取文件', undefined]])
  f.tool('read', 'Read', { file_path: 'a.txt' }, 'agent')
  expect(f.sent.at(-1)).toMatchObject({ room: 'agent', u: { toolCallId: 'read' } })
  f.activity.observe({
    type: 'assistant',
    parent_tool_use_id: 'agent',
    message: { id: 'm', content: [{ type: 'text', text: '找到了' }] },
  })
  // This comes before the result of one the turn waits for.
  f.task('task_notification', { status: 'completed', summary: '查资料' })
  expect(f.states()).toEqual([running])
  f.result('agent', '找到了\nagentId: 1')
  expect(f.states()).toEqual([running, ended])
  expect(f.said()).toEqual([['agent', '找到了']])
  // Its call is no row of its own in the chat that started it.
  expect(f.sent.some(({ u }) => u.toolCallId === 'agent')).toBe(false)
})

test('an answer that was not passed on comes from the result, without its wrapping', () => {
  const f = vm()
  f.tool('agent', 'Task', ask)
  f.result(
    'agent',
    '<x>Bash</x>\n[Subagent hand-back] Check it. The report follows:\n答案\nagentId: a1 (use it)\n<usage>1</usage>',
  )
  expect(f.said()).toEqual([['agent', '答案']])
})

test('one in the background outlives its call and a lost connection', () => {
  const f = vm()
  f.tool('agent', 'Agent', { ...ask, run_in_background: true })
  f.result('agent', 'Async agent launched', { status: 'async_launched', agentId: 't1' })
  f.tool('bg', 'Bash', { command: 'ls' }, 'agent')
  f.activity.interrupt()
  expect(f.activity.calls.has('bg')).toBe(true)
  expect(f.states()).toEqual([running])
  f.task('task_notification', { status: 'stopped' })
  expect(f.states().at(-1)).toEqual({ state: 'idle', stopReason: 'cancelled' })
  f.activity.close()
  expect(f.states()).toHaveLength(2)
})

test('questions and plans go out as cards and their answers back to the tool', () => {
  const input = { questions: [{ question: '哪种颜色？', header: '颜色', options: [] }] }
  expect(askCard('AskUserQuestion', input, 'q')).toMatchObject({
    title: '颜色',
    _meta: { 'kite/questions': input.questions },
  })
  expect(askCard('ExitPlanMode', { plan: '# 做' }, 'p')).toMatchObject({
    _meta: { 'kite/plan': '# 做' },
  })
  const answers = { '哪种颜色？': '蓝' }
  expect(askAnswer(input, true, { 'kite/input': { answers } })).toEqual({
    behavior: 'allow',
    updatedInput: { ...input, answers },
  })
  expect(askAnswer(input, false, { 'kite/message': '再想想' })).toEqual({
    behavior: 'deny',
    message: '再想想',
  })
})

test('compaction, refused calls and warnings are passed on once', () => {
  const sent: Update[] = []
  const denied: unknown[][] = []
  const notices = createNotices({
    publish: (u: Update) => sent.push(u),
    deny: (...call: unknown[]) => denied.push(call),
  })
  const system = (subtype: string, more: object) =>
    notices.observe({ type: 'system', subtype, ...more })
  system('status', { status: 'compacting' })
  system('status', { status: null, compact_result: 'success' })
  system('compact_boundary', {})
  notices.observe({
    type: 'user',
    message: { content: 'This session is being continued from before. 摘要' },
  })
  expect(new Set(sent.map((u) => u.compactionId)).size).toBe(1)
  expect(sent.at(-1)).toMatchObject({ status: 'completed', summary: [{ type: 'text' }] })
  system('permission_denied', {
    tool_use_id: 'x',
    decision_reason_type: 'classifier',
    decision_reason: '有风险',
  })
  expect(denied).toEqual([['x', { by: 'review', reason: '有风险' }]])
  const before = sent.length
  system('notification', { text: '快满了\n请清理', priority: 'high' })
  system('notification', { text: '快满了\n请清理', priority: 'high' })
  // A subagent's are its own.
  system('notification', { text: '别的', agent_id: 'a' })
  expect(sent.slice(before)).toEqual([
    { sessionUpdate: 'notice', severity: 'warning', title: '快满了', description: '请清理' },
  ])
})

test('goals, recalled memories, failed hooks and refusals are told as in a local chat', () => {
  const sent: Update[] = []
  const notices = createNotices({ publish: (u: Update) => sent.push(u), deny: () => {} })
  const system = (subtype: string, more: object) =>
    notices.observe({ type: 'system', subtype, ...more })
  const goal = (value: object | null) => notices.observe({ type: 'active_goal', value })
  goal(null)
  goal({ condition: '测试通过', iterations: 0 })
  goal({ condition: '测试通过', iterations: 0 })
  goal({ condition: '测试通过', iterations: 1, last_reason: '还差一项' })
  goal(null)
  expect(sent).toMatchObject([
    { title: '目标：测试通过' },
    { title: '目标：测试通过', description: '已检查 1 次 · 尚未达成：还差一项' },
    { title: '目标已结束：测试通过' },
  ])
  sent.length = 0
  system('memory_recall', { memories: [{ path: '/m/a.md', scope: 'personal' }, { scope: 'x' }] })
  system('hook_response', { hook_event: 'Stop', outcome: 'success', exit_code: 0 })
  system('hook_response', { hook_event: 'Stop', outcome: 'error', stderr: '没有权限' })
  system('session_title_changed', { title: '新标题' })
  notices.observe({ type: 'user', refusal_retry: true, message: { content: [] } })
  system('model_refusal_no_fallback', { content: 'API Error: 原因' })
  notices.refusal('')
  expect(sent).toMatchObject([
    { title: '想起了 1 条记忆', _meta: { 'kite/recall': [{ path: '/m/a.md' }] } },
    { severity: 'warning', title: 'Stop Hook 出错', description: '没有权限' },
    { sessionUpdate: 'session_info_update', title: '新标题' },
    { title: expect.stringContaining('正在重试') },
    { title: 'Claude 拒绝了这次请求', description: '原因' },
  ])
})

test('a finished turn the CLI calls an error is not reported as one', () => {
  const wrong = { subtype: 'success', is_error: true, result: '做完了', stop_reason: 'end_turn' }
  const reply = { texts: ['做完了'], tools: false }
  expect(stopOf(wrong, reply, 0)).toBe('end_turn')
  expect(stopOf(wrong, { ...reply, tools: true }, 0)).toBeNull()
  expect(stopOf({ ...wrong, api_error: 'connection_failed' }, reply, 0)).toBeNull()
  expect(stopOf({ ...wrong, api_error_status: 429 }, reply, 0)).toBeNull()
  expect(stopOf({ subtype: 'success', stop_reason: 'refusal' }, reply, 0)).toBe('refusal')
  expect(stopOf({ subtype: 'error_max_turns', is_error: true }, reply, 0)).toBe('max_turn_requests')
})
