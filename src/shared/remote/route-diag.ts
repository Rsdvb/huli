// Huli: each way to a computer and how its last try went, shared by the phone's 连接诊断 view,
// the desktop's (Settings › 远程与电脑 › a computer › 连接诊断) and Add computer's live list of
// routes. A route is a direct address (the local network, Tailscale, another) or the relay; a try
// ends with one cause from a short list, which each client words itself. Nothing here holds a
// pairing secret, a key or a token: a route is named by its address or the relay's host alone.

import { addressKind, type RouteKind } from './link-log'
import type { RelayRefusal } from './relay'

/** Why a route did not get through. */
export type RouteFailure =
  /** The computer never named a relay (a phone), or its pairing link offers none. */
  | 'none_known'
  /** Not signed in to Kite Cloud, so there is no token the relay takes. */
  | 'signed_out'
  /** Signed in, but no relay token came: Kite Cloud did not answer. */
  | 'no_token'
  /** The target offers the relay, but this computer has Kite Cloud off and no own relay. */
  | 'unavailable'
  | 'dns'
  | 'tls'
  /** The server answered the upgrade with an HTTP status (`status`), such as 403. */
  | 'http'
  /** The relay refused this account: not the computer's, or its sign-in is not valid. */
  | 'forbidden'
  /** The relay answered, but the computer is not signed in to it now. */
  | 'offline'
  /** The relay refused for another reason (`reason`), such as too many connections. */
  | 'refused'
  /** Something answered at the address and ended the handshake: the code is used up or wrong. */
  | 'handshake'
  /** Something answered at the address that is not the computer, as another program on the port. */
  | 'not_host'
  | 'timeout'
  | 'conn_refused'
  | 'network'
  /** The socket closed before it opened, with nothing said. */
  | 'unreachable'
  | 'error'

export const ROUTE_FAILURES: readonly RouteFailure[] = [
  'none_known',
  'signed_out',
  'no_token',
  'unavailable',
  'dns',
  'tls',
  'http',
  'forbidden',
  'offline',
  'refused',
  'handshake',
  'not_host',
  'timeout',
  'conn_refused',
  'network',
  'unreachable',
  'error',
]

/** How one way into a route ended: the relay by its name or at its address, or a direct address. */
export interface EntryOutcome {
  entry: 'name' | 'address' | 'direct'
  ok: boolean
  failure?: RouteFailure
  status?: number
  reason?: RelayRefusal
  /** What the system said, shown on the device alone, never sent. */
  detail?: string
}

/** How a try of one route ended. */
export interface RouteAttempt {
  /** The route's key: `host:port`, or `relay`. */
  key: string
  kind: RouteKind
  at: number
  ms: number
  ok: boolean
  failure?: RouteFailure
  status?: number
  reason?: RelayRefusal
  detail?: string
  /** The relay's ways in, by name and at its address. */
  entries?: EntryOutcome[]
  /** Where the route goes, as shown: `192.168.1.5:4567`, or the relay's host. */
  label?: string
}

/** A route of a try still under way, as Add computer lists them live. */
export interface RouteTry {
  key: string
  kind: RouteKind
  /** Where it goes: `192.168.1.5:4567`, or the relay's host once known, else empty. */
  label: string
  /** The owner's own relay rather than Kite Cloud's. */
  own?: true
  state: 'trying' | 'ok' | 'failed'
  failure?: RouteFailure
  /** How long it took to succeed or fail. */
  ms?: number
}

/** The most routes one report carries, and the longest label. */
export const MAX_ROUTES = 24
const MAX_LABEL = 200

/** The key of a direct address's route. */
export function routeKeyOf(address: { host: string; port: number }): string {
  const host = address.host.includes(':') ? `[${address.host}]` : address.host
  return `${host}:${address.port}`
}

/** A route to a direct address, still trying. */
export function directRouteTry(address: { host: string; port: number }): RouteTry {
  return {
    key: routeKeyOf(address),
    kind: addressKind(address.host),
    label: routeKeyOf(address),
    state: 'trying',
  }
}

