// Huli: the review demo computer's own parts of the daemon (tools/huli/README.md, Review demo
// computer): its code's secret, the settings it holds, what it refuses, its reset and its QR code.

import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { FEATURE_IDS } from '@shared/features'
import { SettingsStore } from '../main/settings'
import { parseCommand } from './args'
import {
  demoAdminAllowed,
  demoConfig,
  demoRefusesControl,
  demoSecret,
  demoSettings,
  demoSettingsHold,
  qrPng,
  resetDemoData,
  rotateDemoSecret,
  writeDemoProject,
} from './demo'
import { DEMO_PROJECT_FILES } from '../../tools/fake-agent/demo-project.ts'

const folders: string[] = []

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

async function dataFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'kite-demo-'))
  folders.push(folder)
  return folder
}

describe('Huli: the review demo daemon', () => {
  it('is the demo only when KITE_DEMO says so', async () => {
    const data = await dataFolder()
    expect(demoConfig(data, {})).toBeNull()
    expect(demoConfig(data, { KITE_DEMO: '0' })).toBeNull()
    expect(
      demoConfig(data, {
        KITE_DEMO: '1',
        KITE_DEMO_MAX_DEVICES: '5',
        KITE_DEMO_DEVICE_DAYS: 'x',
        KITE_DEMO_LOOPBACK_PORT: '47250',
      }),
    ).toMatchObject({
      project: path.join(data, 'demo', 'project'),
      maxDevices: 5,
      deviceDays: 14,
      loopbackPort: 47250,
      username: null,
    })
  })

  it("keeps its code's secret in a file of its own, and rotates it", async () => {
    const config = demoConfig(await dataFolder(), { KITE_DEMO: '1' })!
    const secret = await demoSecret(config)
    expect(Buffer.from(secret, 'base64')).toHaveLength(32)
    expect(await demoSecret(config)).toBe(secret)
    if (process.platform !== 'win32') {
      expect((await stat(config.secretFile)).mode & 0o777).toBe(0o600)
      expect((await stat(config.folder)).mode & 0o777).toBe(0o700)
    }
    const next = await rotateDemoSecret(config)
    expect(next).not.toBe(secret)
    expect(await demoSecret(config)).toBe(next)
    await writeFile(config.secretFile, 'not a secret')
    await expect(demoSecret(config)).rejects.toThrow(/rotate/)
  })

  it('holds settings that keep devices and agents to the demo', async () => {
    const data = await dataFolder()
    const config = demoConfig(data, { KITE_DEMO: '1' })!
    const settings = await SettingsStore.load(data)
    settings.update({
      remote: { terminal: true, discoverable: true, direct: { enabled: true, web: true } },
      computerUse: { enabled: true },
    })
    expect(demoSettingsHold(settings.get(), config)).toBe(false)
    settings.update(demoSettings(config))
    const held = settings.get()
    expect(demoSettingsHold(held, config)).toBe(true)
    expect(held.remote).toMatchObject({
      terminal: false,
      discoverable: false,
      ownRelayEnabled: false,
      name: 'Kite Demo',
      direct: { enabled: false, web: false },
    })
    expect(held.general.defaultAgent).toBe('fake-agent')
    expect(held.mcp.kettu.off).toEqual(['fake-agent'])
    expect(held.computerUse.enabled).toBe(false)
    expect(FEATURE_IDS.filter((id) => held.features[id])).toEqual([])
    // A check's loopback port is the one place it listens.
    const local = demoConfig(data, { KITE_DEMO: '1', KITE_DEMO_LOOPBACK_PORT: '47250' })!
    settings.update(demoSettings(local))
    expect(settings.get().remote.direct).toMatchObject({ enabled: true, web: false, port: 47250 })
    expect(demoSettingsHold(settings.get(), local)).toBe(true)
  })

  it('lets a device read the host and refuses its CLI what would reach further', () => {
    expect(demoAdminAllowed('host.info')).toBe(true)
    expect(demoAdminAllowed('settings.update')).toBe(false)
    expect(demoAdminAllowed(7)).toBe(false)
    for (const method of ['terminal.set', 'direct.web', 'direct.port', 'relay.use', 'ssh.setup']) {
      expect(demoRefusesControl(method)).toBe(true)
    }
    for (const method of ['status', 'devices.list', 'demo.link', 'demo.rotate', 'pair.open']) {
      expect(demoRefusesControl(method)).toBe(false)
    }
  })

  it('resets to the seed, keeping the identity, devices, settings and code', async () => {
    const data = await dataFolder()
    const config = demoConfig(data, { KITE_DEMO: '1' })!
    await demoSecret(config)
    await writeDemoProject(config.project)
    await writeFile(path.join(config.project, 'src', 'greeting.ts'), 'changed')
    await writeFile(path.join(config.project, 'notes.md'), 'a reviewer was here')
    await writeFile(config.seededFile, 'yes')
    for (const folder of ['remote/uploads', 'state', 'threads', 'attachments', 'logs']) {
      await mkdir(path.join(data, folder), { recursive: true })
    }
    await writeFile(path.join(data, 'remote', 'identity.json'), '{}')
    await writeFile(path.join(data, 'remote', 'uploads', 'u'), 'x')
    await writeFile(path.join(data, 'state', 'sessions.json'), '{}')
    await writeFile(path.join(data, 'settings.json'), '{}')

    const removed = await resetDemoData(data, config)
    expect(removed.sort()).toEqual([
      'attachments',
      'demo/project',
      'demo/seeded',
      'state',
      'threads',
    ])
    expect((await readdir(data)).sort()).toEqual(['demo', 'logs', 'remote', 'settings.json'])
    expect(await readdir(path.join(data, 'remote'))).toEqual(['identity.json'])
    expect((await readdir(config.folder)).sort()).toEqual(['pairing.key', 'project'])
    for (const [name, text] of Object.entries(DEMO_PROJECT_FILES)) {
      expect(await readFile(path.join(config.project, name), 'utf8')).toBe(text)
    }
    expect(await readdir(config.project)).not.toContain('notes.md')
  })

  it('draws its code as a PNG a camera reads: black on white with a quiet zone', () => {
    const png = qrPng('https://huli.invalid/pair#abc', 4)
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    const width = png.readUInt32BE(16)
    expect(png.readUInt32BE(20)).toBe(width)
    const idat = png.indexOf('IDAT')
    const raw = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)))
    expect(raw).toHaveLength((width + 1) * width)
    // The corner is the quiet zone; a finder pattern starts four modules in.
    expect(raw[1]).toBe(255)
    expect(raw[4 * 4 * (width + 1) + 1 + 4 * 4]).toBe(0)
  })

  it('takes its commands on the command line, the secrets never', () => {
    expect(parseCommand(['demo', 'code', '--png', 'qr.png'])).toEqual({
      kind: 'demo-code',
      png: 'qr.png',
    })
    expect(parseCommand(['demo', 'rotate', '--forget'])).toEqual({
      kind: 'demo-rotate',
      forget: true,
      png: null,
    })
    expect(parseCommand(['demo', 'reset'])).toEqual({ kind: 'demo-reset' })
    expect(parseCommand(['demo', 'register', '--username', 'kite-demo'])).toEqual({
      kind: 'demo-register',
      username: 'kite-demo',
    })
    expect(parseCommand(['demo', 'register', 'secret'])).toMatchObject({ kind: 'usage' })
    expect(parseCommand(['login', '--username', 'kite-demo', '--password-file', '-'])).toEqual({
      kind: 'login',
      username: 'kite-demo',
      passwordFile: '-',
      noQr: false,
    })
    expect(parseCommand(['login', '--username', 'kite-demo'])).toMatchObject({ kind: 'usage' })
    expect(parseCommand(['status', '--png', 'x'])).toMatchObject({ kind: 'usage' })
    expect(parseCommand(['login'])).toEqual({
      kind: 'login',
      username: null,
      passwordFile: null,
      noQr: false,
    })
  })
})
