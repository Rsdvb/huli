import { useSyncExternalStore } from 'react'
import { parseDiffNotes, type DiffNote } from '@shared/diff-notes'
import { parsePageNotes, type PageNote } from '@shared/page-notes'
import {
  isSessionMentionRef,
  SESSION_MENTION_LIMIT,
  type SessionMentionRef,
} from '@shared/bot-session-mentions'
import {
  browserAnnotationKey,
  isBrowserElementAnnotation,
  MAX_BROWSER_ANNOTATIONS,
  type BrowserElementAnnotation,
} from '@shared/browser'
import { PLUGIN_REF_LIMITS, type PluginMentionRef } from '@shared/plugin-refs'
import {
  BOT_DRAFT_PREFIX,
  createDebouncedDraftStore,
  hasDraftContent,
  isNewSessionDraft,
  NEW_SESSION_DRAFT,
  NEW_SESSION_DRAFT_PREFIX,
} from '@shared/sidebar-drafts'
import { isAgentId, isAttachment, type AgentId, type Attachment } from '@shared/thread'
import { normalizeLineBreaks } from './editor-selection'

// Unsent composer text, attachments, attached artifact references, browser element references,
// passage comments, delegated agent recipient, and the items mentioned from plugins per session,
// in localStorage under `draft:<sessionId>` as JSON, written 300 ms after the last change.
// One stored as plain text, before drafts had attachments, reads as text alone, and older drafts
// default missing fields to empty/null. A draft that is too large or fails to save stays in memory.
// `notes` are comments on diff lines waiting to go to the agent together, and `pageNotes` (Huli)
// those on elements of a page in the session's browser, which go with them; clearing the draft's
// message leaves them, deleting the session drops them.

export { BOT_DRAFT_PREFIX, isNewSessionDraft, NEW_SESSION_DRAFT, NEW_SESSION_DRAFT_PREFIX }

/** Target identity for scoping a New session screen's composer draft. */
export interface NewSessionDraftTarget {
  projectPath?: string | null
  noProject?: boolean
  hostId?: string | null
  parentId?: string | null
}

/**
 * Draft key for a New session composer, scoped to its target so unsent drafts in one project,
 * scratch host, or sub-session never leak into another. Falls back to `NEW_SESSION_DRAFT` when no
 * target is selected yet.
 */
export function newSessionDraftId(target?: NewSessionDraftTarget): string {
  if (!target) return NEW_SESSION_DRAFT
  if (target.parentId) return `${NEW_SESSION_DRAFT_PREFIX}sub:${target.parentId}`
  if (target.noProject) return `${NEW_SESSION_DRAFT_PREFIX}scratch:${target.hostId ?? 'local'}`
  if (target.projectPath) return `${NEW_SESSION_DRAFT_PREFIX}project:${target.projectPath}`
  return NEW_SESSION_DRAFT
}

/** Draft key for a Bot's empty composer before its first turn creates a main session. */
export function botDraftId(botId: string): string {
  return `${BOT_DRAFT_PREFIX}${botId}`
}

/** Selected target agent for manually delegating the composer's task into a child session. */
export interface DelegateTarget {
  agentId: AgentId
  name: string
  /** Another host that owns the agent; omitted for this computer. */
  hostId?: string
}

/** The artifact kind badge shown on an attached artifact chip and reference block. */
export type AttachedArtifactKind = 'document' | 'slides' | 'web' | 'canvas' | 'sheet'

/** A project artifact attached to a composer draft as a lightweight reference. */
export interface AttachedArtifact {
  id: string
  title: string
  kind: AttachedArtifactKind
  /** Another host that holds the artifact; omitted for this computer. */
  hostId?: string
}

/**
 * A draft's attachment as stored: the host's record of it, and what the tile shows about it;
 * `hostId` names another host that holds the record.
 */
export interface SavedAttachment {
  attachment: Attachment
  pixels: { width: number; height: number } | null
  scaled: { width: number; height: number } | null
  hostId?: string
}

/** File location metadata when a composer comment comes from the Files pane's inline review. */
export interface DraftFileComment {
  projectPath: string
  path: string
  startLine: number
  endLine: number
  text: string
}

/**
 * A comment on a passage of an agent message or a code range of a file, waiting in the composer:
 * `start` and `end` are the passage's offsets in the text of the message `entryId`, which mark it
 * in the thread again; `file`, when present, identifies a file review comment instead.
 */
