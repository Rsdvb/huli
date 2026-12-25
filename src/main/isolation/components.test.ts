import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect, onTestFinished } from 'vitest'
import { parseRequest } from './profile'
import { componentName, installComponents } from './components'

it('only enables an explicit source and requires consent to disable', () => {
  for (const source of ['enable', 'download', 'file', 'disable']) {
    const action = { action: 'activation', source, confirmed: true }
    expect(parseRequest({ ...action, executable: 'user-input', url: 'ignored' })).toEqual(action)
    expect(() => parseRequest({ ...action, confirmed: false })).toThrow()
  }
  for (const source of ['http://example.org', 'local.exe', null, 0, {}, '']) {
    expect(() => parseRequest({ action: 'activation', source, confirmed: true })).toThrow()
  }
})

it('installs only runtime files and rejects paths that escape or name Windows devices', () => {
  expect(componentName('Cage-Direct/LICENSE.txt')).toBe('LICENSE.txt')
  expect(componentName('Cage-Direct/resources/runtime/qemu/share/file')).toBe(
    'runtime/qemu/share/file',
  )
  for (const path of [
    'Cage-Direct/Cage.exe',
    'Cage-Direct/resources/desktop.exe',
    'other/resources/cage.exe',
    'Cage-Direct/resources/config.json',
  ])
    expect(componentName(path)).toBeUndefined()
  for (const path of ['../a', 'b/../x', 'bad:stream', 'nul.exe', 'a//b', 'file.', 'a/.. /b'])
    expect(() => componentName('Cage-Direct/resources/runtime/qemu/' + path)).toThrow()
})

it('a bad archive never replaces the working runtime or leaves extracted executables', async () => {
  const root = await mkdtemp(join(tmpdir(), 'kite-components-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'user-data'), 'kept')
  await expect(
    installComponents(
      root,
      'helper',
      (file) => writeFile(file, 'bad archive'),
      () => {},
    ),
  ).rejects.toThrow()
  expect(await readdir(root)).toEqual(['user-data'])
})
