import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useKeyboardShortcuts } from '@renderer/app/shortcuts'
import { RecentSwitcher } from '@renderer/app/recent-switcher'
import { TooltipProvider } from '@renderer/components/ui/tooltip'
import { applyLanguage } from '@renderer/lib/i18n'
import { openSession, useViewStore } from '@renderer/stores/view'
import { useSessionsStore } from '@renderer/stores/sessions'
import { seedStores } from './fixtures'

function Page() {
  useKeyboardShortcuts()
  return (
    <TooltipProvider>
      <RecentSwitcher />
    </TooltipProvider>
  )
}

const open = (id: string) =>
  act(() => openSession(id, useSessionsStore.getState().byId[id]!.projectPath))
const now = () => {
  const { main } = useViewStore.getState()
  return main.kind === 'session' ? main.sessionId : null
}
const tab = (shiftKey = false) =>
  act(() => void fireEvent.keyDown(document.body, { key: 'Tab', ctrlKey: true, shiftKey }))
const letGo = () => act(() => void fireEvent.keyUp(document.body, { key: 'Control' }))

beforeEach(() => {
  vi.useFakeTimers()
  applyLanguage('en')
  seedStores()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('goes back and forth between two sessions, and further while Ctrl is held', () => {
  render(<Page />)
  for (const id of ['pinned', 'finished', 'running']) {
    open(id)
    act(() => vi.advanceTimersByTime(1000))
  }
  tab()
  letGo()
  expect(now()).toBe('finished')
  act(() => vi.advanceTimersByTime(1000))
  tab()
  letGo()
  expect(now()).toBe('running')
  act(() => vi.advanceTimersByTime(1000))

  tab()
  expect(screen.queryByRole('listbox')).toBeNull()
  act(() => vi.advanceTimersByTime(200))
  // The archived one, the subagent and the Bot's are left out.
  expect(screen.getAllByRole('option')).toHaveLength(4)
  tab()
  letGo()
  expect(now()).toBe('pinned')

  tab()
  act(() => void fireEvent.keyDown(document.body, { key: 'Escape', ctrlKey: true }))
  letGo()
  expect(now()).toBe('pinned')
})
