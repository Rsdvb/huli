import { lstat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { controllerIdentity } from './legacy'
import { loadProfile } from './profile'
import { parkTransfers } from './transfers'

type Removal = {
  confirm: (name: string) => Promise<boolean>
  idle: (config: string) => Promise<boolean>
  trash: (folder: string) => Promise<void>
}

// Only the host chooses a path. Revalidate the clone after the native dialog
// since another desktop could have opened or replaced it while the user read it.
export async function removeProfile(root: string, id: string, actions: Removal) {
  async function check() {
    const { name, config } = await loadProfile(root, id)
    if (await controllerIdentity(config)) throw Error('stopFirst')
    const folder = dirname(config)
    const info = await lstat(folder, { bigint: true })
    return { name, config, folder, identity: [info.dev, info.ino, info.birthtimeNs].join('-') }
  }
  const before = await check()
  if (!(await actions.confirm(before.name))) return false
  const current = await check()
  if (before.identity !== current.identity || before.name !== current.name) throw Error('stale')
  if (!(await actions.idle(current.config))) throw Error('stopFirst')
  if ((await check()).identity !== before.identity) throw Error('stale')
  const undo = await parkTransfers(root, id)
  try {
    if ((await check()).identity !== before.identity) throw Error('stale')
    await actions.trash(current.folder)
  } catch (e) {
    await undo?.()
    throw e
  }
  return true
}
