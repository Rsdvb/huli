// Huli: who the owner lets use this computer (Settings › Remote access › 允许其他账号使用). Kite
// Cloud accounts are kept here, in `remote/guests.json`, and in Kite Cloud, which lists the computer
// to them and lets their devices through its relay; this file is the one the computer goes by, so
// Kite Cloud cannot add a guest of its own. Guests paired on the LAN with a guest code are their
// devices: they are listed from the paired devices and go with them. Removing a guest forgets its
// devices, which ends their connections, and stops its sessions' running turns.

import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { AccountNetworkError, AccountServiceError } from '@shared/account-api'
import type { ComputerGuest, ComputerGuestsResult } from '@shared/computer-guests'
import type { GuestRemoval } from '@shared/remote/desktop-control'
import type { HuliCloudApi } from '@shared/huli-cloud'
import { isCloudUsername } from '@shared/huli-cloud'
import {
  GUEST_NAME_CHARS,
  LAN_GUEST_PREFIX,
  isLanGuest,
  parseDeviceGuest,
  type DeviceGuest,
  type PairedDevice,
} from '@shared/remote/device'
import { NotSignedIn, type Account } from './account'
import { readJsonFile, writeFileAtomic } from './json-file'
import type { Logger } from './log'

interface StoredGuest extends DeviceGuest {
  addedAt: number
}

interface GuestsFile {
  version: 1
  guests: StoredGuest[]
}

const MAX_GUESTS = 32

function parseFile(value: unknown): StoredGuest[] {
  const list = (value as Partial<GuestsFile> | null)?.guests
  if (!Array.isArray(list)) return []
  return list.slice(0, MAX_GUESTS).flatMap((entry) => {
    const guest = parseDeviceGuest(entry)
    const addedAt = (entry as { addedAt?: unknown } | null)?.addedAt
    if (!guest || isLanGuest(guest.id) || typeof addedAt !== 'number') return []
    return [{ ...guest, addedAt }]
  })
}

/** A guest's name for a LAN guest code, from the renderer; throws for one that is none. */
export function lanGuestName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || [...name].length > GUEST_NAME_CHARS || [...name].some((c) => c < ' ')) {
    throw new Error('A guest needs a name of 1 to 64 characters')
  }
  return name
}

/** A guest's id from the renderer; throws for one that is none. */
export function guestIdArg(value: unknown): string {
  const guest = parseDeviceGuest({ id: value, name: 'x' })
  if (!guest) throw new Error('Not a guest')
  return guest.id
}

export interface ComputerGuestsDeps {
  userDataPath: string
  account: Pick<Account, 'withAccessToken'>
  api: Pick<HuliCloudApi, 'guests' | 'addGuest' | 'removeGuest'>
  /** This computer's relay host id, which Kite Cloud knows it by; null without one. */
  relayId(): Promise<string | null>
  /** The paired devices, the LAN guests' among them. */
  devices(): PairedDevice[]
  removeGuestDevices(id: string): Promise<boolean>
  /** The Kite Cloud guests changed: the remote host goes by the new list. */
  changed(): void
  /** Tells the agent host every guest, whom a session can be shared with. */
  push?(guests: DeviceGuest[]): void
  /** Stops the running turns of the guest's sessions. */
  stopTurns(guestId: string): void
  log: Logger
  now?: () => number
}

const refused = (error: unknown): boolean =>
  error instanceof AccountServiceError && error.status === 401

