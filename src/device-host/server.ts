import { t } from '@shared/hosts-text'
import { withOperation } from '@shared/log/process-log'
import { logRequest } from '@shared/log/requests'
import type { DeviceEvent, DeviceMethod } from '@shared/device-host'
import type { PortChannel } from '@shared/port-channel'
import type { FromPort, PortError, ToPort } from '@shared/port-rpc'
import type { PortDevice } from '@shared/remote/device'
import { DeviceError } from './devices'
import { ValidationError, validators } from './validate'

type Port = PortChannel<FromPort<DeviceEvent>>

export type Handlers = {
  [M in DeviceMethod]: (port: string, params: ReturnType<(typeof validators)[M]>) => unknown
}

/**
 * The device side of each port, a window's or a paired device's: the shared envelope, validation
 * and dispatch. A paired device's port is served only while the owner lets devices use the host.
 */
export class PortServer {
  private readonly ports = new Map<string, Port>()
  private readonly devices = new Map<string, PortDevice>()
  /** Huli: the windows' ports that show the device list (`devices.listen`). */
  private readonly listening = new Set<string>()
  /** Huli: ports of no window, as a paired device's, which want the list as long as they are open. */
  private readonly others = new Set<string>()
  private readonly devicePortIds = new Map<string, number>()
  private inFlight = 0
  /** Huli: the host agreed to stop while unused: requests go unanswered, and clients send them again. */
  private resting = false
  private allowDevices = false
  private nextPort = 1

  constructor(
    private readonly handlers: Handlers,
    private readonly onOpen: () => void,
    private readonly onClose: (port: string, devicePortId?: number) => void,
    private readonly warn: (message: string) => void,
    /** Huli: a request was answered. */
    private readonly onAnswered: () => void = () => undefined,
  ) {}

  get size(): number {
    return this.ports.size
  }

  /** Huli: some port shows the device list; one of no window always counts, as it did. */
  get wantsList(): boolean {
    return this.listening.size > 0 || this.others.size > 0
  }

  /** Huli: no request is in flight and no port wants the list. */
  get unused(): boolean {
    return this.inFlight === 0 && !this.wantsList
  }

  listen(portId: string, on: boolean): void {
    if (on && this.ports.has(portId)) this.listening.add(portId)
    else this.listening.delete(portId)
  }

  /** Huli: stops serving requests, as the process is about to exit. */
  rest(): void {
    this.resting = true
  }

  /** Huli: a window shows the device list. */
  get windowsWatch(): boolean {
    for (const id of this.listening) if (!this.devices.has(id)) return true
    return false
  }

  /**
   * Huli: a client beyond the windows wants the list polled, whose screen the host cannot see: a
   * paired device that watches it, or one that cannot say (an older client's port, which wants it
   * as long as it is open).
   */
  get devicesWatch(): boolean {
    for (const id of this.listening) if (this.devices.has(id)) return true
    for (const id of this.others) if (!this.devices.has(id)) return true
    return this.servesLegacyDevices
  }

  /** Whether `portId` belongs to a paired remote device rather than a local desktop window. */
  isDevice(portId: string): boolean {
    return this.devices.has(portId)
  }

  /** Whether any paired device port lacks `device-list-watch` and relies on unconditional polling. */
  get servesLegacyDevices(): boolean {
    for (const device of this.devices.values()) {
      if (device.deviceListWatch !== true) return true
    }
    return false
  }

  attach(
    port: Port,
    windowId: number,
    device: PortDevice | null = null,
    devicePortId?: number,
  ): void {
    const id = `${windowId}:${this.nextPort++}`
    this.ports.set(id, port)
    if (device) {
      this.devices.set(id, device)
      if (devicePortId !== undefined) this.devicePortIds.set(id, devicePortId)
    }
    if (device || windowId < 0) this.others.add(id)
    port.onClose(() => this.closed(id))
    port.onMessage((data) => void this.receive(id, port, data))
    this.onOpen()
  }

  setAllowDevices(allowed: boolean): void {
    this.allowDevices = allowed
    if (allowed) return
    for (const id of [...this.devices.keys()]) {
      const port = this.ports.get(id)
      this.closed(id)
      port?.close()
    }
  }

  send(portId: string, event: DeviceEvent): void {
    this.ports.get(portId)?.send({ type: 'event', event })
  }

  broadcast(event: DeviceEvent): void {
    for (const [id, port] of this.ports) {
      if (this.allowDevices || !this.devices.has(id)) port.send({ type: 'event', event })
    }
  }

  closeAll(): void {
    const ports = [...this.ports.values()]
    this.ports.clear()
    this.devices.clear()
    this.listening.clear()
    this.others.clear()
    this.devicePortIds.clear()
    for (const port of ports) port.close()
  }

  private async receive(portId: string, port: Port, data: unknown): Promise<void> {
    if (this.resting) return
    const request = data as ToPort
    if (
      typeof request !== 'object' ||
      request === null ||
      request.type !== 'request' ||
      !Number.isSafeInteger(request.id)
    ) {
      this.warn('Ignored a malformed message')
      return
    }
    const device = this.devices.get(portId)
    if (device && !this.allowDevices) {
      this.reply(port, request.id, {
        code: 'forbidden',
        message: t('devices.notAllowed'),
      })
      return
    }
    const method = request.method as DeviceMethod
    if (typeof method !== 'string' || !Object.hasOwn(validators, method)) {
      this.reply(port, request.id, {
        code: 'unknown_method',
        message: `Unknown method "${String(method)}"`,
      })
      return
    }
    this.inFlight++
    try {
      const params = validators[method](request.params)
      // Frames are acknowledged many times a second; the log keeps the rest.
      if (method !== 'devices.ack' && method !== 'devices.input') {
        logRequest(method, params, device?.id ?? null)
      }
      const handler = this.handlers[method] as (port: string, params: unknown) => unknown
      const result = await withOperation(`${portId}.${request.id}`, () => handler(portId, params))
      port.send({ type: 'response', id: request.id, result: result ?? null })
    } catch (error) {
      this.reply(port, request.id, toPortError(error))
    } finally {
      this.inFlight--
    }
    this.onAnswered()
  }

  private closed(id: string): void {
    if (!this.ports.delete(id)) return
    this.devices.delete(id)
    this.listening.delete(id)
    this.others.delete(id)
    const devicePortId = this.devicePortIds.get(id)
    this.devicePortIds.delete(id)
    if (devicePortId !== undefined) this.onClose(id, devicePortId)
    else this.onClose(id)
  }

  private reply(port: Port, id: number, error: PortError): void {
    port.send({ type: 'error', id, error })
  }
}

function toPortError(error: unknown): PortError {
  if (error instanceof ValidationError) return { code: 'invalid_params', message: error.message }
  if (error instanceof DeviceError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.data !== undefined ? { data: error.data } : {}),
    }
  }
  return { code: 'internal', message: error instanceof Error ? error.message : String(error) }
}
