import { describe, expect, it } from 'vitest'
import {
  areSidebarRowsAdjacent,
  collapsedSidebarGapHeight,
  resetGlideFillBox,
  resetSidebarScrollForHostFilter,
  resolveGlideFillFallbackAction,
  shouldResetSidebarScrollOnHostFilterChange,
  type GlideFillStyleTarget,
} from './sidebar-glide'

describe('sidebar glide fill & host filter scroll reset (#5875)', () => {
  it('clears transform, dimensions, and glide transition when hiding the glide fill', () => {
    const fill: GlideFillStyleTarget = {
      dataset: { glide: 'true' },
      style: {
        opacity: '1',
        transform: 'translate(8px, 2480px)',
        width: '236px',
        height: '32px',
        borderRadius: '8px',
      },
    }

    resetGlideFillBox(fill)

    expect(fill.dataset.glide).toBe('false')
    expect(fill.style.opacity).toBe('0')
    expect(fill.style.transform).toBe('')
    expect(fill.style.width).toBe('0px')
    expect(fill.style.height).toBe('0px')
    expect(fill.style.borderRadius).toBe('')
  })

  it('hides when the previous row disconnects and repositions when it remains connected', () => {
    expect(resolveGlideFillFallbackAction(false)).toBe('hide')
    expect(resolveGlideFillFallbackAction(true)).toBe('reposition')
  })

  it('resets sidebar scrollTop to 0 only when hostFilter actually changes', () => {
    const scroller = { scrollTop: 1420 }

    expect(shouldResetSidebarScrollOnHostFilterChange(null, null)).toBe(false)
    expect(resetSidebarScrollForHostFilter(null, null, scroller)).toBe(false)
    expect(scroller.scrollTop).toBe(1420)

    expect(shouldResetSidebarScrollOnHostFilterChange(null, 'host-remote-1')).toBe(true)
    expect(resetSidebarScrollForHostFilter(null, 'host-remote-1', scroller)).toBe(true)
    expect(scroller.scrollTop).toBe(0)

    scroller.scrollTop = 360
    expect(resetSidebarScrollForHostFilter('host-remote-1', 'host-remote-1', scroller)).toBe(false)
    expect(scroller.scrollTop).toBe(360)

    expect(resetSidebarScrollForHostFilter('host-remote-1', '__this__', scroller)).toBe(true)
    expect(scroller.scrollTop).toBe(0)

    expect(resetSidebarScrollForHostFilter('__this__', null, null)).toBe(false)
  })

  it('accounts for vertical row-gap when checking adjacent rows and sizing virtual gap placeholders', () => {
    // Two 30px rows separated by 2px CSS row-gap: row 0 at top=0, row 1 at top=32.
    expect(areSidebarRowsAdjacent(0, 30, 32, 2)).toBe(true)
    // With 125% DPI fractional rounding (e.g. 31.6px or 32.4px), still adjacent.
    expect(areSidebarRowsAdjacent(0, 30, 32.4, 2)).toBe(true)
    // A virtual gap or missing row between them is NOT adjacent.
    expect(areSidebarRowsAdjacent(0, 30, 64, 2)).toBe(false)

    // 1 hidden row -> no internal gap (outer <ul> provides top/bottom gaps).
    expect(collapsedSidebarGapHeight([30], 2)).toBe(30)
    // 3 hidden rows of 30px with 2px row-gap -> 90 + 2*2 = 94px.
    expect(collapsedSidebarGapHeight([30, 30, 30], 2)).toBe(94)
    expect(collapsedSidebarGapHeight([], 2)).toBe(0)
  })
})
