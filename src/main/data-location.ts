import { randomUUID, createHash } from 'node:crypto'
import {
  closeSync,
  copyFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeFileSync,
  chmodSync,
  utimesSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

const marker = '.kite-data-root'
const transient = new Set([
  'SingletonSocket',
  'SingletonLock',
  'SingletonCookie',
  'DevToolsActivePort',
  'GPUCache',
  'Code Cache',
  'Cache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'ShaderCache',
  'Crashpad',
  'Crash Reports',
  'lockfile',
])
type Location = { current: string; id?: string; pending?: string }
const file = (base: string) => base + '.kite-location.json'
function save(base: string, record: Location) {
  const stage = file(base) + '.' + randomUUID()
  writeFileSync(stage, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
  renameSync(stage, file(base))
}
function load(base: string): Location {
  const path = file(base)
  if (!existsSync(path)) return { current: base }
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw Error('unavailable')
  const value: Location = JSON.parse(readFileSync(path, 'utf8'))
  if (!value.id && value.current === base) return value
  if (
    !value.id ||
    !isAbsolute(value.current) ||
    lstatSync(value.current).isSymbolicLink() ||
    readFileSync(join(value.current, marker), 'utf8') !== value.id
  )
    throw Error('unavailable')
  return value
}

export function dataDestination(source: string, parent: string) {
  if (
    !isAbsolute(parent) ||
    parent.startsWith('\\\\') ||
    !lstatSync(parent).isDirectory() ||
    lstatSync(parent).isSymbolicLink()
  )
    throw Error('invalid')
  const dir = join(realpathSync(parent), 'KiteData')
  const rel = relative(realpathSync(source), dir)
  if ((!isAbsolute(rel) && !/^(\.\.)([\\/]|$)/.test(rel)) || existsSync(dir)) throw Error('invalid')
  return dir
}

export function scheduleDataMove(base: string, current: string, parent: string) {
  const existing = load(base)
  if (existing.current !== current) throw Error('stale')
  const pending = dataDestination(current, parent)
  save(base, { ...existing, pending })
}

function digest(path: string) {
  const handle = openSync(path, 'r')
  try {
    const bytes = Buffer.allocUnsafe(512 * 1024)
    const hash = createHash('sha256')
    for (;;) {
      const n = readSync(handle, bytes, 0, bytes.length, null)
      if (n === 0) return hash.digest('hex')
      hash.update(bytes.subarray(0, n))
    }
  } finally {
    closeSync(handle)
  }
}

// Run synchronously only on the first cold launch after an approved move,
// while the original single-instance lock is held, before opening any DB.
function copyTree(source: string, dest: string, root = false) {
  mkdirSync(dest, { mode: 0o700 })
  for (const name of readdirSync(source)) {
    if (root && (name === marker || transient.has(name))) continue
    const from = join(source, name),
      to = join(dest, name)
    const info = lstatSync(from)
    if (info.isSymbolicLink()) throw Error('link')
    if (info.isDirectory()) {
      copyTree(from, to)
      continue
    }
    if (!info.isFile()) throw Error('special')
    copyFileSync(from, to, constants.COPYFILE_EXCL)
    if (process.platform !== 'win32') chmodSync(to, info.mode & 0o700)
    if (info.size !== lstatSync(to).size || digest(from) !== digest(to)) throw Error('verify')
    utimesSync(to, info.atime, info.mtime)
  }
}
export function startDataLocation(base: string) {
  const { current, id, pending } = load(base)
  if (!pending) return { path: current, failed: false }
  // Consume the request before any copy. Interrupted copies stay unpublished.
  save(base, { current, id })
  try {
    const parent = resolve(pending, '..')
    if (dataDestination(current, parent) !== pending) throw Error('invalid')
    const nextID = randomUUID()
    const stage = join(parent, '.kite-copy-' + nextID)
    copyTree(current, stage, true)
    writeFileSync(join(stage, marker), nextID, { flag: 'wx', mode: 0o600 })
    if (existsSync(pending)) throw Error('invalid')
    renameSync(stage, pending)
    save(base, { current: pending, id: nextID })
    return { path: pending, failed: false }
  } catch {
    return { path: current, failed: true }
  }
}
