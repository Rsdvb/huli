// Huli: Kite's own cases of agent-options.json, kept when Kettu trimmed agent-options.test.ts: a
// session with an API provider profile keeps its values apart from the agent's own, and they
// survive a reload of the file. A plain unit test, here because a root agent-host test must pair
// with a module of its name.

import { describe, expect, it } from 'vitest'
import type { ConfigOption } from '@shared/thread'
import { AgentOptionsStore, type AgentOptionsFile } from '../agent-options'
import type { JsonFile } from '../storage'

function modelOption(value: string): ConfigOption {
  return {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    value,
    choices: [
      { value: 'default', name: 'Default (recommended)', shownAs: 'opus' },
      { value: 'opus', name: 'Opus 5.5' },
      { value: 'sonnet', name: 'Sonnet 5.5' },
      { value: 'haiku', name: 'Haiku 5.5' },
      { value: 'claude-fable-5-2', name: 'Fable 5.2' },
      { value: 'claude-opus-4-8', name: 'Opus 4.8' },
    ],
  }
}

function store(): { options: AgentOptionsStore; saved: AgentOptionsFile[] } {
  const saved: AgentOptionsFile[] = []
  const file = {
    load: async () => ({ version: 1, agents: {} }),
    save: (data: AgentOptionsFile) => saved.push(structuredClone(data)),
    flush: async () => {},
  } as unknown as JsonFile<AgentOptionsFile>
  const options = new AgentOptionsStore({ file, changed: () => {}, now: () => 1 })
  options.started('claude-code', [modelOption('default')])
  return { options, saved }
}

const modelOf = (options: AgentOptionsStore): ConfigOption =>
  options.get('claude-code')!.config.find((o) => o.id === 'model')!

describe('the values a session with an API provider profile starts with', () => {
  const kimi: ConfigOption = {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    value: 'kimi-k2',
    choices: [{ value: 'kimi-k2', name: 'kimi-k2' }],
  }

  it("neither replaces nor drops the agent's own remembered model, and keeps its own", () => {
    const { options } = store()
    options.chose('claude-code', modelOption('default'), 'sonnet', [modelOption('sonnet')])
    options.started('claude-code', [modelOption('default')], '/repo')
    expect(options.started('claude-code', [kimi], '/repo', undefined, undefined, 'kimi')).toEqual(
      [],
    )
    options.chose('claude-code', kimi, 'kimi-k2', [kimi], undefined, 'kimi')
    expect(options.rememberedOf('claude-code')).toEqual({ model: 'sonnet' })
    expect(options.rememberedOf('claude-code', 'kimi')).toEqual({ model: 'kimi-k2' })
    expect(modelOf(options).choices).toEqual(modelOption('default').choices)
    // The agent's own next session finds the folder as its own last one left it.
    expect(options.started('claude-code', [modelOption('default')], '/repo')).toEqual([])
    expect(options.rememberedOf('claude-code')).toEqual({ model: 'sonnet' })
  })

  it('keeps the profile values across a reload', async () => {
    const { options, saved } = store()
    options.started('claude-code', [kimi], '/repo', undefined, undefined, 'kimi')
    options.chose('claude-code', kimi, 'kimi-k2', [kimi], undefined, 'kimi')
    const file = {
      load: async () => saved.at(-1)!,
      save: () => {},
      flush: async () => {},
    } as unknown as JsonFile<AgentOptionsFile>
    const reloaded = new AgentOptionsStore({ file, changed: () => {} })
    await reloaded.load()
    expect(reloaded.rememberedOf('claude-code', 'kimi')).toEqual({ model: 'kimi-k2' })
  })
})
