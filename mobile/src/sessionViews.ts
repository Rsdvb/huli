// The one owner of which sessions the phone watches and which it shows, per link. Before it, each
// thread screen sent its own `sessions.watch`, `unwatch` and `show`: the host keeps a port's
// watches as a set and its shown sessions as one list, so the first of two screens on a session to
// close unwatched it for both (the other froze), and every screen's `show` replaced the others'
// (the session in front counted as unseen, and pushes fired for it).
//
// Screens count in here: a session is watched while any screen holds it and unwatched when the
// last lets go; the shown list is every session a focused screen holds while the app is in front,
// sent whenever it changes and again on each new connection, whose host session forgot it.

import type { HostLink, LinkState } from '@shared/remote/link'

/** What the views need of a link, so tests can pass their own. */
export type ViewsLink = Pick<HostLink, 'request' | 'onState'>

interface Watched {
  count: number
  /** The host session it was last watched on, while that watch held or is under way. */
  on: number | null
  asked: Promise<void> | null
}

export class SessionViews {
  private readonly watched = new Map<string, Watched>()
  private readonly shown = new Map<string, number>()
  /** The host session the link is on, null while it is not connected. */
  private session: number | null = null
  /** What was last sent as shown, on which host session. */
  private sent: { key: string; on: number } | null = null
  private scheduled = false

  constructor(private readonly link: ViewsLink) {
    link.onState((state) => this.state(state))
  }

  /** Holds `sessionId` watched until the returned function lets it go. */
  holdWatch(sessionId: string): () => void {
    const entry = this.watched.get(sessionId) ?? { count: 0, on: null, asked: null }
    entry.count++
    this.watched.set(sessionId, entry)
    let held = true
    return () => {
      if (!held) return
      held = false
      entry.count--
      if (entry.count > 0 || this.watched.get(sessionId) !== entry) return
      this.watched.delete(sessionId)
      if (entry.on !== null && this.session !== null) {
        void this.link.request('sessions.unwatch', { sessionId }).catch(() => {})
      }
    }
  }

  /**
   * Resolves once the host watches `sessionId` on its current session, asking it once per host
   * session however many screens wait. Fails as the request does, and is asked again next time.
   */
  ensureWatched(sessionId: string): Promise<void> {
    const entry = this.watched.get(sessionId)
    // Nobody holds it: a watch now would never be let go.
    if (!entry) return Promise.resolve()
    if (entry.asked && entry.on === this.session && this.session !== null) return entry.asked
    entry.on = this.session
    const asked = this.link.request('sessions.watch', { sessionId }).then(
      () => {},
      (error: unknown) => {
        if (entry.asked === asked) {
          entry.asked = null
          entry.on = null
        }
        throw error
      },
    )
    entry.asked = asked
    return asked
  }

  /** Holds `sessionId` among the shown sessions until the returned function lets it go. */
  holdShown(sessionId: string): () => void {
    this.shown.set(sessionId, (this.shown.get(sessionId) ?? 0) + 1)
    this.schedule()
    let held = true
    return () => {
      if (!held) return
      held = false
      const count = (this.shown.get(sessionId) ?? 1) - 1
      if (count > 0) this.shown.set(sessionId, count)
      else this.shown.delete(sessionId)
      this.schedule()
    }
  }

  /** The sessions held watched and shown now, for tests and diagnostics. */
  get current(): { watched: string[]; shown: string[] } {
    return { watched: [...this.watched.keys()], shown: this.shownIds() }
  }

  private shownIds(): string[] {
    return [...this.shown.keys()].sort()
  }

  private state(state: LinkState): void {
    const session = state.kind === 'connected' ? state.session : null
    if (session === this.session) return
    this.session = session
    if (session === null) return
    // A new host session watches and shows nothing: the screens' reads watch again, and the
    // shown list goes again now.
    for (const entry of this.watched.values()) {
      if (entry.on !== session) {
        entry.on = null
        entry.asked = null
      }
    }
    this.schedule()
  }

  /** Sends the shown list once, after whatever else changes it in the same moment. */
  private schedule(): void {
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      this.flush()
    })
  }

  private flush(): void {
    const on = this.session
    if (on === null) return
    const ids = this.shownIds()
    const key = ids.join('\n')
    if (this.sent && this.sent.key === key && this.sent.on === on) return
    this.sent = { key, on }
    void this.link.request('sessions.show', { sessionIds: ids }).catch(() => {
      // Sent again with the next change or connection.
      if (this.sent?.key === key && this.sent.on === on) this.sent = null
    })
  }
}

const views = new WeakMap<ViewsLink, SessionViews>()

/** The link's views, made on first use. */
export function viewsOf(link: ViewsLink): SessionViews {
  let found = views.get(link)
  if (!found) {
    found = new SessionViews(link)
    views.set(link, found)
  }
  return found
}
