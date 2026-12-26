// The phone's way to its computer through the relay, apart from React: what it saves of a computer
// from a pairing and each welcome (a welcome without a relay keeps the one known), why a relay try
// failed as iOS words it, way by way, which failures the link log says and how often, where the
// relay token may go, and the token's absence told from no sign-in.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { linkLine } from '@shared/remote/link-log'
import type { Welcome } from '@shared/remote/protocol'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import { pairedHost, welcomePatch } from '../src/hostRecord'
import { dialRelayTo, relayTokens, RelayUnavailable, testRelay } from '../src/relay'
import {
  attemptWords,
  classifySocketError,
  relayAttempt,
  relayEntries,
  relayReadiness,
  RouteDiagnostics,
  watchSocket,
  type RouteAttempt,
} from '../src/routeDiag'
import type { SavedHost } from '../src/savedHost'

const RELAY: HostRelay = { id: 'b2ydzmmtqcr7m66ylx5ohdilui', urls: [RELAY_URL] }
const ADDRESS_URL = 'https://132.145.200.0'

function welcome(fields: Partial<Welcome> = {}): Welcome {
  return {
    type: 'welcome',
    protocol: 4,
    host: { name: 'DESKTOP-1', platform: 'win32', version: '1' },
    features: [],
    role: 'owner',
    device: { id: '009f067c6ea1eda204eb2334c9797025', name: 'iPhone' },
    terminal: false,
    addresses: [{ host: '192.168.1.5', port: 56514 }],
    ...fields,
  }
}

const saved: SavedHost = {
  id: 'abc',
  hostKey: 'key',
  name: 'DESKTOP-1',
  deviceName: 'iPhone',
  addresses: [{ host: '100.64.0.2', port: 56514 }],
  relay: RELAY,
}

describe('the saved computer', () => {
  it('takes the relay from the welcome, else from the pairing code', () => {
    const fromCode = pairedHost({
      id: 'abc',
      hostKey: 'key',
      welcome: welcome(),
      addresses: [],
      relay: RELAY,
      now: 1,
    })
    expect(fromCode.relay).toEqual(RELAY)
    const moved: HostRelay = { id: RELAY.id, urls: ['https://other.example'] }
    const fromWelcome = pairedHost({
      id: 'abc',
      hostKey: 'key',
      welcome: welcome({ relay: moved }),
      addresses: [],
      relay: RELAY,
      now: 1,
    })
    expect(fromWelcome.relay).toEqual(moved)
    const none = pairedHost({
      id: 'abc',
      hostKey: 'key',
      welcome: welcome(),
      addresses: [],
      now: 1,
    })
    expect('relay' in none).toBe(false)
  })

  it('keeps a known relay and addresses when a welcome carries none', () => {
    const patch = welcomePatch(saved, welcome({ addresses: [] }), null, 5)
    expect('relay' in patch).toBe(false)
    expect({ ...saved, ...patch }.relay).toEqual(RELAY)
    expect(patch.addresses).toEqual(saved.addresses)
  })

  it('learns a relay from a later welcome when it paired without one', () => {
    const before: SavedHost = { ...saved }
    delete before.relay
    const patch = welcomePatch(before, welcome({ relay: RELAY }), null, 5)
    expect({ ...before, ...patch }.relay).toEqual(RELAY)
  })
})

describe('whether the phone dials the relay', () => {
  it('needs a relay known, a sign-in and no pick of direct alone', () => {
    expect(relayReadiness({}, true)).toBe('none_known')
    expect(relayReadiness({ relay: RELAY }, false)).toBe('signed_out')
    expect(relayReadiness({ relay: RELAY, route: 'direct' }, true)).toBe('direct_only')
    expect(relayReadiness({ relay: RELAY }, true)).toBe('ready')
  })

  it('sends the token only to Huli Cloud, by its name and at the address it spells', () => {
    const named: HostRelay = { id: RELAY.id, urls: ['https://evil.example', RELAY_URL] }
    expect(relayEntries(named, RELAY_URL)).toEqual([
      { entry: 'name', url: RELAY_URL },
      { entry: 'address', url: ADDRESS_URL },
    ])
  })
})

