import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createFleet, type FleetComputer } from '../src/fleetCore'
import { shareWakeups, type WakeReason } from '../src/wakeups'
import type { SavedHost } from '../src/savedHost'

const f = {
  key: vi.fn(),
  link: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  watch: vi.fn(),
  stop: vi.fn(),
}
let currentFleet: ReadonlyMap<string, FleetComputer> = new Map()
const snapshot = () => currentFleet
const { syncFleet, wakeFleet } = createFleet({
  store: {
    get: snapshot,
    set: (update) => {
      currentFleet = update(currentFleet)
    },
  },
  saved: () => undefined,
  deviceKey: f.key,
  linkTo: f.link,
  readLists: f.read,
  writeLists: f.write,
  followAppPace: () => () => {},
  watchWakeups: f.watch,
  readFolders: async () => [],
  offlineAfter: 5000,
})
function link() {
  let state!: (event: unknown) => void
  let emit!: (event: unknown) => void
  return {
    start: vi.fn(),
    stop: vi.fn(),
    networkChanged: vi.fn(),
    reconnectNow: vi.fn(),
    onState: (callback: typeof state) => {
      state = callback
      return () => {}
    },
    onHostEvent: (callback: typeof emit) => {
      emit = callback
      return () => {}
    },
    connected: (session: number) =>
      state({ kind: 'connected', session, welcome: { features: [] } }),
    event: (value: unknown) => emit(value),
    request: vi.fn().mockResolvedValue([]),
  }
}
const hosts = ['one', 'two'].map((id) => ({ id }) as SavedHost)
const pump = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  f.key.mockResolvedValue({})
  f.read.mockResolvedValue(null)
  f.write.mockResolvedValue(undefined)
  f.watch.mockReturnValue(f.stop)
})
afterEach(() => {
  syncFleet([], null, false)
  vi.useRealTimers()
})

it('shares a single native network observer through active computer changes', () => {
  const stop = vi.fn()
  const start = vi
    .fn<(listener: (reason: WakeReason) => void) => () => void>()
    .mockReturnValue(stop)
  const subscribe = shareWakeups(start)
  const active = vi.fn()
  const other = vi.fn()
  const off1 = subscribe(active)
  const off2 = subscribe(other)
  expect(start).toHaveBeenCalledOnce()
  const notify = start.mock.calls[0]![0]
  notify('network')
  off1()
  expect(stop).not.toHaveBeenCalled()
  notify('foreground')
  expect(active.mock.calls).toEqual([['network']])
  expect(other.mock.calls).toEqual([['network'], ['foreground']])
  off2()
  expect(stop).toHaveBeenCalledOnce()
})

it('rechecks all light links on a real network change without reconnecting them on pushes', async () => {
  const one = link(),
    two = link()
  f.link.mockReturnValueOnce(one).mockReturnValueOnce(two)
  syncFleet(hosts, null, true)
  await pump()
  syncFleet(hosts, null, true)
  expect(f.watch).toHaveBeenCalledOnce()
  const wake = f.watch.mock.calls[0]![0]
  wake('push')
  expect(one.reconnectNow).not.toHaveBeenCalled()
  wake('network')
  expect(one.networkChanged).toHaveBeenCalledOnce()
  expect(two.networkChanged).toHaveBeenCalledOnce()
  syncFleet(hosts, 'one', true)
  wake('foreground')
  expect(one.reconnectNow).not.toHaveBeenCalled()
  expect(two.reconnectNow).toHaveBeenCalledWith(expect.objectContaining({ compare: false }))
  syncFleet([], null, false)
  expect(f.stop).toHaveBeenCalledOnce()
})
it('retries a locked key store for all computers without generating a replacement key', async () => {
  f.key.mockRejectedValueOnce(new Error('locked'))
  f.link.mockImplementation(link)
  syncFleet(hosts, null, true)
  await pump()
  expect(snapshot().get('one')?.state).toBe('offline')
  expect(f.key.mock.calls).toEqual([[false]])
  wakeFleet()
  wakeFleet()
  await pump()
  expect(f.key.mock.calls).toEqual([[false], [false]])
  expect(f.link).toHaveBeenCalledTimes(2)
})
it('drops an old network response and preserves live edits and removals during refresh', async () => {
  const current = link()
  f.link.mockReturnValue(current)
  const old = Promise.withResolvers<unknown[]>()
  const slow = Promise.withResolvers<unknown[]>()
  current.request
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 'new', title: 'old' }, { id: 'deleted' }])
    .mockReturnValueOnce(slow.promise)
  syncFleet(hosts, 'two', true)
  await pump()
  current.connected(1)
  current.connected(2)
  expect(current.request.mock.calls[0]![2].aborted).toBe(true)
  await pump()
  current.event({ type: 'session.summary', summary: { id: 'new', title: 'edited' } })
  current.event({ type: 'session.removed', sessionId: 'deleted' })
  current.event({ type: 'projects.changed', projects: [{ id: 'project' }] })
  slow.resolve([])
  await pump()
  old.resolve([{ id: 'stale' }])
  await pump()
  const computer = snapshot().get('one')!
  expect([...computer.sessions.values()]).toEqual([{ id: 'new', title: 'edited' }])
  expect(computer.projects).toEqual([{ id: 'project' }])
  await vi.advanceTimersByTimeAsync(1600)
  expect(f.write).toHaveBeenCalledOnce()
})
