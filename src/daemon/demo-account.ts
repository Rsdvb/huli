// Huli: the review demo computer keeps itself signed in to its demo account (tools/huli/README.md,
// Review demo computer). Signed out, at its first start or because the service ended the sign-in,
// it signs in again with the account's password, read from the file systemd hands it, trying
// again later when that fails. The password is read only to be posted; nothing logs it.

import { readFile } from 'node:fs/promises'
import type { AccountApi, AccountFetch, ClientInfo } from '@shared/account-api'
import { sealToken, writeAccount } from '../main/account/store'
import type { IdentityCipher } from '../main/remote-identity'
import { PasswordSignInError, signInWithPassword } from './password-sign-in'

const FIRST_RETRY_MS = 60_000
const LAST_RETRY_MS = 60 * 60_000

export interface DemoSignInOptions {
  username: string
  passwordFile: string
  api: AccountApi
  fetch: AccountFetch
  /** The account file the daemon's sign-in reads, written as `kettu login` writes it. */
  file: string
  cipher: IdentityCipher
  clientInfo(): Promise<ClientInfo>
  signedIn(): boolean
  /** Has the daemon read the account file again. */
  reload(): Promise<void>
  log(level: 'info' | 'warn' | 'error', message: string): void
}

export class DemoSignIn {
  private running: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  private stopped = false

  constructor(private readonly options: DemoSignInOptions) {}

  /** Signs in now unless signed in already or a try waits. */
  check(): void {
    if (this.stopped || this.running || this.timer || this.options.signedIn()) return
    this.running = this.signIn().finally(() => (this.running = null))
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private async signIn(): Promise<void> {
    const { api, username } = this.options
    try {
      const password = (await readFile(this.options.passwordFile, 'utf8')).trim()
      if (!password) throw new PasswordSignInError('password', 'The password file is empty')
      const tokens = await signInWithPassword({
        api,
        fetch: this.options.fetch,
        username,
        password,
        clientInfo: await this.options.clientInfo(),
      })
      const me = await api.me(tokens.accessToken)
      await writeAccount(this.options.file, {
        profile: me.account,
        subscription: me.subscription,
        ...(await sealToken(tokens.refreshToken, this.options.cipher)),
      })
      this.failures = 0
      this.options.log('info', `Signed in to the demo account ${username}`)
      await this.options.reload()
    } catch (error) {
      this.failures++
      // A wrong password stays wrong until someone changes it; anything else may pass soon.
      const lasting = error instanceof PasswordSignInError && error.reason !== 'refused'
      const wait = lasting
        ? LAST_RETRY_MS
        : Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.failures - 1))
      const why = (error as NodeJS.ErrnoException).code ?? (error as Error).message
      this.options.log(
        'error',
        `Could not sign in to the demo account ${username}: ${why}; trying again in ${Math.round(wait / 60_000)} min`,
      )
      if (this.stopped) return
      this.timer = setTimeout(() => {
        this.timer = null
        this.check()
      }, wait)
      this.timer.unref()
    }
  }
}
