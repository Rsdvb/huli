// The account's devices and computers over the API, for the phone, the desktop app and the hosted
// web client: who is signed in, which computers registered on the relay and whether they are
// online, and signing a device out. Only an access token of the account is taken, never a relay
// token, and nothing of another account is ever listed or signed out.
//
// Huli: an account may share a computer of its own with other accounts (its guests), listed,
// added and removed here by the computer's own account alone; a guest's list carries the
// computers shared with it, marked with the account sharing each.

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAX_LISTED_HOSTS, isRelayHostId } from '@shared/remote/relay'
import {
  deviceKind,
  type AccountComputer,
  type AccountDevice,
  type AccountDevices,
} from '@shared/huli-cloud'
import type { Auth } from './auth'
import { readForm, sendError, sendJson } from './http'
import type { Store } from './store'

export interface AccountDevicesOptions {
  store: Store
  auth: Pick<Auth, 'authorize'>
  /** Whether a computer is signed in to the relay now. */
  online(id: string): boolean
  /** A device was signed out: hosts signed in with it, and its connections, leave the relay now. */
  revoked(): void
  /** A computer stopped being shared with an account: that account's devices leave it now. */
  unshared?(): void
  now(): number
  secure: boolean
  log(line: string): void
}

/** The devices and computers of `family`'s account as `family` sees them. */
export function accountDevices(
  store: Store,
  family: { id: string; account: string },
  online: (id: string) => boolean,
  now: number,
): AccountDevices {
  const devices: AccountDevice[] = store.families(family.account).map((f) => ({
    id: f.id,
    kind: deviceKind(f.clientId),
    name: f.info?.name ?? null,
    os: f.info ? `${f.info.os} ${f.info.arch}`.trim() : null,
    version: f.info?.version ?? null,
    createdAt: f.createdAt,
    lastUsedAt: f.lastUsedAt,
    current: f.id === family.id,
  }))
  const computers: AccountComputer[] = store.computers(family.account).map((c) => {
    const live = online(c.id)
    return {
      id: c.id,
      name: c.name,
      platform: c.platform,
      key: c.key,
      signKey: c.signKey,
      device: c.family,
      firstSeen: c.firstSeen,
      // An online computer is seen now; what is written down lags by design.
      lastSeen: live ? now : c.lastSeen,
      online: live,
      pairable: live && c.pairable && c.key !== null,
      current: c.family === family.id,
    }
  })
  for (const { computer: c, ownerName } of store.sharedComputers(family.account)) {
    if (computers.length >= MAX_LISTED_HOSTS) break
    const live = online(c.id)
    computers.push({
      id: c.id,
      name: c.name,
      platform: c.platform,
      key: c.key,
      signKey: c.signKey,
      device: c.family,
      firstSeen: c.firstSeen,
      lastSeen: live ? now : c.lastSeen,
      online: live,
      // The computer takes its guests' requests to be added whatever its own account's devices may.
      pairable: live && c.key !== null,
      current: false,
      sharedBy: ownerName,
    })
  }
  return { devices, computers }
}

export class AccountDevicesApi {
  constructor(private readonly options: AccountDevicesOptions) {}

  /** GET /api/v1/account/devices */
  list(request: IncomingMessage, response: ServerResponse): void {
    const family = this.options.auth.authorize(request, response)
    if (!family) return
    const { store, online, secure, now } = this.options
    sendJson(response, secure, 200, accountDevices(store, family, online, now()))
  }

  /** POST /api/v1/account/devices/revoke: `device=<id>`, or `others=1` for all but the asker. */
  async revoke(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const family = this.options.auth.authorize(request, response)
    if (!family) return
    const { store, secure } = this.options
    const form = await readForm(request)
    const device = form.get('device')
    const others = form.get('others') === '1'
    if (!others && !device) {
      return sendError(response, secure, 400, 'invalid_request', 'Name a device, or others.')
    }
    // Only the asker's own account's devices: another account's id is no such device here.
    const mine = store.families(family.account)
    const targets = others
      ? mine.filter((f) => f.id !== family.id)
      : mine.filter((f) => f.id === device)
    if (!others && targets.length === 0) {
      return sendError(response, secure, 404, 'not_found', 'No such device of the account.')
    }
    for (const target of targets) store.revokeFamily(target.id)
    if (targets.length > 0) {
      this.options.log(`huli-cloud: ${targets.length} device(s) signed out from the API`)
      this.options.revoked()
    }
    sendJson(response, secure, 200, { revoked: targets.length })
  }

  /** GET COMPUTER_GUESTS_PATH?computer=<id>: the accounts a computer of the asker's is shared with. */
  guests(request: IncomingMessage, response: ServerResponse, url: URL): void {
    const family = this.options.auth.authorize(request, response)
    if (!family) return
    const { store, secure } = this.options
    const computer = url.searchParams.get('computer')
    if (!isRelayHostId(computer) || store.computer(computer)?.account !== family.account) {
      return sendError(response, secure, 404, 'not_found', 'No such computer of the account.')
    }
    sendJson(response, secure, 200, { guests: store.computerGuests(computer, family.account) })
  }

  /** POST COMPUTER_GUESTS_PATH: `computer` and `username`, shares the computer with that account. */
  async addGuest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const family = this.options.auth.authorize(request, response)
    if (!family) return
    const { store, secure } = this.options
    const form = await readForm(request)
    const computer = form.get('computer')
    if (!isRelayHostId(computer)) {
      return sendError(response, secure, 400, 'invalid_request', 'Name a computer.')
    }
    const result = store.shareComputer(computer, family.account, form.get('username') ?? '')
    if (result.ok) {
      this.options.log('huli-cloud: a computer was shared with another account')
      return sendJson(response, secure, 200, { guest: result.guest })
    }
    switch (result.reason) {
      case 'computer':
        return sendError(response, secure, 404, 'not_found', 'No such computer of the account.')
      case 'account':
        return sendError(response, secure, 404, 'no_account', 'No such account.')
      case 'self':
        return sendError(response, secure, 400, 'own_account', 'The computer is this account’s.')
      case 'full':
        return sendError(response, secure, 409, 'too_many', 'The computer has too many guests.')
    }
  }

  /** POST COMPUTER_GUESTS_REMOVE_PATH: `computer` and `account`, stops sharing it with that one. */
  async removeGuest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const family = this.options.auth.authorize(request, response)
    if (!family) return
    const { store, secure } = this.options
    const form = await readForm(request)
    const computer = form.get('computer')
    const account = form.get('account')
    if (!isRelayHostId(computer) || !account) {
      return sendError(response, secure, 400, 'invalid_request', 'Name a computer and an account.')
    }
    const removed = store.unshareComputer(computer, family.account, account)
    if (removed) {
      this.options.log('huli-cloud: a computer was no longer shared with another account')
      this.options.unshared?.()
    }
    sendJson(response, secure, 200, { removed })
  }
}
