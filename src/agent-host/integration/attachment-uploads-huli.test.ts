// Huli: Kite's own case of a device's uploads as the agent host takes them, kept when Kettu trimmed
// attachments.test.ts: only a plain file of the remote host's upload folder, by the name the remote
// host gives, and nothing read before that holds. A unit test, here because a root agent-host test
// must pair with a module of its name.

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UPLOADS_FOLDER } from '@shared/remote/streams'

const reads = vi.hoisted(() => ({ files: [] as string[] }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return {
    ...fs,
    readFile: (file: string, ...rest: unknown[]) => {
      reads.files.push(String(file))
      return (fs.readFile as (...args: unknown[]) => Promise<Buffer>)(file, ...rest)
    },
  }
})

const { Attachments } = await import('../attachments')

let dir = ''
let uploads = ''
let store: InstanceType<typeof Attachments>

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'kite-attachments-'))
  uploads = path.join(dir, ...UPLOADS_FOLDER)
  await mkdir(uploads, { recursive: true })
  store = new Attachments({ userDataPath: dir, log: () => {} })
  await store.load()
  reads.files.length = 0
})

afterEach(async () => {
  await store.flush()
  await rm(dir, { recursive: true, force: true })
})

describe('a device upload', () => {
  it('is only a plain file of the upload folder, by a name the remote host gives', async () => {
    const outside = path.join(dir, 'secret.txt')
    await writeFile(outside, 'keep out')
    const add = (upload: string) =>
      store.addUpload({ upload, mimeType: 'text/plain', name: 'x' }, null)
    await expect(add('../secret.txt')).rejects.toMatchObject({ code: 'invalid_params' })
    await expect(add(outside)).rejects.toMatchObject({ code: 'invalid_params' })
    await expect(add(`${'f'.repeat(32)}.part`)).rejects.toMatchObject({ code: 'not_found' })
    const folder = `${'e'.repeat(32)}.part`
    await mkdir(path.join(uploads, folder))
    await expect(add(folder)).rejects.toMatchObject({ code: 'invalid_params' })
    const linked = `${'d'.repeat(32)}.part`
    const made = await symlink(outside, path.join(uploads, linked)).then(
      () => true,
      () => false, // Windows without the right to make links.
    )
    if (made) await expect(add(linked)).rejects.toMatchObject({ code: 'invalid_params' })
    const empty = `${'0'.repeat(32)}.part`
    await writeFile(path.join(uploads, empty), new Uint8Array(0))
    await expect(add(empty)).rejects.toMatchObject({ code: 'invalid_params' })
    expect(reads.files).toEqual([])
  })
})
