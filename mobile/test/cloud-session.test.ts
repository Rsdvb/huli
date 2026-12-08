// The phone's Kite Cloud sign-in across launches, apart from React and the Keychain: an app update
// relaunches the app with only what the vault kept, often after the access token lapsed. What must
// hold: the sign-in survives a relaunch, a network failure or a server error during the refresh,
// a Keychain that cannot be read yet, and a Keychain write that failed once; it ends only when the
// cloud answers that it ended (invalid_grant), and then a relaunch still says so until dismissed.

import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { AccountNetworkError, AccountServiceError, type TokenSet } from '@shared/account-api'
import { MOBILE_CLIENT, MOBILE_REDIRECT } from '@shared/huli-cloud'
import { CloudSession, type CloudSessionEnv } from '@shared/huli-signin'

const ME = {
  account: { id: 'acct', email: 'me@example.com', name: null, avatarUrl: null },
  subscription: 'active',
  plan: null,
  usage: null,
  points: null,
}

/** A phone: its Keychain outlives every launch; each launch is a new CloudSession over it. */
function phone() {
  const clock = { t: 1_000_000 }
  const keychain: { text: string | null; readFails: boolean; writeFails: boolean } = {
    text: null,
    readFails: false,
    writeFails: false,
  }
  let issued = 0
  /** The cloud's current refresh token; a rotation replaces it. */
  let current: string | null = null
  const issue = (): TokenSet => {
    issued++
    current = `refresh-${issued}`
    return {
      accessToken: `access-${issued}`,
      refreshToken: current,
      accessExpiresAt: clock.t + 55 * 60_000,
    }
  }
  const api = {
    base: 'https://cloud.test',
    exchangeCode: vi.fn(async () => issue()),
    refresh: vi.fn(async (_client: string, token: string): Promise<TokenSet> => {
      if (token !== current) throw new AccountServiceError('invalid_grant', 'old token', 400)
      return issue()
    }),
    revoke: vi.fn(async () => {}),
    me: vi.fn(async () => ME),
    relayToken: vi.fn(async (token: string) => ({
      token: `relay-for-${token}`,
      expiresAt: clock.t + 60 * 60_000,
    })),
  }
  const launch = (): CloudSession => {
    const env: CloudSessionEnv = {
      api,
      vault: {
        read: async () => {
          if (keychain.readFails) throw new Error('errSecInteractionNotAllowed')
          return keychain.text
        },
        write: async (text) => {
          if (keychain.writeFails) throw new Error('errSecIO')
          keychain.text = text
        },
        clear: async () => {
          keychain.text = null
        },
      },
      authenticate: async (url) => {
        const state = new URL(url).searchParams.get('state')!
        return `${MOBILE_REDIRECT}?code=c&state=${encodeURIComponent(state)}`
      },
      random: (bytes) => Uint8Array.from({ length: bytes }, (_, i) => i & 0xff),
      sha256: async (bytes) => new Uint8Array(createHash('sha256').update(bytes).digest()),
      info: { name: 'iPhone', os: 'iOS 27', arch: 'iPhone', version: '0.20261207.90' },
      now: () => clock.t,
    }
    return new CloudSession(env)
  }
  return { clock, keychain, api, launch }
}

const HOUR = 60 * 60_000

