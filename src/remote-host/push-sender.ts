// Sends what the notifier decides through the push gateway: each push sealed to its device and
// signed with the host's key, posted with the account's access token, one device at a time so a
// withdrawal never overtakes the notification it withdraws. A newer push of the same subject
// replaces one still waiting; a gateway or network that fails is tried again later. The log says
// which device and why, never the content, the tokens or the target.

import {
  MAX_PUSH_BODY_TEXT,
  MAX_PUSH_TITLE,
  MAX_SEALED,
  PROGRESS_FORMAT,
  PUSH_PATH,
  decodeActivityKey,
  encodeSealed,
  pushRequestHeaders,
  pushTag,
  sealPush,
  type ApnsEnvironment,
  type GatewayPush,
  type DevicePush,
  type PushContent,
  type PushEvent,
  type PushRefusal,
} from '@shared/remote/push'
import { partsWithoutReply } from '@shared/attention-parts'
import { writeLog } from '@shared/log/process-log'
import { logDevicePush } from '@shared/log/requests'
import type { RelayKey } from '@shared/remote/relay'
import { cutText } from '@shared/whole-text'
import type { LogFn } from '../agent-host/storage'
import { publicKeyBytes } from './devices'
import { isReminderSubject, type PushJob } from './notifier'

export interface PushRetry {
  /** The first wait after a failure, doubling up to `maxMs`. */
  firstMs: number
  maxMs: number
  /** Tries of one push before it is given up. */
  attempts: number
}

/** Maximum age for a deferred `end` push awaiting an access token (matches iOS 8h Live Activity lifetime). */
export const DEFERRED_END_TTL_MS = 8 * 60 * 60_000
/** Maximum number of deferred `end` pushes retained across all devices while missing an access token. */
export const MAX_DEFERRED_ENDS = 64

const RETRY: PushRetry = { firstMs: 1000, maxMs: 60_000, attempts: 6 }

/** How long one request to the gateway may take. */
const REQUEST_TIMEOUT_MS = 15_000
const ROUTINE_SLOW_PUSH_MS = 2_000
/** Transient Live Activity pushes (`start`/`update`) older than this are dropped instead of retried. */
const MAX_TRANSIENT_ACTIVITY_AGE_MS = 45_000
/** APNs expiration TTL (seconds) for transient turn/routine completion alerts. */
export const TURN_ALERT_TTL_S = 10 * 60
/** APNs expiration TTL (seconds) for high-priority alerts (approvals, errors, limits, device requests). */
export const IMPORTANT_ALERT_TTL_S = 60 * 60

/** Chooses the APNs expiration window in seconds for an alert event. */
export function alertTtlSeconds(event: PushEvent): number {
  switch (event.kind) {
    case 'turn-ended':
    case 'routine-ended':
    case 'device-joined':
      return TURN_ALERT_TTL_S
    default:
      return IMPORTANT_ALERT_TTL_S
  }
}

/** A reminder's alert, a turn's end by kind, stays as long as a request's: it waits for the user. */
export function alertTtl(job: Pick<PushJob, 'subject'> & { event: PushEvent }): number {
  return isReminderSubject(job.subject) ? IMPORTANT_ALERT_TTL_S : alertTtlSeconds(job.event)
}

/** Which of a device's tokens a push went to, which Apple may say is gone. */
export type PushTokenKind = 'device' | 'activity-start' | 'activity-update' | 'activity-progress'

/** Outcome returned synchronously by `PushSender.send`. */
export type PushSendResult =
  'queued' | 'deferred' | 'duplicate' | 'no-token' | 'signed-out' | 'dropped'

/** Why a deferred `end` push was dropped without being sent. */
export type DeferredEndDropReason = 'expired' | 'evicted' | 'signed-out'

