// Huli: `sessions.list`'s revisions count in one run of the host. A reader that names the epoch its
// `since` came from reads the whole list when the host has restarted since, even once the new run's
// revisions have passed it, and a delta of the same run when nothing changed is a few bytes.

import { rm } from 'node:fs/promises'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentStatus, SessionListDelta, SessionSummary } from '@shared/agent-host'
import { itemHash } from '@shared/remote/host-lists'
import { sessionsFile, type SessionRecord } from '../storage'
import { startTestHost, type TestHost, type TestPort } from '../testing/harness'
import { tempFolder } from '../testing/temp'

vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []
let dir: string | null = null

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  dir = null
})

const PHONE = { id: 'b'.repeat(32), name: 'Phone', imageRefs: true as const }

function record(id: string, project: string): SessionRecord {
  return {
    id,
    agentId: 'fake-agent',
    acpSessionId: `acp-${id}`,
    projectPath: project,
    title: `Session ${id}`,
    createdAt: 1,
    updatedAt: 10,
    lastViewedAt: null,
    parentId: null,
    origin: 'user',
    description: null,
    branch: null,
  }
}

async function seed(folder: string, project: string, ids: string[]): Promise<void> {
  const store = sessionsFile(folder, () => {})
  store.save({ version: 1, sessions: ids.map((id) => record(id, project)) })
  await store.flush()
}

const list = (port: TestPort, params: { since?: number; epoch?: string } = {}) =>
  port.request('sessions.list', params) as Promise<SessionSummary[] | SessionListDelta>

const asDelta = (answer: SessionSummary[] | SessionListDelta): SessionListDelta => {
  if (Array.isArray(answer)) throw new Error('an array, not a delta')
  return answer
}

it('reads the whole list for a since of an earlier run, whatever its revision', async () => {
  dir = await tempFolder('kite-list-epoch-')
  const project = `${dir}/project`
  await seed(dir, project, ['s1', 's2', 's3'])
  const first = await startTestHost({ userDataPath: dir, projectDir: project })
  hosts.push(first)
  const phone = first.connect(PHONE)

  const opened = asDelta(await list(phone, { since: 0 }))
  expect(opened.full).toBe(true)
  expect(opened.epoch).toEqual(expect.any(String))
  const held = { since: opened.revision, epoch: opened.epoch! }

  // Nothing new in the same run: a delta with nothing in it.
  expect(await list(phone, held)).toEqual({
    revision: held.since,
    epoch: held.epoch,
    full: false,
    changed: [],
    removed: [],
  })

  // After the phone read it, s2 changes and s3 goes; then the host restarts.
  await phone.request('sessions.rename', { sessionId: 's2', title: 'Renamed' })
  await phone.request('sessions.delete', { sessionId: 's3' })
  await first.stop()
  hosts.splice(0)
  const second = await startTestHost({ userDataPath: dir, projectDir: project })
  hosts.push(second)
  const again = second.connect(PHONE)
  // The new run's revisions pass the phone's while it is away.
  for (let i = 0; i < held.since + 2; i++) {
    await again.request('sessions.rename', { sessionId: 's1', title: `s1 ${i}` })
  }

  const back = asDelta(await list(again, held))
  expect(back.full).toBe(true)
  expect(back.epoch).not.toBe(held.epoch)
  expect(back.changed.map((s) => [s.id, s.title]).sort()).toEqual([
    ['s1', `s1 ${held.since + 1}`],
    ['s2', 'Renamed'],
  ])

  // The new run's own cursor reads a delta again.
  const now = { since: back.revision, epoch: back.epoch! }
  await again.request('sessions.rename', { sessionId: 's2', title: 'Once more' })
  const delta = asDelta(await list(again, now))
  expect(delta).toMatchObject({ full: false, epoch: now.epoch, removed: [] })
  expect(delta.changed.map((s) => s.title)).toEqual(['Once more'])
})

it('answers an older phone and an older client as before', async () => {
  dir = await tempFolder('kite-list-epoch-old-')
  const project = `${dir}/project`
  await seed(dir, project, ['s1', 's2'])
  const host = await startTestHost({ userDataPath: dir, projectDir: project })
  hosts.push(host)
  const phone = host.connect(PHONE)

  // A phone before deltas names neither: the whole list as an array.
  const plain = await list(phone)
  expect(Array.isArray(plain)).toBe(true)
  expect((plain as SessionSummary[]).map((s) => s.id).sort()).toEqual(['s1', 's2'])

  // Kettu's own `since` alone reads deltas as it did, now naming the epoch.
  const full = asDelta(await list(phone, { since: 0 }))
  const delta = asDelta(await list(phone, { since: full.revision }))
  expect(delta).toMatchObject({ full: false, changed: [], removed: [], epoch: full.epoch })

  // An epoch is a short string, and needs a since.
  await expect(list(phone, { since: 1, epoch: 'x'.repeat(200) })).rejects.toMatchObject({
    code: 'invalid_params',
  })
  await expect(
    phone.request('sessions.list', { since: 1, epoch: 7 } as never),
  ).rejects.toMatchObject({ code: 'invalid_params' })
  await expect(list(phone, { epoch: full.epoch! })).rejects.toMatchObject({
    code: 'invalid_params',
  })
})

