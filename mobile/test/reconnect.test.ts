import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { listenForWakeups } from '../src/wakeups'

const env = {
  ip: vi.fn(async () => '10.0.0.1'),
  network: { type: 'wifi', isConnected: true },
  app: { currentState: 'active', addEventListener: vi.fn() },
  net: vi.fn(),
  push: vi.fn(),
}
const wake = vi.fn()
let stop: () => void
function change(state: string) {
  env.app.currentState = state
  env.app.addEventListener.mock.calls[0]![1](state)
}
beforeEach(async () => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  env.ip.mockResolvedValue('10.0.0.1')
  env.network = { type: 'wifi', isConnected: true }
  env.app.currentState = 'active'
  for (const fn of [env.app.addEventListener, env.net, env.push])
    fn.mockReturnValue({ remove: vi.fn() })
  stop = listenForWakeups(wake, {
    address: env.ip,
    inFront: () => env.app.currentState === 'active',
    network: async () => env.network,
    onApp: (listener) => env.app.addEventListener('change', listener),
    onNetwork: env.net,
    onPush: env.push,
  })
  await vi.advanceTimersByTimeAsync(0)
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

it('coalesces a foreground and a new IP into one network wake', async () => {
  change('background')
  env.ip.mockResolvedValueOnce('10.0.0.2')
  change('active')
  await vi.advanceTimersByTimeAsync(200)
  expect(wake.mock.calls).toEqual([['network']])
  expect(vi.getTimerCount()).toBe(0)
})
it('a concurrent listener wakes once; later real changes are still delivered', async () => {
  change('active')
  const net = env.net.mock.calls[0]![0]
  net({ ...env.network, type: 'cellular' })
  await vi.advanceTimersByTimeAsync(200)
  expect(wake.mock.calls).toEqual([['network']])
  net(env.network)
  await vi.advanceTimersByTimeAsync(0)
  env.ip.mockResolvedValueOnce('10.0.0.9')
  net(env.network)
  await vi.advanceTimersByTimeAsync(0)
  expect(wake.mock.calls).toEqual([['network'], ['network'], ['network']])
})
it('absorbs a late network kind notification for the foreground IP change', async () => {
  change('background')
  env.network = { type: 'cellular', isConnected: true }
  env.ip.mockResolvedValue('10.0.0.8')
  change('active')
  await vi.advanceTimersByTimeAsync(220)
  env.net.mock.calls[0]![0](env.network)
  await vi.advanceTimersByTimeAsync(0)
  expect(wake.mock.calls).toEqual([['network']])
})
it('upgrades a bounded foreground wake when a late lookup confirms a new IP', async () => {
  const ip = Promise.withResolvers<string>()
  env.ip.mockReturnValueOnce(ip.promise)
  change('active')
  await vi.advanceTimersByTimeAsync(100)
  ip.resolve('10.0.0.3')
  await vi.advanceTimersByTimeAsync(0)
  expect(wake.mock.calls).toEqual([['foreground'], ['network']])
})
it.each(['kind', 'ip', 'offline'])(
  'remembers a background %s change after refreshing the baseline',
  async (changeBy) => {
    change('background')
    if (changeBy === 'kind') env.network.type = 'cellular'
    if (changeBy === 'ip') env.ip.mockResolvedValue('10.0.0.9')
    if (changeBy === 'offline') env.network.isConnected = false
    env.net.mock.calls[0]![0](env.network)
    await vi.advanceTimersByTimeAsync(200)
    expect(wake).not.toHaveBeenCalled()
    change('active')
    expect(wake.mock.calls).toEqual([['network']])
    await vi.advanceTimersByTimeAsync(200)
    change('background')
    change('active')
    await vi.advanceTimersByTimeAsync(200)
    expect(wake.mock.calls).toEqual([['network'], ['foreground']])
  },
)
it.each([true, false])('only upgrades a late network lookup on change (%s)', async (changed) => {
  change('background')
  const ip = Promise.withResolvers<string>()
  env.ip.mockReturnValueOnce(ip.promise)
  if (changed) env.network.type = 'cellular'
  change('active')
  await vi.advanceTimersByTimeAsync(120)
  expect(wake.mock.calls).toEqual([['foreground']])
  ip.resolve('10.0.0.1')
  await vi.advanceTimersByTimeAsync(0)
  env.net.mock.calls[0]![0](env.network)
  await vi.advanceTimersByTimeAsync(0)
  expect(wake.mock.calls).toEqual(changed ? [['foreground'], ['network']] : [['foreground']])
})
it('does not wake after disposal, backgrounding or stale reads', async () => {
  change('active')
  change('background')
  env.push.mock.calls[0]![0]()
  await vi.advanceTimersByTimeAsync(200)
  change('active')
  stop()
  await vi.advanceTimersByTimeAsync(200)
  expect(wake).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