/** The relay's host as shown, from its origin; empty for none. */
export function relayLabel(origin: string | null | undefined): string {
  if (!origin) return ''
  try {
    return new URL(origin).host
  } catch {
    return ''
  }
}

/** A socket's failure, as iOS words it in the close reason, sorted into a few causes. */
export function classifySocketError(message: string | null | undefined): {
  failure: RouteFailure
  status?: number
} {
  const text = (message ?? '').trim()
  if (!text) return { failure: 'unreachable' }
  const code = /response code(?: from server)?:?\s*(\d{3})/i.exec(text)
  if (code) {
    const status = Number(code[1])
    return { failure: 'http', status }
  }
  if (
    /hostname could not be found|cannot find host|nodename nor servname|unknown host|no address associated|NSURLErrorDomain error -1003|kCFErrorDomainCFNetwork error [12]\b|\bdns\b/i.test(
      text,
    )
  ) {
    return { failure: 'dns' }
  }
  if (
    /ssl|tls|certificate|secure connection|trust|OSStatus error -98\d\d|errSSL|-1200\b|-1202\b|-9807|-9813/i.test(
      text,
    )
  ) {
    return { failure: 'tls' }
  }
  if (/timed out|timeout|-1001\b|error 60\b/i.test(text)) return { failure: 'timeout' }
  if (/connection refused|could not connect|error 61\b|-1004\b/i.test(text)) {
    return { failure: 'conn_refused' }
  }
  if (
    /offline|network is down|no route to host|not connected to the internet|connection was lost|network is unreachable|-1009\b|-1005\b|error 50\b|error 51\b|error 65\b/i.test(
      text,
    )
  ) {
    return { failure: 'network' }
  }
  return { failure: 'error' }
}

/** A Node.js socket's error by its code, for the desktop's routes. */
export function classifyNetError(error: unknown): RouteFailure {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : ''
  switch (code) {
    case 'ECONNREFUSED':
      return 'conn_refused'
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return 'timeout'
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'ENETDOWN':
    case 'EHOSTDOWN':
    case 'EADDRNOTAVAIL':
      return 'network'
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EAI_FAIL':
      return 'dns'
    case 'ECONNRESET':
    case 'EPIPE':
      return 'unreachable'
  }
  if (/^(CERT_|ERR_TLS|ERR_SSL|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO)/.test(code)) return 'tls'
  const message = error instanceof Error ? error.message : ''
  return message ? classifySocketError(message).failure : 'error'
}

/** What the relay answered for a host, as a route's failure. */
export function relayProblemFailure(
  problem: 'host_offline' | 'unreachable' | 'wrong_account' | 'signed_out',
): RouteFailure {
  switch (problem) {
    case 'host_offline':
      return 'offline'
    case 'wrong_account':
      return 'forbidden'
    case 'signed_out':
      return 'signed_out'
    case 'unreachable':
      return 'unreachable'
  }
}

/** A failure in the link log's words, English and with no address. */
export function failureWords(failure: RouteFailure, status?: number, reason?: string): string {
  switch (failure) {
    case 'none_known':
      return 'none known'
    case 'signed_out':
      return 'not signed in to Kite Cloud'
    case 'no_token':
      return 'no relay token (Kite Cloud unreachable)'
    case 'unavailable':
      return 'relay off here'
    case 'dns':
      return 'DNS failed'
    case 'tls':
      return 'TLS failed'
    case 'http':
      return `refused ${status ?? '?'}`
    case 'forbidden':
      return 'refused 403 (account)'
    case 'offline':
      return 'computer not on the relay'
    case 'refused':
      return `refused (${reason ?? 'other'})`
    case 'handshake':
      return 'connected, then dropped (proxy, or device or code refused)'
    case 'not_host':
      return 'answered, not the computer'
    case 'timeout':
      return 'timeout'
    case 'conn_refused':
      return 'connection refused'
    case 'network':
      return 'network down'
    case 'unreachable':
      return 'unreachable'
    case 'error':
      return 'failed'
  }
}

