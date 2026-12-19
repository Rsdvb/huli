// Huli's relay, the protocol of src/shared/remote/relay.ts as its clients speak it. A host keeps a
// control socket at /v1/hosts/<id>, signed in with the Ed25519 key its id is derived from and a
// token of the account; a device opens /v1/hosts/<id>/connect with a token of the same account,
// the host is told `incoming` and opens /v1/hosts/<id>/accept/<token>, and the relay joins the two
// sockets. From then on it passes binary messages unchanged: the channel's Noise messages, which it
// cannot read. It answers the text `ping` with `pong` on any socket, keeps every limit the clients
// expect (64 KiB a message, 16 devices a host, the sign-in, connect and accept timeouts), and logs
// events and close codes, never what passes. GET /v1, /v1/regions, /v1/ping and /v1/hosts answer
// over HTTP, to browsers of the hosted web client too.
//
// Huli: only a computer's sign-in (the desktop app's or the daemon's) may sign a host in, and each
// host that does is registered as the account's computer with the key it proved, and its profile;
// a device reaches only a host registered to its own account under a sign-in still live. Each
// account has room of its own (hosts and signed-in sockets), so one account cannot crowd out
// another's.
//
// Huli: a device asks for a data lane (port tunnels, the file inbox, peer sync) with `role: 'data'`
// on its `connect`, and the pair it gets is joined as any other and passes ciphertext alone, but
// apart from the control pairs: it takes no device slot of the host, has slots of its own (in all,
// of an account, of a host, of one sign-in to a host), a smaller backlog, a share of a backlog all
// data lanes split, and a pace of its account's; the control pairs are never held back for them.
// Only a computer's sign-in gets one, and never one to a host of a demo account.
//
// Huli: a computer its account shared with another account (see the store's shares) is reached by
// that account's devices too, for control connections alone, and the host is told in `incoming`
// which account each device's token is, so the computer decides what such a guest sees. A guest's
// devices leave the moment the computer stops being shared with it.

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import {
  ACCEPT_TIMEOUT_MS,
  CONNECT_TIMEOUT_MS,
  HOSTS_FEATURE,
  MAX_DEVICE_CONNECTIONS,
  MAX_LISTED_HOSTS,
  MAX_RELAY_MESSAGE,
  PING,
  PONG,
  REGIONS_FEATURE,
  RELAY_CLOSE,
  RELAY_DATA_LANE_FEATURE,
  RELAY_PROTOCOL,
  RELAY_TOKENS_FEATURE,
  SIGN_IN_TIMEOUT_MS,
  TOKEN_GRACE_MS,
  decodeRelayBytes,
  encodeRelayBytes,
  newRelayToken,
  parseDeviceToRelay,
  parseHostToRelay,
  relayHostId,
  relayIpAlias,
  signInText,
  verifyRelaySignature,
  type RelayHostProfile,
  type RelayInfo,
  type RelayListedHost,
} from '@shared/remote/relay'
import { HOST_CLIENTS } from '@shared/huli-cloud'
import { bearer, clientAddress, Limiter } from './http'
import type { RelayGrant, RelayTokens } from './relay-tokens'
import { sha256Hex } from './secrets'
import type { ComputerProfile } from './store'

/** The account's computers as the relay keeps them, in the service's store. */
export interface RelayRegistry {
  /** A host signed in with `signKey` under `family`; false when the sign-in cannot register. */
  register(id: string, family: string, signKey: string): boolean
  profile(id: string, profile: ComputerProfile | null): void
  /** Online until now; `left` as it goes. */
  seen(id: string, left: boolean): void
  /** The account and sign-in a computer is registered under, while that sign-in is live. */
  owner(id: string): { account: string; family: string } | null
  /** Huli: whether the computer is shared with `account` now, whose devices may reach it then. */
  shared?(id: string, account: string): boolean
  /** Huli: an account's username, which the host is told a device's account by. */
  accountName?(account: string): string | null
}

