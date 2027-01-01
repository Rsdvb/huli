import { randomUUID } from 'node:crypto'
import { app, type BrowserWindow, session, shell, dialog } from 'electron'
import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { IsolationRequest, IsolationResult, IsolationSpace } from '@shared/isolation'
import { t } from '../i18n'
import { mapWithConcurrency } from '../map-with-concurrency'
import { ensureTransfers } from './transfers'
import { transferVM } from './vm-dialog'
import { removeProfile } from './remove'
import { sections, showSettings } from './navigation'
import { desktopFile } from '../desktop-output'
import { isDocument } from './policy'
import { supportsDedicatedVM } from '@shared/isolation'
import { clipboardPolicy, setClipboardPolicy } from './clipboard-policy'
import { nativeWorkbench } from './bridge'
import { closeListener, listenForClones } from './platform'
import { Surface, type DockTarget } from './surface'
import { dockRequest, viewKey } from './dock-policy'
import { claimGateway, controllerIdentity, foreignGateway, legacyAccess } from './legacy'
import { changeEngine, checkAlerts, setAlerts, updateInfo } from './update'
import { guestMode, restoreHost, checkSession } from './browser-route'
import { attachBrowser } from './guest-browser'
import {
  createProfile,
  loadProfile,
  parseRequest,
  profileIds,
  sameWorkbench,
  trustedEntry,
} from './profile'
import { confirmExit, summarize } from './status'
import { allowAccount, chatAccounts } from './chat-access'
import { agentCall, callEngine, engine, isolationRuntime, activeRuntime } from './runtime'
import { activate, activationView, changingIsolation } from './activation'

const windows = new Map<string, Surface>()
const busy = new Set<string>()
/** A whole VM going into or out of a package, which a page opened meanwhile shows. */
let transferring: IsolationResult['transferring']
const stopping = new Set<string>()
const renewals = new Map<string, Set<Promise<URL>>>()
// What a closed workbench still settles with its engine.
const releases = new Map<string, Promise<unknown>>()
const ownedControllers = new Map<string, string>()

async function external({ id, config }: Profile) {
  // A VM may keep running without a workbench. Never take over the other
  // edition's live desktop gateway when both editions share the same VM root.
  if (!id.startsWith('legacy')) return foreignGateway(config)
  const identity = await controllerIdentity(config)
  if (!identity) ownedControllers.delete(config)
  return !!identity && identity !== ownedControllers.get(config)
}
app.once('will-quit', closeListener)
type Profile = Awaited<ReturnType<typeof loadProfile>>

function load(root: string, id: string) {
  return id.startsWith('legacy') ? legacyAccess(root).profile(id) : loadProfile(root, id)
}
async function inspectState(
  profile: Profile,
): Promise<Pick<IsolationSpace, 'state' | 'installation'>> {
  try {
    await access(join(dirname(profile.config), 'control.json'))
    return summarize(await callEngine(profile.config, 'status'))
  } catch {
    return { state: windows.has(profile.id) ? 'running' : 'offline' }
  }
}
async function status(profile: Profile) {
  return (await inspectState(profile)).state
}

async function list(root: string): Promise<IsolationSpace[]> {
  const ids = await profileIds(root)
  const linked = await legacyAccess(root)
    .ids()
    .catch(() => ['legacy'])
  ids.push(...linked)
  // Let the next profile start as soon as a slot is free, even while a
  // stopped controller in the same batch is waiting for its timeout.
  const result = await mapWithConcurrency(ids, 3, async (id): Promise<IsolationSpace> => {
    const opened = windows.has(id)
    try {
      const profile = await load(root, id)
      if (!profile.shared && !supportsDedicatedVM(activeRuntime()?.macEngine)) {
        return { id, name: profile.name, opened, state: 'blocked' }
      }
      return {
        id,
        name: profile.name,
        ...(!id.startsWith('legacy')
          ? { clipboard: await clipboardPolicy(profile.config).catch(() => undefined) }
          : {}),
        opened,
        ...(!opened && (await external(profile))
          ? { state: 'external' as const }
          : await inspectState(profile)),
        ...(profile.shared && !id.startsWith('legacy')
          ? { accounts: await chatAccounts(profile.config, id).catch(() => []) }
          : {}),
        ...(profile.shared ? { shared: true } : {}),
      }
    } catch (e) {
      return {
        id,
        name: id,
        opened,
        state: e instanceof Error && e.message === 'diskMissing' ? 'diskMissing' : 'invalid',
      }
    }
  })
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
  } else await claimGateway(profile.config)
  return target
}

