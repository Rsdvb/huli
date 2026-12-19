import { beforeEach, expect, it, vi } from 'vitest'
import {
  loadComputersFrom,
  loadDeviceKeyFrom,
  loadPairingFrom,
  type PairingKeyValueStore,
} from '../src/pairingStore'

const getItem = vi.fn<(key: string) => Promise<string | null>>()
const setItem = vi.fn<(key: string, value: string) => Promise<void>>()
const deleteItem = vi.fn<(key: string) => Promise<void>>()
const store: PairingKeyValueStore = { getItem, setItem, deleteItem }

const host = { id: 'desktop', hostKey: btoa('h'.repeat(32)), addresses: [] }
const saved = { active: host.id, hosts: [host] }
beforeEach(() => {
  vi.resetAllMocks()
  getItem.mockResolvedValue(null)
})

it('retries a locked store without creating a new identity or losing the pairing', async () => {
  const key = vi.fn(async () => 'existing')
  getItem.mockRejectedValueOnce(new Error('locked'))
  await expect(loadPairingFrom(store, key)).rejects.toThrow('locked')
  expect(key).not.toHaveBeenCalled()
  getItem.mockResolvedValueOnce(JSON.stringify({ v: 1, ...saved }))
  await expect(loadPairingFrom(store, key)).resolves.toEqual({ saved, key: 'existing' })
  expect(key).toHaveBeenCalledWith(false)
  expect(setItem).not.toHaveBeenCalled()
  expect(deleteItem).not.toHaveBeenCalled()
})

it('only allows key creation for a genuinely empty store', async () => {
  const key = vi.fn(async () => 'new')
  await expect(loadPairingFrom(store, key)).resolves.toEqual({
    saved: { active: null, hosts: [] },
    key: 'new',
  })
  expect(key).toHaveBeenCalledWith(true)
  getItem.mockResolvedValueOnce('')
  await expect(loadDeviceKeyFrom(store)).rejects.toThrow()
})

it.each(['{', 'null', '{"hosts":[{}]}', '{"v":1,"hosts":[null]}'])(
  'keeps unreadable records intact (%s)',
  async (raw) => {
    getItem.mockResolvedValueOnce(raw)
    await expect(loadComputersFrom(store)).rejects.toThrow()
    expect(getItem).toHaveBeenCalledTimes(1)
    expect(setItem).not.toHaveBeenCalled()
    expect(deleteItem).not.toHaveBeenCalled()
  },
)

it('does not silently discard an unreadable legacy pairing', async () => {
  getItem.mockResolvedValueOnce(null).mockResolvedValueOnce('garbled')
  await expect(loadComputersFrom(store)).rejects.toThrow()
  expect(deleteItem).not.toHaveBeenCalled()
})
