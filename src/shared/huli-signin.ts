// The phone's Huli Cloud sign-in, apart from the phone's own APIs so it can be tested: the system's
// web authentication session to the cloud's /signin/app/ as the public client `huli-mobile`, with
// PKCE (RFC 7636) and the app's URL scheme as redirect (RFC 8252 7.1); the refresh token, which
// rotates on every use, kept in the vault the phone gives (its Keychain, this device only); the
// access token and relay token only in memory; and signing out, which revokes at the cloud and
// forgets here even when the cloud cannot be reached.

import {
  AccountNetworkError,
  AccountServiceError,
  clientInfo,
  isRevokedRefreshError,
  type AccountApi,
  type TokenSet,
} from './account-api'
import { MOBILE_CLIENT, MOBILE_REDIRECT, type HuliClientInfo } from './huli-cloud'
import { encodeRelayBytes } from './remote/relay'

/** Where the refresh token and the account are kept: one text, written whole. */
export interface SignInVault {
  read(): Promise<string | null>
  write(text: string): Promise<void>
  clear(): Promise<void>
}

export interface CloudSessionEnv {
  api: Pick<AccountApi, 'base' | 'exchangeCode' | 'refresh' | 'revoke' | 'me' | 'relayToken'>
  vault: SignInVault
  /**
   * Opens the sign-in page in the system's authentication session; the URL it was sent back to
   * at `redirect`, or null when the user closed it.
   */
  authenticate(url: string, redirect: string): Promise<string | null>
  random(bytes: number): Uint8Array
  sha256(bytes: Uint8Array): Promise<Uint8Array>
  /** How the account's device list names this phone. */
  info: Omit<HuliClientInfo, 'kind'>
  now?: () => number
}

export interface CloudAccount {
  id: string
  email: string
  name: string | null
}

export type CloudStatus =
  | { state: 'signed-out'; reason: 'revoked' | null }
  | { state: 'signing-in' }
  | { state: 'signed-in'; account: CloudAccount }

export type SignInResult = 'signed-in' | 'cancelled' | 'denied' | 'failed' | 'network'

interface Stored {
  v: 1
  refreshToken: string
  account: CloudAccount
}

/** What the vault keeps once the cloud ended the sign-in, so a relaunch still says so. */
interface Revoked {
  v: 1
  revoked: true
  account: CloudAccount
}

/** A relay token is replaced this long before it lapses. */
const RELAY_MARGIN_MS = 5 * 60_000

function parseAccount(value: unknown): CloudAccount | null {
  const account = value as Partial<CloudAccount> | null | undefined
  if (
    typeof account?.id !== 'string' ||
    typeof account.email !== 'string' ||
    (account.name !== null && typeof account.name !== 'string')
  ) {
    return null
  }
  return { id: account.id, email: account.email, name: account.name }
}

type VaultRecord =
  | { kind: 'signed-in'; stored: Stored }
  | { kind: 'revoked'; account: CloudAccount }
  /** Written by a later version of the app: left as it is. */
  | { kind: 'later' }

/** The vault's text as a record; null for none, or for one no version of the app could read. */
function parseRecord(text: string | null): VaultRecord | null {
  if (!text) return null
  let value: (Partial<Stored> & { revoked?: unknown }) | null
  try {
    value = JSON.parse(text) as typeof value
  } catch {
    return null
  }
  if (typeof value?.v === 'number' && value.v > 1) return { kind: 'later' }
  if (value?.v !== 1) return null
  const account = parseAccount(value.account)
  if (!account) return null
  if (value.revoked === true) return { kind: 'revoked', account }
  if (typeof value.refreshToken !== 'string' || !value.refreshToken) return null
  return { kind: 'signed-in', stored: { v: 1, refreshToken: value.refreshToken, account } }
}

/** The query of a URL as the redirect gives it, without relying on a URL parser for its scheme. */
export function redirectQuery(url: string, redirect: string): Map<string, string> | null {
  if (!url.startsWith(`${redirect}?`) && url !== redirect) return null
  const query = new Map<string, string>()
  const text = url.slice(redirect.length + 1).split('#')[0] ?? ''
  for (const part of text.split('&')) {
    if (!part) continue
    const at = part.indexOf('=')
    const key = at < 0 ? part : part.slice(0, at)
    const value = at < 0 ? '' : part.slice(at + 1)
    try {
      query.set(
        decodeURIComponent(key.replace(/\+/g, ' ')),
        decodeURIComponent(value.replace(/\+/g, ' ')),
      )
    } catch {
      return null
    }
  }
  return query
}

