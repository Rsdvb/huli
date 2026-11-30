// Huli: the review demo computer's account (tools/huli/README.md, Review demo computer), made and
// signed in without a person or a browser: an invite and a password make it, as the sign-up page
// does, and the daemon signs in with the password alone, confirming its own device code on the
// service's pages as a person would.

import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AccountApi, DAEMON_CLIENT } from '@shared/account-api'
import {
  registerWithInvite,
  signInWithPassword,
  PasswordSignInError,
} from '../../src/daemon/password-sign-in'
import { runAdmin } from '../src/admin'
import { hashPassword, newTotpSecret } from '../src/secrets'
import { makeServer, type ServerParts } from '../src/server'
import { passwordOnly } from '../src/store'
import { makeMember, makeOwner } from './accounts'

const PASSWORD = 'a long demo password nobody types'
const INFO = {
  kind: 'daemon' as const,
  name: 'Kite Demo',
  os: 'Linux',
  arch: 'arm64',
  version: '1',
}

let clock = Date.UTC(2026, 10, 30, 12, 0, 0)
const now = () => clock
let parts: ServerParts
let base: string
let dir: string
const lines: string[] = []

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'huli-demo-account-'))
  parts = makeServer({ origin: 'http://127.0.0.1', dataDir: dir, trustProxy: true }, null, {
    now,
    log: (line) => lines.push(line),
  })
  const password = await hashPassword(PASSWORD)
  makeOwner(parts.store, { password, totp: newTotpSecret(), totpLastStep: -1, recovery: [] })
  makeMember(parts.store, 'pal', passwordOnly(password))
  await new Promise<void>((resolve) => parts.server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(parts.server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => parts.server.close(resolve))
  rmSync(dir, { recursive: true, force: true })
})

const api = () => new AccountApi(base, fetch, now)
/** The poll's wait, which moves the service's clock on instead. */
const wait = async (ms: number) => {
  clock += ms
}

describe('Huli: the demo account', () => {
  it('is made with an invite and a password alone', async () => {
    const invite = runAdmin(parts.admin, { op: 'invite', days: 1 })
    if (!invite.ok) throw new Error('no invite')
    const code = (invite.answer as { code: string }).code
    await registerWithInvite({
      base,
      fetch,
      invite: code,
      username: 'kite-demo',
      password: PASSWORD,
    })
    const made = parts.store.findAccount('kite-demo')
    expect(made).toMatchObject({ username: 'kite-demo', totp: null, owner: false })
    // The invite is spent.
    await expect(
      registerWithInvite({
        base,
        fetch,
        invite: code,
        username: 'kite-demo-2',
        password: PASSWORD,
      }),
    ).rejects.toBeInstanceOf(PasswordSignInError)
    expect(parts.store.findAccount('kite-demo-2')).toBeNull()
  })

  it("signs the daemon in with the account's password, without a browser", async () => {
    const tokens = await signInWithPassword({
      api: api(),
      fetch,
      username: 'pal',
      password: PASSWORD,
      clientInfo: INFO,
      wait,
    })
    const me = await api().me(tokens.accessToken)
    const pal = parts.store.findAccount('pal')!
    expect(me.account.id).toBe(pal.id)
    const families = parts.store.families(pal.id)
    expect(families.map((family) => family.clientId)).toEqual([DAEMON_CLIENT])
    // Signed in as the daemon, it may put a host on the relay; its token refreshes as the daemon's.
    expect((await api().refresh(DAEMON_CLIENT, tokens.refreshToken)).accessToken).toBeTruthy()
  })

  it('is refused with a wrong password, and for an account that takes a code', async () => {
    await expect(
      signInWithPassword({
        api: api(),
        fetch,
        username: 'pal',
        password: 'not the password',
        clientInfo: INFO,
        wait,
      }),
    ).rejects.toMatchObject({ reason: 'password' })
    await expect(
      signInWithPassword({
        api: api(),
        fetch,
        username: 'owner',
        password: PASSWORD,
        clientInfo: INFO,
        wait,
      }),
    ).rejects.toMatchObject({ reason: 'code' })
    // Nothing was approved for either.
    const owner = parts.store.findAccount('owner')!
    expect(parts.store.families(owner.id)).toEqual([])
  })

  it('never puts the password in a log line', () => {
    expect(lines.join('\n')).not.toContain(PASSWORD)
  })
})
