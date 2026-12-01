// An attachment's file this computer streams from its own disk to another host: how far it got,
// over which route, and why it stopped. The remote host tells main, which tells the window that
// asked; the window's tile shows it.

import { isLocalHost } from './address'
import type { DirectAddress } from './protocol'

/** The route an upload goes over, as its tile names it: only the relays carry it for a fee. */
export type UploadRoute = 'lan' | 'tailscale' | 'direct' | 'ssh' | 'relay' | 'own-relay'

/** How far an upload got. */
export interface UploadProgress {
  sent: number
  size: number
  /** The route it goes over now; null while the host is not connected. */
  route: UploadRoute | null
  /** The times it started over from its first byte, after a drop or a move to another route. */
  restarts: number
}

/** Why a streamed upload failed, as a failure's `data.upload` says, for the window to word it. */
export type UploadFailure =
  /** The window gave it up. */
  | 'cancelled'
  /** A host from before streamed files, which takes none over its memory bound, `max`. */
  | 'older_host'
  /** Over the most the host takes, `max`. */
  | 'too_large'
  | 'no_space'
  /** The connection dropped again and again. */
  | 'dropped'
  /** The file changed on this computer while it went. */
  | 'changed'
  /** This computer could not read the file. */
  | 'unreadable'
  | 'busy'

export interface UploadFailureData {
  upload: UploadFailure
  max?: number
}

/** A failure's reason, when it is a streamed upload's. */
export function uploadFailure(error: unknown): UploadFailureData | null {
  const data = (error as { data?: unknown } | null)?.data as Record<string, unknown> | undefined
  if (typeof data?.upload !== 'string' || !UPLOAD_FAILURES.has(data.upload)) return null
  const max = data.max
  return {
    upload: data.upload as UploadFailure,
    ...(Number.isSafeInteger(max) && (max as number) > 0 ? { max: max as number } : {}),
  }
}

const UPLOAD_FAILURES: ReadonlySet<string> = new Set([
  'cancelled',
  'older_host',
  'too_large',
  'no_space',
  'dropped',
  'changed',
  'unreadable',
  'busy',
])

/** Whether a progress report is one: what main passes on from the remote host, and the page reads. */
export function isUploadProgress(value: unknown): value is UploadProgress {
  if (typeof value !== 'object' || value === null) return false
  const { sent, size, route, restarts } = value as Record<string, unknown>
  return (
    Number.isSafeInteger(sent) &&
    Number.isSafeInteger(size) &&
    (sent as number) >= 0 &&
    (sent as number) <= (size as number) &&
    Number.isSafeInteger(restarts) &&
    (restarts as number) >= 0 &&
    (route === null || isUploadRoute(route))
  )
}

const UPLOAD_ROUTES: ReadonlySet<string> = new Set([
  'lan',
  'tailscale',
  'direct',
  'ssh',
  'relay',
  'own-relay',
])

export function isUploadRoute(value: unknown): value is UploadRoute {
  return typeof value === 'string' && UPLOAD_ROUTES.has(value)
}

/** Whether the route goes through a relay, which carries every byte. */
export function viaRelay(route: UploadRoute | null): boolean {
  return route === 'relay' || route === 'own-relay'
}

/**
 * Whether an address is on a Tailscale network: its share of the carrier-grade NAT range, its
 * IPv6 prefix, or a MagicDNS name.
 */
export function isTailscaleHost(host: string): boolean {
  const lower = host.toLowerCase()
  const v4 = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(lower)
  if (v4) return Number(v4[1]) >= 64 && Number(v4[1]) <= 127
  return lower.startsWith('fd7a:115c:a1e0:') || lower.endsWith('.ts.net')
}

/**
 * The route of a connection through `address`, which is a tunnel's own when over SSH. A host on
 * this computer's own loopback is as near as one on its network.
 */
export function addressRoute(address: DirectAddress, ssh: boolean): UploadRoute {
  if (ssh) return 'ssh'
  if (isTailscaleHost(address.host)) return 'tailscale'
  const loopback = /^127\./.test(address.host) || address.host === '::1'
  return loopback || isLocalHost(address.host) ? 'lan' : 'direct'
}