export interface PushSenderOptions {
  /** The gateway's origin. */
  url: string
  key: RelayKey
  /** The host's id, derived from `key`. */
  hostId: string
  hostName(): string
  /** The account's access token, or null while the host is not signed in. */
  token(): string | null
  /** True when the user has explicitly signed out, so deferred `end` pushes are not kept or replayed. */
  signedOut?(): boolean
  /** A device's key and notifications, or null when it is gone. */
  device(id: string): { publicKey: string; push: DevicePush; guestAccount?: string } | null
  /** Apple no longer takes one of the device's tokens. */
  unregistered(deviceId: string, token: PushTokenKind, tokenValue?: string): void
  /** Re-validates a job right before sending or retrying; returning false drops it. */
  shouldSend?(job: PushJob, ageMs: number): boolean
  /** Called when a Live Activity `start` job is dropped or cancelled before reaching APNs. */
  activityStartNotSent?(job: PushJob): void
  /** Called when a previously deferred `end` job is moved into the active send queue. */
  deferredEndQueued?(job: PushJob, tokenValue: string): void
  /** Called when a deferred `end` job expires, is evicted past the cap, or is cleared on sign-out. */
  deferredEndDropped?(job: PushJob, tokenValue: string, reason: DeferredEndDropReason): void
  log: LogFn
  fetch?: typeof fetch
  now?: () => number
  retry?: Partial<PushRetry>
}

interface Entry {
  job: PushJob
  /**
   * Cancellation key: notification subject tag, a Live Activity's start or update (`activity` or
   * `progress`), or a token-scoped end (`activity-end:<token>`, `progress-end:<token>`), which a
   * newer start or update never cancels.
   */
  key: string
  token: { kind: PushTokenKind; token: string; environment: ApnsEnvironment }
  /** Enqueue timestamp in ms, kept as the sealed content's `at` and latency baseline. */
  queuedAt: number
  cancelled: boolean
  /** True once the gateway accepted this entry with a 2xx response. */
  delivered: boolean
  /** True while a gateway fetch is in flight or terminated without a definitive HTTP refusal. */
  uncertainDelivery: boolean
  /** Ensures `activityStartNotSent` is invoked at most once for an entry. */
  notifiedNotSent: boolean
  /** Aborts an in-flight request or retry backoff when superseded or explicitly cancelled. */
  abort: AbortController
}

/** Huli: a push of either Live Activity, of what waits or of the turn it follows. */
type ActivityJob = Extract<PushJob, { type: 'activity' | 'progress' }>

/** An `end` push that waits for the host to have an access token again. */
interface DeferredEnd {
  deviceId: string
  key: string
  job: ActivityJob
  token: Entry['token']
  queuedAt: number
  /** True when the job had already entered the active queue (and dropped its device token) before losing the access token. */
  tokenAlreadyDropped: boolean
}

const isActivityJob = (job: PushJob): job is ActivityJob =>
  job.type === 'activity' || job.type === 'progress'

const isEndJob = (job: PushJob): job is ActivityJob => isActivityJob(job) && job.action === 'end'

const deferredMapKey = (deviceId: string, key: string): string => `${deviceId}\n${key}`

/** Huli: the tokens Apple refused that are remembered, so none of them is pushed to again. */
const MAX_REFUSED = 256

const activityEndKey = (type: 'activity' | 'progress', token: string): string =>
  `${type}-end:${token}`

/** Why a try failed: to try again, maybe after a wait the gateway asked for, or to give up. */
type Failure = { retry: true; afterMs: number | null; reason: string } | { retry: false }

export function clip(text: string, max: number): string {
  return text.length > max ? `${cutText(text, max - 1)}…` : text
}

const REFUSALS: readonly string[] = [
  'malformed',
  'unauthorized',
  'signed_out',
  'unregistered',
  'too_big',
  'too_many',
  'apns',
  'unavailable',
] satisfies PushRefusal[]

export class PushSender {
  private readonly queues = new Map<string, Entry[]>()
  /** Per device, the entry being sent or waiting to retry, which a newer one of its key aborts. */
  private readonly active = new Map<string, Entry>()
  private readonly deferredEnds = new Map<string, DeferredEnd>()
  private deferredExpiryTimer: NodeJS.Timeout | null = null
  private readonly running = new Set<string>()
  private readonly retry: PushRetry
  private readonly now: () => number
  private readonly fetch: typeof fetch
  private signedOutLogged = false
  private stopped = false
  /**
   * Huli: tokens Apple said it no longer takes. A device that hands one over again (its app keeps
   * the token it had, or reports an activity that ended) is pushed nothing on it, so a refused
   * token costs one request, not one per change or per connection.
   */
  private readonly refused = new Set<string>()
  private readonly timers = new Set<NodeJS.Timeout>()

