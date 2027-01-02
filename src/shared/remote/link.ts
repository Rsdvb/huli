// A device's connection to a host, which the web client and the other clients share: the encrypted
// channel over what the caller dials (a WebSocket to the host's direct port, or the relay), then
// hello and welcome, then the host protocol as a window's port carries it, with binary values going
// as byte streams both ways. It reconnects with backoff while the client is visible, and stops for
// good only once the host says, inside the encrypted channel, that this device may not connect: a
// dropped handshake or a timeout is never that word, however often it comes.
// A host of version 2 keeps the session through a drop for a while: the link acknowledges what it
// receives, resumes with the welcome's token, and sends again the requests the host did not read.
// Given several routes, as a relay's regions, it races them to a finished handshake, says hello on
// the winner alone, and later moves the session to a route clearly faster than the one it is on.
// A request may name an UploadSource in place of bytes: a file read and sent a part at a time.
// The host keeps no half-sent upload across a drop, so such a file starts over on the next
// connection, once.

import type { PortError, PortErrorCode } from '../port-rpc'
import { BEFORE_FIRST_CONNECTION, HeldInput, terminalInput } from '../terminal-input'
import { Acknowledger } from './acks'
import { BYTES_PER_FRAME, type ChannelMessage } from './channel'
import { HandshakeDropped, startDeviceChannel, type DeviceChannel } from './device-channel'
import { isHostAdminEvent, type HostAdminEvent } from './host-admin'
import {
  deviceKeepalive,
  KEPT_RETRY_MS,
  Keepalive,
  KEEPALIVE_VERSION,
  keepaliveMessage,
  type KeepaliveTimings,
  type Ping,
  type Pong,
} from './keepalive'
import { routeKindOf, type LinkEnd, type LinkEvent } from './link-log'
import type { KeyPair } from './noise'
import {
  isP2pMessage,
  P2P_DATA_FEATURE,
  P2P_DATA_LABEL,
  P2P_FEATURE,
  P2pBackoff,
  P2pPunchError,
  parseP2p,
  PeerOffer,
  type P2pFailureReason,
  type PeerSystem,
} from './p2p'
import {
  CompareTimer,
  PathTimes,
  PROBE_TIMEOUT_MS,
  rankPaths,
  shouldMove,
  type PathRef,
} from './paths'
import { bytesOf, isBinary } from './places'
import {
  BACKGROUND_PACE_MS,
  BACKGROUND_RESUME_MS,
  DEVICE_LIST_WATCH_FEATURE,
  IMAGE_REFS_FEATURE,
  PATCH_IMAGE_REFS_FEATURE,
  LEAN_THREADS_FEATURE,
  PLUGIN_AGENTS_FEATURE,
  PLUGIN_PAGES_FEATURE,
  MIN_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  RESUME_MS,
  RESUME_VERSION,
  STRUCTURED_DIFF_FEATURE,
  TOOL_DIGESTS_FEATURE,
  TOOL_OUTPUT_APPEND_FEATURE,
  parseClosing,
  parseWelcome,
  type ClosingReason,
  type Hello,
  type Pace,
  type Welcome,
} from './protocol'
import { AsideConnection } from './standby'
import type { Transport } from './transport'
import { UploadSource } from './upload-source'
import { webSocketTransport } from './websocket-transport'

/** What a transport may hold before an upload pauses for it to drain to `LOW_WATER`. */
const HIGH_WATER = 2 * 1024 * 1024
/** Buffer level at which a paused upload resumes so the socket send queue never starves. */
const LOW_WATER = 512 * 1024

/**
 * How long opening a direct WebSocket or racing a direct route dial + handshake may take. Past it
 * the route counts as failed, so a proxy that half-opens a connection never keeps the link
 * connecting.
 */
export const DIAL_TIMEOUT_MS = 10_000

/** How long racing a relay route dial + handshake may take (matches relay dial timeout). */
const RELAY_DIAL_TIMEOUT_MS = 15_000

/** How long an in-flight connect attempt runs before `wake()`/`recheckRoutes()` may supersede it. */
const STALE_CONNECT_MS = 2_000

/** How much of a streamed file is read at a time. */
const READ_BYTES = 256 * 1024

/**
 * Times a dropped connection may cut a request's streamed files short before it fails: the host
 * drops an upload it did not get whole, so the file starts over on the next connection, once.
 */
const MAX_CUTS = 1

/** A connection that ended while a request's uploads went, which the next sends again. */
class Cut extends Error {}

/** How long a known host has from the handshake to its welcome. */
const WELCOME_TIMEOUT_MS = 15_000

/** How long a connection kept aside has to answer its promotion with a welcome. */
const PROMOTE_TIMEOUT_MS = 5_000

/** The longest wait between tries. */
const MAX_RETRY_MS = 30_000

/**
 * Huli: how long a connection must last before the backoff starts over, so a route that drops
 * every few seconds, as a lossy one at peak hours, is not dialed again at once each time.
 */
export const STABLE_MS = 30_000

/**
 * Huli: how long a connection pinged after the network changed under it has to answer before it
 * counts as gone: one on an interface that went never answers, and a resume is cheap.
 */
export const NETWORK_ANSWER_MS = 3_000

/**
 * Huli: how long after returning from background a pre-background connection ending is still
 * treated as a background suspension rather than a broken route, avoiding false route cooldowns.
 */
const BACKGROUND_DROP_GRACE_MS = 5_000

/** Deeper than any request or result nests, so nothing below it is looked at. */
const MAX_DEPTH = 64

/** The path the host takes the channel's WebSocket on. */
export const CHANNEL_PATH = '/channel'

/** `other_account`: the host is signed in to another Kettu account than the one the hello named. */
export type LinkStop = 'removed' | 'update_client' | 'update_host' | 'other_account'

/** Whether a host's closing reason stops the link for good. */
function stops(reason: ClosingReason | null): reason is LinkStop {
  return (
    reason === 'removed' ||
    reason === 'update_client' ||
    reason === 'update_host' ||
    reason === 'other_account'
  )
}

export type LinkState =
  | { kind: 'connecting' }
  /**
   * `session` counts the sessions the host began for this link: it rises when the host could not
   * resume the last one, which forgot what the device watched there, and stays when it did.
   */
  | { kind: 'connected'; welcome: Welcome; session: number }
  /**
   * Connected before; `reason` is what the host said as it ended, if it said anything. `kept`
   * while the host keeps the session for the link to resume, so nothing in flight is lost yet.
   */
  | { kind: 'reconnecting'; reason: ClosingReason | null; kept: boolean }
  | { kind: 'stopped'; reason: LinkStop }

/** A request's failure as the renderer reads a port's: a plain object with the code. */
export interface LinkError extends PortError {
  name: 'PortRequestError'
}

function linkError(code: PortErrorCode, message: string, data?: unknown): LinkError {
  return { name: 'PortRequestError', code, message, ...(data === undefined ? {} : { data }) }
}

/** What a request that never left carries in its error's `data`: the host cannot have read it. */
const UNSENT = { unsent: true } as const

/**
 * Whether a request failed before its message went, so the host never read it and sending it again
 * cannot run it twice. A failure without this, as `host_restarted` after it went, may have run.
 */
export function failedUnsent(error: unknown): boolean {
  const data = (error as { data?: unknown } | null)?.data
  return typeof data === 'object' && data !== null && (data as { unsent?: unknown }).unsent === true
}

/** The DOMException an aborted fetch rejects with, so callers tell it apart as they do there. */
function aborted(): DOMException {
  return new DOMException('The request was aborted', 'AbortError')
}

