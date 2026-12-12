// Huli: the review demo computer (tools/huli/README.md, Review demo computer). With KITE_DEMO=1 the
// daemon is a public demo for App Review on the server: the fake agent alone, one project that a
// reset puts back every night, a long-lived pairing code that adds phones without asking, and its
// settings held where nothing can reach beyond the demo. What a demo device may ask is the list in
// src/shared/remote/demo.ts, which the remote host, the agent host and the daemon each check.

import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { encode } from 'uqr'
import { FEATURE_IDS } from '@shared/features'
import {
  DEMO_AGENT_ID,
  DEMO_DEVICE_DAYS,
  DEMO_MAX_DEVICES,
  demoAllowsAdmin,
  type DemoInit,
} from '@shared/remote/demo'
import { parsePort } from '@shared/remote/address'
import type { SettingsFile } from '@shared/settings'
import { DEMO_PROJECT_FILES } from '../../tools/fake-agent/demo-project.ts'

/** `1` makes the daemon the review demo computer. */
export const DEMO_ENV = 'KITE_DEMO'
/** For a local check: direct connections on 127.0.0.1 alone, on this port. */
export const DEMO_LOOPBACK_ENV = 'KITE_DEMO_LOOPBACK_PORT'
/** The demo account the daemon signs in to Kite Cloud with, and the file holding its password. */
export const DEMO_USERNAME_ENV = 'KITE_DEMO_USERNAME'
export const DEMO_PASSWORD_FILE_ENV = 'KITE_DEMO_PASSWORD_FILE'
/** Over the defaults: how many devices the code keeps, and for how many days each. */
export const DEMO_MAX_DEVICES_ENV = 'KITE_DEMO_MAX_DEVICES'
export const DEMO_DEVICE_DAYS_ENV = 'KITE_DEMO_DEVICE_DAYS'

/** The name devices show for the demo computer. */
export const DEMO_HOST_NAME = 'Kite Demo'

const SECRET_BYTES = 32

export interface DemoConfig {
  /** `<data>/demo`: the code's secret, the project and the seed's marker. */
  folder: string
  project: string
  secretFile: string
  /** Written once the seed's sessions are in; a reset removes it. */
  seededFile: string
  maxDevices: number
  deviceDays: number
  loopbackPort: number | null
  username: string | null
  passwordFile: string | null
}

function count(value: string | undefined, fallback: number, max: number): number {
  const n = Number(value?.trim())
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : fallback
}

/** The demo's settings from the environment, or null when the daemon is no demo. */
export function demoConfig(dataPath: string, env: NodeJS.ProcessEnv): DemoConfig | null {
  if (env[DEMO_ENV]?.trim() !== '1') return null
  const folder = path.join(dataPath, 'demo')
  const loopback = env[DEMO_LOOPBACK_ENV]?.trim()
  const username = env[DEMO_USERNAME_ENV]?.trim()
  const passwordFile = env[DEMO_PASSWORD_FILE_ENV]?.trim()
  return {
    folder,
    project: path.join(folder, 'project'),
    secretFile: path.join(folder, 'pairing.key'),
    seededFile: path.join(folder, 'seeded'),
    maxDevices: count(env[DEMO_MAX_DEVICES_ENV], DEMO_MAX_DEVICES, 200),
    deviceDays: count(env[DEMO_DEVICE_DAYS_ENV], DEMO_DEVICE_DAYS, 365),
    loopbackPort: loopback ? parsePort(loopback) : null,
    username: username || null,
    passwordFile: passwordFile || null,
  }
}

/** The code's secret in base64, made on the first run in a file only the daemon's user reads. */
export async function demoSecret(config: DemoConfig): Promise<string> {
  await mkdir(config.folder, { recursive: true, mode: 0o700 })
  const kept = await readFile(config.secretFile, 'utf8').catch(() => null)
  const parsed = kept === null ? null : Buffer.from(kept.trim(), 'base64')
  if (parsed?.length === SECRET_BYTES) return parsed.toString('base64')
  if (kept !== null) throw new Error(`${config.secretFile} holds no demo code; rotate it`)
  return rotateDemoSecret(config)
}

/** A new secret for the code, in place of the old one, which takes no device from then on. */
export async function rotateDemoSecret(config: DemoConfig): Promise<string> {
  await mkdir(config.folder, { recursive: true, mode: 0o700 })
  const secret = randomBytes(SECRET_BYTES).toString('base64')
  const next = `${config.secretFile}.new`
  await writeFile(next, `${secret}\n`, { mode: 0o600 })
  await chmod(next, 0o600)
  await rename(next, config.secretFile)
  return secret
}

/** What the remote host takes the code with. */
export function demoInit(
  config: DemoConfig,
  secret: string,
): DemoInit & { project: string; loopback?: boolean } {
  return {
    secret,
    maxDevices: config.maxDevices,
    deviceDays: config.deviceDays,
    project: config.project,
    ...(config.loopbackPort !== null ? { loopback: true } : {}),
  }
}

/**
 * The settings the demo holds whatever else asks: the fake agent alone and without Kite's MCP
 * tools, no MCP servers or skills, every optional feature off, no computer use, no terminal for
 * devices, no own relay, no discovery, direct connections only on the loopback of a local check.
 */
