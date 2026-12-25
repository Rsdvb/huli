import { randomUUID } from 'node:crypto'
import { app, type BrowserWindow, session } from 'electron'
import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { IsolationRequest, IsolationResult, IsolationSpace } from '@shared/isolation'
import { desktopFile } from '../desktop-output'
import { isDocument } from './policy'
import { nativeWorkbench } from './bridge'
import { closeListener, listenForClones } from './platform'
import { Surface, type DockTarget } from './surface'
import { dockRequest, viewKey } from './dock-policy'
import { legacyAccess, controllerIdentity } from './legacy'
import { changeEngine, updateInfo } from './update'
import {
  createProfile,
  loadProfile,
  parseRequest,
  profileIds,
  sameWorkbench,
  trustedEntry,
} from './profile'
import { callEngine, engine, isolationRuntime } from './runtime'

const windows = new Map<string, Surface>()
const busy = new Set<string>()
const ownedControllers = new Map<string, string>()

async function external(config: string) {
  const identity = await controllerIdentity(config)
  if (!identity) ownedControllers.delete(config)
  return !!identity && identity !== ownedControllers.get(config)
}
app.once('will-quit', closeListener)
type Profile = Awaited<ReturnType<typeof loadProfile>>

function load(root: string, id: string) {
  return id.startsWith('legacy') ? legacyAccess(root).profile(id) : loadProfile(root, id)
}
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
  const linked = await legacyAccess(root)
    .ids()
    .catch(() => ['legacy'])
  ids.push(...linked)
  // Limit concurrent native processes even with a long list of environments.
  for (let n = 0; n < ids.length; n += 3) {
    result.push(
      ...(await Promise.all(
        ids.slice(n, n + 3).map(async (id): Promise<IsolationSpace> => {
          const opened = windows.has(id)
          try {
            const profile = await load(root, id)
            return {
              id,
              name: profile.name,
              opened,
              state:
                id.startsWith('legacy') && !opened && (await external(profile.config))
                  ? 'external'
                  : await status(profile),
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
  if (
    entry.status !== 'ready' ||
    (profile.id === 'legacy' ? !!entry.clone_name : entry.clone_name !== profile.name)
  )
    throw Error('failed')
  const target = trustedEntry(entry.url)
  if (profile.id.startsWith('legacy')) {
    const identity = await controllerIdentity(profile.config)
    if (identity) ownedControllers.set(profile.config, identity)
  }
  return target
}

const shortcuts = {
  browser: 'newTab',
  terminal: 'newTerminal',
  project: 'openProject',
  settings: 'settings',
} as const
type Shortcut = keyof typeof shortcuts

async function shortcut(win: Surface, action: Shortcut) {
  // Fixed native actions only. Never send the address or cookies of Kite's host browser.
  const current = win.contents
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
  dock: DockTarget | null = null,
  replacing?: Surface,
): Promise<void> {
  const current = windows.get(profile.id)
  if (current && !current.isDestroyed() && !replacing) {
    current.present(dock)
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
  const win = new Surface(title, {
    preload: desktopFile('preload', 'isolation.js'),
    session: space,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    webviewTag: false,
    devTools: !app.isPackaged,
    spellcheck: false,
  })
  nativeWorkbench(
    win,
    target.origin,
    profile.config,
    () => launch(profile),
    async () => {
      if (busy.has(profile.id) || windows.get(profile.id) !== win) return
      busy.add(profile.id)
      try {
        const fresh = await load(isolationRuntime().root, profile.id)
        await open(fresh, 'open', win.placement, win)
      } finally {
        busy.delete(profile.id)
      }
    },
  )

  win.contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.contents.on('will-navigate', (event, url) => {
    if (!isDocument(url, target.origin)) event.preventDefault()
  })
  win.onClose = () => {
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
  }
  try {
    await win.contents.loadURL(target.href)
    if (replacing && replacing.isDestroyed()) {
      win.destroy()
      return
    }
    win.present(replacing ? replacing.placement : dock)
    windows.set(profile.id, win)
    replacing?.destroy()
  } catch {
    if (!win.isDestroyed()) win.destroy()
    if (!replacing) await callEngine(profile.config, 'release').catch(() => {})
    throw Error('failed')
  }
  if (action in shortcuts) await shortcut(win, action as Shortcut)
}

async function perform(request: unknown, root: string, owner?: BrowserWindow) {
  const action = parseRequest(request)
  if (action.action === 'checkEngine' || action.action === 'rollbackEngine') throw Error('invalid')
  if (action.action === 'list') return
  if (action.action === 'link' || action.action === 'unlink') {
    if (!owner || (request as { confirmed?: boolean }).confirmed !== true) throw Error('invalid')
    if ([...busy, ...windows.keys()].some((id) => id.startsWith('legacy')))
      throw Error('legacyBusy')
    await profileIds(root)
    if (action.action === 'link') await legacyAccess(root).link()
    else {
      for (const [file, identity] of ownedControllers) {
        if ((await controllerIdentity(file)) === identity) throw Error('legacyBusy')
      }
      await legacyAccess(root).unlink()
      ownedControllers.clear()
    }
    return
  }
  const token = (request as { key?: unknown }).key
  if (token !== undefined && (!owner || action.action === 'stop')) throw Error('invalid')
  const dock: DockTarget | null =
    token === undefined || !owner ? null : { parent: owner, key: viewKey(token), rect: null }
  const id =
    action.action === 'create' ? await createProfile(root, action.name, action.shared) : action.id
  if (busy.has(id)) throw Error('busy')
  busy.add(id)
  try {
    const profile = await load(root, id)
    const legacy = id.startsWith('legacy')
    if (legacy && !windows.has(id) && (await external(profile.config))) throw Error('legacyBusy')
    if (action.action === 'stop') {
      const result = await callEngine(profile.config, 'release').catch(() => null)
      const stopped =
        result?.status === 'stop_required'
          ? await callEngine(profile.config, 'stop').catch(() => null)
          : result
      if (stopped?.status !== 'prepared') throw Error('stopFailed')
      ownedControllers.delete(profile.config)
      windows.get(id)?.destroy()
      return
    }
    if (
      action.action === 'browser' ||
      action.action === 'terminal' ||
      action.action === 'project'
    ) {
      if ((await status(profile)) !== 'ready') throw Error('notReady')
    }
    await listenForClones(legacy ? legacyAccess(root).base : root, (clone) => {
      void manageIsolation({ action: 'open', id: legacy ? 'legacy-' + clone : clone })
    })
    await open(profile, action.action, dock)
    return id
  } finally {
    busy.delete(id)
  }
}

export async function manageIsolation(
  request: unknown,
  owner?: BrowserWindow,
): Promise<IsolationResult> {
  try {
    const frame = dockRequest(request)
    if (frame) {
      const win = windows.get(frame.id)
      const target = win?.placement
      if (!win || !owner || !target || target.parent !== owner || target.key !== frame.key)
        return { spaces: [], error: 'stale' }
      if (frame.action === 'closeView') win.destroy()
      else win.layout(frame.rect)
      return { spaces: [] }
    }
  } catch {
    return { spaces: [], error: 'invalid' }
  }
  try {
    await engine()
  } catch {
    return { spaces: [], error: 'unavailable' }
  }
  const { root } = isolationRuntime()
  let error: IsolationResult['error']
  let current: string | undefined
  let update: IsolationResult['update']
  try {
    const kind = (request as { action?: unknown } | null)?.action
    if (kind === 'checkEngine' || kind === 'rollbackEngine') {
      if (!owner || owner.isDestroyed()) throw Error('invalid')
      await profileIds(root)
      try {
        update = await changeEngine(owner, kind === 'rollbackEngine')
      } catch (e) {
        throw Error(e instanceof Error && e.message === 'busy' ? 'busy' : 'release', { cause: e })
      }
    } else current = await perform(request, root, owner)
  } catch (e) {
    const code = e instanceof Error ? e.message : 'failed'
    error = [
      'invalid',
      'duplicate',
      'busy',
      'stopFailed',
      'legacyBusy',
      'legacyMissing',
      'notReady',
      'release',
    ].includes(code)
      ? (code as IsolationResult['error'])
      : 'failed'
  }
  try {
    return {
      spaces: await list(root),
      engine: updateInfo(),
      ...(update ? { update } : {}),
      ...(error ? { error } : {}),
      ...(current ? { current } : {}),
    }
  } catch {
    return { spaces: [], error: 'failed' }
  }
}