  constructor(private readonly options: PushSenderOptions) {
    this.retry = { ...RETRY, ...options.retry }
    this.now = options.now ?? Date.now
    this.fetch = options.fetch ?? fetch
  }

  /** Queues a push for its device; the token it goes to is the one the device has now. */
  send(job: PushJob): PushSendResult {
    const notifyStartNotSent = (): void => {
      if (job.type === 'activity' && job.action === 'start') {
        this.options.activityStartNotSent?.(job)
      }
    }
    if (this.stopped) {
      notifyStartNotSent()
      return 'dropped'
    }
    const device = this.options.device(job.deviceId)
    const token = device && tokenOf(device.push, job)
    if (!device || !token || this.refused.has(token.token)) {
      notifyStartNotSent()
      return 'dropped'
    }
    // An activity that goes on supersedes a deferred `end` of the same token.
    if (isActivityJob(job) && job.action === 'update') {
      this.dropDeferredKey(job.deviceId, activityEndKey(job.type, token.token))
    }
    if (!this.options.token()) {
      if (!this.signedOutLogged) {
        this.options.log(
          'info',
          'Not signed in to a Kettu account, so devices get no notifications',
        )
        this.signedOutLogged = true
      }
      notifyStartNotSent()
      if (this.isSignedOut()) {
        this.clearDeferred('signed-out')
        return 'signed-out'
      }
      if (isEndJob(job)) {
        this.cancel(job.deviceId, job.type)
        const key = activityEndKey(job.type, token.token)
        if (this.hasPendingKey(job.deviceId, key)) return 'duplicate'
        if (this.deferEnd(job.deviceId, key, job, token, this.now(), false)) return 'deferred'
      }
      return 'no-token'
    }
    this.signedOutLogged = false
    if (this.deferredEnds.size > 0) this.flushDeferred()
    return this.enqueue(job, token)
  }

  /** Replays deferred `end` pushes once an access token is available again. */
  tokenChanged(): void {
    if (this.stopped) return
    if (this.isSignedOut()) {
      this.clearDeferred('signed-out')
      return
    }
    this.pruneDeferredEnds()
    if (!this.options.token()) return
    this.signedOutLogged = false
    this.flushDeferred()
  }

  /** Discards deferred `end` pushes when the user signs out or switches accounts. */
  accountChanged(): void {
    this.clearDeferred('signed-out')
  }

  /** Removes deferred `end` pushes for a removed device without invoking drop callbacks. */
  forget(deviceId: string): void {
    this.deleteDeferred((entry) => entry.deviceId === deviceId)
  }

  /** Drops deferred `end` pushes whose tokens are no longer registered on `deviceId`. */
  pruneDeviceDeferred(deviceId: string): void {
    const device = this.options.device(deviceId)
    this.deleteDeferred(
      (entry) =>
        entry.deviceId === deviceId &&
        !entry.tokenAlreadyDropped &&
        (!device || tokenOf(device.push, entry.job)?.token !== entry.token.token),
    )
  }

  private enqueue(job: PushJob, token: Entry['token']): 'queued' | 'duplicate' {
    let key: string
    if (isActivityJob(job)) {
      // An end supersedes pending pushes of its activity, but never aborts an earlier end; a newer
      // start or update replaces older ones without touching an end on its way.
      this.cancel(job.deviceId, job.type)
      key = job.action === 'end' ? activityEndKey(job.type, token.token) : job.type
      if (job.action === 'end' && this.hasPendingKey(job.deviceId, key)) return 'duplicate'
    } else {
      key = `tag:${job.subject}`
      this.cancel(job.deviceId, key)
    }
    const queue = this.queues.get(job.deviceId) ?? []
    queue.push({
      job,
      key,
      token,
      queuedAt: this.now(),
      cancelled: false,
      delivered: false,
      uncertainDelivery: false,
      notifiedNotSent: false,
      abort: new AbortController(),
    })
    this.queues.set(job.deviceId, queue)
    void this.run(job.deviceId)
    return 'queued'
  }

