// What a draft holds as it is stored, and its `@` mentions to and from the composer's. React-free,
// for the phone's tests; drafts.ts keeps the drafts.

import { parseDiffNotes, type DiffNote } from '@shared/diff-notes'
import { isAttachment, type Attachment } from '@shared/thread'
import type { Mention } from './composerText'
import { sessionKey, sessionOfKey } from './sessionMentions'

/** A draft's attachment: the computer's record, and what the phone picked it from. */
export interface SavedAttachment {
  attachment: Attachment
  kind: 'image' | 'file' | 'project' | 'text'
  /** Where it came from on the phone, or the project path a mention named. */
  uri: string
  projectPath?: string
}

/**
 * A mention's `@name` in the text, by its range: of a file, by the attachment it stands for, or of
 * another session, by its id and the title the `@` shows.
 */
export type SavedMention =
  | { from: number; to: number; attachmentId: string }
  | { from: number; to: number; sessionId: string; title: string }

export interface Draft {
  text: string
  attachments: SavedAttachment[]
  mentions: SavedMention[]
  notes?: DiffNote[]
}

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
  if (!isRecord(value) || typeof value.from !== 'number' || typeof value.to !== 'number') {
    return false
  }
  return (
    typeof value.attachmentId === 'string' ||
    (typeof value.sessionId === 'string' && typeof value.title === 'string')
  )
}

export function parseDraft(value: unknown): Draft | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null
  const text = value.text
  const attachments = Array.isArray(value.attachments) ? value.attachments.filter(isSaved) : []
  const ids = new Set(attachments.map((a) => a.attachment.id))
  const mentions = (Array.isArray(value.mentions) ? value.mentions.filter(isMention) : []).filter(
    (m) =>
      ('attachmentId' in m ? ids.has(m.attachmentId) : true) &&
      m.from >= 0 &&
      m.to > m.from &&
      m.to <= text.length,
  )
  const notes = parseDiffNotes(value.notes)
  return { text, attachments, mentions, ...(notes.length > 0 ? { notes } : {}) }
}

/**
 * The composer's mentions as a draft keeps them: a file's while its attachment is held
 * (`attachmentIds`, by mention key), a session's always, with the title it shows (`titles`).
 */
export function savedMentions(
  mentions: readonly Mention[],
  attachmentIds: ReadonlyMap<string, string>,
  titles: ReadonlyMap<string, string>,
): SavedMention[] {
  return mentions.flatMap((m): SavedMention[] => {
    const sessionId = sessionOfKey(m.key)
    if (sessionId) {
      return [{ from: m.from, to: m.to, sessionId, title: titles.get(sessionId) ?? sessionId }]
    }
    const attachmentId = attachmentIds.get(m.key)
    return attachmentId ? [{ from: m.from, to: m.to, attachmentId }] : []
  })
}

/**
 * A draft's mentions back in the composer, a file's under the key its restored attachment got
 * (`keyOf`, by attachment id), and the titles of the sessions they name.
 */
export function restoredMentions(
  saved: readonly SavedMention[],
  keyOf: ReadonlyMap<string, string>,
): { mentions: Mention[]; titles: Map<string, string> } {
  const titles = new Map<string, string>()
  const mentions = saved.flatMap((m): Mention[] => {
    if ('sessionId' in m) {
      titles.set(m.sessionId, m.title)
      return [{ key: sessionKey(m.sessionId), from: m.from, to: m.to }]
    }
    const key = keyOf.get(m.attachmentId)
    return key ? [{ key, from: m.from, to: m.to }] : []
  })
  return { mentions, titles }
}
