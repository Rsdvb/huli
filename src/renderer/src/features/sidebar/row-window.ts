// A sidebar group that shows many rows, after Show more, draws only those near the list's view and
// stands the others in with gaps of their measured heights: a project of hundreds of sessions then
// costs what a short one does, to draw and on every store update.

import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
} from 'react'
import { create } from 'zustand'
import { collapsedSidebarGapHeight } from '@shared/sidebar-glide'
import { useSessionDragStore } from '@renderer/features/split/session-drag-model'
import type { SessionNode, SidebarRow } from '@renderer/stores/sessions'

/** A group with more rows than this draws only the ones near the view. */
export const WINDOW_FROM = 8
/** A row's height until it has been drawn, as a row without sub-sessions stands. */
const ROW_HEIGHT = 30
/** How far past the view, above and below, rows are drawn. */
const OVERSCAN = 1000
/** How close to the view the last row drawn may come before more are. */
const MARGIN = 400
/** Rows drawn before the list's place is known, enough for a tall window. */
const FIRST_ROWS = 48

/** The row the sidebar is asked to bring into sight, drawn wherever its group scrolled. */
const useWantedRow = create<{ id: string | null }>(() => ({ id: null }))

export function wantRow(id: string): void {
  if (useWantedRow.getState().id !== id) useWantedRow.setState({ id })
}

/** Whether the row stands for the session or task `id`: its own, a sub-session's or a step's. */
export function rowHolds(row: SidebarRow, id: string | null): boolean {
  if (id === null) return false
  if (row.id === id) return true
  const node = (n: SessionNode): boolean =>
    n.summary.id === id || n.children.some((child) => child.summary.id === id)
  if (row.kind === 'session') return node(row.node)
  if (row.kind === 'bot-work') return row.nodes.some(node)
  return (
    (row.origin !== undefined && node(row.origin)) ||
    row.task.steps.some((step) => step.sessionId === id)
  )
}

export type WindowPart =
  { kind: 'row'; row: SidebarRow } | { kind: 'gap'; key: string; height: number; ids: string[] }

interface Range {
  first: number
  last: number
}

function listRowGap(el: Element | null): number {
  if (!el || typeof getComputedStyle !== 'function') return 0
  const gap = Number.parseFloat(getComputedStyle(el).rowGap)
  return Number.isFinite(gap) && gap > 0 ? gap : 0
}

/** The rows from `top` to `bottom`, in the list's own coordinates. */
function span(
  heights: ReadonlyMap<string, number>,
  all: readonly SidebarRow[],
  top: number,
  bottom: number,
  rowGap: number,
): Range {
  let y = 0
  let first = all.length
  let last = 0
  for (let i = 0; i < all.length; i++) {
    const h = heights.get(all[i]!.id) ?? ROW_HEIGHT
    if (first === all.length && y + h > top) first = i
    if (y < bottom) last = i + 1
    else break
    y += h + (i + 1 < all.length ? rowGap : 0)
  }
  return { first: Math.min(first, last), last }
}

/** The list's view in the group's own coordinates, or null while it is not in a sidebar. */
function viewOf(el: HTMLElement | null): { top: number; bottom: number } | null {
  const nav = el?.closest('.ui-as-side__nav')
  if (!el || !nav) return null
  const top = nav.getBoundingClientRect().top - el.getBoundingClientRect().top
  return { top, bottom: top + nav.clientHeight }
}

/** The id a drawn row's element carries, as row-drag.ts reads it. */
function rowIdOf(el: Element): string | null {
  const row = el.querySelector<HTMLElement>('[data-session-id], [data-task-id]')
  return row?.dataset.sessionId ?? row?.dataset.taskId ?? null
}

/**
 * The group's rows as drawn: all of them for a short group (null), else those near the view and
 * those `keep` holds, with gaps for the rest. `ref` and the handlers go on the group's `<ul>`.
 */
