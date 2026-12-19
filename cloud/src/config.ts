// Huli Cloud's settings, all from the environment so that no secret sits in the code or the unit
// file: the systemd unit points at an EnvironmentFile only the huli user reads.

import { readFileSync } from 'node:fs'
import { BlockList, isIP } from 'node:net'
import { parseSignedRegionList } from '@shared/remote/relay-regions'

export interface ApnsConfig {
  /** The .p8 Auth Key from the Apple Developer account. */
  keyFile: string
  keyId: string
  teamId: string
  /** The iOS app's bundle id, the topic every push names. */
  topic: string
}

export interface Config {
  edgeListen?: { host: string; port: number; secret: string }
  /** The public origin, as hosts sign it into push requests: `https://huli.example`. */
  origin: string
  host: string
  port: number
  dataDir: string
  /** Take the client address from nginx's X-Real-IP, only for connections from loopback. */
  trustProxy: boolean
  apns: ApnsConfig | null
  /** The hosted web client's origin, which signs in as `kettu-web`; null when there is none. */
  webOrigin: string | null
  /** The signed region list the relay serves, as its file holds it; null for none. */
  regions: string | null
  /**
   * Usernames of the review demo's accounts, whose hosts the relay gives no data lane:
   * `HULI_DEMO_ACCOUNTS`, comma-separated, `kite-demo` when unset, none when empty.
   */
  demoAccounts: string[]
}

/** The demo account the review demo computer signs in to (tools/huli/README.md). */
export const DEMO_ACCOUNT = 'kite-demo'

/** `HULI_DEMO_ACCOUNTS` as usernames; DEMO_ACCOUNT when unset. */
export function demoAccounts(value: string | undefined): string[] {
  if (value === undefined) return [DEMO_ACCOUNT]
  return value
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0)
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim()
  if (!value) throw new Error(`${name} is not set`)
  return value
}

/** The origin of `url`, refusing anything but https outside loopback. */
export function publicOrigin(url: string): string {
  const parsed = URL.parse(url)
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    throw new Error(`HULI_ORIGIN must be an http(s) origin, not ${url}`)
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol === 'http:' && !loopback) {
    throw new Error('HULI_ORIGIN must use https outside loopback')
  }
  return parsed.origin
}

/** The signed region list in `file`, checked to be one; null without a file. */
export function readRegions(file: string | undefined): string | null {
  const name = file?.trim()
  if (!name) return null
  const text = readFileSync(name, 'utf8').trim()
  if (!parseSignedRegionList(JSON.parse(text))) {
    throw new Error(`${name} is not a signed region list`)
  }
  return text
}

export interface EdgeConfig extends Pick<
  Config,
  'origin' | 'host' | 'port' | 'trustProxy' | 'webOrigin'
> {
  primary: string
  secret: string
  pollMs: number
  maxStaleMs: number
}

// Numeric addresses only. Never bind a wildcard or send the bearer token through DNS.
function privateAddress(host: string): boolean {
  const allowed = new BlockList()
  allowed.addAddress('127.0.0.1')
  allowed.addAddress('::1', 'ipv6')
  allowed.addSubnet('100.64.0.0', 10)
  allowed.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6')
  return isIP(host) !== 0 && allowed.check(host, isIP(host) === 6 ? 'ipv6' : 'ipv4')
}

function edgeSecret(env: NodeJS.ProcessEnv): string {
  const secret = required(env, 'HULI_EDGE_SECRET')
  if (!/^[A-Za-z0-9._~+/=-]{32,4096}$/.test(secret)) {
    throw new Error('HULI_EDGE_SECRET must be a bearer token of at least 32 characters')
  }
  return secret
}

function edgeListener(address: string, secret: string): NonNullable<Config['edgeListen']> {
  const match = /^(?:\[([\da-fA-F:]+)\]|([\d.]+)):(\d+)$/.exec(address)
  const host = match?.[1] ?? match?.[2] ?? ''
  const port = Number(match?.[3])
  if (!privateAddress(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('HULI_EDGE_LISTEN must be a Tailnet or loopback IP and port')
  }
  return { host, port, secret }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config | EdgeConfig {
  const port = Number(env.HULI_PORT ?? '3010')
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('HULI_PORT is invalid')
  const web = env.HULI_WEB_ORIGIN?.trim()
  const common = {
    webOrigin: web ? publicOrigin(web) : null,
    origin: publicOrigin(required(env, 'HULI_ORIGIN')),
    host: env.HULI_HOST?.trim() || '127.0.0.1',
    port,
    trustProxy: env.HULI_TRUST_PROXY === '1',
  }
  const primary = env.HULI_EDGE_PRIMARY?.trim()
  const listen = env.HULI_EDGE_LISTEN?.trim()
  if (primary) {
    if (listen) throw new Error('Set only one of HULI_EDGE_PRIMARY and HULI_EDGE_LISTEN')
    const url = URL.parse(primary)
    if (
      !url ||
      url.protocol !== 'http:' ||
      url.username ||
      url.password ||
      url.href !== url.origin + '/' ||
      !privateAddress(url.hostname.replace(/^\[|\]$/g, ''))
    ) {
      throw new Error('HULI_EDGE_PRIMARY must be an HTTP origin on the Tailnet or loopback')
    }
    const pollMs = Number(env.HULI_EDGE_POLL_MS ?? '5000')
    if (!Number.isInteger(pollMs) || pollMs < 1 || pollMs > 2_147_483_647) {
      throw new Error('HULI_EDGE_POLL_MS is invalid')
    }
    const maxStaleMs = Number(env.HULI_EDGE_MAX_STALE_MS ?? 15 * 60_000)
    if (!Number.isSafeInteger(maxStaleMs) || maxStaleMs < 1) {
      throw new Error('HULI_EDGE_MAX_STALE_MS is invalid')
    }
    return { ...common, primary: url.origin, secret: edgeSecret(env), pollMs, maxStaleMs }
  }
  const keyFile = env.APNS_KEY_FILE?.trim()
  return {
    ...common,
    ...(listen ? { edgeListen: edgeListener(listen, edgeSecret(env)) } : {}),
    regions: readRegions(env.HULI_REGIONS_FILE),
    demoAccounts: demoAccounts(env.HULI_DEMO_ACCOUNTS),
    dataDir: required(env, 'HULI_DATA_DIR'),
    apns: keyFile
      ? {
          keyFile,
          keyId: required(env, 'APNS_KEY_ID'),
          teamId: required(env, 'APNS_TEAM_ID'),
          topic: required(env, 'APNS_TOPIC'),
        }
      : null,
  }
}
