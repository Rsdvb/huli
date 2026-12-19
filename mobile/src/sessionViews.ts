// The one owner of which sessions the phone watches and which it shows, per link. Before it, each
// thread screen sent its own `sessions.watch`, `unwatch` and `show`: the host keeps a port's
// watches as a set and its shown sessions as one list, so the first of two screens on a session to
// close unwatched it for both (the other froze), and every screen's `show` replaced the others'
// (the session in front counted as unseen, and pushes fired for it).
//
// Screens count in here: a session is watched while any screen holds it and unwatched when the
// last lets go. The shown list is the session of the screen focused last among those mounted
// while the app is in front, so a screen pushed over it (a diff, a file) keeps it shown, and Back
// from a sub-session shows the parent again with no empty list between; it goes whenever it
// changes and again on each new connection, whose host session forgot it.

import type { HostLink, LinkState } from '@shared/remote/link'

/** What the views need of a link, so tests can pass their own. */
export type ViewsLink = Pick<HostLink, 'request' | 'onState'>

interface Watched {
  count: number
  /** The host session it was last watched on, while that watch held or is under way. */
  on: number | null
  asked: Promise<void> | null
  unwatched: boolean
}

export class SessionViews {
  private readonly watched = new Map<string, Watched>()
  /** Each mounted screen's session, the one focused last at the end. */
  private readonly shown = new Map<object, string>()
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
    const entry = this.watched.get(sessionId) ?? {
      count: 0,
      on: null,
      asked: null,
      unwatched: false,
    }
    entry.count++
    this.watched.set(sessionId, entry)
    let held = true
    return () => {
      if (!held) return
      held = false
      entry.count--
      if (entry.count > 0 || this.watched.get(sessionId) !== entry) return
      this.watched.delete(sessionId)
      if (entry.on !== null && !entry.unwatched && this.session !== null) {
        entry.unwatched = true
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
    const startedOn = this.session
    entry.on = startedOn
    const asked = this.link.request('sessions.watch', { sessionId }).then(
      () => {
        if (entry.asked === asked || (startedOn === null && entry.on === null)) {
          entry.on = this.session
          entry.asked = asked
        }
        // All holders already left while the watch was in flight: release it on the host once.
        if (this.watched.get(sessionId) !== entry && !entry.unwatched && this.session !== null) {
          entry.unwatched = true
          void this.link.request('sessions.unwatch', { sessionId }).catch(() => {})
        }
      },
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

  /** Whether `sessionId` is currently held and watched on the active host session. */
  isWatched(sessionId: string): boolean {
    const entry = this.watched.get(sessionId)
    return (
      entry !== undefined &&
      entry.asked !== null &&
      entry.on === this.session &&
      this.session !== null
    )
  }

  /**
   * Puts `screen`, showing `sessionId`, in front of the others until the returned function takes
   * it out; a screen mounted later, or focused again, comes in front of it.
   */
  holdShown(screen: object, sessionId: string): () => void {
    this.shown.delete(screen)
    this.shown.set(screen, sessionId)
    this.schedule()
    return () => {
      if (this.shown.get(screen) !== sessionId) return
      this.shown.delete(screen)
      this.schedule()
    }
  }

  /** The screen was focused again, as on Back to it: its session is the one shown. */
  focusShown(screen: object): void {
    const sessionId = this.shown.get(screen)
    if (sessionId === undefined) return
    this.shown.delete(screen)
    this.shown.set(screen, sessionId)
    this.schedule()
  }

  /** The sessions held watched and shown now, for tests and diagnostics. */
  get current(): { watched: string[]; shown: string[] } {
    return { watched: [...this.watched.keys()], shown: this.shownIds() }
  }

  private shownIds(): string[] {
    const last = [...this.shown.values()].at(-1)
    return last === undefined ? [] : [last]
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
