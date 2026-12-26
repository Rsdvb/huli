// Native-independent dials shared by pairing and HostLink. One race per routes() call.
import type { LinkRoute } from '@shared/remote/link'
import { addressKind } from '@shared/remote/link-log'
import type { Paired } from '@shared/remote/pair'
import type { DirectAddress } from '@shared/remote/protocol'
import type { HostRelay } from '@shared/remote/relay'
import type { Transport } from '@shared/remote/transport'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import { afterGrace, DirectAttempts, dialRelayTo } from './relay'
import { classifySocketError, RouteDiagnostics, type RouteAttempt } from './routeDiag'
import type { SavedHost, RoutePick } from './savedHost'

function rank(address: DirectAddress): number {
  const parts = address.host.split('.').map(Number)
  if (parts.length === 4 && parts[0] === 100 && parts[1]! >= 64 && parts[1]! <= 127) return 0 // Tailscale
  if (parts.length === 4 && (parts[0] === 10 || parts[0] === 192 || parts[0] === 172)) return 1
  return address.host.includes(':') ? 3 : 2
}

export type RouteKind = 'tailscale' | 'lan' | 'other'

export function routeKind(address: DirectAddress): RouteKind {
  const r = rank(address)
  return r === 0 ? 'tailscale' : r === 1 ? 'lan' : 'other'
}

// Use HostLink's welcomed route, not whichever probe most recently received
// bytes. Keep side links separate and recover the exact route on adoption.
type Heard = Map<
  Transport,
  { address: DirectAddress | null; at: number; region?: string; key: string }
>
const heard: Heard = new Map()
let activeRoute: LinkRoute | null = null

function tracked(
  address: DirectAddress | null,
  transport: Transport & { region?: string },
  into: Heard,
  key = address ? routeKey(address) : 'relay',
): Transport {
  const entry = { address, at: 0, region: transport.region, key }
  const wrapped: Transport = {
    ...transport,
    onMessage: (listener) =>
      transport.onMessage((message) => {
        entry.at = Date.now()
        listener(message)
      }),
  }
  into.set(wrapped, entry)
  transport.onClose(() => into.delete(wrapped))
  return wrapped
}

/** Each computer's last try per route, which the 连接诊断 view shows. */
export const routeDiagnostics = new RouteDiagnostics()

/** Notes how a try of a route went. */
type NoteAttempt = (attempt: RouteAttempt) => void

/**
 * Give direct addresses a short lead, unless the last link used a relay.
 * Only an established direct link can suppress the relay during reconnection.
 */
function relayRoute(
  relay: HostRelay,
  attempts: DirectAttempts,
  into: Heard,
  note?: NoteAttempt,
  region?: string | null,
  options?: { only: boolean; recentRelay: boolean; connectedDirect(): boolean },
): LinkRoute {
  const { only = false, recentRelay = false, connectedDirect } = options ?? {}
  // HostLink reroutes only when the old route key is no longer offered.
  const key = region ? 'relay:' + region : 'relay'
  return {
    key,
    relay: true,
    dial: afterGrace(
      (signal) => dialRelayTo(relay, signal, note, region).then((t) => tracked(null, t, into, key)),
      {
        now: only || recentRelay,
        attempts,
        // Picked as the only way, the relay is dialed even beside a direct connection, to move off it.
        // A TCP/WebSocket open can stall before the encrypted handshake.
        // Only a welcomed direct link rules out starting the relay.
        direct: () => !only && !!connectedDirect?.(),
      },
    ),
  }
}

/** The direct addresses first; the relay, when the computer named one, after them. */
function dialAny(
  addresses: DirectAddress[],
  relay: HostRelay | undefined,
  into: Heard = heard,
  note?: NoteAttempt,
  region?: string | null,
): Promise<Transport> {
  if (!relay) return dialFirst(addresses, undefined, into, note)
  const attempts = new DirectAttempts()
  const controller = new AbortController()
  const viaRelay = relayRoute(relay, attempts, into, note, region).dial
  const direct = attempts.run(() => dialFirst(addresses, undefined, into, note, controller.signal))
  return firstOpen([direct, viaRelay(controller.signal)], controller)
}

