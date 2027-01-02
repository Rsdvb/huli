// Keeping a connection's channel alive, from protocol version 3: a side that has heard nothing for
// a while asks with `ping`, the other answers `pong`, and silence after a ping ends the connection,
// which then drops as any other does. Both belong to the connection, not to the device session, so
// neither is counted, kept for resuming or acknowledged.
//
// A ping goes on the channel after whatever the side sent before it, and the other side can read
// it, or answer it, only once all of that has arrived: on a slow connection a large message takes
// longer than any answer's wait. So a ping's wait starts once it has left, and while what was sent
// before it is still leaving the connection counts as alive; anything at all from the other side
// answers a ping, and a side also pings when it has written nothing for a while, so the other side
// hears it while it only listens. None of this changes what goes on the wire.

import type { RouteKind } from './link-log'

/** The first version whose sides answer `ping` with `pong`. */
export const KEEPALIVE_VERSION = 3

/** Asks the other side to answer, after a quiet spell. */
export interface Ping {
  type: 'ping'
}

/** The answer to a ping. */
export interface Pong {
  type: 'pong'
}

export interface KeepaliveTimings {
  /** How long a side hears nothing before it pings. */
  quietMs: number
  /** How long it then waits for anything, once the ping left, before it gives the connection up. */
  answerMs: number
  /**
   * How long a ping still behind what its side sent before may see none of that leave before the
   * connection is given up; and how long it waits for an answer once it left behind a backlog,
   * which the network on the way may still hold ahead of it. STALL_MS when absent.
   */
  stallMs?: number
  /** The longest a ping waits for anything at all, however its sending goes. LIMIT_MS when absent. */
  limitMs?: number
  /** How long a side waiting on a request answer hears nothing before it pings. */
  waitingQuietMs?: number
  /** How long it then waits after that ping before giving the connection up. */
  waitingAnswerMs?: number
  /**
   * Optional delay after a waiting-request ping before triggering an early non-destructive path
   * comparison so a healthy standby or alternate relay can take over seamlessly.
   */
  waitingEarlyCompareMs?: number
}

/** LAN / SSH waiting-for-request-answer keepalive: 2s quiet -> ping -> 3s answer (5s drop). */
export const DIRECT_WAITING_QUIET_MS = 2_000
export const DIRECT_WAITING_ANSWER_MS = 3_000

/**
 * The same over a route that leaves the local network, a relay or Tailscale, whose packets may go
 * through another country: 3s quiet -> ping -> +2s compare (5s) -> 15s answer (18s drop).
 *
 * Huli: Kettu drops a relay after 9 s, and takes Tailscale for a direct route dropped after 5 s.
 * Measured on the owner's (2027-01-02), such a route lost one packet in five and nothing came for
 * several seconds at a time, which TCP gets over by itself: dropping there ended a live connection
 * every few minutes. The comparison still moves the session at 5 s once another route answers.
 */
export const FAR_WAITING_QUIET_MS = 3_000
export const FAR_WAITING_EARLY_COMPARE_MS = 2_000
export const FAR_WAITING_ANSWER_MS = 15_000
/** How long an idle connection over such a route waits for a ping's answer. */
export const FAR_ANSWER_MS = 12_000

/**
 * A device pings first, so on an idle connection one ping about every 10 s, and its answer, are all
 * that moves; the host pings only when its device has gone quiet longer.
 */
export const DEVICE_KEEPALIVE: KeepaliveTimings = {
  quietMs: 10_000,
  answerMs: 5_000,
  waitingQuietMs: DIRECT_WAITING_QUIET_MS,
  waitingAnswerMs: DIRECT_WAITING_ANSWER_MS,
}

/** For a route that leaves the local network: a relay, Tailscale, or a public address. */
export const DEVICE_FAR_KEEPALIVE: KeepaliveTimings = {
  quietMs: 10_000,
  answerMs: FAR_ANSWER_MS,
  waitingQuietMs: FAR_WAITING_QUIET_MS,
  waitingAnswerMs: FAR_WAITING_ANSWER_MS,
  waitingEarlyCompareMs: FAR_WAITING_EARLY_COMPARE_MS,
}

export const HOST_KEEPALIVE: KeepaliveTimings = { quietMs: 15_000, answerMs: 5_000 }
/** Longer than the device waits, so the device decides first and resumes at once. */
export const HOST_FAR_KEEPALIVE: KeepaliveTimings = { quietMs: 15_000, answerMs: 15_000 }

/**
 * Huli: the longest wait while the host still keeps the session, so one that just dropped comes
 * back within seconds of the route and not at the end of a grown backoff.
 */
export const KEPT_RETRY_MS = 5_000

/** Whether a route of `kind` stays on the local network, or on this computer as SSH's does. */
function near(kind: RouteKind | 'loopback'): boolean {
  return kind === 'lan' || kind === 'ssh' || kind === 'loopback'
}

/** How a device watches a connection over a route of `kind`. */
export function deviceKeepalive(kind: RouteKind): KeepaliveTimings {
  return near(kind) ? DEVICE_KEEPALIVE : DEVICE_FAR_KEEPALIVE
}