  private isSignedOut(): boolean {
    return this.options.signedOut?.() === true
  }

  private deleteDeferred(gone: (entry: DeferredEnd) => boolean): void {
    let changed = false
    for (const [mapKey, entry] of this.deferredEnds) {
      if (!gone(entry)) continue
      this.deferredEnds.delete(mapKey)
      changed = true
    }
    if (changed) this.scheduleDeferredExpiry()
  }

  private dropDeferredKey(deviceId: string, key: string): void {
    if (this.deferredEnds.delete(deferredMapKey(deviceId, key))) this.scheduleDeferredExpiry()
  }

  /** Keeps an `end` until the host has an access token again; false when it is not kept. */
  private deferEnd(
    deviceId: string,
    key: string,
    job: ActivityJob,
    token: Entry['token'],
    queuedAt: number,
    tokenAlreadyDropped: boolean,
  ): boolean {
    const mapKey = deferredMapKey(deviceId, key)
    const hadBeforePrune = this.deferredEnds.has(mapKey)
    this.pruneDeferredEnds()
    if (this.stopped || this.isSignedOut()) return false
    const existing = this.deferredEnds.get(mapKey)
    // If this very entry just expired during pruning, do not re-defer it with a fresh timestamp.
    if (hadBeforePrune && !existing) return false
    if (existing) {
      // Keep the original queuedAt so repeated triggers cannot extend the TTL indefinitely.
      existing.job = job
      existing.tokenAlreadyDropped ||= tokenAlreadyDropped
      return true
    }
    while (this.deferredEnds.size >= MAX_DEFERRED_ENDS) {
      const [oldestKey, oldest] = this.deferredEnds.entries().next().value!
      this.deferredEnds.delete(oldestKey)
      if (!oldest.tokenAlreadyDropped) {
        this.options.deferredEndDropped?.(oldest.job, oldest.token.token, 'evicted')
      }
    }
    this.deferredEnds.set(mapKey, { deviceId, key, job, token, queuedAt, tokenAlreadyDropped })
    this.scheduleDeferredExpiry()
    return true
  }

  private pruneDeferredEnds(): void {
    const now = this.now()
    for (const [mapKey, entry] of [...this.deferredEnds]) {
      if (now - entry.queuedAt < DEFERRED_END_TTL_MS) continue
      this.deferredEnds.delete(mapKey)
      if (!entry.tokenAlreadyDropped) {
        this.options.deferredEndDropped?.(entry.job, entry.token.token, 'expired')
      }
    }
    this.scheduleDeferredExpiry()
  }

  /** Empties the deferred ends, for the caller to send or let go. */
  private takeDeferred(): DeferredEnd[] {
    const entries = [...this.deferredEnds.values()]
    this.deferredEnds.clear()
    this.scheduleDeferredExpiry()
    return entries
  }

  private clearDeferred(reason: DeferredEndDropReason): void {
    for (const entry of this.takeDeferred()) {
      if (!entry.tokenAlreadyDropped) {
        this.options.deferredEndDropped?.(entry.job, entry.token.token, reason)
      }
    }
  }

  private flushDeferred(): void {
    if (this.stopped || !this.options.token()) return
    if (this.isSignedOut()) {
      this.clearDeferred('signed-out')
      return
    }
    this.pruneDeferredEnds()
    for (const { deviceId, job, token, tokenAlreadyDropped } of this.takeDeferred()) {
      const device = this.options.device(deviceId)
      if (!device || this.refused.has(token.token)) continue
      if (!tokenAlreadyDropped && tokenOf(device.push, job)?.token !== token.token) continue
      this.enqueue(job, token)
      if (!tokenAlreadyDropped) this.options.deferredEndQueued?.(job, token.token)
    }
  }

