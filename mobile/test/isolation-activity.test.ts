import type { SessionUpdate } from '@agentclientprotocol/sdk/unstable'
import { expect, test } from 'vitest'
import { ISOLATION_AGENT_ID } from '@shared/isolation'
import { applyPatches, threadFromSnapshot, type SessionView } from '@shared/thread'
import { turnDoing, turnWork } from '@shared/turn-phase'
import { createActivity } from '../../tools/isolation/activity.mjs'
import { mapSessionUpdate } from '../../src/agent-host/acp/mapper'
import { newTurnScope } from '../../src/agent-host/session-updates'
import { isolationActivity } from '../src/ui/session/isolationActivity'
import { latestPlan } from '../src/ui/session/turns'
import { toolLabel } from '../src/ui/session/work'

function fixture() {
  const session: SessionView = {
    id: 's',
    agentId: ISOLATION_AGENT_ID as SessionView['agentId'],
    projectPath: '/work',
    acpSessionId: 'guest',
    status: 'running',
    title: null,
    config: [],
    commands: [],
    usage: null,
    error: null,
    turnStartedAt: 1,
    turnStartUsed: null,
    createdAt: 1,
    updatedAt: 1,
    parentId: null,
    origin: 'user',
    subagent: null,
    routine: null,
    queue: [],
    queuePaused: false,
  }
  let thread = threadFromSnapshot({ session, entries: [], seq: 0 })
  const scope = newTurnScope()
  const activity = createActivity({
    session,
    direct: null,
    windows: false,
    surface: null,
    authorized: false,
    report: () => {},
    publish: (event: SessionUpdate) => {
      const { patches } = mapSessionUpdate(event, {
        thread,
        scope,
        now: 1000,
        nextId: () => String(thread.order.length),
        sessionIdFor: () => null,
        replaying: false,
        cancelling: false,
      })
      thread = applyPatches(thread, patches)
    },
  })
  const status = () => isolationActivity(thread)
  const plan = () => latestPlan(thread, null)
  const done = (id: string) =>
    activity.observe({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id }] },
    })
  return { status, plan, done, activity, state: () => thread }
}

test('a real Cage tool stream drives the phone and desktop phases without making guest paths clickable', () => {
  const f = fixture()
  f.activity.tool('x', 'Bash', { description: '解压文件', command: 'unzip private' })
  expect(f.status()).toBe('解压文件')
  expect(turnWork(f.state()).phase).toBe('execute')
  const row = f.state().byId['t:x']
  if (row?.kind !== 'tool') throw Error('expected a command')
  expect(toolLabel(row, null)).toMatchObject({ kind: 'command', target: '解压文件' })
  f.done('x')
  f.activity.tool('a', 'Read', { file_path: '/vm/P1' })
  f.activity.tool('b', 'Read', { file_path: '/vm/P2' })
  expect(f.status()).toBe('2 项并行 · 读取 P2')
  expect(turnWork(f.state())).toMatchObject({ phase: 'read', count: 2 })
  expect(turnDoing(f.state()).detail).toBe('/vm/P2')
  const state = f.state()
  const steered = applyPatches(state, [
    { op: 'entry.add', entry: { kind: 'user', id: 'more', content: [], steered: true } },
  ])
  expect(isolationActivity(steered)).toBe(f.status())
  f.done('b')
  expect(f.status()).toBe('读取 P1')
  f.done('a')
  f.activity.tool('e', 'Edit', { file_path: '/vm/P1' })
  expect(f.state().byId['t:e']).toMatchObject({ toolKind: 'edit', locations: [] })
  f.activity.close()
  expect(f.status()).toBe('隔离环境处理中')
  expect(f.plan().plan).toBeNull()
})

test('real plan updates replace one header plan and completion is not faked on interruption', () => {
  const f = fixture()
  for (const status of ['pending', 'in_progress', 'completed']) {
    f.activity.tool(status, 'TodoWrite', { todos: [{ content: '验证', status }] })
    f.done(status)
    expect(f.plan()).toMatchObject({
      ownTurn: true,
      plan: { items: [{ content: '验证', status }] },
    })
    expect(f.state().order).toHaveLength(1)
  }
  f.activity.tool('new', 'TodoWrite', { todos: [{ content: '后续', status: 'pending' }] })
  f.activity.close()
  expect(f.plan().plan?.items[0]?.status).toBe('completed')
})

test('idle, other agents, approvals, model waits and background work stay distinct', () => {
  const thread = fixture().state()
  const status = (changes: Partial<SessionView>) =>
    isolationActivity({ ...thread, session: { ...thread.session, ...changes } })
  expect(status({ agentId: 'claude-code' as SessionView['agentId'] })).toBeNull()
  expect(status({ status: 'ready' })).toBeNull()
  expect(status({ status: 'awaiting_permission' })).toBe('等待确认')
  expect(status({ modelWait: { attempt: 2 } as SessionView['modelWait'] })).toBe(
    '网络中断，正在自动重试（第 2 次）',
  )
  expect(
    status({
      background: [{ status: 'running', progress: '核对第 2 份' }] as SessionView['background'],
    }),
  ).toBe('核对第 2 份')
})
