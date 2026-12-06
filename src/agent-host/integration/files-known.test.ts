// Huli: `files.list` with `known`. A phone that names the hash of the list it holds is told
// `unchanged` while the project's files are as they were, rather than sent up to 50,000 paths
// (about 3 MB through the relay) again; once they change it gets the list and its new hash. A
// window, and a phone before this, name nothing and get the list as before.

import { realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { FileList, FilesUnchanged } from '@shared/files'
import { startTestHost, type TestHost } from '../testing/harness'

vi.setConfig({ testTimeout: 60_000 })

const hosts: TestHost[] = []

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop()
})

const PHONE = { id: 'b'.repeat(32), name: 'Phone', imageRefs: true as const }

it('tells a phone that holds the list as it is that it is unchanged', async () => {
  const host = await startTestHost()
  hosts.push(host)
  const window = host.connect()
  const phone = host.connect(PHONE)
  const project = await realpath(host.project)
  await writeFile(path.join(project, 'a.ts'), 'export {}\n')
  await window.request('projects.add', { path: project })

  // Naming nothing: the list as before, without a hash.
  const plain = (await window.request('files.list', { projectPath: project })) as FileList
  expect(plain.paths).toContain('a.ts')
  expect(plain.hash).toBeUndefined()

  // Holding none: the list and its hash.
  const first = (await phone.request('files.list', {
    projectPath: project,
    known: null,
  })) as FileList
  expect(first.paths).toEqual(plain.paths)
  expect(first.hash).toMatch(/^[0-9a-f]{32}$/)

  // Holding it as it is: unchanged, and nothing else.
  const same = (await phone.request('files.list', {
    projectPath: project,
    known: first.hash!,
  })) as unknown as FilesUnchanged
  expect(same).toEqual({ unchanged: true, hash: first.hash })

  // A file more: the list again, with another hash.
  await writeFile(path.join(project, 'b.ts'), 'export {}\n')
  const changed = (await phone.request('files.list', {
    projectPath: project,
    known: first.hash!,
  })) as FileList
  expect(changed.paths).toContain('b.ts')
  expect(changed.hash).not.toBe(first.hash)

  // A hash that is none is refused.
  await expect(
    phone.request('files.list', { projectPath: project, known: 'x'.repeat(200) }),
  ).rejects.toThrow()
})
