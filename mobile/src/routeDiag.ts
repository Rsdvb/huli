// What the phone knows of each way to a computer and how the last try of each went, apart from
// React and the device: the 连接诊断 view reads it, and the link log says each failure once a
// disconnection (`relay: DNS failed (name), timeout (address)`), so the computer's log tells a relay
// the phone never dials from one it cannot reach. iOS's WebSocket says why a socket failed only in
// its close reason (React Native's `websocketFailed`), which `classifySocketError` reads.

import type { RouteKind } from '@shared/remote/link-log'
import { relayIpAlias, trustedRelay, type HostRelay, type RelayRefusal } from '@shared/remote/relay'

/** Why a route did not get through. */
export type RouteFailure =
  /** The computer never named a relay to this phone. */
  | 'none_known'
  /** The phone is not signed in to Kite Cloud, so it has no token the relay takes. */
  | 'signed_out'
  /** Signed in, but no relay token came: Kite Cloud did not answer. */
  | 'no_token'
  | 'dns'
  | 'tls'
  /** The server answered the upgrade with an HTTP status (`status`), such as 403. */
  | 'http'
  /** The relay refused this phone's account: not the computer's, or its sign-in is not valid. */
  | 'forbidden'
  /** The relay answered, but the computer is not signed in to it now. */
  | 'offline'
  /** The relay refused for another reason (`reason`), such as too many connections. */
  | 'refused'
  | 'timeout'
  | 'conn_refused'
  | 'network'
  /** The socket closed before it opened, with nothing said. */
  | 'unreachable'
  | 'error'

/** How one way into a route ended: the relay by its name or at its address, or a direct address. */
export interface EntryOutcome {
  entry: 'name' | 'address' | 'direct'
  ok: boolean
  failure?: RouteFailure
  status?: number
  reason?: RelayRefusal
  /** What the system said, shown on the phone alone, never sent. */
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

/** A failure in the link log's words, English and with no address. */
export function failureWords(failure: RouteFailure, status?: number, reason?: string): string {
  switch (failure) {
    case 'none_known':
      return 'none known'
    case 'signed_out':
      return 'phone not signed in to Kite Cloud'
    case 'no_token':
      return 'no relay token (Kite Cloud unreachable)'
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

/** A failure in the phone's own words, for the 连接诊断 view. */
export function failureText(failure: RouteFailure, status?: number, reason?: string): string {
  switch (failure) {
    case 'none_known':
      return '电脑没告诉手机中转（电脑没登录 Kite Cloud，或手机连上时中转还没就绪）'
    case 'signed_out':
      return '手机没登录 Kite Cloud，拿不到中转令牌'
    case 'no_token':
      return '拿不到中转令牌：连不上 Kite Cloud'
    case 'dns':
      return '域名解析失败'
    case 'tls':
      return 'TLS 握手失败（证书或被代理拦截）'
    case 'http':
      return status === 403 ? '被拒绝（403）' : `服务器回了 ${status ?? '?'}`
    case 'forbidden':
      return '被拒绝（403）：手机和电脑登录的不是同一个账号，或登录已失效'
    case 'offline':
      return '中转连上了，但电脑现在没登录到中转'
    case 'refused':
      return `中转拒绝了（${reason ?? '其他原因'}）`
    case 'timeout':
      return '超时'
    case 'conn_refused':
      return '连接被拒绝'
    case 'network':
      return '网络不通'
    case 'unreachable':
      return '连不上'
    case 'error':
      return '失败'
  }
}

/** A minimal WebSocket, as the relay's sockets and a test's fake are. */
export interface WatchedSocket {
  addEventListener(type: 'open' | 'close', listener: (event: never) => void): void
}

/**
 * Follows one socket of a try from its opening: how it ended, as `outcome` says once the try is
 * over. A socket still open then never got its answer, one never opened never got through: both
 * are timeouts. A close after it opened is the relay's own answer, which the try's result names.
 */
export function watchSocket(
  socket: WatchedSocket,
  entry: EntryOutcome['entry'],
): {
  outcome(joined: boolean): EntryOutcome
} {
  let opened = false
  let closed: { code: number; reason: string } | null = null
  socket.addEventListener('open', () => {
    opened = true
  })
  socket.addEventListener('close', (event: { code?: number; reason?: string }) => {
    closed ??= { code: event.code ?? 0, reason: event.reason ?? '' }
  })
  return {
    outcome(joined) {
      if (joined) return { entry, ok: true }
      if (!closed) return { entry, ok: false, failure: 'timeout' }
      if (opened)
        return { entry, ok: false, failure: 'unreachable', detail: `closed ${closed.code}` }
      const { failure, status } = classifySocketError(closed.reason)
      return {
        entry,
        ok: false,
        failure,
        ...(status !== undefined ? { status } : {}),
        ...(closed.reason ? { detail: closed.reason.slice(0, 200) } : {}),
      }
    },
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

/** What a failed attempt is, to tell a new cause from the one already said. */
function signature(attempt: RouteAttempt): string {
  return attemptWords(attempt)
}

/** The ways the relay is dialed: by its name, and at the address an sslip.io name spells. */
export function relayEntries(
  relay: HostRelay,
  main: string,
): { entry: 'name' | 'address'; url: string }[] {
  const names = [...new Set([...relay.urls, main])].filter((url) => trustedRelay(url, main))
  const out: { entry: 'name' | 'address'; url: string }[] = []
  for (const url of names) {
    out.push({ entry: 'name', url })
    const address = relayIpAlias(url)
    if (address && !out.some((known) => known.url === address)) {
      out.push({ entry: 'address', url: address })
    }
  }
  return out
}

/** Whether the phone would dial the relay to a computer, and why not. */
export type RelayReadiness = 'ready' | 'none_known' | 'signed_out' | 'direct_only'

export function relayReadiness(
  saved: { relay?: HostRelay; route?: 'direct' | 'relay' },
  signedIn: boolean,
): RelayReadiness {
  if (!saved.relay) return 'none_known'
  if (saved.route === 'direct') return 'direct_only'
  if (!signedIn) return 'signed_out'
  return 'ready'
}

export interface HostDiagnostics {
  /** The last try of each route, by its key. */
  attempts: ReadonlyMap<string, RouteAttempt>
}

const EMPTY: HostDiagnostics = { attempts: new Map() }

/** Failures that stay until the user does something, in their log words. */
const STANDING = new Set([failureWords('none_known'), failureWords('signed_out')])

/**
 * Each computer's last try per route, for the 连接诊断 view, and which failures the link log has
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
    const words = signature(attempt)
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
