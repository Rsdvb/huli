import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { dockRequest, fitDock } from './dock-policy'
import { legacyAccess } from './legacy'
import { createProfile } from './profile'

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'kite-environment-'))
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'Kite-Isolation')
  await mkdir(root)
  const api = legacyAccess(root, home)
  const config = join(api.base, 'config.json')
  return { api, root, config }
}

it('accepts a scoped view and clips scaled coordinates inside the host', () => {
  const rect = { x: 10, y: 50, width: 800, height: 500 }
  const req = { action: 'layout', key: '1'.repeat(32), id: '123456789a', rect }
  expect(dockRequest(req)).toEqual(req)
  expect(dockRequest({ ...req, rect: null })?.rect).toBeNull()
  expect(fitDock(rect, 800, 600, 1.25)).toEqual({ x: 13, y: 63, width: 787, height: 537 })
  expect(fitDock({ ...rect, y: 0 }, 800, 600, 1)).toBeNull()
  expect(fitDock({ ...rect, width: 8 }, 800, 600, 1)).toBeNull()
  expect(fitDock(null, 800, 600, 1)).toBeNull()
  for (const item of [
    { id: '../x' },
    { key: '123' },
    { key: undefined },
    { rect: { ...rect, x: -1 } },
    { rect: { ...rect, width: Infinity } },
    { rect: [] },
  ])
    expect(() => dockRequest({ ...req, ...item })).toThrow()
})
it('only connects offline environments after consent and never copies or deletes original files', async () => {
  const { api, config, root } = await fixture()
  await expect(api.link()).rejects.toThrow('legacyMissing')
  await mkdir(api.base)
  await writeFile(config, '{}')
  const id = await createProfile(api.base, 'Work')
  const marker = join(api.base, 'clones', id, 'control.json')
  await writeFile(marker, '{}')
  await expect(api.link()).rejects.toThrow('legacyBusy')
  await rm(marker)
  await expect(api.ids()).resolves.toEqual([])
  await expect(api.profile('legacy')).rejects.toThrow()
  await api.link()
  await expect(api.ids()).resolves.toEqual(['legacy', 'legacy-' + id])
  await expect(api.profile('legacy')).resolves.toMatchObject({ shared: true, config })
  await expect(api.profile('legacy-' + id)).resolves.toMatchObject({ name: 'Work', shared: false })
  await expect(api.profile('legacy-../bad')).rejects.toThrow()
  expect(await readFile(join(root, 'legacy-link.json'), 'utf8')).not.toContain(api.base)
  await api.unlink()
  await expect(api.ids()).resolves.toEqual([])
  expect(await readFile(config, 'utf8')).toBe('{}')
})

it('rejects a switched root or a mismatched receipt after linking', async () => {
  const { api, config } = await fixture()
  await mkdir(api.base)
  await writeFile(config, '{}')
  await api.link()
  await rename(api.base, api.base + '-old')
  await mkdir(api.base)
  await writeFile(config, '{}')
  await expect(api.profile('legacy')).rejects.toThrow('invalid')
  await api.unlink()
  await expect(api.ids()).resolves.toEqual([])
})
