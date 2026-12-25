import { afterEach, expect, it, vi } from 'vitest'
import { newSessionWarmup } from '../src/newSessionWarmup'

afterEach(() => {
  vi.useRealTimers()
})
const params = () => ({
  agentId: 'codex' as const,
  projectPath: null,
  options: { reasoning_effort: 'xhigh' },
})

it('does not launch a second session if the first send precedes warmup', () => {
  vi.useFakeTimers()
  const request = vi.fn()
  const warm = newSessionWarmup({ request })
  warm.type(params)
  warm.cancelTimer()
  vi.advanceTimersByTime(500)
  expect(request).not.toHaveBeenCalled()
})

it('prepares once without the draft, and discards a late unused session', async () => {
  vi.useFakeTimers()
  let done!: (value: unknown) => void
  const request = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve
        }),
    )
    .mockResolvedValue(null)
  const ready = vi.fn()
  const warm = newSessionWarmup({ request }, ready)
  warm.type(params)
  warm.type(params)
  await vi.advanceTimersByTimeAsync(250)
  warm.type(params)
  expect(request).toHaveBeenCalledExactlyOnceWith('sessions.prepare', params())
  warm.dispose()
  done({ id: 'warm', prepared: {} })
  await vi.advanceTimersByTimeAsync(500)
  expect(request).toHaveBeenLastCalledWith('sessions.discard', { sessionId: 'warm' })
  expect(ready).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledTimes(2)
})

it('does not discard a session already adopted by create, even after leaving the screen', async () => {
  vi.useFakeTimers()
  const request = vi.fn().mockResolvedValue({ id: 'live' })
  const warm = newSessionWarmup({ request })
  warm.type(params)
  await vi.advanceTimersByTimeAsync(500)
  warm.dispose()
  await vi.advanceTimersByTimeAsync(500)
  expect(request).toHaveBeenCalledTimes(1)
})

it('takes the latest choices without postponing preparation on every keystroke', async () => {
  vi.useFakeTimers()
  const request = vi.fn().mockResolvedValue({ id: 'ready' })
  const warm = newSessionWarmup({ request })
  warm.type(params)
  await vi.advanceTimersByTimeAsync(160)
  const newer = () => ({ ...params(), options: { reasoning_effort: 'high' } })
  warm.type(newer)
  await vi.advanceTimersByTimeAsync(40)
  expect(request).toHaveBeenCalledExactlyOnceWith('sessions.prepare', newer())
  warm.type(params)
  await vi.advanceTimersByTimeAsync(6000)
  expect(request).toHaveBeenCalledTimes(1)
  warm.dispose()
})

it('can prepare on later typing after a failure, without a background retry loop', async () => {
  vi.useFakeTimers()
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ id: 'ok', prepared: {} })
  const ready = vi.fn()
  const warm = newSessionWarmup({ request }, ready)
  warm.type(params)
  await vi.advanceTimersByTimeAsync(201)
  warm.type(params)
  await vi.advanceTimersByTimeAsync(6_000)
  expect(request).toHaveBeenCalledTimes(1)
  warm.type(params)
  await vi.advanceTimersByTimeAsync(201)
  expect(request).toHaveBeenCalledTimes(2)
  expect(ready).toHaveBeenCalledExactlyOnceWith({ id: 'ok', prepared: {} })
  warm.dispose()
})