  private scheduleDeferredExpiry(): void {
    if (this.deferredExpiryTimer) clearTimeout(this.deferredExpiryTimer)
    this.deferredExpiryTimer = null
    if (this.stopped || this.deferredEnds.size === 0) return
    const earliest = Math.min(...[...this.deferredEnds.values()].map((entry) => entry.queuedAt))
    const timer = setTimeout(
      () => {
        this.deferredExpiryTimer = null
        this.pruneDeferredEnds()
      },
      Math.max(0, earliest + DEFERRED_END_TTL_MS - this.now()),
    )
    timer.unref?.()
    this.deferredExpiryTimer = timer
  }

  /** Huli: whether Apple refused the token, which is then pushed to no more. */
  isRefused(token: string): boolean {
    return this.refused.has(token)
  }

  private refuse(token: string): void {
    this.refused.delete(token)
    this.refused.add(token)
    for (const old of this.refused) {
      if (this.refused.size <= MAX_REFUSED) break
      this.refused.delete(old)
    }
  }

  /** Immediately cancels queued and in-flight entries matching `key` for a device. */
  cancel(deviceId: string, key: string): void {
    this.dropDeferredKey(deviceId, key)
    const queue = this.queues.get(deviceId)
    if (queue) {
      for (const entry of queue) {
        if (entry.key === key && !entry.cancelled) {
          entry.cancelled = true
          entry.abort.abort()
          // Queued entries have never started a gateway request, so unsent starts can be cleared now.
          if (
            entry.job.type === 'activity' &&
            entry.job.action === 'start' &&
            !entry.notifiedNotSent
          ) {
            entry.notifiedNotSent = true
            this.options.activityStartNotSent?.(entry.job)
          }
        }
      }
    }
    const current = this.active.get(deviceId)
    if (current?.key === key && !current.cancelled) {
      current.cancelled = true
      current.abort.abort()
    }
  }

  private hasPendingKey(deviceId: string, key: string): boolean {
    const current = this.active.get(deviceId)
    if (current && !current.cancelled && current.key === key) return true
    const queue = this.queues.get(deviceId)
    return Boolean(queue?.some((entry) => !entry.cancelled && entry.key === key))
  }

  /** Ends every wait; what is queued is dropped. */
  stop(): void {
    this.stopped = true
    for (const entry of this.active.values()) {
      entry.cancelled = true
      entry.abort.abort()
    }
    this.active.clear()
    this.takeDeferred()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    this.queues.clear()
  }

  private async run(deviceId: string): Promise<void> {
    if (this.running.has(deviceId)) return
    this.running.add(deviceId)
    try {
      for (;;) {
        const queue = this.queues.get(deviceId)
        const entry = queue?.shift()
        if (!entry) break
        if (!entry.cancelled) await this.deliver(deviceId, entry)
      }
    } finally {
      this.running.delete(deviceId)
      if (this.queues.get(deviceId)?.length === 0) this.queues.delete(deviceId)
    }
  }

  private async deliver(deviceId: string, entry: Entry): Promise<void> {
    this.active.set(deviceId, entry)
    try {
      for (let attempt = 1; ; attempt++) {
        if (entry.cancelled || this.stopped) return
        const ageMs = Math.max(0, this.now() - entry.queuedAt)
        // A start or update of the activity of what waits that got old while retried is dropped.
        if (
          entry.job.type === 'activity' &&
          entry.job.action !== 'end' &&
          ageMs > MAX_TRANSIENT_ACTIVITY_AGE_MS
        ) {
          return
        }
        if (this.options.shouldSend && !this.options.shouldSend(entry.job, ageMs)) return
        const failure = await this.attempt(deviceId, entry, attempt).catch(
          (error: unknown): Failure => {
            if (entry.cancelled || this.stopped || entry.abort.signal.aborted) {
              return { retry: false }
            }
            return {
              retry: true,
              afterMs: null,
              reason: (error as Error)?.name === 'TimeoutError' ? 'no answer' : 'unreachable',
            }
          },
        )
        if (!failure) return
        if (!failure.retry || entry.cancelled || this.stopped) return
        if (attempt >= this.retry.attempts) {
          this.options.log(
            'warn',
            `Gave up a notification for device ${deviceId} after ${attempt} tries: ${failure.reason}`,
          )
          return
        }
        const backoff = Math.min(this.retry.maxMs, this.retry.firstMs * 2 ** (attempt - 1))
        await this.wait(Math.min(this.retry.maxMs, failure.afterMs ?? backoff), entry.abort.signal)
      }
    } finally {
      if (this.active.get(deviceId) === entry) this.active.delete(deviceId)
      if (
        !this.stopped &&
        entry.job.type === 'activity' &&
        entry.job.action === 'start' &&
        !entry.delivered &&
        !entry.uncertainDelivery &&
        !entry.notifiedNotSent
      ) {
        entry.notifiedNotSent = true
        this.options.activityStartNotSent?.(entry.job)
      }
    }
  }

