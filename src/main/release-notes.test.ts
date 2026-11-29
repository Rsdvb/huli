import { generateKeyPairSync } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type SettingsFile } from '@shared/settings'
import { normalizeReleaseVersion, releaseUrl } from '@shared/updates'
import type { AppStateStore } from './app-state'
import { ReleaseNotesCache, RELEASE_NOTES_CACHE_FILE } from './release-notes-cache'

class FakeAutoUpdater extends EventEmitter {
  logger: unknown = null
  allowPrerelease = false
  allowDowngrade = false
  autoDownload = true
  autoInstallOnAppQuit = true
  disableDifferentialDownload = false
  disableWebInstaller = false
  netSession = { setProxy: vi.fn(async () => {}) }
  setFeedURL = vi.fn()
  checkForUpdates = vi.fn(async () => ({
    isUpdateAvailable: false,
    updateInfo: { version: '0.1.34', files: [] },
  }))
  downloadUpdate = vi.fn(async () => [])
  quitAndInstall = vi.fn()
}

const mockState = vi.hoisted(() => ({
  autoUpdater: null as FakeAutoUpdater | null,
  releaseKeys: [] as string[],
  userDataDir: '/tmp/kettu-test',
}))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  return {
    app: {
      isPackaged: true,
      getVersion: () => '0.1.34',
      getPath: () => mockState.userDataDir,
      quit: vi.fn(),
      commandLine: {
        hasSwitch: () => false,
        getSwitchValue: () => '',
      },
    },
    autoUpdater: new Emitter(),
    shell: {
      openPath: vi.fn(async () => ''),
    },
  }
})

vi.mock('./auto-updater', () => ({
  loadAutoUpdater: async () => ({
    autoUpdater: mockState.autoUpdater!,
    CancellationToken: class {},
    Provider: class {},
  }),
}))

vi.mock('./update-provider', () => ({
  sourcesProvider: () => class {},
}))

vi.mock('./update-http', () => ({
  guardUpdaterHttpExecutor: vi.fn(),
}))

vi.mock('./events', () => ({
  broadcast: vi.fn(),
}))

vi.mock('./update-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./update-sources')>()
  return {
    ...actual,
    verifyUpdateFile: (name: string, file: Uint8Array, signature: Uint8Array) =>
      actual.verifyUpdateFile(name, file, signature, mockState.releaseKeys),
  }
})

vi.stubEnv('MAIN_VITE_UPDATE_MODE', 'install')
vi.stubEnv('APPIMAGE', '/tmp/Kettu.AppImage')

const releaseKeyPair = generateKeyPairSync('ed25519')
mockState.releaseKeys.push(
  Buffer.from(releaseKeyPair.publicKey.export({ format: 'jwk' }).x!, 'base64url').toString(
    'base64',
  ),
)

const { Updater } = await import('./updater')

const GITHUB_ONLY_SETTINGS: SettingsFile = {
  ...DEFAULT_SETTINGS,
  updates: { ...DEFAULT_SETTINGS.updates, source: 'github' },
}

function makeAppState(): AppStateStore {
  return {
    get: () => ({
      lastRunVersion: '0.1.34',
      dismissedUpdate: null,
      updateAfterMove: null,
      updateSources: null,
      notifiedUpdate: null,
      askedClients: [],
    }),
    update: vi.fn(),
  } as unknown as AppStateStore
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  })
}

let tempDirs: string[] = []
let updatersToFlush: InstanceType<typeof Updater>[] = []

async function makeTempCachePath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'kettu-release-notes-'))
  tempDirs.push(dir)
  mockState.userDataDir = dir
  return join(dir, RELEASE_NOTES_CACHE_FILE)
}

