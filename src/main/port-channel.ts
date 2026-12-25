import type { MessagePortMain } from 'electron'
import type { PortChannel } from '@shared/port-channel'

export function portChannelOf<T = unknown>(port: MessagePortMain): PortChannel<T> {
  return {
    send: (message) => port.postMessage(message),
    onMessage: (listener) => {
      port.on('message', (event) => listener(event.data as T))
      port.start()
    },
    onClose: (listener) => port.on('close', listener),
    close: () => port.close(),
  }
}
