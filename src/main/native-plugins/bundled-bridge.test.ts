import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PROTOCOL_BRIDGE_PLUGIN_ID } from '@shared/native-plugins'
import { protocolBridgeAssetName } from '@shared/protocol-bridge'
import { bundledProtocolBridgeFile } from './bundled-bridge'
import { ClientNativePluginHost } from './host'
import { NativePluginError, type NativePluginFetcher } from './manifest'
import {
  ensureProtocolBridge,
  PROTOCOL_BRIDGE_VERSION,
  registerProtocolBridge,
} from './protocol-bridge'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kite-bundled-bridge-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const BRIDGE = Buffer.from('#!/bin/sh\necho the bridge this build compiled\n')

/** Kite's component host: every request refused, the bridge installed from the shipped file. */
function kiteHost(
  baseDir: string,
  bundled: string | null,
): { host: ClientNativePluginHost; requested: string[] } {
  const requested: string[] = []
  const fetcher: NativePluginFetcher = (url) => {
    requested.push(url)
    return Promise.reject(new Error('Kite publishes no native plugins to download'))
  }
  const host = new ClientNativePluginHost({
    baseDir,
    appVersion: '0.20261212.1',
    platform: 'linux',
    arch: 'x64',
    route: () => ({ downloadSource: 'auto', cloudEnabled: false }),
    bundledSource: (id) => (id === PROTOCOL_BRIDGE_PLUGIN_ID ? bundled : null),
    fetcher,
  })
  registerProtocolBridge(host, { appVersion: '0.20261212.1', platform: 'linux', arch: 'x64' })
  return { host, requested }
}

describe('the bridge a Kite build ships', () => {
  it("is found in a packaged app's resources, or in a development run's out/", () => {
    const packaged = { packaged: true, resourcesPath: '/r', appPath: '/a' }
    expect(bundledProtocolBridgeFile({ ...packaged, platform: 'win32' })).toBe(
      join('/r', 'protocol-bridge', 'kettu-protocol-bridge.exe'),
    )
    expect(bundledProtocolBridgeFile({ ...packaged, platform: 'darwin' })).toBe(
      join('/r', 'protocol-bridge', 'kettu-protocol-bridge'),
    )
    expect(bundledProtocolBridgeFile({ ...packaged, packaged: false, platform: 'linux' })).toBe(
      join('/a', 'out', 'native-plugins', 'kettu-protocol-bridge'),
    )
  })

  it('installs from the shipped file, downloading nothing, and once', async () => {
    const dir = await makeTempDir()
    const bundled = join(dir, 'shipped-bridge')
    await writeFile(bundled, BRIDGE)
    const { host, requested } = kiteHost(join(dir, 'native-plugins'), bundled)
    await host.init()

    const binary = await ensureProtocolBridge(host)
    expect(binary).not.toBe(bundled)
    expect(binary).toContain(join(PROTOCOL_BRIDGE_PLUGIN_ID, PROTOCOL_BRIDGE_VERSION))
    expect(await readFile(binary)).toEqual(BRIDGE)
    const asset = protocolBridgeAssetName(PROTOCOL_BRIDGE_VERSION, 'linux', 'x64')
    expect(requested.some((url) => url.includes(asset))).toBe(false)

    // The registry keeps the shipped file's own digest, which later checks of the copy use.
    const registry = JSON.parse(
      await readFile(join(dir, 'native-plugins', 'registry.json'), 'utf8'),
    )
    expect(JSON.stringify(registry)).toContain(createHash('sha256').update(BRIDGE).digest('hex'))

    const before = requested.length
    expect(await ensureProtocolBridge(host)).toBe(binary)
    expect(requested).toHaveLength(before)
    await host.dispose()
  })

  it('without the shipped file, fails and installs nothing', async () => {
    const dir = await makeTempDir()
    const { host, requested } = kiteHost(join(dir, 'native-plugins'), join(dir, 'missing'))
    await host.init()

    await expect(ensureProtocolBridge(host)).rejects.toBeInstanceOf(NativePluginError)
    expect(host.getInstalledBinaryPath(PROTOCOL_BRIDGE_PLUGIN_ID)).toBeNull()
    const asset = protocolBridgeAssetName(PROTOCOL_BRIDGE_VERSION, 'linux', 'x64')
    expect(requested.some((url) => url.includes(asset))).toBe(false)
    await host.dispose()
  })
})
