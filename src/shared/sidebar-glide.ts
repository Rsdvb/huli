// Pure helpers for glide-fill overflow cleanup and sidebar host-filter scroll reset.

export interface GlideFillStyleTarget {
  dataset: { glide?: string }
  style: {
    opacity: string
    transform: string
    width: string
    height: string
    borderRadius: string
  }
}

/**
 * Resets a hidden glide fill's geometry so an old `translate(x, y)` or height cannot keep inflating
 * a scroll container's `scrollHeight` after the list shrinks, while turning off glide transitions
 * so the next hover fades in cleanly at the new target without flying from (0, 0).
 */
export function resetGlideFillBox(fill: GlideFillStyleTarget): void {
  fill.dataset.glide = 'false'
  fill.style.opacity = '0'
  fill.style.transform = ''
  fill.style.width = '0px'
  fill.style.height = '0px'
  fill.style.borderRadius = ''
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Where a glide fill goes inside its container to cover `row`, both measured on screen. Fractions
 * of a pixel that zoomed pages and rounded sizes bring never make it wider than what the container
 * shows, since that alone would give the list a scrollbar.
 */
export function glideFillBox(
  row: Box,
  container: Box,
  layout: Record<
    'offsetWidth' | 'clientWidth' | 'clientLeft' | 'clientTop' | 'scrollLeft' | 'scrollTop',
    number
  >,
): { x: number; y: number; width: number; height: number } {
  // A menu opening with a scale is measured in its own, unscaled pixels. `offsetWidth` is rounded,
  // so less than a pixel between the two is no scale.
  const scaled = layout.offsetWidth > 0 && Math.abs(container.width - layout.offsetWidth) >= 1
  const scale = scaled ? container.width / layout.offsetWidth : 1
  const x = (row.left - container.left) / scale - layout.clientLeft + layout.scrollLeft
  const y = (row.top - container.top) / scale - layout.clientTop + layout.scrollTop
  const width = row.width / scale
  // A row that is wider by more than that is one the list scrolls to.
  const past = x + width - layout.clientWidth
  return {
    x,
    y,
    width: past > 0 && past < 1 ? width - past : width,
    height: row.height / scale,
  }
}

/**
 * Decides what `atPointer` / `resync` should do when `resolve(target)` returns `undefined`
 * (e.g. pointer sits on a gap or empty container area after list items shrink or unmount).
 */
export function resolveGlideFillFallbackAction(currentConnected: boolean): 'reposition' | 'hide' {
  return currentConnected ? 'reposition' : 'hide'
}

/** Returns whether a hostFilter transition changed the active filter and should reset scrollTop. */
export function shouldResetSidebarScrollOnHostFilterChange(
  previous: string | null,
  next: string | null,
): boolean {
  return previous !== next
}

/** Resets a scroll container back to top when a host filter switch occurs. */
export function resetSidebarScrollForHostFilter(
  previous: string | null,
  next: string | null,
  scroller: { scrollTop: number } | null,
): boolean {
  if (!shouldResetSidebarScrollOnHostFilterChange(previous, next)) return false
  if (!scroller) return false
  scroller.scrollTop = 0
  return true
}

/**
 * Checks whether two measured sidebar rows are adjacent in a flex column list with vertical
 * `rowGap` (allowing up to 1.5 px for sub-pixel DPI rounding).
 */
export function areSidebarRowsAdjacent(
  prevTop: number,
  prevHeight: number,
  nextTop: number,
  rowGap: number,
): boolean {
  return Math.abs(prevTop + prevHeight + rowGap - nextTop) < 1.5
}

/**
 * Computes the height of a single virtual gap placeholder replacing `heights` hidden rows inside a
 * flex column list with vertical `rowGap`. The parent `<ul>` still renders `rowGap` above and
 * below the placeholder element, so the placeholder itself must include the `(n - 1)` internal
 * gaps between the collapsed rows.
 */
export function collapsedSidebarGapHeight(heights: readonly number[], rowGap: number): number {
  if (heights.length === 0) return 0
  let total = 0
  for (let i = 0; i < heights.length; i++) {
    total += heights[i]!
    if (i > 0) total += rowGap
  }
  return total
}