/** The worst of several ways' failures, the one that best says what to fix. */
const FAILURE_ORDER: RouteFailure[] = [
  'forbidden',
  'http',
  'tls',
  'dns',
  'conn_refused',
  'network',
  'timeout',
  'unreachable',
  'error',
]

/**
 * A relay try's end as one attempt: the relay's own verdict when it answered (forbidden, offline,
 * refused), else the ways' failures, each named, as a TLS failure at the address beside a DNS
 * failure by name.
 */
export function relayAttempt(
  result:
    | { kind: 'joined' }
    | { kind: 'offline' | 'forbidden' | 'unreachable' | 'aborted' }
    | { kind: 'refused'; reason: RelayRefusal },
  entries: EntryOutcome[],
  at: number,
  ms: number,
): RouteAttempt {
  const base = { key: 'relay', kind: 'relay' as const, at, ms, entries }
  if (result.kind === 'joined') return { ...base, ok: true }
  if (result.kind === 'forbidden') return { ...base, ok: false, failure: 'forbidden' }
  if (result.kind === 'offline') return { ...base, ok: false, failure: 'offline' }
  if (result.kind === 'refused') {
    return { ...base, ok: false, failure: 'refused', reason: result.reason }
  }
  const failed = entries.filter((entry) => !entry.ok && entry.failure)
  const worst = FAILURE_ORDER.find((failure) => failed.some((entry) => entry.failure === failure))
  const pick = failed.find((entry) => entry.failure === worst)
  return {
    ...base,
    ok: false,
    failure: worst ?? (result.kind === 'aborted' ? 'error' : 'unreachable'),
    ...(pick?.status !== undefined ? { status: pick.status } : {}),
    ...(pick?.detail ? { detail: pick.detail } : {}),
  }
}

/** An attempt in the link log's words: `DNS failed (name), timeout (address)`. */
export function attemptWords(attempt: RouteAttempt): string {
  if (attempt.ok) return 'ok'
  const ways = (attempt.entries ?? []).filter((entry) => !entry.ok && entry.failure)
  if (ways.length > 1 && (attempt.failure === undefined || isWayFailure(attempt.failure))) {
    const words = ways.map(
      (entry) => `${failureWords(entry.failure!, entry.status, entry.reason)} (${entry.entry})`,
    )
    // The same cause each way is said once.
    const same = ways.every((entry) => entry.failure === ways[0]!.failure)
    return same
      ? failureWords(ways[0]!.failure!, ways[0]!.status, ways[0]!.reason)
      : words.join(', ')
  }
  return failureWords(attempt.failure ?? 'error', attempt.status, attempt.reason)
}

function isWayFailure(failure: RouteFailure): boolean {
  return FAILURE_ORDER.includes(failure)
}

export interface HostDiagnostics {
  /** The last try of each route, by its key. */
  attempts: ReadonlyMap<string, RouteAttempt>
}

const EMPTY: HostDiagnostics = { attempts: new Map() }

/** Failures that stay until the user does something, in their log words. */
const STANDING = new Set([failureWords('none_known'), failureWords('signed_out')])

/**
 * Each computer's last try per route, for the 连接诊断 views, and which failures the link log has
 * said since the computer was last reached, so each is said once a disconnection.
 */
export class RouteDiagnostics {
  private readonly hosts = new Map<string, HostDiagnostics>()
  private readonly said = new Map<string, Map<string, string>>()
  private readonly listeners = new Set<() => void>()

  /** Notes a try; returns the words to log when it failed for a reason not said yet. */
  record(hostId: string, attempt: RouteAttempt): string | null {
    const was = this.hosts.get(hostId) ?? EMPTY
    // No relay known is noted at each try's routes; it changes nothing until it changes.
    const before = was.attempts.get(attempt.key)
    if (attempt.failure === 'none_known' && before?.failure === 'none_known') return null
    const attempts = new Map(was.attempts)
    attempts.set(attempt.key, attempt)
    this.hosts.set(hostId, { attempts })
    for (const listener of this.listeners) listener()
    const said = this.said.get(hostId) ?? new Map<string, string>()
    this.said.set(hostId, said)
    if (attempt.ok) {
      said.delete(attempt.key)
      return null
    }
    const words = attemptWords(attempt)
    if (said.get(attempt.key) === words) return null
    said.set(attempt.key, words)
    return words
  }

