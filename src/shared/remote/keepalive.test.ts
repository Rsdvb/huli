// The keepalive's clock: when it pings, how long a ping waits for an answer once it left, behind
// what its side sent before, and when a connection is given up.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEVICE_KEEPALIVE,
  DEVICE_FAR_KEEPALIVE,
  deviceKeepalive,
  DIRECT_WAITING_ANSWER_MS,
  DIRECT_WAITING_QUIET_MS,
  FAR_WAITING_ANSWER_MS,
  FAR_WAITING_EARLY_COMPARE_MS,
  FAR_WAITING_QUIET_MS,
  HOST_FAR_KEEPALIVE,
  HOST_KEEPALIVE,
  hostKeepalive,
  Keepalive,
  type KeepaliveTimings,
} from './keepalive'

const TIMINGS: KeepaliveTimings = {
  quietMs: 10_000,
  answerMs: 5_000,
  stallMs: 15_000,
  limitMs: 60_000,
}
/** A ping's transport message: a 256-byte frame and its tag. */
const PING = 272

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

/**
 * A connection's keepalive over a transport whose `buffered` the test sets; each ping is written
 * as a channel writes it, a moment after it is asked for, or once `hold` lets it.
 */
function watched(options: { speak?: boolean; hold?: boolean } = {}) {
  const t = {
    buffered: 0,
    pings: 0,
    /** Whether each ping's round trip times the route. */
    timed: [] as boolean[],
    silent: false,
    held: [] as (() => void)[],
  }
  const keepalive: Keepalive = new Keepalive({
    ...TIMINGS,
    ...(options.speak ? { speak: true } : {}),
    ping: (timed) => {
      t.pings++
      t.timed.push(timed)
      return new Promise<void>((resolve) => {
        const write = (): void => {
          keepalive.wrote(PING)
          t.buffered += PING
          resolve()
        }
        if (options.hold) t.held.push(write)
        else queueMicrotask(write)
      })
    },
    silent: () => (t.silent = true),
    buffered: () => t.buffered,
    now: () => Date.now(),
  })
  /** Sends `bytes` the other side will take long to read. */
  const send = (bytes: number): void => {
    keepalive.wrote(bytes)
    t.buffered += bytes
  }
  /** `bytes` of what waited leave every `everyMs` for `forMs`. */
  const drain = async (bytes: number, everyMs: number, forMs: number): Promise<void> => {
    for (let spent = 0; spent < forMs; spent += everyMs) {
      await vi.advanceTimersByTimeAsync(everyMs)
      t.buffered = Math.max(0, t.buffered - bytes)
    }
  }
  return Object.assign(t, { keepalive, send, drain })
}

describe('a keepalive on an idle connection', () => {
  it('pings after a quiet spell and gives up a connection that stays silent', async () => {
    const t = watched()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(t.pings).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.pings).toBe(1)
    expect(t.timed).toEqual([true])
    // The ping left at once; the transport drains it.
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(4_999)
    expect(t.silent).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.silent).toBe(true)
  })

  it('keeps a connection that answers, and pings again after the next quiet spell', async () => {
    const t = watched()
    await vi.advanceTimersByTimeAsync(10_000)
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(300)
    t.keepalive.heard()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(t.pings).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.pings).toBe(2)
    expect(t.silent).toBe(false)
  })

  it('looks once more before giving up when its check ran late, as after a busy spell', async () => {
    const t = watched()
    await vi.advanceTimersByTimeAsync(10_000)
    t.buffered = 0
    // The process was busy: the clock went on past the answer's wait without the timer firing.
    vi.setSystemTime(Date.now() + 8_000)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(t.silent).toBe(false)
    // What came meanwhile is read before the second look.
    t.keepalive.heard()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(t.silent).toBe(false)
  })
})