export interface DraftComment {
  id: string
  entryId: string
  passage: string
  start: number
  end: number
  comment: string
  file?: DraftFileComment
}

/**
 * An inline passage quote held in a composer draft and rendered as a compact atomic chip inside
 * the editor, then serialized to standard Markdown blockquote semantics when sent.
 */
export interface DraftQuote {
  id: string
  text: string
  /** Source thread entry ID, when quoted from an agent message in the session thread. */
  entryId?: string
  /** Character start offset inside the source entry's text content, for jumping back to it. */
  start?: number
  /** Character end offset inside the source entry's text content, for jumping back to it. */
  end?: number
  /** 1-based conversation turn number of the source reply, when known. */
  turnNumber?: number
}

interface Draft {
  text: string
  attachments: SavedAttachment[]
  notes: DiffNote[]
  pageNotes: PageNote[]
  comments: DraftComment[]
  mentions: PluginMentionRef[]
  quotes: DraftQuote[]
  sessionMentions: SessionMentionRef[]
  artifacts: AttachedArtifact[]
  browserAnnotations: BrowserElementAnnotation[]
  delegateTarget: DelegateTarget | null
}

const WRITE_DELAY_MS = 300
const MAX_DRAFT_BYTES = 1024 * 1024
const PREFIX = 'draft:'
const EMPTY: Draft = {
  text: '',
  attachments: [],
  comments: [],
  mentions: [],
  notes: [],
  pageNotes: [],
  quotes: [],
  sessionMentions: [],
  artifacts: [],
  browserAnnotations: [],
  delegateTarget: null,
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSize = (value: unknown): value is { width: number; height: number } | null =>
  value === null ||
  (isRecord(value) && typeof value.width === 'number' && typeof value.height === 'number')

export function isSavedAttachment(value: unknown): value is SavedAttachment {
  return (
    isRecord(value) &&
    isAttachment(value.attachment) &&
    isSize(value.pixels) &&
    isSize(value.scaled) &&
    (value.hostId === undefined || typeof value.hostId === 'string')
  )
}

function isFileComment(value: unknown): value is DraftFileComment {
  return (
    isRecord(value) &&
    typeof value.projectPath === 'string' &&
    typeof value.path === 'string' &&
    typeof value.startLine === 'number' &&
    typeof value.endLine === 'number' &&
    typeof value.text === 'string'
  )
}

function isComment(value: unknown): value is DraftComment {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.entryId === 'string' &&
    typeof value.passage === 'string' &&
    typeof value.start === 'number' &&
    typeof value.end === 'number' &&
    typeof value.comment === 'string' &&
    (value.file === undefined || isFileComment(value.file))
  )
}

export function isPluginMentionRef(value: unknown): value is PluginMentionRef {
  return (
    isRecord(value) &&
    typeof value.pluginId === 'string' &&
    typeof value.source === 'string' &&
    typeof value.item === 'string' &&
    typeof value.word === 'string' &&
    typeof value.name === 'string'
  )
}

export function isDraftQuote(value: unknown): value is DraftQuote {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    /^[A-Za-z0-9_-]+$/.test(value.id) &&
    typeof value.text === 'string' &&
    value.text.trim().length > 0 &&
    (value.entryId === undefined || typeof value.entryId === 'string') &&
    (value.start === undefined ||
      (typeof value.start === 'number' && Number.isFinite(value.start))) &&
    (value.end === undefined || (typeof value.end === 'number' && Number.isFinite(value.end))) &&
    (value.turnNumber === undefined ||
      (typeof value.turnNumber === 'number' &&
        Number.isInteger(value.turnNumber) &&
        value.turnNumber >= 1))
  )
}

const ARTIFACT_KINDS: ReadonlySet<string> = new Set([
  'document',
  'slides',
  'web',
  'canvas',
  'sheet',
])

export function isAttachedArtifact(value: unknown): value is AttachedArtifact {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.title === 'string' &&
    typeof value.kind === 'string' &&
    ARTIFACT_KINDS.has(value.kind) &&
    (value.hostId === undefined || typeof value.hostId === 'string')
  )
}

function isDelegateTarget(value: unknown): value is DelegateTarget {
  return (
    isRecord(value) &&
    isAgentId(value.agentId) &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    (value.hostId === undefined || typeof value.hostId === 'string')
  )
}

