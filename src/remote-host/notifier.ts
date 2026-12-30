// When the host notifies its devices through the push gateway, decided from what the agent host
// reports: a request starts waiting, a turn ends out of view, a turn or a routine fails, a
// routine's run ends, a plan window nears its end. Each device's choices decide what it hears; one that shows the session in
// front hears nothing of it; while the user is at the desktop app, its own notifications tell them
// and devices that want it only while the user is away wait until they leave. A session's
// notifications merge into one, and one that no longer applies, a request answered elsewhere or a
// turn seen since, is withdrawn. Requests that wait also drive each device's Live Activity.
//
// A device may also have a Live Activity follow a session's turn: one it started itself, whose
// token it hands over, or one the host starts by push for a turn that starts while the device is
// away, when it asked for that. While the device is connected in front it keeps the activity
// itself; otherwise the host keeps it up to date, within Apple's budget: a change that needs the
// user or a new session at once, another phase at most every 10 s and other details every 20 s,
// those as low-priority updates, a renewal before the state goes stale, and a last state that stays
// a while once nothing runs.
//
// Devices joining the host are notices of their own: a device of the account that asks to be
// added, until it is answered, and a device that joined, to every device that is not in front.
//
// Huli: what keeps a busy host from flooding a phone. A sub-session's or sub-agent's turn is not a
// turn of the user's (its parent's end tells them). A subject the device heard of a moment ago
// waits out a cooldown before it hears of it again, and a device hears at most so many notices a
// minute; what comes meanwhile merges into one that goes once it may. Requests that wait are never
// held back. A turn the device itself started a moment ago, while the app is still open, ends
// without a notification: the user is looking.

import type { AttentionParts } from '@shared/attention-parts'
import type { SessionProgress } from '@shared/host-control'
import type {
  DevicePush,
  NotificationChoices,
  ProgressPhase,
  ProgressState,
  PushActions,
  PushEvent,
  PushQuestion,
} from '@shared/remote/push'

export type AttentionKind =
  | 'permission'
  | 'turn-ended'
  | 'error'
  | 'routine-ended'
  | 'routine-paused'
  | 'plan-limit'
  | 'limit-resumed'
  | 'stalled'
  | 'note'

/** What the agent host says needs the user, as the remote host hears it from its parent. */
export interface Attention {
  kind: AttentionKind
  /** Every kind but `routine-paused` and `plan-limit`, which name their agent instead. */
  sessionId?: string
  agentId?: string
  /** A `plan-limit`'s window, and whether it crossed 90% used or ran out. */
  window?: string
  limitLevel?: 'warning' | 'reached'
  /** The files a turn that ended changed. */
  changedFiles?: number
  /** A session's reminder came due: told as a request that waits is, until it is handled. */
  reminder?: boolean
  /** Inbox summary item opened when tapping an auto-archive completion notification. */
  inboxItemId?: string
  title: string
  body: string
  /** What the title and body are made of. */
  parts?: AttentionParts
  /** The request that waits, which the waiting list names until it is answered or withdrawn. */
  requestId?: string
  /** The one-time answers a notification may offer, when the request fits in one. */
  actions?: PushActions
  /** The ask's only question, when a notification may answer it. */
  question?: PushQuestion
  /** The request's kind for the notification: a command, an edit, a review or a question. */
  actionKind?: 'execute' | 'edit' | 'review' | 'question'
  /** The session was in front of a window or a device when this happened. */
  inFront: boolean
  /** Whether a local desktop window (non-device port) had the session in front then. */
  localInFront?: boolean
  /** The devices that had it in front then. */
  devices: string[]
  /** Huli: a sub-session's, sub-agent's or workflow step's turn, not one the user started. */
  subtask?: boolean
}

/** A push for the sender to seal, sign and send. */
export type PushJob = {
  deviceId: string
  /** What the notification's tag is made of: a session's id, `routines:<agent>` or `activity`. */
  subject: string
} & (
  | { type: 'alert'; event: PushEvent; title: string; body: string; occurredAt?: number }
  | { type: 'background'; event: PushEvent }
  | {
      type: 'activity'
      action: 'start' | 'update' | 'end'
      count: number
      sessionId: string | null
      title: string | null
      /** How long the state stays fresh, in seconds. */
      staleS: number
      /** A renewal that may wait for a good moment. */
      low: boolean
    }
  | {
      type: 'progress'
      action: 'start' | 'update' | 'end'
      state: ProgressContent
      /** May wait for a good moment, so Apple does not count it against the activity's budget. */
      low: boolean
      /** How long the state stays fresh, and how long an ended activity stays, in seconds. */
      staleS: number
      lingerS: number
    }
)

/** A turn's activity's state as the host decides it, before the sender seals it. */
export type ProgressContent = { title?: string } & Omit<ProgressState, 'kind' | 'format'>

export interface NotifierDevice {
  id: string
  push: DevicePush
}

/** The timing of the activities that follow a turn; tests shorten it. */
export interface ProgressTiming {
  /** The least time between updates of another phase, and of another detail of the same. */
  phaseGapMs: number
  detailGapMs: number
  /** How long a state stays fresh, and when one that did not change is sent again before that. */
  staleS: number
  renewMs: number
  /** How long an ended turn's activity stays on the Lock Screen. */
  lingerS: number
  /** How long an activity started by push waits for its token from the device. */
  tokenWaitMs: number
  /** The least time between two activities a device's push starts. */
  startGapMs: number
}

const PROGRESS_TIMING: ProgressTiming = {
  phaseGapMs: 10_000,
  detailGapMs: 20_000,
  staleS: 30 * 60,
  renewMs: 15 * 60_000,
  lingerS: 15 * 60,
  tokenWaitMs: 10 * 60_000,
  startGapMs: 60_000,
}

