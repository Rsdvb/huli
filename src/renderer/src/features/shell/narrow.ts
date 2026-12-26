import { useSyncExternalStore } from 'react'

/** Window width below which the persistent sidebar auto-collapses into a drawer. */
export const NARROW_WINDOW_BREAKPOINT = 760

/** Inclusive maximum layout width for the narrow drawer shell (`< 760px`). */
export const NARROW_WINDOW_MAX_WIDTH = NARROW_WINDOW_BREAKPOINT - 1

/** App Shell turns the sidebar into a drawer below 760 px (`<= 759 px`). */
export const NARROW_WINDOW = `(max-width: ${NARROW_WINDOW_MAX_WIDTH}px)`

// The shell can be narrower than the viewport. Its container query moves the
// sidebar over the sheet, so the title and the buttons must switch together.
let shellNarrow: boolean | undefined
const listeners = new Set<() => void>()

/** AppShell already observes its own content box. Publish only changes of mode. */
export function setShellNarrow(next: boolean | undefined): void {
  if (next === shellNarrow) return
  const previous = isNarrowWindow()
  shellNarrow = next
  if (previous !== isNarrowWindow()) {
    for (const notify of listeners) notify()
  }
}

/** Fall back to the viewport before the workbench mounts and in standalone windows. */
export function isNarrowWindow(): boolean {
  if (shellNarrow !== undefined) return shellNarrow
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(NARROW_WINDOW).matches
    : false
}

export function subscribeNarrowWindow(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(NARROW_WINDOW)
  const onViewportChange = () => {
    if (shellNarrow === undefined) onChange()
  }
  listeners.add(onChange)
  list.addEventListener('change', onViewportChange)
  return () => {
    listeners.delete(onChange)
    list.removeEventListener('change', onViewportChange)
  }
}

/** Whether the window is narrow enough that the sidebar is a drawer over the main area. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribeNarrowWindow, isNarrowWindow, () => false)
}

/**
 * A phone's width, as the `phone` variant in globals.css. Scoped to the web client so narrow
 * desktop windows (640-719 px) keep desktop layouts, sheets and keyboard shortcuts.
 */
export const PHONE_WINDOW = '(max-width: 719px)'

function isWebClient(): boolean {
  return typeof window !== 'undefined' && window.kettu?.client === 'web'
}

/** Whether the web client is at a phone's width now, for code outside rendering. */
export function isPhoneWindow(): boolean {
  return (
    isWebClient() &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(PHONE_WINDOW).matches
  )
}

function subscribePhone(onChange: () => void): () => void {
  if (!isWebClient() || typeof window.matchMedia !== 'function') return () => {}
  const list = window.matchMedia(PHONE_WINDOW)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

/** Whether the web client is at a phone's width, where each surface is laid out for a phone. */
export function usePhoneWindow(): boolean {
  return useSyncExternalStore(subscribePhone, isPhoneWindow, () => false)
}
