// Huli: answers `files.list` for a caller that names the list it holds, without listing again,
// while nothing on disk could have changed that list. A window with the focus again and a phone
// that reconnects ask for every folder of a session, and nearly every answer was `unchanged` after
// a second or more of git.
//
// Each folder listed lately gets one recursive watcher, where the system has a cheap one: Windows
// and macOS. A watcher may miss a change, as of a rule in the user's own ignore file, so a list
// counts for a few minutes only. Whatever is in doubt is listed again.

import type { FSWatcher } from 'node:fs'
import type { FileList } from '@shared/files'
import type { Platform } from '@shared/platform'
import { GIT_TIMEOUT_MS } from './git/exec'
import type { WatchFn } from './git/watch'
import { pathKey } from './paths'
import { watchUntilGone } from './watch-until-gone'

/** How long a list may answer for its folder without being read again. */
const KEEP_MS = 5 * 60_000
/** A folder nobody asked for in this long is watched no more. */
const IDLE_MS = 6 * 60_000
const FOLDER_LIMIT = 48
/** The system tells of a change a moment after it was made. */
const SETTLE_MS = 100

interface Folder {
  watcher: FSWatcher
  /** Counts what may have changed the list. */
  changes: number
  usedAt: number
  /** Ignored folders of the last list, which it leaves unread. */
  ignored: ReadonlySet<string>
  held: { digest: string; truncated: boolean; changes: number; at: number } | null
}

/** A listing about to be made; `keep` tells what it gave. */
export interface ListMark {
  keep(list: FileList, digest: string): void
}

export interface KnownListsOptions {
  platform: Platform
  watch?: WatchFn
}

export class KnownLists {
  private readonly folders = new Map<string, Folder>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly options: KnownListsOptions) {}

  /** What the list with this digest is worth now: null when `root` has to be listed. */
  async unchanged(root: string, digest: string): Promise<{ truncated: boolean } | null> {
    const key = this.key(root)
    const folder = this.folders.get(key)
    if (!folder) return null
    folder.usedAt = Date.now()
    const valid = (): boolean =>
      this.folders.get(key) === folder &&
      folder.held?.digest === digest &&
      folder.held.changes === folder.changes &&
      Date.now() - folder.held.at < KEEP_MS
    if (!valid()) return null
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
    return valid() && folder.held ? { truncated: folder.held.truncated } : null
  }

  /** Called before `root` is listed, so a change made meanwhile is not missed. */
  begin(root: string): ListMark | null {
    const folder = this.watched(root)
    if (!folder) return null
    const { changes } = folder
    const at = Date.now()
    return {
      keep: (list, digest) => {
        folder.ignored = new Set(list.ignoredFolders ?? [])
        // One that took so long may be without what git was to tell.
        const whole = folder.changes === changes && Date.now() - at < GIT_TIMEOUT_MS
        folder.held = whole ? { digest, truncated: list.truncated, changes, at } : null
      },
    }
  }

  stop(): void {
    for (const key of [...this.folders.keys()]) this.drop(key)
  }

  private key(root: string): string {
    return pathKey(root, this.options.platform)
  }

  private watched(root: string): Folder | null {
    const { platform } = this.options
    // A share does not reliably tell of what other computers change on it.
    if ((platform !== 'win32' && platform !== 'darwin') || root.startsWith('\\\\')) return null
    const key = this.key(root)
    const known = this.folders.get(key)
    if (known) {
      known.usedAt = Date.now()
      return known
    }
    let watcher: FSWatcher
    try {
      watcher = (this.options.watch ?? watchUntilGone)(
        root,
        { recursive: true, persistent: false },
        (event, name) => {
          if (matters(event, name?.toString() ?? null, folder.ignored)) folder.changes++
        },
      )
    } catch {
      return null
    }
    const folder: Folder = {
      watcher,
      changes: 0,
      usedAt: Date.now(),
      ignored: new Set(),
      held: null,
    }
    watcher.on('error', () => {
      if (this.folders.get(key) === folder) this.drop(key)
    })
    this.folders.set(key, folder)
    if (this.folders.size > FOLDER_LIMIT) {
      const oldest = [...this.folders].reduce((a, b) => (b[1].usedAt < a[1].usedAt ? b : a))
      this.drop(oldest[0])
    }
    if (this.timer === null) {
      this.timer = setInterval(() => this.sweep(), IDLE_MS / 6)
      this.timer.unref()
    }
    return folder
  }

  private sweep(): void {
    const before = Date.now() - IDLE_MS
    for (const [key, folder] of [...this.folders]) if (folder.usedAt < before) this.drop(key)
  }

  private drop(key: string): void {
    this.folders.get(key)?.watcher.close()
    this.folders.delete(key)
    if (this.folders.size > 0 || this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
  }
}

/** Whether what the system told of may change which files a list names. */
function matters(event: string, name: string | null, ignored: ReadonlySet<string>): boolean {
  // Too many changes at once to name them.
  if (name === null) return true
  const segments = name.split(/[\\/]/).filter((s) => s !== '' && s !== '.')
  const last = segments.at(-1)
  if (last === undefined) return true
  const git = segments.indexOf('.git')
  // Of git's own files, those that say what is tracked and ignored.
  if (git >= 0 && git < segments.length - 1) return last === 'index' || last === 'exclude'
  // New content is no new file, but for the rules on what to ignore.
  if (event === 'change' && last !== '.gitignore') return false
  let folder = ''
  for (const segment of segments.slice(0, -1)) {
    if (segment === 'node_modules') return false
    folder = folder === '' ? segment : `${folder}/${segment}`
    if (ignored.has(folder)) return false
  }
  return true
}