export interface NotifierOptions {
  /** The paired devices that set notifications. */
  devices(): NotifierDevice[]
  /** Whether the device shows the session in front now. */
  showing(deviceId: string, sessionId: string): boolean
  /** Whether the device is connected in the foreground, where it keeps its own Live Activity. */
  inFront?(deviceId: string): boolean
  /**
   * Whether the device shows the host's notifications itself now, as a browser's page does while
   * it is connected: it is pushed nothing meanwhile.
   */
  notifiesItself?(deviceId: string): boolean
  /** Whether the device is connected and in front, so it shows a notice in the app instead. */
  foreground?(deviceId: string): boolean
  /**
   * Sends the job. Huli: `deferred` says an activity's end waits for the host's sign-in to come
   * back, so the activity is still up and goes on when something waits again; any other result is
   * not looked at.
   */
  send(job: PushJob): unknown
  /** How long a device's notifications of one subject wait to merge into one. */
  mergeMs?: number
  progressTiming?: Partial<ProgressTiming>
  /** Huli: how much a device's notices are spaced; tests shorten it. */
  pacing?: Partial<Pacing>
  now?: () => number
}

/** Huli: how a device's notices that need no answer are spaced, so a busy host cannot flood it. */
export interface Pacing {
  /** The least time between two notices of one subject (a session's turn ends, its notes). */
  cooldownMs: number
  /** The most notices a device hears in `windowMs`; what comes past it waits for room. */
  perWindow: number
  windowMs: number
  /** A turn the device started this recently, and that ends while its app is open, is not told. */
  quietTurnMs: number
}

const PACING: Pacing = {
  cooldownMs: 60_000,
  perWindow: 6,
  windowMs: 60_000,
  quietTurnMs: 90_000,
}

/** The device sessions it started a turn in lately, at most this many kept. */
const MAX_PROMPTED = 200

/** The subject of the Live Activity's tag. */
export const ACTIVITY_SUBJECT = 'activity'
/** The subject of the tag of the activity that follows a turn. */
export const PROGRESS_SUBJECT = 'progress'

/** The subject of the notice of a device of the account that asks to be added. */
export const DEVICE_REQUEST_SUBJECT = 'device-request'

const REMINDER_SUBJECT = 'reminder:'

const reminderSubject = (sessionId: string): string => `${REMINDER_SUBJECT}${sessionId}`

/** Whether a push is about a session's reminder, not a turn of it. */
export const isReminderSubject = (subject: string): boolean => subject.startsWith(REMINDER_SUBJECT)

/** A notice about devices, which goes out at once to each device that wants it. */
export interface DeviceNotice {
  subject: string
  event: PushEvent
  title: string
  body: string
}

const MERGE_MS = 1000
/** The oldest turn's end, failure or routine's end a device still hears of once the user leaves. */
export const AWAY_CATCHUP_MAX_AGE_MS = 5 * 60_000
/** The oldest turn's end, failure or routine's end still sent, rather than dropped as stale. */
export const STALE_TURN_ALERT_MS = 15 * 60_000

/** What may still need the user, and when it happened. */
interface OpenAttention {
  attention: Attention
  at: number
}

/**
 * How long the state of the activity of what waits stays fresh, and when one that did not change
 * is sent again. The host ends it only once the device handed its token over, so one it started
 * while the app was away says, once stale, that it may be old rather than that a request waits.
 */
const WAITING_STALE_S = 5 * 60
const WAITING_RENEW_MS = 4 * 60_000

/** Phases that need the user, which reach the activity at once. */
const NEEDS_YOU: ReadonlySet<ProgressPhase> = new Set(['approval', 'question'])
/** The turns a device remembers having had an activity for, so a push starts none again. */
const MAX_TURNS = 200

/** A device's activity that follows a turn, as the host keeps it. */
interface ProgressActivity {
  /** Its token; null while one started by push waits for it. */
  token: string | null
  /** The session it shows now. */
  sessionId: string
  /** What it showed last, as JSON, and its session and phase; when that was sent. */
  sentKey: string
  phaseKey: string
  sentAt: number
  last: ProgressContent | null
  /** When it was started by push, for one waiting for its token. */
  startedAt: number
  timer: NodeJS.Timeout | null
  dueAt: number
}

const turnOf = (sessionId: string, progress: SessionProgress): string =>
  `${sessionId}:${progress.startedAt ?? 0}`

/** What a device's notification of a subject is about now. */
interface Told {
  kind: AttentionKind
  requestId: string | undefined
  /** When it was sent. */
  at?: number
}

/** Kinds that never wait for room: what needs an answer, and the notices about devices. */
const urgent = (kind: AttentionKind): boolean => kind === 'permission'

/** A device's activity of what waits, as the host keeps it. */
interface Activity {
  /** Its token, once the device handed it over; null until then. */
  token: string | null
  /** The token the device's target named when the host started it: an earlier activity's. */
  before: string | null
  /** What it showed last, and when that was sent. */
  count: number
  sessionId: string | null
  sentAt: number
  startedAt: number
  /** Its end waits in the sender for the host's sign-in to come back. */
  ending?: boolean
  timer: NodeJS.Timeout | null
}

/** A kind about an agent rather than a session. */
const ofAgent = (kind: AttentionKind): kind is 'routine-paused' | 'plan-limit' =>
  kind === 'routine-paused' || kind === 'plan-limit'
/** Whether a push reaches the device: through APNs or Web Push. */
const reachable = (push: DevicePush): boolean => push.target !== null || push.web !== undefined

const subjectOf = (attention: Attention): string =>
  attention.kind === 'routine-paused'
    ? `routines:${attention.agentId}`
    : attention.kind === 'plan-limit'
      ? `limits:${attention.agentId}:${attention.window}`
      : attention.reminder
        ? reminderSubject(attention.sessionId!)
        : attention.sessionId!

function wants(choices: NotificationChoices, attention: Attention): boolean {
  if (attention.reminder) return choices.permission
  switch (attention.kind) {
    case 'permission':
      return choices.permission
    case 'turn-ended':
      return choices.turnEnded
    case 'error':
      return choices.errors
    case 'routine-ended':
    case 'routine-paused':
      return choices.routines
    case 'plan-limit':
    case 'limit-resumed':
      // A device's choices stored before the switch was added read it from the defaults.
      return choices.limits
    case 'stalled':
      return choices.errors
    case 'note':
      return choices.turnEnded
  }
}