describe('why a socket failed', () => {
  it('reads iOS reasons', () => {
    expect(classifySocketError('A server with the specified hostname could not be found.')).toEqual(
      { failure: 'dns' },
    )
    expect(
      classifySocketError(
        'An SSL error has occurred and a secure connection to the server cannot be made.',
      ),
    ).toEqual({ failure: 'tls' })
    expect(classifySocketError('Received bad response code from server: 403.')).toEqual({
      failure: 'http',
      status: 403,
    })
    expect(classifySocketError('The request timed out.')).toEqual({ failure: 'timeout' })
    expect(classifySocketError('The Internet connection appears to be offline.')).toEqual({
      failure: 'network',
    })
    expect(classifySocketError('Connection refused')).toEqual({ failure: 'conn_refused' })
    expect(classifySocketError('')).toEqual({ failure: 'unreachable' })
    expect(classifySocketError('Something else')).toEqual({ failure: 'error' })
  })

  it('follows a socket to its end', () => {
    const socket = new FakeSocket('wss://x')
    const watch = watchSocket(socket, 'name')
    socket.fail('A server with the specified hostname could not be found.')
    expect(watch.outcome(false)).toMatchObject({ entry: 'name', ok: false, failure: 'dns' })
    const silent = watchSocket(new FakeSocket('wss://y'), 'address')
    expect(silent.outcome(false)).toMatchObject({ failure: 'timeout' })
  })

  it('says the relay try in the log once a disconnection, without an address', () => {
    const attempt = relayAttempt(
      { kind: 'unreachable' },
      [
        { entry: 'name', ok: false, failure: 'dns' },
        { entry: 'address', ok: false, failure: 'timeout' },
      ],
      0,
      15_000,
    )
    expect(attempt.failure).toBe('dns')
    expect(attemptWords(attempt)).toBe('DNS failed (name), timeout (address)')
    expect(attemptWords(relayAttempt({ kind: 'forbidden' }, [], 0, 1))).toBe(
      'refused 403 (account)',
    )
    const line = linkLine({ type: 'route', route: 'relay', words: 'none known' }, false)
    expect(line).toBe('relay: none known (background)')

    const diagnostics = new RouteDiagnostics()
    expect(diagnostics.record('abc', attempt)).toBe('DNS failed (name), timeout (address)')
    expect(diagnostics.record('abc', { ...attempt, at: 2 })).toBeNull()
    diagnostics.reached('abc')
    expect(diagnostics.record('abc', { ...attempt, at: 3 })).not.toBeNull()
    expect(diagnostics.get('abc').attempts.get('relay')?.at).toBe(3)

    const none: RouteAttempt = {
      key: 'relay',
      kind: 'relay',
      at: 0,
      ms: 0,
      ok: false,
      failure: 'none_known',
    }
    const other = new RouteDiagnostics()
    expect(other.record('abc', none)).toBe('none known')
    other.reached('abc')
    // What stays until the user acts is said once.
    expect(other.record('abc', { ...none, at: 9 })).toBeNull()
  })
})

class FakeSocket {
  static opened: FakeSocket[] = []
  readonly OPEN = 1
  readyState = 0
  binaryType = 'blob'
  bufferedAmount = 0
  sent: string[] = []
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: never) => void): void {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener as (event: unknown) => void)
    this.listeners.set(type, set)
  }

  removeEventListener(type: string, listener: (event: never) => void): void {
    this.listeners.get(type)?.delete(listener as (event: unknown) => void)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close', { code: 1000, reason: '' })
  }

  /** As React Native reports a socket that never opened: the reason in the close event. */
  fail(reason: string): void {
    this.readyState = 3
    this.emit('error', {})
    this.emit('close', { code: 1006, reason })
  }

  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

