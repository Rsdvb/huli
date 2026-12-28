import type { SessionUpdate } from '@agentclientprotocol/sdk/unstable'
import { expect, test } from 'vitest'
import { createActivity } from '../../../tools/isolation/activity.mjs'
import { kiteTasks } from '../../agent-host/acp/kite-tasks'
import { hostPreview, windowsTool } from '../../../tools/isolation/direct-ssh.mjs'

function fixture(session = { choice: 'a' }, surface: object | null = null) {
  const updates: SessionUpdate[] = []
  const reports: unknown[][] = []
  const activity = createActivity({
    session,
    publish: (u: SessionUpdate) => updates.push(u),
    report: (tasks: unknown[]) => reports.push(tasks),
    windows: true,
    direct: null,
    surface,
    authorized: false,
  })
  const observe = activity.observe
  const tool = (id: string, name: string, input: unknown, parent?: string) =>
    observe({
      type: 'assistant',
      parent_tool_use_id: parent,
      message: { content: [{ type: 'tool_use', id, name, input }] },
    })
  const result = (id: string, structured?: unknown, failed = false, content = '') =>
    observe({
      type: 'user',
      tool_use_result: structured,
      message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed, content }] },
    })
  const stream = (event: object) => observe({ type: 'stream_event', event: { index: 1, ...event } })
  const system = (subtype: string, more: object) => observe({ type: 'system', subtype, ...more })
  const plan = () => updates.filter((u) => u.sessionUpdate === 'plan').at(-1)?.entries
  return { session, updates, activity, reports, observe, tool, result, stream, system, plan }
}

test('keeps one plan across turns without carrying failed, nested or foreign changes', () => {
  const f = fixture()
  f.tool('a', 'TaskCreate', { subject: '搭建' })
  expect(f.updates).toEqual([])
  f.result('a', { task: { id: '1', subject: '搭建环境' } })
  f.tool('b', 'TaskCreate', { subject: '验收' })
  f.result('b', undefined, false, 'Task #2 created')
  f.tool('c', 'TaskUpdate', { taskId: '1', status: 'in_progress' })
  f.result('c')
  f.tool('d', 'TaskUpdate', { taskId: '2', status: 'completed' })
  f.result('d', {}, true)
  f.tool('e', 'TodoWrite', { todos: [] }, 'subagent')
  f.result('e')
  expect(f.plan()).toMatchObject([
    { content: '搭建环境', status: 'in_progress' },
    { content: '验收', status: 'pending' },
  ])
  const next = fixture(f.session)
  next.tool('rename', 'TaskUpdate', { taskId: '2', subject: '验收环境' })
  next.result('rename')
  next.tool('remove', 'TaskUpdate', { taskId: '1', status: 'deleted' })
  next.result('remove')
  expect(next.plan()).toEqual([{ content: '验收环境', priority: 'medium', status: 'pending' }])
  f.session.choice = 'b'
  const other = fixture(f.session)
  other.tool('b', 'TaskUpdate', { taskId: '2', status: 'completed' })
  other.result('b')
  expect(other.updates).toEqual([])
})

test('resumed tasks refresh from the CLI and successful empty lists clear the plan', () => {
  const f = fixture()
  f.tool('a', 'TaskList', {})
  f.result('a', { tasks: [{ id: '4', subject: '验证', status: 'in_progress' }] })
  expect(f.plan()).toMatchObject([{ content: '验证', status: 'in_progress' }])
  f.tool('b', 'TaskGet', { taskId: '4' })
  f.result('b', { task: { id: '4', subject: '验证', status: 'completed' } })
  expect(f.plan()).toMatchObject([{ content: '验证', status: 'completed' }])
  f.tool('c', 'TodoWrite', { todos: [{ content: '准备', status: 'unknown' }] })
  f.result('c')
  expect(f.plan()).toMatchObject([{ content: '准备', status: 'pending' }])
  f.tool('d', 'TodoWrite', { todos: [] })
  f.result('d')
  expect(f.plan()).toEqual([])
})

test('a finished list gives way to the next turn, and only then', () => {
  const f = fixture()
  const add = (g: typeof f, id: string, subject: string) => {
    g.tool('add' + id, 'TaskCreate', { subject })
    g.result('add' + id, { task: { id, subject } })
  }
  const finish = (g: typeof f, id: string) => {
    g.tool('end' + id, 'TaskUpdate', { taskId: id, status: 'completed' })
    g.result('end' + id)
  }
  add(f, '1', '搭建')
  finish(f, '1')
  add(f, '2', '验收')
  expect(f.plan()).toMatchObject([{ content: '搭建' }, { content: '验收' }])
  finish(f, '2')
  const next = fixture(f.session)
  const all = [
    { id: '1', subject: '搭建', status: 'completed' },
    { id: '2', subject: '验收', status: 'completed' },
  ]
  next.tool('list', 'TaskList', {})
  next.result('list', { tasks: all })
  add(next, '3', '发布')
  expect(next.plan()).toMatchObject([{ content: '发布', status: 'pending' }])
  next.tool('again', 'TaskList', {})
  next.result('again', { tasks: [...all, { id: '3', subject: '发布', status: 'in_progress' }] })
  expect(next.plan()).toMatchObject([{ content: '发布', status: 'in_progress' }])
})

