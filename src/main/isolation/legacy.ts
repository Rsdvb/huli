import { lstat, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { privateDirectory, loadProfile, idFormat } from './profile'

import { diskDirectory } from './storage'

const receipt = 'legacy-link.json'
async function present(path: string) {
  try {
    return await lstat(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

async function inspect(dir: string, requireConfig = true) {
  await privateDirectory(dir)
  // A moved disk is a junction with an ownership record and a matching
  // marker. Validate the same invariants as a native profile on every use.
  await diskDirectory(dir)
  for (const key of [
    'config.json',
    'clones',
    'desktop-entry',
    'control.json',
    'claude-accounts.json',
  ]) {
    const file = await present(join(dir, key))
    if (file?.isSymbolicLink()) throw Error('invalid')
    if (key === 'config.json' && requireConfig && !file?.isFile()) throw Error('legacyMissing')
  }
  const stat = await lstat(dir, { bigint: true })
  return String(stat.dev) + '-' + String(stat.ino)
}

export async function controllerIdentity(config: string, desktopOnly = false) {
  const dir = dirname(config)
  const ids: string[] = []
  const desktop = join(dir, 'desktop-entry')
  const folder = await present(desktop)
  if (folder && (!folder.isDirectory() || folder.isSymbolicLink())) throw Error('invalid')
  for (const parent of desktopOnly ? [desktop] : [dir, desktop]) {
    const file = join(parent, 'control.json')
    const stat = await present(file)
    if (!stat) continue
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('invalid')
    ids.push([stat.dev, stat.ino, stat.birthtimeMs].join('-'))
  }
  return ids.join('/')
}

function running(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

// The desktop gateways Kite itself opened. One outlives its window for as long
// as its VM runs, and leaves within seconds of the process that opened it.
const claimed = new Map<string, string>()

export async function claimGateway(config: string) {
  claimed.set(config, await controllerIdentity(config, true))
}

/** Whether a desktop gateway of this VM belongs to another program that runs. */
export async function foreignGateway(config: string) {
  const identity = await controllerIdentity(config, true)
  if (!identity || identity === claimed.get(config)) return false
  try {
    // After a power cut the record stays without its process.
    const record = await readFile(join(dirname(config), 'desktop-entry', 'control.json'), 'utf8')
    const { pid } = JSON.parse(record) as { pid?: unknown }
    return !Number.isSafeInteger(pid) || (pid as number) < 2 || running(pid as number)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

async function locations(base: string) {
  const clones = await present(join(base, 'clones'))
  if (!clones) return []
  if (!clones.isDirectory() || clones.isSymbolicLink()) throw Error('invalid')
  return (await readdir(join(base, 'clones'))).filter((id) => idFormat.test(id))
}

// A link never contains a supplied path. Keep the original profile, disk and OS
// vault bindings together, and pin the directory identity across restarts.
export function legacyAccess(root: string, home = homedir()) {
  const base = join(home, '.claude-cage')
  const file = join(root, receipt)
  async function verify() {
    await privateDirectory(root)
    const stat = await present(file)
    if (!stat) return false
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256) throw Error('invalid')
    const marker = JSON.parse(await readFile(file, 'utf8'))
    if (marker.version !== 1 || marker.identity !== (await inspect(base))) throw Error('invalid')
    return true
  }
  return {
    base,
    async link() {
      await privateDirectory(root)
      if (!(await present(base))) throw Error('legacyMissing')
      const identity = await inspect(base)
      if (await controllerIdentity(join(base, 'config.json'))) throw Error('legacyBusy')
      for (const id of await locations(base)) {
        const dir = join(base, 'clones', id)
        await inspect(dir, false)
        if (await controllerIdentity(join(dir, 'config.json'))) throw Error('legacyBusy')
      }
      await writeFile(file, JSON.stringify({ version: 1, identity }), { flag: 'wx', mode: 0o600 })
    },
    async unlink() {
      await privateDirectory(root)
      const stat = await present(file)
      if (!stat) return
      if (!stat.isFile() || stat.isSymbolicLink()) throw Error('invalid')
      await unlink(file)
    },
    async ids() {
      if (!(await verify())) return []
      return ['legacy', ...(await locations(base)).map((id) => 'legacy-' + id)]
    },
    async profile(id: string) {
      if (!(await verify())) throw Error('invalid')
      if (id === 'legacy')
        return { id, name: 'Cage', config: join(base, 'config.json'), shared: true }
      if (!/^legacy-[a-f0-9]{10}$/.test(id)) throw Error('invalid')
      if (!(await locations(base)).includes(id.slice(7))) throw Error('invalid')
      const profile = await loadProfile(base, id.slice(7))
      return { ...profile, id }
    },
  }
}
