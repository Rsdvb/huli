// Disk format from Cage Direct 0.2.9-rc-direct.3, internal/storagepath and
// internal/workbench/account_spaces.go. The engine binds the first verified subject.
import { createHash } from 'node:crypto'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { IsolationRequest } from '@shared/isolation'

export const idFormat = /^[a-f0-9]{10}$/

export function parseRequest(value: unknown): IsolationRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid')
  const { action, name, id } = value as Record<string, unknown>
  if (action === 'list') return { action }
  if (action === 'create' && typeof name === 'string') {
    // Limit names to the subset whose case fold is identical in Go and JavaScript.
    const clean = name.trim().normalize('NFC')
    if (/^[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff _.-]{0,31}$/.test(clean))
      return { action, name: clean }
  }
  if ((action === 'open' || action === 'stop') && typeof id === 'string' && idFormat.test(id))
    return { action, id }
  throw Error('invalid')
}

export function spaceId(name: string): string {
  return createHash('sha256').update(name.toLowerCase().normalize('NFC')).digest('hex').slice(0, 10)
}

async function privateDirectory(dir: string): Promise<void> {
  const stat = await lstat(dir)
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    (await realpath(dir)).toLowerCase() !== resolve(dir).toLowerCase()
  )
    throw Error('invalid')
}

async function spaceFolder(root: string): Promise<string> {
  await mkdir(root, { recursive: true, mode: 0o700 })
  await privateDirectory(root)
  const folder = join(root, 'clones')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await privateDirectory(folder)
  return folder
}

export async function createProfile(root: string, name: string): Promise<string> {
  const folder = await spaceFolder(root)
  const id = spaceId(name)
  const finalDir = join(folder, id)
  if ((await readdir(folder)).some((entry) => entry.toLowerCase() === id)) throw Error('duplicate')
  const stage = await mkdtemp(join(folder, '.creating-'))
  const options = { mode: 0o600, flag: 'wx' }
  await writeFile(join(stage, 'account-space.json'), JSON.stringify({ version: 1 }), options)
  await writeFile(
    join(stage, 'clone.json'),
    JSON.stringify({ id, name, single_account: true }),
    options,
  )
  // A partially written profile must never be offered to the launcher.
  await rename(stage, finalDir)
  return id
}

async function readMarker(dir: string, file: string): Promise<Record<string, unknown>> {
  const target = join(dir, file)
  const stat = await lstat(target)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) throw Error('invalid')
  return JSON.parse(await readFile(target, 'utf8'))
}

export async function loadProfile(root: string, id: string) {
  if (!idFormat.test(id)) throw Error('invalid')
  const dir = join(await spaceFolder(root), id)
  await privateDirectory(dir)
  const marker = await readMarker(dir, 'clone.json')
  const account = await readMarker(dir, 'account-space.json')
  const req = parseRequest({ action: 'create', name: marker.name })
  if (
    req.action !== 'create' ||
    req.name !== marker.name ||
    spaceId(req.name) !== id ||
    marker.id !== id ||
    marker.single_account !== true ||
    account.version !== 1
  )
    throw Error('invalid')
  for (const name of [
    'config.json',
    'claude-accounts.json',
    'desktop-entry',
    'state',
    'control.json',
  ]) {
    const stat = await lstat(join(dir, name)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (stat?.isSymbolicLink()) throw Error('invalid')
  }
  return { id, name: req.name, config: join(dir, 'config.json') }
}

export async function profileIds(root: string): Promise<string[]> {
  return (await readdir(await spaceFolder(root))).filter((id) => idFormat.test(id))
}

export function trustedEntry(raw: unknown): URL {
  if (typeof raw !== 'string') throw Error('invalid')
  const url = new URL(raw)
  if (
    url.protocol !== 'http:' ||
    url.hostname !== 'localhost' ||
    !url.port ||
    Number(url.port) < 1 ||
    url.username ||
    url.password ||
    url.hash.length < 2
  )
    throw Error('invalid')
  return url
}

export function sameWorkbench(raw: string, origin: string): boolean {
  try {
    const dest = new URL(raw)
    const peer = dest.protocol === 'ws:' ? 'http://' + dest.host : dest.origin
    return (
      (dest.protocol === 'http:' || dest.protocol === 'ws:') &&
      !dest.username &&
      !dest.password &&
      peer === origin
    )
  } catch {
    return false
  }
}