  private wait(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.timers.delete(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      timer.unref?.()
      this.timers.add(timer)
      signal.addEventListener('abort', done, { once: true })
    })
  }

  /** One try: null once the gateway took it, or why not. */
  private async attempt(
    deviceId: string,
    entry: Entry,
    attemptNumber: number,
  ): Promise<Failure | null> {
    const device = this.options.device(deviceId)
    const accessToken = this.options.token()
    if (!device) return { retry: false }
    if (!accessToken) {
      if (isEndJob(entry.job)) {
        this.deferEnd(deviceId, entry.key, entry.job, entry.token, entry.queuedAt, true)
      }
      return { retry: false }
    }
    const devicePublicKey = publicKeyBytes(device.publicKey)
    if (!devicePublicKey) return { retry: false }
    const push = await this.gatewayPush(entry.job, device.push, devicePublicKey, entry.queuedAt)
    if (entry.cancelled || this.stopped) return { retry: false }
    if (!push) {
      this.options.log('warn', `A notification for device ${deviceId} is too long to send`)
      return { retry: false }
    }
    const { url, key, hostId } = this.options
    const body = JSON.stringify({
      time: this.now(),
      token: entry.token.token,
      environment: entry.token.environment,
      push,
      // Huli: a Kite Cloud guest's phone is reached as the guest's.
      ...(device.guestAccount ? { account: device.guestAccount } : {}),
    })
    const headers = await pushRequestHeaders(key, url, hostId, body, accessToken)
    if (entry.cancelled || this.stopped) return { retry: false }
    const sentAt = this.now()
    entry.uncertainDelivery = true
    const response = await this.fetch(`${url}${PUSH_PATH}`, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.any([AbortSignal.timeout(REQUEST_TIMEOUT_MS), entry.abort.signal]),
    })
    if (response.ok) {
      entry.delivered = true
      entry.uncertainDelivery = false
      const acceptedAt = this.now()
      const timing = {
        device: deviceId,
        kind: entry.job.type,
        ms: Math.max(0, Math.round(acceptedAt - entry.queuedAt)),
        gatewayMs: Math.max(0, Math.round(acceptedAt - sentAt)),
        attempts: attemptNumber,
      }
      if (entry.job.type === 'alert' || attemptNumber > 1 || timing.ms >= ROUTINE_SLOW_PUSH_MS) {
        logDevicePush(timing)
      } else {
        writeLog('debug', 'request', 'push accepted', timing)
      }
      return null
    }
    entry.uncertainDelivery = false
    const { refusal, apns } = await refusalOf(response)
    if (response.status === 410 || refusal === 'unregistered') {
      // Which token and why, from a gateway that says Apple's reason: BadDeviceToken is a token of
      // the other APNs environment, Unregistered one the app or the activity gave up.
      this.options.log(
        'info',
        `Apple no longer takes the ${entry.token.kind} token (${entry.token.environment}) of device ${deviceId}${apns ? `: ${apns}` : ''}`,
      )
      this.refuse(entry.token.token)
      this.options.unregistered(deviceId, entry.token.kind, entry.token.token)
      return { retry: false }
    }
    if (refusal === 'signed_out') this.clearDeferred('signed-out')
    const reason = refusal ?? `status ${response.status}`
    if (response.status === 429 || response.status >= 500) {
      return { retry: true, afterMs: retryAfter(response), reason }
    }
    this.options.log(
      'warn',
      `The push gateway refused a notification for device ${deviceId}: ${reason}`,
    )
    return { retry: false }
  }

  /** The push as the gateway takes it, its content sealed to the device; null when too long. */
  private async gatewayPush(
    job: PushJob,
    push: DevicePush,
    devicePublicKey: Uint8Array,
    at: number,
  ): Promise<GatewayPush | null> {
    const { hostId, key } = this.options
    const details = push.choices.details
    // Live Activity envelopes are sealed to the device's dedicated Live Activity key when it
    // names one, else to its own key, as older phones (and Kite's so far) read them.
    const recipientKey =
      job.type === 'activity' || job.type === 'progress'
        ? (decodeActivityKey(push.target?.activity?.key) ?? devicePublicKey)
        : devicePublicKey
    const tag = await pushTag(recipientKey, hostId, job.subject)
    const contentAt = job.type === 'alert' ? (job.occurredAt ?? at) : at
    const base = {
      v: 1 as const,
      host: hostId,
      hostName: this.options.hostName(),
      at: contentAt,
      tag,
    }
    const seal = async (content: PushContent): Promise<string | null> => {
      const sealed = encodeSealed(await sealPush(content, recipientKey, key))
      return sealed.length <= MAX_SEALED ? sealed : null
    }
    switch (job.type) {
      case 'alert': {
        // Answering from a notification asks to see what it answers.
        const event = details ? job.event : withoutActions(job.event)
        // A text that is cut or left out no longer says what its Allow once would allow.
        const unsaid = withoutAllowing(event)
        const text = details
          ? { title: clip(job.title, MAX_PUSH_TITLE), body: clip(job.body, MAX_PUSH_BODY_TEXT) }
          : {}
        const said = job.body.length > MAX_PUSH_BODY_TEXT ? unsaid : event
        // The parts repeat the text, so they go first where both do not fit. A text too long once
        // sealed goes without it, as with details off.
        let sealed: string | null = null
        for (const next of fewerParts(said)) {
          sealed = await seal({ ...base, ...text, ...next })
          if (sealed) break
        }
        sealed ??= await seal({ ...base, ...withoutParts(unsaid) })
        return sealed ? { type: 'alert', sealed, collapse: tag, ttl: alertTtl(job) } : null
      }
      case 'background': {
        const sealed = await seal({ ...base, ...job.event })
        return sealed ? { type: 'background', sealed } : null
      }
      case 'activity': {
        const state: PushContent = {
          ...base,
          ...(details && job.title ? { title: clip(job.title, MAX_PUSH_TITLE) } : {}),
          kind: 'waiting',
          count: job.count,
          ...(job.sessionId ? { sessionId: job.sessionId } : {}),
        }
        const sealed = await seal(state)
        if (!sealed) return null
        if (job.action === 'end') return { type: 'liveactivity', event: 'end', sealed }
        const stale = job.staleS
        if (job.action === 'update') {
          return {
            type: 'liveactivity',
            event: 'update',
            sealed,
            stale,
            ...(job.low ? { low: true as const } : {}),
          }
        }
        const attributes = await seal({ ...base, kind: 'activity' })
        return attributes
          ? { type: 'liveactivity', event: 'start', sealed, attributes, stale }
          : null
      }
      case 'progress': {
        const { title, step, plan, ...rest } = job.state
        const quiet: PushContent = {
          ...base,
          kind: 'progress',
          format: PROGRESS_FORMAT,
          ...rest,
          ...(plan ? { plan: { done: plan.done, total: plan.total } } : {}),
        }
        const full: PushContent = {
          ...quiet,
          ...(title ? { title: clip(title, MAX_PUSH_TITLE) } : {}),
          ...(step ? { step: clip(step, MAX_PUSH_BODY_TEXT) } : {}),
          ...(plan?.current
            ? { plan: { ...plan, current: clip(plan.current, MAX_PUSH_TITLE) } }
            : {}),
        }
        // Texts too long once sealed go, as with details off.
        const sealed = (await seal(full)) ?? (await seal(quiet))
        if (!sealed) return null
        const { staleS, lingerS } = job
        if (job.action === 'end') {
          return { type: 'liveactivity', event: 'end', sealed, dismiss: lingerS }
        }
        if (job.action === 'update') {
          return {
            type: 'liveactivity',
            event: 'update',
            sealed,
            stale: staleS,
            ...(job.low ? { low: true as const } : {}),
          }
        }
        const attributes = await seal({
          ...base,
          kind: 'activity',
          progress: true,
          sessionId: job.state.sessionId,
        })
        return attributes
          ? { type: 'liveactivity', event: 'start', sealed, attributes, stale: staleS }
          : null
      }
    }
  }
}

