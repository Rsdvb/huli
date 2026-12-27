// Huli: 共享给访客… of a session: which session the dialog is for. Its code loads the first time it
// is asked for; the agent host keeps the shares (src/agent-host/guests.ts).

import { create } from 'zustand'
import type { SessionSummary } from '@shared/agent-host'

interface ShareStore {
  /** The session the dialog is for; null while it is closed. */
  summary: SessionSummary | null
  loaded: boolean
}

export const useShareStore = create<ShareStore>()(() => ({ summary: null, loaded: false }))

/**
 * Whether the session can be shared with the computer's guests: a top-level one the owner started.
 * A guest's own, and one shared with the user here, are not the user's to share.
 */
export function canShare(
  summary: Pick<
    SessionSummary,
    'origin' | 'parentId' | 'archivedAt' | 'guest' | 'shared' | 'prepared' | 'side'
  >,
): boolean {
  return (
    summary.origin === 'user' &&
    summary.parentId === null &&
    summary.archivedAt === null &&
    !summary.guest &&
    !summary.shared &&
    !summary.prepared &&
    !summary.side
  )
}

export function askShare(summary: SessionSummary): void {
  useShareStore.setState({ summary, loaded: true })
}

export function closeShare(): void {
  useShareStore.setState({ summary: null })
}
