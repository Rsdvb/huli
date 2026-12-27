import type { SessionUpdate } from '@agentclientprotocol/sdk/unstable'
import { expect, test } from 'vitest'
import { createActivity } from '../../../tools/isolation/activity.mjs'
import { kiteTasks } from '../../agent-host/acp/kite-tasks'
import { windowsTool } from '../../../tools/isolation/direct-ssh.mjs'

function fixture(session = { choice: 'a' }) {
  const updates: SessionUpdate[] = []
  const reports: unknown[][] = []
  const activity = createActivity({
    session,
    publish: (u: SessionUpdate) => updates.push(u),
    report: (tasks: unknown[]) => reports.push(tasks),
    windows: true,
    direct: null,
    surface: null,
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

test('Kite background task notifications are read only, bounded to the stream, and never overwrite the plan', () => {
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
          stopCapability: 'none',
          outputReadable: false,
        },
      ],
    },
    { kind: 'backgroundRunning', running: true },
  ])
  f.system('task_notification', { task_id: 'a', status: 'failed', summary: '未找到文件' })
  expect(read()).toMatchObject([
    { tasks: [{ status: 'failed', summary: '未找到文件' }] },
    { running: false },
  ])
  f.system('background_tasks_changed', { tasks: [{ task_id: 'c', description: '检查' }] })
  expect(read()?.[1]).toMatchObject({ running: true })
  f.activity.close()
  expect(read()?.[1]).toMatchObject({ running: false })
  expect(f.plan()).toBeUndefined()
})
