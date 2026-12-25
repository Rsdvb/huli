// The only exposed function in an isolation window. Never import Kite IPC here.
import { contextBridge, ipcRenderer } from 'electron'

declare const location: URL
declare const window: EventTarget

if (
  process.isMainFrame &&
  location.protocol === 'http:' &&
  location.hostname === 'localhost' &&
  location.pathname === '/'
) {
  contextBridge.exposeInMainWorld('cageNativeBridge', {
    postMessage: (request: unknown) => ipcRenderer.invoke('isolation:native', request),
  })
  // Use Chromium composition events. Only the Windows WebView2 desktop owns
  // a separate Win32 IME control and should advertise cageNativeIMEAvailable.
  ipcRenderer.on('isolation:state', (_event, focused: boolean, visible: boolean) => {
    contextBridge.executeInMainWorld({
      func: (active: boolean, shown: boolean) => {
        const target = window as EventTarget & {
          cageWindowFocused?: boolean
          cageWindowVisible?: boolean
        }
        target.cageWindowFocused = active
        target.cageWindowVisible = shown
        window.dispatchEvent(new Event('cage-window-focus'))
        window.dispatchEvent(new Event('cage-window-visibility'))
        if (!active) window.dispatchEvent(new Event('cage-window-deactivated'))
      },
      args: [focused, visible],
    })
  })
  ipcRenderer.on('isolation:click', (_event, terminal: string, connection: string) => {
    window.dispatchEvent(
      new CustomEvent('cage-notification-click', {
        detail: { terminal_id: terminal, connection_id: connection },
      }),
    )
  })
}
