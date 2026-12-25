import { lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve, relative } from 'node:path'

export async function optionalStat(path: string) {
  try {
    return await lstat(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    return undefined
  }
}

export function within(parent: string, child: string) {
  const rel = relative(parent, child)
  return !isAbsolute(rel) && !/^(\.\.)([/\\]|$)/.test(rel)
}

async function text(path: string) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw Error('invalid')
  return readFile(path, 'utf8')
}

// Cage records a moved disk with a junction AND a matching ownership marker.
// A lone junction must never let an archive traverse an arbitrary folder.
export async function diskDirectory(profile: string) {
  const anchor = join(profile, 'state')
  const info = await optionalStat(anchor)
  const file = join(profile, 'environment-storage.json')
  if (!info?.isSymbolicLink()) {
    if (await optionalStat(file)) throw Error('diskMissing')
    if (info && !info.isDirectory()) throw Error('invalid')
    return anchor
  }
  const record = JSON.parse(await text(file))
  const dir = record.directory
  if (
    typeof dir !== 'string' ||
    !isAbsolute(dir) ||
    dir.startsWith('\\\\') ||
    typeof record.id !== 'string' ||
    !/^[0-9a-f]{32}$/.test(record.id) ||
    within(profile, dir) ||
    within(dir, profile)
  )
    throw Error('invalid')
  const target = join(dir, 'state')
  if (!(await optionalStat(target))) throw Error('diskMissing')
  if ((await text(join(dir, '.cage-storage-id'))) !== record.id) throw Error('invalid')
  const valid = (p: string) => resolve(p).toLowerCase() === resolve(target).toLowerCase()
  if (
    !valid(await realpath(anchor)) ||
    !valid(await realpath(target)) ||
    !(await lstat(target)).isDirectory()
  )
    throw Error('invalid')
  return target
}
