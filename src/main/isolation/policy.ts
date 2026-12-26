import { lstat, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

// Direct.3 desktop protocol: https://github.com/Rsdvb/Cage-Direct/tree/3183d5fa/desktop/windows
const actions = new Set([
  'remoteInput',
  'exportDiagnostics',
  'workbenchReady',
  'appUpdate',
  'importTheme',
  'saveRecoveryKey',
  'exportTheme',
  'shareLocalProject',
  'chooseFolder',
  'clipboardRead',
  'clipboardRevision',
  'clipboardSyncCancel',
  'clipboardSyncRead',
  'clipboardSyncWrite',
  'clipboardSyncRelease',
  'desktopFileAction',
  'saveBrowserDownload',
  'browserDownloadAction',
  'clipboardReadContent',
  'appReference',
  'chooseUploadFiles',
  'uploadHostFiles',
  'clipboardWrite',
  'refreshLanguage',
  'appearance',
  'accountDevice',
  'notificationStatus',
  'requestNotificationPermission',
  'showNotification',
  'focusWindow',
  'openNotificationSettings',
  'refreshSession',
  'reconnect',
  'quitNow',
])

export function isDocument(raw: string, origin: string): boolean {
  try {
    const u = new URL(raw)
    return (
      u.origin === origin &&
      u.protocol === 'http:' &&
      u.hostname === 'localhost' &&
      !u.username &&
      !u.password &&
      u.pathname === '/'
    )
  } catch {
    return false
  }
}

export function parseNative(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid')
  const fields = value as Record<string, unknown>
  let length = 0
  for (const [key, data] of Object.entries(fields)) {
    if (!['string', 'boolean', 'number', 'undefined'].includes(typeof data) && data !== null)
      throw Error('invalid')
    length += key.length + (typeof data === 'string' ? data.length : 16)
  }
  if (length > 30 * 1024 * 1024) throw Error('invalid')
  const read = (key: string, max = 512): string => {
    const data = fields[key] ?? ''
    if (typeof data !== 'string' || data.length > max || data.includes('\0')) throw Error('invalid')
    return data
  }
  const action = read('action', 48)
  const connection = read('connection_id', 128)
  if (!actions.has(action) || (connection && !/^(local|[a-f0-9]{64})$/.test(connection)))
    throw Error('invalid')
  return { action, connection, read, fields }
}

export type NativeMessage = ReturnType<typeof parseNative>
export function guid(value: string): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) throw Error('invalid')
  return value
}

export function fileOperation(r: NativeMessage) {
  const id = r.read('id')
  if (r.action === 'uploadHostFiles') {
    const target = r.read('target')
    if (!['desktop', 'browser', 'terminal'].includes(target)) throw Error('invalid')
    if (target === 'terminal') {
      if (!/^[a-f0-9]{16}$/.test(id)) throw Error('invalid')
    } else guid(id)
    return [target, id]
  }
  if (r.action === 'desktopFileAction') return [guid(id)]
  const operation = r.action === 'saveBrowserDownload' ? 'save' : r.read('operation')
  if (r.action !== 'browserDownloadAction' && r.action !== 'saveBrowserDownload')
    throw Error('invalid')
  if (!['save', 'reveal', 'open'].includes(operation)) throw Error('invalid')
  return [operation, guid(id)]
}

export function localPath(path: string): string {
  return desktopPath(path, process.platform)
}
export function desktopPath(path: string, platform: NodeJS.Platform): string {
  if (platform === 'darwin') {
    if (
      !path.startsWith('/') ||
      path === '/' ||
      /[\p{Cc}]/u.test(path) ||
      path
        .slice(1)
        .split('/')
        .some((part) => !part || part === '.' || part === '..')
    )
      throw Error('invalid')
    return path
  }
  if (!/^[A-Za-z]:[\\/]/.test(path) || /[:\p{Cc}]/u.test(path.slice(2))) throw Error('invalid')
  return path
}
async function fingerprint(path: string): Promise<string> {
  const info = await lstat(path, { bigint: true })
  if (
    info.isSymbolicLink() ||
    !info.isFile() ||
    info.size > 2147483648n ||
    (await realpath(path)).toLowerCase() !== resolve(path).toLowerCase()
  )
    throw Error('invalid')
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('/')
}

export class Selections {
  private selections = new Map<
    string,
    { paths: string[]; identities: string[]; connection: string; expires: number }
  >()
  async remember(paths: string[], connection: string) {
    if (!connection || paths.length < 1 || paths.length > 100) throw Error('invalid')
    const identities = await Promise.all(paths.map(fingerprint))
    for (const [id, entry] of this.selections)
      if (entry.expires <= Date.now() || this.selections.size >= 16) this.selections.delete(id)
    const fileSelection = randomUUID()
    this.selections.set(fileSelection, {
      paths: paths.slice(),
      identities,
      connection,
      expires: Date.now() + 600000,
    })
    return { fileSelection, count: paths.length }
  }
  async take(id: string, connection: string) {
    const entry = this.selections.get(id)
    this.selections.delete(id)
    if (!entry || entry.connection !== connection || entry.expires <= Date.now())
      throw Error('invalid')
    const values = await Promise.all(entry.paths.map(fingerprint))
    if (values.some((value, i) => value !== entry.identities[i])) throw Error('invalid')
    return entry.paths
  }
  clear() {
    this.selections.clear()
  }
}
