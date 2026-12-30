// Huli: who the owner lets use this computer (Settings › Remote access › 允许其他账号使用). Kite
// Cloud accounts are kept here, in `remote/guests.json`, and in Kite Cloud, which lists the computer
// to them and lets their devices through its relay; this file is the one the computer goes by, so
// Kite Cloud cannot add a guest of its own. Guests paired on the LAN with a guest code are their
// devices: they are listed from the paired devices and go with them. Removing a guest forgets its
// devices, which ends their connections, and stops its sessions' running turns.
//
// The owner may hold a guest to one folder and one VM, or to the sessions shared with it
// (`@shared/remote/guest-limit`): kept in the file for an account, with its devices for the LAN's.

import { randomBytes } from 'node:crypto'
import { readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { AccountNetworkError, AccountServiceError } from '@shared/account-api'
import type { ComputerGuest, ComputerGuestsResult, GuestLimitError } from '@shared/computer-guests'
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
import {
  inFolderOf,
  isGuestFolder,
  parseGuestLimit,
  sameFolder,
  type GuestLimit,
} from '@shared/remote/guest-limit'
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
/** The list of changes kept in a folder of many projects, whose VMs get a folder of their own. */
const COLLECTION_FILE = '整理清单.md'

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
  /** Holds the guest's devices to the limit from now, whose sessions open again under it. */
  limitGuestDevices(id: string, limit: GuestLimit | null): Promise<boolean>
  /** Lets Kite run git again in a folder a guest was given. */
  releaseFolder?(folder: string): void
  homeDir?: string
  /** The Kite Cloud guests changed: the remote host goes by the new list. */
  changed(): void
  /** Tells the agent host every guest, whom a session can be shared with. */
  push?(guests: DeviceGuest[]): void
  /** Stops the running turns of the guest's sessions. */
  stopTurns(guestId: string): void
  log: Logger
  now?: () => number
}

/** What the owner asked to hold a guest to cannot be, as the settings say it. */
export class GuestLimitRefused extends Error {
  constructor(readonly reason: GuestLimitError) {
    super(`A guest cannot be held to this: ${reason}`)
  }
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
  /** The folders guests were given, as the agent host keeps them. */
  private folders: string[] = []

  constructor(private readonly deps: ComputerGuestsDeps) {
    this.file = join(deps.userDataPath, 'remote', 'guests.json')
  }

  /** The Kite Cloud guests, as the remote host is told them. */
  cloudGuests(): DeviceGuest[] {
    return this.guests.map(({ id, name, limit }) => ({ id, name, ...(limit ? { limit } : {}) }))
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
    return this.view().map(({ id, name, limit }) => ({ id, name, ...(limit ? { limit } : {}) }))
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
    return this.result(cloud)
  }

  /** The agent host's list of the folders guests were given. */
  setFolders(folders: unknown[]): void {
    this.folders = folders.filter(isGuestFolder)
  }

  /** The owner looked through a folder no guest has any more, where Kite may run git again. */
  releaseFolder(value: unknown): ComputerGuestsResult {
    const folder = this.leftFolders().find((each) => sameFolder(value, each))
    if (folder !== undefined) {
      this.folders = this.folders.filter((each) => each !== folder)
      this.deps.releaseFolder?.(folder)
    }
    return this.result('ok')
  }

  /**
   * What the settings ask to hold a guest to, checked against the disk and the other guests, with
   * the folder as the computer names it; null for a full guest. Throws `GuestLimitRefused`.
   */
  async checkLimit(value: unknown, guestId: string | null): Promise<GuestLimit | null> {
    if (value === null) return null
    const limit = parseGuestLimit(value)
    if (!limit) throw new GuestLimitRefused('folder_refused')
    if (limit.kind === 'watch') return limit
    const folder = await realpath(resolve(limit.path)).catch(() => null)
    const names = folder && (await readdir(folder).catch(() => null))
    if (!folder || !names || !(await stat(folder)).isDirectory()) {
      throw new GuestLimitRefused('folder_missing')
    }
    const own = [this.deps.homeDir ?? homedir(), this.deps.userDataPath]
    const real = await Promise.all(own.map((dir) => realpath(dir).catch(() => dir)))
    if (
      !isGuestFolder(folder) ||
      // Neither what holds the owner's own files and Kite's, nor a folder within Kite's.
      real.some((dir) => inFolderOf(dir, folder)) ||
      inFolderOf(folder, real[1]!)
    ) {
      throw new GuestLimitRefused('folder_refused')
    }
    if (names.includes(COLLECTION_FILE)) throw new GuestLimitRefused('folder_collection')
    // What one guest leaves in the VM the other reads, so a VM is for one folder.
    const taken = this.view().some(
      (guest) =>
        guest.id !== guestId &&
        guest.limit?.kind === 'folder' &&
        guest.limit.environment === limit.environment &&
        !sameFolder(folder, guest.limit.path),
    )
    if (taken) throw new GuestLimitRefused('vm_taken')
    return { kind: 'folder', path: folder, environment: limit.environment }
  }