/** A stored draft; one stored as plain text, or that is not a draft's JSON, is text alone. */
export function parseDraft(raw: string): Draft {
  if (raw.startsWith('{')) {
    try {
      const value: unknown = JSON.parse(raw)
      if (isRecord(value) && typeof value.text === 'string' && Array.isArray(value.attachments)) {
        const comments = Array.isArray(value.comments) ? value.comments.filter(isComment) : []
        const mentions = Array.isArray(value.mentions)
          ? value.mentions.filter(isPluginMentionRef).slice(0, PLUGIN_REF_LIMITS.perMessage)
          : []
        const seenQuotes = new Set<string>()
        const quotes = Array.isArray(value.quotes)
          ? value.quotes.filter((item): item is DraftQuote => {
              if (!isDraftQuote(item) || seenQuotes.has(item.id)) return false
              seenQuotes.add(item.id)
              return true
            })
          : []
        const seenSessions = new Set<string>()
        const sessionMentions = Array.isArray(value.sessionMentions)
          ? value.sessionMentions
              .filter((item): item is SessionMentionRef => {
                if (!isSessionMentionRef(item) || seenSessions.has(item.id)) return false
                seenSessions.add(item.id)
                return true
              })
              .slice(0, SESSION_MENTION_LIMIT * 2)
          : []
        const seenArtifacts = new Set<string>()
        const artifacts = Array.isArray(value.artifacts)
          ? value.artifacts.filter((item): item is AttachedArtifact => {
              if (!isAttachedArtifact(item) || seenArtifacts.has(item.id)) return false
              seenArtifacts.add(item.id)
              return true
            })
          : []
        const seenAnnotations = new Set<string>()
        const browserAnnotations = Array.isArray(value.browserAnnotations)
          ? value.browserAnnotations
              .filter((item): item is BrowserElementAnnotation => {
                if (!isBrowserElementAnnotation(item)) return false
                const dedupeKey = browserAnnotationKey(item)
                if (seenAnnotations.has(dedupeKey)) return false
                seenAnnotations.add(dedupeKey)
                return true
              })
              .slice(0, MAX_BROWSER_ANNOTATIONS)
          : []
        const delegateTarget = isDelegateTarget(value.delegateTarget) ? value.delegateTarget : null
        return {
          text: normalizeLineBreaks(value.text),
          attachments: value.attachments.filter(isSavedAttachment),
          comments,
          mentions,
          notes: parseDiffNotes(value.notes),
          pageNotes: parsePageNotes(value.pageNotes),
          quotes,
          sessionMentions,
          artifacts,
          browserAnnotations,
          delegateTarget,
        }
      }
    } catch {
      // Text that only starts like JSON.
    }
  }
  return {
    text: normalizeLineBreaks(raw),
    attachments: [],
    comments: [],
    mentions: [],
    notes: [],
    pageNotes: [],
    quotes: [],
    sessionMentions: [],
    artifacts: [],
    browserAnnotations: [],
    delegateTarget: null,
  }
}

const store = createDebouncedDraftStore<Draft>({
  empty: EMPTY,
  parse: parseDraft,
  isEmptyForPersistence: (draft) =>
    !draft.text &&
    draft.attachments.length === 0 &&
    draft.comments.length === 0 &&
    draft.notes.length === 0 &&
    draft.pageNotes.length === 0 &&
    draft.artifacts.length === 0 &&
    draft.browserAnnotations.length === 0 &&
    draft.delegateTarget === null,
  prepareForPersistence: (draft) => {
    let persisted = draft
    if (persisted.quotes.length > 0) {
      persisted = {
        ...persisted,
        quotes: persisted.quotes.filter((quote) =>
          persisted.text.includes(`[[quote:${quote.id}]]`),
        ),
      }
    }
    if (persisted.sessionMentions.length > 0) {
      persisted = {
        ...persisted,
        sessionMentions: persisted.sessionMentions.filter((item) =>
          persisted.text.includes(`[[session:${item.id}]]`),
        ),
      }
    }
    return persisted
  },
  prefix: PREFIX,
  writeDelayMs: WRITE_DELAY_MS,
  maxDraftBytes: MAX_DRAFT_BYTES,
  getStorage: () => (typeof localStorage !== 'undefined' ? localStorage : null),
  onWarn: (message, error) => {
    if (error !== undefined) console.warn(message, error)
    else console.warn(message)
  },
})

function read(sessionId: string): Draft {
  return store.read(sessionId)
}

export function readDraft(sessionId: string): string {
  return read(sessionId).text
}