function pushEvent(attention: Attention): PushEvent {
  switch (attention.kind) {
    case 'permission':
      return {
        kind: 'permission',
        sessionId: attention.sessionId!,
        ...(attention.agentId ? { agentId: attention.agentId } : {}),
        ...(attention.requestId ? { requestId: attention.requestId } : {}),
        ...(attention.actions ? { actions: attention.actions } : {}),
        ...(attention.question ? { question: attention.question } : {}),
        ...(attention.actionKind ? { actionKind: attention.actionKind } : {}),
        ...(attention.parts ? { parts: attention.parts } : {}),
      }
    case 'turn-ended':
      return {
        kind: 'turn-ended',
        sessionId: attention.sessionId!,
        ...(attention.agentId ? { agentId: attention.agentId } : {}),
        ...(attention.changedFiles ? { changedFiles: attention.changedFiles } : {}),
        ...(attention.parts ? { parts: attention.parts } : {}),
        ...(attention.inboxItemId ? { inboxItemId: attention.inboxItemId } : {}),
      }
    case 'error':
      return {
        kind: 'error',
        sessionId: attention.sessionId!,
        ...(attention.agentId ? { agentId: attention.agentId } : {}),
      }
    case 'routine-ended':
      return {
        kind: 'routine-ended',
        sessionId: attention.sessionId!,
        ...(attention.agentId ? { agentId: attention.agentId } : {}),
      }
    case 'routine-paused':
      return { kind: 'routine-paused', agentId: attention.agentId! }
    case 'plan-limit':
      return {
        kind: 'plan-limit',
        agentId: attention.agentId!,
        window: attention.window!,
        ...(attention.limitLevel ? { limitLevel: attention.limitLevel } : {}),
      }
    case 'limit-resumed':
    case 'stalled':
      return { kind: attention.kind, sessionId: attention.sessionId! }
    case 'note':
      return { kind: 'note', sessionId: attention.sessionId! }
  }
}

export class Notifier {
  /** Whether the user is at the desktop app; null where the host cannot tell, as the daemon. */
  private present: boolean | null = null
  /** What waits for an answer, by session: the ids the agent host listed. */
  private waiting = new Map<string, Set<string>>()
  /** Sessions by when a request in them last started waiting, the newest last. */
  private order: string[] = []
  /** Per subject, what a device may still need to hear: a request that waits or a recent turn not seen. */
  private readonly open = new Map<string, OpenAttention>()
  /** Per session, the requests it notified of that may still wait, by id, the oldest first. */
  private readonly openRequests = new Map<string, Map<string, OpenAttention>>()
  /** Per device, what its notification of each subject is about. */
  private readonly told = new Map<string, Map<string, Told>>()
  /** Per device and subject, the notification waiting to merge with a newer one. */
  private readonly queued = new Map<
    string,
    { attention: Attention; occurredAt: number; timer: NodeJS.Timeout }
  >()
  private readonly activities = new Map<string, Activity>()
  private readonly activityTimers = new Map<string, NodeJS.Timeout>()
  /** Per device, the subjects of the device notices it was sent. */
  private readonly noticed = new Map<string, Set<string>>()
  private readonly mergeMs: number
  /** The sessions at work and the ones whose turn just ended, as the agent host last said. */
  private progress: Record<string, SessionProgress> = {}
  /** Per device, its activity that follows a turn. */
  private readonly progressActivities = new Map<string, ProgressActivity>()
  /** Per device, the turns that had an activity, and when a push last started one. */
  private readonly progressTurns = new Map<string, Set<string>>()
  private readonly progressStarted = new Map<string, number>()
  /** Per device, the token of the activity the host last ended or Apple refused, until it is gone. */
  private readonly spentTokens = new Map<string, string>()
  /** Per device, when it last left the front; a turn started before then is not started by push. */
  private readonly awaySince = new Map<string, number>()
  private readonly timing: ProgressTiming
  /** Huli: per device, when its last notices went, the oldest first; and the turns it started. */
  private readonly sentAt = new Map<string, number[]>()
  private readonly prompted = new Map<string, number>()
  private readonly pacing: Pacing
  private readonly now: () => number
  private stopped = false

  constructor(private readonly options: NotifierOptions) {
    this.mergeMs = options.mergeMs ?? MERGE_MS
    this.timing = { ...PROGRESS_TIMING, ...options.progressTiming }
    this.pacing = { ...PACING, ...options.pacing }
    this.now = options.now ?? Date.now
  }

  /** Something needs the user. */
  attention(attention: Attention): void {
    if (ofAgent(attention.kind) ? !attention.agentId : !attention.sessionId) return
    if (attention.kind === 'plan-limit' && !attention.window) return
    // A turn that ended in front of a local window or an actively foregrounded device was seen there.
    if (attention.kind === 'turn-ended' && !attention.reminder && this.seenInFront(attention)) {
      return
    }
    // Huli: one notice per turn of the user's: a sub-session's or sub-agent's end reports to it.
    if (attention.kind === 'turn-ended' && !attention.reminder && attention.subtask) return
    const subject = subjectOf(attention)
    const now = this.now()
    this.pruneStaleOpen(now)
    if (!ofAgent(attention.kind)) this.open.set(subject, { attention, at: now })
    if (attention.kind === 'permission') {
      if (attention.requestId) {
        const byReq = this.openRequests.get(subject) ?? new Map<string, OpenAttention>()
        byReq.delete(attention.requestId)
        byReq.set(attention.requestId, { attention, at: now })
        this.openRequests.set(subject, byReq)
      }
      this.order = [...this.order.filter((id) => id !== subject), subject]
    }
    for (const device of this.options.devices()) this.consider(device, subject, attention, now)
    if (attention.kind === 'permission') this.activitiesChanged()
  }

