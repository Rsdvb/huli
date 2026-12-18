import type { WebContents } from 'electron'

type Channel = 'host-sessions' | 'host-events' | 'remote-desktop'
type Page = { bindings: Map<Channel, () => void>; end: () => void }
const pages = new WeakMap<WebContents, Page>()

function watchPage(contents: WebContents): Page {
  const bindings = new Map<Channel, () => void>()
  const end = (): void => {
    contents.off('did-navigate', end)
    contents.off('render-process-gone', end)
    contents.off('destroyed', end)
    pages.delete(contents)
    const active = [...bindings.values()]
    bindings.clear()
    for (const dispose of active) dispose()
  }
  // A cancelled navigation or an in-page history change must keep the ports alive.
  contents.once('did-navigate', end)
  contents.once('render-process-gone', end)
  contents.once('destroyed', end)
  const page = { bindings, end }
  pages.set(contents, page)
  return page
}

/** A WebContents survives reloads. Each committed document owns one port per channel. */
export function bindPagePort(
  contents: WebContents,
  channel: Channel,
  dispose: () => void,
): () => void {
  const { bindings, end } = pages.get(contents) ?? watchPage(contents)
  const previous = bindings.get(channel)
  bindings.set(channel, dispose)
  previous?.()
  return () => {
    // A late close from the old port must not unregister its replacement.
    if (bindings.get(channel) !== dispose) return
    bindings.delete(channel)
    if (!bindings.size) end()
  }
}
