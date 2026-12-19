// The phone's way to its computer through Huli Cloud's relay, from any network: the fallback when
// no direct address (the local network or Tailscale) answers. The relay joins the phone to the
// computer only with a token of the computer's Huli Cloud account, and passes the channel's Noise
// messages it cannot read; the computer still decides inside the channel whether the phone may
// connect. Where the token comes from is the phone's Huli Cloud sign-in, which sets `relayTokens`;
// until it does, the relay is never dialed.

import { RELAY_URL, relayIpAlias, type HostRelay } from '@shared/remote/relay'
import { pinnedSocket, type PinnedSockets } from './pinnedSocket'
import { regionUrls, type RelayRegions } from './relayRegions'
import { dialRelay, type RelayDialResult } from '@shared/remote/relay-device'
import type { Transport } from '@shared/remote/transport'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import {
  relayAttempt,
  regionName,
  relayNodeLabel,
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

let catalog: RelayRegions | undefined
let native: PinnedSockets | null = null
const timings = new Map<string, { ms: number; at: number }>()

export function configureRegions(
  regions: RelayRegions | undefined,
  sockets: PinnedSockets | null,
): void {
  timings.clear()
  catalog = regions
  native = sockets
}

/** The order is advisory. The first actual join wins, including on a new network. */
export function relayUrls(relay: HostRelay, preferred?: string | null): string[] {
  const times = new Map<string, number>()
  for (const [url, sample] of timings) {
    if (Date.now() - sample.at < 10 * 60_000) times.set(url, sample.ms)
    else timings.delete(url)
  }
  return regionUrls(relay, catalog?.current() ?? [], times, preferred)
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
  const regions = catalog?.current() ?? []
  const watched: { url: string; outcome(joined: WebSocket | null): EntryOutcome }[] = []
  const result = await dialRelay({
    relays: urls.map((url) => {
      const region = regions.find((r) => r.url === url)
      return region?.pin ? { url, pin: region.pin } : { url }
    }),
    staggerMs: 80,
    id,
    token,
    openSocket: (url, pin) => {
      // Recheck on each staggered/hedged attempt, including after a list rotation.
      const origin = new URL(url.replace(/^wss:/, 'https:')).origin
      const region = catalog?.current().find((r) => r.url === origin)
      const alias = origin === relayIpAlias(RELAY_URL)
      const entry = alias || pin ? 'address' : 'name'
      let socket: WebSocket
      try {
        if (origin !== RELAY_URL && !alias && (!region || (region.pin ?? undefined) !== pin)) {
          throw new Error('Unlisted relay')
        }
        socket = pin ? pinnedSocket(native, url, pin) : new WebSocket(url)
      } catch (error) {
        watched.push({
          url: origin,
          outcome: () => ({ entry, ok: false, ms: 0, failure: 'unreachable' }),
        })
        throw error
      }
      const start = Date.now()
      socket.addEventListener('open', () => {
        if (!alias) timings.set(origin, { ms: Date.now() - start, at: Date.now() })
      })
      const watch = watchSocket(socket as never, entry)
      watched.push({ url: origin, outcome: (joined) => watch.outcome(socket === joined) })
      return socket
    },
    timeoutMs: RELAY_TIMEOUT_MS,
    ...(options.addressPin === null ? { addressPin: null } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  })
  const joined = result.kind === 'joined' ? result.socket : null
  // Only hedges of the same origin share a result. Distinct IP nodes stay separate.
  const byOrigin = new Map<string, EntryOutcome>()
  for (const { url, outcome } of watched) {
    const entry = outcome(joined)
    const known = byOrigin.get(url)
    if (!known || entry.ok || (!known.ok && known.failure === 'timeout')) {
      byOrigin.set(url, {
        ...entry,
        url,
        label: relayNodeLabel(url, regions),
        ...(joined && entry.failure === 'timeout' ? { cancelled: true } : {}),
      })
    }
  }
  const attempt = relayAttempt(result, [...byOrigin.values()], startedAt, Date.now() - startedAt)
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
  preferred?: string | null,
): Promise<Transport & { region?: string }> {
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
  await catalog?.ready()
  const { result, attempt } = await dialWatched(relayUrls(relay, preferred), relay.id, token, {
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
  const region = catalog?.current().find((r) => r.url === result.relay)
  return {
    ...transport,
    ...(result.entry === 'address' || region?.pin ? { via: 'address' as const } : {}),
    ...(region ? { region: regionName(region) } : {}),
  }
}

/** One race only. HostLink may omit cooling-down addresses, so count actual
 * starts, not saved addresses. An open socket may yet fail its handshake. */
export class DirectAttempts {
  private pending = 0
  private openCount = 0
  private readonly empty = new AbortController()

  async run(open: () => Promise<Transport>): Promise<Transport> {
    this.pending++
    const ended = () => {
      if (--this.pending === 0) this.empty.abort()
    }
    try {
      const transport = await open()
      this.openCount++
      transport.onClose(() => {
        this.openCount--
        ended()
      })
      return transport
    } catch (error) {
      ended()
      throw error
    }
  }

  get opened(): boolean {
    return this.openCount > 0
  }

  get waiting(): AbortSignal | undefined {
    return this.pending ? this.empty.signal : undefined
  }
}

/**
 * `dial` after a grace, so a direct address that answers wins, and not at all while a direct
 * connection is open; at once when `now`, as for a computer without a usable address.
 */
export function afterGrace(
  dial: (signal?: AbortSignal) => Promise<Transport>,
  options: { now: boolean; direct: () => boolean; attempts?: DirectAttempts },
): (signal?: AbortSignal) => Promise<Transport> {
  return async (signal) => {
    const waiting = options.attempts?.waiting
    if (!signal?.aborted && !options.now && (!options.attempts || waiting)) {
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', finish)
          waiting?.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, RELAY_GRACE_MS)
        signal?.addEventListener('abort', finish, { once: true })
        waiting?.addEventListener('abort', finish, { once: true })
      })
    }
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
 * Dials each regional origin and the main IP alias separately, and closes what
 * joins before any handshake, so the computer sees only a connection that went away.
 */
export async function testRelay(relay: HostRelay, preferred?: string | null): Promise<RelayTest> {
  const token = await relayToken()
  if (typeof token !== 'string') {
    return { token: token.reason === 'no_token' ? 'no_token' : 'signed_out', entries: [] }
  }
  await catalog?.ready()
  const urls = relayUrls(relay, preferred)
  const regions = catalog?.current() ?? []
  const entries = await Promise.all(
    relayEntries({ ...relay, urls }, RELAY_URL, urls).map(async ({ url }) => {
      const { result, attempt } = await dialWatched([url], relay.id, token, { addressPin: null })
      if (result.kind === 'joined') result.socket.close(1000)
      return { ...attempt, key: url, label: relayNodeLabel(url, regions) }
    }),
  )
  return { token: 'ok', entries }
}
