// Huli: Ctrl+Tab goes through the sessions used last, as in a browser or an editor. The list shows
// while Ctrl is held, and letting go opens the chosen one.

import { create } from 'zustand'
import { canShow } from './history'
import { useSessionsStore } from '@renderer/stores/sessions'
import { openSession, useViewStore } from '@renderer/stores/view'

const MOST = 9

export const useRecentSwitcher = create<{ ids: readonly string[]; at: number }>()(() => ({
  ids: [],
  at: 0,
}))

const shownNow = (): string | null => {
  const { main } = useViewStore.getState()
  return main.kind === 'session' ? main.sessionId : null
}

/** The one on screen, those visited since the start, then the others by their last activity. */
export function recentSessions(): string[] {
  const { back, forward } = useViewStore.getState().history
  const { byId } = useSessionsStore.getState()
  const visited = [...back, ...forward]
    .sort((a, b) => b.at - a.at)
    .flatMap(({ place }) => (place.kind === 'session' ? [place.sessionId] : []))
  const others = Object.values(byId)
    .filter((session) => session.origin === 'user' && !session.parentId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((session) => session.id)
  const ids = new Set([shownNow() ?? [], visited, others].flat())
  return [...ids].filter((sessionId) => canShow({ kind: 'session', sessionId })).slice(0, MOST)
}

/** Shows the list, or moves on in it. */
export function stepRecent(delta: 1 | -1): void {
  const open = useRecentSwitcher.getState()
  const ids = open.ids.length > 0 ? open.ids : recentSessions()
  if (ids.length === 0) return
  const from = open.ids.length > 0 ? open.at : ids[0] === shownNow() ? 0 : delta > 0 ? -1 : 0
  useRecentSwitcher.setState({ ids, at: (from + delta + ids.length) % ids.length })
}

export function closeRecent(): void {
  if (useRecentSwitcher.getState().ids.length > 0) useRecentSwitcher.setState({ ids: [], at: 0 })
}

export function openRecent(sessionId?: string): void {
  const { ids, at } = useRecentSwitcher.getState()
  const chosen = useSessionsStore.getState().byId[sessionId ?? ids[at] ?? '']
  closeRecent()
  if (chosen && chosen.id !== shownNow()) openSession(chosen.id, chosen.projectPath)
}

/** The keys while the list shows. Losing the window leaves everything as it was. */
export function watchRecentKeys(): () => void {
  const open = () => useRecentSwitcher.getState().ids.length > 0
  const onUp = (event: KeyboardEvent) => {
    if (event.key === 'Control' && open()) openRecent()
  }
  const onDown = (event: KeyboardEvent) => {
    if (!open() || event.key === 'Tab' || event.key === 'Control' || event.key === 'Shift') return
    closeRecent()
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('keyup', onUp, true)
  window.addEventListener('keydown', onDown, true)
  window.addEventListener('blur', closeRecent)
  return () => {
    window.removeEventListener('keyup', onUp, true)
    window.removeEventListener('keydown', onDown, true)
    window.removeEventListener('blur', closeRecent)
  }
}
