// The HTTP server: routes, the security headers of every answer, and nothing else. The relay's
// WebSockets come in as upgrades of the same server; the owner's commands on the server come in
// over the admin socket in the data folder.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Server as NetServer } from 'node:net'
import type { Duplex } from 'node:stream'
import { parseRegionPayload, parseSignedRegionList } from '@shared/remote/relay-regions'
import { decodeRelayBytes } from '@shared/remote/relay'
import {
  ACCOUNT_DEVICES_PATH,
  ACCOUNT_REVOKE_PATH,
  COMPUTER_GUESTS_PATH,
  COMPUTER_GUESTS_REMOVE_PATH,
} from '@shared/huli-cloud'
import { AccountDevicesApi } from './account'
import { adminSocketPath, listenAdmin, runAdmin, type AdminContext } from './admin'
import type { ApnsSender } from './apns'
import { Auth } from './auth'
import { DEMO_ACCOUNT, type Config } from './config'
import { makeEdgeApi } from './edge-api'
import { errorTrace, sendError, sendHtml, sendJson, TooBig } from './http'
import { OwnerPage } from './owner'
import { messagePage, SERVICE_NAME, STYLE } from './pages'
import { PushGateway } from './push'
import { Relay, type RelayLimits } from './relay'
import { loadRelayTokenKey, RelayTokens } from './relay-tokens'
import { Store } from './store'

/** The paths the pages' forms post to, with the session cookie or to start one. */
const PAGE_FORMS = new Set([
  '/signin/app/',
  '/web/login',
  '/device',
  '/account/devices/revoke',
  '/account/signout',
  '/account/delete/',
  '/account/admin/',
])

export interface ServerParts {
  server: Server
  edgeServer: Server | null
  store: Store
  auth: Auth
  relay: Relay
  /** What the owner's commands change the accounts through. */
  admin: AdminContext
  /** The admin socket's listener; null when the options asked for none. */
  adminServer: NetServer | null
}

/** Read both fields from the same region list so a refresh changes them together. */
export function regionInfoOf(regions: string | null, origin: string) {
  const signed = regions ? parseSignedRegionList(JSON.parse(regions)) : null
  const payload = signed ? decodeRelayBytes(signed.payload) : null
  const fallback = { region: 'main', serial: null }
  if (!payload) return fallback
  try {
    const list = parseRegionPayload(JSON.parse(new TextDecoder().decode(payload)), origin)
    return {
      region: list?.regions.find((region) => region.url === origin)?.id ?? 'main',
      serial: list?.serial ?? null,
    }
  } catch {
    return fallback
  }
}

export function regionIdOf(regions: string | null, origin: string): string {
  return regionInfoOf(regions, origin).region
}

