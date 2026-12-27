import { app } from 'electron'
import { join, dirname, basename } from 'node:path'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, rename, unlink } from 'node:fs/promises'
import { privateDirectory } from './profile'
import type { IsolationRuntime } from '@shared/isolation'

import { baseDigest } from './release'

let selected: { bundle: string; digest: string } | undefined
let mac: import('./mac-engine').MacEngine | undefined
export function selectMacEngine(value: typeof mac) {
  mac = value
}
let installed: string | undefined
let enabled = false
let notify: (() => void) | undefined

export function onIsolationChanged(callback: () => void) {
  notify = callback
  // Verify the optional app off the startup path once the agent host exists.
  if (process.platform === 'darwin') {
    void import('./activation').then((m) => m.restoreIsolation()).catch(() => {})
  }
}

export function publishRuntime(on: boolean) {
  if (enabled === on) return
  enabled = on
  notify?.()
}

export function activeRuntime() {
  return enabled ? isolationRuntime() : undefined
}

export function shippingRuntime(): IsolationRuntime {
  const resource = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  const bundle = join(resource, 'kite-isolation')
  const adapter = app.isPackaged
    ? join(bundle, 'adapter.mjs')
    : join(app.getAppPath(), 'tools', 'isolation', 'adapter.mjs')
  const data = app.getPath('userData')
  // Test profiles never share the installed VMs. On macOS the normal
  // Application Support prefix can exceed Lima's Unix socket path limit.
  const installedProfile = app.isPackaged && !app.commandLine.getSwitchValue('user-data-dir').trim()
  if (process.platform === 'darwin') {
    return {
      adapter,
      bundle,
      data,
      root: installedProfile ? join(app.getPath('home'), '.kite-vm') : data + '-Isolation',
    }
  }
  const root = installedProfile
    ? join(app.getPath('appData'), 'Kite Isolation-Isolation')
    : data + '-Isolation'
  return {
    adapter,
    bundle,
    root,
    helper: join(resource, 'Cage.exe'),
    helperDigest: __KITE_ISOLATION_PLATFORM__,
  }
}

export function bundledRuntime(): IsolationRuntime {
  const base = shippingRuntime()
  return installed ? { ...base, bundle: installed } : base
}

export function isolationRuntime(): IsolationRuntime {
  const base = bundledRuntime()
  if (process.platform === 'darwin') return { ...base, ...mac }
  return selected ? { ...base, bundle: selected.bundle, engineDigest: selected.digest } : base
}

export async function activateEngine(candidate: { bundle: string; digest: string }) {
  await verify(join(candidate.bundle, 'cage.exe'), candidate.digest)
  await refreshHelper(candidate.bundle)
  selected = { bundle: candidate.bundle, digest: candidate.digest }
}

export async function useInstalledBundle(bundle: string) {
  await privateDirectory(dirname(bundle))
  await privateDirectory(bundle)
  await verify(join(bundle, 'cage.exe'), baseDigest)
  await refreshHelper(bundle)
  installed = bundle
}

export async function shippedHelper() {
  return verify(join(shippingRuntime().bundle, '..', 'Cage.exe'), __KITE_ISOLATION_PLATFORM__)
}

// The helper is built by Kite. A desktop update can change its digest while
// the separately downloaded engine and the VM stay on the same version.
async function refreshHelper(bundle: string) {
  const target = join(dirname(bundle), 'Cage.exe')
  try {
    await verify(target, __KITE_ISOLATION_PLATFORM__)
  } catch {
    const source = await shippedHelper()
    const temp = join(dirname(bundle), randomUUID() + '.tmp')
    try {
      await copyFile(source, temp)
      await verify(temp, __KITE_ISOLATION_PLATFORM__)
      await rename(temp, target)
      await verify(target, __KITE_ISOLATION_PLATFORM__)
    } finally {
      checked.delete(temp)
      await unlink(temp).catch(() => {})
    }
  }
}

declare const __KITE_ISOLATION_PLATFORM__: string
const checked = new Map<string, { digest: string; changed: number; size: number; ino: number }>()
async function verify(file: string, expected: string): Promise<string> {
  const meta = await lstat(file)
  if (!expected || !meta.isFile() || meta.isSymbolicLink()) throw Error('unavailable')
  const verified = checked.get(file)
  if (
    verified?.digest === expected &&
    verified.ino === meta.ino &&
    verified.changed === meta.ctimeMs &&
    verified.size === meta.size
  )
    return file
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw Error('unavailable')
  checked.set(file, { digest: expected, changed: meta.ctimeMs, size: meta.size, ino: meta.ino })
  return file
}

export function platformHelper(): Promise<string> {
  if (process.platform === 'darwin') {
    if (!mac?.helper || !mac.helperDigest) return Promise.reject(Error('unavailable'))
    return verify(mac.helper, mac.helperDigest)
  }
  return verify(join(isolationRuntime().bundle, '..', 'Cage.exe'), __KITE_ISOLATION_PLATFORM__)
}

export async function engine(): Promise<string> {
  if (process.platform === 'darwin') {
    if (!mac) throw Error('unavailable')
    return verify(join(mac.bundle, 'cage'), mac.engineDigest)
  }
  await platformHelper()
  return verify(join(isolationRuntime().bundle, 'cage.exe'), selected?.digest ?? baseDigest)
}