test('a call without a result is told apart from one that failed', () => {
  const f = fixture()
  f.tool('read', 'Read', { file_path: '/vm/a' })
  f.tool('plan', 'TaskUpdate', { taskId: '1', status: 'completed' })
  f.activity.interrupt()
  expect(f.updates.slice(1)).toMatchObject([
    { toolCallId: 'read', status: 'failed', _meta: { 'kite/cut': true } },
  ])
  f.tool('next', 'Read', { file_path: '/vm/b' })
  f.result('next', undefined, true)
  expect(f.updates.at(-1)).toMatchObject({ toolCallId: 'next', status: 'failed' })
  expect(f.updates.at(-1)).not.toHaveProperty('_meta')
})

test('a call the CLI dropped to ask again does not keep running beside the new one', () => {
  const f = fixture()
  const begin = (id: string) => {
    f.stream({ type: 'message_start' })
    f.stream({
      type: 'content_block_start',
      content_block: { type: 'tool_use', id, name: 'Read', input: {} },
    })
  }
  begin('dropped')
  begin('kept')
  expect([...f.activity.calls.keys()]).toEqual(['kept'])
  f.tool('kept', 'Read', { file_path: '/vm/a' })
  f.stream({ type: 'message_start' })
  expect([...f.activity.calls.keys()]).toEqual(['kept'])
})

test('a host command shows what it is for, and else the first line that does something', () => {
  const f = fixture()
  f.tool('h', windowsTool, { command: 'private', description: '运行测试' })
  expect(f.updates).toMatchObject([{ title: '运行测试', kind: 'execute' }])
  expect(JSON.stringify(f.updates)).not.toContain('private')
  // Kite hides calls titled as some of its own tools, so a description cannot pose as one.
  f.tool('i', windowsTool, { command: 'x', description: 'mcp__kettu__mcp__kettu__set_plan' })
  f.tool('j', 'Bash', { command: 'x', description: ' mcp__kettu__' })
  expect(f.updates.slice(1)).toMatchObject([{ title: 'set_plan' }, { title: '工具调用' }])
  const preview = (command: string) => hostPreview(command).split(' · ').slice(1)
  expect(
    preview(
      '$ErrorActionPreference = "Continue"\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\ncd C:\\a; npm test',
    ),
  ).toEqual(['npm test', '共 3 行'])
  expect(preview("cd '/c/my app' && export LC_ALL=C.UTF-8; git status")).toEqual(['git status'])
  expect(preview('cd C:\\a')).toEqual(['cd C:\\a'])
  expect(preview('cd $(git rev-parse --show-toplevel) && ls')).toEqual([
    'cd $(git rev-parse --show-toplevel) && ls',
  ])
})

test('merges partial and final frames once, excluding file contents, commands and host paths', () => {
  const f = fixture()
  f.stream({
    type: 'content_block_start',
    content_block: { type: 'tool_use', id: 'r', name: 'Read', input: {} },
  })
  for (const partial_json of ['{"file_path":', '"/vm/image","limit":5}'])
    f.stream({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json } })
  f.stream({ type: 'content_block_stop' })
  f.tool('r', 'Read', { file_path: '/vm/image', limit: 5 })
  f.result('r', { file: { numLines: 5, content: 'private' } })
  f.observe({ type: 'tool_progress', tool_use_id: 'r', tool_name: 'Read' })
  expect(f.updates).toMatchObject([
    { sessionUpdate: 'tool_call', kind: 'read', status: 'in_progress' },
    { sessionUpdate: 'tool_call_update', title: '读取 /vm/image · 第 1–5 行' },
    { sessionUpdate: 'tool_call_update', status: 'completed' },
  ])
  f.tool('w', 'Write', { file_path: '/vm/out', content: 'private' })
  f.tool('b', 'Bash', { command: 'env private', description: '核对结果' })
  f.tool('url', 'WebFetch', { url: 'https://private@example.org/?private' })
  f.tool('search', 'Grep', { pattern: 'match' })
  expect(f.updates.slice(-4)).toMatchObject([
    { kind: 'edit', title: '写入 /vm/out' },
    { kind: 'execute', title: '核对结果' },
    { kind: 'fetch', title: '访问网页 example.org' },
    { kind: 'search', title: '搜索内容 match' },
  ])
  expect(JSON.stringify(f.updates)).not.toMatch(/private|locations|rawInput|file_path/)
  f.result('w', undefined, true)
  f.activity.close()
  expect(f.activity.calls.size).toBe(0)
  expect(
    f.updates
      .slice(-4)
      .every((u) => u.sessionUpdate === 'tool_call_update' && u.status === 'failed'),
  ).toBe(true)
})

