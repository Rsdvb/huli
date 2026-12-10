// Huli: Kite's own case of the Native Messaging host, kept when Kettu trimmed
// native-messaging.test.ts: Kite registers its own host and never an installed Kettu's.

import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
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
  stableNativeHostDir,
  type NativeHostEnv,
} from './native-messaging'

describe('Native Messaging host registration', () => {
  const temps: string[] = []

  afterEach(async () => {
    while (temps.length > 0) {
      await rm(temps.pop()!, { recursive: true, force: true })
    }
  })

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