/** The event without the answers that allow a request, for a push that does not say all of it. */
function withoutAllowing(event: PushEvent): PushEvent {
  if (event.kind !== 'permission') return event
  const kept = { ...event }
  delete kept.actions
  if (kept.quickOptions?.target !== 'question') delete kept.quickOptions
  return kept
}

/** The event without what its text is made of. */
export function withoutParts(event: PushEvent): PushEvent {
  if (!('parts' in event)) return event
  const kept = { ...event }
  delete kept.parts
  return kept
}

/** The event with all of its parts, then with fewer, then with none, for the first that fits. */
function fewerParts(event: PushEvent): PushEvent[] {
  const without = withoutParts(event)
  if (!('parts' in event) || !event.parts) return [without]
  const parts = partsWithoutReply(event.parts)
  return parts ? [event, { ...event, parts }, without] : [event, without]
}

/** The event without details/answers that require showing content on the Lock Screen. */
export function withoutActions(event: PushEvent): PushEvent {
  switch (event.kind) {
    case 'permission': {
      const { kind, sessionId, requestId, actionKind } = event
      return {
        kind,
        sessionId,
        ...(requestId === undefined ? {} : { requestId }),
        // Only the question mark stays, so a private notification tells a question from a request.
        ...(actionKind === 'question' ? { actionKind } : {}),
      }
    }
    case 'turn-ended':
      return { kind: 'turn-ended', sessionId: event.sessionId }
    case 'error':
      return { kind: 'error', sessionId: event.sessionId }
    case 'routine-ended':
      return { kind: 'routine-ended', sessionId: event.sessionId }
    default:
      return event
  }
}

