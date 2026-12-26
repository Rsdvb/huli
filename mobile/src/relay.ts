// Cloud sockets take an account token. Own sockets never do, even in the
// same race. Both still have to complete the authenticated Noise handshake.

import {
  RELAY_URL,
  relayIpAlias,
  type HostRelay,
  type OwnRelayEndpoint,
} from '@shared/remote/relay'
import { pinnedSocket, type PinnedSockets } from './pinnedSocket'
import type { RelayRegions } from './relayRegions'
import { cloudEnabled, ownNodes, planRelay, type RelayPlan } from './relayPlan'
import { dialRelay, type RelayDialResult } from '@shared/remote/relay-device'
import type { Transport } from '@shared/remote/transport'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import {
  relayAttempt,
  regionName,
  relayNodeLabel,
  ownNodeLabel,
  watchSocket,
  type EntryOutcome,
  type RouteAttempt,
} from './routeDiag'

/** How long the relay waits for a direct address to answer before it is dialed too. */
export const RELAY_GRACE_MS = 600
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

export function receiveRegions(message: unknown): void {
  void catalog?.forwarded(message)
}

/** The order is advisory. The first actual join wins, including on a new network. */
export function relayUrls(relay: HostRelay, preferred?: string | null): string[] {
  return currentPlan(relay, preferred, true).endpoints.map((e) => e.url)
}

function currentPlan(
  relay: HostRelay,
  preferred: string | null | undefined,
  withCloud: boolean,
): RelayPlan {
  const times = new Map<string, number>()
  for (const [url, sample] of timings) {
    if (Date.now() - sample.at < 10 * 60_000) times.set(url, sample.ms)
    else timings.delete(url)
  }
  return planRelay(relay, catalog?.current() ?? [], times, preferred, withCloud)
}

