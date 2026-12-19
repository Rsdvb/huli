// Huli: who the owner lets use the computer, as main keeps it: this computer's list is the one the
// computer goes by, Kite Cloud is brought in line with it, removing a guest turns its devices away
// before Kite Cloud hears of it, and what the page sends is checked first.

import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountNetworkError, AccountServiceError } from '@shared/account-api'
import type { ComputerGuestEntry } from '@shared/huli-cloud'
import type { PairedDevice } from '@shared/remote/device'
import {
  ComputerGuests,
  guestIdArg,
  lanGuestName,
  type ComputerGuestsDeps,
} from './computer-guests'
import type { Logger } from './log'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const COMPUTER = 'a'.repeat(26)

function device(id: string, guest?: PairedDevice['guest']): PairedDevice {
  return {
    id,
    publicKey: 'k',
    name: `Device ${id}`,
    kind: 'ios',
    platform: 'iOS',
    model: '',
    addedAt: 1,
    lastConnectedAt: null,
    account: null,
    ...(guest ? { guest } : {}),
  }
}

function setup(dir = mkdtempSync(path.join(os.tmpdir(), 'kite-computer-guests-'))) {
  dirs.push(dir)
  const cloud = new Map<string, ComputerGuestEntry>()
  const accounts: Record<string, string> = { labmate: 'labmate-id', friend: 'friend-id' }
  let down = false
  const api = {
    guests: vi.fn(async () => {
      if (down) throw new AccountNetworkError('down')
      return [...cloud.values()]
    }),
    addGuest: vi.fn(async (_token: string, computer: string, username: string) => {
      if (down) throw new AccountNetworkError('down')
      expect(computer).toBe(COMPUTER)
      if (username === 'owner') throw new AccountServiceError('own_account', 'own', 400)
      const id = accounts[username]
      if (!id) throw new AccountServiceError('no_account', 'none', 404)
      const entry = { id, username, createdAt: 1 }
      cloud.set(id, entry)
      return entry
    }),
    removeGuest: vi.fn(async (_token: string, _computer: string, id: string) => {
      if (down) throw new AccountNetworkError('down')
      return cloud.delete(id)
    }),
  }
  let devices = [
    device('own'),
    device('guest-phone', { id: 'labmate-id', name: 'labmate' }),
    device('lan-phone', { id: 'lan-0123456789abcdef01234567', name: 'Alice' }),
  ]
  const removed: string[] = []
  const stopped: string[] = []
  const changed = vi.fn()
  const deps: ComputerGuestsDeps = {
    userDataPath: dir,
    account: { withAccessToken: (call) => call('token') },
    api,
    relayId: async () => COMPUTER,
    devices: () => devices,
    removeGuestDevices: async (id) => {
      removed.push(...devices.filter((d) => d.guest?.id === id).map((d) => d.id))
      devices = devices.filter((d) => d.guest?.id !== id)
      return true
    },
    changed,
    stopTurns: (id) => stopped.push(id),
    log: { warn: () => {}, info: () => {}, error: () => {} } as unknown as Logger,
  }
  return {
    deps,
    guests: new ComputerGuests(deps),
    dir,
    cloud,
    api,
    removed,
    stopped,
    changed,
    setDown: (value: boolean) => (down = value),
  }
}

describe('Huli: the computer’s guests', () => {
  it('adds a Kite Cloud account to both lists, and says why one cannot be', async () => {
    const t = setup()
    const added = await t.guests.add(' LabMate ')
    expect(added.error).toBeUndefined()
    expect(t.guests.cloudGuests()).toEqual([{ id: 'labmate-id', name: 'labmate' }])
    expect(t.changed).toHaveBeenCalled()
    expect(added.guests.map((g) => [g.name, g.kind, g.devices.map((d) => d.id)])).toEqual([
      ['labmate', 'cloud', ['guest-phone']],
      ['Alice', 'lan', ['lan-phone']],
    ])
    expect((await t.guests.add('nobody')).error).toBe('no_account')
    expect((await t.guests.add('owner')).error).toBe('own_account')
    t.setDown(true)
    expect(await t.guests.add('friend')).toMatchObject({ cloud: 'unavailable' })
    expect(t.guests.cloudGuests().map((g) => g.id)).toEqual(['labmate-id'])
    await expect(t.guests.add('me@example.com')).rejects.toThrow()
    await expect(t.guests.add(42)).rejects.toThrow()

    // Kept across a restart.
    const again = setup(t.dir)
    await again.guests.load()
    expect(again.guests.cloudGuests()).toEqual([{ id: 'labmate-id', name: 'labmate' }])
  })

  it('reports failed local receipts separately and still attempts cloud removal', async () => {
    const t = setup()
    await t.guests.add('labmate')
    t.deps.removeGuestDevices = async () => false
    expect(await t.guests.remove('labmate-id')).toMatchObject({ local: false, cloudRemoved: true })
    expect(t.stopped).toEqual(['labmate-id'])
    t.deps.removeGuestDevices = async () => {
      throw new Error('timeout')
    }
    expect(await t.guests.remove('labmate-id')).toMatchObject({ local: false, cloudRemoved: false })
  })
  it('removes a guest here first, its devices and turns with it, whatever Kite Cloud says', async () => {
    const t = setup()
    await t.guests.add('labmate')
    t.setDown(true)
    const after = await t.guests.remove('labmate-id')
    expect(after).toMatchObject({ cloud: 'unavailable', local: true, cloudRemoved: false })
    expect(t.guests.cloudGuests()).toEqual([])
    expect(t.removed).toEqual(['guest-phone'])
    expect(t.stopped).toEqual(['labmate-id'])
    // Kite Cloud still holds it; the next list takes it off there.
    expect(t.cloud.has('labmate-id')).toBe(true)
    t.setDown(false)
    expect((await t.guests.list()).cloud).toBe('ok')
    expect(t.cloud.has('labmate-id')).toBe(false)
  })

  it('removes a LAN guest by forgetting its devices, never asking Kite Cloud', async () => {
    const t = setup()
    const after = await t.guests.remove('lan-0123456789abcdef01234567')
    expect(t.removed).toEqual(['lan-phone'])
    expect(after.guests).toEqual([])
    expect(t.api.removeGuest).not.toHaveBeenCalled()
  })

  it('goes by its own list, not one Kite Cloud made up', async () => {
    const t = setup()
    await t.guests.add('labmate')
    t.cloud.delete('labmate-id')
    t.cloud.set('friend-id', { id: 'friend-id', username: 'friend', createdAt: 1 })
    const listed = await t.guests.list()
    expect(listed.cloud).toBe('ok')
    expect([...t.cloud.keys()]).toEqual(['labmate-id'])
    expect(t.guests.cloudGuests().map((g) => g.id)).toEqual(['labmate-id'])
  })

  it('checks what the page sends', () => {
    expect(lanGuestName('  Alice ')).toBe('Alice')
    for (const bad of ['', '   ', 'a\nb', 'x'.repeat(65), 7, null]) {
      expect(() => lanGuestName(bad)).toThrow()
    }
    expect(guestIdArg('lan-0123456789abcdef01234567')).toBe('lan-0123456789abcdef01234567')
    for (const bad of ['', 'a b', '../x', 7, 'x'.repeat(65)]) {
      expect(() => guestIdArg(bad)).toThrow()
    }
    const t = setup()
    expect(t.guests.newLanGuest('Bob').id).toMatch(/^lan-[0-9a-f]{24}$/)
  })
})
