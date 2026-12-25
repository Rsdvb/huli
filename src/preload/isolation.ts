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
  // A Chromium permission change alone leaves an existing capture alive.
  // Stop the workbench's tracks when hidden, including a move between windows.
  contextBridge.executeInMainWorld({
    func: () => {
      type AudioTrack = EventTarget & { readyState: string; stop(): void }
      type Capture = { getAudioTracks(): AudioTrack[] }
      const target = window as EventTarget & {
        cageWindowVisible?: boolean
        navigator: { mediaDevices?: { getUserMedia: (options: unknown) => Promise<Capture> } }
      }
      const devices = target.navigator.mediaDevices
      if (!devices?.getUserMedia) return
      const capture = devices.getUserMedia.bind(devices)
      const tracks = new Set<AudioTrack>()
      let generation = 0
      const release = () => {
        generation++
        for (const track of tracks) {
          if (track.readyState !== 'ended') {
            track.stop()
            track.dispatchEvent(new Event('ended'))
          }
        }
        tracks.clear()
      }
      target.addEventListener('cage-window-visibility', () => {
        if (!target.cageWindowVisible) release()
      })
      target.addEventListener('pagehide', release)
      devices.getUserMedia = async (options) => {
        const token = generation
        const stream = await capture(options)
        for (const track of stream.getAudioTracks()) {
          if (token !== generation || !target.cageWindowVisible) track.stop()
          else {
            for (const prior of tracks) if (prior.readyState === 'ended') tracks.delete(prior)
            tracks.add(track)
            track.addEventListener('ended', () => tracks.delete(track), { once: true })
          }
        }
        if (token !== generation || !target.cageWindowVisible) throw Error('inactive')
        return stream
      }
    },
    args: [],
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
        const changed = target.cageWindowFocused !== active
        const visibility = target.cageWindowVisible !== shown
        target.cageWindowFocused = active
        target.cageWindowVisible = shown
        if (changed) window.dispatchEvent(new Event('cage-window-focus'))
        if (visibility) window.dispatchEvent(new Event('cage-window-visibility'))
        if (changed && !active) window.dispatchEvent(new Event('cage-window-deactivated'))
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
