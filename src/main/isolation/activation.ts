import { app, dialog, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { copyFile, lstat, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IsolationResult } from '@shared/isolation'
import { archiveName, archiveBytes, folderName, installComponents } from './components'
import { controllerIdentity, foreignGateway, legacyAccess } from './legacy'
import { privateDirectory, profileIds, loadProfile } from './profile'
import {
  activeRuntime,
  selectMacEngine,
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
  if (process.platform === 'darwin') {
    const { macPins } = await import('./mac-runtime')
    const pins = macPins()
    return { spaces: [], activation: 'mac', macBuiltin: !!pins?.cli, installing: progress }
  }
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

type PreparedMac = Awaited<ReturnType<typeof import('./mac-runtime').macRuntime>>
async function start(prepared?: PreparedMac) {
  if (process.platform === 'darwin') {
    const { restoreMacEngine } = await import('./mac-engine')
    const { macPins, macRuntime } = await import('./mac-runtime')
    const { root, bundle } = shippingRuntime()
    const pins = macPins()
    const native = prepared ?? (pins && (await macRuntime(root, bundle, pins)))
    const chosen = await restoreMacEngine(root, undefined, native?.candidate)
    selectMacEngine({ ...chosen, helper: native?.helper, helperDigest: native?.helperDigest })
    try {
      await engine()
    } catch (error) {
      selectMacEngine(undefined)
      throw error
    }
    return
  }
  if (!(await present(shipped()))) await useInstalledBundle(join(downloadDir(), 'kite-isolation'))
  await restoreEngine()
  await engine()
}

// A broken optional component must never prevent the regular desktop from opening.
let restoring: Promise<void> | undefined
export function restoreIsolation() {
  restoring ??= restore().finally(() => {
    restoring = undefined
  })
  return restoring
}
/**
 * Waits for the engine of an earlier opt-in to be checked after Kite starts. A page that only reads
 * gives a slow check `patience` milliseconds, then gets what to show meanwhile.
 */
export async function waitForRestore(patience?: number): Promise<IsolationResult | undefined> {
  if (!restoring) return
  if (patience === undefined) return void (await restoring)
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<true>((resolve) => {
    timer = setTimeout(() => resolve(true), patience)
  })
  const waiting = await Promise.race([restoring.then(() => false), late])
  clearTimeout(timer)
  if (!waiting) return
  const view = await activationView()
  return { ...view, installing: view.installing ?? { phase: 'extract', current: 0, total: 0 } }
}
async function restore() {
  try {
    if (!(await optedIn())) return
    // A previous standalone desktop may still own a workbench. A headless
    // guest alone does not prevent reopening Kite after an ordinary restart.
    const { root } = shippingRuntime()
    for (const id of await profileIds(root)) {
      const profile = await loadProfile(root, id)
      // After a quick restart the gateway of the Kite before this one is still leaving.
      for (let tries = 0; await foreignGateway(profile.config); tries++) {
        if (tries >= 12) throw Error('legacyBusy')
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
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
  let prepared: PreparedMac | undefined
  try {
    const { root } = shippingRuntime()
    if (source === 'disable') {
      if (!activeRuntime()) throw Error('invalid')
      await idle(root)
      if (!canChange() || owner.isDestroyed()) throw Error('busy')
      if (await optedIn()) await unlink(marker())
      publishRuntime(false)
      selectMacEngine(undefined)
      return
    }
    if (activeRuntime()) throw Error('busy')
    if (process.platform === 'darwin') {
      if (source !== 'file' && source !== 'enable') throw Error('invalid')
      const { checkMacProfileRoot, inspectMacEngine, rememberMacEngine } =
        await import('./mac-engine')
      checkMacProfileRoot(root)
      if (source === 'enable') {
        const { macPins, macRuntime } = await import('./mac-runtime')
        const pins = macPins()
        if (!pins?.cli) throw Error('invalid')
        await profileIds(root)
        await idle(root)
        progress = { phase: 'extract', current: 0, total: 0 }
        prepared = await macRuntime(root, shippingRuntime().bundle, pins)
        if (owner.isDestroyed() || !canChange()) throw Error('busy')
        await rememberMacEngine(root, 'builtin', 'direct')
      } else {
        const choice = await dialog.showOpenDialog(owner, {
          title: '选择已安装的完整版 Cage.app',
          defaultPath: '/Applications',
          properties: ['openFile'],
          filters: [{ name: 'Cage', extensions: ['app'] }],
        })
        if (choice.canceled || choice.filePaths.length !== 1 || owner.isDestroyed()) return
        const candidate = await inspectMacEngine(choice.filePaths[0])
        if (owner.isDestroyed()) return
        const result = await dialog.showMessageBox(owner, {
          type: 'warning',
          buttons: ['取消', '接入标准版', '接入 Direct 版'],
          defaultId: 0,
          cancelId: 0,
          message: '允许纸鸢在本机运行此 Cage 引擎？',
          detail:
            candidate.application +
            '\n\n已校验签名完整性。自签名版本无法证明来源，请只使用你信任的安装包。自行构建的 Cage Direct 支持单账号绑定，其他版本请选择标准版。\n\nSHA-256  ' +
            candidate.engineDigest,
        })
        if (result.response !== 1 && result.response !== 2) return
        if (owner.isDestroyed() || !canChange()) throw Error('busy')
        await profileIds(root)
        await idle(root)
        await rememberMacEngine(root, candidate, result.response === 2 ? 'direct' : 'standard')
      }
    } else if (source !== 'enable') {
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
    await start(prepared)
    if (!canChange() || owner.isDestroyed()) throw Error('busy')
    if (!(await optedIn())) await writeFile(marker(), 'v1', { flag: 'wx', mode: 0o600 })
    publishRuntime(true)
  } finally {
    changing = false
    progress = undefined
  }
}
