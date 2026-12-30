import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HostLink, type HostLinkOptions } from '@shared/remote/link'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import { pinnedSocket, type PinnedSockets } from '../src/pinnedSocket'

function opened() {
  let emit!: Parameters<PinnedSockets['addListener']>[1]
  let id = ''
  const send = vi.fn(async () => {})
  const close = vi.fn(async () => {})
  const remove = vi.fn()
  const socket = pinnedSocket(
    {
      open: async (key) => {
        id = key
      },
      send,
      close,
      addListener: (_, listener) => {
        emit = listener
        return { remove }
      },
    },
    'wss://23.145.92.222:9443',
    'pin',
  )
  emit({ id, type: 'open' })
  return {
    socket,
    emit,
    id,
    send,
    close,
    remove,
    sent: (bytes: number) => emit({ id, type: 'sent', bytes }),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('counts UTF-8 and raw payload bytes until native completion, independently per socket', async () => {
  const a = opened()
  const b = opened()
  a.socket.send('香🪁')
  expect(a.socket.bufferedAmount).toBe(7)
  a.socket.send(new Uint8Array([0, 1, 2, 3]).subarray(1, 3))
  b.socket.send(new Uint8Array([1, 2, 3]).buffer)
  await vi.advanceTimersByTimeAsync(0)
  expect(a.socket.bufferedAmount).toBe(9)
  expect(b.socket.bufferedAmount).toBe(3)
  a.emit({ id: b.id, type: 'sent', bytes: 3 })
  a.sent(2)
  expect(a.socket.bufferedAmount).toBe(7)
  a.sent(7)
  expect(a.socket.bufferedAmount).toBe(0)
  b.emit({ id: b.id, type: 'close', code: 1006 })
  b.sent(3)
  expect(b.socket.bufferedAmount).toBe(0)
  expect(b.remove).toHaveBeenCalledOnce()
  a.socket.close()
})

it('holds a real HostLink upload over 2 MiB until the pinned transport drains', async () => {
  const { socket, sent } = opened()
  const transport = await webSocketTransport(socket, true)
  const send = vi.fn(async () => {})
  const channel = {
    send,
    sendBytes: async (_stream: number, bytes: Uint8Array) => transport.send(bytes),
    onMessage() {},
    onBytes() {},
    close() {},
    closed: new Promise<void>(() => {}),
  }
  // Only the adopted channel is a stand-in. Use the shared upload loop and drain polling.
  const link = new HostLink({
    adopt: {
      opened: { channel, transport },
      welcome: { protocol: 1, features: [] },
      later: [],
      route: { key: 'relay', relay: true },
    },
  } as unknown as HostLinkOptions)
  link.start()
  const size = 2560 * 1024
  const low = 512 * 1024
  const request = link.request('attachments.add', new Uint8Array(size)).catch(() => {})
  await vi.advanceTimersByTimeAsync(80)
  const queued = transport.buffered()
  expect(queued).toBeGreaterThan(2 * 1024 * 1024)
  expect(queued).toBeLessThan(size)
  sent(queued - low - 1)
  await vi.advanceTimersByTimeAsync(80)
  expect(transport.buffered()).toBe(low + 1)
  expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'stream.end' }))
  sent(1)
  await vi.advanceTimersByTimeAsync(20)
  expect(transport.buffered()).toBe(low + size - queued)
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'stream.end' }))
  link.stop()
  await request
  transport.close()
  expect(socket.bufferedAmount).toBe(0)
})

it('unblocks drain on native rejection or local close even without a close event', async () => {
  for (const reject of [false, true]) {
    const { socket, send, close, remove } = opened()
    const transport = await webSocketTransport(socket, true)
    if (reject) send.mockRejectedValueOnce(new Error('failed'))
    transport.send(new Uint8Array(12))
    expect(transport.buffered()).toBe(12)
    const drained = transport.drained()
    if (!reject) transport.close()
    await vi.advanceTimersByTimeAsync(20)
    await drained
    expect(transport.buffered()).toBe(0)
    expect(remove).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  }
})
