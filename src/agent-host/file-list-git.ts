import type { ExecResult } from './git/exec'

/**
 * Huli: what git is asked for a project's untracked files. A repository whose .gitignore lacks its
 * dependencies, or lost them, has git walk every file of node_modules, which takes longer than a
 * listing may; git then names the folder once, as ignored. Tracked files in it are listed all the
 * same.
 */
export const GIT_OTHERS: readonly string[] = [
  'ls-files',
  '-z',
  '--others',
  '--exclude-standard',
  '--exclude=node_modules/',
]

/**
 * Huli: the tracked files gone from disk. `git ls-files --deleted` looks at one file after another,
 * which took over a second for 9000 on Windows; `diff-files` looks at many at once.
 */
const GIT_DELETED: readonly string[] = [
  'diff-files',
  '-z',
  '--name-only',
  '--no-renames',
  '--diff-filter=D',
  '--ignore-submodules=dirty',
]

/** Reads what `git ls-files -z --deleted` gives, for a repository with the `--stage` list `staged`. */
export async function readDeleted(
  git: (args: string[]) => Promise<ExecResult>,
  staged: Promise<ExecResult>,
): Promise<ExecResult> {
  const [deleted, index] = await Promise.all([git([...GIT_DELETED]), staged])
  if (index.failure !== null || index.code !== 0) return deleted
  // A file in conflict is unmerged to diff-files, on disk or not.
  const conflict = /(?:^|\0)\d+ [0-9a-f]+ [1-3]\t/.test(index.stdout)
  return conflict || deleted.failure !== null || deleted.code !== 0
    ? git(['ls-files', '-z', '--deleted'])
    : deleted
}

/**
 * Huli: `read` of each of `items`, asked for in order, with up to `width` running ahead of the one
 * asked for. `skip` leaves out one that will not be asked for.
 */
export function readAhead<T, R>(
  items: readonly T[],
  width: number,
  read: (item: T) => Promise<R>,
  skip: (item: T) => boolean,
): (index: number) => Promise<R> {
  const running = new Map<number, Promise<R>>()
  let next = 0
  return (index) => {
    for (; next < items.length && next < index + width; next++) {
      if (next >= index && !skip(items[next]!)) running.set(next, read(items[next]!))
    }
    const found = running.get(index) ?? read(items[index]!)
    running.delete(index)
    return found
  }
}
