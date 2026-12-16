import { revealSession } from '@renderer/features/sidebar/reveal-session'
import { openSession } from '@renderer/stores/view'

/** Huli: a session opened from Home is shown in the sidebar too, through the one reveal engine. */
export function openAndReveal(sessionId: string, projectPath: string): void {
  openSession(sessionId, projectPath)
  revealSession(sessionId, { source: 'open' })
}
