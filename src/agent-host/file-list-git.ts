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
