import { expect, test, vi } from 'vitest'
import {
  awake,
  ensureEnvironment,
  modelOptions,
  readModels,
  refreshCatalog,
} from '../../../tools/isolation/models.mjs'
import { Rooms } from '../../../tools/isolation/rooms.mjs'
import { guestWorkspace } from '../../../tools/isolation/workspaces.mjs'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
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

test('overlapping reads for one VM keep the original result and release the reservation', async () => {
  const choice = 'cage-' + 'c'.repeat(24)
  const session = { id: 'draft', choice, readState: '' }
  const bridge = {
    rooms: new Rooms(),
    sessions: new Map([[session.id, session]]),
    discover: vi.fn(async () => [{ value: 'default' }]),
    call: vi.fn(async () => on),
  }
  const services = {
    selectAccount: () => ({ profile: 'work', selector: 'account', value: choice }),
    catalogFile: () => '',
  }
  await Promise.all([
    refreshCatalog(bridge, session, services, true),
    refreshCatalog(bridge, session, services, true),
  ])
  expect(session.readState).toBe('ready')
  expect(bridge.call).toHaveBeenCalledTimes(1)
  expect(bridge.discover).toHaveBeenCalledTimes(1)
  expect(bridge.rooms.busy).toBe(false)
  // A chat that is just starting there goes first.
  const leave = await bridge.rooms.enter('work')
  const read = refreshCatalog(bridge, session, services, true)
  await new Promise((done) => setTimeout(done, 5))
  expect(bridge.discover).toHaveBeenCalledTimes(1)
  leave!()
  await read
  expect(bridge.discover).toHaveBeenCalledTimes(2)
  expect(bridge.rooms.busy).toBe(false)
})

test('a stopped VM shows the last list of its own account instead of presets', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kite-catalogs-'))
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const read = async (choice: string, rows: unknown, more = {}) => {
    const session = { id: 'chat', choice, model: 'default', effort: 'auto', ...more }
    await refreshCatalog(
      {
        rooms: new Rooms(),
        sessions: new Map([[session.id, session]]),
        discover: async (_: unknown, { report }: { report: (state: string) => void }) => {
          if (!rows) report('stopped')
          return rows
        },
      },
      session,
      {
        selectAccount: () => ({ profile: 'work', selector: 'account', value: choice }),
        catalogFile: (value: string) => join(dir, 'catalogs', value + '.json'),
      },
    )
    return session as typeof session & { readState: string; catalog?: { stale?: boolean } }
  }
  const [mine, other] = ['a', 'b'].map((c) => 'cage-' + c.repeat(24)) as [string, string]
  const live = await read(mine, [
    { value: 'default', resolvedModel: 'claude-opus-5-6' },
    { value: 'opus', displayName: 'Opus 5.6', supportedEffortLevels: ['high'], extra: 'secret' },
  ])
  expect(live.readState).toBe('ready')
  const later = await read(mine, undefined, { used: true, model: 'opus', effort: 'high' })
  expect(modelOptions(later)).toEqual(modelOptions(live))
  expect(later).toMatchObject({ readState: 'stopped', model: 'opus', effort: 'high' })
  expect(later.catalog!.stale).toBe(true)
  expect(readFileSync(join(dir, 'catalogs', mine + '.json'), 'utf8')).not.toContain('secret')
  // Another account never borrows the list, and an unusable reply keeps the one saved.
  expect((await read(other, undefined)).catalog).toBeUndefined()
  expect(modelOptions(await read(mine, [{ value: '--bad' }]))).toEqual(modelOptions(live))
  writeFileSync(join(dir, 'catalogs', mine + '.json'), '{')
  expect((await read(mine, undefined)).catalog).toBeUndefined()
})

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

