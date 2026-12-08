import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'

/** Visual density tiers for the session top bar as horizontal room shrinks. */
export type HeaderTier = 'wide' | 'mid' | 'narrow' | 'xs'

/** Stable slot identifiers for the optional context chips in `SessionHeader`. */
export type HeaderChipId =
  'family' | 'branch' | 'workspace' | 'worktree' | 'pr' | 'plan' | 'viewers'

/** Layout metadata for a single active context chip in the session top bar. */
export interface HeaderChipDescriptor {
  id: HeaderChipId
  /** Lower number stays visible longer when chips overflow into `+N`. */
  priority: number
  /** Approximate pixel width in `wide` (full text) mode. */
  fullWidth: number
  /** Approximate pixel width in `mid` / `narrow` (icon + count) mode. */
  compactWidth: number
  /** Optional icon-only width used in `narrow` or `xs` (e.g. worktree mark or plan ring). */
  iconWidth?: number
  /** Whether icon-only mode starts at `narrow` instead of `xs`. */
  iconAtNarrow?: boolean
}

export interface SessionHeaderLayoutInput {
  /** Available pixel width inside `TopBar` after padding, corner controls, and right-side tools. */
  contentWidth: number | null
  hasCrumb: boolean
  hasRoundBadge: boolean
  chips: readonly HeaderChipDescriptor[]
}

export interface SessionHeaderLayout {
  tier: HeaderTier
  visibleIds: readonly HeaderChipId[]
  hiddenIds: readonly HeaderChipId[]
}

/** Priority order: active alerts and running work stay visible; passive metadata folds first. */
export const HEADER_CHIP_PRIORITY = {
  familyAlert: 10,
  workspaceWarn: 15,
  familyActive: 20,
  planActive: 25,
  workspace: 30,
  worktree: 30,
  pr: 35,
  planEnded: 38,
  familyQuiet: 40,
  branch: 45,
  viewers: 50,
} as const

/** Conservative width estimates so overflow decisions never clip a chip mid-glyph. */
const WIDE_CONTENT_MIN = 580
const MID_CONTENT_MIN = 440
const NARROW_CONTENT_MIN = 290

const WIDE_TITLE_MIN = 168
const MID_TITLE_MIN = 156
const NARROW_TITLE_MIN = 132
const XS_TITLE_MIN = 100

const WIDE_CHROME_BASE = 62
const COMPACT_CHROME_BASE = 54
const WIDE_CRUMB_WIDTH = 136
const COMPACT_CRUMB_WIDTH = 44
const ROUND_BADGE_WIDE = 48
const ROUND_BADGE_COMPACT = 32

const WIDE_CHIP_GAP = 8
const COMPACT_CHIP_GAP = 4
const OVERFLOW_CHIP_WIDTH = 36

function chipCompactWidth(chip: HeaderChipDescriptor, tier: Exclude<HeaderTier, 'wide'>): number {
  if (chip.iconWidth !== undefined) {
    if (tier === 'xs') return chip.iconWidth
    if (tier === 'narrow' && chip.iconAtNarrow) return chip.iconWidth
  }
  return chip.compactWidth
}

function sumWidths(widths: readonly number[], gap: number): number {
  if (widths.length === 0) return 0
  let total = 0
  for (let i = 0; i < widths.length; i++) {
    total += widths[i]!
    if (i > 0) total += gap
  }
  return total
}

/**
 * Computes the top bar density tier and which chips stay visible vs fold into the `+N` overflow
 * pill, preserving original document order for both groups and protecting the session title.
 */