// Refreshing a desktop ticket can start the gateway. Drain existing requests
// before handoff and never issue another ticket during a confirmed stop.
async function renew(profile: Profile) {
  const { id } = profile
  if (stopping.has(id)) throw Error('busy')
  const pending = renewals.get(id) ?? new Set<Promise<URL>>()
  renewals.set(id, pending)
  const ticket = launch(profile)
  pending.add(ticket)
  try {
    const entry = await ticket
    if (stopping.has(id)) throw Error('busy')
    return entry
  } finally {
    pending.delete(ticket)
    if (!pending.size) renewals.delete(id)
  }
}

const shortcuts = {
  browser: 'newTab',
  terminal: 'newTerminal',
  project: 'openProject',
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
    done({ cancel: stopping.has(profile.id) || (!local && !asset) })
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
    () => renew(profile),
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
        const release = callEngine(profile.config, 'release')
          .catch(() => {})
          .finally(() => {
            busy.delete(profile.id)
            releases.delete(profile.id)
          })
        releases.set(profile.id, release)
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
  if (
    action.action === 'checkEngine' ||
    action.action === 'rollbackEngine' ||
    action.action === 'activation'
  )
    throw Error('invalid')
  if (
    !supportsDedicatedVM(activeRuntime()?.macEngine) &&
    ((action.action === 'create' && !action.shared) || action.action === 'importVM')
  )
    throw Error('invalid')
  if (action.action === 'importVM' || action.action === 'exportVM') {
    if (!owner || owner.isDestroyed() || (request as { key?: unknown }).key !== undefined)
      throw Error('invalid')
    const id = action.action === 'exportVM' ? action.id : undefined
    if (busy.has('transfer') || (id && busy.has(id))) throw Error('busy')
    busy.add('transfer')
    transferring = action.action
    if (id) busy.add(id)
    try {
      if (id) {
        const p = await loadProfile(root, id)
        if (
          windows.has(id) ||
          renewals.has(id) ||
          (await controllerIdentity(p.config)) ||
          (await callEngine(p.config, 'release').catch(() => null))?.status !== 'prepared'
        )
          throw Error('stopFirst')
      }
      return { vmTransfer: await transferVM(owner, root, action.password, id) }
    } finally {
      if (id) busy.delete(id)
      busy.delete('transfer')
      transferring = undefined
    }
  }
  if (action.action === 'list') {
    if (
      owner &&
      !owner.isDestroyed() &&
      (request as { checkAlerts?: unknown }).checkAlerts === true
    )
      if (process.platform === 'win32') checkAlerts()
    return
  }
  if (action.action === 'engineAlerts') {
    if (!owner || owner.isDestroyed()) throw Error('invalid')
    await profileIds(root)
    await setAlerts(action.enabled)
    return
  }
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
  if (token !== undefined && (!owner || action.action === 'stop' || action.action === 'remove'))
    throw Error('invalid')
  const dock: DockTarget | null =
    token === undefined || !owner ? null : { parent: owner, key: viewKey(token), rect: null }
  const id =
    action.action === 'create' ? await createProfile(root, action.name, action.shared) : action.id
  // Opening a workbench again right after it was closed waits for that.
  await releases.get(id)
  if (busy.has(id)) throw Error('busy')
  busy.add(id)
  let navigating = false
  try {
    const profile = await load(root, id)
    const legacy = id.startsWith('legacy')
    if (!profile.shared && !supportsDedicatedVM(activeRuntime()?.macEngine)) throw Error('invalid')
    // This writes only Kite's local preference, even while a controller owns the VM.
    if (action.action === 'clipboard') {
      if (!owner || owner.isDestroyed() || legacy || token !== undefined) throw Error('invalid')
      await setClipboardPolicy(profile.config, action.token, action.mode)
      windows.get(id)?.onClipboardChange()
      return
    }
    if (!windows.has(id) && (await external(profile))) throw Error('legacyBusy')
    if (action.action === 'remove') {
      if (!owner || legacy || owner.isDestroyed()) throw Error('invalid')
      if (windows.has(id) || renewals.has(id)) throw Error('stopFirst')
      await removeProfile(root, id, {
        confirm: async (name) => {
          const choice = await dialog.showMessageBox(owner, {
            type: 'warning',
            title: t('isolation.remove'),
            message: t('isolation.ask', { name }),
            detail: t('isolation.detail'),
            buttons: [t('isolation.trash'), t('isolation.cancel')],
            cancelId: 1,
            defaultId: 1,
            noLink: true,
          })
          return choice.response === 0 && !owner.isDestroyed()
        },
        idle: async (config) =>
          !windows.has(id) &&
          !renewals.has(id) &&
          (await callEngine(config, 'release').catch(() => null))?.status === 'prepared',
        trash: async (folder) => {
          if (owner.isDestroyed()) throw Error('invalid')
          await shell.trashItem(folder).catch(() => {
            throw Error('trashFailed')
          })
        },
      })
      return
    }
    if (action.action === 'chatAccess') {
      if (!owner || legacy || !profile.shared || owner.isDestroyed()) throw Error('invalid')
      if (action.allow && (await status(profile)) !== 'ready') throw Error('notReady')
      await allowAccount(profile.config, id, action.token, action.allow)
      return
    }
    if (action.action === 'power') {
      if (!owner || !windows.has(id) || (await status(profile)) !== 'stopped')
        throw Error('notReady')
      const setup = await agentCall(profile.config, 'initialization.status')
      if (setup.desktop_active || setup.required !== false || setup.prepared !== true)
        throw Error('setupFirst')
      await agentCall(profile.config, 'environment.start')
      return
    }
    if (action.action === 'stop') {
      stopping.add(id)
      // Only this workbench's ephemeral partition. Its outstanding long poll
      // can otherwise keep the gateway locked past the CLI exit deadline.
      const win = windows.get(id)
      if (win && !win.isDestroyed())
        await win.contents.session.closeAllConnections().catch(() => {})
      await Promise.allSettled(renewals.get(id) ?? [])
      const previous = await controllerIdentity(profile.config)
      const result = await callEngine(profile.config, 'release').catch(() => null)
      if (
        result?.status === 'stop_required' &&
        previous !== (await controllerIdentity(profile.config))
      )
        throw Error('stopFailed')
      const stopped =
        result?.status === 'stop_required'
          ? await callEngine(profile.config, 'stop').catch(() => null)
          : result
      if (stopped?.status === 'exiting') {
        const done = await confirmExit(
          previous,
          () => controllerIdentity(profile.config),
          async () => (await callEngine(profile.config, 'release')).status === 'prepared',
        ).catch(() => false)
        if (!done) throw Error('stopFailed')
      } else if (stopped?.status !== 'prepared') throw Error('stopFailed')
      ownedControllers.delete(profile.config)
      // Closing WebContents emits destroyed asynchronously. This stop has
      // already released the controller, so don't start a second release.
      windows.delete(id)
      win?.destroy()
      return
    }
    if (
      action.action === 'browser' ||
      action.action === 'terminal' ||
      action.action === 'project'
    ) {
      if ((await status(profile)) !== 'ready') throw Error('notReady')
    }
    if (!legacy && !windows.has(id)) {
      try {
        await ensureTransfers(root, id, async () => {
          if (!owner || owner.isDestroyed()) return
          const choice = await dialog.showOpenDialog(owner, {
            title: t('isolation.pick'),
            properties: ['openDirectory', 'createDirectory'],
          })
          if (!choice.canceled && !owner.isDestroyed()) return choice.filePaths[0]
        })
      } catch (e) {
        if (e instanceof Error && ['stopFirst', 'chooseTransfer'].includes(e.message)) throw e
        throw Error('transfer', { cause: e })
      }
    }
    if (process.platform === 'win32')
      await listenForClones(legacy ? legacyAccess(root).base : root, (clone) => {
        void manageIsolation({ action: 'open', id: legacy ? 'legacy-' + clone : clone })
      })
    await open(profile, action.action, dock)
    const win = windows.get(id)
    if (win && Object.hasOwn(sections, action.action)) {
      // Page navigation cannot change the VM. Let Stop take precedence and
      // never dispatch to a view replaced while its account state was read.
      navigating = true
      busy.delete(id)
      const view = await inspectState(profile)
      if (win !== windows.get(id) || win.isDestroyed() || stopping.has(id)) throw Error('stale')
      if (view.state === 'setup' || view.state === 'locked' || view.installation?.mode === 'active')
        return { current: id, settingsPending: true }
      const shown = await showSettings(win.contents, action.action as keyof typeof sections).catch(
        () => false,
      )
      return { current: id, settingsPending: !shown }
    }
    return { current: id }
  } finally {
    if (!navigating) {
      stopping.delete(id)
      busy.delete(id)
    }
  }
}