export function readDraftAttachments(sessionId: string): SavedAttachment[] {
  return read(sessionId).attachments
}

export function readDraftComments(sessionId: string): DraftComment[] {
  return read(sessionId).comments
}

export function readDraftMentions(sessionId: string): PluginMentionRef[] {
  return read(sessionId).mentions
}

export function readDraftQuotes(sessionId: string): DraftQuote[] {
  return read(sessionId).quotes
}

export function readDraftSessionMentions(sessionId: string): SessionMentionRef[] {
  return read(sessionId).sessionMentions
}

export function readDraftArtifacts(sessionId: string): AttachedArtifact[] {
  return read(sessionId).artifacts
}

export function readDraftBrowserAnnotations(sessionId: string): BrowserElementAnnotation[] {
  return read(sessionId).browserAnnotations
}

export function readDraftDelegateTarget(sessionId: string): DelegateTarget | null {
  return read(sessionId).delegateTarget
}

/**
 * Whether a draft holds what Send takes: text other than white space, an attachment, an artifact,
 * or a browser element reference.
 */
export function hasMessage(
  text: string,
  attachments: readonly unknown[],
  artifacts: readonly unknown[] = [],
  browserAnnotations: readonly unknown[] = [],
): boolean {
  return (
    text.trim().length > 0 ||
    attachments.length > 0 ||
    artifacts.length > 0 ||
    browserAnnotations.length > 0
  )
}

function write(sessionId: string, draft: Draft): void {
  store.write(sessionId, draft)
}

export function writeDraft(sessionId: string, text: string): void {
  write(sessionId, { ...read(sessionId), text: normalizeLineBreaks(text) })
}

export function writeDraftAttachments(sessionId: string, attachments: SavedAttachment[]): void {
  write(sessionId, { ...read(sessionId), attachments })
}

export function writeDraftComments(sessionId: string, comments: DraftComment[]): void {
  write(sessionId, { ...read(sessionId), comments })
}

export function writeDraftMentions(sessionId: string, mentions: PluginMentionRef[]): void {
  write(sessionId, { ...read(sessionId), mentions })
}

export function writeDraftQuotes(sessionId: string, quotes: DraftQuote[]): void {
  write(sessionId, { ...read(sessionId), quotes })
}

export function writeDraftSessionMentions(
  sessionId: string,
  sessionMentions: SessionMentionRef[],
): void {
  write(sessionId, { ...read(sessionId), sessionMentions })
}

export function writeDraftArtifacts(sessionId: string, artifacts: AttachedArtifact[]): void {
  write(sessionId, { ...read(sessionId), artifacts })
}

export function writeDraftBrowserAnnotations(
  sessionId: string,
  browserAnnotations: BrowserElementAnnotation[],
): void {
  write(sessionId, { ...read(sessionId), browserAnnotations })
}

export function writeDraftDelegateTarget(
  sessionId: string,
  delegateTarget: DelegateTarget | null,
): void {
  write(sessionId, { ...read(sessionId), delegateTarget })
}

/** Writes a pending draft now, for example when the composer unmounts. */
export function flushDraft(sessionId: string): void {
  store.flush(sessionId)
}

/** Every draft, saved or in memory, New session's included. */
export function draftIds(): string[] {
  return store.draftIds()
}

/**
 * The sessions whose draft, saved or in memory, holds text, an attachment, any comment, an
 * artifact, or a browser element reference.
 */
export function draftedSessions(): string[] {
  return store.draftIds().filter((id) => {
    if (isNewSessionDraft(id) || id.startsWith(BOT_DRAFT_PREFIX)) return false
    const draft = read(id)
    return hasDraftContent(draft) || draft.notes.length > 0 || draft.pageNotes.length > 0
  })
}

/** Empties the draft's message, its text, attachments and passage comments; its notes stay. */
export function clearDraft(sessionId: string): void {
  const { notes, pageNotes } = read(sessionId)
  store.clear(sessionId)
  if (notes.length === 0 && pageNotes.length === 0) return
  write(sessionId, { ...EMPTY, notes, pageNotes })
  flushDraft(sessionId)
}

/** Drops the whole draft, notes too, of a session that is gone. */
export function forgetDraft(sessionId: string): void {
  store.clear(sessionId)
  const shown = shownNotes.delete(sessionId)
  if (shownPageNotes.delete(sessionId) || shown) emitNotes()
}

