import { expect, test } from 'vitest'
import type { SessionSummary } from './agent-host'
import { defaultSessionFolder, sessionFolders } from './new-session-folders'

const project = (path: string) => ({ path, name: path, missing: false, lastOpenedAt: 999 })
const activity = (projectPath: string, updatedAt: number, visitor = false) => ({
  projectPath,
  updatedAt,
  parentId: null,
  scratch: false,
  archivedAt: null,
  ...(visitor ? { guest: { name: 'guest' } as SessionSummary['guest'] } : {}),
})

test('guest-only folders require manual selection, including Windows aliases', () => {
  const rows = sessionFolders(
    [project('D:/Guest'), project('D:/mine')],
    [activity('d:\\GUEST\\', 88, true), activity('D:/mine', 1), activity('D:/other', 99, true)],
    true,
  )
  expect(defaultSessionFolder(rows, ['D:/Guest'])).toBe('D:/mine')
  expect(rows.map((r) => r.path)).toEqual(['D:/mine', 'D:/Guest'])
  expect(defaultSessionFolder(rows.slice(1), [])).toBeNull()
})

test('a shared folder is ranked only by owner activity and explicit owner choice takes priority', () => {
  const rows = sessionFolders(
    [project('/shared')],
    [activity('/shared', 1), activity('/mine', 2), activity('/shared', 5, true)],
    true,
  )
  expect(defaultSessionFolder(rows, [])).toBe('/mine')
  expect(defaultSessionFolder(rows, ['/shared', '/mine'])).toBe('/shared')
  expect(rows[1]).toMatchObject({ count: 1, at: 1, guestOnly: false })
})

test('archived, missing, scratch and child folders cannot reappear through recent sessions', () => {
  const rows = sessionFolders(
    [
      { ...project('/old'), archivedAt: 1 },
      { ...project('/gone'), missing: true },
    ],
    [
      activity('/old', 4),
      activity('/gone', 7),
      { ...activity('/tmp', 5), scratch: true },
      { ...activity('/child', 3), parentId: 'a' },
    ],
    true,
  )
  expect(rows).toEqual([])
})

test('a guest using an additional folder cannot promote the project root', () => {
  const guest = { ...activity('/other/source', 99, true), projectOwner: '/other' }
  const registered = [project('/other')]
  expect(defaultSessionFolder(sessionFolders(registered, [guest]), [])).toBeNull()
  const owner = { ...activity('/other/code', 5), projectOwner: '/other' }
  expect(defaultSessionFolder(sessionFolders(registered, [guest, owner]), [])).toBe('/other')
})
test('identical local and remote folder names have different ownership', () => {
  const remote = 'kettu-host:' + 'd'.repeat(32) + ':D:/shared'
  const rows = sessionFolders(
    [project(remote), project('D:/shared')],
    [activity(remote, 99, true), activity('D:/shared', 2)],
  )
  expect(defaultSessionFolder(rows, [remote])).toBe('D:/shared')
})
