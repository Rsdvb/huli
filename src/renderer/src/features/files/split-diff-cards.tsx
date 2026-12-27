// Huli: what a session adds to the side-by-side diff's lines: its review's findings, and the user's
// comments for its agent. The unified diff has layers of its own for both (review/diff-findings.tsx
// and diff-notes/notes-layer.tsx), placed on the library's rows; this view draws its own rows, so
// here each is a block under its line, as a pull request's discussions are.

import { useContext, useEffect, useRef, useState } from 'react'
import type { FileDiffMetadata } from '@pierre/diffs'
import { BubbleChatIcon, Delete02Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { MAX_DIFF_NOTES, MAX_NOTE_TEXT, diffNotePlace, type DiffNote } from '@shared/diff-notes'
import type { ReviewRun } from '@shared/review'
import { Button } from '@renderer/components/ui/button'
import {
  addNote,
  editNote,
  makeNote,
  notesFull,
  removeNote,
  rowSpan,
} from '@renderer/features/diff-notes/notes'
import type { NoteEditing } from '@renderer/features/diff-notes/notes-layer'
import { FindingCard } from '@renderer/features/review/finding-card'
import { FindingsContext } from '@renderer/features/review/findings-context'
import { closeFinding, useFindingOpen, type FindingSpot } from '@renderer/features/review/review'
import { PaneIcon } from '@renderer/features/shell/panel-button'
import { formatShortcut, isMod } from '@renderer/lib/platform'
import { FINDING, NEW_NOTE, NOTE, type TypedNote } from './split-diff-cards-model'

/** One block of `splitCardSpecs`. */
export function SplitCard({
  cardKey,
  sessionId,
  fileDiff,
  place,
  notes,
  editing,
  onEditing,
  draft,
}: {
  cardKey: string
  sessionId: string
  fileDiff: FileDiffMetadata
  place: { path: string; ref: string | null }
  notes: readonly DiffNote[]
  editing: NoteEditing | null
  onEditing: (editing: NoteEditing | null) => void
  draft: TypedNote
}) {
  if (cardKey.startsWith(FINDING)) return <SplitFinding id={cardKey.slice(FINDING.length)} />
  if (cardKey === NEW_NOTE) {
    if (editing?.kind !== 'new') return null
    const span = rowSpan(fileDiff, editing.range)
    return (
      <SplitNoteEditor
        place={
          span
            ? diffNotePlace(makeNote(fileDiff, span, { path: place.path, ref: null }, ''))
            : place.path
        }
        initial=""
        draft={draft}
        onSave={(text) => {
          if (span && notesFull(sessionId)) return false
          if (span) addNote(sessionId, makeNote(fileDiff, span, place, text))
          onEditing(null)
          return true
        }}
        onCancel={() => onEditing(null)}
      />
    )
  }
  const note = notes.find((item) => item.id === cardKey.slice(NOTE.length))
  if (!note) return null
  if (editing?.kind !== 'edit' || editing.id !== note.id) {
    return <SplitNote note={note} onOpen={() => onEditing({ kind: 'edit', id: note.id })} />
  }
  return (
    <SplitNoteEditor
      place={diffNotePlace(note)}
      initial={note.text}
      draft={draft}
      onSave={(text) => {
        editNote(sessionId, note.id, text)
        onEditing(null)
        return true
      }}
      onCancel={() => onEditing(null)}
      onDelete={() => {
        removeNote(sessionId, note.id)
        onEditing(null)
      }}
    />
  )
}

/** A finding under its last line, opening to its detail in place. */
function SplitFinding({ id }: { id: string }) {
  const findings = useContext(FindingsContext)
  const spot = findings?.spots.get(id)
  if (!findings?.review || !spot) return null
  return <OpenableFinding sessionId={findings.sessionId} review={findings.review} spot={spot} />
}

function OpenableFinding({
  sessionId,
  review,
  spot,
}: {
  sessionId: string
  review: ReviewRun
  spot: FindingSpot
}) {
  const open = useFindingOpen(sessionId, review.id, spot.finding.id)
  return (
    <div
      className="kp-split-card"
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return
        // Handled here, so the session does not also take Esc as a request to stop.
        event.preventDefault()
        event.stopPropagation()
        closeFinding(sessionId)
      }}
    >
      <FindingCard sessionId={sessionId} review={review} spot={spot} inline />
    </div>
  )
}

function SplitNote({ note, onOpen }: { note: DiffNote; onOpen: () => void }) {
  const { t } = useTranslation('files')
  return (
    <div className="kp-split-card">
      <button
        type="button"
        className="kp-split-note focus-ring"
        title={t('notes.edit')}
        onClick={onOpen}
      >
        <PaneIcon icon={BubbleChatIcon} size={13} />
        <span>{note.text}</span>
      </button>
    </div>
  )
}

function SplitNoteEditor({
  place,
  initial,
  draft,
  onSave,
  onCancel,
  onDelete,
}: {
  place: string
  initial: string
  draft: TypedNote
  /** Saves the comment; false when the draft can hold no more. */
  onSave: (text: string) => boolean
  onCancel: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation('files')
  const field = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(() => draft.read() ?? initial)
  const [full, setFull] = useState(false)

  // The browser would scroll the diff's clipped columns to the field, which this view moves itself.
  useEffect(() => field.current?.focus({ preventScroll: true }), [])

  const save = () => {
    if (text.trim()) setFull(!onSave(text.trim()))
  }

  return (
    <div className="kp-split-card">
      <div
        role="dialog"
        aria-label={t('notes.editorLabel', { place })}
        data-note-editor=""
        data-placed=""
        className="kp-note-editor"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          // Handled here, so the session does not also take Esc as a request to stop.
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }}
      >
        <div className="kp-note-editor__head">
          <PaneIcon icon={BubbleChatIcon} size={13} />
          <span className="kp-note-editor__place">{place}</span>
          {onDelete && (
            <Button
              variant="ghost"
              size="icon-xs"
              className="ml-auto"
              aria-label={t('notes.delete')}
              title={t('notes.delete')}
              onClick={onDelete}
            >
              <PaneIcon icon={Delete02Icon} size={13} />
            </Button>
          )}
        </div>
        <textarea
          ref={field}
          value={text}
          rows={3}
          maxLength={MAX_NOTE_TEXT}
          placeholder={t('notes.placeholder')}
          aria-label={t('notes.editorLabel', { place })}
          className="kp-note-editor__text"
          onChange={(event) => {
            draft.write(event.target.value)
            setText(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !isMod(event.nativeEvent)) return
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            save()
          }}
        />
        {full && (
          <p role="alert" className="kp-note-editor__error">
            {t('notes.full', { count: MAX_DIFF_NOTES })}
          </p>
        )}
        <div className="kp-note-editor__foot">
          <span className="kp-note-editor__keys">
            {t('notes.keys', { keys: formatShortcut('Mod+Enter') })}
          </span>
          <Button variant="ghost" size="xs" onClick={onCancel}>
            {t('notes.cancel')}
          </Button>
          <Button size="xs" data-note-save="" disabled={!text.trim()} onClick={save}>
            {onDelete ? t('notes.update') : t('notes.save')}
          </Button>
        </div>
      </div>
    </div>
  )
}