/** How a host watches one. */
export function hostKeepalive(kind: RouteKind | 'loopback'): KeepaliveTimings {
  return near(kind) ? HOST_KEEPALIVE : HOST_FAR_KEEPALIVE
}

/** A link through a proxy carries a few MB a second, or less; a backlog leaves within this. */
export const STALL_MS = 15_000
export const LIMIT_MS = 60_000

/** Bytes waiting on the transport when a ping is written, past which it waits behind a backlog. */
const BACKLOG_BYTES = 16 * 1024
/** How often a ping behind a backlog looks whether that still leaves, at most. */
const STEP_MS = 1_000
/**
 * How late a check may run before it looks once more before giving up: a process that was busy or
 * asleep runs its timers before it reads what came meanwhile.
 */
const LATE_MS = 1_000
const GRACE_MS = 1_000

/** Whether `value` is a ping or a pong, which only the connection reads. */
export function keepaliveMessage(value: unknown): 'ping' | 'pong' | null {
  const type = (value as { type?: unknown } | null)?.type
  return type === 'ping' || type === 'pong' ? type : null
}

/** What a connection tells its keepalive of each transport message as it passes. */
export interface TrafficWatcher {
  /** A transport message came from the other side, before it is read. */
  heard(): void
  /** A transport message of `bytes` was handed to the transport. */
  wrote(bytes: number): void
}

export interface KeepaliveOptions extends KeepaliveTimings {
  /**
   * Sends a ping; a promise it returns settles once the ping was handed to the transport. `timed`
   * is false for one that went while the other side was sending, whose answer may wait behind
   * what it sends, so its round trip says nothing of the route.
   */
  ping(timed: boolean): Promise<unknown> | void
  /** Nothing came within `answerMs` of a ping: the connection is to be ended. */
  silent(): void
  /** The bytes handed to the transport that have not left yet, as `Transport.buffered` says. */
  buffered?: () => number
  /**
   * Pings also once nothing was written for `quietMs`, so a side that waits longer than this one
   * does, as an older host, hears it while it only listens to a long message.
   */
  speak?: boolean
  /**
   * Called once per waiting-request ping if nothing arrived within `waitingEarlyCompareMs` of the
   * ping, allowing a non-destructive background path compare before `waitingAnswerMs` expires.
   */
  earlyCompare?(): void
  now?: () => number
}

/** The ping waiting for an answer. */
interface Out {
  /** When it was asked to go. */
  at: number
  /** The bytes written up to its end, once it was handed to the transport. */
  mark: number | null
  /** When it was seen to have left, from which its answer is waited for. */
  leftAt: number | null
  /** Whether it was written behind a backlog. */
  behind: boolean
  /** The bytes seen to have left at the last look, and when that last grew. */
  gone: number
  goneAt: number
  /** Whether a check that ran late gave it one more look. */
  graced: boolean
  /** How long its answer is waited for once it left. */
  answerMs: number
  /** When after `at` an early path compare runs, for a ping sent while waiting on an answer. */
  earlyMs: number | null
  earlyCompared: boolean
  /** True once any traffic has arrived since this ping was sent (avoids same-ms clock ties). */
  answered: boolean
}

/**
 * Watches one connection. Hearing something only notes the time, so a busy connection costs no
 * timer; the one timer checks what was heard since the ping, and a check that runs late, as in a
 * background tab or after a busy spell, looks once more before it ends a connection, so what came
 * meanwhile is read first.
 */
export class Keepalive implements TrafficWatcher {
  private heardAt: number
  private wroteAt: number
  private written = 0
  private out: Out | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private dueAt = 0
  private stopped = false
  private waiting = false
  private waitingSince: number | null = null
  private readonly stallMs: number
  private readonly limitMs: number

  constructor(private readonly options: KeepaliveOptions) {
    this.heardAt = this.now()
    this.wroteAt = this.heardAt
    this.stallMs = options.stallMs ?? Math.max(STALL_MS, options.answerMs)
    this.limitMs = options.limitMs ?? Math.max(LIMIT_MS, this.stallMs + options.answerMs)
    this.schedule(options.quietMs)
  }

  /** True while a ping is outstanding and nothing has been heard since it was sent. */
  get pingPending(): boolean {
    return this.out !== null && !this.out.answered
  }

