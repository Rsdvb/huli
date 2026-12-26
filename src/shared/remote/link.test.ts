import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Channel } from './channel'
import { generateKeyPair, Handshake, type KeyPair } from './noise'
import { hello, HostLink, NETWORK_ANSWER_MS, type LinkState, type Opened } from './link'
import { KEEPALIVE_VERSION, Keepalive } from './keepalive'
import { BACKGROUND_PACE_MS, type Welcome } from './protocol'
import type { Transport } from './transport'

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function makeWelcome(): Welcome {
  return {
    type: 'welcome',
    protocol: 2,
    host: { name: 'Remote', platform: 'linux', version: '1.0.0-test' },
    features: [],
    role: 'owner',
    device: { id: 'a'.repeat(32), name: 'Browser' },
    terminal: false,
    addresses: [],
  }
}

describe('HostLink stop lifecycle (#5987)', () => {
  it('closes and rejects a late Noise handshake completion after stop()', async () => {
    const hostKey = await generateKeyPair()
    const deviceKey = await generateKeyPair()
    const responderHandshake = await Handshake.create({
      role: 'responder',
      pattern: 'IK',
      staticKey: hostKey,
      accept: () => true,
    })

    let handshakeMsg1Arrived!: () => void
    const gotMsg1 = new Promise<void>((resolve) => {
      handshakeMsg1Arrived = resolve
    })
    let releaseHandshakeReply!: () => void
    const handshakeGate = new Promise<void>((resolve) => {
      releaseHandshakeReply = resolve
    })

    let transportCloseCalls = 0
    let deviceOnMessage: ((data: Uint8Array) => void) | null = null
    let deviceOnClose: (() => void) | null = null
    let responderChannel: Channel | null = null
    const hostReceivedMessages: unknown[] = []

    // Deliberately defer the Noise responder reply and keep the gate releasable even after close,
    // verifying HostLink does not accept a late handshake or welcome after stop().
    const deviceTransport: Transport = {
      send(frame) {
        if (!responderChannel) {
          void (async () => {
            await responderHandshake.readMessage(frame)
            const reply = await responderHandshake.writeMessage()
            const ciphers = await responderHandshake.split()
            responderChannel = new Channel(ciphers, {
              write: (out) => deviceOnMessage?.(out),
              message: (msg) => {
                if (msg.kind === 'json') {
                  hostReceivedMessages.push(msg.value)
                  if ((msg.value as { type?: string })?.type === 'hello') {
                    void responderChannel?.send({ kind: 'json', value: makeWelcome() })
                  }
                }
              },
              end: () => {},
            })
            handshakeMsg1Arrived()
            await handshakeGate
            // Deliver the late handshake response even though stop() already ran.
            deviceOnMessage?.(reply)
          })()
          return
        }
        void responderChannel.receive(frame)
      },
      onMessage(listener) {
        deviceOnMessage = listener
      },
      onClose(listener) {
        deviceOnClose = listener
      },
      close() {
        transportCloseCalls++
        // Do not fire onClose here so we test the worst-case transport whose handshake resolves late.
      },
      buffered: () => 0,
      drained: async () => {},
      pause: () => {},
      resume: () => {},
    }

    const states: LinkState['kind'][] = []
    const routes: (string | null)[] = []
    const link = new HostLink({
      dial: async () => deviceTransport,
      hostKey: hostKey.publicKey,
      key: deviceKey,
      hello: hello({ kind: 'web', version: '1.0.0-test', platform: 'linux' }),
      onRoute: (route) => routes.push(route?.key ?? null),
    })
    link.onState((state) => states.push(state.kind))

    link.start()
    await gotMsg1
    expect(link.state.kind).toBe('connecting')

    link.stop()
    const closesRightAfterStop = transportCloseCalls
    expect(closesRightAfterStop).toBeGreaterThanOrEqual(1)

    releaseHandshakeReply()

    // The late handshake must be closed immediately, never sending hello or establishing a session.
    await expect.poll(() => transportCloseCalls).toBeGreaterThan(closesRightAfterStop)
    await tick()
    expect(hostReceivedMessages).toEqual([])
    expect(link.state.kind).toBe('connecting')
    expect(link.currentRoute).toBeNull()
    expect(states).toEqual(['connecting'])
    expect(routes).toEqual([])
    expect(deviceOnClose).toBeTruthy()
  })

  it('closes and rejects a late welcome arriving after stop() during awaitWelcome', async () => {
    const hostKey = await generateKeyPair()
    const deviceKey = await generateKeyPair()
    const responderHandshake = await Handshake.create({
      role: 'responder',
      pattern: 'IK',
      staticKey: hostKey,
      accept: () => true,
    })

    let helloArrived!: () => void
    const gotHello = new Promise<void>((resolve) => {
      helloArrived = resolve
    })
    let transportCloseCalls = 0
    let deviceOnMessage: ((data: Uint8Array) => void) | null = null
    let responderChannel: Channel | null = null

    const deviceTransport: Transport = {
      send(frame) {
        if (!responderChannel) {
          void (async () => {
            await responderHandshake.readMessage(frame)
            const reply = await responderHandshake.writeMessage()
            const ciphers = await responderHandshake.split()
            responderChannel = new Channel(ciphers, {
              write: (out) => deviceOnMessage?.(out),
              message: (msg) => {
                if (msg.kind === 'json' && (msg.value as { type?: string })?.type === 'hello') {
                  helloArrived()
                }
              },
              end: () => {},
            })
            deviceOnMessage?.(reply)
          })()
          return
        }
        void responderChannel.receive(frame)
      },
      onMessage(listener) {
        deviceOnMessage = listener
      },
      onClose() {},
      close() {
        transportCloseCalls++
      },
      buffered: () => 0,
      drained: async () => {},
      pause: () => {},
      resume: () => {},
    }

    const link = new HostLink({
      dial: async () => deviceTransport,
      hostKey: hostKey.publicKey,
      key: deviceKey,
      hello: hello({ kind: 'web', version: '1.0.0-test', platform: 'linux' }),
    })

    link.start()
    await gotHello
    expect(link.state.kind).toBe('connecting')

    link.stop()
    expect(transportCloseCalls).toBeGreaterThanOrEqual(1)

    // Deliver a late welcome after stop().
    await responderChannel!.send({ kind: 'json', value: makeWelcome() })
    await tick()
    await tick()

    expect(link.state.kind).toBe('connecting')
    expect(link.currentRoute).toBeNull()
  })

  it('disposes an adopted channel if stop() is called before start()', async () => {
    const hostKey = await generateKeyPair()
    const deviceKey = await generateKeyPair()
    let channelClosed = 0
    const opened: Opened = {
      channel: {
        handshakeHash: new Uint8Array(32),
        handshakeMs: 1,
        onMessage: () => {},
        onBytes: () => {},
        closed: new Promise<void>(() => {}),
        send: async () => {},
        sendBytes: async () => {},
        buffered: () => 0,
        drained: async () => {},
        close: () => {
          channelClosed++
        },
      },
      transport: {
        send: () => {},
        onMessage: () => {},
        onClose: () => {},
        close: () => {},
        buffered: () => 0,
        drained: async () => {},
        pause: () => {},
        resume: () => {},
      },
    }

    const link = new HostLink({
      dial: async () => {
        throw new Error('Should not dial')
      },
      hostKey: hostKey.publicKey,
      key: deviceKey,
      hello: hello({ kind: 'web', version: '1.0.0-test', platform: 'linux' }),
      adopt: { opened, welcome: makeWelcome(), later: [] },
    })

    link.stop()
    link.start()
    await tick()

    expect(channelClosed).toBe(1)
    expect(link.state.kind).toBe('connecting')
    expect(link.currentRoute).toBeNull()
  })
})

