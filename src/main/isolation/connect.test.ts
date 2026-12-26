import { expect, test, vi } from 'vitest'
import { ensureEnvironment } from '../../../tools/isolation/models.mjs'
import { guestWorkspace } from '../../../tools/isolation/workspaces.mjs'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('the collection stays outside the mount, including while a workspace is replaced', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kite-collection-')))
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'projects')
  mkdirSync(root)
  expect(guestWorkspace(root, 'a'.repeat(64), null, dir)).toBe(root)
  writeFileSync(join(root, '整理清单.md'), 'collection')
  expect(guestWorkspace(root, 'a'.repeat(64), null, dir, false)).toBeUndefined()
  const work = guestWorkspace(root, 'a'.repeat(64), null, dir)
  expect(work.startsWith(root)).toBe(false)
  expect(guestWorkspace(root, 'a'.repeat(64), null, dir, false)).toBe(work)
  expect(guestWorkspace(root, 'b'.repeat(64), null, dir)).not.toBe(work)
  rmSync(work, { recursive: true })
  symlinkSync(root, work, 'junction')
  expect(() => guestWorkspace(root, 'a'.repeat(64), null, dir)).toThrow()
})

const on = {
  ready: true,
  vm_running: true,
  network_open: true,
  safety: { gate: { mode: 'open', policy_verified: true, until: '2099-01-01T00:00:00Z' } },
}
const off = { vm_running: false }
const setup = { prepared: true, required: false }
const wait = async () => {}
const current = () => true

test('only an owner start may wake a stopped, initialized VM and only once', async () => {
  const call = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ service_ready: true })
    .mockResolvedValueOnce(off)
    .mockResolvedValueOnce(setup)
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ job: { running: true } })
    .mockResolvedValueOnce(on)
  expect(await ensureEnvironment({ call, current, wait })).toBe('ready')
  expect(call.mock.calls.map(([k]) => k)).toEqual([
    'status',
    'service.start',
    'status',
    'initialization.status',
    'environment.start',
    'status',
    'status',
  ])
})

test('never installs, unlocks, overrides paused networking, or starts after a selection change', async () => {
  for (const [data, reason] of [
    [{ account_locked: true }, 'locked'],
    [{ ...off, network_paused: true }, 'network'],
    [{ ...off, environment_update_required: true }, 'setup'],
    [{ ...off, storage_missing: true }, 'storage'],
    [{ ...on, storage_recovery: { required: true } }, 'storage'],
    [{ ...on, network_paused: true }, 'network'],
    [{ ...on, safety: {} }, 'network'],
    [on, 'ready'],
  ] as const) {
    const call = vi.fn().mockResolvedValue(data)
    expect(await ensureEnvironment({ call, current, wait })).toBe(reason)
    expect(call).toHaveBeenCalledTimes(1)
  }
  for (const data of [{ ...setup, desktop_active: true }, { ...setup, required: true }, {}]) {
    const call = vi.fn().mockResolvedValueOnce(off).mockResolvedValueOnce(data)
    expect(await ensureEnvironment({ call, current, wait })).toBe('setup')
    expect(call).toHaveBeenCalledTimes(2)
  }
  const call = vi.fn().mockResolvedValueOnce(off).mockResolvedValueOnce(setup)
  expect(await ensureEnvironment({ call, current: () => call.mock.calls.length < 2, wait })).toBe(
    'changed',
  )
  expect(call).toHaveBeenCalledTimes(2)
})

test('a start stops polling when the user switches VM or stops it from the workbench', async () => {
  const starting = { job: { kind: 'start', running: true } }
  const call = vi.fn().mockResolvedValueOnce(starting).mockResolvedValueOnce(on)
  expect(await ensureEnvironment({ call, current: () => call.mock.calls.length < 2, wait })).toBe(
    'changed',
  )
  const stop = vi
    .fn()
    .mockResolvedValueOnce(starting)
    .mockResolvedValueOnce({ job: { kind: 'stop', running: true } })
    .mockResolvedValue(on)
  expect(await ensureEnvironment({ call: stop, current, wait })).toBe('busy')
  expect(stop).toHaveBeenCalledTimes(2)
})
