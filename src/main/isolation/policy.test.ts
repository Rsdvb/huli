import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { parseNative, isDocument, fileOperation, Selections, localPath } from './policy'

it('only admits the loopback workbench itself, not a file or a sibling service', () => {
  const base = 'http://localhost:12345'
  expect(isDocument(base + '/?launch=00#secret', base)).toBe(true)
  for (const url of [
    base + '/api/download',
    base + '/plugin',
    'http://localhost:12346/',
    'file:///',
    'http://u@localhost:12345/',
    'ws://localhost:12345/',
    'data:text/plain,hello',
  ])
    expect(isDocument(url, base)).toBe(false)
})
it('rejects arbitrary native verbs, malformed envelopes, connection fields and file operations', () => {
  const id = '01234567-0123-0123-0123-0123456789ab'
  for (const message of [
    { action: 'openExternal' },
    { action: 'run' },
    { action: 'chooseFolder', connection_id: '-x' },
    { action: 'uploadHostFiles', selection: {} },
    null,
    [],
  ])
    expect(() => parseNative(message)).toThrow()
  const request = {
    action: 'uploadHostFiles',
    connection_id: 'a'.repeat(64),
    target: 'browser',
    id,
  }
  expect(fileOperation(parseNative(request))).toEqual(['browser', id])
  for (const data of [
    { target: 'cmd' },
    { id: '../../x' },
    { target: 'terminal' },
    { action: 'browserDownloadAction', operation: 'run' },
  ])
    expect(() => fileOperation(parseNative({ ...request, ...data }))).toThrow()
  expect(
    fileOperation(parseNative({ ...request, target: 'terminal', id: 'a'.repeat(16) })),
  ).toEqual(['terminal', 'a'.repeat(16)])
  for (const path of [
    '\\\\host\\share\\x',
    'a.txt',
    '\\\\?\\C:\\x',
    'C:\\foo:alternate',
    'C:\\foo\rbar',
  ])
    expect(() => localPath(path)).toThrow()
})
it('binds selected files to one window, one connection and one unchanged file until consumed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kite-file-ticket-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'project.txt')
  await writeFile(path, 'test')
  const a = new Selections()
  const b = new Selections()
  const once = await a.remember([path], 'a')
  expect(Object.keys(once).sort()).toEqual(['count', 'fileSelection'])
  await expect(b.take(once.fileSelection, 'a')).rejects.toThrow()
  await expect(a.take(once.fileSelection, 'a')).resolves.toEqual([path])
  await expect(a.take(once.fileSelection, 'a')).rejects.toThrow()
  const wrong = await a.remember([path], 'a')
  await expect(a.take(wrong.fileSelection, 'b')).rejects.toThrow()
  const stale = await a.remember([path], 'a')
  await writeFile(path, 'another file')
  await expect(a.take(stale.fileSelection, 'a')).rejects.toThrow()
  const quit = await a.remember([path], 'a')
  a.clear()
  await expect(a.take(quit.fileSelection, 'a')).rejects.toThrow()
  await expect(a.remember([dir], 'a')).rejects.toThrow()
})