  /** Why a guest cannot be held to `value`, for the settings to say as it is picked, or null. */
  async refusal(value: unknown, guestId: string | null): Promise<GuestLimitError | null> {
    await this.load()
    const limit = await this.checkedLimit(value, guestId)
    return 'refused' in limit ? limit.refused : null
  }

  /** `checkLimit` with a refusal as its answer. */
  private async checkedLimit(
    value: unknown,
    guestId: string | null,
  ): Promise<{ to: GuestLimit | null } | { refused: GuestLimitError }> {
    try {
      return { to: await this.checkLimit(value, guestId) }
    } catch (error) {
      if (error instanceof GuestLimitRefused) return { refused: error.reason }
      throw error
    }
  }

  /** Holds a guest to something else from now, or with null to nothing. */
  async limit(id: string, value: unknown): Promise<ComputerGuestsResult> {
    await this.load()
    const guest = this.view().find((each) => each.id === id)
    if (!guest) return this.result('ok')
    const limit = await this.checkedLimit(value, id)
    if ('refused' in limit) return { ...this.result('ok'), error: limit.refused }
    const { to } = limit
    if (!isLanGuest(id)) {
      this.guests = this.guests.map((each) => {
        if (each.id !== id) return each
        const next = { ...each }
        delete next.limit
        return to ? { ...next, limit: to } : next
      })
      await this.save()
    }
    // Its connections end before anything goes by the new limit, so none works under the old.
    const held = await this.deps.limitGuestDevices(id, to)
    this.changed()
    if (!held) throw new Error(`Could not hold the devices of guest ${id}`)
    return this.result('ok')
  }

  /** Lets the Kite Cloud account `username` use the computer, held to `value` unless it is null. */
  async add(username: unknown, value: unknown = null): Promise<ComputerGuestsResult> {
    await this.load()
    const limit = await this.checkedLimit(value, null)
    if ('refused' in limit) return { ...this.result('ok'), error: limit.refused }
    const name = typeof username === 'string' ? username.trim().toLowerCase() : ''
    if (!isCloudUsername(name)) throw new Error('Not a Kite Cloud username')
    if (this.guests.length >= MAX_GUESTS) {
      return { ...this.result('ok'), error: 'too_many' }
    }
    let guest: Awaited<ReturnType<ComputerGuestsDeps['api']['addGuest']>>
    try {
      guest = await this.withCloud((token, computer) =>
        this.deps.api.addGuest(token, computer, name),
      )
    } catch (error) {
      const code = error instanceof AccountServiceError ? error.code : null
      if (code === 'no_account' || code === 'own_account' || code === 'too_many') {
        return { ...this.result('ok'), error: code }
      }
      return this.result(this.cloudState(error))
    }
    if (!this.guests.some((g) => g.id === guest.id)) {
      this.guests.push({
        id: guest.id,
        name: guest.username,
        ...(limit.to ? { limit: limit.to } : {}),
        addedAt: this.now(),
      })
      await this.save()
      this.changed()
    }
    return this.result('ok')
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
    return { ...this.result(cloud), local, cloudRemoved }
  }

  /** A new LAN guest, by the name the owner gives, for a guest pairing code. */
  async newLanGuest(name: string, value: unknown = null): Promise<DeviceGuest> {
    await this.load()
    const limit = await this.checkLimit(value, null)
    const id = `${LAN_GUEST_PREFIX}${randomBytes(12).toString('hex')}`
    return { id, name, ...(limit ? { limit } : {}) }
  }

  /**
   * A LAN guest there is, for a code that pairs one more of its devices, so that they see the same
   * sessions; null for one that is gone, and for an account, whose devices join by themselves.
   */
  async lanGuest(id: string): Promise<DeviceGuest | null> {
    await this.load()
    return (isLanGuest(id) && this.everyGuest().find((guest) => guest.id === id)) || null
  }

  /** The folders guests had, which the owner has not looked through since. */
  private leftFolders(): string[] {
    const held = this.view().flatMap(({ limit }) => (limit?.kind === 'folder' ? [limit.path] : []))
    return this.folders.filter((folder) => !held.some((path) => sameFolder(folder, path)))
  }

  private result(cloud: ComputerGuestsResult['cloud']): ComputerGuestsResult {
    return { cloud, guests: this.view(), leftFolders: this.leftFolders() }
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
        ...(guest.limit ? { limit: guest.limit } : {}),
        addedAt: device.addedAt,
        devices: of(guest.id),
      })
    }
    return [
      ...this.guests.map((g): ComputerGuest => ({
        id: g.id,
        name: g.name,
        kind: 'cloud',
        ...(g.limit ? { limit: g.limit } : {}),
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
