// What the phone shows before the link is up: each computer's session list, agents and projects,
// and the latest page of the sessions opened most recently, kept as JSON files in the app's cache
// folder (out of backups; the system may clear it, which costs only a slower start).
//
//   <cache>/huli/<computer id>/lists.json            the lists (sessions, agents, projects,
//                                                    folders), and when they were read
//   <cache>/huli/<computer id>/threads.json          the cached threads' ids, latest opened first
//   <cache>/huli/<computer id>/threads/<id>.json     one thread's newest entries
//
// It is read-only: nothing here is ever sent back but the session list's cursor, which only says
// how much of the list the next read may leave out, and the computer's own answers replace it as
// soon as they come. Unpairing a computer deletes its folder.

import { Directory, File, Paths } from 'expo-file-system'
import type { AgentStatus, Project, SessionSummary } from '@shared/agent-host'
import type { SessionListCursor } from '@shared/remote/host-lists'
import type { SessionFolder } from '@shared/session-folders'
import type { SessionView, ThreadEntry, ThreadState } from '@shared/thread'
import { pageEncoder } from './threadPage'
import { isRemoved } from './removedComputers'

const VERSION = 1
/** Threads kept per computer, the least recently opened dropped first. */
const THREADS_KEPT = 20
let encodePage = pageEncoder()

export interface CachedLists {
  savedAt: number
  sessions: SessionSummary[]
  agents: AgentStatus[]
  projects: Project[]
  /** Missing in a cache written before folders. */
  folders?: SessionFolder[]
  /** Where `sessions` stood on the computer; missing in a cache written before cursors. */
  listCursor?: SessionListCursor | null
}

export interface CachedThread {
  savedAt: number
  session: SessionView
  entries: ThreadEntry[]
}

function root(): Directory {
  return new Directory(Paths.cache, 'huli')
}

function folderOf(computer: string): Directory {
  return new Directory(root(), computer.replace(/[^A-Za-z0-9_-]/g, '_'))
}

function threadFile(computer: string, sessionId: string): File {
  return new File(
    folderOf(computer),
    'threads',
    `${sessionId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`,
  )
}

function ensure(dir: Directory): void {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
}

async function readJson<T>(file: File): Promise<T | null> {
  try {
    if (!file.exists) return null
    const value = JSON.parse(await file.text()) as { v?: number } & T
    return value.v === VERSION ? value : null
  } catch {
    return null
  }
}

async function writeJson(file: File, value: object | string): Promise<void> {
  ensure(file.parentDirectory)
  if (!file.exists) file.create({ intermediates: true })
  await file.write(typeof value === 'string' ? value : JSON.stringify({ v: VERSION, ...value }))
}

// Writes for one computer go one after another, so the threads index is never written twice at once.
const queues = new Map<string, Promise<void>>()

function serial(computer: string, task: () => Promise<void>): Promise<void> {
  const next = (queues.get(computer) ?? Promise.resolve()).then(task).catch(() => {})
  queues.set(computer, next)
  return next
}

export async function readLists(computer: string): Promise<CachedLists | null> {
  const lists = await readJson<CachedLists>(new File(folderOf(computer), 'lists.json'))
  if (!lists) return null
  const cursor = lists.listCursor
  const valid =
    typeof cursor === 'object' &&
    cursor !== null &&
    typeof cursor.epoch === 'string' &&
    Number.isSafeInteger(cursor.revision)
  return { ...lists, listCursor: valid ? cursor : null }
}

export function writeLists(computer: string, lists: CachedLists): Promise<void> {
  if (isRemoved(computer)) return Promise.resolve()
  return serial(computer, () => writeJson(new File(folderOf(computer), 'lists.json'), lists))
}

// The threads read or saved latest, in memory too, so a session opened again shows its rows on the
// first frame of the push rather than once its file is read. A saved one keeps as many entries as
// the screen showed, up to RECENT_ENTRIES, so the conversation opens on the rows it closed on.
const RECENT_KEPT = 6
const RECENT_ENTRIES = 1000
const recent = new Map<string, CachedThread>()
const readingThreads = new Map<string, Promise<CachedThread | null>>()

