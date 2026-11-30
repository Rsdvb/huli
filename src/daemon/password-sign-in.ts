// Huli: the review demo computer's account, made and signed in without a person or a browser
// (tools/huli/README.md, Review demo computer). `kettu login` asks someone to confirm its device
// code on the service's /device page; here the daemon confirms its own code there, signed in on
// the service's pages with the account's password, which only an account without two-step
// verification (any account an invite made) can do. Making the account is the sign-up page's
// form, posted with the invite the owner made on the server. The password is only ever posted to
// the service itself, never logged or printed.

import { createHash, randomBytes } from 'node:crypto'
import {
  AccountServiceError,
  DESKTOP_CLIENT,
  type AccountApi,
  type AccountFetch,
  type ClientInfo,
  type TokenSet,
} from '@shared/account-api'

export type PasswordFailure =
  /** The username or the password is wrong, or the account is disabled or waits for its reset. */
  | 'password'
  /** The account takes a one-time code after its password: only a person can sign it in. */
  | 'code'
  /** The invite is wrong, used or expired, or the username is taken. */
  | 'invite'
  /** The service refused for another reason, or answered with a page this does not know. */
  | 'refused'

export class PasswordSignInError extends Error {
  constructor(
    readonly reason: PasswordFailure,
    message: string,
  ) {
    super(message)
    this.name = 'PasswordSignInError'
  }
}

/** Where the sign-up page's sign-in would go on; nothing listens there, and it is not followed. */
const NOWHERE = 'http://127.0.0.1:9/callback'

function form(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields)
}

/** A hidden field of a page the service wrote, as its form would post it. */
function field(html: string, name: string): string | null {
  const value = new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1]
  if (value === undefined) return null
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** The error line a page of the service shows, for a failure's message. */
function errorText(html: string): string | null {
  return /<p class="error">([^<]*)<\/p>/.exec(html)?.[1] ?? null
}

/** The session cookie a sign-in on the service's pages set, as a `cookie` header sends it. */
function sessionCookie(response: Response): string | null {
  const cookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? '']
  for (const cookie of cookies) {
    const pair = cookie.split(';')[0]?.trim() ?? ''
    const eq = pair.indexOf('=')
    if (eq > 0 && eq < pair.length - 1) return pair
  }
  return null
}

const redirected = (status: number): boolean => status === 302 || status === 303

/** Signs in on the service's own pages with the password: the web session's cookie. */
async function webSignIn(
  fetch: AccountFetch,
  base: string,
  username: string,
  password: string,
): Promise<string> {
  const response = await fetch(`${base}/web/login`, {
    method: 'POST',
    body: form({ username, password, next: '/device' }),
    redirect: 'manual',
  })
  if (redirected(response.status)) {
    const cookie = sessionCookie(response)
    if (cookie) return cookie
    throw new PasswordSignInError('refused', 'The service signed in without a session cookie')
  }
  const html = await response.text()
  if (response.status === 200 && field(html, 'step') !== null) {
    throw new PasswordSignInError(
      'code',
      'This account takes a one-time code after its password; use an account an invite made',
    )
  }
  if (response.status === 401 || response.status === 403) {
    throw new PasswordSignInError('password', errorText(html) ?? 'The service refused the password')
  }
  throw new PasswordSignInError('refused', `The service answered ${response.status}`)
}

/** Confirms the device code on /device as the web session's account, then ends the session. */
async function confirmCode(
  fetch: AccountFetch,
  base: string,
  cookie: string,
  userCode: string,
): Promise<void> {
  const page = await fetch(`${base}/device`, { method: 'GET', headers: { cookie } })
  const csrf = field(await page.text(), 'csrf')
  if (page.status !== 200 || csrf === null) {
    throw new PasswordSignInError('refused', 'The service did not show its device page')
  }
  try {
    const answer = await fetch(`${base}/device`, {
      method: 'POST',
      headers: { cookie },
      body: form({ csrf, user_code: userCode, action: 'allow' }),
      redirect: 'manual',
    })
    if (answer.status !== 200) {
      const why = errorText(await answer.text())
      throw new PasswordSignInError('refused', why ?? `The service answered ${answer.status}`)
    }
  } finally {
    // The web session did its one job.
    await fetch(`${base}/account/signout`, {
      method: 'POST',
      headers: { cookie },
      body: form({ csrf }),
      redirect: 'manual',
    }).then(
      (response) => response.body?.cancel(),
      () => {},
    )
  }
}

export interface PasswordSignInOptions {
  /** The account service, as the daemon's sign-in uses it. */
  api: AccountApi
  fetch: AccountFetch
  username: string
  password: string
  clientInfo: ClientInfo
  /** Waits between polls; a test moves its clock on instead. */
  wait?: (ms: number) => Promise<unknown>
}

/** Signs the daemon in as `username`: the tokens of a sign-in of the daemon's own client. */
export async function signInWithPassword(options: PasswordSignInOptions): Promise<TokenSet> {
  const { api, fetch } = options
  const wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const code = await api.startDevice(options.clientInfo)
  const cookie = await webSignIn(fetch, api.base, options.username, options.password)
  await confirmCode(fetch, api.base, cookie, code.userCode)
  let interval = code.interval
  for (let polls = 0; polls < 10; polls++) {
    await wait(interval * 1000)
    try {
      return await api.pollDevice(code.deviceCode)
    } catch (error) {
      if (!(error instanceof AccountServiceError)) throw error
      if (error.code === 'authorization_pending') continue
      // RFC 8628 section 3.5: every slow_down adds 5 seconds for good.
      if (error.code === 'slow_down') {
        interval = error.interval ?? interval + 5
        continue
      }
      throw new PasswordSignInError('refused', `The service refused the sign-in: ${error.code}`)
    }
  }
  throw new PasswordSignInError('refused', 'The service never handed the sign-in over')
}

export interface RegisterOptions {
  base: string
  fetch: AccountFetch
  /** The invite the owner made with `huli-cloud.mjs user invite`. */
  invite: string
  username: string
  password: string
}

/** Makes the account with an invite, as the sign-up page does; resolves once it exists. */
export async function registerWithInvite(options: RegisterOptions): Promise<void> {
  const { base, fetch } = options
  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams({
    mode: 'register',
    client_id: DESKTOP_CLIENT,
    redirect_uri: NOWHERE,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: randomBytes(12).toString('base64url'),
  })
  const page = await fetch(`${base}/signin/app/?${query}`, { method: 'GET' })
  const ticket = field(await page.text(), 'ticket')
  if (page.status !== 200 || ticket === null) {
    throw new PasswordSignInError('refused', `The sign-up page answered ${page.status}`)
  }
  const answer = await fetch(`${base}/signin/app/`, {
    method: 'POST',
    body: form({
      ticket,
      action: 'signup-submit',
      invite: options.invite,
      username: options.username,
      password: options.password,
      password2: options.password,
    }),
    redirect: 'manual',
  })
  if (redirected(answer.status) && answer.headers.get('location')?.startsWith(NOWHERE)) {
    await answer.body?.cancel()
    return
  }
  const why = errorText(await answer.text())
  throw new PasswordSignInError(
    answer.status === 401 || answer.status === 409 || answer.status === 400 ? 'invite' : 'refused',
    why ?? `The sign-up answered ${answer.status}`,
  )
}
