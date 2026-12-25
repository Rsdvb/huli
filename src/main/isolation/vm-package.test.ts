import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
  truncate,
  stat,
  open,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { createProfile, loadProfile, profileIds } from './profile'
import { packVM, unpackVM } from './vm-package'
import { encoder, chunk } from './vm-stream'

const password = 'test package only'
const yes = async () => true

async function fixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'kite-machine-')))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'Kite Isolation')
  const id = await createProfile(root, 'Test VM')
  const profile = join(root, 'clones', id)
  const file = join(dir, 'test.kitevm')
  const to = join(dir, 'target')
  await writeFile(join(profile, 'kite-chat-test.allow'), 'not portable')
  await writeFile(join(profile, 'workbench.json'), '{}')
  return { dir, root, id, profile, file, to }
}
it('round trips a cold VM from validated external storage without host permissions', async () => {
  const { dir, root, id, profile, file, to } = await fixture()
  const external = join(dir, 'external disk')
  const state = join(external, 'state')
  const disk = Buffer.alloc(chunk + 37, 37)
  disk.write('sample private data')
  await mkdir(state, { recursive: true })
  await writeFile(join(state, 'test.vhdx'), disk)
  await symlink(state, join(profile, 'state'), 'junction')
  await expect(loadProfile(root, id)).rejects.toThrow()
  const info = { directory: external, id: 'f'.repeat(32) }
  await writeFile(join(profile, 'environment-storage.json'), JSON.stringify(info))
  await writeFile(join(external, '.cage-storage-id'), 'wrong')
  await expect(packVM(root, id, file, password)).rejects.toThrow()
  await writeFile(join(external, '.cage-storage-id'), info.id)
  await packVM(root, id, file, password)
  expect((await readFile(file)).includes('Test VM')).toBe(false)
  await expect(packVM(root, id, file, password)).rejects.toThrow('vmDestination')
  expect(await unpackVM(to, file, password, async () => false)).toBeUndefined()
  expect(await profileIds(to)).toHaveLength(0)
  expect(await unpackVM(to, file, password, yes)).toBe(id)
  const copy = join(to, 'clones', id)
  expect((await readFile(join(copy, 'state', 'test.vhdx'))).equals(disk)).toBe(true)
  expect((await loadProfile(to, id)).name).toBe('Test VM')
  for (const name of ['kite-chat-test.allow', 'workbench.json', 'environment-storage.json'])
    await expect(stat(join(copy, name))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(unpackVM(to, file, password, yes)).rejects.toThrow('duplicate')
}, 20000)
it('never publishes a partial, corrupt or incorrectly unlocked VM', async () => {
  const { root, id, profile, file, to } = await fixture()
  await mkdir(join(profile, 'state'))
  await writeFile(join(profile, 'state', 'disk'), 'private bytes')
  await packVM(root, id, file, password)
  await expect(unpackVM(to, file, password + '?', yes)).rejects.toThrow('badVM')
  const data = await readFile(file)
  data[data.length - 1] ^= 1
  await writeFile(file, data)
  await expect(unpackVM(to, file, password, yes)).rejects.toThrow('badVM')
  await truncate(file, data.length - 16)
  await expect(unpackVM(to, file, password, yes)).rejects.toThrow('badVM')
  expect(await profileIds(to)).toHaveLength(0)
}, 15000)
it('refuses path traversal even from a validly encrypted package', async () => {
  const { file, to } = await fixture()
  const output = await open(file, 'wx')
  try {
    const write = await encoder(output, password)
    await write(
      Buffer.from(
        JSON.stringify({
          name: 'test',
          entries: [
            { path: 'clone.json', size: 0 },
            { path: 'state/../../other', size: 1 },
          ],
        }),
      ),
    )
  } finally {
    await output.close()
  }
  await expect(unpackVM(to, file, password, yes)).rejects.toThrow('badVM')
  expect(await profileIds(to)).toHaveLength(0)
})
