// Unsent messages, per computer and session, as the desktop keeps them (composer/drafts.ts): the
// text, the attachments the computer already holds, and the `@` mentions among them. Kept in memory
// and written a moment after the last change, and at once when the app leaves the front, to one
// JSON file per computer in the app's documents folder, so a draft outlives leaving the screen and
// a restart of the app; a file that would read the same is not written again. New session's draft is
// kept under NEW_SESSION_DRAFT until the session it starts exists. A draft's `notes` are comments on
// diff lines waiting to go to the agent together (@shared/diff-notes); the composer's writes leave
// them as they are.
//
//   <documents>/huli/drafts/<computer id>.json   { v: 1, drafts: { <session id>: Draft } }

import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { Directory, File, Paths } from 'expo-file-system'
import { parseDiffNotes, type DiffNote } from '@shared/diff-notes'
import { isAttachment, type Attachment } from '@shared/thread'
import { RESET_AT_LAUNCH } from './dev/launchReset'
import { isRemoved } from './removedComputers'

export const NEW_SESSION_DRAFT = 'new'

/** A draft's attachment: the computer's record, and what the phone picked it from. */
export interface SavedAttachment {
  attachment: Attachment
  kind: 'image' | 'file' | 'project' | 'text'
  /** Where it came from on the phone, or the project path a mention named. */
  uri: string
  projectPath?: string
}

/** A mention's `@name` in the text, by its range, and the attachment it stands for. */
export interface SavedMention {
  from: number
  to: number
  attachmentId: string
}

export interface Draft {
  text: string
  attachments: SavedAttachment[]
  mentions: SavedMention[]
  notes?: DiffNote[]
}

const VERSION = 1
/** A pause in typing this long writes the drafts; leaving the app writes them at once. */
const WRITE_DELAY_MS = 1500
/** A draft whose JSON is larger than this stays in memory only. */
const MAX_DRAFT_CHARS = 512 * 1024

const memory = new Map<string, Map<string, Draft>>()
const loading = new Map<string, Promise<void>>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
/** What each computer's file was last written with, so the same drafts are not written again. */
const written = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function isSaved(value: unknown): value is SavedAttachment {
  return (
    isRecord(value) &&
    isAttachment(value.attachment) &&
    (value.kind === 'image' ||
      value.kind === 'file' ||
      value.kind === 'project' ||
      value.kind === 'text') &&
    typeof value.uri === 'string'
  )
}

function isMention(value: unknown): value is SavedMention {
  return (
    isRecord(value) &&
    typeof value.from === 'number' &&
    typeof value.to === 'number' &&
    typeof value.attachmentId === 'string'
  )
}

function parseDraft(value: unknown): Draft | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null
  const attachments = Array.isArray(value.attachments) ? value.attachments.filter(isSaved) : []
  const ids = new Set(attachments.map((a) => a.attachment.id))
  const mentions = (Array.isArray(value.mentions) ? value.mentions.filter(isMention) : []).filter(
    (m) =>
      ids.has(m.attachmentId) &&
      m.from >= 0 &&
      m.to > m.from &&
      m.to <= (value.text as string).length,
  )
  const notes = parseDiffNotes(value.notes)
  return { text: value.text, attachments, mentions, ...(notes.length > 0 ? { notes } : {}) }
}

function fileOf(computer: string): File {
  return new File(
    new Directory(Paths.document, 'huli', 'drafts'),
    `${computer.replace(/[^A-Za-z0-9_-]/g, '_')}.json`,
  )
}

function publish(): void {
  version++
  for (const listener of listeners) listener()
}

/** Reads a computer's drafts once; later calls wait on the same read. */
export function loadDrafts(computer: string): Promise<void> {
  const known = loading.get(computer)
  if (known) return known
  const read = (async () => {
    const drafts = new Map<string, Draft>()
    try {
      const file = fileOf(computer)
      if (RESET_AT_LAUNCH && file.exists) file.delete()
      else if (file.exists) {
        const value: unknown = JSON.parse(await file.text())
        if (isRecord(value) && value.v === VERSION && isRecord(value.drafts)) {
          for (const [key, raw] of Object.entries(value.drafts)) {
            const draft = parseDraft(raw)
            if (draft) drafts.set(key, draft)
          }
        }
      }
    } catch (error) {
      console.warn('Could not read the drafts', error)
    }
    // A draft written while the file was read is newer than the file's.
    const written = memory.get(computer)
    if (written) for (const [key, draft] of written) drafts.set(key, draft)
    memory.set(computer, drafts)
    publish()
  })()
  loading.set(computer, read)
  return read
}