export function engineEnvironment(config: string): NodeJS.ProcessEnv {
  const names = new Set(
    'systemroot windir comspec pathext path programfiles programfiles(x86) programdata appdata localappdata temp tmp tmpdir userprofile homedrive homepath home username user lang lc_all term'.split(
      ' ',
    ),
  )
  const env: NodeJS.ProcessEnv = { CLAUDE_CAGE_CONFIG: config }
  for (const [key, value] of Object.entries(process.env)) {
    if (names.has(key.toLowerCase())) env[key] = value
  }
  return env
}

export function pipeName(root: string): string {
  return 'kite-space-' + createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 32)
}

type FileAction =
  | 'diagnostics'
  | 'upload-files'
  | 'browser-file'
  | 'desktop-file'
  | 'share-project'
  | 'clipboard-files'

export async function nativeFile(
  config: string,
  command: FileAction,
  connection: string,
  args: string[],
  signal?: AbortSignal,
) {
  const cli = await engine()
  const cache = command === 'clipboard-files' && args[0] === 'cache'
  if (!cache && !/^(local|[a-f0-9]{64})$/.test(connection)) throw Error('invalid')
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = execFile(
      cli,
      [command, '--json', ...(cache ? [] : ['--connection', connection]), ...args],
      {
        env: engineEnvironment(config),
        cwd: isolationRuntime().bundle,
        windowsHide: true,
        encoding: 'utf8',
        timeout: cache ? 10000 : 1800000,
        maxBuffer: cache ? 30 * 1024 * 1024 : 2 * 1024 * 1024,
        signal,
      },
      (error, stdout) => {
        try {
          if (error) throw Error()
          const data = JSON.parse(stdout)
          if (!data || typeof data !== 'object' || Array.isArray(data) || data.status === 'error')
            throw Error()
          resolve(data)
        } catch {
          reject(Error('failed'))
        }
      },
    )
    child.stdin?.end()
  })
}

// Only a parsed, local result is used. Neither errors nor stdout may escape to IPC/logs.
export async function callEngine(config: string, action: 'open' | 'status' | 'stop' | 'release') {
  const cli = await engine()
  const env = engineEnvironment(config)
  if (action === 'open') {
    env.CAGE_DESKTOP_OWNER_PID = String(process.pid)
    const dir = dirname(config)
    if (process.platform === 'win32')
      env.KITE_ISOLATION_PIPE = pipeName(
        basename(dirname(dir)) === 'clones' ? dirname(dirname(dir)) : dir,
      )
  }
  const args =
    action === 'open'
      ? ['desktop', '--json']
      : action === 'stop'
        ? ['prepare-update', '--json', '--stop']
        : action === 'release'
          ? ['prepare-update', '--json']
          : ['agent', 'call', 'status', '--config', config]
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = execFile(
      cli,
      args,
      {
        env,
        cwd: isolationRuntime().bundle,
        timeout: action === 'status' ? 4500 : action === 'open' ? 45000 : 180000,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout) => {
        try {
          const result = JSON.parse(stdout)
          if (
            (action === 'release' || action === 'stop') &&
            result?.status === 'error' &&
            typeof result.message === 'string' &&
            /^(桌面连接服务|后台)（进程 [0-9]+）尚未退出，未强制结束进程。/.test(result.message)
          )
            return resolve({ status: 'exiting' })
          if (action === 'status' && result?.config_path === config && result.status === 'error') {
            if (result.error?.code === 'account_missing') return resolve({ account: 'setup' })
            if (result.error?.code === 'account_locked') return resolve({ account: 'locked' })
          }
          if (error) throw Error()
          if (
            !result ||
            typeof result !== 'object' ||
            (action === 'status' &&
              (result.status !== 'completed' || result.config_path !== config))
          )
            throw Error()
          resolve(result)
        } catch {
          reject(Error('failed'))
        }
      },
    )
    child.stdin?.end()
  })
}

type Operation = 'client.context' | 'initialization.status' | 'environment.start' | 'browser.new'

export async function agentCall(
  config: string,
  operation: Operation,
  payload?: { id?: string; url?: string },
) {
  const cli = await engine()
  const args = ['agent', 'call', operation, '--config', config]
  if (operation === 'client.context') args.push('--scope', 'desktop')
  if (payload) args.push('--input', '-')
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const child = execFile(
      cli,
      args,
      {
        env: engineEnvironment(config),
        cwd: isolationRuntime().bundle,
        windowsHide: true,
        encoding: 'utf8',
        timeout: operation === 'browser.new' ? 30000 : 12000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, out) => {
        try {
          if (error) throw Error('failed')
          const value = JSON.parse(out)
          if (
            value?.config_path !== config ||
            (value.status !== 'completed' &&
              !(operation === 'environment.start' && value.status === 'accepted'))
          )
            throw Error('invalid')
          resolve(value.data && typeof value.data === 'object' ? value.data : {})
        } catch {
          reject(Error('failed'))
        }
      },
    )
    child.stdin?.on('error', () => reject(Error('failed')))
    child.stdin?.end(payload ? JSON.stringify(payload) : undefined)
  })
}