describe('dialing the relay', () => {
  afterEach(() => {
    relayTokens(null)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('does not blame the relay for a token arriving after a route was cancelled', async () => {
    const controller = new AbortController()
    const note = vi.fn()
    let finish!: (token: string | null) => void
    const pending = new Promise<string | null>((resolve) => {
      finish = resolve
    })
    const tokens = vi.fn(() => pending)
    relayTokens(tokens, () => true)
    const dialing = dialRelayTo(RELAY, controller.signal, note)
    controller.abort()
    finish(null)
    await expect(dialing).rejects.toMatchObject({ reason: 'aborted' })
    await expect(dialRelayTo(RELAY, controller.signal, note)).rejects.toMatchObject({
      reason: 'aborted',
    })
    expect(tokens).toHaveBeenCalledOnce()
    expect(note).not.toHaveBeenCalled()
  })

  it('tells no sign-in from a token that did not come, and opens no socket', async () => {
    const sockets: string[] = []
    vi.stubGlobal(
      'WebSocket',
      class extends FakeSocket {
        constructor(url: string) {
          super(url)
          sockets.push(url)
        }
      },
    )
    const notes: RouteAttempt[] = []
    relayTokens(null)
    await expect(dialRelayTo(RELAY, undefined, (a) => notes.push(a))).rejects.toMatchObject({
      reason: 'signed_out',
    })
    relayTokens(
      async () => null,
      () => true,
    )
    const error = await dialRelayTo(RELAY, undefined, (a) => notes.push(a)).catch((e) => e)
    expect(error).toBeInstanceOf(RelayUnavailable)
    expect(error.reason).toBe('no_token')
    expect(notes.map((note) => note.failure)).toEqual(['signed_out', 'no_token'])
    expect(sockets).toEqual([])
    expect(await testRelay(RELAY)).toEqual({ token: 'no_token', entries: [] })
  })

  it('says how each way in failed: DNS by name, TLS at the address', async () => {
    vi.useFakeTimers()
    const sockets: FakeSocket[] = []
    vi.stubGlobal(
      'WebSocket',
      class extends FakeSocket {
        constructor(url: string) {
          super(url)
          sockets.push(this)
          queueMicrotask(() =>
            this.fail(
              url.includes('sslip.io')
                ? 'A server with the specified hostname could not be found.'
                : 'An SSL error has occurred and a secure connection to the server cannot be made.',
            ),
          )
        }
      },
    )
    relayTokens(
      async () => 'relay-token',
      () => true,
    )
    const notes: RouteAttempt[] = []
    const dialing = dialRelayTo(RELAY, undefined, (a) => notes.push(a)).catch((e) => e)
    await vi.advanceTimersByTimeAsync(20_000)
    const error = await dialing
    expect(error).toBeInstanceOf(RelayUnavailable)
    expect(sockets.map((s) => new URL(s.url).host)).toEqual([
      'huli.132-145-200-0.sslip.io',
      '132.145.200.0',
    ])
    expect(notes).toHaveLength(1)
    expect(notes[0]!.failure).toBe('tls')
    expect(attemptWords(notes[0]!)).toBe('DNS failed (name), TLS failed (address)')
    // The token went nowhere but the relay's sockets, and is never in what the log says.
    expect(attemptWords(notes[0]!)).not.toContain('relay-token')
  })

  it('reports a join, and the test closes what joined', async () => {
    const sockets: FakeSocket[] = []
    vi.stubGlobal(
      'WebSocket',
      class extends FakeSocket {
        constructor(url: string) {
          super(url)
          sockets.push(this)
          queueMicrotask(() => {
            this.readyState = 1
            this.emit('open', {})
            queueMicrotask(() => this.emit('message', { data: JSON.stringify({ type: 'joined' }) }))
          })
        }
      },
    )
    relayTokens(
      async () => 'relay-token',
      () => true,
    )
    const test = await testRelay(RELAY)
    expect(test.token).toBe('ok')
    expect(test.entries.map((e) => [e.entries?.[0]?.entry, e.ok])).toEqual([
      ['name', true],
      ['address', true],
    ])
    expect(sockets.every((socket) => socket.readyState === 3)).toBe(true)
  })
})
