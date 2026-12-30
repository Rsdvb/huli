// Huli: the sub-agent rows of a Claude Code agent's page, and what they leave in the settings.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ClaudeRunSettings } from '@shared/settings'
import { ClaudeSubagentRows } from '@renderer/features/settings/claude-subagent-rows'
import { applyLanguage } from '@renderer/lib/i18n'
import { useSettingsStore } from '@renderer/stores/settings-store'
import { seedStores, settle } from './fixtures'

beforeEach(() => {
  applyLanguage('en')
  seedStores()
})

afterEach(cleanup)

const runs = () => useSettingsStore.getState().settings.general.claudeRuns

function show(run?: Partial<ClaudeRunSettings>) {
  const { settings } = useSettingsStore.getState()
  const kept = { fallbackModel: null, budgetUsd: null, budgetAllSessions: false, ...run }
  const patches: unknown[] = []
  useSettingsStore.setState({
    settings: {
      ...settings,
      general: { ...settings.general, claudeRuns: run ? { 'claude-code': kept } : {} },
    },
    update: async (patch) => {
      patches.push(patch)
      const now = useSettingsStore.getState().settings
      useSettingsStore.setState({
        settings: { ...now, general: { ...now.general, ...patch.general } } as typeof now,
      })
    },
  })
  render(<ClaudeSubagentRows agentId="claude-code" models={[]} />)
  return patches
}

const flip = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: 'Sub-agents may start sub-agents' }))
  })
  await settle()
}

it('shows the default of three at once and keeps nothing for an agent at the defaults', async () => {
  show()
  expect(screen.getByText('3 (default)')).toBeTruthy()
  expect(screen.getAllByText('Up to Claude Code')).toHaveLength(2)
  await flip()
  expect(runs()).toEqual({
    'claude-code': {
      fallbackModel: null,
      budgetUsd: null,
      budgetAllSessions: false,
      subagentsNest: true,
    },
  })
  await flip()
  expect(runs()).toEqual({})
})

it('shows what was picked, and keeps the other run settings when it changes', async () => {
  show({
    budgetUsd: 2,
    subagentsAtOnce: 7,
    subagentModel: 'claude-opus-4-7',
    subagentEffort: 'low',
  })
  expect(screen.getByText('7')).toBeTruthy()
  expect(screen.getByText('Opus 4.7')).toBeTruthy()
  expect(screen.getByText('Low')).toBeTruthy()
  await flip()
  expect(runs()['claude-code']).toMatchObject({
    budgetUsd: 2,
    subagentsAtOnce: 7,
    subagentModel: 'claude-opus-4-7',
    subagentEffort: 'low',
    subagentsNest: true,
  })
})