export interface RelayLimits {
  /** Sockets at once, in all and from one address. */
  maxSockets: number
  maxSocketsPerAddress: number
  /**
   * Sockets at once that have not signed in yet, in all and from one address: a host before its
   * sign-in, a device before its token, an accept before it is matched. Kept below `maxSockets`,
   * so that sockets anyone may open cannot crowd out those of the account.
   */
  maxUnsignedSockets: number
  maxUnsignedSocketsPerAddress: number
  /** Sockets one address may open in a minute. */
  opensPerMinute: number
  /** Sign-ins of one host id in a minute, so two copies replacing each other slow down. */
  signInsPerMinute: number
  /** Tokens refused from one address in 15 minutes before it is refused outright. */
  refusalsPer15Minutes: number
  /** Hosts signed in at once, in all and of one account. */
  maxHosts: number
  maxHostsPerAccount: number
  /**
   * Signed-in sockets of one account at once: its hosts' control sockets, its devices' sockets and
   * the accept sockets joined to them. Kept so that the accounts' shares together stay below
   * `maxSockets`.
   */
  maxSocketsPerAccount: number
  /** A control socket that sends nothing for this long is closed; hosts ping every 30 s. */
  hostIdleMs: number
  /** A joined pair that carries nothing either way for this long is closed. */
  joinedIdleMs: number
  /** How often every socket gets a WebSocket ping; one without its pong by the next is cut. */
  pingMs: number
  /**
   * How often the tokens of signed-in hosts and joined devices are checked again: a host's or a
   * device's client signed out, or a host's token lapsed past the grace.
   */
  tokenCheckMs: number
  /** Bytes queued toward one side before the other is paused, and resumed below the low mark. */
  highWater: number
  lowWater: number
  /** Data lanes joined or waiting at once: in all, of one account, to one host. */
  maxDataLanes: number
  maxDataLanesPerAccount: number
  maxDataLanesPerHost: number
  /** Data lanes of one sign-in to one host at once: the one in use and one being left. */
  maxDataLanesPerDevice: number
  /** As `highWater` and `lowWater`, for one side of a data lane. */
  dataHighWater: number
  dataLowWater: number
  /**
   * Bytes queued toward all data lanes' sides together before every data lane sending more is
   * paused, until they are down to half.
   */
  dataBacklog: number
  /** Bytes a second all data lanes of one account carry, both ways together, and the burst. */
  dataBytesPerSecond: number
  dataBurst: number
}

export const RELAY_LIMITS: RelayLimits = {
  maxSockets: 512,
  maxSocketsPerAddress: 64,
  maxUnsignedSockets: 128,
  maxUnsignedSocketsPerAddress: 16,
  opensPerMinute: 120,
  signInsPerMinute: 10,
  refusalsPer15Minutes: 20,
  maxHosts: 4 * MAX_LISTED_HOSTS,
  maxHostsPerAccount: MAX_LISTED_HOSTS,
  maxSocketsPerAccount: 160,
  hostIdleMs: 90_000,
  joinedIdleMs: 5 * 60_000,
  pingMs: 30_000,
  tokenCheckMs: 60_000,
  highWater: 1024 * 1024,
  lowWater: 256 * 1024,
  maxDataLanes: 64,
  maxDataLanesPerAccount: 16,
  maxDataLanesPerHost: 8,
  maxDataLanesPerDevice: 2,
  dataHighWater: 256 * 1024,
  dataLowWater: 64 * 1024,
  dataBacklog: 8 * 1024 * 1024,
  dataBytesPerSecond: 4 * 1024 * 1024,
  dataBurst: 1024 * 1024,
}

export interface RelayOptions {
  /** The relay's public origin, which hosts sign. */
  origin: string
  /** Origins of pages that may use it from a browser: the hosted web client's. */
  webOrigins: readonly string[]
  /** The region this relay is, as GET /v1 names it. */
  regionId: string
  /** The signed region list as served, or null for none. */
  regions: string | null
  tokens: Pick<RelayTokens, 'check' | 'holds' | 'signedIn'>
  registry: RelayRegistry
  /** An edge may lose a fresh snapshot between upgrade and authorization. */
  canAuthorize?: () => boolean
  /** Huli: whether an account is a review demo's, whose hosts get no data lane. */
  demo?: (account: string) => boolean
  trustProxy: boolean
  limits?: Partial<RelayLimits>
  now?: () => number
  log?: (line: string) => void
}

interface Host {
  socket: WebSocket
  grant: RelayGrant
  /** The Ed25519 key its sign-in proved, in base64url. */
  signKey: string
  profile: RelayHostProfile | null
}

interface Waiting {
  device: WebSocket
  host: string
  /** The account of the device and the host. */
  account: string
  /** The device's sign-in. */
  family: string
  role: 'control' | 'data'
  timer: ReturnType<typeof setTimeout>
}

/** A data lane waiting for its host or joined, and what it counts against. */
interface Lane {
  host: string
  account: string
  family: string
}

/** Why the relay stopped reading a socket: its joined side's backlog, all data lanes', its pace. */
type Hold = 'backlog' | 'shared' | 'pace'

/** What the relay keeps of each socket. */
interface Peer {
  address: string
  /** Whether it answered the last WebSocket ping, or sent anything since. */
  alive: boolean
  /** Bytes sent to it not yet written out. */
  queued: number
  /** Why it is not read now; read again once none is left. */
  holds: Set<Hold>
}

const PATH = /^\/v1\/hosts\/([a-z2-7]{26})(?:\/(connect)|\/accept\/([A-Za-z0-9_-]{16,128}))?$/

/** Close codes a relay may send on; 1005 and 1006 only ever describe a close. */
function sendable(code: number): number {
  return code === 1000 || code === 1001 || code === 1009 || (code >= 4000 && code < 5000)
    ? code
    : 1000
}

const short = (id: string): string => id.slice(0, 8)

