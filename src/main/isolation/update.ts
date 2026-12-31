import { app, dialog, safeStorage, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { lstat, readFile, unlink, writeFile } from 'node:fs/promises'
import { findAsset, builtIn, selectedEngine, stageEngine, type Asset } from './release'
import { activateEngine, bundledRuntime, engine } from './runtime'
import { privateDirectory } from './profile'

let active = builtIn
let next: number | undefined
let rejected = false
let busy = false
let alerts = false
let checking = false
/** The user's own check is asking GitHub. */
let looking = false
/** The engine being downloaded, then checked; the page shows it whenever it opens. */
let download: { version: number; current: number; total: number } | undefined
let checked = false
let failed = false
let available: number | undefined
const alertFile = () => join(bundledRuntime().root, 'engine-alerts')
export function updateInfo() {
  return {
    active,
    next,
    rejected,
    alerts,
    checking: checking || looking,
    available,
    failed,
    ...(download ? { download } : {}),
  }
}

// Only the isolation settings page requests a check. Background checks cannot
// download or stage an executable and run at most once per desktop process.
export function checkAlerts() {
  if (!alerts || checked || checking || busy || next) return
  checked = checking = true
  void latest()
    .then((asset) => {
      available = alerts ? asset?.version : undefined
      failed = false
    })
    .catch(() => {
      failed = alerts
    })
    .finally(() => {
      checking = false
    })
}

export async function setAlerts(enabled: boolean) {
  if (alerts === enabled) return
  if (busy || checking) throw Error('busy')
  await privateDirectory(bundledRuntime().root)
  if (enabled) await writeFile(alertFile(), 'opt-in', { flag: 'wx', mode: 0o600 })
  else await unlink(alertFile())
  alerts = enabled
  failed = false
  available = undefined
  if (enabled) checkAlerts()
}

export async function restoreEngine() {
  try {
    const info = await lstat(alertFile())
    if (info.isFile() && !info.isSymbolicLink() && info.size === 6) {
      await privateDirectory(bundledRuntime().root)
      alerts = (await readFile(alertFile(), 'utf8')) === 'opt-in'
    }
  } catch {
    // Missing or unreadable preferences leave automatic checks off.
  }
  try {
    const selected = await selectedEngine(
      bundledRuntime().root,
      async (bytes) => (await safeStorage.decryptStringAsync(bytes)).result,
    )
    if (!selected) return
    await activateEngine(selected)
    active = selected.version
  } catch {
    // Keep the built-in binary if an update was moved, changed or cannot be decrypted.
    rejected = true
  }
}

const repo = 'repos/Rsdvb/Cage-Direct/releases'
export function githubClient() {
  const env: NodeJS.ProcessEnv = {
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
  }
  for (const k of [
    'SystemRoot',
    'WINDIR',
    'LOCALAPPDATA',
    'APPDATA',
    'USERPROFILE',
    'TEMP',
    'TMP',
    'ProgramFiles',
    'ProgramData',
  ])
    if (process.env[k]) env[k] = process.env[k]
  const gh = join(
    process.env.ProgramW6432 || process.env.ProgramFiles || 'C:\\Program Files',
    'GitHub CLI',
    'gh.exe',
  )
  return { gh, env }
}
async function api(asset?: Asset): Promise<Buffer> {
  const { gh, env } = githubClient()
  const args = [
    'api',
    '--hostname',
    'github.com',
    '--method',
    'GET',
    ...(asset
      ? ['-H', 'Accept: application/octet-stream', repo + '/assets/' + asset.id]
      : [repo + '?per_page=50']),
  ]
  return new Promise((resolve, reject) => {
    const child = execFile(
      gh,
      args,
      {
        cwd: app.getPath('userData'),
        env,
        windowsHide: true,
        encoding: 'buffer',
        timeout: asset ? 300000 : 20000,
        maxBuffer: asset ? asset.size + 1 : 6 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) reject(Error('release'))
        else resolve(stdout)
      },
    )
    child.stdout?.on('data', (chunk: Buffer) => {
      if (asset && download)
        download = {
          ...download,
          current: Math.min(download.total, download.current + chunk.length),
        }
    })
    child.stdin?.end()
  })
}

async function latest() {
  return findAsset(JSON.parse((await api()).toString('utf8')), Math.max(active, next ?? 0))
}

export async function changeEngine(owner: BrowserWindow, rollback: boolean) {
  if (busy || checking) throw Error('busy')
  busy = true
  try {
    const { root, bundle } = bundledRuntime()
    await privateDirectory(root)
    if (rollback) {
      if (active === builtIn && !rejected && !next) return 'current'
      if (owner.isDestroyed()) throw Error('release')
      const result = await dialog.showMessageBox(owner, {
        type: 'question',
        title: 'Kite',
        message: '下次启动时恢复内置隔离引擎？',
        detail: '原环境数据会保留。请先确认数据格式与内置版本兼容。',
        buttons: ['取消', '恢复内置版本'],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      })
      if (result.response !== 1) return 'cancelled'
      await unlink(join(root, 'engine.bin')).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e
      })
      rejected = false
      next = active === builtIn ? undefined : builtIn
      return 'saved'
    }
    looking = true
    const asset = await latest()
    looking = false
    checked = true
    failed = false
    available = asset?.version
    if (!asset) return 'current'
    if (owner.isDestroyed()) throw Error('release')
    const answer = await dialog.showMessageBox(owner, {
      type: 'question',
      title: 'Kite',
      message: '下载并在下次启动时使用 Direct.' + asset.version + '？',
      detail:
        'GitHub · Rsdvb/Cage-Direct\n' +
        Math.ceil(asset.size / 1048576) +
        ' MiB · SHA-256 ' +
        asset.digest +
        '\n请先备份。更新只替换隔离引擎，保留内置版本。',
      buttons: ['取消', '下载并校验'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    if (answer.response !== 1) return 'cancelled'
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error('release')
    await engine()
    download = { version: asset.version, current: 0, total: asset.size }
    await stageEngine(root, bundle, asset, await api(asset), (value) =>
      safeStorage.encryptStringAsync(value),
    )
    next = asset.version
    available = undefined
    rejected = false
    return 'saved'
  } catch (e) {
    if (!rollback) failed = true
    throw e
  } finally {
    busy = looking = false
    download = undefined
  }
}
