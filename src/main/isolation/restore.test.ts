// What Settings › Isolation is told while the engine of an earlier opt-in is still being checked
// after Kite starts.

import { expect, it, vi } from 'vitest'

const hold = vi.hoisted(() => ({ release: () => {} }))
vi.mock('electron', () => ({ app: {}, dialog: {} }))
vi.mock('./runtime', () => ({
  shippingRuntime: () => ({ root: 'root', bundle: 'bundle' }),
  publishRuntime: vi.fn(),
}))
vi.mock('./update', () => ({}))
// The opt-in's marker is the first thing a restore reads; it stays unread until the test lets go.
vi.mock('node:fs/promises', () => ({
  lstat: () =>
    new Promise((_resolve, reject) => {
      hold.release = () => reject(Error('ENOENT'))
    }),
}))
import { restoreIsolation, waitForRestore } from './activation'

it('lets a page show that it prepares the engine, and an action wait for it', async () => {
  const { platform } = process
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  try {
    expect(await waitForRestore(0)).toBeUndefined()
    const restored = restoreIsolation()
    expect(await waitForRestore(5)).toMatchObject({
      spaces: [],
      activation: 'mac',
      installing: { phase: 'extract' },
    })

    const action = vi.fn()
    const waiting = waitForRestore().then(action)
    const page = waitForRestore(60_000)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(action).not.toHaveBeenCalled()
    hold.release()
    await Promise.all([restored, waiting])
    expect(await page).toBeUndefined()
    expect(action).toHaveBeenCalledWith(undefined)
  } finally {
    Object.defineProperty(process, 'platform', { value: platform })
  }
})