export async function manageIsolation(
  request: unknown,
  owner?: BrowserWindow,
): Promise<IsolationResult> {
  try {
    const frame = dockRequest(request)
    const item = request as Record<string, unknown> | null
    if (
      item &&
      (item.action === 'browserMode' ||
        item.action === 'browserHost' ||
        item.action === 'browserGuest')
    ) {
      if (!owner || owner.isDestroyed()) throw Error('invalid')
      const sessionID = checkSession(item.session)
      if (item.action === 'browserMode')
        return {
          spaces: [],
          browserMode: guestMode(sessionID, item.key === undefined ? undefined : viewKey(item.key)),
        }
      if (item.confirmed !== true) throw Error('invalid')
      if (item.action === 'browserHost') {
        restoreHost(sessionID, owner.id)
        return { spaces: [], browserMode: 'host' }
      }
      const key = viewKey(item.key)
      if (typeof item.id !== 'string' || !/^[0-9a-f]{10}$/.test(item.id)) throw Error('invalid')
      const win = windows.get(item.id)
      if (!win || win.placement?.parent !== owner || win.placement.key !== key || !win.isVisible())
        return { spaces: [], error: 'stale' }
      const profile = await loadProfile(isolationRuntime().root, item.id)
      if (profile.shared || (await status(profile)) !== 'ready')
        return { spaces: [], error: 'notReady' }
      if (
        win.placement?.key !== key ||
        win.placement.parent !== owner ||
        !win.isVisible() ||
        windows.get(item.id) !== win
      )
        return { spaces: [], error: 'stale' }
      attachBrowser(sessionID, key, win, profile.name, profile.config, profile.id)
      return { spaces: [], browserMode: 'guest' }
    }
    if (frame) {
      const win = windows.get(frame.id)
      const target = win?.placement
      if (!win || !owner || !target || target.parent !== owner || target.key !== frame.key)
        return { spaces: [], error: 'stale' }
      if (frame.action === 'closeView') win.destroy()
      else win.layout(frame.rect)
      return { spaces: [] }
    }
  } catch (e) {
    return { spaces: [], error: e instanceof Error && e.message === 'busy' ? 'busy' : 'invalid' }
  }
  const kind = (request as { action?: unknown } | null)?.action
  if (process.platform === 'darwin') {
    const { waitForRestore } = await import('./activation')
    const preparing = await waitForRestore(kind === 'list' ? 1500 : undefined)
    if (preparing) return preparing
    if (kind === 'checkEngine' || kind === 'rollbackEngine' || kind === 'engineAlerts')
      return { spaces: [], error: 'invalid' }
  }
  if (kind === 'activation') {
    try {
      const action = parseRequest(request)
      if (!owner || owner.isDestroyed() || action.action !== 'activation') throw Error('invalid')
      await activate(owner, action.source, () => !busy.size && !windows.size)
      if (!activeRuntime()) closeListener()
    } catch (e) {
      const reason = e instanceof Error ? e.message : ''
      const error =
        reason === 'busy' ||
        reason === 'legacyBusy' ||
        reason === 'socketPath' ||
        reason === 'invalid'
          ? reason
          : 'install'
      return {
        ...(activeRuntime()
          ? await manageIsolation({ action: 'list' }, owner)
          : await activationView()),
        error,
      }
    }
  }
  if (!activeRuntime()) {
    const view = await activationView()
    return kind === 'list' || kind === 'activation' ? view : { ...view, error: 'unavailable' }
  }
  if (changingIsolation() && kind !== 'list') return { spaces: [], error: 'busy' }
  try {
    await engine()
  } catch {
    return { spaces: [], error: 'unavailable' }
  }
  const { root } = isolationRuntime()
  let error: IsolationResult['error']
  let opened: Pick<IsolationResult, 'current' | 'settingsPending' | 'vmTransfer'> | undefined
  let update: IsolationResult['update']
  try {
    if (kind === 'checkEngine' || kind === 'rollbackEngine') {
      if (!owner || owner.isDestroyed()) throw Error('invalid')
      await profileIds(root)
      try {
        update = await changeEngine(owner, kind === 'rollbackEngine')
      } catch (e) {
        throw Error(e instanceof Error && e.message === 'busy' ? 'busy' : 'release', { cause: e })
      }
    } else if (kind !== 'activation') opened = await perform(request, root, owner)
  } catch (e) {
    const code = e instanceof Error ? e.message : 'failed'
    error = [
      'invalid',
      'duplicate',
      'busy',
      'stopFailed',
      'stopFirst',
      'trashFailed',
      'badVM',
      'vmSource',
      'vmSpace',
      'vmDestination',
      'transfer',
      'chooseTransfer',
      'legacyBusy',
      'legacyMissing',
      'notReady',
      'setupFirst',
      'stale',
      'release',
    ].includes(code)
      ? (code as IsolationResult['error'])
      : 'failed'
  }
  try {
    return {
      spaces: await list(root),
      ...(process.platform === 'darwin'
        ? { macEngine: activeRuntime()?.macEngine, macNative: !!activeRuntime()?.helper }
        : { engine: updateInfo() }),
      ...(transferring ? { transferring } : {}),
      ...(update ? { update } : {}),
      ...(error ? { error } : {}),
      ...opened,
    }
  } catch {
    return { spaces: [], error: 'failed' }
  }
}
