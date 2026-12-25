import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, session } from 'electron'
import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { IsolationResult, IsolationSpace } from '@shared/isolation'
import { backgroundPlace, keepInBackground, testInBackground } from '../test-window'
import {
  createProfile,
  loadProfile,
  parseRequest,
  profileIds,
  sameWorkbench,
  trustedEntry,
} from './profile'
import { callEngine, engine, isolationRuntime } from './runtime'

const windows = new Map<string, BrowserWindow>()
const busy = new Set<string>()
type Profile = Awaited<ReturnType<typeof loadProfile>>

async function status(profile: Profile): Promise<IsolationSpace['state']> {
  try {
    await access(join(dirname(profile.config), 'control.json'))
    const result = await callEngine(profile.config, 'status')
    if (result.account === 'setup' || result.account === 'locked') return result.account
    const data = result.data as {
      account_locked?: boolean
      vm_running?: boolean
      ready?: boolean
      job?: { running?: boolean }
      network_open?: boolean
      network_paused?: boolean
      network_error?: string
      safety?: {
        gate?: { mode?: string; policy_verified?: boolean; fault?: string; until?: string }
      }
    }
    if (!data || data.account_locked) return 'locked'
    if (data.job?.running) return 'running'
    if (!data.vm_running) return 'stopped'
    const gate = data.safety?.gate
    return data.ready === true &&
      data.network_open === true &&
      !data.network_paused &&
      !data.network_error &&
      gate?.mode === 'open' &&
      gate.policy_verified === true &&
      !gate.fault &&
      Date.parse(gate.until ?? '') > Date.now()
      ? 'ready'
      : 'blocked'
  } catch {
    return windows.has(profile.id) ? 'running' : 'offline'
  }
}

async function list(root: string): Promise<IsolationSpace[]> {
  const result: IsolationSpace[] = []
  const ids = await profileIds(root)
  // Limit concurrent native processes even with a long list of environments.
  for (let n = 0; n < ids.length; n += 3) {
    result.push(
      ...(await Promise.all(
        ids.slice(n, n + 3).map(async (id): Promise<IsolationSpace> => {
          const opened = windows.has(id)
          try {
            const profile = await loadProfile(root, id)
            return { id, name: profile.name, opened, state: await status(profile) }
          } catch {
            return { id, name: id, opened, state: 'invalid' }
          }
        }),
      )),
    )
  }
  return result.sort((a, b) => a.name.localeCompare(b.name))
}

async function open(profile: Profile): Promise<void> {
  const current = windows.get(profile.id)
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore()
    current.show()
    current.focus()
    return
  }
  const entry = await callEngine(profile.config, 'open')
  if (entry.status !== 'ready' || entry.clone_name !== profile.name) throw Error('failed')
  const target = trustedEntry(entry.url)
  // This session has no Kite preload or account cookies. Even localhost ports
  // must not share a partition, since cookies do not distinguish ports.
  const space = session.fromPartition('kite-vm-' + randomUUID(), { cache: false })
  await space.setProxy({ mode: 'direct' })
  space.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  space.setPermissionCheckHandler(() => false)
  space.on('will-download', (event) => event.preventDefault())
  space.webRequest.onBeforeRequest((details, done) => {
    const local = sameWorkbench(details.url, target.origin)
    const asset =
      details.resourceType !== 'mainFrame' &&
      (details.url.startsWith('blob:' + target.origin + '/') || details.url.startsWith('data:'))
    done({ cancel: !local && !asset })
  })
  const title = 'Kite · ' + profile.name
  const win = new BrowserWindow({
    title,
    autoHideMenuBar: true,
    width: 1260,
    height: 850,
    minWidth: 820,
    minHeight: 560,
    show: false,
    ...(testInBackground() ? backgroundPlace() : {}),
    webPreferences: {
      session: space,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  })
  if (testInBackground()) keepInBackground(win)
  win.setMenu(null)
  windows.set(profile.id, win)
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!sameWorkbench(url, target.origin)) event.preventDefault()
  })
  win.on('closed', () => {
    windows.delete(profile.id)
    space.webRequest.onBeforeRequest(null)
    void space.clearStorageData().catch(() => {})
  })
  try {
    await win.loadURL(target.href)
    win.show()
  } catch {
    if (!win.isDestroyed()) win.destroy()
    throw Error('failed')
  }
}

async function perform(request: unknown, root: string): Promise<IsolationResult['error']> {
  const action = parseRequest(request)
  if (action.action === 'list') return
  const id = action.action === 'create' ? await createProfile(root, action.name) : action.id
  if (busy.has(id)) return 'busy'
  busy.add(id)
  try {
    const profile = await loadProfile(root, id)
    if (action.action === 'stop') {
      // The idle handoff also works before registration. Only the explicit
      // confirmation in Settings may request shutdown of a busy environment.
      let reply = await callEngine(profile.config, 'release').catch(() => null)
      if (reply?.status === 'stop_required')
        reply = await callEngine(profile.config, 'stop').catch(() => null)
      if (reply?.status !== 'prepared') return 'stopFailed'
      windows.get(id)?.destroy()
    } else await open(profile)
    return
  } finally {
    busy.delete(id)
  }
}

export async function manageIsolation(request: unknown): Promise<IsolationResult> {
  try {
    await engine()
  } catch {
    return { spaces: [], error: 'unavailable' }
  }
  const { root } = isolationRuntime()
  let error: IsolationResult['error']
  try {
    error = await perform(request, root)
  } catch (e) {
    error =
      e instanceof Error && (e.message === 'duplicate' || e.message === 'invalid')
        ? e.message
        : 'failed'
  }
  try {
    return { spaces: await list(root), ...(error ? { error } : {}) }
  } catch {
    return { spaces: [], error: 'failed' }
  }
}
