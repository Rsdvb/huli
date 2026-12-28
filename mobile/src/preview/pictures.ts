// The pictures of a session's folder that its replies show: read into the preview cache as their
// reply comes into view, two at a time, and shown from there. A picture kept from before shows at
// once while the computer is asked whether it changed; one too large to fetch unasked waits for a
// tap.

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { formatBytes } from '../attachments'
import { call, sessionFolder } from '../git'
import { getHost } from '../host'
import { kept, keyOf, opened, sweep, type Kept } from './cache'
import { downloadCopy } from './download'
import type { PreviewTarget } from './preview'

export type PictureState =
  | { kind: 'loading' }
  /** `version` changes with the file, whose copy keeps its address. */
  | { kind: 'shown'; uri: string; version: string }
  | { kind: 'large'; text: string }
  | { kind: 'failed'; text: string }

/** A picture past this comes only when asked for. */
const UNASKED_BYTES = 8 * 1024 * 1024
/** Downloads at once, so pictures do not hold up the conversation's own reads. */
const AT_ONCE = 2
/** How long a picture is taken to be as it was read. */
const FRESH_MS = 60_000
/** How long a failure stands before a picture that comes into view is tried again. */
const RETRY_MS = 10_000
const KEPT = 300

interface Entry {
  state: PictureState
  /** When it was last asked for, by whether it changed since or whole. */
  at: number
  busy: boolean
}

const LOADING: PictureState = { kind: 'loading' }
const entries = new Map<string, Entry>()
const listeners = new Map<string, Set<() => void>>()
const waiting: (() => void)[] = []
let running = 0

const idOf = (target: PreviewTarget) => `${target.sessionId}\n${target.path}`

function set(id: string, entry: Entry, state: PictureState): void {
  entry.state = state
  for (const listener of listeners.get(id) ?? []) listener()
}

async function turn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  else running++
  try {
    return await run()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

const shown = (copy: Kept): PictureState => ({
  kind: 'shown',
  uri: copy.file.uri,
  version: `${copy.size}-${copy.mtimeMs}`,
})

/** Reads the picture, unless it was read just now; `whole` whatever its size. */
function load(target: PreviewTarget, whole = false): void {
  const id = idOf(target)
  let entry = entries.get(id)
  if (!entry) {
    entry = { state: LOADING, at: 0, busy: false }
    entries.set(id, entry)
    if (entries.size > KEPT) entries.delete(entries.keys().next().value!)
  }
  const age = Date.now() - entry.at
  const rest = entry.state.kind === 'failed' ? RETRY_MS : FRESH_MS
  if (entry.busy || (!whole && age < rest)) return
  entry.busy = true
  entry.at = Date.now()
  const reading = entry
  if (reading.state.kind !== 'shown') set(id, reading, LOADING)
  turn(() => read(target, whole, (state) => set(id, reading, state)))
    .catch((error: unknown) => {
      if (reading.state.kind === 'shown') return
      const missing = (error as { code?: unknown } | null)?.code === 'not_found'
      set(id, reading, {
        kind: 'failed',
        text: missing ? '电脑上找不到这张图片了' : '没能取到这张图片，点按重试',
      })
    })
    .finally(() => {
      reading.busy = false
    })
}

async function read(
  target: PreviewTarget,
  whole: boolean,
  show: (state: PictureState) => void,
): Promise<void> {
  const host = getHost()
  const summary = host.sessions.get(target.sessionId)
  const link = host.ready?.link
  if (!summary) return show({ kind: 'failed', text: '找不到这个会话' })
  const folder = sessionFolder(summary)
  const key = await keyOf(host.ready?.host.id ?? '', folder, target.path)
  const before = kept(key)
  if (before) {
    show(shown(before))
    opened(before)
  }
  if (!link || host.state.kind !== 'connected') {
    if (!before) show({ kind: 'failed', text: '电脑没有连上，连上后点按重试' })
    return
  }
  const stamp = await call(link, 'files.readBytes', {
    projectPath: folder,
    path: target.path,
    offset: 0,
    length: 0,
  })
  if (before && stamp.kind === 'part') {
    if (stamp.size === before.size && stamp.mtimeMs === before.mtimeMs) return
  }
  if (stamp.kind === 'too-large') {
    return show({ kind: 'failed', text: `图片有 ${formatBytes(stamp.size)}，请在电脑上查看` })
  }
  if (!whole && stamp.size > UNASKED_BYTES) {
    return show({ kind: 'large', text: `图片有 ${formatBytes(stamp.size)}，点按下载` })
  }
  const result = await downloadCopy({
    link,
    folder,
    path: target.path,
    key,
    signal: new AbortController().signal,
  })
  if (result.kind === 'too-large') {
    return show({ kind: 'failed', text: `图片有 ${formatBytes(result.size)}，请在电脑上查看` })
  }
  show(shown(result.copy))
  sweep(key)
}

/** A picture of a session's folder as it is read, and the way to ask for it again or whole. */
export function usePicture(target: PreviewTarget): [PictureState, () => void] {
  const { sessionId, path } = target
  const id = idOf(target)
  const state = useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        let set = listeners.get(id)
        if (!set) listeners.set(id, (set = new Set()))
        set.add(listener)
        return () => {
          set.delete(listener)
          if (set.size === 0 && listeners.get(id) === set) listeners.delete(id)
        }
      },
      [id],
    ),
    () => entries.get(id)?.state ?? LOADING,
  )
  useEffect(() => load({ sessionId, path }), [sessionId, path])
  const again = useCallback(() => load({ sessionId, path }, true), [sessionId, path])
  return [state, again]
}