describe('a keepalive behind its own large send', () => {
  it('waits while what went before its ping leaves, then for the answer', async () => {
    const t = watched()
    t.send(8 * 1024 * 1024)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.pings).toBe(1)
    // 8 MiB at 200 KiB a second: 41 s before the ping leaves, eight times its wait.
    await t.drain(100 * 1024, 500, 42_000)
    expect(t.silent).toBe(false)
    expect(t.buffered).toBe(0)
    // The network on the way may hold more ahead of the ping: it waits longer than its wait.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.silent).toBe(false)
    // The answer came: the next ping waits for the next quiet spell.
    t.keepalive.heard()
    await vi.advanceTimersByTimeAsync(9_000)
    expect(t.silent).toBe(false)
    expect(t.pings).toBe(1)
  })

  it('gives up once nothing of what went before its ping leaves for the stall', async () => {
    const t = watched()
    t.send(8 * 1024 * 1024)
    await vi.advanceTimersByTimeAsync(10_000)
    await t.drain(100 * 1024, 500, 5_000)
    expect(t.silent).toBe(false)
    // The network went: nothing more leaves.
    await vi.advanceTimersByTimeAsync(14_000)
    expect(t.silent).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(t.silent).toBe(true)
  })

  it('gives up after the limit with nothing heard, however its sending goes', async () => {
    const t = watched()
    t.send(64 * 1024 * 1024)
    await vi.advanceTimersByTimeAsync(10_000)
    await t.drain(100 * 1024, 500, 59_000)
    expect(t.silent).toBe(false)
    await t.drain(100 * 1024, 500, 2_000)
    expect(t.silent).toBe(true)
  })

  it('counts its wait from when the channel handed its ping on', async () => {
    const t = watched({ hold: true })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.pings).toBe(1)
    // The channel is still busy with a message before the ping, which leaves meanwhile.
    for (let spent = 0; spent < 8_000; spent += 500) {
      t.send(50 * 1024)
      await vi.advanceTimersByTimeAsync(500)
      t.buffered = 0
    }
    expect(t.silent).toBe(false)
    t.held.shift()!()
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(4_900)
    expect(t.silent).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(t.silent).toBe(true)
  })
})

describe('a keepalive while a long message comes in', () => {
  it('stays quiet while it hears, unless it speaks', async () => {
    const quiet = watched()
    const speaking = watched({ speak: true })
    for (let spent = 0; spent < 30_000; spent += 1_000) {
      quiet.keepalive.heard()
      speaking.keepalive.heard()
      await vi.advanceTimersByTimeAsync(1_000)
      quiet.buffered = 0
      speaking.buffered = 0
    }
    expect(quiet.pings).toBe(0)
    // Every ten seconds without a word of its own, so the other side hears it; their answers wait
    // behind what the other side sends, so they time nothing.
    expect(speaking.pings).toBe(3)
    expect(speaking.timed).toEqual([false, false, false])
    expect(speaking.silent).toBe(false)
  })
})

describe('Huli: a ping after the network changed', () => {
  it('gives up a connection that does not answer within the shorter wait', async () => {
    const t = watched()
    await vi.advanceTimersByTimeAsync(1_000)
    t.keepalive.pingNow(3_000)
    expect(t.pings).toBe(1)
    await vi.advanceTimersByTimeAsync(0)
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(2_999)
    expect(t.silent).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.silent).toBe(true)
  })

  it('keeps one that answers', async () => {
    const t = watched()
    t.keepalive.pingNow(3_000)
    await vi.advanceTimersByTimeAsync(0)
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(400)
    t.keepalive.heard()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(t.silent).toBe(false)
  })

  it('shortens the wait of a ping already out', async () => {
    const t = watched()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.pings).toBe(1)
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(1_000)
    t.keepalive.pingNow(1_000)
    expect(t.pings).toBe(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(t.silent).toBe(true)
  })
})