/** The token a push goes to: the device's, or its Live Activity's; null when it has none. */
function tokenOf(push: DevicePush, job: PushJob): Entry['token'] | null {
  const target = push.target
  if (!target) return null
  const { environment } = target.apns
  if (job.type === 'alert' || job.type === 'background') {
    return { kind: 'device', token: target.apns.token, environment }
  }
  if (job.action === 'start') {
    const token = target.activity?.start
    return token ? { kind: 'activity-start', token, environment } : null
  }
  const token = job.type === 'activity' ? target.activity?.update : target.activity?.progress?.token
  if (!token) return null
  const kind = job.type === 'activity' ? 'activity-update' : 'activity-progress'
  return { kind, token, environment }
}

/** Apple's reasons a gateway may pass on, which the log names. */
const APNS_REASON = /^[A-Za-z]{1,40}$/

async function refusalOf(
  response: Response,
): Promise<{ refusal: PushRefusal | null; apns: string | null }> {
  try {
    const { error, apns } = (await response.json()) as { error?: unknown; apns?: unknown }
    return {
      refusal:
        typeof error === 'string' && REFUSALS.includes(error) ? (error as PushRefusal) : null,
      apns: typeof apns === 'string' && APNS_REASON.test(apns) ? apns : null,
    }
  } catch {
    return { refusal: null, apns: null }
  }
}

/** The wait a 429 or 503 asks for in seconds, as milliseconds; null when it asks none. */
export function retryAfter(response: Response): number | null {
  const value = Number(response.headers.get('Retry-After'))
  return Number.isFinite(value) && value > 0 ? value * 1000 : null
}