export class CloudSession {
  private stored: Stored | null = null
  private access: { token: string; expiresAt: number } | null = null
  private relay: { token: string; expiresAt: number } | null = null
  private refreshing: Promise<string | null> | null = null
  private issuing: { generation: number; result: Promise<string | null> } | null = null
  private signingIn = false
  private reason: 'revoked' | null = null
  /** The vault could not be read, as before the first unlock: read again when next asked. */
  private unread = false
  private loading: Promise<CloudStatus> | null = null
  /** A rotated refresh token the vault did not take yet; the old one no longer works. */
  private unsaved = false
  /** Changes whenever the sign-in is replaced or forgotten, so late answers are dropped. */
  private generation = 0
  private readonly listeners = new Set<(status: CloudStatus) => void>()
  private readonly now: () => number

  constructor(private readonly env: CloudSessionEnv) {
    this.now = env.now ?? Date.now
  }

  /**
   * Reads what the vault keeps; a record no version could read is cleared. A vault that cannot be
   * read now (the Keychain before the first unlock) is read again on the next `accessToken` or
   * `retryLoad`, and never taken for no sign-in.
   */
  load(): Promise<CloudStatus> {
    this.loading ??= this.read().finally(() => {
      this.loading = null
    })
    return this.loading
  }

  /** Reads the vault again when it could not be read before; else the status as it is. */
  async retryLoad(): Promise<CloudStatus> {
    return this.unread ? this.load() : this.status()
  }

  private async read(): Promise<CloudStatus> {
    const generation = this.generation
    let text: string | null
    try {
      text = await this.env.vault.read()
    } catch {
      this.unread = true
      return this.status()
    }
    // A sign-in or sign-out meanwhile is newer than what was read.
    if (generation !== this.generation) return this.status()
    this.unread = false
    const record = parseRecord(text)
    this.stored = record?.kind === 'signed-in' ? record.stored : null
    this.reason = record?.kind === 'revoked' ? 'revoked' : null
    if (text && !record) await this.env.vault.clear().catch(() => {})
    this.emit()
    return this.status()
  }

  /** Puts the notice that the cloud ended the sign-in away, as the user closed it. */
  async dismissRevoked(): Promise<void> {
    if (this.stored || this.reason !== 'revoked') return
    this.reason = null
    this.emit()
    await this.env.vault.clear().catch(() => {})
  }

  status(): CloudStatus {
    if (this.signingIn) return { state: 'signing-in' }
    if (!this.stored) return { state: 'signed-out', reason: this.reason }
    return { state: 'signed-in', account: this.stored.account }
  }