test('a manual start joins a passive read without waking a discarded draft', async () => {
  for (const keep of [true, false]) {
    const choice = 'cage-' + 'e'.repeat(24)
    const session = { id: 'draft', choice, readState: '' }
    const bridge = {
      rooms: new Rooms(),
      sessions: new Map([[session.id, session]]),
      discover: vi
        .fn()
        .mockImplementationOnce(async (_, { report }) => report('offline'))
        .mockResolvedValue([{ value: 'default' }]),
      call: vi.fn(async () => on),
    }
    const services = {
      selectAccount: () => ({ profile: 'work', selector: 'account', value: choice }),
      catalogFile: () => '',
    }
    const probe = refreshCatalog(bridge, session, services)
    const start = refreshCatalog(bridge, session, services, true)
    const second = refreshCatalog(bridge, session, services, true)
    if (!keep) bridge.sessions.clear()
    await second
    expect(session.readState).toBe(keep ? 'ready' : '')
    await Promise.all([probe, start])
    expect(bridge.call).toHaveBeenCalledTimes(keep ? 1 : 0)
    expect(bridge.rooms.busy).toBe(false)
  }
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

test('the engine start unlocks, and only its own end makes a lock final', async () => {
  const locked = { ...on, account_locked: true }
  let end = () => {}
  const start = vi.fn(() => new Promise<boolean>((done) => (end = () => done(true))))
  const call = vi
    .fn()
    .mockRejectedValueOnce(Error('no service'))
    .mockRejectedValueOnce(Error('no service'))
    .mockResolvedValueOnce(locked)
    .mockResolvedValueOnce({ ...on, ready: false, job: { kind: 'start', running: true } })
    .mockResolvedValue(on)
  expect(await ensureEnvironment({ call, start, current, wait })).toBe('ready')
  expect(start).toHaveBeenCalledTimes(1)
  expect(call.mock.calls.every(([k]) => k === 'status')).toBe(true)
  end()
  // The user's own lock: the start ends and it is still locked.
  const refused = vi.fn(async () => false)
  const still = vi.fn().mockResolvedValue(locked)
  const pause = () => new Promise<void>((done) => setTimeout(done, 1))
  expect(await ensureEnvironment({ call: still, start: refused, current, wait: pause })).toBe(
    'locked',
  )
  expect(refused).toHaveBeenCalledTimes(1)
})

test('a VM the engine before an update still runs is told of, not started again', async () => {
  const other = Object.assign(Error('other engine'), { otherEngine: true })
  const call = vi.fn().mockRejectedValue(other)
  const power = vi.fn(async () => true)
  const update = vi.fn()
  await expect(awake({ power, update, cli: '' }, {}, 'work', {}, call)).rejects.toBe(other)
  await expect(ensureEnvironment({ call, start: power, current, wait })).rejects.toBe(other)
  expect(power).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
})

test('reading models unlocks a VM that runs, and never starts one', async () => {
  const start = vi.fn(async () => true)
  const states: string[] = []
  const read = (data: object) =>
    readModels(
      { profile: 'work', selector: 'account' },
      {
        ...{ cli: '', env: () => ({}), status: () => [], approved: () => false, start },
        ...{ call: async () => data, current: () => true, report: (s: string) => states.push(s) },
      },
    )
  await read({ account_locked: true, vm_running: false })
  await read({ ...off })
  expect(start).not.toHaveBeenCalled()
  await read({ account_locked: true, vm_running: true })
  expect(start).toHaveBeenCalledTimes(1)
  expect(states.filter((s) => s !== 'offline')).toEqual(['locked', 'stopped', 'locked'])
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

test('selection joins a boot, waits for the gate and tolerates transient controller errors', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce({ ...on, ready: false })
    .mockRejectedValueOnce(Error('controller restarting'))
    .mockResolvedValueOnce({ ...on, network_open: false })
    .mockResolvedValueOnce(on)
  expect(await ensureEnvironment({ call, current, wait })).toBe('ready')
  expect(call.mock.calls.map(([k]) => k)).toEqual(Array(4).fill('status'))
})

test('a delayed start outlives 32 polls and never submits another mutation', async () => {
  let attempts = 0
  const call = vi.fn(async (op: string) => {
    if (op === 'initialization.status') return setup
    if (op === 'environment.start') return {}
    if (!attempts++) return off
    if (attempts < 36) return { job: { kind: 'start', running: true }, network_error: 'temporary' }
    return on
  })
  expect(await ensureEnvironment({ call, current, wait })).toBe('ready')
  expect(call.mock.calls.filter(([k]) => k === 'environment.start')).toHaveLength(1)
})
