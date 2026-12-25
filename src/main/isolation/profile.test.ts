import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  createProfile,
  loadProfile,
  parseRequest,
  profileIds,
  sameWorkbench,
  spaceId,
  trustedEntry,
} from './profile'

async function temp() {
  const dir = await mkdtemp(join(tmpdir(), 'kite-space-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

it('selects only local ids, never a path or a command supplied over IPC', () => {
  for (const request of [
    null,
    [],
    { action: 'open', id: '../default' },
    { action: 'stop', id: 'a'.repeat(11) },
    { action: 'run', id: 'a'.repeat(10) },
    { action: 'create', name: '../root' },
    { action: 'create', name: 'X'.repeat(33) },
  ])
    expect(() => parseRequest(request)).toThrow()
  expect(parseRequest({ action: 'create', name: '  工作 1  ', config: 'evil' })).toEqual({
    action: 'create',
    name: '工作 1',
  })
  expect(spaceId('WorkA')).toBe('d86acf3dc6')
})
it('publishes two independent single-account records before starting the desktop', async () => {
  const root = await temp()
  const a = await createProfile(root, 'WorkA')
  const b = await createProfile(root, '工作 1')
  expect(a).not.toBe(b)
  expect((await profileIds(root)).sort()).toEqual([a, b].sort())
  const first = await loadProfile(root, a)
  const other = await loadProfile(root, b)
  expect(first.config).not.toEqual(other.config)
  const record = (id: string) => join(root, 'clones', id, 'account-space.json')
  await writeFile(record(a), '{"version":1,"subject":"' + 'a'.repeat(64) + '"}')
  await expect(createProfile(root, 'worka')).rejects.toThrow('duplicate')
  expect(JSON.parse(await readFile(record(b), 'utf8'))).toEqual({ version: 1 })
  await writeFile(record(a), '{}')
  await expect(loadProfile(root, a)).rejects.toThrow('invalid')
  expect(await loadProfile(root, b)).toEqual(other)
})
it('keeps shared workbenches distinct and rejects downgraded bindings', async () => {
  const root = await temp()
  const id = await createProfile(root, 'Group', true)
  expect((await loadProfile(root, id)).shared).toBe(true)
  expect(() => parseRequest({ action: 'create', name: 'name', shared: 'true' })).toThrow()
  expect(() => parseRequest({ action: 'browser', id: 'c:/other' })).toThrow()
  const single = await createProfile(root, 'Solo')
  await writeFile(
    join(root, 'clones', single, 'clone.json'),
    JSON.stringify({ name: 'Solo', id: single }),
  )
  await expect(loadProfile(root, single)).rejects.toThrow()
  await writeFile(join(root, 'clones', id, 'account-space.json'), '{}')
  await expect(loadProfile(root, id)).rejects.toThrow()
})
it('refuses credentials, untrusted origins and cross-environment web sockets', () => {
  const origin = 'http://localhost:41325'
  expect(trustedEntry(origin + '/#credential').origin).toBe(origin)
  expect(sameWorkbench('ws://localhost:41325/socket', origin)).toBe(true)
  for (const bad of [
    'http://localhost:41326/',
    'ws://localhost:41326/',
    'file:///x',
    'https://localhost:41325',
    'http://user@localhost:41325/',
    'http://localhost.remote:41325/',
  ]) {
    expect(sameWorkbench(bad, origin)).toBe(false)
    expect(() => trustedEntry(bad)).toThrow()
  }
  expect(() => trustedEntry(origin)).toThrow()
  expect(() => trustedEntry('http://remote:41325/#credential')).toThrow()
})