  /**
   * Huli: the device sent a message to the session, which starts or steers its turn: a turn that
   * ends soon after, while the app is still open, is not told.
   */
  promptedBy(deviceId: string, sessionId: string): void {
    const key = `${deviceId}\n${sessionId}`
    this.prompted.delete(key)
    this.prompted.set(key, this.now())
    for (const old of this.prompted.keys()) {
      if (this.prompted.size <= MAX_PROMPTED) break
      this.prompted.delete(old)
    }
  }

  /** What waits for an answer now, by session; requests answered or withdrawn are gone from it. */
  setWaiting(sessions: Record<string, string[]>): void {
    this.waiting = new Map(
      Object.entries(sessions)
        .filter(([, ids]) => ids.length > 0)
        .map(([sessionId, ids]) => [sessionId, new Set(ids)]),
    )
    this.order = this.order.filter((sessionId) => this.waiting.has(sessionId))
    for (const [sessionId, byReq] of this.openRequests) {
      const liveIds = this.waiting.get(sessionId)
      if (!liveIds) {
        this.openRequests.delete(sessionId)
        continue
      }
      for (const reqId of byReq.keys()) {
        if (!liveIds.has(reqId)) byReq.delete(reqId)
      }
      if (byReq.size === 0) this.openRequests.delete(sessionId)
    }
    for (const [subject, entry] of this.open) {
      if (entry.attention.kind === 'permission' && !this.stillWaiting(entry.attention)) {
        const remaining = this.latestOpenRequest(subject)
        if (remaining) {
          this.open.set(subject, remaining)
        } else {
          this.open.delete(subject)
        }
      }
    }
    for (const [key, queued] of this.queued) {
      if (queued.attention.kind === 'permission' && !this.stillWaiting(queued.attention)) {
        clearTimeout(queued.timer)
        this.queued.delete(key)
      }
    }
    for (const [deviceId, told] of this.told) {
      for (const [subject, what] of told) {
        // Another request of the session may still wait, whose answer finds out it was answered.
        if (what.kind === 'permission' && !this.waiting.has(subject)) {
          this.withdraw(deviceId, subject, told)
        }
      }
    }
    this.activitiesChanged()
  }

  /** A session was seen: its turn's notifications no longer apply. */
  seen(sessionId: string): void {
    for (const subject of [sessionId, reminderSubject(sessionId)]) {
      const entry = this.open.get(subject)
      if (entry && entry.attention.kind !== 'permission') this.open.delete(subject)
      for (const [key, queued] of this.queued) {
        if (subjectOf(queued.attention) === subject && queued.attention.kind !== 'permission') {
          clearTimeout(queued.timer)
          this.queued.delete(key)
        }
      }
      for (const [deviceId, told] of this.told) {
        const what = told.get(subject)
        if (what && what.kind !== 'permission') this.withdraw(deviceId, subject, told)
      }
    }
  }

  /**
   * Whether the user is at the desktop app now. Once they leave, what still waits and the turns
   * not seen in the last `AWAY_CATCHUP_MAX_AGE_MS` reach the devices that held them back; older
   * ones ended while the user was at the desktop and are not replayed.
   */
  setPresent(present: boolean): void {
    const was = this.present
    this.present = present
    if (present || was !== true) return
    const now = this.now()
    this.pruneStaleOpen(now)
    for (const [subject, entry] of this.open) {
      if (entry.attention.kind === 'permission' && !this.stillWaiting(entry.attention)) {
        const remaining = this.latestOpenRequest(subject)
        if (remaining) this.open.set(subject, remaining)
        else this.open.delete(subject)
      }
    }
    for (const device of this.options.devices()) {
      for (const [subject, { attention, at }] of this.open) {
        if (
          attention.kind !== 'permission' &&
          !attention.reminder &&
          now - at > AWAY_CATCHUP_MAX_AGE_MS
        ) {
          continue
        }
        const what = this.told.get(device.id)?.get(subject)
        if (what?.kind === attention.kind && what.requestId === attention.requestId) continue
        this.consider(device, subject, attention, at)
      }
      this.updateProgress(device.id)
    }
    this.activitiesChanged()
  }

  /**
   * Whether a push still applies right before it goes to the gateway, or goes again after a
   * failure: a request answered, a turn seen or one that waited too long is dropped. Withdrawals
   * and the Live Activities, which the notifier keeps in step itself, always go.
   */
  isJobValid(job: PushJob): boolean {
    const device = this.options.devices().find((entry) => entry.id === job.deviceId)
    if (!device || !reachable(device.push)) return false
    if (job.type !== 'alert') return true
    if (this.held(device.push.choices)) return false
    const { event } = job
    if (event.kind === 'permission') {
      const ids = this.waiting.get(event.sessionId)
      if (!ids) return false
      return event.requestId === undefined || ids.has(event.requestId)
    }
    if (event.kind === 'turn-ended' || event.kind === 'routine-ended' || event.kind === 'error') {
      if (
        !isReminderSubject(job.subject) &&
        job.occurredAt !== undefined &&
        this.now() - job.occurredAt > STALE_TURN_ALERT_MS
      ) {
        return false
      }
      return this.open.has(job.subject)
    }
    return true
  }

  /**
   * The sender says a push that starts the activity of what waits never reached Apple: it is let
   * go, so the next change starts another rather than waiting for a token that never comes.
   */
  activityStartNotSent(job: PushJob): void {
    if (job.type !== 'activity' || job.action !== 'start') return
    const state = this.activities.get(job.deviceId)
    if (state && state.token === null) this.dropActivity(job.deviceId)
  }

