// A device's side of the relay: asks each of a host's relays in turn to join it to the host, the
// next one starting when the one before has not joined in a moment, and keeps the first that
// does. It asks each to say when its region drains, which it may later do on the joined socket.
// Runs on the standard WebSocket API alone, so the desktop app and the web client share it.
// Huli: a relay named by an sslip.io name is also dialed at the address the name spells, a moment
// after the name (happy eyeballs), so a name whose DNS fails abroad at peak hours still joins; and
// a relay that has not joined after a couple of seconds is asked again on a fresh socket beside the
// first, rather than waiting the whole try out on a socket a lossy route stalled.

import {
  CONNECT_TIMEOUT_MS,
  connectMessage,
  connectSocketPath,
  isDrain,
  isJoined,
  relayIpAlias,
  relayRefusal,
  relaySocketUrl,
  type RelayRefusal,
} from './relay'

/** How long a relay has to join before the next one is asked too (auto mode). */
export const RELAY_STAGGER_MS = 2000

/** How long a priority tier waits on blackhole silence before advancing to the next tier. */
export const PRIORITY_TIER_STAGGER_MS = 1800

/** How long after a relay's name its address is dialed too, when the name spells one. */
export const RELAY_ALIAS_MS = 500

/** How long a relay's socket has to join before a second socket to it is opened beside it. */
export const RELAY_HEDGE_MS = 2500

/** Fresh sockets opened beside slow ones in one try, at most. */
const MAX_HEDGES = 2

export type RelayDialResult =
  | {
      kind: 'joined'
      socket: WebSocket
      relay: string
      /** Huli: how the relay was reached: by its name, or at the address the name spells. */
      entry?: 'name' | 'address'
      /** Huli: whether a second socket, opened beside a slow one, joined. */
      hedged?: boolean
    }
  /** Every relay that answered said the host is not signed in to it. */
  | { kind: 'offline' }
  /** A relay refused this device's account: it is not the host's, or the sign-in is not valid. */
  | { kind: 'forbidden' }
  /** A relay refused for another reason, such as too many connections. */
  | { kind: 'refused'; reason: RelayRefusal }
  /** No relay answered. */
  | { kind: 'unreachable' }
  | { kind: 'aborted' }

/** A relay to try: its origin, and the pin of its certificate when it is at an IP address. */
export interface RelayEndpoint {
  url: string
  pin?: string
  /** Overrides `options.token` for this endpoint (e.g. `null` for an own relay). */
  token?: string | null
  /** Explicit self-hosted relay flag: guarantees `token: null` is always sent. */
  own?: boolean
  /** Priority tier index (0 = highest) used when `mode === 'priority'`. */
  tier?: number
  /** True when this endpoint is currently cooling down after recent failures. */
  coolingDown?: boolean
}

/** How one relay's try ended, for the day's report. */
export type RelayAttempt = 'joined' | 'unreachable' | 'answered'

export interface RelayDialOptions {
  /** The relays, in the order to try them. */
  relays: (string | RelayEndpoint)[]
  /** The host's relay id. */
  id: string
  /**
   * This device's relay token, or its access token where the relays take no other; null for a
   * relay the host's owner runs, which takes none.
   */
  token: string | null
  openSocket(url: string, pin?: string): WebSocket
  /** A relay's try ended: it joined, it could not be reached, or it answered without joining. */
  attempted?(relay: string, outcome: RelayAttempt): void
  /** The relay that joined says its region drains; the session should move. */
  drained?(relay: string): void
  /**
   * Dialing strategy: `'priority'` dials tier by tier, cooling-down endpoints last; `'auto'`
   * (default) staggers across all relays. Huli: both go through Kite's engine (names and their
   * addresses, hedged sockets); priority orders the relays by tier and starts the next tier after
   * `tierStaggerMs` instead of `staggerMs`.
   */
  mode?: 'priority' | 'auto'
  /** Optional predicate identifying endpoints currently cooling down (deferred in `'priority'` mode). */
  isCoolingDown?(url: string): boolean
  /**
   * Huli: the certificate pin of the address a relay's sslip.io name spells, as a verified signed
   * list gives it; without one that address is checked by the system's trust store as any name.
   * Null turns the address off, as for tests that count sockets.
   */
  addressPin?: ((relay: string) => string | undefined) | null
  /** Huli: `data` for a data lane's connection, which the relay keeps apart from the others. */
  role?: 'data'
  /** How long the whole try has. */
  timeoutMs: number
  staggerMs?: number
  /** Blackhole stagger delay between priority tiers (defaults to `staggerMs` or 1800ms). */
  tierStaggerMs?: number
  /** How long after a name its address is dialed; RELAY_ALIAS_MS by default. */
  aliasMs?: number
  /** How long a socket waits to join before a fresh one is opened beside it; 0 never. */
  hedgeMs?: number
  signal?: AbortSignal
}