  /** Switches between idle keepalive and shorter waiting-for-request-answer keepalive timings. */
  setWaiting(waiting: boolean): void {
    if (this.waiting === waiting) return
    this.waiting = waiting
    if (!waiting) {
      this.waitingSince = null
      return
    }
    const now = this.now()
    this.waitingSince = now
    if (this.stopped) return
    if (this.out !== null) {
      if (this.out.answered) this.out = null
      else return
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.schedule(Math.min(this.dueAt, this.waitingDue() ?? Infinity) - now)
  }

  /** Something came from the other side. */
  heard(): void {
    this.heardAt = this.now()
    if (this.out) this.out.answered = true
  }

  /** This side handed `bytes` to the transport. */
  wrote(bytes: number): void {
    this.written += bytes
    this.wroteAt = this.now()
  }

  /**
   * Pings now unless a ping is out, as after the network changed under the connection; silence
   * then ends it as after any ping, or after `answerMs` when given, as one on an interface that
   * went never answers.
   */
  pingNow(answerMs?: number): void {
    if (this.stopped) return
    const out = this.out
    if (out !== null) {
      if (out.answered) {
        this.out = null
      } else {
        // One out already waits no longer than asked now.
        if (answerMs !== undefined && answerMs < out.answerMs) {
          out.answerMs = answerMs
          if (this.timer) clearTimeout(this.timer)
          this.timer = null
          this.schedule(0)
        }
        return
      }
    }
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.sendPing(true, answerMs)
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private now(): number {
    return (this.options.now ?? Date.now)()
  }

  /** What the transport holds that has not left; a carrier that cannot tell holds nothing. */
  private buffered(): number {
    const bytes = this.options.buffered?.() ?? 0
    return Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  }

  /** The bytes that have left so far, as far as the transport tells. */
  private gone(): number {
    return this.written - this.buffered()
  }

  private schedule(ms: number): void {
    if (this.stopped) return
    const delay = Math.max(0, ms)
    this.dueAt = this.now() + delay
    this.timer = setTimeout(() => this.check(), delay)
  }

  /** When a side waiting on an answer pings, or null while it waits on none. */
  private waitingDue(): number | null {
    const { waitingQuietMs } = this.options
    if (!this.waiting || waitingQuietMs === undefined) return null
    return Math.max(this.heardAt, this.waitingSince ?? this.heardAt) + waitingQuietMs
  }

  private sendPing(timed: boolean, answerMs?: number): void {
    const at = this.now()
    const waiting = this.waiting && this.options.waitingAnswerMs !== undefined
    answerMs ??= waiting ? this.options.waitingAnswerMs! : this.options.answerMs
    const early = this.options.waitingEarlyCompareMs
    const earlyMs =
      waiting && this.options.earlyCompare && early !== undefined && early > 0 && early < answerMs
        ? early
        : null
    const out: Out = {
      at,
      mark: null,
      leftAt: null,
      behind: false,
      gone: this.gone(),
      goneAt: at,
      graced: false,
      answerMs,
      earlyMs,
      earlyCompared: false,
      answered: false,
    }
    this.out = out
    const sent = this.options.ping(timed) as Promise<unknown> | undefined
    // A send that failed ends the connection anyway.
    const placed = (): void => this.placed(out)
    if (sent) sent.then(placed, placed)
    else placed()
    this.schedule(earlyMs ?? answerMs)
  }

  /** The ping was handed to the transport: it has left once everything written so far has. */
  private placed(out: Out): void {
    if (this.out !== out || this.stopped) return
    out.mark = this.written
    if (this.buffered() > BACKLOG_BYTES) out.behind = true
    else out.leftAt = this.now()
  }

  private check(): void {
    this.timer = null
    if (this.stopped) return
    const now = this.now()
    const late = now - this.dueAt > LATE_MS
    const out = this.out
    if (out) {
      if (out.answered) this.out = null
      else return this.awaitAnswer(out, now, late)
    }
    const { quietMs } = this.options
    const unheard = now - this.heardAt
    const quiet = Math.max(unheard, this.options.speak ? now - this.wroteAt : 0)
    const waitingDue = this.waitingDue()
    if (quiet >= quietMs) return this.sendPing(unheard >= quietMs)
    if (waitingDue !== null && now >= waitingDue) return this.sendPing(true)
    this.schedule(Math.min(quietMs - quiet, (waitingDue ?? Infinity) - now))
  }

  private awaitAnswer(out: Out, now: number, late: boolean): void {
    const { answerMs } = out
    const limit = out.at + this.limitMs
    if (now >= limit) return this.giveUp(out, late)
    let earlyAt = Infinity
    if (out.earlyMs !== null && !out.earlyCompared) {
      if (now - out.at >= out.earlyMs) {
        out.earlyCompared = true
        this.options.earlyCompare?.()
        if (this.stopped || this.out !== out) return
      } else earlyAt = out.at + out.earlyMs
    }
    if (out.leftAt === null && out.mark !== null && this.gone() >= out.mark) out.leftAt = now
    if (out.leftAt === null) {
      // Behind what was sent before it: the connection is alive while that leaves.
      const gone = this.gone()
      if (gone > out.gone) {
        out.gone = gone
        out.goneAt = now
      }
      const stalled = out.goneAt + this.stallMs
      if (now >= stalled) return this.giveUp(out, late)
      const step = Math.min(answerMs, STEP_MS)
      return this.schedule(Math.min(stalled, limit, now + step, earlyAt) - now)
    }
    const answered = Math.min(
      limit,
      out.leftAt + (out.behind ? Math.max(answerMs, this.stallMs) : answerMs),
    )
    if (now >= answered) return this.giveUp(out, late)
    this.schedule(Math.min(answered, earlyAt) - now)
  }

  private giveUp(out: Out, late: boolean): void {
    if (late && !out.graced) {
      out.graced = true
      return this.schedule(Math.min(this.options.answerMs, GRACE_MS))
    }
    this.options.silent()
  }
}
