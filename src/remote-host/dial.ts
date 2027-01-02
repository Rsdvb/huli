// Reaching a host at every address it may be at and through the relay, all at once: the first
// handshake to finish wins and the other connections are closed. Only the winner says hello, so a
// losing route never spends the resume token the hello carries.

import { HandshakeDropped, type DeviceChannel } from '@shared/remote/device-channel'
import type { RelayProblem } from '@shared/remote/hosts'
import { addressKind, type RouteKind } from '@shared/remote/link-log'
import type { DirectAddress } from '@shared/remote/protocol'
import {
  directRouteTry,
  classifyNetError,
  relayLabel,
  relayProblemFailure,
  type RouteFailure,
  type RouteTry,
} from '@shared/remote/route-diag'
import type { Transport } from '@shared/remote/transport'

/** Opens a connection to an address; rejects when it cannot, or once `signal` aborts. */
export type Connect = (address: DirectAddress, signal: AbortSignal) => Promise<Transport>

/** How a session reached its host: at a direct address, peer to peer, or through a relay. */
export type Via = { address: DirectAddress } | { peer: true } | { relay: string; own?: boolean }

/** The relay did not join the host, and why. */
export class RelayMissed extends Error {
  constructor(readonly problem: RelayProblem) {
    super(`The relay did not reach the host: ${problem}`)
    this.name = 'RelayMissed'
  }
}

/** Joins the host through the relay; rejects with RelayMissed, or once `signal` aborts. */
export type RelayRoute = (
  signal: AbortSignal,
) => Promise<{ transport: Transport; relay: string; own?: boolean }>

export type DialResult =
  | { kind: 'open'; channel: DeviceChannel; via: Via }
  /**
   * Every route failed, at least one by ending the handshake, as the host does for a key or a
   * code it refuses.
   */
  | { kind: 'dropped' }
  /** No handshake finished in time, or none was ended; `relay` says what the relay answered. */
  | { kind: 'unreachable'; relay?: RelayProblem }
  | { kind: 'aborted' }

export interface DialOptions {
  addresses: DirectAddress[]
  connect: Connect
  /** The relay, tried alongside the addresses; absent for a host without one. */
  relay?: RelayRoute | null
  /** Starts the handshake on a connection without a hello, as `startDeviceChannel` does. */
  start(transport: Transport): Promise<{ opened: Promise<DeviceChannel> }>
  /** The first message on the winning connection alone; none when absent. */
  hello?: unknown
  timeoutMs: number
  /**
   * Past `timeoutMs`, waits up to this long in all while a route is still trying, rather than
   * giving up on a relay or an address that is slow but may yet answer.
   */
  graceMs?: number
  /** Each route as it starts, succeeds or fails, for a live list and the diagnostics. */
  onRoute?: (route: RouteTry) => void
  signal?: AbortSignal
}

/** Why a route's handshake failed: the host ended it, or what answered is not the host. */
function handshakeFailure(error: unknown): RouteFailure {
  return error instanceof HandshakeDropped ? 'handshake' : 'not_host'
}

/**
 * Tries every route at once. An ended handshake is the answer only once every other route has
 * failed too: a proxy that takes every connection and closes it ends one of an unreachable
 * host's, while the host may still answer at another.
 */
export function dial(options: DialOptions): Promise<DialResult> {
  const { addresses, connect, relay, start, hello, timeoutMs, graceMs, onRoute, signal } = options
  return new Promise((resolve) => {
    const connecting = new AbortController()
    const waiting = new Set<Transport>()
    const startedAt = Date.now()
    const routes = new Map<string, RouteTry>()
    let unsettled = addresses.length + (relay ? 1 : 0)
    let dropped = false
    let problem: RelayProblem | undefined
    let done = false

    const report = (route: RouteTry): void => {
      routes.set(route.key, route)
      onRoute?.(route)
    }
    const settle = (key: string, outcome: Partial<RouteTry>): void => {
      const route = routes.get(key)
      if (!route || route.state !== 'trying') return
      report({ ...route, ...outcome, ms: Date.now() - startedAt })
    }
    const finish = (result: DialResult): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      connecting.abort(new Error('Dialing is over'))
      for (const transport of waiting) transport.close()
      waiting.clear()
      // A route still trying when time ran out timed out; one another route beat is left unsaid.
      if (result.kind === 'unreachable' || result.kind === 'dropped') {
        for (const route of [...routes.values()]) {
          if (route.state === 'trying') settle(route.key, { state: 'failed', failure: 'timeout' })
        }
      }
      resolve(result)
    }
    const missed = (): DialResult =>
      problem ? { kind: 'unreachable', relay: problem } : { kind: 'unreachable' }
    const abort = (): void => finish({ kind: 'aborted' })
    const settled = (): void => {
      unsettled--
      if (!done && unsettled === 0) finish(dropped ? { kind: 'dropped' } : missed())
    }
    const expire = (): void => {
      const left = (graceMs ?? 0) - (Date.now() - startedAt)
      // Still trying somewhere: wait for it, up to the grace.
      if (left > 0 && unsettled > 0) timer = setTimeout(() => finish(missed()), left)
      else finish(missed())
    }
    let timer = setTimeout(expire, timeoutMs)

    const attempt = async (
      key: string,
      open: () => Promise<{ transport: Transport; via: Via }>,
    ) => {
      let transport: Transport
      let via: Via
      try {
        ;({ transport, via } = await open())
      } catch (error) {
        if (error instanceof RelayMissed) {
          problem = error.problem
          settle(key, { state: 'failed', failure: relayProblemFailure(error.problem) })
        } else if (!done) {
          settle(key, { state: 'failed', failure: classifyNetError(error) })
        }
        return settled()
      }
      if (done) return transport.close()
      if ('relay' in via) {
        const route = routes.get(key)
        if (route) {
          routes.set(key, {
            ...route,
            label: relayLabel(via.relay),
            ...(via.own ? { own: true as const } : {}),
          })
        }
      }
      waiting.add(transport)
      try {
        const { opened } = await start(transport)
        const channel = await opened
        waiting.delete(transport)
        if (done) return channel.close()
        // A failed send ends the connection, which its taker then hears.
        if (hello !== undefined) channel.send(hello).catch(() => channel.close())
        settle(key, { state: 'ok' })
        finish({ kind: 'open', channel, via })
      } catch (error) {
        waiting.delete(transport)
        transport.close()
        // Anything else, as an answer that does not decrypt, is a route that is not the host.
        if (error instanceof HandshakeDropped) dropped = true
        if (!done) settle(key, { state: 'failed', failure: handshakeFailure(error) })
        settled()
      }
    }

    if (signal?.aborted) return finish({ kind: 'aborted' })
    signal?.addEventListener('abort', abort, { once: true })
    if (unsettled === 0) return finish({ kind: 'unreachable' })
    for (const address of addresses) {
      const route = directRouteTry(address)
      if (routes.has(route.key)) {
        unsettled--
        continue
      }
      report(route)
      void attempt(route.key, async () => ({
        transport: await connect(address, connecting.signal),
        via: { address },
      }))
    }
    if (relay) {
      report({ key: 'relay', kind: 'relay', label: '', state: 'trying' })
      void attempt('relay', async () => {
        const joined = await relay(connecting.signal)
        return {
          transport: joined.transport,
          via: { relay: joined.relay, ...(joined.own !== undefined ? { own: joined.own } : {}) },
        }
      })
    }
    if (unsettled === 0) finish({ kind: 'unreachable' })
  })
}

