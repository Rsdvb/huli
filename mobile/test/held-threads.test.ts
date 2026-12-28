import { beforeEach, expect, it, vi } from 'vitest'
import type { HostLink } from '@shared/remote/link'
import type { PatchBatch, ThreadEntry, ThreadState } from '@shared/thread'
import { dropHeld, heldThread, holdThread } from '../src/heldThreads'
import { readVmLimits } from '../src/limitsRead'

const reply = (id: string) => ({ kind: 'agent', id, markdown: id }) as ThreadEntry

function thread(session: string, ids: string[]): ThreadState {
  return {
    session: { id: session, suggestion: { id: 'x', text: 'next' } },
    order: ids,
    byId: Object.fromEntries(ids.map((id) => [id, reply(id)])),
  } as unknown as ThreadState
}

const at = (thread: ThreadState, seq = 4) => ({ thread, epoch: 'e', seq, older: 7, plan: null })

beforeEach(() => dropHeld())

it('holds a closed session as far as its seq counts, without its predicted prompt', () => {
  const batch = {
    sessionId: 's',
    seq: 5,
    patches: [{ op: 'entry.add', entry: reply('b') }],
  } as PatchBatch
  holdThread('mac', at(thread('s', ['a']), 5), [batch])

  const held = heldThread('mac', 's')
  expect(held).toMatchObject({ epoch: 'e', seq: 5, older: 7 })
  expect(held?.thread.order).toEqual(['a', 'b'])
  expect(held?.thread.session.suggestion).toBeUndefined()
  expect(heldThread('pc', 's')).toBeNull()
})

it('keeps the six sessions closed latest, and none that was read far back', () => {
  for (const id of ['1', '2', '3', '4', '5', '6']) holdThread('mac', at(thread(id, ['a'])))
  holdThread('mac', at(thread('1', ['a', 'b'])))
  holdThread('mac', at(thread('7', ['a'])))
  expect(['1', '2', '3', '7'].map((id) => !!heldThread('mac', id))).toEqual([
    true,
    false,
    true,
    true,
  ])

  const long = Array.from({ length: 1001 }, (_, i) => String(i))
  holdThread('mac', at(thread('1', long)))
  expect(heldThread('mac', '1')).toBeNull()
})

it('forgets a deleted session, and a computer that was unpaired', () => {
  holdThread('mac', at(thread('1', ['a'])))
  holdThread('mac', at(thread('2', ['a'])))
  holdThread('pc', at(thread('1', ['a'])))
  dropHeld('mac', '1')
  expect([heldThread('mac', '1'), !!heldThread('mac', '2')]).toEqual([null, true])
  dropHeld('mac')
  expect([heldThread('mac', '2'), !!heldThread('pc', '1')]).toEqual([null, true])
})

it('asks for the VM limits once in five minutes, and again after a read that failed', async () => {
  vi.useFakeTimers()
  try {
    const request = vi.fn(async () => {})
    const link = { request } as unknown as HostLink
    readVmLimits(link)
    readVmLimits(link)
    expect(request).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5 * 60_000)
    request.mockRejectedValueOnce(new Error('offline'))
    readVmLimits(link)
    await vi.advanceTimersByTimeAsync(0)
    readVmLimits(link)
    expect(request).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})
