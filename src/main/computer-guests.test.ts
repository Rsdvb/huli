// Huli: who the owner lets use the computer, as main keeps it: this computer's list is the one the
// computer goes by, Kite Cloud is brought in line with it, removing a guest turns its devices away
// before Kite Cloud hears of it, and what the page sends is checked first.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountNetworkError, AccountServiceError } from '@shared/account-api'
import type { ComputerGuestEntry } from '@shared/huli-cloud'
import type { PairedDevice } from '@shared/remote/device'
import type { GuestLimit } from '@shared/remote/guest-limit'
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
  const limits: [string, GuestLimit | null][] = []
  const released: string[] = []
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
    limitGuestDevices: async (id, limit) => {
      limits.push([id, limit])
      devices = devices.map((d) =>
        d.guest?.id === id && id.startsWith('lan-')
          ? { ...d, guest: { id, name: d.guest.name, ...(limit ? { limit } : {}) } }
          : d,
      )
      return true
    },
    releaseFolder: (folder) => released.push(folder),
    homeDir: path.join(dir, 'home'),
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
    limits,
    released,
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

  it('holds a guest to one folder and one VM, and checks the folder on disk', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'kite-guest-folder-')))
    dirs.push(root)
    const t = setup(path.join(root, 'data'))
    const folder = (name: string): string => {
      mkdirSync(path.join(root, name), { recursive: true })
      return path.join(root, name)
    }
    const vm = (n: string): string => `cage-${n.repeat(24)}`
    const to = (at: string, n = 'a'): GuestLimit => ({
      kind: 'folder',
      path: at,
      environment: vm(n),
    })
    const [mine, other] = [folder('mine'), folder('other')]
    folder('data/home')
    writeFileSync(path.join(folder('many'), '整理清单.md'), '')
    writeFileSync(path.join(root, 'file'), '')
    for (const [limit, why] of [
      [to(path.join(root, 'gone')), 'folder_missing'],
      [to(path.join(root, 'file')), 'folder_missing'],
      // What holds the owner's home or Kite's data, and what lies in the latter.
      [to(root), 'folder_refused'],
      [to(path.join(root, 'data', 'home')), 'folder_refused'],
      [to(path.join(root, 'many')), 'folder_collection'],
      [{ kind: 'folder', path: mine, environment: 'default' }, 'folder_refused'],
      [{ kind: 'everything' }, 'folder_refused'],
    ] as const) {
      expect(await t.guests.refusal(limit, null), JSON.stringify(limit)).toBe(why)
    }
    expect(await t.guests.refusal(to(mine), null)).toBeNull()
    expect(await t.guests.refusal({ kind: 'watch' }, null)).toBeNull()

    const added = await t.guests.add('labmate', to(mine))
    expect(added.guests[0]).toMatchObject({ id: 'labmate-id', limit: to(mine) })
    expect(t.guests.cloudGuests()[0]?.limit).toEqual(to(mine))
    // A VM is for one folder; two guests may share both.
    expect((await t.guests.add('friend', to(other))).error).toBe('vm_taken')
    expect(await t.guests.refusal(to(mine), null)).toBeNull()
    expect(await t.guests.refusal(to(other), 'labmate-id')).toBeNull()

    // Read again from the file, and one that does not read is no guest rather than a full one.
    const again = new ComputerGuests(t.deps)
    await again.load()
    expect(again.cloudGuests()[0]?.limit).toEqual(to(mine))

    expect((await t.guests.limit('labmate-id', to(other, 'b'))).guests[0]?.limit).toEqual(
      to(other, 'b'),
    )
    expect((await t.guests.limit('labmate-id', null)).guests[0]?.limit).toBeUndefined()
    const lan = 'lan-0123456789abcdef01234567'
    const watching = await t.guests.limit(lan, { kind: 'watch' })
    expect(watching.guests.find((g) => g.id === lan)?.limit).toEqual({ kind: 'watch' })
    expect(t.limits.map(([id]) => id)).toEqual(['labmate-id', 'labmate-id', lan])
    expect((await t.guests.newLanGuest('Bob', to(mine))).limit).toEqual(to(mine))
    await expect(t.guests.newLanGuest('Bob', to(root))).rejects.toThrow('folder_refused')
  })

  it('lists the folders no guest has any more until the owner lets git run there', async () => {
    const t = setup()
    const [left, held] = [path.resolve('/left'), path.resolve('/held')]
    const lan = 'lan-0123456789abcdef01234567'
    t.deps.devices = () => [
      device('x', {
        id: lan,
        name: 'Alice',
        limit: { kind: 'folder', path: held, environment: `cage-${'a'.repeat(24)}` },
      }),
    ]
    t.guests.setFolders([left, held, 7])
    expect((await t.guests.list()).leftFolders).toEqual([left])
    expect(t.guests.releaseFolder(held).leftFolders).toEqual([left])
    expect(t.guests.releaseFolder(left).leftFolders).toEqual([])
    expect(t.released).toEqual([left])
  })

  it('checks what the page sends', async () => {
    expect(lanGuestName('  Alice ')).toBe('Alice')
    for (const bad of ['', '   ', 'a\nb', 'x'.repeat(65), 7, null]) {
      expect(() => lanGuestName(bad)).toThrow()
    }
    expect(guestIdArg('lan-0123456789abcdef01234567')).toBe('lan-0123456789abcdef01234567')
    for (const bad of ['', 'a b', '../x', 7, 'x'.repeat(65)]) {
      expect(() => guestIdArg(bad)).toThrow()
    }
    const t = setup()
    expect((await t.guests.newLanGuest('Bob')).id).toMatch(/^lan-[0-9a-f]{24}$/)
  })

  it('gives one more device of a LAN guest there is the same guest, and no other', async () => {
    const t = setup()
    const lan = 'lan-0123456789abcdef01234567'
    expect(await t.guests.lanGuest(lan)).toEqual({ id: lan, name: 'Alice' })
    await t.guests.limit(lan, { kind: 'watch' })
    expect(await t.guests.lanGuest(lan)).toEqual({
      id: lan,
      name: 'Alice',
      limit: { kind: 'watch' },
    })
    // An account's devices join by themselves, and one never paired or removed is nobody.
    await t.guests.add('labmate')
    expect(await t.guests.lanGuest('labmate-id')).toBeNull()
    expect(await t.guests.lanGuest('lan-ffffffffffffffffffffffff')).toBeNull()
    await t.guests.remove(lan)
    expect(await t.guests.lanGuest(lan)).toBeNull()
  })
})
