// The phone's way to its computer: Kettu's own device side (pairing, the encrypted channel and the
// host link) over WebSockets to the computer's direct port, on the local network or Tailscale, and
// through Huli Cloud's relay (relay.ts) when no direct address answers.

import { AppState } from 'react-native'
import * as Application from 'expo-application'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import { generateKeyPair, importKeyPair, type KeyPair } from '@shared/remote/noise'
import { hello, HostLink, type LinkRoute } from '@shared/remote/link'
import { addressKind } from '@shared/remote/link-log'
import { pair, type Paired, type PairProgress } from '@shared/remote/pair'
import {
  pairWithAccountHost,
  type AccountPairFailure,
  type AccountPairing,
  type AccountPairProgress,
} from '@shared/remote/pair-account'
import { decodePairing, parsePairingLink, type PairingPayload } from '@shared/remote/pairing'
import { BACKGROUND_PACE_MS, type DirectAddress } from '@shared/remote/protocol'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import type { Transport } from '@shared/remote/transport'
import { webSocketTransport } from '@shared/remote/websocket-transport'
import { pairedHost } from './hostRecord'
import { LinkLog } from './linkLog'
import { afterGrace, dialRelayTo, RelayUnavailable, testRelay, type RelayTest } from './relay'
import { classifySocketError, RouteDiagnostics, type RouteAttempt } from './routeDiag'
import {
  computerIdOf,
  fromBase64,
  fromBase64Url,
  loadDeviceKey,
  saveDeviceKey,
  toBase64,
  type RoutePick,
  type SavedHost,
} from './store'
import { DEVICE, DEVICE_NAME, SYSTEM_VERSION } from './system/device'
import { sendDeadline } from './requestPolicy'

/** This build's version, which the release run gives the phone and the desktop alike. */
export const APP_VERSION =
  Constants.expoConfig?.version || Application.nativeApplicationVersion || '0.1.0'

const CLIENT = {
  kind: 'ios',
  version: APP_VERSION,
  platform: SYSTEM_VERSION,
}

/** This phone's key, made on first use and kept in the Keychain. */
export async function deviceKey(): Promise<KeyPair> {
  const saved = await loadDeviceKey()
  if (saved) return importKeyPair(saved)
  const key = await generateKeyPair()
  const raw = (key.privateKey as { x25519?: Uint8Array }).x25519
  if (!raw) throw new Error('The device key cannot be kept')
  await saveDeviceKey(raw)
  return key
}

/** A pairing code as the computer shows it: the app's link, a browser's link or the bare code. */
export function parseScanned(text: string): PairingPayload | null {
  const trimmed = text.trim()
  const app = parsePairingLink(trimmed)
  if (app) return app
  const at = trimmed.indexOf('#')
  if (at >= 0 && trimmed.slice(0, at).endsWith('/pair')) return decodePairing(trimmed.slice(at + 1))
  return decodePairing(trimmed)
}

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

// HostLink does not say which route it is on, so each open socket notes when it last heard the
// computer; the link's own connection is the one heard from most recently. A link to a computer
// other than the active one (fleet.ts) keeps its sockets in a map of its own, so they never pass
// for the active link's route nor keep its relay from dialing. The relay's socket is noted with no
// address, so a link on it says so instead of passing for none.
type Heard = Map<Transport, { address: DirectAddress | null; at: number }>
const heard: Heard = new Map()

function tracked(address: DirectAddress | null, transport: Transport, into: Heard): Transport {
  const entry = { address, at: 0 }
  into.set(transport, entry)
  transport.onClose(() => into.delete(transport))
  return {
    ...transport,
    onMessage: (listener) =>
      transport.onMessage((message) => {
        entry.at = Date.now()
        listener(message)
      }),
  }
}

/** Each computer's last try per route, which the 连接诊断 view shows. */
export const routeDiagnostics = new RouteDiagnostics()

/** Notes how a try of a route went. */
type NoteAttempt = (attempt: RouteAttempt) => void

/** Whether a direct connection is open now, which the relay then leaves alone. */
function directOpen(into: Heard): boolean {
  for (const entry of into.values()) if (entry.address) return true
  return false
}

