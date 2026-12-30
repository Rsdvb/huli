import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inUsageWorker } from '../testing/usage-worker'
import type { UsageRow } from './model'
import type { UsageReply, UsageRequest } from './protocol'
import { UsageStore, type UsageWorker } from './store'

interface FakeWorkerController {
  worker: UsageWorker
  requests: UsageRequest[]
  terminated: boolean
  emitReady(): void
  emitExit(error?: Error | null): void
  finishClose(): void
}

function createFakeWorker(options: { holdClose?: boolean } = {}): FakeWorkerController {
  let onMessage: ((reply: UsageReply) => void) | null = null
  let onExit: ((error: Error | null) => void) | null = null
  let pendingCloseId: number | null = null
  let exited = false
  const requests: UsageRequest[] = []

  const ctrl: FakeWorkerController = {
    requests,
    terminated: false,
    emitReady() {
      onMessage?.({ type: 'ready', status: 'ok' })
    },
    emitExit(error = null) {
      if (exited) return
      exited = true
      onExit?.(error)
    },
    finishClose() {
      if (pendingCloseId !== null) {
        const id = pendingCloseId
        pendingCloseId = null
        onMessage?.({ type: 'result', id, value: null })
      }
    },
    worker: {
      postMessage(request) {
        requests.push(request)
        if (request.op === 'close') {
          if (options.holdClose) {
            pendingCloseId = request.id
          } else {
            queueMicrotask(() => onMessage?.({ type: 'result', id: request.id, value: null }))
          }
          return
        }
        queueMicrotask(() => {
          if (request.op === 'projects') {
            onMessage?.({ type: 'result', id: request.id, value: ['/repo/a'] })
          } else if (request.op === 'stats') {
            onMessage?.({ type: 'result', id: request.id, value: [] })
          } else if (request.op === 'write') {
            onMessage?.({ type: 'result', id: request.id, value: request.rows.length })
          } else {
            onMessage?.({ type: 'result', id: request.id, value: null })
          }
        })
      },
      onMessage(listener) {
        onMessage = listener
      },
      onExit(listener) {
        onExit = listener
      },
      async terminate() {
        ctrl.terminated = true
        ctrl.emitExit(null)
      },
    },
  }
  return ctrl
}

afterEach(() => {
  vi.useRealTimers()
})

