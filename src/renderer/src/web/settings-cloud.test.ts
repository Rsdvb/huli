// Huli: a host's cloud switch as the web client reads it; Kettu's broader settings tests went in
// its test trim (#4175), these stay since a host that leaves the switch out must read as off.

import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import {
  hostSettingsPart,
  type HostAdminEvent,
  type HostSettingsPart,
} from '@shared/remote/host-admin'
import type { LinkState } from '@shared/remote/link'
import { WebSettings, type SettingsLink } from './settings'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

describe('WebSettings host cloud.enabled sync', () => {
  function fakeLink(initialPart: HostSettingsPart) {
    let adminListener: ((event: HostAdminEvent) => void) | null = null
    let stateListener: ((state: LinkState) => void) | null = null
    const request = vi.fn(async (method: string) => {
      if (method === 'settings.get') return initialPart
      throw new Error(`Unexpected method: ${method}`)
    })
    const link: SettingsLink = {
      request,
      onAdminEvent: (listener) => {
        adminListener = listener
        return () => {
          adminListener = null
        }
      },
      onState: (listener) => {
        stateListener = listener
        return () => {
          stateListener = null
        }
      },
    }
    return {
      link,
      request,
      emitConnected: () =>
        stateListener?.({ kind: 'connected' } as unknown as Extract<
          LinkState,
          { kind: 'connected' }
        >),
      emitAdmin: (event: HostAdminEvent) => adminListener?.(event),
    }
  }

  it('reads cloud.enabled from settings.get, follows settings.changed live, and ignores browser storage', async () => {
    // Stale browser storage cannot force cloud.enabled away from the default. Huli: the default
    // is off, so the stale value says on.
    const storage = memoryStorage({
      'kettu.settings': JSON.stringify({ cloud: { enabled: !DEFAULT_SETTINGS.cloud.enabled } }),
    })
    const web = new WebSettings(storage)
    expect(web.current().cloud.enabled).toBe(DEFAULT_SETTINGS.cloud.enabled)

    const hostOn = structuredClone(DEFAULT_SETTINGS)
    hostOn.cloud.enabled = true
    const partOn = hostSettingsPart(hostOn)

    const changes: boolean[] = []
    web.onChanged((next) => changes.push(next.cloud.enabled))

    const fake = fakeLink(partOn)
    web.attach(fake.link)
    fake.emitConnected()

    const loaded = await web.get()
    expect(loaded.cloud.enabled).toBe(true)
    expect(changes).toEqual([true])

    // Live toggle on the host propagates immediately through settings.changed.
    const hostOff = structuredClone(DEFAULT_SETTINGS)
    hostOff.cloud.enabled = false
    fake.emitAdmin({ type: 'settings.changed', settings: hostSettingsPart(hostOff) })
    expect(web.current().cloud.enabled).toBe(false)
    expect(changes).toEqual([true, false])

    // Saving a client setting does not persist cloud into browser localStorage.
    await web.update({ appearance: { codeSize: 'large' } })
    expect(JSON.parse(storage.getItem('kettu.settings') ?? '{}')).not.toHaveProperty('cloud')
  })

  it('defaults cloud.enabled to the default when an older host omits cloud from settings.get', async () => {
    const hostOn = structuredClone(DEFAULT_SETTINGS)
    hostOn.cloud.enabled = true
    const olderPart = hostSettingsPart(hostOn)
    delete olderPart.cloud

    const web = new WebSettings(memoryStorage())
    const fake = fakeLink(olderPart)
    web.attach(fake.link)
    fake.emitConnected()

    const loaded = await web.get()
    expect(loaded.cloud.enabled).toBe(DEFAULT_SETTINGS.cloud.enabled)
  })
})
