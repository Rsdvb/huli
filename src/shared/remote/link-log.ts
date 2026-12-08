// Huli: what a connection between a device and its host did, in words a log keeps: the route it
// took (the local network, Tailscale, another direct address, the relay or SSH), how long it
// lived, why it ended, how long the next took to come, and whether the device was in front. The
// host logs its devices' connections so; the desktop logs its own links to other hosts so; and a
// phone keeps a short log of its link and sends it to its computer once connected (`link.log`,
// which a host that names LINK_LOG_FEATURE takes), so the computer's log tells a phone that
// stopped answering because it went to the background from one whose route kept dropping. No line
// holds an address, a key or a token.

import type { ClosingReason } from './protocol'

/** The route a connection took, as its log line names it. */
export type RouteKind = 'lan' | 'tailscale' | 'direct' | 'relay' | 'ssh'

/** The welcome feature of hosts that take a device's `link.log`. */
export const LINK_LOG_FEATURE = 'link-log'

/** The most lines one `link.log` carries, and the longest line. */
export const LINK_LOG_LINES = 40
export const LINK_LOG_LINE_CHARS = 200

/** A device's connection log lines since the last it sent. */
export interface LinkLogMessage {
  type: 'link.log'
  lines: string[]
}

/** What a direct address is: Tailscale's (100.64.0.0/10, fd7a:115c:a1e0::/48), local, or other. */
export function addressKind(host: string): 'lan' | 'tailscale' | 'direct' {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase()
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 100 && b >= 64 && b <= 127) return 'tailscale'
    if (a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)) return 'lan'
    if ((a === 192 && b === 168) || (a === 169 && b === 254)) return 'lan'
    return 'direct'
  }
  if (bare.startsWith('fd7a:115c:a1e0:')) return 'tailscale'
  if (/^(fe8|fe9|fea|feb|fc|fd)/.test(bare) || bare === '::1') return 'lan'
  if (bare === 'localhost' || bare.endsWith('.local')) return 'lan'
  return 'direct'
}

/** A duration as a log says it: `850ms`, `34s`, `2m05s`, `1h04m`. */
export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '?'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}m`
}

/** A byte count as a log says it. */
export function bytes(count: number): string {
  if (count < 1024) return `${count} B`
  if (count < 1024 * 1024) return `${Math.round(count / 1024)} KB`
  return `${(count / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Why a connection ended: it went silent after a ping (`silent`), its carrier closed (`closed`),
 * the network changed under it (`network`), the session moved to another route (`moved`), its
 * owner stopped it (`stopped`), the computer went to sleep (`sleep`), or the host said why.
 */
export type LinkEnd =
  'silent' | 'closed' | 'network' | 'moved' | 'stopped' | 'sleep' | ClosingReason

/** What a device's link did, for its connection log. */
export type LinkEvent =
  /** Welcomed on `route`, `downMs` after the last connection went (null for the first). */
  | {
      type: 'up'
      route: { key: string; relay: boolean }
      /** How the carrier reached the host, as `address` for a relay joined at its IP. */
      via?: string
      resumed: boolean
      downMs: number | null
      /** Tries that failed since the last connection went. */
      failures: number
    }
  | {
      type: 'down'
      route: { key: string; relay: boolean }
      upMs: number
      end: LinkEnd
      /** Bytes this side had handed to the carrier that had not left. */
      buffered: number
    }
  /** A try failed after `ms`; `aborted` when the network changed under it. */
  | { type: 'failed'; ms: number; failures: number; aborted: boolean }
  | { type: 'moved'; from: string; to: { key: string; relay: boolean } }
  /** The network changed: tries under way were given up, or the connection was pinged. */
  | { type: 'network'; connected: boolean }
  /**
   * Huli: one route of a try did not get through, and why, in the device's words (`none known`,
   * `DNS failed`, `refused 403`); a device says each once a disconnection, not each try.
   */
  | { type: 'route'; route: RouteKind; words: string }

/** The route a link's route key names: the relay, or a direct `host:port`. */
export function routeKindOf(route: { key: string; relay: boolean }): RouteKind {
  if (route.relay) return 'relay'
  const at = route.key.lastIndexOf(':')
  return addressKind(at > 0 ? route.key.slice(0, at) : route.key)
}

/** The route as a line names it: `relay`, `relay (address)`, `lan`, ... */
function routeWords(route: { key: string; relay: boolean }, via?: string): string {
  const kind = routeKindOf(route)
  return via ? `${kind} (${via})` : kind
}

/** One line of a device's connection log; `front` says whether the app was in front. */
export function linkLine(event: LinkEvent, front: boolean): string {
  const where = front ? 'front' : 'background'
  switch (event.type) {
    case 'up': {
      const after =
        event.downMs === null
          ? ''
          : ` after ${duration(event.downMs)}${event.failures > 0 ? `, ${event.failures} failed tries` : ''}`
      return `up over ${routeWords(event.route, event.via)}${after}, ${event.resumed ? 'resumed' : 'new session'} (${where})`
    }
    case 'down': {
      const backlog = event.buffered > 0 ? `, ${bytes(event.buffered)} unsent` : ''
      return `down over ${routeWords(event.route)} after ${duration(event.upMs)}: ${event.end}${backlog} (${where})`
    }
    case 'failed':
      return `try ${event.aborted ? 'given up for a new network' : 'failed'} after ${duration(event.ms)} (${event.failures} in a row, ${where})`
    case 'moved':
      return `moved from ${routeWords({ key: event.from, relay: event.from === 'relay' })} to ${routeWords(event.to)} (${where})`
    case 'network':
      return `network changed while ${event.connected ? 'connected' : 'connecting'} (${where})`
    case 'route':
      return `${event.route}: ${event.words} (${where})`
  }
}

/**
 * The lines of a device's `link.log` the host keeps: at most LINK_LOG_LINES, each cut to
 * LINK_LOG_LINE_CHARS with anything but printable ASCII replaced, so a line cannot forge another
 * log line; null when it is no such message.
 */
export function parseLinkLog(value: unknown): string[] | null {
  if (typeof value !== 'object' || value === null) return null
  const { type, lines } = value as Record<string, unknown>
  if (type !== 'link.log' || !Array.isArray(lines)) return null
  return lines
    .slice(0, LINK_LOG_LINES)
    .filter((line): line is string => typeof line === 'string')
    .map((line) => line.slice(0, LINK_LOG_LINE_CHARS).replace(/[^\x20-\x7e]/g, '?'))
}