export function demoSettings(config: DemoConfig): unknown {
  return {
    general: {
      defaultAgent: DEMO_AGENT_ID,
      sessionTitles: false,
      promptSuggestions: false,
      otherAgentSuggestions: false,
      continueAfterLimit: false,
      agentPasswords: false,
      keepAwake: false,
    },
    thread: { outlineSummaries: false },
    mcp: { kettu: { off: [DEMO_AGENT_ID] } },
    marketplace: { mcp: [], skills: [] },
    computerUse: { enabled: false },
    features: Object.fromEntries(FEATURE_IDS.map((id) => [id, false])),
    usage: { fromComputer: false },
    git: { backgroundFetch: false },
    remote: {
      enabled: true,
      name: DEMO_HOST_NAME,
      terminal: false,
      discoverable: false,
      relay: true,
      ownRelayEnabled: false,
      webRemoteAdmin: false,
      direct:
        config.loopbackPort === null
          ? { enabled: false, web: false, addresses: [] }
          : { enabled: true, web: false, port: config.loopbackPort, addresses: [] },
    },
  }
}

/** The features a demo device's welcome names off, so the phone hides what the host refuses. */
export const DEMO_FEATURES_OFF: string[] = [...FEATURE_IDS]

/** Whether the demo settings still hold: the parts that keep the demo in. */
export function demoSettingsHold(file: SettingsFile, config: DemoConfig): boolean {
  const { remote } = file
  return (
    !remote.terminal &&
    !remote.discoverable &&
    !remote.ownRelayEnabled &&
    !remote.webRemoteAdmin &&
    !remote.direct.web &&
    remote.direct.enabled === (config.loopbackPort !== null) &&
    !file.computerUse.enabled &&
    file.marketplace.mcp.length === 0 &&
    file.mcp.kettu.off.includes(DEMO_AGENT_ID) &&
    FEATURE_IDS.every((id) => !file.features[id])
  )
}

/** The owner's calls beyond sessions a demo device may make; every other is refused. */
export function demoAdminAllowed(method: unknown): boolean {
  return typeof method === 'string' && demoAllowsAdmin(method)
}

/** The CLI's calls the demo refuses: those that would let devices or agents reach further. */
const DEMO_REFUSED_CONTROL: ReadonlySet<string> = new Set([
  'terminal.set',
  'direct.port',
  'direct.add',
  'direct.remove',
  'direct.web',
  'web-admin.set',
  'relay.use',
  'relay.set',
  'ssh.setup',
  'requests.answer',
  // Kettu's other computers this daemon pairs with and reaches: a demo reaches none.
  'hosts.list',
  'hosts.discover',
  'hosts.pair',
  'hosts.pairDiscovered',
  'hosts.addSsh',
  'hosts.pairMatch',
  'hosts.remove',
])

export function demoRefusesControl(method: string): boolean {
  return DEMO_REFUSED_CONTROL.has(method)
}

/** Writes the demo project's files where none are, leaving any there as they are. */
export async function writeDemoProject(project: string): Promise<void> {
  await mkdir(project, { recursive: true, mode: 0o755 })
  for (const [name, text] of Object.entries(DEMO_PROJECT_FILES)) {
    const file = path.join(project, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
  }
}

/**
 * What a reset keeps of the data folder: the host's identity and keys, its paired devices and
 * account (all in `remote/`, but for the uploads), the settings, the logs and the code's secret.
 * Everything else is the demo's sessions and their traces, which go.
 */
const KEPT = new Set(['remote', 'settings.json', 'logs', 'demo'])
const KEPT_IN_DEMO = new Set(['pairing.key'])

/**
 * Puts the demo back as it starts: its sessions, threads, attachments, artifacts and the project
 * go, and the project's files are written afresh; the daemon must not be running. The names it
 * removed, for the log.
 */
export async function resetDemoData(dataPath: string, config: DemoConfig): Promise<string[]> {
  const removed: string[] = []
  const clear = async (folder: string, keep: ReadonlySet<string>, prefix: string) => {
    for (const name of await readdir(folder).catch(() => [] as string[])) {
      if (keep.has(name)) continue
      // A link is removed itself, never followed.
      await rm(path.join(folder, name), { recursive: true, force: true, maxRetries: 3 })
      removed.push(`${prefix}${name}`)
    }
  }
  await clear(dataPath, KEPT, '')
  await clear(config.folder, KEPT_IN_DEMO, 'demo/')
  await rm(path.join(dataPath, 'remote', 'uploads'), { recursive: true, force: true })
  await writeDemoProject(config.project)
  return removed
}

/** A PNG of the code's QR code, black on white, `scale` pixels a module. */
export function qrPng(text: string, scale = 8): Buffer {
  const { data, size } = encode(text, { ecc: 'M', border: 4 })
  const width = size * scale
  // One byte a pixel, greyscale, each row led by its filter byte (none).
  const raw = Buffer.alloc((width + 1) * width)
  for (let y = 0; y < width; y++) {
    const row = data[Math.floor(y / scale)]!
    const at = y * (width + 1)
    raw[at] = 0
    for (let x = 0; x < width; x++) raw[at + 1 + x] = row[Math.floor(x / scale)] ? 0 : 255
  }
  const chunk = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length, 0)
    head.write(type, 4, 'ascii')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0)
    return Buffer.concat([head, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(width, 4)
  header[8] = 8 // bit depth
  header[9] = 0 // greyscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
