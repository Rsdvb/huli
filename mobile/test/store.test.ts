import { beforeEach, expect, it, vi } from 'vitest'
import * as SecureStore from 'expo-secure-store'
import { loadComputers, loadDeviceKey, loadPairing } from '../src/store'

vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}))

const read = vi.mocked(SecureStore.getItemAsync)
const host = { id: 'desktop', hostKey: btoa('h'.repeat(32)), addresses: [] }
const saved = { active: host.id, hosts: [host] }
beforeEach(() => {
  vi.resetAllMocks()
  read.mockResolvedValue(null)
})

it('retries a locked store without creating a new identity or losing the pairing', async () => {
  const key = vi.fn(async () => 'existing')
  read.mockRejectedValueOnce(new Error('locked'))
  await expect(loadPairing(key)).rejects.toThrow('locked')
  expect(key).not.toHaveBeenCalled()
  read.mockResolvedValueOnce(JSON.stringify({ v: 1, ...saved }))
  await expect(loadPairing(key)).resolves.toEqual({ saved, key: 'existing' })
  expect(key).toHaveBeenCalledWith(false)
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled()
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled()
})

it('only allows key creation for a genuinely empty store', async () => {
  const key = vi.fn(async () => 'new')
  await expect(loadPairing(key)).resolves.toEqual({
    saved: { active: null, hosts: [] },
    key: 'new',
  })
  expect(key).toHaveBeenCalledWith(true)
  read.mockResolvedValueOnce('')
  await expect(loadDeviceKey()).rejects.toThrow()
})

it.each(['{', 'null', '{"hosts":[{}]}', '{"v":1,"hosts":[null]}'])(
  'keeps unreadable records intact (%s)',
  async (raw) => {
    read.mockResolvedValueOnce(raw)
    await expect(loadComputers()).rejects.toThrow()
    expect(read).toHaveBeenCalledTimes(1)
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled()
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled()
  },
)

it('does not silently discard an unreadable legacy pairing', async () => {
  read.mockResolvedValueOnce(null).mockResolvedValueOnce('garbled')
  await expect(loadComputers()).rejects.toThrow()
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled()
})