/** A path to try beside the one a session is on; `key` names it for its failures. */
export interface Candidate {
  key: string
  open(signal: AbortSignal): Promise<{ transport: Transport; via: Via }>
}

/** A candidate's outcome: its channel past the handshake and its path, or nulls when it failed. */
export interface Probed {
  key: string
  via: Via | null
  channel: DeviceChannel | null
  /** Why it failed, when it did. */
  failure?: RouteFailure
  /** How long it took to open or fail. */
  ms?: number
}

/**
 * Opens every candidate at once and finishes its handshake without a hello, for its round trip.
 * Settles once each opened or failed, or after `timeoutMs`, which fails the rest; the channels are
 * the caller's to move to or close.
 */
export function probe(
  candidates: readonly Candidate[],
  start: DialOptions['start'],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Probed[]> {
  return new Promise((resolve) => {
    const aborting = new AbortController()
    const results = new Map<Candidate, { via: Via; channel: DeviceChannel } | null>()
    const failures = new Map<Candidate, RouteFailure>()
    const times = new Map<Candidate, number>()
    const startedAt = Date.now()
    const waiting = new Set<Transport>()
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      aborting.abort(new Error('Probing is over'))
      for (const transport of waiting) transport.close()
      if (signal?.aborted) {
        // A superseded comparison owns no winners and records no route failures.
        for (const result of results.values()) result?.channel.close()
        return resolve([])
      }
      resolve(
        candidates.map((candidate) => {
          const opened = results.get(candidate)
          const ms = times.get(candidate) ?? Date.now() - startedAt
          const timing = ms !== undefined ? { ms } : {}
          return opened
            ? { key: candidate.key, ...opened, ...timing }
            : {
                key: candidate.key,
                via: null,
                channel: null,
                failure: failures.get(candidate) ?? 'timeout',
                ...timing,
              }
        }),
      )
    }
    const settle = (
      candidate: Candidate,
      opened: { via: Via; channel: DeviceChannel } | null,
      failure?: RouteFailure,
    ) => {
      if (done) return void opened?.channel.close()
      results.set(candidate, opened)
      times.set(candidate, Date.now() - startedAt)
      if (failure) failures.set(candidate, failure)
      if (results.size === candidates.length) finish()
    }
    const timer = setTimeout(finish, timeoutMs)
    if (signal?.aborted || candidates.length === 0) return finish()
    signal?.addEventListener('abort', finish, { once: true })
    for (const candidate of candidates) {
      void (async () => {
        let transport: Transport
        let via: Via
        try {
          ;({ transport, via } = await candidate.open(aborting.signal))
        } catch (error) {
          return settle(
            candidate,
            null,
            error instanceof RelayMissed
              ? relayProblemFailure(error.problem)
              : classifyNetError(error),
          )
        }
        if (done) return transport.close()
        waiting.add(transport)
        try {
          const channel = await (await start(transport)).opened
          waiting.delete(transport)
          settle(candidate, { via, channel })
        } catch (error) {
          waiting.delete(transport)
          transport.close()
          settle(candidate, null, handshakeFailure(error))
        }
      })()
    }
  })
}

/** What kind of route `via` is, which its keepalive goes by. */
export function viaKind(via: Via): RouteKind {
  if ('relay' in via) return 'relay'
  return 'peer' in via ? 'direct' : addressKind(via.address.host)
}

/** The key that names a path when ranking. */
export function pathKey(via: Via): string {
  if ('relay' in via) return `relay ${via.relay}`
  if ('peer' in via) return 'p2p'
  return `direct ${via.address.host}:${via.address.port}`
}
