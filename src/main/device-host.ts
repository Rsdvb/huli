import {
  app,
  MessageChannelMain,
  nativeImage,
  type MessagePortMain,
  type WebContents,
} from 'electron'
import {
  DEVICE_CALL_TIMEOUT_MS,
  type DeviceCall,
  type DeviceCallAnswer,
} from '@shared/device-agent'
import type { DeviceHostToMain, MainToDeviceHost } from '@shared/host-control'
import { electronNodeRuntime } from '@shared/node-runtime'
import type { PortDevice } from '@shared/remote/device'
import deviceHostPath from '../device-host/entry?modulePath'
import { compressDeviceScreenshotAnswer } from './device-screenshot'
import { locale as currentLocale, t } from './i18n'
import { createLogger } from './log'
import { UtilityHost, type UtilityHostEvent, type UtilityHostState } from './utility-host'

const log = createLogger('device-host')
const DEVICE_HOST_IDLE_MS = 5 * 60 * 1000
const DEVICE_HOST_EXEC_ARGV = ['--max-old-space-size=256']

/**
 * Huli: how long the host runs on with nothing using it, as after the side panel's + menu read
 * the devices once; the next request starts it again.
 */
export const DEVICE_HOST_REST_MS = 2 * 60_000

export interface DeviceHostDeps {
  /** Whether paired devices may use this computer's mobile devices. */
  allowDevices(): boolean
  /** The user handed a device back to the turn of `sessionId` after holding it for `durationMs`. */
  onHandedBack?(sessionId: string, durationMs: number): void
}

/**
 * Main's side of the device host, which starts on the first window's or device's port, or on the
 * first device tool call an agent makes.
 */
export class DeviceHost {
  private readonly host: UtilityHost<MainToDeviceHost, DeviceHostToMain>
  private readonly calls = new Map<number, (answer: DeviceCallAnswer) => void>()
  private readonly pending: { callId: number; call: DeviceCall }[] = []
  private readonly pendingDevicePorts: { device: PortDevice; port: MessagePortMain }[] = []
  private readonly activeAgentLeases = new Map<string, Set<string>>()
  private devicePortOpened = false
  private nextCall = 1
  /** Huli: mobile devices are on in Settings > Features. */
  private enabled = true
  /** Huli: the host said nothing uses it; it is asked to rest once this fires. */
  private idleTimer: NodeJS.Timeout | null = null
  /** Huli: calls posted to the process and not answered yet. */
  private readonly sent = new Map<number, DeviceCall>()
  /** Huli: the process is stopping to rest; calls it never served go to the next one. */
  private resting = false
  private windowsVisible = true

  constructor(deps: DeviceHostDeps) {
    this.host = new UtilityHost<MainToDeviceHost, DeviceHostToMain>({
      label: 'device-host',
      channel: 'device-host',
      modulePath: deviceHostPath,
      serviceName: 'Kettu Device Host',
      execArgv: DEVICE_HOST_EXEC_ARGV,
      idleTimeoutMs: DEVICE_HOST_IDLE_MS,
      isIdle: () =>
        this.calls.size === 0 &&
        this.pending.length === 0 &&
        !this.devicePortOpened &&
        this.activeAgentLeases.size === 0,
      initMessage: () => ({
        type: 'device-host:init',
        platform: process.platform,
        appVersion: app.getVersion(),
        locale: currentLocale(),
        nodeRuntime: electronNodeRuntime(),
        dataDir: app.getPath('userData'),
        resourcesPath: app.isPackaged ? process.resourcesPath : null,
        allowDevices: deps.allowDevices(),
        windowsVisible: this.windowsVisible,
      }),
      connectMessage: (windowId) => ({ type: 'device-host:connect', windowId }),
      shutdownMessage: { type: 'device-host:shutdown' },
      readyType: 'device-host:ready',
      stoppedType: 'device-host:stopped',
      onMessage: (message) => this.receive(message, deps),
      onReady: () => this.flushPending(),
      onExit: (_clean, reason) => {
        this.clearIdle()
        this.devicePortOpened = false
        this.activeAgentLeases.clear()
        const rested = this.resting
        this.resting = false
        if (reason === 'idle') {
          const queuedIds = new Set(this.pending.map((item) => item.callId))
          for (const [callId, resolve] of [...this.calls]) {
            if (queuedIds.has(callId)) continue
            this.calls.delete(callId)
            resolve({ error: { code: 'unavailable', message: t('deviceHost.stopped') } })
          }
          this.sent.clear()
          return
        }
        // Huli: calls waiting to be sent go to the next process after a rest.
        const lost = rested ? [...this.sent.keys()] : [...this.calls.keys()]
        for (const callId of lost) {
          this.calls.get(callId)?.({
            error: { code: 'unavailable', message: t('deviceHost.stopped') },
          })
          this.calls.delete(callId)
        }
        this.sent.clear()
        if (!rested) {
          this.pending.length = 0
          for (const entry of this.pendingDevicePorts.splice(0)) entry.port.close()
        }
      },
    })
  }

  get state(): UtilityHostState {
    return this.host.state
  }

  history(): UtilityHostEvent[] {
    return this.host.history()
  }

  connect(webContents: WebContents): void {
    this.host.connect(webContents)
  }

  revoke(webContents: WebContents): void {
    this.host.revoke(webContents)
  }

  /** A port for a paired device, starting the host if it has not run yet; null while it cannot run. */
  connectDevice(device: PortDevice): MessagePortMain | null {
    this.host.touch()
    this.host.start()
    const { port1, port2 } = new MessageChannelMain()
    if (this.host.post({ type: 'device-host:connect', windowId: -1, device }, [port1])) {
      this.devicePortOpened = true
      return port2
    }
    if (this.host.state === 'stopping') {
      this.devicePortOpened = true
      this.pendingDevicePorts.push({ device, port: port1 })
      return port2
    }
    port1.close()
    port2.close()
    return null
  }