/** One way into a relay: the relay it is, the URL dialed, and how it came to be dialed. */
interface Entry {
  endpoint: RelayEndpoint
  /** The relay as the caller named it, which a join reports whichever way it went. */
  relay: string
  entry: 'name' | 'address'
  hedge: boolean
}

/** Joins the host through the first relay that can, or says why none did. */
export function dialRelay(options: RelayDialOptions): Promise<RelayDialResult> {
  const { id, token, openSocket, timeoutMs, signal } = options
  const listed: RelayEndpoint[] = options.relays.map((relay) =>
    typeof relay === 'string' ? { url: relay } : relay,
  )
  const priority = options.mode === 'priority'
  const cooling = (endpoint: RelayEndpoint): boolean =>
    endpoint.coolingDown === true || options.isCoolingDown?.(endpoint.url) === true
  // Priority: healthy tiers first, then cooling-down ones, each by tier, keeping the given order.
  const relays = priority
    ? listed
        .map((endpoint, index) => ({ endpoint, index }))
        .sort(
          (a, b) =>
            Number(cooling(a.endpoint)) - Number(cooling(b.endpoint)) ||
            (a.endpoint.tier ?? a.index) - (b.endpoint.tier ?? b.index) ||
            a.index - b.index,
        )
        .map(({ endpoint }) => endpoint)
    : listed
  const stagger = priority
    ? (options.tierStaggerMs ?? options.staggerMs ?? PRIORITY_TIER_STAGGER_MS)
    : (options.staggerMs ?? RELAY_STAGGER_MS)
  const aliasMs = options.aliasMs ?? RELAY_ALIAS_MS
  const hedgeMs = options.hedgeMs ?? RELAY_HEDGE_MS
  const addressOf = (endpoint: RelayEndpoint): RelayEndpoint | null => {
    // An own relay takes no token and an IP region is one already.
    if (
      options.addressPin === null ||
      endpoint.token === null ||
      endpoint.own === true ||
      endpoint.pin
    )
      return null
    const url = relayIpAlias(endpoint.url)
    if (!url) return null
    const pin = options.addressPin?.(endpoint.url)
    return { ...endpoint, url, ...(pin ? { pin } : {}) }
  }
  return new Promise((resolve) => {
    const sockets = new Set<WebSocket>()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const refusals: RelayRefusal[] = []
    let next = 0
    // Each relay's ways in still open or still to open; it settles once none is left, or at once
    // when one is refused, which the others would be too.
    const ways = new Map<string, { left: number; settled: boolean; startAddress?: () => void }>()
    let unsettled = relays.length
    let hedges = 0
    let done = false
    let staggerTimer: ReturnType<typeof setTimeout> | null = null

    const later = (ms: number, run: () => void): ReturnType<typeof setTimeout> => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (!done) run()
      }, ms)
      timers.add(timer)
      return timer
    }
    const finish = (result: RelayDialResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (staggerTimer) clearTimeout(staggerTimer)
      for (const pending of timers) clearTimeout(pending)
      timers.clear()
      signal?.removeEventListener('abort', abort)
      for (const socket of sockets) {
        if (result.kind !== 'joined' || socket !== result.socket) close(socket)
      }
      sockets.clear()
      resolve(result)
    }
    const verdict = (): RelayDialResult => {
      if (refusals.includes('forbidden')) return { kind: 'forbidden' }
      if (refusals.length === 0) return { kind: 'unreachable' }
      if (refusals.every((reason) => reason === 'offline')) return { kind: 'offline' }
      return { kind: 'refused', reason: refusals.find((reason) => reason !== 'offline')! }
    }
    const settle = (relay: string): void => {
      const state = ways.get(relay)
      if (!state || state.settled || done) return
      state.settled = true
      unsettled--
      if (unsettled === 0) return finish(verdict())
      // One that failed makes way for the next at once.
      startNext()
    }
    /** One way into `relay` ended without a join; the relay settles once all of its have. */
    const wayEnded = (relay: string): void => {
      const state = ways.get(relay)
      if (!state || state.settled) return
      state.left--
      if (state.left > 0) {
        // The name failed before its address was dialed: the address goes now.
        state.startAddress?.()
        return
      }
      settle(relay)
    }
    const abort = (): void => finish({ kind: 'aborted' })
    const timer = setTimeout(() => finish(verdict()), timeoutMs)

    const attempt = (way: Entry): void => {
      const { endpoint, relay } = way
      // Only the name's own first socket counts in the day's report, once per relay.
      const reports = way.entry === 'name' && !way.hedge
      let socket: WebSocket
      try {
        socket = openSocket(relaySocketUrl(endpoint.url, connectSocketPath(id)), endpoint.pin)
      } catch {
        if (reports) options.attempted?.(relay, 'unreachable')
        return wayEnded(relay)
      }
      sockets.add(socket)
      let opened = false
      let settled = false
      const connectTimer = setTimeout(() => close(socket), CONNECT_TIMEOUT_MS + timeoutMs)
      const onMessage = (event: MessageEvent): void => {
        if (done || !isJoined(event.data)) return
        cleanup()
        options.attempted?.(relay, 'joined')
        const { drained } = options
        if (drained) {
          const onDrain = (later: MessageEvent): void => {
            if (!isDrain(later.data)) return
            socket.removeEventListener('message', onDrain)
            drained(relay)
          }
          socket.addEventListener('message', onDrain)
        }
        finish({ kind: 'joined', socket, relay, entry: way.entry, hedged: way.hedge })
      }
      const onOpen = (): void => {
        opened = true
        // Self-hosted endpoints never receive the cloud relay's token.
        const endpointToken =
          endpoint.own === true ? null : endpoint.token !== undefined ? endpoint.token : token
        socket.send(JSON.stringify(connectMessage(endpointToken, options.role)))
      }
      const onClose = (event: CloseEvent): void => {
        cleanup()
        sockets.delete(socket)
        if (opened) {
          const reason = relayRefusal(event.code)
          // A relay that closed without a reason answered, but said nothing of the host. A refusal
          // ends the relay's other ways too: they would hear the same.
          refusals.push(reason ?? 'offline')
          if (!done && reports) options.attempted?.(relay, 'answered')
          return reason ? settle(relay) : wayEnded(relay)
        }
        if (!done && reports) options.attempted?.(relay, 'unreachable')
        wayEnded(relay)
      }
      const cleanup = (): void => {
        settled = true
        clearTimeout(connectTimer)
        socket.removeEventListener('open', onOpen)
        socket.removeEventListener('message', onMessage)
        socket.removeEventListener('close', onClose)
      }
      socket.addEventListener('open', onOpen)
      socket.addEventListener('message', onMessage)
      socket.addEventListener('close', onClose)
      // A socket a lossy route stalled may yet join, but a fresh one often joins first.
      if (hedgeMs > 0 && !way.hedge) {
        later(hedgeMs, () => {
          const state = ways.get(relay)
          if (settled || !state || state.settled || hedges >= MAX_HEDGES) return
          hedges++
          state.left++
          attempt({ ...way, hedge: true })
        })
      }
    }
    const startNext = (): void => {
      if (staggerTimer) clearTimeout(staggerTimer)
      staggerTimer = null
      if (done || next >= relays.length) return
      const endpoint = relays[next++]!
      const relay = endpoint.url
      const address = addressOf(endpoint)
      const state: { left: number; settled: boolean; startAddress?: () => void } = {
        left: address ? 2 : 1,
        settled: false,
      }
      ways.set(relay, state)
      if (address) {
        let pending: ReturnType<typeof setTimeout> | null = null
        const start = (): void => {
          if (state.startAddress !== start) return
          delete state.startAddress
          if (pending) clearTimeout(pending)
          timers.delete(pending!)
          if (state.settled || done) return
          attempt({ endpoint: address, relay, entry: 'address', hedge: false })
        }
        state.startAddress = start
        pending = later(aliasMs, start)
      }
      attempt({ endpoint, relay, entry: 'name', hedge: false })
      if (next < relays.length) staggerTimer = setTimeout(startNext, stagger)
    }

    if (signal?.aborted) return finish({ kind: 'aborted' })
    signal?.addEventListener('abort', abort, { once: true })
    if (relays.length === 0) return finish({ kind: 'unreachable' })
    startNext()
  })
}

function close(socket: WebSocket): void {
  try {
    socket.close(1000)
  } catch {
    // Already closing.
  }
}