/** Cancel outstanding dials as well as closing late winners. */
function firstOpen(tries: Promise<Transport>[], controller: AbortController): Promise<Transport> {
  return new Promise((resolve, reject) => {
    let left = tries.length
    for (const opening of tries) {
      opening.then(
        (transport) => {
          if (controller.signal.aborted) {
            transport.close()
            reject(new Error('Given up'))
            return
          }
          controller.abort()
          resolve(transport)
        },
        (error) => {
          if (--left === 0) reject(error)
        },
      )
    }
  })
}

/** The route a link is on: one of the computer's addresses, or the relay. */
export type CurrentRoute =
  { kind: 'direct'; address: DirectAddress } | { kind: 'relay'; region?: string }

/** The route the computer was last heard on, among the connections still open. */
export function currentRoute(): CurrentRoute | null {
  let best: { address: DirectAddress | null; at: number; region?: string } | null = null
  for (const entry of heard.values()) {
    if (activeRoute && activeRoute.key !== entry.key) continue
    if (entry.at > 0 && (!best || entry.at > best.at)) best = entry
  }
  if (!best) return null
  return best.address
    ? { kind: 'direct', address: best.address }
    : { kind: 'relay', region: best.region }
}

/** The address the computer was last heard on; null on the relay. */
export function currentAddress(): DirectAddress | null {
  const route = currentRoute()
  return route?.kind === 'direct' ? route.address : null
}

/** The addresses to try, Tailscale's first, without the IPv6 ones a WebSocket URL cannot name. */
export function usableAddresses(addresses: DirectAddress[]): DirectAddress[] {
  return addresses.filter((a) => !a.host.includes('%')).sort((a, b) => rank(a) - rank(b))
}

function socketUrl(address: DirectAddress): string {
  const host = address.host.includes(':') ? `[${address.host}]` : address.host
  return `ws://${host}:${address.port}/channel`
}

/**
 * A transport to one address, noted `into` the link's sockets. React Native's WebSocket may not
 * count what it has buffered. Closed at once when `signal` aborts, as when the network changed.
 * `note` hears how it went, with iOS's reason when it failed, unless it was given up.
 */
async function openSocket(
  address: DirectAddress,
  timeoutMs = 8000,
  into = heard,
  signal?: AbortSignal,
  note?: NoteAttempt,
): Promise<Transport> {
  if (signal?.aborted) return Promise.reject(new Error('Given up'))
  const startedAt = Date.now()
  const socket = new WebSocket(socketUrl(address))
  if (typeof socket.bufferedAmount !== 'number') {
    Object.defineProperty(socket, 'bufferedAmount', { value: 0 })
  }
  let ended: 'timeout' | 'aborted' | null = null
  let reason = ''
  socket.addEventListener('close', (event) => {
    reason ||= event.reason ?? ''
  })
  // RN may deliver close late (or never) for a CONNECTING socket.
  let stop!: (error: Error) => void
  const stopped = new Promise<never>((_, reject) => {
    stop = reject
  })
  const cancel = (why: 'aborted' | 'timeout') => {
    if (ended) return
    ended = why
    stop(new Error(why))
    socket.close()
  }
  const timer = setTimeout(() => cancel('timeout'), timeoutMs)
  const abort = () => cancel('aborted')
  signal?.addEventListener('abort', abort, { once: true })
  const attempt = (ok: boolean): RouteAttempt => {
    const base = {
      key: routeKey(address),
      kind: addressKind(address.host),
      at: startedAt,
      ms: Date.now() - startedAt,
    }
    if (ok) return { ...base, ok }
    if (ended === 'timeout') return { ...base, ok, failure: 'timeout' }
    const { failure, status } = classifySocketError(reason)
    return {
      ...base,
      ok,
      failure,
      ...(status !== undefined ? { status } : {}),
      ...(reason ? { detail: reason.slice(0, 200) } : {}),
    }
  }
  return Promise.race([webSocketTransport(socket), stopped])
    .then(
      (transport) => {
        note?.(attempt(true))
        return tracked(address, transport, into)
      },
      (error: unknown) => {
        if (ended !== 'aborted') note?.(attempt(false))
        throw error
      },
    )
    .finally(() => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    })
}