export class ComputerGuests {
  private guests: StoredGuest[] = []
  /** The guests `push` was last told, as JSON. */
  private told = '[]'
  private readonly file: string
  private loaded: Promise<void> | null = null
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ComputerGuestsDeps) {
    this.file = join(deps.userDataPath, 'remote', 'guests.json')
  }

  /** The Kite Cloud guests, as the remote host is told them. */
  cloudGuests(): DeviceGuest[] {
    return this.guests.map(({ id, name }) => ({ id, name }))
  }

  /** Tells the agent host of the guests once they changed; the LAN's are known by their devices. */
  tell(): void {
    const guests = this.everyGuest()
    const now = JSON.stringify(guests)
    if (now === this.told) return
    this.told = now
    this.deps.push?.(guests)
  }

  /** Every guest by id and name, Kite Cloud's and the LAN's, whom a session can be shared with. */
  everyGuest(): DeviceGuest[] {
    return this.view().map(({ id, name }) => ({ id, name }))
  }

  load(): Promise<void> {
    this.loaded ??= readJsonFile(this.file).then((read) => {
      if (read.kind === 'unreadable') this.deps.log.warn(`${this.file}: ${read.reason}`)
      this.guests = read.kind === 'ok' ? parseFile(read.value) : []
      if (this.guests.length > 0) this.changed()
    })
    return this.loaded
  }

  /**
   * Who may use the computer, Kite Cloud's and the LAN's, each with its devices; Kite Cloud is
   * brought in line with this computer's list on the way, and says whether it could be.
   */
  async list(): Promise<ComputerGuestsResult> {
    await this.load()
    const cloud = await this.reconcile()
    return { cloud, guests: this.view() }
  }

  /** Lets the Kite Cloud account `username` use the computer. */
  async add(username: unknown): Promise<ComputerGuestsResult> {
    await this.load()
    const name = typeof username === 'string' ? username.trim().toLowerCase() : ''
    if (!isCloudUsername(name)) throw new Error('Not a Kite Cloud username')
    if (this.guests.length >= MAX_GUESTS) {
      return { cloud: 'ok', guests: this.view(), error: 'too_many' }
    }
    let guest: Awaited<ReturnType<ComputerGuestsDeps['api']['addGuest']>>
    try {
      guest = await this.withCloud((token, computer) =>
        this.deps.api.addGuest(token, computer, name),
      )
    } catch (error) {
      const code = error instanceof AccountServiceError ? error.code : null
      if (code === 'no_account' || code === 'own_account' || code === 'too_many') {
        return { cloud: 'ok', guests: this.view(), error: code }
      }
      return { cloud: this.cloudState(error), guests: this.view() }
    }
    if (!this.guests.some((g) => g.id === guest.id)) {
      this.guests.push({ id: guest.id, name: guest.username, addedAt: this.now() })
      await this.save()
      this.changed()
    }
    return { cloud: 'ok', guests: this.view() }
  }

  /**
   * Stops letting a guest use the computer: off this computer's list first, so its devices are
   * turned away whatever Kite Cloud says, then its devices are forgotten, its turns stopped, and
   * Kite Cloud told.
   */
  async remove(id: string): Promise<GuestRemoval> {
    await this.load()
    const lan = isLanGuest(id)
    this.guests = this.guests.filter((g) => g.id !== id)
    this.deps.stopTurns(id)
    // The removal request revokes access and drains connections together. Broadcasting
    // the list first would start a competing, unacknowledged removal.
    const [saved, removed] = await Promise.allSettled([
      lan ? Promise.resolve() : this.save(),
      this.deps.removeGuestDevices(id),
    ])
    if (!lan) this.changed()
    const local = saved.status === 'fulfilled' && removed.status === 'fulfilled' && removed.value
    let cloud: ComputerGuestsResult['cloud'] = 'ok'
    let cloudRemoved = lan
    if (!lan) {
      try {
        cloudRemoved = await this.withCloud((token, computer) =>
          this.deps.api.removeGuest(token, computer, id),
        )
      } catch (error) {
        cloud = this.cloudState(error)
      }
    }
    return { cloud, local, cloudRemoved, guests: this.view() }
  }

  /** A new LAN guest, by the name the owner gives, for a guest pairing code. */
  newLanGuest(name: string): DeviceGuest {
    return { id: `${LAN_GUEST_PREFIX}${randomBytes(12).toString('hex')}`, name }
  }

  private changed(): void {
    this.deps.changed()
    this.tell()
  }

  private view(): ComputerGuest[] {
    const devices = this.deps.devices()
    const of = (id: string) =>
      devices
        .filter((device) => device.guest?.id === id)
        .map(({ id: deviceId, name, kind }) => ({ id: deviceId, name, kind }))
    const lan = new Map<string, ComputerGuest>()
    for (const device of devices) {
      const guest = device.guest
      if (!guest || !isLanGuest(guest.id) || lan.has(guest.id)) continue
      lan.set(guest.id, {
        id: guest.id,
        name: guest.name,
        kind: 'lan',
        addedAt: device.addedAt,
        devices: of(guest.id),
      })
    }
    return [
      ...this.guests.map((g): ComputerGuest => ({
        id: g.id,
        name: g.name,
        kind: 'cloud',
        addedAt: g.addedAt,
        devices: of(g.id),
      })),
      ...lan.values(),
    ]
  }

  /** Makes Kite Cloud's list this computer's: what it holds beyond goes, what it lacks is added. */
  private async reconcile(): Promise<ComputerGuestsResult['cloud']> {
    try {
      await this.withCloud(async (token, computer) => {
        const listed = await this.deps.api.guests(token, computer)
        const mine = new Set(this.guests.map((g) => g.id))
        for (const extra of listed.filter((g) => !mine.has(g.id))) {
          await this.deps.api.removeGuest(token, computer, extra.id)
        }
        const there = new Set(listed.map((g) => g.id))
        for (const missing of this.guests.filter((g) => !there.has(g.id))) {
          await this.deps.api.addGuest(token, computer, missing.name).catch(() => undefined)
        }
      })
      return 'ok'
    } catch (error) {
      return this.cloudState(error)
    }
  }

  private cloudState(error: unknown): ComputerGuestsResult['cloud'] {
    if (error instanceof NotSignedIn || refused(error)) return 'signed_out'
    if (error instanceof NoComputer) return 'no_relay'
    if (error instanceof AccountNetworkError) return 'unavailable'
    if (error instanceof AccountServiceError && error.status === 404) return 'no_relay'
    throw error
  }

  private async withCloud<T>(call: (token: string, computer: string) => Promise<T>): Promise<T> {
    const computer = await this.deps.relayId()
    if (!computer) throw new NoComputer()
    return this.deps.account.withAccessToken((token) => call(token, computer), refused)
  }

  private save(): Promise<void> {
    const data: GuestsFile = { version: 1, guests: this.guests }
    const write = this.writes.then(() =>
      writeFileAtomic(this.file, `${JSON.stringify(data, null, 2)}\n`, 0o600),
    )
    this.writes = write.catch(() => undefined)
    return write
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}

/** This computer has no relay identity, so Kite Cloud does not know it. */
class NoComputer extends Error {}
