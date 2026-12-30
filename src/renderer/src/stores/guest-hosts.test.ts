import { beforeEach, describe, expect, it } from 'vitest'
import type { HostConnection } from '@shared/remote/hosts'
import { guestKindAt, mayAsk, ownHosts, syncGuestHosts, useGuestHostsStore } from './guest-hosts'

const online = (...features: string[]) =>
  ({ state: 'online', features }) as unknown as HostConnection
const offline = { state: 'offline' } as HostConnection

describe('Huli: the computers this one is a guest on', () => {
  beforeEach(() => useGuestHostsStore.setState({ kinds: {} }))

  it('knows them by what they said, also while they are away', () => {
    syncGuestHosts([
      { id: 'mine', connection: online('push') },
      { id: 'lab', connection: online('guest') },
      { id: 'folder', connection: online('guest', 'guest-folder') },
    ])
    expect(['mine', 'lab', 'folder', 'gone'].map(guestKindAt)).toEqual([
      null,
      'full',
      'folder',
      null,
    ])
    syncGuestHosts([
      { id: 'mine', connection: offline },
      { id: 'lab', connection: offline },
    ])
    expect(['mine', 'lab', 'folder'].map(guestKindAt)).toEqual([null, 'full', null])
    // Paired again as the owner's.
    syncGuestHosts([{ id: 'lab', connection: online('push') }])
    expect(guestKindAt('lab')).toBeNull()
  })

  it('asks them only for what a guest may have, and updates none of them', () => {
    const hosts = [
      { id: 'mine', connection: online('push') },
      { id: 'lab', connection: online('guest') },
    ]
    syncGuestHosts(hosts)
    for (const method of ['updates.check', 'agents.updateCli', 'tasks.list', 'bots.list']) {
      expect(mayAsk('mine', method), method).toBe(true)
      expect(mayAsk(null, method), method).toBe(true)
      expect(mayAsk('lab', method), method).toBe(false)
    }
    expect(mayAsk('lab', 'sessions.list')).toBe(true)
    expect(ownHosts(hosts).map(({ id }) => id)).toEqual(['mine'])
  })

  it('keeps the same state while nothing changed', () => {
    syncGuestHosts([{ id: 'lab', connection: online('guest') }])
    const { kinds } = useGuestHostsStore.getState()
    syncGuestHosts([{ id: 'lab', connection: online('guest') }])
    expect(useGuestHostsStore.getState().kinds).toBe(kinds)
  })
})
