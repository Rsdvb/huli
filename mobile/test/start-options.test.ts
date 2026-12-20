import { describe, expect, it } from 'vitest'
import type { AgentOptions } from '@shared/agent-host'
import type { ConfigOption } from '@shared/thread'
import { optionOf, startConfig, startValues } from '../src/startOptions'

function option(id: string, category: ConfigOption['category'], values: string[]): ConfigOption {
  return {
    id,
    category,
    name: id,
    type: 'select',
    value: values[0]!,
    choices: values.map((value) => ({ value, name: value })),
  }
}

const model = option('model', 'model', ['plain', 'reason', 'limited'])
const effort = option('reasoning_effort', 'thought_level', ['medium', 'high', 'xhigh'])
const limited = option('reasoning_effort', 'thought_level', ['low', 'high'])
const entry: AgentOptions = {
  agentId: 'codex',
  config: [model],
  levels: { reason: effort, limited },
  noLevels: ['plain'],
  remembered: {},
  observedAt: 1,
}

describe('new session effort on the phone', () => {
  it.each(['reasoning_effort', 'thought_level', 'effort'])(
    'adds a model-specific %s missing from the last session',
    (id) => {
      const e = { ...entry, levels: { reason: { ...effort, id } } }
      const picks = { model: 'reason', [id]: 'xhigh' }
      expect(optionOf(startConfig(e, picks), 'thought_level')?.value).toBe('xhigh')
      expect(startValues(e, picks)).toEqual(picks)
      expect(entry.config).toEqual([model])
    },
  )

  it('does not send a stale selection to a model with no levels', () => {
    const e = { ...entry, config: [model, effort], remembered: { reasoning_effort: 'high' } }
    expect(startConfig(e, { model: 'plain', reasoning_effort: 'xhigh' })).toEqual([model])
    expect(startValues(e, { model: 'plain', reasoning_effort: 'xhigh' })).toEqual({
      model: 'plain',
    })
  })

  it('uses the nearest supported lower effort after a model change', () => {
    const picks = { model: 'limited', reasoning_effort: 'xhigh' }
    expect(startValues(entry, picks)).toEqual({ model: 'limited', reasoning_effort: 'high' })
    expect(optionOf(startConfig(entry, picks), 'thought_level')?.choices).toEqual(limited.choices)
  })

  it('sends an explicit choice even when it equals the previous default', () => {
    const e = { ...entry, config: [model, effort], remembered: { reasoning_effort: 'high' } }
    const picks = { model: 'reason', reasoning_effort: 'medium' }
    expect(startValues(e, picks)).toEqual(picks)
  })

  it('honors remembered per-model choices and legacy options without a model map', () => {
    const e = { ...entry, remembered: { model: 'reason', reasoning_effort: 'xhigh' } }
    expect(startValues(e, {})).toEqual(e.remembered)
    expect(
      startValues({ ...entry, config: [effort], levels: {} }, { reasoning_effort: 'high' }),
    ).toEqual({ reasoning_effort: 'high' })
  })
})