export class Relay {
  private readonly sockets: WebSocketServer
  private readonly limits: RelayLimits
  private readonly now: () => number
  private readonly log: (line: string) => void
  private readonly hosts = new Map<string, Host>()
  private readonly waiting = new Map<string, Waiting>()
  private readonly joined = new Map<WebSocket, WebSocket>()
  /** The host each joined control pair is for, by the pair's accept side. */
  private readonly joinedHosts = new Map<WebSocket, string>()
  /** Data lanes waiting or joined, by their device side. */
  private readonly lanes = new Map<WebSocket, Lane>()
  /** Both sides of every joined data lane. */
  private readonly dataSockets = new Set<WebSocket>()
  /** Bytes queued toward data lanes' sides, all together. */
  private dataQueued = 0
  /** Data lanes' sides not read while all data lanes' backlog is high. */
  private readonly sharedHeld = new Set<WebSocket>()
  /** Each account's data lanes' allowance, in bytes, as of `at`. */
  private readonly paces = new Map<string, { bytes: number; at: number }>()
  private readonly paceTimers = new Map<WebSocket, ReturnType<typeof setTimeout>>()
  private readonly peers = new Map<WebSocket, Peer>()
  private readonly perAddress = new Map<string, number>()
  /** Sockets not signed in yet, with their address. */
  private readonly unsigned = new Map<WebSocket, string>()
  /** What each device waiting for or joined to a host connected with. */
  private readonly deviceGrants = new Map<WebSocket, RelayGrant>()
  /** The host each device waiting or joined connected to. */
  private readonly deviceHosts = new Map<WebSocket, string>()
  /** The account each signed-in socket counts against, and how many each account has. */
  private readonly socketAccounts = new Map<WebSocket, string>()
  private readonly perAccount = new Map<string, number>()
  private readonly opens: Limiter
  private readonly signIns: Limiter
  private readonly refusals: Limiter
  private readonly regionsTag: string | null
  private readonly sweeper: ReturnType<typeof setInterval>
  private readonly checker: ReturnType<typeof setInterval>