/** A link whose dials fail as told, and the failure counts its backoff was asked for. */
function failingLink(dial: () => Promise<Transport>) {
  const asked: number[] = []
  const link = new HostLink({
    dial,
    hostKey: new Uint8Array(32),
    key: {} as KeyPair,
    hello: hello({ kind: 'ios', version: '1', platform: 'test' }),
    retryDelay: (failures) => {
      asked.push(failures)
      return 60_000
    },
  })
  return { link, asked }
}

describe('reconnecting a link at once', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('skips the backoff wait and starts the backoff over', async () => {
    const dial = vi.fn(() => Promise.reject(new Error('offline')))
    const { link, asked } = failingLink(dial)
    link.start()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(dial).toHaveBeenCalledTimes(2)
    expect(asked).toEqual([1, 2])

    link.reconnectNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(dial).toHaveBeenCalledTimes(3)
    expect(asked).toEqual([1, 2, 1])
    link.stop()
  })

  it('follows a try under way that fails with another at once, then backs off again', async () => {
    const fails: ((error: Error) => void)[] = []
    const dial = vi.fn(() => new Promise<Transport>((_, reject) => void fails.push(reject)))
    const { link, asked } = failingLink(dial)
    link.start()
    link.reconnectNow()
    expect(dial).toHaveBeenCalledTimes(1)

    fails[0]!(new Error('offline'))
    await vi.advanceTimersByTimeAsync(0)
    expect(dial).toHaveBeenCalledTimes(2)
    expect(asked).toEqual([])

    fails[1]!(new Error('offline'))
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual([1])
    expect(dial).toHaveBeenCalledTimes(2)
    link.stop()
  })
})