  /** Tells every device that wants notices about devices, but `except`. */
  deviceNotice(notice: DeviceNotice, except?: string): void {
    for (const device of this.options.devices()) {
      if (device.id === except) continue
      const { push } = device
      if (!reachable(push) || !push.choices.device || this.held(push.choices)) continue
      if (this.options.notifiesItself?.(device.id)) continue
      if (this.options.foreground?.(device.id)) continue
      const { subject, event, title, body } = notice
      // Only a request is withdrawn later; a device that joined stays told.
      if (subject === DEVICE_REQUEST_SUBJECT) {
        const noticed = this.noticed.get(device.id) ?? new Set<string>()
        noticed.add(subject)
        this.noticed.set(device.id, noticed)
      }
      this.options.send({
        deviceId: device.id,
        subject,
        type: 'alert',
        event,
        title,
        body,
        occurredAt: this.now(),
      })
    }
  }

  /** A device notice no longer applies, as a request answered elsewhere: it is withdrawn. */
  withdrawNotice(subject: string): void {
    for (const [deviceId, noticed] of this.noticed) {
      if (!noticed.delete(subject)) continue
      this.options.send({ deviceId, subject, type: 'background', event: { kind: 'withdraw' } })
    }
  }

  /** A device changed its target or choices: its Live Activities follow. */
  deviceChanged(): void {
    this.activitiesChanged()
    for (const device of this.options.devices()) this.updateProgress(device.id)
  }

  /** The sessions at work now, and the ones whose turn just ended, once, with how. */
  setProgress(sessions: Record<string, SessionProgress>): void {
    this.progress = sessions
    for (const device of this.options.devices()) this.updateProgress(device.id)
  }

  /**
   * The device came to the front or left it. Leaving, it hands its activity over as it showed it,
   * so the host sends only what changes after.
   */
  frontChanged(deviceId: string): void {
    const state = this.progressActivities.get(deviceId)
    const away = !this.options.inFront?.(deviceId)
    if (away) this.awaySince.set(deviceId, this.now())
    if (state && away) {
      const device = this.options.devices().find((entry) => entry.id === deviceId)
      const next = device && this.progressNext(device, state)
      if (next && next.content.sessionId === state.sessionId) {
        state.sentKey = JSON.stringify(next.content)
        state.phaseKey = `${next.content.sessionId}:${next.content.phase}`
        state.last = next.content
        state.sentAt = this.now()
      }
    }
    this.updateProgress(deviceId)
  }

  /**
   * Apple no longer takes the token of the device's activity that follows a turn: the user removed
   * it, or it ended. Its turn gets no other by push.
   */
  progressGone(deviceId: string): void {
    const state = this.progressActivities.get(deviceId)
    const progress = state && this.progress[state.sessionId]
    if (state && progress) this.rememberTurn(deviceId, turnOf(state.sessionId, progress))
    this.dropProgress(deviceId)
  }

  /** A device was removed: nothing more goes to it. */
  forget(deviceId: string): void {
    this.told.delete(deviceId)
    this.noticed.delete(deviceId)
    this.dropActivity(deviceId)
    const timer = this.activityTimers.get(deviceId)
    if (timer) clearTimeout(timer)
    this.activityTimers.delete(deviceId)
    for (const [key, queued] of this.queued) {
      if (key.startsWith(`${deviceId}\n`)) {
        clearTimeout(queued.timer)
        this.queued.delete(key)
      }
    }
    this.dropProgress(deviceId)
    this.progressTurns.delete(deviceId)
    this.progressStarted.delete(deviceId)
    this.spentTokens.delete(deviceId)
    this.awaySince.delete(deviceId)
    this.sentAt.delete(deviceId)
    for (const key of this.prompted.keys()) {
      if (key.startsWith(`${deviceId}\n`)) this.prompted.delete(key)
    }
  }

  stop(): void {
    this.stopped = true
    for (const queued of this.queued.values()) clearTimeout(queued.timer)
    this.queued.clear()
    for (const timer of this.activityTimers.values()) clearTimeout(timer)
    this.activityTimers.clear()
    for (const state of this.activities.values()) {
      if (state.timer) clearTimeout(state.timer)
    }
    this.activities.clear()
    for (const state of this.progressActivities.values()) {
      if (state.timer) clearTimeout(state.timer)
    }
    this.progressActivities.clear()
  }

  /**
   * Whether the session was genuinely in front of a local desktop window or an actively
   * foregrounded device when `attention` happened (ignoring stale backgrounded device ports
   * kept open by `agent-host` for quick resume).
   */
  private seenInFront(attention: Attention): boolean {
    if (attention.localInFront === true) return true
    if (
      attention.localInFront === undefined &&
      attention.inFront &&
      attention.devices.length === 0
    ) {
      return true
    }
    const { sessionId } = attention
    if (sessionId === undefined) return false
    if (
      attention.devices.some((deviceId) =>
        this.options.foreground
          ? this.options.foreground(deviceId)
          : this.options.showing(deviceId, sessionId),
      )
    ) {
      return true
    }
    return this.options.devices().some((device) => this.options.showing(device.id, sessionId))
  }

  private held(choices: NotificationChoices): boolean {
    return choices.onlyAway && this.present === true
  }

  /** Forgets turns' ends and failures not seen that are too old to send. */
  private pruneStaleOpen(now: number): void {
    for (const [subject, entry] of this.open) {
      if (entry.attention.kind === 'permission' || entry.attention.reminder) continue
      if (now - entry.at > STALE_TURN_ALERT_MS) {
        this.open.delete(subject)
      }
    }
  }

  /** Queues the attention for a device that wants it now. */
  private consider(
    device: NotifierDevice,
    subject: string,
    attention: Attention,
    occurredAt: number,
  ): void {
    const { choices } = device.push
    if (!reachable(device.push) || !wants(choices, attention) || this.held(choices)) return
    if (this.options.notifiesItself?.(device.id)) return
    const { sessionId } = attention
    if (sessionId !== undefined) {
      if (choices.muted.includes(sessionId)) return
      // Agent-host `front.devices` stays populated while a backgrounded mobile session
      // waits to resume, so only suppress on it when the device is actually foregrounded.
      if (attention.devices.includes(device.id) && this.options.foreground?.(device.id)) return
      if (this.options.showing(device.id, sessionId)) return
      if (this.quietTurn(device.id, sessionId, attention.kind)) return
    }
    const key = `${device.id}\n${subject}`
    const queued = this.queued.get(key)
    if (queued) clearTimeout(queued.timer)
    const timer = setTimeout(
      () => {
        this.queued.delete(key)
        this.deliver(device.id, subject, attention, occurredAt)
      },
      Math.max(this.mergeMs, this.roomIn(device.id, subject, attention.kind)),
    )
    timer.unref?.()
    this.queued.set(key, { attention, occurredAt, timer })
  }

