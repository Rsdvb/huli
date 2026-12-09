// Huli: the review demo computer's pairing code (tools/huli/README.md, Review demo computer). One
// code for months, which adds any device that has it without asking anyone: App Review's phones
// scan it from the review notes, with nobody at the computer to say yes. What bounds it is the
// secret's length (32 random bytes, never in the repository), how many devices it adds in ten
// minutes and in a day, how many pair at once, the cap on the devices it keeps and the days each
// stays. Its state lives in memory: a restart starts the windows afresh.

import { DEMO_PAIR_LIMITS, type DemoPairLimits } from '@shared/remote/demo'
import type { PairedDevice } from '@shared/remote/device'
import {
  PAIRING_SECRET_BYTES,
  PAIRING_VERSION,
  pairingLink,
  type PairingRelay,
} from '@shared/remote/pairing'
import type { DirectAddress } from '@shared/remote/protocol'
import type { PairingCode } from './pairing'

const DAY_MS = 24 * 60 * 60 * 1000

/** The code's id, which no asker's code has: theirs count up from 1. */
const DEMO_CODE_ID = 0

export interface DemoPairingOptions {
  secret: Uint8Array
  maxDevices: number
  deviceDays: number
  limits?: Partial<DemoPairLimits>
  now?: () => number
}

export class DemoPairing {
  private code: PairingCode
  /** When each device the code added in the last day began pairing, oldest first. */
  private claims: number[] = []
  private pairing = 0
  private readonly limits: DemoPairLimits
  private readonly now: () => number

  constructor(private readonly options: DemoPairingOptions) {
    this.code = DemoPairing.codeOf(options.secret)
    this.limits = { ...DEMO_PAIR_LIMITS, ...options.limits }
    this.now = options.now ?? Date.now
  }

  private static codeOf(secret: Uint8Array): PairingCode {
    if (secret.length !== PAIRING_SECRET_BYTES) throw new RangeError('A demo code is 32 bytes')
    return { codeId: DEMO_CODE_ID, secret: secret.slice(), guest: null }
  }

  get maxDevices(): number {
    return this.options.maxDevices
  }

  /** A new secret, as `kettu demo rotate` makes: the old code takes no device from now on. */
  setSecret(secret: Uint8Array): void {
    this.code = DemoPairing.codeOf(secret)
  }

  /** The code a first message may pair with, or null while the limits hold pairings back. */
  current(): PairingCode | null {
    this.forget()
    const now = this.now()
    const inWindow = this.claims.filter((at) => at > now - this.limits.windowMs).length
    if (
      inWindow >= this.limits.perWindow ||
      this.claims.length >= this.limits.perDay ||
      this.pairing >= this.limits.atOnce
    ) {
      return null
    }
    return this.code
  }

  /** Whether `code` is this one's. */
  owns(code: PairingCode): boolean {
    return code.codeId === DEMO_CODE_ID && code === this.code
  }

  /** The secret checked out: the device counts against the limits from now; false past them. */
  claim(code: PairingCode): boolean {
    if (!this.owns(code) || this.current() !== code) return false
    this.claims.push(this.now())
    this.pairing++
    return true
  }

  /** The pairing that claimed ended, added or not. */
  release(): void {
    this.pairing = Math.max(0, this.pairing - 1)
  }

  /** Whether a device the code added has had its days. */
  expired(device: Pick<PairedDevice, 'addedAt'>): boolean {
    return device.addedAt + this.options.deviceDays * DAY_MS <= this.now()
  }

  /**
   * Room for one more device among `devices`: none to let go, the id of the one used least
   * recently of those not connected, or 'full' when every one is connected.
   */
  room(devices: readonly PairedDevice[], online: ReadonlySet<string>): string | null | 'full' {
    if (devices.length < this.options.maxDevices) return null
    const away = devices
      .filter((device) => !online.has(device.id))
      .sort(
        (a, b) =>
          (a.lastConnectedAt ?? a.addedAt) - (b.lastConnectedAt ?? b.addedAt) ||
          a.addedAt - b.addedAt,
      )
    return away[0]?.id ?? 'full'
  }

  /** The code's link, which the QR code carries: the host's key, the secret and its ways in. */
  link(hostKey: Uint8Array, addresses: DirectAddress[], relay: PairingRelay | null): string {
    return pairingLink({
      version: PAIRING_VERSION,
      hostKey,
      secret: this.code.secret,
      addresses,
      ...(relay ? { relay } : {}),
    })
  }

  private forget(): void {
    const since = this.now() - DAY_MS
    while (this.claims.length > 0 && this.claims[0]! <= since) this.claims.shift()
  }
}
