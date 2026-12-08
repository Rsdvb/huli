// The phone's way to its computer through the relay, apart from React: what it saves of a computer
// from a pairing and each welcome, where a welcome without a relay keeps the one known.

import { describe, expect, it } from 'vitest'
import type { Welcome } from '@shared/remote/protocol'
import { RELAY_URL, type HostRelay } from '@shared/remote/relay'
import { pairedHost, welcomePatch } from '../src/hostRecord'
import type { SavedHost } from '../src/store'

const RELAY: HostRelay = { id: 'b2ydzmmtqcr7m66ylx5ohdilui', urls: [RELAY_URL] }

function welcome(fields: Partial<Welcome> = {}): Welcome {
  return {
    type: 'welcome',
    protocol: 4,
    host: { name: 'DESKTOP-1', platform: 'win32', version: '1' },
    features: [],
    role: 'owner',
    device: { id: '009f067c6ea1eda204eb2334c9797025', name: 'iPhone' },
    terminal: false,
    addresses: [{ host: '192.168.1.5', port: 56514 }],
    ...fields,
  }
}

const saved: SavedHost = {
  id: 'abc',
  hostKey: 'key',
  name: 'DESKTOP-1',
  deviceName: 'iPhone',
  addresses: [{ host: '100.64.0.2', port: 56514 }],
  relay: RELAY,
}

describe('the saved computer', () => {
  it('takes the relay from the welcome, else from the pairing code', () => {
    const fromCode = pairedHost({
      id: 'abc',
      hostKey: 'key',
      welcome: welcome(),
      addresses: [],
      relay: RELAY,
      now: 1,
    })
    expect(fromCode.relay).toEqual(RELAY)
    const moved: HostRelay = { id: RELAY.id, urls: ['https://other.example'] }
    const fromWelcome = pairedHost({
      id: 'abc',
      hostKey: 'key',
      welcome: welcome({ relay: moved }),
      addresses: [],
      relay: RELAY,
      now: 1,
    })
    expect(fromWelcome.relay).toEqual(moved)
    const none = pairedHost({
      id: 'abc',
      hostKey: 'key',
      welcome: welcome(),
      addresses: [],
      now: 1,
    })
    expect('relay' in none).toBe(false)
  })

  it('keeps a known relay and addresses when a welcome carries none', () => {
    const patch = welcomePatch(saved, welcome({ addresses: [] }), null, 5)
    expect('relay' in patch).toBe(false)
    expect({ ...saved, ...patch }.relay).toEqual(RELAY)
    expect(patch.addresses).toEqual(saved.addresses)
  })

  it('learns a relay from a later welcome when it paired without one', () => {
    const before: SavedHost = { ...saved }
    delete before.relay
    const patch = welcomePatch(before, welcome({ relay: RELAY }), null, 5)
    expect({ ...before, ...patch }.relay).toEqual(RELAY)
  })
})