// `KITE_MEASURE_LEAN=1` also prints what the phone reads from the agent host as it connects, comes
// back to the front and reconnects, before this change and after, with a list of about the size
// the owner's phone read (340 KB).
it.runIf(process.env.KITE_MEASURE_LEAN === '1')(
  "measures the phone's reads on connecting, before and after",
  async () => {
    dir = await tempFolder('kite-list-measure-')
    const project = `${dir}/project`
    const ids = Array.from({ length: 384 }, (_, i) => `s${String(i).padStart(4, '0')}`)
    const store = sessionsFile(dir, () => {})
    store.save({
      version: 1,
      sessions: ids.map((id, i) => ({
        ...record(id, project),
        title: `修复手机端第 ${i} 个会话的标题，让它在列表里显示完整 ${id}`,
        createdAt: 1_700_000_000_000 + i * 60_000,
        updatedAt: 1_700_000_000_000 + i * 90_000,
        lastViewedAt: 1_700_000_000_000 + i * 90_000,
        branch: i % 3 === 0 ? `fix/${id}-phone-list` : null,
        ...(i % 5 === 0 ? { archivedAt: 1_700_000_000_000 + i * 90_000 } : {}),
      })),
    })
    await store.flush()
    const host = await startTestHost({ userDataPath: dir, projectDir: project })
    hosts.push(host)
    const phone = host.connect(PHONE)
    const day = 86_400_000
    const today = Math.floor(1_765_000_000_000 / day) * day
    const dayStarts = Array.from({ length: 371 }, (_, i) => today - (370 - i) * day)
    const usageYear = { dayStarts, from: dayStarts[0]!, to: today + day, scope: 'kettu' as const }

    const rows: string[] = []
    const measure = async (what: string, reads: [string, unknown][]) => {
      let total = 0
      const parts: string[] = []
      for (const [method, params] of reads) {
        const size = Buffer.byteLength(
          JSON.stringify(await phone.request(method as 'sessions.list', params as never)),
        )
        total += size
        parts.push(`${method} ${size}`)
      }
      const asked = reads.reduce(
        (sum, [method, params]) => sum + Buffer.byteLength(JSON.stringify({ method, params })),
        0,
      )
      rows.push(`${what}: ${total} B in, ${asked} B out [${parts.join(', ')}]`)
      return total
    }
    const lists: [string, unknown][] = [
      ['agents.list', undefined],
      ['projects.list', undefined],
      ['folders.list', undefined],
    ]
    const wholeRead: [string, unknown][] = [['sessions.list', {}], ...lists]

    // Before: the connect read twice (host.tsx and the Live Activity bridge) and once more on the
    // move to a faster route, the hidden tabs' reads, the tasks.
    const hidden: [string, unknown][] = [
      ['usage.status', undefined],
      ['usage.summary', usageYear],
      ['artifacts.list', {}],
      ['artifacts.list', { deleted: true }],
    ]
    await measure('connect, before', [
      ...wholeRead,
      ...wholeRead,
      ...wholeRead,
      ['tasks.list', undefined],
      ...hidden,
    ])
    await measure('back in front, link up, before', wholeRead)
    await measure('reconnect the host resumed, before', [
      ...wholeRead,
      ...wholeRead,
      ['tasks.list', undefined],
      ...hidden,
    ])

    // After: one read, by cursor once the phone holds one, the agents by the hashes of those it
    // holds, the hidden tabs once they show.
    const agents = (await phone.request('agents.list', undefined)) as AgentStatus[]
    const known = Object.fromEntries(agents.map((status) => [status.id, itemHash(status)]))
    const listsAfter: [string, unknown][] = [
      ['agents.list', { known }],
      ['projects.list', undefined],
      ['folders.list', undefined],
    ]
    const first = (await phone.request('sessions.list', {
      since: 0,
    })) as unknown as SessionListDelta
    const cursor = { since: first.revision, epoch: first.epoch! }
    await measure('first connect ever, after', [
      ['sessions.list', { since: 0 }],
      ['agents.list', { known: {} }],
      ...lists.slice(1),
      ['tasks.list', undefined],
    ])
    await measure('connect with the cached cursor, after', [
      ['sessions.list', cursor],
      ...listsAfter,
      ['tasks.list', undefined],
    ])
    await measure('back in front, link up, after', [['sessions.list', cursor]])
    await measure('reconnect the host resumed, after', [['sessions.list', cursor]])
    await phone.request('sessions.rename', { sessionId: ids[3]!, title: 'Renamed once' })
    await measure('connect after one session changed, after', [
      ['sessions.list', cursor],
      ...listsAfter,
      ['tasks.list', undefined],
    ])
    console.log(rows.join('\n'))
  },
  300_000,
)