  private deliver(
    deviceId: string,
    subject: string,
    attention: Attention,
    occurredAt: number,
  ): void {
    const device = this.options.devices().find((entry) => entry.id === deviceId)
    if (!device || !reachable(device.push) || this.held(device.push.choices)) return
    if (this.options.notifiesItself?.(deviceId)) return
    if (attention.sessionId !== undefined && this.options.showing(deviceId, attention.sessionId)) {
      return
    }
    if (!this.applies(subject, attention)) return
    // Huli: others that went meanwhile may have filled the device's window: it waits for room.
    const wait = this.roomIn(deviceId, subject, attention.kind)
    if (wait > 0) {
      const key = `${deviceId}\n${subject}`
      const timer = setTimeout(() => {
        this.queued.delete(key)
        this.deliver(deviceId, subject, attention, occurredAt)
      }, wait)
      timer.unref?.()
      this.queued.set(key, { attention, occurredAt, timer })
      return
    }
    let told = this.told.get(deviceId)
    if (!told) {
      told = new Map()
      this.told.set(deviceId, told)
    }
    const now = this.now()
    told.set(subject, { kind: attention.kind, requestId: attention.requestId, at: now })
    const sent = (this.sentAt.get(deviceId) ?? []).filter((at) => now - at < this.pacing.windowMs)
    sent.push(now)
    this.sentAt.set(deviceId, sent)
    this.options.send({
      deviceId,
      subject,
      type: 'alert',
      event: pushEvent(attention),
      title: attention.title,
      body: attention.body,
      occurredAt,
    })
  }

  /**
   * Huli: how long a notice of `kind` about `subject` waits before the device may hear it: the
   * rest of the subject's cooldown, or until the device's window has room. Requests never wait.
   */
  private roomIn(deviceId: string, subject: string, kind: AttentionKind): number {
    if (urgent(kind) || isReminderSubject(subject)) return 0
    const now = this.now()
    const last = this.told.get(deviceId)?.get(subject)?.at
    const cooldown = last === undefined ? 0 : last + this.pacing.cooldownMs - now
    const sent = (this.sentAt.get(deviceId) ?? []).filter((at) => now - at < this.pacing.windowMs)
    const full =
      sent.length >= this.pacing.perWindow
        ? sent[sent.length - this.pacing.perWindow]! + this.pacing.windowMs - now
        : 0
    return Math.max(0, cooldown, full)
  }

  /** Huli: a turn the device started lately ends while its app is open, where the user looks. */
  private quietTurn(deviceId: string, sessionId: string, kind: AttentionKind): boolean {
    if (kind !== 'turn-ended' && kind !== 'note') return false
    const at = this.prompted.get(`${deviceId}\n${sessionId}`)
    if (at === undefined || this.now() - at > this.pacing.quietTurnMs) return false
    return this.options.foreground?.(deviceId) === true
  }

  /** Whether the attention still needs the user: its request waits, or its turn was not seen. */
  private applies(subject: string, attention: Attention): boolean {
    if (ofAgent(attention.kind)) return true
    if (attention.kind === 'permission') return this.stillWaiting(attention)
    return this.open.get(subject)?.attention === attention
  }

  /** The latest request of the session that still waits, of those it notified of; none when none. */
  private latestOpenRequest(sessionId: string): OpenAttention | undefined {
    const byReq = this.openRequests.get(sessionId)
    if (!byReq) return undefined
    let latest: OpenAttention | undefined
    for (const entry of byReq.values()) {
      if (this.stillWaiting(entry.attention)) latest = entry
    }
    return latest
  }

  private stillWaiting(attention: Attention): boolean {
    const ids = this.waiting.get(attention.sessionId!)
    if (!ids) return false
    // A routine's request names none: its session waiting is enough.
    return attention.requestId === undefined || ids.has(attention.requestId)
  }

  private withdraw(deviceId: string, subject: string, told: Map<string, Told>): void {
    told.delete(subject)
    const event: PushEvent = subject.startsWith('routines:')
      ? { kind: 'withdraw' }
      : {
          kind: 'withdraw',
          sessionId: isReminderSubject(subject) ? subject.slice(REMINDER_SUBJECT.length) : subject,
        }
    this.options.send({ deviceId, subject, type: 'background', event })
  }

  /** Each device's Live Activity catches up after a moment, so a burst sends one update. */
  private activitiesChanged(): void {
    for (const device of this.options.devices()) {
      if (this.activityTimers.has(device.id)) continue
      const timer = setTimeout(() => {
        this.activityTimers.delete(device.id)
        this.updateActivity(device.id)
      }, this.mergeMs)
      timer.unref?.()
      this.activityTimers.set(device.id, timer)
    }
  }

