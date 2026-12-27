// Huli: where the session's findings and comments go in the side-by-side diff (split-diff-cards.tsx
// draws them), and bringing one that was asked for into view.

import { useEffect, useRef, type RefObject } from 'react'
import type { SelectedLineRange } from '@pierre/diffs'
import type { DiffNote } from '@shared/diff-notes'
import type { ReviewRun } from '@shared/review'
import type { NoteEditing } from '@renderer/features/diff-notes/notes-layer'
import { openFinding, type FindingSpot } from '@renderer/features/review/review'
import { useReviewStore } from '@renderer/stores/review'
import type { SplitDiffHandle, SplitDiffNoteSpec } from './split-diff'

export const FINDING = 'finding:'
export const NOTE = 'note:'
export const NEW_NOTE = 'note-new'
/** How many lines below a comment being written are brought into view with it. */
const LINES_BELOW = 8

/** What is typed in a comment so far, kept while its block is scrolled far off and taken away. */
export class TypedNote {
  private text: string | null = null
  read = (): string | null => this.text
  write = (text: string | null): void => {
    this.text = text
  }
}

/** The blocks under the diff's lines: the review's findings, and the draft's comments. */
export function splitCardSpecs(
  findings: readonly { lineNumber: number; metadata: string }[] | undefined,
  notes: readonly DiffNote[],
  editing: NoteEditing | null,
): SplitDiffNoteSpec[] {
  const specs: SplitDiffNoteSpec[] = (findings ?? []).map((finding) => ({
    key: FINDING + finding.metadata,
    side: 'right',
    lineNumber: finding.lineNumber,
    initialHeight: 41,
  }))
  for (const note of notes) {
    if (!note.range) continue
    specs.push({ key: NOTE + note.id, ...endOf(note.range), initialHeight: 40 })
  }
  if (editing?.kind === 'new') {
    specs.push({ key: NEW_NOTE, ...endOf(editing.range), initialHeight: 170 })
  }
  return specs
}

/** The side and line a comment on `range` goes under. */
function endOf(range: SelectedLineRange): Pick<SplitDiffNoteSpec, 'side' | 'lineNumber'> {
  const side = range.side ?? 'additions'
  const endSide = range.endSide ?? side
  return {
    side: endSide === 'deletions' ? 'left' : 'right',
    lineNumber: side === endSide ? Math.max(range.start, range.end) : range.end,
  }
}

/** Whether `key` is a block of `splitCardSpecs`, rather than a discussion's thread. */
export const isSplitCard = (key: string): boolean =>
  key === NEW_NOTE || key.startsWith(FINDING) || key.startsWith(NOTE)

/**
 * Brings what was asked for into the side-by-side view: the finding a jump goes to, opened, and the
 * lines a comment is being written on, with room for its editor.
 */
export function useSplitCardFocus({
  active,
  sessionId,
  review,
  spots,
  notes,
  editing,
  view,
}: {
  /** Whether the side-by-side view shows. */
  active: boolean
  sessionId: string | null
  review: ReviewRun | null
  spots: readonly FindingSpot[]
  notes: readonly DiffNote[]
  editing: NoteEditing | null
  view: RefObject<SplitDiffHandle | null>
}): void {
  const focus = useReviewStore((s) =>
    sessionId !== null && s.focus?.sessionId === sessionId ? s.focus : null,
  )
  const done = useRef<object | null>(null)
  useEffect(() => {
    if (!active || sessionId === null || !focus || !review || done.current === focus) return
    const spot = spots.find((item) => item.finding.id === focus.findingId)
    if (!spot) return
    // After the view has measured its rows, which it does once it is laid out.
    const frame = requestAnimationFrame(() => {
      done.current = focus
      openFinding(sessionId, review.id, spot.finding.id)
      if (spot.kind === 'line') view.current?.scrollToLine('right', spot.end)
    })
    return () => cancelAnimationFrame(frame)
  }, [active, sessionId, focus, review, spots, view])

  const edited = editing?.kind === 'edit' ? notes.find((note) => note.id === editing.id) : undefined
  const range = editing?.kind === 'new' ? editing.range : (edited?.range ?? null)
  const at = range && endOf(range)
  const side = at?.side ?? null
  const line = at?.lineNumber ?? 0
  useEffect(() => {
    if (!active || side === null) return
    const frame = requestAnimationFrame(() =>
      view.current?.ensureLinesVisible(side, line, line + LINES_BELOW),
    )
    return () => cancelAnimationFrame(frame)
  }, [active, side, line, view])
}
