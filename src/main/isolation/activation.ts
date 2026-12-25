import { app, dialog, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { copyFile, lstat, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IsolationResult } from '@shared/isolation'
import { archiveName, archiveBytes, folderName, installComponents } from './components'
import { controllerIdentity, legacyAccess } from './legacy'
import { privateDirectory, profileIds, loadProfile } from './profile'
import {
  activeRuntime,
  engine,
  publishRuntime,
  shippedHelper,
  shippingRuntime,
  useInstalledBundle,
} from './runtime'
import { githubClient, restoreEngine } from './update'

let changing = false
let progress: IsolationResult['installing']
const marker = () => join(shippingRuntime().root, 'kite-enabled')
const downloadDir = () => join(shippingRuntime().root, folderName)
const shipped = () => join(shippingRuntime().bundle, 'cage.exe')
async function present(file: string) {
  return lstat(file).then(
    (s) => s.isFile() && !s.isSymbolicLink(),
    () => false,
  )
}

async function optedIn() {
  if (!(await present(marker()))) return false
  await privateDirectory(shippingRuntime().root)
  const stat = await lstat(marker())
  return stat.size === 2 && (await readFile(marker(), 'utf8')) === 'v1'
}

export async function activationView(): Promise<IsolationResult> {
  const available =
    (await present(shipped())) || (await present(join(downloadDir(), 'kite-isolation', 'cage.exe')))
  return { spaces: [], activation: available ? 'available' : 'download', installing: progress }
}

export function changingIsolation() {
  return changing
}

async function acquire(file: string) {
  const { gh, env } = githubClient()
  const watch = setInterval(() => {
    void lstat(file)
      .then((st) => {
        if (progress?.phase === 'download')
          progress = { phase: 'download', current: st.size, total: archiveBytes }
      })
      .catch(() => {})
  }, 600)
  try {
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        gh,
        [
          'release',
          'download',
          'v0.2.9-rc-direct.3',
          '--repo',
          'github.com/Rsdvb/Cage-Direct',
          '--pattern',
          archiveName,
          '--output',
          file,
        ],
        {
          cwd: app.getPath('userData'),
          env,
          windowsHide: true,
          timeout: 1800000,
          maxBuffer: 256 * 1024,
        },
        (error) => (error ? reject(Error('release')) : resolve()),
      )
      child.stdin?.end()
    })
  } finally {
    clearInterval(watch)
  }
}

async function start() {
  if (!(await present(shipped()))) await useInstalledBundle(join(downloadDir(), 'kite-isolation'))
  await restoreEngine()
  await engine()
}

// A broken optional component must never prevent the regular desktop from opening.
export async function restoreIsolation() {
  try {
    if (!(await optedIn())) return
    // A previous standalone desktop may still own a workbench. A headless
    // guest alone does not prevent reopening Kite after an ordinary restart.
    const { root } = shippingRuntime()
    for (const id of await profileIds(root)) {
      const profile = await loadProfile(root, id)
      if (await controllerIdentity(profile.config, true)) throw Error('legacyBusy')
    }
    await start()
    publishRuntime(true)
  } catch {
    publishRuntime(false)
  }
}

async function idle(root: string) {
  const configs = []
  for (const id of await profileIds(root)) {
    const profile = await loadProfile(root, id)
    configs.push(profile.config)
  }
  const legacy = legacyAccess(root)
  for (const id of await legacy.ids()) configs.push((await legacy.profile(id)).config)
  for (const file of configs) {
    if (await controllerIdentity(file)) throw Error('legacyBusy')
  }
}

// Only the trusted desktop picker can supply a path. The renderer selects an
// action, never a binary, URL, profile or archive filename.
export async function activate(owner: BrowserWindow, source: unknown, canChange: () => boolean) {
  if (changing || !canChange()) throw Error('busy')
  if (source !== 'enable' && source !== 'download' && source !== 'file' && source !== 'disable')
    throw Error('invalid')
  changing = true
  try {
    const { root } = shippingRuntime()
    if (source === 'disable') {
      if (!activeRuntime()) throw Error('invalid')
      await idle(root)
      if (!canChange() || owner.isDestroyed()) throw Error('busy')
      if (await optedIn()) await unlink(marker())
      publishRuntime(false)
      return
    }
    if (activeRuntime()) throw Error('busy')
    if (source !== 'enable') {
      if ((await activationView()).activation !== 'download') throw Error('invalid')
      let local: string | undefined
      if (source === 'file') {
        const answer = await dialog.showOpenDialog(owner, {
          properties: ['openFile'],
          filters: [{ name: archiveName, extensions: ['zip'] }],
        })
        if (answer.canceled || answer.filePaths.length !== 1) return
        local = answer.filePaths[0]
        if (!local || (await lstat(local)).size !== archiveBytes) throw Error('release')
      }
      await profileIds(root)
      const helper = await shippedHelper()
      progress = { phase: local ? 'verify' : 'download', current: 0, total: archiveBytes }
      await installComponents(
        root,
        helper,
        async (file) => {
          if (local) await copyFile(local, file)
          else await acquire(file)
          progress = { phase: 'verify', current: 0, total: 0 }
        },
        (current, total) => {
          progress = { phase: 'extract', current, total }
        },
      )
    }
    await idle(root)
    await start()
    if (!canChange() || owner.isDestroyed()) throw Error('busy')
    if (!(await optedIn())) await writeFile(marker(), 'v1', { flag: 'wx', mode: 0o600 })
    publishRuntime(true)
  } finally {
    changing = false
    progress = undefined
  }
}
