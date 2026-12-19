// Native relay sockets reject redirects. An empty pin uses the platform's
// standard chain and hostname verification.

interface SocketEvent {
  id: string
  type: 'open' | 'message' | 'close' | 'sent'
  bytes?: number
  code?: number
  text?: string
  binary?: string
}

export interface PinnedSockets {
  readonly systemTrust?: boolean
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
    send(data: string | ArrayBuffer | ArrayBufferView) {
      if (socket.readyState !== 1) return
      // Count before crossing the bridge. Enqueueing resolves the native promise;
      // only a send completion or an observed queue decrease releases bytes.
      try {
        if (typeof data === 'string') {
          socket.bufferedAmount += new TextEncoder().encode(data).byteLength
          void native.send(id, data, false).catch(socket.close)
          return
        }
        const bytes = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data)
        let raw = ''
        for (let i = 0; i < bytes.length; i += 8192)
          raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
        socket.bufferedAmount += bytes.byteLength
        void native.send(id, btoa(raw), true).catch(socket.close)
      } catch {
        socket.close()
      }
    },
    close() {
      if (socket.readyState >= 2) return
      socket.readyState = 2
      socket.bufferedAmount = 0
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
      socket.bufferedAmount = 0
    } else if (socket.readyState === 2) return
    else if (event.type === 'sent') {
      if (event.bytes && Number.isSafeInteger(event.bytes) && event.bytes > 0) {
        socket.bufferedAmount = Math.max(0, socket.bufferedAmount - event.bytes)
      }
      return
    } else if (event.type === 'open') socket.readyState = 1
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
