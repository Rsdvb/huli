import { afterEach, expect, it, vi } from 'vitest'
import { startTestHost, type TestHost } from '../testing/harness'
import { inThreadWorker } from '../testing/thread-worker'
import type { ThreadReply } from './protocol'
import type { ThreadWorker } from './store'

let host: TestHost | null = null

afterEach(async () => {
  await host?.stop()
  host = null
})

interface Write {
  replace: boolean
  ok: boolean
}

/**
 * The worker, with every write refused as a full disk refuses it while `full` says so. A refusal
 * is answered in its turn after the requests before it, as the worker answers: one sent at once
 * once overtook the answer to the write before it, whose success then reset the wait.
 */
function refusingWrites(worker: ThreadWorker, full: () => boolean, writes: Write[]): ThreadWorker {
  let listener: ((reply: ThreadReply) => void) | null = null
  const outstanding: number[] = []
  const refused = new Map<number, ThreadReply>()
  const deliver = (): void => {
    while (outstanding.length > 0 && refused.has(outstanding[0]!)) {
      const reply = refused.get(outstanding.shift()!)!
      refused.delete((reply as { id: number }).id)
      setImmediate(() => listener?.(reply))
    }
  }
  worker.onMessage((reply) => {
    if (reply.type === 'result' || reply.type === 'error') {
      const at = outstanding.indexOf(reply.id)
      if (at >= 0) outstanding.splice(at, 1)
    }
    listener?.(reply)
    deliver()
  })
  return {
    ...worker,
    onMessage: (next) => {
      listener = next
    },
    postMessage: (request) => {
      outstanding.push(request.id)
      if (request.op === 'write') {
        const ok = !full()
        writes.push({ replace: request.change.replace === true, ok })
        if (!ok) {
          const { id } = request
          refused.set(id, { type: 'error', id, message: 'database or disk is full', code: 'full' })
          deliver()
          return
        }
      }
      worker.postMessage(request)
    },
  }
}

it('waits longer after each failed write, and says once that the disk is full', async () => {
  let full = false
  const writes: Write[] = []
  host = await startTestHost({
    sessionTimings: { checkpointMs: 10 },
    threadWorker: (data) => refusingWrites(inThreadWorker(data), () => full, writes),
  })
  const port = host.connect()
  const { id } = await port.request('sessions.create', {
    agentId: 'fake-agent',
    projectPath: host.project,
  })
  await port.open(id)
  await port.untilStatus(id, 'ready')
  // The session's thread is stored before the disk fills, so what is refused is the stream's.
  await vi.waitFor(() => expect(writes.some((write) => write.ok)).toBe(true), { timeout: 15_000 })
  await host.host.threads?.flush()
  full = true
  const from = writes.length
  await port.request('sessions.prompt', {
    sessionId: id,
    content: [{ type: 'text', text: '/long-stream --rate 100 --size 200000' }],
  })
  // The window starts at the first refused write, not at the prompt: a loaded run once took
  // longer than the window to start the stream at all.
  await vi.waitFor(() => expect(writes.length).toBeGreaterThan(from), { timeout: 15_000 })
  await new Promise((resolve) => setTimeout(resolve, 600))
  const refused = writes.slice(from)
  // A checkpoint every 10 ms of the stream would be about 60 writes.
  expect(refused.length).toBeGreaterThan(0)
  expect(refused.length).toBeLessThan(8)
  // Nothing of the failed writes was stored, so each tries the same entries again, not all.
  expect(refused.some((write) => write.replace)).toBe(false)
  const notices = () =>
    port.entries(id).filter((entry) => entry.kind === 'notice' && entry.severity === 'error')
  await vi.waitFor(() => expect(notices()).toHaveLength(1), { timeout: 5_000 })
  full = false
  await vi.waitFor(() => expect(writes.at(-1)?.ok).toBe(true), { timeout: 5_000 })
  await port.request('sessions.cancel', { sessionId: id })
})
