import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, isAbsolute, parse } from 'node:path'
import { privateDirectory, idFormat } from './profile'
import { controllerIdentity } from './legacy'
import { writeFileAtomic } from '../json-file'

// Direct.3 resolves this exact download slot with filepath.EvalSymlinks before
// writing environment.json. Only this per-clone public transfer slot can be a
// junction. Keep the private profile, its disk and the VM identity in place.
async function present(path: string) {
  try {
    return await lstat(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}
const unsafe = (dir: string) => /[\s"{}]/u.test(dir)
const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

async function slotFor(root: string, id: string) {
  if (!idFormat.test(id) || !isAbsolute(root)) throw Error('invalid')
  const folder = resolve(root) + '-clone-downloads'
  if (await present(folder)) await privateDirectory(folder)
  return join(folder, id)
}

// The engine resolves a junction before comparing the previous and current
// transfer paths. Pin the original VM naming input first, even if its download
// directory is empty. Never replace an identity already chosen by Cage.
async function preserveDisk(profile: string, slot: string) {
  const path = join(profile, 'environment.json')
  const stat = await present(path)
  if (!stat) return
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw Error('transfer')
  const text = await readFile(path, 'utf8')
  const record = JSON.parse(text)
  if (typeof record.directory !== 'string' || !isAbsolute(record.directory)) throw Error('transfer')
  if (!same(record.directory, slot) || record.identity_directory) return
  if (await controllerIdentity(join(profile, 'config.json'))) throw Error('stopFirst')
  if ((await readFile(path, 'utf8')) !== text) throw Error('transfer')
  await writeFileAtomic(
    path,
    JSON.stringify({ ...record, identity_directory: record.directory }, null, 2) + '\n',
    0o600,
  )
}

export async function ensureTransfers(
  root: string,
  id: string,
  choose: () => Promise<string | undefined>,
) {
  const slot = await slotFor(root, id)
  if (!unsafe(slot)) return
  const profile = join(root, 'clones', id)
  await privateDirectory(profile)
  const config = join(profile, 'config.json')
  const marker = join(profile, 'kite-transfers.json')
  const old = await present(slot)
  const stamp = await present(marker)
  let parent = dirname(root)
  let key: string
  if (stamp) {
    if (stamp.isSymbolicLink() || !stamp.isFile() || stamp.size > 4096) throw Error('transfer')
    const saved = JSON.parse(await readFile(marker, 'utf8'))
    if (
      typeof saved.parent !== 'string' ||
      typeof saved.key !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(saved.key)
    )
      throw Error('transfer')
    parent = saved.parent
    key = saved.key
  } else {
    if (old?.isSymbolicLink()) throw Error('transfer')
    if (unsafe(parent)) {
      const choice = await choose()
      if (!choice) throw Error('chooseTransfer')
      parent = choice
    }
    key = randomUUID()
  }
  if (
    !isAbsolute(parent) ||
    unsafe(parent) ||
    parent.startsWith('\\\\') ||
    !same(parse(parent).root, parse(root).root)
  )
    throw Error('chooseTransfer')
  await privateDirectory(parent)
  const group = join(parent, 'KiteTransfers')
  const home = join(
    group,
    createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 16),
  )
  const container = join(home, id + '-' + key)
  const target = join(container, 'files')
  if (old?.isSymbolicLink()) {
    for (const entry of [group, home, container, target]) await privateDirectory(entry)
    if (!same(await realpath(slot), target)) throw Error('transfer')
    return
  }
  if (old) await privateDirectory(slot)
  if (await controllerIdentity(config)) throw Error('stopFirst')
  for (const dir of [dirname(slot), group, home]) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await privateDirectory(dir)
  }
  if (!stamp) await writeFile(marker, JSON.stringify({ parent, key }), { flag: 'wx', mode: 0o600 })
  await mkdir(container, { recursive: true, mode: 0o700 })
  await privateDirectory(container)
  // A crash between renaming the download folder and publishing the link is
  // recoverable using the marker. Never merge two directories or replace files.
  const exists = await present(target)
  if (old && exists) throw Error('transfer')
  if (await controllerIdentity(config)) throw Error('stopFirst')
  await preserveDisk(profile, slot)
  if (old) await rename(slot, target)
  else if (!exists) await mkdir(target, { mode: 0o700 })
  await privateDirectory(target)
  try {
    await symlink(target, slot, 'junction')
  } catch (e) {
    if (old && !(await present(slot))) await rename(target, slot)
    throw e
  }
  if (!same(await realpath(slot), target)) throw Error('transfer')
}

// Preserve downloads, including any pre-upgrade folder. A fresh clone with
// the same display name must never inherit the previous clone's downloads.
export async function parkTransfers(root: string, id: string) {
  const slot = await slotFor(root, id)
  const parked = slot + '.saved-' + randomUUID()
  if (!(await present(slot))) return
  await rename(slot, parked)
  return async () => {
    if (!(await present(slot))) await rename(parked, slot)
  }
}
