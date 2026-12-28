// How large a formula stands in the text around it, how it is cut where a line would be too long
// for it, and how tall a line must be to hold it.

import { Platform } from 'react-native'
import type { Inline } from './markdown'
import { drawTex } from './tex'
import { texPieces, type TexShape } from './texShape'

/** Room around a drawing, in thousandths of an em, so no glyph's edge is cut off. */
export const PAD = 40
/** The system font's line, above and below the baseline, in ems: what a line is centered on. */
export const ASCENT = 0.952
export const DESCENT = 0.241
/** MathJax's letters are smaller than the system font's at the same size. */
const MATH_SCALE = 1.1
/** A formula wider than this, in points, is cut where TeX would break it, so it wraps. */
const CUT_OVER = 120
/** One taller than this, in ems, is set on lines of its own rather than stretch its paragraph's. */
const TALL = 3.2

type MathNode = Extract<Inline, { t: 'math' }>

/** How wide the formula is at `em` points. */
export const formulaWidth = (shape: TexShape, em: number): number =>
  ((shape.width + 2 * PAD) * em) / 1000

/** A formula, or a piece of one, as it stands in a line. */
export interface Drawn {
  tex: string
  shape: TexShape
  /** Points to the em, the system's text size counted in. */
  em: number
}

/** The formulas of a paragraph, drawn to stand in its text. */
export interface LineMath {
  drawn: Map<Inline, Drawn[]>
  /** The line height the paragraph takes, without the system's text size and with it. */
  lineHeight: number
  line: number
}

/** Points to the em of a formula in text of `fontSize`. */
export const mathEm = (fontSize: number, scale: number): number => fontSize * MATH_SCALE * scale

const fits = (tex: string, shape: TexShape, em: number, width: number): Drawn => ({
  tex,
  shape,
  em: Math.min(em, (em * width) / formulaWidth(shape, em)),
})

/** The formula in pieces the line may break between; null when it cannot be drawn. */
function pieces(node: MathNode, em: number, width: number): Drawn[] | null {
  const whole = drawTex(node.v, false)
  if (!whole) return null
  if (formulaWidth(whole, em) > CUT_OVER) {
    const cut = texPieces(node.v).map((tex) => ({ tex, shape: drawTex(tex, false) }))
    if (cut.length > 1 && cut.every((piece) => piece.shape)) {
      return cut.map((piece) => fits(piece.tex, piece.shape!, em, width))
    }
  }
  return [fits(node.v, whole, em, width)]
}

/** Whether the formula goes on lines of its own though it was written into a line. */
export function standsAlone(node: MathNode, em: number, width: number): boolean {
  if (node.display) return true
  const whole = drawTex(node.v, false)
  if (!whole) return false
  if (whole.height + whole.depth > TALL * 1000) return true
  if (formulaWidth(whole, em) <= width) return false
  return texPieces(node.v).some((tex) => {
    const shape = drawTex(tex, false)
    return !shape || formulaWidth(shape, em) > width
  })
}

function collect(nodes: readonly Inline[], found: MathNode[]): MathNode[] {
  for (const node of nodes) {
    if (node.t === 'math') found.push(node)
    else if ('c' in node) collect(node.c, found)
  }
  return found
}

/** The formulas in `nodes` for a text of this size and line; null when there are none. */
export function lineMath(
  nodes: readonly Inline[],
  text: { fontSize: number; lineHeight: number; scale: number; width: number },
): LineMath | null {
  const found = collect(nodes, [])
  if (found.length === 0) return null
  const em = mathEm(text.fontSize, text.scale)
  const drawn = new Map<Inline, Drawn[]>()
  const size = text.fontSize * text.scale
  let line = text.lineHeight * text.scale
  for (const node of found) {
    const cut = pieces(node, em, text.width)
    if (!cut) continue
    drawn.set(node, cut)
    for (const piece of cut) line = Math.max(line, lineOf(piece, size))
  }
  const lineHeight = Math.ceil(line / text.scale)
  return { drawn, lineHeight, line: lineHeight * text.scale }
}

/** How tall a line of text of `size` must be for the formula to clear the lines around it. */
function lineOf(piece: Drawn, size: number): number {
  const above = ((piece.shape.height + PAD) * piece.em) / 1000
  const below = ((piece.shape.depth + PAD) * piece.em) / 1000
  if (Platform.OS === 'ios') {
    // The baseline stands where a line of the system font centered in it has its own.
    const rise = (ASCENT - DESCENT) * size
    return Math.max(2 * above - rise, 2 * below + rise)
  }
  // Android counts the formula's own height in before it shares out what is left of the line.
  const top = Math.max(above, ASCENT * size)
  return Math.max(top + DESCENT * size, 2 * below + top - DESCENT * size)
}
