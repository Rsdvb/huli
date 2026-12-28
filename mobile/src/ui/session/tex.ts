// Formulas drawn on the phone itself, with no network: MathJax reads the TeX and lays it out, and
// texShape.ts makes one path of it. It loads with the first formula and draws a common one in a
// few milliseconds; what it drew is kept, so a row that scrolls back shows its formulas at once.

import type { liteAdaptor as LiteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { texShape, type SvgNode, type TexShape } from './texShape'

type Draw = (tex: string, display: boolean) => TexShape | null

let draw: Draw | null = null

/* eslint-disable @typescript-eslint/no-require-imports -- loads with the first formula */
function load(): Draw {
  const { mathjax } =
    require('mathjax-full/js/mathjax.js') as typeof import('mathjax-full/js/mathjax.js')
  const { TeX } =
    require('mathjax-full/js/input/tex.js') as typeof import('mathjax-full/js/input/tex.js')
  const { SVG } =
    require('mathjax-full/js/output/svg.js') as typeof import('mathjax-full/js/output/svg.js')
  const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js') as {
    liteAdaptor: typeof LiteAdaptor
  }
  const { RegisterHTMLHandler } =
    require('mathjax-full/js/handlers/html.js') as typeof import('mathjax-full/js/handlers/html.js')
  require('mathjax-full/js/input/tex/base/BaseConfiguration.js')
  require('mathjax-full/js/input/tex/ams/AmsConfiguration.js')
  require('mathjax-full/js/input/tex/amscd/AmsCdConfiguration.js')
  require('mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js')
  require('mathjax-full/js/input/tex/braket/BraketConfiguration.js')
  require('mathjax-full/js/input/tex/cancel/CancelConfiguration.js')
  require('mathjax-full/js/input/tex/cases/CasesConfiguration.js')
  require('mathjax-full/js/input/tex/color/ColorConfiguration.js')
  require('mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js')
  require('mathjax-full/js/input/tex/enclose/EncloseConfiguration.js')
  require('mathjax-full/js/input/tex/extpfeil/ExtpfeilConfiguration.js')
  require('mathjax-full/js/input/tex/gensymb/GensymbConfiguration.js')
  require('mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js')
  require('mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js')
  require('mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js')
  require('mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js')
  require('mathjax-full/js/input/tex/unicode/UnicodeConfiguration.js')
  require('mathjax-full/js/input/tex/upgreek/UpgreekConfiguration.js')

  RegisterHTMLHandler(liteAdaptor())
  const input = new TeX({
    packages: [
      'base',
      'ams',
      'amscd',
      'boldsymbol',
      'braket',
      'cancel',
      'cases',
      'color',
      'configmacros',
      'enclose',
      'extpfeil',
      'gensymb',
      'mathtools',
      'mhchem',
      'newcommand',
      'textmacros',
      'unicode',
      'upgreek',
    ],
    macros: MACROS,
    maxBuffer: 20 * 1024,
    // An error is this file's to answer: MathJax would draw its words as the formula.
    formatError: (_jax: unknown, error: Error) => {
      throw error
    },
  })
  const page = mathjax.document('', {
    InputJax: input,
    OutputJax: new SVG({ fontCache: 'none' }),
  })
  return (tex, display) => {
    // What one formula defines with \newcommand is no other's.
    input.reset()
    return texShape(
      page.convert(tex, {
        display,
        em: 16,
        // The x-height of MathJax's own font, so a character it lacks is drawn at the size of one
        // it has.
        ex: 16 * 0.442,
        containerWidth: 1280,
      }) as SvgNode,
    )
  }
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** What KaTeX, which draws the desktop's, knows and MathJax does not. */
const MACROS: Record<string, string | [string, number]> = {
  R: '\\mathbb{R}',
  N: '\\mathbb{N}',
  Z: '\\mathbb{Z}',
  bm: ['\\boldsymbol{#1}', 1],
  argmin: '\\operatorname*{arg\\,min}',
  argmax: '\\operatorname*{arg\\,max}',
  degree: '^\\circ',
  dbinom: ['{\\displaystyle\\binom{#1}{#2}}', 2],
}

/** Drawings kept; the oldest go first. */
const KEPT = 600
const drawn = new Map<string, TexShape | null>()

/**
 * A formula's shape; null when it is no TeX that can be drawn, whose source shows instead. A tag
 * is left out: `texTag` reads it.
 */
export function drawTex(tex: string, display: boolean): TexShape | null {
  const key = `${display ? 'D' : 'I'}${tex}`
  const known = drawn.get(key)
  if (known !== undefined) {
    drawn.delete(key)
    drawn.set(key, known)
    return known
  }
  let shape: TexShape | null = null
  try {
    draw ??= load()
    shape = draw(tex.replace(TAG, ''), display)
  } catch {
    // No TeX, or some it does not know.
  }
  if (shape && !(shape.width > 0)) shape = null
  drawn.set(key, shape)
  if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value!)
  return shape
}

const TAG = /\\tag\*?\s*\{([^{}]*)\}|\\(?:label|ref|eqref)\s*\{[^{}]*\}|\\(?:notag|nonumber)\b/g

/** The number a formula gives itself with `\tag`, which stands at the right of it. */
export function texTag(tex: string): string | null {
  for (const m of tex.matchAll(TAG)) if (m[1]) return m[1]
  return null
}
