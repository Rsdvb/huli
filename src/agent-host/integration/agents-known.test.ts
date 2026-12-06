// Huli: `agents.list` with `known`. A phone that names the hash of each agent's status it holds gets
// every id and only the statuses that are not as it holds them, rather than the whole list (90 KB
// with the catalog) on every new connection; windows and older phones name none and get the list.

import { afterEach, expect, it, vi } from 'vitest'
import type { AgentStatus, KnownItems } from '@shared/agent-host'
import { applyKnownItems, itemHash } from '@shared/remote/host-lists'
import { startTestHost, type TestHost } from '../testing/harness'

vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const PHONE = { id: 'b'.repeat(32), name: 'Phone', imageRefs: true as const }
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))
// As the phone hashes them: what it parsed from the JSON the host sent.
const hashes = (list: readonly AgentStatus[]) =>
  Object.fromEntries(
    list.map((status) => [status.id, itemHash(JSON.parse(JSON.stringify(status)))]),
  )

it('sends a phone only the statuses it does not hold as they are', async () => {
  const host = await startTestHost()
  hosts.push(host)
  const window = host.connect()
  const phone = host.connect(PHONE)

  // A window, and a phone before this, name nothing: the list as before.
  const plain = (await window.request('agents.list', undefined)) as AgentStatus[]
  expect(Array.isArray(plain)).toBe(true)
  expect(plain.length).toBeGreaterThan(1)
  expect(await phone.request('agents.list', undefined)).toEqual(plain)
  const ids = plain.map((status) => status.id)

  // A phone that holds none names none and gets them all.
  const first = (await phone.request('agents.list', {
    known: {},
  })) as unknown as KnownItems<AgentStatus>
  expect(first).toEqual({ order: ids, changed: plain })

  // All held as they are: the ids alone, which with what it holds make the list.
  const held = new Map(plain.map((status) => [status.id, status]))
  const same = (await phone.request('agents.list', {
    known: hashes(plain),
  })) as unknown as KnownItems<AgentStatus>
  expect(same).toEqual({ order: ids, changed: [] })
  expect(bytes(same)).toBeLessThan(bytes(plain) / 10)
  expect(applyKnownItems(held, same)).toEqual(plain)

  // One held otherwise, one not held: those two come.
  const known = hashes(plain)
  known[ids[0]!] = 'f'.repeat(24)
  delete known[ids[1]!]
  const some = (await phone.request('agents.list', { known })) as unknown as KnownItems<AgentStatus>
  expect(some.changed.map((status) => status.id)).toEqual([ids[0], ids[1]])
  expect(applyKnownItems(held, some)).toEqual(plain)

  // A hash named for an agent the host does not list is no agent.
  const extra = (await phone.request('agents.list', {
    known: { ...hashes(plain), gone: 'a'.repeat(24) },
  })) as unknown as KnownItems<AgentStatus>
  expect(extra.order).toEqual(ids)
})

it('takes only ids and short hashes as known', async () => {
  const host = await startTestHost()
  hosts.push(host)
  const phone = host.connect(PHONE)
  expect(await phone.request('agents.list', {})).toEqual(
    await phone.request('agents.list', undefined),
  )
  for (const params of [
    { known: 'x' },
    { known: ['x'] },
    { known: { a: 7 } },
    { known: { a: 'x'.repeat(200) } },
    { known: { '': 'x' } },
    { other: {} },
  ]) {
    await expect(phone.request('agents.list', params as never)).rejects.toMatchObject({
      code: 'invalid_params',
    })
  }
})
