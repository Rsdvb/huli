// The phone's way to its computer through Huli Cloud's relay, from any network: the fallback when
// no direct address (the local network or Tailscale) answers. The relay joins the phone to the
// computer only with a token of the computer's Huli Cloud account, and passes the channel's Noise
// messages it cannot read; the computer still decides inside the channel whether the phone may
// connect. Where the token comes from is the phone's Huli Cloud sign-in, which sets `relayTokens`;
// until it does, the relay is never dialed.

import { RELAY_URL, trustedRelay, type HostRelay } from '@shared/remote/relay'
import { dialRelay, type RelayDialResult } from '@shared/remote/relay-device'
import type { Transport } from '@shared/remote/transport'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import {
  relayAttempt,
  relayEntries,
  watchSocket,
  type EntryOutcome,
  type RouteAttempt,
} from './routeDiag'

/** How long the relay waits for a direct address to answer before it is dialed too. */
export const RELAY_GRACE_MS = 2500
/** How long the relay has to join the computer. */
const RELAY_TIMEOUT_MS = 15_000

/** A token the relay takes: a relay token or the access token of the phone's sign-in; null without. */
export type RelayTokenSource = () => Promise<string | null>

let tokens: RelayTokenSource = async () => null
let signedIn: () => boolean = () => false

/**
 * The phone's Huli Cloud sign-in hands its tokens over here, and says whether it is signed in, so a
 * token that did not come is told from no sign-in; null takes them back.
 */
export function relayTokens(source: RelayTokenSource | null, isSignedIn?: () => boolean): void {
  tokens = source ?? (async () => null)
  signedIn = source && isSignedIn ? isSignedIn : () => false
}

/** A relay token, or why there is none: no sign-in, or Kite Cloud did not give one. */
async function relayToken(): Promise<string | RelayUnavailable> {
  const token = await tokens().catch(() => null)
  if (token) return token
  return new RelayUnavailable(signedIn() ? 'no_token' : 'signed_out')
}

/** The relays a computer named that may get the account's token: Huli Cloud's own alone. */
export function relayUrls(relay: HostRelay): string[] {
  return [...new Set([...relay.urls, RELAY_URL])].filter((url) => trustedRelay(url, RELAY_URL))
}

export class RelayUnavailable extends Error {
  /** How the try went, way by way, for the 连接诊断 view and the link log. */
  attempt?: RouteAttempt

  constructor(readonly reason: string) {
    super(`The relay did not reach the computer: ${reason}`)
    this.name = 'RelayUnavailable'
  }
}

/** Dials the relays, noting how each socket ended. */
async function dialWatched(
  urls: string[],
  id: string,
  token: string,
  options: { signal?: AbortSignal; addressPin?: null },
): Promise<{ result: RelayDialResult; attempt: RouteAttempt }> {
  const startedAt = Date.now()
  const watched: { socket: WebSocket; watch: ReturnType<typeof watchSocket> }[] = []
  const result = await dialRelay({
    relays: urls,
    id,
    token,
    openSocket: (url) => {
      const socket = new WebSocket(url)
      const entry = urls.some((name) => url.startsWith(name.replace(/^http/, 'ws')))
        ? 'name'
        : 'address'
      watched.push({ socket, watch: watchSocket(socket as never, entry) })
      return socket
    },
    timeoutMs: RELAY_TIMEOUT_MS,
    ...(options.addressPin === null ? { addressPin: null } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  })
  const joined = result.kind === 'joined' ? result.socket : null
  // One outcome a way, a hedge being a second socket of it: the one that joined, else the first
  // that says more than a timeout.
  const byEntry = new Map<string, EntryOutcome>()
  for (const { socket, watch } of watched) {
    const outcome = watch.outcome(socket === joined)
    const known = byEntry.get(outcome.entry)
    if (!known || outcome.ok || (!known.ok && known.failure === 'timeout')) {
      byEntry.set(outcome.entry, outcome)
    }
  }
  const attempt = relayAttempt(result, [...byEntry.values()], startedAt, Date.now() - startedAt)
  return { result, attempt }
}

/**
 * Joins the computer through the relay; rejects without a token, when no relay joins it, or once
 * `signal` aborts. The relay is dialed by its name and, a moment later, at the address the name
 * spells (relay-device.ts), whose certificate the system checks as any.
 */
export async function dialRelayTo(
  relay: HostRelay,
  signal?: AbortSignal,
  note?: (attempt: RouteAttempt) => void,
): Promise<Transport> {
  const startedAt = Date.now()
  const token = await relayToken()
  if (typeof token !== 'string') {
    token.attempt = {
      key: 'relay',
      kind: 'relay',
      at: startedAt,
      ms: Date.now() - startedAt,
      ok: false,
      failure: token.reason === 'no_token' ? 'no_token' : 'signed_out',
    }
    note?.(token.attempt)
    throw token
  }
  const { result, attempt } = await dialWatched(relayUrls(relay), relay.id, token, {
    ...(signal ? { signal } : {}),
  })
  // A try given up, as for a new network, says nothing of the relay.
  if (result.kind !== 'aborted') note?.(attempt)
  if (result.kind !== 'joined') {
    const error = new RelayUnavailable(result.kind === 'refused' ? result.reason : result.kind)
    error.attempt = attempt
    throw error
  }
  const socket = result.socket
  // React Native's WebSocket may not count what it has buffered.
  if (typeof socket.bufferedAmount !== 'number') {
    Object.defineProperty(socket, 'bufferedAmount', { value: 0 })
  }
  const transport = await webSocketTransport(socket, true)
  // The connection log says when the relay was reached at its address.
  return result.entry === 'address' ? { ...transport, via: 'address' } : transport
}

/**
 * `dial` after a grace, so a direct address that answers wins, and not at all while a direct
 * connection is open; at once when `now`, as for a computer without a usable address.
 */
export function afterGrace(
  dial: (signal?: AbortSignal) => Promise<Transport>,
  options: { now: boolean; direct: () => boolean },
): (signal?: AbortSignal) => Promise<Transport> {
  return async (signal) => {
    if (!options.now) await new Promise((resolve) => setTimeout(resolve, RELAY_GRACE_MS))
    if (signal?.aborted) throw new RelayUnavailable('aborted')
    if (options.direct()) throw new RelayUnavailable('direct')
    return dial(signal)
  }
}

/** How a test of the relay went: the token, then each way in, each dialed alone. */
export interface RelayTest {
  token: 'ok' | 'signed_out' | 'no_token'
  entries: RouteAttempt[]
}

/**
 * Dials the relay once by each way in alone, by its name and at its address, and closes what
 * joins before any handshake, so the computer sees only a connection that went away.
 */
export async function testRelay(relay: HostRelay): Promise<RelayTest> {
  const token = await relayToken()
  if (typeof token !== 'string') {
    return { token: token.reason === 'no_token' ? 'no_token' : 'signed_out', entries: [] }
  }
  const entries = await Promise.all(
    relayEntries(relay, RELAY_URL).map(async ({ entry, url }) => {
      const { result, attempt } = await dialWatched([url], relay.id, token, { addressPin: null })
      if (result.kind === 'joined') result.socket.close(1000)
      return { ...attempt, key: url, entries: attempt.entries?.map((e) => ({ ...e, entry })) }
    }),
  )
  return { token: 'ok', entries }
}
