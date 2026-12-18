// Only for IP endpoints vouched for by the verified region list. RN's
// WebSocket can't bind a socket to a particular certificate public key.

interface SocketEvent {
  id: string
  type: 'open' | 'message' | 'close'
  code?: number
  text?: string
  binary?: string
}

export interface PinnedSockets {
  addListener(type: 'socket', listener: (event: SocketEvent) => void): { remove(): void }
  open(id: string, url: string, pin: string): Promise<void>
  send(id: string, data: string, binary: boolean): Promise<void>
  close(id: string): Promise<void>
}

let sequence = 0
type Listener = (event: { data?: string | ArrayBufferLike; code?: number; reason?: string }) => void

/** The WebSocket subset consumed by dialRelay, watchSocket and webSocketTransport. */
export function pinnedSocket(native: PinnedSockets | null, url: string, pin: string): WebSocket {
  if (!native) throw new Error('Pinned relay transport unavailable')
  const id = String(++sequence)
  const listeners = new Map<string, Set<Listener>>()
  const socket = {
    CONNECTING: 0,
    OPEN: 1,
    readyState: 0,
    bufferedAmount: 0,
    binaryType: 'arraybuffer',
    addEventListener(type: string, listener: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener)
    },
    send(data: string | Uint8Array) {
      if (socket.readyState !== 1) return
      if (typeof data === 'string') {
        void native.send(id, data, false).catch(socket.close)
        return
      }
      let raw = ''
      for (let i = 0; i < data.length; i += 8192)
        raw += String.fromCharCode(...data.subarray(i, i + 8192))
      void native.send(id, btoa(raw), true).catch(socket.close)
    },
    close() {
      if (socket.readyState >= 2) return
      socket.readyState = 2
      void native.close(id).catch(() => {})
      // Native cancellation need not produce a delegate callback.
      queueMicrotask(() => receive({ id, type: 'close', code: 1000 }))
    },
  }
  function receive(event: SocketEvent) {
    if (event.id !== id || socket.readyState === 3) return
    if (event.type === 'close') {
      subscription.remove()
      socket.readyState = 3
    } else if (socket.readyState === 2) return
    else if (event.type === 'open') socket.readyState = 1
    const data =
      event.binary !== undefined
        ? Uint8Array.from(atob(event.binary), (c) => c.charCodeAt(0)).buffer
        : event.text
    for (const listener of [...(listeners.get(event.type) ?? [])]) {
      listener({
        data,
        code: event.code,
        reason: event.code === 1006 ? 'TLS or connection failed' : '',
      })
    }
    if (event.type === 'close') listeners.clear()
  }
  const subscription = native.addListener('socket', receive)
  try {
    void native.open(id, url, pin).catch(() => receive({ id, type: 'close', code: 1006 }))
  } catch (error) {
    subscription.remove()
    throw error
  }
  return socket as unknown as WebSocket
}