describe('UsageStore idle shutdown and on-demand respawn', () => {
  it('terminates the worker after idle timeout and respawns a single worker for concurrent requests', async () => {
    vi.useFakeTimers()
    const created: FakeWorkerController[] = []
    const statuses: string[] = []
    const store = new UsageStore({
      file: '/tmp/usage.db',
      idleTimeoutMs: 120_000,
      createWorker: () => {
        const fake = createFakeWorker()
        created.push(fake)
        queueMicrotask(() => fake.emitReady())
        return fake.worker
      },
      log: () => {},
      onChanged: () => {},
      onProgress: () => {},
      onStatus: (status) => statuses.push(status),
    })

    try {
      expect(await store.ready).toBe('ok')
      expect(created).toHaveLength(1)
      expect(store.workerActive).toBe(true)

      // Shrink mid-way through idle window sends shrinkMemory without extending the idle deadline.
      await vi.advanceTimersByTimeAsync(60_000)
      await store.shrinkMemory()
      expect(created[0]!.requests.some((r) => r.op === 'shrinkMemory')).toBe(true)
      expect(store.workerActive).toBe(true)

      // Remaining 60 s (120 s total since last real activity) -> graceful close + terminate.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(created[0]!.requests.some((r) => r.op === 'close')).toBe(true)
      expect(created[0]!.terminated).toBe(true)
      expect(store.workerActive).toBe(false)
      expect(statuses).toEqual([])

      // shrinkMemory and cancel while idle do NOT wake the worker.
      await store.shrinkMemory()
      await store.cancel()
      expect(created).toHaveLength(1)
      expect(store.workerActive).toBe(false)

      // Concurrent requests after idle shutdown share ONE newly spawned worker with zero drops.
      const [p1, p2, p3] = await Promise.all([store.projects(), store.stats(), store.projects()])
      expect(p1).toEqual(['/repo/a'])
      expect(p2).toEqual([])
      expect(p3).toEqual(['/repo/a'])
      expect(created).toHaveLength(2)
      expect(store.workerActive).toBe(true)
      expect(statuses).toEqual([])
    } finally {
      await store.close()
    }
  })

  it('queues concurrent requests arriving mid-suspend until the retiring worker terminates', async () => {
    vi.useFakeTimers()
    const created: FakeWorkerController[] = []
    const store = new UsageStore({
      file: '/tmp/usage.db',
      idleTimeoutMs: 60_000,
      createWorker: () => {
        const fake = createFakeWorker({ holdClose: created.length === 0 })
        created.push(fake)
        queueMicrotask(() => fake.emitReady())
        return fake.worker
      },
      log: () => {},
      onChanged: () => {},
      onProgress: () => {},
      onStatus: () => {},
    })

    try {
      await store.ready
      expect(created).toHaveLength(1)

      // Idle timer fires; worker 0 is holding `op: 'close'` open.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(created[0]!.requests.some((r) => r.op === 'close')).toBe(true)
      expect(created[0]!.terminated).toBe(false)

      // Two requests arrive before worker 0 finishes closing.
      const reqA = store.projects()
      const reqB = store.stats()
      await Promise.resolve()
      // Must wait for worker 0 to finish closing before spawning worker 1.
      expect(created).toHaveLength(1)

      created[0]!.finishClose()
      const [resA, resB] = await Promise.all([reqA, reqB])
      expect(resA).toEqual(['/repo/a'])
      expect(resB).toEqual([])
      expect(created[0]!.terminated).toBe(true)
      expect(created).toHaveLength(2)
    } finally {
      await store.close()
    }
  })
})

const dirs: string[] = []
const stores: UsageStore[] = []

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const AT = Date.UTC(2026, 0, 1, 12)
const row = (key: string, input: number): UsageRow => ({
  key,
  source: 'kettu',
  agentId: 'claude-code',
  sessionId: 's1',
  project: '/work/app',
  model: '',
  at: AT,
  input,
  output: 0,
  reasoning: null,
  cacheRead: 0,
  cacheWrite: 0,
  cacheWrite1h: 0,
  turn: 1,
})

// Huli: against the real worker and a database on disk.
it('stops its worker once unused and answers the next request from another', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kettu-usage-store-'))
  dirs.push(dir)
  const workers: { stopped: boolean }[] = []
  const statuses: string[] = []
  const store = new UsageStore({
    file: path.join(dir, 'usage.db'),
    createWorker: (file) => {
      const worker = inUsageWorker(file)
      const seen = { stopped: false }
      workers.push(seen)
      return {
        ...worker,
        terminate: () => {
          seen.stopped = true
          return worker.terminate()
        },
      }
    },
    log: () => {},
    onChanged: () => {},
    onProgress: () => {},
    onStatus: (status) => statuses.push(status),
    idleTimeoutMs: 50,
  })
  stores.push(store)
  expect(await store.ready).toBe('created')
  expect(await store.write([row('a', 5)])).toBe(1)
  // The idle stop is timer-driven: a fixed wait misses it on a busy machine.
  await vi.waitFor(() => expect(workers.map((w) => w.stopped)).toEqual([true]), {
    timeout: 5_000,
    interval: 20,
  })
  // Nothing to cancel, and no worker started for it.
  await store.cancel()
  expect(workers).toHaveLength(1)
  const sources = { 'claude-code': 'kettu' as const }
  expect(await store.totals(AT - 3_600_000, AT + 3_600_000, sources)).toMatchObject([
    { agentId: 'claude-code', input: 5 },
  ])
  expect(await store.write([row('b', 7)])).toBe(1)
  expect(await store.totals(AT - 3_600_000, AT + 3_600_000, sources)).toMatchObject([{ input: 12 }])
  expect(workers.map((w) => w.stopped)).toEqual([true, false])
  // A database that opens again as before is no news to the manager.
  expect(statuses).toEqual([])
})
