import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { dataDestination, scheduleDataMove, startDataLocation } from './data-location'

async function fixture() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'kite-home-')))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const base = join(dir, 'Huli'),
    parent = join(dir, 'New Location')
  await mkdir(parent)
  await mkdir(join(base, 'attachments'), { recursive: true })
  await writeFile(join(base, 'attachments', 'a'), 'present')
  await writeFile(join(base, 'threads.db'), 'original')
  await mkdir(join(base, 'Cache'))
  return { dir, base, parent }
}
it('moves only after a cold start, keeps the original and supports a second change', async () => {
  const { dir, base, parent } = await fixture()
  expect(startDataLocation(base).path).toBe(base)
  const path = dataDestination(base, parent)
  scheduleDataMove(base, base, parent)
  await writeFile(join(base, 'threads.db'), 'flushed')
  expect(startDataLocation(base)).toEqual({ path, failed: false })
  expect(await readFile(join(path, 'attachments', 'a'), 'utf8')).toBe('present')
  for (const home of [base, path])
    expect(await readFile(join(home, 'threads.db'), 'utf8')).toBe('flushed')
  expect(startDataLocation(base).path).toBe(path)
  await writeFile(join(path, 'threads.db'), 'next')
  scheduleDataMove(base, path, dir)
  expect(startDataLocation(base).path).toBe(join(dir, 'KiteData'))
  expect(await readFile(join(dir, 'KiteData', 'threads.db'), 'utf8')).toBe('next')
  await rename(join(dir, 'KiteData'), join(dir, 'detached'))
  expect(() => startDataLocation(base)).toThrow()
})
it('rejects nested, occupied and linked paths and does not silently merge data', async () => {
  const { base, parent } = await fixture()
  expect(() => scheduleDataMove(base, base, base)).toThrow()
  scheduleDataMove(base, base, parent)
  await mkdir(join(parent, 'KiteData'))
  expect(startDataLocation(base)).toEqual({ path: base, failed: true })
  expect(() => scheduleDataMove(base, base, parent)).toThrow()
  await rename(join(parent, 'KiteData'), join(parent, 'other'))
  await symlink(parent, join(base, 'unexpected'), 'junction')
  scheduleDataMove(base, base, parent)
  expect(startDataLocation(base)).toEqual({ path: base, failed: true })
  expect(startDataLocation(base)).toEqual({ path: base, failed: false })
})