function createUpdater(options: {
  fetchReleaseNotes?: (url: string, init: RequestInit) => Promise<Response>
  cachePath: string
  settings?: SettingsFile
  platform?: 'darwin' | 'win32' | 'linux'
  arch?: string
  now?: () => number
}) {
  const updater = new Updater({
    appState: makeAppState(),
    settings: () => options.settings ?? DEFAULT_SETTINGS,
    requestRestart: () => true,
    waitableSessions: async () => 0,
    requestMove: vi.fn(),
    fetchReleaseNotes: options.fetchReleaseNotes,
    releaseNotesCachePath: options.cachePath,
    platform: options.platform ?? 'darwin',
    arch: options.arch ?? 'arm64',
    now: options.now,
  })
  updatersToFlush.push(updater)
  return updater
}

afterEach(async () => {
  await Promise.all(updatersToFlush.map((u) => u.flush().catch(() => undefined)))
  updatersToFlush = []
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  tempDirs = []
})

describe('normalizeReleaseVersion', () => {
  it('accepts clean semver versions with or without leading v', () => {
    expect(normalizeReleaseVersion('0.1.35')).toBe('0.1.35')
    expect(normalizeReleaseVersion('v0.1.35')).toBe('0.1.35')
    expect(normalizeReleaseVersion('  V1.2.3-beta.1  ')).toBe('1.2.3-beta.1')
  })

  it.each([
    '',
    '   ',
    null,
    undefined,
    123,
    '../0.1.35',
    '0.1.35/../../secret',
    '0.1.35?foo=1',
    '0.1.35#frag',
    '0.1.35..1',
    'latest',
    '0.1',
    '0.1.35\n',
    `0.1.${'1'.repeat(70)}`,
  ])('rejects invalid version input %j', (bad) => {
    expect(normalizeReleaseVersion(bad)).toBeNull()
  })
})