describe('two-tier waiting-request keepalive', () => {
  it("keeps the local network's waiting keepalive at 2s quiet -> ping -> 3s answer (5s hard drop)", () => {
    expect(DIRECT_WAITING_QUIET_MS).toBe(2_000)
    expect(DIRECT_WAITING_ANSWER_MS).toBe(3_000)
    expect(DEVICE_KEEPALIVE).toMatchObject({
      quietMs: 10_000,
      answerMs: 5_000,
      waitingQuietMs: 2_000,
      waitingAnswerMs: 3_000,
    })

    let pings = 0
    let earlyCompares = 0
    let silents = 0
    const keepalive = new Keepalive({
      ...DEVICE_KEEPALIVE,
      ping: () => {
        pings++
      },
      earlyCompare: () => earlyCompares++,
      silent: () => silents++,
    })

    keepalive.setWaiting(true)
    vi.advanceTimersByTime(1_999)
    expect(pings).toBe(0)
    expect(keepalive.pingPending).toBe(false)

    vi.advanceTimersByTime(1)
    expect(pings).toBe(1)
    expect(keepalive.pingPending).toBe(true)

    vi.advanceTimersByTime(2_999)
    expect(silents).toBe(0)
    expect(earlyCompares).toBe(0)

    vi.advanceTimersByTime(1)
    expect(silents).toBe(1)
    expect(earlyCompares).toBe(0)
    keepalive.stop()
  })

  it('uses 3s quiet -> ping -> 5s early compare -> 18s hard drop on a route off the local network', () => {
    expect(FAR_WAITING_QUIET_MS).toBe(3_000)
    expect(FAR_WAITING_EARLY_COMPARE_MS).toBe(2_000)
    expect(FAR_WAITING_ANSWER_MS).toBe(15_000)
    expect(DEVICE_FAR_KEEPALIVE).toEqual({
      quietMs: 10_000,
      answerMs: 12_000,
      waitingQuietMs: 3_000,
      waitingAnswerMs: 15_000,
      waitingEarlyCompareMs: 2_000,
    })

    let pings = 0
    let earlyCompares = 0
    let silents = 0
    const keepalive = new Keepalive({
      ...DEVICE_FAR_KEEPALIVE,
      ping: () => {
        pings++
      },
      earlyCompare: () => earlyCompares++,
      silent: () => silents++,
    })

    keepalive.setWaiting(true)
    vi.advanceTimersByTime(2_999)
    expect(pings).toBe(0)

    // 3s: ping sent.
    vi.advanceTimersByTime(1)
    expect(pings).toBe(1)
    expect(keepalive.pingPending).toBe(true)
    expect(earlyCompares).toBe(0)

    // 5s (2s after ping): non-destructive early compare fires, no hard drop yet.
    vi.advanceTimersByTime(1_999)
    expect(earlyCompares).toBe(0)
    vi.advanceTimersByTime(1)
    expect(earlyCompares).toBe(1)
    expect(silents).toBe(0)
    expect(keepalive.pingPending).toBe(true)

    // 18s (15s after ping): hard drop fires once, earlyCompare does not fire again.
    vi.advanceTimersByTime(12_999)
    expect(silents).toBe(0)
    vi.advanceTimersByTime(1)
    expect(silents).toBe(1)
    expect(earlyCompares).toBe(1)
    keepalive.stop()
  })

  it('cancels hard drop when traffic arrives between early compare (5s) and 18s', () => {
    let pings = 0
    let earlyCompares = 0
    let silents = 0
    const keepalive = new Keepalive({
      ...DEVICE_FAR_KEEPALIVE,
      ping: () => {
        pings++
      },
      earlyCompare: () => earlyCompares++,
      silent: () => silents++,
    })

    keepalive.setWaiting(true)
    vi.advanceTimersByTime(5_000)
    expect(pings).toBe(1)
    expect(earlyCompares).toBe(1)
    expect(silents).toBe(0)

    // Host finally replies at 16s, past what Kettu waits: the 18s check does not disconnect.
    vi.advanceTimersByTime(11_000)
    expect(silents).toBe(0)
    keepalive.heard()
    keepalive.setWaiting(false)
    expect(keepalive.pingPending).toBe(false)

    vi.advanceTimersByTime(3_000)
    expect(silents).toBe(0)
    keepalive.stop()
  })

  it('takes only the local network, SSH and the loopback for near', () => {
    for (const kind of ['lan', 'ssh'] as const) expect(deviceKeepalive(kind)).toBe(DEVICE_KEEPALIVE)
    // Tailscale may go through a relay in another country, whatever its address looks like.
    for (const kind of ['tailscale', 'relay', 'direct'] as const) {
      expect(deviceKeepalive(kind)).toBe(DEVICE_FAR_KEEPALIVE)
      expect(hostKeepalive(kind)).toBe(HOST_FAR_KEEPALIVE)
    }
    for (const kind of ['lan', 'ssh', 'loopback'] as const)
      expect(hostKeepalive(kind)).toBe(HOST_KEEPALIVE)
  })

  it('has the host wait longer than the device on the same route', () => {
    const wait = (t: { quietMs: number; answerMs: number }) => t.quietMs + t.answerMs
    expect(wait(HOST_KEEPALIVE)).toBeGreaterThan(wait(DEVICE_KEEPALIVE))
    expect(wait(HOST_FAR_KEEPALIVE)).toBeGreaterThan(wait(DEVICE_FAR_KEEPALIVE))
    expect(wait(HOST_FAR_KEEPALIVE)).toBeGreaterThan(FAR_WAITING_QUIET_MS + FAR_WAITING_ANSWER_MS)
  })

  it('does not immediately ping when entering waiting mode after partial idle time', () => {
    let pings = 0
    const keepalive = new Keepalive({
      ...DEVICE_FAR_KEEPALIVE,
      ping: () => {
        pings++
      },
      silent: () => {},
    })

    // Idle for 6s, then send a request: should wait 3s (until 9s), not ping at 6s.
    vi.advanceTimersByTime(6_000)
    keepalive.setWaiting(true)
    vi.advanceTimersByTime(2_999)
    expect(pings).toBe(0)
    vi.advanceTimersByTime(1)
    expect(pings).toBe(1)
    keepalive.stop()
  })

  it('sends a fresh ping on pingNow() even when a previous ping already received traffic', async () => {
    const t = watched()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.pings).toBe(1)
    t.buffered = 0
    await vi.advanceTimersByTimeAsync(200)
    // Answer arrives before the next scheduled check clears `out`.
    t.keepalive.heard()
    expect(t.keepalive.pingPending).toBe(false)
    // Calling pingNow() on foreground return must still send a fresh liveness ping.
    t.keepalive.pingNow()
    expect(t.pings).toBe(2)
    expect(t.keepalive.pingPending).toBe(true)
    t.keepalive.stop()
  })

  it('probes immediately via pingNow() once the previous ping was answered by heard()', () => {
    let pings = 0
    let silents = 0
    const keepalive = new Keepalive({
      quietMs: 10_000,
      answerMs: 5_000,
      ping: () => {
        pings++
      },
      silent: () => silents++,
    })

    // First idle ping goes at 10s and is answered 50ms later.
    vi.advanceTimersByTime(10_000)
    expect(pings).toBe(1)
    expect(keepalive.pingPending).toBe(true)

    vi.advanceTimersByTime(50)
    keepalive.heard()
    expect(keepalive.pingPending).toBe(false)

    // Network switch / wake happens 50ms later (well inside the old 5s answer window).
    vi.advanceTimersByTime(50)
    keepalive.pingNow()
    expect(pings).toBe(2)
    expect(keepalive.pingPending).toBe(true)

    // Repeated pingNow() calls while that probe is unanswered must not spam pings.
    keepalive.pingNow()
    vi.advanceTimersByTime(1_000)
    keepalive.pingNow()
    expect(pings).toBe(2)

    // Silence is detected answerMs after the new probe, not delayed to the next idle cycle.
    vi.advanceTimersByTime(3_999)
    expect(silents).toBe(0)
    vi.advanceTimersByTime(1)
    expect(silents).toBe(1)
    keepalive.stop()
  })

  it('tracks pingPending and prevents spam even when heard() and pingNow() occur in the same ms', () => {
    let pings = 0
    let silents = 0
    const keepalive = new Keepalive({
      quietMs: 10_000,
      answerMs: 5_000,
      ping: () => {
        pings++
      },
      silent: () => silents++,
    })

    vi.advanceTimersByTime(10_000)
    expect(pings).toBe(1)
    keepalive.heard()
    expect(keepalive.pingPending).toBe(false)

    // Same millisecond as heard(): first pingNow sends, second does not, and silence still fires.
    keepalive.pingNow()
    expect(pings).toBe(2)
    expect(keepalive.pingPending).toBe(true)
    keepalive.pingNow()
    expect(pings).toBe(2)

    vi.advanceTimersByTime(5_000)
    expect(silents).toBe(1)
    keepalive.stop()
  })

  it('switches to waitingQuietMs promptly when setWaiting(true) follows an answered ping', () => {
    let pings = 0
    let silents = 0
    const keepalive = new Keepalive({
      ...DEVICE_KEEPALIVE,
      ping: () => {
        pings++
      },
      silent: () => silents++,
    })

    // Idle ping at 10s, answered immediately at 10.05s.
    vi.advanceTimersByTime(10_000)
    expect(pings).toBe(1)
    vi.advanceTimersByTime(50)
    keepalive.heard()
    expect(keepalive.pingPending).toBe(false)

    // A request starts at 10.1s: waiting ping must fire after waitingQuietMs (2s), not wait
    // until the stale 15s idle answer check runs.
    vi.advanceTimersByTime(50)
    keepalive.setWaiting(true)
    vi.advanceTimersByTime(1_999)
    expect(pings).toBe(1)
    vi.advanceTimersByTime(1)
    expect(pings).toBe(2)

    // Silence follows waitingAnswerMs (3s) later.
    vi.advanceTimersByTime(2_999)
    expect(silents).toBe(0)
    vi.advanceTimersByTime(1)
    expect(silents).toBe(1)
    keepalive.stop()
  })
})