/**
 * The relay as a route: dialed a moment after the direct addresses, unless one of them is open by
 * then; at once for a computer the phone has no usable address of.
 */
function relayRoute(
  relay: HostRelay,
  addresses: DirectAddress[],
  into: Heard,
  only = false,
  note?: NoteAttempt,
): LinkRoute {
  return {
    key: 'relay',
    relay: true,
    dial: afterGrace(
      (signal) => dialRelayTo(relay, signal, note).then((t) => tracked(null, t, into)),
      {
        now: only || usableAddresses(addresses).length === 0,
        // Picked as the only way, the relay is dialed even beside a direct connection, to move off it.
        direct: () => !only && directOpen(into),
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
): Promise<Transport> {
  if (!relay) return dialFirst(addresses, undefined, into, note)
  const viaRelay = relayRoute(relay, addresses, into, false, note).dial
  return new Promise((resolve, reject) => {
    let left = 2
    let won = false
    const fail = (error: unknown) => {
      if (--left === 0 && !won) reject(error)
    }
    for (const dial of [() => dialFirst(addresses, undefined, into, note), viaRelay]) {
      dial().then((transport) => {
        if (won) return transport.close()
        won = true
        resolve(transport)
      }, fail)
    }
  })
}

/** The route a link is on: one of the computer's addresses, or the relay. */
export type CurrentRoute = { kind: 'direct'; address: DirectAddress } | { kind: 'relay' }

/** The route the computer was last heard on, among the connections still open. */
export function currentRoute(): CurrentRoute | null {
  let best: { address: DirectAddress | null; at: number } | null = null
  for (const entry of heard.values()) {
    if (entry.at > 0 && (!best || entry.at > best.at)) best = entry
  }
  if (!best) return null
  return best.address ? { kind: 'direct', address: best.address } : { kind: 'relay' }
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
function openSocket(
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
  const timer = setTimeout(() => {
    ended ??= 'timeout'
    socket.close()
  }, timeoutMs)
  const abort = () => {
    ended ??= 'aborted'
    socket.close()
  }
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
  return webSocketTransport(socket)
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
): Promise<Transport> {
  const list = usableAddresses(addresses)
  if (list.length === 0) return Promise.reject(new Error('The computer named no address'))
  return new Promise((resolve, reject) => {
    let left = list.length
    let won = false
    for (const address of list) {
      openSocket(address, timeoutMs, into, undefined, note).then(
        (transport) => {
          if (won) return transport.close()
          won = true
          resolve(transport)
        },
        () => {
          left -= 1
          if (left === 0 && !won) reject(new Error('No address of the computer answered'))
        },
      )
    }
  })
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

export async function pairWith(
  payload: PairingPayload,
  progress: (state: PairProgress) => void,
  /** Each route's try as it ends, for the pairing screen's list of routes. */
  note?: (attempt: RouteAttempt) => void,
): Promise<{ paired: Paired; host: SavedHost; key: KeyPair } | null> {
  const key = await deviceKey()
  const paired = await pair(
    {
      dial: () => dialAny(payload.addresses, payload.relay, heard, note),
      payload,
      key,
      client: CLIENT,
      device: { name: DEVICE_NAME, model: Device.modelName ?? DEVICE },
    },
    progress,
  )
  if (!paired) return null
  const hostKey = toBase64(payload.hostKey)
  return {
    paired,
    key,
    host: pairedHost({
      id: computerIdOf(hostKey),
      hostKey,
      welcome: paired.welcome,
      addresses: payload.addresses,
      ...(payload.relay ? { relay: payload.relay } : {}),
      now: Date.now(),
    }),
  }
}

/** Why the relay did not join a computer, as a pairing request with it says. */
function relayFailure(error: unknown): AccountPairFailure | null {
  if (!(error instanceof RelayUnavailable)) return null
  switch (error.reason) {
    case 'offline':
      return 'host_offline'
    case 'forbidden':
    case 'signed_out':
      return 'wrong_account'
    default:
      return 'unreachable'
  }
}

/**
 * Asks a computer of the phone's Huli Cloud account to add it, through the relay alone, to the key
 * the account lists for it; the computer's owner allows it there and the phone's user compares the
 * code. Saved like a computer paired by its code once it welcomes the phone.
 */
export async function pairWithAccount(
  computer: { id: string; key: string },
  progress: (state: AccountPairProgress) => void,
): Promise<{
  pairing: AccountPairing
  finished: Promise<{ paired: Paired; host: SavedHost; key: KeyPair } | null>
}> {
  const key = await deviceKey()
  const hostKey = fromBase64Url(computer.key)
  const listed: HostRelay = { id: computer.id, urls: [RELAY_URL] }
  const pairing = pairWithAccountHost(
    {
      dial: () => dialRelayTo(listed),
      hostKey,
      key,
      client: CLIENT,
      device: { name: DEVICE_NAME, model: Device.modelName ?? DEVICE },
      dialFailure: relayFailure,
    },
    progress,
  )
  const finished = pairing.result.then((paired) => {
    if (!paired) return null
    const saved = toBase64(hostKey)
    const host = pairedHost({
      id: computerIdOf(saved),
      hostKey: saved,
      welcome: paired.welcome,
      addresses: [],
      relay: listed,
      now: Date.now(),
    })
    return { paired, host, key }
  })
  return { pairing, finished }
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

/**
 * The kept link to the computer, which reconnects by itself while the app is in front. `current`
 * reads the computer as saved now, so a try takes the addresses its last welcome named. A link
 * that is not the active computer's (`side`) keeps its sockets out of `currentAddress`.
 */
export function linkTo(
  host: SavedHost,
  key: KeyPair,
  adopt?: Paired,
  current: () => SavedHost = () => host,
  side = false,
): HostLink {
  const into: Heard = side ? new Map() : heard
  // What the link did, which the computer hears once connected (linkLog.ts).
  const log = new LinkLog()
  // Each route's tries, for the 连接诊断 view; a failure for a new reason goes in the log too.
  const note: NoteAttempt = (attempt) => {
    const words = routeDiagnostics.record(host.id, attempt)
    if (words) log.note({ type: 'route', route: attempt.kind, words })
  }
  // The ways the user picked, read at each try, so a new pick holds from the next one on.
  const routes = (): LinkRoute[] => {
    const saved = current()
    const pick = pickedRoute(saved)
    const direct: LinkRoute[] =
      pick === 'relay'
        ? []
        : triedAddresses(saved).map((address) => ({
            key: routeKey(address),
            relay: false,
            dial: (signal?: AbortSignal) => openSocket(address, undefined, into, signal, note),
          }))
    if (pick === 'direct') return direct
    if (!saved.relay) {
      note({ key: 'relay', kind: 'relay', at: Date.now(), ms: 0, ok: false, failure: 'none_known' })
      return direct
    }
    return [...direct, relayRoute(saved.relay, saved.addresses, into, pick === 'relay', note)]
  }
  const link = new HostLink({
    dial: () => dialAny(current().addresses, current().relay, into),
    routes,
    hostKey: fromBase64(host.hostKey),
    key,
    hello: hello(CLIENT),
    ...(adopt ? { adopt } : {}),
    visible: () => AppState.currentState === 'active',
    sendDeadline,
    onEvent: (event) => {
      if (event.type === 'up') routeDiagnostics.reached(host.id)
      log.note(event)
    },
  })
  log.attach(link)
  return link
}

/**
 * Tells the computer whether the app is in front, as the web client does with its page's
 * visibility: in the background the computer sends patches a batch a second, counts the phone as
 * away (so its notices and Live Activity pushes go out) and keeps its session longer for a resume.
 * Inactive (Control Center, Face ID, the app switcher) still counts as in front.
 */
export function followAppPace(link: HostLink): () => void {
  const pace = (status: string | null | undefined) =>
    link.setPace(status === 'background' ? BACKGROUND_PACE_MS : 0)
  pace(AppState.currentState)
  const subscription = AppState.addEventListener('change', pace)
  return () => subscription.remove()
}

/**
 * Dials a computer's relay once, by its name and at its address each alone, for the 连接诊断
 * view's 测试中转; null for a computer that never named one.
 */
export function testRelayOf(host: SavedHost): Promise<RelayTest> | null {
  return host.relay ? testRelay(host.relay) : null
}
