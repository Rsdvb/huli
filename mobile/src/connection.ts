// The phone's way to its computer: Kettu's own device side (pairing, the encrypted channel and the
// host link) over WebSockets to the computer's direct port, on the local network or Tailscale, and
// through Huli Cloud's relay (relay.ts) when no direct address answers.

import { AppState, Platform } from 'react-native'
import * as Application from 'expo-application'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import { generateKeyPair, importKeyPair, type KeyPair } from '@shared/remote/noise'
import { hello, HostLink } from '@shared/remote/link'
import { REGIONS_CHANNEL_FEATURE } from '@shared/remote/relay-regions'
import { receiveRegions } from './relay'
import { pair, type Paired, type PairProgress } from '@shared/remote/pair'
import {
  pairWithAccountHost,
  type AccountPairFailure,
  type AccountPairing,
  type AccountPairProgress,
} from '@shared/remote/pair-account'
import { decodePairing, parsePairingLink, type PairingPayload } from '@shared/remote/pairing'
import { BACKGROUND_PACE_MS } from '@shared/remote/protocol'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import { connectionRoutes, dialAccount, dialPair, routeDiagnostics } from './connectionRoutes'
export {
  currentAddress,
  currentRoute,
  pickedRoute,
  probe,
  routeDiagnostics,
  routeKind,
  triedAddresses,
  usableAddresses,
  type CurrentRoute,
  type RouteKind,
} from './connectionRoutes'
import { pairedHost } from './hostRecord'
import { LinkLog } from './linkLog'
import { RelayUnavailable, testRelay, type RelayTest } from './relay'
import type { RouteAttempt } from './routeDiag'
import {
  computerIdOf,
  fromBase64,
  fromBase64Url,
  InvalidPairing,
  loadDeviceKey,
  saveDeviceKey,
  toBase64,
  type SavedHost,
} from './store'
import { DEVICE, DEVICE_NAME, SYSTEM_VERSION } from './system/device'
import { sendDeadline } from './requestPolicy'

/** This build's version, which the release run gives the phone and the desktop alike. */
export const APP_VERSION =
  Constants.expoConfig?.version || Application.nativeApplicationVersion || '0.1.0'

const CLIENT = {
  kind: Platform.OS === 'android' ? 'android' : 'ios',
  version: APP_VERSION,
  platform: SYSTEM_VERSION,
}

/** This phone's key, made on first use and kept in the Keychain. */
export async function deviceKey(allowCreate = true): Promise<KeyPair> {
  const saved = await loadDeviceKey()
  if (saved) return importKeyPair(saved)
  if (!allowCreate) throw new InvalidPairing()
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

export async function pairWith(
  payload: PairingPayload,
  progress: (state: PairProgress) => void,
  /** Each route's try as it ends, for the pairing screen's list of routes. */
  note?: (attempt: RouteAttempt) => void,
): Promise<{ paired: Paired; host: SavedHost; key: KeyPair } | null> {
  const key = await deviceKey()
  const paired = await pair(
    {
      dial: () => dialPair(payload.addresses, payload.relay, note),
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
      dial: () => dialAccount(listed),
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
  // What the link did, which the computer hears once connected (linkLog.ts).
  const log = new LinkLog()
  // Each route's tries, for the 连接诊断 view; a failure for a new reason goes in the log too.
  const note = (attempt: RouteAttempt) => {
    const words = routeDiagnostics.record(host.id, attempt)
    if (words) log.note({ type: 'route', route: attempt.kind, words })
  }
  const greeting = hello(CLIENT)
  const link = new HostLink({
    ...connectionRoutes(current, note, side, adopt),
    hostKey: fromBase64(host.hostKey),
    key,
    hello: { ...greeting, features: [...(greeting.features ?? []), REGIONS_CHANNEL_FEATURE] },
    visible: () => AppState.currentState === 'active',
    sendDeadline,
    onEvent: (event) => {
      if (event.type === 'up') routeDiagnostics.reached(host.id)
      log.note(event)
    },
  })
  link.onMessage((message) => {
    if (message.type === 'relay.regions') receiveRegions(message)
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
  return host.relay ? testRelay(host.relay, host.relayRegion) : null
}