export function useRowWindow(
  rows: readonly SidebarRow[],
  keep: (row: SidebarRow) => boolean,
): {
  parts: WindowPart[] | null
  attach: (el: HTMLElement | null) => void
  onFocus: (event: FocusEvent<HTMLElement>) => void
  onBlur: (event: FocusEvent<HTMLElement>) => void
} {
  const on = rows.length > WINDOW_FROM
  const [list, attach] = useState<HTMLElement | null>(null)
  const [range, setRange] = useState<Range>({ first: 0, last: FIRST_ROWS })
  const [focused, setFocused] = useState<string | null>(null)
  const wanted = useWantedRow((s) => (on ? s.id : null))
  // Rows' heights as last drawn, by id; measuring them draws nothing again.
  const [heights] = useState(() => new Map<string, number>())
  const [rowGap, setRowGap] = useState(0)
  const rowGapRef = useRef(0)
  // The rows and range of the latest render, for the listeners.
  const latest = useRef({ rows, range })
  const observer = useRef<ResizeObserver | null>(null)
  const observed = useRef(new Map<Element, string>())

  const refreshRowGap = useCallback((el: HTMLElement | null): number => {
    const next = listRowGap(el)
    if (next !== rowGapRef.current) {
      rowGapRef.current = next
      setRowGap(next)
    }
    return next
  }, [])

  // A group that just grew long is placed where it stood, so a group out of view draws no rows
  // at all instead of FIRST_ROWS it then takes away again.
  const [wasOn, setWasOn] = useState(on)
  if (on !== wasOn) {
    setWasOn(on)
    const start = on ? viewOf(list) : null
    if (start) {
      const gap = listRowGap(list)
      setRowGap(gap)
      setRange(span(heights, rows, start.top - OVERSCAN, start.bottom + OVERSCAN, gap))
    }
  }

  useLayoutEffect(() => {
    latest.current = { rows, range }
  })

  useLayoutEffect(() => {
    rowGapRef.current = rowGap
  }, [rowGap])

  useLayoutEffect(() => {
    if (!on || !list) return
    refreshRowGap(list)
  }, [on, list, refreshRowGap])

  // `scrolled`: the list moved, which redraws only once the rows drawn no longer reach
  // MARGIN past the view, and then off the frame (a transition React spreads out).
  const place = useCallback(
    (scrolled: boolean) => {
      const view = viewOf(list)
      if (!view) return
      // A drag measured the rows when it began; they hold still until it ends.
      if (useSessionDragStore.getState().dragging) return
      const gap = rowGapRef.current
      const { rows: all, range: prev } = latest.current
      const { top, bottom } = view
      if (scrolled) {
        const need = span(heights, all, top - MARGIN, bottom + MARGIN, gap)
        const most = span(heights, all, top - 3 * OVERSCAN, bottom + 3 * OVERSCAN, gap)
        const covers = prev.first <= need.first && prev.last >= need.last
        const lean = prev.first >= most.first && prev.last <= most.last
        if (covers && lean) return
      }
      const next = span(heights, all, top - OVERSCAN, bottom + OVERSCAN, gap)
      if (next.first === prev.first && next.last === prev.last) return
      if (scrolled) startTransition(() => setRange(next))
      else setRange(next)
    },
    [list, heights],
  )

  // The rows drawn now report their heights, which the gaps then use.
  useLayoutEffect(() => {
    if (!on || !list) return
    const known = observed.current
    const watch = (observer.current ??= new ResizeObserver((entries) => {
      for (const entry of entries) {
        const id = known.get(entry.target)
        const size = entry.borderBoxSize[0]?.blockSize
        if (id && size !== undefined && size > 0) heights.set(id, size)
      }
    }))
    const seen = new Set<Element>()
    for (const child of Array.from(list.children)) {
      const id = known.get(child) ?? rowIdOf(child)
      if (!id) continue
      seen.add(child)
      if (!known.has(child)) {
        known.set(child, id)
        watch.observe(child)
      }
    }
    for (const child of [...known.keys()]) {
      if (seen.has(child)) continue
      known.delete(child)
      watch.unobserve(child)
    }
  })
  useEffect(() => {
    const known = observed.current
    return () => {
      observer.current?.disconnect()
      observer.current = null
      known.clear()
    }
  }, [])

  // The list scrolls or resizes, the group's rows change, or something above it grows or shrinks:
  // placed once a frame.
  useEffect(() => {
    const nav = list?.closest('.ui-as-side__nav')
    if (!on || !list || !nav) return
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        place(true)
      })
    }
    const onResize = () => {
      refreshRowGap(list)
      schedule()
    }
    nav.addEventListener('scroll', schedule, { passive: true })
    const resize = new ResizeObserver(onResize)
    resize.observe(nav)
    resize.observe(list)
    const content = nav.firstElementChild
    if (content) resize.observe(content)
    const unsubscribe = useSessionDragStore.subscribe((s, prev) => {
      if (prev.dragging && !s.dragging) schedule()
    })
    return () => {
      cancelAnimationFrame(frame)
      nav.removeEventListener('scroll', schedule)
      resize.disconnect()
      unsubscribe()
    }
  }, [on, list, place, refreshRowGap])

  const onFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    const li = (event.target as Element).closest('li')
    const id = li ? rowIdOf(li) : null
    if (id) setFocused(id)
  }, [])
  const onBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(null)
  }, [])

  if (!on) return { parts: null, attach, onFocus, onBlur }
  const parts: WindowPart[] = []
  let gap: { key: string; heights: number[]; ids: string[] } | null = null
  const flushGap = () => {
    if (!gap) return
    parts.push({
      kind: 'gap',
      key: gap.key,
      height: collapsedSidebarGapHeight(gap.heights, rowGap),
      ids: gap.ids,
    })
    gap = null
  }
  const first = Math.min(range.first, rows.length)
  const last = Math.min(range.last, rows.length)
  // The focused row's neighbours stay drawn too, where the arrow keys go next.
  const at = focused === null ? -1 : rows.findIndex((row) => rowHolds(row, focused))
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const drawn =
      (i >= first && i < last) ||
      (at >= 0 && Math.abs(i - at) <= 1) ||
      keep(row) ||
      (wanted !== null && rowHolds(row, wanted))
    if (drawn) {
      flushGap()
      parts.push({ kind: 'row', row })
      continue
    }
    gap ??= { key: `gap:${row.id}`, heights: [], ids: [] }
    gap.heights.push(heights.get(row.id) ?? ROW_HEIGHT)
    gap.ids.push(row.id)
  }
  flushGap()
  return { parts, attach, onFocus, onBlur }
}
