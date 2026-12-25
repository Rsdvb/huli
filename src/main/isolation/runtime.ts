import { app } from 'electron'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import type { IsolationRuntime } from '@shared/isolation'

const digest = '49615282d1c766838b3757c73eb6e923d5999caf35cfa6af4512b2dc18394c07'
export function isolationRuntime(): IsolationRuntime {
  const resource = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  // A sibling, so VM disks and credentials never enter Kite's backup or sync.
  const bundle = join(resource, 'kite-isolation')
  const adapter = app.isPackaged
    ? join(bundle, 'adapter.mjs')
    : join(app.getAppPath(), 'tools', 'isolation', 'adapter.mjs')
  return { adapter, bundle, root: app.getPath('userData') + '-Isolation' }
}

let verified: { file: string; changed: number; size: number } | undefined
export async function engine(): Promise<string> {
  const file = join(isolationRuntime().bundle, 'cage.exe')
  const meta = await lstat(file)
  if (!meta.isFile() || meta.isSymbolicLink()) throw Error('unavailable')
  if (verified?.file === file && verified.changed === meta.ctimeMs && verified.size === meta.size)
    return file
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== digest) throw Error('unavailable')
  verified = { file, changed: meta.ctimeMs, size: meta.size }
  return file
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

// Only a parsed, local result is used. Neither errors nor stdout may escape to IPC/logs.
export async function callEngine(config: string, action: 'open' | 'status' | 'stop' | 'release') {
  const cli = await engine()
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
        env: engineEnvironment(config),
        cwd: isolationRuntime().bundle,
        timeout: action === 'status' ? 4500 : action === 'open' ? 45000 : 180000,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout) => {
        try {
          const result = JSON.parse(stdout)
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
