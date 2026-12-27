import { Notification, shell } from 'electron'
import type { Surface } from './surface'
import { testInBackground } from '../test-window'
import { confirm, nativeFiles } from './files'
import { WindowClipboard } from './clipboard'
import { Platform } from './platform'
import { isDocument, parseNative, Selections } from './policy'

const references = new Map([
  ['source', 'https://github.com/Lee-xeo/Claude-Cage/commits/main'],
  ['releases', 'https://github.com/Lee-xeo/Claude-Cage/releases'],
  ['proxy-migration', 'https://github.com/Lee-xeo/Claude-Cage/blob/main/docs/guide/network.md'],
])

export function nativeWorkbench(
  win: Surface,
  origin: string,
  config: string,
  renew: () => Promise<URL>,
  reconnect: () => Promise<void>,
) {
  const contents = win.contents
  const session = contents.session
  const platform = new Platform(config)
  const selected = new Selections()
  const shared = new WindowClipboard(win, config, platform, selected)
  win.onClipboardChange = () => shared.reset()
  const notifications = new Set<Notification>()
  const trusted = () =>
    !win.isDestroyed() && !contents.isDestroyed() && isDocument(contents.getURL(), origin)
  let lifetime = new AbortController()
  let recording = false
  let pending = 0
  let picker = false
  let lastNotice = 0
  let lastState = ''
  const state = () => {
    if (!trusted()) return
    const active = win.isFocused()
    const visible = win.isVisible()
    const value = String(active) + String(visible)
    if (value === lastState) return
    lastState = value
    if (!visible || !active) shared.cancel()
    if (!visible) recording = false
    contents.send('isolation:state', active, visible)
  }
  win.onState = state
  contents.on('did-finish-load', state)
  const reset = () => {
    lastState = ''
    lifetime.abort()
    selected.clear()
    shared.reset()
    recording = false
    for (const notification of notifications) notification.close()
    notifications.clear()
    platform.close()
  }
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      reset()
      lifetime = new AbortController()
    }
  })
  win.onMove = () => {
    // Revoke outstanding dialogs, audio and clipboard consent before reparenting.
    lifetime.abort()
    lifetime = new AbortController()
    lastState = ''
    if (trusted()) contents.send('isolation:state', false, false)
    shared.reset()
    selected.clear()
    recording = false
  }
  contents.once('destroyed', () => {
    reset()
    session.setPermissionCheckHandler(null)
    session.setPermissionRequestHandler(null)
  })
  session.setPermissionCheckHandler(
    (source, kind, url, details) =>
      source === contents &&
      kind === 'media' &&
      url === origin &&
      trusted() &&
      win.isVisible() &&
      recording &&
      details.mediaType === 'audio',
  )
  session.setPermissionRequestHandler((source, kind, done, details) => {
    if (
      source !== contents ||
      kind !== 'media' ||
      !trusted() ||
      !details.isMainFrame ||
      !isDocument(details.requestingUrl, origin) ||
      !('mediaTypes' in details) ||
      details.mediaTypes?.length !== 1 ||
      details.mediaTypes[0] !== 'audio' ||
      !win.isFocused()
    ) {
      done(false)
      return
    }
    const signal = lifetime.signal
    void confirm(win, '允许此隔离窗口使用麦克风？', '声音可能传到当前虚拟机或远程主机。').then(
      (ok) => {
        recording = ok && !signal.aborted && trusted() && win.isVisible()
        done(recording)
      },
      () => done(false),
    )
  })

  // No global handler. Child frames, downloaded documents and Kite pages have
  // no native authority, even if they manage to reach this channel.
  contents.ipc.handle('isolation:native', async (event, request: unknown) => {
    if (
      event.sender !== contents ||
      !trusted() ||
      event.senderFrame !== contents.mainFrame ||
      !isDocument(event.senderFrame.url, origin) ||
      pending >= 20
    )
      throw Error('invalid')
    const signal = lifetime.signal
    pending++
    try {
      const r = parseNative(request)
      const { action, read, connection } = r
      if (action.startsWith('clipboard')) return await shared.invoke(r)
      switch (action) {
        case 'workbenchReady':
          state()
          return true
        case 'refreshLanguage':
          return true
        case 'accountDevice':
          if (read('operation') !== 'status') throw Error('invalid')
          return { supported: false }
        case 'remoteInput':
          return false
        case 'appearance': {
          const background = read('background')
          if (/^#[0-9a-f]{6}$/i.test(background)) win.setBackgroundColor(background)
          return true
        }
        case 'appUpdate':
          return { phase: 'managed', message: '请在纸鸢设置的「隔离环境」中检查引擎更新。' }
        case 'appReference':
        case 'openNotificationSettings': {
          const address =
            action === 'appReference' ? references.get(read('kind')) : 'ms-settings:notifications'
          if (!address || !(await confirm(win, '在 Windows 中打开此链接？', address))) return false
          await shell.openExternal(address)
          return true
        }
        case 'notificationStatus':
        case 'requestNotificationPermission': {
          const supported = Notification.isSupported() && !testInBackground()
          return {
            supported,
            permission: supported ? 'authorized' : 'denied',
            canOpenSettings: true,
            sound: false,
          }
        }
        case 'showNotification': {
          const terminal = read('terminal_id', 16)
          const title = read('title', 200)
          const body = read('body', 500)
          if (!title || (terminal && !/^[0-9a-f]{16}$/.test(terminal))) throw Error('invalid')
          if (
            testInBackground() ||
            !Notification.isSupported() ||
            Date.now() - lastNotice < 1000 ||
            notifications.size >= 8
          )
            return { delivered: false }
          lastNotice = Date.now()
          const notification = new Notification({
            title: win.getTitle() + ' · ' + title,
            body,
            silent: true,
          })
          notifications.add(notification)
          notification.once('close', () => notifications.delete(notification))
          notification.once('click', () => {
            if (!trusted() || signal.aborted) return
            win.show()
            win.focus()
            contents.send('isolation:click', terminal, connection)
          })
          notification.show()
          return { delivered: true, permission: 'authorized' }
        }
        case 'focusWindow':
          win.show()
          win.focus()
          state()
          return true
        case 'refreshSession': {
          const entry = await renew()
          if (!trusted() || signal.aborted) throw Error('invalid')
          // A new origin forces a new partition. Do not send its ticket to the old document.
          return { url: entry.origin === origin ? entry.href : entry.origin + '/' }
        }
        case 'reconnect':
          setImmediate(() => {
            if (!signal.aborted && trusted()) void reconnect().catch(() => {})
          })
          return true
        case 'quitNow':
          setImmediate(() => {
            if (!signal.aborted && !win.isDestroyed()) win.close()
          })
          return true
        default: {
          if (picker) throw Error('busy')
          picker = true
          try {
            return await nativeFiles(win, config, platform, selected, r, signal)
          } finally {
            picker = false
          }
        }
      }
    } catch {
      // No platform errors, command lines, tickets, or recovery keys in logs.
      throw Error('隔离窗口未完成操作。请回到当前窗口确认权限、连接和文件后重试。')
    } finally {
      pending--
    }
  })
}