export function draftsLoaded(computer: string): boolean {
  return memory.has(computer) && loading.has(computer)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Hears of every change to the drafts that the views show, such as notes added or sent. */
export const subscribeDrafts = subscribe

/** Whether the computer's drafts have been read; starts the read. */
export function useDraftsReady(computer: string | null): boolean {
  if (computer && !loading.has(computer)) void loadDrafts(computer)
  useSyncExternalStore(subscribe, () => version)
  return computer !== null && draftsLoaded(computer)
}

export function readDraft(computer: string, key: string): Draft | null {
  return memory.get(computer)?.get(key) ?? null
}

function empty(draft: Draft): boolean {
  return draft.text === '' && draft.attachments.length === 0 && !draft.notes?.length
}

/** Writes the draft's message; a draft without `notes` keeps the notes the stored one has. */
export function writeDraft(computer: string, key: string, draft: Draft): void {
  if (isRemoved(computer)) return
  let drafts = memory.get(computer)
  if (!drafts) memory.set(computer, (drafts = new Map()))
  if (draft.notes === undefined) {
    const notes = drafts.get(key)?.notes
    if (notes?.length) draft = { ...draft, notes }
  }
  if (empty(draft)) {
    if (!drafts.has(key)) return
    drafts.delete(key)
  } else {
    drafts.set(key, draft)
  }
  schedule(computer)
}

export function clearDraft(computer: string, key: string): void {
  writeDraft(computer, key, { text: '', attachments: [], mentions: [] })
}

const NO_NOTES: readonly DiffNote[] = []

/** The session's comments on diff lines, in the order they were written. */
export function readDraftNotes(computer: string, key: string): readonly DiffNote[] {
  return memory.get(computer)?.get(key)?.notes ?? NO_NOTES
}

/** Replaces the session's notes, leaving its message as it is. */
export function writeDraftNotes(computer: string, key: string, notes: DiffNote[]): void {
  const draft = readDraft(computer, key) ?? { text: '', attachments: [], mentions: [] }
  writeDraft(computer, key, { ...draft, notes })
  publish()
}

/** The session's notes, rendering again only when the drafts change; none until they are read. */
export function useDraftNotes(computer: string | null, key: string | null): readonly DiffNote[] {
  if (computer && !loading.has(computer)) void loadDrafts(computer)
  return useSyncExternalStore(subscribe, () =>
    computer && key ? readDraftNotes(computer, key) : NO_NOTES,
  )
}

function schedule(computer: string): void {
  const timer = timers.get(computer)
  if (timer) clearTimeout(timer)
  timers.set(
    computer,
    setTimeout(() => {
      timers.delete(computer)
      void save(computer)
    }, WRITE_DELAY_MS),
  )
}

async function save(computer: string): Promise<void> {
  if (isRemoved(computer)) return
  // Never over the file before it has been read, or the drafts in it would be lost.
  await loadDrafts(computer)
  const drafts = memory.get(computer)
  if (!drafts) return
  const kept: Record<string, Draft> = {}
  for (const [key, draft] of drafts) {
    if (JSON.stringify(draft).length <= MAX_DRAFT_CHARS) kept[key] = draft
  }
  try {
    const file = fileOf(computer)
    if (Object.keys(kept).length === 0) {
      written.delete(computer)
      if (file.exists) file.delete()
      return
    }
    const body = JSON.stringify({ v: VERSION, drafts: kept })
    if (written.get(computer) === body && file.exists) return
    const dir = file.parentDirectory
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
    if (!file.exists) file.create({ intermediates: true })
    await file.write(body)
    written.set(computer, body)
  } catch (error) {
    console.warn('Could not save the drafts; keeping them in memory', error)
  }
}

// Leaving the front, the drafts waiting for a pause are written now: the system may end the app
// before the pause is over.
AppState.addEventListener('change', (next) => {
  if (next === 'active') return
  for (const [computer, timer] of timers) {
    clearTimeout(timer)
    timers.delete(computer)
    void save(computer)
  }
})

/** Forgets every draft of a computer, as when it is unpaired. */
export function dropDrafts(computer: string): void {
  written.delete(computer)
  memory.delete(computer)
  loading.delete(computer)
  const timer = timers.get(computer)
  if (timer) clearTimeout(timer)
  timers.delete(computer)
  try {
    const file = fileOf(computer)
    if (file.exists) file.delete()
  } catch {
    // Nothing to delete.
  }
  publish()
}
