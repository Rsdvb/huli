import {
  BY_PHASE,
  CELLS,
  KEYFRAMES,
  PATTERNS,
  type RunningPhase,
  type TurnDotPatternName,
} from '@shared/turn-dots'

// Huli: the patterns' data lives in @shared/turn-dots, which the phone plays too.
export { BY_PHASE, CELLS, type RunningPhase }

export type DotPattern = TurnDotPatternName

/** A dot's loop for Element.animate(). */
export interface DotAnimation {
  keyframes: Keyframe[]
  timing: KeyframeAnimationOptions
}

/** Huli's earlier name for a dot's loop. */
export type DotLoop = DotAnimation

/**
 * Each cell's animation in the pattern, in CELLS order, or null for a still dot. `slower` stretches
 * the loop by that factor. The easing applies to each step between keyframes, as a CSS animation's
 * timing function does.
 */
export function turnDotAnimations(name: DotPattern, slower = 1): (DotAnimation | null)[] {
  const pattern = PATTERNS[name]
  const ms = pattern.ms * slower
  return CELLS.map(([x, y]) => {
    const dot = pattern.dot(x, y)
    if (!dot.keyframes) return null
    return {
      keyframes: KEYFRAMES[dot.keyframes].map(([offset, opacity]) => ({
        offset,
        opacity,
        easing: pattern.easing,
      })),
      // A negative delay starts the dot partway into the loop, so every dot is in step at once.
      timing: { duration: ms, delay: Math.round((dot.at - 1) * ms), iterations: Infinity },
    }
  })
}

/**
 * Huli: each cell's loop for the pattern, for TurnDots to run through the Web Animations API,
 * stepped with the window's other loops (app/window-front.ts).
 */
export const turnDotLoops = turnDotAnimations