// The notes as the views last read them, one array per session until they change, so a view that
// reads them renders again only when its session's notes do.
const shownNotes = new Map<string, readonly DiffNote[]>()
const shownPageNotes = new Map<string, readonly PageNote[]>()
const noteListeners = new Set<() => void>()

function emitNotes(): void {
  for (const listener of noteListeners) listener()
}

function subscribeNotes(listener: () => void): () => void {
  noteListeners.add(listener)
  return () => {
    noteListeners.delete(listener)
  }
}

/** The session's comments on diff lines, in the order they were written. */
export function readDraftNotes(sessionId: string): readonly DiffNote[] {
  let notes = shownNotes.get(sessionId)
  if (!notes) shownNotes.set(sessionId, (notes = read(sessionId).notes))
  return notes
}

/** Replaces the session's notes and stores them at once: each change is a deliberate edit. */
export function writeDraftNotes(sessionId: string, notes: DiffNote[]): void {
  shownNotes.set(sessionId, notes)
  write(sessionId, { ...read(sessionId), notes })
  flushDraft(sessionId)
  emitNotes()
}

/** The session's notes, rendering again only when they change; none for no session. */
export function useDraftNotes(sessionId: string | null): readonly DiffNote[] {
  return useSyncExternalStore(subscribeNotes, () =>
    sessionId === null ? NO_NOTES : readDraftNotes(sessionId),
  )
}

const NO_NOTES: readonly DiffNote[] = []

/** Huli: the session's comments on elements of its browser's pages, in the order written. */
export function readDraftPageNotes(sessionId: string): readonly PageNote[] {
  let notes = shownPageNotes.get(sessionId)
  if (!notes) shownPageNotes.set(sessionId, (notes = read(sessionId).pageNotes))
  return notes
}

/** Replaces the session's page notes and stores them at once, as its diff notes are. */
export function writeDraftPageNotes(sessionId: string, notes: PageNote[]): void {
  shownPageNotes.set(sessionId, notes)
  write(sessionId, { ...read(sessionId), pageNotes: notes })
  flushDraft(sessionId)
  emitNotes()
}

/** The session's page notes, rendering again only when they change; none for no session. */
export function useDraftPageNotes(sessionId: string | null): readonly PageNote[] {
  return useSyncExternalStore(subscribeNotes, () =>
    sessionId === null ? NO_PAGE_NOTES : readDraftPageNotes(sessionId),
  )
}

const NO_PAGE_NOTES: readonly PageNote[] = []

/** How many comments of either kind the session holds. */
export function useNoteCount(sessionId: string | null): number {
  return useSyncExternalStore(subscribeNotes, () =>
    sessionId === null
      ? 0
      : readDraftNotes(sessionId).length + readDraftPageNotes(sessionId).length,
  )
}

/**
 * Reactive immutable snapshot of session IDs currently holding an unsent draft (excluding `new`,
 * `new:*`, and `bot:*`), updated synchronously on `write()`, `clearDraft()`, and `flushDraft()`.
 */
export function draftedIds(): ReadonlySet<string> {
  return store.draftedIds()
}

let listeningStorage = false

function onStorageEvent(event: StorageEvent): void {
  store.handleStorageChange(event.key, event.newValue)
}

/** Subscribes to synchronous membership changes in `draftedIds()`, including cross-window storage updates. */
export function subscribeDraftedIds(listener: () => void): () => void {
  const unsubscribe = store.subscribeDraftedIds(listener)
  if (
    !listeningStorage &&
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    window.addEventListener('storage', onStorageEvent)
    listeningStorage = true
  }
  return () => {
    unsubscribe()
    if (
      listeningStorage &&
      store.listenerCount() === 0 &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('storage', onStorageEvent)
      listeningStorage = false
    }
  }
}

/** React hook returning the live `ReadonlySet<string>` of drafted session IDs. */
export function useDraftedIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeDraftedIds, draftedIds, draftedIds)
}

/** Narrow React subscription deriving a stable primitive value from `draftedIds()`. */
export function useDraftedSelector<T>(selector: (ids: ReadonlySet<string>) => T, fallback: T): T {
  return useSyncExternalStore(
    subscribeDraftedIds,
    () => selector(draftedIds()),
    () => fallback,
  )
}

/** Narrow React hook reporting whether a single session currently holds an unsent composer draft. */
export function useHasSessionDraft(sessionId: string): boolean {
  return useDraftedSelector((ids) => ids.has(sessionId), false)
}