describe('background resume and route stability', () => {
  /** In-memory loopback responder whose welcome/resume replies and received messages a test inspects. */
  async function pairServer(
    hostKey: KeyPair,
    options: { resumeToken?: string; protocol?: number } = {},
  ) {
    const received: unknown[] = []
    let sessions = 0
    const transports: { close(): void }[] = []

    const dial = async (): Promise<Transport> => {
      const responderHandshake = await Handshake.create({
        role: 'responder',
        pattern: 'IK',
        staticKey: hostKey,
        accept: () => true,
      })
      let deviceOnMessage: ((data: Uint8Array) => void) | null = null
      let deviceOnClose: (() => void) | null = null
      let responderChannel: Channel | null = null
      let closed = false

      const close = () => {
        if (closed) return
        closed = true
        deviceOnClose?.()
      }
      transports.push({ close })

      const transport: Transport = {
        send(frame) {
          if (closed) return
          if (!responderChannel) {
            void (async () => {
              await responderHandshake.readMessage(frame)
              const reply = await responderHandshake.writeMessage()
              const ciphers = await responderHandshake.split()
              responderChannel = new Channel(ciphers, {
                write: (out) => {
                  if (!closed) deviceOnMessage?.(out)
                },
                message: (msg) => {
                  if (msg.kind !== 'json') return
                  received.push(msg.value)
                  const value = msg.value as { type?: string; resume?: { token: string } }
                  if (value.type === 'hello') {
                    sessions++
                    const resumed =
                      value.resume &&
                      options.resumeToken &&
                      value.resume.token === options.resumeToken
                        ? { request: 0 }
                        : undefined
                    const welcome: Welcome = {
                      ...makeWelcome(),
                      ...(options.protocol ? { protocol: options.protocol } : {}),
                      ...(options.resumeToken ? { resume: options.resumeToken } : {}),
                      ...(resumed ? { resumed } : {}),
                    }
                    void responderChannel?.send({ kind: 'json', value: welcome })
                  }
                },
                end: () => {},
              })
              if (!closed) deviceOnMessage?.(reply)
            })()
            return
          }
          void responderChannel.receive(frame)
        },
        onMessage(listener) {
          deviceOnMessage = listener
        },
        onClose(listener) {
          deviceOnClose = listener
        },
        close,
        buffered: () => 0,
        drained: async () => {},
        pause: () => {},
        resume: () => {},
      }
      return transport
    }

    return {
      dial,
      received,
      dropLatest: () => transports.at(-1)?.close(),
      sessionCount: () => sessions,
    }
  }

  it('restores foreground pace: 0 when resuming a session that dropped in background', async () => {
    const hostKey = await generateKeyPair()
    const deviceKey = await generateKeyPair()
    const server = await pairServer(hostKey, { resumeToken: 'tok-resume-pace' })
    let visible = true
    const failedRoutes: string[] = []
    const link = new HostLink({
      routes: () => [{ key: 'hk', relay: true, dial: server.dial }],
      dial: server.dial,
      hostKey: hostKey.publicKey,
      key: deviceKey,
      hello: hello({ kind: 'ios', version: '1.0.0-test', platform: 'ios' }),
      visible: () => visible,
      onRouteFailed: (route) => failedRoutes.push(route.key),
    })

    link.start()
    await expect.poll(() => link.state.kind).toBe('connected')

    // Go to background -> host receives pace: BACKGROUND_PACE_MS.
    visible = false
    link.setPace(BACKGROUND_PACE_MS)
    await expect
      .poll(() =>
        server.received.some(
          (m) =>
            (m as { type?: string; ms?: number }).type === 'pace' &&
            (m as { ms?: number }).ms === BACKGROUND_PACE_MS,
        ),
      )
      .toBe(true)

    // Socket drops while backgrounded: must NOT penalize/cooldown the route.
    server.dropLatest()
    await expect.poll(() => link.state.kind).toBe('reconnecting')
    expect(failedRoutes).toEqual([])

    // Return to foreground while disconnected -> paceMs resets to 0 locally, then resumes.
    visible = true
    link.setPace(0)
    server.received.length = 0
    link.reconnectNow()
    await expect.poll(() => link.state.kind).toBe('connected')
    // Must explicitly send { type: 'pace', ms: 0 } so host leaves background pace on resumed session.
    await expect
      .poll(() =>
        server.received.some(
          (m) =>
            (m as { type?: string; ms?: number }).type === 'pace' &&
            (m as { ms?: number }).ms === 0,
        ),
      )
      .toBe(true)

    // A later genuine foreground drop DOES record route failure.
    await new Promise((r) => setTimeout(r, 10))
    const linkWithFastClock = link as unknown as { wokeFromBackgroundAt: number | null }
    linkWithFastClock.wokeFromBackgroundAt = Date.now() - 10_000
    server.dropLatest()
    await expect.poll(() => failedRoutes).toEqual(['hk'])
    link.stop()
  })

  it('checks a phone connection on typing and resume without waiting for a route switch', async () => {
    const hostKey = await generateKeyPair()
    const primary = await pairServer(hostKey, { protocol: KEEPALIVE_VERSION })
    const link = new HostLink({
      dial: primary.dial,
      hostKey: hostKey.publicKey,
      key: await generateKeyPair(),
      hello: hello({ kind: 'ios', version: 'test', platform: 'ios' }),
    })
    const probe = vi.spyOn(Keepalive.prototype, 'pingNow')
    try {
      link.start()
      await expect.poll(() => link.state.kind).toBe('connected')
      link.wake({ compare: false, answerMs: NETWORK_ANSWER_MS })
      expect(probe).toHaveBeenLastCalledWith(NETWORK_ANSWER_MS)
      probe.mockClear()
      link.reconnectNow({ compare: false, answerMs: NETWORK_ANSWER_MS })
      expect(probe).toHaveBeenLastCalledWith(NETWORK_ANSWER_MS)
      await expect
        .poll(() => primary.received.some((m) => (m as { type: string }).type === 'ping'))
        .toBe(true)
      expect(link.state.kind).toBe('connected')
    } finally {
      link.stop()
      probe.mockRestore()
    }
  })

  it('cancels losing dials immediately when the first route authenticates', async () => {
    const hostKey = await generateKeyPair()
    const deviceKey = await generateKeyPair()
    const primary = await pairServer(hostKey, { resumeToken: 'winner' })
    const lost = vi.fn()
    const link = new HostLink({
      routes: () => [
        {
          key: 'lan',
          relay: false,
          dial: (signal?: AbortSignal) =>
            new Promise<Transport>((_, reject) => {
              signal?.addEventListener(
                'abort',
                () => {
                  lost()
                  reject(new Error('closed'))
                },
                { once: true },
              )
            }),
        },
        { key: 'relay', relay: true, dial: primary.dial },
      ],
      dial: primary.dial,
      hostKey: hostKey.publicKey,
      key: deviceKey,
      hello: hello({ kind: 'ios', version: '1.0.0-test', platform: 'ios' }),
    })
    try {
      link.start()
      await expect.poll(() => link.state.kind).toBe('connected')
      expect(lost).toHaveBeenCalledOnce()
      expect(link.currentRoute?.key).toBe('relay')
    } finally {
      link.stop()
    }
  })

  it('aborts route.dial(signal) when stop() cancels an in-flight comparison probe and skips compare when disabled', async () => {
    const hostKey = await generateKeyPair()
    const deviceKey = await generateKeyPair()
    const primary = await pairServer(hostKey, { resumeToken: 'tok-probe' })
    let probeCalls = 0
    let probeAborted = false
    let probeStarted!: () => void
    const started = new Promise<void>((resolve) => {
      probeStarted = resolve
    })
    let offerSlow = false
    const slowRoute = {
      key: 'slow-probe',
      relay: false,
      dial: (signal?: AbortSignal) =>
        new Promise<Transport>((_resolve, reject) => {
          probeCalls++
          probeStarted()
          signal?.addEventListener('abort', () => {
            probeAborted = true
            reject(new Error('aborted'))
          })
        }),
    }
    const link = new HostLink({
      routes: () =>
        offerSlow
          ? [{ key: 'relay', relay: true, dial: primary.dial }, slowRoute]
          : [{ key: 'relay', relay: true, dial: primary.dial }],
      dial: primary.dial,
      hostKey: hostKey.publicKey,
      key: deviceKey,
      hello: hello({ kind: 'ios', version: '1.0.0-test', platform: 'ios' }),
      preferredRelay: () => 'relay',
    })
    link.start()
    await expect.poll(() => link.state.kind).toBe('connected')

    // Brief foreground wake with compare: false must not probe alternate routes.
    offerSlow = true
    link.reconnectNow({ compare: false })
    await new Promise((r) => setTimeout(r, 30))
    expect(probeCalls).toBe(0)

    // Full wake triggers route comparison; stop() aborts the in-flight probe dial signal.
    link.reconnectNow({ compare: true })
    await started
    expect(probeCalls).toBe(1)
    link.stop()
    expect(probeAborted).toBe(true)
  })
})

