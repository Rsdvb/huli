// The push gateway: POST /v1/push as src/shared/remote/push.ts has hosts send it. It checks the
// account's access token, that it is a computer's (the desktop app's or the daemon's, whose remote
// host alone sends pushes), the host's Ed25519 signature over the request against the computer
// registry, the time and that the request is new, then hands the sealed content to Apple. It never
// sees what a notification says.
//
// Each account's pushes stay its own: an APNs target (a phone's or a Live Activity's token) belongs
// to the first account whose computer pushed to it and Apple took it, and another account's pushes
// to it are refused; the limits are per computer, per account and per address. Huli: a computer
// shared with another account pushes to that guest's devices as the guest's, when the request
// names the guest and the computer is shared with it now.
//
// The APNs payloads below are Huli's own contract with its iOS app:
//   alert:        aps.alert (a placeholder the Notification Service Extension replaces after it
//                 opens `sealed`), aps.mutable-content = 1, collapse id = the request's collapse
//   background:   aps.content-available = 1 and `sealed`
//   liveactivity: aps.content-state = { sealed }; on start also aps.attributes = { sealed } of
//                 type HuliActivityAttributes; aps.stale-date and, on end, aps.dismissal-date
//                 from the request's `stale` and `dismiss`; priority 5 for a `low` update

import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  HOST_KEY_HEADER,
  MAX_CLOCK_SKEW_MS,
  MAX_PUSH_BODY,
  parsePushRequest,
  pushRequestText,
  SIGNATURE_HEADER,
  type PushRefusal,
  type PushRequest,
} from '@shared/remote/push'
import {
  decodeRelayBytes,
  encodeRelayBytes,
  relayHostId,
  verifyRelaySignature,
} from '@shared/remote/relay'
import { HOST_CLIENTS } from '@shared/huli-cloud'
import type { ApnsMessage, ApnsSender } from './apns'
import type { Auth } from './auth'
import { clientAddress, Limiter, readBody, sendJson, TooBig } from './http'
import { sha256Hex } from './secrets'
import type { Store } from './store'

const STATUS: Record<PushRefusal, number> = {
  malformed: 400,
  unauthorized: 401,
  signed_out: 403,
  unregistered: 410,
  too_big: 413,
  too_many: 429,
  apns: 502,
  unavailable: 503,
}

const PLACEHOLDER = { title: '纸鸢', body: '有新动态' }

export interface PushGatewayOptions {
  auth: Auth
  /** The computer registry the relay keeps, and which account each push target is. */
  store: Pick<
    Store,
    'computer' | 'computers' | 'pushAccount' | 'bindPush' | 'dropPush' | 'sharedWith'
  >
  origin: string
  trustProxy: boolean
  /** Null while no APNs key is set up: every push answers `apns`. */
  apns: { send: ApnsSender; topic: string } | null
  now?: () => number
  log?: (line: string) => void
}

/** The APNs message for a push request. */
export function apnsMessage(request: PushRequest, topic: string, nowMs: number): ApnsMessage {
  const base = { environment: request.environment, token: request.token }
  const expiration = String(Math.floor(nowMs / 1000) + 24 * 60 * 60)
  const { push } = request
  switch (push.type) {
    case 'alert':
      return {
        ...base,
        headers: {
          'apns-topic': topic,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-collapse-id': push.collapse,
          'apns-expiration': expiration,
        },
        payload: {
          aps: { alert: PLACEHOLDER, 'mutable-content': 1, sound: 'default' },
          sealed: push.sealed,
        },
      }
    case 'background':
      return {
        ...base,
        headers: {
          'apns-topic': topic,
          'apns-push-type': 'background',
          'apns-priority': '5',
          'apns-expiration': expiration,
        },
        payload: { aps: { 'content-available': 1 }, sealed: push.sealed },
      }
    case 'liveactivity': {
      const timestamp = Math.floor(nowMs / 1000)
      const aps: Record<string, unknown> = {
        timestamp,
        event: push.event,
        'content-state': { sealed: push.sealed },
      }
      if (push.event === 'start') {
        aps['attributes-type'] = 'HuliActivityAttributes'
        aps.attributes = { sealed: push.attributes }
        aps.alert = PLACEHOLDER
      }
      if (push.event === 'end') aps['dismissal-date'] = timestamp + (push.dismiss ?? 0)
      else if (push.stale !== undefined) aps['stale-date'] = timestamp + push.stale
      return {
        ...base,
        headers: {
          'apns-topic': `${topic}.push-type.liveactivity`,
          'apns-push-type': 'liveactivity',
          // A low-priority update waits for a good moment and is not counted against the budget.
          'apns-priority': push.low && push.event === 'update' ? '5' : '10',
        },
        payload: { aps },
      }
    }
  }
}

export class PushGateway {
  private readonly now: () => number
  private readonly log: (line: string) => void
  private readonly seen = new Map<string, number>()
  private readonly perHost: Limiter
  private readonly perAccount: Limiter
  private readonly perAddress: Limiter