  onChanged(listener: (status: CloudStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Signs in through the system's authentication session. */
  async signIn(mode?: 'register'): Promise<SignInResult> {
    if (this.signingIn) return 'cancelled'
    const { env } = this
    const verifier = encodeRelayBytes(env.random(32))
    const state = encodeRelayBytes(env.random(24))
    const challenge = encodeRelayBytes(await env.sha256(new TextEncoder().encode(verifier)))
    // Spelled out rather than through URLSearchParams, which React Native only partly has.
    const query = Object.entries({
      client_id: MOBILE_CLIENT,
      redirect_uri: MOBILE_REDIRECT,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      client_info: JSON.stringify({ ...clientInfo({ ...env.info, kind: 'web' }), kind: 'mobile' }),
      // Huli: the page opens on the invite sign-up, which ends in the same redirect.
      ...(mode ? { mode } : {}),
    })
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join('&')
    this.signingIn = true
    this.emit()
    try {
      const back = await env.authenticate(`${env.api.base}/signin/app/?${query}`, MOBILE_REDIRECT)
      if (back === null) return 'cancelled'
      const answer = redirectQuery(back, MOBILE_REDIRECT)
      // A redirect of another sign-in, or of none, is not this one's.
      if (!answer || answer.get('state') !== state) return 'failed'
      const code = answer.get('code')
      if (!code) return answer.get('error') === 'access_denied' ? 'denied' : 'failed'
      let tokens: TokenSet
      try {
        tokens = await env.api.exchangeCode({
          code,
          redirectUri: MOBILE_REDIRECT,
          verifier,
          clientId: MOBILE_CLIENT,
        })
      } catch (error) {
        return error instanceof AccountNetworkError ? 'network' : 'failed'
      }
      try {
        const me = await env.api.me(tokens.accessToken)
        const stored: Stored = {
          v: 1,
          refreshToken: tokens.refreshToken,
          account: { id: me.account.id, email: me.account.email, name: me.account.name },
        }
        await env.vault.write(JSON.stringify(stored))
        this.generation++
        this.stored = stored
        this.unsaved = false
        this.unread = false
        this.reason = null
        this.access = { token: tokens.accessToken, expiresAt: tokens.accessExpiresAt }
        this.relay = null
        return 'signed-in'
      } catch (error) {
        // Kept nowhere: the new sign-in ends at once rather than linger at the cloud.
        await env.api.revoke(MOBILE_CLIENT, tokens.refreshToken).catch(() => {})
        return error instanceof AccountNetworkError ? 'network' : 'failed'
      }
    } finally {
      this.signingIn = false
      this.emit()
    }
  }

  /**
   * An access token, refreshed when needed; null while signed out, or when none can be had now,
   * as without the network. A sign-in the cloud ended signs out here.
   */
  async accessToken(refused: string | null = null): Promise<string | null> {
    if (!this.stored && this.loading) await this.loading
    else if (!this.stored && this.unread) await this.load()
    if (!this.stored) return null
    if (this.unsaved) await this.save(this.stored)
    const access = this.access
    if (access && access.token !== refused && access.expiresAt > this.now()) return access.token
    // One refresh at a time: each use of the refresh token replaces it, and a second use of the
    // old one makes the cloud sign this phone out.
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  /** Runs `call` with an access token, refreshed once more when the cloud refused it. */
  async withAccess<T>(call: (token: string) => Promise<T>): Promise<T | null> {
    const token = await this.accessToken()
    if (!token) return null
    try {
      return await call(token)
    } catch (error) {
      if (!(error instanceof AccountServiceError) || error.status !== 401) throw error
    }
    const fresh = await this.accessToken(token)
    return fresh ? call(fresh) : null
  }

  /** A relay token, which only the relay takes, for about an hour; null when none can be had. */
  async relayToken(): Promise<string | null> {
    const kept = this.relay
    if (kept && kept.expiresAt - RELAY_MARGIN_MS > this.now()) return kept.token
    const generation = this.generation
    // On resume every paired computer can reconnect at once. Share one issuance
    // within a sign-in, but never its result or cleanup across a new sign-in.
    if (this.issuing?.generation === generation) return this.issuing.result
    const result = this.issueRelay(generation).finally(() => {
      if (this.issuing?.result === result) this.issuing = null
    })
    this.issuing = { generation, result }
    return result
  }

  private async issueRelay(generation: number): Promise<string | null> {
    try {
      const issued = await this.withAccess((token) => this.env.api.relayToken(token))
      if (generation !== this.generation) return null
      if (issued) {
        if (issued.expiresAt <= this.now()) return null
        this.relay = issued
        return issued.token
      }
    } catch (error) {
      if (!(error instanceof AccountNetworkError)) {
        if (generation === this.generation) this.relay = null
        return null
      }
    }
    // A failed proactive refresh does not expire the existing relay-only token.
    const kept = this.relay
    return generation === this.generation &&
      this.stored &&
      kept &&
      kept.expiresAt > this.now() + 15000
      ? kept.token
      : null
  }

  /** Signs out at the cloud, then forgets the sign-in here, even when the cloud is away. */
  async signOut(): Promise<void> {
    const stored = this.stored
    await this.forget(null)
    if (stored) await this.env.api.revoke(MOBILE_CLIENT, stored.refreshToken).catch(() => {})
  }

  private async refresh(): Promise<string | null> {
    const stored = this.stored
    if (!stored) return null
    const generation = this.generation
    let tokens: TokenSet
    try {
      tokens = await this.env.api.refresh(MOBILE_CLIENT, stored.refreshToken)
    } catch (error) {
      if (generation !== this.generation) return null
      // Only the cloud's own answer that the sign-in ended signs out; a network failure, a
      // timeout or a server error keeps it for the next try.
      // An explicit denial must not accidentally enable offline relay fallback.
      if (!(error instanceof AccountNetworkError)) this.relay = null
      if (isRevokedRefreshError(error)) await this.forget('revoked')
      return null
    }
    if (generation !== this.generation) {
      // Signed out meanwhile: the token just made is ended too.
      await this.env.api.revoke(MOBILE_CLIENT, tokens.refreshToken).catch(() => {})
      return null
    }
    // Kept before it is used: the old refresh token no longer works.
    const next: Stored = { ...stored, refreshToken: tokens.refreshToken }
    this.stored = next
    this.access = { token: tokens.accessToken, expiresAt: tokens.accessExpiresAt }
    this.unsaved = true
    await this.save(next)
    return tokens.accessToken
  }

  /** Writes a rotated refresh token, kept to write again when the vault refuses it now. */
  private async save(stored: Stored): Promise<void> {
    try {
      await this.env.vault.write(JSON.stringify(stored))
      if (this.stored === stored) this.unsaved = false
    } catch {
      // Kept in memory meanwhile; the next accessToken writes it again.
    }
  }

  private async forget(reason: 'revoked' | null): Promise<void> {
    const account = this.stored?.account
    this.generation++
    this.stored = null
    this.access = null
    this.relay = null
    this.unsaved = false
    this.unread = false
    this.reason = reason
    this.emit()
    if (reason === 'revoked' && account) {
      const kept: Revoked = { v: 1, revoked: true, account }
      await this.env.vault.write(JSON.stringify(kept)).catch(() => {})
    } else {
      await this.env.vault.clear().catch(() => {})
    }
  }

  private emit(): void {
    const status = this.status()
    for (const listener of this.listeners) listener(status)
  }
}
