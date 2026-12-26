import { expect, test, vi } from 'vitest'
import { ISOLATION_AGENT_ID as agentId } from '@shared/isolation'
import { environmentId as vm, isolationDraft } from '../src/isolationDraft'
import { preparedOptions, startConfig, startValues } from '../src/startOptions'
import type { HostParams } from '@shared/agent-host'
const choiceA = 'cage-' + '1'.repeat(24)
const choiceB = 'cage-' + '2'.repeat(24)
type Params = HostParams<'sessions.prepare'>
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
