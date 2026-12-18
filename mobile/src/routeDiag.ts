// What the phone knows of each way to a computer and how the last try of each went, apart from
// React and the device: the 连接诊断 view reads it, and the link log says each failure once a
// disconnection (`relay: DNS failed (name), timeout (address)`), so the computer's log tells a relay
// the phone never dials from one it cannot reach. iOS's WebSocket says why a socket failed only in
// its close reason (React Native's `websocketFailed`), which `classifySocketError` reads.

import { relayIpAlias, trustedRelay, type HostRelay } from '@shared/remote/relay'
import {
  classifySocketError,
  type EntryOutcome,
  type RouteFailure,
} from '@shared/remote/route-diag'

// The routes' model and its causes are shared with the desktop's 连接诊断 view.
export {
  attemptWords,
  classifySocketError,
  failureWords,
  relayAttempt,
  RouteDiagnostics,
  type EntryOutcome,
  type HostDiagnostics,
  type RouteAttempt,
  type RouteFailure,
} from '@shared/remote/route-diag'

/** A failure in the phone's own words, for the 连接诊断 view. */
export function failureText(failure: RouteFailure, status?: number, reason?: string): string {
  switch (failure) {
    case 'none_known':
      return '电脑没告诉手机中转（电脑没登录 Kite Cloud，或手机连上时中转还没就绪）'
    case 'signed_out':
      return '手机没登录 Kite Cloud，拿不到中转令牌'
    case 'unavailable':
      return '这台设备没开 Kite Cloud 中转'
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
    case 'handshake':
      return '电脑回应了，但不认这次连接（配对码用过或不对）'
    case 'not_host':
      return '那个地址上回应的不是这台电脑'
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

/** The ways the relay is dialed: by its name, and at the address an sslip.io name spells. */
export function relayEntries(
  relay: HostRelay,
  main: string,
  listed: readonly string[] = [],
): { entry: 'name' | 'address'; url: string }[] {
  const names = [...new Set([...relay.urls, main])].filter((url) => trustedRelay(url, main, listed))
  const out: { entry: 'name' | 'address'; url: string }[] = []
  for (const url of names) {
    out.push({ entry: 'name', url })
    const address = url === main ? relayIpAlias(url) : null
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