  constructor(private readonly options: RelayOptions) {
    this.limits = { ...RELAY_LIMITS, ...options.limits }
    this.now = options.now ?? Date.now
    this.log = options.log ?? ((line) => console.warn(line))
    this.opens = new Limiter(60_000, this.limits.opensPerMinute, this.now)
    this.signIns = new Limiter(60_000, this.limits.signInsPerMinute, this.now)
    this.refusals = new Limiter(15 * 60_000, this.limits.refusalsPer15Minutes, this.now)
    this.regionsTag = options.regions ? `"${sha256Hex(options.regions).slice(0, 32)}"` : null
    this.sockets = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_RELAY_MESSAGE,
      perMessageDeflate: false,
      clientTracking: false,
    })
    this.sweeper = setInterval(() => this.ping(), this.limits.pingMs)
    this.sweeper.unref()
    this.checker = setInterval(() => this.checkGrants(), this.limits.tokenCheckMs)
    this.checker.unref()
  }

  /** What GET /v1 answers. */
  info(): RelayInfo {
    const features = [HOSTS_FEATURE, RELAY_TOKENS_FEATURE, RELAY_DATA_LANE_FEATURE]
    if (this.options.regions) features.splice(1, 0, REGIONS_FEATURE)
    return {
      relay: 'kettu',
      protocol: RELAY_PROTOCOL,
      regions: [{ id: this.options.regionId, url: this.options.origin }],
      features,
      // Only a relay the owner runs says its program's version.
      version: null,
    }
  }

  /** Hosts signed in now, and devices waiting or joined; for the health check and tests. */
  counts(): {
    hosts: number
    waiting: number
    joined: number
    sockets: number
    lanes: number
    dataQueued: number
  } {
    return {
      hosts: this.hosts.size,
      waiting: this.waiting.size,
      joined: this.joined.size / 2,
      sockets: this.peers.size,
      lanes: this.dataSockets.size / 2,
      dataQueued: this.dataQueued,
    }
  }

  /** Whether a host is signed in to the relay now. */
  online(id: string): boolean {
    return this.hosts.has(id)
  }

  close(): void {
    clearInterval(this.sweeper)
    clearInterval(this.checker)
    for (const socket of this.peers.keys()) socket.close(1001)
  }

  // ---- HTTP -----------------------------------------------------------------------------------

  /** Answers a relay request over HTTP; false for a path that is not the relay's. */
  http(request: IncomingMessage, response: ServerResponse, pathname: string): boolean {
    const cors = this.cors(request)
    if (!['/v1', '/v1/regions', '/v1/ping', '/v1/hosts', '/v1/reports'].includes(pathname)) {
      return false
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(cors ? 204 : 403, {
        ...cors,
        ...(cors
          ? {
              'access-control-allow-methods': 'GET, POST',
              'access-control-allow-headers': 'authorization, content-type, if-none-match',
              'access-control-max-age': '600',
            }
          : {}),
      })
      response.end()
      return true
    }
    const send = (status: number, body: unknown, headers: Record<string, string> = {}): void => {
      response.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...cors,
        ...headers,
      })
      response.end(JSON.stringify(body))
    }
    const route = `${request.method} ${pathname}`
    switch (route) {
      case 'GET /v1':
        send(200, this.info())
        return true
      case 'GET /v1/ping':
        response.writeHead(204, { 'cache-control': 'no-store', ...cors })
        response.end()
        return true
      case 'GET /v1/regions': {
        if (!this.options.regions || !this.regionsTag) {
          send(404, { error: 'not_found' })
          return true
        }
        const headers = { etag: this.regionsTag, 'cache-control': 'no-cache' }
        if (request.headers['if-none-match'] === this.regionsTag) {
          response.writeHead(304, { ...cors, ...headers })
          response.end()
          return true
        }
        response.writeHead(200, {
          'content-type': 'application/json',
          'x-content-type-options': 'nosniff',
          ...cors,
          ...headers,
        })
        response.end(this.options.regions)
        return true
      }
      case 'GET /v1/hosts': {
        if (this.options.canAuthorize?.() === false) {
          send(503, { error: 'unavailable' })
          return true
        }
        const token = bearer(request)
        const grant = token ? this.options.tokens.check(token) : null
        if (!grant) {
          this.refused(request)
          send(401, { error: 'unauthorized' })
          return true
        }
        // The hosts that take pairing requests now, as Kettu's clients list them; the account's
        // computers in all are the account API's.
        const hosts: RelayListedHost[] = []
        for (const [id, host] of this.hosts) {
          const profile = host.profile
          if (!profile) continue
          const guest = host.grant.account !== grant.account
          if (guest ? !this.shared(id, grant.account) : profile.pairable === false) continue
          if (this.options.registry.owner(id)?.account !== host.grant.account) continue
          // A guest's request to be added is taken whatever the owner's devices may.
          const { key, name, platform } = profile
          const sharedBy = guest ? this.options.registry.accountName?.(host.grant.account) : null
          hosts.push(
            guest
              ? { id, key, name, platform, ...(sharedBy ? { sharedBy } : {}) }
              : { id, ...profile },
          )
        }
        send(200, { hosts: hosts.slice(0, MAX_LISTED_HOSTS) })
        return true
      }
      default:
        send(404, { error: 'not_found' })
        return true
    }
  }

  /** The CORS headers for a page of the hosted web client, none for any other. */
  private cors(request: IncomingMessage): Record<string, string> {
    const origin = request.headers.origin
    if (!origin || !this.options.webOrigins.includes(origin)) return {}
    return {
      'access-control-allow-origin': origin,
      'access-control-expose-headers': 'etag',
      vary: 'Origin',
    }
  }

  private refused(request: IncomingMessage): void {
    this.refusals.hit(clientAddress(request, this.options.trustProxy))
  }

  // ---- Sockets --------------------------------------------------------------------------------

  /** Takes a WebSocket upgrade; false for a path that is not the relay's. */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const pathname = URL.parse(request.url ?? '', 'http://relay')?.pathname ?? ''
    if (!pathname.startsWith('/v1/hosts/')) return false
    const origin = request.headers.origin
    if (
      origin !== undefined &&
      origin !== this.options.origin &&
      // Huli: a phone dialing the address the relay's sslip.io name spells names that address as
      // its Origin, as iOS's WebSocket does for any URL.
      origin !== relayIpAlias(this.options.origin) &&
      !this.options.webOrigins.includes(origin)
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return true
    }
    const address = clientAddress(request, this.options.trustProxy)
    this.sockets.handleUpgrade(request, socket, head, (ws) => this.opened(ws, address, pathname))
    return true
  }

  private opened(ws: WebSocket, address: string, pathname: string): void {
    const peer: Peer = { address, alive: true, queued: 0, holds: new Set() }
    this.peers.set(ws, peer)
    this.perAddress.set(address, (this.perAddress.get(address) ?? 0) + 1)
    ws.on('pong', () => (peer.alive = true))
    // Its pong comes after what it sent before, which says as much: a slow uplink sending a lot
    // is no dead one.
    ws.on('message', () => (peer.alive = true))
    // A protocol error, which ws closes the socket for; 'close' follows. A message over maxPayload
    // closes with 1009, which the other side of a pair hears too.
    ws.on('error', (error: Error & { code?: string }) => {
      if (error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') this.ended(ws, RELAY_CLOSE.tooBig)
    })
    ws.on('close', (code) => this.ended(ws, code))
    let unsignedHere = 0
    for (const from of this.unsigned.values()) if (from === address) unsignedHere++
    const crowded =
      this.peers.size > this.limits.maxSockets ||
      (this.perAddress.get(address) ?? 0) > this.limits.maxSocketsPerAddress ||
      this.unsigned.size >= this.limits.maxUnsignedSockets ||
      unsignedHere >= this.limits.maxUnsignedSocketsPerAddress ||
      !this.opens.hit(address) ||
      this.refusals.blocked(address)
    if (crowded) return this.refuse(ws, RELAY_CLOSE.tooMany)
    this.unsigned.set(ws, address)
    const match = PATH.exec(pathname)
    if (!match) return this.refuse(ws, RELAY_CLOSE.malformed)
    const [, id, connect, token] = match as unknown as [string, string, string?, string?]
    if (token) return this.accept(ws, id, token)
    if (connect) return this.device(ws, id, address)
    this.host(ws, id, address)
  }

  private host(ws: WebSocket, id: string, address: string): void {
    const nonce = newRelayToken()
    let signedIn = false
    let checking = false
    let idle = setTimeout(() => this.refuse(ws, RELAY_CLOSE.timeout), SIGN_IN_TIMEOUT_MS)
    const heard = (): void => {
      clearTimeout(idle)
      idle = setTimeout(() => ws.close(1001), this.limits.hostIdleMs)
      if (this.hosts.get(id)?.socket === ws) this.options.registry.seen(id, false)
    }
    ws.on('close', () => clearTimeout(idle))
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) return this.refuse(ws, RELAY_CLOSE.malformed)
      const text = data.toString()
      if (text === PING) {
        if (signedIn) heard()
        return this.sendText(ws, PONG)
      }
      const message = parseHostToRelay(text)
      if (!message) return this.refuse(ws, RELAY_CLOSE.malformed)
      if (message.type === 'sign-in') {
        if (signedIn || checking) return this.refuse(ws, RELAY_CLOSE.malformed)
        checking = true
        return void this.signIn(ws, id, nonce, message, address).then((ok) => {
          checking = false
          if (!ok) return
          signedIn = true
          heard()
        })
      }
      const host = this.hosts.get(id)
      if (!signedIn || host?.socket !== ws) return this.refuse(ws, RELAY_CLOSE.malformed)
      heard()
      if (message.type === 'profile') {
        const { profile } = message
        host.profile = profile
        this.options.registry.profile(
          id,
          profile && {
            key: profile.key,
            name: profile.name,
            platform: profile.platform,
            pairable: profile.pairable !== false,
          },
        )
        return
      }
      if (this.options.canAuthorize?.() === false) return this.refuse(ws, RELAY_CLOSE.offline)
      const grant = this.options.tokens.check(message.token)
      if (
        !grant ||
        grant.account !== host.grant.account ||
        !HOST_CLIENTS.includes(grant.client) ||
        (grant.family !== host.grant.family &&
          !this.options.registry.register(id, grant.family, host.signKey))
      ) {
        this.refusals.hit(address)
        this.log(`huli-cloud: relay host ${short(id)} renewed with a token refused`)
        return this.refuse(ws, RELAY_CLOSE.unauthorized)
      }
      host.grant = grant
    })
    this.sendJson(ws, { type: 'challenge', nonce })
  }

  private async signIn(
    ws: WebSocket,
    id: string,
    nonce: string,
    message: { publicKey: string; signature: string; token: string },
    address: string,
  ): Promise<boolean> {
    const publicKey = decodeRelayBytes(message.publicKey)!
    const signature = decodeRelayBytes(message.signature)!
    const grant = this.options.tokens.check(message.token)
    const valid =
      grant !== null &&
      (await relayHostId(publicKey)) === id &&
      (await verifyRelaySignature(publicKey, signature, signInText(this.options.origin, id, nonce)))
    if (ws.readyState !== ws.OPEN) return false
    if (this.options.canAuthorize?.() === false) {
      this.refuse(ws, RELAY_CLOSE.offline)
      return false
    }
    if (!valid || !grant) {
      this.refusals.hit(address)
      this.log(`huli-cloud: relay sign-in of ${short(id)} refused from ${address}`)
      this.refuse(ws, RELAY_CLOSE.unauthorized)
      return false
    }
    // A phone's or a browser's token reaches hosts; it never makes one.
    if (!HOST_CLIENTS.includes(grant.client)) {
      this.refusals.hit(address)
      this.log(`huli-cloud: relay sign-in of ${short(id)} refused: not a computer's sign-in`)
      this.refuse(ws, RELAY_CLOSE.unauthorized)
      return false
    }
    const before = this.hosts.get(id)
    let mine = 0
    for (const host of this.hosts.values()) if (host.grant.account === grant.account) mine++
    if (
      !this.signIns.hit(id) ||
      (!before && this.hosts.size >= this.limits.maxHosts) ||
      (before?.grant.account !== grant.account && mine >= this.limits.maxHostsPerAccount) ||
      !this.claim(ws, grant.account)
    ) {
      this.refuse(ws, RELAY_CLOSE.tooMany)
      return false
    }
    const signKey = encodeRelayBytes(publicKey)
    if (!this.options.registry.register(id, grant.family, signKey)) {
      this.refuse(ws, RELAY_CLOSE.unauthorized)
      return false
    }
    this.hosts.set(id, { socket: ws, grant, signKey, profile: null })
    this.unsigned.delete(ws)
    if (before) {
      this.sendJson(before.socket, { type: 'replaced' })
      this.refuse(before.socket, RELAY_CLOSE.replaced)
      this.log(`huli-cloud: relay host ${short(id)} signed in again; the one before was replaced`)
    } else {
      this.log(`huli-cloud: relay host ${short(id)} signed in`)
    }
    this.sendJson(ws, { type: 'ready' })
    return true
  }

  private device(ws: WebSocket, id: string, address: string): void {
    let asked = false
    const timer = setTimeout(() => {
      if (!asked) this.refuse(ws, RELAY_CLOSE.timeout)
    }, CONNECT_TIMEOUT_MS)
    ws.on('close', () => clearTimeout(timer))
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (this.joined.has(ws)) return this.forward(ws, data, isBinary)
      if (!isBinary && data.toString() === PING) return this.sendText(ws, PONG)
      const message = isBinary || asked ? null : parseDeviceToRelay(data.toString())
      if (!message) return this.refuse(ws, RELAY_CLOSE.malformed)
      asked = true
      clearTimeout(timer)
      if (this.options.canAuthorize?.() === false) return this.refuse(ws, RELAY_CLOSE.offline)
      // A device of an account's computer comes with its token; one without is no account's.
      const grant = message.token === undefined ? null : this.options.tokens.check(message.token)
      if (!grant) {
        this.refusals.hit(address)
        return this.refuse(ws, RELAY_CLOSE.forbidden)
      }
      const host = this.hosts.get(id)
      if (!host) return this.refuse(ws, RELAY_CLOSE.offline)
      // Huli: a guest reaches a computer its account shared with it, and nothing else of that
      // account.
      const guest = host.grant.account !== grant.account
      if (guest && !this.shared(id, grant.account)) return this.refuse(ws, RELAY_CLOSE.forbidden)
      // The host is the account's computer only under the sign-in it registered with, while that
      // sign-in lasts; one signed out is offline here before the token check closes its socket.
      const owner = this.options.registry.owner(id)
      if (owner?.account !== host.grant.account || owner.family !== host.grant.family) {
        return this.refuse(ws, RELAY_CLOSE.offline)
      }
      const role = message.role === 'data' ? 'data' : 'control'
      if (role === 'data') {
        // Port tunnels, the inbox and sync are computers' alone, and never a review demo's or a
        // guest's.
        if (!HOST_CLIENTS.includes(grant.client) || this.options.demo?.(grant.account) || guest) {
          this.log(`huli-cloud: relay data lane to ${short(id)} refused`)
          return this.refuse(ws, RELAY_CLOSE.forbidden)
        }
        if (!this.laneRoom(id, grant) || !this.claim(ws, grant.account)) {
          return this.refuse(ws, RELAY_CLOSE.tooMany)
        }
        this.lanes.set(ws, { host: id, account: grant.account, family: grant.family })
      } else if (this.devices(id) >= MAX_DEVICE_CONNECTIONS || !this.claim(ws, grant.account)) {
        return this.refuse(ws, RELAY_CLOSE.tooMany)
      }
      this.unsigned.delete(ws)
      this.deviceGrants.set(ws, grant)
      this.deviceHosts.set(ws, id)
      const token = newRelayToken()
      this.waiting.set(token, {
        device: ws,
        host: id,
        account: grant.account,
        family: grant.family,
        role,
        timer: setTimeout(() => {
          if (this.waiting.delete(token)) this.refuse(ws, RELAY_CLOSE.offline)
        }, ACCEPT_TIMEOUT_MS),
      })
      // Huli: which account the device's token is, so the computer tells its owner's devices from a
      // guest's; the host trusts it from this relay alone, over its own signed-in socket.
      const name = this.options.registry.accountName?.(grant.account) ?? null
      this.sendJson(host.socket, {
        type: 'incoming',
        token,
        ...(name ? { account: { id: grant.account, name } } : {}),
      })
    })
  }

  private accept(ws: WebSocket, id: string, token: string): void {
    const waiting = this.waiting.get(token)
    this.waiting.delete(token)
    if (waiting) clearTimeout(waiting.timer)
    if (!waiting || waiting.host !== id || waiting.device.readyState !== waiting.device.OPEN) {
      return this.refuse(ws, RELAY_CLOSE.offline)
    }
    const { device } = waiting
    if (!this.claim(ws, waiting.account)) {
      this.refuse(device, RELAY_CLOSE.tooMany)
      return this.refuse(ws, RELAY_CLOSE.tooMany)
    }
    this.unsigned.delete(ws)
    this.joined.set(device, ws)
    this.joined.set(ws, device)
    if (waiting.role === 'data') {
      this.dataSockets.add(ws)
      this.dataSockets.add(device)
      this.log(`huli-cloud: relay data lane to ${short(id)} joined`)
    } else {
      this.joinedHosts.set(ws, id)
    }
    let idle: ReturnType<typeof setTimeout> | null = null
    const touch = (): void => {
      if (idle) clearTimeout(idle)
      idle = setTimeout(() => ws.close(1001), this.limits.joinedIdleMs)
    }
    touch()
    const both = [ws, device]
    for (const side of both) {
      side.on('message', touch)
      side.on('close', () => {
        if (idle) clearTimeout(idle)
        idle = null
      })
    }
    ws.on('message', (data: RawData, isBinary: boolean) => this.forward(ws, data, isBinary))
    this.sendJson(device, { type: 'joined' })
  }

  /** Passes a joined socket's message on unchanged; text other than `ping` ends the pair. */
  private forward(from: WebSocket, data: RawData, isBinary: boolean): void {
    if (!isBinary) {
      if (data.toString() === PING) return this.sendText(from, PONG)
      return this.refuse(from, RELAY_CLOSE.malformed)
    }
    const to = this.joined.get(from)
    const target = to && this.peers.get(to)
    if (!to || !target || to.readyState !== to.OPEN) return
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data)
    // A data lane's side is held back by its own backlog, all data lanes' and its account's
    // pace; a control pair's by its own backlog alone, whatever the data lanes carry.
    const lane = this.dataSockets.has(from)
    const high = lane ? this.limits.dataHighWater : this.limits.highWater
    const low = lane ? this.limits.dataLowWater : this.limits.lowWater
    target.queued += bytes.length
    if (target.queued > high) this.hold(from, 'backlog')
    if (lane) {
      this.dataQueued += bytes.length
      if (this.dataQueued > this.limits.dataBacklog) this.hold(from, 'shared')
      this.pace(from, bytes.length)
    }
    to.send(bytes, { binary: true }, () => {
      target.queued -= bytes.length
      if (target.queued <= low) this.release(from, 'backlog')
      if (!lane || !this.dataSockets.has(to)) return
      this.dataQueued -= bytes.length
      this.releaseShared()
    })
  }

  /** Stops reading a socket for `why`, until that is released and nothing else holds it. */
  private hold(ws: WebSocket, why: Hold): void {
    const peer = this.peers.get(ws)
    if (!peer || peer.holds.has(why)) return
    if (peer.holds.size === 0) ws.pause()
    peer.holds.add(why)
    if (why === 'shared') this.sharedHeld.add(ws)
  }

  private release(ws: WebSocket, why: Hold): void {
    const peer = this.peers.get(ws)
    if (why === 'shared') this.sharedHeld.delete(ws)
    if (!peer?.holds.delete(why) || peer.holds.size > 0) return
    if (ws.readyState === ws.OPEN) ws.resume()
  }

  /** All data lanes' backlog went down to half: those it held are read again. */
  private releaseShared(): void {
    if (this.dataQueued > this.limits.dataBacklog / 2) return
    for (const held of [...this.sharedHeld]) this.release(held, 'shared')
  }

  /** Takes `bytes` from the allowance of a data lane's account; past it, holds the side a while. */
  private pace(from: WebSocket, bytes: number): void {
    const account = this.socketAccounts.get(from)
    if (account === undefined) return
    const { dataBytesPerSecond: rate, dataBurst: burst } = this.limits
    const now = this.now()
    const pace = this.paces.get(account) ?? { bytes: burst, at: now }
    pace.bytes = Math.min(burst, pace.bytes + ((now - pace.at) * rate) / 1000) - bytes
    pace.at = now
    this.paces.set(account, pace)
    if (pace.bytes >= 0 || this.paceTimers.has(from)) return
    this.hold(from, 'pace')
    const timer = setTimeout(
      () => {
        this.paceTimers.delete(from)
        this.release(from, 'pace')
      },
      Math.ceil((-pace.bytes * 1000) / rate),
    )
    this.paceTimers.set(from, timer)
  }

  /**
   * Whether the host and the device's sign-in have room for another data lane: of all, of the
   * account, of the host, and of this sign-in to the host.
   */
  private laneRoom(id: string, grant: RelayGrant): boolean {
    let account = 0
    let host = 0
    let device = 0
    for (const lane of this.lanes.values()) {
      if (lane.account === grant.account) account++
      if (lane.host !== id) continue
      host++
      if (lane.family === grant.family) device++
    }
    const limits = this.limits
    return (
      this.lanes.size < limits.maxDataLanes &&
      account < limits.maxDataLanesPerAccount &&
      host < limits.maxDataLanesPerHost &&
      device < limits.maxDataLanesPerDevice
    )
  }

  /** A data lane's side leaves: its slot, its share of the backlog and its holds go with it. */
  private leaveLane(ws: WebSocket): void {
    this.lanes.delete(ws)
    const timer = this.paceTimers.get(ws)
    if (timer) clearTimeout(timer)
    this.paceTimers.delete(ws)
    this.sharedHeld.delete(ws)
    if (!this.dataSockets.delete(ws)) return
    this.dataQueued -= this.peers.get(ws)?.queued ?? 0
    this.releaseShared()
  }

  /** Counts a socket that signed in against its account; false when the account has no room. */
  private claim(ws: WebSocket, account: string): boolean {
    if (this.socketAccounts.has(ws)) return true
    const count = this.perAccount.get(account) ?? 0
    if (count >= this.limits.maxSocketsPerAccount) return false
    this.socketAccounts.set(ws, account)
    this.perAccount.set(account, count + 1)
    return true
  }

  /** Signed-in sockets of an account now; for tests. */
  accountSockets(account: string): number {
    return this.perAccount.get(account) ?? 0
  }

  /** Devices waiting for or joined to the host, but for data lanes, which have slots of their own. */
  private devices(id: string): number {
    let count = 0
    for (const waiting of this.waiting.values()) {
      if (waiting.host === id && waiting.role === 'control') count++
    }
    for (const host of this.joinedHosts.values()) if (host === id) count++
    return count
  }

  /**
   * Hosts signed out or with lapsed tokens, and devices signed out, of an account disabled or
   * removed too: each closes with 4401, a joined device's host side with it.
   */
  checkGrants(): void {
    for (const [id, host] of this.hosts) {
      if (this.options.tokens.holds(host.grant, TOKEN_GRACE_MS)) continue
      this.log(`huli-cloud: relay host ${short(id)} is no longer signed in`)
      this.refuse(host.socket, RELAY_CLOSE.unauthorized)
      // Its data lanes go with it, the host side too.
      for (const [device, lane] of [...this.lanes]) {
        if (lane.host === id) this.refuse(device, RELAY_CLOSE.unauthorized)
      }
    }
    for (const [device, grant] of this.deviceGrants) {
      if (this.options.tokens.signedIn(grant)) {
        // Huli: a guest's device goes once the computer is no longer shared with its account.
        const id = this.deviceHosts.get(device)
        const host = id === undefined ? undefined : this.hosts.get(id)
        if (
          !id ||
          !host ||
          host.grant.account === grant.account ||
          this.shared(id, grant.account)
        ) {
          continue
        }
        this.log(`huli-cloud: relay guest left ${short(id)}: no longer shared`)
        this.refuse(device, RELAY_CLOSE.forbidden)
        continue
      }
      this.log('huli-cloud: relay device is no longer signed in')
      this.refuse(device, RELAY_CLOSE.unauthorized)
    }
  }

  /** Huli: whether the host is shared with `account`, whose devices may reach it then. */
  private shared(id: string, account: string): boolean {
    return this.options.registry.shared?.(id, account) === true
  }

  /**
   * Pings every socket; one that did not answer the ping before is cut. One the relay stopped
   * reading for its slow joined side cannot have its answer read, so while that side answers it
   * stays: it is read again once that side took what waits for it, and is cut then if silent, or
   * with that side if that side goes.
   */
  private ping(): void {
    const cut = new Set<WebSocket>()
    for (const [socket, peer] of this.peers) {
      if (peer.alive) continue
      const other = this.joined.get(socket)
      if (peer.holds.size > 0 && other && this.peers.get(other)?.alive) continue
      cut.add(socket)
    }
    for (const [socket, peer] of this.peers) {
      if (cut.has(socket)) continue
      peer.alive = false
      try {
        socket.ping()
      } catch {
        // Closing already.
      }
    }
    for (const socket of cut) socket.terminate()
  }

  private refuse(ws: WebSocket, code: number): void {
    this.ended(ws, code)
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(sendable(code))
  }

  /** Either end closing closes the other; a host going leaves its waiting devices offline. */
  private ended(ws: WebSocket, code: number): void {
    this.unsigned.delete(ws)
    this.deviceGrants.delete(ws)
    this.deviceHosts.delete(ws)
    this.leaveLane(ws)
    const account = this.socketAccounts.get(ws)
    if (account !== undefined) {
      this.socketAccounts.delete(ws)
      const left = (this.perAccount.get(account) ?? 1) - 1
      if (left > 0) this.perAccount.set(account, left)
      else this.perAccount.delete(account)
    }
    const peer = this.peers.get(ws)
    if (peer) {
      this.peers.delete(ws)
      const left = (this.perAddress.get(peer.address) ?? 1) - 1
      if (left > 0) this.perAddress.set(peer.address, left)
      else this.perAddress.delete(peer.address)
    }
    const other = this.joined.get(ws)
    if (other) {
      if (this.dataSockets.has(other)) {
        this.log(`huli-cloud: relay data lane left (${code})`)
        this.leaveLane(other)
      }
      this.joined.delete(ws)
      this.joined.delete(other)
      this.joinedHosts.delete(ws)
      this.joinedHosts.delete(other)
      if (other.readyState === other.OPEN) {
        other.close(code === RELAY_CLOSE.tooBig || code >= 4000 ? sendable(code) : 1000)
      }
    }
    for (const [token, waiting] of this.waiting) {
      if (waiting.device !== ws) continue
      clearTimeout(waiting.timer)
      this.waiting.delete(token)
    }
    for (const [id, host] of this.hosts) {
      if (host.socket !== ws) continue
      this.hosts.delete(id)
      this.options.registry.seen(id, true)
      this.log(`huli-cloud: relay host ${short(id)} left (${code})`)
      for (const [token, waiting] of this.waiting) {
        if (waiting.host !== id) continue
        clearTimeout(waiting.timer)
        this.waiting.delete(token)
        this.refuse(waiting.device, RELAY_CLOSE.offline)
      }
    }
  }

  private sendText(ws: WebSocket, text: string): void {
    if (ws.readyState === ws.OPEN) ws.send(text)
  }

  private sendJson(ws: WebSocket, message: object): void {
    this.sendText(ws, JSON.stringify(message))
  }
}
