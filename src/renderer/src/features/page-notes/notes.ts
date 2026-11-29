// Huli: comments on elements of a page in the session's browser, written in the pane's pick mode
// before it became Kettu's annotation mode, which a draft may still hold beside its comments on
// diff lines and sends with them as one message (@shared/page-notes). Each element's screenshot
// was added on the session's host as a pasted image is, and goes with the message as an image.

import { pageNotesMessage, type PageNote } from '@shared/page-notes'
import type { Attachment } from '@shared/thread'
import { readDraftPageNotes, writeDraftPageNotes } from '@renderer/features/session/composer/drafts'
import { host, learnAttachmentHost } from '@renderer/lib/host'
import { i18n } from '@renderer/lib/i18n'

export function editPageNote(sessionId: string, id: string, comment: string): void {
  writeDraftPageNotes(
    sessionId,
    readDraftPageNotes(sessionId).map((note) => (note.id === id ? { ...note, comment } : note)),
  )
}

/** Removes a note, and its screenshot's record on the host. */
export function removePageNote(sessionId: string, id: string): void {
  const notes = readDraftPageNotes(sessionId)
  const note = notes.find((entry) => entry.id === id)
  writeDraftPageNotes(
    sessionId,
    notes.filter((entry) => entry.id !== id),
  )
  if (note?.shot) dropShot(note)
}

function dropShot(note: PageNote): void {
  const shot = note.shot
  if (!shot) return
  if (note.shotHost) learnAttachmentHost(shot.id, note.shotHost)
  void host('attachments.remove', { id: shot.id }).catch(() => {})
}

/** The page notes' screenshots, for the message's images, their hosts learned again. */
export function pageNoteShots(notes: readonly PageNote[]): Attachment[] {
  return notes.flatMap((note) => {
    if (!note.shot) return []
    if (note.shotHost) learnAttachmentHost(note.shot.id, note.shotHost)
    return [note.shot]
  })
}

/** The part of the message for the page notes, in the interface's language. */
export function pageNotesText(notes: readonly PageNote[], firstImage = 1): string {
  const t = i18n.getFixedT(null, 'browser')
  return pageNotesMessage(
    notes,
    {
      intro: (count) => t('pick.message.intro', { count }),
      page: t('pick.message.page'),
      selector: t('pick.message.selector'),
      text: t('pick.message.text'),
      box: (box, viewport) =>
        t('pick.message.box', {
          width: box.width,
          height: box.height,
          x: box.x,
          y: box.y,
          viewWidth: viewport.width,
          viewHeight: viewport.height,
        }),
      shot: (index) => t('pick.message.shot', { index }),
      source: t('pick.message.source'),
      styles: t('pick.message.styles'),
    },
    firstImage,
  )
}