  private updateActivity(deviceId: string): void {
    if (this.stopped) return
    const device = this.options.devices().find((entry) => entry.id === deviceId)
    const target = device?.push.target
    const tokens = target?.activity
    const choices = device?.push.choices
    const enabled = Boolean(target && choices?.permission && (tokens?.start || tokens?.update))
    let count = 0
    let latest: string | null = null
    if (enabled && choices) {
      for (const [sessionId, ids] of this.waiting) {
        if (!choices.muted.includes(sessionId)) count += ids.size
      }
      latest = this.order.findLast((sessionId) => !choices.muted.includes(sessionId)) ?? null
    }
    const title = latest ? (this.open.get(latest)?.attention.title ?? null) : null
    const now = this.now()
    // The update token is the one of the activity the device runs, once the app saw it: the one
    // its target named when the host started this one was an earlier activity's.
    const given = tokens?.update ?? null
    let state = this.activities.get(deviceId)
    if (state && state.token === null && given !== null && given !== state.before) {
      state.token = given
    } else if (state && state.token !== null && given !== state.token) {
      // The device ended it, or the user removed it.
      this.dropActivity(deviceId)
      state = undefined
    }
    const send = (action: 'start' | 'update' | 'end', low = false): unknown =>
      this.options.send({
        deviceId,
        subject: ACTIVITY_SUBJECT,
        type: 'activity',
        action,
        count,
        sessionId: latest,
        title,
        staleS: WAITING_STALE_S,
        low,
      })
    if (count > 0) {
      if (!state) {
        if (!tokens?.start || this.held(choices!)) return
        // An activity that follows a turn says what waits too.
        if (this.progressActivities.has(deviceId)) return
        // Kept before the push goes, so a start the sender drops at once lets it go again.
        this.activities.set(deviceId, {
          token: null,
          before: given,
          count,
          sessionId: latest,
          sentAt: now,
          startedAt: now,
          timer: null,
        })
        send('start')
        return
      }
      if (state.token === null) {
        // Nothing reaches it before its token comes; one whose token never came is let go.
        if (now - state.startedAt > this.timing.tokenWaitMs) this.dropActivity(deviceId)
        return
      }
      const changed = state.ending || count !== state.count || latest !== state.sessionId
      if (!changed && now < state.sentAt + WAITING_RENEW_MS) {
        this.activityLater(deviceId, state)
        return
      }
      send('update', !changed)
      state.ending = false
      state.count = count
      state.sessionId = latest
      state.sentAt = now
      this.activityLater(deviceId, state)
      return
    }
    if (!state) return
    // Without its token it cannot be ended by push: it goes stale, and the app ends it when it opens.
    if (state.token !== null) {
      if (state.ending) return
      state.ending = send('end') === 'deferred'
      if (state.ending) return
    }
    this.dropActivity(deviceId)
  }

  /** Looks at the device's activity of what waits again when it is due to be renewed. */
  private activityLater(deviceId: string, state: Activity): void {
    if (state.timer) return
    state.timer = setTimeout(
      () => {
        state.timer = null
        if (this.activities.get(deviceId) === state) this.updateActivity(deviceId)
      },
      Math.max(0, state.sentAt + WAITING_RENEW_MS - this.now()),
    )
    state.timer.unref?.()
  }

  private dropActivity(deviceId: string): void {
    const state = this.activities.get(deviceId)
    if (state?.timer) clearTimeout(state.timer)
    this.activities.delete(deviceId)
  }

  /** Brings the device's activity that follows a turn in step with the sessions at work. */
  private updateProgress(deviceId: string): void {
    if (this.stopped) return
    const device = this.options.devices().find((entry) => entry.id === deviceId)
    const target = device?.push.target
    if (!device || !target) {
      this.dropProgress(deviceId)
      return
    }
    const given = target.activity?.progress
    const handed = given && given.token !== this.spentTokens.get(deviceId) ? given : undefined
    let state = this.progressActivities.get(deviceId)
    if (handed && handed.token !== state?.token) {
      if (state?.timer) clearTimeout(state.timer)
      // One started by push carries on with what it was started with.
      const started = state && state.token === null ? state : null
      state = {
        token: handed.token,
        sessionId: started?.sessionId ?? handed.sessionId,
        sentKey: started?.sentKey ?? '',
        phaseKey: started?.phaseKey ?? '',
        sentAt: started?.sentAt ?? 0,
        last: started?.last ?? null,
        startedAt: 0,
        timer: null,
        dueAt: 0,
      }
      this.progressActivities.set(deviceId, state)
    } else if (!handed && state?.token) {
      // The device ended its activity.
      this.dropProgress(deviceId)
      state = undefined
    }
    if (this.options.inFront?.(deviceId)) {
      if (state && handed) state.sessionId = handed.sessionId
      return
    }
    const next = this.progressNext(device, state)
    if (state?.token) {
      if (next) this.progressUpdate(deviceId, state, next.content)
      else this.progressEnd(device, state)
      return
    }
    if (state) {
      // Started by push, it waits a while for its token.
      if (this.now() - state.startedAt > this.timing.tokenWaitMs) this.dropProgress(deviceId)
      return
    }
    if (next) this.progressStart(device, next.content, next.turn)
  }

  /** What the device's activity shows now: the session that needs the user first, else the one it
   * shows, else the latest to start; null when no session it hears of is at work. */
  private progressNext(
    device: NotifierDevice,
    state: ProgressActivity | undefined,
  ): { content: ProgressContent; turn: string } | null {
    const { choices } = device.push
    const counts = { running: 0, waiting: 0 }
    let focus: [string, SessionProgress] | null = null
    const rank = ([id, progress]: [string, SessionProgress]): number[] => [
      progress.waiting > 0 ? 1 : 0,
      id === state?.sessionId ? 1 : 0,
      progress.startedAt ?? 0,
    ]
    for (const entry of Object.entries(this.progress)) {
      const [id, progress] = entry
      if (progress.endedAt !== null) continue
      if (progress.waiting > 0) counts.waiting++
      else counts.running++
      // A muted session still counts, but never takes the Lock Screen.
      if (choices.muted.includes(id)) continue
      if (!focus || isAhead(rank(entry), rank(focus))) focus = entry
    }
    if (!focus) return null
    const [id, progress] = focus
    return {
      content: progressContent(id, progress, counts, choices.details),
      turn: turnOf(id, progress),
    }
  }

