import { expect, test, vi } from 'vitest'
import { ISOLATION_AGENT_ID as agentId } from '@shared/isolation'
import { environmentId as vm, isolationDraft } from '../src/isolationDraft'
import { preparedOptions, startConfig, startValues } from '../src/startOptions'
import type { AgentStatus, HostParams } from '@shared/agent-host'
import { currentPlan, planAccounts } from '../src/isolationPlans'
const choiceA = 'cage-' + '1'.repeat(24)
const choiceB = 'cage-' + '2'.repeat(24)

test('mobile keeps VM accounts separate and never translates an expired reading into zero', () => {
  const agent = {
    id: agentId,
    limits: [],
    isolationPlans: [choiceA, choiceB].map((key, i) => ({
      key,
      name: 'VM ' + i,
      limits: [
        { window: 'five_hour', usedPercent: i ? 77 : 0, observedAt: 10, resetsAt: i ? 20 : 40 },
      ],
    })),
  } as unknown as AgentStatus
  const rows = planAccounts(agent, 30)
  expect(rows.map((row) => row.guest?.key)).toEqual([choiceA, choiceB])
  expect(rows[0]?.limits[0]?.usedPercent).toBe(0)
  expect(rows[1]?.limits).toEqual([])
  expect(rows[1]?.guest?.notice).toBe('unavailable')
  const opened = rows[0]!.guest!
  expect(currentPlan({ ...opened, notice: 'cached' }, 41)).toMatchObject({
    limits: [],
    notice: 'unavailable',
  })
  expect(opened.limits[0]?.usedPercent).toBe(0)
  expect(planAccounts({ ...agent, disabled: true }, 30)).toEqual([])
})
type Params = HostParams<'sessions.prepare'>
test('only explicit opt-in starts the selected guest, keeping the same draft and grants', async () => {
  const request = vi.fn(async (method: string, p: unknown) => {
    if (method === 'sessions.isolationConnect')
      return response({
        agentId,
        projectPath: null,
        options: { [vm]: choiceB, model: 'default', effort: 'auto' },
      }).prepared.config
    const next = response(p as Params)
    return {
      ...next,
      prepared: {
        ...next.prepared,
        config: next.prepared.config.map((o) =>
          o.id === vm ? { ...o, description: 'kite-vm:stopped' } : o,
        ),
      },
    }
  })
  const draft = isolationDraft({ request }, { projectPath: null })
  await draft.refresh()
  await draft.connect()
  expect(draft.read().busy).toBe(false)
  expect(request).toHaveBeenCalledTimes(1)
  await draft.select(vm, choiceA)
  expect(request).toHaveBeenCalledTimes(2)
  await draft.select(vm, choiceB, true)
  expect(request).toHaveBeenLastCalledWith('sessions.isolationConnect', {
    sessionId: 'draft',
    choice: choiceB,
  })
  expect(draft.read().summary?.id).toBe('draft')
})
test('a failed model read keeps the draft and two taps only submit one request', async () => {
  const request = vi.fn(async (method: string, p: unknown) => {
    if (method === 'sessions.isolationConnect') throw Error('offline')
    return response(p as Params)
  })
  const draft = isolationDraft({ request }, { projectPath: null })
  await draft.select(vm, choiceB)
  await Promise.all([draft.connect(), draft.connect()])
  expect(request).toHaveBeenCalledTimes(2)
  expect(draft.read().summary?.id).toBe('draft')
  expect(draft.read().notice).toBeTruthy()
  expect(draft.read().error).toBeUndefined()
})
test('closing during a VM start discards immediately and ignores the late reply', async () => {
  let release = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const request = vi.fn(async (method: string, p: unknown) => {
    if (method === 'sessions.isolationConnect') return pending
    return response(p as Params)
  })
  const draft = isolationDraft({ request }, { projectPath: null })
  await draft.select(vm, choiceA)
  const running = draft.connect()
  await Promise.resolve()
  expect(request).toHaveBeenCalledTimes(2)
  draft.dispose()
  expect(request).toHaveBeenLastCalledWith('sessions.discard', { sessionId: 'draft' })
  release()
  await running
  expect(request).toHaveBeenCalledTimes(3)
})

