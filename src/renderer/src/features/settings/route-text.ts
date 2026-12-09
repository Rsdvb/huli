// Huli: a route's kind and why it failed in the interface's words, and Add computer's diagnostics.

import type { TFunction } from 'i18next'
import type { RouteKind } from '@shared/remote/link-log'
import { diagnosticsText, type RouteFailure, type RouteTry } from '@shared/remote/route-diag'
import { platform } from '@renderer/lib/platform'

type T = TFunction<'settings'>

/** A route's kind in words: 局域网, Tailscale, 公网地址, 纸鸢云中转, 自建中转, SSH. */
export function routeKindText(t: T, kind: RouteKind, own?: boolean): string {
  if (kind === 'relay') return t(own ? 'remote.routes.kind.ownRelay' : 'remote.routes.kind.relay')
  return t(`remote.routes.kind.${kind}`)
}

/** Why a route failed, in words, with what it likely means on that kind of route. */
export function routeFailureText(t: T, kind: RouteKind, failure: RouteFailure): string {
  // A school or lab network that keeps devices apart lets the address time out or go nowhere.
  if (kind === 'lan' && (failure === 'timeout' || failure === 'network')) {
    return t('remote.routes.lanBlocked')
  }
  if (kind === 'tailscale' && (failure === 'timeout' || failure === 'network')) {
    return t('remote.routes.tailscaleDown')
  }
  return t(`remote.routes.failure.${failure}`)
}

/** Add computer's diagnostics: the outcome and each route, never the link. */
export function pairingDiagnostics(
  version: string,
  outcome: string,
  routes: readonly RouteTry[],
): string {
  return diagnosticsText({ action: 'add computer', app: { version, platform }, outcome, routes })
}