  private progressUpdate(
    deviceId: string,
    state: ProgressActivity,
    content: ProgressContent,
  ): void {
    const now = this.now()
    const key = JSON.stringify(content)
    const phaseKey = `${content.sessionId}:${content.phase}`
    if (key === state.sentKey) {
      // Sent again before it goes stale, at the low priority.
      const renewAt = state.sentAt + this.timing.renewMs
      if (now < renewAt) this.progressLater(deviceId, state, renewAt)
      else this.progressSend(deviceId, state, 'update', content, true)
      return
    }
    const sameSession = state.phaseKey.startsWith(`${content.sessionId}:`)
    const urgent =
      state.phaseKey === '' ||
      !sameSession ||
      (phaseKey !== state.phaseKey && NEEDS_YOU.has(content.phase))
    const gap = urgent
      ? 0
      : phaseKey !== state.phaseKey
        ? this.timing.phaseGapMs
        : this.timing.detailGapMs
    if (now < state.sentAt + gap) {
      this.progressLater(deviceId, state, state.sentAt + gap)
      return
    }
    this.progressSend(deviceId, state, 'update', content, !urgent)
  }

  /** Nothing runs any more: the last state, how the turn it showed ended, stays a while. */
  private progressEnd(device: NotifierDevice, state: ProgressActivity): void {
    const ended = this.progress[state.sessionId]
    const now = this.now()
    const content: ProgressContent =
      ended && ended.endedAt !== null
        ? progressContent(
            state.sessionId,
            ended,
            { running: 0, waiting: 0 },
            device.push.choices.details,
          )
        : {
            ...(state.last?.title === undefined ? {} : { title: state.last.title }),
            sessionId: state.sessionId,
            phase: 'done',
            ...(state.last?.agent === undefined ? {} : { agent: state.last.agent }),
            ...(state.last?.startedAt === undefined ? {} : { startedAt: state.last.startedAt }),
            endedAt: now,
            subagents: 0,
            running: 0,
            waiting: 0,
          }
    if (ended) this.rememberTurn(device.id, turnOf(state.sessionId, ended))
    this.progressSend(device.id, state, 'end', content, false)
    this.dropProgress(device.id)
  }

  /** Starts an activity by push for a turn that started while the device was away. */
  private progressStart(device: NotifierDevice, content: ProgressContent, turn: string): void {
    const { choices, target } = device.push
    if (!choices.liveProgress || !target?.activity?.start || this.held(choices)) return
    // The activity of what waits shows the user already.
    if (this.activities.has(device.id)) return
    if (this.progressTurns.get(device.id)?.has(turn)) return
    // A turn that started in front of the device was the device's to follow, or to decline.
    const since = this.awaySince.get(device.id) ?? 0
    if (content.startedAt === undefined || content.startedAt < since) return
    const now = this.now()
    const last = this.progressStarted.get(device.id)
    if (last !== undefined && now - last < this.timing.startGapMs) return
    this.progressStarted.set(device.id, now)
    const state: ProgressActivity = {
      token: null,
      sessionId: content.sessionId,
      sentKey: '',
      phaseKey: '',
      sentAt: 0,
      last: null,
      startedAt: now,
      timer: null,
      dueAt: 0,
    }
    this.progressActivities.set(device.id, state)
    this.rememberTurn(device.id, turn)
    this.progressSend(device.id, state, 'start', content, false)
  }

  private progressSend(
    deviceId: string,
    state: ProgressActivity,
    action: 'start' | 'update' | 'end',
    content: ProgressContent,
    low: boolean,
  ): void {
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
    state.sentKey = JSON.stringify(content)
    state.phaseKey = `${content.sessionId}:${content.phase}`
    state.sessionId = content.sessionId
    state.last = content
    state.sentAt = this.now()
    this.options.send({
      deviceId,
      subject: PROGRESS_SUBJECT,
      type: 'progress',
      action,
      state: content,
      low,
      staleS: this.timing.staleS,
      lingerS: this.timing.lingerS,
    })
    if (action !== 'end') this.progressLater(deviceId, state, state.sentAt + this.timing.renewMs)
  }

  /** Looks at the device's activity again at `at`, or sooner when that was due already. */
  private progressLater(deviceId: string, state: ProgressActivity, at: number): void {
    if (state.timer && state.dueAt <= at) return
    if (state.timer) clearTimeout(state.timer)
    state.dueAt = at
    state.timer = setTimeout(
      () => {
        state.timer = null
        this.updateProgress(deviceId)
      },
      Math.max(0, at - this.now()),
    )
    state.timer.unref?.()
  }

  private dropProgress(deviceId: string): void {
    const state = this.progressActivities.get(deviceId)
    if (!state) return
    if (state.timer) clearTimeout(state.timer)
    // Its token may still be in the device's target for a moment; it is not followed again.
    if (state.token) this.spentTokens.set(deviceId, state.token)
    this.progressActivities.delete(deviceId)
  }

  private rememberTurn(deviceId: string, turn: string): void {
    let turns = this.progressTurns.get(deviceId)
    if (!turns) {
      turns = new Set()
      this.progressTurns.set(deviceId, turns)
    }
    turns.delete(turn)
    turns.add(turn)
    for (const old of turns) {
      if (turns.size <= MAX_TURNS) break
      turns.delete(old)
    }
  }
}

/** Whether a rank comes before another, compared part by part. */
function isAhead(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!
  }
  return false
}

/** A turn's activity's state; without details, the phase and the counts alone. */
function progressContent(
  sessionId: string,
  progress: SessionProgress,
  counts: { running: number; waiting: number },
  details: boolean,
): ProgressContent {
  const { plan } = progress
  return {
    ...(details && progress.title ? { title: progress.title } : {}),
    sessionId,
    phase: progress.phase,
    ...(progress.agent ? { agent: progress.agent } : {}),
    ...(details && progress.step ? { step: progress.step } : {}),
    ...(plan
      ? {
          plan: {
            done: plan.done,
            total: plan.total,
            ...(details && plan.current ? { current: plan.current } : {}),
          },
        }
      : {}),
    ...(progress.startedAt === null ? {} : { startedAt: progress.startedAt }),
    ...(progress.endedAt === null ? {} : { endedAt: progress.endedAt }),
    subagents: progress.subagents,
    ...counts,
  }
}
