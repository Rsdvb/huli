// Transport abstraction for driving any Chromium DevTools Protocol (CDP) target, whether an
// Electron WebContents in Kettu's built-in browser or an external desktop browser tab.

import type { WebContents } from 'electron'

/** Huli: `session` names the child target (an out-of-process frame) an event came from. */
export type CdpMessageListener = (
  method: string,
  params: Record<string, unknown>,
  session?: string | null,
) => void

/** Minimal CDP target contract required by `BrowserCdp`. */
export interface CdpTarget {
  getURL(): string
  getTitle(): string
  isDestroyed(): boolean
  isCrashed(): boolean
  /** Huli: `session` sends the command to a child target, as an out-of-process frame. */
  sendCommand<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    session?: string,
  ): Promise<T>
  onMessage(listener: CdpMessageListener): () => void
}

/** Either a native Electron `WebContents` or an abstract `CdpTarget`. */
export type CdpTargetLike = WebContents | CdpTarget

const electronTargets = new WeakMap<WebContents, CdpTarget>()

export function isCdpTarget(value: CdpTargetLike): value is CdpTarget {
  return typeof (value as CdpTarget).sendCommand === 'function'
}

/** Adapts an Electron `WebContents` into a `CdpTarget`, caching one wrapper per instance. */
export function electronCdpTarget(contents: WebContents): CdpTarget {
  let target = electronTargets.get(contents)
  if (!target) {
    target = {
      getURL: () => (contents.isDestroyed() ? '' : contents.getURL()),
      getTitle: () => (contents.isDestroyed() ? '' : contents.getTitle()),
      isDestroyed: () => contents.isDestroyed(),
      isCrashed: () => !contents.isDestroyed() && contents.isCrashed(),
      sendCommand: <T = unknown>(
        method: string,
        params?: Record<string, unknown>,
        session?: string,
      ) => {
        if (contents.isDestroyed()) {
          return Promise.reject(new Error('Object has been destroyed'))
        }
        try {
          return (
            session === undefined
              ? contents.debugger.sendCommand(method, params)
              : contents.debugger.sendCommand(method, params, session)
          ) as Promise<T>
        } catch (error) {
          return Promise.reject(error)
        }
      },
      onMessage: (listener) => {
        if (contents.isDestroyed()) return () => {}
        const handler = (
          _event: Electron.Event,
          method: string,
          params: Record<string, unknown>,
          session?: string,
        ): void => {
          listener(method, params, session || null)
        }
        let debuggerRef: Electron.Debugger
        try {
          debuggerRef = contents.debugger
          debuggerRef.on('message', handler)
        } catch {
          return () => {}
        }
        let detached = false
        return () => {
          if (detached) return
          detached = true
          if (contents.isDestroyed()) return
          try {
            debuggerRef.removeListener?.('message', handler)
          } catch {
            // Electron tears down WebContents and its debugger wrapper when a tab closes.
          }
        }
      },
    }
    electronTargets.set(contents, target)
  }
  return target
}

/** Normalizes either an Electron `WebContents` or an already-abstract `CdpTarget`. */
export function asCdpTarget(source: CdpTargetLike): CdpTarget {
  return isCdpTarget(source) ? source : electronCdpTarget(source)
}
