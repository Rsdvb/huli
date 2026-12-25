import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, session } from 'electron'
import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { IsolationRequest, IsolationResult, IsolationSpace } from '@shared/isolation'
import { desktopFile } from '../desktop-output'
import { isDocument } from './policy'
import { nativeWorkbench } from './bridge'
import { closeListener, listenForClones } from './platform'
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
app.once('will-quit', closeListener)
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
            return {
              id,
              name: profile.name,
              opened,
              state: await status(profile),
              ...(profile.shared ? { shared: true } : {}),
            }
          } catch {
            return { id, name: id, opened, state: 'invalid' }
          }
        }),
      )),
    )
  }
  return result.sort((a, b) => a.name.localeCompare(b.name))
}

async function launch(profile: Profile) {
  const entry = await callEngine(profile.config, 'open')
  if (entry.status !== 'ready' || entry.clone_name !== profile.name) throw Error('failed')
  return trustedEntry(entry.url)
}

const shortcuts = {
  browser: 'newTab',
  terminal: 'newTerminal',
  project: 'openProject',
  settings: 'settings',
} as const
type Shortcut = keyof typeof shortcuts

async function shortcut(win: BrowserWindow, action: Shortcut) {
  // Fixed native actions only. Never send the address or cookies of Kite's host browser.
  const current = win.webContents
  const command = JSON.stringify(shortcuts[action])
  const accepted = await current.executeJavaScript(
    "(async()=>{for(let n=0;n<40;n++){if(typeof window.cageWorkbenchAction==='function'){await window.cageWorkbenchAction(" +
      command +
      ');return true}await new Promise(r=>setTimeout(r,100))}return false})()',
  )
  if (!accepted) throw Error('failed')
}

async function open(
  profile: Profile,
  action: IsolationRequest['action'] = 'open',
  replacing?: BrowserWindow,
): Promise<void> {
  const current = windows.get(profile.id)
  if (current && !current.isDestroyed() && !replacing) {
    if (current.isMinimized()) current.restore()
    current.show()
    current.focus()
    if (action in shortcuts) await shortcut(current, action as Shortcut)
    return
  }
  const target = await launch(profile)
  if (replacing && (windows.get(profile.id) !== replacing || replacing.isDestroyed())) return
  // This session has no Kite preload or account cookies. Even localhost ports
  // must not share a partition, since cookies do not distinguish ports.
  const space = session.fromPartition('kite-vm-' + randomUUID(), { cache: false })
  await space.setProxy({ mode: 'direct' })
  space.on('will-download', (event) => event.preventDefault())
  space.webRequest.onBeforeRequest((details, done) => {
    const local =
      details.resourceType === 'mainFrame'
        ? isDocument(details.url, target.origin)
        : sameWorkbench(details.url, target.origin)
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
      preload: desktopFile('preload', 'isolation.js'),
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
  nativeWorkbench(
    win,
    target.origin,
    profile.config,
    () => launch(profile),
    async () => {
      if (busy.has(profile.id) || windows.get(profile.id) !== win) return
      busy.add(profile.id)
      try {
        const fresh = await loadProfile(isolationRuntime().root, profile.id)
        await open(fresh, 'open', win)
      } finally {
        busy.delete(profile.id)
      }
    },
  )
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isDocument(url, target.origin)) event.preventDefault()
  })
  win.on('closed', () => {
    if (windows.get(profile.id) === win) {
      windows.delete(profile.id)
      if (!busy.has(profile.id)) {
        busy.add(profile.id)
        void callEngine(profile.config, 'release')
          .catch(() => {})
          .finally(() => busy.delete(profile.id))
      }
    }
    space.webRequest.onBeforeRequest(null)
    void space.clearStorageData().catch(() => {})
  })
  try {
    await win.loadURL(target.href)
    if (replacing && replacing.isDestroyed()) {
      win.destroy()
      return
    }
    windows.set(profile.id, win)
    replacing?.destroy()
    win.show()
  } catch {
    if (!win.isDestroyed()) win.destroy()
    if (!replacing) await callEngine(profile.config, 'release').catch(() => {})
    throw Error('failed')
  }
  if (action in shortcuts) await shortcut(win, action as Shortcut)
}

async function perform(request: unknown, root: string): Promise<IsolationResult['error']> {
  const action = parseRequest(request)
  if (action.action === 'list') return
  const id =
    action.action === 'create' ? await createProfile(root, action.name, action.shared) : action.id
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
    } else {
      await listenForClones(root, (id) => {
        void manageIsolation({ action: 'open', id })
      })
      await open(profile, action.action)
    }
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
