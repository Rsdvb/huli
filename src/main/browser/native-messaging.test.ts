import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEV_BROWSER_EXTENSION_ID,
  KETTU_NATIVE_MESSAGING_HOST_NAME,
  NATIVE_MESSAGING_HOST_NAME,
} from '@shared/browser-host'
import {
  buildNativeMessagingManifest,
  nativeMessagingTargets,
  registerNativeMessagingHosts,
  sanitizeExtensionIds,
  stableNativeHostDir,
  syncNativeHostBinary,
  type NativeHostEnv,
} from './native-messaging'

describe('Native Messaging host registration', () => {
  const temps: string[] = []

  afterEach(async () => {
    while (temps.length > 0) {
      await rm(temps.pop()!, { recursive: true, force: true })
    }
  })

  it('strictly validates Chrome/Edge extension IDs and builds allowed_origins', () => {
    const ids = sanitizeExtensionIds([
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', // 31 chars: too short
      'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', // outside a-p
      '../evil',
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop/',
      'abcdefghijklmnopabcdefghijklmnop',
      'ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP', // duplicate after lowercasing
    ])
    expect(ids).toEqual([DEV_BROWSER_EXTENSION_ID, 'abcdefghijklmnopabcdefghijklmnop'])

    const raw = buildNativeMessagingManifest('/usr/local/bin/kettu-browser-host', [
      'abcdefghijklmnopabcdefghijklmnop',
    ])
    const parsed = JSON.parse(raw) as {
      name: string
      path: string
      type: string
      allowed_origins: string[]
    }
    expect(parsed.name).toBe(NATIVE_MESSAGING_HOST_NAME)
    expect(parsed.type).toBe('stdio')
    expect(parsed.path).toBe('/usr/local/bin/kettu-browser-host')
    expect(parsed.allowed_origins).toEqual([
      `chrome-extension://${DEV_BROWSER_EXTENSION_ID}/`,
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop/',
    ])
  })

  it('syncs helper binary idempotently by SHA-256 and registers manifests for detected browsers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kettu-nm-test-'))
    temps.push(root)

    const srcBin = join(root, 'kettu-browser-host')
    await writeFile(srcBin, Buffer.from('#!/bin/sh\necho ok\n'), { mode: 0o755 })

    const home = join(root, 'home')
    const chromeDir = join(home, 'Library', 'Application Support', 'Google', 'Chrome')
    const edgeDir = join(home, 'Library', 'Application Support', 'Microsoft Edge')
    await mkdir(chromeDir, { recursive: true })
    await mkdir(edgeDir, { recursive: true })

    const env: NativeHostEnv = {
      platform: 'darwin',
      home,
      localAppData: null,
      xdgDataHome: null,
      xdgConfigHome: null,
    }

    const firstPath = await syncNativeHostBinary(srcBin, env)
    expect(firstPath).toBeTruthy()
    const firstMtime = (await stat(firstPath!)).mtimeMs

    // Second sync with identical SHA-256 must not rewrite the binary.
    const secondPath = await syncNativeHostBinary(srcBin, env)
    expect(secondPath).toBe(firstPath)
    expect((await stat(secondPath!)).mtimeMs).toBe(firstMtime)

    const reg = await registerNativeMessagingHosts({ sourceBinaryPath: srcBin, env })
    expect(reg.error).toBeNull()
    expect(reg.registeredBrowsers).toEqual(['Google Chrome', 'Microsoft Edge'])

    const chromeManifest = JSON.parse(
      await readFile(
        join(chromeDir, 'NativeMessagingHosts', `${NATIVE_MESSAGING_HOST_NAME}.json`),
        'utf8',
      ),
    ) as { path: string; allowed_origins: string[] }
    expect(chromeManifest.path).toBe(firstPath)
    expect(chromeManifest.allowed_origins).toContain(
      `chrome-extension://${DEV_BROWSER_EXTENSION_ID}/`,
    )
  })

  // Huli: Kite registers its own host and never an installed Kettu's, whose registry keys,
  // manifests and connect file it would otherwise overwrite.
  it("registers only Kite's host, apart from Kettu's", async () => {
    expect(NATIVE_MESSAGING_HOST_NAME).not.toBe(KETTU_NATIVE_MESSAGING_HOST_NAME)
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const env: NativeHostEnv = {
        platform,
        home: '/home/u',
        localAppData: 'C:\\Users\\u\\AppData\\Local',
        xdgDataHome: null,
        xdgConfigHome: null,
      }
      expect(stableNativeHostDir(env)).not.toMatch(/[\\/]kettu[\\/]/i)
      for (const target of nativeMessagingTargets(env)) {
        expect(target.manifestPath.endsWith(`${NATIVE_MESSAGING_HOST_NAME}.json`)).toBe(true)
        expect(target.manifestPath).not.toContain(KETTU_NATIVE_MESSAGING_HOST_NAME)
        if (platform === 'win32') {
          expect(target.registryKey?.endsWith(`\\${NATIVE_MESSAGING_HOST_NAME}`)).toBe(true)
          expect(target.registryKey).not.toContain(KETTU_NATIVE_MESSAGING_HOST_NAME)
        }
      }
    }

    const manifest = JSON.parse(buildNativeMessagingManifest('/opt/host')) as {
      name: string
      allowed_origins: string[]
    }
    expect(manifest.name).toBe(NATIVE_MESSAGING_HOST_NAME)
    expect(manifest.allowed_origins).toEqual([`chrome-extension://${DEV_BROWSER_EXTENSION_ID}/`])

    const root = await mkdtemp(join(tmpdir(), 'kettu-nm-test-'))
    temps.push(root)
    const srcBin = join(root, 'kettu-browser-host')
    await writeFile(srcBin, '#!/bin/sh\n', { mode: 0o755 })
    const home = join(root, 'home')
    const chromeDir = join(home, '.config', 'google-chrome')
    await mkdir(chromeDir, { recursive: true })
    const env: NativeHostEnv = {
      platform: 'linux',
      home,
      localAppData: null,
      xdgDataHome: null,
      xdgConfigHome: null,
    }
    await registerNativeMessagingHosts({ sourceBinaryPath: srcBin, env })
    expect(await readdir(join(chromeDir, 'NativeMessagingHosts'))).toEqual([
      `${NATIVE_MESSAGING_HOST_NAME}.json`,
    ])
  })
})