export function makeServer(
  config: Pick<Config, 'origin' | 'dataDir' | 'trustProxy'> &
    Partial<Pick<Config, 'webOrigin' | 'regions' | 'demoAccounts' | 'edgeListen'>>,
  apns: { send: ApnsSender; topic: string } | null,
  options: {
    now?: () => number
    log?: (line: string) => void
    store?: Store
    relayLimits?: Partial<RelayLimits>
    /** Where the owner's commands reach the service; null for nowhere. */
    adminSocket?: string | null
  } = {},
): ServerParts {
  const secure = config.origin.startsWith('https:')
  const webOrigin = config.webOrigin ?? null
  const regions = config.regions ?? null
  const store = options.store ?? new Store(config.dataDir, options.now)
  const auth = new Auth({
    store,
    origin: config.origin,
    trustProxy: config.trustProxy,
    webOrigin,
    online: (id) => relay.online(id),
    revoked: () => relay.checkGrants(),
    ...options,
  })
  const push = new PushGateway({
    auth,
    store,
    origin: config.origin,
    trustProxy: config.trustProxy,
    apns,
    ...options,
  })
  const key = loadRelayTokenKey(config.dataDir)
  const tokens = new RelayTokens(store, key, options.now)
  const demo = new Set(config.demoAccounts ?? [DEMO_ACCOUNT])
  const relay = new Relay({
    origin: config.origin,
    webOrigins: webOrigin ? [webOrigin] : [],
    regionId: regionIdOf(regions, config.origin),
    regions,
    tokens,
    registry: {
      register: (id, family, signKey) => store.registerComputer(id, family, signKey) !== null,
      profile: (id, profile) => store.setComputerProfile(id, profile),
      seen: (id, left) => store.computerSeen(id, left),
      owner: (id) => {
        const computer = store.computer(id)
        return computer && { account: computer.account, family: computer.family }
      },
      shared: (id, account) => store.sharedWith(id, account),
      accountName: (account) => store.account(account)?.username ?? null,
    },
    demo: (account) => demo.has(store.account(account)?.username ?? ''),
    trustProxy: config.trustProxy,
    ...(options.relayLimits ? { limits: options.relayLimits } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.log ? { log: options.log } : {}),
  })
  const log = options.log ?? ((line: string) => console.warn(line))
  const devices = new AccountDevicesApi({
    store,
    auth,
    online: (id) => relay.online(id),
    revoked: () => relay.checkGrants(),
    unshared: () => relay.checkGrants(),
    now: options.now ?? Date.now,
    secure,
    log,
  })
  // Whatever an owner's change ended (an account disabled, removed or reset, its devices signed
  // out) is checked against at once: its hosts and devices leave the relay now.
  const admin: AdminContext = { store, kicked: () => relay.checkGrants() }
  const owner = new OwnerPage({ auth, admin, secure })

  const handle = async (
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    route: string,
  ): Promise<unknown> => {
    if (url.pathname.startsWith('/v1') && relay.http(request, response, url.pathname)) return
    // A form of these pages posted from another site is refused where the browser says so: it
    // could sign the browser in to an account someone else chose (one they just signed up), for
    // the next sign-in to hand the user's app to.
    const site = request.headers['sec-fetch-site']
    if (
      request.method === 'POST' &&
      PAGE_FORMS.has(url.pathname) &&
      site &&
      site !== 'same-origin'
    ) {
      return sendHtml(
        response,
        secure,
        403,
        messagePage('无法提交', '这个表单不是从本站的页面提交的。'),
      )
    }
    // The hosted web client calls the API from its own origin, with bearer tokens, never cookies.
    if (url.pathname.startsWith('/api/') && webOrigin && request.headers.origin === webOrigin) {
      response.setHeader('access-control-allow-origin', webOrigin)
      response.setHeader('vary', 'Origin')
      if (request.method === 'OPTIONS') {
        response.writeHead(204, {
          'access-control-allow-methods': 'GET, POST',
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-max-age': '600',
        })
        return response.end()
      }
    }
    switch (route) {
      case 'GET /':
        return sendHtml(response, secure, 200, messagePage(SERVICE_NAME, '这是一个私人服务。'))
      case 'GET /healthz':
        response.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
        return response.end('ok')
      case 'GET /static/style.css':
        response.writeHead(200, {
          'content-type': 'text/css; charset=utf-8',
          'cache-control': 'public, max-age=86400',
          'x-content-type-options': 'nosniff',
        })
        return response.end(STYLE)
      case 'GET /signin/app/':
        return auth.signInPage(request, response, url)
      case 'POST /signin/app/':
        return await auth.signInSubmit(request, response)
      case 'POST /api/oauth/token':
        return await auth.token(request, response)
      case 'POST /api/oauth/device':
        return await auth.deviceStart(request, response)
      case 'POST /api/oauth/revoke':
        return await auth.revoke(request, response)
      case 'GET /api/v1/me':
        return auth.me(request, response)
      case 'POST /api/v1/relay/token': {
        const family = auth.authorize(request, response)
        if (!family) return
        return sendJson(response, secure, 200, tokens.issue(family.id))
      }
      case `GET ${ACCOUNT_DEVICES_PATH}`:
        return devices.list(request, response)
      case `POST ${ACCOUNT_REVOKE_PATH}`:
        return await devices.revoke(request, response)
      case `GET ${COMPUTER_GUESTS_PATH}`:
        return devices.guests(request, response, url)
      case `POST ${COMPUTER_GUESTS_PATH}`:
        return await devices.addGuest(request, response)
      case `POST ${COMPUTER_GUESTS_REMOVE_PATH}`:
        return await devices.removeGuest(request, response)
      case 'GET /device':
        return auth.devicePage(request, response)
      case 'POST /device':
        return await auth.deviceSubmit(request, response)
      case 'POST /web/login':
        return await auth.webLogin(request, response)
      case 'GET /account/':
      case 'GET /account/devices/':
        return auth.accountPage(request, response)
      case 'POST /account/devices/revoke':
        return await auth.revokeDevice(request, response)
      case 'POST /account/signout':
        return await auth.webSignOut(request, response)
      case 'GET /account/delete/':
        return auth.deletePage(request, response)
      case 'POST /account/delete/':
        return await auth.deleteAccount(request, response)
      case 'GET /account/admin/':
        return owner.page(request, response)
      case 'POST /account/admin/':
        return await owner.submit(request, response)
      case 'POST /v1/push':
        return await push.handle(request, response)
      case 'POST /api/v1/reports':
        return sendError(
          response,
          secure,
          404,
          'not_available',
          `${SERVICE_NAME} does not offer this.`,
        )
      default:
        return sendError(response, secure, 404, 'not_found', 'Not found.')
    }
  }

  const server = createServer((request, response) => {
    // A target URL cannot parse, as `//` or `//[`, is the client's mistake, not the service's.
    const url = URL.parse(request.url ?? '/', config.origin)
    if (!url) return sendError(response, secure, 400, 'bad_request', 'The path is not valid.')
    // The desktop app opens its pages under the user's language, as /zh-CN/signin/app/; the pages
    // here are in Chinese whatever the prefix, so it is dropped.
    url.pathname = url.pathname.replace(/^\/[a-z]{2}(?:-[A-Z]{2})?(?=\/)/, '')
    const route = `${request.method} ${url.pathname}`
    // Every failure ends in an answer here; none is left to reject unhandled.
    handle(request, response, url, route).catch((error: unknown) => {
      if (error instanceof TooBig) {
        return sendError(response, secure, 413, 'too_big', 'The request is too large.')
      }
      log(`huli-cloud: ${route} failed: ${errorTrace(error)}`)
      if (!response.headersSent) {
        sendError(response, secure, 500, 'server_error', 'Something went wrong.')
      } else {
        response.destroy()
      }
    })
  })
  server.on('upgrade', (request, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {})
    if (
      request.headers.upgrade?.toLowerCase() !== 'websocket' ||
      !relay.upgrade(request, socket, head)
    ) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    }
  })
  const socketPath =
    options.adminSocket === undefined ? adminSocketPath(config.dataDir) : options.adminSocket
  const adminServer = socketPath
    ? listenAdmin(socketPath, (request) => runAdmin(admin, request), log)
    : null
  const listen = config.edgeListen
  const edgeServer = listen ? makeEdgeApi(store, listen.secret, key, [...demo], regions) : null
  if (edgeServer && listen) {
    edgeServer.listen(listen.port, listen.host, () => {
      log(`huli-cloud: edge sync listening on ${listen.host}:${listen.port}`)
    })
  }
  server.on('close', () => {
    edgeServer?.close()
    relay.close()
    auth.close()
    adminServer?.close()
  })
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  return { server, edgeServer, store, auth, relay, admin, adminServer }
}