export function computeSessionHeaderLayout({
  contentWidth,
  hasCrumb,
  hasRoundBadge,
  chips,
}: SessionHeaderLayoutInput): SessionHeaderLayout {
  const allIds = chips.map((c) => c.id)
  if (contentWidth === null || !Number.isFinite(contentWidth) || contentWidth <= 0) {
    return { tier: 'wide', visibleIds: allIds, hiddenIds: [] }
  }

  if (chips.length === 0) {
    const tier: HeaderTier =
      contentWidth >= WIDE_CONTENT_MIN
        ? 'wide'
        : contentWidth >= MID_CONTENT_MIN
          ? 'mid'
          : contentWidth >= NARROW_CONTENT_MIN
            ? 'narrow'
            : 'xs'
    return { tier, visibleIds: [], hiddenIds: [] }
  }

  // Try full-label `wide` layout first when the bar has enough room and all full chips fit beside
  // a readable title.
  const wideChrome =
    WIDE_CHROME_BASE + (hasCrumb ? WIDE_CRUMB_WIDTH : 0) + (hasRoundBadge ? ROUND_BADGE_WIDE : 0)
  const wideChipBudget = contentWidth - wideChrome - WIDE_TITLE_MIN
  const fullTotal = sumWidths(
    chips.map((c) => c.fullWidth),
    WIDE_CHIP_GAP,
  )
  if (contentWidth >= WIDE_CONTENT_MIN && fullTotal <= wideChipBudget) {
    return { tier: 'wide', visibleIds: allIds, hiddenIds: [] }
  }

  // Otherwise enter compact narrow-pill tiers, keeping every chip at a fixed crisp width.
  const tier: Exclude<HeaderTier, 'wide'> =
    contentWidth >= MID_CONTENT_MIN ? 'mid' : contentWidth >= NARROW_CONTENT_MIN ? 'narrow' : 'xs'

  const compactChrome =
    COMPACT_CHROME_BASE +
    (hasCrumb ? (tier === 'mid' ? WIDE_CRUMB_WIDTH : COMPACT_CRUMB_WIDTH) : 0) +
    (hasRoundBadge ? (tier === 'mid' ? ROUND_BADGE_WIDE : ROUND_BADGE_COMPACT) : 0)
  const titleMin =
    tier === 'mid' ? MID_TITLE_MIN : tier === 'narrow' ? NARROW_TITLE_MIN : XS_TITLE_MIN
  const compactChipBudget = Math.max(0, contentWidth - compactChrome - titleMin)

  const compactWidths = chips.map((c) => chipCompactWidth(c, tier))
  const compactTotal = sumWidths(compactWidths, COMPACT_CHIP_GAP)

  if (compactTotal <= compactChipBudget) {
    return { tier, visibleIds: allIds, hiddenIds: [] }
  }

  // Avoid replacing a single nearly-fitting compact chip with an almost equal-width `+1` pill.
  if (chips.length === 1 && compactTotal <= compactChipBudget + 8) {
    return { tier, visibleIds: allIds, hiddenIds: [] }
  }

  // Retain highest-priority chips in strict priority order while reserving room for `+N`.
  // Breaking on the first chip that does not fit avoids priority inversions where a lower-priority
  // chip stays visible while a higher-priority one is hidden.
  const ranked = chips
    .map((chip, index) => ({ chip, index, width: compactWidths[index]! }))
    .sort((a, b) => a.chip.priority - b.chip.priority || a.index - b.index)

  const keep = new Set<HeaderChipId>()
  let used = OVERFLOW_CHIP_WIDTH
  for (const entry of ranked) {
    const added = entry.width + COMPACT_CHIP_GAP
    if (used + added <= compactChipBudget) {
      keep.add(entry.chip.id)
      used += added
    } else {
      break
    }
  }

  const visibleIds: HeaderChipId[] = []
  const hiddenIds: HeaderChipId[] = []
  for (const chip of chips) {
    if (keep.has(chip.id)) visibleIds.push(chip.id)
    else hiddenIds.push(chip.id)
  }

  // If every chip somehow stayed visible, drop the overflow reservation cleanly.
  if (hiddenIds.length === 0) {
    return { tier, visibleIds: allIds, hiddenIds: [] }
  }

  return { tier, visibleIds, hiddenIds }
}

/**
 * Observes the enclosing `TopBar` width (subtracting padding, corner controls, and right-hand
 * `.kp-bar-tools`) and recomputes the header tier and visible/overflow chip split.
 */
