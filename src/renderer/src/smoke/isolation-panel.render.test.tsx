// Huli: Settings › Isolation keeps showing an engine update or a VM package that goes on while the
// settings are closed, and how it ended.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IsolationAction, IsolationResult } from '@shared/isolation'
import { IsolationPanel } from '@renderer/features/settings/isolation-panel'
import { isolationPageOpened, useIsolationRun } from '@renderer/features/settings/isolation-run'
import { SettingsContent } from '@renderer/features/settings/settings-page'
import { applyLanguage } from '@renderer/lib/i18n'
import { openSettings } from '@renderer/stores/view'
import { seedStores, settle } from './fixtures'

const engine = { active: 4, rejected: false, alerts: false, checking: false, failed: false }
const { app } = window.kettu
let view: IsolationResult
let finish: (result: IsolationResult) => void
const call = vi.fn((request: IsolationAction): Promise<IsolationResult> =>
  request.action === 'list' ? Promise.resolve(view) : new Promise((resolve) => (finish = resolve)),
)

beforeEach(() => {
  applyLanguage('en')
  seedStores()
  view = { spaces: [], engine }
  call.mockClear()
  window.kettu.app = Object.assign(Object.create(app) as typeof app, { isolation: call })
})

afterEach(() => {
  cleanup()
  isolationPageOpened()()
  useIsolationRun.setState({ data: null, outcome: {}, operation: null })
  window.kettu.app = app
})

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))))
async function open() {
  render(<IsolationPanel />)
  await wait(20)
  await settle()
}
const check = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Check for updates' })
async function startCheck() {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
  await settle()
  await act(async () => void fireEvent.click(check()))
}

it('shows the download again when the settings are opened during it, then the restart', async () => {
  await startCheck()
  expect(screen.getByText('Checking for a compatible release…')).toBeTruthy()
  view = { spaces: [], engine: { ...engine, download: { version: 5, current: 43, total: 100 } } }
  await wait(1100)
  expect(screen.getByText(/Downloading Direct\.5 · 43%/)).toBeTruthy()

  cleanup()
  await open()
  expect(screen.getByText(/Downloading Direct\.5 · 43%/)).toBeTruthy()
  expect(check().disabled).toBe(true)

  view = { spaces: [], engine: { ...engine, next: 5 } }
  await act(async () => finish({ ...view, update: 'saved' }))
  expect(screen.getByText(/To switch to Direct\.5/)).toBeTruthy()
  cleanup()
  await open()
  expect(screen.getByText(/To switch to Direct\.5/)).toBeTruthy()
})

it('shows once how an update ended while the settings were closed', async () => {
  await startCheck()
  cleanup()
  view = { spaces: [], engine: { ...engine, failed: true } }
  await act(async () => finish({ ...view, error: 'release' }))
  await open()
  expect(screen.getAllByText(/Engine update failed/)).toHaveLength(1)
  expect(check().disabled).toBe(false)
  cleanup()
  await open()
  expect(screen.queryByText(/Engine update failed/)).toBeNull()
})

it('shows a VM package another window of Kite started, and holds back other actions', async () => {
  view = { spaces: [], engine, transferring: 'exportVM' }
  await open()
  expect(screen.getByText(/Encrypting/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
  await settle()
  expect(check().disabled).toBe(true)
})

it('says on a Mac that it prepares the engine after a start, then shows the VMs', async () => {
  view = {
    spaces: [],
    activation: 'mac',
    macBuiltin: true,
    installing: { phase: 'extract', current: 0, total: 0 },
  }
  await open()
  expect(screen.getByText(/Verifying and preparing the VM components/)).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Enable/ }).disabled).toBe(true)
  view = { spaces: [{ id: '0123456789', name: 'work', opened: false, state: 'offline' }] }
  await act(async () => void window.dispatchEvent(new Event('focus')))
  await settle()
  expect(screen.getByText('work')).toBeTruthy()
})

it('says that the VMs of another computer are not on this page, until it has one of its own', async () => {
  view = { spaces: [], activation: 'mac', macBuiltin: true }
  await open()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Enable/ }).disabled).toBe(false)
  expect(screen.getByText(/shows only this computer’s/)).toBeTruthy()
  view = { spaces: [] }
  await act(async () => void window.dispatchEvent(new Event('focus')))
  await settle()
  expect(screen.getByText('No virtual machines yet')).toBeTruthy()
  expect(screen.getByText(/shows only this computer’s/)).toBeTruthy()
  view = { spaces: [{ id: '0123456789', name: 'work', opened: false, state: 'offline' }] }
  await act(async () => void window.dispatchEvent(new Event('focus')))
  await settle()
  expect(screen.getByText('work')).toBeTruthy()
  expect(screen.queryByText(/shows only this computer’s/)).toBeNull()
})

it('draws the page on a Mac, and not its title and description alone', async () => {
  expect(window.kettu.platform).toBe('darwin')
  view = { spaces: [], activation: 'mac', macBuiltin: true }
  openSettings('isolation')
  render(<SettingsContent />)
  await wait(20)
  await settle()
  expect(document.querySelector('[data-isolation-setup="mac"]')).not.toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Enable isolation' }).disabled).toBe(
    false,
  )
})
