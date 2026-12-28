import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readAhead, readDeleted } from './file-list-git'
import type { ExecResult } from './git/exec'

it('names the files gone from disk as git ls-files --deleted does, in a conflict too', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kite-deleted-'))
  t.onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const asked: string[] = []
  const git = (args: string[]) =>
    new Promise<ExecResult>((resolve) => {
      asked.push(args[0]!)
      const own = [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        '-c',
        'core.quotepath=off',
      ]
      execFile('git', [...own, ...args], { cwd: root }, (error, stdout, stderr) =>
        resolve({ failure: null, code: error ? 1 : 0, stdout, stderr } as ExecResult),
      )
    })
  const both = async () => {
    const plain = await git(['ls-files', '-z', '--deleted'])
    asked.length = 0
    const read = await readDeleted(git, git(['ls-files', '-z', '--stage']))
    expect(read.stdout).toBe(plain.stdout)
    return read.stdout.split('\0').filter(Boolean)
  }
  await git(['init', '-b', 'main'])
  await mkdir(join(root, 'dir'))
  for (const name of ['kept', 'changed', 'gone', 'dir/名 字', 'fought'])
    await writeFile(join(root, name), 'one\n')
  await git(['add', '.'])
  await git(['commit', '-m', 'one'])
  expect(await both()).toEqual([])
  await writeFile(join(root, 'changed'), 'two\n')
  await rm(join(root, 'gone'))
  await rm(join(root, 'dir/名 字'))
  expect(await both()).toEqual(['dir/名 字', 'gone'])
  expect(asked).toEqual(['ls-files', 'diff-files'])

  await git(['reset', '--hard'])
  await git(['checkout', '-b', 'other'])
  await writeFile(join(root, 'fought'), 'other\n')
  await git(['commit', '-am', 'other'])
  await git(['checkout', 'main'])
  await writeFile(join(root, 'fought'), 'main\n')
  await git(['commit', '-am', 'main'])
  await git(['merge', 'other'])
  await rm(join(root, 'fought'))
  expect(new Set(await both())).toEqual(new Set(['fought']))
})

it('reads ahead in order, no more than its width, and leaves out what is skipped', async () => {
  const started: number[] = []
  const skipped = new Set([3])
  const read = readAhead(
    [0, 1, 2, 3, 4, 5],
    3,
    async (n) => {
      started.push(n)
      return n * 10
    },
    (n) => skipped.has(n),
  )
  expect(await read(0)).toBe(0)
  expect(started).toEqual([0, 1, 2])
  expect(await read(1)).toBe(10)
  expect(started).toEqual([0, 1, 2])
  skipped.add(5)
  expect(await read(4)).toBe(40)
  expect(started).toEqual([0, 1, 2, 4])
})