  constructor(private readonly options: PushGatewayOptions) {
    this.now = options.now ?? Date.now
    this.log = options.log ?? ((line) => console.warn(line))
    this.perHost = new Limiter(60_000, 60, this.now)
    this.perAccount = new Limiter(60_000, 300, this.now)
    this.perAddress = new Limiter(60_000, 300, this.now)
  }

  /** `apns`: Apple's reason for a refused push, which the host logs (BadDeviceToken, ...). */
  private refuse(response: ServerResponse, reason: PushRefusal, apns?: string): void {
    sendJson(response, this.options.origin.startsWith('https:'), STATUS[reason], {
      error: reason,
      ...(apns && /^[A-Za-z]{1,40}$/.test(apns) ? { apns } : {}),
    })
  }

  /** Whether a signature was seen within the clock window; remembers it either way. */
  private replayed(signature: string): boolean {
    const now = this.now()
    for (const [key, at] of this.seen) if (at <= now - 2 * MAX_CLOCK_SKEW_MS) this.seen.delete(key)
    const key = sha256Hex(signature)
    if (this.seen.has(key)) return true
    this.seen.set(key, now)
    return false
  }

  /** POST /v1/push */
  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const address = clientAddress(request, this.options.trustProxy)
    if (!this.perAddress.hit(address)) return this.refuse(response, 'too_many')
    let body: string
    try {
      body = (await readBody(request, MAX_PUSH_BODY)).toString('utf8')
    } catch (error) {
      if (error instanceof TooBig) return this.refuse(response, 'too_big')
      throw error
    }
    const family = this.options.auth.accessFamily(request)
    if (!family) return this.refuse(response, 'signed_out')
    // A phone's or a browser's sign-in sends no pushes.
    if (!HOST_CLIENTS.includes(family.clientId)) return this.refuse(response, 'unauthorized')

    const keyHeader = request.headers[HOST_KEY_HEADER.toLowerCase()]
    const signatureHeader = request.headers[SIGNATURE_HEADER.toLowerCase()]
    const key = typeof keyHeader === 'string' ? decodeRelayBytes(keyHeader) : null
    const signature = typeof signatureHeader === 'string' ? decodeRelayBytes(signatureHeader) : null
    if (!key || key.length !== 32 || !signature || signature.length !== 64) {
      return this.refuse(response, 'unauthorized')
    }
    const id = await relayHostId(key)
    const signed = pushRequestText(this.options.origin, id, body)
    if (!(await verifyRelaySignature(key, signature, signed))) {
      return this.refuse(response, 'unauthorized')
    }
    // A computer registered on the relay pushes under the sign-in it registered with, and a
    // sign-in with a computer registered pushes only as that computer, so a token taken from it is
    // no use with a key of the taker's. A computer with the relay off is registered under none.
    const { store } = this.options
    const owner = store.computer(id)
    if (owner) {
      if (owner.family !== family.id || owner.signKey !== encodeRelayBytes(key)) {
        return this.refuse(response, 'unauthorized')
      }
    } else if (store.computers(family.account).some((computer) => computer.family === family.id)) {
      return this.refuse(response, 'unauthorized')
    }
    const parsed = parsePushRequest(body)
    if (!parsed) return this.refuse(response, 'malformed')
    if (Math.abs(this.now() - parsed.time) > MAX_CLOCK_SKEW_MS) {
      return this.refuse(response, 'unauthorized')
    }
    if (this.replayed(signatureHeader as string)) return this.refuse(response, 'unauthorized')
    // Another account's phone is not this computer's to reach, whatever token it was given.
    const target = `${parsed.environment}:${parsed.token}`
    // Huli: a guest's device is reached as the guest's, from a computer shared with it alone.
    const account = parsed.account ?? family.account
    if (account !== family.account && (!owner || !store.sharedWith(id, account))) {
      return this.refuse(response, 'unauthorized')
    }
    const bound = store.pushAccount(target)
    if (bound !== null && bound !== account) {
      this.log("huli-cloud: a push to another account's device was refused")
      return this.refuse(response, 'unauthorized')
    }
    if (!this.perHost.hit(id) || !this.perAccount.hit(family.account)) {
      return this.refuse(response, 'too_many')
    }
    const apns = this.options.apns
    if (!apns) return this.refuse(response, 'apns')
    const message = apnsMessage(parsed, apns.topic, this.now())
    const result = await apns.send(message)
    if (result.ok) {
      store.bindPush(target, account)
      return sendJson(response, this.options.origin.startsWith('https:'), 200, {})
    }
    // Which kind and server, never the token: a refused alert and a refused Live Activity mean
    // different things to fix.
    this.log(
      `huli-cloud: APNs refused a push: ${result.status} ${result.reason} ` +
        `(${message.headers['apns-push-type']}, ${parsed.environment})`,
    )
    if (result.gone) store.dropPush(target, account)
    this.refuse(response, result.gone ? 'unregistered' : 'apns', result.reason)
  }
}
