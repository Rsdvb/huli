import { EventEmitter } from 'node:events'
import type { FSWatcher } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FileList } from '@shared/files'
import type { Platform } from '@shared/platform'
import { KnownLists } from './known-lists'

type Tell = (event: string, name: string | null) => void

const LIST: FileList = { paths: ['a.ts'], folders: [], ignoredFolders: ['dist'], truncated: false }

function setup(platform: Platform = 'win32') {
  const open = new Map<string, { tell: Tell; watcher: EventEmitter }>()
  const lists = new KnownLists({
    platform,
    watch: (root, _options, tell) => {
      const watcher = Object.assign(new EventEmitter(), { close: () => open.delete(root) })
      open.set(root, { tell, watcher })
      return watcher as unknown as FSWatcher
    },
  })
  const same = async (root: string, digest = 'one') => {
    const answer = lists.unchanged(root, digest)
    await vi.advanceTimersByTimeAsync(100)
    return answer
  }
  return { open, lists, same }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('answers for a folder whose files are the same, and only for the list it knows', async () => {
  const { lists, same, open } = setup()
  expect(await same('C:\\p')).toBeNull()
  lists.begin('C:\\p')!.keep(LIST, 'one')
  expect(await same('C:\\p')).toEqual({ truncated: false })
  expect(await same('C:\\p', 'two')).toBeNull()
  // New content, git's own work and what the list leaves unread change nothing in it.
  const { tell } = open.get('C:\\p')!
  tell('change', 'a.ts')
  tell('rename', '.git\\objects\\ab')
  tell('rename', 'node_modules\\x\\index.js')
  tell('rename', 'dist\\out.js')
  expect(await same('C:\\p')).toEqual({ truncated: false })
})

it.each([
  ['rename', 'src\\new.ts'],
  ['rename', 'dist'],
  ['change', 'src\\.gitignore'],
  ['rename', '.git\\index'],
  ['change', '.git\\info\\exclude'],
  ['rename', null],
])('lists again after %s %s', async (event, name) => {
  const { lists, same, open } = setup()
  lists.begin('C:\\p')!.keep(LIST, 'one')
  open.get('C:\\p')!.tell(event, name)
  expect(await same('C:\\p')).toBeNull()
})

it('misses no change made during the listing or just before the question', async () => {
  const { lists, same, open } = setup()
  const mark = lists.begin('C:\\p')!
  open.get('C:\\p')!.tell('rename', 'b.ts')
  mark.keep(LIST, 'one')
  expect(await same('C:\\p')).toBeNull()

  lists.begin('C:\\p')!.keep(LIST, 'one')
  const answer = lists.unchanged('C:\\p', 'one')
  open.get('C:\\p')!.tell('rename', 'c.ts')
  await vi.advanceTimersByTimeAsync(100)
  expect(await answer).toBeNull()
})

it('lists again after a few minutes, and stops watching what nobody asks for', async () => {
  const { lists, same, open } = setup()
  lists.begin('C:\\p')!.keep(LIST, 'one')
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(await same('C:\\p')).toBeNull()
  expect(open.size).toBe(1)
  await vi.advanceTimersByTimeAsync(8 * 60_000)
  expect(open.size).toBe(0)
  for (let i = 0; i < 60; i++) lists.begin(`C:\\p${i}`)
  expect(open.size).toBe(48)
  lists.stop()
  expect(open.size).toBe(0)
})

it('does not answer for a folder it cannot watch', async () => {
  const { lists, same, open } = setup()
  expect(lists.begin('\\\\server\\share')).toBeNull()
  expect(setup('linux').lists.begin('/p')).toBeNull()
  lists.begin('C:\\p')!.keep(LIST, 'one')
  open.get('C:\\p')!.watcher.emit('error', new Error('gone'))
  expect(await same('C:\\p')).toBeNull()
  expect(open.size).toBe(0)
})
