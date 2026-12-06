// The phone's log of its link to a computer: each connection's route, lifetime and end, the tries
// between them, network changes, and whether the app was in front (shared/remote/link-log.ts
// words them, without addresses or keys). The phone keeps the last lines in memory and sends what
// its computer has not heard yet once connected to one that takes them (LINK_LOG_FEATURE), so the
// computer's own log tells a phone put away from a route that kept dropping.

import { AppState } from 'react-native'
import type { HostLink, LinkState } from '@shared/remote/link'
import {
  LINK_LOG_FEATURE,
  LINK_LOG_LINES,
  linkLine,
  type LinkEvent,
  type LinkLogMessage,
} from '@shared/remote/link-log'

/** Lines kept, sent or not: enough for a bad hour of a flapping route. */
const KEEP = 200

function clock(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`
}

/** One link's log. */
export class LinkLog {
  private readonly lines: string[] = []
  /** How many of `lines`, from the start, the computer has heard. */
  private sent = 0
  private link: HostLink | null = null
  private takes = false

  /** Notes what the link did, and sends it at once while the computer listens. */
  note(event: LinkEvent): void {
    const front = AppState.currentState !== 'background'
    this.lines.push(`${clock(new Date())} ${linkLine(event, front)}`)
    if (this.lines.length > KEEP) {
      const over = this.lines.length - KEEP
      this.lines.splice(0, over)
      this.sent = Math.max(0, this.sent - over)
    }
    if (this.takes) this.flush()
  }

  /** Follows the link: once connected to a computer that takes the log, what it missed goes. */
  attach(link: HostLink): () => void {
    this.link = link
    return link.onState((state: LinkState) => {
      this.takes = state.kind === 'connected' && state.welcome.features.includes(LINK_LOG_FEATURE)
      if (this.takes) this.flush()
    })
  }

  /** The lines kept, oldest first, for a diagnostics view. */
  get recent(): readonly string[] {
    return this.lines
  }

  private flush(): void {
    const link = this.link
    if (!link) return
    while (this.sent < this.lines.length) {
      const lines = this.lines.slice(this.sent, this.sent + LINK_LOG_LINES)
      link.send({ type: 'link.log', lines } satisfies LinkLogMessage)
      this.sent += lines.length
    }
  }
}
