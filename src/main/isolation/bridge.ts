import { Notification, shell, type BrowserWindow } from 'electron'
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
  win: BrowserWindow,
  origin: string,
  config: string,
  renew: () => Promise<URL>,
  reconnect: () => Promise<void>,
) {
  const contents = win.webContents
  const session = contents.session
  const platform = new Platform(config)
  const selected = new Selections()
  const shared = new WindowClipboard(win, config, platform, selected)
  const notifications = new Set<Notification>()
  const trusted = () =>
    !win.isDestroyed() && !contents.isDestroyed() && isDocument(contents.getURL(), origin)
  let lifetime = new AbortController()
  let recording = false
  let pending = 0
  let picker = false
  let lastNotice = 0
  const state = () => {
    if (trusted())
      contents.send('isolation:state', win.isFocused(), win.isVisible() && !win.isMinimized())
  }
  win.on('show', state)
  win.on('hide', state)
  win.on('minimize', state)
  win.on('restore', state)
  win.on('focus', state)
  win.on('blur', state)
  contents.on('did-finish-load', state)
  const reset = () => {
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
  win.once('closed', reset)
  session.setPermissionCheckHandler(
    (source, kind, url, details) =>
      source === contents &&
      kind === 'media' &&
      url === origin &&
      trusted() &&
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
        recording = ok && !signal.aborted && trusted()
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
          // The pinned engine must travel with Kite. Installing a stock desktop
          // over this resource directory would invalidate the engine digest.
          return { phase: 'managed', message: '隔离引擎随纸鸢更新。' }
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