/** The first address that opens; the others are closed. */
function dialFirst(
  addresses: DirectAddress[],
  timeoutMs?: number,
  into = heard,
  note?: NoteAttempt,
  signal?: AbortSignal,
): Promise<Transport> {
  const list = usableAddresses(addresses)
  if (list.length === 0) return Promise.reject(new Error('The computer named no address'))
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  const tries = list.map((address) => openSocket(address, timeoutMs, into, controller.signal, note))
  return firstOpen(tries, controller).finally(() => signal?.removeEventListener('abort', abort))
}

/**
 * Whether any address of a computer answers now, for a computer the phone keeps no link to. The
 * socket closes before a handshake, so the computer sees only a connection that went away.
 */
export function probe(addresses: DirectAddress[]): Promise<boolean> {
  return dialFirst(addresses, 4000).then(
    (transport) => {
      transport.close()
      return true
    },
    () => false,
  )
}

const routeKey = (address: DirectAddress) => `${address.host}:${address.port}`

/** The way picked to reach a computer while it offers that way; null for every way. */
export function pickedRoute(host: SavedHost): RoutePick | null {
  if (host.route === 'relay') return host.relay ? 'relay' : null
  if (host.route === 'direct') return usableAddresses(host.addresses).length > 0 ? 'direct' : null
  return null
}

/**
 * The addresses to try, the one the computer was last reached on first. Every route is dialed at
 * once, so this puts it first in line rather than making the others wait.
 */
export function triedAddresses(host: SavedHost): DirectAddress[] {
  const list = usableAddresses(host.addresses)
  const last = host.lastAddress ? routeKey(host.lastAddress) : null
  const at = last ? list.findIndex((a) => routeKey(a) === last) : -1
  return at > 0 ? [list[at]!, ...list.slice(0, at), ...list.slice(at + 1)] : list
}

export function dialPair(addresses: DirectAddress[], relay?: HostRelay, note?: NoteAttempt) {
  return dialAny(addresses, relay, heard, note)
}
export function dialAccount(relay: HostRelay) {
  return dialRelayTo(relay).then((t) => tracked(null, t, heard))
}

export function connectionRoutes(
  current: () => SavedHost,
  note: NoteAttempt,
  side: boolean,
  adopt?: Paired,
) {
  const into: Heard = side ? new Map() : heard
  // The ways the user picked, read at each try, so a new pick holds from the next one on.
  let connectedDirect = false
  let recentRelay = current().lastRoute === 'relay'
  const routes = (): LinkRoute[] => {
    const attempts = new DirectAttempts()
    const saved = current()
    const pick = pickedRoute(saved)
    const direct: LinkRoute[] =
      pick === 'relay'
        ? []
        : triedAddresses(saved).map((address) => ({
            key: routeKey(address),
            relay: false,
            dial: (signal?: AbortSignal) =>
              attempts.run(() => openSocket(address, undefined, into, signal, note)),
          }))
    if (pick === 'direct') return direct
    if (!saved.relay) {
      note({ key: 'relay', kind: 'relay', at: Date.now(), ms: 0, ok: false, failure: 'none_known' })
      return direct
    }
    return [
      ...direct,
      relayRoute(saved.relay, attempts, into, note, saved.relayRegion, {
        only: pick === 'relay',
        recentRelay,
        connectedDirect: () => connectedDirect,
      }),
    ]
  }
  const adopted = adopt ? into.get(adopt.opened.transport) : null
  const adoptedKey = adopted?.address ? routeKey(adopted.address) : null
  const adoptedRoute = adopt
    ? routes().find((r) => (adoptedKey ? r.key === adoptedKey : r.relay))
    : undefined
  if (adopted && adoptedRoute) adopted.key = adoptedRoute.key

  return {
    dial: () => {
      const saved = current()
      return dialAny(saved.addresses, saved.relay, into, note, saved.relayRegion)
    },
    routes,
    ...(adopt ? { adopt: { ...adopt, route: adoptedRoute } } : {}),
    onRoute: (route: LinkRoute | null) => {
      connectedDirect = route?.relay === false
      if (route) recentRelay = route.relay
      if (!side) activeRoute = route
    },
  }
}
