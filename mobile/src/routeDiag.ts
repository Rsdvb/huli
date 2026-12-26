// What the phone knows of each way to a computer and how the last try of each went, apart from
// React and the device: the 连接诊断 view reads it, and the link log says each failure once a
// disconnection (`relay: DNS failed (name), timeout (address)`), so the computer's log tells a relay
// the phone never dials from one it cannot reach. iOS's WebSocket says why a socket failed only in
// its close reason (React Native's `websocketFailed`), which `classifySocketError` reads.

import {
  RELAY_URL,
  relayIpAlias,
  relayRefusal,
  trustedRelay,
  type HostRelay,
  type OwnRelayEndpoint,
} from '@shared/remote/relay'
import { localizedRegionName, type ListedRegion } from '@shared/remote/relay-regions'
import { officialRegions } from './relayRegions'
import { cloudEnabled, ownNodes, planRelay } from './relayPlan'
import {
  classifySocketError,
  type EntryOutcome as SharedEntry,
  type RouteAttempt as SharedAttempt,
  RouteDiagnostics as SharedDiagnostics,
  type RouteFailure,
} from '@shared/remote/route-diag'

// The routes' model and its causes are shared with the desktop's 连接诊断 view.
export {
  attemptWords,
  classifySocketError,
  failureWords,
  relayAttempt,
  type HostDiagnostics,
  type RouteFailure,
} from '@shared/remote/route-diag'

export interface EntryOutcome extends SharedEntry {
  url?: string
  label?: string
  ms?: number
  cancelled?: boolean
}

export interface RouteAttempt extends SharedAttempt {
  entries?: EntryOutcome[]
}

/** Keep each node's last result even if a later race ends before that node starts. */
export class RouteDiagnostics extends SharedDiagnostics {
  override record(hostId: string, attempt: RouteAttempt): string | null {
    for (const entry of attempt.entries ?? []) {
      if (!entry.url || entry.ms === undefined) continue
      super.record(hostId, {
        key: entry.url,
        kind: 'relay',
        at: attempt.at,
        ms: entry.ms,
        label: entry.label,
        ok: entry.ok,
        entries: [entry],
        failure: entry.failure,
        reason: entry.reason,
        status: entry.status,
        detail: entry.detail,
      })
    }
    return super.record(hostId, attempt)
  }
}

export function regionName(region: ListedRegion): string {
  return localizedRegionName(region.name, region.names, 'zh-CN') ?? region.name
}

export function ownNodeLabel(node: OwnRelayEndpoint): string {
  return '自建中转 · ' + (node.name || new URL(node.url).host)
}

export function relayChoices(relay: HostRelay, regions: readonly ListedRegion[]) {
  const own = ownNodes(relay)
  return planRelay(relay, regions, new Map()).endpoints.flatMap((entry) => {
    const node = own.find((e) => e.url === entry.url)
    const region = regions.find((r) => r.url === entry.url)
    const address = new URL(entry.url).host
    if (entry.own && node) return [{ id: 'own:' + node.url, title: ownNodeLabel(node), address }]
    const operator = region?.operator === 'kite' ? '纸鸢中转 · ' : '官方中转 · '
    return region ? [{ id: region.id, title: operator + regionName(region), address }] : []
  })
}

export function relayNodeLabel(
  url: string,
  regions: readonly ListedRegion[],
  own: readonly OwnRelayEndpoint[] = [],
): string {
  const node = own.find((e) => e.url === url)
  if (node)
    return node.name ? ownNodeLabel(node) + '（' + new URL(url).host + '）' : ownNodeLabel(node)
  const origin = url === relayIpAlias(RELAY_URL) ? RELAY_URL : url
  const region = regions.find((r) => r.url === origin)
  const name = region ? regionName(region) : origin === RELAY_URL ? '主站' : '中转'
  return name + '（' + new URL(url).host + '）'
}

export function relayRuleHosts(regions: readonly ListedRegion[], relay?: HostRelay): string[] {
  const urls = relay
    ? planRelay(relay, regions, new Map()).endpoints.flatMap(({ url }) =>
        url === RELAY_URL ? [url, relayIpAlias(url)] : [url],
      )
    : [RELAY_URL, relayIpAlias(RELAY_URL), ...officialRegions(regions).map((r) => r.url)]
  return [...new Set(urls.flatMap((url) => (url ? [new URL(url).hostname] : [])))]
}

/** A failure in the phone's own words, for the 连接诊断 view. */
export function failureText(failure: RouteFailure, status?: number, reason?: string): string {
  switch (failure) {
    case 'none_known':
      return '电脑尚未提供可用的安全中转地址'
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
  const start = Date.now()
  let opened = false
  let closed: { code: number; reason: string; at: number } | null = null
  socket.addEventListener('open', () => {
    opened = true
  })
  socket.addEventListener('close', (event: { code?: number; reason?: string }) => {
    closed ??= { at: Date.now(), code: event.code ?? 0, reason: event.reason ?? '' }
  })
  return {
    outcome(joined) {
      const ms = (closed?.at ?? Date.now()) - start
      if (joined) return { entry, ms, ok: true }
      if (!closed) return { entry, ms, ok: false, failure: 'timeout' }
      if (opened) {
        const reason = relayRefusal(closed.code)
        if (reason)
          return {
            entry,
            ms,
            ok: false,
            reason,
            failure: reason === 'offline' || reason === 'forbidden' ? reason : 'refused',
          }
        return { entry, ms, ok: false, failure: 'unreachable', detail: 'closed ' + closed.code }
      }
      const { failure, status } = classifySocketError(closed.reason)
      return {
        entry,
        ms,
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

export function relayTokenText(token: import('./relay').RelayTest['token']): string {
  if (token === 'not_required') return '自建中转不需要官方令牌'
  if (token === 'ok') return '已获取'
  return token === 'signed_out' ? '未登录，已跳过官方节点' : '未获取，已跳过官方节点'
}

/** Whether the phone would dial the relay to a computer, and why not. */
export type RelayReadiness = 'ready' | 'none_known' | 'signed_out' | 'direct_only'

export function relayReadiness(
  saved: { relay?: HostRelay; route?: 'direct' | 'relay' },
  signedIn: boolean,
): RelayReadiness {
  if (!saved.relay) return 'none_known'
  if (saved.route === 'direct') return 'direct_only'
  if (ownNodes(saved.relay).length) return 'ready'
  if (!cloudEnabled(saved.relay)) return 'none_known'
  if (!signedIn) return 'signed_out'
  return 'ready'
}