/** The WebSocket address of the channel on this page's own origin. */
export function channelUrl(location: { protocol: string; host: string }): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${CHANNEL_PATH}`
}

/** About 1 s after the first failure, doubling to `maxMs`, give or take a fifth. */
export function retryDelay(failures: number, maxMs = MAX_RETRY_MS): number {
  const base = Math.min(maxMs, 1000 * 2 ** Math.max(0, failures - 1))
  return Math.round(base * (0.8 + Math.random() * 0.4))
}

/**
 * Opens a transport to the host; tests give one of their own. `signal` aborts a dial the link no
 * longer wants, as when the network changed under it; a dial may ignore it.
 */
export type Dial = (signal?: AbortSignal) => Promise<Transport>

/** One way to the host: a key that names it for ranking, whether a relay carries it, its dial. */
export interface LinkRoute {
  key: string
  relay: boolean
  /** Optional server-reported load penalty in ms for relay routes. */
  penaltyMs?: number
  dial: Dial
}

export interface DialWebSocketOptions {
  /** Maximum milliseconds to wait for the WebSocket upgrade to open; defaults to DIAL_TIMEOUT_MS. */
  timeoutMs?: number
  /** Custom WebSocket factory for tests; defaults to `new WebSocket(url)`. */
  openSocket?: (url: string) => WebSocket
}

function closeSocket(socket: WebSocket): void {
  try {
    socket.close(1000)
  } catch {
    // Already closing or closed.
  }
}

export function dialWebSocket(
  url: string,
  signal?: AbortSignal,
  options?: DialWebSocketOptions,
): Dial {
  const timeoutMs = options?.timeoutMs ?? DIAL_TIMEOUT_MS
  const openSocket = options?.openSocket ?? ((target: string) => new WebSocket(target))
  return (callSignal?: AbortSignal) => {
    if (signal?.aborted || callSignal?.aborted) return Promise.reject(aborted())
    const socket = openSocket(url)
    return new Promise<Transport>((resolve, reject) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const cleanup = (): void => {
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
        signal?.removeEventListener('abort', onAbort)
        callSignal?.removeEventListener('abort', onAbort)
      }
      const finishResolve = (transport: Transport): void => {
        if (settled) {
          transport.close()
          return
        }
        settled = true
        cleanup()
        resolve(transport)
      }
      const finishReject = (error: unknown): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
      const onAbort = (): void => {
        closeSocket(socket)
        finishReject(aborted())
      }
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        timer = setTimeout(() => {
          timer = null
          closeSocket(socket)
          finishReject(new Error('WebSocket dial timed out'))
        }, timeoutMs)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      callSignal?.addEventListener('abort', onAbort, { once: true })
      webSocketTransport(socket).then(finishResolve, finishReject)
    })
  }
}

interface Pending {
  resolve(value: unknown): void
  // An AbortError once its caller gave it up.
  reject(error: LinkError | DOMException): void
}

/** A request not answered yet; its id once its message went, on the session it went on. */
interface Outgoing {
  method: string
  params: unknown
  pending: Pending
  /** When it was made. */
  at: number
  id: number | null
  /**
   * Session its uploads or its message are going on now, preventing duplicate sends; while set,
   * its send deadline no longer applies.
   */
  posting: Session | null
  /** Its caller gave it up: what its answer brings is cancelled, not read. */
  aborted: boolean
  /** The byte streams its answer brings, while they come. */
  streams: number[]
  /** How often a dropped connection cut its streamed files short. */
  cuts: number
  /** Fails it once it has not gone by its send deadline. */
  deadline: ReturnType<typeof setTimeout> | null
}

interface Download {
  chunks: Uint8Array[]
  size: number
  resolve(bytes: ArrayBuffer): void
  reject(error: LinkError): void
}

/** One welcomed connection. */
interface Session {
  channel: DeviceChannel
  transport: Transport
  route: LinkRoute
  welcome: Welcome
  closing: ClosingReason | null
  /** From version 3, notices a host that stopped answering on an open connection. */
  keepalive: Keepalive | null
  /** When the last ping went, until its pong times the route. */
  pingedAt: number | null
  /** Huli: when it was welcomed, and why this side ended it, for the connection log. */
  upAt: number
  end: LinkEnd | null
}

/** A connection kept aside of the session, and how it reaches the host. */
type Aside = AsideConnection<{ route: LinkRoute; transport: Transport }>

/** A connection whose handshake is done, waiting for the host's first word. */
export interface Opened {
  channel: DeviceChannel
  transport: Transport
}

/** What came after the welcome before its taker listened, JSON and stream bytes in order. */
export type Later = ChannelMessage

/**
 * Starts the device's side of a connection and resolves once the host answered the handshake;
 * a null hello defers it until this route wins. Pairing passes the code's secret.
 */
export async function openChannel(
  dial: Dial,
  options: {
    hostKey: Uint8Array
    key: KeyPair
    psk?: Uint8Array
    hello: Hello | null
    signal?: AbortSignal
  },
): Promise<Opened> {
  const { signal, ...channelOptions } = options
  if (signal?.aborted) throw aborted()
  const transport = await dial(signal)
  if (signal?.aborted) {
    transport.close()
    throw aborted()
  }
  const onAbort = (): void => transport.close()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const { opened } = await startDeviceChannel({ transport, ...channelOptions })
    const channel = await opened
    if (signal?.aborted) {
      channel.close()
      throw aborted()
    }
    return { channel, transport }
  } catch (error) {
    transport.close()
    throw signal?.aborted ? aborted() : error
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * The host's answer to the hello: the welcome, or why it closed the connection. Ends the
 * connection itself when the welcome does not come within `timeoutMs`; null waits as long as the
 * owner takes to decide on a pairing.
 */
export function awaitWelcome(
  opened: Opened,
  timeoutMs: number | null,
  signal?: AbortSignal,
): Promise<Answer> {
  return new Promise((resolve) => {
    let closing: ClosingReason | null = null
    let done = false
    const later: Later[] = []
    const onAbort = (): void => {
      opened.channel.close()
      settle({ closing })
    }
    const timer = timeoutMs === null ? null : setTimeout(() => opened.channel.close(), timeoutMs)
    const settle = (value: Answer): void => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(value)
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    opened.channel.onMessage((value) => {
      // What follows the welcome before its taker listens, for the taker.
      if (done) return void later.push({ kind: 'json', value })
      const welcome = parseWelcome(value)
      if (welcome) return settle({ welcome, later })
      closing = parseClosing(value)?.reason ?? closing
    })
    opened.channel.onBytes((stream, data) => {
      if (done) later.push({ kind: 'bytes', stream, data: data.slice() })
    })
    void opened.channel.closed.then(() => settle({ closing }))
  })
}

export type Answer = { welcome: Welcome; later: Later[] } | { closing: ClosingReason | null }

const found = new Set<string>()

/** Adds what a client found out about where it runs to every hello it says from now on. */
export function claimFeature(feature: string): void {
  found.add(feature)
}

/** `account`: the Kettu account the device is signed in to, which the host checks against its own. */
export function hello(
  client: Hello['client'],
  device?: Hello['device'],
  account?: string | null,
): Hello {
  return {
    type: 'hello',
    protocol: { min: MIN_PROTOCOL_VERSION, max: PROTOCOL_VERSION },
    client,
    ...(device ? { device } : {}),
    // The web client loads stored images by hash, expands digested tool calls on demand,
    // applies incremental tool outputs, renders structured diff hunks natively, watches the
    // device list only while a device list view is visible, draws the pages of plugins and takes
    // the agents they add.
    features: [
      IMAGE_REFS_FEATURE,
      PATCH_IMAGE_REFS_FEATURE,
      TOOL_DIGESTS_FEATURE,
      LEAN_THREADS_FEATURE,
      TOOL_OUTPUT_APPEND_FEATURE,
      STRUCTURED_DIFF_FEATURE,
      DEVICE_LIST_WATCH_FEATURE,
      PLUGIN_PAGES_FEATURE,
      PLUGIN_AGENTS_FEATURE,
      ...found,
    ],
    ...(account ? { account } : {}),
  }
}

export interface HostLinkOptions {
  dial: Dial
  /** The routes to race and move between, read at each try; `dial` alone, without a relay, when absent. */
  routes?: () => LinkRoute[]
  /**
   * Key of the user-selected relay route when manual relay preference is active, or null in
   * automatic mode. When set, background comparisons stay on the preferred relay (while direct
   * routes still win over relays) and move directly to it when on a different relay.
   */
  preferredRelay?: () => string | null
  /** Called whenever the active session's route changes (welcomed on a route or disconnected). */
  onRoute?: (route: LinkRoute | null) => void
  /** Called whenever a route drops unexpectedly, drains, or fails to take over. */
  onRouteFailed?: (route: LinkRoute) => void
  hostKey: Uint8Array
  key: KeyPair
  hello: Hello
  /** A connection pairing left open and welcomed, which the link takes as its first. */
  adopt?: { opened: Opened; welcome: Welcome; later: Later[]; route?: LinkRoute }
  /** Whether the page is in front; a link in the back waits to reconnect until it is. */
  visible?: () => boolean
  retryDelay?: (failures: number, maxMs: number) => number
  /** When a quiet host is pinged and given up, DEVICE_KEEPALIVE unless a test shortens it. */
  keepalive?: KeepaliveTimings
  /**
   * How long a request of `method` may wait to be sent, as while the host cannot be reached; null
   * waits as long as it takes. Past it the request fails with `timeout`, never having gone, so a
   * change made offline does not happen minutes later after the user moved on.
   */
  sendDeadline?: (method: string) => number | null
  /** Huli: what the link did, for a connection log (link-log.ts). */
  onEvent?: (event: LinkEvent) => void
  /** How long a connection lasts before the backoff starts over; STABLE_MS unless a test says. */
  stableMs?: number
  now?: () => number
  /** Per-route dial + handshake timeout in ms during connect races. */
  dialTimeoutMs?: number
  /** Per-route dial + handshake timeout in ms during route comparison probes. */
  probeTimeoutMs?: number
  /** Minimum ms an in-flight connect attempt runs before wake/recheckRoutes may supersede it. */
  staleConnectMs?: number
  /** WebRTC peer-to-peer backend for direct NAT traversal; null/absent disables P2P. */
  peers?: PeerSystem | null
  /** Reports anonymous aggregate P2P punch outcomes for the daily relay report. */
  punched?: (opened: boolean, reason?: P2pFailureReason) => void
}

/** The host protocol over the channel, kept connected. */
export class HostLink {
  private session: Session | null = null
  private current: LinkState = { kind: 'connecting' }
  private connecting = false
  private connectingSince = 0
  private attemptController: AbortController | null = null
  /** No try runs: the owner stopped the link, or the host said why it ended (`current`). */
  private stopped = false
  /** The owner stopped the link: final, unlike a stop the host gave, which a wake tries again. */
  private disposed = false
  private generation = 0
  // Huli: renewed when a wake starts a link the host had stopped.
  private stopController = new AbortController()
  private readonly pendingClose = new Set<() => void>()
  private readonly abortCleanups = new Set<() => void>()
  private replaying = false
  private failures = 0
  /** A try under way when `reconnectNow` was asked: the next failure tries again at once. */
  private hurry = false
  /** The sessions the host began for this link, which `connected` names. */
  private sessions = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  // Rising in the order the requests go, so the host's last one read says which went before it.
  private nextId = 1
  // Odd and rising, as the host takes a device's stream ids.
  private nextUpload = 1
  /** Every request not answered yet, in the order it was made. */
  private readonly outgoing = new Set<Outgoing>()
  /** The typing in terminals that waits for a session. */
  private readonly held = new HeldInput<Outgoing>((outgoing) => {
    this.settle(outgoing).reject(linkError('unavailable', 'The host was not connected'))
  })
  private readonly inFlight = new Map<number, Outgoing>()
  private readonly downloads = new Map<number, Download>()
  /** The uploads going now, with the host's reason once it gave one up. */
  private readonly uploading = new Map<number, LinkError | null>()
  /** The token of the last welcome, while the host keeps the session for the link to resume. */
  private resumeToken: string | null = null
  /** What the host sent on the session, which a host of version 2 hears of. */
  private readonly acks = new Acknowledger((ack) => this.send({ ...ack }))
  /** Gives up a session the host keeps once it would no longer, while the link cannot reach it. */
  private keptTimer: ReturnType<typeof setTimeout> | null = null
  private keptUntil = 0
  private paceMs = 0
  /** Huli: when the link last returned from background pace, to ignore suspended-socket fallout. */
  private wokeFromBackgroundAt: number | null = null
  private readonly hostListeners = new Set<(event: unknown) => void>()
  private readonly terminalListeners = new Set<(event: unknown) => void>()
  private readonly deviceListeners = new Set<(event: unknown) => void>()
  private readonly remoteDesktopListeners = new Set<(event: unknown) => void>()
  private readonly adminListeners = new Set<(event: HostAdminEvent) => void>()
  private readonly stateListeners = new Set<(state: LinkState) => void>()
  private readonly messageListeners = new Set<(message: Record<string, unknown>) => void>()
  /** Each route's round trips and failures, which moving to the fastest goes by. */
  private readonly times = new PathTimes()
  /** Moving the session to another route, or taking it over on a connection kept aside. */
  private taking = false
  private comparing: Promise<boolean> | null = null
  private readonly compares = new CompareTimer(() => void this.compare())
  /** The connection a move left, until its move is welcomed or it takes the session back. */
  private aside: Aside | null = null
  /** Huli: starts the backoff over once a connection lasted STABLE_MS. */
  private stableTimer: ReturnType<typeof setTimeout> | null = null
  /** Huli: when the last connection went, and the route a move or promotion leaves. */
  private downAt: number | null = null
  private movingFrom: string | null = null
  /** Huli: tries that failed since the last welcome, for the connection log. */
  private failedTries = 0
  /** Active outbound P2P offers keyed by attempt id. */
  private readonly p2pOffers = new Map<string, PeerOffer>()
  /** Reusable established RTCPeerConnection for single-PC dual-channel sharing. */
  private activePeer: PeerOffer | null = null
  /** Exponential backoff after failed P2P punches. */
  private readonly p2pBackoff = new P2pBackoff()

  constructor(private readonly options: HostLinkOptions) {}

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  private emitEvent(event: LinkEvent): void {
    try {
      this.options.onEvent?.(event)
    } catch (error) {
      console.error('A connection log listener failed', error)
    }
  }

  private routes(): LinkRoute[] {
    return this.options.routes?.() ?? [{ key: 'host', relay: false, dial: this.options.dial }]
  }

  get state(): LinkState {
    return this.current
  }

  /** The route carrying the active session, or null while disconnected. */
  get currentRoute(): LinkRoute | null {
    return this.session?.route ?? null
  }

  /** Features advertised in the host's latest welcome (empty while disconnected). */
  get welcomeFeatures(): readonly string[] {
    return this.session?.welcome.features ?? []
  }

  /** Credentials needed to open a companion `role: 'data'` channel to the same host. */
  get dataCredentials(): {
    hostKey: Uint8Array
    key: KeyPair
    hello: Hello
  } {
    return {
      hostKey: this.options.hostKey,
      key: this.options.key,
      hello: { ...this.options.hello, role: 'data' },
    }
  }

  /**
   * Opens a WebRTC `kettu-data` DataChannel transport over this active Control Lane session.
   * Reuses an already-open `RTCPeerConnection` when possible (single-PC dual-channel) and reports
   * anonymous punch outcomes via `options.punched`.
   */
  async openP2pDataTransport(
    signal?: AbortSignal,
    options?: { bypassBackoff?: boolean },
  ): Promise<Transport> {
    const session = this.session
    if (this.stopped || !session) {
      throw new P2pPunchError('closed', 'Host session is offline')
    }
    const features = session.welcome.features
    if (!features.includes(P2P_DATA_FEATURE) && !features.includes(P2P_FEATURE)) {
      throw new P2pPunchError('unsupported', 'Host does not support WebRTC P2P')
    }
    const system = this.options.peers ?? null
    if (!system) {
      throw new P2pPunchError('unsupported', 'Browser WebRTC is unavailable')
    }
    if (signal?.aborted) throw aborted()

    if (this.activePeer?.isReusable) {
      try {
        const transport = await this.activePeer.openChannel(P2P_DATA_LABEL)
        if (this.stopped) {
          transport.close()
          throw new P2pPunchError('closed', 'Host session is offline')
        }
        if (signal?.aborted) {
          transport.close()
          throw aborted()
        }
        this.p2pBackoff.recordSuccess()
        this.options.punched?.(true)
        return transport
      } catch (error) {
        if (this.stopped || signal?.aborted) throw error
        this.activePeer = null
      }
    }

    if (options?.bypassBackoff) {
      this.p2pBackoff.reset()
    } else if (!this.p2pBackoff.canAttempt()) {
      const waitMs = this.p2pBackoff.retryAfterMs()
      const err = new P2pPunchError('rate_limited', `P2P punch cooling down (${waitMs}ms)`)
      throw Object.assign(err, { retryAfterMs: waitMs })
    }

    const offer = new PeerOffer({
      system,
      label: P2P_DATA_LABEL,
      send: (message) => {
        if (this.session === session) this.send({ ...message })
      },
    })
    this.p2pOffers.set(offer.id, offer)
    const onAbort = (): void => offer.close()
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const transport = await offer.opened
      if (this.stopped) {
        transport.close()
        throw new P2pPunchError('closed', 'Host session is offline')
      }
      if (signal?.aborted) {
        transport.close()
        throw aborted()
      }
      this.activePeer = offer
      this.p2pBackoff.recordSuccess()
      this.options.punched?.(true)
      return transport
    } catch (error) {
      if (signal?.aborted) throw aborted()
      if (this.stopped) throw new P2pPunchError('closed', 'Host session is offline')
      const reason: P2pFailureReason = error instanceof P2pPunchError ? error.reason : 'ice_failed'
      this.p2pBackoff.recordFailure(reason)
      this.options.punched?.(false, reason)
      throw error instanceof P2pPunchError ? error : new P2pPunchError(reason)
    } finally {
      signal?.removeEventListener('abort', onAbort)
      this.p2pOffers.delete(offer.id)
    }
  }

  private closeP2pOffers(): void {
    for (const offer of [...this.p2pOffers.values()]) offer.close()
    this.p2pOffers.clear()
    this.activePeer = null
  }

  /** Triggers an immediate route comparison (or reconnect try) after a relay preference change. */
  recheckRoutes(): void {
    if (this.stopped || this.taking) return
    if (this.connecting) {
      if ((!this.options.visible || this.options.visible()) && this.isConnectingStale()) {
        this.supersedeConnect()
      }
      return
    }
    if (this.session) {
      this.compareSoon(0)
      return
    }
    if (this.timer && (!this.options.visible || this.options.visible())) {
      clearTimeout(this.timer)
      this.timer = null
      void this.connect()
    }
  }

  private isConnectingStale(): boolean {
    if (!this.connecting) return false
    const threshold = this.options.staleConnectMs ?? STALE_CONNECT_MS
    return Date.now() - this.connectingSince >= threshold
  }

  private supersedeConnect(): void {
    this.generation++
    this.connecting = false
    this.connectingSince = 0
    // This is the try at once that `reconnectNow` asked for.
    this.hurry = false
    const prev = this.attemptController
    this.attemptController = null
    prev?.abort()
    this.closePendingAttempts()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    void this.connect()
  }

  private routeDialTimeoutMs(route: LinkRoute): number {
    if (this.options.dialTimeoutMs !== undefined) return this.options.dialTimeoutMs
    return route.relay ? RELAY_DIAL_TIMEOUT_MS : DIAL_TIMEOUT_MS
  }

  private isStale(gen: number): boolean {
    return this.stopped || this.generation !== gen
  }

  private trackPending(close: () => void): () => void {
    this.pendingClose.add(close)
    return () => {
      this.pendingClose.delete(close)
    }
  }

  private closePendingAttempts(): void {
    for (const close of [...this.pendingClose]) {
      this.pendingClose.delete(close)
      try {
        close()
      } catch {
        // Already closed.
      }
    }
  }

  start(): void {
    if (this.stopped) {
      this.options.adopt?.opened.channel.close()
      return
    }
    const adopted = this.options.adopt
    if (adopted) {
      const route = adopted.route ?? this.routes()[0]!
      this.welcomed(adopted.opened, adopted.welcome, adopted.later, false, route)
    } else void this.connect()
  }

  /**
   * Tries at once, as when the page comes to the front or the network changed; connected, it
   * pings the host, so a connection that went is noticed soon, and compares the routes again
   * unless compare is false. A foreground probe may set a shorter answer deadline.
   */
  wake(options?: { compare?: boolean; answerMs?: number }): void {
    this.p2pBackoff.reset()
    if (this.restartable()) return this.restart()
    if (this.stopped || this.taking) return
    if (this.connecting) {
      if (this.isConnectingStale()) this.supersedeConnect()
      return
    }
    const session = this.session
    if (session) {
      session.keepalive?.pingNow(options?.answerMs)
      if (options?.compare !== false) this.compareSoon(0)
      return
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    void this.connect()
  }

  /**
   * As `wake`, and the backoff starts over, as when the network changed or a phone came back to
   * the front: a try already under way that fails is followed at once by another.
   */
  reconnectNow(options?: { compare?: boolean; answerMs?: number }): void {
    if (this.stopped && !this.restartable()) return
    this.failures = 0
    if (!this.session && (this.connecting || this.taking)) this.hurry = true
    this.wake(options)
  }

  /**
   * Huli: the network changed under the link, as another Wi-Fi, cellular after Wi-Fi or a new
   * address. A try under way is given up and another starts at once, since its sockets went out
   * on the interface that went and would only time out; a connection is pinged and given up
   * within NETWORK_ANSWER_MS unless it answers, so the session resumes on the new network rather
   * than waiting out a dead socket. The backoff starts over.
   */
  networkChanged(): void {
    if (this.stopped && !this.restartable()) return
    if (this.restartable()) return this.restart()
    this.failures = 0
    const session = this.session
    this.emitEvent({ type: 'network', connected: session !== null })
    if (session) {
      session.keepalive?.pingNow(NETWORK_ANSWER_MS)
      return this.compareSoon(0)
    }
    if (this.attemptController) {
      this.hurry = true
      // A connection that won before the change has no welcome to wait for on the old network.
      this.attemptController.abort()
      return
    }
    this.wake()
  }

  /**
   * The routes changed, as when the user picked one: a session on a route no longer offered moves
   * to one that is without a drop showing, or reconnects through them when none opens at once.
   */
  reroute(): void {
    if (this.stopped) return
    const session = this.session
    if (!session) return this.reconnectNow()
    if (this.routes().some((route) => route.key === session.route.key)) return
    void (async () => {
      // A comparison under way may move the session already; this one follows it.
      while (this.comparing) await this.comparing
      if (this.session !== session) return
      const moved = await this.compare(true)
      if (!moved && this.session === session) session.channel.close()
    })()
  }

  /**
   * Stops the link for good. What waits on it fails now, as when the host ends it: nothing in
   * flight would ever be answered, and a caller awaiting it would wait forever.
   */
  stop(): void {
    // Huli: a link the host stopped, which a wake could start again, still takes this final stop.
    if (this.disposed) return
    this.stopped = true
    this.disposed = true
    this.generation++
    this.connecting = false
    this.connectingSince = 0
    const prev = this.attemptController
    this.attemptController = null
    prev?.abort()
    if (!this.stopController.signal.aborted) {
      this.stopController.abort()
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.compares.stop()
    this.acks.pause()
    if (this.keptTimer) {
      clearTimeout(this.keptTimer)
      this.keptTimer = null
    }
    this.clearStable()
    this.closePendingAttempts()
    this.session?.keepalive?.stop()
    this.session?.channel.close()
    const hadSession = this.session !== null
    if (this.session) this.logDown(this.session, 'stopped')
    this.session = null
    this.aside?.close()
    this.aside = null
    this.resumeToken = null
    this.failAll(linkError('host_restarted', 'This browser no longer connects to the host'))
    this.clearAbortCleanups()
    this.clearListeners()
    if (hadSession) this.options.onRoute?.(null)
  }

  private clearAbortCleanups(): void {
    for (const cleanup of [...this.abortCleanups]) cleanup()
    this.abortCleanups.clear()
  }

  private clearListeners(): void {
    this.hostListeners.clear()
    this.terminalListeners.clear()
    this.deviceListeners.clear()
    this.remoteDesktopListeners.clear()
    this.adminListeners.clear()
    this.stateListeners.clear()
    this.messageListeners.clear()
  }

  /** Huli: whether nothing starts this link again: the owner stopped it, or the host removed it. */
  private get over(): boolean {
    return this.disposed || (this.current.kind === 'stopped' && this.current.reason === 'removed')
  }

  /**
   * Whether the host stopped the link for a reason that may pass (an update on either side, another
   * account), so a wake tries again; `removed` is final, as is the owner's stop.
   */
  private restartable(): boolean {
    return (
      !this.disposed &&
      this.current.kind === 'stopped' &&
      this.current.reason !== 'removed' &&
      !this.connecting &&
      !this.taking &&
      !this.session
    )
  }

  private restart(): void {
    this.stopped = false
    this.stopController = new AbortController()
    this.failures = 0
    this.hurry = false
    this.setState({ kind: 'connecting' })
    void this.connect()
  }

  /** How often the host may send patches, in milliseconds; 0 as they come. */
  setPace(ms: number): void {
    if (ms === this.paceMs) return
    if (this.paceMs >= BACKGROUND_PACE_MS && ms < BACKGROUND_PACE_MS) {
      this.wokeFromBackgroundAt = this.now()
    }
    this.paceMs = ms
    const session = this.session
    if (session && resumable(session)) this.send({ type: 'pace', ms } satisfies Pace)
  }

  onState(listener: (state: LinkState) => void): () => void {
    if (!this.over) this.stateListeners.add(listener)
    listener(this.current)
    return () => {
      this.stateListeners.delete(listener)
    }
  }

  /** The agent host's events. */
  onHostEvent(listener: (event: unknown) => void): () => void {
    if (this.over) return () => {}
    this.hostListeners.add(listener)
    return () => {
      this.hostListeners.delete(listener)
    }
  }

  /** The host's own events for its owner, such as its settings changing; kept from the others. */
  onAdminEvent(listener: (event: HostAdminEvent) => void): () => void {
    if (this.over) return () => {}
    this.adminListeners.add(listener)
    return () => {
      this.adminListeners.delete(listener)
    }
  }

  /** The terminal host's events, which share the channel. */
  /** The device host's events, frames with their data in base64 as the host sends them. */
  onDeviceEvent(listener: (event: unknown) => void): () => void {
    if (this.over) return () => {}
    this.deviceListeners.add(listener)
    return () => {
      this.deviceListeners.delete(listener)
    }
  }

  /** Remote desktop events pushed from the host, with frame bytes base64-encoded on JSON links. */
  onRemoteDesktopEvent(listener: (event: unknown) => void): () => void {
    if (this.over) return () => {}
    this.remoteDesktopListeners.add(listener)
    return () => {
      this.remoteDesktopListeners.delete(listener)
    }
  }

  onTerminalEvent(listener: (event: unknown) => void): () => void {
    if (this.over) return () => {}
    this.terminalListeners.add(listener)
    return () => {
      this.terminalListeners.delete(listener)
    }
  }

  /** The channel's own messages around the host protocol, such as `renamed` and `terminal`. */
  onMessage(listener: (message: Record<string, unknown>) => void): () => void {
    if (this.over) return () => {}
    this.messageListeners.add(listener)
    return () => {
      this.messageListeners.delete(listener)
    }
  }

  /** Sends one of the channel's own messages, such as `rename`; dropped while disconnected. */
  send(message: Record<string, unknown>): void {
    void this.session?.channel.send(message).catch(() => {})
  }

  /**
   * A request to the host. Once `signal` aborts, it fails at once: a request not sent yet is not
   * sent, and the byte streams of its answer, whether coming or still to come, are cancelled.
   */
  request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.stopped) {
      return Promise.reject(
        linkError('host_restarted', 'This browser no longer connects to the host', UNSENT),
      )
    }
    if (signal?.aborted) return Promise.reject(aborted())
    return new Promise((resolve, reject) => {
      let cleanup: (() => void) | null = null
      const detach = (): void => {
        if (!cleanup) return
        const fn = cleanup
        cleanup = null
        fn()
      }
      const outgoing: Outgoing = {
        method,
        params,
        pending: {
          resolve: (value) => {
            detach()
            resolve(value)
          },
          reject: (error) => {
            detach()
            reject(error)
          },
        },
        at: this.current.kind === 'connecting' ? BEFORE_FIRST_CONNECTION : Date.now(),
        id: null,
        posting: null,
        aborted: false,
        streams: [],
        cuts: 0,
        deadline: null,
      }
      const deadlineMs = this.options.sendDeadline?.(method) ?? null
      if (deadlineMs !== null) {
        outgoing.deadline = setTimeout(() => {
          outgoing.deadline = null
          if (outgoing.id !== null || outgoing.posting || !this.outgoing.has(outgoing)) return
          this.settle(outgoing).reject(
            linkError('timeout', 'The host could not be reached in time', UNSENT),
          )
        }, deadlineMs)
      }
      if (signal) {
        const onAbort = (): void => this.abort(outgoing)
        const fn = (): void => {
          signal.removeEventListener('abort', onAbort)
          this.abortCleanups.delete(fn)
        }
        cleanup = fn
        this.abortCleanups.add(fn)
        signal.addEventListener('abort', onAbort, { once: true })
      }
      this.outgoing.add(outgoing)
      this.syncKeepaliveWaiting()
      if (this.session && !this.replaying) void this.post(this.session, outgoing)
      else this.hold(outgoing)
    })
  }

  /** Typing in a terminal waits only for a moment; anything else until there is a session. */
  private hold(outgoing: Outgoing): void {
    const input = terminalInput(outgoing.method, outgoing.params)
    if (input) this.held.hold(outgoing, input, outgoing.at)
  }

  private syncKeepaliveWaiting(session: Session | null = this.session): void {
    session?.keepalive?.setWaiting(this.outgoing.size > 0 || this.downloads.size > 0)
  }

  private abort(outgoing: Outgoing): void {
    if (outgoing.aborted || this.stopped) return
    outgoing.aborted = true
    const { reject } = outgoing.pending
    outgoing.pending = { resolve: () => {}, reject: () => {} }
    reject(aborted())
    // Not sent, or sent and not answered yet: nothing more goes, and the answer finds it aborted.
    if (outgoing.id === null) this.settle(outgoing)
    for (const stream of outgoing.streams) this.cancelDownload(stream)
  }

  /** Gives up a download the page no longer wants, so the host stops sending it. */
  private cancelDownload(stream: number): void {
    const download = this.downloads.get(stream)
    if (!download) return
    this.downloads.delete(stream)
    this.syncKeepaliveWaiting()
    download.reject(linkError('internal', 'The download was cancelled'))
    this.send({ type: 'stream.cancel', stream })
  }

  private setState(state: LinkState): void {
    this.current = state
    for (const listener of this.stateListeners) {
      try {
        listener(state)
      } catch (error) {
        console.error('A connection listener failed', error)
      }
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.session || this.connecting || this.taking) return
    const gen = this.generation
    this.connecting = true
    const startedAt = this.now()
    this.connectingSince = Date.now()
    const attempt = new AbortController()
    this.attemptController = attempt
    const onStop = (): void => attempt.abort()
    this.stopController.signal.addEventListener('abort', onStop, { once: true })
    const finishAttempt = (): void => {
      this.stopController.signal.removeEventListener('abort', onStop)
      if (this.attemptController === attempt) this.attemptController = null
      if (!this.isStale(gen)) {
        this.connecting = false
        this.connectingSince = 0
      }
    }
    let opened: Opened
    let route: LinkRoute
    const resume = this.resumeToken
      ? { token: this.resumeToken, received: this.acks.received }
      : null
    const failed = (): void => {
      this.emitEvent({
        type: 'failed',
        ms: this.now() - startedAt,
        failures: ++this.failedTries,
        aborted: attempt.signal.aborted,
      })
    }
    try {
      const routes = this.routes()
      const preferred = this.options.preferredRelay?.() ?? null
      const preferredHealthy = preferred !== null && !this.times.isCoolingDown(preferred)
      const healthy = routes.filter((entry) => !this.times.isCoolingDown(entry.key))
      const primary = preferredHealthy
        ? routes.filter((entry) => !entry.relay || entry.key === preferred)
        : healthy.length > 0
          ? healthy
          : routes
      const primaryKeys = new Set(primary.map((entry) => entry.key))
      const fallback = routes.filter((entry) => !primaryKeys.has(entry.key))
      try {
        ;({ opened, route } = await this.race(
          primary.length > 0 ? primary : routes,
          gen,
          attempt.signal,
        ))
      } catch (primaryError) {
        if (
          this.isStale(gen) ||
          attempt.signal.aborted ||
          fallback.length === 0 ||
          primaryError instanceof HandshakeDropped
        ) {
          throw primaryError
        }
        ;({ opened, route } = await this.race(fallback, gen, attempt.signal))
      }
      // Stopped while the handshake ran: the connection has no owner, so it goes now.
      if (this.isStale(gen)) {
        opened.channel.close()
        opened.transport.close()
        finishAttempt()
        return
      }
      // Said on the winner alone, so a losing route never spends the token.
      void opened.channel
        .send(resume ? { ...this.options.hello, resume } : this.options.hello)
        .catch(() => opened.channel.close())
    } catch {
      finishAttempt()
      if (this.isStale(gen)) return
      failed()
      // A dropped handshake proves nothing: a host or a phone too busy to answer in time, a relay
      // or a proxy ends one too, and no one but the host's key can say this device was removed.
      this.expireKept()
      return this.retry()
    }
    this.times.sample(route.key, opened.channel.handshakeMs)
    const untrackOpened = this.trackPending(() => {
      opened.channel.close()
      opened.transport.close()
    })
    let answer: Answer
    try {
      answer = await awaitWelcome(opened, WELCOME_TIMEOUT_MS, attempt.signal)
    } finally {
      untrackOpened()
      finishAttempt()
    }
    if (this.isStale(gen)) {
      opened.channel.close()
      opened.transport.close()
      return
    }
    if ('welcome' in answer) {
      return this.welcomed(opened, answer.welcome, answer.later, resume !== null, route)
    }
    const reason = answer.closing
    if (stops(reason)) {
      return this.end(reason)
    }
    failed()
    this.expireKept()
    this.retry(reason)
  }

  private retry(reason: ClosingReason | null = null): void {
    if (this.stopped) return
    if (this.current.kind === 'connected' || this.current.kind === 'reconnecting') {
      this.setState({ kind: 'reconnecting', reason, kept: this.resumeToken !== null })
    }
    if (this.options.visible && !this.options.visible()) return
    const maxMs = this.resumeToken !== null ? KEPT_RETRY_MS : MAX_RETRY_MS
    const delay = this.hurry ? 0 : (this.options.retryDelay ?? retryDelay)(++this.failures, maxMs)
    this.hurry = false
    this.timer = setTimeout(() => {
      this.timer = null
      void this.connect()
    }, delay)
  }

  private end(reason: LinkStop): void {
    if (this.stopped) return
    this.stopped = true
    this.generation++
    this.connecting = false
    this.connectingSince = 0
    const prev = this.attemptController
    this.attemptController = null
    prev?.abort()
    if (!this.stopController.signal.aborted) {
      this.stopController.abort()
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.compares.stop()
    this.acks.pause()
    if (this.keptTimer) {
      clearTimeout(this.keptTimer)
      this.keptTimer = null
    }
    this.closePendingAttempts()
    this.aside?.close()
    this.aside = null
    this.resumeToken = null
    this.failAll(linkError('host_restarted', 'This browser no longer connects to the host'))
    this.clearAbortCleanups()
    this.setState({ kind: 'stopped', reason })
    // Huli: a wake may start the link again after any other reason, so its listeners stay.
    if (this.over) this.clearListeners()
  }

  /**
   * Every request and every download fails with `error`; a request that never went says so, as
   * sending it again elsewhere cannot run it twice.
   */
  private failAll(error: LinkError): void {
    this.lose(error)
    this.held.clear()
    const unsent = { ...error, data: UNSENT }
    for (const outgoing of [...this.outgoing]) this.settle(outgoing).reject(unsent)
  }

  /** `askedResume`: the hello named the last session, which the host may have kept. */
  private welcomed(
    opened: Opened,
    welcome: Welcome,
    later: Later[],
    askedResume: boolean,
    route: LinkRoute,
  ): void {
    // Stopped since this connection opened: it never becomes the session.
    if (this.stopped) {
      opened.channel.close()
      opened.transport.close()
      return
    }
    const session: Session = {
      ...opened,
      route,
      welcome,
      closing: null,
      keepalive: null,
      pingedAt: null,
      upAt: this.now(),
      end: null,
    }
    if (welcome.protocol >= KEEPALIVE_VERSION) {
      const timings = this.options.keepalive ?? deviceKeepalive(routeKindOf(route))
      session.keepalive = new Keepalive({
        ...timings,
        ping: (timed) => {
          session.pingedAt = timed ? Date.now() : null
          return session.channel.send({ type: 'ping' } satisfies Ping).catch(() => {})
        },
        buffered: () => session.channel.buffered(),
        speak: true,
        earlyCompare: () => {
          if (this.session === session && !this.stopped) void this.compareEarly(session)
        },
        // Ended now as if the network went, so the link reconnects and resumes the session: a
        // stopped host never finishes the close.
        silent: () => {
          session.end ??= 'silent'
          session.channel.close()
          this.ended(session)
        },
      })
      session.channel.watch?.(session.keepalive)
    }
    const resumed = askedResume && welcome.resumed !== undefined
    if (this.keptTimer) clearTimeout(this.keptTimer)
    this.keptTimer = null
    // A move's welcome: the connection it left goes, the host having dropped it too.
    this.aside?.close()
    this.aside = null
    if (!resumed) {
      // The host has none of the last session, so what was in flight on it is lost.
      this.lose(linkError('host_restarted', 'The connection to the host ended'))
      this.nextId = 1
      this.sessions++
      if (this.current.kind === 'reconnecting' && this.current.kept) {
        this.setState({ ...this.current, kept: false })
      } else if (this.current.kind === 'connected') {
        // A move to another route the host could not resume: a reconnect, though no drop showed,
        // so lists and watches sync again.
        this.setState({ kind: 'reconnecting', reason: null, kept: false })
      }
      if (this.stopped) {
        opened.channel.close()
        opened.transport.close()
        return
      }
    }
    this.resumeToken = welcome.resume ?? null
    this.session = session
    const from = this.movingFrom
    this.movingFrom = null
    if (from !== null) {
      if (from !== route.key) {
        this.emitEvent({ type: 'moved', from, to: { key: route.key, relay: route.relay } })
      }
    } else {
      this.emitEvent({
        type: 'up',
        route: { key: route.key, relay: route.relay },
        ...(opened.transport.via ? { via: opened.transport.via } : {}),
        resumed,
        downMs: this.downAt === null ? null : this.now() - this.downAt,
        failures: this.failedTries,
      })
    }
    this.failedTries = 0
    this.hurry = false
    // The backoff starts over only once this connection proves stable, so a route that drops
    // again at once is tried after a growing wait rather than at once each time.
    this.clearStable()
    if (this.failures > 0) {
      this.stableTimer = setTimeout(() => {
        this.stableTimer = null
        if (this.session === session) this.failures = 0
      }, this.options.stableMs ?? STABLE_MS)
    }
    this.syncKeepaliveWaiting(session)
    this.replaying = true
    try {
      for (const message of later.splice(0)) {
        if (this.session !== session || this.stopped) return
        if (message.kind === 'json') this.receive(session, message.value)
        else this.receiveBytes(session, message.stream, message.data)
      }
    } finally {
      this.replaying = false
    }
    if (this.session !== session || this.stopped) return
    opened.channel.onMessage((value) => this.receive(session, value))
    opened.channel.onBytes((stream, data) => this.receiveBytes(session, stream, data))
    void opened.channel.closed.then(() => this.ended(session))
    if (resumable(session) && (resumed || this.paceMs !== 0)) {
      this.send({ type: 'pace', ms: this.paceMs } satisfies Pace)
    }
    // Replay backlogged requests in FIFO order before broadcasting connected so listener
    // requests go after the backlog and are never sent twice.
    this.replayOutgoing(session, resumed ? welcome.resumed!.request : 0)
    if (this.session !== session || this.stopped) return
    this.options.onRoute?.(route)
    if (this.session !== session || this.stopped) return
    this.setState({ kind: 'connected', welcome, session: this.sessions })
  }

  /** The host read the requests up to `read`; the rest go again, as new ones. */
  private replayOutgoing(session: Session, read: number): void {
    // What went and was not read is as old as what never went.
    for (const outgoing of [...this.outgoing]) {
      if (outgoing.id !== null && outgoing.id > read) this.hold(outgoing)
    }
    this.held.release()
    const pending = [...this.outgoing]
    for (let i = 0; i < pending.length; i++) {
      const outgoing = pending[i]!
      if (!this.outgoing.has(outgoing)) continue
      // Given up while the host was away: its answer is not wanted.
      if (outgoing.aborted) {
        this.settle(outgoing)
        continue
      }
      if (outgoing.id !== null && outgoing.id <= read) continue
      if (this.session !== session || this.stopped) {
        for (let j = i; j < pending.length; j++) {
          const left = pending[j]!
          if (!this.outgoing.has(left) || left.aborted) continue
          if (left.id !== null && left.id <= read) continue
          if (left.id !== null) {
            this.inFlight.delete(left.id)
            left.id = null
          }
          if (!this.stopped) this.hold(left)
        }
        break
      }
      if (outgoing.id !== null) this.inFlight.delete(outgoing.id)
      outgoing.id = null
      void this.post(session, outgoing)
    }
  }

  private clearStable(): void {
    if (this.stableTimer) clearTimeout(this.stableTimer)
    this.stableTimer = null
  }

  /** Huli: the session's connection went, for the connection log. */
  private logDown(session: Session, end: LinkEnd): void {
    const now = this.now()
    this.downAt = now
    let buffered = 0
    try {
      buffered = session.transport.buffered()
    } catch {
      // A carrier that ended may not tell.
    }
    this.emitEvent({
      type: 'down',
      route: { key: session.route.key, relay: session.route.relay },
      upMs: now - session.upAt,
      end,
      buffered: Number.isFinite(buffered) && buffered > 0 ? buffered : 0,
    })
  }

  private ended(session: Session): void {
    session.keepalive?.stop()
    if (this.session !== session) return
    this.session = null
    this.clearStable()
    this.logDown(session, session.closing ?? session.end ?? 'closed')
    this.options.onRoute?.(null)
    this.acks.pause()
    const reason = session.closing
    if (stops(reason)) {
      return this.end(reason)
    }
    const backgrounded =
      (this.options.visible !== undefined && !this.options.visible()) ||
      this.paceMs >= BACKGROUND_PACE_MS ||
      (this.wokeFromBackgroundAt !== null &&
        session.upAt < this.wokeFromBackgroundAt &&
        this.now() - this.wokeFromBackgroundAt < BACKGROUND_DROP_GRACE_MS)
    if (reason === null && !backgrounded) {
      this.times.failed(session.route.key)
      this.options.onRouteFailed?.(session.route)
    }
    this.dropped(reason, resumable(session))
  }

  /** The session's connection went: it is resumed when the host keeps it, or begun anew. */
  private dropped(reason: ClosingReason | null, resumes: boolean): void {
    // A host that says why ends the session; one that just went keeps it for a while.
    if (reason !== null || !resumes) this.resumeToken = null
    if (this.resumeToken === null) {
      this.lose(linkError('host_restarted', 'The connection to the host ended'))
    } else if (!this.keptTimer) {
      // The host keeps the session of a device that asked for the background pace longer.
      const keptMs = this.paceMs >= BACKGROUND_PACE_MS ? BACKGROUND_RESUME_MS : RESUME_MS
      this.keptUntil = Date.now() + keptMs
      this.keptTimer = setTimeout(() => {
        this.keptTimer = null
        this.expireKept()
      }, keptMs)
    }
    this.retry(reason)
  }

  /** Compares the routes after `delay`, once, however often it is asked meanwhile, the soonest. */
  private compareSoon(delay: number): void {
    if (!this.stopped) this.compares.soon(delay)
  }

  /** One comparison at a time: one asked while another runs gets false. */
  private compare(failing = false, earlySession?: Session): Promise<boolean> {
    if (this.comparing) return Promise.resolve(false)
    const comparing = this.compareNow(failing, earlySession).finally(() => {
      this.comparing = null
    })
    this.comparing = comparing
    return comparing
  }

  private compareEarly(session: Session): Promise<boolean> {
    return this.compare(false, session)
  }

  /**
   * Opens the other routes to a finished handshake each, for their round trips, and moves the
   * session to the best when it is clearly better by composite score. Respects a manually
   * selected relay route while keeping direct routes preferred over any relay.
   */
  private async compareNow(failing: boolean, earlySession?: Session): Promise<boolean> {
    const session = this.session
    if (this.stopped || this.connecting || this.taking || !session) return false
    if (!resumable(session) || this.resumeToken === null) return false
    const preferred = this.options.preferredRelay?.() ?? null
    const suspect = failing || earlySession !== undefined
    const allOthers = this.routes().filter((route) => route.key !== session.route.key)
    const others =
      !suspect && preferred !== null
        ? !session.route.relay || session.route.key === preferred
          ? allOthers.filter((route) => !route.relay)
          : allOthers.filter((route) => !route.relay || route.key === preferred)
        : allOthers
    if (others.length === 0) return false
    this.compares.started()
    const probed = await Promise.all(others.map((route) => this.probe(route)))
    const opened = probed.flatMap(({ opened, ...route }) => (opened ? [{ ...route, opened }] : []))
    for (const path of probed) {
      if (path.opened) this.times.sample(path.key, path.opened.channel.handshakeMs)
      else this.times.failed(path.key)
    }
    const current: PathRef = {
      key: session.route.key,
      relay: session.route.relay,
      ...(session.route.penaltyMs !== undefined ? { penaltyMs: session.route.penaltyMs } : {}),
    }
    const effectiveFailing =
      failing || (earlySession === session && session.keepalive?.pingPending === true)
    const moving = this.session === session && !this.taking && !this.stopped
    let target: (LinkRoute & { opened: Opened }) | null = null
    if (moving) {
      if (!effectiveFailing && preferred !== null) {
        const directOpened = opened.filter((path) => !path.relay)
        if (directOpened.length > 0) {
          const rankedDirect: PathRef[] = rankPaths([current, ...directOpened], this.times)
          const bestDirect = directOpened.find((path) => path === rankedDirect[0])
          if (bestDirect && shouldMove(current, bestDirect, this.times, false)) {
            target = bestDirect
          }
        }
        if (!target && session.route.relay && session.route.key !== preferred) {
          // Manual switch to a different reachable relay bypasses MOVE_RATIO so selection applies immediately.
          target = opened.find((path) => path.key === preferred) ?? null
        }
      } else {
        const ranked: PathRef[] = rankPaths([current, ...opened], this.times)
        // Off a failing or unresponsive route, the best of the others will do.
        const best = opened.find(
          (path) => path === (effectiveFailing ? ranked.find((r) => r !== current) : ranked[0]),
        )
        target = best && shouldMove(current, best, this.times, effectiveFailing) ? best : null
      }
    }
    for (const path of opened) if (path !== target) path.opened.channel.close()
    if (!target) return false
    await this.move(target.opened, target)
    return true
  }

  /**
   * The relay region the route `key` goes through drains: a session on it moves to another route,
   * or leaves it and resumes elsewhere when none opens; any other connection through it leaves.
   */
  drained(key: string, leave: () => void): void {
    const session = this.session
    if (!session || session.route.key !== key || this.taking) return leave()
    this.times.failed(key)
    void (async () => {
      // A comparison under way may move the session already; a failing one follows it.
      while (this.comparing) await this.comparing
      const moved = this.session === session && (await this.compare(true))
      if (!moved && this.session === session) leave()
    })()
  }

  /** A route's connection past its handshake, without a hello, or null within the probe's time. */
  private probe(route: LinkRoute): Promise<LinkRoute & { opened: Opened | null }> {
    const gen = this.generation
    if (this.isStale(gen)) return Promise.resolve({ ...route, opened: null })
    const timeoutMs = this.options.probeTimeoutMs ?? PROBE_TIMEOUT_MS
    return new Promise((resolve) => {
      const controller = new AbortController()
      let transport: Transport | null = null
      let untrackTransport: (() => void) | null = null
      let settled = false
      const settle = (opened: Opened | null): void => {
        if (settled) {
          opened?.channel.close()
          opened?.transport.close()
          return
        }
        settled = true
        clearTimeout(timer)
        this.stopController.signal.removeEventListener('abort', onCancel)
        untrackTransport?.()
        untrackTransport = null
        resolve({ ...route, opened })
      }
      const onCancel = (): void => {
        controller.abort()
        transport?.close()
        settle(null)
      }
      this.stopController.signal.addEventListener('abort', onCancel, { once: true })
      const timer = setTimeout(onCancel, timeoutMs)

      void (async () => {
        try {
          const dialed = await route.dial(controller.signal)
          if (settled || this.isStale(gen)) {
            dialed.close()
            settle(null)
            return
          }
          transport = dialed
          untrackTransport = this.trackPending(() => dialed.close())
          const { opened } = await startDeviceChannel({
            transport: dialed,
            hostKey: this.options.hostKey,
            key: this.options.key,
            hello: null,
          })
          if (settled || this.isStale(gen)) {
            dialed.close()
            void opened.then(
              (lateChannel) => lateChannel.close(),
              () => {},
            )
            settle(null)
            return
          }
          const channel = await opened
          if (settled || this.isStale(gen)) {
            channel.close()
            dialed.close()
            settle(null)
            return
          }
          settle({ channel, transport: dialed })
        } catch {
          transport?.close()
          settle(null)
        }
      })()
    })
  }

  /**
   * Every route at once; the first to finish its handshake wins and the others are closed. Once
   * `signal` aborts or the link stops, every route is given up and the race fails.
   */
  private race(
    routes: LinkRoute[],
    gen: number,
    signal: AbortSignal,
  ): Promise<{ opened: Opened; route: LinkRoute }> {
    return new Promise((resolve, reject) => {
      if (this.isStale(gen) || signal.aborted) return reject(aborted())
      if (routes.length === 0) return reject(new Error('No route to the host'))
      let failed = 0
      let dropped = false
      let done = false
      const cancelOthers = new Set<() => void>()
      const finish = (winner?: () => void): void => {
        signal.removeEventListener('abort', onStop)
        for (const cancel of [...cancelOthers]) {
          cancelOthers.delete(cancel)
          if (cancel !== winner) cancel()
        }
      }
      const onStop = (): void => {
        if (done) return
        done = true
        finish()
        reject(aborted())
      }
      signal.addEventListener('abort', onStop, { once: true })
      for (const route of routes) {
        const controller = new AbortController()
        let routeSettled = false
        let transport: Transport | null = null
        let untrackTransport: (() => void) | null = null
        let routeTimer: ReturnType<typeof setTimeout> | null = null
        const cleanupRoute = (): void => {
          if (routeTimer !== null) {
            clearTimeout(routeTimer)
            routeTimer = null
          }
          untrackTransport?.()
          untrackTransport = null
          cancelOthers.delete(cancelRoute)
        }
        const cancelRoute = (): void => {
          routeSettled = true
          cleanupRoute()
          controller.abort()
          transport?.close()
        }
        cancelOthers.add(cancelRoute)
        const failRoute = (error: unknown): void => {
          if (routeSettled) return
          routeSettled = true
          cleanupRoute()
          controller.abort()
          transport?.close()
          if (error instanceof HandshakeDropped) dropped = true
          if (++failed === routes.length && !done) {
            done = true
            finish()
            reject(dropped ? new HandshakeDropped() : error)
          }
        }
        const timeoutMs = this.routeDialTimeoutMs(route)
        if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
          routeTimer = setTimeout(() => {
            routeTimer = null
            failRoute(new Error(`Route dial timed out (${route.key})`))
          }, timeoutMs)
        }
        void (async () => {
          try {
            const dialed = await route.dial(controller.signal)
            if (done || routeSettled || this.isStale(gen) || signal.aborted) {
              dialed.close()
              return
            }
            transport = dialed
            untrackTransport = this.trackPending(() => dialed.close())
            const { opened } = await startDeviceChannel({
              transport: dialed,
              hostKey: this.options.hostKey,
              key: this.options.key,
              hello: null,
            })
            if (done || routeSettled || this.isStale(gen) || signal.aborted) {
              dialed.close()
              void opened.then(
                (lateChannel) => lateChannel.close(),
                () => {},
              )
              return
            }
            const channel = await opened
            if (done || routeSettled || this.isStale(gen) || signal.aborted) {
              channel.close()
              dialed.close()
              return
            }
            routeSettled = true
            cleanupRoute()
            done = true
            finish(cancelRoute)
            resolve({ opened: { channel, transport: dialed }, route })
          } catch (error) {
            failRoute(error)
          }
        })()
      }
    })
  }

  /**
   * Moves the session to a connection past its handshake. From the hello on, the old connection
   * carries nothing of the session: the host sends again on the new one what came after what was
   * counted here, and says which requests it read. A move that fails takes the session back on
   * the old connection.
   */
  private async move(opened: Opened, route: LinkRoute): Promise<void> {
    const gen = this.generation
    const from = this.session
    const token = this.resumeToken
    if (this.isStale(gen) || !from || token === null) {
      opened.channel.close()
      opened.transport.close()
      return
    }
    this.taking = true
    this.movingFrom = from.route.key
    from.keepalive?.stop()
    this.session = null
    this.acks.pause()
    this.aside = new AsideConnection(
      from.channel,
      { route: from.route, transport: from.transport },
      { ...(this.options.keepalive ? { timings: this.options.keepalive } : {}) },
    )
    void opened.channel
      .send({ ...this.options.hello, resume: { token, received: this.acks.received } })
      .catch(() => opened.channel.close())
    const untrackOpened = this.trackPending(() => {
      opened.channel.close()
      opened.transport.close()
    })
    let answer: Answer
    try {
      answer = await awaitWelcome(opened, WELCOME_TIMEOUT_MS, this.stopController.signal)
    } finally {
      untrackOpened()
    }
    this.taking = false
    if (this.isStale(gen)) {
      opened.channel.close()
      opened.transport.close()
      return
    }
    if ('welcome' in answer) return this.welcomed(opened, answer.welcome, answer.later, true, route)
    this.movingFrom = null
    this.times.failed(route.key)
    this.options.onRouteFailed?.(route)
    this.fallBack(answer.closing)
  }

  /** A try to take the session over failed: the connection a move left takes it back, if open. */
  private fallBack(reason: ClosingReason | null): void {
    this.movingFrom = null
    const aside = this.aside
    this.aside = null
    if (reason === null && aside?.open && this.resumeToken !== null) return void this.promote(aside)
    aside?.close()
    if (stops(reason)) {
      return this.end(reason)
    }
    this.dropped(reason, true)
  }

  /** Takes the session over on a connection kept aside; nothing shows a drop meanwhile. */
  private async promote(aside: Aside): Promise<void> {
    const gen = this.generation
    if (this.isStale(gen)) return aside.close()
    this.taking = true
    // Back on the connection it was on: nothing moved, so nothing is logged.
    this.movingFrom = aside.via.route.key
    const opened: Opened = {
      channel: aside.promote(this.acks.received),
      transport: aside.via.transport,
    }
    const untrackOpened = this.trackPending(() => {
      opened.channel.close()
      opened.transport.close()
    })
    let answer: Answer
    try {
      answer = await awaitWelcome(opened, PROMOTE_TIMEOUT_MS, this.stopController.signal)
    } finally {
      untrackOpened()
    }
    this.taking = false
    if (this.isStale(gen)) {
      opened.channel.close()
      opened.transport.close()
      return
    }
    if ('welcome' in answer) {
      return this.welcomed(opened, answer.welcome, answer.later, true, aside.via.route)
    }
    this.fallBack(answer.closing)
  }

  /**
   * Gives up the session the host kept once it would keep it no longer, unless a try that names
   * it is under way, whose welcome says.
   */
  private expireKept(): void {
    if (this.resumeToken === null || this.session || this.connecting) return
    if (Date.now() < this.keptUntil) return
    this.resumeToken = null
    this.lose(linkError('host_restarted', 'The connection to the host ended'))
    if (this.current.kind === 'reconnecting') this.setState({ ...this.current, kept: false })
  }

  /**
   * The session is gone: the requests that went on it fail, as do the downloads; the ones that
   * never went wait for the next.
   */
  private lose(error: LinkError): void {
    this.closeP2pOffers()
    this.acks.reset()
    for (const outgoing of [...this.outgoing]) {
      if (outgoing.id !== null) this.settle(outgoing).reject(error)
    }
    const downloads = [...this.downloads.values()]
    this.downloads.clear()
    this.syncKeepaliveWaiting()
    for (const { reject } of downloads) reject(error)
  }

  /** Forgets an answered or failed request, for its caller to hear. */
  private settle(outgoing: Outgoing): Pending {
    if (outgoing.deadline) clearTimeout(outgoing.deadline)
    outgoing.deadline = null
    this.outgoing.delete(outgoing)
    if (outgoing.id !== null) this.inFlight.delete(outgoing.id)
    this.syncKeepaliveWaiting()
    return outgoing.pending
  }

  private async post(session: Session, outgoing: Outgoing): Promise<void> {
    if (this.session !== session || !this.outgoing.has(outgoing)) return
    if (outgoing.posting === session) return
    const streamed = { files: false }
    outgoing.posting = session
    try {
      const params = hasBinary(outgoing.params, 0)
        ? await this.withUploads(session, outgoing, outgoing.params, 0, streamed)
        : outgoing.params
      // The connection went while uploading: the request goes again on the next one.
      if (this.session !== session || !this.outgoing.has(outgoing)) return
      const id = this.nextId++
      outgoing.id = id
      this.inFlight.set(id, outgoing)
      await session.channel.send({ type: 'request', id, method: outgoing.method, params })
    } catch (error) {
      if (!this.outgoing.has(outgoing)) return
      if (this.session !== session || error instanceof Cut) {
        // A streamed file starts over on the next connection, but only so often.
        if (!streamed.files || ++outgoing.cuts <= MAX_CUTS) return
        const cut = 'The connection dropped again while a file was uploading'
        return this.settle(outgoing).reject(linkError('host_restarted', cut))
      }
      this.settle(outgoing).reject(
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as LinkError)
          : linkError('internal', (error as Error).message),
      )
    } finally {
      if (outgoing.posting === session) outgoing.posting = null
    }
  }

  /**
   * A copy of `value` with each binary value and each streamed file sent ahead as an upload and
   * named in its place.
   */
  private async withUploads(
    session: Session,
    outgoing: Outgoing,
    value: unknown,
    depth: number,
    streamed: { files: boolean },
  ): Promise<unknown> {
    if (value instanceof UploadSource) {
      streamed.files = true
      return { $stream: await this.upload(session, outgoing, value) }
    }
    if (isBinary(value)) {
      return { $stream: await this.upload(session, outgoing, bytesOf(value)) }
    }
    if (typeof value !== 'object' || value === null || depth >= MAX_DEPTH) return value
    if (Array.isArray(value)) {
      const copy: unknown[] = []
      for (const item of value) {
        copy.push(await this.withUploads(session, outgoing, item, depth + 1, streamed))
      }
      return copy
    }
    const copy: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      copy[key] = await this.withUploads(session, outgoing, item, depth + 1, streamed)
    }
    return copy
  }

  /**
   * Sends bytes, or a file as it is read, as the next upload. It stops once the connection goes,
   * the caller gives the request up, which the host hears, or the host gives the upload up.
   */
  private async upload(
    session: Session,
    outgoing: Outgoing,
    from: Uint8Array | UploadSource,
  ): Promise<number> {
    if (this.session !== session) throw new Cut()
    if (!this.outgoing.has(outgoing)) throw aborted()
    const stream = this.nextUpload
    this.nextUpload += 2
    const { channel, transport } = session
    const source = from instanceof UploadSource ? from : UploadSource.of(from)
    source.progress?.(0)
    const reader = await source.open()
    this.uploading.set(stream, null)
    try {
      await channel.send({ type: 'stream.open', stream, size: source.size })
      let sent = 0
      while (sent < source.size) {
        const part = (await reader.read(Math.min(READ_BYTES, source.size - sent))).subarray(
          0,
          source.size - sent,
        )
        if (part.length === 0) {
          throw linkError('invalid_params', 'The file got shorter while it was uploading')
        }
        for (let offset = 0; offset < part.length; offset += BYTES_PER_FRAME) {
          this.uploadGoes(session, outgoing, stream)
          await channel.sendBytes(stream, part.subarray(offset, offset + BYTES_PER_FRAME))
          if (transport.buffered() > HIGH_WATER) await this.waitDrained(transport, LOW_WATER)
        }
        sent += part.length
        this.uploadGoes(session, outgoing, stream)
        source.progress?.(sent)
      }
      await channel.send({ type: 'stream.end', stream })
      return stream
    } finally {
      this.uploading.delete(stream)
      reader.close()
    }
  }

  /** Throws when an upload under way is to stop, telling the host when the caller gave it up. */
  private uploadGoes(session: Session, outgoing: Outgoing, stream: number): void {
    if (this.session !== session) throw new Cut()
    const refused = this.uploading.get(stream)
    if (refused) throw refused
    if (!this.outgoing.has(outgoing)) {
      this.send({ type: 'stream.cancel', stream })
      throw aborted()
    }
  }

  private waitDrained(transport: Transport, lowWater = 0): Promise<void> {
    const signal = this.stopController.signal
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const onStop = (): void => resolve()
      signal.addEventListener('abort', onStop, { once: true })
      transport.drained(lowWater).then(
        () => {
          signal.removeEventListener('abort', onStop)
          resolve()
        },
        (error) => {
          signal.removeEventListener('abort', onStop)
          reject(error)
        },
      )
    })
  }

  private receive(session: Session, value: unknown): void {
    if (this.session !== session || typeof value !== 'object' || value === null) return
    if (session.keepalive) {
      session.keepalive.heard()
      const own = keepaliveMessage(value)
      if (own === 'ping') void session.channel.send({ type: 'pong' } satisfies Pong).catch(() => {})
      if (own === 'pong' && session.pingedAt !== null) {
        // A ping far slower than before: another route may do better now.
        if (this.times.sample(session.route.key, Date.now() - session.pingedAt) && !this.stopped) {
          this.compares.slow()
        }
        session.pingedAt = null
      }
      if (own) return
    }
    const message = value as Record<string, unknown>
    if (message.type !== 'closing' && resumable(session)) this.acks.counted()
    if (isP2pMessage(message)) {
      const signal = parseP2p(message)
      if (signal) this.p2pOffers.get(signal.id)?.signal(signal)
      return
    }
    switch (message.type) {
      case 'response': {
        const outgoing = this.takeOutgoing(message.id)
        if (!outgoing) return
        // Registered now, before the bytes that follow the result on the channel.
        const done = this.withDownloads(message.result, 0, outgoing.streams)
        if (outgoing.aborted) {
          for (const stream of outgoing.streams) this.cancelDownload(stream)
          done.catch(() => {})
          return
        }
        void done.then(
          (result) => outgoing.pending.resolve(result),
          (error: LinkError) => outgoing.pending.reject(error),
        )
        return
      }
      case 'error': {
        const pending = this.takeOutgoing(message.id)?.pending
        if (!pending) return
        const error = message.error as Partial<PortError> | undefined
        pending.reject(
          typeof error?.code === 'string' && typeof error.message === 'string'
            ? linkError(error.code, error.message, error.data)
            : linkError('internal', 'The host sent a malformed error'),
        )
        return
      }
      case 'event': {
        const event = message.event as { type?: unknown } | undefined
        if (typeof event?.type !== 'string') return
        if (isHostAdminEvent(event)) return emit(this.adminListeners, event)
        if (event.type.startsWith('device.') || event.type.startsWith('devices.')) {
          return emit(this.deviceListeners, event)
        }
        if (event.type.startsWith('remoteDesktop.')) {
          return emit(this.remoteDesktopListeners, event)
        }
        const terminal = event.type.startsWith('terminal.')
        return emit(terminal ? this.terminalListeners : this.hostListeners, event)
      }
      case 'stream.end': {
        const stream = message.stream as number
        const download = this.downloads.get(stream)
        if (!download) return
        this.downloads.delete(stream)
        this.syncKeepaliveWaiting()
        download.resolve(joined(download.chunks, download.size))
        return
      }
      case 'stream.cancel': {
        const stream = message.stream as number
        const error = message.error as Partial<PortError> | undefined
        const reason = (otherwise: string) =>
          linkError(
            typeof error?.code === 'string' ? error.code : 'internal',
            typeof error?.message === 'string' ? error.message : otherwise,
          )
        // An upload the host gave up, as one its disk has no room for: it stops being sent.
        if (this.uploading.has(stream)) {
          this.uploading.set(stream, reason('The host gave up an upload'))
          return
        }
        const download = this.downloads.get(stream)
        if (!download) return
        this.downloads.delete(stream)
        this.syncKeepaliveWaiting()
        download.reject(reason('The host gave up a download'))
        return
      }
      case 'closing': {
        session.closing = parseClosing(message)?.reason ?? session.closing
        return
      }
    }
    for (const listener of this.messageListeners) {
      try {
        listener(message)
      } catch (error) {
        console.error('A channel message listener failed', error)
      }
    }
  }

  private receiveBytes(session: Session, stream: number, data: Uint8Array): void {
    if (this.session !== session) return
    session.keepalive?.heard()
    if (resumable(session)) this.acks.counted(data.length)
    const download = this.downloads.get(stream)
    if (!download) return
    download.chunks.push(data.slice())
    download.size += data.length
  }

  private takeOutgoing(id: unknown): Outgoing | null {
    if (typeof id !== 'number') return null
    const outgoing = this.inFlight.get(id)
    if (!outgoing) return null
    this.settle(outgoing)
    return outgoing
  }

  /**
   * `value` with each stream it names replaced by that stream's bytes, once they all came; the
   * streams' ids go into `streams`.
   */
  private withDownloads(value: unknown, depth: number, streams: number[]): Promise<unknown> {
    if (typeof value !== 'object' || value === null || depth >= MAX_DEPTH) {
      return Promise.resolve(value)
    }
    if (isStreamRef(value)) {
      streams.push(value.$stream)
      return new Promise((resolve, reject) => {
        this.downloads.set(value.$stream, { chunks: [], size: 0, resolve, reject })
        this.syncKeepaliveWaiting()
      })
    }
    const entries = Array.isArray(value)
      ? value.map((item, i) => [i, item] as const)
      : Object.entries(value)
    const resolved = entries.map(([key, item]) =>
      this.withDownloads(item, depth + 1, streams).then((done) => [key, done] as const),
    )
    return Promise.all(resolved).then((done) => {
      if (Array.isArray(value)) return done.map(([, item]) => item)
      return Object.fromEntries(done)
    })
  }
}

/** Whether the host keeps this session through a drop and hears acknowledgements. */
function resumable(session: Session): boolean {
  return session.welcome.protocol >= RESUME_VERSION
}

/** Whether a request brings bytes or a streamed file, which go ahead of it as uploads. */
function hasBinary(value: unknown, depth: number): boolean {
  if (value instanceof UploadSource || isBinary(value)) return true
  if (typeof value !== 'object' || value === null || depth >= MAX_DEPTH) return false
  if (Array.isArray(value)) {
    for (const item of value) if (hasBinary(item, depth + 1)) return true
    return false
  }
  for (const item of Object.values(value)) if (hasBinary(item, depth + 1)) return true
  return false
}

function emit<T>(listeners: ReadonlySet<(event: T) => void>, event: T): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch (error) {
      console.error('A host event listener failed', error)
    }
  }
}

/** A stream named in a result: `$stream`, with its size or alone. */
function isStreamRef(value: object): value is { $stream: number; size?: number } {
  const keys = Object.keys(value)
  const { $stream, size } = value as Record<string, unknown>
  return (
    typeof $stream === 'number' &&
    keys.every((key) => key === '$stream' || key === 'size') &&
    (size === undefined || typeof size === 'number')
  )
}

function joined(chunks: Uint8Array[], size: number): ArrayBuffer {
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out.buffer
}