export function useSessionHeaderLayout(
  groupRef: RefObject<HTMLElement | null>,
  {
    hasCrumb,
    hasRoundBadge,
    chips,
  }: {
    hasCrumb: boolean
    hasRoundBadge: boolean
    chips: readonly HeaderChipDescriptor[]
  },
): SessionHeaderLayout {
  const [contentWidth, setContentWidth] = useState<number | null>(null)
  // A width that lays the bar out as the kept one does is not kept, so dragging a divider beside
  // the session does not render the bar again for every pixel.
  const inputs = useRef({ hasCrumb, hasRoundBadge, chips })
  const remeasure = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    const group = groupRef.current
    const bar = group?.closest('header')
    if (!bar) return

    const measure = () => {
      const style = getComputedStyle(bar)
      const padLeft = parseFloat(style.paddingLeft) || 0
      const padRight = parseFloat(style.paddingRight) || 0
      const cornerSpace = bar.querySelector<HTMLElement>('[data-corner-space]')?.offsetWidth ?? 0
      const toolsWidth = bar.querySelector<HTMLElement>('.kp-bar-tools')?.offsetWidth ?? 0
      // Account for the flex gap between the corner space, main group, and right tools.
      const chromeGap = (cornerSpace > 0 ? 10 : 0) + (toolsWidth > 0 ? 10 : 0)
      const next = Math.max(
        0,
        Math.floor(bar.clientWidth - padLeft - padRight - cornerSpace - toolsWidth - chromeGap),
      )
      setContentWidth((prev) => keptHeaderWidth(prev, next, inputs.current))
    }
    remeasure.current = measure

    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    const tools = bar.querySelector<HTMLElement>('.kp-bar-tools')
    if (tools) observer.observe(tools)
    return () => observer.disconnect()
  }, [groupRef])

  // New chips are laid out against the bar's width as it is now. Keyed by what the chips say, not
  // the array: the header builds a new one at each streamed update, and measuring forced a layout
  // of the whole window at every commit while a reply streamed.
  const chipsKey = chips
    .map(
      (c) =>
        `${c.id}:${c.priority}:${c.fullWidth}:${c.compactWidth}:${c.iconWidth ?? ''}:${c.iconAtNarrow ? 1 : 0}`,
    )
    .join('|')
  useLayoutEffect(() => {
    inputs.current = { hasCrumb, hasRoundBadge, chips }
  })
  useLayoutEffect(() => {
    remeasure.current()
  }, [hasCrumb, hasRoundBadge, chipsKey])

  return useMemo(
    () =>
      computeSessionHeaderLayout({
        contentWidth,
        hasCrumb,
        hasRoundBadge,
        chips,
      }),
    [contentWidth, hasCrumb, hasRoundBadge, chips],
  )
}

function layoutKey(layout: SessionHeaderLayout): string {
  return `${layout.tier}|${layout.visibleIds.join(',')}|${layout.hiddenIds.join(',')}`
}

/**
 * How much more room a measured width must give before the bar takes a roomier layout. A compact
 * bar has tighter padding, which hands back a few pixels the next measure reads: without this
 * margin a bar a pixel either side of a tier's edge switched tiers on every frame, a render loop
 * that can end in React's "Maximum update depth exceeded".
 */
const GROW_SLACK = 16

/**
 * The width the header keeps after measuring `next`: the kept one while it lays the bar out the
 * same, so dragging a divider beside the session does not render the bar for every pixel; a
 * narrower layout at once; a roomier one only once it would hold `GROW_SLACK` pixels narrower.
 */
function keptHeaderWidth(
  prev: number | null,
  next: number,
  inputs: Omit<SessionHeaderLayoutInput, 'contentWidth'>,
): number {
  if (prev === null || prev === next) return next
  const layoutAt = (contentWidth: number) =>
    layoutKey(computeSessionHeaderLayout({ contentWidth, ...inputs }))
  const after = layoutAt(next)
  if (after === layoutAt(prev)) return prev
  if (next > prev && layoutAt(Math.max(1, next - GROW_SLACK)) !== after) return prev
  return next
}
