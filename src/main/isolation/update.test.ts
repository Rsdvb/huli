// What the isolation page is told of an engine update while it runs, whenever the page asks.

import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'

type Done = (error: Error | null, stdout: Buffer) => void
const calls: { args: string[]; stdout: EventEmitter; done: Done }[] = []
const asset = { id: 42, size: 2000, digest: 'a'.repeat(64), version: 5 }
const showMessageBox = vi.fn(async () => ({ response: 1 }))
const stageEngine = vi.fn(async () => {})

vi.mock('electron', () => ({
  app: { getPath: () => '.' },
  dialog: { showMessageBox: () => showMessageBox() },
  safeStorage: { isAsyncEncryptionAvailable: async () => true },
}))
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, done: Done) => {
    const stdout = new EventEmitter()
    calls.push({ args, stdout, done })
    return { stdout, stdin: { end: () => {} } }
  },
}))
vi.mock('./release', () => ({ builtIn: 3, findAsset: () => asset, stageEngine }))
vi.mock('./runtime', () => ({
  bundledRuntime: () => ({ root: 'root', bundle: 'bundle' }),
  engine: async () => 'engine',
}))
vi.mock('./profile', () => ({ privateDirectory: async () => {} }))

const owner = { isDestroyed: () => false } as never

async function started() {
  vi.resetModules()
  const update = await import('./update')
  const result = update.changeEngine(owner, false).then(
    (value) => value,
    (e: Error) => e.message,
  )
  await vi.waitFor(() => expect(calls).toHaveLength(1))
  return { ...update, result }
}

beforeEach(() => {
  calls.length = 0
  vi.clearAllMocks()
})

it('tells of the check, how much is downloaded, the verification and the restart to come', async () => {
  let staged = () => {}
  stageEngine.mockImplementationOnce(() => new Promise<void>((resolve) => (staged = resolve)))
  const { updateInfo, result } = await started()
  expect(updateInfo()).toMatchObject({ active: 3, checking: true })

  calls[0]!.done(null, Buffer.from('[]'))
  await vi.waitFor(() => expect(calls).toHaveLength(2))
  expect(updateInfo()).toMatchObject({
    checking: false,
    download: { version: 5, current: 0, total: 2000 },
  })
  calls[1]!.stdout.emit('data', Buffer.alloc(500))
  expect(updateInfo().download?.current).toBe(500)
  calls[1]!.stdout.emit('data', Buffer.alloc(1500))
  calls[1]!.done(null, Buffer.alloc(2000))
  await vi.waitFor(() => expect(stageEngine).toHaveBeenCalled())
  expect(updateInfo().download).toEqual({ version: 5, current: 2000, total: 2000 })

  staged()
  expect(await result).toBe('saved')
  expect(updateInfo()).toMatchObject({ next: 5, checking: false, failed: false })
  expect(updateInfo().download).toBeUndefined()
})

it('keeps a failed download for a page that opens later, until the next check', async () => {
  const { updateInfo, changeEngine, result } = await started()
  calls[0]!.done(null, Buffer.from('[]'))
  await vi.waitFor(() => expect(calls).toHaveLength(2))
  calls[1]!.done(Error('network'), Buffer.alloc(0))
  expect(await result).toBe('release')
  expect(updateInfo()).toMatchObject({ failed: true, checking: false, available: 5 })
  expect(updateInfo().download).toBeUndefined()

  showMessageBox.mockResolvedValueOnce({ response: 0 })
  const again = changeEngine(owner, false)
  await vi.waitFor(() => expect(calls).toHaveLength(3))
  calls[2]!.done(null, Buffer.from('[]'))
  expect(await again).toBe('cancelled')
  expect(updateInfo()).toMatchObject({ failed: false, available: 5 })
})