describe("the phone's Kite Cloud sign-in across app updates", () => {
  it('stays signed in after a relaunch with a lapsed access token', async () => {
    const p = phone()
    const first = p.launch()
    expect(await first.signIn()).toBe('signed-in')
    // The update lands while the app is closed for a day.
    p.clock.t += 24 * HOUR
    const next = p.launch()
    expect((await next.load()).state).toBe('signed-in')
    expect(await next.relayToken()).toBe('relay-for-access-2')
    expect(p.api.refresh).toHaveBeenCalledWith(MOBILE_CLIENT, 'refresh-1')
    expect(JSON.parse(p.keychain.text!).refreshToken).toBe('refresh-2')
    // And again after the next update.
    p.clock.t += 24 * HOUR
    const third = p.launch()
    await third.load()
    expect(await third.accessToken()).toBe('access-3')
  })

  it('refreshes once for the relay, the account list and a 401 retry at the same time', async () => {
    const p = phone()
    await p.launch().signIn()
    p.clock.t += 2 * HOUR
    const s = p.launch()
    await s.load()
    const [relay, list, again] = await Promise.all([
      s.relayToken(),
      s.withAccess(async (token) => token),
      s.accessToken(),
    ])
    expect(p.api.refresh).toHaveBeenCalledTimes(1)
    expect([relay, list, again]).toEqual(['relay-for-access-2', 'access-2', 'access-2'])
    expect(s.status().state).toBe('signed-in')
  })

  it('keeps the sign-in through a network failure, a timeout or a server error', async () => {
    const p = phone()
    await p.launch().signIn()
    p.clock.t += 2 * HOUR
    const s = p.launch()
    await s.load()
    const failures = [
      new AccountNetworkError('The Internet connection appears to be offline.'),
      new AccountNetworkError('The operation was aborted due to timeout'),
      new AccountServiceError('server_error', '/api/oauth/token answered 502', 502),
      // A proxy's page that happens to say invalid_grant with a 5xx is not the cloud's answer.
      new AccountServiceError('invalid_grant', 'upstream', 503),
    ]
    for (const failure of failures) {
      p.api.refresh.mockRejectedValueOnce(failure)
      expect(await s.relayToken()).toBeNull()
      expect(s.status().state).toBe('signed-in')
      expect(JSON.parse(p.keychain.text!).refreshToken).toBe('refresh-1')
    }
    // Relaunched after all that, the kept sign-in still works.
    const next = p.launch()
    await next.load()
    expect(await next.accessToken()).toBe('access-2')
  })

  it('ends only when the cloud says so, and says so after a relaunch until dismissed', async () => {
    const p = phone()
    await p.launch().signIn()
    p.clock.t += 2 * HOUR
    const s = p.launch()
    await s.load()
    const seen: string[] = []
    s.onChanged((status) => seen.push(status.state))
    p.api.refresh.mockRejectedValueOnce(new AccountServiceError('invalid_grant', 'revoked', 400))
    expect(await s.relayToken()).toBeNull()
    expect(s.status()).toEqual({ state: 'signed-out', reason: 'revoked' })
    expect(seen).toContain('signed-out')
    expect(p.keychain.text).not.toContain('refresh-')

    const next = p.launch()
    expect(await next.load()).toEqual({ state: 'signed-out', reason: 'revoked' })
    expect(await next.accessToken()).toBeNull()
    await next.dismissRevoked()
    expect(next.status()).toEqual({ state: 'signed-out', reason: null })
    expect(p.keychain.text).toBeNull()
    expect(await p.launch().load()).toEqual({ state: 'signed-out', reason: null })
  })

  it('a new sign-in replaces the notice that the last one ended', async () => {
    const p = phone()
    await p.launch().signIn()
    p.clock.t += 2 * HOUR
    const s = p.launch()
    await s.load()
    p.api.refresh.mockRejectedValueOnce(new AccountServiceError('invalid_grant', 'revoked', 400))
    await s.accessToken()
    expect(await s.signIn()).toBe('signed-in')
    expect(s.status().state).toBe('signed-in')
    expect((await p.launch().load()).state).toBe('signed-in')
  })

  it('reads a Keychain that could not be read at launch again, and never clears it', async () => {
    const p = phone()
    await p.launch().signIn()
    const kept = p.keychain.text
    p.keychain.readFails = true
    const s = p.launch()
    expect(await s.load()).toEqual({ state: 'signed-out', reason: null })
    expect(await s.accessToken()).toBeNull()
    expect(p.keychain.text).toBe(kept)
    // Unlocked now: the next ask reads it.
    p.keychain.readFails = false
    expect(await s.accessToken()).toBe('access-2')
    expect(s.status().state).toBe('signed-in')
    const t = p.launch()
    p.keychain.readFails = true
    await t.load()
    p.keychain.readFails = false
    expect((await t.retryLoad()).state).toBe('signed-in')
  })

  it('writes a rotated refresh token again when the Keychain refused it once', async () => {
    const p = phone()
    await p.launch().signIn()
    p.clock.t += 2 * HOUR
    const s = p.launch()
    await s.load()
    p.keychain.writeFails = true
    expect(await s.accessToken()).toBe('access-2')
    expect(JSON.parse(p.keychain.text!).refreshToken).toBe('refresh-1')
    p.keychain.writeFails = false
    expect(await s.accessToken()).toBe('access-2')
    expect(JSON.parse(p.keychain.text!).refreshToken).toBe('refresh-2')
    p.clock.t += 2 * HOUR
    const next = p.launch()
    await next.load()
    expect(await next.accessToken()).toBe('access-3')
    expect(next.status().state).toBe('signed-in')
  })

  it('leaves a record a later version wrote, and clears only one no version can read', async () => {
    const p = phone()
    p.keychain.text = JSON.stringify({ v: 2, something: 'new' })
    expect((await p.launch().load()).state).toBe('signed-out')
    expect(p.keychain.text).toBe(JSON.stringify({ v: 2, something: 'new' }))
    p.keychain.text = 'not json'
    await p.launch().load()
    expect(p.keychain.text).toBeNull()
  })
})