describe('HostLink typing in a terminal while the host is away', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  /** A host that keeps its session through drops and reads `read` requests of it. */
  async function connected() {
    const hostKey = await generateKeyPair()
    const key = await generateKeyPair()
    let requests: { method: string; params: unknown }[] = []
    let read = 0
    let drop = (): void => {}
    let open: Promise<void> = Promise.resolve()
    const dial = async (): Promise<Transport> => {
      await open
      const handshake = await Handshake.create({
        role: 'responder',
        pattern: 'IK',
        staticKey: hostKey,
        accept: () => true,
      })
      let toDevice: (data: Uint8Array) => void = () => {}
      let closed: () => void = () => {}
      let channel: Channel | null = null
      drop = () => closed()
      return {
        send(frame) {
          if (channel) return void channel.receive(frame)
          void (async () => {
            await handshake.readMessage(frame)
            const reply = await handshake.writeMessage()
            channel = new Channel(await handshake.split(), {
              write: (out) => toDevice(out),
              message: (message) => {
                if (message.kind !== 'json') return
                const value = message.value as {
                  type: string
                  resume?: unknown
                } & (typeof requests)[0]
                if (value.type === 'request') requests.push(value)
                if (value.type !== 'hello') return
                const resumed = value.resume ? { resumed: { request: read } } : {}
                const welcome = { ...makeWelcome(), resume: 'token', ...resumed }
                void channel?.send({ kind: 'json', value: welcome })
              },
              end: () => {},
            })
            toDevice(reply)
          })()
        },
        onMessage: (listener) => void (toDevice = listener),
        onClose: (listener) => void (closed = listener),
        close: () => {},
        buffered: () => 0,
        drained: async () => {},
        pause: () => {},
        resume: () => {},
      }
    }
    const link = new HostLink({
      dial,
      hostKey: hostKey.publicKey,
      key,
      hello: hello({ kind: 'web', version: '1.0.0-test', platform: 'linux' }),
      retryDelay: () => 0,
    })
    link.start()
    await expect.poll(() => link.state.kind).toBe('connected')
    const type = (data: string) => {
      const answer = link.request('terminals.input', { id: 't1', data })
      answer.catch(() => {})
      return answer
    }
    return {
      link,
      type,
      typed: () => requests.map(({ params }) => (params as { data: string }).data),
      /** The connection goes, the host having read `count` requests; returns what lets it back. */
      away: async (count: number) => {
        read = count
        requests = []
        let back = (): void => {}
        open = new Promise((resolve) => (back = resolve))
        drop()
        await expect.poll(() => link.state.kind).toBe('reconnecting')
        return async () => {
          back()
          await expect.poll(() => link.state.kind).toBe('connected')
          // Goes last, so all that went before it is there.
          void link.request('terminals.input', { id: 'end', data: 'end' }).catch(() => {})
        }
      },
    }
  }

  it('sends it after a short drop', async () => {
    const { link, type, typed, away } = await connected()
    const back = await away(0)
    void type('ls\r')
    vi.advanceTimersByTime(1_000)
    await back()
    await expect.poll(typed).toEqual(['ls\r', 'end'])
    link.stop()
  })

  it('never sends it late, whether it had gone unread or not at all', async () => {
    const { link, type, typed, away } = await connected()
    const unread = type('echo ')
    await expect.poll(typed).toEqual(['echo '])
    const back = await away(0)
    const waiting = type('old\r')
    vi.advanceTimersByTime(3_000)
    void type('rm notes\r')
    await back()
    await expect.poll(typed).toEqual(['end'])
    await expect(unread).rejects.toMatchObject({ code: 'unavailable' })
    await expect(waiting).rejects.toMatchObject({ code: 'unavailable' })
    link.stop()
  })
})