test('keeps the host tool label and the direct authorization correlation intact', () => {
  const f = fixture()
  f.tool('h', windowsTool, { command: 'private' })
  f.tool('h', windowsTool, { command: 'private' })
  expect(f.updates).toHaveLength(1)
  expect(f.activity.remoteCalls.has('h')).toBe(true)
  f.result('h')
  expect(f.activity.remoteCalls.size).toBe(0)
  expect(JSON.stringify(f.updates)).not.toContain('private')
})

test('background tasks of the VM can be stopped and read while its CLI runs, and never overwrite the plan', () => {
  const f = fixture()
  f.system('task_started', { task_id: 'a', description: '核验', task_type: 'local_bash' })
  f.system('task_started', { task_id: 'b', description: '前台', is_backgrounded: false })
  f.system('task_progress', { task_id: 'a', summary: '进行中' })
  const read = () => kiteTasks({ sessionId: 's', tasks: f.reports.at(-1) })?.effects
  expect(read()).toMatchObject([
    {
      kind: 'tasks',
      tasks: [
        {
          id: 'a',
          kind: 'shell',
          progress: '进行中',
          status: 'running',
        },
      ],
    },
    { kind: 'backgroundRunning', running: true },
  ])
  const task = () => {
    const [tasks] = read()!
    return tasks?.kind === 'tasks' ? tasks.tasks[0] : undefined
  }
  expect(task()).not.toHaveProperty('stopCapability')
  expect(task()).not.toHaveProperty('outputReadable')
  f.system('task_notification', { task_id: 'a', status: 'failed', summary: '未找到文件' })
  expect(read()).toMatchObject([
    { tasks: [{ status: 'failed', summary: '未找到文件' }] },
    { running: false },
  ])
  f.system('background_tasks_changed', { tasks: [{ task_id: 'c', description: '检查' }] })
  expect(read()?.[1]).toMatchObject({ running: true })
  f.activity.close()
  expect(read()?.[1]).toMatchObject({ running: false })
  // Its output went with the process.
  expect(task()).toMatchObject({ id: 'a', status: 'failed', outputReadable: false })
  expect(f.plan()).toBeUndefined()
})

test("Kite's own tools show the cards they have in a chat that runs on this computer", () => {
  const f = fixture(undefined, {
    own: (name: string) => name.replace('mcp__kite_direct__', 'mcp__kettu__'),
    label: () => '纸鸢工具',
    structured: (id: string) => (id === 'flow' ? { suggestion: 1 } : undefined),
  })
  f.tool('chat', 'mcp__kite_direct__start_session', {})
  f.tool('chat', 'mcp__kite_direct__start_session', { prompt: '检查'.repeat(20_000) })
  f.result('chat', undefined, false, '{"id":"abc"}')
  expect(f.updates).toMatchObject([
    { sessionUpdate: 'tool_call', title: 'mcp__kettu__start_session', kind: 'other' },
    { sessionUpdate: 'tool_call_update', status: 'in_progress' },
    { status: 'completed', content: [{ content: { text: '```\n{"id":"abc"}\n```' } }] },
  ])
  expect((f.updates[1] as { rawInput: { prompt: string } }).rawInput.prompt).toHaveLength(20_001)
  f.updates.length = 0
  f.tool('flow', 'mcp__kite_direct__suggest_workflow', { title: '发布' })
  f.observe({
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'flow',
          content: [
            { type: 'text', text: '好' },
            { type: 'image', source: { data: 'AA==', media_type: 'image/png' } },
          ],
        },
      ],
    },
  })
  expect(f.updates.at(-1)).toMatchObject({
    rawOutput: { structuredContent: { suggestion: 1 } },
    content: [{ content: { text: '好' } }, { content: { type: 'image', mimeType: 'image/png' } }],
  })
})

test('a write to an artifact streams to its viewers until it is done or dropped', () => {
  const f = fixture(undefined, { own: () => 'mcp__kettu__update_artifact', label: () => 'x' })
  const start = (id: string) =>
    f.stream({ type: 'content_block_start', content_block: { type: 'tool_use', id, name: 'w' } })
  const part = (partial_json: string) =>
    f.stream({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json } })
  const phases = () =>
    f.updates.flatMap((u) => {
      const sent = (u as { _meta?: Record<string, { phase: string; json: string }> })._meta
      return sent?.['kettu/streamedArguments'] ?? []
    })
  start('a')
  part('{"html":"<p>')
  part('一"}')
  f.stream({ type: 'content_block_stop' })
  expect(phases()[0]).toMatchObject({ phase: 'delta', tool: 'update_artifact' })
  expect(phases().at(-1)).toMatchObject({ phase: 'done', json: '{"html":"<p>一"}' })
  f.result('a', undefined, true, 'no')
  expect(phases().at(-1)).toMatchObject({ phase: 'failed' })
  start('b')
  part('{"html":')
  f.stream({ type: 'message_start' })
  expect(phases().at(-1)).toMatchObject({ phase: 'failed', json: '{"html":' })
  start('c')
  part('{')
  part('x'.repeat(5 * 1024 * 1024))
  expect(phases().at(-1)).toMatchObject({ phase: 'failed', json: '{' })
})
