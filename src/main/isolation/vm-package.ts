import { randomUUID } from 'node:crypto'
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rename,
  rm,
  statfs,
  unlink,
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { controllerIdentity } from './legacy'
import { loadProfile, parseRequest, privateDirectory, profileIds, spaceId } from './profile'
import { diskDirectory, optionalStat, within } from './storage'
import { chunk, encoder, decoder, readExactly } from './vm-stream'

type Entry = { path: string; size: number }
type Manifest = { name: string; entries: Entry[] }
type Progress = (done: number, total: number) => void
const limit = 4 * 1024 ** 4
const excluded =
  /^(?:state-backup-.*|logs|plugins|default-plugins\.json|desktop-entry|control(?:-port)?\.json|environment-storage.*|kite-.*|remote-instance\.json|workbench\.json|project-shares.*|.*\.lock|.*\.sock|.*\.pid)$/i

function validate(manifest: Manifest) {
  const req = parseRequest({ action: 'create', name: manifest?.name })
  if (
    req.action !== 'create' ||
    req.name !== manifest.name ||
    !Array.isArray(manifest.entries) ||
    manifest.entries.length > 100000
  )
    throw Error('badVM')
  const seen = new Set<string>()
  let total = 0
  for (const entry of manifest.entries) {
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      entry.path.length > 2048 ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < -1
    )
      throw Error('badVM')
    const parts = entry.path.split('/')
    if (
      parts.length > 64 ||
      excluded.test(parts[0]) ||
      parts.some(
        (p) =>
          !p ||
          /[<>:"\\|?*]/.test(p) ||
          [...p].some((c) => c.charCodeAt(0) < 32) ||
          /[. ]$/.test(p) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p),
      )
    )
      throw Error('badVM')
    const key = entry.path.toLowerCase()
    if (seen.has(key)) throw Error('badVM')
    seen.add(key)
    total += Math.max(0, entry.size)
    if (total > limit) throw Error('tooLarge')
  }
  if (!seen.has('clone.json')) throw Error('badVM')
  return { total, id: spaceId(manifest.name) }
}

async function offline(root: string, id: string) {
  const { config, name } = await loadProfile(root, id)
  const dir = dirname(config)
  if (
    (await controllerIdentity(config)) ||
    (await optionalStat(join(dir, 'environment-storage-pending.json')))
  )
    throw Error('stopFirst')
  return { dir, name, disk: await diskDirectory(dir) }
}

export async function packVM(
  root: string,
  id: string,
  file: string,
  password: string,
  progress?: Progress,
) {
  const { dir, name, disk } = await offline(root, id)
  const parent = await realpath(dirname(file))
  if (within(root, parent) || within(disk, parent) || (await optionalStat(file)))
    throw Error('vmDestination')
  const entries: Entry[] = []
  const files = new Map<string, { path: string; mtime: number; ino: number }>()
  async function walk(directory: string, prefix: string) {
    for (const name of await readdir(directory)) {
      if (!prefix && excluded.test(name)) continue
      const path = !prefix && name === 'state' ? disk : join(directory, name)
      const rel = prefix + name
      const info = await lstat(path)
      if (
        info.isSymbolicLink() ||
        (!info.isFile() && !info.isDirectory()) ||
        entries.length >= 100000
      )
        throw Error('vmSource')
      entries.push({ path: rel, size: info.isDirectory() ? -1 : info.size })
      if (info.isDirectory()) await walk(path, rel + '/')
      else files.set(rel, { path, mtime: info.mtimeMs, ino: info.ino })
    }
  }
  await walk(dir, '')
  const { total } = validate({ name, entries })
  const part = join(parent, '.kitevm-' + randomUUID() + '.part')
  const output = await open(part, 'wx', 0o600)
  try {
    try {
      const encode = await encoder(output, password)
      await encode(Buffer.from(JSON.stringify({ name, entries })))
      let done = 0
      progress?.(0, total)
      for (const { path, size } of entries) {
        if (size < 0) continue
        const item = files.get(path)!
        await privateDirectory(dirname(item.path))
        if ((await lstat(item.path)).isSymbolicLink()) throw Error('vmSource')
        const src = await open(item.path, 'r')
        try {
          for (let left = size; left > 0; left -= chunk) {
            const buf = await readExactly(src, Math.min(chunk, left))
            await encode(buf)
            done += buf.length
            progress?.(done, total)
          }
          const info = await src.stat()
          if (info.mtimeMs !== item.mtime || info.ino !== item.ino || info.size !== size)
            throw Error('vmSource')
        } finally {
          await src.close()
        }
      }
      const checked = await offline(root, id)
      if (checked.disk !== disk || checked.name !== name) throw Error('stale')
      await encode(Buffer.alloc(0))
      await output.sync()
    } finally {
      await output.close()
    }
    // Publish without ever replacing a prior backup.
    await link(part, file)
  } finally {
    await unlink(part).catch(() => {})
  }
}

export async function unpackVM(
  root: string,
  file: string,
  password: string,
  confirm: (name: string, bytes: number) => Promise<boolean>,
  progress?: Progress,
) {
  const source = await open(file, 'r')
  try {
    const decode = await decoder(source, password)
    const manifest: Manifest = JSON.parse((await decode()).toString('utf8'))
    const { total, id } = validate(manifest)
    await profileIds(root)
    const dest = join(root, 'clones', id)
    if (await optionalStat(dest)) throw Error('duplicate')
    if (!(await confirm(manifest.name, total))) return
    const stats = await statfs(root)
    if (stats.bavail * stats.bsize < total + 1024 * 1024) throw Error('vmSpace')
    const stage = await mkdtemp(join(root, '.restore-'))
    try {
      const profile = join(stage, 'clones', id)
      await mkdir(profile, { recursive: true, mode: 0o700 })
      let done = 0
      progress?.(0, total)
      for (const { path, size } of manifest.entries) {
        const entry = join(profile, ...path.split('/'))
        if (!within(profile, entry) || basename(entry) === '..') throw Error('badVM')
        if (size === -1) {
          await mkdir(entry, { mode: 0o700 })
          continue
        }
        const dst = await open(entry, 'wx', 0o600)
        try {
          for (let left = size; left > 0; left -= chunk) {
            const data = await decode(Math.min(left, chunk))
            await dst.writeFile(data)
            done += data.length
            progress?.(done, total)
          }
          await dst.sync()
        } finally {
          await dst.close()
        }
      }
      await decode(0)
      if ((await source.read(Buffer.alloc(1), 0, 1, null)).bytesRead) throw Error('badVM')
      const fresh = await offline(stage, id)
      if (fresh.name !== manifest.name) throw Error('badVM')
      await privateDirectory(join(root, 'clones'))
      if (await optionalStat(dest)) throw Error('duplicate')
      await rename(profile, dest)
      return id
    } finally {
      if (dirname(stage) === root && basename(stage).startsWith('.restore-'))
        await rm(stage, { recursive: true, force: true })
    }
  } finally {
    await source.close()
  }
}
