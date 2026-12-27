import { beforeEach, expect, it, vi } from 'vitest'
import { WindowClipboard } from './clipboard'
import { parseNative, Selections } from './policy'
import type { Surface } from './surface'
import type { Platform } from './platform'

const api = vi.hoisted(() => ({
  dialog: vi.fn(),
  call: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  confirm: vi.fn(),
}))
vi.mock('electron', () => ({ dialog: { showMessageBox: api.dialog } }))
vi.mock('./runtime', () => ({ activeRuntime: () => ({ helper: 'ok' }), agentCall: api.call }))
vi.mock('./files', () => ({ confirm: api.confirm }))
vi.mock('./clipboard-policy', async (original) => ({
  ...(await original<typeof import('./clipboard-policy')>()),
  clipboardPolicy: api.read,
  setClipboardPolicy: api.save,
}))

const connection = 'a'.repeat(64)
const revision = parseNative({ action: 'clipboardRevision', connection_id: connection })
const win = {
  isFocused: () => true,
  isVisible: () => true,
  isDestroyed: () => false,
  getTitle: () => 'VM',
}
const fixture = () =>
  new WindowClipboard(
    win as unknown as Surface,
    'config',
    { request: async () => 23 } as unknown as Platform,
    new Selections(),
  )
beforeEach(() => {
  vi.resetAllMocks()
  api.read.mockResolvedValue({ token: 't', mode: 'allow' })
  api.call.mockResolvedValue({ mode: 'local', connection_id: connection })
  api.confirm.mockResolvedValue(false)
})
it('restores local consent after closing, revokes it live, and ignores it for a remote peer', async () => {
  const clipboard = fixture()
  expect(await clipboard.invoke(revision)).toBe(23)
  expect(await fixture().invoke(revision)).toBe(23)
  api.read.mockResolvedValue({ token: 't', mode: 'deny' })
  clipboard.reset()
  expect(await clipboard.invoke(revision)).toBe(-1)
  expect(api.dialog).not.toHaveBeenCalled()
  expect(api.confirm).not.toHaveBeenCalled()
  api.read.mockResolvedValue({ token: 't', mode: 'allow' })
  api.call.mockResolvedValue({ mode: 'remote', connection_id: connection })
  expect(await fixture().invoke(revision)).toBe(-1)
  expect(api.confirm).toHaveBeenCalledOnce()
})
it('asks once per connection and persists only a deliberate permanent decision', async () => {
  api.read.mockResolvedValue({ token: 't', mode: 'ask' })
  api.dialog.mockResolvedValueOnce({ response: 1 }).mockResolvedValueOnce({ response: 2 })
  const c = fixture()
  expect(await Promise.all([c.invoke(revision), c.invoke(revision)])).toEqual([23, 23])
  expect(api.dialog).toHaveBeenCalledOnce()
  expect(api.save).not.toHaveBeenCalled()
  c.reset()
  expect(await c.invoke(revision)).toBe(23)
  expect(api.save).toHaveBeenCalledWith('config', 't', 'allow', expect.any(Function))
})
it('does not save after switching away during confirmation', async () => {
  api.read.mockResolvedValue({ token: 't', mode: 'ask' })
  const c = fixture()
  api.dialog.mockImplementation(async () => {
    c.reset()
    return { response: 2 }
  })
  expect(await c.invoke(revision)).toBe(-1)
  expect(api.save).not.toHaveBeenCalled()
})
