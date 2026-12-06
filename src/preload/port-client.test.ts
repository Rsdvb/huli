import { describe, expect, it, vi } from 'vitest'
import type { HostResetEvent } from '@shared/ipc'
import type { PortConnectionState } from '@shared/port-rpc'
import { PortClient, type ClientPort, type PortTransport } from './port-client'

function makeHarness(lazy = false) {
  let portListener: ((port: ClientPort) => void) | null = null
  let resetListener: ((event: HostResetEvent) => void) | null = null
  const requestPort = vi.fn()
  const transport: PortTransport = {
    requestPort,
    onPort: (listener) => {
      portListener = listener
    },
    onReset: (listener) => {
      resetListener = listener
    },
  }
  const client = new PortClient({
    label: 'agent host',
    methods: ['sessions.list'],
    transport,
    lazy,
  })
  const states: PortConnectionState[] = []
  client.onConnection((state) => states.push(state))
  return {
    client,
    states,
    requestPort,
    attachPort: () => {
      const port: ClientPort = {
        postMessage: vi.fn(),
        start: vi.fn(),
        close: vi.fn(),
        onmessage: null,
      }
      portListener?.(port)
      return port
    },
    emitReset: (event: HostResetEvent) => resetListener?.(event),
  }
}

describe('PortClient reset states', () => {
  it('transitions to revoked (not failed) with window_revoked errors when main revokes window IPC', async () => {
    const harness = makeHarness()
    const port = harness.attachPort()
    const inFlight = harness.client.request('sessions.list', {})

    harness.emitReset({ failed: true, revoked: true })

    expect(port.close).toHaveBeenCalledTimes(1)
    expect(harness.states).toEqual(['connected', 'revoked'])
    await expect(inFlight).rejects.toMatchObject({
      name: 'PortRequestError',
      code: 'window_revoked',
    })
    await expect(harness.client.request('sessions.list', {})).rejects.toMatchObject({
      name: 'PortRequestError',
      code: 'window_revoked',
    })
  })

  it('still transitions to failed with host_restarted errors when the utility process gives up', async () => {
    const harness = makeHarness()
    harness.attachPort()
    const inFlight = harness.client.request('sessions.list', {})

    harness.emitReset({ failed: true })

    expect(harness.states).toEqual(['connected', 'failed'])
    await expect(inFlight).rejects.toMatchObject({
      name: 'PortRequestError',
      code: 'host_restarted',
    })
    await expect(harness.client.request('sessions.list', {})).rejects.toMatchObject({
      name: 'PortRequestError',
      code: 'host_restarted',
    })
  })

  it('connects again on the next request after a host stopped while idle, and sends what it never served', async () => {
    const harness = makeHarness(true)
    harness.client.request('sessions.list', {}).catch(() => undefined)
    expect(harness.requestPort).toHaveBeenCalledTimes(1)
    const first = harness.attachPort()
    const crossed = harness.client.request('sessions.list', { crossed: true })
    expect(first.postMessage).toHaveBeenCalledTimes(2)

    harness.emitReset({ failed: false, idle: true })

    // The request that crossed the stop asks for a port at once and goes on the new one.
    expect(first.close).toHaveBeenCalledTimes(1)
    expect(harness.requestPort).toHaveBeenCalledTimes(2)
    expect(harness.states).toEqual(['connected'])
    const second = harness.attachPort()
    expect(second.postMessage).toHaveBeenCalledWith({
      type: 'request',
      id: 2,
      method: 'sessions.list',
      params: { crossed: true },
    })
    second.onmessage?.({ data: { type: 'response', id: 2, result: 'served' } })
    await expect(crossed).resolves.toBe('served')
  })

  it('stays without a port after an idle stop until the next request', async () => {
    const harness = makeHarness(true)
    const first = harness.client.request('sessions.list', {})
    const port = harness.attachPort()
    port.onmessage?.({ data: { type: 'response', id: 1, result: [] } })
    await expect(first).resolves.toEqual([])

    harness.emitReset({ failed: false, idle: true })
    expect(harness.requestPort).toHaveBeenCalledTimes(1)

    const next = harness.client.request('sessions.list', {})
    expect(harness.requestPort).toHaveBeenCalledTimes(2)
    const fresh = harness.attachPort()
    fresh.onmessage?.({ data: { type: 'response', id: 1, result: ['again'] } })
    await expect(next).resolves.toEqual(['again'])
  })
})

describe('PortClient disconnect', () => {
  it('closes the port, fails what was asked and connects again on the next request', async () => {
    const harness = makeHarness()
    const port = harness.attachPort()
    const inFlight = harness.client.request('sessions.list', {})

    harness.client.disconnect()
    expect(port.close).toHaveBeenCalledTimes(1)
    await expect(inFlight).rejects.toMatchObject({ code: 'unavailable' })
    // A reset or a port that crosses the close is not taken while disconnected.
    harness.emitReset({ failed: false })
    const late = harness.attachPort()
    expect(late.close).toHaveBeenCalledTimes(1)
    expect(harness.requestPort).toHaveBeenCalledTimes(1)

    const next = harness.client.request('sessions.list', {})
    expect(harness.requestPort).toHaveBeenCalledTimes(2)
    const fresh = harness.attachPort()
    expect(fresh.postMessage).toHaveBeenCalledWith({
      type: 'request',
      id: 1,
      method: 'sessions.list',
      params: {},
    })
    // Connected again after a close is reported again, so the page reads what it missed.
    expect(harness.states).toEqual(['connected', 'connected'])
    fresh.onmessage?.({ data: { type: 'response', id: 1, result: [] } })
    await expect(next).resolves.toEqual([])
  })
})