function remember(computer: string, sessionId: string, thread: CachedThread): void {
  const key = `${computer}/${sessionId}`
  recent.delete(key)
  recent.set(key, thread)
  for (const old of recent.keys()) {
    if (recent.size <= RECENT_KEPT) break
    recent.delete(old)
  }
}

/** Huli: forgets the copies in memory, as when the system runs short of it; the files stay. */
export function dropRecentThreads(): void {
  recent.clear()
  encodePage = pageEncoder()
}

/** The copy read or saved latest in this run, at once; null when there is none in memory. */
export function recentThread(computer: string, sessionId: string): CachedThread | null {
  return recent.get(`${computer}/${sessionId}`) ?? null
}

export function readThread(computer: string, sessionId: string): Promise<CachedThread | null> {
  const key = `${computer}/${sessionId}`
  const cached = recent.get(key)
  if (cached) return Promise.resolve(cached)
  const pending = readingThreads.get(key)
  if (pending) return pending
  const reading = readJson<CachedThread>(threadFile(computer, sessionId))
    .then((copy) => {
      // The copy in memory is never older than the file, and may hold more.
      if (copy && !recent.has(key)) remember(computer, sessionId, copy)
      return recent.get(key) ?? copy
    })
    .finally(() => {
      if (readingThreads.get(key) === reading) readingThreads.delete(key)
    })
  readingThreads.set(key, reading)
  return reading
}

/** The cached threads' ids, latest opened first. */
export async function cachedThreadIds(computer: string): Promise<string[]> {
  const index = await readJson<{ ids: string[] }>(new File(folderOf(computer), 'threads.json'))
  return Array.isArray(index?.ids) ? index.ids : []
}

function newest(thread: ThreadState, count: number): ThreadEntry[] {
  const kept: ThreadEntry[] = []
  for (let i = thread.order.length - 1; i >= 0 && kept.length < count; i--) {
    const entry = thread.byId[thread.order[i]!]
    if (entry) kept.push(entry)
  }
  return kept.reverse()
}

/** Keeps the thread's newest entries, and forgets the threads opened longest ago. */
export function writeThread(computer: string, thread: ThreadState): Promise<void> {
  if (isRemoved(computer)) return Promise.resolve()
  const sessionId = thread.session.id
  const savedAt = Date.now()
  // A predicted prompt is for the moment it came; the computer sends it again if it holds.
  const session = { ...thread.session, suggestion: undefined }
  remember(computer, sessionId, { savedAt, session, entries: newest(thread, RECENT_ENTRIES) })
  return serial(computer, async () => {
    await writeJson(
      threadFile(computer, sessionId),
      encodePage(thread, { v: VERSION, savedAt, session }),
    )
    const ids = [sessionId, ...(await cachedThreadIds(computer)).filter((id) => id !== sessionId)]
    for (const gone of ids.splice(THREADS_KEPT)) {
      const file = threadFile(computer, gone)
      if (file.exists) file.delete()
    }
    await writeJson(new File(folderOf(computer), 'threads.json'), { ids })
  })
}

/** Forgets one session, as when it was deleted on the computer. */
export function dropThread(computer: string, sessionId: string): Promise<void> {
  recent.delete(`${computer}/${sessionId}`)
  return serial(computer, async () => {
    const file = threadFile(computer, sessionId)
    if (file.exists) file.delete()
    const ids = (await cachedThreadIds(computer)).filter((id) => id !== sessionId)
    await writeJson(new File(folderOf(computer), 'threads.json'), { ids })
  })
}

/** Deletes everything kept for a computer, as when it is unpaired. */
export function clearComputer(computer: string): Promise<void> {
  for (const key of [...recent.keys()]) if (key.startsWith(`${computer}/`)) recent.delete(key)
  return serial(computer, async () => {
    const dir = folderOf(computer)
    if (dir.exists) dir.delete()
  })
}

/** The text of an entry a search looks in: what the user and the agent wrote. */
export function entryText(entry: ThreadEntry): string | null {
  if (entry.kind === 'user') {
    return entry.content.map((part) => (part.type === 'text' ? part.text : '')).join(' ')
  }
  if (entry.kind === 'agent') return entry.markdown
  return null
}