test('a draft disposed before prepare replies still releases the returned session once', async () => {
  const request = vi.fn(async (_method: string, p: unknown) => response(p as Params))
  const draft = isolationDraft({ request }, { projectPath: null })
  const preparing = draft.refresh()
  await Promise.resolve()
  draft.dispose()
  await preparing
  await Promise.resolve()
  expect(request).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenLastCalledWith('sessions.discard', { sessionId: 'draft' })
})

function response({ options }: Params) {
  const row = (id: string, category: string, values: string[]) => ({
    id,
    name: id,
    type: 'select',
    category,
    value: options?.[id],
    choices: values.map((value) => ({ value, name: value })),
  })
  return {
    id: 'draft',
    agentId,
    prepared: {
      config: [
        row(vm, 'model_config', ['cage-default', choiceA, choiceB]),
        row(
          'model',
          'model',
          options?.[vm] === choiceB ? ['default', 'claude-live'] : ['default', 'preset'],
        ),
        row(
          'effort',
          'thought_level',
          options?.model === 'claude-live' ? ['auto', 'high', 'max'] : ['auto'],
        ),
      ],
      openedAt: 2,
      notices: [],
    },
  }
}
test('a live VM replaces the generic cache, with matching levels and explicit first-send values', async () => {
  const request = vi.fn(async (_method: string, p: unknown) => response(p as Params))
  const draft = isolationDraft({ request }, { projectPath: null })
  await draft.refresh()
  const cached = preparedOptions(undefined, draft.read().summary, null)!
  expect(preparedOptions(cached, undefined, null)).toBeUndefined()
  await draft.select(vm, choiceB)
  await draft.select('model', 'claude-live')
  await draft.select('effort', 'max')
  await draft.select(vm, choiceB, true)
  await draft.select('model', 'claude-live')
  const live = preparedOptions(cached, draft.read().summary, null)!
  expect(
    startConfig(live, {})
      .find((o) => o.id === 'effort')
      ?.choices?.map((o) => o.value),
  ).toEqual(['auto', 'high', 'max'])
  expect(startValues(live, {})).toEqual({ [vm]: choiceB, model: 'claude-live', effort: 'max' })
  await draft.select(vm, choiceA)
  expect(startValues(preparedOptions(cached, draft.read().summary, null)!, {})).toEqual({
    [vm]: choiceA,
    model: 'default',
    effort: 'auto',
  })
  draft.dispose()
  await Promise.resolve()
  expect(request).toHaveBeenLastCalledWith('sessions.discard', { sessionId: 'draft' })
})
test('a late reply cannot repopulate a different VM and a dropped link never leaves stale choices active', async () => {
  let release = () => {}
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  let offline = false
  const draft = isolationDraft(
    {
      request: async (_, p) => {
        if (offline) throw Error('offline')
        const req = p as Params
        if (req.options?.[vm] === choiceA) await wait
        return response(req)
      },
    },
    { projectPath: null },
  )
  const a = draft.select(vm, choiceA)
  await Promise.resolve()
  const b = draft.select(vm, choiceB)
  release()
  await Promise.all([a, b])
  expect(draft.read().summary?.prepared?.config[0]?.value).toBe(choiceB)
  offline = true
  await draft.refresh()
  expect(draft.read()).toEqual({ busy: false, error: 'offline' })
})

test('environment names are never translated as reasoning or permission choices', async () => {
  const { optionName } = await import('../src/ui/session/optionText')
  for (const name of ['Max', 'Auto', 'High', 'Full Access']) expect(optionName(name, vm)).toBe(name)
  expect(optionName('Max', 'effort')).toBe('最高')
})

test('mobile honors the latest auto-start choice while the selected VM is still being confirmed', async () => {
  for (const enabled of [true, false]) {
    const request = vi.fn(async (method: string, p: unknown) => {
      if (method === 'sessions.isolationConnect')
        return response({ agentId, projectPath: null, options: { [vm]: choiceA } }).prepared.config
      const next = response(p as Params)
      return {
        ...next,
        prepared: {
          ...next.prepared,
          config: next.prepared.config.map((o) =>
            o.id === vm ? { ...o, description: 'kite-vm:starting' } : o,
          ),
        },
      }
    })
    const draft = isolationDraft({ request }, { projectPath: null })
    const pending = draft.select(vm, choiceA, !enabled)
    await draft.setAutoStart(enabled)
    await pending
    expect(
      request.mock.calls.filter(([method]) => method === 'sessions.isolationConnect'),
    ).toHaveLength(enabled ? 1 : 0)
  }
})
