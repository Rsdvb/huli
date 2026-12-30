import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SubagentSettings } from '@shared/claude-subagents'
import { savingSettings } from '../../../tools/isolation/saving.mjs'
import { limitSubagents } from './subagent-limits'
import { VmClaude } from './vm-settings'

const AT_ONCE = 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS'
const DEPTH = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH'
const MODEL = 'CLAUDE_CODE_SUBAGENT_MODEL'
const FORCE = 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE'
const EFFORT = 'CLAUDE_CODE_SUBAGENT_EFFORT'

const ABOUT = { ownModels: false, ownNames: {}, platform: 'linux' } as const

describe('limitSubagents', () => {
  it('starts from three at once that start none of their own, unless the user says so', () => {
    const env: Record<string, string> = { PATH: '/bin' }
    expect(limitSubagents(env, null, ABOUT)).toEqual({})
    expect(env).toEqual({ PATH: '/bin', [AT_ONCE]: '3', [DEPTH]: '1' })

    const own: Record<string, string> = { [AT_ONCE]: '20', [DEPTH]: '2' }
    limitSubagents(own, {}, ABOUT)
    expect(own).toEqual({ [AT_ONCE]: '20', [DEPTH]: '2' })
  })

  it('puts what is picked in Kite before the same variable of the user', () => {
    const env: Record<string, string> = { claude_code_subagent_model: 'opus', [AT_ONCE]: '20' }
    const run = { subagentModel: 'haiku', subagentsAtOnce: 5, subagentEffort: 'low' } as const
    const over = limitSubagents(env, run, {
      ownModels: false,
      // Claude Code's settings.json goes before its environment, so the flags say it again.
      ownNames: { [MODEL]: 'sonnet', OTHER: '1' },
      platform: 'win32',
    })
    expect(env).toEqual({
      [AT_ONCE]: '5',
      [DEPTH]: '1',
      [MODEL]: 'haiku',
      [FORCE]: '1',
      [EFFORT]: 'low',
    })
    expect(over).toEqual({ [MODEL]: 'haiku' })
  })

  it("leaves Claude Code's own limits when the user asks for them", () => {
    const env: Record<string, string> = {}
    limitSubagents(env, { subagentsAtOnce: null, subagentsNest: true }, ABOUT)
    expect(env).toEqual({})
  })

  it('names no model of Anthropic to another provider', () => {
    const env: Record<string, string> = {}
    limitSubagents(
      env,
      { subagentModel: 'haiku', subagentsAtOnce: 2 },
      { ...ABOUT, ownModels: true },
    )
    expect(env).toEqual({ [AT_ONCE]: '2', [DEPTH]: '1' })
  })
})

describe("a VM's Claude Code", () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  })
  const settingsFile = async (settings: unknown): Promise<string> => {
    const dir = await mkdtemp(path.join(tmpdir(), 'kite-vm-claude-'))
    dirs.push(dir)
    const file = path.join(dir, 'settings.json')
    await writeFile(file, typeof settings === 'string' ? settings : JSON.stringify(settings))
    return file
  }

  it("follows the computer's settings file and its agent's choices, and nothing else of them", async () => {
    const file = await settingsFile({
      autoCompactWindow: 200_000,
      modelSettings: {
        'claude-opus-5-5[1m]': { autoCompactWindow: 300_000 },
        'claude-haiku-5-5': { autoCompactWindow: 5 },
      },
      promptCacheTtl: '1h',
      env: { ANTHROPIC_AUTH_TOKEN: 'secret' },
      hooks: {},
    })
    const run = {
      fallbackModel: 'sonnet',
      budgetUsd: 3,
      budgetAllSessions: false,
      subagentModel: 'haiku',
      subagentsAtOnce: null,
    }
    expect(new VmClaude().read(run, file)).toEqual({
      autoCompactWindow: 200_000,
      modelWindows: { 'claude-opus-5-5': 300_000 },
      promptCacheTtl: '1h',
      subagentModel: 'haiku',
      subagentsAtOnce: null,
    })
  })

  it('reads a changed file again and says nothing of a missing or broken one', async () => {
    const vm = new VmClaude()
    const file = await settingsFile({ promptCacheTtl: '5m' })
    expect(vm.read(null, file)).toEqual({ promptCacheTtl: '5m' })
    await writeFile(file, JSON.stringify({ promptCacheTtl: '1h', autoCompactWindow: 100_000 }))
    await utimes(file, new Date(), new Date(Date.now() + 5000))
    expect(vm.read(null, file)).toEqual({ promptCacheTtl: '1h', autoCompactWindow: 100_000 })
    expect(vm.read(null, await settingsFile('{ broken'))).toEqual({})
    expect(vm.read(null, path.join(path.dirname(file), 'none.json'))).toEqual({})
    expect(vm.read(null, null)).toEqual({})
  })

  it('takes the settings as the flags its CLI knows', () => {
    expect(savingSettings(undefined)).toEqual({ env: { [AT_ONCE]: '3', [DEPTH]: '1' } })
    expect(
      savingSettings({
        subagentsAtOnce: null,
        subagentsNest: true,
        subagentModel: 'haiku',
        subagentEffort: 'xhigh',
        autoCompactWindow: 200_000,
        modelWindows: { 'claude-opus-5-5': 300_000 },
        promptCacheTtl: '1h',
      }),
    ).toEqual({
      autoCompactWindow: 200_000,
      modelSettings: { 'claude-opus-5-5': { autoCompactWindow: 300_000 } },
      promptCacheTtl: '1h',
      env: { [MODEL]: 'haiku', [FORCE]: '1', [EFFORT]: 'xhigh' },
    })
  })

  it('takes nothing that is not one of them', () => {
    expect(
      savingSettings({
        subagentsAtOnce: 1000,
        subagentsNest: 'yes',
        subagentModel: 'a b',
        subagentEffort: 'most',
        autoCompactWindow: 5,
        modelWindows: { 'a b': 300_000, ok: '9' },
        promptCacheTtl: '1d',
        env: { PATH: '/evil' },
        hooks: { Stop: [] },
      }),
    ).toEqual({ env: { [AT_ONCE]: '3', [DEPTH]: '1' } })
    expect(savingSettings([1])).toEqual({ env: { [AT_ONCE]: '3', [DEPTH]: '1' } })
  })

  it("sets the same variables in a VM as in the computer's own sessions", () => {
    const runs: SubagentSettings[] = [
      {},
      { subagentsAtOnce: 8 },
      { subagentsAtOnce: null, subagentsNest: true },
      { subagentModel: 'sonnet', subagentEffort: 'medium', subagentsNest: false },
    ]
    for (const run of runs) {
      const env: Record<string, string> = {}
      limitSubagents(env, run, ABOUT)
      expect(savingSettings(new VmClaude().read(run, null)).env).toEqual(env)
    }
  })
})
