// A project's files as the phone reads them with `files.list`: kept for a short while per folder,
// so the mention menu and the file browser share one read, and matched by name for a search.
// Huli: read again, the list names the hash of the one held, and a computer that still has the
// same list answers `unchanged` with no paths (an older one ignores it and sends the list).

import { useCallback, useEffect, useState } from 'react'
import type { DeviceFileContent, FileList } from '@shared/files'
import { editRequest, type TextFile } from './fileEdit'
import type { HostLink } from '@shared/remote/link'
import { call, errorText } from './git'

const KEEP_MS = 60_000

const kept = new WeakMap<HostLink, Map<string, { at: number; list: Promise<FileList> }>>()
/** The last list each folder read, with its hash, kept across a failed read. */
const held = new WeakMap<HostLink, Map<string, FileList>>()
const heldListeners = new Set<() => void>()

function notifyHeld(): void {
  for (const listener of heldListeners) listener()
}

/** Returns the already-cached file list for `folder` without issuing a `files.list` RPC. */
export function peekFiles(link: HostLink, folder: string | null): FileList | null {
  if (!folder) return null
  return held.get(link)?.get(folder) ?? null
}

/**
 * The folder's files, read again once the kept list is `maxAge` old (a minute by default) or
 * `fresh` asks.
 */
export function readFiles(
  link: HostLink,
  folder: string,
  fresh = false,
  maxAge = KEEP_MS,
): Promise<FileList> {
  let byFolder = kept.get(link)
  if (!byFolder) kept.set(link, (byFolder = new Map()))
  const known = byFolder.get(folder)
  if (known && !fresh && Date.now() - known.at < maxAge) return known.list
  let lists = held.get(link)
  if (!lists) held.set(link, (lists = new Map()))
  const before = lists.get(folder) ?? null
  const list = call(link, 'files.list', {
    projectPath: folder,
    known: before?.hash ?? null,
  }).then((answer) => {
    if (!('unchanged' in answer)) return answer
    if (before && answer.hash === before.hash) return before
    // Told unchanged of a list no longer held here: read it whole.
    return call(link, 'files.list', { projectPath: folder }) as Promise<FileList>
  })
  byFolder.set(folder, { at: Date.now(), list })
  list.then(
    (read) => {
      if (read.hash) lists.set(folder, read)
      else lists.delete(folder)
      notifyHeld()
    },
    () => byFolder.delete(folder),
  )
  return list
}

export interface ProjectFiles {
  list: FileList | null
  error: string | null
  reload(): void
}

export function useProjectFiles(
  link: HostLink,
  folder: string | null,
  enabled: boolean,
  /** How old a kept list may be: longer where only whether a file exists matters. */
  maxAge?: number,
): ProjectFiles {
  const [list, setList] = useState<FileList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!enabled || !folder) return
    let live = true
    setError(null)
    readFiles(link, folder, round > 0, maxAge).then(
      (next) => live && setList(next),
      (failed: unknown) => live && setError(errorText(failed, '没能读取项目的文件。')),
    )
    return () => {
      live = false
    }
  }, [link, folder, enabled, round, maxAge])

  const reload = useCallback(() => setRound((n) => n + 1), [])
  return { list: folder ? list : null, error, reload }
}

/**
 * Uses any file list already cached in memory for `folder` (populated on demand when the user opens
 * `@` mentions or the file browser) without auto-triggering a potentially multi-megabyte
 * `files.list` RPC on session open.
 */
export function useCachedProjectFiles(link: HostLink, folder: string | null): FileList | null {
  const [list, setList] = useState<FileList | null>(() => peekFiles(link, folder))
  useEffect(() => {
    const sync = () => setList(peekFiles(link, folder))
    sync()
    heldListeners.add(sync)
    return () => {
      heldListeners.delete(sync)
    }
  }, [link, folder])
  return folder ? list : null
}

// A list's paths in lower case, worked out once per list: a project lists up to 50,000 files, and
// each keystroke of a mention searched them all again.
const loweredKept = new WeakMap<readonly string[], string[]>()

function lowerOf(paths: readonly string[]): string[] {
  let known = loweredKept.get(paths)
  if (!known) {
    known = paths.map((path) => path.toLowerCase())
    loweredKept.set(paths, known)
  }
  return known
}

/**
 * The paths whose name or path holds the query, names that start with it first. `lowered`, the
 * paths in lower case in the same order, spares a long list lowering every path on each keystroke;
 * without it the list's own are worked out once and kept.
 */
export function matchFiles(
  paths: readonly string[],
  query: string,
  limit = 40,
  lowered?: readonly string[],
): string[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const all = lowered ?? lowerOf(paths)
  const scored: { path: string; score: number }[] = []
  for (const [at, path] of paths.entries()) {
    const lower = all[at] ?? path.toLowerCase()
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    const score = name.startsWith(needle)
      ? 0
      : name.includes(needle)
        ? 1
        : lower.includes(needle)
          ? 2
          : -1
    if (score >= 0) scored.push({ path, score })
  }
  return scored
    .sort(
      (a, b) => a.score - b.score || a.path.length - b.path.length || (a.path < b.path ? -1 : 1),
    )
    .slice(0, limit)
    .map((each) => each.path)
}

export interface FileSource {
  link: HostLink
  folder: string
  path: string
}

export function readProjectFile({ link, folder, path }: FileSource, signal?: AbortSignal) {
  return call(link, 'files.read', { projectPath: folder, path }, signal)
}

export async function saveProjectFile(
  source: FileSource,
  file: TextFile,
  text: string,
): Promise<TextFile> {
  const { link, folder, path } = source
  const params = editRequest(link.state, folder, path, file, text)
  if (!params) throw new Error('文件或连接状态已变化，无法保存。')
  const { version, size } = await call(link, 'files.write', params)
  return { ...file, text, version, size }
}

// Tie each read to the link and project that requested it. A late response
// from a previous computer or worktree must never become the edit base.
export function useProjectFile(link: HostLink, folder: string | null, path: string) {
  const [result, setResult] = useState<
    | (FileSource & {
        content?: DeviceFileContent
        error?: string
      })
    | null
  >(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!folder) return
    const controller = new AbortController()
    const source = { link, folder, path }
    readProjectFile(source, controller.signal).then(
      (content) => {
        if (!controller.signal.aborted) setResult({ ...source, content })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ ...source, error: errorText(error, '没能读取这个文件。') })
      },
    )
    return () => controller.abort()
  }, [link, folder, path, round])

  const current =
    result?.link === link && result.folder === folder && result.path === path ? result : null
  return {
    content: current?.content ?? null,
    error: current?.error,
    reload() {
      setResult(null)
      setRound((n) => n + 1)
    },
    accept(source: FileSource, content: DeviceFileContent) {
      setResult({ link: source.link, folder: source.folder, path: source.path, content })
    },
  }
}