// A stalled cloud refresh must not hold up an otherwise usable own route.
async function cloudAuth(hasOwn: boolean) {
  if (!hasOwn) return relayToken()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      relayToken(),
      new Promise<RelayUnavailable>((resolve) => {
        timer = setTimeout(
          () => resolve(new RelayUnavailable(signedIn() ? 'no_token' : 'signed_out')),
          1500,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function prepare(relay: HostRelay, preferred?: string | null) {
  const own = ownNodes(relay)
  const cloud = cloudEnabled(relay)
  const ready = cloud && signedIn() ? catalog?.ready() : undefined
  const auth = cloud ? await cloudAuth(own.length > 0) : null
  const token = typeof auth === 'string' ? auth : null
  if (token) await (ready ?? catalog?.ready())
  const plan = currentPlan(relay, preferred, token !== null)
  return { auth, token, plan, own }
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
  plan: RelayPlan,
  own: OwnRelayEndpoint[],
  id: string,
  token: string | null,
  options: { signal?: AbortSignal; addressPin?: null },
): Promise<{ result: RelayDialResult; attempt: RouteAttempt }> {
  const startedAt = Date.now()
  const regions = catalog?.current() ?? []
  const watched: { url: string; outcome(joined: WebSocket | null): EntryOutcome }[] = []
  const result = await dialRelay({
    relays: plan.endpoints,
    mode: plan.mode,
    staggerMs: 80,
    // Leave time for a fallback and the encrypted handshake in the link's 10s budget.
    tierStaggerMs: Math.min(1200, Math.floor(7000 / Math.max(1, plan.endpoints.length))),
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
        const endpoint = plan.endpoints.find((e) => e.url === origin)
        if (endpoint?.own) {
          if (
            region ||
            endpoint.pin !== pin ||
            !own.some((node) => node.url === origin && node.pin === pin)
          ) {
            throw new Error('Unlisted own relay')
          }
          // The native bridge disables redirects and uses system TLS for an empty pin.
          socket = pinnedSocket(native, url, pin ?? '')
        } else {
          if (
            !token ||
            (origin !== RELAY_URL && !alias && (!region || (region.pin ?? undefined) !== pin))
          ) {
            throw new Error('Unlisted relay')
          }
          socket =
            pin || native?.systemTrust ? pinnedSocket(native, url, pin ?? '') : new WebSocket(url)
        }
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
    // Only the main site's alias is an authorized cloud destination here.
    ...(options.addressPin === null ||
    plan.endpoints.some((e) => !e.own && e.url !== RELAY_URL && relayIpAlias(e.url))
      ? { addressPin: null }
      : {}),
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
        label: relayNodeLabel(url, regions, own),
        ...(joined && entry.failure === 'timeout' ? { cancelled: true } : {}),
      })
    }
  }
  const attempt = relayAttempt(result, [...byOrigin.values()], startedAt, Date.now() - startedAt)
  return { result, attempt }
}

export async function dialRelayTo(
  relay: HostRelay,
  signal?: AbortSignal,
  note?: (attempt: RouteAttempt) => void,
  preferred?: string | null,
): Promise<Transport & { region?: string }> {
  if (signal?.aborted) throw new RelayUnavailable('aborted')
  const startedAt = Date.now()
  const { auth, token, plan, own } = await prepare(relay, preferred)
  // A shared token or catalog request can outlive this network or route.
  if (signal?.aborted) throw new RelayUnavailable('aborted')
  if (auth instanceof RelayUnavailable && !plan.endpoints.length) {
    auth.attempt = {
      key: 'relay',
      kind: 'relay',
      at: startedAt,
      ms: Date.now() - startedAt,
      ok: false,
      failure: auth.reason === 'no_token' ? 'no_token' : 'signed_out',
    }
    note?.(auth.attempt)
    throw auth
  }
  const { result, attempt } = await dialWatched(plan, own, relay.id, token, {
    ...(signal ? { signal } : {}),
  })
  // A try given up, as for a new network, says nothing of the relay.
  if (signal?.aborted) {
    if (result.kind === 'joined') result.socket.close(1000)
    throw new RelayUnavailable('aborted')
  }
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
  const node = own.find((e) => e.url === result.relay)
  const region = catalog?.current().find((r) => r.url === result.relay)
  return {
    ...transport,
    ...(result.entry === 'address' || region?.pin ? { via: 'address' as const } : {}),
    ...(node ? { region: ownNodeLabel(node) } : region ? { region: regionName(region) } : {}),
  }
}

/** One race only. HostLink may omit cooling-down addresses, so count actual
 * starts, not saved addresses. An open socket may yet fail its handshake. */
export class DirectAttempts {
  private pending = 0
  private readonly empty = new AbortController()

  async run(open: () => Promise<Transport>): Promise<Transport> {
    this.pending++
    const ended = () => {
      if (--this.pending === 0) this.empty.abort()
    }
    try {
      const transport = await open()
      transport.onClose(ended)
      return transport
    } catch (error) {
      ended()
      throw error
    }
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
  token: 'ok' | 'signed_out' | 'no_token' | 'not_required'
  entries: RouteAttempt[]
}

/** Test only routes eligible for a real connection, one socket per origin. */
export async function testRelay(relay: HostRelay, preferred?: string | null): Promise<RelayTest> {
  const { auth, token, plan, own } = await prepare(relay, preferred)
  const regions = catalog?.current() ?? []
  const endpoints = plan.endpoints.flatMap((e) => {
    const alias = e.url === RELAY_URL ? relayIpAlias(e.url) : null
    return alias ? [e, { url: alias }] : [e]
  })
  const entries = await Promise.all(
    endpoints.map(async (endpoint) => {
      const { result, attempt } = await dialWatched(
        { mode: 'auto', endpoints: [endpoint] },
        own,
        relay.id,
        token,
        { addressPin: null },
      )
      if (result.kind === 'joined') result.socket.close(1000)
      return { ...attempt, key: endpoint.url, label: relayNodeLabel(endpoint.url, regions, own) }
    }),
  )
  return {
    token:
      auth === null
        ? 'not_required'
        : auth instanceof RelayUnavailable
          ? auth.reason === 'no_token'
            ? 'no_token'
            : 'signed_out'
          : 'ok',
    entries,
  }
}