  restart(): void {
    this.host.restart()
  }

  setAllowDevices(allowed: boolean): void {
    if (!allowed) {
      this.devicePortOpened = false
      this.host.touch()
    }
    this.host.post({ type: 'device-host:allow-devices', allowed })
  }

  /** Whether a desktop window shows, which the host lists devices again for while it does. */
  setWindowsVisible(visible: boolean): void {
    if (visible === this.windowsVisible) return
    this.windowsVisible = visible
    this.host.post({ type: 'device-host:windows-visible', visible })
  }

  /** Tells the process the interface language changed, for the text it writes. */
  localeChanged(): void {
    this.host.post({ type: 'device-host:locale', locale: currentLocale() })
  }

  endSessions(sessionIds: string[]): void {
    for (const sessionId of sessionIds) this.activeAgentLeases.delete(sessionId)
    this.host.touch()
    this.host.post({ type: 'device-host:sessions-ended', sessionIds })
  }

  /** The turn of a session whose agent acted on devices ended; null: every turn of the host. */
  turnEnded(sessionId: string | null): void {
    this.host.post({ type: 'device-host:turn-ended', sessionId })
  }

  /**
   * Huli: Settings > Features turned mobile devices off or on. Off, the host stops, with its
   * device lists and their polling, and nothing starts it until they are on again.
   */
  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return
    this.enabled = enabled
    if (enabled) this.host.unpark()
    else void this.host.park()
  }

  /** Runs an agent's device call, starting the host when it is not running. */
  call(call: DeviceCall): Promise<DeviceCallAnswer> {
    if (!this.enabled) {
      return Promise.resolve({
        error: { code: 'unavailable', message: 'Mobile devices are turned off in Settings' },
      })
    }
    this.clearIdle()
    this.host.touch()
    this.host.start()
    const callId = this.nextCall++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.calls.delete(callId)
        this.sent.delete(callId)
        const at = this.pending.findIndex((entry) => entry.callId === callId)
        if (at >= 0) this.pending.splice(at, 1)
        this.host.touch()
        resolve({ error: { code: 'failed', message: t('deviceHost.silent') } })
      }, DEVICE_CALL_TIMEOUT_MS)
      this.calls.set(callId, (answer) => {
        clearTimeout(timer)
        this.trackLease(call, answer)
        this.host.touch()
        resolve(compressDeviceScreenshotAnswer(call, answer, nativeImage))
      })
      if (this.host.post({ type: 'device-host:call', callId, call })) this.sent.set(callId, call)
      // The host is still starting; the post is retried once it reports ready.
      else this.pending.push({ callId, call })
    })
  }

  private trackLease(call: DeviceCall, answer: DeviceCallAnswer): void {
    if (call.kind === 'open' && 'result' in answer) {
      const value = answer.result.value as { device?: { id?: unknown } } | undefined
      const openedId = typeof value?.device?.id === 'string' ? value.device.id : call.deviceId
      let set = this.activeAgentLeases.get(call.sessionId)
      if (!set) {
        set = new Set()
        this.activeAgentLeases.set(call.sessionId, set)
      }
      set.add(openedId)
      return
    }
    if (call.kind === 'close') {
      const set = this.activeAgentLeases.get(call.sessionId)
      if (!set) return
      set.delete(call.deviceId)
      if (set.size === 0) this.activeAgentLeases.delete(call.sessionId)
    }
  }

  flushPending(): void {
    for (const entry of this.pendingDevicePorts.splice(0)) {
      if (
        this.host.post({ type: 'device-host:connect', windowId: -1, device: entry.device }, [
          entry.port,
        ])
      ) {
        this.devicePortOpened = true
      } else {
        entry.port.close()
      }
    }
    for (const { callId, call } of this.pending.splice(0)) {
      if (this.host.post({ type: 'device-host:call', callId, call })) this.sent.set(callId, call)
      else this.pending.push({ callId, call })
    }
  }

  stop(): Promise<void> {
    return this.host.stop()
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private receive(message: DeviceHostToMain, deps: DeviceHostDeps): void {
    if (message.type === 'device-host:idle') {
      this.clearIdle()
      if (message.idle === true && this.calls.size === 0 && this.pending.length === 0) {
        this.idleTimer = setTimeout(() => {
          this.idleTimer = null
          if (this.calls.size === 0 && this.pending.length === 0) {
            this.host.post({ type: 'device-host:rest' })
          }
        }, DEVICE_HOST_REST_MS)
      }
      return
    }
    if (message.type === 'device-host:resting') {
      this.clearIdle()
      // Stopping or parked already, it is going away anyway.
      if (this.host.state !== 'ready') return
      // A call that crossed the rest was not served: it goes to the next process.
      this.pending.unshift(...[...this.sent].map(([callId, call]) => ({ callId, call })))
      this.sent.clear()
      this.resting = true
      void this.host.rest()
      if (this.pending.length > 0) this.host.start()
      return
    }
    if (message.type === 'device-host:handed-back') {
      const { sessionId, durationMs } = message
      if (typeof sessionId === 'string' && Number.isSafeInteger(durationMs) && durationMs >= 0) {
        deps.onHandedBack?.(sessionId, durationMs)
      }
      return
    }
    if (message.type !== 'device-host:answer') {
      log.warn(`Ignored unknown message "${message.type}"`)
      return
    }
    const resolve = this.calls.get(message.callId)
    this.sent.delete(message.callId)
    if (!resolve) return
    this.calls.delete(message.callId)
    resolve(message.answer)
  }
}
