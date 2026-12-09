// Huli: a route's kind and why it failed in the interface's words, and Add computer's diagnostics.

import type { TFunction } from 'i18next'
import type { RouteKind } from '@shared/remote/link-log'
import { diagnosticsText, type RouteFailure, type RouteTry } from '@shared/remote/route-diag'
import { platform } from '@renderer/lib/platform'
import type { RemoteT } from './remote-words'

type T = RemoteT

/** A route's kind in words, as the sidebar names a host's route: 内网, Tailscale, 中转, 自建中转. */
export function routeKindText(t: TFunction<'settings'>, kind: RouteKind, own?: boolean): string {
  if (kind === 'relay') return t(own ? 'hosts.via.short.own' : 'hosts.via.short.relay')
  return t(`hosts.via.short.${kind}`)
}

/** The causes said apart, as few as tell the user what to check. */
type FailureWord =
  | 'noneKnown'
  | 'signedOut'
  | 'unavailable'
  | 'blocked'
  | 'refused'
  | 'offline'
  | 'handshake'
  | 'timeout'
  | 'connRefused'
  | 'unreachable'

const FAILURE_WORDS: Record<RouteFailure, FailureWord> = {
  none_known: 'noneKnown',
  signed_out: 'signedOut',
  no_token: 'unreachable',
  unavailable: 'unavailable',
  dns: 'blocked',
  tls: 'blocked',
  http: 'refused',
  forbidden: 'refused',
  offline: 'offline',
  refused: 'refused',
  handshake: 'handshake',
  not_host: 'handshake',
  timeout: 'timeout',
  conn_refused: 'connRefused',
  network: 'unreachable',
  unreachable: 'unreachable',
  error: 'unreachable',
}

/** Why a route failed, in words, with what it likely means on that kind of route. */
export function routeFailureText(t: T, kind: RouteKind, failure: RouteFailure): string {
  // A school or lab network that keeps devices apart lets the address time out or go nowhere.
  if (kind === 'lan' && (failure === 'timeout' || failure === 'network')) {
    return t('routes.lanBlocked')
  }
  if (kind === 'tailscale' && (failure === 'timeout' || failure === 'network')) {
    return t('routes.tailscaleDown')
  }
  return t(`routes.failure.${FAILURE_WORDS[failure] as FailureWord}`)
}

/** Add computer's diagnostics: the outcome and each route, never the link. */
export function pairingDiagnostics(
  version: string,
  outcome: string,
  routes: readonly RouteTry[],
): string {
  return diagnosticsText({ action: 'add computer', app: { version, platform }, outcome, routes })
}