  /**
   * The computer was reached: the next disconnection says its failures again, but for what holds
   * until the user acts (no relay known, not signed in), which is said once.
   */
  reached(hostId: string): void {
    const said = this.said.get(hostId)
    if (!said) return
    for (const [key, words] of said) if (!STANDING.has(words)) said.delete(key)
  }

  get(hostId: string): HostDiagnostics {
    return this.hosts.get(hostId) ?? EMPTY
  }

  forget(hostId: string): void {
    this.hosts.delete(hostId)
    this.said.delete(hostId)
    for (const listener of this.listeners) listener()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

/** A try of a route as its attempt, once it settled. */
export function attemptOf(route: RouteTry, at: number): RouteAttempt {
  return {
    key: route.key,
    kind: route.kind,
    at,
    ms: route.ms ?? 0,
    ok: route.state === 'ok',
    ...(route.failure ? { failure: route.failure } : {}),
    ...(route.label ? { label: route.label } : {}),
  }
}

const ROUTE_KINDS: readonly string[] = ['lan', 'tailscale', 'direct', 'relay', 'ssh']
const TRY_STATES: readonly string[] = ['trying', 'ok', 'failed']
const PRINTABLE = /^[\x20-\x7e]*$/

/** Routes from another process or a host, or null when any is not one. */
export function parseRouteTries(value: unknown): RouteTry[] | null {
  if (!Array.isArray(value) || value.length > MAX_ROUTES) return null
  const out: RouteTry[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null
    const { key, kind, label, own, state, failure, ms } = item as Record<string, unknown>
    if (typeof key !== 'string' || key.length === 0 || key.length > MAX_LABEL) return null
    if (typeof kind !== 'string' || !ROUTE_KINDS.includes(kind)) return null
    if (typeof label !== 'string' || label.length > MAX_LABEL || !PRINTABLE.test(label)) {
      return null
    }
    if (!PRINTABLE.test(key)) return null
    if (typeof state !== 'string' || !TRY_STATES.includes(state)) return null
    if (failure !== undefined && !ROUTE_FAILURES.includes(failure as RouteFailure)) return null
    if (ms !== undefined && (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)) return null
    if (own !== undefined && own !== true) return null
    out.push({
      key,
      kind: kind as RouteKind,
      label,
      state: state as RouteTry['state'],
      ...(own ? { own: true as const } : {}),
      ...(failure !== undefined ? { failure: failure as RouteFailure } : {}),
      ...(ms !== undefined ? { ms: Math.round(ms) } : {}),
    })
  }
  return out
}

/** What a 复制诊断信息 button copies: the app, the outcome and each route, never a secret. */
export interface DiagnosticsInput {
  /** What was done: `add computer`, `connect <name>`, `test routes <name>`. */
  action: string
  app: { version: string; platform: string }
  /** The outcome in words, such as `failed (unreachable)` or `connected`. */
  outcome: string
  routes: readonly (RouteTry | RouteAttempt)[]
  /** Facts that say why a route was not tried: `signed in: no`, `relay: off`. */
  facts?: readonly string[]
  now?: number
}

function routeState(route: RouteTry | RouteAttempt): { state: string; failure?: RouteFailure } {
  if ('state' in route)
    return { state: route.state, ...(route.failure ? { failure: route.failure } : {}) }
  return { state: route.ok ? 'ok' : 'failed', ...(route.failure ? { failure: route.failure } : {}) }
}

/**
 * The diagnostics as plain text to paste into a chat. It takes only routes' kinds, addresses and
 * causes, so no pairing link, secret, key or token can reach it; labels are cut to printable ASCII.
 */
export function diagnosticsText(input: DiagnosticsInput): string {
  const clean = (text: string): string => text.replace(/[^\x20-\x7e]/g, '?').slice(0, MAX_LABEL)
  const lines = [
    `Kite ${clean(input.app.version)} (${clean(input.app.platform)})`,
    `${clean(input.action)}: ${clean(input.outcome)}`,
    `at ${new Date(input.now ?? Date.now()).toISOString()}`,
  ]
  for (const fact of input.facts ?? []) lines.push(clean(fact))
  if (input.routes.length === 0) lines.push('routes: none')
  for (const route of input.routes.slice(0, MAX_ROUTES)) {
    const { state, failure } = routeState(route)
    const label = route.label ? ` ${clean(route.label)}` : ''
    const own = 'own' in route && route.own ? ' (own)' : ''
    const words =
      state === 'failed'
        ? failureWords(failure ?? 'error', 'status' in route ? route.status : undefined)
        : state
    const ms = route.ms && state !== 'trying' ? ` ${Math.round(route.ms)}ms` : ''
    lines.push(`- ${route.kind}${own}${label}: ${words}${ms}`)
  }
  return lines.join('\n')
}

/** A route a computer is known at, tried or not yet. */
export interface KnownRoute {
  key: string
  kind: RouteKind
  label: string
}

/** What 连接诊断 shows for one paired computer: its routes, each one's last try, the relay. */
export interface HostRouteReport {
  hostId: string
  routes: KnownRoute[]
  /** The last try of each route, by key; a route not tried yet has none. */
  attempts: RouteAttempt[]
  /** Why the relay is not tried; absent while it is. */
  relayFailure?: RouteFailure
  /** The computer is reached over SSH alone, which has no other routes. */
  ssh?: true
}

function parseAttempt(value: unknown): RouteAttempt | null {
  if (typeof value !== 'object' || value === null) return null
  const { key, kind, at, ms, ok, failure, status, label } = value as Record<string, unknown>
  if (typeof key !== 'string' || key.length > MAX_LABEL || !PRINTABLE.test(key)) return null
  if (typeof kind !== 'string' || !ROUTE_KINDS.includes(kind)) return null
  if (typeof at !== 'number' || typeof ms !== 'number' || typeof ok !== 'boolean') return null
  if (failure !== undefined && !ROUTE_FAILURES.includes(failure as RouteFailure)) return null
  if (status !== undefined && typeof status !== 'number') return null
  if (label !== undefined && (typeof label !== 'string' || !PRINTABLE.test(label))) return null
  return {
    key,
    kind: kind as RouteKind,
    at,
    ms,
    ok,
    ...(failure !== undefined ? { failure: failure as RouteFailure } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(label ? { label: label.slice(0, MAX_LABEL) } : {}),
  }
}

/** A route report from the remote host process, or null when it is not one. */
export function parseHostRouteReport(value: unknown): HostRouteReport | null {
  if (typeof value !== 'object' || value === null) return null
  const { hostId, routes, attempts, relayFailure, ssh } = value as Record<string, unknown>
  if (typeof hostId !== 'string' || !Array.isArray(routes) || !Array.isArray(attempts)) return null
  if (routes.length > MAX_ROUTES || attempts.length > MAX_ROUTES) return null
  const known: KnownRoute[] = []
  for (const route of routes) {
    const parsed = parseRouteTries([{ ...(route as object), state: 'trying' }])
    if (!parsed) return null
    const { key, kind, label } = parsed[0]!
    known.push({ key, kind, label })
  }
  const tried: RouteAttempt[] = []
  for (const attempt of attempts) {
    const parsed = parseAttempt(attempt)
    if (!parsed) return null
    tried.push(parsed)
  }
  if (relayFailure !== undefined && !ROUTE_FAILURES.includes(relayFailure as RouteFailure)) {
    return null
  }
  return {
    hostId,
    routes: known,
    attempts: tried,
    ...(relayFailure !== undefined ? { relayFailure: relayFailure as RouteFailure } : {}),
    ...(ssh === true ? { ssh: true as const } : {}),
  }
}