describe('ReleaseNotesCache', () => {
  it('bounds persisted entries to the configured LRU limit and survives reload', async () => {
    const cachePath = await makeTempCachePath()
    let clock = 1_700_000_000_000
    const writer = new ReleaseNotesCache(cachePath, { limit: 20, now: () => clock++ })

    for (let i = 1; i <= 25; i++) {
      await writer.set({
        version: `0.1.${i}`,
        publishedAt: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`,
        body: `Release notes for 0.1.${i}`,
        htmlUrl: releaseUrl(`0.1.${i}`),
        etag: `"etag-${i}"`,
        source: 'github',
      })
    }
    await writer.flush()

    const reader = new ReleaseNotesCache(cachePath, { limit: 20 })
    expect(await reader.get('0.1.1')).toBeUndefined()
    expect(await reader.get('0.1.5')).toBeUndefined()
    expect(await reader.get('0.1.6')).toMatchObject({
      version: '0.1.6',
      body: 'Release notes for 0.1.6',
      etag: '"etag-6"',
    })
    expect(await reader.get('0.1.25')).toMatchObject({
      version: '0.1.25',
      body: 'Release notes for 0.1.25',
      etag: '"etag-25"',
    })

    const raw = JSON.parse(await readFile(cachePath, 'utf8')) as {
      version: number
      entries: { version: string }[]
    }
    expect(raw.version).toBe(1)
    expect(raw.entries).toHaveLength(20)
  })

  it('tolerates corrupt cache files and skips malformed entries while keeping valid ones', async () => {
    const cachePath = await makeTempCachePath()
    await writeFile(cachePath, '{not valid json', 'utf8')

    const broken = new ReleaseNotesCache(cachePath)
    expect(await broken.get('0.1.37')).toBeUndefined()

    await broken.set({
      version: '0.1.37',
      publishedAt: '2026-11-29T00:00:00Z',
      body: 'Recovered entry',
      htmlUrl: releaseUrl('0.1.37'),
      etag: null,
      source: 'manifest',
    })
    await broken.flush()

    const recovered = new ReleaseNotesCache(cachePath)
    expect(await recovered.get('0.1.37')).toMatchObject({
      version: '0.1.37',
      body: 'Recovered entry',
    })

    // Mixed valid and invalid entries in the JSON array.
    await writeFile(
      cachePath,
      JSON.stringify({
        version: 1,
        entries: [
          { version: '../bad', body: 'bad' },
          { version: '0.1.38', body: 123 },
          {
            version: '0.1.39',
            publishedAt: '2026-11-29T01:00:00Z',
            body: 'Valid body',
            htmlUrl: 'https://evil.example/releases/v0.1.39',
            etag: 'W/"ok"\r\nX-Injected: 1',
            source: 'github',
            updatedAt: 1000,
          },
        ],
      }),
      'utf8',
    )

    const partial = new ReleaseNotesCache(cachePath)
    const entry = await partial.get('0.1.39')
    expect(entry).toMatchObject({
      version: '0.1.39',
      body: 'Valid body',
      htmlUrl: releaseUrl('0.1.39'),
      etag: null,
    })
  })

  it('does not overwrite in-session writes when an initial disk load finishes afterwards', async () => {
    const cachePath = await makeTempCachePath()
    await writeFile(
      cachePath,
      JSON.stringify({
        version: 1,
        entries: [
          {
            version: '0.1.36',
            publishedAt: '2026-11-28T00:00:00Z',
            body: 'Old 0.1.36 body',
            htmlUrl: releaseUrl('0.1.36'),
            etag: '"etag-36"',
            source: 'github',
            updatedAt: 100,
          },
          {
            version: '0.1.37',
            publishedAt: '2026-11-29T00:00:00Z',
            body: 'Disk 0.1.37 body',
            htmlUrl: releaseUrl('0.1.37'),
            etag: null,
            source: 'manifest',
            updatedAt: 200,
          },
        ],
      }),
      'utf8',
    )

    const cache = new ReleaseNotesCache(cachePath)
    // Write before calling load().
    await cache.set({
      version: '0.1.37',
      publishedAt: null,
      body: 'Newer 0.1.37 body',
      htmlUrl: releaseUrl('0.1.37'),
      etag: null,
      source: 'manifest',
    })
    await cache.flush()

    const reloaded = new ReleaseNotesCache(cachePath)
    expect(await reloaded.get('0.1.36')).toMatchObject({ body: 'Old 0.1.36 body' })
    expect(await reloaded.get('0.1.37')).toMatchObject({
      body: 'Newer 0.1.37 body',
      publishedAt: '2026-11-29T00:00:00Z',
    })
  })
})

describe('Updater.releaseNotes', () => {
  beforeEach(() => {
    mockState.autoUpdater = new FakeAutoUpdater()
  })

  it('rejects invalid versions before issuing any network request', async () => {
    const cachePath = await makeTempCachePath()
    const fetcher = vi.fn(async () => jsonResponse({}))
    const updater = createUpdater({ fetchReleaseNotes: fetcher, cachePath })

    await expect(updater.releaseNotes('../etc/passwd')).rejects.toThrow()
    await expect(updater.releaseNotes('0.1.35?token=abc')).rejects.toThrow()
    await expect(updater.releaseNotes('')).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('skips HTML-fragment updater releaseNotes and fetches clean Markdown from GitHub Releases API', async () => {
    const cachePath = await makeTempCachePath()
    const fetcher = vi.fn(async () =>
      jsonResponse({
        tag_name: 'v0.1.35',
        published_at: '2026-11-28T12:00:00Z',
        html_url: releaseUrl('0.1.35'),
        body: '### Highlights\n\n- **Modal notes**: Clean Markdown (#3062)',
      }),
    )
    const updater = createUpdater({
      fetchReleaseNotes: fetcher,
      cachePath,
      settings: GITHUB_ONLY_SETTINGS,
    })

    await updater.check()
    mockState.autoUpdater!.emit('update-downloaded', {
      version: '0.1.35',
      releaseNotes: '<h2>What changed</h2><ul><li>HTML snippet</li></ul>',
    })

    const notes = await updater.releaseNotes('0.1.35')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(notes.body).toBe('### Highlights\n\n- **Modal notes**: Clean Markdown (#3062)')
    expect(notes.publishedAt).toBe('2026-11-28T12:00:00Z')
  })
})
